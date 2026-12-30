/**
 * DENTE Dental CRM — Desktop Preload Script
 *
 * Securely bridges Electron Main process IPC handlers to renderer:
 * exposes `window.denteDesktopNative` matching DesktopNativeApi.
 */

const { contextBridge, ipcRenderer } = require("electron");

function subscribeChannel(channel, callback) {
	const handler = (_event, data) => callback(data);
	ipcRenderer.on(channel, handler);
	return () => {
		ipcRenderer.removeListener(channel, handler);
	};
}

function subscribeSignal(channel, callback) {
	const handler = () => callback();
	ipcRenderer.on(channel, handler);
	return () => {
		ipcRenderer.removeListener(channel, handler);
	};
}

const resolveDesktopVersion = (argv = process.argv, env = process.env) => {
	const prefix = "--dente-app-version=";
	if (Array.isArray(argv)) {
		for (const arg of argv) {
			if (typeof arg === "string" && arg.startsWith(prefix)) {
				const value = arg.slice(prefix.length).trim();
				if (value.length > 0) return value;
			}
		}
	}
	if (typeof env?.DENTE_APP_VERSION === "string" && env.DENTE_APP_VERSION.trim().length > 0) {
		return env.DENTE_APP_VERSION.trim();
	}
	return "unknown";
};

contextBridge.exposeInMainWorld("denteDesktopNative", {
	isDesktop: true,
	platform: process.platform,
	version: resolveDesktopVersion(),

	listSerialPorts: async () => await ipcRenderer.invoke("dente:list-serial-ports"),
	listTwainDevices: async () => await ipcRenderer.invoke("dente:list-twain-devices"),
	acquireTwainImage: async (deviceId) => await ipcRenderer.invoke("dente:acquire-twain-image", deviceId),
	validateHotFolder: async (folderPath) => await ipcRenderer.invoke("dente:validate-hot-folder", folderPath),

	detectDentalHardware: async () => await ipcRenderer.invoke("dente:detect-dental-hardware"),
	getDentalHardwarePresets: async () => await ipcRenderer.invoke("dente:get-dental-hardware-presets"),
	launchSlidaExport: async (params) => await ipcRenderer.invoke("dente:launch-slida-export", params),
	launchVddsExport: async (params) => await ipcRenderer.invoke("dente:launch-vdds-export", params),
	launchCliBridge: async (params) => await ipcRenderer.invoke("dente:launch-cli-bridge", params),
	parseSlidaResponse: async (content) => await ipcRenderer.invoke("dente:parse-slida-response", content),
	parseVddsResponse: async (content) => await ipcRenderer.invoke("dente:parse-vdds-response", content),
	getPhotoProtocolSlots: async () => await ipcRenderer.invoke("dente:get-photo-protocol-slots"),
	matchPhotoProtocolSlot: async (fileName) => await ipcRenderer.invoke("dente:match-photo-protocol-slot", fileName),
	parseHotFolderMetadata: async (params) => await ipcRenderer.invoke("dente:parse-hot-folder-metadata", params),

	listPrinters: async () => await ipcRenderer.invoke("dente:list-printers"),
	printThermalLabel: async (params) => await ipcRenderer.invoke("dente:print-thermal-label", params),
	printEscPosReceipt: async (params) => await ipcRenderer.invoke("dente:print-escpos-receipt", params),
	printFiscalReceiptTcp: async (params) => await ipcRenderer.invoke("dente:print-fiscal-receipt-tcp", params),
	checkKktStatusTcp: async (params) => await ipcRenderer.invoke("dente:check-kkt-status-tcp", params),
	printAtol10FiscalReceipt: async (params) => await ipcRenderer.invoke("dente:print-atol10-fiscal-receipt", params),
	printShtrihMFiscalReceipt: async (params) => await ipcRenderer.invoke("dente:print-shtrih-fiscal-receipt", params),
	printDocumentSilent: async (params) => await ipcRenderer.invoke("dente:print-document-silent", params),

	watchLocalDicomFolder: async (folderPath, callbackId) => {
		return await ipcRenderer.invoke("dente:watch-dicom-folder", { folderPath, callbackId });
	},
	unwatchLocalDicomFolder: async (folderPath) => {
		return await ipcRenderer.invoke("dente:unwatch-dicom-folder", { folderPath });
	},
	startAutoHardwareWatchers: async (params) => {
		return await ipcRenderer.invoke("dente:start-auto-hardware-watchers", params);
	},
	stopAutoHardwareWatchers: async (params) => {
		return await ipcRenderer.invoke("dente:stop-auto-hardware-watchers", params);
	},
	drainPendingWatchEvents: async (params) => {
		return await ipcRenderer.invoke("dente:drain-pending-watch-events", params);
	},
	onDicomFileDetected: (callback) => subscribeChannel("dente:dicom-file-detected", callback),
	onHardwareFileDetected: (callback) => subscribeChannel("dente:hardware-file-detected", callback),

	toggleFullScreen: async (flag) => await ipcRenderer.invoke("dente:toggle-fullscreen", flag),
	toggleKioskMode: async (flag) => await ipcRenderer.invoke("dente:toggle-kiosk", flag),
	getWindowState: async () => await ipcRenderer.invoke("dente:get-window-state"),
	getRuntimeGraphicsDiagnostics: async () =>
		await ipcRenderer.invoke("dente:get-runtime-graphics-diagnostics"),
	onGraphicsDiagnostics: (callback) =>
		subscribeChannel("dente:graphics-diagnostics", callback),
	getDiagnosticJournal: async (options) =>
		await ipcRenderer.invoke("dente:get-diagnostic-journal", options),

	getLocalServerStatus: async () => await ipcRenderer.invoke("dente:get-local-server-status"),
	getLoopbackUrl: async () => await ipcRenderer.invoke("dente:get-loopback-url"),
	getStartupProgress: async () => await ipcRenderer.invoke("dente:get-startup-progress"),
	onStartupProgress: (callback) => subscribeChannel("dente:startup-progress", callback),
	switchLocalDatabaseMode: async (mode) => await ipcRenderer.invoke("dente:switch-local-database-mode", mode),

	getVaultStatus: async () => await ipcRenderer.invoke("dente:get-vault-status"),
	exportRecoveryKey: async (options) => await ipcRenderer.invoke("dente:export-recovery-key", options),
	restoreRecoveryKey: async (recoveryInput) => await ipcRenderer.invoke("dente:restore-recovery-key", recoveryInput),

	discoverLanServers: async (options) => await ipcRenderer.invoke("dente:discover-lan-servers", options),
	probeLanServer: async (baseUrl) => await ipcRenderer.invoke("dente:probe-lan-server", baseUrl),
	rediscoverRelocatedLanServer: async (options) =>
		await ipcRenderer.invoke("dente:rediscover-relocated-lan-server", options),
	runVaultBackup: async (options) => await ipcRenderer.invoke("dente:run-vault-backup", options),
	listVaultBackups: async (options) => await ipcRenderer.invoke("dente:list-vault-backups", options),

	checkForUpdates: async () => await ipcRenderer.invoke("dente:check-for-updates"),
	installUpdate: async () => await ipcRenderer.invoke("dente:install-update"),
	getUpdatePrefs: async () => await ipcRenderer.invoke("dente:get-update-prefs"),
	setSkipVersion: async (version) => await ipcRenderer.invoke("dente:set-skip-update-version", version),
	setInstallOnQuit: async (enabled) => await ipcRenderer.invoke("dente:set-install-update-on-quit", enabled),
	getUpdateRecoveryStatus: async () => await ipcRenderer.invoke("dente:get-update-recovery-status"),
	getRollbackStatus: async () => await ipcRenderer.invoke("dente:get-rollback-status"),
	rollbackToPreviousVersion: async (params) =>
		await ipcRenderer.invoke("dente:rollback-to-previous-version", params),
	onUpdateAvailable: (callback) => subscribeChannel("dente:update-available", callback),
	onUpdateStatus: (callback) => subscribeChannel("dente:update-status", callback),

	onDesktopSoftRefresh: (callback) => subscribeSignal("dente:desktop-soft-refresh", callback),
	onDesktopPrintRequest: (callback) => subscribeSignal("dente:desktop-print-request", callback),
	onDesktopSaveRequest: (callback) => subscribeSignal("dente:desktop-save-request", callback),
	onDesktopSearchRequest: (callback) => subscribeSignal("dente:desktop-search-request", callback),
	onDesktopEscapeRequest: (callback) => subscribeSignal("dente:desktop-escape-request", callback),

	detectInstalledCtViewers: async () => await ipcRenderer.invoke("dente:detect-installed-ct-viewers"),
	launchExternalCtViewer: async (params) => await ipcRenderer.invoke("dente:launch-external-ct-viewer", params),
	scanDownloadsForCt: async (options) => await ipcRenderer.invoke("dente:scan-downloads-for-ct", options),
	openCbctPopoutWindow: async (params) => await ipcRenderer.invoke("dente:open-cbct-popout-window", params),

	migrationDiscoverLocalCrms: async (options) =>
		await ipcRenderer.invoke("dente:migration-discover-local-crms", options),
	migrationProbeConnection: async (params) =>
		await ipcRenderer.invoke("dente:migration-probe-connection", params),
	migrationRestoreBakLocaldb: async (params) =>
		await ipcRenderer.invoke("dente:migration-restore-bak-localdb", params),
	migrationExtractToLocalNdjson: async (params) =>
		await ipcRenderer.invoke("dente:migration-extract-to-local-ndjson", params),
	migrationScanImagingRoot: async (params) =>
		await ipcRenderer.invoke("dente:migration-scan-imaging-root", params),

	pickDirectoryDialog: async (options) =>
		await ipcRenderer.invoke("dente:pick-directory-dialog", options),
	getWorkstationIdentity: async () =>
		await ipcRenderer.invoke("dente:get-workstation-identity"),
	saveWorkstationLocalConfig: async (patch) =>
		await ipcRenderer.invoke("dente:save-workstation-local-config", patch),
	detectLocalLegacyCrms: async (options) =>
		await ipcRenderer.invoke("dente:detect-local-legacy-crms", options),
	exportRecoveryKeySheet: async (options) =>
		await ipcRenderer.invoke("dente:export-recovery-key-sheet", options),

	scanExternalCtMedia: async (params) =>
		await ipcRenderer.invoke("dente:scan-external-ct-media", params),
	executePosTerminal: async (params) =>
		await ipcRenderer.invoke("dente:execute-pos-terminal", params),
	secondDisplayGetDisplays: async () =>
		await ipcRenderer.invoke("dente:second-display-get-displays"),
	secondDisplayUpdate: async (params) =>
		await ipcRenderer.invoke("dente:second-display-update", params),
	secondDisplayGetState: async () =>
		await ipcRenderer.invoke("dente:second-display-get-state"),
	onSecondDisplayState: (callback) =>
		subscribeChannel("dente:second-display-state", callback),
	runSelfHealing: async (params) =>
		await ipcRenderer.invoke("dente:run-self-healing", params),
	buildSupportBundle: async (params) =>
		await ipcRenderer.invoke("dente:build-support-bundle", params),
	saveSealedAiProviderKey: async (params) =>
		await ipcRenderer.invoke("dente:save-sealed-ai-key", params),
	deleteSealedAiProviderKey: async (providerId) =>
		await ipcRenderer.invoke("dente:delete-sealed-ai-key", providerId),
	getSealedAiProviderKeysStatus: async () =>
		await ipcRenderer.invoke("dente:get-sealed-ai-keys-status"),
	getSttStorageInfo: async () =>
		await ipcRenderer.invoke("dente:get-stt-storage-info"),
	triggerAiManifestSync: async (params) =>
		await ipcRenderer.invoke("dente:trigger-ai-manifest-sync", params),
	getBootSlotState: async () =>
		await ipcRenderer.invoke("dente:get-boot-slot-state"),
	evaluateUpgradeSafetyGate: async (params) =>
		await ipcRenderer.invoke("dente:evaluate-upgrade-safety-gate", params),
	acquireResourceLease: async (params) =>
		await ipcRenderer.invoke("dente:acquire-resource-lease", params),
	ensureLanTlsMaterial: async (params) =>
		await ipcRenderer.invoke("dente:ensure-lan-tls", params),
	trustLanCaCertificate: async (params) =>
		await ipcRenderer.invoke("dente:trust-lan-ca", params),
	warmStandbyGetStatus: async () =>
		await ipcRenderer.invoke("dente:warm-standby-status"),
	warmStandbySyncNow: async (params) =>
		await ipcRenderer.invoke("dente:warm-standby-sync-now", params),
	warmStandbyPromoteToMainHost: async (params) =>
		await ipcRenderer.invoke("dente:warm-standby-promote", params),
	branchLeaseGetStatus: async () =>
		await ipcRenderer.invoke("dente:branch-lease-status"),
	branchLeaseRefresh: async (params) =>
		await ipcRenderer.invoke("dente:branch-lease-refresh", params),
	branchLeaseSettle: async (params) =>
		await ipcRenderer.invoke("dente:branch-lease-settle", params),
	onNetworkOnlineRecovered: (callback) =>
		subscribeChannel("dente:network-online-recovered", callback),
});

module.exports = { resolveDesktopVersion };
