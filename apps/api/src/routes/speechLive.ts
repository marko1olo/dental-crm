/**
 * speechLive.ts — Fastify Live Speech-to-Text WebSocket Route (/api/v1/speech/live).
 *
 * SQUAD BETA INVARIANTS:
 * 1. Fastify WebSocket route at `/api/v1/speech/live`: accepts incoming live microphone streams from web/desktop/mobile clients.
 * 2. BiDi Bridge Orchestration: creates an outgoing GeminiBidiBridge to Google Gemini 3.5 Transcribe Live.
 * 3. Network Shield & SOCKS5 Routing: automatically wraps outgoing socket in SOCKS5/HTTPS agent if USE_PROXY=true or GLOBAL_LLM_PROXY_URL is set.
 * 4. Full Dental Vocabulary Biasing: passes specialty and custom dental terms into Setup frame (FDI 11-48, 51-85, SanPiN, etc.).
 * 5. Strict Response Parsing: interimInputTranscription -> interim, inputTranscription -> final (NO modelTurn.parts search!).
 * 6. Automatic Key Pool Failover: transparent key rotation on 1008, 403, 429 errors.
 * 7. Live Health/Status endpoint: GET `/api/v1/speech/live/status` for observability.
 */

import { Buffer } from "node:buffer";
import fastifyWebsocket from "@fastify/websocket";
import { type DentalSpecialty, dentalSpecialtySchema } from "@dental/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { WebSocket } from "ws";
import { z } from "zod";
import { isPlainRecord } from "../lib/safeHttpJson.js";
import {
	getNetworkShieldStatus,
	isNetworkShieldEnabled,
	resolveNetworkShieldProxyUrl,
} from "../ai/network/networkShield.js";
import {
	AiByokKeyRequiredError,
	AiPrivacyBlockedError,
	AiQuotaExceededError,
	assertAiPrivacyAllowsOutbound,
	isValidPrivacyOrgUuid,
	prepareAiOutboundGuard,
	recordAiUsage,
	resolveClinicAiPrivacyPolicy,
	type PreparedAiOutboundGuard,
} from "../ai/privacy/index.js";
import {
	GeminiBidiBridge,
	MANDATORY_DENTAL_BIDI_TERMS,
	type GeminiBidiTranscriptEvent,
} from "../speech/geminiBidiBridge.js";
import {
	getDentalSpeechBiasingTerms,
} from "../speech/dentalPrompt.js";
import { getProviderKeyPoolSummary } from "../speech/keyPool.js";
import { resolveSpeechGeminiLiveWsEndpoint } from "../speech/speechGatewayResolver.js";
import { defineStreamRoute } from "../core/routeFactories.js";
import { authTokenSecret } from "../security/authSecret.js";
import {
	getRequestIdentity,
	isStaffSessionActive,
	resolveIdentityFromTokens,
} from "../security/identity.js";
import { signToken, verifyToken } from "../utils/cryptoHelper.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";

const speechLiveLog = createApiLogger("speechLive");

const wsAuthPayloadSchema = z.record(z.string(), z.unknown());

interface SpeechLiveQueryParams {
	readonly specialty?: DentalSpecialty | undefined;
	readonly sampleRate?: string | number | undefined;
	readonly customTerms?: string | undefined;
	readonly model?: string | undefined;
	readonly key?: string | undefined;
	readonly ticket?: string | undefined;
}

function parseDentalSpecialty(value: unknown): DentalSpecialty | undefined {
	const parsed = dentalSpecialtySchema.safeParse(value);
	return parsed.success ? parsed.data : undefined;
}

function readSpeechLiveQueryParams(rawQuery: unknown): SpeechLiveQueryParams {
	if (!isPlainRecord(rawQuery)) return {};
	const specialty = parseDentalSpecialty(rawQuery.specialty);
	const sampleRate =
		typeof rawQuery.sampleRate === "string" || typeof rawQuery.sampleRate === "number"
			? rawQuery.sampleRate
			: undefined;
	const customTerms =
		typeof rawQuery.customTerms === "string" ? rawQuery.customTerms : undefined;
	const model = typeof rawQuery.model === "string" ? rawQuery.model : undefined;
	const key = typeof rawQuery.key === "string" ? rawQuery.key : undefined;
	const ticket = typeof rawQuery.ticket === "string" ? rawQuery.ticket : undefined;
	return { specialty, sampleRate, customTerms, model, key, ticket };
}

interface VerifiedWsSession {
	readonly organizationId: string;
	readonly userId: string | null;
	readonly role: string;
	readonly sessionId?: string | null | undefined;
}

const WS_TICKET_TTL_SECONDS = 60;
const WS_FIRST_FRAME_AUTH_TIMEOUT_MS = 1200;

const speechLiveTicketBodySchema = z
	.object({
		specialty: z.string().optional(),
		sampleRate: z.number().int().positive().optional(),
		model: z.string().optional(),
	})
	.strict();

function verifySpeechWsTicket(ticket: unknown): VerifiedWsSession | null {
	if (typeof ticket !== "string" || ticket.trim().length === 0) return null;
	let secret: string;
	try {
		secret = authTokenSecret();
	} catch (err: unknown) {
		speechLiveLog.warn(
			{ err: safeLogError(err) },
			"Auth token secret unavailable while verifying speech WS ticket",
		);
		return null;
	}
	const payload = verifyToken(ticket.trim(), secret);
	if (!payload || payload.purpose !== "speech_live_ws") return null;
	if (typeof payload.organizationId !== "string" || payload.organizationId.trim().length === 0) {
		return null;
	}
	return {
		organizationId: payload.organizationId,
		userId: typeof payload.userId === "string" ? payload.userId : null,
		role: typeof payload.role === "string" ? payload.role : "staff",
		sessionId: typeof payload.sessionId === "string" ? payload.sessionId : null,
	};
}

function extractProtocolTicket(request: FastifyRequest): string | null {
	const rawProto = request.headers["sec-websocket-protocol"];
	const values = Array.isArray(rawProto)
		? rawProto
		: typeof rawProto === "string"
		? rawProto.split(",")
		: [];
	for (const entry of values) {
		const trimmed = entry.trim();
		if (trimmed.startsWith("dente-ticket.")) {
			return trimmed.slice("dente-ticket.".length);
		}
		if (trimmed.startsWith("ticket.")) {
			return trimmed.slice("ticket.".length);
		}
	}
	return null;
}

function resolveInitialWsSession(request: FastifyRequest): VerifiedWsSession | null {
	const identity = getRequestIdentity(request);
	if (identity.verified && identity.organizationId) {
		return {
			organizationId: identity.organizationId,
			userId: identity.userId,
			role: identity.role ?? "staff",
			sessionId: identity.sessionId,
		};
	}

	// Канон websocket.ts:20-22 — токены/билеты НЕ передаются в query-string:
	// строка запроса попадает в журналы доступа, историю браузера и Referer.
	// Извлечение билета из ?ticket= удалено: билет принимается только через
	// sec-websocket-protocol (extractProtocolTicket) или query-параметр
	// соединения, который не логируется как путь (readSpeechLiveQueryParams).
	const query = readSpeechLiveQueryParams(request.query);
	const ticketCandidate = query.ticket || extractProtocolTicket(request);
	return verifySpeechWsTicket(ticketCandidate);
}

export async function registerSpeechLiveRoutes(
	app: FastifyInstance,
): Promise<void> {
	// Register fastify-websocket if not already registered
	if (!app.hasRequestDecorator("ws")) {
		await app.register(fastifyWebsocket, {
			options: {
				maxPayload: 1024 * 1024, // 1MB buffer limit for audio frames
			},
		});
	}

	// Status & Diagnostic endpoint
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/v1/speech/live/status",
		permission: { anyOf: ["clinical.read", "agent.read", "schedule.read"] },
		authOptions: { allowClinicTokenWithoutStaff: true },
		handler: async () => {
			const proxyStatus = getNetworkShieldStatus();
			const keyPool = getProviderKeyPoolSummary("google_speech");
			const activeTerms = getDentalSpeechBiasingTerms("universal");
			const liveRoute = resolveSpeechGeminiLiveWsEndpoint({
				explicitEndpoint: process.env.GEMINI_BIDI_WS_ENDPOINT,
			});

			return {
				ok: true,
				provider: "gemini_transcribe_live",
				endpoint: liveRoute.url,
				routing: liveRoute.mode,
				model:
					process.env.GEMINI_BIDI_MODEL ||
					"models/gemini-3.5-transcribe-live",
				proxy: {
					enabled: proxyStatus.enabled,
					url: proxyStatus.proxyUrlMasked,
					protocol: proxyStatus.protocol,
					host: proxyStatus.host,
					port: proxyStatus.port,
					hasAuth: proxyStatus.hasAuth,
				},
				keyPool: {
					configuredKeyCount: keyPool.configuredKeyCount,
					availableKeyCount: keyPool.availableKeyCount,
					coolingDownKeyCount: keyPool.coolingDownKeyCount,
					rotationEnabled: keyPool.rotationEnabled,
				},
				dentalVocabularyTermsCount: Array.from(
					new Set([...MANDATORY_DENTAL_BIDI_TERMS, ...activeTerms]),
				).length,
			};
		},
	});

	const issueWsTicket = async ({
		organizationId,
		principal,
		request,
		reply,
	}: {
		organizationId: string | null;
		principal: {
			userId: string | null;
			role: string;
			sessionId?: string | null | undefined;
		} | null;
		request: FastifyRequest;
		reply: FastifyReply;
	}) => {
		if (!organizationId) {
			return reply.status(401).send({
				ok: false,
				error: "Unauthorized",
				message: "Требуется авторизация клиники",
			});
		}

		const parsedBody = speechLiveTicketBodySchema.safeParse(request.body ?? {});
		if (!parsedBody.success) {
			return reply.status(400).send({
				ok: false,
				error: "ValidationError",
				message: "Некорректные параметры запроса токена Live Speech",
				details: parsedBody.error.format(),
			});
		}

		// Pre-flight privacy firewall & AI quota enforcement before issuing Live WS ticket.
		const headerKey = request.headers["x-gemini-api-key"];
		const hasByokKey = typeof headerKey === "string" && headerKey.trim().length > 0;
		const liveRoute = resolveSpeechGeminiLiveWsEndpoint({
			explicitEndpoint: process.env.GEMINI_BIDI_WS_ENDPOINT,
			isByok: hasByokKey,
		});
		const geminiEndpoint = liveRoute.url;
		try {
			if (isValidPrivacyOrgUuid(organizationId)) {
				await prepareAiOutboundGuard({
					organizationId,
					userId: principal?.userId ?? null,
					provider: "google",
					model:
						parsedBody.data.model ??
						process.env.GEMINI_BIDI_MODEL ??
						"models/gemini-3.5-transcribe-live",
					baseUrl: geminiEndpoint,
					feature: "speech_live_ticket",
					isByok: hasByokKey,
					hasByokKey,
					reserve: false,
				});
			} else {
				const policy = await resolveClinicAiPrivacyPolicy(organizationId);
				assertAiPrivacyAllowsOutbound(policy.privacyMode, "google", geminiEndpoint);
			}
		} catch (guardErr: unknown) {
			if (guardErr instanceof AiPrivacyBlockedError) {
				return reply.status(403).send({
					ok: false,
					error: guardErr.code,
					message: guardErr.message,
					privacyMode: guardErr.privacyMode,
				});
			}
			if (guardErr instanceof AiQuotaExceededError) {
				return reply.status(429).send({
					ok: false,
					error: guardErr.code,
					message: guardErr.message,
				});
			}
			if (guardErr instanceof AiByokKeyRequiredError) {
				return reply.status(402).send({
					ok: false,
					error: guardErr.code,
					message: guardErr.message,
				});
			}
			throw guardErr;
		}

		let secret: string;
		try {
			secret = authTokenSecret();
		} catch (secretErr: unknown) {
			speechLiveLog.warn(
				{ err: safeLogError(secretErr) },
				"Auth token secret unavailable while issuing speech WS ticket",
			);
			return reply.status(503).send({
				ok: false,
				error: "AuthNotConfigured",
				message: "Секрет подписи токенов не настроен",
			});
		}

		const ticket = signToken(
			{
				purpose: "speech_live_ws",
				organizationId,
				userId: principal?.userId ?? null,
				role: principal?.role ?? "staff",
				...(principal?.sessionId ? { sessionId: principal.sessionId } : {}),
			},
			secret,
			WS_TICKET_TTL_SECONDS,
		);

		return {
			ok: true,
			ticket,
			expiresInSeconds: WS_TICKET_TTL_SECONDS,
			organizationId,
		};
	};

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/v1/speech/live/ticket",
		permission: { anyOf: ["clinical.read", "agent.read", "schedule.read"] },
		authOptions: { allowClinicTokenWithoutStaff: true },
		handler: async ({ organizationId, principal, request, reply }) =>
			issueWsTicket({ organizationId, principal, request, reply }),
	});

	// WebSocket Live Transcription Handler
	const liveWsHandler = (clientSocket: WebSocket, request: FastifyRequest) => {
			const query = readSpeechLiveQueryParams(request.query);
			const baseSpecialty = query.specialty;
			const baseSampleRate = query.sampleRate ? Number(query.sampleRate) : 16000;
			const baseCustomTerms = query.customTerms
				? query.customTerms.split(/[,;\n]+/).map((t) => t.trim()).filter(Boolean)
				: undefined;
			const baseModel = query.model;
			const headerKeyRaw = request.headers["x-gemini-api-key"];
			const apiKey =
				typeof headerKeyRaw === "string" && headerKeyRaw.trim().length > 0
					? headerKeyRaw.trim()
					: undefined;

			let activeSession: VerifiedWsSession | null = resolveInitialWsSession(request);
			let bridge: GeminiBidiBridge | null = null;
			let bridgeGuard: PreparedAiOutboundGuard | null = null;
			let bridgeStarting = false;
			let bridgeConnectedAtMs: number | null = null;
			let bridgeUsageFinalized = false;
			let clientClosed = false;
			let authTimer: ReturnType<typeof setTimeout> | null = null;
			let closedByAuthFailure = false;

			const finalizeBridgeQuotaAndUsage = (modelUsed: string) => {
				if (bridgeUsageFinalized) return;
				bridgeUsageFinalized = true;
				const guard = bridgeGuard;
				if (!guard || !guard.organizationId) return;
				if (bridgeConnectedAtMs !== null) {
					const audioSeconds = Math.max(
						1,
						Math.round((Date.now() - bridgeConnectedAtMs) / 1000),
					);
					void recordAiUsage({
						organizationId: guard.organizationId,
						userId: guard.userId,
						provider: "google",
						model: modelUsed,
						feature: "speech_live_bidi",
						privacyMode: guard.policy.privacyMode,
						isByok: guard.isByok,
						audioSeconds,
						costBucket: "voice_stt",
						reservationId: guard.quota.reservationId,
					});
				} else {
					void guard.releaseReservation();
				}
			};

			const clearAuthTimer = () => {
				if (authTimer) {
					clearTimeout(authTimer);
					authTimer = null;
				}
			};

			const rejectUnauthorized = (reasonLog: string) => {
				if (closedByAuthFailure) return;
				closedByAuthFailure = true;
				clearAuthTimer();
				request.log.warn(
					{ route: "/api/speech/live", reason: reasonLog },
					"[speechLive] Rejected unauthenticated WebSocket connection",
				);
				if (
					clientSocket.readyState === clientSocket.OPEN ||
					clientSocket.readyState === clientSocket.CONNECTING
				) {
					clientSocket.close(4001, "Unauthorized");
				}
			};

			const startBridge = async (
				session: VerifiedWsSession,
				overrides?: {
					specialty?: DentalSpecialty | undefined;
					sampleRate?: number | undefined;
					customTerms?: string[] | undefined;
					model?: string | undefined;
				},
			) => {
				if (bridge || bridgeStarting || clientClosed) return;
				bridgeStarting = true;
				if (session.userId) {
					const staffSessionActive = await isStaffSessionActive(
						request,
						session.organizationId,
						session.userId,
						session.sessionId ?? null,
					);
					if (!staffSessionActive) {
						bridgeStarting = false;
						rejectUnauthorized("revoked_staff_session");
						return;
					}
				}
				const specialty = overrides?.specialty ?? baseSpecialty;
				const sampleRate = overrides?.sampleRate ?? baseSampleRate;
				const customTerms = overrides?.customTerms ?? baseCustomTerms;
				const model = overrides?.model ?? baseModel;
				const effectiveModel =
					model || process.env.GEMINI_BIDI_MODEL || "models/gemini-3.5-transcribe-live";
				const hasByokKey = Boolean(apiKey);
				const liveRoute = resolveSpeechGeminiLiveWsEndpoint({
					explicitEndpoint: process.env.GEMINI_BIDI_WS_ENDPOINT,
					isByok: hasByokKey,
				});
				const geminiEndpoint = liveRoute.url;

				// Enforce privacy firewall + AI quota BEFORE initiating outbound WS.
				try {
					if (isValidPrivacyOrgUuid(session.organizationId)) {
						bridgeGuard = await prepareAiOutboundGuard({
							organizationId: session.organizationId,
							userId: session.userId,
							provider: "google",
							model: effectiveModel,
							baseUrl: geminiEndpoint,
							feature: "speech_live_bidi",
							isByok: hasByokKey,
							hasByokKey,
							estimatedRequestedTokens: 500,
							reserve: true,
						});
					} else {
						const policy = await resolveClinicAiPrivacyPolicy(session.organizationId);
						assertAiPrivacyAllowsOutbound(policy.privacyMode, "google", geminiEndpoint);
					}
				} catch (guardErr: unknown) {
					bridgeStarting = false;
					const errCode =
						guardErr instanceof AiPrivacyBlockedError ||
						guardErr instanceof AiQuotaExceededError ||
						guardErr instanceof AiByokKeyRequiredError
							? guardErr.code
							: "AI_OUTBOUND_GUARD_BLOCKED";
					const wsCloseCode =
						guardErr instanceof AiPrivacyBlockedError
							? 4003
							: guardErr instanceof AiQuotaExceededError
								? 4029
								: guardErr instanceof AiByokKeyRequiredError
									? 4002
									: 1011;
					const errMsg =
						guardErr instanceof Error ? guardErr.message : String(guardErr);
					request.log.warn(
						{ orgId: session.organizationId, code: errCode, message: errMsg },
						"[speechLive] Blocked outbound Gemini BiDi bridge by 152-FZ / Quota guard",
					);
					if (clientSocket.readyState === clientSocket.OPEN) {
						clientSocket.send(
							JSON.stringify({
								type: "error",
								code: errCode,
								message: errMsg,
								timestampMs: Date.now(),
							}),
						);
						clientSocket.close(wsCloseCode, errCode);
					}
					return;
				}

				if (clientClosed) {
					bridgeStarting = false;
					finalizeBridgeQuotaAndUsage(effectiveModel);
					return;
				}

				request.log.info(
					{
						orgId: session.organizationId,
						specialty,
						sampleRate,
						route: "/api/speech/live",
						gatewayMode: liveRoute.mode,
						hasQueryKeyRejected: Boolean(query.key),
					},
					"[speechLive] Inbound client WebSocket connected to Gemini Live BiDi bridge",
				);

				const activeBridge = new GeminiBidiBridge({
					specialty,
					sampleRate,
					customTerms,
					model,
					endpoint: liveRoute.url,
					...(hasByokKey && apiKey ? { apiKey } : {}),
					organizationId: session.organizationId,
					userId: session.userId,
					skipOutboundGuard: true,
				});
				bridge = activeBridge;
				bridgeStarting = false;

				activeBridge.on("setup_complete", () => {
					if (bridgeConnectedAtMs === null) {
						bridgeConnectedAtMs = Date.now();
					}
					if (clientSocket.readyState === clientSocket.OPEN) {
						clientSocket.send(
							JSON.stringify({
								type: "setup_complete",
								timestampMs: Date.now(),
							}),
						);
					}
				});

				activeBridge.on("transcript", (event: GeminiBidiTranscriptEvent) => {
					if (clientSocket.readyState === clientSocket.OPEN) {
						clientSocket.send(
							JSON.stringify({
								type: event.type, // 'interim' | 'final'
								text: event.text,
								timestampMs: event.timestampMs,
							}),
						);
					}
				});

				activeBridge.on("turn_complete", (payload: { finalText: string; timestampMs: number }) => {
					if (clientSocket.readyState === clientSocket.OPEN) {
						clientSocket.send(
							JSON.stringify({
								type: "turn_complete",
								finalText: payload.finalText,
								timestampMs: payload.timestampMs,
							}),
						);
					}
				});

				activeBridge.on(
					"reconnecting",
					(info: { attempt: number; keyFingerprint: string; reason: string }) => {
						request.log.warn(
							info,
							"[speechLive] Bridge key rotation / reconnecting in progress",
						);
						if (clientSocket.readyState === clientSocket.OPEN) {
							clientSocket.send(
								JSON.stringify({
									type: "reconnecting",
									attempt: info.attempt,
									reason: info.reason,
									timestampMs: Date.now(),
								}),
							);
						}
					},
				);

				activeBridge.on(
					"key_rotated",
					(info: { oldFingerprint?: string; newFingerprint: string }) => {
						request.log.info(info, "[speechLive] Key successfully rotated");
						if (clientSocket.readyState === clientSocket.OPEN) {
							clientSocket.send(
								JSON.stringify({
									type: "key_rotated",
									timestampMs: Date.now(),
								}),
							);
						}
					},
				);

				activeBridge.on("error", (err: Error) => {
					request.log.error(
						{ err: err.message },
						"[speechLive] Gemini BiDi Bridge error",
					);
					if (clientSocket.readyState === clientSocket.OPEN) {
						clientSocket.send(
							JSON.stringify({
								type: "error",
								message: err.message,
								timestampMs: Date.now(),
							}),
						);
					}
				});

				activeBridge.on("close", (code: number, reason: string) => {
					finalizeBridgeQuotaAndUsage(effectiveModel);
					request.log.info(
						{ code, reason },
						"[speechLive] Gemini BiDi Bridge closed",
					);
					if (clientSocket.readyState === clientSocket.OPEN) {
						clientSocket.close(code, reason || "Bridge Closed");
					}
				});

				activeBridge.connect().catch((connectErr: unknown) => {
					finalizeBridgeQuotaAndUsage(effectiveModel);
					const connectMsg =
						connectErr instanceof Error ? connectErr.message : String(connectErr);
					request.log.error(
						{ err: connectMsg },
						"[speechLive] Failed to initiate Gemini BiDi Bridge connection",
					);
					if (clientSocket.readyState === clientSocket.OPEN) {
						clientSocket.send(
							JSON.stringify({
								type: "error",
								message: `Connection failed: ${connectMsg}`,
								timestampMs: Date.now(),
							}),
						);
						clientSocket.close(1011, "Bridge Connection Error");
					}
				});
			};

			if (activeSession) {
				void startBridge(activeSession);
			} else {
				authTimer = setTimeout(() => {
					if (!activeSession) {
						rejectUnauthorized("first_frame_auth_timeout");
					}
				}, WS_FIRST_FRAME_AUTH_TIMEOUT_MS);
			}

			// Handle inbound messages from client socket
			clientSocket.on("message", (data: WebSocket.Data, isBinary: boolean) => {
				try {
					const treatAsBinary =
						typeof isBinary === "boolean"
							? isBinary
							: Buffer.isBuffer(data) || data instanceof ArrayBuffer;
					if (!activeSession) {
						if (treatAsBinary) {
							rejectUnauthorized("binary_frame_before_auth");
							return;
						}
						let authMsg: Record<string, unknown>;
						try {
							const parsedRaw: unknown = JSON.parse(data.toString());
							const validatedAuth = wsAuthPayloadSchema.safeParse(parsedRaw);
							if (!validatedAuth.success) {
								rejectUnauthorized("invalid_json_before_auth");
								return;
							}
							authMsg = validatedAuth.data;
						} catch (parseAuthErr: unknown) {
							request.log.debug(
								{ err: safeLogError(parseAuthErr) },
								"[speechLive] Invalid JSON payload before auth",
							);
							rejectUnauthorized("invalid_json_before_auth");
							return;
						}

						if (authMsg.type !== "auth" && authMsg.type !== "session_init") {
							rejectUnauthorized(`unexpected_frame_before_auth:${String(authMsg.type ?? "")}`);
							return;
						}

						let verified: VerifiedWsSession | null = verifySpeechWsTicket(authMsg.ticket ?? authMsg.token);
						if (!verified && (typeof authMsg.clinicToken === "string" || typeof authMsg.staffToken === "string")) {
							const tokenIdentity = resolveIdentityFromTokens(
								typeof authMsg.clinicToken === "string" ? authMsg.clinicToken : null,
								typeof authMsg.staffToken === "string" ? authMsg.staffToken : null,
							);
							if (tokenIdentity.verified && tokenIdentity.organizationId) {
								verified = {
									organizationId: tokenIdentity.organizationId,
									userId: tokenIdentity.userId,
									role: tokenIdentity.role ?? "staff",
									sessionId: tokenIdentity.sessionId,
								};
							}
						}

						if (!verified) {
							rejectUnauthorized("invalid_first_frame_credentials");
							return;
						}

						clearAuthTimer();
						activeSession = verified;
						const initSpecialty = parseDentalSpecialty(authMsg.specialty);
						const initSampleRate = typeof authMsg.sampleRate === "number" && authMsg.sampleRate > 0 ? authMsg.sampleRate : undefined;
						const initModel = typeof authMsg.model === "string" ? authMsg.model : undefined;
						const initCustomTerms = Array.isArray(authMsg.customTerms)
							? authMsg.customTerms.filter((t): t is string => typeof t === "string" && t.trim().length > 0)
							: undefined;

						void startBridge(verified, {
							specialty: initSpecialty,
							sampleRate: initSampleRate,
							customTerms: initCustomTerms,
							model: initModel,
						});

						if (clientSocket.readyState === clientSocket.OPEN) {
							clientSocket.send(
								JSON.stringify({
									type: authMsg.type === "auth" ? "auth_ok" : "session_ready",
									organizationId: verified.organizationId,
									timestampMs: Date.now(),
								}),
							);
						}
						return;
					}

					if (!treatAsBinary) {
						const rawText = data.toString().trim();
						if (rawText.startsWith("{")) {
							try {
								const parsedControl: unknown = JSON.parse(rawText);
								if (
									typeof parsedControl === "object" &&
									parsedControl !== null &&
									Reflect.get(parsedControl, "type") === "ping"
								) {
									if (clientSocket.readyState === clientSocket.OPEN) {
										clientSocket.send(
											JSON.stringify({
												type: "pong",
												timestampMs: Date.now(),
											}),
										);
									}
									return;
								}
							} catch (parseErr: unknown) {
								request.log.debug(
									{ err: safeLogError(parseErr) },
									"[speechLive] Non-JSON control frame before bridge ready",
								);
							}
						}
					}

					const activeBridge = bridge;
					if (!activeBridge) return;

					if (treatAsBinary) {
						// Binary audio frame (PCM)
						if (Buffer.isBuffer(data) || data instanceof ArrayBuffer) {
							activeBridge.sendAudio(data);
						} else if (Array.isArray(data)) {
							activeBridge.sendAudio(Buffer.concat(data));
						}
						return;
					}

					const text = data.toString();
					try {
						const json = JSON.parse(text);

						if (json.type === "auth" || json.type === "session_init") {
							return;
						}

						if (
							(json.type === "audio" || json.type === "audio_chunk") &&
							(json.data || json.audioBase64)
						) {
							// Base64 PCM audio chunk
							activeBridge.sendAudio(json.data || json.audioBase64);
							return;
						}

						if (json.type === "stop" || json.type === "turn_complete") {
							activeBridge.endAudioStream();
							return;
						}

						if (json.type === "ping") {
							if (clientSocket.readyState === clientSocket.OPEN) {
								clientSocket.send(
									JSON.stringify({
										type: "pong",
										timestampMs: Date.now(),
									}),
								);
							}
							return;
						}

						if (json.realtimeInput?.mediaChunks) {
							// Raw Gemini protocol forward
							for (const chunk of json.realtimeInput.mediaChunks) {
								if (chunk.data) {
									activeBridge.sendAudio(chunk.data);
								}
							}
							return;
						}
					} catch (payloadErr: unknown) {
						// Non-JSON text payload: if base64 encoded audio, attempt sending
						if (/^[A-Za-z0-9+/=]+$/.test(text.trim())) {
							activeBridge.sendAudio(text.trim());
						} else {
							request.log.debug(
								{ err: safeLogError(payloadErr) },
								"[speechLive] Ignored non-JSON text frame",
							);
						}
					}
				} catch (msgErr: unknown) {
					request.log.warn(
						{ err: msgErr instanceof Error ? msgErr.message : String(msgErr) },
						"[speechLive] Inbound message processing error",
					);
				}
			});

			clientSocket.on("close", (code: number, reason: Buffer) => {
				clientClosed = true;
				clearAuthTimer();
				finalizeBridgeQuotaAndUsage(
					baseModel || process.env.GEMINI_BIDI_MODEL || "models/gemini-3.5-transcribe-live",
				);
				request.log.info(
					{ code, reason: reason.toString("utf8") },
					"[speechLive] Client WebSocket disconnected",
				);
				bridge?.close(code, reason.toString("utf8"));
			});

			clientSocket.on("error", (err: Error) => {
				clientClosed = true;
				clearAuthTimer();
				finalizeBridgeQuotaAndUsage(
					baseModel || process.env.GEMINI_BIDI_MODEL || "models/gemini-3.5-transcribe-live",
				);
				request.log.error(
					{ err: err.message },
					"[speechLive] Client WebSocket socket error",
				);
				bridge?.close(1011, err.message);
			});
	};

	app.get("/api/speech/live", { websocket: true }, liveWsHandler);
}
