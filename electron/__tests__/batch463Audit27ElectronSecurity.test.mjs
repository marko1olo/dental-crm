import assert from "node:assert/strict";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, it } from "node:test";

import desktopMain from "../main.cjs";
import { createBranchCacheNodeDaemon } from "../src/daemons/branchCacheNodeDaemon.cjs";
import { resolveDesktopAppVersion } from "../src/embeddedServerSupervisor.cjs";
import {
	isSafeExtraCliArg,
	launchCliBridge,
	launchSlidaExport,
	launchVddsExport,
	validateBridgeOutputDir,
} from "../src/imagingExchangeProtocols.cjs";
import { registerIpcHandlers } from "../src/ipcHandlers.cjs";
import { ipcSchemas } from "../src/ipcSchemas.cjs";
import { IPC_VALIDATION_ERROR_CODE } from "../src/ipcValidation.cjs";
import kktHardwareDriver from "../src/kktHardwareDriver.cjs";
const { computeXorChecksum, printFiscalReceiptTcpSocket } = kktHardwareDriver;
import { extractToLocalNdjson } from "../src/migrationLocalBridge.cjs";
import { createOsControlBridge } from "../src/osControlBridge.cjs";
import {
	doesLiveProcessMatchMetadata,
	isProcessAlive,
	ProcessJobObjectGuard,
} from "../src/processJobObjectGuard.cjs";
import { Win32DesktopWorker } from "../src/win32DesktopWorker.cjs";

const tempDirs = [];
const activeServers = [];

function makeTempDir(prefix) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

afterEach(async () => {
	while (activeServers.length > 0) {
		const srv = activeServers.pop();
		await new Promise((resolve) => srv.close(() => resolve()));
	}
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir && fs.existsSync(dir)) {
			fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		}
	}
});

function setupIpcHarness(userDataDir) {
	const mainFrame = { url: "http://127.0.0.1:4199/" };
	const win = { isDestroyed: () => false, webContents: { mainFrame } };
	const validEvent = { sender: win.webContents, senderFrame: mainFrame };
	const registered = new Map();
	registerIpcHandlers({
		ipcMain: { handle: (ch, fn) => registered.set(ch, fn) },
		getMainWindow: () => win,
		getAllowedOrigins: () => ["http://127.0.0.1:4199"],
		getUserDataDir: () => userDataDir,
	});
	return { registered, validEvent };
}

function buildShtrikhReplyFrame(cmdCode, errorCode, body = Buffer.alloc(0)) {
	const len = 2 + body.length;
	const header = Buffer.from([0x02, len, cmdCode, errorCode]);
	const payload = Buffer.concat([header, body]);
	const crc = computeXorChecksum(payload, 1, payload.length);
	return Buffer.concat([payload, Buffer.from([crc])]);
}

function startShtrikhMockServer(replyErrorByCmd) {
	const receivedCmds = [];
	const server = net.createServer((socket) => {
		let state = "idle";
		let rx = Buffer.alloc(0);
		socket.on("data", (chunk) => {
			rx = Buffer.concat([rx, chunk]);
			while (rx.length > 0) {
				if (state === "idle") {
					if (rx[0] === 0x05) {
						rx = rx.subarray(1);
						state = "await_packet";
						socket.write(Buffer.from([0x15]));
						continue;
					}
					rx = rx.subarray(1);
					continue;
				}
				if (state === "await_packet") {
					if (rx[0] !== 0x02) {
						rx = rx.subarray(1);
						continue;
					}
					if (rx.length < 3) return;
					const len = rx[1];
					const total = len + 3;
					if (rx.length < total) return;
					const frame = rx.subarray(0, total);
					rx = rx.subarray(total);
					const cmdCode = frame[2];
					receivedCmds.push(cmdCode);
					const errCode = replyErrorByCmd[cmdCode] ?? 0;
					socket.write(Buffer.from([0x06]));
					socket.write(buildShtrikhReplyFrame(cmdCode, errCode));
					state = "await_ack";
					continue;
				}
				if (state === "await_ack") {
					if (rx[0] === 0x06) {
						rx = rx.subarray(1);
						state = "idle";
						continue;
					}
					rx = rx.subarray(1);
				}
			}
		});
	});
	activeServers.push(server);
	return new Promise((resolve) => {
		server.listen(0, "127.0.0.1", () => {
			resolve({ port: server.address().port, receivedCmds });
		});
	});
}

describe("Batch463 Audit27-RO Electron security, lifecycle, KKT, IPC & BranchCache", () => {
	it("1. createLifecycleCoordinator runs shutdownOnce strictly in order, is idempotent, bounds hung PG18, and blocks late background starts", async () => {
		const order = [];
		let quitCalls = 0;
		const coord = desktopMain.createLifecycleCoordinator({
			appRef: { quit: () => { quitCalls += 1; order.push("app.quit"); } },
			runDeferredUpdateFn: async () => {
				order.push("deferredUpdate:pg_alive");
				return { quitAndInstallTriggered: false };
			},
			closeAllWatchersFn: () => order.push("closeAllWatchers"),
			stopAllBackgroundHandlesFn: () => order.push("stopAllBackgroundHandles"),
			stopManagedServicesFn: async () => { order.push("stopManagedServices"); },
			cleanupTempDirsFn: async () => { order.push("cleanupTempDirs"); },
			disposeJournalFn: () => order.push("disposeJournal"),
			recordJournalFn: () => {},
		});

		const liveWin = { isDestroyed: () => false };
		assert.equal(coord.shouldStartBackgroundServices(liveWin), true);
		const p1 = coord.shutdownOnce({ trigger: "window-all-closed" });
		const p2 = coord.shutdownOnce({ trigger: "before-quit" });
		assert.equal(p1, p2);
		assert.equal(coord.isShuttingDown(), true);
		assert.equal(coord.shouldStartBackgroundServices(liveWin), false);
		await p1;
		assert.deepEqual(order, [
			"deferredUpdate:pg_alive",
			"closeAllWatchers",
			"stopAllBackgroundHandles",
			"stopManagedServices",
			"cleanupTempDirs",
			"disposeJournal",
			"app.quit",
		]);
		assert.equal(quitCalls, 1);

		// Hung stopManagedServices must time out cleanly and still dispose journal & quit
		const timeoutOrder = [];
		const timedCoord = desktopMain.createLifecycleCoordinator({
			appRef: { quit: () => timeoutOrder.push("app.quit") },
			runDeferredUpdateFn: async () => ({ quitAndInstallTriggered: false }),
			closeAllWatchersFn: () => timeoutOrder.push("closeAllWatchers"),
			stopAllBackgroundHandlesFn: () => timeoutOrder.push("stopAllBackgroundHandles"),
			stopManagedServicesFn: () => new Promise(() => {}),
			cleanupTempDirsFn: async () => timeoutOrder.push("cleanupTempDirs"),
			disposeJournalFn: () => timeoutOrder.push("disposeJournal"),
			recordJournalFn: () => {},
			stopServicesTimeoutMs: 60,
		});
		await timedCoord.shutdownOnce({ trigger: "before-quit" });
		assert.deepEqual(timeoutOrder, [
			"closeAllWatchers",
			"stopAllBackgroundHandles",
			"cleanupTempDirs",
			"disposeJournal",
			"app.quit",
		]);
	});

	it("2. handleWillNavigateUrl allowlists only tel:/mailto:/https: without credentials", async () => {
		const opened = [];
		const warnings = [];
		const log = { warn: (m) => warnings.push(m) };
		const allowedOrigins = new Set(["http://127.0.0.1:4199"]);
		const openExternalFn = async (u) => {
			opened.push(u);
		};

		assert.equal(desktopMain.handleWillNavigateUrl("tel:+79001234567", { allowedOrigins, openExternalFn, log }).action, "opened_external");
		assert.equal(desktopMain.handleWillNavigateUrl("mailto:clinic@example.ru", { allowedOrigins, openExternalFn, log }).action, "opened_external");
		assert.equal(desktopMain.handleWillNavigateUrl("https://dentecrm.ru/docs", { allowedOrigins, openExternalFn, log }).action, "opened_external");
		assert.equal(desktopMain.handleWillNavigateUrl("http://127.0.0.1:4199/schedule", { allowedOrigins, openExternalFn, log }).action, "ignored_same_origin");
		assert.equal(desktopMain.handleWillNavigateUrl("http://evil.example/", { allowedOrigins, openExternalFn, log }).action, "blocked_scheme");
		assert.equal(desktopMain.handleWillNavigateUrl("javascript:alert(1)", { allowedOrigins, openExternalFn, log }).action, "blocked_scheme");
		assert.equal(desktopMain.handleWillNavigateUrl("file:///C:/Windows/win.ini", { allowedOrigins, openExternalFn, log }).action, "blocked_scheme");
		assert.equal(desktopMain.handleWillNavigateUrl("https://user:pass@dentecrm.ru/", { allowedOrigins, openExternalFn, log }).action, "blocked_credentials");
		assert.deepEqual(opened, ["tel:+79001234567", "mailto:clinic@example.ru", "https://dentecrm.ru/docs"]);
		assert.ok(warnings.length >= 4);
	});

	it("3. IPC SSRF & containment: KKT host allowlist, list-vault-backups inside backups/, run-vault-backup strips vaultSecrets, TLS fail-closed, appVersion", async () => {
		const userDataDir = makeTempDir("dente-b463-ipc-");
		const backupsDir = path.join(userDataDir, "backups");
		const vaultDir = path.join(userDataDir, "vault");
		const outsideDir = makeTempDir("dente-b463-outside-");
		fs.mkdirSync(backupsDir, { recursive: true });
		fs.mkdirSync(vaultDir, { recursive: true });
		fs.writeFileSync(path.join(backupsDir, "ok.dump"), "ok", "utf8");
		fs.writeFileSync(path.join(outsideDir, "secret.dump"), "secret", "utf8");

		const { registered, validEvent } = setupIpcHarness(userDataDir);

		// Direct TCP KKT / ESC-POS IPC schemas must reject public/metadata hosts
		for (const ch of [
			"dente:print-escpos-receipt",
			"dente:print-fiscal-receipt-tcp",
			"dente:check-kkt-status-tcp",
			"dente:print-atol10-fiscal-receipt",
			"dente:print-shtrih-fiscal-receipt",
		]) {
			for (const badHost of ["8.8.8.8", "169.254.169.254", "evil.example", "1.1.1.1"]) {
				await assert.rejects(
					() => registered.get(ch)(validEvent, { host: badHost, port: 5555 }),
					(err) => err?.code === IPC_VALIDATION_ERROR_CODE,
					`${ch} must reject ${badHost}`,
				);
			}
			assert.doesNotThrow(() => ipcSchemas[ch].parse({ host: "192.168.1.50", port: 5555 }));
		}
		await assert.rejects(
			() => registered.get("dente:run-self-healing")(validEvent, { context: { kktHost: "8.8.8.8", kktPort: 5555 } }),
			(err) => err?.code === IPC_VALIDATION_ERROR_CODE,
		);

		// list-vault-backups: strict schema + blocks outside userData/backups
		assert.throws(() => ipcSchemas["dente:list-vault-backups"].parse({ vaultDir: backupsDir, extra: true }));
		await assert.rejects(
			() => registered.get("dente:list-vault-backups")(validEvent, { vaultDir: outsideDir }),
			(err) => err?.code === "ACCESS_DENIED_VAULT_DIR",
		);
		await assert.rejects(
			() => registered.get("dente:list-vault-backups")(validEvent, { vaultDir }),
			(err) => err?.code === "ACCESS_DENIED_VAULT_DIR",
		);
		const listedOk = await registered.get("dente:list-vault-backups")(validEvent, { vaultDir: backupsDir });
		assert.equal(listedOk.length, 1);
		assert.equal(listedOk[0].fileName, "ok.dump");

		// run-vault-backup strictly rejects vaultSecrets (Batch619 A59-01)
		assert.throws(() =>
			ipcSchemas["dente:run-vault-backup"].parse({
				apiBaseUrl: "http://127.0.0.1:4100",
				vaultSecrets: { clinicEncryptionKey: "spoofed-key" },
			}),
		);

		// save-workstation-local-config must NOT report ok:true if LAN TLS bootstrap fails
		const tlsBlockerPath = path.join(userDataDir, "lan-tls");
		fs.writeFileSync(tlsBlockerPath, "not-a-directory", "utf8");
		const switchRes = await registered.get("dente:save-workstation-local-config")(validEvent, {
			nodeRole: "server_host",
			clinicHexId: "abcdef",
		});
		assert.equal(switchRes.ok, false);
		assert.equal(switchRes.code, "LAN_TLS_BOOTSTRAP_FAILED");

		// boot slot state reports package version instead of hardcoded "1.0.0"
		const bootState = await registered.get("dente:get-boot-slot-state")(validEvent, undefined);
		assert.equal(bootState.activeVersion, resolveDesktopAppVersion());
	});

	it("4. imagingExchangeProtocols & migrationLocalBridge block protected/system dirs, config extraArgs, and untrusted gbakPath", async () => {
		const userDataDir = makeTempDir("dente-b463-img-");
		const protectedDirs = [
			path.join(userDataDir, "pgdata"),
			path.join(userDataDir, "vault"),
			path.join(userDataDir, "lan-tls"),
		];
		assert.equal(validateBridgeOutputDir(protectedDirs[1], { protectedDirs }).ok, false);
		assert.equal(validateBridgeOutputDir(`${userDataDir}${path.sep}..${path.sep}escape`, { protectedDirs }).ok, false);
		assert.equal(isSafeExtraCliArg("--config=/tmp/evil.ini"), false);
		assert.equal(isSafeExtraCliArg("-c"), false);
		assert.equal(isSafeExtraCliArg("/c"), false);
		assert.equal(isSafeExtraCliArg("file:///etc/passwd"), false);
		assert.equal(isSafeExtraCliArg("foo;rm -rf /"), false);
		assert.equal(isSafeExtraCliArg("/tmp/dente/noop-viewer.cjs"), true);

		const slidaBlocked = launchSlidaExport({ vendor: "sirona", targetDir: protectedDirs[1] }, { protectedDirs });
		assert.equal(slidaBlocked.success, false);
		assert.equal(slidaBlocked.code, "PROTECTED_OUTPUT_DIR");

		const vddsBlocked = launchVddsExport({ targetDir: protectedDirs[2] }, { protectedDirs });
		assert.equal(vddsBlocked.success, false);
		assert.equal(vddsBlocked.code, "PROTECTED_OUTPUT_DIR");

		const fakeExe = path.join(userDataDir, "VTE2Loader32.exe");
		fs.writeFileSync(fakeExe, "MZ", "ascii");
		const cliBlockedArg = await launchCliBridge(
			{ vendor: "vatech", exePath: fakeExe, extraArgs: ["--config=evil.ini"] },
			{ protectedDirs, allowedExecutableRoots: [userDataDir] },
		);
		assert.equal(cliBlockedArg.success, false);
		assert.equal(cliBlockedArg.code, "UNSAFE_EXTRA_ARG");

		const migBlockedDir = await extractToLocalNdjson(
			{ outputDir: protectedDirs[0], connectorKind: "sqlite_ro" },
			{ protectedDirs },
		);
		assert.equal(migBlockedDir.ok, false);
		assert.equal(migBlockedDir.code, "PROTECTED_OUTPUT_DIR");

		const migBlockedGbak = await extractToLocalNdjson(
			{
				outputDir: path.join(userDataDir, "out"),
				connectorKind: "firebird_ro",
				fbkPath: path.join(userDataDir, "a.fbk"),
				gbakPath: path.join(userDataDir, "evil.exe"),
			},
			{ protectedDirs },
		);
		assert.equal(migBlockedGbak.ok, false);
		assert.equal(migBlockedGbak.code, "UNTRUSTED_GBAK_PATH");
	});

	it("5. processJobObjectGuard blocks PID reuse against live OS metadata and reaps only exact match", () => {
		const pidDir = makeTempDir("dente-b463-pids-");
		const child = { pid: 987654321 }; // Use helper unit check + real fake inspect
		assert.equal(doesLiveProcessMatchMetadata(null, { expectedStartMs: 1000, expectedCommand: "postgres.exe" }).match, false);
		assert.equal(
			doesLiveProcessMatchMetadata({ name: "notepad.exe", startTimeMs: 1000 }, { expectedStartMs: 1000, expectedCommand: "postgres.exe" }).match,
			false,
		);
		assert.equal(
			doesLiveProcessMatchMetadata({ name: "postgres.exe", startTimeMs: 500_000 }, { expectedStartMs: 1000, expectedCommand: "postgres.exe" }).match,
			false,
		);
		assert.equal(
			doesLiveProcessMatchMetadata({ name: "postgres.exe", startTimeMs: 3000 }, { expectedStartMs: 1000, expectedCommand: "postgres.exe" }).match,
			true,
		);

		// End-to-end cleanupStalePidFiles with a real live dummy process whose metadata mismatches
		const liveProcPath = path.join(pidDir, "spawn-live.pid");
		const nodeChildPromise = import("node:child_process").then(({ spawn }) =>
			spawn(process.execPath, ["-e", "setTimeout(() => {}, 10000)"], { stdio: "ignore", windowsHide: true }),
		);
		return nodeChildPromise.then((liveChild) => {
			try {
				fs.writeFileSync(
					liveProcPath,
					JSON.stringify({ pid: liveChild.pid, startTimeMs: Date.now() - 120_000, commandName: "postgres.exe" }),
					"utf8",
				);
				const guard = new ProcessJobObjectGuard({
					pidDir,
					enableWin32JobObject: false,
					inspectProcessFn: () => ({ pid: liveChild.pid, name: "node.exe", startTimeMs: Date.now() }),
				});
				const res = guard.cleanupStalePidFiles({ reapOrphans: true });
				assert.equal(res.reapedPids.length, 0);
				assert.equal(isProcessAlive(liveChild.pid), true);
				assert.equal(fs.existsSync(liveProcPath), true);
				assert.ok(child.pid > 0);
			} finally {
				liveChild.kill("SIGTERM");
			}
		});
	});

	it("6. win32DesktopWorker awaits hungChild termination before spawning replacement worker", async () => {
		const events = [];
		let spawnCount = 0;
		let finishTerminate = null;
		const worker = new Win32DesktopWorker({
			platform: "win32",
			jobGuard: {
				spawnManagedProcess() {
					spawnCount += 1;
					const n = spawnCount;
					events.push(`spawn:${n}`);
					const child = new EventEmitter();
					child.pid = 100 + n;
					child.killed = false;
					child.exitCode = null;
					child.stdout = new PassThrough();
					child.stderr = new PassThrough();
					child.stdin = new PassThrough();
					child.kill = () => {
						events.push(`kill:${n}`);
						return true;
					};
					return child;
				},
				terminateProcessTree() {
					events.push("terminate:start");
					return new Promise((resolve) => {
						finishTerminate = () => {
							events.push("terminate:done");
							resolve({ terminated: true, method: "sigterm" });
						};
					});
				},
			},
		});

		assert.equal(worker.ensureStarted().ok, true);
		assert.equal(spawnCount, 1);

		const restartPromise = worker.restartAfterTimeout("ui.tree", 500);
		// Replacement must NOT spawn until terminate finishes
		const callPromise = worker.call("ping", {});
		await new Promise((r) => setTimeout(r, 20));
		assert.equal(spawnCount, 1);
		finishTerminate();
		await restartPromise;
		// Allow call() to resume after awaiting restartingPromise
		await new Promise((r) => setTimeout(r, 20));
		assert.equal(spawnCount, 2);
		assert.ok(events.indexOf("terminate:done") < events.indexOf("spawn:2"));
		worker.disposed = true;
		callPromise.catch(() => {});
		for (const entry of worker.pending.values()) {
			clearTimeout(entry.timer);
			entry.resolve({ ok: false, code: "TEST_END" });
		}
		worker.pending.clear();
	});

	it("7. branchCacheNodeDaemon isolates org/clinic cache & cursors, performs priority-aware LRU eviction, and keeps requiresFullSnapshot until full pull from 0 completes", async () => {
		const userDataDir = makeTempDir("dente-b463-bc-");
		const cacheEncryptionKey = crypto.randomBytes(32);
		let pullMode = "single_reset";

		const server = http.createServer((req, res) => {
			const url = new URL(req.url, "http://127.0.0.1");
			if (url.pathname !== "/api/sync/pull") {
				res.writeHead(404);
				res.end();
				return;
			}
			const sinceSeq = Number(url.searchParams.get("sinceSeq") || "0");
			res.writeHead(200, { "Content-Type": "application/json" });
			if (pullMode === "seed_org_a") {
				res.end(JSON.stringify({
					nextCursor: null, nextSeqId: 10, latestSeqId: 10, hasMore: false,
					patients: [{ id: "shared-1", fullName: "Пациент А" }],
					visits: [{ id: "vis-hot", status: "in_progress" }],
				}));
				return;
			}
			if (pullMode === "seed_org_b") {
				res.end(JSON.stringify({
					nextCursor: null, nextSeqId: 5, latestSeqId: 5, hasMore: false,
					patients: [{ id: "shared-1", fullName: "Пациент Б" }],
					tombstones: [{ entityKind: "patient", entityId: "non-existent" }],
				}));
				return;
			}
			if (pullMode === "tombstone_org_a") {
				res.end(JSON.stringify({
					nextCursor: null, nextSeqId: 11, latestSeqId: 11, hasMore: false,
					tombstones: [{ entityKind: "patient", entityId: "shared-1" }],
				}));
				return;
			}
			if (pullMode === "single_reset") {
				res.end(JSON.stringify({
					nextCursor: null, nextSeqId: 0, latestSeqId: 0, hasMore: false,
					requiresFullSnapshot: true, patients: [],
				}));
				return;
			}
			if (pullMode === "complete_zero") {
				assert.equal(sinceSeq, 0);
				res.end(JSON.stringify({
					nextCursor: null, nextSeqId: 42, latestSeqId: 42, hasMore: false,
					patients: [{ id: "pat-fresh", fullName: "Свежий" }],
				}));
				return;
			}
			res.end(JSON.stringify({ nextCursor: null, nextSeqId: sinceSeq, latestSeqId: sinceSeq, hasMore: false }));
		});
		activeServers.push(server);
		await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
		const baseUrl = `http://127.0.0.1:${server.address().port}`;

		const daemon = createBranchCacheNodeDaemon({
			userDataDir,
			cloudApiBaseUrl: baseUrl,
			clinicId: "clinic-1",
			authToken: "tok",
			cacheEncryptionKey,
			maxCachedEntities: 50,
		});

		pullMode = "seed_org_a";
		assert.equal((await daemon.pullDeltaOnce({ organizationId: "org-a", clinicId: "clinic-1" })).ok, true);
		pullMode = "seed_org_b";
		assert.equal((await daemon.pullDeltaOnce({ organizationId: "org-b", clinicId: "clinic-1" })).ok, true);

		assert.equal(daemon.getCachedEntity("patient", "shared-1", { organizationId: "org-a", clinicId: "clinic-1" })?.fullName, "Пациент А");
		assert.equal(daemon.getCachedEntity("patient", "shared-1", { organizationId: "org-b", clinicId: "clinic-1" })?.fullName, "Пациент Б");

		// Tombstone in org-a MUST NOT remove org-b's copy
		pullMode = "tombstone_org_a";
		await daemon.pullDeltaOnce({ organizationId: "org-a", clinicId: "clinic-1" });
		assert.equal(daemon.getCachedEntity("patient", "shared-1", { organizationId: "org-a", clinicId: "clinic-1" }), null);
		assert.equal(daemon.getCachedEntity("patient", "shared-1", { organizationId: "org-b", clinicId: "clinic-1" })?.fullName, "Пациент Б");

		// Single-page requiresFullSnapshot=true with hasMore=false MUST NOT clear requiresFullSnapshot
		pullMode = "single_reset";
		const resetRes = await daemon.pullDeltaOnce({ organizationId: "org-b", clinicId: "clinic-1" });
		assert.equal(resetRes.ok, false);
		assert.equal(resetRes.requiresFullSnapshot, true);
		assert.equal(daemon.getStatus().replication.requiresFullSnapshot, true);
		assert.equal(daemon.getStatus().replication.lastSyncedSeqId, 0);

		// Only a subsequent pull starting from sinceSeq=0 that finishes clears requiresFullSnapshot
		pullMode = "complete_zero";
		const fullRes = await daemon.pullDeltaOnce({ organizationId: "org-b", clinicId: "clinic-1" });
		assert.equal(fullRes.ok, true);
		assert.equal(daemon.getStatus().replication.requiresFullSnapshot, false);
		assert.equal(daemon.getStatus().replication.lastSyncedSeqId, 42);

		// Priority-aware LRU: fill > 50 patients while keeping vis-hot untouched; vis-hot MUST survive!
		const manyPatients = Array.from({ length: 55 }, (_, i) => ({ id: `p-${i}`, fullName: `П-${i}` }));
		const lruServer = http.createServer((_req, res) => {
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ nextCursor: null, nextSeqId: 99, latestSeqId: 99, hasMore: false, patients: manyPatients }));
		});
		activeServers.push(lruServer);
		await new Promise((resolve) => lruServer.listen(0, "127.0.0.1", resolve));
		await daemon.pullDeltaOnce({
			cloudApiBaseUrl: `http://127.0.0.1:${lruServer.address().port}`,
			organizationId: "org-a",
			clinicId: "clinic-1",
		});
		assert.ok(daemon.getCachedEntity("visit", "vis-hot", { organizationId: "org-a", clinicId: "clinic-1" }) !== null, "Active visit must survive patient cache eviction");
		assert.equal(daemon.getCachedEntity("patient", "p-0", { organizationId: "org-a", clinicId: "clinic-1" }), null, "Oldest patient must be evicted first");
		assert.ok(daemon.getCachedEntity("patient", "p-54", { organizationId: "org-a", clinicId: "clinic-1" }) !== null, "Most recent patient must stay");
	});

	it("8. kktHardwareDriver dispatchShtrihReceipt sends 0x88 cancel on item (0x80) and close (0x85) failures without masking original error", async () => {
		const itemFailMock = await startShtrikhMockServer({ 0x80: 0x33, 0x88: 0x00 });
		const itemRes = await printFiscalReceiptTcpSocket({
			host: "127.0.0.1",
			port: itemFailMock.port,
			protocol: "shtrih",
			timeoutMs: 2500,
			payloadJson: { totalKopecks: 10000, items: [{ name: "Осмотр", priceKopecks: 10000, quantity: 1 }] },
		});
		assert.equal(itemRes.success, false);
		assert.equal(itemRes.errorCode, "SHTRIKH_ERR_51");
		assert.equal(itemRes.cancelAttempted, true);
		assert.equal(itemRes.cancelSucceeded, true);
		assert.deepEqual(itemFailMock.receivedCmds, [0x8d, 0x80, 0x88]);

		const closeFailMock = await startShtrikhMockServer({ 0x85: 0x37, 0x88: 0x00 });
		const closeRes = await printFiscalReceiptTcpSocket({
			host: "127.0.0.1",
			port: closeFailMock.port,
			protocol: "shtrih",
			timeoutMs: 2500,
			payloadJson: { totalKopecks: 10000, items: [{ name: "Осмотр", priceKopecks: 10000, quantity: 1 }] },
		});
		assert.equal(closeRes.success, false);
		assert.equal(closeRes.errorCode, "SHTRIKH_ERR_55");
		assert.equal(closeRes.cancelAttempted, true);
		assert.equal(closeRes.cancelSucceeded, true);
		assert.deepEqual(closeFailMock.receivedCmds, [0x8d, 0x80, 0x85, 0x88]);
	});

	it("9. osControlBridge does not overwrite newer user clipboard content and preserves clipboard images", async () => {
		let clipText = "старое";
		let clipHasImage = false;
		const workerCalls = [];
		const bridge = createOsControlBridge({
			platform: "win32",
			clipboardRestoreDelayMs: 20,
			electronApi: {
				clipboard: {
					readText: () => clipText,
					writeText: (val) => { clipText = val; },
					clear: () => { clipText = ""; },
					readImage: () => ({ isEmpty: () => !clipHasImage }),
					readHTML: () => "",
				},
			},
			worker: {
				async call(op, params) {
					workerCalls.push({ op, params });
					return { ok: true, data: {} };
				},
				async dispose() {},
			},
		});

		// Race: user copies new text before restore timer fires -> MUST keep user's new text!
		const r1 = await bridge.performInputAction("type_text", { text: "Привет" });
		assert.equal(r1.method, "clipboard_paste");
		clipText = "Пользователь скопировал важное";
		await new Promise((r) => setTimeout(r, 40));
		assert.equal(clipText, "Пользователь скопировал важное");

		// Untouched clipboard -> restores original text cleanly
		clipText = "исходный буфер";
		const r2 = await bridge.performInputAction("type_text", { text: "Тест" });
		assert.equal(r2.method, "clipboard_paste");
		await new Promise((r) => setTimeout(r, 40));
		assert.equal(clipText, "исходный буфер");

		// Image in clipboard -> must NOT clobber image, falls back to send_input_unicode
		clipHasImage = true;
		clipText = "";
		const r3 = await bridge.performInputAction("type_text", { text: "Снимок" });
		assert.equal(r3.method, "send_input_unicode");
		assert.equal(workerCalls.at(-1).op, "input.type_text");
		assert.equal(clipText, "");
	});
});
