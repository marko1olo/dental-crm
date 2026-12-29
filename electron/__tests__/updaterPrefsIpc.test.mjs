import assert from "node:assert/strict";
import fs from "node:fs";
import Module, { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import desktopMain from "../main.cjs";
import { registerIpcHandlers } from "../src/ipcHandlers.cjs";
import {
	IPC_UNTRUSTED_SENDER_CODE,
	IPC_VALIDATION_ERROR_CODE,
	assertTrustedIpcSender,
	collectHttpOrigins,
	createValidatedHandle,
} from "../src/ipcValidation.cjs";
import { ipcSchemas } from "../src/ipcSchemas.cjs";
import updater from "../src/windowLifecycleAndUpdater.cjs";

const require = createRequire(import.meta.url);

const APP_ORIGIN = "http://127.0.0.1:4199";
const APP_URL = `${APP_ORIGIN}/settings#system`;

function makeTmpDir(prefix) {
	return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeTrustedWindow(url = APP_URL) {
	const mainFrame = { url };
	const webContents = { mainFrame };
	return {
		isDestroyed: () => false,
		webContents,
		validEvent: { sender: webContents, senderFrame: mainFrame },
	};
}

function setupHarness(tmpDir, { mainWindow, allowedOrigins, getUserDataDir } = {}) {
	const registered = new Map();
	const win = mainWindow === undefined ? makeTrustedWindow() : mainWindow;
	const origins = allowedOrigins === undefined ? new Set([APP_ORIGIN]) : allowedOrigins;
	const mockIpcMain = {
		handle(channel, fn) {
			registered.set(channel, fn);
		},
	};
	registerIpcHandlers({
		ipcMain: mockIpcMain,
		dialog: { async showOpenDialog() { return { canceled: true, filePaths: [] }; } },
		getMainWindow: () => win,
		getAllowedOrigins: () => origins,
		toggleFullScreen: () => ({ isFullScreen: false, isKiosk: false }),
		toggleKioskMode: () => ({ isFullScreen: false, isKiosk: false }),
		getWindowState: () => ({ isFullScreen: false, isKiosk: false }),
		checkForDesktopUpdates: async () => ({ updateAvailable: false, currentVersion: "1.0.0" }),
		installDesktopUpdate: async () => ({ success: false }),
		getUserDataDir: getUserDataDir ?? (() => tmpDir),
	});
	return { registered, win };
}

function loadPreloadWithEvent(registered, event) {
	let exposedKey = null;
	let exposedApi = null;
	const mockElectron = {
		contextBridge: {
			exposeInMainWorld(key, api) {
				exposedKey = key;
				exposedApi = api;
			},
		},
		ipcRenderer: {
			async invoke(channel, ...args) {
				const handler = registered.get(channel);
				assert.equal(typeof handler, "function", `Preload invoked unregistered IPC channel: ${channel}`);
				return await handler(event, ...args);
			},
			on() {},
			removeListener() {},
		},
	};

	const preloadPath = require.resolve("../preload.cjs");
	const originalLoad = Module._load;
	delete require.cache[preloadPath];
	Module._load = function patchedLoad(request, parent, isMain) {
		if (request === "electron") {
			return mockElectron;
		}
		return originalLoad.call(this, request, parent, isMain);
	};
	try {
		require(preloadPath);
	} finally {
		Module._load = originalLoad;
		delete require.cache[preloadPath];
	}

	assert.equal(exposedKey, "denteDesktopNative");
	assert.ok(exposedApi && typeof exposedApi === "object");
	return exposedApi;
}

test("updater prefs IPC round-trips get/set/reset via preload.cjs and persists atomically on disk", async () => {
	const tmpDir = makeTmpDir("dente-upd-prefs-rt-");
	try {
		const { registered, win } = setupHarness(tmpDir);
		const api = loadPreloadWithEvent(registered, win.validEvent);

		assert.deepEqual(await api.getUpdatePrefs(), { skipVersion: null, installOnQuit: false });

		const afterSkip = await api.setSkipVersion("2.4.0");
		assert.deepEqual(afterSkip, { skipVersion: "2.4.0", installOnQuit: false });
		assert.deepEqual(await api.getUpdatePrefs(), { skipVersion: "2.4.0", installOnQuit: false });

		const afterQuitOn = await api.setInstallOnQuit(true);
		assert.deepEqual(afterQuitOn, { skipVersion: "2.4.0", installOnQuit: true });

		// Valid prerelease/build semver and exact 32-char boundary
		const boundary32 = `1.2.3-${"a".repeat(26)}`;
		assert.equal(boundary32.length, 32);
		assert.deepEqual(await api.setSkipVersion("1.2.3-beta.1+build.7"), {
			skipVersion: "1.2.3-beta.1+build.7",
			installOnQuit: true,
		});
		assert.deepEqual(await api.setSkipVersion(boundary32), {
			skipVersion: boundary32,
			installOnQuit: true,
		});
		assert.deepEqual(await api.setSkipVersion("0.0.0"), {
			skipVersion: "0.0.0",
			installOnQuit: true,
		});
		assert.deepEqual(await api.setSkipVersion("1.2.3-0a"), {
			skipVersion: "1.2.3-0a",
			installOnQuit: true,
		});

		// Reset skipVersion via explicit null preserves installOnQuit
		assert.deepEqual(await api.setSkipVersion(null), {
			skipVersion: null,
			installOnQuit: true,
		});
		assert.deepEqual(await api.setInstallOnQuit(false), {
			skipVersion: null,
			installOnQuit: false,
		});

		// Verify atomic disk persistence (no stray .tmp-* files) and checkForDesktopUpdates integration
		const files = fs.readdirSync(tmpDir);
		assert.deepEqual(files, [updater.UPDATE_PREFS_FILE_NAME]);

		await api.setSkipVersion("2.5.0");
		const fakeApp = { getVersion: () => "2.4.0", getPath: () => tmpDir };
		const fakeUpdater = {
			autoDownload: false,
			checkForUpdates: async () => ({ updateInfo: { version: "2.5.0", releaseNotes: "r" } }),
		};
		const skippedCheck = await updater.checkForDesktopUpdates(fakeApp, {
			userDataDir: tmpDir,
			autoUpdater: fakeUpdater,
		});
		assert.equal(skippedCheck.updateAvailable, false);
		assert.equal(skippedCheck.skippedVersion, "2.5.0");

		await api.setSkipVersion(null);
		const resumedCheck = await updater.checkForDesktopUpdates(fakeApp, {
			userDataDir: tmpDir,
			autoUpdater: fakeUpdater,
		});
		assert.equal(resumedCheck.updateAvailable, true);
		assert.equal(resumedCheck.skipVersion, null);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("setSkipVersion and setInstallOnQuit reject all invalid/injection inputs at both IPC and helper layers", async () => {
	const tmpDir = makeTmpDir("dente-upd-prefs-neg-");
	try {
		const { registered, win } = setupHarness(tmpDir);
		const getPrefs = registered.get("dente:get-update-prefs");
		const setSkip = registered.get("dente:set-skip-update-version");
		const setQuit = registered.get("dente:set-install-update-on-quit");

		// Seed clean state and verify rejected calls never mutate it
		await setSkip(win.validEvent, "2.1.0");
		await setQuit(win.validEvent, false);

		const invalidVersions = [
			"false",
			"",
			"   ",
			"../../evil",
			"..\\evil",
			"1.2.3\nX",
			"1.2.3\r\n",
			"1.2.3\0",
			" 1.2.3",
			"1.2.3 ",
			"1.2.3-beta..1",
			"01.2.3",
			"1.2",
			"v1.2.3",
			"1.2.3-01",
			`1.2.3-${"a".repeat(27)}`, // 33 chars > 32
			"__proto__",
			"constructor",
			"prototype",
			1,
			true,
			false,
			{},
			[],
			undefined,
		];
		for (const badVersion of invalidVersions) {
			await assert.rejects(
				() => setSkip(win.validEvent, badVersion),
				(err) => err?.code === IPC_VALIDATION_ERROR_CODE && err?.channel === "dente:set-skip-update-version",
				`IPC must reject skipVersion=${JSON.stringify(badVersion)}`,
			);
			assert.throws(
				() => updater.setSkipUpdateVersion(tmpDir, badVersion),
				(err) => err?.code === "INVALID_UPDATE_VERSION",
				`Helper must reject skipVersion=${JSON.stringify(badVersion)}`,
			);
		}

		const invalidBools = ["false", "true", 1, 0, null, undefined, {}, []];
		for (const badBool of invalidBools) {
			await assert.rejects(
				() => setQuit(win.validEvent, badBool),
				(err) => err?.code === IPC_VALIDATION_ERROR_CODE && err?.channel === "dente:set-install-update-on-quit",
				`IPC must reject installOnQuit=${JSON.stringify(badBool)}`,
			);
			assert.throws(
				() => updater.setInstallUpdateOnQuit(tmpDir, badBool),
				(err) => err?.code === "INVALID_INSTALL_ON_QUIT",
				`Helper must reject installOnQuit=${JSON.stringify(badBool)}`,
			);
		}

		// get-update-prefs rejects unexpected payload
		await assert.rejects(
			() => getPrefs(win.validEvent, { extra: 1 }),
			(err) => err?.code === IPC_VALIDATION_ERROR_CODE,
		);

		assert.deepEqual(updater.readUpdatePrefs(tmpDir), {
			skipVersion: "2.1.0",
			installOnQuit: false,
		});
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("readUpdatePrefs safely sanitizes corrupted or tampered update-prefs.json without polluting prototypes", () => {
	const tmpDir = makeTmpDir("dente-upd-prefs-corrupt-");
	const prefsPath = path.join(tmpDir, updater.UPDATE_PREFS_FILE_NAME);
	try {
		const tamperedFiles = [
			"{not-json",
			"[]",
			JSON.stringify({ skipVersion: "../../evil", installOnQuit: "true" }),
			JSON.stringify({ skipVersion: "1.2.3\nX", installOnQuit: 1 }),
			JSON.stringify({ skipVersion: `1.2.3-${"x".repeat(40)}`, installOnQuit: {} }),
			'{"__proto__":{"polluted":true},"skipVersion":"__proto__","installOnQuit":"false"}',
		];
		for (const rawContent of tamperedFiles) {
			fs.writeFileSync(prefsPath, rawContent, "utf8");
			const prefs = updater.readUpdatePrefs(tmpDir);
			assert.deepEqual(prefs, { skipVersion: null, installOnQuit: false });
			assert.equal(({}).polluted, undefined);
		}
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("updater prefs IPC enforces trusted sender, top-level frame, exact origin allowlist, and fails closed", async () => {
	const tmpDir = makeTmpDir("dente-upd-prefs-sender-");
	try {
		const { registered, win } = setupHarness(tmpDir);
		const channels = [
			["dente:get-update-prefs", undefined],
			["dente:set-skip-update-version", "2.9.0"],
			["dente:set-install-update-on-quit", true],
		];

		const untrustedEvents = [
			["null event", null],
			["empty event", {}],
			["foreign sender", { sender: { mainFrame: win.webContents.mainFrame }, senderFrame: win.webContents.mainFrame }],
			["missing senderFrame", { sender: win.webContents, senderFrame: null }],
			["subframe rejected", { sender: win.webContents, senderFrame: { url: APP_URL } }],
		];

		for (const [ch, payload] of channels) {
			const handler = registered.get(ch);
			for (const [label, badEvent] of untrustedEvents) {
				await assert.rejects(
					() => handler(badEvent, payload),
					(err) => err?.code === IPC_UNTRUSTED_SENDER_CODE && err?.channel === ch,
					`${ch} must reject ${label}`,
				);
			}
		}

		// Disallowed URLs / origins on senderFrame (same frame identity, hostile URL)
		const badUrls = [
			"",
			"not-a-url",
			"file:///C:/Windows/evil.html",
			"data:text/html,<script>alert(1)</script>",
			"javascript:alert(1)",
			"http://user:pass@127.0.0.1:4199/",
			"https://evil.example/settings",
			"http://127.0.0.1:9999/settings",
		];
		for (const badUrl of badUrls) {
			const hostileWin = makeTrustedWindow(badUrl);
			const hostileHarness = setupHarness(tmpDir, { mainWindow: hostileWin });
			for (const [ch, payload] of channels) {
				const handler = hostileHarness.registered.get(ch);
				await assert.rejects(
					() => handler(hostileWin.validEvent, payload),
					(err) => err?.code === IPC_UNTRUSTED_SENDER_CODE && err?.channel === ch,
					`${ch} must reject frame URL ${JSON.stringify(badUrl)}`,
				);
			}
		}

		// Missing / destroyed mainWindow and empty/wildcard allowedOrigins fail closed
		const closedWin = { ...makeTrustedWindow(), isDestroyed: () => true };
		for (const opts of [
			{ mainWindow: null },
			{ mainWindow: closedWin },
			{ allowedOrigins: new Set() },
			{ allowedOrigins: new Set(["*"]) },
		]) {
			const harness = setupHarness(tmpDir, opts);
			const targetWin = opts.mainWindow ?? makeTrustedWindow();
			for (const [ch, payload] of channels) {
				const handler = harness.registered.get(ch);
				await assert.rejects(
					() => handler(targetWin.validEvent, payload),
					(err) => err?.code === IPC_UNTRUSTED_SENDER_CODE,
				);
			}
		}

		// requireTrustedSender without senderGuard fails closed
		const { validatedHandle } = createValidatedHandle({
			ipcMain: { handle: () => {} },
		});
		const unguarded = validatedHandle(
			"test:no-guard",
			ipcSchemas["dente:get-update-prefs"],
			async () => ({ ok: true }),
			{ requireTrustedSender: true },
		);
		await assert.rejects(
			() => unguarded(win.validEvent, undefined),
			(err) => err?.code === IPC_UNTRUSTED_SENDER_CODE && err?.reason === "sender_guard_unavailable",
		);

		// Wildcard & credentialed origins stripped by collectHttpOrigins
		assert.deepEqual(
			[...collectHttpOrigins(["*", "http://u:p@127.0.0.1:4199", "file:///a", `${APP_ORIGIN}/path`])],
			[APP_ORIGIN],
		);
		// Direct helper allows exact match
		assert.doesNotThrow(() =>
			assertTrustedIpcSender(win.validEvent, {
				getMainWindow: () => win,
				getAllowedOrigins: () => [APP_ORIGIN],
				channel: "dente:get-update-prefs",
			}),
		);

		// Verify none of the rejected calls persisted anything
		assert.deepEqual(updater.readUpdatePrefs(tmpDir), {
			skipVersion: null,
			installOnQuit: false,
		});
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("updater prefs IPC fails closed when userDataDir is unavailable", async () => {
	const tmpDir = makeTmpDir("dente-upd-prefs-nodir-");
	try {
		const { registered, win } = setupHarness(tmpDir, { getUserDataDir: () => null });
		for (const [ch, payload] of [
			["dente:get-update-prefs", undefined],
			["dente:set-skip-update-version", "1.0.0"],
			["dente:set-install-update-on-quit", true],
		]) {
			const handler = registered.get(ch);
			await assert.rejects(
				() => handler(win.validEvent, payload),
				(err) => err?.code === "USER_DATA_DIR_UNAVAILABLE" && err?.channel === ch,
			);
		}
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("checkForDesktopUpdates disables autoInstallOnAppQuit and installDesktopUpdate reports quitAndInstallTriggered", async () => {
	const tmpDir = makeTmpDir("dente-upd-autoquit-");
	try {
		const fakeApp = { getVersion: () => "2.4.0", getPath: () => tmpDir };
		const fakeUpdater = {
			autoDownload: false,
			autoInstallOnAppQuit: true,
			checkForUpdates: async () => ({ updateInfo: { version: "2.5.0", releaseNotes: "ok" } }),
		};
		const info = await updater.checkForDesktopUpdates(fakeApp, {
			userDataDir: tmpDir,
			autoUpdater: fakeUpdater,
		});
		assert.equal(info.updateAvailable, true);
		assert.equal(fakeUpdater.autoDownload, true);
		assert.equal(fakeUpdater.autoInstallOnAppQuit, false);

		const withQuit = await updater.installDesktopUpdate({
			userDataDir: tmpDir,
			currentVersion: "2.4.0",
			targetVersion: "2.5.0",
			runPreUpdateBackup: async () => ({ success: true, mode: "online", filePath: path.join(tmpDir, "b.dt2") }),
			stopManagedServices: async () => {},
			autoUpdater: { quitAndInstall: () => {} },
		});
		assert.equal(withQuit.success, true);
		assert.equal(withQuit.quitAndInstallTriggered, true);

		const withoutUpdater = await updater.installDesktopUpdate({
			userDataDir: tmpDir,
			currentVersion: "2.4.0",
			targetVersion: "2.5.0",
			runPreUpdateBackup: async () => ({ success: true, mode: "online", filePath: path.join(tmpDir, "b.dt2") }),
			stopManagedServices: async () => {},
			autoUpdater: null,
		});
		assert.equal(withoutUpdater.success, true);
		assert.equal(withoutUpdater.quitAndInstallTriggered, false);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("electron/main.cjs installDesktopUpdate forwards persisted installOnQuit and createBeforeQuitUpdateHandler handles all quit branches", async () => {
	const tmpDir = makeTmpDir("dente-main-quit-upd-");
	const origUserDataEnv = process.env.DENTE_USER_DATA_DIR;
	const origInstall = updater.installDesktopUpdate;
	const origCheck = updater.checkForDesktopUpdates;
	process.env.DENTE_USER_DATA_DIR = tmpDir;

	try {
		updater.setInstallUpdateOnQuit(tmpDir, true);
		const capturedInstallArgs = [];
		updater.installDesktopUpdate = async (opts) => {
			capturedInstallArgs.push(opts);
			return {
				success: true,
				installOnQuit: opts.installOnQuit,
				quitAndInstallTriggered: opts.installOnQuit !== true,
			};
		};
		updater.checkForDesktopUpdates = async () => ({
			updateAvailable: true,
			currentVersion: "2.4.0",
			latestVersion: "2.6.0",
		});

		const mainPath = require.resolve("../main.cjs");
		delete require.cache[mainPath];
		const mainMod = require(mainPath);

		const checkRes = await mainMod.checkForDesktopUpdates();
		assert.equal(checkRes.updateAvailable, true);

		const ipcInstallRes = await mainMod.installDesktopUpdate();
		assert.equal(ipcInstallRes.success, true);
		assert.equal(capturedInstallArgs.length, 1);
		assert.equal(capturedInstallArgs[0].installOnQuit, true);
		assert.equal(capturedInstallArgs[0].targetVersion, "2.6.0");

		// Explicit false override bypasses persisted installOnQuit
		await mainMod.installDesktopUpdate({ installOnQuit: false, targetVersion: "2.6.0" });
		assert.equal(capturedInstallArgs[1].installOnQuit, false);

		// 1. installOnQuit=false -> normal quit, zero preventDefault, zero install calls
		{
			let prevented = 0;
			let finalized = 0;
			let installed = 0;
			const handler = mainMod.createBeforeQuitUpdateHandler({
				appRef: { quit: () => {} },
				getUserDataDirFn: () => tmpDir,
				readUpdatePrefsFn: () => ({ skipVersion: null, installOnQuit: false }),
				getPendingUpdateVersionFn: () => "2.6.0",
				isDeferredUpdateReadyFn: () => true,
				installNowFn: async () => { installed += 1; return { success: true }; },
				onFinalizeQuitFn: () => { finalized += 1; },
			});
			const res = handler({ preventDefault: () => { prevented += 1; } });
			assert.equal(res.action, "normal_quit");
			assert.equal(prevented, 0);
			assert.equal(finalized, 1);
			assert.equal(installed, 0);
		}

		// 2. installOnQuit=true, NO pending/deferred update -> normal quit, zero delay
		{
			let prevented = 0;
			let finalized = 0;
			let installed = 0;
			const handler = mainMod.createBeforeQuitUpdateHandler({
				appRef: { quit: () => {} },
				getUserDataDirFn: () => tmpDir,
				readUpdatePrefsFn: () => ({ skipVersion: null, installOnQuit: true }),
				getPendingUpdateVersionFn: () => null,
				isDeferredUpdateReadyFn: () => false,
				installNowFn: async () => { installed += 1; return { success: true }; },
				onFinalizeQuitFn: () => { finalized += 1; },
			});
			const res = handler({ preventDefault: () => { prevented += 1; } });
			assert.equal(res.action, "normal_quit");
			assert.equal(prevented, 0);
			assert.equal(finalized, 1);
			assert.equal(installed, 0);
		}

		// 3. installOnQuit=true, pending matches skipVersion -> normal quit
		{
			let prevented = 0;
			let installed = 0;
			const handler = mainMod.createBeforeQuitUpdateHandler({
				appRef: { quit: () => {} },
				getUserDataDirFn: () => tmpDir,
				readUpdatePrefsFn: () => ({ skipVersion: "2.6.0", installOnQuit: true }),
				getPendingUpdateVersionFn: () => "2.6.0",
				isDeferredUpdateReadyFn: () => true,
				installNowFn: async () => { installed += 1; return { success: true }; },
			});
			const res = handler({ preventDefault: () => { prevented += 1; } });
			assert.equal(res.action, "normal_quit_skipped_version");
			assert.equal(prevented, 0);
			assert.equal(installed, 0);
		}

		// 4. installOnQuit=true + pending update + quitAndInstallTriggered=true -> no redundant app.quit(), idempotent re-entry
		{
			let prevented = 0;
			let finalized = 0;
			let appQuitCalls = 0;
			const versions = [];
			const handler = mainMod.createBeforeQuitUpdateHandler({
				appRef: { quit: () => { appQuitCalls += 1; } },
				getUserDataDirFn: () => tmpDir,
				readUpdatePrefsFn: () => ({ skipVersion: null, installOnQuit: true }),
				getPendingUpdateVersionFn: () => "2.6.0",
				isDeferredUpdateReadyFn: () => false,
				installNowFn: async (targetVersion) => {
					versions.push(targetVersion);
					return { success: true, quitAndInstallTriggered: true };
				},
				onFinalizeQuitFn: () => { finalized += 1; },
				recordJournalFn: () => {},
			});
			const res1 = handler({ preventDefault: () => { prevented += 1; } });
			assert.equal(res1.action, "deferred_install_started");
			assert.equal(prevented, 1);
			// Re-entrant before-quit emitted by quitAndInstall does not loop or preventDefault again
			const res2 = handler({ preventDefault: () => { prevented += 1; } });
			assert.equal(res2.action, "finalize_after_attempt");
			assert.equal(prevented, 1);
			await res1.promise;
			assert.deepEqual(versions, ["2.6.0"]);
			assert.equal(finalized, 1);
			assert.equal(appQuitCalls, 0);
		}

		// 5. installNowFn returns failure -> logs journal, finalizes, calls app.quit() cleanly (never hangs)
		{
			let appQuitCalls = 0;
			let finalized = 0;
			const journalKinds = [];
			const handler = mainMod.createBeforeQuitUpdateHandler({
				appRef: { quit: () => { appQuitCalls += 1; } },
				getUserDataDirFn: () => tmpDir,
				readUpdatePrefsFn: () => ({ skipVersion: null, installOnQuit: true }),
				getPendingUpdateVersionFn: () => "2.6.0",
				isDeferredUpdateReadyFn: () => true,
				installNowFn: async () => ({ success: false, stage: "pre_update_backup", error: "disk full" }),
				onFinalizeQuitFn: () => { finalized += 1; },
				recordJournalFn: (kind, msg) => { journalKinds.push(`${kind}:${msg}`); },
			});
			const res = handler({ preventDefault: () => {} });
			await res.promise;
			assert.equal(finalized, 1);
			assert.equal(appQuitCalls, 1);
			assert.equal(journalKinds.length, 2);
		}

		// 5b. Win32 ERROR_CANCELLED (1223) inside before-quit logs UAC_CANCELLED, finalizes, and exits cleanly without hanging
		{
			let appQuitCalls = 0;
			let finalized = 0;
			const journalMeta = [];
			const handler = mainMod.createBeforeQuitUpdateHandler({
				appRef: { quit: () => { appQuitCalls += 1; } },
				getUserDataDirFn: () => tmpDir,
				readUpdatePrefsFn: () => ({ skipVersion: null, installOnQuit: true }),
				getPendingUpdateVersionFn: () => "2.6.0",
				isDeferredUpdateReadyFn: () => true,
				installNowFn: async () => ({
					success: false,
					stage: "install_prepare",
					errorCode: "UAC_CANCELLED",
					error: "Windows не получил разрешение на установку обновления.",
				}),
				onFinalizeQuitFn: () => { finalized += 1; },
				recordJournalFn: (_kind, _msg, meta) => { journalMeta.push(meta); },
			});
			const res = handler({ preventDefault: () => {} });
			await res.promise;
			assert.equal(finalized, 1);
			assert.equal(appQuitCalls, 1);
			assert.equal(journalMeta[1]?.errorCode, "UAC_CANCELLED");
		}

		// 6. installNowFn throws -> caught, finalizes, calls app.quit() cleanly
		{
			let appQuitCalls = 0;
			let finalized = 0;
			const handler = mainMod.createBeforeQuitUpdateHandler({
				appRef: { quit: () => { appQuitCalls += 1; } },
				getUserDataDirFn: () => tmpDir,
				readUpdatePrefsFn: () => ({ skipVersion: null, installOnQuit: true }),
				getPendingUpdateVersionFn: () => null,
				isDeferredUpdateReadyFn: () => true,
				installNowFn: async () => { throw new Error("boom"); },
				onFinalizeQuitFn: () => { finalized += 1; },
				recordJournalFn: () => {},
			});
			const res = handler({ preventDefault: () => {} });
			await res.promise;
			assert.equal(finalized, 1);
			assert.equal(appQuitCalls, 1);
		}

		// 7. readUpdatePrefs throws -> fails open to normal quit without hanging
		{
			let prevented = 0;
			let finalized = 0;
			const handler = mainMod.createBeforeQuitUpdateHandler({
				appRef: { quit: () => {} },
				getUserDataDirFn: () => tmpDir,
				readUpdatePrefsFn: () => { throw new Error("corrupt"); },
				getPendingUpdateVersionFn: () => "2.6.0",
				isDeferredUpdateReadyFn: () => true,
				onFinalizeQuitFn: () => { finalized += 1; },
			});
			const res = handler({ preventDefault: () => { prevented += 1; } });
			assert.equal(res.action, "normal_quit_prefs_error");
			assert.equal(prevented, 0);
			assert.equal(finalized, 1);
		}
	} finally {
		updater.installDesktopUpdate = origInstall;
		updater.checkForDesktopUpdates = origCheck;
		if (origUserDataEnv === undefined) {
			delete process.env.DENTE_USER_DATA_DIR;
		} else {
			process.env.DENTE_USER_DATA_DIR = origUserDataEnv;
		}
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("electron/main.cjs startup splash binds window.denteDesktopNative and origin checks reject URL credentials", async () => {
	const origWebUrl = process.env.DENTE_WEB_URL;
	try {
		const splashUrl = desktopMain.buildStartupSplashDataUrl({ progress: 25, message: "Запуск" });
		assert.ok(splashUrl.startsWith("data:text/html;charset=utf-8,"));
		const splashHtml = decodeURIComponent(splashUrl.slice("data:text/html;charset=utf-8,".length));
		const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(splashHtml);
		assert.ok(scriptMatch?.[1], "Splash HTML must embed startup progress script");

		const runSplashScript = async (windowObj) => {
			const msgEl = { textContent: "Запуск" };
			const slowEl = { textContent: "", style: { display: "none" } };
			const barEl = { style: { width: "25%" } };
			const elements = { msg: msgEl, slow: slowEl, bar: barEl };
			const context = {
				window: windowObj,
				document: { getElementById: (id) => elements[id] || null },
			};
			vm.runInNewContext(scriptMatch[1], context);
			await Promise.resolve();
			await Promise.resolve();
			return { msgEl, slowEl, barEl };
		};

		// Live namespace `window.denteDesktopNative` receives initial + pushed progress updates
		let progressListener = null;
		const domNative = await runSplashScript({
			denteDesktopNative: {
				onStartupProgress: (cb) => {
					progressListener = cb;
				},
				getStartupProgress: async () => ({
					progress: 60,
					message: "Подключение к базе",
					slowFirstLaunchNotice: "Проверка файлов",
				}),
			},
		});
		assert.equal(domNative.msgEl.textContent, "Подключение к базе");
		assert.equal(domNative.barEl.style.width, "60%");
		assert.equal(domNative.slowEl.style.display, "block");
		assert.equal(domNative.slowEl.textContent, "Проверка файлов");
		assert.equal(typeof progressListener, "function");
		progressListener({ progress: 100, message: "Готово", slowFirstLaunchNotice: null });
		assert.equal(domNative.msgEl.textContent, "Готово");
		assert.equal(domNative.barEl.style.width, "100%");
		assert.equal(domNative.slowEl.style.display, "none");

		// Legacy wrong namespace `window.denteDesktop` is ignored (proves fix matches preload.cjs)
		const domLegacy = await runSplashScript({
			denteDesktop: {
				onStartupProgress: () => {
					throw new Error("should not subscribe to legacy namespace");
				},
				getStartupProgress: async () => ({ progress: 99, message: "Не должно примениться" }),
			},
		});
		assert.equal(domLegacy.msgEl.textContent, "Запуск");
		assert.equal(domLegacy.barEl.style.width, "25%");

		process.env.DENTE_WEB_URL = "https://user:pass@127.0.0.1:4100";
		const origins = desktopMain.getAllowedAppOrigins([
			"http://admin:secret@127.0.0.1:4200",
			"https://clinic.example/app",
			"*",
		]);
		assert.equal(origins.has("https://127.0.0.1:4100"), false);
		assert.equal(origins.has("http://127.0.0.1:4200"), false);
		assert.equal(origins.has("https://clinic.example"), true);

		assert.equal(desktopMain.isAppOriginUrl("https://clinic.example/app", origins), true);
		assert.equal(desktopMain.isAppOriginUrl("https://user:pass@clinic.example/app", origins), false);
		const isolatedHeaders = desktopMain.applyAppOriginIsolationHeaders(
			"https://user:pass@clinic.example/app",
			{},
			origins,
		);
		assert.equal(isolatedHeaders["Cross-Origin-Opener-Policy"], undefined);
		assert.equal(isolatedHeaders["Cross-Origin-Embedder-Policy"], undefined);
	} finally {
		if (origWebUrl === undefined) {
			delete process.env.DENTE_WEB_URL;
		} else {
			process.env.DENTE_WEB_URL = origWebUrl;
		}
	}
});
