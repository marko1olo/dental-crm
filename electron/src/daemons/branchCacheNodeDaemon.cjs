"use strict";

/**
 * DENTE Dental CRM — Branch Cache Node Daemon (`H-67` / `HYB-GAP-4`)
 *
 * Composes `../branchCacheLeaseDaemon.cjs` (`0334` signed escrow leases & Cross-INN guard)
 * and adds:
 * - Incremental `sync_change_log` replication via `GET /api/sync/pull?sinceSeq=...`
 *   with multi-page cursor pagination (`hasMore` + `nextCursor`), tombstone removal,
 *   stale offline full-snapshot detection (`requiresFullSnapshot`), and durable JSON persistence.
 * - Proactive TTL monitoring (`monitorLeaseTtl`) for `0334` branch escrow leases with
 *   auto-refresh before expiry and alert emission.
 * - Exponential backoff with jitter, AbortController cancellation, `.unref()` timers, and
 *   structured `desktopLogger` diagnostics (zero silent catches).
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const {
	DEFAULT_LEASE_REFRESH_INTERVAL_MS,
	DEFAULT_MAX_LEASE_TTL_MS,
	createBranchCacheLeaseDaemon,
	toSafeKopecksInt,
} = require("../branchCacheLeaseDaemon.cjs");
const { createDesktopLogger } = require("../desktopLogger.cjs");
const {
	getCachedDesktopSecrets,
	loadOrCreateDesktopSecrets,
} = require("../desktopSecretVault.cjs");
const {
	readJsonDurableSync,
	writeBufferDurableSync,
	writeJsonDurableSync,
} = require("../zeroBrickFleetGuard.cjs");
const { computeBackoffDelayMs } = require("./warmLanStandbyDaemon.cjs");

const logger = createDesktopLogger("BranchCacheNodeDaemon");
const ENTITIES_CACHE_MAGIC = Buffer.from("DENTECV1", "ascii");
const ENTITIES_CACHE_VERSION = 0x01;
const ENTITIES_CACHE_AAD = Buffer.from("DENTE_BRANCH_CACHE_V1", "ascii");
const GCM_IV_BYTES = 12;
const GCM_TAG_BYTES = 16;

function deriveCacheAesKey(rawSecret) {
	if (Buffer.isBuffer(rawSecret)) {
		if (rawSecret.length < 32) return null;
		return crypto.createHash("sha256").update(rawSecret).update(":branch-cache-v1").digest();
	}
	if (typeof rawSecret === "string") {
		const trimmed = rawSecret.trim();
		if (trimmed.length < 32) return null;
		return crypto.createHash("sha256").update(trimmed, "utf8").update(":branch-cache-v1").digest();
	}
	return null;
}

function sealEntitiesCacheBuffer(cacheObj, aesKey) {
	const plaintext = Buffer.from(JSON.stringify(cacheObj), "utf8");
	const iv = crypto.randomBytes(GCM_IV_BYTES);
	const cipher = crypto.createCipheriv("aes-256-gcm", aesKey, iv);
	cipher.setAAD(ENTITIES_CACHE_AAD);
	const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
	const tag = cipher.getAuthTag();
	return Buffer.concat([ENTITIES_CACHE_MAGIC, Buffer.from([ENTITIES_CACHE_VERSION]), iv, tag, ciphertext]);
}

function unsealEntitiesCacheBuffer(fileBuf, aesKey) {
	const minLen = ENTITIES_CACHE_MAGIC.length + 1 + GCM_IV_BYTES + GCM_TAG_BYTES + 1;
	if (!Buffer.isBuffer(fileBuf) || fileBuf.length < minLen) {
		throw new Error("Encrypted entities cache is truncated or malformed");
	}
	if (!fileBuf.subarray(0, ENTITIES_CACHE_MAGIC.length).equals(ENTITIES_CACHE_MAGIC)) {
		throw new Error("Invalid entities cache header magic");
	}
	if (fileBuf[ENTITIES_CACHE_MAGIC.length] !== ENTITIES_CACHE_VERSION) {
		throw new Error("Unsupported entities cache format version");
	}
	const offset = ENTITIES_CACHE_MAGIC.length + 1;
	const iv = fileBuf.subarray(offset, offset + GCM_IV_BYTES);
	const tag = fileBuf.subarray(offset + GCM_IV_BYTES, offset + GCM_IV_BYTES + GCM_TAG_BYTES);
	const ciphertext = fileBuf.subarray(offset + GCM_IV_BYTES + GCM_TAG_BYTES);
	const decipher = crypto.createDecipheriv("aes-256-gcm", aesKey, iv);
	decipher.setAAD(ENTITIES_CACHE_AAD);
	decipher.setAuthTag(tag);
	const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
	const parsed = JSON.parse(plaintext);
	if (!parsed || typeof parsed !== "object" || !parsed.entries || typeof parsed.entries !== "object") {
		throw new Error("Decrypted entities cache has invalid shape");
	}
	return parsed;
}

const DEFAULT_PULL_INTERVAL_MS = 15_000;
const DEFAULT_PULL_PAGE_LIMIT = 200;
const DEFAULT_MAX_PAGES_PER_TICK = 10;
const DEFAULT_LEASE_WARNING_THRESHOLD_MS = 30 * 60_000;
const DEFAULT_MAX_OFFLINE_DAYS = 30;
const DEFAULT_MAX_CACHED_ENTITIES = 5_000;
const DEFAULT_MAX_CACHE_FILE_BYTES = 32 * 1024 * 1024;
const DEFAULT_PERSIST_DEBOUNCE_MS = 250;
const DEFAULT_HTTP_TIMEOUT_MS = 10_000;
const SYNC_REPLICATION_SECRET_HEADER = "x-dente-sync-replication-secret";
const SYNC_REPLICATION_TOKEN_ISSUE_PATH = "/api/sync/replication-token/issue";

const ACTIVE_CLINICAL_ENTITY_KINDS = new Set([
	"appointment",
	"visit",
	"visit_diary",
	"clinical_task",
	"patient_invoice",
	"payment",
	"odontogram_state",
	"treatment_plan",
	"treatment_item",
]);

function sanitizeScopeSegment(raw, fallback) {
	const cleaned = typeof raw === "string" ? raw.trim() : "";
	if (!cleaned) return fallback;
	return cleaned.replace(/[:\s/\\]/g, "_");
}

function buildScopedCacheKey(orgId, clinicId, entityKind, entityId) {
	return `${sanitizeScopeSegment(orgId, "default_org")}:${sanitizeScopeSegment(clinicId, "default_clinic")}:${entityKind}:${entityId}`;
}

function buildScopeKey(orgId, clinicId) {
	return `${sanitizeScopeSegment(orgId, "default_org")}:${sanitizeScopeSegment(clinicId, "default_clinic")}`;
}

const ENTITY_COLLECTION_MAP = [
	["patients", "patient"],
	["visits", "visit"],
	["visitDiaries", "visit_diary"],
	["payments", "payment"],
	["appointments", "appointment"],
	["toothStates", "odontogram_state"],
	["invoices", "patient_invoice"],
	["treatmentPlans", "treatment_plan"],
	["treatmentItems", "treatment_item"],
	["clinicalTasks", "clinical_task"],
	["serviceCatalogItems", "service_catalog_item"],
	["chairs", "chair"],
	["users", "user"],
	["familyGroups", "family_group"],
	["dmsGuaranteeLetters", "dms_guarantee_letter"],
];

function resolveBranchCacheDir(userDataDir) {
	if (!userDataDir || typeof userDataDir !== "string") {
		throw new Error("userDataDir is required for BranchCacheNodeDaemon");
	}
	return path.join(path.resolve(userDataDir), "branch-cache");
}

function buildInitialSyncState() {
	return {
		version: 2,
		lastSyncedSeqId: 0,
		latestServerSeqId: 0,
		requiresFullSnapshot: false,
		cursorsByScope: {},
		replicatedChangesCount: 0,
		tombstonesAppliedCount: 0,
		consecutiveFailures: 0,
		lastPullAtIso: null,
		lastSuccessAtIso: null,
		lastError: null,
		updatedAtIso: new Date().toISOString(),
	};
}

function buildInitialScopeCursor() {
	return {
		lastSyncedSeqId: 0,
		latestServerSeqId: 0,
		requiresFullSnapshot: false,
		lastSuccessAtIso: null,
	};
}

function buildInitialEntitiesCache() {
	return {
		version: 1,
		entries: {},
		updatedAtIso: new Date().toISOString(),
	};
}

function normalizeSeqInt(val, fallback = 0) {
	if (typeof val === "number" && Number.isFinite(val) && val >= 0) {
		return Math.trunc(val);
	}
	if (typeof val === "string" && /^\d+$/.test(val.trim())) {
		const parsed = Number.parseInt(val.trim(), 10);
		return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
	}
	return fallback;
}

function resolveOptionalValue(maybeFn) {
	return typeof maybeFn === "function" ? maybeFn() : maybeFn;
}

function createBranchCacheNodeDaemon(options = {}) {
	const cacheDir = resolveBranchCacheDir(options.userDataDir);
	const syncStatePath = path.join(cacheDir, "sync-state.json");
	const entitiesCachePath = path.join(cacheDir, "entities-cache.json");
	fs.mkdirSync(cacheDir, { recursive: true });

	const fetchFn = options.fetchFn || globalThis.fetch;
	const pullIntervalMs = options.allowShortIntervalForTest
		? Math.max(25, Number(options.pullIntervalMs) || DEFAULT_PULL_INTERVAL_MS)
		: Math.max(2_000, Number(options.pullIntervalMs) || DEFAULT_PULL_INTERVAL_MS);
	const minBackoffMs = options.allowShortIntervalForTest
		? Math.max(20, Number(options.minBackoffMs) || 40)
		: Math.max(2_000, Number(options.minBackoffMs) || 5_000);
	const maxBackoffMs = options.allowShortIntervalForTest
		? Math.max(minBackoffMs, Number(options.maxBackoffMs) || 1_000)
		: Math.max(minBackoffMs, Number(options.maxBackoffMs) || 5 * 60_000);
	const pageLimit = Math.max(1, Math.min(1000, Number(options.pageLimit) || DEFAULT_PULL_PAGE_LIMIT));
	const maxPagesPerTick = Math.max(1, Math.min(100, Number(options.maxPagesPerTick) || DEFAULT_MAX_PAGES_PER_TICK));
	const leaseWarningThresholdMs = Math.max(
		1_000,
		Number(options.leaseWarningThresholdMs) || DEFAULT_LEASE_WARNING_THRESHOLD_MS,
	);
	const maxOfflineDays = Math.max(1, Number(options.maxOfflineDays) || DEFAULT_MAX_OFFLINE_DAYS);
	const maxCachedEntities = Math.max(50, Number(options.maxCachedEntities) || DEFAULT_MAX_CACHED_ENTITIES);
	const maxCacheFileBytes =
		typeof options.maxCacheFileBytes === "number" && Number.isFinite(options.maxCacheFileBytes) && options.maxCacheFileBytes > 0
			? Math.trunc(options.maxCacheFileBytes)
			: DEFAULT_MAX_CACHE_FILE_BYTES;
	const persistDebounceMs =
		typeof options.persistDebounceMs === "number" && Number.isFinite(options.persistDebounceMs) && options.persistDebounceMs >= 0
			? Math.trunc(options.persistDebounceMs)
			: DEFAULT_PERSIST_DEBOUNCE_MS;
	const deferPersistAcrossPulls = options.deferPersistAcrossPulls === true;

	const leaseDaemon = createBranchCacheLeaseDaemon(options);

	const getCloudApiBaseUrl = () => {
		const raw = resolveOptionalValue(options.cloudApiBaseUrl);
		return raw ? String(raw).replace(/\/+$/, "") : "";
	};
	const getAuthToken = () => {
		const raw = resolveOptionalValue(options.authToken);
		return typeof raw === "string" ? raw.trim() : "";
	};
	const getSyncReplicationSecret = () => {
		const raw = resolveOptionalValue(options.syncReplicationSecret);
		return typeof raw === "string" ? raw.trim() : "";
	};
	const getSyncReplicationTokenUrl = (baseUrl) =>
		`${baseUrl}${SYNC_REPLICATION_TOKEN_ISSUE_PATH}`;

	function resolveCacheAesKey() {
		const injected = resolveOptionalValue(options.cacheEncryptionKey);
		const derivedInjected = deriveCacheAesKey(injected);
		if (derivedInjected) return derivedInjected;
		const cached = getCachedDesktopSecrets(options.userDataDir);
		const derivedCached = deriveCacheAesKey(cached?.clinicEncryptionKey);
		if (derivedCached) return derivedCached;
		try {
			const loaded = loadOrCreateDesktopSecrets({
				userDataDir: options.userDataDir,
				safeStorage: options.safeStorage,
				cryptoBackend: options.cryptoBackend,
			});
			return deriveCacheAesKey(loaded?.secrets?.clinicEncryptionKey);
		} catch (err) {
			logger.warn("DesktopSecretVault unavailable for branch entities cache encryption (fail-closed: no plaintext disk writes)", {
				error: err instanceof Error ? err.message : String(err),
			});
			return null;
		}
	}

	let cacheEncryptedAtRest = false;
	let cacheEncryptionError = null;

	function loadInitialEntitiesCache() {
		if (!fs.existsSync(entitiesCachePath)) {
			cacheEncryptedAtRest = Boolean(resolveCacheAesKey());
			return buildInitialEntitiesCache();
		}
		let rawBuf;
		try {
			const st = fs.lstatSync(entitiesCachePath);
			if (st.isSymbolicLink() || !st.isFile()) {
				cacheEncryptionError = "CACHE_UNSAFE_FILE";
				logger.warn("Refused to read branch entities cache because it is a symlink or non-regular file");
				return buildInitialEntitiesCache();
			}
			if (st.size > maxCacheFileBytes) {
				cacheEncryptionError = "CACHE_FILE_TOO_LARGE";
				logger.warn("Refused to read oversized branch entities cache", {
					size: st.size,
					maxCacheFileBytes,
				});
				return buildInitialEntitiesCache();
			}
			rawBuf = fs.readFileSync(entitiesCachePath);
		} catch (err) {
			cacheEncryptionError = "CACHE_READ_FAILED";
			logger.warn("Failed to read branch entities cache file", {
				error: err instanceof Error ? err.message : String(err),
			});
			return buildInitialEntitiesCache();
		}
		const aesKey = resolveCacheAesKey();
		if (rawBuf.length >= ENTITIES_CACHE_MAGIC.length && rawBuf.subarray(0, ENTITIES_CACHE_MAGIC.length).equals(ENTITIES_CACHE_MAGIC)) {
			if (!aesKey) {
				cacheEncryptedAtRest = false;
				cacheEncryptionError = "CACHE_ENCRYPTION_KEY_UNAVAILABLE";
				return buildInitialEntitiesCache();
			}
			try {
				const decrypted = unsealEntitiesCacheBuffer(rawBuf, aesKey);
				cacheEncryptedAtRest = true;
				cacheEncryptionError = null;
				return decrypted;
			} catch (err) {
				cacheEncryptedAtRest = false;
				cacheEncryptionError = "CACHE_DECRYPT_FAILED";
				logger.warn("Failed to decrypt branch entities cache (fail-closed reset)", {
					error: err instanceof Error ? err.message : String(err),
				});
				return buildInitialEntitiesCache();
			}
		}
		// Legacy plaintext JSON detected on disk: migrate immediately to AES-256-GCM with scoped keys or wipe without retaining plaintext PHI
		let legacy = null;
		try {
			const parsedLegacy = JSON.parse(rawBuf.toString("utf8"));
			legacy = parsedLegacy && typeof parsedLegacy === "object" ? parsedLegacy : null;
		} catch (parseErr) {
			logger.warn("Failed to parse legacy plaintext entities-cache.json", {
				error: parseErr instanceof Error ? parseErr.message : String(parseErr),
			});
		}
		if (legacy && legacy.entries && typeof legacy.entries === "object" && aesKey) {
			try {
				const leaseStatus = leaseDaemon.getLeaseStatus();
				const migOrg = sanitizeScopeSegment(resolveOptionalValue(options.organizationId) ?? leaseStatus?.organizationId, "default_org");
				const migClinic = sanitizeScopeSegment(resolveOptionalValue(options.clinicId) ?? leaseStatus?.clinicId, "default_clinic");
				const migratedEntries = {};
				const migNowMs = Date.now();
				for (const [legacyKey, entry] of Object.entries(legacy.entries)) {
					if (!entry || typeof entry !== "object") continue;
					const kind = typeof entry.entityKind === "string" ? entry.entityKind : "";
					const entityId = typeof entry.entityId === "string" ? entry.entityId : "";
					if (!kind || !entityId) {
						migratedEntries[legacyKey] = entry;
						continue;
					}
					const entryOrg = sanitizeScopeSegment(entry.organizationId ?? entry.data?.organizationId, migOrg);
					const entryClinic = sanitizeScopeSegment(entry.clinicId ?? entry.data?.clinicId, migClinic);
					const scopedKey = buildScopedCacheKey(entryOrg, entryClinic, kind, entityId);
					migratedEntries[scopedKey] = {
						...entry,
						organizationId: entryOrg,
						clinicId: entryClinic,
						lastAccessedAtMs: Number.isFinite(entry.lastAccessedAtMs) ? entry.lastAccessedAtMs : migNowMs,
						lastAccessedSeq: Number.isFinite(entry.lastAccessedSeq) ? entry.lastAccessedSeq : 0,
					};
				}
				const migratedCache = {
					...legacy,
					version: 2,
					entries: migratedEntries,
				};
				writeBufferDurableSync(entitiesCachePath, sealEntitiesCacheBuffer(migratedCache, aesKey), { mode: 0o600 });
				cacheEncryptedAtRest = true;
				cacheEncryptionError = null;
				logger.info("Migrated legacy plaintext entities-cache.json to tenant-scoped AES-256-GCM");
				return migratedCache;
			} catch (err) {
				cacheEncryptedAtRest = false;
				cacheEncryptionError = "CACHE_MIGRATION_ENCRYPT_FAILED";
				try {
					fs.unlinkSync(entitiesCachePath);
				} catch (unlinkErr) {
					logger.warn("Failed to remove legacy plaintext entities-cache.json after encrypt failure", {
						error: unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr),
					});
				}
				logger.warn("Failed to migrate legacy plaintext entities cache to AES-256-GCM; plaintext file removed", {
					error: err instanceof Error ? err.message : String(err),
				});
				return buildInitialEntitiesCache();
			}
		}
		try {
			fs.unlinkSync(entitiesCachePath);
		} catch (unlinkErr) {
			logger.warn("Failed to wipe unencrypted legacy entities-cache.json", {
				error: unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr),
			});
		}
		cacheEncryptedAtRest = false;
		cacheEncryptionError = "LEGACY_PLAINTEXT_CACHE_BLOCKED";
		logger.warn("Removed unencrypted legacy entities-cache.json because vault encryption key is unavailable");
		return buildInitialEntitiesCache();
	}

	let syncState = readJsonDurableSync(syncStatePath) || buildInitialSyncState();
	if (!syncState.cursorsByScope || typeof syncState.cursorsByScope !== "object") {
		syncState.cursorsByScope = {};
	}
	let entitiesCache = loadInitialEntitiesCache();
	if (!entitiesCache.entries || typeof entitiesCache.entries !== "object") {
		entitiesCache = buildInitialEntitiesCache();
	}

	let accessSeq = 0;
	let loopTimer = null;
	let loopRunning = false;
	let isPulling = false;
	let activeAbortController = null;
	let lastBackoffDelayMs = pullIntervalMs;
	let entitiesCacheDirty = false;
	let persistDebounceTimer = null;
	let cacheWritesCount = 0;

	function resolveTenantScope(overrides = {}) {
		const leaseStatus = leaseDaemon.getLeaseStatus();
		const orgId = sanitizeScopeSegment(
			overrides.organizationId ?? resolveOptionalValue(options.organizationId) ?? leaseStatus?.organizationId,
			"default_org",
		);
		const clinicId = sanitizeScopeSegment(
			overrides.clinicId ?? resolveOptionalValue(options.clinicId) ?? leaseStatus?.clinicId,
			"default_clinic",
		);
		return {
			orgId,
			clinicId,
			scopeKey: buildScopeKey(orgId, clinicId),
		};
	}

	function getScopeCursor(scopeKey) {
		const existing = syncState.cursorsByScope?.[scopeKey];
		if (existing && typeof existing === "object") {
			return {
				lastSyncedSeqId: normalizeSeqInt(existing.lastSyncedSeqId, 0),
				latestServerSeqId: normalizeSeqInt(existing.latestServerSeqId, 0),
				requiresFullSnapshot: Boolean(existing.requiresFullSnapshot),
				lastSuccessAtIso: typeof existing.lastSuccessAtIso === "string" ? existing.lastSuccessAtIso : null,
			};
		}
		return buildInitialScopeCursor();
	}

	function persistSyncState(patch, scopePatch = null) {
		const nextCursors = { ...(syncState.cursorsByScope || {}) };
		if (scopePatch && scopePatch.scopeKey) {
			nextCursors[scopePatch.scopeKey] = {
				...getScopeCursor(scopePatch.scopeKey),
				...scopePatch.cursor,
			};
		}
		syncState = {
			...syncState,
			...patch,
			cursorsByScope: nextCursors,
			updatedAtIso: new Date().toISOString(),
		};
		writeJsonDurableSync(syncStatePath, syncState);
		return syncState;
	}

	function evictEntitiesIfNeeded() {
		const keys = Object.keys(entitiesCache.entries);
		if (keys.length <= maxCachedEntities) return;
		const excess = keys.length - maxCachedEntities;
		const ranked = keys
			.map((key) => {
				const entry = entitiesCache.entries[key];
				const kind = typeof entry?.entityKind === "string" ? entry.entityKind : "";
				const isActive = ACTIVE_CLINICAL_ENTITY_KINDS.has(kind);
				const lastAccessedAtMs = Number.isFinite(entry?.lastAccessedAtMs)
					? Number(entry.lastAccessedAtMs)
					: (Date.parse(entry?.syncedAtIso || "") || 0);
				const lastAccessedSeq = Number.isFinite(entry?.lastAccessedSeq) ? Number(entry.lastAccessedSeq) : 0;
				return { key, tier: isActive ? 1 : 0, lastAccessedAtMs, lastAccessedSeq };
			})
			.sort((a, b) => a.tier - b.tier || a.lastAccessedAtMs - b.lastAccessedAtMs || a.lastAccessedSeq - b.lastAccessedSeq);

		for (let i = 0; i < excess; i += 1) {
			const victim = ranked[i];
			if (victim) {
				delete entitiesCache.entries[victim.key];
			}
		}
	}

	function persistEntitiesCache() {
		evictEntitiesIfNeeded();
		entitiesCache.updatedAtIso = new Date().toISOString();
		const aesKey = resolveCacheAesKey();
		if (!aesKey) {
			cacheEncryptedAtRest = false;
			cacheEncryptionError = "CACHE_ENCRYPTION_KEY_UNAVAILABLE";
			entitiesCacheDirty = false;
			logger.warn("Skipped persisting branch entities cache because AES-256-GCM vault key is unavailable (no plaintext PHI written)");
			return false;
		}
		const sealed = sealEntitiesCacheBuffer(entitiesCache, aesKey);
		writeBufferDurableSync(entitiesCachePath, sealed, { mode: 0o600 });
		cacheEncryptedAtRest = true;
		cacheEncryptionError = null;
		entitiesCacheDirty = false;
		cacheWritesCount += 1;
		return true;
	}

	function flushEntitiesCacheNow() {
		if (persistDebounceTimer) {
			clearTimeout(persistDebounceTimer);
			persistDebounceTimer = null;
		}
		if (!entitiesCacheDirty) return false;
		return persistEntitiesCache();
	}

	function scheduleEntitiesCacheFlush() {
		entitiesCacheDirty = true;
		if (persistDebounceMs <= 0) {
			return flushEntitiesCacheNow();
		}
		if (persistDebounceTimer) {
			clearTimeout(persistDebounceTimer);
		}
		persistDebounceTimer = setTimeout(() => {
			persistDebounceTimer = null;
			if (!entitiesCacheDirty) return;
			persistEntitiesCache();
		}, persistDebounceMs);
		if (typeof persistDebounceTimer.unref === "function") {
			persistDebounceTimer.unref();
		}
		return false;
	}

	function applyPullPayloadToCache(payload, scope, applyOptions = {}) {
		let upserted = 0;
		let deleted = 0;
		const activeScope = scope || resolveTenantScope();
		const nowMs = Date.now();
		const nowIso = new Date(nowMs).toISOString();

		for (const [field, entityKind] of ENTITY_COLLECTION_MAP) {
			const rows = payload?.[field];
			if (!Array.isArray(rows)) continue;
			for (const row of rows) {
				if (!row || typeof row !== "object" || typeof row.id !== "string" || !row.id) continue;
				const rowOrgId = sanitizeScopeSegment(row.organizationId, activeScope.orgId);
				const rowClinicId = sanitizeScopeSegment(row.clinicId, activeScope.clinicId);
				const cacheKey = buildScopedCacheKey(rowOrgId, rowClinicId, entityKind, row.id);
				accessSeq += 1;
				entitiesCache.entries[cacheKey] = {
					organizationId: rowOrgId,
					clinicId: rowClinicId,
					entityKind,
					entityId: row.id,
					data: row,
					syncedAtIso: nowIso,
					lastAccessedAtMs: nowMs,
					lastAccessedSeq: accessSeq,
				};
				upserted += 1;
			}
		}

		const tombstones = Array.isArray(payload?.tombstones) ? payload.tombstones : [];
		for (const tomb of tombstones) {
			if (!tomb || typeof tomb !== "object") continue;
			const kind = typeof tomb.entityKind === "string" ? tomb.entityKind : "";
			const entityId = typeof tomb.entityId === "string" ? tomb.entityId : "";
			if (!kind || !entityId) continue;
			const tombOrgId = sanitizeScopeSegment(tomb.organizationId, activeScope.orgId);
			const tombClinicId = sanitizeScopeSegment(tomb.clinicId, activeScope.clinicId);
			const cacheKey = buildScopedCacheKey(tombOrgId, tombClinicId, kind, entityId);
			if (Object.prototype.hasOwnProperty.call(entitiesCache.entries, cacheKey)) {
				delete entitiesCache.entries[cacheKey];
			}
			// Also remove alias key within the exact same tenant/clinic scope only
			if (kind === "tooth_state") {
				delete entitiesCache.entries[buildScopedCacheKey(tombOrgId, tombClinicId, "odontogram_state", entityId)];
			} else if (kind === "patient_invoice") {
				delete entitiesCache.entries[buildScopedCacheKey(tombOrgId, tombClinicId, "invoice", entityId)];
			}
			deleted += 1;
		}

		if (upserted > 0 || deleted > 0) {
			if (applyOptions.deferPersist) {
				entitiesCacheDirty = true;
			} else {
				scheduleEntitiesCacheFlush();
			}
		}

		return { upserted, deleted };
	}

	function isLocalCursorStaleForFullSnapshot(cursorState, nowMs = Date.now()) {
		if (!cursorState?.lastSuccessAtIso || cursorState.lastSyncedSeqId <= 0) {
			return false;
		}
		const lastSuccessMs = Date.parse(cursorState.lastSuccessAtIso);
		if (!Number.isFinite(lastSuccessMs)) return false;
		return nowMs - lastSuccessMs > maxOfflineDays * 86_400_000;
	}

	/**
	 * Monitors `0334` branch escrow lease TTL and signals when refresh or reconciliation is needed.
	 */
	function monitorLeaseTtl(nowMs = Date.now()) {
		const leaseStatus = leaseDaemon.getLeaseStatus(nowMs);
		let leaseHealth = "healthy";
		let needsRefresh = false;

		if (leaseStatus.status === "overdraft_reconciliation") {
			leaseHealth = "overdraft_reconciliation";
		} else if (leaseStatus.status === "no_lease") {
			leaseHealth = "no_lease";
			needsRefresh = true;
		} else if (leaseStatus.status === "expired" || leaseStatus.remainingMs <= 0) {
			leaseHealth = "expired";
			needsRefresh = true;
		} else if (leaseStatus.remainingMs <= leaseWarningThresholdMs) {
			leaseHealth = "expiring_soon";
			needsRefresh = true;
		}

		const alert = {
			leaseHealth,
			needsRefresh,
			leaseId: leaseStatus.leaseId,
			leaseEpoch: leaseStatus.leaseEpoch,
			remainingMs: leaseStatus.remainingMs,
			expiresAtIso: leaseStatus.expiresAtIso,
			pendingSettlementsCount: leaseStatus.pendingSettlementsCount,
			checkedAtIso: new Date(nowMs).toISOString(),
		};

		if (leaseHealth !== "healthy" && typeof options.onLeaseTtlAlert === "function") {
			try {
				options.onLeaseTtlAlert(alert);
			} catch (err) {
				logger.warn("Branch cache lease TTL alert listener threw", {
					error: err instanceof Error ? err.message : String(err),
				});
			}
		}

		return alert;
	}

	/**
	 * Requests a short-lived `tokenScope: "sync_replicate"` token bound to this registered
	 * fleet node via `POST /api/sync/replication-token/issue` when no explicit replication
	 * token is already configured.
	 */
	async function issueReplicationToken(overrides = {}) {
		const baseUrl = String(overrides.cloudApiBaseUrl || getCloudApiBaseUrl()).replace(/\/+$/, "");
		if (!baseUrl) {
			return { ok: false, reason: "cloud_api_url_missing" };
		}
		const nodeFingerprint = String(
			overrides.nodeFingerprint || resolveOptionalValue(options.deviceId) || "",
		).trim();
		if (!nodeFingerprint) {
			return { ok: false, reason: "device_id_missing" };
		}
		const clinicId = String(
			overrides.clinicId || resolveOptionalValue(options.clinicId) || "",
		).trim();
		const headers = {
			Accept: "application/json",
			"Content-Type": "application/json",
		};
		const staffToken =
			typeof overrides.authToken === "string" && overrides.authToken.trim()
				? overrides.authToken.trim()
				: getAuthToken();
		if (staffToken) headers.Authorization = `Bearer ${staffToken}`;
		const replicationSecret =
			typeof overrides.syncReplicationSecret === "string" && overrides.syncReplicationSecret.trim()
				? overrides.syncReplicationSecret.trim()
				: getSyncReplicationSecret();
		if (replicationSecret) {
			headers[SYNC_REPLICATION_SECRET_HEADER] = replicationSecret;
		}
		const controller = new AbortController();
		const timeout = setTimeout(
			() => controller.abort(new Error("ISSUE_REPLICATION_TOKEN_TIMEOUT")),
			Number(overrides.timeoutMs) || DEFAULT_HTTP_TIMEOUT_MS,
		);
		if (typeof timeout.unref === "function") timeout.unref();
		try {
			const res = await fetchFn(getSyncReplicationTokenUrl(baseUrl), {
				method: "POST",
				headers,
				body: JSON.stringify({
					nodeFingerprint,
					...(clinicId ? { clinicId } : {}),
				}),
				signal: controller.signal,
			});
			if (!res.ok) {
				return { ok: false, statusCode: res.status, error: `HTTP_${res.status}` };
			}
			const payload = await res.json();
			const replicationToken =
				typeof payload?.replicationToken === "string" ? payload.replicationToken.trim() : "";
			if (!replicationToken) {
				return { ok: false, error: "REPLICATION_TOKEN_MISSING" };
			}
			return {
				ok: true,
				replicationToken,
				tokenScope: payload.tokenScope || "sync_replicate",
				nodeId: payload.nodeId || nodeFingerprint,
				clinicId: payload.clinicId || clinicId || null,
				expiresAt: payload.expiresAt || null,
			};
		} finally {
			clearTimeout(timeout);
		}
	}

	/**
	 * Replicates `sync_change_log` deltas via `GET /api/sync/pull?sinceSeq=...` with keyset cursor paging.
	 */
	async function pullDeltaOnce(overrides = {}) {
		if (isPulling) {
			return { ok: false, skipped: true, reason: "pull_already_in_progress", status: getStatus() };
		}

		const baseUrl = String(overrides.cloudApiBaseUrl || getCloudApiBaseUrl()).replace(/\/+$/, "");
		if (!baseUrl) {
			return { ok: false, reason: "cloud_api_url_missing", status: getStatus() };
		}

		const nowMs = Number(overrides.nowMs) || Date.now();
		const activeScope = resolveTenantScope(overrides);
		const scopeCursor = getScopeCursor(activeScope.scopeKey);
		let sinceSeq = scopeCursor.lastSyncedSeqId;
		let requiresFullSnapshot = scopeCursor.requiresFullSnapshot;

		if (isLocalCursorStaleForFullSnapshot(scopeCursor, nowMs)) {
			sinceSeq = 0;
			requiresFullSnapshot = true;
			persistSyncState(
				{
					lastSyncedSeqId: 0,
					latestServerSeqId: 0,
					requiresFullSnapshot: true,
				},
				{
					scopeKey: activeScope.scopeKey,
					cursor: {
						lastSyncedSeqId: 0,
						latestServerSeqId: 0,
						requiresFullSnapshot: true,
					},
				},
			);
			logger.warn("Branch cache exceeded max offline window; resetting cursor for full snapshot", {
				maxOfflineDays,
				scopeKey: activeScope.scopeKey,
			});
		}

		const startedFromZero = sinceSeq === 0;
		const controller = new AbortController();
		activeAbortController = controller;
		isPulling = true;

		let pagesFetched = 0;
		let totalUpserted = 0;
		let totalTombstones = 0;
		let nextCursor = null;
		let latestSeqId = sinceSeq === 0 ? 0 : scopeCursor.latestServerSeqId;
		let serverDemandedFullSnapshot = false;

		try {
			while (pagesFetched < maxPagesPerTick) {
				const query = new URLSearchParams();
				query.set("limit", String(pageLimit));
				if (nextCursor) {
					query.set("cursor", nextCursor);
				} else if (sinceSeq > 0) {
					query.set("sinceSeq", String(sinceSeq));
				}

				const headers = { Accept: "application/json" };
				const token =
					typeof overrides.authToken === "string" && overrides.authToken.trim()
						? overrides.authToken.trim()
						: getAuthToken();
				if (token) headers.Authorization = `Bearer ${token}`;
				const replicationSecret =
					typeof overrides.syncReplicationSecret === "string" && overrides.syncReplicationSecret.trim()
						? overrides.syncReplicationSecret.trim()
						: getSyncReplicationSecret();
				if (replicationSecret) {
					headers[SYNC_REPLICATION_SECRET_HEADER] = replicationSecret;
				}

				const reqController = new AbortController();
				const onOuterAbort = () => reqController.abort(controller.signal.reason);
				controller.signal.addEventListener("abort", onOuterAbort, { once: true });
				const timeout = setTimeout(
					() => reqController.abort(new Error("PULL_REQUEST_TIMEOUT")),
					Number(overrides.timeoutMs) || DEFAULT_HTTP_TIMEOUT_MS,
				);
				if (typeof timeout.unref === "function") timeout.unref();

				let res;
				try {
					res = await fetchFn(`${baseUrl}/api/sync/pull?${query.toString()}`, {
						method: "GET",
						headers,
						signal: reqController.signal,
					});
				} finally {
					clearTimeout(timeout);
					controller.signal.removeEventListener("abort", onOuterAbort);
				}

				if (res.status === 410) {
					// Server pruned old sync_change_log beyond our cursor -> full snapshot reset
					sinceSeq = 0;
					nextCursor = null;
					requiresFullSnapshot = true;
					persistSyncState(
						{
							lastSyncedSeqId: 0,
							latestServerSeqId: 0,
							requiresFullSnapshot: true,
							lastPullAtIso: new Date(nowMs).toISOString(),
							lastError: "CURSOR_PRUNED_FULL_SNAPSHOT_REQUIRED",
						},
						{
							scopeKey: activeScope.scopeKey,
							cursor: {
								lastSyncedSeqId: 0,
								latestServerSeqId: 0,
								requiresFullSnapshot: true,
							},
						},
					);
					logger.warn("Server signaled 410 cursor pruned; switching branch node to full snapshot", {
						previousSeq: scopeCursor.lastSyncedSeqId,
						scopeKey: activeScope.scopeKey,
					});
					return {
						ok: false,
						requiresFullSnapshot: true,
						code: "FULL_SNAPSHOT_REQUIRED",
						status: getStatus(nowMs),
					};
				}

				if (!res.ok) {
					throw new Error(`Sync pull failed: HTTP ${res.status}`);
				}

				const payload = await res.json();
				if (payload?.requiresFullSnapshot === true) {
					requiresFullSnapshot = true;
					serverDemandedFullSnapshot = true;
					sinceSeq = 0;
					latestSeqId = 0;
					nextCursor = null;
					pagesFetched += 1;
					break;
				}
				const applied = applyPullPayloadToCache(payload, activeScope, { deferPersist: true });
				totalUpserted += applied.upserted;
				totalTombstones += applied.deleted;

				const pageNextSeq = normalizeSeqInt(payload?.nextSeqId, sinceSeq);
				latestSeqId = Math.max(latestSeqId, normalizeSeqInt(payload?.latestSeqId ?? payload?.latestSeq, pageNextSeq));
				sinceSeq = Math.max(sinceSeq, pageNextSeq);
				pagesFetched += 1;

				if (payload?.hasMore && typeof payload?.nextCursor === "string" && payload.nextCursor.length > 0) {
					nextCursor = payload.nextCursor;
				} else {
					nextCursor = null;
					break;
				}
			}

			if (serverDemandedFullSnapshot) {
				persistSyncState(
					{
						lastSyncedSeqId: 0,
						latestServerSeqId: 0,
						requiresFullSnapshot: true,
						lastPullAtIso: new Date(nowMs).toISOString(),
						lastError: "FULL_SNAPSHOT_REQUIRED",
					},
					{
						scopeKey: activeScope.scopeKey,
						cursor: {
							lastSyncedSeqId: 0,
							latestServerSeqId: 0,
							requiresFullSnapshot: true,
						},
					},
				);
				return {
					ok: false,
					requiresFullSnapshot: true,
					code: "FULL_SNAPSHOT_REQUIRED",
					pagesFetched,
					lastSyncedSeqId: 0,
					latestServerSeqId: 0,
					status: getStatus(nowMs),
				};
			}

			const completedFullSnapshot =
				requiresFullSnapshot && startedFromZero && !serverDemandedFullSnapshot && nextCursor === null && pagesFetched > 0;
			const nextRequiresFullSnapshot = completedFullSnapshot ? false : requiresFullSnapshot;
			const nextLastSyncedSeqId = Math.max(sinceSeq, latestSeqId > 0 && nextCursor === null ? latestSeqId : sinceSeq);
			const nowIso = new Date().toISOString();
			persistSyncState(
				{
					lastSyncedSeqId: nextLastSyncedSeqId,
					latestServerSeqId: latestSeqId,
					requiresFullSnapshot: nextRequiresFullSnapshot,
					replicatedChangesCount: syncState.replicatedChangesCount + totalUpserted,
					tombstonesAppliedCount: syncState.tombstonesAppliedCount + totalTombstones,
					consecutiveFailures: 0,
					lastPullAtIso: nowIso,
					lastSuccessAtIso: nowIso,
					lastError: null,
				},
				{
					scopeKey: activeScope.scopeKey,
					cursor: {
						lastSyncedSeqId: nextLastSyncedSeqId,
						latestServerSeqId: latestSeqId,
						requiresFullSnapshot: nextRequiresFullSnapshot,
						lastSuccessAtIso: nowIso,
					},
				},
			);
			lastBackoffDelayMs = pullIntervalMs;

			return {
				ok: true,
				pagesFetched,
				upsertedCount: totalUpserted,
				tombstonesCount: totalTombstones,
				lastSyncedSeqId: syncState.lastSyncedSeqId,
				latestServerSeqId: syncState.latestServerSeqId,
				hasMore: nextCursor !== null,
				status: getStatus(),
			};
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			const nextFailures = syncState.consecutiveFailures + 1;
			lastBackoffDelayMs = computeBackoffDelayMs({
				consecutiveFailures: nextFailures,
				baseIntervalMs: pullIntervalMs,
				minBackoffMs,
				maxBackoffMs,
				jitterRatio: options.jitterRatio !== undefined ? Number(options.jitterRatio) : 0.15,
				randomFn: options.randomFn,
			});
			persistSyncState({
				consecutiveFailures: nextFailures,
				lastPullAtIso: new Date().toISOString(),
				lastError: msg,
			});
			logger.warn("Branch cache sync_change_log pull failed", { error: msg, failures: nextFailures });
			return {
				ok: false,
				error: msg,
				nextRetryDelayMs: lastBackoffDelayMs,
				status: getStatus(),
			};
		} finally {
			if (entitiesCacheDirty) {
				if (deferPersistAcrossPulls) {
					scheduleEntitiesCacheFlush();
				} else {
					flushEntitiesCacheNow();
				}
			}
			isPulling = false;
			activeAbortController = null;
		}
	}

	async function syncTick(overrides = {}) {
		const nowMs = Number(overrides.nowMs) || Date.now();
		const ttlAlert = monitorLeaseTtl(nowMs);
		let leaseSyncResult = null;
		const leaseStatus = leaseDaemon.getLeaseStatus(nowMs);
		if (ttlAlert.needsRefresh || leaseStatus.pendingSettlementsCount > 0) {
			leaseSyncResult = await leaseDaemon.onWanRecovered(overrides);
		}
		const pullResult = await pullDeltaOnce(overrides);
		const postTtlAlert = monitorLeaseTtl(Number(overrides.nowMs) || Date.now());

		return {
			ok: pullResult.ok,
			pullResult,
			leaseSyncResult,
			ttlAlert: postTtlAlert,
			status: getStatus(),
		};
	}

	function scheduleNextTick(delayMs) {
		if (!loopRunning) return;
		if (loopTimer) {
			clearTimeout(loopTimer);
			loopTimer = null;
		}
		loopTimer = setTimeout(async () => {
			if (!loopRunning) return;
			const res = await syncTick();
			if (!loopRunning) return;
			const nextDelay = res.ok ? pullIntervalMs : (res.pullResult?.nextRetryDelayMs || pullIntervalMs);
			scheduleNextTick(nextDelay);
		}, Math.max(10, Math.trunc(delayMs)));
		if (typeof loopTimer.unref === "function") loopTimer.unref();
	}

	function start() {
		if (loopRunning) return;
		loopRunning = true;
		scheduleNextTick(pullIntervalMs);
	}

	function stop() {
		loopRunning = false;
		if (loopTimer) {
			clearTimeout(loopTimer);
			loopTimer = null;
		}
		if (activeAbortController) {
			activeAbortController.abort(new Error("BRANCH_CACHE_NODE_STOPPED"));
			activeAbortController = null;
		}
		flushEntitiesCacheNow();
		leaseDaemon.stop();
	}

	function getCachedEntity(entityKind, entityId, scopeOverrides = {}) {
		const scope = resolveTenantScope(scopeOverrides);
		const key = buildScopedCacheKey(scope.orgId, scope.clinicId, entityKind, entityId);
		const entry = entitiesCache.entries[key];
		if (!entry) return null;
		accessSeq += 1;
		entry.lastAccessedAtMs = Date.now();
		entry.lastAccessedSeq = accessSeq;
		return entry.data || null;
	}

	function getStatus(nowMs = Date.now()) {
		const leaseStatus = leaseDaemon.getLeaseStatus(nowMs);
		const ttlAlert = {
			leaseHealth:
				leaseStatus.status === "overdraft_reconciliation"
					? "overdraft_reconciliation"
					: leaseStatus.status === "no_lease"
						? "no_lease"
						: leaseStatus.status === "expired" || leaseStatus.remainingMs <= 0
							? "expired"
							: leaseStatus.remainingMs <= leaseWarningThresholdMs
								? "expiring_soon"
								: "healthy",
			remainingMs: leaseStatus.remainingMs,
			expiresAtIso: leaseStatus.expiresAtIso,
		};

		return {
			running: loopRunning,
			isPulling,
			cacheDir,
			syncStatePath,
			entitiesCachePath,
			cacheEncryptedAtRest,
			cacheEncryptionError,
			cacheWritesCount,
			cachedEntitiesCount: Object.keys(entitiesCache.entries).length,
			replication: {
				...syncState,
				nextScheduledDelayMs: lastBackoffDelayMs,
			},
			lease: leaseStatus,
			ttlAlert,
		};
	}

	return {
		start,
		stop,
		syncTick,
		issueReplicationToken,
		pullDeltaOnce,
		monitorLeaseTtl,
		flushEntitiesCacheNow,
		getCachedEntity,
		getStatus,
		refreshLease: leaseDaemon.refreshLease,
		consumeOfflineEscrow: leaseDaemon.consumeOfflineEscrow,
		settlePendingOnReconnect: leaseDaemon.settlePendingOnReconnect,
		onWanRecovered: leaseDaemon.onWanRecovered,
		getLeaseStatus: leaseDaemon.getLeaseStatus,
	};
}

module.exports = {
	ENTITIES_CACHE_MAGIC,
	SYNC_REPLICATION_SECRET_HEADER,
	SYNC_REPLICATION_TOKEN_ISSUE_PATH,
	ACTIVE_CLINICAL_ENTITY_KINDS,
	DEFAULT_PULL_INTERVAL_MS,
	DEFAULT_PULL_PAGE_LIMIT,
	DEFAULT_LEASE_WARNING_THRESHOLD_MS,
	DEFAULT_MAX_OFFLINE_DAYS,
	DEFAULT_MAX_CACHE_FILE_BYTES,
	DEFAULT_PERSIST_DEBOUNCE_MS,
	DEFAULT_LEASE_REFRESH_INTERVAL_MS,
	DEFAULT_MAX_LEASE_TTL_MS,
	toSafeKopecksInt,
	createBranchCacheNodeDaemon,
};
