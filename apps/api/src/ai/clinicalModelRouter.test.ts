/**
 * @file clinicalModelRouter.test.ts
 * @description SSOT Tests for DENTE Clinical Model Router & Universal BYOK Key Validation.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { routeClinicalTask } from "./clinicalModelRouter.js";
import {
	applyModelManifestV2,
	resetModelManifestV2Cache,
	SEED_MODEL_MANIFEST_V2,
} from "./modelManifestV2.js";
import { validateUniversalApiKeyLive } from "./router/modelAdapters.js";

describe("DENTE Clinical Model Router & Task Classifier Suite", () => {
	test("1. Server-Managed: routes short chairside queries to chairside_fast (AgentRouter DeepSeek primary)", () => {
		const result = routeClinicalTask({
			messages: [
				{ role: "user", content: "Запиши пациента на завтра в 14:00" },
			],
			speedMode: "turbo",
		});

		assert.equal(result.tier, "chairside_fast");
		assert.equal(result.model, "deepseek-v4.1-flash");
		assert.equal(result.provider, "agentrouter");
		assert.ok(result.rationale.includes("Быстрый отклик у кресла"));
	});

	test("2. Server-Managed: routes deep surgical protocols & 54-FZ calculations to clinical_reasoning (AgentRouter DeepSeek primary)", () => {
		const result = routeClinicalTask({
			messages: [
				{
					role: "user",
					content:
						"Сформируй протокол операции: дентальная имплантация в области 46 зуба, остеоинтеграция, расчет сметы и 54-ФЗ",
				},
			],
		});

		assert.equal(result.tier, "clinical_reasoning");
		assert.equal(result.model, "deepseek-v4.1-flash");
		assert.equal(result.provider, "agentrouter");
		assert.ok(result.rationale.includes("мышление"));
	});

	test("3. Server-Managed: routes radiograph and visiograph queries to clinical_vision", () => {
		const result = routeClinicalTask({
			messages: [
				{ role: "user", content: "Анализ КЛКТ снимка 26 зуба, периапикальный очаг" },
			],
		});

		assert.equal(result.tier, "clinical_vision");
		assert.equal(result.model, "gemini-3.6-flash");
		assert.ok(result.rationale.includes("рентгенологических"));
	});

	test("4. Custom BYOK: routes correctly to user's custom key, model and provider", () => {
		const result = routeClinicalTask({
			messages: [{ role: "user", content: "Привет" }],
			modelRoutingMode: "custom_byok",
			byokProvider: "openai",
			byokApiKey: "sk-proj-test1234567890",
			byokModel: "gpt-4o",
		});

		assert.equal(result.tier, "custom_byok");
		assert.equal(result.provider, "openai");
		assert.equal(result.model, "gpt-4o");
		assert.equal(result.apiKey, "sk-proj-test1234567890");
		assert.equal(result.baseUrl, "https://api.openai.com/v1");
	});

	test("5. Universal Key Validator: detects empty key and returns graceful error without throwing", async () => {
		const result = await validateUniversalApiKeyLive("gemini", "");
		assert.equal(result.valid, false);
		assert.ok(result.error?.includes("не заполнен"));
	});

	test("6. Universal Key Validator: handles mock successful probe cleanly", async () => {
		const mockFetch: typeof fetch = async () =>
			new Response(
				JSON.stringify({
					choices: [{ message: { content: "pong" } }],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);

		const result = await validateUniversalApiKeyLive(
			"openai",
			"sk-test-valid-key-99999",
			"gpt-4o-mini",
			undefined,
			mockFetch,
		);

		assert.equal(result.valid, true);
		assert.equal(result.provider, "openai");
		assert.ok(result.latencyMs >= 0);
	});

	test("7. SOTA Cascade: cascades through clinical_reasoning manifest models when primary model is banned/cooldown", () => {
		const reasoningModels = SEED_MODEL_MANIFEST_V2.slots.clinical_reasoning.models;
		const primary = reasoningModels[0];
		const expectedNext = reasoningModels[1];
		assert.ok(primary && expectedNext, "clinical_reasoning manifest must have >= 2 models");
		const bannedSet = new Set([primary]);
		const result = routeClinicalTask({
			messages: [
				{
					role: "user",
					content: "Сформируй протокол операции: имплантация зуба 46, остеоинтеграция",
				},
			],
			isModelBanned: (m) => bannedSet.has(m),
		});

		assert.equal(result.tier, "clinical_reasoning");
		assert.equal(result.model, expectedNext);
		assert.equal(result.baseUrl, SEED_MODEL_MANIFEST_V2.sealedRelayBaseUrl);
		assert.ok(result.rationale.includes(`Автопереключение на резервную модель ${expectedNext}`));
	});

	test("8. SOTA Cascade: clinical_vision falls back to live Google Vision (no dead Groq or Gemma-4 non-vision)", () => {
		const visionModels = SEED_MODEL_MANIFEST_V2.slots.clinical_vision.models;
		assert.equal(visionModels.includes("llama-3.3-70b-versatile"), false);
		assert.equal(visionModels.includes("meta-llama/llama-4-scout-17b-16e-instruct"), false);
		assert.equal(visionModels.some((m) => m.includes("gemma-4")), false);
		const liteIdx = visionModels.indexOf("gemini-3.5-flash-lite");
		assert.ok(liteIdx > 0, "gemini-3.5-flash-lite must exist as live Vision fallback in clinical_vision");
		const bannedSet = new Set(visionModels.slice(0, liteIdx));
		const result = routeClinicalTask({
			messages: [
				{ role: "user", content: "КТ снимок 16 зуба, деструкция костной ткани" },
			],
			isModelBanned: (m) => bannedSet.has(m),
		});

		assert.equal(result.tier, "clinical_vision");
		assert.equal(result.model, "gemini-3.5-flash-lite");
		assert.equal(result.provider, "gemini");
		assert.equal(result.baseUrl, SEED_MODEL_MANIFEST_V2.sealedRelayBaseUrl);
		assert.ok(result.rationale.includes("Автопереключение на резервную модель gemini-3.5-flash-lite"));
	});

	test("8b. SOTA Cascade: chairside_fast follows agentrouter -> dl_new -> groq -> modular -> cloptima -> gemini with zero dead models", () => {
		for (const [slotName, slot] of Object.entries(SEED_MODEL_MANIFEST_V2.slots)) {
			if (!slot) continue;
			assert.equal(
				slot.models.includes("llama-3.3-70b-versatile"),
				false,
				`${slotName} must not contain dead llama-3.3-70b-versatile`,
			);
			assert.equal(
				slot.models.includes("meta-llama/llama-4-scout-17b-16e-instruct"),
				false,
				`${slotName} must not contain dead meta-llama/llama-4-scout-17b-16e-instruct`,
			);
		}
		const fastModels = SEED_MODEL_MANIFEST_V2.slots.chairside_fast.models;
		const dlNewRoute = routeClinicalTask({
			messages: [{ role: "user", content: "Кто следующий пациент?" }],
			isModelBanned: (m) => m === "deepseek-v4.1-flash",
		});
		assert.equal(dlNewRoute.model, "deepseek/deepseek-v4.1-flash-1214");
		assert.equal(dlNewRoute.provider, "dl_new");

		const groqIdx = fastModels.indexOf("openai/gpt-oss-120b");
		assert.ok(groqIdx > 0, "openai/gpt-oss-120b must exist as live Groq fallback in chairside_fast");
		const bannedSet = new Set(fastModels.slice(0, groqIdx));
		const groqResult = routeClinicalTask({
			messages: [{ role: "user", content: "Кто следующий пациент?" }],
			isModelBanned: (m) => bannedSet.has(m),
		});
		assert.equal(groqResult.tier, "chairside_fast");
		assert.equal(groqResult.model, "openai/gpt-oss-120b");
		assert.equal(groqResult.provider, "groq");
		assert.equal(groqResult.baseUrl, SEED_MODEL_MANIFEST_V2.sealedRelayBaseUrl);

		// Reserve Gemini MUST NOT be hijacked to slotProvider="agentrouter"
		const cloptimaIdx = fastModels.indexOf("vertex_ai/gemini-3.5-flash-lite");
		assert.ok(cloptimaIdx > groqIdx);
		const cloptimaResult = routeClinicalTask({
			messages: [{ role: "user", content: "Кто следующий пациент?" }],
			isModelBanned: (m) => new Set(fastModels.slice(0, cloptimaIdx)).has(m),
		});
		assert.equal(cloptimaResult.model, "vertex_ai/gemini-3.5-flash-lite");
		assert.equal(cloptimaResult.provider, "cloptima");

		const geminiIdx = fastModels.indexOf("gemini-3.5-flash-lite");
		assert.ok(geminiIdx > cloptimaIdx);
		const geminiResult = routeClinicalTask({
			messages: [{ role: "user", content: "Кто следующий пациент?" }],
			isModelBanned: (m) => new Set(fastModels.slice(0, geminiIdx)).has(m),
		});
		assert.equal(geminiResult.model, "gemini-3.5-flash-lite");
		assert.equal(geminiResult.provider, "gemini");
	});

	test("9. Universal Key Validator: validates Groq keys via api.groq.com/openai/v1", async () => {
		let capturedUrl = "";
		const mockFetch: typeof fetch = async (url) => {
			capturedUrl = String(url);
			return new Response(
				JSON.stringify({ choices: [{ message: { content: "pong" } }] }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const result = await validateUniversalApiKeyLive(
			"groq",
			"gsk_mock_valid_key",
			"llama-3.3-70b-versatile",
			undefined,
			mockFetch,
		);

		assert.equal(result.valid, true);
		assert.equal(result.provider, "groq");
		assert.ok(capturedUrl.startsWith("https://api.groq.com/openai/v1"));
	});

	test("10. Universal Key Validator: validates Anthropic keys via api.anthropic.com/v1/messages with x-api-key", async () => {
		let capturedUrl = "";
		let capturedHeaderKey = "";
		const mockFetch: typeof fetch = async (url, init) => {
			capturedUrl = String(url);
			const headers = (init?.headers as Record<string, string>) || {};
			capturedHeaderKey = headers["x-api-key"] || "";
			return new Response(
				JSON.stringify({ content: [{ text: "pong" }] }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const result = await validateUniversalApiKeyLive(
			"anthropic",
			"sk-ant-test-mock-key",
			"claude-3-5-sonnet-20241022",
			undefined,
			mockFetch,
		);

		assert.equal(result.valid, true);
		assert.equal(result.provider, "anthropic");
		assert.ok(capturedUrl.startsWith("https://api.anthropic.com/v1/messages"));
		assert.equal(capturedHeaderKey, "sk-ant-test-mock-key");
	});

	test("11. Custom BYOK defaults use SSOT manifest models and fail closed under rf_only", () => {
		const openaiRes = routeClinicalTask({
			messages: [{ role: "user", content: "Привет" }],
			modelRoutingMode: "custom_byok",
			byokProvider: "openai",
			byokApiKey: "sk-test-openai-key",
		});
		assert.equal(openaiRes.model, SEED_MODEL_MANIFEST_V2.slots.flagship_vision_critic.models[0]);

		const deepseekRes = routeClinicalTask({
			messages: [{ role: "user", content: "Привет" }],
			modelRoutingMode: "custom_byok",
			byokProvider: "deepseek",
			byokApiKey: "sk-test-deepseek-key",
		});
		assert.equal(deepseekRes.model, SEED_MODEL_MANIFEST_V2.slots.clinical_reasoning.models[0]);

		assert.throws(
			() =>
				routeClinicalTask({
					messages: [{ role: "user", content: "Привет" }],
					privacyMode: "rf_only",
					modelRoutingMode: "custom_byok",
					byokProvider: "openai",
					byokApiKey: "sk-test-openai-key",
				}),
			/rf_only/i,
		);
		assert.throws(
			() =>
				routeClinicalTask({
					messages: [{ role: "user", content: "Привет" }],
					privacyMode: "rf_only",
					modelRoutingMode: "custom_byok",
					byokProvider: "anthropic",
					byokApiKey: "sk-ant-test-key",
				}),
			/rf_only/i,
		);
	});

	test("12. Hot-reloaded manifest providerDefaults drive BYOK routing and key probes without static DEFAULT_*_MODEL constants", async () => {
		resetModelManifestV2Cache();
		try {
			applyModelManifestV2({
				...SEED_MODEL_MANIFEST_V2,
				manifestSeq: 401,
				providerDefaults: {
					...SEED_MODEL_MANIFEST_V2.providerDefaults,
					anthropic: "claude-9-sonnet-hot",
					openrouter: "qwen/qwen9-flash-hot",
					yandexgpt: "yandexgpt-9-lite",
					gigachat: "GigaChat-9",
					ollama: "llama9:8b",
				},
				slots: {
					...SEED_MODEL_MANIFEST_V2.slots,
					rf_chairside_fast: {
						models: ["yandexgpt-9-lite", "GigaChat-9"],
						provider: "yandexgpt",
						maxOutputTokens: 4096,
					},
					rf_clinical_vision: {
						models: ["GigaChat-9-Max"],
						provider: "gigachat",
						maxOutputTokens: 4096,
					},
				},
			});

			const anthRoute = routeClinicalTask({
				messages: [{ role: "user", content: "Привет" }],
				modelRoutingMode: "custom_byok",
				byokProvider: "anthropic",
				byokApiKey: "sk-ant-hot-test",
			});
			assert.equal(anthRoute.model, "claude-9-sonnet-hot");

			const ollamaRoute = routeClinicalTask({
				messages: [{ role: "user", content: "Привет" }],
				modelRoutingMode: "custom_byok",
				byokProvider: "ollama",
			});
			assert.equal(ollamaRoute.model, "llama9:8b");

			let capturedOpenRouterModel = "";
			const mockFetch: typeof fetch = async (_url, init) => {
				const parsed: unknown = JSON.parse(String(init?.body ?? "{}"));
				const model =
					parsed && typeof parsed === "object" ? Reflect.get(parsed, "model") : undefined;
				capturedOpenRouterModel = typeof model === "string" ? model : "";
				return new Response(
					JSON.stringify({ choices: [{ message: { content: "pong" } }] }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			};
			const probeRes = await validateUniversalApiKeyLive(
				"openrouter",
				"sk-or-hot-test",
				undefined,
				undefined,
				mockFetch,
			);
			assert.equal(probeRes.valid, true);
			assert.equal(probeRes.model, "qwen/qwen9-flash-hot");
			assert.equal(capturedOpenRouterModel, "qwen/qwen9-flash-hot");
		} finally {
			resetModelManifestV2Cache();
		}
	});
});
