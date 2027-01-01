import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import ctViewerBridge from "../src/ctViewerBridge.cjs";
import imagingExchangeProtocols from "../src/imagingExchangeProtocols.cjs";
import ipcHandlers from "../src/ipcHandlers.cjs";
import supportBundleBuilder from "../src/supportBundleBuilder.cjs";
import updater from "../src/windowLifecycleAndUpdater.cjs";

test("ctViewerBridge getWindowsDcmAssociation passes windowsHide/timeout and handles timeout, abort, non-zero exit without throwing", async () => {
	// 1. Timeout error -> returns null cleanly
	let capturedOpts = null;
	const timedOut = await ctViewerBridge.getWindowsDcmAssociation({
		platform: "win32",
		timeoutMs: 250,
		execFileAsyncFn: async (_exe, _args, opts) => {
			capturedOpts = opts;
			const err = new Error("Command timed out");
			err.code = "ETIMEDOUT";
			err.killed = true;
			throw err;
		},
	});
	assert.equal(timedOut, null);
	assert.equal(capturedOpts?.windowsHide, true);
	assert.equal(capturedOpts?.timeout, 250);

	// 2. Non-zero exit code -> returns null cleanly
	const nonZero = await ctViewerBridge.getWindowsDcmAssociation({
		platform: "win32",
		execFileAsyncFn: async () => {
			const err = new Error("File association not found");
			err.code = 1;
			throw err;
		},
	});
	assert.equal(nonZero, null);

	// 3. Valid association -> resolves executable asynchronously
	const found = await ctViewerBridge.getWindowsDcmAssociation({
		platform: "win32",
		execFileAsyncFn: async (_exe, args) => {
			if (args.includes("assoc")) return { stdout: ".dcm=DicomViewer.File\r\n" };
			return { stdout: 'DicomViewer.File="C:\\Imaging\\DicomViewer.exe" "%1"\r\n' };
		},
		pathExistsFn: async (target) => target === "C:\\Imaging\\DicomViewer.exe",
	});
	assert.deepEqual(found, { exePath: "C:\\Imaging\\DicomViewer.exe", name: "DicomViewer" });

	// 4. Non-win32 short-circuits cleanly
	const linux = await ctViewerBridge.getWindowsDcmAssociation({ platform: "linux" });
	assert.equal(linux, null);
});

test("imagingExchangeProtocols copyDigoraCommandToClipboard handles timeout/failure asynchronously without crashing", async () => {
	let capturedOpts = null;
	const failRes = await imagingExchangeProtocols.copyDigoraCommandToClipboard("$$DFWIN$$ TEST", {
		platform: "win32",
		timeoutMs: 500,
		execFileAsyncFn: async (_exe, _args, opts) => {
			capturedOpts = opts;
			const err = new Error("PowerShell timed out");
			err.code = "ETIMEDOUT";
			err.killed = true;
			throw err;
		},
	});
	assert.equal(failRes.copied, false);
	assert.equal(failRes.code, "CLIPBOARD_FAILED");
	assert.match(failRes.error, /timed out/i);
	assert.equal(capturedOpts?.windowsHide, true);
	assert.equal(capturedOpts?.timeout, 500);
	assert.equal(capturedOpts?.env?.DENTE_DIGORA_CMD, "$$DFWIN$$ TEST");

	const cliFailRes = await imagingExchangeProtocols.launchCliBridge(
		{ vendor: "digora", patient: { patientId: "DIG-404", lastName: "Тест", firstName: "Иван" } },
		{
			platform: "win32",
			execFileAsyncFn: async () => {
				throw new Error("Clipboard locked");
			},
		},
	);
	assert.equal(cliFailRes.success, false);
	assert.equal(cliFailRes.mode, "clipboard");
	assert.equal(cliFailRes.code, "CLIPBOARD_FAILED");
	assert.match(cliFailRes.error, /Clipboard locked/);

	const okRes = await imagingExchangeProtocols.copyDigoraCommandToClipboard("$$DFWIN$$ OK", {
		platform: "win32",
		execFileAsyncFn: async () => ({ stdout: "" }),
	});
	assert.equal(okRes.copied, true);
});

test("windowLifecycleAndUpdater snapshot/rollback stages copy in sibling dir and preserves live pgDataDir on failure", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-h99-upd-"));
	try {
		const userDataDir = path.join(tmpDir, "userData");
		const pgDataDir = path.join(userDataDir, "pgdata");
		fs.mkdirSync(pgDataDir, { recursive: true });
		fs.writeFileSync(path.join(pgDataDir, "PG_VERSION"), "18\n", "utf8");
		fs.writeFileSync(path.join(pgDataDir, "data.bin"), "ORIGINAL_CLUSTER", "utf8");

		// Missing PG_VERSION returns null cleanly
		const missingSnap = await updater.createColdPgDataSnapshot(path.join(tmpDir, "nonexistent"), userDataDir, "2.0.0");
		assert.equal(missingSnap, null);

		// Valid async snapshot creation
		const snapDir = await updater.createColdPgDataSnapshot(pgDataDir, userDataDir, "2.0.0");
		assert.ok(snapDir && fs.existsSync(path.join(snapDir, "data.bin")));

		// Corrupt live data, then atomic rollback via staging dir
		fs.writeFileSync(path.join(pgDataDir, "data.bin"), "BROKEN_AFTER_UPDATE", "utf8");
		const restored = await updater.restoreColdPgDataSnapshot(snapDir, pgDataDir);
		assert.equal(restored.restored, true);
		assert.equal(fs.readFileSync(path.join(pgDataDir, "data.bin"), "utf8"), "ORIGINAL_CLUSTER");
		assert.ok(restored.brokenBackupDir && fs.existsSync(path.join(restored.brokenBackupDir, "data.bin")));

		// No leftover .rollback-* staging directories
		const siblings = fs.readdirSync(userDataDir);
		assert.deepEqual(
			siblings.filter((name) => name.startsWith("pgdata.rollback-")),
			[],
		);

		// Failed streaming copy leaves original live pgDataDir completely intact
		const failingCopy = async () => {
			throw new Error("ENOSPC simulated mid-copy");
		};
		fs.writeFileSync(path.join(pgDataDir, "data.bin"), "STILL_INTACT", "utf8");
		const failedRestore = await updater.restoreColdPgDataSnapshot(snapDir, pgDataDir, {
			copyFileStreamFn: failingCopy,
		});
		assert.equal(failedRestore.restored, false);
		assert.equal(failedRestore.reason, "restore_copy_failed");
		assert.equal(fs.readFileSync(path.join(pgDataDir, "data.bin"), "utf8"), "STILL_INTACT");

		// Failed snapshot creation cleans up incomplete dir and .tmp dir and throws
		await assert.rejects(
			() => updater.createColdPgDataSnapshot(pgDataDir, userDataDir, "2.0.1", { copyFileStreamFn: failingCopy }),
			/ENOSPC simulated mid-copy/,
		);
		const tmpPreUpdateDir = path.join(userDataDir, "backups", "pre-update");
		assert.deepEqual(
			fs.readdirSync(tmpPreUpdateDir).filter((name) => name.startsWith("pgdata-before-v2.0.1-")),
			[],
		);
		const afterFailSiblings = fs.readdirSync(userDataDir);
		assert.deepEqual(
			afterFailSiblings.filter((name) => name.startsWith("pgdata.rollback-")),
			[],
		);

		// RT-1: Power loss between rename(pgDataDir, brokenBackupDir) and rename(stagingDir, pgDataDir)
		const crashUserData = path.join(tmpDir, "crashUserData");
		const crashPgData = path.join(crashUserData, "pgdata");
		const orphanRollback = path.join(crashUserData, "pgdata.rollback-2026-12-26T10-00-00-000Z");
		const orphanFailed = path.join(crashUserData, "pgdata.failed-update-2026-12-26T10-00-00-000Z");
		fs.mkdirSync(orphanRollback, { recursive: true });
		fs.mkdirSync(orphanFailed, { recursive: true });
		fs.writeFileSync(path.join(orphanRollback, "PG_VERSION"), "18\n", "utf8");
		fs.writeFileSync(path.join(orphanRollback, "clinical.dat"), "CLEAN_ROLLBACK_DATA", "utf8");
		fs.writeFileSync(path.join(orphanFailed, "PG_VERSION"), "18\n", "utf8");
		fs.writeFileSync(path.join(orphanFailed, "clinical.dat"), "FAILED_UPDATE_DATA", "utf8");

		const rec1 = await updater.recoverOrphanedPgDataRenameIfNeeded(crashPgData);
		assert.equal(rec1.recovered, true);
		assert.equal(rec1.sourceKind, "rollback_staging");
		assert.equal(fs.readFileSync(path.join(crashPgData, "clinical.dat"), "utf8"), "CLEAN_ROLLBACK_DATA");

		// Intact cluster must NEVER be overwritten
		const recIntact = await updater.recoverOrphanedPgDataRenameIfNeeded(crashPgData);
		assert.equal(recIntact.recovered, false);
		assert.equal(recIntact.reason, "pgdata_intact");

		// If only failed-update backup exists and live pgdata is absent, restore it instead of booting empty DB
		const crashUserData2 = path.join(tmpDir, "crashUserData2");
		const crashPgData2 = path.join(crashUserData2, "pgdata");
		const orphanFailed2 = path.join(crashUserData2, "pgdata.failed-update-2026-12-26T11-00-00-000Z");
		fs.mkdirSync(orphanFailed2, { recursive: true });
		fs.writeFileSync(path.join(orphanFailed2, "PG_VERSION"), "18\n", "utf8");
		fs.writeFileSync(path.join(orphanFailed2, "clinical.dat"), "PRESERVED_BACKUP", "utf8");

		const rec2 = await updater.recoverOrphanedPgDataRenameIfNeeded(crashPgData2);
		assert.equal(rec2.recovered, true);
		assert.equal(rec2.sourceKind, "failed_update_backup");
		assert.equal(fs.readFileSync(path.join(crashPgData2, "clinical.dat"), "utf8"), "PRESERVED_BACKUP");
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("supportBundleBuilder caps oversized JSON entries and aborts streaming ZIP when maxZipBytes exceeded", async () => {
	const hugeArray = Array.from({ length: 200 }, (_, i) => ({
		idx: i,
		note: "X".repeat(200),
	}));
	const zipBuf = await supportBundleBuilder.buildAnonymizedSupportBundleBuffer(
		{
			appVersion: "2.5.0",
			systemHealth: { items: hugeArray },
			logsText: "ok log line",
		},
		{ maxJsonEntryBytes: 1024 },
	);
	assert.ok(zipBuf.length > 0 && zipBuf.length < 100_000);

	// Aborts stream cleanly when maxZipBytes ceiling is exceeded
	await assert.rejects(
		() =>
			supportBundleBuilder.buildAnonymizedSupportBundleBuffer(
				{
					appVersion: "2.5.0",
					logsText: "A".repeat(20_000),
				},
				{ maxZipBytes: 64 },
			),
		/SUPPORT_BUNDLE_TOO_LARGE/,
	);

	// IPC handler spills or returns inline respecting MAX_SUPPORT_BUNDLE_INLINE_BYTES
	const mainFrame = { url: "http://127.0.0.1:4199/" };
	const trustedWin = { isDestroyed: () => false, webContents: { mainFrame } };
	const validEvent = { sender: trustedWin.webContents, senderFrame: mainFrame };
	const handlers = new Map();
	ipcHandlers.registerIpcHandlers({
		ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
		dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
		getMainWindow: () => trustedWin,
		getAllowedOrigins: () => ["http://127.0.0.1:4199"],
		toggleFullScreen: () => ({}),
		toggleKioskMode: () => ({}),
		getWindowState: () => ({}),
		checkForDesktopUpdates: async () => ({}),
		installDesktopUpdate: async () => ({}),
		getUserDataDir: () => os.tmpdir(),
	});
	const handler = handlers.get("dente:build-support-bundle");
	assert.equal(typeof handler, "function");
	const res = await handler(validEvent, { appVersion: "2.5.0", logsText: "diag ok" });
	assert.equal(res.filename, "dente-diag.zip");
	assert.ok(res.sizeBytes > 100 && res.sizeBytes <= ipcHandlers.MAX_SUPPORT_BUNDLE_INLINE_BYTES);
	assert.ok(res.zipBase64.length > 100);
});
