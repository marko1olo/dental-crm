/**
 * DENTE Dental CRM — Standalone Loopback Hardware Agent Server (`127.0.0.1:4190`) (H5)
 *
 * Bridges browser-based workstations (Chrome / Edge / Safari) to local clinic hardware:
 * - ESC/POS & TSPL/ZPL raw printing (`printerAndSerialBridge.cjs`)
 * - POS terminal commands (`posTerminalBridge.cjs`)
 * - Local KKT driver (`kktHardwareDriver.cjs`)
 * - Chairside 2nd display (`secondDisplayController.cjs`)
 * - Virtual COM 2D scanner events (`barcodeSerialBridge.cjs`)
 * Secured by strict loopback bind (`127.0.0.1`), origin allowlist, and pairing token.
 */

const crypto = require("node:crypto");
const http = require("node:http");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { isAllowedKktHost } = require("./lanBeaconDesktopBridge.cjs");
const barcodeBridgeDefault = require("./barcodeSerialBridge.cjs");
const kktDriver = require("./kktHardwareDriver.cjs");
const { createOsControlBridge } = require("./osControlBridge.cjs");
const posBridge = require("./posTerminalBridge.cjs");
const printerBridge = require("./printerAndSerialBridge.cjs");
const secondDisplay = require("./secondDisplayController.cjs");
const twainBridgeDefault = require("./twainWiaScannerBridge.cjs");
const { discoverPcComms: discoverPcCommsDefault } = require("./pcCommsDiscovery.cjs");

const logger = createDesktopLogger("DenteHwAgentServer");

const DEFAULT_ALLOWED_ORIGIN_PATTERNS = [
	/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i,
	/^https:\/\/dente\.local(?::\d+)?$/i,
	/^https:\/\/app\.dentecrm\.ru(?::\d+)?$/i,
	/^https:\/\/(?:[a-z0-9-]+\.)+lan\.dentecrm\.ru(?::\d+)?$/i,
];

const ALLOWED_KKT_PROTOCOLS = new Set(["atol", "shtrih"]);
const ALLOWED_NETWORK_PRINTER_PORTS = new Set([515, 631, 9100, 9101, 9102, 9103, 9104, 9105, 9106, 9107, 9108, 9109]);

function normalizeNetworkHost(rawHost) {
	const trimmed = String(rawHost || "").trim();
	const unwrapped = trimmed.startsWith("[") && trimmed.endsWith("]") ? trimmed.slice(1, -1) : trimmed;
	return unwrapped.toLowerCase();
}

function normalizeAllowedPrinterEntries(rawList) {
	if (!Array.isArray(rawList)) return [];
	const out = [];
	for (const entry of rawList) {
		if (typeof entry === "string") {
			const trimmed = entry.trim();
			if (!trimmed) continue;
			const lastColon = trimmed.lastIndexOf(":");
			if (lastColon > 0 && !trimmed.endsWith("]")) {
				const hostPart = normalizeNetworkHost(trimmed.slice(0, lastColon));
				const portPart = Number(trimmed.slice(lastColon + 1));
				if (isAllowedKktHost(hostPart) && Number.isInteger(portPart) && portPart >= 1 && portPart <= 65535) {
					out.push({ host: hostPart, port: portPart });
				}
			} else {
				const hostPart = normalizeNetworkHost(trimmed);
				if (isAllowedKktHost(hostPart)) {
					out.push({ host: hostPart, port: 9100 });
				}
			}
		} else if (entry && typeof entry === "object" && typeof entry.host === "string") {
			const hostPart = normalizeNetworkHost(entry.host);
			const portPart = entry.port !== undefined ? Number(entry.port) : 9100;
			if (isAllowedKktHost(hostPart) && Number.isInteger(portPart) && portPart >= 1 && portPart <= 65535) {
				out.push({ host: hostPart, port: portPart });
			}
		}
	}
	return out;
}

function validateNetworkPrinterTarget(rawHost, rawPort, allowedPrinters = []) {
	const hostStr = String(rawHost || "").trim();
	if (!isAllowedKktHost(hostStr)) {
		return {
			ok: false,
			status: 403,
			errorCode: "PRINT_HOST_FORBIDDEN",
			error: "Адрес принтера должен указывать на локальный компьютер (127.0.0.1) или частную сеть клиники.",
		};
	}
	const port = rawPort !== undefined ? rawPort : 9100;
	if (!Number.isInteger(port) || port < 1 || port > 65535) {
		return {
			ok: false,
			status: 400,
			errorCode: "INVALID_PRINT_PORT",
			error: "Порт принтера должен быть целым числом от 1 до 65535.",
		};
	}
	const normalizedHost = normalizeNetworkHost(hostStr);
	const registered = normalizeAllowedPrinterEntries(allowedPrinters);
	if (registered.length > 0) {
		const isRegistered = registered.some((item) => item.host === normalizedHost && item.port === port);
		if (!isRegistered) {
			return {
				ok: false,
				status: 403,
				errorCode: "PRINT_PRINTER_NOT_REGISTERED",
				error: "Указанный сетевой принтер не зарегистрирован в настройках рабочего места.",
			};
		}
	} else if (!ALLOWED_NETWORK_PRINTER_PORTS.has(port)) {
		return {
			ok: false,
			status: 403,
			errorCode: "PRINT_PORT_FORBIDDEN",
			error: "Сетевая печать разрешена только на стандартные порты принтеров (515, 631, 9100–9109) либо на зарегистрированный принтер.",
		};
	}
	return { ok: true, host: normalizedHost, port };
}

function validateAllowedPrinterName(printerName, allowedPrinters = []) {
	if (!printerName) return { ok: true };
	if (!Array.isArray(allowedPrinters) || allowedPrinters.length === 0) return { ok: true };
	const allowedNames = allowedPrinters
		.map((entry) => {
			if (typeof entry === "string") return entry.trim().toLowerCase();
			if (entry && typeof entry === "object" && typeof entry.name === "string") return entry.name.trim().toLowerCase();
			return "";
		})
		.filter((name) => name && !isAllowedKktHost(name.split(":")[0]));
	if (allowedNames.length === 0) return { ok: true };
	if (!allowedNames.includes(String(printerName).trim().toLowerCase())) {
		return {
			ok: false,
			status: 403,
			errorCode: "PRINT_PRINTER_NOT_REGISTERED",
			error: "Указанный принтер не входит в список разрешённых принтеров рабочего места.",
		};
	}
	return { ok: true };
}

function validateKktRequestBody(body) {
	if (!isPlainObject(body) || hasForbiddenProtoKeyDeep(body)) {
		return { ok: false, status: 400, errorCode: "INVALID_KKT_REQUEST", error: "Ожидался JSON-объект параметров чека." };
	}
	const host = typeof body.host === "string" ? body.host.trim() : "";
	if (!isAllowedKktHost(host)) {
		return {
			ok: false,
			status: 403,
			errorCode: "KKT_HOST_FORBIDDEN",
			error: "Адрес ККТ должен указывать на локальный компьютер (127.0.0.1) или частную сеть клиники.",
		};
	}
	const port = body.port;
	if (!Number.isInteger(port) || port < 1 || port > 65535) {
		return { ok: false, status: 400, errorCode: "INVALID_KKT_PORT", error: "Порт ККТ должен быть целым числом от 1 до 65535." };
	}
	const protocol = body.protocol === undefined ? "atol" : String(body.protocol).trim().toLowerCase();
	if (!ALLOWED_KKT_PROTOCOLS.has(protocol)) {
		return { ok: false, status: 400, errorCode: "INVALID_KKT_PROTOCOL", error: "Неподдерживаемый протокол ККТ." };
	}
	if (body.timeoutMs !== undefined) {
		if (typeof body.timeoutMs !== "number" || !Number.isFinite(body.timeoutMs) || body.timeoutMs < 100 || body.timeoutMs > 60_000) {
			return { ok: false, status: 400, errorCode: "INVALID_KKT_TIMEOUT", error: "Таймаут ККТ должен быть в диапазоне 100–60000 мс." };
		}
	}
	if (body.payloadJson !== undefined && typeof body.payloadJson !== "string" && !isPlainObject(body.payloadJson)) {
		return { ok: false, status: 400, errorCode: "INVALID_KKT_PAYLOAD", error: "Некорректный формат данных чека ККТ." };
	}
	return {
		ok: true,
		params: {
			host: host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host,
			port,
			protocol,
			...(body.timeoutMs !== undefined ? { timeoutMs: body.timeoutMs } : {}),
			...(body.payloadJson !== undefined ? { payloadJson: body.payloadJson } : {}),
		},
	};
}

const ALLOWED_HOST_HEADERS = new Set(["127.0.0.1", "localhost"]);
const MAX_REQUEST_BODY_BYTES = 2 * 1024 * 1024;
const MAX_PRINTER_NAME_LENGTH = 256;
const MAX_DOC_NAME_LENGTH = 128;
const MAX_TWAIN_DEVICE_ID_LENGTH = 256;
const MAX_TWAIN_OPTIONS_JSON_BYTES = 16 * 1024;
const MAX_RAW_LABEL_BASE64_CHARS = 1_400_000;
const MAX_BARCODE_LENGTH = 512;
const MAX_SYMBOLOGY_LENGTH = 64;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
// GS1 DataMatrix uses ASCII GS (0x1D) as FNC1 field separator (https://www.gs1.org/standards/barcodes/datamatrix).
const BARCODE_CONTROL_CHAR_RE = /[\u0000-\u001c\u001e\u001f\u007f]/;
const STRICT_BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const FORBIDDEN_PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function hasForbiddenProtoKeyDeep(value, depth = 0) {
	if (depth > 8) return true;
	if (!value || typeof value !== "object") return false;
	if (Array.isArray(value)) {
		return value.some((item) => hasForbiddenProtoKeyDeep(item, depth + 1));
	}
	for (const key of Object.keys(value)) {
		if (FORBIDDEN_PROTO_KEYS.has(key)) return true;
		if (hasForbiddenProtoKeyDeep(value[key], depth + 1)) return true;
	}
	return false;
}

function pickEscPosParams(body, printerName) {
	const out = {};
	for (const key of ["host", "port", "rawEscPosBase64", "text", "html", "silent", "widthMm", "cutPaper", "timeoutMs"]) {
		if (Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined) {
			out[key] = body[key];
		}
	}
	if (printerName !== undefined) out.printerName = printerName;
	return out;
}

function pickThermalLabelParams(body, printerName) {
	const out = {};
	for (const key of ["html", "text", "silent", "widthMm", "heightMm", "copies"]) {
		if (Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined) {
			out[key] = body[key];
		}
	}
	if (printerName !== undefined) out.printerName = printerName;
	return out;
}

function pickSecondDisplayScene(rawScene) {
	if (!isPlainObject(rawScene)) return null;
	if (hasForbiddenProtoKeyDeep(rawScene)) return null;
	const out = {};
	for (const key of ["mode", "title", "subtitle", "amountKopecks", "qrPayload", "imageUrl", "documentSummary"]) {
		if (Object.prototype.hasOwnProperty.call(rawScene, key) && rawScene[key] !== undefined) {
			out[key] = rawScene[key];
		}
	}
	return out;
}

function validatePrinterName(rawPrinterName) {
	if (rawPrinterName === undefined || rawPrinterName === null || rawPrinterName === "") {
		return { ok: true, value: undefined };
	}
	if (typeof rawPrinterName !== "string") {
		return { ok: false, status: 400, errorCode: "INVALID_PRINTER_NAME", error: "Имя принтера должно быть строкой." };
	}
	const trimmed = rawPrinterName.trim();
	if (!trimmed || trimmed.length > MAX_PRINTER_NAME_LENGTH || CONTROL_CHAR_RE.test(rawPrinterName)) {
		return {
			ok: false,
			status: 400,
			errorCode: "INVALID_PRINTER_NAME",
			error: "Некорректное имя принтера: допустимы 1–256 символов без управляющих кодов.",
		};
	}
	return { ok: true, value: trimmed };
}

function validateDocName(rawDocName) {
	if (rawDocName === undefined || rawDocName === null || rawDocName === "") {
		return { ok: true, value: "DenteLabel" };
	}
	if (typeof rawDocName !== "string") {
		return { ok: false, status: 400, errorCode: "INVALID_DOC_NAME", error: "Имя задания печати должно быть строкой." };
	}
	const trimmed = rawDocName.trim();
	if (!trimmed || trimmed.length > MAX_DOC_NAME_LENGTH || CONTROL_CHAR_RE.test(rawDocName)) {
		return {
			ok: false,
			status: 400,
			errorCode: "INVALID_DOC_NAME",
			error: "Некорректное имя задания печати.",
		};
	}
	return { ok: true, value: trimmed };
}

function validateRawBase64(rawValue) {
	if (rawValue === undefined || rawValue === null || rawValue === "") {
		return { ok: true, buffer: undefined };
	}
	if (typeof rawValue !== "string") {
		return { ok: false, status: 400, errorCode: "INVALID_RAW_BASE64", error: "Данные этикетки должны быть строкой base64." };
	}
	const compact = rawValue.replace(/\s+/g, "");
	if (!compact || compact.length > MAX_RAW_LABEL_BASE64_CHARS || compact.length % 4 !== 0 || !STRICT_BASE64_RE.test(compact)) {
		return { ok: false, status: 400, errorCode: "INVALID_RAW_BASE64", error: "Некорректный формат или размер данных этикетки base64." };
	}
	const buf = Buffer.from(compact, "base64");
	if (buf.length === 0) {
		return { ok: false, status: 400, errorCode: "INVALID_RAW_BASE64", error: "Пустые данные этикетки base64." };
	}
	return { ok: true, buffer: buf };
}

function validateTwainRequestBody(body) {
	if (!isPlainObject(body)) {
		return { ok: false, status: 400, errorCode: "INVALID_TWAIN_REQUEST", error: "Ожидался JSON-объект параметров сканирования." };
	}
	let deviceId;
	if (body.deviceId !== undefined && body.deviceId !== null && body.deviceId !== "") {
		if (typeof body.deviceId !== "string") {
			return { ok: false, status: 400, errorCode: "INVALID_TWAIN_DEVICE_ID", error: "Идентификатор сканера должен быть строкой." };
		}
		const trimmed = body.deviceId.trim();
		if (!trimmed || trimmed.length > MAX_TWAIN_DEVICE_ID_LENGTH || CONTROL_CHAR_RE.test(body.deviceId)) {
			return { ok: false, status: 400, errorCode: "INVALID_TWAIN_DEVICE_ID", error: "Некорректный идентификатор сканера." };
		}
		deviceId = trimmed;
	}
	let options = {};
	if (body.options !== undefined && body.options !== null) {
		if (!isPlainObject(body.options)) {
			return { ok: false, status: 400, errorCode: "INVALID_TWAIN_OPTIONS", error: "Параметры сканирования должны быть JSON-объектом." };
		}
		if (hasForbiddenProtoKeyDeep(body.options)) {
			return { ok: false, status: 400, errorCode: "INVALID_TWAIN_OPTIONS", error: "Обнаружен недопустимый ключ параметров сканирования." };
		}
		const serialized = JSON.stringify(body.options);
		if (Buffer.byteLength(serialized, "utf8") > MAX_TWAIN_OPTIONS_JSON_BYTES) {
			return { ok: false, status: 400, errorCode: "INVALID_TWAIN_OPTIONS", error: "Слишком большой объект параметров сканирования." };
		}
		options = body.options;
	}
	return { ok: true, deviceId, options };
}

function isAllowedHostHeader(hostHeader) {
	if (typeof hostHeader !== "string" || !hostHeader.trim()) return false;
	const trimmed = hostHeader.trim().toLowerCase();
	if (/[\s/@\\]/.test(trimmed)) return false;
	const ipv6Match = trimmed.match(/^\[::1\](?::(\d{1,5}))?$/);
	if (ipv6Match) {
		if (ipv6Match[1] !== undefined) {
			const port = Number(ipv6Match[1]);
			if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
		}
		return true;
	}
	const match = trimmed.match(/^([a-z0-9.-]+)(?::(\d{1,5}))?$/);
	if (!match) return false;
	const hostname = match[1];
	const portStr = match[2];
	if (!ALLOWED_HOST_HEADERS.has(hostname)) return false;
	if (portStr !== undefined) {
		const port = Number(portStr);
		if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
	}
	return true;
}

function parseConfiguredExtraOrigins(rawValue = process.env.DENTE_HW_AGENT_ALLOWED_ORIGINS) {
	if (typeof rawValue !== "string" || !rawValue.trim()) {
		return [];
	}
	const out = [];
	for (const item of rawValue.split(",")) {
		const trimmed = item.trim();
		if (!trimmed || trimmed === "*") continue;
		try {
			const parsed = new URL(trimmed);
			const isLoopback =
				parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
			if (parsed.protocol === "https:" || (parsed.protocol === "http:" && isLoopback)) {
				out.push(parsed.origin);
			}
		} catch (err) {
			logger.warn("Ignoring malformed origin in DENTE_HW_AGENT_ALLOWED_ORIGINS", {
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}
	return out;
}

function isAllowedOrigin(originHeader, extraOrigins = []) {
	if (!originHeader) return true; // Non-browser native/curl client with token
	if (extraOrigins.includes(originHeader)) return true;
	return DEFAULT_ALLOWED_ORIGIN_PATTERNS.some((re) => re.test(originHeader));
}

function isPrivateNetworkPreflight(req) {
	return (
		String(req.headers["access-control-request-private-network"] || "")
			.trim()
			.toLowerCase() === "true"
	);
}

function timingSafeTokenEqual(provided, expected) {
	if (typeof provided !== "string" || typeof expected !== "string" || !provided || !expected) {
		return false;
	}
	const providedHash = crypto.createHash("sha256").update(provided, "utf8").digest();
	const expectedHash = crypto.createHash("sha256").update(expected, "utf8").digest();
	return crypto.timingSafeEqual(providedHash, expectedHash);
}

function readJsonBody(req, maxBytes = MAX_REQUEST_BODY_BYTES) {
	return new Promise((resolve, reject) => {
		const declaredLenRaw = req.headers["content-length"];
		if (declaredLenRaw !== undefined) {
			const declaredLen = Number(declaredLenRaw);
			if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
				const err = new Error("Payload too large");
				err.statusCode = 413;
				req.resume();
				reject(err);
				return;
			}
		}
		const chunks = [];
		let total = 0;
		let settled = false;
		const finish = (err, value) => {
			if (settled) return;
			settled = true;
			if (err) {
				reject(err);
				return;
			}
			resolve(value);
		};
		req.on("data", (chunk) => {
			if (settled) return;
			const bufChunk = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
			total += bufChunk.length;
			if (total > maxBytes) {
				const err = new Error("Payload too large");
				err.statusCode = 413;
				req.destroy();
				finish(err);
				return;
			}
			chunks.push(bufChunk);
		});
		req.on("aborted", () => {
			finish(new Error("Request aborted"));
		});
		req.on("error", (err) => finish(err));
		req.on("end", () => {
			if (settled) return;
			if (chunks.length === 0) {
				finish(null, {});
				return;
			}
			try {
				finish(null, JSON.parse(Buffer.concat(chunks).toString("utf8")));
			} catch (err) {
				finish(err);
			}
		});
	});
}

function sendJson(res, statusCode, payload, originHeader, options = {}) {
	const headers = {
		"Content-Type": "application/json; charset=utf-8",
		"Cache-Control": "no-store",
	};
	if (originHeader) {
		headers["Access-Control-Allow-Origin"] = originHeader;
		if (options.allowPna === true) {
			headers["Access-Control-Allow-Private-Network"] = "true";
		}
		headers["Vary"] = "Origin, Access-Control-Request-Private-Network";
	}
	res.writeHead(statusCode, headers);
	res.end(JSON.stringify(payload));
}

function sendAgentJson(res, statusCode, payload, originHeader) {
	return sendJson(res, statusCode, payload, originHeader, { allowPna: true });
}

function isPlainObject(value) {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function mapPosCommandHttpStatus(result) {
	const code = result && typeof result.hostCode === "string" ? result.hostCode : "";
	if (code === "INVALID_COMMAND") return 400;
	if (code === "POS_DRIVER_NOT_SUPPORTED" || code === "UNSUPPORTED_OPERATION") return 501;
	if (code === "EXEC_NOT_FOUND") return 503;
	if (
		code === "NO_RESULT_FILE" ||
		code === "EMPTY_RESULT" ||
		code === "EXEC_FAILED" ||
		code === "POS_TIMEOUT" ||
		code === "STALE_FILE_LOCKED"
	) {
		return 502;
	}
	return 200;
}

function startDenteHwAgentServer({
	port = 4190,
	pairingToken = crypto.randomBytes(32).toString("hex"),
	osControlToken = null,
	extraAllowedOrigins = [],
	osControlBridge = null,
	posBridge: posBridgeOverride = null,
	printerBridge: printerBridgeOverride = null,
	twainBridge = twainBridgeDefault,
	barcodeBridge = barcodeBridgeDefault,
	commsDiscoveryFn = discoverPcCommsDefault,
	getProtectedPids = null,
	capturesDir = undefined,
	dropzoneRoot = undefined,
	allowedOutputDirs = undefined,
	allowedLabelPrinters = null,
	getAllowedLabelPrinters = null,
	getMainWindow = () => null,
} = {}) {
	if (typeof pairingToken !== "string" || pairingToken.trim().length < 8) {
		throw new Error("startDenteHwAgentServer requires a non-empty CSPRNG pairingToken (>= 8 chars)");
	}
	const normalizedPairingToken = pairingToken.trim();
	const hasOsTokenParam = osControlToken !== null && osControlToken !== undefined && String(osControlToken).trim() !== "";
	if (hasOsTokenParam) {
		const rawOsToken = typeof osControlToken === "string" ? osControlToken.trim() : "";
		if (rawOsToken.length < 8) {
			throw new Error("osControlToken must be a CSPRNG string (>= 8 chars) when enabled");
		}
		if (timingSafeTokenEqual(rawOsToken, normalizedPairingToken)) {
			throw new Error("osControlToken must be distinct from pairingToken");
		}
	}
	const normalizedOsControlToken = hasOsTokenParam ? String(osControlToken).trim() : null;
	if (normalizedOsControlToken && !osControlBridge && typeof getProtectedPids !== "function") {
		throw new Error(
			"startDenteHwAgentServer requires explicit osControlBridge or getProtectedPids when osControlToken is enabled",
		);
	}
	const activePosBridge = posBridgeOverride || posBridge;
	const activePrinterBridge = printerBridgeOverride || printerBridge;
	const resolveAllowedLabelPrinters = () => {
		const fromFn = typeof getAllowedLabelPrinters === "function" ? getAllowedLabelPrinters() : [];
		const fromOpt = Array.isArray(allowedLabelPrinters) ? allowedLabelPrinters : [];
		return [...fromOpt, ...(Array.isArray(fromFn) ? fromFn : [])];
	};
	const mergedExtraOrigins = Array.from(
		new Set([...extraAllowedOrigins, ...parseConfiguredExtraOrigins()]),
	);
	const ownsOsBridge = Boolean(normalizedOsControlToken && !osControlBridge);
	const osBridge = normalizedOsControlToken
		? osControlBridge ||
			createOsControlBridge({
				getProtectedPids,
				...(capturesDir ? { capturesDir } : {}),
				...(dropzoneRoot ? { dropzoneRoot } : {}),
				...(Array.isArray(allowedOutputDirs) ? { allowedOutputDirs } : {}),
			})
		: null;
	const server = http.createServer(async (req, res) => {
		if (!isAllowedHostHeader(req.headers.host)) {
			sendJson(res, 403, { error: "HostForbidden" }, "");
			return;
		}
		const origin = typeof req.headers.origin === "string" ? req.headers.origin : "";
		if (!isAllowedOrigin(origin, mergedExtraOrigins)) {
			sendJson(res, 403, { error: "OriginForbidden" }, "");
			return;
		}

		if (req.method === "OPTIONS") {
			if (!origin) {
				sendJson(res, 403, { error: "OriginRequiredForPreflight" }, "");
				return;
			}
			const preflightHeaders = {
				"Access-Control-Allow-Origin": origin,
				"Access-Control-Allow-Methods": "GET, POST, OPTIONS",
				"Access-Control-Allow-Headers": "Content-Type, X-Dente-Agent-Token, X-Dente-Os-Token",
				"Access-Control-Max-Age": "600",
				Vary: "Origin, Access-Control-Request-Private-Network",
				...(isPrivateNetworkPreflight(req)
					? { "Access-Control-Allow-Private-Network": "true" }
					: {}),
			};
			res.writeHead(204, preflightHeaders);
			res.end();
			return;
		}

		let reqPath = "/";
		try {
			reqPath = new URL(req.url || "/", "http://127.0.0.1").pathname.replace(/\/+/g, "/");
		} catch {
			sendJson(res, 400, { error: "InvalidRequestUrl" }, origin);
			return;
		}
		if (reqPath.includes("..") || reqPath.includes("\\")) {
			sendJson(res, 400, { error: "InvalidRequestPath" }, origin);
			return;
		}
		const isHealthRoute = req.method === "GET" && reqPath === "/health";
		if (isHealthRoute) {
			const isWin32 = process.platform === "win32";
			const isPosix = process.platform === "darwin" || process.platform === "linux";
			const hasSane =
				!isWin32 &&
				isPosix &&
				typeof twainBridge.hasBinaryOnPath === "function" &&
				twainBridge.hasBinaryOnPath("scanimage");
			const osEnabled = Boolean(normalizedOsControlToken && osBridge);
			sendAgentJson(
				res,
				200,
				{
					ok: true,
					service: "dente-hw-agent",
					version: "2.0.0",
					platform: process.platform,
					osControlEnabled: osEnabled,
					capabilities: {
						processes: osEnabled,
						clipboard: osEnabled,
						screenCapture: osEnabled,
						printers: true,
						fileSystem: osEnabled,
						windowControl: osEnabled && isWin32,
						uiAutomation: osEnabled && isWin32,
						guiInput: osEnabled && isWin32,
						serialPorts: isWin32 || isPosix,
						scanners: isWin32 || hasSane,
					},
					secondDisplayMode: secondDisplay.getSecondDisplayScene().mode,
				},
				origin,
			);
			return;
		}

		const isOsRoute = reqPath === "/api/os" || reqPath.startsWith("/api/os/");
		if (isOsRoute) {
			if (!normalizedOsControlToken || !osBridge) {
				sendJson(
					res,
					403,
					{
						error: "OsControlDisabled",
						message: "Управление операционной системой отключено на этом рабочем месте.",
					},
					origin,
				);
				return;
			}
			const rawOsHeader = req.headers["x-dente-os-token"];
			const providedOsToken = typeof rawOsHeader === "string" ? rawOsHeader.trim() : "";
			if (!timingSafeTokenEqual(providedOsToken, normalizedOsControlToken)) {
				sendJson(res, 401, { error: "UnauthorizedOsControlToken" }, origin);
				return;
			}
		} else {
			const rawTokenHeader = req.headers["x-dente-agent-token"];
			const providedToken = typeof rawTokenHeader === "string" ? rawTokenHeader.trim() : "";
			if (!timingSafeTokenEqual(providedToken, normalizedPairingToken)) {
				sendJson(res, 401, { error: "UnauthorizedAgentToken" }, origin);
				return;
			}
		}

		try {
			if (req.method === "GET" && reqPath === "/comms-discovery") {
				const result = await commsDiscoveryFn();
				sendAgentJson(res, 200, result, origin);
				return;
			}

			if (req.method === "GET" && reqPath === "/api/hw/devices") {
				const isWin32 = process.platform === "win32";
				const [printers, serialPorts, twain] = await Promise.all([
					activePrinterBridge.getSystemPrinters(getMainWindow),
					isWin32
						? activePrinterBridge.getWindowsSerialPorts({ skipQuery: false })
						: typeof activePrinterBridge.getPosixSerialPorts === "function"
							? activePrinterBridge.getPosixSerialPorts()
							: Promise.resolve([]),
					twainBridge.getTwainDevices({ skipWia: !isWin32, skipSane: isWin32 }),
				]);
				sendAgentJson(res, 200, { printers, serialPorts, twain }, origin);
				return;
			}

			if (req.method === "GET" && reqPath === "/api/hw/twain/devices") {
				const isWin32 = process.platform === "win32";
				const devices = await twainBridge.getTwainDevices({
					skipWia: !isWin32,
					skipSane: isWin32,
				});
				sendAgentJson(res, 200, { ok: true, devices }, origin);
				return;
			}

			if (req.method === "POST" && reqPath === "/api/hw/twain/acquire") {
				const body = await readJsonBody(req);
				const validation = validateTwainRequestBody(body);
				if (!validation.ok) {
					sendAgentJson(res, validation.status, { success: false, errorCode: validation.errorCode, error: validation.error }, origin);
					return;
				}
				const result = await twainBridge.acquireTwainImage(validation.deviceId, validation.options);
				sendAgentJson(res, result.success ? 200 : 502, result, origin);
				return;
			}

			if (req.method === "GET" && reqPath === "/api/hw/scanner/last") {
				const last = barcodeBridge.getLastScannedBarcode();
				if (!last) {
					sendAgentJson(res, 200, { ok: false, code: "NO_BARCODE_SCANNED", record: null }, origin);
					return;
				}
				sendAgentJson(res, 200, { ok: true, record: last }, origin);
				return;
			}

			if (req.method === "POST" && reqPath === "/api/hw/scanner/last") {
				const body = await readJsonBody(req);
				if (!isPlainObject(body)) {
					sendAgentJson(res, 400, { ok: false, error: "InvalidRequestBody" }, origin);
					return;
				}
				const rawBarcode = typeof body.barcode === "string" ? body.barcode : "";
				if (!rawBarcode.trim() || rawBarcode.length > MAX_BARCODE_LENGTH || BARCODE_CONTROL_CHAR_RE.test(rawBarcode)) {
					sendAgentJson(res, 400, { ok: false, error: "InvalidBarcode" }, origin);
					return;
				}
				const rawSymbology = body.symbology === undefined ? "GS1 DataMatrix" : body.symbology;
				if (typeof rawSymbology !== "string" || !rawSymbology.trim() || rawSymbology.length > MAX_SYMBOLOGY_LENGTH || CONTROL_CHAR_RE.test(rawSymbology)) {
					sendAgentJson(res, 400, { ok: false, error: "InvalidSymbology" }, origin);
					return;
				}
				const record = barcodeBridge.recordLastScannedBarcode(
					rawBarcode,
					rawSymbology.trim(),
				);
				sendAgentJson(res, 200, { ok: true, record }, origin);
				return;
			}

			if (reqPath === "/api/os/windows" && (req.method === "GET" || req.method === "POST")) {
				const body = req.method === "POST" ? await readJsonBody(req) : {};
				const action = req.method === "GET" ? "list" : String(body?.action || "list");
				const result = await osBridge.performWindowAction(action, body);
				const status = result.ok ? 200 : result.code === "PROTECTED_PID" ? 403 : 400;
				sendAgentJson(res, status, result, origin);
				return;
			}

			if (reqPath === "/api/os/clipboard" && (req.method === "GET" || req.method === "POST")) {
				const body = req.method === "POST" ? await readJsonBody(req) : {};
				const action = req.method === "GET" ? "read_text" : String(body?.action || "read_text");
				const result = await osBridge.performClipboardAction(action, body);
				sendAgentJson(res, result.ok ? 200 : 400, result, origin);
				return;
			}

			if (req.method === "POST" && reqPath === "/api/os/input") {
				const body = await readJsonBody(req);
				const result = await osBridge.performInputAction(String(body?.action || ""), body);
				sendAgentJson(res, result.ok ? 200 : 400, result, origin);
				return;
			}

			if (reqPath === "/api/os/ui-tree" && (req.method === "GET" || req.method === "POST")) {
				const body = req.method === "POST" ? await readJsonBody(req) : {};
				const action = req.method === "GET" ? "tree" : String(body?.action || "tree");
				const result = await osBridge.performUiAutomationAction(action, body);
				sendAgentJson(res, result.ok ? 200 : 400, result, origin);
				return;
			}

			if (req.method === "POST" && (reqPath === "/api/os/screen" || reqPath === "/api/os/screen/capture")) {
				const body = await readJsonBody(req);
				const result = await osBridge.captureScreen(body);
				const status = result.ok ? 200 : result.code === "OUTPUT_DIR_FORBIDDEN" ? 403 : 500;
				sendAgentJson(res, status, result, origin);
				return;
			}

			if (reqPath === "/api/os/processes" && (req.method === "GET" || req.method === "POST")) {
				const body = req.method === "POST" ? await readJsonBody(req) : {};
				const action = req.method === "GET" ? "list" : String(body?.action || "list");
				const result = await osBridge.performProcessAction(action, body);
				const status = result.ok ? 200 : result.code === "PROTECTED_PID" ? 403 : 400;
				sendAgentJson(res, status, result, origin);
				return;
			}

			if (req.method === "GET" && reqPath === "/api/os/system") {
				const result = await osBridge.getSystemStatus();
				sendAgentJson(res, result.ok ? 200 : 500, result, origin);
				return;
			}

			if (req.method === "POST" && reqPath === "/api/hw/print-escpos") {
				const body = await readJsonBody(req);
				if (!isPlainObject(body) || hasForbiddenProtoKeyDeep(body)) {
					sendAgentJson(res, 400, { success: false, errorCode: "INVALID_PRINT_REQUEST", error: "Ожидался JSON-объект параметров печати." }, origin);
					return;
				}
				const registeredPrinters = resolveAllowedLabelPrinters();
				if (body.host !== undefined && body.host !== null && String(body.host).trim() !== "") {
					const targetCheck = validateNetworkPrinterTarget(body.host, body.port, registeredPrinters);
					if (!targetCheck.ok) {
						sendAgentJson(res, targetCheck.status, { success: false, errorCode: targetCheck.errorCode, error: targetCheck.error }, origin);
						return;
					}
				}
				const printerCheck = validatePrinterName(body.printerName);
				if (!printerCheck.ok) {
					sendAgentJson(res, printerCheck.status, { success: false, errorCode: printerCheck.errorCode, error: printerCheck.error }, origin);
					return;
				}
				const allowNameCheck = validateAllowedPrinterName(printerCheck.value, registeredPrinters);
				if (!allowNameCheck.ok) {
					sendAgentJson(res, allowNameCheck.status, { success: false, errorCode: allowNameCheck.errorCode, error: allowNameCheck.error }, origin);
					return;
				}
				const escPosParams = pickEscPosParams(body, printerCheck.value);
				const result = await activePrinterBridge.printEscPosReceipt(escPosParams);
				sendAgentJson(res, result.success ? 200 : 502, result, origin);
				return;
			}

			if (req.method === "POST" && reqPath === "/api/hw/print-label") {
				const body = await readJsonBody(req);
				if (!isPlainObject(body) || hasForbiddenProtoKeyDeep(body)) {
					sendAgentJson(res, 400, { success: false, errorCode: "INVALID_PRINT_REQUEST", error: "Ожидался JSON-объект параметров печати этикетки." }, origin);
					return;
				}
				const registeredPrinters = resolveAllowedLabelPrinters();
				const hasNetworkHost = body.host !== undefined && body.host !== null && String(body.host).trim() !== "";
				let networkPrinterTarget = null;
				if (hasNetworkHost) {
					const targetCheck = validateNetworkPrinterTarget(body.host, body.port, registeredPrinters);
					if (!targetCheck.ok) {
						sendAgentJson(res, targetCheck.status, { success: false, errorCode: targetCheck.errorCode, error: targetCheck.error }, origin);
						return;
					}
					networkPrinterTarget = targetCheck;
					if (body.timeoutMs !== undefined && (typeof body.timeoutMs !== "number" || !Number.isFinite(body.timeoutMs) || body.timeoutMs < 100 || body.timeoutMs > 30_000)) {
						sendAgentJson(res, 400, { success: false, errorCode: "INVALID_PRINT_TIMEOUT", error: "Таймаут печати должен быть в диапазоне 100–30000 мс." }, origin);
						return;
					}
				}
				const printerCheck = validatePrinterName(body.printerName);
				if (!printerCheck.ok) {
					sendAgentJson(res, printerCheck.status, { success: false, errorCode: printerCheck.errorCode, error: printerCheck.error }, origin);
					return;
				}
				const allowNameCheck = validateAllowedPrinterName(printerCheck.value, registeredPrinters);
				if (!allowNameCheck.ok) {
					sendAgentJson(res, allowNameCheck.status, { success: false, errorCode: allowNameCheck.errorCode, error: allowNameCheck.error }, origin);
					return;
				}
				const docNameCheck = validateDocName(body.docName);
				if (!docNameCheck.ok) {
					sendAgentJson(res, docNameCheck.status, { success: false, errorCode: docNameCheck.errorCode, error: docNameCheck.error }, origin);
					return;
				}
				const rawCheck = validateRawBase64(body.rawBase64);
				if (!rawCheck.ok) {
					sendAgentJson(res, rawCheck.status, { success: false, errorCode: rawCheck.errorCode, error: rawCheck.error }, origin);
					return;
				}
				if (hasNetworkHost) {
					if (!rawCheck.buffer) {
						sendAgentJson(
							res,
							400,
							{
								success: false,
								errorCode: "NETWORK_LABEL_HOST_NOT_SUPPORTED",
								error: "Сетевая печать этикеток по host/port поддерживается только с rawBase64. Для HTML/текста укажите имя системного принтера (printerName).",
							},
							origin,
						);
						return;
					}
					const result = await activePrinterBridge.printEscPosReceipt({
						host: networkPrinterTarget.host,
						port: networkPrinterTarget.port,
						rawEscPosBase64: rawCheck.buffer.toString("base64"),
						...(body.timeoutMs !== undefined ? { timeoutMs: body.timeoutMs } : {}),
					});
					sendAgentJson(res, result.success ? 200 : 502, result, origin);
					return;
				}
				if (rawCheck.buffer) {
					if (!printerCheck.value) {
						sendAgentJson(res, 400, { success: false, errorCode: "PRINTER_NAME_REQUIRED_FOR_RAW", error: "Для прямой печати этикетки укажите имя принтера." }, origin);
						return;
					}
					const result = await activePrinterBridge.printRawSpoolerBytes({
						printerName: printerCheck.value,
						rawBuffer: rawCheck.buffer,
						docName: docNameCheck.value,
					});
					sendAgentJson(res, result.success ? 200 : 502, result, origin);
					return;
				}
				const labelParams = pickThermalLabelParams(body, printerCheck.value);
				const result = await activePrinterBridge.printThermalLabel(labelParams);
				sendAgentJson(res, result.success ? 200 : 502, result, origin);
				return;
			}

			if (req.method === "POST" && reqPath === "/api/hw/pos/ping") {
				const body = await readJsonBody(req);
				if (!isPlainObject(body) || hasForbiddenProtoKeyDeep(body)) {
					sendAgentJson(res, 400, { ok: false, error: "InvalidRequestBody" }, origin);
					return;
				}
				const config = isPlainObject(body.config) ? body.config : {};
				const result = await activePosBridge.probePosTerminalAvailability(config);
				const statusCode = result.ok
					? 200
					: result.hostCode === "EXEC_NOT_FOUND"
						? 503
						: result.hostCode === "POS_DRIVER_NOT_SUPPORTED"
							? 501
							: 502;
				sendAgentJson(res, statusCode, result, origin);
				return;
			}

			if (req.method === "POST" && reqPath === "/api/hw/pos/cancel") {
				const body = await readJsonBody(req);
				if (!isPlainObject(body) || hasForbiddenProtoKeyDeep(body)) {
					sendAgentJson(res, 400, { ok: false, error: "InvalidRequestBody" }, origin);
					return;
				}
				sendAgentJson(
					res,
					501,
					{
						ok: false,
						cancelled: false,
						hostCode: "POS_CANCEL_NOT_SUPPORTED",
						humanMessage:
							"Программная отмена активной операции на этом терминале не поддерживается. Нажмите кнопку отмены на самом терминале или оформите отмену по чеку после завершения.",
					},
					origin,
				);
				return;
			}

			if (req.method === "POST" && reqPath === "/api/hw/pos") {
				const body = await readJsonBody(req);
				if (!isPlainObject(body) || hasForbiddenProtoKeyDeep(body)) {
					sendAgentJson(
						res,
						400,
						{
							approved: false,
							hostCode: "INVALID_COMMAND",
							humanMessage: "Ожидался объект команды терминала.",
						},
						origin,
					);
					return;
				}
				const command = isPlainObject(body.command) ? body.command : body;
				const config = isPlainObject(body.config) ? body.config : {};
				const result = await activePosBridge.executePosTerminalCommand(command, config);
				sendAgentJson(res, mapPosCommandHttpStatus(result), result, origin);
				return;
			}

			if (req.method === "POST" && reqPath === "/api/hw/kkt") {
				const body = await readJsonBody(req);
				const validation = validateKktRequestBody(body);
				if (!validation.ok) {
					sendAgentJson(
						res,
						validation.status,
						{ success: false, errorCode: validation.errorCode, error: validation.error },
						origin,
					);
					return;
				}
				const result = await kktDriver.printFiscalReceiptTcpSocket(validation.params);
				sendAgentJson(res, result.success ? 200 : 502, result, origin);
				return;
			}

			if (req.method === "POST" && reqPath === "/api/hw/second-display") {
				const body = await readJsonBody(req);
				if (!isPlainObject(body) || hasForbiddenProtoKeyDeep(body)) {
					sendAgentJson(res, 400, { success: false, errorCode: "INVALID_SECOND_DISPLAY_REQUEST", error: "Ожидался JSON-объект параметров второго экрана." }, origin);
					return;
				}
				let scene;
				if (body.reset === true) {
					const clinicBrandTitle = typeof body.clinicBrandTitle === "string" ? body.clinicBrandTitle : undefined;
					scene = secondDisplay.resetSecondDisplayToIdle(clinicBrandTitle);
				} else {
					const safeScene = pickSecondDisplayScene(body.scene !== undefined ? body.scene : body);
					if (!safeScene) {
						sendAgentJson(res, 400, { success: false, errorCode: "INVALID_SECOND_DISPLAY_SCENE", error: "Некорректные параметры сцены второго экрана." }, origin);
						return;
					}
					const patientId = typeof body.patientId === "string" ? body.patientId : undefined;
					const clinicBrandTitle = typeof body.clinicBrandTitle === "string" ? body.clinicBrandTitle : undefined;
					scene = secondDisplay.updateSecondDisplayScene(safeScene, {
						...(patientId !== undefined ? { patientId } : {}),
						...(clinicBrandTitle !== undefined ? { clinicBrandTitle } : {}),
					});
				}
				sendAgentJson(res, 200, { success: true, scene }, origin);
				return;
			}

			sendAgentJson(res, 404, { error: "NotFound" }, origin);
		} catch (err) {
			logger.warn("HW agent request error", {
				reqPath,
				error: err instanceof Error ? err.message : String(err),
			});
			if (res.writableEnded || res.destroyed) return;
			if (err && err.statusCode === 413) {
				sendAgentJson(res, 413, { error: "PayloadTooLarge", message: "Размер запроса превышает допустимый лимит." }, origin);
				return;
			}
			if (err instanceof SyntaxError || (err && err.statusCode === 400)) {
				sendAgentJson(res, 400, { error: "InvalidRequest", message: "Некорректный формат запроса JSON." }, origin);
				return;
			}
			sendAgentJson(res, 500, { error: "HwAgentError", message: "Внутренняя ошибка локального аппаратного агента." }, origin);
		}
	});

	server.headersTimeout = 10_000;
	server.requestTimeout = 95_000;

	return new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(port, "127.0.0.1", () => {
			const addr = server.address();
			const actualPort = typeof addr === "object" && addr ? addr.port : port;
			resolve({
				server,
				port: actualPort,
				pairingToken: normalizedPairingToken,
				osControlToken: normalizedOsControlToken,
				osControlEnabled: Boolean(normalizedOsControlToken && osBridge),
				baseUrl: `http://127.0.0.1:${actualPort}`,
				close: async () => {
					if (typeof server.closeIdleConnections === "function") {
						server.closeIdleConnections();
					}
					const closeDone = new Promise((closeResolve) => {
						server.close(() => closeResolve());
					});
					if (typeof server.closeAllConnections === "function") {
						server.closeAllConnections();
					}
					await closeDone;
					if (ownsOsBridge && osBridge) {
						await osBridge.dispose();
					}
				},
			});
		});
	});
}

module.exports = {
	ALLOWED_NETWORK_PRINTER_PORTS,
	isAllowedHostHeader,
	isAllowedOrigin,
	isAllowedKktHost,
	validateKktRequestBody,
	validateAllowedPrinterName,
	validateNetworkPrinterTarget,
	validatePrinterName,
	validateTwainRequestBody,
	startDenteHwAgentServer,
};
