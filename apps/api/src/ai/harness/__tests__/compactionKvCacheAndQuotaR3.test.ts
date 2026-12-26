/**
 * @file apps/api/src/ai/harness/__tests__/compactionKvCacheAndQuotaR3.test.ts
 * @description Mutation-killing Red-Team R3 tests for 2026 4-Tier Context Compaction,
 * KV-Cache Hysteresis, Tier-2 Structured LLM Compactor + Offline Fallback,
 * Tier-3 Reactive Overflow Recovery, Cumulative Token Usage, Manual `/compact`,
 * and KV-Cache-Discounted Pricing & SQL Quota Accounting.
 */

import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import {
	buildExecutiveSummaryBlock,
	findCleanTurnCutIndex,
	getModelContextSpec,
	resolveEffectiveContextBudget,
} from "@dental/shared/ai";
import { pool } from "../../../db/client.js";
import { fixtureUuid, purgeFixtureOrganizations } from "../../../tests/support/fixtureOrganizations.js";
import {
	type AgentRouterChatMessage,
	type AgentRouterChatParams,
	type AgentRouterChatResponse,
	AgentRouterClient,
	DL_NEW_PROMPT_CACHE_HIT_TARGET_PCT,
	computePromptCacheHitPct,
} from "../../agentRouterClient.js";
import {
	DEFAULT_LLM_KEEP_ALIVE_TIMEOUT_MS,
	closeSharedKeepAliveDispatcher,
	getSharedKeepAliveFetch,
} from "../../network/proxyDispatcher.js";
import type { DentalToolContext } from "../../dentalTools/types.js";
import {
	assertAiQuotaAvailable,
	computeCacheDiscountedQuotaTokens,
	estimateAiCostKopecks,
	inferProviderTargetForPrivacy,
	recordAiUsage,
	resolveModelPricingKopecks,
} from "../../privacy/index.js";
import { maskKeysInText } from "../../router/keyPoolManager.js";
import { getFrozenCoreTools } from "../discovery/index.js";
import type { AgentHarnessEvent, AgentHarnessEventCompactTriggered } from "../harnessTypes.js";
import {
	injectInitialSummaryIfNeeded,
	isContextLengthExceededError,
	maskOldToolObservations,
	runObservationMaskingWithHysteresis,
	runStructuredCompactionPass,
	type StructuredLlmSummaryRequest,
} from "../resilience/index.js";
import { runAgentHarness, serializeToolOutputWithCap } from "../sessionLifecycle.js";

const TEST_ORG_ID = fixtureUuid("compactionKvCacheQuotaR3", 1);
const TEST_PATIENT_ID = fixtureUuid("compactionKvCacheQuotaR3", 21);

function makeHeavyToolPayload(seq: number, chars = 1_200): string {
	return JSON.stringify({
		ok: true,
		patientId: TEST_PATIENT_ID,
		toothNumber: 36,
		amountKopecks: 1250000,
		seq,
		payload: `klinicheskie_dannye_${seq}_`.repeat(Math.ceil(chars / 24)),
	});
}

function makeMockClient(
	handler: (params: AgentRouterChatParams, callIndex: number) => Promise<AgentRouterChatResponse>,
): AgentRouterClient {
	let callIndex = 0;
	class StubAgentRouterClient extends AgentRouterClient {
		override async createChatCompletion(params: AgentRouterChatParams): Promise<AgentRouterChatResponse> {
			callIndex += 1;
			return handler(params, callIndex);
		}
	}
	return new StubAgentRouterClient({ apiKeys: ["sk-test-synthetic-r3-key-000000000001"] });
}

describe("Agent Harness R3 — 2026 Compaction, KV-Cache Hysteresis & Quota Discount", () => {
	it("1. P0 Regression: buildExecutiveSummaryBlock pins [SAFETY_ANCHOR] + FDI/ICD/financials at 15,000+ chars", () => {
		const anchor =
			"[SAFETY_ANCHOR] patientId=pat-r3-1 | allergies=Артикаин | FDI=16,36,47 | amounts=totalKopecks=980000";
		const olderMessages: AgentRouterChatMessage[] = [
			{
				role: "user",
				content: "Зуб 16 кариес K02.1, зуб 36 пульпит K04.0, зуб 47 периодонтит K04.5. Итого 9 800 руб.",
			},
			...Array.from({ length: 85 }, (_, idx) => ({
				role: (idx % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
				content: `Хронология шага ${idx + 1}: обсуждение расписания, подбор кресла, согласование этапа и уточнение комментариев визита. `.repeat(2),
			})),
		];
		const rawLen = olderMessages.map((m) => m.content ?? "").join("\n").length;
		assert.ok(rawLen >= 15_000, `Expected >= 15,000 chars, got ${rawLen}`);

		const summary = buildExecutiveSummaryBlock(olderMessages, null, 2_500, {
			safetyAnchorBlock: anchor,
		});
		assert.ok(summary.length <= 2_500);
		assert.ok(summary.startsWith(anchor), "SafetyAnchor MUST stay pinned at index 0");
		assert.ok(summary.includes("#16") && summary.includes("#36") && summary.includes("#47"));
		assert.ok(summary.includes("K02.1") && summary.includes("K04.0") && summary.includes("K04.5"));
		assert.ok(summary.includes("9 800 руб"));
		assert.ok(summary.includes("Хронология шага 85"), "Latest chronology preserved");
		assert.equal(summary.includes("Хронология шага 1:"), false, "Oldest chronology trimmed");
	});

	it("2. P0 Regression: findCleanTurnCutIndex never splits assistant.tool_calls / role:tool in 10-step single-user ReAct chain", () => {
		const messages: AgentRouterChatMessage[] = [
			{ role: "user", content: "Собери полную сводку и план лечения" },
		];
		for (let i = 1; i <= 10; i++) {
			messages.push({
				role: "assistant",
				content: null,
				tool_calls: [
					{
						id: `tc_${i}`,
						type: "function",
						function: { name: "patient_search", arguments: `{"query":"step_${i}"}` },
					},
				],
			});
			messages.push({
				role: "tool",
				tool_call_id: `tc_${i}`,
				content: makeHeavyToolPayload(i, 500),
			});
		}

		for (let target = 1; target < messages.length; target++) {
			const cut = findCleanTurnCutIndex(messages, target);
			assert.ok(cut > 0 && cut < messages.length);
			assert.notEqual(messages[cut]?.role, "tool", `Cut ${cut} must not start hot slice on tool`);
			assert.equal(messages[cut]?.role, "assistant");
		}
	});

	it("3. KV-Cache Hysteresis: 5 turns below 65% & <6 heavy old tools stay byte-identical; burst masks batch once, then stays byte-identical again + strips prior reasoning_content", () => {
		const staticHead: AgentRouterChatMessage = { role: "system", content: "FROZEN_STATIC_PREFIX" };
		let history: AgentRouterChatMessage[] = [staticHead];

		// Add 5 sequential turns with 1 small-to-medium tool output each -> old zone has at most 1 heavy tool (< 6) and << 65% of 160k
		for (let turn = 1; turn <= 5; turn++) {
			history = [
				...history,
				{ role: "user", content: `Ход ${turn}: проверь данные` },
				{
					role: "assistant",
					content: null,
					reasoning_content: `Длинное рассуждение хода ${turn} `.repeat(30),
					tool_calls: [
						{
							id: `call_t_${turn}`,
							type: "function",
							function: { name: "get_patient_emr_and_odontogram", arguments: `{"turn":${turn}}` },
						},
					],
				},
				{ role: "tool", tool_call_id: `call_t_${turn}`, content: makeHeavyToolPayload(turn, 950) },
				{ role: "assistant", content: `Готово по ходу ${turn}` },
			];

			const res = runObservationMaskingWithHysteresis(history, 1, {
				workingContextBudget: 160_000,
				keepLastTurns: 4,
				maxUnmaskedToolChars: 800,
			});
			assert.equal(res.triggered, false, `Turn ${turn} must NOT churn KV-cache below hysteresis`);
			assert.equal(res.maskedCount, 0);
			assert.strictEqual(res.history, history, `Turn ${turn} must return byte-identical history reference`);
		}

		// Accumulate 5 more turns so old zone has >= 6 heavy unmasked tool outputs -> single batch burst!
		for (let turn = 6; turn <= 10; turn++) {
			history = [
				...history,
				{ role: "user", content: `Ход ${turn}: проверь данные` },
				{
					role: "assistant",
					content: null,
					reasoning_content: `Рассуждение хода ${turn}`,
					tool_calls: [
						{
							id: `call_t_${turn}`,
							type: "function",
							function: { name: "get_patient_emr_and_odontogram", arguments: `{"turn":${turn}}` },
						},
					],
				},
				{ role: "tool", tool_call_id: `call_t_${turn}`, content: makeHeavyToolPayload(turn, 950) },
				{ role: "assistant", content: `Готово по ходу ${turn}` },
			];
		}

		const burst = runObservationMaskingWithHysteresis(history, 1, {
			workingContextBudget: 160_000,
			keepLastTurns: 4,
			maxUnmaskedToolChars: 800,
		});
		assert.equal(burst.triggered, true, "Batch burst must trigger at >= 6 heavy old tool outputs");
		assert.equal(burst.maskedCount, 6, "All 6 old heavy tool outputs must be masked in 1 burst");
		assert.ok(burst.safetyAnchorBlock.includes("FDI=36"));
		// Prior turns' reasoning_content must be stripped during the burst (DeepSeek R1/V4 spec)
		const oldAssistantsWithReasoning = burst.history
			.slice(1, burst.history.length - 4)
			.filter((m) => m.role === "assistant" && m.reasoning_content !== undefined);
		assert.equal(oldAssistantsWithReasoning.length, 0, "Prior-turn reasoning_content MUST be stripped");

		// Subsequent turn appended -> old zone has only 1 new unmasked tool (< 6) -> stays byte-identical!
		const nextTurnHistory: AgentRouterChatMessage[] = [
			...burst.history,
			{ role: "user", content: "Ход 11: короткий уточняющий вопрос" },
			{ role: "assistant", content: "Ответил кратко" },
		];
		const afterBurst = runObservationMaskingWithHysteresis(nextTurnHistory, 1, {
			workingContextBudget: 160_000,
			keepLastTurns: 4,
			maxUnmaskedToolChars: 800,
		});
		assert.equal(afterBurst.triggered, false, "Next turn after burst must NOT re-mutate KV-cache prefix");
		assert.strictEqual(afterBurst.history, nextTurnHistory);

		// Also verify maskOldToolObservations strips prior reasoning_content directly
		const directMasked = maskOldToolObservations(
			[
				{ role: "user", content: "U1" },
				{ role: "assistant", content: "A1", reasoning_content: "secret prior cot" },
				{ role: "user", content: "U2" },
				{ role: "assistant", content: "A2", reasoning_content: "current cot" },
			],
			{ keepLastTurns: 1 },
		);
		assert.equal(directMasked.messages[1]?.reasoning_content, undefined);
		assert.equal(directMasked.messages[3]?.reasoning_content, "current cot");
	});

	it("4. 2026 Model Specs, toolsTokens + outputReserve accounting, and Frozen Core JSON determinism", () => {
		for (const model of [
			"deepseek/deepseek-v4.1-flash-1214",
			"deepseek-ai/DeepSeek-V4.1-Flash-1214",
			"deepseek-v4.1-flash",
			"deepseek-v4-pro",
			"gemini-4-argon",
			"gemini-4-carbon",
			"gemini-4-neon",
			"gemini-4-hydrogen",
			"gemini-3.8-flash",
			"claude-5.6-sonnet",
			"claude-5.6-opus",
			"gpt-6",
			"qwen4-max",
			"qwen/qwen3.8-27b",
			"qwen3.7-plus",
			"qwen3.8-flash",
			"zai-org/glm-5.3",
			"MiniMaxAI/MiniMax-M3.1-Flash",
		]) {
			const spec = getModelContextSpec(model);
			assert.equal(spec.contextLimit, 1_000_000, `${model} must have 1M contextLimit`);
			assert.equal(spec.workingContextBudget, 160_000, `${model} must have 160k economic working ceiling`);
			const pricing = resolveModelPricingKopecks(model);
			assert.ok(pricing.cachedInputPer1M < pricing.inputPer1M, `${model} must have KV-cache discount`);
		}
		assert.equal(inferProviderTargetForPrivacy("deepseek/deepseek-v4.1-flash-1214", "https://api.modular.com/v1"), "modular");
		assert.equal(inferProviderTargetForPrivacy("gemini-4-argon", "https://api.cloptima.ai/v1/ai"), "cloptima");
		assert.equal(
			maskKeysInText("Auth failed with clop_vk_1234567890abcdef and sk-mod-o-9876543210wxyz"),
			"Auth failed with clop_vk_***cdef and sk-***wxyz",
		);
		assert.equal(getModelContextSpec("claude-5.5-haiku").workingContextBudget, 96_000);
		assert.equal(getModelContextSpec("gigachat-2").contextLimit, 128_000);
		assert.equal(getModelContextSpec("gigachat-2").workingContextBudget, 96_000);
		assert.equal(getModelContextSpec("yandexgpt-5").contextLimit, 32_000);
		assert.equal(getModelContextSpec("yandexgpt-5").workingContextBudget, 24_000);
		assert.equal(getModelContextSpec("ollama").contextLimit, 32_000);
		assert.equal(getModelContextSpec("ollama").workingContextBudget, 24_000);

		const budget32k = resolveEffectiveContextBudget({
			model: "deepseek-v4.1-flash",
			contextLimitTokens: 32_000,
			toolsTokens: 4_500,
		});
		assert.equal(budget32k.tier2ThresholdTokens, 26_240);
		assert.equal(budget32k.outputReserveTokens, Math.floor(32_000 * 0.12));
		assert.equal(budget32k.tier2HistoryTokenLimit, 26_240 - 4_500 - budget32k.outputReserveTokens);

		// Deterministic Frozen Core tools JSON across repeated calls (KV-Cache prefix stability)
		const json1 = JSON.stringify(getFrozenCoreTools("web_browser"));
		const json2 = JSON.stringify(getFrozenCoreTools("web_browser"));
		assert.strictEqual(json1, json2);
	});

	it("5. Tier-2 Structured LLM Compaction (>=82%) + Offline Extractive Fallback + InitialSummary non-duplication", async () => {
		const history: AgentRouterChatMessage[] = [
			{ role: "system", content: "STATIC_PREFIX" },
			{ role: "user", content: "Пациент Иванов: зуб 16 кариес K02.1, зуб 36 пульпит K04.0, смета 12 500 руб. ".repeat(18) },
			{ role: "assistant", content: "Зафиксировал зуб 16 и зуб 36, подготовил смету 12 500 руб. ".repeat(18) },
			{ role: "user", content: "Уточни этап 2 и запиши на четверг. ".repeat(18) },
			{ role: "assistant", content: "Этап 2 добавлен. ".repeat(18) },
			{ role: "user", content: "Проверь итог" },
		];

		let capturedReq: StructuredLlmSummaryRequest | undefined;
		const llmPass = await runStructuredCompactionPass({
			history,
			leadingSystemCount: 1,
			currentSummary: "",
			model: "deepseek-v4.1-flash",
			compactThresholdTokens: 300,
			toolsTokens: 50,
			retainedRecentTurns: 2,
			summarizeWithLlm: async (req) => {
				capturedReq = req;
				return [
					"1. Цель врача: лечение зубов 16 и 36.",
					"2. Выполненные действия и ID: смета 12 500 руб, МКБ K02.1, K04.0.",
					"3. Ошибки и отказы: нет.",
					"4. Открытые шаги: запись на четверг.",
					"5. Ограничения и факторы: без ограничений.",
					"6. Клинический контекст: план согласован.",
				].join("\n");
			},
		});

		assert.equal(llmPass.compacted, true);
		assert.equal(llmPass.tier, "llm_structured");
		assert.ok(capturedReq, "DI summarizeWithLlm must be invoked");
		assert.ok(capturedReq.promptText.includes("1. Цель врача"));
		assert.ok(capturedReq.promptText.includes("FDI=16,36"), "SafetyAnchor must be included in Tier-2 prompt");
		assert.ok(llmPass.summary.includes("[SAFETY_ANCHOR]"), "SafetyAnchor must be pinned in LLM summary");
		assert.ok(llmPass.summary.includes("1. Цель врача"));

		// Verify offline/error fallback keeps all FDI teeth & amounts honestly
		const fallbackPass = await runStructuredCompactionPass({
			history,
			leadingSystemCount: 1,
			currentSummary: "",
			model: "deepseek-v4.1-flash",
			compactThresholdTokens: 300,
			toolsTokens: 50,
			retainedRecentTurns: 2,
			summarizeWithLlm: async () => {
				throw new Error("Simulated Lite LLM timeout");
			},
		});
		assert.equal(fallbackPass.compacted, true);
		assert.equal(fallbackPass.tier, "extractive_fallback");
		assert.ok(fallbackPass.summary.includes("#16") && fallbackPass.summary.includes("#36"));
		assert.ok(fallbackPass.summary.includes("12 500 руб"));

		// Cross-request initialSummary injection: injects once and NEVER duplicates
		const baseHistory: AgentRouterChatMessage[] = [
			{ role: "system", content: "STATIC_PREFIX" },
			{ role: "user", content: "Продолжаем визит" },
		];
		const injectedOnce = injectInitialSummaryIfNeeded(baseHistory, 1, llmPass.summary);
		const injectedTwice = injectInitialSummaryIfNeeded(injectedOnce, 1, llmPass.summary);
		assert.equal(
			injectedOnce.filter((m) => m.role === "system" && m.content?.includes("<conversation_summary>")).length,
			1,
		);
		assert.strictEqual(injectedTwice, injectedOnce, "initialSummary must NEVER be duplicated");
	});

	it("6. Tier-3 Reactive context_length_exceeded Recovery: retries ONCE on HTTP 400 overflow, fails cleanly on 2nd error, never matches unrelated 400s", async () => {
		// Negative matcher assertions: unrelated 400 or 429 rate-limit must NOT match
		assert.equal(isContextLengthExceededError(new Error("AgentRouter HTTP 400: invalid tool schema")), false);
		assert.equal(isContextLengthExceededError(new Error("AgentRouter HTTP 429: rate limit token limit exceeded")), false);
		assert.equal(isContextLengthExceededError(new Error("AgentRouter HTTP 400: maximum context length exceeded (131072 > 128000)")), true);

		const ctx: DentalToolContext = {
			organizationId: "org-non-uuid-unit",
			patientId: TEST_PATIENT_ID,
			runtimeMode: "web_browser",
		};
		const longMessages: AgentRouterChatMessage[] = [
			{ role: "user", content: "Зуб 26 пульпит K04.0, подробный анамнез. ".repeat(30) },
			{ role: "assistant", content: "Собрали карту по зубу 26. ".repeat(30) },
			{ role: "user", content: "Шаг 2: смета 18 000 руб. ".repeat(30) },
			{ role: "assistant", content: "Смета 18 000 руб готова. ".repeat(30) },
			{ role: "user", content: "Дай краткий итог." },
		];

		// Case A: 1st call throws HTTP 400 context_length_exceeded -> emergency compact -> 2nd call succeeds!
		let attemptsA = 0;
		const compactEventsA: AgentHarnessEventCompactTriggered[] = [];
		const clientRecover = makeMockClient(async (_params, idx) => {
			attemptsA = idx;
			if (idx === 1) {
				throw new Error("AgentRouter HTTP 400 error: This model's maximum context length is 32000 tokens (context_length_exceeded)");
			}
			return {
				id: "resp_recovered",
				object: "chat.completion",
				created: Date.now(),
				model: "deepseek-v4.1-flash",
				choices: [{ index: 0, message: { role: "assistant", content: "Итог по зубу 26: смета 18 000 ₽." }, finish_reason: "stop" }],
				usage: { prompt_tokens: 900, completion_tokens: 30, total_tokens: 930, prompt_cache_hit_tokens: 400 },
			};
		});

		const resA = await runAgentHarness({
			messages: longMessages,
			context: ctx,
			client: clientRecover,
			stream: false,
			interactionMode: "chat",
			enableAutoCompaction: false, // force hitting provider overflow directly
			fallbackToDeterministicAgent: false,
			onEvent: (ev: AgentHarnessEvent) => {
				if (ev.type === "compact_triggered") compactEventsA.push(ev);
			},
		});
		assert.equal(attemptsA, 2, "Must retry exactly once after reactive overflow compaction");
		assert.equal(resA.compacted, true);
		assert.equal(resA.compactionTier, "reactive_overflow");
		assert.equal(compactEventsA.length, 1);
		assert.equal(compactEventsA[0]?.compactionTier, "reactive_overflow");
		assert.ok(resA.text.includes("18 000"));

		// Case B: Both 1st and 2nd call throw context_length_exceeded -> must fail honestly after 2 calls (NO infinite loop!)
		let attemptsB = 0;
		const clientAlwaysOverflow = makeMockClient(async (_params, idx) => {
			attemptsB = idx;
			throw new Error("AgentRouter HTTP 400: maximum context length exceeded");
		});
		await assert.rejects(
			() =>
				runAgentHarness({
					messages: longMessages,
					context: ctx,
					client: clientAlwaysOverflow,
					stream: false,
					interactionMode: "chat",
					enableAutoCompaction: false,
					fallbackToDeterministicAgent: false,
				}),
			/maximum context length exceeded/i,
		);
		assert.equal(attemptsB, 2, "Must stop after 1 reactive retry without looping");
	});

	it("7. Cumulative tokenUsage across 3 ReAct iterations + Manual /compact & forceCompact", async () => {
		const ctx: DentalToolContext = {
			organizationId: "org-non-uuid-unit",
			patientId: TEST_PATIENT_ID,
			runtimeMode: "web_browser",
		};

		// 3-iteration ReAct chain (2 tool turns + 1 final answer) -> cumulative prompt/completion/cached tokens
		const client3Turns = makeMockClient(async (_params, idx) => {
			if (idx === 1) {
				return {
					id: "r1",
					object: "chat.completion",
					created: Date.now(),
					model: "deepseek-v4.1-flash",
					choices: [
						{
							index: 0,
							message: {
								role: "assistant",
								content: null,
								tool_calls: [{ id: "c1", type: "function", function: { name: "crm_discover", arguments: '{"query":"склад"}' } }],
							},
							finish_reason: "tool_calls",
						},
					],
					usage: { prompt_tokens: 5_000, completion_tokens: 40, total_tokens: 5_040, prompt_cache_hit_tokens: 4_000 },
				};
			}
			if (idx === 2) {
				return {
					id: "r2",
					object: "chat.completion",
					created: Date.now(),
					model: "deepseek-v4.1-flash",
					choices: [
						{
							index: 0,
							message: {
								role: "assistant",
								content: null,
								tool_calls: [{ id: "c2", type: "function", function: { name: "crm_discover", arguments: '{"query":"касса"}' } }],
							},
							finish_reason: "tool_calls",
						},
					],
					usage: { prompt_tokens: 6_200, completion_tokens: 55, total_tokens: 6_255, prompt_cache_hit_tokens: 5_000 },
				};
			}
			return {
				id: "r3",
				object: "chat.completion",
				created: Date.now(),
				model: "deepseek-v4.1-flash",
				choices: [{ index: 0, message: { role: "assistant", content: "Проверил домены склада и кассы." }, finish_reason: "stop" }],
				usage: { prompt_tokens: 7_400, completion_tokens: 65, total_tokens: 7_465, prompt_cache_hit_tokens: 6_000 },
			};
		});

		const multiRes = await runAgentHarness({
			messages: [{ role: "user", content: "Покажи инструменты склада и кассы" }],
			context: ctx,
			client: client3Turns,
			stream: false,
			byokModel: "deepseek-v4.1-flash",
		});

		assert.equal(multiRes.iterations, 3);
		assert.equal(multiRes.tokenUsage?.promptTokens, 5_000 + 6_200 + 7_400);
		assert.equal(multiRes.tokenUsage?.completionTokens, 40 + 55 + 65);
		assert.equal(multiRes.tokenUsage?.cachedPromptTokens, 4_000 + 5_000 + 6_000);
		assert.equal(multiRes.tokenUsage?.cacheHitPct, 80.6);
		assert.equal(multiRes.tokenUsage?.totalTokens, 5_000 + 6_200 + 7_400 + 40 + 55 + 65);
		assert.equal(multiRes.tokenUsage?.lastTurnPromptTokens, 7_400);
		assert.ok((multiRes.tokenUsage?.workingContextBudgetTokens ?? 0) > 0);
		assert.ok(typeof multiRes.tokenUsage?.contextFillPct === "number");

		// Manual `/compact` command below 82% threshold -> compacts immediately without calling LLM chat turn
		let llmCalledOnSlash = false;
		const slashClient = makeMockClient(async () => {
			llmCalledOnSlash = true;
			throw new Error("Should not call chat LLM on bare /compact command");
		});
		const manualRes = await runAgentHarness({
			messages: [
				{ role: "user", content: "Зуб 46 кариес K02.1, стоимость 6 400 руб." },
				{ role: "assistant", content: "Внёс зуб 46 и смету 6 400 руб." },
				{ role: "user", content: "/compact" },
			],
			context: ctx,
			client: slashClient,
			stream: false,
			interactionMode: "chat",
		});
		assert.equal(llmCalledOnSlash, false);
		assert.equal(manualRes.compacted, true);
		assert.ok(manualRes.summary && manualRes.summary.includes("#46"));
		assert.ok(manualRes.text.includes("Диалог сжат"));

		// Explicit `forceCompact: true` flag with normal user prompt -> compacts first, then answers
		const forcedRes = await runAgentHarness({
			messages: [
				{ role: "user", content: "Зуб 14 кариес K02.1, сумма 5 200 руб." },
				{ role: "assistant", content: "Сохранено." },
				{ role: "user", content: "Какой план на следующий визит?" },
			],
			context: ctx,
			client: makeMockClient(async () => ({
				id: "forced_ok",
				object: "chat.completion",
				created: Date.now(),
				model: "deepseek-v4.1-flash",
				choices: [{ index: 0, message: { role: "assistant", content: "Продолжаем лечение зуба 14." }, finish_reason: "stop" }],
				usage: { prompt_tokens: 400, completion_tokens: 20, total_tokens: 420 },
			})),
			stream: false,
			interactionMode: "chat",
			forceCompact: true,
		});
		assert.equal(forcedRes.compacted, true);
		assert.ok(forcedRes.summary?.includes("#14"));
		assert.ok(forcedRes.text.includes("14"));
	});

	describe("8. AI Pricing & PG18 Quota Accounting with KV-Cache Discount", () => {
		before(async () => {
			await purgeFixtureOrganizations([TEST_ORG_ID]);
			const client = await pool.connect();
			try {
				await client.query("BEGIN");
				await client.query(
					"SELECT set_config('app.current_tenant', $1, true), set_config('app.superuser_bypass', 'off', true)",
					[TEST_ORG_ID],
				);
				await client.query(
					`INSERT INTO organizations (id, name, login_id, password_hash)
					 VALUES ($1, 'Клиника QuotaCacheR3', $2, 'hash_test')
					 ON CONFLICT (id) DO NOTHING`,
					[TEST_ORG_ID, `qcr3_${TEST_ORG_ID.slice(0, 8)}`],
				);
				await client.query(
					`INSERT INTO clinics (id, organization_id, name, timezone)
					 VALUES ($1, $2, 'Клиника R3', 'Europe/Moscow')
					 ON CONFLICT (id) DO NOTHING`,
					[fixtureUuid("compactionKvCacheQuotaR3", 2), TEST_ORG_ID],
				);
				await client.query(
					`INSERT INTO clinic_settings_v2 (organization_id, scope_type, scope_id, setting_key, value_json, updated_at)
					 VALUES ($1, 'org', $1, 'ai.llm.monthly_token_budget', '300000'::jsonb, now()),
					        ($1, 'org', $1, 'ai.llm.routing_mode', '"server_managed"'::jsonb, now())
					 ON CONFLICT (organization_id, scope_type, scope_id, setting_key) DO UPDATE SET value_json = EXCLUDED.value_json`,
					[TEST_ORG_ID],
				);
				await client.query("COMMIT");
			} catch (err) {
				await client.query("ROLLBACK");
				throw err;
			} finally {
				client.release();
			}
		});

		after(async () => {
			await purgeFixtureOrganizations([TEST_ORG_ID]);
		});

		it("8.1 estimateAiCostKopecks applies real 90-98% KV-cache discount and clamps cached > prompt", () => {
			const dsPricing = resolveModelPricingKopecks("deepseek-v4.1-flash", "deepseek");
			assert.equal(dsPricing.inputPer1M, 1500);
			assert.equal(dsPricing.cachedInputPer1M, 30);

			const uncachedCost = estimateAiCostKopecks({
				model: "deepseek-v4.1-flash",
				promptTokens: 1_000_000,
				completionTokens: 0,
				cachedPromptTokens: 0,
			});
			const cached90Cost = estimateAiCostKopecks({
				model: "deepseek-v4.1-flash",
				promptTokens: 1_000_000,
				completionTokens: 0,
				cachedPromptTokens: 900_000,
			});
			// 100k uncached * 1500/1M = 150 kop + 900k cached * 30/1M = 27 kop => 177 kop (~8.5x cheaper than 1500 kop!)
			assert.equal(uncachedCost, 1500);
			assert.equal(cached90Cost, 177);
			assert.ok(uncachedCost / cached90Cost >= 8, `Expected >=8x cache savings, got ${uncachedCost / cached90Cost}`);

			// Negative clamp check: cachedPromptTokens > promptTokens must NEVER yield negative cost
			const clampedCost = estimateAiCostKopecks({
				model: "deepseek-v4.1-flash",
				promptTokens: 100_000,
				completionTokens: 0,
				cachedPromptTokens: 999_999,
			});
			assert.equal(clampedCost, 3);
		});

		it("8.2 Real PG18 evaluateAndReserveQuotaInTx discounts cached_prompt_tokens (15% weight) and handles 0/large values", async () => {
			// Record 1,000,000 prompt tokens with 900,000 cached + 5,000 completion tokens.
			// Without cache discount -> 1,005,000 tokens (would EXCEED 300,000 budget!).
			// With cache discount -> (1,000,000 - 900,000) + CEIL(900,000 * 0.15) + 5,000 = 100,000 + 135,000 + 5,000 = 240,000 (< 300,000 -> ALLOWED!).
			await recordAiUsage({
				organizationId: TEST_ORG_ID,
				provider: "deepseek",
				model: "deepseek-v4.1-flash",
				feature: "agent_copilot",
				privacyMode: "anonymized_cloud",
				isByok: false,
				promptTokens: 1_000_000,
				cachedPromptTokens: 900_000,
				completionTokens: 5_000,
			});

			const expectedQuotaTokens = computeCacheDiscountedQuotaTokens({
				promptTokens: 1_000_000,
				cachedPromptTokens: 900_000,
				completionTokens: 5_000,
			});
			assert.equal(expectedQuotaTokens, 240_000);

			const quotaCheck = await assertAiQuotaAvailable(TEST_ORG_ID, {
				provider: "deepseek",
				estimatedRequestedTokens: 10_000,
			});
			assert.equal(quotaCheck.allowed, true);
			assert.equal(quotaCheck.usedTokens, 240_000);
			assert.equal(quotaCheck.remainingTokens, 50_000);
		});
	});

	it("9. computePromptCacheHitPct handles edge cases and getSharedKeepAliveFetch respects globalThis.fetch override", () => {
		assert.equal(DL_NEW_PROMPT_CACHE_HIT_TARGET_PCT, 95.5);
		assert.equal(DEFAULT_LLM_KEEP_ALIVE_TIMEOUT_MS, 30_000);
		assert.equal(computePromptCacheHitPct(0, 0), null);
		assert.equal(computePromptCacheHitPct(-10, 5), null);
		assert.equal(computePromptCacheHitPct(Number.NaN, 50), null);
		assert.equal(computePromptCacheHitPct(1_000, 955), 95.5);
		assert.equal(computePromptCacheHitPct(1_000, 1_500), 100);
		assert.equal(computePromptCacheHitPct(1_000, -50), 0);
		assert.equal(computePromptCacheHitPct(1_000, Number.NaN), 0);

		const originalFetch = globalThis.fetch;
		const sentinelFetch = (async () => new Response("ok")) as typeof fetch;
		try {
			globalThis.fetch = sentinelFetch;
			assert.equal(getSharedKeepAliveFetch(), sentinelFetch);
		} finally {
			globalThis.fetch = originalFetch;
		}
		assert.equal(typeof getSharedKeepAliveFetch(), "function");
	});

	it("10. Missing cache telemetry stays undefined (never fake 0%), wrapped tool list truncation preserves errors/IDs/*Kopecks, and keep-alive aborts hung sockets cleanly", async () => {
		const ctx: DentalToolContext = {
			organizationId: "org-non-uuid-unit",
			patientId: TEST_PATIENT_ID,
			runtimeMode: "web_browser",
			userRole: "owner",
			trustLevel: "autonomous",
		};
		// 10a. Missing prompt_tokens_details / prompt_cache_hit_tokens -> cacheHitPct MUST stay undefined
		const noCacheTelemetryClient = makeMockClient(async () => ({
			id: "no-cache-1",
			object: "chat.completion",
			created: 1766700000,
			model: "deepseek-v4.1-flash",
			choices: [
				{ index: 0, message: { role: "assistant", content: "Готово." }, finish_reason: "stop" },
			],
			usage: { prompt_tokens: 4_000, completion_tokens: 20, total_tokens: 4_020 },
		}));
		const noCacheRes = await runAgentHarness({
			messages: [{ role: "user", content: "Кто следующий пациент?" }],
			context: ctx,
			client: noCacheTelemetryClient,
			stream: false,
			interactionMode: "chat",
		});
		assert.equal(noCacheRes.tokenUsage?.cacheHitPct, undefined);
		assert.equal(noCacheRes.tokenUsage?.cachedPromptTokens, undefined);

		// 10b. Wrapped object tool output > 1800 chars keeps error/statusCode/patientId/amountKopecks intact
		const observedToolMessage = serializeToolOutputWithCap({
			ok: false,
			statusCode: 409,
			error: "Конфликт закрытия смены",
			patientId: "pat-42",
			amountKopecks: 150000,
			items: Array.from({ length: 40 }, (_, i) => ({
				id: `inv-${i}`,
				toothNumber: 36,
				note: `Подробное описание позиции номер ${i} для проверки обрезки длинных списков`,
			})),
		});
		const parsedToolPayload = JSON.parse(observedToolMessage) as Record<string, unknown>;
		assert.equal(parsedToolPayload.truncated, true);
		assert.equal(parsedToolPayload.totalCount, 40);
		assert.equal(parsedToolPayload.statusCode, 409);
		assert.equal(parsedToolPayload.error, "Конфликт закрытия смены");
		assert.equal(parsedToolPayload.patientId, "pat-42");
		assert.equal(parsedToolPayload.amountKopecks, 150000);
		assert.ok(Number(parsedToolPayload.omittedCount ?? 0) > 0);
		assert.ok(Array.isArray(parsedToolPayload.items));

		// 10c. Keep-alive dispatcher aborts hung loopback sockets cleanly via AbortSignal
		const server = http.createServer((_req, _res) => {
			// intentionally hang until client aborts
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const addr = server.address();
		assert.ok(addr && typeof addr === "object");
		const startedAt = Date.now();
		try {
			await assert.rejects(
				async () => {
					await getSharedKeepAliveFetch()(`http://127.0.0.1:${addr.port}/hang`, {
						signal: AbortSignal.timeout(100),
					});
				},
			);
			assert.ok(Date.now() - startedAt < 2_000, "AbortSignal must abort hung keep-alive socket promptly");
		} finally {
			await closeSharedKeepAliveDispatcher();
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	});
});
