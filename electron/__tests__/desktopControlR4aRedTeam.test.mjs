/**
 * @file electron/__tests__/desktopControlR4aRedTeam.test.mjs
 * @description Mutation-killing tests for Red-Team R2 defects RT-R2-22, 23, 24:
 * - Win32DesktopWorker temp .ps1 file launch with UTF-8 BOM (no 32KB -EncodedCommand limit),
 *   UTF8Encoding($false) StreamReader/StreamWriter, Convert-El Infinity/NaN guard, ROI $b.X/$b.Y offset
 * - osControlBridge unpackWorkerResult (honest ok:false on found:false/focused:false/data.ok:false)
 * - Protected PG18 postmaster.pid & DENTE_PG_PID/DENTE_ELECTRON_PID -> 403 PROTECTED_PID
 * - inspectProcess direct Get-Process -Id <pid> without 200-process truncation
 * - denteHwAgentServer activePrinterBridge override on /api/hw/print-escpos & /api/hw/print-label
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";

import { startDenteHwAgentServer } from "../src/denteHwAgentServer.cjs";
import { createOsControlBridge } from "../src/osControlBridge.cjs";
import { readPostmasterPid } from "../src/pg18ProcessManager.cjs";
import {
	DEFAULT_REQUEST_TIMEOUT_MS,
	ensureWorkerScriptFile,
	WIN32_WORKER_SCRIPT,
	Win32DesktopWorker,
} from "../src/win32DesktopWorker.cjs";

function makeCaptureWin32Spawn(capturedSpawns, onCommand) {
	return (cmd, args) => {
		capturedSpawns.push({ cmd, args: [...args] });
		const child = new EventEmitter();
		child.pid = 77777;
		child.killed = false;
		child.exitCode = null;
		child.stdout = new PassThrough();
		child.stderr = new PassThrough();
		child.stdin = new PassThrough();
		let buf = "";
		child.stdin.on("data", (chunk) => {
			buf += chunk.toString("utf8");
			let nl;
			while ((nl = buf.indexOf("\n")) !== -1) {
				const line = buf.slice(0, nl).trim();
				buf = buf.slice(nl + 1);
				if (!line) continue;
				const req = JSON.parse(line);
				const data = onCommand(req);
				child.stdout.write(`${JSON.stringify({ id: req.id, ok: true, data })}\n`);
			}
		});
		child.kill = () => {
			child.killed = true;
			child.exitCode = 0;
			queueMicrotask(() => child.emit("exit", 0, null));
			return true;
		};
		return child;
	};
}

function readFileHeaderBytes(filePath) {
	const fd = fs.openSync(filePath, "r");
	try {
		const buf = Buffer.alloc(3);
		const bytesRead = fs.readSync(fd, buf, 0, 3, 0);
		return buf.subarray(0, bytesRead);
	} finally {
		fs.closeSync(fd);
	}
}

test("RT-R2-24: Win32DesktopWorker launches via -ExecutionPolicy Bypass -File temp .ps1 with UTF-8 BOM and 25s timeout", async () => {
	assert.equal(DEFAULT_REQUEST_TIMEOUT_MS, 25_000);
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-w32-ps1-"));
	try {
		const ps1Path = ensureWorkerScriptFile(tmpDir);
		assert.ok(ps1Path.endsWith(".ps1"));
		const bomBytes = readFileHeaderBytes(ps1Path);
		// Must start with UTF-8 BOM (EF BB BF) for PowerShell 5.1 UTF-8 parsing!
		assert.deepEqual([...bomBytes], [0xef, 0xbb, 0xbf]);
		const stat = fs.statSync(ps1Path);
		assert.equal(stat.size, Buffer.byteLength(WIN32_WORKER_SCRIPT, "utf8") + 3);

		// Script itself uses UTF8Encoding($false) StreamReader/StreamWriter, Infinity/NaN guard, int64-checked ROI monitor origin, and Clipboard::Clear()
		const expectedTokens = [
			"System.Text.UTF8Encoding($false)",
			"System.IO.StreamReader",
			"System.IO.StreamWriter",
			"[double]::IsInfinity($r.X)",
			"([int64]$rx + [int64]$rw) -gt [int64]$b.Width",
			"New-Object System.Drawing.Rectangle(($b.X + $rx), ($b.Y + $ry), $rw, $rh)",
			"[System.Windows.Forms.Clipboard]::Clear()",
		];
		for (const token of expectedTokens) {
			assert.notEqual(WIN32_WORKER_SCRIPT.indexOf(token), -1, `Missing expected worker primitive: ${token}`);
		}

		// Runtime check on Windows PowerShell 5.1: full worker script parses cleanly and ROI bounds math handles secondary monitor offset & rejects overflow
		if (process.platform === "win32") {
			const roiStart = WIN32_WORKER_SCRIPT.indexOf("if ($p.roi) {");
			const roiEnd = WIN32_WORKER_SCRIPT.indexOf("} else { $rect = $b }", roiStart);
			assert.ok(roiStart !== -1 && roiEnd !== -1, "Expected ROI block in WIN32_WORKER_SCRIPT");
			const roiBlock = WIN32_WORKER_SCRIPT.slice(roiStart, roiEnd + "} else { $rect = $b }".length);
			const psProbe = [
				"$ErrorActionPreference = 'Stop'",
				"$tokens = $null; $errors = $null",
				`[void][System.Management.Automation.Language.Parser]::ParseFile('${ps1Path.replace(/'/g, "''")}', [ref]$tokens, [ref]$errors)`,
				"if ($errors.Count -gt 0) { throw ('PS_PARSE_ERROR: ' + ($errors[0].Message)) }",
				"Add-Type -AssemblyName System.Drawing",
				"$b = New-Object System.Drawing.Rectangle(-1920, 100, 1920, 1080)",
				"$p = @{ roi = @{ x = 50; y = 25; width = 300; height = 200 } }",
				roiBlock,
				"if ($rect.X -ne -1870 -or $rect.Y -ne 125 -or $rect.Width -ne 300 -or $rect.Height -ne 200) { throw ('ROI_OFFSET_BAD: ' + $rect.ToString()) }",
				"$p = @{ roi = @{ x = 1800; y = 0; width = 200; height = 100 } }",
				"$overflowCaught = $false",
				`try { ${roiBlock} } catch { $overflowCaught = $_.Exception.Message.Contains('INVALID_ROI') }`,
				"if (-not $overflowCaught) { throw 'ROI_OVERFLOW_NOT_REJECTED' }",
				"$p = @{ roi = @{ x = -1; y = 0; width = 100; height = 100 } }",
				"$negCaught = $false",
				`try { ${roiBlock} } catch { $negCaught = $_.Exception.Message.Contains('INVALID_ROI') }`,
				"if (-not $negCaught) { throw 'ROI_NEGATIVE_NOT_REJECTED' }",
				"$p = @{ roi = @{ x = 0; y = 0; width = 0; height = 100 } }",
				"$zeroCaught = $false",
				`try { ${roiBlock} } catch { $zeroCaught = $_.Exception.Message.Contains('INVALID_ROI') }`,
				"if (-not $zeroCaught) { throw 'ROI_ZERO_WIDTH_NOT_REJECTED' }",
				"Write-Output 'ROI_OK'",
			].join("\n");
			const out = execFileSync(
				"powershell.exe",
				["-NoProfile", "-NonInteractive", "-Command", psProbe],
				{ encoding: "utf8", timeout: 10_000 },
			).trim();
			assert.equal(out, "ROI_OK");
		}

		const spawns = [];
		const worker = new Win32DesktopWorker({
			platform: "win32",
			spawnFn: makeCaptureWin32Spawn(spawns, () => ({ pong: true })),
		});
		const res = await worker.call("ping", {});
		assert.equal(res.ok, true);
		assert.equal(spawns.length, 1);
		assert.equal(spawns[0].args.includes("-EncodedCommand"), false, "Must NOT use 32KB-limited -EncodedCommand");
		assert.ok(spawns[0].args.includes("-ExecutionPolicy"));
		assert.ok(spawns[0].args.includes("Bypass"));
		const fileIdx = spawns[0].args.indexOf("-File");
		assert.ok(fileIdx > 0 && spawns[0].args[fileIdx + 1]?.endsWith(".ps1"));
		await worker.dispose();
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("Win32DesktopWorker heals truncated cached .ps1 atomically and cleans up tmp on fsync failure", () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-w32-atomic-"));
	try {
		const ps1Path = ensureWorkerScriptFile(tmpDir);
		const expectedSize = Buffer.byteLength(WIN32_WORKER_SCRIPT, "utf8") + 3;
		assert.equal(fs.statSync(ps1Path).size, expectedSize);

		// Truncated/corrupted cached .ps1 must be atomically rewritten with full UTF-8 BOM payload
		fs.writeFileSync(ps1Path, "", "utf8");
		const healedPath = ensureWorkerScriptFile(tmpDir);
		assert.equal(healedPath, ps1Path);
		assert.equal(fs.statSync(healedPath).size, expectedSize);
		assert.deepEqual([...readFileHeaderBytes(healedPath)], [0xef, 0xbb, 0xbf]);

		// Fsync failure during atomic write must leave no orphaned .tmp-* file
		const tmpFail = fs.mkdtempSync(path.join(os.tmpdir(), "dente-w32-fsyncfail-"));
		const origFsyncSync = fs.fsyncSync;
		fs.fsyncSync = () => {
			throw new Error("SIMULATED_PS1_FSYNC_FAIL");
		};
		try {
			assert.throws(() => ensureWorkerScriptFile(tmpFail), /SIMULATED_PS1_FSYNC_FAIL/);
			assert.deepEqual(fs.readdirSync(tmpFail), []);
		} finally {
			fs.fsyncSync = origFsyncSync;
			fs.rmSync(tmpFail, { recursive: true, force: true });
		}

		// Symlinked worker script path must be refused instead of executed or overwritten
		const symDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-w32-sym-"));
		const outsideTarget = path.join(symDir, "outside.ps1");
		fs.writeFileSync(outsideTarget, "OUTSIDE_PS1", "utf8");
		const symScriptPath = path.join(symDir, path.basename(ps1Path));
		let symCreated = false;
		try {
			fs.symlinkSync(outsideTarget, symScriptPath, "file");
			symCreated = true;
		} catch (err) {
			if (!err || (err.code !== "EPERM" && err.code !== "EACCES")) throw err;
		}
		try {
			if (symCreated) {
				assert.throws(() => ensureWorkerScriptFile(symDir), /symlink/i);
			}
		} finally {
			fs.rmSync(symDir, { recursive: true, force: true });
		}
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("RT-R2-22: osControlBridge unpacks worker data and returns honest ok:false on found:false / focused:false / data.ok:false", async () => {
	const spawns = [];
	const worker = new Win32DesktopWorker({
		platform: "win32",
		spawnFn: makeCaptureWin32Spawn(spawns, (req) => {
			if (req.op === "ui.click_element") return { found: false, error: "UI element not found" };
			if (req.op === "ui.set_value") return { found: true, ok: false, error: "No ValuePattern" };
			if (req.op === "windows.focus") return { focused: false };
			if (req.op === "ui.read_value") return { found: true, value: "Пациент Иванов" };
			return { ok: true };
		}),
	});
	const bridge = createOsControlBridge({ platform: "win32", worker });
	try {
		const clickMissing = await bridge.performUiAutomationAction("click_element", { name: "MissingBtn" });
		assert.equal(clickMissing.ok, false);
		assert.equal(clickMissing.found, false);
		assert.equal(clickMissing.code, "UI_ELEMENT_NOT_FOUND");

		const setUnsupported = await bridge.performUiAutomationAction("set_value", { name: "Label", value: "x" });
		assert.equal(setUnsupported.ok, false);

		const focusFailed = await bridge.performWindowAction("focus", { hwnd: 12345 });
		assert.equal(focusFailed.ok, false);
		assert.equal(focusFailed.focused, false);
		assert.equal(focusFailed.code, "WINDOW_FOCUS_FAILED");

		const readOk = await bridge.performUiAutomationAction("read_value", { name: "PatientName" });
		assert.equal(readOk.ok, true);
		assert.equal(readOk.value, "Пациент Иванов");
	} finally {
		await bridge.dispose();
	}
});

test("RT-R2-23: PG18 postmaster.pid & DENTE_PG_PID return 403 PROTECTED_PID and inspectProcess queries Get-Process -Id directly", async () => {
	const tmpPgDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-pgpid-"));
	fs.writeFileSync(path.join(tmpPgDir, "postmaster.pid"), "54321\nC:\\pgdata\n1700000000\n5432\n", "utf8");
	assert.equal(readPostmasterPid(tmpPgDir), 54321);

	const execCalls = [];
	const bridge = createOsControlBridge({
		platform: "win32",
		pgDataDir: tmpPgDir,
		execFileAsyncFn: async (cmd, args) => {
			execCalls.push({ cmd, args: [...args] });
			return {
				stdout: JSON.stringify({
					Id: 88888,
					ProcessName: "notepad",
					MainWindowTitle: "Notes",
					MemoryMb: 12.5,
					CPU: 0.42,
				}),
				stderr: "",
			};
		},
	});
	try {
		// Kill PG18 postmaster PID must be refused immediately without invoking taskkill
		const killPg = await bridge.performProcessAction("kill", { pid: 54321 });
		assert.equal(killPg.ok, false);
		assert.equal(killPg.code, "PROTECTED_PID");
		assert.equal(execCalls.length, 0);

		// inspectProcess must query Get-Process -Id 88888 directly (no 200-item list truncation)
		const inspected = await bridge.performProcessAction("inspect", { pid: 88888 });
		assert.equal(inspected.ok, true);
		assert.equal(inspected.process.pid, 88888);
		assert.equal(inspected.process.name, "notepad");
		assert.equal(execCalls.length, 1);
		assert.ok(execCalls[0].args.join(" ").includes("Get-Process -Id 88888"));
	} finally {
		await bridge.dispose();
		fs.rmSync(tmpPgDir, { recursive: true, force: true });
	}
});

test("Security: killProcess blocks postgres/pg_ctl/postmaster/DENTE by process name, fails closed on inspect error, and denteHwAgentServer guards all 7 OS routes", async () => {
	const procTable = new Map([
		[41111, { Id: 41111, ProcessName: "postgres", MainWindowTitle: "", MemoryMb: 40, CPU: 1.2 }],
		[41112, { Id: 41112, ProcessName: "pg_ctl", MainWindowTitle: "", MemoryMb: 5, CPU: 0.1 }],
		[41113, { Id: 41113, ProcessName: "postmaster", MainWindowTitle: "", MemoryMb: 42, CPU: 0.5 }],
		[41114, { Id: 41114, ProcessName: "DENTE Dental CRM", MainWindowTitle: "DENTE", MemoryMb: 120, CPU: 3.4 }],
		[42222, { Id: 42222, ProcessName: "notepad", MainWindowTitle: "Notes", MemoryMb: 10, CPU: 0.2 }],
	]);
	const execCalls = [];
	const bridge = createOsControlBridge({
		platform: "win32",
		execFileAsyncFn: async (cmd, args) => {
			execCalls.push({ cmd, args: [...args] });
			if (cmd === "taskkill.exe") {
				return { stdout: "", stderr: "" };
			}
			const joined = args.join(" ");
			const match = joined.match(/Get-Process -Id (\d+)/);
			const pid = match ? Number(match[1]) : 0;
			if (pid === 43333) {
				throw new Error("access denied during inspect");
			}
			const row = procTable.get(pid);
			return { stdout: row ? JSON.stringify(row) : "", stderr: "" };
		},
	});
	const agent = await startDenteHwAgentServer({
		port: 0,
		pairingToken: "tok-os-all7-guard",
		osControlToken: "tok-os-all7-os-secret",
		osControlBridge: bridge,
	});
	try {
		// All 7 OS endpoints (+ /api/os/screen alias) reject missing token with 401, hw-only token with 401, and bad Origin with 403
		const osEndpoints = [
			["GET", "/api/os/windows"],
			["GET", "/api/os/clipboard"],
			["POST", "/api/os/input"],
			["GET", "/api/os/ui-tree"],
			["POST", "/api/os/screen"],
			["POST", "/api/os/screen/capture"],
			["GET", "/api/os/processes"],
			["GET", "/api/os/system"],
		];
		for (const [method, route] of osEndpoints) {
			const noTok = await fetch(`${agent.baseUrl}${route}`, {
				method,
				...(method === "POST" ? { headers: { "content-type": "application/json" }, body: "{}" } : {}),
			});
			assert.equal(noTok.status, 401, `${method} ${route} must require X-Dente-Os-Token`);

			const hwTokOnly = await fetch(`${agent.baseUrl}${route}`, {
				method,
				headers: {
					"x-dente-agent-token": "tok-os-all7-guard",
					...(method === "POST" ? { "content-type": "application/json" } : {}),
				},
				...(method === "POST" ? { body: "{}" } : {}),
			});
			assert.equal(hwTokOnly.status, 401, `${method} ${route} must reject hw pairingToken`);

			const badOrigin = await fetch(`${agent.baseUrl}${route}`, {
				method,
				headers: {
					origin: "https://evil.example",
					"x-dente-os-token": "tok-os-all7-os-secret",
					...(method === "POST" ? { "content-type": "application/json" } : {}),
				},
				...(method === "POST" ? { body: "{}" } : {}),
			});
			assert.equal(badOrigin.status, 403, `${method} ${route} must reject disallowed Origin`);
		}

		const headers = {
			"x-dente-os-token": "tok-os-all7-os-secret",
			"content-type": "application/json",
		};
		for (const protectedPid of [41111, 41112, 41113, 41114]) {
			const res = await fetch(`${agent.baseUrl}/api/os/processes`, {
				method: "POST",
				headers,
				body: JSON.stringify({ action: "kill", pid: protectedPid }),
			});
			assert.equal(res.status, 403, `Protected name PID ${protectedPid} must return 403`);
			const json = await res.json();
			assert.equal(json.code, "PROTECTED_PID");
		}
		assert.equal(
			execCalls.some((c) => c.cmd === "taskkill.exe"),
			false,
			"taskkill.exe must never run for protected process names",
		);

		// Inspect failure fails closed without invoking taskkill.exe
		const failClosed = await bridge.performProcessAction("kill", { pid: 43333 });
		assert.equal(failClosed.ok, false);
		assert.equal(failClosed.code, "PROCESS_INSPECT_FAILED");
		assert.equal(execCalls.some((c) => c.cmd === "taskkill.exe"), false);

		// Unprotected process (notepad) proceeds to taskkill.exe after inspection
		const killed = await bridge.performProcessAction("kill", { pid: 42222 });
		assert.equal(killed.ok, true);
		assert.equal(killed.killed, true);
		const killCalls = execCalls.filter((c) => c.cmd === "taskkill.exe");
		assert.equal(killCalls.length, 1);
		assert.deepEqual(killCalls[0].args, ["/PID", "42222", "/T", "/F"]);
	} finally {
		await agent.close();
		await bridge.dispose();
	}
});

test("Security: /api/os/screen/capture enforces outputDir allowlist against traversal, sibling prefix, UNC/device paths, and symlink escapes", async () => {
	const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-cap-guard-"));
	const allowedCaptures = path.join(tmpRoot, "dente-captures");
	const allowedDropzone = path.join(tmpRoot, "dropzone");
	const siblingEvil = path.join(tmpRoot, "dente-captures-evil");
	const outsideDir = path.join(tmpRoot, "outside");
	fs.mkdirSync(allowedCaptures, { recursive: true });
	fs.mkdirSync(allowedDropzone, { recursive: true });
	fs.mkdirSync(siblingEvil, { recursive: true });
	fs.mkdirSync(outsideDir, { recursive: true });

	const symlinkEscape = path.join(allowedCaptures, "link-out");
	fs.symlinkSync(outsideDir, symlinkEscape, "dir");
	const danglingLink = path.join(allowedCaptures, "dangling-out");
	fs.symlinkSync(path.join(outsideDir, "missing-leaf"), danglingLink, "dir");

	const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
	let captureCalls = 0;
	const fakeElectron = {
		screen: { getAllDisplays: () => [{ size: { width: 800, height: 600 } }] },
		desktopCapturer: {
			getSources: async () => {
				captureCalls += 1;
				return [
					{
						id: "screen:0:0",
						thumbnail: {
							isEmpty: () => false,
							getSize: () => ({ width: 800, height: 600 }),
							toPNG: () => fakePng,
						},
					},
				];
			},
		},
	};

	const prevCapturesEnv = process.env.DENTE_CAPTURES_DIR;
	const prevDropzoneEnv = process.env.DENTAL_DROPZONE_PATH;
	process.env.DENTE_CAPTURES_DIR = allowedCaptures;
	process.env.DENTAL_DROPZONE_PATH = allowedDropzone;

	const agent = await startDenteHwAgentServer({
		port: 0,
		pairingToken: "tok-cap-guard",
		osControlToken: "tok-cap-os-secret",
		osControlBridge: createOsControlBridge({
			electronApi: fakeElectron,
			platform: "win32",
		}),
	});

	try {
		const headers = {
			"x-dente-os-token": "tok-cap-os-secret",
			"content-type": "application/json",
		};
		const forbiddenDirs = [
			"../..",
			`${allowedCaptures}\\..\\outside`,
			`${allowedCaptures}\\..\\dente-captures`,
			`${allowedCaptures}/../dente-captures`,
			"C:\\Windows\\Temp",
			siblingEvil,
			symlinkEscape,
			path.join(symlinkEscape, "nested-new"),
			danglingLink,
			path.join(danglingLink, "nested-new"),
			"\\\\attacker-server\\share\\captures",
			"\\\\?\\C:\\Windows\\Temp",
			"//attacker-server/share",
			12345,
			"   ",
		];

		for (const badDir of forbiddenDirs) {
			const res = await fetch(`${agent.baseUrl}/api/os/screen/capture`, {
				method: "POST",
				headers,
				body: JSON.stringify({ outputDir: badDir, saveToDisk: true }),
			});
			assert.equal(res.status, 403, `Expected 403 for outputDir=${JSON.stringify(badDir)}, got ${res.status}`);
			const json = await res.json();
			assert.equal(json.ok, false);
			assert.equal(json.code, "OUTPUT_DIR_FORBIDDEN");
		}
		assert.equal(captureCalls, 0, "captureScreen must fail fast before capturing screen on forbidden outputDir");
		assert.equal(fs.readdirSync(siblingEvil).length, 0);
		assert.equal(fs.readdirSync(outsideDir).length, 0);

		// Valid default (omitted outputDir) writes inside DENTE_CAPTURES_DIR
		const okDefault = await fetch(`${agent.baseUrl}/api/os/screen/capture`, {
			method: "POST",
			headers,
			body: JSON.stringify({ saveToDisk: true }),
		});
		assert.equal(okDefault.status, 200);
		const okDefaultJson = await okDefault.json();
		assert.equal(okDefaultJson.ok, true);
		assert.equal(fs.existsSync(okDefaultJson.savedPath), true);
		assert.equal(path.dirname(okDefaultJson.savedPath), path.resolve(allowedCaptures));

		// Valid subdir inside DENTAL_DROPZONE_PATH (including non-existent patient subdir)
		const patientDropDir = path.join(allowedDropzone, "org-1", "pat-1");
		const okDropzone = await fetch(`${agent.baseUrl}/api/os/screen/capture`, {
			method: "POST",
			headers,
			body: JSON.stringify({ outputDir: patientDropDir, saveToDisk: true }),
		});
		assert.equal(okDropzone.status, 200);
		const okDropzoneJson = await okDropzone.json();
		assert.equal(okDropzoneJson.ok, true);
		assert.equal(fs.existsSync(okDropzoneJson.savedPath), true);
		assert.equal(path.dirname(okDropzoneJson.savedPath), path.resolve(patientDropDir));
		assert.equal(captureCalls, 2);
	} finally {
		await agent.close();
		if (prevCapturesEnv === undefined) delete process.env.DENTE_CAPTURES_DIR;
		else process.env.DENTE_CAPTURES_DIR = prevCapturesEnv;
		if (prevDropzoneEnv === undefined) delete process.env.DENTAL_DROPZONE_PATH;
		else process.env.DENTAL_DROPZONE_PATH = prevDropzoneEnv;
		fs.rmSync(tmpRoot, { recursive: true, force: true });
	}
});

test("RT-R2-24: denteHwAgentServer uses injected activePrinterBridge on /api/hw/print-escpos and /api/hw/print-label", async () => {
	const calls = [];
	const mockPrinterBridge = {
		getSystemPrinters: async () => [],
		getWindowsSerialPorts: async () => [],
		printEscPosReceipt: async (body) => {
			calls.push({ op: "escpos", body });
			return { success: true, jobId: "mock-escpos-1" };
		},
		printRawSpoolerBytes: async (args) => {
			calls.push({ op: "raw", printerName: args.printerName, bytes: args.rawBuffer.length });
			return { success: true, jobId: "mock-raw-1" };
		},
		printThermalLabel: async (body) => {
			calls.push({ op: "label", body });
			return { success: true, jobId: "mock-label-1" };
		},
	};
	const agent = await startDenteHwAgentServer({
		port: 0,
		pairingToken: "tok-printer-override-r4a",
		printerBridge: mockPrinterBridge,
	});
	try {
		const headers = {
			"x-dente-agent-token": "tok-printer-override-r4a",
			"content-type": "application/json",
		};
		const r1 = await fetch(`${agent.baseUrl}/api/hw/print-escpos`, {
			method: "POST",
			headers,
			body: JSON.stringify({ text: "DENTE" }),
		});
		assert.equal(r1.status, 200);
		assert.equal((await r1.json()).jobId, "mock-escpos-1");

		const r2 = await fetch(`${agent.baseUrl}/api/hw/print-label`, {
			method: "POST",
			headers,
			body: JSON.stringify({ printerName: "Zebra", rawBase64: Buffer.from("ZPL").toString("base64") }),
		});
		assert.equal(r2.status, 200);
		assert.equal((await r2.json()).jobId, "mock-raw-1");

		const r3 = await fetch(`${agent.baseUrl}/api/hw/print-label`, {
			method: "POST",
			headers,
			body: JSON.stringify({ title: "Бирка стерилизации" }),
		});
		assert.equal(r3.status, 200);
		assert.equal((await r3.json()).jobId, "mock-label-1");

		assert.deepEqual(
			calls.map((c) => c.op),
			["escpos", "raw", "label"],
		);
	} finally {
		await agent.close();
	}
});
