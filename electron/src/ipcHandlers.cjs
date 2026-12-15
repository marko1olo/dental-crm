/**
 * DENTE Dental CRM — Electron IPC Handlers Registry
 *
 * Maps `dente:*` IPC channels to modular desktop hardware, loopback, LAN, and vault drivers.
 */

const {
	DENTAL_HARDWARE_PRESETS,
	DENTAL_PHOTO_PROTOCOL_12,
	detectInstalledDentalHardware,
	matchPhotoProtocolSlot,
	parseHotFolderFilenameMetadata,
} = require("./dentalHardwareCatalog.cjs");
const {
	launchCliBridge,
	launchSlidaExport,
	launchVddsExport,
	parseSlidaResponse,
	parseVddsMediaResponse,
} = require("./imagingExchangeProtocols.cjs");
const {
	checkKktStatusTcpSocket,
	printAtol10FiscalReceipt,
	printFiscalReceiptTcpSocket,
	printShtrihMFiscalReceipt,
} = require("./kktHardwareDriver.cjs");
const {
	getSystemPrinters,
	getWindowsSerialPorts,
	printDocumentSilent,
	printEscPosReceipt,
	printThermalLabel,
} = require("./printerAndSerialBridge.cjs");
const {
	acquireTwainImage,
	getTwainDevices,
	setupDicomFolderWatch,
	unwatchDicomFolder,
	validateHotFolderPath,
} = require("./twainWiaScannerBridge.cjs");
const {
	detectInstalledCtViewers,
	launchExternalCtViewer,
	openCbctPopoutWindow,
	scanDownloadsForCt,
} = require("./ctViewerBridge.cjs");
const { scanExternalCtMediaDirectory } = require("./ctDownloadsScanner.cjs");
const { executePosTerminalCommand } = require("./posTerminalBridge.cjs");
const {
	getAvailableDisplaysSafe,
	getSecondDisplayScene,
	resetSecondDisplayToIdle,
	updateSecondDisplayScene,
} = require("./secondDisplayController.cjs");
const { runSelfHealingActions } = require("./selfHealingEngine.cjs");
const { buildAnonymizedSupportBundleBuffer } = require("./supportBundleBuilder.cjs");
const {
	getLocalServerStatus,
	getLoopbackBaseUrl,
	getStartupProgress,
	switchLocalDatabaseMode,
} = require("./embeddedServerSupervisor.cjs");
const {
	exportOneTimeRecoveryKey,
	getVaultStatus,
	restoreClinicEncryptionKeyFromRecovery,
} = require("./desktopSecretVault.cjs");
const path = require("node:path");
const { getLastUpdateRecoveryReport } = require("./windowLifecycleAndUpdater.cjs");
const {
	ElectronResourceLeaseArbitrator,
	checkDiskFreeSpaceGuard,
	evaluateUpdateSafetyGate,
	initOrReadBootSlotState,
} = require("./zeroBrickFleetGuard.cjs");

const desktopResourceArbitrator = new ElectronResourceLeaseArbitrator();
const {
	deleteSealedAiProviderKey,
	getSealedAiProviderKeyStatuses,
	resolveDesktopSttModelsDir,
	saveSealedAiProviderKey,
	triggerLoopbackManifestSync,
} = require("./aiSecretsAndConnectivityBridge.cjs");
const {
	getLocalPhysicalLanAddresses,
	probeClinicDiscoveryEndpoint,
	probeLanServersViaUdp,
} = require("./lanBeaconDesktopBridge.cjs");
const {
	listVaultBackups,
	runVaultBackupCycle,
} = require("./autoBackupVaultRunner.cjs");
const {
	discoverLocalCrms,
	extractToLocalNdjson,
	probeDatabaseConnection,
	restoreBakLocalDb,
	scanImagingRoot,
} = require("./migrationLocalBridge.cjs");

const {
	detectLocalLegacyCrms,
	exportRecoveryKeySheet,
	getWorkstationIdentity,
	pickDirectoryDialog,
	saveWorkstationLocalConfig,
} = require("./workstationIdentityBridge.cjs");
const { ensureClinicLanTlsFiles } = require("./lanTlsAndDiscovery.cjs");
const { createWarmStandbySyncDaemon } = require("./warmStandbySyncDaemon.cjs");
const { createBranchCacheLeaseDaemon } = require("./branchCacheLeaseDaemon.cjs");

function registerIpcHandlers({
	ipcMain,
	dialog,
	getMainWindow,
	toggleFullScreen,
	toggleKioskMode,
	getWindowState,
	checkForDesktopUpdates,
	installDesktopUpdate,
	getUserDataDir,
	safeStorage,
	cryptoBackend,
	getWarmStandbyDaemon,
	getBranchLeaseDaemon,
} = {}) {
	if (!ipcMain) return;
	let fallbackStandbyDaemon = null;
	let fallbackBranchLeaseDaemon = null;
	const resolveStandbyDaemon = (overrides = {}) => {
		const injected = typeof getWarmStandbyDaemon === "function" ? getWarmStandbyDaemon() : null;
		if (injected) return injected;
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : process.cwd();
		if (!fallbackStandbyDaemon || overrides.primaryServerUrl) {
			fallbackStandbyDaemon = createWarmStandbySyncDaemon({
				userDataDir,
				primaryServerUrl: overrides.primaryServerUrl || null,
				authToken: overrides.authToken || "",
				resourceArbitrator: desktopResourceArbitrator,
			});
		}
		return fallbackStandbyDaemon;
	};
	const resolveBranchLeaseDaemon = (overrides = {}) => {
		const injected = typeof getBranchLeaseDaemon === "function" ? getBranchLeaseDaemon() : null;
		if (injected) return injected;
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : process.cwd();
		if (!fallbackBranchLeaseDaemon || overrides.cloudApiBaseUrl) {
			fallbackBranchLeaseDaemon = createBranchCacheLeaseDaemon({
				userDataDir,
				cloudApiBaseUrl: overrides.cloudApiBaseUrl || "",
				clinicId: overrides.clinicId || null,
				deviceId: overrides.deviceId || null,
				legalInn: overrides.legalInn || "",
				authToken: overrides.authToken || "",
			});
		}
		return fallbackBranchLeaseDaemon;
	};

	ipcMain.handle("dente:list-serial-ports", async () => await getWindowsSerialPorts());
	ipcMain.handle("dente:list-twain-devices", async () => await getTwainDevices());
	ipcMain.handle("dente:acquire-twain-image", async (_event, deviceId) => await acquireTwainImage(deviceId));
	ipcMain.handle("dente:validate-hot-folder", async (_event, folderPath) => await validateHotFolderPath(folderPath));

	ipcMain.handle("dente:detect-dental-hardware", async () => detectInstalledDentalHardware());
	ipcMain.handle("dente:get-dental-hardware-presets", async () => DENTAL_HARDWARE_PRESETS);
	ipcMain.handle("dente:launch-slida-export", async (_event, params) => launchSlidaExport(params || {}));
	ipcMain.handle("dente:launch-vdds-export", async (_event, params) => launchVddsExport(params || {}));
	ipcMain.handle("dente:launch-cli-bridge", async (_event, params) => await launchCliBridge(params || {}));
	ipcMain.handle("dente:parse-slida-response", async (_event, content) => parseSlidaResponse(content || ""));
	ipcMain.handle("dente:parse-vdds-response", async (_event, content) => parseVddsMediaResponse(content || ""));
	ipcMain.handle("dente:get-photo-protocol-slots", async () => DENTAL_PHOTO_PROTOCOL_12);
	ipcMain.handle("dente:match-photo-protocol-slot", async (_event, fileName) => matchPhotoProtocolSlot(fileName || ""));
	ipcMain.handle("dente:parse-hot-folder-metadata", async (_event, { fileName, targetPath } = {}) => {
		return parseHotFolderFilenameMetadata(fileName, targetPath);
	});

	ipcMain.handle("dente:list-printers", async () => await getSystemPrinters(getMainWindow));
	ipcMain.handle("dente:print-thermal-label", async (_event, params) => await printThermalLabel(params));
	ipcMain.handle("dente:print-escpos-receipt", async (_event, params) => await printEscPosReceipt(params));
	ipcMain.handle("dente:print-fiscal-receipt-tcp", async (_event, params) => await printFiscalReceiptTcpSocket(params));
	ipcMain.handle("dente:check-kkt-status-tcp", async (_event, params) => await checkKktStatusTcpSocket(params));
	ipcMain.handle("dente:print-atol10-fiscal-receipt", async (_event, params) => await printAtol10FiscalReceipt(params));
	ipcMain.handle("dente:print-shtrih-fiscal-receipt", async (_event, params) => await printShtrihMFiscalReceipt(params));
	ipcMain.handle("dente:print-document-silent", async (_event, params) => await printDocumentSilent(params));

	ipcMain.handle("dente:watch-dicom-folder", async (_event, { folderPath, callbackId } = {}) => {
		return setupDicomFolderWatch(folderPath, callbackId, getMainWindow);
	});
	ipcMain.handle("dente:unwatch-dicom-folder", async (_event, { folderPath } = {}) => {
		return unwatchDicomFolder(folderPath);
	});

	ipcMain.handle("dente:toggle-fullscreen", async (_event, flag) => toggleFullScreen(flag));
	ipcMain.handle("dente:toggle-kiosk", async (_event, flag) => toggleKioskMode(flag));
	ipcMain.handle("dente:get-window-state", async () => getWindowState());

	ipcMain.handle("dente:get-local-server-status", async () => await getLocalServerStatus());
	ipcMain.handle("dente:get-loopback-url", async () => ({ loopbackUrl: getLoopbackBaseUrl() }));
	ipcMain.handle("dente:get-startup-progress", async () => getStartupProgress());
	ipcMain.handle("dente:switch-local-database-mode", async (_event, mode) => await switchLocalDatabaseMode(mode));

	ipcMain.handle("dente:get-vault-status", async () => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return getVaultStatus({ userDataDir });
	});
	ipcMain.handle("dente:export-recovery-key", async (_event, options) => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return exportOneTimeRecoveryKey({ ...(options || {}), userDataDir });
	});
	ipcMain.handle("dente:restore-recovery-key", async (_event, recoveryInput) => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return restoreClinicEncryptionKeyFromRecovery(recoveryInput, { userDataDir });
	});

	ipcMain.handle("dente:discover-lan-servers", async (_event, options) => {
		const servers = await probeLanServersViaUdp(options || {});
		const interfaces = getLocalPhysicalLanAddresses();
		return { servers, interfaces };
	});
	ipcMain.handle("dente:probe-lan-server", async (_event, baseUrl) => await probeClinicDiscoveryEndpoint(baseUrl));

	ipcMain.handle("dente:run-vault-backup", async (_event, options) => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return await runVaultBackupCycle({ ...(options || {}), userDataDir });
	});
	ipcMain.handle("dente:list-vault-backups", async (_event, options) => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return await listVaultBackups({ ...(options || {}), userDataDir });
	});

	ipcMain.handle("dente:check-for-updates", async () => await checkForDesktopUpdates());
	ipcMain.handle("dente:install-update", async () => await installDesktopUpdate());
	ipcMain.handle("dente:get-update-recovery-status", async () => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return getLastUpdateRecoveryReport(userDataDir);
	});

	ipcMain.handle("dente:detect-installed-ct-viewers", async () => await detectInstalledCtViewers());
	ipcMain.handle("dente:launch-external-ct-viewer", async (_event, params) => {
		return await launchExternalCtViewer({ ...(params || {}), getLoopbackBaseUrl, getMainWindow });
	});
	ipcMain.handle("dente:scan-downloads-for-ct", async (_event, options) => await scanDownloadsForCt(options));
	ipcMain.handle("dente:open-cbct-popout-window", async (_event, params) => {
		return await openCbctPopoutWindow({ ...(params || {}), getLoopbackBaseUrl, getMainWindow });
	});

	ipcMain.handle("dente:migration-discover-local-crms", async (_event, options) => {
		return await discoverLocalCrms(options || {});
	});
	ipcMain.handle("dente:migration-probe-connection", async (_event, params) => {
		return await probeDatabaseConnection(params || {});
	});
	ipcMain.handle("dente:migration-restore-bak-localdb", async (_event, params) => {
		return await restoreBakLocalDb(params || {});
	});
	ipcMain.handle("dente:migration-extract-to-local-ndjson", async (_event, params) => {
		return await extractToLocalNdjson(params || {});
	});
	ipcMain.handle("dente:migration-scan-imaging-root", async (_event, params) => {
		return await scanImagingRoot(params || {});
	});

	ipcMain.handle("dente:pick-directory-dialog", async (_event, options) => {
		return await pickDirectoryDialog(options || {}, { dialog, getMainWindow });
	});
	ipcMain.handle("dente:get-workstation-identity", async () => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return await getWorkstationIdentity({ userDataDir });
	});
	ipcMain.handle("dente:save-workstation-local-config", async (_event, patch) => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return await saveWorkstationLocalConfig(patch || {}, { userDataDir });
	});
	ipcMain.handle("dente:detect-local-legacy-crms", async (_event, options) => {
		return await detectLocalLegacyCrms(options || {});
	});
	ipcMain.handle("dente:export-recovery-key-sheet", async (_event, options) => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return exportRecoveryKeySheet(options || {}, { userDataDir });
	});

	ipcMain.handle("dente:scan-external-ct-media", async (_event, params) => {
		return await scanExternalCtMediaDirectory(params?.rootPath, params || {});
	});
	ipcMain.handle("dente:execute-pos-terminal", async (_event, params) => {
		return await executePosTerminalCommand(params?.command || params, params?.config || {});
	});
	ipcMain.handle("dente:second-display-get-displays", async () => getAvailableDisplaysSafe());
	ipcMain.handle("dente:second-display-update", async (_event, params) => {
		if (params?.reset) {
			return resetSecondDisplayToIdle(params.clinicBrandTitle);
		}
		return updateSecondDisplayScene(params?.scene || params || {}, { patientId: params?.patientId });
	});
	ipcMain.handle("dente:second-display-get-state", async () => getSecondDisplayScene());
	ipcMain.handle("dente:run-self-healing", async (_event, params) => {
		const context = params?.context || {};
		const deps = {};
		if (context.kktHost && context.kktPort) {
			deps.probeKktPortFn = async () => {
				const res = await checkKktStatusTcpSocket({
					host: String(context.kktHost),
					port: Number(context.kktPort),
					protocol: context.kktProtocol === "shtrih" ? "shtrih" : "atol",
				});
				return {
					ok: Boolean(res?.online),
					statusCode: res?.online ? 200 : 503,
					kktSerialNumber: res?.kktSerialNumber,
				};
			};
		}
		return await runSelfHealingActions(params?.actions || [], context, deps);
	});
	ipcMain.handle("dente:build-support-bundle", async (_event, params) => {
		const buf = await buildAnonymizedSupportBundleBuffer(params || {});
		return {
			zipBase64: buf.toString("base64"),
			sizeBytes: buf.length,
			filename: "dente-diag.zip",
		};
	});
	ipcMain.handle("dente:save-sealed-ai-key", async (_event, params) => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return saveSealedAiProviderKey(params || {}, {
			userDataDir,
			safeStorage,
			cryptoBackend,
		});
	});
	ipcMain.handle("dente:delete-sealed-ai-key", async (_event, providerId) => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return deleteSealedAiProviderKey(providerId, {
			userDataDir,
			safeStorage,
			cryptoBackend,
		});
	});
	ipcMain.handle("dente:get-sealed-ai-keys-status", async () => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return getSealedAiProviderKeyStatuses({
			userDataDir,
			safeStorage,
			cryptoBackend,
		});
	});
	ipcMain.handle("dente:get-stt-storage-info", async () => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return {
			storageRootPath: resolveDesktopSttModelsDir(userDataDir),
			excludedFromBackup: true,
		};
	});
	ipcMain.handle("dente:trigger-ai-manifest-sync", async (_event, params) => {
		const loopbackUrl = params?.loopbackUrl || getLoopbackBaseUrl();
		return await triggerLoopbackManifestSync({
			loopbackUrl,
			authToken: params?.authToken,
			clinicToken: params?.clinicToken,
		});
	});
	ipcMain.handle("dente:get-boot-slot-state", async () => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : process.cwd();
		const statePath = path.join(userDataDir, "boot-state.json");
		return initOrReadBootSlotState(statePath, "1.0.0");
	});
	ipcMain.handle("dente:evaluate-upgrade-safety-gate", async (_event, params) => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : process.cwd();
		const statePath = path.join(userDataDir, "boot-state.json");
		const bootState = initOrReadBootSlotState(statePath, "1.0.0");
		const diskGuard = await checkDiskFreeSpaceGuard({
			targetDir: params?.targetDir || userDataDir,
			pgdataSizeBytes: Number(params?.pgdataSizeBytes || 0),
		});
		return evaluateUpdateSafetyGate({
			freeDiskBytes: diskGuard.freeBytes,
			pgdataSizeBytes: diskGuard.pgdataSizeBytes,
			activeFiscalSagasCount: Number(params?.activeFiscalSagasCount || 0),
			activeKktPrintsCount: Number(params?.activeKktPrintsCount || 0),
			activeOfflineLeasesCount: Number(params?.activeOfflineLeasesCount || 0),
			targetVersion: String(params?.targetVersion || bootState.activeVersion),
			quarantinedVersions: bootState.quarantinedVersions || [],
		});
	});
	ipcMain.handle("dente:acquire-resource-lease", async (_event, params) => {
		return desktopResourceArbitrator.acquire({
			workload: String(params?.workload || "cbct_slicer"),
			holderId: String(params?.holderId || "renderer"),
			requestedRamMb: Number(params?.requestedRamMb || 32),
			ttlMs: Number(params?.ttlMs || 30_000),
		});
	});
	ipcMain.handle("dente:ensure-lan-tls", async (_event, params) => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : process.cwd();
		const mat = ensureClinicLanTlsFiles({
			userDataDir,
			clinicHex: params?.clinicHex || "clinic",
			httpsPort: Number(params?.httpsPort) || 4443,
			lanIps: Array.isArray(params?.lanIps) ? params.lanIps : undefined,
		});
		return {
			lanOrigin: mat.lanOrigin,
			mdnsOrigin: mat.mdnsOrigin,
			httpsPort: mat.httpsPort,
			caFingerprintSha256: mat.caFingerprintSha256,
			caCertPem: mat.caCertPem,
			dnsNames: mat.dnsNames,
			ipAddresses: mat.ipAddresses,
			caCreated: mat.caCreated,
			leafRefreshed: mat.leafRefreshed,
		};
	});
	ipcMain.handle("dente:warm-standby-status", async () => {
		return resolveStandbyDaemon().getStatus();
	});
	ipcMain.handle("dente:warm-standby-sync-now", async (_event, params) => {
		return await resolveStandbyDaemon(params || {}).syncOnce(params || {});
	});
	ipcMain.handle("dente:warm-standby-promote", async (_event, params) => {
		return await resolveStandbyDaemon(params || {}).promoteToMainHost(params || {});
	});
	ipcMain.handle("dente:branch-lease-status", async () => {
		return resolveBranchLeaseDaemon().getLeaseStatus();
	});
	ipcMain.handle("dente:branch-lease-refresh", async (_event, params) => {
		return await resolveBranchLeaseDaemon(params || {}).refreshLease(params || {});
	});
	ipcMain.handle("dente:branch-lease-settle", async (_event, params) => {
		return await resolveBranchLeaseDaemon(params || {}).settlePendingOnReconnect(params || {});
	});
}

module.exports = {
	registerIpcHandlers,
};
