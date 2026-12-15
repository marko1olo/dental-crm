/**
 * DENTE Dental CRM — Production Windows Service Bootstrap Engine (Session 0)
 *
 * Executed by WinSW v3.0 x64 (`DenteClinicServerSvc`) under LocalSystem in Session 0.
 * Responsibilities:
 * 1. Sets process.chdir(baseDir) to prevent CWD defaulting to C:\Windows\System32.
 * 2. Generates / refreshes clinic Local Root CA + Auto-SAN Leaf TLS certificates (`lan-tls/`)
 *    and imports Local Root CA into Windows Trusted Root store when newly created.
 * 3. Invokes `db-preflight.ps1` to purge stale `postmaster.pid` after blackouts/crashes,
 *    resolve port 5432/5438 conflicts on `127.0.0.1`, verify `dental_crm`, and start PG18.
 * 4. Starts Fastify API + SPA static server on unified LAN HTTPS/WSS `:4443`
 *    (keeping any auxiliary HTTP loopback strictly on `127.0.0.1`).
 * 5. Runs a lightweight PG18 crash-recovery watchdog so `taskkill /F /IM postgres.exe`
 *    triggers `db-preflight.ps1` recovery or exits non-zero for WinSW `<onfailure action="restart"/>`.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DEFAULT_LAN_HTTPS_PORT, ensureClinicLanTlsFiles } from "./lan-tls-bootstrap.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const defaultBaseDir = path.resolve(__dirname, "..");

function createBootstrapLogger() {
	const write = (stream, level, message, extra) => {
		const suffix = extra instanceof Error ? ` ${extra.message}` : extra !== undefined ? ` ${String(extra)}` : "";
		stream.write(`${new Date().toISOString()} [${level}] ${message}${suffix}\n`);
	};
	return {
		info: (message, extra) => write(process.stdout, "INFO", message, extra),
		warn: (message, extra) => write(process.stderr, "WARN", message, extra),
		error: (message, extra) => write(process.stderr, "ERROR", message, extra),
	};
}

const bootstrapLogger = createBootstrapLogger();

const MIME_TYPES = {
	".html": "text/html; charset=utf-8",
	".js": "application/javascript; charset=utf-8",
	".mjs": "application/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
	".ico": "image/x-icon",
	".woff2": "font/woff2",
	".woff": "font/woff",
	".ttf": "font/ttf",
	".wasm": "application/wasm",
	".txt": "text/plain; charset=utf-8",
};

export function parseDotEnv(rawText) {
	const parsed = {};
	for (const line of String(rawText || "").split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("#")) continue;
		const eqIdx = trimmed.indexOf("=");
		if (eqIdx > 0) {
			const key = trimmed.slice(0, eqIdx).trim();
			let val = trimmed.slice(eqIdx + 1).trim();
			if (
				(val.startsWith('"') && val.endsWith('"')) ||
				(val.startsWith("'") && val.endsWith("'"))
			) {
				val = val.slice(1, -1);
			}
			parsed[key] = val;
		}
	}
	return parsed;
}

export function resolvePgDataDir(configDir, dataDir, env = process.env, existsSyncFn = fs.existsSync) {
	const explicit = env.DENTE_PG_DATA_DIR?.trim();
	if (explicit) return explicit;
	const canonicalPgData = path.join(configDir, "pgdata");
	const legacyPgData = path.join(dataDir, "pg18");
	if (existsSyncFn(path.join(canonicalPgData, "PG_VERSION"))) {
		return canonicalPgData;
	}
	if (existsSyncFn(path.join(legacyPgData, "PG_VERSION"))) {
		return legacyPgData;
	}
	if (existsSyncFn(canonicalPgData)) {
		return canonicalPgData;
	}
	return legacyPgData;
}

export function resolveBootstrapConfig(env = process.env, baseDir = defaultBaseDir, existsSyncFn = fs.existsSync) {
	const configDir = env.DENTE_CONFIG_DIR?.trim() || "C:\\ProgramData\\DenteCRM";
	const dataDir = env.DENTE_DATA_DIR?.trim() || path.join(configDir, "data");
	const envFilePath = env.DENTE_ENV_FILE?.trim() || path.join(configDir, "dente.env");
	const pgDataDir = resolvePgDataDir(configDir, dataDir, env, existsSyncFn);
	const tlsDir = path.join(configDir, "lan-tls");

	const nodeRole = env.DENTE_NODE_ROLE?.trim() || "server_host";
	const lanHttpsEnabled = env.DENTE_LAN_HTTPS_ENABLED !== "0";
	const parsedHttpsPort = Number.parseInt(
		String(env.DENTE_LAN_HTTPS_PORT || env.LAN_HTTPS_PORT || DEFAULT_LAN_HTTPS_PORT),
		10,
	);
	const lanHttpsPort =
		Number.isInteger(parsedHttpsPort) && parsedHttpsPort > 0 ? parsedHttpsPort : DEFAULT_LAN_HTTPS_PORT;

	const rawPort = Number.parseInt(String(env.PORT || env.API_PORT || lanHttpsPort), 10);
	const port = Number.isInteger(rawPort) && rawPort > 0 ? rawPort : lanHttpsPort;
	const apiHost = env.API_HOST?.trim() || "0.0.0.0";

	const rawPgPort = Number.parseInt(String(env.PGPORT || env.POSTGRES_PORT || env.DENTE_PG_PORT || "5432"), 10);
	const pgPort = Number.isInteger(rawPgPort) && rawPgPort > 0 ? rawPgPort : 5432;
	const pgHost = "127.0.0.1";

	const caCertPath = env.DENTE_LAN_CA_CERT_PATH?.trim() || path.join(tlsDir, "ca-cert.pem");
	const leafCertPath = env.DENTE_LAN_TLS_CERT_PATH?.trim() || path.join(tlsDir, "leaf-cert.pem");
	const leafKeyPath = env.DENTE_LAN_TLS_KEY_PATH?.trim() || path.join(tlsDir, "leaf-key.pem");

	const defaultOrigin = lanHttpsEnabled
		? `https://dente.local:${lanHttpsPort},https://localhost:${lanHttpsPort},https://127.0.0.1:${lanHttpsPort}`
		: `http://127.0.0.1:${port},http://localhost:${port}`;
	const webOrigin = env.WEB_ORIGIN?.trim() || defaultOrigin;

	const scriptsDir = path.join(baseDir, "scripts");
	const preflightScript = existsSyncFn(path.join(scriptsDir, "db-preflight.ps1"))
		? path.join(scriptsDir, "db-preflight.ps1")
		: path.join(__dirname, "db-preflight.ps1");
	const networkSetupScript = existsSyncFn(path.join(scriptsDir, "Setup-DenteLanNetwork.ps1"))
		? path.join(scriptsDir, "Setup-DenteLanNetwork.ps1")
		: path.join(__dirname, "Setup-DenteLanNetwork.ps1");

	return {
		baseDir,
		configDir,
		dataDir,
		pgDataDir,
		envFilePath,
		tlsDir,
		caCertPath,
		leafCertPath,
		leafKeyPath,
		nodeRole,
		lanHttpsEnabled,
		lanHttpsPort,
		port,
		apiHost,
		pgHost,
		pgPort,
		webOrigin,
		preflightScript,
		networkSetupScript,
	};
}

export function buildPreflightArgs({ preflightScript, pgDataDir, envFilePath }) {
	return [
		"-NoProfile",
		"-ExecutionPolicy",
		"Bypass",
		"-File",
		preflightScript,
		"-DataDir",
		pgDataDir,
		"-EnvFile",
		envFilePath,
		"-StartPostgres",
	];
}

export function runPostgresPreflight({
	preflightScript,
	pgDataDir,
	envFilePath,
	execFileSyncFn = execFileSync,
}) {
	return execFileSyncFn("powershell.exe", buildPreflightArgs({ preflightScript, pgDataDir, envFilePath }), {
		encoding: "utf8",
		timeout: 90_000,
	});
}

export function ensureRootCaTrusted({
	caCertPath,
	networkSetupScript,
	execFileSyncFn = execFileSync,
	existsSyncFn = fs.existsSync,
	logger = bootstrapLogger,
}) {
	if (!caCertPath || !existsSyncFn(caCertPath)) {
		return { imported: false, reason: "ca_cert_missing" };
	}

	if (networkSetupScript && existsSyncFn(networkSetupScript)) {
		try {
			execFileSyncFn(
				"powershell.exe",
				[
					"-NoProfile",
					"-ExecutionPolicy",
					"Bypass",
					"-File",
					networkSetupScript,
					"-ImportCaOnly",
					"-CaCertPath",
					caCertPath,
				],
				{ encoding: "utf8", timeout: 30_000 },
			);
			return { imported: true, method: "Setup-DenteLanNetwork.ps1" };
		} catch (err) {
			logger.warn(
				`[DENTE Bootstrap] Setup-DenteLanNetwork.ps1 -ImportCaOnly warning: ${err instanceof Error ? err.message : String(err)}`,
			);
		}
	}

	try {
		execFileSyncFn("certutil.exe", ["-addstore", "-f", "Root", caCertPath], {
			encoding: "utf8",
			timeout: 15_000,
		});
		return { imported: true, method: "certutil" };
	} catch (err) {
		logger.warn(
			`[DENTE Bootstrap] certutil Root CA import failed: ${err instanceof Error ? err.message : String(err)}`,
		);
		return { imported: false, reason: err instanceof Error ? err.message : String(err) };
	}
}

export function probeTcpPort(host, port, timeoutMs = 800) {
	return new Promise((resolve) => {
		const socket = new net.Socket();
		let settled = false;
		const finish = (ok) => {
			if (settled) return;
			settled = true;
			socket.destroy();
			resolve(ok);
		};
		socket.setTimeout(timeoutMs);
		socket.once("connect", () => finish(true));
		socket.once("timeout", () => finish(false));
		socket.once("error", () => finish(false));
		socket.connect(port, host);
	});
}

export function createPostgresWatchdog({
	pgHost = "127.0.0.1",
	pgPort = 5432,
	probeTcpFn = probeTcpPort,
	recoverFn,
	onFatal,
	intervalMs = 5_000,
	maxConsecutiveFailures = 3,
	logger = bootstrapLogger,
}) {
	let timer = null;
	let stopped = false;
	let tickInFlight = false;
	let consecutiveFailures = 0;

	async function tick() {
		if (stopped || tickInFlight) return { status: "skipped" };
		tickInFlight = true;
		try {
			const alive = await probeTcpFn(pgHost, pgPort, 1_000);
			if (alive) {
				consecutiveFailures = 0;
				return { status: "healthy", consecutiveFailures };
			}

			consecutiveFailures += 1;
			logger.warn(
				`[DENTE Watchdog] PostgreSQL unreachable on ${pgHost}:${pgPort} (attempt ${consecutiveFailures}/${maxConsecutiveFailures}). Running crash recovery...`,
			);
			try {
				await recoverFn();
				const recovered = await probeTcpFn(pgHost, pgPort, 1_500);
				if (recovered) {
					consecutiveFailures = 0;
					logger.info(`[DENTE Watchdog] PostgreSQL recovered on ${pgHost}:${pgPort}.`);
					return { status: "recovered", consecutiveFailures };
				}
			} catch (recErr) {
				logger.error(
					`[DENTE Watchdog] PostgreSQL recovery attempt failed: ${recErr instanceof Error ? recErr.message : String(recErr)}`,
				);
			}

			if (consecutiveFailures >= maxConsecutiveFailures) {
				logger.error(
					`[DENTE Watchdog] PostgreSQL failed to recover after ${consecutiveFailures} attempts. Triggering service restart.`,
				);
				stopped = true;
				if (timer) {
					clearInterval(timer);
					timer = null;
				}
				await onFatal(new Error(`PostgreSQL unreachable on ${pgHost}:${pgPort}`));
				return { status: "fatal", consecutiveFailures };
			}
			return { status: "unhealthy", consecutiveFailures };
		} finally {
			tickInFlight = false;
		}
	}

	function start() {
		if (timer || stopped) return;
		timer = setInterval(() => {
			void tick();
		}, intervalMs);
		if (typeof timer.unref === "function") {
			timer.unref();
		}
	}

	function stop() {
		stopped = true;
		if (timer) {
			clearInterval(timer);
			timer = null;
		}
	}

	return { start, stop, tick };
}

function loadEnvFileIntoProcess(envFilePath, overwriteKeys = []) {
	if (!fs.existsSync(envFilePath)) return {};
	const parsed = parseDotEnv(fs.readFileSync(envFilePath, "utf8"));
	const overwriteSet = new Set(overwriteKeys);
	for (const [key, val] of Object.entries(parsed)) {
		if (overwriteSet.has(key) || !process.env[key]) {
			process.env[key] = val;
		}
	}
	return parsed;
}

function registerSpaStaticNotFoundHandler(app, webDistPath) {
	const resolvedWebDist = path.resolve(webDistPath);
	app.setNotFoundHandler(async (request, reply) => {
		const rawUrl = request.url.split("?")[0] || "/";

		if (rawUrl.startsWith("/api/") || rawUrl === "/api") {
			return reply.code(404).send({
				error: "RouteNotFound",
				message: "Маршрут API не найден на сервере клиники.",
			});
		}

		if (request.method !== "GET" && request.method !== "HEAD") {
			return reply.code(405).send({
				error: "MethodNotAllowed",
				message: "Статические файлы поддерживают только методы GET и HEAD.",
			});
		}

		if (!fs.existsSync(resolvedWebDist)) {
			return reply
				.code(503)
				.type("text/html; charset=utf-8")
				.send(
					"<h1>DENTE Dental CRM</h1><p>Клиентский веб-интерфейс не обнаружен в папке web/. Соберите клиент: npm run build -w @dental/web</p>",
				);
		}

		const safeRelative = path.normalize(rawUrl).replace(/^(\.\.[/\\])+/, "");
		let targetPath = path.resolve(resolvedWebDist, `.${path.sep}${safeRelative}`);
		if (targetPath !== resolvedWebDist && !targetPath.startsWith(`${resolvedWebDist}${path.sep}`)) {
			targetPath = path.join(resolvedWebDist, "index.html");
		}

		let fileStat = null;
		try {
			if (fs.existsSync(targetPath)) {
				fileStat = fs.statSync(targetPath);
				if (fileStat.isDirectory()) {
					targetPath = path.join(targetPath, "index.html");
					fileStat = fs.existsSync(targetPath) ? fs.statSync(targetPath) : null;
				}
			}
		} catch (statErr) {
			request.log.warn({ statErr, targetPath }, "[DENTE Bootstrap] Static file stat failed");
			fileStat = null;
		}

		const isSpaFallback = !fileStat;
		const finalPath = isSpaFallback ? path.join(resolvedWebDist, "index.html") : targetPath;
		if (!fs.existsSync(finalPath)) {
			return reply
				.code(404)
				.type("text/html; charset=utf-8")
				.send("<h1>404 Not Found</h1><p>Файл index.html не найден в каталоге веб-интерфейса.</p>");
		}

		const ext = path.extname(finalPath).toLowerCase();
		const contentType = MIME_TYPES[ext] || "application/octet-stream";

		if (rawUrl.startsWith("/assets/") && !isSpaFallback) {
			reply.header("Cache-Control", "public, max-age=31536000, immutable");
		} else {
			reply.header("Cache-Control", "no-cache, no-store, must-revalidate");
		}

		reply.type(contentType);
		const stream = fs.createReadStream(finalPath);
		return reply.send(stream);
	});
}

export async function startService() {
	try {
		process.chdir(defaultBaseDir);
		bootstrapLogger.info(`[DENTE Bootstrap] CWD successfully set to ${defaultBaseDir}`);
	} catch (chdirErr) {
		bootstrapLogger.error(`[DENTE Bootstrap] Warning: failed to chdir to ${defaultBaseDir}:`, chdirErr);
	}

	const initialEnvPath =
		process.env.DENTE_ENV_FILE?.trim() ||
		path.join(process.env.DENTE_CONFIG_DIR?.trim() || "C:\\ProgramData\\DenteCRM", "dente.env");
	loadEnvFileIntoProcess(initialEnvPath);

	let cfg = resolveBootstrapConfig(process.env, defaultBaseDir);
	process.env.NODE_ENV = process.env.NODE_ENV || "production";
	process.env.DENTE_NODE_ROLE = cfg.nodeRole;
	process.env.PORT = String(cfg.port);
	process.env.API_PORT = String(cfg.port);
	process.env.API_HOST = cfg.apiHost;
	process.env.DENTE_LAN_HTTPS_ENABLED = cfg.lanHttpsEnabled ? "1" : "0";
	process.env.DENTE_LAN_HTTPS_PORT = String(cfg.lanHttpsPort);
	process.env.DENTE_PG_HOST = cfg.pgHost;
	process.env.WEB_ORIGIN = cfg.webOrigin;

	bootstrapLogger.info("[DENTE Bootstrap] Starting DENTE Clinic Server Service in Session 0...");
	bootstrapLogger.info(`[DENTE Bootstrap] Base Dir: ${cfg.baseDir}`);
	bootstrapLogger.info(`[DENTE Bootstrap] PG Data : ${cfg.pgDataDir}`);
	bootstrapLogger.info(`[DENTE Bootstrap] Config  : ${cfg.envFilePath}`);

	if (cfg.lanHttpsEnabled && cfg.nodeRole === "server_host") {
		const tlsMaterial = ensureClinicLanTlsFiles({
			configDir: cfg.configDir,
			clinicHex: process.env.DENTE_CLINIC_HEX || "clinic",
			httpsPort: cfg.lanHttpsPort,
		});
		process.env.DENTE_LAN_TLS_CERT_PATH = tlsMaterial.leafCertPath;
		process.env.DENTE_LAN_TLS_KEY_PATH = tlsMaterial.leafKeyPath;
		process.env.DENTE_LAN_CA_CERT_PATH = tlsMaterial.caCertPath;
		process.env.DENTE_LAN_CA_FINGERPRINT = tlsMaterial.caFingerprintSha256;
		process.env.DENTE_LAN_ORIGIN = tlsMaterial.lanOrigin;
		process.env.DENTE_LAN_MDNS_ORIGIN = tlsMaterial.mdnsOrigin;
		bootstrapLogger.info(
			`[DENTE Bootstrap] LAN TLS ready (${tlsMaterial.mdnsOrigin}, leafRefreshed=${tlsMaterial.leafRefreshed})`,
		);
		if (tlsMaterial.caCreated) {
			ensureRootCaTrusted({
				caCertPath: tlsMaterial.caCertPath,
				networkSetupScript: cfg.networkSetupScript,
			});
		}
	}

	if (fs.existsSync(cfg.preflightScript)) {
		bootstrapLogger.info("[DENTE Bootstrap] Executing PostgreSQL preflight audit...");
		try {
			const stdout = runPostgresPreflight({
				preflightScript: cfg.preflightScript,
				pgDataDir: cfg.pgDataDir,
				envFilePath: cfg.envFilePath,
			});
			bootstrapLogger.info(`[DENTE Bootstrap] Preflight output:\n${stdout}`);
			// Refresh PG port / DATABASE_URL in case preflight resolved a 5432 -> 5438 collision.
			loadEnvFileIntoProcess(cfg.envFilePath, ["PGPORT", "POSTGRES_PORT", "DATABASE_URL"]);
			cfg = resolveBootstrapConfig(process.env, defaultBaseDir);
		} catch (err) {
			bootstrapLogger.error(
				`[DENTE Bootstrap] Preflight execution failed: ${err instanceof Error ? err.message : String(err)}`,
			);
			if (err && typeof err === "object" && "stdout" in err && err.stdout) {
				bootstrapLogger.error(`Preflight stdout: ${String(err.stdout)}`);
			}
			if (err && typeof err === "object" && "stderr" in err && err.stderr) {
				bootstrapLogger.error(`Preflight stderr: ${String(err.stderr)}`);
			}
			process.exit(1);
		}
	} else {
		bootstrapLogger.warn(`[DENTE Bootstrap] Warning: preflight script not found at ${cfg.preflightScript}`);
	}

	const serverModulePath = path.join(cfg.baseDir, "server", "dist", "server.js");
	const webDistPath = path.join(cfg.baseDir, "web");
	if (!fs.existsSync(serverModulePath)) {
		bootstrapLogger.error(`[DENTE Bootstrap] Fatal: API binary not found at ${serverModulePath}`);
		process.exit(1);
	}

	const serverModule = await import(pathToFileURL(serverModulePath).href);
	const app = await serverModule.createDenteApiApp();
	registerSpaStaticNotFoundHandler(app, webDistPath);

	const lanTlsConfig =
		typeof serverModule.resolveLanTlsServerConfig === "function"
			? serverModule.resolveLanTlsServerConfig({
					primaryHost: cfg.apiHost,
					primaryPort: cfg.port,
				})
			: { enabled: false, primaryPortIsTls: false };

	let lanTlsHandle = null;
	if (lanTlsConfig.enabled && typeof serverModule.startLanTlsServer === "function") {
		if (lanTlsConfig.primaryPortIsTls) {
			await app.ready();
			lanTlsHandle = await serverModule.startLanTlsServer(app, lanTlsConfig);
			bootstrapLogger.info(
				`[DENTE Bootstrap] Unified LAN HTTPS/WSS server listening at https://${lanTlsConfig.host}:${lanTlsHandle.port}`,
			);
		} else {
			await app.listen({ host: "127.0.0.1", port: cfg.port });
			lanTlsHandle = await serverModule.startLanTlsServer(app, lanTlsConfig);
			bootstrapLogger.info(
				`[DENTE Bootstrap] Loopback HTTP http://127.0.0.1:${cfg.port} + LAN HTTPS https://${lanTlsConfig.host}:${lanTlsHandle.port}`,
			);
		}
	} else {
		await app.listen({ host: "127.0.0.1", port: cfg.port });
		bootstrapLogger.info(`[DENTE Bootstrap] Loopback HTTP server listening at http://127.0.0.1:${cfg.port}`);
	}

	const watchdog = createPostgresWatchdog({
		pgHost: cfg.pgHost,
		pgPort: cfg.pgPort,
		recoverFn: async () => {
			if (fs.existsSync(cfg.preflightScript)) {
				runPostgresPreflight({
					preflightScript: cfg.preflightScript,
					pgDataDir: cfg.pgDataDir,
					envFilePath: cfg.envFilePath,
				});
			}
		},
		onFatal: async (fatalErr) => {
			bootstrapLogger.error(`[DENTE Bootstrap] Fatal PG watchdog failure: ${fatalErr.message}`);
			try {
				if (lanTlsHandle) await lanTlsHandle.close();
				await app.close();
			} catch (closeErr) {
				bootstrapLogger.error("[DENTE Bootstrap] Error closing app on watchdog fatal exit:", closeErr);
			}
			process.exit(1);
		},
	});
	watchdog.start();

	let shuttingDown = false;
	const shutdown = async (signal) => {
		if (shuttingDown) return;
		shuttingDown = true;
		bootstrapLogger.info(`[DENTE Bootstrap] Received ${signal}. Draining connections and shutting down...`);
		watchdog.stop();
		try {
			if (lanTlsHandle) {
				await lanTlsHandle.close();
				lanTlsHandle = null;
			}
			await app.close();
			bootstrapLogger.info("[DENTE Bootstrap] Server closed cleanly.");
			process.exit(0);
		} catch (err) {
			bootstrapLogger.error("[DENTE Bootstrap] Error during shutdown:", err);
			process.exit(1);
		}
	};

	process.on("SIGINT", () => void shutdown("SIGINT"));
	process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

const isDirectExecution =
	Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isDirectExecution) {
	startService().catch((err) => {
		bootstrapLogger.error("[DENTE Bootstrap] Unhandled fatal error during service startup:", err);
		process.exit(1);
	});
}
