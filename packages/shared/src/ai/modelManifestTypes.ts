/**
 * @file packages/shared/src/ai/modelManifestTypes.ts
 * @description Canonical Zod schemas and wire contracts for W04 Sealed AI Gateway Relay
 * and signed ModelManifestV2 CDN distribution (MINE-08, MINE-24, MINE-34).
 */

import { z } from "zod";
import { modelEndpointDescriptorSchema } from "./modelManifestContracts.js";

export const AI_GATEWAY_HEADERS = Object.freeze({
	LICENSE_ID: "x-dente-license-id",
	TIMESTAMP: "x-dente-timestamp",
	NONCE: "x-dente-nonce",
	SIGNATURE: "x-dente-signature",
	DATA_RESIDENCY: "x-dente-data-residency",
	SERVER_TIME: "x-dente-server-time",
	USAGE: "x-dente-usage",
	MANIFEST_SEQ: "x-dente-manifest-seq",
} as const);

export const AI_GATEWAY_ERROR_CODES = [
	"CLOCK_SKEW_EXCEEDED",
	"RF_ONLY_POLICY_VIOLATION",
	"LICENSE_QUOTA_EXCEEDED",
	"GLOBAL_SPEND_CAP_EXCEEDED",
	"NONCE_REPLAYED",
	"INVALID_SIGNATURE",
	"MISSING_AUTH_HEADERS",
	"LICENSE_UNKNOWN",
	"RATE_LIMIT_EXCEEDED",
	"UPSTREAM_ABORTED",
	"UPSTREAM_ERROR",
	"VALIDATION_ERROR",
] as const;

export const AiGatewayErrorCodeSchema = z.enum(AI_GATEWAY_ERROR_CODES);
export type AiGatewayErrorCode = z.infer<typeof AiGatewayErrorCodeSchema>;

export const STT_PACKAGE_ALLOWED_LICENSES = [
	"Apache-2.0",
	"MIT",
	"BSD-3-Clause",
] as const;

export const SttPackageLicenseSchema = z.enum(STT_PACKAGE_ALLOWED_LICENSES);
export type SttPackageLicense = z.infer<typeof SttPackageLicenseSchema>;

export const SttPackageManifestEntrySchema = z
	.object({
		id: z.string().min(2).max(120),
		engine: z.enum([
			"silero_vad_v5",
			"gigaam_v3_ctc_int8",
			"gigaam_v4_zapformer_int8",
			"moonshine_v2_int8",
			"sensevoice_small_int8",
			"parakeet_tdt_v3_int8",
			"canary_1b_v2_int8",
			"whisper_large_v3_turbo_int8",
		]),
		displayNameRu: z.string().min(2).max(160),
		languages: z.array(z.string().min(2).max(16)).min(1).max(32),
		cdnUrl: z.string().url().max(500),
		fallbackUrls: z.array(z.string().url().max(500)).max(4).optional(),
		huggingFaceRepo: z.string().min(3).max(200).optional(),
		sha256: z.string().regex(/^[a-f0-9]{64}$/i, "SHA-256 must be 64 hex chars"),
		sizeBytes: z.number().int().positive(),
		estimatedRamMb: z.number().int().min(8).max(2048),
		minSystemRamGb: z.number().int().min(2).max(64).default(4),
		license: SttPackageLicenseSchema,
		archiveFormat: z.enum(["onnx", "tar_gz", "zip"]).default("onnx"),
		entryFileName: z.string().min(1).max(160),
		hotwordsSupported: z.boolean().default(false),
		recommendedForLowSpec4Gb: z.boolean().default(true),
	})
	.strict();

export type SttPackageManifestEntry = z.infer<typeof SttPackageManifestEntrySchema>;

export const ModelManifestSlotEntrySchema = z
	.object({
		models: z.array(z.string().min(1).max(120)).min(1).max(12),
		provider: z.string().min(1).max(64),
		maxOutputTokens: z.number().int().min(128).max(65536).optional(),
		deprecatedModels: z.array(z.string().min(1).max(120)).max(24).optional(),
	})
	.strict();

export type ModelManifestSlotEntry = z.infer<typeof ModelManifestSlotEntrySchema>;

export const LlmRouteRoleSchema = z.enum([
	"smart",
	"lite",
	"vision",
	"photo_triage",
	"rf_smart",
	"rf_lite",
	"rf_vision",
	"stt_live",
]);

export type LlmRouteRole = z.infer<typeof LlmRouteRoleSchema>;

export const ModelManifestLlmRouteSchema = z
	.object({
		role: LlmRouteRoleSchema,
		provider: z.string().min(1).max(64),
		models: z.array(z.string().min(1).max(120)).min(1).max(12),
		rfCompliant: z.boolean(),
		maxOutputTokens: z.number().int().min(128).max(65536),
		enabled: z.boolean().default(true),
	})
	.strict();

export type ModelManifestLlmRoute = z.infer<typeof ModelManifestLlmRouteSchema>;

export const ThirdPartySttModelsSchema = z
	.object({
		groq_whisper: z.string().min(1).max(160).optional(),
		openai_transcribe: z.string().min(1).max(160).optional(),
		deepgram_streaming: z.string().min(1).max(160).optional(),
		cloudflare_whisper: z.string().min(1).max(160).optional(),
	})
	.strict();

export type ThirdPartySttModels = z.infer<typeof ThirdPartySttModelsSchema>;

export const ModelProviderDefaultsSchema = z
	.object({
		agentrouter: z.string().min(1).max(160).optional(),
		gemini: z.string().min(1).max(160).optional(),
		deepseek: z.string().min(1).max(160).optional(),
		groq: z.string().min(1).max(160).optional(),
		openai: z.string().min(1).max(160).optional(),
		anthropic: z.string().min(1).max(160).optional(),
		openrouter: z.string().min(1).max(160).optional(),
		yandexgpt: z.string().min(1).max(160).optional(),
		gigachat: z.string().min(1).max(160).optional(),
		ollama: z.string().min(1).max(160).optional(),
	})
	.strict();

export type ModelProviderDefaults = z.infer<typeof ModelProviderDefaultsSchema>;

export const ModelCapabilitiesEntrySchema = z
	.object({
		forbidsTemperature: z.boolean().optional(),
	})
	.strict();

export type ModelCapabilitiesEntry = z.infer<typeof ModelCapabilitiesEntrySchema>;

export const ModelCapabilitiesMapSchema = z.record(
	z.string().min(1).max(160),
	ModelCapabilitiesEntrySchema,
);

export type ModelCapabilitiesMap = z.infer<typeof ModelCapabilitiesMapSchema>;

export const ModelPricingKopecksEntrySchema = z
	.object({
		inputPer1M: z.number().finite().nonnegative(),
		cachedInputPer1M: z.number().finite().nonnegative(),
		outputPer1M: z.number().finite().nonnegative(),
	})
	.strict();

export type ModelPricingKopecksEntry = z.infer<
	typeof ModelPricingKopecksEntrySchema
>;

export const ModelManifestV2Schema = z
	.object({
		manifestVersion: z.literal(2),
		manifestSeq: z.number().int().min(1),
		issuedAtIso: z.string().min(10),
		serverNowIso: z.string().min(10).nullable().optional(),
		validUntilIso: z.string().min(10).nullable().optional(),
		expiresAtIso: z.string().min(10).nullable().optional(),
		sealedRelayBaseUrl: z.string().url().nullable().optional(),
		rfRelayBaseUrl: z.string().url().nullable().optional(),
		endpoints: z.array(modelEndpointDescriptorSchema).max(16).optional(),
		llmRoutes: z.array(ModelManifestLlmRouteSchema).max(16).optional(),
		sttPackages: z.array(SttPackageManifestEntrySchema).max(16).optional(),
		thirdPartyStt: ThirdPartySttModelsSchema.optional(),
		providerDefaults: ModelProviderDefaultsSchema.optional(),
		decisionModels: z.array(z.string().min(1).max(120)).min(1).max(8).optional(),
		modelProviders: z.record(z.string().min(1).max(160), z.string().min(1).max(64)).optional(),
		modelCapabilities: ModelCapabilitiesMapSchema.optional(),
		pricingKopecksPer1M: z
			.record(z.string().min(1).max(160), ModelPricingKopecksEntrySchema)
			.optional(),
		slots: z
			.object({
				chairside_fast: ModelManifestSlotEntrySchema,
				clinical_reasoning: ModelManifestSlotEntrySchema,
				clinical_vision: ModelManifestSlotEntrySchema,
				flagship_vision_critic: ModelManifestSlotEntrySchema,
				photo_triage_vision: ModelManifestSlotEntrySchema.optional(),
				rf_chairside_fast: ModelManifestSlotEntrySchema,
				rf_clinical_vision: ModelManifestSlotEntrySchema,
				stt_cloud_live: ModelManifestSlotEntrySchema.optional(),
				stt_local_on_device: ModelManifestSlotEntrySchema.optional(),
				tts_cloud: ModelManifestSlotEntrySchema.optional(),
				stt_live_translate: ModelManifestSlotEntrySchema.optional(),
			})
			.strict(),
		ed25519SignatureBase64: z.string().min(32).optional(),
	})
	.strict();

export type ModelManifestV2Payload = z.infer<typeof ModelManifestV2Schema>;

/**
 * Forward-compatible client response parser: accepts unknown future fields added by
 * newer servers while preserving strict validation on known fields and mutations.
 */
const ModelManifestSlotResponseSchema = ModelManifestSlotEntrySchema.passthrough();

export const ModelManifestV2ResponseSchema = ModelManifestV2Schema.extend({
	thirdPartyStt: ThirdPartySttModelsSchema.passthrough().optional(),
	providerDefaults: ModelProviderDefaultsSchema.passthrough().optional(),
	slots: z
		.object({
			chairside_fast: ModelManifestSlotResponseSchema,
			clinical_reasoning: ModelManifestSlotResponseSchema,
			clinical_vision: ModelManifestSlotResponseSchema,
			flagship_vision_critic: ModelManifestSlotResponseSchema,
			photo_triage_vision: ModelManifestSlotResponseSchema.optional(),
			rf_chairside_fast: ModelManifestSlotResponseSchema,
			rf_clinical_vision: ModelManifestSlotResponseSchema,
			stt_cloud_live: ModelManifestSlotResponseSchema.optional(),
			stt_local_on_device: ModelManifestSlotResponseSchema.optional(),
			tts_cloud: ModelManifestSlotResponseSchema.optional(),
			stt_live_translate: ModelManifestSlotResponseSchema.optional(),
		})
		.passthrough(),
}).passthrough();

function sortJsonValueDeep(value: unknown): unknown {
	if (Array.isArray(value)) {
		return value.map(sortJsonValueDeep);
	}
	if (value && typeof value === "object") {
		const sorted: Record<string, unknown> = {};
		const entries = Object.entries(value).filter(([, v]) => v !== undefined);
		entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
		for (const [k, v] of entries) {
			sorted[k] = sortJsonValueDeep(v);
		}
		return sorted;
	}
	return value;
}

/**
 * Deterministic canonical JSON serializer for Ed25519 manifest signing/verification.
 * Recursively sorts object keys and omits `ed25519SignatureBase64` so JSON key reordering
 * by intermediaries never breaks valid signatures.
 */
export function canonicalizeManifestJson(manifest: Record<string, unknown>): string {
	const { ed25519SignatureBase64: _sig, ...unsigned } = manifest;
	return JSON.stringify(sortJsonValueDeep(unsigned));
}

export const SignedManifestEnvelopeSchema = ModelManifestV2Schema.extend({
	serverNowIso: z.string().min(10),
	validUntilIso: z.string().min(10),
	ed25519SignatureBase64: z.string().min(32),
}).strict();

export type SignedManifestEnvelope = z.infer<typeof SignedManifestEnvelopeSchema>;

export const AiGatewayUsageHeaderSchema = z
	.object({
		licenseId: z.string().min(1).max(128),
		modelId: z.string().min(1).max(160),
		provider: z.string().min(1).max(64),
		promptTokens: z.number().int().nonnegative(),
		completionTokens: z.number().int().nonnegative(),
		audioSeconds: z.number().nonnegative().default(0),
		costMicroUsd: z.number().int().nonnegative(),
		timestampUtc: z.string().min(10),
	})
	.strict();

export type AiGatewayUsageHeader = z.infer<typeof AiGatewayUsageHeaderSchema>;

export const AiGatewayErrorResponseSchema = z
	.object({
		ok: z.literal(false),
		error: z
			.object({
				code: AiGatewayErrorCodeSchema,
				message: z.string().min(1).max(500),
				serverNowIso: z.string().min(10),
				maxSkewSec: z.number().int().positive().optional(),
				retryable: z.boolean().optional(),
			})
			.strict(),
	})
	.strict();

export type AiGatewayErrorResponse = z.infer<typeof AiGatewayErrorResponseSchema>;

export const PENDING_RELEASE_SHA256 = "0".repeat(64);

export function isPendingReleaseSha256(sha256: string): boolean {
	return /^0{64}$/.test(sha256.trim());
}

export const DEFAULT_STT_PACKAGES_2026: readonly SttPackageManifestEntry[] = Object.freeze([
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
