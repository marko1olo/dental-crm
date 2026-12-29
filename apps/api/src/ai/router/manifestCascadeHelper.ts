/**
 * manifestCascadeHelper.ts — Shared pure helper resolving live Gemini/Groq fallback
 * cascades directly from the active ModelManifestV2 (Timeless Server-Driven Runtime).
 */

import {
	getActiveModelManifestV2,
	isRecordedModelUnavailable,
	resolveModelProviderFromManifest,
	SEED_MODEL_MANIFEST_V2,
	type ModelManifestSlotKey,
	type ModelManifestV2,
} from "../modelManifestV2.js";
import { createApiLogger } from "../../observability/logger.js";

const logger = createApiLogger("manifestCascadeHelper");

export interface ManifestCascadeModelEntry {
	readonly provider: "gemini" | "groq";
	readonly model: string;
}

const EXCLUDED_GEMINI_MODEL_RE = /(?:transcribe|image|live|embed|tts|translate)/i;
const EXCLUDED_GROQ_MODEL_RE = /(?:vl|vision|embed|whisper)/i;
const LIVE_STT_MODEL_ID_RE = /-live(?:-|$)/i;
const TTS_MODEL_ID_RE = /-tts(?:-|$)/i;
const TRANSLATE_MODEL_ID_RE = /translate/i;
const DEDICATED_TRANSCRIBE_MODEL_RE =
	/(?:^|\/)gemini-(?:\d+(?:\.\d+)?-)?transcribe(?:-\d+)?$/i;

/**
 * Temporary seed fallback lists used ONLY when the active `ModelManifestV2` schema
 * does not yet declare dedicated slots for Cloud TTS, Live Translate, or third-party STT.
 * Live manifests can override any of them immediately via `modelProviders` or `slots.stt_cloud_live`.
 */
export const SEED_GEMINI_TTS_MODELS: readonly string[] = Object.freeze([
	"gemini-3.8-flash-tts",
	"gemini-3.8-flash-lite-tts",
	"gemini-3.1-flash-tts-preview",
	"gemini-2.5-flash-preview-tts",
]);

const SEED_LIVE_TRANSLATE_MODEL = "models/gemini-3.5-live-translate-preview";
const SEED_GROQ_WHISPER_MODEL = "whisper-large-v3-turbo";
const SEED_OPENAI_STT_MODEL = "gpt-4o-mini-transcribe";
const SEED_DEEPGRAM_STT_MODEL = "nova-3";
const SEED_CLOUDFLARE_WHISPER_MODEL = "@cf/openai/whisper";

export function ensureModelsPrefix(modelId: string): string {
	const trimmed = modelId.trim();
	if (!trimmed) return "";
	return trimmed.startsWith("models/") ? trimmed : `models/${trimmed}`;
}

export function isDedicatedGeminiTranscribeModel(model: string): boolean {
	return DEDICATED_TRANSCRIBE_MODEL_RE.test(model.trim());
}

export function classifyDirectCascadeProvider(
	model: string,
	manifest?: ModelManifestV2 | undefined,
): "gemini" | "groq" | null {
	const lower = model.trim().toLowerCase();
	if (!lower) return null;
	const manifestProvider = resolveModelProviderFromManifest(model, manifest);
	if (manifestProvider) {
		if (manifestProvider === "gemini" || manifestProvider === "google") {
			return EXCLUDED_GEMINI_MODEL_RE.test(lower) ? null : "gemini";
		}
		if (manifestProvider === "groq") {
			return EXCLUDED_GROQ_MODEL_RE.test(lower) ? null : "groq";
		}
		return null;
	}
	if (lower.startsWith("gemini-") && !EXCLUDED_GEMINI_MODEL_RE.test(lower)) {
		return "gemini";
	}
	if (
		lower.startsWith("openai/gpt-oss") ||
		lower.startsWith("llama-") ||
		(lower.startsWith("qwen/") && !EXCLUDED_GROQ_MODEL_RE.test(lower))
	) {
		return "groq";
	}
	return null;
}

export function resolveGeminiGroqManifestCascade(
	slotKeys: readonly ModelManifestSlotKey[],
	options?: {
		readonly manifest?: ModelManifestV2 | undefined;
		readonly skipUnavailable?: boolean | undefined;
	},
): ManifestCascadeModelEntry[] {
	const manifest = options?.manifest ?? getActiveModelManifestV2();
	const skipUnavailable = options?.skipUnavailable ?? true;
	const seen = new Set<string>();
	const geminiEntries: ManifestCascadeModelEntry[] = [];
	const groqEntries: ManifestCascadeModelEntry[] = [];

	for (const slotKey of slotKeys) {
		const slot = manifest.slots[slotKey];
		if (!slot) continue;
		const deprecated = new Set(slot.deprecatedModels ?? []);
		for (const rawModel of slot.models) {
			const model = rawModel.trim();
			if (!model || seen.has(model) || deprecated.has(model)) continue;
			if (skipUnavailable && isRecordedModelUnavailable(slotKey, model)) continue;
			const provider = classifyDirectCascadeProvider(model, manifest);
			if (!provider) continue;
			seen.add(model);
			if (provider === "gemini") {
				geminiEntries.push({ provider, model });
			} else {
				groqEntries.push({ provider, model });
			}
		}
	}

	return [...geminiEntries, ...groqEntries];
}

export function resolvePreferredManifestModel(
	slotKeys: readonly ModelManifestSlotKey[],
	provider: "gemini" | "groq",
	options?: {
		readonly manifest?: ModelManifestV2 | undefined;
		readonly skipUnavailable?: boolean | undefined;
	},
): string | null {
	const entries = resolveGeminiGroqManifestCascade(slotKeys, options);
	return entries.find((entry) => entry.provider === provider)?.model ?? null;
}

function collectDeprecatedModels(manifest: ModelManifestV2): Set<string> {
	const deprecated = new Set<string>();
	for (const slot of Object.values(manifest.slots)) {
		if (!slot?.deprecatedModels) continue;
		for (const m of slot.deprecatedModels) {
			const trimmed = m.trim().toLowerCase();
			if (trimmed) deprecated.add(trimmed);
		}
	}
	return deprecated;
}

/**
 * Resolves models declared for specific provider aliases in `ModelManifestV2.modelProviders`.
 * Preserves manifest insertion order and omits deprecated entries.
 */
export function resolveModelsByManifestProvider(
	providerAliases: readonly string[],
	options?: {
		readonly manifest?: ModelManifestV2 | undefined;
	},
): string[] {
	const manifest = options?.manifest ?? getActiveModelManifestV2();
	const table = manifest.modelProviders;
	if (!table) return [];
	const allowed = new Set(
		providerAliases.map((p) => p.trim().toLowerCase()).filter(Boolean),
	);
	if (allowed.size === 0) return [];
	const deprecated = collectDeprecatedModels(manifest);
	const out: string[] = [];
	const seen = new Set<string>();
	for (const [rawModel, rawProvider] of Object.entries(table)) {
		const model = rawModel.trim();
		const normProv = rawProvider.trim().toLowerCase();
		if (!model || !normProv || !allowed.has(normProv)) continue;
		const lower = model.toLowerCase();
		if (deprecated.has(lower) || seen.has(lower)) continue;
		seen.add(lower);
		out.push(model);
	}
	return out;
}

function pickSttSlotModels(
	manifest: ModelManifestV2,
	predicate: (modelId: string) => boolean,
	skipUnavailable: boolean,
): string[] {
	const slot = manifest.slots.stt_cloud_live;
	if (!slot) return [];
	const deprecated = new Set(slot.deprecatedModels ?? []);
	return slot.models
		.map((m) => m.trim())
		.filter(
			(m) =>
				m.length > 0 &&
				!deprecated.has(m) &&
				(!skipUnavailable || !isRecordedModelUnavailable("stt_cloud_live", m)) &&
				predicate(m),
		);
}

/**
 * Resolves the live BiDi STT model cascade directly from `ModelManifestV2.slots.stt_cloud_live`.
 */
export function resolveActiveLiveSttModelCascade(options?: {
	readonly manifest?: ModelManifestV2 | undefined;
	readonly skipUnavailable?: boolean | undefined;
	readonly allowSeedFallback?: boolean | undefined;
}): string[] {
	const manifest = options?.manifest ?? getActiveModelManifestV2();
	const skipUnavailable = options?.skipUnavailable ?? false;
	const allowSeedFallback = options?.allowSeedFallback ?? true;
	const isLiveStt = (m: string): boolean =>
		LIVE_STT_MODEL_ID_RE.test(m) &&
		!TTS_MODEL_ID_RE.test(m) &&
		!TRANSLATE_MODEL_ID_RE.test(m);

	const fromActive = pickSttSlotModels(manifest, isLiveStt, skipUnavailable);
	if (fromActive.length > 0) return fromActive;

	const fromProviders = resolveModelsByManifestProvider(
		["gemini_transcribe_live", "gemini_live_stt"],
		{ manifest },
	);
	if (fromProviders.length > 0) return fromProviders;

	if (!allowSeedFallback) return [];
	logger.warn(
		{ manifestSeq: manifest.manifestSeq },
		"Active ModelManifestV2 has no live STT models in stt_cloud_live; falling back to seed live STT entries",
	);
	return pickSttSlotModels(SEED_MODEL_MANIFEST_V2, isLiveStt, false);
}

/**
 * Resolves the batch STT model cascade directly from `ModelManifestV2.slots.stt_cloud_live`.
 */
export function resolveActiveBatchSttModelCascade(options?: {
	readonly manifest?: ModelManifestV2 | undefined;
	readonly skipUnavailable?: boolean | undefined;
	readonly allowSeedFallback?: boolean | undefined;
}): string[] {
	const manifest = options?.manifest ?? getActiveModelManifestV2();
	const skipUnavailable = options?.skipUnavailable ?? false;
	const allowSeedFallback = options?.allowSeedFallback ?? true;
	const isBatchStt = (m: string): boolean =>
		!LIVE_STT_MODEL_ID_RE.test(m) &&
		!TTS_MODEL_ID_RE.test(m) &&
		!TRANSLATE_MODEL_ID_RE.test(m);

	const fromActive = pickSttSlotModels(manifest, isBatchStt, skipUnavailable);
	if (fromActive.length > 0) return fromActive;

	const fromProviders = resolveModelsByManifestProvider(
		["gemini_batch_stt", "google_speech_batch"],
		{ manifest },
	);
	if (fromProviders.length > 0) return fromProviders;

	if (!allowSeedFallback) return [];
	logger.warn(
		{ manifestSeq: manifest.manifestSeq },
		"Active ModelManifestV2 has no batch STT models in stt_cloud_live; falling back to seed batch STT entries",
	);
	return pickSttSlotModels(SEED_MODEL_MANIFEST_V2, isBatchStt, false);
}

/**
 * Resolves the Gemini multimodal model used for single-shot speech transcription.
 * Throws explicitly if the active manifest contains no eligible Gemini model.
 */
export function resolveActiveGeminiSpeechMultimodalModel(options?: {
	readonly manifest?: ModelManifestV2 | undefined;
	readonly envOverride?: string | undefined;
}): string {
	const envModel = (
		options?.envOverride ??
		process.env.GOOGLE_SPEECH_MODEL ??
		""
	).trim();
	if (envModel) return envModel;

	const manifest = options?.manifest ?? getActiveModelManifestV2();
	const preferred = resolvePreferredManifestModel(
		["clinical_vision", "clinical_reasoning", "chairside_fast"],
		"gemini",
		{ manifest },
	);
	if (preferred) return preferred;

	const batchFallback = pickSttSlotModels(
		manifest,
		(m) =>
			m.toLowerCase().startsWith("gemini-") &&
			!LIVE_STT_MODEL_ID_RE.test(m) &&
			!TTS_MODEL_ID_RE.test(m) &&
			!TRANSLATE_MODEL_ID_RE.test(m) &&
			!isDedicatedGeminiTranscribeModel(m),
		true,
	);
	if (batchFallback[0]) return batchFallback[0];

	logger.warn(
		{ manifestSeq: manifest.manifestSeq },
		"Active ModelManifestV2 has no eligible Gemini model for multimodal speech transcription",
	);
	throw new Error(
		"В активном манифесте моделей отсутствует модель Gemini для распознавания речи.",
	);
}

/**
 * Resolves Cloud TTS model cascade from env override, `modelProviders` (`gemini_tts`/`tts`),
 * or `slots.stt_cloud_live` entries matching `*-tts*`, falling back to `SEED_GEMINI_TTS_MODELS`.
 */
export function resolveActiveGeminiTtsModels(options?: {
	readonly manifest?: ModelManifestV2 | undefined;
	readonly allowSeedFallback?: boolean | undefined;
}): readonly string[] {
	const envList = (
		process.env.GEMINI_TTS_MODELS ??
		process.env.GEMINI_TTS_MODEL ??
		""
	)
		.split(",")
		.map((m) => m.trim())
		.filter(Boolean);
	if (envList.length > 0) return envList;

	const manifest = options?.manifest ?? getActiveModelManifestV2();
	const fromProviders = resolveModelsByManifestProvider(
		["gemini_tts", "tts"],
		{ manifest },
	);
	if (fromProviders.length > 0) return fromProviders;

	const fromSttSlot = pickSttSlotModels(
		manifest,
		(m) => TTS_MODEL_ID_RE.test(m),
		false,
	);
	if (fromSttSlot.length > 0) return fromSttSlot;

	if (options?.allowSeedFallback === false) return [];
	return SEED_GEMINI_TTS_MODELS;
}

/**
 * Resolves Live Translate model from env override, `modelProviders` (`gemini_live_translate`/`live_translate`),
 * or `slots.stt_cloud_live` entries containing `translate`, falling back to seed preview model.
 */
export function resolveActiveLiveTranslateModel(options?: {
	readonly manifest?: ModelManifestV2 | undefined;
	readonly allowSeedFallback?: boolean | undefined;
}): string {
	const envModel = (
		process.env.GEMINI_LIVE_TRANSLATE_MODEL?.trim() ||
		process.env.GOOGLE_LIVE_TRANSLATE_MODEL?.trim() ||
		""
	);
	if (envModel) return ensureModelsPrefix(envModel);

	const manifest = options?.manifest ?? getActiveModelManifestV2();
	const fromProviders = resolveModelsByManifestProvider(
		["gemini_live_translate", "live_translate"],
		{ manifest },
	);
	if (fromProviders[0]) return ensureModelsPrefix(fromProviders[0]);

	const fromSttSlot = pickSttSlotModels(
		manifest,
		(m) => TRANSLATE_MODEL_ID_RE.test(m),
		false,
	);
	if (fromSttSlot[0]) return ensureModelsPrefix(fromSttSlot[0]);

	if (options?.allowSeedFallback === false) return "";
	return SEED_LIVE_TRANSLATE_MODEL;
}

export function resolveActiveGroqWhisperModel(options?: {
	readonly manifest?: ModelManifestV2 | undefined;
	readonly preferEnvVars?: readonly string[] | undefined;
	readonly seedFallback?: string | undefined;
}): string {
	const envVars = options?.preferEnvVars ?? ["GROQ_WHISPER_MODEL", "GROQ_STT_MODEL"];
	for (const name of envVars) {
		const value = process.env[name]?.trim();
		if (value) return value;
	}
	const manifest = options?.manifest ?? getActiveModelManifestV2();
	const fromProviders = resolveModelsByManifestProvider(["groq_whisper"], { manifest });
	if (fromProviders[0]) return fromProviders[0];
	return options?.seedFallback ?? SEED_GROQ_WHISPER_MODEL;
}

export function resolveActiveOpenAiSttModel(options?: {
	readonly manifest?: ModelManifestV2 | undefined;
	readonly seedFallback?: string | undefined;
}): string {
	const envModel = process.env.OPENAI_STT_MODEL?.trim();
	if (envModel) return envModel;
	const manifest = options?.manifest ?? getActiveModelManifestV2();
	const fromProviders = resolveModelsByManifestProvider(["openai_transcribe"], { manifest });
	if (fromProviders[0]) return fromProviders[0];
	return options?.seedFallback ?? SEED_OPENAI_STT_MODEL;
}

export function resolveActiveDeepgramSttModel(options?: {
	readonly manifest?: ModelManifestV2 | undefined;
}): string {
	const envModel = process.env.DEEPGRAM_STT_MODEL?.trim();
	if (envModel) return envModel;
	const manifest = options?.manifest ?? getActiveModelManifestV2();
	const fromProviders = resolveModelsByManifestProvider(["deepgram_streaming"], { manifest });
	return fromProviders[0] ?? SEED_DEEPGRAM_STT_MODEL;
}

export function resolveActiveCloudflareWhisperModel(options?: {
	readonly manifest?: ModelManifestV2 | undefined;
}): string {
	const envModel = process.env.CLOUDFLARE_WHISPER_MODEL?.trim();
	if (envModel) return envModel;
	const manifest = options?.manifest ?? getActiveModelManifestV2();
	const fromProviders = resolveModelsByManifestProvider(["cloudflare_whisper"], { manifest });
	return fromProviders[0] ?? SEED_CLOUDFLARE_WHISPER_MODEL;
}

/**
 * Resolves a default active chat/reasoning model for the specified provider directly from `ModelManifestV2`.
 * Returns `null` when the manifest contains no active entry for that provider.
 */
export function resolveActivePreferredModelForProvider(
	provider: string,
	options?: {
		readonly manifest?: ModelManifestV2 | undefined;
	},
): string | null {
	const manifest = options?.manifest ?? getActiveModelManifestV2();
	const normProv = provider.trim().toLowerCase();
	if (!normProv) return null;

	if (normProv === "gemini" || normProv === "google") {
		return resolvePreferredManifestModel(
			["clinical_vision", "clinical_reasoning", "chairside_fast"],
			"gemini",
			{ manifest },
		);
	}
	if (normProv === "groq") {
		return resolvePreferredManifestModel(
			["chairside_fast", "clinical_reasoning"],
			"groq",
			{ manifest },
		);
	}

	const fromProviders = resolveModelsByManifestProvider([normProv], { manifest });
	if (fromProviders[0]) return fromProviders[0];

	const slotOrder: readonly ModelManifestSlotKey[] =
		normProv === "openai"
			? ["flagship_vision_critic", "clinical_vision", "clinical_reasoning", "chairside_fast"]
			: ["clinical_reasoning", "chairside_fast", "clinical_vision", "flagship_vision_critic"];

	for (const slotKey of slotOrder) {
		const slot = manifest.slots[slotKey];
		if (!slot) continue;
		const deprecated = new Set(slot.deprecatedModels ?? []);
		for (const rawModel of slot.models) {
			const model = rawModel.trim();
			if (!model || deprecated.has(model)) continue;
			const lower = model.toLowerCase();
			if (
				normProv === "openai" &&
				(lower.startsWith("gpt-") || /^o\d+(?:-|$)/.test(lower)) &&
				!lower.includes("gpt-oss") &&
				!EXCLUDED_GEMINI_MODEL_RE.test(lower) &&
				!lower.includes("whisper")
			) {
				return model;
			}
			if (
				normProv === "deepseek" &&
				lower.startsWith("deepseek-")
			) {
				return model;
			}
			if (
				normProv === "anthropic" &&
				lower.startsWith("claude-")
			) {
				return model;
			}
		}
	}
	return null;
}
