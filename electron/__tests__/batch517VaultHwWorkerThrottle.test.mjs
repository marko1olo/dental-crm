import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, it } from "node:test";

import desktopMain from "../main.cjs";
import autoBackup from "../src/autoBackupVaultRunner.cjs";
import hwAgent from "../src/denteHwAgentServer.cjs";
import supervisor from "../src/embeddedServerSupervisor.cjs";
import { createOsControlBridge } from "../src/osControlBridge.cjs";
import updater from "../src/windowLifecycleAndUpdater.cjs";
import {
	DESKTOP_WORKER_ACCESS_MASK,
	MAX_STDOUT_LINE_BYTES,
	WIN32_WORKER_SCRIPT,
	Win32DesktopWorker,
} from "../src/win32DesktopWorker.cjs";

const tempDirs = [];
const activeClosers = [];

function makeTempDir(prefix = "dente-b517-") {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

afterEach(async () => {
	while (activeClosers.length > 0) {
		const closeFn = activeClosers.pop();
		await closeFn();
	}
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir && fs.existsSync(dir)) {
			fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		}
	}
});

describe("Batch517 Audit35-RO: Backup auth backoff, cold pgdata throttle, HW/OS token split, Win32 worker & OS bridge", () => {
	it("1. autoBackupVaultRunner counts 401/403 in consecutiveDeltaFailures, emits auth alert, exposes getStatus(), and reports runVaultBackupCycle fallback", async () => {
		const alerts = [];
		let tickCount = 0;
		const scheduler = autoBackup.createAutoBackupScheduler({
			nodeRole: "server_host",
			allowShortIntervalForTest: true,
			intervalMs: 60_000,
			deltaIntervalMs: 15,
			runBackupCycleFn: async () => ({
				success: true,
				mode: "pg_dump",
				apiFallbackReason: "HTTP 401",
				apiStatus: 401,
			}),
			triggerOffsitePushFn: async () => {
				tickCount += 1;
				return {
					ok: false,
					status: 401,
					authFailed: true,
					deferred: false,
					error: "HTTP 401",
					messageRu: "Локальный сервер отклонил запрос резервного копирования.",
				};
			},
			onBackupAlert: (alert) => alerts.push(alert),
		});
		scheduler.start();
		activeClosers.push(async () => scheduler.stop());

		await new Promise((r) => setTimeout(r, 90));
		scheduler.stop();

		const status = scheduler.getStatus();
		assert.ok(tickCount >= 1);
		assert.ok(status.consecutiveDeltaFailures >= 1, "401 must increment consecutiveDeltaFailures");
		assert.equal(status.lastDeltaStatus, "auth_failed");
		assert.equal(status.lastDeltaAuthError, true);
		assert.equal(status.lastBackupAuthError, true);
		assert.ok(alerts.some((a) => a.kind === "offsite_auth_failed" && a.status === 401));

		// Real HTTP 401 against triggerOffsiteBackupAndDeltaPush returns authFailed=true and messageRu
		const authFailSrv = http.createServer((_req, res) => {
			res.writeHead(401, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ error: "AuthRequired" }));
		});
		await new Promise((r) => authFailSrv.listen(0, "127.0.0.1", r));
		activeClosers.push(() => new Promise((r) => authFailSrv.close(r)));
		const failBaseUrl = `http://127.0.0.1:${authFailSrv.address().port}`;

		const pushRes = await autoBackup.triggerOffsiteBackupAndDeltaPush({
			nodeRole: "solo_local",
			nodeId: "b517-401-node",
			apiBaseUrl: failBaseUrl,
			authToken: "bad-vault-token",
			freeMemoryBytes: 2 * 1024 * 1024 * 1024,
		});
		assert.equal(pushRes.ok, false);
		assert.equal(pushRes.status, 401);
		assert.equal(pushRes.authFailed, true);
		assert.ok(typeof pushRes.messageRu === "string" && pushRes.messageRu.length > 10);

		// runVaultBackupCycle falls back to encrypted pg_dump and exposes apiFallbackReason + apiStatus
		const tmpRoot = makeTempDir("dente-b517-fallback-");
		const fakeDump = path.join(tmpRoot, "dump.cjs");
		fs.writeFileSync(fakeDump, 'process.stdout.write("SELECT 1;\\n");\n', "utf8");
		const cycleRes = await autoBackup.runVaultBackupCycle({
			apiBaseUrl: failBaseUrl,
			authToken: "bad-vault-token",
			vaultDir: path.join(tmpRoot, "vault"),
			pgDumpPath: process.execPath,
			spawnFn: (_bin, _args, opts) => spawn(process.execPath, [fakeDump], opts),
			encryptionKey: "0123456789abcdef0123456789abcdef",
		});
		assert.equal(cycleRes.success, true);
		assert.equal(cycleRes.mode, "pg_dump");
		assert.equal(cycleRes.apiStatus, 401);
		assert.equal(cycleRes.apiFallbackReason, "HTTP 401");
	});

	it("2. windowLifecycleAndUpdater copyDirectoryThrottled uses TokenBucketThrottleTransform, checks ENOSPC/diskSentinel, rejects symlinks, and stages snapshots atomically", async () => {
		const tmpRoot = makeTempDir("dente-b517-pgcopy-");
		const userDataDir = path.join(tmpRoot, "userData");
		const pgDataDir = path.join(userDataDir, "pgdata");
		const nested = path.join(pgDataDir, "base", "16389");
		fs.mkdirSync(nested, { recursive: true });
		fs.writeFileSync(path.join(pgDataDir, "PG_VERSION"), "18\n", "utf8");
		fs.writeFileSync(path.join(nested, "rel1"), "CLINICAL_DATA_PAYLOAD", "utf8");

		// Insufficient disk space fails closed with ENOSPC and leaves no partial dir
		await assert.rejects(
			() =>
				updater.createColdPgDataSnapshot(pgDataDir, userDataDir, "2.5.0", {
					statfsFn: async () => ({ bsize: 4096, bavail: 10 }),
				}),
			(err) => err?.code === "ENOSPC",
		);
		const tmpPreDir = path.join(userDataDir, "backups", "pre-update");
		assert.deepEqual(fs.readdirSync(tmpPreDir), []);

		// DiskSpaceSentinel critical mid-run blocks copy cleanly
		await assert.rejects(
			() =>
				updater.copyDirectoryThrottled(pgDataDir, path.join(tmpRoot, "out-sentinel"), {
					skipDiskCheck: true,
					diskSentinel: { shouldPauseHeavyTasks: () => true },
				}),
			(err) => err?.code === "ENOSPC",
		);

		// Symlink inside pgdata is rejected fail-closed
		const symPg = path.join(tmpRoot, "sym-pgdata");
		const outside = path.join(tmpRoot, "secret.txt");
		fs.mkdirSync(symPg, { recursive: true });
		fs.writeFileSync(path.join(symPg, "PG_VERSION"), "18\n", "utf8");
		fs.writeFileSync(outside, "SECRET", "utf8");
		let symCreated = false;
		try {
			fs.symlinkSync(outside, path.join(symPg, "evil-link"), "file");
			symCreated = true;
		} catch (err) {
			if (!err || (err.code !== "EPERM" && err.code !== "EACCES")) throw err;
		}
		if (symCreated) {
			await assert.rejects(
				() => updater.createColdPgDataSnapshot(symPg, userDataDir, "2.6.0", { skipDiskCheck: true }),
				(err) => err?.code === "PGDATA_SYMLINK_FORBIDDEN",
			);
			assert.deepEqual(
				fs.readdirSync(tmpPreDir).filter((n) => n.startsWith("pgdata-before-v2.6.0-")),
				[],
			);
		}

		// Happy path uses TokenBucketThrottleTransform (<= 15 MB/s), atomically renames .tmp -> final, and reports progress
		const seenEvents = [];
		const snapDir = await updater.createColdPgDataSnapshot(pgDataDir, userDataDir, "2.7.0", {
			skipDiskCheck: true,
			bytesPerSec: 15 * 1024 * 1024,
			onProgress: (ev) => seenEvents.push(ev),
		});
		assert.ok(snapDir && !snapDir.endsWith(".tmp"));
		assert.equal(fs.readFileSync(path.join(snapDir, "base", "16389", "rel1"), "utf8"), "CLINICAL_DATA_PAYLOAD");
		assert.equal(seenEvents.length, 2);
		assert.deepEqual(
			fs.readdirSync(tmpPreDir).filter((n) => n.endsWith(".tmp")),
			[],
		);

		// Self-copy rejected
		await assert.rejects(
			() => updater.copyDirectoryThrottled(pgDataDir, path.join(pgDataDir, "child"), { skipDiskCheck: true }),
			(err) => err?.code === "PGDATA_COPY_SELF_CONTAINMENT",
		);
	});

	it("3. denteHwAgentServer separates hwToken vs opt-in osControlToken, validates printer/TWAIN/IPv6 Host, and closes keep-alive sockets promptly", async () => {
		// Rejects identical pairingToken and osControlToken
		assert.throws(
			() =>
				hwAgent.startDenteHwAgentServer({
					port: 0,
					pairingToken: "same-token-123456",
					osControlToken: "same-token-123456",
					getProtectedPids: () => [process.pid],
				}),
			/distinct/i,
		);
		// Rejects osControlToken without getProtectedPids or osControlBridge
		assert.throws(
			() =>
				hwAgent.startDenteHwAgentServer({
					port: 0,
					pairingToken: "hw-token-12345678",
					osControlToken: "os-token-87654321",
				}),
			/getProtectedPids/i,
		);

		// IPv6 loopback Host header validation
		assert.equal(hwAgent.isAllowedHostHeader("[::1]"), true);
		assert.equal(hwAgent.isAllowedHostHeader("[::1]:4190"), true);
		assert.equal(hwAgent.isAllowedHostHeader("[::1]:0"), false);
		assert.equal(hwAgent.isAllowedHostHeader("[::1]:99999"), false);
		assert.equal(hwAgent.isAllowedHostHeader("[::2]:4190"), false);

		// Printer name & TWAIN validation helpers
		assert.equal(hwAgent.validatePrinterName("Zebra GK420t").ok, true);
		assert.equal(hwAgent.validatePrinterName("Bad\u0000Name").ok, false);
		assert.equal(hwAgent.validatePrinterName("Bad\nName").ok, false);
		assert.equal(hwAgent.validatePrinterName("A".repeat(257)).ok, false);
		assert.equal(hwAgent.validateTwainRequestBody({ deviceId: "twain\u0000bad" }).ok, false);
		assert.equal(hwAgent.validateTwainRequestBody({ options: JSON.parse('{"__proto__":{"polluted":1}}') }).ok, false);

		// HW-only server: /api/hw/* works with pairingToken, /api/os/* returns 403 OsControlDisabled
		const hwOnlyPrinter = {
			getSystemPrinters: async () => [],
			getWindowsSerialPorts: async () => [],
			printEscPosReceipt: async () => ({ success: true }),
			printRawSpoolerBytes: async () => ({ success: true }),
			printThermalLabel: async () => ({ success: true }),
		};
		const hwOnlyAgent = await hwAgent.startDenteHwAgentServer({
			port: 0,
			pairingToken: "hw-only-secret-1234",
			printerBridge: hwOnlyPrinter,
		});
		const healthRes = await fetch(`${hwOnlyAgent.baseUrl}/health`);
		const healthJson = await healthRes.json();
		assert.equal(healthJson.osControlEnabled, false);
		assert.equal(healthJson.capabilities.guiInput, false);

		const osDisabled = await fetch(`${hwOnlyAgent.baseUrl}/api/os/windows`, {
			headers: { "x-dente-agent-token": "hw-only-secret-1234" },
		});
		assert.equal(osDisabled.status, 403);
		assert.equal((await osDisabled.json()).error, "OsControlDisabled");

		// Invalid printerName, rawBase64, and TWAIN deviceId return 400
		const badLabel = await fetch(`${hwOnlyAgent.baseUrl}/api/hw/print-label`, {
			method: "POST",
			headers: { "x-dente-agent-token": "hw-only-secret-1234", "content-type": "application/json" },
			body: JSON.stringify({ printerName: "Bad\u0000Printer" }),
		});
		assert.equal(badLabel.status, 400);

		const badB64 = await fetch(`${hwOnlyAgent.baseUrl}/api/hw/print-label`, {
			method: "POST",
			headers: { "x-dente-agent-token": "hw-only-secret-1234", "content-type": "application/json" },
			body: JSON.stringify({ printerName: "Zebra", rawBase64: "!!!not-base64!!!" }),
		});
		assert.equal(badB64.status, 400);

		const badTwain = await fetch(`${hwOnlyAgent.baseUrl}/api/hw/twain/acquire`, {
			method: "POST",
			headers: { "x-dente-agent-token": "hw-only-secret-1234", "content-type": "application/json" },
			body: JSON.stringify({ deviceId: "x".repeat(300) }),
		});
		assert.equal(badTwain.status, 400);

		// Valid /api/hw/print-label works immediately with hwToken
		const okLabel = await fetch(`${hwOnlyAgent.baseUrl}/api/hw/print-label`, {
			method: "POST",
			headers: { "x-dente-agent-token": "hw-only-secret-1234", "content-type": "application/json" },
			body: JSON.stringify({ printerName: "Zebra GK420t", title: "Бирка" }),
		});
		assert.equal(okLabel.status, 200);

		// Keep-alive socket does not block agent.close()
		const keepAliveAgent = new http.Agent({ keepAlive: true });
		const kaRes = await fetch(`${hwOnlyAgent.baseUrl}/health`, {
			headers: { Connection: "keep-alive" },
		});
		await kaRes.text();
		const closeStart = Date.now();
		await hwOnlyAgent.close();
		assert.ok(Date.now() - closeStart < 1500, "close() must closeAllConnections without waiting for keep-alive timeout");
		keepAliveAgent.destroy();

		// Supervisor generates osControlToken ONLY when opt-in enabled
		const tmpSupDir = makeTempDir("dente-b517-sup-");
		const fakeEntry = path.join(tmpSupDir, "server.js");
		fs.writeFileSync(fakeEntry, "// stub\n", "utf8");
		const defaultSup = await supervisor.ensureHwAgentStarted({ userDataDir: tmpSupDir, hwAgentPort: 0 });
		assert.equal(defaultSup.started, true);
		assert.equal(defaultSup.osControlEnabled, false);
		assert.equal(defaultSup.osControlToken, undefined);
		await supervisor.stopManagedServices();

		const optInSup = await supervisor.ensureHwAgentStarted({
			userDataDir: tmpSupDir,
			hwAgentPort: 0,
			enableOsControl: true,
		});
		assert.equal(optInSup.started, true);
		assert.equal(optInSup.osControlEnabled, true);
		assert.match(optInSup.osControlToken, /^[0-9a-f]{64}$/);
		assert.notEqual(optInSup.osControlToken, optInSup.pairingToken);
		await supervisor.stopManagedServices();
	});

	it("4. Win32DesktopWorker hardens script (try/finally drag/hotkey, SendInput count, CloseDesktop, file capture), serializes concurrent startup, and caps stdout JSONL lines", async () => {
		assert.equal(DESKTOP_WORKER_ACCESS_MASK, 0x00c3);
		assert.equal(WIN32_WORKER_SCRIPT.includes("0x01FF"), false);
		assert.ok(WIN32_WORKER_SCRIPT.includes("CloseDesktop"));
		assert.ok(WIN32_WORKER_SCRIPT.includes("CleanupDesktop"));
		assert.ok(WIN32_WORKER_SCRIPT.includes("if ($mouseDown)"));
		assert.ok(WIN32_WORKER_SCRIPT.includes("if ($sent -ne $expected)"));
		assert.ok(WIN32_WORKER_SCRIPT.includes("SEND_INPUT_BLOCKED"));
		assert.equal(WIN32_WORKER_SCRIPT.includes("pngBase64"), false);
		assert.ok(WIN32_WORKER_SCRIPT.includes("$bmp.Save($tmpOut"));

		// Concurrent call() spawns exactly 1 worker (mutex serialization)
		let spawnCount = 0;
		const worker = new Win32DesktopWorker({
			platform: "win32",
			maxStdoutLineBytes: 4096,
			spawnFn: () => {
				spawnCount += 1;
				const child = new EventEmitter();
				child.pid = 80000 + spawnCount;
				child.killed = false;
				child.exitCode = null;
				child.stdout = new PassThrough();
				child.stderr = new PassThrough();
				child.stdin = new PassThrough();
				child.stdin.on("data", (chunk) => {
					for (const line of chunk.toString("utf8").split("\n")) {
						if (!line.trim()) continue;
						const req = JSON.parse(line);
						if (req.op === "huge") {
							child.stdout.write(`${"X".repeat(8192)}\n`);
						} else {
							queueMicrotask(() => {
								child.stdout.write(`${JSON.stringify({ id: req.id, ok: true, data: { pong: true } })}\n`);
							});
						}
					}
				});
				child.kill = () => {
					child.killed = true;
					child.exitCode = 0;
					queueMicrotask(() => child.emit("exit", 0, null));
					return true;
				};
				return child;
			},
		});
		activeClosers.push(() => worker.dispose());

		const parallelPings = await Promise.all([
			worker.call("ping", {}),
			worker.call("ping", {}),
			worker.call("ping", {}),
			worker.call("ping", {}),
			worker.call("ping", {}),
		]);
		assert.equal(spawnCount, 1);
		assert.ok(parallelPings.every((r) => r.ok === true));

		// Oversized stdout JSONL line fails honestly with WORKER_LINE_TOO_LARGE
		assert.equal(MAX_STDOUT_LINE_BYTES, 2 * 1024 * 1024);
		const hugeRes = await worker.call("huge", {});
		assert.equal(hugeRes.ok, false);
		assert.equal(hugeRes.code, "WORKER_LINE_TOO_LARGE");

		// Subsequent normal command still succeeds cleanly after dropping oversized line
		const recovered = await worker.call("ping", {});
		assert.equal(recovered.ok, true);
	});

	it("5. osControlBridge guards move_resize bounds, windows.close protected PID (HTTP 403), file-based capture rotation, clipboard HTML, and SEND_INPUT_BLOCKED", async () => {
		const tmpRoot = makeTempDir("dente-b517-os-");
		const tmpCapturesDir = path.join(tmpRoot, "captures");
		fs.mkdirSync(tmpCapturesDir, { recursive: true });
		const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);

		// Seed 1 expired file + 3 recent files so both age rotation and maxCaptureFiles=2 are exercised
		const baseNow = Date.now();
		const expiredPath = path.join(tmpCapturesDir, `screen_${baseNow - 30 * 86_400_000}_0.png`);
		fs.writeFileSync(expiredPath, fakePng);
		fs.utimesSync(expiredPath, new Date(baseNow - 30 * 86_400_000), new Date(baseNow - 30 * 86_400_000));
		for (let i = 0; i < 3; i += 1) {
			const ts = baseNow - (10 - i) * 60_000;
			const oldPath = path.join(tmpCapturesDir, `screen_${ts}_0.png`);
			fs.writeFileSync(oldPath, fakePng);
			fs.utimesSync(oldPath, new Date(ts), new Date(ts));
		}

		let closeInvoked = false;
		const bridge = createOsControlBridge({
			platform: "win32",
			capturesDir: tmpCapturesDir,
			maxCaptureFiles: 2,
			getProtectedPids: () => [55555],
			execFileAsyncFn: async () => ({
				stdout: JSON.stringify({ Id: 66666, ProcessName: "notepad", MainWindowTitle: "Notepad", MemoryMb: 12 }),
				stderr: "",
			}),
			electronApi: {
				clipboard: {
					readText: () => "same text",
					writeText: () => {
						throw new Error("must not clobber rich clipboard");
					},
					readHTML: () => "",
					availableFormats: () => ["text/plain", "text/html"],
				},
			},
			worker: {
				async call(op, params) {
					if (op === "windows.list") {
						return {
							ok: true,
							data: {
								windows: [
									{ hwnd: 10, pid: 55555, title: "DENTE Protected" },
									{ hwnd: 20, pid: 66666, title: "Notepad" },
								],
							},
						};
					}
					if (op === "windows.close") {
						closeInvoked = true;
						return { ok: true, data: { ok: true } };
					}
					if (op === "input.type_text") {
						return { ok: true, data: { ok: false, code: "SEND_INPUT_BLOCKED", error: "UIPI block" } };
					}
					if (op === "screen.capture") {
						fs.writeFileSync(params.outputPath, fakePng);
						return { ok: true, data: { filePath: params.outputPath, bytes: fakePng.length, width: 800, height: 600 } };
					}
					return { ok: true, data: {} };
				},
				async dispose() {},
			},
		});
		activeClosers.push(() => bridge.dispose());

		// move_resize rejects NaN/Infinity/out-of-range x/y
		for (const badBounds of [
			{ hwnd: 20, x: Number.NaN, y: 0, width: 400, height: 300 },
			{ hwnd: 20, x: Number.POSITIVE_INFINITY, y: 0, width: 400, height: 300 },
			{ hwnd: 20, x: -99999, y: 0, width: 400, height: 300 },
			{ hwnd: 20, x: 0, y: 0, width: 40, height: 300 },
		]) {
			const res = await bridge.performWindowAction("move_resize", badBounds);
			assert.equal(res.ok, false);
			assert.equal(res.code, "INVALID_BOUNDS");
		}

		// windows.close refuses protected PID and returns HTTP 403 via denteHwAgentServer
		const agent = await hwAgent.startDenteHwAgentServer({
			port: 0,
			pairingToken: "hw-tok-winclose-123",
			osControlToken: "os-tok-winclose-456",
			osControlBridge: bridge,
		});
		activeClosers.push(() => agent.close());

		const protectedClose = await fetch(`${agent.baseUrl}/api/os/windows`, {
			method: "POST",
			headers: { "x-dente-os-token": "os-tok-winclose-456", "content-type": "application/json" },
			body: JSON.stringify({ action: "close", hwnd: 10 }),
		});
		assert.equal(protectedClose.status, 403);
		assert.equal((await protectedClose.json()).code, "PROTECTED_PID");
		assert.equal(closeInvoked, false);

		// Unprotected window closes cleanly
		const okClose = await bridge.performWindowAction("close", { hwnd: 20 });
		assert.equal(okClose.ok, true);
		assert.equal(closeInvoked, true);

		// Cyrillic input skips clobbering rich HTML clipboard and unpacks SEND_INPUT_BLOCKED honestly
		const blockedType = await bridge.performInputAction("type_text", { text: "Привет" });
		assert.equal(blockedType.ok, false);
		assert.equal(blockedType.code, "SEND_INPUT_BLOCKED");

		// File-based worker capture writes final PNG, removes temp worker file, and rotates down to maxCaptureFiles=2
		const capRes = await bridge.captureScreen({ saveToDisk: true });
		assert.equal(capRes.ok, true);
		assert.ok(fs.existsSync(capRes.savedPath));
		assert.equal(fs.existsSync(expiredPath), false);
		const remaining = fs.readdirSync(tmpCapturesDir);
		assert.equal(remaining.filter((n) => n.startsWith("screen_tmp_")).length, 0);
		assert.equal(remaining.filter((n) => /^screen_\d+_\d+\.png$/.test(n)).length, 2);
	});

	it("6. main.cjs wires onBackupAlert into backupScheduler for master roles and skips backupScheduler for branch_cache", () => {
		const userDataDir = makeTempDir("dente-b517-main-");
		let capturedBackupOpts = null;
		const noopSentinel = { subscribe() {}, checkNow: async () => ({ level: "ok" }), start() {}, stop() {} };

		const handles = desktopMain.startRoleBasedBackgroundServices({
			userDataDir,
			wsIdentity: { nodeRole: "server_host", workstationId: "ws-host-517" },
			diskSentinelOptions: { pollIntervalMs: 60_000 },
			createDiskSentinelFn: () => noopSentinel,
			createBackupSchedulerFn: (opts) => {
				capturedBackupOpts = opts;
				return { start() {}, stop() {} };
			},
			createManifestWatcherFn: null,
		});
		assert.ok(handles.backupScheduler);
		assert.equal(typeof capturedBackupOpts.onBackupAlert, "function");
		assert.doesNotThrow(() =>
			capturedBackupOpts.onBackupAlert({
				kind: "offsite_auth_failed",
				status: 401,
				consecutiveFailures: 1,
				messageRu: "Ошибка доступа к резервному хранилищу",
			}),
		);
		desktopMain.stopDesktopBackgroundServices(handles);

		const branchHandles = desktopMain.startRoleBasedBackgroundServices({
			userDataDir,
			wsIdentity: { nodeRole: "branch_cache", clinicId: "c1", deviceFingerprint: "fp1" },
			createDiskSentinelFn: () => noopSentinel,
			createBranchCacheFn: () => ({ start() {}, stop() {} }),
			createBackupSchedulerFn: () => {
				throw new Error("branch_cache must NOT start backupScheduler");
			},
			createManifestWatcherFn: null,
		});
		assert.equal(branchHandles.backupScheduler, null);
		desktopMain.stopDesktopBackgroundServices(branchHandles);
	});
});
