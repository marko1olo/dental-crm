/**
 * @file electron/__tests__/redteam09ElectronFixes.test.mjs
 * @description Real unit tests for Electron RT-AG-09 fixes:
 * 1. osControlBridge.captureScreen returns compact metadata (< 2 KB, zero base64 by default) with sha256.
 * 2. Win32DesktopWorker kills and respawns hung STA worker on WIN32_OP_TIMEOUT so subsequent calls succeed.
 * 3. denteHwAgentServer passes getMainWindow function (not { skipQuery }) into printerBridge.getSystemPrinters.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";

import { startDenteHwAgentServer } from "../src/denteHwAgentServer.cjs";
import { createOsControlBridge } from "../src/osControlBridge.cjs";
import { Win32DesktopWorker } from "../src/win32DesktopWorker.cjs";

test("RT-AG-09a: captureScreen returns < 2 KB metadata with sha256 and zero base64 dataUriThumbnail by default", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-rt09-cap-"));
	try {
		const fakePng = Buffer.alloc(64 * 1024, 0x42);
		const fakeElectron = {
			screen: {
				getAllDisplays: () => [{ size: { width: 1440, height: 900 } }],
			},
			desktopCapturer: {
				getSources: async () => [
					{
						id: "screen:0:0",
						thumbnail: {
							isEmpty: () => false,
							getSize: () => ({ width: 1440, height: 900 }),
							toPNG: () => fakePng,
						},
					},
				],
			},
			nativeImage: {
				createFromBuffer: () => ({
					isEmpty: () => false,
					getSize: () => ({ width: 1440, height: 900 }),
					resize: () => ({
						isEmpty: () => false,
						toJPEG: () => Buffer.from("jpeg-small"),
					}),
				}),
			},
		};
		const bridge = createOsControlBridge({ electronApi: fakeElectron, platform: "win32", capturesDir: tmpDir });
		const res = await bridge.captureScreen({ outputDir: tmpDir, saveToDisk: true });
		assert.equal(res.ok, true);
		assert.equal(typeof res.filePath, "string");
		assert.equal(typeof res.sha256, "string");
		assert.equal(res.sha256.length, 64);
		assert.equal(res.bytes, fakePng.length);
		assert.equal("dataUriThumbnail" in res, false, "dataUriThumbnail MUST be omitted by default");
		assert.ok(JSON.stringify(res).length < 2048, `Expected JSON < 2 KB, got ${JSON.stringify(res).length}`);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("RT-AG-09b: Win32DesktopWorker kills hung child on WIN32_OP_TIMEOUT and respawns fresh STA worker", async () => {
	let spawnCount = 0;
	const spawnedChildren = [];

	const spawnFn = () => {
		spawnCount += 1;
		const myIndex = spawnCount;
		const child = new EventEmitter();
		child.pid = 80000 + myIndex;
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
				// Worker #1 hangs forever on op === "hang.op"; Worker #2 answers immediately
				if (myIndex === 1 && req.op === "hang.op") {
					continue;
				}
				child.stdout.write(`${JSON.stringify({ id: req.id, ok: true, data: { workerIndex: myIndex } })}\n`);
			}
		});
		child.kill = () => {
			child.killed = true;
			child.exitCode = 1;
			queueMicrotask(() => child.emit("exit", 1, null));
			return true;
		};
		spawnedChildren.push(child);
		return child;
	};

	const worker = new Win32DesktopWorker({
		platform: "win32",
		spawnFn,
		requestTimeoutMs: 60,
	});

	try {
		const timedOut = await worker.call("hang.op", {}, { timeoutMs: 40 });
		assert.equal(timedOut.ok, false);
		assert.equal(timedOut.code, "WIN32_OP_TIMEOUT");
		assert.equal(spawnedChildren[0]?.killed, true, "Hung STA worker #1 MUST be killed on timeout");
		assert.equal(spawnCount, 2, "Fresh STA worker #2 MUST be respawned after timeout");

		const recovered = await worker.call("ping.op", {}, { timeoutMs: 200 });
		assert.equal(recovered.ok, true);
		assert.equal(recovered.data?.workerIndex, 2);
	} finally {
		await worker.dispose();
	}
});

test("RT-AG-09d: denteHwAgentServer passes getMainWindow function into printerBridge.getSystemPrinters", async () => {
	const receivedArgs = [];
	const fakeWindow = { id: "main-win-1" };
	const getMainWindow = () => fakeWindow;

	const srv = await startDenteHwAgentServer({
		port: 0,
		pairingToken: "rt09-test-token",
		getMainWindow,
		printerBridge: {
			getSystemPrinters: async (arg) => {
				receivedArgs.push(arg);
				return [{ name: "HP LaserJet", isDefault: true, status: 0, isThermal: false }];
			},
			getWindowsSerialPorts: async () => [],
		},
		twainBridge: {
			getTwainDevices: async () => [],
		},
	});

	try {
		const payload = await new Promise((resolve, reject) => {
			const req = http.get(
				`${srv.baseUrl}/api/hw/devices`,
				{ headers: { "X-Dente-Agent-Token": "rt09-test-token" } },
				(res) => {
					let raw = "";
					res.on("data", (c) => { raw += c; });
					res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(raw) }));
				},
			);
			req.on("error", reject);
		});

		assert.equal(payload.status, 200);
		assert.equal(receivedArgs.length, 1);
		assert.equal(receivedArgs[0], getMainWindow, "getSystemPrinters MUST receive getMainWindow function");
		assert.equal(receivedArgs[0](), fakeWindow);
		assert.equal(payload.body.printers[0]?.name, "HP LaserJet");
	} finally {
		await srv.close();
	}
});
