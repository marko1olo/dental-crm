/**
 * DENTE Dental CRM — Desktop Structured Logger
 *
 * Writes structured log lines to stderr and optionally rotates/appends
 * to `userData/logs/desktop.log` without blocking the Electron main loop.
 */

const fs = require("node:fs");
const path = require("node:path");

const MAX_LOG_FILE_BYTES = 2 * 1024 * 1024;
let configuredLogFilePath = null;

const LOG_PEM_PRIVATE_KEY_RE =
	/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const LOG_JWT_RE = /\b(?:Bearer\s+)?eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/gi;
const LOG_AUTH_HEADER_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9\-_.~+/=]{8,}\b/gi;
const LOG_DSN_PASS_RE =
	/((?:postgres(?:ql)?|mysql|redis|valkey|mongodb|amqps?|https?):\/\/[^:\s/@"']+:)([^@\s"']+)(@)/gi;
const LOG_SECRET_KV_RE =
	/(["']?)(password|passwd|pwd|secret|token|apikey|api_key|encryption_key|clinictoken|stafftoken|authtoken|refreshtoken|pairingtoken|authorization|auth_token_secret|clinic_encryption_key|sbp_webhook_secret|vault_kek_hex|pgpassword|database_url|dente_admin_secret|x-dente-admin-secret|x-dente-agent-token|x-dente-loopback-attest|x-api-key|signing_key|private_key)\1\s*[:=]\s*(?:"([^"]*)"|'([^']*)'|([^\s,;'"}\]]+))/gi;
const LOG_API_PREFIX_RE = /\b(?:AIza[0-9A-Za-z_-]{20,}|sk-(?:proj-)?[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,})\b/g;
const LOG_SNILS_RE = /(?<!\d)\d{3}[-\s_]?\d{3}[-\s_]?\d{3}[-\s_]?\d{2}(?!\d)/g;
const LOG_PHONE_RE = /(?<!\d)(?:\+7|8)[\s\-()_]*\d{3}[\s\-()_]*\d{3}[\s\-()_]*\d{2}[\s\-()_]*\d{2}(?!\d)/g;
const LOG_EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const LOG_SENSITIVE_KEY_RE =
	/(password|passwd|pwd|secret|token|apikey|api_key|authorization|cookie|credential|encrypted|dsn|database_url|pgpassword|connectionstring|kek|dek|privatekey|private_key|attestation|snils|passport|phone|mobile|email|patientname|fullname)/i;

function redactLogText(input) {
	return String(input ?? "")
		.replace(LOG_PEM_PRIVATE_KEY_RE, "[REDACTED_PRIVATE_KEY]")
		.replace(LOG_JWT_RE, "[REDACTED_JWT]")
		.replace(LOG_AUTH_HEADER_RE, "$1 [REDACTED_TOKEN]")
		.replace(LOG_DSN_PASS_RE, "$1[REDACTED_SECRET]$3")
		.replace(LOG_SECRET_KV_RE, "$1$2$1=[REDACTED_SECRET]")
		.replace(LOG_API_PREFIX_RE, "[REDACTED_API_KEY]")
		.replace(LOG_EMAIL_RE, "[REDACTED_EMAIL]")
		.replace(LOG_SNILS_RE, "[REDACTED_SNILS]")
		.replace(LOG_PHONE_RE, "[REDACTED_PHONE]");
}

function redactLogMeta(meta, depth = 0, seen = new WeakSet()) {
	if (depth > 6 || meta === undefined || meta === null) return meta;
	if (typeof meta === "string") return redactLogText(meta);
	if (typeof meta === "number" || typeof meta === "boolean") return meta;
	if (typeof meta === "bigint") return meta.toString();
	if (meta instanceof Date) return meta.toISOString();
	if (meta instanceof Error) {
		return {
			error: redactLogText(meta.message),
			...(meta.code ? { code: String(meta.code) } : {}),
		};
	}
	if (typeof meta === "object") {
		if (seen.has(meta)) return "[Circular]";
		seen.add(meta);
		if (Array.isArray(meta)) {
			return meta.map((item) => redactLogMeta(item, depth + 1, seen));
		}
		const out = {};
		for (const [k, v] of Object.entries(meta)) {
			out[k] = LOG_SENSITIVE_KEY_RE.test(k) ? "[REDACTED]" : redactLogMeta(v, depth + 1, seen);
		}
		return out;
	}
	return redactLogText(String(meta));
}

function configureDesktopLogFile(userDataDir) {
	if (!userDataDir || typeof userDataDir !== "string") {
		configuredLogFilePath = null;
		return null;
	}
	try {
		const logsDir = path.join(userDataDir, "logs");
		fs.mkdirSync(logsDir, { recursive: true });
		const logPath = path.join(logsDir, "desktop.log");
		if (fs.existsSync(logPath)) {
			const stat = fs.statSync(logPath);
			if (stat.size > MAX_LOG_FILE_BYTES) {
				const rotatedPath = `${logPath}.1`;
				fs.renameSync(logPath, rotatedPath);
			}
		}
		configuredLogFilePath = logPath;
		return logPath;
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		process.stderr.write(`[DesktopLogger] Failed to configure log file: ${msg}\n`);
		return null;
	}
}

function serializeLogMeta(meta) {
	if (meta === undefined || meta === null) return "";
	if (meta instanceof Error) {
		return ` ${JSON.stringify(redactLogMeta(meta))}`;
	}
	if (typeof meta === "object") {
		try {
			return ` ${JSON.stringify(redactLogMeta(meta))}`;
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			return ` {"serializationError":${JSON.stringify(redactLogText(msg))}}`;
		}
	}
	return ` ${redactLogText(String(meta))}`;
}

function writeLogEntry(level, scope, message, meta) {
	const ts = new Date().toISOString();
	const safeMessage = redactLogText(message);
	const line = `${ts} [${level.toUpperCase()}] [${scope}] ${safeMessage}${serializeLogMeta(meta)}\n`;
	if (level === "error" || level === "warn") {
		process.stderr.write(line);
	}
	if (configuredLogFilePath) {
		fs.promises.appendFile(configuredLogFilePath, line, "utf8").catch((err) => {
			const errMsg = err instanceof Error ? err.message : String(err);
			process.stderr.write(`[DesktopLogger] Async append failed: ${errMsg}\n`);
		});
	}
}

function createDesktopLogger(scope = "DesktopMain") {
	return {
		info(message, meta) {
			writeLogEntry("info", scope, message, meta);
		},
		warn(message, meta) {
			writeLogEntry("warn", scope, message, meta);
		},
		error(message, meta) {
			writeLogEntry("error", scope, message, meta);
		},
		debug(message, meta) {
			if (process.env.DENTE_DESKTOP_DEBUG === "1") {
				writeLogEntry("debug", scope, message, meta);
			}
		},
	};
}

module.exports = {
	configureDesktopLogFile,
	createDesktopLogger,
	redactLogText,
	redactLogMeta,
};
