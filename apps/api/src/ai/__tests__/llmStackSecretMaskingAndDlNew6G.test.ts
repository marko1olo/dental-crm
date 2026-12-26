/**
 * @file apps/api/src/ai/__tests__/llmStackSecretMaskingAndDlNew6G.test.ts
 * @description 6G mutation-killing tests for Wave LLM-0:
 *   1. Secret redaction of all new provider key formats (sk-mod-o-*, clop_vk_*, dl_sk_*, keen_*,
 *      AQ.*, AIza*, gsk_*, tvly-*, URL query ?key=, X-API-Key) across keyPoolManager,
 *      speech keyHashing (strictly BEFORE 240-char truncation!), and @dental/shared sanitizer.
 *   2. dl.new provider routing, sticky sessionId KV-cache affinity, 429 failover,
 *      strict cross-provider key isolation, env aliases (MODULAR_CLOUD_API_KEYS, CLOPTIMA_AI_TOKENS),
 *      vertex_ai/* Cloptima routing, and 152-FZ rf_only fail-closed blocking.
 *
 * SECURITY (Mandate 8af): 100% synthetic dummy keys ONLY — ZERO real credentials!
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sanitizeString } from "@dental/shared";
import { sanitizeProviderErrorMessage } from "../../speech/keys/keyHashing.js";
import {
	AgentRouterClient,
	DEFAULT_DL_NEW_BASE_URL,
	getCloptimaApiKeyCandidates,
	getDlNewApiKeyCandidates,
	getDlNewBaseUrl,
	getModularApiKeyCandidates,
	isCloptimaModel,
	maskKeysInText,
	parseAllConfiguredApiKeys,
	resolveEffectiveKeys,
	resolveRequestEndpoint,
} from "../agentRouterClient.js";
import {
	AiPrivacyBlockedError,
	AiPrivacySession,
	assertAiPrivacyAllowsOutbound,
	inferProviderTargetForPrivacy,
} from "../privacy/index.js";
import {
	buildChatPayload,
	isAgentRouterContentBlockedError,
	normalizeCloptimaModelName,
	prependAgentRouterClinicalContext,
	sanitizeAgentRouterMessages,
	sanitizeAgentRouterText,
	supportsStreamIncludeUsage,
} from "../router/modelAdapters.js";
import type { AgentRouterClientConfig } from "../router/routerTypes.js";

// 100% synthetic test-only dummy keys (Mandate 8af)
const SYNTH_MODULAR_KEY = "sk-mod-o-synth0-00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
const SYNTH_CLOPTIMA_KEY = "clop_vk_SyntheticTestToken00001111222233334444abcd";
const SYNTH_DL_NEW_KEY_1 = "dl_sk_synth00001_0000aaaa1111_SyntheticDlNewSecretPayload00000000001111";
const SYNTH_DL_NEW_KEY_2 = "dl_sk_synth00002_2222bbbb3333_SyntheticDlNewSecretPayload00000000002222";
const SYNTH_KEENABLE_KEY = "keen_synth00001_00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
const SYNTH_GOOGLE_AQ_KEY = "AQ.SyntheticVertexExpressK02TestKey0000111122223333XY";
const SYNTH_GOOGLE_AIZA_KEY = "AIzaSySyntheticLegacyKey0000111122223333999";
const SYNTH_GROQ_KEY = "gsk_SyntheticGroqKey0000111122223333444455556666777788";
const SYNTH_TAVILY_KEY = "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";

function makeUnitGuards(
	privacyMode: "anonymized_cloud" | "rf_only" = "anonymized_cloud",
): Pick<AgentRouterClientConfig, "prepareGuard" | "recordUsage" | "releaseReservation"> {
	return {
		prepareGuard: async (input) => {
			const provider = inferProviderTargetForPrivacy(
				input.model,
				input.baseUrl,
				input.provider,
			);
			const effectiveMode = input.privacyModeOverride ?? privacyMode;
			assertAiPrivacyAllowsOutbound(effectiveMode, provider, input.baseUrl);
			return {
				organizationId: input.organizationId ?? "00000000-0000-4000-8000-000000000099",
				userId: input.userId ?? null,
				feature: input.feature ?? "unit_test_dl_new",
				provider,
				policy: {
					privacyMode: effectiveMode,
					maskPatientPhi: false,
					routingMode: input.isByok ? "custom_byok" : "server_managed",
					preferredSttProvider: "gemini_live",
				},
				quota: {
					allowed: true,
					isByok: Boolean(input.isByok),
					usedTokens: 0,
					budgetTokens: 1_000_000,
					remainingTokens: 1_000_000,
				},
				isByok: Boolean(input.isByok),
				session: new AiPrivacySession(effectiveMode, false),
				releaseReservation: async () => {},
			};
		},
		recordUsage: async () => {},
		releaseReservation: async () => {},
	};
}

describe("Wave LLM-0 — Secret Redaction & dl.new / Multi-Provider Routing (6G)", () => {
	it("1. maskKeysInText masks every provider key format, query secret, and X-API-Key while preserving diagnostics", () => {
		const rawDiagnostic = [
			`Modular=${SYNTH_MODULAR_KEY}`,
			`Cloptima=${SYNTH_CLOPTIMA_KEY}`,
			`DlNew=${SYNTH_DL_NEW_KEY_1}`,
			`Keenable=${SYNTH_KEENABLE_KEY}`,
			`GoogleAQ=${SYNTH_GOOGLE_AQ_KEY}`,
			`GoogleAIza=${SYNTH_GOOGLE_AIZA_KEY}`,
			`Groq=${SYNTH_GROQ_KEY}`,
			`Tavily=${SYNTH_TAVILY_KEY}`,
			`Url=https://api.example.test/v1?key=${SYNTH_GOOGLE_AQ_KEY}&mode=pro`,
			`Hdr X-API-Key: ${SYNTH_KEENABLE_KEY}`,
			`Provider rate limit reached`,
		].join(" | ");

		const masked = maskKeysInText(rawDiagnostic);

		for (const secret of [
			SYNTH_MODULAR_KEY,
			SYNTH_CLOPTIMA_KEY,
			SYNTH_DL_NEW_KEY_1,
			SYNTH_KEENABLE_KEY,
			SYNTH_GOOGLE_AQ_KEY,
			SYNTH_GOOGLE_AIZA_KEY,
			SYNTH_GROQ_KEY,
			SYNTH_TAVILY_KEY,
		]) {
			assert.equal(masked.includes(secret), false, `Raw secret leaked: ${secret.slice(0, 12)}`);
			// Also verify inner slice is never leaked
			const mid = secret.slice(10, 26);
			assert.equal(masked.includes(mid), false, `Middle chunk leaked: ${mid}`);
		}

		assert.ok(masked.includes("sk-***eeff"), "Modular tail format must remain backward-compatible");
		assert.ok(masked.includes("clop_vk_***abcd"));
		assert.ok(masked.includes("dl_sk_***1111"));
		assert.ok(masked.includes("keen_***eeff"));
		assert.ok(masked.includes("AQ.***33XY"));
		assert.ok(masked.includes("AIza***3999"));
		assert.ok(masked.includes("gsk_***7788"));
		assert.ok(masked.includes("tvly-***3333"));
		assert.ok(masked.includes("?key=***REDACTED***&mode=pro"));
		assert.ok(masked.includes("X-API-Key: ***REDACTED***"));
		assert.ok(masked.includes("Provider rate limit reached"), "Diagnostic message must survive");
	});

	it("2. sanitizeProviderErrorMessage redacts all key formats strictly BEFORE 240-char truncation", () => {
		// Place a 53-char AQ key right across the 240-char boundary: if slice happened BEFORE replace,
		// the truncated key prefix would escape the regex and leak into logs!
		const prefixPadding = "Upstream error detail: ".padEnd(215, "x");
		const boundaryMsg = `${prefixPadding} ${SYNTH_GOOGLE_AQ_KEY}`;
		const sanitizedBoundary = sanitizeProviderErrorMessage(boundaryMsg);
		assert.equal(sanitizedBoundary.includes("SyntheticVertex"), false, "Key across 240-char boundary must NOT leak");
		assert.ok(sanitizedBoundary.includes("AQ.[redacted]"));

		// Verify shorter keys (<48 chars, like Tavily 41 chars) and all new formats are explicitly redacted
		const allFormats = sanitizeProviderErrorMessage(
			`dl=${SYNTH_DL_NEW_KEY_1} keen=${SYNTH_KEENABLE_KEY} tvly=${SYNTH_TAVILY_KEY}`,
		);
		assert.equal(allFormats.includes("SyntheticTavily"), false);
		assert.equal(allFormats.includes("SyntheticDlNew"), false);
		assert.equal(allFormats.includes("keen_synth"), false);
		assert.ok(allFormats.includes("dl_sk_[redacted]"));
		assert.ok(allFormats.includes("keen_[redacted]"));
		assert.ok(allFormats.includes("tvly-[redacted]"));
	});

	it("3. @dental/shared sanitizeString redacts all raw provider API keys BEFORE ICD-10 regex can fragment them", () => {
		// SYNTH_GOOGLE_AQ_KEY intentionally contains "K02" (an ICD-10 code!).
		// If PROVIDER_API_KEY_PATTERN ran AFTER ICD-10 masking, K02 would turn into [МКБ_СКРЫТ]
		// and leave the rest of the Google API key exposed in Fastify logs!
		const logLine = `Provider failure: ${SYNTH_GOOGLE_AQ_KEY} | ${SYNTH_DL_NEW_KEY_1} | ${SYNTH_KEENABLE_KEY} | ${SYNTH_CLOPTIMA_KEY} | ${SYNTH_MODULAR_KEY} | ${SYNTH_TAVILY_KEY}`;
		const clean = sanitizeString(logLine);

		assert.equal(clean.includes("SyntheticVertex"), false, "AQ key must be fully redacted before ICD-10 regex");
		assert.equal(clean.includes("SyntheticDlNew"), false);
		assert.equal(clean.includes("keen_synth"), false);
		assert.equal(clean.includes("SyntheticTestToken"), false);
		assert.equal(clean.includes("sk-mod-o-synth0"), false);
		assert.equal(clean.includes("SyntheticTavily"), false);
		assert.ok(clean.includes("[API_КЛЮЧ_СКРЫТ]"));

		// Benign Russian clinical phrase without keys remains intact
		assert.equal(sanitizeString("Смена открыта, расписание синхронизировано"), "Смена открыта, расписание синхронизировано");
	});

	it("4. Env aliases (MODULAR_CLOUD_API_KEYS, CLOPTIMA_AI_TOKENS, DL_NEW_API_KEYS) & strict cross-provider key isolation", () => {
		const envSnapshot = {
			MODULAR_API_KEYS: process.env.MODULAR_API_KEYS,
			MODULAR_CLOUD_API_KEYS: process.env.MODULAR_CLOUD_API_KEYS,
			CLOPTIMA_API_KEYS: process.env.CLOPTIMA_API_KEYS,
			CLOPTIMA_AI_TOKENS: process.env.CLOPTIMA_AI_TOKENS,
			DL_NEW_API_KEYS: process.env.DL_NEW_API_KEYS,
			AGENTROUTER_API_KEYS: process.env.AGENTROUTER_API_KEYS,
		};
		try {
			delete process.env.MODULAR_API_KEYS;
			delete process.env.CLOPTIMA_API_KEYS;
			process.env.MODULAR_CLOUD_API_KEYS = `${SYNTH_MODULAR_KEY},${SYNTH_DL_NEW_KEY_1},${SYNTH_CLOPTIMA_KEY}`;
			process.env.CLOPTIMA_AI_TOKENS = `${SYNTH_CLOPTIMA_KEY},${SYNTH_MODULAR_KEY},${SYNTH_KEENABLE_KEY}`;
			process.env.DL_NEW_API_KEYS = `${SYNTH_DL_NEW_KEY_1},${SYNTH_MODULAR_KEY},${SYNTH_DL_NEW_KEY_2}`;
			process.env.AGENTROUTER_API_KEYS = `sk-synthetic-ar-key-0000000001,${SYNTH_DL_NEW_KEY_1},${SYNTH_KEENABLE_KEY}`;

			assert.deepEqual(getModularApiKeyCandidates(), [SYNTH_MODULAR_KEY]);
			assert.deepEqual(getCloptimaApiKeyCandidates(), [SYNTH_CLOPTIMA_KEY]);
			assert.deepEqual(getDlNewApiKeyCandidates(), [SYNTH_DL_NEW_KEY_1, SYNTH_DL_NEW_KEY_2]);

			// Shared fallback pool must never absorb provider-specific keys
			const sharedPool = parseAllConfiguredApiKeys();
			assert.equal(sharedPool.includes(SYNTH_DL_NEW_KEY_1), false);
			assert.equal(sharedPool.includes(SYNTH_KEENABLE_KEY), false);
			assert.equal(sharedPool.includes(SYNTH_MODULAR_KEY), false);
			assert.equal(sharedPool.includes(SYNTH_CLOPTIMA_KEY), false);

			// vertex_ai/* maps cleanly to Cloptima
			assert.equal(isCloptimaModel("vertex_ai/gemini-3.5-flash-lite"), true);
			assert.deepEqual(
				resolveEffectiveKeys("vertex_ai/gemini-3.5-flash-lite", ["sk-fallback"]),
				[SYNTH_CLOPTIMA_KEY],
			);

			// dl_new routing & stream include_usage & privacy provider inference
			assert.equal(getDlNewBaseUrl(), DEFAULT_DL_NEW_BASE_URL);
			assert.deepEqual(
				resolveEffectiveKeys("deepseek/deepseek-v4.1-flash-1214", ["sk-fallback"], "dl_new"),
				[SYNTH_DL_NEW_KEY_1, SYNTH_DL_NEW_KEY_2],
			);
			assert.equal(
				supportsStreamIncludeUsage("deepseek/deepseek-v4.1-flash-1214", "dl_new", "https://api.dl.new/v1"),
				true,
			);
			assert.equal(
				inferProviderTargetForPrivacy("deepseek/deepseek-v4.1-flash-1214", "https://api.dl.new/v1"),
				"dl_new",
			);

			const dlEndpoint = resolveRequestEndpoint(
				"deepseek/deepseek-v4.1-flash-1214",
				"https://api.dl.new/v1",
				SYNTH_DL_NEW_KEY_1,
				true,
				true,
			);
			assert.equal(dlEndpoint.url, "https://api.dl.new/v1/chat/completions");
			assert.equal(dlEndpoint.headers.Authorization, `Bearer ${SYNTH_DL_NEW_KEY_1}`);
			assert.equal(dlEndpoint.headers["x-goog-api-key"], undefined);
		} finally {
			for (const [k, v] of Object.entries(envSnapshot)) {
				if (v === undefined) delete process.env[k];
				else process.env[k] = v;
			}
		}
	});

	it("5. AgentRouterClient pins dl.new sessionId sticky across turns, fails over on 429, and blocks dl_new in rf_only (152-FZ)", async () => {
		const prevDl = process.env.DL_NEW_API_KEYS;
		const prevAllowDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		try {
			process.env.DL_NEW_API_KEYS = `${SYNTH_DL_NEW_KEY_1},${SYNTH_DL_NEW_KEY_2}`;
			process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";

			const seenUrls: string[] = [];
			const seenAuths: string[] = [];
			let shouldRateLimitFirstKey = false;
			let firstPinnedAuth = "";

			const mockFetch: typeof fetch = async (input, init) => {
				const url = typeof input === "string" ? input : input.toString();
				const auth = new Headers(init?.headers).get("Authorization") ?? "";
				seenUrls.push(url);
				seenAuths.push(auth);

				if (shouldRateLimitFirstKey && auth === firstPinnedAuth) {
					return new Response(
						JSON.stringify({ error: { message: "Weekly 10M quota / rate limit reached" } }),
						{ status: 429, headers: { "Content-Type": "application/json" } },
					);
				}

				return new Response(
					JSON.stringify({
						id: "dl-new-resp",
						object: "chat.completion",
						created: 1766700000,
						model: "deepseek/deepseek-v4.1-flash-1214",
						choices: [
							{
								index: 0,
								message: { role: "assistant", content: "Ответ через dl.new." },
								finish_reason: "stop",
							},
						],
						usage: {
							prompt_tokens: 5_000,
							completion_tokens: 40,
							total_tokens: 5_040,
							prompt_tokens_details: { cached_tokens: 4_800 },
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			};

			const client = new AgentRouterClient({
				...makeUnitGuards("anonymized_cloud"),
				fetchFn: mockFetch,
			});

			// 3 turns with the same sessionId MUST pin the exact same dl_sk_* key for 95.5% KV-cache hit
			for (let turn = 0; turn < 3; turn++) {
				const res = await client.createChatCompletion({
					provider: "dl_new",
					model: "deepseek/deepseek-v4.1-flash-1214",
					sessionId: "sess-dl-new-sticky-kv-01",
					messages: [{ role: "user", content: `Ход ${turn + 1}` }],
				});
				assert.equal(res.choices[0]?.message.content, "Ответ через dl.new.");
			}

			assert.equal(seenUrls.every((u) => u === "https://api.dl.new/v1/chat/completions"), true);
			firstPinnedAuth = seenAuths[0] ?? "";
			assert.ok(firstPinnedAuth.startsWith("Bearer dl_sk_"));
			assert.equal(seenAuths[1], firstPinnedAuth);
			assert.equal(seenAuths[2], firstPinnedAuth);

			// Trigger 429 on pinned key -> must fail over to the 2nd dl_sk_* key and stay pinned there
			shouldRateLimitFirstKey = true;
			const failoverRes = await client.createChatCompletion({
				provider: "dl_new",
				model: "deepseek/deepseek-v4.1-flash-1214",
				sessionId: "sess-dl-new-sticky-kv-01",
				messages: [{ role: "user", content: "Ход 4 после 429" }],
			});
			assert.equal(failoverRes.choices[0]?.message.content, "Ответ через dl.new.");
			const secondPinnedAuth = seenAuths[seenAuths.length - 1] ?? "";
			assert.ok(secondPinnedAuth.startsWith("Bearer dl_sk_"));
			assert.notEqual(secondPinnedAuth, firstPinnedAuth);

			// Negative 152-FZ check: rf_only MUST block dl_new with 0 network calls!
			let rfNetworkCalls = 0;
			const rfClient = new AgentRouterClient({
				...makeUnitGuards("rf_only"),
				fetchFn: async () => {
					rfNetworkCalls += 1;
					throw new Error("Network must never be called under rf_only for dl_new");
				},
			});
			await assert.rejects(
				() =>
					rfClient.createChatCompletion({
						provider: "dl_new",
						model: "deepseek/deepseek-v4.1-flash-1214",
						sessionId: "sess-rf-blocked",
						messages: [{ role: "user", content: "Проверка 152-ФЗ" }],
					}),
				(err: unknown) => err instanceof AiPrivacyBlockedError && err.statusCode === 403,
			);
			assert.equal(rfNetworkCalls, 0);
		} finally {
			if (prevDl === undefined) delete process.env.DL_NEW_API_KEYS;
			else process.env.DL_NEW_API_KEYS = prevDl;
			if (prevAllowDirect === undefined) delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
			else process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevAllowDirect;
		}
	});

	it("6. Strips vertex_ai/ directly for api.cloptima.ai (preserving for relay) and fails over k1 403/404 -> k2 without banning k1 globally", async () => {
		const prevClop = process.env.CLOPTIMA_API_KEYS;
		const prevAllowDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		const k1 = "clop_vk_SyntheticApiAsym01_0000111122223333";
		const k2 = "clop_vk_SyntheticApiAsym02_4444555566667777";
		try {
			assert.equal(normalizeCloptimaModelName("vertex_ai/gemini-3.5-flash-lite"), "gemini-3.5-flash-lite");

			const directPayload = buildChatPayload(
				{ model: "vertex_ai/gemini-3.5-flash-lite", provider: "cloptima", messages: [{ role: "user", content: "hi" }] },
				"gemini-3.6-flash",
				false,
				{ baseUrl: "https://api.cloptima.ai/v1/ai/chat/completions" },
			);
			assert.equal(directPayload.model, "gemini-3.5-flash-lite");

			const relayPayload = buildChatPayload(
				{ model: "vertex_ai/gemini-3.5-flash-lite", provider: "cloptima", messages: [{ role: "user", content: "hi" }] },
				"gemini-3.6-flash",
				false,
				{ baseUrl: "https://relay.dentecrm.ru/ai-gateway/v1/chat/completions" },
			);
			assert.equal(relayPayload.model, "vertex_ai/gemini-3.5-flash-lite");

			process.env.CLOPTIMA_API_KEYS = `${k1},${k2}`;
			process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
			const seen: Array<{ key: string; model: string }> = [];
			let deniedKey = "";
			const client = new AgentRouterClient({
				...makeUnitGuards("anonymized_cloud"),
				fetchFn: async (_url, init) => {
					const key = (new Headers(init?.headers).get("Authorization") ?? "").replace(/^Bearer\s+/, "");
					const parsed = JSON.parse(String(init?.body ?? "{}")) as { model: string };
					seen.push({ key, model: parsed.model });
					if (parsed.model === "gemini-4-hydrogen" && (!deniedKey || key === deniedKey)) {
						deniedKey = key;
						return new Response(JSON.stringify({ error: { message: "Model forbidden" } }), { status: 403 });
					}
					return new Response(
						JSON.stringify({
							id: "clop-ok",
							object: "chat.completion",
							created: 1766700000,
							model: parsed.model,
							choices: [{ index: 0, message: { role: "assistant", content: "OK" }, finish_reason: "stop" }],
						}),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					);
				},
			});

			const resH4 = await client.createChatCompletion({
				provider: "cloptima",
				model: "gemini-4-hydrogen",
				sessionId: "sess-clop-asym-api",
				messages: [{ role: "user", content: "test h4" }],
			});
			assert.equal(resH4.choices[0]?.message.content, "OK");
			assert.ok(deniedKey);
			const allowedKey = deniedKey === k1 ? k2 : k1;
			assert.ok(seen.some((s) => s.key === allowedKey && s.model === "gemini-4-hydrogen"));

			// Verify deniedKey is skipped on subsequent gemini-4-hydrogen call (hits allowedKey directly)
			seen.length = 0;
			const resH4Again = await client.createChatCompletion({
				provider: "cloptima",
				model: "gemini-4-hydrogen",
				sessionId: "sess-clop-asym-api",
				messages: [{ role: "user", content: "test h4 again" }],
			});
			assert.equal(resH4Again.choices[0]?.message.content, "OK");
			assert.deepEqual(seen, [{ key: allowedKey, model: "gemini-4-hydrogen" }]);

			// deniedKey MUST remain healthy for allowed model gemini-3.5-flash-lite
			// (stateless calls rotate across both keys — neither key is globally banned!)
			seen.length = 0;
			for (let i = 0; i < 2; i += 1) {
				const resLite = await client.createChatCompletion({
					provider: "cloptima",
					model: "gemini-3.5-flash-lite",
					messages: [{ role: "user", content: `test lite ${i}` }],
				});
				assert.equal(resLite.choices[0]?.message.content, "OK");
			}
			assert.ok(
				seen.some((s) => s.key === deniedKey && s.model === "gemini-3.5-flash-lite"),
				"deniedKey MUST remain usable for allowed model gemini-3.5-flash-lite after 403 on gemini-4-hydrogen",
			);
		} finally {
			if (prevClop === undefined) delete process.env.CLOPTIMA_API_KEYS;
			else process.env.CLOPTIMA_API_KEYS = prevClop;
			if (prevAllowDirect === undefined) delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
			else process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevAllowDirect;
		}
	});

	it("7. AgentRouter sanitizes ключевое->главное case-preservingly without mutating ICD-10/UUID/tool_calls, sets max_tokens=100000, and gates content-blocked retries", () => {
		assert.equal(
			sanitizeAgentRouterText("Ключевое слово, ключевое K02.1, КЛЮЧЕВОЕ 0195b2a0-7f00-7000-8000-000000000001 ключевое_поле"),
			"Главное слово, главное K02.1, ГЛАВНОЕ 0195b2a0-7f00-7000-8000-000000000001 ключевое_поле",
		);
		const origToolArgs = JSON.stringify({ note: "ключевое наблюдение", icd10: "K02.1", tooth: "36" });
		const inputMsgs = [
			{ role: "user" as const, content: "Ключевое значение K02.1 зуб 36 id=550e8400-e29b-41d4-a716-446655440000" },
			{
				role: "assistant" as const,
				content: null,
				tool_calls: [{ id: "tc1", type: "function" as const, function: { name: "save_note", arguments: origToolArgs } }],
			},
		];
		const sanitized = sanitizeAgentRouterMessages(inputMsgs);
		assert.equal(sanitized[0]?.content, "Главное значение K02.1 зуб 36 id=550e8400-e29b-41d4-a716-446655440000");
		assert.equal(inputMsgs[0]?.content, "Ключевое значение K02.1 зуб 36 id=550e8400-e29b-41d4-a716-446655440000");
		assert.equal(sanitized[1]?.tool_calls?.[0]?.function.arguments, origToolArgs);

		const arPayload = buildChatPayload(
			{
				model: "deepseek-v4.1-flash",
				provider: "agentrouter",
				baseUrl: "https://agentrouter.org/v1",
				messages: inputMsgs,
			},
			"deepseek-v4.1-flash",
			false,
		);
		assert.equal(arPayload.max_tokens, 100_000);
		const firstOutMsg = Array.isArray(arPayload.messages) ? arPayload.messages[0] : null;
		assert.equal(
			firstOutMsg && typeof firstOutMsg === "object" ? Reflect.get(firstOutMsg, "content") : undefined,
			"Главное значение K02.1 зуб 36 id=550e8400-e29b-41d4-a716-446655440000",
		);

		const withCtx = prependAgentRouterClinicalContext(inputMsgs);
		const withCtxTwice = prependAgentRouterClinicalContext(withCtx);
		assert.equal(withCtx.length, 3);
		assert.equal(withCtxTwice.length, 3);
		assert.equal(isAgentRouterContentBlockedError(500, "sensitive words detected"), true);
		assert.equal(isAgentRouterContentBlockedError(403, "content-blocked"), true);
		assert.equal(isAgentRouterContentBlockedError(429, "sensitive words detected"), false);
	});
});
