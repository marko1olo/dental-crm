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
const kktDriver = require("./kktHardwareDriver.cjs");
const posBridge = require("./posTerminalBridge.cjs");
const printerBridge = require("./printerAndSerialBridge.cjs");
const secondDisplay = require("./secondDisplayController.cjs");
const twainBridge = require("./twainWiaScannerBridge.cjs");

const logger = createDesktopLogger("DenteHwAgentServer");

const DEFAULT_ALLOWED_ORIGIN_PATTERNS = [
	/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i,
	/^https:\/\/dente\.local(?::\d+)?$/i,
	/^https:\/\/(?:[a-z0-9-]+\.)+dentecrm\.ru(?::\d+)?$/i,
];

function isAllowedOrigin(originHeader, extraOrigins = []) {
	if (!originHeader) return true; // Non-browser native/curl client with token
	if (extraOrigins.includes(originHeader)) return true;
	return DEFAULT_ALLOWED_ORIGIN_PATTERNS.some((re) => re.test(originHeader));
}

function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
	return new Promise((resolve, reject) => {
		const chunks = [];
		let total = 0;
		req.on("data", (chunk) => {
			total += chunk.length;
			if (total > maxBytes) {
				req.destroy(new Error("Payload too large"));
				return;
			}
			chunks.push(chunk);
		});
		req.on("error", reject);
		req.on("end", () => {
			if (chunks.length === 0) {
				resolve({});
				return;
			}
			try {
				resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
			} catch (err) {
				reject(err);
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
		headers["Vary"] = "Origin";
	}
	res.writeHead(statusCode, headers);
	res.end(JSON.stringify(payload));
}

function startDenteHwAgentServer({
	port = 4190,
	pairingToken = crypto.randomBytes(24).toString("hex"),
	extraAllowedOrigins = [],
} = {}) {
	const server = http.createServer(async (req, res) => {
		const origin = typeof req.headers.origin === "string" ? req.headers.origin : "";
		if (!isAllowedOrigin(origin, extraAllowedOrigins)) {
			sendJson(res, 403, { error: "OriginForbidden" }, "");
			return;
		}

		if (req.method === "OPTIONS") {
			res.writeHead(204, {
				...(origin ? { "Access-Control-Allow-Origin": origin } : {}),
				"Access-Control-Allow-Methods": "GET, POST, OPTIONS",
				"Access-Control-Allow-Headers": "Content-Type, X-Dente-Agent-Token",
			});
			res.end();
			return;
		}

		const reqPath = (req.url || "/").split("?")[0];
		if (req.method === "GET" && reqPath === "/health") {
			sendJson(
				res,
				200,
				{
					ok: true,
					service: "dente-hw-agent",
					version: "2.0.0",
					secondDisplayMode: secondDisplay.getSecondDisplayScene().mode,
				},
				origin,
			);
			return;
		}

		const providedToken = String(req.headers["x-dente-agent-token"] || "").trim();
		if (!providedToken || providedToken !== pairingToken) {
			sendJson(res, 401, { error: "UnauthorizedAgentToken" }, origin);
			return;
		}

		try {
			if (req.method === "GET" && reqPath === "/api/hw/devices") {
				const [printers, serialPorts, twain] = await Promise.all([
					printerBridge.getSystemPrinters({ skipQuery: process.platform !== "win32" }),
					printerBridge.getWindowsSerialPorts({ skipQuery: process.platform !== "win32" }),
					twainBridge.getTwainDevices({ skipWia: process.platform !== "win32" }),
				]);
				sendJson(res, 200, { printers, serialPorts, twain }, origin);
				return;
			}

			if (req.method === "POST" && reqPath === "/api/hw/print-escpos") {
				const body = await readJsonBody(req);
				const result = await printerBridge.printEscPosReceipt(body);
				sendJson(res, result.success ? 200 : 502, result, origin);
				return;
			}

			if (req.method === "POST" && reqPath === "/api/hw/print-label") {
				const body = await readJsonBody(req);
				const rawBytes = body.rawBase64
					? Buffer.from(String(body.rawBase64), "base64")
					: undefined;
				if (rawBytes && body.printerName) {
					const result = await printerBridge.printRawSpoolerBytes({
						printerName: String(body.printerName),
						rawBuffer: rawBytes,
						docName: String(body.docName || "DenteLabel"),
					});
					sendJson(res, result.success ? 200 : 502, result, origin);
					return;
				}
				const result = await printerBridge.printThermalLabel(body);
				sendJson(res, result.success ? 200 : 502, result, origin);
				return;
			}

			if (req.method === "POST" && reqPath === "/api/hw/pos") {
				const body = await readJsonBody(req);
				const result = await posBridge.executePosTerminalCommand(
					body.command || body,
					body.config || {},
				);
				sendJson(res, 200, result, origin);
				return;
			}

			if (req.method === "POST" && reqPath === "/api/hw/kkt") {
				const body = await readJsonBody(req);
				const result = await kktDriver.printFiscalReceiptTcpSocket(body);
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
			sendJson(
				res,
				400,
				{
					error: "HwAgentError",
					message: err instanceof Error ? err.message : String(err),
				},
				origin,
			);
		}
	});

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
				close: () =>
					new Promise((closeResolve) => {
						server.close(() => closeResolve());
					}),
			});
		});
	});
}

module.exports = {
	startDenteHwAgentServer,
};
