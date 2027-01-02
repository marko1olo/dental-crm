import { describe, it, afterEach, after } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import { formatInClinicTz, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { useScheduleStore } from "../../../store/scheduleStore";
import { parseStrictScheduleDateKey } from "../../../ScheduleView";
import { useCopilotContextBuilder } from "../useCopilotModules/useCopilotContextBuilder";
import { useCopilotActions, executeCopilotConfirmationWithResult } from "../useCopilotModules/useCopilotActions";
import { usePatientStore } from "../../../store/patientStore";

import {
	extractTelemetryPatchFromSseEvent,
	PRODUCTION_TELEMETRY,
} from "../telemetry/telemetryTypes";
import { CopilotContextTelemetryBar } from "../telemetry/CopilotContextTelemetryBar";
import { streamCopilotChat } from "../client/copilotStreamClient";
import {
	executeBatchProposalActions,
	finalizeLiveSteps,
	processCopilotSseEvent,
	type SseProcessState,
} from "../studio/copilotStudioStreamHelpers";
import { parseChatMsgs, type CopilotActionProposalItem, type CopilotChatMessage } from "../studio/copilotStudioHelpers";
import { CopilotMessageFeed } from "../studio/CopilotMessageFeed";
import { CopilotVoiceDock } from "../studio/CopilotVoiceDock";
import { CopilotExecutedStepsSummary } from "../CopilotExecutedStepsSummary";
import { createStreamEventHandler } from "../useCopilotModules/copilotStreamEventHandler";
import type { CopilotUiMessage, PendingConfirmation, ProactiveAlertCardData, WhatsAppApprovalCard } from "../useCopilotModules/types";
import type { CopilotLiveStep } from "../copilotToolHumanLabels";
import { renderWorkstationSection } from "../resultCards/ResultWorkstationSection";
import { executeCopilotToolSideEffects } from "../copilotUiActionExecutor";
import { getCurrentCopilotUiContext } from "../contextSync/contextStoreReader";
import { invalidateClinicDomainQueries } from "../../../lib/query/clinicQueryKeys";
import { denteQueryClient } from "../../../lib/queryClient";
import { useAppStore } from "../../../store/appStore";
import { useVisitStore } from "../../../store/visitStore";
import { useCopilotStore } from "../../../store/copilotStore";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import {
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage";
import { setRuntimeDemoMode } from "../../../lib/demoMode";

const noop = () => {};

describe("AgentHarness R4B Red-Team Regressions (RT-R2-04, 05, 06, 07, 12, 13, 19, 21)", () => {
	const originalFetch = globalThis.fetch;

	afterEach(() => {
		globalThis.fetch = originalFetch;
		resetInMemoryAuthTokens();
		setRuntimeDemoMode(false);
		useCopilotStore.getState().resetSessionState();
		useCopilotStore.getState().updateTelemetry({
			...PRODUCTION_TELEMETRY,
			contextFillPct: undefined,
			workingContextBudgetTokens: undefined,
			compactionTier: undefined,
			lastCompactedAt: undefined,
			cachedTokens: undefined,
			promptTokens: undefined,
		});
		useCopilotStore.setState((s) => ({
			settings: { ...s.settings, runtimeMode: "web_browser" },
		}));
		usePatientStore.getState().setSelectedPatientId(null);
		useAppStore.getState().setActivePatientId(null);
		useModalOrchestratorStore.getState().closeAll();
		denteQueryClient.clear();
	});

	after(async () => {
		// Let any resolved microtasks from resetSessionState/fetch mocks drain cleanly.
		await Promise.resolve();
		globalThis.fetch = originalFetch;
		useCopilotStore.getState().resetSessionState();
		denteQueryClient.clear();
	});

	it("RT-R2-04: parses compact_triggered & tokenUsage telemetry, sends forceCompact, renders compact bar with 0px noise on empty chat", async () => {
		const donePatch = extractTelemetryPatchFromSseEvent("done", {
			tokenUsage: {
				lastTurnPromptTokens: 42000,
				workingContextBudgetTokens: 64000,
				contextFillPct: 66,
				cachedPromptTokens: 21000,
				promptTokens: 42000,
				compactionTier: "micro",
			},
		});
		assert.ok(donePatch, "done.tokenUsage обязан формировать патч телеметрии");
		assert.equal(donePatch.activeTokens, 42000);
		assert.equal(donePatch.maxTokens, 64000);
		assert.equal(donePatch.workingContextBudgetTokens, 64000);
		assert.equal(donePatch.contextFillPct, 66);
		assert.equal(donePatch.cachedTokens, 21000);
		assert.equal(donePatch.compactionTier, "micro");

		const compactPatch = extractTelemetryPatchFromSseEvent("compact_triggered", {
			beforeTokens: 58000,
			afterTokens: 16000,
			workingContextBudgetTokens: 64000,
			contextFillPct: 25,
			compactionTier: "structured_llm",
		});
		assert.ok(compactPatch, "compact_triggered обязан обновлять телеметрию");
		assert.equal(compactPatch.activeTokens, 16000);
		assert.equal(compactPatch.contextFillPct, 25);
		assert.equal(compactPatch.compactionTier, "structured_llm");
		assert.ok(typeof compactPatch.lastCompactedAt === "string");

		// Empty chat in compact mode: 0px noise (no meter, no compact button)
		useCopilotStore.getState().updateTelemetry({
			...PRODUCTION_TELEMETRY,
			activeTokens: 0,
			contextFillPct: undefined,
		});
		const emptyHtml = renderToString(
			<CopilotContextTelemetryBar compact messageCount={0} onCompactContext={noop} />,
		);
		assert.equal(emptyHtml.includes("copilot-compact-context-meter"), false);
		assert.equal(emptyHtml.includes("copilot-compact-context-btn"), false);

		// Active dialog at 66% with 50% cache: renders meter, cache badge, and Secondary "Сжать контекст"
		useCopilotStore.getState().updateTelemetry(donePatch);
		const filledHtml = renderToString(
			<CopilotContextTelemetryBar compact messageCount={2} onCompactContext={noop} />,
		);
		assert.ok(filledHtml.includes("copilot-compact-context-meter"));
		assert.ok(filledHtml.includes("66%"));
		assert.ok(filledHtml.includes("Кэш 50%"));
		assert.ok(filledHtml.includes("copilot-compact-context-btn"));
		assert.ok(filledHtml.includes("Сжать контекст"));
		assert.equal(/1 клик|LLM|RAG|UUID/i.test(filledHtml), false);

		// streamCopilotChat passes forceCompact: true in JSON body
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "test-jwt-r204");
		let capturedBody: Record<string, unknown> = {};
		globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
			capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
			const encoder = new TextEncoder();
			const stream = new ReadableStream({
				start(controller) {
					controller.enqueue(encoder.encode('event: done\ndata: {"type":"done","text":"Готово"}\n\n'));
					controller.close();
				},
			});
			return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
		}) as typeof fetch;

		const res = await streamCopilotChat({
			message: "/compact",
			forceCompact: true,
			onEvent: noop,
		});
		assert.equal(res.ok, true);
		assert.equal(capturedBody.forceCompact, true);
	});

	it("RT-R2-05: tool_end with confirmation_required never overwrites awaiting_confirm to done (studio + streamEventHandler)", () => {
		const studioState: SseProcessState = {
			accumulatedText: "",
			accumulatedThought: "",
			liveSteps: [],
			toolCalls: [],
			resolvedServerSessionId: "",
		};
		let latestSteps: CopilotLiveStep[] = [];
		const messages: CopilotChatMessage[] = [
			{ id: "a-1", role: "assistant", text: "", timestamp: "10:00" },
		];

		processCopilotSseEvent({
			event: "confirmation_required",
			data: {
				type: "confirmation_required",
				callId: "call-del-1",
				toolName: "delete_invoice",
				args: { invoiceId: "inv-1" },
				summaryRu: "Удаление счёта",
			},
			state: studioState,
			assistantMsgId: "a-1",
			setActiveToolName: noop,
			setCurrentThought: noop,
			setLiveSteps: (s) => {
				latestSteps = s;
			},
			setActiveDiff: noop,
			addToolLog: noop,
			setAndTrackMessages: (u) => {
				if (typeof u === "function") u(messages);
			},
			defaultToolName: "update_tooth_status",
		});
		assert.equal(latestSteps[0]?.status, "awaiting_confirm");

		processCopilotSseEvent({
			event: "tool_end",
			data: {
				type: "tool_end",
				callId: "call-del-1",
				toolName: "delete_invoice",
				ok: true,
				result: { status: "confirmation_required", message: "Требуется подтверждение врача" },
			},
			state: studioState,
			assistantMsgId: "a-1",
			setActiveToolName: noop,
			setCurrentThought: noop,
			setLiveSteps: (s) => {
				latestSteps = s;
			},
			setActiveDiff: noop,
			addToolLog: noop,
			setAndTrackMessages: (u) => {
				if (typeof u === "function") u(messages);
			},
			defaultToolName: "update_tooth_status",
		});
		assert.equal(latestSteps[0]?.status, "awaiting_confirm", "tool_end с confirmation_required не должен перетирать awaiting_confirm в done");
		const afterDone = finalizeLiveSteps(latestSteps);
		assert.equal(afterDone[0]?.status, "awaiting_confirm", "finalizeLiveSteps не должен перетирать awaiting_confirm");

		// Also verify createStreamEventHandler
		let uiMessages: CopilotUiMessage[] = [];
		let handlerSteps: CopilotLiveStep[] = [];
		let pending: PendingConfirmation | null = null;
		let alerts: ProactiveAlertCardData[] = [];
		let waCards: WhatsAppApprovalCard[] = [];
		const handler = createStreamEventHandler({
			apiBaseUrl: "",
			setPhase: noop,
			setMessages: (updater) => {
				uiMessages = typeof updater === "function" ? updater(uiMessages) : updater;
			},
			setPending: (p) => {
				pending = p;
			},
			setProactiveAlerts: (u) => {
				alerts = typeof u === "function" ? u(alerts) : u;
			},
			setWhatsappHitLCards: (u) => {
				waCards = typeof u === "function" ? u(waCards) : u;
			},
			cacheNames: noop,
			onLiveStepsChange: (steps) => {
				handlerSteps = steps;
			},
		});

		handler("tool_start", { callId: "call-2", toolName: "refund_payment", args: { amountKopecks: 50000 } });
		handler("tool_end", {
			callId: "call-2",
			toolName: "refund_payment",
			ok: true,
			result: { status: "confirmation_required" },
		});
		assert.equal(handlerSteps[0]?.status, "awaiting_confirm");
		const toolUiMsg = uiMessages.find((m) => m.kind === "tool");
		assert.equal(toolUiMsg?.kind, "tool");
		if (toolUiMsg?.kind === "tool") {
			assert.equal(toolUiMsg.status, "confirmation_required");
		}
		assert.equal(pending?.callId, "call-2", "tool_end с confirmation_required должен ставить подтверждение в pending (B589/B605)");
		assert.equal(pending?.name, "refund_payment");
		assert.deepEqual(pending?.args, { amountKopecks: 50000 });
		assert.equal(
			uiMessages.filter((m) => m.kind === "confirmation" && m.callId === "call-2").length,
			1,
			"Должна появиться ровно одна карточка подтверждения",
		);

		// Duplicate call-2 must not duplicate confirmation; parallel call-3 must not overwrite active pending slot
		handler("tool_end", {
			callId: "call-2",
			toolName: "refund_payment",
			ok: true,
			result: { status: "confirmation_required" },
		});
		handler("tool_end", {
			callId: "call-3",
			toolName: "refund_payment",
			ok: true,
			result: { status: "confirmation_required", args: { amountKopecks: 70000 } },
		});
		assert.equal(
			uiMessages.filter((m) => m.kind === "confirmation" && m.callId === "call-2").length,
			1,
		);
		assert.equal(
			uiMessages.filter((m) => m.kind === "confirmation" && m.callId === "call-3").length,
			1,
		);
		assert.equal(pending?.callId, "call-2", "Параллельное подтверждение не должно перезаписывать активный слот pending");
	});

	it("RT-R2-19: collects multiple pendingActions[], renders batch confirm button, handles sequential confirm and partial failure stop", async () => {
		const sseState: SseProcessState = {
			accumulatedText: "",
			accumulatedThought: "",
			liveSteps: [],
			toolCalls: [],
			resolvedServerSessionId: "",
		};
		let tracked: CopilotChatMessage[] = [
			{ id: "msg-batch", role: "assistant", text: "", timestamp: "11:00" },
		];
		const track = (u: CopilotChatMessage[] | ((p: CopilotChatMessage[]) => CopilotChatMessage[])) => {
			tracked = typeof u === "function" ? u(tracked) : u;
		};

		for (const [idx, tooth] of [36, 37, 46].entries()) {
			processCopilotSseEvent({
				event: "confirmation_required",
				data: {
					type: "confirmation_required",
					callId: `batch-act-${idx + 1}`,
					toolName: "update_tooth_status",
					args: { toothNumber: tooth, state: "caries" },
					summaryRu: `Отметить кариес на зубе ${tooth}`,
				},
				state: sseState,
				assistantMsgId: "msg-batch",
				setActiveToolName: noop,
				setCurrentThought: noop,
				setActiveDiff: noop,
				addToolLog: noop,
				setAndTrackMessages: track,
				defaultToolName: "update_tooth_status",
			});
		}

		assert.equal(sseState.pendingActions?.length, 3);
		assert.equal(tracked[0]?.actionProposals?.length, 3);

		// Render batch bar & progress state
		const batchHtml = renderToString(
			<CopilotMessageFeed
				messages={tracked}
				activeTooth={36}
				patientId="pat-1"
				activeDiff={null}
				applyActiveDiff={noop}
				rejectActiveDiff={noop}
				appliedActionIds={new Set()}
				actionError={null}
				onApplyAction={noop}
				onApplyAllActions={noop}
				onRejectMessageAction={noop}
				onSendMessage={noop}
				isStreaming={false}
				speedMode="turbo"
				showThinkingProcess={false}
				currentThought=""
				activeToolName={null}
				messagesEndRef={{ current: null }}
			/>,
		);
		assert.ok(batchHtml.includes("copilot-batch-confirm-bar"));
		assert.ok(batchHtml.includes("Подтвердить все (3)"));
		assert.ok(batchHtml.includes("dente-btn-primary"), "Кнопка «Подтвердить все (N)» обязана быть Primary CTA");
		assert.equal(batchHtml.includes("Подтвердить все (3)..."), false, "На кнопке запрещено многоточие ...");
		assert.equal(batchHtml.includes("copilot-primary-cta"), false, "При мульти-подтверждении единичные карточки не должны красить Primary CTA");
		assert.equal(batchHtml.includes("Зуб 36: Отметить кариес на зубе 36"), false, "Не должно быть тавтологии номера зуба");
		assert.equal(batchHtml.includes("confirmation_required"), false, "Сырой статус confirmation_required не должен утекать в UI");

		// When only 1 proposal remains unapplied, batch bar hides and remaining card becomes Primary CTA
		const singleRemainingHtml = renderToString(
			<CopilotMessageFeed
				messages={tracked}
				activeTooth={36}
				patientId="pat-1"
				activeDiff={null}
				applyActiveDiff={noop}
				rejectActiveDiff={noop}
				appliedActionIds={new Set(["batch-act-1", "batch-act-2"])}
				actionError={null}
				onApplyAction={noop}
				onApplyAllActions={noop}
				onRejectMessageAction={noop}
				onSendMessage={noop}
				isStreaming={false}
				speedMode="turbo"
				showThinkingProcess={false}
				currentThought=""
				activeToolName={null}
				messagesEndRef={{ current: null }}
			/>,
		);
		assert.equal(singleRemainingHtml.includes("copilot-batch-confirm-bar"), false);
		assert.ok(singleRemainingHtml.includes("copilot-primary-cta"), "Единственная оставшаяся карточка должна стать Primary CTA");

		// CopilotVoiceDock demotes Send button to Secondary when confirmations are pending, and keeps it Primary otherwise
		const dockBaseProps = {
			messages: tracked,
			isStreaming: false,
			isListening: false,
			audioLevel: 0,
			audioMode: "gemini_live" as const,
			speechHealth: { checked: true, cloudReady: true, activeProvider: "gemini_live" as const },
			streamManager: null,
			inputText: "",
			onInputChange: noop,
			onToggleListening: noop,
			onStopListening: noop,
			onSendMessage: noop,
		};
		const dockPendingHtml = renderToString(
			<CopilotVoiceDock {...dockBaseProps} hasPendingConfirmation={true} />,
		);
		assert.ok(dockPendingHtml.includes("copilot-send-btn--secondary"), "При ожидании подтверждений кнопка Отправить обязана быть Secondary");
		assert.equal(dockPendingHtml.includes("dente-btn-primary"), false, "При ожидании подтверждений кнопка Отправить не должна дублировать Primary CTA");
		assert.equal(/\sdisabled(?:=""|\s|>)/.test(dockPendingHtml), false, "Кнопка Отправить не должна блокироваться (Мандат 8e)");

		const dockNormalHtml = renderToString(
			<CopilotVoiceDock {...dockBaseProps} hasPendingConfirmation={false} />,
		);
		assert.ok(dockNormalHtml.includes("dente-btn-primary"), "Без ожидающих подтверждений кнопка Отправить остаётся Primary CTA");

		// When doctor types a follow-up while confirmations are pending, Send regains Primary and batch CTA demotes to Secondary (strictly 1 Primary)
		const dockTypingHtml = renderToString(
			<CopilotVoiceDock {...dockBaseProps} inputText="Уточни дозировку" hasPendingConfirmation={true} />,
		);
		assert.ok(dockTypingHtml.includes("dente-btn-primary"), "При вводе текста кнопка Отправить возвращает Primary CTA");
		const feedSuppressedHtml = renderToString(
			<CopilotMessageFeed
				messages={tracked}
				activeTooth={36}
				patientId="pat-1"
				activeDiff={null}
				applyActiveDiff={noop}
				rejectActiveDiff={noop}
				appliedActionIds={new Set()}
				actionError={null}
				onApplyAction={noop}
				onApplyAllActions={noop}
				suppressProposalPrimaryCta={true}
				onRejectMessageAction={noop}
				onSendMessage={noop}
				isStreaming={false}
				speedMode="turbo"
				showThinkingProcess={false}
				currentThought=""
				activeToolName={null}
				messagesEndRef={{ current: null }}
			/>,
		);
		assert.equal(feedSuppressedHtml.includes("dente-btn-primary"), false, "Когда врач вводит текст, батч-кнопка уступает Primary CTA кнопке Отправить");

		const awaitingSummaryHtml = renderToString(
			<CopilotExecutedStepsSummary
				defaultExpanded={true}
				steps={[
					{
						id: "s-1",
						toolName: "get_patient_card",
						category: "clinical",
						labelInProgressRu: "Открываю карту",
						labelDoneRu: "Карта открыта",
						status: "done",
						startedAtMs: 0,
					},
					{
						id: "s-2",
						toolName: "update_tooth_status",
						category: "clinical",
						labelInProgressRu: "Обновляю зуб 36",
						labelDoneRu: "Обновление зуба 36",
						status: "awaiting_confirm",
						startedAtMs: 0,
					},
				]}
			/>,
		);
		assert.ok(awaitingSummaryHtml.includes("ждут подтверждения: 1"));
		assert.ok(awaitingSummaryHtml.includes('data-step-status="awaiting_confirm"'));

		const progressHtml = renderToString(
			<CopilotMessageFeed
				messages={tracked}
				activeTooth={36}
				patientId="pat-1"
				activeDiff={null}
				applyActiveDiff={noop}
				rejectActiveDiff={noop}
				appliedActionIds={new Set(["batch-act-1"])}
				actionError={null}
				onApplyAction={noop}
				onApplyAllActions={noop}
				batchConfirmProgress={{ current: 2, total: 3 }}
				onRejectMessageAction={noop}
				onSendMessage={noop}
				isStreaming={false}
				speedMode="turbo"
				showThinkingProcess={false}
				currentThought=""
				activeToolName={null}
				messagesEndRef={{ current: null }}
			/>,
		);
		assert.ok(progressHtml.includes("Выполняю 2 из 3"));
		assert.equal(progressHtml.includes("Выполняю 2 из 3..."), false);

		// Sequential execution: 3 actions -> 3 confirms, 1 resume
		const actions: CopilotActionProposalItem[] = sseState.pendingActions ?? [];
		const confirmedIds: string[] = [];
		const progressTicks: string[] = [];
		const resumedSummaries: string[] = [];

		const okRes = await executeBatchProposalActions({
			actions,
			appliedActionIds: new Set(),
			ctxSnapshot: {
				patientId: "pat-1",
				patientName: "Тест",
				activeVisitId: null,
				activeTooth: 36,
				activeDoctor: null,
				activeView: "Odontogram",
				activeViewLabel: "Одонтограмма",
				allergies: undefined,
				somaticHistory: undefined,
				clinicalContextNote: undefined,
			},
			activeThreadId: "01945000-0000-7000-8000-000000000099",
			runtimeMode: "web_browser",
			executeConfirm: async (opts) => ({ ok: true, result: { message: `Готово ${opts.callId}` } }),
			isDemoMode: false,
			addToolLog: noop,
			addProtocolMemory: noop,
			setActionError: noop,
			onProgress: (c, t) => progressTicks.push(`${c}/${t}`),
			onSuccessApplied: (id) => confirmedIds.push(id),
			onResumeAfterConfirm: (summary) => {
				resumedSummaries.push(summary);
			},
		});
		assert.equal(okRes.confirmedCount, 3);
		assert.deepEqual(confirmedIds, ["batch-act-1", "batch-act-2", "batch-act-3"]);
		assert.deepEqual(progressTicks, ["1/3", "2/3", "3/3"]);
		assert.equal(resumedSummaries.length, 1, "onResumeAfterConfirm обязан вызваться ровно 1 раз после последнего шага");

		// Partial failure on step 2: stops loop, keeps step 1 confirmed, step 3 NOT executed, no auto-resume
		const partialConfirmed: string[] = [];
		const calledIds: string[] = [];
		let capturedErr: string | null = null;
		let partialResumed = false;

		const failRes = await executeBatchProposalActions({
			actions,
			appliedActionIds: new Set(),
			ctxSnapshot: {
				patientId: "pat-1",
				patientName: "Тест",
				activeVisitId: null,
				activeTooth: 36,
				activeDoctor: null,
				activeView: "Odontogram",
				activeViewLabel: "Одонтограмма",
				allergies: undefined,
				somaticHistory: undefined,
				clinicalContextNote: undefined,
			},
			activeThreadId: "01945000-0000-7000-8000-000000000099",
			runtimeMode: "web_browser",
			executeConfirm: async (opts) => {
				calledIds.push(opts.callId);
				if (opts.callId === "batch-act-2") {
					return { ok: false, error: "Недостаточно прав для удаления" };
				}
				return { ok: true, result: { message: "OK" } };
			},
			isDemoMode: false,
			addToolLog: noop,
			addProtocolMemory: noop,
			setActionError: (e) => {
				capturedErr = e;
			},
			onSuccessApplied: (id) => partialConfirmed.push(id),
			onResumeAfterConfirm: () => {
				partialResumed = true;
			},
		});
		assert.equal(failRes.confirmedCount, 1);
		assert.equal(failRes.failedActionId, "batch-act-2");
		assert.deepEqual(partialConfirmed, ["batch-act-1"]);
		assert.deepEqual(calledIds, ["batch-act-1", "batch-act-2"], "Шаг 3 не должен вызываться после отказа шага 2");
		assert.equal(capturedErr, "Недостаточно прав для удаления");
		assert.equal(partialResumed, false);
	});

	it("RT-R2-06: closes all 5 UI sync gaps (clinicQueryKeys mappings, crm_call odontogram/emk/comms, tasks, confirm invalidation)", async () => {
		const invalidatedPredicates: Array<(q: { queryKey: readonly unknown[] }) => boolean> = [];
		const invalidatedKeys: Array<readonly unknown[]> = [];
		invalidateClinicDomainQueries(
			{
				invalidateQueries: (filters) => {
					if (filters.predicate) invalidatedPredicates.push(filters.predicate);
					if (filters.queryKey) invalidatedKeys.push(filters.queryKey);
				},
			},
			["labOrders", "pricelist", "tasks", "payroll"],
		);
		const matchesCanonical = (domain: string) =>
			invalidatedPredicates.some((fn) => fn({ queryKey: ["clinic", "org-1", domain] }));

		assert.equal(matchesCanonical("lab-exchange"), true, "labOrders -> lab-exchange");
		assert.equal(matchesCanonical("catalog"), true, "pricelist -> catalog");
		assert.equal(matchesCanonical("tasks"), true, "tasks -> tasks");
		assert.equal(matchesCanonical("dashboard"), true, "tasks -> dashboard");
		assert.equal(matchesCanonical("payroll"), true, "payroll -> payroll");
		assert.equal(matchesCanonical("staffSettings"), true, "payroll -> staffSettings");

		// crm_call odontogram updates visitStore + activeTooth
		useAppStore.getState().setActiveTooth(null);
		useVisitStore.getState().setActiveToothNumber(null);
		executeCopilotToolSideEffects({
			toolName: "crm_call",
			args: {
				domain: "odontogram",
				action: "set_tooth_status",
				args: { toothNumber: 26, state: "caries", diagnosis: "K02.1 Кариес дентина" },
			},
			result: { ok: true, toothNumber: 26, newState: "caries" },
			ok: true,
		});
		assert.equal(useAppStore.getState().activeTooth, 26);
		assert.equal(useVisitStore.getState().activeToothNumber, 26);
		assert.equal(useVisitStore.getState().visitToothStateByCode["26"], "caries");

		// crm_call emk updates visitNoteForm
		executeCopilotToolSideEffects({
			toolName: "crm_call",
			args: {
				domain: "emk",
				action: "save_diary",
				args: {
					complaint: "Боль при накусывании",
					diagnosis: "K04.0 Пульпит зуба 26",
				},
			},
			result: { ok: true },
			ok: true,
		});
		assert.equal(useVisitStore.getState().visitNoteForm.complaint, "Боль при накусывании");
		assert.equal(useVisitStore.getState().visitNoteForm.diagnosis, "K04.0 Пульпит зуба 26");

		// comms and create_clinic_follow_up_task invalidate tasks + dashboard
		const commsOutcome = executeCopilotToolSideEffects({
			toolName: "crm_call",
			args: { domain: "comms", action: "create_follow_up" },
			result: { ok: true },
			ok: true,
		});
		assert.ok(commsOutcome.invalidatedKeys.includes("tasks"));
		assert.ok(commsOutcome.invalidatedKeys.includes("dashboard"));

		const taskOutcome = executeCopilotToolSideEffects({
			toolName: "create_clinic_follow_up_task",
			args: { title: "Позвонить после имплантации" },
			result: { ok: true },
			ok: true,
		});
		assert.ok(taskOutcome.invalidatedKeys.includes("tasks"));
		assert.ok(taskOutcome.invalidatedKeys.includes("dashboard"));

		// executeCopilotConfirmationWithResult uses invalidateClinicDomainQueries (hierarchical keys)
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "test-jwt-r206");
		denteQueryClient.setQueryData(["clinic", "org-1", "lab-exchange"], [{ id: "lab-1" }]);
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ ok: true, result: { updated: true } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;

		const confirmRes = await executeCopilotConfirmationWithResult({
			callId: "c-sync-1",
			decision: "confirm",
			actionName: "crm_call",
			actionArgs: { domain: "lab", action: "create_order" },
		});
		assert.equal(confirmRes.ok, true);
		const labState = denteQueryClient.getQueryState(["clinic", "org-1", "lab-exchange"]);
		assert.equal(labState?.isInvalidated, true, "Иерархический ключ ['clinic', org, 'lab-exchange'] обязан инвалидироваться");
	});

	it("RT-R2-07: contextStoreReader hydrates todayScheduleSummary, activeShiftId, treatmentPlans, tasks from React Query cache when appStore.dashboard is empty", () => {
		const todayYmd = getClinicTodayYmd("Europe/Moscow");
		const noonIso = `${todayYmd}T12:00:00+03:00`;
		const expectedHhmm = formatInClinicTz(noonIso, "Europe/Moscow", "HH:mm");

		useAppStore.setState({ dashboard: null, activeSurfaceSnapshot: null });
		denteQueryClient.setQueryData(
			["clinic", "org-1", "schedule", "range", { fromIso: todayYmd, toIso: todayYmd }],
			[
				{
					id: "appt-rq-1",
					startsAt: noonIso,
					patientName: "Соколова Е.А.",
					status: "confirmed",
				},
			],
		);
		denteQueryClient.setQueryData(["clinic", "org-1", "billing", "shift", "br-main"], {
			id: "shift-open-42",
			status: "open",
		});
		denteQueryClient.setQueryData(["clinic", "org-1", "treatmentPlans", "pipeline"], [
			{ id: "tp-1" },
			{ id: "tp-2" },
		]);
		denteQueryClient.setQueryData(["clinic", "org-1", "tasks"], [
			{ id: "t-1", status: "open" },
			{ id: "t-2", status: "done" },
		]);

		const ctx = getCurrentCopilotUiContext();
		assert.ok(ctx.todayScheduleSummary?.includes("Соколова Е.А."), `Expected RQ schedule summary, got: ${ctx.todayScheduleSummary}`);
		assert.ok(ctx.todayScheduleSummary?.includes(expectedHhmm));
		assert.equal(ctx.activeSurfaceSnapshot?.activeShiftId, "shift-open-42");
		assert.equal(ctx.additionalContext?.treatmentPlansCount, 2);
		assert.equal(ctx.additionalContext?.openTasksCount, 1);
	});

	it("RT-R2-12: normalizes toolCalls with tc.tool (PG18 format) and hides desktop-only buttons outside desktop_native", () => {
		const hydrated = parseChatMsgs([
			{
				id: "m-pg-1",
				role: "assistant",
				content: "Готово, обновил статус зуба 36.",
				toolCalls: [
					{
						tool: "update_tooth_status",
						args: { toothNumber: 36, state: "filling" },
						result: { ok: true, message: "Зуб 36 обновлён" },
					},
				],
			},
		]);
		assert.equal(hydrated[0]?.toolCalls?.length, 1);
		assert.equal(hydrated[0]?.toolCalls?.[0]?.toolName, "update_tooth_status");
		assert.equal(hydrated[0]?.executedSteps?.length, 1);
		assert.equal(hydrated[0]?.executedSteps?.[0]?.toolName, "update_tooth_status");

		// Mobile/Web renders calm badge instead of broken desktop buttons
		const mobileCaptureHtml = renderToString(
			<>{renderWorkstationSection("capture_workstation_screen", { filePath: "C:\\RVG\\36.png" }, {}, "android_capacitor")}</>,
		);
		assert.ok(mobileCaptureHtml.includes("workstation-desktop-only-badge"));
		assert.ok(mobileCaptureHtml.includes("Выполнено на рабочем ПК"));
		assert.equal(mobileCaptureHtml.includes("Открыть RVG"), false);

		const webFilesHtml = renderToString(
			<>{renderWorkstationSection("list_patient_study_directory", { folderPath: "C:\\CT\\Ivanov", files: [] }, {}, "web_browser")}</>,
		);
		assert.ok(webFilesHtml.includes("workstation-desktop-only-badge"));
		assert.equal(webFilesHtml.includes("Открыть папку томографа"), false);

		// Desktop native renders real action buttons
		const desktopFilesHtml = renderToString(
			<>{renderWorkstationSection("list_patient_study_directory", { folderPath: "C:\\CT\\Ivanov", files: [] }, {}, "desktop_native")}</>,
		);
		assert.ok(desktopFilesHtml.includes("Открыть папку томографа"));
		assert.equal(desktopFilesHtml.includes("workstation-desktop-only-badge"), false);
	});

	it("RT-R2-13: resolves sessionId immediately on run_started and resets runStatus even if stopRemoteCopilotRun throws", async () => {
		const serverSessionId = "01945000-0000-7000-8000-000000000123";
		const serverRunId = "01945000-0000-7000-8000-000000000456";
		let resolvedSession: string | null = null;
		let startedRun: string | null = null;

		const state: SseProcessState = {
			accumulatedText: "",
			accumulatedThought: "",
			resolvedServerSessionId: "",
		};
		processCopilotSseEvent({
			event: "run_started",
			data: { type: "run_started", runId: serverRunId, sessionId: serverSessionId },
			state,
			assistantMsgId: "m-1",
			setActiveToolName: noop,
			setCurrentThought: noop,
			setActiveDiff: noop,
			addToolLog: noop,
			onRunStarted: (rid) => {
				startedRun = rid;
			},
			onSessionResolved: (sid) => {
				resolvedSession = sid;
			},
			setAndTrackMessages: noop,
			defaultToolName: "update_tooth_status",
		});
		assert.equal(resolvedSession, serverSessionId);
		assert.equal(startedRun, serverRunId);

		// Even on network failure in stopRemoteCopilotRun, local thread runStatus resets to "stopped"
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "test-jwt-r213");
		useCopilotStore.setState({
			threads: [
				{
					id: serverSessionId,
					title: "Новый диалог",
					updatedAt: "12:00",
					messageCount: 1,
					runStatus: "running",
					activeRunId: serverRunId,
				},
			],
		});
		globalThis.fetch = (async () => {
			throw new TypeError("Failed to fetch");
		}) as typeof fetch;

		const stopped = await useCopilotStore.getState().stopActiveRun(serverSessionId, serverRunId);
		assert.equal(stopped, false);
		const threadAfter = useCopilotStore.getState().threads.find((t) => t.id === serverSessionId);
		assert.equal(threadAfter?.runStatus, "stopped");
		assert.equal(threadAfter?.activeRunId, null);
	});

	it("RT-R2-21: supports pricelist view, settings subTab aliases, single cashbox open, and all 18 new OPEN_SURFACES", () => {
		const priceRes = executeCopilotToolSideEffects({
			toolName: "navigate_crm_ui",
			result: { uiAction: "navigate_crm_ui", targetView: "pricelist" },
			ok: true,
		});
		assert.equal(priceRes.navigatedView, "pricelist");
		assert.equal(useAppStore.getState().currentView, "settings");
		assert.equal(useAppStore.getState().settingsTab, "prices");

		executeCopilotToolSideEffects({
			toolName: "navigate_crm_ui",
			result: { uiAction: "navigate_crm_ui", targetView: "settings", subTab: "general" },
			ok: true,
		});
		assert.equal(useAppStore.getState().settingsTab, "clinic");

		executeCopilotToolSideEffects({
			toolName: "navigate_crm_ui",
			result: { uiAction: "navigate_crm_ui", targetView: "settings", subTab: "pricing" },
			ok: true,
		});
		assert.equal(useAppStore.getState().settingsTab, "prices");

		// Cashbox does NOT emit duplicate cashbox:open
		const cashRes = executeCopilotToolSideEffects({
			toolName: "navigate_crm_ui",
			result: { uiAction: "navigate_crm_ui", openSurface: "cashbox", patientId: "pat-99" },
			ok: true,
		});
		assert.ok(cashRes.emittedEvents.includes("studio:open:cashbox"));
		assert.equal(cashRes.emittedEvents.includes("cashbox:open"), false);

		// All 18 new OPEN_SURFACES open via modal orchestrator
		const newSurfaces = [
			"clinical_tasks",
			"treatment_plan_presenter",
			"emr_record",
			"odontogram_fullscreen",
			"shift_close",
			"doctor_payroll",
			"perio",
			"endo",
			"surgery",
			"orthopedics",
			"orthodontics",
			"pediatric",
			"recalls",
			"warranty",
			"dms",
			"loyalty",
			"photo_protocol",
			"rvg_capture",
		] as const;

		for (const surface of newSurfaces) {
			const res = executeCopilotToolSideEffects({
				toolName: "navigate_crm_ui",
				result: {
					uiAction: "navigate_crm_ui",
					openSurface: surface,
					patientId: "pat-surface-1",
					toothNumber: 36,
				},
				ok: true,
			});
			assert.equal(res.openedSurface, surface);
			assert.equal(
				useModalOrchestratorStore.getState().active?.kind,
				surface,
				`Поверхность ${surface} обязана открыться в ModalOrchestratorStore`,
			);
		}
	});

	it("RT-R2-07 & RT-R2-19: useCopilotContextBuilder delegates to getCurrentCopilotUiContext and useCopilotActions preserves full preferences on auto-resume", async () => {
		useAppStore.setState({
			currentView: "visit",
			activePatientId: "11111111-1111-4111-8111-111111111111",
			activeTooth: 36,
		});
		useVisitStore.getState().setVisitNoteForm(() => ({
			complaint: "Боль на холодное",
			anamnesis: "3 дня",
			objectiveStatus: "Кариозная полость на 36",
			diagnosis: "K02.1 Кариес дентина",
			treatmentPlan: "Пломба композит",
		}));
		useVisitStore.getState().applyAiToothCodes(["36"], "watch", { "36": "caries" }, { "36": "K02.1 Кариес дентина" });

		let builtCtx: ReturnType<ReturnType<typeof useCopilotContextBuilder>["buildClinicalContext"]> | null = null;
		function ContextProbe() {
			const { buildClinicalContext } = useCopilotContextBuilder({ setNudges: noop });
			builtCtx = buildClinicalContext();
			return null;
		}
		renderToString(<ContextProbe />);
		assert.ok(builtCtx, "buildClinicalContext обязан вернуть объект");
		const ctx = builtCtx as ReturnType<ReturnType<typeof useCopilotContextBuilder>["buildClinicalContext"]>;
		assert.equal(ctx.patientId, "11111111-1111-4111-8111-111111111111");
		assert.equal(ctx.view, "Odontogram");
		assert.equal(ctx.toothFormula?.["36"], "caries");
		assert.equal(ctx.clinicalEmkContext?.diagnosis, "K02.1 Кариес дентина");

		// Verify auto-resume in useCopilotActions preserves full settings payload
		useCopilotStore.setState((s) => ({
			settings: {
				...s.settings,
				trustLevel: "autonomous",
				clinicalSpecialization: "surgery",
				customDoctorInstructions: "Всегда указывай КТ-срезы",
				granularPermissions: {
					...s.settings.granularPermissions,
					autoApproveClinicalMutations: true,
				},
			},
			memoryFacts: [
				{ id: "mem-1", category: "materials", fact: "Использую Filtek Ultimate A2", createdAt: "2026-12-24" },
			],
		}));

		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "test-jwt-resume");
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ ok: true, result: { message: "Зуб 36 обновлён" } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;

		let resumedPayload: Record<string, unknown> | null = null;
		let confirmFn: ReturnType<typeof useCopilotActions>["confirm"] | null = null;
		function ActionsProbe() {
			const actions = useCopilotActions({
				apiBaseUrl: "",
				busy: false,
				setBusy: noop,
				conversationId: "01945000-0000-7000-8000-000000000777",
				setConversationId: noop,
				messages: [
					{
						kind: "confirmation",
						callId: "c-resume-1",
						name: "update_tooth_status",
						args: { patientId: "11111111-1111-4111-8111-111111111111", toothNumber: 36 },
					},
				],
				setMessages: noop,
				pending: {
					callId: "c-resume-1",
					name: "update_tooth_status",
					args: { patientId: "11111111-1111-4111-8111-111111111111", toothNumber: 36 },
				},
				setPending: noop,
				setPhase: noop,
				streamRequest: async (_path, body) => {
					resumedPayload = body as Record<string, unknown>;
				},
				abortControllerRef: { current: null },
				resetState: noop,
				setNudges: noop,
				setProactiveAlerts: noop,
				setWhatsappHitLCards: noop,
			});
			confirmFn = actions.confirm;
			return null;
		}
		renderToString(<ActionsProbe />);
		assert.ok(confirmFn, "confirm hook обязан быть получен");
		await (confirmFn as ReturnType<typeof useCopilotActions>["confirm"])("c-resume-1", "confirm");
		assert.ok(resumedPayload, "Auto-resume обязан вызвать streamRequest");
		const payload = resumedPayload as Record<string, unknown>;
		assert.equal(payload.trustLevel, "autonomous", "trustLevel не должен сбрасываться в balanced");
		assert.equal(payload.doctorSpecialization, "surgery");
		assert.equal(payload.customInstructions, "Всегда указывай КТ-срезы");
		assert.deepEqual(payload.memoryFacts, ["Использую Filtek Ultimate A2"]);
		assert.equal(payload.activeTooth, 36);
		assert.ok(payload.granularPermissions, "granularPermissions обязаны сохраняться");
	});

	it("RT-R2-21: parseStrictScheduleDateKey rejects calendar-invalid dates like 2026-13-40 / 2026-02-30 and accepts valid YYYY-MM-DD", () => {
		assert.equal(parseStrictScheduleDateKey("2026-12-28"), "2026-12-28");
		assert.equal(parseStrictScheduleDateKey(" 2026-02-28 "), "2026-02-28");
		assert.equal(parseStrictScheduleDateKey("2026-02-30"), null);
		assert.equal(parseStrictScheduleDateKey("2026-13-40"), null);
		assert.equal(parseStrictScheduleDateKey("not-a-date"), null);
		useScheduleStore.getState().setScheduleDateFilter("2026-12-24");
		emitClinicEvent("schedule:date-change", { date: "2026-12-28" });
		assert.equal(useScheduleStore.getState().scheduleDateFilter, "2026-12-24");
	});

	it("RT-R2-04 & 8zq: switching or creating a thread resets contextFillPct and activeTokens so stale telemetry never leaks across chats", async () => {
		// Drain background session/event sync requests fired by createThread/selectThread
		// with an in-memory mock before afterEach resets the store (zero dangling undici sockets).
		const pendingSyncs: Array<Promise<void>> = [];
		globalThis.fetch = (async () => {
			let done!: () => void;
			pendingSyncs.push(new Promise<void>((resolve) => { done = resolve; }));
			queueMicrotask(done);
			return new Response(
				JSON.stringify({
					ok: true,
					data: {
						messages: [],
						events: [],
						latestSeq: 0,
						hasMore: false,
						nextAfterSeq: 0,
						tombstoned: false,
						serverTimeIso: new Date().toISOString(),
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;
		useCopilotStore.getState().updateTelemetry({
			activeTokens: 48000,
			contextFillPct: 75,
			cachedTokens: 12000,
			compactionTier: "micro",
		});
		const t1 = useCopilotStore.getState().createThread("Иванов", "Диалог 1");
		assert.equal(useCopilotStore.getState().telemetry.activeTokens, 0);
		assert.equal(useCopilotStore.getState().telemetry.contextFillPct, undefined);

		useCopilotStore.getState().updateTelemetry({
			activeTokens: 40000,
			contextFillPct: 64,
		});
		const t2 = useCopilotStore.getState().createThread("Петров", "Диалог 2");
		assert.notEqual(t1, t2);
		assert.equal(useCopilotStore.getState().telemetry.activeTokens, 0);
		assert.equal(useCopilotStore.getState().telemetry.contextFillPct, undefined);

		useCopilotStore.getState().updateTelemetry({ activeTokens: 32000, contextFillPct: 50 });
		useCopilotStore.getState().selectThread(t1);
		assert.equal(useCopilotStore.getState().telemetry.activeTokens, 0);
		assert.equal(useCopilotStore.getState().telemetry.contextFillPct, undefined);
		await Promise.all(pendingSyncs);
	});
});
