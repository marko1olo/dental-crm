/**
 * batch151SessionLifecycleParity6G.test.ts — Behavioral parity & contract suite
 * covering the decomposed sessionLifecycle facade and all 6 DAG submodules:
 * - toolClassificationAndReporting.ts
 * - privacyAndContextSupport.ts
 * - sessionInit.ts
 * - turnPreparation.ts
 * - streamCompletionAndFinalize.ts
 * - toolExecutionAndRecovery.ts
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { C1C4_SEMANTIC_PRUNER_MAX_TOKENS } from "@dental/shared";
import {
	AgentRouterAllKeysExhaustedError,
	AgentRouterClient,
	type AgentRouterChatMessage,
	type AgentRouterChatResponse,
} from "../../ai/agentRouterClient.js";
import {
	AiByokKeyRequiredError,
	AiPrivacyBlockedError,
	AiQuotaExceededError,
} from "../../ai/privacy/index.js";
import type { AgentHarnessEvent } from "../../ai/harness/harnessTypes.js";
import {
	applyObservationMaskingPass,
	buildDeterministicActionReport,
	classifyToolCallForConcurrency,
	isCloudLlmFailoverError,
	runAgentHarness,
	serializeToolOutputWithCap,
} from "../../ai/harness/sessionLifecycle.js";
import {
	hasRecordedUndoableMutation,
	safeParseArgsObject,
} from "../../ai/harness/sessionLifecycle/toolClassificationAndReporting.js";
import {
	appendNoteToLastUserTurnContext,
	buildDeviceSwitchContextNote,
	createHarnessPrivacySession,
	createStreamCleanDeltaEmitter,
	injectDynamicContextIntoLastUser,
} from "../../ai/harness/sessionLifecycle/privacyAndContextSupport.js";

const SYNTH_ORG = "01945100-0000-7000-8000-000000000101";
const SYNTH_DOCTOR = "01945100-0000-7000-8000-000000000102";
const SYNTH_PATIENT = "01945100-0000-7000-8000-000000000103";

function makeBaseContext() {
	return {
		organizationId: SYNTH_ORG,
		doctorId: SYNTH_DOCTOR,
		userId: SYNTH_DOCTOR,
		userRole: "owner",
		clinicMode: "multi_chair" as const,
		clinicTimezone: "Asia/Vladivostok",
		patientId: SYNTH_PATIENT,
	};
}

function makeCompletion(
	content: string | null,
	options?: {
		toolCalls?: AgentRouterChatResponse["choices"][number]["message"]["tool_calls"];
		finishReason?: string;
		promptTokens?: number;
		completionTokens?: number;
		cachedTokens?: number;
	},
): AgentRouterChatResponse {
	return {
		id: "b151-resp",
		object: "chat.completion",
		created: 1_700_000_000,
		model: "synthetic-test-model",
		choices: [
			{
				index: 0,
				message: {
					role: "assistant",
					content,
					...(options?.toolCalls ? { tool_calls: options.toolCalls } : {}),
				},
				finish_reason: options?.finishReason ?? (options?.toolCalls ? "tool_calls" : "stop"),
			},
		],
		usage: {
			prompt_tokens: options?.promptTokens ?? 120,
			completion_tokens: options?.completionTokens ?? 30,
			total_tokens: (options?.promptTokens ?? 120) + (options?.completionTokens ?? 30),
			...(options?.cachedTokens !== undefined
				? { prompt_cache_hit_tokens: options.cachedTokens }
				: {}),
		},
	};
}

describe("Batch151 sessionLifecycle decomposition parity", () => {
	it("toolClassificationAndReporting: classifies concurrency, crm_call, hard locks, and entityKey", () => {
		assert.deepEqual(
			classifyToolCallForConcurrency("patient_search", { patientId: SYNTH_PATIENT }),
			{ readOnly: true, hardLocked: false, entityKey: `patient:${SYNTH_PATIENT}` },
		);
		assert.deepEqual(
			classifyToolCallForConcurrency("manage_billing_and_cashbox", { action: "list_operations" }),
			{ readOnly: true, hardLocked: false, entityKey: undefined },
		);
		const nestedCrmRead = classifyToolCallForConcurrency("crm_call", {
			domain: "patients",
			action: "lookup_patient_360",
			args: { patientId: SYNTH_PATIENT },
		});
		assert.equal(nestedCrmRead.readOnly, true);
		assert.equal(nestedCrmRead.hardLocked, false);
		assert.equal(nestedCrmRead.entityKey, `patient:${SYNTH_PATIENT}`);

		const unknownCrm = classifyToolCallForConcurrency("crm_call", {
			domain: "nonexistent_domain",
			action: "nope",
		});
		assert.deepEqual(unknownCrm, { readOnly: false, hardLocked: false, entityKey: undefined });

		const hardLock = classifyToolCallForConcurrency("manage_billing_and_cashbox", {
			action: "refund_payment",
			patientId: SYNTH_PATIENT,
		});
		assert.equal(hardLock.readOnly, false);
		assert.equal(hardLock.hardLocked, true);
		assert.equal(hardLock.entityKey, `patient:${SYNTH_PATIENT}`);
	});

	it("toolClassificationAndReporting: deterministic report formats kopecks, TZ slots, pending & failed", () => {
		const report = buildDeterministicActionReport(
			[
				{
					tool: "create_appointment",
					args: {},
					result: {
						appointmentId: "appt-42",
						startTime: "2026-12-30T14:30:00Z",
						amountKopecks: 250050,
						message: "Запись создана",
					},
				},
				{
					tool: "crm_call",
					args: {},
					result: { status: "confirmation_required", message: "Нужно подтверждение возврата" },
				},
				{
					tool: "update_tooth_status",
					args: {},
					result: { success: false, toothNumber: 36, error: "Сбой сохранения" },
				},
			],
			{
				reason: "max_iterations",
				iterations: 4,
				maxIterations: 4,
				clinicTimezone: "Asia/Vladivostok",
				extraNote: "Проверьте итоги.",
			},
		);
		assert.ok(report.includes("Выполнено:"), "Expected done section");
		assert.ok(report.includes("Ожидает подтверждения:"), "Expected pending section");
		assert.ok(report.includes("Ошибки или пропущено:"), "Expected failed section");
		assert.ok(report.includes("ID: appt-42"));
		assert.ok(report.includes("2") && report.includes("500") && report.includes("50"));
		assert.ok(report.includes("Asia/Vladivostok"));
		assert.ok(report.includes("00:30"), "Expected UTC 14:30 shifted to Vladivostok +10 = 00:30");
		assert.ok(report.includes("4 из 4"));
		assert.ok(report.includes("Проверьте итоги."));
	});

	it("toolClassificationAndReporting: failover error classifier, capped JSON, undo detection & JSON repair", () => {
		assert.equal(isCloudLlmFailoverError(new AgentRouterAllKeysExhaustedError("all down")), true);
		assert.equal(isCloudLlmFailoverError({ statusCode: 429 }), true);
		assert.equal(isCloudLlmFailoverError(new Error("ECONNREFUSED upstream")), true);
		assert.equal(isCloudLlmFailoverError(new AiByokKeyRequiredError("missing key")), false);
		assert.equal(isCloudLlmFailoverError(new AiQuotaExceededError(SYNTH_ORG, 1000, 500)), false);
		assert.equal(
			isCloudLlmFailoverError(
				new AiPrivacyBlockedError("AI_PRIVACY_RF_ONLY_BLOCKED", "privacy blocked", "rf_only"),
			),
			false,
		);
		assert.equal(isCloudLlmFailoverError(new Error("Invalid tool parameter schema")), false);

		const small = serializeToolOutputWithCap({ ok: true, count: 1 });
		assert.equal(small, JSON.stringify({ ok: true, count: 1 }));

		const maxChars = C1C4_SEMANTIC_PRUNER_MAX_TOKENS * 3;
		const oversizedItems = Array.from({ length: 120 }, (_, i) => ({
			id: `item-${i}`,
			title: `Позиция каталога ${i} ${"текст ".repeat(25)}`,
		}));
		const capped = JSON.parse(
			serializeToolOutputWithCap({
				ok: true,
				patientId: SYNTH_PATIENT,
				totalKopecks: 99000,
				items: oversizedItems,
			}),
		) as Record<string, unknown>;
		assert.equal(capped.truncated, true);
		assert.equal(capped.ok, true);
		assert.equal(capped.patientId, SYNTH_PATIENT);
		assert.equal(capped.totalKopecks, 99000);
		assert.equal(capped.totalCount, 120);
		assert.ok(typeof capped.omittedCount === "number" && capped.omittedCount > 0);
		assert.ok(JSON.stringify(capped).length <= maxChars + 200);

		const nonListCapped = JSON.parse(
			serializeToolOutputWithCap({ note: "а".repeat(maxChars + 500) }),
		) as Record<string, unknown>;
		assert.equal(nonListCapped.truncated, true);
		assert.equal(typeof nonListCapped.preview, "string");

		assert.equal(
			hasRecordedUndoableMutation([
				{ tool: "update_tooth_status", args: {}, result: { ok: false } },
			]),
			false,
		);
		assert.equal(
			hasRecordedUndoableMutation([
				{ tool: "crm_call", args: { domain: "odontogram", action: "update_tooth_status" }, result: { ok: true } },
			]),
			true,
		);
		assert.equal(
			hasRecordedUndoableMutation([
				{ tool: "patient_search", args: {}, result: { ok: true } },
			]),
			false,
		);
		assert.deepEqual(safeParseArgsObject('{"patientId":"p1",}'), { patientId: "p1" });
		assert.deepEqual(safeParseArgsObject("not json at all"), {});
		assert.deepEqual(safeParseArgsObject("[1,2,3]"), {});
	});

	it("privacyAndContextSupport: opt-in PHI session, <turn_context>, device switch, stream bracket buffer & masking", () => {
		const baseParams = { messages: [], context: makeBaseContext() };
		assert.equal(createHarnessPrivacySession(baseParams), null);
		const optInSession = createHarnessPrivacySession({
			...baseParams,
			maskPhiData: true,
			knownPiiNames: ["Петров Алексей Иванович"],
		});
		assert.ok(optInSession !== null);

		const baseMsgs: AgentRouterChatMessage[] = [
			{ role: "user", content: "Первый вопрос" },
			{ role: "assistant", content: "Ответ" },
			{ role: "user", content: "Второй вопрос" },
		];
		const injected = injectDynamicContextIntoLastUser(baseMsgs, "Пациент активен");
		assert.equal(injected[0]?.content, "Первый вопрос");
		assert.ok(String(injected[2]?.content).startsWith("<turn_context>\nПациент активен\n</turn_context>\n\nВторой вопрос"));

		const appended = appendNoteToLastUserTurnContext(injected, "[Заметка: режим]");
		const lastContent = String(appended[2]?.content);
		assert.equal(lastContent.match(/<turn_context>/g)?.length, 1);
		assert.ok(lastContent.includes("[Заметка: режим]\n</turn_context>"));

		const noUserInjected = injectDynamicContextIntoLastUser([{ role: "assistant", content: "x" }], "Контекст");
		assert.equal(noUserInjected[1]?.role, "user");
		assert.ok(String(noUserInjected[1]?.content).includes("Контекст"));

		assert.ok(buildDeviceSwitchContextNote("desktop_native").includes("DENTE Desktop"));
		assert.ok(buildDeviceSwitchContextNote("android_capacitor").includes("android_capacitor"));
		assert.ok(buildDeviceSwitchContextNote("web_browser").includes("web_browser"));

		const emitted: string[] = [];
		let tokenHits = 0;
		const emitter = createStreamCleanDeltaEmitter(
			optInSession,
			(ev) => {
				if (ev.type === "token") emitted.push(ev.text);
			},
			(ev) => {
				if (ev.type === "token") emitted.push(ev.text);
			},
			() => {
				tokenHits += 1;
			},
		);
		emitter.emitCleanDelta("Пациент [ФИО_");
		assert.equal(emitted.length, 1);
		assert.equal(emitted[0], "Пациент ");
		emitter.emitCleanDelta("1] записан");
		assert.equal(emitted.length, 2);
		assert.equal(emitted[1], "[ФИО_1] записан");
		emitter.emitCleanDelta(" [ТЕЛ");
		emitter.flushPendingTail();
		assert.equal(emitted[2], " ");
		assert.equal(emitted[3], "[ТЕЛ");
		assert.equal(tokenHits, 4);

		const shortHistory: AgentRouterChatMessage[] = [
			{ role: "system", content: "static" },
			{ role: "user", content: "hi" },
		];
		assert.equal(applyObservationMaskingPass(shortHistory, 1), shortHistory);
	});

	it("runAgentHarness: handles /compact early return, streaming turnSummary, DSML retry & quota rethrow", async () => {
		const compactEvents: AgentHarnessEvent[] = [];
		const compactResult = await runAgentHarness({
			messages: [{ role: "user", content: "/compact" }],
			context: makeBaseContext(),
			fallbackToDeterministicAgent: false,
			enableDecisionsPreGate: false,
			onEvent: (e) => {
				compactEvents.push(e);
			},
		});
		assert.equal(compactResult.iterations, 0);
		assert.ok(compactResult.text.includes("сжат") || compactResult.text.includes("короткая"));
		assert.ok(compactEvents.some((e) => e.type === "done"));

		// Streaming + DSML retry once
		let streamCalls = 0;
		const dsmlClient = new AgentRouterClient({ apiKeys: ["synthetic-key"] });
		dsmlClient.createStreamingChatCompletion = async (_params, callbacks) => {
			streamCalls += 1;
			if (streamCalls === 1) {
				callbacks.onChunk?.("<｜DSML｜invoke name=\"x\">");
				return makeCompletion("<｜DSML｜invoke name=\"x\">");
			}
			callbacks.onChunk?.("Готово: план проверен.");
			return makeCompletion("Готово: план проверен.", { promptTokens: 200, completionTokens: 20, cachedTokens: 150 });
		};
		const streamEvents: AgentHarnessEvent[] = [];
		const streamResult = await runAgentHarness({
			messages: [{ role: "user", content: "Проверь план" }],
			context: makeBaseContext(),
			client: dsmlClient,
			enableDecisionsPreGate: false,
			enableAutoCompaction: false,
			onEvent: (e) => {
				streamEvents.push(e);
			},
		});
		assert.equal(streamCalls, 2);
		assert.equal(streamResult.iterations, 1);
		assert.equal(streamResult.text, "Готово: план проверен.");
		assert.equal(streamResult.tokenUsage?.cachedPromptTokens, 150);
		assert.ok(streamEvents.some((e) => e.type === "done"));

		// Quota error MUST rethrow (never swallowed into offline fallback)
		const quotaClient = new AgentRouterClient({ apiKeys: ["synthetic-key"] });
		quotaClient.createChatCompletion = async () => {
			throw new AiQuotaExceededError(SYNTH_ORG, 1000, 500);
		};
		const quotaEvents: AgentHarnessEvent[] = [];
		await assert.rejects(
			() =>
				runAgentHarness({
					messages: [{ role: "user", content: "Запиши пациента" }],
					context: makeBaseContext(),
					client: quotaClient,
					stream: false,
					enableDecisionsPreGate: false,
					enableAutoCompaction: false,
					onEvent: (e) => {
						quotaEvents.push(e);
					},
				}),
			AiQuotaExceededError,
		);
		assert.ok(quotaEvents.some((e) => e.type === "error"));
	});

	it("runAgentHarness: handles DoomLoop break, maxIterations synthesis fallback, offline failover & Tier-3 overflow retry", async () => {
		// 1. Offline failover when all keys exhausted
		const downClient = new AgentRouterClient({ apiKeys: ["synthetic-key"] });
		downClient.createChatCompletion = async () => {
			throw new AgentRouterAllKeysExhaustedError("All keys exhausted");
		};
		const downResult = await runAgentHarness({
			messages: [{ role: "user", content: "Привет" }],
			context: makeBaseContext(),
			client: downClient,
			stream: false,
			enableDecisionsPreGate: false,
			enableAutoCompaction: false,
		});
		assert.ok(downResult.text.includes("временно недоступен"));
		assert.equal(downResult.iterations, 1);

		// 2. Max iterations synthesis throws -> deterministic action report
		let maxCalls = 0;
		const maxClient = new AgentRouterClient({ apiKeys: ["synthetic-key"] });
		maxClient.createChatCompletion = async () => {
			maxCalls += 1;
			if (maxCalls === 1) {
				return makeCompletion(null, {
					toolCalls: [
						{
							id: "tc_disc_max",
							type: "function",
							function: {
								name: "crm_discover",
								arguments: JSON.stringify({ query: "пациент", limit: 2 }),
							},
						},
					],
				});
			}
			throw new Error("synthesis boom");
		};
		const maxResult = await runAgentHarness({
			messages: [{ role: "user", content: "Найди пациента" }],
			context: makeBaseContext(),
			client: maxClient,
			stream: false,
			maxIterations: 1,
			enableDecisionsPreGate: false,
			enableAutoCompaction: false,
		});
		assert.equal(maxCalls, 2);
		assert.equal(maxResult.iterations, 1);
		assert.ok(maxResult.text.includes("Выполнено:"));
		assert.ok(maxResult.text.includes("1 из 1"));

		// 3a. Repeated confirmation abort on identical confirmation-gated crm_call
		let confirmTurn = 0;
		const confirmClient = new AgentRouterClient({ apiKeys: ["synthetic-key"] });
		confirmClient.createChatCompletion = async () => {
			confirmTurn += 1;
			return makeCompletion(null, {
				toolCalls: [
					{
						id: `tc_confirm_${confirmTurn}`,
						type: "function",
						function: {
							name: "crm_call",
							arguments: JSON.stringify({ domain: "invalid_domain", action: "bad_op" }),
						},
					},
				],
			});
		};
		const confirmResult = await runAgentHarness({
			messages: [{ role: "user", content: "Выполни операцию" }],
			context: makeBaseContext(),
			client: confirmClient,
			stream: false,
			maxIterations: 8,
			enableDecisionsPreGate: false,
			enableAutoCompaction: false,
		});
		assert.equal(confirmTurn, 2, `Expected repeated confirmation abort on turn 2, got ${confirmTurn}`);
		assert.ok(confirmResult.text.includes("Ожидает подтверждения:"));
		assert.ok(confirmResult.text.includes("Подтвердите указанное действие"));

		// 3b. Doom loop circuit break on repeated identical read-only tool calls
		let doomTurn = 0;
		const doomClient = new AgentRouterClient({ apiKeys: ["synthetic-key"] });
		doomClient.createChatCompletion = async () => {
			doomTurn += 1;
			return makeCompletion(null, {
				toolCalls: [
					{
						id: `tc_doom_${doomTurn}`,
						type: "function",
						function: {
							name: "crm_discover",
							arguments: JSON.stringify({ query: "расписание врача", limit: 2 }),
						},
					},
				],
			});
		};
		const doomResult = await runAgentHarness({
			messages: [{ role: "user", content: "Ищи расписание" }],
			context: makeBaseContext(),
			client: doomClient,
			stream: false,
			maxIterations: 8,
			enableDecisionsPreGate: false,
			enableAutoCompaction: false,
		});
		assert.ok(doomTurn < 8, `Expected doom loop to break early, got ${doomTurn} turns`);
		assert.ok(
			doomResult.text.includes("повторяющихся") || doomResult.text.includes("остановлено"),
			`Expected doom-loop message, got: ${doomResult.text} (turns=${doomTurn})`,
		);

		// 4. Tier-3 context_length_exceeded triggers emergency compaction & retries once
		let overflowCalls = 0;
		const overflowClient = new AgentRouterClient({ apiKeys: ["synthetic-key"] });
		overflowClient.createChatCompletion = async () => {
			overflowCalls += 1;
			if (overflowCalls === 1) {
				const err = new Error("context_length_exceeded: maximum context length");
				throw err;
			}
			return makeCompletion("Сжатый контекст обработан.");
		};
		const longHistory: AgentRouterChatMessage[] = [
			{ role: "user", content: `Первое сообщение ${"а".repeat(600)}` },
			{ role: "assistant", content: `Ответ ${"б".repeat(600)}` },
			{ role: "user", content: `Второе сообщение ${"в".repeat(600)}` },
			{ role: "assistant", content: `Ответ 2 ${"г".repeat(600)}` },
			{ role: "user", content: "Финальный вопрос" },
		];
		const overflowResult = await runAgentHarness({
			messages: longHistory,
			context: makeBaseContext(),
			client: overflowClient,
			stream: false,
			enableDecisionsPreGate: false,
			enableAutoCompaction: false,
			summarizeWithLlm: async () => null,
		});
		assert.equal(overflowCalls, 2);
		assert.equal(overflowResult.compacted, true);
		assert.equal(overflowResult.compactionTier, "reactive_overflow");
		assert.equal(overflowResult.text, "Сжатый контекст обработан.");

		// 5. Opt-in maskPhiData masks outbound message text and restores return text
		let sawOutbound = "";
		const phiClient = new AgentRouterClient({ apiKeys: ["synthetic-key"] });
		phiClient.createChatCompletion = async (req) => {
			sawOutbound = req.messages.map((m) => String(m.content ?? "")).join("\n");
			return makeCompletion("Принято для [ФИО_1].");
		};
		const phiEvents: AgentHarnessEvent[] = [];
		const phiResult = await runAgentHarness({
			messages: [{ role: "user", content: "Открой карту Соколов Иван Сергеевич" }],
			context: makeBaseContext(),
			client: phiClient,
			stream: false,
			maskPhiData: true,
			knownPiiNames: ["Соколов Иван Сергеевич"],
			enableDecisionsPreGate: false,
			enableAutoCompaction: false,
			onEvent: (e) => {
				phiEvents.push(e);
			},
		});
		assert.ok(!sawOutbound.includes("Соколов Иван Сергеевич"), "PHI name must be masked outbound");
		assert.ok(phiResult.text.includes("Соколов Иван Сергеевич"), "PHI name must be restored in result");
		const tokenEvt = phiEvents.find((e) => e.type === "token");
		assert.ok(
			tokenEvt && tokenEvt.type === "token" && tokenEvt.text.includes("Соколов Иван Сергеевич"),
			"PHI name must be restored in emitted events",
		);
	});
});
