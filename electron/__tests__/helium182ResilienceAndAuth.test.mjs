import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, it } from "node:test";
import autoBackupVaultRunner from "../src/autoBackupVaultRunner.cjs";
import { createBranchCacheLeaseDaemon } from "../src/branchCacheLeaseDaemon.cjs";
import { launchExternalCtViewer } from "../src/ctViewerBridge.cjs";
import { createWarmLanStandbyDaemon } from "../src/daemons/warmLanStandbyDaemon.cjs";
import { startDenteHwAgentServer } from "../src/denteHwAgentServer.cjs";
import { probeClinicDiscoveryEndpoint } from "../src/lanBeaconDesktopBridge.cjs";
import {
	derInt,
	generateLocalClinicCa,
	generatePositiveSerialBuffer,
	issueLanLeafCertificate,
} from "../src/lanTlsAndDiscovery.cjs";
import {
	MAX_POS_HTTP_RESPONSE_BYTES,
	executeInpasDcServiceCommand,
} from "../src/posTerminalBridge.cjs";
import { SttPackageDownloader } from "../src/stt/sttDownloader.cjs";
import {
	createWarmStandbySyncDaemon,
	resolveSafeMediaChunkUrl,
} from "../src/warmStandbySyncDaemon.cjs";

const UUID_V7_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const tempDirs = [];
const cleanups = [];

function makeTempDir(prefix) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

afterEach(async () => {
	while (cleanups.length > 0) {
		const fn = cleanups.pop();
		await fn();
	}
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir && fs.existsSync(dir)) {
			fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		}
	}
});

describe("Helium-182 Electron P0/P1/P2 resilience & security regressions", () => {
	it("1. warmStandbySyncDaemon resolves relative downloadUrl against primaryUrl and blocks cross-origin SSRF without sending Bearer token", async () => {
		const userDataDir = makeTempDir("dente-h182-standby-");
		const snapshotPayload = Buffer.concat([Buffer.from("DENTETB2\x00\x01"), crypto.randomBytes(256)]);
		const snapshotSha = crypto.createHash("sha256").update(snapshotPayload).digest("hex");
		const encryptedBlob = Buffer.concat([Buffer.from("DENTEMV1-enc-chunk-"), crypto.randomBytes(64)]);
		const blobSha = crypto.createHash("sha256").update(encryptedBlob).digest("hex");
		const logicalSha = crypto.createHash("sha256").update("plaintext-media-payload").digest("hex");

		// Pure guard checks
		assert.equal(
			resolveSafeMediaChunkUrl("/api/backup/media-vault/chunks/abc", "https://dente.local:4443", "abc"),
			"https://dente.local:4443/api/backup/media-vault/chunks/abc",
		);
		assert.throws(
			() => resolveSafeMediaChunkUrl("https://evil.example/chunk", "https://dente.local:4443", "abc"),
			/cross-origin/i,
		);
		assert.throws(
			() => resolveSafeMediaChunkUrl("//evil.example/chunk", "https://dente.local:4443", "abc"),
			/cross-origin/i,
		);
		assert.throws(
			() => resolveSafeMediaChunkUrl("https://user:pass@dente.local:4443/chunk", "https://dente.local:4443", "abc"),
			/credentials/i,
		);

		const fetchedUrls = [];
		let evilFetchedWithToken = false;
		let deltaMode = "relative";

		const fetchStub = async (url, init = {}) => {
			const urlStr = String(url);
			fetchedUrls.push({ url: urlStr, auth: init.headers?.Authorization ?? null });
			if (urlStr.includes("evil.example")) {
				if (init.headers?.Authorization) evilFetchedWithToken = true;
				throw new Error("SHOULD_NEVER_FETCH_EVIL_ORIGIN");
			}
			if (urlStr.endsWith("/api/backup/snapshot")) {
				return new Response(snapshotPayload, {
					status: 200,
					headers: { "x-dente-snapshot-sha256": snapshotSha },
				});
			}
			if (urlStr.includes("/api/backup/media-vault/delta")) {
				const downloadUrl =
					deltaMode === "relative"
						? `/api/backup/media-vault/chunks/${logicalSha}`
						: "https://evil.example/steal-token";
				return new Response(
					JSON.stringify({
						nextSeqId: deltaMode === "relative" ? 10 : 20,
						items: [{ sha256: logicalSha, downloadUrl }],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (urlStr.endsWith(`/api/backup/media-vault/chunks/${logicalSha}`)) {
				return new Response(encryptedBlob, {
					status: 200,
					headers: {
						"x-dente-media-sha256": logicalSha,
						"x-dente-media-blob-sha256": blobSha,
					},
				});
			}
			return new Response("not found", { status: 404 });
		};

		const daemon = createWarmStandbySyncDaemon({
			userDataDir,
			primaryServerUrl: "http://127.0.0.1:4411",
			authToken: "secret-standby-token",
			fetchFn: fetchStub,
		});
		const okRes = await daemon.syncOnce();
		assert.equal(okRes.ok, true);
		assert.equal(okRes.mediaChunksSynced, 1);
		assert.equal(okRes.lastMediaVaultMtimeMs, 10, "Media delta nextSeqId must advance media cursor");
		assert.equal(okRes.lastDbChangeLogSeqId, 0, "Media cursor must NOT pollute DB change-log seqId");
		assert.equal(okRes.lastSeqId, 0, "Legacy lastSeqId alias tracks DB change-log seqId, not media mtime");
		assert.ok(fetchedUrls.some((f) => f.url === `http://127.0.0.1:4411/api/backup/media-vault/chunks/${logicalSha}`));

		// Now verify DB change-log seqId advances strictly from snapshot header / currentDbChangeLogSeqId
		const daemonDbSeq = createWarmStandbySyncDaemon({
			userDataDir: makeTempDir("dente-h182-standby-dbseq-"),
			primaryServerUrl: "http://127.0.0.1:4411",
			authToken: "secret-standby-token",
			fetchFn: async (url) => {
				const urlStr = String(url);
				if (urlStr.endsWith("/api/backup/snapshot")) {
					return new Response(snapshotPayload, {
						status: 200,
						headers: {
							"x-dente-snapshot-sha256": snapshotSha,
							"x-dente-db-change-log-seq-id": "42",
						},
					});
				}
				return new Response(
					JSON.stringify({ nextSeqId: 100, currentDbChangeLogSeqId: 45, items: [] }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			},
		});
		const dbSeqRes = await daemonDbSeq.syncOnce();
		assert.equal(dbSeqRes.ok, true);
		assert.equal(dbSeqRes.lastDbChangeLogSeqId, 45);
		assert.equal(dbSeqRes.lastSeqId, 45);
		assert.equal(dbSeqRes.lastMediaVaultMtimeMs, 100);

		// Now try cross-origin evil downloadUrl with a fresh chunk sha
		const evilLogicalSha = "a".repeat(64);
		deltaMode = "evil";
		const daemonEvil = createWarmStandbySyncDaemon({
			userDataDir: makeTempDir("dente-h182-standby-evil-"),
			primaryServerUrl: "http://127.0.0.1:4411",
			authToken: "secret-standby-token",
			fetchFn: async (url, init = {}) => {
				const urlStr = String(url);
				if (urlStr.includes("evil.example")) {
					evilFetchedWithToken = true;
					throw new Error("SSRF_OCCURRED");
				}
				if (urlStr.endsWith("/api/backup/snapshot")) {
					return new Response(snapshotPayload, {
						status: 200,
						headers: { "x-dente-snapshot-sha256": snapshotSha },
					});
				}
				return new Response(
					JSON.stringify({
						nextSeqId: 99,
						items: [{ sha256: evilLogicalSha, downloadUrl: "https://evil.example/chunk" }],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			},
		});
		const evilRes = await daemonEvil.syncOnce();
		assert.equal(evilRes.ok, false, "Rejected cross-origin media delta must mark sync degraded");
		assert.equal(evilRes.mediaDeltaDegraded, true);
		assert.equal(evilRes.mediaChunksSynced, 0);
		assert.equal(evilRes.lastMediaVaultMtimeMs, 0, "media cursor must NOT advance when cross-origin chunk is rejected");
		assert.equal(evilRes.lastSeqId, 0, "seqId must NOT advance when cross-origin chunk is rejected");
		assert.equal(evilFetchedWithToken, false, "Bearer token must NEVER be sent to foreign origin");
	});

	it("2. posTerminalBridge releases withTerminalMutex after hung response, aborted response, and >4MiB overflow", async () => {
		let mode = "hang";
		const srv = http.createServer((req, res) => {
			req.resume();
			if (mode === "hang") {
				res.writeHead(200, { "Content-Type": "application/xml" });
				res.write("<response>");
				// intentionally never call res.end()
				return;
			}
			if (mode === "abort") {
				res.writeHead(200, { "Content-Type": "application/json" });
				res.write('{"partial":');
				setTimeout(() => req.socket.destroy(), 20);
				return;
			}
			if (mode === "overflow") {
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end("x".repeat(MAX_POS_HTTP_RESPONSE_BYTES + 128));
				return;
			}
			res.writeHead(200, { "Content-Type": "application/xml" });
			res.end('<response><field id="39">00</field><field id="14">998877665544</field></response>');
		});
		await new Promise((r) => srv.listen(0, "127.0.0.1", r));
		cleanups.push(() => new Promise((r) => srv.close(r)));
		const { port } = srv.address();

		// 1) Hung response times out cleanly
		await assert.rejects(
			() =>
				executeInpasDcServiceCommand(
					{ operation: "ping", timeoutMs: 120 },
					{ host: "127.0.0.1", port },
				),
			/POS timeout|POS_TIMEOUT/i,
		);

		// 2) Aborted response rejects cleanly and does NOT deadlock mutex
		mode = "abort";
		await assert.rejects(
			() =>
				executeInpasDcServiceCommand(
					{ sagaId: "s-1", operation: "sale", amountKopecks: 1000, timeoutMs: 1500 },
					{ host: "127.0.0.1", port },
				),
			/aborted|socket hang up|ECONNRESET/i,
		);

		// 3) Oversized body rejects cleanly
		mode = "overflow";
		await assert.rejects(
			() =>
				executeInpasDcServiceCommand(
					{ sagaId: "s-2", operation: "sale", amountKopecks: 1000, timeoutMs: 2000 },
					{ host: "127.0.0.1", port },
				),
			/exceeded/i,
		);

		// 4) Subsequent call acquires mutex immediately and succeeds
		mode = "ok";
		const ok = await executeInpasDcServiceCommand(
			{ operation: "sale", amountKopecks: 50000, timeoutMs: 2000 },
			{ host: "127.0.0.1", port },
		);
		assert.equal(ok.approved, true);
		assert.equal(ok.rrn, "998877665544");
	});

	it("3. lanBeaconDesktopBridge HTTPS probe enforces timeout, abort, and 256 KiB cap", async () => {
		const ca = generateLocalClinicCa();
		const leaf = issueLanLeafCertificate({
			...ca,
			clinicHex: "dente02",
			lanIps: ["127.0.0.1"],
		});
		let mode = "hang";
		const tlsSrv = https.createServer({ key: leaf.keyPem, cert: leaf.certPem }, (req, res) => {
			req.resume();
			if (mode === "hang") {
				res.writeHead(200, { "Content-Type": "application/json" });
				res.write("{");
				return;
			}
			if (mode === "overflow") {
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end("a".repeat(300 * 1024));
				return;
			}
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ serverId: "lan-ok" }));
		});
		await new Promise((r) => tlsSrv.listen(0, "127.0.0.1", r));
		cleanups.push(() => new Promise((r) => tlsSrv.close(r)));
		const { port } = tlsSrv.address();
		const baseUrl = `https://127.0.0.1:${port}`;

		const hung = await probeClinicDiscoveryEndpoint(baseUrl, 120, { caCertPem: ca.caCertPem });
		assert.equal(hung.reachable, false);
		assert.match(hung.error || "", /timeout/i);

		mode = "overflow";
		const big = await probeClinicDiscoveryEndpoint(baseUrl, 2000, { caCertPem: ca.caCertPem });
		assert.equal(big.reachable, false);
		assert.match(big.error || "", /maximum size/i);

		mode = "ok";
		const ok = await probeClinicDiscoveryEndpoint(baseUrl, 2000, { caCertPem: ca.caCertPem });
		assert.equal(ok.reachable, true);
		assert.equal(ok.discovery.serverId, "lan-ok");
	});

	it("4. denteHwAgentServer enforces timing-safe token check and survives aborted POST", async () => {
		const token = "pairing-secret-token-abcdef123456";
		const agent = await startDenteHwAgentServer({ port: 0, pairingToken: token });
		cleanups.push(() => agent.close());
		assert.equal(agent.server.headersTimeout, 10_000);
		assert.equal(agent.server.requestTimeout, 95_000);

		const badShort = await fetch(`${agent.baseUrl}/api/hw/devices`, {
			headers: { "X-Dente-Agent-Token": "short" },
		});
		assert.equal(badShort.status, 401);

		const badSameLen = await fetch(`${agent.baseUrl}/api/hw/devices`, {
			headers: { "X-Dente-Agent-Token": "pairing-secret-token-abcdef123457" },
		});
		assert.equal(badSameLen.status, 401);

		// Send aborted POST mid-body
		await new Promise((resolve) => {
			const req = http.request(
				{
					host: "127.0.0.1",
					port: agent.port,
					method: "POST",
					path: "/api/hw/second-display",
					headers: {
						"Content-Type": "application/json",
						"Content-Length": "100",
						"X-Dente-Agent-Token": token,
					},
				},
				() => resolve(),
			);
			req.on("error", () => resolve());
			req.write('{"mode":"idle');
			setTimeout(() => {
				req.destroy();
				resolve();
			}, 25);
		});

		const healthy = await fetch(`${agent.baseUrl}/health`);
		assert.equal(healthy.status, 200);
	});

	it("7. RT-1 denteHwAgentServer blocks DNS rebinding Host headers, rejects empty-Origin preflight, rejects weak token, and returns 413 on oversized POST", async () => {
		const token = "csprng-strong-pairing-token-0123456789abcdef";
		assert.throws(
			() => startDenteHwAgentServer({ port: 0, pairingToken: "short" }),
			/CSPRNG pairingToken/i,
		);
		const agent = await startDenteHwAgentServer({ port: 0, pairingToken: token });
		cleanups.push(() => agent.close());

		const sendRaw = (pathStr, method, headers, body = "") =>
			new Promise((resolve, reject) => {
				const req = http.request(
					{
						host: "127.0.0.1",
						port: agent.port,
						path: pathStr,
						method,
						headers,
					},
					(res) => {
						const chunks = [];
						res.on("data", (c) => chunks.push(c));
						res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString("utf8") }));
					},
				);
				req.on("error", reject);
				if (body) req.write(body);
				req.end();
			});

		const sendRawSocket = (rawHttp) =>
			new Promise((resolve, reject) => {
				const sock = net.connect(agent.port, "127.0.0.1", () => sock.write(rawHttp));
				const chunks = [];
				sock.on("data", (c) => chunks.push(c));
				sock.on("end", () => {
					const text = Buffer.concat(chunks).toString("utf8");
					const statusLine = text.split("\r\n")[0] || "";
					const m = statusLine.match(/HTTP\/1\.\d\s+(\d{3})/);
					resolve({ status: m ? Number(m[1]) : 0, raw: text });
				});
				sock.on("error", reject);
			});

		for (const badHost of ["evil.com", "evil.com:4190", "127.0.0.1.evil.com", "localhost@evil.com"]) {
			const res = await sendRaw("/health", "GET", { Host: badHost });
			assert.equal(res.status, 403, `Expected 403 HostForbidden for Host=${JSON.stringify(badHost)}, got ${res.status}`);
		}
		const emptyHostRes = await sendRawSocket("GET /health HTTP/1.1\r\nHost:\r\nConnection: close\r\n\r\n");
		assert.equal(emptyHostRes.status, 403, `Expected 403 HostForbidden for empty Host header, got ${emptyHostRes.status}`);
		for (const okHost of [`127.0.0.1:${agent.port}`, `localhost:${agent.port}`, "localhost"]) {
			const res = await sendRaw("/health", "GET", { Host: okHost });
			assert.equal(res.status, 200, `Expected 200 for valid Host=${okHost}`);
		}

		// OPTIONS preflight without Origin must be rejected (403)
		const noOriginPreflight = await sendRaw("/api/hw/devices", "OPTIONS", { Host: `127.0.0.1:${agent.port}` });
		assert.equal(noOriginPreflight.status, 403);

		// Oversized Content-Length > 2 MiB fails fast with 413 without buffering
		const oversized = await sendRaw(
			"/api/hw/second-display",
			"POST",
			{
				Host: `127.0.0.1:${agent.port}`,
				"Content-Type": "application/json",
				"Content-Length": String(3 * 1024 * 1024),
				"X-Dente-Agent-Token": token,
			},
			"",
		);
		assert.equal(oversized.status, 413);
	});

	it("5. autoBackupVaultRunner writes via .part and removes .part on failure without leaving corrupt final file", async () => {
		const tmpRoot = makeTempDir("dente-h182-vault-");
		const vaultDir = path.join(tmpRoot, "vault");
		const failScript = path.join(tmpRoot, "fail_dump.cjs");
		fs.writeFileSync(
			failScript,
			'process.stdout.write("partial sql"); process.stderr.write("boom"); process.exit(2);\n',
			"utf8",
		);
		const res = await autoBackupVaultRunner.runPgDumpStreamBackup({
			vaultDir,
			pgDumpPath: process.execPath,
			spawnFn: (_bin, _args, opts) => spawn(process.execPath, [failScript], opts),
			encryptionKey: "0123456789abcdef0123456789abcdef",
		});
		assert.equal(res.success, false);
		assert.equal(fs.existsSync(vaultDir) ? fs.readdirSync(vaultDir).length : 0, 0);
	});

	it("6. sttDownloader releases activeDownloads on chunk idle timeout & branchCache/warmLan use UUIDv7 Idempotency-Key", async () => {
		const root = makeTempDir("dente-h182-stt-");
		const expectedSha = crypto.createHash("sha256").update("ok").digest("hex");
		const dl = new SttPackageDownloader({
			storageRoot: root,
			catalog: [
				{
					id: "test-pack",
					engine: "whisper",
					license: "MIT",
					entryFileName: "model.bin",
					sizeBytes: 100,
					sha256: expectedSha,
					cdnUrl: "https://example.invalid/model.bin",
					fallbackUrls: [],
				},
			],
			fetchImpl: async () => ({
				ok: true,
				status: 200,
				headers: { get: () => "100" },
				body: new Readable({
					read() {
						// stall intentionally
					},
				}),
			}),
		});
		await assert.rejects(
			() => dl.downloadPackage("test-pack", { chunkIdleTimeoutMs: 80 }),
			/STT_DOWNLOAD_IDLE_TIMEOUT/,
		);
		assert.equal(dl.activeDownloads.size, 0, "activeDownloads must be released after idle timeout");

		const seenKeys = [];
		const leaseDaemon = createBranchCacheLeaseDaemon({
			userDataDir: makeTempDir("dente-h182-lease-"),
			cloudApiBaseUrl: "http://127.0.0.1:4100",
			clinicId: "clinic-1",
			deviceId: "dev-1",
			authToken: "tok-1",
			fetchFn: async (_url, init) => {
				seenKeys.push(init?.headers?.["Idempotency-Key"]);
				return new Response(JSON.stringify({ error: "fail" }), { status: 503 });
			},
		});
		await leaseDaemon.refreshLease();
		assert.match(seenKeys[0] || "", UUID_V7_RE);

		const snap = Buffer.concat([Buffer.from("DENTETB2\x00\x01"), crypto.randomBytes(64)]);
		const snapSha = crypto.createHash("sha256").update(snap).digest("hex");
		const standbyKeys = [];
		const standby = createWarmLanStandbyDaemon({
			userDataDir: makeTempDir("dente-h182-wls-"),
			primaryServerUrl: "http://127.0.0.1:4100",
			nodeId: "node-1",
			authToken: "tok-1",
			fetchFn: async (url, init) => {
				if (String(url).includes("/heartbeat")) {
					standbyKeys.push(init?.headers?.["Idempotency-Key"]);
					return new Response(JSON.stringify({ ok: true }), { status: 200 });
				}
				if (String(url).includes("/snapshot")) {
					return new Response(snap, { status: 200, headers: { "x-dente-snapshot-sha256": snapSha } });
				}
				return new Response(JSON.stringify({ nextSeqId: 0, items: [] }), { status: 200 });
			},
		});
		await standby.syncOnce();
		assert.match(standbyKeys[0] || "", UUID_V7_RE);

		// ctViewerBridge: .7z must not be passed to yauzl.open (no crash, launches viewer with original path)
		const ctTmp = makeTempDir("dente-h182-ct-");
		const fakeExe = path.join(ctTmp, "noop.exe");
		const fake7z = path.join(ctTmp, "study.7z");
		fs.writeFileSync(fakeExe, "");
		fs.writeFileSync(fake7z, "not-a-zip");
		const launchRes = await launchExternalCtViewer(
			{
				viewerId: "generic",
				exePath: fakeExe,
				studyPath: fake7z,
			},
			{
				getDcmAssociationFn: async () => ({ exePath: fakeExe, name: "noop" }),
			},
		);
		// Regardless of OS spawn behavior for dummy exe, it must not throw yauzl error
		assert.equal(typeof launchRes.success, "boolean");
	});

	it("8. lanTlsAndDiscovery derInt encodes minimal X.690 integers, positive serials, and passes 1000x CA+Leaf X509 verify stress test", () => {
		// Edge cases per X.690 §8.3.2 & RFC 5280 §4.1.2.2
		assert.deepEqual(derInt(0), Buffer.from([0x02, 0x01, 0x00]));
		assert.deepEqual(derInt(0x7f), Buffer.from([0x02, 0x01, 0x7f]));
		assert.deepEqual(derInt(0x80), Buffer.from([0x02, 0x02, 0x00, 0x80]));
		assert.deepEqual(derInt(0x123), Buffer.from([0x02, 0x02, 0x01, 0x23]));
		assert.deepEqual(derInt(Buffer.from([])), Buffer.from([0x02, 0x01, 0x00]));
		assert.deepEqual(derInt(Buffer.from([0x00, 0x42])), Buffer.from([0x02, 0x01, 0x42]));
		assert.deepEqual(derInt(Buffer.from([0x00, 0x00, 0x01])), Buffer.from([0x02, 0x01, 0x01]));
		assert.deepEqual(derInt(Buffer.from([0x00, 0x00, 0x00])), Buffer.from([0x02, 0x01, 0x00]));
		assert.deepEqual(derInt(Buffer.from([0x00, 0x80])), Buffer.from([0x02, 0x02, 0x00, 0x80]));
		assert.deepEqual(derInt(Buffer.from([0x00, 0x00, 0x80])), Buffer.from([0x02, 0x02, 0x00, 0x80]));
		assert.deepEqual(derInt(Buffer.from([0x80])), Buffer.from([0x02, 0x02, 0x00, 0x80]));
		assert.deepEqual(derInt(Buffer.from([0xff, 0x01])), Buffer.from([0x02, 0x03, 0x00, 0xff, 0x01]));

		const origRandomBytes = crypto.randomBytes;
		try {
			crypto.randomBytes = () => Buffer.alloc(12, 0);
			const zeroFallback = generatePositiveSerialBuffer(12);
			assert.equal(zeroFallback.every((b) => b === 0), false);
			assert.equal(zeroFallback[zeroFallback.length - 1], 1);
		} finally {
			crypto.randomBytes = origRandomBytes;
		}

		// Stress test: 1000 CA+Leaf generations (~1.5s) — zero ERR_OSSL_ASN1_ILLEGAL_PADDING,
		// every serial strictly positive, and every leaf verified against its CA public key.
		for (let i = 0; i < 1000; i += 1) {
			const ca = generateLocalClinicCa();
			const leaf = issueLanLeafCertificate({
				...ca,
				clinicHex: "stress01",
				lanIps: ["127.0.0.1"],
			});
			const caCert = new crypto.X509Certificate(ca.caCertPem);
			const leafCert = new crypto.X509Certificate(leaf.certPem);
			assert.equal(caCert.ca, true);
			assert.equal(leafCert.ca, false);
			assert.ok(BigInt(`0x${caCert.serialNumber}`) > 0n);
			assert.ok(BigInt(`0x${leafCert.serialNumber}`) > 0n);
			assert.equal(leafCert.verify(caCert.publicKey), true);
		}
	});
});
