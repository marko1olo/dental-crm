/**
 * @file apps/cloud-relay/src/services/manifestSigner.ts
 * @description Signed ModelManifestV2 builder, Ed25519 signer, ETag generator,
 * and anti-rollback sequence manager for W04 CDN distribution (MINE-08 / MINE-24).
 */

import { createHash, type KeyObject } from "node:crypto";
import { z } from "zod";
import {
	ModelCapabilitiesMapSchema,
	ModelManifestLlmRouteSchema,
	ModelManifestSlotEntrySchema,
	ModelManifestV2Schema,
	ModelProviderDefaultsSchema,
	SttPackageManifestEntrySchema,
	ThirdPartySttModelsSchema,
	type ModelCapabilitiesMap,
	type ModelProviderDefaults,
	type ThirdPartySttModels,
} from "@dental/shared/ai";
import {
	generateEd25519KeyPair,
	parseEd25519PrivateKey,
	parseEd25519PublicKey,
	signBytesEd25519,
	verifyBytesEd25519,
} from "../ed25519Auth.js";
import { canonicalizeRelayRfCloudProvider } from "./rfPolicyRouter.js";

export interface RelaySttPackageDescriptor {
	readonly id: string;
	readonly engine:
		| "silero_vad_v5"
		| "gigaam_v3_ctc_int8"
		| "gigaam_v4_zapformer_int8"
		| "moonshine_v2_int8"
		| "sensevoice_small_int8"
		| "parakeet_tdt_v3_int8"
		| "canary_1b_v2_int8"
		| "whisper_large_v3_turbo_int8";
	readonly displayNameRu: string;
	readonly languages: readonly string[];
	readonly cdnUrl: string;
	readonly fallbackUrls?: readonly string[] | undefined;
	readonly huggingFaceRepo?: string | undefined;
	readonly sha256: string;
	readonly sizeBytes: number;
	readonly estimatedRamMb: number;
	readonly minSystemRamGb: number;
	readonly license: "Apache-2.0" | "MIT" | "BSD-3-Clause";
	readonly archiveFormat: "onnx" | "tar_gz" | "zip";
	readonly entryFileName: string;
	readonly hotwordsSupported: boolean;
	readonly recommendedForLowSpec4Gb: boolean;
}

export interface RelayLlmRouteDescriptor {
	readonly role:
		| "smart"
		| "lite"
		| "vision"
		| "photo_triage"
		| "rf_smart"
		| "rf_lite"
		| "rf_vision"
		| "stt_live";
	readonly provider: string;
	readonly models: readonly string[];
	readonly rfCompliant: boolean;
	readonly maxOutputTokens: number;
	readonly enabled: boolean;
}

export interface RelayManifestSlotDescriptor {
	readonly models: readonly string[];
	readonly provider: string;
	readonly maxOutputTokens?: number | undefined;
	readonly deprecatedModels?: readonly string[] | undefined;
}

export interface RelayModelManifestV2 {
	readonly manifestVersion: 2;
	readonly manifestSeq: number;
	readonly issuedAtIso: string;
	readonly serverNowIso: string;
	readonly validUntilIso: string;
	readonly expiresAtIso: string;
	readonly sealedRelayBaseUrl: string;
	readonly rfRelayBaseUrl: string;
	readonly endpoints: readonly {
		readonly id: string;
		readonly baseUrl: string;
		readonly rfCompliant: boolean;
		readonly requiresSealedRelay: boolean;
		readonly region: "rf" | "global" | "local";
	}[];
	readonly llmRoutes: readonly RelayLlmRouteDescriptor[];
	readonly sttPackages: readonly RelaySttPackageDescriptor[];
	readonly thirdPartyStt?: ThirdPartySttModels | undefined;
	readonly providerDefaults?: ModelProviderDefaults | undefined;
	readonly modelCapabilities?: ModelCapabilitiesMap | undefined;
	readonly slots: {
		readonly chairside_fast: RelayManifestSlotDescriptor;
		readonly clinical_reasoning: RelayManifestSlotDescriptor;
		readonly clinical_vision: RelayManifestSlotDescriptor;
		readonly flagship_vision_critic: RelayManifestSlotDescriptor;
		readonly photo_triage_vision: RelayManifestSlotDescriptor;
		readonly rf_chairside_fast: RelayManifestSlotDescriptor;
		readonly rf_clinical_vision: RelayManifestSlotDescriptor;
		readonly stt_cloud_live: RelayManifestSlotDescriptor;
		readonly stt_local_on_device?: RelayManifestSlotDescriptor | undefined;
		readonly tts_cloud?: RelayManifestSlotDescriptor | undefined;
		readonly stt_live_translate?: RelayManifestSlotDescriptor | undefined;
	};
	readonly ed25519SignatureBase64: string;
}

export interface SignedManifestHttpSnapshot {
	readonly manifest: RelayModelManifestV2;
	readonly jsonBody: string;
	readonly etag: string;
	readonly cacheControl: string;
	readonly serverNowIso: string;
}

export const relayManifestCatalogPatchSchema = z
	.object({
		sttPackages: z.array(SttPackageManifestEntrySchema).max(16).optional(),
		llmRoutes: z.array(ModelManifestLlmRouteSchema).max(16).optional(),
		thirdPartyStt: ThirdPartySttModelsSchema.nullable().optional(),
		providerDefaults: ModelProviderDefaultsSchema.nullable().optional(),
		modelCapabilities: ModelCapabilitiesMapSchema.nullable().optional(),
		ttsCloudSlot: ModelManifestSlotEntrySchema.nullable().optional(),
		sttLiveTranslateSlot: ModelManifestSlotEntrySchema.nullable().optional(),
		manifestSeq: z.number().int().min(1).optional(),
	})
	.strict();

export type RelayManifestCatalogPatch = z.infer<typeof relayManifestCatalogPatchSchema>;

export const failoverModelAliasesSchema = z.record(
	z.string().trim().min(1).max(160),
	z
		.string()
		.trim()
		.min(1)
		.max(160)
		.refine((val) => !val.includes("..") && !val.includes("\\"), {
			message: "Model alias target must not contain path traversal characters",
		}),
);

export type FailoverModelAliases = z.infer<typeof failoverModelAliasesSchema>;

export interface ManifestSignerConfig {
	readonly privateKeyPem?: string | undefined;
	readonly publicKeyPem?: string | undefined;
	readonly requirePersistentKey?: boolean | undefined;
	readonly excludePendingSttPackages?: boolean | undefined;
	readonly initialManifestSeq?: number | undefined;
	readonly validDurationMs?: number | undefined;
	readonly sealedRelayBaseUrl?: string | undefined;
	readonly rfRelayBaseUrl?: string | undefined;
	readonly nowFn?: (() => number) | undefined;
	readonly sttPackages?: readonly RelaySttPackageDescriptor[] | undefined;
	readonly llmRoutes?: readonly RelayLlmRouteDescriptor[] | undefined;
	readonly thirdPartyStt?: ThirdPartySttModels | null | undefined;
	readonly providerDefaults?: ModelProviderDefaults | null | undefined;
	readonly modelCapabilities?: ModelCapabilitiesMap | null | undefined;
	readonly ttsCloudSlot?: RelayManifestSlotDescriptor | null | undefined;
	readonly sttLiveTranslateSlot?: RelayManifestSlotDescriptor | null | undefined;
	readonly failoverModelAliases?: Readonly<Record<string, string>> | undefined;
}

export const PENDING_RELEASE_SHA256 = "0".repeat(64);
export const DEFAULT_SEALED_RELAY_BASE_URL = "https://relay.dentecrm.ru/ai-gateway/v1";
export const DEFAULT_RF_RELAY_BASE_URL = "https://relay.dentecrm.ru/rf-gateway/v1";

export function isPendingReleaseSha256(sha256: string): boolean {
	return /^0{64}$/.test(sha256.trim());
}

export const DEFAULT_RELAY_STT_PACKAGES: readonly RelaySttPackageDescriptor[] = Object.freeze([
	{
		id: "silero-vad-v5",
		engine: "silero_vad_v5",
		displayNameRu: "Фильтр шума кабинета (детектор речи)",
		languages: ["ru", "en", "kk", "uz", "de", "es"],
		cdnUrl: "https://updates.dentecrm.ru/models/stt/silero-vad-v5/silero_vad_v5.onnx",
		fallbackUrls: [
			"https://huggingface.co/snakers4/silero-vad/resolve/master/src/silero_vad/data/silero_vad.onnx",
		],
		huggingFaceRepo: "snakers4/silero-vad",
		sha256: PENDING_RELEASE_SHA256,
		sizeBytes: 2_320_000,
		estimatedRamMb: 28,
		minSystemRamGb: 4,
		license: "MIT",
		archiveFormat: "onnx",
		entryFileName: "silero_vad_v5.onnx",
		hotwordsSupported: false,
		recommendedForLowSpec4Gb: true,
	},
	{
		id: "gigaam-v3-e2e-ctc-int8",
		engine: "gigaam_v3_ctc_int8",
		displayNameRu: "Русский и СНГ — Точный (рекомендуется)",
		languages: ["ru", "kk", "be"],
		cdnUrl: "https://updates.dentecrm.ru/models/stt/gigaam-v3-e2e-ctc-int8/gigaam_v3_e2e_ctc_int8.onnx",
		fallbackUrls: [
			"https://huggingface.co/ai-sage/GigaAM-v3/resolve/main/gigaam_v3_e2e_ctc_int8.onnx",
		],
		huggingFaceRepo: "ai-sage/GigaAM-v3",
		sha256: PENDING_RELEASE_SHA256,
		sizeBytes: 241_172_480,
		estimatedRamMb: 235,
		minSystemRamGb: 4,
		license: "MIT",
		archiveFormat: "onnx",
		entryFileName: "gigaam_v3_e2e_ctc_int8.onnx",
		hotwordsSupported: true,
		recommendedForLowSpec4Gb: true,
	},
	{
		id: "gigaam-v4-zapformer-int8",
		engine: "gigaam_v4_zapformer_int8",
		displayNameRu: "Русский и СНГ — Потоковый",
		languages: ["ru", "kk", "uz", "en"],
		cdnUrl: "https://updates.dentecrm.ru/models/stt/gigaam-v4-zapformer-int8/gigaam_v4_zapformer_int8.onnx",
		fallbackUrls: [
			"https://huggingface.co/ai-sage/GigaAM-v4-Zapformer/resolve/main/gigaam_v4_zapformer_int8.onnx",
		],
		huggingFaceRepo: "ai-sage/GigaAM-v4-Zapformer",
		sha256: PENDING_RELEASE_SHA256,
		sizeBytes: 249_561_088,
		estimatedRamMb: 245,
		minSystemRamGb: 4,
		license: "MIT",
		archiveFormat: "onnx",
		entryFileName: "gigaam_v4_zapformer_int8.onnx",
		hotwordsSupported: true,
		recommendedForLowSpec4Gb: true,
	},
	{
		id: "moonshine-v2-intl-int8",
		engine: "moonshine_v2_int8",
		displayNameRu: "Международный — Быстрый",
		languages: ["en", "ru", "de", "es", "fr", "tr"],
		cdnUrl: "https://updates.dentecrm.ru/models/stt/moonshine-v2-intl-int8/moonshine_v2_intl_int8.onnx",
		fallbackUrls: [
			"https://huggingface.co/UsefulSensors/moonshine-v2-onnx/resolve/main/moonshine_v2_intl_int8.onnx",
		],
		huggingFaceRepo: "UsefulSensors/moonshine-v2-onnx",
		sha256: PENDING_RELEASE_SHA256,
		sizeBytes: 220_200_960,
		estimatedRamMb: 215,
		minSystemRamGb: 4,
		license: "MIT",
		archiveFormat: "onnx",
		entryFileName: "moonshine_v2_intl_int8.onnx",
		hotwordsSupported: false,
		recommendedForLowSpec4Gb: true,
	},
	{
		id: "sensevoice-small-int8",
		engine: "sensevoice_small_int8",
		displayNameRu: "Международный — Компактный",
		languages: ["en", "ru", "zh", "ja", "ko"],
		cdnUrl: "https://updates.dentecrm.ru/models/stt/sensevoice-small-int8/sensevoice_small_int8.onnx",
		fallbackUrls: [
			"https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8/resolve/main/model.int8.onnx",
		],
		huggingFaceRepo: "csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8",
		sha256: PENDING_RELEASE_SHA256,
		sizeBytes: 214_958_080,
		estimatedRamMb: 210,
		minSystemRamGb: 4,
		license: "Apache-2.0",
		archiveFormat: "onnx",
		entryFileName: "sensevoice_small_int8.onnx",
		hotwordsSupported: false,
		recommendedForLowSpec4Gb: true,
	},
	{
		id: "nvidia-parakeet-tdt-v3-int8",
		engine: "parakeet_tdt_v3_int8",
		displayNameRu: "Максимальная точность — Европа и СНГ (от 8 ГБ памяти)",
		languages: ["en", "ru", "de", "fr", "es", "it", "pl", "uk"],
		cdnUrl: "https://updates.dentecrm.ru/models/stt/nvidia-parakeet-tdt-v3-int8/parakeet_tdt_v3_int8.onnx",
		fallbackUrls: [
			"https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/main/encoder-model.int8.onnx",
		],
		huggingFaceRepo: "istupakov/parakeet-tdt-0.6b-v3-onnx",
		sha256: PENDING_RELEASE_SHA256,
		sizeBytes: 566_231_040,
		estimatedRamMb: 480,
		minSystemRamGb: 8,
		license: "Apache-2.0",
		archiveFormat: "onnx",
		entryFileName: "parakeet_tdt_v3_int8.onnx",
		hotwordsSupported: true,
		recommendedForLowSpec4Gb: false,
	},
	{
		id: "nvidia-canary-1b-v2-int8",
		engine: "canary_1b_v2_int8",
		displayNameRu: "Максимальная точность — Мультиязык и пунктуация (от 8 ГБ памяти)",
		languages: ["en", "ru", "de", "fr", "es", "it", "pt", "pl"],
		cdnUrl: "https://updates.dentecrm.ru/models/stt/nvidia-canary-1b-v2-int8/canary_1b_v2_int8.onnx",
		fallbackUrls: [
			"https://huggingface.co/nvidia/canary-1b-v2/resolve/main/canary-1b-v2.int8.onnx",
		],
		huggingFaceRepo: "nvidia/canary-1b-v2",
		sha256: PENDING_RELEASE_SHA256,
		sizeBytes: 618_659_840,
		estimatedRamMb: 520,
		minSystemRamGb: 8,
		license: "Apache-2.0",
		archiveFormat: "onnx",
		entryFileName: "canary_1b_v2_int8.onnx",
		hotwordsSupported: true,
		recommendedForLowSpec4Gb: false,
	},
	{
		id: "whisper-large-v3-turbo-int8",
		engine: "whisper_large_v3_turbo_int8",
		displayNameRu: "Максимальная точность — Мультиязык (от 8 ГБ памяти)",
		languages: ["en", "ru", "de", "es", "fr", "tr", "kk", "uz", "ar", "zh"],
		cdnUrl: "https://updates.dentecrm.ru/models/stt/whisper-large-v3-turbo-int8/whisper_large_v3_turbo_int8.onnx",
		fallbackUrls: [
			"https://huggingface.co/csukuangfj/sherpa-onnx-whisper-turbo-int8/resolve/main/turbo-encoder.int8.onnx",
		],
		huggingFaceRepo: "csukuangfj/sherpa-onnx-whisper-turbo-int8",
		sha256: PENDING_RELEASE_SHA256,
		sizeBytes: 671_088_640,
		estimatedRamMb: 580,
		minSystemRamGb: 8,
		license: "MIT",
		archiveFormat: "onnx",
		entryFileName: "whisper_large_v3_turbo_int8.onnx",
		hotwordsSupported: false,
		recommendedForLowSpec4Gb: false,
	},
]);

export const DEFAULT_RELAY_LLM_ROUTES: readonly RelayLlmRouteDescriptor[] = Object.freeze([
	{
		role: "smart",
		provider: "agentrouter",
		models: [
			"deepseek-v4.1-flash",
			"deepseek/deepseek-v4.1-flash-1214",
			"openai/gpt-oss-120b",
			"qwen/qwen3.8-27b",
			"gemini-3.6-flash",
			"gemini-3.8-flash",
			"gemini-4-hydrogen",
			"gemini-3.5-flash-lite",
			"gemini-3.1-flash-lite",
		],
		rfCompliant: false,
		maxOutputTokens: 8192,
		enabled: true,
	},
	{
		role: "lite",
		provider: "agentrouter",
		models: [
			"deepseek-v4.1-flash",
			"deepseek/deepseek-v4.1-flash-1214",
			"openai/gpt-oss-120b",
			"qwen/qwen3.8-27b",
			"vertex_ai/gemini-3.5-flash-lite",
			"gemini-3.5-flash-lite",
			"gemini-3.1-flash-lite",
		],
		rfCompliant: false,
		maxOutputTokens: 4096,
		enabled: true,
	},
	{
		role: "vision",
		provider: "gemini",
		models: [
			"gemini-3.6-flash",
			"gemini-3.8-flash",
			"gemini-2.5-pro",
			"gemini-2.5-flash",
			"gemini-3.5-flash-lite",
		],
		rfCompliant: false,
		maxOutputTokens: 4096,
		enabled: true,
	},
	{
		role: "photo_triage",
		provider: "gemini",
		models: ["gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"],
		rfCompliant: false,
		maxOutputTokens: 1024,
		enabled: true,
	},
	{
		role: "rf_smart",
		provider: "yandexgpt",
		models: ["yandexgpt", "GigaChat-2-Max"],
		rfCompliant: true,
		maxOutputTokens: 8192,
		enabled: true,
	},
	{
		role: "rf_lite",
		provider: "yandexgpt",
		models: ["yandexgpt-lite", "GigaChat-2"],
		rfCompliant: true,
		maxOutputTokens: 4096,
		enabled: true,
	},
	{
		role: "rf_vision",
		provider: "gigachat",
		models: ["GigaChat-2-Max", "yandexgpt"],
		rfCompliant: true,
		maxOutputTokens: 4096,
		enabled: true,
	},
	{
		role: "stt_live",
		provider: "gemini",
		models: [
			"gemini-transcribe-live-1",
			"gemini-3.5-transcribe-live",
			"gemini-transcribe-1",
			"gemini-3.5-transcribe",
			"gemini-3.8-flash",
			"gemini-2.5-flash",
		],
		rfCompliant: false,
		maxOutputTokens: 2048,
		enabled: true,
	},
]);

export const DEFAULT_RELAY_THIRD_PARTY_STT: ThirdPartySttModels = Object.freeze({
	groq_whisper: "whisper-large-v3-turbo",
	openai_transcribe: "gpt-4o-mini-transcribe",
	deepgram_streaming: "nova-3",
	cloudflare_whisper: "@cf/openai/whisper",
});

export const DEFAULT_RELAY_PROVIDER_DEFAULTS: ModelProviderDefaults = Object.freeze({
	agentrouter: "gemini-3.6-flash",
	gemini: "gemini-3.6-flash",
	deepseek: "deepseek-v4.1-flash",
	groq: "openai/gpt-oss-120b",
	openai: "gpt-6.2-sol",
	anthropic: "claude-5.6-sonnet",
	openrouter: "qwen/qwen3.5-flash",
	yandexgpt: "yandexgpt-lite",
	gigachat: "GigaChat-2",
	ollama: "llama3.1:8b",
});

export const DEFAULT_RELAY_TTS_CLOUD_SLOT: RelayManifestSlotDescriptor = Object.freeze({
	models: [
		"gemini-3.8-flash-tts",
		"gemini-3.8-flash-lite-tts",
		"gemini-3.1-flash-tts-preview",
		"gemini-2.5-flash-preview-tts",
	],
	provider: "gemini",
	maxOutputTokens: 4096,
});

export const DEFAULT_RELAY_STT_LIVE_TRANSLATE_SLOT: RelayManifestSlotDescriptor = Object.freeze({
	models: ["gemini-3.5-live-translate-preview"],
	provider: "gemini",
	maxOutputTokens: 2048,
});

const FOREIGN_CLOUD_MODEL_RE =
	/(?:^|[/._:-])(?:vertex_ai|openai|anthropic|openrouter|deepseek|gemini|claude|grok|groq|deepgram|cloudflare|elevenlabs|assemblyai|cohere|perplexity|bedrock|azure_openai|gpt)(?:\d|[/._:-]|$)|^gpt/i;

function isRfCompliantSlotRoute(route: RelayLlmRouteDescriptor): boolean {
	if (!route.enabled || !route.rfCompliant) return false;
	return canonicalizeRelayRfCloudProvider(route.provider) !== null;
}

function isRfSafeModelCandidate(modelId: string): boolean {
	const trimmed = modelId.trim();
	if (!trimmed) return false;
	return !FOREIGN_CLOUD_MODEL_RE.test(trimmed);
}

function requireDefaultRelayRoute(
	role: RelayLlmRouteDescriptor["role"],
): RelayLlmRouteDescriptor {
	const found = DEFAULT_RELAY_LLM_ROUTES.find((route) => route.role === role);
	if (!found) {
		throw new Error(`Missing default relay LLM route for role "${role}"`);
	}
	return found;
}

function clampSlotMaxOutputTokens(raw: number): number {
	if (!Number.isFinite(raw)) return 4096;
	return Math.min(65536, Math.max(128, Math.trunc(raw)));
}

function dedupeModels(models: readonly string[], limit: number): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const model of models) {
		const trimmed = model.trim();
		if (!trimmed || seen.has(trimmed)) continue;
		seen.add(trimmed);
		out.push(trimmed);
		if (out.length >= limit) break;
	}
	return out;
}

interface RelaySlotResolutionSpec {
	readonly primaryRoles: readonly RelayLlmRouteDescriptor["role"][];
	readonly fallbackRoles: readonly RelayLlmRouteDescriptor["role"][];
	readonly defaultModels: readonly string[];
	readonly defaultProvider: string;
	readonly defaultMaxOutputTokens: number;
	readonly requireRfCompliant: boolean;
	readonly appendExtraPrimaryModels: boolean;
}

const DEFAULT_RELAY_SLOT_SPECS = Object.freeze({
	chairside_fast: {
		primaryRoles: ["lite"],
		fallbackRoles: ["smart"],
		defaultModels: requireDefaultRelayRoute("lite").models,
		defaultProvider: requireDefaultRelayRoute("lite").provider,
		defaultMaxOutputTokens: 4096,
		requireRfCompliant: false,
		appendExtraPrimaryModels: true,
	},
	clinical_reasoning: {
		primaryRoles: ["smart"],
		fallbackRoles: ["lite"],
		defaultModels: requireDefaultRelayRoute("smart").models,
		defaultProvider: requireDefaultRelayRoute("smart").provider,
		defaultMaxOutputTokens: 8192,
		requireRfCompliant: false,
		appendExtraPrimaryModels: true,
	},
	clinical_vision: {
		primaryRoles: ["vision"],
		fallbackRoles: ["photo_triage"],
		defaultModels: requireDefaultRelayRoute("vision").models,
		defaultProvider: requireDefaultRelayRoute("vision").provider,
		defaultMaxOutputTokens: 4096,
		requireRfCompliant: false,
		appendExtraPrimaryModels: true,
	},
	flagship_vision_critic: {
		primaryRoles: ["vision"],
		fallbackRoles: [],
		defaultModels: ["gemini-3.6-flash", "gemini-2.5-pro", "gemini-2.5-flash"],
		defaultProvider: "gemini",
		defaultMaxOutputTokens: 4096,
		requireRfCompliant: false,
		appendExtraPrimaryModels: false,
	},
	photo_triage_vision: {
		primaryRoles: ["photo_triage"],
		fallbackRoles: ["vision"],
		defaultModels: requireDefaultRelayRoute("photo_triage").models,
		defaultProvider: requireDefaultRelayRoute("photo_triage").provider,
		defaultMaxOutputTokens: 1024,
		requireRfCompliant: false,
		appendExtraPrimaryModels: true,
	},
	rf_chairside_fast: {
		primaryRoles: ["rf_lite"],
		fallbackRoles: ["rf_smart", "rf_vision"],
		defaultModels: requireDefaultRelayRoute("rf_lite").models,
		defaultProvider: requireDefaultRelayRoute("rf_lite").provider,
		defaultMaxOutputTokens: 4096,
		requireRfCompliant: true,
		appendExtraPrimaryModels: true,
	},
	rf_clinical_vision: {
		primaryRoles: ["rf_vision"],
		fallbackRoles: ["rf_smart", "rf_lite"],
		defaultModels: requireDefaultRelayRoute("rf_vision").models,
		defaultProvider: requireDefaultRelayRoute("rf_vision").provider,
		defaultMaxOutputTokens: 4096,
		requireRfCompliant: true,
		appendExtraPrimaryModels: true,
	},
	stt_cloud_live: {
		primaryRoles: ["stt_live"],
		fallbackRoles: [],
		defaultModels: requireDefaultRelayRoute("stt_live").models,
		defaultProvider: requireDefaultRelayRoute("stt_live").provider,
		defaultMaxOutputTokens: 2048,
		requireRfCompliant: false,
		appendExtraPrimaryModels: true,
	},
} as const satisfies Record<string, RelaySlotResolutionSpec>);

export function validateRelayManifestPayload(
	rawManifest: unknown,
): ReturnType<typeof ModelManifestV2Schema.safeParse> {
	return ModelManifestV2Schema.safeParse(rawManifest);
}

export function canonicalizeUnsignedManifest(
	manifest: Omit<RelayModelManifestV2, "ed25519SignatureBase64"> & {
		readonly ed25519SignatureBase64?: string | undefined;
	},
): string {
	const { ed25519SignatureBase64: _sig, ...unsigned } = manifest;
	return JSON.stringify(unsigned);
}

export function verifySignedManifestPayload(
	manifest: RelayModelManifestV2,
	publicKeyPem: string | KeyObject,
): boolean {
	if (!manifest.ed25519SignatureBase64) return false;
	if (!ModelManifestV2Schema.safeParse(manifest).success) return false;
	const payload = Buffer.from(canonicalizeUnsignedManifest(manifest), "utf8");
	const sig = Buffer.from(manifest.ed25519SignatureBase64, "base64");
	return verifyBytesEd25519(payload, sig, publicKeyPem);
}

export class ManifestSignerService {
	private readonly privateKey: KeyObject;
	private readonly publicKeyPem: string;
	private readonly excludePendingSttPackages: boolean;
	private readonly validDurationMs: number;
	private readonly sealedRelayBaseUrl: string;
	private readonly rfRelayBaseUrl: string;
	private readonly nowFn: () => number;
	private manifestSeq: number;
	private sttPackages: readonly RelaySttPackageDescriptor[];
	private llmRoutes: readonly RelayLlmRouteDescriptor[];
	private thirdPartyStt: ThirdPartySttModels | undefined;
	private providerDefaults: ModelProviderDefaults | undefined;
	private modelCapabilities: ModelCapabilitiesMap | undefined;
	private ttsCloudSlot: RelayManifestSlotDescriptor | undefined;
	private sttLiveTranslateSlot: RelayManifestSlotDescriptor | undefined;
	private readonly evictedModelIds = new Set<string>();
	private readonly failoverModelAliases = new Map<string, string>();
	private cachedSnapshot: {
		readonly seq: number;
		readonly issuedBucketSec: number;
		readonly snapshot: SignedManifestHttpSnapshot;
	} | null = null;

	constructor(config: ManifestSignerConfig = {}) {
		const requirePersistentKey =
			config.requirePersistentKey ??
			(process.env.NODE_ENV?.trim().toLowerCase() === "production" ||
				process.env.RELAY_REQUIRE_PERSISTENT_MANIFEST_KEY?.trim().toLowerCase() === "true");
		const envPrivateKey = process.env.RELAY_MANIFEST_ED25519_PRIVATE_KEY?.trim();
		const privPem = config.privateKeyPem?.trim() || envPrivateKey;
		if (privPem) {
			this.privateKey = parseEd25519PrivateKey(privPem);
			this.publicKeyPem =
				config.publicKeyPem?.trim() ||
				process.env.RELAY_MANIFEST_ED25519_PUBLIC_KEY?.trim() ||
				"";
		} else {
			if (requirePersistentKey) {
				throw new Error(
					"RELAY_MANIFEST_ED25519_PRIVATE_KEY is required in production (refusing to generate ephemeral manifest signing key)",
				);
			}
			const ephemeral = generateEd25519KeyPair();
			this.privateKey = parseEd25519PrivateKey(ephemeral.privateKeyPem);
			this.publicKeyPem = ephemeral.publicKeyPem;
		}
		this.excludePendingSttPackages =
			config.excludePendingSttPackages ?? requirePersistentKey;
		this.manifestSeq = Math.max(1, Math.trunc(config.initialManifestSeq ?? 2));
		this.validDurationMs = Math.max(60_000, config.validDurationMs ?? 24 * 60 * 60_000);
		this.sealedRelayBaseUrl =
			config.sealedRelayBaseUrl?.trim() ||
			process.env.SEALED_RELAY_BASE_URL?.trim() ||
			DEFAULT_SEALED_RELAY_BASE_URL;
		this.rfRelayBaseUrl =
			config.rfRelayBaseUrl?.trim() ||
			process.env.RF_RELAY_BASE_URL?.trim() ||
			DEFAULT_RF_RELAY_BASE_URL;
		this.nowFn = config.nowFn ?? Date.now;
		this.sttPackages = config.sttPackages ?? DEFAULT_RELAY_STT_PACKAGES;
		this.llmRoutes = config.llmRoutes ?? DEFAULT_RELAY_LLM_ROUTES;
		this.thirdPartyStt =
			config.thirdPartyStt === null
				? undefined
				: config.thirdPartyStt !== undefined
					? ThirdPartySttModelsSchema.parse(config.thirdPartyStt)
					: DEFAULT_RELAY_THIRD_PARTY_STT;
		this.providerDefaults =
			config.providerDefaults === null
				? undefined
				: config.providerDefaults !== undefined
					? ModelProviderDefaultsSchema.parse(config.providerDefaults)
					: DEFAULT_RELAY_PROVIDER_DEFAULTS;
		this.modelCapabilities =
			config.modelCapabilities === null || config.modelCapabilities === undefined
				? undefined
				: ModelCapabilitiesMapSchema.parse(config.modelCapabilities);
		this.ttsCloudSlot =
			config.ttsCloudSlot === null
				? undefined
				: config.ttsCloudSlot !== undefined
					? ModelManifestSlotEntrySchema.parse(config.ttsCloudSlot)
					: DEFAULT_RELAY_TTS_CLOUD_SLOT;
		this.sttLiveTranslateSlot =
			config.sttLiveTranslateSlot === null
				? undefined
				: config.sttLiveTranslateSlot !== undefined
					? ModelManifestSlotEntrySchema.parse(config.sttLiveTranslateSlot)
					: DEFAULT_RELAY_STT_LIVE_TRANSLATE_SLOT;
		if (config.failoverModelAliases !== undefined) {
			const parsedAliases = failoverModelAliasesSchema.parse(config.failoverModelAliases);
			for (const [src, dst] of Object.entries(parsedAliases)) {
				this.failoverModelAliases.set(src.toLowerCase(), dst);
			}
		}
		const activeAtInit = this.getAllowedModelIds();
		if (config.llmRoutes !== undefined) {
			for (const route of DEFAULT_RELAY_LLM_ROUTES) {
				if (!route.enabled) continue;
				for (const model of route.models) {
					if (!activeAtInit.has(model)) {
						this.evictedModelIds.add(model);
					}
				}
			}
		}
		if (config.ttsCloudSlot === null) {
			for (const model of DEFAULT_RELAY_TTS_CLOUD_SLOT.models) {
				if (!activeAtInit.has(model)) {
					this.evictedModelIds.add(model);
				}
			}
		}
		if (config.sttLiveTranslateSlot === null) {
			for (const model of DEFAULT_RELAY_STT_LIVE_TRANSLATE_SLOT.models) {
				if (!activeAtInit.has(model)) {
					this.evictedModelIds.add(model);
				}
			}
		}
	}

	public getPublicKeyPem(): string {
		return this.publicKeyPem;
	}

	public getPublicKeyObject(): KeyObject | null {
		return this.publicKeyPem ? parseEd25519PublicKey(this.publicKeyPem) : null;
	}

	public getCurrentSeq(): number {
		return this.manifestSeq;
	}

	public getAllowedModelIds(): Set<string> {
		const out = new Set<string>();
		for (const route of this.llmRoutes) {
			if (!route.enabled) continue;
			for (const model of route.models) {
				out.add(model);
			}
		}
		for (const model of this.ttsCloudSlot?.models ?? []) {
			out.add(model);
		}
		for (const model of this.sttLiveTranslateSlot?.models ?? []) {
			out.add(model);
		}
		return out;
	}

	public getDisabledModelIds(): Set<string> {
		const enabled = this.getAllowedModelIds();
		const disabled = new Set<string>();
		for (const route of this.llmRoutes) {
			if (route.enabled) continue;
			for (const model of route.models) {
				if (!enabled.has(model)) {
					disabled.add(model);
				}
			}
		}
		return disabled;
	}

	public getEvictedModelIds(): Set<string> {
		return new Set<string>(this.evictedModelIds);
	}

	/**
	 * Resolves a provider-failover target model ID without hardcoding model versions in routers:
	 * 1. Explicit operator/env alias map (`failoverModelAliases`).
	 * 2. Enabled manifest `llmRoutes` entry for `sourceProvider` containing a namespaced
	 *    `<vendor>/<slug>` twin whose slug equals `model` or adds only a numeric date/snapshot
	 *    suffix (4-8 digits, avoiding cross-tier matches such as `flash` -> `flash-lite`).
	 * 3. Returns `model` unchanged when no alias applies.
	 */
	public resolveFailoverModelId(model: string, sourceProvider: string): string {
		const raw = model.trim();
		if (!raw) return raw;
		const norm = raw.toLowerCase();
		const explicit = this.failoverModelAliases.get(norm);
		if (explicit) {
			return explicit;
		}
		const normProvider = sourceProvider.trim().toLowerCase();
		const disabled = this.getDisabledModelIds();
		for (const route of this.llmRoutes) {
			if (!route.enabled || route.provider.trim().toLowerCase() !== normProvider) {
				continue;
			}
			for (const candidate of route.models) {
				if (disabled.has(candidate)) continue;
				const slashIdx = candidate.indexOf("/");
				if (slashIdx <= 0 || slashIdx >= candidate.length - 1) continue;
				const prefix = candidate.slice(0, slashIdx).toLowerCase();
				if (prefix === "vertex_ai") continue;
				const slug = candidate.slice(slashIdx + 1).toLowerCase();
				if (slug === norm) {
					return candidate;
				}
				if (slug.startsWith(`${norm}-`)) {
					const suffix = slug.slice(norm.length + 1);
					if (/^\d{4}(?:\d{2,4})?$/.test(suffix)) {
						return candidate;
					}
				}
			}
		}
		return raw;
	}

	public getDefaultLiveModelId(): string | undefined {
		const sttRoute = this.llmRoutes.find((r) => r.role === "stt_live" && r.enabled);
		return sttRoute?.models[0];
	}

	public getDefaultAudioModelId(): string | undefined {
		const sttRoute = this.llmRoutes.find((r) => r.role === "stt_live" && r.enabled);
		if (!sttRoute) return undefined;
		return sttRoute.models.find((m) => !m.toLowerCase().includes("live")) ?? sttRoute.models[0];
	}

	public getPendingReleaseSttPackageIds(): string[] {
		return this.sttPackages
			.filter((pkg) => isPendingReleaseSha256(pkg.sha256))
			.map((pkg) => pkg.id);
	}

	public getPublishedSttPackages(): readonly RelaySttPackageDescriptor[] {
		if (!this.excludePendingSttPackages) {
			return this.sttPackages;
		}
		return this.sttPackages.filter((pkg) => !isPendingReleaseSha256(pkg.sha256));
	}

	public bumpManifestSeq(nextSeq?: number): number {
		if (typeof nextSeq === "number" && Number.isInteger(nextSeq) && nextSeq > this.manifestSeq) {
			this.manifestSeq = nextSeq;
		} else {
			this.manifestSeq += 1;
		}
		this.cachedSnapshot = null;
		return this.manifestSeq;
	}

	public updateCatalog(patch: RelayManifestCatalogPatch): number {
		const parsed = relayManifestCatalogPatchSchema.parse(patch);
		const previousActive = this.getAllowedModelIds();
		if (parsed.sttPackages) {
			this.sttPackages = parsed.sttPackages;
		}
		if (parsed.llmRoutes) {
			this.llmRoutes = parsed.llmRoutes;
		}
		if (parsed.thirdPartyStt !== undefined) {
			this.thirdPartyStt = parsed.thirdPartyStt ?? undefined;
		}
		if (parsed.providerDefaults !== undefined) {
			this.providerDefaults = parsed.providerDefaults ?? undefined;
		}
		if (parsed.modelCapabilities !== undefined) {
			this.modelCapabilities = parsed.modelCapabilities ?? undefined;
		}
		if (parsed.ttsCloudSlot !== undefined) {
			this.ttsCloudSlot = parsed.ttsCloudSlot ?? undefined;
		}
		if (parsed.sttLiveTranslateSlot !== undefined) {
			this.sttLiveTranslateSlot = parsed.sttLiveTranslateSlot ?? undefined;
		}
		const nextActive = this.getAllowedModelIds();
		for (const prevId of previousActive) {
			if (!nextActive.has(prevId)) {
				this.evictedModelIds.add(prevId);
			}
		}
		for (const nextId of nextActive) {
			this.evictedModelIds.delete(nextId);
		}
		return this.bumpManifestSeq(parsed.manifestSeq);
	}

	private resolveSlotDescriptor(
		spec: RelaySlotResolutionSpec,
		disabledModelIds: ReadonlySet<string>,
	): RelayManifestSlotDescriptor {
		const isRouteEligible = (route: RelayLlmRouteDescriptor): boolean =>
			route.enabled && (!spec.requireRfCompliant || isRfCompliantSlotRoute(route));
		const isModelEligible = (model: string): boolean => {
			if (disabledModelIds.has(model) || this.evictedModelIds.has(model)) {
				return false;
			}
			if (spec.requireRfCompliant && !isRfSafeModelCandidate(model)) {
				return false;
			}
			return true;
		};

		const collectRoutesByRoleOrder = (
			roles: readonly RelayLlmRouteDescriptor["role"][],
		): RelayLlmRouteDescriptor[] => {
			const seen = new Set<RelayLlmRouteDescriptor>();
			const ordered: RelayLlmRouteDescriptor[] = [];
			for (const role of roles) {
				for (const route of this.llmRoutes) {
					if (route.role !== role || !isRouteEligible(route) || seen.has(route)) {
						continue;
					}
					seen.add(route);
					ordered.push(route);
				}
			}
			return ordered;
		};

		const primaryRoutes = collectRoutesByRoleOrder(spec.primaryRoles);
		const fallbackRoutes = collectRoutesByRoleOrder(spec.fallbackRoles);

		const primaryActiveList: string[] = [];
		const primaryActiveSet = new Set<string>();
		for (const route of primaryRoutes) {
			for (const model of route.models) {
				if (!isModelEligible(model) || primaryActiveSet.has(model)) continue;
				primaryActiveSet.add(model);
				primaryActiveList.push(model);
			}
		}

		const survivingDefaults = spec.defaultModels.filter((model) => primaryActiveSet.has(model));
		let resolvedModels: string[] = [];
		let candidateRoutes: readonly RelayLlmRouteDescriptor[] = primaryRoutes;

		if (survivingDefaults.length > 0) {
			resolvedModels = spec.appendExtraPrimaryModels
				? dedupeModels([...survivingDefaults, ...primaryActiveList], 12)
				: dedupeModels(survivingDefaults, 12);
		} else if (primaryActiveList.length > 0) {
			resolvedModels = dedupeModels(primaryActiveList, 12);
		} else {
			const fallbackActiveList: string[] = [];
			for (const route of fallbackRoutes) {
				for (const model of route.models) {
					if (!isModelEligible(model)) continue;
					fallbackActiveList.push(model);
				}
			}
			resolvedModels = dedupeModels(fallbackActiveList, 12);
			candidateRoutes = fallbackRoutes;
		}

		if (resolvedModels.length === 0) {
			const unavailableFallback = dedupeModels(spec.defaultModels, 12);
			return {
				models: unavailableFallback,
				provider: spec.defaultProvider,
				maxOutputTokens: spec.defaultMaxOutputTokens,
				deprecatedModels: unavailableFallback,
			};
		}

		const primaryModel = resolvedModels[0] ?? "";
		const ownerRoute =
			candidateRoutes.find((route) => route.models.includes(primaryModel)) ?? candidateRoutes[0];
		const rawProvider = ownerRoute?.provider ?? spec.defaultProvider;
		const provider = spec.requireRfCompliant
			? (canonicalizeRelayRfCloudProvider(rawProvider) ?? spec.defaultProvider)
			: rawProvider;
		const keptDefaultLead =
			candidateRoutes === primaryRoutes &&
			primaryModel === spec.defaultModels[0] &&
			provider === spec.defaultProvider;
		const maxOutputTokens = keptDefaultLead
			? spec.defaultMaxOutputTokens
			: clampSlotMaxOutputTokens(ownerRoute?.maxOutputTokens ?? spec.defaultMaxOutputTokens);

		const removedDefaults = dedupeModels(
			spec.defaultModels.filter(
				(model) =>
					!resolvedModels.includes(model) &&
					(disabledModelIds.has(model) || this.evictedModelIds.has(model)),
			),
			24,
		);

		return {
			models: resolvedModels,
			provider,
			maxOutputTokens,
			...(removedDefaults.length > 0 ? { deprecatedModels: removedDefaults } : {}),
		};
	}

	public getSignedManifestSnapshot(): SignedManifestHttpSnapshot {
		const nowMs = this.nowFn();
		// Re-sign every 5 seconds so serverNowIso stays accurate while preserving ETag hits within window
		const bucketSec = Math.floor(nowMs / 5_000);
		if (
			this.cachedSnapshot &&
			this.cachedSnapshot.seq === this.manifestSeq &&
			this.cachedSnapshot.issuedBucketSec === bucketSec
		) {
			return this.cachedSnapshot.snapshot;
		}

		const serverNowIso = new Date(nowMs).toISOString();
		const validUntilIso = new Date(nowMs + this.validDurationMs).toISOString();
		const disabledModelIds = this.getDisabledModelIds();
		const publishedSttPackages = this.getPublishedSttPackages();

		const unsignedManifest: Omit<RelayModelManifestV2, "ed25519SignatureBase64"> = {
			manifestVersion: 2,
			manifestSeq: this.manifestSeq,
			issuedAtIso: serverNowIso,
			serverNowIso,
			validUntilIso,
			expiresAtIso: validUntilIso,
			sealedRelayBaseUrl: this.sealedRelayBaseUrl,
			rfRelayBaseUrl: this.rfRelayBaseUrl,
			endpoints: [
				{
					id: "sealed-global",
					baseUrl: this.sealedRelayBaseUrl,
					rfCompliant: false,
					requiresSealedRelay: true,
					region: "global",
				},
				{
					id: "sealed-rf",
					baseUrl: this.rfRelayBaseUrl,
					rfCompliant: true,
					requiresSealedRelay: true,
					region: "rf",
				},
			],
			llmRoutes: this.llmRoutes,
			sttPackages: publishedSttPackages,
			...(this.thirdPartyStt ? { thirdPartyStt: this.thirdPartyStt } : {}),
			...(this.providerDefaults ? { providerDefaults: this.providerDefaults } : {}),
			...(this.modelCapabilities ? { modelCapabilities: this.modelCapabilities } : {}),
			slots: {
				chairside_fast: this.resolveSlotDescriptor(
					DEFAULT_RELAY_SLOT_SPECS.chairside_fast,
					disabledModelIds,
				),
				clinical_reasoning: this.resolveSlotDescriptor(
					DEFAULT_RELAY_SLOT_SPECS.clinical_reasoning,
					disabledModelIds,
				),
				clinical_vision: this.resolveSlotDescriptor(
					DEFAULT_RELAY_SLOT_SPECS.clinical_vision,
					disabledModelIds,
				),
				flagship_vision_critic: this.resolveSlotDescriptor(
					DEFAULT_RELAY_SLOT_SPECS.flagship_vision_critic,
					disabledModelIds,
				),
				photo_triage_vision: this.resolveSlotDescriptor(
					DEFAULT_RELAY_SLOT_SPECS.photo_triage_vision,
					disabledModelIds,
				),
				rf_chairside_fast: this.resolveSlotDescriptor(
					DEFAULT_RELAY_SLOT_SPECS.rf_chairside_fast,
					disabledModelIds,
				),
				rf_clinical_vision: this.resolveSlotDescriptor(
					DEFAULT_RELAY_SLOT_SPECS.rf_clinical_vision,
					disabledModelIds,
				),
				stt_cloud_live: this.resolveSlotDescriptor(
					DEFAULT_RELAY_SLOT_SPECS.stt_cloud_live,
					disabledModelIds,
				),
				...(publishedSttPackages.length > 0
					? {
							stt_local_on_device: {
								models: publishedSttPackages.map((pkg) => pkg.id),
								provider: "on_device_stt",
								maxOutputTokens: 2048,
							},
						}
					: {}),
				...(this.ttsCloudSlot ? { tts_cloud: this.ttsCloudSlot } : {}),
				...(this.sttLiveTranslateSlot
					? { stt_live_translate: this.sttLiveTranslateSlot }
					: {}),
			},
		};

		const canonicalBytes = Buffer.from(canonicalizeUnsignedManifest(unsignedManifest), "utf8");
		const signatureBase64 = signBytesEd25519(canonicalBytes, this.privateKey).toString("base64");
		const signedManifest: RelayModelManifestV2 = {
			...unsignedManifest,
			ed25519SignatureBase64: signatureBase64,
		};

		const jsonBody = JSON.stringify(signedManifest);
		const etagHash = createHash("sha256")
			.update(`seq:${this.manifestSeq}:sig:${signatureBase64}`)
			.digest("hex")
			.slice(0, 24);
		const etag = `"mv2-${this.manifestSeq}-${etagHash}"`;

		const snapshot: SignedManifestHttpSnapshot = {
			manifest: signedManifest,
			jsonBody,
			etag,
			cacheControl: "public, max-age=300, stale-while-revalidate=60",
			serverNowIso,
		};

		this.cachedSnapshot = {
			seq: this.manifestSeq,
			issuedBucketSec: bucketSec,
			snapshot,
		};

		return snapshot;
	}
}
