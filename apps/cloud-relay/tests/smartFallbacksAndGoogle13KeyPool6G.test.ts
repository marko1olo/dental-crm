/**
 * @file apps/cloud-relay/tests/smartFallbacksAndGoogle13KeyPool6G.test.ts
 * @description 6G mutation-killing tests for smart fallbacks & 13-key Google pool:
 *   1. Loads all 13 Google keys from GOOGLE_API_KEYS (without GEMINI_API_KEY!) -> /ready = 200,
 *      injects x-goog-api-key, and rotates across keys on 429.
 *   2. Isolated contour cooldowns: 429 on TTS (3 RPM) puts k1 on TTS cooldown (k2 serves next TTS)
 *      while k1 STILL serves text_vision, decisions, and live with ZERO cross-contamination!
 *   3. Cloptima asymmetry: strips legacy `vertex_ai/` prefix on upstream wire body;
 *      k1 returning 403/404 on gemini-4-hydrogen caches ONLY (k1, gemini-4-hydrogen) and fails over
 *      immediately to k2 (200), while k1 STILL serves gemini-3.5-flash-lite!
 *   4. dl.new k1 transient network error (`fetch failed`) -> fails over to dl.new k2 (200);
 *      when both dl.new keys fail, transparently fails over to Modular (200, x-dente-upstream-provider: modular).
 *   5. geminiLiveProxy: loads GOOGLE_API_KEYS 13-key pool, bills ACTUAL requested modelId from
 *      `setup.model` (or `?model=`) instead of hardcoded `gemini-2.0-flash-live-001`, and masks AQ.* secrets!
 *   6. 152-FZ rf_only physically returns 403 RF_ONLY_POLICY_VIOLATION with 0 outbound fetches across
 *      dl_new, modular, cloptima, gemini, and groq (including explicit providerHint="groq" on qwen/qwen3.8-27b
 *      and model="openai/gpt-oss-120b" without hint).
 *
 * SECURITY (Mandate 8af): 100% synthetic test keys ONLY — ZERO real credentials!
 */

import assert from "node:assert/strict";
import http from "node:http";
import { afterEach, beforeEach, describe, it } from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import {
	createCloudRelayServer,
	generateEd25519KeyPair,
	signAiGatewayHttpRequest,
	signGatewaySessionToken,
} from "../src/index.js";
import { maskKeysInText } from "../src/logger.js";
import { DEFAULT_RELAY_LLM_ROUTES, ManifestSignerService } from "../src/services/manifestSigner.js";
import { isBudgetOrQuotaExceeded403 } from "../src/services/providerKeyPool.js";
import {
	DEFAULT_ALLOWED_MODELS,
	inferProviderFromModelAndHint,
	resolveRfPolicyUpstreamRoute,
} from "../src/services/rfPolicyRouter.js";

const SYNTH_GOOGLE_13 = Array.from(
	{ length: 13 },
	(_, i) => `AQ.SynthPoolKey${String(i + 1).padStart(2, "0")}00001111222233334444555566667777`,
);
const SYNTH_CLOP_K1 = "clop_vk_SynthAsymmetryKey01_0000111122223333";
const SYNTH_CLOP_K2 = "clop_vk_SynthAsymmetryKey02_4444555566667777";
const SYNTH_DL_K1 = "dl_sk_synth01_aaaa1111_NetworkFailKey0000111122223333";
const SYNTH_DL_K2 = "dl_sk_synth02_bbbb2222_HealthyKey000000111122223333";
const SYNTH_MOD_K1 = "sk-mod-o-synth0-00112233445566778899aabbccddeeff00112233445566778899aabbccdd0101";
const SYNTH_GROQ_K1 = "gsk_SynthLiveGroqKey0000111122223333444455556666";

const ENV_KEYS = [
	"GOOGLE_API_KEYS",
	"GEMINI_API_KEYS",
	"GOOGLE_API_KEY",
	"GEMINI_API_KEY",
	"GROQ_API_KEYS",
	"GROQ_API_KEY",
	"MODULAR_API_KEYS",
	"MODULAR_CLOUD_API_KEYS",
	"CLOPTIMA_API_KEYS",
	"CLOPTIMA_AI_TOKENS",
	"DL_NEW_API_KEYS",
] as const;

describe("Smart Fallbacks, 13-Key Google Pool & Cloptima Asymmetry (6G)", () => {
	const savedEnv: Record<string, string | undefined> = {};

	beforeEach(() => {
		for (const k of ENV_KEYS) {
			savedEnv[k] = process.env[k];
			delete process.env[k];
		}
	});

	afterEach(() => {
		for (const k of ENV_KEYS) {
			const prev = savedEnv[k];
			if (prev === undefined) delete process.env[k];
			else process.env[k] = prev;
		}
	});

	it("1. Reads all 13 Google keys from GOOGLE_API_KEYS (no GEMINI_API_KEY), reports /ready=200, and rotates on 429", async () => {
		process.env.GOOGLE_API_KEYS = SYNTH_GOOGLE_13.join(",");
		const clinicKeys = generateEd25519KeyPair();
		const seenGoogKeys: string[] = [];

		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: {
					licenses: [
						{
							licenseId: "lic-g13",
							orgId: "org-g13",
							publicKeyPem: clinicKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "standard",
						},
					],
				},
				upstreamFetch: async (_url, init) => {
					const k = init.headers["x-goog-api-key"] ?? "";
					seenGoogKeys.push(k);
					if (seenGoogKeys.length <= 2) {
						return new Response(JSON.stringify({ error: { message: "429 RPM" } }), {
							status: 429,
							headers: { "content-type": "application/json", "retry-after": "60" },
						});
					}
					return new Response(
						JSON.stringify({ answers: { q: { noul: 0.2, confidence: 0.9 } } }),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				},
			},
		});

		const addr = await server.start();
		try {
			const readyRes = await fetch(`http://${addr.host}:${addr.port}/ready`);
			assert.equal(readyRes.status, 200, "GOOGLE_API_KEYS alone must make /ready return 200");
			const readyJson = (await readyRes.json()) as { checks?: { providersConfigured?: boolean } };
			assert.equal(readyJson.checks?.providersConfigured, true);

			const body = Buffer.from(
				JSON.stringify({
					model: "gemini-decision-1",
					input: [{ type: "text", text: "test" }],
					questions: { q: { type: "noul", instructions: "ok", criteria: { true_description: "y", false_description: "n" } } },
				}),
				"utf8",
			);
			const headers = signAiGatewayHttpRequest({
				licenseId: "lic-g13",
				privateKeyPem: clinicKeys.privateKeyPem,
				method: "POST",
				path: "/ai-gateway/v1/decisions",
				bodyBuffer: body,
			});
			const res = await fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/decisions`, {
				method: "POST",
				headers: { "content-type": "application/json", ...headers },
				body,
			});
			assert.equal(res.status, 200);
			assert.equal(seenGoogKeys.length, 3, "Must fail over cleanly across first two 429 keys to key #3");
			assert.equal(new Set(seenGoogKeys).size, 3, "Every retry must use a distinct Google key");
			assert.ok(seenGoogKeys.every((k) => k.startsWith("AQ.SynthPoolKey")));
		} finally {
			await server.stop();
		}
	});

	it("2. Isolates 429 TTS cooldowns from text_vision, decisions, and live contours", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const k1 = SYNTH_GOOGLE_13[0] ?? "";
		const k2 = SYNTH_GOOGLE_13[1] ?? "";
		const calls: Array<{ url: string; key: string }> = [];
		let rateLimitedKey = "";

		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: {
					licenses: [
						{
							licenseId: "lic-iso",
							orgId: "org-iso",
							publicKeyPem: clinicKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "standard",
						},
					],
				},
				providerKeys: { geminiApiKeys: [k1, k2] },
				upstreamFetch: async (url, init) => {
					const authKey = init.headers["x-goog-api-key"] ?? init.headers.Authorization?.replace(/^Bearer\s+/, "") ?? "";
					calls.push({ url, key: authKey });
					// First TTS key always hits 429; second TTS key succeeds; other contours succeed even on rateLimitedKey!
					if (url.includes("gemini-3.8-flash-tts") && (!rateLimitedKey || authKey === rateLimitedKey)) {
						rateLimitedKey = authKey;
						return new Response(JSON.stringify({ error: { message: "TTS 3 RPM" } }), {
							status: 429,
							headers: { "content-type": "application/json", "retry-after": "120" },
						});
					}
					return new Response(JSON.stringify({ ok: true, choices: [{ message: { content: "ok" } }], answers: {} }), {
						status: 200,
						headers: { "content-type": "application/json" },
					});
				},
			},
		});

		const addr = await server.start();
		try {
			const send = async (path: string, payload: Record<string, unknown>, sessionId: string) => {
				const buf = Buffer.from(JSON.stringify(payload), "utf8");
				const sig = signAiGatewayHttpRequest({
					licenseId: "lic-iso",
					privateKeyPem: clinicKeys.privateKeyPem,
					method: "POST",
					path,
					bodyBuffer: buf,
				});
				return fetch(`http://${addr.host}:${addr.port}${path}`, {
					method: "POST",
					headers: { "content-type": "application/json", "x-dente-session-id": sessionId, ...sig },
					body: buf,
				});
			};

			const ttsRes = await send(
				"/ai-gateway/gemini/v1beta/models/gemini-3.8-flash-tts:generateContent",
				{ contents: [{ parts: [{ text: "Тест" }] }] },
				"sess-tts-check",
			);
			assert.equal(ttsRes.status, 200);
			assert.ok(rateLimitedKey, "First TTS call must have hit 429 on one key and failed over to the second");
			assert.equal(
				server.aiGateway.keyPool.isKeyCoolingDown("gemini", "tts", "gemini-3.8-flash-tts", rateLimitedKey),
				true,
				"rateLimitedKey must be cooling down in TTS contour after 429",
			);
			assert.equal(
				server.aiGateway.keyPool.isKeyCoolingDown("gemini", "text_vision", "gemini-3.5-flash-lite", rateLimitedKey),
				false,
				"TTS 429 MUST NOT cool down text_vision contour",
			);
			assert.equal(
				server.aiGateway.keyPool.isKeyCoolingDown("gemini", "decisions", "gemini-decision-1", rateLimitedKey),
				false,
				"TTS 429 MUST NOT cool down decisions contour",
			);
			assert.equal(
				server.aiGateway.keyPool.isKeyCoolingDown("gemini", "live", "gemini-3.5-transcribe-live", rateLimitedKey),
				false,
				"TTS 429 MUST NOT cool down live contour",
			);

			// Verify rateLimitedKey is STILL immediately selected for text_vision / decisions / live
			const orderedText = server.aiGateway.keyPool.orderCandidateKeys("gemini", [rateLimitedKey], {
				sessionId: "sess-pin-rl",
				contour: "text_vision",
				model: "gemini-3.5-flash-lite",
			});
			assert.deepEqual(orderedText, [rateLimitedKey]);

			const decRes = await send(
				"/ai-gateway/v1/decisions",
				{
					model: "gemini-decision-1",
					input: [{ type: "text", text: "ok" }],
					questions: { q: { type: "noul", instructions: "ok", criteria: { true_description: "y", false_description: "n" } } },
				},
				"sess-tts-check",
			);
			assert.equal(decRes.status, 200);
			const decCall = calls.at(-1);
			assert.equal(decCall?.key, rateLimitedKey, "Same sticky session MUST keep using rateLimitedKey for Decisions");
		} finally {
			await server.stop();
		}
	});

	it("3. Cloptima strips vertex_ai/ on wire and caches per-(keyHash, model) 403/404 without poisoning allowed models", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const observedCalls: Array<{ key: string; model: string }> = [];
		let deniedKey = "";
		let denyStatus: 403 | 404 = 403;

		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: {
					licenses: [
						{
							licenseId: "lic-clop",
							orgId: "org-clop",
							publicKeyPem: clinicKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "standard",
						},
					],
				},
				providerKeys: { cloptimaApiKeys: [SYNTH_CLOP_K1, SYNTH_CLOP_K2] },
				upstreamFetch: async (_url, init) => {
					const key = (init.headers.Authorization ?? "").replace(/^Bearer\s+/, "");
					const parsed = JSON.parse(
						typeof init.body === "string" ? init.body : Buffer.from(init.body).toString("utf8"),
					) as { model: string };
					observedCalls.push({ key, model: parsed.model });
					// First key asked for gemini-4-hydrogen/gemini-4-neon returns 403/404; second key succeeds!
					if (
						(parsed.model === "gemini-4-hydrogen" || parsed.model === "gemini-4-neon") &&
						(!deniedKey || key === deniedKey)
					) {
						deniedKey = key;
						return new Response(JSON.stringify({ error: { message: "Model not allowed for virtual key" } }), {
							status: denyStatus,
							headers: { "content-type": "application/json" },
						});
					}
					return new Response(
						JSON.stringify({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				},
			},
		});

		const addr = await server.start();
		try {
			const send = async (model: string, provider?: string) => {
				const buf = Buffer.from(
					JSON.stringify({ model, ...(provider ? { provider } : {}), messages: [{ role: "user", content: "hi" }] }),
					"utf8",
				);
				const sig = signAiGatewayHttpRequest({
					licenseId: "lic-clop",
					privateKeyPem: clinicKeys.privateKeyPem,
					method: "POST",
					path: "/ai-gateway/v1/chat/completions",
					bodyBuffer: buf,
				});
				return fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/chat/completions`, {
					method: "POST",
					headers: { "content-type": "application/json", ...sig },
					body: buf,
				});
			};

			// 3a. vertex_ai/ prefix stripped on upstream wire
			const vertexRes = await send("vertex_ai/gemini-3.5-flash-lite");
			assert.equal(vertexRes.status, 200);
			assert.equal(observedCalls[0]?.model, "gemini-3.5-flash-lite", "vertex_ai/ MUST be stripped before calling Cloptima");

			// 3b. deniedKey 403 on gemini-4-hydrogen fails over to other key (200) and caches ONLY (deniedKey, gemini-4-hydrogen)
			observedCalls.length = 0;
			denyStatus = 403;
			const h4Res = await send("gemini-4-hydrogen", "cloptima");
			assert.equal(h4Res.status, 200);
			assert.ok(deniedKey);
			const otherKey = deniedKey === SYNTH_CLOP_K1 ? SYNTH_CLOP_K2 : SYNTH_CLOP_K1;
			assert.equal(
				server.aiGateway.keyPool.isKeyCoolingDown("cloptima", "text_vision", "gemini-4-hydrogen", deniedKey),
				true,
				"deniedKey must be cached negative for gemini-4-hydrogen",
			);
			assert.equal(
				server.aiGateway.keyPool.isKeyCoolingDown("cloptima", "text_vision", "gemini-3.5-flash-lite", deniedKey),
				false,
				"allowlist miss on gemini-4-hydrogen MUST NOT poison gemini-3.5-flash-lite",
			);

			// 3c. Subsequent gemini-4-hydrogen call skips deniedKey entirely and hits otherKey directly
			observedCalls.length = 0;
			const h4Again = await send("gemini-4-hydrogen", "cloptima");
			assert.equal(h4Again.status, 200);
			assert.deepEqual(observedCalls, [{ key: otherKey, model: "gemini-4-hydrogen" }]);

			// 3d. Also verify HTTP 404 triggers per-(keyHash, model) failover & negative cache
			observedCalls.length = 0;
			deniedKey = "";
			denyStatus = 404;
			const neonRes = await send("gemini-4-neon", "cloptima");
			assert.equal(neonRes.status, 200);
			assert.ok(deniedKey);
			assert.equal(
				server.aiGateway.keyPool.isKeyCoolingDown("cloptima", "text_vision", "gemini-4-neon", deniedKey),
				true,
				"HTTP 404 on Cloptima key must also cache per-(keyHash, model) negative",
			);
			assert.equal(
				server.aiGateway.keyPool.isKeyCoolingDown("cloptima", "text_vision", "gemini-3.5-flash-lite", deniedKey),
				false,
			);
		} finally {
			await server.stop();
		}
	});

	it("4. dl.new k1 transient fetch failure fails over to k2, and double failure fails over to Modular (same model)", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const seenAttempts: Array<{ url: string; key: string }> = [];
		let failBothDl = false;

		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: {
					licenses: [
						{
							licenseId: "lic-dl-mod",
							orgId: "org-dl-mod",
							publicKeyPem: clinicKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "standard",
						},
					],
				},
				providerKeys: {
					dlNewApiKeys: [SYNTH_DL_K1, SYNTH_DL_K2],
					modularApiKeys: [SYNTH_MOD_K1],
				},
				upstreamFetch: async (url, init) => {
					const key = (init.headers.Authorization ?? "").replace(/^Bearer\s+/, "");
					seenAttempts.push({ url, key });
					if (key === SYNTH_DL_K1) {
						throw new TypeError("fetch failed");
					}
					if (failBothDl && key === SYNTH_DL_K2) {
						throw new TypeError("fetch failed");
					}
					return new Response(
						JSON.stringify({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				},
			},
		});

		const addr = await server.start();
		try {
			const send = async () => {
				const buf = Buffer.from(
					JSON.stringify({
						model: "deepseek/deepseek-v4.1-flash-1214",
						provider: "dl_new",
						messages: [{ role: "user", content: "hi" }],
					}),
					"utf8",
				);
				const sig = signAiGatewayHttpRequest({
					licenseId: "lic-dl-mod",
					privateKeyPem: clinicKeys.privateKeyPem,
					method: "POST",
					path: "/ai-gateway/v1/chat/completions",
					bodyBuffer: buf,
				});
				return fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/chat/completions`, {
					method: "POST",
					headers: { "content-type": "application/json", ...sig },
					body: buf,
				});
			};

			// First call: k1 throws fetch failed -> k2 returns 200
			const res1 = await send();
			assert.equal(res1.status, 200);
			assert.equal(res1.headers.get("x-dente-upstream-provider"), "dl_new");

			// Clear cooldowns and fail BOTH dl.new keys -> transparently falls over to Modular!
			server.aiGateway.keyPool.clear();
			seenAttempts.length = 0;
			failBothDl = true;
			const res2 = await send();
			assert.equal(res2.status, 200);
			assert.equal(res2.headers.get("x-dente-upstream-provider"), "modular");
			assert.ok(seenAttempts.some((a) => a.url.includes("api.modular.com")));
			assert.equal(server.aiGateway.costGuard.getBillingLedger().at(-1)?.provider, "modular");
		} finally {
			await server.stop();
		}
	});

	it("5. geminiLiveProxy loads GOOGLE_API_KEYS, bills actual setup.model (not gemini-2.0-flash-live-001), and masks AQ.* secrets", async () => {
		process.env.GOOGLE_API_KEYS = SYNTH_GOOGLE_13.slice(0, 3).join(",");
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
				geminiLiveUpstreamUrl: `ws://127.0.0.1:${mockAddr.port}/bidi`,
				createUpstreamWs: (url) => new WebSocket(url),
			},
		});
		const addr = await server.start();
		try {
			const token = signGatewaySessionToken({
				claims: {
					sub: "doc-live-real-model",
					orgId: "org-live-m",
					licenseId: "lic-live-m",
					deviceId: "dev-live-m",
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
			ws.send(JSON.stringify({ setup: { model: "models/gemini-3.8-flash" } }));
			await new Promise<void>((resolve) => ws.once("message", () => resolve()));
			ws.close(1000, "done");
			await new Promise<void>((resolve) => setTimeout(resolve, 60));

			const ledger = server.aiGateway.costGuard.getBillingLedger();
			assert.equal(ledger.length, 1);
			assert.equal(ledger[0]?.modelId, "gemini-3.8-flash", "Billing must record actual setup.model");
			assert.notEqual(ledger[0]?.modelId, "gemini-2.0-flash-live-001");

			// Logger secret scrubbing check across all new formats
			const scrubbed = maskKeysInText(
				`err g=${SYNTH_GOOGLE_13[0]} c=${SYNTH_CLOP_K1} d=${SYNTH_DL_K1} m=${SYNTH_MOD_K1} k=keen_synth_00112233445566778899`,
			);
			assert.equal(scrubbed.includes("SynthPoolKey01"), false);
			assert.equal(scrubbed.includes("SynthAsymmetryKey01"), false);
			assert.equal(scrubbed.includes("NetworkFailKey"), false);
			assert.equal(scrubbed.includes("sk-mod-o-synth0"), false);
			assert.equal(scrubbed.includes("keen_synth"), false);
		} finally {
			await server.stop();
			await new Promise<void>((resolve) => mockUpstreamWss.close(() => mockUpstreamServer.close(() => resolve())));
		}
	});

	it("6. Honors explicit providerHint=groq on qwen/qwen3.8-27b, routes openai/gpt-oss-120b to Groq, blocks all foreign in rf_only (0 fetches), and drops dead Groq from manifest", () => {
		assert.equal(inferProviderFromModelAndHint("qwen/qwen3.8-27b", "groq"), "groq");
		assert.equal(inferProviderFromModelAndHint("qwen/qwen3.8-27b", "modular"), "modular");
		assert.equal(inferProviderFromModelAndHint("openai/gpt-oss-120b"), "groq");

		const groqRoute = resolveRfPolicyUpstreamRoute({
			kind: "chat",
			model: "openai/gpt-oss-120b",
			licenseDataResidency: "standard",
			providerKeys: { groqApiKeys: [SYNTH_GROQ_K1] },
		});
		assert.equal(groqRoute.allowed, true);
		if (groqRoute.allowed) {
			assert.equal(groqRoute.target.provider, "groq");
			assert.equal(groqRoute.target.endpointUrl, "https://api.groq.com/openai/v1/chat/completions");
		}

		for (const [model, providerHint] of [
			["deepseek/deepseek-v4.1-flash-1214", "dl_new"],
			["deepseek/deepseek-v4.1-flash-1214", "modular"],
			["gemini-3.8-flash", "cloptima"],
			["gemini-3.5-flash-lite", "gemini"],
			["qwen/qwen3.8-27b", "groq"],
			["openai/gpt-oss-120b", undefined],
		] as const) {
			const blocked = resolveRfPolicyUpstreamRoute({
				kind: "chat",
				model,
				providerHint,
				licenseDataResidency: "rf_only",
				providerKeys: {
					dlNewApiKeys: [SYNTH_DL_K1],
					modularApiKeys: [SYNTH_MOD_K1],
					cloptimaApiKeys: [SYNTH_CLOP_K1],
					geminiApiKeys: [SYNTH_GOOGLE_13[0] ?? ""],
					groqApiKeys: [SYNTH_GROQ_K1],
				},
			});
			assert.equal(blocked.allowed, false, `${model}/${providerHint} must be blocked under rf_only`);
			if (!blocked.allowed) {
				assert.equal(blocked.statusCode, 403);
				assert.equal(blocked.code, "RF_ONLY_POLICY_VIOLATION");
			}
		}

		// Manifest routes must not advertise dead Groq models
		for (const route of DEFAULT_RELAY_LLM_ROUTES) {
			assert.equal(route.models.includes("llama-3.3-70b-versatile"), false);
			assert.equal(route.models.includes("meta-llama/llama-4-scout-17b-16e-instruct"), false);
		}
	});

	it("7. Routes AgentRouter pool with opencode/1.18.25 User-Agent, max_tokens=100000, ключевое->главное filter, key failover, and rf_only 403", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const arK1 = "sk-SynthAgentRouterPoolKey01_000011112222";
		const arK2 = "sk-SynthAgentRouterPoolKey02_333344445555";
		const seen: Array<{
			ua: string | undefined;
			auth: string | undefined;
			maxTokens: unknown;
			content: unknown;
		}> = [];
		let firstKey = "";

		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: {
					licenses: [
						{
							licenseId: "lic-ar",
							orgId: "org-ar",
							publicKeyPem: clinicKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "standard",
						},
					],
				},
				providerKeys: { agentRouterApiKeys: [arK1, arK2] },
				upstreamFetch: async (url, init) => {
					assert.equal(url, "https://agentrouter.org/v1/chat/completions");
					const parsed = JSON.parse(
						typeof init.body === "string" ? init.body : Buffer.from(init.body).toString("utf8"),
					) as { max_tokens?: unknown; messages?: Array<{ content?: unknown }> };
					seen.push({
						ua: init.headers["User-Agent"],
						auth: init.headers.Authorization,
						maxTokens: parsed.max_tokens,
						content: parsed.messages?.[0]?.content,
					});
					if (!firstKey || init.headers.Authorization === firstKey) {
						firstKey = init.headers.Authorization ?? "";
						return new Response(JSON.stringify({ error: { message: "rate limit" } }), { status: 429 });
					}
					return new Response(
						JSON.stringify({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				},
			},
		});
		const addr = await server.start();
		try {
			const buf = Buffer.from(
				JSON.stringify({
					model: "deepseek-v4.1-flash-1214",
					provider: "agentrouter",
					messages: [{ role: "user", content: "Ключевое слово K02.1 и зуб 36" }],
				}),
				"utf8",
			);
			const sig = signAiGatewayHttpRequest({
				licenseId: "lic-ar",
				privateKeyPem: clinicKeys.privateKeyPem,
				method: "POST",
				path: "/ai-gateway/v1/chat/completions",
				bodyBuffer: buf,
			});
			const res = await fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/chat/completions`, {
				method: "POST",
				headers: { "content-type": "application/json", ...sig },
				body: buf,
			});
			assert.equal(res.status, 200);
			assert.equal(res.headers.get("x-dente-upstream-provider"), "agentrouter");
			assert.equal(seen.length, 2);
			assert.equal(seen[0]?.ua, "opencode/1.18.25");
			assert.equal(seen[0]?.maxTokens, 100_000);
			assert.equal(seen[0]?.content, "Главное слово K02.1 и зуб 36");
			assert.notEqual(seen[0]?.auth, seen[1]?.auth);

			// Verify DEFAULT_RELAY_LLM_ROUTES puts AgentRouter/DeepSeek #1 for smart & lite
			const smartRoute = DEFAULT_RELAY_LLM_ROUTES.find((r) => r.role === "smart");
			const liteRoute = DEFAULT_RELAY_LLM_ROUTES.find((r) => r.role === "lite");
			assert.equal(smartRoute?.provider, "agentrouter");
			assert.equal(smartRoute?.models[0], "deepseek-v4.1-flash");
			assert.equal(liteRoute?.provider, "agentrouter");
			assert.equal(liteRoute?.models[0], "deepseek-v4.1-flash");

			const blocked = resolveRfPolicyUpstreamRoute({
				kind: "chat",
				model: "deepseek-v4.1-flash-1214",
				providerHint: "agentrouter",
				licenseDataResidency: "rf_only",
				providerKeys: { agentRouterApiKeys: [arK1, arK2] },
			});
			assert.equal(blocked.allowed, false);
			if (!blocked.allowed) {
				assert.equal(blocked.statusCode, 403);
				assert.equal(blocked.code, "RF_ONLY_POLICY_VIOLATION");
			}
		} finally {
			await server.stop();
		}
	});

	it("8. AgentRouter HTTP 403 IP allowlist error fails over immediately to dl.new -> Modular without banning deepseek on other providers", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const arK1 = "sk-SynthArIpBlockedKey01_000011112222";
		const arK2 = "sk-SynthArIpBlockedKey02_333344445555";
		const dlK1 = "dl_sk_synth_ar_fb_01_000011112222";
		const modK1 = "sk-mod-o-synth0-00112233445566778899aabbccddeeff00112233445566778899aabbccdd9999";
		const calls: Array<{ url: string; model: unknown }> = [];

		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: {
					licenses: [
						{
							licenseId: "lic-ar-ip",
							orgId: "org-ar-ip",
							publicKeyPem: clinicKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "standard",
						},
					],
				},
				providerKeys: {
					agentRouterApiKeys: [arK1, arK2],
					dlNewApiKeys: [dlK1],
					modularApiKeys: [modK1],
				},
				upstreamFetch: async (url, init) => {
					const parsed = JSON.parse(
						typeof init.body === "string" ? init.body : Buffer.from(init.body).toString("utf8"),
					) as { model?: unknown };
					calls.push({ url, model: parsed.model });
					if (url.includes("agentrouter.org")) {
						return new Response(
							JSON.stringify({ error: { message: "您的 IP 不在令牌允许访问的列表中" } }),
							{ status: 403, headers: { "content-type": "application/json" } },
						);
					}
					if (url.includes("api.dl.new")) {
						return new Response(
							JSON.stringify({ error: { message: "temporary dl.new outage" } }),
							{ status: 503, headers: { "content-type": "application/json" } },
						);
					}
					if (url.includes("api.modular.com")) {
						return new Response(
							JSON.stringify({
								choices: [{ message: { content: "modular-ok" } }],
								usage: { prompt_tokens: 12, completion_tokens: 4 },
							}),
							{ status: 200, headers: { "content-type": "application/json" } },
						);
					}
					return new Response("unexpected host", { status: 500 });
				},
			},
		});
		const addr = await server.start();
		try {
			const buf = Buffer.from(
				JSON.stringify({
					model: "deepseek-v4.1-flash",
					provider: "agentrouter",
					messages: [{ role: "user", content: "Ключевое исследование" }],
				}),
				"utf8",
			);
			const sig = signAiGatewayHttpRequest({
				licenseId: "lic-ar-ip",
				privateKeyPem: clinicKeys.privateKeyPem,
				method: "POST",
				path: "/ai-gateway/v1/chat/completions",
				bodyBuffer: buf,
			});
			const res = await fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/chat/completions`, {
				method: "POST",
				headers: { "content-type": "application/json", ...sig },
				body: buf,
			});
			assert.equal(res.status, 200);
			assert.equal(res.headers.get("x-dente-upstream-provider"), "modular");
			assert.ok(calls.some((c) => c.url.includes("agentrouter.org") && c.model === "deepseek-v4.1-flash"));
			assert.ok(calls.some((c) => c.url.includes("api.dl.new") && c.model === "deepseek/deepseek-v4.1-flash-1214"));
			assert.ok(calls.some((c) => c.url.includes("api.modular.com") && c.model === "deepseek/deepseek-v4.1-flash-1214"));
			assert.equal(server.aiGateway.keyPool.isKeyCoolingDown("agentrouter", "text_vision", "deepseek-v4.1-flash", arK1), true);
			assert.equal(server.aiGateway.keyPool.isKeyCoolingDown("agentrouter", "text_vision", "deepseek-v4.1-flash", arK2), true);
			assert.equal(server.aiGateway.keyPool.isKeyCoolingDown("modular", "text_vision", "deepseek/deepseek-v4.1-flash-1214", modK1), false);
		} finally {
			await server.stop();
		}
	});

	it("9. Classifies OpenRouter HTTP 403 daily budget exceeded as global key cooldown and strips raw litellm/OpenrouterException JSON", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const orK1 = "sk-or-v1-synthBudgetExhaustedKey0000111122223333";
		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: {
					licenses: [
						{
							licenseId: "lic-or-budget",
							orgId: "org-or-budget",
							publicKeyPem: clinicKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "standard",
						},
					],
				},
				providerKeys: {
					openrouterApiKey: orK1,
				},
				upstreamFetch: async () =>
					new Response(
						JSON.stringify({
							error: {
								message: `litellm.APIError: OpenrouterException - Workspace daily budget of $7000.00 exceeded. key=${orK1}`,
							},
						}),
						{ status: 403, headers: { "content-type": "application/json" } },
					),
			},
		});
		const addr = await server.start();
		try {
			const buf = Buffer.from(
				JSON.stringify({
					model: "qwen/qwen3.5-flash",
					provider: "openrouter",
					messages: [{ role: "user", content: "Тест бюджета" }],
				}),
				"utf8",
			);
			const sig = signAiGatewayHttpRequest({
				licenseId: "lic-or-budget",
				privateKeyPem: clinicKeys.privateKeyPem,
				method: "POST",
				path: "/ai-gateway/v1/chat/completions",
				bodyBuffer: buf,
			});
			const res = await fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/chat/completions`, {
				method: "POST",
				headers: { "content-type": "application/json", ...sig },
				body: buf,
			});
			assert.equal(res.status, 403);
			const bodyText = await res.text();
			assert.equal(/litellm|openrouterexception|synthBudgetExhaustedKey/i.test(bodyText), false);
			const parsed = JSON.parse(bodyText) as { error?: { code?: string; message?: string } };
			assert.equal(parsed.error?.code, "UPSTREAM_BUDGET_EXCEEDED");
			assert.equal(
				server.aiGateway.keyPool.isKeyCoolingDown("openrouter", "text_vision", "moonshotai/kimi-k2", orK1),
				true,
				"HTTP 403 daily budget exceeded must cool down the key across ALL models/contours",
			);
		} finally {
			await server.stop();
		}
	});

	it("10. Rejects disallowed model IDs on /ws/gemini-live with close 1008 MODEL_NOT_ALLOWED before opening upstream WS", async () => {
		const sessionKeys = generateEd25519KeyPair();
		let upstreamConnections = 0;
		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: { sessionTokenPublicKeys: { k1: sessionKeys.publicKeyPem } },
				providerKeys: { geminiApiKeys: [SYNTH_GOOGLE_13[0] ?? ""] },
			},
			geminiLive: {
				createUpstreamWs: () => {
					upstreamConnections += 1;
					throw new Error("Must never open upstream WS for disallowed model");
				},
			},
		});
		const addr = await server.start();
		try {
			const token = signGatewaySessionToken({
				claims: {
					sub: "doc-ws-allow",
					orgId: "org-ws-allow",
					licenseId: "lic-ws-allow",
					deviceId: "dev-1",
					planTier: "clinic_pro",
					dataResidency: "standard",
					kid: "k1",
				},
				privateKeyPem: sessionKeys.privateKeyPem,
				ttlSec: 60,
			});
			const closeEvent = await new Promise<{ code: number; reason: string }>((resolve, reject) => {
				const ws = new WebSocket(
					`ws://${addr.host}:${addr.port}/ws/gemini-live?model=gemini-unlisted-bad-model`,
					{ headers: { authorization: `Bearer ${token}` } },
				);
				ws.once("close", (code, reason) => resolve({ code, reason: reason.toString("utf8") }));
				ws.once("error", reject);
			});
			assert.equal(closeEvent.code, 1008);
			assert.equal(closeEvent.reason, "MODEL_NOT_ALLOWED");
			assert.equal(upstreamConnections, 0);
		} finally {
			await server.stop();
		}
	});

	it("11. Aligns stt_live route and stt_cloud_live manifest slot with Live BiDi primary cascade and DEFAULT_ALLOWED_MODELS", () => {
		const sttRoute = DEFAULT_RELAY_LLM_ROUTES.find((r) => r.role === "stt_live");
		assert.ok(sttRoute, "DEFAULT_RELAY_LLM_ROUTES must define stt_live");
		assert.deepEqual(sttRoute.models.slice(0, 2), [
			"gemini-transcribe-live-1",
			"gemini-3.5-transcribe-live",
		]);
		for (const modelId of sttRoute.models) {
			assert.equal(
				DEFAULT_ALLOWED_MODELS.has(modelId),
				true,
				`stt_live model ${modelId} must be present in DEFAULT_ALLOWED_MODELS`,
			);
		}

		const signer = new ManifestSignerService();
		const snapshot = signer.getSignedManifestSnapshot();
		assert.deepEqual(snapshot.manifest.slots.stt_cloud_live.models.slice(0, 2), [
			"gemini-transcribe-live-1",
			"gemini-3.5-transcribe-live",
		]);
		for (const modelId of snapshot.manifest.slots.stt_cloud_live.models) {
			assert.equal(
				DEFAULT_ALLOWED_MODELS.has(modelId),
				true,
				`stt_cloud_live slot model ${modelId} must be present in DEFAULT_ALLOWED_MODELS`,
			);
		}
	});

	it("12. Matches decimal currency amounts in HTTP 403 budget regex without false-positiving across sentence boundaries", () => {
		const positiveMessages = [
			"Workspace daily budget of $7000.00 exceeded",
			"litellm.APIError: OpenrouterException - Workspace daily budget of $7,000.00 exceeded.",
			"Daily budget of 1500.50 USD exceeded",
			"Budget of €50,00 exceeded",
			"Workspace daily budget exceeded",
			"Budget exceeded",
			"Insufficient quota for organization",
			"spending limit reached",
			"Billing hard limit hit",
			"Credit balance is too low",
		];
		for (const msg of positiveMessages) {
			assert.equal(isBudgetOrQuotaExceeded403(403, msg), true, `Expected MATCH for: ${msg}`);
		}

		const negativeMessages = [
			"Workspace budget ok. IP limit exceeded.",
			"Workspace daily budget check passed. Model limit exceeded.",
			"Workspace daily budget of $7000.00 ok. IP limit exceeded.",
			"Your credit balance updated successfully.",
			"Model not allowed for virtual key",
			"Forbidden: invalid IP address",
		];
		for (const msg of negativeMessages) {
			assert.equal(isBudgetOrQuotaExceeded403(403, msg), false, `Expected NO match for: ${msg}`);
		}

		// Wrong HTTP status codes must never classify as 403 budget exhaustion
		assert.equal(isBudgetOrQuotaExceeded403(429, "Workspace daily budget of $7000.00 exceeded"), false);
		assert.equal(isBudgetOrQuotaExceeded403(404, "Workspace daily budget of $7000.00 exceeded"), false);
		assert.equal(isBudgetOrQuotaExceeded403(403, ""), false);
		assert.equal(isBudgetOrQuotaExceeded403(403, undefined), false);
	});

	it("13. Hot-reloads allowedModels, disabled routes, audio default, and GeminiLiveProxy default/allowlist on live updateCatalog()", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const sessionKeys = generateEd25519KeyPair();
		const seenModels: string[] = [];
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
							licenseId: "lic-hot",
							orgId: "org-hot",
							publicKeyPem: clinicKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "standard",
						},
					],
					sessionTokenPublicKeys: { k1: sessionKeys.publicKeyPem },
				},
				providerKeys: { geminiApiKeys: [SYNTH_GOOGLE_13[0] ?? ""] },
				upstreamFetch: async (_url, init) => {
					const parsed = JSON.parse(
						typeof init.body === "string" ? init.body : Buffer.from(init.body).toString("utf8"),
					) as { model?: string };
					if (parsed.model) seenModels.push(parsed.model);
					return new Response(
						JSON.stringify({ choices: [{ message: { content: "hot-ok" } }], usage: { prompt_tokens: 5, completion_tokens: 2 } }),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				},
			},
			geminiLive: {
				geminiLiveUpstreamUrl: `ws://127.0.0.1:${mockAddr.port}/bidi`,
				createUpstreamWs: (url) => new WebSocket(url),
			},
		});

		const addr = await server.start();
		try {
			const sendChat = async (model: string) => {
				const buf = Buffer.from(JSON.stringify({ model, messages: [{ role: "user", content: "hi" }] }), "utf8");
				const sig = signAiGatewayHttpRequest({
					licenseId: "lic-hot",
					privateKeyPem: clinicKeys.privateKeyPem,
					method: "POST",
					path: "/ai-gateway/v1/chat/completions",
					bodyBuffer: buf,
				});
				return fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/chat/completions`, {
					method: "POST",
					headers: { "content-type": "application/json", ...sig },
					body: buf,
				});
			};

			// Before hot-reload: brand-new model MUST be rejected 403
			assert.equal((await sendChat("gemini-99-hot")).status, 403);

			// Live updateCatalog adds gemini-99-hot, sets dynamic stt_live, and disables gemini-2.0-flash
			server.aiGateway.manifestSigner.updateCatalog({
				llmRoutes: [
					...DEFAULT_RELAY_LLM_ROUTES.filter((r) => r.role !== "stt_live").map((r) => ({
						...r,
						models: [...r.models],
					})),
					{
						role: "smart",
						provider: "gemini",
						models: ["gemini-99-hot"],
						rfCompliant: false,
						maxOutputTokens: 4096,
						enabled: true,
					},
					{
						role: "stt_live",
						provider: "gemini",
						models: ["gemini-99-live", "gemini-99-audio"],
						rfCompliant: false,
						maxOutputTokens: 2048,
						enabled: true,
					},
					{
						role: "lite",
						provider: "gemini",
						models: ["gemini-2.0-flash"],
						rfCompliant: false,
						maxOutputTokens: 2048,
						enabled: false,
					},
				],
			});

			// After hot-reload (same server instance!): gemini-99-hot -> 200, disabled gemini-2.0-flash -> 403
			assert.equal((await sendChat("gemini-99-hot")).status, 200);
			const disabledRes = await sendChat("gemini-2.0-flash");
			assert.equal(disabledRes.status, 403);

			// Audio request omitting `model` resolves dynamically to gemini-99-audio (non-"live" stt_live entry)
			// AND injects that model into the outbound JSON body sent upstream.
			const seenCountBeforeAudio = seenModels.length;
			const audioBuf = Buffer.from(JSON.stringify({ audioSeconds: 3 }), "utf8");
			const audioSig = signAiGatewayHttpRequest({
				licenseId: "lic-hot",
				privateKeyPem: clinicKeys.privateKeyPem,
				method: "POST",
				path: "/ai-gateway/v1/audio/transcriptions",
				bodyBuffer: audioBuf,
			});
			const audioRes = await fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/audio/transcriptions`, {
				method: "POST",
				headers: { "content-type": "application/json", ...audioSig },
				body: audioBuf,
			});
			assert.equal(audioRes.status, 200);
			assert.equal(seenModels.length, seenCountBeforeAudio + 1, "Audio upstream body must include resolved model");
			assert.equal(seenModels.at(-1), "gemini-99-audio", "Audio upstream body must carry defaultAudioModel");
			assert.equal(server.aiGateway.costGuard.getBillingLedger().at(-1)?.modelId, "gemini-99-audio");

			// GeminiLiveProxy immediately permits hot-reloaded gemini-99-live & uses it as dynamic default
			const wsToken = signGatewaySessionToken({
				claims: {
					sub: "doc-hot-live",
					orgId: "org-hot",
					licenseId: "lic-hot",
					deviceId: "dev-hot",
					planTier: "clinic_pro",
					dataResidency: "standard",
					kid: "k1",
				},
				privateKeyPem: sessionKeys.privateKeyPem,
				ttlSec: 60,
			});
			const ws = new WebSocket(`ws://${addr.host}:${addr.port}/ws/gemini-live`, {
				headers: { authorization: `Bearer ${wsToken}` },
			});
			await new Promise<void>((resolve, reject) => {
				ws.once("open", () => resolve());
				ws.once("error", reject);
			});
			ws.send(JSON.stringify({ realtimeInput: { text: "ping" } }));
			await new Promise<void>((resolve) => ws.once("message", () => resolve()));
			ws.close(1000, "done");
			await new Promise<void>((resolve) => setTimeout(resolve, 60));
			assert.equal(server.aiGateway.costGuard.getBillingLedger().at(-1)?.modelId, "gemini-99-live");

			// Disabled model must also be rejected by GeminiLiveProxy
			const closeEvent = await new Promise<{ code: number; reason: string }>((resolve, reject) => {
				const wsBad = new WebSocket(`ws://${addr.host}:${addr.port}/ws/gemini-live?model=gemini-2.0-flash`, {
					headers: { authorization: `Bearer ${wsToken}` },
				});
				wsBad.once("close", (code, reason) => resolve({ code, reason: reason.toString("utf8") }));
				wsBad.once("error", reject);
			});
			assert.equal(closeEvent.code, 1008);
			assert.equal(closeEvent.reason, "MODEL_NOT_ALLOWED");
		} finally {
			await server.stop();
			await new Promise<void>((resolve) => mockUpstreamWss.close(() => mockUpstreamServer.close(() => resolve())));
		}
	});

	it("14. Multipart audio forwards defaultAudioModel in header/body, replaces empty model field, preserves explicit form model, and keeps raw corrupt/RF guards", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const captured: Array<{
			url: string;
			modelHeader: string | undefined;
			bodyText: string;
			bodyLength: number;
		}> = [];

		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: {
					licenses: [
						{
							licenseId: "lic-mp-audio",
							orgId: "org-mp-audio",
							publicKeyPem: clinicKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "standard",
						},
					],
				},
				providerKeys: {
					geminiApiKeys: [SYNTH_GOOGLE_13[0] ?? ""],
					groqApiKey: "gsk_SynthMultipartAudio1234567890",
				},
				upstreamFetch: async (url, init) => {
					const rawBuf =
						typeof init.body === "string"
							? Buffer.from(init.body, "utf8")
							: Buffer.from(init.body);
					captured.push({
						url,
						modelHeader: init.headers["x-dente-model"],
						bodyText: rawBuf.toString("utf8"),
						bodyLength: rawBuf.byteLength,
					});
					return new Response(JSON.stringify({ text: "transcribed" }), {
						status: 200,
						headers: { "content-type": "application/json" },
					});
				},
			},
		});

		server.aiGateway.manifestSigner.updateCatalog({
			llmRoutes: [
				...DEFAULT_RELAY_LLM_ROUTES.filter((r) => r.role !== "stt_live").map((r) => ({
					...r,
					models: [...r.models],
				})),
				{
					role: "stt_live",
					provider: "gemini",
					models: ["gemini-99-live", "gemini-99-audio"],
					rfCompliant: false,
					maxOutputTokens: 2048,
					enabled: true,
				},
			],
		});

		const addr = await server.start();
		try {
			const boundary = "----denteAudioBoundary";
			const buildMultipart = (parts: ReadonlyArray<{ header: string; value: string }>) =>
				Buffer.from(
					parts
						.map((p) => `--${boundary}\r\n${p.header}\r\n\r\n${p.value}\r\n`)
						.join("") + `--${boundary}--\r\n`,
					"utf8",
				);
			const sendMultipart = async (
				path: string,
				body: Buffer,
				extraHeaders: Record<string, string> = {},
			) => {
				const sig = signAiGatewayHttpRequest({
					licenseId: "lic-mp-audio",
					privateKeyPem: clinicKeys.privateKeyPem,
					method: "POST",
					path,
					bodyBuffer: body,
				});
				return fetch(`http://${addr.host}:${addr.port}${path}`, {
					method: "POST",
					headers: {
						"content-type": `multipart/form-data; boundary=${boundary}`,
						...sig,
						...extraHeaders,
					},
					body,
				});
			};

			// A) Missing x-dente-model + valid multipart without model field
			const noModelBody = buildMultipart([
				{
					header: 'Content-Disposition: form-data; name="file"; filename="clip.wav"\r\nContent-Type: audio/wav',
					value: "RIFF-AUDIO-DATA",
				},
			]);
			assert.equal((await sendMultipart("/ai-gateway/v1/audio/transcriptions", noModelBody)).status, 200);
			const capA = captured.at(-1);
			assert.equal(capA?.modelHeader, "gemini-99-audio");
			assert.ok(capA?.bodyText.includes('Content-Disposition: form-data; name="model"\r\n\r\ngemini-99-audio\r\n'));
			assert.ok(capA?.bodyText.includes("RIFF-AUDIO-DATA"));
			assert.equal(server.aiGateway.costGuard.getBillingLedger().at(-1)?.modelId, "gemini-99-audio");

			// B) Whitespace x-dente-model + empty multipart model field -> single replaced field
			const emptyModelBody = buildMultipart([
				{
					header: 'Content-Disposition: form-data; name="model"',
					value: "   ",
				},
				{
					header: 'Content-Disposition: form-data; name="file"; filename="clip.wav"\r\nContent-Type: audio/wav',
					value: "WAV2",
				},
			]);
			assert.equal(
				(
					await sendMultipart("/ai-gateway/v1/audio/transcriptions", emptyModelBody, {
						"x-dente-model": "   ",
					})
				).status,
				200,
			);
			const capB = captured.at(-1);
			assert.equal(capB?.modelHeader, "gemini-99-audio");
			assert.equal((capB?.bodyText.match(/name="model"/gi) ?? []).length, 1);
			assert.ok(capB?.bodyText.includes('name="model"\r\n\r\ngemini-99-audio\r\n'));

			// C) Negative: missing x-dente-model + explicit model in FormData (groqWhisperProvider pattern)
			const explicitFormModelBody = buildMultipart([
				{
					header: 'Content-Disposition: form-data; name="file"; filename="speech.wav"\r\nContent-Type: audio/wav',
					value: "GROQ-WAV",
				},
				{
					header: 'Content-Disposition: form-data; name="model"',
					value: "whisper-large-v3-turbo",
				},
				{
					header: 'Content-Disposition: form-data; name="provider"',
					value: "groq_whisper",
				},
			]);
			assert.equal(
				(await sendMultipart("/ai-gateway/v1/audio/transcriptions", explicitFormModelBody)).status,
				200,
			);
			const capC = captured.at(-1);
			assert.ok(capC?.url.includes("api.groq.com"), `Expected Groq route, got ${capC?.url}`);
			assert.equal(capC?.modelHeader, "whisper-large-v3-turbo");
			assert.ok(capC?.bodyText.includes("whisper-large-v3-turbo"));
			assert.equal(capC?.bodyText.includes("gemini-99-audio"), false);
			assert.equal(server.aiGateway.costGuard.getBillingLedger().at(-1)?.modelId, "whisper-large-v3-turbo");

			// D) Negative: corrupt non-multipart body -> bytes unchanged, x-dente-model header still injected
			const rawCorrupt = Buffer.alloc(128, 0x41);
			assert.equal((await sendMultipart("/ai-gateway/v1/audio/transcriptions", rawCorrupt)).status, 200);
			const capD = captured.at(-1);
			assert.equal(capD?.modelHeader, "gemini-99-audio");
			assert.equal(capD?.bodyLength, rawCorrupt.byteLength);
			assert.equal(capD?.bodyText, rawCorrupt.toString("utf8"));

			// E) Negative: rf_only route with missing model and non-RF default -> 403 RF_ONLY_POLICY_VIOLATION, 0 upstream calls
			const callsBeforeRf = captured.length;
			const rfRes = await sendMultipart("/rf-gateway/v1/audio/transcriptions", noModelBody);
			assert.equal(rfRes.status, 403);
			const rfJson = (await rfRes.json()) as { error?: { code?: string } };
			assert.equal(rfJson.error?.code, "RF_ONLY_POLICY_VIOLATION");
			assert.equal(captured.length, callsBeforeRf);
		} finally {
			await server.stop();
		}
	});
});
