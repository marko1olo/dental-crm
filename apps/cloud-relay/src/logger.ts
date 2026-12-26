/**
 * Structured JSON logger for the standalone stateless Edge Relay service.
 * Outputs NDJSON to stdout/stderr without console.log calls.
 * Enforces Zero-PHI & Secret Redaction (W04 / 152-FZ / 420-FZ):
 * masks auth/API-key headers and strips request/response bodies, prompts, transcripts, and images.
 */

export interface RelayLogger {
	debug: (meta: Record<string, unknown>, message: string) => void;
	info: (meta: Record<string, unknown>, message: string) => void;
	warn: (meta: Record<string, unknown>, message: string) => void;
	error: (meta: Record<string, unknown>, message: string) => void;
}

export interface CreateRelayLoggerOptions {
	readonly service?: string | undefined;
	readonly silent?: boolean | undefined;
	readonly onLog?: ((entry: Record<string, unknown>, serialized: string) => void) | undefined;
}

const REDACTED_MARKER = "[REDACTED]";
const STRIPPED_PHI_MARKER = "[STRIPPED_ZERO_PHI]";

const SECRET_HEADER_KEYS = new Set([
	"authorization",
	"x-api-key",
	"x-goog-api-key",
	"api-key",
	"apikey",
	"api_key",
	"cookie",
	"set-cookie",
	"x-dente-signature",
	"x-control-plane-admin-secret",
	"privatekey",
	"private_key",
	"secret",
	"token",
	"password",
]);

const FORBIDDEN_PHI_BODY_KEYS = new Set([
	"body",
	"reqbody",
	"resbody",
	"req_body",
	"res_body",
	"rawbody",
	"prompt",
	"prompts",
	"messages",
	"content",
	"transcript",
	"text",
	"audio",
	"audiobase64",
	"image",
	"imagebase64",
	"image_url",
	"imagedataurl",
	"patientname",
	"patient_name",
	"diagnosis",
	"complaints",
	"phi",
]);

const INLINE_SECRET_PATTERNS: readonly (readonly [RegExp, string])[] = [
	[/([?&](?:key|api_key|apikey|token|access_token)=)[^&\s"'<>]+/gi, `$1${REDACTED_MARKER}`],
	[/(x-(?:api|goog-api)-key\s*[:=]\s*)[a-zA-Z0-9._~+/-]{8,}/gi, `$1${REDACTED_MARKER}`],
	[/\bAIza[0-9A-Za-z_-]{20,}\b/g, REDACTED_MARKER],
	[/\bAQ\.[0-9A-Za-z_-]{20,}\b/g, REDACTED_MARKER],
	[/\bAQVN[0-9A-Za-z_-]{16,}\b/g, REDACTED_MARKER],
	[/\bsk-mod-o-[0-9A-Za-z]+-[0-9A-Fa-f]{16,}\b/g, REDACTED_MARKER],
	[/\bsk-ant-[0-9A-Za-z_-]{16,}\b/g, REDACTED_MARKER],
	[/\bsk-(?:proj-|live-|test-)?[0-9A-Za-z_-]{16,}\b/g, REDACTED_MARKER],
	[/\bclop_vk_[0-9A-Za-z_-]{10,}\b/g, REDACTED_MARKER],
	[/\bdl_sk_[0-9A-Za-z_-]{10,}\b/g, REDACTED_MARKER],
	[/\bkeen_[0-9A-Za-z_-]{10,}\b/g, REDACTED_MARKER],
	[/\btvly-[0-9A-Za-z_-]{10,}\b/g, REDACTED_MARKER],
	[/\bgsk_[0-9A-Za-z_-]{16,}\b/g, REDACTED_MARKER],
	[/\bBearer\s+[0-9A-Za-z._~+/-]{12,}=*/gi, REDACTED_MARKER],
	[/\/\/[^/@\s]+:[^/@\s]+@/g, "//***:***@"],
];

export function maskKeysInText(input: string): string {
	let out = input;
	for (const [pattern, replacement] of INLINE_SECRET_PATTERNS) {
		out = out.replace(pattern, replacement);
	}
	return out;
}

function scrubSecretStrings(input: string): string {
	return maskKeysInText(input);
}

function sanitizeValueForZeroPhiLog(value: unknown, depth = 0): unknown {
	if (depth > 5) return "[DEPTH_LIMIT]";
	if (value === null || value === undefined) return value;
	if (typeof value === "string") {
		return scrubSecretStrings(value);
	}
	if (typeof value === "number" || typeof value === "boolean") {
		return value;
	}
	if (Array.isArray(value)) {
		return value.slice(0, 32).map((item) => sanitizeValueForZeroPhiLog(item, depth + 1));
	}
	if (typeof value === "object") {
		const out: Record<string, unknown> = {};
		for (const [key, nested] of Object.entries(value)) {
			const lower = key.toLowerCase();
			if (SECRET_HEADER_KEYS.has(lower) || lower.includes("apikey") || lower.includes("api_key") || lower.includes("secret")) {
				out[key] = REDACTED_MARKER;
				continue;
			}
			if (FORBIDDEN_PHI_BODY_KEYS.has(lower)) {
				out[key] = STRIPPED_PHI_MARKER;
				continue;
			}
			out[key] = sanitizeValueForZeroPhiLog(nested, depth + 1);
		}
		return out;
	}
	return String(value);
}

export function redactRelayLogMeta(meta: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [key, nested] of Object.entries(meta)) {
		const lower = key.toLowerCase();
		if (
			SECRET_HEADER_KEYS.has(lower) ||
			lower.includes("apikey") ||
			lower.includes("api_key") ||
			lower.includes("secret")
		) {
			out[key] = REDACTED_MARKER;
			continue;
		}
		if (FORBIDDEN_PHI_BODY_KEYS.has(lower)) {
			out[key] = STRIPPED_PHI_MARKER;
			continue;
		}
		out[key] = sanitizeValueForZeroPhiLog(nested, 1);
	}
	return out;
}

export function serializeRelayError(err: unknown): Record<string, unknown> {
	if (err instanceof Error) {
		return {
			name: err.name,
			message: scrubSecretStrings(err.message),
		};
	}
	return { message: scrubSecretStrings(String(err)) };
}

function writeLog(
	level: "debug" | "info" | "warn" | "error",
	service: string,
	meta: Record<string, unknown>,
	message: string,
	silent: boolean,
	onLog?: (entry: Record<string, unknown>, serialized: string) => void,
): void {
	const safeMeta = redactRelayLogMeta(meta);
	const safeMsg = scrubSecretStrings(message);
	const entry: Record<string, unknown> = {
		ts: new Date().toISOString(),
		level,
		service,
		msg: safeMsg,
		...safeMeta,
	};
	const line = JSON.stringify(entry);
	if (onLog) {
		onLog(entry, line);
	}
	if (silent) {
		return;
	}
	if (level === "error" || level === "warn") {
		process.stderr.write(`${line}\n`);
		return;
	}
	process.stdout.write(`${line}\n`);
}

export function createRelayLogger(
	serviceOrOptions: string | CreateRelayLoggerOptions = "cloud-relay",
	silent = false,
): RelayLogger {
	const opts: CreateRelayLoggerOptions =
		typeof serviceOrOptions === "string"
			? { service: serviceOrOptions, silent }
			: serviceOrOptions;
	const serviceName = opts.service ?? "cloud-relay";
	const isSilent = Boolean(opts.silent);
	const onLog = opts.onLog;

	if (isSilent && !onLog) {
		const noop = (): void => {};
		return { debug: noop, info: noop, warn: noop, error: noop };
	}
	return {
		debug: (meta, message) => writeLog("debug", serviceName, meta, message, isSilent, onLog),
		info: (meta, message) => writeLog("info", serviceName, meta, message, isSilent, onLog),
		warn: (meta, message) => writeLog("warn", serviceName, meta, message, isSilent, onLog),
		error: (meta, message) => writeLog("error", serviceName, meta, message, isSilent, onLog),
	};
}
