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
const net = require("node:net");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const barcodeBridgeDefault = require("./barcodeSerialBridge.cjs");
const kktDriver = require("./kktHardwareDriver.cjs");
const { createOsControlBridge, defaultOsControlBridge } = require("./osControlBridge.cjs");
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

function isPrivateOrLoopbackIpv4(ip) {
	const parts = ip.split(".").map((p) => Number(p));
	if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
		return false;
	}
	const [a, b] = parts;
	if (a === 127) return true;
	if (a === 10) return true;
	if (a === 172 && b >= 16 && b <= 31) return true;
	if (a === 192 && b === 168) return true;
	return false;
}

function isAllowedKktHost(rawHost) {
	if (typeof rawHost !== "string") return false;
	const trimmed = rawHost.trim().toLowerCase();
	if (!trimmed || /[\s/@\\]/.test(trimmed)) return false;
	const unbracketed =
		trimmed.startsWith("[") && trimmed.endsWith("]") ? trimmed.slice(1, -1) : trimmed;
	if (unbracketed === "localhost" || unbracketed === "dente.local") return true;
	const family = net.isIP(unbracketed);
	if (family === 4) {
		return isPrivateOrLoopbackIpv4(unbracketed);
	}
	if (family === 6) {
		if (unbracketed === "::1") return true;
		if (unbracketed.startsWith("::ffff:")) {
			return isPrivateOrLoopbackIpv4(unbracketed.slice(7));
		}
		const firstHex = unbracketed.split(":")[0] || "";
		if (firstHex.length >= 2) {
			const firstByte = Number.parseInt(firstHex.slice(0, 2), 16);
			if (Number.isInteger(firstByte) && (firstByte === 0xfc || firstByte === 0xfd)) {
				return true;
			}
		}
		return false;
	}
	return false;
}

function validateKktRequestBody(body) {
	if (!isPlainObject(body)) {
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

function isAllowedHostHeader(hostHeader) {
	if (typeof hostHeader !== "string" || !hostHeader.trim()) return false;
	const trimmed = hostHeader.trim().toLowerCase();
	if (/[\s/@\\]/.test(trimmed)) return false;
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

function sendJson(res, statusCode, payload, originHeader) {
	const headers = {
		"Content-Type": "application/json; charset=utf-8",
		"Cache-Control": "no-store",
	};
	if (originHeader) {
		headers["Access-Control-Allow-Origin"] = originHeader;
		headers["Access-Control-Allow-Private-Network"] = "true";
		headers["Vary"] = "Origin, Access-Control-Request-Private-Network";
	}
	res.writeHead(statusCode, headers);
	res.end(JSON.stringify(payload));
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
	getMainWindow = () => null,
} = {}) {
	if (typeof pairingToken !== "string" || pairingToken.trim().length < 8) {
		throw new Error("startDenteHwAgentServer requires a non-empty CSPRNG pairingToken (>= 8 chars)");
	}
	const activePosBridge = posBridgeOverride || posBridge;
	const activePrinterBridge = printerBridgeOverride || printerBridge;
	const mergedExtraOrigins = Array.from(
		new Set([...extraAllowedOrigins, ...parseConfiguredExtraOrigins()]),
	);
	const hasCustomOsDeps =
		typeof getProtectedPids === "function" ||
		Boolean(capturesDir) ||
		Boolean(dropzoneRoot) ||
		Array.isArray(allowedOutputDirs);
	const ownsOsBridge = !osControlBridge && hasCustomOsDeps;
	const osBridge =
		osControlBridge ||
		(ownsOsBridge
			? createOsControlBridge({
					...(typeof getProtectedPids === "function" ? { getProtectedPids } : {}),
					...(capturesDir ? { capturesDir } : {}),
					...(dropzoneRoot ? { dropzoneRoot } : {}),
					...(Array.isArray(allowedOutputDirs) ? { allowedOutputDirs } : {}),
				})
			: defaultOsControlBridge);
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
				"Access-Control-Allow-Headers": "Content-Type, X-Dente-Agent-Token",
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

		const reqPath = (req.url || "/").split("?")[0];
		const isHealthRoute = req.method === "GET" && reqPath === "/health";
		if (isHealthRoute) {
			const isWin32 = process.platform === "win32";
			const isPosix = process.platform === "darwin" || process.platform === "linux";
			const hasSane =
				!isWin32 &&
				isPosix &&
				typeof twainBridge.hasBinaryOnPath === "function" &&
				twainBridge.hasBinaryOnPath("scanimage");
			sendJson(
				res,
				200,
				{
					ok: true,
					service: "dente-hw-agent",
					version: "2.0.0",
					platform: process.platform,
					capabilities: {
						processes: true,
						clipboard: true,
						screenCapture: true,
						printers: true,
						fileSystem: true,
						windowControl: isWin32,
						uiAutomation: isWin32,
						guiInput: isWin32,
						serialPorts: isWin32 || isPosix,
						scanners: isWin32 || hasSane,
					},
					secondDisplayMode: secondDisplay.getSecondDisplayScene().mode,
				},
				origin,
			);
			return;
		}

		const rawTokenHeader = req.headers["x-dente-agent-token"];
		const providedToken = typeof rawTokenHeader === "string" ? rawTokenHeader.trim() : "";
		if (!timingSafeTokenEqual(providedToken, pairingToken)) {
			sendJson(res, 401, { error: "UnauthorizedAgentToken" }, origin);
			return;
		}

		try {
			if (req.method === "GET" && reqPath === "/comms-discovery") {
				const result = await commsDiscoveryFn();
				sendJson(res, 200, result, origin);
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
				sendJson(res, 200, { printers, serialPorts, twain }, origin);
				return;
			}

			if (req.method === "GET" && reqPath === "/api/hw/twain/devices") {
				const isWin32 = process.platform === "win32";
				const devices = await twainBridge.getTwainDevices({
					skipWia: !isWin32,
					skipSane: isWin32,
				});
				sendJson(res, 200, { ok: true, devices }, origin);
				return;
			}

			if (req.method === "POST" && reqPath === "/api/hw/twain/acquire") {
				const body = await readJsonBody(req);
				const deviceId = body?.deviceId ? String(body.deviceId) : undefined;
				const opts = body?.options && typeof body.options === "object" ? body.options : {};
				const result = await twainBridge.acquireTwainImage(deviceId, opts);
				sendJson(res, result.success ? 200 : 502, result, origin);
				return;
			}

			if (req.method === "GET" && reqPath === "/api/hw/scanner/last") {
				const last = barcodeBridge.getLastScannedBarcode();
				if (!last) {
					sendJson(res, 200, { ok: false, code: "NO_BARCODE_SCANNED", record: null }, origin);
					return;
				}
				sendJson(res, 200, { ok: true, record: last }, origin);
				return;
			}

			if (req.method === "POST" && reqPath === "/api/hw/scanner/last") {
				const body = await readJsonBody(req);
				const rawBarcode = typeof body?.barcode === "string" ? body.barcode : "";
				if (!rawBarcode.trim()) {
					sendJson(res, 400, { ok: false, error: "EmptyBarcode" }, origin);
					return;
				}
				const record = barcodeBridge.recordLastScannedBarcode(
					rawBarcode,
					typeof body?.symbology === "string" ? body.symbology : "GS1 DataMatrix",
				);
				sendJson(res, 200, { ok: true, record }, origin);
				return;
			}

			if (reqPath === "/api/os/windows" && (req.method === "GET" || req.method === "POST")) {
				const body = req.method === "POST" ? await readJsonBody(req) : {};
				const action = req.method === "GET" ? "list" : String(body?.action || "list");
				const result = await osBridge.performWindowAction(action, body);
				sendJson(res, result.ok ? 200 : 400, result, origin);
				return;
			}

			if (reqPath === "/api/os/clipboard" && (req.method === "GET" || req.method === "POST")) {
				const body = req.method === "POST" ? await readJsonBody(req) : {};
				const action = req.method === "GET" ? "read_text" : String(body?.action || "read_text");
				const result = await osBridge.performClipboardAction(action, body);
				sendJson(res, result.ok ? 200 : 400, result, origin);
				return;
			}

			if (req.method === "POST" && reqPath === "/api/os/input") {
				const body = await readJsonBody(req);
				const result = await osBridge.performInputAction(String(body?.action || ""), body);
				sendJson(res, result.ok ? 200 : 400, result, origin);
				return;
			}

			if (reqPath === "/api/os/ui-tree" && (req.method === "GET" || req.method === "POST")) {
				const body = req.method === "POST" ? await readJsonBody(req) : {};
				const action = req.method === "GET" ? "tree" : String(body?.action || "tree");
				const result = await osBridge.performUiAutomationAction(action, body);
				sendJson(res, result.ok ? 200 : 400, result, origin);
				return;
			}

			if (req.method === "POST" && (reqPath === "/api/os/screen" || reqPath === "/api/os/screen/capture")) {
				const body = await readJsonBody(req);
				const result = await osBridge.captureScreen(body);
				const status = result.ok ? 200 : result.code === "OUTPUT_DIR_FORBIDDEN" ? 403 : 500;
				sendJson(res, status, result, origin);
				return;
			}

			if (reqPath === "/api/os/processes" && (req.method === "GET" || req.method === "POST")) {
				const body = req.method === "POST" ? await readJsonBody(req) : {};
				const action = req.method === "GET" ? "list" : String(body?.action || "list");
				const result = await osBridge.performProcessAction(action, body);
				const status = result.ok ? 200 : result.code === "PROTECTED_PID" ? 403 : 400;
				sendJson(res, status, result, origin);
				return;
			}

			if (req.method === "GET" && reqPath === "/api/os/system") {
				const result = await osBridge.getSystemStatus();
				sendJson(res, result.ok ? 200 : 500, result, origin);
				return;
			}

			if (req.method === "POST" && reqPath === "/api/hw/print-escpos") {
				const body = await readJsonBody(req);
				if (!isPlainObject(body)) {
					sendJson(res, 400, { success: false, errorCode: "INVALID_PRINT_REQUEST", error: "Ожидался JSON-объект параметров печати." }, origin);
					return;
				}
				if (body.host !== undefined && body.host !== null && String(body.host).trim() !== "") {
					if (!isAllowedKktHost(String(body.host))) {
						sendJson(res, 403, { success: false, errorCode: "PRINT_HOST_FORBIDDEN", error: "Адрес принтера должен указывать на локальный компьютер (127.0.0.1) или частную сеть клиники." }, origin);
						return;
					}
					if (body.port !== undefined && (!Number.isInteger(body.port) || body.port < 1 || body.port > 65535)) {
						sendJson(res, 400, { success: false, errorCode: "INVALID_PRINT_PORT", error: "Порт принтера должен быть целым числом от 1 до 65535." }, origin);
						return;
					}
				}
				const result = await activePrinterBridge.printEscPosReceipt(body);
				sendJson(res, result.success ? 200 : 502, result, origin);
				return;
			}

			if (req.method === "POST" && reqPath === "/api/hw/print-label") {
				const body = await readJsonBody(req);
				if (!isPlainObject(body)) {
					sendJson(res, 400, { success: false, errorCode: "INVALID_PRINT_REQUEST", error: "Ожидался JSON-объект параметров печати этикетки." }, origin);
					return;
				}
				if (body.host !== undefined && body.host !== null && String(body.host).trim() !== "") {
					if (!isAllowedKktHost(String(body.host))) {
						sendJson(res, 403, { success: false, errorCode: "PRINT_HOST_FORBIDDEN", error: "Адрес принтера этикеток должен указывать на локальный компьютер (127.0.0.1) или частную сеть клиники." }, origin);
						return;
					}
					if (body.port !== undefined && (!Number.isInteger(body.port) || body.port < 1 || body.port > 65535)) {
						sendJson(res, 400, { success: false, errorCode: "INVALID_PRINT_PORT", error: "Порт принтера должен быть целым числом от 1 до 65535." }, origin);
						return;
					}
				}
				const rawBytes = body.rawBase64
					? Buffer.from(String(body.rawBase64), "base64")
					: undefined;
				if (rawBytes && body.printerName) {
					const result = await activePrinterBridge.printRawSpoolerBytes({
						printerName: String(body.printerName),
						rawBuffer: rawBytes,
						docName: String(body.docName || "DenteLabel"),
					});
					sendJson(res, result.success ? 200 : 502, result, origin);
					return;
				}
				const result = await activePrinterBridge.printThermalLabel(body);
				sendJson(res, result.success ? 200 : 502, result, origin);
				return;
			}

			if (req.method === "POST" && reqPath === "/api/hw/pos/ping") {
				const body = await readJsonBody(req);
				if (!isPlainObject(body)) {
					sendJson(res, 400, { ok: false, error: "InvalidRequestBody" }, origin);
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
				sendJson(res, statusCode, result, origin);
				return;
			}

			if (req.method === "POST" && reqPath === "/api/hw/pos/cancel") {
				const body = await readJsonBody(req);
				if (!isPlainObject(body)) {
					sendJson(res, 400, { ok: false, error: "InvalidRequestBody" }, origin);
					return;
				}
				sendJson(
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
				if (!isPlainObject(body)) {
					sendJson(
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
				sendJson(res, mapPosCommandHttpStatus(result), result, origin);
				return;
			}

			if (req.method === "POST" && reqPath === "/api/hw/kkt") {
				const body = await readJsonBody(req);
				const validation = validateKktRequestBody(body);
				if (!validation.ok) {
					sendJson(
						res,
						validation.status,
						{ success: false, errorCode: validation.errorCode, error: validation.error },
						origin,
					);
					return;
				}
				const result = await kktDriver.printFiscalReceiptTcpSocket(validation.params);
				sendJson(res, result.success ? 200 : 502, result, origin);
				return;
			}

			if (req.method === "POST" && reqPath === "/api/hw/second-display") {
				const body = await readJsonBody(req);
				const scene = body.reset
					? secondDisplay.resetSecondDisplayToIdle(body.clinicBrandTitle)
					: secondDisplay.updateSecondDisplayScene(body.scene || body, {
							patientId: body.patientId,
						});
				sendJson(res, 200, { success: true, scene }, origin);
				return;
			}

			sendJson(res, 404, { error: "NotFound" }, origin);
		} catch (err) {
			logger.warn("HW agent request error", {
				reqPath,
				error: err instanceof Error ? err.message : String(err),
			});
			if (res.writableEnded || res.destroyed) return;
			const statusCode = err && err.statusCode === 413 ? 413 : 400;
			sendJson(
				res,
				statusCode,
				{
					error: statusCode === 413 ? "PayloadTooLarge" : "HwAgentError",
					message: err instanceof Error ? err.message : String(err),
				},
				origin,
			);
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
				pairingToken,
				baseUrl: `http://127.0.0.1:${actualPort}`,
				close: async () => {
					await new Promise((closeResolve) => {
						server.close(() => closeResolve());
					});
					if (ownsOsBridge) {
						await osBridge.dispose();
					}
				},
			});
		});
	});
}

module.exports = {
	isAllowedHostHeader,
	isAllowedOrigin,
	isAllowedKktHost,
	validateKktRequestBody,
	startDenteHwAgentServer,
};
