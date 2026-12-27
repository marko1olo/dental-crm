/**
 * @file apps/cloud-relay/tests/sealedVpsGatewayBatch1.test.ts
 * @description Red-Team & regression test suite for Sealed VPS AI Gateway (Batch 1):
 * - SSRF blocking (metadata IP, loopback, RFC1918, userinfo, decimal/hex IP, redirects, client baseUrl override, path traversal)
 * - Model allowlist & Anthropic/Gemini native/embeddings/RF gateway routing
 * - DGT1 short-lived tokens, device binding, persistent revocations across restart
 * - Zero billing on upstream 429/500 + Retry-After passthrough
 * - Split-chunk SSE usage extraction & drain backpressure
 * - WebSocket /ws/gemini-live auth BEFORE upstream open, query secret ban, rf_only block, frame relay
 * - Egress proxy URL masking and bypass on sovereign RF routes
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import {
	createCloudRelayServer,
	DEFAULT_RF_RELAY_BASE_URL,
	DEFAULT_SEALED_RELAY_BASE_URL,
	generateEd25519KeyPair,
	inferProviderFromModelAndHint,
	isBlockedSsrfHost,
	isPendingReleaseSha256,
	maskEgressProxyUrl,
	parseEgressProxyUrl,
	resolveRfPolicyUpstreamRoute,
	signGatewaySessionToken,
	validateUpstreamEndpointUrl,
	verifySignedManifestPayload,
} from "../src/index.js";

describe("Sealed VPS AI Gateway — Batch 1 Red-Team & Contract Suite", () => {
	it("1. Enforces manifest defaults (/ai-gateway/v1, /rf-gateway/v1), pending_release SHA-256 flags, and Ed25519 signature", async () => {
		const manifestKeys = generateEd25519KeyPair();
		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				manifest: {
					privateKeyPem: manifestKeys.privateKeyPem,
					publicKeyPem: manifestKeys.publicKeyPem,
					initialManifestSeq: 12,
				},
			},
		});
		const addr = await server.start();
		try {
			const res = await fetch(`http://${addr.host}:${addr.port}/v1/manifest`);
			assert.equal(res.status, 200);
			const manifest = (await res.json()) as import("../src/services/manifestSigner.js").RelayModelManifestV2;
			assert.equal(manifest.sealedRelayBaseUrl, DEFAULT_SEALED_RELAY_BASE_URL);
			assert.equal(manifest.rfRelayBaseUrl, DEFAULT_RF_RELAY_BASE_URL);
			assert.equal(manifest.sealedRelayBaseUrl, "https://relay.dentecrm.ru/ai-gateway/v1");
			assert.equal(manifest.rfRelayBaseUrl, "https://relay.dentecrm.ru/rf-gateway/v1");
			assert.ok(manifest.sttPackages.length >= 6);
			for (const pkg of manifest.sttPackages) {
				assert.equal(isPendingReleaseSha256(pkg.sha256), true);
			}
			assert.equal(
				verifySignedManifestPayload(manifest, manifestKeys.publicKeyPem),
				true,
			);
		} finally {
			await server.stop();
		}
	});

	it("2. Blocks SSRF vectors (metadata, private IP, userinfo, decimal/hex IP, unknown hosts, redirects, client baseUrl override, path traversal)", async () => {
		const blockedHosts = [
			"169.254.169.254",
			"127.0.0.1",
			"0.0.0.0",
			"10.0.0.5",
			"172.16.0.10",
			"192.168.1.1",
			"2130706433",
			"0x7f000001",
			"::1",
			"::ffff:169.254.169.254",
			"localhost",
			"metadata.google.internal",
		];
		for (const h of blockedHosts) {
			assert.equal(isBlockedSsrfHost(h), true, `Expected host ${h} to be blocked`);
		}

		const blockedUrls = [
			"http://169.254.169.254/latest/meta-data/",
			"https://169.254.169.254/latest/meta-data/",
			"https://api.openai.com@evil.example/v1/chat/completions",
			"https://evil.example/v1/chat/completions",
			"http://api.openai.com/v1/chat/completions",
			"https://[::1]:443/secret",
		];
		for (const url of blockedUrls) {
			const res = validateUpstreamEndpointUrl(url);
			assert.equal(res.ok, false, `Expected URL ${url} to be rejected`);
		}

		assert.equal(validateUpstreamEndpointUrl("https://api.openai.com/v1/chat/completions").ok, true);
		assert.equal(validateUpstreamEndpointUrl("https://api.anthropic.com/v1/messages").ok, true);
		assert.equal(
			validateUpstreamEndpointUrl("https://api.openai.com/v1/chat/completions", { requireRfHost: true }).ok,
			false,
		);
		assert.equal(
			validateUpstreamEndpointUrl("https://llm.api.cloud.yandex.net/foundationModels/v1/completion", {
				requireRfHost: true,
			}).ok,
			true,
		);

		const sessionKeys = generateEd25519KeyPair();
		let upstreamCalls = 0;
		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: {
					sessionTokenPublicKeys: { k1: sessionKeys.publicKeyPem },
				},
				upstreamFetch: async (url) => {
					upstreamCalls += 1;
					if (url.includes("embeddings")) {
						return new Response("", {
							status: 302,
							headers: { location: "http://169.254.169.254/latest/meta-data/" },
						});
					}
					return new Response(JSON.stringify({ ok: true }), { status: 200 });
				},
			},
		});
		const addr = await server.start();
		try {
			const token = signGatewaySessionToken({
				claims: {
					sub: "doc-1",
					orgId: "org-1",
					licenseId: "lic-1",
					deviceId: "dev-1",
					planTier: "clinic_pro",
					dataResidency: "standard",
					kid: "k1",
				},
				privateKeyPem: sessionKeys.privateKeyPem,
			});

			// 2a. Client baseUrl override -> 403 SSRF_TARGET_BLOCKED, 0 upstream calls
			const overrideRes = await fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/chat/completions`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					authorization: `Bearer ${token}`,
				},
				body: JSON.stringify({
					model: "gemini-3.6-flash",
					baseUrl: "http://169.254.169.254/latest/meta-data/",
					messages: [],
				}),
			});
			assert.equal(overrideRes.status, 403);
			assert.equal(upstreamCalls, 0);

			// 2b. Unapproved model -> 403 MODEL_NOT_ALLOWED, 0 upstream calls
			const badModelRes = await fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/chat/completions`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					authorization: `Bearer ${token}`,
				},
				body: JSON.stringify({
					model: "evil-arbitrary-model-999",
					messages: [],
				}),
			});
			assert.equal(badModelRes.status, 403);
			assert.equal(upstreamCalls, 0);

			// 2c. Gemini path traversal -> 403 SSRF_TARGET_BLOCKED, 0 upstream calls
			const traversalRes = await fetch(
				`http://${addr.host}:${addr.port}/ai-gateway/gemini/v1beta/models/..%2F..%2Fadmin:generateContent`,
				{
					method: "POST",
					headers: {
						"content-type": "application/json",
						authorization: `Bearer ${token}`,
					},
					body: JSON.stringify({ contents: [] }),
				},
			);
			assert.equal(traversalRes.status, 403);
			assert.equal(upstreamCalls, 0);

			// 2d. Upstream redirect to metadata IP -> 403 SSRF_TARGET_BLOCKED
			const redirectRes = await fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/embeddings`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					authorization: `Bearer ${token}`,
				},
				body: JSON.stringify({
					model: "text-embedding-3-small",
					input: "dental",
				}),
			});
			assert.equal(redirectRes.status, 403);
			const redirectBody = (await redirectRes.json()) as { error?: { code?: string } };
			assert.equal(redirectBody.error?.code, "SSRF_TARGET_BLOCKED");
		} finally {
			await server.stop();
		}
	});

	it("3. Routes Anthropic correctly, sends Gemini native with x-goog-api-key, and forces direct egress on /rf-gateway/v1/*", async () => {
		assert.equal(inferProviderFromModelAndHint("claude-sonnet-4-20250514"), "anthropic");
		const anth = resolveRfPolicyUpstreamRoute({
			kind: "chat",
			model: "claude-sonnet-4-20250514",
			licenseDataResidency: "standard",
			providerKeys: { anthropicApiKey: "sk-ant-synth-test" },
		});
		assert.equal(anth.allowed, true);
		if (anth.allowed) {
			assert.equal(anth.target.provider, "anthropic");
			assert.equal(anth.target.endpointUrl, "https://api.anthropic.com/v1/messages");
			assert.equal(anth.target.authHeaderName, "x-api-key");
			assert.equal(anth.target.extraHeaders["anthropic-version"], "2023-06-01");
			assert.equal(anth.target.useEgressProxy, true);
		}

		const rf = resolveRfPolicyUpstreamRoute({
			kind: "chat",
			model: "yandexgpt-lite",
			forceRfGateway: true,
			licenseDataResidency: "standard",
			providerKeys: { yandexApiKey: "ya-synth-key" },
		});
		assert.equal(rf.allowed, true);
		if (rf.allowed) {
			assert.equal(rf.target.useEgressProxy, false);
			assert.equal(rf.target.authHeaderValue, "Api-Key ya-synth-key");
		}

		const observed: Array<{ url: string; bypassProxy?: boolean | undefined; headers: Record<string, string> }> = [];
		const sessionKeys = generateEd25519KeyPair();
		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: { sessionTokenPublicKeys: { k1: sessionKeys.publicKeyPem } },
				providerKeys: {
					geminiApiKey: "AIzaSynthGeminiKey1234567890",
					yandexApiKey: "ya-synth-key",
				},
				upstreamFetch: async (url, init) => {
					observed.push({ url, bypassProxy: init.bypassProxy, headers: init.headers });
					return new Response(
						JSON.stringify({ ok: true, usage: { prompt_tokens: 10, completion_tokens: 5 } }),
						{ status: 200, headers: { "content-type": "application/json", "content-length": "58" } },
					);
				},
			},
		});
		const addr = await server.start();
		try {
			const token = signGatewaySessionToken({
				claims: {
					sub: "doc-1",
					orgId: "org-1",
					licenseId: "lic-1",
					deviceId: "dev-1",
					planTier: "clinic_pro",
					dataResidency: "standard",
					kid: "k1",
				},
				privateKeyPem: sessionKeys.privateKeyPem,
			});

			// Foreign model on /rf-gateway/v1/* -> 403 RF_ONLY_POLICY_VIOLATION
			const blockedRf = await fetch(`http://${addr.host}:${addr.port}/rf-gateway/v1/chat/completions`, {
				method: "POST",
				headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
				body: JSON.stringify({ model: "claude-sonnet-4-20250514", messages: [] }),
			});
			assert.equal(blockedRf.status, 403);
			assert.equal(observed.length, 0);

			// RF model on /rf-gateway/v1/* -> bypassProxy === true
			const okRf = await fetch(`http://${addr.host}:${addr.port}/rf-gateway/v1/chat/completions`, {
				method: "POST",
				headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
				body: JSON.stringify({ model: "yandexgpt-lite", messages: [] }),
			});
			assert.equal(okRf.status, 200);
			assert.equal(observed[0]?.bypassProxy, true);
			assert.ok(observed[0]?.url.includes("llm.api.cloud.yandex.net"));

			// Gemini native -> bypassProxy === false + x-goog-api-key header
			const okGemini = await fetch(
				`http://${addr.host}:${addr.port}/ai-gateway/gemini/v1beta/models/gemini-2.5-flash:generateContent`,
				{
					method: "POST",
					headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
					body: JSON.stringify({ contents: [] }),
				},
			);
			assert.equal(okGemini.status, 200);
			assert.equal(observed[1]?.bypassProxy, false);
			assert.equal(observed[1]?.headers["x-goog-api-key"], "AIzaSynthGeminiKey1234567890");
		} finally {
			await server.stop();
		}
	});

	it("4. Persists DGT1 revocations across restart, blocks expired/forged tokens, and charges 0 on upstream 429/500 with Retry-After passthrough", async () => {
		const tmpDir = mkdtempSync(path.join(os.tmpdir(), "dente-gw-persist-"));
		const sessionKeys = generateEd25519KeyPair();
		const otherKeys = generateEd25519KeyPair();
		const adminSecret = "super-secret-admin-key-123456";

		let nextUpstreamStatus: 200 | 429 | 500 = 429;
		const makeServer = () =>
			createCloudRelayServer({
				controlPlaneEnabled: false,
				silentLogs: true,
				controlPlaneAdminSecret: adminSecret,
				aiGateway: {
					persistence: { stateDir: tmpDir, flushDebounceMs: 0 },
					auth: { sessionTokenPublicKeys: { k1: sessionKeys.publicKeyPem } },
					providerKeys: { geminiApiKey: "AIzaSynthReadyCheckKey1234567890" },
					upstreamFetch: async () => {
						if (nextUpstreamStatus === 429) {
							return new Response(JSON.stringify({ error: "rate_limited" }), {
								status: 429,
								headers: { "content-type": "application/json", "retry-after": "17" },
							});
						}
						if (nextUpstreamStatus === 500) {
							return new Response(JSON.stringify({ error: "internal" }), {
								status: 500,
								headers: { "content-type": "application/json" },
							});
						}
						return new Response(
							JSON.stringify({ ok: true, usage: { prompt_tokens: 100, completion_tokens: 50 } }),
							{ status: 200, headers: { "content-type": "application/json", "content-length": "59" } },
						);
					},
				},
			});

		let server = makeServer();
		try {
			let addr = await server.start();

			const validToken = signGatewaySessionToken({
				claims: {
					sub: "doc-1",
					orgId: "org-1",
					licenseId: "lic-persist",
					deviceId: "dev-persist-1",
					planTier: "clinic_pro",
					dataResidency: "standard",
					kid: "k1",
					jti: "jti-to-revoke-0001",
				},
				privateKeyPem: sessionKeys.privateKeyPem,
			});

			const expiredToken = signGatewaySessionToken({
				claims: {
					sub: "doc-1",
					orgId: "org-1",
					licenseId: "lic-persist",
					deviceId: "dev-persist-1",
					planTier: "clinic_pro",
					dataResidency: "standard",
					kid: "k1",
					iat: Math.floor(Date.now() / 1000) - 7200,
					exp: Math.floor(Date.now() / 1000) - 3600,
				},
				privateKeyPem: sessionKeys.privateKeyPem,
			});

			const forgedToken = signGatewaySessionToken({
				claims: {
					sub: "doc-1",
					orgId: "org-1",
					licenseId: "lic-persist",
					deviceId: "dev-persist-1",
					planTier: "clinic_pro",
					dataResidency: "standard",
					kid: "k1",
				},
				privateKeyPem: otherKeys.privateKeyPem,
			});

			// Expired & forged tokens -> 401
			const expRes = await fetch(`http://${addr.host}:${addr.port}/v1/usage`, {
				headers: { authorization: `Bearer ${expiredToken}` },
			});
			assert.equal(expRes.status, 401);

			const forgedRes = await fetch(`http://${addr.host}:${addr.port}/v1/usage`, {
				headers: { authorization: `Bearer ${forgedToken}` },
			});
			assert.equal(forgedRes.status, 401);

			// Upstream 429 -> Retry-After forwarded, 0 billing
			nextUpstreamStatus = 429;
			const up429 = await fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/chat/completions`, {
				method: "POST",
				headers: { "content-type": "application/json", authorization: `Bearer ${validToken}` },
				body: JSON.stringify({ model: "gemini-3.6-flash", messages: [] }),
			});
			assert.equal(up429.status, 429);
			assert.equal(up429.headers.get("retry-after"), "17");
			assert.equal(server.aiGateway.costGuard.getBillingLedger().length, 0);
			assert.equal(server.aiGateway.costGuard.getLicenseDailySpendMicroUsd("lic-persist"), 0);

			// Upstream 500 -> 500 forwarded, 0 billing
			nextUpstreamStatus = 500;
			const up500 = await fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/chat/completions`, {
				method: "POST",
				headers: { "content-type": "application/json", authorization: `Bearer ${validToken}` },
				body: JSON.stringify({ model: "gemini-3.6-flash", messages: [] }),
			});
			assert.equal(up500.status, 500);
			assert.equal(server.aiGateway.costGuard.getBillingLedger().length, 0);
			assert.equal(server.aiGateway.costGuard.getLicenseDailySpendMicroUsd("lic-persist"), 0);

			// Revoke jti via admin endpoint
			const revokeRes = await fetch(`http://${addr.host}:${addr.port}/internal/revocations`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					"x-control-plane-admin-secret": adminSecret,
				},
				body: JSON.stringify({ kind: "jti", value: "jti-to-revoke-0001", reason: "stolen" }),
			});
			assert.equal(revokeRes.status, 201);

			// Restart server with same stateDir -> revocation MUST survive restart
			await server.stop();
			server = makeServer();
			addr = await server.start();

			const revokedRes = await fetch(`http://${addr.host}:${addr.port}/v1/usage`, {
				headers: { authorization: `Bearer ${validToken}` },
			});
			assert.equal(revokedRes.status, 403);
			const revokedJson = (await revokedRes.json()) as { error?: { code?: string } };
			assert.equal(revokedJson.error?.code, "TOKEN_REVOKED");

			const readyRes = await fetch(`http://${addr.host}:${addr.port}/ready`);
			assert.equal(readyRes.status, 200);
		} finally {
			await server.stop();
			rmSync(tmpDir, { recursive: true, force: true });
		}
	});

	it("5. Parses SSE usage even when JSON is split across TCP chunks", async () => {
		const sessionKeys = generateEd25519KeyPair();
		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: { sessionTokenPublicKeys: { k1: sessionKeys.publicKeyPem } },
				upstreamFetch: async () => {
					const enc = new TextEncoder();
					const fullEvent = `data: ${JSON.stringify({ usage: { prompt_tokens: 123, completion_tokens: 45 } })}\n\ndata: [DONE]\n\n`;
					const splitAt = Math.floor(fullEvent.length / 2);
					const stream = new ReadableStream<Uint8Array>({
						start(ctrl) {
							ctrl.enqueue(enc.encode(fullEvent.slice(0, splitAt)));
							setTimeout(() => {
								ctrl.enqueue(enc.encode(fullEvent.slice(splitAt)));
								ctrl.close();
							}, 10);
						},
					});
					return new Response(stream, {
						status: 200,
						headers: { "content-type": "text/event-stream; charset=utf-8" },
					});
				},
			},
		});
		const addr = await server.start();
		try {
			const token = signGatewaySessionToken({
				claims: {
					sub: "doc-sse",
					orgId: "org-sse",
					licenseId: "lic-sse",
					deviceId: "dev-sse",
					planTier: "clinic_pro",
					dataResidency: "standard",
					kid: "k1",
				},
				privateKeyPem: sessionKeys.privateKeyPem,
			});
			const res = await fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/chat/completions`, {
				method: "POST",
				headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
				body: JSON.stringify({ model: "gemini-3.6-flash", stream: true, messages: [] }),
			});
			assert.equal(res.status, 200);
			await res.text();
			const ledger = server.aiGateway.costGuard.getBillingLedger();
			assert.equal(ledger.length, 1);
			assert.equal(ledger[0]?.promptTokens, 123);
			assert.equal(ledger[0]?.completionTokens, 45);
		} finally {
			await server.stop();
		}
	});

	it("6. Guards /ws/gemini-live BEFORE upstream open (query secret ban, revoked DGT1, rf_only) and relays browser auth frame cleanly", async () => {
		const sessionKeys = generateEd25519KeyPair();
		const capturedLogs: string[] = [];
		let upstreamOpenCalls = 0;

		const mockUpstreamServer = http.createServer();
		const mockUpstreamWss = new WebSocketServer({ server: mockUpstreamServer });
		mockUpstreamWss.on("connection", (ws) => {
			ws.on("message", (msg, isBin) => {
				ws.send(msg, { binary: isBin });
			});
		});
		await new Promise<void>((resolve) => mockUpstreamServer.listen(0, "127.0.0.1", resolve));
		const mockAddr = mockUpstreamServer.address() as { port: number };
		const mockUpstreamUrl = `ws://127.0.0.1:${mockAddr.port}/bidi`;

		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			onLog: (_entry, serialized) => capturedLogs.push(serialized),
			aiGateway: {
				auth: { sessionTokenPublicKeys: { k1: sessionKeys.publicKeyPem } },
			},
			geminiLive: {
				geminiApiKey: "AIzaSynthWsSecretNeverLog99999",
				geminiLiveUpstreamUrl: mockUpstreamUrl,
				createUpstreamWs: (url) => {
					upstreamOpenCalls += 1;
					return new WebSocket(url);
				},
			},
		});
		server.aiGateway.authGuard.revoke({ kind: "jti", value: "jti-ws-revoked" });
		const addr = await server.start();

		try {
			// 6a. Query string key forbidden -> 401, 0 upstream calls
			const queryStatus = await new Promise<number>((resolve) => {
				const ws = new WebSocket(`ws://${addr.host}:${addr.port}/ws/gemini-live?key=leak`);
				ws.on("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
				ws.on("error", () => {});
			});
			assert.equal(queryStatus, 401);
			assert.equal(upstreamOpenCalls, 0);

			// 6b. Revoked DGT1 token in header -> 403, 0 upstream calls
			const revokedToken = signGatewaySessionToken({
				claims: {
					sub: "doc-ws",
					orgId: "org-ws",
					licenseId: "lic-ws",
					deviceId: "dev-ws",
					planTier: "clinic_pro",
					dataResidency: "standard",
					kid: "k1",
					jti: "jti-ws-revoked",
				},
				privateKeyPem: sessionKeys.privateKeyPem,
			});
			const revokedStatus = await new Promise<number>((resolve) => {
				const ws = new WebSocket(`ws://${addr.host}:${addr.port}/ws/gemini-live`, {
					headers: { authorization: `Bearer ${revokedToken}` },
				});
				ws.on("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
				ws.on("error", () => {});
			});
			assert.equal(revokedStatus, 403);
			assert.equal(upstreamOpenCalls, 0);

			// 6c. rf_only license -> 403, 0 upstream calls
			const rfToken = signGatewaySessionToken({
				claims: {
					sub: "doc-rf",
					orgId: "org-rf",
					licenseId: "lic-rf-ws",
					deviceId: "dev-rf",
					planTier: "clinic_pro",
					dataResidency: "rf_only",
					kid: "k1",
				},
				privateKeyPem: sessionKeys.privateKeyPem,
			});
			const rfStatus = await new Promise<number>((resolve) => {
				const ws = new WebSocket(`ws://${addr.host}:${addr.port}/ws/gemini-live`, {
					headers: { authorization: `Bearer ${rfToken}` },
				});
				ws.on("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
				ws.on("error", () => {});
			});
			assert.equal(rfStatus, 403);
			assert.equal(upstreamOpenCalls, 0);

			// 6d. Valid browser auth frame -> opens upstream, relays echo, logs 0 bytes of secret key
			const validToken = signGatewaySessionToken({
				claims: {
					sub: "doc-ok",
					orgId: "org-ok",
					licenseId: "lic-ok-ws",
					deviceId: "dev-ok",
					planTier: "clinic_pro",
					dataResidency: "standard",
					kid: "k1",
				},
				privateKeyPem: sessionKeys.privateKeyPem,
			});
			const echoed = await new Promise<string>((resolve, reject) => {
				const ws = new WebSocket(`ws://${addr.host}:${addr.port}/ws/gemini-live`);
				ws.once("open", () => {
					ws.send(JSON.stringify({ type: "auth", token: validToken }));
				});
				ws.on("message", (data) => {
					const text = data.toString("utf8");
					if (text.includes('"auth_ok"')) {
						ws.send("audio-echo-test");
						return;
					}
					ws.close();
					resolve(text);
				});
				ws.once("error", reject);
			});
			assert.equal(echoed, "audio-echo-test");
			assert.equal(upstreamOpenCalls, 1);
			assert.equal(capturedLogs.join("\n").includes("AIzaSynthWsSecretNeverLog99999"), false);
		} finally {
			await server.stop();
			await new Promise<void>((resolve) => mockUpstreamWss.close(() => mockUpstreamServer.close(() => resolve())));
		}
	});

	it("7. Masks egress proxy credentials properly", () => {
		const parsed = parseEgressProxyUrl("socks5://myuser:supersecretpass@10.8.0.2:1080");
		assert.ok(parsed);
		assert.equal(parsed.protocol, "socks5");
		assert.equal(parsed.host, "10.8.0.2");
		assert.equal(parsed.port, 1080);
		assert.equal(parsed.username, "myuser");
		assert.equal(parsed.password, "supersecretpass");
		const masked = maskEgressProxyUrl("socks5://myuser:supersecretpass@10.8.0.2:1080");
		assert.equal(masked, "socks5://***:***@10.8.0.2:1080");
		assert.equal(masked?.includes("supersecretpass"), false);
	});
});
