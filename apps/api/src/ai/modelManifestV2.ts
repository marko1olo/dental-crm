import { createHash, createPrivateKey, createPublicKey, randomUUID, sign, verify } from "node:crypto";
import { z } from "zod";
import {
	DEFAULT_STT_PACKAGES_2026,
	ModelManifestSlotEntrySchema,
	type ModelAvailabilityEntry,
	type ModelAvailabilityStatus,
	type ModelAvailabilitySummary,
	type ModelEndpointDescriptor,
	type ModelManifestSyncSource,
	type ModelRouteSlotKind,
	type ModelUnavailableReason,
} from "@dental/shared";
import {
	ModelCapabilitiesEntrySchema,
	ModelManifestV2Schema,
	ModelPricingKopecksEntrySchema,
	canonicalizeManifestJson,
	type ModelCapabilitiesEntry,
	type ModelPricingKopecksEntry,
} from "@dental/shared/ai";
import { BoundedTtlMap } from "../lib/boundedTtlMap.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import {
	AiPrivacyBlockedError,
	isRfOrLocalAiTarget,
	isRfOrLocalUrl,
	registerSealedRelayUrl,
	type AiPrivacyMode,
} from "./privacy/aiPrivacyFirewall.js";
import { AiByokKeyRequiredError } from "./privacy/aiQuotaService.js";

const logger = createApiLogger("modelManifestV2");

export const modelPricingKopecksEntrySchema = ModelPricingKopecksEntrySchema;

export type { ModelPricingKopecksEntry };

export const modelCapabilitiesEntrySchema = ModelCapabilitiesEntrySchema;

export type { ModelCapabilitiesEntry };

export const modelManifestSlotSchema = ModelManifestSlotEntrySchema;

export const modelManifestV2Schema = ModelManifestV2Schema;

export type ModelManifestV2 = z.infer<typeof modelManifestV2Schema>;
export type ModelManifestSlotKey = keyof ModelManifestV2["slots"];

/**
 * Canonical server-side seed pricing table in kopecks per 1M tokens.
 * Live manifests can override or extend any entry via `pricingKopecksPer1M`.
 */
export const SEED_MODEL_PRICING_KOPECKS_PER_1M: Readonly<Record<string, ModelPricingKopecksEntry>> =
	Object.freeze({
		ollama: { inputPer1M: 0, cachedInputPer1M: 0, outputPer1M: 0 },
		local_ollama: { inputPer1M: 0, cachedInputPer1M: 0, outputPer1M: 0 },
		"flash-lite": { inputPer1M: 800, cachedInputPer1M: 80, outputPer1M: 3200 },
		"deepseek-v4.1-flash-1214": { inputPer1M: 1500, cachedInputPer1M: 30, outputPer1M: 6000 },
		"deepseek-v4.1-flash": { inputPer1M: 1500, cachedInputPer1M: 30, outputPer1M: 6000 },
		"deepseek-v4-pro": { inputPer1M: 4000, cachedInputPer1M: 400, outputPer1M: 16000 },
		"deepseek-v4-flash": { inputPer1M: 1500, cachedInputPer1M: 75, outputPer1M: 6000 },
		"deepseek-v4": { inputPer1M: 3500, cachedInputPer1M: 350, outputPer1M: 14000 },
		deepseek: { inputPer1M: 2700, cachedInputPer1M: 270, outputPer1M: 11000 },
		"gemini-4-argon": { inputPer1M: 2500, cachedInputPer1M: 250, outputPer1M: 10000 },
		"gemini-4-hydrogen": { inputPer1M: 2000, cachedInputPer1M: 200, outputPer1M: 8000 },
		"gemini-4-carbon": { inputPer1M: 5000, cachedInputPer1M: 500, outputPer1M: 25000 },
		"gemini-4-neon": { inputPer1M: 12500, cachedInputPer1M: 1250, outputPer1M: 100000 },
		"gemini-3.8-flash": { inputPer1M: 2500, cachedInputPer1M: 250, outputPer1M: 10000 },
		"gemini-3.6-pro": { inputPer1M: 12500, cachedInputPer1M: 1250, outputPer1M: 100000 },
		"gemini-3.6-flash": { inputPer1M: 2500, cachedInputPer1M: 250, outputPer1M: 10000 },
		"gemini-3.5-flash": { inputPer1M: 2500, cachedInputPer1M: 250, outputPer1M: 10000 },
		"gemini-2.5-flash": { inputPer1M: 2000, cachedInputPer1M: 200, outputPer1M: 8000 },
		"gemini-2.5-pro": { inputPer1M: 12500, cachedInputPer1M: 1250, outputPer1M: 100000 },
		"claude-5.6-opus": { inputPer1M: 50000, cachedInputPer1M: 5000, outputPer1M: 250000 },
		"claude-5.6-sonnet": { inputPer1M: 30000, cachedInputPer1M: 3000, outputPer1M: 150000 },
		"claude-5.5-haiku": { inputPer1M: 8000, cachedInputPer1M: 800, outputPer1M: 40000 },
		"claude-3-5-sonnet": { inputPer1M: 30000, cachedInputPer1M: 3000, outputPer1M: 150000 },
		claude: { inputPer1M: 30000, cachedInputPer1M: 3000, outputPer1M: 150000 },
		"gpt-6-mini": { inputPer1M: 4000, cachedInputPer1M: 400, outputPer1M: 16000 },
		"gpt-6": { inputPer1M: 30000, cachedInputPer1M: 3000, outputPer1M: 150000 },
		"gpt-5": { inputPer1M: 25000, cachedInputPer1M: 2500, outputPer1M: 125000 },
		o1: { inputPer1M: 150000, cachedInputPer1M: 75000, outputPer1M: 600000 },
		o3: { inputPer1M: 100000, cachedInputPer1M: 25000, outputPer1M: 400000 },
		o4: { inputPer1M: 15000, cachedInputPer1M: 3750, outputPer1M: 60000 },
		"gpt-4o-mini": { inputPer1M: 1500, cachedInputPer1M: 750, outputPer1M: 6000 },
		"gpt-4o": { inputPer1M: 25000, cachedInputPer1M: 12500, outputPer1M: 100000 },
		"qwen4-max": { inputPer1M: 6000, cachedInputPer1M: 600, outputPer1M: 24000 },
		"qwen3.8-27b": { inputPer1M: 1200, cachedInputPer1M: 120, outputPer1M: 4800 },
		"qwen3.8-flash": { inputPer1M: 1000, cachedInputPer1M: 100, outputPer1M: 4000 },
		"qwen3.7-plus": { inputPer1M: 3000, cachedInputPer1M: 300, outputPer1M: 12000 },
		"glm-5.3": { inputPer1M: 2000, cachedInputPer1M: 200, outputPer1M: 8000 },
		"minimax-m3.1-flash": { inputPer1M: 1200, cachedInputPer1M: 120, outputPer1M: 4800 },
		qwen: { inputPer1M: 1000, cachedInputPer1M: 100, outputPer1M: 3000 },
		llama: { inputPer1M: 1000, cachedInputPer1M: 200, outputPer1M: 3000 },
		"gigachat-2": { inputPer1M: 10000, cachedInputPer1M: 2000, outputPer1M: 10000 },
		gigachat: { inputPer1M: 10000, cachedInputPer1M: 2000, outputPer1M: 10000 },
		"yandexgpt-5": { inputPer1M: 12000, cachedInputPer1M: 2400, outputPer1M: 12000 },
		yandex: { inputPer1M: 12000, cachedInputPer1M: 2400, outputPer1M: 12000 },
	});

export const SEED_DECISION_MODELS: readonly string[] = Object.freeze([
	"gemini-decision-2",
	"gemini-decision-1",
]);

export const SEED_MODEL_MANIFEST_V2: ModelManifestV2 = Object.freeze({
	manifestVersion: 2,
	manifestSeq: 1,
	issuedAtIso: "2026-12-01T00:00:00.000Z",
	serverNowIso: null,
	expiresAtIso: null,
	sealedRelayBaseUrl: "https://relay.dentecrm.ru/ai-gateway/v1",
	rfRelayBaseUrl: "https://relay.dentecrm.ru/rf-gateway/v1",
	endpoints: [
		{
			id: "sealed-global",
			baseUrl: "https://relay.dentecrm.ru/ai-gateway/v1",
			rfCompliant: false,
			requiresSealedRelay: true,
			region: "global" as const,
		},
		{
			id: "sealed-rf",
			baseUrl: "https://relay.dentecrm.ru/rf-gateway/v1",
			rfCompliant: true,
			requiresSealedRelay: true,
			region: "rf" as const,
		},
	],
	sttPackages: [...DEFAULT_STT_PACKAGES_2026],
	thirdPartyStt: {
		groq_whisper: "whisper-large-v3-turbo",
		openai_transcribe: "gpt-4o-mini-transcribe",
		deepgram_streaming: "nova-3",
		cloudflare_whisper: "@cf/openai/whisper",
	},
	providerDefaults: {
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
	},
	decisionModels: [...SEED_DECISION_MODELS],
	modelProviders: {
		"vertex_ai/gemini-3.5-flash-lite": "cloptima",
		"gemini-4-argon": "cloptima",
		"gemini-3.7-flash": "cloptima",
		"gemini-3.1-pro-preview": "cloptima",
		"gemini-2.5-flash-image": "cloptima",
		"gemini-3.5-transcribe-live": "cloptima",
		"gemini-3.5-transcribe": "cloptima",
		"qwen/qwen3.8-27b": "modular",
		"zai-org/glm-5.3": "modular",
		"minimaxai/minimax-m3.1-flash": "modular",
		// Keep "deepseek/deepseek-v4.1-flash-1214" out of seed modelProviders:
		// clinicalModelRouter routes deepseek/* to "dl_new" (relay dl_new -> modular failover)
		// while isModularModel() maps deepseek/* to "modular" for isolated key-pool resolution.
	},
	pricingKopecksPer1M: SEED_MODEL_PRICING_KOPECKS_PER_1M,
	slots: {
		chairside_fast: {
			models: [
				"deepseek-v4.1-flash",
				"deepseek/deepseek-v4.1-flash-1214",
				"openai/gpt-oss-120b",
				"qwen/qwen3.8-27b",
				"vertex_ai/gemini-3.5-flash-lite",
				"gemini-3.5-flash-lite",
				"gemini-3.1-flash-lite",
			],
			provider: "agentrouter",
			maxOutputTokens: 4096,
		},
		clinical_reasoning: {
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
			provider: "agentrouter",
			maxOutputTokens: 8192,
		},
		clinical_vision: {
			models: [
				"gemini-3.6-flash",
				"gpt-6.2-sol",
				"gemini-4-neon",
				"gemini-3.7-flash",
				"gemini-3.5-flash",
				"gemini-3.8-flash",
				"gemini-3.5-flash-lite",
				"gemini-3.1-flash-lite",
			],
			provider: "gemini",
			maxOutputTokens: 4096,
		},
		flagship_vision_critic: {
			models: [
				"gpt-6.2-sol",
				"gemini-3.6-flash",
				"gemini-4-carbon",
				"gemini-4-argon",
				"gemini-3.1-pro-preview",
				"gemini-2.5-pro",
				"gemini-2.5-flash",
			],
			provider: "gemini",
			maxOutputTokens: 4096,
		},
		photo_triage_vision: {
			models: [
				"gemini-3.6-flash",
				"gpt-6.2-sol",
				"gemini-3.7-flash",
				"gemini-2.5-flash-image",
				"qwen2.5-vl:7b",
			],
			provider: "gemini",
			maxOutputTokens: 1024,
		},
		rf_chairside_fast: {
			models: ["yandexgpt-lite", "GigaChat-2"],
			provider: "yandexgpt",
			maxOutputTokens: 4096,
		},
		rf_clinical_vision: {
			models: ["GigaChat-2-Max", "qwen2.5-vl:7b"],
			provider: "gigachat",
			maxOutputTokens: 4096,
		},
		stt_cloud_live: {
			models: [
				"gemini-transcribe-live-1",
				"gemini-transcribe-1",
				"gemini-3.5-transcribe-live",
				"gemini-3.5-transcribe",
				"gemini-3.8-flash",
				"gemini-2.5-flash",
			],
			provider: "gemini",
			maxOutputTokens: 2048,
		},
		stt_local_on_device: {
			models: [
				"silero-vad-v5",
				"gigaam-v3-e2e-ctc-int8",
				"gigaam-v4-zapformer-int8",
				"moonshine-v2-intl-int8",
				"sensevoice-small-int8",
				"nvidia-parakeet-tdt-v3-int8",
				"whisper-large-v3-turbo-int8",
			],
			provider: "on_device_stt",
			maxOutputTokens: 2048,
		},
		tts_cloud: {
			models: [
				"gemini-3.8-flash-tts",
				"gemini-3.8-flash-lite-tts",
				"gemini-3.1-flash-tts-preview",
				"gemini-2.5-flash-preview-tts",
			],
			provider: "gemini",
			maxOutputTokens: 4096,
		},
		stt_live_translate: {
			models: ["gemini-3.5-live-translate-preview"],
			provider: "gemini",
			maxOutputTokens: 2048,
		},
	},
});

const manifestCache = new BoundedTtlMap<string, ModelManifestV2>({
	maxEntries: 8,
	ttlMs: 6 * 60 * 60_000,
});

const DEFAULT_MANIFEST_CACHE_KEY = "active_manifest_v2";
const manifestHashCache = new BoundedTtlMap<string, string>({
	maxEntries: 8,
	ttlMs: 6 * 60 * 60_000,
});

function canonicalManifestPayload(manifest: Record<string, unknown>): string {
	return canonicalizeManifestJson(manifest);
}

function legacyUnsortedManifestPayload(manifest: Record<string, unknown>): string {
	const { ed25519SignatureBase64: _sig, ...unsigned } = manifest;
	return JSON.stringify(unsigned);
}

function computeCanonicalManifestSha256(manifest: ModelManifestV2): string {
	return createHash("sha256")
		.update(canonicalManifestPayload({ ...manifest }), "utf8")
		.digest("hex");
}

export function verifyModelManifestV2Signature(
	manifest: ModelManifestV2,
	publicKeyPem?: string | undefined,
	rawCandidate?: unknown,
): boolean {
	if (!publicKeyPem) {
		// Fail closed (F27/MP-6): without a configured public key there is no way to
		// prove authenticity — the signature must NOT be treated as verified.
		return false;
	}
	if (!manifest.ed25519SignatureBase64) {
		return false;
	}
	try {
		const pubKey = createPublicKey(publicKeyPem);
		const sigBytes = Buffer.from(manifest.ed25519SignatureBase64, "base64");
		if (rawCandidate && typeof rawCandidate === "object" && !Array.isArray(rawCandidate)) {
			const rawRecord = { ...rawCandidate };
			const sortedRawBytes = Buffer.from(canonicalManifestPayload(rawRecord), "utf8");
			if (verify(null, sortedRawBytes, pubKey, sigBytes)) {
				return true;
			}
			// Backwards compatibility for signed wire payloads emitted before recursive key sorting
			// (e.g. cloud-relay manifestSigner). Still cryptographically authenticates exact received bytes.
			const legacyRawBytes = Buffer.from(legacyUnsortedManifestPayload(rawRecord), "utf8");
			if (verify(null, legacyRawBytes, pubKey, sigBytes)) {
				return true;
			}
		}
		const sortedManifestBytes = Buffer.from(canonicalManifestPayload({ ...manifest }), "utf8");
		if (verify(null, sortedManifestBytes, pubKey, sigBytes)) {
			return true;
		}
		const legacyManifestBytes = Buffer.from(legacyUnsortedManifestPayload({ ...manifest }), "utf8");
		return verify(null, legacyManifestBytes, pubKey, sigBytes);
	} catch (err: unknown) {
		// Fail closed on malformed keys/signatures
		logger.warn(
			{ err: safeLogError(err) },
			"Model manifest v2 signature verification failed closed on malformed key or signature",
		);
		return false;
	}
}

export function applyModelManifestV2(
	rawManifest: unknown,
	options?: {
		readonly publicKeyPem?: string | undefined;
		readonly requireSignature?: boolean | undefined;
		readonly clockOffsetMs?: number | undefined;
		readonly nowMs?: number | undefined;
	},
): ModelManifestV2 {
	const parsed = modelManifestV2Schema.parse(rawManifest);
	const mustVerify = Boolean(options?.publicKeyPem || options?.requireSignature);
	if (options?.requireSignature && !parsed.ed25519SignatureBase64) {
		throw new Error("MANIFEST_SIGNATURE_REQUIRED");
	}
	const signatureVerified = mustVerify
		? verifyModelManifestV2Signature(parsed, options?.publicKeyPem, rawManifest)
		: false;
	if (mustVerify && !signatureVerified) {
		throw new Error("MANIFEST_SIGNATURE_INVALID");
	}
	const cachedActive = manifestCache.get(DEFAULT_MANIFEST_CACHE_KEY);
	const current = cachedActive ?? SEED_MODEL_MANIFEST_V2;
	const nextHash = computeCanonicalManifestSha256(parsed);
	if (parsed.manifestSeq < current.manifestSeq) {
		throw new Error(
			`MANIFEST_ROLLBACK_BLOCKED: seq ${parsed.manifestSeq} < active ${current.manifestSeq}`,
		);
	}
	if (cachedActive && parsed.manifestSeq === cachedActive.manifestSeq) {
		const activeHash =
			manifestHashCache.get(DEFAULT_MANIFEST_CACHE_KEY) ??
			computeCanonicalManifestSha256(cachedActive);
		if (nextHash !== activeHash) {
			throw new Error(
				`MANIFEST_ROLLBACK_BLOCKED: same seq ${parsed.manifestSeq} with conflicting payload hash`,
			);
		}
	}
	if (parsed.expiresAtIso) {
		const expiresMs = Date.parse(parsed.expiresAtIso);
		const computedSkewMs =
			options?.clockOffsetMs ??
			(parsed.serverNowIso ? Date.parse(parsed.serverNowIso) - (options?.nowMs ?? Date.now()) : 0);
		const effectiveNowMs = (options?.nowMs ?? Date.now()) + (Number.isFinite(computedSkewMs) ? computedSkewMs : 0);
		if (Number.isFinite(expiresMs) && expiresMs < effectiveNowMs) {
			throw new Error(`MANIFEST_EXPIRED: expiresAt=${parsed.expiresAtIso}`);
		}
	}
	manifestCache.set(DEFAULT_MANIFEST_CACHE_KEY, parsed);
	manifestHashCache.set(DEFAULT_MANIFEST_CACHE_KEY, nextHash);
	if (signatureVerified) {
		registerSealedRelayUrl(parsed.sealedRelayBaseUrl);
		registerSealedRelayUrl(parsed.rfRelayBaseUrl);
	}
	return parsed;
}

export const SHARED_MODEL_POOL_SCOPE = "shared_pool";

function normalizeOutcomeOrgScope(orgScope?: string | null | undefined): string {
	const trimmed = orgScope?.trim();
	return trimmed && trimmed.length > 0 ? trimmed : SHARED_MODEL_POOL_SCOPE;
}

interface RecordedModelOutcome {
	readonly orgScope: string;
	readonly slot: ModelRouteSlotKind;
	readonly modelId: string;
	readonly provider: string;
	readonly status: ModelAvailabilityStatus;
	readonly reason: ModelUnavailableReason;
	readonly httpStatus: number | null;
	readonly lastCheckedAt: string;
	readonly lastSuccessAt: string | null;
	readonly consecutiveFailures: number;
	readonly coolingDownUntil: string | null;
	readonly fallbackActive: boolean;
	readonly fallbackModelId: string | null;
	readonly endpointHost: string | null;
	readonly adminDetail: string | null;
}

const modelOutcomesCache = new BoundedTtlMap<string, RecordedModelOutcome>({
	maxEntries: 512,
	ttlMs: 12 * 60 * 60_000,
});

function outcomeKey(
	slot: ModelRouteSlotKind,
	modelId: string,
	orgScope?: string | null | undefined,
): string {
	return `${normalizeOutcomeOrgScope(orgScope)}::${slot}::${modelId}`;
}

function getScopedOutcome(
	slot: ModelRouteSlotKind,
	modelId: string,
	orgScope?: string | null | undefined,
): RecordedModelOutcome | undefined {
	const scoped = normalizeOutcomeOrgScope(orgScope);
	const exact = modelOutcomesCache.get(outcomeKey(slot, modelId, scoped));
	if (exact) return exact;
	if (scoped !== SHARED_MODEL_POOL_SCOPE) {
		return modelOutcomesCache.get(outcomeKey(slot, modelId, SHARED_MODEL_POOL_SCOPE));
	}
	return undefined;
}

export function classifyHttpFailureReason(
	httpStatus: number | null | undefined,
	explicitReason?: ModelUnavailableReason | undefined,
): ModelUnavailableReason {
	if (explicitReason && explicitReason !== "none") {
		return explicitReason;
	}
	if (httpStatus === 404 || httpStatus === 410) return "deprecated_404_410";
	if (httpStatus === 429) return "rate_limited_429";
	if (httpStatus === 402) return "quota_exhausted_402";
	if (httpStatus === 401 || httpStatus === 403) return "key_invalid_401";
	if (typeof httpStatus === "number" && httpStatus >= 500) return "provider_5xx";
	if (httpStatus === 0 || httpStatus === null || httpStatus === undefined) {
		return "offline";
	}
	return "provider_5xx";
}

function buildClinicianMessageForStatus(
	status: ModelAvailabilityStatus,
	reason: ModelUnavailableReason,
	fallbackActive: boolean,
): string {
	if (status === "ready") {
		return "Работает в штатном режиме";
	}
	if (status === "offline_cached") {
		return "Нет сети — используется локальный режим и сохранённая конфигурация";
	}
	if (reason === "rf_only_blocked") {
		return "Отключено политикой защиты данных клиники";
	}
	if (reason === "deprecated_404_410") {
		return fallbackActive
			? "Модель снята с поддержки или недоступна — работает резервная модель"
			: "Модель снята с поддержки или недоступна";
	}
	if (reason === "rate_limited_429" || reason === "quota_exhausted_402") {
		return fallbackActive
			? "Временное ограничение провайдера — работает резервная модель"
			: "Исчерпан лимит провайдера — обратитесь к администратору";
	}
	if (reason === "key_invalid_401") {
		return "Требуется проверка ключа доступа в настройках";
	}
	if (reason === "not_downloaded") {
		return "Локальные веса не загружены на устройство";
	}
	return fallbackActive
		? "Основная модель временно недоступна — работает резервная модель"
		: "Модель временно недоступна";
}

function safeHostFromUrl(url: string | null | undefined): string | null {
	if (!url || !URL.canParse(url)) return null;
	return new URL(url).host;
}

export function recordModelCallOutcome(input: {
	readonly slot?: ModelRouteSlotKind | undefined;
	readonly modelId: string;
	readonly provider: string;
	readonly ok: boolean;
	readonly httpStatus?: number | null | undefined;
	readonly reason?: ModelUnavailableReason | undefined;
	readonly detail?: string | null | undefined;
	readonly fallbackModelId?: string | null | undefined;
	readonly endpointUrl?: string | null | undefined;
	readonly coolingDownUntilIso?: string | null | undefined;
	readonly orgScope?: string | null | undefined;
	readonly isByok?: boolean | undefined;
}): void {
	// Never write clinic BYOK failures/outcomes into the shared modelOutcomesCache
	// (avoids poisoning server-managed routing and other clinics).
	if (input.isByok === true) {
		return;
	}
	const slot: ModelRouteSlotKind = input.slot ?? "clinical_vision";
	const orgScope = normalizeOutcomeOrgScope(input.orgScope);
	const key = outcomeKey(slot, input.modelId, orgScope);
	const prev = modelOutcomesCache.get(key);
	const nowIso = new Date().toISOString();

	if (input.ok) {
		modelOutcomesCache.set(key, {
			orgScope,
			slot,
			modelId: input.modelId,
			provider: input.provider,
			status: "ready",
			reason: "none",
			httpStatus: input.httpStatus ?? 200,
			lastCheckedAt: nowIso,
			lastSuccessAt: nowIso,
			consecutiveFailures: 0,
			coolingDownUntil: null,
			fallbackActive: false,
			fallbackModelId: null,
			endpointHost: safeHostFromUrl(input.endpointUrl) ?? prev?.endpointHost ?? null,
			adminDetail: input.detail ?? null,
		});
		return;
	}

	const reason = classifyHttpFailureReason(input.httpStatus, input.reason);
	const status: ModelAvailabilityStatus =
		reason === "offline"
			? "offline_cached"
			: reason === "rate_limited_429" || reason === "provider_5xx"
				? "degraded"
				: "unavailable";
	const defaultCooldownMs =
		reason === "rate_limited_429"
			? 60_000
			: reason === "provider_5xx"
				? 90_000
				: 0;
	const coolingDownUntilIso =
		input.coolingDownUntilIso ??
		(defaultCooldownMs > 0
			? new Date(Date.now() + defaultCooldownMs).toISOString()
			: null);

	modelOutcomesCache.set(key, {
		orgScope,
		slot,
		modelId: input.modelId,
		provider: input.provider,
		status,
		reason,
		httpStatus: input.httpStatus ?? null,
		lastCheckedAt: nowIso,
		lastSuccessAt: prev?.lastSuccessAt ?? null,
		consecutiveFailures: (prev?.consecutiveFailures ?? 0) + 1,
		coolingDownUntil: coolingDownUntilIso,
		fallbackActive: Boolean(input.fallbackModelId),
		fallbackModelId: input.fallbackModelId ?? null,
		endpointHost: safeHostFromUrl(input.endpointUrl) ?? prev?.endpointHost ?? null,
		adminDetail: input.detail ?? (input.httpStatus ? `HTTP ${input.httpStatus} (${reason})` : reason),
	});
}

export function resetModelAvailabilityOutcomes(): void {
	modelOutcomesCache.clear();
}

export function isRecordedModelUnavailable(
	slot: ModelRouteSlotKind,
	modelId: string,
	orgScope?: string | null | undefined,
): boolean {
	const rec = getScopedOutcome(slot, modelId, orgScope);
	if (!rec) return false;
	if (rec.reason === "deprecated_404_410" || rec.status === "unavailable") {
		return true;
	}
	if (rec.coolingDownUntil) {
		const until = Date.parse(rec.coolingDownUntil);
		if (Number.isFinite(until) && until > Date.now()) {
			return true;
		}
	}
	return false;
}

export function buildModelAvailabilitySummary(input: {
	readonly orgScope?: string | null | undefined;
	readonly privacyMode?: AiPrivacyMode | undefined;
	readonly onlineState?: "online" | "offline" | "degraded" | undefined;
	readonly syncSource?: ModelManifestSyncSource | undefined;
	readonly lastSyncedAt?: string | null | undefined;
	readonly clockOffsetMs?: number | undefined;
	readonly signatureVerified?: boolean | undefined;
	readonly sealedKeysConfigured?: boolean | undefined;
	readonly byokKeysConfigured?: boolean | undefined;
	readonly warnings?: readonly string[] | undefined;
	readonly sttLocalReadyModels?: readonly string[] | undefined;
}): ModelAvailabilitySummary {
	const manifest = getActiveModelManifestV2();
	const onlineState = input.onlineState ?? "online";
	const privacyMode = input.privacyMode ?? "anonymized_cloud";

	const slotEntries: Array<{
		readonly slot: ModelRouteSlotKind;
		readonly def: ModelManifestV2["slots"][ModelManifestSlotKey];
		readonly rfCompliant: boolean;
	}> = [
		{ slot: "chairside_fast", def: manifest.slots.chairside_fast, rfCompliant: false },
		{ slot: "clinical_reasoning", def: manifest.slots.clinical_reasoning, rfCompliant: false },
		{ slot: "clinical_vision", def: manifest.slots.clinical_vision, rfCompliant: false },
		{ slot: "flagship_vision_critic", def: manifest.slots.flagship_vision_critic, rfCompliant: false },
		{
			slot: "photo_triage_vision",
			def: manifest.slots.photo_triage_vision ?? SEED_MODEL_MANIFEST_V2.slots.photo_triage_vision,
			rfCompliant: false,
		},
		{ slot: "rf_chairside_fast", def: manifest.slots.rf_chairside_fast, rfCompliant: true },
		{ slot: "rf_clinical_vision", def: manifest.slots.rf_clinical_vision, rfCompliant: true },
		{
			slot: "stt_cloud_live",
			def: manifest.slots.stt_cloud_live ?? SEED_MODEL_MANIFEST_V2.slots.stt_cloud_live,
			rfCompliant: false,
		},
		{
			slot: "stt_local_on_device",
			def: manifest.slots.stt_local_on_device ?? SEED_MODEL_MANIFEST_V2.slots.stt_local_on_device,
			rfCompliant: true,
		},
		{
			slot: "tts_cloud",
			def: manifest.slots.tts_cloud ?? SEED_MODEL_MANIFEST_V2.slots.tts_cloud,
			rfCompliant: false,
		},
		{
			slot: "stt_live_translate",
			def: manifest.slots.stt_live_translate ?? SEED_MODEL_MANIFEST_V2.slots.stt_live_translate,
			rfCompliant: false,
		},
	];

	const activeSlots: ModelAvailabilityEntry[] = [];
	const unavailableModels: ModelAvailabilityEntry[] = [];
	const seenUnavailable = new Set<string>();

	const defaultEndpoints: ModelEndpointDescriptor[] = manifest.endpoints ?? [
		{
			id: "sealed-global",
			baseUrl: manifest.sealedRelayBaseUrl ?? "https://relay.dentecrm.ru/ai-gateway/v1",
			rfCompliant: false,
			requiresSealedRelay: true,
			region: "global",
		},
		{
			id: "sealed-rf",
			baseUrl: manifest.rfRelayBaseUrl ?? "https://relay.dentecrm.ru/rf-gateway/v1",
			rfCompliant: true,
			requiresSealedRelay: true,
			region: "rf",
		},
	];

	for (const item of slotEntries) {
		if (!item.def) continue;
		const deprecatedSet = new Set(item.def.deprecatedModels ?? []);
		const isLocalSlot = item.slot === "stt_local_on_device";

		let chosenPrimaryEntry: ModelAvailabilityEntry | null = null;
		let firstEntry: ModelAvailabilityEntry | null = null;

		for (let idx = 0; idx < item.def.models.length; idx++) {
			const modelId = item.def.models[idx];
			if (!modelId) continue;

			const recorded = getScopedOutcome(item.slot, modelId, input.orgScope);
			const nextHealthyFallback =
				item.def.models.find(
					(candidate, cIdx) =>
						cIdx !== idx &&
						!deprecatedSet.has(candidate) &&
						!isRecordedModelUnavailable(item.slot, candidate, input.orgScope),
				) ?? null;

			let status: ModelAvailabilityStatus = recorded?.status ?? "ready";
			let reason: ModelUnavailableReason = recorded?.reason ?? "none";
			let httpStatus: number | null = recorded?.httpStatus ?? null;
			let adminDetail: string | null = recorded?.adminDetail ?? null;

			if (deprecatedSet.has(modelId)) {
				status = "unavailable";
				reason = "deprecated_404_410";
				httpStatus = httpStatus ?? 410;
				adminDetail = adminDetail ?? "Marked deprecated in active ModelManifestV2";
			} else if (privacyMode === "disabled" && !isLocalSlot) {
				status = "unavailable";
				reason = "rf_only_blocked";
				adminDetail = "Disabled by clinic privacy policy (disabled)";
			} else if (privacyMode === "rf_only" && !item.rfCompliant) {
				status = "unavailable";
				reason = "rf_only_blocked";
				adminDetail = "Blocked in 152-FZ rf_only privacy mode";
			} else if (isLocalSlot) {
				const localReady = new Set(input.sttLocalReadyModels ?? []);
				if (localReady.size === 0) {
					status = "unavailable";
					reason = "not_downloaded";
					adminDetail = "On-device STT weights not downloaded yet";
				} else if (!localReady.has(modelId)) {
					status = "unavailable";
					reason = "not_downloaded";
					adminDetail = `Model ${modelId} not downloaded locally`;
				} else {
					status = "ready";
					reason = "none";
				}
			} else if (onlineState === "offline" && (!recorded || recorded.status === "ready")) {
				status = "offline_cached";
				reason = "offline";
				adminDetail = "No internet connectivity; using cached manifest/local fallback";
			}

			const fallbackActive =
				status !== "ready" && nextHealthyFallback !== null;
			const entry: ModelAvailabilityEntry = {
				slot: item.slot,
				modelId,
				provider: item.def.provider,
				status,
				reason,
				httpStatus,
				lastCheckedAt: recorded?.lastCheckedAt ?? input.lastSyncedAt ?? null,
				lastSuccessAt: recorded?.lastSuccessAt ?? null,
				consecutiveFailures: recorded?.consecutiveFailures ?? 0,
				coolingDownUntil: recorded?.coolingDownUntil ?? null,
				fallbackActive,
				fallbackModelId: fallbackActive ? nextHealthyFallback : recorded?.fallbackModelId ?? null,
				endpointHost:
					recorded?.endpointHost ??
					safeHostFromUrl(
						item.rfCompliant
							? manifest.rfRelayBaseUrl
							: manifest.sealedRelayBaseUrl,
					),
				userMessageRu: buildClinicianMessageForStatus(status, reason, fallbackActive),
				adminDetail,
			};

			if (firstEntry === null) {
				firstEntry = entry;
			}
			if (chosenPrimaryEntry === null && status === "ready") {
				chosenPrimaryEntry = entry;
			}

			if (status !== "ready") {
				const dedupeKey = `${item.slot}::${modelId}`;
				if (!seenUnavailable.has(dedupeKey)) {
					seenUnavailable.add(dedupeKey);
					unavailableModels.push(entry);
				}
			}
		}

		const slotPrimary = chosenPrimaryEntry ?? firstEntry;
		if (slotPrimary) {
			activeSlots.push(slotPrimary);
		}
	}

	return {
		manifestVersion: `v${manifest.manifestVersion}`,
		manifestSeq: manifest.manifestSeq,
		manifestUpdatedAt: manifest.issuedAtIso,
		lastSyncedAt: input.lastSyncedAt ?? null,
		syncSource: input.syncSource ?? "seed_fallback",
		onlineState,
		clockOffsetMs: Math.trunc(input.clockOffsetMs ?? 0),
		signatureVerified: input.signatureVerified ?? false,
		sealedKeysConfigured: input.sealedKeysConfigured ?? false,
		byokKeysConfigured: input.byokKeysConfigured ?? false,
		sealedRelayBaseUrl:
			manifest.sealedRelayBaseUrl ?? "https://relay.dentecrm.ru/ai-gateway/v1",
		rfRelayBaseUrl:
			manifest.rfRelayBaseUrl ?? "https://relay.dentecrm.ru/rf-gateway/v1",
		endpoints: defaultEndpoints,
		activeSlots,
		unavailableModels,
		warnings: [...(input.warnings ?? [])],
	};
}

export function getActiveModelManifestV2(): ModelManifestV2 {
	return manifestCache.get(DEFAULT_MANIFEST_CACHE_KEY) ?? SEED_MODEL_MANIFEST_V2;
}

const LIVE_STT_MODEL_ID_RE = /-live(?:-|$)/i;

/**
 * Resolves the active batch STT model from `ModelManifestV2.slots.stt_cloud_live`,
 * skipping deprecated and live-BiDi models so callers avoid hardcoding model IDs.
 */
export function resolveActiveBatchSttModel(
	manifest?: ModelManifestV2 | undefined,
): string {
	const active = manifest ?? getActiveModelManifestV2();
	const slot = active.slots.stt_cloud_live ?? SEED_MODEL_MANIFEST_V2.slots.stt_cloud_live;
	const deprecated = new Set(slot?.deprecatedModels ?? []);
	const batchFromActive = slot?.models.find(
		(m) => !deprecated.has(m) && !LIVE_STT_MODEL_ID_RE.test(m),
	);
	if (batchFromActive) return batchFromActive;
	const seedBatch = SEED_MODEL_MANIFEST_V2.slots.stt_cloud_live?.models.find(
		(m) => !LIVE_STT_MODEL_ID_RE.test(m),
	);
	return seedBatch ?? "gemini-transcribe-1";
}

/**
 * Resolves the active Google Decisions API model cascade from `ModelManifestV2.decisionModels`,
 * falling back to `SEED_DECISION_MODELS` when omitted by older signed manifests.
 */
export function resolveActiveDecisionModels(
	manifest?: ModelManifestV2 | undefined,
): readonly string[] {
	const active = manifest ?? getActiveModelManifestV2();
	const configured = active.decisionModels?.filter((m) => m.trim().length > 0);
	if (configured && configured.length > 0) {
		return configured;
	}
	return SEED_MODEL_MANIFEST_V2.decisionModels ?? SEED_DECISION_MODELS;
}

/**
 * Resolves an explicit provider override declared in `ModelManifestV2.modelProviders`.
 * Checks exact lowercase match first, then vendor-stripped suffix after `/`.
 */
export function resolveModelProviderFromManifest(
	modelId: string,
	manifest?: ModelManifestV2 | undefined,
): string | null {
	const active = manifest ?? getActiveModelManifestV2();
	const table = active.modelProviders;
	if (!table) return null;
	const lower = modelId.trim().toLowerCase();
	if (!lower) return null;
	const stripped = lower.includes("/") ? (lower.split("/").pop() ?? lower) : lower;
	for (const [key, provider] of Object.entries(table)) {
		const normKey = key.trim().toLowerCase();
		const normProvider = provider.trim().toLowerCase();
		if (normKey && normProvider && (normKey === lower || normKey === stripped)) {
			return normProvider;
		}
	}
	return null;
}

/**
 * Resolves an explicit `forbidsTemperature` capability flag from `ModelManifestV2.modelCapabilities`.
 * Checks exact lowercase match first, then vendor-stripped suffix after `/`.
 * Returns `null` when the manifest does not declare a capability override for the model.
 */
export function resolveModelForbidsTemperatureFromManifest(
	modelId: string,
	manifest?: ModelManifestV2 | undefined,
): boolean | null {
	const active = manifest ?? getActiveModelManifestV2();
	const table = active.modelCapabilities;
	if (!table) return null;
	const lower = modelId.trim().toLowerCase();
	if (!lower) return null;
	const stripped = lower.includes("/") ? (lower.split("/").pop() ?? lower) : lower;
	let suffixMatch: boolean | null = null;
	for (const [key, caps] of Object.entries(table)) {
		if (typeof caps.forbidsTemperature !== "boolean") continue;
		const normKey = key.trim().toLowerCase();
		if (!normKey) continue;
		if (normKey === lower) {
			return caps.forbidsTemperature;
		}
		if (suffixMatch === null && normKey === stripped) {
			suffixMatch = caps.forbidsTemperature;
		}
	}
	return suffixMatch;
}

/**
 * Resolves a default RF/local model ID for a given provider from the active manifest RF slots.
 */
export function resolveDefaultRfModelFromManifest(
	provider: string,
	manifest?: ModelManifestV2 | undefined,
): string | null {
	const active = manifest ?? getActiveModelManifestV2();
	const normProv = provider.trim().toLowerCase();
	const slots = [active.slots.rf_chairside_fast, active.slots.rf_clinical_vision];
	for (const slot of slots) {
		if (!slot) continue;
		const deprecated = new Set(slot.deprecatedModels ?? []);
		for (const candidate of slot.models) {
			if (deprecated.has(candidate)) continue;
			const lower = candidate.toLowerCase();
			if (
				(normProv === "yandex" || normProv === "yandexgpt") &&
				lower.includes("yandex")
			) {
				return candidate;
			}
			if (normProv === "gigachat" && lower.includes("gigachat")) {
				return candidate;
			}
			if (
				(normProv === "ollama" || normProv === "local_ollama") &&
				!lower.includes("yandex") &&
				!lower.includes("gigachat")
			) {
				return candidate;
			}
		}
	}
	return null;
}

export function resetModelManifestV2Cache(): void {
	manifestCache.delete(DEFAULT_MANIFEST_CACHE_KEY);
	manifestHashCache.delete(DEFAULT_MANIFEST_CACHE_KEY);
}

export interface SealedAiGatewayRouteInput {
	readonly slot: ModelManifestSlotKey;
	readonly privacyMode: AiPrivacyMode;
	readonly routingMode: "server_managed" | "custom_byok";
	readonly orgScope?: string | null | undefined;
	readonly byokProvider?: string | undefined;
	readonly byokApiKey?: string | undefined;
	readonly byokModel?: string | undefined;
	readonly byokBaseUrl?: string | undefined;
	readonly sealedGatewayUrlOverride?: string | undefined;
	readonly isModelBanned?: ((model: string) => boolean) | undefined;
}

export interface SealedAiGatewayRouteDecision {
	readonly model: string;
	readonly provider: string;
	readonly baseUrl: string | undefined;
	readonly usedSealedRelay: boolean;
	readonly isByok: boolean;
	readonly manifestSeq: number;
}

export interface SealedAiGatewaySlotChainDecision {
	readonly models: readonly string[];
	readonly provider: string;
	readonly baseUrl: string | undefined;
	readonly usedSealedRelay: boolean;
	readonly isByok: boolean;
	readonly manifestSeq: number;
}

export function resolveSealedAiGatewaySlotChain(
	input: SealedAiGatewayRouteInput,
): SealedAiGatewaySlotChainDecision {
	const manifest = getActiveModelManifestV2();

	if (input.privacyMode === "disabled") {
		throw new AiPrivacyBlockedError(
			"AI_PRIVACY_DISABLED",
			"Внешние модели отключены политикой приватности клиники.",
			"disabled",
		);
	}

	if (input.routingMode === "custom_byok") {
		const normalizedProvider = (input.byokProvider || "openai").trim().toLowerCase();
		const isKeylessLocal =
			normalizedProvider === "ollama" || normalizedProvider === "local";
		const trimmedKey = input.byokApiKey?.trim() ?? "";

		if (!isKeylessLocal && trimmedKey.length === 0) {
			throw new AiByokKeyRequiredError();
		}

		if (
			input.privacyMode === "rf_only" &&
			(!isRfOrLocalAiTarget(normalizedProvider, input.byokBaseUrl) ||
				(input.byokBaseUrl !== undefined &&
					input.byokBaseUrl.trim().length > 0 &&
					!isRfOrLocalUrl(input.byokBaseUrl)))
		) {
			throw new AiPrivacyBlockedError(
				"AI_PRIVACY_RF_ONLY_BLOCKED",
				`BYOK-провайдер "${normalizedProvider}" заблокирован в режиме 152-ФЗ "rf_only": разрешены только провайдеры РФ и локальный контур.`,
				"rf_only",
				normalizedProvider,
			);
		}

		const fallbackSlot = manifest.slots[input.slot] ?? SEED_MODEL_MANIFEST_V2.slots[input.slot];
		const deprecatedSet = new Set(fallbackSlot?.deprecatedModels ?? []);
		const explicitByokModel = input.byokModel?.trim();
		const models = explicitByokModel
			? [explicitByokModel]
			: (fallbackSlot?.models ?? []).filter(
					(m) =>
						!deprecatedSet.has(m) &&
						!(input.isModelBanned?.(m) ?? false) &&
						!isRecordedModelUnavailable(input.slot, m, input.orgScope),
				);
		return {
			models,
			provider: normalizedProvider,
			baseUrl: input.byokBaseUrl?.trim() || undefined,
			usedSealedRelay: false,
			isByok: true,
			manifestSeq: manifest.manifestSeq,
		};
	}

	if (input.privacyMode === "rf_only") {
		const rfSlotKey: ModelManifestSlotKey =
			input.slot === "clinical_vision" ||
			input.slot === "flagship_vision_critic" ||
			input.slot === "photo_triage_vision"
				? "rf_clinical_vision"
				: "rf_chairside_fast";
		const rfSlot = manifest.slots[rfSlotKey] ?? SEED_MODEL_MANIFEST_V2.slots[rfSlotKey];
		const deprecatedSet = new Set(rfSlot?.deprecatedModels ?? []);
		const rfRelay =
			input.sealedGatewayUrlOverride?.trim() ||
			process.env.DENTE_RF_AI_GATEWAY_URL?.trim() ||
			process.env.DENTE_RF_GATEWAY_URL?.trim() ||
			manifest.rfRelayBaseUrl ||
			undefined;
		const models = (rfSlot?.models ?? []).filter(
			(m) =>
				!deprecatedSet.has(m) &&
				!(input.isModelBanned?.(m) ?? false) &&
				!isRecordedModelUnavailable(rfSlotKey, m, input.orgScope),
		);
		const provider = rfSlot?.provider ?? "";

		if (
			rfRelay &&
			(!isRfOrLocalUrl(rfRelay) || !isRfOrLocalAiTarget(provider || "yandexgpt", rfRelay))
		) {
			throw new AiPrivacyBlockedError(
				"AI_PRIVACY_RF_ONLY_BLOCKED",
				"В режиме 152-ФЗ rf_only запрещён failover за пределы РФ.",
				"rf_only",
				provider || "yandexgpt",
			);
		}

		return {
			models,
			provider,
			baseUrl: rfRelay,
			usedSealedRelay: Boolean(rfRelay),
			isByok: false,
			manifestSeq: manifest.manifestSeq,
		};
	}

	const slotDef = manifest.slots[input.slot] ?? SEED_MODEL_MANIFEST_V2.slots[input.slot];
	const deprecatedSet = new Set(slotDef?.deprecatedModels ?? []);
	const models = (slotDef?.models ?? []).filter(
		(m) =>
			!deprecatedSet.has(m) &&
			!(input.isModelBanned?.(m) ?? false) &&
			!isRecordedModelUnavailable(input.slot, m, input.orgScope),
	);
	const configuredSealedRelay =
		input.sealedGatewayUrlOverride?.trim() ||
		process.env.DENTE_AI_GATEWAY_URL?.trim() ||
		manifest.sealedRelayBaseUrl?.trim() ||
		undefined;

	return {
		models,
		provider: slotDef?.provider ?? "",
		baseUrl: configuredSealedRelay,
		usedSealedRelay: Boolean(configuredSealedRelay),
		isByok: false,
		manifestSeq: manifest.manifestSeq,
	};
}

export function resolveSealedAiGatewayRoute(
	input: SealedAiGatewayRouteInput,
): SealedAiGatewayRouteDecision {
	const manifest = getActiveModelManifestV2();

	if (input.privacyMode === "disabled") {
		throw new AiPrivacyBlockedError(
			"AI_PRIVACY_DISABLED",
			"Внешние модели отключены политикой приватности клиники.",
			"disabled",
		);
	}

	if (input.routingMode === "custom_byok") {
		const normalizedProvider = (input.byokProvider || "openai").trim().toLowerCase();
		const isKeylessLocal =
			normalizedProvider === "ollama" || normalizedProvider === "local";
		const trimmedKey = input.byokApiKey?.trim() ?? "";

		if (!isKeylessLocal && trimmedKey.length === 0) {
			throw new AiByokKeyRequiredError();
		}

		if (
			input.privacyMode === "rf_only" &&
			(!isRfOrLocalAiTarget(normalizedProvider, input.byokBaseUrl) ||
				(input.byokBaseUrl !== undefined &&
					input.byokBaseUrl.trim().length > 0 &&
					!isRfOrLocalUrl(input.byokBaseUrl)))
		) {
			throw new AiPrivacyBlockedError(
				"AI_PRIVACY_RF_ONLY_BLOCKED",
				`BYOK-провайдер "${normalizedProvider}" заблокирован в режиме 152-ФЗ "rf_only": разрешены только провайдеры РФ и локальный контур.`,
				"rf_only",
				normalizedProvider,
			);
		}

		const fallbackSlot = manifest.slots[input.slot] ?? SEED_MODEL_MANIFEST_V2.slots[input.slot];
		const slotDefaultModel = fallbackSlot?.models[0] ?? "";
		return {
			model: input.byokModel?.trim() || slotDefaultModel,
			provider: normalizedProvider,
			baseUrl: input.byokBaseUrl?.trim() || undefined,
			usedSealedRelay: false,
			isByok: true,
			manifestSeq: manifest.manifestSeq,
		};
	}

	// Server-managed routing strictly forbids foreign failover in rf_only mode.
	if (input.privacyMode === "rf_only") {
		const rfSlotKey: ModelManifestSlotKey =
			input.slot === "clinical_vision" ||
			input.slot === "flagship_vision_critic" ||
			input.slot === "photo_triage_vision"
				? "rf_clinical_vision"
				: "rf_chairside_fast";
		const rfSlot = manifest.slots[rfSlotKey] ?? SEED_MODEL_MANIFEST_V2.slots[rfSlotKey];
		const rfRelay =
			input.sealedGatewayUrlOverride?.trim() ||
			process.env.DENTE_RF_AI_GATEWAY_URL?.trim() ||
			process.env.DENTE_RF_GATEWAY_URL?.trim() ||
			manifest.rfRelayBaseUrl ||
			undefined;
		const rfProvider = rfSlot?.provider ?? "";

		if (
			rfRelay &&
			(!isRfOrLocalUrl(rfRelay) || !isRfOrLocalAiTarget(rfProvider || "yandexgpt", rfRelay))
		) {
			throw new AiPrivacyBlockedError(
				"AI_PRIVACY_RF_ONLY_BLOCKED",
				"В режиме 152-ФЗ rf_only запрещён failover за пределы РФ.",
				"rf_only",
				rfProvider || "yandexgpt",
			);
		}

		const deprecatedSet = new Set(rfSlot?.deprecatedModels ?? []);
		const model =
			rfSlot?.models.find(
				(m) =>
					!deprecatedSet.has(m) &&
					!(input.isModelBanned?.(m) ?? false) &&
					!isRecordedModelUnavailable(rfSlotKey, m, input.orgScope),
			) ?? "";

		return {
			model,
			provider: rfProvider,
			baseUrl: rfRelay,
			usedSealedRelay: Boolean(rfRelay),
			isByok: false,
			manifestSeq: manifest.manifestSeq,
		};
	}

	const slotDef = manifest.slots[input.slot] ?? SEED_MODEL_MANIFEST_V2.slots[input.slot];
	const deprecatedSet = new Set(slotDef?.deprecatedModels ?? []);
	const selectedModel =
		slotDef?.models.find(
			(m) =>
				!deprecatedSet.has(m) &&
				!(input.isModelBanned?.(m) ?? false) &&
				!isRecordedModelUnavailable(input.slot, m, input.orgScope),
		) ?? "";
	const configuredSealedRelay =
		input.sealedGatewayUrlOverride?.trim() ||
		process.env.DENTE_AI_GATEWAY_URL?.trim() ||
		manifest.sealedRelayBaseUrl?.trim() ||
		undefined;

	return {
		model: selectedModel,
		provider: slotDef?.provider ?? "",
		baseUrl: configuredSealedRelay,
		usedSealedRelay: Boolean(configuredSealedRelay),
		isByok: false,
		manifestSeq: manifest.manifestSeq,
	};
}

let cachedGatewayClockOffsetMs = 0;

export function getSealedAiGatewayClockOffsetMs(): number {
	return cachedGatewayClockOffsetMs;
}

export function resetSealedAiGatewayClockOffsetMs(): void {
	cachedGatewayClockOffsetMs = 0;
}

export interface SealedAiGatewaySignedRequestInput {
	readonly gatewayBaseUrl: string;
	readonly path: string;
	readonly method?: "POST" | "GET" | undefined;
	readonly licenseId: string;
	readonly privateKeyPem: string;
	readonly body: string | Uint8Array;
	readonly contentType?: string | undefined;
	readonly dataResidency?: "standard" | "rf_only" | undefined;
	readonly initialClockOffsetMs?: number | undefined;
	readonly nowFn?: (() => number) | undefined;
	readonly fetchFn?: typeof fetch | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly extraHeaders?: Record<string, string> | undefined;
}

export interface SealedAiGatewaySignedResponse {
	readonly response: Response;
	readonly attempts: number;
	readonly calibrated: boolean;
	readonly clockOffsetMs: number;
	readonly serverNowIso: string | null;
}

function buildSignedGatewayHeaders(input: {
	readonly method: string;
	readonly path: string;
	readonly licenseId: string;
	readonly privateKeyPem: string;
	readonly bodyBytes: Buffer;
	readonly timestampSec: number;
	readonly dataResidency?: "standard" | "rf_only" | undefined;
	readonly contentType: string;
}): Record<string, string> {
	const nonce = randomUUID();
	const bodySha256 = createHash("sha256").update(input.bodyBytes).digest("hex");
	const canonical = `${input.method.toUpperCase()}\n${input.path}\n${input.timestampSec}\n${nonce}\n${bodySha256}`;
	const privKey = createPrivateKey(input.privateKeyPem);
	const sigBase64 = sign(null, Buffer.from(canonical, "utf8"), privKey).toString("base64");
	const headers: Record<string, string> = {
		"Content-Type": input.contentType,
		"X-Dente-License-Id": input.licenseId,
		"X-Dente-Timestamp": String(input.timestampSec),
		"X-Dente-Nonce": nonce,
		"X-Dente-Signature": sigBase64,
	};
	if (input.dataResidency) {
		headers["X-Dente-Data-Residency"] = input.dataResidency;
	}
	return headers;
}

/**
 * Sends an Ed25519-signed request to Sealed AI Gateway with MINE-24 CMOS clock-skew
 * auto-calibration: on 401 CLOCK_SKEW_EXCEEDED, reads X-Dente-Server-Time / serverNowIso,
 * recalculates clockOffsetMs, re-signs with a fresh nonce, and retries once transparently.
 */
export async function executeSealedAiGatewayRequestWithClockCalibration(
	input: SealedAiGatewaySignedRequestInput,
): Promise<SealedAiGatewaySignedResponse> {
	const method = input.method ?? "POST";
	const normalizedPath = input.path.startsWith("/") ? input.path : `/${input.path}`;
	const targetUrl = `${input.gatewayBaseUrl.replace(/\/+$/, "")}${normalizedPath}`;
	// Always sign the full HTTP request pathname expected by apps/cloud-relay (e.g. /ai-gateway/v1/chat/completions).
	const signingPath = new URL(targetUrl).pathname;
	const bodyBytes =
		typeof input.body === "string" ? Buffer.from(input.body, "utf8") : Buffer.from(input.body);
	const contentType = input.contentType ?? "application/json";
	const nowFn = input.nowFn ?? Date.now;
	const fetchImpl = input.fetchFn ?? fetch;

	let clockOffsetMs =
		typeof input.initialClockOffsetMs === "number"
			? input.initialClockOffsetMs
			: cachedGatewayClockOffsetMs;

	const sendOnce = async (offsetMs: number): Promise<Response> => {
		const effectiveNowMs = nowFn() + offsetMs;
		const timestampSec = Math.floor(effectiveNowMs / 1000);
		const signedHeaders = buildSignedGatewayHeaders({
			method,
			path: signingPath,
			licenseId: input.licenseId,
			privateKeyPem: input.privateKeyPem,
			bodyBytes,
			timestampSec,
			dataResidency: input.dataResidency,
			contentType,
		});
		const headers: Record<string, string> = {
			...(input.extraHeaders ?? {}),
			...signedHeaders,
		};
		return fetchImpl(targetUrl, {
			method,
			headers,
			...(method === "GET" ? {} : { body: bodyBytes }),
			...(input.signal ? { signal: input.signal } : {}),
		});
	};

	const firstResponse = await sendOnce(clockOffsetMs);
	const firstServerTimeHeader = firstResponse.headers.get("x-dente-server-time");

	if (firstResponse.status !== 401) {
		if (firstServerTimeHeader) {
			const parsedMs = Date.parse(firstServerTimeHeader);
			if (Number.isFinite(parsedMs)) {
				clockOffsetMs = Math.trunc(parsedMs - nowFn());
				cachedGatewayClockOffsetMs = clockOffsetMs;
			}
		}
		return {
			response: firstResponse,
			attempts: 1,
			calibrated: false,
			clockOffsetMs,
			serverNowIso: firstServerTimeHeader,
		};
	}

	let isClockSkewError = false;
	let serverNowIso: string | null = firstServerTimeHeader;
	try {
		const errBody: unknown = await firstResponse.clone().json();
		if (errBody && typeof errBody === "object") {
			const errObj = Reflect.get(errBody, "error");
			if (errObj && typeof errObj === "object") {
				const code = Reflect.get(errObj, "code");
				const bodyServerNow = Reflect.get(errObj, "serverNowIso");
				if (code === "CLOCK_SKEW_EXCEEDED") {
					isClockSkewError = true;
				}
				if (typeof bodyServerNow === "string" && bodyServerNow.length > 0) {
					serverNowIso = bodyServerNow;
				}
			}
		}
	} catch (parseErr: unknown) {
		// Non-JSON 401 body cannot carry CLOCK_SKEW_EXCEEDED payload
		logger.warn(
			{ err: safeLogError(parseErr) },
			"Failed to parse 401 response body from Sealed AI Gateway while checking CLOCK_SKEW_EXCEEDED",
		);
		isClockSkewError = false;
	}

	if (!isClockSkewError || !serverNowIso) {
		return {
			response: firstResponse,
			attempts: 1,
			calibrated: false,
			clockOffsetMs,
			serverNowIso,
		};
	}

	const serverNowMs = Date.parse(serverNowIso);
	if (!Number.isFinite(serverNowMs)) {
		return {
			response: firstResponse,
			attempts: 1,
			calibrated: false,
			clockOffsetMs,
			serverNowIso,
		};
	}

	clockOffsetMs = Math.trunc(serverNowMs - nowFn());
	cachedGatewayClockOffsetMs = clockOffsetMs;

	const retryResponse = await sendOnce(clockOffsetMs);
	return {
		response: retryResponse,
		attempts: 2,
		calibrated: true,
		clockOffsetMs,
		serverNowIso: retryResponse.headers.get("x-dente-server-time") ?? serverNowIso,
	};
}
