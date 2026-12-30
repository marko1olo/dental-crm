/**
 * keyPoolManager.ts — Multi-Key Round-Robin Rotation, Cooldown & Model Budget Tracker
 */

import {
	DEFAULT_AGENTROUTER_KEYS,
	type KeyHealthInfo,
	type ModelHealthInfo,
	AgentRouterAllKeysExhaustedError,
} from "./routerTypes.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { aiLogger } from "../aiLogger.js";

const PROVIDER_BUDGET_EXHAUSTED_RE =
	/(?:(?:workspace\s+)?(?:daily\s+)?budget(?:\s+of\s+(?:[$\u20AC\u00A3\u20BD]?\d[\d,.]*(?:\s+[a-z]{3})?|[^\s.!?\n]{1,24}))?\s+exceeded|insufficient[_\s]+(?:quota|credits?|balance|funds)|spend(?:ing)?[_\s]+limit\s+(?:exceeded|reached)|quota\s+(?:exceeded|exhausted)|billing\s+(?:hard\s+)?limit|credit\s+balance\s+is\s+too\s+low)/i;

const RAW_INTERNAL_VENDOR_ERR_RE =
	/litellm\.|openrouterexception|apiconnectionerror|traceback\s+\(most\s+recent\s+call\s+last\)|^\s*\{/i;

/**
 * Distinguishes workspace-wide HTTP 403 daily budget/quota exhaustion (e.g. OpenRouter
 * "Workspace daily budget exceeded") from per-key HTTP 402 credit depletion (Modular/dl.new)
 * and per-model allowlist misses (Cloptima k1 vs k2).
 */
export function isBudgetOrQuotaExceeded403(
	statusCode: number | undefined,
	errorMessage?: string | null | undefined,
): boolean {
	if (statusCode !== 403 || !errorMessage) return false;
	return PROVIDER_BUDGET_EXHAUSTED_RE.test(errorMessage);
}

/**
 * Recognizes non-retryable upstream budget exhaustion errors across router and harness.
 */
export function isProviderBudgetExhaustedError(err: unknown): boolean {
	if (!err) return false;
	const msg = err instanceof Error ? err.message : String(err);
	if (PROVIDER_BUDGET_EXHAUSTED_RE.test(msg)) return true;
	const rec = isPlainRecord(err) ? err : undefined;
	const code = typeof rec?.code === "string" ? rec.code : "";
	return code === "provider_budget_exhausted" || code === "insufficient_quota";
}

/**
 * Scrubs raw upstream gateway jargon (litellm / OpenrouterException / JSON dumps)
 * into clean Russian diagnostics safe for doctors and admin telemetry.
 */
export function sanitizeProviderBudgetMessage(safeErrMsg: string): string {
	if (PROVIDER_BUDGET_EXHAUSTED_RE.test(safeErrMsg)) {
		return "исчерпан дневной лимит внешнего провайдера модели";
	}
	if (RAW_INTERNAL_VENDOR_ERR_RE.test(safeErrMsg)) {
		return "внешний шлюз модели временно недоступен";
	}
	return safeErrMsg.length > 140 ? "внешний шлюз модели временно недоступен" : safeErrMsg;
}

export function resolveProviderBudgetKey(
	provider: string | null | undefined,
	endpointUrl: string,
): string {
	const normProvider = (provider ?? "").trim().toLowerCase();
	let host = endpointUrl.trim().toLowerCase();
	try {
		host = new URL(endpointUrl).hostname.toLowerCase();
	} catch {
		host = host.replace(/^https?:\/\//, "").split("/")[0] ?? host;
	}
	return normProvider ? `${normProvider}:${host}` : host;
}

/**
 * Sanitizes arbitrary error text or logs, masking secret API keys
 * (sk-..., sk-mod-o-..., clop_vk_..., dl_sk_..., keen_..., AQ...., AIza..., gsk_..., tvly-...,
 * URL query secrets, and x-api-key / Bearer headers) while fully preserving diagnostic messages.
 */
export function maskKeysInText(text: string): string {
	if (!text || typeof text !== "string") return "";
	return text
		.replace(
			/([?&](?:key|api_key|apikey|token|access_token)=)[^&\s"'<>]+/gi,
			"$1***REDACTED***",
		)
		.replace(
			/(x-(?:api|goog-api)-key\s*[:=]\s*)[a-zA-Z0-9._~+/-]{8,}/gi,
			"$1***REDACTED***",
		)
		.replace(/sk-mod-o-[a-zA-Z0-9]+-[a-fA-F0-9]+/g, (match) => `sk-***${match.slice(-4)}`)
		.replace(/sk-[a-zA-Z0-9_-]{10,}/g, (match) => `sk-***${match.slice(-4)}`)
		.replace(/AIza[0-9A-Za-z_-]{25,}/g, (match) => `AIza***${match.slice(-4)}`)
		.replace(/AQ\.[A-Za-z0-9_-]{20,}/g, (match) => `AQ.***${match.slice(-4)}`)
		.replace(/gsk_[a-zA-Z0-9_-]{15,}/g, (match) => `gsk_***${match.slice(-4)}`)
		.replace(/clop_vk_[a-zA-Z0-9_-]{10,}/g, (match) => `clop_vk_***${match.slice(-4)}`)
		.replace(/dl_sk_[a-zA-Z0-9_-]{10,}/g, (match) => `dl_sk_***${match.slice(-4)}`)
		.replace(/keen_[a-zA-Z0-9_-]{10,}/g, (match) => `keen_***${match.slice(-4)}`)
		.replace(/tvly-[a-zA-Z0-9_-]{10,}/g, (match) => `tvly-***${match.slice(-4)}`)
		.replace(/(Bearer\s+)[a-zA-Z0-9._-]{10,}/gi, "$1***REDACTED***");
}

/**
 * Scrubs explicit secret tokens (raw and URL-encoded, length >= 6, excluding the
 * sentinel literal "ollama") and known API key patterns / query params before truncation.
 */
export function scrubSecretErrorText(
	rawText: string,
	secrets: readonly (string | undefined)[] = [],
): string {
	if (!rawText || typeof rawText !== "string") return "";
	let sanitized = rawText;
	for (const secret of secrets) {
		const trimmed = secret?.trim();
		if (trimmed && trimmed.length >= 6 && trimmed !== "ollama") {
			sanitized = sanitized.split(trimmed).join("***REDACTED***");
			const encoded = encodeURIComponent(trimmed);
			if (encoded !== trimmed) {
				sanitized = sanitized.split(encoded).join("***REDACTED***");
			}
		}
	}
	return maskKeysInText(sanitized);
}

/**
 * Mask raw API key to prevent secret leakage in logs or stacktraces.
 * If passed a multi-word message or text containing keys, preserves diagnostic context.
 * Example single key: "agentrouter...T3u"
 */
export function maskApiKey(key: string | null | undefined): string {
	if (!key || typeof key !== "string") return "agentrouter...none";
	const trimmed = key.trim();
	if (trimmed.length === 0) return "agentrouter...none";
	if (trimmed.includes(" ") || trimmed.includes("\n") || trimmed.includes("\t")) {
		return maskKeysInText(trimmed);
	}
	if (trimmed.length <= 5) return "agentrouter...*****";
	return `agentrouter...${trimmed.slice(-5)}`;
}

/**
 * Parse comma-separated list of API keys with safe trimming, filtering, and fallback.
 */
export function parseApiKeys(envValue?: string | null): string[] {
	if (!envValue || typeof envValue !== "string") {
		return [...DEFAULT_AGENTROUTER_KEYS];
	}
	const parsed = envValue
		.split(",")
		.map((k) => k.trim())
		.filter((k) => k.length > 0);
	return parsed.length > 0 ? parsed : [...DEFAULT_AGENTROUTER_KEYS];
}

/**
 * Parse comma-separated list of all known server API key environment variables.
 */
export function parseAllConfiguredApiKeys(): string[] {
	// Strictly exclude provider-dedicated pools (MODULAR_*, CLOPTIMA_*, DL_NEW_*, KEENABLE_*)
	// from the shared fallback pool so keys of different providers are never mixed.
	const rawEnvSources = [
		process.env.AGENTROUTER_API_KEYS,
		process.env.AGENTROUTER_API_KEY,
		process.env.GOOGLE_API_KEYS,
		process.env.GEMINI_API_KEYS,
		process.env.GOOGLE_API_KEY,
		process.env.GEMINI_API_KEY,
		process.env.GROQ_API_KEYS,
		process.env.GROQ_API_KEY,
	];
	const collected: string[] = [];
	for (const envVal of rawEnvSources) {
		if (!envVal || typeof envVal !== "string") continue;
		for (const k of envVal.split(",")) {
			const trimmed = k.trim();
			if (
				trimmed.length > 0 &&
				!trimmed.startsWith("sk-mod-") &&
				!trimmed.startsWith("clop_vk_") &&
				!trimmed.startsWith("dl_sk_") &&
				!trimmed.startsWith("keen_") &&
				!collected.includes(trimmed)
			) {
				collected.push(trimmed);
			}
		}
	}
	return collected.length > 0 ? collected : [...DEFAULT_AGENTROUTER_KEYS];
}

function fnv1aHash32(input: string): number {
	let hash = 0x811c9dc5;
	for (let i = 0; i < input.length; i++) {
		hash ^= input.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return hash >>> 0;
}

export interface ParsedRetryAfter {
	readonly cooldownMs: number;
	readonly parsed: boolean;
	/** True when provider explicitly asked for a very short wait (< 2000ms), eligible for 1 fast bonus retry. */
	readonly isShortRetry: boolean;
	readonly rawDelayMs: number | null;
}

const SHORT_RETRY_THRESHOLD_MS = 2_000;
const MIN_SHORT_RETRY_MS = 100;
const MAX_MODEL_RATE_LIMIT_BAN_SEC = 300;

/**
 * Parses Retry-After HTTP header (delta-seconds or HTTP-date) or upstream error body
 * (`retryDelay: "45s"`, `"try again in 1m12.5s"`, `"retry in 800ms"`) into a bounded cooldown duration.
 */
export function parseRetryAfterMs(
	retryAfterHeader?: string | null,
	errorText?: string | null,
	defaultMs = 60_000,
	maxCapMs = 600_000,
	nowMs = Date.now(),
): ParsedRetryAfter {
	const safeDefault = Math.max(250, Math.min(maxCapMs, Math.floor(defaultMs)));

	const finalize = (rawMs: number): ParsedRetryAfter => {
		if (!Number.isFinite(rawMs) || rawMs <= 0) {
			return {
				cooldownMs: safeDefault,
				parsed: false,
				isShortRetry: false,
				rawDelayMs: null,
			};
		}
		const rounded = Math.round(rawMs);
		const isShortRetry = rounded < SHORT_RETRY_THRESHOLD_MS;
		const bounded = isShortRetry
			? Math.max(MIN_SHORT_RETRY_MS, rounded)
			: Math.min(maxCapMs, rounded);
		return {
			cooldownMs: bounded,
			parsed: true,
			isShortRetry,
			rawDelayMs: bounded,
		};
	};

	const rawHeader = retryAfterHeader?.trim();
	if (rawHeader) {
		if (/^\d+(?:\.\d+)?$/.test(rawHeader)) {
			const seconds = Number(rawHeader);
			if (Number.isFinite(seconds) && seconds > 0) {
				return finalize(seconds * 1000);
			}
		} else {
			const dateMs = Date.parse(rawHeader);
			if (Number.isFinite(dateMs)) {
				const delta = dateMs - nowMs;
				if (delta > 0) {
					return finalize(delta);
				}
			}
		}
	}

	const txt = typeof errorText === "string" ? errorText : "";
	if (txt) {
		const retryDelaySec = txt.match(/retryDelay['"]?\s*:\s*['"]?(\d+(?:\.\d+)?)s/i);
		if (retryDelaySec?.[1]) {
			const sec = Number(retryDelaySec[1]);
			if (Number.isFinite(sec) && sec > 0) {
				return finalize(sec * 1000);
			}
		}
		const retryMsMatch = txt.match(/(?:retry|try\s+again)\s+in\s+(\d+(?:\.\d+)?)\s*ms\b/i);
		if (retryMsMatch?.[1]) {
			const ms = Number(retryMsMatch[1]);
			if (Number.isFinite(ms) && ms > 0) {
				return finalize(ms);
			}
		}
		const humanDur = txt.match(
			/(?:retry|try\s+again)\s+in\s+(?:(\d+)h)?(?:(\d+)m)?(\d+(?:\.\d+)?)s\b/i,
		);
		if (humanDur && humanDur[3]) {
			const hours = Number(humanDur[1] ?? 0);
			const mins = Number(humanDur[2] ?? 0);
			const secs = Number(humanDur[3]);
			const totalMs = (hours * 3600 + mins * 60 + secs) * 1000;
			if (Number.isFinite(totalMs) && totalMs > 0) {
				return finalize(totalMs);
			}
		}
	}

	return {
		cooldownMs: safeDefault,
		parsed: false,
		isShortRetry: false,
		rawDelayMs: null,
	};
}

export interface KeyFailureOptions {
	readonly model?: string | undefined;
	readonly scope?: "global" | "model" | undefined;
}

export class KeyPoolManager {
	private readonly apiKeys: string[];
	private readonly keyCooldowns = new BoundedTtlMap<string, number>({
		maxEntries: 1000,
		ttlMs: 24 * 60 * 60_000,
	});
	private readonly modelKeyCooldowns = new BoundedTtlMap<string, number>({
		maxEntries: 4000,
		ttlMs: 24 * 60 * 60_000,
	});
	private readonly activeModelsByKeyHash = new BoundedTtlMap<string, Set<string>>({
		maxEntries: 1000,
		ttlMs: 24 * 60 * 60_000,
	});
	private readonly keyFailures = new BoundedTtlMap<string, number>({
		maxEntries: 1000,
		ttlMs: 24 * 60 * 60_000,
	});
	private readonly modelBans = new BoundedTtlMap<string, number>({
		maxEntries: 500,
		ttlMs: 24 * 60 * 60_000,
	});
	private readonly providerBudgetCooldowns = new BoundedTtlMap<string, number>({
		maxEntries: 100,
		ttlMs: 24 * 60 * 60_000,
	});
	private readonly sessionKeyBindings = new BoundedTtlMap<string, string>({
		maxEntries: 5000,
		ttlMs: 4 * 60 * 60_000,
	});
	private roundRobinIndex = 0;

	constructor(keys: string[]) {
		this.apiKeys = [...keys];
	}

	private static hashKeyForMap(key: string): string {
		const h1 = fnv1aHash32(key).toString(36);
		const h2 = fnv1aHash32(`${key.length}:${key.slice(-8)}:${key.slice(0, 8)}`).toString(36);
		return `${h1}_${h2}`;
	}

	private static normalizeModelName(model?: string | null): string | null {
		if (!model || typeof model !== "string") return null;
		const trimmed = model.trim().toLowerCase();
		return trimmed.length > 0 ? trimmed : null;
	}

	private static buildModelCooldownKey(key: string, normalizedModel: string): string {
		return `${KeyPoolManager.hashKeyForMap(key)}::${normalizedModel}`;
	}

	private getEffectiveCooldown(key: string, normalizedModel: string | null): number {
		const globalCd = this.keyCooldowns.get(key) || 0;
		if (!normalizedModel) {
			return globalCd;
		}
		const modelCd =
			this.modelKeyCooldowns.get(
				KeyPoolManager.buildModelCooldownKey(key, normalizedModel),
			) || 0;
		return Math.max(globalCd, modelCd);
	}

	private getMaxActiveCooldownForKey(key: string, now: number): number {
		let maxCd = this.keyCooldowns.get(key) || 0;
		const keyHash = KeyPoolManager.hashKeyForMap(key);
		const models = this.activeModelsByKeyHash.get(keyHash);
		if (models && models.size > 0) {
			for (const model of Array.from(models)) {
				const cd = this.modelKeyCooldowns.get(`${keyHash}::${model}`) || 0;
				if (cd <= now) {
					models.delete(model);
				} else if (cd > maxCd) {
					maxCd = cd;
				}
			}
			if (models.size === 0) {
				this.activeModelsByKeyHash.delete(keyHash);
			}
		}
		return maxCd;
	}

	getKeys(): readonly string[] {
		return this.apiKeys;
	}

	clearCooldowns(): void {
		this.keyCooldowns.clear();
		this.modelKeyCooldowns.clear();
		this.activeModelsByKeyHash.clear();
		this.keyFailures.clear();
		this.modelBans.clear();
		this.providerBudgetCooldowns.clear();
		this.sessionKeyBindings.clear();
		this.roundRobinIndex = 0;
	}

	isProviderBudgetCoolingDown(providerBudgetKey: string): boolean {
		const normalized = providerBudgetKey.trim().toLowerCase();
		if (!normalized) return false;
		const until = this.providerBudgetCooldowns.get(normalized) || 0;
		if (until <= Date.now()) {
			if (until > 0) this.providerBudgetCooldowns.delete(normalized);
			return false;
		}
		return true;
	}

	getProviderBudgetCooldownExpiry(providerBudgetKey: string): number {
		const normalized = providerBudgetKey.trim().toLowerCase();
		if (!normalized) return 0;
		return this.providerBudgetCooldowns.get(normalized) || 0;
	}

	noteProviderBudgetExhausted(
		providerBudgetKey: string,
		cooldownMs: number,
		reason = "provider_budget_exhausted",
	): void {
		const normalized = providerBudgetKey.trim().toLowerCase();
		if (!normalized) return;
		const until = Date.now() + Math.max(0, cooldownMs);
		this.providerBudgetCooldowns.set(normalized, until);
		aiLogger.warn(
			"keyPoolManager",
			`Provider '${normalized}' placed on ${Math.ceil(cooldownMs / 1000)}s workspace budget cooldown. Reason: ${sanitizeProviderBudgetMessage(maskKeysInText(reason))}`,
		);
	}

	isModelBanned(model: string): boolean {
		const normalized = KeyPoolManager.normalizeModelName(model);
		if (!normalized) return false;
		const bannedUntil = this.modelBans.get(normalized) || 0;
		if (bannedUntil <= Date.now()) {
			if (bannedUntil > 0) this.modelBans.delete(normalized);
			return false;
		}
		return true;
	}

	getModelBanExpiry(model: string): number {
		const normalized = KeyPoolManager.normalizeModelName(model);
		if (!normalized) return 0;
		return this.modelBans.get(normalized) || 0;
	}

	banModel(model: string, durationSeconds: number): void {
		const normalized = KeyPoolManager.normalizeModelName(model);
		if (!normalized) return;
		const until = Date.now() + durationSeconds * 1000;
		this.modelBans.set(normalized, until);
	}

	countAliveKeys(
		candidateKeys?: readonly string[],
		model?: string | undefined,
	): number {
		const now = Date.now();
		const pool =
			candidateKeys && candidateKeys.length > 0 ? candidateKeys : this.apiKeys;
		const normalizedModel = KeyPoolManager.normalizeModelName(model);
		let alive = 0;
		for (const key of pool) {
			if (now >= this.getEffectiveCooldown(key, normalizedModel)) {
				alive += 1;
			}
		}
		return alive;
	}

	getKeyHealthSnapshot(model?: string | undefined): KeyHealthInfo[] {
		const now = Date.now();
		const normalizedModel = KeyPoolManager.normalizeModelName(model);
		return this.apiKeys.map((key) => {
			const cd = normalizedModel
				? this.getEffectiveCooldown(key, normalizedModel)
				: this.getMaxActiveCooldownForKey(key, now);
			return {
				keyMask: maskApiKey(key),
				cooldownUntil: cd,
				isAvailable: now >= cd,
				failures: this.keyFailures.get(key) || 0,
			};
		});
	}

	getModelHealthSnapshot(): ModelHealthInfo[] {
		const now = Date.now();
		return Array.from(this.modelBans.entries()).map(([model, bannedUntil]) => ({
			model,
			bannedUntil,
			isBanned: now < bannedUntil,
		}));
	}

	selectNextKey(
		candidateKeys?: readonly string[],
		sessionId?: string | undefined,
		model?: string | undefined,
	): { key: string; isFallback: boolean } {
		const now = Date.now();
		const pool =
			candidateKeys && candidateKeys.length > 0 ? candidateKeys : this.apiKeys;
		const total = pool.length;
		if (total === 0) {
			throw new Error("AgentRouter key pool is empty. No API keys configured.");
		}
		const normalizedModel = KeyPoolManager.normalizeModelName(model);

		const normalizedSessionId = sessionId?.trim();
		if (normalizedSessionId) {
			const poolFingerprint = fnv1aHash32(pool.join("\0")).toString(36);
			const bindingKey = `${normalizedSessionId}::${poolFingerprint}`;
			const boundKey = this.sessionKeyBindings.get(bindingKey);

			if (boundKey) {
				const boundIdx = pool.indexOf(boundKey);
				if (boundIdx !== -1) {
					const cd = this.getEffectiveCooldown(boundKey, normalizedModel);
					if (now >= cd) {
						return { key: boundKey, isFallback: false };
					}
					// Bound key entered cooldown (429/402/5xx/401) -> sticky failover to next healthy key
					for (let offset = 1; offset < total; offset++) {
						const idx = (boundIdx + offset) % total;
						const candidate = pool[idx];
						if (!candidate) continue;
						const candCd = this.getEffectiveCooldown(candidate, normalizedModel);
						if (now >= candCd) {
							this.sessionKeyBindings.set(bindingKey, candidate);
							return { key: candidate, isFallback: false };
						}
					}
				}
			}

			// First turn for this sessionId (or pool changed): deterministic hash assignment for KV-cache affinity
			const startIdx = fnv1aHash32(normalizedSessionId) % total;
			for (let i = 0; i < total; i++) {
				const idx = (startIdx + i) % total;
				const candidate = pool[idx];
				if (!candidate) continue;
				const cd = this.getEffectiveCooldown(candidate, normalizedModel);
				if (now >= cd) {
					this.sessionKeyBindings.set(bindingKey, candidate);
					return { key: candidate, isFallback: false };
				}
			}
		} else {
			// Stateless round-robin when sessionId is not supplied
			for (let i = 0; i < total; i++) {
				const idx = (this.roundRobinIndex + i) % total;
				const candidate = pool[idx];
				if (!candidate) continue;
				const cd = this.getEffectiveCooldown(candidate, normalizedModel);
				if (now >= cd) {
					this.roundRobinIndex = (idx + 1) % total;
					return { key: candidate, isFallback: false };
				}
			}
		}

		// All keys are on cooldown. Find key with nearest cooldown expiry.
		let nearestKey = pool[0] || "";
		let minCd = this.getEffectiveCooldown(nearestKey, normalizedModel) || Infinity;
		for (const k of pool) {
			const cd = this.getEffectiveCooldown(k, normalizedModel) || 0;
			if (cd < minCd) {
				minCd = cd;
				nearestKey = k;
			}
		}

		const waitMs = Math.max(0, minCd - now);
		// Return nearest key if within 3 seconds, otherwise throw explicit error
		if (waitMs <= 3000 && nearestKey) {
			return { key: nearestKey, isFallback: true };
		}

		throw new AgentRouterAllKeysExhaustedError(waitMs);
	}

	noteKeyFailure(
		key: string,
		cooldownMs: number,
		reason: string,
		options?: KeyFailureOptions,
	): void {
		const now = Date.now();
		const until = now + Math.max(0, cooldownMs);
		const normalizedModel = KeyPoolManager.normalizeModelName(options?.model);
		const useModelScope = Boolean(normalizedModel && options?.scope !== "global");

		if (useModelScope && normalizedModel) {
			const keyHash = KeyPoolManager.hashKeyForMap(key);
			this.modelKeyCooldowns.set(`${keyHash}::${normalizedModel}`, until);
			const tracked = this.activeModelsByKeyHash.get(keyHash) ?? new Set<string>();
			tracked.add(normalizedModel);
			this.activeModelsByKeyHash.set(keyHash, tracked);
		} else {
			this.keyCooldowns.set(key, until);
		}
		const fails = (this.keyFailures.get(key) || 0) + 1;
		this.keyFailures.set(key, fails);

		aiLogger.warn(
			"keyPoolManager",
			`Key ${maskApiKey(key)} placed on ${Math.ceil(cooldownMs / 1000)}s ${useModelScope && normalizedModel ? `per-model (${normalizedModel})` : "global"} cooldown. Reason: ${maskKeysInText(reason)} (failure count: ${fails})`,
		);
	}

	/**
	 * Records a model-scoped 429 rate-limit failure for `(key, model)`.
	 * Guarantees 03_TRAPS #13: other models on the same key stay healthy, and `model`
	 * is placed on a short bounded ban (<= 300s) ONLY when `alive === 0` across the pool.
	 */
	noteModelRateLimitFailure(
		key: string,
		model: string,
		cooldownMs: number,
		candidateKeys?: readonly string[],
		reason = "rate_limit_429",
	): { readonly alive: number; readonly modelBanned: boolean } {
		this.noteKeyFailure(key, cooldownMs, reason, { model, scope: "model" });
		const pool =
			candidateKeys && candidateKeys.length > 0 ? candidateKeys : this.apiKeys;
		const alive = this.countAliveKeys(pool, model);
		const shouldBanModel = alive === 0 && pool.length > 1;
		if (shouldBanModel) {
			const banSec = Math.min(
				MAX_MODEL_RATE_LIMIT_BAN_SEC,
				Math.max(1, Math.ceil(cooldownMs / 1000)),
			);
			this.banModel(model, banSec);
			aiLogger.warn(
				"keyPoolManager",
				`All ${pool.length} keys cooling down for model '${model}' (alive=0); placing short ${banSec}s model ban.`,
			);
		}
		return { alive, modelBanned: shouldBanModel };
	}

	noteKeySuccess(key: string, model?: string | undefined): void {
		this.keyFailures.delete(key);
		this.keyCooldowns.delete(key);
		const normalizedModel = KeyPoolManager.normalizeModelName(model);
		const keyHash = KeyPoolManager.hashKeyForMap(key);
		if (normalizedModel) {
			this.modelKeyCooldowns.delete(`${keyHash}::${normalizedModel}`);
			const tracked = this.activeModelsByKeyHash.get(keyHash);
			if (tracked) {
				tracked.delete(normalizedModel);
				if (tracked.size === 0) {
					this.activeModelsByKeyHash.delete(keyHash);
				}
			}
			this.modelBans.delete(normalizedModel);
			return;
		}
		const tracked = this.activeModelsByKeyHash.get(keyHash);
		if (tracked) {
			for (const trackedModel of tracked) {
				this.modelKeyCooldowns.delete(`${keyHash}::${trackedModel}`);
			}
			this.activeModelsByKeyHash.delete(keyHash);
		}
	}
}
