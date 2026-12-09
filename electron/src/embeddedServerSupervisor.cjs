/**
 * DENTE Dental CRM — Embedded Loopback HTTP Server, PG18 Supervisor & Runtime Config (Wave B6)
 */

const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { getCachedDesktopSecrets, loadOrCreateDesktopSecrets } = require("./desktopSecretVault.cjs");
const {
	loadSealedAiKeysForServerEnv,
	resolveDesktopAppDataDir,
	resolveDesktopSttModelsDir,
} = require("./aiSecretsAndConnectivityBridge.cjs");
const { resolveConfiguredClinicServerUrl } = require("./lanBeaconDesktopBridge.cjs");
const { createLoopbackServer } = require("./loopbackHttpServer.cjs");
const {
	ensureTargetDatabaseExists,
	initializePg18Cluster,
	resolvePg18BinPaths,
	startPg18Cluster,
	stopPg18Cluster,
} = require("./pg18ProcessManager.cjs");
const {
	ElectronResourceLeaseArbitrator,
	checkDiskFreeSpaceGuard,
	initOrReadBootSlotState,
	verifyAndCommitOrRollbackBoot,
} = require("./zeroBrickFleetGuard.cjs");

const logger = createDesktopLogger("EmbeddedServerSupervisor");

const VALID_LOCAL_DB_MODES = new Set(["embedded-postgres", "postgres_native", "lan_client"]);
const DEFAULT_API_STARTUP_TIMEOUT_MS = 45_000;
const GIB = 1024 * 1024 * 1024;
const MEMORY_TIER_THRESHOLDS_BYTES = {
	potatoMaxBytes: Math.round(4.5 * GIB),
	standardMaxBytes: 10 * GIB,
};
const VALID_MEMORY_TIERS = new Set(["potato", "standard", "pro"]);

const MEMORY_GOVERNOR_PROFILES = {
	potato: {
		tier: "potato",
		apiMaxOldSpaceMb: 640,
		pg: {
			sharedBuffers: "128MB",
			maxConnections: 15,
			maintenanceWorkMem: "32MB",
			workMem: "2MB",
			effectiveCacheSize: "512MB",
			walBuffers: "4MB",
			poolMax: 5,
		},
		resourcePoolBudgetMb: 448,
		hddThrottleBps: 15 * 1024 * 1024,
		cbctMaxVolumeDim: 256,
		allowResidentMlWorkers: false,
		mlIdleUnloadMs: 30_000,
		lowSpecMode: true,
	},
	standard: {
		tier: "standard",
		apiMaxOldSpaceMb: 1024,
		pg: {
			sharedBuffers: "256MB",
			maxConnections: 25,
			maintenanceWorkMem: "64MB",
			workMem: "4MB",
			effectiveCacheSize: "1GB",
			walBuffers: "8MB",
			poolMax: 8,
		},
		resourcePoolBudgetMb: 768,
		hddThrottleBps: 25 * 1024 * 1024,
		cbctMaxVolumeDim: 384,
		allowResidentMlWorkers: false,
		mlIdleUnloadMs: 60_000,
		lowSpecMode: false,
	},
	pro: {
		tier: "pro",
		apiMaxOldSpaceMb: 1536,
		pg: {
			sharedBuffers: "256MB",
			maxConnections: 25,
			maintenanceWorkMem: "64MB",
			workMem: "4MB",
			effectiveCacheSize: "2GB",
			walBuffers: "16MB",
			poolMax: 10,
		},
		resourcePoolBudgetMb: 1536,
		hddThrottleBps: 50 * 1024 * 1024,
		cbctMaxVolumeDim: 512,
		allowResidentMlWorkers: true,
		mlIdleUnloadMs: 300_000,
		lowSpecMode: false,
	},
};

function resolveMemoryGovernorProfile({
	totalMemoryBytes = os.totalmem(),
	env = process.env,
	explicitTier = null,
} = {}) {
	const safeBytes = Number.isFinite(Number(totalMemoryBytes)) && Number(totalMemoryBytes) > 0
		? Number(totalMemoryBytes)
		: os.totalmem();
	const rawOverride = String(explicitTier || env?.DENTE_MEMORY_TIER || "").trim().toLowerCase();
	let tier;
	let overridden = false;
	if (VALID_MEMORY_TIERS.has(rawOverride)) {
		tier = rawOverride;
		overridden = true;
	} else if (safeBytes <= MEMORY_TIER_THRESHOLDS_BYTES.potatoMaxBytes) {
		tier = "potato";
	} else if (safeBytes <= MEMORY_TIER_THRESHOLDS_BYTES.standardMaxBytes) {
		tier = "standard";
	} else {
		tier = "pro";
	}
	const spec = MEMORY_GOVERNOR_PROFILES[tier];
	return {
		tier: spec.tier,
		overridden,
		totalMemoryBytes: safeBytes,
		totalMemoryGb: Number((safeBytes / GIB).toFixed(2)),
		apiMaxOldSpaceMb: spec.apiMaxOldSpaceMb,
		pg: { ...spec.pg },
		resourcePoolBudgetMb: spec.resourcePoolBudgetMb,
		hddThrottleBps: spec.hddThrottleBps,
		cbctMaxVolumeDim: spec.cbctMaxVolumeDim,
		allowResidentMlWorkers: spec.allowResidentMlWorkers,
		mlIdleUnloadMs: spec.mlIdleUnloadMs,
		lowSpecMode: spec.lowSpecMode,
		env: {
			DENTE_MEMORY_TIER: spec.tier,
			DENTE_LOW_SPEC_MODE: spec.lowSpecMode ? "1" : "0",
			DENTE_PG_POOL_MAX: String(spec.pg.poolMax),
			DENTE_ML_IDLE_UNLOAD_MS: String(spec.mlIdleUnloadMs),
			DENTE_CBCT_MAX_DIM: String(spec.cbctMaxVolumeDim),
			DENTE_RESOURCE_POOL_BUDGET_MB: String(spec.resourcePoolBudgetMb),
		},
	};
}

let activeLocalDbMode = "embedded-postgres";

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
	bootSlotState: null,
	lastStartupProgress: {
		stage: "idle",
		progress: 0,
		message: "Ожидание запуска локального сервера...",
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
		);
	}
	supervisorState.memoryProfile = profile;
	return {
		memoryProfile: profile,
		resourceGovernor: supervisorState.resourceGovernor,
	};
}

function getResourceGovernor() {
	if (!supervisorState.resourceGovernor) {
		configureMemoryGovernor();
	}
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
	let usedRamMb = 0;
	const activeLeases = [];
	for (const lease of governor.leases.values()) {
		usedRamMb += lease.grantedRamMb;
		activeLeases.push({
			leaseId: lease.leaseId,
			workload: lease.workload,
			holderId: lease.holderId,
			priority: lease.priority,
			grantedRamMb: lease.grantedRamMb,
			expiresAtMs: lease.expiresAtMs,
		});
	}
	return {
		tier: profile.tier,
		totalMemoryGb: profile.totalMemoryGb,
		apiMaxOldSpaceMb: profile.apiMaxOldSpaceMb,
		pgSharedBuffers: profile.pg.sharedBuffers,
		pgMaxConnections: profile.pg.maxConnections,
		poolBudgetMb: governor.poolBudgetMb,
		usedRamMb,
		availableRamMb: Math.max(0, governor.poolBudgetMb - usedRamMb),
		allowResidentMlWorkers: profile.allowResidentMlWorkers,
		cbctMaxVolumeDim: profile.cbctMaxVolumeDim,
		activeLeases,
	};
}

function setStartupProgressListener(listener) {
	supervisorState.progressListener = typeof listener === "function" ? listener : null;
}

function getStartupProgress() {
	return { ...supervisorState.lastStartupProgress };
}

function emitStartupProgress(stage, progress, message, options = {}) {
	const payload = {
		stage,
		progress: Math.max(0, Math.min(100, Math.round(Number(progress) || 0))),
		message: String(message || ""),
		updatedAt: new Date().toISOString(),
	};
	supervisorState.lastStartupProgress = payload;
	if (typeof options.onProgress === "function") {
		try {
			options.onProgress(payload);
		} catch (err) {
			logger.warn("Startup progress callback threw", err);
		}
	}
	if (typeof supervisorState.progressListener === "function") {
		try {
			supervisorState.progressListener(payload);
		} catch (err) {
			logger.warn("Startup progress listener threw", err);
		}
	}
	return payload;
}

function resolveDefaultWebDistDir() {
	const electronDir = path.resolve(__dirname, "..");
	const candidates = [
		process.resourcesPath ? path.join(process.resourcesPath, "web", "dist") : null,
		path.join(electronDir, "resources", "web", "dist"),
		path.resolve(__dirname, "../../apps/web/dist"),
	].filter(Boolean);
	for (const candidate of candidates) {
		if (fs.existsSync(path.join(candidate, "index.html"))) {
			return candidate;
		}
	}
	return path.resolve(__dirname, "../../apps/web/dist");
}

function resolveDefaultApiEntryPath() {
	const electronDir = path.resolve(__dirname, "..");
	const candidates = [
		process.resourcesPath ? path.join(process.resourcesPath, "api", "dist", "server.js") : null,
		path.join(electronDir, "resources", "api", "dist", "server.js"),
		path.resolve(__dirname, "../../apps/api/dist/server.js"),
	].filter(Boolean);
	for (const candidate of candidates) {
		if (fs.existsSync(candidate)) {
			return candidate;
		}
	}
	return null;
}

function resolveDefaultMigrationsDir() {
	const electronDir = path.resolve(__dirname, "..");
	const candidates = [
		process.resourcesPath ? path.join(process.resourcesPath, "api", "drizzle") : null,
		path.join(electronDir, "resources", "api", "drizzle"),
		path.resolve(__dirname, "../../apps/api/drizzle"),
	].filter(Boolean);
	for (const candidate of candidates) {
		if (fs.existsSync(candidate)) {
			return candidate;
		}
	}
	return null;
}

function shouldRunEmbeddedBackend({ argv = process.argv, env = process.env, runtimeConfig = {} } = {}) {
	if (env.DENTE_DISABLE_EMBEDDED_SERVER === "1") {
		return { enabled: false, reason: "disabled_by_env" };
	}
	if (Array.isArray(argv) && argv.includes("--remote")) {
		return { enabled: false, reason: "remote_cli_flag" };
	}
	if (typeof env.DENTE_API_URL === "string" && env.DENTE_API_URL.trim().length > 0) {
		return { enabled: false, reason: "external_api_url" };
	}
	if (typeof env.DENTE_WEB_URL === "string" && env.DENTE_WEB_URL.trim().length > 0) {
		return { enabled: false, reason: "external_web_url" };
	}
	if (resolveConfiguredClinicServerUrl(runtimeConfig)) {
		return { enabled: false, reason: "configured_clinic_server" };
	}
	const configuredEngine = runtimeConfig.engine || activeLocalDbMode;
	if (configuredEngine === "lan_client") {
		return { enabled: false, reason: "lan_client_mode" };
	}
	return { enabled: true, reason: "standalone" };
}

function readRuntimeConfig(runtimeConfigPath) {
	if (!runtimeConfigPath || !fs.existsSync(runtimeConfigPath)) return {};
	try {
		const parsed = JSON.parse(fs.readFileSync(runtimeConfigPath, "utf8"));
		return parsed && typeof parsed === "object" ? parsed : {};
	} catch (err) {
		logger.warn("Failed to parse runtime.json", {
			runtimeConfigPath,
			error: err instanceof Error ? err.message : String(err),
		});
		return {};
	}
}

function writeRuntimeConfig(runtimeConfigPath, patch) {
	if (!runtimeConfigPath) return null;
	try {
		const current = readRuntimeConfig(runtimeConfigPath);
		const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
		fs.mkdirSync(path.dirname(runtimeConfigPath), { recursive: true });
		fs.writeFileSync(runtimeConfigPath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
		return next;
	} catch (err) {
		logger.warn("Failed to persist runtime.json", {
			runtimeConfigPath,
			error: err instanceof Error ? err.message : String(err),
		});
		return null;
	}
}

function resolveApiBaseUrl(options = {}, runtimeConfig = {}) {
	if (options.apiBaseUrl) return String(options.apiBaseUrl).replace(/\/+$/, "");
	const clinicUrl = resolveConfiguredClinicServerUrl(runtimeConfig);
	if (clinicUrl) return clinicUrl;
	const apiPort = Number(options.apiPort || runtimeConfig.apiPort || process.env.API_PORT || 4100);
	return `http://127.0.0.1:${apiPort}`;
}

async function startLoopbackHttpServer(options = {}) {
	if (supervisorState.server && supervisorState.loopbackUrl) {
		return {
			port: supervisorState.loopbackPort,
			url: supervisorState.loopbackUrl,
			apiBaseUrl: supervisorState.apiBaseUrl,
			runtimeConfigPath: supervisorState.runtimeConfigPath,
		};
	}

	const runtimeConfigPath = options.runtimeConfigPath || null;
	const existingConfig = readRuntimeConfig(runtimeConfigPath);
	const webDistDir = options.webDistDir || resolveDefaultWebDistDir();
	const apiBaseUrl = resolveApiBaseUrl(options, existingConfig);
	const requestedPort =
		options.port !== undefined
			? Number(options.port)
			: process.env.DENTE_DESKTOP_PORT !== undefined
				? Number(process.env.DENTE_DESKTOP_PORT)
				: Number(existingConfig.loopbackPort || 0);

	const server = createLoopbackServer({
		webDistDir,
		getApiBaseUrl: () => supervisorState.apiBaseUrl || apiBaseUrl,
	});

	const listenWithPort = (portToTry) =>
		new Promise((resolve, reject) => {
			server.once("error", reject);
			server.listen(portToTry, "127.0.0.1", () => {
				server.removeListener("error", reject);
				resolve(server.address());
			});
		});

	let addressInfo;
	try {
		addressInfo = await listenWithPort(Number.isFinite(requestedPort) ? requestedPort : 0);
	} catch (err) {
		if (requestedPort !== 0 && err && err.code === "EADDRINUSE") {
			logger.warn(`Loopback port ${requestedPort} is busy, falling back to ephemeral port`);
			addressInfo = await listenWithPort(0);
		} else {
			throw err;
		}
	}

	const port = typeof addressInfo === "object" && addressInfo ? addressInfo.port : 0;
	const url = `http://127.0.0.1:${port}`;

	supervisorState.server = server;
	supervisorState.loopbackPort = port;
	supervisorState.loopbackUrl = url;
	supervisorState.apiBaseUrl = apiBaseUrl;
	supervisorState.webDistDir = webDistDir;
	supervisorState.runtimeConfigPath = runtimeConfigPath;

	if (runtimeConfigPath) {
		writeRuntimeConfig(runtimeConfigPath, {
			loopbackPort: port,
			loopbackUrl: url,
			apiBaseUrl,
			engine: activeLocalDbMode,
		});
	}

	return { port, url, apiBaseUrl, runtimeConfigPath };
}

async function stopLoopbackHttpServer() {
	const srv = supervisorState.server;
	if (!srv) return;
	if (typeof srv.closeAllConnections === "function") srv.closeAllConnections();
	await new Promise((resolve) => {
		srv.close((err) => {
			if (err) logger.warn("Error closing loopback HTTP server", { error: err.message });
			resolve();
		});
	});
	supervisorState.server = null;
	supervisorState.loopbackPort = null;
	supervisorState.loopbackUrl = null;
}

function getLoopbackBaseUrl() {
	return supervisorState.loopbackUrl;
}

async function probePostgresTcpSocket(host = "127.0.0.1", port = 5432, timeoutMs = 250) {
	return new Promise((resolve) => {
		const start = Date.now();
		const socket = new net.Socket();
		let settled = false;

		const finish = (connected, latency) => {
			if (settled) return;
			settled = true;
			socket.destroy();
			resolve({ connected, latencyMs: latency, host, port });
		};

		socket.setTimeout(timeoutMs);
		socket.on("connect", () => finish(true, Math.max(1, Date.now() - start)));
		socket.on("timeout", () => finish(false, timeoutMs));
		socket.on("error", () => finish(false, Math.max(1, Date.now() - start)));

		try {
			socket.connect(port, host);
		} catch (err) {
			logger.debug("Postgres TCP socket connect threw synchronously", {
				host,
				port,
				error: err instanceof Error ? err.message : String(err),
			});
			finish(false, 0);
		}
	});
}

async function probeApiHealth(apiBaseUrl, timeoutMs = 400) {
	if (!apiBaseUrl) return { reachable: false, error: "API URL не задан" };
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	if (typeof timer.unref === "function") timer.unref();

	try {
		const res = await fetch(`${apiBaseUrl.replace(/\/+$/, "")}/api/health`, {
			method: "GET",
			signal: controller.signal,
		});
		return { reachable: res.ok, statusCode: res.status };
	} catch (err) {
		return { reachable: false, error: err instanceof Error ? err.message : String(err) };
	} finally {
		clearTimeout(timer);
	}
}

async function inspectPgDataDirectory(pgDataDir) {
	if (!pgDataDir || !fs.existsSync(pgDataDir)) {
		return { exists: false, pgVersion: null };
	}
	let pgVersion = null;
	try {
		const verPath = path.join(pgDataDir, "PG_VERSION");
		if (fs.existsSync(verPath)) pgVersion = fs.readFileSync(verPath, "utf8").trim();
	} catch (err) {
		logger.debug("Could not read PG_VERSION", { pgDataDir, error: err instanceof Error ? err.message : String(err) });
	}
	return { exists: true, pgVersion };
}

function buildDatabaseUrl({ pgHost, pgPort, pgUser, pgPassword, pgDatabase }) {
	const encodedUser = encodeURIComponent(pgUser);
	const encodedPass = encodeURIComponent(pgPassword);
	const encodedDb = encodeURIComponent(pgDatabase);
	return `postgres://${encodedUser}:${encodedPass}@${pgHost}:${pgPort}/${encodedDb}`;
}

async function ensureManagedPostgresStarted(options = {}) {
	const pgHost = options.pgHost || process.env.DENTE_PG_HOST || "127.0.0.1";
	const pgPort = Number.parseInt(String(options.pgPort || process.env.DENTE_PG_PORT || "5432"), 10) || 5432;
	const pgUser = options.pgUser || process.env.DENTE_PG_USER || "postgres";
	const pgDatabase = options.pgDatabase || process.env.DENTE_PG_DATABASE || "dental_crm";

	const existingProbe = await probePostgresTcpSocket(pgHost, pgPort, 250);
	if (existingProbe.connected) {
		return { started: true, external: true, port: pgPort, host: pgHost };
	}

	const pgDataDir = options.pgDataDir || (options.userDataDir ? path.join(options.userDataDir, "pgdata") : null);
	if (!pgDataDir) return { started: false, reason: "PGDATA path not specified" };

	const pgBins = options.pgBins || resolvePg18BinPaths(options);
	if (!pgBins.found) {
		return {
			started: false,
			error: `PostgreSQL 18 binaries (pg_ctl.exe/initdb.exe/postgres.exe) not found. Checked: ${pgBins.checked.join("; ")}`,
		};
	}

	const cachedSecrets = options.vaultSecrets || getCachedDesktopSecrets(options.userDataDir);
	const pgPassword = options.pgPassword || cachedSecrets?.pgPassword || process.env.DENTE_PG_PASSWORD || "";
	if (!pgPassword) {
		return {
			started: false,
			error: "PG18 password unavailable from DesktopSecretVault (refusing hardcoded default password).",
		};
	}

	const { memoryProfile } = configureMemoryGovernor(options);

	try {
		const isFreshCluster = !fs.existsSync(path.join(pgDataDir, "PG_VERSION"));
		if (isFreshCluster) {
			emitStartupProgress("pg_init", 25, "Инициализация локального кластера PostgreSQL 18...", options);
			await initializePg18Cluster({
				pgDataDir,
				pgUser,
				pgPassword,
				initDbPath: pgBins.initDbPath,
				execFn: options.execFn,
			});
		}

		emitStartupProgress(
			"pg_start",
			45,
			`Запуск PostgreSQL 18 (профиль ${memoryProfile.tier} / ${memoryProfile.pg.sharedBuffers}, max_conn=${memoryProfile.pg.maxConnections})...`,
			options,
		);
		await startPg18Cluster({
			pgDataDir,
			pgPort,
			pgHost,
			pgCtlPath: pgBins.pgCtlPath,
			logFilePath: options.pgLogFilePath,
			memoryProfile,
			execFn: options.execFn,
		});

		if (!options.skipEnsureDatabase) {
			await ensureTargetDatabaseExists({
				pgHost,
				pgPort,
				pgUser,
				pgPassword,
				pgDatabase,
				psqlPath: pgBins.psqlPath,
				execFn: options.execFn,
			});
		}

		supervisorState.managedPg = {
			pgDataDir,
			pgCtlPath: pgBins.pgCtlPath,
			pgHost,
			pgPort,
			pgUser,
			pgDatabase,
			execFn: options.execFn,
		};
		supervisorState.pgDataDir = pgDataDir;
		activeLocalDbMode = "embedded-postgres";
		return {
			started: true,
			external: false,
			port: pgPort,
			host: pgHost,
			pgDataDir,
			pgBinDir: pgBins.binDir,
			memoryTier: memoryProfile.tier,
			pgProfile: memoryProfile.pg,
		};
	} catch (err) {
		logger.warn("Managed PostgreSQL 18 start failed", {
			error: err instanceof Error ? err.message : String(err),
		});
		return { started: false, error: err instanceof Error ? err.message : String(err) };
	}
}

async function ensureManagedApiStarted(options = {}) {
	const runtimeConfig = options.runtimeConfig ?? readRuntimeConfig(options.runtimeConfigPath);
	const apiBaseUrl = options.apiBaseUrl || supervisorState.apiBaseUrl || resolveApiBaseUrl(options, runtimeConfig);
	const existingHealth = await probeApiHealth(apiBaseUrl, 300);
	if (existingHealth.reachable) {
		return { started: true, external: true, apiBaseUrl };
	}

	let parsedUrl;
	try {
		parsedUrl = new URL(apiBaseUrl);
	} catch (err) {
		return { started: false, apiBaseUrl, reason: err instanceof Error ? err.message : String(err) };
	}
	if (parsedUrl.hostname !== "127.0.0.1" && parsedUrl.hostname !== "localhost") {
		return { started: false, skipped: true, apiBaseUrl, reason: "remote_api_host" };
	}

	const runningChild = supervisorState.apiChildProcess;
	if (runningChild && !runningChild.killed && runningChild.exitCode === null) {
		return { started: true, external: false, pid: runningChild.pid ?? null, apiBaseUrl };
	}

	const apiEntryPath = options.apiEntryPath || resolveDefaultApiEntryPath();
	if (!apiEntryPath || !fs.existsSync(apiEntryPath)) {
		return { started: false, apiBaseUrl, reason: "API server bundle not found" };
	}

	const apiPort = parsedUrl.port || "4100";
	const vaultSecrets = options.vaultSecrets || getCachedDesktopSecrets(options.userDataDir);
	const pgHost = options.pgHost || process.env.DENTE_PG_HOST || "127.0.0.1";
	const pgPort = Number.parseInt(String(options.pgPort || process.env.DENTE_PG_PORT || "5432"), 10) || 5432;
	const pgUser = options.pgUser || process.env.DENTE_PG_USER || "postgres";
	const pgDatabase = options.pgDatabase || process.env.DENTE_PG_DATABASE || "dental_crm";
	const pgPassword = options.pgPassword || vaultSecrets?.pgPassword || process.env.DENTE_PG_PASSWORD || "";
	const migrationsDir = options.migrationsDir || resolveDefaultMigrationsDir();
	const webOrigin =
		options.webOrigin ||
		supervisorState.loopbackUrl ||
		(runtimeConfig.loopbackUrl ? String(runtimeConfig.loopbackUrl) : "http://127.0.0.1:5173");

	const nodeRole = String(
		options.nodeRole ||
			runtimeConfig.nodeRole ||
			process.env.DENTE_NODE_ROLE ||
			"client_workstation",
	);
	const resolvedApiHost = nodeRole === "server_host" ? "0.0.0.0" : "127.0.0.1";

	const appDataDir = options.userDataDir ? resolveDesktopAppDataDir(options.userDataDir) : null;
	const sttModelsDir = options.userDataDir ? resolveDesktopSttModelsDir(options.userDataDir) : null;
	const sealedAiEnv = options.userDataDir
		? loadSealedAiKeysForServerEnv(options.userDataDir, {
				safeStorage: options.safeStorage,
				cryptoBackend: options.cryptoBackend,
			})
		: {};

	const { memoryProfile } = configureMemoryGovernor(options);
	const childEnv = {
		...process.env,
		ELECTRON_RUN_AS_NODE: "1",
		API_HOST: resolvedApiHost,
		API_PORT: String(apiPort),
		DENTE_PG_PORT: String(pgPort),
		DENTE_HDD_MODE: process.env.DENTE_HDD_MODE || "1",
		...memoryProfile.env,
		...(appDataDir ? { DENTE_DATA_DIR: appDataDir } : {}),
		...(sttModelsDir ? { DENTE_ON_DEVICE_STT_DIR: sttModelsDir } : {}),
		...sealedAiEnv,
		WEB_ORIGIN: webOrigin,
		...(migrationsDir ? { DENTE_MIGRATIONS_DIR: migrationsDir } : {}),
		...(pgPassword ? { DATABASE_URL: buildDatabaseUrl({ pgHost, pgPort, pgUser, pgPassword, pgDatabase }) } : {}),
		...(vaultSecrets
			? {
					AUTH_TOKEN_SECRET: vaultSecrets.authTokenSecret,
					CLINIC_ENCRYPTION_KEY: vaultSecrets.clinicEncryptionKey,
					DENTE_VAULT_SERVICE_TOKEN: vaultSecrets.vaultServiceToken,
					DENTE_SETTINGS_ADMIN_SECRET: vaultSecrets.settingsAdminSecret,
					DENTE_SCHEDULE_ADMIN_SECRET: vaultSecrets.scheduleAdminSecret,
					DENTE_CLINICAL_ADMIN_SECRET: vaultSecrets.clinicalAdminSecret,
					DENTE_COMMUNICATION_RECEIPT_SECRET: vaultSecrets.communicationReceiptSecret,
					DENTE_WEBHOOK_SECRET: vaultSecrets.webhookSecret,
				}
			: {}),
		...(options.env || {}),
	};

	const spawnFn = typeof options.spawnFn === "function" ? options.spawnFn : spawn;
	let earlyExitInfo = null;
	emitStartupProgress(
		"api_start",
		70,
		`Запуск локального сервера (профиль ${memoryProfile.tier}, лимит V8 ${memoryProfile.apiMaxOldSpaceMb} МБ)...`,
		options,
	);

	try {
		const child = spawnFn(
			options.nodeExecPath || process.execPath,
			[`--max-old-space-size=${memoryProfile.apiMaxOldSpaceMb}`, apiEntryPath],
			{
				env: childEnv,
				cwd: path.dirname(apiEntryPath),
				stdio: ["ignore", "pipe", "pipe"],
				windowsHide: true,
			},
		);
		supervisorState.apiChildProcess = child;

		if (child.stderr && typeof child.stderr.on === "function") {
			child.stderr.on("data", (chunk) => {
				const text = String(chunk).trim();
				if (text) logger.warn("Managed API stderr", { text: text.slice(0, 400) });
			});
		}
		if (typeof child.on === "function") {
			child.on("error", (err) => {
				earlyExitInfo = err instanceof Error ? err.message : String(err);
				logger.warn("Managed API process error", { error: earlyExitInfo });
			});
			child.on("exit", (code, signal) => {
				if (supervisorState.apiChildProcess === child) {
					supervisorState.apiChildProcess = null;
				}
				earlyExitInfo = `exited (code=${code ?? "null"}, signal=${signal ?? "null"})`;
				logger.info("Managed API process stopped", { code, signal });
			});
		}

		const timeoutMs = Number.isFinite(options.startupTimeoutMs)
			? Math.max(0, options.startupTimeoutMs)
			: DEFAULT_API_STARTUP_TIMEOUT_MS;
		const deadline = Date.now() + timeoutMs;
		while (Date.now() <= deadline) {
			if (earlyExitInfo) {
				return { started: false, external: false, pid: null, apiBaseUrl, reason: earlyExitInfo };
			}
			const health = await probeApiHealth(apiBaseUrl, 300);
			if (health.reachable) {
				emitStartupProgress("ready", 100, "Локальный сервер DENTE готов к работе", options);
				return {
					started: true,
					external: false,
					pid: child.pid ?? null,
					apiBaseUrl,
					memoryTier: memoryProfile.tier,
					apiMaxOldSpaceMb: memoryProfile.apiMaxOldSpaceMb,
				};
			}
			if (Date.now() >= deadline) break;
			await delay(200, undefined, { ref: false });
		}

		return {
			started: false,
			external: false,
			pid: child.pid ?? null,
			apiBaseUrl,
			reason: earlyExitInfo || `API startup health timeout (${timeoutMs}ms)`,
		};
	} catch (err) {
		return {
			started: false,
			external: false,
			apiBaseUrl,
			reason: err instanceof Error ? err.message : String(err),
		};
	}
}

async function ensureEmbeddedBackendStarted(options = {}) {
	const runtimeConfigPath = options.runtimeConfigPath || supervisorState.runtimeConfigPath || null;
	const runtimeConfig = options.runtimeConfig ?? readRuntimeConfig(runtimeConfigPath);
	const decision = shouldRunEmbeddedBackend({
		argv: options.argv || process.argv,
		env: options.env || process.env,
		runtimeConfig,
	});

	if (!decision.enabled) {
		const skippedStatus = {
			mode: "remote_or_disabled",
			reason: decision.reason,
			pg: { started: false, skipped: true, reason: decision.reason },
			api: { started: false, skipped: true, reason: decision.reason },
		};
		supervisorState.embeddedStatus = skippedStatus;
		logger.info("Embedded PG/API startup skipped", { reason: decision.reason });
		return skippedStatus;
	}

	let vaultSecrets = options.vaultSecrets || null;
	if (!vaultSecrets && options.userDataDir && !options.skipVault) {
		emitStartupProgress("vault", 10, "Расшифровка защищённого хранилища секретов...", options);
		try {
			const loadedVault = loadOrCreateDesktopSecrets({
				userDataDir: options.userDataDir,
				safeStorage: options.safeStorage,
				cryptoBackend: options.cryptoBackend,
			});
			vaultSecrets = loadedVault.secrets;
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

	const { memoryProfile } = configureMemoryGovernor(options);
	let bootSlotState = null;
	let bootSlotPath = null;
	if (options.userDataDir) {
		bootSlotPath = path.join(options.userDataDir, "boot-slot-state.json");
		try {
			bootSlotState = initOrReadBootSlotState(bootSlotPath, options.appVersion || "1.0.0");
			supervisorState.bootSlotState = bootSlotState;
		} catch (slotErr) {
			logger.warn("Failed to read Zero-Brick boot slot state", {
				error: slotErr instanceof Error ? slotErr.message : String(slotErr),
			});
		}
	}

	let diskGuard = null;
	if (options.userDataDir && !options.skipDiskGuard) {
		try {
			diskGuard = await checkDiskFreeSpaceGuard({
				targetDir: options.userDataDir,
				pgdataSizeBytes: Number(options.pgdataSizeBytes) || 0,
				statfsFn: options.statfsFn || null,
			});
			if (!diskGuard.ok) {
				logger.warn("Zero-Brick disk free space floor breached during startup", diskGuard);
			}
		} catch (diskErr) {
			logger.debug("Disk headroom probe skipped", {
				error: diskErr instanceof Error ? diskErr.message : String(diskErr),
			});
		}
	}

	const pgResult = await ensureManagedPostgresStarted({
		userDataDir: options.userDataDir,
		pgDataDir: options.pgDataDir,
		pgHost: options.pgHost,
		pgPort: options.pgPort,
		pgUser: options.pgUser,
		pgPassword: options.pgPassword,
		pgDatabase: options.pgDatabase,
		pgBins: options.pgBins,
		pgBinDir: options.pgBinDir,
		execFn: options.execFn,
		skipEnsureDatabase: options.skipEnsureDatabase,
		vaultSecrets,
		memoryProfile,
		onProgress: options.onProgress,
	});

	const apiBaseUrl = options.apiBaseUrl || supervisorState.apiBaseUrl || resolveApiBaseUrl(options, runtimeConfig);
	let apiResult;
	if (pgResult.started || options.startApiWithoutPg) {
		apiResult = await ensureManagedApiStarted({
			...options,
			runtimeConfig,
			apiBaseUrl,
			vaultSecrets,
			memoryProfile,
		});
	} else {
		const health = await probeApiHealth(apiBaseUrl, 300);
		apiResult = health.reachable
			? { started: true, external: true, apiBaseUrl }
			: {
					started: false,
					skipped: true,
					apiBaseUrl,
					reason: pgResult.error || pgResult.reason || "postgres_unavailable",
				};
	}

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
			logger.warn("Zero-Brick boot slot commit/rollback check failed", {
				error: verifyErr instanceof Error ? verifyErr.message : String(verifyErr),
			});
		}
	}

	if (!apiResult.started) {
		emitStartupProgress(
			"error",
			100,
			apiResult.reason || pgResult.error || "Ошибка запуска локального сервера",
			options,
		);
	}

	const status = {
		mode: "standalone",
		reason: "standalone",
		memoryProfile,
		resourceGovernor: getMemoryGovernorSnapshot(),
		bootSlot: bootSlotState,
		diskGuard,
		pg: pgResult,
		api: apiResult,
	};
	supervisorState.embeddedStatus = status;
	return status;
}

async function stopManagedServices() {
	await stopLoopbackHttpServer();
	const child = supervisorState.apiChildProcess;
	if (child) {
		supervisorState.apiChildProcess = null;
		if (child.exitCode === null && !child.killed) {
			try {
				child.kill("SIGTERM");
				await once(child, "exit", { signal: AbortSignal.timeout(5000) });
			} catch (err) {
				logger.debug("Managed API child did not exit cleanly on SIGTERM, escalating", {
					error: err instanceof Error ? err.message : String(err),
				});
				if (child.exitCode === null) {
					try {
						child.kill("SIGKILL");
					} catch (killErr) {
						logger.warn("Failed to force-kill managed API child process", killErr);
					}
				}
			}
		}
	}
	if (supervisorState.managedPg) {
		const managedPg = supervisorState.managedPg;
		supervisorState.managedPg = null;
		try {
			await stopPg18Cluster({
				pgDataDir: managedPg.pgDataDir,
				pgCtlPath: managedPg.pgCtlPath,
				execFn: managedPg.execFn,
			});
		} catch (err) {
			logger.warn("Failed to stop managed PostgreSQL 18 cleanly", err);
		}
	}
	if (supervisorState.resourceGovernor) {
		supervisorState.resourceGovernor.leases.clear();
	}
	supervisorState.embeddedStatus = null;
}

async function getLocalServerStatus(options = {}) {
	const pgHost = options.pgHost || process.env.DENTE_PG_HOST || "127.0.0.1";
	const pgPort = Number.parseInt(String(options.pgPort || process.env.DENTE_PG_PORT || "5432"), 10) || 5432;
	const apiBaseUrl = options.apiBaseUrl || supervisorState.apiBaseUrl || resolveApiBaseUrl(options);

	const [pgProbe, apiProbe, pgDirInfo] = await Promise.all([
		probePostgresTcpSocket(pgHost, pgPort, 250),
		probeApiHealth(apiBaseUrl, 400),
		inspectPgDataDirectory(options.pgDataDir || supervisorState.pgDataDir),
	]);

	const pgReachable = pgProbe.connected;
	const apiReachable = apiProbe.reachable;
	const isOffline = !pgReachable && !apiReachable;
	const pendingMutationsCount = typeof options.pendingMutationsCount === "number" ? options.pendingMutationsCount : 0;

	return {
		isRunning: pgReachable,
		pgReady: pgReachable,
		apiReachable,
		status: pgReachable && apiReachable ? "online" : pgReachable || apiReachable ? "degraded" : "unreachable",
		engine: activeLocalDbMode === "lan_client" ? "postgres_native" : activeLocalDbMode,
		host: pgHost,
		port: pgPort,
		databaseName: process.env.DENTE_PG_DATABASE || "dental_crm",
		latencyMs: pgProbe.connected ? pgProbe.latencyMs : null,
		canAcceptWrites: pgReachable,
		isOfflineCapable: true,
		pendingMutationsCount,
		pendingMutationsVerified: apiReachable,
		syncMode: isOffline ? "offline_buffer" : activeLocalDbMode === "lan_client" ? "lan_client_sync" : "lan_primary_sync",
		tcpSocketReachable: pgReachable,
		loopbackUrl: supervisorState.loopbackUrl,
		loopbackPort: supervisorState.loopbackPort,
		apiBaseUrl,
		pgDataDir: options.pgDataDir || supervisorState.pgDataDir,
		pgVersion: pgDirInfo.pgVersion,
		managedPgRunning: Boolean(supervisorState.managedPg),
		managedApiPid: supervisorState.apiChildProcess?.pid ?? null,
		memoryGovernor: getMemoryGovernorSnapshot(),
		bootSlot: supervisorState.bootSlotState,
		embeddedBackend: supervisorState.embeddedStatus,
		startupProgress: getStartupProgress(),
	};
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
	resolveDefaultApiEntryPath,
	resolveDefaultMigrationsDir,
	shouldRunEmbeddedBackend,
	startLoopbackHttpServer,
	stopLoopbackHttpServer,
	getLoopbackBaseUrl,
	probePostgresTcpSocket,
	probeApiHealth,
	ensureManagedPostgresStarted,
	ensureManagedApiStarted,
	ensureEmbeddedBackendStarted,
	stopManagedServices,
	getLocalServerStatus,
	switchLocalDatabaseMode,
	setStartupProgressListener,
	getStartupProgress,
	emitStartupProgress,
	spawnApiServerProcess: spawn,
};
