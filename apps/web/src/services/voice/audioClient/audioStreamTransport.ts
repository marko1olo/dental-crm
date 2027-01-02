/**
 * audioStreamTransport.ts — Сетевой транспорт аудиопотока для UnifiedAudioClient:
 * Кольцевой буфер PCM-фреймов, WebSocket Gemini Live (/api/speech/live),
 * HTTP-чанки Server Whisper (/api/speech/transcribe-chunk) + VoiceOfflineQueue и Web Speech API.
 */

import { generateUuidV7 } from "@dental/shared";
import { isPlainRecord, unwrapApiEnvelope as unwrapEnvelope } from "../../../lib/apiResponseHandler";
import { AudioStreamManager } from "../../../components/audio/AudioStreamManager";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { resolveApiUrl } from "../../../lib/resolveApiUrl";
import { resolveClinicWsUrl } from "../../../lib/wsUrlResolver";
import { logger } from "../../../utils/logger";
import type { PendingTranscriptionRecord, VoiceOfflineQueue } from "../VoiceOfflineQueue";
import { postSpeechTranscribeChunkRaw } from "../offlineQueue/offlineQueueNetworkSync";
import { TtsPlaybackGate } from "../ttsPlaybackGate";
import { calculatePcmDurationMs, combineBufferedPcmChunks, encodeBlobToBase64, encodePcm16ToBase64 } from "./pcmAudioProcessor";
import type { InternalUnifiedAudioClientOptions, PcmAudioChunk, UnifiedAudioMode, UnifiedAudioState } from "./types";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toCleanUuid(value?: string | null): string | null {
	if (!value) return null;
	const trimmed = value.trim();
	return UUID_PATTERN.test(trimmed) ? trimmed : null;
}

function normalizeTranscriptionSource(
	source?: string | null,
	visitId?: string | null,
): "visit" | "import" | "document" | "settings_lab" {
	if (source === "visit") return visitId ? "visit" : "document";
	if (source === "import" || source === "document" || source === "settings_lab") return source;
	return visitId ? "visit" : "document";
}

const FATAL_WS_CLOSE_CODES = new Set([4001, 4002, 4003, 4029]);

function readStringField(record: Record<string, unknown>, key: string): string | undefined {
	const value = record[key];
	return typeof value === "string" ? value : undefined;
}

function readNumberField(record: Record<string, unknown>, key: string): number | undefined {
	const value = record[key];
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export interface AudioTransportHost {
	getOptions(): InternalUnifiedAudioClientOptions;
	getState(): UnifiedAudioState;
	getMode(): UnifiedAudioMode;
	getIsDisposed(): boolean;
	getRecordingId(): string;
	nextChunkIndex(): number;
	getAccumulatedText(): string;
	getStreamManager(): AudioStreamManager | null;
	getOfflineQueue(): VoiceOfflineQueue;
	onInterimTranscript(text: string): void;
	onFinalSegment(text: string): void;
	onReconnectStateChange?(isReconnecting: boolean): void;
	onSegmentReplayStarted?(): void;
	onProviderFallback(reason: string): Promise<void>;
	onFatalSpeechError(message: string): void;
	onOfflineRecordSaved(record: PendingTranscriptionRecord): void;
}

const SPEECH_TICKET_TIMEOUT_MS = 8_000;
const SPEECH_WS_HANDSHAKE_TIMEOUT_MS = 10_000;
const BROWSER_RECOGNITION_MAX_RESTARTS = 3;
const BROWSER_RECOGNITION_RESTART_WINDOW_MS = 10_000;
const BROWSER_RECOGNITION_RESTART_BACKOFF_MS = [250, 750, 2000] as const;

const SHORT_LOCALE_TO_BCP47: Readonly<Record<string, string>> = {
	ru: "ru-RU",
	en: "en-US",
	kk: "kk-KZ",
	uz: "uz-UZ",
	de: "de-DE",
	es: "es-ES",
	ar: "ar-AE",
	ky: "ky-KG",
	tg: "tg-TJ",
	az: "az-AZ",
	hy: "hy-AM",
	ka: "ka-GE",
	fr: "fr-FR",
	pl: "pl-PL",
	tr: "tr-TR",
};

const BCP47_LOCALE_PATTERN = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})+$/;

export function resolveSpeechRecognitionLocale(raw?: string | null): string {
	const cleaned = (raw ?? "").trim().replace(/_/g, "-");
	if (cleaned) {
		const lower = cleaned.toLowerCase();
		const mapped = SHORT_LOCALE_TO_BCP47[lower];
		if (mapped) return mapped;
		if (BCP47_LOCALE_PATTERN.test(cleaned)) {
			const parts = cleaned.split("-");
			return parts
				.map((part, idx) => {
					if (idx === 0) return part.toLowerCase();
					if (part.length === 2) return part.toUpperCase();
					if (part.length === 4) return part[0]?.toUpperCase() + part.slice(1).toLowerCase();
					return part;
				})
				.join("-");
		}
		const baseLang = lower.split("-")[0] ?? "";
		if (SHORT_LOCALE_TO_BCP47[baseLang]) {
			return SHORT_LOCALE_TO_BCP47[baseLang];
		}
	}
	if (typeof navigator !== "undefined" && typeof navigator.language === "string" && navigator.language.trim()) {
		return navigator.language.trim();
	}
	return "en-US";
}

export function formatSpeechHttpErrorRu(status: number, context: "live" | "chunk"): string {
	if (status === 401) {
		return "Сессия истекла — войдите снова и повторите диктовку.";
	}
	if (status === 403) {
		return context === "live"
			? "Нет доступа к голосовой диктовке. Проверьте права роли или настройки приватности."
			: "Запрещена отправка записи для этой роли или режима приватности.";
	}
	if (status === 429) {
		return "Слишком много запросов к диктовке — подождите пару секунд и нажмите «Повторить».";
	}
	if (status >= 500) {
		return "Сервер распознавания временно недоступен — нажмите «Повторить».";
	}
	return "Не удалось запустить распознавание речи — нажмите «Повторить».";
}

const INTERIM_MESSAGE_TYPES = new Set(["interim_token", "interim_transcript", "transcript_interim", "interim"]);
const FINAL_MESSAGE_TYPES = new Set(["final_token", "final_transcript", "transcript_final", "final", "turn_complete"]);

interface SpeechRecognitionAlternativeLike {
	transcript: string;
	confidence?: number;
}

interface SpeechRecognitionResultLike {
	isFinal: boolean;
	length: number;
	[index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
	length: number;
	[index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike extends Event {
	resultIndex: number;
	results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike extends Event {
	error: string;
	message?: string;
}

interface SpeechRecognitionLike {
	lang: string;
	continuous: boolean;
	interimResults: boolean;
	onresult: ((event: SpeechRecognitionEventLike) => void) | null;
	onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
	onend: (() => void) | null;
	start(): void;
	stop(): void;
	abort(): void;
}

interface SpeechRecognitionConstructorLike {
	new (): SpeechRecognitionLike;
}

interface WindowWithSpeechRecognition {
	SpeechRecognition?: SpeechRecognitionConstructorLike;
	webkitSpeechRecognition?: SpeechRecognitionConstructorLike;
}

export class AudioStreamTransport {
	private host: AudioTransportHost;
	public ws: WebSocket | null = null;
	public browserRecognition: SpeechRecognitionLike | null = null;

	private pcmRingBuffer: PcmAudioChunk[] = [];
	private isReconnecting = false;
	private reconnectAttempts = 0;
	private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
	private wsConnectTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
	private ticketAbortController: AbortController | null = null;
	private ticketTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
	private fallbackInFlight = false;
	private awaitSetupComplete = false;
	private lastWsCloseNonRetryable = false;
	private browserRecognitionFatalError = false;
	private browserRecognitionRestartTimestamps: number[] = [];
	private browserRecognitionRestartTimer: ReturnType<typeof setTimeout> | null = null;

	private async flushPcmBufferAndFallback(reason: string): Promise<void> {
		if (this.fallbackInFlight || this.host.getIsDisposed()) {
			return;
		}
		this.fallbackInFlight = true;
		try {
			if (this.pcmRingBuffer.length > 0) {
				const combinedPcm = combineBufferedPcmChunks(this.pcmRingBuffer);
				this.pcmRingBuffer = [];
				await this.transcribePcmViaServerWhisper(combinedPcm, {
					suppressAutoFallback: true,
				});
			}
			if (!this.host.getIsDisposed() && this.host.getState() === "listening") {
				await this.host.onProviderFallback(reason);
			}
		} finally {
			this.fallbackInFlight = false;
		}
	}

	private async triggerProviderFallbackOnce(reason: string): Promise<void> {
		await this.flushPcmBufferAndFallback(reason);
	}

	private clearBrowserRecognitionRestartTimer(): void {
		if (this.browserRecognitionRestartTimer) {
			clearTimeout(this.browserRecognitionRestartTimer);
			this.browserRecognitionRestartTimer = null;
		}
	}

	private setReconnecting(value: boolean): void {
		if (this.isReconnecting === value) return;
		this.isReconnecting = value;
		this.host.onReconnectStateChange?.(value);
	}

	private clearTicketRequest(): void {
		if (this.ticketTimeoutTimer) {
			clearTimeout(this.ticketTimeoutTimer);
			this.ticketTimeoutTimer = null;
		}
		if (this.ticketAbortController) {
			this.ticketAbortController.abort();
			this.ticketAbortController = null;
		}
	}

	constructor(host: AudioTransportHost) {
		this.host = host;
	}

	public getBufferedPcmChunksCount(): number {
		return this.pcmRingBuffer.length;
	}

	public getIsReconnecting(): boolean {
		return this.isReconnecting;
	}

	public clearBufferedPcmChunks(): void {
		this.pcmRingBuffer = [];
	}

	public bufferPcmChunk(pcm: Int16Array, rms: number): void {
		if (this.pcmRingBuffer.length >= this.host.getOptions().ringBufferCapacity) {
			this.pcmRingBuffer.shift();
		}
		this.pcmRingBuffer.push({ pcm, rms, timestamp: Date.now() });
	}

	public flushBufferedPcmChunks(): number {
		if (!this.ws || this.ws.readyState !== WebSocket.OPEN || this.pcmRingBuffer.length === 0) {
			return 0;
		}
		const chunksToFlush = [...this.pcmRingBuffer];
		this.pcmRingBuffer = [];
		let flushedCount = 0;

		for (const chunk of chunksToFlush) {
			try {
				const base64 = encodePcm16ToBase64(chunk.pcm);
				this.ws.send(
					JSON.stringify({
						type: "audio_chunk",
						audioBase64: base64,
						rms: chunk.rms,
						timestamp: chunk.timestamp,
						isBufferedReplay: true,
					}),
				);
				flushedCount++;
			} catch (err) {
				logger.warn("[DENTE Voice] Error flushing buffered PCM chunk:", err);
				this.pcmRingBuffer.unshift(chunk);
				break;
			}
		}
		return flushedCount;
	}

	public sendOrBufferLivePcmChunk(pcm: Int16Array, rms: number): void {
		if (TtsPlaybackGate.isMicLocked()) {
			return;
		}
		if (this.ws && this.ws.readyState === WebSocket.OPEN && !this.awaitSetupComplete && !this.isReconnecting) {
			try {
				const base64 = encodePcm16ToBase64(pcm);
				this.ws.send(JSON.stringify({ type: "audio_chunk", audioBase64: base64, rms, timestamp: Date.now() }));
			} catch (err) {
				logger.warn("[DENTE Voice] Error sending audio chunk via WebSocket:", err);
				this.bufferPcmChunk(pcm, rms);
				void this.reconnectGeminiLiveWs();
			}
		} else {
			this.bufferPcmChunk(pcm, rms);
			if (
				this.host.getState() === "listening" &&
				!this.isReconnecting &&
				!this.awaitSetupComplete &&
				!this.host.getIsDisposed()
			) {
				void this.reconnectGeminiLiveWs();
			}
		}
	}

	private clearConnectTimeout(): void {
		if (this.wsConnectTimeoutTimer) {
			clearTimeout(this.wsConnectTimeoutTimer);
			this.wsConnectTimeoutTimer = null;
		}
	}

	public async startGeminiLiveWs(): Promise<boolean> {
		if (typeof window === "undefined") {
			return false;
		}
		const opts = this.host.getOptions();
		const patientUuid = toCleanUuid(opts.patientId);
		const visitUuid = toCleanUuid(opts.visitId);

		let ticket = "";
		this.lastWsCloseNonRetryable = false;
		this.clearTicketRequest();
		const ticketController = typeof AbortController !== "undefined" ? new AbortController() : null;
		this.ticketAbortController = ticketController;
		if (ticketController) {
			this.ticketTimeoutTimer = setTimeout(() => {
				this.ticketTimeoutTimer = null;
				ticketController.abort();
			}, SPEECH_TICKET_TIMEOUT_MS);
		}
		try {
			const ticketResponse = await fetch(resolveApiUrl("/api/v1/speech/live/ticket"), {
				method: "POST",
				credentials: "include",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({
					...(opts.specialty ? { specialty: opts.specialty } : {}),
					sampleRate: 16000,
				}),
				...(ticketController ? { signal: ticketController.signal } : {}),
			});
			if (this.ticketTimeoutTimer) {
				clearTimeout(this.ticketTimeoutTimer);
				this.ticketTimeoutTimer = null;
			}
			if (this.ticketAbortController === ticketController) {
				this.ticketAbortController = null;
			}
			if (!ticketResponse.ok) {
				logger.warn(`[DENTE Voice] Speech live ticket rejected with status ${ticketResponse.status}`);
				if (ticketResponse.status === 401 || ticketResponse.status === 403 || ticketResponse.status === 429) {
					this.host.onFatalSpeechError(formatSpeechHttpErrorRu(ticketResponse.status, "live"));
				}
				return false;
			}
			const rawTicketJson: unknown = await ticketResponse.json();
			const ticketPayload = unwrapEnvelope(rawTicketJson);
			ticket = isPlainRecord(ticketPayload)
				? (readStringField(ticketPayload, "ticket")?.trim() ?? "")
				: "";
		} catch (ticketErr) {
			if (this.ticketTimeoutTimer) {
				clearTimeout(this.ticketTimeoutTimer);
				this.ticketTimeoutTimer = null;
			}
			if (this.ticketAbortController === ticketController) {
				this.ticketAbortController = null;
			}
			if (ticketController?.signal.aborted && this.host.getIsDisposed()) {
				return false;
			}
			logger.warn("[DENTE Voice] Speech live ticket request failed:", ticketErr);
			return false;
		}

		if (
			this.host.getIsDisposed() ||
			this.host.getMode() !== "gemini_live" ||
			(this.host.getState() !== "connecting" && this.host.getState() !== "listening")
		) {
			return false;
		}

		if (!ticket) {
			logger.warn("[DENTE Voice] Speech live ticket response did not contain a ticket");
			return false;
		}

		return new Promise((resolve) => {
			const wsUrl = resolveClinicWsUrl("/api/speech/live");
			if (!wsUrl) {
				resolve(false);
				return;
			}
			let settled = false;
			const finish = (ok: boolean) => {
				if (settled) return;
				settled = true;
				this.clearConnectTimeout();
				resolve(ok);
			};

			try {
				this.awaitSetupComplete = true;
				const ws = new WebSocket(wsUrl, [`dente-ticket.${ticket}`]);
				this.ws = ws;
				this.clearConnectTimeout();
				this.wsConnectTimeoutTimer = setTimeout(() => {
					this.wsConnectTimeoutTimer = null;
					if (!settled) {
						this.detachAndCloseSocket(false);
						finish(false);
					}
				}, SPEECH_WS_HANDSHAKE_TIMEOUT_MS);

				ws.onopen = () => {
					ws.send(
						JSON.stringify({
							type: "session_init",
							ticket,
							recordingId: this.host.getRecordingId(),
							patientId: patientUuid,
							visitId: visitUuid,
							specialty: opts.specialty,
							language: opts.language,
							sampleRate: 16000,
						}),
					);
				};

				ws.onmessage = (event) => {
					try {
						const rawData: unknown = JSON.parse(String(event.data));
						if (!isPlainRecord(rawData)) {
							return;
						}
						const msgType = readStringField(rawData, "type") ?? "";
						if (msgType === "session_ready" || msgType === "auth_ok") {
							// Keep pcmRingBuffer intact until upstream bridge confirms setup_complete.
							logger.info(`[DENTE Voice] Speech session authenticated (${msgType}), waiting for setup_complete`);
							return;
						}
						if (msgType === "setup_complete") {
							this.awaitSetupComplete = false;
							if (this.pcmRingBuffer.length > 0) this.flushBufferedPcmChunks();
							finish(true);
							return;
						}
						if (INTERIM_MESSAGE_TYPES.has(msgType)) {
							if (TtsPlaybackGate.isMicLocked()) return;
							this.host.onInterimTranscript(readStringField(rawData, "text") ?? "");
						} else if (FINAL_MESSAGE_TYPES.has(msgType)) {
							if (TtsPlaybackGate.isMicLocked()) {
								this.host.onInterimTranscript("");
								return;
							}
							const text = readStringField(rawData, "text") ?? readStringField(rawData, "finalText") ?? "";
							if (text.trim()) this.host.onFinalSegment(text.trim());
							this.host.onInterimTranscript("");
						} else if (msgType === "reconnecting") {
							const attempt = readNumberField(rawData, "attempt") ?? 0;
							const reason = readStringField(rawData, "reason") ?? "";
							logger.info(`[DENTE Voice] Gemini Live reconnecting/rotating (attempt ${attempt}):`, reason);
						} else if (msgType === "key_rotated") {
							logger.info("[DENTE Voice] Gemini Live key successfully rotated");
						} else if (msgType === "error" || msgType === "provider_error") {
							const message = readStringField(rawData, "message") ?? "Ошибка распознавания";
							logger.warn("[DENTE Voice] Gemini Live server error:", message);
							const wasListening = this.host.getState() === "listening";
							if (!settled) {
								this.awaitSetupComplete = false;
								finish(false);
							}
							if (this.host.getOptions().autoFallback && wasListening && !this.isReconnecting) {
								void this.triggerProviderFallbackOnce(message);
							}
						}
					} catch (e) {
						logger.error("[DENTE Voice] Error parsing WebSocket message:", e);
					}
				};

				ws.onerror = (err) => {
					this.awaitSetupComplete = false;
					logger.warn("[DENTE Voice] Gemini Live WebSocket error:", err);
					if (this.host.getState() === "listening" && !this.isReconnecting && !this.host.getIsDisposed()) {
						void this.reconnectGeminiLiveWs();
					}
					finish(false);
				};

				ws.onclose = (event) => {
					this.awaitSetupComplete = false;
					if (FATAL_WS_CLOSE_CODES.has(event.code)) {
						logger.warn(`[DENTE Voice] Gemini Live WebSocket closed fatally (${event.code})`);
						const currentState = this.host.getState();
						finish(false);
						const reason =
							event.code === 4001
								? "Сессия диктовки истекла — войдите снова"
								: event.code === 4002
									? "Серверный ключ диктовки не настроен"
									: event.code === 4003
										? "Облачная диктовка отключена настройкой приватности"
										: "Лимит диктовки исчерпан — повторите позже";
						const isFallbackableCode = event.code === 4002 || event.code === 4029;
						if (
							opts.autoFallback &&
							isFallbackableCode &&
							!this.host.getIsDisposed() &&
							(currentState === "listening" || currentState === "connecting")
						) {
							this.lastWsCloseNonRetryable = true;
							if (currentState === "listening" && !this.isReconnecting) {
								void this.triggerProviderFallbackOnce(reason);
							}
							return;
						}
						if (
							opts.autoFallback &&
							(currentState === "listening" || currentState === "connecting") &&
							!this.host.getIsDisposed() &&
							(event.code === 4001 || event.code === 4003)
						) {
							this.host.onFatalSpeechError(reason);
							return;
						}
						if (!this.host.getIsDisposed()) {
							this.host.onFatalSpeechError(
								event.code === 4001 || event.code === 4003
									? reason
									: "Соединение с диктовкой закрыто сервером.",
							);
						}
						return;
					}
					finish(false);
					if (
						this.host.getState() === "listening" &&
						this.host.getMode() === "gemini_live" &&
						!this.isReconnecting &&
						!this.host.getIsDisposed() &&
						event.code !== 1000
					) {
						void this.reconnectGeminiLiveWs();
					}
				};
			} catch (err) {
				logger.warn("[DENTE Voice] WebSocket creation failed:", err);
				finish(false);
			}
		});
	}

	public async reconnectGeminiLiveWs(): Promise<boolean> {
		if (
			this.isReconnecting ||
			this.host.getIsDisposed() ||
			this.host.getState() !== "listening" ||
			this.host.getMode() !== "gemini_live"
		) {
			return false;
		}

		const opts = this.host.getOptions();
		if (this.reconnectAttempts >= opts.maxReconnectAttempts) {
			logger.warn(`[DENTE Voice] Max WebSocket reconnect attempts (${opts.maxReconnectAttempts}) reached.`);
			if (opts.autoFallback) {
				await this.flushPcmBufferAndFallback("Превышено число попыток реконнекта Gemini Live");
			}
			return false;
		}

		this.setReconnecting(true);
		this.reconnectAttempts++;
		this.detachAndCloseSocket(false);

		logger.info(
			`[DENTE Voice] Reconnecting WebSocket (attempt ${this.reconnectAttempts}/${opts.maxReconnectAttempts}, buffered chunks: ${this.pcmRingBuffer.length})...`,
		);

		const connected = await this.startGeminiLiveWs();
		if (connected && this.ws && this.ws.readyState === WebSocket.OPEN) {
			this.setReconnecting(false);
			this.reconnectAttempts = 0;
			if (this.reconnectTimer) {
				clearTimeout(this.reconnectTimer);
				this.reconnectTimer = null;
			}
			if (this.pcmRingBuffer.length > 0) {
				this.host.onSegmentReplayStarted?.();
			}
			const flushed = this.flushBufferedPcmChunks();
			logger.info(`[DENTE Voice] WebSocket reconnected successfully. Flushed ${flushed} buffered audio chunks without speech loss.`);
			return true;
		}

		this.setReconnecting(false);
		if (this.lastWsCloseNonRetryable && opts.autoFallback) {
			await this.flushPcmBufferAndFallback("Серверный ключ или лимит диктовки недоступен");
			return false;
		}
		if (this.host.getState() === "listening" && !this.host.getIsDisposed() && this.reconnectAttempts < opts.maxReconnectAttempts) {
			const backoff = Math.min(opts.reconnectBackoffMs * Math.pow(1.5, this.reconnectAttempts - 1), 5000);
			if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
			this.reconnectTimer = setTimeout(() => {
				this.reconnectTimer = null;
				if (this.host.getState() === "listening" && !this.host.getIsDisposed()) {
					void this.reconnectGeminiLiveWs();
				}
			}, backoff);
		} else if (this.reconnectAttempts >= opts.maxReconnectAttempts && opts.autoFallback) {
			await this.flushPcmBufferAndFallback("Обрыв WebSocket соединения Gemini Live");
		}
		return false;
	}

	public async transcribePcmViaServerWhisper(
		pcm: Int16Array,
		options?: { readonly suppressAutoFallback?: boolean | undefined },
	): Promise<void> {
		if (pcm.length === 0) return;

		const opts = this.host.getOptions();
		const currentChunkIdx = this.host.nextChunkIndex();
		const streamManager = this.host.getStreamManager();
		const wavBlob = streamManager ? streamManager.exportWavBlob([pcm], 16000) : new AudioStreamManager().exportWavBlob([pcm], 16000);

		let audioBase64 = "";
		const durationMs = calculatePcmDurationMs(pcm.length, 16000);

		try {
			audioBase64 = await encodeBlobToBase64(wavBlob);
			const orgUuid = toCleanUuid(opts.organizationId);
			const patientUuid = toCleanUuid(opts.patientId);
			const visitUuid = toCleanUuid(opts.visitId);
			const normalizedSource = normalizeTranscriptionSource(opts.source, visitUuid);
			const response = await postSpeechTranscribeChunkRaw(
				JSON.stringify({
					recordingId: this.host.getRecordingId(),
					chunkIndex: currentChunkIdx,
					mimeType: "audio/wav" as const,
					audioBase64,
					durationMs,
					source: normalizedSource,
					...(orgUuid ? { organizationId: orgUuid } : {}),
					patientId: patientUuid,
					visitId: visitUuid,
					specialty: opts.specialty,
					language: opts.language,
					...(this.host.getMode() === "on_device_stt"
						? { preferredProvider: "on_device_stt" as const }
						: {}),
				}),
				{
					credentials: "include",
					idempotencyKey: generateUuidV7(),
					useAbortTimeout: true,
				},
			);

			if (!response.ok) {
				const ruMessage = formatSpeechHttpErrorRu(response.status, "chunk");
				if (response.status === 401 || response.status === 403) {
					this.host.onFatalSpeechError(ruMessage);
					return;
				}
				throw new Error(ruMessage);
			}
			const rawJson: unknown = await response.json();
			const data = unwrapEnvelope(rawJson);
			const chunkTranscript =
				isPlainRecord(data) && isPlainRecord(data.chunk)
					? readStringField(data.chunk, "transcript")
					: undefined;
			const fallbackText = isPlainRecord(data) ? readStringField(data, "text") : undefined;
			const text = (chunkTranscript ?? fallbackText ?? "").trim();
			if (text) this.host.onFinalSegment(text);
		} catch (error) {
			logger.warn("[DENTE Voice] Server Whisper transcription error:", error);
			try {
				const savedRec = await this.host.getOfflineQueue().enqueue({
					durationMs,
					wavBlob,
					rawText: "",
					specialty: opts.specialty,
					context: {
						organizationId: toCleanUuid(opts.organizationId),
						patientId: toCleanUuid(opts.patientId),
						visitId: toCleanUuid(opts.visitId),
					},
				});
				this.host.onOfflineRecordSaved(savedRec);
			} catch (queueErr) {
				logger.warn("[DENTE Voice] Failed to save transcription segment to offline queue:", queueErr);
				this.host.onFatalSpeechError(
					"Запись не сохранилась в офлайн-очередь — проверьте выбранную клинику и повторите диктовку.",
				);
				return;
			}
			if (opts.autoFallback && !options?.suppressAutoFallback) {
				await this.triggerProviderFallbackOnce("Сбой бэкенда Whisper");
			}
		}
	}

	public startBrowserSpeechRecognition(): void {
		if (typeof window === "undefined") return;
		const win = window as Window & WindowWithSpeechRecognition;
		const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
		if (!SpeechRec) {
			logger.warn("[DENTE Voice] Browser speech recognition not supported in this environment");
			this.host.onFatalSpeechError("Голосовой ввод браузера недоступен в этом окне. Используйте текстовый ввод.");
			return;
		}

		this.clearBrowserRecognitionRestartTimer();
		this.browserRecognitionFatalError = false;
		this.browserRecognitionRestartTimestamps = [];

		try {
			const recognition = new SpeechRec();
			this.browserRecognition = recognition;
			recognition.lang = resolveSpeechRecognitionLocale(this.host.getOptions().language);
			recognition.continuous = true;
			recognition.interimResults = true;

			recognition.onresult = (event: SpeechRecognitionEventLike) => {
				if (TtsPlaybackGate.isMicLocked()) return;
				let interim = "";
				for (let i = event.resultIndex; i < event.results.length; i++) {
					const transcript = event.results[i]?.[0]?.transcript || "";
					if (event.results[i]?.isFinal) {
						if (transcript.trim()) this.host.onFinalSegment(transcript.trim());
					} else {
						interim += transcript;
					}
				}
				this.host.onInterimTranscript(interim);
			};

			recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
				logger.warn("[DENTE Voice] Browser Speech Recognition error:", event.error);
				if (event.error === "not-allowed" || event.error === "service-not-allowed") {
					this.browserRecognitionFatalError = true;
					this.clearBrowserRecognitionRestartTimer();
					this.host.onFatalSpeechError("Нет доступа к микрофону. Разрешите его в настройках браузера и повторите диктовку.");
				} else if (event.error === "audio-capture") {
					this.browserRecognitionFatalError = true;
					this.clearBrowserRecognitionRestartTimer();
					this.host.onFatalSpeechError("Микрофон не найден или занят другим приложением. Подключите его и повторите.");
				} else if (event.error === "language-not-supported") {
					this.browserRecognitionFatalError = true;
					this.clearBrowserRecognitionRestartTimer();
					this.host.onFatalSpeechError("Выбранный язык диктовки не поддерживается браузером. Используйте серверное распознавание.");
				} else if (event.error === "network") {
					this.browserRecognitionFatalError = true;
					this.clearBrowserRecognitionRestartTimer();
					this.host.onFatalSpeechError("Нет сети для распознавания речи в браузере. Проверьте подключение и нажмите «Повторить».");
				}
			};

			recognition.onend = () => {
				if (
					this.browserRecognitionFatalError ||
					this.browserRecognition !== recognition ||
					this.host.getIsDisposed() ||
					this.host.getState() !== "listening" ||
					this.host.getMode() !== "browser_speech"
				) {
					return;
				}
				const now = Date.now();
				this.browserRecognitionRestartTimestamps = this.browserRecognitionRestartTimestamps.filter(
					(ts) => now - ts < BROWSER_RECOGNITION_RESTART_WINDOW_MS,
				);
				if (this.browserRecognitionRestartTimestamps.length >= BROWSER_RECOGNITION_MAX_RESTARTS) {
					this.browserRecognitionFatalError = true;
					this.host.onFatalSpeechError("Распознавание речи в браузере остановилось после нескольких попыток. Нажмите «Повторить».");
					return;
				}
				const attemptIdx = this.browserRecognitionRestartTimestamps.length;
				const backoffMs =
					BROWSER_RECOGNITION_RESTART_BACKOFF_MS[attemptIdx] ??
					BROWSER_RECOGNITION_RESTART_BACKOFF_MS[BROWSER_RECOGNITION_RESTART_BACKOFF_MS.length - 1];
				this.browserRecognitionRestartTimestamps.push(now);
				this.clearBrowserRecognitionRestartTimer();
				this.browserRecognitionRestartTimer = setTimeout(() => {
					this.browserRecognitionRestartTimer = null;
					if (
						this.browserRecognitionFatalError ||
						this.browserRecognition !== recognition ||
						this.host.getIsDisposed() ||
						this.host.getState() !== "listening" ||
						this.host.getMode() !== "browser_speech"
					) {
						return;
					}
					try {
						recognition.start();
					} catch (err: unknown) {
						logger.warn("[UnifiedAudioClient] Error restarting SpeechRecognition onend:", err);
					}
				}, backoffMs);
			};

			recognition.start();
		} catch (err) {
			logger.warn("[DENTE Voice] Failed to initialize Web Speech Recognition:", err);
			this.host.onFatalSpeechError("Не удалось запустить распознавание речи. Проверьте доступ к микрофону и повторите.");
		}
	}

	private detachAndCloseSocket(sendSessionClose: boolean): void {
		this.awaitSetupComplete = false;
		if (!this.ws) return;
		try {
			this.ws.onopen = null;
			this.ws.onmessage = null;
			this.ws.onerror = null;
			this.ws.onclose = null;
			if (sendSessionClose && this.ws.readyState === WebSocket.OPEN) {
				this.ws.send(JSON.stringify({ type: "session_close" }));
			}
			this.ws.close();
		} catch (err: unknown) {
			logger.warn("[UnifiedAudioClient] Error closing WebSocket:", err);
		}
		this.ws = null;
	}

	public cleanupBackend(): void {
		if (this.reconnectTimer) {
			clearTimeout(this.reconnectTimer);
			this.reconnectTimer = null;
		}
		this.clearTicketRequest();
		this.clearConnectTimeout();
		this.clearBrowserRecognitionRestartTimer();
		this.fallbackInFlight = false;
		this.awaitSetupComplete = false;
		this.lastWsCloseNonRetryable = false;
		this.browserRecognitionFatalError = false;
		this.browserRecognitionRestartTimestamps = [];
		this.setReconnecting(false);
		this.reconnectAttempts = 0;
		this.detachAndCloseSocket(true);

		if (this.browserRecognition) {
			try {
				this.browserRecognition.onresult = null;
				this.browserRecognition.onerror = null;
				this.browserRecognition.onend = null;
				this.browserRecognition.stop();
			} catch (err: unknown) {
				logger.warn("[UnifiedAudioClient] Error stopping SpeechRecognition on stop:", err);
			}
			this.browserRecognition = null;
		}
	}
}
