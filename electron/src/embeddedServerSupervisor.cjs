/**
 * DENTE Dental CRM — Embedded Loopback HTTP Server, PG18 Supervisor & Runtime Config
 * Thin Facade (Wave W24 Decomposition: <= 340 lines, 100% export parity)
 */

const crypto = require("node:crypto");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { loadOrCreateDesktopSecrets } = require("./desktopSecretVault.cjs");
const {
	BOOT_SLOT_STATE_FILENAME,
	checkDiskFreeSpaceGuard,
	initOrReadBootSlotState,
	verifyAndCommitOrRollbackBoot,
} = require("./zeroBrickFleetGuard.cjs");
const {
	MEMORY_TIER_THRESHOLDS_BYTES,
	MEMORY_GOVERNOR_PROFILES,
	ElectronResourceLeaseArbitrator,
	resolveMemoryGovernorProfile,
} = require("./resourceLeaseArbitrator.cjs");
const {
	DiskSpaceSentinel,
	probeDiskSpace,
	evaluateDiskSpaceBytes,
} = require("./diskSpaceSentinel.cjs");
const { sharedProcessJobGuard } = require("./processJobObjectGuard.cjs");
const {
	VALID_LOCAL_DB_MODES,
	resolveDesktopAppVersion,
	resolveDefaultWebDistDir,
	resolveDefaultApiEntryPath,
	resolveDefaultMigrationsDir,
	shouldRunEmbeddedBackend: shouldRunEmbeddedBackendBase,
	readRuntimeConfig,
	writeRuntimeConfig,
	resolveApiBaseUrl,
	probePostgresTcpSocket,
	probeApiHealth,
	startLoopbackHttpServerLifecycle,
	stopLoopbackHttpServerLifecycle,
	collectLocalServerStatus,
} = require("./supervisorRuntimeHelpers.cjs");
const {
	DEFAULT_API_STARTUP_TIMEOUT_MS,
	ensureManagedPostgresStarted: ensureManagedPostgresStartedLifecycle,
	ensureManagedApiStarted: ensureManagedApiStartedLifecycle,
	stopManagedServicesLifecycle,
} = require("./managedProcessLifecycle.cjs");
const { startDenteHwAgentServer } = require("./denteHwAgentServer.cjs");
const { readPostmasterPid } = require("./pg18ProcessManager.cjs");
const {
	readExistingWorkstationJson,
	resolveWorkstationFilePath,
} = require("./workstationIdentityBridge.cjs");
const { loadTrustedLanCaCert } = require("./lanTlsAndDiscovery.cjs");

const logger = createDesktopLogger("EmbeddedServerSupervisor");

let activeLocalDbMode = "embedded-postgres";

const SLOW_FIRST_LAUNCH_THRESHOLD_MS = 5_000;
const SLOW_FIRST_LAUNCH_MESSAGE_RU =
	"Первый запуск после обновления занимает чуть больше времени: проверяем базу и файлы клиники. Данные на месте.";

const supervisorState = {
	server: null,
	loopbackPort: null,
	loopbackUrl: null,
	apiBaseUrl: null,
	webDistDir: null,
	runtimeConfigPath: null,
	managedPg: null,
	apiChildProcess: null,
	pgDataDir: null,
	embeddedStatus: null,
	memoryProfile: null,
	resourceGovernor: null,
	diskSentinel: null,
	bootSlotState: null,
	lanTls: null,
	trustedLanCaPem: null,
	hwAgentServer: null,
	desktopAttestationSecret: null,
	startupStartedAtMs: null,
	isFirstLaunchOrPostUpdate: false,
	lastStartupProgress: {
		stage: "idle",
		progress: 0,
		message: "Ожидание запуска локального сервера...",
		slowFirstLaunchNotice: null,
		elapsedMs: 0,
		updatedAt: null,
	},
	progressListener: null,
};

function configureMemoryGovernor(options = {}) {
	const profile = options.memoryProfile || resolveMemoryGovernorProfile({
		totalMemoryBytes: options.totalMemoryBytes,
		env: options.env || process.env,
		explicitTier: options.memoryTier,
	});
	const needsNewArbitrator =
		!supervisorState.resourceGovernor ||
		supervisorState.resourceGovernor.poolBudgetMb !== profile.resourcePoolBudgetMb;
	if (needsNewArbitrator) {
		supervisorState.resourceGovernor = new ElectronResourceLeaseArbitrator(
			profile.resourcePoolBudgetMb,
			{ idleUnloadMs: profile.mlIdleUnloadMs },
		);
	}
	supervisorState.memoryProfile = profile;
	return { memoryProfile: profile, resourceGovernor: supervisorState.resourceGovernor };
}

function getResourceGovernor() {
	if (!supervisorState.resourceGovernor) configureMemoryGovernor();
	return supervisorState.resourceGovernor;
}

function acquireResourceLease(params) {
	return getResourceGovernor().acquire(params);
}

function releaseResourceLease(leaseId) {
	return getResourceGovernor().release(leaseId);
}

function getMemoryGovernorSnapshot() {
	const profile = supervisorState.memoryProfile || resolveMemoryGovernorProfile();
	const governor = getResourceGovernor();
	const snap = governor.getSnapshot();
	return {
		tier: profile.tier,
		totalMemoryGb: profile.totalMemoryGb,
		apiMaxOldSpaceMb: profile.apiMaxOldSpaceMb,
		pgSharedBuffers: profile.pg.sharedBuffers,
		pgMaxConnections: profile.pg.maxConnections,
		poolBudgetMb: snap.poolBudgetMb,
		usedRamMb: snap.usedRamMb,
		availableRamMb: snap.availableRamMb,
		allowResidentMlWorkers: profile.allowResidentMlWorkers,
		cbctMaxVolumeDim: profile.cbctMaxVolumeDim,
		activeLeases: snap.activeLeases,
	};
}

function setStartupProgressListener(listener) {
	supervisorState.progressListener = typeof listener === "function" ? listener : null;
}

function getStartupProgress() {
	return { ...supervisorState.lastStartupProgress };
}

function emitStartupProgress(stage, progress, message, options = {}) {
	const nowMs = Date.now();
	if (supervisorState.startupStartedAtMs === null || stage === "vault") {
		supervisorState.startupStartedAtMs = nowMs;
	}
	const isPostUpdateFlag = Boolean(
		options.isFirstLaunchOrPostUpdate ||
		supervisorState.isFirstLaunchOrPostUpdate ||
		supervisorState.bootSlotState?.pendingVersion,
	);
	if (stage === "ready" || stage === "error" || stage === "idle") {
		supervisorState.isFirstLaunchOrPostUpdate = false;
	} else if (isPostUpdateFlag) {
		supervisorState.isFirstLaunchOrPostUpdate = true;
	}
	const elapsedMs = Math.max(
		0,
		Number.isFinite(options.elapsedMs) ? Number(options.elapsedMs) : nowMs - supervisorState.startupStartedAtMs,
	);
	const slowFirstLaunchNotice =
		stage !== "ready" &&
		stage !== "error" &&
		stage !== "idle" &&
		isPostUpdateFlag &&
		elapsedMs >= SLOW_FIRST_LAUNCH_THRESHOLD_MS
			? SLOW_FIRST_LAUNCH_MESSAGE_RU
			: null;
	const payload = {
		stage,
		progress: Math.max(0, Math.min(100, Math.round(Number(progress) || 0))),
		message: String(message || ""),
		slowFirstLaunchNotice,
		elapsedMs,
		updatedAt: new Date(nowMs).toISOString(),
	};
	supervisorState.lastStartupProgress = payload;
	if (typeof options.onProgress === "function") {
		try { options.onProgress(payload); } catch (err) { logger.warn("Startup progress callback threw", err); }
	}
	if (typeof supervisorState.progressListener === "function") {
		try { supervisorState.progressListener(payload); } catch (err) { logger.warn("Startup progress listener threw", err); }
	}
	return payload;
}

function shouldRunEmbeddedBackend(params = {}) {
	return shouldRunEmbeddedBackendBase({ ...params, activeLocalDbMode });
}

async function startLoopbackHttpServer(options = {}) {
	return startLoopbackHttpServerLifecycle(options, {
		supervisorState,
		getActiveLocalDbMode: () => activeLocalDbMode,
	});
}

async function stopLoopbackHttpServer() {
	return stopLoopbackHttpServerLifecycle(supervisorState);
}

function getLoopbackBaseUrl() {
	return supervisorState.loopbackUrl;
}

function setTrustedLanCaPem(caCertPem) {
	supervisorState.trustedLanCaPem =
		typeof caCertPem === "string" && caCertPem.trim() ? caCertPem.trim() : null;
	return supervisorState.trustedLanCaPem;
}

function getTrustedLanCaPem(userDataDir = null) {
	if (supervisorState.trustedLanCaPem) return supervisorState.trustedLanCaPem;
	if (supervisorState.lanTls?.caCertPem) return supervisorState.lanTls.caCertPem;
	if (userDataDir) {
		const loaded = loadTrustedLanCaCert(userDataDir);
		if (loaded?.caCertPem) {
			supervisorState.trustedLanCaPem = loaded.caCertPem;
			return loaded.caCertPem;
		}
	}
	return null;
}

function setActiveApiBaseUrl(nextBaseUrl) {
	if (typeof nextBaseUrl === "string" && nextBaseUrl.trim()) {
		supervisorState.apiBaseUrl = nextBaseUrl.trim().replace(/\/+$/, "");
	} else {
		supervisorState.apiBaseUrl = null;
	}
	return supervisorState.apiBaseUrl;
}

function getActiveApiBaseUrl() {
	return supervisorState.apiBaseUrl;
}

function buildLifecycleCtx() {
	return {
		supervisorState,
		jobGuard: sharedProcessJobGuard,
		configureMemoryGovernor,
		emitStartupProgress,
		stopLoopbackHttpServer,
		setActiveLocalDbMode: (mode) => { activeLocalDbMode = mode; },
	};
}

async function ensureManagedPostgresStarted(options = {}) {
	return ensureManagedPostgresStartedLifecycle(options, buildLifecycleCtx());
}

async function ensureManagedApiStarted(options = {}) {
	return ensureManagedApiStartedLifecycle(options, buildLifecycleCtx());
}

async function ensureHwAgentStarted(options = {}) {
	if (supervisorState.hwAgentServer) {
		return {
			started: true,
			alreadyRunning: true,
			port: supervisorState.hwAgentServer.port,
			baseUrl: supervisorState.hwAgentServer.baseUrl,
			pairingToken: supervisorState.hwAgentServer.pairingToken,
			...(supervisorState.hwAgentServer.osControlToken
				? { osControlToken: supervisorState.hwAgentServer.osControlToken }
				: {}),
			osControlEnabled: Boolean(supervisorState.hwAgentServer.osControlEnabled),
		};
	}
	const pairingToken = options.hwAgentToken || crypto.randomBytes(32).toString("hex");
	const enableOsControl =
		options.enableOsControl === true ||
		String(options.env?.DENTE_ENABLE_OS_CONTROL ?? process.env.DENTE_ENABLE_OS_CONTROL ?? "").trim() === "1" ||
		Boolean(options.osControlToken);
	const osControlToken = enableOsControl
		? options.osControlToken || crypto.randomBytes(32).toString("hex")
		: null;
	const requestedPort = options.hwAgentPort ?? 4190;
	const defaultCapturesDir =
		process.env.DENTE_CAPTURES_DIR ||
		(options.userDataDir ? path.join(options.userDataDir, "captures") : undefined);
	const defaultDropzoneRoot =
		process.env.DENTAL_DROPZONE_PATH ||
		process.env.DENTE_DROPZONE_ROOT ||
		(options.userDataDir ? path.join(options.userDataDir, "dropzone") : undefined);
	const serverOpts = {
		pairingToken,
		...(osControlToken ? { osControlToken } : {}),
		extraAllowedOrigins: options.extraAllowedOrigins || [],
		...(defaultCapturesDir ? { capturesDir: defaultCapturesDir } : {}),
		...(defaultDropzoneRoot ? { dropzoneRoot: defaultDropzoneRoot } : {}),
		getAllowedLabelPrinters: () => {
			if (!options.userDataDir) return [];
			const ws = readExistingWorkstationJson(resolveWorkstationFilePath(options.userDataDir));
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
		},
		getProtectedPids: () => {
			const pgDataDir =
				supervisorState.pgDataDir ||
				supervisorState.managedPg?.pgDataDir ||
				(options.userDataDir ? path.join(options.userDataDir, "pgdata") : null);
			const pgPid = pgDataDir ? readPostmasterPid(pgDataDir) : null;
			return [process.pid, supervisorState.apiChildProcess?.pid, pgPid].filter(
				(p) => Number.isInteger(p) && p > 0,
			);
		},
		...(typeof options.getMainWindow === "function" ? { getMainWindow: options.getMainWindow } : {}),
	};
	try {
		let started;
		try {
			started = await startDenteHwAgentServer({ ...serverOpts, port: requestedPort });
		} catch (portErr) {
			if (requestedPort !== 0 && portErr && portErr.code === "EADDRINUSE") {
				logger.warn(`dente-hw-agent port ${requestedPort} is busy; retrying on ephemeral port`);
				started = await startDenteHwAgentServer({ ...serverOpts, port: 0 });
			} else {
				throw portErr;
			}
		}
		supervisorState.hwAgentServer = started;
		return {
			started: true,
			alreadyRunning: false,
			port: started.port,
			baseUrl: started.baseUrl,
			pairingToken: started.pairingToken,
			...(started.osControlToken ? { osControlToken: started.osControlToken } : {}),
			osControlEnabled: Boolean(started.osControlEnabled),
		};
	} catch (err) {
		logger.warn("Failed to start dente-hw-agent", {
			error: err instanceof Error ? err.message : String(err),
		});
		return {
			started: false,
			error: err instanceof Error ? err.message : String(err),
		};
	}
}

async function ensureEmbeddedBackendStarted(options = {}) {
	const runtimeConfigPath = options.runtimeConfigPath || supervisorState.runtimeConfigPath || null;
	const runtimeConfig = options.runtimeConfig ?? readRuntimeConfig(runtimeConfigPath);
	const workstationConfig =
		options.workstationConfig ??
		(options.userDataDir ? readExistingWorkstationJson(resolveWorkstationFilePath(options.userDataDir)) : null);
	if (options.userDataDir && !supervisorState.trustedLanCaPem) {
		const loadedCa = loadTrustedLanCaCert(options.userDataDir);
		if (loadedCa?.caCertPem) {
			supervisorState.trustedLanCaPem = loadedCa.caCertPem;
		}
	}
	const decision = shouldRunEmbeddedBackend({
		argv: options.argv || process.argv,
		env: options.env || process.env,
		runtimeConfig,
		workstationConfig,
		nodeRole: options.nodeRole || null,
	});
	if (!decision.enabled) {
		if (decision.needsTopologySetup) {
			const setupStatus = {
				mode: "topology_setup_required",
				reason: "needs_topology_setup",
				needsTopologySetup: true,
				nodeRole: null,
				pg: { started: false, skipped: true, reason: "needs_topology_setup" },
				api: { started: false, skipped: true, reason: "needs_topology_setup" },
				hwAgent: { started: false, skipped: true, reason: "needs_topology_setup" },
			};
			supervisorState.embeddedStatus = setupStatus;
			logger.info("Embedded PG/API startup deferred: Pre-Login Topology Step 0 required");
			return setupStatus;
		}
		let hwAgentResult = { started: false, skipped: true, reason: "not_requested" };
		if (decision.runHwAgentOnly && options.startHwAgentOnThinClient) {
			const startedHw = await ensureHwAgentStarted(options);
			hwAgentResult = startedHw.started
				? { started: true, alreadyRunning: Boolean(startedHw.alreadyRunning), port: startedHw.port, baseUrl: startedHw.baseUrl }
				: { started: false, error: startedHw.error };
		}
		const skippedStatus = {
			mode: decision.reason === "thin_client_role_no_local_db" ? "thin_client_hw_agent_only" : "remote_or_disabled",
			reason: decision.reason,
			nodeRole: decision.nodeRole || null,
			runHwAgentOnly: Boolean(decision.runHwAgentOnly),
			pg: { started: false, skipped: true, reason: decision.reason },
			api: { started: false, skipped: true, reason: decision.reason },
			hwAgent: hwAgentResult,
		};
		supervisorState.embeddedStatus = skippedStatus;
		logger.info("Embedded PG/API startup skipped", { reason: decision.reason, nodeRole: decision.nodeRole || null });
		return skippedStatus;
	}

	let vaultSecrets = options.vaultSecrets || null;
	if (!vaultSecrets && options.userDataDir && !options.skipVault) {
		emitStartupProgress("vault", 10, "Расшифровка защищённого хранилища секретов...", options);
		try {
			vaultSecrets = loadOrCreateDesktopSecrets({
				userDataDir: options.userDataDir,
				safeStorage: options.safeStorage,
				cryptoBackend: options.cryptoBackend,
			}).secrets;
		} catch (vaultErr) {
			const errMsg = vaultErr instanceof Error ? vaultErr.message : String(vaultErr);
			emitStartupProgress("error", 100, `Ошибка защищённого хранилища: ${errMsg}`, options);
			const failStatus = {
				mode: "standalone",
				reason: "vault_unavailable",
				pg: { started: false, error: errMsg },
				api: { started: false, skipped: true, reason: "vault_unavailable" },
			};
			supervisorState.embeddedStatus = failStatus;
			return failStatus;
		}
	}

	sharedProcessJobGuard.installProcessExitHooks();
	const { memoryProfile } = configureMemoryGovernor(options);
	let bootSlotState = null;
	let bootSlotPath = null;
	if (options.userDataDir) {
		bootSlotPath = path.join(options.userDataDir, BOOT_SLOT_STATE_FILENAME);
		try {
			bootSlotState = initOrReadBootSlotState(bootSlotPath, options.appVersion || resolveDesktopAppVersion());
			supervisorState.bootSlotState = bootSlotState;
		} catch (slotErr) {
			logger.warn("Failed to read Zero-Brick boot slot state", { error: slotErr instanceof Error ? slotErr.message : String(slotErr) });
		}
	}

	let diskGuard = null;
	let diskSentinelSnapshot = null;
	if (options.userDataDir && !options.skipDiskGuard) {
		try {
			diskGuard = await checkDiskFreeSpaceGuard({
				targetDir: options.userDataDir,
				pgdataSizeBytes: Number(options.pgdataSizeBytes) || 0,
				statfsFn: options.statfsFn || null,
			});
			const sentinel = new DiskSpaceSentinel({ targetDir: options.userDataDir, statfsFn: options.statfsFn || null });
			diskSentinelSnapshot = await sentinel.checkNow();
			supervisorState.diskSentinel = sentinel;
		} catch (diskErr) {
			logger.debug("Disk headroom probe skipped", { error: diskErr instanceof Error ? diskErr.message : String(diskErr) });
		}
	}

	const effectiveRole = decision.nodeRole || options.nodeRole || "solo_local";
	if (!supervisorState.desktopAttestationSecret) {
		supervisorState.desktopAttestationSecret = crypto.randomBytes(32).toString("hex");
	}
	const hwAgentStarted = options.skipHwAgent ? { started: false, skipped: true, reason: "skipped_by_option" } : await ensureHwAgentStarted(options);
	const pgResult = await ensureManagedPostgresStarted({ ...options, nodeRole: effectiveRole, workstationConfig, vaultSecrets, memoryProfile });
	const apiBaseUrl =
		options.apiBaseUrl ||
		supervisorState.apiBaseUrl ||
		resolveApiBaseUrl({ ...options, nodeRole: effectiveRole }, runtimeConfig);
	const apiResult = pgResult.started || options.startApiWithoutPg
		? await ensureManagedApiStarted({
				...options,
				nodeRole: effectiveRole,
				workstationConfig,
				runtimeConfig,
				apiBaseUrl,
				vaultSecrets,
				memoryProfile,
				...(hwAgentStarted.started
					? {
							hwAgentBaseUrl: hwAgentStarted.baseUrl,
							hwAgentToken: hwAgentStarted.pairingToken,
							...(hwAgentStarted.osControlToken ? { osControlToken: hwAgentStarted.osControlToken } : {}),
						}
					: {}),
				desktopAttestationSecret: supervisorState.desktopAttestationSecret,
			})
		: (await probeApiHealth(apiBaseUrl, 300)).reachable
			? { started: true, external: true, apiBaseUrl }
			: { started: false, skipped: true, apiBaseUrl, reason: pgResult.error || pgResult.reason || "postgres_unavailable" };

	if (bootSlotPath && bootSlotState?.pendingVersion) {
		try {
			const bootVerification = await verifyAndCommitOrRollbackBoot({
				statePath: bootSlotPath,
				probeHealthReadyFn: async () => Boolean(apiResult.started),
				restorePgdataFn: options.restorePgdataFn || null,
				timeoutMs: Number.isFinite(options.bootVerifyTimeoutMs) ? options.bootVerifyTimeoutMs : 2_000,
				pollIntervalMs: 250,
			});
			bootSlotState = bootVerification.state;
			supervisorState.bootSlotState = bootSlotState;
		} catch (verifyErr) {
			logger.warn("Zero-Brick boot slot commit/rollback check failed", { error: verifyErr instanceof Error ? verifyErr.message : String(verifyErr) });
		}
	}
	if (!apiResult.started) {
		emitStartupProgress("error", 100, apiResult.reason || pgResult.error || "Ошибка запуска локального сервера", options);
	}

	const hwAgentPublicStatus = hwAgentStarted.started
		? {
				started: true,
				alreadyRunning: Boolean(hwAgentStarted.alreadyRunning),
				port: hwAgentStarted.port,
				baseUrl: hwAgentStarted.baseUrl,
				osControlEnabled: Boolean(hwAgentStarted.osControlEnabled),
			}
		: hwAgentStarted.skipped
			? { started: false, skipped: true, reason: hwAgentStarted.reason }
			: { started: false, error: hwAgentStarted.error };

	const status = {
		mode: "standalone",
		reason: "standalone",
		memoryProfile,
		resourceGovernor: getMemoryGovernorSnapshot(),
		bootSlot: bootSlotState,
		diskGuard,
		diskSentinel: diskSentinelSnapshot,
		pg: pgResult,
		api: apiResult,
		hwAgent: hwAgentPublicStatus,
	};
	supervisorState.embeddedStatus = status;
	return status;
}

async function stopManagedServices() {
	return stopManagedServicesLifecycle(buildLifecycleCtx());
}

async function getLocalServerStatus(options = {}) {
	return collectLocalServerStatus(options, {
		supervisorState,
		activeLocalDbMode,
		getMemoryGovernorSnapshot,
		getStartupProgress,
	});
}

async function switchLocalDatabaseMode(mode, options = {}) {
	const normalized = typeof mode === "string" ? mode.trim() : "";
	if (normalized && !VALID_LOCAL_DB_MODES.has(normalized)) {
		return {
			success: false,
			activeMode: activeLocalDbMode,
			message: `Неподдерживаемый режим БД '${normalized}'. DENTE работает строго на PostgreSQL 18 (embedded-postgres / postgres_native / lan_client).`,
		};
	}
	activeLocalDbMode = normalized || "embedded-postgres";
	const configFile = options.configFilePath || supervisorState.runtimeConfigPath;
	if (configFile) writeRuntimeConfig(configFile, { engine: activeLocalDbMode });
	return {
		success: true,
		activeMode: activeLocalDbMode,
		message: `Режим локальной базы данных переключен на ${activeLocalDbMode}`,
	};
}

module.exports = {
	VALID_LOCAL_DB_MODES,
	DEFAULT_API_STARTUP_TIMEOUT_MS,
	MEMORY_TIER_THRESHOLDS_BYTES,
	MEMORY_GOVERNOR_PROFILES,
	resolveMemoryGovernorProfile,
	configureMemoryGovernor,
	getResourceGovernor,
	acquireResourceLease,
	releaseResourceLease,
	getMemoryGovernorSnapshot,
	readRuntimeConfig,
	writeRuntimeConfig,
	resolveDefaultWebDistDir,
	resolveDesktopAppVersion,
	resolveDefaultApiEntryPath,
	resolveDefaultMigrationsDir,
	shouldRunEmbeddedBackend,
	startLoopbackHttpServer,
	stopLoopbackHttpServer,
	getLoopbackBaseUrl,
	setTrustedLanCaPem,
	getTrustedLanCaPem,
	getActiveApiBaseUrl,
	setActiveApiBaseUrl,
	probePostgresTcpSocket,
	probeApiHealth,
	ensureManagedPostgresStarted,
	ensureManagedApiStarted,
	ensureHwAgentStarted,
	ensureEmbeddedBackendStarted,
	stopManagedServices,
	getLocalServerStatus,
	switchLocalDatabaseMode,
	setStartupProgressListener,
	getStartupProgress,
	emitStartupProgress,
	spawnApiServerProcess: spawn,
	DiskSpaceSentinel,
	probeDiskSpace,
	evaluateDiskSpaceBytes,
	processJobObjectGuard: sharedProcessJobGuard,
};
