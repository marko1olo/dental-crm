/**
 * copilotUiActionExecutor.ts — Canonical executor for live CRM UI navigation commands
 * and reactive store / React Query / clinicEventBus synchronization after Copilot tool calls.
 *
 * Guarantees zero manual F5 after agent mutations or navigation actions.
 */

import { denteQueryClient } from "../../lib/queryClient";
import { emitClinicEvent, navigateToStudio, onClinicEvent } from "../../lib/clinicEventBus";
import { navigateClinicHash } from "../../router/hashRouteBus";
import { useAppStore } from "../../store/appStore";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";
import { usePatientStore } from "../../store/patientStore";
import { useVisitStore } from "../../store/visitStore";
import { isAppView, type AppView } from "../../utils/routeUtils";
import type { PrimaryWorkspaceView } from "@dental/shared";
import { isPlainRecord, readOptionalStringProp } from "../../utils/typeGuards";
import { clientLogger } from "../../services/logging/clientLogger";
import { syncVisitStoreWithAction } from "./actionConfirm/actionConfirmStoreSync";

let copilotUiSyncBridgeRegistered = false;

/**
 * Registers global subscribers for clinicEventBus refresh/navigation events emitted by
 * Copilot tool side effects so zero events are dropped without subscribers (RT-AG-02).
 */
export function ensureCopilotUiSyncBridgeRegistered(): void {
	if (copilotUiSyncBridgeRegistered) return;
	copilotUiSyncBridgeRegistered = true;

	onClinicEvent("soft-refresh", (detail) => {
		const rec = isPlainRecord(detail) ? detail : undefined;
		const source = typeof rec?.source === "string" ? rec.source.toLowerCase() : "";
		void denteQueryClient.invalidateQueries({ queryKey: ["dashboard"] });
		if (source.includes("billing") || source.includes("cashbox") || source.includes("payment")) {
			void denteQueryClient.invalidateQueries({ queryKey: ["invoices"] });
			void denteQueryClient.invalidateQueries({ queryKey: ["cashbox"] });
		}
		if (source.includes("document") || source.includes("consent")) {
			void denteQueryClient.invalidateQueries({ queryKey: ["documents"] });
			void denteQueryClient.invalidateQueries({ queryKey: ["documents-studio-patient"] });
		}
		if (source.includes("sanpin") || source.includes("inventory")) {
			void denteQueryClient.invalidateQueries({ queryKey: ["sanpin"] });
			void denteQueryClient.invalidateQueries({ queryKey: ["inventory"] });
		}
		if (source.includes("comms")) {
			void denteQueryClient.invalidateQueries({ queryKey: ["communications"] });
		}
		if (source.includes("lead")) {
			void denteQueryClient.invalidateQueries({ queryKey: ["leads"] });
			void denteQueryClient.invalidateQueries({ queryKey: ["appointments"] });
		}
		if (source.includes("settings") || source.includes("catalog")) {
			void denteQueryClient.invalidateQueries({ queryKey: ["clinicSettings"] });
			void denteQueryClient.invalidateQueries({ queryKey: ["services"] });
		}
		if (source.includes("staff") || source.includes("analytics")) {
			void denteQueryClient.invalidateQueries({ queryKey: ["staff"] });
			void denteQueryClient.invalidateQueries({ queryKey: ["analytics"] });
		}
	});

	onClinicEvent("patient:updated", (detail) => {
		const rec = isPlainRecord(detail) ? detail : undefined;
		const pid = typeof rec?.patientId === "string" ? rec.patientId : undefined;
		void denteQueryClient.invalidateQueries({ queryKey: ["patients"] });
		void denteQueryClient.invalidateQueries({ queryKey: ["dashboard"] });
		if (pid) {
			void denteQueryClient.invalidateQueries({ queryKey: ["patient", pid] });
			void denteQueryClient.invalidateQueries({ queryKey: ["documents-studio-patient", pid] });
		}
	});

	onClinicEvent("emk:updated", (detail) => {
		const rec = isPlainRecord(detail) ? detail : undefined;
		const pid = typeof rec?.patientId === "string" ? rec.patientId : undefined;
		void denteQueryClient.invalidateQueries({ queryKey: ["visits"] });
		void denteQueryClient.invalidateQueries({ queryKey: ["odontogram"] });
		void denteQueryClient.invalidateQueries({ queryKey: ["documents"] });
		if (pid) {
			void denteQueryClient.invalidateQueries({ queryKey: ["patient", pid] });
			void denteQueryClient.invalidateQueries({ queryKey: ["odontogram", pid] });
			void denteQueryClient.invalidateQueries({ queryKey: ["clinicalNotes", pid] });
			void denteQueryClient.invalidateQueries({ queryKey: ["documents-studio-patient", pid] });
		} else {
			void denteQueryClient.invalidateQueries({ queryKey: ["documents-studio-patient"] });
		}
	});

	onClinicEvent("billing:refresh", (detail) => {
		const rec = isPlainRecord(detail) ? detail : undefined;
		const pid = typeof rec?.patientId === "string" ? rec.patientId : undefined;
		void denteQueryClient.invalidateQueries({ queryKey: ["invoices"] });
		void denteQueryClient.invalidateQueries({ queryKey: ["cashbox"] });
		void denteQueryClient.invalidateQueries({ queryKey: ["billing"] });
		if (pid) {
			void denteQueryClient.invalidateQueries({ queryKey: ["patient", pid] });
		}
	});

	onClinicEvent("desktop:new-appointment", (detail) => {
		const rec = isPlainRecord(detail) ? detail : undefined;
		const pid = typeof rec?.patientId === "string" ? rec.patientId : undefined;
		const date = typeof rec?.date === "string" ? rec.date : undefined;
		navigateToStudio({
			kind: "quick_booking",
			...(pid ? { patientId: pid } : {}),
			...(date ? { slotIso: `${date}T10:00:00` } : {}),
		});
	});

	onClinicEvent("clinical:open-radiology-viewer", (detail) => {
		const rec = isPlainRecord(detail) ? detail : undefined;
		const pid = typeof rec?.patientId === "string" ? rec.patientId : undefined;
		useModalOrchestratorStore.getState().open({
			kind: "cbct_direct",
			...(pid ? { patientId: pid } : {}),
		});
	});
}

ensureCopilotUiSyncBridgeRegistered();

export interface CopilotToolSideEffectInput {
	readonly toolName: string;
	readonly args?: Record<string, unknown> | undefined;
	readonly result?: unknown;
	readonly ok?: boolean | undefined;
}

export interface CopilotToolSideEffectOutcome {
	readonly navigatedView?: string | undefined;
	readonly selectedPatientId?: string | undefined;
	readonly selectedTooth?: number | undefined;
	readonly openedSurface?: string | undefined;
	readonly invalidatedKeys: readonly string[];
	readonly emittedEvents: readonly string[];
}

const WORKSPACE_VIEW_ALIAS: Readonly<Record<AppView, PrimaryWorkspaceView>> = {
	shift: "shift",
	schedule: "schedule",
	patients: "patients",
	pipeline: "treatment_plans",
	imaging: "imaging",
	visit: "visit",
	documents: "documents",
	finance: "finance",
	analytics: "analytics",
	communications: "communications",
	inventory: "warehouse",
	lab: "lab",
	scanner: "warehouse",
	leads: "leads",
	settings: "settings",
	marketing: "analytics",
};

function readOptionalToothNumber(raw: unknown): number | undefined {
	if (typeof raw === "number" && Number.isInteger(raw)) {
		if ((raw >= 11 && raw <= 48) || (raw >= 51 && raw <= 85)) return raw;
	}
	if (typeof raw === "string") {
		const parsed = Number.parseInt(raw.trim(), 10);
		if (Number.isInteger(parsed) && ((parsed >= 11 && parsed <= 48) || (parsed >= 51 && parsed <= 85))) {
			return parsed;
		}
	}
	return undefined;
}

function invalidateKeys(keys: readonly string[], tracker: string[]): void {
	for (const key of keys) {
		tracker.push(key);
		void denteQueryClient.invalidateQueries({ queryKey: [key] });
	}
}

function invalidatePatientScopedKeys(patientId: string, tracker: string[]): void {
	const scoped: ReadonlyArray<readonly [string, string]> = [
		["patient", patientId],
		["odontogram", patientId],
		["treatment-plans", patientId],
		["clinicalNotes", patientId],
		["documents-studio-patient", patientId],
	];
	for (const [prefix, id] of scoped) {
		tracker.push(`${prefix}:${id}`);
		void denteQueryClient.invalidateQueries({ queryKey: [prefix, id] });
	}
}

function executeNavigateCrmUiAction(
	resultRec: Record<string, unknown>,
	invalidatedKeys: string[],
	emittedEvents: string[],
): Partial<CopilotToolSideEffectOutcome> {
	const appStore = useAppStore.getState();
	const patientStore = usePatientStore.getState();
	const visitStore = useVisitStore.getState();

	const rawTargetView = readOptionalStringProp(resultRec, "targetView");
	const patientId = readOptionalStringProp(resultRec, "patientId");
	const patientName = readOptionalStringProp(resultRec, "patientName");
	const subTab = readOptionalStringProp(resultRec, "subTab");
	const openSurface = readOptionalStringProp(resultRec, "openSurface");
	const articleSlug = readOptionalStringProp(resultRec, "articleSlug");
	const initialTab = readOptionalStringProp(resultRec, "initialTab") ?? subTab;
	const scheduleDate = readOptionalStringProp(resultRec, "scheduleDate");
	const toothNumber = readOptionalToothNumber(resultRec.toothNumber);

	let navigatedView: string | undefined;
	let selectedPatientId: string | undefined;
	let openedSurface: string | undefined;

	if (patientId) {
		selectedPatientId = patientId;
		if (patientStore.selectedPatientId !== patientId) {
			patientStore.setSelectedPatientId(patientId);
		}
		if (appStore.activePatientId !== patientId) {
			appStore.setActivePatientId(patientId);
		}
		emitClinicEvent("patient:select", {
			patientId,
			...(patientName ? { patientName } : {}),
		});
		emittedEvents.push("patient:select");
	}

	if (toothNumber !== undefined) {
		appStore.setActiveTooth(toothNumber);
		visitStore.setActiveToothNumber(toothNumber);
		emitClinicEvent("odontogram:select-tooth", { toothNumber, patientId: patientId ?? appStore.activePatientId });
		emittedEvents.push("odontogram:select-tooth");
	}

	if (rawTargetView && isAppView(rawTargetView)) {
		navigatedView = rawTargetView;
		appStore.setCurrentView(rawTargetView);
		if (rawTargetView === "settings" && subTab) {
			appStore.setSettingsTab(subTab);
		}
		const effectiveSubTab =
			subTab ??
			(rawTargetView === "marketing"
				? "marketing_view"
				: rawTargetView === "scanner"
					? "sterilization"
					: undefined);
		navigateClinicHash({
			view: rawTargetView,
			...(effectiveSubTab ? { subTab: effectiveSubTab } : {}),
			...(patientId ? { patientId } : {}),
			...(scheduleDate ? { date: scheduleDate } : {}),
		});
		emitClinicEvent("workspace:navigate", {
			view: WORKSPACE_VIEW_ALIAS[rawTargetView],
			...(effectiveSubTab ? { subTab: effectiveSubTab } : {}),
			...(patientId ? { entityId: patientId } : {}),
		});
		emittedEvents.push("workspace:navigate");
	}

	if (scheduleDate) {
		emitClinicEvent("schedule:date-change", { date: scheduleDate });
		emittedEvents.push("schedule:date-change");
	}

	if (openSurface) {
		openedSurface = openSurface;
		const resolvedSurfacePatientId = patientId ?? appStore.activePatientId ?? undefined;
		switch (openSurface) {
			case "patient_card":
			case "patient_card_modal":
				navigateToStudio({
					kind: "patient_card",
					mode: resolvedSurfacePatientId ? "edit" : "create",
					...(resolvedSurfacePatientId ? { patientId: resolvedSurfacePatientId } : {}),
				});
				emittedEvents.push("studio:open:patient_card");
				break;
			case "cashbox":
				navigateToStudio({
					kind: "cashbox",
					...(resolvedSurfacePatientId ? { patientId: resolvedSurfacePatientId } : {}),
				});
				emitClinicEvent("cashbox:open", { patientId: resolvedSurfacePatientId });
				emittedEvents.push("studio:open:cashbox", "cashbox:open");
				break;
			case "cbct_viewer":
			case "radiology_viewer":
				useModalOrchestratorStore.getState().open({
					kind: "cbct_direct",
					...(resolvedSurfacePatientId ? { patientId: resolvedSurfacePatientId } : {}),
				});
				emittedEvents.push("studio:open:cbct_direct");
				break;
			case "voice_stenographer":
			case "voice":
				emitClinicEvent("voice:open", undefined);
				emittedEvents.push("voice:open");
				break;
			case "new_appointment":
				navigateToStudio({
					kind: "quick_booking",
					...(resolvedSurfacePatientId ? { patientId: resolvedSurfacePatientId } : {}),
					...(scheduleDate ? { slotIso: `${scheduleDate}T10:00:00` } : {}),
				});
				emittedEvents.push("studio:open:quick_booking");
				break;
			case "knowledge_base":
				navigateToStudio({
					kind: "knowledge_base",
					...(articleSlug || initialTab ? { initialTab: articleSlug ?? initialTab } : {}),
				});
				emittedEvents.push("studio:open:knowledge_base");
				break;
			case "sanpin": {
				const sanpinTab =
					initialTab === "autoclave" || initialTab === "kraft" || initialTab === "cleaning"
						? initialTab
						: undefined;
				navigateToStudio({
					kind: "sanpin",
					...(sanpinTab ? { initialTab: sanpinTab } : {}),
				});
				emittedEvents.push("studio:open:sanpin");
				break;
			}
			case "telephony":
				navigateToStudio({ kind: "telephony" });
				emittedEvents.push("studio:open:telephony");
				break;
			case "egisz_remd":
				useModalOrchestratorStore.getState().open({
					kind: "egisz_remd",
					...(initialTab ? { initialTab } : {}),
				});
				emittedEvents.push("studio:open:egisz_remd");
				break;
			case "documents_studio":
				navigateToStudio({
					kind: "consents",
					...(resolvedSurfacePatientId ? { patientId: resolvedSurfacePatientId } : {}),
					...(initialTab ? { docId: initialTab } : {}),
				});
				emittedEvents.push("studio:open:documents_studio");
				break;
			case "lab_order":
				useModalOrchestratorStore.getState().open({
					kind: "lab_order",
					payload: {
						...(resolvedSurfacePatientId ? { patientId: resolvedSurfacePatientId } : {}),
						...(initialTab ? { initialTab } : {}),
					},
				});
				emittedEvents.push("studio:open:lab_order");
				break;
			default:
				break;
		}
	}

	const refreshQueries = Array.isArray(resultRec.refreshQueries)
		? resultRec.refreshQueries.filter((k): k is string => typeof k === "string" && k.trim().length > 0)
		: [];
	if (refreshQueries.length > 0) {
		invalidateKeys(refreshQueries, invalidatedKeys);
		if (refreshQueries.includes("appointments")) {
			emitClinicEvent("schedule:refresh", undefined);
			emittedEvents.push("schedule:refresh");
		}
		if (refreshQueries.includes("invoices")) {
			emitClinicEvent("invoices:updated", undefined);
			emittedEvents.push("invoices:updated");
		}
		if (refreshQueries.includes("inventory")) {
			emitClinicEvent("inventory:reload", undefined);
			emittedEvents.push("inventory:reload");
		}
		if (refreshQueries.includes("labOrders")) {
			emitClinicEvent("labOrder:updated", undefined);
			emittedEvents.push("labOrder:updated");
		}
	}

	return {
		navigatedView,
		selectedPatientId,
		selectedTooth: toothNumber,
		openedSurface,
	};
}

/**
 * Executes client-side UI navigation and reactive store/cache invalidation
 * for completed Copilot tool calls. Safe in Node/Vitest (zero hard window assumptions).
 */
export function executeCopilotToolSideEffects(
	input: CopilotToolSideEffectInput,
): CopilotToolSideEffectOutcome {
	const invalidatedKeys: string[] = [];
	const emittedEvents: string[] = [];

	if (input.ok === false) {
		return { invalidatedKeys, emittedEvents };
	}

	const toolName = input.toolName.trim().toLowerCase();
	const args = input.args ?? {};
	const resultRec = isPlainRecord(input.result) ? input.result : null;

	// Guard: do not fire mutation side effects on 2-phase confirmation prompts or explicit failures
	if (resultRec && (resultRec.success === false || resultRec.confirmationRequired === true || resultRec.requiresConfirmation === true)) {
		return { invalidatedKeys, emittedEvents };
	}

	try {
		if (
			toolName === "navigate_crm_ui" ||
			(resultRec && resultRec.uiAction === "navigate_crm_ui")
		) {
			if (resultRec) {
				const navOutcome = executeNavigateCrmUiAction(resultRec, invalidatedKeys, emittedEvents);
				return {
					...navOutcome,
					invalidatedKeys,
					emittedEvents,
				};
			}
			return { invalidatedKeys, emittedEvents };
		}

		const activePatientId =
			readOptionalStringProp(args, "patientId") ??
			(resultRec ? readOptionalStringProp(resultRec, "patientId") : undefined) ??
			usePatientStore.getState().selectedPatientId ??
			useAppStore.getState().activePatientId ??
			undefined;

		if (toolName === "update_tooth_status") {
			const mergedArgs: Record<string, unknown> = { ...args, ...(resultRec ?? {}) };
			syncVisitStoreWithAction(toolName, mergedArgs);
			const tooth = readOptionalToothNumber(mergedArgs.toothNumber ?? mergedArgs.tooth);
			const status =
				readOptionalStringProp(mergedArgs, "newState") ??
				readOptionalStringProp(mergedArgs, "state") ??
				readOptionalStringProp(mergedArgs, "status");
			if (tooth !== undefined) {
				useAppStore.getState().setActiveTooth(tooth);
				useVisitStore.getState().setActiveToothNumber(tooth);
			}
			emitClinicEvent("odontogram:update", {
				patientId: activePatientId,
				...(tooth !== undefined ? { toothNumber: tooth } : {}),
				...(status ? { status } : {}),
			});
			emittedEvents.push("odontogram:update");
			invalidateKeys(["patients", "visits"], invalidatedKeys);
			if (activePatientId) invalidatePatientScopedKeys(activePatientId, invalidatedKeys);
		} else if (
			toolName === "create_appointment" ||
			toolName === "update_appointment_status_or_reschedule"
		) {
			emitClinicEvent("schedule:refresh", { patientId: activePatientId });
			emitClinicEvent("schedule:appointment-status-updated", { patientId: activePatientId });
			emittedEvents.push("schedule:refresh", "schedule:appointment-status-updated");
			invalidateKeys(["appointments", "visits"], invalidatedKeys);
			if (activePatientId) invalidatePatientScopedKeys(activePatientId, invalidatedKeys);
		} else if (toolName === "create_invoice_draft") {
			emitClinicEvent("invoices:updated", { patientId: activePatientId });
			emitClinicEvent("billing:refresh", { patientId: activePatientId });
			emittedEvents.push("invoices:updated", "billing:refresh");
			invalidateKeys(["invoices", "patients"], invalidatedKeys);
			if (activePatientId) invalidatePatientScopedKeys(activePatientId, invalidatedKeys);
		} else if (
			toolName === "record_treatment" ||
			toolName === "generate_clinical_protocol_entry" ||
			toolName === "generate_clinical_protocol"
		) {
			const mergedArgs: Record<string, unknown> = { ...args, ...(resultRec ?? {}) };
			syncVisitStoreWithAction(toolName, mergedArgs);
			emitClinicEvent("visit:updated", { patientId: activePatientId });
			emittedEvents.push("visit:updated");
			invalidateKeys(["visits", "patients"], invalidatedKeys);
			if (activePatientId) invalidatePatientScopedKeys(activePatientId, invalidatedKeys);
		} else if (toolName === "create_clinic_follow_up_task") {
			emitClinicEvent("soft-refresh", { source: "copilot_task", patientId: activePatientId });
			emittedEvents.push("soft-refresh");
			invalidateKeys(["patients"], invalidatedKeys);
		} else if (toolName === "configure_clinic_setup" || toolName === "import_clinic_data_file") {
			emitClinicEvent("soft-refresh", { source: toolName });
			emittedEvents.push("soft-refresh");
			invalidateKeys(["patients", "appointments"], invalidatedKeys);
		} else if (toolName === "manage_patient") {
			const action = readOptionalStringProp(args, "action") ?? "";
			if (action === "create" || action === "update" || action === "merge_duplicates" || action === "link_family" || action === "convert_lead") {
				emitClinicEvent("patient:updated", { patientId: activePatientId });
				emittedEvents.push("patient:updated");
				invalidateKeys(["patients"], invalidatedKeys);
				if (activePatientId) invalidatePatientScopedKeys(activePatientId, invalidatedKeys);
			}
			if (action === "link_family") {
				emitClinicEvent("family:data-changed", { patientId: activePatientId });
				emittedEvents.push("family:data-changed");
			}
			if (action === "add_waitlist" || action === "create_recall" || action === "create_lead" || action === "update_lead_status") {
				emitClinicEvent("schedule:refresh", { patientId: activePatientId });
				emitClinicEvent("soft-refresh", { source: `manage_patient:${action}` });
				emittedEvents.push("schedule:refresh", "soft-refresh");
				invalidateKeys(["appointments", "patients", "leads"], invalidatedKeys);
			}
		} else if (toolName === "manage_treatment_plans") {
			const action = readOptionalStringProp(args, "action") ?? "";
			if (action !== "list_plans" && action !== "get_plan" && action !== "list_bundles") {
				emitClinicEvent("treatment-plan:updated", { patientId: activePatientId });
				emitClinicEvent("treatment-plan:reload", { patientId: activePatientId });
				emittedEvents.push("treatment-plan:updated", "treatment-plan:reload");
				invalidateKeys(["treatment-plans", "patients"], invalidatedKeys);
				if (activePatientId) invalidatePatientScopedKeys(activePatientId, invalidatedKeys);
			}
		} else if (toolName === "crm_call") {
			const domain = (
				readOptionalStringProp(args, "domain") ??
				(resultRec ? readOptionalStringProp(resultRec, "domain") : undefined) ??
				(resultRec ? readOptionalStringProp(resultRec, "uiSyncHint") : undefined) ??
				""
			).toLowerCase();
			const action = (
				readOptionalStringProp(args, "action") ??
				(resultRec ? readOptionalStringProp(resultRec, "action") : undefined) ??
				""
			).toLowerCase();
			const nestedArgs = isPlainRecord(args.args) ? args.args : args;
			const crmPatientId =
				readOptionalStringProp(nestedArgs, "patientId") ?? activePatientId;
			const isPureReadAction =
				action.startsWith("list_") ||
				action.startsWith("get_") ||
				action === "search" ||
				action === "search_settings" ||
				action === "find_duplicates" ||
				action === "day_confirmations" ||
				action === "insurance_registry" ||
				action === "test_connection" ||
				action === "read_skill_file" ||
				action === "offload_research";

			if (!isPureReadAction && domain) {
				if (domain === "patients") {
					emitClinicEvent("patient:updated", { patientId: crmPatientId });
					emittedEvents.push("patient:updated");
					if (action === "link_family") {
						emitClinicEvent("family:data-changed", { patientId: crmPatientId });
						emittedEvents.push("family:data-changed");
					}
					invalidateKeys(["patients"], invalidatedKeys);
					if (crmPatientId) invalidatePatientScopedKeys(crmPatientId, invalidatedKeys);
				} else if (domain === "emk") {
					emitClinicEvent("visit:updated", { patientId: crmPatientId });
					emitClinicEvent("emk:updated", { patientId: crmPatientId });
					emittedEvents.push("visit:updated", "emk:updated");
					invalidateKeys(["visits", "patients"], invalidatedKeys);
					if (crmPatientId) invalidatePatientScopedKeys(crmPatientId, invalidatedKeys);
				} else if (domain === "odontogram") {
					const tooth = readOptionalToothNumber(
						nestedArgs.toothNumber ?? nestedArgs.tooth ?? resultRec?.toothNumber,
					);
					const status =
						readOptionalStringProp(nestedArgs, "state") ??
						readOptionalStringProp(nestedArgs, "status") ??
						(resultRec ? readOptionalStringProp(resultRec, "newState") : undefined);
					emitClinicEvent("odontogram:update", {
						patientId: crmPatientId,
						...(tooth !== undefined ? { toothNumber: tooth } : {}),
						...(status ? { status } : {}),
					});
					emittedEvents.push("odontogram:update");
					invalidateKeys(["patients", "visits"], invalidatedKeys);
					if (crmPatientId) invalidatePatientScopedKeys(crmPatientId, invalidatedKeys);
				} else if (domain === "schedule") {
					emitClinicEvent("schedule:refresh", { patientId: crmPatientId });
					emitClinicEvent("schedule:appointment-status-updated", { patientId: crmPatientId });
					emittedEvents.push("schedule:refresh", "schedule:appointment-status-updated");
					invalidateKeys(["appointments", "visits"], invalidatedKeys);
				} else if (domain === "plans") {
					emitClinicEvent("treatment-plan:updated", { patientId: crmPatientId });
					emitClinicEvent("treatment-plan:reload", { patientId: crmPatientId });
					emittedEvents.push("treatment-plan:updated", "treatment-plan:reload");
					invalidateKeys(["treatment-plans", "patients"], invalidatedKeys);
					if (crmPatientId) invalidatePatientScopedKeys(crmPatientId, invalidatedKeys);
				} else if (domain === "billing" || domain === "cashbox") {
					emitClinicEvent("cashbox:refresh", { patientId: crmPatientId });
					emitClinicEvent("invoices:updated", { patientId: crmPatientId });
					emitClinicEvent("billing:refresh", { patientId: crmPatientId });
					emittedEvents.push("cashbox:refresh", "invoices:updated", "billing:refresh");
					if (action === "record_payment") {
						emitClinicEvent("payment:completed", { patientId: crmPatientId });
						emittedEvents.push("payment:completed");
					}
					invalidateKeys(["invoices", "cashbox", "patients"], invalidatedKeys);
					if (crmPatientId) invalidatePatientScopedKeys(crmPatientId, invalidatedKeys);
				} else if (domain === "documents") {
					emitClinicEvent("emk:updated", { patientId: crmPatientId });
					emittedEvents.push("emk:updated");
					invalidateKeys(["documents", "documents-studio-patient", "patients"], invalidatedKeys);
					if (crmPatientId) invalidatePatientScopedKeys(crmPatientId, invalidatedKeys);
				} else if (domain === "inventory") {
					emitClinicEvent("inventory:reload", undefined);
					emitClinicEvent("inventory:updated", undefined);
					emittedEvents.push("inventory:reload", "inventory:updated");
					invalidateKeys(["inventory"], invalidatedKeys);
				} else if (domain === "lab") {
					emitClinicEvent("labOrder:updated", { patientId: crmPatientId });
					emittedEvents.push("labOrder:updated");
					invalidateKeys(["labOrders"], invalidatedKeys);
				} else if (domain === "sanpin") {
					emitClinicEvent("soft-refresh", { source: `crm_call:sanpin:${action}` });
					emittedEvents.push("soft-refresh");
					invalidateKeys(["sanpin", "inventory"], invalidatedKeys);
				} else if (domain === "comms") {
					emitClinicEvent("soft-refresh", { source: `crm_call:comms:${action}` });
					emittedEvents.push("soft-refresh");
					invalidateKeys(["communications"], invalidatedKeys);
				} else if (domain === "leads") {
					emitClinicEvent("schedule:refresh", { patientId: crmPatientId });
					emitClinicEvent("soft-refresh", { source: `crm_call:leads:${action}` });
					emittedEvents.push("schedule:refresh", "soft-refresh");
					invalidateKeys(["leads", "patients", "appointments"], invalidatedKeys);
				} else if (domain === "imaging") {
					emitClinicEvent("radiology:xray-updated", { patientId: crmPatientId });
					emittedEvents.push("radiology:xray-updated");
					invalidateKeys(["imaging", "patients"], invalidatedKeys);
				} else if (domain === "specialties") {
					if (action.includes("perio")) {
						emitClinicEvent("perio:snapshot-saved", { patientId: crmPatientId });
						emittedEvents.push("perio:snapshot-saved");
					}
					emitClinicEvent("visit:updated", { patientId: crmPatientId });
					emittedEvents.push("visit:updated");
					invalidateKeys(["periodontogram", "visits", "patients"], invalidatedKeys);
					if (crmPatientId) invalidatePatientScopedKeys(crmPatientId, invalidatedKeys);
				} else if (domain === "staff_payroll") {
					emitClinicEvent("soft-refresh", { source: `crm_call:staff_payroll:${action}` });
					emittedEvents.push("soft-refresh");
					invalidateKeys(["staff", "payroll", "settings", "staffChat"], invalidatedKeys);
				} else if (domain === "settings_ops") {
					emitClinicEvent("soft-refresh", { source: `crm_call:settings_ops:${action}` });
					emittedEvents.push("soft-refresh");
					invalidateKeys(["settings", "pricelist", "documents", "loyalty", "dashboard"], invalidatedKeys);
				}
			}
		} else if (
			toolName === "apply_clinic_settings_batch" ||
			toolName === "rollback_clinic_settings_batch"
		) {
			emitClinicEvent("soft-refresh", { source: toolName });
			emittedEvents.push("soft-refresh");
			invalidateKeys(["settings", "dashboard", "pricelist"], invalidatedKeys);
		} else if (toolName === "manage_pricelist_ui_and_templates_tool") {
			const action = readOptionalStringProp(args, "action") ?? "";
			if (action !== "list_services" && action !== "list_document_templates") {
				emitClinicEvent("soft-refresh", { source: toolName });
				emittedEvents.push("soft-refresh");
				invalidateKeys(["pricelist", "documents", "settings"], invalidatedKeys);
			}
		} else if (toolName === "manage_loyalty_abonements_tool") {
			const action = readOptionalStringProp(args, "action") ?? "";
			if (action !== "summary_abonements") {
				emitClinicEvent("soft-refresh", { source: toolName });
				emittedEvents.push("soft-refresh");
				invalidateKeys(["loyalty", "settings", "patients"], invalidatedKeys);
			}
		} else if (toolName === "manage_autopilot_sequences_tool") {
			const action = readOptionalStringProp(args, "action") ?? "";
			if (action !== "list_sequences") {
				emitClinicEvent("soft-refresh", { source: toolName });
				emittedEvents.push("soft-refresh");
				invalidateKeys(["communications", "settings"], invalidatedKeys);
			}
		} else if (toolName === "manage_staff_and_rbac_tool") {
			const action = readOptionalStringProp(args, "action") ?? "";
			if (action !== "list_staff") {
				emitClinicEvent("soft-refresh", { source: toolName });
				emittedEvents.push("soft-refresh");
				invalidateKeys(["staff", "payroll", "settings"], invalidatedKeys);
			}
		} else if (toolName === "mobile_ops") {
			const clientAction =
				readOptionalStringProp(args, "action") ??
				(resultRec ? readOptionalStringProp(resultRec, "clientAction") : undefined);
			if (clientAction === "start_voice") {
				emitClinicEvent("voice:open", undefined);
				emittedEvents.push("voice:open");
			} else if (clientAction === "capture_photo") {
				emitClinicEvent("radiology:xray-updated", { patientId: activePatientId });
				emittedEvents.push("radiology:xray-updated");
				invalidateKeys(["imaging", "patients"], invalidatedKeys);
			} else if (clientAction) {
				emitClinicEvent("soft-refresh", { source: `mobile_ops:${clientAction}` });
				emittedEvents.push("soft-refresh");
			}
		} else if (toolName === "manage_billing_and_cashbox") {
			const action = readOptionalStringProp(args, "action") ?? "";
			if (
				action === "open_shift" ||
				action === "close_shift" ||
				action === "record_payment" ||
				action === "refund_payment" ||
				action === "record_expense" ||
				action === "apply_discount" ||
				action === "issue_invoice"
			) {
				emitClinicEvent("cashbox:refresh", { patientId: activePatientId });
				emitClinicEvent("invoices:updated", { patientId: activePatientId });
				emitClinicEvent("billing:refresh", { patientId: activePatientId });
				emittedEvents.push("cashbox:refresh", "invoices:updated", "billing:refresh");
				if (action === "record_payment") {
					emitClinicEvent("payment:completed", { patientId: activePatientId });
					emittedEvents.push("payment:completed");
				}
				invalidateKeys(["invoices", "cashbox", "patients"], invalidatedKeys);
				if (activePatientId) invalidatePatientScopedKeys(activePatientId, invalidatedKeys);
			}
		} else if (toolName === "manage_documents_and_consents") {
			const action = readOptionalStringProp(args, "action") ?? "";
			if (action === "create_document" || action === "issue_document" || action === "create_warranty_passport") {
				emitClinicEvent("emk:updated", { patientId: activePatientId });
				emittedEvents.push("emk:updated");
				invalidateKeys(["documents", "patients"], invalidatedKeys);
				if (activePatientId) invalidatePatientScopedKeys(activePatientId, invalidatedKeys);
			}
		} else if (toolName === "manage_inventory_and_lab") {
			const action = readOptionalStringProp(args, "action") ?? "";
			if (action === "receive_batch" || action === "writeoff_bom_batch" || action === "create_purchase_order") {
				emitClinicEvent("inventory:reload", undefined);
				emitClinicEvent("inventory:updated", undefined);
				emittedEvents.push("inventory:reload", "inventory:updated");
				invalidateKeys(["inventory"], invalidatedKeys);
			} else if (action === "create_lab_order" || action === "update_lab_order_status" || action === "cancel_lab_order") {
				emitClinicEvent("labOrder:updated", { patientId: activePatientId });
				emittedEvents.push("labOrder:updated");
				invalidateKeys(["labOrders"], invalidatedKeys);
			} else if (action === "log_autoclave_batch" || action === "log_pso_batch") {
				emitClinicEvent("soft-refresh", { source: `manage_inventory_and_lab:${action}` });
				emittedEvents.push("soft-refresh");
				invalidateKeys(["sanpin", "inventory"], invalidatedKeys);
			}
		} else if (toolName === "manage_clinical_specialties") {
			const action = readOptionalStringProp(args, "action") ?? "";
			if (action === "create_perio_snapshot" || action === "record_perio_measurement" || action === "close_perio_snapshot") {
				emitClinicEvent("perio:snapshot-saved", { patientId: activePatientId });
				emittedEvents.push("perio:snapshot-saved");
				invalidateKeys(["periodontogram", "visits"], invalidatedKeys);
			} else if (action === "create_ortho_course" || action === "create_implant_passport" || action === "save_visit_diary") {
				emitClinicEvent("visit:updated", { patientId: activePatientId });
				emitClinicEvent("emk:updated", { patientId: activePatientId });
				emittedEvents.push("visit:updated", "emk:updated");
				invalidateKeys(["visits", "patients"], invalidatedKeys);
				if (activePatientId) invalidatePatientScopedKeys(activePatientId, invalidatedKeys);
			}
		} else if (toolName === "manage_staff_and_analytics") {
			const action = readOptionalStringProp(args, "action") ?? "";
			if (action === "send_staff_chat_message") {
				emitClinicEvent("soft-refresh", { source: "staff_chat" });
				emittedEvents.push("soft-refresh");
				invalidateKeys(["staffChat"], invalidatedKeys);
			}
		} else if (toolName === "manage_communications") {
			const action = readOptionalStringProp(args, "action") ?? "";
			if (action === "bind_unmatched_imaging") {
				emitClinicEvent("radiology:xray-updated", { patientId: activePatientId });
				emittedEvents.push("radiology:xray-updated");
				invalidateKeys(["imaging", "patients"], invalidatedKeys);
			} else if (action === "upsert_template" || action === "queue_message" || action === "create_campaign") {
				emitClinicEvent("soft-refresh", { source: `manage_communications:${action}` });
				emittedEvents.push("soft-refresh");
				invalidateKeys(["communications"], invalidatedKeys);
			}
		} else if (toolName === "manage_clinic_settings_and_catalog") {
			const action = readOptionalStringProp(args, "action") ?? "";
			if (action === "upsert_service" || action === "update_service_price" || action === "update_clinic_capabilities" || action === "update_discount_rules") {
				emitClinicEvent("soft-refresh", { source: `manage_clinic_settings_and_catalog:${action}` });
				emittedEvents.push("soft-refresh");
				invalidateKeys(["settings", "pricelist", "dashboard"], invalidatedKeys);
			}
		}
	} catch (err) {
		clientLogger.warn("[copilotUiActionExecutor] Side effect sync failed", err, { toolName });
	}

	return { invalidatedKeys, emittedEvents };
}
