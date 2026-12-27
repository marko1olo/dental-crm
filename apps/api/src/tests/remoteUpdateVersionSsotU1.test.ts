import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, test } from "node:test";
import Fastify from "fastify";
import { WebSocket, WebSocketServer } from "ws";
import { getApiAppVersion, resetApiAppVersionCacheForTests } from "../lib/appVersion.js";
import { registerHealthRoutes } from "../routes/health.js";
import { registerCorsAndSecurity } from "../serverModules/corsAndSecurity.js";
import { registerLifecycleHooks } from "../serverModules/lifecycleHooks.js";
import { CloudRelayClient } from "../services/cloudRelay/relayClient.js";
import { ServerHealthWatchdog } from "../services/system/ServerHealthWatchdog.js";

const apiPackageJsonPath = path.resolve(import.meta.dirname, "..", "..", "package.json");
const expectedApiVersion = (JSON.parse(fs.readFileSync(apiPackageJsonPath, "utf8")) as { version: string }).version;

afterEach(() => {
	resetApiAppVersionCacheForTests();
	ServerHealthWatchdog.setCachedMigrationHead(null);
	delete process.env.DENTE_MIN_SUPPORTED_CLIENT_VERSION;
});

describe("RemoteUpdate U1 API health & relay version SSOT", () => {
	test("GET /api/health returns package appVersion, minSupportedClientVersion, and cached migrationHead without leaking secrets", async () => {
		const app = Fastify({ logger: false });
		await registerHealthRoutes(app);
		try {
			ServerHealthWatchdog.setCachedMigrationHead("0360_release_channels");
			const resDefault = await app.inject({ method: "GET", url: "/api/health" });
			assert.equal(resDefault.statusCode, 200);
			const bodyDefault = resDefault.json() as Record<string, unknown>;
			assert.equal(bodyDefault.ok, true);
			assert.equal(bodyDefault.appVersion, expectedApiVersion);
			assert.equal(bodyDefault.minSupportedClientVersion, expectedApiVersion);
			assert.equal(bodyDefault.migrationHead, "0360_release_channels");
			const rawJson = JSON.stringify(bodyDefault);
			assert.equal(rawJson.includes("postgresql://"), false);
			assert.equal(rawJson.includes("AUTH_TOKEN_SECRET"), false);
			assert.equal(rawJson.includes("CLINIC_ENCRYPTION_KEY"), false);

			process.env.DENTE_MIN_SUPPORTED_CLIENT_VERSION = "2.1.0";
			const resOverride = await app.inject({ method: "GET", url: "/api/health" });
			assert.equal(resOverride.statusCode, 200);
			const bodyOverride = resOverride.json() as Record<string, unknown>;
			assert.equal(bodyOverride.minSupportedClientVersion, "2.1.0");
		} finally {
			await app.close();
		}
	});

	test("CloudRelayClient sends EDGE_HELLO with package.json appVersion (never hardcoded 0.2.0)", async () => {
		assert.notEqual(expectedApiVersion, "0.2.0");
		const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
		await new Promise<void>((resolve) => wss.once("listening", () => resolve()));
		const addr = wss.address();
		assert.ok(addr && typeof addr === "object");

		const receivedHelloPromise = new Promise<Record<string, unknown>>((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error("Timed out waiting for EDGE_HELLO")), 5000);
			timer.unref();
			wss.once("connection", (socket: WebSocket) => {
				socket.once("message", (raw) => {
					clearTimeout(timer);
					resolve(JSON.parse(raw.toString("utf8")) as Record<string, unknown>);
				});
			});
		});

		const client = new CloudRelayClient({
			enabled: true,
			relayUrl: `ws://127.0.0.1:${addr.port}`,
			authToken: "synthetic-relay-test-token",
			clinicId: "01950000-0000-7000-8000-000000000099",
		});

		try {
			client.start();
			const hello = await receivedHelloPromise;
			assert.equal(hello.type, "EDGE_HELLO");
			assert.equal(hello.appVersion, getApiAppVersion());
			assert.equal(hello.appVersion, expectedApiVersion);
			assert.notEqual(hello.appVersion, "0.2.0");
		} finally {
			client.stop();
			await new Promise<void>((resolve) => wss.close(() => resolve()));
		}
	});

	test("CloudRelayClient honors explicit config.appVersion override when provided", async () => {
		const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
		await new Promise<void>((resolve) => wss.once("listening", () => resolve()));
		const addr = wss.address();
		assert.ok(addr && typeof addr === "object");

		const receivedHelloPromise = new Promise<Record<string, unknown>>((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error("Timed out waiting for EDGE_HELLO")), 5000);
			timer.unref();
			wss.once("connection", (socket: WebSocket) => {
				socket.once("message", (raw) => {
					clearTimeout(timer);
					resolve(JSON.parse(raw.toString("utf8")) as Record<string, unknown>);
				});
			});
		});

		const client = new CloudRelayClient({
			enabled: true,
			relayUrl: `ws://127.0.0.1:${addr.port}`,
			authToken: "synthetic-relay-test-token",
			clinicId: "01950000-0000-7000-8000-000000000099",
			appVersion: "9.8.7-rc.1",
		});

		try {
			client.start();
			const hello = await receivedHelloPromise;
			assert.equal(hello.appVersion, "9.8.7-rc.1");
		} finally {
			client.stop();
			await new Promise<void>((resolve) => wss.close(() => resolve()));
		}
	});

	test("CORS preflight allows X-Dente-Client-Version and lifecycleHooks emits non-blocking update recommendation header", async () => {
		const app = Fastify({ logger: false });
		await registerCorsAndSecurity(app);
		registerLifecycleHooks(app);
		await registerHealthRoutes(app);
		try {
			process.env.DENTE_MIN_SUPPORTED_CLIENT_VERSION = "9.9.9";
			const preflight = await app.inject({
				method: "OPTIONS",
				url: "/api/health",
				headers: {
					origin: "http://127.0.0.1:5173",
					"access-control-request-method": "GET",
					"access-control-request-headers": "x-dente-client-version, authorization",
				},
			});
			assert.equal(preflight.statusCode, 204);
			const allowHeaders = String(preflight.headers["access-control-allow-headers"] ?? "").toLowerCase();
			assert.equal(allowHeaders.includes("x-dente-client-version"), true);

			const outdatedRes = await app.inject({
				method: "GET",
				url: "/api/health",
				headers: {
					"x-dente-client-version": "0.1.0",
				},
			});
			assert.equal(outdatedRes.statusCode, 200, "Outdated client header must stay non-blocking (Mandate 8e)");
			assert.equal(outdatedRes.headers["x-dente-server-version"], expectedApiVersion);
			assert.equal(outdatedRes.headers["x-dente-min-client-version"], "9.9.9");
			assert.equal(outdatedRes.headers["x-dente-client-update-recommended"], "1");

			const freshRes = await app.inject({
				method: "GET",
				url: "/api/health",
				headers: {
					"x-dente-client-version": "9.9.9",
				},
			});
			assert.equal(freshRes.statusCode, 200);
			assert.equal(freshRes.headers["x-dente-client-update-recommended"], undefined);
		} finally {
			await app.close();
		}
	});
});
