/**
 * DENTE Dental CRM — Embedded Supervisor Runtime Paths, Config & Network Probes (Wave W24)
 */

const fs = require("node:fs");
const https = require("node:https");
const net = require("node:net");
const path = require("node:path");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { createLoopbackServer } = require("./loopbackHttpServer.cjs");
const {
	DEFAULT_LAN_HTTPS_PORT,
	resolveConfiguredClinicServerUrl,
} = require("./lanBeaconDesktopBridge.cjs");
const {
	EMBEDDED_DB_NODE_ROLES,
	THIN_CLIENT_NODE_ROLES,
	isThinClientRole,
} = require("./workstationIdentityBridge.cjs");
const { writeJsonDurableSync } = require("./zeroBrickFleetGuard.cjs");

const logger = createDesktopLogger("SupervisorRuntimeHelpers");

const VALID_LOCAL_DB_MODES = new Set(["embedded-postgres", "postgres_native", "lan_client"]);
const DEFAULT_LOCAL_LOOPBACK_API_PORT = 4100;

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

function shouldRunEmbeddedBackend({
	argv = process.argv,
	env = process.env,
	runtimeConfig = {},
	workstationConfig = null,
	nodeRole = null,
	activeLocalDbMode = "embedded-postgres",
} = {}) {
	if (env.DENTE_DISABLE_EMBEDDED_SERVER === "1") {
		return { enabled: false, reason: "disabled_by_env", runHwAgentOnly: false };
	}
	if (Array.isArray(argv) && argv.includes("--remote")) {
		return { enabled: false, reason: "remote_cli_flag", runHwAgentOnly: true };
	}

	const effectiveRole =
		(typeof nodeRole === "string" && nodeRole.trim()) ||
		(workstationConfig && typeof workstationConfig.nodeRole === "string" && workstationConfig.nodeRole.trim()) ||
		(typeof runtimeConfig.nodeRole === "string" && runtimeConfig.nodeRole.trim()) ||
		(typeof env.DENTE_NODE_ROLE === "string" && env.DENTE_NODE_ROLE.trim()) ||
		null;

	// HYB-GAP-3 Hard Invariant: thin client & cloud_saas (without branch_cache) NEVER launch PG18 or Fastify API.
	if (effectiveRole && isThinClientRole(effectiveRole)) {
		return {
			enabled: false,
			reason: "thin_client_role_no_local_db",
			nodeRole: effectiveRole,
			runHwAgentOnly: true,
		};
	}

	// Clean first launch without configured nodeRole MUST signal needsTopologySetup for Pre-Login Step 0.
	if (
		workstationConfig &&
		workstationConfig.needsTopologySetup === true &&
		!effectiveRole &&
		!runtimeConfig.engine
	) {
		return {
			enabled: false,
			reason: "needs_topology_setup",
			needsTopologySetup: true,
			nodeRole: null,
			runHwAgentOnly: false,
		};
	}

	if (typeof env.DENTE_API_URL === "string" && env.DENTE_API_URL.trim().length > 0) {
		return { enabled: false, reason: "external_api_url", runHwAgentOnly: true };
	}
	if (typeof env.DENTE_WEB_URL === "string" && env.DENTE_WEB_URL.trim().length > 0) {
		return { enabled: false, reason: "external_web_url", runHwAgentOnly: true };
	}
	if (resolveConfiguredClinicServerUrl(runtimeConfig)) {
		return { enabled: false, reason: "configured_clinic_server", runHwAgentOnly: true };
	}
	const configuredEngine = runtimeConfig.engine || activeLocalDbMode;
	if (configuredEngine === "lan_client") {
		return { enabled: false, reason: "lan_client_mode", runHwAgentOnly: true };
	}
	const resolvedRole = effectiveRole && EMBEDDED_DB_NODE_ROLES.has(effectiveRole) ? effectiveRole : "solo_local";
	return { enabled: true, reason: resolvedRole === "solo_local" ? "standalone" : resolvedRole, nodeRole: resolvedRole };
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
		writeJsonDurableSync(runtimeConfigPath, next, { mode: 0o600 });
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
	const clinicUrl = resolveConfiguredClinicServerUrl(runtimeConfig, options.workstationConfig || null);
	if (clinicUrl) return clinicUrl;
	const effectiveRole =
		options.nodeRole ||
		options.workstationConfig?.nodeRole ||
		runtimeConfig.nodeRole ||
		process.env.DENTE_NODE_ROLE ||
		null;
	if (effectiveRole === "server_host") {
		const httpsPort = Number(
			options.httpsPort ||
				runtimeConfig.httpsPort ||
				process.env.DENTE_LAN_HTTPS_PORT ||
				DEFAULT_LAN_HTTPS_PORT,
		);
		return `https://127.0.0.1:${httpsPort}`;
	}
	const apiPort = Number(options.apiPort || runtimeConfig.apiPort || process.env.API_PORT || DEFAULT_LOCAL_LOOPBACK_API_PORT);
	return `http://127.0.0.1:${apiPort}`;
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

async function probeApiHealth(apiBaseUrl, timeoutMs = 400, options = {}) {
	if (!apiBaseUrl) return { reachable: false, error: "API URL не задан" };
	const cleanBase = apiBaseUrl.replace(/\/+$/, "");

	if (cleanBase.startsWith("https://") && typeof options.caCertPem === "string" && options.caCertPem.trim()) {
		return await new Promise((resolve) => {
			let settled = false;
			const finish = (result) => {
				if (settled) return;
				settled = true;
				resolve(result);
			};
			try {
				const parsed = new URL(`${cleanBase}/api/health`);
				const req = https.request(
					{
						hostname: parsed.hostname,
						port: parsed.port ? Number(parsed.port) : DEFAULT_LAN_HTTPS_PORT,
						path: `${parsed.pathname}${parsed.search}`,
						method: "GET",
						ca: options.caCertPem,
						rejectUnauthorized: true,
						timeout: timeoutMs,
					},
					(res) => {
						res.resume();
						const statusCode = res.statusCode || 0;
						finish({ reachable: statusCode >= 200 && statusCode < 300, statusCode });
					},
				);
				req.on("timeout", () => req.destroy(new Error(`Health probe timeout (${timeoutMs}ms)`)));
				req.on("error", (err) => {
					finish({ reachable: false, error: err instanceof Error ? err.message : String(err) });
				});
				req.end();
			} catch (err) {
				finish({ reachable: false, error: err instanceof Error ? err.message : String(err) });
			}
		});
	}

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	if (typeof timer.unref === "function") timer.unref();

	try {
		const res = await fetch(`${cleanBase}/api/health`, {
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

async function startLoopbackHttpServerLifecycle(options = {}, ctx) {
	const { supervisorState, getActiveLocalDbMode } = ctx;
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
		getCaCertPem: () => supervisorState.trustedLanCaPem || supervisorState.lanTls?.caCertPem || null,
		getAttestationSecret: () => supervisorState.desktopAttestationSecret || null,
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
			engine: getActiveLocalDbMode(),
		});
	}
	return { port, url, apiBaseUrl, runtimeConfigPath };
}

async function stopLoopbackHttpServerLifecycle(supervisorState) {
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

async function collectLocalServerStatus(options = {}, ctx) {
	const { supervisorState, activeLocalDbMode, getMemoryGovernorSnapshot, getStartupProgress } = ctx;
	const pgHost = options.pgHost || process.env.DENTE_PG_HOST || "127.0.0.1";
	const pgPort = Number.parseInt(String(options.pgPort || process.env.DENTE_PG_PORT || "5432"), 10) || 5432;
	const apiBaseUrl = options.apiBaseUrl || supervisorState.apiBaseUrl || resolveApiBaseUrl(options);
	const effectiveCaPem = supervisorState.trustedLanCaPem || supervisorState.lanTls?.caCertPem || null;
	const healthProbeOpts = effectiveCaPem ? { caCertPem: effectiveCaPem } : {};
	const [pgProbe, apiProbe, pgDirInfo] = await Promise.all([
		probePostgresTcpSocket(pgHost, pgPort, 250),
		probeApiHealth(apiBaseUrl, 400, healthProbeOpts),
		inspectPgDataDirectory(options.pgDataDir || supervisorState.pgDataDir),
	]);
	const pgReachable = pgProbe.connected;
	const apiReachable = apiProbe.reachable;
	const isOffline = !pgReachable && !apiReachable;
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
		pendingMutationsCount: typeof options.pendingMutationsCount === "number" ? options.pendingMutationsCount : 0,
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
		diskSentinel: supervisorState.diskSentinel?.getLastSnapshot() ?? null,
		bootSlot: supervisorState.bootSlotState,
		embeddedBackend: supervisorState.embeddedStatus,
		startupProgress: getStartupProgress(),
	};
}

function resolveDesktopAppVersion(appRef) {
	try {
		if (appRef && typeof appRef.getVersion === "function") {
			const ver = appRef.getVersion();
			if (typeof ver === "string" && ver.trim().length > 0) {
				return ver.trim();
			}
		}
	} catch (err) {
		logger.debug("app.getVersion unavailable, falling back to package.json", {
			error: err instanceof Error ? err.message : String(err),
		});
	}
	try {
		const pkg = require("../package.json");
		if (pkg && typeof pkg.version === "string" && pkg.version.trim().length > 0) {
			return pkg.version.trim();
		}
	} catch (err) {
		logger.warn("Failed to read desktop package.json version", {
			error: err instanceof Error ? err.message : String(err),
		});
	}
	return "unknown";
}

module.exports = {
	VALID_LOCAL_DB_MODES,
	DEFAULT_LOCAL_LOOPBACK_API_PORT,
	DEFAULT_LAN_HTTPS_PORT,
	EMBEDDED_DB_NODE_ROLES,
	THIN_CLIENT_NODE_ROLES,
	resolveDesktopAppVersion,
	resolveDefaultWebDistDir,
	resolveDefaultApiEntryPath,
	resolveDefaultMigrationsDir,
	shouldRunEmbeddedBackend,
	readRuntimeConfig,
	writeRuntimeConfig,
	resolveApiBaseUrl,
	probePostgresTcpSocket,
	probeApiHealth,
	inspectPgDataDirectory,
	buildDatabaseUrl,
	startLoopbackHttpServerLifecycle,
	stopLoopbackHttpServerLifecycle,
	collectLocalServerStatus,
};
