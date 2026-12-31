import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { buildCanonicalLeaseSigningPayload } from "../src/branchCacheLeaseDaemon.cjs";
import { createBranchCacheNodeDaemon } from "../src/daemons/branchCacheNodeDaemon.cjs";
import {
	computeBackoffDelayMs,
	createWarmLanStandbyDaemon,
	verifySnapshotEd25519Signature,
} from "../src/daemons/warmLanStandbyDaemon.cjs";
import { ElectronResourceLeaseArbitrator } from "../src/resourceLeaseArbitrator.cjs";

const tempDirs = [];
const activeServers = [];
const activeDaemons = [];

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
	return {
		server,
		baseUrl: `http://127.0.0.1:${addr.port}`,
	};
}

afterEach(async () => {
	while (activeDaemons.length > 0) {
		const d = activeDaemons.pop();
		try {
			d.stop();
		} catch (err) {
			process.stderr.write(`Test daemon cleanup warn: ${err?.message || String(err)}\n`);
		}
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

describe("H-67 Electron Daemons: WarmLanStandbyDaemon & BranchCacheNodeDaemon", () => {
	it("1. WarmLanStandbyDaemon pulls Ed25519-signed DENTETB2 + DENTEMV1 over real HTTP, sends heartbeat, rejects forged signature, and promotes with epoch+=1", async () => {
		const userDataDir = makeTempDir("dente-h67-standby-");
		const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
		const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();

		const snapshotPayload = Buffer.concat([
			Buffer.from("DENTETB2\x00\x01"),
			crypto.randomBytes(4096),
		]);
		const snapshotSha = crypto.createHash("sha256").update(snapshotPayload).digest("hex");
		const validSigB64 = crypto.sign(null, Buffer.from(snapshotSha, "utf8"), privateKey).toString("base64");

		const mediaChunk = Buffer.from("DENTEMV1-scout-cbct-preview-123");
		const mediaSha = crypto.createHash("sha256").update(mediaChunk).digest("hex");

		let serveTamperedSig = false;
		let heartbeatReturn409 = false;
		const callOrder = [];
		const receivedRegisters = [];
		const receivedHeartbeats = [];
		const receivedPromotes = [];

		const { baseUrl } = await startTestHttpServer(async (req, res) => {
			const url = new URL(req.url, "http://127.0.0.1");
			const chunks = [];
			for await (const chunk of req) chunks.push(chunk);
			const rawBody = Buffer.concat(chunks).toString("utf8");

			if (req.method === "GET" && url.pathname === "/api/backup/snapshot") {
				res.writeHead(200, {
					"Content-Type": "application/octet-stream",
					"x-dente-snapshot-sha256": snapshotSha,
					"x-dente-snapshot-signature": serveTamperedSig
						? Buffer.from("tampered-signature-bytes").toString("base64")
						: validSigB64,
					"x-dente-fencing-epoch": "1",
					"x-dente-db-change-log-seq-id": "55",
				});
				res.end(snapshotPayload);
				return;
			}
			if (req.method === "GET" && url.pathname === "/api/backup/media-vault/delta") {
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(
					JSON.stringify({
						nextSeqId: 88,
						nextMediaVaultMtimeMs: 88,
						currentDbChangeLogSeqId: 55,
						items: [{ sha256: mediaSha }],
					}),
				);
				return;
			}
			if (req.method === "GET" && url.pathname === `/api/backup/media-vault/chunks/${mediaSha}`) {
				res.writeHead(200, { "Content-Type": "application/octet-stream" });
				res.end(mediaChunk);
				return;
			}
			if (req.method === "POST" && url.pathname === "/api/network/lan-standby/register") {
				const parsed = rawBody ? JSON.parse(rawBody) : {};
				callOrder.push("register");
				receivedRegisters.push(parsed);
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ ok: true, fencingEpoch: 1 }));
				return;
			}
			if (req.method === "POST" && url.pathname === "/api/network/lan-standby/heartbeat") {
				const parsed = rawBody ? JSON.parse(rawBody) : {};
				callOrder.push("heartbeat");
				receivedHeartbeats.push({
					auth: req.headers.authorization,
					idempotencyKey: req.headers["idempotency-key"],
					body: parsed,
				});
				if (heartbeatReturn409) {
					res.writeHead(409, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ ok: false, error: "FENCING_EPOCH_STALE" }));
					return;
				}
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ ok: true, fencingEpoch: 1 }));
				return;
			}
			if (req.method === "POST" && url.pathname === "/api/network/lan-standby/promote") {
				const parsed = rawBody ? JSON.parse(rawBody) : {};
				receivedPromotes.push(parsed);
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ ok: true, newFencingEpoch: 2 }));
				return;
			}
			res.writeHead(404);
			res.end();
		});

		// Verify pure Ed25519 helper boundary cases
		assert.equal(
			verifySnapshotEd25519Signature({ sha256: snapshotSha, signatureB64: validSigB64, publicKeyPem }).valid,
			true,
		);
		assert.equal(
			verifySnapshotEd25519Signature({ sha256: "bad", signatureB64: validSigB64, publicKeyPem }).valid,
			false,
		);

		let resolveSecondCycle = null;
		const secondCycleBarrier = new Promise((resolve) => {
			resolveSecondCycle = resolve;
		});

		const daemon = createWarmLanStandbyDaemon({
			userDataDir,
			primaryServerUrl: baseUrl,
			nodeId: "pc-standby-cab2",
			authToken: "staff-token-h67",
			snapshotPublicKeyPem: publicKeyPem,
			resourceArbitrator: new ElectronResourceLeaseArbitrator(512),
			allowShortIntervalForTest: true,
			intervalMs: 40,
			minBackoffMs: 40,
			maxBackoffMs: 320,
			onCycleComplete: (cycleRes) => {
				if (cycleRes?.ok && receivedHeartbeats.length >= 2 && resolveSecondCycle) {
					const fn = resolveSecondCycle;
					resolveSecondCycle = null;
					fn(cycleRes);
				}
			},
		});
		activeDaemons.push(daemon);

		// Valid signed sync registers before heartbeat and separates DB seqId from media mtimeMs
		const okRes = await daemon.syncOnce();
		assert.equal(okRes.ok, true);
		assert.equal(okRes.snapshotSha256, snapshotSha);
		assert.equal(okRes.mediaChunksSynced, 1);
		assert.equal(okRes.lastSeqId, 55);
		assert.equal(okRes.lastDbChangeLogSeqId, 55);
		assert.equal(okRes.lastMediaVaultMtimeMs, 88);
		assert.equal(okRes.heartbeat.ok, true);
		assert.deepEqual(callOrder.slice(0, 2), ["register", "heartbeat"]);
		assert.equal(receivedRegisters.length, 1);
		assert.equal(receivedRegisters[0].role, "warm_standby");
		assert.equal(receivedHeartbeats.length, 1);
		assert.equal(receivedHeartbeats[0].body.lastSyncedSeqId, 55);
		assert.equal(receivedHeartbeats[0].body.lastMediaVaultMtimeMs, 88);
		assert.equal(receivedHeartbeats[0].auth, "Bearer staff-token-h67");
		assert.ok(receivedHeartbeats[0].idempotencyKey);
		assert.equal(fs.existsSync(okRes.status.lastSnapshotPath), true);

		// Tampered signature MUST fail without overwriting the clean snapshot on disk
		serveTamperedSig = true;
		const badSigRes = await daemon.syncOnce();
		assert.equal(badSigRes.ok, false);
		assert.equal(badSigRes.code, "SNAPSHOT_SIGNATURE_INVALID");
		assert.ok(badSigRes.nextRetryDelayMs >= 30);
		assert.equal(fs.readFileSync(okRes.status.lastSnapshotPath).equals(snapshotPayload), true);

		// Exponential backoff growth check
		const d1 = computeBackoffDelayMs({ consecutiveFailures: 1, minBackoffMs: 100, maxBackoffMs: 1000, jitterRatio: 0 });
		const d2 = computeBackoffDelayMs({ consecutiveFailures: 2, minBackoffMs: 100, maxBackoffMs: 1000, jitterRatio: 0 });
		const d4 = computeBackoffDelayMs({ consecutiveFailures: 4, minBackoffMs: 100, maxBackoffMs: 1000, jitterRatio: 0 });
		assert.equal(d1, 100);
		assert.equal(d2, 200);
		assert.equal(d4, 800);

		// Periodic start/stop cycle runs and stops cleanly via deterministic cycle barrier
		serveTamperedSig = false;
		daemon.start();
		let barrierTimeout = null;
		const completedCycle = await Promise.race([
			secondCycleBarrier,
			new Promise((_, reject) => {
				barrierTimeout = setTimeout(() => {
					reject(new Error(`Timed out waiting for periodic WarmLanStandbyDaemon heartbeat (count=${receivedHeartbeats.length})`));
				}, 5000);
			}),
		]);
		if (barrierTimeout) clearTimeout(barrierTimeout);
		assert.equal(completedCycle.ok, true);
		daemon.stop();
		assert.equal(daemon.getStatus().running, false);
		assert.ok(receivedHeartbeats.length >= 2);

		// Promote increments fencingEpoch 1 -> 2 and notifies cluster promote endpoint
		const promoteRes = await daemon.promoteToMainHost({
			reason: "primary_pc_failure",
			clusterApiUrl: baseUrl,
		});
		assert.equal(promoteRes.ok, true);
		assert.equal(promoteRes.fencingEpoch, 2);
		assert.equal(receivedPromotes.length, 1);
		assert.equal(receivedPromotes[0].standbyNodeId, "pc-standby-cab2");
		assert.equal(receivedPromotes[0].expectedFencingEpoch, 1);

		// Separate standby instance receiving 409 FENCING_EPOCH_STALE must fence itself
		const staleDir = makeTempDir("dente-h67-fenced-");
		const fencedDaemon = createWarmLanStandbyDaemon({
			userDataDir: staleDir,
			primaryServerUrl: baseUrl,
			nodeId: "pc-old-primary",
			authToken: "staff-token-h67",
			snapshotPublicKeyPem: publicKeyPem,
		});
		activeDaemons.push(fencedDaemon);
		heartbeatReturn409 = true;
		const fencedSync = await fencedDaemon.syncOnce();
		assert.equal(fencedSync.heartbeat.fenced, true);
		assert.equal(fencedDaemon.getStatus().roleStatus, "fenced_split_brain");
		assert.equal(fencedDaemon.getStatus().fencedByCluster, true);
	});

	it("2. BranchCacheNodeDaemon replicates paginated sync_change_log via sinceSeq, deletes tombstones, monitors 0334 lease TTL, and handles 410 full-snapshot reset", async () => {
		const userDataDir = makeTempDir("dente-h67-branch-");
		const { privateKey: leasePrivKey, publicKey: leasePubKey } = crypto.generateKeyPairSync("ed25519");
		const leasePublicKeyPem = leasePubKey.export({ type: "spki", format: "pem" }).toString();
		const cacheEncryptionKey = crypto.randomBytes(32);
		let leaseCallCount = 0;
		let return410Once = false;
		let nextExpiresAtIso = new Date(Date.now() + 10 * 60_000).toISOString(); // within 30m warning threshold!
		const ttlAlerts = [];
		const pullQueries = [];

		const { baseUrl } = await startTestHttpServer(async (req, res) => {
			const url = new URL(req.url, "http://127.0.0.1");
			const chunks = [];
			for await (const chunk of req) chunks.push(chunk);
			const rawBody = Buffer.concat(chunks).toString("utf8");

			if (req.method === "GET" && url.pathname === "/api/sync/pull") {
				const sinceSeq = url.searchParams.get("sinceSeq") || "0";
				const cursor = url.searchParams.get("cursor") || "";
				pullQueries.push({ sinceSeq, cursor });

				if (return410Once) {
					return410Once = false;
					res.writeHead(410, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ error: "CursorPruned" }));
					return;
				}

				if (!cursor && sinceSeq === "0") {
					// Page 1 of 2
					res.writeHead(200, { "Content-Type": "application/json" });
					res.end(
						JSON.stringify({
							nextCursor: "seq:v2:page2",
							nextSeqId: 10,
							latestSeqId: 25,
							hasMore: true,
							patients: [
								{ id: "pat-1", fullName: "Иванов И.И." },
								{ id: "pat-2", fullName: "Петрова А.С." },
							],
							tombstones: [],
						}),
					);
					return;
				}

				if (cursor === "seq:v2:page2") {
					// Page 2 of 2: adds visit + deletes pat-2 via tombstone
					res.writeHead(200, { "Content-Type": "application/json" });
					res.end(
						JSON.stringify({
							nextCursor: null,
							nextSeqId: 25,
							latestSeqId: 25,
							hasMore: false,
							visits: [{ id: "vis-1", patientId: "pat-1", status: "signed" }],
							tombstones: [{ entityKind: "patient", entityId: "pat-2" }],
						}),
					);
					return;
				}

				// Subsequent delta pull from sinceSeq=25
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(
					JSON.stringify({
						nextCursor: null,
						nextSeqId: 30,
						latestSeqId: 30,
						hasMore: false,
						patients: [{ id: "pat-3", fullName: "Сидоров К.В." }],
						tombstones: [],
					}),
				);
				return;
			}

			if (req.method === "POST" && url.pathname === "/api/sync/branch-lease/refresh") {
				const parsed = rawBody ? JSON.parse(rawBody) : {};
				leaseCallCount += 1;
				const leaseBase = {
					leaseId: `lease-0334-${leaseCallCount}`,
					leaseEpoch: leaseCallCount,
					organizationId: "org-h67-1",
					clinicId: parsed.clinicId,
					deviceId: parsed.deviceId,
					legalInn: "7701234567",
					issuedAtIso: new Date().toISOString(),
					expiresAtIso: nextExpiresAtIso,
					maxOfflineReceipts: 50,
					escrowReserves: [
						{
							walletSourceType: "family_group",
							walletId: "fam-1",
							sourceLegalInn: "7701234567",
							reservedKopecks: 200_000,
							spentOfflineKopecks: 0,
						},
					],
				};
				const canonicalPayload = buildCanonicalLeaseSigningPayload(leaseBase);
				const signatureEd25519 = crypto
					.sign(null, Buffer.from(canonicalPayload, "utf8"), leasePrivKey)
					.toString("base64");
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(
					JSON.stringify({
						canonicalPayload,
						lease: {
							...leaseBase,
							expiresAt: nextExpiresAtIso,
							signatureEd25519,
						},
					}),
				);
				return;
			}

			if (req.method === "POST" && url.pathname === "/api/sync/branch-lease/settle") {
				const parsed = rawBody ? JSON.parse(rawBody) : {};
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ ok: true, settled: parsed.mutations?.length || 0 }));
				return;
			}

			res.writeHead(404);
			res.end();
		});

		const nodeDaemon = createBranchCacheNodeDaemon({
			userDataDir,
			cloudApiBaseUrl: baseUrl,
			clinicId: "clinic-branch-1",
			deviceId: "branch-node-01",
			legalInn: "7701234567",
			authToken: "staff-token-branch",
			leasePublicKeyPem,
			cacheEncryptionKey,
			leaseWarningThresholdMs: 30 * 60_000,
			allowShortIntervalForTest: true,
			pullIntervalMs: 80,
			onLeaseTtlAlert: (alert) => ttlAlerts.push(alert),
		});
		activeDaemons.push(nodeDaemon);

		// Tick 1: no_lease triggers refresh (getting 10-min lease -> expiring_soon) + paginated sync pull 0 -> 25
		const tick1 = await nodeDaemon.syncTick();
		assert.equal(tick1.ok, true);
		assert.equal(tick1.pullResult.pagesFetched, 2);
		assert.equal(tick1.pullResult.lastSyncedSeqId, 25);
		assert.equal(nodeDaemon.getCachedEntity("patient", "pat-1")?.fullName, "Иванов И.И.");
		assert.equal(nodeDaemon.getCachedEntity("patient", "pat-2"), null, "Tombstoned pat-2 must be deleted from cache");
		assert.equal(nodeDaemon.getCachedEntity("visit", "vis-1")?.status, "signed");
		assert.equal(tick1.ttlAlert.leaseHealth, "expiring_soon");
		assert.ok(ttlAlerts.some((a) => a.leaseHealth === "no_lease"));
		assert.ok(ttlAlerts.some((a) => a.leaseHealth === "expiring_soon"));

		// Offline escrow reuse from branchCacheLeaseDaemon: Cross-INN blocked, valid spend allowed
		const crossInn = nodeDaemon.consumeOfflineEscrow({
			walletSourceType: "family_group",
			walletId: "fam-1",
			sourceLegalInn: "7809999999",
			amountKopecks: 50_000,
			clientMutationId: "mut-cross-1",
		});
		assert.equal(crossInn.ok, false);
		assert.equal(crossInn.code, "CROSS_INN_ESCROW_FORBIDDEN");

		const validSpend = nodeDaemon.consumeOfflineEscrow({
			walletSourceType: "family_group",
			walletId: "fam-1",
			sourceLegalInn: "7701234567",
			amountKopecks: 50_000,
			clientMutationId: "mut-valid-1",
		});
		assert.equal(validSpend.ok, true);

		// Tick 2 with fresh 6-hour lease: settles pending offline escrow + refreshes lease + pulls sinceSeq=25 -> 30
		nextExpiresAtIso = new Date(Date.now() + 6 * 3600_000).toISOString();
		const tick2 = await nodeDaemon.syncTick();
		assert.equal(tick2.ok, true);
		assert.equal(tick2.leaseSyncResult.settleResult.settledCount, 1);
		assert.equal(tick2.ttlAlert.leaseHealth, "healthy");
		assert.equal(nodeDaemon.getCachedEntity("patient", "pat-3")?.fullName, "Сидоров К.В.");
		assert.equal(nodeDaemon.getStatus().replication.lastSyncedSeqId, 30);
		assert.equal(pullQueries.some((q) => q.sinceSeq === "25"), true);

		// 410 Cursor Pruned triggers full-snapshot reset to cursor 0
		return410Once = true;
		const prunedRes = await nodeDaemon.pullDeltaOnce();
		assert.equal(prunedRes.ok, false);
		assert.equal(prunedRes.code, "FULL_SNAPSHOT_REQUIRED");
		assert.equal(nodeDaemon.getStatus().replication.requiresFullSnapshot, true);
		assert.equal(nodeDaemon.getStatus().replication.lastSyncedSeqId, 0);

		// Next pull recovers full snapshot from seq 0 -> 25 and clears requiresFullSnapshot
		const recoverRes = await nodeDaemon.pullDeltaOnce();
		assert.equal(recoverRes.ok, true);
		assert.equal(recoverRes.lastSyncedSeqId, 25);
		assert.equal(nodeDaemon.getStatus().replication.requiresFullSnapshot, false);
	});

	it("3. WarmLanStandbyDaemon paginates DENTEMV1 delta hasMore across 2 pages, breaks on stalled cursor, and enforces maxDeltaPages cap", async () => {
		const userDataDir = makeTempDir("dente-b78-hasmore-");
		const snapshotPayload = Buffer.concat([
			Buffer.from("DENTETB2\x00\x01"),
			crypto.randomBytes(512),
		]);
		const snapshotSha = crypto.createHash("sha256").update(snapshotPayload).digest("hex");
		const chunk1 = Buffer.from("DENTEMV1-page1-chunk-aaa");
		const chunk2 = Buffer.from("DENTEMV1-page2-chunk-bbb");
		const chunk3 = Buffer.from("DENTEMV1-page3-chunk-ccc");
		const sha1 = crypto.createHash("sha256").update(chunk1).digest("hex");
		const sha2 = crypto.createHash("sha256").update(chunk2).digest("hex");
		const sha3 = crypto.createHash("sha256").update(chunk3).digest("hex");
		const chunkMap = new Map([
			[sha1, chunk1],
			[sha2, chunk2],
			[sha3, chunk3],
		]);

		let mode = "two_pages";
		const deltaRequests = [];

		const { baseUrl } = await startTestHttpServer((req, res) => {
			const url = new URL(req.url, "http://127.0.0.1");
			if (req.method === "GET" && url.pathname === "/api/backup/snapshot") {
				res.writeHead(200, {
					"Content-Type": "application/octet-stream",
					"x-dente-snapshot-sha256": snapshotSha,
					"x-dente-fencing-epoch": "1",
				});
				res.end(snapshotPayload);
				return;
			}
			if (req.method === "GET" && url.pathname === "/api/backup/media-vault/delta") {
				const sinceSeq = Number(url.searchParams.get("sinceSeq") || "0");
				const limit = url.searchParams.get("limit");
				deltaRequests.push({ sinceSeq, limit });
				res.writeHead(200, { "Content-Type": "application/json" });
				if (mode === "two_pages") {
					if (sinceSeq === 0) {
						res.end(JSON.stringify({
							nextSeqId: 10,
							hasMore: true,
							items: [{ sha256: sha1, downloadUrl: `/api/backup/media-vault/chunks/${sha1}` }],
						}));
						return;
					}
					res.end(JSON.stringify({
						nextSeqId: 25,
						hasMore: false,
						items: [{ sha256: sha2, downloadUrl: `/api/backup/media-vault/chunks/${sha2}` }],
					}));
					return;
				}
				if (mode === "stalled") {
					res.end(JSON.stringify({
						nextSeqId: sinceSeq,
						hasMore: true,
						items: [],
					}));
					return;
				}
				// infinite_growth
				res.end(JSON.stringify({
					nextSeqId: sinceSeq + 10,
					hasMore: true,
					items: [],
				}));
				return;
			}
			if (req.method === "GET" && url.pathname.startsWith("/api/backup/media-vault/chunks/")) {
				const sha = url.pathname.split("/").pop();
				const payload = chunkMap.get(sha);
				if (!payload) {
					res.writeHead(404);
					res.end();
					return;
				}
				res.writeHead(200, {
					"Content-Type": "application/octet-stream",
					"x-dente-media-sha256": sha,
					"x-dente-media-blob-sha256": sha,
				});
				res.end(payload);
				return;
			}
			res.writeHead(404);
			res.end();
		});

		const daemon = createWarmLanStandbyDaemon({
			userDataDir,
			primaryServerUrl: baseUrl,
			authToken: "staff-token-b78",
			reportHeartbeat: false,
			maxDeltaPages: 2,
		});
		activeDaemons.push(daemon);

		// A) 2 pages with hasMore: true -> false preserves limit query parameter
		const resTwo = await daemon.syncOnce({
			mediaDeltaEndpoint: "/api/backup/media-vault/delta?sinceSeq=0&limit=1",
		});
		assert.equal(resTwo.ok, true);
		assert.equal(resTwo.mediaChunksSynced, 2);
		assert.equal(resTwo.lastSeqId, 0);
		assert.equal(resTwo.lastMediaVaultMtimeMs, 25);
		assert.equal(resTwo.deltaPagesFetched, 2);
		assert.equal(resTwo.deltaHasMore, false);
		assert.deepEqual(deltaRequests, [
			{ sinceSeq: 0, limit: "1" },
			{ sinceSeq: 10, limit: "1" },
		]);

		// B) Stalled cursor (hasMore: true without advancing nextSeqId) must break after 1 page
		deltaRequests.length = 0;
		mode = "stalled";
		const resStalled = await daemon.syncOnce();
		assert.equal(resStalled.ok, true);
		assert.equal(resStalled.deltaPagesFetched, 1);
		assert.equal(resStalled.deltaHasMore, true);
		assert.equal(resStalled.lastSeqId, 0);
		assert.equal(resStalled.lastMediaVaultMtimeMs, 25);
		assert.equal(deltaRequests.length, 1);

		// C) Perpetual hasMore: true must stop strictly at maxDeltaPages (2)
		deltaRequests.length = 0;
		mode = "infinite_growth";
		const resCapped = await daemon.syncOnce();
		assert.equal(resCapped.ok, true);
		assert.equal(resCapped.deltaPagesFetched, 2);
		assert.equal(resCapped.deltaHasMore, true);
		assert.equal(resCapped.lastSeqId, 0);
		assert.equal(resCapped.lastMediaVaultMtimeMs, 45);
		assert.equal(deltaRequests.length, 2);
	});
});
