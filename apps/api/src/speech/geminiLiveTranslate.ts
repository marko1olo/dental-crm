import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import WebSocket, { type ClientOptions } from "ws";
import {
	type AiPrivacyMode,
	assertAiPrivacyAllowsOutbound,
	getActiveAiPrivacyContext,
	isValidPrivacyOrgUuid,
	normalizeAiPrivacyMode,
	prepareAiOutboundGuard,
	type PreparedAiOutboundGuard,
	recordAiUsage,
	resolveCurrentOrganizationId,
} from "../ai/privacy/index.js";
import {
	getWsProxyAgent,
	recordProviderKeyFailure,
	recordProviderKeySuccess,
	selectProviderKey,
	SpeechProviderRequestError,
} from "./keyPool.js";
import { z } from "zod";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import { isPlainRecord } from "../lib/safeHttpJson.js";
import type {
	SpeechWebSocketConstructor,
	SpeechWebSocketLike,
} from "./geminiBidi/types.js";
import { resolveActiveLiveTranslateModel } from "../ai/router/manifestCascadeHelper.js";
import {
	buildSealedSpeechAuthHeaders,
	resolveSpeechGeminiLiveWsEndpoint,
} from "./speechGatewayResolver.js";

const logger = createApiLogger("geminiLiveTranslate");

const geminiLiveTranslateServerFrameSchema = z
	.object({
		setupComplete: z.unknown().optional(),
		serverContent: z.record(z.unknown()).optional(),
		error: z
			.object({
				code: z.union([z.number(), z.string()]).optional(),
				message: z.string().optional(),
				status: z.string().optional(),
			})
			.passthrough()
			.optional(),
	})
	.passthrough();

export interface GeminiLiveTranslateOptions {
	sourceLanguageCode: string;
	targetLanguageCode: string;
	echoTargetLanguage?: boolean | undefined;
	voiceName?: string | undefined;
	model?: string | undefined;
	apiKey?: string | undefined;
	wsEndpoint?: string | undefined;
	customSystemInstruction?: string | undefined;
	organizationId?: string | null | undefined;
	userId?: string | null | undefined;
	privacyModeOverride?: AiPrivacyMode | undefined;
	onTextTranslated?: ((text: string, isFinal: boolean) => void) | undefined;
	onAudioTranslated?: ((audioBuffer: Buffer, mimeType: string) => void) | undefined;
	onError?: ((error: Error) => void) | undefined;
	onClose?: ((code: number, reason: string) => void) | undefined;
	onReady?: (() => void) | undefined;
	// Dependency injection for testing/mocking
	WebSocketClass?: SpeechWebSocketConstructor | undefined;
}

export interface GeminiLiveTranslateSessionState {
	connected: boolean;
	ready: boolean;
	sessionId: string;
	model: string;
	sourceLanguage: string;
	targetLanguage: string;
	voiceName: string;
	keyFingerprint?: string | undefined;
}

export function getGeminiLiveTranslateModel(): string {
	return resolveActiveLiveTranslateModel();
}

export class GeminiLiveTranslateSession {
	private ws: SpeechWebSocketLike | null = null;
	private options: GeminiLiveTranslateOptions;
	private isConnectedState = false;
	private isReadyState = false;
	private sessionId: string;
	private model: string;
	private keyFingerprint?: string | undefined;
	private activeApiKey?: string | undefined;
	private preparedGuard: PreparedAiOutboundGuard | null = null;
	private connectedAtMs: number | null = null;

	constructor(options: GeminiLiveTranslateOptions) {
		this.options = {
			echoTargetLanguage: true,
			voiceName: "Aoede",
			...options,
		};
		this.model = options.model || getGeminiLiveTranslateModel();
		this.sessionId = `live-translate-${Date.now()}-${randomUUID().slice(0, 8)}`;
	}

	getState(): GeminiLiveTranslateSessionState {
		return {
			connected: this.isConnectedState,
			ready: this.isReadyState,
			sessionId: this.sessionId,
			model: this.model,
			sourceLanguage: this.options.sourceLanguageCode,
			targetLanguage: this.options.targetLanguageCode,
			voiceName: this.options.voiceName || "Aoede",
			...(this.keyFingerprint ? { keyFingerprint: this.keyFingerprint } : {}),
		};
	}

	isConnected(): boolean {
		return this.isConnectedState;
	}

	isReady(): boolean {
		return this.isReadyState;
	}

	getSessionId(): string {
		return this.sessionId;
	}

	getRawSocket(): SpeechWebSocketLike | null {
		return this.ws;
	}

	async connect(): Promise<void> {
		if (this.ws && this.isConnectedState) {
			return;
		}

		const explicitApiKey = this.options.apiKey?.trim() || undefined;
		const isByok = Boolean(explicitApiKey);
		const route = resolveSpeechGeminiLiveWsEndpoint({
			explicitEndpoint: this.options.wsEndpoint,
			isByok,
			privacyMode: this.options.privacyModeOverride,
		});
		const privacyEndpoint = route.url;
		const orgId = resolveCurrentOrganizationId(this.options.organizationId);
		let guard: PreparedAiOutboundGuard | null = null;
		if (orgId && isValidPrivacyOrgUuid(orgId)) {
			guard = await prepareAiOutboundGuard({
				organizationId: orgId,
				userId: this.options.userId ?? null,
				provider: "google",
				model: this.model,
				baseUrl: privacyEndpoint,
				feature: "speech_live_translate",
				privacyModeOverride: this.options.privacyModeOverride,
				isByok,
				hasByokKey: isByok,
				estimatedRequestedTokens: 500,
				reserve: true,
			});
			this.preparedGuard = guard;
		} else {
			const activeMode =
				this.options.privacyModeOverride ??
				getActiveAiPrivacyContext()?.privacyMode ??
				normalizeAiPrivacyMode(process.env.DENTE_AI_PRIVACY_MODE);
			if (activeMode === "disabled" || activeMode === "rf_only") {
				assertAiPrivacyAllowsOutbound(activeMode, "google", privacyEndpoint);
			}
		}

		let apiKey = route.usesSealedGateway ? undefined : explicitApiKey;
		if (!route.usesSealedGateway && !apiKey) {
			const candidate = selectProviderKey("google_speech");
			if (!candidate) {
				if (guard) {
					this.preparedGuard = null;
					await guard.releaseReservation();
				}
				throw new SpeechProviderRequestError(
					"Google Speech API key is not configured or available for Live Translate.",
					{ statusCode: 503, retryable: true },
				);
			}
			apiKey = candidate.value;
			this.keyFingerprint = candidate.fingerprint;
			this.activeApiKey = apiKey;
		}

		const wsTarget = new URL(route.url);
		// WebTruth: direct Google BidiGenerateContent WS rejects x-goog-api-key HTTP headers
		// and requires ?key= (server BYOK) or ?access_token=. Sealed gateway uses Authorization: Bearer (allowsQueryApiKey: false).
		if (route.allowsQueryApiKey && apiKey) {
			wsTarget.searchParams.set("key", apiKey);
		}
		const wsUrl = wsTarget.toString();

		const wsAgent = getWsProxyAgent();
		const wsOptions: ClientOptions = {
			headers: {
				"User-Agent": "Dente-Clinic-LiveTranslate/1.0",
				...buildSealedSpeechAuthHeaders(route),
			},
			...(wsAgent ? { agent: wsAgent } : {}),
		};

		const WSImpl = this.options.WebSocketClass || WebSocket;

		return new Promise<void>((resolve, reject) => {
			let isResolved = false;

			try {
				this.ws = new WSImpl(wsUrl, wsOptions);
			} catch (err) {
				const error =
					err instanceof Error
						? err
						: new Error("Failed to initialize WebSocket client");
				if (this.preparedGuard) {
					const g = this.preparedGuard;
					this.preparedGuard = null;
					void g.releaseReservation();
				}
				this.notifyError(error);
				reject(error);
				return;
			}

			const connectTimeout = setTimeout(() => {
				if (!isResolved) {
					isResolved = true;
					const timeoutErr = new SpeechProviderRequestError(
						"Gemini Live Translate WebSocket connection timed out.",
						{ timedOut: true, retryable: true },
					);
					this.close(1006, "Connection timeout");
					reject(timeoutErr);
				}
			}, 30_000);
			if (typeof connectTimeout.unref === "function") connectTimeout.unref();

			this.ws.on("open", () => {
				this.isConnectedState = true;
				this.sendSetupHandshake();
			});

			this.ws.on("message", (data: WebSocket.RawData) => {
				try {
					const text = data.toString("utf8");
					const parsedRaw: unknown = JSON.parse(text);
					const validatedFrame = geminiLiveTranslateServerFrameSchema.safeParse(parsedRaw);
					if (!validatedFrame.success) {
						logger.warn({ sessionId: this.sessionId }, "Ignoring invalid server message frame");
						return;
					}
					const message = validatedFrame.data;

					// Handle setup confirmation or ready state
					if (message.setupComplete || message.serverContent) {
						if (!this.isReadyState) {
							this.isReadyState = true;
							this.connectedAtMs = Date.now();
							if (this.keyFingerprint && this.activeApiKey) {
								recordProviderKeySuccess("google_speech", {
									value: this.activeApiKey,
									fingerprint: this.keyFingerprint,
									source: "LIVE_TRANSLATE",
									ordinal: 1,
								});
							}
							if (this.options.onReady) {
								this.options.onReady();
							}
							if (!isResolved) {
								isResolved = true;
								clearTimeout(connectTimeout);
								resolve();
							}
						}
					}

					this.handleServerMessage(message);
				} catch (err) {
					logger.error({ err: safeLogError(err), sessionId: this.sessionId }, "Error parsing server message");
				}
			});

			this.ws.on("error", (err: Error) => {
				this.notifyError(err);
				if (!isResolved) {
					isResolved = true;
					clearTimeout(connectTimeout);
					if (this.preparedGuard) {
						const g = this.preparedGuard;
						this.preparedGuard = null;
						void g.releaseReservation();
					}
					reject(err);
				}
			});

			this.ws.on("close", (code: number, reason: Buffer) => {
				this.isConnectedState = false;
				this.isReadyState = false;
				const reasonStr = reason ? reason.toString("utf8") : "";
				if (this.options.onClose) {
					this.options.onClose(code, reasonStr);
				}
				if (!isResolved) {
					isResolved = true;
					clearTimeout(connectTimeout);
					reject(
						new SpeechProviderRequestError(
							`Gemini Live Translate closed before ready: ${code} ${reasonStr}`,
							{ statusCode: code, retryable: true },
						),
					);
				}
			});
		});
	}

	private sendSetupHandshake(): void {
		if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

		const srcLang = this.options.sourceLanguageCode;
		const tgtLang = this.options.targetLanguageCode;
		const voiceName = this.options.voiceName || "Aoede";

		const defaultSystemInstruction = [
			`You are a professional real-time clinical interpreter in a dental medical tourism clinic.`,
			`Directly interpret spoken audio from source language '${srcLang}' into target language '${tgtLang}'.`,
			`Accurately translate clinical dental terminology (teeth FDI numbers 11-48, anesthesia, restorations, pain levels, instructions).`,
			`Do not add conversational commentary. Speak only the accurate translation.`,
		].join(" ");

		const systemInstructionText =
			this.options.customSystemInstruction?.trim() || defaultSystemInstruction;

		const setupPayload = {
			setup: {
				model: this.model,
				generationConfig: {
					responseModalities: ["AUDIO", "TEXT"],
					speechConfig: {
						voiceConfig: {
							prebuiltVoiceConfig: {
								voiceName,
							},
						},
					},
				},
				systemInstruction: {
					parts: [
						{
							text: systemInstructionText,
						},
					],
				},
			},
		};

		this.ws.send(JSON.stringify(setupPayload));
	}

	sendAudioChunk(
		chunk: Buffer | Uint8Array | string,
		mimeType = "audio/pcm;rate=16000",
	): void {
		if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
			throw new Error("Cannot send audio chunk: WebSocket is not open.");
		}

		const base64Data =
			typeof chunk === "string"
				? chunk
				: Buffer.isBuffer(chunk)
					? chunk.toString("base64")
					: Buffer.from(chunk).toString("base64");

		const payload = {
			realtimeInput: {
				mediaChunks: [
					{
						mimeType,
						data: base64Data,
					},
				],
			},
		};

		this.ws.send(JSON.stringify(payload));
	}

	sendText(text: string): void {
		if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
			throw new Error("Cannot send text: WebSocket is not open.");
		}

		const payload = {
			clientContent: {
				turns: [
					{
						role: "user",
						parts: [{ text: text.trim() }],
					},
				],
				turnComplete: true,
			},
		};

		this.ws.send(JSON.stringify(payload));
	}

	private handleServerMessage(message: Record<string, unknown>): void {
		const serverContent = isPlainRecord(message.serverContent)
			? message.serverContent
			: null;
		if (!serverContent) return;

		const modelTurn = isPlainRecord(serverContent.modelTurn)
			? serverContent.modelTurn
			: null;
		const isTurnComplete = Boolean(serverContent.turnComplete);

		if (modelTurn && Array.isArray(modelTurn.parts)) {
			for (const part of modelTurn.parts) {
				if (!isPlainRecord(part)) continue;
				if (typeof part.text === "string" && part.text.length > 0) {
					if (this.options.onTextTranslated) {
						this.options.onTextTranslated(part.text, isTurnComplete);
					}
				}

				if (isPlainRecord(part.inlineData) && typeof part.inlineData.data === "string") {
					const audioBuf = Buffer.from(part.inlineData.data, "base64");
					const mime =
						typeof part.inlineData.mimeType === "string" && part.inlineData.mimeType
							? part.inlineData.mimeType
							: "audio/pcm;rate=24000";
					if (this.options.onAudioTranslated) {
						this.options.onAudioTranslated(audioBuf, mime);
					}
				}
			}
		}
	}

	private notifyError(error: Error): void {
		if (this.keyFingerprint && this.activeApiKey) {
			recordProviderKeyFailure(
				"google_speech",
				{
					value: this.activeApiKey,
					fingerprint: this.keyFingerprint,
					source: "LIVE_TRANSLATE",
					ordinal: 1,
				},
				error,
			);
		}
		if (this.options.onError) {
			this.options.onError(error);
		}
	}

	close(code = 1000, reason = "Normal Closure"): void {
		const guard = this.preparedGuard;
		this.preparedGuard = null;
		const connectedAt = this.connectedAtMs;
		this.connectedAtMs = null;
		if (guard && guard.organizationId) {
			if (connectedAt !== null) {
				const audioSeconds = Math.max(1, Math.round((Date.now() - connectedAt) / 1000));
				void recordAiUsage({
					organizationId: guard.organizationId,
					userId: guard.userId,
					provider: "google",
					model: this.model,
					feature: "speech_live_translate",
					privacyMode: guard.policy.privacyMode,
					isByok: guard.isByok,
					audioSeconds,
					costBucket: "voice_stt",
					reservationId: guard.quota.reservationId,
				});
			} else {
				void guard.releaseReservation();
			}
		}
		if (this.ws) {
			try {
				if (
					this.ws.readyState === WebSocket.OPEN ||
					this.ws.readyState === WebSocket.CONNECTING
				) {
					this.ws.close(code, reason);
				}
			} catch (closeErr) {
				logger.debug(
					{ err: safeLogError(closeErr), sessionId: this.sessionId },
					"Failed to close Gemini Live Translate WebSocket cleanly",
				);
			}
			this.ws = null;
		}
		this.isConnectedState = false;
		this.isReadyState = false;
	}
}

export function createGeminiLiveTranslateSession(
	options: GeminiLiveTranslateOptions,
): GeminiLiveTranslateSession {
	return new GeminiLiveTranslateSession(options);
}
