/**
 * DENTE Dental CRM — Zero-Brick Fleet Upgrade Guard, Durable State I/O,
 * A/B Slot Boot Watchdog, Shadow Dry-Run & Resource/HDD Throttling (Horizon-V3F2).
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { Transform } = require("node:stream");
const { setTimeout: delay } = require("node:timers/promises");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { ElectronResourceLeaseArbitrator } = require("./resourceLeaseArbitrator.cjs");

const logger = createDesktopLogger("ZeroBrickFleetGuard");

const DEFAULT_MIN_DISK_FLOOR_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB
const DEFAULT_HDD_THROTTLE_BPS = 15 * 1024 * 1024; // 15 MB/s
const BOOT_SLOT_STATE_FILENAME = "boot-slot-state.json";
const DEFAULT_RENAME_RETRIES = 2;
const DEFAULT_RENAME_RETRY_DELAY_MS = 40;
const MAX_RENAME_RETRIES = 3;
const MAX_RENAME_RETRY_DELAY_MS = 200;
const SYNC_SLEEP_INT32 = new Int32Array(new SharedArrayBuffer(4));

function sanitizeJsonError(err) {
	return err instanceof Error ? err.message : String(err);
}

function normalizeDurableBuffer(content, encoding = "utf8") {
	if (Buffer.isBuffer(content)) return content;
	if (ArrayBuffer.isView(content)) {
		return Buffer.from(content.buffer, content.byteOffset, content.byteLength);
	}
	if (typeof content === "string") {
		return Buffer.from(content, encoding);
	}
	throw new TypeError("writeBufferDurableSync content must be a Buffer, TypedArray, or string");
}

function commitDurableRenameSync(tmpPath, filePath, options = {}) {
	const maxRetries =
		options && Number.isInteger(options.renameRetries)
			? Math.max(0, Math.min(MAX_RENAME_RETRIES, options.renameRetries))
			: DEFAULT_RENAME_RETRIES;
	const retryDelayMs =
		options && Number.isFinite(options.renameRetryDelayMs) && options.renameRetryDelayMs >= 0
			? Math.min(MAX_RENAME_RETRY_DELAY_MS, Math.floor(options.renameRetryDelayMs))
			: DEFAULT_RENAME_RETRY_DELAY_MS;
	for (let attempt = 0; ; attempt += 1) {
		try {
			fs.renameSync(tmpPath, filePath);
			return;
		} catch (err) {
			const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
			if ((code === "EBUSY" || code === "EPERM") && attempt < maxRetries) {
				logger.warn("Transient rename lock during durable write; retrying", {
					filePath,
					code,
					attempt: attempt + 1,
					maxRetries,
				});
				const waitMs = retryDelayMs * (attempt + 1);
				if (waitMs > 0) {
					Atomics.wait(SYNC_SLEEP_INT32, 0, 0, waitMs);
				}
				continue;
			}
			throw err;
		}
	}
}

/**
 * SSOT atomic durable file write: exclusive open (mode defaults to 0o600) -> full write loop
 * -> fsync -> close -> rename (with bounded EBUSY/EPERM retries for Windows Defender)
 * and guaranteed close/unlink cleanup on error.
 */
function writeBufferDurableSync(filePath, content, options = {}) {
	if (!filePath || typeof filePath !== "string") {
		throw new TypeError("writeBufferDurableSync requires a non-empty filePath string");
	}
	const opts = options && typeof options === "object" ? options : {};
	const mode = typeof opts.mode === "number" ? opts.mode : 0o600;
	const encoding = typeof opts.encoding === "string" ? opts.encoding : "utf8";
	const dataBuf = normalizeDurableBuffer(content, encoding);
	const dir = path.dirname(filePath);
	fs.mkdirSync(dir, { recursive: true });
	const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
	let fd = null;
	try {
		fd = fs.openSync(tmpPath, "wx", mode);
		let offset = 0;
		while (offset < dataBuf.length) {
			const written = fs.writeSync(fd, dataBuf, offset, dataBuf.length - offset, offset);
			if (written <= 0) {
				throw new Error(`Short write stalled for ${tmpPath} at offset ${offset}/${dataBuf.length}`);
			}
			offset += written;
		}
		fs.fsyncSync(fd);
		fs.closeSync(fd);
		fd = null;
		commitDurableRenameSync(tmpPath, filePath, opts);
	} catch (err) {
		if (fd !== null) {
			try {
				fs.closeSync(fd);
			} catch (closeErr) {
				logger.warn("Failed to close temp fd during rollback", { error: sanitizeJsonError(closeErr) });
			}
		}
		try {
			fs.unlinkSync(tmpPath);
		} catch (unlinkErr) {
			const code = unlinkErr && typeof unlinkErr === "object" && "code" in unlinkErr ? String(unlinkErr.code) : "";
			if (code !== "ENOENT") {
				logger.warn("Failed to cleanup orphaned tmp file", { tmpPath, error: sanitizeJsonError(unlinkErr) });
			}
		}
		throw err;
	}
}

/**
 * Atomically writes JSON synchronously via writeBufferDurableSync so power loss
 * during Electron state transitions never produces 0-byte JSON.
 */
function writeJsonDurableSync(filePath, data, options = {}) {
	const payload = `${JSON.stringify(data, null, 2)}\n`;
	const opts = options && typeof options === "object" ? options : {};
	writeBufferDurableSync(filePath, payload, { ...opts, encoding: "utf8" });
}

async function writeJsonDurableAsync(filePath, data) {
	const dir = path.dirname(filePath);
	await fsp.mkdir(dir, { recursive: true });
	const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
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

function readJsonDurableWithStatusSync(filePath) {
	if (!filePath) return { status: "missing", data: null };
	let raw;
	try {
		raw = fs.readFileSync(filePath, "utf8");
	} catch (err) {
		const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
		if (code === "ENOENT") {
			return { status: "missing", data: null };
		}
		logger.warn("Unreadable durable JSON state", {
			filePath,
			code,
			error: sanitizeJsonError(err),
		});
		return { status: "corrupt", data: null, error: sanitizeJsonError(err) };
	}
	try {
		const parsed = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			logger.warn("Durable JSON state has invalid non-object shape", { filePath });
			return { status: "corrupt", data: null, error: "Invalid JSON object shape" };
		}
		return { status: "ok", data: parsed };
	} catch (err) {
		logger.warn("Corrupt durable JSON state", {
			filePath,
			error: sanitizeJsonError(err),
		});
		return { status: "corrupt", data: null, error: sanitizeJsonError(err) };
	}
}

function readJsonDurableSync(filePath) {
	const res = readJsonDurableWithStatusSync(filePath);
	return res.status === "ok" ? res.data : null;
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
	bootStateCorrupted = false,
}) {
	if (bootStateCorrupted === true) {
		return {
			allowed: false,
			code: "BOOT_STATE_CORRUPTED",
			reason: "Boot slot state file is corrupted; auto-upgrade blocked until operator recovery",
		};
	}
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

function preserveCorruptStateBackup(statePath) {
	try {
		if (!statePath || !fs.existsSync(statePath)) return null;
		const backupPath = `${statePath}.corrupt-${Date.now()}`;
		fs.copyFileSync(statePath, backupPath);
		return backupPath;
	} catch (err) {
		logger.warn("Failed to preserve corrupt boot-slot state backup", {
			statePath,
			error: sanitizeJsonError(err),
		});
		return null;
	}
}

function initOrReadBootSlotState(statePath, defaultVersion = "1.0.0") {
	const readRes = readJsonDurableWithStatusSync(statePath);
	if (readRes.status === "ok") {
		const existing = readRes.data;
		if (existing.activeSlot === "slot_a" || existing.activeSlot === "slot_b") {
			return existing;
		}
		logger.warn("Boot slot state JSON missing valid activeSlot; entering fail-safe state", { statePath });
		const backupPath = preserveCorruptStateBackup(statePath);
		return {
			activeSlot: "slot_a",
			standbySlot: "slot_b",
			activeVersion: defaultVersion,
			pendingVersion: null,
			bootConfirmationsRemaining: 0,
			quarantinedVersions: Array.isArray(existing.quarantinedVersions) ? existing.quarantinedVersions : [],
			stateCorrupted: true,
			corruptBackupPath: backupPath,
			lastRollbackReason: "CORRUPT_BOOT_SLOT_STATE: invalid activeSlot",
			updatedAtIso: new Date().toISOString(),
		};
	}
	if (readRes.status === "corrupt") {
		// Fail-safe: NEVER silently overwrite corrupt boot-slot-state.json as "clean, no quarantine".
		const backupPath = preserveCorruptStateBackup(statePath);
		return {
			activeSlot: "slot_a",
			standbySlot: "slot_b",
			activeVersion: defaultVersion,
			pendingVersion: null,
			bootConfirmationsRemaining: 0,
			quarantinedVersions: [],
			stateCorrupted: true,
			corruptBackupPath: backupPath,
			lastRollbackReason: `CORRUPT_BOOT_SLOT_STATE: ${readRes.error || "unparseable JSON"}`,
			updatedAtIso: new Date().toISOString(),
		};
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

// ElectronResourceLeaseArbitrator is imported from SSOT ./resourceLeaseArbitrator.cjs and re-exported below.

let lastUuidV7Ms = 0;
let uuidV7Seq = 0;

function generateUuidV7(timestampMs) {
	const now = timestampMs !== undefined ? Math.max(0, Math.floor(timestampMs)) : Date.now();
	if (now === lastUuidV7Ms) {
		uuidV7Seq = (uuidV7Seq + 1) & 0xfff;
	} else {
		lastUuidV7Ms = now;
		uuidV7Seq = 0;
	}
	const bytes = crypto.randomBytes(16);
	bytes[0] = Math.floor(now / 0x10000000000) & 0xff;
	bytes[1] = Math.floor(now / 0x100000000) & 0xff;
	bytes[2] = Math.floor(now / 0x1000000) & 0xff;
	bytes[3] = Math.floor(now / 0x10000) & 0xff;
	bytes[4] = Math.floor(now / 0x100) & 0xff;
	bytes[5] = now & 0xff;
	bytes[6] = 0x70 | ((uuidV7Seq >> 8) & 0x0f);
	bytes[7] = uuidV7Seq & 0xff;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	const hex = bytes.toString("hex");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

module.exports = {
	BOOT_SLOT_STATE_FILENAME,
	DEFAULT_HDD_THROTTLE_BPS,
	DEFAULT_MIN_DISK_FLOOR_BYTES,
	ElectronResourceLeaseArbitrator,
	TokenBucketThrottleTransform,
	checkDiskFreeSpaceGuard,
	evaluateUpdateSafetyGate,
	generateUuidV7,
	initOrReadBootSlotState,
	prepareAbSlotFlip,
	readJsonDurableSync,
	rollbackFailedSlotUpdate,
	runShadowPreMigrationDryRun,
	verifyAndCommitOrRollbackBoot,
	writeBufferDurableSync,
	writeJsonDurableAsync,
	writeJsonDurableSync,
};
