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
	createWarmLanStandbyDaemon,
	signStandbyRequest,
} from "../src/daemons/warmLanStandbyDaemon.cjs";

const tempDirs = [];
const activeServers = [];
const activeDaemons = [];
const HMAC_SECRET = "electron-b491-hmac-secret-0123456789";
const ORG_ID = "01950000-0000-7000-8000-000000004910";
const NODE_ID = "pc-standby-b491";

function makeTempDir(prefix) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

async function startTestHttpServer(handler) {
	const server = http.createServer(handler);
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	activeServers.push(server);
	const addr = server.address();
	return { baseUrl: `http://127.0.0.1:${addr.port}` };
}

function verifyCanonicalHmac(req, rawBody, secret, seenNonces) {
	const nodeId = req.headers[STANDBY_NODE_ID_HEADER];
	const timestamp = req.headers[STANDBY_TIMESTAMP_HEADER];
	const nonce = req.headers[STANDBY_NONCE_HEADER];
	const signature = req.headers[STANDBY_SIGNATURE_HEADER];
	const orgId = req.headers["x-dente-organization-id"] || "";

	assert.ok(nodeId, "missing node-id header");
	assert.ok(timestamp, "missing timestamp header");
	assert.ok(nonce, "missing nonce header");
	assert.match(signature, /^sha256=[A-Za-z0-9_-]{43}$/, "invalid signature format");
	assert.equal(req.headers.authorization, undefined, "HMAC mode must not send Authorization: Bearer");

	const replayKey = `${nodeId}:${nonce}`;
	assert.equal(seenNonces.has(replayKey), false, `replayed nonce detected: ${replayKey}`);
	seenNonces.add(replayKey);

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
	const expectedSig = `sha256=${crypto
		.createHmac("sha256", secret)
		.update(canonical, "utf8")
		.digest("base64url")}`;
	assert.equal(signature, expectedSig, `HMAC mismatch for ${methodUpper} ${req.url}`);
}

afterEach(async () => {
	while (activeDaemons.length > 0) {
		const d = activeDaemons.pop();
		d.stop();
	}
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

describe("Batch491 WarmLanStandbyDaemon HMAC client & safe failover defaults", () => {
	it("1. signs backup pull, register, heartbeat (fresh nonce on 404 retry), and promote with forceEmergency=false by default", async () => {
		const userDataDir = makeTempDir("dente-b491-hmac-");
		const snapshotPayload = Buffer.concat([Buffer.from("DENTETB2\x00\x01"), crypto.randomBytes(256)]);
		const snapshotSha = crypto.createHash("sha256").update(snapshotPayload).digest("hex");
		const chunkPayload = Buffer.from("DENTEMV1-b491-chunk-xyz");
		const chunkSha = crypto.createHash("sha256").update(chunkPayload).digest("hex");

		const seenNonces = new Set();
		const observed = [];
		let heartbeatAttempts = 0;

		const { baseUrl } = await startTestHttpServer(async (req, res) => {
			const chunks = [];
			for await (const chunk of req) chunks.push(chunk);
			const rawBody = Buffer.concat(chunks).toString("utf8");

			verifyCanonicalHmac(req, rawBody, HMAC_SECRET, seenNonces);
			assert.equal(req.headers["x-dente-organization-id"], ORG_ID);
			observed.push({ method: req.method, url: req.url, body: rawBody ? JSON.parse(rawBody) : null });

			if (req.method === "GET" && req.url === "/api/backup/snapshot") {
				res.writeHead(200, {
					"Content-Type": "application/octet-stream",
					"x-dente-snapshot-sha256": snapshotSha,
					"x-dente-fencing-epoch": "1",
					"x-dente-db-change-log-seq-id": "12",
				});
				res.end(snapshotPayload);
				return;
			}
			if (req.method === "GET" && req.url.startsWith("/api/backup/media-vault/delta")) {
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ nextSeqId: 10, hasMore: false, items: [{ sha256: chunkSha }] }));
				return;
			}
			if (req.method === "GET" && req.url === `/api/backup/media-vault/chunks/${chunkSha}`) {
				res.writeHead(200, { "Content-Type": "application/octet-stream" });
				res.end(chunkPayload);
				return;
			}
			if (req.method === "POST" && req.url === "/api/network/lan-standby/register") {
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ ok: true }));
				return;
			}
			if (req.method === "POST" && req.url === "/api/network/lan-standby/heartbeat") {
				heartbeatAttempts += 1;
				if (heartbeatAttempts === 1) {
					res.writeHead(404, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ ok: false, error: "NODE_NOT_FOUND" }));
					return;
				}
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ ok: true }));
				return;
			}
			if (req.method === "POST" && req.url === "/api/network/lan-standby/promote") {
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ ok: true, newFencingEpoch: 2 }));
				return;
			}
			res.writeHead(404);
			res.end();
		});

		const fixedNowMs = 1_790_000_000_000;
		const daemon = createWarmLanStandbyDaemon({
			userDataDir,
			primaryServerUrl: baseUrl,
			nodeId: NODE_ID,
			hmacSecret: HMAC_SECRET,
			organizationId: ORG_ID,
			authToken: "legacy-should-not-be-sent",
			nowFn: () => fixedNowMs,
		});
		activeDaemons.push(daemon);

		const syncRes = await daemon.syncOnce();
		assert.equal(syncRes.ok, true);
		assert.equal(syncRes.heartbeat.ok, true);
		assert.equal(heartbeatAttempts, 2, "heartbeat should re-register and retry with a fresh nonce on 404 NODE_NOT_FOUND");
		assert.equal(seenNonces.size, 7, "all 7 HTTP requests must carry unique nonces");

		const autoPromote = await daemon.promoteViaApi({
			clusterApiUrl: baseUrl,
			expectedFencingEpoch: 1,
			reason: "auto_failover",
		});
		assert.equal(autoPromote.ok, true);

		const explicitEmergency = await daemon.promoteViaApi({
			clusterApiUrl: baseUrl,
			expectedFencingEpoch: 1,
			reason: "manual_emergency",
			forceEmergency: true,
		});
		assert.equal(explicitEmergency.ok, true);

		const promoteBodies = observed
			.filter((entry) => entry.url === "/api/network/lan-standby/promote")
			.map((entry) => entry.body);
		assert.equal(promoteBodies.length, 2);
		assert.equal(promoteBodies[0].forceEmergency, false, "automatic promote must default forceEmergency to false");
		assert.equal(promoteBodies[1].forceEmergency, true, "explicit forceEmergency: true must be preserved");
	});

	it("2. preserves Bearer auth when hmacSecret is absent and fails closed if hmacSecret is set without nodeId", async () => {
		const userDataDir = makeTempDir("dente-b491-bearer-");
		const snapshotPayload = Buffer.concat([Buffer.from("DENTETB2\x00\x01"), crypto.randomBytes(128)]);
		const snapshotSha = crypto.createHash("sha256").update(snapshotPayload).digest("hex");
		const seenHeaders = [];

		const { baseUrl } = await startTestHttpServer(async (req, res) => {
			for await (const _chunk of req) {
				// drain
			}
			seenHeaders.push({ url: req.url, auth: req.headers.authorization, sig: req.headers[STANDBY_SIGNATURE_HEADER] });
			if (req.url === "/api/backup/snapshot") {
				res.writeHead(200, {
					"Content-Type": "application/octet-stream",
					"x-dente-snapshot-sha256": snapshotSha,
				});
				res.end(snapshotPayload);
				return;
			}
			if (req.url.startsWith("/api/backup/media-vault/delta")) {
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ nextSeqId: 0, hasMore: false, items: [] }));
				return;
			}
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ ok: true }));
		});

		const legacyDaemon = createWarmLanStandbyDaemon({
			userDataDir,
			primaryServerUrl: baseUrl,
			nodeId: NODE_ID,
			authToken: "legacy-bearer-token-value",
		});
		activeDaemons.push(legacyDaemon);
		const legacyRes = await legacyDaemon.syncOnce();
		assert.equal(legacyRes.ok, true);
		assert.ok(seenHeaders.length >= 4);
		for (const h of seenHeaders) {
			assert.equal(h.auth, "Bearer legacy-bearer-token-value");
			assert.equal(h.sig, undefined);
		}

		// Missing nodeId with hmacSecret must fail closed (never downgrade to Bearer)
		const badDir = makeTempDir("dente-b491-missing-node-");
		const badDaemon = createWarmLanStandbyDaemon({
			userDataDir: badDir,
			primaryServerUrl: baseUrl,
			hmacSecret: HMAC_SECRET,
			authToken: "must-not-fallback",
		});
		activeDaemons.push(badDaemon);
		const failRes = await badDaemon.syncOnce();
		assert.equal(failRes.ok, false);
		assert.match(String(failRes.error), /STANDBY_HMAC_NODE_ID_REQUIRED/);

		// Direct helper sanity check for path+query sensitivity
		const sigA = signStandbyRequest({
			secret: HMAC_SECRET,
			method: "GET",
			pathWithQuery: "/api/backup/media-vault/delta?sinceSeq=0",
			nodeId: NODE_ID,
			timestampSec: 1790000000,
			nonce: "nonce-12345678",
		});
		const sigB = signStandbyRequest({
			secret: HMAC_SECRET,
			method: "GET",
			pathWithQuery: "/api/backup/media-vault/delta?sinceSeq=5",
			nodeId: NODE_ID,
			timestampSec: 1790000000,
			nonce: "nonce-12345678",
		});
		assert.notEqual(sigA[STANDBY_SIGNATURE_HEADER], sigB[STANDBY_SIGNATURE_HEADER]);
	});
});
