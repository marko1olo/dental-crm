import { z } from "zod";
import type { IntegrationPreset, SpeechGatewayProvider, SpeechKeyPool, SpeechTranscriptionQuality } from "./aiAndEgiszSchemas.js";
import { cisCurrencyCodeSchema, regulatoryProfileSchema } from "../money.js";
import {
	clinicModeSchema,
	dentalSpecialtySchema,
	integrationPresetSchema,
	speechGatewayProviderSchema,
	speechKeyPoolSchema,
	speechProviderConnectorSchema,
	speechProviderKindSchema,
	speechProviderSelectionModeSchema,
	speechTranscriptionQualitySchema,
	speechTranscriptionSourceSchema,
	speechTranscriptionStatusSchema,
	staffRoleSchema,
} from "./aiAndEgiszSchemas.js";
import { clockTimeSchema, clockTimeToMinutes, isDateLikeString, weekdayIndexSchema } from "../datetime/index.js";

export const speechProviderHealthLevelSchema = z.enum([
	"ready",
	"degraded",
	"setup_required",
	"planned",
	"offline",
]);

export type SpeechProviderHealthLevel = z.infer<
	typeof speechProviderHealthLevelSchema
>;

export const speechProviderKeyHealthSchema: z.ZodType<SpeechProviderKeyHealth> = z.object({
	fingerprint: z.string(),
	source: z.string(),
	ordinal: z.number().int().positive(),
	available: z.boolean(),
	coolingDownUntil: z.string().nullable(),
	failures: z.number().int().nonnegative(),
	consecutiveFailures: z.number().int().nonnegative().optional(),
	successes: z.number().int().nonnegative(),
	lastUsedAt: z.string().nullable(),
	lastStatusCode: z.number().int().nullable(),
	lastError: z.string().nullable(),
}).strict();

export type SpeechProviderKeyHealth = {
	fingerprint: string;
	source: string;
	ordinal: number;
	available: boolean;
	coolingDownUntil: string | null;
	failures: number;
	successes: number;
	lastUsedAt: string | null;
	lastStatusCode: number | null;
	lastError: string | null;
	consecutiveFailures?: number | undefined;
};

export const speechProviderHealthSchema: z.ZodType<SpeechProviderHealth> = z.object({
	providerId: speechProviderKindSchema,
	providerLabel: z.string(),
	connector: speechProviderConnectorSchema,
	configured: z.boolean(),
	canTranscribeChunks: z.boolean(),
	keyPool: speechKeyPoolSchema,
	keyHealth: z.array(speechProviderKeyHealthSchema),
	healthLevel: speechProviderHealthLevelSchema,
	fallbackRank: z.number().int().nonnegative().nullable(),
	safeToUseInVisit: z.boolean(),
	warnings: z.array(z.string()),
	nextStep: z.string(),
}).strict();

export type SpeechProviderHealth = {
	providerId: "browser_speech" | "groq_whisper" | "openai_transcribe" | "deepgram_streaming" | "assemblyai_async" | "cloudflare_whisper"
		| "azure_speech" | "google_speech" | "gemini_transcribe_live" | "huggingface_asr" | "mobile_native_speech" | "local_whisper"
		| "vosk_local" | "on_device_stt";
	providerLabel: string;
	connector: "client_only" | "server_wired" | "server_cataloged" | "local_bridge" | "local_planned";
	configured: boolean;
	canTranscribeChunks: boolean;
	keyPool: SpeechKeyPool;
	keyHealth: {
		fingerprint: string;
		source: string;
		ordinal: number;
		available: boolean;
		coolingDownUntil: string | null;
		failures: number;
		successes: number;
		lastUsedAt: string | null;
		lastStatusCode: number | null;
		lastError: string | null;
		consecutiveFailures?: number | undefined;
	}[];
	healthLevel: "ready" | "degraded" | "setup_required" | "planned" | "offline";
	fallbackRank: number | null;
	safeToUseInVisit: boolean;
	warnings: string[];
	nextStep: string;
};

export const speechRecordingStrategyRequestSchema: z.ZodType<SpeechRecordingStrategyRequest, z.ZodTypeDef, SpeechRecordingStrategyRequestInput> = z
	.object({
		expectedDurationMs: z
			.number()
			.int()
			.positive()
			.max(14_400_000)
			.nullable()
			.optional(),
		networkState: z.enum(["online", "offline", "unknown"]).default("unknown"),
		privacyMode: z.enum(["cloud_allowed", "local_only"]).default("cloud_allowed"),
		specialty: dentalSpecialtySchema.default("universal"),
		source: speechTranscriptionSourceSchema.default("visit"),
	})
	.strict();

export type SpeechRecordingStrategyRequest = {
	source: "visit" | "import" | "document" | "settings_lab";
	networkState: "unknown" | "offline" | "online";
	privacyMode: "cloud_allowed" | "local_only";
	specialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
	expectedDurationMs?: number | null | undefined;
};
export type SpeechRecordingStrategyRequestInput = {
	source?: "visit" | "import" | "document" | "settings_lab" | undefined;
	expectedDurationMs?: number | null | undefined;
	networkState?: "unknown" | "offline" | "online" | undefined;
	privacyMode?: "cloud_allowed" | "local_only" | undefined;
	specialty?: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal" | undefined;
};

export const speechRecordingStrategySchema: z.ZodType<SpeechRecordingStrategy> = z.object({
	recommendedPath: z.enum([
		"server_chunked",
		"browser_live",
		"offline_queue",
		"local_transcript_only",
		"async_long_recording",
	]),
	providerId: speechGatewayProviderSchema,
	providerLabel: z.string(),
	serverUploadAllowed: z.boolean(),
	localQueueRequired: z.boolean(),
	deterministicParserRequired: z.boolean(),
	neuralPolishAllowed: z.boolean(),
	chunkMs: z.number().int().positive(),
	minChunkMs: z.number().int().positive(),
	maxChunkMs: z.number().int().positive(),
	estimatedChunkCount: z.number().int().nonnegative().nullable(),
	maxChunkBytes: z.number().int().positive(),
	reason: z.string(),
	steps: z.array(z.string()),
	warnings: z.array(z.string()),
}).strict();

export type SpeechRecordingStrategy = {
	providerId: SpeechGatewayProvider;
	providerLabel: string;
	warnings: string[];
	recommendedPath: "server_chunked" | "browser_live" | "offline_queue" | "local_transcript_only" | "async_long_recording";
	serverUploadAllowed: boolean;
	localQueueRequired: boolean;
	deterministicParserRequired: boolean;
	neuralPolishAllowed: boolean;
	chunkMs: number;
	minChunkMs: number;
	maxChunkMs: number;
	estimatedChunkCount: number | null;
	maxChunkBytes: number;
	reason: string;
	steps: string[];
};

export const speechSttPromptPolicySchema: z.ZodType<SpeechSttPromptPolicy> = z.object({
	enabled: z.boolean(),
	version: z.string(),
	appliesTo: z.array(speechProviderKindSchema),
	maxChars: z.number().int().positive(),
	termCount: z.number().int().nonnegative(),
	promptPreview: z.string(),
	warnings: z.array(z.string()),
}).strict();

export type SpeechSttPromptPolicy = {
	warnings: string[];
	enabled: boolean;
	version: string;
	appliesTo: ("browser_speech" | "groq_whisper" | "openai_transcribe" | "deepgram_streaming" | "assemblyai_async" | "cloudflare_whisper"
		| "azure_speech" | "google_speech" | "gemini_transcribe_live" | "huggingface_asr" | "mobile_native_speech" | "local_whisper"
		| "vosk_local" | "on_device_stt")[];
	maxChars: number;
	termCount: number;
	promptPreview: string;
};

export const speechGatewayStatusSchema: z.ZodType<SpeechGatewayStatus> = z.object({
	providerId: speechGatewayProviderSchema,
	requestedProviderId: speechGatewayProviderSchema,
	providerLabel: z.string(),
	providerSelectionMode: speechProviderSelectionModeSchema,
	serverTranscriptionEnabled: z.boolean(),
	serverTranscriptionCurrentlyAvailable: z.boolean(),
	keyConfigured: z.boolean(),
	keyPool: speechKeyPoolSchema,
	configuredProviderIds: z.array(speechProviderKindSchema),
	fallbackProviderIds: z.array(speechProviderKindSchema),
	maxChunkBytes: z.number().int().positive(),
	recommendedChunkMs: z.number().int().positive(),
	chunkingPolicy: z.object({
		strategy: z.enum(["time_and_silence", "time_only"]),
		minChunkMs: z.number().int().positive(),
		maxChunkMs: z.number().int().positive(),
		silenceMs: z.number().int().positive(),
		rmsThreshold: z.number().positive(),
		monitorIntervalMs: z.number().int().positive(),
		overlapMs: z.number().int().nonnegative(),
		dedupeWindowChars: z.number().int().positive(),
	}).strict(),
	polishPolicy: z.object({
		deterministicEnabled: z.boolean(),
		neuralEnabled: z.boolean(),
		providerLabel: z.string(),
		modelName: z.string().nullable(),
		maxTranscriptChars: z.number().int().positive(),
		warnings: z.array(z.string()),
	}).strict(),
	promptPolicy: speechSttPromptPolicySchema,
	audioRetention: z.enum(["discard_after_transcription", "disabled"]),
	nextSetupStep: z.string(),
	warnings: z.array(z.string()),
}).strict();

export type SpeechGatewayStatus = {
	providerId: SpeechGatewayProvider;
	providerLabel: string;
	keyPool: SpeechKeyPool;
	warnings: string[];
	maxChunkBytes: number;
	requestedProviderId: SpeechGatewayProvider;
	providerSelectionMode: "disabled" | "manual" | "auto" | "fallback";
	serverTranscriptionEnabled: boolean;
	serverTranscriptionCurrentlyAvailable: boolean;
	keyConfigured: boolean;
	configuredProviderIds: ("browser_speech" | "groq_whisper" | "openai_transcribe" | "deepgram_streaming" | "assemblyai_async"
		| "cloudflare_whisper" | "azure_speech" | "google_speech" | "gemini_transcribe_live" | "huggingface_asr" | "mobile_native_speech"
		| "local_whisper" | "vosk_local" | "on_device_stt")[];
	fallbackProviderIds: ("browser_speech" | "groq_whisper" | "openai_transcribe" | "deepgram_streaming" | "assemblyai_async"
		| "cloudflare_whisper" | "azure_speech" | "google_speech" | "gemini_transcribe_live" | "huggingface_asr" | "mobile_native_speech"
		| "local_whisper" | "vosk_local" | "on_device_stt")[];
	recommendedChunkMs: number;
	chunkingPolicy: {
		minChunkMs: number;
		maxChunkMs: number;
		strategy: "time_and_silence" | "time_only";
		silenceMs: number;
		rmsThreshold: number;
		monitorIntervalMs: number;
		overlapMs: number;
		dedupeWindowChars: number;
	};
	polishPolicy: {
		providerLabel: string;
		warnings: string[];
		deterministicEnabled: boolean;
		neuralEnabled: boolean;
		modelName: string | null;
		maxTranscriptChars: number;
	};
	promptPolicy: {
		warnings: string[];
		enabled: boolean;
		version: string;
		appliesTo: ("browser_speech" | "groq_whisper" | "openai_transcribe" | "deepgram_streaming" | "assemblyai_async" | "cloudflare_whisper"
			| "azure_speech" | "google_speech" | "gemini_transcribe_live" | "huggingface_asr" | "mobile_native_speech" | "local_whisper"
			| "vosk_local" | "on_device_stt")[];
		maxChars: number;
		termCount: number;
		promptPreview: string;
	};
	audioRetention: "disabled" | "discard_after_transcription";
	nextSetupStep: string;
};

export const speechGatewayHealthReportSchema: z.ZodType<SpeechGatewayHealthReport> = z.object({
	generatedAt: z.string(),
	activeProviderId: speechGatewayProviderSchema,
	activeProviderLabel: z.string(),
	serverTranscriptionEnabled: z.boolean(),
	fallbackProviderIds: z.array(speechProviderKindSchema),
	totalConfiguredKeys: z.number().int().nonnegative(),
	totalAvailableKeys: z.number().int().nonnegative(),
	totalCoolingDownKeys: z.number().int().nonnegative(),
	timeoutMs: z.number().int().positive(),
	retryLimit: z.number().int().nonnegative(),
	promptEnabled: z.boolean(),
	deterministicParserEnabled: z.boolean(),
	providers: z.array(speechProviderHealthSchema),
	warnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type SpeechGatewayHealthReport = {
	warnings: string[];
	serverTranscriptionEnabled: boolean;
	fallbackProviderIds: ("browser_speech" | "groq_whisper" | "openai_transcribe" | "deepgram_streaming" | "assemblyai_async"
		| "cloudflare_whisper" | "azure_speech" | "google_speech" | "gemini_transcribe_live" | "huggingface_asr" | "mobile_native_speech"
		| "local_whisper" | "vosk_local" | "on_device_stt")[];
	generatedAt: string;
	activeProviderId: SpeechGatewayProvider;
	activeProviderLabel: string;
	totalConfiguredKeys: number;
	totalAvailableKeys: number;
	totalCoolingDownKeys: number;
	timeoutMs: number;
	retryLimit: number;
	promptEnabled: boolean;
	deterministicParserEnabled: boolean;
	providers: {
		providerId: "browser_speech" | "groq_whisper" | "openai_transcribe" | "deepgram_streaming" | "assemblyai_async" | "cloudflare_whisper"
			| "azure_speech" | "google_speech" | "gemini_transcribe_live" | "huggingface_asr" | "mobile_native_speech" | "local_whisper"
			| "vosk_local" | "on_device_stt";
		providerLabel: string;
		connector: "client_only" | "server_wired" | "server_cataloged" | "local_bridge" | "local_planned";
		configured: boolean;
		canTranscribeChunks: boolean;
		keyPool: SpeechKeyPool;
		keyHealth: {
			fingerprint: string;
			source: string;
			ordinal: number;
			available: boolean;
			coolingDownUntil: string | null;
			failures: number;
			successes: number;
			lastUsedAt: string | null;
			lastStatusCode: number | null;
			lastError: string | null;
			consecutiveFailures?: number | undefined;
		}[];
		healthLevel: "ready" | "degraded" | "setup_required" | "planned" | "offline";
		fallbackRank: number | null;
		safeToUseInVisit: boolean;
		warnings: string[];
		nextStep: string;
	}[];
	nextAction: string;
};

export const speechTranscriptionChunkSchema: z.ZodType<SpeechTranscriptionChunk, z.ZodTypeDef, SpeechTranscriptionChunkInput> = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	recordingId: z.string(),
	chunkIndex: z.number().int().nonnegative(),
	source: speechTranscriptionSourceSchema,
	patientId: z.string().uuid().nullable(),
	visitId: z.string().uuid().nullable(),
	providerId: speechGatewayProviderSchema,
	providerLabel: z.string(),
	mimeType: z.string(),
	byteLength: z.number().int().nonnegative(),
	durationMs: z.number().int().positive().nullable(),
	language: z.string(),
	transcript: z.string(),
	confidence: z.number().min(0).max(1).nullable(),
	status: speechTranscriptionStatusSchema,
	quality: speechTranscriptionQualitySchema.default({
		level: "review",
		confidence: null,
		wordCount: 0,
		charCount: 0,
		durationMs: null,
		bytesPerSecond: null,
		providerWarnings: [
			"У старого фрагмента распознавания нет метаданных качества.",
		],
		signals: ["legacy_chunk"],
		nextAction:
			"Проверьте старый фрагмент распознавания перед переносом в карту.",
	}),
	warnings: z.array(z.string()),
	clientRecordedAt: z.string().nullable(),
	createdAt: z.string(),
}).strict();

export type SpeechTranscriptionChunk = {
	source: "visit" | "import" | "document" | "settings_lab";
	status: "transcribed" | "fallback_text" | "needs_provider_key" | "failed";
	providerId: SpeechGatewayProvider;
	providerLabel: string;
	warnings: string[];
	id: string;
	organizationId: string;
	recordingId: string;
	chunkIndex: number;
	patientId: string | null;
	visitId: string | null;
	mimeType: string;
	byteLength: number;
	durationMs: number | null;
	language: string;
	transcript: string;
	confidence: number | null;
	quality: SpeechTranscriptionQuality;
	clientRecordedAt: string | null;
	createdAt: string;
};
export type SpeechTranscriptionChunkInput = {
	source: "visit" | "import" | "document" | "settings_lab";
	status: "transcribed" | "fallback_text" | "needs_provider_key" | "failed";
	providerId: SpeechGatewayProvider;
	providerLabel: string;
	warnings: string[];
	id: string;
	organizationId: string;
	recordingId: string;
	chunkIndex: number;
	patientId: string | null;
	visitId: string | null;
	mimeType: string;
	byteLength: number;
	durationMs: number | null;
	language: string;
	transcript: string;
	confidence: number | null;
	clientRecordedAt: string | null;
	createdAt: string;
	quality?: SpeechTranscriptionQuality | undefined;
};

export const speechTranscriptionResponseSchema: z.ZodType<SpeechTranscriptionResponse, z.ZodTypeDef, SpeechTranscriptionResponseInput> = z.object({
	chunk: speechTranscriptionChunkSchema,
	gateway: speechGatewayStatusSchema,
}).strict();

export type SpeechTranscriptionResponse = {
	chunk: {
		source: "visit" | "import" | "document" | "settings_lab";
		status: "transcribed" | "fallback_text" | "needs_provider_key" | "failed";
		providerId: SpeechGatewayProvider;
		providerLabel: string;
		warnings: string[];
		id: string;
		organizationId: string;
		recordingId: string;
		chunkIndex: number;
		patientId: string | null;
		visitId: string | null;
		mimeType: string;
		byteLength: number;
		durationMs: number | null;
		language: string;
		transcript: string;
		confidence: number | null;
		quality: SpeechTranscriptionQuality;
		clientRecordedAt: string | null;
		createdAt: string;
	};
	gateway: {
		providerId: SpeechGatewayProvider;
		providerLabel: string;
		keyPool: SpeechKeyPool;
		warnings: string[];
		maxChunkBytes: number;
		requestedProviderId: SpeechGatewayProvider;
		providerSelectionMode: "disabled" | "manual" | "auto" | "fallback";
		serverTranscriptionEnabled: boolean;
		serverTranscriptionCurrentlyAvailable: boolean;
		keyConfigured: boolean;
		configuredProviderIds: ("browser_speech" | "groq_whisper" | "openai_transcribe" | "deepgram_streaming" | "assemblyai_async"
			| "cloudflare_whisper" | "azure_speech" | "google_speech" | "gemini_transcribe_live" | "huggingface_asr" | "mobile_native_speech"
			| "local_whisper" | "vosk_local" | "on_device_stt")[];
		fallbackProviderIds: ("browser_speech" | "groq_whisper" | "openai_transcribe" | "deepgram_streaming" | "assemblyai_async"
			| "cloudflare_whisper" | "azure_speech" | "google_speech" | "gemini_transcribe_live" | "huggingface_asr" | "mobile_native_speech"
			| "local_whisper" | "vosk_local" | "on_device_stt")[];
		recommendedChunkMs: number;
		chunkingPolicy: {
			minChunkMs: number;
			maxChunkMs: number;
			strategy: "time_and_silence" | "time_only";
			silenceMs: number;
			rmsThreshold: number;
			monitorIntervalMs: number;
			overlapMs: number;
			dedupeWindowChars: number;
		};
		polishPolicy: {
			providerLabel: string;
			warnings: string[];
			deterministicEnabled: boolean;
			neuralEnabled: boolean;
			modelName: string | null;
			maxTranscriptChars: number;
		};
		promptPolicy: {
			warnings: string[];
			enabled: boolean;
			version: string;
			appliesTo: ("browser_speech" | "groq_whisper" | "openai_transcribe" | "deepgram_streaming" | "assemblyai_async" | "cloudflare_whisper"
				| "azure_speech" | "google_speech" | "gemini_transcribe_live" | "huggingface_asr" | "mobile_native_speech" | "local_whisper"
				| "vosk_local" | "on_device_stt")[];
			maxChars: number;
			termCount: number;
			promptPreview: string;
		};
		audioRetention: "disabled" | "discard_after_transcription";
		nextSetupStep: string;
	};
};
export type SpeechTranscriptionResponseInput = {
	chunk: {
		source: "visit" | "import" | "document" | "settings_lab";
		status: "transcribed" | "fallback_text" | "needs_provider_key" | "failed";
		providerId: SpeechGatewayProvider;
		providerLabel: string;
		warnings: string[];
		id: string;
		organizationId: string;
		recordingId: string;
		chunkIndex: number;
		patientId: string | null;
		visitId: string | null;
		mimeType: string;
		byteLength: number;
		durationMs: number | null;
		language: string;
		transcript: string;
		confidence: number | null;
		clientRecordedAt: string | null;
		createdAt: string;
		quality?: SpeechTranscriptionQuality | undefined;
	};
	gateway: {
		providerId: SpeechGatewayProvider;
		providerLabel: string;
		keyPool: SpeechKeyPool;
		warnings: string[];
		maxChunkBytes: number;
		requestedProviderId: SpeechGatewayProvider;
		providerSelectionMode: "disabled" | "manual" | "auto" | "fallback";
		serverTranscriptionEnabled: boolean;
		serverTranscriptionCurrentlyAvailable: boolean;
		keyConfigured: boolean;
		configuredProviderIds: ("browser_speech" | "groq_whisper" | "openai_transcribe" | "deepgram_streaming" | "assemblyai_async"
			| "cloudflare_whisper" | "azure_speech" | "google_speech" | "gemini_transcribe_live" | "huggingface_asr" | "mobile_native_speech"
			| "local_whisper" | "vosk_local" | "on_device_stt")[];
		fallbackProviderIds: ("browser_speech" | "groq_whisper" | "openai_transcribe" | "deepgram_streaming" | "assemblyai_async"
			| "cloudflare_whisper" | "azure_speech" | "google_speech" | "gemini_transcribe_live" | "huggingface_asr" | "mobile_native_speech"
			| "local_whisper" | "vosk_local" | "on_device_stt")[];
		recommendedChunkMs: number;
		chunkingPolicy: {
			minChunkMs: number;
			maxChunkMs: number;
			strategy: "time_and_silence" | "time_only";
			silenceMs: number;
			rmsThreshold: number;
			monitorIntervalMs: number;
			overlapMs: number;
			dedupeWindowChars: number;
		};
		polishPolicy: {
			providerLabel: string;
			warnings: string[];
			deterministicEnabled: boolean;
			neuralEnabled: boolean;
			modelName: string | null;
			maxTranscriptChars: number;
		};
		promptPolicy: {
			warnings: string[];
			enabled: boolean;
			version: string;
			appliesTo: ("browser_speech" | "groq_whisper" | "openai_transcribe" | "deepgram_streaming" | "assemblyai_async" | "cloudflare_whisper"
				| "azure_speech" | "google_speech" | "gemini_transcribe_live" | "huggingface_asr" | "mobile_native_speech" | "local_whisper"
				| "vosk_local" | "on_device_stt")[];
			maxChars: number;
			termCount: number;
			promptPreview: string;
		};
		audioRetention: "disabled" | "discard_after_transcription";
		nextSetupStep: string;
	};
};

export const speechRecordingAssemblySchema: z.ZodType<SpeechRecordingAssembly> = z.object({
	recordingId: z.string(),
	chunkCount: z.number().int().nonnegative(),
	receivedChunkIndexes: z.array(z.number().int().nonnegative()),
	missingChunkIndexes: z.array(z.number().int().nonnegative()),
	providerLabels: z.array(z.string()),
	statuses: z.array(speechTranscriptionStatusSchema),
	qualityCounts: z.object({
		clear: z.number().int().nonnegative(),
		review: z.number().int().nonnegative(),
		empty: z.number().int().nonnegative(),
		failed: z.number().int().nonnegative(),
	}).strict(),
	transcript: z.string(),
	warnings: z.array(z.string()),
	firstChunkAt: z.string().nullable(),
	lastChunkAt: z.string().nullable(),
	assembledAt: z.string(),
}).strict();

export type SpeechRecordingAssembly = {
	warnings: string[];
	recordingId: string;
	transcript: string;
	chunkCount: number;
	receivedChunkIndexes: number[];
	missingChunkIndexes: number[];
	providerLabels: string[];
	statuses: ("transcribed" | "fallback_text" | "needs_provider_key" | "failed")[];
	qualityCounts: {
		failed: number;
		review: number;
		clear: number;
		empty: number;
	};
	firstChunkAt: string | null;
	lastChunkAt: string | null;
	assembledAt: string;
};

export const speechRecordingRecoveryStateSchema = z.enum([
	"complete",
	"quality_review",
	"missing_chunks",
	"failed_chunks",
	"transcript_empty",
]);

export type SpeechRecordingRecoveryState = z.infer<
	typeof speechRecordingRecoveryStateSchema
>;

export const speechRecordingRecoveryItemSchema: z.ZodType<SpeechRecordingRecoveryItem> = z.object({
	recordingId: z.string(),
	source: speechTranscriptionSourceSchema,
	patientId: z.string().uuid().nullable(),
	visitId: z.string().uuid().nullable(),
	chunkCount: z.number().int().nonnegative(),
	receivedChunkIndexes: z.array(z.number().int().nonnegative()),
	missingChunkIndexes: z.array(z.number().int().nonnegative()),
	statusCounts: z.object({
		transcribed: z.number().int().nonnegative(),
		fallback_text: z.number().int().nonnegative(),
		needs_provider_key: z.number().int().nonnegative(),
		failed: z.number().int().nonnegative(),
	}).strict(),
	qualityCounts: z.object({
		clear: z.number().int().nonnegative(),
		review: z.number().int().nonnegative(),
		empty: z.number().int().nonnegative(),
		failed: z.number().int().nonnegative(),
	}).strict(),
	providerLabels: z.array(z.string()),
	transcriptPreview: z.string(),
	transcriptCharCount: z.number().int().nonnegative(),
	totalDurationMs: z.number().int().nonnegative().nullable(),
	totalBytes: z.number().int().nonnegative(),
	firstChunkAt: z.string().nullable(),
	lastChunkAt: z.string().nullable(),
	recoveryState: speechRecordingRecoveryStateSchema,
	nextAction: z.string(),
	warnings: z.array(z.string()),
}).strict();

export type SpeechRecordingRecoveryItem = {
	source: "visit" | "import" | "document" | "settings_lab";
	warnings: string[];
	nextAction: string;
	recordingId: string;
	patientId: string | null;
	visitId: string | null;
	chunkCount: number;
	receivedChunkIndexes: number[];
	missingChunkIndexes: number[];
	providerLabels: string[];
	qualityCounts: {
		failed: number;
		review: number;
		clear: number;
		empty: number;
	};
	firstChunkAt: string | null;
	lastChunkAt: string | null;
	statusCounts: {
		transcribed: number;
		fallback_text: number;
		needs_provider_key: number;
		failed: number;
	};
	transcriptPreview: string;
	transcriptCharCount: number;
	totalDurationMs: number | null;
	totalBytes: number;
	recoveryState: "complete" | "quality_review" | "missing_chunks" | "failed_chunks" | "transcript_empty";
};

export const speechRecordingRecoveryListSchema: z.ZodType<SpeechRecordingRecoveryList> = z.object({
	recordings: z.array(speechRecordingRecoveryItemSchema),
	totalRecordings: z.number().int().nonnegative(),
	generatedAt: z.string(),
}).strict();

export type SpeechRecordingRecoveryList = {
	generatedAt: string;
	recordings: {
		source: "visit" | "import" | "document" | "settings_lab";
		warnings: string[];
		nextAction: string;
		recordingId: string;
		patientId: string | null;
		visitId: string | null;
		chunkCount: number;
		receivedChunkIndexes: number[];
		missingChunkIndexes: number[];
		providerLabels: string[];
		qualityCounts: {
			failed: number;
			review: number;
			clear: number;
			empty: number;
		};
		firstChunkAt: string | null;
		lastChunkAt: string | null;
		statusCounts: {
			transcribed: number;
			fallback_text: number;
			needs_provider_key: number;
			failed: number;
		};
		transcriptPreview: string;
		transcriptCharCount: number;
		totalDurationMs: number | null;
		totalBytes: number;
		recoveryState: "complete" | "quality_review" | "missing_chunks" | "failed_chunks" | "transcript_empty";
	}[];
	totalRecordings: number;
};

export const clinicScheduleDefaultsSchema: z.ZodType<ClinicScheduleDefaults> = z
	.object({
		workdayStart: clockTimeSchema,
		workdayEnd: clockTimeSchema,
		workingDays: z.array(weekdayIndexSchema).min(1).max(7),
		appointmentBufferMinutes: z.number().int().min(0).max(180),
	})
	.superRefine((value, context) => {
		if (
			clockTimeToMinutes(value.workdayEnd) <=
			clockTimeToMinutes(value.workdayStart)
		) {
			context.addIssue({
				code: "custom",
				path: ["workdayEnd"],
				message: "Окончание рабочего дня должно быть позже начала",
			});
		}
	});

export type ClinicScheduleDefaults = { workdayStart: string; workdayEnd: string; workingDays: number[]; appointmentBufferMinutes: number; };

export const staffWorkingDaySchema: z.ZodType<StaffWorkingDay> = z
	.object({
		weekday: weekdayIndexSchema,
		enabled: z.boolean(),
		start: clockTimeSchema,
		end: clockTimeSchema,
	})
	.superRefine((value, context) => {
		if (
			value.enabled &&
			clockTimeToMinutes(value.end) <= clockTimeToMinutes(value.start)
		) {
			context.addIssue({
				code: "custom",
				path: ["end"],
				message: "Окончание рабочего дня сотрудника должно быть позже начала",
			});
		}
	});

export type StaffWorkingDay = { enabled: boolean; weekday: number; start: string; end: string; };

export const staffWorkingHoursSchema: z.ZodType<StaffWorkingHours> = z.array(staffWorkingDaySchema).max(7);

export type StaffWorkingHours = { enabled: boolean; weekday: number; start: string; end: string; }[];

export function isValidTimeZone(value: string): boolean {
	try {
		new Intl.DateTimeFormat("ru-RU", { timeZone: value }).format(
			new Date("2026-01-01T00:00:00.000Z"),
		);
		return true;
	} catch (err: unknown) {
		console.warn("[speechProviderSchemas] Invalid timeZone:", value, err);
		return false;
	}
}

export const timeZoneSchema: z.ZodType<TimeZoneId> = z
	.string()
	.trim()
	.min(1)
	.max(80)
	.refine(
		isValidTimeZone,
		"Укажите реальный часовой пояс, например Europe/Samara или Europe/Moscow.",
	);

export type TimeZoneId = string;

export const dateLikeStringErrorMessage =
	"Укажите дату в формате ГГГГ-ММ-ДД или ДД.ММ.ГГГГ.";

export type DocumentDateLikeString = string;

export const documentDateLikeStringSchema: z.ZodType<DocumentDateLikeString> = z
	.string()
	.trim()
	.min(1)
	.max(80)
	.refine(isDateLikeString, dateLikeStringErrorMessage);

export type NullableDocumentDateLikeString = string | null | undefined;

export const nullableDocumentDateLikeStringSchema: z.ZodType<NullableDocumentDateLikeString> = z
	.string()
	.trim()
	.max(80)
	.refine(
		(value) => !value || isDateLikeString(value),
		dateLikeStringErrorMessage,
	)
	.nullable()
	.optional();

export const clinicProfileSchema = z.object({
	organizationId: z.string().uuid(),
	clinicName: z.string(),
	legalName: z.string().nullable(),
	inn: z.string().nullable(),
	kpp: z.string().nullable().optional(),
	ogrn: z.string().nullable().optional(),
	address: z.string().nullable(),
	phone: z.string().nullable(),
	email: z.string().email().nullable().optional(),
	website: z.string().nullable().optional(),
	medicalLicenseNumber: z.string().nullable().optional(),
	medicalLicenseIssuedAt: nullableDocumentDateLikeStringSchema,
	medicalLicenseIssuer: z.string().nullable().optional(),
	bankDetails: z.string().nullable().optional(),
	signatoryName: z.string().nullable().optional(),
	signatoryTitle: z.string().nullable().optional(),
	mode: clinicModeSchema,
	timezone: timeZoneSchema,
	defaultVisitMinutes: z.number().int().positive(),
	scheduleDefaults: clinicScheduleDefaultsSchema,
	networkEnabled: z.boolean(),
	egiszEnabled: z.boolean(),
	egiszAutonomousMode: z.boolean().optional(),
	specializations: z.array(z.string()).optional(),
	workingHours: staffWorkingHoursSchema.nullable().optional(),
	currency: z.string().optional(),
	currencyCode: cisCurrencyCodeSchema.optional(),
	minorUnitDigits: z.union([z.literal(0), z.literal(2)]).optional(),
	displayFractionDigits: z.union([z.literal(0), z.literal(2)]).optional(),
	regulatoryProfile: regulatoryProfileSchema.optional(),
	themeColor: z.string().nullable().optional(),
	logoUrl: z.string().nullable().optional(),
	stampUrl: z.string().nullable().optional(),
	hasAssistants: z.boolean().optional(),
	hasMultipleChairs: z.boolean().optional(),
	hasDentalLab: z.boolean().optional(),
	hasInsuranceCoPay: z.boolean().optional(),
	hasInstallments: z.boolean().optional(),
	updatedAt: z.string(),
}).strict();

export type ClinicProfile = z.infer<typeof clinicProfileSchema>;

export const staffMemberSchema: z.ZodType<StaffMember> = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	fullName: z.string(),
	role: staffRoleSchema,
	specialties: z.array(dentalSpecialtySchema),
	phone: z.string().nullable(),
	email: z.string().email().nullable(),
	active: z.boolean(),
	canSignMedicalRecords: z.boolean(),
	canManageMoney: z.boolean(),
	canManageImports: z.boolean(),
	color: z.string(),
	workingHours: staffWorkingHoursSchema.nullable().optional(),
	createdAt: z.string(),
	updatedAt: z.string(),
}).strict();

export type StaffMember = {
	id: string;
	organizationId: string;
	createdAt: string;
	fullName: string;
	role: "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator" | "registrar" | "doctor"
		| "senior_nurse" | "assistant" | "curator" | "call_center_operator" | "marketer" | "dental_technician";
	specialties: ("therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal")[];
	phone: string | null;
	email: string | null;
	active: boolean;
	canSignMedicalRecords: boolean;
	canManageMoney: boolean;
	canManageImports: boolean;
	color: string;
	updatedAt: string;
	workingHours?: {
		enabled: boolean;
		weekday: number;
		start: string;
		end: string;
	}[] | null | undefined;
};
export type User = StaffMember;

export const chairSchema: z.ZodType<Chair> = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	name: z.string(),
	room: z.string().nullable(),
	color: z.string().nullable().optional(),
	specialization: dentalSpecialtySchema.nullable(),
	active: z.boolean(),
	hasXraySensor: z.boolean(),
	hasMicroscope: z.boolean(),
	hasSurgeryKit: z.boolean(),
	notes: z.string().nullable(),
	defaultDoctorId: z.string().uuid().nullable().optional(),
	workingHours: staffWorkingHoursSchema.nullable().optional(),
}).strict();

export type Chair = {
	id: string;
	organizationId: string;
	active: boolean;
	name: string;
	room: string | null;
	specialization: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal" | null;
	hasXraySensor: boolean;
	hasMicroscope: boolean;
	hasSurgeryKit: boolean;
	notes: string | null;
	color?: string | null | undefined;
	workingHours?: {
		enabled: boolean;
		weekday: number;
		start: string;
		end: string;
	}[] | null | undefined;
	defaultDoctorId?: string | null | undefined;
};

export const workspaceScopeSchema = z.enum([
	"personal",
	"clinic",
	"branch",
	"network",
]);

export type WorkspaceScope = z.infer<typeof workspaceScopeSchema>;

export const workspaceSectionSchema = z.enum([
	"shift",
	"schedule",
	"patients",
	"imaging",
	"visit",
	"documents",
	"finance",
	"communications",
	"settings",
]);

export type WorkspaceSection = z.infer<typeof workspaceSectionSchema>;

export const clinicWorkspaceProfileSchema: z.ZodType<ClinicWorkspaceProfile> = z.object({
	id: z.string(),
	mode: clinicModeSchema,
	title: z.string(),
	description: z.string(),
	scope: workspaceScopeSchema,
	primaryRoles: z.array(staffRoleSchema),
	defaultSection: workspaceSectionSchema,
	visibleSections: z.array(workspaceSectionSchema),
	compactNavigation: z.boolean(),
	requiredCapabilities: z.array(z.string()),
	automations: z.array(z.string()),
	safeguards: z.array(z.string()),
}).strict();

export type ClinicWorkspaceProfile = {
	id: string;
	mode: "solo_doctor" | "one_chair" | "small_clinic" | "network_clinic";
	title: string;
	description: string;
	scope: "personal" | "clinic" | "branch" | "network";
	primaryRoles: ("owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator" | "registrar" | "doctor"
		| "senior_nurse" | "assistant" | "curator" | "call_center_operator" | "marketer" | "dental_technician")[];
	defaultSection: "shift" | "visit" | "schedule" | "patients" | "imaging" | "documents" | "finance" | "communications" | "settings";
	visibleSections: ("shift" | "visit" | "schedule" | "patients" | "imaging" | "documents" | "finance" | "communications" | "settings")[];
	compactNavigation: boolean;
	requiredCapabilities: string[];
	automations: string[];
	safeguards: string[];
};

export const roleAccessPolicySchema: z.ZodType<RoleAccessPolicy> = z.object({
	role: staffRoleSchema,
	title: z.string(),
	scope: workspaceScopeSchema,
	defaultSection: workspaceSectionSchema,
	canRead: z.array(workspaceSectionSchema),
	canWrite: z.array(workspaceSectionSchema),
	restricted: z.array(workspaceSectionSchema),
	requiresApprovalFor: z.array(z.string()),
	auditEvents: z.array(z.string()),
}).strict();

export type RoleAccessPolicy = {
	role: "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator" | "registrar" | "doctor"
		| "senior_nurse" | "assistant" | "curator" | "call_center_operator" | "marketer" | "dental_technician";
	title: string;
	scope: "personal" | "clinic" | "branch" | "network";
	defaultSection: "shift" | "visit" | "schedule" | "patients" | "imaging" | "documents" | "finance" | "communications" | "settings";
	canRead: ("shift" | "visit" | "schedule" | "patients" | "imaging" | "documents" | "finance" | "communications" | "settings")[];
	canWrite: ("shift" | "visit" | "schedule" | "patients" | "imaging" | "documents" | "finance" | "communications" | "settings")[];
	restricted: ("shift" | "visit" | "schedule" | "patients" | "imaging" | "documents" | "finance" | "communications" | "settings")[];
	requiresApprovalFor: string[];
	auditEvents: string[];
};

export const clinicSettingsSchema: z.ZodType<ClinicSettings> = z.object({
	profile: clinicProfileSchema,
	staff: z.array(staffMemberSchema),
	chairs: z.array(chairSchema),
	integrationPresets: z.array(integrationPresetSchema),
	workspaceProfiles: z.array(clinicWorkspaceProfileSchema),
	roleAccessPolicies: z.array(roleAccessPolicySchema),
	modeHints: z.array(z.string()),
	soloDoctorMode: z.boolean().optional(),
}).strict();

export type ClinicSettings = {
	profile: {
		organizationId: string;
		phone: string | null;
		updatedAt: string;
		mode: "solo_doctor" | "one_chair" | "small_clinic" | "network_clinic";
		clinicName: string;
		legalName: string | null;
		inn: string | null;
		address: string | null;
		timezone: string;
		defaultVisitMinutes: number;
		scheduleDefaults: {
			workdayStart: string;
			workdayEnd: string;
			workingDays: number[];
			appointmentBufferMinutes: number;
		};
		networkEnabled: boolean;
		egiszEnabled: boolean;
		email?: string | null | undefined;
		workingHours?: {
			enabled: boolean;
			weekday: number;
			start: string;
			end: string;
		}[] | null | undefined;
		kpp?: string | null | undefined;
		ogrn?: string | null | undefined;
		website?: string | null | undefined;
		medicalLicenseNumber?: string | null | undefined;
		medicalLicenseIssuedAt?: string | null | undefined;
		medicalLicenseIssuer?: string | null | undefined;
		bankDetails?: string | null | undefined;
		signatoryName?: string | null | undefined;
		signatoryTitle?: string | null | undefined;
		egiszAutonomousMode?: boolean | undefined;
		specializations?: string[] | undefined;
		currency?: string | undefined;
		currencyCode?: "RUB" | "KZT" | "BYN" | "UZS" | "AMD" | "KGS" | undefined;
		minorUnitDigits?: 0 | 2 | undefined;
		displayFractionDigits?: 0 | 2 | undefined;
		regulatoryProfile?: "custom" | "rf_323fz" | "kz_mz" | "by_mz" | "uz_mz" | "am_mz" | undefined;
		themeColor?: string | null | undefined;
		logoUrl?: string | null | undefined;
		stampUrl?: string | null | undefined;
		hasAssistants?: boolean | undefined;
		hasMultipleChairs?: boolean | undefined;
		hasDentalLab?: boolean | undefined;
		hasInsuranceCoPay?: boolean | undefined;
		hasInstallments?: boolean | undefined;
	};
	staff: {
		id: string;
		organizationId: string;
		createdAt: string;
		fullName: string;
		role: "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator" | "registrar" | "doctor"
			| "senior_nurse" | "assistant" | "curator" | "call_center_operator" | "marketer" | "dental_technician";
		specialties: ("therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal")[];
		phone: string | null;
		email: string | null;
		active: boolean;
		canSignMedicalRecords: boolean;
		canManageMoney: boolean;
		canManageImports: boolean;
		color: string;
		updatedAt: string;
		workingHours?: {
			enabled: boolean;
			weekday: number;
			start: string;
			end: string;
		}[] | null | undefined;
	}[];
	chairs: {
		id: string;
		organizationId: string;
		active: boolean;
		name: string;
		room: string | null;
		specialization: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal" | null;
		hasXraySensor: boolean;
		hasMicroscope: boolean;
		hasSurgeryKit: boolean;
		notes: string | null;
		color?: string | null | undefined;
		workingHours?: {
			enabled: boolean;
			weekday: number;
			start: string;
			end: string;
		}[] | null | undefined;
		defaultDoctorId?: string | null | undefined;
	}[];
	integrationPresets: IntegrationPreset[];
	workspaceProfiles: {
		id: string;
		mode: "solo_doctor" | "one_chair" | "small_clinic" | "network_clinic";
		title: string;
		description: string;
		scope: "personal" | "clinic" | "branch" | "network";
		primaryRoles: ("owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator" | "registrar" | "doctor"
			| "senior_nurse" | "assistant" | "curator" | "call_center_operator" | "marketer" | "dental_technician")[];
		defaultSection: "shift" | "visit" | "schedule" | "patients" | "imaging" | "documents" | "finance" | "communications" | "settings";
		visibleSections: ("shift" | "visit" | "schedule" | "patients" | "imaging" | "documents" | "finance" | "communications" | "settings")[];
		compactNavigation: boolean;
		requiredCapabilities: string[];
		automations: string[];
		safeguards: string[];
	}[];
	roleAccessPolicies: {
		role: "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator" | "registrar" | "doctor"
			| "senior_nurse" | "assistant" | "curator" | "call_center_operator" | "marketer" | "dental_technician";
		title: string;
		scope: "personal" | "clinic" | "branch" | "network";
		defaultSection: "shift" | "visit" | "schedule" | "patients" | "imaging" | "documents" | "finance" | "communications" | "settings";
		canRead: ("shift" | "visit" | "schedule" | "patients" | "imaging" | "documents" | "finance" | "communications" | "settings")[];
		canWrite: ("shift" | "visit" | "schedule" | "patients" | "imaging" | "documents" | "finance" | "communications" | "settings")[];
		restricted: ("shift" | "visit" | "schedule" | "patients" | "imaging" | "documents" | "finance" | "communications" | "settings")[];
		requiresApprovalFor: string[];
		auditEvents: string[];
	}[];
	modeHints: string[];
	soloDoctorMode?: boolean | undefined;
};
