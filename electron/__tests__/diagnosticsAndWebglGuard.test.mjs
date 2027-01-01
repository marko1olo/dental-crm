import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import Module, { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import journalMod from "../src/diagnostics/journalRing.cjs";
import gfxMod from "../src/diagnostics/graphicsDiagnostics.cjs";
import { registerIpcHandlers } from "../src/ipcHandlers.cjs";
import updater from "../src/windowLifecycleAndUpdater.cjs";
import slotUpdater from "../updater/index.cjs";
import supportBundleBuilder from "../src/supportBundleBuilder.cjs";
import { readJsonDurableSync } from "../src/zeroBrickFleetGuard.cjs";

const require = createRequire(import.meta.url);

function makeTmpDir(prefix) {
	return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("journalRing enforces maxEntries FIFO, maxFileBytes cap, atomic JSONL write/read, and corrupt-line resilience", () => {
	const tmpDir = makeTmpDir("dente-journal-fifo-");
	try {
		const journal = journalMod.createJournalRing({
			userDataDir: tmpDir,
			maxEntries: 5,
			maxFileBytes: 4096,
			flushDelayMs: 60_000,
		});

		assert.equal(journal.filePath, path.join(tmpDir, "logs", "journal-last.jsonl"));

		for (let i = 1; i <= 8; i += 1) {
			journal.push("action", `Событие номер ${i}`, { seq: i });
		}

		const memSnap = journal.snapshot();
		assert.equal(memSnap.length, 5);
		assert.deepEqual(
			memSnap.map((e) => e.meta.seq),
			[4, 5, 6, 7, 8],
		);

		const flushRes = journal.flushSync();
		assert.equal(flushRes.ok, true);
		assert.equal(flushRes.entryCount, 5);
		assert.equal(fs.existsSync(journal.filePath), true);

		const logsDirFiles = fs.readdirSync(path.join(tmpDir, "logs"));
		assert.deepEqual(logsDirFiles, ["journal-last.jsonl"], "no .tmp files may remain after atomic flush");

		// Round-trip read back from disk
		const onDisk = journal.readEntries();
		assert.equal(onDisk.length, 5);
		assert.deepEqual(
			onDisk.map((e) => e.meta.seq),
			[4, 5, 6, 7, 8],
		);

		// Reloading ignores malformed lines without throwing (including JSON arrays)
		fs.appendFileSync(journal.filePath, "{broken json line\n{\"only\":1}\n[]\n[\"str\"]\n", "utf8");
		const reloaded = journalMod.createJournalRing({
			userDataDir: tmpDir,
			maxEntries: 5,
			flushDelayMs: 60_000,
		});
		assert.equal(reloaded.snapshot().length, 5);

		// Symlink journal target must be refused during load/read
		const symDir = makeTmpDir("dente-journal-sym-");
		const outsideSecret = path.join(symDir, "outside.jsonl");
		const expectedOutsideText = `${JSON.stringify({ timestampIso: "2026-12-29T00:00:00.000Z", kind: "action", message: "OUTSIDE_SECRET" })}\n`;
		fs.writeFileSync(outsideSecret, expectedOutsideText, "utf8");
		const symLogsDir = path.join(symDir, "logs");
		fs.mkdirSync(symLogsDir, { recursive: true });
		const symJournalPath = path.join(symLogsDir, "journal-last.jsonl");
		let symCreated = false;
		try {
			fs.symlinkSync(outsideSecret, symJournalPath, "file");
			symCreated = true;
		} catch (err) {
			if (!err || (err.code !== "EPERM" && err.code !== "EACCES")) throw err;
		}
		if (symCreated) {
			const symJournal = journalMod.createJournalRing({ userDataDir: symDir, flushDelayMs: 60_000 });
			assert.deepEqual(symJournal.snapshot(), []);
			assert.deepEqual(symJournal.readEntries(), []);
			symJournal.push("action", "MUST_NOT_OVERWRITE_SYMLINK");
			assert.equal(symJournal.flushSync().ok, false, "flushSync must refuse symlink journal target");
			symJournal.clear();
			assert.equal(fs.readFileSync(outsideSecret, "utf8"), expectedOutsideText, "clear() must never overwrite symlink target");
			assert.equal(fs.lstatSync(symJournalPath).isSymbolicLink(), true, "symlink must not be replaced by flush/clear");
			symJournal.dispose();
		}

		// Atomic flush failure cleans up orphaned .tmp-* file
		const failFlushDir = makeTmpDir("dente-journal-failflush-");
		const failJournal = journalMod.createJournalRing({ userDataDir: failFlushDir, flushDelayMs: 60_000 });
		failJournal.push("action", "Pending flush entry");
		const origFsyncSync = fs.fsyncSync;
		fs.fsyncSync = () => {
			throw new Error("SIMULATED_JOURNAL_FSYNC_FAIL");
		};
		try {
			const failRes = failJournal.flushSync();
			assert.equal(failRes.ok, false);
		} finally {
			fs.fsyncSync = origFsyncSync;
		}
		const failLogsFiles = fs.existsSync(path.join(failFlushDir, "logs"))
			? fs.readdirSync(path.join(failFlushDir, "logs"))
			: [];
		assert.deepEqual(failLogsFiles, [], "Failed journal flush must remove orphaned .tmp-* file");
		failJournal.dispose();

		// Durable SSOT writer retries transient EBUSY rename locks during journal flush
		const ebusyDir = makeTmpDir("dente-journal-ebusy-");
		const ebusyJournal = journalMod.createJournalRing({ userDataDir: ebusyDir, flushDelayMs: 60_000 });
		ebusyJournal.push("action", "Retryable EBUSY entry");
		const origRenameSync = fs.renameSync;
		let renameAttempts = 0;
		fs.renameSync = (from, to) => {
			renameAttempts += 1;
			if (renameAttempts === 1) {
				const err = new Error("EBUSY: resource busy or locked");
				err.code = "EBUSY";
				throw err;
			}
			return origRenameSync(from, to);
		};
		try {
			const retryRes = ebusyJournal.flushSync();
			assert.equal(retryRes.ok, true);
			assert.equal(renameAttempts, 2, "journalRing must reuse SSOT EBUSY rename retries");
		} finally {
			fs.renameSync = origRenameSync;
		}
		assert.deepEqual(fs.readdirSync(path.join(ebusyDir, "logs")), ["journal-last.jsonl"]);
		ebusyJournal.dispose();
		fs.rmSync(failFlushDir, { recursive: true, force: true });
		fs.rmSync(ebusyDir, { recursive: true, force: true });

		// Byte cap evicts oldest entries even when entry count < maxEntries
		const byteCapped = journalMod.createJournalRing({
			filePath: path.join(tmpDir, "logs", "capped.jsonl"),
			maxEntries: 100,
			maxFileBytes: 600,
			flushDelayMs: 60_000,
		});
		for (let i = 1; i <= 10; i += 1) {
			byteCapped.push("lifecycle", `${"x".repeat(120)}-${i}`, { seq: i });
		}
		const capRes = byteCapped.flushSync();
		assert.equal(capRes.ok, true);
		assert.ok(fs.statSync(byteCapped.filePath).size <= 600);
		const capEntries = byteCapped.readEntries();
		assert.ok(capEntries.length > 0 && capEntries.length < 10);
		assert.equal(capEntries[capEntries.length - 1].meta.seq, 10);

		byteCapped.clear();
		assert.equal(byteCapped.readEntries().length, 0);

		journal.dispose();
		reloaded.dispose();
		byteCapped.dispose();
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("journalRing strictly scrubs tokens, passwords, phones, emails, SNILS, Russian FIO, and handles circular meta", () => {
	const tmpDir = makeTmpDir("dente-journal-redact-");
	try {
		const journal = journalMod.createJournalRing({ userDataDir: tmpDir, flushDelayMs: 60_000 });
		const circular = { label: "ok", apiKey: "sk-live-secret999999999999999" };
		circular.self = circular;

		journal.push(
			"error",
			"Ошибка пациента Иванов Иван Иванович тел +7 (999) 123-45-67 email test@clinic.ru snils 123-456-789 01 token=supersecret123 password=qwerty postgres://admin:dbpass@127.0.0.1:5432/crm Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig12345",
			{
				patientName: "Петров Пётр Петрович",
				phone: "89997654321",
				authToken: "secret-token-value",
				nested: circular,
				err: new Error("Failed with password=hiddenpass"),
				big: 9007199254740993n,
			},
		);
		journal.flushSync();

		const rawBuffer = fs.readFileSync(journal.filePath);
		const rawText = rawBuffer.toString("utf8");
		for (const forbidden of [
			"Иванов Иван Иванович",
			"Петров Пётр Петрович",
			"123-45-67",
			"89997654321",
			"test@clinic.ru",
			"123-456-789 01",
			"supersecret123",
			"qwerty",
			"dbpass",
			"eyJhbGciOiJIUzI1NiJ9",
			"secret-token-value",
			"sk-live-secret999999999999999",
			"hiddenpass",
		]) {
			assert.equal(rawBuffer.indexOf(Buffer.from(forbidden, "utf8")), -1, `journal leaked sensitive value: ${forbidden}`);
		}

		const parsed = JSON.parse(rawText.trim());
		assert.equal(parsed.meta.patientName, "[REDACTED]");
		assert.equal(parsed.meta.phone, "[REDACTED]");
		assert.equal(parsed.meta.authToken, "[REDACTED]");
		assert.equal(parsed.meta.nested.self, "[Circular]");
		assert.equal(parsed.meta.big, "9007199254740993");
		journal.dispose();
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("classifyGraphicsDiagnostics detects software WebGL, RDP, VM, crash-loop guard, and keeps hardware GPUs clean", () => {
	// Software renderers -> isSoftwareFallback: true
	const softwareCases = [
		{ label: "SwiftShader", renderer: "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)))" },
		{ label: "Microsoft Basic Render Driver", renderer: "Microsoft Basic Render Driver" },
		{ label: "llvmpipe", renderer: "llvmpipe (LLVM 15.0.7, 256 bits)" },
		{ label: "GDI Generic", renderer: "GDI Generic" },
		{ label: "WARP", renderer: "D3D11 Warp Software Rasterizer" },
	];
	for (const sc of softwareCases) {
		const res = gfxMod.classifyGraphicsDiagnostics({
			gpuFeatureStatus: { webgl: "enabled", webgl2: "enabled", gpu_compositing: "enabled" },
			gpuInfo: { gpuDevice: [{ active: true, deviceString: sc.renderer }] },
			env: { SESSIONNAME: "Console" },
		});
		assert.equal(res.isSoftwareFallback, true, `${sc.label} must be detected as software fallback`);
		assert.equal(res.reasons.includes("software_renderer"), true);
		assert.ok(res.warningMessageRu && res.warningMessageRu.length > 20);
		for (const jargon of ["SwiftShader", "llvmpipe", "WebGL", "RDP", "API", "UUID"]) {
			assert.equal(res.warningMessageRu.includes(jargon), false, `warning must not leak dev-jargon: ${jargon}`);
		}
	}

	// Hardware GPUs -> isSoftwareFallback: false, zero warning noise
	const hardwareCases = [
		"NVIDIA GeForce RTX 3060/PCIe/SSE2",
		"AMD Radeon RX 6600 XT",
		"Intel(R) Iris(R) Xe Graphics",
	];
	for (const renderer of hardwareCases) {
		const res = gfxMod.classifyGraphicsDiagnostics({
			gpuFeatureStatus: { webgl: "enabled", webgl2: "enabled", gpu_compositing: "enabled" },
			gpuInfo: { auxAttributes: { glRenderer: renderer, glVendor: "Vendor" } },
			env: { SESSIONNAME: "Console" },
		});
		assert.equal(res.isSoftwareFallback, false, `${renderer} must NOT be flagged as software fallback`);
		assert.equal(res.isRemoteSession, false);
		assert.equal(res.warningMessageRu, null);
	}

	// Feature status alone marks software fallback even with hardware GPU name
	const featureSoftware = gfxMod.classifyGraphicsDiagnostics({
		gpuFeatureStatus: { webgl: "unavailable_software", webgl2: "disabled_software", gpu_compositing: "enabled" },
		gpuInfo: { auxAttributes: { glRenderer: "Intel(R) Iris(R) Xe Graphics" } },
		env: {},
	});
	assert.equal(featureSoftware.isSoftwareFallback, true);
	assert.equal(featureSoftware.reasons.includes("webgl_software"), true);

	// RDP session + hardware GPU -> warns calmly without calling it software fallback
	const rdpOnly = gfxMod.classifyGraphicsDiagnostics({
		gpuFeatureStatus: { webgl: "enabled", webgl2: "enabled", gpu_compositing: "enabled" },
		gpuInfo: { auxAttributes: { glRenderer: "NVIDIA GeForce GTX 1660" } },
		env: { SESSIONNAME: "RDP-Tcp#4" },
	});
	assert.equal(rdpOnly.isRemoteSession, true);
	assert.equal(rdpOnly.isSoftwareFallback, false);
	assert.ok(rdpOnly.warningMessageRu);

	// Crash-loop guard forced --disable-gpu -> software fallback
	const guardDisabled = gfxMod.classifyGraphicsDiagnostics({
		gpuFeatureStatus: { webgl: "disabled_off", webgl2: "disabled_off" },
		gpuInfo: null,
		env: {},
		gpuCrashState: { gpuDisabled: true },
	});
	assert.equal(guardDisabled.isSoftwareFallback, true);
	assert.equal(guardDisabled.gpuDisabledByGuard, true);
	assert.equal(guardDisabled.reasons.includes("gpu_crash_loop_disabled"), true);
});

test("collectRuntimeGraphicsDiagnostics logs to journal-last.jsonl, survives app errors, and wires through IPC/preload", async () => {
	const tmpDir = makeTmpDir("dente-gfx-ipc-");
	try {
		const journal = journalMod.createJournalRing({ userDataDir: tmpDir, flushDelayMs: 60_000 });
		const mockApp = {
			getGPUFeatureStatus: () => ({ webgl: "unavailable_software", webgl2: "disabled_software", gpu_compositing: "disabled_software" }),
			getGPUInfo: async () => ({
				auxAttributes: {
					glRenderer: "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))",
					glVendor: "Google Inc.",
				},
			}),
		};

		const diag = await gfxMod.collectRuntimeGraphicsDiagnostics({
			app: mockApp,
			userDataDir: tmpDir,
			env: { SESSIONNAME: "RDP-Tcp#1" },
			journal,
		});
		journal.flushSync();

		assert.equal(diag.isSoftwareFallback, true);
		assert.equal(diag.isRemoteSession, true);
		assert.equal(journal.readEntries().length, 1);
		assert.equal(journal.readEntries()[0].kind, "gpu");
		assert.equal(journal.readEntries()[0].meta.isSoftwareFallback, true);

		// App throwing in getGPUInfo does not crash startup
		const resilient = await gfxMod.collectRuntimeGraphicsDiagnostics({
			app: {
				getGPUFeatureStatus: () => ({ webgl: "enabled", webgl2: "enabled" }),
				getGPUInfo: async () => {
					throw new Error("GPU info unavailable");
				},
			},
			userDataDir: tmpDir,
			env: {},
			journal,
		});
		assert.equal(resilient.isSoftwareFallback, false);

		// IPC + preload parity check
		const mainFrame = { url: "http://127.0.0.1:4199/" };
		const trustedWin = { isDestroyed: () => false, webContents: { mainFrame } };
		const validEvent = { sender: trustedWin.webContents, senderFrame: mainFrame };
		const registered = new Map();
		registerIpcHandlers({
			ipcMain: { handle: (ch, fn) => registered.set(ch, fn) },
			dialog: { async showOpenDialog() { return { canceled: true, filePaths: [] }; } },
			getMainWindow: () => trustedWin,
			getAllowedOrigins: () => ["http://127.0.0.1:4199"],
			toggleFullScreen: () => ({}),
			toggleKioskMode: () => ({}),
			getWindowState: () => ({}),
			checkForDesktopUpdates: async () => ({}),
			installDesktopUpdate: async () => ({}),
			getUserDataDir: () => tmpDir,
			getRuntimeGraphicsDiagnostics: async () => diag,
		});

		let exposedApi = null;
		const mockElectron = {
			contextBridge: { exposeInMainWorld: (_k, api) => { exposedApi = api; } },
			ipcRenderer: {
				invoke: async (ch, ...args) => {
					const fn = registered.get(ch);
					assert.equal(typeof fn, "function", `missing handler for ${ch}`);
					return await fn(validEvent, ...args);
				},
				on: () => {},
				removeListener: () => {},
			},
		};
		const preloadPath = require.resolve("../preload.cjs");
		const originalLoad = Module._load;
		delete require.cache[preloadPath];
		Module._load = function patchedLoad(request, parent, isMain) {
			return request === "electron" ? mockElectron : originalLoad.call(this, request, parent, isMain);
		};
		try {
			require(preloadPath);
		} finally {
			Module._load = originalLoad;
			delete require.cache[preloadPath];
		}

		const ipcDiag = await exposedApi.getRuntimeGraphicsDiagnostics();
		assert.equal(ipcDiag.isSoftwareFallback, true);
		assert.equal(ipcDiag.isRemoteSession, true);

		journal.dispose();
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("updater rollback persists recovery report when restore or restart throws, and watchdog still rolls back slot", async () => {
	const tmpDir = makeTmpDir("dente-upd-hardening-");
	try {
		// 1. restoreColdPgDataSnapshot missing snapshot returns structured failure
		const missing = await updater.restoreColdPgDataSnapshot(path.join(tmpDir, "no-snap"), path.join(tmpDir, "pgdata"));
		assert.equal(missing.restored, false);
		assert.equal(missing.reason, "snapshot_missing");

		// 2. verifyPostUpdateHealthOrRecover writes report even if restoreSnapshot throws
		fs.writeFileSync(
			path.join(tmpDir, updater.UPDATE_FLAG_FILE_NAME),
			JSON.stringify({ fromVersion: "1.0.0", targetVersion: "1.1.0" }),
			"utf8",
		);
		const restoreThrowReport = await updater.verifyPostUpdateHealthOrRecover({
			userDataDir: tmpDir,
			apiBaseUrl: "http://127.0.0.1:4100",
			healthTimeoutMs: 20,
			pollIntervalMs: 10,
			probeApiHealth: async () => ({ reachable: false, error: "down" }),
			stopManagedServices: async () => {},
			restoreSnapshot: async () => {
				throw new Error("ENOSPC during restore");
			},
		});
		assert.equal(restoreThrowReport.status, "recovery_failed");
		assert.equal(restoreThrowReport.recovered, false);
		assert.equal(restoreThrowReport.restoreError, "ENOSPC during restore");
		assert.equal(updater.getLastUpdateRecoveryReport(tmpDir)?.restoreError, "ENOSPC during restore");
		const failedFlagPath1 = path.join(tmpDir, updater.UPDATE_FLAG_FILE_NAME);
		assert.equal(fs.existsSync(failedFlagPath1), true, "update-in-progress.flag must be retained on failed rollback");
		assert.equal(readJsonDurableSync(failedFlagPath1)?.status, "recovery_failed");

		// 3. verifyPostUpdateHealthOrRecover writes report and keeps flag in recovery_failed if startManagedBackend throws
		fs.writeFileSync(
			path.join(tmpDir, updater.UPDATE_FLAG_FILE_NAME),
			JSON.stringify({ fromVersion: "1.0.0", targetVersion: "1.1.1" }),
			"utf8",
		);
		const restartThrowReport = await updater.verifyPostUpdateHealthOrRecover({
			userDataDir: tmpDir,
			apiBaseUrl: "http://127.0.0.1:4100",
			healthTimeoutMs: 20,
			pollIntervalMs: 10,
			probeApiHealth: async () => ({ reachable: false, error: "down" }),
			stopManagedServices: async () => {},
			restoreSnapshot: async () => ({ restored: true, brokenBackupDir: null }),
			startManagedBackend: async () => {
				throw new Error("port 5432 occupied");
			},
		});
		assert.equal(restartThrowReport.status, "recovery_failed");
		assert.equal(restartThrowReport.recovered, true);
		assert.equal(restartThrowReport.healthyAfterRollback, false);
		assert.equal(restartThrowReport.restartError, "port 5432 occupied");
		const failedFlagPath2 = path.join(tmpDir, updater.UPDATE_FLAG_FILE_NAME);
		assert.equal(fs.existsSync(failedFlagPath2), true, "update-in-progress.flag must be retained when post-rollback health fails");
		assert.equal(readJsonDurableSync(failedFlagPath2)?.status, "recovery_failed");

		// 4. upgradeWatchdog still rolls back slot_b -> slot_a and quarantines even if restoreCheckpointFn throws
		const pf = path.join(tmpDir, "PF");
		const pd = path.join(tmpDir, "PD");
		const layout = slotUpdater.resolveSlotLayout({ programFilesRoot: pf, programDataRoot: pd });
		await fsp.mkdir(layout.slotADir, { recursive: true });
		await fsp.mkdir(layout.slotBDir, { recursive: true });
		await fsp.mkdir(layout.pgdataDir, { recursive: true });
		await fsp.mkdir(layout.preUpgradeBackupsDir, { recursive: true });

		slotUpdater.writeActiveSlotStateAtomic(layout, {
			schemaVersion: 1,
			active: "b",
			previous: "a",
			activeVersion: "1.0.0",
			activeVersionSeq: 10,
			pendingVersion: "1.0.1-bad",
			pendingVersionSeq: 11,
			pendingVerification: true,
			failedAttempts: 1,
			maxFailedAttempts: 2,
			preUpgradeCheckpointPath: path.join(layout.preUpgradeBackupsDir, "before_1.0.0.dt2"),
			quarantinedVersions: [],
			lastRollbackReason: null,
			updatedAtIso: new Date().toISOString(),
		});

		const watchdogRes = await slotUpdater.runPostUpgradeWatchdog({
			layout,
			probeHealthFn: async () => ({ ok: false, reason: "boot_crash" }),
			restoreCheckpointFn: async () => {
				throw new Error("checkpoint corrupt");
			},
			timeoutMs: 20,
			pollIntervalMs: 10,
			maxFailedAttempts: 2,
		});
		assert.equal(watchdogRes.status, "rolled_back");
		assert.equal(watchdogRes.restoredSlot, "a");
		assert.equal(watchdogRes.checkpointRestored, false);
		assert.equal(watchdogRes.checkpointRestoreError, "checkpoint corrupt");
		assert.equal(slotUpdater.readActiveSlotState(layout).active, "a");
		assert.equal(slotUpdater.readActiveSlotState(layout).quarantinedVersions.includes("1.0.1-bad"), true);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("journal export IPC re-scrubs PII, tokens, and user-login paths; manual rollback IPC fails closed without populated backup slot", async () => {
	const tmpDir = makeTmpDir("dente-resilience-ipc-");
	try {
		const journal = journalMod.createJournalRing({ userDataDir: tmpDir, flushDelayMs: 60_000 });
		journal.push(
			"error",
			"Сбой чтения C:\\Users\\Ivanov\\AppData\\study.dcm и /home/petrov/logs.txt для Иванов Иван Иванович +7 999 111-22-33",
			{
				patientName: "Смирнова Анна",
				winPathEscaped: "C:\\\\Users\\\\DoctorAlex\\\\Desktop\\\\a.dcm",
				macPath: "/Users/maria/Documents/scan.zip",
				token: "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig999",
			},
		);
		journal.flushSync();

		// Append a raw tampered line directly to disk to verify IPC re-scrubs on read/export
		fs.appendFileSync(
			journal.filePath,
			`${JSON.stringify({
				timestampIso: "2026-12-22T10:00:00.000Z",
				kind: "action",
				message: "Открыт файл C:\\Users\\LegacyUser\\doc.pdf тел 89165554433 СНИЛС 112-233-445 95",
			})}\n`,
			"utf8",
		);

		const pf = path.join(tmpDir, "PF");
		const pd = path.join(tmpDir, "PD");
		const layout = slotUpdater.resolveSlotLayout({ programFilesRoot: pf, programDataRoot: pd });

		const mainFrame = { url: "http://127.0.0.1:4199/" };
		const trustedWin = { isDestroyed: () => false, webContents: { mainFrame } };
		const validEvent = { sender: trustedWin.webContents, senderFrame: mainFrame };
		const registered = new Map();
		const rollbackEvents = [];
		registerIpcHandlers({
			ipcMain: { handle: (ch, fn) => registered.set(ch, fn) },
			dialog: { async showOpenDialog() { return { canceled: true, filePaths: [] }; } },
			getMainWindow: () => trustedWin,
			getAllowedOrigins: () => ["http://127.0.0.1:4199"],
			toggleFullScreen: () => ({}),
			toggleKioskMode: () => ({}),
			getWindowState: () => ({}),
			checkForDesktopUpdates: async () => ({}),
			installDesktopUpdate: async () => ({}),
			getUserDataDir: () => tmpDir,
			getDiagnosticJournal: () => journal,
			getSlotLayout: () => layout,
			onRollbackCompleted: async (res) => { rollbackEvents.push(res); },
		});

		// 1. Journal export strips PII, tokens, and Windows/POSIX usernames and never exposes filePath
		const getJournal = registered.get("dente:get-diagnostic-journal");
		const exported = await getJournal(validEvent, { limit: 10 });
		assert.equal(exported.ok, true);
		assert.equal(exported.fileName, "journal-last.jsonl");
		assert.equal("filePath" in exported, false);
		assert.equal(exported.entryCount, 2);
		for (const forbidden of [
			"Ivanov",
			"petrov",
			"DoctorAlex",
			"maria",
			"LegacyUser",
			"Иванов Иван Иванович",
			"Смирнова Анна",
			"111-22-33",
			"89165554433",
			"112-233-445",
			"eyJhbGciOiJIUzI1NiJ9",
		]) {
			assert.equal(exported.jsonlText.includes(forbidden), false, `journal export leaked: ${forbidden}`);
		}
		assert.equal(exported.jsonlText.includes("[REDACTED_USER]"), true);

		// Support bundle builder also scrubs user-login paths in logsText & journalText
		const directScrub = supportBundleBuilder.scrubSupportText("C:\\Users\\Ivanov\\file.txt /Users/elena/a /home/oleg/b");
		assert.equal(directScrub.includes("Ivanov"), false);
		assert.equal(directScrub.includes("elena"), false);
		assert.equal(directScrub.includes("oleg"), false);

		// 2. Manual rollback fails closed when active_slot.json is missing
		const getRollbackStatus = registered.get("dente:get-rollback-status");
		const runRollback = registered.get("dente:rollback-to-previous-version");

		const noState = await getRollbackStatus(validEvent, undefined);
		assert.equal(noState.available, false);
		assert.equal(noState.code, "NO_SLOT_STATE");
		const refusedNoState = await runRollback(validEvent, { confirmed: true });
		assert.equal(refusedNoState.ok, false);
		assert.equal(rollbackEvents.length, 0);

		// 3. Manual rollback fails closed when slot_a directory is empty
		await fsp.mkdir(layout.slotADir, { recursive: true });
		await fsp.mkdir(layout.slotBDir, { recursive: true });
		slotUpdater.writeActiveSlotStateAtomic(layout, {
			schemaVersion: 1,
			active: "b",
			previous: "a",
			activeVersion: "2.1.0",
			activeVersionSeq: 210,
			previousVersion: "2.0.0",
			previousVersionSeq: 200,
			pendingVersion: null,
			pendingVersionSeq: null,
			pendingVerification: false,
			failedAttempts: 0,
			maxFailedAttempts: 2,
			preUpgradeCheckpointPath: null,
			quarantinedVersions: [],
			lastRollbackReason: null,
			updatedAtIso: new Date().toISOString(),
		});
		const emptyPrev = await getRollbackStatus(validEvent, undefined);
		assert.equal(emptyPrev.available, false);
		assert.equal(emptyPrev.code, "PREVIOUS_SLOT_EMPTY");
		const refusedEmpty = await runRollback(validEvent, { confirmed: true });
		assert.equal(refusedEmpty.ok, false);

		// 4. With populated slot_a, status is available and confirmed rollback atomically flips b -> a
		await fsp.writeFile(path.join(layout.slotADir, "app.cjs"), "module.exports='2.0.0';\n", "utf8");
		const ready = await getRollbackStatus(validEvent, undefined);
		assert.equal(ready.available, true);
		assert.equal(ready.currentVersion, "2.1.0");
		assert.equal(ready.previousVersion, "2.0.0");
		assert.equal("slotADir" in ready, false);

		const rolled = await runRollback(validEvent, { confirmed: true, reason: "Тестовый откат" });
		assert.equal(rolled.ok, true);
		assert.equal(rolled.restoredSlot, "a");
		assert.equal(rolled.restoredVersion, "2.0.0");
		assert.equal(rollbackEvents.length, 1);

		const afterState = slotUpdater.readActiveSlotState(layout);
		assert.equal(afterState.active, "a");
		assert.equal(afterState.previous, "b");
		assert.equal(afterState.activeVersion, "2.0.0");
		assert.equal(afterState.previousVersion, "2.1.0");
		assert.equal(afterState.lastRollbackReason, "Тестовый откат");

		// 5. Rolling back while pendingVerification=true clears previousVersion so unconfirmed build isn't offered again
		await fsp.writeFile(path.join(layout.slotBDir, "app.cjs"), "module.exports='2.2.0-pending';\n", "utf8");
		slotUpdater.writeActiveSlotStateAtomic(layout, {
			...afterState,
			active: "b",
			previous: "a",
			activeVersion: "2.0.0",
			activeVersionSeq: 200,
			previousVersion: "2.0.0",
			previousVersionSeq: 200,
			pendingVersion: "2.2.0-pending",
			pendingVersionSeq: 220,
			pendingVerification: true,
		});
		const pendingRollback = await runRollback(validEvent, { confirmed: true });
		assert.equal(pendingRollback.ok, true);
		assert.equal(slotUpdater.readActiveSlotState(layout).previousVersion, null);
		assert.equal(slotUpdater.readActiveSlotState(layout).pendingVerification, false);

		journal.dispose();
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("08AA W8: downloadUpdateArtifactWithResume handles 206 resume, 416 reset, ETag/Content-Range mismatch reset, SHA-256 & Ed25519 signature, and slow first launch notice", async () => {
	const crypto = await import("node:crypto");
	const { Readable } = await import("node:stream");
	const supervisor = require("../src/embeddedServerSupervisor.cjs");
	const tmpDir = makeTmpDir("dente-w8-range-");
	try {
		const payloadBuf = Buffer.from("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-DENTE-UPDATER-PAYLOAD");
		const expectedSha256 = crypto.createHash("sha256").update(payloadBuf).digest("hex");
		const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
		const publicKeyPem = publicKey.export({ type: "spki", format: "pem" });
		const validSig = crypto.sign(null, Buffer.from(expectedSha256, "utf8"), privateKey).toString("base64");
		const destPath = path.join(tmpDir, "dente-setup.exe");
		const partPath = `${destPath}.part`;
		const metaPath = `${partPath}.meta.json`;

		const streamFromBuffer = (buf) => Readable.toWeb(Readable.from([buf]));
		const makeHeaders = (map) => ({
			get(key) {
				return map[String(key).toLowerCase()] ?? null;
			},
		});

		// 1. Valid 206 Partial Content resume with matching ETag & Content-Range
		await fsp.writeFile(partPath, payloadBuf.subarray(0, 10));
		await fsp.writeFile(metaPath, JSON.stringify({ etag: '"v2"', url: "https://updates.dente.local/setup.exe" }), "utf8");
		const seenHeaders1 = [];
		const okResume = await updater.downloadUpdateArtifactWithResume({
			url: "https://updates.dente.local/setup.exe",
			destPath,
			expectedSha256,
			signatureBase64: validSig,
			publicKeyPem,
			fetchImpl: async (_url, init) => {
				seenHeaders1.push(init.headers);
				return {
					status: 206,
					headers: makeHeaders({
						etag: '"v2"',
						"content-range": `bytes 10-${payloadBuf.length - 1}/${payloadBuf.length}`,
					}),
					body: streamFromBuffer(payloadBuf.subarray(10)),
				};
			},
		});
		assert.equal(okResume.ok, true);
		assert.equal(okResume.resumedFromBytes, 10);
		assert.equal(okResume.resetOccurred, false);
		assert.equal(seenHeaders1[0].Range, "bytes=10-");
		assert.equal(seenHeaders1[0]["If-Range"], '"v2"');
		assert.deepEqual(await fsp.readFile(destPath), payloadBuf);
		await fsp.rm(destPath, { force: true });

		// 2. ETag mismatch on 206 safely resets to byte 0 and downloads clean file
		await fsp.writeFile(partPath, Buffer.from("STALE_OLD_"));
		await fsp.writeFile(metaPath, JSON.stringify({ etag: '"v1"', url: "https://updates.dente.local/setup.exe" }), "utf8");
		let call2 = 0;
		const etagReset = await updater.downloadUpdateArtifactWithResume({
			url: "https://updates.dente.local/setup.exe",
			destPath,
			expectedSha256,
			signatureBase64: validSig,
			publicKeyPem,
			fetchImpl: async () => {
				call2 += 1;
				if (call2 === 1) {
					return {
						status: 206,
						headers: makeHeaders({
							etag: '"v2"',
							"content-range": `bytes 10-${payloadBuf.length - 1}/${payloadBuf.length}`,
						}),
						body: streamFromBuffer(payloadBuf.subarray(10)),
					};
				}
				return {
					status: 200,
					headers: makeHeaders({ etag: '"v2"', "content-length": String(payloadBuf.length) }),
					body: streamFromBuffer(payloadBuf),
				};
			},
		});
		assert.equal(etagReset.ok, true);
		assert.equal(etagReset.resetOccurred, true);
		assert.equal(etagReset.resumedFromBytes, 0);
		assert.deepEqual(await fsp.readFile(destPath), payloadBuf);
		await fsp.rm(destPath, { force: true });

		// 3. HTTP 416 Range Not Satisfiable resets to byte 0 cleanly
		await fsp.writeFile(partPath, Buffer.alloc(payloadBuf.length + 50, 0x41));
		let call3 = 0;
		const r416 = await updater.downloadUpdateArtifactWithResume({
			url: "https://updates.dente.local/setup.exe",
			destPath,
			expectedSha256,
			signatureBase64: validSig,
			publicKeyPem,
			fetchImpl: async () => {
				call3 += 1;
				if (call3 === 1) return { status: 416, headers: makeHeaders({}), body: null };
				return {
					status: 200,
					headers: makeHeaders({ "content-length": String(payloadBuf.length) }),
					body: streamFromBuffer(payloadBuf),
				};
			},
		});
		assert.equal(r416.ok, true);
		assert.equal(r416.resetOccurred, true);
		assert.deepEqual(await fsp.readFile(destPath), payloadBuf);
		await fsp.rm(destPath, { force: true });

		// 4. Content-Range wrong start offset resets to byte 0 (never glues corrupt bytes)
		await fsp.writeFile(partPath, payloadBuf.subarray(0, 12));
		let call4 = 0;
		const badRange = await updater.downloadUpdateArtifactWithResume({
			url: "https://updates.dente.local/setup.exe",
			destPath,
			expectedSha256,
			signatureBase64: validSig,
			publicKeyPem,
			fetchImpl: async () => {
				call4 += 1;
				if (call4 === 1) {
					return {
						status: 206,
						headers: makeHeaders({ "content-range": `bytes 0-${payloadBuf.length - 1}/${payloadBuf.length}` }),
						body: streamFromBuffer(payloadBuf),
					};
				}
				return {
					status: 200,
					headers: makeHeaders({ "content-length": String(payloadBuf.length) }),
					body: streamFromBuffer(payloadBuf),
				};
			},
		});
		assert.equal(badRange.ok, true);
		assert.equal(badRange.resetOccurred, true);
		assert.deepEqual(await fsp.readFile(destPath), payloadBuf);
		await fsp.rm(destPath, { force: true });

		// 5. Rejects tampered Ed25519 signature and cleans up .part
		const badSig = await updater.downloadUpdateArtifactWithResume({
			url: "https://updates.dente.local/setup.exe",
			destPath,
			expectedSha256,
			signatureBase64: Buffer.alloc(64, 0x01).toString("base64"),
			publicKeyPem,
			fetchImpl: async () => ({
				status: 200,
				headers: makeHeaders({ "content-length": String(payloadBuf.length) }),
				body: streamFromBuffer(payloadBuf),
			}),
		});
		assert.equal(badSig.ok, false);
		assert.equal(badSig.code, "INVALID_SIGNATURE");
		assert.equal(fs.existsSync(partPath), false);

		// 6. Slow first launch notice stays hidden under 5s and surfaces at >= 5s (both helper and supervisor)
		assert.equal(updater.resolvePostUpdateSlowStartNotice({ elapsedMs: 3200, isFirstLaunchOrPostUpdate: true }).showBanner, false);
		assert.equal(updater.resolvePostUpdateSlowStartNotice({ elapsedMs: 8000, isFirstLaunchOrPostUpdate: false }).showBanner, false);
		const slowNotice = updater.resolvePostUpdateSlowStartNotice({ elapsedMs: 5200, isFirstLaunchOrPostUpdate: true });
		assert.equal(slowNotice.showBanner, true);
		assert.equal(slowNotice.messageRu, updater.SLOW_FIRST_LAUNCH_MESSAGE_RU);

		const fastProg = supervisor.emitStartupProgress("pg_start", 40, "Запуск", { isFirstLaunchOrPostUpdate: true, elapsedMs: 1200 });
		assert.equal(fastProg.slowFirstLaunchNotice, null);
		const slowProg = supervisor.emitStartupProgress("pg_start", 45, "Запуск", { isFirstLaunchOrPostUpdate: true, elapsedMs: 6500 });
		assert.equal(slowProg.slowFirstLaunchNotice, updater.SLOW_FIRST_LAUNCH_MESSAGE_RU);
		supervisor.emitStartupProgress("ready", 100, "Готово", { elapsedMs: 7000 });
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("updater UX translates Win32 ERROR_CANCELLED 1223 & TLS/clock errors, persists skipVersion & installOnQuit without killing live services", async () => {
	const tmpDir = makeTmpDir("dente-upd-ux-");
	try {
		// 1. ERROR_CANCELLED (1223) UAC guidance
		const uacErr = Object.assign(new Error("spawn failed"), { code: 1223 });
		const uacFormatted = updater.formatUpdateErrorMessageRu(uacErr);
		assert.equal(uacFormatted.errorCode, "UAC_CANCELLED");
		assert.ok(uacFormatted.messageRu.includes("мигающий значок"));

		// 2. TLS / system clock guidance
		const certErr = Object.assign(new Error("certificate is not yet valid"), { code: "CERT_NOT_YET_VALID" });
		const certFormatted = updater.formatUpdateErrorMessageRu(certErr);
		assert.equal(certFormatted.errorCode, "TLS_OR_CLOCK");
		assert.ok(certFormatted.messageRu.includes("дату, время"));
		assert.equal(certFormatted.messageRu.includes("CERT_NOT_YET_VALID"), false);

		// 3. skipVersion suppresses repeated prompt for skipped release and honors ignoreSkipped
		updater.setSkipUpdateVersion(tmpDir, "2.3.4");
		assert.equal(updater.readUpdatePrefs(tmpDir).skipVersion, "2.3.4");
		const fakeApp = { getVersion: () => "2.3.0", getPath: () => tmpDir };
		const fakeAutoUpdater = {
			autoDownload: false,
			checkForUpdates: async () => ({ updateInfo: { version: "2.3.4", releaseNotes: "notes" } }),
		};
		const skipped = await updater.checkForDesktopUpdates(fakeApp, {
			userDataDir: tmpDir,
			autoUpdater: fakeAutoUpdater,
		});
		assert.equal(skipped.updateAvailable, false);
		assert.equal(skipped.skippedVersion, "2.3.4");

		const forced = await updater.checkForDesktopUpdates(fakeApp, {
			userDataDir: tmpDir,
			autoUpdater: fakeAutoUpdater,
			ignoreSkipped: true,
		});
		assert.equal(forced.updateAvailable, true);

		// 4. Error in checkForUpdates returns translated Russian message (never raw CERT_HAS_EXPIRED)
		const failedCheck = await updater.checkForDesktopUpdates(fakeApp, {
			userDataDir: tmpDir,
			autoUpdater: {
				checkForUpdates: async () => {
					throw Object.assign(new Error("CERT_HAS_EXPIRED"), { code: "CERT_HAS_EXPIRED" });
				},
			},
		});
		assert.equal(failedCheck.updateAvailable, false);
		assert.equal(failedCheck.errorCode, "TLS_OR_CLOCK");
		assert.equal(failedCheck.error.includes("CERT_HAS_EXPIRED"), false);

		// 5. installOnQuit persists preference and does NOT stop running services mid-shift
		let stopCalls = 0;
		const quitInstallRes = await updater.installDesktopUpdate({
			userDataDir: tmpDir,
			currentVersion: "2.3.0",
			targetVersion: "2.3.5",
			installOnQuit: true,
			runPreUpdateBackup: async () => ({ success: true, mode: "online", filePath: path.join(tmpDir, "b.dt2") }),
			stopManagedServices: async () => {
				stopCalls += 1;
			},
		});
		assert.equal(quitInstallRes.success, true);
		assert.equal(quitInstallRes.installOnQuit, true);
		assert.equal(stopCalls, 0);
		assert.equal(updater.readUpdatePrefs(tmpDir).installOnQuit, true);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});
