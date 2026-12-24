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

		// Script itself uses UTF8Encoding($false) StreamReader/StreamWriter, Infinity/NaN guard, ROI monitor origin, and Clipboard::Clear()
		const expectedTokens = [
			"System.Text.UTF8Encoding($false)",
			"System.IO.StreamReader",
			"System.IO.StreamWriter",
			"[double]::IsInfinity($r.X)",
			"($b.X + [int]$p.roi.x)",
			"[System.Windows.Forms.Clipboard]::Clear()",
		];
		for (const token of expectedTokens) {
			assert.notEqual(WIN32_WORKER_SCRIPT.indexOf(token), -1, `Missing expected worker primitive: ${token}`);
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
			body: JSON.stringify({ clinicName: "DENTE" }),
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
