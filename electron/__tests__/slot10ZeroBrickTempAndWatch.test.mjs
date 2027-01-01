import assert from "node:assert/strict";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, describe, it } from "node:test";
import aiSecretsBridge from "../src/aiSecretsAndConnectivityBridge.cjs";
import ctViewerBridge from "../src/ctViewerBridge.cjs";
import { resolveDesktopAppVersion } from "../src/embeddedServerSupervisor.cjs";
import { registerIpcHandlers } from "../src/ipcHandlers.cjs";
import twainBridge from "../src/twainWiaScannerBridge.cjs";
import zeroBrick from "../src/zeroBrickFleetGuard.cjs";

const tempDirs = [];

function makeTempDir(prefix) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

function makeSyntheticDicomBuffer(tagText = "SLOT10_DICOM") {
	return Buffer.concat([Buffer.alloc(128, 0), Buffer.from("DICM", "ascii"), Buffer.from(tagText, "utf8")]);
}

function crc32(buf) {
	let crc = 0xffffffff;
	for (let i = 0; i < buf.length; i += 1) {
		crc ^= buf[i];
		for (let j = 0; j < 8; j += 1) {
			crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
		}
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function createSyntheticZip(entries) {
	const localParts = [];
	const centralParts = [];
	let offset = 0;

	for (const entry of entries) {
		const nameBuf = Buffer.from(entry.name, "utf8");
		const content = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content);
		const compData = zlib.deflateRawSync(content);
		const crc = crc32(content);

		const localHdr = Buffer.alloc(30);
		localHdr.writeUInt32LE(0x04034b50, 0);
		localHdr.writeUInt16LE(20, 4);
		localHdr.writeUInt16LE(8, 8);
		localHdr.writeUInt32LE(crc, 14);
		localHdr.writeUInt32LE(compData.length, 18);
		localHdr.writeUInt32LE(content.length, 22);
		localHdr.writeUInt16LE(nameBuf.length, 26);
		localParts.push(localHdr, nameBuf, compData);

		const cdHdr = Buffer.alloc(46);
		cdHdr.writeUInt32LE(0x02014b50, 0);
		cdHdr.writeUInt16LE(20, 4);
		cdHdr.writeUInt16LE(20, 6);
		cdHdr.writeUInt16LE(8, 10);
		cdHdr.writeUInt32LE(crc, 16);
		cdHdr.writeUInt32LE(compData.length, 20);
		cdHdr.writeUInt32LE(content.length, 24);
		cdHdr.writeUInt16LE(nameBuf.length, 28);
		cdHdr.writeUInt32LE(entry.externalAttr >>> 0, 38);
		cdHdr.writeUInt32LE(offset, 42);
		centralParts.push(cdHdr, nameBuf);

		offset += 30 + nameBuf.length + compData.length;
	}

	const cdBuf = Buffer.concat(centralParts);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(entries.length, 8);
	eocd.writeUInt16LE(entries.length, 10);
	eocd.writeUInt32LE(cdBuf.length, 12);
	eocd.writeUInt32LE(offset, 16);

	return Buffer.concat([...localParts, cdBuf, eocd]);
}

function tryCreateSymlink(target, linkPath, type = "file") {
	try {
		fs.symlinkSync(target, linkPath, type);
		return true;
	} catch (err) {
		if (err && (err.code === "EPERM" || err.code === "EACCES")) {
			return false;
		}
		throw err;
	}
}

async function readTempFixtureText(filePath) {
	return await fsp.readFile(filePath, "utf8");
}

async function readTempFixtureBytes(filePath) {
	return await fsp.readFile(filePath);
}

afterEach(async () => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir && fs.existsSync(dir)) {
			await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 40 });
		}
	}
});

describe("Slot 10: Electron Zero-Brick BootState, CT Viewer Temp/Symlink/.7z, TWAIN/WIA Leaks & Loopback 4100", () => {
	it("1. IPC boot-slot handlers share canonical BOOT_SLOT_STATE_FILENAME (boot-slot-state.json) with supervisor", async () => {
		const userDataDir = makeTempDir("dente-s10-boot-");
		assert.equal(zeroBrick.BOOT_SLOT_STATE_FILENAME, "boot-slot-state.json");

		const slotPath = path.join(userDataDir, zeroBrick.BOOT_SLOT_STATE_FILENAME);
		zeroBrick.initOrReadBootSlotState(slotPath, "2.4.0");
		zeroBrick.prepareAbSlotFlip({ statePath: slotPath, targetVersion: "2.5.0-rc1", bootTrials: 2 });
		await zeroBrick.rollbackFailedSlotUpdate({
			statePath: slotPath,
			failedVersion: "2.5.0-bad",
			reason: "Synthetic readiness timeout",
		});

		const makeTrustedHarness = () => {
			const mainFrame = { url: "http://127.0.0.1:4199/" };
			const trustedWin = { isDestroyed: () => false, webContents: { mainFrame } };
			return {
				trustedWin,
				validEvent: { sender: trustedWin.webContents, senderFrame: mainFrame },
			};
		};
		const h1 = makeTrustedHarness();
		const handlers = new Map();
		registerIpcHandlers({
			ipcMain: {
				handle(channel, fn) {
					handlers.set(channel, fn);
				},
			},
			getMainWindow: () => h1.trustedWin,
			getAllowedOrigins: () => ["http://127.0.0.1:4199"],
			getUserDataDir: () => userDataDir,
		});

		const getBootSlotState = handlers.get("dente:get-boot-slot-state");
		const evalSafetyGate = handlers.get("dente:evaluate-upgrade-safety-gate");
		assert.ok(getBootSlotState && evalSafetyGate);

		const state = await getBootSlotState(h1.validEvent);
		assert.equal(state.activeVersion, "2.4.0");
		assert.equal(state.quarantinedVersions.includes("2.5.0-bad"), true);
		assert.equal(fs.existsSync(path.join(userDataDir, "boot-state.json")), false);

		const blocked = await evalSafetyGate(h1.validEvent, { targetVersion: "2.5.0-bad" });
		assert.equal(blocked.allowed, false);
		assert.equal(blocked.code, "VERSION_QUARANTINED");

		// Legacy boot-state.json in the same dir MUST be completely ignored by IPC handlers
		const staleLegacyDir = makeTempDir("dente-s10-boot-legacy-");
		fs.writeFileSync(
			path.join(staleLegacyDir, "boot-state.json"),
			JSON.stringify({
				activeSlot: "slot_b",
				standbySlot: "slot_a",
				activeVersion: "9.9.9-stale",
				pendingVersion: null,
				bootConfirmationsRemaining: 0,
				quarantinedVersions: ["9.9.8-stale"],
				lastRollbackReason: "legacy file",
				updatedAtIso: new Date().toISOString(),
			}),
			"utf8",
		);
		const h2 = makeTrustedHarness();
		const legacyHandlers = new Map();
		registerIpcHandlers({
			ipcMain: {
				handle(channel, fn) {
					legacyHandlers.set(channel, fn);
				},
			},
			getMainWindow: () => h2.trustedWin,
			getAllowedOrigins: () => ["http://127.0.0.1:4199"],
			getUserDataDir: () => staleLegacyDir,
		});
		const freshCanonicalState = await legacyHandlers.get("dente:get-boot-slot-state")(h2.validEvent);
		assert.equal(freshCanonicalState.activeVersion, resolveDesktopAppVersion(), "Stale boot-state.json must be ignored");
		assert.deepEqual(freshCanonicalState.quarantinedVersions, []);
		assert.equal(fs.existsSync(path.join(staleLegacyDir, "boot-slot-state.json")), true);

		// Corrupt boot-slot-state.json MUST fail-safe (preserve evidence, block auto-upgrade, never report clean!)
		const corruptDir = makeTempDir("dente-s10-boot-corrupt-");
		const corruptPath = path.join(corruptDir, zeroBrick.BOOT_SLOT_STATE_FILENAME);
		const corruptRaw = '{"activeSlot":"slot_b","quarantinedVersions":["2.9';
		fs.writeFileSync(corruptPath, corruptRaw, "utf8");
		const h3 = makeTrustedHarness();
		const corruptHandlers = new Map();
		registerIpcHandlers({
			ipcMain: {
				handle(channel, fn) {
					corruptHandlers.set(channel, fn);
				},
			},
			getMainWindow: () => h3.trustedWin,
			getAllowedOrigins: () => ["http://127.0.0.1:4199"],
			getUserDataDir: () => corruptDir,
		});
		const corruptState = await corruptHandlers.get("dente:get-boot-slot-state")(h3.validEvent);
		assert.equal(corruptState.stateCorrupted, true);
		assert.equal(await readTempFixtureText(corruptPath), corruptRaw, "Corrupt boot file must NOT be silently overwritten");
		assert.ok(corruptState.corruptBackupPath && fs.existsSync(corruptState.corruptBackupPath));
		const corruptGate = await corruptHandlers.get("dente:evaluate-upgrade-safety-gate")(
			h3.validEvent,
			{ targetVersion: "3.0.0" },
		);
		assert.equal(corruptGate.allowed, false);
		assert.equal(corruptGate.code, "BOOT_STATE_CORRUPTED");
	});

	it("2. ctViewerBridge blocks Unix symlink ZIP entries, refuses .7z/.rar honestly, removes legacy brand, and sweeps stale temp without deleting live viewer", async () => {
		const workDir = makeTempDir("dente-s10-ct-");
		const ctTempRoot = path.join(workDir, "DenteCT");
		const fakeExe = path.join(workDir, "viewer.exe");
		fs.writeFileSync(fakeExe, "MZ_STUB");

		// A) Brand string removed from built-in viewer entry
		const viewers = await ctViewerBridge.detectInstalledCtViewers({
			platform: "linux",
			pathExistsFn: async () => false,
		});
		const builtin = viewers.find((v) => v.id === "dente-cbct-studio");
		assert.ok(builtin);
		assert.equal(builtin.name.includes("DENTE 3D MPR"), false);
		assert.equal(builtin.name, "Встроенная 3D-студия КТ");

		// B) Unix symlink inside ZIP rejected AND temp extraction folder cleaned immediately
		const unixSymlinkAttr = ((0o120777 << 16) >>> 0);
		const symlinkZipPath = path.join(workDir, "unix_symlink.zip");
		fs.writeFileSync(
			symlinkZipPath,
			createSyntheticZip([
				{
					name: "DICOM/link_to_etc_passwd.dcm",
					content: Buffer.from("/etc/passwd"),
					externalAttr: unixSymlinkAttr,
				},
				{
					name: "DICOM/slice_001.dcm",
					content: makeSyntheticDicomBuffer("VALID_SLICE"),
					externalAttr: ((0o100644 << 16) >>> 0),
				},
			]),
		);

		await assert.rejects(
			() => ctViewerBridge.extractCtZipForExternalViewer(symlinkZipPath, { tempRootDir: ctTempRoot }),
			/ZIP_SYMLINK_BLOCKED/,
		);
		const leftoverAfterReject = fs.existsSync(ctTempRoot) ? fs.readdirSync(ctTempRoot) : [];
		assert.deepEqual(leftoverAfterReject, [], "Rejected symlink ZIP must leave zero ct_* temp dirs");

		const fakeExeDeps = {
			getDcmAssociationFn: async () => ({ exePath: fakeExe, name: "viewer" }),
		};

		// launchExternalCtViewer must NOT fall back to passing rejected symlink ZIP to spawn
		let spawnCalled = false;
		const launchSymRes = await ctViewerBridge.launchExternalCtViewer(
			{
				viewerId: "generic",
				exePath: fakeExe,
				studyPath: symlinkZipPath,
				tempRootDir: ctTempRoot,
				spawnFn: () => {
					spawnCalled = true;
					return { pid: 12345, once() {}, unref() {} };
				},
			},
			fakeExeDeps,
		);
		assert.equal(launchSymRes.success, false);
		assert.equal(launchSymRes.code, "ZIP_SYMLINK_BLOCKED");
		assert.equal(launchSymRes.canFallbackToInternalStudio, true);
		assert.equal(spawnCalled, false);

		// C) .7z and .rar honest refusal without spawning viewer
		for (const ext of [".7z", ".rar"]) {
			const archPath = path.join(workDir, `patient_study${ext}`);
			fs.writeFileSync(archPath, "raw-archive");
			const res = await ctViewerBridge.launchExternalCtViewer(
				{
					viewerId: "generic",
					exePath: fakeExe,
					studyPath: archPath,
					spawnFn: () => {
						spawnCalled = true;
						return { pid: 12345, once() {}, unref() {} };
					},
				},
				fakeExeDeps,
			);
			assert.equal(res.success, false);
			assert.equal(res.code, "UNSUPPORTED_EXTERNAL_ARCHIVE_FORMAT");
			assert.equal(res.archiveFormat, ext);
			assert.equal(res.canFallbackToInternalStudio, true);
			assert.equal(spawnCalled, false, `${ext} must never be passed raw to external viewer`);
		}

		// D) spawn error cleans extracted folder immediately
		const cleanZipPath = path.join(workDir, "clean_ct.zip");
		fs.writeFileSync(
			cleanZipPath,
			createSyntheticZip([
				{
					name: "DICOM/slice_001.dcm",
					content: makeSyntheticDicomBuffer("CLEAN_SLICE"),
					externalAttr: ((0o100644 << 16) >>> 0),
				},
			]),
		);
		const spawnFailRes = await ctViewerBridge.launchExternalCtViewer(
			{
				viewerId: "generic",
				exePath: fakeExe,
				studyPath: cleanZipPath,
				tempRootDir: ctTempRoot,
				spawnFn: () => {
					throw new Error("ENOENT_SPAWN_FAIL");
				},
			},
			fakeExeDeps,
		);
		assert.equal(spawnFailRes.success, false);
		assert.deepEqual(fs.readdirSync(ctTempRoot), [], "Spawn error must remove extracted ct_* temp dir");

		// E) cleanupStaleCtTempDirs preserves active live-PID dir even past TTL, reaps dead/expired dir, ignores fresh dir
		const fakeChild = new EventEmitter();
		fakeChild.pid = 777777;
		fakeChild.unref = () => {};
		const liveLaunch = await ctViewerBridge.launchExternalCtViewer(
			{
				viewerId: "generic",
				exePath: fakeExe,
				studyPath: cleanZipPath,
				tempRootDir: ctTempRoot,
				spawnFn: () => fakeChild,
			},
			fakeExeDeps,
		);
		assert.equal(liveLaunch.success, true);
		const liveDir = liveLaunch.extractedTempRoot;
		assert.ok(liveDir && fs.existsSync(liveDir));

		const expiredDir = path.join(ctTempRoot, "ct_1000_deadbeef");
		fs.mkdirSync(expiredDir, { recursive: true });
		const oldDate = new Date(Date.now() - 48 * 60 * 60 * 1000);
		fs.utimesSync(liveDir, oldDate, oldDate);
		fs.utimesSync(expiredDir, oldDate, oldDate);

		const freshDir = path.join(ctTempRoot, "ct_2000_cafebabe");
		fs.mkdirSync(freshDir, { recursive: true });

		const aliveCleanup = await ctViewerBridge.cleanupStaleCtTempDirs({
			tempRootDir: ctTempRoot,
			maxAgeMs: 24 * 60 * 60 * 1000,
			isPidAliveFn: (pid) => pid === 777777,
		});
		assert.equal(fs.existsSync(liveDir), true, "Active viewer temp dir must NOT be deleted while PID is alive");
		assert.equal(aliveCleanup.skippedActive.includes(path.resolve(liveDir)), true);
		assert.equal(fs.existsSync(expiredDir), false, "Expired untracked temp dir must be cleaned");
		assert.equal(fs.existsSync(freshDir), true, "Fresh untracked temp dir must be skipped by TTL");
		assert.equal(aliveCleanup.skippedFresh.includes(path.resolve(freshDir)), true);

		// Once viewer exits, includeActiveClosed reaps the folder
		fakeChild.emit("exit", 0, null);
		const closedCleanup = await ctViewerBridge.cleanupStaleCtTempDirs({
			tempRootDir: ctTempRoot,
			maxAgeMs: 24 * 60 * 60 * 1000,
			includeActiveClosed: true,
			isPidAliveFn: () => false,
		});
		assert.equal(fs.existsSync(liveDir), false, "Exited viewer temp dir must be cleaned on close");
		assert.equal(closedCleanup.removed.includes(path.resolve(liveDir)), true);
		assert.equal(fs.existsSync(freshDir), true, "Fresh untracked temp dir must remain untouched");

		// F) Symlink studyPath passed directly to launchExternalCtViewer must be rejected before spawn
		const realStudyDir = path.join(workDir, "real_study");
		fs.mkdirSync(realStudyDir, { recursive: true });
		fs.writeFileSync(path.join(realStudyDir, "slice.dcm"), makeSyntheticDicomBuffer("REAL"));
		const linkStudyPath = path.join(workDir, "linked_study.zip");
		if (tryCreateSymlink(cleanZipPath, linkStudyPath, "file")) {
			let symStudySpawned = false;
			const symStudyRes = await ctViewerBridge.launchExternalCtViewer(
				{
					viewerId: "generic",
					exePath: fakeExe,
					studyPath: linkStudyPath,
					tempRootDir: ctTempRoot,
					spawnFn: () => {
						symStudySpawned = true;
						return { pid: 12345, once() {}, unref() {} };
					},
				},
				fakeExeDeps,
			);
			assert.equal(symStudyRes.success, false);
			assert.equal(symStudyRes.code, "SYMLINK_STUDY_PATH_BLOCKED");
			assert.equal(symStudySpawned, false);
		}
	});

	it("3. twainWiaScannerBridge deletes temp files in finally, enforces 16MiB helper limit before read, and stabilizes HotFolder reads", async () => {
		const workDir = makeTempDir("dente-s10-twain-");
		const wiaTemp = path.join(workDir, "wia-tmp");
		const helperTemp = path.join(workDir, "helper-tmp");
		fs.mkdirSync(wiaTemp, { recursive: true });
		fs.mkdirSync(helperTemp, { recursive: true });

		// A) WIA success unlinks temp jpg
		const wiaOk = await twainBridge.acquireViaWindowsWia(
			"wia-1",
			{},
			{
				platform: "win32",
				tempDir: wiaTemp,
				execFileAsyncFn: async (_exe, _args, opts) => {
					fs.writeFileSync(opts.env.DENTE_WIA_OUT, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
					return { stdout: "ACQUIRED\r\n" };
				},
			},
		);
		assert.equal(wiaOk?.success, true);
		assert.ok(wiaOk?.dataBase64?.startsWith("data:image/jpeg;base64,"));
		assert.deepEqual(fs.readdirSync(wiaTemp), [], "WIA temp jpg must be unlinked after success");

		// B) WIA error after SaveFile still unlinks temp jpg
		const wiaErr = await twainBridge.acquireViaWindowsWia(
			"wia-1",
			{},
			{
				platform: "win32",
				tempDir: wiaTemp,
				execFileAsyncFn: async (_exe, _args, opts) => {
					fs.writeFileSync(opts.env.DENTE_WIA_OUT, Buffer.alloc(64, 0xaa));
					throw new Error("WIA_TIMEOUT_AFTER_SAVE");
				},
			},
		);
		assert.equal(wiaErr, null);
		assert.deepEqual(fs.readdirSync(wiaTemp), [], "WIA temp jpg must be unlinked after error");

		// B2) WIA unlink EBUSY from MsMpEng must NOT override successful acquisition
		const origUnlink = fs.promises.unlink;
		fs.promises.unlink = async () => {
			throw Object.assign(new Error("EBUSY: resource busy"), { code: "EBUSY" });
		};
		try {
			const wiaBusy = await twainBridge.acquireViaWindowsWia(
				"wia-1",
				{},
				{
					platform: "win32",
					tempDir: wiaTemp,
					execFileAsyncFn: async (_exe, _args, opts) => {
						fs.writeFileSync(opts.env.DENTE_WIA_OUT, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
						return { stdout: "ACQUIRED\r\n" };
					},
				},
			);
			assert.equal(wiaBusy?.success, true, "EBUSY during temp unlink must NOT fail the acquired scan");
		} finally {
			fs.promises.unlink = origUnlink;
			for (const leftover of fs.readdirSync(wiaTemp)) {
				fs.rmSync(path.join(wiaTemp, leftover), { force: true });
			}
		}

		// C) WIA > 16 MiB rejects cleanly AND unlinks temp jpg
		const wiaTooBig = await twainBridge.acquireViaWindowsWia(
			"wia-1",
			{},
			{
				platform: "win32",
				tempDir: wiaTemp,
				execFileAsyncFn: async (_exe, _args, opts) => {
					const fd = fs.openSync(opts.env.DENTE_WIA_OUT, "w");
					fs.ftruncateSync(fd, 16 * 1024 * 1024 + 1024);
					fs.closeSync(fd);
					return { stdout: "ACQUIRED" };
				},
			},
		);
		assert.equal(wiaTooBig?.success, false);
		assert.equal(wiaTooBig?.status, "file_too_large");
		assert.deepEqual(fs.readdirSync(wiaTemp), [], "Oversized WIA temp jpg must be unlinked");

		// D) TWAIN helper success unlinks temp png
		const fakeHelper = path.join(workDir, "dente-twain-helper.exe");
		fs.writeFileSync(fakeHelper, "MZ");
		const helperOk = await twainBridge.acquireViaOutOfProcessTwainHelper(
			"twain-1",
			{ twainHelperPath: fakeHelper },
			{
				tempDir: helperTemp,
				execFileAsyncFn: async (_exe, args) => {
					const outIdx = args.indexOf("--output");
					const outPath = args[outIdx + 1];
					fs.writeFileSync(outPath, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
					return { stdout: JSON.stringify({ success: true, filePath: outPath }) };
				},
			},
		);
		assert.equal(helperOk?.success, true);
		assert.ok(helperOk?.dataBase64?.startsWith("data:image/png;base64,"));
		assert.deepEqual(fs.readdirSync(helperTemp), [], "TWAIN helper temp png must be unlinked after success");

		// E) TWAIN helper > 16 MiB rejected BEFORE readFile AND temp png unlinked
		const helperBig = await twainBridge.acquireViaOutOfProcessTwainHelper(
			"twain-1",
			{ twainHelperPath: fakeHelper },
			{
				tempDir: helperTemp,
				execFileAsyncFn: async (_exe, args) => {
					const outIdx = args.indexOf("--output");
					const outPath = args[outIdx + 1];
					const fd = fs.openSync(outPath, "w");
					fs.ftruncateSync(fd, 16 * 1024 * 1024 + 2048);
					fs.closeSync(fd);
					return { stdout: JSON.stringify({ success: true, filePath: outPath }) };
				},
			},
		);
		assert.equal(helperBig?.success, false);
		assert.equal(helperBig?.status, "file_too_large");
		assert.deepEqual(fs.readdirSync(helperTemp), [], "Oversized TWAIN helper temp png must be unlinked");

		// F) TWAIN helper error unlinks temp png
		const helperFail = await twainBridge.acquireViaOutOfProcessTwainHelper(
			"twain-1",
			{ twainHelperPath: fakeHelper },
			{
				tempDir: helperTemp,
				execFileAsyncFn: async (_exe, args) => {
					const outIdx = args.indexOf("--output");
					const outPath = args[outIdx + 1];
					fs.writeFileSync(outPath, Buffer.from("partial"));
					return { stdout: "{invalid-json" };
				},
			},
		);
		assert.equal(helperFail, null);
		assert.deepEqual(fs.readdirSync(helperTemp), [], "TWAIN helper temp png must be unlinked on parse error");

		// G) HotFolder acquireTwainImage runs inspectAndStabilizeWatchFile (rejects growing file + returns sha256 on stable)
		const hotDir = path.join(workDir, "hotfolder");
		fs.mkdirSync(hotDir, { recursive: true });
		const growingFile = path.join(hotDir, "rvg_growing.png");
		fs.writeFileSync(growingFile, Buffer.from([137, 80, 78, 71]));
		let tick = 0;
		const growTimer = setInterval(() => {
			tick += 1;
			fs.appendFileSync(growingFile, Buffer.alloc(64, tick));
		}, 15);
		try {
			const unstableRes = await twainBridge.acquireTwainImage("twain-vatech", {
				hotFolders: [hotDir],
				stabilityIntervalMs: 35,
				requiredStablePasses: 2,
				maxAttempts: 3,
			});
			assert.equal(unstableRes.success, false);
			assert.equal(unstableRes.status, "file_unstable");
			assert.equal(unstableRes.code, "FILE_UNSTABLE_TIMEOUT");
		} finally {
			clearInterval(growTimer);
		}

		// Stable file returns sha256 matching file contents
		const stableBuf = await readTempFixtureBytes(growingFile);
		const expectedSha = crypto.createHash("sha256").update(stableBuf).digest("hex");
		const stableRes = await twainBridge.acquireTwainImage("twain-vatech", {
			hotFolders: [hotDir],
			stabilityIntervalMs: 20,
			requiredStablePasses: 2,
		});
		assert.equal(stableRes.success, true);
		assert.equal(stableRes.sha256, expectedSha);

		// Symlink inside HotFolder is rejected
		const outside = makeTempDir("dente-s10-out-");
		const outsideImg = path.join(outside, "secret.png");
		fs.writeFileSync(outsideImg, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
		const symPath = path.join(hotDir, "zzz_sym.png");
		if (tryCreateSymlink(outsideImg, symPath, "file")) {
			const symRes = await twainBridge.acquireTwainImage("twain-vatech", {
				hotFolders: [hotDir],
				stabilityIntervalMs: 20,
				requiredStablePasses: 2,
			});
			assert.equal(symRes.success, false);
			assert.equal(symRes.code, "SYMLINK_REJECTED");
		}
	});

	it("4. aiSecretsAndConnectivityBridge.triggerLoopbackManifestSync defaults to SSOT port 4100 (not 3001)", async () => {
		const seenUrls = [];
		const res = await aiSecretsBridge.triggerLoopbackManifestSync({
			fetchFn: async (url) => {
				seenUrls.push(String(url));
				return new Response(JSON.stringify({ synced: true }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			},
		});
		assert.equal(res.synced, true);
		assert.deepEqual(seenUrls, ["http://127.0.0.1:4100/api/ai/models/network-online"]);
	});
});
