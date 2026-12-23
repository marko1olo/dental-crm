import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { denteQueryClient } from "../../../lib/queryClient";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { executeCopilotToolSideEffects } from "../copilotUiActionExecutor";
import {
	executePrimaryProposalAction,
	processCopilotSseEvent,
	type SseProcessState,
} from "../studio/copilotStudioStreamHelpers";

describe("Copilot crm_call UI sync, ConfigDiffPreviewCard, navigation subTabs, confirmAction & SSE undoBatchId", () => {
	it("opens ConfigDiffPreviewCard when crm_call invokes settings_ops.apply_batch", () => {
		const state: SseProcessState = {
			accumulatedText: "",
			accumulatedThought: "",
			resolvedServerSessionId: "",
		};
		const patches = [{ key: "clinic.name", value: "Клиника Новая" }];

		processCopilotSseEvent({
			event: "confirmation_required",
			data: {
				type: "confirmation_required",
				callId: "call-cfg-1",
				tool: "crm_call",
				domain: "settings_ops",
				action: "apply_batch",
				args: {
					domain: "settings_ops",
					action: "apply_batch",
					args: { patches, reason: "Обновление названия клиники" },
				},
				descriptionRu: "Применить пакет настроек клиники",
			},
			state,
			assistantMsgId: "msg-1",
			setActiveToolName: () => {},
			setCurrentThought: () => {},
			setActiveDiff: () => {},
			addToolLog: () => {},
			setAndTrackMessages: () => {},
			defaultToolName: "update_tooth_status",
		});

		assert.ok(state.pendingConfigDiff);
		assert.deepEqual(state.pendingConfigDiff.patches, patches);
		assert.equal(state.pendingConfigDiff.reason, "Обновление названия клиники");
		assert.equal(state.pendingAction, undefined);
	});

	it("emits onUndoBatchDetected and onPlanUpdated when SSE done event carries undoBatchId + plan", () => {
		const detectedBatches: Array<{ undoBatchId: string; summaryRu: string }> = [];
		const detectedPlans: unknown[] = [];
		const state: SseProcessState = {
			accumulatedText: "",
			accumulatedThought: "",
			resolvedServerSessionId: "",
		};
		const batchUuid = "01945000-0000-7000-8000-000000000777";
		processCopilotSseEvent({
			event: "done",
			data: {
				type: "done",
				text: "Зуб 36 обновлён.",
				undoBatchId: batchUuid,
				plan: { taskId: "t1", goal: "План", items: [{ id: "1", title: "Шаг", status: "pending" }] },
			},
			state,
			assistantMsgId: "msg-2",
			setActiveToolName: () => {},
			setCurrentThought: () => {},
			setActiveDiff: () => {},
			addToolLog: () => {},
			onUndoBatchDetected: (b) => detectedBatches.push(b),
			onPlanUpdated: (p) => detectedPlans.push(p),
			setAndTrackMessages: () => {},
			defaultToolName: "update_tooth_status",
		});

		assert.equal(state.undoBatchId, batchUuid);
		assert.equal(detectedBatches.length, 1);
		assert.equal(detectedBatches[0]?.undoBatchId, batchUuid);
		assert.equal(detectedPlans.length, 1);
	});

	it("maps marketing and scanner navigation to canonical view + subTab", () => {
		const navEvents: Array<Record<string, unknown>> = [];
		const unsub = onClinicEvent("workspace:navigate", (payload) => {
			if (payload && typeof payload === "object") {
				navEvents.push(Object.fromEntries(Object.entries(payload)));
			}
		});

		try {
			executeCopilotToolSideEffects({
				toolName: "navigate_crm_ui",
				result: { uiAction: "navigate_crm_ui", targetView: "marketing" },
				ok: true,
			});
			executeCopilotToolSideEffects({
				toolName: "navigate_crm_ui",
				result: { uiAction: "navigate_crm_ui", targetView: "scanner" },
				ok: true,
			});

			assert.equal(
				navEvents.some((ev) => ev.view === "analytics" && ev.subTab === "marketing_view"),
				true,
				`Expected marketing -> analytics/marketing_view, got ${JSON.stringify(navEvents)}`,
			);
			assert.equal(
				navEvents.some((ev) => ev.view === "warehouse" && ev.subTab === "sterilization"),
				true,
				`Expected scanner -> warehouse/sterilization, got ${JSON.stringify(navEvents)}`,
			);
		} finally {
			unsub();
		}
	});

	it("invalidates React Query keys and clinic events for crm_call mutations, configuratorTools, and mobile_ops", () => {
		let invalidateCalls = 0;
		const origInvalidate = denteQueryClient.invalidateQueries.bind(denteQueryClient);
		denteQueryClient.invalidateQueries = (async () => {
			invalidateCalls += 1;
		}) as typeof denteQueryClient.invalidateQueries;

		try {
			const cashOutcome = executeCopilotToolSideEffects({
				toolName: "crm_call",
				args: { domain: "cashbox", action: "record_payment", args: { patientId: "pat-99" } },
				result: { success: true, patientId: "pat-99" },
				ok: true,
			});
			assert.equal(cashOutcome.emittedEvents.includes("payment:completed"), true);
			assert.equal(cashOutcome.invalidatedKeys.includes("cashbox"), true);

			// Pure read crm_call must not trigger redundant invalidations
			const readOutcome = executeCopilotToolSideEffects({
				toolName: "crm_call",
				args: { domain: "cashbox", action: "list_cashboxes", args: {} },
				result: { success: true },
				ok: true,
			});
			assert.equal(readOutcome.invalidatedKeys.length, 0);

			const cfgOutcome = executeCopilotToolSideEffects({
				toolName: "apply_clinic_settings_batch",
				args: { patches: [] },
				result: { success: true },
				ok: true,
			});
			assert.equal(cfgOutcome.invalidatedKeys.includes("settings"), true);

			const mobileOutcome = executeCopilotToolSideEffects({
				toolName: "mobile_ops",
				args: { action: "capture_photo", patientId: "pat-99" },
				result: { success: true, clientAction: "capture_photo" },
				ok: true,
			});
			assert.equal(mobileOutcome.emittedEvents.includes("radiology:xray-updated"), true);
			assert.ok(invalidateCalls > 0);
		} finally {
			denteQueryClient.invalidateQueries = origInvalidate;
		}
	});

	it("executePrimaryProposalAction runs UI side effects and invokes onResumeAfterConfirm without firing soap:apply-protocol for billing actions", async () => {
		let soapCalls = 0;
		let billingCalls = 0;
		const unsubSoap = onClinicEvent("soap:apply-protocol", () => {
			soapCalls += 1;
		});
		const unsubBilling = onClinicEvent("billing:refresh", () => {
			billingCalls += 1;
		});
		const resumedSummaries: string[] = [];
		const appliedIds: string[] = [];

		try {
			await executePrimaryProposalAction({
				action: {
					id: "act-bill-1",
					toolName: "crm_call",
					description: "Применить скидку 10%",
					payload: { domain: "billing", action: "apply_discount", args: { invoiceId: "inv-1" } },
				},
				messages: [],
				appliedActionIds: new Set(),
				ctxSnapshot: {
					patientId: "pat-1",
					patientName: "Иванов И.И.",
					activeView: "finance",
					activeViewLabel: "Финансы",
				},
				activeThreadId: "01945000-0000-7000-8000-000000000888",
				runtimeMode: "web_browser",
				executeConfirm: async () => ({ ok: true, result: { success: true, message: "Скидка применена" } }),
				isDemoMode: false,
				addToolLog: () => {},
				addProtocolMemory: () => {},
				setActionError: () => {},
				onSuccessApplied: (id) => appliedIds.push(id),
				onResumeAfterConfirm: (summary) => {
					resumedSummaries.push(summary);
				},
			});

			assert.deepEqual(appliedIds, ["act-bill-1"]);
			assert.equal(billingCalls, 1);
			assert.equal(soapCalls, 0);
			assert.deepEqual(resumedSummaries, ["Скидка применена"]);
		} finally {
			unsubSoap();
			unsubBilling();
		}
	});
});
