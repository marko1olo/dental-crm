import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OutboundCircuitBreakerRegistry } from "../../../lib/outboundCircuitBreaker.js";
import type { AgentRouterChatParams, AgentRouterChatResponse } from "../../router/routerTypes.js";
import {
	AI_MODEL_CASCADE,
	RF_MODEL_CASCADE,
	resolveNeuralCommentaryCascade,
	runNeuralCommentaryCascade,
} from "../neuralCommentaryCascade.js";

function makeValidCompletion(summary: string, model: string | undefined): AgentRouterChatResponse {
	return {
		id: `chatcmpl-${model ?? "unknown"}`,
		object: "chat.completion",
		created: 1728000000,
		model: model ?? "unknown",
		choices: [
			{
				index: 0,
				message: {
					role: "assistant",
					content: JSON.stringify({
						chairsideCommentary: {
							patientFriendlySummary: summary,
							urgencyArgument: "Раннее лечение сохраняет ткани зуба.",
						},
					}),
				},
				finish_reason: "stop",
			},
		],
	};
}

describe("MINE-13: Neural Commentary RF Cascade Failover & OutboundCircuitBreaker", () => {
	it("1. Fails over seamlessly from blocked groq/gemini (ENETUNREACH) to RF YandexGPT and trips foreign circuits", async () => {
		const breaker = new OutboundCircuitBreakerRegistry();
		const calledProviders: Array<{ provider: string; baseUrl: string | undefined }> = [];

		const fakeExecutor = async (
			params: AgentRouterChatParams,
		): Promise<AgentRouterChatResponse> => {
			calledProviders.push({
				provider: String(params.provider),
				baseUrl: params.baseUrl,
			});
			if (params.provider === "groq" || params.provider === "gemini") {
				const err = new Error(`connect ENETUNREACH ${params.baseUrl ?? params.provider}`);
				throw err;
			}
			if (params.provider === "gigachat") {
				throw new Error("GigaChat temporary 503");
			}
			if (params.provider === "yandexgpt") {
				return makeValidCompletion(
					"План лечения согласован через резервный РФ-контур YandexGPT.",
					params.model,
				);
			}
			throw new Error(`Unexpected provider ${String(params.provider)}`);
		};

		const result = await runNeuralCommentaryCascade({
			systemPrompt: "Система",
			userPrompt: "План лечения",
			privacyMode: "anonymized_cloud",
			env: {
				DENTE_AI_ALLOW_DIRECT_FALLBACK: "1",
				GROQ_API_KEY: "test-groq-key",
				GEMINI_API_KEY: "test-gemini-key",
				GIGACHAT_API_KEY: "test-giga-key",
				YANDEX_GPT_API_KEY: "test-yandex-key",
			},
			circuitBreaker: breaker,
			completionExecutor: fakeExecutor,
		});

		assert.ok(result, "Expected RF failover result instead of null");
		assert.equal(result.providerUsed, "yandexgpt");
		assert.equal(result.isRfCompliant, true);
		assert.equal(
			result.response.chairsideCommentary?.patientFriendlySummary,
			"План лечения согласован через резервный РФ-контур YandexGPT.",
		);
		assert.equal(
			breaker.getState("ai_commentary:groq"),
			"OPEN",
			"Groq circuit must trip OPEN after repeated ENETUNREACH failures",
		);
		assert.equal(
			breaker.getState("ai_commentary:gemini"),
			"OPEN",
			"Gemini circuit must trip OPEN after repeated ENETUNREACH failures",
		);
		assert.equal(breaker.getState("ai_commentary:yandexgpt"), "CLOSED");
		assert.ok(
			calledProviders.some((c) => c.provider === "yandexgpt" && c.baseUrl?.includes("cloud.yandex.net")),
		);

		// Second call while groq/gemini circuits are OPEN must skip them completely (0 foreign attempts)
		const secondCallProviders: string[] = [];
		const result2 = await runNeuralCommentaryCascade({
			systemPrompt: "Система",
			userPrompt: "Повторный план лечения",
			privacyMode: "anonymized_cloud",
			env: {
				DENTE_AI_ALLOW_DIRECT_FALLBACK: "1",
				GROQ_API_KEY: "test-groq-key",
				GEMINI_API_KEY: "test-gemini-key",
				YANDEX_GPT_API_KEY: "test-yandex-key",
			},
			circuitBreaker: breaker,
			completionExecutor: async (params) => {
				secondCallProviders.push(String(params.provider));
				return makeValidCompletion("Мгновенный проход в YandexGPT.", params.model);
			},
		});

		assert.ok(result2);
		assert.equal(result2.providerUsed, "yandexgpt");
		assert.deepEqual(secondCallProviders, ["yandexgpt"]);
	});

	it("2. In rf_only mode never calls Groq or Gemini and routes strictly to GigaChat / YandexGPT", async () => {
		const cascade = resolveNeuralCommentaryCascade({
			privacyMode: "rf_only",
			env: {
				DENTE_AI_ALLOW_DIRECT_FALLBACK: "1",
				GROQ_API_KEY: "test-groq-key",
				GEMINI_API_KEY: "test-gemini-key",
				GIGACHAT_API_KEY: "test-giga-key",
				YANDEX_GPT_API_KEY: "test-yandex-key",
			},
		});
		assert.ok(cascade.length >= 2);
		assert.equal(
			cascade.every((entry) => entry.isRfCompliant && entry.provider !== "groq" && entry.provider !== "gemini"),
			true,
			"rf_only cascade must contain strictly RF/local providers",
		);

		const breaker = new OutboundCircuitBreakerRegistry();
		const calledUrls: string[] = [];

		const result = await runNeuralCommentaryCascade({
			systemPrompt: "Система",
			userPrompt: "План лечения 152-ФЗ",
			privacyMode: "rf_only",
			env: {
				DENTE_AI_ALLOW_DIRECT_FALLBACK: "1",
				GROQ_API_KEY: "test-groq-key",
				GEMINI_API_KEY: "test-gemini-key",
				GIGACHAT_API_KEY: "test-giga-key",
				YANDEX_GPT_API_KEY: "test-yandex-key",
			},
			circuitBreaker: breaker,
			completionExecutor: async (params) => {
				calledUrls.push(params.baseUrl ?? "");
				assert.notEqual(params.provider, "groq", "rf_only must NEVER call groq");
				assert.notEqual(params.provider, "gemini", "rf_only must NEVER call gemini");
				return makeValidCompletion("Комментарий сформирован в GigaChat (РФ).", params.model);
			},
		});

		assert.ok(result);
		assert.equal(result.providerUsed, "gigachat");
		assert.equal(result.isRfCompliant, true);
		assert.equal(
			calledUrls.every((u) => u.includes("sberbank.ru") || u.includes("yandex.net")),
			true,
		);
		assert.ok(RF_MODEL_CASCADE.some((e) => e.provider === "gigachat"));
		assert.ok(RF_MODEL_CASCADE.some((e) => e.provider === "yandexgpt"));
		assert.ok(AI_MODEL_CASCADE.some((e) => e.provider === "yandexgpt"));

		// Default sealed relay mode must route rf_only strictly to /rf-gateway/v1 (never /ai-gateway/v1)
		const sealedCascade = resolveNeuralCommentaryCascade({
			privacyMode: "rf_only",
			env: {
				GIGACHAT_API_KEY: "test-giga-key",
				YANDEX_GPT_API_KEY: "test-yandex-key",
			},
		});
		assert.ok(sealedCascade.length >= 2);
		assert.equal(
			sealedCascade.every((e) => e.baseUrl.includes("/rf-gateway/v1")),
			true,
		);
	});

	it("3. Returns null cleanly (without throwing) when all providers fail so deterministic engine stays alive", async () => {
		const breaker = new OutboundCircuitBreakerRegistry();
		const result = await runNeuralCommentaryCascade({
			systemPrompt: "Система",
			userPrompt: "План",
			privacyMode: "rf_only",
			env: {
				GIGACHAT_API_KEY: "test-giga-key",
				YANDEX_GPT_API_KEY: "test-yandex-key",
			},
			circuitBreaker: breaker,
			completionExecutor: async () => {
				throw new Error("ETIMEDOUT upstream unavailable");
			},
		});
		assert.equal(result, null);
	});

	it("4. Trips single-model provider OPEN immediately on hard network error (incl. cause.code) while tolerating 1 transient 503", async () => {
		const breaker = new OutboundCircuitBreakerRegistry();
		const runOnce = (err: Error) =>
			runNeuralCommentaryCascade({
				systemPrompt: "Система",
				userPrompt: "План",
				privacyMode: "anonymized_cloud",
				env: {
					DENTE_AI_ALLOW_DIRECT_FALLBACK: "1",
					GROQ_API_KEY: "test-groq-key",
				},
				circuitBreaker: breaker,
				completionExecutor: async () => {
					throw err;
				},
			});

		// 1st transient 503 on single-model Groq must keep circuit CLOSED (failureCount=1 < 2)
		await runOnce(new Error("Groq temporary 503"));
		assert.equal(breaker.getState("ai_commentary:groq"), "CLOSED");
		assert.equal(breaker.getSnapshot("ai_commentary:groq")?.failureCount, 1);

		// 2nd consecutive 503 trips circuit OPEN
		await runOnce(new Error("Groq temporary 503"));
		assert.equal(breaker.getState("ai_commentary:groq"), "OPEN");

		// Hard network block via undici-style cause.code trips OPEN on the 1st failure without double-counting
		const causeBreaker = new OutboundCircuitBreakerRegistry();
		const undiciNetErr = new TypeError("fetch failed", {
			cause: { code: "ENETUNREACH" },
		});
		await runNeuralCommentaryCascade({
			systemPrompt: "Система",
			userPrompt: "План",
			privacyMode: "anonymized_cloud",
			env: {
				DENTE_AI_ALLOW_DIRECT_FALLBACK: "1",
				GROQ_API_KEY: "test-groq-key",
			},
			circuitBreaker: causeBreaker,
			completionExecutor: async () => {
				throw undiciNetErr;
			},
		});
		assert.equal(causeBreaker.getState("ai_commentary:groq"), "OPEN");
		assert.equal(causeBreaker.getSnapshot("ai_commentary:groq")?.totalFailures, 1);

		// After recovery, failureThreshold=2 must still hold for transient 503
		causeBreaker.recordSuccess("ai_commentary:groq");
		await runNeuralCommentaryCascade({
			systemPrompt: "Система",
			userPrompt: "План",
			privacyMode: "anonymized_cloud",
			env: {
				DENTE_AI_ALLOW_DIRECT_FALLBACK: "1",
				GROQ_API_KEY: "test-groq-key",
			},
			circuitBreaker: causeBreaker,
			completionExecutor: async () => {
				throw new Error("Groq temporary 503");
			},
		});
		assert.equal(causeBreaker.getState("ai_commentary:groq"), "CLOSED");
		assert.equal(causeBreaker.getSnapshot("ai_commentary:groq")?.failureCount, 1);
	});
});
