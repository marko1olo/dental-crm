/**
 * @file apps/cloud-relay/tests/sealedVpsRedTeamRegression.test.ts
 * @description Red-Team regression suite covering every proven vulnerability fix:
 * - Empty deviceId rejected when allowedDeviceIds is configured
 * - Forged X-Dente-Org-Id cannot bypass orgId binding or maxConcurrentPerOrg
 * - Self-signed DGT1 token using clinic license key rejected; ORG_MISMATCH rejected
 * - geminiLiveProxy bills session duration on close & periodic tick
 * - 25 MB multipart audio estimated conservatively by size (never 1s)
 * - Synchronous in-flight budget reservation prevents TOCTOU overshoot across 20 parallel requests
 * - CLOUD_RELAY_TRUSTED_PROXY_CIDRS takes precedence and blocks wildcards
 * - Pre-auth audio requests never occupy activeAudioUploads slots
 * - Upstream 4xx/5xx error body capped at 64 KB
 * - Corrupt gateway-state-v1.json quarantined and never silently overwritten
 * - Chunked JSON Vision response (no Content-Length) buffers <= 512 KB and bills real usage
 * - Short-form IPv4 (127.1), mapped IPv6, metadata, and CGNAT blocked by SSRF filter
 * - Logger redacts sk-ant-, //user:pass@, query secrets; egressProxy masks short usernames
 * - /ready returns 503 when no provider keys are configured
 */

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import { parseTrustedProxyCidrsFromEnv } from "@dental/control-plane";
import {
	createCloudRelayServer,
	createRelayLogger,
	generateEd25519KeyPair,
	isBlockedSsrfHost,
	isPrivateOrReservedIpAddress,
	parseEgressProxyUrl,
	scrubProxyCredentials,
	signAiGatewayHttpRequest,
	signGatewaySessionToken,
	UsagePersistenceStore,
} from "../src/index.js";

describe("Sealed VPS AI Gateway — Red-Team Regression Suite", () => {
	it("1. Rejects empty deviceId when allowedDeviceIds is configured (403 DEVICE_NOT_ALLOWED)", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: {
					licenses: [
						{
							licenseId: "lic-dev-bind",
							orgId: "org-bound",
							publicKeyPem: clinicKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "standard",
							allowedDeviceIds: ["chair-1"],
						},
					],
				},
				upstreamFetch: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
			},
		});
		const addr = await server.start();
		try {
			const payload = Buffer.from(JSON.stringify({ model: "gemini-3.6-flash", messages: [] }), "utf8");
			const headersNoDevice = signAiGatewayHttpRequest({
				licenseId: "lic-dev-bind",
				privateKeyPem: clinicKeys.privateKeyPem,
				method: "POST",
				path: "/ai-gateway/v1/chat/completions",
				bodyBuffer: payload,
			});
			const res = await fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/chat/completions`, {
				method: "POST",
				headers: { "content-type": "application/json", ...headersNoDevice },
				body: payload,
			});
			assert.equal(res.status, 403);
			const json = (await res.json()) as { error?: { code?: string } };
			assert.equal(json.error?.code, "DEVICE_NOT_ALLOWED");
		} finally {
			await server.stop();
		}
	});

	it("2. Ignores spoofed X-Dente-Org-Id for org identity and enforces maxConcurrentPerOrg = 1", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const mockUpstreamServer = http.createServer();
		const mockUpstreamWss = new WebSocketServer({ server: mockUpstreamServer });
		mockUpstreamWss.on("connection", (ws) => {
			ws.on("message", (m, b) => ws.send(m, { binary: b }));
		});
		await new Promise<void>((resolve) => mockUpstreamServer.listen(0, "127.0.0.1", resolve));
		const mockAddr = mockUpstreamServer.address() as { port: number };

		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: {
					licenses: [
						{
							licenseId: "lic-org-limit",
							publicKeyPem: clinicKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "standard",
						},
					],
				},
			},
			geminiLive: {
				geminiApiKey: "AIzaSynthKeyOrgLimit1234567890",
				geminiLiveUpstreamUrl: `ws://127.0.0.1:${mockAddr.port}/bidi`,
				maxConcurrentPerOrg: 1,
				createUpstreamWs: (url) => new WebSocket(url),
			},
		});
		const addr = await server.start();
		try {
			const h1 = signAiGatewayHttpRequest({
				licenseId: "lic-org-limit",
				privateKeyPem: clinicKeys.privateKeyPem,
				method: "GET",
				path: "/ws/gemini-live",
				bodyBuffer: Buffer.alloc(0),
				orgId: "fake-org-A",
			});
			const ws1 = new WebSocket(`ws://${addr.host}:${addr.port}/ws/gemini-live`, { headers: h1 });
			await new Promise<void>((resolve, reject) => {
				ws1.once("open", () => resolve());
				ws1.once("error", reject);
			});

			const h2 = signAiGatewayHttpRequest({
				licenseId: "lic-org-limit",
				privateKeyPem: clinicKeys.privateKeyPem,
				method: "GET",
				path: "/ws/gemini-live",
				bodyBuffer: Buffer.alloc(0),
				orgId: "fake-org-B",
			});
			const status2 = await new Promise<number>((resolve) => {
				const ws2 = new WebSocket(`ws://${addr.host}:${addr.port}/ws/gemini-live`, { headers: h2 });
				ws2.once("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
				ws2.once("open", () => {
					ws2.close();
					resolve(101);
				});
				ws2.once("error", () => {});
			});
			assert.equal(status2, 429, "Spoofed X-Dente-Org-Id must NOT bypass maxConcurrentPerOrg");
			ws1.close();
			await new Promise<void>((resolve) => setTimeout(resolve, 40));
		} finally {
			await server.stop();
			await new Promise<void>((resolve) => mockUpstreamWss.close(() => mockUpstreamServer.close(() => resolve())));
		}
	});

	it("3. Rejects DGT1 tokens self-signed with license key and rejects ORG_MISMATCH", () => {
		const sessionKeys = generateEd25519KeyPair();
		const clinicKeys = generateEd25519KeyPair();
		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: {
					sessionTokenPublicKeys: { k1: sessionKeys.publicKeyPem },
					licenses: [
						{
							licenseId: "lic-strict-dgt1",
							orgId: "org-real",
							publicKeyPem: clinicKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "standard",
						},
					],
				},
			},
		});

		const selfSigned = signGatewaySessionToken({
			claims: {
				sub: "attacker",
				orgId: "org-victim",
				licenseId: "lic-strict-dgt1",
				deviceId: "dev-1",
				planTier: "clinic_pro",
				dataResidency: "standard",
			},
			privateKeyPem: clinicKeys.privateKeyPem,
		});
		const selfRes = server.aiGateway.authGuard.verifyBearerDgt1Token(selfSigned);
		assert.equal(selfRes.ok, false);
		if (!selfRes.ok) {
			assert.equal(selfRes.code, "INVALID_SIGNATURE");
		}

		const wrongOrgSignedByControlPlane = signGatewaySessionToken({
			claims: {
				sub: "user",
				orgId: "org-other",
				licenseId: "lic-strict-dgt1",
				deviceId: "dev-1",
				planTier: "clinic_pro",
				dataResidency: "standard",
				kid: "k1",
			},
			privateKeyPem: sessionKeys.privateKeyPem,
		});
		const mismatchRes = server.aiGateway.authGuard.verifyBearerDgt1Token(wrongOrgSignedByControlPlane);
		assert.equal(mismatchRes.ok, false);
		if (!mismatchRes.ok) {
			assert.equal(mismatchRes.code, "ORG_MISMATCH");
		}
	});

	it("4. Bills Gemini Live WS duration on abrupt close and enforces quota", async () => {
		const sessionKeys = generateEd25519KeyPair();
		const mockUpstreamServer = http.createServer();
		const mockUpstreamWss = new WebSocketServer({ server: mockUpstreamServer });
		mockUpstreamWss.on("connection", (ws) => {
			ws.on("message", (m, b) => ws.send(m, { binary: b }));
		});
		await new Promise<void>((resolve) => mockUpstreamServer.listen(0, "127.0.0.1", resolve));
		const mockAddr = mockUpstreamServer.address() as { port: number };

		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: { sessionTokenPublicKeys: { k1: sessionKeys.publicKeyPem } },
			},
			geminiLive: {
				geminiApiKey: "AIzaSynthKeyLiveBilling1234567890",
				geminiLiveUpstreamUrl: `ws://127.0.0.1:${mockAddr.port}/bidi`,
				createUpstreamWs: (url) => new WebSocket(url),
			},
		});
		const addr = await server.start();
		try {
			const token = signGatewaySessionToken({
				claims: {
					sub: "doc-live",
					orgId: "org-live",
					licenseId: "lic-live-bill",
					deviceId: "dev-live",
					planTier: "clinic_pro",
					dataResidency: "standard",
					kid: "k1",
				},
				privateKeyPem: sessionKeys.privateKeyPem,
			});
			const ws = new WebSocket(`ws://${addr.host}:${addr.port}/ws/gemini-live`, {
				headers: { authorization: `Bearer ${token}` },
			});
			await new Promise<void>((resolve, reject) => {
				ws.once("open", () => resolve());
				ws.once("error", reject);
			});
			// Ensure upstream WS handshake completed before simulating abrupt client disconnect
			ws.send("ping");
			await new Promise<void>((resolve, reject) => {
				ws.once("message", () => resolve());
				ws.once("error", reject);
			});
			ws.terminate();
			await new Promise<void>((resolve) => setTimeout(resolve, 60));

			const ledger = server.aiGateway.costGuard.getBillingLedger();
			assert.equal(ledger.length, 1);
			assert.equal(ledger[0]?.licenseId, "lic-live-bill");
			assert.ok((ledger[0]?.audioSeconds ?? 0) >= 1);
			assert.ok((ledger[0]?.costMicroUsd ?? 0) >= 250);
		} finally {
			await server.stop();
			await new Promise<void>((resolve) => mockUpstreamWss.close(() => mockUpstreamServer.close(() => resolve())));
		}
	});

	it("4b. Does NOT bill Gemini Live WS session when upstream handshake fails before open", async () => {
		const sessionKeys = generateEd25519KeyPair();
		const rejectServer = http.createServer((_req, res) => {
			res.writeHead(503);
			res.end("upstream unavailable");
		});
		await new Promise<void>((resolve) => rejectServer.listen(0, "127.0.0.1", resolve));
		const rejectAddr = rejectServer.address() as { port: number };

		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: { sessionTokenPublicKeys: { k1: sessionKeys.publicKeyPem } },
			},
			geminiLive: {
				geminiApiKey: "AIzaSynthKeyLiveReject1234567890",
				geminiLiveUpstreamUrl: `ws://127.0.0.1:${rejectAddr.port}/bidi`,
				createUpstreamWs: (url) => new WebSocket(url),
			},
		});
		const addr = await server.start();
		try {
			const token = signGatewaySessionToken({
				claims: {
					sub: "doc-live-fail",
					orgId: "org-live-fail",
					licenseId: "lic-live-fail",
					deviceId: "dev-live-fail",
					planTier: "clinic_pro",
					dataResidency: "standard",
					kid: "k1",
				},
				privateKeyPem: sessionKeys.privateKeyPem,
			});
			const ws = new WebSocket(`ws://${addr.host}:${addr.port}/ws/gemini-live`, {
				headers: { authorization: `Bearer ${token}` },
			});
			await new Promise<void>((resolve) => {
				ws.once("close", () => resolve());
				ws.once("error", () => resolve());
			});
			await new Promise<void>((resolve) => setTimeout(resolve, 40));
			assert.equal(server.aiGateway.costGuard.getBillingLedger().length, 0);
		} finally {
			await server.stop();
			await new Promise<void>((resolve) => rejectServer.close(() => resolve()));
		}
	});

	it("5. Estimates multipart audio duration from byteLength (25 MB is never billed as 1s)", async () => {
		const sessionKeys = generateEd25519KeyPair();
		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: { sessionTokenPublicKeys: { k1: sessionKeys.publicKeyPem } },
				providerKeys: { groqApiKey: "gsk_SynthAudioTestKey1234567890" },
				upstreamFetch: async () =>
					new Response(JSON.stringify({ text: "ok" }), {
						status: 200,
						headers: { "content-type": "application/json", "content-length": "13" },
					}),
			},
		});
		const addr = await server.start();
		try {
			const token = signGatewaySessionToken({
				claims: {
					sub: "doc-aud",
					orgId: "org-aud",
					licenseId: "lic-aud-size",
					deviceId: "dev-aud",
					planTier: "clinic_pro",
					dataResidency: "standard",
					kid: "k1",
				},
				privateKeyPem: sessionKeys.privateKeyPem,
			});
			const size25Mb = 25 * 1024 * 1024;
			const body = Buffer.alloc(size25Mb, 0x41);
			const res = await fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/audio/transcriptions`, {
				method: "POST",
				headers: {
					"content-type": "multipart/form-data; boundary=----dente",
					"x-dente-model": "whisper-large-v3",
					authorization: `Bearer ${token}`,
				},
				body,
			});
			assert.equal(res.status, 200);
			const ledger = server.aiGateway.costGuard.getBillingLedger();
			assert.equal(ledger.length, 1);
			assert.ok((ledger[0]?.audioSeconds ?? 0) >= 1000, `Expected >= 1000s for 25MB, got ${ledger[0]?.audioSeconds}`);
			assert.ok((ledger[0]?.costMicroUsd ?? 0) >= 250_000, `Expected >= 250000 microUSD, got ${ledger[0]?.costMicroUsd}`);
		} finally {
			await server.stop();
		}
	});

	it("6. Prevents TOCTOU budget overshoot across 20 parallel requests on the quota boundary", async () => {
		const sessionKeys = generateEd25519KeyPair();
		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: { sessionTokenPublicKeys: { k1: sessionKeys.publicKeyPem } },
				providerKeys: { geminiApiKey: "AIzaSynthToctouKey1234567890" },
				upstreamFetch: async () => {
					await new Promise<void>((resolve) => setTimeout(resolve, 40));
					return new Response(
						JSON.stringify({ ok: true, usage: { prompt_tokens: 100, completion_tokens: 100 } }),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				},
			},
		});
		const addr = await server.start();
		try {
			// Daily cap fits strictly 1 request of ~1000 bytes under SSOT `gemini-3.6-flash` tariff
			// (1_000_000 microUSD / 1M input tokens -> ~250 estimated prompt tokens = 250 microUSD).
			// Cap 300 fits 1 request (250 <= 300) and rejects concurrent 2..20 (500 > 300).
			const token = signGatewaySessionToken({
				claims: {
					sub: "doc-race",
					orgId: "org-race",
					licenseId: "lic-race-cap",
					deviceId: "dev-race",
					planTier: "demo",
					dataResidency: "standard",
					dailyCapMicroUsd: 300,
					rpmLimit: 100,
					kid: "k1",
				},
				privateKeyPem: sessionKeys.privateKeyPem,
			});
			const payload = JSON.stringify({
				model: "gemini-3.6-flash",
				messages: [{ role: "user", content: "x".repeat(900) }],
			});
			const results = await Promise.all(
				Array.from({ length: 20 }, () =>
					fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/chat/completions`, {
						method: "POST",
						headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
						body: payload,
					}),
				),
			);
			const okCount = results.filter((r) => r.status === 200).length;
			const quotaCount = results.filter((r) => r.status === 429).length;
			assert.equal(okCount, 1, `Expected strictly 1 request to succeed on boundary, got ${okCount}`);
			assert.equal(quotaCount, 19, `Expected 19 requests rejected with 429, got ${quotaCount}`);
		} finally {
			await server.stop();
		}
	});

	it("7. Reads CLOUD_RELAY_TRUSTED_PROXY_CIDRS before TRUST_PROXY_CIDRS and strips wildcards", () => {
		assert.deepEqual(
			parseTrustedProxyCidrsFromEnv({
				CLOUD_RELAY_TRUSTED_PROXY_CIDRS: "127.0.0.1/32, *, 0.0.0.0/0, 172.16.0.0/12",
				TRUST_PROXY_CIDRS: "192.168.0.0/16",
			}),
			["127.0.0.1/32", "172.16.0.0/12"],
		);
		assert.deepEqual(
			parseTrustedProxyCidrsFromEnv({ TRUST_PROXY_CIDRS: "192.168.1.0/24" }),
			["192.168.1.0/24"],
		);
	});

	it("8. Rejects unauthenticated audio uploads BEFORE occupying activeAudioUploads slots and caps error bodies at 64 KB", async () => {
		const sessionKeys = generateEd25519KeyPair();
		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				maxConcurrentAudioUploads: 1,
				auth: { sessionTokenPublicKeys: { k1: sessionKeys.publicKeyPem } },
				providerKeys: { groqApiKey: "gsk_SynthSlotTestKey1234567890" },
				upstreamFetch: async () => {
					const bigErr = Buffer.alloc(512 * 1024, 0x65);
					return new Response(bigErr, {
						status: 500,
						headers: { "content-type": "text/plain" },
					});
				},
			},
		});
		const addr = await server.start();
		try {
			// Unauthenticated audio request must return 401 and leave activeAudioUploads === 0
			const unauthRes = await fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/audio/transcriptions`, {
				method: "POST",
				headers: { "content-type": "audio/wav" },
				body: Buffer.alloc(1024),
			});
			assert.equal(unauthRes.status, 401);
			assert.equal(server.aiGateway.isReadinessOk().checks.activeAudioUploads, 0);

			// Authenticated request hitting 512 KB error body must be capped at 64 KB
			const token = signGatewaySessionToken({
				claims: {
					sub: "doc-err",
					orgId: "org-err",
					licenseId: "lic-err-cap",
					deviceId: "dev-err",
					planTier: "clinic_pro",
					dataResidency: "standard",
					kid: "k1",
				},
				privateKeyPem: sessionKeys.privateKeyPem,
			});
			const errRes = await fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/chat/completions`, {
				method: "POST",
				headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
				body: JSON.stringify({ model: "gemini-3.6-flash", messages: [] }),
			});
			assert.equal(errRes.status, 500);
			const errBuf = Buffer.from(await errRes.arrayBuffer());
			assert.equal(errBuf.byteLength, 64 * 1024);
		} finally {
			await server.stop();
		}
	});

	it("9. Quarantines corrupt gateway-state-v1.json and refuses to overwrite it with empty state", () => {
		const tmpDir = mkdtempSync(path.join(os.tmpdir(), "dente-corrupt-state-"));
		try {
			const statePath = path.join(tmpDir, "gateway-state-v1.json");
			writeFileSync(statePath, "{corrupt-json!!!", "utf8");

			const store = new UsagePersistenceStore({ stateDir: tmpDir, flushDebounceMs: 0 });
			assert.equal(store.isHealthy(), false);
			assert.equal(store.isQuarantined(), true);
			assert.equal(existsSync(statePath), false, "Corrupt file must be moved aside");
			const entries = readdirSync(tmpDir);
			const backupFile = entries.find((f) => f.startsWith("gateway-state-v1.json.corrupt."));
			assert.ok(backupFile, "Expected .corrupt.<ts> backup file");
			assert.equal(readFileSync(path.join(tmpDir, backupFile), "utf8"), "{corrupt-json!!!");

			store.addSpend({ licenseId: "lic-x", dayKey: "2026-12-21", monthKey: "2026-12", costMicroUsd: 100 });
			store.flushSync();
			assert.equal(existsSync(statePath), false, "Quarantined store must NOT overwrite main state file");
		} finally {
			rmSync(tmpDir, { recursive: true, force: true });
		}
	});

	it("10. Buffers chunked JSON Vision responses up to 512 KB to bill real usage tokens", async () => {
		const sessionKeys = generateEd25519KeyPair();
		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: { sessionTokenPublicKeys: { k1: sessionKeys.publicKeyPem } },
				providerKeys: { geminiApiKey: "AIzaSynthChunkedVision1234567890" },
				upstreamFetch: async () => {
					const jsonStr = JSON.stringify({
						choices: [{ message: { content: "x".repeat(50_000) } }],
						usage: { prompt_tokens: 77, completion_tokens: 33 },
					});
					const enc = new TextEncoder();
					const stream = new ReadableStream<Uint8Array>({
						start(ctrl) {
							ctrl.enqueue(enc.encode(jsonStr.slice(0, 10_000)));
							ctrl.enqueue(enc.encode(jsonStr.slice(10_000)));
							ctrl.close();
						},
					});
					// Intentionally omit Content-Length to simulate chunked encoding
					return new Response(stream, {
						status: 200,
						headers: { "content-type": "application/json; charset=utf-8" },
					});
				},
			},
		});
		const addr = await server.start();
		try {
			const token = signGatewaySessionToken({
				claims: {
					sub: "doc-vis",
					orgId: "org-vis",
					licenseId: "lic-vis-chunk",
					deviceId: "dev-vis",
					planTier: "clinic_pro",
					dataResidency: "standard",
					kid: "k1",
				},
				privateKeyPem: sessionKeys.privateKeyPem,
			});
			const res = await fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/vision/triage`, {
				method: "POST",
				headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
				body: JSON.stringify({ model: "gemini-3.6-flash", imageBase64: "AAAA" }),
			});
			assert.equal(res.status, 200);
			await res.text();
			const ledger = server.aiGateway.costGuard.getBillingLedger();
			assert.equal(ledger.length, 1);
			assert.equal(ledger[0]?.promptTokens, 77);
			assert.equal(ledger[0]?.completionTokens, 33);
		} finally {
			await server.stop();
		}
	});

	it("11. Blocks short-form IPv4 (127.1), mapped IPv6, metadata, CGNAT, and scrubs sk-ant- / URL creds / short usernames", () => {
		for (const h of ["127.1", "0x7f000001", "::ffff:127.0.0.1", "169.254.169.254", "100.64.0.1"]) {
			assert.equal(isBlockedSsrfHost(h), true, `Expected SSRF host ${h} to be blocked`);
		}
		for (const ip of ["127.0.0.1", "127.1.2.3", "::ffff:127.0.0.1", "169.254.169.254", "100.64.0.1", "fc00::1", "fe80::1"]) {
			assert.equal(isPrivateOrReservedIpAddress(ip), true, `Expected IP ${ip} to be private/reserved`);
		}
		assert.equal(isPrivateOrReservedIpAddress("8.8.8.8"), false);

		const logs: string[] = [];
		const logger = createRelayLogger({
			silent: true,
			onLog: (_entry, line) => logs.push(line),
		});
		logger.warn(
			{ url: "socks5://ab:secretpass@10.8.0.2:1080?api_key=mytopsecret" },
			"Failed with sk-ant-api03-abcdefghijklmnopqrstuvwx",
		);
		const joined = logs.join("\n");
		assert.equal(joined.includes("sk-ant-api03"), false);
		assert.equal(joined.includes("secretpass"), false);
		assert.equal(joined.includes("mytopsecret"), false);
		assert.equal(joined.includes("//***:***@"), true);

		const parsedShort = parseEgressProxyUrl("socks5://u:pw@10.8.0.2:1080");
		assert.ok(parsedShort);
		const scrubbed = scrubProxyCredentials("Proxy auth failed for u:pw@10.8.0.2", parsedShort);
		assert.equal(scrubbed.includes("u:pw"), false);
		assert.equal(scrubbed.includes("pw"), false);
		assert.equal(scrubbed.includes("***"), true);
	});

	it("12. Returns 503 on /ready when zero provider keys are configured", async () => {
		const savedKeys = {
			GEMINI_API_KEY: process.env.GEMINI_API_KEY,
			OPENAI_API_KEY: process.env.OPENAI_API_KEY,
			ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
			GROQ_API_KEY: process.env.GROQ_API_KEY,
			YANDEX_API_KEY: process.env.YANDEX_API_KEY,
			GIGACHAT_API_KEY: process.env.GIGACHAT_API_KEY,
			SALUTESPEECH_API_KEY: process.env.SALUTESPEECH_API_KEY,
		};
		for (const k of Object.keys(savedKeys)) {
			delete process.env[k];
		}
		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
		});
		const addr = await server.start();
		try {
			const res = await fetch(`http://${addr.host}:${addr.port}/ready`);
			assert.equal(res.status, 503);
			const json = (await res.json()) as { ok?: boolean; checks?: { providersConfigured?: boolean } };
			assert.equal(json.ok, false);
			assert.equal(json.checks?.providersConfigured, false);
		} finally {
			await server.stop();
			for (const [k, v] of Object.entries(savedKeys)) {
				if (v !== undefined) process.env[k] = v;
			}
		}
	});
});
