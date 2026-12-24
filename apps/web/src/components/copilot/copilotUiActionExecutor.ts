/**
 * copilotUiActionExecutor.ts — Canonical executor for live CRM UI navigation commands
 * and reactive store / React Query / clinicEventBus synchronization after Copilot tool calls.
 *
 * Guarantees zero manual F5 after agent mutations or navigation actions.
 */

import { denteQueryClient } from "../../lib/queryClient";
import { invalidateClinicDomainQueries } from "../../lib/query/clinicQueryKeys";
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
		const domains: string[] = ["dashboard"];
		if (source.includes("billing") || source.includes("cashbox") || source.includes("payment")) {
			domains.push("invoices", "cashbox", "billing");
		}
		if (source.includes("document") || source.includes("consent")) {
			domains.push("documents", "documents-studio-patient");
		}
		if (source.includes("sanpin") || source.includes("inventory")) {
			domains.push("sanpin", "inventory");
		}
		if (source.includes("comms")) {
			domains.push("communications");
		}
		if (source.includes("lead")) {
			domains.push("leads", "appointments", "schedule");
		}
		if (source.includes("settings") || source.includes("catalog")) {
			domains.push("clinicSettings", "settings", "services", "catalog");
		}
		if (source.includes("staff") || source.includes("analytics")) {
			domains.push("staff", "staffSettings", "analytics");
		}
		invalidateClinicDomainQueries(denteQueryClient, domains);
	});

	onClinicEvent("patient:updated", (detail) => {
		const rec = isPlainRecord(detail) ? detail : undefined;
		const pid = typeof rec?.patientId === "string" ? rec.patientId : undefined;
		invalidateClinicDomainQueries(
			denteQueryClient,
			["patients", "dashboard", "documents"],
			pid,
		);
	});

	onClinicEvent("emk:updated", (detail) => {
		const rec = isPlainRecord(detail) ? detail : undefined;
		const pid = typeof rec?.patientId === "string" ? rec.patientId : undefined;
		invalidateClinicDomainQueries(
			denteQueryClient,
			["visits", "odontogram", "documents", "patients", "clinicalNotes"],
			pid,
		);
	});

	onClinicEvent("billing:refresh", (detail) => {
		const rec = isPlainRecord(detail) ? detail : undefined;
		const pid = typeof rec?.patientId === "string" ? rec.patientId : undefined;
		invalidateClinicDomainQueries(
			denteQueryClient,
			["invoices", "cashbox", "billing", "patients"],
			pid,
		);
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
	}
	invalidateClinicDomainQueries(denteQueryClient, keys);
}

function invalidatePatientScopedKeys(patientId: string, tracker: string[]): void {
	const scoped: readonly string[] = [
		"patient",
		"odontogram",
		"treatment-plans",
		"clinicalNotes",
		"documents-studio-patient",
	];
	for (const prefix of scoped) {
		tracker.push(`${prefix}:${patientId}`);
	}
	invalidateClinicDomainQueries(denteQueryClient, scoped, patientId);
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

	const normalizeSettingsSubTab = (raw: string | undefined): string | undefined => {
		if (!raw) return undefined;
		const lower = raw.trim().toLowerCase();
		if (lower === "general") return "clinic";
		if (lower === "pricing") return "prices";
		return raw.trim();
	};

	if (rawTargetView === "pricelist") {
		navigatedView = "pricelist";
		appStore.setCurrentView("settings");
		appStore.setSettingsTab("prices");
		navigateClinicHash({
			view: "settings",
			subTab: "prices",
			...(patientId ? { patientId } : {}),
			...(scheduleDate ? { date: scheduleDate } : {}),
		});
		emitClinicEvent("workspace:navigate", {
			view: "pricelist",
			subTab: "prices",
			...(patientId ? { entityId: patientId } : {}),
		});
		emittedEvents.push("workspace:navigate");
	} else if (rawTargetView && isAppView(rawTargetView)) {
		navigatedView = rawTargetView;
		appStore.setCurrentView(rawTargetView);
		const normalizedSubTab =
			rawTargetView === "settings" ? normalizeSettingsSubTab(subTab) : subTab;
		if (rawTargetView === "settings" && normalizedSubTab) {
			appStore.setSettingsTab(normalizedSubTab);
		}
		const effectiveSubTab =
			normalizedSubTab ??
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
				emittedEvents.push("studio:open:cashbox");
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
			case "clinical_tasks":
				useModalOrchestratorStore.getState().open({
					kind: "clinical_tasks",
					...(resolvedSurfacePatientId ? { patientId: resolvedSurfacePatientId } : {}),
				});
				emittedEvents.push("studio:open:clinical_tasks");
				break;
			case "treatment_plan_presenter":
				useModalOrchestratorStore.getState().open({
					kind: "treatment_plan_presenter",
					...(resolvedSurfacePatientId ? { patientId: resolvedSurfacePatientId } : {}),
				});
				emittedEvents.push("studio:open:treatment_plan_presenter");
				break;
			case "emr_record":
				navigateToStudio({
					kind: "emr_record",
					...(resolvedSurfacePatientId ? { patientId: resolvedSurfacePatientId } : {}),
					...(initialTab ? { initialTab } : {}),
				});
				emittedEvents.push("studio:open:emr_record");
				break;
			case "odontogram_fullscreen":
				navigateToStudio({
					kind: "odontogram_fullscreen",
					...(resolvedSurfacePatientId ? { patientId: resolvedSurfacePatientId } : {}),
					...(toothNumber !== undefined ? { toothFdi: toothNumber } : {}),
				});
				emittedEvents.push("studio:open:odontogram_fullscreen");
				break;
			case "shift_close":
				navigateToStudio({ kind: "shift_close" });
				emittedEvents.push("studio:open:shift_close");
				break;
			case "doctor_payroll":
				navigateToStudio({ kind: "doctor_payroll" });
				emittedEvents.push("studio:open:doctor_payroll");
				break;
			case "perio":
				navigateToStudio({
					kind: "perio",
					...(resolvedSurfacePatientId ? { patientId: resolvedSurfacePatientId } : {}),
				});
				emittedEvents.push("studio:open:perio");
				break;
			case "endo":
				navigateToStudio({
					kind: "endo",
					...(resolvedSurfacePatientId ? { patientId: resolvedSurfacePatientId } : {}),
					...(toothNumber !== undefined ? { toothFdi: toothNumber } : {}),
				});
				emittedEvents.push("studio:open:endo");
				break;
			case "surgery": {
				const surgeryTab = initialTab === "protocol" || initialTab === "passport" ? initialTab : undefined;
				navigateToStudio({
					kind: "surgery",
					...(resolvedSurfacePatientId ? { patientId: resolvedSurfacePatientId } : {}),
					...(toothNumber !== undefined ? { toothFdi: toothNumber } : {}),
					...(surgeryTab ? { initialTab: surgeryTab } : {}),
				});
				emittedEvents.push("studio:open:surgery");
				break;
			}
			case "orthopedics":
				navigateToStudio({
					kind: "orthopedics",
					...(resolvedSurfacePatientId ? { patientId: resolvedSurfacePatientId } : {}),
					...(toothNumber !== undefined ? { toothFdi: toothNumber } : {}),
				});
				emittedEvents.push("studio:open:orthopedics");
				break;
			case "orthodontics": {
				let orthoTab:
					| "brackets"
					| "aligners"
					| "ipr_tad"
					| "remote_inbox"
					| "photo_trg"
					| "timelapse"
					| "stages_retention"
					| "biometrics"
					| "diary"
					| undefined;
				switch (initialTab) {
					case "brackets":
					case "aligners":
					case "ipr_tad":
					case "remote_inbox":
					case "photo_trg":
					case "timelapse":
					case "stages_retention":
					case "biometrics":
					case "diary":
						orthoTab = initialTab;
						break;
					default:
						orthoTab = undefined;
						break;
				}
				navigateToStudio({
					kind: "orthodontics",
					...(resolvedSurfacePatientId ? { patientId: resolvedSurfacePatientId } : {}),
					...(orthoTab ? { initialTab: orthoTab } : {}),
				});
				emittedEvents.push("studio:open:orthodontics");
				break;
			}
			case "pediatric": {
				const pedMode = initialTab === "dentition" || initialTab === "diploma" ? initialTab : undefined;
				navigateToStudio({
					kind: "pediatric",
					...(resolvedSurfacePatientId ? { patientId: resolvedSurfacePatientId } : {}),
					...(pedMode ? { mode: pedMode } : {}),
				});
				emittedEvents.push("studio:open:pediatric");
				break;
			}
			case "recalls":
				navigateToStudio({
					kind: "recalls",
					...(resolvedSurfacePatientId ? { patientId: resolvedSurfacePatientId } : {}),
				});
				emittedEvents.push("studio:open:recalls");
				break;
			case "warranty":
				navigateToStudio({
					kind: "warranty",
					...(resolvedSurfacePatientId ? { patientId: resolvedSurfacePatientId } : {}),
				});
				emittedEvents.push("studio:open:warranty");
				break;
			case "dms":
				navigateToStudio({
					kind: "dms",
					...(resolvedSurfacePatientId ? { patientId: resolvedSurfacePatientId } : {}),
				});
				emittedEvents.push("studio:open:dms");
				break;
			case "loyalty":
				navigateToStudio({
					kind: "loyalty",
					...(resolvedSurfacePatientId ? { patientId: resolvedSurfacePatientId } : {}),
				});
				emittedEvents.push("studio:open:loyalty");
				break;
			case "photo_protocol": {
				const photoMode =
					initialTab === "grid" || initialTab === "qr" || initialTab === "dsd" ? initialTab : undefined;
				navigateToStudio({
					kind: "photo_protocol",
					...(resolvedSurfacePatientId ? { patientId: resolvedSurfacePatientId } : {}),
					...(photoMode ? { mode: photoMode } : {}),
				});
				emittedEvents.push("studio:open:photo_protocol");
				break;
			}
			case "rvg_capture":
				navigateToStudio({
					kind: "rvg_capture",
					...(resolvedSurfacePatientId ? { patientId: resolvedSurfacePatientId } : {}),
					...(toothNumber !== undefined ? { toothFdi: toothNumber } : {}),
				});
				emittedEvents.push("studio:open:rvg_capture");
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
			invalidateKeys(["patients", "tasks", "dashboard"], invalidatedKeys);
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
					const mergedArgs: Record<string, unknown> = { ...nestedArgs, ...(resultRec ?? {}) };
					syncVisitStoreWithAction(action || "emk_diary", mergedArgs);
					emitClinicEvent("visit:updated", { patientId: crmPatientId });
					emitClinicEvent("emk:updated", { patientId: crmPatientId });
					emittedEvents.push("visit:updated", "emk:updated");
					invalidateKeys(["visits", "patients"], invalidatedKeys);
					if (crmPatientId) invalidatePatientScopedKeys(crmPatientId, invalidatedKeys);
				} else if (domain === "odontogram") {
					const mergedArgs: Record<string, unknown> = { ...nestedArgs, ...(resultRec ?? {}) };
					syncVisitStoreWithAction(action || "update_tooth_status", mergedArgs);
					const tooth = readOptionalToothNumber(
						mergedArgs.toothNumber ?? mergedArgs.tooth ?? resultRec?.toothNumber,
					);
					const status =
						readOptionalStringProp(mergedArgs, "newState") ??
						readOptionalStringProp(mergedArgs, "state") ??
						readOptionalStringProp(mergedArgs, "status");
					if (tooth !== undefined) {
						useAppStore.getState().setActiveTooth(tooth);
						useVisitStore.getState().setActiveToothNumber(tooth);
					}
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
					invalidateKeys(["communications", "tasks", "dashboard"], invalidatedKeys);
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

/**
 * Navigates from a `stepOutcome.deepLink.target` string (e.g. `"odontogram:36"`,
 * `"schedule:2026-12-26"`, `"billing"`, `"cashbox"`, `"plans"`, `"emr"`, `"imaging"`)
 * directly into the live CRM view/surface using the canonical navigation pipeline.
 */
export function executeCopilotDeepLink(
	rawTarget: string,
	context?: { readonly patientId?: string | null | undefined },
): boolean {
	const target = rawTarget.trim();
	if (!target) return false;

	const [rawPrefix, rawArg] = target.split(":");
	const prefix = (rawPrefix ?? "").trim().toLowerCase();
	const arg = (rawArg ?? "").trim();
	const resolvedPatientId =
		context?.patientId ??
		usePatientStore.getState().selectedPatientId ??
		useAppStore.getState().activePatientId ??
		undefined;

	const navPayload: Record<string, unknown> = {
		...(resolvedPatientId ? { patientId: resolvedPatientId } : {}),
	};

	switch (prefix) {
		case "odontogram": {
			const tooth = readOptionalToothNumber(arg);
			navPayload.targetView = "visit";
			if (tooth !== undefined) {
				navPayload.toothNumber = tooth;
			}
			break;
		}
		case "schedule": {
			navPayload.targetView = "schedule";
			if (/^\d{4}-\d{2}-\d{2}$/.test(arg)) {
				navPayload.scheduleDate = arg;
			}
			break;
		}
		case "billing":
			navPayload.targetView = "finance";
			break;
		case "cashbox":
			navPayload.targetView = "finance";
			navPayload.openSurface = "cashbox";
			break;
		case "plans":
			navPayload.targetView = "pipeline";
			break;
		case "emr":
			navPayload.targetView = "visit";
			break;
		case "patients":
			navPayload.targetView = "patients";
			break;
		case "imaging":
			navPayload.targetView = "imaging";
			break;
		case "documents":
			navPayload.targetView = "documents";
			break;
		case "lab":
			navPayload.targetView = "lab";
			break;
		case "inventory":
			navPayload.targetView = "inventory";
			break;
		case "settings":
			navPayload.targetView = "settings";
			break;
		default:
			if (isAppView(prefix)) {
				navPayload.targetView = prefix;
			} else {
				return false;
			}
	}

	const outcome = executeCopilotToolSideEffects({
		toolName: "navigate_crm_ui",
		args: navPayload,
		result: { uiAction: "navigate_crm_ui", ...navPayload },
		ok: true,
	});
	return Boolean(outcome.navigatedView || outcome.openedSurface || outcome.selectedTooth);
}
