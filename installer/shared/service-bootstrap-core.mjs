/**
 * DENTE Dental CRM — Shared Cross-OS Service Bootstrap Core (08V SSOT)
 *
 * Canonical bootstrap engine used by macOS (`installer/macos/service-bootstrap.mjs`)
 * and Linux (`installer/linux/service-bootstrap.mjs`) services.
 *
 * Canonical 08V Ports:
 * - TCP 4443 : External LAN HTTPS / WSS Gateway (`https://dente.local:4443`)
 * - TCP 4100 : Internal Loopback Fastify API (`http://127.0.0.1:4100`)
 * - UDP 4101 : LAN Node Discovery Beacon
 * - UDP 5353 : mDNS / Bonjour / Avahi
 * - TCP 5432 : Local PostgreSQL 18 on `127.0.0.1` (fallback `5438`)
 * Legacy port `4000` is strictly rejected.
 */

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
	CANONICAL_LAN_MDNS_HOST,
	DEFAULT_LAN_HTTPS_PORT,
	DEFAULT_LOOPBACK_API_PORT,
	DEFAULT_MDNS_PORT,
	DEFAULT_PG_PORT,
	DEFAULT_UDP_DISCOVERY_PORT,
	ensureClinicLanTlsFiles,
	writeFileDurableSync,
} from "./lan-tls-bootstrap.mjs";

export const VALID_NODE_ROLES = Object.freeze([
	"solo_local",
	"server_host",
	"client_workstation",
	"cloud_saas",
]);

export const FORBIDDEN_LEGACY_PORTS = Object.freeze([4000]);

const GIB = 1024 * 1024 * 1024;
const POTATO_MAX_BYTES = Math.round(4.5 * GIB);
const STANDARD_MAX_BYTES = 10 * GIB;

export const RAM_PROFILES = Object.freeze({
	potato: Object.freeze({
		tier: "potato",
		nodeMaxOldSpaceMb: 1024,
		pgSharedBuffers: "128MB",
		pgMaxConnections: 15,
		pgWorkMem: "2MB",
		pgMaintenanceWorkMem: "32MB",
		pgEffectiveCacheSize: "512MB",
		pgWalBuffers: "4MB",
		pgPoolMax: 5,
		lowSpecMode: true,
	}),
	standard: Object.freeze({
		tier: "standard",
		nodeMaxOldSpaceMb: 1024,
		pgSharedBuffers: "256MB",
		pgMaxConnections: 25,
		pgWorkMem: "4MB",
		pgMaintenanceWorkMem: "64MB",
		pgEffectiveCacheSize: "1GB",
		pgWalBuffers: "8MB",
		pgPoolMax: 8,
		lowSpecMode: false,
	}),
	pro: Object.freeze({
		tier: "pro",
		nodeMaxOldSpaceMb: 1536,
		pgSharedBuffers: "256MB",
		pgMaxConnections: 25,
		pgWorkMem: "4MB",
		pgMaintenanceWorkMem: "64MB",
		pgEffectiveCacheSize: "2GB",
		pgWalBuffers: "16MB",
		pgPoolMax: 10,
		lowSpecMode: false,
	}),
});

const SENSITIVE_ENV_KEY_RE =
	/(PASSWORD|PASSWD|SECRET|TOKEN|ENCRYPTION_KEY|PRIVATE_KEY|DATABASE_URL|PGPASS)/i;

const MIME_TYPES = Object.freeze({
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
});

export function createBootstrapLogger(prefix = "DENTE Bootstrap") {
	const write = (stream, level, message, extra) => {
		const rawExtra =
			extra instanceof Error ? ` ${extra.message}` : extra !== undefined ? ` ${String(extra)}` : "";
		const safeLine = redactSecretsInText(`${message}${rawExtra}`);
		stream.write(`${new Date().toISOString()} [${prefix}] [${level}] ${safeLine}\n`);
	};
	return {
		info: (message, extra) => write(process.stdout, "INFO", message, extra),
		warn: (message, extra) => write(process.stderr, "WARN", message, extra),
		error: (message, extra) => write(process.stderr, "ERROR", message, extra),
	};
}

export function redactSecretsInText(input) {
	return String(input ?? "")
		.replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)([^@\s/]+)(@)/gi, "$1***REDACTED***$3")
		.replace(/((?:PASSWORD|SECRET|TOKEN|ENCRYPTION_KEY|PGPASSWORD)\s*=\s*)([^\s,;]+)/gi, "$1***REDACTED***");
}

export function sanitizeConfigForLog(cfg) {
	const clean = {};
	for (const [k, v] of Object.entries(cfg || {})) {
		if (SENSITIVE_ENV_KEY_RE.test(k)) {
			clean[k] = "***REDACTED***";
		} else if (typeof v === "string") {
			clean[k] = redactSecretsInText(v);
		} else {
			clean[k] = v;
		}
	}
	return clean;
}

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

export function validatePort(rawValue, fieldName, { forbidLegacy = true } = {}) {
	const str = String(rawValue ?? "").trim();
	if (!/^\d+$/.test(str)) {
		throw new Error(`Invalid ${fieldName}: expected integer port 1..65535, got '${str}'`);
	}
	const num = Number.parseInt(str, 10);
	if (!Number.isInteger(num) || num < 1 || num > 65535) {
		throw new Error(`Out-of-range ${fieldName}: ${num} (must be 1..65535)`);
	}
	if (forbidLegacy && FORBIDDEN_LEGACY_PORTS.includes(num)) {
		throw new Error(
			`Forbidden legacy port ${num} for ${fieldName}: 08V requires loopback API :4100 and LAN HTTPS :4443`,
		);
	}
	return num;
}

export function validateNodeRole(rawRole) {
	const normalized = String(rawRole ?? "").trim().toLowerCase();
	if (!VALID_NODE_ROLES.includes(normalized)) {
		throw new Error(
			`Invalid DENTE_NODE_ROLE '${rawRole}': must be one of ${VALID_NODE_ROLES.join(", ")}`,
		);
	}
	return normalized;
}

export function resolveRamProfile({
	totalMemoryBytes = os.totalmem(),
	explicitTier = null,
} = {}) {
	if (explicitTier !== null && explicitTier !== undefined && String(explicitTier).trim() !== "") {
		const normalized = String(explicitTier).trim().toLowerCase();
		if (!Object.prototype.hasOwnProperty.call(RAM_PROFILES, normalized)) {
			throw new Error(
				`Invalid RAM profile '${explicitTier}': expected one of potato, standard, pro`,
			);
		}
		return RAM_PROFILES[normalized];
	}
	const safeBytes = Number(totalMemoryBytes);
	if (!Number.isFinite(safeBytes) || safeBytes <= 0) {
		throw new Error(`Invalid totalMemoryBytes: ${String(totalMemoryBytes)}`);
	}
	if (safeBytes <= POTATO_MAX_BYTES) return RAM_PROFILES.potato;
	if (safeBytes <= STANDARD_MAX_BYTES) return RAM_PROFILES.standard;
	return RAM_PROFILES.pro;
}

export function generateSixDigitPairingPin() {
	return String(crypto.randomInt(100000, 1000000));
}

export function resolvePlatformDefaults(platform, env = process.env) {
	if (platform === "darwin") {
		const homeDir = env.HOME || `/Users/${env.USER || "dente"}`;
		const configDir =
			env.DENTE_CONFIG_DIR?.trim() ||
			env.DENTE_APP_SUPPORT?.trim() ||
			path.join(homeDir, "Library", "Application Support", "DenteCRM");
		const dataDir = env.DENTE_DATA_DIR?.trim() || path.join(configDir, "data");
		const logDir = env.DENTE_LOG_DIR?.trim() || path.join(homeDir, "Library", "Logs", "DenteCRM");
		const envFilePath = env.DENTE_ENV_FILE?.trim() || path.join(configDir, "dente.env");
		return { platform: "darwin", configDir, dataDir, logDir, envFilePath };
	}

	const configDir = env.DENTE_CONFIG_DIR?.trim() || "/etc/dente";
	const dataDir = env.DENTE_DATA_DIR?.trim() || "/var/lib/dente";
	const logDir = env.DENTE_LOG_DIR?.trim() || "/var/log/dente";
	const envFilePath = env.DENTE_ENV_FILE?.trim() || path.join(configDir, "dente.env");
	return { platform: "linux", configDir, dataDir, logDir, envFilePath };
}

export function resolveCrossOsBootstrapConfig({
	platform = process.platform === "darwin" ? "darwin" : "linux",
	env = process.env,
	baseDir,
	scriptDir,
	totalMemoryBytes = os.totalmem(),
	existsSyncFn = fs.existsSync,
} = {}) {
	const defaults = resolvePlatformDefaults(platform, env);
	const configDir = path.resolve(defaults.configDir);
	const dataDir = path.resolve(defaults.dataDir);
	const logDir = path.resolve(defaults.logDir);
	const envFilePath = path.resolve(defaults.envFilePath);

	const nodeRole = validateNodeRole(env.DENTE_NODE_ROLE?.trim() || "server_host");
	const ramProfile = resolveRamProfile({
		totalMemoryBytes,
		explicitTier: env.DENTE_MEMORY_TIER?.trim() || null,
	});

	const apiPort = validatePort(
		env.PORT ?? env.API_PORT ?? DEFAULT_LOOPBACK_API_PORT,
		"PORT",
	);
	const lanHttpsPort = validatePort(
		env.DENTE_LAN_HTTPS_PORT ?? env.LAN_HTTPS_PORT ?? DEFAULT_LAN_HTTPS_PORT,
		"DENTE_LAN_HTTPS_PORT",
	);
	const udpDiscoveryPort = validatePort(
		env.DENTE_UDP_DISCOVERY_PORT ?? DEFAULT_UDP_DISCOVERY_PORT,
		"DENTE_UDP_DISCOVERY_PORT",
	);
	const mdnsPort = validatePort(env.DENTE_MDNS_PORT ?? DEFAULT_MDNS_PORT, "DENTE_MDNS_PORT");
	const pgPort = validatePort(
		env.PGPORT ?? env.POSTGRES_PORT ?? env.DENTE_PG_PORT ?? DEFAULT_PG_PORT,
		"PGPORT",
		{ forbidLegacy: false },
	);

	const pgHost = env.DENTE_PG_HOST?.trim() || "127.0.0.1";
	if (pgHost !== "127.0.0.1" && pgHost !== "localhost" && pgHost !== "::1") {
		throw new Error(
			`Unsafe DENTE_PG_HOST '${pgHost}': local PG18 must stay on loopback (127.0.0.1)`,
		);
	}

	const lanHttpsEnabled =
		env.DENTE_LAN_HTTPS_ENABLED !== undefined
			? env.DENTE_LAN_HTTPS_ENABLED !== "0"
			: nodeRole === "server_host";
	const lanHttpsHost =
		env.DENTE_LAN_HTTPS_HOST?.trim() || (nodeRole === "server_host" ? "0.0.0.0" : "127.0.0.1");
	const apiHost = env.API_HOST?.trim() || "127.0.0.1";

	const pgDataDir = env.DENTE_PG_DATA_DIR?.trim()
		? path.resolve(env.DENTE_PG_DATA_DIR.trim())
		: path.join(dataDir, "pg18");
	const tlsDir = path.join(configDir, "lan-tls");
	const caCertPath = env.DENTE_LAN_CA_CERT_PATH?.trim() || path.join(tlsDir, "ca-cert.pem");
	const leafCertPath = env.DENTE_LAN_TLS_CERT_PATH?.trim() || path.join(tlsDir, "leaf-cert.pem");
	const leafKeyPath = env.DENTE_LAN_TLS_KEY_PATH?.trim() || path.join(tlsDir, "leaf-key.pem");

	const defaultOrigins = [
		`https://${CANONICAL_LAN_MDNS_HOST}:${lanHttpsPort}`,
		`https://localhost:${lanHttpsPort}`,
		`https://127.0.0.1:${lanHttpsPort}`,
		`http://127.0.0.1:${apiPort}`,
		`http://localhost:${apiPort}`,
	];
	const webOrigin = env.WEB_ORIGIN?.trim() || defaultOrigins.join(",");

	const resolvedBaseDir = baseDir
		? path.resolve(baseDir)
		: path.resolve(scriptDir || process.cwd(), "../..");
	const preflightScript = scriptDir ? path.join(scriptDir, "db-preflight.sh") : "";
	const hasLocalDatabase = nodeRole === "solo_local" || nodeRole === "server_host";

	return {
		platform: defaults.platform,
		baseDir: resolvedBaseDir,
		configDir,
		dataDir,
		logDir,
		pgDataDir,
		envFilePath,
		tlsDir,
		caCertPath,
		leafCertPath,
		leafKeyPath,
		nodeRole,
		hasLocalDatabase,
		ramProfile,
		nodeOptions: `--max-old-space-size=${ramProfile.nodeMaxOldSpaceMb}`,
		apiHost,
		port: apiPort,
		lanHttpsEnabled,
		lanHttpsHost,
		lanHttpsPort,
		udpDiscoveryPort,
		mdnsPort,
		pgHost,
		pgPort,
		webOrigin,
		preflightScript: preflightScript && existsSyncFn(preflightScript) ? preflightScript : "",
	};
}

function extractPasswordFromDatabaseUrl(rawUrl) {
	if (typeof rawUrl !== "string" || !rawUrl.trim()) return null;
	try {
		const parsed = new URL(rawUrl.trim());
		return parsed.password ? decodeURIComponent(parsed.password) : null;
	} catch {
		return null;
	}
}

export function generateCsprngHexPassword(byteLength = 24) {
	return crypto.randomBytes(byteLength).toString("hex");
}

export function buildClinicEnvContent(cfg, existingEnv = {}) {
	const dbUser = existingEnv.POSTGRES_USER || "dental";
	const dbName = existingEnv.POSTGRES_DB || "dental_crm";
	const dbPass =
		existingEnv.POSTGRES_PASSWORD?.trim() ||
		extractPasswordFromDatabaseUrl(existingEnv.DATABASE_URL) ||
		generateCsprngHexPassword(24);
	const authSecret =
		existingEnv.AUTH_TOKEN_SECRET || `sec_${crypto.randomBytes(24).toString("hex")}`;
	const encryptionKey =
		existingEnv.CLINIC_ENCRYPTION_KEY || crypto.randomBytes(16).toString("hex");

	const lines = [
		`# DENTE Dental CRM — Environment Configuration (${cfg.platform}, 08V)`,
		"NODE_ENV=production",
		`DENTE_NODE_ROLE=${cfg.nodeRole}`,
		`DENTE_MEMORY_TIER=${cfg.ramProfile.tier}`,
		`DENTE_LOW_SPEC=${cfg.ramProfile.lowSpecMode ? "1" : "0"}`,
		`DENTE_LOW_SPEC_MODE=${cfg.ramProfile.lowSpecMode ? "1" : "0"}`,
		`NODE_OPTIONS=${cfg.nodeOptions}`,
		`API_HOST=${cfg.apiHost}`,
		`PORT=${cfg.port}`,
		`API_PORT=${cfg.port}`,
		`DENTE_LAN_HTTPS_ENABLED=${cfg.lanHttpsEnabled ? "1" : "0"}`,
		`DENTE_LAN_HTTPS_HOST=${cfg.lanHttpsHost}`,
		`DENTE_LAN_HTTPS_PORT=${cfg.lanHttpsPort}`,
		`DENTE_UDP_DISCOVERY_PORT=${cfg.udpDiscoveryPort}`,
		`DENTE_MDNS_PORT=${cfg.mdnsPort}`,
		"DENTE_PAIRING_PIN_LENGTH=6",
		`WEB_ORIGIN=${cfg.webOrigin}`,
		`DENTE_CONFIG_DIR=${cfg.configDir}`,
		`DENTE_DATA_DIR=${cfg.dataDir}`,
		`DENTE_LOG_DIR=${cfg.logDir}`,
		`DENTE_LAN_TLS_CERT_PATH=${cfg.leafCertPath}`,
		`DENTE_LAN_TLS_KEY_PATH=${cfg.leafKeyPath}`,
		`DENTE_LAN_CA_CERT_PATH=${cfg.caCertPath}`,
		`PG_POOL_MAX=${cfg.ramProfile.pgPoolMax}`,
		`AUTH_TOKEN_SECRET=${authSecret}`,
		`CLINIC_ENCRYPTION_KEY=${encryptionKey}`,
	];

	if (cfg.hasLocalDatabase) {
		const encodedDbPass = encodeURIComponent(dbPass);
		lines.push(
			`DENTE_PG_HOST=${cfg.pgHost}`,
			`PGPORT=${cfg.pgPort}`,
			`POSTGRES_PORT=${cfg.pgPort}`,
			`POSTGRES_USER=${dbUser}`,
			`POSTGRES_DB=${dbName}`,
			`POSTGRES_PASSWORD=${dbPass}`,
			`DATABASE_URL=postgres://${dbUser}:${encodedDbPass}@${cfg.pgHost}:${cfg.pgPort}/${dbName}`,
			`DENTE_PG_DATA_DIR=${cfg.pgDataDir}`,
		);
	}

	return `${lines.join("\n")}\n`;
}

export function ensureClinicEnvFile(cfg, { overwrite = false } = {}) {
	const existing = fs.existsSync(cfg.envFilePath)
		? parseDotEnv(fs.readFileSync(cfg.envFilePath, "utf8"))
		: {};
	if (fs.existsSync(cfg.envFilePath) && !overwrite) {
		return { created: false, envFilePath: cfg.envFilePath, values: existing };
	}
	const content = buildClinicEnvContent(cfg, existing);
	writeFileDurableSync(cfg.envFilePath, content, 0o600);
	return {
		created: true,
		envFilePath: cfg.envFilePath,
		values: parseDotEnv(content),
	};
}

export function parseBootstrapCliArgs(argv) {
	const opts = {
		initEnv: false,
		dryRun: false,
		overwriteEnv: false,
		configDir: null,
		dataDir: null,
		logDir: null,
		envFile: null,
		mode: null,
		ramTier: null,
		totalRamMb: null,
		apiPort: null,
		httpsPort: null,
		udpPort: null,
		pgPort: null,
		clinicHex: null,
		json: false,
	};

	const takeNext = (args, index, flag) => {
		const nextVal = args[index + 1];
		if (nextVal === undefined || nextVal.startsWith("--")) {
			throw new Error(`Missing value for CLI option ${flag}`);
		}
		return nextVal;
	};

	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === "--init-env") {
			opts.initEnv = true;
		} else if (arg === "--dry-run") {
			opts.dryRun = true;
		} else if (arg === "--overwrite-env") {
			opts.overwriteEnv = true;
		} else if (arg === "--json") {
			opts.json = true;
		} else if (arg === "--config-dir") {
			opts.configDir = takeNext(argv, i, arg);
			i += 1;
		} else if (arg === "--data-dir") {
			opts.dataDir = takeNext(argv, i, arg);
			i += 1;
		} else if (arg === "--log-dir") {
			opts.logDir = takeNext(argv, i, arg);
			i += 1;
		} else if (arg === "--env-file") {
			opts.envFile = takeNext(argv, i, arg);
			i += 1;
		} else if (arg === "--mode") {
			opts.mode = takeNext(argv, i, arg);
			i += 1;
		} else if (arg === "--ram-tier") {
			opts.ramTier = takeNext(argv, i, arg);
			i += 1;
		} else if (arg === "--total-ram-mb") {
			const rawMb = takeNext(argv, i, arg);
			const parsedMb = Number.parseInt(rawMb, 10);
			if (!Number.isInteger(parsedMb) || parsedMb < 256) {
				throw new Error(`Invalid --total-ram-mb '${rawMb}': expected integer >= 256`);
			}
			opts.totalRamMb = parsedMb;
			i += 1;
		} else if (arg === "--api-port") {
			opts.apiPort = takeNext(argv, i, arg);
			i += 1;
		} else if (arg === "--https-port") {
			opts.httpsPort = takeNext(argv, i, arg);
			i += 1;
		} else if (arg === "--udp-port") {
			opts.udpPort = takeNext(argv, i, arg);
			i += 1;
		} else if (arg === "--pg-port") {
			opts.pgPort = takeNext(argv, i, arg);
			i += 1;
		} else if (arg === "--clinic-hex") {
			opts.clinicHex = takeNext(argv, i, arg);
			i += 1;
		} else {
			throw new Error(`Unknown CLI argument: ${arg}`);
		}
	}
	return opts;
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
					"<h1>DENTE Dental CRM</h1><p>Клиентский веб-интерфейс не найден. Соберите его командой npm run build -w @dental/web.</p>",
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
		reply.header(
			"Cache-Control",
			rawUrl.startsWith("/assets/") && !isSpaFallback
				? "public, max-age=31536000, immutable"
				: "no-cache, no-store, must-revalidate",
		);
		reply.type(contentType);
		return reply.send(fs.createReadStream(finalPath));
	});
}

function resolveServerModulePath(baseDir) {
	const candidates = [
		path.join(baseDir, "apps", "api", "dist", "server.js"),
		path.join(baseDir, "server", "dist", "server.js"),
		path.join(baseDir, "server", "server.js"),
	];
	return candidates.find((c) => fs.existsSync(c)) || null;
}

function resolveWebDistPath(baseDir) {
	const candidates = [
		path.join(baseDir, "apps", "web", "dist"),
		path.join(baseDir, "web", "dist"),
		path.join(baseDir, "web"),
	];
	return candidates.find((c) => fs.existsSync(path.join(c, "index.html"))) || candidates[0];
}

export async function runCrossOsBootstrap({
	platform,
	scriptDir,
	argv = process.argv.slice(2),
	env = process.env,
} = {}) {
	const logger = createBootstrapLogger(`DENTE ${platform === "darwin" ? "macOS" : "Linux"} Bootstrap`);
	const cli = parseBootstrapCliArgs(argv);

	const mergedEnv = { ...env };
	if (cli.configDir) mergedEnv.DENTE_CONFIG_DIR = cli.configDir;
	if (cli.dataDir) mergedEnv.DENTE_DATA_DIR = cli.dataDir;
	if (cli.logDir) mergedEnv.DENTE_LOG_DIR = cli.logDir;
	if (cli.envFile) mergedEnv.DENTE_ENV_FILE = cli.envFile;
	if (cli.mode) mergedEnv.DENTE_NODE_ROLE = cli.mode;
	if (cli.ramTier) mergedEnv.DENTE_MEMORY_TIER = cli.ramTier;
	if (cli.apiPort) mergedEnv.PORT = cli.apiPort;
	if (cli.httpsPort) mergedEnv.DENTE_LAN_HTTPS_PORT = cli.httpsPort;
	if (cli.udpPort) mergedEnv.DENTE_UDP_DISCOVERY_PORT = cli.udpPort;
	if (cli.pgPort) mergedEnv.PGPORT = cli.pgPort;

	let baseDir = path.resolve(scriptDir, "../..");
	if (
		!fs.existsSync(path.join(baseDir, "apps", "api")) &&
		fs.existsSync(path.resolve(scriptDir, "..", "server"))
	) {
		baseDir = path.resolve(scriptDir, "..");
	}

	const totalMemoryBytes = cli.totalRamMb ? cli.totalRamMb * 1024 * 1024 : os.totalmem();
	const cfg = resolveCrossOsBootstrapConfig({
		platform,
		env: mergedEnv,
		baseDir,
		scriptDir,
		totalMemoryBytes,
	});

	if (cli.initEnv || cli.dryRun) {
		let envResult = { created: false, envFilePath: cfg.envFilePath };
		let tlsResult = null;
		if (!cli.dryRun) {
			fs.mkdirSync(cfg.configDir, { recursive: true });
			fs.mkdirSync(cfg.dataDir, { recursive: true });
			fs.mkdirSync(cfg.logDir, { recursive: true });
			envResult = ensureClinicEnvFile(cfg, { overwrite: cli.overwriteEnv || cli.initEnv });
			if (cfg.lanHttpsEnabled) {
				tlsResult = ensureClinicLanTlsFiles({
					configDir: cfg.configDir,
					clinicHex: cli.clinicHex || mergedEnv.DENTE_CLINIC_HEX || "clinic",
					httpsPort: cfg.lanHttpsPort,
				});
			}
		}
		const summary = sanitizeConfigForLog({
			platform: cfg.platform,
			nodeRole: cfg.nodeRole,
			ramTier: cfg.ramProfile.tier,
			nodeOptions: cfg.nodeOptions,
			pgPoolMax: cfg.ramProfile.pgPoolMax,
			pgSharedBuffers: cfg.ramProfile.pgSharedBuffers,
			pgMaxConnections: cfg.ramProfile.pgMaxConnections,
			apiHost: cfg.apiHost,
			port: cfg.port,
			lanHttpsEnabled: cfg.lanHttpsEnabled,
			lanHttpsHost: cfg.lanHttpsHost,
			lanHttpsPort: cfg.lanHttpsPort,
			udpDiscoveryPort: cfg.udpDiscoveryPort,
			mdnsPort: cfg.mdnsPort,
			pgHost: cfg.pgHost,
			pgPort: cfg.pgPort,
			envFilePath: envResult.envFilePath,
			envCreated: envResult.created,
			tlsReady: Boolean(tlsResult),
			caFingerprintSha256: tlsResult?.caFingerprintSha256 || null,
		});
		if (cli.json) {
			process.stdout.write(`${JSON.stringify(summary)}\n`);
		} else {
			logger.info(`Bootstrap configuration prepared (${cfg.nodeRole}, ${cfg.ramProfile.tier})`);
			process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
		}
		return summary;
	}

	try {
		process.chdir(cfg.baseDir);
	} catch (chdirErr) {
		logger.warn("Failed to change working directory", chdirErr);
	}

	ensureClinicEnvFile(cfg, { overwrite: false });
	const fileEnv = parseDotEnv(fs.readFileSync(cfg.envFilePath, "utf8"));
	for (const [k, v] of Object.entries(fileEnv)) {
		if (!process.env[k]) {
			process.env[k] = v;
		}
	}

	const liveCfg = resolveCrossOsBootstrapConfig({
		platform,
		env: process.env,
		baseDir: cfg.baseDir,
		scriptDir,
		totalMemoryBytes,
	});

	process.env.NODE_ENV = process.env.NODE_ENV || "production";
	process.env.DENTE_NODE_ROLE = liveCfg.nodeRole;
	process.env.DENTE_MEMORY_TIER = liveCfg.ramProfile.tier;
	process.env.DENTE_LOW_SPEC = liveCfg.ramProfile.lowSpecMode ? "1" : "0";
	process.env.DENTE_LOW_SPEC_MODE = liveCfg.ramProfile.lowSpecMode ? "1" : "0";
	process.env.API_HOST = liveCfg.apiHost;
	process.env.PORT = String(liveCfg.port);
	process.env.API_PORT = String(liveCfg.port);
	process.env.DENTE_LAN_HTTPS_ENABLED = liveCfg.lanHttpsEnabled ? "1" : "0";
	process.env.DENTE_LAN_HTTPS_HOST = liveCfg.lanHttpsHost;
	process.env.DENTE_LAN_HTTPS_PORT = String(liveCfg.lanHttpsPort);
	process.env.DENTE_UDP_DISCOVERY_PORT = String(liveCfg.udpDiscoveryPort);
	process.env.DENTE_PG_HOST = liveCfg.pgHost;
	process.env.WEB_ORIGIN = liveCfg.webOrigin;

	if (liveCfg.lanHttpsEnabled) {
		const tls = ensureClinicLanTlsFiles({
			configDir: liveCfg.configDir,
			clinicHex: process.env.DENTE_CLINIC_HEX || "clinic",
			httpsPort: liveCfg.lanHttpsPort,
		});
		process.env.DENTE_LAN_TLS_CERT_PATH = tls.leafCertPath;
		process.env.DENTE_LAN_TLS_KEY_PATH = tls.leafKeyPath;
		process.env.DENTE_LAN_CA_CERT_PATH = tls.caCertPath;
		process.env.DENTE_LAN_CA_FINGERPRINT = tls.caFingerprintSha256;
		logger.info(`LAN TLS ready (${tls.mdnsOrigin}, leafRefreshed=${tls.leafRefreshed})`);
	}

	if (liveCfg.hasLocalDatabase && liveCfg.preflightScript) {
		logger.info(`Running database preflight: ${liveCfg.preflightScript}`);
		execFileSync(
			"bash",
			[liveCfg.preflightScript, "--start", "--env-file", liveCfg.envFilePath, "--data-dir", liveCfg.pgDataDir],
			{ encoding: "utf8", timeout: 90_000 },
		);
	}

	const serverModulePath = resolveServerModulePath(liveCfg.baseDir);
	const webDistPath = resolveWebDistPath(liveCfg.baseDir);
	if (!serverModulePath) {
		throw new Error(`Compiled API entrypoint not found under ${liveCfg.baseDir}. Run npm run build first.`);
	}

	const serverModule = await import(pathToFileURL(serverModulePath).href);
	const app = await serverModule.createDenteApiApp();
	registerSpaStaticNotFoundHandler(app, webDistPath);

	const lanTlsConfig =
		typeof serverModule.resolveLanTlsServerConfig === "function"
			? serverModule.resolveLanTlsServerConfig({
					primaryHost: liveCfg.apiHost,
					primaryPort: liveCfg.port,
				})
			: { enabled: false, primaryPortIsTls: false };

	let lanTlsHandle = null;
	if (lanTlsConfig.enabled && typeof serverModule.startLanTlsServer === "function") {
		if (lanTlsConfig.primaryPortIsTls) {
			await app.ready();
			lanTlsHandle = await serverModule.startLanTlsServer(app, lanTlsConfig);
			logger.info(`Unified LAN HTTPS/WSS listening on https://${lanTlsConfig.host}:${lanTlsHandle.port}`);
		} else {
			await app.listen({ host: "127.0.0.1", port: liveCfg.port });
			lanTlsHandle = await serverModule.startLanTlsServer(app, lanTlsConfig);
			logger.info(
				`Loopback API http://127.0.0.1:${liveCfg.port} + LAN HTTPS https://${lanTlsConfig.host}:${lanTlsHandle.port}`,
			);
		}
	} else {
		await app.listen({ host: "127.0.0.1", port: liveCfg.port });
		logger.info(`Loopback API listening on http://127.0.0.1:${liveCfg.port}`);
	}

	let shuttingDown = false;
	const shutdown = async (signal) => {
		if (shuttingDown) return;
		shuttingDown = true;
		logger.info(`Received ${signal}. Draining connections...`);
		try {
			if (lanTlsHandle) {
				await lanTlsHandle.close();
				lanTlsHandle = null;
			}
			await app.close();
			logger.info("Server stopped cleanly.");
			process.exit(0);
		} catch (err) {
			logger.error("Error during shutdown", err);
			process.exit(1);
		}
	};

	process.on("SIGINT", () => void shutdown("SIGINT"));
	process.on("SIGTERM", () => void shutdown("SIGTERM"));
	return { app, lanTlsHandle, cfg: liveCfg };
}
