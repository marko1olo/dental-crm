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
	attachConfiguredHardwareWatchers,
	drainPendingWatchEvents,
	getTwainDevices,
	setupDicomFolderWatch,
	stopConfiguredHardwareWatchers,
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
const { buildAnonymizedSupportBundleBuffer, scrubSupportText } = require("./supportBundleBuilder.cjs");
const {
	getActiveApiBaseUrl,
	getLocalServerStatus,
	getLoopbackBaseUrl,
	getStartupProgress,
	getTrustedLanCaPem,
	resolveDesktopAppVersion,
	setActiveApiBaseUrl,
	setTrustedLanCaPem,
	switchLocalDatabaseMode,
	writeRuntimeConfig,
} = require("./embeddedServerSupervisor.cjs");
const {
	exportOneTimeRecoveryKey,
	getCachedDesktopSecrets,
	getVaultStatus,
	restoreClinicEncryptionKeyFromRecovery,
} = require("./desktopSecretVault.cjs");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { isPathAllowed, isProtectedDesktopDataPath } = require("./pathGuard.cjs");
const {
	getLastUpdateRecoveryReport,
	readUpdatePrefs,
	setInstallUpdateOnQuit,
	setSkipUpdateVersion,
} = require("./windowLifecycleAndUpdater.cjs");

const logger = createDesktopLogger("IpcHandlers");
const MAX_SUPPORT_BUNDLE_INLINE_BYTES = 2 * 1024 * 1024;
const { collectRuntimeGraphicsDiagnostics } = require("./diagnostics/graphicsDiagnostics.cjs");
const {
	DEFAULT_JOURNAL_FILENAME,
	createJournalRing,
	sanitizeJournalEntry,
} = require("./diagnostics/journalRing.cjs");
const {
	executeManualRollbackToPreviousSlot,
	getManualRollbackStatus,
	resolveSlotLayout,
} = require("../updater/abSlotManager.cjs");
const {
	BOOT_SLOT_STATE_FILENAME,
	ElectronResourceLeaseArbitrator,
	checkDiskFreeSpaceGuard,
	evaluateUpdateSafetyGate,
	initOrReadBootSlotState,
	writeBufferDurableSync,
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
	isAllowedKktHost,
	isLoopbackOrPrivateUrl,
	isStrictLoopbackUrl,
	probeClinicDiscoveryEndpoint,
	probeLanServersViaUdp,
	rediscoverRelocatedClinicServer,
} = require("./lanBeaconDesktopBridge.cjs");
const {
	listVaultBackups,
	runVaultBackupCycle,
} = require("./autoBackupVaultRunner.cjs");
const {
	validateNetworkPrinterTarget,
} = require("./denteHwAgentServer.cjs");
const {
	discoverLocalCrms,
	extractToLocalNdjson,
	probeDatabaseConnection,
	restoreBakLocalDb,
	scanImagingRoot,
} = require("./migrationLocalBridge.cjs");

const {
	ALLOWED_NODE_ROLES,
	detectLocalLegacyCrms,
	exportRecoveryKeySheet,
	getWorkstationIdentity,
	isThinClientRole,
	pickDirectoryDialog,
	readExistingWorkstationJson,
	resolveWorkstationFilePath,
	saveWorkstationLocalConfig,
} = require("./workstationIdentityBridge.cjs");
const { ensureClinicLanTlsFiles, saveTrustedLanCaCert } = require("./lanTlsAndDiscovery.cjs");
const { createWarmLanStandbyDaemon } = require("./daemons/warmLanStandbyDaemon.cjs");
const { createBranchCacheNodeDaemon } = require("./daemons/branchCacheNodeDaemon.cjs");
const {
	assertTrustedIpcSender,
	collectHttpOrigins,
	createValidatedHandle,
} = require("./ipcValidation.cjs");
const { ipcSchemas } = require("./ipcSchemas.cjs");

function registerIpcHandlers({
	ipcMain,
	dialog,
	getMainWindow,
	getAllowedOrigins,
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
	getRuntimeGraphicsDiagnostics,
	getDiagnosticJournal,
	getSlotLayout,
	onRollbackCompleted,
} = {}) {
	if (!ipcMain) return;
	const resolveAllowedOrigins = () => {
		if (typeof getAllowedOrigins === "function") {
			return collectHttpOrigins(getAllowedOrigins());
		}
		return collectHttpOrigins([getLoopbackBaseUrl(), process.env.DENTE_WEB_URL]);
	};
	const { validatedHandle } = createValidatedHandle({
		ipcMain,
		senderGuard: (event, channel) =>
			assertTrustedIpcSender(event, {
				getMainWindow,
				getAllowedOrigins: resolveAllowedOrigins,
				channel,
			}),
	});
	const resolveProtectedDesktopDirs = (userDataDir) =>
		userDataDir
			? [
					path.join(path.resolve(userDataDir), "pgdata"),
					path.join(path.resolve(userDataDir), "backups"),
					path.join(path.resolve(userDataDir), "vault"),
					path.join(path.resolve(userDataDir), "lan-tls"),
					path.join(path.resolve(userDataDir), "win32-worker"),
				]
			: [];
	const assertAllowedKktHostIfProvided = (rawHost) => {
		if (rawHost !== undefined && rawHost !== null && String(rawHost).trim() !== "") {
			if (!isAllowedKktHost(String(rawHost))) {
				const err = new Error("Адрес ККТ или принтера должен указывать на локальный компьютер (127.0.0.1) или частную сеть клиники.");
				err.code = "KKT_HOST_FORBIDDEN";
				throw err;
			}
		}
	};
	const requireUserDataDir = () => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		if (!userDataDir || typeof userDataDir !== "string" || !userDataDir.trim()) {
			const err = new Error("Каталог настроек приложения недоступен.");
			err.code = "USER_DATA_DIR_UNAVAILABLE";
			throw err;
		}
		return userDataDir;
	};
	const readTrimmedString = (value) => (typeof value === "string" ? value.trim() : "");
	let fallbackStandbyDaemon = null;
	let fallbackStandbyPrimaryUrl = null;
	let fallbackBranchLeaseDaemon = null;
	const resolveStandbyDaemon = (overrides = {}) => {
		const injected = typeof getWarmStandbyDaemon === "function" ? getWarmStandbyDaemon() : null;
		if (injected) return injected;
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : process.cwd();
		const hasExplicitConfig = Boolean(
			overrides.primaryServerUrl ||
				overrides.nodeId ||
				overrides.hmacSecret ||
				overrides.organizationId,
		);
		if (!fallbackStandbyDaemon || hasExplicitConfig) {
			const snapshotPublicKeyPem = readTrimmedString(process.env.DENTE_SNAPSHOT_PUBLIC_KEY_PEM) || undefined;
			const nextPrimaryUrl = overrides.primaryServerUrl || fallbackStandbyPrimaryUrl || null;
			const nodeId =
				readTrimmedString(overrides.nodeId) ||
				readTrimmedString(process.env.DENTE_WARM_STANDBY_NODE_ID) ||
				undefined;
			const hmacSecret =
				readTrimmedString(overrides.hmacSecret) ||
				readTrimmedString(process.env.DENTE_WARM_STANDBY_HMAC_SECRET) ||
				undefined;
			const organizationId =
				readTrimmedString(overrides.organizationId) ||
				readTrimmedString(process.env.DENTE_WARM_STANDBY_ORGANIZATION_ID) ||
				undefined;
			fallbackStandbyPrimaryUrl = nextPrimaryUrl;
			fallbackStandbyDaemon = createWarmLanStandbyDaemon({
				userDataDir,
				primaryServerUrl: nextPrimaryUrl,
				authToken: overrides.authToken || "",
				resourceArbitrator: desktopResourceArbitrator,
				...(snapshotPublicKeyPem ? { snapshotPublicKeyPem } : {}),
				...(nodeId ? { nodeId } : {}),
				...(hmacSecret ? { hmacSecret } : {}),
				...(organizationId ? { organizationId } : {}),
			});
		}
		return fallbackStandbyDaemon;
	};
	const resolveBranchLeaseDaemon = (overrides = {}) => {
		const injected = typeof getBranchLeaseDaemon === "function" ? getBranchLeaseDaemon() : null;
		if (injected) return injected;
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : process.cwd();
		const hasExplicitOverride = Boolean(
			overrides.cloudApiBaseUrl ||
				overrides.clinicId ||
				overrides.deviceId ||
				overrides.authToken ||
				overrides.syncReplicationSecret,
		);
		if (!fallbackBranchLeaseDaemon || hasExplicitOverride) {
			const leasePublicKeyPem = process.env.DENTE_LEASE_SIGNING_PUBLIC_KEY_PEM?.trim() || undefined;
			const resolveBranchAuthToken = () =>
				readTrimmedString(overrides.authToken) ||
				readTrimmedString(process.env.DENTE_SYNC_REPLICATION_TOKEN) ||
				readTrimmedString(process.env.DENTE_STAFF_TOKEN);
			const resolveBranchReplicationSecret = () =>
				readTrimmedString(overrides.syncReplicationSecret) ||
				readTrimmedString(process.env.DENTE_SYNC_REPLICATION_SECRET);
			fallbackBranchLeaseDaemon = createBranchCacheNodeDaemon({
				userDataDir,
				cloudApiBaseUrl: overrides.cloudApiBaseUrl || "",
				clinicId: overrides.clinicId || null,
				deviceId: overrides.deviceId || null,
				legalInn: overrides.legalInn || "",
				authToken: resolveBranchAuthToken,
				syncReplicationSecret: resolveBranchReplicationSecret,
				...(leasePublicKeyPem ? { leasePublicKeyPem } : {}),
			});
		}
		return fallbackBranchLeaseDaemon;
	};

	validatedHandle(
		"dente:list-serial-ports",
		ipcSchemas["dente:list-serial-ports"],
		async () => await getWindowsSerialPorts());
	validatedHandle(
		"dente:list-twain-devices",
		ipcSchemas["dente:list-twain-devices"],
		async () => await getTwainDevices());
	validatedHandle(
		"dente:acquire-twain-image",
		ipcSchemas["dente:acquire-twain-image"],
		async (deviceId) => await acquireTwainImage(deviceId));
	validatedHandle(
		"dente:validate-hot-folder",
		ipcSchemas["dente:validate-hot-folder"],
		async (folderPath) => {
			const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
			const protectedDirs = userDataDir
				? [
						path.join(path.resolve(userDataDir), "pgdata"),
						path.join(path.resolve(userDataDir), "backups"),
					]
				: [];
			if (isProtectedDesktopDataPath(folderPath, protectedDirs)) {
				return {
					valid: false,
					exists: false,
					writable: false,
					error: "Доступ к каталогу базы данных и резервных копий запрещён",
				};
			}
			return await validateHotFolderPath(folderPath);
		});

	validatedHandle(
		"dente:detect-dental-hardware",
		ipcSchemas["dente:detect-dental-hardware"],
		async () => detectInstalledDentalHardware());
	validatedHandle(
		"dente:get-dental-hardware-presets",
		ipcSchemas["dente:get-dental-hardware-presets"],
		async () => DENTAL_HARDWARE_PRESETS);
	const readRegisteredLocalBridges = (userDataDir) => {
		if (!userDataDir) return {};
		const ws = readExistingWorkstationJson(resolveWorkstationFilePath(userDataDir));
		return ws?.localBridges && typeof ws.localBridges === "object" ? ws.localBridges : {};
	};
	const isSamePath = (candidate, expected) => {
		if (typeof candidate !== "string" || typeof expected !== "string" || !candidate.trim() || !expected.trim()) {
			return false;
		}
		const a = path.resolve(candidate.trim());
		const b = path.resolve(expected.trim());
		return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
	};
	const isAllowedWorkstationClinicServerUrl = (rawUrl, existingUrl = null) => {
		if (typeof rawUrl !== "string" || !rawUrl.trim()) return false;
		let parsed;
		try {
			parsed = new URL(rawUrl.trim());
		} catch {
			return false;
		}
		if (parsed.username || parsed.password) return false;
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
		const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
		const normalizedHost = host.startsWith("::ffff:") ? host.slice(7) : host;
		if (
			normalizedHost === "metadata.google.internal" ||
			normalizedHost === "metadata.goog" ||
			/^169\.254\./.test(normalizedHost)
		) {
			return false;
		}
		if (isLoopbackOrPrivateUrl(rawUrl.trim())) return true;
		if (parsed.protocol !== "https:") return false;
		if (
			normalizedHost === "dente.local" ||
			normalizedHost === "clinic.local" ||
			normalizedHost === "dentecrm.ru" ||
			normalizedHost.endsWith(".dentecrm.ru")
		) {
			return true;
		}
		if (existingUrl && typeof existingUrl === "string" && existingUrl.trim()) {
			try {
				return parsed.origin === new URL(existingUrl.trim()).origin;
			} catch {
				return false;
			}
		}
		return false;
	};
	validatedHandle(
		"dente:launch-slida-export",
		ipcSchemas["dente:launch-slida-export"],
		async (params) => {
			const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
			const localBridges = readRegisteredLocalBridges(userDataDir);
			const registeredSifiledb =
				localBridges?.slida?.sifiledbPath || localBridges?.sifiledbPath || null;
			const winDefaultSifiledb =
				process.platform === "win32" ? "C:\\Program Files\\Sirona\\Sidexis4\\sifiledb.ini" : null;
			if (
				params?.sifiledbPath &&
				!isSamePath(params.sifiledbPath, registeredSifiledb) &&
				!isSamePath(params.sifiledbPath, winDefaultSifiledb)
			) {
				return {
					success: false,
					code: "UNTRUSTED_CONFIG_PATH",
					error: "Путь к sifiledb.ini должен быть зарегистрирован в настройках рабочего места.",
					vendor: params?.vendor || "sirona",
				};
			}
			const safeParams = {
				...(params || {}),
				...(!params?.sifiledbPath && registeredSifiledb ? { sifiledbPath: registeredSifiledb } : {}),
			};
			return launchSlidaExport(safeParams, { protectedDirs: resolveProtectedDesktopDirs(userDataDir) });
		});
	validatedHandle(
		"dente:launch-vdds-export",
		ipcSchemas["dente:launch-vdds-export"],
		async (params) => {
			const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
			const localBridges = readRegisteredLocalBridges(userDataDir);
			const registeredMmiIni =
				localBridges?.vdds?.mmiIniPath || localBridges?.mmiIniPath || null;
			const winDefaultMmiIni =
				process.platform === "win32" ? "C:\\Windows\\VDDS_MMI.INI" : null;
			if (
				params?.mmiIniPath &&
				!isSamePath(params.mmiIniPath, registeredMmiIni) &&
				!isSamePath(params.mmiIniPath, winDefaultMmiIni)
			) {
				return {
					success: false,
					code: "UNTRUSTED_CONFIG_PATH",
					error: "Путь к VDDS_MMI.INI должен быть зарегистрирован в настройках рабочего места.",
					systemName: params?.systemName || "DENTE",
					patdatLaunched: false,
				};
			}
			const safeParams = {
				...(params || {}),
				...(!params?.mmiIniPath && registeredMmiIni ? { mmiIniPath: registeredMmiIni } : {}),
			};
			return launchVddsExport(safeParams, { protectedDirs: resolveProtectedDesktopDirs(userDataDir) });
		});
	validatedHandle(
		"dente:launch-cli-bridge",
		ipcSchemas["dente:launch-cli-bridge"],
		async (params) => {
			const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
			return await launchCliBridge(params || {}, {
				protectedDirs: resolveProtectedDesktopDirs(userDataDir),
				...(userDataDir ? { userDataDir } : {}),
			});
		});
	validatedHandle(
		"dente:parse-slida-response",
		ipcSchemas["dente:parse-slida-response"],
		async (content) => parseSlidaResponse(content || ""));
	validatedHandle(
		"dente:parse-vdds-response",
		ipcSchemas["dente:parse-vdds-response"],
		async (content) => parseVddsMediaResponse(content || ""));
	validatedHandle(
		"dente:get-photo-protocol-slots",
		ipcSchemas["dente:get-photo-protocol-slots"],
		async () => DENTAL_PHOTO_PROTOCOL_12);
	validatedHandle(
		"dente:match-photo-protocol-slot",
		ipcSchemas["dente:match-photo-protocol-slot"],
		async (fileName) => matchPhotoProtocolSlot(fileName || ""));
	validatedHandle(
		"dente:parse-hot-folder-metadata",
		ipcSchemas["dente:parse-hot-folder-metadata"],
		async ({ fileName, targetPath } = {}) => {
		return parseHotFolderFilenameMetadata(fileName, targetPath);
	});

	validatedHandle(
		"dente:list-printers",
		ipcSchemas["dente:list-printers"],
		async () => await getSystemPrinters(getMainWindow));
	validatedHandle(
		"dente:print-thermal-label",
		ipcSchemas["dente:print-thermal-label"],
		async (params) => await printThermalLabel(params));
	const getAllowedLabelPrinters = () => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		if (!userDataDir) return [];
		const ws = readExistingWorkstationJson(resolveWorkstationFilePath(userDataDir));
		const p = ws?.peripherals;
		if (!p || typeof p !== "object") return [];
		const lists = [p.labelPrinters, p.printers, p.escposPrinters].filter(Array.isArray);
		const out = [];
		for (const list of lists) {
			for (const item of list) {
				if (typeof item === "string" && item.trim()) {
					out.push(item.trim());
				} else if (item && typeof item === "object" && typeof item.host === "string" && item.host.trim()) {
					out.push({ host: item.host.trim(), port: item.port !== undefined ? Number(item.port) : 9100 });
				}
			}
		}
		return out;
	};
	validatedHandle(
		"dente:print-escpos-receipt",
		ipcSchemas["dente:print-escpos-receipt"],
		async (params) => {
			if (params?.host !== undefined && params?.host !== null && String(params.host).trim() !== "") {
				const targetCheck = validateNetworkPrinterTarget(
					params.host,
					params.port,
					getAllowedLabelPrinters(),
				);
				if (!targetCheck.ok) {
					return {
						success: false,
						code: targetCheck.errorCode,
						errorCode: targetCheck.errorCode,
						error: targetCheck.error,
					};
				}
			}
			return await printEscPosReceipt(params);
		});
	validatedHandle(
		"dente:print-fiscal-receipt-tcp",
		ipcSchemas["dente:print-fiscal-receipt-tcp"],
		async (params) => {
			assertAllowedKktHostIfProvided(params?.host);
			return await printFiscalReceiptTcpSocket(params);
		});
	validatedHandle(
		"dente:check-kkt-status-tcp",
		ipcSchemas["dente:check-kkt-status-tcp"],
		async (params) => {
			assertAllowedKktHostIfProvided(params?.host);
			return await checkKktStatusTcpSocket(params);
		});
	validatedHandle(
		"dente:print-atol10-fiscal-receipt",
		ipcSchemas["dente:print-atol10-fiscal-receipt"],
		async (params) => {
			assertAllowedKktHostIfProvided(params?.host);
			return await printAtol10FiscalReceipt(params);
		});
	validatedHandle(
		"dente:print-shtrih-fiscal-receipt",
		ipcSchemas["dente:print-shtrih-fiscal-receipt"],
		async (params) => {
			assertAllowedKktHostIfProvided(params?.host);
			return await printShtrihMFiscalReceipt(params);
		});
	validatedHandle(
		"dente:print-document-silent",
		ipcSchemas["dente:print-document-silent"],
		async (params) => await printDocumentSilent(params));

	validatedHandle(
		"dente:watch-dicom-folder",
		ipcSchemas["dente:watch-dicom-folder"],
		async ({ folderPath, callbackId } = {}) => {
			const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
			const protectedDirs = userDataDir
				? [
						path.join(path.resolve(userDataDir), "pgdata"),
						path.join(path.resolve(userDataDir), "backups"),
					]
				: [];
			if (isProtectedDesktopDataPath(folderPath, protectedDirs)) {
				return { success: false, error: "Мониторинг каталога базы данных и резервных копий запрещён" };
			}
			return setupDicomFolderWatch(folderPath, callbackId, getMainWindow, { userDataDir });
		});
	validatedHandle(
		"dente:unwatch-dicom-folder",
		ipcSchemas["dente:unwatch-dicom-folder"],
		async ({ folderPath } = {}) => {
		return unwatchDicomFolder(folderPath);
	});
	validatedHandle(
		"dente:start-auto-hardware-watchers",
		ipcSchemas["dente:start-auto-hardware-watchers"],
		async ({ optIn, folders, callbackIdPrefix } = {}) => {
			const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
			const protectedDirs = userDataDir
				? [
						path.join(path.resolve(userDataDir), "pgdata"),
						path.join(path.resolve(userDataDir), "backups"),
					]
				: [];
			return await attachConfiguredHardwareWatchers(folders, getMainWindow, {
				optIn,
				callbackIdPrefix,
				protectedDirs,
				watchOptions: { userDataDir },
			});
		});
	validatedHandle(
		"dente:stop-auto-hardware-watchers",
		ipcSchemas["dente:stop-auto-hardware-watchers"],
		async ({ folders } = {}) => {
			return stopConfiguredHardwareWatchers(folders);
		});
	validatedHandle(
		"dente:drain-pending-watch-events",
		ipcSchemas["dente:drain-pending-watch-events"],
		async (params) => {
			const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
			return drainPendingWatchEvents({
				userDataDir,
				...(params?.maxItems !== undefined ? { maxItems: params.maxItems } : {}),
			});
		});

	validatedHandle(
		"dente:toggle-fullscreen",
		ipcSchemas["dente:toggle-fullscreen"],
		async (flag) => toggleFullScreen(flag));
	validatedHandle(
		"dente:toggle-kiosk",
		ipcSchemas["dente:toggle-kiosk"],
		async (flag) => toggleKioskMode(flag));
	validatedHandle(
		"dente:get-window-state",
		ipcSchemas["dente:get-window-state"],
		async () => getWindowState());
	const resolveJournalEntries = (limit = 200) => {
		const injected = typeof getDiagnosticJournal === "function" ? getDiagnosticJournal() : null;
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		let rawEntries = [];
		if (injected && typeof injected.readEntries === "function") {
			rawEntries = injected.readEntries();
		} else if (injected && typeof injected.snapshot === "function") {
			rawEntries = injected.snapshot();
		} else if (userDataDir) {
			const reader = createJournalRing({ userDataDir, loadExisting: true, flushDelayMs: 60_000 });
			rawEntries = reader.readEntries();
			reader.dispose();
		}
		const safeLimit = Math.max(1, Math.min(200, Number(limit) || 200));
		const sliced = Array.isArray(rawEntries) ? rawEntries.slice(-safeLimit) : [];
		return sliced
			.filter((item) => item && typeof item === "object")
			.map((item) => {
				const scrubbed = sanitizeJournalEntry(item.kind, item.message, item.meta);
				return typeof item.timestampIso === "string" && item.timestampIso
					? { ...scrubbed, timestampIso: item.timestampIso }
					: scrubbed;
			});
	};
	const resolveEffectiveSlotLayout = () => {
		if (typeof getSlotLayout === "function") {
			return getSlotLayout();
		}
		return resolveSlotLayout();
	};

	validatedHandle(
		"dente:get-runtime-graphics-diagnostics",
		ipcSchemas["dente:get-runtime-graphics-diagnostics"],
		async () => {
		if (typeof getRuntimeGraphicsDiagnostics === "function") {
			return await getRuntimeGraphicsDiagnostics();
		}
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return await collectRuntimeGraphicsDiagnostics({
			userDataDir,
			env: process.env,
			recordToJournal: false,
		});
	});
	validatedHandle(
		"dente:get-diagnostic-journal",
		ipcSchemas["dente:get-diagnostic-journal"],
		async (params) => {
		const entries = resolveJournalEntries(params?.limit ?? 200);
		const jsonlText = entries.length > 0 ? `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n` : "";
		return {
			ok: true,
			fileName: DEFAULT_JOURNAL_FILENAME,
			entryCount: entries.length,
			entries,
			jsonlText,
		};
	});

	validatedHandle(
		"dente:get-local-server-status",
		ipcSchemas["dente:get-local-server-status"],
		async () => await getLocalServerStatus());
	validatedHandle(
		"dente:get-loopback-url",
		ipcSchemas["dente:get-loopback-url"],
		async () => ({ loopbackUrl: getLoopbackBaseUrl() }));
	validatedHandle(
		"dente:get-startup-progress",
		ipcSchemas["dente:get-startup-progress"],
		async () => getStartupProgress(),
		// Intentional exception: invoked from the pre-server startup splash (data:text/html)
		// before loopback HTTP starts; strictly read-only non-sensitive progress (z.undefined()).
		{ requireTrustedSender: false });
	validatedHandle(
		"dente:switch-local-database-mode",
		ipcSchemas["dente:switch-local-database-mode"],
		async (mode) => await switchLocalDatabaseMode(mode));

	validatedHandle(
		"dente:get-vault-status",
		ipcSchemas["dente:get-vault-status"],
		async () => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return getVaultStatus({ userDataDir });
	});
	validatedHandle(
		"dente:export-recovery-key",
		ipcSchemas["dente:export-recovery-key"],
		async (options) => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return exportOneTimeRecoveryKey({ ...(options || {}), userDataDir });
	});
	validatedHandle(
		"dente:restore-recovery-key",
		ipcSchemas["dente:restore-recovery-key"],
		async (recoveryInput) => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return restoreClinicEncryptionKeyFromRecovery(recoveryInput, { userDataDir });
	});

	validatedHandle(
		"dente:discover-lan-servers",
		ipcSchemas["dente:discover-lan-servers"],
		async (options) => {
		const servers = await probeLanServersViaUdp(options || {});
		const interfaces = getLocalPhysicalLanAddresses();
		return { servers, interfaces };
	});
	validatedHandle(
		"dente:probe-lan-server",
		ipcSchemas["dente:probe-lan-server"],
		async (baseUrl) => {
			const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
			const caCertPem = getTrustedLanCaPem(userDataDir);
			return await probeClinicDiscoveryEndpoint(baseUrl, 1500, { caCertPem });
		});
	validatedHandle(
		"dente:rediscover-relocated-lan-server",
		ipcSchemas["dente:rediscover-relocated-lan-server"],
		async (options) => {
			const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
			const caCertPem = getTrustedLanCaPem(userDataDir);
			const identity = userDataDir ? await getWorkstationIdentity({ userDataDir }) : null;
			const currentBaseUrl = options?.currentBaseUrl || identity?.clinicServerUrl || null;
			const expectedClinicHexId =
				options?.expectedClinicHexId !== undefined
					? options.expectedClinicHexId
					: (identity?.clinicHexId ?? null);
			const result = await rediscoverRelocatedClinicServer({
				currentBaseUrl,
				expectedClinicHexId,
				caCertPem,
				timeoutMs: options?.timeoutMs ?? 1500,
			});
			if (result.ok && result.relocated && result.activeBaseUrl && userDataDir) {
				await saveWorkstationLocalConfig(
					{
						clinicServerUrl: result.activeBaseUrl,
						...(result.clinicHexId ? { clinicHexId: result.clinicHexId } : {}),
					},
					{ userDataDir },
				);
				const runtimeConfigPath = path.join(path.resolve(userDataDir), "runtime.json");
				writeRuntimeConfig(runtimeConfigPath, {
					clinicServerUrl: result.activeBaseUrl,
				});
				setActiveApiBaseUrl(result.activeBaseUrl);
			}
			return result;
		});

	validatedHandle(
		"dente:run-vault-backup",
		ipcSchemas["dente:run-vault-backup"],
		async (options) => {
			const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
			const wsConfig = userDataDir ? readExistingWorkstationJson(resolveWorkstationFilePath(userDataDir)) : null;
			const nodeRole = wsConfig?.nodeRole || null;
			const vaultSecrets = userDataDir ? getCachedDesktopSecrets(userDataDir) : null;
			const envEncryptionKey = readTrimmedString(process.env.CLINIC_ENCRYPTION_KEY);
			const hasEnvKey = Boolean(envEncryptionKey && envEncryptionKey !== "DUMMY_SAMPLE_KEY_NOT_A_REAL_SECRET");
			if (!vaultSecrets && !hasEnvKey) {
				return {
					success: false,
					mode: "vault",
					code: "VAULT_NOT_INITIALIZED",
					error: "Защищённое хранилище секретов не инициализировано. Выполните запуск локального сервера или разблокируйте хранилище.",
				};
			}
			const trustedActiveBaseUrl = getActiveApiBaseUrl();
			const activeIsLoopback = Boolean(trustedActiveBaseUrl && isStrictLoopbackUrl(trustedActiveBaseUrl));
			if (options?.apiBaseUrl && activeIsLoopback) {
				try {
					if (new URL(options.apiBaseUrl).origin !== new URL(trustedActiveBaseUrl).origin) {
						return {
							success: false,
							mode: "api",
							code: "UNTRUSTED_API_BASE_URL",
							error: "Адрес сервера резервного копирования не совпадает с активным локальным сервером приложения.",
						};
					}
				} catch {
					return {
						success: false,
						mode: "api",
						code: "UNTRUSTED_API_BASE_URL",
						error: "Некорректный адрес сервера резервного копирования.",
					};
				}
			}
			const effectiveApiBaseUrl =
				options?.apiBaseUrl || (activeIsLoopback ? trustedActiveBaseUrl : undefined);
			const safeOptions = {
				...(effectiveApiBaseUrl ? { apiBaseUrl: effectiveApiBaseUrl } : {}),
				...(options?.authToken ? { authToken: options.authToken } : {}),
				caCertPem: () => getTrustedLanCaPem(userDataDir),
				nodeRole,
				...(vaultSecrets ? { vaultSecrets } : {}),
				...(hasEnvKey ? { encryptionKey: envEncryptionKey } : {}),
				requireVaultSecrets: true,
				userDataDir,
			};
			return await runVaultBackupCycle(safeOptions);
		});
	validatedHandle(
		"dente:list-vault-backups",
		ipcSchemas["dente:list-vault-backups"],
		async (options) => {
			const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
			const requestedVaultDir = options?.vaultDir;
			if (requestedVaultDir) {
				if (!userDataDir || typeof userDataDir !== "string" || !userDataDir.trim()) {
					const err = new Error("Доступ к каталогу резервных копий вне папки приложения запрещён.");
					err.code = "ACCESS_DENIED_VAULT_DIR";
					throw err;
				}
				const allowedBackupsRoot = path.join(path.resolve(userDataDir), "backups");
				const verdict = isPathAllowed(requestedVaultDir, [allowedBackupsRoot]);
				if (!verdict.allowed) {
					const err = new Error("Доступ разрешён только к каталогу резервных копий приложения (backups).");
					err.code = "ACCESS_DENIED_VAULT_DIR";
					throw err;
				}
				return await listVaultBackups({ vaultDir: verdict.resolvedPath, userDataDir });
			}
			return await listVaultBackups({ userDataDir });
		});

	validatedHandle(
		"dente:check-for-updates",
		ipcSchemas["dente:check-for-updates"],
		async () => await checkForDesktopUpdates());
	validatedHandle(
		"dente:install-update",
		ipcSchemas["dente:install-update"],
		async () => await installDesktopUpdate());
	validatedHandle(
		"dente:get-update-prefs",
		ipcSchemas["dente:get-update-prefs"],
		async () => readUpdatePrefs(requireUserDataDir()),
		{ requireTrustedSender: true });
	validatedHandle(
		"dente:set-skip-update-version",
		ipcSchemas["dente:set-skip-update-version"],
		async (version) => setSkipUpdateVersion(requireUserDataDir(), version),
		{ requireTrustedSender: true });
	validatedHandle(
		"dente:set-install-update-on-quit",
		ipcSchemas["dente:set-install-update-on-quit"],
		async (enabled) => setInstallUpdateOnQuit(requireUserDataDir(), enabled),
		{ requireTrustedSender: true });
	validatedHandle(
		"dente:get-update-recovery-status",
		ipcSchemas["dente:get-update-recovery-status"],
		async () => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return getLastUpdateRecoveryReport(userDataDir);
	});
	validatedHandle(
		"dente:get-rollback-status",
		ipcSchemas["dente:get-rollback-status"],
		async () => {
		return getManualRollbackStatus(resolveEffectiveSlotLayout());
	});
	validatedHandle(
		"dente:rollback-to-previous-version",
		ipcSchemas["dente:rollback-to-previous-version"],
		async (params) => {
		const safeReason = params?.reason ? scrubSupportText(params.reason).slice(0, 256) : undefined;
		const result = executeManualRollbackToPreviousSlot({
			layout: resolveEffectiveSlotLayout(),
			reason: safeReason,
		});
		const injectedJournal = typeof getDiagnosticJournal === "function" ? getDiagnosticJournal() : null;
		if (injectedJournal && typeof injectedJournal.push === "function") {
			injectedJournal.push(
				"update",
				result.ok
					? "Запланирован ручной возврат к предыдущей версии"
					: "Откат к предыдущей версии недоступен",
				{ ok: result.ok, code: result.ok ? result.status : result.code },
			);
			if (typeof injectedJournal.flushSync === "function") {
				injectedJournal.flushSync();
			}
		}
		if (result.ok && typeof onRollbackCompleted === "function") {
			await onRollbackCompleted(result);
		}
		return result;
	});

	validatedHandle(
		"dente:detect-installed-ct-viewers",
		ipcSchemas["dente:detect-installed-ct-viewers"],
		async () => await detectInstalledCtViewers());
	validatedHandle(
		"dente:launch-external-ct-viewer",
		ipcSchemas["dente:launch-external-ct-viewer"],
		async (params) => {
			const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
			const safeStudyPath = params?.studyPath;
			if (safeStudyPath) {
				const protectedDirs = userDataDir
					? [
							path.join(path.resolve(userDataDir), "pgdata"),
							path.join(path.resolve(userDataDir), "backups"),
						]
					: [];
				if (isProtectedDesktopDataPath(safeStudyPath, protectedDirs)) {
					return {
						success: false,
						error: "Запрещено передавать каталог базы данных во внешний просмотрщик",
					};
				}
			}
			return await launchExternalCtViewer({ ...(params || {}), getLoopbackBaseUrl, getMainWindow });
		});
	validatedHandle(
		"dente:scan-downloads-for-ct",
		ipcSchemas["dente:scan-downloads-for-ct"],
		async (options) => await scanDownloadsForCt(options));
	validatedHandle(
		"dente:open-cbct-popout-window",
		ipcSchemas["dente:open-cbct-popout-window"],
		async (params) => {
		return await openCbctPopoutWindow({ ...(params || {}), getLoopbackBaseUrl, getMainWindow });
	});

	validatedHandle(
		"dente:migration-discover-local-crms",
		ipcSchemas["dente:migration-discover-local-crms"],
		async (options) => {
		return await discoverLocalCrms(options || {});
	});
	validatedHandle(
		"dente:migration-probe-connection",
		ipcSchemas["dente:migration-probe-connection"],
		async (params) => {
		return await probeDatabaseConnection(params || {});
	});
	validatedHandle(
		"dente:migration-restore-bak-localdb",
		ipcSchemas["dente:migration-restore-bak-localdb"],
		async (params) => {
			const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
			const protectedDirs = resolveProtectedDesktopDirs(userDataDir);
			return await restoreBakLocalDb(params || {}, { protectedDirs, userDataDir });
		});
	validatedHandle(
		"dente:migration-extract-to-local-ndjson",
		ipcSchemas["dente:migration-extract-to-local-ndjson"],
		async (params) => {
			const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
			const protectedDirs = resolveProtectedDesktopDirs(userDataDir);
			const wsConfig = userDataDir ? readExistingWorkstationJson(resolveWorkstationFilePath(userDataDir)) : null;
			return await extractToLocalNdjson(params || {}, {
				protectedDirs,
				userDataDir,
				pinnedClinicServerUrl: wsConfig?.clinicServerUrl || null,
			});
		});
	validatedHandle(
		"dente:migration-scan-imaging-root",
		ipcSchemas["dente:migration-scan-imaging-root"],
		async (params) => {
		return await scanImagingRoot(params || {});
	});

	validatedHandle(
		"dente:pick-directory-dialog",
		ipcSchemas["dente:pick-directory-dialog"],
		async (options) => {
		return await pickDirectoryDialog(options || {}, { dialog, getMainWindow });
	});
	validatedHandle(
		"dente:get-workstation-identity",
		ipcSchemas["dente:get-workstation-identity"],
		async () => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return await getWorkstationIdentity({ userDataDir });
	});
	validatedHandle(
		"dente:save-workstation-local-config",
		ipcSchemas["dente:save-workstation-local-config"],
		async (patch) => {
			const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
			const safePatch = patch && typeof patch === "object" ? { ...patch } : {};
			const wsPath = userDataDir ? resolveWorkstationFilePath(userDataDir) : null;
			const runtimeConfigPath = userDataDir ? path.join(path.resolve(userDataDir), "runtime.json") : null;
			const existingWs = wsPath ? readExistingWorkstationJson(wsPath) : null;

			if ("fencingEpoch" in safePatch && safePatch.fencingEpoch !== undefined) {
				const currentEpoch =
					existingWs && Number.isInteger(existingWs.fencingEpoch) && existingWs.fencingEpoch >= 1
						? existingWs.fencingEpoch
						: 1;
				if (safePatch.fencingEpoch !== currentEpoch) {
					return {
						ok: false,
						code: "FENCING_EPOCH_PROTECTED",
						error: "Изменение эпохи узла (fencingEpoch) выполняется только механизмом аварийного переключения.",
					};
				}
			}

			if ("clinicServerUrl" in safePatch && safePatch.clinicServerUrl) {
				if (!isAllowedWorkstationClinicServerUrl(safePatch.clinicServerUrl, existingWs?.clinicServerUrl || null)) {
					return {
						ok: false,
						code: "CLINIC_SERVER_URL_NOT_ALLOWLISTED",
						error: "Указанный адрес сервера клиники не входит в список доверенных адресов (локальная сеть, dente.local или *.dentecrm.ru).",
					};
				}
			}

			if ("nodeRole" in safePatch && safePatch.nodeRole !== null && safePatch.nodeRole !== undefined) {
				if (!ALLOWED_NODE_ROLES.has(safePatch.nodeRole)) {
					return { ok: false, error: "Недопустимая роль рабочего места." };
				}
			}

			const prevWsExists = Boolean(wsPath && fs.existsSync(wsPath));
			const prevWsRaw = prevWsExists ? fs.readFileSync(wsPath) : null;
			const prevRuntimeExists = Boolean(runtimeConfigPath && fs.existsSync(runtimeConfigPath));
			const prevRuntimeRaw = prevRuntimeExists ? fs.readFileSync(runtimeConfigPath) : null;
			const restoreSnapshot = () => {
				try {
					if (wsPath) {
						if (prevWsExists && prevWsRaw !== null) {
							writeBufferDurableSync(wsPath, prevWsRaw, { mode: 0o600 });
						} else if (fs.existsSync(wsPath)) {
							fs.unlinkSync(wsPath);
						}
					}
					if (runtimeConfigPath) {
						if (prevRuntimeExists && prevRuntimeRaw !== null) {
							writeBufferDurableSync(runtimeConfigPath, prevRuntimeRaw, { mode: 0o600 });
						} else if (fs.existsSync(runtimeConfigPath)) {
							fs.unlinkSync(runtimeConfigPath);
						}
					}
				} catch (rollbackErr) {
					logger.error("Failed to roll back workstation/runtime config after error", {
						error: rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr),
					});
				}
			};

			const nextRole =
				"nodeRole" in safePatch ? safePatch.nodeRole || null : existingWs?.nodeRole || null;
			const nextClinicHex =
				"clinicHexId" in safePatch
					? (typeof safePatch.clinicHexId === "string" && safePatch.clinicHexId.trim()
						? safePatch.clinicHexId.trim().toLowerCase()
						: "clinic")
					: (existingWs?.clinicHexId || "clinic");
			const httpsPort = Number(process.env.DENTE_LAN_HTTPS_PORT || 4443);
			let preparedTlsMat = null;
			if (userDataDir && nextRole === "server_host") {
				try {
					preparedTlsMat = ensureClinicLanTlsFiles({
						userDataDir,
						clinicHex: nextClinicHex,
						httpsPort,
					});
				} catch (tlsErr) {
					const tlsErrorMessage = tlsErr instanceof Error ? tlsErr.message : String(tlsErr);
					logger.warn("Proactive LAN TLS bootstrap on server_host switch failed (no config written)", {
						error: tlsErrorMessage,
					});
					return {
						ok: false,
						code: "LAN_TLS_BOOTSTRAP_FAILED",
						error: `Не удалось подготовить локальный TLS-сертификат для работы по сети клиники: ${tlsErrorMessage}`,
					};
				}
			}

			try {
				const saved = await saveWorkstationLocalConfig(safePatch, { userDataDir });
				if (!saved?.ok) {
					restoreSnapshot();
					return saved;
				}
				if (saved.config && userDataDir && runtimeConfigPath) {
					const role = saved.config.nodeRole || null;
					const thinClient = Boolean(role && isThinClientRole(role));
					const nextEngine = thinClient ? "lan_client" : "embedded-postgres";
					const writtenRuntime = writeRuntimeConfig(runtimeConfigPath, {
						nodeRole: role,
						clinicServerUrl: saved.config.clinicServerUrl ?? null,
						engine: nextEngine,
					});
					if (!writtenRuntime) {
						restoreSnapshot();
						return {
							ok: false,
							code: "RUNTIME_CONFIG_WRITE_FAILED",
							error: "Не удалось сохранить конфигурацию запуска (runtime.json). Предыдущие настройки восстановлены.",
						};
					}
					if (thinClient && saved.config.clinicServerUrl) {
						setActiveApiBaseUrl(saved.config.clinicServerUrl);
					} else if (role === "server_host") {
						if (preparedTlsMat?.caCertPem) {
							setTrustedLanCaPem(preparedTlsMat.caCertPem);
						}
						setActiveApiBaseUrl(`https://127.0.0.1:${httpsPort}`);
					} else if (role === "solo_local" || role === "branch_cache") {
						const apiPort = Number(process.env.API_PORT || 4100);
						setActiveApiBaseUrl(`http://127.0.0.1:${apiPort}`);
					}
				}
				return saved;
			} catch (err) {
				restoreSnapshot();
				throw err;
			}
		});
	validatedHandle(
		"dente:detect-local-legacy-crms",
		ipcSchemas["dente:detect-local-legacy-crms"],
		async (options) => {
		return await detectLocalLegacyCrms(options || {});
	});
	validatedHandle(
		"dente:export-recovery-key-sheet",
		ipcSchemas["dente:export-recovery-key-sheet"],
		async (options) => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return exportRecoveryKeySheet(options || {}, { userDataDir });
	});

	validatedHandle(
		"dente:scan-external-ct-media",
		ipcSchemas["dente:scan-external-ct-media"],
		async (params) => {
		return await scanExternalCtMediaDirectory(params?.rootPath, params || {});
	});
	validatedHandle(
		"dente:execute-pos-terminal",
		ipcSchemas["dente:execute-pos-terminal"],
		async (params) => {
			const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
			const posConfig = params?.config || {};
			assertAllowedKktHostIfProvided(posConfig.host);
			return await executePosTerminalCommand(params?.command || params, posConfig, {
				protectedDirs: resolveProtectedDesktopDirs(userDataDir),
			});
		});
	validatedHandle(
		"dente:second-display-get-displays",
		ipcSchemas["dente:second-display-get-displays"],
		async () => getAvailableDisplaysSafe());
	validatedHandle(
		"dente:second-display-update",
		ipcSchemas["dente:second-display-update"],
		async (params) => {
		if (params?.reset) {
			return resetSecondDisplayToIdle(params.clinicBrandTitle);
		}
		return updateSecondDisplayScene(params?.scene || params || {}, { patientId: params?.patientId });
	});
	validatedHandle(
		"dente:second-display-get-state",
		ipcSchemas["dente:second-display-get-state"],
		async () => getSecondDisplayScene());
	validatedHandle(
		"dente:run-self-healing",
		ipcSchemas["dente:run-self-healing"],
		async (params) => {
		const context = params?.context || {};
		const deps = {};
		if (context.kktHost && context.kktPort) {
			assertAllowedKktHostIfProvided(context.kktHost);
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
	validatedHandle(
		"dente:build-support-bundle",
		ipcSchemas["dente:build-support-bundle"],
		async (params) => {
		const journalEntries = resolveJournalEntries(200);
		const journalText =
			journalEntries.length > 0
				? `${journalEntries.map((entry) => JSON.stringify(entry)).join("\n")}\n`
				: undefined;
		const buf = await buildAnonymizedSupportBundleBuffer({
			...(params || {}),
			...(journalText ? { journalText } : {}),
		});
		if (buf.length > MAX_SUPPORT_BUNDLE_INLINE_BYTES) {
			const tempFilePath = path.join(
				os.tmpdir(),
				`dente-diag-${Date.now()}-${crypto.randomBytes(4).toString("hex")}.zip`,
			);
			await fs.promises.writeFile(tempFilePath, buf, { mode: 0o600 });
			logger.warn("Support bundle exceeded inline IPC limit; spilled to temp file", {
				sizeBytes: buf.length,
				maxInlineBytes: MAX_SUPPORT_BUNDLE_INLINE_BYTES,
				filePath: tempFilePath,
			});
			return {
				zipBase64: "",
				filePath: tempFilePath,
				sizeBytes: buf.length,
				truncated: true,
				filename: "dente-diag.zip",
			};
		}
		return {
			zipBase64: buf.toString("base64"),
			sizeBytes: buf.length,
			filename: "dente-diag.zip",
		};
	});
	validatedHandle(
		"dente:save-sealed-ai-key",
		ipcSchemas["dente:save-sealed-ai-key"],
		async (params) => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return saveSealedAiProviderKey(params || {}, {
			userDataDir,
			safeStorage,
			cryptoBackend,
		});
	});
	validatedHandle(
		"dente:delete-sealed-ai-key",
		ipcSchemas["dente:delete-sealed-ai-key"],
		async (providerId) => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return deleteSealedAiProviderKey(providerId, {
			userDataDir,
			safeStorage,
			cryptoBackend,
		});
	});
	validatedHandle(
		"dente:get-sealed-ai-keys-status",
		ipcSchemas["dente:get-sealed-ai-keys-status"],
		async () => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return getSealedAiProviderKeyStatuses({
			userDataDir,
			safeStorage,
			cryptoBackend,
		});
	});
	validatedHandle(
		"dente:get-stt-storage-info",
		ipcSchemas["dente:get-stt-storage-info"],
		async () => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : undefined;
		return {
			storageRootPath: resolveDesktopSttModelsDir(userDataDir),
			excludedFromBackup: true,
		};
	});
	validatedHandle(
		"dente:trigger-ai-manifest-sync",
		ipcSchemas["dente:trigger-ai-manifest-sync"],
		async (params) => {
		const loopbackUrl = params?.loopbackUrl || getLoopbackBaseUrl();
		return await triggerLoopbackManifestSync({
			loopbackUrl,
			authToken: params?.authToken,
			clinicToken: params?.clinicToken,
		});
	});
	validatedHandle(
		"dente:get-boot-slot-state",
		ipcSchemas["dente:get-boot-slot-state"],
		async () => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : process.cwd();
		const statePath = path.join(userDataDir, BOOT_SLOT_STATE_FILENAME);
		return initOrReadBootSlotState(statePath, resolveDesktopAppVersion());
	});
	validatedHandle(
		"dente:evaluate-upgrade-safety-gate",
		ipcSchemas["dente:evaluate-upgrade-safety-gate"],
		async (params) => {
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : process.cwd();
		const statePath = path.join(userDataDir, BOOT_SLOT_STATE_FILENAME);
		const bootState = initOrReadBootSlotState(statePath, resolveDesktopAppVersion());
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
			bootStateCorrupted: Boolean(bootState.stateCorrupted),
		});
	});
	validatedHandle(
		"dente:acquire-resource-lease",
		ipcSchemas["dente:acquire-resource-lease"],
		async (params) => {
		return desktopResourceArbitrator.acquire({
			workload: String(params?.workload || "cbct_slicer"),
			holderId: String(params?.holderId || "renderer"),
			requestedRamMb: Number(params?.requestedRamMb || 32),
			ttlMs: Number(params?.ttlMs || 30_000),
		});
	});
	validatedHandle(
		"dente:ensure-lan-tls",
		ipcSchemas["dente:ensure-lan-tls"],
		async (params) => {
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
	validatedHandle(
		"dente:trust-lan-ca",
		ipcSchemas["dente:trust-lan-ca"],
		async (params) => {
		const expectedFp =
			typeof params?.expectedFingerprintSha256 === "string"
				? params.expectedFingerprintSha256.trim().toLowerCase()
				: "";
		if (!/^[a-f0-9]{64}$/.test(expectedFp)) {
			return {
				ok: false,
				code: "CA_FINGERPRINT_REQUIRED",
				error: "Требуется 64-символьный SHA-256 отпечаток корневого сертификата клиники.",
			};
		}
		const userDataDir = typeof getUserDataDir === "function" ? getUserDataDir() : process.cwd();
		const res = saveTrustedLanCaCert({
			userDataDir,
			caCertPem: params.caCertPem,
			expectedFingerprintSha256: expectedFp,
		});
		if (res.ok) {
			setTrustedLanCaPem(res.caCertPem);
		}
		return res;
	});
	validatedHandle(
		"dente:warm-standby-status",
		ipcSchemas["dente:warm-standby-status"],
		async () => {
		return resolveStandbyDaemon().getStatus();
	});
	validatedHandle(
		"dente:warm-standby-sync-now",
		ipcSchemas["dente:warm-standby-sync-now"],
		async (params) => {
		return await resolveStandbyDaemon(params || {}).syncOnce(params || {});
	});
	validatedHandle(
		"dente:warm-standby-promote",
		ipcSchemas["dente:warm-standby-promote"],
		async (params) => {
		return await resolveStandbyDaemon(params || {}).promoteToMainHost(params || {});
	});
	validatedHandle(
		"dente:branch-lease-status",
		ipcSchemas["dente:branch-lease-status"],
		async () => {
		return resolveBranchLeaseDaemon().getLeaseStatus();
	});
	validatedHandle(
		"dente:branch-lease-refresh",
		ipcSchemas["dente:branch-lease-refresh"],
		async (params) => {
		return await resolveBranchLeaseDaemon(params || {}).refreshLease(params || {});
	});
	validatedHandle(
		"dente:branch-lease-settle",
		ipcSchemas["dente:branch-lease-settle"],
		async (params) => {
		return await resolveBranchLeaseDaemon(params || {}).settlePendingOnReconnect(params || {});
	});
}

module.exports = {
	MAX_SUPPORT_BUNDLE_INLINE_BYTES,
	registerIpcHandlers,
};
