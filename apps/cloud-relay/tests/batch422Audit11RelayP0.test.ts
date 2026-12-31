import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import net from "node:net";
import { Readable } from "node:stream";
import { afterEach, describe, it } from "node:test";
import { WebSocket } from "ws";
import {
	CloudRelayServer,
	createCloudRelayServer,
	createHandshakeProof,
	decodeBinaryFrame,
	encodeBinaryFrame,
	FrameType,
	generateEd25519KeyPair,
	streamPayloadsAsBinaryFrames,
} from "../src/index.js";

describe("Batch422 Audit11 P0 — Cloud Relay upgrade safety, /edge fail-closed, RES_END integrity", () => {
	let server: CloudRelayServer | null = null;
	const sockets: WebSocket[] = [];

	afterEach(async () => {
		for (const ws of sockets) {
			if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
				ws.close();
			}
		}
		sockets.length = 0;
		if (server) {
			await server.stop();
			server = null;
		}
	});

	it("returns 400 Bad Request on protocol-relative, non-relative, or malformed WS upgrade URL without crashing process", async () => {
		server = createCloudRelayServer({
			controlPlaneEnabled: false,
			authToken: "b422-relay-secret-token",
			silentLogs: true,
		});
		const addr = await server.start();

		for (const badTarget of ["//evil.example/edge", "http://user@evil.example/edge", "/edge\\..\\secret"]) {
			const rawResp = await new Promise<string>((resolve, reject) => {
				const sock = net.connect(addr.port, addr.host, () => {
					sock.write(
						`GET ${badTarget} HTTP/1.1\r\n` +
							`Host: 127.0.0.1:${addr.port}\r\n` +
							"Connection: Upgrade\r\n" +
							"Upgrade: websocket\r\n" +
							"Sec-WebSocket-Version: 13\r\n" +
							"Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n",
					);
				});
				const chunks: Buffer[] = [];
				sock.on("data", (chunk) => chunks.push(chunk));
				sock.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
				sock.on("error", reject);
			});
			assert.match(rawResp, /^HTTP\/1\.1 400 Bad Request/, `Expected 400 for ${badTarget}`);
		}

		// Direct upgrade events exercise handleWsUpgrade itself (bypassing Node llhttp pre-rejects)
		const httpServer = Reflect.get(server, "httpServer") as EventEmitter;
		for (const badDirectUrl of ["//evil.example/edge", "http://user@evil.example/edge", "/edge\\..\\secret", "http://[::1"]) {
			const fakeSocket = new EventEmitter() as EventEmitter & {
				written: string;
				destroyed: boolean;
				write: (chunk: string) => boolean;
				destroy: () => void;
			};
			fakeSocket.written = "";
			fakeSocket.destroyed = false;
			fakeSocket.write = (chunk: string) => {
				fakeSocket.written += chunk;
				return true;
			};
			fakeSocket.destroy = () => {
				fakeSocket.destroyed = true;
			};
			httpServer.emit(
				"upgrade",
				{
					url: badDirectUrl,
					headers: {
						host: "[bad",
						"x-dente-clinic-id": "clinic-1",
						authorization: "Bearer b422-relay-secret-token",
					},
				},
				fakeSocket,
				Buffer.alloc(0),
			);
			assert.match(fakeSocket.written, /^HTTP\/1\.1 400 Bad Request/, `Expected 400 for direct URL ${badDirectUrl}`);
			assert.equal(fakeSocket.destroyed, true);
		}

		// Relay stays alive and serves /health
		const health = await fetch(`http://${addr.host}:${addr.port}/health`);
		assert.equal(health.status, 200);
	});

	it("fails closed (401) on /edge upgrade when authToken (incl. whitespace), clinicPublicKeys, and requireEd25519Signatures are all absent", async () => {
		for (const authToken of [undefined, "   "]) {
			server = createCloudRelayServer({
				controlPlaneEnabled: false,
				...(authToken !== undefined ? { authToken } : {}),
				requireEd25519Signatures: false,
				silentLogs: true,
			});
			const addr = await server.start();
			const status = await new Promise<number>((resolve, reject) => {
				const ws = new WebSocket(`ws://${addr.host}:${addr.port}/edge`, {
					headers: { "x-dente-clinic-id": "clinic-unauth" },
				});
				sockets.push(ws);
				ws.on("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
				ws.on("open", () => {
					ws.close();
					reject(new Error("Unauthenticated /edge upgrade must never succeed"));
				});
				ws.on("error", () => {
					// Expected after 401 unexpected-response
				});
			});
			assert.equal(status, 401);
			await server.stop();
			server = null;
		}
	});

	it("accepts /edge with valid authToken, and verifies RES_END totalBytes & SHA-256 against received RES_CHUNK bytes", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const relayKeys = generateEd25519KeyPair();
		const clinicId = "clinic-integrity";
		server = createCloudRelayServer({
			controlPlaneEnabled: false,
			authToken: "b422-integrity-token",
			relayPrivateKeyPem: relayKeys.privateKeyPem,
			relayPublicKeyPem: relayKeys.publicKeyPem,
			clinicPublicKeys: { [clinicId]: clinicKeys.publicKeyPem },
			requireEd25519Signatures: true,
			requestTimeoutMs: 5_000,
			silentLogs: true,
		});
		const addr = await server.start();
		const proof = createHandshakeProof(clinicId, clinicKeys.privateKeyPem);
		const ws = new WebSocket(`ws://${addr.host}:${addr.port}/edge`, {
			headers: {
				authorization: "Bearer b422-integrity-token",
				"x-dente-clinic-id": clinicId,
				"x-dente-ed25519-key-id": proof.keyId,
				"x-dente-ed25519-timestamp": String(proof.timestampMs),
				"x-dente-ed25519-nonce": proof.nonce,
				"x-dente-ed25519-signature": proof.signatureBase64Url,
			},
		});
		sockets.push(ws);
		await new Promise<void>((resolve, reject) => {
			ws.once("open", () => resolve());
			ws.once("error", reject);
		});

		const body = Buffer.from("DENTE-BINARY-PAYLOAD-CHECK-1234567890", "utf8");
		const goodSha = createHash("sha256").update(body).digest("hex");
		let mode: "valid" | "bad_sha" | "bad_len" | "bad_sha_delayed" = "valid";

		ws.on("message", (raw, isBinary) => {
			if (!isBinary) return;
			const decoded = decodeBinaryFrame(Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer));
			if (!decoded.ok || decoded.frame.frameType !== FrameType.REQ_HEAD) return;
			const streamId = decoded.frame.streamId;

			if (mode === "valid") {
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
					bodyChunks: Readable.from([body]),
					privateKey: clinicKeys.privateKeyPem,
				});
				return;
			}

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
				payload: body,
				privateKey: clinicKeys.privateKeyPem,
			});
			const endMeta =
				mode === "bad_len"
					? { totalBytes: body.byteLength + 10, sha256: goodSha }
					: { totalBytes: body.byteLength, sha256: "f".repeat(64) };
			const endFrame = encodeBinaryFrame({
				frameType: FrameType.RES_END,
				streamId,
				seq: 2,
				payload: Buffer.from(JSON.stringify(endMeta), "utf8"),
				privateKey: clinicKeys.privateKeyPem,
			});
			ws.send(headFrame, { binary: true });
			ws.send(chunkFrame, { binary: true });
			if (mode === "bad_sha_delayed") {
				setTimeout(() => {
					if (ws.readyState === WebSocket.OPEN) {
						ws.send(endFrame, { binary: true });
					}
				}, 30);
			} else {
				ws.send(endFrame, { binary: true });
			}
		});

		const okRes = await fetch(`http://${addr.host}:${addr.port}/portal/${clinicId}/api/portal/scans/ok.bin`);
		assert.equal(okRes.status, 200);
		assert.deepEqual(Buffer.from(await okRes.arrayBuffer()), body);
		assert.equal(server.getRegistry().pendingStreams.size, 0);

		// Burst mismatch before headers flush -> honest 502 Bad Gateway
		mode = "bad_sha";
		const badShaRes = await fetch(`http://${addr.host}:${addr.port}/portal/${clinicId}/api/portal/scans/bad-sha.bin`);
		assert.equal(badShaRes.status, 502);
		assert.equal((await badShaRes.json() as { error: string }).error, "RelayStreamFailed");
		assert.equal(server.getRegistry().pendingStreams.size, 0);

		mode = "bad_len";
		const badLenRes = await fetch(`http://${addr.host}:${addr.port}/portal/${clinicId}/api/portal/scans/bad-len.bin`);
		assert.equal(badLenRes.status, 502);
		assert.equal((await badLenRes.json() as { error: string }).error, "RelayStreamFailed");
		assert.equal(server.getRegistry().pendingStreams.size, 0);

		// Delayed RES_END mismatch after HTTP 200 headers already flushed -> aborts stream cleanly
		mode = "bad_sha_delayed";
		const delayedRes = await fetch(`http://${addr.host}:${addr.port}/portal/${clinicId}/api/portal/scans/bad-sha-late.bin`);
		assert.equal(delayedRes.status, 200);
		await assert.rejects(() => delayedRes.arrayBuffer());
		assert.equal(server.getRegistry().pendingStreams.size, 0);
	});
});
