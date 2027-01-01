import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
	STANDBY_NODE_ID_HEADER,
	STANDBY_NONCE_HEADER,
	STANDBY_SIGNATURE_HEADER,
	STANDBY_TIMESTAMP_HEADER,
	buildStandbyCanonicalString,
} from "../src/daemons/warmLanStandbyDaemon.cjs";
import { registerIpcHandlers } from "../src/ipcHandlers.cjs";
import { startRoleBasedBackgroundServices } from "../main.cjs";

const ENV_KEYS = [
	"DENTE_WARM_STANDBY_NODE_ID",
	"DENTE_WARM_STANDBY_HMAC_SECRET",
	"DENTE_WARM_STANDBY_ORGANIZATION_ID",
];

const tempDirs = [];
const activeServers = [];

function makeTempDir(prefix) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

function snapshotEnv() {
	const snap = {};
	for (const key of ENV_KEYS) {
		snap[key] = process.env[key];
	}
	return snap;
}

function restoreEnv(snap) {
	for (const key of ENV_KEYS) {
		if (snap[key] === undefined) {
			delete process.env[key];
		} else {
			process.env[key] = snap[key];
		}
	}
}

async function startStandbyStubServer(onRequest) {
	const snapshotPayload = Buffer.concat([Buffer.from("DENTETB2\x00\x01"), crypto.randomBytes(64)]);
	const snapshotSha = crypto.createHash("sha256").update(snapshotPayload).digest("hex");
	const server = http.createServer(async (req, res) => {
		const chunks = [];
		for await (const chunk of req) chunks.push(chunk);
		const rawBody = Buffer.concat(chunks).toString("utf8");
		onRequest(req, rawBody);
		if (req.method === "GET" && req.url === "/api/backup/snapshot") {
			res.writeHead(200, {
				"Content-Type": "application/octet-stream",
				"x-dente-snapshot-sha256": snapshotSha,
			});
			res.end(snapshotPayload);
			return;
		}
		if (req.method === "GET" && req.url?.startsWith("/api/backup/media-vault/delta")) {
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ nextSeqId: 0, hasMore: false, items: [] }));
			return;
		}
		res.writeHead(200, { "Content-Type": "application/json" });
		res.end(JSON.stringify({ ok: true }));
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	activeServers.push(server);
	const addr = server.address();
	return `http://127.0.0.1:${addr.port}`;
}

function createFakeIpcHarness(userDataDir, origin) {
	const handlers = new Map();
	const ipcMain = {
		handle(channel, fn) {
			handlers.set(channel, fn);
		},
		removeHandler(channel) {
			handlers.delete(channel);
		},
	};
	const fakeMainFrame = { url: `${origin}/` };
	const fakeWebContents = {
		id: 1,
		mainFrame: fakeMainFrame,
		getURL: () => `${origin}/`,
	};
	const fakeMainWindow = {
		isDestroyed: () => false,
		webContents: fakeWebContents,
	};
	registerIpcHandlers({
		ipcMain,
		getMainWindow: () => fakeMainWindow,
		getAllowedOrigins: () => [origin],
		getUserDataDir: () => userDataDir,
	});
	const invoke = async (channel, payload) => {
		const fn = handlers.get(channel);
		assert.ok(fn, `Missing IPC handler: ${channel}`);
		const event = {
			sender: fakeWebContents,
			senderFrame: fakeMainFrame,
		};
		return await fn(event, payload);
	};
	return { invoke };
}

function assertValidHmac(req, rawBody, { secret, nodeId, orgId }) {
	assert.equal(req.headers[STANDBY_NODE_ID_HEADER], nodeId);
	assert.equal(req.headers["x-dente-organization-id"], orgId);
	assert.equal(req.headers.authorization, undefined);
	const timestamp = req.headers[STANDBY_TIMESTAMP_HEADER];
	const nonce = req.headers[STANDBY_NONCE_HEADER];
	const signature = req.headers[STANDBY_SIGNATURE_HEADER];
	assert.ok(timestamp);
	assert.ok(nonce);
	const methodUpper = (req.method || "GET").toUpperCase();
	const bodySha256Hex =
		methodUpper === "GET" || methodUpper === "HEAD"
			? crypto.createHash("sha256").update(Buffer.alloc(0)).digest("hex")
			: crypto.createHash("sha256").update(rawBody).digest("hex");
	const canonical = buildStandbyCanonicalString({
		method: methodUpper,
		pathWithQuery: req.url,
		organizationId: orgId,
		nodeId,
		timestamp,
		nonce,
		bodySha256Hex,
	});
	const expectedSig = `sha256=${crypto.createHmac("sha256", secret).update(canonical, "utf8").digest("base64url")}`;
	assert.equal(signature, expectedSig);
}

const initialEnv = snapshotEnv();

afterEach(async () => {
	restoreEnv(initialEnv);
	while (activeServers.length > 0) {
		const srv = activeServers.pop();
		await new Promise((resolve) => srv.close(resolve));
	}
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir && fs.existsSync(dir)) {
			fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		}
	}
});

describe("Batch503 Electron ipcHandlers resolveStandbyDaemon env forwarding", () => {
	it("1. forwards DENTE_WARM_STANDBY_NODE_ID, HMAC_SECRET, and ORGANIZATION_ID to standby daemon", async () => {
		const userDataDir = makeTempDir("dente-b503-hmac-");
		const secret = "b503-ipc-hmac-secret-0123456789";
		const nodeId = "pc-ipc-b503";
		const orgId = "01950000-0000-7000-8000-000000005030";
		process.env.DENTE_WARM_STANDBY_NODE_ID = `  ${nodeId}  `;
		process.env.DENTE_WARM_STANDBY_HMAC_SECRET = `  ${secret}  `;
		process.env.DENTE_WARM_STANDBY_ORGANIZATION_ID = `  ${orgId}  `;

		const seen = [];
		const baseUrl = await startStandbyStubServer((req, rawBody) => {
			assertValidHmac(req, rawBody, { secret, nodeId, orgId });
			seen.push(`${req.method} ${req.url}`);
		});

		const { invoke } = createFakeIpcHarness(userDataDir, "http://127.0.0.1:5173");
		const res = await invoke("dente:warm-standby-sync-now", {
			primaryServerUrl: baseUrl,
			authToken: "ignored-when-hmac-set",
		});
		assert.equal(res.ok, true);
		assert.equal(res.heartbeat.ok, true);
		assert.ok(seen.length >= 4);
	});

	it("2. preserves Bearer auth when standby HMAC env vars are unset", async () => {
		const userDataDir = makeTempDir("dente-b503-bearer-");
		delete process.env.DENTE_WARM_STANDBY_NODE_ID;
		delete process.env.DENTE_WARM_STANDBY_HMAC_SECRET;
		delete process.env.DENTE_WARM_STANDBY_ORGANIZATION_ID;

		const seen = [];
		const baseUrl = await startStandbyStubServer((req) => {
			seen.push({
				url: req.url,
				auth: req.headers.authorization,
				sig: req.headers[STANDBY_SIGNATURE_HEADER],
			});
		});

		const { invoke } = createFakeIpcHarness(userDataDir, "http://127.0.0.1:5173");
		const res = await invoke("dente:warm-standby-sync-now", {
			primaryServerUrl: baseUrl,
			authToken: "legacy-ipc-bearer-token",
		});
		assert.equal(res.ok, true);
		assert.ok(seen.length >= 2);
		for (const req of seen) {
			assert.equal(req.auth, "Bearer legacy-ipc-bearer-token");
			assert.equal(req.sig, undefined);
		}
	});

	it("3. fails closed when HMAC secret env is set without nodeId and preserves primaryServerUrl on identity override", async () => {
		const userDataDir = makeTempDir("dente-b503-failclosed-");
		const secret = "b503-no-node-secret-9876543210";
		const orgId = "01950000-0000-7000-8000-000000005031";
		delete process.env.DENTE_WARM_STANDBY_NODE_ID;
		process.env.DENTE_WARM_STANDBY_HMAC_SECRET = secret;
		process.env.DENTE_WARM_STANDBY_ORGANIZATION_ID = orgId;

		const seen = [];
		const baseUrl = await startStandbyStubServer((req, rawBody) => {
			assertValidHmac(req, rawBody, { secret, nodeId: "override-node-503", orgId });
			seen.push(req.url);
		});

		const { invoke } = createFakeIpcHarness(userDataDir, "http://127.0.0.1:5173");
		const failRes = await invoke("dente:warm-standby-sync-now", {
			primaryServerUrl: baseUrl,
			authToken: "must-not-downgrade",
		});
		assert.equal(failRes.ok, false);
		assert.match(String(failRes.error), /STANDBY_HMAC_NODE_ID_REQUIRED/);
		assert.equal(seen.length, 0);

		const recovered = await invoke("dente:warm-standby-sync-now", {
			nodeId: "override-node-503",
		});
		assert.equal(recovered.ok, true);
		assert.ok(seen.length >= 2);
	});

	it("4. main.cjs startRoleBasedBackgroundServices forwards trimmed warm_standby HMAC env vars and preserves fallback when unset", () => {
		const userDataDir = makeTempDir("dente-b509-main-standby-");
		const captured = [];
		const noopSentinel = {
			subscribe() {},
			checkNow: async () => ({ level: "ok" }),
			start() {},
			stop() {},
		};
		const createWarmStandbyFn = (opts) => {
			captured.push(opts);
			return { started: false, start() { this.started = true; }, stop() {} };
		};

		const handlesWithEnv = startRoleBasedBackgroundServices({
			userDataDir,
			wsIdentity: {
				nodeRole: "warm_standby",
				workstationId: "ws-fallback-id",
				deviceFingerprint: "fp-fallback-id",
				clinicServerUrl: "http://127.0.0.1:4100",
			},
			env: {
				DENTE_WARM_STANDBY_NODE_ID: "  env-node-509  ",
				DENTE_WARM_STANDBY_HMAC_SECRET: "  env-hmac-509  ",
				DENTE_WARM_STANDBY_ORGANIZATION_ID: "  01950000-0000-7000-8000-000000005090  ",
			},
			createDiskSentinelFn: () => noopSentinel,
			createWarmStandbyFn,
			createManifestWatcherFn: null,
		});
		assert.equal(handlesWithEnv.warmStandbyDaemon.started, true);
		assert.equal(captured[0].nodeId, "env-node-509");
		assert.equal(captured[0].hmacSecret, "env-hmac-509");
		assert.equal(captured[0].organizationId, "01950000-0000-7000-8000-000000005090");

		startRoleBasedBackgroundServices({
			userDataDir,
			wsIdentity: {
				nodeRole: "warm_standby",
				workstationId: "ws-fallback-id",
				deviceFingerprint: "fp-fallback-id",
				clinicServerUrl: "http://127.0.0.1:4100",
			},
			env: {
				DENTE_WARM_STANDBY_NODE_ID: "   ",
				DENTE_WARM_STANDBY_HMAC_SECRET: "",
				DENTE_WARM_STANDBY_ORGANIZATION_ID: "   ",
			},
			createDiskSentinelFn: () => noopSentinel,
			createWarmStandbyFn,
			createManifestWatcherFn: null,
		});
		assert.equal(captured[1].nodeId, "ws-fallback-id");
		assert.equal("hmacSecret" in captured[1], false);
		assert.equal("organizationId" in captured[1], false);
	});
});
