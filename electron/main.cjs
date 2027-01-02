/**
 * DENTE Dental CRM — Electron Main Process Entrypoint (Wave B6)
 *
 * Lifecycle, GPU crash-loop fallback, single-instance lock, DPAPI secret vault,
 * PG18 + API supervision with startup progress, atomic update verification, and IPC exports.
 */

const path = require("node:path");
const {
	getAllowedStudyRoots,
	isPathAllowed,
	parseProtocolViewerParams,
} = require("./src/pathGuard.cjs");
const { configureDesktopLogFile, createDesktopLogger } = require("./src/desktopLogger.cjs");
const { createJournalRing } = require("./src/diagnostics/journalRing.cjs");
const { collectRuntimeGraphicsDiagnostics } = require("./src/diagnostics/graphicsDiagnostics.cjs");
const {
	exportOneTimeRecoveryKey,
	getCachedDesktopSecrets,
	getVaultStatus,
	loadOrCreateDesktopSecrets,
	restoreClinicEncryptionKeyFromRecovery,
} = require("./src/desktopSecretVault.cjs");
const {
	createOnlineManifestSyncWatcher,
} = require("./src/aiSecretsAndConnectivityBridge.cjs");
const {
	startLoopbackHttpServer, stopLoopbackHttpServer, getLoopbackBaseUrl,
	probePostgresTcpSocket, getLocalServerStatus, switchLocalDatabaseMode, stopManagedServices,
	ensureEmbeddedBackendStarted, setStartupProgressListener, getStartupProgress,
	getTrustedLanCaPem, readRuntimeConfig, resolveDesktopAppVersion: resolveDesktopAppVersionBase,
} = require("./src/embeddedServerSupervisor.cjs");
const { verifyCertificateAgainstTrustedCa } = require("./src/lanTlsAndDiscovery.cjs");
const {
	checkKktStatusTcpSocket, printFiscalReceiptTcpSocket, printAtol10FiscalReceipt, printShtrihMFiscalReceipt,
} = require("./src/kktHardwareDriver.cjs");
const {
	getWindowsSerialPorts, getSystemPrinters, printThermalLabel, printDocumentSilent, printEscPosReceipt,
} = require("./src/printerAndSerialBridge.cjs");
const {
	getTwainDevices, acquireTwainImage, validateHotFolderPath,
	setupDicomFolderWatch: setupDicomWatchCore, unwatchDicomFolder, closeAllWatchers,
	getActiveWatchFolders, attachConfiguredHardwareWatchers, stopConfiguredHardwareWatchers,
	setupAutoHardwareWatchers: setupAutoWatchersCore,
} = require("./src/twainWiaScannerBridge.cjs");
const {
	DENTAL_HARDWARE_PRESETS, DENTAL_PHOTO_PROTOCOL_12, detectHardwareVendorFromPath, matchPhotoProtocolSlot,
	parseHotFolderFilenameMetadata, parseDicomFilenameMetadata, detectInstalledDentalHardware,
} = require("./src/dentalHardwareCatalog.cjs");
const {
	VENDOR_CLI_TEMPLATES, launchSlidaExport, parseSlidaIniResponse, parseSlidaXmlResponse,
	parseSlidaResponse, generateVddsMediaContent, parseVddsMediaResponse, launchVddsExport,
	getVendorCliTemplate, formatCommandLineBridge, launchCliBridge,
} = require("./src/imagingExchangeProtocols.cjs");
const {
	KNOWN_CT_VIEWER_CANDIDATES, getWindowsDcmAssociation, detectInstalledCtViewers, extractCtZipForExternalViewer,
	cleanupStaleCtTempDirs, buildVendorCtCliArgs, launchExternalCtViewer, extractPatientHint, detectCtModality, scanDownloadsForCt,
	openCbctPopoutWindow,
} = require("./src/ctViewerBridge.cjs");
const {
	DEFAULT_LAN_BEACON_PORT, isPrivateIpv4, getLocalPhysicalLanAddresses,
	resolveConfiguredClinicServerUrl, probeClinicDiscoveryEndpoint, probeLanServersViaUdp,
} = require("./src/lanBeaconDesktopBridge.cjs");
const {
	resolveVaultDirectory, listVaultBackups, pruneVaultBackups,
	runPgDumpStreamBackup, runVaultBackupCycle, createAutoBackupScheduler,
	triggerOffsiteBackupAndDeltaPush, isMasterOffsiteBackupRole,
} = require("./src/autoBackupVaultRunner.cjs");
const { registerIpcHandlers } = require("./src/ipcHandlers.cjs");
const { collectHttpOrigins } = require("./src/ipcValidation.cjs");
const {
	detectLocalLegacyCrms,
	exportRecoveryKeySheet,
	getWorkstationIdentity,
	pickDirectoryDialog,
	saveWorkstationLocalConfig,
} = require("./src/workstationIdentityBridge.cjs");
const { createWarmLanStandbyDaemon } = require("./src/daemons/warmLanStandbyDaemon.cjs");
const { createBranchCacheNodeDaemon } = require("./src/daemons/branchCacheNodeDaemon.cjs");
const { DiskSpaceSentinel } = require("./src/diskSpaceSentinel.cjs");
const { sharedProcessJobGuard } = require("./src/processJobObjectGuard.cjs");
const lifecycle = require("./src/windowLifecycleAndUpdater.cjs");

const logger = createDesktopLogger("DesktopMain");

let electron = null;
try {
	electron = require("electron");
} catch (err) {
	logger.debug("Running outside Electron runtime (Node test/packaging harness)", {
		error: err instanceof Error ? err.message : String(err),
	});
}

const app = electron?.app;
const BrowserWindow = electron?.BrowserWindow;
const ipcMain = electron?.ipcMain;
const session = electron?.session;
const dialog = electron?.dialog;
const shell = electron?.shell;

let mainWindow = null;
let backupScheduler = null;
let manifestWatcher = null;
let warmStandbyDaemon = null;
let branchLeaseDaemon = null;
let diskSentinel = null;
let diagnosticJournal = null;
let lastGraphicsDiagnostics = null;
let updateTimer = null;
let externalQuitAndInstallTriggered = false;
const ALLOWED_EXTERNAL_NAV_PROTOCOLS = new Set(["tel:", "mailto:", "https:"]);

function withBoundedTimeout(promise, timeoutMs, label, log = logger) {
	const safeMs = Math.max(50, Number(timeoutMs) || 10_000);
	let timer = null;
	const timeoutPromise = new Promise((resolve) => {
		timer = setTimeout(() => {
			log.warn(`Shutdown step timed out after ${safeMs}ms: ${label}`);
			resolve({ timedOut: true, label });
		}, safeMs);
		if (typeof timer.unref === "function") timer.unref();
	});
	return Promise.race([
		Promise.resolve(promise)
			.then((value) => ({ timedOut: false, value }))
			.catch((err) => {
				log.warn(`Shutdown step failed: ${label}`, {
					error: err instanceof Error ? err.message : String(err),
				});
				return { timedOut: false, error: err };
			})
			.finally(() => {
				if (timer) clearTimeout(timer);
			}),
		timeoutPromise,
	]);
}

function handleWillNavigateUrl(rawUrl, { allowedOrigins, openExternalFn, log = logger } = {}) {
	if (!rawUrl || typeof rawUrl !== "string") {
		return { allowed: false, action: "blocked_invalid" };
	}
	let parsed;
	try {
		parsed = new URL(rawUrl.trim());
	} catch (err) {
		log.warn("Blocked unparseable renderer navigation URL", {
			error: err instanceof Error ? err.message : String(err),
		});
		return { allowed: false, action: "blocked_unparseable" };
	}
	if (allowedOrigins && allowedOrigins.has(parsed.origin)) {
		return { allowed: false, action: "ignored_same_origin" };
	}
	if (!ALLOWED_EXTERNAL_NAV_PROTOCOLS.has(parsed.protocol)) {
		log.warn("Blocked renderer navigation to disallowed scheme", {
			protocol: parsed.protocol,
		});
		return { allowed: false, action: "blocked_scheme", protocol: parsed.protocol };
	}
	if (parsed.protocol === "https:" && (parsed.username || parsed.password)) {
		log.warn("Blocked external https navigation containing embedded credentials");
		return { allowed: false, action: "blocked_credentials" };
	}
	const opener = typeof openExternalFn === "function" ? openExternalFn : shell?.openExternal?.bind(shell);
	if (typeof opener !== "function") {
		log.warn("External shell.openExternal unavailable for allowed navigation", {
			protocol: parsed.protocol,
		});
		return { allowed: false, action: "opener_unavailable", protocol: parsed.protocol };
	}
	void Promise.resolve(opener(parsed.href)).catch((err) => {
		log.warn("Failed to open external navigation URL in system browser/app", {
			protocol: parsed.protocol,
			error: err instanceof Error ? err.message : String(err),
		});
	});
	return { allowed: false, action: "opened_external", protocol: parsed.protocol };
}

/**
 * Single idempotent shutdown coordinator guaranteeing:
 * deferredUpdate (while PG18/API are still running) -> closeAllWatchers ->
 * stopAllBackgroundHandles -> stopManagedServices -> cleanupTemp -> disposeJournal -> exit.
 * Every async step is bounded by timeout so quit never hangs on a stalled PG18/backup.
 */
function createLifecycleCoordinator({
	appRef = app,
	runDeferredUpdateFn = async () => ({ quitAndInstallTriggered: false }),
	closeAllWatchersFn = closeAllWatchers,
	stopAllBackgroundHandlesFn = () => {},
	stopManagedServicesFn = stopManagedServices,
	cleanupTempDirsFn = () => cleanupStaleCtTempDirs({ includeActiveClosed: true }),
	disposeJournalFn = () => {
		if (diagnosticJournal) diagnosticJournal.dispose();
	},
	recordJournalFn = recordJournalEvent,
	deferredUpdateTimeoutMs = 15_000,
	stopServicesTimeoutMs = 10_000,
	cleanupTimeoutMs = 3_000,
	log = logger,
} = {}) {
	let shuttingDown = false;
	let shutdownComplete = false;
	let shutdownPromise = null;
	let quitAndInstallTriggered = false;

	const runStepSync = (label, fn) => {
		try {
			fn();
		} catch (err) {
			log.warn(`Shutdown step threw: ${label}`, {
				error: err instanceof Error ? err.message : String(err),
			});
		}
	};

	const shutdownOnce = ({ trigger = "quit", skipDeferredUpdate = false } = {}) => {
		if (shutdownPromise) return shutdownPromise;
		shuttingDown = true;

		shutdownPromise = (async () => {
			recordJournalFn("lifecycle", `Завершение работы приложения (${trigger})`, { trigger }, { sync: true });

			if (!skipDeferredUpdate && typeof runDeferredUpdateFn === "function") {
				const updateOutcome = await withBoundedTimeout(
					runDeferredUpdateFn(),
					deferredUpdateTimeoutMs,
					"deferredUpdate",
					log,
				);
				if (!updateOutcome.timedOut && updateOutcome.value?.quitAndInstallTriggered) {
					quitAndInstallTriggered = true;
				}
			}

			runStepSync("closeAllWatchers", closeAllWatchersFn);
			runStepSync("stopAllBackgroundHandles", stopAllBackgroundHandlesFn);
			await withBoundedTimeout(stopManagedServicesFn(), stopServicesTimeoutMs, "stopManagedServices", log);
			await withBoundedTimeout(cleanupTempDirsFn(), cleanupTimeoutMs, "cleanupTempDirs", log);
			runStepSync("disposeJournal", disposeJournalFn);

			shutdownComplete = true;
			if (!quitAndInstallTriggered && appRef && typeof appRef.quit === "function") {
				appRef.quit();
			}
			return { completed: true, trigger, quitAndInstallTriggered };
		})();

		return shutdownPromise;
	};

	return {
		isShuttingDown: () => shuttingDown,
		isShutdownComplete: () => shutdownComplete,
		shouldStartBackgroundServices: (win) => !shuttingDown && Boolean(win) && !win.isDestroyed?.(),
		shutdownOnce,
		requestShuttingDown: () => {
			shuttingDown = true;
		},
	};
}

let pendingDesktopUpdateVersion = null;
let deferredUpdateReady = false;
let activeLifecycleCoordinator = null;

function initializeDesktopPidGuard({ userDataDir, jobGuard = sharedProcessJobGuard, log = logger } = {}) {
	if (!userDataDir || !jobGuard || typeof jobGuard.cleanupStalePidFiles !== "function") {
		return { scanned: 0, removed: 0, reapedPids: [] };
	}
	try {
		if (!jobGuard.pidDir) {
			jobGuard.pidDir = path.join(path.resolve(userDataDir), "pids");
		}
		const result = jobGuard.cleanupStalePidFiles({ reapOrphans: false });
		if (result.removed > 0) {
			log.info("Removed stale desktop PID files on startup", result);
		}
		return result;
	} catch (err) {
		const error = err instanceof Error ? err.message : String(err);
		log.warn("Stale desktop PID cleanup failed during startup", { userDataDir, error });
		return { scanned: 0, removed: 0, reapedPids: [], error };
	}
}

function startRoleBasedBackgroundServices({
	userDataDir,
	wsIdentity,
	getLoopbackBaseUrlFn = getLoopbackBaseUrl,
	getCachedSecretsFn = getCachedDesktopSecrets,
	resolveClinicServerUrlFn = resolveConfiguredClinicServerUrl,
	env = process.env,
	diskSentinelOptions = {},
	createDiskSentinelFn = (opts) => new DiskSpaceSentinel(opts),
	createWarmStandbyFn = createWarmLanStandbyDaemon,
	createBranchCacheFn = createBranchCacheNodeDaemon,
	createBackupSchedulerFn = createAutoBackupScheduler,
	createManifestWatcherFn = createOnlineManifestSyncWatcher,
	triggerOffsiteBackupFn = triggerOffsiteBackupAndDeltaPush,
	onDiskTransition = null,
	onNetworkRecovered = null,
	log = logger,
} = {}) {
	const nodeRole = wsIdentity?.nodeRole || null;
	const handles = {
		diskSentinel: null,
		warmStandbyDaemon: null,
		branchLeaseDaemon: null,
		backupScheduler: null,
		manifestWatcher: null,
	};

	if (userDataDir) {
		const sentinel = createDiskSentinelFn({ targetDir: userDataDir, ...diskSentinelOptions });
		if (sentinel && typeof sentinel.subscribe === "function") {
			sentinel.subscribe((snapshot) => {
				if (typeof onDiskTransition === "function") {
					onDiskTransition(snapshot);
				} else if (snapshot?.level === "warning" || snapshot?.level === "critical") {
					recordJournalEvent(
						"disk",
						snapshot.reason || `Уровень свободного места: ${snapshot.level}`,
						{ level: snapshot.level, freeGb: snapshot.freeGb, pauseHeavyTasks: Boolean(snapshot.pauseHeavyTasks) },
						{ sync: snapshot.level === "critical" },
					);
				}
			});
		}
		if (sentinel && typeof sentinel.checkNow === "function") {
			void sentinel.checkNow().catch((err) => {
				log.warn("Initial DiskSpaceSentinel probe failed", {
					error: err instanceof Error ? err.message : String(err),
				});
			});
		}
		if (sentinel && typeof sentinel.start === "function") {
			sentinel.start();
		}
		handles.diskSentinel = sentinel;
	}

	if (nodeRole === "warm_standby" && userDataDir) {
		const snapshotPublicKeyPem = env.DENTE_SNAPSHOT_PUBLIC_KEY_PEM?.trim() || undefined;
		const standbyNodeId =
			env.DENTE_WARM_STANDBY_NODE_ID?.trim() ||
			wsIdentity.workstationId ||
			wsIdentity.deviceFingerprint ||
			undefined;
		const hmacSecret = env.DENTE_WARM_STANDBY_HMAC_SECRET?.trim() || undefined;
		const organizationId = env.DENTE_WARM_STANDBY_ORGANIZATION_ID?.trim() || undefined;
		const standby = createWarmStandbyFn({
			userDataDir,
			primaryServerUrl: () => wsIdentity.clinicServerUrl || resolveClinicServerUrlFn(),
			nodeId: standbyNodeId,
			diskSentinel: handles.diskSentinel,
			...(snapshotPublicKeyPem ? { snapshotPublicKeyPem } : {}),
			...(hmacSecret ? { hmacSecret } : {}),
			...(organizationId ? { organizationId } : {}),
			authToken: () => env.DENTE_STAFF_TOKEN || getCachedSecretsFn(userDataDir)?.vaultServiceToken || "",
		});
		standby.start();
		handles.warmStandbyDaemon = standby;
	}

	if (nodeRole === "branch_cache" && userDataDir) {
		const leasePublicKeyPem = env.DENTE_LEASE_SIGNING_PUBLIC_KEY_PEM?.trim() || undefined;
		const branchNode = createBranchCacheFn({
			userDataDir,
			cloudApiBaseUrl: () => wsIdentity.clinicServerUrl || env.DENTE_CLOUD_API_URL || "",
			clinicId: wsIdentity.clinicId,
			deviceId: wsIdentity.deviceFingerprint,
			authToken: () =>
				env.DENTE_SYNC_REPLICATION_TOKEN?.trim() ||
				env.DENTE_STAFF_TOKEN?.trim() ||
				getCachedSecretsFn(userDataDir)?.syncReplicationToken ||
				getCachedSecretsFn(userDataDir)?.vaultServiceToken ||
				"",
			syncReplicationSecret: () =>
				env.DENTE_SYNC_REPLICATION_SECRET?.trim() ||
				getCachedSecretsFn(userDataDir)?.syncReplicationSecret ||
				"",
			...(leasePublicKeyPem ? { leasePublicKeyPem } : {}),
		});
		branchNode.start();
		handles.branchLeaseDaemon = branchNode;
	}

	const masterNodeId =
		wsIdentity?.workstationId || wsIdentity?.deviceFingerprint || undefined;
	const resolveBackupToken = () =>
		env.DENTE_VAULT_AUTH_TOKEN ||
		env.DENTE_STAFF_TOKEN ||
		getCachedSecretsFn(userDataDir)?.vaultServiceToken ||
		"";

	if (nodeRole === "solo_local" || nodeRole === "server_host") {
		const scheduler = createBackupSchedulerFn({
			userDataDir,
			nodeRole,
			nodeId: masterNodeId,
			apiBaseUrl: () => getLoopbackBaseUrlFn(),
			authToken: resolveBackupToken,
			caCertPem: () => getTrustedLanCaPem(userDataDir),
			requireVaultSecrets: true,
			encryptionKey: () =>
				getCachedSecretsFn(userDataDir)?.clinicEncryptionKey ||
				env.CLINIC_ENCRYPTION_KEY ||
				"",
			pgPassword: () =>
				getCachedSecretsFn(userDataDir)?.pgPassword ||
				env.DENTE_PG_PASSWORD ||
				"",
			onBackupAlert: (alert) => {
				recordJournalEvent(
					"backup",
					alert?.messageRu || "Предупреждение службы резервного копирования",
					{
						kind: alert?.kind || "backup_alert",
						status: alert?.status ?? null,
						consecutiveFailures: alert?.consecutiveFailures ?? null,
					},
					{ sync: alert?.kind === "offsite_auth_failed" },
				);
				broadcastToRenderer("dente:backup-alert", alert);
			},
		});
		scheduler.start();
		handles.backupScheduler = scheduler;
	}

	if (typeof createManifestWatcherFn === "function") {
		const runMasterOffsiteOnWanRecovered = async () => {
			if (!isMasterOffsiteBackupRole(nodeRole)) return;
			try {
				await triggerOffsiteBackupFn({
					nodeRole,
					nodeId: masterNodeId,
					userDataDir,
					apiBaseUrl: () => getLoopbackBaseUrlFn(),
					authToken: resolveBackupToken,
					caCertPem: () => getTrustedLanCaPem(userDataDir),
					mode: "both",
				});
			} catch (offsiteErr) {
				log.warn("Master offsite backup/delta catch-up after WAN recovery failed", {
					nodeRole,
					error: offsiteErr instanceof Error ? offsiteErr.message : String(offsiteErr),
				});
			}
		};

		const watcher = createManifestWatcherFn({
			onWanRecovered: runMasterOffsiteOnWanRecovered,
			onOnlineRecovered:
				typeof onNetworkRecovered === "function"
					? () => onNetworkRecovered(handles)
					: async () => {
							broadcastToRenderer("dente:network-online-recovered", {
								recoveredAt: new Date().toISOString(),
							});
							if (handles.branchLeaseDaemon && typeof handles.branchLeaseDaemon.onWanRecovered === "function") {
								void handles.branchLeaseDaemon.onWanRecovered();
							}
							const staffToken = env.DENTE_STAFF_TOKEN?.trim();
							if (!staffToken) {
								return { synced: true, deferredToRenderer: true };
							}
							const { triggerLoopbackManifestSync } = require("./src/aiSecretsAndConnectivityBridge.cjs");
							return triggerLoopbackManifestSync({
								loopbackUrl: getLoopbackBaseUrlFn(),
								authToken: staffToken,
							});
						},
		});
		watcher.start();
		handles.manifestWatcher = watcher;
	}

	return handles;
}

function stopDesktopBackgroundServices(handles, log = logger) {
	if (!handles || typeof handles !== "object") return { stopped: [] };
	const stopped = [];
	const serviceNames = [
		"diskSentinel",
		"backupScheduler",
		"manifestWatcher",
		"warmStandbyDaemon",
		"branchLeaseDaemon",
	];
	for (const name of serviceNames) {
		const instance = handles[name];
		if (!instance) continue;
		handles[name] = null;
		try {
			if (typeof instance.stop === "function") {
				instance.stop();
				stopped.push(name);
			}
		} catch (err) {
			log.warn(`Failed to stop desktop background service: ${name}`, {
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}
	return { stopped };
}

function recordJournalEvent(kind, message, meta, { sync = false } = {}) {
	if (!diagnosticJournal) return;
	diagnosticJournal.push(kind, message, meta);
	if (sync) diagnosticJournal.flushSync();
}

async function getRuntimeGraphicsDiagnostics({ refresh = false } = {}) {
	if (!refresh && lastGraphicsDiagnostics) {
		return lastGraphicsDiagnostics;
	}
	lastGraphicsDiagnostics = await collectRuntimeGraphicsDiagnostics({
		app,
		userDataDir: getUserDataDir(),
		env: process.env,
		journal: diagnosticJournal,
		recordToJournal: true,
	});
	return lastGraphicsDiagnostics;
}

function getMainWindow() {
	return mainWindow;
}

function resolveDesktopAppVersion() {
	return resolveDesktopAppVersionBase(app);
}

function getUserDataDir() {
	if (process.env.DENTE_USER_DATA_DIR && process.env.DENTE_USER_DATA_DIR.trim()) {
		return path.resolve(process.env.DENTE_USER_DATA_DIR.trim());
	}
	try {
		return app?.getPath ? app.getPath("userData") : null;
	} catch (err) {
		logger.debug("app.getPath(userData) unavailable", { error: err instanceof Error ? err.message : String(err) });
		return null;
	}
}

function broadcastToRenderer(channel, payload) {
	if (mainWindow && !mainWindow.isDestroyed?.() && mainWindow.webContents) {
		mainWindow.webContents.send(channel, payload);
	}
}

const checkForDesktopUpdates = async () => {
	const info = await lifecycle.checkForDesktopUpdates(app);
	if (info?.updateAvailable && typeof info.latestVersion === "string" && info.latestVersion.trim()) {
		pendingDesktopUpdateVersion = info.latestVersion.trim();
	} else if (info && !info.error && !info.updateAvailable) {
		pendingDesktopUpdateVersion = null;
		deferredUpdateReady = false;
	}
	return info;
};

const installDesktopUpdate = async (options = {}) => {
	const userDataDir = getUserDataDir();
	const prefs = lifecycle.readUpdatePrefs(userDataDir);
	const secrets = getCachedDesktopSecrets(userDataDir);
	const localStatus = getLoopbackBaseUrl();
	const effectiveInstallOnQuit =
		typeof options.installOnQuit === "boolean" ? options.installOnQuit : prefs.installOnQuit;
	const targetVersion =
		typeof options.targetVersion === "string" && options.targetVersion.trim()
			? options.targetVersion.trim()
			: pendingDesktopUpdateVersion || "next";
	const result = await lifecycle.installDesktopUpdate({
		app,
		userDataDir,
		pgDataDir: userDataDir ? path.join(userDataDir, "pgdata") : null,
		targetVersion,
		installOnQuit: effectiveInstallOnQuit,
		strictActiveOpsGate: options.strictActiveOpsGate !== false,
		apiBaseUrl: process.env.DENTE_API_URL || (localStatus ? `${localStatus}` : undefined),
		authToken: process.env.DENTE_VAULT_AUTH_TOKEN || process.env.DENTE_STAFF_TOKEN || secrets?.vaultServiceToken || "",
		encryptionKey: secrets?.clinicEncryptionKey || process.env.CLINIC_ENCRYPTION_KEY,
		pgPassword: secrets?.pgPassword || process.env.DENTE_PG_PASSWORD,
	});
	if (result?.success && result.installOnQuit === true) {
		deferredUpdateReady = true;
	} else if (result?.success && result.quitAndInstallTriggered === true) {
		deferredUpdateReady = false;
		pendingDesktopUpdateVersion = null;
		externalQuitAndInstallTriggered = true;
	}
	return result;
};

/**
 * Idempotent `before-quit` handler that executes a deferred update only when
 * `installOnQuit` is enabled and a non-skipped update is pending/prepared.
 * Never shows modal dialogs or UAC prompts on failure and never blocks `app.quit()`.
 */
function createBeforeQuitUpdateHandler({
	appRef = app,
	getUserDataDirFn = getUserDataDir,
	readUpdatePrefsFn = lifecycle.readUpdatePrefs,
	getPendingUpdateVersionFn = () => pendingDesktopUpdateVersion,
	isDeferredUpdateReadyFn = () => deferredUpdateReady,
	installNowFn = (targetVersion) => installDesktopUpdate({ installOnQuit: false, targetVersion }),
	onFinalizeQuitFn = () => {},
	recordJournalFn = recordJournalEvent,
	log = logger,
} = {}) {
	let installAttempted = false;
	let finalized = false;

	const finalizeOnce = () => {
		if (finalized) return;
		finalized = true;
		onFinalizeQuitFn();
	};

	return (event) => {
		if (installAttempted) {
			finalizeOnce();
			return { action: "finalize_after_attempt" };
		}

		let prefs = { skipVersion: null, installOnQuit: false };
		try {
			const userDataDir = typeof getUserDataDirFn === "function" ? getUserDataDirFn() : null;
			if (userDataDir && typeof readUpdatePrefsFn === "function") {
				const loaded = readUpdatePrefsFn(userDataDir);
				if (loaded && typeof loaded === "object") {
					prefs = {
						skipVersion: typeof loaded.skipVersion === "string" ? loaded.skipVersion : null,
						installOnQuit: loaded.installOnQuit === true,
					};
				}
			}
		} catch (err) {
			log.warn("Failed to read update prefs during before-quit; proceeding with normal quit", {
				error: err instanceof Error ? err.message : String(err),
			});
			finalizeOnce();
			return { action: "normal_quit_prefs_error" };
		}

		const pendingVersion = typeof getPendingUpdateVersionFn === "function" ? getPendingUpdateVersionFn() : null;
		const deferredReady = typeof isDeferredUpdateReadyFn === "function" ? Boolean(isDeferredUpdateReadyFn()) : false;
		if (!prefs.installOnQuit || (!pendingVersion && !deferredReady)) {
			finalizeOnce();
			return { action: "normal_quit" };
		}

		if (pendingVersion && prefs.skipVersion && prefs.skipVersion === pendingVersion) {
			log.info("Skipping deferred update on quit because version is skipped", {
				version: pendingVersion,
			});
			finalizeOnce();
			return { action: "normal_quit_skipped_version" };
		}

		installAttempted = true;
		if (event && typeof event.preventDefault === "function") {
			event.preventDefault();
		}
		const targetVersion = pendingVersion || "next";
		recordJournalFn(
			"update",
			"Запуск отложенной установки обновления при закрытии программы",
			{ targetVersion },
			{ sync: true },
		);

		const promise = Promise.resolve()
			.then(() => installNowFn(targetVersion))
			.then((res) => {
				const quitAndInstallTriggered = Boolean(res?.quitAndInstallTriggered);
				if (!res?.success) {
					log.warn("Deferred update on quit did not complete; exiting normally", {
						stage: res?.stage || null,
						errorCode: res?.errorCode || null,
						error: res?.error || null,
					});
					recordJournalFn(
						"update",
						"Отложенная установка обновления при выходе пропущена",
						{ stage: res?.stage || null, errorCode: res?.errorCode || null },
						{ sync: true },
					);
				}
				return { result: res, quitAndInstallTriggered };
			})
			.catch((err) => {
				log.warn("Deferred update on quit threw unexpectedly; exiting normally", {
					error: err instanceof Error ? err.message : String(err),
				});
				recordJournalFn(
					"update",
					"Ошибка отложенной установки обновления при выходе",
					{ error: err instanceof Error ? err.message : String(err) },
					{ sync: true },
				);
				return { result: { success: false, stage: "before_quit_exception" }, quitAndInstallTriggered: false };
			})
			.then(({ result, quitAndInstallTriggered }) => {
				finalizeOnce();
				if (!quitAndInstallTriggered && appRef && typeof appRef.quit === "function") {
					appRef.quit();
				}
				return result;
			});

		return { action: "deferred_install_started", promise };
	};
}
const toggleFullScreen = (flag) => lifecycle.toggleFullScreen(mainWindow, flag);
const toggleKioskMode = (flag) => lifecycle.toggleKioskMode(mainWindow, flag);
const getWindowState = () => lifecycle.getWindowState(mainWindow);
const setupDicomFolderWatch = (folderPath, callbackId) =>
	setupDicomWatchCore(folderPath, callbackId, getMainWindow, { userDataDir: getUserDataDir() });
const setupAutoHardwareWatchers = (win) =>
	setupAutoWatchersCore(win, getMainWindow, { userDataDir: getUserDataDir() });

/**
 * E4a / S9-2: protocol URLs come from the OS and are attacker-controllable.
 * Only whitelisted params are parsed (exe/exePath never — the viewer exe must
 * come from the KNOWN_CT_VIEWER_CANDIDATES whitelist inside ctViewerBridge),
 * and studyPath must resolve inside an allowed study root before launch.
 */
function handleProtocolUrl(urlStr, { launcher, allowedRoots } = {}) {
	if (!urlStr || typeof urlStr !== "string") return { accepted: false, reason: "invalid_url" };
	try {
		const parsed = parseProtocolViewerParams(urlStr);
		if (!parsed.ok) {
			logger.warn("Rejected protocol URL", { reason: parsed.reason });
			return { accepted: false, reason: parsed.reason };
		}
		const { viewerId, studyPath } = parsed.params;
		if (!studyPath && !viewerId) {
			return { accepted: false, reason: "no_viewer_params" };
		}
		let validatedStudyPath;
		if (studyPath) {
			const roots = Array.isArray(allowedRoots) && allowedRoots.length
				? allowedRoots
				: getAllowedStudyRoots(getUserDataDir());
			const verdict = isPathAllowed(studyPath, roots);
			if (!verdict.allowed) {
				logger.warn("Rejected protocol study path outside allowed roots", { reason: verdict.reason });
				return { accepted: false, reason: verdict.reason };
			}
			validatedStudyPath = verdict.resolvedPath;
		}
		const launch = launcher || launchExternalCtViewer;
		void launch({ viewerId, studyPath: validatedStudyPath, getLoopbackBaseUrl, getMainWindow });
		return { accepted: true };
	} catch (err) {
		logger.warn("Error handling protocol URL", { error: err instanceof Error ? err.message : String(err) });
		return { accepted: false, reason: "handler_error" };
	}
}

function escapeHtmlAttr(str) {
	return String(str || "")
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

function buildStartupSplashDataUrl(initialProgress) {
	const pct = Math.max(0, Math.min(100, Math.round(Number(initialProgress?.progress) || 5)));
	const msg = escapeHtmlAttr(initialProgress?.message || "Подготовка рабочего места…");
	const slowMsg = escapeHtmlAttr(initialProgress?.slowFirstLaunchNotice || "");
	const slowStyle = slowMsg ? "display:block" : "display:none";
	const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>DENTE — Запуск</title><style>
*{box-sizing:border-box}html,body{margin:0;height:100%;background:#0f172a;color:#e2e8f0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;display:flex;align-items:center;justify-content:center}
.card{width:380px;padding:32px;border-radius:16px;background:rgba(30,41,59,0.72);border:1px solid rgba(148,163,184,0.18);text-align:center}
.brand{font-size:22px;font-weight:700;letter-spacing:.08em;color:#f8fafc;margin-bottom:8px}
.msg{font-size:14px;color:#cbd5e1;min-height:20px;margin-bottom:18px}
.slow{${slowStyle};font-size:12px;line-height:1.45;color:#cbd5e1;background:rgba(13,148,136,0.14);border:1px solid rgba(13,148,136,0.4);border-radius:10px;padding:10px 12px;margin:0 0 16px;text-align:left}
.track{height:6px;width:100%;border-radius:999px;background:rgba(148,163,184,0.2);overflow:hidden}
.bar{height:100%;width:${pct}%;border-radius:999px;background:#0d9488;transition:width .25s ease}
</style></head><body><div class="card"><div class="brand">DENTE</div><div id="msg" class="msg">${msg}</div><div id="slow" class="slow">${slowMsg}</div><div class="track"><div id="bar" class="bar"></div></div></div><script>
(function(){var msgEl=document.getElementById("msg"),slowEl=document.getElementById("slow"),barEl=document.getElementById("bar");
function apply(p){if(!p||typeof p!=="object")return;if(typeof p.message==="string"&&p.message)msgEl.textContent=p.message;if(typeof p.slowFirstLaunchNotice==="string"&&p.slowFirstLaunchNotice){slowEl.textContent=p.slowFirstLaunchNotice;slowEl.style.display="block";}else if(p.slowFirstLaunchNotice===null){slowEl.textContent="";slowEl.style.display="none";}if(typeof p.progress==="number"&&isFinite(p.progress))barEl.style.width=Math.max(0,Math.min(100,Math.round(p.progress)))+"%";}
var api=window.denteDesktopNative;if(api){if(typeof api.onStartupProgress==="function")api.onStartupProgress(apply);if(typeof api.getStartupProgress==="function")api.getStartupProgress().then(apply).catch(function(err){if(window.console&&typeof window.console.warn==="function")window.console.warn("[splash] progress unavailable:",err);});}})();
</script></body></html>`;
	return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

function isImmutableAssetUrl(rawUrl) {
	if (!rawUrl || typeof rawUrl !== "string") return false;
	try {
		const parsed = new URL(rawUrl);
		return parsed.pathname.includes("/assets/");
	} catch {
		return rawUrl.split("?")[0].split("#")[0].toLowerCase().includes("/assets/");
	}
}

function getAllowedAppOrigins(extraOrigins = []) {
	return collectHttpOrigins([getLoopbackBaseUrl(), process.env.DENTE_WEB_URL, ...extraOrigins]);
}

function isAppOriginUrl(rawUrl, allowedOrigins) {
	if (!rawUrl || typeof rawUrl !== "string" || !allowedOrigins || allowedOrigins.size === 0) {
		return false;
	}
	try {
		const parsed = new URL(rawUrl);
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
		if (parsed.username || parsed.password) return false;
		return allowedOrigins.has(parsed.origin);
	} catch (err) {
		logger.debug("Ignored non-parseable URL in header isolation check", {
			error: err instanceof Error ? err.message : String(err),
		});
		return false;
	}
}

function applyAppOriginIsolationHeaders(rawUrl, responseHeaders, allowedOrigins) {
	const nextHeaders = responseHeaders && typeof responseHeaders === "object" ? { ...responseHeaders } : {};
	if (isImmutableAssetUrl(rawUrl)) {
		nextHeaders["Cache-Control"] = ["public, max-age=31536000, immutable"];
	}
	// Apply COOP/COEP/CORP strictly to the clinic app origin so SharedArrayBuffer works
	// without breaking external OAuth pages, payment flows, or remote CDN resources.
	if (isAppOriginUrl(rawUrl, allowedOrigins)) {
		for (const key of Object.keys(nextHeaders)) {
			const lower = key.toLowerCase();
			if (
				lower === "cross-origin-opener-policy" ||
				lower === "cross-origin-embedder-policy" ||
				lower === "cross-origin-resource-policy"
			) {
				delete nextHeaders[key];
			}
		}
		nextHeaders["Cross-Origin-Opener-Policy"] = ["same-origin"];
		nextHeaders["Cross-Origin-Embedder-Policy"] = ["require-corp"];
		nextHeaders["Cross-Origin-Resource-Policy"] = ["same-origin"];
	}
	return nextHeaders;
}

/**
 * Creates a Chromium `session.setCertificateVerifyProc` callback that trusts ONLY certificates
 * cryptographically signed by the pinned clinic Local Root CA (`trusted-lan-ca.pem` / `ca-cert.pem`)
 * when Chromium's system store rejects a LAN certificate. All foreign/self-signed certs are rejected (-2),
 * and standard public HTTPS hosts delegate to Chromium's built-in verifier (-3).
 */
function createLanCertificateVerifyProc({ getTrustedCaPemFn = () => getTrustedLanCaPem(getUserDataDir()) } = {}) {
	return (request, callback) => {
		const verificationResult = String(request?.verificationResult || "");
		const errorCode = Number(request?.errorCode || 0);
		// Let Chromium's standard CA store approve already-valid public certificates untouched.
		if (verificationResult === "net::OK" || errorCode === 0) {
			callback(-3);
			return;
		}
		const leafPem = request?.certificate?.data;
		const trustedCaPem = typeof getTrustedCaPemFn === "function" ? getTrustedCaPemFn() : null;
		if (!leafPem || !trustedCaPem) {
			callback(-3);
			return;
		}
		const verdict = verifyCertificateAgainstTrustedCa({
			leafCertPem: leafPem,
			trustedCaCertPem: trustedCaPem,
			hostname: request?.hostname || "",
		});
		if (verdict.trusted) {
			callback(0);
			return;
		}
		logger.warn("Rejected untrusted TLS certificate on LAN/HTTPS connection", {
			hostname: request?.hostname || "",
			reason: verdict.reason,
		});
		callback(-2);
	};
}

async function createWindow() {
	if (!BrowserWindow) return;
	const userDataDir = getUserDataDir();
	const runtimeConfigPath = userDataDir ? path.join(userDataDir, "runtime.json") : null;

	setStartupProgressListener((progressPayload) => {
		broadcastToRenderer("dente:startup-progress", progressPayload);
	});

	mainWindow = new BrowserWindow({
		width: 1440,
		height: 900,
		minWidth: 1200,
		minHeight: 768,
		title: "DENTE Dental CRM — Desktop Standalone",
		backgroundColor: "#0f172a",
		webPreferences: {
			preload: path.join(__dirname, "preload.cjs"),
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true,
			additionalArguments: [`--dente-app-version=${resolveDesktopAppVersion()}`],
		},
	});

	// why: the window loads web content reachable with hostile query parameters;
	// deny in-window navigation and route only allowlisted external schemes (tel/mailto/https) via shell.openExternal.
	mainWindow.webContents.on("will-navigate", (event, targetUrl) => {
		event.preventDefault();
		handleWillNavigateUrl(targetUrl, {
			allowedOrigins: getAllowedAppOrigins(),
			openExternalFn: shell?.openExternal?.bind(shell),
		});
	});
	mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
	mainWindow.on("closed", () => {
		mainWindow = null;
	});

	await mainWindow.loadURL(buildStartupSplashDataUrl(getStartupProgress()));

	const workstationConfig = await getWorkstationIdentity({ userDataDir });
	const embeddedStatus = await ensureEmbeddedBackendStarted({
		userDataDir,
		runtimeConfigPath,
		workstationConfig,
		startHwAgentOnThinClient: true,
		argv: process.argv,
		...(typeof app?.isPackaged === "boolean" ? { isPackaged: app.isPackaged } : {}),
		onProgress: (progressPayload) => {
			broadcastToRenderer("dente:startup-progress", progressPayload);
		},
	});
	if (embeddedStatus?.mode === "standalone" && (!embeddedStatus.pg?.started || !embeddedStatus.api?.started)) {
		logger.warn("Standalone embedded backend started in degraded state", embeddedStatus);
	}
	const loopback = await startLoopbackHttpServer({ runtimeConfigPath, workstationConfig });

	if (!mainWindow || mainWindow.isDestroyed?.()) {
		return;
	}

	const runtimeConfig = readRuntimeConfig(runtimeConfigPath);
	const configuredClinicServerUrl = resolveConfiguredClinicServerUrl(runtimeConfig, workstationConfig);
	const baseWebUrl = process.env.DENTE_WEB_URL || loopback.url;
	const targetUrl = configuredClinicServerUrl
		? `${baseWebUrl}?clinic_server=${encodeURIComponent(configuredClinicServerUrl)}`
		: baseWebUrl;
	await mainWindow.loadURL(targetUrl);

	mainWindow.webContents.once("did-finish-load", () => {
		lifecycle.markGpuBootHealthy(userDataDir);
		broadcastToRenderer("dente:startup-progress", getStartupProgress());
		void getRuntimeGraphicsDiagnostics({ refresh: true }).then((gfx) => {
			if (gfx?.isSoftwareFallback || gfx?.isRemoteSession) {
				broadcastToRenderer("dente:graphics-diagnostics", gfx);
			}
		}).catch((err) => {
			logger.warn("Runtime graphics diagnostics failed after window load", {
				error: err instanceof Error ? err.message : String(err),
			});
		});
	});
	mainWindow.webContents.on("render-process-gone", (_event, details) => {
		const reason = details?.reason || "unknown";
		lifecycle.recordGpuCrashEvent(userDataDir, `render_process_gone:${reason}`);
		recordJournalEvent(
			"error",
			"Процесс окна завершился аварийно",
			{ reason, exitCode: details?.exitCode ?? null },
			{ sync: true },
		);
	});
	lifecycle.bindWindowHotkeys(mainWindow, toggleFullScreen);

	const postUpdateStatus = await lifecycle.verifyPostUpdateHealthOrRecover({
		userDataDir,
		apiBaseUrl: loopback.apiBaseUrl,
		startManagedBackend: () =>
			ensureEmbeddedBackendStarted({
				userDataDir,
				runtimeConfigPath,
				workstationConfig,
				startHwAgentOnThinClient: true,
				argv: process.argv,
				...(typeof app?.isPackaged === "boolean" ? { isPackaged: app.isPackaged } : {}),
			}),
	});
	if (
		postUpdateStatus.status === "verified_ok" ||
		postUpdateStatus.status === "rolled_back" ||
		postUpdateStatus.status === "recovery_failed"
	) {
		const isFailedRecovery = postUpdateStatus.status === "recovery_failed";
		recordJournalEvent(
			"update",
			isFailedRecovery
				? "Критическая ошибка восстановления после обновления — требуется ручная проверка"
				: postUpdateStatus.status === "rolled_back"
					? "Выполнен откат после неудачного запуска новой версии"
					: "Обновление проверено и подтверждено",
			{
				status: postUpdateStatus.status,
				fromVersion: postUpdateStatus.fromVersion || null,
				targetVersion: postUpdateStatus.targetVersion || null,
				healthyAfterRollback: postUpdateStatus.healthyAfterRollback ?? null,
			},
			{ sync: postUpdateStatus.status !== "verified_ok" },
		);
		broadcastToRenderer("dente:update-status", postUpdateStatus);
		if ((postUpdateStatus.status === "rolled_back" || isFailedRecovery) && dialog?.showMessageBox) {
			void dialog.showMessageBox(mainWindow, {
				type: postUpdateStatus.healthyAfterRollback && !isFailedRecovery ? "warning" : "error",
				title: "DENTE Dental CRM — Восстановление после обновления",
				message: isFailedRecovery
					? "Новая версия не запустилась, и автоматический откат завершился с ошибкой. Данные сохранены в резервных папках — обратитесь в поддержку."
					: postUpdateStatus.healthyAfterRollback
						? "Новая версия не прошла проверку запуска; база данных автоматически восстановлена из пред-обновительного снимка."
						: "Не удалось запустить новую версию после обновления; выполнен откат снимка БД. Обратитесь в поддержку.",
			});
		}
	}

	if (updateTimer) {
		clearTimeout(updateTimer);
		updateTimer = null;
	}
	updateTimer = setTimeout(async () => {
		updateTimer = null;
		if (mainWindow && !mainWindow.isDestroyed?.()) {
			try {
				const updateInfo = await checkForDesktopUpdates();
				if (updateInfo.updateAvailable) {
					broadcastToRenderer("dente:update-available", updateInfo);
				}
			} catch (err) {
				logger.warn("Silent background update check failed", err);
			}
		}
	}, 5000);
	if (typeof updateTimer.unref === "function") updateTimer.unref();
}

if (app && app.commandLine) {
	lifecycle.applyGpuCommandLineSwitches(app, getUserDataDir());
}

if (app && app.whenReady) {
	const gotLock = app.requestSingleInstanceLock ? app.requestSingleInstanceLock() : true;
	if (!gotLock) {
		app.quit();
	} else {
		app.on("child-process-gone", (_event, details) => {
			if (details?.type === "GPU") {
				const reason = details.reason || "crashed";
				lifecycle.recordGpuCrashEvent(getUserDataDir(), `gpu_child_gone:${reason}`);
				recordJournalEvent(
					"gpu",
					"Графический процесс завершился аварийно",
					{ reason, exitCode: details?.exitCode ?? null },
					{ sync: true },
				);
			}
		});

		app.whenReady().then(async () => {
			const userDataDir = getUserDataDir();
			configureDesktopLogFile(userDataDir);
			diagnosticJournal = createJournalRing({ userDataDir });
			initializeDesktopPidGuard({ userDataDir });
			recordJournalEvent("lifecycle", "Запуск настольного приложения", {
				platform: process.platform,
				version: resolveDesktopAppVersion(),
			});
			if (session?.defaultSession) {
				if (typeof session.defaultSession.setCertificateVerifyProc === "function") {
					session.defaultSession.setCertificateVerifyProc(createLanCertificateVerifyProc());
				}
				session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
					const responseHeaders = applyAppOriginIsolationHeaders(
						details.url,
						details.responseHeaders,
						getAllowedAppOrigins(),
					);
					callback({ responseHeaders });
				});
			}
			if (app.setAsDefaultProtocolClient) {
				try {
					app.setAsDefaultProtocolClient("dental-dicom");
					app.setAsDefaultProtocolClient("dente-ct");
				} catch (protoErr) {
					logger.warn("Protocol client registration failed", protoErr);
				}
			}
			app.on("second-instance", (_event, argv) => {
				if (mainWindow) {
					if (mainWindow.isMinimized()) mainWindow.restore();
					mainWindow.focus();
				}
				const uriArg = argv?.find((arg) => arg.startsWith("dental-dicom://") || arg.startsWith("dente-ct://"));
				if (uriArg) handleProtocolUrl(uriArg);
			});
			app.on("open-url", (event, url) => {
				event.preventDefault();
				handleProtocolUrl(url);
			});

			registerIpcHandlers({
				ipcMain,
				dialog,
				getMainWindow,
				getAllowedOrigins: getAllowedAppOrigins,
				toggleFullScreen,
				toggleKioskMode,
				getWindowState,
				checkForDesktopUpdates,
				installDesktopUpdate,
				getUserDataDir,
				getWarmStandbyDaemon: () => warmStandbyDaemon,
				getBranchLeaseDaemon: () => branchLeaseDaemon,
				getRuntimeGraphicsDiagnostics,
				getDiagnosticJournal: () => diagnosticJournal,
			});

			await createWindow();
			if (activeLifecycleCoordinator && !activeLifecycleCoordinator.shouldStartBackgroundServices(mainWindow)) {
				logger.info("Skipping background services start: window closed or shutdown in progress");
				return;
			}
			const wsIdentity = await getWorkstationIdentity({ userDataDir });
			if (activeLifecycleCoordinator && !activeLifecycleCoordinator.shouldStartBackgroundServices(mainWindow)) {
				logger.info("Skipping background services start after identity load: shutdown in progress");
				return;
			}
			const startedHandles = startRoleBasedBackgroundServices({
				userDataDir,
				wsIdentity,
			});
			void cleanupStaleCtTempDirs().catch((err) => {
				logger.debug("CT temp dir cleanup on startup skipped", {
					error: err instanceof Error ? err.message : String(err),
				});
			});
			diskSentinel = startedHandles.diskSentinel;
			warmStandbyDaemon = startedHandles.warmStandbyDaemon;
			branchLeaseDaemon = startedHandles.branchLeaseDaemon;
			backupScheduler = startedHandles.backupScheduler;
			manifestWatcher = startedHandles.manifestWatcher;

			const watchConfig = wsIdentity?.localBridges;
			if (
				watchConfig?.autoWatchEnabled === true &&
				Array.isArray(watchConfig.watchFolders) &&
				watchConfig.watchFolders.length > 0
			) {
				const protectedDirs = userDataDir
					? [
							path.join(path.resolve(userDataDir), "pgdata"),
							path.join(path.resolve(userDataDir), "backups"),
						]
					: [];
				void attachConfiguredHardwareWatchers(watchConfig.watchFolders, getMainWindow, {
					optIn: true,
					protectedDirs,
					watchOptions: { userDataDir },
				})
					.then((res) => {
						logger.info("Opt-in hardware Watch Folders processed", {
							attachedCount: res.attached.length,
							skippedCount: res.skipped.length,
							rejectedCount: res.rejected.length,
						});
					})
					.catch((err) => {
						logger.warn("Opt-in hardware Watch Folders startup failed", {
							error: err instanceof Error ? err.message : String(err),
						});
					});
			}

			app.on("activate", () => {
				if (BrowserWindow && BrowserWindow.getAllWindows().length === 0) {
					void createWindow().then(async () => {
						if (activeLifecycleCoordinator && !activeLifecycleCoordinator.shouldStartBackgroundServices(mainWindow)) {
							return;
						}
						if (!backupScheduler && !diskSentinel && !warmStandbyDaemon && !branchLeaseDaemon && !manifestWatcher) {
							const activeIdentity = await getWorkstationIdentity({ userDataDir });
							const restartedHandles = startRoleBasedBackgroundServices({
								userDataDir,
								wsIdentity: activeIdentity,
							});
							diskSentinel = restartedHandles.diskSentinel;
							warmStandbyDaemon = restartedHandles.warmStandbyDaemon;
							branchLeaseDaemon = restartedHandles.branchLeaseDaemon;
							backupScheduler = restartedHandles.backupScheduler;
							manifestWatcher = restartedHandles.manifestWatcher;
						}
					}).catch((activateErr) => {
						logger.warn("Failed to restore desktop window on activate", {
							error: activateErr instanceof Error ? activateErr.message : String(activateErr),
						});
					});
				}
			});
		});

		const stopAllBackgroundHandles = () => {
			if (updateTimer) {
				clearTimeout(updateTimer);
				updateTimer = null;
			}
			const handles = {
				diskSentinel,
				backupScheduler,
				manifestWatcher,
				warmStandbyDaemon,
				branchLeaseDaemon,
			};
			stopDesktopBackgroundServices(handles);
			diskSentinel = handles.diskSentinel;
			backupScheduler = handles.backupScheduler;
			manifestWatcher = handles.manifestWatcher;
			warmStandbyDaemon = handles.warmStandbyDaemon;
			branchLeaseDaemon = handles.branchLeaseDaemon;
		};

		const runDeferredUpdateIfNeeded = async () => {
			if (externalQuitAndInstallTriggered) {
				return { quitAndInstallTriggered: true, skippedAlreadyTriggered: true };
			}
			let result = { quitAndInstallTriggered: false };
			const outcome = beforeQuitUpdateHandler(null);
			if (outcome && outcome.promise) {
				const res = await outcome.promise;
				result = { quitAndInstallTriggered: Boolean(res?.quitAndInstallTriggered), result: res };
			}
			return result;
		};

		const beforeQuitUpdateHandler = createBeforeQuitUpdateHandler({
			appRef: { quit: () => {} },
			onFinalizeQuitFn: () => {},
		});

		const lifecycleCoordinator = createLifecycleCoordinator({
			appRef: app,
			runDeferredUpdateFn: runDeferredUpdateIfNeeded,
			closeAllWatchersFn: closeAllWatchers,
			stopAllBackgroundHandlesFn: stopAllBackgroundHandles,
			stopManagedServicesFn: stopManagedServices,
			cleanupTempDirsFn: () => cleanupStaleCtTempDirs({ includeActiveClosed: true }),
			disposeJournalFn: () => {
				if (diagnosticJournal) diagnosticJournal.dispose();
			},
			recordJournalFn: recordJournalEvent,
		});
		activeLifecycleCoordinator = lifecycleCoordinator;

		app.on("before-quit", (event) => {
			if (lifecycleCoordinator.isShutdownComplete()) {
				return;
			}
			if (event && typeof event.preventDefault === "function") {
				event.preventDefault();
			}
			void lifecycleCoordinator.shutdownOnce({
				trigger: externalQuitAndInstallTriggered ? "quit-and-install" : "before-quit",
				skipDeferredUpdate: externalQuitAndInstallTriggered,
			});
		});

		app.on("window-all-closed", () => {
			if (process.platform === "darwin") {
				closeAllWatchers();
				stopAllBackgroundHandles();
				void stopManagedServices().catch((stopErr) => {
					logger.warn("Failed to stop managed services on darwin window-all-closed", {
						error: stopErr instanceof Error ? stopErr.message : String(stopErr),
					});
				});
				return;
			}
			void lifecycleCoordinator.shutdownOnce({ trigger: "window-all-closed" });
		});
	}
}

module.exports = {
	getWindowsSerialPorts,
	getTwainDevices,
	acquireTwainImage,
	validateHotFolderPath,
	getSystemPrinters,
	printThermalLabel,
	printDocumentSilent,
	printEscPosReceipt,
	printFiscalReceiptTcpSocket,
	printAtol10FiscalReceipt,
	printShtrihMFiscalReceipt,
	setupDicomFolderWatch,
	unwatchDicomFolder,
	getActiveWatchFolders,
	attachConfiguredHardwareWatchers,
	stopConfiguredHardwareWatchers,
	checkKktStatusTcpSocket,
	toggleFullScreen,
	toggleKioskMode,
	getWindowState,
	getRuntimeGraphicsDiagnostics,
	getLocalServerStatus,
	ensureEmbeddedBackendStarted,
	probePostgresTcpSocket,
	switchLocalDatabaseMode,
	startLoopbackHttpServer,
	stopLoopbackHttpServer,
	getLoopbackBaseUrl,
	checkForDesktopUpdates,
	installDesktopUpdate,
	createBeforeQuitUpdateHandler,
	createLifecycleCoordinator,
	handleWillNavigateUrl,
	setupAutoHardwareWatchers,
	handleProtocolUrl,
	DENTAL_HARDWARE_PRESETS,
	DENTAL_PHOTO_PROTOCOL_12,
	detectHardwareVendorFromPath,
	matchPhotoProtocolSlot,
	parseHotFolderFilenameMetadata,
	parseDicomFilenameMetadata,
	detectInstalledDentalHardware,
	VENDOR_CLI_TEMPLATES,
	launchSlidaExport,
	parseSlidaIniResponse,
	parseSlidaXmlResponse,
	parseSlidaResponse,
	generateVddsMediaContent,
	parseVddsMediaResponse,
	launchVddsExport,
	getVendorCliTemplate,
	formatCommandLineBridge,
	launchCliBridge,
	KNOWN_CT_VIEWER_CANDIDATES,
	getWindowsDcmAssociation,
	detectInstalledCtViewers,
	extractCtZipForExternalViewer,
	buildVendorCtCliArgs,
	launchExternalCtViewer,
	extractPatientHint,
	detectCtModality,
	scanDownloadsForCt,
	openCbctPopoutWindow,
	DEFAULT_LAN_BEACON_PORT,
	isPrivateIpv4,
	getLocalPhysicalLanAddresses,
	resolveConfiguredClinicServerUrl,
	probeClinicDiscoveryEndpoint,
	probeLanServersViaUdp,
	resolveVaultDirectory,
	listVaultBackups,
	pruneVaultBackups,
	runPgDumpStreamBackup,
	runVaultBackupCycle,
	createAutoBackupScheduler,
	triggerOffsiteBackupAndDeltaPush,
	loadOrCreateDesktopSecrets,
	getVaultStatus,
	exportOneTimeRecoveryKey,
	restoreClinicEncryptionKeyFromRecovery,
	getWorkstationIdentity,
	saveWorkstationLocalConfig,
	pickDirectoryDialog,
	detectLocalLegacyCrms,
	exportRecoveryKeySheet,
	buildStartupSplashDataUrl,
	isImmutableAssetUrl,
	getAllowedAppOrigins,
	isAppOriginUrl,
	applyAppOriginIsolationHeaders,
	initializeDesktopPidGuard,
	startRoleBasedBackgroundServices,
	stopDesktopBackgroundServices,
	createLanCertificateVerifyProc,
	resolveDesktopAppVersion,
};
