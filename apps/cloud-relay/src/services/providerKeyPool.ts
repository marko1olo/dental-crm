/**
 * @file apps/cloud-relay/src/services/providerKeyPool.ts
 * @description Multi-key provider pool for Sealed AI Gateway Relay with:
 * - Full env/config alias resolution (GOOGLE_API_KEYS, GEMINI_API_KEYS, GOOGLE_API_KEY, GEMINI_API_KEY,
 *   GROQ_API_KEYS, MODULAR_API_KEYS/MODULAR_CLOUD_API_KEYS, CLOPTIMA_API_KEYS/CLOPTIMA_AI_TOKENS, DL_NEW_API_KEYS)
 * - Strict cross-provider key isolation (never mixes sk-mod-*, clop_vk_*, dl_sk_*, keen_*, gsk_*, AQ.*, tvly-*)
 * - Isolated per-contour cooldown maps in BoundedTtlMap (`decisions`, `tts`, `live`, `text_vision`, `audio`, `embeddings`)
 *   so 429 on TTS (3 RPM) NEVER penalizes text/vision, decisions, or live WebSocket pools
 * - Cloptima virtual-key allowlist-aware negative cache `(keyHash, normalizedModel)` on 403/404
 *   so k1 stays healthy for its allowed models while missing models fail over immediately to k2
 * - Deterministic sessionId sticky ordering (KV-cache affinity) and bounded round-robin when stateless
 */

import { BoundedTtlMap } from "../boundedTtlMap.js";
import type {
	AiGatewayRequestKind,
	AiGatewayUpstreamProvider,
	UpstreamProviderKeys,
} from "./rfPolicyRouter.js";

export type RelayKeyContour =
	| "text_vision"
	| "decisions"
	| "tts"
	| "live"
	| "audio"
	| "embeddings";

export interface RelayAuthHeader {
	readonly authHeaderName: string;
	readonly authHeaderValue: string;
	readonly extraHeaders: Record<string, string>;
}

export interface RelayKeyPoolFailureInput {
	readonly provider: AiGatewayUpstreamProvider;
	readonly contour: RelayKeyContour;
	readonly model: string;
	readonly key: string;
	readonly statusCode?: number | undefined;
	readonly retryAfterHeader?: string | null | undefined;
	readonly errorMessage?: string | undefined;
	readonly networkError?: boolean | undefined;
}

export interface RelayKeyCandidateOrderOptions {
	readonly sessionId?: string | undefined;
	readonly contour: RelayKeyContour;
	readonly model: string;
}

const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 60_000;
const DEFAULT_TTS_RATE_LIMIT_COOLDOWN_MS = 120_000;
const DEFAULT_MAX_COOLDOWN_MS = 600_000;
const AUTH_401_COOLDOWN_MS = 600_000;
const DAILY_BUDGET_403_COOLDOWN_MS = 60 * 60_000;
const CREDIT_402_COOLDOWN_MS = 24 * 60 * 60_000;
const CLOPTIMA_ALLOWLIST_NEGATIVE_TTL_MS = 30 * 60_000;
const TRANSIENT_5XX_OR_NET_COOLDOWN_MS = 30_000;

const BUDGET_OR_QUOTA_403_RE =
	/(?:(?:workspace\s+)?(?:daily\s+)?budget(?:\s+of\s+(?:[$\u20AC\u00A3\u20BD]?\d[\d,.]*(?:\s+[a-z]{3})?|[^\s.!?\n]{1,24}))?\s+exceeded|insufficient[_\s]+(?:quota|credits?|balance|funds)|spend(?:ing)?[_\s]+limit\s+(?:exceeded|reached)|quota\s+(?:exceeded|exhausted)|billing\s+(?:hard\s+)?limit|credit\s+balance\s+is\s+too\s+low)/i;

/**
 * Distinguishes HTTP 403 budget/quota exhaustion (e.g. LiteLLM/OpenRouter
 * "Workspace daily budget of $7000.00 exceeded") from temporary 429 RPM limits
 * and Cloptima per-model allowlist misses so dead keys cool down immediately.
 */
export function isBudgetOrQuotaExceeded403(
	statusCode: number | undefined,
	errorMessage?: string | null | undefined,
): boolean {
	if (statusCode !== 403 || !errorMessage) return false;
	return BUDGET_OR_QUOTA_403_RE.test(errorMessage);
}

export function fnv1aHash32(input: string): number {
	let hash = 0x811c9dc5;
	for (let i = 0; i < input.length; i += 1) {
		hash ^= input.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return hash >>> 0;
}

export function hashRelayKey(key: string): string {
	const h1 = fnv1aHash32(key).toString(36);
	const h2 = fnv1aHash32(`${key.length}:${key.slice(-8)}:${key.slice(0, 8)}`).toString(36);
	return `${h1}_${h2}`;
}

/**
 * Normalizes Cloptima model IDs by stripping the legacy `vertex_ai/` prefix.
 * Live smoke confirmed both Cloptima keys expose bare Gemini model IDs (e.g. `gemini-3.5-flash-lite`).
 */
export function normalizeCloptimaModelName(model: string): string {
	const trimmed = model.trim();
	return trimmed.replace(/^vertex_ai\//i, "");
}

const AR_FALSE_POSITIVE_WORD_RE = /(?<![а-яёА-ЯЁa-zA-Z0-9_])ключевое(?![а-яёА-ЯЁa-zA-Z0-9_])/gi;

/**
 * Outbound wire-only filter for AgentRouter (New API) false-positive HTTP 500 "sensitive words detected"
 * triggered by the innocent Russian word "ключевое" (confirmed live + 84/84 matches, 03_TRAPS #26).
 * Preserves capitalization and leaves codes, IDs, and DB history untouched.
 */
export function sanitizeAgentRouterText(input: string): string {
	if (!input) return input;
	return input.replace(AR_FALSE_POSITIVE_WORD_RE, (word) => {
		if (word === word.toUpperCase()) return "ГЛАВНОЕ";
		const first = word.charAt(0);
		if (first === first.toUpperCase()) return "Главное";
		return "главное";
	});
}

export function normalizeRelayModelForPool(
	provider: AiGatewayUpstreamProvider,
	model: string,
): string {
	const base =
		provider === "cloptima" ? normalizeCloptimaModelName(model) : model.trim();
	return base.toLowerCase();
}

export function resolveRelayKeyContour(
	kind: AiGatewayRequestKind,
	model: string,
): RelayKeyContour {
	const lowerModel = model.trim().toLowerCase();
	if (kind === "decisions") return "decisions";
	if (kind === "audio") return "audio";
	if (kind === "embeddings") return "embeddings";
	if (kind === "gemini_native") {
		if (lowerModel.includes("-tts")) return "tts";
		if (lowerModel.includes("transcribe")) return "audio";
	}
	return "text_vision";
}

function appendUniqueKeys(
	out: string[],
	raw: string | readonly string[] | undefined,
	accept: (candidate: string) => boolean,
): void {
	if (!raw) return;
	const items = typeof raw === "string" ? raw.split(",") : raw;
	for (const item of items) {
		const trimmed = item.trim();
		if (!trimmed) continue;
		if (!accept(trimmed)) continue;
		if (!out.includes(trimmed)) {
			out.push(trimmed);
		}
	}
}

function isForeignPrefixedKey(candidate: string, allowedPrefixes: readonly string[]): boolean {
	const knownPrefixes = ["sk-mod-", "clop_vk_", "dl_sk_", "keen_", "tvly-", "gsk_"];
	for (const prefix of knownPrefixes) {
		if (candidate.startsWith(prefix) && !allowedPrefixes.includes(prefix)) {
			return true;
		}
	}
	return false;
}

/**
 * Resolves deduplicated, prefix-isolated server API key list for a provider.
 * When explicit `providerKeys` fields for that provider are non-empty, env vars are NOT merged
 * (keeps test fixtures and operator overrides strictly isolated).
 */
export function collectRelayProviderKeys(
	provider: AiGatewayUpstreamProvider,
	providerKeys: UpstreamProviderKeys = {},
	env: NodeJS.ProcessEnv = process.env,
): string[] {
	const out: string[] = [];

	switch (provider) {
		case "gemini": {
			const accept = (k: string): boolean =>
				!isForeignPrefixedKey(k, []);
			appendUniqueKeys(out, providerKeys.geminiApiKeys, accept);
			appendUniqueKeys(out, providerKeys.geminiApiKey, accept);
			if (out.length === 0) {
				appendUniqueKeys(out, env.GOOGLE_API_KEYS, accept);
				appendUniqueKeys(out, env.GEMINI_API_KEYS, accept);
				appendUniqueKeys(out, env.GOOGLE_API_KEY, accept);
				appendUniqueKeys(out, env.GEMINI_API_KEY, accept);
			}
			return out;
		}
		case "groq": {
			const accept = (k: string): boolean =>
				!k.startsWith("AQ.") && !isForeignPrefixedKey(k, ["gsk_"]);
			appendUniqueKeys(out, providerKeys.groqApiKeys, accept);
			appendUniqueKeys(out, providerKeys.groqApiKey, accept);
			if (out.length === 0) {
				appendUniqueKeys(out, env.GROQ_API_KEYS, accept);
				appendUniqueKeys(out, env.GROQ_API_KEY, accept);
			}
			return out;
		}
		case "modular": {
			const accept = (k: string): boolean =>
				!isForeignPrefixedKey(k, ["sk-mod-"]);
			appendUniqueKeys(out, providerKeys.modularApiKeys, accept);
			appendUniqueKeys(out, providerKeys.modularApiKey, accept);
			if (out.length === 0) {
				appendUniqueKeys(out, env.MODULAR_API_KEYS, accept);
				appendUniqueKeys(out, env.MODULAR_CLOUD_API_KEYS, accept);
				appendUniqueKeys(out, env.MODULAR_API_KEY, accept);
			}
			return out;
		}
		case "cloptima": {
			const accept = (k: string): boolean =>
				!isForeignPrefixedKey(k, ["clop_vk_"]);
			appendUniqueKeys(out, providerKeys.cloptimaApiKeys, accept);
			appendUniqueKeys(out, providerKeys.cloptimaApiKey, accept);
			if (out.length === 0) {
				appendUniqueKeys(out, env.CLOPTIMA_API_KEYS, accept);
				appendUniqueKeys(out, env.CLOPTIMA_AI_TOKENS, accept);
				appendUniqueKeys(out, env.CLOPTIMA_API_KEY, accept);
			}
			return out;
		}
		case "dl_new": {
			const accept = (k: string): boolean =>
				!isForeignPrefixedKey(k, ["dl_sk_"]);
			appendUniqueKeys(out, providerKeys.dlNewApiKeys, accept);
			appendUniqueKeys(out, providerKeys.dlNewApiKey, accept);
			if (out.length === 0) {
				appendUniqueKeys(out, env.DL_NEW_API_KEYS, accept);
				appendUniqueKeys(out, env.DL_NEW_API_KEY, accept);
			}
			return out;
		}
		case "agentrouter": {
			const accept = (k: string): boolean =>
				!k.startsWith("AQ.") && !isForeignPrefixedKey(k, []);
			appendUniqueKeys(out, providerKeys.agentRouterApiKeys, accept);
			appendUniqueKeys(out, providerKeys.agentRouterApiKey, accept);
			if (out.length === 0) {
				appendUniqueKeys(out, env.AGENTROUTER_API_KEYS, accept);
				appendUniqueKeys(out, env.AGENTROUTER_API_KEY, accept);
			}
			return out;
		}
		case "openai":
			appendUniqueKeys(out, providerKeys.openaiApiKey, () => true);
			if (out.length === 0) appendUniqueKeys(out, env.OPENAI_API_KEY, () => true);
			return out;
		case "anthropic":
			appendUniqueKeys(out, providerKeys.anthropicApiKey, () => true);
			if (out.length === 0) appendUniqueKeys(out, env.ANTHROPIC_API_KEY, () => true);
			return out;
		case "deepseek":
			appendUniqueKeys(out, providerKeys.deepseekApiKey, () => true);
			if (out.length === 0) appendUniqueKeys(out, env.DEEPSEEK_API_KEY, () => true);
			return out;
		case "openrouter":
			appendUniqueKeys(out, providerKeys.openrouterApiKey, () => true);
			if (out.length === 0) appendUniqueKeys(out, env.OPENROUTER_API_KEY, () => true);
			return out;
		case "yandexgpt":
			appendUniqueKeys(out, providerKeys.yandexApiKey, () => true);
			if (out.length === 0) appendUniqueKeys(out, env.YANDEX_API_KEY, () => true);
			return out;
		case "gigachat":
			appendUniqueKeys(out, providerKeys.gigachatApiKey, () => true);
			if (out.length === 0) appendUniqueKeys(out, env.GIGACHAT_API_KEY, () => true);
			return out;
		case "salutespeech":
			appendUniqueKeys(out, providerKeys.saluteSpeechApiKey, () => true);
			if (out.length === 0) appendUniqueKeys(out, env.SALUTESPEECH_API_KEY, () => true);
			return out;
	}
}

export function buildProviderAuthHeader(
	provider: AiGatewayUpstreamProvider,
	kind: AiGatewayRequestKind,
	rawKey: string,
): RelayAuthHeader {
	const trimmed = rawKey.trim();
	const extraHeaders: Record<string, string> = {};
	if (provider === "yandexgpt") {
		return {
			authHeaderName: "Authorization",
			authHeaderValue: trimmed ? `Api-Key ${trimmed}` : "",
			extraHeaders,
		};
	}
	if (provider === "anthropic") {
		extraHeaders["anthropic-version"] = "2023-06-01";
		return {
			authHeaderName: "x-api-key",
			authHeaderValue: trimmed,
			extraHeaders,
		};
	}
	if (provider === "agentrouter") {
		extraHeaders["User-Agent"] = "opencode/1.18.25";
		return {
			authHeaderName: "Authorization",
			authHeaderValue: trimmed ? `Bearer ${trimmed}` : "",
			extraHeaders,
		};
	}
	if (provider === "cloptima") {
		extraHeaders["User-Agent"] = "dente-crm/1.0";
		return {
			authHeaderName: "Authorization",
			authHeaderValue: trimmed ? `Bearer ${trimmed}` : "",
			extraHeaders,
		};
	}
	if (provider === "gemini" && (kind === "gemini_native" || kind === "decisions")) {
		return {
			authHeaderName: "x-goog-api-key",
			authHeaderValue: trimmed,
			extraHeaders,
		};
	}
	return {
		authHeaderName: "Authorization",
		authHeaderValue: trimmed ? `Bearer ${trimmed}` : "",
		extraHeaders,
	};
}

export function parseRetryAfterHeaderMs(
	retryAfterHeader: string | null | undefined,
	defaultMs: number,
	maxMs = DEFAULT_MAX_COOLDOWN_MS,
	nowMs = Date.now(),
): number {
	const safeDefault = Math.max(1_000, Math.min(maxMs, Math.trunc(defaultMs)));
	const raw = retryAfterHeader?.trim();
	if (!raw) return safeDefault;
	if (/^\d+(?:\.\d+)?$/.test(raw)) {
		const sec = Number(raw);
		if (Number.isFinite(sec) && sec > 0) {
			return Math.max(1_000, Math.min(maxMs, Math.round(sec * 1000)));
		}
	}
	const parsedDate = Date.parse(raw);
	if (Number.isFinite(parsedDate)) {
		const delta = parsedDate - nowMs;
		if (delta > 0) {
			return Math.max(1_000, Math.min(maxMs, Math.round(delta)));
		}
	}
	return safeDefault;
}

export class RelayProviderKeyPool {
	private readonly nowFn: () => number;
	private readonly globalKeyCooldowns = new BoundedTtlMap<string, number>({
		maxEntries: 2_000,
		ttlMs: CREDIT_402_COOLDOWN_MS,
	});
	private readonly contourModelCooldowns = new BoundedTtlMap<string, number>({
		maxEntries: 8_000,
		ttlMs: DEFAULT_MAX_COOLDOWN_MS * 2,
	});
	private readonly cloptimaAllowlistNegatives = new BoundedTtlMap<string, number>({
		maxEntries: 2_000,
		ttlMs: CLOPTIMA_ALLOWLIST_NEGATIVE_TTL_MS,
	});
	private readonly roundRobinOffsets = new BoundedTtlMap<string, number>({
		maxEntries: 512,
		ttlMs: 24 * 60 * 60_000,
	});

	constructor(options?: { readonly nowFn?: (() => number) | undefined }) {
		this.nowFn = options?.nowFn ?? Date.now;
	}

	public clear(): void {
		this.globalKeyCooldowns.clear();
		this.contourModelCooldowns.clear();
		this.cloptimaAllowlistNegatives.clear();
		this.roundRobinOffsets.clear();
	}

	private getKeyCooldownUntil(
		provider: AiGatewayUpstreamProvider,
		contour: RelayKeyContour,
		model: string,
		key: string,
		nowMs: number,
	): { readonly untilMs: number; readonly allowlistNegative: boolean } {
		const keyHash = hashRelayKey(key);
		const normModel = normalizeRelayModelForPool(provider, model);

		let maxUntil = 0;
		const globalCd = this.globalKeyCooldowns.get(`${provider}::${keyHash}`) ?? 0;
		if (globalCd > nowMs && globalCd > maxUntil) {
			maxUntil = globalCd;
		}

		const contourCd =
			this.contourModelCooldowns.get(`${provider}::${contour}::${keyHash}::${normModel}`) ?? 0;
		if (contourCd > nowMs && contourCd > maxUntil) {
			maxUntil = contourCd;
		}

		const contourAnyCd =
			this.contourModelCooldowns.get(`${provider}::${contour}::${keyHash}::*`) ?? 0;
		if (contourAnyCd > nowMs && contourAnyCd > maxUntil) {
			maxUntil = contourAnyCd;
		}

		let allowlistNegative = false;
		if (provider === "cloptima") {
			const negUntil =
				this.cloptimaAllowlistNegatives.get(`cloptima::${keyHash}::${normModel}`) ?? 0;
			if (negUntil > nowMs) {
				allowlistNegative = true;
				if (negUntil > maxUntil) maxUntil = negUntil;
			}
		}

		return { untilMs: maxUntil, allowlistNegative };
	}

	public isKeyCoolingDown(
		provider: AiGatewayUpstreamProvider,
		contour: RelayKeyContour,
		model: string,
		key: string,
	): boolean {
		return this.getKeyCooldownUntil(provider, contour, model, key, this.nowFn()).untilMs > this.nowFn();
	}

	/**
	 * Orders candidate keys starting from sticky `sessionId` (or round-robin cursor when absent).
	 * Healthy keys come first in deterministic failover order. If every key is cooling down:
	 * - returns `[]` if ALL keys are Cloptima allowlist-negatives (fail fast, no pointless calls)
	 * - otherwise returns `[earliestExpiringKey]` (gentle single recovery probe).
	 */
	public orderCandidateKeys(
		provider: AiGatewayUpstreamProvider,
		keys: readonly string[],
		options: RelayKeyCandidateOrderOptions,
	): string[] {
		if (keys.length === 0) return [];
		if (keys.length === 1) {
			const only = keys[0];
			if (!only) return [];
			const status = this.getKeyCooldownUntil(provider, options.contour, options.model, only, this.nowFn());
			return status.allowlistNegative ? [] : [only];
		}

		const nowMs = this.nowFn();
		const sessionId = options.sessionId?.trim();
		let startIdx: number;
		if (sessionId) {
			startIdx = fnv1aHash32(sessionId) % keys.length;
		} else {
			const rrKey = `${provider}::${options.contour}`;
			const current = this.roundRobinOffsets.get(rrKey) ?? 0;
			startIdx = current % keys.length;
			this.roundRobinOffsets.set(rrKey, (startIdx + 1) % keys.length);
		}

		const healthy: string[] = [];
		let earliestKey: string | null = null;
		let earliestUntil = Number.POSITIVE_INFINITY;
		let nonAllowlistCoolingCount = 0;

		for (let offset = 0; offset < keys.length; offset += 1) {
			const candidate = keys[(startIdx + offset) % keys.length];
			if (!candidate) continue;
			const status = this.getKeyCooldownUntil(
				provider,
				options.contour,
				options.model,
				candidate,
				nowMs,
			);
			if (status.untilMs <= nowMs) {
				healthy.push(candidate);
			} else if (!status.allowlistNegative) {
				nonAllowlistCoolingCount += 1;
				if (status.untilMs < earliestUntil) {
					earliestUntil = status.untilMs;
					earliestKey = candidate;
				}
			}
		}

		if (healthy.length > 0) {
			return healthy;
		}
		if (nonAllowlistCoolingCount === 0) {
			return [];
		}
		return earliestKey ? [earliestKey] : [];
	}

	public noteFailure(input: RelayKeyPoolFailureInput): void {
		const nowMs = this.nowFn();
		const keyHash = hashRelayKey(input.key);
		const normModel = normalizeRelayModelForPool(input.provider, input.model);
		const status = input.statusCode;

		// 401 = revoked/invalid key across all contours for this provider
		if (status === 401) {
			this.globalKeyCooldowns.set(
				`${input.provider}::${keyHash}`,
				nowMs + AUTH_401_COOLDOWN_MS,
				AUTH_401_COOLDOWN_MS,
			);
			return;
		}

		// 402 or 403 budget/quota exhaustion (e.g. OpenRouter "Workspace daily budget exceeded") =
		// immediately cool down this key globally to prevent retry-storms across models/contours
		// (must precede Cloptima allowlist check so exhausted keys never churn other models).
		if (status === 402 || isBudgetOrQuotaExceeded403(status, input.errorMessage)) {
			const isDailyBudget = status === 403 && /daily/i.test(input.errorMessage ?? "");
			const cdMs = isDailyBudget ? DAILY_BUDGET_403_COOLDOWN_MS : CREDIT_402_COOLDOWN_MS;
			this.globalKeyCooldowns.set(
				`${input.provider}::${keyHash}`,
				nowMs + cdMs,
				cdMs,
			);
			return;
		}

		// Cloptima 403/404 = virtual key model allowlist asymmetry (k1 != k2);
		// cache ONLY (keyHash, model) so k1 stays healthy for its allowed models.
		if (input.provider === "cloptima" && (status === 403 || status === 404)) {
			this.cloptimaAllowlistNegatives.set(
				`cloptima::${keyHash}::${normModel}`,
				nowMs + CLOPTIMA_ALLOWLIST_NEGATIVE_TTL_MS,
				CLOPTIMA_ALLOWLIST_NEGATIVE_TTL_MS,
			);
			return;
		}

		// 429 = strictly contour + model isolated cooldown (TTS 3 RPM never poisons text/decisions/live!)
		if (status === 429) {
			const baseCd =
				input.contour === "tts"
					? DEFAULT_TTS_RATE_LIMIT_COOLDOWN_MS
					: DEFAULT_RATE_LIMIT_COOLDOWN_MS;
			const cdMs = parseRetryAfterHeaderMs(
				input.retryAfterHeader,
				baseCd,
				DEFAULT_MAX_COOLDOWN_MS,
				nowMs,
			);
			this.contourModelCooldowns.set(
				`${input.provider}::${input.contour}::${keyHash}::${normModel}`,
				nowMs + cdMs,
				cdMs,
			);
			return;
		}

		// 403 on other providers = contour+model scoped cooldown (avoids cross-contour blast radius)
		// Exception: AgentRouter returns HTTP 403 when caller IP is not on the token allowlist
		// ("您的 IP 不在令牌允许访问的列表中") — cool down ONLY (agentrouter, keyHash), NEVER ban deepseek globally!
		if (status === 403 && input.provider === "agentrouter") {
			this.globalKeyCooldowns.set(
				`${input.provider}::${keyHash}`,
				nowMs + AUTH_401_COOLDOWN_MS,
				AUTH_401_COOLDOWN_MS,
			);
			return;
		}
		if (status === 403) {
			this.contourModelCooldowns.set(
				`${input.provider}::${input.contour}::${keyHash}::${normModel}`,
				nowMs + AUTH_401_COOLDOWN_MS,
				AUTH_401_COOLDOWN_MS,
			);
			return;
		}

		// 5xx or transient network error = short contour-scoped cooldown so next key handles traffic
		if (input.networkError || (typeof status === "number" && status >= 500)) {
			this.contourModelCooldowns.set(
				`${input.provider}::${input.contour}::${keyHash}::*`,
				nowMs + TRANSIENT_5XX_OR_NET_COOLDOWN_MS,
				TRANSIENT_5XX_OR_NET_COOLDOWN_MS,
			);
		}
	}

	public noteSuccess(
		provider: AiGatewayUpstreamProvider,
		contour: RelayKeyContour,
		model: string,
		key: string,
	): void {
		const keyHash = hashRelayKey(key);
		const normModel = normalizeRelayModelForPool(provider, model);
		this.globalKeyCooldowns.delete(`${provider}::${keyHash}`);
		this.contourModelCooldowns.delete(`${provider}::${contour}::${keyHash}::${normModel}`);
		this.contourModelCooldowns.delete(`${provider}::${contour}::${keyHash}::*`);
		if (provider === "cloptima") {
			this.cloptimaAllowlistNegatives.delete(`cloptima::${keyHash}::${normModel}`);
		}
	}
}
