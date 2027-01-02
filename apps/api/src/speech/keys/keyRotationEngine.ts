import { randomBytes, randomInt } from "node:crypto";
import { existsSync, unlinkSync } from "node:fs";
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import type {
	KeyHealth,
	KeyPoolProviderId,
	KeySelectionMode,
	PersistedKeyHealthFile,
	ProviderKeySpec,
	SpeechProviderKeyCandidate,
	SpeechProviderKeyHealthSnapshot,
	SpeechProviderKeyPoolSummary,
} from "./types.js";
import { SpeechProviderRequestError } from "./proxyAndTunnel.js";
import { clearModelHealthMemoryForTests } from "./modelHealthEngine.js";
import {
	authCooldownMs,
	errorCooldownMs,
	fingerprintSecret,
	isPersistedHealthKey,
	keyHealthFilePath,
	keyHealthTtlMs,
	maxNumberedKeys,
	normalizePersistedHealth,
	numberFromEnv,
	rateLimitCooldownMs,
	sanitizeProviderErrorMessage,
	speechProviderTimeoutMs,
	splitKeyList,
} from "./keyHashing.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("speechKeyRotationEngine");

const KEY_HEALTH_MAX_ENTRIES = 500;
const MAX_KEY_HEALTH_FILE_BYTES = 1024 * 1024;
const ROUND_ROBIN_PROVIDER_MAX_ENTRIES = 200;
const SHARED_POOL_SCOPE = "shared_pool";
const REVOKED_KEY_RECHECK_COOLDOWN_MS = 60 * 60 * 1000; // 1h bounded cooldown with retry (never 365d permanent lockout)
const keyHealthByFingerprint = new BoundedTtlMap<string, KeyHealth>({
	maxEntries: KEY_HEALTH_MAX_ENTRIES,
	touchOnGet: true,
});
const modelRateLimitByKey = new BoundedTtlMap<string, KeyHealth>({
	maxEntries: KEY_HEALTH_MAX_ENTRIES * 4,
	touchOnGet: true,
});

export interface KeyHealthScopeOptions {
	readonly model?: string | null | undefined;
	readonly orgScope?: string | null | undefined;
}

function normalizeScopeToken(raw?: string | null | undefined): string {
	const trimmed = raw?.trim();
	return trimmed && trimmed.length > 0 ? trimmed : SHARED_POOL_SCOPE;
}

function normalizeModelScopeToken(raw?: string | null | undefined): string {
	const trimmed = raw?.trim().toLowerCase();
	return trimmed && trimmed.length > 0 ? trimmed : "*";
}
const persistedKeyHealthFileSchema = z
	.object({
		version: z.literal(1),
		savedAt: z.string().optional(),
		health: z.record(z.string(), z.unknown()),
	})
	.passthrough();
let keyHealthLoadedFromDisk = false;
let keyHealthLoadPromise: Promise<void> | null = null;
let keyHealthPersistChain: Promise<void> = Promise.resolve();
let keyHealthPersistDirty = false;
let keyHealthPersistTimer: ReturnType<typeof setTimeout> | null = null;
const KEY_HEALTH_PERSIST_DEBOUNCE_MS = 250;

export function clearSpeechKeyHealthMemoryForTests(): void {
	keyHealthByFingerprint.clear();
	modelRateLimitByKey.clear();
	roundRobinIndexByProvider.clear();
	keyHealthLoadedFromDisk = true;
	keyHealthLoadPromise = null;
	keyHealthPersistDirty = false;
	if (keyHealthPersistTimer) {
		clearTimeout(keyHealthPersistTimer);
		keyHealthPersistTimer = null;
	}
	const filePath = keyHealthFilePath();
	if (filePath && existsSync(filePath)) {
		try {
			unlinkSync(filePath);
		} catch (err) {
			logger.warn({ err: safeLogError(err), filePath }, "Failed to unlink key health test file");
		}
	}
	clearModelHealthMemoryForTests();
}

const providerKeySpecs: Record<string, ProviderKeySpec> = {
	none: { singles: [], lists: [], numberedBases: [] },
	browser_speech: { singles: [], lists: [], numberedBases: [] },
	groq_whisper: {
		singles: ["GROQ_API_KEY"],
		lists: ["GROQ_API_KEYS"],
		numberedBases: ["GROQ_API_KEY"],
	},
	groq: {
		singles: ["GROQ_API_KEY"],
		lists: ["GROQ_API_KEYS"],
		numberedBases: ["GROQ_API_KEY"],
	},
	openai_transcribe: {
		singles: ["OPENAI_API_KEY"],
		lists: ["OPENAI_API_KEYS"],
		numberedBases: ["OPENAI_API_KEY"],
	},
	openai: {
		singles: ["OPENAI_API_KEY"],
		lists: ["OPENAI_API_KEYS"],
		numberedBases: ["OPENAI_API_KEY"],
	},
	deepgram_streaming: {
		singles: ["DEEPGRAM_API_KEY"],
		lists: ["DEEPGRAM_API_KEYS"],
		numberedBases: ["DEEPGRAM_API_KEY"],
	},
	assemblyai_async: {
		singles: ["ASSEMBLYAI_API_KEY"],
		lists: ["ASSEMBLYAI_API_KEYS"],
		numberedBases: ["ASSEMBLYAI_API_KEY"],
	},
	cloudflare_whisper: {
		singles: ["CLOUDFLARE_API_TOKEN"],
		lists: ["CLOUDFLARE_API_TOKENS"],
		numberedBases: ["CLOUDFLARE_API_TOKEN"],
	},
	azure_speech: {
		singles: ["AZURE_SPEECH_KEY"],
		lists: ["AZURE_SPEECH_KEYS"],
		numberedBases: ["AZURE_SPEECH_KEY"],
	},
	google_speech: {
		singles: [
			"GOOGLE_APPLICATION_CREDENTIALS",
			"GOOGLE_API_KEY",
			"GEMINI_API_KEY",
		],
		lists: ["GOOGLE_API_KEYS", "GEMINI_API_KEYS"],
		numberedBases: ["GOOGLE_API_KEY", "GEMINI_API_KEY"],
	},
	gemini_transcribe_live: {
		singles: [
			"GEMINI_API_KEY",
			"GOOGLE_API_KEY",
			"GOOGLE_APPLICATION_CREDENTIALS",
		],
		lists: ["GEMINI_API_KEYS", "GOOGLE_API_KEYS"],
		numberedBases: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
	},
	gemini: {
		singles: [
			"GEMINI_API_KEY",
			"GOOGLE_API_KEY",
			"GOOGLE_APPLICATION_CREDENTIALS",
		],
		lists: ["GEMINI_API_KEYS", "GOOGLE_API_KEYS"],
		numberedBases: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
	},
	deepseek: {
		singles: ["DEEPSEEK_API_KEY"],
		lists: ["DEEPSEEK_API_KEYS"],
		numberedBases: ["DEEPSEEK_API_KEY"],
	},
	anthropic: {
		singles: ["ANTHROPIC_API_KEY"],
		lists: ["ANTHROPIC_API_KEYS"],
		numberedBases: ["ANTHROPIC_API_KEY"],
	},
	huggingface_asr: {
		singles: ["HUGGINGFACE_API_TOKEN", "HF_TOKEN"],
		lists: ["HUGGINGFACE_API_TOKENS", "HF_TOKENS"],
		numberedBases: ["HUGGINGFACE_API_TOKEN", "HF_TOKEN"],
	},
	mobile_native_speech: { singles: [], lists: [], numberedBases: [] },
	local_whisper: { singles: [], lists: [], numberedBases: [] },
	vosk_local: { singles: [], lists: [], numberedBases: [] },
};

function getSpecForProvider(providerId: KeyPoolProviderId): ProviderKeySpec {
	if (providerKeySpecs[providerId]) {
		return providerKeySpecs[providerId];
	}
	const upper = String(providerId).toUpperCase();
	return {
		singles: [`${upper}_API_KEY`],
		lists: [`${upper}_API_KEYS`],
		numberedBases: [`${upper}_API_KEY`],
	};
}

function pruneKeyHealth(now = Date.now()): void {
	const ttlMs = keyHealthTtlMs();
	for (const [key, health] of keyHealthByFingerprint.entries()) {
		const lastUsedAt = health.lastUsedAt ?? 0;
		if (
			health.cooldownUntil <= now &&
			lastUsedAt > 0 &&
			now - lastUsedAt > ttlMs
		) {
			keyHealthByFingerprint.delete(key);
		}
	}
}

export function ensureKeyHealthLoaded(): Promise<void> {
	if (keyHealthLoadedFromDisk) return Promise.resolve();
	if (keyHealthLoadPromise) return keyHealthLoadPromise;
	const filePath = keyHealthFilePath();
	if (!filePath) {
		keyHealthLoadedFromDisk = true;
		return Promise.resolve();
	}
	const loadTask = (async () => {
		try {
			const fileStat = await stat(filePath);
			if (fileStat.size > MAX_KEY_HEALTH_FILE_BYTES) {
				logger.warn(
					{ filePath, sizeBytes: fileStat.size, maxBytes: MAX_KEY_HEALTH_FILE_BYTES },
					"Persisted speech key health cache exceeds 1 MB limit; skipping disk load without clearing in-memory cooldowns",
				);
				return;
			}
			const raw = await readFile(filePath, "utf8");
			const parsedJson: unknown = JSON.parse(raw);
			const validated = persistedKeyHealthFileSchema.safeParse(parsedJson);
			if (!validated.success) {
				logger.warn(
					{ filePath, issues: validated.error.issues.slice(0, 5) },
					"Persisted speech key health cache failed schema validation; preserving in-memory cooldowns",
				);
				return;
			}
			for (const [key, value] of Object.entries(validated.data.health)) {
				if (!isPersistedHealthKey(key)) continue;
				const normalized = normalizePersistedHealth(value);
				if (!normalized) continue;
				if (!keyHealthByFingerprint.has(key)) {
					keyHealthByFingerprint.set(key, normalized);
				}
			}
			pruneKeyHealth();
		} catch (err) {
			const errCode = isPlainRecord(err) && typeof err.code === "string" ? err.code : null;
			if (errCode !== "ENOENT") {
				logger.warn(
					{ err: safeLogError(err), filePath },
					"Failed to load persisted speech key health cache; preserving in-memory cooldowns",
				);
			}
		} finally {
			keyHealthLoadedFromDisk = true;
			keyHealthLoadPromise = null;
		}
	})();
	keyHealthLoadPromise = loadTask;
	return loadTask;
}

function triggerKeyHealthLoad(): void {
	if (!keyHealthLoadedFromDisk && !keyHealthLoadPromise) {
		void ensureKeyHealthLoaded();
	}
}

async function flushKeyHealthToDiskAsync(): Promise<void> {
	if (!keyHealthPersistDirty) return;
	keyHealthPersistDirty = false;
	const filePath = keyHealthFilePath();
	if (!filePath) return;
	const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
	try {
		pruneKeyHealth();
		const payload: PersistedKeyHealthFile = {
			version: 1,
			savedAt: new Date().toISOString(),
			health: Object.fromEntries(
				[...keyHealthByFingerprint.entries()].sort(([left], [right]) =>
					left.localeCompare(right),
				),
			),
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
					"Failed to remove temporary speech key health file",
				);
			}
		}
		// Key cooldown persistence is a safety cache; request handling must keep working if disk is read-only.
		logger.debug(
			{ err: safeLogError(err), filePath },
			"Failed to persist speech key health cache (non-fatal)",
		);
	}
}

function saveKeyHealthToDisk(): void {
	triggerKeyHealthLoad();
	const filePath = keyHealthFilePath();
	if (!filePath) return;
	keyHealthPersistDirty = true;
	if (keyHealthPersistTimer) return;
	keyHealthPersistTimer = setTimeout(() => {
		keyHealthPersistTimer = null;
		keyHealthPersistChain = keyHealthPersistChain.then(
			() => flushKeyHealthToDiskAsync(),
			() => flushKeyHealthToDiskAsync(),
		);
	}, KEY_HEALTH_PERSIST_DEBOUNCE_MS);
	if (typeof keyHealthPersistTimer.unref === "function") {
		keyHealthPersistTimer.unref();
	}
}

const GOOGLE_FAMILY_PROVIDERS = new Set([
	"google_speech",
	"gemini_transcribe_live",
	"gemini",
]);

function canonicalHealthNamespace(providerId: KeyPoolProviderId): string {
	const normalized = String(providerId).trim().toLowerCase();
	return GOOGLE_FAMILY_PROVIDERS.has(normalized) ? "google_family" : normalized;
}

function healthKey(
	providerId: KeyPoolProviderId,
	candidate: Pick<SpeechProviderKeyCandidate, "fingerprint">,
): string {
	return `${canonicalHealthNamespace(providerId)}:${candidate.fingerprint}`;
}

function scopedRateLimitKey(
	providerId: KeyPoolProviderId,
	candidate: Pick<SpeechProviderKeyCandidate, "fingerprint">,
	options?: KeyHealthScopeOptions,
): string {
	return `${normalizeScopeToken(options?.orgScope)}:${canonicalHealthNamespace(providerId)}:${candidate.fingerprint}:${normalizeModelScopeToken(options?.model)}`;
}

function hasActiveScopedRateLimit(
	providerId: KeyPoolProviderId,
	candidate: Pick<SpeechProviderKeyCandidate, "fingerprint">,
	now: number,
	options?: KeyHealthScopeOptions,
): KeyHealth | null {
	if (!options?.model?.trim() && !options?.orgScope?.trim()) return null;
	const org = normalizeScopeToken(options?.orgScope);
	const model = normalizeModelScopeToken(options?.model);
	const keysToCheck: string[] = [];
	if (model !== "*") {
		keysToCheck.push(
			`${org}:${canonicalHealthNamespace(providerId)}:${candidate.fingerprint}:${model}`,
		);
		if (org !== SHARED_POOL_SCOPE) {
			keysToCheck.push(
				`${SHARED_POOL_SCOPE}:${canonicalHealthNamespace(providerId)}:${candidate.fingerprint}:${model}`,
			);
		}
	}
	keysToCheck.push(
		`${org}:${canonicalHealthNamespace(providerId)}:${candidate.fingerprint}:*`,
	);
	let latest: KeyHealth | null = null;
	for (const k of keysToCheck) {
		const entry = modelRateLimitByKey.get(k);
		if (entry && entry.cooldownUntil > now) {
			if (!latest || entry.cooldownUntil > latest.cooldownUntil) {
				latest = entry;
			}
		}
	}
	return latest;
}

function healthFor(
	providerId: KeyPoolProviderId,
	candidate: Pick<SpeechProviderKeyCandidate, "fingerprint">,
): KeyHealth {
	triggerKeyHealthLoad();
	return (
		keyHealthByFingerprint.get(healthKey(providerId, candidate)) ?? {
			cooldownUntil: 0,
			failures: 0,
			consecutiveFailures: 0,
			successes: 0,
			lastUsedAt: null,
			lastStatusCode: null,
			lastError: null,
		}
	);
}

function effectiveCooldownUntil(
	providerId: KeyPoolProviderId,
	candidate: Pick<SpeechProviderKeyCandidate, "fingerprint">,
	now: number,
	options?: KeyHealthScopeOptions,
): number {
	const base = healthFor(providerId, candidate).cooldownUntil;
	const scoped = hasActiveScopedRateLimit(providerId, candidate, now, options);
	return scoped ? Math.max(base, scoped.cooldownUntil) : base;
}

function isLikelyTransientProviderError(error: unknown): boolean {
	const message = sanitizeProviderErrorMessage(
		error instanceof Error ? error.message : String(error ?? ""),
	).toLowerCase();
	return /fetch failed|network|econnreset|econnrefused|etimedout|timeout|socket|terminated|temporar|dns|enotfound/.test(
		message,
	);
}

export function getProviderKeyCandidates(
	providerId: KeyPoolProviderId,
): SpeechProviderKeyCandidate[] {
	const spec = getSpecForProvider(providerId);
	const values: Array<{ value: string; source: string }> = [];

	for (const envName of spec.lists) {
		splitKeyList(process.env[envName]).forEach((value, index) => {
			values.push({ value, source: `${envName}[${index + 1}]` });
		});
	}

	for (const baseName of spec.numberedBases) {
		for (let index = 1; index <= maxNumberedKeys(); index += 1) {
			const value = process.env[`${baseName}_${index}`]?.trim();
			if (value) values.push({ value, source: `${baseName}_${index}` });
		}
	}

	for (const envName of spec.singles) {
		const value = process.env[envName]?.trim();
		if (value) values.push({ value, source: envName });
	}

	const seen = new Set<string>();
	return values
		.filter((candidate) => {
			if (seen.has(candidate.value)) return false;
			seen.add(candidate.value);
			return true;
		})
		.map((candidate, index) => ({
			...candidate,
			fingerprint: fingerprintSecret(candidate.value),
			ordinal: index + 1,
		}));
}

export function getProviderAcceptedKeyEnvVars(
	providerId: KeyPoolProviderId,
): string[] {
	const spec = getSpecForProvider(providerId);
	return [
		...spec.lists,
		...spec.numberedBases.map((baseName) => `${baseName}_1..N`),
		...spec.singles,
	].filter((envName, index, envNames) => envNames.indexOf(envName) === index);
}

export function providerKeyCount(providerId: KeyPoolProviderId): number {
	return getProviderKeyCandidates(providerId).length;
}

const LLM_PROVIDER_SET = new Set([
	"gemini",
	"groq",
	"openai",
	"anthropic",
	"deepseek",
]);

export function keyRetryLimit(providerId: KeyPoolProviderId): number {
	const configuredKeyCount = providerKeyCount(providerId);
	if (!configuredKeyCount) return 0;
	const isLlm = LLM_PROVIDER_SET.has(String(providerId).toLowerCase());
	const defaultLimit = isLlm
		? configuredKeyCount
		: Math.min(3, configuredKeyCount);
	const requested = numberFromEnv(
		isLlm ? "DENTAL_LLM_KEY_RETRY_LIMIT" : "DENTAL_SPEECH_KEY_RETRY_LIMIT",
		defaultLimit,
	);
	return Math.max(1, Math.min(requested, configuredKeyCount));
}

export function getAvailableProviderKeys(
	providerId: KeyPoolProviderId,
	options?: KeyHealthScopeOptions,
): {
	available: SpeechProviderKeyCandidate[];
	coolingDown: SpeechProviderKeyCandidate[];
	nearestCooldownWaitSeconds: number;
} {
	const candidates = getProviderKeyCandidates(providerId);
	const now = Date.now();
	const available: SpeechProviderKeyCandidate[] = [];
	const coolingDown: SpeechProviderKeyCandidate[] = [];

	for (const candidate of candidates) {
		const until = effectiveCooldownUntil(providerId, candidate, now, options);
		if (until <= now) {
			available.push(candidate);
		} else {
			coolingDown.push(candidate);
		}
	}

	let nearestCooldownWaitSeconds = 0;
	if (coolingDown.length > 0) {
		const minCooldown = Math.min(
			...coolingDown.map((c) => effectiveCooldownUntil(providerId, c, now, options)),
		);
		nearestCooldownWaitSeconds = Math.max(
			0,
			Math.ceil((minCooldown - now) / 1000),
		);
	}

	return { available, coolingDown, nearestCooldownWaitSeconds };
}

export function getProviderKeyPoolSummary(
	providerId: KeyPoolProviderId,
	options?: KeyHealthScopeOptions,
): SpeechProviderKeyPoolSummary {
	const candidates = getProviderKeyCandidates(providerId);
	const now = Date.now();
	const coolingDownKeyCount = candidates.filter(
		(candidate) => effectiveCooldownUntil(providerId, candidate, now, options) > now,
	).length;

	return {
		configuredKeyCount: candidates.length,
		availableKeyCount: Math.max(0, candidates.length - coolingDownKeyCount),
		coolingDownKeyCount,
		rotationEnabled: candidates.length > 1,
		maxAttemptsPerProvider: keyRetryLimit(providerId),
		timeoutMs: speechProviderTimeoutMs(),
		rateLimitCooldownMs: rateLimitCooldownMs(),
		errorCooldownMs: errorCooldownMs(),
		authCooldownMs: authCooldownMs(),
	};
}

export function getProviderKeyHealthSnapshots(
	providerId: KeyPoolProviderId,
	options?: KeyHealthScopeOptions,
): SpeechProviderKeyHealthSnapshot[] {
	const now = Date.now();
	return getProviderKeyCandidates(providerId).map((candidate) => {
		const health = healthFor(providerId, candidate);
		const cooldownUntil = effectiveCooldownUntil(providerId, candidate, now, options);
		const coolingDown = cooldownUntil > now;
		return {
			fingerprint: candidate.fingerprint,
			source: candidate.source,
			ordinal: candidate.ordinal,
			available: !coolingDown,
			coolingDownUntil: coolingDown
				? new Date(cooldownUntil).toISOString()
				: null,
			failures: health.failures,
			consecutiveFailures: health.consecutiveFailures,
			successes: health.successes,
			lastUsedAt: health.lastUsedAt
				? new Date(health.lastUsedAt).toISOString()
				: null,
			lastStatusCode: health.lastStatusCode,
			lastError: health.lastError,
		};
	});
}

const roundRobinIndexByProvider = new BoundedTtlMap<string, number>({
	maxEntries: ROUND_ROBIN_PROVIDER_MAX_ENTRIES,
	touchOnGet: true,
});

export function selectProviderKey(
	providerId: KeyPoolProviderId,
	triedFingerprints: Set<string> = new Set<string>(),
	mode: KeySelectionMode = "round_robin",
	options?: KeyHealthScopeOptions,
): SpeechProviderKeyCandidate | null {
	const allCandidates = getProviderKeyCandidates(providerId);
	if (!allCandidates.length) return null;

	const now = Date.now();
	const availableCandidates = allCandidates.filter((candidate) => {
		return (
			effectiveCooldownUntil(providerId, candidate, now, options) <= now &&
			!triedFingerprints.has(candidate.fingerprint)
		);
	});
	if (!availableCandidates.length) return null;

	if (mode === "random") {
		return availableCandidates[randomInt(availableCandidates.length)] ?? null;
	}

	const currentIdx = roundRobinIndexByProvider.get(providerId) ?? 0;
	for (let step = 0; step < allCandidates.length; step++) {
		const idx = (currentIdx + step) % allCandidates.length;
		const candidate = allCandidates[idx];
		if (
			candidate &&
			effectiveCooldownUntil(providerId, candidate, now, options) <= now &&
			!triedFingerprints.has(candidate.fingerprint)
		) {
			roundRobinIndexByProvider.set(
				providerId,
				(idx + 1) % allCandidates.length,
			);
			return candidate;
		}
	}

	return availableCandidates[0] ?? null;
}

export function recordProviderKeySuccess(
	providerId: KeyPoolProviderId,
	candidate: SpeechProviderKeyCandidate,
	options?: KeyHealthScopeOptions,
): void {
	const hasScope = Boolean(options?.model?.trim() || options?.orgScope?.trim());
	if (hasScope) {
		modelRateLimitByKey.delete(scopedRateLimitKey(providerId, candidate, options));
		const key = healthKey(providerId, candidate);
		const existingGlobal = keyHealthByFingerprint.get(key);
		if (existingGlobal) {
			const now = Date.now();
			const isGlobalCooling = existingGlobal.cooldownUntil > now;
			keyHealthByFingerprint.set(key, {
				cooldownUntil: isGlobalCooling ? existingGlobal.cooldownUntil : 0,
				failures: isGlobalCooling ? existingGlobal.failures : 0,
				consecutiveFailures: isGlobalCooling ? existingGlobal.consecutiveFailures : 0,
				successes: existingGlobal.successes + 1,
				lastUsedAt: now,
				lastStatusCode: isGlobalCooling ? existingGlobal.lastStatusCode : null,
				lastError: isGlobalCooling ? existingGlobal.lastError : null,
			});
			saveKeyHealthToDisk();
		}
		return;
	}
	const previous = healthFor(providerId, candidate);
	keyHealthByFingerprint.set(healthKey(providerId, candidate), {
		cooldownUntil: 0,
		failures: 0,
		consecutiveFailures: 0,
		successes: previous.successes + 1,
		lastUsedAt: Date.now(),
		lastStatusCode: null,
		lastError: null,
	});
	saveKeyHealthToDisk();
}

function extractErrorStatusCode(error: unknown): number | null {
	if (error instanceof SpeechProviderRequestError) {
		return error.statusCode;
	}
	if (isPlainRecord(error)) {
		if (typeof error.statusCode === "number") return error.statusCode;
		if (typeof error.status === "number") return error.status;
	}
	return null;
}

export function recordProviderKeyFailure(
	providerId: KeyPoolProviderId,
	candidate: SpeechProviderKeyCandidate,
	error: unknown,
	options?: KeyHealthScopeOptions,
): void {
	const hasScopedBucket = Boolean(options?.model?.trim() || options?.orgScope?.trim());
	const previous = healthFor(providerId, candidate);
	const requestError =
		error instanceof SpeechProviderRequestError ? error : null;
	const statusCode = extractErrorStatusCode(error);
	const errorMessage = sanitizeProviderErrorMessage(
		error instanceof Error ? error.message : String(error ?? ""),
	);
	const errLower = errorMessage.toLowerCase();

	const isRateLimit =
		requestError?.rateLimited === true ||
		statusCode === 429 ||
		/\b429\b|rate[ _-]?limit|quota|resource[_ ]exhausted/i.test(errLower);

	const hasExplicitRevokedCode =
		/\bapi_key_invalid\b|\bconsumer_invalid\b|api key has been revoked|key has been revoked|\bkey_revoked\b/i.test(errLower);
	const hasGenericInvalidKeyPhrase = /\binvalid api key\b/i.test(errLower);
	const isExplicitKeyAuthStatus =
		statusCode === 400 || statusCode === 401 || statusCode === 403;
	const looksLikeProxyError =
		/\b(proxy|gateway|upstream|tunnel|cloudflare|cloudfront|nginx)\b/i.test(errLower);

	const isAuthFailure =
		statusCode === 401 ||
		statusCode === 403 ||
		(statusCode === 400 && (hasExplicitRevokedCode || hasGenericInvalidKeyPhrase)) ||
		(statusCode === null &&
			/\b(401|403)\b|unauthorized|forbidden|permission|key invalid|policy violation/i.test(errLower));

	const isServerError =
		requestError?.retryable === true ||
		requestError?.timedOut === true ||
		(statusCode !== null && (statusCode >= 500 || statusCode === 408)) ||
		/\b(500|502|503|504|408)\b|unavailable|overloaded|deadline|timeout/i.test(errLower);

	// Isolate per-model / per-tenant 429 rate-limit cooldowns from shared key health
	// (mirrors geminiTtsAdapter.ts cooldown scoping so 1 model/clinic never poisons google_family).
	if (isRateLimit && hasScopedBucket) {
		const bucketKey = scopedRateLimitKey(providerId, candidate, options);
		const prevScoped = modelRateLimitByKey.get(bucketKey);
		const scopedConsecutive = (prevScoped?.consecutiveFailures || 0) + 1;
		const scopedCooldownMs =
			rateLimitCooldownMs() * Math.min(2 ** Math.max(0, scopedConsecutive - 1), 16);
		modelRateLimitByKey.set(
			bucketKey,
			{
				cooldownUntil: Date.now() + scopedCooldownMs,
				failures: (prevScoped?.failures ?? 0) + 1,
				consecutiveFailures: scopedConsecutive,
				successes: prevScoped?.successes ?? 0,
				lastUsedAt: Date.now(),
				lastStatusCode: statusCode ?? 429,
				lastError: errorMessage,
			},
			Math.max(scopedCooldownMs, 15 * 60_000),
		);
		logger.warn(
			{
				providerId: String(providerId),
				keyFingerprint: candidate.fingerprint || "unknown",
				model: normalizeModelScopeToken(options?.model),
				orgScope: normalizeScopeToken(options?.orgScope),
				consecutiveFailures: scopedConsecutive,
				cooldownSeconds: Math.round(scopedCooldownMs / 1000),
			},
			"Key rate limited (429/quota) in isolated model/tenant bucket",
		);
		return;
	}

	let baseCooldownMs = 0;
	const consecutiveFailures = (previous.consecutiveFailures || 0) + 1;

	if (isRateLimit) {
		baseCooldownMs = rateLimitCooldownMs();
	} else if (isAuthFailure) {
		// Bounded recheck cooldown for explicit provider revocation codes (1h base, capped at 16h backoff);
		// never permanently locks a shared key for 365 days from a single 400/proxy error.
		const isExplicitProviderRevoked =
			isExplicitKeyAuthStatus && hasExplicitRevokedCode && !looksLikeProxyError;
		baseCooldownMs = isExplicitProviderRevoked
			? Math.max(authCooldownMs(), REVOKED_KEY_RECHECK_COOLDOWN_MS)
			: authCooldownMs();
	} else if (isServerError || isLikelyTransientProviderError(error)) {
		baseCooldownMs = errorCooldownMs();
	}

	// Exponential backoff: baseCooldownMs * 2^(consecutiveFailures - 1), capped at 16x
	const backoffMultiplier = Math.min(
		2 ** Math.max(0, consecutiveFailures - 1),
		16,
	);
	const cooldownMs = baseCooldownMs * backoffMultiplier;

	const keyFingerprint = candidate.fingerprint || "unknown";
	if (isRateLimit) {
		logger.warn(
			{ providerId: String(providerId), keyFingerprint, consecutiveFailures, cooldownSeconds: Math.round(cooldownMs / 1000) },
			"Key rate limited (429/quota)",
		);
	} else if (isAuthFailure) {
		logger.warn(
			{ providerId: String(providerId), keyFingerprint, statusCode: statusCode ?? 403, consecutiveFailures, cooldownSeconds: Math.round(cooldownMs / 1000), errorMessage },
			"Key auth failed",
		);
	} else {
		logger.warn(
			{ providerId: String(providerId), keyFingerprint, consecutiveFailures, cooldownSeconds: Math.round(cooldownMs / 1000), errorMessage },
			"Key failed",
		);
	}

	keyHealthByFingerprint.set(healthKey(providerId, candidate), {
		cooldownUntil:
			cooldownMs > 0 ? Date.now() + cooldownMs : previous.cooldownUntil,
		failures: previous.failures + 1,
		consecutiveFailures,
		successes: previous.successes,
		lastUsedAt: Date.now(),
		lastStatusCode: statusCode,
		lastError: sanitizeProviderErrorMessage(
			error instanceof Error ? error.message : "unknown provider error",
		),
	});
	saveKeyHealthToDisk();
}

export function resetProviderKeyCooldowns(
	providerId?: KeyPoolProviderId,
	options?: KeyHealthScopeOptions,
): void {
	const orgScope = options?.orgScope?.trim();
	const modelScope = options?.model?.trim();
	if (orgScope || modelScope) {
		const targetOrg = orgScope ? normalizeScopeToken(orgScope) : null;
		const targetNs = providerId ? canonicalHealthNamespace(providerId) : null;
		const targetModel = modelScope ? normalizeModelScopeToken(modelScope) : null;
		for (const key of Array.from(modelRateLimitByKey.keys())) {
			const parts = key.split(":");
			const entryOrg = parts[0];
			const entryNs = parts[1];
			const entryModel = parts.slice(3).join(":");
			if (targetOrg && entryOrg !== targetOrg) continue;
			if (targetNs && entryNs !== targetNs) continue;
			if (targetModel && entryModel !== targetModel) continue;
			modelRateLimitByKey.delete(key);
		}
		if (!targetOrg && !providerId) {
			roundRobinIndexByProvider.clear();
		}
		return;
	}
	if (providerId) {
		const ns = canonicalHealthNamespace(providerId);
		const prefix = `${ns}:`;
		for (const key of Array.from(keyHealthByFingerprint.keys())) {
			if (key.startsWith(prefix)) {
				keyHealthByFingerprint.delete(key);
			}
		}
		const scopedNeedle = `:${ns}:`;
		for (const key of Array.from(modelRateLimitByKey.keys())) {
			if (key.includes(scopedNeedle)) {
				modelRateLimitByKey.delete(key);
			}
		}
		roundRobinIndexByProvider.delete(providerId);
		if (GOOGLE_FAMILY_PROVIDERS.has(String(providerId).trim().toLowerCase())) {
			for (const familyId of GOOGLE_FAMILY_PROVIDERS) {
				roundRobinIndexByProvider.delete(familyId);
			}
		}
	} else {
		keyHealthByFingerprint.clear();
		modelRateLimitByKey.clear();
		roundRobinIndexByProvider.clear();
	}
	saveKeyHealthToDisk();
}

export function shouldTryNextProviderKey(error: unknown): boolean {
	if (!(error instanceof SpeechProviderRequestError))
		return isLikelyTransientProviderError(error);
	if (error.rateLimited || error.timedOut || error.retryable) return true;
	return error.statusCode === 401 || error.statusCode === 403;
}

export function providerHttpError(
	statusCode: number,
	statusText: string,
	message?: string,
): SpeechProviderRequestError {
	const rateLimited = statusCode === 429;
	const retryable =
		rateLimited ||
		statusCode === 408 ||
		statusCode >= 500 ||
		statusCode === 401 ||
		statusCode === 403;
	const detail = sanitizeProviderErrorMessage(
		message || `${statusCode} ${statusText}`,
	);
	return new SpeechProviderRequestError(detail, {
		statusCode,
		retryable,
		rateLimited,
	});
}
