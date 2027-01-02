import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import Module, { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import dentalCatalog from "../src/dentalHardwareCatalog.cjs";
import secretVault from "../src/desktopSecretVault.cjs";
import { launchCliBridge } from "../src/imagingExchangeProtocols.cjs";
import { registerIpcHandlers } from "../src/ipcHandlers.cjs";
import { openCbctPopoutWindow } from "../src/ctViewerBridge.cjs";
import {
	attachConfiguredHardwareWatchers,
	getActiveWatchFolders,
	setupDicomFolderWatch,
	stopConfiguredHardwareWatchers,
	unwatchDicomFolder,
} from "../src/twainWiaScannerBridge.cjs";
import workstationBridge from "../src/workstationIdentityBridge.cjs";

const require = createRequire(import.meta.url);

test("Wave S5-A Electron Preload exposes 1:1 parity for all ipcHandlers.cjs channels via contextBridge", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-s5a-parity-"));
	const registeredHandlers = new Map();
	const invokedChannels = new Set();
	const subscribedEvents = new Set();
	let exposedKey = null;
	let exposedApi = null;

	const mainFrame = { url: "http://127.0.0.1:4199/" };
	const trustedWin = { isDestroyed: () => false, webContents: { mainFrame } };
	const validEvent = { sender: trustedWin.webContents, senderFrame: mainFrame };
	const mockElectron = {
		contextBridge: {
			exposeInMainWorld(key, api) {
				exposedKey = key;
				exposedApi = api;
			},
		},
		ipcRenderer: {
			async invoke(channel, ...args) {
				invokedChannels.add(channel);
				const handler = registeredHandlers.get(channel);
				assert.equal(typeof handler, "function", `Preload invoked unregistered IPC channel: ${channel}`);
				return await handler(validEvent, ...args);
			},
			on(channel, _listener) {
				subscribedEvents.add(channel);
			},
			removeListener() {},
		},
	};

	const mockIpcMain = {
		handle(channel, fn) {
			registeredHandlers.set(channel, fn);
		},
	};

	const mockDialog = {
		async showOpenDialog() {
			return { canceled: false, filePaths: [tmpDir] };
		},
	};

	registerIpcHandlers({
		ipcMain: mockIpcMain,
		dialog: mockDialog,
		getMainWindow: () => trustedWin,
		getAllowedOrigins: () => ["http://127.0.0.1:4199"],
		toggleFullScreen: () => ({ isFullScreen: false, isKiosk: false }),
		toggleKioskMode: () => ({ isFullScreen: false, isKiosk: false }),
		getWindowState: () => ({ isFullScreen: false, isKiosk: false }),
		checkForDesktopUpdates: async () => ({ updateAvailable: false, currentVersion: "0.1.0" }),
		installDesktopUpdate: async () => ({ success: false }),
		getUserDataDir: () => tmpDir,
	});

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

	try {
		assert.equal(exposedKey, "denteDesktopNative");
		assert.ok(exposedApi && typeof exposedApi === "object");

		// Invoke live contextBridge API methods and confirm 1:1 channel parity
		await exposedApi.getWindowState();
		await exposedApi.toggleFullScreen();
		await exposedApi.toggleKioskMode();
		await exposedApi.getLocalServerStatus();
		await exposedApi.getLoopbackUrl();
		await exposedApi.getStartupProgress();
		await exposedApi.getVaultStatus();
		await exposedApi.checkForUpdates();
		const pickedDir = await exposedApi.pickDirectoryDialog({ title: "Выбор папки снимков" });
		assert.equal(pickedDir.canceled, false);
		assert.equal(pickedDir.path, tmpDir);
		const initialIdentity = await exposedApi.getWorkstationIdentity();
		assert.ok(initialIdentity.deviceFingerprint.length >= 16);
		assert.equal(initialIdentity.workstationId, null);
		const savedConfig = await exposedApi.saveWorkstationLocalConfig({
			workstationId: "01950000-0000-7000-8000-000000000001",
			displayName: "Кабинет 1 — Терапия",
			nodeRole: "client_workstation",
			lowSpecOverride: "force_low_spec",
		});
		assert.equal(savedConfig.ok, true);
		const legacyCrms = await exposedApi.detectLocalLegacyCrms({ skipServices: true, skipPortScan: true, programRoots: [], imagingRoots: [] });
		assert.ok(Array.isArray(legacyCrms));
		const sheetRes = await exposedApi.exportRecoveryKeySheet();
		assert.equal(sheetRes.ok, false);
		assert.equal(sheetRes.printableHtmlReady, false);
		await exposedApi.detectDentalHardware();
		await exposedApi.getDentalHardwarePresets();
		await exposedApi.launchSlidaExport({ vendor: "sirona", targetDir: path.join(tmpDir, "slida"), patient: { patientId: "P-1" } });
		await exposedApi.launchVddsExport({ targetDir: path.join(tmpDir, "vdds"), patient: { patientId: "P-1" } });
		const missingCli = await exposedApi.launchCliBridge({ vendor: "vatech", exePath: path.join(tmpDir, "missing.exe") });
		assert.equal(missingCli.success, false);
		await exposedApi.parseSlidaResponse("Status=OK\nId=P-1");
		await exposedApi.parseVddsResponse("STATUS=OK\nID=P-1");
		await exposedApi.getPhotoProtocolSlots();
		await exposedApi.matchPhotoProtocolSlot("01_portrait_rest.jpg");
		await exposedApi.parseHotFolderMetadata({ fileName: "tooth_16.dcm" });
		await exposedApi.validateHotFolder(tmpDir);
		await exposedApi.getSealedAiProviderKeysStatus();
		await exposedApi.deleteSealedAiProviderKey("gemini");
		const sttInfo = await exposedApi.getSttStorageInfo();
		assert.equal(sttInfo.excludedFromBackup, true);
		assert.ok(sttInfo.storageRootPath.endsWith(path.join("app_data", "models", "stt")));
		await exposedApi.triggerAiManifestSync({ loopbackUrl: "http://127.0.0.1:1" });
		const tlsInfo = await exposedApi.ensureLanTlsMaterial({ clinicHex: "a1b2c3", httpsPort: 4443, lanIps: ["192.168.10.20"] });
		assert.equal(tlsInfo.httpsPort, 4443);
		assert.equal(tlsInfo.mdnsOrigin, "https://dente.local:4443");
		assert.equal(tlsInfo.lanOrigin, "https://server.a1b2c3.lan.dentecrm.ru:4443");
		const trustRes = await exposedApi.trustLanCaCertificate({
			caCertPem: tlsInfo.caCertPem,
			expectedFingerprintSha256: tlsInfo.caFingerprintSha256,
			serverOrigin: "https://192.168.10.20:4443",
		});
		assert.equal(trustRes.ok, true);
		assert.equal(trustRes.caFingerprintSha256, tlsInfo.caFingerprintSha256);
		const standbyStatus = await exposedApi.warmStandbyGetStatus();
		assert.equal(standbyStatus.fencingEpoch, 1);
		const standbySyncRes = await exposedApi.warmStandbySyncNow({});
		assert.equal(standbySyncRes.ok, false);
		const standbyPromoteRes = await exposedApi.warmStandbyPromoteToMainHost({});
		assert.equal(standbyPromoteRes.code, "NO_VALID_STANDBY_SNAPSHOT");
		const leaseStatus = await exposedApi.branchLeaseGetStatus();
		assert.equal(leaseStatus.status, "no_lease");
		const leaseRefreshRes = await exposedApi.branchLeaseRefresh({});
		assert.equal(leaseRefreshRes.ok, false);
		const leaseSettleRes = await exposedApi.branchLeaseSettle({});
		assert.equal(leaseSettleRes.ok, true);
		await exposedApi.getRuntimeGraphicsDiagnostics();
		const journalRes = await exposedApi.getDiagnosticJournal({ limit: 5 });
		assert.equal(journalRes.ok, true);
		const rollbackStatusRes = await exposedApi.getRollbackStatus();
		assert.equal(rollbackStatusRes.available, false);
		const rollbackAttemptRes = await exposedApi.rollbackToPreviousVersion({ confirmed: true });
		assert.equal(rollbackAttemptRes.ok, false);
		const disabledAutoWatch = await exposedApi.startAutoHardwareWatchers({
			optIn: false,
			folders: [tmpDir],
		});
		assert.equal(disabledAutoWatch.disabled, true);
		assert.equal(disabledAutoWatch.attached.length, 0);
		const rejectedTraversalWatch = await exposedApi.startAutoHardwareWatchers({
			optIn: true,
			folders: [`${tmpDir}${path.sep}..${path.sep}escape`, path.join(tmpDir, "missing-never-created")],
		});
		assert.equal(rejectedTraversalWatch.attached.length, 0);
		assert.equal(rejectedTraversalWatch.rejected.length, 1);
		assert.equal(rejectedTraversalWatch.skipped.length, 1);
		assert.equal(fs.existsSync(path.join(tmpDir, "missing-never-created")), false);
		const stoppedAutoWatch = await exposedApi.stopAutoHardwareWatchers({ folders: [] });
		assert.equal(stoppedAutoWatch.success, true);
		const drainedPendingWatch = await exposedApi.drainPendingWatchEvents({ maxItems: 10 });
		assert.deepEqual(drainedPendingWatch, { events: [], remaining: 0, droppedOverflow: 0 });
		await assert.rejects(
			() => exposedApi.saveSealedAiProviderKey({ providerId: "gemini", apiKey: "dummy-test-key" }),
			(err) => {
				assert.ok(err instanceof Error);
				assert.equal(err.code, "DENTE_IPC_HANDLER_FAILED");
				assert.equal(err.channel, "dente:save-sealed-ai-key");
				assert.match(err.message, /IPC handler failed for dente:save-sealed-ai-key/);
				assert.equal(String(err).includes("dummy-test-key"), false);
				return true;
			},
		);

		const requiredS5aChannels = [
			"dente:detect-dental-hardware",
			"dente:get-dental-hardware-presets",
			"dente:launch-slida-export",
			"dente:launch-vdds-export",
			"dente:launch-cli-bridge",
			"dente:parse-slida-response",
			"dente:parse-vdds-response",
			"dente:get-photo-protocol-slots",
			"dente:match-photo-protocol-slot",
			"dente:parse-hot-folder-metadata",
			"dente:pick-directory-dialog",
			"dente:get-workstation-identity",
			"dente:save-workstation-local-config",
			"dente:detect-local-legacy-crms",
			"dente:export-recovery-key-sheet",
			"dente:save-sealed-ai-key",
			"dente:delete-sealed-ai-key",
			"dente:get-sealed-ai-keys-status",
			"dente:get-stt-storage-info",
			"dente:trigger-ai-manifest-sync",
			"dente:ensure-lan-tls",
			"dente:trust-lan-ca",
			"dente:warm-standby-status",
			"dente:warm-standby-sync-now",
			"dente:warm-standby-promote",
			"dente:branch-lease-status",
			"dente:branch-lease-refresh",
			"dente:branch-lease-settle",
			"dente:get-runtime-graphics-diagnostics",
			"dente:get-diagnostic-journal",
			"dente:get-rollback-status",
			"dente:rollback-to-previous-version",
			"dente:start-auto-hardware-watchers",
			"dente:stop-auto-hardware-watchers",
			"dente:drain-pending-watch-events",
		];
		for (const ch of requiredS5aChannels) {
			assert.equal(registeredHandlers.has(ch), true, `Missing ipcMain handler: ${ch}`);
			assert.equal(invokedChannels.has(ch), true, `Channel was not invoked via preload API: ${ch}`);
		}

		const identity = await exposedApi.getWorkstationIdentity();
		assert.ok(identity.deviceFingerprint.length >= 16);
		assert.equal(identity.workstationId, "01950000-0000-7000-8000-000000000001");
		assert.equal(identity.lowSpecOverride, "force_low_spec");

		// Subscribe checks
		const unsubDicom = exposedApi.onDicomFileDetected(() => {});
		const unsubHw = exposedApi.onHardwareFileDetected(() => {});
		const unsubGfx = exposedApi.onGraphicsDiagnostics(() => {});
		assert.equal(subscribedEvents.has("dente:dicom-file-detected"), true);
		assert.equal(subscribedEvents.has("dente:hardware-file-detected"), true);
		assert.equal(subscribedEvents.has("dente:graphics-diagnostics"), true);
		unsubDicom();
		unsubHw();
		unsubGfx();

		// Security regression guard: renderer preload & IPC must NOT expose OS control bridge.
		assert.equal("osControl" in exposedApi, false, "preload.cjs must not expose osControl to renderers");
		assert.equal(exposedApi.osControl, undefined);
		for (const forbiddenChannel of [
			"dente:os-windows",
			"dente:os-clipboard",
			"dente:os-input",
			"dente:os-ui-tree",
			"dente:os-screen-capture",
			"dente:os-processes",
			"dente:os-system-status",
		]) {
			assert.equal(
				registeredHandlers.has(forbiddenChannel),
				false,
				`ipcHandlers.cjs must not register forbidden renderer channel: ${forbiddenChannel}`,
			);
			assert.equal(
				invokedChannels.has(forbiddenChannel),
				false,
				`preload.cjs must not invoke forbidden OS channel: ${forbiddenChannel}`,
			);
		}
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("Security: openCbctPopoutWindow omits preload script and blocks navigation/child windows", async () => {
	const createdWindows = [];
	const originalLoad = Module._load;
	Module._load = function patchedElectron(request, parent, isMain) {
		if (request === "electron") {
			return {
				BrowserWindow: class FakeBrowserWindow {
					constructor(options) {
						this.id = 4242;
						this.options = options;
						this.loadedUrl = null;
						this.listeners = new Map();
						this.windowOpenHandler = null;
						this.webContents = {
							on: (event, cb) => {
								this.listeners.set(event, cb);
							},
							setWindowOpenHandler: (handler) => {
								this.windowOpenHandler = handler;
							},
						};
						createdWindows.push(this);
					}
					loadURL(url) {
						this.loadedUrl = url;
					}
					on(event, cb) {
						this.listeners.set(`win:${event}`, cb);
					}
					isDestroyed() {
						return false;
					}
					show() {}
					focus() {}
				},
			};
		}
		return originalLoad.call(this, request, parent, isMain);
	};

	try {
		const res = await openCbctPopoutWindow({
			organizationId: "org-sec-test",
			studyId: "sec-popout-test-1",
			patientId: "pat-1",
			getLoopbackBaseUrl: () => "http://127.0.0.1:4199",
		});
		assert.equal(res.success, true);
		assert.equal(createdWindows.length, 1);
		const win = createdWindows[0];
		assert.equal(win.options.webPreferences.preload, undefined, "CBCT popout must not attach preload.cjs");
		assert.equal(win.options.webPreferences.contextIsolation, true);
		assert.equal(win.options.webPreferences.nodeIntegration, false);
		assert.equal(win.options.webPreferences.sandbox, true);
		assert.equal(win.options.webPreferences.webgl, true);
		assert.equal(win.loadedUrl, "http://127.0.0.1:4199/cbct-studio?studyId=sec-popout-test-1&patientId=pat-1");

		const willNavigate = win.listeners.get("will-navigate");
		assert.equal(typeof willNavigate, "function", "CBCT popout must block renderer-initiated navigation");
		let prevented = false;
		willNavigate({ preventDefault: () => { prevented = true; } });
		assert.equal(prevented, true);

		assert.equal(typeof win.windowOpenHandler, "function", "CBCT popout must deny window.open");
		assert.deepEqual(win.windowOpenHandler(), { action: "deny" });

		// Trigger closed listener to clear internal map
		win.listeners.get("win:closed")?.();
	} finally {
		Module._load = originalLoad;
	}
});

test("Wave S5-A removes SVG tooth stub from scanner bridge and enforces real binary execution in launchCliBridge", async () => {
	assert.equal("getAnatomicalDentalPreviewDataUri" in dentalCatalog, false);

	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-s5a-stubs-"));
	const watchDir = path.join(tmpDir, "watch");
	fs.mkdirSync(watchDir, { recursive: true });

	const sentPayloads = [];
	const mockWindow = {
		isDestroyed: () => false,
		webContents: {
			send(channel, payload) {
				sentPayloads.push({ channel, payload });
			},
		},
	};

	try {
		const watchRes = setupDicomFolderWatch(watchDir, "cb-s5a", () => mockWindow);
		assert.equal(watchRes.success, true);

		// Write >4MB DICOM file so direct inline buffer is skipped -> MUST NOT emit SVG stub
		const largeDcmPath = path.join(watchDir, "tooth_16_large.dcm");
		fs.writeFileSync(largeDcmPath, Buffer.alloc(4 * 1024 * 1024 + 1024, 0x41));

		// 08P 2-pass stability (400ms x 2 + fs.open lock check) settles within ~950ms
		const deadline = Date.now() + 2000;
		let dicomEvent = null;
		while (Date.now() < deadline) {
			dicomEvent = sentPayloads.find((e) => e.channel === "dente:dicom-file-detected");
			if (dicomEvent) break;
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
		assert.ok(dicomEvent, "Expected hot-folder watcher to detect large .dcm file");
		assert.equal(dicomEvent.payload.thumbnailDataUri, null);
		assert.equal(dicomEvent.payload.hasRawData, false);
		assert.equal(dicomEvent.payload.previewStatus, "requires_streaming_decode");

		// launchCliBridge fails honestly when exePath missing or not found
		const noPathRes = await launchCliBridge({ vendor: "vatech" });
		assert.equal(noPathRes.success, false);
		assert.equal(noPathRes.code, "EXECUTABLE_PATH_REQUIRED");

		const missingBinRes = await launchCliBridge(
			{
				vendor: "vatech",
				exePath: path.join(tmpDir, "VTE2Loader32.exe"),
				patient: { patientId: "P-99" },
			},
			{ allowedExecutableRoots: [tmpDir] },
		);
		assert.equal(missingBinRes.success, false);
		assert.equal(missingBinRes.code, "EXECUTABLE_NOT_FOUND");

		const untrustedBinRes = await launchCliBridge({
			vendor: "vatech",
			exePath: path.join(tmpDir, "nonexistent.exe"),
			patient: { patientId: "P-99" },
		});
		assert.equal(untrustedBinRes.success, false);
		assert.equal(untrustedBinRes.code, "UNTRUSTED_EXECUTABLE_PATH");

		// Real process spawn via DI-allowlisted node executable running a short no-op script
		const helperScript = path.join(tmpDir, "noop-viewer.cjs");
		fs.writeFileSync(helperScript, "process.exit(0);\n", "utf8");
		const blockedNodeRes = await launchCliBridge({
			vendor: "generic",
			exePath: process.execPath,
			extraArgs: [helperScript],
			patient: { patientId: "P-77" },
		});
		assert.equal(blockedNodeRes.success, false);
		assert.equal(blockedNodeRes.code, "UNTRUSTED_EXECUTABLE_PATH");

		const realSpawnRes = await launchCliBridge(
			{
				vendor: "generic",
				exePath: "C:\\Program Files\\Vatech\\EzDent-i\\VTE2Loader32.exe",
				patient: { patientId: "P-77" },
			},
			{
				allowedExecutables: ["C:\\Program Files\\Vatech\\EzDent-i\\VTE2Loader32.exe"],
				existsSyncFn: () => true,
				spawnFn: (cmd, args) => {
					assert.equal(cmd, "C:\\Program Files\\Vatech\\EzDent-i\\VTE2Loader32.exe");
					assert.deepEqual(args, ["/P:P-77"]);
					return { pid: 55112, once: () => {}, unref: () => {} };
				},
			},
		);
		assert.equal(realSpawnRes.success, true, realSpawnRes.error);
		assert.equal(realSpawnRes.pid, 55112);

		// A61-06: node.exe is unconditionally blocked even inside DI allowedExecutables
		const forcedNodeRes = await launchCliBridge(
			{
				vendor: "generic",
				exePath: process.execPath,
				extraArgs: [helperScript],
				patient: { patientId: "P-77" },
			},
			{ allowedExecutables: [process.execPath] },
		);
		assert.equal(forcedNodeRes.success, false);
		assert.equal(forcedNodeRes.code, "UNTRUSTED_EXECUTABLE_PATH");
	} finally {
		unwatchDicomFolder(watchDir);
		fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
	}
});

test("08P opt-in attachConfiguredHardwareWatchers rejects traversal/pgdata/exe-dir and cleans up cleanly", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-optin-watch-"));
	const validDir = path.join(tmpDir, "incoming");
	const pgdataDir = path.join(tmpDir, "pgdata");
	const missingDir = path.join(tmpDir, "does-not-exist");
	fs.mkdirSync(validDir, { recursive: true });
	fs.mkdirSync(pgdataDir, { recursive: true });

	try {
		const offRes = await attachConfiguredHardwareWatchers([validDir], () => null, { optIn: false });
		assert.equal(offRes.disabled, true);
		assert.equal(offRes.attached.length, 0);
		assert.equal(getActiveWatchFolders().length, 0);

		const res = await attachConfiguredHardwareWatchers(
			[
				validDir,
				`${tmpDir}${path.sep}..${path.sep}outside`,
				"relative/folder",
				"\\\\server\\share\\ct",
				pgdataDir,
				missingDir,
			],
			() => null,
			{ optIn: true, protectedDirs: [pgdataDir] },
		);
		assert.equal(res.attached.length, 1);
		assert.equal(res.attached[0].folderPath, path.resolve(validDir));
		assert.equal(res.skipped.length, 1);
		assert.equal(res.skipped[0].reason, "directory_not_found");
		assert.equal(fs.existsSync(missingDir), false, "Opt-in watcher must never mkdir missing paths");
		assert.equal(res.rejected.length, 4);
		assert.equal(getActiveWatchFolders().length, 1);

		const stopRes = stopConfiguredHardwareWatchers([validDir]);
		assert.equal(stopRes.success, true);
		assert.equal(getActiveWatchFolders().length, 0);
	} finally {
		stopConfiguredHardwareWatchers();
		fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
	}
});

test("Wave S5-A workstation.json persistence, legacy CRM estimation and recovery sheet generation work end-to-end", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-s5a-ws-"));
	const crmDir = path.join(tmpDir, "IDENT");
	fs.mkdirSync(crmDir, { recursive: true });
	const bakFile = path.join(crmDir, "ident.bak");
	fs.writeFileSync(bakFile, Buffer.alloc(1024 * 1024, 0x55));

	const backend = secretVault.createAesGcmStorageBackend(crypto.randomBytes(32));

	try {
		secretVault.clearDesktopSecretVaultCache();
		const firstIdentity = await workstationBridge.getWorkstationIdentity({
			userDataDir: tmpDir,
			machineIdOverride: "WIN-GUID-TEST-001",
			hostname: "RECEPTION-PC",
			platform: "win32",
		});
		const secondIdentity = await workstationBridge.getWorkstationIdentity({
			userDataDir: tmpDir,
			machineIdOverride: "WIN-GUID-TEST-001",
			hostname: "RECEPTION-PC",
			platform: "win32",
		});
		assert.equal(firstIdentity.deviceFingerprint, secondIdentity.deviceFingerprint);
		assert.equal(firstIdentity.platform, "electron_win");
		assert.equal(firstIdentity.nodeRole, null);
		assert.equal(firstIdentity.needsTopologySetup, true);
		assert.equal(firstIdentity.topologyConfigured, false);
		assert.equal(firstIdentity.lowSpecOverride, "auto");

		const invalidSave = await workstationBridge.saveWorkstationLocalConfig(
			{ nodeRole: "invalid_role" },
			{ userDataDir: tmpDir },
		);
		assert.equal(invalidSave.ok, false);

		const saved = await workstationBridge.saveWorkstationLocalConfig(
			{
				workstationId: "01950000-0000-7000-8000-000000000099",
				displayName: "Ресепшен №1",
				nodeRole: "server_host",
				lowSpecOverride: "force_full",
			},
			{ userDataDir: tmpDir },
		);
		assert.equal(saved.ok, true);
		assert.equal(saved.config.workstationId, "01950000-0000-7000-8000-000000000099");
		assert.equal(saved.config.nodeRole, "server_host");

		const reloadedIdentity = await workstationBridge.getWorkstationIdentity({
			userDataDir: tmpDir,
			machineIdOverride: "WIN-GUID-TEST-001",
			hostname: "RECEPTION-PC",
			platform: "win32",
		});
		assert.equal(reloadedIdentity.workstationId, "01950000-0000-7000-8000-000000000099");
		assert.equal(reloadedIdentity.displayName, "Ресепшен №1");
		assert.equal(reloadedIdentity.nodeRole, "server_host");
		assert.equal(reloadedIdentity.lowSpecOverride, "force_full");

		const detectedCrms = await workstationBridge.detectLocalLegacyCrms({
			skipServices: true,
			skipPortScan: true,
			programRoots: [{ vendor: "ident", titleRu: "IDENT", connectorKind: "mssql_ro", dirs: [crmDir] }],
			imagingRoots: [],
		});
		assert.equal(detectedCrms.length, 1);
		assert.equal(detectedCrms[0].vendor, "ident");
		assert.equal(detectedCrms[0].detectedPath, crmDir);
		assert.equal(detectedCrms[0].estimatedSizeMb, 1);

		const sheet = workstationBridge.exportRecoveryKeySheet(
			{},
			{ userDataDir: tmpDir, cryptoBackend: backend },
		);
		assert.equal(sheet.ok, true);
		assert.equal(sheet.printableHtmlReady, true);
		assert.match(sheet.recoveryPhraseMasked, /\*{4}/);
		assert.equal(sheet.printableHtml.indexOf(sheet.checksum) >= 0, true);

		const secondSheet = workstationBridge.exportRecoveryKeySheet(
			{},
			{ userDataDir: tmpDir, cryptoBackend: backend },
		);
		assert.equal(secondSheet.ok, false);
		assert.equal(secondSheet.alreadyExported, true);
	} finally {
		secretVault.clearDesktopSecretVaultCache();
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("Wave S5-A saveWorkstationLocalConfig cleans up .tmp-* and preserves workstation.json on fsyncSync failure", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-s5a-ws-fsync-"));
	try {
		await workstationBridge.getWorkstationIdentity({
			userDataDir: tmpDir,
			machineIdOverride: "WIN-GUID-FSYNC-01",
			hostname: "FSYNC-PC",
			platform: "win32",
		});
		const wsFile = path.join(tmpDir, workstationBridge.WORKSTATION_FILE_NAME);
		const prevWsBytes = await fs.promises.readFile(wsFile);
		const beforeEntries = fs.readdirSync(tmpDir).sort();
		const origFsyncSync = fs.fsyncSync;
		fs.fsyncSync = () => {
			throw new Error("SIMULATED_WS_FSYNC_FAIL");
		};
		try {
			await assert.rejects(
				() => workstationBridge.saveWorkstationLocalConfig({ displayName: "Should Not Commit" }, { userDataDir: tmpDir }),
				/SIMULATED_WS_FSYNC_FAIL/,
			);
		} finally {
			fs.fsyncSync = origFsyncSync;
		}
		assert.deepEqual(await fs.promises.readFile(wsFile), prevWsBytes);
		assert.deepEqual(
			fs.readdirSync(tmpDir).sort(),
			beforeEntries,
			"No orphaned .tmp-* files may survive workstation.json fsync failure",
		);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});
