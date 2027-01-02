import { randomBytes } from "node:crypto";
import { existsSync, unlinkSync } from "node:fs";
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import type { ModelHealthRecord } from "./types.js";
import {
	fingerprintSecret,
	sanitizeProviderErrorMessage,
	modelHealthFilePath,
} from "./keyHashing.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("speechModelHealthEngine");

export const MODEL_HEALTH_MAX_ENTRIES = 500;
const MAX_MODEL_HEALTH_FILE_BYTES = 1024 * 1024;
const SHARED_MODEL_HEALTH_SCOPE = "shared_pool";
const DEFAULT_MODEL_HEALTH_PROVIDER = "default";
const DEFAULT_MODEL_HEALTH_PREFIX = `${SHARED_MODEL_HEALTH_SCOPE}::${DEFAULT_MODEL_HEALTH_PROVIDER}::`;

export interface ModelHealthScopeOptions {
	/** Tenant scope or "shared_pool" when omitted. */
	readonly orgScope?: string | null | undefined;
	/** Provider namespace (e.g. "gemini", "openai", "agentrouter"). */
	readonly provider?: string | null | undefined;
}

function buildModelHealthScopeKey(
	modelName: string,
	options?: ModelHealthScopeOptions,
): string {
	const org = options?.orgScope?.trim() || SHARED_MODEL_HEALTH_SCOPE;
	const provider = options?.provider?.trim().toLowerCase() || DEFAULT_MODEL_HEALTH_PROVIDER;
	return `${org}::${provider}::${modelName}`;
}

function normalizePersistedModelKey(rawKey: string): string {
	return rawKey.includes("::") ? rawKey : buildModelHealthScopeKey(rawKey);
}

function toExternalModelHealthKey(scopedKey: string): string {
	return scopedKey.startsWith(DEFAULT_MODEL_HEALTH_PREFIX)
		? scopedKey.slice(DEFAULT_MODEL_HEALTH_PREFIX.length)
		: scopedKey;
}
const persistedModelHealthEntrySchema = z
	.object({
		bannedUntil: z.number().finite().nonnegative(),
		failures: z.number().finite().nonnegative().optional(),
		lastFailureAt: z.number().finite().nonnegative().nullable().optional(),
		lastSuccessAt: z.number().finite().nonnegative().nullable().optional(),
		lastError: z.string().nullable().optional(),
	})
	.passthrough();
const persistedModelHealthFileSchema = z
	.object({
		version: z.literal(1),
		savedAt: z.string().optional(),
		models: z.record(z.string(), z.unknown()),
	})
	.passthrough();
const modelHealthByName = new BoundedTtlMap<string, ModelHealthRecord>({
	maxEntries: MODEL_HEALTH_MAX_ENTRIES,
	touchOnGet: true,
});
const DISTINCT_KEY_CONFIRMATION_WINDOW_MS = 15 * 60 * 1000;
const SINGLE_KEY_404_SHORT_COOLDOWN_SEC = 300;
const SINGLE_KEY_404_REPEAT_COOLDOWN_SEC = 900;
const distinctErrorKeysByModel = new BoundedTtlMap<string, Map<string, number>>({
	maxEntries: MODEL_HEALTH_MAX_ENTRIES,
	ttlMs: DISTINCT_KEY_CONFIRMATION_WINDOW_MS,
});

function sweepExpiredModelHealth(now = Date.now()): void {
	modelHealthByName.pruneExpired(now);
	for (const [name, health] of modelHealthByName.entries()) {
		const isBanExpired = health.bannedUntil <= now;
		const isFailureWindowExpired =
			!health.lastFailureAt || now - health.lastFailureAt > DISTINCT_KEY_CONFIRMATION_WINDOW_MS;
		if (isBanExpired && isFailureWindowExpired) {
			modelHealthByName.delete(name);
		}
	}
}
let modelHealthLoadedFromDisk = false;
let modelHealthLoadPromise: Promise<void> | null = null;
let modelHealthPersistChain: Promise<void> = Promise.resolve();
let modelHealthPersistDirty = false;
let modelHealthPersistTimer: ReturnType<typeof setTimeout> | null = null;
const MODEL_HEALTH_PERSIST_DEBOUNCE_MS = 250;

export function ensureModelHealthLoaded(): Promise<void> {
	if (modelHealthLoadedFromDisk) return Promise.resolve();
	if (modelHealthLoadPromise) return modelHealthLoadPromise;
	const filePath = modelHealthFilePath();
	if (!filePath) {
		modelHealthLoadedFromDisk = true;
		return Promise.resolve();
	}
	const loadTask = (async () => {
		try {
			const fileStat = await stat(filePath);
			if (fileStat.size > MAX_MODEL_HEALTH_FILE_BYTES) {
				logger.warn(
					{ filePath, sizeBytes: fileStat.size, maxBytes: MAX_MODEL_HEALTH_FILE_BYTES },
					"Model health cache exceeds 1 MB limit; skipping disk load without clearing in-memory cache",
				);
				return;
			}
			const raw = await readFile(filePath, "utf8");
			const parsedJson: unknown = JSON.parse(raw);
			const validatedFile = persistedModelHealthFileSchema.safeParse(parsedJson);
			if (!validatedFile.success) {
				logger.warn(
					{ filePath, issues: validatedFile.error.issues.slice(0, 5) },
					"Model health cache failed schema validation; preserving in-memory cache",
				);
				return;
			}
			const now = Date.now();
			for (const [model, data] of Object.entries(validatedFile.data.models)) {
				const parsedEntry = persistedModelHealthEntrySchema.safeParse(data);
				if (!parsedEntry.success) continue;
				const { bannedUntil, failures, lastFailureAt, lastSuccessAt, lastError } = parsedEntry.data;
				if (!Number.isFinite(bannedUntil) || bannedUntil <= now) continue;
				const scopedModelKey = normalizePersistedModelKey(model);
				if (modelHealthByName.has(scopedModelKey)) continue;
				modelHealthByName.set(
					scopedModelKey,
					{
						bannedUntil,
						failures: Math.max(1, Math.floor(failures ?? 1)),
						lastFailureAt: lastFailureAt ?? null,
						lastSuccessAt: lastSuccessAt ?? null,
						lastError: lastError
							? sanitizeProviderErrorMessage(lastError)
							: null,
					},
					Math.max(bannedUntil - now, DISTINCT_KEY_CONFIRMATION_WINDOW_MS),
				);
			}
		} catch (err) {
			const errCode = isPlainRecord(err) && typeof err.code === "string" ? err.code : null;
			if (errCode !== "ENOENT") {
				logger.warn(
					{ err: safeLogError(err), filePath },
					"Failed to load model health cache; preserving in-memory cache",
				);
			}
		} finally {
			modelHealthLoadedFromDisk = true;
			modelHealthLoadPromise = null;
		}
	})();
	modelHealthLoadPromise = loadTask;
	return loadTask;
}

function triggerModelHealthLoad(): void {
	if (!modelHealthLoadedFromDisk && !modelHealthLoadPromise) {
		void ensureModelHealthLoaded();
	}
}

async function flushModelHealthToDiskAsync(): Promise<void> {
	if (!modelHealthPersistDirty) return;
	modelHealthPersistDirty = false;
	const filePath = modelHealthFilePath();
	if (!filePath) return;
	const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
	try {
		const now = Date.now();
		sweepExpiredModelHealth(now);
		const activeModels: Record<string, ModelHealthRecord> = {};
		for (const [name, health] of modelHealthByName.entries()) {
			if (Number.isFinite(health.bannedUntil) && health.bannedUntil > now) {
				activeModels[toExternalModelHealthKey(name)] = health;
			}
		}
		const payload = {
			version: 1,
			savedAt: new Date(now).toISOString(),
			models: activeModels,
		};
		const serialized = `${JSON.stringify(payload, null, 2)}\n`;
		await mkdir(dirname(filePath), { recursive: true });
		await writeFile(tmpPath, serialized, "utf8");
		await rename(tmpPath, filePath);
	} catch (err) {
		try {
			await unlink(tmpPath);
		} catch (cleanupErr) {
			const cleanupCode =
				isPlainRecord(cleanupErr) && typeof cleanupErr.code === "string"
					? cleanupErr.code
					: null;
			if (cleanupCode !== "ENOENT") {
				logger.debug(
					{ err: safeLogError(cleanupErr), tmpPath },
					"Failed to remove temporary model health file",
				);
			}
		}
		// Non-fatal safety cache
		logger.debug({ err: safeLogError(err), filePath }, "Failed to persist model health cache (non-fatal)");
	}
}

function saveModelHealthToDisk(): void {
	triggerModelHealthLoad();
	const filePath = modelHealthFilePath();
	if (!filePath) return;
	modelHealthPersistDirty = true;
	if (modelHealthPersistTimer) return;
	modelHealthPersistTimer = setTimeout(() => {
		modelHealthPersistTimer = null;
		modelHealthPersistChain = modelHealthPersistChain.then(
			() => flushModelHealthToDiskAsync(),
			() => flushModelHealthToDiskAsync(),
		);
	}, MODEL_HEALTH_PERSIST_DEBOUNCE_MS);
	if (typeof modelHealthPersistTimer.unref === "function") {
		modelHealthPersistTimer.unref();
	}
}

export function isModelBanned(
	modelName: string,
	options?: ModelHealthScopeOptions,
): boolean {
	triggerModelHealthLoad();
	const now = Date.now();
	const scopedKey = buildModelHealthScopeKey(modelName, options);
	const sharedProviderKey = buildModelHealthScopeKey(modelName, {
		provider: options?.provider,
	});
	const sharedDefaultKey = buildModelHealthScopeKey(modelName);
	const keysToCheck = [scopedKey];
	if (sharedProviderKey !== scopedKey) {
		keysToCheck.push(sharedProviderKey);
	}
	if (sharedDefaultKey !== scopedKey && sharedDefaultKey !== sharedProviderKey) {
		keysToCheck.push(sharedDefaultKey);
	}
	for (const key of keysToCheck) {
		const health = modelHealthByName.get(key);
		if (!health) continue;
		if (!Number.isFinite(health.bannedUntil) || health.bannedUntil <= now) {
			modelHealthByName.delete(key);
			continue;
		}
		return true;
	}
	return false;
}

export function getBannedModels(
	options?: ModelHealthScopeOptions,
): Record<string, { bannedUntil: number; reason?: string | undefined }> {
	triggerModelHealthLoad();
	const now = Date.now();
	sweepExpiredModelHealth(now);
	const out: Record<string, { bannedUntil: number; reason?: string | undefined }> = {};
	const hasFilter = Boolean(options && (options.orgScope?.trim() || options.provider?.trim()));
	if (!hasFilter) {
		for (const [name, h] of modelHealthByName.entries()) {
			if (!Number.isFinite(h.bannedUntil) || h.bannedUntil <= now) continue;
			out[toExternalModelHealthKey(name)] = {
				bannedUntil: h.bannedUntil,
				reason: h.lastError ?? undefined,
			};
		}
		return out;
	}
	const targetOrg = options?.orgScope?.trim() || SHARED_MODEL_HEALTH_SCOPE;
	const targetProvider = options?.provider?.trim().toLowerCase() || null;
	const preferredPrefixes: string[] = [];
	if (targetProvider) {
		preferredPrefixes.push(`${targetOrg}::${targetProvider}::`);
		const sharedProv = `${SHARED_MODEL_HEALTH_SCOPE}::${targetProvider}::`;
		if (!preferredPrefixes.includes(sharedProv)) {
			preferredPrefixes.push(sharedProv);
		}
	}
	const sharedDefault = `${SHARED_MODEL_HEALTH_SCOPE}::${DEFAULT_MODEL_HEALTH_PROVIDER}::`;
	if (!preferredPrefixes.includes(sharedDefault)) {
		preferredPrefixes.push(sharedDefault);
	}
	for (const [name, h] of modelHealthByName.entries()) {
		if (!Number.isFinite(h.bannedUntil) || h.bannedUntil <= now) continue;
		if (!targetProvider) {
			const firstSep = name.indexOf("::");
			const secondSep = firstSep >= 0 ? name.indexOf("::", firstSep + 2) : -1;
			if (firstSep < 0 || secondSep < 0) continue;
			const entryOrg = name.slice(0, firstSep);
			const entryModel = name.slice(secondSep + 2);
			if (entryOrg !== targetOrg && entryOrg !== SHARED_MODEL_HEALTH_SCOPE) continue;
			const existing = out[entryModel];
			if (!existing || h.bannedUntil > existing.bannedUntil) {
				out[entryModel] = {
					bannedUntil: h.bannedUntil,
					reason: h.lastError ?? undefined,
				};
			}
			continue;
		}
		for (const prefix of preferredPrefixes) {
			if (!name.startsWith(prefix)) continue;
			const modelKey = name.slice(prefix.length);
			const existing = out[modelKey];
			if (!existing || h.bannedUntil > existing.bannedUntil) {
				out[modelKey] = {
					bannedUntil: h.bannedUntil,
					reason: h.lastError ?? undefined,
				};
			}
			break;
		}
	}
	return out;
}

export function getModelHealthCacheSizeForTests(): number {
	sweepExpiredModelHealth(Date.now());
	return modelHealthByName.size;
}

export function banModel(
	modelName: string,
	durationSeconds: number,
	reason?: string,
	options?: ModelHealthScopeOptions,
): void {
	if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
		logger.warn({ modelName, durationSeconds }, "Ignored non-finite or non-positive model ban duration");
		return;
	}
	triggerModelHealthLoad();
	const scopedKey = buildModelHealthScopeKey(modelName, options);
	const health = modelHealthByName.get(scopedKey) ?? {
		bannedUntil: 0,
		failures: 0,
		lastFailureAt: null,
		lastSuccessAt: null,
		lastError: null,
	};
	health.bannedUntil = Date.now() + durationSeconds * 1000;
	health.failures += 1;
	health.lastFailureAt = Date.now();
	if (reason) health.lastError = sanitizeProviderErrorMessage(reason);
	modelHealthByName.set(
		scopedKey,
		health,
		Math.max(durationSeconds * 1000, DISTINCT_KEY_CONFIRMATION_WINDOW_MS),
	);
	saveModelHealthToDisk();
	logger.warn(
		{ modelName, scopedKey, durationSeconds, reason: reason ?? "unknown" },
		"Model banned",
	);
}

export interface RecordModelFailureOptions extends ModelHealthScopeOptions {
	/** Optional API key or fingerprint that observed this error (hashed via SHA-256 internally). */
	readonly keyFingerprint?: string | undefined;
	/** Total configured keys in the provider pool (multi-key pools >= 2 require confirmation from >= 2 distinct keys). */
	readonly poolSize?: number | undefined;
}

function recordDistinctErrorKey(
	bucketKey: string,
	keyHash: string,
	now: number,
): number {
	const existing = distinctErrorKeysByModel.get(bucketKey) ?? new Map<string, number>();
	for (const [k, ts] of existing.entries()) {
		if (now - ts > DISTINCT_KEY_CONFIRMATION_WINDOW_MS) {
			existing.delete(k);
		}
	}
	existing.set(keyHash, now);
	distinctErrorKeysByModel.set(bucketKey, existing);
	return existing.size;
}

function clearDistinctErrorKeysForModel(scopedModelKey: string): void {
	distinctErrorKeysByModel.delete(`${scopedModelKey}:404`);
	distinctErrorKeysByModel.delete(`${scopedModelKey}:503`);
}

export function recordModelFailure(
	modelName: string,
	error: unknown,
	options?: RecordModelFailureOptions,
): number {
	triggerModelHealthLoad();
	const errLower = sanitizeProviderErrorMessage(
		error instanceof Error ? error.message : String(error ?? ""),
	).toLowerCase();

	const now = Date.now();
	const scope: ModelHealthScopeOptions = {
		orgScope: options?.orgScope,
		provider: options?.provider,
	};
	const scopedKey = buildModelHealthScopeKey(modelName, scope);
	const rawKeyRef = options?.keyFingerprint?.trim();
	const keyHash = rawKeyRef ? fingerprintSecret(rawKeyRef) : null;
	// Never assume poolSize=2 when omitted: single-key clinics must still cool/ban failing models.
	const inferredPoolSize =
		options?.poolSize !== undefined && Number.isFinite(options.poolSize)
			? Math.max(1, Math.floor(options.poolSize))
			: 1;

	const isNotFound = /\b404\b|not_?found|does not exist/i.test(errLower);
	if (isNotFound) {
		if (inferredPoolSize >= 2 && keyHash) {
			const distinct404Count = recordDistinctErrorKey(
				`${scopedKey}:404`,
				keyHash,
				now,
			);
			if (distinct404Count < 2) {
				logger.warn(
					{
						modelName,
						scopedKey,
						distinct404Count,
						poolSize: inferredPoolSize,
					},
					"Single-key 404 observed on multi-key pool; awaiting 2nd independent key before banning model (03_TRAPS #11)",
				);
				return 0;
			}
			const banSec = 86400; // 24 hours only after >= 2 distinct keys confirmed 404
			banModel(modelName, banSec, "Model not found (404 confirmed on >=2 keys)", scope);
			return banSec;
		}

		// Single-key pool: use short bounded cooldown instead of 24h permanent ban
		const prev = modelHealthByName.get(scopedKey);
		const isRepeat =
			Boolean(prev?.lastFailureAt) &&
			now - (prev?.lastFailureAt ?? 0) <= DISTINCT_KEY_CONFIRMATION_WINDOW_MS &&
			(prev?.failures ?? 0) >= 1;
		const shortCooldownSec = isRepeat
			? SINGLE_KEY_404_REPEAT_COOLDOWN_SEC
			: SINGLE_KEY_404_SHORT_COOLDOWN_SEC;
		banModel(modelName, shortCooldownSec, "Model not found (404 single-key short cooldown)", scope);
		return shortCooldownSec;
	}

	const isServiceUnavailable = /\b503\b|unavailable|overloaded/i.test(errLower);
	if (isServiceUnavailable && inferredPoolSize >= 2 && keyHash) {
		const distinct503Count = recordDistinctErrorKey(
			`${scopedKey}:503`,
			keyHash,
			now,
		);
		if (distinct503Count < 2) {
			logger.warn(
				{
					modelName,
					scopedKey,
					distinct503Count,
					poolSize: inferredPoolSize,
				},
				"Single-key 503 observed on multi-key pool; awaiting 2nd independent key before banning model (03_TRAPS #11)",
			);
			return 0;
		}
	}

	const health = modelHealthByName.get(scopedKey) ?? {
		bannedUntil: 0,
		failures: 0,
		lastFailureAt: null,
		lastSuccessAt: null,
		lastError: null,
	};

	let count = health.failures;
	if (health.lastFailureAt && now - health.lastFailureAt > 15 * 60 * 1000) {
		count = 0;
	}
	count += 1;

	// Progressive backoff: 60s for 1st transient 503 spike, 300s (5m) for 2nd, 1200s (20m) for persistent overload
	let banSec = 60;
	if (count === 2) banSec = 300;
	else if (count >= 3) banSec = 1200;

	health.failures = count;
	health.bannedUntil = now + banSec * 1000;
	health.lastFailureAt = now;
	health.lastError = sanitizeProviderErrorMessage(errLower);
	modelHealthByName.set(
		scopedKey,
		health,
		Math.max(banSec * 1000, DISTINCT_KEY_CONFIRMATION_WINDOW_MS),
	);
	saveModelHealthToDisk();

	logger.warn(
		{ modelName, scopedKey, errorSample: errLower.slice(0, 100), failureCount: count, banSeconds: banSec },
		"Model failed and banned",
	);
	return banSec;
}

export function recordModelSuccess(
	modelName: string,
	options?: ModelHealthScopeOptions,
): void {
	triggerModelHealthLoad();
	const scopedKey = buildModelHealthScopeKey(modelName, options);
	clearDistinctErrorKeysForModel(scopedKey);
	if (modelHealthByName.has(scopedKey)) {
		modelHealthByName.delete(scopedKey);
		saveModelHealthToDisk();
		logger.info({ modelName, scopedKey }, "Model answered successfully. Ban lifted.");
	}
}

export function filterActiveModelCascade(
	cascade: readonly string[],
	options?: ModelHealthScopeOptions,
): string[] {
	triggerModelHealthLoad();
	const active: string[] = [];
	const seen = new Set<string>();

	for (const m of cascade) {
		if (seen.has(m)) continue;
		seen.add(m);
		if (!isModelBanned(m, options)) {
			active.push(m);
		}
	}

	// If all models in cascade are banned, return the last model as safe fallback (better to try than silence)
	if (active.length === 0 && cascade.length > 0) {
		const fallbackModel = cascade[cascade.length - 1];
		return fallbackModel ? [fallbackModel] : [];
	}
	return active;
}

export function clearModelHealthMemoryForTests(): void {
	modelHealthByName.clear();
	distinctErrorKeysByModel.clear();
	modelHealthLoadedFromDisk = true;
	modelHealthLoadPromise = null;
	modelHealthPersistDirty = false;
	if (modelHealthPersistTimer) {
		clearTimeout(modelHealthPersistTimer);
		modelHealthPersistTimer = null;
	}
	const filePath = modelHealthFilePath();
	if (filePath && existsSync(filePath)) {
		try {
			unlinkSync(filePath);
		} catch (err) {
			logger.warn({ err: safeLogError(err), filePath }, "Failed to unlink model health test file");
		}
	}
}
