import { createHash } from "node:crypto";
import { strict as assert } from "node:assert";
import { Readable } from "node:stream";
import { afterEach, describe, it } from "node:test";
import { WebSocket } from "ws";
import {
	BoundedTtlMap,
	CloudRelayServer,
	createCloudRelayServer,
	createHandshakeProof,
	decodeBinaryFrame,
	encodeBinaryFrame,
	FrameType,
	generateEd25519KeyPair,
	isRouteAllowedForRelay,
	RELAY_CHUNK_SIZE_BYTES,
	streamPayloadsAsBinaryFrames,
	verifyHandshakeProof,
} from "../src/index.js";

function createDeterministicChunkStream(totalBytes: number, chunkSize = 64 * 1024): {
	readonly stream: Readable;
	readonly expectedSha256: string;
} {
	const pattern = Buffer.allocUnsafe(chunkSize);
	for (let i = 0; i < chunkSize; i++) {
		pattern[i] = (i * 31 + 7) & 0xff;
	}

	const hasher = createHash("sha256");
	let remaining = totalBytes;
	const previewRemain = totalBytes;
	let countRemain = previewRemain;
	while (countRemain > 0) {
		const take = Math.min(chunkSize, countRemain);
		hasher.update(take === chunkSize ? pattern : pattern.subarray(0, take));
		countRemain -= take;
	}
	const expectedSha256 = hasher.digest("hex");

	const stream = new Readable({
		read() {
			if (remaining <= 0) {
				this.push(null);
				return;
			}
			const take = Math.min(chunkSize, remaining);
			remaining -= take;
			this.push(take === chunkSize ? pattern : pattern.subarray(0, take));
		},
	});
	return { stream, expectedSha256 };
}

describe("apps/cloud-relay — Ed25519 Auth, BoundedTtlMap & 64 KiB Streaming", () => {
	let server: CloudRelayServer | null = null;
	const openSockets: WebSocket[] = [];

	afterEach(async () => {
		for (const ws of openSockets) {
			if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
				ws.close();
			}
		}
		openSockets.length = 0;
		if (server) {
			await server.stop();
			server = null;
		}
	});

	it("verifies Ed25519 handshake proof and blocks replay, expired timestamps, and forged signatures", () => {
		const keys = generateEd25519KeyPair();
		const otherKeys = generateEd25519KeyPair();
		const seenNonces = new BoundedTtlMap<string, true>({ maxEntries: 100, ttlMs: 60_000 });

		const proof = createHandshakeProof("clinic-alpha", keys.privateKeyPem, "k1");
		const ok = verifyHandshakeProof({
			...proof,
			publicKeyPem: keys.publicKeyPem,
			seenNonces,
		});
		assert.equal(ok.ok, true);

		const replay = verifyHandshakeProof({
			...proof,
			publicKeyPem: keys.publicKeyPem,
			seenNonces,
		});
		assert.equal(replay.ok, false);
		if (!replay.ok) {
			assert.equal(replay.reason, "HANDSHAKE_REPLAY_DETECTED");
		}

		const wrongKey = verifyHandshakeProof({
			...createHandshakeProof("clinic-alpha", otherKeys.privateKeyPem, "k1"),
			publicKeyPem: keys.publicKeyPem,
			seenNonces,
		});
		assert.equal(wrongKey.ok, false);

		const expired = verifyHandshakeProof({
			...createHandshakeProof("clinic-alpha", keys.privateKeyPem, "k1", Date.now() - 10 * 60 * 1000),
			publicKeyPem: keys.publicKeyPem,
			seenNonces,
		});
		assert.equal(expired.ok, false);
		if (!expired.ok) {
			assert.equal(expired.reason, "HANDSHAKE_TIMESTAMP_EXPIRED");
		}
	});

	it("BoundedTtlMap enforces maxEntries capacity and TTL eviction without unbounded RAM growth", async () => {
		const map = new BoundedTtlMap<string, number>({ maxEntries: 3, ttlMs: 40 });
		map.set("a", 1);
		map.set("b", 2);
		map.set("c", 3);
		map.set("d", 4);
		assert.equal(map.size, 3);
		assert.equal(map.get("a"), undefined);
		assert.equal(map.get("d"), 4);

		await new Promise((r) => setTimeout(r, 60));
		assert.equal(map.size, 0);
	});

	it("rejects forbidden tunnel routes and URL query token leaks", async () => {
		assert.equal(isRouteAllowedForRelay("/api/portal/lab-order/abc"), true);
		assert.equal(isRouteAllowedForRelay("/api/whatsapp/webhook"), true);
		assert.equal(isRouteAllowedForRelay("/api/admin/users"), false);
		assert.equal(isRouteAllowedForRelay("/api/portal/mock-storage/x.png"), false);
		assert.equal(isRouteAllowedForRelay("/health/../../api/patients"), false);

		const clinicKeys = generateEd25519KeyPair();
		server = createCloudRelayServer({
			authToken: "relay-bearer-secret",
			clinicPublicKeys: { "clinic-1": clinicKeys.publicKeyPem },
			requireEd25519Signatures: true,
			silentLogs: true,
		});
		const addr = await server.start();

		const badWsStatus = await new Promise<number>((resolve, reject) => {
			const ws = new WebSocket(`ws://${addr.host}:${addr.port}/edge?token=leak`, {
				headers: {
					authorization: "Bearer relay-bearer-secret",
					"x-dente-clinic-id": "clinic-1",
				},
			});
			ws.on("unexpected-response", (_req, res) => {
				resolve(res.statusCode ?? 0);
			});
			ws.on("open", () => {
				ws.close();
				reject(new Error("Expected 401 when token is in query string"));
			});
			ws.on("error", (err) => {
				assert.ok(err instanceof Error);
			});
		});
		assert.equal(badWsStatus, 401);

		const forbiddenRes = await fetch(`http://${addr.host}:${addr.port}/portal/clinic-1/api/admin/users`, {
			signal: AbortSignal.timeout(3000),
		});
		assert.equal(forbiddenRes.status, 403);
	});

	it("streams 50 MiB binary payload through 64 KiB Ed25519 frames with < 15 MiB heap delta and rejects tampered signatures", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const relayKeys = generateEd25519KeyPair();
		const clinicId = "clinic-stream-50mb";

		server = createCloudRelayServer({
			authToken: "stream-secret-token",
			relayPrivateKeyPem: relayKeys.privateKeyPem,
			relayPublicKeyPem: relayKeys.publicKeyPem,
			clinicPublicKeys: { [clinicId]: clinicKeys.publicKeyPem },
			requireEd25519Signatures: true,
			requestTimeoutMs: 30_000,
			silentLogs: true,
		});
		const addr = await server.start();

		const proof = createHandshakeProof(clinicId, clinicKeys.privateKeyPem);
		const ws = new WebSocket(`ws://${addr.host}:${addr.port}/edge`, {
			headers: {
				authorization: "Bearer stream-secret-token",
				"x-dente-clinic-id": clinicId,
				"x-dente-ed25519-key-id": proof.keyId,
				"x-dente-ed25519-timestamp": String(proof.timestampMs),
				"x-dente-ed25519-nonce": proof.nonce,
				"x-dente-ed25519-signature": proof.signatureBase64Url,
			},
		});
		openSockets.push(ws);

		await new Promise<void>((resolve, reject) => {
			ws.once("open", () => resolve());
			ws.once("error", reject);
		});

		const totalBytes = 50 * 1024 * 1024;
		const { stream: sourceStream, expectedSha256 } = createDeterministicChunkStream(
			totalBytes,
			RELAY_CHUNK_SIZE_BYTES,
		);

		let rejectTamper = false;
		ws.on("message", (raw, isBinary) => {
			if (!isBinary) return;
			const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer);
			const decoded = decodeBinaryFrame(buf);
			if (!decoded.ok) return;
			if (decoded.frame.frameType === FrameType.REQ_HEAD) {
				if (rejectTamper) {
					// Send tampered RES_HEAD with altered byte after signing
					const tampered = encodeBinaryFrame({
						frameType: FrameType.RES_HEAD,
						streamId: decoded.frame.streamId,
						seq: 0,
						payload: Buffer.from(
							JSON.stringify({
								id: decoded.frame.streamId,
								statusCode: 200,
								headers: { "content-type": "application/octet-stream" },
								hasBody: false,
							}),
							"utf8",
						),
						privateKey: clinicKeys.privateKeyPem,
					});
					// Corrupt last byte of signature/payload
					tampered[tampered.byteLength - 2] = (tampered[tampered.byteLength - 2] ?? 0) ^ 0xff;
					ws.send(tampered, { binary: true });
					return;
				}
				void streamPayloadsAsBinaryFrames({
					ws,
					streamId: decoded.frame.streamId,
					headFrameType: FrameType.RES_HEAD,
					chunkFrameType: FrameType.RES_CHUNK,
					endFrameType: FrameType.RES_END,
					headPayload: {
						id: decoded.frame.streamId,
						statusCode: 200,
						headers: { "content-type": "application/octet-stream" },
						hasBody: true,
					},
					bodyChunks: sourceStream,
					privateKey: clinicKeys.privateKeyPem,
				});
			}
		});

		const heapBefore = process.memoryUsage().heapUsed;
		const res = await fetch(`http://${addr.host}:${addr.port}/portal/${clinicId}/api/portal/scans/big.dcm`, {
			signal: AbortSignal.timeout(25_000),
		});
		assert.equal(res.status, 200);
		assert.ok(res.body);

		const rxHasher = createHash("sha256");
		let receivedBytes = 0;
		let peakHeapDelta = 0;
		const reader = res.body.getReader();
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			rxHasher.update(value);
			receivedBytes += value.byteLength;
			const delta = process.memoryUsage().heapUsed - heapBefore;
			if (delta > peakHeapDelta) peakHeapDelta = delta;
		}
		const finalHeapDeltaMb = peakHeapDelta / (1024 * 1024);

		assert.equal(receivedBytes, totalBytes);
		assert.equal(rxHasher.digest("hex"), expectedSha256);
		assert.ok(
			finalHeapDeltaMb < 15,
			`Expected peak V8 heap delta < 15 MiB for 50 MiB stream, got ${finalHeapDeltaMb.toFixed(2)} MiB`,
		);

		// Verify tampered Ed25519 frame signature fails closed with 401
		rejectTamper = true;
		const tamperedRes = await fetch(`http://${addr.host}:${addr.port}/portal/${clinicId}/api/portal/scans/bad.dcm`, {
			signal: AbortSignal.timeout(5_000),
		});
		assert.equal(tamperedRes.status, 401);
	});
});
