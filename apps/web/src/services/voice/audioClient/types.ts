/**
 * types.ts — Контракты типов, конфигурации аудио, параметров VAD,
 * состояний соединения и слушателей событий для UnifiedAudioClient.
 */

import type {
	DentalNoiseFilterOptions,
	VadOptions,
} from "../../../components/audio/AudioStreamManager";
import type { DentalDspProfile } from "../audioFilters";
import type {
	PendingTranscriptionRecord,
	VoiceOfflineQueue,
} from "../VoiceOfflineQueue";

export type {
	DentalDspProfile,
	DentalNoiseFilterOptions,
	PendingTranscriptionRecord,
	VadOptions,
};

export type UnifiedAudioMode =
	| "gemini_live"
	| "server_whisper"
	| "on_device_stt"
	| "browser_speech";

export type UnifiedAudioState =
	| "idle"
	| "connecting"
	| "listening"
	| "processing"
	| "error";

export interface PcmAudioChunk {
	readonly pcm: Int16Array;
	readonly rms: number;
	readonly timestamp: number;
}

export interface TwoLayerTranscriptState {
	finalized: string;
	interim: string;
	fullWithInterim: string;
}

export interface UnifiedAudioContextUpdate {
	organizationId?: string | null | undefined;
	staffId?: string | null | undefined;
	patientId?: string | null | undefined;
	visitId?: string | null | undefined;
	specialty?: string | undefined;
	vadOptions?: VadOptions | undefined;
	autoFallback?: boolean | undefined;
}

export interface UnifiedAudioClientOptions {
	preferredMode?: UnifiedAudioMode | undefined;
	organizationId?: string | null | undefined;
	staffId?: string | null | undefined;
	patientId?: string | null | undefined;
	visitId?: string | null | undefined;
	specialty?: string | undefined;
	language?: string | undefined;
	source?: "visit" | "copilot" | "consultation" | "notes" | string | undefined;
	filterOptions?: DentalNoiseFilterOptions | undefined;
	vadOptions?: VadOptions | undefined;
	autoFallback?: boolean | undefined;
	persistDraftKey?: string | null | undefined;
	offlineQueue?: VoiceOfflineQueue | undefined;
	ringBufferCapacity?: number | undefined;
	maxReconnectAttempts?: number | undefined;
	reconnectBackoffMs?: number | undefined;
}

export type UnifiedAudioListener = {
	onInterimText?: (text: string) => void;
	onFinalText?: (text: string, accumulated: string) => void;
	onFullTranscript?: (transcript: string) => void;
	onTwoLayerTranscript?: (data: TwoLayerTranscriptState) => void;
	onStateChange?: (
		state: UnifiedAudioState,
		prevState: UnifiedAudioState,
	) => void;
	onModeChange?: (
		newMode: UnifiedAudioMode,
		prevMode: UnifiedAudioMode,
		reason?: string,
	) => void;
	onRmsUpdate?: (rms: number, isSpeaking: boolean) => void;
	onReconnectChange?: (isReconnecting: boolean) => void;
	onError?: (error: Error | string) => void;
	onOfflineRecordSaved?: (record: PendingTranscriptionRecord) => void;
	onOfflineSync?: (syncedCount: number, badgeMessage: string) => void;
};

export interface InternalUnifiedAudioClientOptions {
	preferredMode: UnifiedAudioMode;
	organizationId: string | null;
	staffId: string | null;
	patientId: string | null;
	visitId: string | null;
	source: string;
	specialty: string;
	language: string;
	filterOptions: DentalNoiseFilterOptions;
	vadOptions: VadOptions;
	autoFallback: boolean;
	persistDraftKey: string;
	ringBufferCapacity: number;
	maxReconnectAttempts: number;
	reconnectBackoffMs: number;
}

export const DEFAULT_UNIFIED_FILTER_OPTIONS: DentalNoiseFilterOptions = {
	enableHighpass: true,
	highpassFrequency: 120,
	enableLowpass: true,
	lowpassFrequency: 4500,
	enableNotch: true,
	notchFrequency: 4000,
	notchQ: 4.0,
};

export const DEFAULT_UNIFIED_VAD_OPTIONS: VadOptions = {
	enabled: true,
	speechThresholdRms: 0.016,
	silenceThresholdRms: 0.008,
	silenceTimeoutMs: 1800,
	minSpeechDurationMs: 300,
	maxSpeechDurationMs: 30000,
};

export function buildScopedDictationDraftKey(params: {
	organizationId?: string | null | undefined;
	staffId?: string | null | undefined;
	patientId?: string | null | undefined;
	visitId?: string | null | undefined;
	source?: string | null | undefined;
}): string {
	const org = params.organizationId?.trim() || "unscoped";
	const staff = params.staffId?.trim() || "staff";
	const patient = params.patientId?.trim() || "general";
	const visit = params.visitId?.trim() || "none";
	const surface = params.source?.trim() || (params.visitId ? "visit" : "copilot");
	return `dente_voice_dictation_draft:${org}:${staff}:${patient}:${visit}:${surface}`;
}

export function resolveUnifiedAudioClientOptions(
	options: UnifiedAudioClientOptions = {},
): InternalUnifiedAudioClientOptions {
	const source = options.source ?? (options.visitId ? "visit" : "copilot");
	const organizationId = options.organizationId ?? null;
	const staffId = options.staffId ?? null;
	const patientId = options.patientId ?? null;
	const visitId = options.visitId ?? null;
	const persistDraftKey =
		options.persistDraftKey !== undefined
			? (options.persistDraftKey ?? "")
			: buildScopedDictationDraftKey({
					organizationId,
					staffId,
					patientId,
					visitId,
					source,
				});
	return {
		preferredMode: options.preferredMode ?? "gemini_live",
		organizationId,
		staffId,
		patientId,
		visitId,
		source,
		specialty: options.specialty ?? "therapy",
		language: options.language ?? "ru",
		filterOptions: options.filterOptions ?? {
			...DEFAULT_UNIFIED_FILTER_OPTIONS,
		},
		vadOptions: options.vadOptions ?? {
			...DEFAULT_UNIFIED_VAD_OPTIONS,
		},
		autoFallback: options.autoFallback ?? true,
		persistDraftKey,
		ringBufferCapacity: options.ringBufferCapacity ?? 200,
		maxReconnectAttempts: options.maxReconnectAttempts ?? 5,
		reconnectBackoffMs: options.reconnectBackoffMs ?? 800,
	};
}
