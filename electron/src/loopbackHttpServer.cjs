/**
 * DENTE Dental CRM — Loopback HTTP Server (`http://127.0.0.1:<port>`)
 *
 * Serves `apps/web/dist` via streaming I/O and proxies `/api/*` + `/health*`
 * to the clinic Fastify API over a real HTTP origin (never `file://`).
 */

const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");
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
	"/api/copilot",
	"/api/speech",
	"/api/imaging",
	"/api/backup",
	"/api/events",
	"/api/photo-bridge",
	"/api/intraoral",
];

function isStreamingProxyPath(reqUrl) {
	const pathOnly = String(reqUrl || "/").split("?")[0];
	return STREAMING_PATH_PREFIXES.some((prefix) => pathOnly.startsWith(prefix));
}

const defaultApiKeepAliveAgent = new http.Agent({ keepAlive: true, maxSockets: 8 });

function proxyRequestToApi(req, res, targetApiBaseUrl, agent = defaultApiKeepAliveAgent) {
	let target;
	try {
		target = new URL(req.url || "/", targetApiBaseUrl);
	} catch (err) {
		res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
		res.end(JSON.stringify({ ok: false, error: "INVALID_PROXY_URL", message: err.message }));
		return;
	}

	const streaming = isStreamingProxyPath(req.url);
	const headers = {
		...req.headers,
		host: target.host,
	};
	const proxyReq = http.request(
		{
			hostname: target.hostname,
			port: target.port || (target.protocol === "https:" ? 443 : 80),
			path: `${target.pathname}${target.search}`,
			method: req.method,
			headers,
			agent: streaming ? false : agent,
			timeout: streaming ? 0 : 30000,
		},
		(proxyRes) => {
			res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
			proxyRes.pipe(res);
		},
	);

	proxyReq.on("timeout", () => {
		proxyReq.destroy(new Error("Upstream API request timed out"));
	});

	proxyReq.on("error", (err) => {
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
		targetStat = await fs.promises.stat(targetFile);
	} catch {
		targetStat = null;
	}
	if (!targetStat || targetStat.isDirectory()) {
		if (isAssetPath) {
			res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
			res.end("Asset not found");
			return;
		}
		targetFile = path.join(resolvedRoot, "index.html");
		try {
			targetStat = await fs.promises.stat(targetFile);
		} catch {
			targetStat = null;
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

function proxyUpgradeToApi(req, clientSocket, head, targetApiBaseUrl) {
	let target;
	try {
		target = new URL(req.url || "/", targetApiBaseUrl);
	} catch {
		clientSocket.destroy();
		return;
	}
	const targetPort = Number(target.port || (target.protocol === "https:" ? 443 : 80));
	const upstreamSocket = net.connect(targetPort, target.hostname, () => {
		const headerLines = [`${req.method || "GET"} ${target.pathname}${target.search} HTTP/${req.httpVersion || "1.1"}`];
		for (const [rawKey, rawVal] of Object.entries(req.headers || {})) {
			if (rawVal === undefined) continue;
			const val = rawKey.toLowerCase() === "host" ? target.host : rawVal;
			if (Array.isArray(val)) {
				for (const item of val) headerLines.push(`${rawKey}: ${item}`);
			} else {
				headerLines.push(`${rawKey}: ${val}`);
			}
		}
		headerLines.push("", "");
		upstreamSocket.write(headerLines.join("\r\n"));
		if (head && head.length > 0) {
			upstreamSocket.write(head);
		}
		clientSocket.pipe(upstreamSocket);
		upstreamSocket.pipe(clientSocket);
	});
	upstreamSocket.on("error", () => {
		clientSocket.destroy();
	});
	clientSocket.on("error", () => {
		upstreamSocket.destroy();
	});
}

function createLoopbackServer({ webDistDir, getApiBaseUrl }) {
	const apiKeepAliveAgent = new http.Agent({ keepAlive: true, maxSockets: 8 });
	const server = http.createServer((req, res) => {
		const reqUrl = req.url || "/";
		if (reqUrl.startsWith("/api/") || reqUrl === "/api" || reqUrl.startsWith("/health")) {
			proxyRequestToApi(req, res, getApiBaseUrl(), apiKeepAliveAgent);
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
		proxyUpgradeToApi(req, socket, head, getApiBaseUrl());
	});
	server.on("close", () => {
		apiKeepAliveAgent.destroy();
	});
	return server;
}

module.exports = {
	isStreamingProxyPath,
	createLoopbackServer,
	proxyRequestToApi,
	proxyUpgradeToApi,
	serveStaticAsset,
};
