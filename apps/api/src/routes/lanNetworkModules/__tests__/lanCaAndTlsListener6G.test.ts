import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as https from "node:https";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { after, afterEach, describe, it } from "node:test";
import Fastify from "fastify";
import { WebSocket } from "ws";
import { registerCorsAndSecurity, resolveWebOrigins } from "../../../serverModules/corsAndSecurity.js";
import {
	registerLanTlsCloseHook,
	resolveLanTlsServerConfig,
	startLanTlsServer,
} from "../../../serverModules/lanTlsListener.js";
import { registerLanNetworkRoutes } from "../../lanNetwork.js";
import { registerWebsocketRoutes } from "../../websocket.js";

const require = createRequire(import.meta.url);
const lanTlsCjs: {
	ensureClinicLanTlsFiles: (opts: {
		userDataDir: string;
		clinicHex?: string;
		httpsPort?: number;
		lanIps?: string[];
	}) => {
		caCertPath: string;
		caKeyPath: string;
		leafCertPath: string;
		leafKeyPath: string;
		caCertPem: string;
		caFingerprintSha256: string;
		clinicHex: string;
	};
} = require("../../../../../../electron/src/lanTlsAndDiscovery.cjs");

const ENV_KEYS = [
	"DENTE_LAN_CA_CERT_PATH",
	"DENTE_LAN_CA_CERT_PEM",
	"DENTE_LAN_TLS_CERT_PATH",
	"DENTE_LAN_TLS_KEY_PATH",
	"DENTE_LAN_CA_FINGERPRINT",
	"DENTE_DATA_DIR",
	"DENTE_CLINIC_ID",
	"DENTE_CLINIC_NAME",
	"DENTE_NODE_ROLE",
	"DENTE_LAN_HTTPS_ENABLED",
	"DENTE_LAN_HTTPS_PORT",
	"DENTE_LAN_HTTPS_HOST",
	"API_PORT",
	"API_HOST",
	"WEB_ORIGIN",
] as const;

function captureEnv(): Record<string, string | undefined> {
	const snapshot: Record<string, string | undefined> = {};
	for (const key of ENV_KEYS) {
		snapshot[key] = process.env[key];
	}
	return snapshot;
}

function restoreEnv(snapshot: Record<string, string | undefined>): void {
	for (const key of ENV_KEYS) {
		const val = snapshot[key];
		if (val === undefined) {
			delete process.env[key];
		} else {
			process.env[key] = val;
		}
	}
}

function httpsGetRaw(options: {
	port: number;
	path: string;
	ca?: string;
	rejectUnauthorized: boolean;
}): Promise<{ statusCode: number; headers: Record<string, string | string[] | undefined>; body: Buffer }> {
	return new Promise((resolve, reject) => {
		const req = https.request(
			{
				hostname: "127.0.0.1",
				port: options.port,
				path: options.path,
				method: "GET",
				rejectUnauthorized: options.rejectUnauthorized,
				...(options.ca !== undefined ? { ca: options.ca } : {}),
			},
			(res) => {
				const chunks: Buffer[] = [];
				res.on("data", (chunk: Buffer) => chunks.push(chunk));
				res.on("end", () => {
					resolve({
						statusCode: res.statusCode ?? 0,
						headers: res.headers,
						body: Buffer.concat(chunks),
					});
				});
			},
		);
		req.on("error", reject);
		req.end();
	});
}

describe("H-61: Root CA (.crt / .mobileconfig) & LAN TLS Fastify Listener :4443", () => {
	const tempDirs: string[] = [];
	const initialEnv = captureEnv();

	afterEach(() => {
		restoreEnv(initialEnv);
	});

	after(() => {
		restoreEnv(initialEnv);
		for (const dir of tempDirs) {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	function createTempTlsMaterial(clinicHex = "cafe01") {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-h61-"));
		tempDirs.push(dir);
		return lanTlsCjs.ensureClinicLanTlsFiles({
			userDataDir: dir,
			clinicHex,
			httpsPort: 4443,
			lanIps: ["192.168.1.50"],
		});
	}

	it("returns 404 LanCaNotConfigured when no LAN Root CA is configured", async () => {
		delete process.env.DENTE_LAN_CA_CERT_PATH;
		delete process.env.DENTE_LAN_CA_CERT_PEM;
		delete process.env.DENTE_LAN_TLS_CERT_PATH;
		delete process.env.DENTE_DATA_DIR;

		const app = Fastify({ logger: false });
		await registerLanNetworkRoutes(app);
		await app.ready();
		try {
			const crtRes = await app.inject({ method: "GET", url: "/api/network/lan-ca.crt" });
			assert.strictEqual(crtRes.statusCode, 404);
			assert.strictEqual(crtRes.json().error, "LanCaNotConfigured");

			const mcRes = await app.inject({
				method: "GET",
				url: "/api/network/lan-ca.mobileconfig",
			});
			assert.strictEqual(mcRes.statusCode, 404);
			assert.strictEqual(mcRes.json().error, "LanCaNotConfigured");
		} finally {
			await app.close();
		}
	});

	it("serves valid X.509 DER/PEM on /api/network/lan-ca.crt and valid Apple XML on /api/network/lan-ca.mobileconfig", async () => {
		const tlsMat = createTempTlsMaterial("ab12cd");
		process.env.DENTE_LAN_CA_CERT_PATH = tlsMat.caCertPath;
		process.env.DENTE_CLINIC_NAME = 'Клиника <Денте> & "Плюс"';

		const app = Fastify({ logger: false });
		await registerLanNetworkRoutes(app);
		await app.ready();

		try {
			// 1. Default DER format
			const derRes = await app.inject({
				method: "GET",
				url: "/api/network/lan-ca.crt",
			});
			assert.strictEqual(derRes.statusCode, 200);
			assert.match(String(derRes.headers["content-type"]), /application\/x-x509-ca-cert/i);
			assert.match(String(derRes.headers["content-disposition"]), /dente-lan-ca\.crt/);
			assert.strictEqual(
				derRes.headers["x-certificate-fingerprint-sha256"],
				tlsMat.caFingerprintSha256,
			);

			const x509FromDer = new crypto.X509Certificate(derRes.rawPayload);
			assert.strictEqual(x509FromDer.ca, true);
			assert.ok(x509FromDer.subject.includes("DENTE Clinic Local Root CA"));
			const actualSha = crypto
				.createHash("sha256")
				.update(x509FromDer.raw)
				.digest("hex");
			assert.strictEqual(actualSha, tlsMat.caFingerprintSha256);

			// ETag 304 check
			const etag = String(derRes.headers.etag);
			const cachedRes = await app.inject({
				method: "GET",
				url: "/api/network/lan-ca.crt",
				headers: { "if-none-match": etag },
			});
			assert.strictEqual(cachedRes.statusCode, 304);

			// 2. Explicit PEM format
			const pemRes = await app.inject({
				method: "GET",
				url: "/api/network/lan-ca.crt?format=pem",
			});
			assert.strictEqual(pemRes.statusCode, 200);
			assert.match(String(pemRes.headers["content-type"]), /application\/x-pem-file/i);
			assert.ok(pemRes.body.includes("-----BEGIN CERTIFICATE-----"));
			const x509FromPem = new crypto.X509Certificate(pemRes.body);
			assert.strictEqual(
				Buffer.from(x509FromPem.raw).equals(Buffer.from(x509FromDer.raw)),
				true,
			);

			// 3. Reject unknown query format via strict Zod schema
			const badQueryRes = await app.inject({
				method: "GET",
				url: "/api/network/lan-ca.crt?format=exe",
			});
			assert.strictEqual(badQueryRes.statusCode, 400);

			// 4. Apple .mobileconfig profile
			const mcRes = await app.inject({
				method: "GET",
				url: "/api/network/lan-ca.mobileconfig",
			});
			assert.strictEqual(mcRes.statusCode, 200);
			assert.match(String(mcRes.headers["content-type"]), /application\/x-apple-aspen-config/i);
			assert.match(
				String(mcRes.headers["content-disposition"]),
				/dente-lan-ca\.mobileconfig/,
			);
			const xml = mcRes.body;
			assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
			assert.ok(xml.includes("<string>com.apple.security.root</string>"));
			assert.ok(xml.includes("<string>Configuration</string>"));
			assert.ok(xml.includes("<string>dente-ab12cd-root-ca.cer</string>"));
			assert.ok(
				xml.includes("Клиника &lt;Денте&gt; &amp; &quot;Плюс&quot;"),
				"XML special characters in clinicName must be escaped",
			);

			const dataMatch = /<data>([A-Za-z0-9+/=]+)<\/data>/.exec(xml);
			assert.ok(dataMatch && dataMatch[1], "mobileconfig must embed base64 DER payload");
			const decodedCertBytes = Buffer.from(dataMatch[1], "base64");
			assert.strictEqual(decodedCertBytes.equals(derRes.rawPayload), true);

			// 5. /api/network/lan-info exposes CA readiness + SHA-256 fingerprint
			const infoRes = await app.inject({
				method: "GET",
				url: "/api/network/lan-info",
			});
			assert.strictEqual(infoRes.statusCode, 200);
			const infoJson = infoRes.json();
			assert.strictEqual(infoJson.caConfigured, true);
			assert.strictEqual(infoJson.caFingerprintSha256, tlsMat.caFingerprintSha256);
		} finally {
			await app.close();
		}
	});

	it("resolveLanTlsServerConfig enables :4443 in server_host mode without breaking dev/loopback :4100", () => {
		// Dev/loopback without TLS env -> disabled
		delete process.env.DENTE_LAN_TLS_CERT_PATH;
		delete process.env.DENTE_LAN_TLS_KEY_PATH;
		delete process.env.DENTE_LAN_HTTPS_ENABLED;
		delete process.env.DENTE_NODE_ROLE;
		process.env.API_PORT = "4100";

		const devCfg = resolveLanTlsServerConfig();
		assert.strictEqual(devCfg.enabled, false);
		assert.strictEqual(devCfg.primaryPortIsTls, false);

		// server_host with TLS cert/key and API_PORT=4443 -> primaryPortIsTls=true
		const tlsMat = createTempTlsMaterial("host01");
		process.env.DENTE_NODE_ROLE = "server_host";
		process.env.DENTE_LAN_HTTPS_ENABLED = "1";
		process.env.DENTE_LAN_HTTPS_PORT = "4443";
		process.env.DENTE_LAN_TLS_CERT_PATH = tlsMat.leafCertPath;
		process.env.DENTE_LAN_TLS_KEY_PATH = tlsMat.leafKeyPath;
		process.env.API_PORT = "4443";

		const hostCfg = resolveLanTlsServerConfig();
		assert.strictEqual(hostCfg.enabled, true);
		assert.strictEqual(hostCfg.port, 4443);
		assert.strictEqual(hostCfg.primaryPortIsTls, true);

		// Companion mode when HTTP loopback runs on 4100 and LAN TLS on 4443
		process.env.API_PORT = "4100";
		const companionCfg = resolveLanTlsServerConfig();
		assert.strictEqual(companionCfg.enabled, true);
		assert.strictEqual(companionCfg.port, 4443);
		assert.strictEqual(companionCfg.primaryPortIsTls, false);

		// Explicit kill switch DENTE_LAN_HTTPS_ENABLED=0 disables even with paths set
		process.env.DENTE_LAN_HTTPS_ENABLED = "0";
		const disabledCfg = resolveLanTlsServerConfig();
		assert.strictEqual(disabledCfg.enabled, false);
	});

	it("starts real HTTPS + WSS listener backed by Fastify, verifies TLS handshake against Root CA, and enforces LAN CORS", async () => {
		const tlsMat = createTempTlsMaterial("f1e2d3");
		process.env.DENTE_NODE_ROLE = "server_host";
		process.env.DENTE_LAN_HTTPS_ENABLED = "1";
		process.env.DENTE_LAN_HTTPS_PORT = "0";
		process.env.DENTE_LAN_HTTPS_HOST = "127.0.0.1";
		process.env.DENTE_LAN_TLS_CERT_PATH = tlsMat.leafCertPath;
		process.env.DENTE_LAN_TLS_KEY_PATH = tlsMat.leafKeyPath;
		process.env.DENTE_LAN_CA_CERT_PATH = tlsMat.caCertPath;
		process.env.WEB_ORIGIN = "http://127.0.0.1:5173";

		const origins = resolveWebOrigins();
		assert.ok(
			origins.some((o) => o instanceof RegExp && o.test("https://dente.local:4443")),
			"CORS must allow https://dente.local:4443 when LAN HTTPS is active",
		);
		assert.ok(
			origins.some(
				(o) =>
					o instanceof RegExp &&
					o.test("https://192-168-1-50.f1e2d3.lan.dentecrm.ru:4443"),
			),
			"CORS must allow *.lan.dentecrm.ru:4443 when LAN HTTPS is active",
		);

		const app = Fastify({ logger: false });
		registerLanTlsCloseHook(app);
		await registerCorsAndSecurity(app);
		await registerLanNetworkRoutes(app);
		await registerWebsocketRoutes(app);
		await app.ready();

		const tlsConfig = resolveLanTlsServerConfig({
			primaryHost: "127.0.0.1",
			primaryPort: 4100,
		});
		const tlsHandle = await startLanTlsServer(app, tlsConfig);
		assert.ok(tlsHandle.port > 0);

		try {
			// 1. Untrusted client without Root CA MUST fail TLS verification
			await assert.rejects(
				() =>
					httpsGetRaw({
						port: tlsHandle.port,
						path: "/api/network/lan-ca.crt",
						rejectUnauthorized: true,
					}),
				/self-signed|unable to verify|unable to get local issuer/i,
			);

			// 2. Trusted client with clinic Root CA succeeds over HTTPS
			const crtResp = await httpsGetRaw({
				port: tlsHandle.port,
				path: "/api/network/lan-ca.crt",
				ca: tlsMat.caCertPem,
				rejectUnauthorized: true,
			});
			assert.strictEqual(crtResp.statusCode, 200);
			const downloadedX509 = new crypto.X509Certificate(crtResp.body);
			assert.strictEqual(
				crypto.createHash("sha256").update(downloadedX509.raw).digest("hex"),
				tlsMat.caFingerprintSha256,
			);

			// 3. WSS WebSocket upgrade over TLS listener works end-to-end
			const wsReply = await new Promise<string>((resolve, reject) => {
				const ws = new WebSocket(`wss://127.0.0.1:${tlsHandle.port}/api/ws/schedule`, {
					ca: tlsMat.caCertPem,
					rejectUnauthorized: true,
				});
				const timer = setTimeout(() => {
					ws.terminate();
					reject(new Error("WSS handshake/ping timeout"));
				}, 5000);
				ws.on("open", () => {
					ws.send("PING");
				});
				ws.on("message", (data) => {
					clearTimeout(timer);
					const msg = data.toString();
					ws.close();
					resolve(msg);
				});
				ws.on("error", (err) => {
					clearTimeout(timer);
					reject(err);
				});
			});
			assert.strictEqual(wsReply, "PONG");
		} finally {
			await app.close();
		}
		assert.strictEqual(tlsHandle.server.listening, false);
	});
});
