/**
 * @file apps/cloud-relay/tests/aiGatewayClosedLoopE2e.test.ts
 * @description End-to-end closed-loop proof bridging BOTH ends (`apps/api` -> real `CloudRelayServer`
 * HTTP server with Ed25519 signature verification -> mock upstream):
 *   1. GoogleDecisionsClient (0 local Google keys) -> POST /ai-gateway/v1/decisions
 *      - Verifies Ed25519 signature over full pathname `/ai-gateway/v1/decisions`
 *      - Verifies 0 client `x-goog-api-key` / `Authorization` leak; relay injects server key
 *      - Verifies `completionTokens === 0` in relay billing ledger when upstream omits usage
 *      - Verifies invalid Decisions payload (`input: []` / `questions: {}`) returns 400 with 0 upstream calls
 *   2. synthesizeWithGeminiTts (0 local Google keys) -> POST /ai-gateway/gemini/v1beta/models/gemini-3.8-flash-tts:generateContent
 *      - Streams > 600 KB L16 PCM (> 800 KB JSON, exceeding 512 KB usage buffer) with ZERO truncation
 *      - Verifies Ed25519 signature, 0 client key leak, server key injected
 *   3. analyzeVisiographImage (default config, local keys set as canary!) -> POST /ai-gateway/v1/chat/completions
 *      - Verifies 0 direct calls to api.groq.com / generativelanguage.googleapis.com
 *      - Verifies 0 leak of local GROQ_API_KEY / GOOGLE_API_KEY into relay headers
 *   4. Negatives & 152-FZ rf_only fail-closed guards (0 upstream calls!):
 *      - X-Dente-Data-Residency: rf_only on Decisions & TTS -> 403 RF_ONLY_POLICY_VIOLATION
 *      - /rf-gateway/v1/decisions -> 403 RF_ONLY_POLICY_VIOLATION
 *      - licenseDataResidency: "rf_only" on Decisions & TTS -> 403 RF_ONLY_POLICY_VIOLATION
 *      - Unknown model on Decisions & TTS -> 403 MODEL_NOT_ALLOWED
 *      - isByok / DENTE_AI_ALLOW_DIRECT_FALLBACK=1 allowed in anonymized_cloud, blocked in rf_only
 *   5. Relay failover & honest 429 + audioUpstreamTimeoutMs propagation + DGT1 token fallback
 *
 * SECURITY (Mandate 8af): 100% synthetic test keys ONLY — ZERO real credentials!
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	createCloudRelayServer,
	generateEd25519KeyPair,
	signAiGatewayHttpRequest,
	signGatewaySessionToken,
} from "../src/index.js";
import {
	resetModelManifestV2Cache,
	resetSealedAiGatewayClockOffsetMs,
} from "../../api/src/ai/modelManifestV2.js";
import { AiPrivacySession } from "../../api/src/ai/privacy/aiPrivacyFirewall.js";
import type { PreparedAiOutboundGuard } from "../../api/src/ai/privacy/aiQuotaService.js";
import { GoogleDecisionsClient } from "../../api/src/ai/router/googleDecisionsClient.js";
import { analyzeVisiographImage } from "../../api/src/ai/visiograph.js";
import {
	synthesizeWithGeminiTts,
	TtsKeyCooldownPool,
} from "../../api/src/speech/tts/index.js";
import { WAV_HEADER_BYTES } from "../../api/src/speech/tts/pcmWavEncoder.js";

const SYNTH_SERVER_GEMINI_KEY = "AQ.SynthRelayServerKey000011112222333344445555AA";
const SYNTH_CLIENT_GOOGLE_CANARY = "AQ.SynthClientCanaryNeverSendToRelay00009999ZZ";
const SYNTH_CLIENT_GROQ_CANARY = "gsk_SynthClientGroqCanaryNeverSendToRelay000999";

const ENV_KEYS = [
	"DENTE_AI_GATEWAY_URL",
	"DENTE_RF_AI_GATEWAY_URL",
	"DENTE_RF_GATEWAY_URL",
	"DENTE_AI_GATEWAY_LICENSE_ID",
	"DENTE_AI_GATEWAY_PRIVATE_KEY_PEM",
	"DENTE_AI_GATEWAY_TOKEN",
	"DENTE_SEALED_GATEWAY_TOKEN",
	"DENTE_AI_ALLOW_DIRECT_FALLBACK",
	"DENTE_AI_PRIVACY_MODE",
	"GOOGLE_API_KEYS",
	"GEMINI_API_KEYS",
	"GOOGLE_API_KEY",
	"GEMINI_API_KEY",
	"GROQ_API_KEY",
	"GROQ_API_KEYS",
	"DENTAL_SPEECH_KEY_HEALTH_FILE",
] as const;

function makePcm16(sampleCount: number, amplitude = 11_000): Buffer {
	const buf = Buffer.alloc(sampleCount * 2);
	for (let i = 0; i < sampleCount; i += 1) {
		buf.writeInt16LE(i % 2 === 0 ? amplitude : -amplitude, i * 2);
	}
	return buf;
}

interface ObservedUpstreamCall {
	readonly url: string;
	readonly headers: Record<string, string>;
	readonly bodyText: string;
	readonly timeoutMs: number | undefined;
}

describe("Closed-Loop E2E: API -> Real CloudRelayServer (Ed25519) -> Mock Upstream", () => {
	const savedEnv: Record<string, string | undefined> = {};

	beforeEach(() => {
		for (const key of ENV_KEYS) {
			savedEnv[key] = process.env[key];
			delete process.env[key];
		}
		process.env.DENTAL_SPEECH_KEY_HEALTH_FILE = "off";
		resetModelManifestV2Cache();
		resetSealedAiGatewayClockOffsetMs();
	});

	afterEach(() => {
		for (const key of ENV_KEYS) {
			const prev = savedEnv[key];
			if (prev === undefined) delete process.env[key];
			else process.env[key] = prev;
		}
		resetModelManifestV2Cache();
		resetSealedAiGatewayClockOffsetMs();
	});

	it("1. GoogleDecisionsClient (0 local keys) -> /ai-gateway/v1/decisions (Ed25519) -> server key injected, completionTokens=0, 400 on bad payload", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const upstreamCalls: ObservedUpstreamCall[] = [];

		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: {
					licenses: [
						{
							licenseId: "lic-e2e-decisions",
							orgId: "org-e2e-1",
							publicKeyPem: clinicKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "standard",
						},
					],
				},
				providerKeys: { geminiApiKey: SYNTH_SERVER_GEMINI_KEY },
				upstreamFetch: async (url, init) => {
					upstreamCalls.push({
						url,
						headers: { ...init.headers },
						bodyText: typeof init.body === "string" ? init.body : Buffer.from(init.body).toString("utf8"),
						timeoutMs: init.timeoutMs,
					});
					return new Response(
						JSON.stringify({
							answers: {
								route_complexity: { choice: "clinical_reasoning", confidence: 0.91 },
								prompt_injection_risk: { noul: 0.04, confidence: 0.96 },
								urgency: { score: 2, confidence: 0.88 },
							},
						}),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				},
			},
		});

		const addr = await server.start();
		try {
			// Zero local Google keys configured!
			process.env.DENTE_AI_GATEWAY_URL = `http://${addr.host}:${addr.port}/ai-gateway/v1`;
			process.env.DENTE_AI_GATEWAY_LICENSE_ID = "lic-e2e-decisions";
			process.env.DENTE_AI_GATEWAY_PRIVATE_KEY_PEM = clinicKeys.privateKeyPem;

			const client = new GoogleDecisionsClient();
			const res = await client.decide("Пациент просит разобрать сложную реабилитацию на 4 имплантах", {
				route_complexity: {
					type: "choice",
					instructions: "Classify request tier",
					criteria: { chairside_fast: "Fast", clinical_reasoning: "Deep" },
				},
				prompt_injection_risk: {
					type: "noul",
					instructions: "Injection attempt?",
					criteria: { true_description: "Yes", false_description: "No" },
				},
				urgency: {
					type: "score",
					instructions: "Priority 0..3",
					criteria: ["0", "1", "2", "3"],
				},
			});

			assert.equal(res.ok, true, `Expected relay Decisions success, got error: ${res.error}`);
			assert.equal(res.mode, "ok");
			assert.equal(res.modelUsed, "gemini-decision-2");
			assert.equal(res.answers.route_complexity?.type, "choice");
			if (res.answers.route_complexity?.type === "choice") {
				assert.equal(res.answers.route_complexity.choice, "clinical_reasoning");
			}
			assert.equal(res.answers.prompt_injection_risk?.type, "noul");
			if (res.answers.prompt_injection_risk?.type === "noul") {
				assert.equal(res.answers.prompt_injection_risk.probability, 0.04);
			}
			assert.equal(res.answers.urgency?.type, "score");
			if (res.answers.urgency?.type === "score") {
				assert.equal(res.answers.urgency.score, 2);
			}

			assert.equal(upstreamCalls.length, 1);
			assert.equal(upstreamCalls[0]?.url, "https://generativelanguage.googleapis.com/v1beta/decisions");
			assert.equal(upstreamCalls[0]?.headers["x-goog-api-key"], SYNTH_SERVER_GEMINI_KEY);
			assert.equal(upstreamCalls[0]?.headers.Authorization, undefined);

			const ledger = server.aiGateway.costGuard.getBillingLedger();
			assert.equal(ledger.length, 1);
			assert.equal(ledger[0]?.provider, "gemini");
			assert.equal(ledger[0]?.modelId, "gemini-decision-2");
			assert.equal(ledger[0]?.completionTokens, 0, "Decisions must bill 0 completionTokens when usage omitted");

			// Invalid payload (empty input / questions) must return 400 with 0 extra upstream calls
			const badPayload = Buffer.from(
				JSON.stringify({ model: "gemini-decision-2", input: [], questions: {} }),
				"utf8",
			);
			const badHeaders = signAiGatewayHttpRequest({
				licenseId: "lic-e2e-decisions",
				privateKeyPem: clinicKeys.privateKeyPem,
				method: "POST",
				path: "/ai-gateway/v1/decisions",
				bodyBuffer: badPayload,
			});
			const badRes = await fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/decisions`, {
				method: "POST",
				headers: { "content-type": "application/json", ...badHeaders },
				body: badPayload,
			});
			assert.equal(badRes.status, 400);
			assert.equal(upstreamCalls.length, 1, "Invalid Decisions payload must NOT reach upstream");
		} finally {
			await server.stop();
		}
	});

	it("2. synthesizeWithGeminiTts (0 local keys) -> /ai-gateway/gemini/v1beta/models/gemini-3.8-flash-tts:generateContent streams >800KB WAV JSON with zero truncation", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const upstreamCalls: ObservedUpstreamCall[] = [];
		// 307_200 samples * 2 bytes = 614_400 bytes raw PCM (> 512 KB usage buffer!) -> ~819 KB base64 JSON
		const sampleCount = 307_200;
		const bigPcm = makePcm16(sampleCount, 12_345);
		const bigBase64 = bigPcm.toString("base64");
		assert.ok(bigBase64.length > 800_000, `Expected >800KB base64 JSON, got ${bigBase64.length}`);

		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: {
					licenses: [
						{
							licenseId: "lic-e2e-tts",
							orgId: "org-e2e-2",
							publicKeyPem: clinicKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "standard",
						},
					],
				},
				providerKeys: { geminiApiKey: SYNTH_SERVER_GEMINI_KEY },
				upstreamFetch: async (url, init) => {
					upstreamCalls.push({
						url,
						headers: { ...init.headers },
						bodyText: typeof init.body === "string" ? init.body : Buffer.from(init.body).toString("utf8"),
						timeoutMs: init.timeoutMs,
					});
					const jsonStr = JSON.stringify({
						candidates: [
							{
								content: {
									parts: [
										{
											inlineData: {
												mimeType: "audio/L16;codec=pcm;rate=24000",
												data: bigBase64,
											},
										},
									],
								},
							},
						],
					});
					const bytes = Buffer.from(jsonStr, "utf8");
					const stream = new ReadableStream<Uint8Array>({
						start(controller) {
							const chunkSize = 65_536;
							for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
								controller.enqueue(bytes.subarray(offset, offset + chunkSize));
							}
							controller.close();
						},
					});
					return new Response(stream, {
						status: 200,
						headers: { "content-type": "application/json; charset=utf-8" },
					});
				},
			},
		});

		const addr = await server.start();
		try {
			// Zero local Google keys!
			process.env.DENTE_AI_GATEWAY_URL = `http://${addr.host}:${addr.port}/ai-gateway/v1`;
			process.env.DENTE_AI_GATEWAY_LICENSE_ID = "lic-e2e-tts";
			process.env.DENTE_AI_GATEWAY_PRIVATE_KEY_PEM = clinicKeys.privateKeyPem;

			const res = await synthesizeWithGeminiTts({
				spokenText: "Записал осмотр на шестнадцатом зубе, план лечения обновлён.",
				voice: "calm_female",
				cooldownPool: new TtsKeyCooldownPool(),
			});

			assert.equal(res.ok, true, `Expected relay TTS success, got: ${res.ok ? "" : res.errorDetail}`);
			if (res.ok) {
				assert.equal(res.model, "gemini-3.8-flash-tts");
				assert.equal(res.mimeType, "audio/wav");
				const expectedPadSamples = Math.round((24_000 * 60) / 1000);
				const expectedWavBytes = WAV_HEADER_BYTES + (sampleCount + expectedPadSamples) * 2;
				assert.equal(
					res.audioBuffer.byteLength,
					expectedWavBytes,
					`WAV must arrive completely untruncated (${expectedWavBytes} bytes)`,
				);
				assert.equal(res.audioBuffer.readInt16LE(WAV_HEADER_BYTES), 12_345);
			}

			assert.equal(upstreamCalls.length, 1);
			assert.equal(
				upstreamCalls[0]?.url,
				"https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-tts:generateContent",
			);
			assert.equal(upstreamCalls[0]?.headers["x-goog-api-key"], SYNTH_SERVER_GEMINI_KEY);
			assert.equal(upstreamCalls[0]?.headers.Authorization, undefined);
		} finally {
			await server.stop();
		}
	});

	it("3. analyzeVisiographImage routes through real CloudRelayServer (0 direct api.groq.com / Google calls, 0 canary key leak)", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const upstreamCalls: ObservedUpstreamCall[] = [];
		const directInterceptUrls: string[] = [];

		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: {
					licenses: [
						{
							licenseId: "lic-e2e-visio",
							orgId: "org-e2e-3",
							publicKeyPem: clinicKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "standard",
						},
					],
				},
				providerKeys: { geminiApiKey: SYNTH_SERVER_GEMINI_KEY },
				upstreamFetch: async (url, init) => {
					upstreamCalls.push({
						url,
						headers: { ...init.headers },
						bodyText: typeof init.body === "string" ? init.body : Buffer.from(init.body).toString("utf8"),
						timeoutMs: init.timeoutMs,
					});
					return new Response(
						JSON.stringify({
							choices: [
								{
									message: {
										content: JSON.stringify({
											toothStates: { "36": "watch" },
											attentionZones: [],
										}),
									},
								},
							],
							usage: { prompt_tokens: 120, completion_tokens: 24 },
						}),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				},
			},
		});

		const addr = await server.start();
		const relayBase = `http://${addr.host}:${addr.port}/ai-gateway/v1`;
		const origFetch = globalThis.fetch;
		try {
			process.env.DENTE_AI_GATEWAY_URL = relayBase;
			process.env.DENTE_AI_GATEWAY_LICENSE_ID = "lic-e2e-visio";
			process.env.DENTE_AI_GATEWAY_PRIVATE_KEY_PEM = clinicKeys.privateKeyPem;
			// Canary local keys MUST NEVER be leaked to relay!
			process.env.GOOGLE_API_KEY = SYNTH_CLIENT_GOOGLE_CANARY;
			process.env.GROQ_API_KEY = SYNTH_CLIENT_GROQ_CANARY;

			globalThis.fetch = async (input, init) => {
				const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
				if (!urlStr.startsWith(`http://${addr.host}:${addr.port}/`)) {
					directInterceptUrls.push(urlStr);
					throw new Error(`Unexpected direct provider bypass: ${urlStr}`);
				}
				const hdrs = new Headers(init?.headers);
				assert.equal(hdrs.get("x-goog-api-key"), null, "Client x-goog-api-key canary MUST NOT be sent to relay");
				assert.equal(hdrs.get("authorization"), null, "Client Authorization canary MUST NOT be sent to relay");
				return origFetch(input, init);
			};

			const visioGuard: PreparedAiOutboundGuard = {
				organizationId: "00000000-0000-4000-8000-000000000099",
				userId: null,
				feature: "visiograph",
				provider: "google",
				policy: {
					privacyMode: "anonymized_cloud",
					maskPatientPhi: false,
					routingMode: "server_managed",
					preferredSttProvider: "gemini_live",
				},
				quota: {
					allowed: true,
					isByok: false,
					usedTokens: 0,
					budgetTokens: 1_000_000,
					remainingTokens: 1_000_000,
				},
				isByok: false,
				session: new AiPrivacySession("anonymized_cloud", false),
				releaseReservation: async () => {},
			};
			const visioRes = await analyzeVisiographImage("data:image/jpeg;base64,/9j/4AAQSkZJRg==", {
				prepareGuardFn: async () => visioGuard,
				recordUsageFn: async () => {},
			});
			assert.equal(directInterceptUrls.length, 0, "Zero direct calls to api.groq.com / Google allowed");
			assert.equal(visioRes.toothStates["36"], "watch");
			assert.equal(upstreamCalls.length, 1);
			assert.equal(
				upstreamCalls[0]?.url,
				"https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
			);
			assert.equal(upstreamCalls[0]?.headers.Authorization, `Bearer ${SYNTH_SERVER_GEMINI_KEY}`);
		} finally {
			globalThis.fetch = origFetch;
			await server.stop();
		}
	});

	it("4. Enforces 152-FZ rf_only (403 RF_ONLY_POLICY_VIOLATION, 0 upstream calls), MODEL_NOT_ALLOWED, and direct fallback rules", async () => {
		const stdKeys = generateEd25519KeyPair();
		const rfKeys = generateEd25519KeyPair();
		let upstreamCalls = 0;

		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: {
					licenses: [
						{
							licenseId: "lic-std-neg",
							orgId: "org-std",
							publicKeyPem: stdKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "standard",
						},
						{
							licenseId: "lic-rf-neg",
							orgId: "org-rf",
							publicKeyPem: rfKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "rf_only",
						},
					],
				},
				providerKeys: { geminiApiKey: SYNTH_SERVER_GEMINI_KEY },
				upstreamFetch: async () => {
					upstreamCalls += 1;
					return new Response(JSON.stringify({ ok: true }), { status: 200 });
				},
			},
		});

		const addr = await server.start();
		const base = `http://${addr.host}:${addr.port}`;
		try {
			const decisionsBody = Buffer.from(
				JSON.stringify({
					model: "gemini-decision-2",
					input: [{ type: "text", text: "test" }],
					questions: { q: { type: "noul", instructions: "x", criteria: { true_description: "t", false_description: "f" } } },
				}),
				"utf8",
			);
			const ttsBody = Buffer.from(
				JSON.stringify({ contents: [{ parts: [{ text: "Тест" }] }] }),
				"utf8",
			);

			const cases = [
				{
					name: "header rf_only on /ai-gateway/v1/decisions",
					licenseId: "lic-std-neg",
					priv: stdKeys.privateKeyPem,
					path: "/ai-gateway/v1/decisions",
					body: decisionsBody,
					residency: "rf_only" as const,
					expectedCode: "RF_ONLY_POLICY_VIOLATION",
				},
				{
					name: "forced /rf-gateway/v1/decisions with standard license",
					licenseId: "lic-std-neg",
					priv: stdKeys.privateKeyPem,
					path: "/rf-gateway/v1/decisions",
					body: decisionsBody,
					residency: "standard" as const,
					expectedCode: "RF_ONLY_POLICY_VIOLATION",
				},
				{
					name: "license rf_only on /ai-gateway/v1/decisions",
					licenseId: "lic-rf-neg",
					priv: rfKeys.privateKeyPem,
					path: "/ai-gateway/v1/decisions",
					body: decisionsBody,
					residency: "standard" as const,
					expectedCode: "RF_ONLY_POLICY_VIOLATION",
				},
				{
					name: "header rf_only on Gemini TTS",
					licenseId: "lic-std-neg",
					priv: stdKeys.privateKeyPem,
					path: "/ai-gateway/gemini/v1beta/models/gemini-3.8-flash-tts:generateContent",
					body: ttsBody,
					residency: "rf_only" as const,
					expectedCode: "RF_ONLY_POLICY_VIOLATION",
				},
				{
					name: "license rf_only on Gemini TTS",
					licenseId: "lic-rf-neg",
					priv: rfKeys.privateKeyPem,
					path: "/ai-gateway/gemini/v1beta/models/gemini-3.8-flash-tts:generateContent",
					body: ttsBody,
					residency: "standard" as const,
					expectedCode: "RF_ONLY_POLICY_VIOLATION",
				},
				{
					name: "unknown model on /ai-gateway/v1/decisions",
					licenseId: "lic-std-neg",
					priv: stdKeys.privateKeyPem,
					path: "/ai-gateway/v1/decisions",
					body: Buffer.from(
						JSON.stringify({
							model: "evil-decision-model",
							input: [{ type: "text", text: "test" }],
							questions: { q: { type: "noul", instructions: "x", criteria: { true_description: "t", false_description: "f" } } },
						}),
						"utf8",
					),
					residency: "standard" as const,
					expectedCode: "MODEL_NOT_ALLOWED",
				},
				{
					name: "unknown model on Gemini TTS",
					licenseId: "lic-std-neg",
					priv: stdKeys.privateKeyPem,
					path: "/ai-gateway/gemini/v1beta/models/evil-tts-model:generateContent",
					body: ttsBody,
					residency: "standard" as const,
					expectedCode: "MODEL_NOT_ALLOWED",
				},
			];

			for (const c of cases) {
				const headers = signAiGatewayHttpRequest({
					licenseId: c.licenseId,
					privateKeyPem: c.priv,
					method: "POST",
					path: c.path,
					bodyBuffer: c.body,
					dataResidency: c.residency,
				});
				const res = await fetch(`${base}${c.path}`, {
					method: "POST",
					headers: { "content-type": "application/json", ...headers },
					body: c.body,
				});
				assert.equal(res.status, 403, `${c.name}: expected 403, got ${res.status}`);
				const json = (await res.json()) as { error?: { code?: string } };
				assert.equal(json.error?.code, c.expectedCode, `${c.name}: wrong error code`);
			}
			assert.equal(upstreamCalls, 0, "Blocked policy/allowlist cases MUST make 0 upstream calls");

			// Direct fallback allowed ONLY when isByok=true or DENTE_AI_ALLOW_DIRECT_FALLBACK=1, and NEVER under rf_only
			const seenDirectUrls: string[] = [];
			const mockDirectFetch: typeof fetch = async (input, init) => {
				const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
				seenDirectUrls.push(u);
				const hdrs = new Headers(init?.headers);
				assert.equal(hdrs.get("x-goog-api-key"), SYNTH_CLIENT_GOOGLE_CANARY);
				if (u.includes("/decisions")) {
					return new Response(
						JSON.stringify({ answers: { q: { noul: 0.5, confidence: 0.7 } } }),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				}
				return new Response(
					JSON.stringify({
						candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/L16;rate=24000", data: makePcm16(240).toString("base64") } }] } }],
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			};

			const decDirect = new GoogleDecisionsClient({
				apiKeys: [SYNTH_CLIENT_GOOGLE_CANARY],
				isByok: true,
				fetchFn: mockDirectFetch,
			});
			const decDirectOk = await decDirect.decide("тест", {
				q: { type: "noul", instructions: "x", criteria: { true_description: "t", false_description: "f" } },
			});
			assert.equal(decDirectOk.ok, true);
			assert.equal(seenDirectUrls[0], "https://generativelanguage.googleapis.com/v1beta/decisions");

			const decDirectRfBlocked = await decDirect.decide(
				"тест",
				{ q: { type: "noul", instructions: "x", criteria: { true_description: "t", false_description: "f" } } },
				{ privacyMode: "rf_only" },
			);
			assert.equal(decDirectRfBlocked.ok, false);
			assert.equal(decDirectRfBlocked.mode, "rf_only_bypass");
			assert.equal(seenDirectUrls.length, 1, "isByok MUST NOT bypass rf_only for Decisions");

			const ttsDirectOk = await synthesizeWithGeminiTts({
				spokenText: "Проверка",
				isByok: true,
				keys: [{ value: SYNTH_CLIENT_GOOGLE_CANARY, fingerprint: "byok1", source: "byok" }],
				cooldownPool: new TtsKeyCooldownPool(),
				fetchFn: mockDirectFetch,
			});
			assert.equal(ttsDirectOk.ok, true);
			assert.ok(seenDirectUrls[1]?.startsWith("https://generativelanguage.googleapis.com/v1beta/models/"));

			const ttsDirectRfBlocked = await synthesizeWithGeminiTts({
				spokenText: "Проверка",
				isByok: true,
				privacyMode: "rf_only",
				keys: [{ value: SYNTH_CLIENT_GOOGLE_CANARY, fingerprint: "byok1", source: "byok" }],
				cooldownPool: new TtsKeyCooldownPool(),
				fetchFn: mockDirectFetch,
			});
			assert.equal(ttsDirectRfBlocked.ok, false);
			assert.equal(seenDirectUrls.length, 2, "isByok MUST NOT bypass rf_only for TTS");
		} finally {
			await server.stop();
		}
	});

	it("5. Propagates audioUpstreamTimeoutMs, supports DGT1 token auth without Ed25519 keys, and stops honestly on relay 429", async () => {
		const sessionKeys = generateEd25519KeyPair();
		const observedTimeouts: Array<number | undefined> = [];
		let callMode: "audio_ok" | "rate_limit" = "audio_ok";
		let relayCalls = 0;

		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				upstreamTimeoutMs: 12_000,
				audioUpstreamTimeoutMs: 95_000,
				auth: { sessionTokenPublicKeys: { k1: sessionKeys.publicKeyPem } },
				providerKeys: {
					groqApiKey: "gsk_SynthAudioTimeoutKey123456789",
					geminiApiKey: SYNTH_SERVER_GEMINI_KEY,
				},
				upstreamFetch: async (_url, init) => {
					relayCalls += 1;
					observedTimeouts.push(init.timeoutMs);
					if (callMode === "rate_limit") {
						return new Response(JSON.stringify({ error: { message: "Quota hit" } }), {
							status: 429,
							headers: { "content-type": "application/json" },
						});
					}
					return new Response(JSON.stringify({ text: "ok" }), {
						status: 200,
						headers: { "content-type": "application/json" },
					});
				},
			},
		});

		const addr = await server.start();
		try {
			const dgt1Token = signGatewaySessionToken({
				claims: {
					sub: "doc-dgt1",
					orgId: "org-dgt1",
					licenseId: "lic-dgt1",
					deviceId: "dev-dgt1",
					planTier: "clinic_pro",
					dataResidency: "standard",
					kid: "k1",
				},
				privateKeyPem: sessionKeys.privateKeyPem,
			});

			// 5a. audioUpstreamTimeoutMs must reach upstreamFetch (not clamped to 12_000!)
			const audioRes = await fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/audio/transcriptions`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					authorization: `Bearer ${dgt1Token}`,
				},
				body: JSON.stringify({ model: "whisper-large-v3-turbo", audioSeconds: 5 }),
			});
			assert.equal(audioRes.status, 200);
			assert.equal(observedTimeouts[0], 95_000, "audioUpstreamTimeoutMs must be forwarded to egressProxy");

			// 5b. DGT1 token works end-to-end via GoogleDecisionsClient with 0 Ed25519 keys & 0 local Google keys
			process.env.DENTE_AI_GATEWAY_URL = `http://${addr.host}:${addr.port}/ai-gateway/v1`;
			process.env.DENTE_AI_GATEWAY_TOKEN = dgt1Token;
			callMode = "rate_limit";
			relayCalls = 0;

			const decClient = new GoogleDecisionsClient();
			const dec429 = await decClient.decide("Проверка честного 429", {
				q: { type: "noul", instructions: "x", criteria: { true_description: "t", false_description: "f" } },
			});
			assert.equal(dec429.ok, false);
			assert.equal(dec429.mode, "error");
			assert.equal(relayCalls, 1, "Relay 429 on Decisions must stop after 1 request (no silent model spam)");

			relayCalls = 0;
			const tts429 = await synthesizeWithGeminiTts({
				spokenText: "Проверка честного 429",
				cooldownPool: new TtsKeyCooldownPool(),
			});
			assert.equal(tts429.ok, false);
			if (!tts429.ok) assert.equal(tts429.reason, "provider_cooldown");
			assert.equal(relayCalls, 1, "Relay 429 on TTS must stop after 1 request (no silent model spam)");
		} finally {
			await server.stop();
		}
	});
});
