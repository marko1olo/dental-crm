import assert from "node:assert/strict";
import fs from "node:fs";
import Module, { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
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
