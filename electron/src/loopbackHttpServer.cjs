/**
 * DENTE Dental CRM — Loopback HTTP Server (`http://127.0.0.1:<port>`)
 *
 * Serves `apps/web/dist` via streaming I/O and proxies `/api/*` + `/health*`
 * to the clinic Fastify API over a real HTTP origin (never `file://`).
 */

const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const path = require("node:path");
const tls = require("node:tls");
const { createDesktopLogger } = require("./desktopLogger.cjs");

const logger = createDesktopLogger("LoopbackHttpServer");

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
	".woff": "font/woff",
	".woff2": "font/woff2",
	".wasm": "application/wasm",
	".map": "application/json; charset=utf-8",
};

const STREAMING_PATH_PREFIXES = [
	"/api/agent",
	"/api/copilot",
	"/api/speech",
	"/api/imaging",
	"/api/backup",
	"/api/events",
	"/api/photo-bridge",
	"/api/intraoral",
];

function isStreamingProxyPath(reqUrl, headers) {
	const pathOnly = String(reqUrl || "/").split("?")[0];
	if (STREAMING_PATH_PREFIXES.some((prefix) => pathOnly.startsWith(prefix))) {
		return true;
	}
	const accept = headers && typeof headers.accept === "string" ? headers.accept : "";
	return accept.toLowerCase().includes("text/event-stream");
}

const defaultApiKeepAliveAgent = new http.Agent({ keepAlive: true, maxSockets: 8 });
const defaultApiHttpsKeepAliveAgent = new https.Agent({ keepAlive: true, maxSockets: 8 });

const STRIPPED_PROXY_HEADERS = new Set([
	"x-forwarded-for",
	"x-forwarded-host",
	"x-forwarded-proto",
	"forwarded",
	"x-dente-loopback-attest",
]);

function buildSanitizedProxyHeaders(incomingHeaders, targetHost, attestationSecret) {
	const headers = {};
	for (const [rawKey, rawVal] of Object.entries(incomingHeaders || {})) {
		if (rawVal === undefined) continue;
		if (STRIPPED_PROXY_HEADERS.has(rawKey.toLowerCase())) continue;
		headers[rawKey] = rawKey.toLowerCase() === "host" ? targetHost : rawVal;
	}
	headers.host = targetHost;
	if (typeof attestationSecret === "string" && attestationSecret.length > 0) {
		headers["X-Dente-Loopback-Attest"] = attestationSecret;
	}
	return headers;
}

function proxyRequestToApi(req, res, targetApiBaseUrl, agent = defaultApiKeepAliveAgent, options = {}) {
	let target;
	try {
		target = new URL(req.url || "/", targetApiBaseUrl);
	} catch (err) {
		res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
		res.end(JSON.stringify({ ok: false, error: "INVALID_PROXY_URL", message: err.message }));
		return;
	}

	const isHttps = target.protocol === "https:";
	const streaming = isStreamingProxyPath(req.url, req.headers);
	const headers = buildSanitizedProxyHeaders(req.headers, target.host, options.attestationSecret);
	if (streaming) {
		delete headers.connection;
		delete headers.Connection;
	}
	const caCertPem = typeof options.caCertPem === "string" && options.caCertPem.trim() ? options.caCertPem : null;
	const transport = isHttps ? https : http;
	const effectiveAgent = streaming
		? false
		: isHttps
			? options.httpsAgent || defaultApiHttpsKeepAliveAgent
			: agent;
	const requestOptions = {
		hostname: target.hostname,
		port: target.port || (isHttps ? 443 : 80),
		path: `${target.pathname}${target.search}`,
		method: req.method,
		headers,
		agent: effectiveAgent,
		timeout: streaming ? 0 : 30000,
		...(isHttps && caCertPem ? { ca: caCertPem, rejectUnauthorized: true } : {}),
	};
	const proxyReq = transport.request(
		requestOptions,
		(proxyRes) => {
			proxyRes.on("error", () => {
				if (!res.writableEnded && !res.destroyed) {
					res.destroy();
				}
			});
			res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
			proxyRes.pipe(res);
		},
	);

	const abortUpstream = () => {
		if (!res.writableEnded && !proxyReq.destroyed) {
			proxyReq.destroy();
		}
	};
	req.on("aborted", abortUpstream);
	res.on("close", abortUpstream);

	proxyReq.on("timeout", () => {
		proxyReq.destroy(new Error("Upstream API request timed out"));
	});

	proxyReq.on("error", (err) => {
		if (res.writableEnded || res.destroyed) return;
		if (!res.headersSent) {
			res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
		}
		res.end(
			JSON.stringify({
				ok: false,
				error: "LOCAL_API_UNREACHABLE",
				message: `Локальный сервер API (${targetApiBaseUrl}) недоступен: ${err.message}`,
			}),
		);
	});

	req.pipe(proxyReq);
}

async function serveStaticAsset(req, res, webDistDir) {
	const rawPath = (req.url || "/").split("?")[0];
	let decoded;
	try {
		decoded = decodeURIComponent(rawPath);
	} catch (err) {
		logger.warn("Malformed URI in loopback static handler", { rawPath, error: err instanceof Error ? err.message : String(err) });
		res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
		res.end("Bad Request");
		return;
	}

	if (decoded.split(/[\\/]/).includes("..")) {
		res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
		res.end("Forbidden");
		return;
	}

	const relativePath = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
	const resolvedRoot = path.resolve(webDistDir);
	let targetFile = path.resolve(resolvedRoot, relativePath);
	const relCheck = path.relative(resolvedRoot, targetFile);
	if (relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
		res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
		res.end("Forbidden");
		return;
	}

	const isAssetPath = decoded.startsWith("/assets/");
	let targetStat = null;
	try {
		targetStat = await fs.promises.lstat(targetFile);
	} catch {
		targetStat = null;
	}
	if (targetStat && targetStat.isSymbolicLink()) {
		res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
		res.end("Forbidden");
		return;
	}
	if (!targetStat || targetStat.isDirectory()) {
		if (isAssetPath) {
			res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
			res.end("Asset not found");
			return;
		}
		targetFile = path.join(resolvedRoot, "index.html");
		try {
			targetStat = await fs.promises.lstat(targetFile);
		} catch {
			targetStat = null;
		}
		if (targetStat && targetStat.isSymbolicLink()) {
			res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
			res.end("Forbidden");
			return;
		}
	}

	if (!targetStat) {
		res.writeHead(503, { "Content-Type": "text/html; charset=utf-8" });
		res.end("<h1>DENTE Desktop: Web bundle not built</h1><p>Run npm run build -w @dental/web</p>");
		return;
	}

	const ext = path.extname(targetFile).toLowerCase();
	const contentType = MIME_TYPES[ext] || "application/octet-stream";
	const cacheControl =
		ext === ".html"
			? "no-cache, no-store, must-revalidate"
			: isAssetPath
				? "public, max-age=31536000, immutable"
				: "public, max-age=3600";

	res.writeHead(200, {
		"Content-Type": contentType,
		"Content-Length": targetStat.size,
		"Cache-Control": cacheControl,
	});
	if (req.method === "HEAD") {
		res.end();
		return;
	}
	const stream = fs.createReadStream(targetFile);
	stream.on("error", (err) => {
		logger.error("Static asset stream failed", { targetFile, error: err.message });
		if (!res.headersSent) res.writeHead(500);
		res.end();
	});
	stream.pipe(res);
}

function proxyUpgradeToApi(req, clientSocket, head, targetApiBaseUrl, options = {}) {
	let target;
	try {
		target = new URL(req.url || "/", targetApiBaseUrl);
	} catch {
		clientSocket.destroy();
		return;
	}
	const isHttps = target.protocol === "https:";
	const targetPort = Number(target.port || (isHttps ? 443 : 80));
	const caCertPem = typeof options.caCertPem === "string" && options.caCertPem.trim() ? options.caCertPem : null;
	const onConnected = () => {
		const sanitized = buildSanitizedProxyHeaders(req.headers, target.host, options.attestationSecret);
		const headerLines = [`${req.method || "GET"} ${target.pathname}${target.search} HTTP/${req.httpVersion || "1.1"}`];
		for (const [rawKey, rawVal] of Object.entries(sanitized)) {
			if (Array.isArray(rawVal)) {
				for (const item of rawVal) headerLines.push(`${rawKey}: ${item}`);
			} else {
				headerLines.push(`${rawKey}: ${rawVal}`);
			}
		}
		headerLines.push("", "");
		upstreamSocket.write(headerLines.join("\r\n"));
		if (head && head.length > 0) {
			upstreamSocket.write(head);
		}
		clientSocket.pipe(upstreamSocket);
		upstreamSocket.pipe(clientSocket);
	};
	const upstreamSocket = isHttps
		? tls.connect(
				{
					host: target.hostname,
					port: targetPort,
					servername: target.hostname,
					...(caCertPem ? { ca: caCertPem, rejectUnauthorized: true } : {}),
				},
				onConnected,
			)
		: net.connect(targetPort, target.hostname, onConnected);
	upstreamSocket.on("error", () => {
		clientSocket.destroy();
	});
	clientSocket.on("error", () => {
		upstreamSocket.destroy();
	});
}

function isAllowedLoopbackHostHeader(hostHeader) {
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
	if (hostname !== "127.0.0.1" && hostname !== "localhost") return false;
	if (match[2] !== undefined) {
		const port = Number(match[2]);
		if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
	}
	return true;
}

function createLoopbackServer({ webDistDir, getApiBaseUrl, getCaCertPem, getAttestationSecret }) {
	const apiKeepAliveAgent = new http.Agent({ keepAlive: true, maxSockets: 8 });
	const apiHttpsKeepAliveAgent = new https.Agent({ keepAlive: true, maxSockets: 8 });
	const resolveProxyOptions = () => ({
		caCertPem: typeof getCaCertPem === "function" ? getCaCertPem() : null,
		attestationSecret: typeof getAttestationSecret === "function" ? getAttestationSecret() : null,
		httpsAgent: apiHttpsKeepAliveAgent,
	});
	const server = http.createServer((req, res) => {
		if (!isAllowedLoopbackHostHeader(req.headers.host)) {
			res.writeHead(403, { "Content-Type": "application/json; charset=utf-8" });
			res.end(JSON.stringify({ ok: false, error: "HostForbidden" }));
			return;
		}
		const reqUrl = req.url || "/";
		if (reqUrl.startsWith("/api/") || reqUrl === "/api" || reqUrl.startsWith("/health")) {
			proxyRequestToApi(req, res, getApiBaseUrl(), apiKeepAliveAgent, resolveProxyOptions());
			return;
		}
		void serveStaticAsset(req, res, webDistDir).catch((err) => {
			logger.error("Loopback static asset handler failed", {
				url: reqUrl,
				error: err instanceof Error ? err.message : String(err),
			});
			if (!res.headersSent) {
				res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
			}
			res.end("Internal Server Error");
		});
	});
	server.on("upgrade", (req, socket, head) => {
		if (!isAllowedLoopbackHostHeader(req.headers.host)) {
			socket.destroy();
			return;
		}
		proxyUpgradeToApi(req, socket, head, getApiBaseUrl(), resolveProxyOptions());
	});
	server.on("close", () => {
		apiKeepAliveAgent.destroy();
		apiHttpsKeepAliveAgent.destroy();
	});
	return server;
}

module.exports = {
	isAllowedLoopbackHostHeader,
	isStreamingProxyPath,
	createLoopbackServer,
	proxyRequestToApi,
	proxyUpgradeToApi,
	serveStaticAsset,
};
