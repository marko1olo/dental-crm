/**
 * copilotUiActionExecutor.ts — Canonical executor for live CRM UI navigation commands
 * and reactive store / React Query / clinicEventBus synchronization after Copilot tool calls.
 *
 * Guarantees zero manual F5 after agent mutations or navigation actions.
 */

import { denteQueryClient } from "../../lib/queryClient";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { useAppStore } from "../../store/appStore";
import { usePatientStore } from "../../store/patientStore";
import { useVisitStore } from "../../store/visitStore";
import { isAppView } from "../../utils/routeUtils";
import { isPlainRecord, readOptionalStringProp } from "../../utils/typeGuards";
import { clientLogger } from "../../services/logging/clientLogger";
import { syncVisitStoreWithAction } from "./actionConfirm/actionConfirmStoreSync";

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
		emitClinicEvent("workspace:navigate", {
			view: rawTargetView,
			...(subTab ? { subTab } : {}),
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
		switch (openSurface) {
			case "patient_card_modal":
				emitClinicEvent("patient:open-card-modal", { patientId: patientId ?? appStore.activePatientId });
				emittedEvents.push("patient:open-card-modal");
				break;
			case "cashbox":
				emitClinicEvent("cashbox:open", { patientId: patientId ?? appStore.activePatientId });
				emittedEvents.push("cashbox:open");
				break;
			case "radiology_viewer":
				emitClinicEvent("clinical:open-radiology-viewer", { patientId: patientId ?? appStore.activePatientId });
				emittedEvents.push("clinical:open-radiology-viewer");
				break;
			case "voice":
				emitClinicEvent("voice:open", undefined);
				emittedEvents.push("voice:open");
				break;
			case "new_appointment":
				emitClinicEvent("desktop:new-appointment", {
					patientId: patientId ?? appStore.activePatientId,
					...(scheduleDate ? { date: scheduleDate } : {}),
				});
				emittedEvents.push("desktop:new-appointment");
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
		}
	} catch (err) {
		clientLogger.warn("[copilotUiActionExecutor] Side effect sync failed", err, { toolName });
	}

	return { invalidatedKeys, emittedEvents };
}
