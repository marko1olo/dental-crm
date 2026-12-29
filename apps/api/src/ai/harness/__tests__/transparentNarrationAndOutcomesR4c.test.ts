/**
 * transparentNarrationAndOutcomesR4c.test.ts — 6G Backend Tests for 08S §13 (AgentHarness-R4C):
 * 1. `reason_ru` extraction & stripping BEFORE `.strict()` Zod validation (zero Unrecognized key failures).
 * 2. `step_note` emitted on intermediate ReAct iterations with `tool_calls` without mashing into final text.
 * 3. Deterministic `stepOutcomeBuilder` (odontogram, billing `*Kopecks`, schedule `clinicTimezone`, HARD_LOCK, 403/409, <=4KB cap).
 * 4. `StreamingTurnSummaryFilter` chunk-split safety (3-chunk & 1-char split, zero JSON leak, preserves `pH < 5.5` & `<<<SUGGESTIONS:`).
 * 5. `buildDeterministicTurnSummary` fallback, `0px` noise rule for 0-step replies, and `eventLogReducer` cross-device sync round-trip.
 * 6. `measurePrefixBudget()` `withinTargetWindow === true` across all 3 runtime profiles with `reason_ru` and zero forbidden strict keywords.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	copilotSyncEventSchema,
	formatHlcTimestamp,
	reduceCopilotEventLog,
	type AgentStepOutcome,
} from "@dental/shared";
import {
	AgentRouterClient,
	type AgentRouterChatParams,
	type AgentRouterChatResponse,
	type AgentRouterStreamCallbacks,
} from "../../agentRouterClient.js";
import type { AgentRuntimeMode, DentalToolContext } from "../../dentalTools.js";
import {
	buildCompactStaticPrefix,
	findForbiddenStrictSchemaKeywords,
	getFrozenCoreTools,
	measurePrefixBudget,
} from "../discovery/index.js";
import type { AgentHarnessEvent } from "../harnessTypes.js";
import { runAgentHarness } from "../sessionLifecycle.js";
import {
	buildAgentStepOutcome,
	buildFallbackNarrationRu,
	extractAndStripReasonRu,
} from "../stepOutcomeBuilder.js";
import { ToolDispatcher } from "../toolDispatcher.js";
import {
	StreamingTurnSummaryFilter,
	buildDeterministicTurnSummary,
	extractTurnSummaryFromText,
	mergeTurnSummaryWithOutcomes,
} from "../turnSummaryExtractor.js";

const ORG_ID = "01950000-0000-7000-8000-000000000101";
const SESSION_ID = "01950000-0000-7000-8000-000000000102";
const RUN_ID = "01950000-0000-7000-8000-000000000103";

const BASE_TOOL_CTX: DentalToolContext = {
	organizationId: ORG_ID,
	userId: "01950000-0000-7000-8000-000000000104",
	doctorId: "01950000-0000-7000-8000-000000000104",
	userRole: "doctor",
	clinicMode: "clinic_standard",
	clinicTimezone: "Asia/Yekaterinburg",
	runtimeMode: "web_browser",
};

function makeStubClient(
	handler: (
		params: AgentRouterChatParams,
		callIndex: number,
		streamCallbacks?: AgentRouterStreamCallbacks,
	) => Promise<AgentRouterChatResponse>,
): AgentRouterClient {
	let callIndex = 0;
	class StubRouterClient extends AgentRouterClient {
		override async createChatCompletion(
			params: AgentRouterChatParams,
		): Promise<AgentRouterChatResponse> {
			callIndex += 1;
			return handler(params, callIndex);
		}
		override async createStreamingChatCompletion(
			params: AgentRouterChatParams,
			callbacks: AgentRouterStreamCallbacks,
		): Promise<AgentRouterChatResponse> {
			callIndex += 1;
			return handler(params, callIndex, callbacks);
		}
	}
	return new StubRouterClient({ apiKeys: ["sk-test-synthetic-r4c-key-000001"] });
}

describe("AgentHarness-R4C (08S §13): 4-Layer Transparency & Structured Outcomes", () => {
	it("1. Strips reason_ru BEFORE .strict() Zod validation, redacts PII/jargon, and computes fallback narration", async () => {
		const events: AgentHarnessEvent[] = [];
		const dispatcher = new ToolDispatcher(
			BASE_TOOL_CTX,
			false,
			(ev) => {
				events.push(ev);
			},
			"balanced",
		);

		// generate_clinical_protocol_entry uses a `.strict()` Zod schema — previously an extra key failed with INVALID_TOOL_ARGS
		const dispatchRes = await dispatcher.dispatchToolCall({
			id: "call_strict_1",
			type: "function",
			function: {
				name: "generate_clinical_protocol_entry",
				arguments: JSON.stringify({
					toothNumber: 36,
					diagnosisMkb: "K02.1",
					complaints: "Боль от холодного",
					reason_ru: "Готовлю дневник по зубу 36 (тел +7 999 123-45-67) через API",
				}),
			},
		});

		const startEvent = events.find((e) => e.type === "tool_start");
		const endEvent = events.find((e) => e.type === "tool_end");
		assert.ok(startEvent && startEvent.type === "tool_start");
		assert.ok(endEvent && endEvent.type === "tool_end");

		// Must NOT fail `.strict()` validation with unrecognized_keys
		const resRec = dispatchRes.result as Record<string, unknown>;
		assert.notEqual(resRec.code, "INVALID_TOOL_ARGS");
		assert.equal("reason_ru" in dispatchRes.parsedArgs, false);
		assert.equal("reason_ru" in startEvent.args, false);

		// Narration sanitized: phone redacted, "API" jargon stripped, tooth preserved
		assert.ok(startEvent.narrationRu);
		assert.equal(startEvent.narrationRu.includes("36"), true);
		assert.equal(startEvent.narrationRu.includes("123-45-67"), false);
		assert.equal(/\bAPI\b/.test(startEvent.narrationRu), false);
		assert.ok(endEvent.stepOutcome);
		assert.equal(endEvent.stepOutcome.status, "done");

		// Nested `reason_ru` inside `crm_call.args` is also stripped cleanly
		const strippedCrm = extractAndStripReasonRu(
			{
				domain: "odontogram",
				action: "update_tooth_status",
				args: { toothNumber: 36, state: "caries", reason_ru: "Отмечаю кариес на 36" },
			},
			"crm_call",
		);
		assert.equal(strippedCrm.reasonRu, "Отмечаю кариес на 36");
		assert.equal(
			"reason_ru" in (strippedCrm.cleanArgs.args as Record<string, unknown>),
			false,
		);

		// Fallback narration includes key parameters when model omits `reason_ru`
		const fallback = buildFallbackNarrationRu({
			toolName: "create_appointment",
			args: { startTime: "2026-12-26T09:00:00Z" },
			clinicTimezone: "Asia/Yekaterinburg",
		});
		assert.equal(fallback.includes("26.12 14:00"), true);
	});

	it("2. Emits step_note on intermediate ReAct iteration with tool_calls without mashing into final answer", async () => {
		const events: AgentHarnessEvent[] = [];
		const client = makeStubClient(async (_params, callIndex) => {
			if (callIndex === 1) {
				return {
					id: "resp-1",
					object: "chat.completion",
					created: 1766700000,
					model: _params.model ?? "synthetic-r4c-model",
					choices: [
						{
							index: 0,
							finish_reason: "tool_calls",
							message: {
								role: "assistant",
								content: "Сверяю жалобы и готовлю черновик дневника по зубу 36.",
								tool_calls: [
									{
										id: "call_proto_1",
										type: "function",
										function: {
											name: "generate_clinical_protocol_entry",
											arguments: JSON.stringify({
												toothNumber: 36,
												diagnosisMkb: "K02.1",
												reason_ru: "Формирую дневник осмотра для зуба 36",
											}),
										},
									},
								],
							},
						},
					],
				};
			}
			return {
				id: "resp-2",
				object: "chat.completion",
				created: 1766700000,
				model: _params.model ?? "synthetic-r4c-model",
				choices: [
					{
						index: 0,
						finish_reason: "stop",
						message: {
							role: "assistant",
							content:
								'Черновик дневника по зубу 36 готов.<<<TURN_SUMMARY: {"findings":["Глубокий кариес 36"],"results":["Подготовлен черновик дневника"],"sources":["Медкарта приёма"],"nextSteps":["Проверить и подписать дневник"]}>>>',
						},
					},
				],
			};
		});

		const result = await runAgentHarness({
			messages: [{ role: "user", content: "Подготовь дневник по зубу 36, К02.1" }],
			context: BASE_TOOL_CTX,
			client,
			stream: false,
			onEvent: (ev) => {
				events.push(ev);
			},
		});

		const stepNotes = events.filter((e) => e.type === "step_note");
		assert.equal(stepNotes.length, 1);
		assert.equal(stepNotes[0]?.type === "step_note" ? stepNotes[0].iteration : -1, 1);
		assert.equal(
			stepNotes[0]?.type === "step_note"
				? stepNotes[0].text.includes("Сверяю жалобы")
				: false,
			true,
		);

		// Interim note MUST NOT be emitted as a token or concatenated into final response text
		const tokenText = events
			.filter((e): e is Extract<AgentHarnessEvent, { type: "token" }> => e.type === "token")
			.map((e) => e.text)
			.join("");
		assert.equal(tokenText.includes("Сверяю жалобы"), false);
		assert.equal(result.text.includes("Сверяю жалобы"), false);
		assert.equal(result.text.includes("<<<TURN_SUMMARY:"), false);
		assert.equal(result.text.includes("Черновик дневника по зубу 36 готов"), true);

		const summaryEvents = events.filter((e) => e.type === "turn_summary");
		assert.equal(summaryEvents.length, 1);
		assert.deepEqual(result.turnSummary?.findings, ["Глубокий кариес 36"]);
		assert.equal(result.turnSummary?.nextSteps?.[0], "Проверить и подписать дневник");
	});

	it("3. Builds deterministic server stepOutcome for odontogram, billing (*Kopecks), schedule (clinicTimezone), HARD_LOCK, 403/409, and enforces <=4KB cap", () => {
		// Odontogram
		const odonto = buildAgentStepOutcome({
			toolName: "update_tooth_status",
			args: { toothNumber: 36, state: "caries", surfaces: ["M", "O", "D"] },
			result: {
				success: true,
				toothNumber: 36,
				previousState: "healthy",
				newState: "caries",
				message: "Статус зуба 36 обновлён",
			},
		});
		assert.equal(odonto.status, "done");
		assert.equal(odonto.chips?.includes("Зуб 36"), true);
		assert.equal(odonto.chips?.includes("Кариес"), true);
		assert.equal(odonto.chips?.includes("Поверхности MOD"), true);
		assert.deepEqual(odonto.diff, { before: "Интактный", after: "Кариес" });
		assert.deepEqual(odonto.deepLink, { label: "К зубу 36", target: "odontogram:36" });
		assert.equal(odonto.sources?.includes("Медкарта приёма"), true);

		// Billing (*Kopecks via formatKopecksToRub — zero float / 100!)
		const invoice = buildAgentStepOutcome({
			toolName: "create_invoice_draft",
			args: {
				items: [
					{ title: "Лечение кариеса 36", priceKopecks: 1_000_000 },
					{ title: "Анестезия", priceKopecks: 850_000 },
				],
				discountKopecks: 150_000,
			},
			result: {
				success: true,
				totalPriceKopecks: 1_850_000,
				message: "Черновик счёта создан",
			},
		});
		assert.equal(invoice.status, "done");
		const amountChip = invoice.chips?.find((c) => c.includes("18") && c.includes("500") && c.includes("₽"));
		assert.ok(amountChip, `Expected formatted kopecks chip in ${JSON.stringify(invoice.chips)}`);
		assert.ok(invoice.priceBasisRu?.includes("прейскуранту"));
		assert.ok(invoice.priceBasisRu?.includes("1") && invoice.priceBasisRu?.includes("500"));
		assert.deepEqual(invoice.deepLink, { label: "Открыть счёт", target: "billing" });

		// Schedule in Asia/Yekaterinburg (UTC+5) vs Europe/Moscow (UTC+3)
		const schedEkb = buildAgentStepOutcome({
			toolName: "update_appointment_status_or_reschedule",
			args: { appointmentId: "appt-1", newStartTime: "2026-12-26T09:00:00Z", durationMinutes: 60 },
			result: {
				success: true,
				previousStartTime: "2026-12-25T07:00:00Z",
				newStartTime: "2026-12-26T09:00:00Z",
				message: "Запись перенесена",
			},
			clinicTimezone: "Asia/Yekaterinburg",
		});
		assert.equal(schedEkb.chips?.includes("26.12 14:00"), true);
		assert.equal(schedEkb.chips?.includes("60 мин"), true);
		assert.deepEqual(schedEkb.diff, { before: "25.12 12:00", after: "26.12 14:00" });
		assert.deepEqual(schedEkb.deepLink, { label: "К расписанию", target: "schedule:2026-12-26" });

		const schedMsk = buildAgentStepOutcome({
			toolName: "create_appointment",
			args: { startTime: "2026-12-26T09:00:00Z" },
			result: { success: true, startTime: "2026-12-26T09:00:00Z" },
			clinicTimezone: "Europe/Moscow",
		});
		assert.equal(schedMsk.chips?.includes("26.12 12:00"), true);

		// HARD_LOCK / TAINT_LOCK
		const hardLock = buildAgentStepOutcome({
			toolName: "manage_billing_and_cashbox",
			action: "refund_payment",
			args: { action: "refund_payment", amountKopecks: 450_000 },
			result: {
				status: "confirmation_required",
				code: "TAINT_LOCKED",
				taintLocked: true,
				message: "Требуется подтверждение",
			},
			isConfirmationRequired: true,
		});
		assert.equal(hardLock.status, "awaiting_confirm");
		assert.ok(hardLock.warnings?.[0]?.includes("внешние данные"));

		// 403 FORBIDDEN_ROLE (zero raw HTTP 403 jargon)
		const forbidden = buildAgentStepOutcome({
			toolName: "crm_call",
			domain: "analytics",
			action: "get_executive_kpi_pnl",
			args: { domain: "analytics", action: "get_executive_kpi_pnl" },
			result: {
				success: false,
				code: "FORBIDDEN_ROLE",
				error: "HTTP 403 Forbidden: analytics.pnl UUID missing",
			},
		});
		assert.equal(forbidden.status, "error");
		assert.equal(forbidden.whatDoneRu.includes("403"), false);
		assert.equal(forbidden.whatDoneRu.includes("UUID"), false);
		assert.equal(forbidden.whatDoneRu.includes("прав"), true);

		// HTML/base64 strip & <= 4000 bytes cap
		const hugeDataUri = `data:image/png;base64,${"A".repeat(8000)}`;
		const noisy = buildAgentStepOutcome({
			toolName: "patient_search",
			args: { query: "Иванов" },
			result: {
				success: true,
				message: `<script>alert(1)</script>Найдено: ${hugeDataUri} карта`,
			},
		});
		assert.equal(noisy.whatDoneRu.includes("base64"), false);
		assert.equal(noisy.whatDoneRu.includes("<script>"), false);
		assert.ok(Buffer.byteLength(JSON.stringify(noisy), "utf8") <= 4_000);
	});

	it("4. StreamingTurnSummaryFilter handles 3-chunk & 1-char splits with 0 leaked JSON while preserving pH < 5.5 and <<<SUGGESTIONS:", () => {
		const payload =
			'При pH < 5.5 и 2 < 3 эмаль деминерализуется («<<зона риска>>»). Рекомендую реминерализацию.\n' +
			'<<<TURN_SUMMARY: {"findings":["Риск деминерализации при pH < 5.5"],"results":["Обновлён зуб 36"],"attention":["Контроль через 14 дней"],"sources":["Медкарта приёма"],"nextSteps":["Записать на контроль"]}>>>' +
			'\n<<<SUGGESTIONS: ["Записать на контроль", "Открыть смету"]>>>';

		// 3-chunk split directly inside the marker and JSON payload
		const chunks3 = [
			'При pH < 5.5 и 2 < 3 эмаль деминерализуется («<<зона риска>>»). Рекомендую реминерализацию.\n<<<TURN',
			'_SUMMARY: {"fin',
			'dings":["Риск деминерализации при pH < 5.5"],"results":["Обновлён зуб 36"],"attention":["Контроль через 14 дней"],"sources":["Медкарта приёма"],"nextSteps":["Записать на контроль"]}>>>\n<<<SUGGESTIONS: ["Записать на контроль", "Открыть смету"]>>>',
		];

		let cleanOut3 = "";
		const filter3 = new StreamingTurnSummaryFilter({
			onCleanDelta: (delta) => {
				cleanOut3 += delta;
			},
		});
		for (const c of chunks3) filter3.feed(c);
		filter3.flush();

		assert.equal(cleanOut3.includes("<<<TURN_SUMMARY"), false);
		assert.equal(cleanOut3.includes('"findings"'), false);
		assert.equal(cleanOut3.includes("pH < 5.5"), true);
		assert.equal(cleanOut3.includes("2 < 3"), true);
		assert.equal(cleanOut3.includes("<<зона риска>>"), true);
		assert.equal(cleanOut3.includes('<<<SUGGESTIONS: ["Записать на контроль", "Открыть смету"]>>>'), true);
		assert.deepEqual(filter3.getExtractedSummary()?.findings, ["Риск деминерализации при pH < 5.5"]);
		assert.deepEqual(filter3.getExtractedSummary()?.results, ["Обновлён зуб 36"]);
		assert.deepEqual(filter3.getExtractedSummary()?.attention, ["Контроль через 14 дней"]);
		assert.deepEqual(filter3.getExtractedSummary()?.sources, ["Медкарта приёма"]);
		assert.deepEqual(filter3.getExtractedSummary()?.nextSteps, ["Записать на контроль"]);

		// 1-char adversarial split across the entire string
		let cleanOut1 = "";
		const filter1 = new StreamingTurnSummaryFilter({
			onCleanDelta: (delta) => {
				cleanOut1 += delta;
			},
		});
		for (const ch of payload) filter1.feed(ch);
		filter1.flush();
		assert.equal(cleanOut1, cleanOut3);
		assert.deepEqual(filter1.getExtractedSummary(), filter3.getExtractedSummary());

		// Truncated / unclosed `<<<TURN_SUMMARY:` at EOF must NEVER leak raw JSON to doctor
		let cleanTrunc = "";
		const filterTrunc = new StreamingTurnSummaryFilter({
			onCleanDelta: (delta) => {
				cleanTrunc += delta;
			},
		});
		filterTrunc.feed('План готов. <<<TURN_SUMMARY: {"results":["Шаг 1"]');
		filterTrunc.flush();
		assert.equal(cleanTrunc.trim(), "План готов.");
		assert.equal(cleanTrunc.includes("TURN_SUMMARY"), false);
		assert.deepEqual(filterTrunc.getExtractedSummary()?.results, ["Шаг 1"]);

		// Non-streaming extractor parity
		const extracted = extractTurnSummaryFromText(payload);
		assert.equal(extracted.cleanText.includes("<<<TURN_SUMMARY"), false);
		assert.equal(extracted.cleanText.includes("pH < 5.5"), true);
		assert.deepEqual(extracted.summary?.results, ["Обновлён зуб 36"]);
	});

	it("5. Deterministic fallback when model omits trailer, 0px noise for 0-step reply, and eventLogReducer cross-device round-trip", async () => {
		// (a) Fallback when model runs a tool and forgets `<<<TURN_SUMMARY:`
		const fallbackEvents: AgentHarnessEvent[] = [];
		const fallbackClient = makeStubClient(async (_params, callIndex, streamCb) => {
			if (callIndex === 1) {
				return {
					id: "fb-1",
					object: "chat.completion",
					created: 1766700000,
					model: _params.model ?? "synthetic-r4c-model",
					choices: [
						{
							index: 0,
							finish_reason: "tool_calls",
							message: {
								role: "assistant",
								content: null,
								tool_calls: [
									{
										id: "call_fb_1",
										type: "function",
										function: {
											name: "generate_clinical_protocol_entry",
											arguments: JSON.stringify({
												toothNumber: 46,
												diagnosisMkb: "K04.0",
												reason_ru: "Готовлю дневник для зуба 46",
											}),
										},
									},
								],
							},
						},
					],
				};
			}
			const finalMsg = "Дневник для зуба 46 готов.";
			streamCb?.onChunk?.(finalMsg);
			return {
				id: "fb-2",
				object: "chat.completion",
				created: 1766700000,
				model: _params.model ?? "synthetic-r4c-model",
				choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: finalMsg } }],
			};
		});

		const fbRes = await runAgentHarness({
			messages: [{ role: "user", content: "Оформи дневник по 46" }],
			context: BASE_TOOL_CTX,
			client: fallbackClient,
			stream: true,
			onEvent: (ev) => {
				fallbackEvents.push(ev);
			},
		});

		assert.ok(fbRes.turnSummary, "Expected deterministic fallback turnSummary after tool call");
		assert.ok((fbRes.turnSummary.results?.length ?? 0) >= 1);
		assert.equal(fbRes.turnSummary.sources?.includes("Медкарта приёма"), true);
		assert.equal(fallbackEvents.some((e) => e.type === "turn_summary"), true);

		// (b) 0px noise rule: simple 0-step reply without findings/results/attention emits NO turn_summary
		const zeroEvents: AgentHarnessEvent[] = [];
		const zeroClient = makeStubClient(async (_params, _callIndex, streamCb) => {
			const reply = "Здравствуйте! Подскажите, с каким пациентом работаем?";
			streamCb?.onChunk?.(reply);
			return {
				id: "z-1",
				object: "chat.completion",
				created: 1766700000,
				model: _params.model ?? "synthetic-r4c-model",
				choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: reply } }],
			};
		});
		const zeroRes = await runAgentHarness({
			messages: [{ role: "user", content: "Привет" }],
			context: BASE_TOOL_CTX,
			client: zeroClient,
			stream: true,
			onEvent: (ev) => {
				zeroEvents.push(ev);
			},
		});
		assert.equal(zeroRes.turnSummary, undefined);
		assert.equal(zeroEvents.some((e) => e.type === "turn_summary"), false);
		assert.equal(buildDeterministicTurnSummary([]), null);

		// (c) Cross-device eventLogReducer round-trip with step_note, narrationRu, stepOutcome, turn_summary
		const sampleOutcome: AgentStepOutcome = {
			status: "done",
			whatDoneRu: "Обновили формулу зуба 36",
			chips: ["Зуб 36", "Кариес"],
			diff: { before: "Интактный", after: "Кариес" },
			sources: ["Медкарта приёма"],
			deepLink: { label: "К зубу 36", target: "odontogram:36" },
		};
		const baseMs = Date.UTC(2026, 11, 24, 9, 0, 0);
		const mkEvent = (seq: number, eventType: string, payload: Record<string, unknown>) =>
			copilotSyncEventSchema.parse({
				id: `01950000-0000-7000-8000-${String(seq).padStart(12, "0")}`,
				organizationId: ORG_ID,
				sessionId: SESSION_ID,
				seq,
				deviceId: "pc-1",
				runtimeMode: "web_browser",
				hlcTs: formatHlcTimestamp({ physicalMs: baseMs + seq * 100, logical: 0, nodeId: "pc-1" }),
				runId: RUN_ID,
				createdAtIso: new Date(baseMs + seq * 100).toISOString(),
				schemaVersion: 2,
				taintedLabels: [],
				eventType,
				payload,
			});

		const syncEvents = [
			mkEvent(1, "user_message", { content: "Отметь кариес на 36", source: "text" }),
			mkEvent(2, "step_note", { text: "Проверяю текущий статус зуба 36.", iteration: 1 }),
			mkEvent(3, "tool_call", {
				callId: "c1",
				toolName: "update_tooth_status",
				narrationRu: "Отмечаю кариес на зубе 36",
				args: { toothNumber: 36, state: "caries" },
			}),
			mkEvent(4, "tool_result", {
				callId: "c1",
				toolName: "update_tooth_status",
				ok: true,
				summary: "Обновили формулу зуба 36",
				stepOutcome: sampleOutcome,
				untrusted: false,
				taintedLabels: [],
			}),
			mkEvent(5, "turn_summary", {
				results: ["Зуб 36: Интактный → Кариес"],
				sources: ["Медкарта приёма"],
				nextSteps: ["Создать план лечения"],
			}),
			mkEvent(6, "assistant_message", { content: "Отметил кариес на 36 зубе." }),
		];

		const projection = reduceCopilotEventLog(SESSION_ID, ORG_ID, syncEvents);
		const assistantMsg = projection.messages.find((m) => m.role === "assistant");
		const noteMsg = projection.messages.find((m) => m.stepNote);
		const toolCallMsg = projection.messages.find((m) => m.toolCallId === "c1" && m.narrationRu);
		const toolResMsg = projection.messages.find((m) => m.toolCallId === "c1" && m.stepOutcome);

		assert.equal(noteMsg?.stepNote, "Проверяю текущий статус зуба 36.");
		assert.equal(toolCallMsg?.narrationRu, "Отмечаю кариес на зубе 36");
		assert.deepEqual(toolResMsg?.stepOutcome, sampleOutcome);
		assert.deepEqual(assistantMsg?.turnSummary?.results, ["Зуб 36: Интактный → Кариес"]);

		// (d) Partial failure chain (3 done + 1 awaiting_confirm + 1 error) MUST strictly split results vs attention
		const partialOutcomes: readonly AgentStepOutcome[] = [
			{
				status: "done",
				whatDoneRu: "Обновили формулу зуба 36",
				chips: ["Зуб 36", "Кариес"],
				diff: { before: "Интактный", after: "Кариес" },
				sources: ["Медкарта приёма"],
			},
			{
				status: "done",
				whatDoneRu: "Подготовили дневник осмотра",
				chips: ["Зуб 36"],
				sources: ["Медкарта приёма"],
			},
			{
				status: "done",
				whatDoneRu: "Создали черновик счёта",
				chips: ["18 500 ₽"],
				sources: ["Прейскурант клиники"],
			},
			{
				status: "awaiting_confirm",
				whatDoneRu: "Возврат оплаты 4 500 ₽",
				chips: ["4 500 ₽"],
				sources: ["Касса и счета"],
			},
			{
				status: "error",
				whatDoneRu: "Недостаточно прав для просмотра отчёта",
				sources: ["Аналитика клиники"],
			},
		];
		const partialSummary = buildDeterministicTurnSummary(partialOutcomes);
		assert.ok(partialSummary);
		assert.equal(partialSummary.results?.length, 3);
		assert.equal(
			partialSummary.results?.some((line) => line.includes("Возврат") || line.includes("прав")),
			false,
		);
		assert.equal(
			partialSummary.attention?.some((line) => line.includes("Ожидает подтверждения:") && line.includes("4 500 ₽")),
			true,
		);
		assert.equal(
			partialSummary.attention?.some((line) => line.includes("Недостаточно прав")),
			true,
		);
		// Even if LLM returns overly cheery results without attention, mergeTurnSummaryWithOutcomes preserves deterministic attention
		const mergedPartial = mergeTurnSummaryWithOutcomes(
			{ results: ["Зуб 36 и смета готовы"] },
			partialOutcomes,
			partialOutcomes.length,
		);
		assert.ok(mergedPartial?.attention && mergedPartial.attention.length >= 2);
		assert.equal(
			mergedPartial.attention.some((line) => line.includes("Ожидает подтверждения:")),
			true,
		);

		// (e) Aborted stream reset: truncated `<<<TURN_SUMMARY:` must never bleed into next turn after reset()
		let postResetOut = "";
		const abortFilter = new StreamingTurnSummaryFilter({
			onCleanDelta: (delta) => {
				postResetOut += delta;
			},
		});
		abortFilter.feed('Ответ начат. <<<TURN_SUMMARY: {"results":["Оборвано"');
		abortFilter.reset();
		postResetOut = "";
		abortFilter.feed("Новый чистый ответ для другого пациента.");
		abortFilter.flush();
		assert.equal(postResetOut, "Новый чистый ответ для другого пациента.");
		assert.equal(abortFilter.getExtractedSummary(), null);
	});

	it("6. All 3 runtime modes stay within prefix budget window, include reason_ru, and keep zero forbidden strict schema keywords", () => {
		const modes: readonly AgentRuntimeMode[] = ["web_browser", "android_capacitor", "desktop_native"];
		for (const mode of modes) {
			const report = measurePrefixBudget(mode);
			assert.equal(
				report.withinTargetWindow,
				true,
				`Prefix budget out of window for ${mode}: ${JSON.stringify(report)}`,
			);
			const prefix = buildCompactStaticPrefix(mode);
			assert.equal(prefix.includes("reason_ru"), true);
			assert.equal(prefix.includes("<<<TURN_SUMMARY:"), true);

			const tools = getFrozenCoreTools(mode);
			for (const tool of tools) {
				const props = (tool.function.parameters as { properties?: Record<string, unknown> }).properties;
				assert.ok(props && "reason_ru" in props, `Missing reason_ru on ${tool.function.name}`);
				assert.deepEqual(
					findForbiddenStrictSchemaKeywords(tool),
					[],
					`Forbidden strict schema keyword on ${tool.function.name}`,
				);
			}
		}
	});
});
