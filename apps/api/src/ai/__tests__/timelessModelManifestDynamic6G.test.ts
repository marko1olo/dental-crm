/**
 * @file apps/api/src/ai/__tests__/timelessModelManifestDynamic6G.test.ts
 * @description 6G dynamic & mutation-killing regression suite verifying that updates to
 * `ModelManifestV2` immediately propagate (without code changes or restart) to:
 *   - `resolveModelPricingKopecks` / `estimateAiCostKopecks` (`aiQuotaService.ts`)
 *   - `SOTA_SMART_CASCADE`, `SOTA_FAST_CASCADE`, `getActiveSota*Cascade`, `routeClinicalTask` (`clinicalModelRouter.ts`)
 *   - `getActiveDecisionModels`, `GoogleDecisionsClient.decide` (`googleDecisionsClient.ts`)
 *   - `validateUniversalApiKeyLive` RF probe defaults (`modelAdapters.ts`)
 * Also verifies backward compatibility with legacy signed manifests omitting the new optional fields,
 * throttled warning on unknown pricing models, schema rejection of invalid tariffs/decision lists,
 * and prompt cleanliness (`STOMCHAT` / colloquial apology / brand example removal).
 *
 * SECURITY (Mandate 8af): 100% synthetic test-only credentials.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { Writable } from "node:stream";
import { pino } from "pino";
import {
	applyModelManifestV2,
	modelManifestV2Schema,
	resetModelAvailabilityOutcomes,
	resetModelManifestV2Cache,
	resolveActiveDecisionModels,
	resolveDefaultRfModelFromManifest,
	SEED_MODEL_MANIFEST_V2,
} from "../modelManifestV2.js";
import {
	estimateAiCostKopecks,
	resetUnknownModelPricingWarnCacheForTest,
	resolveModelPricingKopecks,
} from "../privacy/aiQuotaService.js";
import {
	getActiveSotaFastCascade,
	getActiveSotaSmartCascade,
	routeClinicalTask,
	SOTA_FAST_CASCADE,
	SOTA_SMART_CASCADE,
} from "../clinicalModelRouter.js";
import {
	getActiveDecisionModels,
	GoogleDecisionsClient,
} from "../router/googleDecisionsClient.js";
import { validateUniversalApiKeyLive } from "../router/modelAdapters.js";
import {
	buildAgentSystemPrompt,
	MULTIMODAL_STUDY_INTERPRETATION_DIRECTIVE,
} from "../harness/systemPromptBuilder.js";
import { formatDiscoveryResultForToolMessage } from "../harness/discovery/bm25ToolDiscovery.js";
import { bindServerLogger } from "../../observability/logger.js";

const SYNTH_GOOGLE_KEY = "AQ.SyntheticTimelessManifestTestKey0000111122223333AA";

function captureLoggerWarnings(): {
	readonly warnings: Array<{ obj: unknown; msg: string }>;
	readonly restore: () => void;
} {
	const warnings: Array<{ obj: unknown; msg: string }> = [];
	const sink = new Writable({
		write(chunk, _encoding, callback) {
			const line = chunk.toString("utf8").trim();
			if (line) {
				try {
					const parsed: unknown = JSON.parse(line);
					if (parsed && typeof parsed === "object") {
						const level = Reflect.get(parsed, "level");
						const msg = Reflect.get(parsed, "msg");
						if (level === 40) {
							warnings.push({
								obj: parsed,
								msg: typeof msg === "string" ? msg : line,
							});
						}
					}
				} catch {
					warnings.push({ obj: line, msg: line });
				}
			}
			callback();
		},
	});
	const testLogger = pino({ level: "debug" }, sink);
	bindServerLogger(testLogger);
	return {
		warnings,
		restore: () => bindServerLogger(null),
	};
}

describe("Timeless Server-Driven ModelManifestV2 Dynamic Updates (6G)", () => {
	beforeEach(() => {
		resetModelManifestV2Cache();
		resetModelAvailabilityOutcomes();
		resetUnknownModelPricingWarnCacheForTest();
	});

	afterEach(() => {
		resetModelManifestV2Cache();
		resetModelAvailabilityOutcomes();
		resetUnknownModelPricingWarnCacheForTest();
		bindServerLogger(null);
	});

	it("1. Pricing updates via ModelManifestV2 apply instantaneously to resolveModelPricingKopecks & estimateAiCostKopecks", () => {
		// Seed pricing works out of the box, including flash-lite discount and 2-char needle boundaries
		assert.deepEqual(resolveModelPricingKopecks("deepseek-v4.1-flash", "deepseek"), {
			inputPer1M: 1500,
			cachedInputPer1M: 30,
			outputPer1M: 6000,
		});
		assert.deepEqual(resolveModelPricingKopecks("gemini-3.5-flash-lite", "gemini"), {
			inputPer1M: 800,
			cachedInputPer1M: 80,
			outputPer1M: 3200,
		});

		// Apply live manifest adding a synthetic model price and overriding an existing tariff
		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: 20,
			pricingKopecksPer1M: {
				"synth-med-9000": { inputPer1M: 777, cachedInputPer1M: 77, outputPer1M: 3333 },
				"deepseek-v4.1-flash": { inputPer1M: 900, cachedInputPer1M: 9, outputPer1M: 3600 },
			},
		});

		assert.deepEqual(resolveModelPricingKopecks("acme/synth-med-9000"), {
			inputPer1M: 777,
			cachedInputPer1M: 77,
			outputPer1M: 3333,
		});
		assert.deepEqual(resolveModelPricingKopecks("deepseek-v4.1-flash", "agentrouter"), {
			inputPer1M: 900,
			cachedInputPer1M: 9,
			outputPer1M: 3600,
		});
		// 1M input (0 cached) + 1M output on synth-med-9000 = 777 + 3333 = 4110 kop
		assert.equal(
			estimateAiCostKopecks({
				model: "synth-med-9000",
				promptTokens: 1_000_000,
				completionTokens: 1_000_000,
				cachedPromptTokens: 0,
			}),
			4110,
		);
		// Fallback to seed still works for models not overridden in the partial pricing map
		assert.deepEqual(resolveModelPricingKopecks("gemini-3.5-flash-lite", "gemini"), {
			inputPer1M: 800,
			cachedInputPer1M: 80,
			outputPer1M: 3200,
		});
	});

	it("2. Unknown model emits throttled warning and legacy manifests without optional fields remain valid", () => {
		const { warnings, restore } = captureLoggerWarnings();
		try {
			// Legacy manifest omitting pricingKopecksPer1M, decisionModels, modelProviders
			const {
				pricingKopecksPer1M: _p,
				decisionModels: _d,
				modelProviders: _mp,
				...legacyUnsigned
			} = SEED_MODEL_MANIFEST_V2;
			applyModelManifestV2({
				...legacyUnsigned,
				manifestSeq: 21,
			});

			// Seed pricing and decision models still resolve cleanly
			assert.deepEqual(resolveModelPricingKopecks("deepseek-v4.1-flash"), {
				inputPer1M: 1500,
				cachedInputPer1M: 30,
				outputPer1M: 6000,
			});
			assert.deepEqual(getActiveDecisionModels(), ["gemini-decision-2", "gemini-decision-1"]);
			assert.equal(warnings.length, 0);

			// 2-char needle boundary guard: "proto1-next" must NOT match "o1" (150000 kop!)
			const firstUnknown = resolveModelPricingKopecks("proto1-next", "custom_vendor");
			assert.deepEqual(firstUnknown, {
				inputPer1M: 2000,
				cachedInputPer1M: 200,
				outputPer1M: 6000,
			});
			assert.equal(warnings.length, 1);
			assert.match(warnings[0]?.msg ?? "", /Unknown model pricing/);

			// Second lookup for the same unknown model must be throttled (no log storm)
			resolveModelPricingKopecks("proto1-next", "custom_vendor");
			assert.equal(warnings.length, 1);
		} finally {
			restore();
		}
	});

	it("3. Decision models cascade updates dynamically from ModelManifestV2 and falls back on 404", async () => {
		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: 22,
			decisionModels: ["gemini-decision-99", "gemini-decision-88"],
		});

		assert.deepEqual(resolveActiveDecisionModels(), [
			"gemini-decision-99",
			"gemini-decision-88",
		]);
		assert.deepEqual(getActiveDecisionModels(), [
			"gemini-decision-99",
			"gemini-decision-88",
		]);

		const requestedModels: string[] = [];
		const client = new GoogleDecisionsClient({
			apiKeys: [SYNTH_GOOGLE_KEY],
			allowDirectFallback: true,
			fetchFn: async (_url, init) => {
				const parsed = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
				requestedModels.push(parsed.model ?? "");
				if (parsed.model === "gemini-decision-99") {
					return new Response(JSON.stringify({ error: { message: "not found" } }), {
						status: 404,
						headers: { "Content-Type": "application/json" },
					});
				}
				return new Response(
					JSON.stringify({
						answers: {
							check: { noul: 0.72, confidence: 0.9 },
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			},
		});

		const res = await client.decide("Проверка динамического списка", {
			check: {
				type: "noul",
				instructions: "Test",
				criteria: { true_description: "yes", false_description: "no" },
			},
		});
		assert.equal(res.ok, true);
		assert.equal(res.modelUsed, "gemini-decision-88");
		assert.deepEqual(requestedModels, ["gemini-decision-99", "gemini-decision-88"]);
	});

	it("4. clinicalModelRouter cascades, provider overrides, and RF defaults update live from ModelManifestV2", async () => {
		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: 23,
			modelProviders: {
				"synth-med-9000": "synth_cloud",
			},
			slots: {
				...SEED_MODEL_MANIFEST_V2.slots,
				chairside_fast: {
					models: ["synth-med-9000", "deepseek-v9.9-ultra"],
					provider: "agentrouter",
					maxOutputTokens: 4096,
				},
				clinical_reasoning: {
					models: ["deepseek-v9.9-ultra", "synth-med-9000"],
					provider: "agentrouter",
					maxOutputTokens: 8192,
				},
				rf_chairside_fast: {
					models: ["yandexgpt-next-lite", "GigaChat-Next"],
					provider: "yandexgpt",
					maxOutputTokens: 4096,
				},
			},
		});

		// Both functional getters and backward-compatible proxy views reflect the active manifest immediately
		assert.deepEqual(getActiveSotaFastCascade(), ["synth-med-9000", "deepseek-v9.9-ultra"]);
		assert.deepEqual([...SOTA_FAST_CASCADE], ["synth-med-9000", "deepseek-v9.9-ultra"]);
		assert.deepEqual(getActiveSotaSmartCascade(), ["deepseek-v9.9-ultra", "synth-med-9000"]);
		assert.deepEqual([...SOTA_SMART_CASCADE], ["deepseek-v9.9-ultra", "synth-med-9000"]);
		assert.equal(SOTA_FAST_CASCADE[0], "synth-med-9000");

		// Explicit modelProviders override resolves brand-new synthetic model to synth_cloud
		const fastDecision = routeClinicalTask({
			messages: [{ role: "user", content: "Кто следующий пациент?" }],
			speedMode: "turbo",
		});
		assert.equal(fastDecision.model, "synth-med-9000");
		assert.equal(fastDecision.provider, "synth_cloud");

		// Versionless family prefix routes any future deepseek-* version to agentrouter
		const deepDecision = routeClinicalTask({
			messages: [{ role: "user", content: "Составь план лечения имплантации зуба 46" }],
			speedMode: "deep_reasoning",
		});
		assert.equal(deepDecision.model, "deepseek-v9.9-ultra");
		assert.equal(deepDecision.provider, "agentrouter");

		// RF defaults reflect active manifest RF slots (both router and live validator)
		assert.equal(resolveDefaultRfModelFromManifest("yandexgpt"), "yandexgpt-next-lite");
		assert.equal(resolveDefaultRfModelFromManifest("gigachat"), "GigaChat-Next");
		const rfRoute = routeClinicalTask({
			messages: [{ role: "user", content: "Свободные окна" }],
			privacyMode: "rf_only",
			rfProvider: "yandexgpt",
		});
		assert.equal(rfRoute.model, "yandexgpt-next-lite");

		let capturedProbeModel = "";
		const probeRes = await validateUniversalApiKeyLive(
			"yandexgpt",
			"yandex-synth-key",
			undefined,
			"https://llm.api.cloud.yandex.net/v1",
			async (_url, init) => {
				const parsed = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
				capturedProbeModel = parsed.model ?? "";
				return new Response(
					JSON.stringify({ choices: [{ message: { content: "pong" } }] }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			},
		);
		assert.equal(probeRes.valid, true);
		assert.equal(capturedProbeModel, "yandexgpt-next-lite");
	});

	it("5. Schema rejects negative pricing and empty decisionModels", () => {
		assert.throws(() =>
			modelManifestV2Schema.parse({
				...SEED_MODEL_MANIFEST_V2,
				manifestSeq: 24,
				pricingKopecksPer1M: {
					bad: { inputPer1M: -1, cachedInputPer1M: 0, outputPer1M: 10 },
				},
			}),
		);
		assert.throws(() =>
			modelManifestV2Schema.parse({
				...SEED_MODEL_MANIFEST_V2,
				manifestSeq: 25,
				decisionModels: [],
			}),
		);
	});

	it("6. Prompt text and BM25 discovery guidance contain zero STOMCHAT, colloquial apology, or implant brand", () => {
		const prompt = buildAgentSystemPrompt("web_browser");
		assert.equal(prompt.includes("STOMCHAT"), false);
		assert.equal(prompt.includes("Мой косяк"), false);
		assert.equal(prompt.includes("забираю слова назад"), false);
		assert.ok(prompt.includes("DENTE VISION SSOT"));
		assert.ok(prompt.includes("DENTE CHAIRSIDE SSOT"));
		assert.ok(
			MULTIMODAL_STUDY_INTERPRETATION_DIRECTIVE.includes(
				"Это моя ошибка — снимаю замечание.",
			),
		);

		const renderedGuidance = formatDiscoveryResultForToolMessage([
			{
				score: 10,
				spec: {
					domain: "inventory",
					action: "add_implant",
					summaryRu: "Добавить систему",
					keywords: ["имплант"],
					method: "POST",
					routePrefixes: ["/api/implants"],
					permission: null,
					soloDoctorVisible: true,
					riskLevel: "write",
					taintLocked: false,
					argsHint: "{ brand }",
				},
			},
		]);
		assert.equal(renderedGuidance.includes("Straumann"), false);
		assert.ok(renderedGuidance.includes('"brand":"Стандарт"'));
	});
});
