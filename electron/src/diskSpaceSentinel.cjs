/**
 * DENTE Dental CRM — Disk Space Sentinel against ENOSPC (Wave W24)
 *
 * Two-tier proactive protection:
 *   - `< 5 GiB`   -> level: "warning",  pauseHeavyTasks: false (admin alert)
 *   - `< 1.5 GiB` -> level: "critical", pauseHeavyTasks: true  (pause CBCT/backfill/backups, keep KKT/cash alive)
 *   - `>= 5 GiB`  -> level: "ok",       pauseHeavyTasks: false
 */

const fsp = require("node:fs/promises");
const { createDesktopLogger } = require("./desktopLogger.cjs");

const logger = createDesktopLogger("DiskSpaceSentinel");

const GIB = 1024 * 1024 * 1024;
const DISK_WARNING_THRESHOLD_BYTES = 5 * GIB;
const DISK_CRITICAL_PAUSE_THRESHOLD_BYTES = Math.round(1.5 * GIB);
const DEFAULT_POLL_INTERVAL_MS = 60_000;

function evaluateDiskSpaceBytes(
	freeBytes,
	{
		warningThresholdBytes = DISK_WARNING_THRESHOLD_BYTES,
		criticalThresholdBytes = DISK_CRITICAL_PAUSE_THRESHOLD_BYTES,
	} = {},
) {
	const safeFreeBytes = Math.max(0, Number(freeBytes) || 0);
	const freeGb = Number((safeFreeBytes / GIB).toFixed(2));

	if (safeFreeBytes < criticalThresholdBytes) {
		return {
			level: "critical",
			ok: false,
			warning: true,
			pauseHeavyTasks: true,
			allowCashAndKkt: true,
			freeBytes: safeFreeBytes,
			freeGb,
			warningThresholdBytes,
			criticalThresholdBytes,
			reason: `Критически мало места на диске (${freeGb} ГБ < ${(criticalThresholdBytes / GIB).toFixed(1)} ГБ): фоновые задачи КЛКТ и бэкапы приостановлены`,
		};
	}

	if (safeFreeBytes < warningThresholdBytes) {
		return {
			level: "warning",
			ok: true,
			warning: true,
			pauseHeavyTasks: false,
			allowCashAndKkt: true,
			freeBytes: safeFreeBytes,
			freeGb,
			warningThresholdBytes,
			criticalThresholdBytes,
			reason: `Мало свободного места на диске (${freeGb} ГБ < ${(warningThresholdBytes / GIB).toFixed(1)} ГБ): рекомендуется очистить архивы`,
		};
	}

	return {
		level: "ok",
		ok: true,
		warning: false,
		pauseHeavyTasks: false,
		allowCashAndKkt: true,
		freeBytes: safeFreeBytes,
		freeGb,
		warningThresholdBytes,
		criticalThresholdBytes,
		reason: "sufficient_disk_space",
	};
}

async function probeDiskSpace({
	targetDir,
	statfsFn = null,
	warningThresholdBytes = DISK_WARNING_THRESHOLD_BYTES,
	criticalThresholdBytes = DISK_CRITICAL_PAUSE_THRESHOLD_BYTES,
} = {}) {
	if (!targetDir) {
		throw new Error("DiskSpaceSentinel.probeDiskSpace requires targetDir");
	}
	const reader = typeof statfsFn === "function" ? statfsFn : fsp.statfs;
	const stat = await reader(targetDir);
	const bsize = Number(stat?.bsize) || 4096;
	const availBlocks = Number(stat?.bavail ?? stat?.bfree ?? 0);
	const freeBytes = Math.max(0, bsize * availBlocks);
	return {
		targetDir,
		checkedAtIso: new Date().toISOString(),
		...evaluateDiskSpaceBytes(freeBytes, {
			warningThresholdBytes,
			criticalThresholdBytes,
		}),
	};
}

class DiskSpaceSentinel {
	constructor(options = {}) {
		this.targetDir = options.targetDir || null;
		this.statfsFn = typeof options.statfsFn === "function" ? options.statfsFn : null;
		this.warningThresholdBytes = options.warningThresholdBytes ?? DISK_WARNING_THRESHOLD_BYTES;
		this.criticalThresholdBytes = options.criticalThresholdBytes ?? DISK_CRITICAL_PAUSE_THRESHOLD_BYTES;
		this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
		this.listeners = new Set();
		this.lastSnapshot = null;
		this.timer = null;
		this.inFlight = false;
		this._inFlightPromise = null;
		this._stopped = false;
	}

	subscribe(listener) {
		if (typeof listener !== "function") return () => {};
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	async checkNow(overrideDir = null) {
		const dir = overrideDir || this.targetDir;
		if (!dir) return null;
		if (!overrideDir && this._inFlightPromise) {
			return this._inFlightPromise;
		}
		const run = async () => {
			this.inFlight = true;
			try {
				const prevLevel = this.lastSnapshot?.level ?? null;
				const snapshot = await probeDiskSpace({
					targetDir: dir,
					statfsFn: this.statfsFn,
					warningThresholdBytes: this.warningThresholdBytes,
					criticalThresholdBytes: this.criticalThresholdBytes,
				});
				this.lastSnapshot = snapshot;

				if (!this._stopped && snapshot.level !== prevLevel) {
					if (snapshot.level === "critical") {
						logger.warn("DiskSpaceSentinel entered CRITICAL state (pausing heavy tasks)", snapshot);
					} else if (snapshot.level === "warning") {
						logger.warn("DiskSpaceSentinel entered WARNING state (< 5 GiB)", snapshot);
					}
					for (const cb of this.listeners) {
						try {
							cb(snapshot);
						} catch (err) {
							logger.warn("DiskSpaceSentinel listener threw", {
								error: err instanceof Error ? err.message : String(err),
							});
						}
					}
				}
				return snapshot;
			} finally {
				this.inFlight = false;
			}
		};

		if (overrideDir) {
			return run();
		}
		const promise = run().finally(() => {
			if (this._inFlightPromise === promise) {
				this._inFlightPromise = null;
			}
		});
		this._inFlightPromise = promise;
		return promise;
	}

	start() {
		if (this.timer || !this.targetDir) return;
		this._stopped = false;
		this.timer = setInterval(() => {
			if (this._stopped || this.inFlight) return;
			void this.checkNow().catch((err) => {
				logger.debug("Periodic DiskSpaceSentinel probe failed", {
					error: err instanceof Error ? err.message : String(err),
				});
			});
		}, this.pollIntervalMs);
		if (typeof this.timer.unref === "function") this.timer.unref();
	}

	stop() {
		this._stopped = true;
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
	}

	shouldPauseHeavyTasks() {
		return Boolean(this.lastSnapshot?.pauseHeavyTasks);
	}

	getLastSnapshot() {
		return this.lastSnapshot ? { ...this.lastSnapshot } : null;
	}
}

module.exports = {
	GIB,
	DISK_WARNING_THRESHOLD_BYTES,
	DISK_CRITICAL_PAUSE_THRESHOLD_BYTES,
	evaluateDiskSpaceBytes,
	probeDiskSpace,
	DiskSpaceSentinel,
};
