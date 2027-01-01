/**
 * DENTE Dental CRM — Process Tree & Windows Job Object Guard (Wave W24 / MINE-20)
 *
 * Provides:
 * - Real Win32 Job Object (`CreateJobObjectW` + `SetInformationJobObject(JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE)`
 *   + `AssignProcessToJobObject`) via a lazy PowerShell P/Invoke sidecar (zero `node-gyp`) watching
 *   parent PID with `WaitForSingleObject` so hard crashes / `taskkill /F` terminate child trees in-kernel.
 * - Honest capability reporting (`nativeJobObjectActive`, `activeJobFlags`, per-child `assignedToJobObject`).
 * - PID metadata files (`{ pid, label, startTimeMs, commandName }`) with safe orphan verification on cold start.
 * - Strict `windowsHide: true` and hard ban on `shell: true`.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const { execFile, execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { writeBufferDurableSync } = require("./zeroBrickFleetGuard.cjs");

const logger = createDesktopLogger("ProcessJobObjectGuard");

const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;

const WIN32_JOB_SIDECAR_SCRIPT = [
	"$ErrorActionPreference = 'Stop'",
	"$utf8NoBom = New-Object System.Text.UTF8Encoding($false)",
	"[Console]::InputEncoding = $utf8NoBom",
	"[Console]::OutputEncoding = $utf8NoBom",
	"$cs = @'",
	"using System;",
	"using System.Runtime.InteropServices;",
	"using System.Threading;",
	"public static class DenteJobObject {",
	"  [StructLayout(LayoutKind.Sequential)] public struct JOBOBJECT_BASIC_LIMIT_INFORMATION {",
	"    public long PerProcessUserTimeLimit;",
	"    public long PerJobUserTimeLimit;",
	"    public uint LimitFlags;",
	"    public UIntPtr MinimumWorkingSetSize;",
	"    public UIntPtr MaximumWorkingSetSize;",
	"    public uint ActiveProcessLimit;",
	"    public UIntPtr Affinity;",
	"    public uint PriorityClass;",
	"    public uint SchedulingClass;",
	"  }",
	"  [StructLayout(LayoutKind.Sequential)] public struct IO_COUNTERS {",
	"    public ulong ReadOperationCount; public ulong WriteOperationCount; public ulong OtherOperationCount;",
	"    public ulong ReadTransferCount; public ulong WriteTransferCount; public ulong OtherTransferCount;",
	"  }",
	"  [StructLayout(LayoutKind.Sequential)] public struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION {",
	"    public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;",
	"    public IO_COUNTERS IoInfo;",
	"    public UIntPtr ProcessMemoryLimit; public UIntPtr JobMemoryLimit;",
	"    public UIntPtr PeakProcessMemoryUsed; public UIntPtr PeakJobMemoryUsed;",
	"  }",
	'  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern IntPtr CreateJobObjectW(IntPtr lpJobAttributes, string lpName);',
	'  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool SetInformationJobObject(IntPtr hJob, int JobObjectInfoClass, ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION lpJobObjectInfo, uint cbJobObjectInfoLength);',
	'  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);',
	'  [DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, int dwProcessId);',
	'  [DllImport("kernel32.dll", SetLastError=true)] public static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);',
	'  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool CloseHandle(IntPtr hObject);',
	"  public static IntPtr CreateKillOnCloseJob(out int err, out uint actualFlags) {",
	"    err = 0; actualFlags = 0;",
	"    IntPtr hJob = CreateJobObjectW(IntPtr.Zero, null);",
	"    if (hJob == IntPtr.Zero) { err = Marshal.GetLastWin32Error(); return IntPtr.Zero; }",
	"    var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();",
	"    info.BasicLimitInformation.LimitFlags = 0x00002000;",
	"    bool ok = SetInformationJobObject(hJob, 9, ref info, (uint)Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION)));",
	"    if (!ok) { err = Marshal.GetLastWin32Error(); CloseHandle(hJob); return IntPtr.Zero; }",
	"    actualFlags = info.BasicLimitInformation.LimitFlags;",
	"    return hJob;",
	"  }",
	"  public static bool AssignPid(IntPtr hJob, int pid, out int err) {",
	"    err = 0;",
	"    IntPtr hProc = OpenProcess(0x0101u, false, pid);",
	"    if (hProc == IntPtr.Zero) { err = Marshal.GetLastWin32Error(); return false; }",
	"    try {",
	"      bool ok = AssignProcessToJobObject(hJob, hProc);",
	"      if (!ok) err = Marshal.GetLastWin32Error();",
	"      return ok;",
	"    } finally { CloseHandle(hProc); }",
	"  }",
	"  public static void WatchParent(int parentPid, IntPtr hJob) {",
	"    IntPtr hParent = OpenProcess(0x00100000u, false, parentPid);",
	"    if (hParent == IntPtr.Zero) return;",
	"    var t = new Thread(() => { try { WaitForSingleObject(hParent, 0xFFFFFFFFu); } finally { CloseHandle(hParent); CloseHandle(hJob); Environment.Exit(0); } });",
	"    t.IsBackground = true;",
	"    t.Start();",
	"  }",
	"}",
	"'@",
	"Add-Type -TypeDefinition $cs -Language CSharp",
	"$parentPid = [int]$env:DENTE_JOB_PARENT_PID",
	"$createErr = 0",
	"$actualFlags = [uint32]0",
	"$hJob = [DenteJobObject]::CreateKillOnCloseJob([ref]$createErr, [ref]$actualFlags)",
	"if ($hJob -eq [IntPtr]::Zero) { [Console]::Out.WriteLine('{\"ready\":false,\"win32Error\":' + $createErr + '}'); [Console]::Out.Flush(); exit 1 }",
	"if ($parentPid -gt 0) { [DenteJobObject]::WatchParent($parentPid, $hJob) }",
	"[Console]::Out.WriteLine('{\"ready\":true,\"limitFlags\":' + $actualFlags + '}')",
	"[Console]::Out.Flush()",
	"while (($line = [Console]::In.ReadLine()) -ne $null) {",
	"  $trimmed = $line.Trim()",
	"  if (-not $trimmed) { continue }",
	"  if ($trimmed -eq 'QUIT') { break }",
	"  $parts = $trimmed.Split(' ')",
	"  if ($parts.Length -eq 2 -and $parts[0] -eq 'ASSIGN') {",
	"    $childPid = [int]$parts[1]",
	"    $assignErr = 0",
	"    $ok = [DenteJobObject]::AssignPid($hJob, $childPid, [ref]$assignErr)",
	"    [Console]::Out.WriteLine('{\"pid\":' + $childPid + ',\"assigned\":' + ($ok.ToString().ToLowerInvariant()) + ',\"win32Error\":' + $assignErr + '}')",
	"    [Console]::Out.Flush()",
	"  }",
	"}",
	"[void][DenteJobObject]::CloseHandle($hJob)",
].join("\n");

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

function defaultInspectLiveProcess(pid, platform = process.platform) {
	if (!Number.isInteger(pid) || pid <= 0) return null;
	try {
		if (platform === "win32") {
			const ps = `$p = Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}' -ErrorAction SilentlyContinue; if ($p) { @{ name = [string]$p.Name; startTimeMs = if ($p.CreationDate) { ([DateTimeOffset]$p.CreationDate).ToUnixTimeMilliseconds() } else { $null } } | ConvertTo-Json -Compress }`;
			const stdout = execFileSync(
				"powershell.exe",
				["-NoProfile", "-NonInteractive", "-Command", ps],
				{ encoding: "utf8", timeout: 2500, windowsHide: true, maxBuffer: 64 * 1024 },
			);
			const raw = String(stdout || "").replace(/^\uFEFF+/, "").trim();
			if (!raw) return null;
			const parsed = JSON.parse(raw);
			const name = typeof parsed?.name === "string" ? path.basename(parsed.name).toLowerCase() : "";
			const startTimeMs = Number.isFinite(parsed?.startTimeMs) ? Number(parsed.startTimeMs) : null;
			return { pid, name, startTimeMs };
		}
		const stdout = execFileSync(
			"ps",
			["-p", String(pid), "-o", "lstart=,comm="],
			{ encoding: "utf8", timeout: 2500, maxBuffer: 64 * 1024 },
		);
		const line = String(stdout || "").trim();
		if (!line) return null;
		// Typical POSIX format: "Mon Jan  1 12:34:56 2027 /usr/bin/node" (5 date fields + command)
		const match = line.match(/^(\S+\s+\S+\s+\d+\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s+(.+)$/);
		if (!match) return null;
		const parsedStart = Date.parse(match[1]);
		const name = path.basename(match[2].trim()).toLowerCase();
		return {
			pid,
			name,
			startTimeMs: Number.isFinite(parsedStart) ? parsedStart : null,
		};
	} catch (err) {
		logger.debug("Live OS PID identity inspection unavailable (fail-closed)", {
			pid,
			platform,
			error: err instanceof Error ? err.message : String(err),
		});
		return null;
	}
}

function normalizeComparableCommandName(rawName) {
	return path.basename(String(rawName || "").trim()).toLowerCase().replace(/\.exe$/i, "");
}

function doesLiveProcessMatchMetadata(liveInfo, { expectedStartMs, expectedCommand, maxStartSkewMs = 15_000 }) {
	if (!liveInfo || typeof liveInfo !== "object") return { match: false, reason: "live_process_info_unavailable" };
	const hasStart = expectedStartMs !== null && Number.isFinite(expectedStartMs);
	const hasCommand = typeof expectedCommand === "string" && expectedCommand.trim().length > 0;
	if (!hasStart && !hasCommand) {
		return { match: false, reason: "missing_expected_metadata" };
	}
	if (hasCommand) {
		const expectedNorm = normalizeComparableCommandName(expectedCommand);
		const actualNorm = normalizeComparableCommandName(liveInfo.name);
		if (!expectedNorm || !actualNorm || expectedNorm !== actualNorm) {
			return { match: false, reason: `command_mismatch:${actualNorm || "unknown"}!=${expectedNorm}` };
		}
	}
	if (hasStart) {
		const actualStartMs = Number.isFinite(liveInfo.startTimeMs) ? Number(liveInfo.startTimeMs) : null;
		if (actualStartMs === null) {
			return { match: false, reason: "actual_start_time_unavailable" };
		}
		if (Math.abs(actualStartMs - expectedStartMs) > maxStartSkewMs) {
			return { match: false, reason: `start_time_mismatch_skew_${Math.abs(actualStartMs - expectedStartMs)}ms` };
		}
	}
	return { match: true, reason: "verified" };
}

class ProcessJobObjectGuard {
	constructor(options = {}) {
		this.platform = options.platform || process.platform;
		this.hasCustomSpawnFn = typeof options.spawnFn === "function";
		this.spawnFn = this.hasCustomSpawnFn ? options.spawnFn : spawn;
		this.execFileFn = typeof options.execFileFn === "function" ? options.execFileFn : defaultExecFileNoShell;
		this.inspectProcessFn = typeof options.inspectProcessFn === "function"
			? options.inspectProcessFn
			: (pid) => defaultInspectLiveProcess(pid, this.platform);
		this.pidDir = options.pidDir || null;
		this.enableWin32JobObject =
			options.enableWin32JobObject !== undefined
				? Boolean(options.enableWin32JobObject)
				: this.platform === "win32" && !this.hasCustomSpawnFn;
		this.jobFlags = this.enableWin32JobObject ? JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE : (this.platform === "win32" ? JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE : 0);
		this.activeJobFlags = 0;
		this.nativeJobObjectActive = false;
		this.jobObjectStatus = this.platform !== "win32"
			? "unsupported_platform"
			: this.enableWin32JobObject
				? "not_attempted"
				: "disabled";
		this.jobSidecar = null;
		this.jobSidecarRl = null;
		this.jobSidecarReadyPromise = null;
		this.jobPendingResolvers = [];
		this.tracked = new Map();
		this.exitHooksInstalled = false;
	}

	ensureWin32JobSidecar() {
		if (!this.enableWin32JobObject || this.platform !== "win32") {
			return Promise.resolve(false);
		}
		if (this.nativeJobObjectActive && this.jobSidecar && !this.jobSidecar.killed && this.jobSidecar.exitCode === null) {
			return Promise.resolve(true);
		}
		if (this.jobSidecarReadyPromise) return this.jobSidecarReadyPromise;

		this.jobSidecarReadyPromise = new Promise((resolve) => {
			let settled = false;
			const settle = (ok) => {
				if (settled) return;
				settled = true;
				resolve(ok);
			};
			const timeout = setTimeout(() => {
				this.jobObjectStatus = "unavailable";
				this.nativeJobObjectActive = false;
				this.activeJobFlags = 0;
				settle(false);
			}, 10_000);
			if (typeof timeout.unref === "function") timeout.unref();

			try {
				const sidecar = spawn(
					"powershell.exe",
					["-NoProfile", "-NonInteractive", "-Command", WIN32_JOB_SIDECAR_SCRIPT],
					{
						stdio: ["pipe", "pipe", "pipe"],
						windowsHide: true,
						shell: false,
						env: { ...process.env, DENTE_JOB_PARENT_PID: String(process.pid) },
					},
				);
				if (typeof sidecar.unref === "function") sidecar.unref();
				if (sidecar.stdin && typeof sidecar.stdin.on === "function") {
					sidecar.stdin.on("error", (stdinErr) => {
						logger.debug("Win32 Job Object sidecar stdin error", {
							error: stdinErr instanceof Error ? stdinErr.message : String(stdinErr),
						});
					});
				}
				if (sidecar.stdin && typeof sidecar.stdin.unref === "function") sidecar.stdin.unref();
				if (sidecar.stdout && typeof sidecar.stdout.unref === "function") sidecar.stdout.unref();
				if (sidecar.stderr && typeof sidecar.stderr.unref === "function") sidecar.stderr.unref();
				this.jobSidecar = sidecar;
				const rl = readline.createInterface({ input: sidecar.stdout });
				this.jobSidecarRl = rl;
				rl.on("line", (line) => {
					let msg = null;
					try {
						msg = JSON.parse(line);
					} catch {
						return;
					}
					if (!settled && msg && typeof msg.ready === "boolean") {
						clearTimeout(timeout);
						const reportedFlags = Number.isInteger(msg.limitFlags) ? msg.limitFlags : 0;
						this.nativeJobObjectActive = msg.ready === true && (reportedFlags & JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE) !== 0;
						this.activeJobFlags = msg.ready === true ? reportedFlags : 0;
						this.jobObjectStatus = this.nativeJobObjectActive ? "assigned" : "unavailable";
						settle(this.nativeJobObjectActive);
						return;
					}
					const nextResolver = this.jobPendingResolvers.shift();
					if (nextResolver) nextResolver(msg);
				});
				sidecar.stderr.on("data", (chunk) => {
					const text = String(chunk || "").trim();
					if (text) {
						logger.debug("Win32 Job Object sidecar stderr", { text: text.slice(0, 300) });
					}
				});
				const onStop = () => {
					clearTimeout(timeout);
					this.nativeJobObjectActive = false;
					this.activeJobFlags = 0;
					this.jobSidecar = null;
					this.jobSidecarRl = null;
					this.jobSidecarReadyPromise = null;
					while (this.jobPendingResolvers.length > 0) {
						const fn = this.jobPendingResolvers.shift();
						if (fn) fn({ assigned: false, win32Error: -1 });
					}
					settle(false);
				};
				sidecar.once("error", onStop);
				sidecar.once("exit", onStop);
			} catch (err) {
				clearTimeout(timeout);
				this.jobObjectStatus = "unavailable";
				logger.warn("Failed to start Win32 Job Object sidecar", {
					error: err instanceof Error ? err.message : String(err),
				});
				settle(false);
			}
		});
		return this.jobSidecarReadyPromise;
	}

	async assignPidToWin32Job(pid, entry = null) {
		if (!Number.isInteger(pid) || pid <= 0) return false;
		const ready = await this.ensureWin32JobSidecar();
		if (!ready || !this.jobSidecar || !this.jobSidecar.stdin || this.jobSidecar.stdin.destroyed) {
			return false;
		}
		return await new Promise((resolve) => {
			const timer = setTimeout(() => {
				const idx = this.jobPendingResolvers.indexOf(onReply);
				if (idx !== -1) this.jobPendingResolvers.splice(idx, 1);
				resolve(false);
			}, 3000);
			if (typeof timer.unref === "function") timer.unref();
			const onReply = (msg) => {
				clearTimeout(timer);
				const ok = Boolean(msg && msg.assigned === true);
				if (entry) {
					entry.assignedToJobObject = ok;
					entry.jobFlags = ok ? JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE : 0;
				}
				if (!ok) {
					logger.debug("Win32 AssignProcessToJobObject returned false", {
						pid,
						win32Error: msg?.win32Error ?? null,
					});
				}
				resolve(ok);
			};
			this.jobPendingResolvers.push(onReply);
			try {
				this.jobSidecar.stdin.write(`ASSIGN ${pid}\n`, "utf8");
			} catch {
				const idx = this.jobPendingResolvers.indexOf(onReply);
				if (idx !== -1) this.jobPendingResolvers.splice(idx, 1);
				clearTimeout(timer);
				resolve(false);
			}
		});
	}

	disposeJobSidecar() {
		const sidecar = this.jobSidecar;
		const rl = this.jobSidecarRl;
		this.jobSidecar = null;
		this.jobSidecarRl = null;
		this.jobSidecarReadyPromise = null;
		this.nativeJobObjectActive = false;
		this.activeJobFlags = 0;
		if (rl) {
			try {
				rl.close();
			} catch (err) {
				logger.debug("Job sidecar readline close skipped", {
					error: err instanceof Error ? err.message : String(err),
				});
			}
		}
		if (!sidecar) return;
		try {
			if (sidecar.stdin && !sidecar.stdin.destroyed) {
				sidecar.stdin.end("QUIT\n");
			}
		} catch (err) {
			logger.debug("Job sidecar graceful QUIT write skipped", {
				error: err instanceof Error ? err.message : String(err),
			});
		}
		for (const stream of [sidecar.stdout, sidecar.stderr]) {
			try {
				if (stream && !stream.destroyed) {
					stream.destroy();
				}
			} catch (err) {
				logger.debug("Job sidecar stream destroy skipped", {
					error: err instanceof Error ? err.message : String(err),
				});
			}
		}
		try {
			if (sidecar.exitCode === null && !sidecar.killed) {
				sidecar.kill("SIGTERM");
			}
		} catch (err) {
			logger.debug("Job sidecar kill skipped", {
				error: err instanceof Error ? err.message : String(err),
			});
		}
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
		const isCustomSpawnCall = typeof options.spawnFn === "function";
		const customSpawn = isCustomSpawnCall ? options.spawnFn : this.spawnFn;
		delete spawnOpts.spawnFn;
		const label = typeof options.label === "string" && options.label.trim() ? options.label.trim() : path.basename(command);
		delete spawnOpts.label;

		const child = customSpawn(command, safeArgs, spawnOpts);
		this.registerChild(child, { label, commandName: path.basename(command), skipWin32Job: isCustomSpawnCall });
		return child;
	}

	registerChild(child, { label = "child", commandName = "", skipWin32Job = false } = {}) {
		if (!child) return null;
		const pid = Number.isInteger(child.pid) ? child.pid : null;
		const startedAtMs = Date.now();
		const entry = {
			pid,
			label,
			commandName: String(commandName || label || "").trim(),
			child,
			registeredAtMs: startedAtMs,
			assignedToJobObject: false,
			jobFlags: 0,
		};
		const key = pid !== null ? `pid:${pid}` : `ref:${startedAtMs}_${crypto.randomBytes(6).toString("hex")}`;
		this.tracked.set(key, entry);

		if (pid !== null && this.pidDir) {
			this.writePidFile(label, pid, { startTimeMs: startedAtMs, commandName: entry.commandName });
		}
		if (!skipWin32Job && pid !== null && this.enableWin32JobObject && this.platform === "win32") {
			entry.jobAssignPromise = this.assignPidToWin32Job(pid, entry);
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

	writePidFile(label, pid, meta = {}) {
		if (!this.pidDir) return null;
		try {
			fs.mkdirSync(this.pidDir, { recursive: true });
			const safeLabel = String(label || "proc").replace(/[^a-zA-Z0-9_-]/g, "_");
			const filePath = path.join(this.pidDir, `${safeLabel}-${pid}.pid`);
			const payload = JSON.stringify({
				pid,
				label: safeLabel,
				startTimeMs: Number.isFinite(meta.startTimeMs) ? Math.trunc(meta.startTimeMs) : Date.now(),
				commandName: String(meta.commandName || ""),
			});
			writeBufferDurableSync(filePath, `${payload}\n`, { mode: 0o600, encoding: "utf8" });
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
	 * Scans pidDir on cold startup and removes stale `.pid` files (optionally reaping orphaned live PIDs
	 * only when process metadata matches `{ startTimeMs, commandName }` to prevent PID-reuse kills).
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
				let pid = NaN;
				let expectedStartMs = null;
				let expectedCommand = "";
				if (raw.startsWith("{")) {
					const parsed = JSON.parse(raw);
					pid = Number.parseInt(String(parsed?.pid ?? ""), 10);
					expectedStartMs = Number.isFinite(parsed?.startTimeMs) ? Number(parsed.startTimeMs) : null;
					expectedCommand = typeof parsed?.commandName === "string" ? parsed.commandName.toLowerCase() : "";
				} else {
					pid = Number.parseInt(raw, 10);
				}
				const alive = Number.isInteger(pid) && pid > 0 && pid !== process.pid && isProcessAlive(pid);
				let reaped = false;
				if (alive && reapOrphans) {
					const hasIdentityHint = expectedStartMs !== null || Boolean(expectedCommand);
					if (!hasIdentityHint) {
						logger.warn("Skipped orphan reap for legacy .pid without startTime/command metadata", { fullPath, pid });
					} else {
						// Only hit OS process inspection when reapOrphans is requested AND a live PID file with metadata exists.
						const liveInfo = this.inspectProcessFn(pid);
						const verdict = doesLiveProcessMatchMetadata(liveInfo, {
							expectedStartMs,
							expectedCommand,
						});
						if (!verdict.match) {
							logger.warn("Blocked orphan reap due to PID identity mismatch (possible PID reuse)", {
								fullPath,
								pid,
								reason: verdict.reason,
							});
						} else {
							try {
								process.kill(pid, "SIGTERM");
								reapedPids.push(pid);
								reaped = true;
							} catch (killErr) {
								logger.debug("Could not signal stale orphan PID", {
									pid,
									error: killErr instanceof Error ? killErr.message : String(killErr),
								});
							}
						}
					}
				}
				if (!alive || reaped) {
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
		this.disposeJobSidecar();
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
			this.disposeJobSidecar();
		});
	}

	getTrackedSnapshot() {
		return Array.from(this.tracked.values()).map((entry) => ({
			pid: entry.pid,
			label: entry.label,
			commandName: entry.commandName,
			registeredAtMs: entry.registeredAtMs,
			assignedToJobObject: Boolean(entry.assignedToJobObject),
			jobFlags: entry.jobFlags,
		}));
	}
}

const sharedProcessJobGuard = new ProcessJobObjectGuard();

module.exports = {
	JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
	ProcessJobObjectGuard,
	defaultInspectLiveProcess,
	doesLiveProcessMatchMetadata,
	isProcessAlive,
	sharedProcessJobGuard,
};
