import { createPublicKey, verify } from "node:crypto";
import { z } from "zod";
import { BoundedTtlMap } from "../lib/boundedTtlMap.js";
import {
	AiPrivacyBlockedError,
	isRfOrLocalAiTarget,
	isRfOrLocalUrl,
	type AiPrivacyMode,
} from "./privacy/aiPrivacyFirewall.js";
import { AiByokKeyRequiredError } from "./privacy/aiQuotaService.js";

export const modelManifestSlotSchema = z
	.object({
		models: z.array(z.string().min(1).max(120)).min(1).max(12),
		provider: z.string().min(1).max(64),
		maxOutputTokens: z.number().int().min(128).max(65536).optional(),
	})
	.strict();

export const modelManifestV2Schema = z
	.object({
		manifestVersion: z.literal(2),
		manifestSeq: z.number().int().min(1),
		issuedAtIso: z.string().min(10),
		expiresAtIso: z.string().min(10).nullable().optional(),
		sealedRelayBaseUrl: z.string().url().nullable().optional(),
		rfRelayBaseUrl: z.string().url().nullable().optional(),
		slots: z
			.object({
				chairside_fast: modelManifestSlotSchema,
				clinical_reasoning: modelManifestSlotSchema,
				clinical_vision: modelManifestSlotSchema,
				flagship_vision_critic: modelManifestSlotSchema,
				rf_chairside_fast: modelManifestSlotSchema,
				rf_clinical_vision: modelManifestSlotSchema,
			})
			.strict(),
		ed25519SignatureBase64: z.string().optional(),
	})
	.strict();

export type ModelManifestV2 = z.infer<typeof modelManifestV2Schema>;
export type ModelManifestSlotKey = keyof ModelManifestV2["slots"];

export const SEED_MODEL_MANIFEST_V2: ModelManifestV2 = Object.freeze({
	manifestVersion: 2,
	manifestSeq: 1,
	issuedAtIso: "2026-12-01T00:00:00.000Z",
	expiresAtIso: null,
	sealedRelayBaseUrl: "https://relay.dentecrm.ru/ai-gateway/v1",
	rfRelayBaseUrl: "https://relay.dentecrm.ru/rf-gateway/v1",
	slots: {
		chairside_fast: {
			models: [
				"gemini-3.5-flash-lite",
				"gemini-3.1-flash-lite",
				"llama-3.3-70b-versatile",
			],
			provider: "agentrouter",
			maxOutputTokens: 4096,
		},
		clinical_reasoning: {
			models: [
				"gemini-3.6-flash",
				"gemini-3.5-flash",
				"gemini-3.8-flash",
				"qwen/qwen3.6-27b",
				"llama-3.3-70b-versatile",
			],
			provider: "agentrouter",
			maxOutputTokens: 8192,
		},
		clinical_vision: {
			models: [
				"gemini-3.6-flash",
				"gemini-3.5-flash",
				"gemini-3.8-flash",
				"qwen/qwen3.6-27b",
				"llama-3.3-70b-versatile",
			],
			provider: "gemini",
			maxOutputTokens: 4096,
		},
		flagship_vision_critic: {
			models: [
				"gemini-3.6-flash",
				"gemini-2.5-pro",
				"gemini-2.5-flash",
			],
			provider: "gemini",
			maxOutputTokens: 4096,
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
	},
});

const manifestCache = new BoundedTtlMap<string, ModelManifestV2>({
	maxEntries: 8,
	ttlMs: 6 * 60 * 60_000,
});

const DEFAULT_MANIFEST_CACHE_KEY = "active_manifest_v2";

function canonicalManifestPayload(manifest: ModelManifestV2): string {
	const { ed25519SignatureBase64: _sig, ...unsigned } = manifest;
	return JSON.stringify(unsigned);
}

export function verifyModelManifestV2Signature(
	manifest: ModelManifestV2,
	publicKeyPem?: string | undefined,
): boolean {
	if (!publicKeyPem) {
		return true;
	}
	if (!manifest.ed25519SignatureBase64) {
		return false;
	}
	try {
		const pubKey = createPublicKey(publicKeyPem);
		const payloadBytes = Buffer.from(canonicalManifestPayload(manifest), "utf8");
		const sigBytes = Buffer.from(manifest.ed25519SignatureBase64, "base64");
		return verify(null, payloadBytes, pubKey, sigBytes);
	} catch {
		return false;
	}
}

export function applyModelManifestV2(
	rawManifest: unknown,
	options?: {
		readonly publicKeyPem?: string | undefined;
		readonly requireSignature?: boolean | undefined;
	},
): ModelManifestV2 {
	const parsed = modelManifestV2Schema.parse(rawManifest);
	if (options?.requireSignature && !parsed.ed25519SignatureBase64) {
		throw new Error("MANIFEST_SIGNATURE_REQUIRED");
	}
	if (
		(options?.publicKeyPem || options?.requireSignature) &&
		!verifyModelManifestV2Signature(parsed, options?.publicKeyPem)
	) {
		throw new Error("MANIFEST_SIGNATURE_INVALID");
	}
	const current = getActiveModelManifestV2();
	if (parsed.manifestSeq < current.manifestSeq) {
		throw new Error(
			`MANIFEST_ROLLBACK_BLOCKED: seq ${parsed.manifestSeq} < active ${current.manifestSeq}`,
		);
	}
	manifestCache.set(DEFAULT_MANIFEST_CACHE_KEY, parsed);
	return parsed;
}

export function getActiveModelManifestV2(): ModelManifestV2 {
	return manifestCache.get(DEFAULT_MANIFEST_CACHE_KEY) ?? SEED_MODEL_MANIFEST_V2;
}

export function resetModelManifestV2Cache(): void {
	manifestCache.delete(DEFAULT_MANIFEST_CACHE_KEY);
}

export interface SealedAiGatewayRouteInput {
	readonly slot: ModelManifestSlotKey;
	readonly privacyMode: AiPrivacyMode;
	readonly routingMode: "server_managed" | "custom_byok";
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

		const slotDefaultModel =
			manifest.slots[input.slot].models[0] ?? "gemini-3.6-flash";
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
			input.slot === "clinical_vision" || input.slot === "flagship_vision_critic"
				? "rf_clinical_vision"
				: "rf_chairside_fast";
		const rfSlot = manifest.slots[rfSlotKey];
		const rfRelay =
			input.sealedGatewayUrlOverride?.trim() ||
			process.env.DENTE_RF_AI_GATEWAY_URL?.trim() ||
			manifest.rfRelayBaseUrl ||
			undefined;
		const model =
			rfSlot.models.find((m) => !(input.isModelBanned?.(m) ?? false)) ??
			rfSlot.models[0] ??
			"yandexgpt-lite";

		if (
			rfRelay &&
			(!isRfOrLocalUrl(rfRelay) || !isRfOrLocalAiTarget(rfSlot.provider, rfRelay))
		) {
			throw new AiPrivacyBlockedError(
				"AI_PRIVACY_RF_ONLY_BLOCKED",
				"В режиме 152-ФЗ rf_only запрещён failover за пределы РФ.",
				"rf_only",
				rfSlot.provider,
			);
		}

		return {
			model,
			provider: rfSlot.provider,
			baseUrl: rfRelay,
			usedSealedRelay: Boolean(rfRelay),
			isByok: false,
			manifestSeq: manifest.manifestSeq,
		};
	}

	const slotDef = manifest.slots[input.slot];
	const selectedModel =
		slotDef.models.find((m) => !(input.isModelBanned?.(m) ?? false)) ??
		slotDef.models[0] ??
		"gemini-3.6-flash";
	const configuredSealedRelay =
		input.sealedGatewayUrlOverride?.trim() ||
		process.env.DENTE_AI_GATEWAY_URL?.trim() ||
		undefined;

	return {
		model: selectedModel,
		provider: slotDef.provider,
		baseUrl: configuredSealedRelay,
		usedSealedRelay: Boolean(configuredSealedRelay),
		isByok: false,
		manifestSeq: manifest.manifestSeq,
	};
}
