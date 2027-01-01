/**
 * DENTE Dental CRM — Managed PG18 & Fastify API Child Process Lifecycle (Wave W24)
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { getCachedDesktopSecrets } = require("./desktopSecretVault.cjs");
const {
	PLATFORM_ENV_KEYS_TO_SCRUB,
	loadSealedAiKeysForServerEnv,
	resolveAiGatewayEnvDefaults,
	resolveDesktopAppDataDir,
	resolveDesktopSttModelsDir,
	scrubPlatformProviderEnvKeys,
} = require("./aiSecretsAndConnectivityBridge.cjs");
const {
	ensureTargetDatabaseExists,
	initializePg18Cluster,
	readPostmasterPid,
	resolvePg18BinPaths,
	startPg18Cluster,
	stopPg18Cluster,
} = require("./pg18ProcessManager.cjs");
const {
	buildDatabaseUrl,
	DEFAULT_LAN_HTTPS_PORT,
	DEFAULT_LOCAL_LOOPBACK_API_PORT,
	probeApiHealth,
	probePostgresTcpSocket,
	readRuntimeConfig,
	resolveApiBaseUrl,
	resolveDefaultApiEntryPath,
	resolveDefaultMigrationsDir,
} = require("./supervisorRuntimeHelpers.cjs");
const { ensureClinicLanTlsFiles } = require("./lanTlsAndDiscovery.cjs");
const { isThinClientRole } = require("./workstationIdentityBridge.cjs");

const logger = createDesktopLogger("ManagedProcessLifecycle");
const DEFAULT_API_STARTUP_TIMEOUT_MS = 45_000;

function resolveIsPackagedMode(options = {}) {
	if (typeof options.isPackaged === "boolean") {
		return options.isPackaged;
	}
	if (typeof options.isDev === "boolean") {
		return !options.isDev;
	}
	try {
		const electronMod = require("electron");
		if (typeof electronMod?.app?.isPackaged === "boolean") {
			return electronMod.app.isPackaged;
		}
	} catch (err) {
		logger.debug("electron.app.isPackaged unavailable outside Electron runtime", {
			error: err instanceof Error ? err.message : String(err),
		});
	}
	return String(process.env.NODE_ENV || "").trim().toLowerCase() === "production";
}

async function ensureManagedPostgresStarted(options = {}, ctx) {
	const effectiveRole =
		options.nodeRole ||
		options.workstationConfig?.nodeRole ||
		options.runtimeConfig?.nodeRole ||
		process.env.DENTE_NODE_ROLE ||
		null;
	if (effectiveRole && isThinClientRole(effectiveRole)) {
		logger.info("Blocked local PG18 startup on thin-client role", { nodeRole: effectiveRole });
		return {
			started: false,
			skipped: true,
			reason: "forbidden_for_thin_client_role",
			nodeRole: effectiveRole,
		};
	}

	// Hard security invariant: managed PG18 MUST bind strictly to loopback 127.0.0.1 (port 5432 never exposed on LAN).
	const requestedPgHost = String(options.pgHost || process.env.DENTE_PG_HOST || "127.0.0.1").trim();
	const pgHost = requestedPgHost === "localhost" || requestedPgHost === "127.0.0.1" ? "127.0.0.1" : "127.0.0.1";
	if (requestedPgHost !== "127.0.0.1" && requestedPgHost !== "localhost") {
		logger.warn("Forced managed PostgreSQL 18 listen host to 127.0.0.1 (LAN exposure of :5432 is forbidden)", {
			requestedPgHost,
			nodeRole: effectiveRole || "solo_local",
		});
	}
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

	const { memoryProfile } = ctx.configureMemoryGovernor(options);

	try {
		// Lazy-require to avoid circular dependency with windowLifecycleAndUpdater.cjs -> embeddedServerSupervisor.cjs
		const { recoverOrphanedPgDataRenameIfNeeded } = require("./windowLifecycleAndUpdater.cjs");
		const recovery = await recoverOrphanedPgDataRenameIfNeeded(pgDataDir);
		if (recovery.recovered) {
			logger.warn("Restored PGDATA cluster from interrupted update rename before PG18 startup", {
				pgDataDir,
				sourceKind: recovery.sourceKind,
				sourceDir: recovery.sourceDir,
			});
		}
		const isFreshCluster = !fs.existsSync(path.join(pgDataDir, "PG_VERSION"));
		if (isFreshCluster) {
			ctx.emitStartupProgress("pg_init", 25, "Инициализация локального кластера PostgreSQL 18...", options);
			await initializePg18Cluster({
				pgDataDir,
				pgUser,
				pgPassword,
				initDbPath: pgBins.initDbPath,
				execFn: options.execFn,
			});
		}

		ctx.emitStartupProgress(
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

		ctx.supervisorState.managedPg = {
			pgDataDir,
			pgCtlPath: pgBins.pgCtlPath,
			pgHost,
			pgPort,
			pgUser,
			pgDatabase,
			execFn: options.execFn,
		};
		ctx.supervisorState.pgDataDir = pgDataDir;
		ctx.setActiveLocalDbMode("embedded-postgres");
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

async function ensureManagedApiStarted(options = {}, ctx) {
	const runtimeConfig = options.runtimeConfig ?? readRuntimeConfig(options.runtimeConfigPath);
	const effectiveRole =
		options.nodeRole ||
		options.workstationConfig?.nodeRole ||
		runtimeConfig.nodeRole ||
		process.env.DENTE_NODE_ROLE ||
		null;

	if (effectiveRole && isThinClientRole(effectiveRole)) {
		logger.info("Blocked local Fastify API startup on thin-client role", { nodeRole: effectiveRole });
		return {
			started: false,
			skipped: true,
			reason: "forbidden_for_thin_client_role",
			nodeRole: effectiveRole,
		};
	}

	if (options.workstationConfig?.needsTopologySetup === true && !effectiveRole) {
		return {
			started: false,
			skipped: true,
			needsTopologySetup: true,
			reason: "needs_topology_setup",
		};
	}

	const nodeRole = effectiveRole || "solo_local";
	const isServerHost = nodeRole === "server_host";
	const lanHttpsPort = Number(
		options.httpsPort ||
			runtimeConfig.httpsPort ||
			process.env.DENTE_LAN_HTTPS_PORT ||
			DEFAULT_LAN_HTTPS_PORT,
	);

	let lanTlsMaterial = null;
	if (isServerHost && options.userDataDir && !options.skipLanTls) {
		lanTlsMaterial = ensureClinicLanTlsFiles({
			userDataDir: options.userDataDir,
			clinicHex: options.clinicHex || options.workstationConfig?.clinicHexId || runtimeConfig.clinicHex || "clinic",
			httpsPort: lanHttpsPort,
			lanIps: options.lanIps,
		});
		ctx.supervisorState.lanTls = lanTlsMaterial;
	}

	const apiBaseUrl =
		options.apiBaseUrl ||
		ctx.supervisorState.apiBaseUrl ||
		resolveApiBaseUrl({ ...options, nodeRole, httpsPort: lanHttpsPort }, runtimeConfig);
	const healthProbeOpts = lanTlsMaterial ? { caCertPem: lanTlsMaterial.caCertPem } : {};
	const existingHealth = await probeApiHealth(apiBaseUrl, 300, healthProbeOpts);
	if (existingHealth.reachable) {
		return {
			started: true,
			external: true,
			apiBaseUrl,
			nodeRole,
			...(lanTlsMaterial ? { lanOrigin: lanTlsMaterial.lanOrigin, mdnsOrigin: lanTlsMaterial.mdnsOrigin, httpsPort: lanHttpsPort } : {}),
		};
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

	const runningChild = ctx.supervisorState.apiChildProcess;
	if (runningChild && !runningChild.killed && runningChild.exitCode === null) {
		return { started: true, external: false, pid: runningChild.pid ?? null, apiBaseUrl, nodeRole };
	}

	const apiEntryPath = options.apiEntryPath || resolveDefaultApiEntryPath();
	if (!apiEntryPath || !fs.existsSync(apiEntryPath)) {
		return { started: false, apiBaseUrl, reason: "API server bundle not found" };
	}

	const apiPort = parsedUrl.port || String(isServerHost ? lanHttpsPort : DEFAULT_LOCAL_LOOPBACK_API_PORT);
	const vaultSecrets = options.vaultSecrets || getCachedDesktopSecrets(options.userDataDir);
	const pgHost = "127.0.0.1";
	const pgPort = Number.parseInt(String(options.pgPort || process.env.DENTE_PG_PORT || "5432"), 10) || 5432;
	const pgUser = options.pgUser || process.env.DENTE_PG_USER || "postgres";
	const pgDatabase = options.pgDatabase || process.env.DENTE_PG_DATABASE || "dental_crm";
	const pgPassword = options.pgPassword || vaultSecrets?.pgPassword || process.env.DENTE_PG_PASSWORD || "";
	const migrationsDir = options.migrationsDir || resolveDefaultMigrationsDir();
	const webOrigin =
		options.webOrigin ||
		ctx.supervisorState.loopbackUrl ||
		(runtimeConfig.loopbackUrl ? String(runtimeConfig.loopbackUrl) : "http://127.0.0.1:5173");

	const resolvedApiHost = isServerHost ? "0.0.0.0" : "127.0.0.1";
	const appDataDir = options.userDataDir ? resolveDesktopAppDataDir(options.userDataDir) : null;
	const sttModelsDir = options.userDataDir ? resolveDesktopSttModelsDir(options.userDataDir) : null;
	const sealedAiEnv = options.userDataDir
		? loadSealedAiKeysForServerEnv(options.userDataDir, {
				safeStorage: options.safeStorage,
				cryptoBackend: options.cryptoBackend,
			})
		: {};
	const aiGatewayEnv = resolveAiGatewayEnvDefaults({
		aiGatewayUrl: options.aiGatewayUrl ?? runtimeConfig.aiGatewayUrl,
		allowDirectFallback: options.allowDirectFallback ?? runtimeConfig.allowDirectAiFallback,
		env: options.env ? { ...process.env, ...options.env } : process.env,
	});
	const isPackagedMode = resolveIsPackagedMode(options);
	const allowDirectFallback = aiGatewayEnv.DENTE_AI_ALLOW_DIRECT_FALLBACK === "1";

	// In packaged/production builds, scrub inherited platform provider keys from process.env
	// unless direct fallback is explicitly enabled. User-entered DPAPI BYOK keys (sealedAiEnv)
	// remain layered on top below. Dev mode intentionally preserves process.env keys for local testing.
	let baseEnv;
	if (isPackagedMode && !allowDirectFallback) {
		const scrubbed = scrubPlatformProviderEnvKeys(process.env);
		baseEnv = scrubbed.env;
		if (scrubbed.scrubbedKeys.length > 0) {
			logger.info("Scrubbed inherited AI provider env keys from packaged API child process", {
				scrubbedKeys: scrubbed.scrubbedKeys,
			});
		}
	} else {
		baseEnv = { ...process.env };
		const preservedKeys = Object.keys(baseEnv).filter((key) =>
			PLATFORM_ENV_KEYS_TO_SCRUB.has(key.toUpperCase()),
		);
		if (preservedKeys.length > 0) {
			logger.debug("Preserved AI provider env keys for child API process", {
				reason: allowDirectFallback ? "allow_direct_fallback_enabled" : "dev_mode",
				preservedKeys,
			});
		}
	}

	const { memoryProfile } = ctx.configureMemoryGovernor(options);
	const hwAgentBaseUrl =
		options.hwAgentBaseUrl || ctx.supervisorState.hwAgentServer?.baseUrl || undefined;
	const hwAgentToken =
		options.hwAgentToken || ctx.supervisorState.hwAgentServer?.pairingToken || undefined;
	const osControlToken =
		options.osControlToken || ctx.supervisorState.hwAgentServer?.osControlToken || undefined;
	let desktopAttestationSecret =
		options.desktopAttestationSecret || ctx.supervisorState.desktopAttestationSecret || null;
	if (!desktopAttestationSecret) {
		desktopAttestationSecret = crypto.randomBytes(32).toString("hex");
		ctx.supervisorState.desktopAttestationSecret = desktopAttestationSecret;
	}
	const defaultDropzonePath =
		baseEnv.DENTAL_DROPZONE_PATH ||
		(options.userDataDir ? path.join(options.userDataDir, "dropzone") : undefined);
	const defaultCapturesDir =
		baseEnv.DENTE_CAPTURES_DIR ||
		(options.userDataDir ? path.join(options.userDataDir, "captures") : path.join(os.tmpdir(), "dente-captures"));
	const pgDataDirForPid =
		options.pgDataDir ||
		ctx.supervisorState.pgDataDir ||
		ctx.supervisorState.managedPg?.pgDataDir ||
		(options.userDataDir ? path.join(options.userDataDir, "pgdata") : null);
	const pgPostmasterPid = pgDataDirForPid ? readPostmasterPid(pgDataDirForPid) : null;
	const leaseSigningPublicKeyPem = String(
		options.leaseSigningPublicKeyPem || baseEnv.DENTE_LEASE_SIGNING_PUBLIC_KEY_PEM || "",
	).trim();
	const leaseSigningPrivateKeyPem = String(
		options.leaseSigningPrivateKeyPem || baseEnv.DENTE_LEASE_SIGNING_PRIVATE_KEY_PEM || "",
	).trim();
	const snapshotPublicKeyPem = String(
		options.snapshotPublicKeyPem || baseEnv.DENTE_SNAPSHOT_PUBLIC_KEY_PEM || "",
	).trim();
	const childEnv = {
		...baseEnv,
		ELECTRON_RUN_AS_NODE: "1",
		IS_DESKTOP_EXE: "true",
		WORKSTATION_MODE: "true",
		DENTE_NODE_ROLE: nodeRole,
		API_HOST: resolvedApiHost,
		API_PORT: String(apiPort),
		DENTE_PG_HOST: pgHost,
		DENTE_PG_PORT: String(pgPort),
		DENTE_ELECTRON_PID: String(process.pid),
		...(pgPostmasterPid ? { DENTE_PG_PID: String(pgPostmasterPid) } : {}),
		DENTE_HDD_MODE: process.env.DENTE_HDD_MODE || "1",
		DENTE_DESKTOP_ATTESTATION_SECRET: desktopAttestationSecret,
		...(leaseSigningPublicKeyPem ? { DENTE_LEASE_SIGNING_PUBLIC_KEY_PEM: leaseSigningPublicKeyPem } : {}),
		...(leaseSigningPrivateKeyPem ? { DENTE_LEASE_SIGNING_PRIVATE_KEY_PEM: leaseSigningPrivateKeyPem } : {}),
		...(snapshotPublicKeyPem ? { DENTE_SNAPSHOT_PUBLIC_KEY_PEM: snapshotPublicKeyPem } : {}),
		...(hwAgentBaseUrl ? { DENTE_HW_AGENT_URL: hwAgentBaseUrl } : {}),
		...(hwAgentToken ? { DENTE_HW_AGENT_TOKEN: hwAgentToken } : {}),
		...(osControlToken ? { DENTE_OS_CONTROL_TOKEN: osControlToken } : {}),
		...(defaultDropzonePath ? { DENTAL_DROPZONE_PATH: defaultDropzonePath } : {}),
		...(defaultCapturesDir ? { DENTE_CAPTURES_DIR: defaultCapturesDir } : {}),
		...(isServerHost
			? {
					DENTE_LAN_HTTPS_ENABLED: "1",
					DENTE_LAN_HTTPS_PORT: String(lanHttpsPort),
				}
			: {
					DENTE_LAN_HTTPS_ENABLED: "0",
				}),
		...(lanTlsMaterial
			? {
					DENTE_LAN_TLS_CERT_PATH: lanTlsMaterial.leafCertPath,
					DENTE_LAN_TLS_KEY_PATH: lanTlsMaterial.leafKeyPath,
					DENTE_LAN_CA_CERT_PATH: lanTlsMaterial.caCertPath,
					DENTE_LAN_CA_FINGERPRINT: lanTlsMaterial.caFingerprintSha256,
					DENTE_LAN_ORIGIN: lanTlsMaterial.lanOrigin,
					DENTE_LAN_MDNS_ORIGIN: lanTlsMaterial.mdnsOrigin,
				}
			: {}),
		...memoryProfile.env,
		...(appDataDir ? { DENTE_DATA_DIR: appDataDir } : {}),
		...(sttModelsDir ? { DENTE_ON_DEVICE_STT_DIR: sttModelsDir } : {}),
		...aiGatewayEnv,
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

	let earlyExitInfo = null;
	ctx.emitStartupProgress(
		"api_start",
		70,
		`Запуск локального сервера (профиль ${memoryProfile.tier}, лимит V8 ${memoryProfile.apiMaxOldSpaceMb} МБ)...`,
		options,
	);

	try {
		const child = ctx.jobGuard.spawnManagedProcess(
			options.nodeExecPath || process.execPath,
			[`--max-old-space-size=${memoryProfile.apiMaxOldSpaceMb}`, apiEntryPath],
			{
				label: "dente-api",
				env: childEnv,
				cwd: isPackagedMode ? appDataDir || options.userDataDir || os.homedir() : path.dirname(apiEntryPath),
				stdio: ["ignore", "pipe", "pipe"],
				spawnFn: options.spawnFn,
			},
		);
		ctx.supervisorState.apiChildProcess = child;
		if (Number.isInteger(child.pid) && child.pid > 0) {
			process.env.DENTE_API_PID = String(child.pid);
		}

		let stdoutTail = "";
		if (child.stdout && typeof child.stdout.on === "function") {
			child.stdout.on("data", (chunk) => {
				const text = String(chunk);
				if (text) {
					stdoutTail = (stdoutTail + text).slice(-4096);
				}
			});
			child.stdout.on("error", (err) => {
				logger.debug("Managed API stdout stream error", {
					error: err instanceof Error ? err.message : String(err),
				});
			});
		}
		if (child.stderr && typeof child.stderr.on === "function") {
			child.stderr.on("data", (chunk) => {
				const text = String(chunk).trim();
				if (text) logger.warn("Managed API stderr", { text: text.slice(0, 400) });
			});
			child.stderr.on("error", (err) => {
				logger.debug("Managed API stderr stream error", {
					error: err instanceof Error ? err.message : String(err),
				});
			});
		}
		if (typeof child.on === "function") {
			child.on("error", (err) => {
				earlyExitInfo = err instanceof Error ? err.message : String(err);
				logger.warn("Managed API process error", { error: earlyExitInfo });
			});
			child.on("exit", (code, signal) => {
				if (ctx.supervisorState.apiChildProcess === child) {
					ctx.supervisorState.apiChildProcess = null;
					delete process.env.DENTE_API_PID;
				}
				earlyExitInfo = `exited (code=${code ?? "null"}, signal=${signal ?? "null"})`;
				const tail = stdoutTail.trim().slice(-400);
				if (code !== 0 && code !== null && tail) {
					logger.warn("Managed API process stopped abnormally", { code, signal, stdoutTail: tail });
				} else {
					logger.info("Managed API process stopped", { code, signal });
				}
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
			const health = await probeApiHealth(apiBaseUrl, 300, healthProbeOpts);
			if (health.reachable) {
				ctx.emitStartupProgress("ready", 100, "Локальный сервер DENTE готов к работе", options);
				return {
					started: true,
					external: false,
					pid: child.pid ?? null,
					apiBaseUrl,
					nodeRole,
					apiHost: resolvedApiHost,
					apiPort: Number(apiPort),
					memoryTier: memoryProfile.tier,
					apiMaxOldSpaceMb: memoryProfile.apiMaxOldSpaceMb,
					...(lanTlsMaterial
						? {
								lanOrigin: lanTlsMaterial.lanOrigin,
								mdnsOrigin: lanTlsMaterial.mdnsOrigin,
								caFingerprintSha256: lanTlsMaterial.caFingerprintSha256,
								httpsPort: lanHttpsPort,
							}
						: {}),
				};
			}
			if (Date.now() >= deadline) break;
			await delay(200, undefined, { ref: false });
		}

		if (ctx.supervisorState.apiChildProcess === child) {
			ctx.supervisorState.apiChildProcess = null;
			delete process.env.DENTE_API_PID;
		}
		if (!earlyExitInfo) {
			await ctx.jobGuard.terminateProcessTree(child, { gracefulTimeoutMs: 2000 });
		}
		return {
			started: false,
			external: false,
			pid: null,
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

async function stopManagedServicesLifecycle(ctx) {
	await ctx.stopLoopbackHttpServer();
	const child = ctx.supervisorState.apiChildProcess;
	if (child) {
		ctx.supervisorState.apiChildProcess = null;
		delete process.env.DENTE_API_PID;
		await ctx.jobGuard.terminateProcessTree(child, { gracefulTimeoutMs: 5000 });
	}
	if (ctx.supervisorState.managedPg) {
		const managedPg = ctx.supervisorState.managedPg;
		ctx.supervisorState.managedPg = null;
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
	if (ctx.supervisorState.hwAgentServer) {
		const hwSrv = ctx.supervisorState.hwAgentServer;
		ctx.supervisorState.hwAgentServer = null;
		try {
			await hwSrv.close();
		} catch (err) {
			logger.warn("Failed to stop dente-hw-agent cleanly", err);
		}
	}
	try {
		const { defaultOsControlBridge } = require("./osControlBridge.cjs");
		await defaultOsControlBridge.dispose();
	} catch (err) {
		logger.warn("Failed to dispose OS control bridge cleanly", err);
	}
	if (ctx.supervisorState.diskSentinel) {
		ctx.supervisorState.diskSentinel.stop();
	}
	if (ctx.supervisorState.resourceGovernor) {
		ctx.supervisorState.resourceGovernor.leases.clear();
	}
	if (typeof ctx.jobGuard?.disposeJobSidecar === "function") {
		ctx.jobGuard.disposeJobSidecar();
	}
	ctx.supervisorState.embeddedStatus = null;
}

module.exports = {
	DEFAULT_API_STARTUP_TIMEOUT_MS,
	resolveIsPackagedMode,
	ensureManagedPostgresStarted,
	ensureManagedApiStarted,
	stopManagedServicesLifecycle,
};
