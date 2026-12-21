import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { resetModelManifestV2Cache } from "../../../ai/modelManifestV2.js";
import { runAiVoiceTester } from "./networkIntegrationTesters.js";
import type { TesterExecutionContext } from "./testerUtils.js";

const ENV_KEYS = [
	"DENTE_AI_GATEWAY_URL",
	"DENTE_RF_AI_GATEWAY_URL",
	"DENTE_RF_GATEWAY_URL",
	"DENTE_AI_GATEWAY_TOKEN",
	"DENTE_SEALED_GATEWAY_TOKEN",
	"DENTE_AI_GATEWAY_LICENSE_ID",
	"DENTE_AI_GATEWAY_PRIVATE_KEY_PEM",
	"DENTE_AI_ALLOW_DIRECT_FALLBACK",
	"GEMINI_API_KEY",
	"GROQ_API_KEY",
] as const;

let orgCounter = 0;

function makeCtx(params: {
	readonly settings?: ReadonlyMap<string, unknown>;
	readonly secrets?: ReadonlyMap<string, string>;
	readonly overrides?: TesterExecutionContext["overrides"];
	readonly fetchFn: typeof fetch;
}): TesterExecutionContext {
	orgCounter += 1;
	return {
		organizationId: `ai-voice-tester-org-${orgCounter}`,
		canonicalTarget: "ai_voice",
		rawTarget: "ai_voice",
		settings: params.settings ?? new Map(),
		secrets: params.secrets ?? new Map(),
		overrides: params.overrides ?? {},
		fetchFn: params.fetchFn,
	};
}

describe("runAiVoiceTester — Sealed VPS Gateway, BYOK header safety, privacy & errors", () => {
	const savedEnv: Record<string, string | undefined> = {};

	beforeEach(() => {
		for (const key of ENV_KEYS) {
			savedEnv[key] = process.env[key];
			delete process.env[key];
		}
		resetModelManifestV2Cache();
	});

	afterEach(() => {
		for (const key of ENV_KEYS) {
			const prev = savedEnv[key];
			if (prev === undefined) delete process.env[key];
			else process.env[key] = prev;
		}
		resetModelManifestV2Cache();
	});

	it("returns not_configured when neither gateway nor BYOK is set even if GEMINI_API_KEY exists in env", async () => {
		process.env.GEMINI_API_KEY = "AIza_env_should_not_be_used_directly";
		const calls: string[] = [];
		const result = await runAiVoiceTester(
			makeCtx({
				fetchFn: async (input) => {
					calls.push(String(input));
					return new Response("{}", { status: 200 });
				},
			}),
		);
		assert.equal(result.ok, false);
		assert.equal(result.status, "not_configured");
		assert.equal(result.technicalDetail?.code, "AI_KEY_NOT_CONFIGURED");
		assert.equal(calls.length, 0);
	});

	it("probes Sealed VPS Gateway /ready (fallback /v1/manifest on 404) without calling googleapis.com", async () => {
		process.env.DENTE_AI_GATEWAY_URL = "https://gw.dentecrm.test:8443/proxy/ai-gateway/v1";
		process.env.DENTE_AI_GATEWAY_TOKEN = "DGT1.secret.gateway.token";
		process.env.GEMINI_API_KEY = "AIza_server_key_must_stay_unused";

		const captured: Array<{ url: string; auth: string | null }> = [];
		const result = await runAiVoiceTester(
			makeCtx({
				fetchFn: async (input, init) => {
					const url = String(input);
					const headers = new Headers(init?.headers);
					captured.push({ url, auth: headers.get("authorization") });
					if (url.endsWith("/ready")) {
						return new Response("Not Found", { status: 404 });
					}
					return new Response(JSON.stringify({ manifestVersion: 2 }), {
						status: 200,
						headers: { "content-type": "application/json" },
					});
				},
			}),
		);

		assert.equal(result.ok, true);
		assert.equal(result.status, "ok");
		assert.equal(result.technicalDetail?.code, "AI_GATEWAY_OK");
		assert.equal(captured.length, 2);
		assert.equal(captured[0]?.url, "https://gw.dentecrm.test:8443/proxy/ready");
		assert.equal(captured[1]?.url, "https://gw.dentecrm.test:8443/proxy/v1/manifest");
		assert.equal(captured[0]?.auth, "Bearer DGT1.secret.gateway.token");
		assert.equal(captured.some((c) => c.url.includes("googleapis.com")), false);
		assert.equal(captured.some((c) => c.url.includes("key=")), false);
	});

	it("sends explicit BYOK Gemini key strictly via x-goog-api-key header, never in ?key= query", async () => {
		const byokKey = "AIza_explicit_byok_test_key_9999";
		let capturedUrl = "";
		let capturedHeader: string | null = null;
		const result = await runAiVoiceTester(
			makeCtx({
				overrides: { apiKey: byokKey, provider: "gemini" },
				fetchFn: async (input, init) => {
					capturedUrl = String(input);
					capturedHeader = new Headers(init?.headers).get("x-goog-api-key");
					return new Response(JSON.stringify({ models: [] }), { status: 200 });
				},
			}),
		);

		assert.equal(result.ok, true);
		assert.equal(result.technicalDetail?.code, "AI_VOICE_OK");
		assert.equal(capturedUrl, "https://generativelanguage.googleapis.com/v1beta/models");
		assert.equal(capturedUrl.includes("key="), false);
		assert.equal(capturedUrl.includes(byokKey), false);
		assert.equal(capturedHeader, byokKey);
	});

	it("allows direct env probe only when DENTE_AI_ALLOW_DIRECT_FALLBACK=1 and uses x-goog-api-key header", async () => {
		process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
		process.env.GEMINI_API_KEY = "AIza_direct_fallback_key_1234";
		let capturedUrl = "";
		let capturedHeader: string | null = null;

		const result = await runAiVoiceTester(
			makeCtx({
				fetchFn: async (input, init) => {
					capturedUrl = String(input);
					capturedHeader = new Headers(init?.headers).get("x-goog-api-key");
					return new Response(JSON.stringify({ models: [] }), { status: 200 });
				},
			}),
		);

		assert.equal(result.ok, true);
		assert.equal(capturedUrl, "https://generativelanguage.googleapis.com/v1beta/models");
		assert.equal(capturedUrl.includes("key="), false);
		assert.equal(capturedHeader, "AIza_direct_fallback_key_1234");
	});

	it("handles 401/403, 429 and timeout errors without leaking secrets in summaryRu", async () => {
		const secret = "AIza_super_secret_must_never_leak_777";
		const res401 = await runAiVoiceTester(
			makeCtx({
				overrides: { apiKey: secret },
				fetchFn: async () => new Response("Unauthorized", { status: 401 }),
			}),
		);
		assert.equal(res401.ok, false);
		assert.equal(res401.status, "error");
		assert.equal(res401.technicalDetail?.code, "AI_VOICE_UNAUTHORIZED");
		assert.equal(res401.summaryRu.includes(secret), false);

		const res429 = await runAiVoiceTester(
			makeCtx({
				overrides: { apiKey: secret },
				fetchFn: async () => new Response("Too Many Requests", { status: 429 }),
			}),
		);
		assert.equal(res429.ok, false);
		assert.equal(res429.status, "error");
		assert.equal(res429.technicalDetail?.code, "AI_VOICE_RATE_LIMITED");
		assert.equal(res429.summaryRu.includes(secret), false);

		const resTimeout = await runAiVoiceTester(
			makeCtx({
				overrides: { apiKey: secret },
				fetchFn: async () => {
					const err = new Error(`Network failed with ${secret}`);
					err.name = "TypeError";
					throw err;
				},
			}),
		);
		assert.equal(resTimeout.ok, false);
		assert.equal(resTimeout.status, "offline");
		assert.equal(resTimeout.summaryRu.includes(secret), false);
		assert.equal(resTimeout.summaryRu.includes("[redacted]"), true);

		const resAbort = await runAiVoiceTester(
			makeCtx({
				overrides: { apiKey: secret },
				fetchFn: async () => {
					const err = new Error("Aborted");
					err.name = "TimeoutError";
					throw err;
				},
			}),
		);
		assert.equal(resAbort.ok, false);
		assert.equal(resAbort.status, "offline");
		assert.equal(resAbort.technicalDetail?.code, "TIMEOUT_5S");
	});

	it("enforces rf_only and disabled policies before outbound calls and probes RF gateway cleanly", async () => {
		const calls: Array<{ url: string; residency: string | null }> = [];
		const rfSettings = new Map<string, unknown>([["ai.privacy.compliance_mode", "rf_only"]]);

		const blockedForeign = await runAiVoiceTester(
			makeCtx({
				settings: rfSettings,
				overrides: { provider: "gemini_live", apiKey: "AIza_blocked" },
				fetchFn: async (input) => {
					calls.push({ url: String(input), residency: null });
					return new Response("{}", { status: 200 });
				},
			}),
		);
		assert.equal(blockedForeign.ok, false);
		assert.equal(blockedForeign.technicalDetail?.code, "AI_PRIVACY_RF_ONLY_BLOCKED");
		assert.equal(calls.length, 0);

		const blockedForeignUrl = await runAiVoiceTester(
			makeCtx({
				settings: rfSettings,
				overrides: { endpointUrl: "https://generativelanguage.googleapis.com/v1beta" },
				fetchFn: async (input) => {
					calls.push({ url: String(input), residency: null });
					return new Response("{}", { status: 200 });
				},
			}),
		);
		assert.equal(blockedForeignUrl.ok, false);
		assert.equal(blockedForeignUrl.technicalDetail?.code, "AI_PRIVACY_RF_ONLY_BLOCKED");
		assert.equal(calls.length, 0);

		process.env.DENTE_RF_AI_GATEWAY_URL = "https://relay.dentecrm.ru/rf-gateway/v1";
		const rfOk = await runAiVoiceTester(
			makeCtx({
				settings: rfSettings,
				fetchFn: async (input, init) => {
					calls.push({
						url: String(input),
						residency: new Headers(init?.headers).get("x-dente-data-residency"),
					});
					return new Response(JSON.stringify({ ok: true }), { status: 200 });
				},
			}),
		);
		assert.equal(rfOk.ok, true);
		assert.equal(rfOk.technicalDetail?.code, "AI_GATEWAY_RF_OK");
		assert.equal(calls.length, 1);
		assert.equal(calls[0]?.url, "https://relay.dentecrm.ru/ready");
		assert.equal(calls[0]?.residency, "rf_only");

		const disabledSettings = new Map<string, unknown>([["ai.privacy.compliance_mode", "disabled"]]);
		const disabledRes = await runAiVoiceTester(
			makeCtx({
				settings: disabledSettings,
				overrides: { apiKey: "AIza_should_not_run" },
				fetchFn: async () => {
					throw new Error("Should not fetch when disabled");
				},
			}),
		);
		assert.equal(disabledRes.ok, false);
		assert.equal(disabledRes.status, "not_configured");
		assert.equal(disabledRes.technicalDetail?.code, "AI_DISABLED_BY_POLICY");
	});
});
