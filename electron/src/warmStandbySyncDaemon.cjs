"use strict";

/**
 * DENTE Dental CRM — Warm LAN Standby Sync & Failover Promote Daemon (HYB-GAP-4 / HYB-03)
 *
 * Runs on a designated secondary clinic PC (`nodeRole = "warm_standby"`) with NO active write-PG18:
 * - Periodically (15-30 min) streams encrypted `DENTETB2` snapshots + incremental `DENTEMV1` deltas
 *   from the clinic Primary PC (`https://dente.local:4443` / `*.lan.dentecrm.ru:4443`).
 * - Enforces HDD throttling (`<= 15 MB/s` via `TokenBucketThrottleTransform`) and RAM/priority
 *   arbitration via `ElectronResourceLeaseArbitrator` (immediately pauses/aborts when KKT or CBCT runs).
 * - Persists state atomically (`writeJsonDurableSync`) and files via `.tmp -> fsync -> rename`.
 * - Implements `promoteToMainHost()` with monotonic `fencingEpoch += 1` to prevent split-brain
 *   if the old primary PC later comes back online.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const {
	DEFAULT_HDD_THROTTLE_BPS,
	ElectronResourceLeaseArbitrator,
	TokenBucketThrottleTransform,
	readJsonDurableSync,
	writeJsonDurableSync,
} = require("./zeroBrickFleetGuard.cjs");
const { saveWorkstationLocalConfig } = require("./workstationIdentityBridge.cjs");

const logger = createDesktopLogger("WarmStandbySyncDaemon");

const DEFAULT_STANDBY_SYNC_INTERVAL_MS = 15 * 60_000;
const MIN_STANDBY_SYNC_INTERVAL_MS = 5 * 60_000;
const MAX_STANDBY_SYNC_INTERVAL_MS = 30 * 60_000;
const STANDBY_LEASE_RAM_MB = 48;
const DENTETB2_MAGIC_PREFIX = "DENTETB2";

function resolveStandbyDir(userDataDir) {
	if (!userDataDir || typeof userDataDir !== "string") {
		throw new Error("userDataDir is required for WarmStandbySyncDaemon");
	}
	return path.join(path.resolve(userDataDir), "warm-standby");
}

function buildInitialStandbyState(primaryServerUrl = null) {
	return {
		version: 1,
		roleStatus: "standby_idle",
		primaryServerUrl: primaryServerUrl ? String(primaryServerUrl).replace(/\/+$/, "") : null,
		fencingEpoch: 1,
		lastSeqId: 0,
		lastSnapshotPath: null,
		lastSnapshotSha256: null,
		lastSnapshotBytes: 0,
		lastSnapshotAtIso: null,
		lastMediaVaultSyncAtIso: null,
		mediaChunksSynced: 0,
		primaryReachable: false,
		consecutivePrimaryFailures: 0,
		primaryUnreachableSinceIso: null,
		promotedAtIso: null,
		promoteReason: null,
		lastError: null,
		updatedAtIso: new Date().toISOString(),
	};
}

function checkFencingEpochConflict(localEpoch, peerEpoch) {
	const local = Number.isInteger(localEpoch) ? localEpoch : 1;
	const peer = Number.isInteger(peerEpoch) ? peerEpoch : 1;
	if (peer > local) {
		return {
			fenced: true,
			action: "standby_reconcile",
			code: "SPLIT_BRAIN_FENCED",
			localEpoch: local,
			peerEpoch: peer,
		};
	}
	return {
		fenced: false,
		action: "continue",
		code: "EPOCH_OK",
		localEpoch: local,
		peerEpoch: peer,
	};
}

function toNodeReadable(body) {
	if (!body) return Readable.from([]);
	if (typeof body.pipe === "function") return body;
	if (typeof body.getReader === "function") {
		return Readable.fromWeb(body);
	}
	if (Buffer.isBuffer(body) || typeof body === "string" || body instanceof Uint8Array) {
		return Readable.from([Buffer.from(body)]);
	}
	return Readable.from([]);
}

async function computeFileSha256Stream(filePath) {
	const hash = crypto.createHash("sha256");
	await new Promise((resolve, reject) => {
		const rs = fs.createReadStream(filePath);
		rs.on("data", (chunk) => hash.update(chunk));
		rs.on("error", reject);
		rs.on("end", resolve);
	});
	return hash.digest("hex");
}

async function streamToAtomicFile({ readable, targetPath, throttleBytesPerSec, signal }) {
	await fsp.mkdir(path.dirname(targetPath), { recursive: true });
	const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
	const hash = crypto.createHash("sha256");
	const throttle = new TokenBucketThrottleTransform({
		bytesPerSec: Math.min(DEFAULT_HDD_THROTTLE_BPS, Math.max(64 * 1024, throttleBytesPerSec || DEFAULT_HDD_THROTTLE_BPS)),
	});
	let totalBytes = 0;

	const writeStream = fs.createWriteStream(tmpPath, { mode: 0o600 });
	throttle.on("data", (chunk) => {
		totalBytes += chunk.length;
		hash.update(chunk);
	});

	try {
		await pipeline(readable, throttle, writeStream, ...(signal ? [{ signal }] : []));
		const fd = await fsp.open(tmpPath, "r+");
		try {
			await fd.sync();
		} finally {
			await fd.close();
		}
		await fsp.rename(tmpPath, targetPath);
		return {
			bytes: totalBytes,
			sha256: hash.digest("hex"),
			targetPath,
		};
	} catch (err) {
		try {
			if (fs.existsSync(tmpPath)) {
				await fsp.unlink(tmpPath);
			}
		} catch (cleanupErr) {
			logger.warn("Failed to remove partial warm standby temp file", {
				tmpPath,
				error: cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr),
			});
		}
		throw err;
	}
}

function createWarmStandbySyncDaemon(options = {}) {
	const standbyDir = resolveStandbyDir(options.userDataDir);
	const statePath = path.join(standbyDir, "state.json");
	const mediaDir = path.join(standbyDir, "media-vault");
	const snapshotPath = path.join(standbyDir, "latest.dentetb2");

	const resourceArbitrator = options.resourceArbitrator || new ElectronResourceLeaseArbitrator();
	const diskSentinel = options.diskSentinel || null;
	const fetchFn = options.fetchFn || globalThis.fetch;
	const throttleBytesPerSec = Math.min(
		DEFAULT_HDD_THROTTLE_BPS,
		Number(options.throttleBytesPerSec) || DEFAULT_HDD_THROTTLE_BPS,
	);
	const intervalMs = options.allowShortIntervalForTest
		? Math.max(50, Number(options.intervalMs) || DEFAULT_STANDBY_SYNC_INTERVAL_MS)
		: Math.min(
				MAX_STANDBY_SYNC_INTERVAL_MS,
				Math.max(MIN_STANDBY_SYNC_INTERVAL_MS, Number(options.intervalMs) || DEFAULT_STANDBY_SYNC_INTERVAL_MS),
			);

	const getPrimaryServerUrl = () => {
		const raw = typeof options.primaryServerUrl === "function" ? options.primaryServerUrl() : options.primaryServerUrl;
		return raw ? String(raw).replace(/\/+$/, "") : null;
	};
	const getAuthToken = () => {
		const raw = typeof options.authToken === "function" ? options.authToken() : options.authToken;
		return typeof raw === "string" ? raw.trim() : "";
	};

	let state = readJsonDurableSync(statePath) || buildInitialStandbyState(getPrimaryServerUrl());
	let timer = null;
	let isSyncing = false;
	let activeAbortController = null;

	function persistState(patch) {
		state = {
			...state,
			...patch,
			updatedAtIso: new Date().toISOString(),
		};
		writeJsonDurableSync(statePath, state);
		if (typeof options.onStatusChange === "function") {
			try {
				options.onStatusChange(getStatus());
			} catch (err) {
				logger.warn("Warm standby status listener threw", {
					error: err instanceof Error ? err.message : String(err),
				});
			}
		}
		return state;
	}

	function getStatus() {
		const hasSnapshotOnDisk = Boolean(state.lastSnapshotPath && fs.existsSync(state.lastSnapshotPath));
		return {
			...state,
			standbyDir,
			statePath,
			running: Boolean(timer),
			isSyncing,
			throttleBytesPerSec,
			intervalMs,
			canPromote: hasSnapshotOnDisk && state.roleStatus !== "promoted_main_host",
		};
	}

	function buildAuthHeaders() {
		const headers = { "x-dente-standby-epoch": String(state.fencingEpoch) };
		const token = getAuthToken();
		if (token) headers.Authorization = `Bearer ${token}`;
		return headers;
	}

	async function syncOnce(overrides = {}) {
		if (isSyncing) {
			return { ok: false, skipped: true, reason: "sync_already_in_progress", status: getStatus() };
		}
		if (state.roleStatus === "promoted_main_host") {
			return { ok: false, skipped: true, reason: "already_promoted_main_host", status: getStatus() };
		}

		const primaryUrl = (overrides.primaryServerUrl || getPrimaryServerUrl() || state.primaryServerUrl || "").replace(/\/+$/, "");
		if (!primaryUrl) {
			persistState({ roleStatus: "standby_idle", lastError: "primary_server_url_missing" });
			return { ok: false, reason: "primary_server_url_missing", status: getStatus() };
		}

		if (diskSentinel && typeof diskSentinel.shouldPauseHeavyTasks === "function" && diskSentinel.shouldPauseHeavyTasks()) {
			persistState({ roleStatus: "paused_low_disk", lastError: "low_disk_space" });
			return { ok: false, paused: true, reason: "low_disk_space", status: getStatus() };
		}

		const abortController = new AbortController();
		let evictedByHigherPriority = false;
		const lease = resourceArbitrator.acquire({
			workload: "backup_vault",
			holderId: "warm_standby_sync",
			requestedRamMb: STANDBY_LEASE_RAM_MB,
			ttlMs: 10 * 60_000,
			onEvict: () => {
				evictedByHigherPriority = true;
				abortController.abort(new Error("PREEMPTED_BY_PRIORITY_WORKLOAD"));
			},
		});

		if (!lease.granted) {
			persistState({ roleStatus: "paused_for_priority_workload", lastError: lease.reason });
			return { ok: false, paused: true, reason: lease.reason, status: getStatus() };
		}

		isSyncing = true;
		activeAbortController = abortController;
		persistState({ roleStatus: "syncing", primaryServerUrl: primaryUrl, lastError: null });

		try {
			const headers = buildAuthHeaders();
			const snapEndpoint = overrides.snapshotEndpoint || `${primaryUrl}/api/backup/snapshot`;
			const snapRes = await fetchFn(snapEndpoint, {
				method: "GET",
				headers,
				signal: abortController.signal,
			});

			const peerEpochHeader = snapRes.headers?.get?.("x-dente-fencing-epoch");
			if (peerEpochHeader) {
				const peerEpoch = Number.parseInt(peerEpochHeader, 10);
				const epochCheck = checkFencingEpochConflict(state.fencingEpoch, peerEpoch);
				if (epochCheck.fenced) {
					persistState({ fencingEpoch: peerEpoch });
				}
			}

			if (!snapRes.ok) {
				throw new Error(`Snapshot pull failed: HTTP ${snapRes.status}`);
			}

			const expectedSha256 = snapRes.headers?.get?.("x-dente-snapshot-sha256")?.trim().toLowerCase() || null;
			const streamed = await streamToAtomicFile({
				readable: toNodeReadable(snapRes.body),
				targetPath: snapshotPath,
				throttleBytesPerSec,
				signal: abortController.signal,
			});

			if (streamed.bytes < DENTETB2_MAGIC_PREFIX.length) {
				throw new Error("Invalid DENTETB2 snapshot payload: file too small");
			}
			if (expectedSha256 && streamed.sha256 !== expectedSha256) {
				await fsp.unlink(snapshotPath).catch((err) => {
					logger.warn("Failed to remove corrupted snapshot after SHA-256 mismatch", {
						error: err instanceof Error ? err.message : String(err),
					});
				});
				throw new Error(`DENTETB2 SHA-256 mismatch (expected ${expectedSha256}, got ${streamed.sha256})`);
			}

			// Pull incremental DENTEMV1 media vault delta manifest & chunks
			let mediaChunksSynced = state.mediaChunksSynced;
			let nextSeqId = state.lastSeqId;
			const deltaEndpoint =
				overrides.mediaDeltaEndpoint ||
				`${primaryUrl}/api/backup/media-vault/delta?sinceSeq=${encodeURIComponent(String(state.lastSeqId))}`;
			let mediaSyncedAtIso = state.lastMediaVaultSyncAtIso;
			try {
				const deltaRes = await fetchFn(deltaEndpoint, {
					method: "GET",
					headers,
					signal: abortController.signal,
				});
				if (deltaRes.ok) {
					const deltaJson = await deltaRes.json();
					const items = Array.isArray(deltaJson?.items) ? deltaJson.items : [];
					for (const item of items) {
						if (!item || typeof item.sha256 !== "string" || !/^[a-f0-9]{16,64}$/i.test(item.sha256)) continue;
						const chunkTarget = path.join(mediaDir, `${item.sha256.toLowerCase()}.dentemv1`);
						if (fs.existsSync(chunkTarget)) continue;
						const chunkUrl =
							typeof item.downloadUrl === "string" && item.downloadUrl
								? item.downloadUrl
								: `${primaryUrl}/api/backup/media-vault/chunks/${encodeURIComponent(item.sha256)}`;
						const chunkRes = await fetchFn(chunkUrl, {
							method: "GET",
							headers,
							signal: abortController.signal,
						});
						if (!chunkRes.ok) {
							throw new Error(`DENTEMV1 chunk ${item.sha256} failed: HTTP ${chunkRes.status}`);
						}
						await streamToAtomicFile({
							readable: toNodeReadable(chunkRes.body),
							targetPath: chunkTarget,
							throttleBytesPerSec,
							signal: abortController.signal,
						});
						mediaChunksSynced += 1;
					}
					if (Number.isInteger(deltaJson?.nextSeqId) && deltaJson.nextSeqId >= nextSeqId) {
						nextSeqId = deltaJson.nextSeqId;
					}
					mediaSyncedAtIso = new Date().toISOString();
				}
			} catch (mediaErr) {
				if (evictedByHigherPriority || abortController.signal.aborted) {
					throw mediaErr;
				}
				logger.warn("Incremental DENTEMV1 delta pull deferred", {
					error: mediaErr instanceof Error ? mediaErr.message : String(mediaErr),
				});
			}

			persistState({
				roleStatus: "standby_idle",
				lastSnapshotPath: snapshotPath,
				lastSnapshotSha256: streamed.sha256,
				lastSnapshotBytes: streamed.bytes,
				lastSnapshotAtIso: new Date().toISOString(),
				lastMediaVaultSyncAtIso: mediaSyncedAtIso,
				mediaChunksSynced,
				lastSeqId: nextSeqId,
				primaryReachable: true,
				consecutivePrimaryFailures: 0,
				primaryUnreachableSinceIso: null,
				lastError: null,
			});

			return {
				ok: true,
				snapshotBytes: streamed.bytes,
				snapshotSha256: streamed.sha256,
				mediaChunksSynced,
				lastSeqId: nextSeqId,
				status: getStatus(),
			};
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			if (evictedByHigherPriority) {
				persistState({
					roleStatus: "paused_for_priority_workload",
					lastError: "preempted_by_priority_workload",
				});
				return { ok: false, paused: true, reason: "preempted_by_priority_workload", status: getStatus() };
			}
			const failures = state.consecutivePrimaryFailures + 1;
			persistState({
				roleStatus: "error",
				primaryReachable: false,
				consecutivePrimaryFailures: failures,
				primaryUnreachableSinceIso: state.primaryUnreachableSinceIso || new Date().toISOString(),
				lastError: msg,
			});
			logger.warn("Warm LAN standby sync cycle failed", { error: msg, failures });
			return { ok: false, error: msg, status: getStatus() };
		} finally {
			isSyncing = false;
			activeAbortController = null;
			resourceArbitrator.release(lease.leaseId);
		}
	}

	async function promoteToMainHost(promoteOptions = {}) {
		if (!state.lastSnapshotPath || !fs.existsSync(state.lastSnapshotPath)) {
			return {
				ok: false,
				code: "NO_VALID_STANDBY_SNAPSHOT",
				error: "Нет локальной резервной копии DENTETB2 для аварийного переключения.",
			};
		}

		const actualSha = await computeFileSha256Stream(state.lastSnapshotPath);
		if (state.lastSnapshotSha256 && actualSha !== state.lastSnapshotSha256) {
			return {
				ok: false,
				code: "STANDBY_SNAPSHOT_CORRUPTED",
				error: "Контрольная сумма резервной копии DENTETB2 не совпадает — переключение заблокировано.",
			};
		}

		stop();
		const nextEpoch = (Number.isInteger(state.fencingEpoch) ? state.fencingEpoch : 1) + 1;
		const promoteReason = String(promoteOptions.reason || "primary_host_unavailable");
		const promotedAtIso = new Date().toISOString();

		const saveConfigFn = promoteOptions.saveWorkstationConfigFn || saveWorkstationLocalConfig;
		const savedConfig = await saveConfigFn(
			{
				nodeRole: "server_host",
				fencingEpoch: nextEpoch,
				clinicServerUrl: null,
			},
			{ userDataDir: options.userDataDir },
		);

		let restoreResult = null;
		if (typeof promoteOptions.restoreSnapshotFn === "function") {
			restoreResult = await promoteOptions.restoreSnapshotFn({
				snapshotPath: state.lastSnapshotPath,
				snapshotSha256: actualSha,
				mediaDir,
				fencingEpoch: nextEpoch,
			});
		}

		let serverHostResult = null;
		if (typeof promoteOptions.startServerHostFn === "function") {
			serverHostResult = await promoteOptions.startServerHostFn({
				nodeRole: "server_host",
				fencingEpoch: nextEpoch,
				userDataDir: options.userDataDir,
			});
		}

		persistState({
			roleStatus: "promoted_main_host",
			fencingEpoch: nextEpoch,
			promotedAtIso,
			promoteReason,
			lastError: null,
		});

		logger.info("Warm LAN Standby promoted to Main Host", {
			fencingEpoch: nextEpoch,
			snapshotPath: state.lastSnapshotPath,
			promoteReason,
		});

		return {
			ok: true,
			fencingEpoch: nextEpoch,
			previousEpoch: nextEpoch - 1,
			snapshotPath: state.lastSnapshotPath,
			snapshotSha256: actualSha,
			workstationConfig: savedConfig?.config || null,
			restoreResult,
			serverHostResult,
			status: getStatus(),
		};
	}

	function start() {
		if (timer) return;
		timer = setInterval(() => {
			void syncOnce();
		}, intervalMs);
		if (typeof timer.unref === "function") timer.unref();
	}

	function stop() {
		if (timer) {
			clearInterval(timer);
			timer = null;
		}
		if (activeAbortController) {
			activeAbortController.abort(new Error("WARM_STANDBY_DAEMON_STOPPED"));
			activeAbortController = null;
		}
	}

	return {
		start,
		stop,
		syncOnce,
		promoteToMainHost,
		getStatus,
		checkFencingEpochConflict: (peerEpoch) => checkFencingEpochConflict(state.fencingEpoch, peerEpoch),
	};
}

module.exports = {
	DEFAULT_STANDBY_SYNC_INTERVAL_MS,
	MIN_STANDBY_SYNC_INTERVAL_MS,
	MAX_STANDBY_SYNC_INTERVAL_MS,
	STANDBY_LEASE_RAM_MB,
	checkFencingEpochConflict,
	createWarmStandbySyncDaemon,
};
