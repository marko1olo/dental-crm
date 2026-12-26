/**
 * keyPoolManager.ts — Multi-Key Round-Robin Rotation, Cooldown & Model Budget Tracker
 */

import {
	DEFAULT_AGENTROUTER_KEYS,
	type KeyHealthInfo,
	type ModelHealthInfo,
	AgentRouterAllKeysExhaustedError,
} from "./routerTypes.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { aiLogger } from "../aiLogger.js";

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

export class KeyPoolManager {
	private readonly apiKeys: string[];
	private readonly keyCooldowns = new BoundedTtlMap<string, number>({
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
	private readonly sessionKeyBindings = new BoundedTtlMap<string, string>({
		maxEntries: 5000,
		ttlMs: 4 * 60 * 60_000,
	});
	private roundRobinIndex = 0;

	constructor(keys: string[]) {
		this.apiKeys = [...keys];
	}

	getKeys(): readonly string[] {
		return this.apiKeys;
	}

	clearCooldowns(): void {
		this.keyCooldowns.clear();
		this.keyFailures.clear();
		this.modelBans.clear();
		this.sessionKeyBindings.clear();
		this.roundRobinIndex = 0;
	}

	isModelBanned(model: string): boolean {
		const bannedUntil = this.modelBans.get(model) || 0;
		return Date.now() < bannedUntil;
	}

	getModelBanExpiry(model: string): number {
		return this.modelBans.get(model) || 0;
	}

	banModel(model: string, durationSeconds: number): void {
		const until = Date.now() + durationSeconds * 1000;
		this.modelBans.set(model, until);
	}

	getKeyHealthSnapshot(): KeyHealthInfo[] {
		const now = Date.now();
		return this.apiKeys.map((key) => {
			const cd = this.keyCooldowns.get(key) || 0;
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
	): { key: string; isFallback: boolean } {
		const now = Date.now();
		const pool =
			candidateKeys && candidateKeys.length > 0 ? candidateKeys : this.apiKeys;
		const total = pool.length;
		if (total === 0) {
			throw new Error("AgentRouter key pool is empty. No API keys configured.");
		}

		const normalizedSessionId = sessionId?.trim();
		if (normalizedSessionId) {
			const poolFingerprint = fnv1aHash32(pool.join("\0")).toString(36);
			const bindingKey = `${normalizedSessionId}::${poolFingerprint}`;
			const boundKey = this.sessionKeyBindings.get(bindingKey);

			if (boundKey) {
				const boundIdx = pool.indexOf(boundKey);
				if (boundIdx !== -1) {
					const cd = this.keyCooldowns.get(boundKey) || 0;
					if (now >= cd) {
						return { key: boundKey, isFallback: false };
					}
					// Bound key entered cooldown (429/402/5xx/401) -> sticky failover to next healthy key
					for (let offset = 1; offset < total; offset++) {
						const idx = (boundIdx + offset) % total;
						const candidate = pool[idx];
						if (!candidate) continue;
						const candCd = this.keyCooldowns.get(candidate) || 0;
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
				const cd = this.keyCooldowns.get(candidate) || 0;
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
				const cd = this.keyCooldowns.get(candidate) || 0;
				if (now >= cd) {
					this.roundRobinIndex = (idx + 1) % total;
					return { key: candidate, isFallback: false };
				}
			}
		}

		// All keys are on cooldown. Find key with nearest cooldown expiry.
		let nearestKey = pool[0] || "";
		let minCd = this.keyCooldowns.get(nearestKey) || Infinity;
		for (const k of pool) {
			const cd = this.keyCooldowns.get(k) || 0;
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

	noteKeyFailure(key: string, cooldownMs: number, reason: string): void {
		const now = Date.now();
		const until = now + cooldownMs;
		this.keyCooldowns.set(key, until);
		const fails = (this.keyFailures.get(key) || 0) + 1;
		this.keyFailures.set(key, fails);

		aiLogger.warn(
			"keyPoolManager",
			`Key ${maskApiKey(key)} placed on ${Math.ceil(cooldownMs / 1000)}s cooldown. Reason: ${reason} (failure count: ${fails})`,
		);
	}

	noteKeySuccess(key: string): void {
		this.keyFailures.delete(key);
		this.keyCooldowns.delete(key);
	}
}
