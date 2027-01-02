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
import crypto from "node:crypto";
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
	formatBidiErrorRu,
	getActiveDefaultGeminiBidiModel,
	type GeminiBidiTranscriptEvent,
} from "../speech/geminiBidiBridge.js";
import {
	getDentalSpeechBiasingTerms,
} from "../speech/dentalPrompt.js";
import { getProviderKeyPoolSummary } from "../speech/keyPool.js";
import {
	getSealedSpeechGatewayToken,
	resolveSpeechGeminiLiveWsEndpoint,
} from "../speech/speechGatewayResolver.js";
import { defineStreamRoute } from "../core/routeFactories.js";
import { BoundedTtlMap } from "../lib/boundedTtlMap.js";
import {
	getRequestIdentity,
	isStaffSessionActive,
	resolveIdentityFromTokens,
} from "../security/identity.js";
import {
	signTokenWithKeyRing,
	verifyTokenWithKeyRing,
} from "../security/keyRing.js";
import {
	fetchRoleMatrixOverrides,
	roleHasPermissionWithOverrides,
	RoleMatrixOverridesUnavailableError,
} from "../security/permissionsModules/index.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import { ensureFastifyWebsocketRegistered } from "./websocket.js";

const speechLiveLog = createApiLogger("speechLive");

const wsAuthPayloadSchema = z.record(z.string(), z.unknown());

const MAX_WS_CLOSE_REASON_BYTES = 123;
const RESERVED_WS_CLOSE_CODES = new Set([1004, 1005, 1006, 1015]);

export function sanitizeWsCloseCode(code: number): number {
	if (!Number.isInteger(code) || code < 1000 || code > 4999 || RESERVED_WS_CLOSE_CODES.has(code)) {
		return 1011;
	}
	return code;
}

export function sanitizeWsCloseReason(reason: string): string {
	const clean = reason.trim() || "Closed";
	const buf = Buffer.from(clean, "utf8");
	if (buf.length <= MAX_WS_CLOSE_REASON_BYTES) {
		return clean;
	}
	let end = MAX_WS_CLOSE_REASON_BYTES;
	while (end > 0 && ((buf[end] ?? 0) & 0b1100_0000) === 0b1000_0000) {
		end -= 1;
	}
	return buf.subarray(0, end).toString("utf8");
}

function safeCloseWsSocket(socket: WebSocket, code: number, reason: string): void {
	if (socket.readyState === socket.OPEN || socket.readyState === socket.CONNECTING) {
		socket.close(sanitizeWsCloseCode(code), sanitizeWsCloseReason(reason));
	}
}

const VALID_SAMPLE_RATE_MIN = 8_000;
const VALID_SAMPLE_RATE_MAX = 48_000;
const MAX_CUSTOM_TERMS_COUNT = 100;
const MAX_CUSTOM_TERM_LENGTH = 80;
const MAX_MEDIA_CHUNKS_PER_FRAME = 8;
const MAX_WS_BASE64_CHUNK_CHARS = 700_000;
const MAX_WS_TOTAL_BASE64_CHARS = 768_000;
const MAX_UPSTREAM_BUFFERED_AMOUNT_BYTES = 1024 * 1024;
const BACKPRESSURE_WARN_THROTTLE_MS = 5_000;

function normalizeSampleRate(raw: unknown): number | undefined {
	const num = typeof raw === "string" ? Number(raw) : typeof raw === "number" ? raw : Number.NaN;
	if (!Number.isFinite(num)) return undefined;
	const rounded = Math.round(num);
	if (rounded < VALID_SAMPLE_RATE_MIN || rounded > VALID_SAMPLE_RATE_MAX) return undefined;
	return rounded;
}

function normalizeCustomTerms(raw: unknown): string[] | undefined {
	const list = Array.isArray(raw)
		? raw.filter((item): item is string => typeof item === "string")
		: typeof raw === "string"
			? raw.split(/[,;\n]+/)
			: [];
	const normalized = list
		.map((term) => term.trim())
		.filter((term) => term.length > 0 && term.length <= MAX_CUSTOM_TERM_LENGTH)
		.slice(0, MAX_CUSTOM_TERMS_COUNT);
	return normalized.length > 0 ? normalized : undefined;
}

const wsAudioFrameSchema = z
	.object({
		type: z.enum(["auth", "session_init", "audio", "audio_chunk", "stop", "turn_complete", "ping"]).optional(),
		data: z.string().min(1).max(MAX_WS_BASE64_CHUNK_CHARS).optional(),
		audioBase64: z.string().min(1).max(MAX_WS_BASE64_CHUNK_CHARS).optional(),
		realtimeInput: z
			.object({
				mediaChunks: z
					.array(
						z
							.object({
								data: z.string().min(1).max(MAX_WS_BASE64_CHUNK_CHARS),
								mimeType: z.string().max(100).optional(),
							})
							.passthrough(),
					)
					.max(MAX_MEDIA_CHUNKS_PER_FRAME)
					.optional(),
			})
			.passthrough()
			.optional(),
	})
	.passthrough()
	.superRefine((frame, ctx) => {
		let totalChars = (frame.data?.length ?? 0) + (frame.audioBase64?.length ?? 0);
		if (frame.realtimeInput?.mediaChunks) {
			for (const chunk of frame.realtimeInput.mediaChunks) {
				totalChars += chunk.data.length;
			}
		}
		if (totalChars > MAX_WS_TOTAL_BASE64_CHARS) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				message: `Audio frame exceeds ${MAX_WS_TOTAL_BASE64_CHARS} base64 chars limit`,
			});
		}
	});

interface SpeechLiveQueryParams {
	readonly specialty?: DentalSpecialty | undefined;
	readonly sampleRate?: string | number | undefined;
	readonly customTerms?: string | undefined;
	readonly model?: string | undefined;
	readonly key?: string | undefined;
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
		typeof rawQuery.customTerms === "string" ? rawQuery.customTerms.slice(0, 4000) : undefined;
	const model = typeof rawQuery.model === "string" ? rawQuery.model.slice(0, 120) : undefined;
	const key = typeof rawQuery.key === "string" ? rawQuery.key : undefined;
	return { specialty, sampleRate, customTerms, model, key };
}

interface VerifiedWsSession {
	readonly organizationId: string;
	readonly userId: string | null;
	readonly role: string;
	readonly sessionId?: string | null | undefined;
	readonly rawStaffToken?: string | null | undefined;
	readonly ticketJti?: string | null | undefined;
	readonly specialty?: DentalSpecialty | undefined;
	readonly sampleRate?: number | undefined;
	readonly model?: string | undefined;
}

const WS_TICKET_TTL_SECONDS = 60;
const WS_FIRST_FRAME_AUTH_TIMEOUT_MS = 1200;
const MAX_PRE_BRIDGE_BUFFER_BYTES = 1_048_576;
const MAX_PRE_BRIDGE_FRAMES = 64;
const SPEECH_LIVE_REQUIRED_PERMISSIONS = [
	"clinical.read",
	"agent.read",
	"schedule.read",
] as const;

const consumedSpeechWsTickets = new BoundedTtlMap<string, true>({
	maxEntries: 10_000,
	ttlMs: (WS_TICKET_TTL_SECONDS + 30) * 1000,
});

const inFlightSpeechWsTickets = new BoundedTtlMap<string, true>({
	maxEntries: 10_000,
	ttlMs: (WS_TICKET_TTL_SECONDS + 30) * 1000,
});

const speechLiveTicketBodySchema = z
	.object({
		specialty: z.string().optional(),
		sampleRate: z.number().int().positive().optional(),
		model: z.string().optional(),
	})
	.strict();

function verifySpeechWsTicket(
	ticket: unknown,
	options?: { readonly consume?: boolean | undefined },
): VerifiedWsSession | null {
	if (typeof ticket !== "string" || ticket.trim().length === 0) return null;
	let payload: Record<string, unknown> | null = null;
	try {
		payload = verifyTokenWithKeyRing(ticket.trim());
	} catch (err: unknown) {
		speechLiveLog.warn(
			{ err: safeLogError(err) },
			"KeyRing unavailable while verifying speech WS ticket",
		);
		return null;
	}
	if (!payload || payload.purpose !== "speech_live_ws") return null;
	if (typeof payload.organizationId !== "string" || payload.organizationId.trim().length === 0) {
		return null;
	}
	const jti = typeof payload.jti === "string" ? payload.jti.trim() : "";
	if (!jti) return null;
	if (consumedSpeechWsTickets.has(jti)) {
		speechLiveLog.warn(
			{ orgId: payload.organizationId },
			"[speechLive] Rejected replayed single-use WS ticket",
		);
		return null;
	}
	if (options?.consume === true) {
		consumedSpeechWsTickets.set(jti, true);
	}
	const rawRole = typeof payload.role === "string" ? payload.role.trim() : "";
	const ticketSpecialty = parseDentalSpecialty(payload.specialty);
	const ticketSampleRate = normalizeSampleRate(payload.sampleRate);
	const ticketModel =
		typeof payload.model === "string" && payload.model.trim().length > 0
			? payload.model.trim().slice(0, 120)
			: undefined;
	return {
		organizationId: payload.organizationId,
		userId: typeof payload.userId === "string" ? payload.userId : null,
		role: rawRole || "unknown",
		sessionId: typeof payload.sessionId === "string" ? payload.sessionId : null,
		ticketJti: jti,
		...(ticketSpecialty ? { specialty: ticketSpecialty } : {}),
		...(ticketSampleRate !== undefined ? { sampleRate: ticketSampleRate } : {}),
		...(ticketModel ? { model: ticketModel } : {}),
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
			role: identity.role ?? (identity.userId ? "unknown" : "clinic"),
			sessionId: identity.sessionId,
		};
	}

	// Билет принимается СТРОГО через sec-websocket-protocol (dente-ticket.<t> / ticket.<t>)
	// или первый WS-фрейм session_init/auth. Query-параметр ?ticket= запрещён.
	const ticketCandidate = extractProtocolTicket(request);
	return verifySpeechWsTicket(ticketCandidate);
}

export async function registerSpeechLiveRoutes(
	app: FastifyInstance,
): Promise<void> {
	// Register fastify-websocket once with idempotent preClose
	await ensureFastifyWebsocketRegistered(app);

	// Status & Diagnostic endpoint
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/v1/speech/live/status",
		permission: { anyOf: ["clinical.read", "agent.read", "schedule.read"] },
		authOptions: { requireStaffToken: true, allowClinicTokenWithoutStaff: false },
		handler: async ({ principal }) => {
			const proxyStatus = getNetworkShieldStatus();
			const keyPool = getProviderKeyPoolSummary("google_speech");
			const activeTerms = getDentalSpeechBiasingTerms("universal");
			const liveRoute = resolveSpeechGeminiLiveWsEndpoint({
				explicitEndpoint: process.env.GEMINI_BIDI_WS_ENDPOINT,
			});
			const isAdminRole =
				principal.role === "owner" ||
				principal.role === "admin" ||
				principal.role === "administrator" ||
				principal.role === "system_admin";
			const hasSealedGatewayToken = Boolean(getSealedSpeechGatewayToken());
			const available =
				liveRoute.mode === "sealed_gateway"
					? hasSealedGatewayToken
					: keyPool.availableKeyCount > 0;
			const reason = available
				? null
				: liveRoute.mode === "sealed_gateway" && !hasSealedGatewayToken
					? "gateway_token_missing"
					: "unavailable";

			const baseStatus = {
				ok: true,
				available,
				reason,
				provider: "gemini_transcribe_live",
				model:
					process.env.GEMINI_BIDI_MODEL ||
					process.env.GEMINI_LIVE_STT_MODEL ||
					getActiveDefaultGeminiBidiModel(),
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

			if (!isAdminRole) {
				return baseStatus;
			}

			return {
				...baseStatus,
				endpoint: liveRoute.url,
				routing: liveRoute.mode,
				proxy: {
					enabled: proxyStatus.enabled,
					url: proxyStatus.proxyUrlMasked,
					protocol: proxyStatus.protocol,
					host: proxyStatus.host,
					port: proxyStatus.port,
					hasAuth: proxyStatus.hasAuth,
				},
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
						process.env.GEMINI_LIVE_STT_MODEL ??
						getActiveDefaultGeminiBidiModel(),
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

		let ticket: string;
		const ticketSpecialty = parseDentalSpecialty(parsedBody.data.specialty);
		const ticketSampleRate = normalizeSampleRate(parsedBody.data.sampleRate);
		const ticketModel =
			typeof parsedBody.data.model === "string" && parsedBody.data.model.trim().length > 0
				? parsedBody.data.model.trim().slice(0, 120)
				: undefined;
		try {
			const signed = signTokenWithKeyRing(
				{
					purpose: "speech_live_ws",
					jti: crypto.randomUUID(),
					organizationId,
					userId: principal?.userId ?? null,
					role: principal?.role ?? "clinic",
					...(principal?.sessionId ? { sessionId: principal.sessionId } : {}),
					...(ticketSpecialty ? { specialty: ticketSpecialty } : {}),
					...(ticketSampleRate !== undefined ? { sampleRate: ticketSampleRate } : {}),
					...(ticketModel ? { model: ticketModel } : {}),
				},
				WS_TICKET_TTL_SECONDS,
			);
			ticket = signed.token;
		} catch (secretErr: unknown) {
			speechLiveLog.warn(
				{ err: safeLogError(secretErr) },
				"KeyRing unavailable while issuing speech WS ticket",
			);
			return reply.status(503).send({
				ok: false,
				error: "AuthNotConfigured",
				message: "Секрет подписи токенов не настроен",
			});
		}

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
		authOptions: { requireStaffToken: true, allowClinicTokenWithoutStaff: false },
		handler: async ({ organizationId, principal, request, reply }) =>
			issueWsTicket({ organizationId, principal, request, reply }),
	});

	// WebSocket Live Transcription Handler
	const liveWsHandler = (clientSocket: WebSocket, request: FastifyRequest) => {
			const query = readSpeechLiveQueryParams(request.query);
			const baseSpecialty = query.specialty;
			const baseSampleRate = normalizeSampleRate(query.sampleRate) ?? 16000;
			const baseCustomTerms = normalizeCustomTerms(query.customTerms);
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
			let pendingPcmFrames: Array<Buffer | ArrayBuffer | string> = [];
			let pendingPcmBytes = 0;
			let pendingEndAudioStream = false;
			let lastBackpressureWarnAtMs = 0;

			const sendAudioWithBackpressure = (
				targetBridge: GeminiBidiBridge,
				payload: Buffer | ArrayBuffer | string,
			): void => {
				if (targetBridge.bufferedAmount >= MAX_UPSTREAM_BUFFERED_AMOUNT_BYTES) {
					const now = Date.now();
					if (now - lastBackpressureWarnAtMs >= BACKPRESSURE_WARN_THROTTLE_MS) {
						lastBackpressureWarnAtMs = now;
						request.log.warn(
							{
								bufferedAmount: targetBridge.bufferedAmount,
								maxBufferedBytes: MAX_UPSTREAM_BUFFERED_AMOUNT_BYTES,
							},
							"[speechLive] Upstream Gemini BiDi socket backpressured; dropping excess audio frame",
						);
					}
					return;
				}
				targetBridge.sendAudio(payload);
			};

			const clearPendingFrames = () => {
				pendingPcmFrames = [];
				pendingPcmBytes = 0;
				pendingEndAudioStream = false;
			};

			const enqueuePendingFrame = (frame: Buffer | ArrayBuffer | string) => {
				const frameBytes =
					typeof frame === "string" ? Buffer.byteLength(frame, "utf8") : frame.byteLength;
				if (frameBytes <= 0 || frameBytes > MAX_PRE_BRIDGE_BUFFER_BYTES) {
					request.log.warn(
						{ frameBytes, maxBytes: MAX_PRE_BRIDGE_BUFFER_BYTES },
						"[speechLive] Dropped oversized or empty pre-bridge PCM frame",
					);
					return;
				}
				let droppedFrames = 0;
				while (
					pendingPcmFrames.length >= MAX_PRE_BRIDGE_FRAMES ||
					pendingPcmBytes + frameBytes > MAX_PRE_BRIDGE_BUFFER_BYTES
				) {
					const dropped = pendingPcmFrames.shift();
					if (!dropped) break;
					droppedFrames += 1;
					pendingPcmBytes -=
						typeof dropped === "string" ? Buffer.byteLength(dropped, "utf8") : dropped.byteLength;
				}
				if (droppedFrames > 0) {
					request.log.warn(
						{ droppedFrames, maxFrames: MAX_PRE_BRIDGE_FRAMES, maxBytes: MAX_PRE_BRIDGE_BUFFER_BYTES },
						"[speechLive] Pre-bridge PCM buffer hit ceiling; dropped oldest frame(s)",
					);
				}
				pendingPcmFrames.push(frame);
				pendingPcmBytes += frameBytes;
			};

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
					}).catch((err: unknown) => {
						request.log.warn(
							{ err, organizationId: guard.organizationId },
							"[speechLive] Failed to record live audio AI usage",
						);
					});
				} else {
					void guard.releaseReservation().catch((err: unknown) => {
						request.log.warn(
							{ err, organizationId: guard.organizationId },
							"[speechLive] Failed to release live audio quota reservation",
						);
					});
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
				clearPendingFrames();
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
				ackType?: "auth_ok" | "session_ready" | undefined,
			) => {
				if (bridge || bridgeStarting || clientClosed) return;
				bridgeStarting = true;
				let claimedInFlightTicketJti: string | null = null;
				const releaseInFlightTicket = () => {
					if (claimedInFlightTicketJti) {
						inFlightSpeechWsTickets.delete(claimedInFlightTicketJti);
						claimedInFlightTicketJti = null;
					}
				};
				if (session.ticketJti) {
					if (
						consumedSpeechWsTickets.has(session.ticketJti) ||
						inFlightSpeechWsTickets.has(session.ticketJti)
					) {
						bridgeStarting = false;
						clearPendingFrames();
						rejectUnauthorized("replayed_ws_ticket");
						return;
					}
					// Atomically claim ticket before first await to eliminate TOCTOU replay window.
					inFlightSpeechWsTickets.set(session.ticketJti, true);
					claimedInFlightTicketJti = session.ticketJti;
				}
				try {
				if (session.userId) {
					const staffSessionActive = await isStaffSessionActive(
						request,
						session.organizationId,
						session.userId,
						session.sessionId ?? null,
						session.rawStaffToken ?? null,
					);
					if (!staffSessionActive) {
						bridgeStarting = false;
						clearPendingFrames();
						rejectUnauthorized("revoked_staff_session");
						return;
					}
				}
				const isClinicTokenPrincipal =
					session.userId === null && session.role === "clinic";
				if (isClinicTokenPrincipal) {
					bridgeStarting = false;
					clearPendingFrames();
					rejectUnauthorized("bare_clinic_token_ws_rejected");
					return;
				}
				{
					let roleOverrides: Record<string, Record<string, string | boolean>> | null = null;
					if (isValidPrivacyOrgUuid(session.organizationId)) {
						try {
							roleOverrides = await fetchRoleMatrixOverrides(session.organizationId);
						} catch (err: unknown) {
							if (err instanceof RoleMatrixOverridesUnavailableError) {
								request.log.error(
									{ err: safeLogError(err), organizationId: session.organizationId },
									"[speechLive] Role matrix overrides unavailable (fail-closed)",
								);
								bridgeStarting = false;
								clearPendingFrames();
								clearAuthTimer();
								if (clientSocket.readyState === clientSocket.OPEN) {
									clientSocket.send(
										JSON.stringify({
											type: "error",
											code: "RoleMatrixOverridesUnavailable",
											message: "Не удалось проверить права доступа. Повторите подключение позже.",
											timestampMs: Date.now(),
										}),
									);
									clientSocket.close(1011, "Role matrix unavailable");
								} else {
									safeCloseWsSocket(clientSocket, 1011, "Role matrix unavailable");
								}
								return;
							}
							throw err;
						}
					}
					const hasSpeechPermission = SPEECH_LIVE_REQUIRED_PERMISSIONS.some((perm) =>
						roleHasPermissionWithOverrides(session.role, perm, roleOverrides),
					);
					if (!hasSpeechPermission) {
						bridgeStarting = false;
						clearPendingFrames();
						clearAuthTimer();
						request.log.warn(
							{
								route: "/api/speech/live",
								role: session.role,
								orgId: session.organizationId,
								hasUserId: Boolean(session.userId),
							},
							"[speechLive] Rejected WebSocket connection due to insufficient RBAC role",
						);
						if (clientSocket.readyState === clientSocket.OPEN) {
							clientSocket.send(
								JSON.stringify({
									type: "error",
									code: "PermissionDenied",
									message: "Недостаточно прав для голосовой диктовки.",
									timestampMs: Date.now(),
								}),
							);
							clientSocket.close(4003, "Forbidden");
						} else {
							safeCloseWsSocket(clientSocket, 4003, "Forbidden");
						}
						return;
					}
				}
				const specialty = overrides?.specialty ?? session.specialty ?? baseSpecialty;
				const sampleRate = overrides?.sampleRate ?? session.sampleRate ?? baseSampleRate;
				const customTerms = overrides?.customTerms ?? baseCustomTerms;
				const model = overrides?.model ?? session.model ?? baseModel;
				const effectiveModel =
					model ||
					process.env.GEMINI_BIDI_MODEL ||
					process.env.GEMINI_LIVE_STT_MODEL ||
					getActiveDefaultGeminiBidiModel();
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
					clearPendingFrames();
					const isKnownGuardError =
						guardErr instanceof AiPrivacyBlockedError ||
						guardErr instanceof AiQuotaExceededError ||
						guardErr instanceof AiByokKeyRequiredError;
					const errCode = isKnownGuardError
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
					const rawErrMsg =
						guardErr instanceof Error ? guardErr.message : String(guardErr);
					const publicErrMsg = isKnownGuardError
						? rawErrMsg
						: "Не удалось проверить лимиты и правила доступа для голосовой диктовки.";
					request.log.warn(
						{ orgId: session.organizationId, code: errCode, message: rawErrMsg },
						"[speechLive] Blocked outbound Gemini BiDi bridge by 152-FZ / Quota guard",
					);
					if (clientSocket.readyState === clientSocket.OPEN) {
						clientSocket.send(
							JSON.stringify({
								type: "error",
								code: errCode,
								message: publicErrMsg,
								timestampMs: Date.now(),
							}),
						);
						clientSocket.close(wsCloseCode, errCode);
					}
					return;
				}

				if (clientClosed) {
					bridgeStarting = false;
					clearPendingFrames();
					finalizeBridgeQuotaAndUsage(effectiveModel);
					return;
				}

				// Consume single-use WS ticket strictly AFTER session, RBAC, and outbound guard checks pass.
				if (session.ticketJti) {
					if (consumedSpeechWsTickets.has(session.ticketJti)) {
						bridgeStarting = false;
						clearPendingFrames();
						finalizeBridgeQuotaAndUsage(effectiveModel);
						rejectUnauthorized("replayed_ws_ticket");
						return;
					}
					consumedSpeechWsTickets.set(session.ticketJti, true);
					releaseInFlightTicket();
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

				const framesToReplay = pendingPcmFrames;
				const replayEndStream = pendingEndAudioStream;
				clearPendingFrames();
				for (const bufferedFrame of framesToReplay) {
					sendAudioWithBackpressure(activeBridge, bufferedFrame);
				}
				if (replayEndStream) {
					activeBridge.endAudioStream();
				}

				let ackSent = false;
				const emitAckOnce = () => {
					if (ackSent || !ackType) return;
					if (clientSocket.readyState === clientSocket.OPEN && !clientClosed) {
						ackSent = true;
						clientSocket.send(
							JSON.stringify({
								type: ackType,
								organizationId: session.organizationId,
								timestampMs: Date.now(),
							}),
						);
					}
				};

				activeBridge.on("setup_complete", () => {
					if (bridgeConnectedAtMs === null) {
						bridgeConnectedAtMs = Date.now();
					}
					emitAckOnce();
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
					const safeMessage = formatBidiErrorRu(err.message);
					request.log.error(
						{ err: err.message },
						"[speechLive] Gemini BiDi Bridge error",
					);
					if (clientSocket.readyState === clientSocket.OPEN) {
						clientSocket.send(
							JSON.stringify({
								type: "error",
								message: safeMessage,
								timestampMs: Date.now(),
							}),
						);
					}
				});

				activeBridge.on(
					"model_fallback",
					(info: { previousModel: string; nextModel: string; reason: string; timestampMs: number }) => {
						request.log.warn(info, "[speechLive] Switched Live STT model fallback");
						if (clientSocket.readyState === clientSocket.OPEN) {
							clientSocket.send(
								JSON.stringify({
									type: "model_fallback",
									previousModel: info.previousModel,
									nextModel: info.nextModel,
									timestampMs: info.timestampMs,
								}),
							);
						}
					},
				);

				activeBridge.on("close", (code: number, reason: string) => {
					finalizeBridgeQuotaAndUsage(activeBridge.activeModel || effectiveModel);
					request.log.info(
						{ code, reason },
						"[speechLive] Gemini BiDi Bridge closed",
					);
					safeCloseWsSocket(clientSocket, code, reason || "Bridge Closed");
				});

				activeBridge
					.connect()
					.then(() => {
						emitAckOnce();
					})
					.catch((connectErr: unknown) => {
						finalizeBridgeQuotaAndUsage(activeBridge.activeModel || effectiveModel);
						const connectMsg =
							connectErr instanceof Error ? connectErr.message : String(connectErr);
						const safeMessage = formatBidiErrorRu(connectMsg);
						request.log.error(
							{ err: connectMsg },
							"[speechLive] Failed to initiate Gemini BiDi Bridge connection",
						);
						if (clientSocket.readyState === clientSocket.OPEN) {
							clientSocket.send(
								JSON.stringify({
									type: "error",
									message: safeMessage,
									timestampMs: Date.now(),
								}),
							);
							safeCloseWsSocket(clientSocket, 1011, "Bridge Connection Error");
						}
					});
				} catch (startErr: unknown) {
					bridgeStarting = false;
					clearPendingFrames();
					throw startErr;
				} finally {
					releaseInFlightTicket();
				}
			};

			const handleStartBridgeError = (startErr: unknown, modelHint: string): void => {
				bridgeStarting = false;
				clearPendingFrames();
				finalizeBridgeQuotaAndUsage(modelHint);
				const safeMessage = "Не удалось запустить потоковое распознавание речи. Повторите попытку.";
				request.log.error(
					{ err: safeLogError(startErr) },
					"[speechLive] Unexpected error while starting Gemini BiDi Bridge",
				);
				if (clientSocket.readyState === clientSocket.OPEN) {
					clientSocket.send(
						JSON.stringify({
							type: "error",
							code: "BridgeStartFailed",
							message: safeMessage,
							timestampMs: Date.now(),
						}),
					);
				}
				safeCloseWsSocket(clientSocket, 1011, "Bridge Start Error");
			};

			if (activeSession) {
				const initialModelHint =
					activeSession.model ||
					baseModel ||
					process.env.GEMINI_BIDI_MODEL ||
					process.env.GEMINI_LIVE_STT_MODEL ||
					getActiveDefaultGeminiBidiModel();
				void startBridge(activeSession, undefined, "session_ready").catch((err: unknown) => {
					handleStartBridgeError(err, initialModelHint);
				});
			} else {
				authTimer = setTimeout(() => {
					if (!activeSession) {
						rejectUnauthorized("first_frame_auth_timeout");
					}
				}, WS_FIRST_FRAME_AUTH_TIMEOUT_MS);
				authTimer.unref?.();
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
							const rawStaffToken =
								typeof authMsg.staffToken === "string" && authMsg.staffToken.trim().length > 0
									? authMsg.staffToken.trim()
									: null;
							const tokenIdentity = resolveIdentityFromTokens(
								typeof authMsg.clinicToken === "string" ? authMsg.clinicToken : null,
								rawStaffToken,
							);
							if (tokenIdentity.verified && tokenIdentity.organizationId) {
								verified = {
									organizationId: tokenIdentity.organizationId,
									userId: tokenIdentity.userId,
									role: tokenIdentity.role ?? (tokenIdentity.userId ? "unknown" : "clinic"),
									sessionId: tokenIdentity.sessionId,
									rawStaffToken,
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
						const initSampleRate = normalizeSampleRate(authMsg.sampleRate);
						const initModel = typeof authMsg.model === "string" ? authMsg.model.slice(0, 120) : undefined;
						const initCustomTerms = normalizeCustomTerms(authMsg.customTerms);
						const ackType = authMsg.type === "auth" ? "auth_ok" : "session_ready";

						const initModelHint =
							initModel ||
							verified.model ||
							baseModel ||
							process.env.GEMINI_BIDI_MODEL ||
							process.env.GEMINI_LIVE_STT_MODEL ||
							getActiveDefaultGeminiBidiModel();
						void startBridge(
							verified,
							{
								specialty: initSpecialty,
								sampleRate: initSampleRate,
								customTerms: initCustomTerms,
								model: initModel,
							},
							ackType,
						).catch((err: unknown) => {
							handleStartBridgeError(err, initModelHint);
						});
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
					if (!activeBridge) {
						if (!bridgeStarting) return;
						if (treatAsBinary) {
							if (Buffer.isBuffer(data) || data instanceof ArrayBuffer) {
								enqueuePendingFrame(data);
							} else if (Array.isArray(data)) {
								enqueuePendingFrame(Buffer.concat(data));
							}
							return;
						}
						const preText = data.toString();
						try {
							const parsedRaw: unknown = JSON.parse(preText);
							const parsedFrame = wsAudioFrameSchema.safeParse(parsedRaw);
							if (!parsedFrame.success) return;
							const frame = parsedFrame.data;
							if (
								(frame.type === "audio" || frame.type === "audio_chunk") &&
								(frame.data || frame.audioBase64)
							) {
								const chunkPayload = frame.data ?? frame.audioBase64;
								if (chunkPayload) enqueuePendingFrame(chunkPayload);
							} else if (frame.type === "stop" || frame.type === "turn_complete") {
								pendingEndAudioStream = true;
							} else if (frame.realtimeInput?.mediaChunks) {
								for (const chunk of frame.realtimeInput.mediaChunks) {
									if (chunk.data) enqueuePendingFrame(chunk.data);
								}
							}
						} catch (preParseErr: unknown) {
							const trimmedPre = preText.trim();
							if (
								trimmedPre.length > 0 &&
								trimmedPre.length <= MAX_WS_TOTAL_BASE64_CHARS &&
								/^[A-Za-z0-9+/=]+$/.test(trimmedPre)
							) {
								enqueuePendingFrame(trimmedPre);
							} else {
								request.log.debug(
									{ err: safeLogError(preParseErr) },
									"[speechLive] Ignored non-JSON text frame before bridge ready",
								);
							}
						}
						return;
					}

					if (treatAsBinary) {
						// Binary audio frame (PCM)
						if (Buffer.isBuffer(data) || data instanceof ArrayBuffer) {
							sendAudioWithBackpressure(activeBridge, data);
						} else if (Array.isArray(data)) {
							sendAudioWithBackpressure(activeBridge, Buffer.concat(data));
						}
						return;
					}

					const text = data.toString();
					try {
						const parsedRaw: unknown = JSON.parse(text);
						const parsedFrame = wsAudioFrameSchema.safeParse(parsedRaw);
						if (!parsedFrame.success) {
							request.log.debug("[speechLive] Ignored invalid JSON audio/control frame");
							return;
						}
						const frame = parsedFrame.data;

						if (frame.type === "auth" || frame.type === "session_init") {
							return;
						}

						if (
							(frame.type === "audio" || frame.type === "audio_chunk") &&
							(frame.data || frame.audioBase64)
						) {
							// Base64 PCM audio chunk
							const chunkPayload = frame.data ?? frame.audioBase64;
							if (chunkPayload) {
								sendAudioWithBackpressure(activeBridge, chunkPayload);
							}
							return;
						}

						if (frame.type === "stop" || frame.type === "turn_complete") {
							activeBridge.endAudioStream();
							return;
						}

						if (frame.type === "ping") {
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

						if (frame.realtimeInput?.mediaChunks) {
							// Raw Gemini protocol forward
							for (const chunk of frame.realtimeInput.mediaChunks) {
								if (chunk.data) {
									sendAudioWithBackpressure(activeBridge, chunk.data);
								}
							}
							return;
						}
					} catch (payloadErr: unknown) {
						// Non-JSON text payload: if bounded base64 encoded audio, attempt sending
						const trimmedPost = text.trim();
						if (
							trimmedPost.length > 0 &&
							trimmedPost.length <= MAX_WS_TOTAL_BASE64_CHARS &&
							/^[A-Za-z0-9+/=]+$/.test(trimmedPost)
						) {
							sendAudioWithBackpressure(activeBridge, trimmedPost);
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
				clearPendingFrames();
				finalizeBridgeQuotaAndUsage(
					bridge?.activeModel ||
						baseModel ||
						process.env.GEMINI_BIDI_MODEL ||
						process.env.GEMINI_LIVE_STT_MODEL ||
						getActiveDefaultGeminiBidiModel(),
				);
				request.log.info(
					{ code, reason: reason.toString("utf8") },
					"[speechLive] Client WebSocket disconnected",
				);
				bridge?.close(
					sanitizeWsCloseCode(code),
					sanitizeWsCloseReason(reason.toString("utf8")),
				);
			});

			clientSocket.on("error", (err: Error) => {
				clientClosed = true;
				clearAuthTimer();
				clearPendingFrames();
				finalizeBridgeQuotaAndUsage(
					bridge?.activeModel ||
						baseModel ||
						process.env.GEMINI_BIDI_MODEL ||
						process.env.GEMINI_LIVE_STT_MODEL ||
						getActiveDefaultGeminiBidiModel(),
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
