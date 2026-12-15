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
	readJsonDurableSync,
	writeJsonDurableSync,
} = require("../zeroBrickFleetGuard.cjs");
const { computeBackoffDelayMs } = require("./warmLanStandbyDaemon.cjs");

const logger = createDesktopLogger("BranchCacheNodeDaemon");

const DEFAULT_PULL_INTERVAL_MS = 15_000;
const DEFAULT_PULL_PAGE_LIMIT = 200;
const DEFAULT_MAX_PAGES_PER_TICK = 10;
const DEFAULT_LEASE_WARNING_THRESHOLD_MS = 30 * 60_000;
const DEFAULT_MAX_OFFLINE_DAYS = 30;
const DEFAULT_MAX_CACHED_ENTITIES = 5_000;
const DEFAULT_HTTP_TIMEOUT_MS = 10_000;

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
		version: 1,
		lastSyncedSeqId: 0,
		latestServerSeqId: 0,
		requiresFullSnapshot: false,
		replicatedChangesCount: 0,
		tombstonesAppliedCount: 0,
		consecutiveFailures: 0,
		lastPullAtIso: null,
		lastSuccessAtIso: null,
		lastError: null,
		updatedAtIso: new Date().toISOString(),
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

	const leaseDaemon = createBranchCacheLeaseDaemon(options);

	const getCloudApiBaseUrl = () => {
		const raw = resolveOptionalValue(options.cloudApiBaseUrl);
		return raw ? String(raw).replace(/\/+$/, "") : "";
	};
	const getAuthToken = () => {
		const raw = resolveOptionalValue(options.authToken);
		return typeof raw === "string" ? raw.trim() : "";
	};

	let syncState = readJsonDurableSync(syncStatePath) || buildInitialSyncState();
	let entitiesCache = readJsonDurableSync(entitiesCachePath) || buildInitialEntitiesCache();
	if (!entitiesCache.entries || typeof entitiesCache.entries !== "object") {
		entitiesCache = buildInitialEntitiesCache();
	}

	let loopTimer = null;
	let loopRunning = false;
	let isPulling = false;
	let activeAbortController = null;
	let lastBackoffDelayMs = pullIntervalMs;

	function persistSyncState(patch) {
		syncState = {
			...syncState,
			...patch,
			updatedAtIso: new Date().toISOString(),
		};
		writeJsonDurableSync(syncStatePath, syncState);
		return syncState;
	}

	function persistEntitiesCache() {
		const keys = Object.keys(entitiesCache.entries);
		if (keys.length > maxCachedEntities) {
			const excess = keys.length - maxCachedEntities;
			for (let i = 0; i < excess; i += 1) {
				const oldestKey = keys[i];
				if (oldestKey) {
					delete entitiesCache.entries[oldestKey];
				}
			}
		}
		entitiesCache.updatedAtIso = new Date().toISOString();
		writeJsonDurableSync(entitiesCachePath, entitiesCache);
	}

	function applyPullPayloadToCache(payload) {
		let upserted = 0;
		let deleted = 0;

		for (const [field, entityKind] of ENTITY_COLLECTION_MAP) {
			const rows = payload?.[field];
			if (!Array.isArray(rows)) continue;
			for (const row of rows) {
				if (!row || typeof row !== "object" || typeof row.id !== "string" || !row.id) continue;
				const cacheKey = `${entityKind}:${row.id}`;
				entitiesCache.entries[cacheKey] = {
					entityKind,
					entityId: row.id,
					data: row,
					syncedAtIso: new Date().toISOString(),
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
			const cacheKey = `${kind}:${entityId}`;
			if (Object.prototype.hasOwnProperty.call(entitiesCache.entries, cacheKey)) {
				delete entitiesCache.entries[cacheKey];
			}
			// Also remove alias key if odontogram_state vs tooth_state
			if (kind === "tooth_state") {
				delete entitiesCache.entries[`odontogram_state:${entityId}`];
			} else if (kind === "patient_invoice") {
				delete entitiesCache.entries[`invoice:${entityId}`];
			}
			deleted += 1;
		}

		if (upserted > 0 || deleted > 0) {
			persistEntitiesCache();
		}

		return { upserted, deleted };
	}

	function isLocalCursorStaleForFullSnapshot(nowMs = Date.now()) {
		if (!syncState.lastSuccessAtIso || syncState.lastSyncedSeqId <= 0) {
			return false;
		}
		const lastSuccessMs = Date.parse(syncState.lastSuccessAtIso);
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
		let sinceSeq = syncState.lastSyncedSeqId;
		let requiresFullSnapshot = syncState.requiresFullSnapshot;

		if (isLocalCursorStaleForFullSnapshot(nowMs)) {
			sinceSeq = 0;
			requiresFullSnapshot = true;
			persistSyncState({
				lastSyncedSeqId: 0,
				latestServerSeqId: 0,
				requiresFullSnapshot: true,
			});
			logger.warn("Branch cache exceeded max offline window; resetting cursor for full snapshot", {
				maxOfflineDays,
			});
		}

		const controller = new AbortController();
		activeAbortController = controller;
		isPulling = true;

		let pagesFetched = 0;
		let totalUpserted = 0;
		let totalTombstones = 0;
		let nextCursor = null;
		let latestSeqId = sinceSeq === 0 ? 0 : syncState.latestServerSeqId;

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
				const token = overrides.authToken || getAuthToken();
				if (token) headers.Authorization = `Bearer ${token}`;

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
					persistSyncState({
						lastSyncedSeqId: 0,
						latestServerSeqId: 0,
						requiresFullSnapshot: true,
						lastPullAtIso: new Date(nowMs).toISOString(),
						lastError: "CURSOR_PRUNED_FULL_SNAPSHOT_REQUIRED",
					});
					logger.warn("Server signaled 410 cursor pruned; switching branch node to full snapshot", {
						previousSeq: syncState.lastSyncedSeqId,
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
				}
				const applied = applyPullPayloadToCache(payload);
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

			const completedFullSnapshot = requiresFullSnapshot && nextCursor === null;
			const nowIso = new Date().toISOString();
			persistSyncState({
				lastSyncedSeqId: Math.max(sinceSeq, latestSeqId > 0 && nextCursor === null ? latestSeqId : sinceSeq),
				latestServerSeqId: latestSeqId,
				requiresFullSnapshot: completedFullSnapshot ? false : requiresFullSnapshot,
				replicatedChangesCount: syncState.replicatedChangesCount + totalUpserted,
				tombstonesAppliedCount: syncState.tombstonesAppliedCount + totalTombstones,
				consecutiveFailures: 0,
				lastPullAtIso: nowIso,
				lastSuccessAtIso: nowIso,
				lastError: null,
			});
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
		leaseDaemon.stop();
	}

	function getCachedEntity(entityKind, entityId) {
		const key = `${entityKind}:${entityId}`;
		return entitiesCache.entries[key]?.data || null;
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
		pullDeltaOnce,
		monitorLeaseTtl,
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
	DEFAULT_PULL_INTERVAL_MS,
	DEFAULT_PULL_PAGE_LIMIT,
	DEFAULT_LEASE_WARNING_THRESHOLD_MS,
	DEFAULT_MAX_OFFLINE_DAYS,
	DEFAULT_LEASE_REFRESH_INTERVAL_MS,
	DEFAULT_MAX_LEASE_TTL_MS,
	toSafeKopecksInt,
	createBranchCacheNodeDaemon,
};
