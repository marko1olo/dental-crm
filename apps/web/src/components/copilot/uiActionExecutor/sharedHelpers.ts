/**
 * sharedHelpers.ts — Shared types, pure parsers, and atomic cache/event sync helpers
 * for Copilot UI side-effect executors (Layer 0 / Layer 1 of the uiActionExecutor DAG).
 */

import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { denteQueryClient } from "../../../lib/queryClient";
import { invalidateClinicDomainQueries } from "../../../lib/query/clinicQueryKeys";
import { useAppStore } from "../../../store/appStore";
import { useVisitStore } from "../../../store/visitStore";
import { readOptionalStringProp } from "../../../utils/typeGuards";
import { syncVisitStoreWithAction } from "../actionConfirm/actionConfirmStoreSync";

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

export interface ToolSideEffectContext {
	readonly toolName: string;
	readonly args: Record<string, unknown>;
	readonly resultRec: Record<string, unknown> | null;
	readonly activePatientId: string | undefined;
	readonly invalidatedKeys: string[];
	readonly emittedEvents: string[];
}

const PATIENT_SCOPED_DOMAINS: readonly string[] = [
	"patient",
	"odontogram",
	"treatment-plans",
	"clinicalNotes",
	"documents-studio-patient",
];

export function readOptionalToothNumber(raw: unknown): number | undefined {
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

export function invalidateKeys(keys: readonly string[], tracker: string[]): void {
	for (const key of keys) {
		tracker.push(key);
	}
	invalidateClinicDomainQueries(denteQueryClient, keys);
}

export function invalidatePatientScopedKeys(patientId: string, tracker: string[]): void {
	for (const prefix of PATIENT_SCOPED_DOMAINS) {
		tracker.push(`${prefix}:${patientId}`);
	}
	invalidateClinicDomainQueries(denteQueryClient, PATIENT_SCOPED_DOMAINS, patientId);
}

export function emitBillingRefreshEvents(
	patientId: string | undefined,
	action: string,
	invalidatedKeys: string[],
	emittedEvents: string[],
): void {
	emitClinicEvent("cashbox:refresh", { patientId });
	emitClinicEvent("invoices:updated", { patientId });
	emitClinicEvent("billing:refresh", { patientId });
	emittedEvents.push("cashbox:refresh", "invoices:updated", "billing:refresh");
	if (action === "record_payment") {
		emitClinicEvent("payment:completed", { patientId });
		emittedEvents.push("payment:completed");
	}
	invalidateKeys(["invoices", "cashbox", "patients"], invalidatedKeys);
	if (patientId) invalidatePatientScopedKeys(patientId, invalidatedKeys);
}

export function syncOdontogramToothAction(
	sourceArgs: Record<string, unknown>,
	resultRec: Record<string, unknown> | null,
	syncActionName: string,
	patientId: string | undefined,
	invalidatedKeys: string[],
	emittedEvents: string[],
): void {
	const mergedArgs: Record<string, unknown> = { ...sourceArgs, ...(resultRec ?? {}) };
	syncVisitStoreWithAction(syncActionName, mergedArgs);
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
		patientId,
		...(tooth !== undefined ? { toothNumber: tooth } : {}),
		...(status ? { status } : {}),
	});
	emittedEvents.push("odontogram:update");
	invalidateKeys(["patients", "visits"], invalidatedKeys);
	if (patientId) invalidatePatientScopedKeys(patientId, invalidatedKeys);
}
