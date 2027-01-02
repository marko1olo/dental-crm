/**
 * @file bidiConnectionManager.ts
 * @description Resilient WebSocket connection management for Google Gemini 3.5 Transcribe Live,
 * handling auth rotation, network shield routing, server message parsing, and incremental transcription.
 */

import { Buffer } from "node:buffer";
import { EventEmitter } from "node:events";
import { URL } from "node:url";
import WebSocket, { type ClientOptions, type Data } from "ws";
import { z } from "zod";
import { getNetworkShieldWsAgent } from "../../ai/network/networkShield.js";
import {
	assertAiPrivacyAllowsOutbound,
	getActiveAiPrivacyContext,
	isValidPrivacyOrgUuid,
	normalizeAiPrivacyMode,
	prepareAiOutboundGuard,
	recordAiUsage,
	resolveCurrentOrganizationId,
	type PreparedAiOutboundGuard,
} from "../../ai/privacy/index.js";
import {
	keyRetryLimit,
	recordProviderKeyFailure,
	recordProviderKeySuccess,
	selectProviderKey,
	type SpeechProviderKeyCandidate,
} from "../keyPool.js";
import {
	BidiAudioStreamer,
	buildBidiMediaChunkFrame,
} from "./audioStreamer.js";
import { buildBidiSetupFrame } from "./dentalVocabulary.js";
import {
	getActiveDefaultGeminiBidiModel,
	getActiveGeminiBidiModelCascade,
	DEFAULT_MAX_BIDI_BUFFER_BYTES,
	DEFAULT_SAMPLE_RATE,
	type GeminiBidiBridgeOptions,
	type GeminiBidiGoAwayEvent,
	type GeminiBidiParsedMessage,
	type GeminiBidiSessionResumptionUpdate,
	type GeminiBidiUsageMetadata,
	type SpeechWebSocketLike,
} from "./types.js";
import {
	buildSealedSpeechAuthHeaders,
	resolveSpeechGeminiLiveWsEndpoint,
} from "../speechGatewayResolver.js";
import { sanitizeProviderErrorMessage } from "../keys/keyHashing.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("geminiBidiBridge");

/**
 * Parses incoming server message from Google Gemini Live WebSocket.
 *
 * CRITICAL RULE:
 * - serverContent.interimInputTranscription.text -> { type: 'interim', text: ... }
 * - serverContent.inputTranscription.text -> { type: 'final', text: ... }
 * - ZERO searching in modelTurn.parts for Live STT transcription!
 */
const bidiServerMessageSchema = z
	.object({
		setupComplete: z.unknown().optional(),
		goAway: z
			.object({
				timeLeft: z.string().optional(),
			})
			.passthrough()
			.optional(),
		sessionResumptionUpdate: z
			.object({
				newHandle: z.string().optional(),
				resumable: z.boolean().optional(),
			})
			.passthrough()
			.optional(),
		usageMetadata: z
			.object({
				promptTokenCount: z.number().finite().nonnegative().optional(),
				responseTokenCount: z.number().finite().nonnegative().optional(),
				totalTokenCount: z.number().finite().nonnegative().optional(),
				cachedContentTokenCount: z.number().finite().nonnegative().optional(),
				thoughtsTokenCount: z.number().finite().nonnegative().optional(),
			})
			.passthrough()
			.optional(),
		error: z
			.object({
				code: z.union([z.number(), z.string()]).optional(),
				message: z.string().optional(),
				status: z.string().optional(),
			})
			.passthrough()
			.optional(),
		serverContent: z
			.object({
				turnComplete: z.boolean().optional(),
				interrupted: z.boolean().optional(),
				modelTurn: z
					.object({
						parts: z
							.array(
								z
									.object({
										text: z.string().optional(),
										thought: z.boolean().optional(),
									})
									.passthrough(),
							)
							.optional(),
					})
					.passthrough()
					.optional(),
				interimInputTranscription: z
					.object({ text: z.string().optional() })
					.passthrough()
					.optional(),
				inputTranscription: z
					.object({ text: z.string().optional() })
					.passthrough()
					.optional(),
			})
			.passthrough()
			.optional(),
	})
	.passthrough();

const MAX_BIDI_WS_PAYLOAD_BYTES = 4 * 1024 * 1024;
const BIDI_WS_HANDSHAKE_TIMEOUT_MS = 10_000;

export function parseBidiServerMessage(
	data: Data | string,
): GeminiBidiParsedMessage | null {
	try {
		const rawStr =
			typeof data === "string"
				? data
				: Buffer.isBuffer(data)
					? data.toString("utf8")
					: Array.isArray(data)
						? Buffer.concat(data).toString("utf8")
						: Buffer.from(data).toString("utf8");

		if (!rawStr.trim()) {
			return null;
		}

		const parsedRaw: unknown = JSON.parse(rawStr);
		const validated = bidiServerMessageSchema.safeParse(parsedRaw);
		if (!validated.success) {
			return null;
		}
		const payload = validated.data;

		if (payload.setupComplete !== undefined) {
			return { isSetupComplete: true };
		}

		if (payload.error) {
			return {
				isSetupComplete: false,
				error: {
					code: Number(payload.error.code ?? 500),
					message: String(payload.error.message ?? "Gemini Live STT error"),
					status: payload.error.status
						? String(payload.error.status)
						: undefined,
				},
			};
		}

		const goAway: GeminiBidiGoAwayEvent | undefined = payload.goAway
			? {
					...(payload.goAway.timeLeft !== undefined
						? { timeLeft: payload.goAway.timeLeft }
						: {}),
				}
			: undefined;
		const sessionResumptionUpdate: GeminiBidiSessionResumptionUpdate | undefined =
			payload.sessionResumptionUpdate
				? {
						...(payload.sessionResumptionUpdate.newHandle !== undefined
							? { newHandle: payload.sessionResumptionUpdate.newHandle }
							: {}),
						...(payload.sessionResumptionUpdate.resumable !== undefined
							? { resumable: payload.sessionResumptionUpdate.resumable }
							: {}),
					}
				: undefined;
		const usageMetadata: GeminiBidiUsageMetadata | undefined = payload.usageMetadata
			? {
					...(payload.usageMetadata.promptTokenCount !== undefined
						? { promptTokenCount: payload.usageMetadata.promptTokenCount }
						: {}),
					...(payload.usageMetadata.responseTokenCount !== undefined
						? { responseTokenCount: payload.usageMetadata.responseTokenCount }
						: {}),
					...(payload.usageMetadata.totalTokenCount !== undefined
						? { totalTokenCount: payload.usageMetadata.totalTokenCount }
						: {}),
					...(payload.usageMetadata.cachedContentTokenCount !== undefined
						? { cachedContentTokenCount: payload.usageMetadata.cachedContentTokenCount }
						: {}),
					...(payload.usageMetadata.thoughtsTokenCount !== undefined
						? { thoughtsTokenCount: payload.usageMetadata.thoughtsTokenCount }
						: {}),
				}
			: undefined;
		const extraMeta = {
			...(goAway ? { goAway } : {}),
			...(sessionResumptionUpdate ? { sessionResumptionUpdate } : {}),
			...(usageMetadata ? { usageMetadata } : {}),
		};

		const serverContent = payload.serverContent;
		if (serverContent) {
			const isTurnComplete = Boolean(serverContent.turnComplete);
			const isInterrupted = serverContent.interrupted === true;

			// 1. Interim user input transcription (ignore thought: true payloads)
			if (
				serverContent.interimInputTranscription &&
				typeof serverContent.interimInputTranscription.text === "string" &&
				Reflect.get(serverContent.interimInputTranscription, "thought") !== true
			) {
				const text = serverContent.interimInputTranscription.text;
				return {
					isSetupComplete: false,
					turnComplete: isTurnComplete,
					...(isInterrupted ? { interrupted: true } : {}),
					transcript: {
						type: "interim",
						text,
						timestampMs: Date.now(),
						raw: payload,
					},
					...extraMeta,
				};
			}

			// 2. Finalized user input transcription (ignore thought: true payloads)
			if (
				serverContent.inputTranscription &&
				typeof serverContent.inputTranscription.text === "string" &&
				Reflect.get(serverContent.inputTranscription, "thought") !== true
			) {
				const text = serverContent.inputTranscription.text;
				return {
					isSetupComplete: false,
					turnComplete: isTurnComplete,
					...(isInterrupted ? { interrupted: true } : {}),
					transcript: {
						type: "final",
						text,
						timestampMs: Date.now(),
						raw: payload,
					},
					...extraMeta,
				};
			}

			if (isTurnComplete || isInterrupted) {
				return {
					isSetupComplete: false,
					turnComplete: isTurnComplete,
					...(isInterrupted ? { interrupted: true } : {}),
					...extraMeta,
				};
			}
		}

		if (goAway || sessionResumptionUpdate || usageMetadata) {
			return {
				isSetupComplete: false,
				...extraMeta,
			};
		}

		return null;
	} catch (err) {
		logger.debug({ err: safeLogError(err) }, "Failed to parse Gemini Bidi server message");
		return null;
	}
}

/**
 * Checks if a close code or error requires key rotation.
 */
export function isBidiKeyRotationError(
	codeOrError:
		| number
		| {
				code?: number | undefined;
				status?: string | undefined;
				message?: string | undefined;
		  },
): boolean {
	if (typeof codeOrError === "number") {
		return (
			codeOrError === 1008 ||
			codeOrError === 403 ||
			codeOrError === 429 ||
			codeOrError === 401
		);
	}

	const code = codeOrError.code;
	const status = (codeOrError.status || "").toUpperCase();
	const msg = (codeOrError.message || "").toLowerCase();

	if (code === 1008 || code === 403 || code === 429 || code === 401) {
		return true;
	}

	if (
		status === "UNAUTHENTICATED" ||
		status === "PERMISSION_DENIED" ||
		status === "RESOURCE_EXHAUSTED"
	) {
		return true;
	}

	return /quota|rate limit|unauthorized|forbidden|invalid api key|key not valid|permission denied/i.test(
		msg,
	);
}

/**
 * Checks if a close code or error indicates unsupported/deprecated model (triggers Live 1 -> 3.5 fallback).
 */
export function isBidiModelUnsupportedError(
	codeOrError:
		| number
		| {
				code?: number | undefined;
				status?: string | undefined;
				message?: string | undefined;
		  },
): boolean {
	if (typeof codeOrError === "number") {
		return codeOrError === 404 || codeOrError === 410;
	}
	const code = codeOrError.code;
	const status = (codeOrError.status || "").toUpperCase();
	const msg = (codeOrError.message || "").toLowerCase();
	if (code === 404 || code === 410 || status === "NOT_FOUND") {
		return true;
	}
	if (code === 1008 || code === 1007 || code === 400 || status === "INVALID_ARGUMENT") {
		return /not found|unsupported|unknown model|model.*not.*available|does not exist|not supported for bidi/i.test(
			msg,
		);
	}
	return /model.*(?:not found|not supported|unsupported|does not exist|not available)|publishers\/google\/models.*404/i.test(
		msg,
	);
}

/**
 * Formats provider/network errors into safe Russian clinician-friendly messages (no secrets, URLs, or ECONNREFUSED).
 */
export function formatBidiErrorRu(rawMessage: string): string {
	const scrubbed = sanitizeProviderErrorMessage(rawMessage);
	const lower = scrubbed.toLowerCase();
	if (/429|quota|resource_exhausted|rate limit/.test(lower)) {
		return "Сервис распознавания речи временно перегружен. Повторите диктовку через минуту.";
	}
	if (/401|403|unauthenticated|permission_denied|invalid api key|key not valid/.test(lower)) {
		return "Не удалось подтвердить доступ к сервису распознавания речи. Проверьте настройки подключения.";
	}
	if (/404|not found|unsupported|unknown model/.test(lower)) {
		return "Выбранная модель потокового распознавания недоступна. Пробуем резервный режим.";
	}
	if (/econnrefused|enotfound|etimedout|timeout|socket|network|1006|1011|503|502/.test(lower)) {
		return "Нет устойчивого соединения с сервисом распознавания речи. Повторите попытку.";
	}
	return "Сбой потокового распознавания речи. Проверьте микрофон и повторите попытку.";
}

/**
 * GeminiBidiBridge manages a resilient, live bidirectional connection to Google Gemini Transcribe Live
 * (`gemini-transcribe-live-1` with automatic 404/unsupported fallback to `gemini-3.5-transcribe-live`),
 * handling audio streaming, transcript dispatching, SOCKS5 proxy tunneling, and automatic key rotation.
 */
export class GeminiBidiBridge extends EventEmitter {
	private readonly options: GeminiBidiBridgeOptions;
	private readonly modelCascade: readonly string[];
	private modelCascadeIndex = 0;
	private currentKey: SpeechProviderKeyCandidate | null = null;
	private readonly triedFingerprints = new Set<string>();
	private ws: SpeechWebSocketLike | null = null;
	private isConnected = false;
	private isSetupDone = false;
	private isClosed = false;
	private reconnectAttempts = 0;
	private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
	private readonly maxRetries: number;
	private readonly streamer: BidiAudioStreamer;
	private fullFinalizedText = "";
	private currentInterimText = "";
	private usingSealedGateway = false;
	private activeGuard: PreparedAiOutboundGuard | null = null;
	private guardConnectedAtMs: number | null = null;
	private guardFinalized = false;
	private sessionResumeHandle: string | null = null;
	private lastUsageMetadata: GeminiBidiUsageMetadata | null = null;
	private isResumingFromGoAway = false;
	private isFallingBackModel = false;
	private pendingEndAudioStream = false;

	constructor(options: GeminiBidiBridgeOptions = {}) {
		super();
		const explicitModel =
			options.model ||
			process.env.GEMINI_BIDI_MODEL ||
			process.env.GEMINI_LIVE_STT_MODEL ||
			"";
		const liveCascade = getActiveGeminiBidiModelCascade();
		this.modelCascade = explicitModel
			? Array.from(new Set([explicitModel, ...liveCascade]))
			: [...liveCascade];
		const initialModel = this.modelCascade[0] ?? getActiveDefaultGeminiBidiModel();
		this.options = {
			endpoint:
				options.endpoint ||
				process.env.GEMINI_BIDI_WS_ENDPOINT ||
				process.env.GEMINI_LIVE_WS_ENDPOINT,
			sampleRate: options.sampleRate || DEFAULT_SAMPLE_RATE,
			providerId: options.providerId || "google_speech",
			...options,
			model: initialModel,
		};

		const provider = this.options.providerId || "google_speech";
		this.maxRetries =
			options.maxRetryAttempts ??
			Math.max(1, keyRetryLimit(provider) || 8);

		const maxBufferBytes =
			options.maxBufferSizeBytes ?? DEFAULT_MAX_BIDI_BUFFER_BYTES;
		this.streamer = new BidiAudioStreamer(maxBufferBytes);
	}

	public get activeModel(): string {
		return this.modelCascade[this.modelCascadeIndex] ?? this.options.model ?? getActiveDefaultGeminiBidiModel();
	}

	public get activeKeyFingerprint(): string | null {
		return this.currentKey?.fingerprint ?? null;
	}

	public get sessionResumptionHandle(): string | null {
		return this.sessionResumeHandle;
	}

	public get latestUsageMetadata(): GeminiBidiUsageMetadata | null {
		return this.lastUsageMetadata;
	}

	public get ready(): boolean {
		return (
			this.isConnected &&
			this.isSetupDone &&
			this.ws?.readyState === WebSocket.OPEN
		);
	}

	public get accumulatedText(): string {
		return (
			this.fullFinalizedText +
			(this.currentInterimText ? ` ${this.currentInterimText}` : "")
		);
	}

	/**
	 * Establishes the WebSocket connection to Google Gemini.
	 * Enforces 152-FZ AiPrivacyFirewall + AI quota guard before opening any outbound socket.
	 */
	public async connect(): Promise<void> {
		if (this.isClosed) {
			throw new Error("Cannot connect a closed GeminiBidiBridge");
		}
		if (this.ready) {
			return;
		}

		let preparedGuard: PreparedAiOutboundGuard | null = null;
		const isByok = Boolean(this.options.apiKey?.trim());
		const route = resolveSpeechGeminiLiveWsEndpoint({
			explicitEndpoint: this.options.endpoint,
			isByok,
			privacyMode: this.options.privacyModeOverride,
		});
		if (this.options.skipOutboundGuard !== true) {
			const endpointStr = route.url;
			const orgId = resolveCurrentOrganizationId(this.options.organizationId);
			if (orgId && isValidPrivacyOrgUuid(orgId)) {
				preparedGuard = await prepareAiOutboundGuard({
					organizationId: orgId,
					userId: this.options.userId ?? null,
					provider: "google",
					model: this.activeModel,
					baseUrl: endpointStr,
					feature: "speech_live_bidi",
					privacyModeOverride: this.options.privacyModeOverride,
					isByok,
					hasByokKey: isByok,
					estimatedRequestedTokens: 500,
					reserve: true,
				});
			} else {
				const activeMode =
					this.options.privacyModeOverride ??
					getActiveAiPrivacyContext()?.privacyMode ??
					normalizeAiPrivacyMode(process.env.DENTE_AI_PRIVACY_MODE);
				if (activeMode === "disabled" || activeMode === "rf_only") {
					assertAiPrivacyAllowsOutbound(activeMode, "google", endpointStr);
				}
			}
		}

		this.activeGuard = preparedGuard;
		this.guardFinalized = false;
		this.guardConnectedAtMs = null;
		try {
			await this.initiateSocketConnection();
			if (this.activeGuard) {
				this.guardConnectedAtMs = Date.now();
			}
		} catch (err) {
			await this.finalizeActiveGuard(false);
			throw err;
		}
	}

	private async finalizeActiveGuard(connected: boolean): Promise<void> {
		if (this.guardFinalized) return;
		this.guardFinalized = true;
		const guard = this.activeGuard;
		this.activeGuard = null;
		const connectedAt = this.guardConnectedAtMs;
		this.guardConnectedAtMs = null;
		if (!guard || !guard.organizationId) return;
		try {
			if (connected && connectedAt !== null) {
				const audioSeconds = Math.max(1, Math.round((Date.now() - connectedAt) / 1000));
				await recordAiUsage({
					organizationId: guard.organizationId,
					userId: guard.userId,
					provider: "google",
					model: this.activeModel,
					feature: "speech_live_bidi",
					privacyMode: guard.policy.privacyMode,
					isByok: guard.isByok,
					audioSeconds,
					costBucket: "voice_stt",
					reservationId: guard.quota.reservationId,
				});
			} else {
				await guard.releaseReservation();
			}
		} catch (err) {
			logger.warn({ err: safeLogError(err) }, "Failed to finalize Gemini Bidi quota guard");
		}
	}

	private async initiateSocketConnection(): Promise<void> {
		const provider = this.options.providerId || "google_speech";
		const manualKey = this.options.apiKey?.trim() || undefined;
		const route = resolveSpeechGeminiLiveWsEndpoint({
			explicitEndpoint: this.options.endpoint,
			isByok: Boolean(manualKey),
			privacyMode: this.options.privacyModeOverride,
		});
		this.usingSealedGateway = route.usesSealedGateway;

		let apiKey = route.usesSealedGateway ? undefined : manualKey;
		if (!route.usesSealedGateway) {
			if (!apiKey) {
				const candidate = selectProviderKey(
					provider,
					this.triedFingerprints,
					"round_robin",
					{
						model: this.activeModel,
						orgScope: this.options.organizationId,
					},
				);
				if (!candidate) {
					const error = new Error(
						`[GeminiBidiBridge] No available API keys in key pool for provider "${provider}" (tried ${this.triedFingerprints.size} keys)`,
					);
					this.safeEmitError(error);
					throw error;
				}
				this.currentKey = candidate;
				apiKey = candidate.value;
			} else if (!this.currentKey) {
				this.currentKey = {
					value: apiKey,
					fingerprint: "manual_key",
					source: "options.apiKey",
					ordinal: 1,
				};
			}
		} else {
			this.currentKey = null;
		}

		const endpointUrl = new URL(route.url);
		// WebTruth: direct Google BidiGenerateContent WS rejects x-goog-api-key HTTP headers
		// and requires ?key= (server BYOK) or ?access_token=. Sealed gateway uses Authorization: Bearer (allowsQueryApiKey: false).
		if (route.allowsQueryApiKey && apiKey) {
			endpointUrl.searchParams.set("key", apiKey);
		}

		// Resolve WebSocket agent via Network Shield (bypass loopback/NO_PROXY; match http:/https: agent to ws:/wss:)
		const wsAgent = getNetworkShieldWsAgent(this.options.proxyUrl, endpointUrl);

		const wsOptions: ClientOptions = {
			headers: {
				"User-Agent": "Dente-Clinic-BidiBridge/1.0",
				...buildSealedSpeechAuthHeaders(route),
			},
			maxPayload: MAX_BIDI_WS_PAYLOAD_BYTES,
			handshakeTimeout: BIDI_WS_HANDSHAKE_TIMEOUT_MS,
			...(wsAgent ? { agent: wsAgent } : {}),
		};

		return new Promise<void>((resolve, reject) => {
			let settled = false;

			try {
				if (this.options.wsFactory) {
					this.ws = this.options.wsFactory(
						endpointUrl.toString(),
						undefined,
						wsOptions,
					);
				} else {
					this.ws = new WebSocket(endpointUrl.toString(), wsOptions);
				}
			} catch (err) {
				settled = true;
				reject(err);
				return;
			}

			const socket = this.ws;

			socket.on("open", () => {
				this.isConnected = true;
				this.reconnectAttempts = 0;

				// Send Setup Frame immediately upon opening
				try {
					const setupPayload = buildBidiSetupFrame({
						model: this.activeModel,
						specialty: this.options.specialty,
						customTerms: this.options.customTerms,
						resumeHandle: this.sessionResumeHandle,
					});
					socket.send(JSON.stringify(setupPayload));
				} catch (sendErr) {
					if (!settled) {
						settled = true;
						reject(sendErr);
					}
					return;
				}

				if (!settled) {
					settled = true;
					resolve();
				}
			});

			socket.on("message", (data: Data) => {
				this.handleServerMessage(data);
			});

			socket.on("error", (error: Error) => {
				if (!settled) {
					settled = true;
					reject(error);
				}
				this.handleSocketError(error);
			});

			socket.on("close", (code: number, reasonBuffer: Buffer) => {
				const reason = reasonBuffer.toString("utf8");
				this.handleSocketClose(code, reason);
			});
		});
	}

	private handleServerMessage(data: Data): void {
		const parsed = parseBidiServerMessage(data);
		if (!parsed) {
			return;
		}

		if (parsed.isSetupComplete) {
			this.isSetupDone = true;
			this.emit("setup_complete");
			this.emit("ready");

			// Flush queued audio chunks if any, then deliver deferred audioStreamEnd
			this.flushQueuedAudio();
			if (this.pendingEndAudioStream) {
				this.pendingEndAudioStream = false;
				this.endAudioStream();
			}
			return;
		}

		if (parsed.error) {
			const { code, message, status } = parsed.error;
			if (isBidiModelUnsupportedError({ code, message, status })) {
				if (this.fallbackToNextModel(sanitizeProviderErrorMessage(message))) {
					return;
				}
			}
			if (isBidiKeyRotationError({ code, message, status })) {
				this.rotateKeyAndReconnect(
					new Error(
						sanitizeProviderErrorMessage(
							`Gemini Live Error ${code} (${status || "UNKNOWN"}): ${message}`,
						),
					),
				);
				return;
			}
			this.safeEmitError(new Error(formatBidiErrorRu(`${code} ${message}`)));
			return;
		}

		if (parsed.sessionResumptionUpdate?.newHandle) {
			this.sessionResumeHandle = parsed.sessionResumptionUpdate.newHandle;
			this.emit("session_resumption_update", {
				newHandle: parsed.sessionResumptionUpdate.newHandle,
				resumable: parsed.sessionResumptionUpdate.resumable ?? true,
				timestampMs: Date.now(),
			});
		}

		if (parsed.usageMetadata) {
			this.lastUsageMetadata = parsed.usageMetadata;
			this.emit("usage_metadata", parsed.usageMetadata);
		}

		if (parsed.goAway) {
			logger.warn(
				{ timeLeft: parsed.goAway.timeLeft, hasResumeHandle: Boolean(this.sessionResumeHandle) },
				"Gemini Live BiDi received goAway warning",
			);
			this.emit("go_away", {
				...(parsed.goAway.timeLeft !== undefined
					? { timeLeft: parsed.goAway.timeLeft }
					: {}),
				resumeHandle: this.sessionResumeHandle,
				timestampMs: Date.now(),
			});
			if (this.sessionResumeHandle && !this.isClosed && !this.isResumingFromGoAway) {
				void this.resumeFromGoAway(this.sessionResumeHandle);
			}
		}

		if (parsed.interrupted) {
			this.currentInterimText = "";
			this.emit("interrupted", {
				finalText: this.fullFinalizedText,
				timestampMs: Date.now(),
			});
		}

		if (parsed.transcript) {
			const transcriptEvent = parsed.transcript;

			if (transcriptEvent.type === "final") {
				if (transcriptEvent.text.trim()) {
					this.fullFinalizedText = this.fullFinalizedText
						? `${this.fullFinalizedText} ${transcriptEvent.text.trim()}`
						: transcriptEvent.text.trim();
				}
				this.currentInterimText = "";

				if (this.currentKey && !this.options.apiKey && !this.usingSealedGateway) {
					recordProviderKeySuccess(
						this.options.providerId || "google_speech",
						this.currentKey,
						{
							model: this.activeModel,
							orgScope: this.options.organizationId,
						},
					);
				}
			} else if (transcriptEvent.type === "interim") {
				this.currentInterimText = transcriptEvent.text;
			}

			this.emit("transcript", transcriptEvent);
		}

		if (parsed.turnComplete) {
			this.emit("turn_complete", {
				finalText: this.fullFinalizedText,
				timestampMs: Date.now(),
			});
		}
	}

	private handleSocketError(error: Error): void {
		if (isBidiKeyRotationError({ message: error.message })) {
			this.rotateKeyAndReconnect(error);
			return;
		}
		this.safeEmitError(error);
	}

	private clearReconnectTimer(): void {
		if (this.reconnectTimer) {
			clearTimeout(this.reconnectTimer);
			this.reconnectTimer = null;
		}
	}

	private detachSocketListeners(socket: SpeechWebSocketLike): void {
		try {
			socket.removeAllListeners();
		} catch (err) {
			logger.debug({ err: safeLogError(err) }, "Failed to detach Gemini Bidi WebSocket listeners");
		}
	}

	private handleSocketClose(code: number, reason: string): void {
		const wasSetupDone = this.isSetupDone;
		this.isConnected = false;
		this.isSetupDone = false;
		if (this.ws) {
			this.detachSocketListeners(this.ws);
			this.ws = null;
		}

		if (this.isClosed) {
			this.clearReconnectTimer();
			void this.finalizeActiveGuard(this.guardConnectedAtMs !== null);
			this.emit("close", code, reason);
			return;
		}

		// Fallback from Transcribe Live 1 -> gemini-3.5-transcribe-live when server closes with 404/unsupported
		if (
			!wasSetupDone &&
			isBidiModelUnsupportedError({ code, message: reason }) &&
			this.fallbackToNextModel(sanitizeProviderErrorMessage(reason))
		) {
			return;
		}

		// Check if close code indicates key rejection (e.g. 1008 policy violation / auth)
		if (isBidiKeyRotationError(code)) {
			this.rotateKeyAndReconnect(
				new Error(
					sanitizeProviderErrorMessage(
						`WebSocket closed with auth/quota rejection code ${code}: ${reason}`,
					),
				),
			);
			return;
		}

		// Abnormal disconnect: attempt recovery
		if (code !== 1000 && this.reconnectAttempts < this.maxRetries) {
			this.reconnectAttempts += 1;
			this.emit("reconnecting", {
				attempt: this.reconnectAttempts,
				keyFingerprint: this.activeKeyFingerprint,
				reason: `Abnormal close ${code}: ${reason}`,
			});

			this.clearReconnectTimer();
			this.reconnectTimer = setTimeout(() => {
				this.reconnectTimer = null;
				if (!this.isClosed) {
					this.initiateSocketConnection().catch((reconnErr) => {
						this.safeEmitError(reconnErr);
					});
				}
			}, 1000);
			this.reconnectTimer.unref?.();
			return;
		}

		void this.finalizeActiveGuard(this.guardConnectedAtMs !== null);
		this.emit("close", code, reason);
	}

	private rotateKeyAndReconnect(triggerError: Error): void {
		if (this.isClosed) return;

		const provider = this.options.providerId || "google_speech";
		const oldFingerprint = this.currentKey?.fingerprint;

		if (this.options.apiKey || this.usingSealedGateway) {
			// Manual BYOK key or Sealed VPS Gateway — no local key pool rotation or shared cooldown poisoning
			void this.finalizeActiveGuard(this.guardConnectedAtMs !== null);
			this.safeEmitError(triggerError);
			return;
		}

		if (this.currentKey) {
			this.triedFingerprints.add(this.currentKey.fingerprint);
			recordProviderKeyFailure(provider, this.currentKey, triggerError, {
				model: this.activeModel,
				orgScope: this.options.organizationId,
			});
		}

		if (this.reconnectAttempts >= this.maxRetries) {
			void this.finalizeActiveGuard(this.guardConnectedAtMs !== null);
			this.safeEmitError(
				new Error(
					`[GeminiBidiBridge] Max key rotation retries (${this.maxRetries}) exceeded. Last error: ${triggerError.message}`,
				),
			);
			return;
		}

		this.reconnectAttempts += 1;
		this.currentKey = null;

		// Clean up existing socket
		if (this.ws) {
			try {
				this.ws.removeAllListeners();
				this.ws.close(1000, "Key Rotation");
			} catch (err) {
				logger.debug({ err: safeLogError(err) }, "Failed to close previous Bidi WebSocket during key rotation");
			}
			this.ws = null;
		}

		this.isConnected = false;
		this.isSetupDone = false;

		this.emit("reconnecting", {
			attempt: this.reconnectAttempts,
			keyFingerprint: oldFingerprint ?? "unknown",
			reason: triggerError.message,
		});

		// Small delay before reconnecting with fresh key
		this.clearReconnectTimer();
		this.reconnectTimer = setTimeout(() => {
			this.reconnectTimer = null;
			if (!this.isClosed) {
				this.initiateSocketConnection()
					.then(() => {
						this.emit("key_rotated", {
							oldFingerprint,
							newFingerprint: this.activeKeyFingerprint ?? "none",
						});
					})
					.catch((reconnErr) => {
						this.safeEmitError(reconnErr);
					});
			}
		}, 800);
		this.reconnectTimer.unref?.();
	}

	private fallbackToNextModel(reason: string): boolean {
		if (this.isClosed || this.isFallingBackModel) return false;
		const nextIndex = this.modelCascadeIndex + 1;
		const nextModel = this.modelCascade[nextIndex];
		if (!nextModel) return false;

		const previousModel = this.activeModel;
		this.modelCascadeIndex = nextIndex;
		this.isFallingBackModel = true;
		this.sessionResumeHandle = null;
		this.isConnected = false;
		this.isSetupDone = false;
		this.clearReconnectTimer();

		const oldSocket = this.ws;
		this.ws = null;
		if (oldSocket) {
			try {
				this.detachSocketListeners(oldSocket);
				oldSocket.on("error", (err) => {
					logger.debug({ err: safeLogError(err) }, "Ignored error on closing socket during Live STT model fallback");
				});
				oldSocket.close(1000, "Model Fallback");
			} catch (err) {
				logger.debug({ err: safeLogError(err) }, "Failed to close previous Bidi socket during model fallback");
			}
		}

		const safeReason = sanitizeProviderErrorMessage(reason);
		logger.warn(
			{ previousModel, nextModel, reason: safeReason },
			"Gemini Live BiDi falling back to secondary transcription model",
		);
		this.emit("model_fallback", {
			previousModel,
			nextModel,
			reason: safeReason,
			timestampMs: Date.now(),
		});

		this.initiateSocketConnection()
			.catch((err) => {
				this.safeEmitError(
					new Error(
						formatBidiErrorRu(err instanceof Error ? err.message : String(err)),
					),
				);
			})
			.finally(() => {
				this.isFallingBackModel = false;
			});
		return true;
	}

	private safeEmitError(error: Error): void {
		if (this.listenerCount("error") > 0) {
			this.emit("error", error);
		} else {
			logger.error(
				{ err: safeLogError(error) },
				"Unhandled bridge error event",
			);
		}
	}

	public get queuedChunksCount(): number {
		return this.streamer.queuedChunksCount;
	}

	public get queuedBytes(): number {
		return this.streamer.queuedBytes;
	}

	public get bufferedAmount(): number {
		return this.ws?.bufferedAmount ?? 0;
	}

	private flushQueuedAudio(): void {
		if (!this.ready) return;
		this.streamer.flush((chunk) => {
			if (!this.ready) return false;
			this.sendAudioChunkDirect(chunk);
			return true;
		});
	}

	private sendAudioChunkDirect(chunk: Buffer): void {
		if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
			this.streamer.enqueue(chunk);
			return;
		}

		try {
			const mediaFrame = buildBidiMediaChunkFrame(
				chunk,
				this.options.sampleRate || DEFAULT_SAMPLE_RATE,
			);
			this.ws.send(JSON.stringify(mediaFrame), (err) => {
				if (err) {
					logger.warn({ err: safeLogError(err) }, "ws.send error");
				}
			});
		} catch (err) {
			logger.warn({ err: safeLogError(err) }, "ws.send exception");
			this.streamer.enqueue(chunk);
		}
	}

	/**
	 * Feeds raw audio data into the live transcription pipeline.
	 * Supports Buffer, Uint8Array, ArrayBuffer, or base64 PCM string.
	 * Enforces strict single-chunk and total queue memory ceilings (Anti-RAM-Hog law).
	 */
	public sendAudio(data: Buffer | Uint8Array | ArrayBuffer | string): void {
		if (this.isClosed) {
			throw new Error("Cannot send audio to a closed GeminiBidiBridge");
		}

		const buffer = this.streamer.validateAndConvertChunk(data);

		if (!this.ready) {
			this.streamer.enqueue(buffer);
			return;
		}

		this.sendAudioChunkDirect(buffer);
	}

	private async resumeFromGoAway(handle: string): Promise<void> {
		if (this.isClosed || this.isResumingFromGoAway) return;
		this.isResumingFromGoAway = true;
		this.clearReconnectTimer();

		const oldSocket = this.ws;
		this.ws = null;
		this.isConnected = false;
		this.isSetupDone = false;

		if (oldSocket) {
			try {
				this.detachSocketListeners(oldSocket);
				oldSocket.on("error", (err) => {
					logger.debug({ err: safeLogError(err) }, "Ignored error on closing socket during goAway resume");
				});
				oldSocket.close(1000, "GoAway Resume");
			} catch (err) {
				logger.debug({ err: safeLogError(err) }, "Failed to close previous Bidi socket during goAway resume");
			}
		}

		try {
			await this.initiateSocketConnection();
			this.emit("session_resumed", {
				handle,
				timestampMs: Date.now(),
			});
		} catch (err) {
			logger.warn({ err: safeLogError(err) }, "Gemini Live BiDi goAway resume failed");
			await this.finalizeActiveGuard(this.guardConnectedAtMs !== null);
			this.safeEmitError(err instanceof Error ? err : new Error(String(err)));
		} finally {
			this.isResumingFromGoAway = false;
		}
	}

	/**
	 * Informs the Gemini Live service that the current audio stream segment has ended.
	 * Flushes any queued PCM frames first so trailing speech is never clipped.
	 */
	public endAudioStream(): void {
		if (this.isClosed) {
			this.pendingEndAudioStream = false;
			return;
		}
		if (this.ready && this.ws && this.ws.readyState === WebSocket.OPEN) {
			this.pendingEndAudioStream = false;
			if (this.queuedChunksCount > 0) {
				this.flushQueuedAudio();
			}
			try {
				this.ws.send(
					JSON.stringify({
						realtimeInput: {
							audioStreamEnd: true,
						},
					}),
				);
			} catch (err) {
				logger.debug({ err: safeLogError(err) }, "Failed to send Bidi audioStreamEnd frame");
			}
			return;
		}
		this.pendingEndAudioStream = true;
	}

	/**
	 * Closes the bridge connection cleanly and frees all in-memory buffers.
	 */
	public close(code = 1000, reason = "Client Closed"): void {
		this.isClosed = true;
		this.pendingEndAudioStream = false;
		this.clearReconnectTimer();
		this.streamer.clear();

		if (this.ws) {
			const socket = this.ws;
			this.ws = null;
			try {
				this.detachSocketListeners(socket);
				socket.on("error", (err) => {
					logger.debug({ err: safeLogError(err) }, "Ignored Gemini Bidi WebSocket error during close");
				});
				socket.close(code, reason);
			} catch (err) {
				logger.debug({ err: safeLogError(err) }, "Failed to close Gemini Bidi WebSocket");
			}
		}

		this.isConnected = false;
		this.isSetupDone = false;
		void this.finalizeActiveGuard(this.guardConnectedAtMs !== null);
	}
}
