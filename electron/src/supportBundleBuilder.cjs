/**
 * DENTE Dental CRM — Anonymized Support Bundle Builder (`Zero-PHI dente-diag.zip`) (H6 / H-28)
 *
 * Strictly scrubs all PII (FIO, initials, phones, emails, SNILS, passports, cards, ICD-10 diagnoses)
 * and ALL secrets (JWTs, Bearer/Basic tokens, DB DSNs, encryption keys, passwords) before writing `.zip` with `yazl`.
 */

const { PassThrough } = require("node:stream");
const yazl = require("yazl");
const { createDesktopLogger } = require("./desktopLogger.cjs");

const logger = createDesktopLogger("SupportBundleBuilder");
const DEFAULT_BUNDLE_FILENAME = "dente-diag.zip";
const MAX_LOG_LINES = 500;
const MAX_LOGS_BYTES = 1_200_000;
const MAX_JSON_ENTRY_BYTES = 512 * 1024;
const MAX_SUPPORT_BUNDLE_ZIP_BYTES = 4 * 1024 * 1024;

const PEM_PRIVATE_KEY_RE =
	/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const JWT_RE = /\b(?:Bearer\s+)?eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/gi;
const BEARER_OR_BASIC_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9\-_.~+/=]{8,}\b/gi;
const DSN_PASSWORD_RE =
	/((?:postgres(?:ql)?|mysql|redis|valkey|mongodb|amqps?|https?):\/\/[^:\s/@"']+:)([^@\s"']+)(@)/gi;
const SECRET_KV_RE =
	/(["']?)(password|passwd|pwd|secret|token|apikey|api_key|encryption_key|clinictoken|stafftoken|authtoken|refreshtoken|access_token|pairingtoken|authorization|auth_token_secret|clinic_encryption_key|clinicencryptionkey|sbp_webhook_secret|vault_kek_hex|pgpassword|database_url|dente_admin_secret|x-dente-admin-secret|x-dente-agent-token|x-dente-loopback-attest|x-api-key|x-goog-api-key|signing_key|private_key|gemini_api_key|google_api_key|groq_api_key|openai_api_key|anthropic_api_key|agentrouter_api_key|openrouter_api_key|modular_cloud_api_keys|cloptima_ai_tokens|dl_new_api_keys|keenable_api_key|tavily_api_key)\1\s*[:=]\s*(?:"([^"]*)"|'([^']*)'|([^\s,;'"}\]]+))/gi;
const URL_API_KEY_PARAM_RE =
	/([?&](?:key|api[_-]?key|access[_-]?token|auth[_-]?token|token|secret)=)([^&#\s"']+)/gi;
const API_KEY_PREFIX_RE =
	/(?<![A-Za-z0-9_-])(?:sk-mod-o-[A-Za-z0-9]+-[A-Fa-f0-9]+|clop_vk_[A-Za-z0-9_-]{8,}|dl_sk_[A-Za-z0-9_-]{8,}|keen_[A-Za-z0-9_-]{8,}|AQ\.[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{20,}|gsk_[A-Za-z0-9_-]{15,}|tvly-[A-Za-z0-9_-]{10,}|sk-(?:proj-|ant-)?[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,})/g;
const CARD_PAN_RE = /(?<!\d)(?:\d{4}[ -]){3}\d{4}(?!\d)/g;
const SNILS_RE = /(?<!\d)\d{3}[-\s_]?\d{3}[-\s_]?\d{3}[-\s_]?\d{2}(?!\d)/g;
const PASSPORT_RE = /(?<!\d)\d{2}[\s_]?\d{2}[\s_]\d{6}(?!\d)/g;
const PASSPORT_LABELED_RE =
	/(паспорт|серия|passport)\s*[:=#№]?\s*\d{2}[\s_]*\d{2}[\s_]*\d{6}/gi;
const PHONE_RE = /(?<!\d)(?:\+7|8)[\s\-()_]*\d{3}[\s\-()_]*\d{3}[\s\-()_]*\d{2}[\s\-()_]*\d{2}(?!\d)/g;
const INTL_PHONE_RE =
	/(?<![A-Za-z0-9.])\+(?:998|375|994|995|996|374|971|49|44|33|1)[\s\-()]*(?:\d[\s\-()]*){7,11}\d/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const WIN_USER_PATH_RE =
	/([A-Za-z]:(?:\\\\|\\|\/)Users(?:\\\\|\\|\/))([^\s\\/"'<>:;*?|,\]]+)(?=(?:\\\\|\\|\/|$|["'\s,;)\]}]))/gi;
const POSIX_USER_PATH_RE =
	/(\/(?:Users|home)\/)([^\s/"'<>:;*?|,\]]+)(?=(?:\/|$|["'\s,;)\]}]))/g;
const ICD_DENTAL_RE =
	/(^|[^A-Za-z0-9])(?:K[01][0-9]|M2[67]|S0[0-9]|T78|T8[0-8]|Z01|Z9[67]|G50)(?:\.[0-9]{1,2})?(?=$|[^A-Za-z0-9])/gi;
const FIO_RE =
	/(^|[^А-ЯЁа-яёA-Za-z0-9])[А-ЯЁ][а-яё]{1,24}(?:\s+|_)[А-ЯЁ][а-яё]{1,24}(?:(?:\s+|_)[А-ЯЁ][а-яё]{2,28})?(?=$|[^А-ЯЁа-яёA-Za-z0-9])/g;
const FIO_INITIALS_RE =
	/(^|[^А-ЯЁа-яёA-Za-z0-9])[А-ЯЁ][а-яё]{1,24}(?:\s+|_)[А-ЯЁ]\.(?:\s*|_)[А-ЯЁ]\.(?=$|[^А-ЯЁа-яёA-Za-z0-9])/g;
const FIO_UPPER_RE =
	/(^|[^А-ЯЁа-яёA-Za-z0-9])[А-ЯЁ]{2,24}(?:\s+|_)[А-ЯЁ]{2,24}(?:\s+|_)[А-ЯЁ]{2,28}(?=$|[^А-ЯЁа-яёA-Za-z0-9])/g;
const SENSITIVE_KEY_RE =
	/(name|fio|fullName|firstName|lastName|middleName|patient|phone|mobile|email|snils|passport|oms|polis|birth|dob|address|street|diagnosis|complaint|anamnesis|treatment|icd|mkb|token|secret|password|passwd|pwd|key|auth|cookie|credential|encrypted|dsn|database_url|pgpassword|connectionstring|kek|private)/i;

function scrubSupportText(input) {
	return String(input ?? "")
		.replace(PEM_PRIVATE_KEY_RE, "[REDACTED_PRIVATE_KEY]")
		.replace(JWT_RE, "[REDACTED_JWT]")
		.replace(BEARER_OR_BASIC_RE, "$1 [REDACTED_TOKEN]")
		.replace(DSN_PASSWORD_RE, "$1[REDACTED_SECRET]$3")
		.replace(URL_API_KEY_PARAM_RE, "$1[REDACTED_SECRET]")
		.replace(SECRET_KV_RE, "$1$2$1=[REDACTED_SECRET]")
		.replace(API_KEY_PREFIX_RE, "[REDACTED_API_KEY]")
		.replace(WIN_USER_PATH_RE, "$1[REDACTED_USER]")
		.replace(POSIX_USER_PATH_RE, "$1[REDACTED_USER]")
		.replace(EMAIL_RE, "[REDACTED_EMAIL]")
		.replace(CARD_PAN_RE, "[REDACTED_CARD]")
		.replace(PASSPORT_LABELED_RE, "$1 [REDACTED_PASSPORT]")
		.replace(PASSPORT_RE, "[REDACTED_PASSPORT]")
		.replace(SNILS_RE, "[REDACTED_SNILS]")
		.replace(PHONE_RE, "[REDACTED_PHONE]")
		.replace(INTL_PHONE_RE, "[REDACTED_PHONE]")
		.replace(ICD_DENTAL_RE, "$1[REDACTED_DIAGNOSIS]")
		.replace(FIO_INITIALS_RE, "$1[REDACTED_FIO]")
		.replace(FIO_UPPER_RE, "$1[REDACTED_FIO]")
		.replace(FIO_RE, "$1[REDACTED_FIO]");
}

function scrubSupportValue(val, depth = 0) {
	if (depth > 8 || val === null || val === undefined) return val;
	if (typeof val === "string") return scrubSupportText(val);
	if (typeof val === "number" || typeof val === "boolean") return val;
	if (typeof val === "bigint") return val.toString();
	if (val instanceof Date) return val.toISOString();
	if (Array.isArray(val)) return val.map((x) => scrubSupportValue(x, depth + 1));
	if (typeof val === "object") {
		const out = {};
		for (const [k, v] of Object.entries(val)) {
			out[k] = SENSITIVE_KEY_RE.test(k) ? "[REDACTED]" : scrubSupportValue(v, depth + 1);
		}
		return out;
	}
	return scrubSupportText(String(val));
}

function trimAndScrubLogs(rawLogsText) {
	const scrubbed = scrubSupportText(String(rawLogsText || ""));
	const lines = scrubbed.split(/\r?\n/);
	const tailLines = lines.length > MAX_LOG_LINES ? lines.slice(-MAX_LOG_LINES) : lines;
	const joined = tailLines.join("\n");
	if (Buffer.byteLength(joined, "utf8") <= MAX_LOGS_BYTES) {
		return joined;
	}
	const buf = Buffer.from(joined, "utf8");
	return buf.subarray(buf.length - MAX_LOGS_BYTES).toString("utf8");
}

function serializeJsonEntryCapped(entryName, value, maxBytes = MAX_JSON_ENTRY_BYTES) {
	const jsonStr = JSON.stringify(value, null, 2);
	const byteLen = Buffer.byteLength(jsonStr, "utf8");
	if (byteLen <= maxBytes) {
		return Buffer.from(jsonStr, "utf8");
	}
	logger.warn("Support bundle JSON entry exceeded size cap; replacing with truncation marker", {
		entryName,
		originalBytes: byteLen,
		maxBytes,
	});
	return Buffer.from(
		JSON.stringify(
			{
				truncated: true,
				entry: entryName,
				originalBytes: byteLen,
				maxBytes,
				reason: "size_limit_exceeded",
			},
			null,
			2,
		),
		"utf8",
	);
}

function buildAnonymizedSupportBundleBuffer(payload = {}, options = {}) {
	const maxZipBytes =
		Number.isFinite(options.maxZipBytes) && options.maxZipBytes > 0
			? Math.floor(options.maxZipBytes)
			: MAX_SUPPORT_BUNDLE_ZIP_BYTES;
	const maxJsonEntryBytes =
		Number.isFinite(options.maxJsonEntryBytes) && options.maxJsonEntryBytes > 0
			? Math.floor(options.maxJsonEntryBytes)
			: MAX_JSON_ENTRY_BYTES;

	return new Promise((resolve, reject) => {
		const zip = new yazl.ZipFile();
		const out = new PassThrough();
		const chunks = [];
		let totalBytes = 0;
		let settled = false;

		const failOnce = (err) => {
			if (settled) return;
			settled = true;
			zip.outputStream.unpipe(out);
			out.destroy();
			reject(err);
		};

		out.on("data", (chunk) => {
			if (settled) return;
			totalBytes += chunk.length;
			if (totalBytes > maxZipBytes) {
				logger.warn("Support bundle ZIP exceeded byte ceiling; aborting stream", {
					totalBytes,
					maxZipBytes,
				});
				failOnce(new Error("SUPPORT_BUNDLE_TOO_LARGE"));
				return;
			}
			chunks.push(chunk);
		});
		out.on("error", failOnce);
		out.on("end", () => {
			if (settled) return;
			settled = true;
			resolve(Buffer.concat(chunks));
		});
		zip.outputStream.on("error", failOnce);
		zip.outputStream.pipe(out);

		const generatedAt = new Date().toISOString();
		const sanitizedSummary = scrubSupportValue({
			bundleFormat: "DENTE_ZERO_PHI_DIAG_V1",
			generatedAt,
			appVersion: payload.appVersion || "unknown",
			platform: payload.platform || process.platform,
			workstations: payload.workstations || [],
			hardwareDevices: payload.hardwareDevices || [],
			firewallStatus: payload.firewallStatus || {},
			piiScrubbed: true,
		});
		const sanitizedLogs = trimAndScrubLogs(payload.logsText || "");

		zip.addBuffer(
			serializeJsonEntryCapped("support-summary.json", sanitizedSummary, maxJsonEntryBytes),
			"support-summary.json",
		);
		zip.addBuffer(Buffer.from(sanitizedLogs, "utf8"), "hardware-logs.txt");

		if (payload.systemHealth !== undefined) {
			zip.addBuffer(
				serializeJsonEntryCapped("system-health.json", scrubSupportValue(payload.systemHealth), maxJsonEntryBytes),
				"system-health.json",
			);
		}
		if (payload.kktStatus !== undefined) {
			zip.addBuffer(
				serializeJsonEntryCapped("kkt-status.json", scrubSupportValue(payload.kktStatus), maxJsonEntryBytes),
				"kkt-status.json",
			);
		}
		if (payload.frictionTelemetry !== undefined) {
			zip.addBuffer(
				serializeJsonEntryCapped("friction-telemetry.json", scrubSupportValue(payload.frictionTelemetry), maxJsonEntryBytes),
				"friction-telemetry.json",
			);
		}
		if (typeof payload.journalText === "string" && payload.journalText.trim().length > 0) {
			const sanitizedJournal = trimAndScrubLogs(payload.journalText);
			zip.addBuffer(Buffer.from(sanitizedJournal, "utf8"), "diagnostic-journal.jsonl");
		}

		zip.end();
	});
}

module.exports = {
	DEFAULT_BUNDLE_FILENAME,
	MAX_LOG_LINES,
	MAX_LOGS_BYTES,
	MAX_JSON_ENTRY_BYTES,
	MAX_SUPPORT_BUNDLE_ZIP_BYTES,
	scrubSupportText,
	scrubSupportValue,
	trimAndScrubLogs,
	buildAnonymizedSupportBundleBuffer,
};
