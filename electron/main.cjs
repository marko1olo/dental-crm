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
} = require("./src/embeddedServerSupervisor.cjs");
const {
	checkKktStatusTcpSocket, printFiscalReceiptTcpSocket, printAtol10FiscalReceipt, printShtrihMFiscalReceipt,
} = require("./src/kktHardwareDriver.cjs");
const {
	getWindowsSerialPorts, getSystemPrinters, printThermalLabel, printDocumentSilent, printEscPosReceipt,
} = require("./src/printerAndSerialBridge.cjs");
const {
	getTwainDevices, acquireTwainImage, validateHotFolderPath,
	setupDicomFolderWatch: setupDicomWatchCore, unwatchDicomFolder, closeAllWatchers,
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
	buildVendorCtCliArgs, launchExternalCtViewer, extractPatientHint, detectCtModality, scanDownloadsForCt,
	openCbctPopoutWindow,
} = require("./src/ctViewerBridge.cjs");
const {
	DEFAULT_LAN_BEACON_PORT, isPrivateIpv4, getLocalPhysicalLanAddresses,
	resolveConfiguredClinicServerUrl, probeClinicDiscoveryEndpoint, probeLanServersViaUdp,
} = require("./src/lanBeaconDesktopBridge.cjs");
const {
	resolveVaultDirectory, listVaultBackups, pruneVaultBackups,
	runPgDumpStreamBackup, runVaultBackupCycle, createAutoBackupScheduler,
} = require("./src/autoBackupVaultRunner.cjs");
const { registerIpcHandlers } = require("./src/ipcHandlers.cjs");
const {
	detectLocalLegacyCrms,
	exportRecoveryKeySheet,
	getWorkstationIdentity,
	pickDirectoryDialog,
	saveWorkstationLocalConfig,
} = require("./src/workstationIdentityBridge.cjs");
const { createWarmStandbySyncDaemon } = require("./src/warmStandbySyncDaemon.cjs");
const { createBranchCacheLeaseDaemon } = require("./src/branchCacheLeaseDaemon.cjs");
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

let mainWindow = null;
let backupScheduler = null;
let manifestWatcher = null;
let warmStandbyDaemon = null;
let branchLeaseDaemon = null;
let diagnosticJournal = null;
let lastGraphicsDiagnostics = null;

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

const checkForDesktopUpdates = () => lifecycle.checkForDesktopUpdates(app);
const installDesktopUpdate = () => {
	const userDataDir = getUserDataDir();
	const secrets = getCachedDesktopSecrets(userDataDir);
	const localStatus = getLoopbackBaseUrl();
	return lifecycle.installDesktopUpdate({
		app,
		userDataDir,
		apiBaseUrl: process.env.DENTE_API_URL || (localStatus ? `${localStatus}` : undefined),
		authToken: process.env.DENTE_VAULT_AUTH_TOKEN || process.env.DENTE_STAFF_TOKEN || secrets?.vaultServiceToken || "",
		encryptionKey: secrets?.clinicEncryptionKey || process.env.CLINIC_ENCRYPTION_KEY,
		pgPassword: secrets?.pgPassword || process.env.DENTE_PG_PASSWORD,
	});
};
const toggleFullScreen = (flag) => lifecycle.toggleFullScreen(mainWindow, flag);
const toggleKioskMode = (flag) => lifecycle.toggleKioskMode(mainWindow, flag);
const getWindowState = () => lifecycle.getWindowState(mainWindow);
const setupDicomFolderWatch = (folderPath, callbackId) => setupDicomWatchCore(folderPath, callbackId, getMainWindow);
const setupAutoHardwareWatchers = (win) => setupAutoWatchersCore(win, getMainWindow);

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
	const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>DENTE — Запуск</title><style>
*{box-sizing:border-box}html,body{margin:0;height:100%;background:#0f172a;color:#e2e8f0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;display:flex;align-items:center;justify-content:center}
.card{width:360px;padding:32px;border-radius:16px;background:rgba(30,41,59,0.72);border:1px solid rgba(148,163,184,0.18);text-align:center}
.brand{font-size:22px;font-weight:700;letter-spacing:.08em;color:#f8fafc;margin-bottom:8px}
.msg{font-size:14px;color:#cbd5e1;min-height:20px;margin-bottom:18px}
.track{height:6px;width:100%;border-radius:999px;background:rgba(148,163,184,0.2);overflow:hidden}
.bar{height:100%;width:${pct}%;border-radius:999px;background:#0d9488;transition:width .25s ease}
</style></head><body><div class="card"><div class="brand">DENTE</div><div id="msg" class="msg">${msg}</div><div class="track"><div id="bar" class="bar"></div></div></div><script>
(function(){var msgEl=document.getElementById("msg"),barEl=document.getElementById("bar");
function apply(p){if(!p||typeof p!=="object")return;if(typeof p.message==="string"&&p.message)msgEl.textContent=p.message;if(typeof p.progress==="number"&&isFinite(p.progress))barEl.style.width=Math.max(0,Math.min(100,Math.round(p.progress)))+"%";}
var api=window.denteDesktop;if(api){if(typeof api.onStartupProgress==="function")api.onStartupProgress(apply);if(typeof api.getStartupProgress==="function")api.getStartupProgress().then(apply).catch(function(err){if(window.console&&typeof window.console.warn==="function")window.console.warn("[splash] progress unavailable:",err);});}})();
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
	const origins = new Set();
	const candidates = [getLoopbackBaseUrl(), process.env.DENTE_WEB_URL, ...extraOrigins];
	for (const candidate of candidates) {
		if (!candidate || typeof candidate !== "string") continue;
		try {
			const parsed = new URL(candidate);
			if (parsed.protocol === "http:" || parsed.protocol === "https:") {
				origins.add(parsed.origin);
			}
		} catch (err) {
			logger.debug("Ignored malformed app origin candidate", {
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}
	return origins;
}

function isAppOriginUrl(rawUrl, allowedOrigins) {
	if (!rawUrl || typeof rawUrl !== "string" || !allowedOrigins || allowedOrigins.size === 0) {
		return false;
	}
	try {
		const parsed = new URL(rawUrl);
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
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
		},
	});

	// why: the window loads web content reachable with hostile query parameters;
	// deny renderer-initiated navigation and window.open — the app shell owns the URL.
	mainWindow.webContents.on("will-navigate", (event) => {
		event.preventDefault();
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
	const loopback = await startLoopbackHttpServer({ runtimeConfigPath });

	if (!mainWindow || mainWindow.isDestroyed?.()) {
		return;
	}

	const configuredClinicServerUrl = resolveConfiguredClinicServerUrl();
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
	if (postUpdateStatus.status === "verified_ok" || postUpdateStatus.status === "rolled_back") {
		recordJournalEvent(
			"update",
			postUpdateStatus.status === "rolled_back"
				? "Выполнен откат после неудачного запуска новой версии"
				: "Обновление проверено и подтверждено",
			{
				status: postUpdateStatus.status,
				fromVersion: postUpdateStatus.fromVersion || null,
				targetVersion: postUpdateStatus.targetVersion || null,
				healthyAfterRollback: postUpdateStatus.healthyAfterRollback ?? null,
			},
			{ sync: postUpdateStatus.status === "rolled_back" },
		);
		broadcastToRenderer("dente:update-status", postUpdateStatus);
		if (postUpdateStatus.status === "rolled_back" && dialog?.showMessageBox) {
			void dialog.showMessageBox(mainWindow, {
				type: postUpdateStatus.healthyAfterRollback ? "warning" : "error",
				title: "DENTE Dental CRM — Восстановление после обновления",
				message: postUpdateStatus.healthyAfterRollback
					? "Новая версия не прошла проверку запуска; база данных автоматически восстановлена из пред-обновительного снимка."
					: "Не удалось запустить новую версию после обновления; выполнен откат снимка БД. Обратитесь в поддержку.",
			});
		}
	}

	const updateTimer = setTimeout(async () => {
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
			recordJournalEvent("lifecycle", "Запуск настольного приложения", {
				platform: process.platform,
				version: app.getVersion ? app.getVersion() : "0.1.0",
			});
			if (session?.defaultSession) {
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
				toggleFullScreen,
				toggleKioskMode,
				getWindowState,
				checkForDesktopUpdates,
				installDesktopUpdate,
				getUserDataDir,
				getWarmStandbyDaemon: () => warmStandbyDaemon,
				getBranchLeaseDaemon: () => branchLeaseDaemon,
				getRuntimeGraphicsDiagnostics,
			});

			await createWindow();
			const wsIdentity = await getWorkstationIdentity({ userDataDir });
			if (wsIdentity.nodeRole === "warm_standby" && userDataDir) {
				warmStandbyDaemon = createWarmStandbySyncDaemon({
					userDataDir,
					primaryServerUrl: () => wsIdentity.clinicServerUrl || resolveConfiguredClinicServerUrl(),
					authToken: () => process.env.DENTE_STAFF_TOKEN || getCachedDesktopSecrets(userDataDir)?.vaultServiceToken || "",
				});
				warmStandbyDaemon.start();
			}
			if (wsIdentity.nodeRole === "branch_cache" && userDataDir) {
				branchLeaseDaemon = createBranchCacheLeaseDaemon({
					userDataDir,
					cloudApiBaseUrl: () => wsIdentity.clinicServerUrl || process.env.DENTE_CLOUD_API_URL || "",
					clinicId: wsIdentity.clinicId,
					deviceId: wsIdentity.deviceFingerprint,
					authToken: () => process.env.DENTE_STAFF_TOKEN || "",
				});
				branchLeaseDaemon.start();
			}
			if (wsIdentity.nodeRole === "solo_local" || wsIdentity.nodeRole === "server_host" || wsIdentity.nodeRole === "branch_cache") {
				backupScheduler = createAutoBackupScheduler({
					userDataDir,
					apiBaseUrl: () => getLoopbackBaseUrl(),
					authToken: () =>
						process.env.DENTE_VAULT_AUTH_TOKEN ||
						process.env.DENTE_STAFF_TOKEN ||
						getCachedDesktopSecrets(userDataDir)?.vaultServiceToken ||
						"",
					encryptionKey: () =>
						getCachedDesktopSecrets(userDataDir)?.clinicEncryptionKey ||
						process.env.CLINIC_ENCRYPTION_KEY ||
						"",
					pgPassword: () =>
						getCachedDesktopSecrets(userDataDir)?.pgPassword ||
						process.env.DENTE_PG_PASSWORD ||
						"",
				});
				backupScheduler.start();
			}

			manifestWatcher = createOnlineManifestSyncWatcher({
				onOnlineRecovered: async () => {
					broadcastToRenderer("dente:network-online-recovered", {
						recoveredAt: new Date().toISOString(),
					});
					if (branchLeaseDaemon) {
						void branchLeaseDaemon.onWanRecovered();
					}
					const staffToken = process.env.DENTE_STAFF_TOKEN?.trim();
					if (!staffToken) {
						return { synced: true, deferredToRenderer: true };
					}
					const { triggerLoopbackManifestSync } = require("./src/aiSecretsAndConnectivityBridge.cjs");
					return triggerLoopbackManifestSync({
						loopbackUrl: getLoopbackBaseUrl(),
						authToken: staffToken,
					});
				},
			});
			manifestWatcher.start();

			app.on("activate", () => {
				if (BrowserWindow && BrowserWindow.getAllWindows().length === 0) void createWindow();
			});
		});

		app.on("before-quit", () => {
			recordJournalEvent("lifecycle", "Завершение работы приложения", undefined, { sync: true });
			if (diagnosticJournal) diagnosticJournal.dispose();
		});

		app.on("window-all-closed", async () => {
			recordJournalEvent("lifecycle", "Все окна закрыты", undefined, { sync: true });
			closeAllWatchers();
			if (backupScheduler) backupScheduler.stop();
			if (manifestWatcher) manifestWatcher.stop();
			if (warmStandbyDaemon) warmStandbyDaemon.stop();
			if (branchLeaseDaemon) branchLeaseDaemon.stop();
			if (diagnosticJournal) diagnosticJournal.dispose();
			await stopManagedServices();
			if (process.platform !== "darwin") app.quit();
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
};
