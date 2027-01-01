/**
 * ttsKeyCooldownPool.ts — Strictly isolated TTS cooldown map (`BoundedTtlMap`).
 *
 * INVARIANT (08S §5.2 & 05_DVACHBOT trap #10):
 *   Gemini TTS free-tier limits (`3 RPM / 10 RPD` per key) MUST NEVER write into the shared
 *   text/vision/STT `GOOGLE_API_KEYS` health pools (`keyPoolManager.ts` / `keyRotationEngine.ts`).
 */

import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { fingerprintSecret, splitKeyList } from "../keys/keyHashing.js";

export const TTS_GLOBAL_COOLDOWN_MS = 60_000;
export const TTS_RATE_LIMIT_KEY_COOLDOWN_MS = 120_000;
export const TTS_AUTH_KEY_COOLDOWN_MS = 600_000;
export const TTS_MODEL_NOT_FOUND_COOLDOWN_MS = 600_000;
export const TTS_MODEL_UNAVAILABLE_COOLDOWN_MS = 90_000;
export const TTS_MODEL_TIMEOUT_COOLDOWN_MS = 120_000;

export interface TtsKeyCandidate {
	readonly value: string;
	readonly fingerprint: string;
	readonly source: string;
}

export interface TtsKeyCooldownPoolOptions {
	readonly nowFn?: (() => number) | undefined;
	readonly maxKeyModelEntries?: number | undefined;
	readonly maxModelEntries?: number | undefined;
}

/**
 * Resolves Google/Gemini API keys for TTS directly from env without mutating or reading
 * shared speech/LLM key rotation state.
 */
export function resolveGoogleTtsApiKeys(
	env: Readonly<Record<string, string | undefined>> = process.env,
): readonly TtsKeyCandidate[] {
	const rawList: Array<{ value: string; source: string }> = [];
	for (const listName of ["GOOGLE_API_KEYS", "GEMINI_API_KEYS"]) {
		const keys = splitKeyList(env[listName]);
		keys.forEach((value, idx) => {
			rawList.push({ value, source: `${listName}[${idx + 1}]` });
		});
	}
	for (const singleName of ["GOOGLE_API_KEY", "GEMINI_API_KEY"]) {
		const single = env[singleName]?.trim();
		if (single) {
			rawList.push({ value: single, source: singleName });
		}
	}

	const seen = new Set<string>();
	const result: TtsKeyCandidate[] = [];
	for (const item of rawList) {
		if (!item.value || seen.has(item.value)) continue;
		seen.add(item.value);
		result.push({
			value: item.value,
			fingerprint: fingerprintSecret(item.value),
			source: item.source,
		});
	}
	return result;
}

export class TtsKeyCooldownPool {
	private readonly nowFn: () => number;
	private readonly perModelKeyCooldowns: BoundedTtlMap<string, number>;
	private readonly scopedModelCooldowns: BoundedTtlMap<string, number>;
	private readonly modelCooldowns: BoundedTtlMap<string, number>;
	private globalCooldownUntilMs = 0;
	private roundRobinCursor = 0;

	constructor(options: TtsKeyCooldownPoolOptions = {}) {
		this.nowFn = options.nowFn ?? (() => Date.now());
		this.perModelKeyCooldowns = new BoundedTtlMap<string, number>({
			maxEntries: options.maxKeyModelEntries ?? 256,
			ttlMs: TTS_AUTH_KEY_COOLDOWN_MS,
			touchOnGet: false,
		});
		this.scopedModelCooldowns = new BoundedTtlMap<string, number>({
			maxEntries: options.maxKeyModelEntries ?? 512,
			ttlMs: TTS_RATE_LIMIT_KEY_COOLDOWN_MS,
			touchOnGet: false,
		});
		this.modelCooldowns = new BoundedTtlMap<string, number>({
			maxEntries: options.maxModelEntries ?? 32,
			ttlMs: TTS_MODEL_NOT_FOUND_COOLDOWN_MS,
			touchOnGet: false,
		});
	}

	private static pairKey(model: string, fingerprint: string): string {
		return `${model}::${fingerprint}`;
	}

	private static scopeModelKey(scopeKey: string, model: string): string {
		return `${scopeKey}::${model}`;
	}

	isGlobalCooling(): boolean {
		return this.nowFn() < this.globalCooldownUntilMs;
	}

	tripGlobalCooldown(durationMs = TTS_GLOBAL_COOLDOWN_MS): void {
		this.globalCooldownUntilMs = this.nowFn() + Math.max(1000, durationMs);
	}

	clearGlobalCooldown(): void {
		this.globalCooldownUntilMs = 0;
	}

	isModelCooling(model: string): boolean {
		const until = this.modelCooldowns.get(model);
		return typeof until === "number" && this.nowFn() < until;
	}

	isScopedModelCooling(scopeKey: string, model: string): boolean {
		const until = this.scopedModelCooldowns.get(
			TtsKeyCooldownPool.scopeModelKey(scopeKey, model),
		);
		return typeof until === "number" && this.nowFn() < until;
	}

	coolScopedModel(
		scopeKey: string,
		model: string,
		durationMs = TTS_RATE_LIMIT_KEY_COOLDOWN_MS,
	): void {
		const safeMs = Math.max(1000, durationMs);
		this.scopedModelCooldowns.set(
			TtsKeyCooldownPool.scopeModelKey(scopeKey, model),
			this.nowFn() + safeMs,
			safeMs,
		);
	}

	coolModel(model: string, durationMs: number): void {
		const safeMs = Math.max(1000, durationMs);
		this.modelCooldowns.set(model, this.nowFn() + safeMs, safeMs);
	}

	isKeyCoolingForModel(model: string, fingerprint: string): boolean {
		const until = this.perModelKeyCooldowns.get(
			TtsKeyCooldownPool.pairKey(model, fingerprint),
		);
		return typeof until === "number" && this.nowFn() < until;
	}

	coolKeyForModel(model: string, fingerprint: string, durationMs: number): void {
		const safeMs = Math.max(1000, durationMs);
		this.perModelKeyCooldowns.set(
			TtsKeyCooldownPool.pairKey(model, fingerprint),
			this.nowFn() + safeMs,
			safeMs,
		);
	}

	recordHttpStatusFailure(model: string, fingerprint: string, statusCode: number): void {
		if (statusCode === 401 || statusCode === 403) {
			this.coolKeyForModel(model, fingerprint, TTS_AUTH_KEY_COOLDOWN_MS);
			return;
		}
		if (statusCode === 429) {
			this.coolKeyForModel(model, fingerprint, TTS_RATE_LIMIT_KEY_COOLDOWN_MS);
			return;
		}
		if (statusCode === 404) {
			this.coolModel(model, TTS_MODEL_NOT_FOUND_COOLDOWN_MS);
			return;
		}
		if (statusCode === 503 || statusCode === 502 || statusCode === 504) {
			this.coolModel(model, TTS_MODEL_UNAVAILABLE_COOLDOWN_MS);
		}
	}

	recordModelTimeout(model: string): void {
		this.coolModel(model, TTS_MODEL_TIMEOUT_COOLDOWN_MS);
	}

	recordSuccess(): void {
		this.globalCooldownUntilMs = 0;
	}

	/**
	 * Returns up to `maxCount` uncooled key candidates for `model` using fair deterministic round-robin.
	 */
	pickAvailableKeysForModel(
		model: string,
		allKeys: readonly TtsKeyCandidate[],
		maxCount = 2,
	): readonly TtsKeyCandidate[] {
		if (allKeys.length === 0 || this.isModelCooling(model)) {
			return [];
		}
		const available = allKeys.filter(
			(candidate) => !this.isKeyCoolingForModel(model, candidate.fingerprint),
		);
		if (available.length === 0) {
			return [];
		}
		const start = this.roundRobinCursor % available.length;
		this.roundRobinCursor = (this.roundRobinCursor + 1) % 1_000_000;
		const limit = Math.max(1, Math.min(maxCount, available.length));
		const picked: TtsKeyCandidate[] = [];
		for (let i = 0; i < limit; i += 1) {
			const candidate = available[(start + i) % available.length];
			if (candidate) picked.push(candidate);
		}
		return picked;
	}

	getDiagnostics(): {
		readonly globalCooling: boolean;
		readonly cooledModelCount: number;
		readonly cooledPairCount: number;
		readonly cooledScopedModelCount: number;
	} {
		return {
			globalCooling: this.isGlobalCooling(),
			cooledModelCount: this.modelCooldowns.size,
			cooledPairCount: this.perModelKeyCooldowns.size,
			cooledScopedModelCount: this.scopedModelCooldowns.size,
		};
	}

	reset(): void {
		this.perModelKeyCooldowns.clear();
		this.scopedModelCooldowns.clear();
		this.modelCooldowns.clear();
		this.globalCooldownUntilMs = 0;
		this.roundRobinCursor = 0;
	}
}

export const defaultTtsKeyCooldownPool = new TtsKeyCooldownPool();
