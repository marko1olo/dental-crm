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
			controlPlaneEnabled: false,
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
			controlPlaneEnabled: false,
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

		rejectTamper = true;
		const tamperedRes = await fetch(`http://${addr.host}:${addr.port}/portal/${clinicId}/api/portal/scans/bad.dcm`, {
			signal: AbortSignal.timeout(5_000),
		});
		assert.equal(tamperedRes.status, 401);
	});

	it("allows V3-B5 public/webhook allowlist routes and denies restricted staff routes unless remoteStaffAccess+Ed25519+Auth+2FA are present", async () => {
		const allowedPaths = [
			"/api/photo-bridge/session/123",
			"/api/portal/dente-smile/manifest.webmanifest",
			"/api/portal/push/subscribe",
			"/api/public/implant-passport/abc",
			"/api/public/consents/sign",
			"/api/public/budget/view",
			"/api/warranty/verify/w-1",
			"/api/installments/calc",
			"/api/p/short-token",
			"/api/lab-exchange/partner/orders",
			"/api/webhooks/booking/prodoctorov",
			"/api/webhooks/telegram",
			"/api/webhooks/max",
			"/api/webhooks/vk",
			"/api/webhooks/whatsapp",
			"/api/webhooks/sbp",
			"/api/webhooks/sber",
		];
		for (const p of allowedPaths) {
			assert.equal(isRouteAllowedForRelay(p), true, `Expected allowed route: ${p}`);
		}

		const deniedPaths = [
			"/api/system/health-internal",
			"/api/settings/v2/secrets",
			"/api/fleet/heartbeat",
			"/api/accounting/payroll",
			"/api/analytics/fraud-audit/list",
			"/api/portal/mock-storage/x.png",
		];
		for (const p of deniedPaths) {
			assert.equal(isRouteAllowedForRelay(p), false, `Expected denied route by default: ${p}`);
		}

		const clinicKeys = generateEd25519KeyPair();
		const relayKeys = generateEd25519KeyPair();
		const clinicId = "clinic-staff-gate";

		server = createCloudRelayServer({
			controlPlaneEnabled: false,
			authToken: "staff-relay-token",
			relayPrivateKeyPem: relayKeys.privateKeyPem,
			relayPublicKeyPem: relayKeys.publicKeyPem,
			clinicPublicKeys: { [clinicId]: clinicKeys.publicKeyPem },
			remoteStaffAccessClinics: { [clinicId]: true },
			requireEd25519Signatures: true,
			silentLogs: true,
		});
		const addr = await server.start();

		const proof = createHandshakeProof(clinicId, clinicKeys.privateKeyPem);
		const ws = new WebSocket(`ws://${addr.host}:${addr.port}/edge`, {
			headers: {
				authorization: "Bearer staff-relay-token",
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

		ws.on("message", (raw, isBinary) => {
			if (!isBinary) return;
			const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer);
			const decoded = decodeBinaryFrame(buf);
			if (!decoded.ok || decoded.frame.frameType !== FrameType.REQ_HEAD) return;
			const parsedHead: unknown = JSON.parse(decoded.frame.payload.toString("utf8"));
			const forwardedUrl =
				typeof parsedHead === "object" &&
				parsedHead !== null &&
				"url" in parsedHead &&
				typeof parsedHead.url === "string"
					? parsedHead.url
					: null;
			const bodyBuf = Buffer.from(
				JSON.stringify({ ok: true, forwardedUrl }),
				"utf8",
			);
			void streamPayloadsAsBinaryFrames({
				ws,
				streamId: decoded.frame.streamId,
				headFrameType: FrameType.RES_HEAD,
				chunkFrameType: FrameType.RES_CHUNK,
				endFrameType: FrameType.RES_END,
				headPayload: {
					id: decoded.frame.streamId,
					statusCode: 200,
					headers: { "content-type": "application/json" },
					hasBody: true,
				},
				bodyChunks: Readable.from([bodyBuf]),
				privateKey: clinicKeys.privateKeyPem,
			});
		});

		const missingAuthRes = await fetch(`http://${addr.host}:${addr.port}/portal/${clinicId}/api/fleet/heartbeat`, {
			signal: AbortSignal.timeout(3000),
		});
		assert.equal(missingAuthRes.status, 401);

		const missing2FaRes = await fetch(`http://${addr.host}:${addr.port}/portal/${clinicId}/api/accounting/ledger`, {
			headers: { authorization: "Bearer staff-jwt" },
			signal: AbortSignal.timeout(3000),
		});
		assert.equal(missing2FaRes.status, 401);

		const okStaffRes = await fetch(`http://${addr.host}:${addr.port}/portal/${clinicId}/api/analytics/fraud-audit/logs`, {
			headers: {
				authorization: "Bearer staff-jwt",
				"x-dente-2fa-code": "123456",
			},
			signal: AbortSignal.timeout(3000),
		});
		assert.equal(okStaffRes.status, 200);
		const okJson: unknown = await okStaffRes.json();
		assert.ok(typeof okJson === "object" && okJson !== null);
		if ("ok" in okJson && "forwardedUrl" in okJson) {
			assert.equal(okJson.ok, true);
			assert.equal(okJson.forwardedUrl, "/api/analytics/fraud-audit/logs");
		} else {
			assert.fail("Expected ok and forwardedUrl in staff relay response");
		}

		const bookingWebhookRes = await fetch(
			`http://${addr.host}:${addr.port}/webhooks/${clinicId}/booking/prodoctorov`,
			{ signal: AbortSignal.timeout(3000) },
		);
		assert.equal(bookingWebhookRes.status, 200);
		const bookingJson: unknown = await bookingWebhookRes.json();
		assert.ok(typeof bookingJson === "object" && bookingJson !== null && "forwardedUrl" in bookingJson);
		assert.equal(bookingJson.forwardedUrl, "/api/webhooks/booking/prodoctorov");

		// Default-disabled clinic denies restricted route with 403 even with auth + 2FA
		const disabledClinicRes = await fetch(
			`http://${addr.host}:${addr.port}/portal/clinic-unregistered/api/settings/v2`,
			{
				headers: {
					authorization: "Bearer staff-jwt",
					"x-dente-2fa-code": "123456",
				},
				signal: AbortSignal.timeout(3000),
			},
		);
		assert.equal(disabledClinicRes.status, 403);
	});

	it("allows /api/photo-bridge/* public mobile QR session and transport-info routes through Cloud Relay", () => {
		assert.equal(isRouteAllowedForRelay("/api/photo-bridge/transport-info"), true);
		assert.equal(isRouteAllowedForRelay("/api/photo-bridge/session/abc123"), true);
		assert.equal(isRouteAllowedForRelay("/api/photo-bridge/upload/abc123"), true);
		assert.equal(isRouteAllowedForRelay("/api/photo-bridge/presign-put"), true);
	});

	it("handles WebSocket backpressure cleanly across slow consumers, mid-stream abort, WS disconnect, and concurrent streams", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const relayKeys = generateEd25519KeyPair();
		const clinicId = "clinic-backpressure";

		server = createCloudRelayServer({
			controlPlaneEnabled: false,
			authToken: "bp-secret-token",
			relayPrivateKeyPem: relayKeys.privateKeyPem,
			relayPublicKeyPem: relayKeys.publicKeyPem,
			clinicPublicKeys: { [clinicId]: clinicKeys.publicKeyPem },
			requireEd25519Signatures: true,
			requestTimeoutMs: 15_000,
			silentLogs: true,
		});
		const addr = await server.start();

		const connectEdge = async (): Promise<WebSocket> => {
			const proof = createHandshakeProof(clinicId, clinicKeys.privateKeyPem);
			const edgeWs = new WebSocket(`ws://${addr.host}:${addr.port}/edge`, {
				headers: {
					authorization: "Bearer bp-secret-token",
					"x-dente-clinic-id": clinicId,
					"x-dente-ed25519-key-id": proof.keyId,
					"x-dente-ed25519-timestamp": String(proof.timestampMs),
					"x-dente-ed25519-nonce": proof.nonce,
					"x-dente-ed25519-signature": proof.signatureBase64Url,
				},
			});
			openSockets.push(edgeWs);
			await new Promise<void>((resolve, reject) => {
				edgeWs.once("open", () => resolve());
				edgeWs.once("error", reject);
			});
			return edgeWs;
		};

		const ws = await connectEdge();
		const registeredConn = server.getRegistry().clinics.get(clinicId);
		assert.ok(registeredConn, "Edge clinic connection must be registered");

		let pauseCalls = 0;
		let resumeCalls = 0;
		const origPause = registeredConn.ws.pause.bind(registeredConn.ws);
		const origResume = registeredConn.ws.resume.bind(registeredConn.ws);
		registeredConn.ws.pause = () => {
			pauseCalls++;
			origPause();
		};
		registeredConn.ws.resume = () => {
			resumeCalls++;
			origResume();
		};

		let mode: "slow-2mb" | "abort-mid" | "small-check" | "concurrent" = "slow-2mb";
		const twoMb = 2 * 1024 * 1024;
		const twoMbMeta = createDeterministicChunkStream(twoMb, RELAY_CHUNK_SIZE_BYTES);
		const smallPayload = Buffer.alloc(128 * 1024, 0xab);
		const smallSha = createHash("sha256").update(smallPayload).digest("hex");

		let streamCounter = 0;
		ws.on("message", (raw, isBinary) => {
			if (!isBinary) return;
			const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer);
			const decoded = decodeBinaryFrame(buf);
			if (!decoded.ok || decoded.frame.frameType !== FrameType.REQ_HEAD) return;
			const streamId = decoded.frame.streamId;

			if (mode === "slow-2mb") {
				const { stream } = createDeterministicChunkStream(twoMb, RELAY_CHUNK_SIZE_BYTES);
				void streamPayloadsAsBinaryFrames({
					ws,
					streamId,
					headFrameType: FrameType.RES_HEAD,
					chunkFrameType: FrameType.RES_CHUNK,
					endFrameType: FrameType.RES_END,
					headPayload: {
						id: streamId,
						statusCode: 200,
						headers: { "content-type": "application/octet-stream" },
						hasBody: true,
					},
					bodyChunks: stream,
					privateKey: clinicKeys.privateKeyPem,
				});
				return;
			}

			if (mode === "abort-mid") {
				const { stream } = createDeterministicChunkStream(4 * 1024 * 1024, RELAY_CHUNK_SIZE_BYTES);
				void streamPayloadsAsBinaryFrames({
					ws,
					streamId,
					headFrameType: FrameType.RES_HEAD,
					chunkFrameType: FrameType.RES_CHUNK,
					endFrameType: FrameType.RES_END,
					headPayload: {
						id: streamId,
						statusCode: 200,
						headers: { "content-type": "application/octet-stream" },
						hasBody: true,
					},
					bodyChunks: stream,
					privateKey: clinicKeys.privateKeyPem,
				}).catch(() => {
					// Expected when downstream aborts mid-stream
				});
				return;
			}

			if (mode === "small-check") {
				void streamPayloadsAsBinaryFrames({
					ws,
					streamId,
					headFrameType: FrameType.RES_HEAD,
					chunkFrameType: FrameType.RES_CHUNK,
					endFrameType: FrameType.RES_END,
					headPayload: {
						id: streamId,
						statusCode: 200,
						headers: { "content-type": "application/octet-stream" },
						hasBody: true,
					},
					bodyChunks: Readable.from([smallPayload]),
					privateKey: clinicKeys.privateKeyPem,
				});
				return;
			}

			if (mode === "concurrent") {
				streamCounter++;
				const { stream } = createDeterministicChunkStream(
					1024 * 1024 + streamCounter * RELAY_CHUNK_SIZE_BYTES,
					RELAY_CHUNK_SIZE_BYTES,
				);
				void streamPayloadsAsBinaryFrames({
					ws,
					streamId,
					headFrameType: FrameType.RES_HEAD,
					chunkFrameType: FrameType.RES_CHUNK,
					endFrameType: FrameType.RES_END,
					headPayload: {
						id: streamId,
						statusCode: 200,
						headers: { "content-type": "application/octet-stream" },
						hasBody: true,
					},
					bodyChunks: stream,
					privateKey: clinicKeys.privateKeyPem,
				});
			}
		});

		// 1. Slow consumer over 2 MiB: must trigger pause/resume, zero byte corruption, clean pendingStreams
		const slowRes = await fetch(`http://${addr.host}:${addr.port}/portal/${clinicId}/api/portal/scans/slow.dcm`, {
			signal: AbortSignal.timeout(10_000),
		});
		assert.equal(slowRes.status, 200);
		assert.ok(slowRes.body);
		const slowReader = slowRes.body.getReader();
		const slowHasher = createHash("sha256");
		let slowBytes = 0;
		let readSteps = 0;
		while (true) {
			const { done, value } = await slowReader.read();
			if (done) break;
			slowHasher.update(value);
			slowBytes += value.byteLength;
			readSteps++;
			if (readSteps <= 4) {
				await new Promise((r) => setTimeout(r, 20));
			}
		}
		assert.equal(slowBytes, twoMb);
		assert.equal(slowHasher.digest("hex"), twoMbMeta.expectedSha256);
		assert.ok(pauseCalls > 0, "Expected slow consumer to trigger backpressure ws.pause()");
		assert.equal(pauseCalls, resumeCalls, "Every ws.pause() must be balanced by ws.resume()");
		assert.equal(server.getRegistry().pendingStreams.size, 0, "pendingStreams must not leak after slow transfer");

		// 2. Mid-stream downstream abort while streaming: must clean pendingStreams AND keep WS usable
		mode = "abort-mid";
		const abortCtrl = new AbortController();
		const abortRes = await fetch(`http://${addr.host}:${addr.port}/portal/${clinicId}/api/portal/scans/abort.dcm`, {
			signal: abortCtrl.signal,
		});
		assert.equal(abortRes.status, 200);
		assert.ok(abortRes.body);
		const abortReader = abortRes.body.getReader();
		const firstChunk = await abortReader.read();
		assert.equal(firstChunk.done, false);
		abortCtrl.abort();
		await assert.rejects(() => abortReader.read());
		await new Promise((r) => setTimeout(r, 50));
		assert.equal(
			server.getRegistry().pendingStreams.size,
			0,
			"pendingStreams must be cleaned up after mid-stream HTTP abort",
		);
		assert.equal(pauseCalls, resumeCalls, "ws.pause() must be resumed when aborted stream closes");

		// 3. Follow-up request on the SAME edge WS must succeed with exact bytes (socket not stuck paused)
		mode = "small-check";
		const followUp = await fetch(`http://${addr.host}:${addr.port}/portal/${clinicId}/api/portal/scans/after-abort.dcm`, {
			signal: AbortSignal.timeout(5_000),
		});
		assert.equal(followUp.status, 200);
		const followBuf = Buffer.from(await followUp.arrayBuffer());
		assert.equal(followBuf.byteLength, smallPayload.byteLength);
		assert.equal(createHash("sha256").update(followBuf).digest("hex"), smallSha);
		assert.equal(server.getRegistry().pendingStreams.size, 0);

		// 4. Concurrent multi-stream backpressure must finish all streams with exact SHA-256 and balanced pause/resume
		mode = "concurrent";
		const [c1, c2] = await Promise.all([
			fetch(`http://${addr.host}:${addr.port}/portal/${clinicId}/api/portal/scans/c1.dcm`, {
				signal: AbortSignal.timeout(10_000),
			}),
			fetch(`http://${addr.host}:${addr.port}/portal/${clinicId}/api/portal/scans/c2.dcm`, {
				signal: AbortSignal.timeout(10_000),
			}),
		]);
		assert.equal(c1.status, 200);
		assert.equal(c2.status, 200);
		const [b1, b2] = await Promise.all([c1.arrayBuffer(), c2.arrayBuffer()]);
		const expected1 = createDeterministicChunkStream(1024 * 1024 + RELAY_CHUNK_SIZE_BYTES, RELAY_CHUNK_SIZE_BYTES);
		const expected2 = createDeterministicChunkStream(1024 * 1024 + 2 * RELAY_CHUNK_SIZE_BYTES, RELAY_CHUNK_SIZE_BYTES);
		const sha1 = createHash("sha256").update(Buffer.from(b1)).digest("hex");
		const sha2 = createHash("sha256").update(Buffer.from(b2)).digest("hex");
		assert.ok(
			(sha1 === expected1.expectedSha256 && sha2 === expected2.expectedSha256) ||
				(sha1 === expected2.expectedSha256 && sha2 === expected1.expectedSha256),
			"Concurrent streams must preserve exact bytes without cross-stream corruption",
		);
		assert.equal(pauseCalls, resumeCalls, "Concurrent pause/resume refcount must remain balanced");
		assert.equal(server.getRegistry().pendingStreams.size, 0);

		// 5. Edge WS disconnect mid-stream: downstream fails cleanly, zero hanging promises, zero pendingStreams leak
		const ws2 = await connectEdge();
		ws2.on("message", (raw, isBinary) => {
			if (!isBinary) return;
			const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer);
			const decoded = decodeBinaryFrame(buf);
			if (!decoded.ok || decoded.frame.frameType !== FrameType.REQ_HEAD) return;
			const streamId = decoded.frame.streamId;
			const headFrame = encodeBinaryFrame({
				frameType: FrameType.RES_HEAD,
				streamId,
				seq: 0,
				payload: Buffer.from(
					JSON.stringify({
						id: streamId,
						statusCode: 200,
						headers: { "content-type": "application/octet-stream" },
						hasBody: true,
					}),
					"utf8",
				),
				privateKey: clinicKeys.privateKeyPem,
			});
			const chunkFrame = encodeBinaryFrame({
				frameType: FrameType.RES_CHUNK,
				streamId,
				seq: 1,
				payload: Buffer.alloc(RELAY_CHUNK_SIZE_BYTES, 0x5a),
				privateKey: clinicKeys.privateKeyPem,
			});
			ws2.send(headFrame, { binary: true });
			ws2.send(chunkFrame, { binary: true });
			setTimeout(() => {
				ws2.terminate();
			}, 25);
		});

		const dropRes = await fetch(`http://${addr.host}:${addr.port}/portal/${clinicId}/api/portal/scans/drop.dcm`, {
			signal: AbortSignal.timeout(5_000),
		});
		assert.equal(dropRes.status, 200);
		await assert.rejects(() => dropRes.arrayBuffer());
		assert.equal(server.getRegistry().pendingStreams.size, 0, "pendingStreams must be empty after WS disconnect");
	});
});
