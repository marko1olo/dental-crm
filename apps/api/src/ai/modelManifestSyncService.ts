/**
 * @file apps/api/src/ai/modelManifestSyncService.ts
 * @description Live dynamic online sync for ModelManifestV2:
 * - Syncs on startup, network reconnect (`online`), 6h TTL expiry, and manual API trigger
 * - Verifies Ed25519 signature, anti-rollback manifestSeq, and MINE-24 clock-skew offset
 * - Caches sanitized manifest atomically on disk (0 API keys persisted or exposed)
 * - Computes honest per-model availability & offline/404/429/401/rf_only reporting
 */

import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import type {
	ModelAvailabilitySummary,
	ModelManifestSyncRequest,
	ModelManifestSyncResult,
	ModelManifestSyncSource,
} from "@dental/shared";
import { combineAbortSignals } from "../lib/outboundCircuitBreaker.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import { namedDevelopmentModeActive } from "../security/bypass.js";
import { resolveClinicAiPrivacyPolicy, type AiPrivacyMode } from "./privacy/aiPrivacyFirewall.js";
import { validateSsrfSafeAiBaseUrl } from "./router/modelAdapters.js";
import {
	applyModelManifestV2,
	buildModelAvailabilitySummary,
	getActiveModelManifestV2,
	modelManifestV2Schema,
	resetModelManifestV2Cache,
	SEED_MODEL_MANIFEST_V2,
	type ModelManifestV2,
} from "./modelManifestV2.js";

const logger = createApiLogger("aiModelManifestSync");

export const MODEL_MANIFEST_TTL_MS = 6 * 60 * 60_000;
const MAX_MANIFEST_BYTES = 1_048_576; // 1 MiB strict cap
const DEFAULT_REMOTE_MANIFEST_URL =
	"https://relay.dentecrm.ru/ai-gateway/v1/manifest.v2.json";

async function readResponseJsonWithByteLimit(
	response: Response,
	maxBytes: number,
): Promise<unknown> {
	const contentLength = response.headers.get("content-length");
	if (contentLength) {
		const declaredBytes = Number.parseInt(contentLength, 10);
		if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
			throw new Error("MANIFEST_TOO_LARGE");
		}
	}
	if (!response.body) {
		const rawText = await response.text();
		if (Buffer.byteLength(rawText, "utf8") > maxBytes) {
			throw new Error("MANIFEST_TOO_LARGE");
		}
		return JSON.parse(rawText);
	}
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let totalBytes = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (value) {
				totalBytes += value.byteLength;
				if (totalBytes > maxBytes) {
					try {
						await reader.cancel();
					} catch (cancelErr: unknown) {
						logger.warn(
							{ err: safeLogError(cancelErr) },
							"[modelManifestSync] Failed to cancel oversized response stream",
						);
					}
					throw new Error("MANIFEST_TOO_LARGE");
				}
				chunks.push(value);
			}
		}
	} finally {
		reader.releaseLock();
	}
	const rawText = Buffer.concat(chunks).toString("utf8");
	return JSON.parse(rawText);
}

export interface SyncModelManifestOptions {
	readonly autoStart?: boolean | undefined;
	readonly force?: boolean | undefined;
	readonly trigger?: ModelManifestSyncRequest["trigger"] | undefined;
	readonly manifestEndpointUrl?: string | undefined;
	readonly publicKeyPem?: string | undefined;
	readonly requireSignature?: boolean | undefined;
	readonly allowLocalHttp?: boolean | undefined;
	readonly cacheFilePath?: string | undefined;
	readonly timeoutMs?: number | undefined;
	readonly fetchFn?: typeof fetch | undefined;
	readonly privacyMode?: AiPrivacyMode | undefined;
	readonly sttLocalReadyModels?: readonly string[] | undefined;
}

interface SyncRuntimeState {
	syncSource: ModelManifestSyncSource;
	onlineState: "online" | "offline" | "degraded";
	lastSyncedAt: string | null;
	lastAttemptAt: string | null;
	clockOffsetMs: number;
	signatureVerified: boolean;
	warnings: string[];
	inFlightSync: Promise<ModelManifestSyncResult> | null;
	autoSyncTimer: NodeJS.Timeout | null;
}

const syncState: SyncRuntimeState = {
	syncSource: "seed_fallback",
	onlineState: "online",
	lastSyncedAt: null,
	lastAttemptAt: null,
	clockOffsetMs: 0,
	signatureVerified: false,
	warnings: [],
	inFlightSync: null,
	autoSyncTimer: null,
};

function isManifestSignatureRequiredByEnv(
	explicitRequire?: boolean | undefined,
): boolean {
	if (explicitRequire === true) return true;
	if (process.env.DENTE_REQUIRE_SIGNED_MANIFEST === "true") return true;
	if (process.env.DENTE_APP_ENV?.trim().toLowerCase() === "production") return true;
	if (!namedDevelopmentModeActive() && explicitRequire !== false) {
		return true;
	}
	return false;
}

export function resolveDefaultManifestCachePath(): string {
	const dataDir = process.env.DENTE_DATA_DIR?.trim();
	if (dataDir) {
		return path.join(dataDir, "model-manifest-v2.cache.json");
	}
	const localAppData = process.env.LOCALAPPDATA?.trim();
	const baseDir =
		process.platform === "win32" && localAppData
			? path.join(localAppData, "DENTE", "cache")
			: path.join(os.homedir(), ".dente-crm", "cache");
	return path.join(baseDir, "model-manifest-v2.cache.json");
}

function stripAnySecretsFromRawManifest(raw: unknown): Record<string, unknown> | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return null;
	}
	const out: Record<string, unknown> = {};
	const forbiddenKeys = new Set([
		"apiKey",
		"api_key",
		"secret",
		"token",
		"authorization",
		"password",
		"privateKey",
		"sealedKeys",
	]);
	for (const [k, v] of Object.entries(raw)) {
		if (!forbiddenKeys.has(k)) {
			out[k] = v;
		}
	}
	return out;
}

function hasAnyEnvSealedKeysConfigured(): boolean {
	const envKeys = [
		process.env.GEMINI_API_KEY,
		process.env.GOOGLE_API_KEY,
		process.env.GROQ_API_KEY,
		process.env.OPENAI_API_KEY,
		process.env.AGENTROUTER_API_KEY,
		process.env.OPENROUTER_API_KEY,
		process.env.YANDEX_API_KEY,
		process.env.GIGACHAT_API_KEY,
	];
	return envKeys.some((v) => typeof v === "string" && v.trim().length > 0);
}

async function resolveClinicKeyStatus(organizationId?: string | null): Promise<{
	readonly sealedKeysConfigured: boolean;
	readonly byokKeysConfigured: boolean;
}> {
	let sealed = hasAnyEnvSealedKeysConfigured();
	let byok = false;

	if (organizationId) {
		try {
			const { listClinicSecretMetadata } = await import(
				"../services/settings/clinicSecretVaultService.js"
			);
			const meta = await listClinicSecretMetadata(organizationId);
			for (const entry of meta) {
				const kind = entry.secretKey.toLowerCase();
				if (
					entry.providerGroup === "ai" ||
					kind.includes("gemini") ||
					kind.includes("groq") ||
					kind.includes("openai") ||
					kind.includes("agentrouter") ||
					kind.includes("openrouter") ||
					kind.includes("yandex") ||
					kind.includes("gigachat") ||
					kind.includes("ai_")
				) {
					if (kind.includes("byok")) {
						byok = true;
					} else {
						sealed = true;
					}
				}
			}
		} catch (err: unknown) {
			logger.debug(
				{ err: safeLogError(err), organizationId },
				"[modelManifestSync] Secret metadata probe skipped (db unavailable or unconfigured)",
			);
		}
	}

	return { sealedKeysConfigured: sealed, byokKeysConfigured: byok };
}

function isLocalLoopbackHttpUrl(urlStr: string): boolean {
	if (!URL.canParse(urlStr)) return false;
	const parsed = new URL(urlStr);
	return (
		(parsed.protocol === "http:" || parsed.protocol === "https:") &&
		(parsed.hostname === "127.0.0.1" ||
			parsed.hostname === "localhost" ||
			parsed.hostname === "::1" ||
			parsed.hostname === "[::1]")
	);
}

async function validateManifestEndpointUrl(
	urlStr: string,
	allowLocalHttp: boolean,
): Promise<{ readonly valid: boolean; readonly error?: string | undefined }> {
	if (!URL.canParse(urlStr)) {
		return { valid: false, error: "Invalid manifest endpoint URL" };
	}
	const parsed = new URL(urlStr);

	if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
		return { valid: false, error: "Unsupported manifest endpoint protocol" };
	}

	if (parsed.protocol === "http:") {
		const loopback = isLocalLoopbackHttpUrl(urlStr);
		if (!loopback || (!allowLocalHttp && process.env.DENTE_MODEL_MANIFEST_ALLOW_LOCAL_HTTP !== "true")) {
			return {
				valid: false,
				error: "HTTP manifest endpoint requires explicit loopback test allowance; HTTPS is required in production",
			};
		}
		return { valid: true };
	}

	const ssrfCheck = await validateSsrfSafeAiBaseUrl(urlStr);
	if (!ssrfCheck.valid) {
		return {
			valid: false,
			error: ssrfCheck.error || "Manifest endpoint blocked by egress security policy",
		};
	}
	return { valid: true };
}

async function writeAtomicManifestDiskCache(
	cacheFilePath: string,
	manifest: ModelManifestV2,
): Promise<void> {
	const dir = path.dirname(cacheFilePath);
	await fs.mkdir(dir, { recursive: true, mode: 0o700 });
	try {
		const existingStat = await fs.lstat(cacheFilePath);
		if (existingStat.isSymbolicLink() || !existingStat.isFile()) {
			throw new Error("MANIFEST_CACHE_SYMLINK_REFUSED");
		}
	} catch (statErr: unknown) {
		const code =
			statErr && typeof statErr === "object" && "code" in statErr
				? String(statErr.code)
				: "";
		if (code !== "ENOENT") {
			throw statErr;
		}
	}
	const sanitized = stripAnySecretsFromRawManifest(manifest) ?? manifest;
	const serialized = JSON.stringify(sanitized, null, 2);
	if (Buffer.byteLength(serialized, "utf8") > MAX_MANIFEST_BYTES) {
		throw new Error("MANIFEST_TOO_LARGE");
	}
	const tmpPath = `${cacheFilePath}.${process.pid}.${Date.now()}.tmp`;
	try {
		await fs.writeFile(tmpPath, serialized, { encoding: "utf8", mode: 0o600 });
		await fs.rename(tmpPath, cacheFilePath);
	} catch (writeErr: unknown) {
		try {
			await fs.unlink(tmpPath);
		} catch (unlinkErr: unknown) {
			const code =
				unlinkErr && typeof unlinkErr === "object" && "code" in unlinkErr
					? String(unlinkErr.code)
					: "";
			if (code !== "ENOENT") {
				logger.warn(
					{ err: safeLogError(unlinkErr), tmpPath },
					"[modelManifestSync] Failed to clean up temp manifest cache file",
				);
			}
		}
		throw writeErr;
	}
}

export async function loadManifestFromDiskCache(
	options?: {
		readonly cacheFilePath?: string | undefined;
		readonly publicKeyPem?: string | undefined;
		readonly requireSignature?: boolean | undefined;
	},
): Promise<{ readonly loaded: boolean; readonly manifest: ModelManifestV2 | null }> {
	const cachePath = options?.cacheFilePath ?? resolveDefaultManifestCachePath();
	try {
		const stat = await fs.lstat(cachePath);
		if (stat.isSymbolicLink() || !stat.isFile()) {
			logger.warn(
				{ cachePath },
				"[modelManifestSync] Refusing symlink or non-regular manifest cache file",
			);
			return { loaded: false, manifest: null };
		}
		if (stat.size > MAX_MANIFEST_BYTES) {
			logger.warn(
				{ cachePath, sizeBytes: stat.size },
				"[modelManifestSync] Cached manifest exceeds maximum byte limit",
			);
			return { loaded: false, manifest: null };
		}
		const rawText = await fs.readFile(cachePath, "utf8");
		const parsedJson: unknown = JSON.parse(rawText);
		const sanitized = stripAnySecretsFromRawManifest(parsedJson);
		const validated = modelManifestV2Schema.safeParse(sanitized);
		if (!validated.success) {
			return { loaded: false, manifest: null };
		}
		const effectivePublicKey =
			options?.publicKeyPem?.trim() ||
			process.env.DENTE_MODEL_MANIFEST_PUBLIC_KEY?.trim() ||
			undefined;
		const mustRequireSignature = isManifestSignatureRequiredByEnv(options?.requireSignature);
		const applied = applyModelManifestV2(validated.data, {
			publicKeyPem: effectivePublicKey,
			requireSignature: mustRequireSignature,
		});
		syncState.syncSource = "disk_cache";
		syncState.signatureVerified = Boolean(effectivePublicKey);
		return { loaded: true, manifest: applied };
	} catch (err: unknown) {
		const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
		if (code !== "ENOENT") {
			logger.warn(
				{ err: safeLogError(err), cachePath },
				"[modelManifestSync] Failed to load cached manifest from disk; keeping active manifest",
			);
		}
		return { loaded: false, manifest: null };
	}
}

export async function syncModelManifestNow(
	options: SyncModelManifestOptions = {},
): Promise<ModelManifestSyncResult> {
	const trigger = options.trigger ?? "manual";
	if (syncState.inFlightSync && !options.force && !options.fetchFn && !options.manifestEndpointUrl) {
		return syncState.inFlightSync;
	}

	const previousInFlight = syncState.inFlightSync;
	const task = (async (): Promise<ModelManifestSyncResult> => {
		if (previousInFlight) {
			try {
				await previousInFlight;
			} catch (prevErr: unknown) {
				logger.warn(
					{ err: safeLogError(prevErr) },
					"[modelManifestSync] Prior in-flight sync ended with error before queued force sync",
				);
			}
		}
		return executeManifestSync(options, trigger);
	})();
	syncState.inFlightSync = task;
	try {
		return await task;
	} finally {
		if (syncState.inFlightSync === task) {
			syncState.inFlightSync = null;
		}
	}
}

async function executeManifestSync(
	options: SyncModelManifestOptions,
	trigger: ModelManifestSyncRequest["trigger"],
): Promise<ModelManifestSyncResult> {
	const cachePath = options.cacheFilePath ?? resolveDefaultManifestCachePath();
	const previousSeq = getActiveModelManifestV2().manifestSeq;
	const nowMs = Date.now();
	syncState.lastAttemptAt = new Date(nowMs).toISOString();

	if (
		!options.force &&
		syncState.lastSyncedAt &&
		nowMs - Date.parse(syncState.lastSyncedAt) < MODEL_MANIFEST_TTL_MS &&
		!options.manifestEndpointUrl &&
		!options.fetchFn
	) {
		const summary = buildModelAvailabilitySummary({
			privacyMode: options.privacyMode,
			onlineState: syncState.onlineState,
			syncSource: syncState.syncSource,
			lastSyncedAt: syncState.lastSyncedAt,
			clockOffsetMs: syncState.clockOffsetMs,
			signatureVerified: syncState.signatureVerified,
			sealedKeysConfigured: hasAnyEnvSealedKeysConfigured(),
			warnings: syncState.warnings,
			sttLocalReadyModels: options.sttLocalReadyModels,
		});
		return {
			synced: true,
			source: syncState.syncSource,
			trigger,
			manifestSeq: getActiveModelManifestV2().manifestSeq,
			previousSeq,
			signatureVerified: syncState.signatureVerified,
			antiRollbackPassed: true,
			clockOffsetMs: syncState.clockOffsetMs,
			modelsUpdated: 0,
			errorCode: null,
			errorMessage: null,
			summary,
		};
	}

	const endpointUrl =
		options.manifestEndpointUrl?.trim() ||
		process.env.DENTE_MODEL_MANIFEST_URL?.trim() ||
		DEFAULT_REMOTE_MANIFEST_URL;

	const allowLocal = Boolean(
		options.allowLocalHttp || (options.fetchFn && isLocalLoopbackHttpUrl(endpointUrl)),
	);
	const endpointValidation = await validateManifestEndpointUrl(endpointUrl, allowLocal);
	if (!endpointValidation.valid) {
		syncState.warnings = [endpointValidation.error || "Endpoint validation failed"];
		const summary = buildModelAvailabilitySummary({
			privacyMode: options.privacyMode,
			onlineState: syncState.onlineState,
			syncSource: syncState.syncSource,
			lastSyncedAt: syncState.lastSyncedAt,
			clockOffsetMs: syncState.clockOffsetMs,
			signatureVerified: syncState.signatureVerified,
			sealedKeysConfigured: hasAnyEnvSealedKeysConfigured(),
			warnings: syncState.warnings,
			sttLocalReadyModels: options.sttLocalReadyModels,
		});
		return {
			synced: false,
			source: syncState.syncSource,
			trigger,
			manifestSeq: getActiveModelManifestV2().manifestSeq,
			previousSeq,
			signatureVerified: syncState.signatureVerified,
			antiRollbackPassed: true,
			clockOffsetMs: syncState.clockOffsetMs,
			modelsUpdated: 0,
			errorCode: "endpoint_blocked",
			errorMessage: endpointValidation.error ?? "Manifest endpoint blocked",
			summary,
		};
	}

	const fetchImpl = options.fetchFn ?? fetch;
	const timeoutMs = Math.max(1_000, Math.min(20_000, options.timeoutMs ?? 8_000));

	try {
		const { signal, cleanup: cleanupAbort } = combineAbortSignals(timeoutMs);
		let response: Response;
		let rawBody: unknown;
		let bodyReadError: { err: unknown } | null = null;
		try {
			response = await fetchImpl(endpointUrl, {
				method: "GET",
				redirect: "error",
				headers: {
					Accept: "application/json",
					"X-Dente-Manifest-Seq": String(previousSeq),
				},
				signal,
			});

			if (response.ok) {
				try {
					rawBody = await readResponseJsonWithByteLimit(response, MAX_MANIFEST_BYTES);
				} catch (bodyErr: unknown) {
					logger.warn(
						{ err: safeLogError(bodyErr), endpointUrl },
						"[modelManifestSync] Failed to read or parse remote manifest response body",
					);
					bodyReadError = { err: bodyErr };
				}
			}
		} finally {
			cleanupAbort();
		}

		if (!response.ok) {
			syncState.onlineState = response.status >= 500 ? "degraded" : syncState.onlineState;
			const errorCode = `http_${response.status}`;
			const errorMessage = `Manifest endpoint returned HTTP ${response.status}`;
			syncState.warnings = [errorMessage];
			const summary = buildModelAvailabilitySummary({
				privacyMode: options.privacyMode,
				onlineState: syncState.onlineState,
				syncSource: syncState.syncSource,
				lastSyncedAt: syncState.lastSyncedAt,
				clockOffsetMs: syncState.clockOffsetMs,
				signatureVerified: syncState.signatureVerified,
				sealedKeysConfigured: hasAnyEnvSealedKeysConfigured(),
				warnings: syncState.warnings,
				sttLocalReadyModels: options.sttLocalReadyModels,
			});
			return {
				synced: false,
				source: syncState.syncSource,
				trigger,
				manifestSeq: getActiveModelManifestV2().manifestSeq,
				previousSeq,
				signatureVerified: syncState.signatureVerified,
				antiRollbackPassed: true,
				clockOffsetMs: syncState.clockOffsetMs,
				modelsUpdated: 0,
				errorCode,
				errorMessage,
				summary,
			};
		}

		if (bodyReadError !== null) {
			const msg =
				bodyReadError.err instanceof Error
					? bodyReadError.err.message
					: String(bodyReadError.err);
			const isTooLarge = msg.includes("MANIFEST_TOO_LARGE");
			const errorCode = isTooLarge ? "manifest_too_large" : "manifest_schema_invalid";
			const errorMessage = isTooLarge
				? "Remote manifest payload exceeds 1 MiB limit"
				: "Remote manifest payload failed JSON parsing";
			syncState.warnings = [errorMessage];
			const summary = buildModelAvailabilitySummary({
				privacyMode: options.privacyMode,
				onlineState: "degraded",
				syncSource: syncState.syncSource,
				lastSyncedAt: syncState.lastSyncedAt,
				clockOffsetMs: syncState.clockOffsetMs,
				signatureVerified: false,
				sealedKeysConfigured: hasAnyEnvSealedKeysConfigured(),
				warnings: syncState.warnings,
				sttLocalReadyModels: options.sttLocalReadyModels,
			});
			return {
				synced: false,
				source: syncState.syncSource,
				trigger,
				manifestSeq: getActiveModelManifestV2().manifestSeq,
				previousSeq,
				signatureVerified: false,
				antiRollbackPassed: true,
				clockOffsetMs: syncState.clockOffsetMs,
				modelsUpdated: 0,
				errorCode,
				errorMessage,
				summary,
			};
		}
		const sanitizedBody = stripAnySecretsFromRawManifest(rawBody);
		const parsedManifest = modelManifestV2Schema.safeParse(sanitizedBody);
		if (!parsedManifest.success) {
			const errorMessage = "Remote manifest payload failed schema validation";
			syncState.warnings = [errorMessage];
			const summary = buildModelAvailabilitySummary({
				privacyMode: options.privacyMode,
				onlineState: "degraded",
				syncSource: syncState.syncSource,
				lastSyncedAt: syncState.lastSyncedAt,
				clockOffsetMs: syncState.clockOffsetMs,
				signatureVerified: false,
				sealedKeysConfigured: hasAnyEnvSealedKeysConfigured(),
				warnings: syncState.warnings,
				sttLocalReadyModels: options.sttLocalReadyModels,
			});
			return {
				synced: false,
				source: syncState.syncSource,
				trigger,
				manifestSeq: getActiveModelManifestV2().manifestSeq,
				previousSeq,
				signatureVerified: false,
				antiRollbackPassed: true,
				clockOffsetMs: syncState.clockOffsetMs,
				modelsUpdated: 0,
				errorCode: "manifest_schema_invalid",
				errorMessage,
				summary,
			};
		}

		const headerDate = response.headers.get("date");
		const serverNowMs = parsedManifest.data.serverNowIso
			? Date.parse(parsedManifest.data.serverNowIso)
			: headerDate
				? Date.parse(headerDate)
				: NaN;
		const candidateClockOffsetMs = Number.isFinite(serverNowMs)
			? Math.trunc(serverNowMs - Date.now())
			: 0;

		const publicKeyPem =
			options.publicKeyPem?.trim() ||
			process.env.DENTE_MODEL_MANIFEST_PUBLIC_KEY?.trim() ||
			undefined;
		const isEndpointOverride = Boolean(options.manifestEndpointUrl?.trim());
		const mustRequireSignature = Boolean(
			isManifestSignatureRequiredByEnv(options.requireSignature) ||
				isEndpointOverride ||
				publicKeyPem,
		);
		if (mustRequireSignature && !publicKeyPem) {
			const errorMessage = isEndpointOverride
				? "Custom manifestEndpointUrl override requires Ed25519 publicKeyPem signature verification"
				: "Manifest signature required but DENTE_MODEL_MANIFEST_PUBLIC_KEY is not configured";
			syncState.warnings = [errorMessage];
			syncState.signatureVerified = false;
			const summary = buildModelAvailabilitySummary({
				privacyMode: options.privacyMode,
				onlineState: "online",
				syncSource: syncState.syncSource,
				lastSyncedAt: syncState.lastSyncedAt,
				clockOffsetMs: syncState.clockOffsetMs,
				signatureVerified: false,
				sealedKeysConfigured: hasAnyEnvSealedKeysConfigured(),
				warnings: syncState.warnings,
				sttLocalReadyModels: options.sttLocalReadyModels,
			});
			return {
				synced: false,
				source: syncState.syncSource,
				trigger,
				manifestSeq: getActiveModelManifestV2().manifestSeq,
				previousSeq,
				signatureVerified: false,
				antiRollbackPassed: true,
				clockOffsetMs: syncState.clockOffsetMs,
				modelsUpdated: 0,
				errorCode: "signature_invalid",
				errorMessage,
				summary,
			};
		}

		let applied: ModelManifestV2;
		try {
			applied = applyModelManifestV2(parsedManifest.data, {
				publicKeyPem,
				requireSignature: mustRequireSignature,
				clockOffsetMs: candidateClockOffsetMs,
			});
		} catch (applyErr: unknown) {
			const msg = applyErr instanceof Error ? applyErr.message : String(applyErr);
			const isRollback = msg.includes("MANIFEST_ROLLBACK_BLOCKED");
			const isSig = msg.includes("MANIFEST_SIGNATURE");
			const errorCode = isRollback
				? "manifest_rollback_rejected"
				: isSig
					? "signature_invalid"
					: "manifest_apply_rejected";
			syncState.warnings = [msg];
			const summary = buildModelAvailabilitySummary({
				privacyMode: options.privacyMode,
				onlineState: "online",
				syncSource: syncState.syncSource,
				lastSyncedAt: syncState.lastSyncedAt,
				clockOffsetMs: syncState.clockOffsetMs,
				signatureVerified: Boolean(publicKeyPem && !isSig),
				sealedKeysConfigured: hasAnyEnvSealedKeysConfigured(),
				warnings: syncState.warnings,
				sttLocalReadyModels: options.sttLocalReadyModels,
			});
			return {
				synced: false,
				source: syncState.syncSource,
				trigger,
				manifestSeq: getActiveModelManifestV2().manifestSeq,
				previousSeq,
				signatureVerified: Boolean(publicKeyPem && !isSig),
				antiRollbackPassed: !isRollback,
				clockOffsetMs: syncState.clockOffsetMs,
				modelsUpdated: 0,
				errorCode,
				errorMessage: msg,
				summary,
			};
		}

		// Persist clockOffsetMs strictly AFTER Ed25519 signature & anti-rollback verification succeed.
		const clockOffsetMs = candidateClockOffsetMs;
		syncState.clockOffsetMs = clockOffsetMs;

		const verifiedWithPublicKey = Boolean(publicKeyPem);
		const uniqueModels = new Set<string>();
		for (const slot of Object.values(applied.slots)) {
			if (!slot) continue;
			for (const model of slot.models) {
				uniqueModels.add(model);
			}
		}

		try {
			await writeAtomicManifestDiskCache(cachePath, applied);
		} catch (diskErr: unknown) {
			const diskMsg = diskErr instanceof Error ? diskErr.message : String(diskErr);
			logger.warn(
				{ err: safeLogError(diskErr), cachePath },
				"[modelManifestSync] Remote manifest applied in memory, but failed to persist disk cache",
			);
			syncState.syncSource = "remote_network";
			syncState.onlineState = "online";
			// Intentionally do NOT advance lastSyncedAt so the next sync retries persisting to disk within TTL.
			syncState.signatureVerified = verifiedWithPublicKey;
			const diskWarnings = [
				"Конфигурация получена по сети, но не сохранена в локальный кэш.",
			];
			syncState.warnings = diskWarnings;
			const summary = buildModelAvailabilitySummary({
				privacyMode: options.privacyMode,
				onlineState: "online",
				syncSource: "remote_network",
				lastSyncedAt: syncState.lastSyncedAt,
				clockOffsetMs,
				signatureVerified: verifiedWithPublicKey,
				sealedKeysConfigured: hasAnyEnvSealedKeysConfigured(),
				warnings: syncState.warnings,
				sttLocalReadyModels: options.sttLocalReadyModels,
			});
			return {
				synced: true,
				source: "remote_network",
				trigger,
				manifestSeq: applied.manifestSeq,
				previousSeq,
				signatureVerified: verifiedWithPublicKey,
				antiRollbackPassed: true,
				clockOffsetMs,
				modelsUpdated: uniqueModels.size,
				diskPersisted: false,
				warnings: diskWarnings,
				errorCode: "disk_cache_error",
				errorMessage: diskMsg,
				summary,
			};
		}
		syncState.syncSource = "remote_network";
		syncState.onlineState = "online";
		syncState.lastSyncedAt = new Date().toISOString();
		syncState.signatureVerified = verifiedWithPublicKey;
		syncState.warnings = verifiedWithPublicKey
			? []
			: ["Конфигурация обновлена без проверки цифровой подписи (ключ проверки не задан)."];

		const summary = buildModelAvailabilitySummary({
			privacyMode: options.privacyMode,
			onlineState: "online",
			syncSource: "remote_network",
			lastSyncedAt: syncState.lastSyncedAt,
			clockOffsetMs,
			signatureVerified: verifiedWithPublicKey,
			sealedKeysConfigured: hasAnyEnvSealedKeysConfigured(),
			warnings: syncState.warnings,
			sttLocalReadyModels: options.sttLocalReadyModels,
		});

		logger.info(
			{
				trigger,
				previousSeq,
				manifestSeq: applied.manifestSeq,
				modelsCount: uniqueModels.size,
				clockOffsetMs,
				signatureVerified: verifiedWithPublicKey,
			},
			"[modelManifestSync] Synced live ModelManifestV2",
		);

		return {
			synced: true,
			source: "remote_network",
			trigger,
			manifestSeq: applied.manifestSeq,
			previousSeq,
			signatureVerified: verifiedWithPublicKey,
			antiRollbackPassed: true,
			clockOffsetMs,
			modelsUpdated: uniqueModels.size,
			errorCode: null,
			errorMessage: null,
			summary,
		};
	} catch (err: unknown) {
		await loadManifestFromDiskCache({
			cacheFilePath: cachePath,
			publicKeyPem:
				options.publicKeyPem?.trim() ||
				process.env.DENTE_MODEL_MANIFEST_PUBLIC_KEY?.trim() ||
				undefined,
			requireSignature: isManifestSignatureRequiredByEnv(options.requireSignature),
		});
		const isLocalSchemaOrDiskError =
			err instanceof SyntaxError ||
			(err instanceof Error &&
				/MANIFEST_CACHE_|MANIFEST_TOO_LARGE|EACCES|EPERM|ENOSPC|EISDIR/i.test(err.message));
		syncState.onlineState = isLocalSchemaOrDiskError ? "degraded" : "offline";
		const msg = err instanceof Error ? err.message : String(err);
		syncState.warnings = isLocalSchemaOrDiskError
			? ["Ошибка локальной проверки или кэша конфигурации моделей."]
			: ["Нет подключения к серверу обновлений моделей — используется локальная конфигурация"];
		logger.warn(
			{ err: safeLogError(err), trigger, endpointUrl, isLocalSchemaOrDiskError },
			isLocalSchemaOrDiskError
				? "[modelManifestSync] Local schema/cache error during manifest sync"
				: "[modelManifestSync] Network sync failed; using cached/seed manifest",
		);
		const summary = buildModelAvailabilitySummary({
			privacyMode: options.privacyMode,
			onlineState: syncState.onlineState,
			syncSource: syncState.syncSource,
			lastSyncedAt: syncState.lastSyncedAt,
			clockOffsetMs: syncState.clockOffsetMs,
			signatureVerified: syncState.signatureVerified,
			sealedKeysConfigured: hasAnyEnvSealedKeysConfigured(),
			warnings: syncState.warnings,
			sttLocalReadyModels: options.sttLocalReadyModels,
		});
		return {
			synced: false,
			source: syncState.syncSource,
			trigger,
			manifestSeq: getActiveModelManifestV2().manifestSeq,
			previousSeq,
			signatureVerified: syncState.signatureVerified,
			antiRollbackPassed: true,
			clockOffsetMs: syncState.clockOffsetMs,
			modelsUpdated: 0,
			errorCode: isLocalSchemaOrDiskError ? "disk_cache_error" : "network_offline",
			errorMessage: msg,
			summary,
		};
	}
}

export async function notifyNetworkOnlineRecovered(
	options: SyncModelManifestOptions = {},
): Promise<ModelManifestSyncResult> {
	return syncModelManifestNow({
		...options,
		force: true,
		trigger: options.trigger ?? "network_reconnect",
	});
}

export async function initializeModelManifestSync(
	options: SyncModelManifestOptions = {},
): Promise<void> {
	const publicKeyPem =
		options.publicKeyPem?.trim() ||
		process.env.DENTE_MODEL_MANIFEST_PUBLIC_KEY?.trim() ||
		undefined;
	const requireSignature = isManifestSignatureRequiredByEnv(options.requireSignature);
	await loadManifestFromDiskCache({
		cacheFilePath: options.cacheFilePath,
		publicKeyPem,
		requireSignature,
	});
	if (options.autoStart && !syncState.autoSyncTimer) {
		const timer = setInterval(() => {
			void syncModelManifestNow({
				trigger: "ttl_expired",
				publicKeyPem,
				requireSignature,
			}).catch((err: unknown) => {
				logger.warn(
					{ err: safeLogError(err) },
					"[modelManifestSync] Periodic TTL manifest sync failed",
				);
			});
		}, MODEL_MANIFEST_TTL_MS);
		timer.unref();
		syncState.autoSyncTimer = timer;
	}
	if (options.autoStart || options.manifestEndpointUrl || options.fetchFn) {
		void syncModelManifestNow({
			...options,
			publicKeyPem,
			requireSignature,
			trigger: "startup",
		}).catch((err: unknown) => {
			logger.warn(
				{ err: safeLogError(err) },
				"[modelManifestSync] Startup manifest sync failed",
			);
		});
	}
}

export function stopModelManifestAutoSync(): void {
	if (syncState.autoSyncTimer) {
		clearInterval(syncState.autoSyncTimer);
		syncState.autoSyncTimer = null;
	}
}

export function isModelManifestAutoSyncRunning(): boolean {
	return syncState.autoSyncTimer !== null;
}

export function resetModelManifestSyncStateForTest(): void {
	stopModelManifestAutoSync();
	resetModelManifestV2Cache();
	syncState.syncSource = "seed_fallback";
	syncState.onlineState = "online";
	syncState.lastSyncedAt = null;
	syncState.lastAttemptAt = null;
	syncState.clockOffsetMs = 0;
	syncState.signatureVerified = false;
	syncState.warnings = [];
	syncState.inFlightSync = null;
}

export async function getLiveModelAvailabilityReport(input?: {
	readonly organizationId?: string | null | undefined;
	readonly privacyModeOverride?: AiPrivacyMode | undefined;
	readonly sttLocalReadyModels?: readonly string[] | undefined;
}): Promise<ModelAvailabilitySummary> {
	const policy = await resolveClinicAiPrivacyPolicy(
		input?.organizationId ?? null,
		input?.privacyModeOverride,
	);
	const keyStatus = await resolveClinicKeyStatus(input?.organizationId ?? null);

	const sttReady = input?.sttLocalReadyModels ?? [];

	return buildModelAvailabilitySummary({
		orgScope: input?.organizationId ?? null,
		privacyMode: policy.privacyMode,
		onlineState: syncState.onlineState,
		syncSource: syncState.syncSource,
		lastSyncedAt: syncState.lastSyncedAt,
		clockOffsetMs: syncState.clockOffsetMs,
		signatureVerified: syncState.signatureVerified,
		sealedKeysConfigured: keyStatus.sealedKeysConfigured,
		byokKeysConfigured: keyStatus.byokKeysConfigured,
		warnings: syncState.warnings,
		sttLocalReadyModels: sttReady,
	});
}

export function getSanitizedActiveModelManifest(): Omit<
	ModelManifestV2,
	"ed25519SignatureBase64"
> & { readonly hasSignature: boolean } {
	const manifest = getActiveModelManifestV2() ?? SEED_MODEL_MANIFEST_V2;
	const { ed25519SignatureBase64, ...rest } = manifest;
	return {
		...rest,
		hasSignature: Boolean(ed25519SignatureBase64),
	};
}
