/**
 * DENTE Dental CRM — Zero-Brick Fleet Upgrade Guard, Durable State I/O,
 * A/B Slot Boot Watchdog, Shadow Dry-Run & Resource/HDD Throttling (Horizon-V3F2).
 */

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { Transform } = require("node:stream");
const { setTimeout: delay } = require("node:timers/promises");
const { createDesktopLogger } = require("./desktopLogger.cjs");

const logger = createDesktopLogger("ZeroBrickFleetGuard");

const DEFAULT_MIN_DISK_FLOOR_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB
const DEFAULT_HDD_THROTTLE_BPS = 15 * 1024 * 1024; // 15 MB/s

function sanitizeJsonError(err) {
	return err instanceof Error ? err.message : String(err);
}

/**
 * Atomically writes JSON synchronously using open -> write -> fsync -> close -> rename
 * so power loss during Electron updater state transitions never produces 0-byte JSON.
 */
function writeJsonDurableSync(filePath, data) {
	const dir = path.dirname(filePath);
	fs.mkdirSync(dir, { recursive: true });
	const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
	const payload = `${JSON.stringify(data, null, 2)}\n`;
	let fd = null;
	try {
		fd = fs.openSync(tmpPath, "w", 0o600);
		fs.writeSync(fd, payload, 0, "utf8");
		fs.fsyncSync(fd);
		fs.closeSync(fd);
		fd = null;
		fs.renameSync(tmpPath, filePath);
	} catch (err) {
		if (fd !== null) {
			try {
				fs.closeSync(fd);
			} catch (closeErr) {
				logger.warn("Failed to close temp fd during rollback", { error: sanitizeJsonError(closeErr) });
			}
		}
		if (fs.existsSync(tmpPath)) {
			try {
				fs.unlinkSync(tmpPath);
			} catch (unlinkErr) {
				logger.warn("Failed to cleanup orphaned tmp file", { tmpPath, error: sanitizeJsonError(unlinkErr) });
			}
		}
		throw err;
	}
}

async function writeJsonDurableAsync(filePath, data) {
	const dir = path.dirname(filePath);
	await fsp.mkdir(dir, { recursive: true });
	const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
	const payload = `${JSON.stringify(data, null, 2)}\n`;
	let handle = null;
	try {
		handle = await fsp.open(tmpPath, "w", 0o600);
		await handle.writeFile(payload, "utf8");
		await handle.sync();
		await handle.close();
		handle = null;
		await fsp.rename(tmpPath, filePath);
	} catch (err) {
		if (handle !== null) {
			try {
				await handle.close();
			} catch (closeErr) {
				logger.warn("Failed to close async file handle", { error: sanitizeJsonError(closeErr) });
			}
		}
		try {
			await fsp.unlink(tmpPath);
		} catch (unlinkErr) {
			logger.debug("No orphaned tmp file to unlink", { tmpPath, error: sanitizeJsonError(unlinkErr) });
		}
		throw err;
	}
}

function readJsonDurableSync(filePath) {
	if (!filePath || !fs.existsSync(filePath)) return null;
	try {
		const raw = fs.readFileSync(filePath, "utf8");
		const parsed = JSON.parse(raw);
		return parsed && typeof parsed === "object" ? parsed : null;
	} catch (err) {
		logger.warn("Corrupt or unreadable durable JSON state", {
			filePath,
			error: sanitizeJsonError(err),
		});
		return null;
	}
}

/**
 * Checks disk headroom against max(2 GiB, 3 * pgdataSizeBytes) via fs.promises.statfs.
 */
async function checkDiskFreeSpaceGuard({
	targetDir,
	pgdataSizeBytes = 0,
	minFloorBytes = DEFAULT_MIN_DISK_FLOOR_BYTES,
	statfsFn = null,
}) {
	const statReader = statfsFn || fsp.statfs;
	const stat = await statReader(targetDir);
	const bsize = Number(stat.bsize) || 4096;
	const availBlocks = Number(stat.bavail ?? stat.bfree ?? 0);
	const freeBytes = Math.max(0, bsize * availBlocks);
	const requiredFreeBytes = Math.max(minFloorBytes, Math.max(0, pgdataSizeBytes) * 3);
	const ok = freeBytes >= requiredFreeBytes;
	return {
		ok,
		freeBytes,
		requiredFreeBytes,
		pgdataSizeBytes,
		reason: ok
			? "sufficient_disk_space"
			: `Insufficient free disk space: ${freeBytes} bytes available < ${requiredFreeBytes} required`,
	};
}

/**
 * Evaluates UpdateSafetyGate before allowing slot switch or schema migration.
 */
function evaluateUpdateSafetyGate({
	freeDiskBytes,
	pgdataSizeBytes = 0,
	minFloorBytes = DEFAULT_MIN_DISK_FLOOR_BYTES,
	activeFiscalSagasCount = 0,
	activeKktPrintsCount = 0,
	activeOfflineLeasesCount = 0,
	targetVersion,
	quarantinedVersions = [],
}) {
	if (Array.isArray(quarantinedVersions) && quarantinedVersions.includes(targetVersion)) {
		return {
			allowed: false,
			code: "VERSION_QUARANTINED",
			reason: `Target version ${targetVersion} is quarantined after a previous failed boot`,
		};
	}
	if (activeFiscalSagasCount > 0) {
		return {
			allowed: false,
			code: "ACTIVE_FISCAL_SAGA_IN_FLIGHT",
			reason: `Blocked upgrade while ${activeFiscalSagasCount} fiscal saga(s) are pending`,
		};
	}
	if (activeKktPrintsCount > 0) {
		return {
			allowed: false,
			code: "ACTIVE_KKT_PRINT_IN_FLIGHT",
			reason: `Blocked upgrade while ${activeKktPrintsCount} KKT receipt(s) are printing`,
		};
	}
	const requiredFreeBytes = Math.max(minFloorBytes, Math.max(0, pgdataSizeBytes) * 3);
	if (freeDiskBytes < requiredFreeBytes) {
		return {
			allowed: false,
			code: "INSUFFICIENT_DISK_SPACE",
			reason: `Need at least ${requiredFreeBytes} free bytes, only ${freeBytesLabel(freeDiskBytes)} available`,
			requiredFreeBytes,
		};
	}
	return {
		allowed: true,
		code: "GATE_OPEN",
		reason:
			activeOfflineLeasesCount > 0
				? "Gate open (note: active offline leases will preserve WAL state)"
				: "All pre-upgrade safety gates passed",
		requiredFreeBytes,
	};
}

function freeBytesLabel(bytes) {
	return `${Math.round((Number(bytes) || 0) / (1024 * 1024))} MiB`;
}

/**
 * Executes a disposable shadow pre-migration dry-run in an isolated directory
 * so a broken SQL migration fails safely BEFORE touching production PGDATA.
 */
async function runShadowPreMigrationDryRun({
	shadowWorkDir,
	backupSnapshotPath,
	applyShadowMigrationsFn,
}) {
	await fsp.mkdir(shadowWorkDir, { recursive: true });
	const startMs = Date.now();
	try {
		const res = await applyShadowMigrationsFn({
			shadowWorkDir,
			backupSnapshotPath,
		});
		if (!res || res.ok !== true) {
			return {
				ok: false,
				stage: "shadow_dry_run_failed",
				durationMs: Date.now() - startMs,
				error: (res && res.error) || "Shadow pre-migration dry-run returned non-ok status",
			};
		}
		return {
			ok: true,
			stage: "shadow_dry_run_passed",
			durationMs: Date.now() - startMs,
			migrationHead: res.migrationHead || null,
		};
	} catch (err) {
		logger.error("Shadow pre-migration dry-run aborted upgrade", {
			shadowWorkDir,
			error: sanitizeJsonError(err),
		});
		return {
			ok: false,
			stage: "shadow_dry_run_failed",
			durationMs: Date.now() - startMs,
			error: sanitizeJsonError(err),
		};
	} finally {
		try {
			await fsp.rm(shadowWorkDir, { recursive: true, force: true });
		} catch (rmErr) {
			logger.warn("Failed to cleanup shadow dry-run directory", {
				shadowWorkDir,
				error: sanitizeJsonError(rmErr),
			});
		}
	}
}

function initOrReadBootSlotState(statePath, defaultVersion = "1.0.0") {
	const existing = readJsonDurableSync(statePath);
	if (existing && (existing.activeSlot === "slot_a" || existing.activeSlot === "slot_b")) {
		return existing;
	}
	const initial = {
		activeSlot: "slot_a",
		standbySlot: "slot_b",
		activeVersion: defaultVersion,
		pendingVersion: null,
		bootConfirmationsRemaining: 0,
		quarantinedVersions: [],
		lastRollbackReason: null,
		updatedAtIso: new Date().toISOString(),
	};
	writeJsonDurableSync(statePath, initial);
	return initial;
}

function prepareAbSlotFlip({ statePath, targetVersion, bootTrials = 2 }) {
	const current = initOrReadBootSlotState(statePath, targetVersion);
	if (current.quarantinedVersions.includes(targetVersion)) {
		throw new Error(`VERSION_QUARANTINED:${targetVersion}`);
	}
	const nextActive = current.standbySlot;
	const nextStandby = current.activeSlot;
	const nextState = {
		activeSlot: nextActive,
		standbySlot: nextStandby,
		activeVersion: current.activeVersion,
		pendingVersion: targetVersion,
		bootConfirmationsRemaining: Math.max(1, bootTrials),
		quarantinedVersions: [...current.quarantinedVersions],
		lastRollbackReason: current.lastRollbackReason,
		updatedAtIso: new Date().toISOString(),
	};
	writeJsonDurableSync(statePath, nextState);
	return nextState;
}

async function rollbackFailedSlotUpdate({
	statePath,
	failedVersion,
	reason,
	restorePgdataFn = null,
}) {
	const current = initOrReadBootSlotState(statePath, "1.0.0");
	if (typeof restorePgdataFn === "function") {
		await restorePgdataFn();
	}
	const quarantined = new Set(Array.isArray(current.quarantinedVersions) ? current.quarantinedVersions : []);
	if (failedVersion) {
		quarantined.add(failedVersion);
	}
	const rolledBackState = {
		activeSlot: current.standbySlot,
		standbySlot: current.activeSlot,
		activeVersion: current.activeVersion,
		pendingVersion: null,
		bootConfirmationsRemaining: 0,
		quarantinedVersions: Array.from(quarantined),
		lastRollbackReason: reason || "Post-update readiness watchdog failed",
		updatedAtIso: new Date().toISOString(),
	};
	writeJsonDurableSync(statePath, rolledBackState);
	logger.warn("Zero-Brick rollback executed cleanly", {
		restoredSlot: rolledBackState.activeSlot,
		failedVersion,
		reason: rolledBackState.lastRollbackReason,
	});
	return rolledBackState;
}

async function verifyAndCommitOrRollbackBoot({
	statePath,
	probeHealthReadyFn,
	restorePgdataFn = null,
	timeoutMs = 60_000,
	pollIntervalMs = 500,
}) {
	const state = initOrReadBootSlotState(statePath, "1.0.0");
	if (!state.pendingVersion) {
		return { ok: true, status: "already_committed", state };
	}

	const deadline = Date.now() + timeoutMs;
	while (Date.now() <= deadline) {
		try {
			const healthy = await probeHealthReadyFn();
			if (healthy === true) {
				const committed = {
					...state,
					activeVersion: state.pendingVersion,
					pendingVersion: null,
					bootConfirmationsRemaining: 0,
					updatedAtIso: new Date().toISOString(),
				};
				writeJsonDurableSync(statePath, committed);
				return { ok: true, status: "committed", state: committed };
			}
		} catch (err) {
			logger.debug("Health probe retry pending during boot window", {
				error: sanitizeJsonError(err),
			});
		}
		if (Date.now() + pollIntervalMs > deadline) {
			break;
		}
		await delay(pollIntervalMs);
	}

	const rolledBack = await rollbackFailedSlotUpdate({
		statePath,
		failedVersion: state.pendingVersion,
		reason: `GET /api/health/ready did not pass within ${timeoutMs}ms`,
		restorePgdataFn,
	});
	return { ok: false, status: "rolled_back", state: rolledBack };
}

/**
 * Stream Transform capping HDD copy / archive I/O at <= 15 MB/s (Token Bucket)
 * so 5400 RPM drives never starve live PostgreSQL fsync commits.
 */
class TokenBucketThrottleTransform extends Transform {
	constructor({ bytesPerSec = DEFAULT_HDD_THROTTLE_BPS } = {}) {
		super();
		this.bytesPerSec = Math.max(64 * 1024, bytesPerSec);
		this.tokens = this.bytesPerSec;
		this.lastRefillMs = Date.now();
		this.totalBytesProcessed = 0;
	}

	async _transform(chunk, _encoding, callback) {
		const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		const now = Date.now();
		const elapsedSec = Math.max(0, (now - this.lastRefillMs) / 1000);
		this.tokens = Math.min(this.bytesPerSec, this.tokens + elapsedSec * this.bytesPerSec);
		this.lastRefillMs = now;

		if (this.tokens < buf.length) {
			const deficit = buf.length - this.tokens;
			const waitMs = Math.ceil((deficit / this.bytesPerSec) * 1000);
			if (waitMs > 0) {
				await delay(waitMs);
			}
			this.tokens = 0;
			this.lastRefillMs = Date.now();
		} else {
			this.tokens -= buf.length;
		}

		this.totalBytesProcessed += buf.length;
		callback(null, buf);
	}
}

const DEFAULT_WORKLOAD_LIMITS_4GB = {
	poolBudgetMb: 448,
	priorities: {
		kkt_fiscal: 0,
		stt_on_device: 1,
		ai_vision: 1,
		cbct_slicer: 2,
		backup_vault: 2,
	},
	maxMb: {
		kkt_fiscal: 64,
		stt_on_device: 320,
		ai_vision: 128,
		cbct_slicer: 64,
		backup_vault: 64,
	},
};

class ElectronResourceLeaseArbitrator {
	constructor(poolBudgetMb = DEFAULT_WORKLOAD_LIMITS_4GB.poolBudgetMb) {
		this.poolBudgetMb = poolBudgetMb;
		this.leases = new Map();
		this.seq = 0;
	}

	acquire({ workload, holderId, requestedRamMb, ttlMs = 30_000, nowMs = Date.now(), onEvict = null }) {
		for (const [id, item] of this.leases.entries()) {
			if (item.expiresAtMs <= nowMs) this.leases.delete(id);
		}
		const hardCap = DEFAULT_WORKLOAD_LIMITS_4GB.maxMb[workload] ?? 64;
		if (requestedRamMb > hardCap) {
			return { granted: false, reason: "denied_hard_cap", lease: null };
		}
		const priority = DEFAULT_WORKLOAD_LIMITS_4GB.priorities[workload] ?? 2;
		let used = 0;
		for (const item of this.leases.values()) used += item.grantedRamMb;

		const preemptedLeaseIds = [];
		if (used + requestedRamMb > this.poolBudgetMb) {
			const evictable = Array.from(this.leases.values())
				.filter((item) => item.priority > priority)
				.sort((a, b) => b.priority - a.priority || a.expiresAtMs - b.expiresAtMs);
			for (const victim of evictable) {
				if (used + requestedRamMb <= this.poolBudgetMb) break;
				this.leases.delete(victim.leaseId);
				preemptedLeaseIds.push(victim.leaseId);
				used -= victim.grantedRamMb;
				if (typeof victim.onEvict === "function") {
					try {
						victim.onEvict();
					} catch (err) {
						logger.warn("Electron lease eviction callback threw", {
							leaseId: victim.leaseId,
							error: sanitizeJsonError(err),
						});
					}
				}
			}
		}

		if (used + requestedRamMb > this.poolBudgetMb) {
			return { granted: false, reason: "denied_higher_priority_active", lease: null };
		}

		this.seq += 1;
		const leaseId = `elease_${this.seq}`;
		const record = {
			leaseId,
			workload,
			holderId,
			priority,
			grantedRamMb: requestedRamMb,
			expiresAtMs: nowMs + ttlMs,
			preemptedLeaseIds,
			onEvict,
		};
		this.leases.set(leaseId, record);
		return {
			granted: true,
			reason: "granted",
			lease: {
				leaseId: record.leaseId,
				workload: record.workload,
				holderId: record.holderId,
				priority: record.priority,
				grantedRamMb: record.grantedRamMb,
				expiresAtMs: record.expiresAtMs,
				preemptedLeaseIds: record.preemptedLeaseIds,
			},
		};
	}

	release(leaseId) {
		return this.leases.delete(leaseId);
	}
}

module.exports = {
	DEFAULT_HDD_THROTTLE_BPS,
	DEFAULT_MIN_DISK_FLOOR_BYTES,
	ElectronResourceLeaseArbitrator,
	TokenBucketThrottleTransform,
	checkDiskFreeSpaceGuard,
	evaluateUpdateSafetyGate,
	initOrReadBootSlotState,
	prepareAbSlotFlip,
	readJsonDurableSync,
	rollbackFailedSlotUpdate,
	runShadowPreMigrationDryRun,
	verifyAndCommitOrRollbackBoot,
	writeJsonDurableAsync,
	writeJsonDurableSync,
};
