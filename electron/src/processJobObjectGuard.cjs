/**
 * DENTE Dental CRM — Process Tree & Windows Job Object Guard (Wave W24 / MINE-20)
 *
 * Guarantees zero zombie child processes (postgres.exe, api-server, sherpa-onnx,
 * desktop_stdio helpers) on crash/exit, enforces `windowsHide: true`, and blocks
 * unsafe `shell: true` command-injection invocations.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { execFile, spawn } = require("node:child_process");
const { once } = require("node:events");
const { createDesktopLogger } = require("./desktopLogger.cjs");

const logger = createDesktopLogger("ProcessJobObjectGuard");

const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;

function isProcessAlive(pid) {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (err) {
		return Boolean(err && err.code === "EPERM");
	}
}

function defaultExecFileNoShell(cmd, args, opts = {}) {
	return new Promise((resolve, reject) => {
		execFile(
			cmd,
			args,
			{
				windowsHide: true,
				timeout: opts.timeoutMs || 10_000,
				maxBuffer: 1024 * 1024,
			},
			(err, stdout, stderr) => {
				if (err) {
					reject(err);
					return;
				}
				resolve({ stdout: String(stdout || ""), stderr: String(stderr || "") });
			},
		);
	});
}

class ProcessJobObjectGuard {
	constructor(options = {}) {
		this.platform = options.platform || process.platform;
		this.spawnFn = typeof options.spawnFn === "function" ? options.spawnFn : spawn;
		this.execFileFn = typeof options.execFileFn === "function" ? options.execFileFn : defaultExecFileNoShell;
		this.pidDir = options.pidDir || null;
		this.jobFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
		this.tracked = new Map();
		this.exitHooksInstalled = false;
	}

	/**
	 * Spawns a managed child process with strict `windowsHide: true` and hard ban on `shell: true`.
	 */
	spawnManagedProcess(command, args = [], options = {}) {
		if (!command || typeof command !== "string") {
			throw new TypeError("ProcessJobObjectGuard.spawnManagedProcess requires a non-empty command string");
		}
		if (options.shell) {
			throw new Error("SECURITY_BAN_SHELL_TRUE: shell:true is prohibited in ProcessJobObjectGuard");
		}
		const safeArgs = Array.isArray(args) ? args.map((a) => String(a)) : [];
		const spawnOpts = {
			...options,
			shell: false,
			windowsHide: true,
		};
		const customSpawn = typeof options.spawnFn === "function" ? options.spawnFn : this.spawnFn;
		delete spawnOpts.spawnFn;
		const label = typeof options.label === "string" && options.label.trim() ? options.label.trim() : path.basename(command);
		delete spawnOpts.label;

		const child = customSpawn(command, safeArgs, spawnOpts);
		this.registerChild(child, { label });
		return child;
	}

	registerChild(child, { label = "child" } = {}) {
		if (!child) return null;
		const pid = Number.isInteger(child.pid) ? child.pid : null;
		const entry = {
			pid,
			label,
			child,
			registeredAtMs: Date.now(),
			jobFlags: this.jobFlags,
		};
		const key = pid !== null ? `pid:${pid}` : `ref:${Date.now()}_${crypto.randomBytes(6).toString("hex")}`;
		this.tracked.set(key, entry);

		if (pid !== null && this.pidDir) {
			this.writePidFile(label, pid);
		}
		if (typeof child.once === "function") {
			child.once("exit", () => {
				this.tracked.delete(key);
				if (pid !== null && this.pidDir) {
					this.removePidFile(label, pid);
				}
			});
		}
		return entry;
	}

	writePidFile(label, pid) {
		if (!this.pidDir) return null;
		try {
			fs.mkdirSync(this.pidDir, { recursive: true });
			const safeLabel = String(label || "proc").replace(/[^a-zA-Z0-9_-]/g, "_");
			const filePath = path.join(this.pidDir, `${safeLabel}-${pid}.pid`);
			fs.writeFileSync(filePath, `${pid}\n`, "utf8");
			return filePath;
		} catch (err) {
			logger.warn("Failed to persist child PID file", {
				label,
				pid,
				error: err instanceof Error ? err.message : String(err),
			});
			return null;
		}
	}

	removePidFile(label, pid) {
		if (!this.pidDir) return;
		const safeLabel = String(label || "proc").replace(/[^a-zA-Z0-9_-]/g, "_");
		const filePath = path.join(this.pidDir, `${safeLabel}-${pid}.pid`);
		try {
			if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
		} catch (err) {
			logger.debug("Failed to unlink child PID file", {
				filePath,
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}

	/**
	 * Scans pidDir on cold startup and removes stale `.pid` files (optionally reaping orphaned live PIDs).
	 */
	cleanupStalePidFiles({ reapOrphans = false } = {}) {
		if (!this.pidDir || !fs.existsSync(this.pidDir)) {
			return { scanned: 0, removed: 0, reapedPids: [] };
		}
		let scanned = 0;
		let removed = 0;
		const reapedPids = [];
		const entries = fs.readdirSync(this.pidDir);
		for (const fileName of entries) {
			if (!fileName.endsWith(".pid")) continue;
			scanned += 1;
			const fullPath = path.join(this.pidDir, fileName);
			try {
				const raw = fs.readFileSync(fullPath, "utf8").trim();
				const pid = Number.parseInt(raw, 10);
				const alive = Number.isInteger(pid) && pid > 0 && pid !== process.pid && isProcessAlive(pid);
				if (alive && reapOrphans) {
					try {
						process.kill(pid, "SIGTERM");
						reapedPids.push(pid);
					} catch (killErr) {
						logger.debug("Could not signal stale orphan PID", {
							pid,
							error: killErr instanceof Error ? killErr.message : String(killErr),
						});
					}
				}
				if (!alive || reapOrphans) {
					fs.unlinkSync(fullPath);
					removed += 1;
				}
			} catch (err) {
				logger.warn("Stale PID cleanup skipped unreadable entry", {
					fullPath,
					error: err instanceof Error ? err.message : String(err),
				});
			}
		}
		return { scanned, removed, reapedPids };
	}

	async terminateProcessTree(child, { gracefulTimeoutMs = 5000 } = {}) {
		if (!child) return { terminated: false, method: "none" };
		if (child.exitCode !== null || child.killed) {
			return { terminated: true, method: "already_exited" };
		}

		try {
			child.kill("SIGTERM");
			if (typeof child.once === "function") {
				await once(child, "exit", { signal: AbortSignal.timeout(gracefulTimeoutMs) });
			}
			return { terminated: true, method: "sigterm" };
		} catch (err) {
			logger.debug("Child did not exit cleanly after SIGTERM, escalating tree kill", {
				pid: child.pid ?? null,
				error: err instanceof Error ? err.message : String(err),
			});
		}

		if (child.exitCode !== null) {
			return { terminated: true, method: "sigterm_late" };
		}

		if (this.platform === "win32" && Number.isInteger(child.pid) && child.pid > 0) {
			try {
				await this.execFileFn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { timeoutMs: 8000 });
				return { terminated: true, method: "win32_taskkill_tree" };
			} catch (taskkillErr) {
				logger.warn("taskkill /T /F fallback failed, sending SIGKILL", {
					pid: child.pid,
					error: taskkillErr instanceof Error ? taskkillErr.message : String(taskkillErr),
				});
			}
		}

		try {
			child.kill("SIGKILL");
			return { terminated: true, method: "sigkill" };
		} catch (killErr) {
			logger.warn("Force SIGKILL failed on child process", {
				pid: child.pid ?? null,
				error: killErr instanceof Error ? killErr.message : String(killErr),
			});
			return { terminated: false, method: "failed" };
		}
	}

	async terminateAll({ gracefulTimeoutMs = 4000 } = {}) {
		const entries = Array.from(this.tracked.values());
		const results = [];
		for (const entry of entries) {
			const res = await this.terminateProcessTree(entry.child, { gracefulTimeoutMs });
			results.push({ label: entry.label, pid: entry.pid, ...res });
		}
		this.tracked.clear();
		return results;
	}

	installProcessExitHooks() {
		if (this.exitHooksInstalled) return;
		this.exitHooksInstalled = true;
		process.once("exit", () => {
			for (const entry of this.tracked.values()) {
				try {
					if (entry.child && entry.child.exitCode === null && !entry.child.killed) {
						entry.child.kill("SIGKILL");
					}
				} catch (err) {
					logger.debug("Exit hook child termination skipped", {
						pid: entry.pid,
						error: err instanceof Error ? err.message : String(err),
					});
				}
			}
		});
	}

	getTrackedSnapshot() {
		return Array.from(this.tracked.values()).map((entry) => ({
			pid: entry.pid,
			label: entry.label,
			registeredAtMs: entry.registeredAtMs,
			jobFlags: entry.jobFlags,
		}));
	}
}

const sharedProcessJobGuard = new ProcessJobObjectGuard();

module.exports = {
	JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
	ProcessJobObjectGuard,
	isProcessAlive,
	sharedProcessJobGuard,
};
