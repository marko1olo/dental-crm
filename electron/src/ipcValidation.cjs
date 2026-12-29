/**
 * DENTE Dental CRM — Electron IPC validation layer (E4b / S9-1).
 *
 * Every `ipcMain.handle` registration must go through `validatedHandle`:
 * zod parses the renderer-supplied payload, the handler receives `parsed.data`
 * only, and invalid input is rejected with a typed error. Log entries carry the
 * channel and issue paths — never payload values (renderer input may contain
 * PHI, keys, or secrets).
 */
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { scrubSupportText } = require("./supportBundleBuilder.cjs");

const logger = createDesktopLogger("IpcValidation");

/** Error code carried by every validation rejection. */
const IPC_VALIDATION_ERROR_CODE = "DENTE_IPC_VALIDATION_FAILED";

/** Error code carried by sanitized unexpected handler failures. */
const IPC_HANDLER_ERROR_CODE = "DENTE_IPC_HANDLER_FAILED";

/** Error code carried by rejected untrusted IPC senders/origins. */
const IPC_UNTRUSTED_SENDER_CODE = "DENTE_IPC_UNTRUSTED_SENDER";

const OS_ERRNO_CODES = new Set([
	"ENOENT",
	"EACCES",
	"EPERM",
	"EISDIR",
	"ENOTDIR",
	"EEXIST",
	"EBUSY",
	"ENOSPC",
	"ECONNREFUSED",
	"ECONNRESET",
	"EADDRINUSE",
	"ETIMEDOUT",
	"EINVAL",
]);

const DOMAIN_ERROR_CODE_RE = /^[A-Z0-9_]{3,64}$/;

function sanitizeUnexpectedIpcError(channel, rawErr) {
	const rawCode =
		rawErr && typeof rawErr === "object" && typeof rawErr.code === "string"
			? rawErr.code
			: null;
	const validCode = rawCode && DOMAIN_ERROR_CODE_RE.test(rawCode) ? rawCode : null;
	const isOsErrno = Boolean(validCode && OS_ERRNO_CODES.has(validCode));
	const effectiveCode = validCode ?? IPC_HANDLER_ERROR_CODE;
	const rawMessage = rawErr instanceof Error ? rawErr.message : String(rawErr ?? "");
	const safeMessage =
		validCode && !isOsErrno && rawMessage.trim().length > 0
			? scrubSupportText(rawMessage).slice(0, 300)
			: `IPC handler failed for ${channel}`;

	const safeErr = new Error(safeMessage);
	safeErr.code = effectiveCode;
	safeErr.channel = channel;
	safeErr.stack = `${safeErr.name}: ${safeErr.message}`;
	return { safeErr, effectiveCode };
}

function collectHttpOrigins(candidates) {
	const origins = new Set();
	if (!candidates) return origins;
	for (const candidate of candidates) {
		if (!candidate || typeof candidate !== "string") continue;
		const trimmed = candidate.trim();
		if (!trimmed || trimmed === "*") continue;
		try {
			const parsed = new URL(trimmed);
			if (parsed.protocol === "http:" || parsed.protocol === "https:") {
				if (!parsed.username && !parsed.password) {
					origins.add(parsed.origin);
				}
			}
		} catch (err) {
			logger.debug("Ignored malformed allowed origin candidate", {
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}
	return origins;
}

function createUntrustedSenderError(channel, reason) {
	logger.warn("IPC rejected untrusted sender", { channel, reason });
	const err = new Error(`IPC sender verification failed for ${channel}`);
	err.code = IPC_UNTRUSTED_SENDER_CODE;
	err.channel = channel;
	err.reason = reason;
	err.stack = `${err.name}: ${err.message}`;
	return err;
}

/**
 * Verifies that an IPC call originates from the active main window's top-level
 * frame on an explicitly allowed http(s) app origin. Fails closed on any mismatch.
 */
function assertTrustedIpcSender(event, { getMainWindow, getAllowedOrigins, channel } = {}) {
	if (!event || typeof event !== "object") {
		throw createUntrustedSenderError(channel, "missing_event");
	}
	const mainWindow = typeof getMainWindow === "function" ? getMainWindow() : null;
	if (!mainWindow || mainWindow.isDestroyed?.() || !mainWindow.webContents) {
		throw createUntrustedSenderError(channel, "no_active_window");
	}
	if (event.sender !== mainWindow.webContents) {
		throw createUntrustedSenderError(channel, "sender_mismatch");
	}
	const senderFrame = event.senderFrame;
	if (!senderFrame || typeof senderFrame !== "object") {
		throw createUntrustedSenderError(channel, "missing_sender_frame");
	}
	if (!mainWindow.webContents.mainFrame || senderFrame !== mainWindow.webContents.mainFrame) {
		throw createUntrustedSenderError(channel, "subframe_rejected");
	}
	const frameUrl = typeof senderFrame.url === "string" ? senderFrame.url.trim() : "";
	if (!frameUrl) {
		throw createUntrustedSenderError(channel, "missing_frame_url");
	}
	let parsedUrl;
	try {
		parsedUrl = new URL(frameUrl);
	} catch {
		throw createUntrustedSenderError(channel, "invalid_frame_url");
	}
	if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
		throw createUntrustedSenderError(channel, "disallowed_protocol");
	}
	if (parsedUrl.username || parsedUrl.password) {
		throw createUntrustedSenderError(channel, "credentials_in_url");
	}
	const allowedOrigins = collectHttpOrigins(
		typeof getAllowedOrigins === "function" ? getAllowedOrigins() : null,
	);
	if (allowedOrigins.size === 0 || !allowedOrigins.has(parsedUrl.origin)) {
		throw createUntrustedSenderError(channel, "origin_not_allowed");
	}
}

/**
 * Property set on every wrapper registered through validatedHandle. Tests use
 * it to prove that a channel's handler can only come from this module.
 */
const VALIDATED_HANDLE_FLAG = "isValidatedIpcHandler";

/**
 * Builds the registration wrapper bound to one `ipcMain`-like object.
 * Returns `validatedHandle(channel, schema, handler, options)` which registers the
 * wrapped handler via `ipcMain.handle(channel, ...)` — the only registration
 * path a handler may use.
 */
function createValidatedHandle({ ipcMain, senderGuard } = {}) {
	if (!ipcMain || typeof ipcMain.handle !== "function") {
		throw new Error("createValidatedHandle: ipcMain.handle is unavailable");
	}

	/**
	 * @param {string} channel
	 * @param {{ safeParse: Function }} schema zod schema for the inbound payload
	 * @param {(data: unknown) => unknown} handler receives the parsed payload (may be undefined)
	 * @param {{ requireTrustedSender?: boolean }} [options]
	 */
	function validatedHandle(channel, schema, handler, options = {}) {
		if (typeof channel !== "string" || !channel) {
			throw new Error("validatedHandle: a non-empty channel name is required");
		}
		if (!schema || typeof schema.safeParse !== "function") {
			// Fail fast at registration time: an unvalidated channel must never ship.
			throw new Error(`validatedHandle(${channel}): a zod schema is required for every IPC channel`);
		}
		const requireTrustedSender = options?.requireTrustedSender !== false;
		const wrapped = async (event, payload) => {
			if (requireTrustedSender) {
				if (typeof senderGuard !== "function") {
					throw createUntrustedSenderError(channel, "sender_guard_unavailable");
				}
				senderGuard(event, channel);
			}
			const parsed = schema.safeParse(payload);
			if (!parsed.success) {
				const issueSummary = parsed.error.issues
					.map((issue) => `${issue.path.join(".") || "<root>"}:${issue.code}`)
					.slice(0, 5)
					.join(", ");
				logger.warn("IPC input validation failed", { channel, issues: issueSummary });
				const err = new Error(`IPC input validation failed for ${channel}`);
				err.code = IPC_VALIDATION_ERROR_CODE;
				err.channel = channel;
				throw err;
			}
			try {
				return await handler(parsed.data);
			} catch (rawErr) {
				const { safeErr, effectiveCode } = sanitizeUnexpectedIpcError(channel, rawErr);
				logger.warn("IPC handler failed", {
					channel,
					code: effectiveCode,
					error: rawErr instanceof Error ? rawErr : new Error(String(rawErr)),
				});
				throw safeErr;
			}
		};
		wrapped[VALIDATED_HANDLE_FLAG] = true;
		ipcMain.handle(channel, wrapped);
		return wrapped;
	}

	return { validatedHandle };
}

module.exports = {
	assertTrustedIpcSender,
	collectHttpOrigins,
	createValidatedHandle,
	IPC_VALIDATION_ERROR_CODE,
	IPC_HANDLER_ERROR_CODE,
	IPC_UNTRUSTED_SENDER_CODE,
	VALIDATED_HANDLE_FLAG,
};
