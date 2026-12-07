/**
 * DENTE Dental CRM — Anonymized Support Bundle Builder (`PiiAndSecretSanitizer`) (H6)
 *
 * Strictly scrubs all PII (FIO, phones, emails, ICD-10 K0x codes) and ALL secrets
 * (JWTs, encryption keys, admin secrets, tokens, passwords) before writing `.zip` with `yazl`.
 */

const { PassThrough } = require("node:stream");
const yazl = require("yazl");

const JWT_RE = /\b(?:Bearer\s+)?eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/gi;
const SECRET_KV_RE =
	/\b(password|passwd|secret|token|apikey|api_key|encryption_key|clinictoken|stafftoken|authorization|auth_token_secret|clinic_encryption_key|sbp_webhook_secret)\s*[:=]\s*([^\s,;'"}\]]+)/gi;
const PHONE_RE = /(?:\+7|8)[\s\-()]*\d{3}[\s\-()]*\d{3}[\s\-()]*\d{2}[\s\-()]*\d{2}/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const ICD_K0X_RE = /(^|[^A-Za-z0-9])K0[0-9](?:\.[0-9]{1,2})?(?=$|[^A-Za-z0-9])/gi;
const FIO_RE =
	/(^|[^А-ЯЁа-яёA-Za-z0-9_])[А-ЯЁ][а-яё]{1,24}\s+[А-ЯЁ][а-яё]{1,24}(?:\s+[А-ЯЁ][а-яё]{2,28})?(?=$|[^А-ЯЁа-яёA-Za-z0-9_])/g;
const SENSITIVE_KEY_RE =
	/(name|fio|fullName|firstName|lastName|middleName|patient|phone|mobile|email|diagnosis|complaint|icd|mkb|token|secret|password|key|auth|cookie|credential|encrypted)/i;

function scrubSupportText(input) {
	return String(input ?? "")
		.replace(JWT_RE, "[REDACTED_JWT]")
		.replace(SECRET_KV_RE, "$1=[REDACTED_SECRET]")
		.replace(EMAIL_RE, "[REDACTED_EMAIL]")
		.replace(PHONE_RE, "[REDACTED_PHONE]")
		.replace(ICD_K0X_RE, "$1[REDACTED_DIAGNOSIS]")
		.replace(FIO_RE, "$1[REDACTED_FIO]");
}

function scrubSupportValue(val, depth = 0) {
	if (depth > 8 || val === null || val === undefined) return val;
	if (typeof val === "string") return scrubSupportText(val);
	if (typeof val === "number" || typeof val === "boolean") return val;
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

function buildAnonymizedSupportBundleBuffer(payload = {}) {
	return new Promise((resolve, reject) => {
		const zip = new yazl.ZipFile();
		const out = new PassThrough();
		const chunks = [];
		out.on("data", (c) => chunks.push(c));
		out.on("error", reject);
		out.on("end", () => resolve(Buffer.concat(chunks)));
		zip.outputStream.pipe(out);

		const sanitizedSummary = scrubSupportValue({
			generatedAt: new Date().toISOString(),
			appVersion: payload.appVersion || "unknown",
			workstations: payload.workstations || [],
			hardwareDevices: payload.hardwareDevices || [],
			firewallStatus: payload.firewallStatus || {},
		});
		const sanitizedLogs = scrubSupportText(String(payload.logsText || ""));

		zip.addBuffer(
			Buffer.from(JSON.stringify(sanitizedSummary, null, 2), "utf8"),
			"support-summary.json",
		);
		zip.addBuffer(Buffer.from(sanitizedLogs, "utf8"), "hardware-logs.txt");
		zip.end();
	});
}

module.exports = {
	scrubSupportText,
	scrubSupportValue,
	buildAnonymizedSupportBundleBuffer,
};
