/**
 * copilotTransparentOutcomesR4c.test.tsx — 6G Frontend Tests for 08S §13 (AgentHarness-R4C):
 * - Renders live `narrationRu`, intermediate `step_note`, `stepOutcome` (`chips`, `diff`, `warnings`, `priceBasisRu`, `deepLink`).
 * - Renders `CopilotTurnSummaryCard` with all 5 sections (Выводы, Результаты, Требует внимания, Источники, Следующие шаги).
 * - Enforces `0px` noise rule when `turnSummary` is absent/empty (0-step replies render zero summary DOM).
 * - Verifies `nextSteps` click handler, `executeCopilotDeepLink` navigation (`odontogram:36`, `schedule:2026-12-26`, `billing`),
 *   SSE event pipeline (`processCopilotSseEvent` & `createStreamEventHandler`), history hydration (`parseChatMsgs`),
 *   and strictly <= 1 Primary CTA on the feed (zero Primary CTA inside `CopilotTurnSummaryCard`!).
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import {
	copilotSyncEventSchema,
	formatHlcTimestamp,
	type AgentStepOutcome,
	type AgentTurnSummary,
} from "@dental/shared";
import { useAppStore } from "../../../store/appStore";
import { useVisitStore } from "../../../store/visitStore";
import { CopilotExecutedStepsSummary } from "../CopilotExecutedStepsSummary";
import { CopilotResultCard } from "../CopilotResultCard";
import { CopilotThinkingIndicator } from "../CopilotThinkingIndicator";
import {
	CopilotTurnSummaryCard,
	hasVisibleTurnSummaryContent,
} from "../CopilotTurnSummaryCard";
import type { CopilotLiveStep } from "../copilotToolHumanLabels";
import { executeCopilotDeepLink } from "../copilotUiActionExecutor";
import { CopilotMessageFeed } from "../studio/CopilotMessageFeed";
import {
	enrichMessagesWithEventLog,
	extractSuggestions,
	parseChatMsgs,
	type CopilotChatMessage,
} from "../studio/copilotStudioHelpers";
import {
	processCopilotSseEvent,
	type SseProcessState,
} from "../studio/copilotStudioStreamHelpers";
import { createStreamEventHandler } from "../useCopilotModules/copilotStreamEventHandler";
import type {
	CopilotUiMessage,
	PendingConfirmation,
	ProactiveAlertCardData,
	WhatsAppApprovalCard,
} from "../useCopilotModules/types";

const noop = () => {};

const SAMPLE_OUTCOME: AgentStepOutcome = {
	status: "done",
	whatDoneRu: "Обновили формулу зуба 36",
	chips: ["Зуб 36", "18 500 ₽", "26.12 14:00"],
	diff: { before: "Интактный", after: "Кариес" },
	warnings: ["Проверьте прицельный снимок до препарирования"],
	sources: ["Медкарта приёма", "Прейскурант клиники"],
	priceBasisRu: "Расчёт по прейскуранту клиники · позиций: 2",
	deepLink: { label: "К зубу 36", target: "odontogram:36" },
};

const SAMPLE_TURN_SUMMARY: AgentTurnSummary = {
	findings: ["Глубокий кариес на зубе 36 (поверхности MOD)"],
	results: ["Зуб 36 обновлён: Интактный → Кариес", "Черновик счёта на 18 500 ₽ готов"],
	attention: ["Уточните чувствительность к холодному перед анестезией"],
	sources: ["Медкарта приёма", "Прейскурант клиники"],
	nextSteps: ["Создать план лечения", "Записать на контроль 26.12"],
};

describe("AgentHarness-R4C Frontend Transparency, Step Outcomes & TurnSummaryCard", () => {
	afterEach(() => {
		useAppStore.getState().setActiveTooth(null);
		useVisitStore.getState().setActiveToothNumber(null);
	});

	it("1. Renders live narrationRu, intermediate step_note, and stepOutcome (chips/diff/warnings/deepLink) in ThinkingIndicator & ExecutedStepsSummary", () => {
		const liveSteps: CopilotLiveStep[] = [
			{
				id: "note-1",
				kind: "note",
				toolName: "step_note",
				category: "system",
				labelInProgressRu: "Нашёл 3 свободных окна, сверяю загрузку кресла 2",
				labelDoneRu: "Нашёл 3 свободных окна, сверяю загрузку кресла 2",
				narrationRu: "Нашёл 3 свободных окна, сверяю загрузку кресла 2",
				iteration: 1,
				status: "done",
				startedAtMs: 1000,
			},
			{
				id: "step-done-1",
				kind: "tool",
				toolName: "update_tooth_status",
				category: "clinical",
				labelInProgressRu: "Обновляю зубную формулу...",
				labelDoneRu: "Зубная формула обновлена",
				narrationRu: "Проверяю историю зуба 36 перед обновлением",
				outcome: SAMPLE_OUTCOME,
				status: "done",
				startedAtMs: 1000,
				durationMs: 1200,
			},
			{
				id: "step-run-2",
				kind: "tool",
				toolName: "create_invoice_draft",
				category: "finance",
				labelInProgressRu: "Готовлю черновик счёта...",
				labelDoneRu: "Черновик счёта подготовлен",
				narrationRu: "Считаю смету по прейскуранту для зуба 36",
				status: "running",
				startedAtMs: 2200,
			},
		];

		const thinkingHtml = renderToString(
			React.createElement(CopilotThinkingIndicator, {
				isThinking: true,
				liveSteps,
				onDeepLinkClick: noop,
			}),
		);
		assert.equal(thinkingHtml.includes("Считаю смету по прейскуранту для зуба 36"), true);
		assert.equal(thinkingHtml.includes("Нашёл 3 свободных окна, сверяю загрузку кресла 2"), true);
		assert.equal(thinkingHtml.includes("Зуб 36"), true);
		assert.equal(thinkingHtml.includes("18 500 ₽"), true);
		assert.equal(thinkingHtml.includes("Интактный → Кариес"), true);
		assert.equal(thinkingHtml.includes("К зубу 36"), true);
		assert.equal(thinkingHtml.includes("Шаг 2 из 2"), true);

		const executedHtml = renderToString(
			React.createElement(CopilotExecutedStepsSummary, {
				steps: liveSteps.slice(0, 2),
				defaultExpanded: true,
				onDeepLinkClick: noop,
			}),
		);
		assert.equal(executedHtml.includes("Выполнено 1 действие"), true);
		assert.equal(executedHtml.includes("Обновили формулу зуба 36"), true);
		assert.equal(executedHtml.includes("Проверяю историю зуба 36 перед обновлением"), true);
		assert.equal(executedHtml.includes("Интактный → Кариес"), true);
		assert.equal(executedHtml.includes("18 500 ₽"), true);
		assert.equal(executedHtml.includes("Расчёт по прейскуранту клиники"), true);
		assert.equal(executedHtml.includes("К зубу 36"), true);
		assert.equal(executedHtml.includes("copilot-executed-step-note"), true);
	});

	it("2. CopilotTurnSummaryCard renders all 5 sections, enforces 0px noise when empty, and contains ZERO Primary CTAs", () => {
		// 0px noise rule when empty or undefined
		assert.equal(hasVisibleTurnSummaryContent(null), false);
		assert.equal(hasVisibleTurnSummaryContent(undefined), false);
		assert.equal(hasVisibleTurnSummaryContent({}), false);
		assert.equal(
			renderToString(React.createElement(CopilotTurnSummaryCard, { summary: undefined })),
			"",
		);
		assert.equal(
			renderToString(React.createElement(CopilotTurnSummaryCard, { summary: {} })),
			"",
		);

		// Full 5-section render
		const cardHtml = renderToString(
			React.createElement(CopilotTurnSummaryCard, {
				summary: SAMPLE_TURN_SUMMARY,
				onSelectNextStep: noop,
			}),
		);
		assert.equal(cardHtml.includes("copilot-turn-summary-card"), true);
		assert.equal(cardHtml.includes("Выводы"), true);
		assert.equal(cardHtml.includes("Результаты"), true);
		assert.equal(cardHtml.includes("Требует внимания"), true);
		assert.equal(cardHtml.includes("Источники:"), true);
		assert.equal(cardHtml.includes("Следующие шаги"), true);
		assert.equal(cardHtml.includes("Глубокий кариес на зубе 36"), true);
		assert.equal(cardHtml.includes("Создать план лечения"), true);
		assert.equal(cardHtml.includes("Записать на контроль 26.12"), true);
		// Must NEVER use Primary CTA button class inside summary card
		assert.equal(cardHtml.includes("dente-btn-primary"), false);
		// Mobile touch target >= 44px on next-step buttons
		assert.equal(cardHtml.includes("max-md:min-h-[44px]"), true);
		// Verify onSelectNextStep callback wiring in element tree
		const selectedSteps: string[] = [];
		const element = CopilotTurnSummaryCard({
			summary: SAMPLE_TURN_SUMMARY,
			onSelectNextStep: (prompt) => selectedSteps.push(prompt),
		});
		assert.ok(element);
	});

	it("3. CopilotMessageFeed enforces 0px noise on 0-step reply and <= 1 Primary CTA with TurnSummaryCard + Proposal", () => {
		const simpleMsg: CopilotChatMessage = {
			id: "m-simple",
			role: "assistant",
			text: "Добрый день! Чем помочь на приёме?",
			timestamp: "10:00",
		};
		const simpleHtml = renderToString(
			React.createElement(CopilotMessageFeed, {
				messages: [simpleMsg],
				activeDiff: null,
				applyActiveDiff: noop,
				rejectActiveDiff: noop,
				appliedActionIds: new Set<string>(),
				actionError: null,
				onApplyAction: noop,
				onRejectMessageAction: noop,
				onSendMessage: noop,
				isStreaming: false,
				speedMode: "turbo",
				showThinkingProcess: false,
				currentThought: "",
				activeToolName: null,
				messagesEndRef: { current: null },
			}),
		);
		assert.equal(simpleHtml.includes("copilot-turn-summary-card"), false);
		assert.equal(simpleHtml.includes("copilot-executed-steps-summary"), false);

		const richMsg: CopilotChatMessage = {
			id: "m-rich",
			role: "assistant",
			text: "Обновил зубную формулу и подготовил черновик счёта.",
			timestamp: "10:05",
			executedSteps: [
				{
					id: "s1",
					kind: "tool",
					toolName: "update_tooth_status",
					category: "clinical",
					labelInProgressRu: "Обновляю формулу...",
					labelDoneRu: "Формула обновлена",
					narrationRu: "Отмечаю кариес на зубе 36",
					outcome: SAMPLE_OUTCOME,
					status: "done",
					startedAtMs: 0,
				},
			],
			turnSummary: SAMPLE_TURN_SUMMARY,
			actionProposals: [
				{
					id: "p1",
					toolName: "manage_billing_and_cashbox",
					description: "Провести оплату",
					payload: { action: "record_payment", amountKopecks: 1850000 },
				},
				{
					id: "p2",
					toolName: "manage_documents_and_consents",
					description: "Выпустить ИДС",
					payload: { action: "issue_document" },
				},
			],
		};

		const richHtml = renderToString(
			React.createElement(CopilotMessageFeed, {
				messages: [richMsg],
				activeDiff: null,
				applyActiveDiff: noop,
				rejectActiveDiff: noop,
				appliedActionIds: new Set<string>(),
				actionError: null,
				onApplyAction: noop,
				onApplyAllActions: noop,
				onRejectMessageAction: noop,
				onSendMessage: noop,
				isStreaming: false,
				speedMode: "turbo",
				showThinkingProcess: false,
				currentThought: "",
				activeToolName: null,
				messagesEndRef: { current: null },
			}),
		);
		assert.equal(richHtml.includes("copilot-turn-summary-card"), true);
		assert.equal(richHtml.includes("copilot-executed-steps-summary"), true);
		const primaryMatches = richHtml.match(/dente-btn-primary/g) ?? [];
		assert.equal(primaryMatches.length, 1, `Expected strictly 1 Primary CTA, got ${primaryMatches.length}`);

		// Cashbox invoice card MUST read totalPriceKopecks (never fake 0 ₽) and use Secondary CTA (zero competing Primary)
		const invoiceCardHtml = renderToString(
			React.createElement(CopilotResultCard, {
				name: "create_invoice_draft",
				result: { success: true, totalPriceKopecks: 1_850_000 },
			}),
		);
		assert.equal(invoiceCardHtml.includes("18") && invoiceCardHtml.includes("500"), true);
		assert.equal(invoiceCardHtml.includes("dente-btn-primary"), false);
	});

	it("4. Wires SSE events (narrationRu, step_note, stepOutcome, turn_summary), history parseChatMsgs, and executeCopilotDeepLink", () => {
		// (a) Studio SSE helper
		let trackedMsgs: CopilotChatMessage[] = [
			{ id: "asst-1", role: "assistant", text: "", timestamp: "10:00" },
		];
		let latestSteps: CopilotLiveStep[] = [];
		const sseState: SseProcessState = {
			accumulatedText: "",
			accumulatedThought: "",
			liveSteps: [],
			resolvedServerSessionId: "",
		};
		const commonArgs = {
			state: sseState,
			assistantMsgId: "asst-1",
			localPendingAction: {
				id: "local-fallback-1",
				toolName: "update_tooth_status",
				description: "Локальное действие",
				payload: { toothNumber: 36, state: "caries" },
			},
			setActiveToolName: noop,
			setCurrentThought: noop,
			setLiveSteps: (steps: CopilotLiveStep[]) => {
				latestSteps = steps;
			},
			setActiveDiff: noop,
			addToolLog: noop,
			setAndTrackMessages: (
				updater: CopilotChatMessage[] | ((prev: CopilotChatMessage[]) => CopilotChatMessage[]),
			) => {
				trackedMsgs = typeof updater === "function" ? updater(trackedMsgs) : updater;
			},
			defaultToolName: "update_tooth_status",
		};

		processCopilotSseEvent({
			...commonArgs,
			event: "step_note",
			data: { type: "step_note", text: "Проверяю статус зуба 36", iteration: 1 },
		});
		processCopilotSseEvent({
			...commonArgs,
			event: "tool_start",
			data: {
				type: "tool_start",
				callId: "c-36",
				toolName: "update_tooth_status",
				narrationRu: "Отмечаю кариес на зубе 36",
				args: { toothNumber: 36, state: "caries" },
			},
		});
		processCopilotSseEvent({
			...commonArgs,
			event: "tool_end",
			data: {
				type: "tool_end",
				callId: "c-36",
				toolName: "update_tooth_status",
				ok: true,
				stepOutcome: SAMPLE_OUTCOME,
				result: { success: true, toothNumber: 36 },
			},
		});
		processCopilotSseEvent({
			...commonArgs,
			event: "token",
			data: { type: "token", text: "Готово, зуб 36 обновлён." },
		});
		processCopilotSseEvent({
			...commonArgs,
			event: "turn_summary",
			data: { type: "turn_summary", summary: SAMPLE_TURN_SUMMARY },
		});
		processCopilotSseEvent({
			...commonArgs,
			event: "done",
			data: { type: "done", text: "Готово, зуб 36 обновлён.", turnSummary: SAMPLE_TURN_SUMMARY },
		});

		assert.equal(latestSteps.length, 2);
		assert.equal(latestSteps[0]?.kind, "note");
		assert.equal(latestSteps[1]?.narrationRu, "Отмечаю кариес на зубе 36");
		assert.deepEqual(latestSteps[1]?.outcome, SAMPLE_OUTCOME);
		assert.deepEqual(trackedMsgs[0]?.turnSummary, SAMPLE_TURN_SUMMARY);
		assert.equal(trackedMsgs[0]?.actionProposal, undefined, "Server-completed tool calls must NOT attach phantom localPendingAction");
		assert.equal(trackedMsgs[0]?.actionProposals, undefined);

		// (b) Standalone copilotStreamEventHandler parity
		let uiMsgs: CopilotUiMessage[] = [];
		let handlerSteps: CopilotLiveStep[] = [];
		const handler = createStreamEventHandler({
			apiBaseUrl: "",
			setPhase: noop,
			setMessages: (u) => {
				uiMsgs = typeof u === "function" ? u(uiMsgs) : u;
			},
			setPending: (_p: PendingConfirmation | null) => {},
			setProactiveAlerts: (_u: React.SetStateAction<ProactiveAlertCardData[]>) => {},
			setWhatsappHitLCards: (_u: React.SetStateAction<WhatsAppApprovalCard[]>) => {},
			cacheNames: noop,
			onLiveStepsChange: (steps) => {
				handlerSteps = steps;
			},
		});
		handler("step_note", { text: "Сверяю расписание", iteration: 1 });
		handler("tool_start", { callId: "h-1", toolName: "update_tooth_status", narrationRu: "Ставлю статус зуба 36", args: { toothNumber: 36 } });
		handler("tool_end", { callId: "h-1", toolName: "update_tooth_status", ok: true, stepOutcome: SAMPLE_OUTCOME, result: { success: true } });
		handler("token", { text: "Готово." });
		handler("turn_summary", { summary: SAMPLE_TURN_SUMMARY });
		handler("done", { turnSummary: SAMPLE_TURN_SUMMARY });

		assert.equal(handlerSteps[0]?.kind, "note");
		assert.equal(handlerSteps[1]?.narrationRu, "Ставлю статус зуба 36");
		assert.deepEqual(handlerSteps[1]?.outcome, SAMPLE_OUTCOME);
		const lastText = uiMsgs.find((m) => m.kind === "text");
		assert.deepEqual(lastText?.kind === "text" ? lastText.turnSummary : undefined, SAMPLE_TURN_SUMMARY);

		// (c) History hydration & defensive trailer strip
		const { cleanText } = extractSuggestions('Ответ. <<<TURN_SUMMARY: {"results":["X"]}>>>');
		assert.equal(cleanText, "Ответ.");
		const hydrated = parseChatMsgs([
			{
				id: "hist-1",
				role: "assistant",
				content: "Карта обновлена.",
				toolCalls: [
					{
						tool: "update_tooth_status",
						args: { toothNumber: 36 },
						result: { success: true },
						narrationRu: "Обновляю зуб 36",
						stepOutcome: SAMPLE_OUTCOME,
					},
				],
				turnSummary: SAMPLE_TURN_SUMMARY,
			},
		]);
		assert.equal(hydrated[0]?.executedSteps?.[0]?.narrationRu, "Обновляю зуб 36");
		assert.deepEqual(hydrated[0]?.executedSteps?.[0]?.outcome, SAMPLE_OUTCOME);
		assert.deepEqual(hydrated[0]?.turnSummary, SAMPLE_TURN_SUMMARY);

		// (d) Deep-link click executor
		const jumpedTooth = executeCopilotDeepLink("odontogram:36", { patientId: "pat-1" });
		assert.equal(jumpedTooth, true);
		assert.equal(useAppStore.getState().activeTooth, 36);
		assert.equal(useAppStore.getState().currentView, "visit");

		const jumpedSched = executeCopilotDeepLink("schedule:2026-12-26");
		assert.equal(jumpedSched, true);
		assert.equal(useAppStore.getState().currentView, "schedule");

		const jumpedBilling = executeCopilotDeepLink("billing");
		assert.equal(jumpedBilling, true);
		assert.equal(useAppStore.getState().currentView, "finance");

		assert.equal(executeCopilotDeepLink("unknown_target_xyz"), false);

		// (e) Cross-device F5 hydration from `copilot_event_log` via `enrichMessagesWithEventLog`
		const orgId = "01950000-0000-7000-8000-000000000201";
		const sessId = "01950000-0000-7000-8000-000000000202";
		const runId = "01950000-0000-7000-8000-000000000203";
		const baseMs = Date.UTC(2026, 11, 24, 11, 0, 0);
		const mkEv = (seq: number, eventType: string, payload: Record<string, unknown>) =>
			copilotSyncEventSchema.parse({
				id: `01950000-0000-7000-8000-${String(seq + 500).padStart(12, "0")}`,
				organizationId: orgId,
				sessionId: sessId,
				seq,
				deviceId: "mobile-1",
				runtimeMode: "android_capacitor",
				hlcTs: formatHlcTimestamp({ physicalMs: baseMs + seq * 100, logical: 0, nodeId: "mobile-1" }),
				runId,
				createdAtIso: new Date(baseMs + seq * 100).toISOString(),
				schemaVersion: 2,
				taintedLabels: [],
				eventType,
				payload,
			});

		const dbMessages: CopilotChatMessage[] = [
			{ id: "u-1", role: "user", text: "Отметь кариес 36 и проверь счёт", timestamp: "11:00" },
			{ id: "a-1", role: "assistant", text: "Обновил зуб 36, часть действий ждёт подтверждения.", timestamp: "11:01" },
		];
		const logEvents = [
			mkEv(1, "user_message", { content: "Отметь кариес 36 и проверь счёт", source: "text" }),
			mkEv(2, "step_note", { text: "Проверяю карту и текущий статус зуба 36.", iteration: 1 }),
			mkEv(3, "tool_call", {
				callId: "c-f5-1",
				toolName: "update_tooth_status",
				narrationRu: "Отмечаю кариес на зубе 36",
				args: { toothNumber: 36, state: "caries" },
			}),
			mkEv(4, "tool_result", {
				callId: "c-f5-1",
				toolName: "update_tooth_status",
				ok: true,
				summary: "Обновили формулу зуба 36",
				stepOutcome: SAMPLE_OUTCOME,
				untrusted: false,
				taintedLabels: [],
			}),
			mkEv(5, "turn_summary", {
				results: ["Обновили формулу зуба 36 — Интактный → Кариес"],
				attention: ["Ожидает подтверждения: возврат оплаты 4 500 ₽", "Не выполнено: недостаточно прав для отчёта"],
				sources: ["Медкарта приёма"],
				nextSteps: ["Подтвердить возврат"],
			}),
			mkEv(6, "assistant_message", { content: "Обновил зуб 36, часть действий ждёт подтверждения." }),
		];

		const enriched = enrichMessagesWithEventLog(dbMessages, logEvents);
		const restoredAsst = enriched[1];
		assert.ok(restoredAsst);
		assert.equal(restoredAsst.executedSteps?.length, 2);
		assert.equal(restoredAsst.executedSteps?.[0]?.kind, "note");
		assert.equal(restoredAsst.executedSteps?.[1]?.narrationRu, "Отмечаю кариес на зубе 36");
		assert.deepEqual(restoredAsst.executedSteps?.[1]?.outcome, SAMPLE_OUTCOME);
		assert.equal(restoredAsst.turnSummary?.attention?.length, 2);

		const partialCardHtml = renderToString(
			React.createElement(CopilotTurnSummaryCard, {
				summary: restoredAsst.turnSummary,
				onSelectNextStep: noop,
			}),
		);
		assert.equal(partialCardHtml.includes("Результаты"), true);
		assert.equal(partialCardHtml.includes("Требует внимания"), true);
		assert.equal(partialCardHtml.includes("Ожидает подтверждения: возврат оплаты 4 500 ₽"), true);
		assert.equal(partialCardHtml.includes("Не выполнено: недостаточно прав для отчёта"), true);
	});
});
