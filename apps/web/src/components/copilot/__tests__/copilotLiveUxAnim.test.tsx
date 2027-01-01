/**
 * copilotLiveUxAnim.test.tsx — Поведенческий набор тестов живого UX ассистента:
 * 1. Словарь copilotToolHumanLabels: все 38 базовых инструментов, 18 доменов crm_call, mobile_ops, desktop_* и fallback (0 сырых кодов).
 * 2. CopilotThinkingIndicator: 0 Brain animate-spin, 0 фейковых таймерных фаз, живые шаги, таймер, кнопка «Остановить», shimmer + pulse-ring.
 * 3. CopilotExecutedStepsSummary + CopilotMessageFeed: сворачиваемая плашка над готовым ответом, сохранение executedSteps через SSE.
 * 4. SSE-пайплайн (copilotStudioStreamHelpers + copilotStreamEventHandler): domain/action/summaryRu/durationMs/ok, кэш-телеметрия.
 * 5. CSS @layer components: .low-spec-mode и prefers-reduced-motion отключают бесконечные анимации.
 * 6. reactTrackerPresets: без 8y-хвоста лекарственной безопасности и без устаревшего var(--teal).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { CopilotExecutedStepsSummary } from "../CopilotExecutedStepsSummary";
import { CopilotThinkingIndicator, getClinicalThinkingPhase } from "../CopilotThinkingIndicator";
import { DEFAULT_DENTE_REACT_STEPS, getReactStepIcon } from "../cards/reactTrackerPresets";
import {
	type CopilotLiveStep,
	extractStepResultSummaryRu,
	formatStepDurationRu,
	formatStepsCountRu,
	resolveToolHumanLabel,
	sanitizeHumanStepText,
} from "../copilotToolHumanLabels";
import { CopilotMessageFeed } from "../studio/CopilotMessageFeed";
import { parseChatMsgs } from "../studio/copilotStudioHelpers";
import {
	type SseProcessState,
	finalizeLiveSteps,
	formatToolCallsBriefSummary,
	processCopilotSseEvent,
} from "../studio/copilotStudioStreamHelpers";
import { CopilotContextTelemetryBar } from "../telemetry/CopilotContextTelemetryBar";
import { createStreamEventHandler } from "../useCopilotModules/copilotStreamEventHandler";
import type { CopilotUiMessage } from "../useCopilotModules/types";
import { useCopilotStore } from "../../../store/copilotStore";

const NOOP = () => undefined;

const ALL_39_CORE_TOOL_NAMES = [
	"patient_search",
	"get_patient_emr_and_odontogram",
	"update_tooth_status",
	"record_treatment",
	"generate_clinical_protocol_entry",
	"get_schedule_overview",
	"get_available_slots",
	"create_appointment",
	"update_appointment_status_or_reschedule",
	"search_clinic_services_and_prices",
	"get_patient_billing_and_debts",
	"create_invoice_draft",
	"manage_treatment_plans",
	"manage_billing_and_cashbox",
	"manage_communications",
	"get_clinic_operations_snapshot",
	"create_clinic_follow_up_task",
	"print_document",
	"navigate_crm_ui",
	"manage_task_plan",
	"read_skill",
	"crm_discover",
	"crm_call",
	"mcp_gateway",
	"mobile_ops",
	"search_workstation_files",
	"read_clinical_file",
	"write_clinical_file",
	"replace_file_content",
	"run_workstation_command",
	"launch_workstation_app",
	"capture_workstation_screen",
	"call_local_mcp_tool",
	"desktop_windows",
	"desktop_clipboard",
	"desktop_input",
	"desktop_ui_tree",
	"desktop_processes",
	"desktop_system_status",
] as const;

const ALL_18_CRM_DOMAINS = [
	"patients",
	"emk",
	"odontogram",
	"schedule",
	"plans",
	"billing",
	"cashbox",
	"documents",
	"inventory",
	"lab",
	"sanpin",
	"comms",
	"leads",
	"imaging",
	"specialties",
	"staff_payroll",
	"analytics",
	"settings_ops",
] as const;

const RAW_LEAK_RE = /\b(crm_call|crm_discover|desktop_[a-z_]+|mobile_ops|[a-z]+_[a-z0-9_]+|UUID|API)\b/;

describe("Copilot Live Agent UX, Human Labels & Layered Animations", () => {
	it("1. copilotToolHumanLabels покрывает все базовые инструменты и все 18 доменов crm_call без утечки snake_case", () => {
		for (const toolName of ALL_39_CORE_TOOL_NAMES) {
			const label = resolveToolHumanLabel(toolName);
			assert.ok(label.inProgressRu.length > 5, `Пустой inProgressRu для ${toolName}`);
			assert.ok(label.doneRu.length > 5, `Пустой doneRu для ${toolName}`);
			assert.equal(RAW_LEAK_RE.test(label.inProgressRu), false, `Утечка тех-кода в inProgressRu для ${toolName}: ${label.inProgressRu}`);
			assert.equal(RAW_LEAK_RE.test(label.doneRu), false, `Утечка тех-кода в doneRu для ${toolName}: ${label.doneRu}`);
		}

		for (const domain of ALL_18_CRM_DOMAINS) {
			const label = resolveToolHumanLabel("crm_call", { domain, action: "custom_unlisted_action" });
			assert.notEqual(label.inProgressRu, "Выполняю действие в системе...", `Домен ${domain} обязан иметь собственный перевод`);
			assert.equal(RAW_LEAK_RE.test(label.inProgressRu), false, `Утечка тех-кода в домене ${domain}: ${label.inProgressRu}`);
			assert.equal(RAW_LEAK_RE.test(label.doneRu), false, `Утечка тех-кода в домене ${domain}: ${label.doneRu}`);
		}

		const unknown = resolveToolHumanLabel("totally_unknown_custom_tool");
		assert.equal(unknown.inProgressRu, "Выполняю действие в системе...");
		assert.equal(unknown.doneRu, "Действие в системе выполнено");
		assert.equal(unknown.technicalCode, "totally_unknown_custom_tool");

		const toothEnriched = resolveToolHumanLabel("update_tooth_status", { args: { toothNumber: 36 } });
		assert.ok(toothEnriched.inProgressRu.includes("зуб 36"));
		assert.ok(toothEnriched.doneRu.includes("зуб 36"));

		assert.equal(formatStepsCountRu(1), "1 действие");
		assert.equal(formatStepsCountRu(3), "3 действия");
		assert.equal(formatStepsCountRu(5), "5 действий");
		assert.equal(formatStepsCountRu(12), "12 действий");
		assert.equal(formatStepDurationRu(420), "420 мс");
		assert.equal(formatStepDurationRu(1850), "1.9 с");
	});

	it("2. CopilotThinkingIndicator без Brain animate-spin и без фейковых таймерных фаз рендерит живые шаги и кнопку «Остановить»", () => {
		assert.equal(getClinicalThinkingPhase(0.1), "Анализирую запрос и контекст экрана...");
		assert.equal(getClinicalThinkingPhase(2.5), "Анализирую запрос и контекст экрана...");
		assert.equal(getClinicalThinkingPhase(5.0), "Анализирую запрос и контекст экрана...");
		assert.equal(getClinicalThinkingPhase(2.5).includes("СтАР"), false);
		assert.equal(getClinicalThinkingPhase(3.5).includes("сметы"), false);

		const liveSteps: CopilotLiveStep[] = [
			{
				id: "st-1",
				toolName: "patient_search",
				category: "clinical",
				labelInProgressRu: "Ищу карту пациента...",
				labelDoneRu: "Карта пациента найдена",
				status: "done",
				startedAtMs: 1000,
				durationMs: 320,
				resultSummaryRu: "Найден пациент Кузнецов М.П.",
				technicalCode: "patient_search",
			},
			{
				id: "st-2",
				toolName: "crm_call",
				domain: "schedule",
				action: "get_available_slots",
				category: "schedule",
				labelInProgressRu: "Ищу свободные окна в расписании...",
				labelDoneRu: "Свободные окна найдены",
				status: "running",
				startedAtMs: 1320,
				technicalCode: "crm_call · schedule.get_available_slots",
			},
		];

		const html = renderToString(
			<CopilotThinkingIndicator
				isThinking={true}
				liveSteps={liveSteps}
				onStop={NOOP}
				activeTooth={36}
				showThinkingProcess={true}
			/>,
		);

		assert.ok(html.includes('data-testid="copilot-thinking-indicator"'));
		assert.ok(html.includes('data-testid="copilot-thought-log"'));
		assert.ok(html.includes('data-testid="copilot-thinking-cursor"'));
		assert.ok(html.includes("copilot-agent-shimmer-bar"));
		assert.ok(html.includes("copilot-agent-pulse-ring"));
		assert.ok(html.includes("Карта пациента найдена"));
		assert.ok(html.includes("Найден пациент Кузнецов М.П."));
		assert.ok(html.includes("Ищу свободные окна в расписании..."));
		assert.ok(html.includes("320 мс"));
		assert.ok(html.includes('data-testid="copilot-stop-stream-btn"'));
		assert.ok(html.includes("Остановить"));
		assert.equal(html.includes("animate-spin"), false, "Запрещён Tailwind animate-spin в индикаторе");
		assert.equal(html.includes("crm_call"), false, "Сырое crm_call не должно утекать в основной UI");
		assert.equal(html.includes("get_available_slots"), false, "Сырое snake_case не должно утекать при showTechnicalKeys=false");

		const techHtml = renderToString(
			<CopilotThinkingIndicator
				isThinking={true}
				liveSteps={liveSteps}
				showTechnicalKeys={true}
			/>,
		);
		assert.ok(techHtml.includes("Технический код"));
		assert.ok(techHtml.includes("crm_call · schedule.get_available_slots"));
	});

	it("3. SSE-поток (processCopilotSseEvent + createStreamEventHandler) собирает шаги с domain/action/summaryRu/durationMs/ok и сохраняет executedSteps", () => {
		const sseState: SseProcessState = {
			accumulatedText: "",
			accumulatedThought: "",
			toolCalls: [],
			liveSteps: [],
			resolvedServerSessionId: "",
		};
		let latestLive: CopilotLiveStep[] = [];
		let messages = [
			{ id: "a-1", role: "assistant" as const, text: "", timestamp: "12:00" },
		];

		processCopilotSseEvent({
			event: "tool_call",
			data: {
				callId: "c-1",
				name: "crm_call",
				domain: "schedule",
				action: "get_available_slots",
				args: { domain: "schedule", action: "get_available_slots", date: "2026-12-25" },
			},
			state: sseState,
			assistantMsgId: "a-1",
			setActiveToolName: NOOP,
			setCurrentThought: NOOP,
			setLiveSteps: (steps) => { latestLive = steps; },
			setActiveDiff: NOOP,
			addToolLog: NOOP,
			setAndTrackMessages: (updater) => {
				messages = typeof updater === "function" ? updater(messages) : updater;
			},
			defaultToolName: "update_tooth_status",
		});

		assert.equal(latestLive.length, 1);
		assert.equal(latestLive[0]?.status, "running");
		assert.equal(latestLive[0]?.labelInProgressRu, "Ищу свободные окна в расписании...");

		processCopilotSseEvent({
			event: "tool_result",
			data: {
				callId: "c-1",
				name: "crm_call",
				domain: "schedule",
				action: "get_available_slots",
				durationMs: 410,
				ok: true,
				summaryRu: "Найдено 3 окна на завтра",
				result: { slots: ["10:00", "12:00", "15:00"] },
			},
			state: sseState,
			assistantMsgId: "a-1",
			setActiveToolName: NOOP,
			setCurrentThought: NOOP,
			setLiveSteps: (steps) => { latestLive = steps; },
			setActiveDiff: NOOP,
			addToolLog: NOOP,
			setAndTrackMessages: (updater) => {
				messages = typeof updater === "function" ? updater(messages) : updater;
			},
			defaultToolName: "update_tooth_status",
		});

		assert.equal(latestLive[0]?.status, "done");
		assert.equal(latestLive[0]?.durationMs, 410);
		assert.equal(latestLive[0]?.resultSummaryRu, "Найдено 3 окна на завтра");

		processCopilotSseEvent({
			event: "tool_call",
			data: { callId: "c-2", name: "desktop_windows", args: { action: "list" } },
			state: sseState,
			assistantMsgId: "a-1",
			setActiveToolName: NOOP,
			setCurrentThought: NOOP,
			setLiveSteps: (steps) => { latestLive = steps; },
			setActiveDiff: NOOP,
			addToolLog: NOOP,
			setAndTrackMessages: (updater) => {
				messages = typeof updater === "function" ? updater(messages) : updater;
			},
			defaultToolName: "update_tooth_status",
		});

		processCopilotSseEvent({
			event: "tool_result",
			data: {
				callId: "c-2",
				name: "desktop_windows",
				ok: false,
				durationMs: 120,
				result: { ok: false },
			},
			state: sseState,
			assistantMsgId: "a-1",
			setActiveToolName: NOOP,
			setCurrentThought: NOOP,
			setLiveSteps: (steps) => { latestLive = steps; },
			setActiveDiff: NOOP,
			addToolLog: NOOP,
			setAndTrackMessages: (updater) => {
				messages = typeof updater === "function" ? updater(messages) : updater;
			},
			defaultToolName: "update_tooth_status",
		});

		assert.equal(latestLive[1]?.status, "error");
		assert.equal(latestLive[1]?.resultSummaryRu, "Повторяю с уточнёнными параметрами");

		processCopilotSseEvent({
			event: "done",
			data: { text: "Свободные окна на завтра: 10:00, 12:00 и 15:00." },
			state: sseState,
			assistantMsgId: "a-1",
			setActiveToolName: NOOP,
			setCurrentThought: NOOP,
			setLiveSteps: (steps) => { latestLive = steps; },
			setActiveDiff: NOOP,
			addToolLog: NOOP,
			setAndTrackMessages: (updater) => {
				messages = typeof updater === "function" ? updater(messages) : updater;
			},
			defaultToolName: "update_tooth_status",
		});

		const finalMsg = messages[0];
		assert.equal(finalMsg?.executedSteps?.length, 2);

		// Verify brief summary never leaks raw tool names
		const brief = formatToolCallsBriefSummary([
			{ toolName: "crm_call", args: { domain: "schedule", action: "get_available_slots" }, result: { slots: ["10:00"] } },
		]);
		assert.ok(brief.includes("Свободные окна найдены"));
		assert.equal(brief.includes("crm_call"), false);

		// Verify createStreamEventHandler attaches executedSteps on done
		let uiMessages: CopilotUiMessage[] = [];
		let hookSteps: CopilotLiveStep[] = [];
		const handler = createStreamEventHandler({
			apiBaseUrl: "",
			setPhase: NOOP,
			setMessages: (updater) => {
				uiMessages = typeof updater === "function" ? updater(uiMessages) : updater;
			},
			setPending: NOOP,
			setProactiveAlerts: NOOP,
			setWhatsappHitLCards: NOOP,
			cacheNames: NOOP,
			onLiveStepsChange: (steps) => { hookSteps = steps; },
		});
		handler("tool_call", { callId: "u-1", name: "patient_search", args: { query: "Иванов" } });
		handler("tool_result", { callId: "u-1", name: "patient_search", durationMs: 250, ok: true, summaryRu: "Найден 1 пациент", result: { patients: [{ id: "1" }] } });
		handler("token", { text: "Карта открыта." });
		handler("done", {});
		assert.equal(hookSteps.length, 1);
		assert.equal(hookSteps[0]?.status, "done");
		const lastText = uiMessages.find((m) => m.kind === "text");
		assert.equal(lastText?.kind === "text" ? lastText.executedSteps?.length : 0, 1);
	});

	it("4. CopilotMessageFeed и CopilotExecutedStepsSummary рендерят сворачиваемую плашку над готовым ответом", () => {
		const executedSteps: CopilotLiveStep[] = [
			{
				id: "e-1",
				toolName: "patient_search",
				category: "clinical",
				labelInProgressRu: "Ищу карту пациента...",
				labelDoneRu: "Карта пациента найдена",
				status: "done",
				startedAtMs: 0,
				durationMs: 600,
				resultSummaryRu: "Пациент Смирнов А.П.",
			},
			{
				id: "e-2",
				toolName: "get_available_slots",
				category: "schedule",
				labelInProgressRu: "Ищу свободные окна в расписании...",
				labelDoneRu: "Свободные окна найдены",
				status: "done",
				startedAtMs: 0,
				durationMs: 1200,
				resultSummaryRu: "Найдено 3 окна на завтра",
			},
		];

		const feedHtml = renderToString(
			<CopilotMessageFeed
				messages={[
					{
						id: "m-done",
						role: "assistant",
						text: "Подобрал 3 окна на завтра: 10:00, 12:00 и 15:00.",
						timestamp: "12:05",
						executedSteps,
					},
				]}
				activeDiff={null}
				applyActiveDiff={NOOP}
				rejectActiveDiff={NOOP}
				appliedActionIds={new Set()}
				actionError={null}
				onApplyAction={NOOP}
				onRejectMessageAction={NOOP}
				onSendMessage={NOOP}
				isStreaming={false}
				speedMode="turbo"
				showThinkingProcess={true}
				currentThought=""
				activeToolName={null}
				messagesEndRef={{ current: null }}
			/>,
		);

		assert.ok(feedHtml.includes('data-testid="copilot-executed-steps-summary"'));
		assert.ok(feedHtml.includes("Выполнено 2 действия"));
		assert.equal(feedHtml.includes("· 1.8 с"), false, "Длительность скрывается от врача при showTechnicalKeys=false");
		const techFeedHtml = renderToString(
			<CopilotMessageFeed
				messages={[
					{
						id: "m-done-tech",
						role: "assistant",
						text: "Подобрал 3 окна на завтра: 10:00, 12:00 и 15:00.",
						timestamp: "12:05",
						executedSteps,
					},
				]}
				activeDiff={null}
				applyActiveDiff={NOOP}
				rejectActiveDiff={NOOP}
				appliedActionIds={new Set()}
				actionError={null}
				onApplyAction={NOOP}
				onRejectMessageAction={NOOP}
				onSendMessage={NOOP}
				isStreaming={false}
				speedMode="turbo"
				showThinkingProcess={true}
				showTechnicalKeys={true}
				currentThought=""
				activeToolName={null}
				messagesEndRef={{ current: null }}
			/>,
		);
		assert.ok(techFeedHtml.includes("Выполнено 2 действия · 1.8 с"));
		assert.equal(feedHtml.includes('data-testid="copilot-executed-steps-list"'), false, "По умолчанию список шагов свёрнут");
		assert.ok(
			feedHtml.indexOf("copilot-executed-steps-summary") < feedHtml.indexOf("Подобрал 3 окна"),
			"Сворачиваемая плашка обязана находиться НАД текстом ответа",
		);

		const expandedHtml = renderToString(
			<CopilotExecutedStepsSummary steps={executedSteps} defaultExpanded={true} />,
		);
		assert.ok(expandedHtml.includes('data-testid="copilot-executed-steps-list"'));
		assert.ok(expandedHtml.includes("Карта пациента найдена"));
		assert.ok(expandedHtml.includes("Найдено 3 окна на завтра"));

		// parseChatMsgs derives executedSteps from hydrated toolCalls
		const hydrated = parseChatMsgs([
			{
				id: "hyd-1",
				role: "assistant",
				content: "Готово.",
				toolCalls: [{ toolName: "crm_call", args: { domain: "analytics", action: "get_executive_kpi_pnl" }, result: { ok: true } }],
			},
		]);
		assert.equal(hydrated[0]?.executedSteps?.length, 1);
		assert.equal(hydrated[0]?.executedSteps?.[0]?.labelDoneRu, "Финансовая сводка готова");
	});

	it("5. reactTrackerPresets очищен от 8y-хвоста и var(--teal), а CopilotContextTelemetryBar показывает кэш-эффективность при cachedTokens > 0", () => {
		const joinedTitles = DEFAULT_DENTE_REACT_STEPS.map((s) => `${s.title} ${s.detail ?? ""}`).join(" ");
		assert.equal(joinedTitles.includes("лекарственной безопасности"), false);
		assert.ok(joinedTitles.includes("Проверка контекста и ограничений клиники"));

		const doneIconHtml = renderToString(
			<>{getReactStepIcon({ id: "1", stepNumber: 1, title: "Шаг", status: "done" })}</>,
		);
		assert.equal(doneIconHtml.includes("var(--teal)"), false);
		assert.ok(doneIconHtml.includes("var(--success)"));

		useCopilotStore.getState().updateTelemetry({
			activeTokens: 20000,
			maxTokens: 128000,
			promptTokens: 10000,
			cachedTokens: 6500,
		});
		const barWithCache = renderToString(<CopilotContextTelemetryBar />);
		assert.ok(barWithCache.includes('data-testid="copilot-cache-efficiency-badge"'));
		assert.ok(barWithCache.includes("Кэш 65%"));
		assert.equal(/токенов/i.test(barWithCache), false);

		useCopilotStore.getState().updateTelemetry({
			activeTokens: 0,
			maxTokens: 128000,
			promptTokens: 0,
			cachedTokens: 0,
		});
		const barWithoutCache = renderToString(<CopilotContextTelemetryBar />);
		assert.equal(barWithoutCache.includes("copilot-cache-efficiency-badge"), false);
	});

	it("6. Граничные состояния: isThinking=false, awaiting_confirm/error, finalizeLiveSteps и санитайзер текста", () => {
		assert.equal(renderToString(<CopilotThinkingIndicator isThinking={false} />), "");

		const withoutStopHtml = renderToString(<CopilotThinkingIndicator isThinking={true} />);
		assert.equal(withoutStopHtml.includes("copilot-stop-stream-btn"), false);
		assert.ok(withoutStopHtml.includes("copilot-agent-shimmer-bar"));
		assert.ok(withoutStopHtml.includes("copilot-agent-pulse-ring"));

		const edgeSteps: CopilotLiveStep[] = [
			{
				id: "edge-1",
				toolName: "cashbox",
				category: "finance",
				labelInProgressRu: "Оформляю возврат оплаты...",
				labelDoneRu: "Возврат оформлен",
				status: "awaiting_confirm",
				startedAtMs: 1000,
			},
			{
				id: "edge-2",
				toolName: "desktop_windows",
				category: "desktop",
				labelInProgressRu: "Читаю окно на компьютере...",
				labelDoneRu: "Окно на компьютере обработано",
				status: "error",
				startedAtMs: 1100,
				durationMs: 90,
				resultSummaryRu: "Повторяю с уточнёнными параметрами",
			},
			{
				id: "edge-3",
				toolName: "patient_search",
				category: "clinical",
				labelInProgressRu: "Ищу карту пациента...",
				labelDoneRu: "Карта пациента найдена",
				status: "running",
				startedAtMs: Date.now() - 50,
			},
		];

		const edgeHtml = renderToString(
			<CopilotThinkingIndicator isThinking={true} liveSteps={edgeSteps} />,
		);
		assert.ok(edgeHtml.includes('data-step-status="awaiting_confirm"'));
		assert.ok(edgeHtml.includes('data-step-status="error"'));
		assert.ok(edgeHtml.includes("Ожидает подтверждения: возврат оформлен"));
		assert.ok(edgeHtml.includes("copilot-agent-step-spinner"));

		const finalized = finalizeLiveSteps(edgeSteps);
		assert.equal(finalized[0]?.status, "awaiting_confirm");
		assert.equal(finalized[1]?.status, "error");
		assert.equal(finalized[2]?.status, "done");
		assert.ok((finalized[2]?.durationMs ?? 0) >= 1);

		assert.equal(
			extractStepResultSummaryRu({}, { slots: [] }, true),
			"Свободных окон на эту дату нет",
		);
		assert.equal(
			sanitizeHumanStepText("Запрос crm_call для 01945000-0000-7000-8000-000000000101 через API 043/у выполнен"),
			"Запрос для через выполнен",
		);

		// Verify CopilotMessageFeed wires onStopStreaming -> CopilotThinkingIndicator only while streaming
		let stopTriggered = false;
		const streamingFeedHtml = renderToString(
			<CopilotMessageFeed
				messages={[]}
				activeDiff={null}
				applyActiveDiff={NOOP}
				rejectActiveDiff={NOOP}
				appliedActionIds={new Set()}
				actionError={null}
				onApplyAction={NOOP}
				onRejectMessageAction={NOOP}
				onSendMessage={NOOP}
				isStreaming={true}
				speedMode="turbo"
				showThinkingProcess={true}
				currentThought=""
				activeToolName={null}
				liveSteps={edgeSteps}
				onStopStreaming={() => { stopTriggered = true; }}
				messagesEndRef={{ current: null }}
			/>,
		);
		assert.equal(stopTriggered, false);
		assert.ok(streamingFeedHtml.includes('data-testid="copilot-stop-stream-btn"'));
		assert.ok(streamingFeedHtml.includes("max-md:min-h-[44px]"));
		assert.ok(streamingFeedHtml.includes("line-clamp-2"));
	});
});
