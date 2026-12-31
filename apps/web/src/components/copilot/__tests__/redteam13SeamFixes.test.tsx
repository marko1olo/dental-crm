/**
 * @file apps/web/src/components/copilot/__tests__/redteam13SeamFixes.test.tsx
 * @description Real runtime & mutation tests for Web Copilot seams:
 * RT-AG-01 (SSE dedupe + args propagation + setActiveDiff),
 * RT-AG-02 (navigateToStudio + global clinicEventBus bridge + documents-studio-patient),
 * RT-AG-03 (run_started runId tracking),
 * RT-AG-05 (confirmAction runtimeMode + undoBatchId + unconditional ReAct resume),
 * RT-AG-08 (cachedPromptTokens telemetry),
 * RT-AG-09 (applyActiveDiff targetFile contract),
 * RT-AG-11 (activeSurfaceSnapshot propagation from ModalOrchestrator to contextStoreReader).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { denteQueryClient } from "../../../lib/queryClient";
import { useAppStore } from "../../../store/appStore";
import { useCopilotStore, type ToolExecutionLog } from "../../../store/copilotStore";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import { getCurrentCopilotUiContext } from "../contextSync/contextStoreReader";
import {
	ensureCopilotUiSyncBridgeRegistered,
	executeCopilotToolSideEffects,
} from "../copilotUiActionExecutor";
import { resolveStudioContextSnapshot } from "../studio/copilotStudioHelpers";
import {
	executePrimaryProposalAction,
	processCopilotSseEvent,
	type SseProcessState,
} from "../studio/copilotStudioStreamHelpers";
import { createStreamEventHandler } from "../useCopilotModules/copilotStreamEventHandler";

describe("Red-Team 13 Seam Fixes (Web Copilot Runtime Contracts)", () => {
	it("RT-AG-01: paired tool_call_started+tool_start and tool_call_finished+tool_end deduplicate to 1 log & preserve args for side effects", () => {
		const state: SseProcessState = {
			accumulatedText: "",
			accumulatedThought: "",
			resolvedServerSessionId: "",
		};
		const logs: Array<Omit<ToolExecutionLog, "id" | "timestamp">> = [];
		const invalidatedKeys: string[] = [];
		const origInvalidate = denteQueryClient.invalidateQueries.bind(denteQueryClient);
		denteQueryClient.invalidateQueries = (async (filters?: { queryKey?: readonly unknown[] }) => {
			if (filters?.queryKey) invalidatedKeys.push(filters.queryKey.join(":"));
		}) as typeof denteQueryClient.invalidateQueries;

		try {
			const callId = "call-rt01-billing-1";
			const billingArgs = { action: "record_payment", patientId: "pat-rt01", amountKopecks: 500000 };
			const common = {
				state,
				assistantMsgId: "msg-rt01",
				setActiveToolName: () => {},
				setCurrentThought: () => {},
				setActiveDiff: () => {},
				addToolLog: (log: Omit<ToolExecutionLog, "id" | "timestamp">) => logs.push(log),
				setAndTrackMessages: () => {},
				defaultToolName: "update_tooth_status",
			};

			// Server emits BOTH tool_call_started and tool_start
			processCopilotSseEvent({
				...common,
				event: "tool_call_started",
				data: { type: "tool_call_started", callId, tool: "manage_billing_and_cashbox", args: billingArgs },
			});
			processCopilotSseEvent({
				...common,
				event: "tool_start",
				data: { type: "tool_start", callId, tool: "manage_billing_and_cashbox", args: billingArgs },
			});

			// Server emits BOTH tool_call_finished and tool_end (even if tool_end omits args!)
			processCopilotSseEvent({
				...common,
				event: "tool_call_finished",
				data: {
					type: "tool_call_finished",
					callId,
					tool: "manage_billing_and_cashbox",
					args: {},
					result: { success: true, patientId: "pat-rt01" },
					ok: true,
				},
			});
			processCopilotSseEvent({
				...common,
				event: "tool_end",
				data: {
					type: "tool_end",
					callId,
					tool: "manage_billing_and_cashbox",
					result: { success: true, patientId: "pat-rt01" },
					ok: true,
				},
			});

			assert.equal(state.toolCalls?.length, 1, "Paired tool_call_finished+tool_end MUST push exactly 1 toolCall");
			assert.equal(
				logs.filter((l) => l.status === "pending").length,
				1,
				"Paired tool_call_started+tool_start MUST log exactly 1 pending entry",
			);
			assert.equal(
				logs.filter((l) => l.status === "success").length,
				1,
				"Paired tool_call_finished+tool_end MUST log exactly 1 success entry",
			);
			assert.deepEqual(state.toolCalls?.[0]?.args, billingArgs, "Cached args from tool_start MUST reach toolCalls");
			assert.equal(
				invalidatedKeys.includes("cashbox") && invalidatedKeys.includes("invoices"),
				true,
				`Billing side effects MUST fire using restored action='record_payment'; got [${invalidatedKeys.join(",")}]`,
			);

			// Verify createStreamEventHandler restores args for setActiveDiff on replace_file_content
			useCopilotStore.getState().setActiveDiff(null);
			const handler = createStreamEventHandler({
				apiBaseUrl: "",
				setPhase: () => {},
				setMessages: () => {},
				setPending: () => {},
				setProactiveAlerts: () => {},
				setWhatsappHitLCards: () => {},
				cacheNames: () => {},
			});
			handler("tool_call_started", {
				callId: "call-diff-1",
				tool: "replace_file_content",
				args: { targetFile: "C:/clinic/note.md", targetContent: "OLD", replacementContent: "NEW" },
			});
			handler("tool_end", {
				callId: "call-diff-1",
				tool: "replace_file_content",
				result: { success: true },
				ok: true,
			});
			const activeDiff = useCopilotStore.getState().activeDiff;
			assert.equal(activeDiff?.targetEntity, "C:/clinic/note.md");
			assert.equal(activeDiff?.beforeText, "OLD");
			assert.equal(activeDiff?.afterText, "NEW");
		} finally {
			denteQueryClient.invalidateQueries = origInvalidate;
		}
	});

	it("RT-AG-02: navigate_crm_ui opens knowledge_base/cashbox/cbct_viewer/new_appointment via ModalOrchestrator and global event bridge invalidates documents-studio-patient", () => {
		ensureCopilotUiSyncBridgeRegistered();
		const invalidatedKeys: string[] = [];
		const origInvalidate = denteQueryClient.invalidateQueries.bind(denteQueryClient);
		denteQueryClient.invalidateQueries = (async (filters?: { queryKey?: readonly unknown[] }) => {
			if (filters?.queryKey) invalidatedKeys.push(filters.queryKey.join(":"));
		}) as typeof denteQueryClient.invalidateQueries;

		try {
			useModalOrchestratorStore.getState().closeAll();

			executeCopilotToolSideEffects({
				toolName: "navigate_crm_ui",
				result: { uiAction: "navigate_crm_ui", openSurface: "knowledge_base", articleSlug: "ai_copilot" },
				ok: true,
			});
			assert.equal(useModalOrchestratorStore.getState().active?.kind, "knowledge_base");

			executeCopilotToolSideEffects({
				toolName: "navigate_crm_ui",
				result: { uiAction: "navigate_crm_ui", openSurface: "cashbox", patientId: "pat-nav-1" },
				ok: true,
			});
			assert.equal(useModalOrchestratorStore.getState().active?.kind, "cashbox");

			executeCopilotToolSideEffects({
				toolName: "navigate_crm_ui",
				result: { uiAction: "navigate_crm_ui", openSurface: "cbct_viewer", patientId: "pat-nav-1" },
				ok: true,
			});
			assert.equal(useModalOrchestratorStore.getState().active?.kind, "cbct_direct");

			executeCopilotToolSideEffects({
				toolName: "navigate_crm_ui",
				result: { uiAction: "navigate_crm_ui", openSurface: "new_appointment", patientId: "pat-nav-1" },
				ok: true,
			});
			assert.equal(useModalOrchestratorStore.getState().active?.kind, "quick_booking");

			// Test previously dead bus events now have live subscribers
			emitClinicEvent("emk:updated", { patientId: "pat-doc-9" });
			emitClinicEvent("billing:refresh", { patientId: "pat-doc-9" });
			emitClinicEvent("patient:updated", { patientId: "pat-doc-9" });
			emitClinicEvent("soft-refresh", { source: "documents" });

			assert.equal(invalidatedKeys.includes("documents-studio-patient:pat-doc-9"), true);
			assert.equal(invalidatedKeys.includes("cashbox"), true);
			assert.equal(invalidatedKeys.includes("patients"), true);
			assert.equal(invalidatedKeys.includes("dashboard"), true);
		} finally {
			useModalOrchestratorStore.getState().closeAll();
			denteQueryClient.invalidateQueries = origInvalidate;
		}
	});

	it("RT-AG-03 & RT-AG-08: processCopilotSseEvent captures activeRunId and updates cachedTokens from tokenUsage.cachedPromptTokens", () => {
		const state: SseProcessState = {
			accumulatedText: "",
			accumulatedThought: "",
			resolvedServerSessionId: "",
		};
		let observedRunId = "";
		const runUuid = "01945000-0000-7000-8000-000000000888";

		processCopilotSseEvent({
			event: "run_started",
			data: { type: "run_started", runId: runUuid, sessionId: "01945000-0000-7000-8000-000000000889" },
			state,
			assistantMsgId: "msg-run",
			setActiveToolName: () => {},
			setCurrentThought: () => {},
			setActiveDiff: () => {},
			addToolLog: () => {},
			onRunStarted: (rid) => {
				observedRunId = rid;
			},
			setAndTrackMessages: () => {},
			defaultToolName: "update_tooth_status",
		});
		assert.equal(observedRunId, runUuid);
		assert.equal(state.activeRunId, runUuid);

		processCopilotSseEvent({
			event: "done",
			data: {
				type: "done",
				text: "Готово",
				tokenUsage: { promptTokens: 5400, completionTokens: 60, totalTokens: 5460, cachedPromptTokens: 4950 },
			},
			state,
			assistantMsgId: "msg-run",
			setActiveToolName: () => {},
			setCurrentThought: () => {},
			setActiveDiff: () => {},
			addToolLog: () => {},
			setAndTrackMessages: () => {},
			defaultToolName: "update_tooth_status",
		});
		assert.equal(useCopilotStore.getState().telemetry.cachedTokens, 4950);
	});

	it("RT-AG-05: executePrimaryProposalAction forwards runtimeMode, registers undoBatchId, and resumes ReAct without manage_task_plan", async () => {
		const capturedConfirmCalls: Array<{ runtimeMode: string; callId: string }> = [];
		const detectedUndoBatches: string[] = [];
		const resumedSummaries: string[] = [];
		const undoUuid = "01945000-0000-7000-8000-000000000707";

		await executePrimaryProposalAction({
			action: {
				id: "call-confirm-rt05",
				toolName: "create_invoice_draft",
				description: "Счёт на 4 500 ₽",
				payload: { patientId: "pat-rt05", items: [{ title: "Пломба", priceKopecks: 450000 }] },
			},
			messages: [],
			appliedActionIds: new Set(),
			ctxSnapshot: resolveStudioContextSnapshot({ patientId: "pat-rt05" }),
			activeThreadId: "01945000-0000-7000-8000-000000000701",
			runtimeMode: "android_capacitor",
			executeConfirm: async (opts) => {
				capturedConfirmCalls.push({ runtimeMode: opts.runtimeMode, callId: opts.callId });
				return {
					ok: true,
					result: { success: true, invoiceId: "inv-rt05", message: "Счёт создан" },
					undoBatchId: undoUuid,
				};
			},
			isDemoMode: false,
			addToolLog: () => {},
			addProtocolMemory: () => {},
			setActionError: () => {},
			onSuccessApplied: () => {},
			onUndoBatchDetected: (batch) => {
				detectedUndoBatches.push(batch.undoBatchId);
			},
			onResumeAfterConfirm: (summary) => {
				resumedSummaries.push(summary);
			},
		});

		assert.deepEqual(capturedConfirmCalls, [{ runtimeMode: "android_capacitor", callId: "call-confirm-rt05" }]);
		assert.deepEqual(detectedUndoBatches, [undoUuid]);
		assert.deepEqual(resumedSummaries, ["Счёт создан"]);
	});

	it("RT-AG-09: copilotStore.applyActiveDiff sends targetFile (not filePath) to /api/agent/action", async () => {
		const origFetch = globalThis.fetch;
		const sentBodies: Array<Record<string, unknown>> = [];
		globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
			if (typeof init?.body === "string") {
				sentBodies.push(JSON.parse(init.body) as Record<string, unknown>);
			}
			return new Response(JSON.stringify({ ok: true, data: { success: true } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof globalThis.fetch;

		try {
			useCopilotStore.getState().setActiveDiff({
				id: "diff-rt09",
				title: "Протокол",
				targetEntity: "protocols/visit_36.md",
				beforeText: "(Новый файл)",
				afterText: "# Протокол лечения зуба 36",
				mode: "overwrite",
				applied: false,
			});
			const ok = await useCopilotStore.getState().applyActiveDiff();
			assert.equal(ok, true);
			const payload = sentBodies[0];
			assert.equal(payload?.toolName, "write_clinical_file");
			const args = payload?.args as Record<string, unknown> | undefined;
			assert.equal(args?.targetFile, "protocols/visit_36.md");
			assert.equal("filePath" in (args ?? {}), false, "Legacy filePath MUST NOT be sent");
		} finally {
			globalThis.fetch = origFetch;
			useCopilotStore.getState().setActiveDiff(null);
		}
	});

	it("RT-AG-11: opening/closing studios syncs activeSurfaceSnapshot into useAppStore and getCurrentCopilotUiContext", () => {
		useModalOrchestratorStore.getState().closeAll();
		assert.equal(useAppStore.getState().activeSurfaceSnapshot, null);

		useModalOrchestratorStore.getState().open({
			kind: "cashbox",
			patientId: "pat-surf-1",
			invoiceId: "inv-surf-99",
		});

		const snap = useAppStore.getState().activeSurfaceSnapshot;
		assert.equal(snap?.studioKind, "cashbox");
		assert.equal(snap?.entityId, "inv-surf-99");
		assert.equal(snap?.entityType, "invoice");

		const uiCtx = getCurrentCopilotUiContext();
		assert.equal(uiCtx.activeSurfaceSnapshot?.studioKind, "cashbox");
		assert.equal(uiCtx.activeSurfaceSnapshot?.entityId, "inv-surf-99");

		const studioCtx = resolveStudioContextSnapshot({});
		assert.equal(studioCtx.activeSurfaceSnapshot?.studioKind, "cashbox");

		useModalOrchestratorStore.getState().closeAll();
		assert.equal(useAppStore.getState().activeSurfaceSnapshot, null);
	});
});
