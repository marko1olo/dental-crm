/**
 * unifiedAudioClientCore.ts — Ядро UnifiedAudioClient:
 * Управление жизненным циклом AudioStreamManager, переключение и Fallback между режимами
 * ('gemini_live' -> 'server_whisper' -> 'browser_speech'), интеграция с AudioStreamTransport,
 * VadDetector, localStorage и SoundFeedbackService.
 */

import { AudioStreamManager } from "../../../components/audio/AudioStreamManager";
import {
	safeLocalStorageGetItem,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage";
import { soundFeedback } from "../../audio/SoundFeedbackService";
import { logger } from "../../../utils/logger";
import type { DentalDspProfile } from "../audioFilters";
import {
	globalVoiceOfflineQueue,
	type PendingTranscriptionRecord,
	type VoiceOfflineQueue,
} from "../VoiceOfflineQueue";
import { AudioStreamTransport, type AudioTransportHost } from "./audioStreamTransport";
import { globalDictationTabLock } from "./dictationTabLock";
import { appendSentenceToTranscript, buildTwoLayerTranscript } from "./pcmAudioProcessor";
import { TtsPlaybackGate } from "../ttsPlaybackGate";
import {
	buildScopedDictationDraftKey,
	type InternalUnifiedAudioClientOptions,
	resolveUnifiedAudioClientOptions,
	type TwoLayerTranscriptState,
	type UnifiedAudioClientOptions,
	type UnifiedAudioContextUpdate,
	type UnifiedAudioListener,
	type UnifiedAudioMode,
	type UnifiedAudioState,
} from "./types";
import { VadDetector } from "./vadDetector";

export class UnifiedAudioClient {
	private static instance: UnifiedAudioClient | null = null;

	public static hasInstance(): boolean {
		return Boolean(UnifiedAudioClient.instance && !UnifiedAudioClient.instance.isDisposed);
	}

	public static getActiveInstance(): UnifiedAudioClient | null {
		return UnifiedAudioClient.instance && !UnifiedAudioClient.instance.isDisposed
			? UnifiedAudioClient.instance
			: null;
	}

	public static getInstance(options?: UnifiedAudioClientOptions): UnifiedAudioClient {
		if (!UnifiedAudioClient.instance || UnifiedAudioClient.instance.isDisposed) {
			UnifiedAudioClient.instance = new UnifiedAudioClient({
				preferredMode: "gemini_live",
				autoFallback: true,
				...options,
			});
		} else if (options) {
			UnifiedAudioClient.instance.updateContext({
				patientId: options.patientId ?? undefined,
				visitId: options.visitId ?? undefined,
				specialty: options.specialty,
			});
		}
		return UnifiedAudioClient.instance;
	}

	private options: InternalUnifiedAudioClientOptions;
	private offlineQueue: VoiceOfflineQueue;
	private currentMode: UnifiedAudioMode;
	private state: UnifiedAudioState = "idle";
	private streamManager: AudioStreamManager | null = null;
	private transport: AudioStreamTransport;
	private vadDetector: VadDetector;

	private static sessionCounter = 0;
	private readonly ownerId = `voice_client_${++UnifiedAudioClient.sessionCounter}_${Date.now()}`;
	private interimText = "";
	private accumulatedText = "";
	private lastFinalSegmentNorm = "";
	private replayDedupUntilMs = 0;
	private startSessionToken = 0;
	private recordingId = `rec_${Date.now()}_${++UnifiedAudioClient.sessionCounter}`;
	private chunkIndex = 0;
	private listeners = new Set<UnifiedAudioListener>();
	private isDisposed = false;
	private stopPromise: Promise<string> | null = null;

	constructor(options: UnifiedAudioClientOptions = {}) {
		this.options = resolveUnifiedAudioClientOptions(options);
		this.offlineQueue = options.offlineQueue ?? globalVoiceOfflineQueue;
		this.currentMode = this.options.preferredMode;

		this.vadDetector = new VadDetector(this.options.vadOptions, {
			onRmsUpdate: (rms, isSpeaking) => this.emitRmsUpdate(rms, isSpeaking),
			onSilenceTimeout: (collectedPcm, durationMs) => {
				void this.handleSilenceTimeoutChunk(collectedPcm, durationMs);
			},
		});

		const host: AudioTransportHost = {
			getOptions: () => this.options,
			getState: () => this.state,
			getMode: () => this.currentMode,
			getIsDisposed: () => this.isDisposed,
			getRecordingId: () => this.recordingId,
			nextChunkIndex: () => this.chunkIndex++,
			getAccumulatedText: () => this.accumulatedText,
			getStreamManager: () => this.streamManager,
			getOfflineQueue: () => this.offlineQueue,
			onInterimTranscript: (text) => {
				this.interimText = text;
				this.emitInterimText(this.interimText);
			},
			onFinalSegment: (text) => this.appendFinalText(text),
			onReconnectStateChange: (reconnecting) => this.emitReconnectChange(reconnecting),
			onSegmentReplayStarted: () => {
				this.replayDedupUntilMs = Date.now() + 10_000;
			},
			onProviderFallback: async (reason) => this.fallbackToNextMode(reason),
			onFatalSpeechError: (message) => {
				globalDictationTabLock.release(this.ownerId);
				this.setState("error");
				this.emitError(message);
			},
			onOfflineRecordSaved: (record) => this.emitOfflineRecordSaved(record),
		};

		this.transport = new AudioStreamTransport(host);

		if (typeof window !== "undefined" && this.options.persistDraftKey) {
			const saved = safeLocalStorageGetItem(this.options.persistDraftKey);
			if (saved?.trim()) this.accumulatedText = saved.trim();
		}
	}

	public get ws(): WebSocket | null {
		return this.transport.ws;
	}

	public set ws(value: WebSocket | null) {
		this.transport.ws = value;
	}

	public subscribe(listener: UnifiedAudioListener): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	public getState(): UnifiedAudioState {
		return this.state;
	}

	public getMode(): UnifiedAudioMode {
		return this.currentMode;
	}

	public getStreamManager(): AudioStreamManager | null {
		return this.streamManager;
	}

	public getVadDetector(): VadDetector {
		return this.vadDetector;
	}

	public setDspProfile(profile: DentalDspProfile): void {
		this.options.filterOptions = { ...this.options.filterOptions, dspProfile: profile };
		if (this.streamManager) this.streamManager.setDspProfile(profile);
	}

	public getDspProfile(): DentalDspProfile {
		if (this.streamManager) return this.streamManager.getDspProfile();
		return this.options.filterOptions.dspProfile ?? "dental_balanced";
	}

	public getOfflineQueue(): VoiceOfflineQueue {
		return this.offlineQueue;
	}

	public getTranscript(): string {
		return this.accumulatedText;
	}

	public getInterimText(): string {
		return this.interimText;
	}

	public getTwoLayerTranscript(): TwoLayerTranscriptState {
		return buildTwoLayerTranscript(this.accumulatedText, this.interimText);
	}

	public getBufferedPcmChunksCount(): number {
		return this.transport.getBufferedPcmChunksCount();
	}

	public getRingBufferCapacity(): number {
		return this.options.ringBufferCapacity;
	}

	public getIsReconnecting(): boolean {
		return this.transport.getIsReconnecting();
	}

	public clearBufferedPcmChunks(): void {
		this.transport.clearBufferedPcmChunks();
	}

	public bufferPcmChunk(pcm: Int16Array, rms: number): void {
		this.transport.bufferPcmChunk(pcm, rms);
	}

	public flushBufferedPcmChunks(): number {
		return this.transport.flushBufferedPcmChunks();
	}

	public setMode(mode: UnifiedAudioMode): void {
		if (this.currentMode === mode) return;
		const prevMode = this.currentMode;
		if (this.state === "listening" || this.state === "connecting") {
			this.transport.cleanupBackend();
			this.currentMode = mode;
			this.initModeBackend(mode).catch((err) => this.emitError(err));
		} else {
			this.currentMode = mode;
		}
		this.emitModeChange(mode, prevMode, "Пользовательское переключение режима");
	}

	public updateContext(context: UnifiedAudioContextUpdate): void {
		const prevOrgId = this.options.organizationId;
		const prevStaffId = this.options.staffId;
		const prevPatientId = this.options.patientId;
		const prevVisitId = this.options.visitId;
		const hasCustomDraftKey =
			this.options.persistDraftKey.length > 0 &&
			!this.options.persistDraftKey.startsWith("dente_voice_dictation_draft:");

		const nextOrgId = context.organizationId !== undefined ? context.organizationId : prevOrgId;
		const nextStaffId = context.staffId !== undefined ? context.staffId : prevStaffId;
		const nextPatientId = context.patientId !== undefined ? context.patientId : prevPatientId;
		const nextVisitId = context.visitId !== undefined ? context.visitId : prevVisitId;

		const draftScopeChanged =
			prevOrgId !== nextOrgId ||
			prevStaffId !== nextStaffId ||
			prevPatientId !== nextPatientId ||
			prevVisitId !== nextVisitId;
		const mustResetActiveSession =
			(prevOrgId !== null && prevOrgId !== nextOrgId) ||
			(prevStaffId !== null && prevStaffId !== nextStaffId) ||
			prevPatientId !== nextPatientId ||
			(prevVisitId !== null && prevVisitId !== nextVisitId);

		if (
			mustResetActiveSession &&
			(this.state === "listening" ||
				this.state === "connecting" ||
				this.getBufferedPcmChunksCount() > 0 ||
				this.accumulatedText.length > 0 ||
				this.interimText.length > 0)
		) {
			const wasActive = this.state === "listening" || this.state === "connecting";
			this.cancel();
			this.accumulatedText = "";
			this.interimText = "";
			this.lastFinalSegmentNorm = "";
			this.replayDedupUntilMs = 0;
			this.emitInterimText("");
			this.emitFullTranscript("");
			if (wasActive && prevPatientId !== nextPatientId) {
				this.emitError("Пациент изменён — текущая диктовка остановлена, чтобы текст не попал в чужую карту.");
			} else if (wasActive && prevOrgId !== null && prevOrgId !== nextOrgId) {
				this.emitError("Клиника изменена — текущая диктовка остановлена.");
			} else if (wasActive && prevStaffId !== null && prevStaffId !== nextStaffId) {
				this.emitError("Сотрудник изменён — текущая диктовка остановлена.");
			}
		}

		if (context.organizationId !== undefined) this.options.organizationId = nextOrgId;
		if (context.staffId !== undefined) this.options.staffId = nextStaffId;
		if (context.patientId !== undefined) this.options.patientId = nextPatientId;
		if (context.visitId !== undefined) this.options.visitId = nextVisitId;
		if (context.specialty !== undefined) this.options.specialty = context.specialty;
		if (context.vadOptions !== undefined) {
			this.options.vadOptions = context.vadOptions;
			this.vadDetector.updateOptions?.(context.vadOptions);
		}
		if (context.autoFallback !== undefined) this.options.autoFallback = context.autoFallback;

		if (draftScopeChanged && !hasCustomDraftKey && this.options.persistDraftKey !== "") {
			this.options.persistDraftKey = buildScopedDictationDraftKey({
				organizationId: this.options.organizationId,
				staffId: this.options.staffId,
				patientId: this.options.patientId,
				visitId: this.options.visitId,
				source: this.options.source,
			});
			if (typeof window !== "undefined" && !mustResetActiveSession && this.state === "idle" && !this.accumulatedText) {
				const saved = safeLocalStorageGetItem(this.options.persistDraftKey);
				if (saved?.trim()) {
					this.accumulatedText = saved.trim();
					this.emitFullTranscript(this.accumulatedText);
				}
			} else if (typeof window !== "undefined" && mustResetActiveSession) {
				const saved = safeLocalStorageGetItem(this.options.persistDraftKey);
				this.accumulatedText = saved?.trim() ?? "";
				this.emitFullTranscript(this.accumulatedText);
			}
		}
	}

	public async start(): Promise<void> {
		if (this.isDisposed) return;
		if (this.stopPromise) {
			await this.stopPromise;
			if (this.isDisposed) return;
		}
		if (this.state === "listening" || this.state === "connecting") return;

		const myStartToken = ++this.startSessionToken;
		const claimResult = globalDictationTabLock.claim(this.ownerId, (reason) => {
			if (this.isDisposed) return;
			const notice =
				reason === "other_tab"
					? "Диктовка остановлена — микрофон открыт в другой вкладке"
					: "Диктовка перенесена в другое окно";
			logger.info(`[DENTE Voice] ${notice}`);
			void this.stop();
			this.emitError(notice);
		});
		if (!claimResult.acquired) {
			const busyMsg = "Микрофон уже используется в другой вкладке. Остановите запись там и нажмите «Повторить».";
			this.setState("error");
			this.emitError(busyMsg);
			throw new Error(busyMsg);
		}

		this.recordingId = `rec_${Date.now()}_${++UnifiedAudioClient.sessionCounter}`;
		this.chunkIndex = 0;
		this.setState("connecting");

		const streamManager = new AudioStreamManager({
			targetSampleRate: 16000,
			chunkSize: 2048,
			filterOptions: this.options.filterOptions,
			vadOptions: this.options.vadOptions,
			onPcmChunk: (pcm, rms, _sampleRate) => this.handleIncomingAudioPcm(pcm, rms),
			onSilenceTimeout: (collectedPcm, durationMs) => {
				void this.handleSilenceTimeoutChunk(collectedPcm, durationMs);
			},
			onRmsUpdate: (rms, isSpeaking) => this.emitRmsUpdate(rms, isSpeaking),
		});
		this.streamManager = streamManager;

		try {
			await streamManager.start();
			if (this.isDisposed || this.startSessionToken !== myStartToken || this.getState() !== "connecting") {
				streamManager.dispose();
				if (this.streamManager === streamManager) this.streamManager = null;
				globalDictationTabLock.release(this.ownerId);
				return;
			}
			await this.initModeBackend(this.currentMode, myStartToken);
			if (this.isDisposed || this.startSessionToken !== myStartToken || this.getState() !== "listening") {
				return;
			}
			void soundFeedback.playMicStart();
		} catch (error) {
			globalDictationTabLock.release(this.ownerId);
			const err = error instanceof Error ? error : new Error(String(error));
			streamManager.dispose();
			if (this.streamManager === streamManager) {
				this.streamManager = null;
			}
			this.vadDetector.reset();
			this.transport.cleanupBackend();
			if (!this.isDisposed && this.startSessionToken === myStartToken) {
				this.emitError(err);
				this.setState("error");
			}
			throw err;
		}
	}

	public async toggle(): Promise<void> {
		if (this.state === "listening" || this.state === "connecting") {
			await this.stop();
		} else {
			await this.start();
		}
	}

	private async initModeBackend(mode: UnifiedAudioMode, startToken?: number): Promise<void> {
		const isStale = () =>
			this.isDisposed || (startToken !== undefined && this.startSessionToken !== startToken);
		if (isStale()) return;

		if (mode === "gemini_live") {
			const wsReady = await this.transport.startGeminiLiveWs();
			if (isStale()) {
				this.transport.cleanupBackend();
				return;
			}
			if (this.state === "error") {
				if (this.streamManager) {
					this.streamManager.dispose();
					this.streamManager = null;
				}
				return;
			}
			if (!wsReady && this.options.autoFallback) {
				await this.fallbackToNextMode("Потоковое подключение недоступно");
				return;
			}
			if (!wsReady) {
				if (this.streamManager) {
					this.streamManager.dispose();
					this.streamManager = null;
				}
				globalDictationTabLock.release(this.ownerId);
				this.setState("error");
				this.emitError("Не удалось подключиться к потоковой диктовке.");
				return;
			}
			this.setState("listening");
		} else if (mode === "server_whisper" || mode === "on_device_stt") {
			if (!this.streamManager) {
				globalDictationTabLock.release(this.ownerId);
				this.setState("error");
				this.emitError("Микрофон не запущен. Разрешите доступ к микрофону и повторите.");
				return;
			}
			this.setState("listening");
		} else if (mode === "browser_speech") {
			this.transport.startBrowserSpeechRecognition();
			if (this.state !== "error") {
				this.setState("listening");
			}
		}
	}

	public async reconnectGeminiLiveWs(): Promise<boolean> {
		return this.transport.reconnectGeminiLiveWs();
	}

	private async fallbackToNextMode(reason: string): Promise<void> {
		if (this.isDisposed) return;
		const prevMode = this.currentMode;
		let nextMode: UnifiedAudioMode;

		if (prevMode === "gemini_live") {
			nextMode = "server_whisper";
		} else if (prevMode === "server_whisper") {
			nextMode = "browser_speech";
		} else if (prevMode === "on_device_stt") {
			nextMode = "browser_speech";
		} else {
			globalDictationTabLock.release(this.ownerId);
			this.setState("error");
			this.emitError("Не удалось распознать речь — проверьте связь и нажмите «Повторить».");
			return;
		}

		logger.info(`[DENTE Voice] Fallback: ${prevMode} -> ${nextMode}. Reason: ${reason}`);
		this.transport.cleanupBackend();
		this.currentMode = nextMode;
		this.emitModeChange(nextMode, prevMode, reason);
		await this.initModeBackend(nextMode);
	}

	private handleIncomingAudioPcm(pcm: Int16Array, rms: number): void {
		if (TtsPlaybackGate.isMicLocked()) {
			return;
		}
		if (this.currentMode === "gemini_live") {
			this.transport.sendOrBufferLivePcmChunk(pcm, rms);
		}
	}

	private async handleSilenceTimeoutChunk(collectedPcm: Int16Array, _durationMs: number): Promise<void> {
		if (this.state !== "listening" || collectedPcm.length === 0) return;
		if (TtsPlaybackGate.isMicLocked()) return;
		if (this.currentMode === "server_whisper" || this.currentMode === "on_device_stt") {
			await this.transport.transcribePcmViaServerWhisper(collectedPcm);
		}
	}

	private appendFinalText(text: string): void {
		const clean = text.trim();
		if (!clean) return;
		const normalized = clean.toLowerCase().replace(/[.,!?;:\s]+/g, " ").trim();
		if (
			normalized &&
			this.replayDedupUntilMs > Date.now() &&
			normalized === this.lastFinalSegmentNorm
		) {
			return;
		}
		if (this.replayDedupUntilMs > 0 && normalized !== this.lastFinalSegmentNorm) {
			this.replayDedupUntilMs = 0;
		}
		this.lastFinalSegmentNorm = normalized;
		this.accumulatedText = appendSentenceToTranscript(this.accumulatedText, clean);

		if (typeof window !== "undefined" && this.options.persistDraftKey) {
			safeLocalStorageSetItem(this.options.persistDraftKey, this.accumulatedText);
		}

		this.emitFinalText(clean, this.accumulatedText);
		this.emitFullTranscript(this.accumulatedText);
		void soundFeedback.playSpeechCaptured();
	}

	public clearTranscript(): void {
		this.accumulatedText = "";
		this.interimText = "";
		this.lastFinalSegmentNorm = "";
		this.replayDedupUntilMs = 0;
		if (typeof window !== "undefined" && this.options.persistDraftKey) {
			safeLocalStorageRemoveItem(this.options.persistDraftKey);
		}
		this.emitInterimText("");
		this.emitFullTranscript("");
	}

	public stop(): Promise<string> {
		if (this.stopPromise) return this.stopPromise;
		if (this.state === "idle") {
			globalDictationTabLock.release(this.ownerId);
			return Promise.resolve(this.getTranscript());
		}
		this.startSessionToken += 1;
		this.setState("processing");

		const activeStop = (async (): Promise<string> => {
			try {
				if (this.streamManager) {
					const remainingPcm = this.streamManager.stop();
					this.streamManager = null;
					if (remainingPcm.length > 0 && (this.currentMode === "server_whisper" || this.currentMode === "on_device_stt")) {
						await this.transport.transcribePcmViaServerWhisper(remainingPcm);
					}
				}
			} catch (err) {
				this.emitError(err instanceof Error ? err : new Error(String(err)));
			} finally {
				this.vadDetector.reset();
				this.transport.cleanupBackend();
				this.clearBufferedPcmChunks();
				this.interimText = "";
				this.emitInterimText("");
				this.setState("idle");
				globalDictationTabLock.release(this.ownerId);
				void soundFeedback.playMicStop();
				this.stopPromise = null;
			}
			return this.getTranscript();
		})();
		this.stopPromise = activeStop;
		return activeStop;
	}

	public cancel(): void {
		this.startSessionToken += 1;
		if (this.streamManager) {
			this.streamManager.dispose();
			this.streamManager = null;
		}
		this.vadDetector.reset();
		this.transport.cleanupBackend();
		this.clearBufferedPcmChunks();
		this.interimText = "";
		this.emitInterimText("");
		this.setState("idle");
		globalDictationTabLock.release(this.ownerId);
	}

	public dispose(): void {
		this.isDisposed = true;
		this.cancel();
		this.vadDetector.dispose();
		this.clearBufferedPcmChunks();
		this.listeners.clear();
	}

	private setState(newState: UnifiedAudioState): void {
		if (this.state === newState) return;
		const prev = this.state;
		this.state = newState;
		for (const listener of this.listeners) listener.onStateChange?.(newState, prev);
	}

	private emitModeChange(newMode: UnifiedAudioMode, prevMode: UnifiedAudioMode, reason?: string): void {
		for (const listener of this.listeners) listener.onModeChange?.(newMode, prevMode, reason);
	}

	private emitInterimText(text: string): void {
		const twoLayer = this.getTwoLayerTranscript();
		for (const listener of this.listeners) {
			listener.onInterimText?.(text);
			listener.onTwoLayerTranscript?.(twoLayer);
		}
	}

	private emitFinalText(text: string, accumulated: string): void {
		const twoLayer = this.getTwoLayerTranscript();
		for (const listener of this.listeners) {
			listener.onFinalText?.(text, accumulated);
			listener.onTwoLayerTranscript?.(twoLayer);
		}
	}

	private emitFullTranscript(transcript: string): void {
		for (const listener of this.listeners) listener.onFullTranscript?.(transcript);
	}

	private emitRmsUpdate(rms: number, isSpeaking: boolean): void {
		for (const listener of this.listeners) listener.onRmsUpdate?.(rms, isSpeaking);
	}

	private emitReconnectChange(isReconnecting: boolean): void {
		for (const listener of this.listeners) listener.onReconnectChange?.(isReconnecting);
	}

	private emitError(error: Error | string): void {
		for (const listener of this.listeners) listener.onError?.(error);
	}

	private emitOfflineRecordSaved(record: PendingTranscriptionRecord): void {
		for (const listener of this.listeners) listener.onOfflineRecordSaved?.(record);
	}

	public emitOfflineSync(syncedCount: number, badgeMessage: string): void {
		for (const listener of this.listeners) listener.onOfflineSync?.(syncedCount, badgeMessage);
	}
}

export interface UnifiedAudioClientStatus {
	mode: UnifiedAudioMode;
	state: UnifiedAudioState;
	isListening: boolean;
	hasBrowserSpeech: boolean;
	providerLabel: string;
}

export function getUnifiedAudioClientStatus(
	client?: UnifiedAudioClient | null | undefined,
): UnifiedAudioClientStatus {
	const c = client ?? UnifiedAudioClient.getActiveInstance();
	const hasBrowserSpeech =
		typeof window !== "undefined" &&
		("SpeechRecognition" in window || "webkitSpeechRecognition" in window);

	if (!c) {
		return {
			mode: hasBrowserSpeech ? "browser_speech" : "gemini_live",
			state: "idle",
			isListening: false,
			hasBrowserSpeech,
			providerLabel: hasBrowserSpeech ? "Браузерная диктовка" : "Локальный шаблонный ввод",
		};
	}

	const mode = c.getMode();
	const state = c.getState();
	let providerLabel = "Потоковая диктовка";
	if (mode === "server_whisper") {
		providerLabel = "Серверное распознавание";
	} else if (mode === "on_device_stt") {
		providerLabel = "Локальный голосовой модуль";
	} else if (mode === "browser_speech") {
		providerLabel = hasBrowserSpeech ? "Браузерная диктовка" : "Локальный шаблонный ввод";
	}

	return {
		mode,
		state,
		isListening: state === "listening",
		hasBrowserSpeech,
		providerLabel,
	};
}
