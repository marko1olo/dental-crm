/**
 * apps/web/src/components/patients/formula/formulaSyncService.ts
 *
 * Сервис синхронизации зубной формулы с Fastify API и шиной событий (Мандаты 8e, 8b)
 */

import { generateUuidV7, toCanonicalToothState } from "@dental/shared";
import type { ToothData, ToothState } from "../../odontogram/ToothChart";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import {
	fetchPatientToothStatesRawApi,
} from "../../../services/patientsApi";
import { saveToothStatesBatchCanonicalRawApi } from "../../../services/odontogramApiClient";
import {
	generateSoapFromOdontogramFinding,
	type OdontogramFindingInput,
} from "../../../lib/clinicalProtocols";
import { clientLogger } from "../../../services/logging/clientLogger";
import { resolveActiveOfflineOrgScope } from "../../../lib/orgScope";
import { enqueueOfflineMutation } from "../../../utils/offlineMutationQueue";
import { useVisitStore } from "../../../store/visitStore";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

interface PatientToothStateDto {
	toothNumber: number;
	state: ToothState;
	surfaces?: string[] | undefined;
	notes?: string | undefined;
	updatedAt?: string | undefined;
}

export async function fetchPatientToothStates(
	patientId: string,
	signal?: AbortSignal,
): Promise<ToothData[] | null> {
	try {
		const rawJson = await fetchPatientToothStatesRawApi(patientId, signal ? { signal } : undefined);
		if (!rawJson) return null;
		const rawStates = Reflect.get(rawJson, "states");
		if (Reflect.get(rawJson, "success") !== true && !Array.isArray(rawStates)) return null;
		if (!Array.isArray(rawStates) || rawStates.length === 0) return null;
		const mapped: ToothData[] = [];
		for (const item of rawStates) {
			if (!isPlainRecord(item)) continue;
			const toothNumber = Reflect.get(item, "toothNumber");
			if (typeof toothNumber !== "number" || !Number.isFinite(toothNumber)) continue;
			const rawState = Reflect.get(item, "state");
			const state: ToothState = toCanonicalToothState(typeof rawState === "string" ? rawState : undefined);
			const rawSurfaces = Reflect.get(item, "surfaces");
			const rawNotes = Reflect.get(item, "notes");
			const rawUpdatedAt = Reflect.get(item, "updatedAt");
			mapped.push({
				toothNumber,
				state,
				surfaces: Array.isArray(rawSurfaces)
					? rawSurfaces.filter((sv): sv is string => typeof sv === "string")
					: undefined,
				notes: typeof rawNotes === "string" && rawNotes ? rawNotes : undefined,
				updatedAt: typeof rawUpdatedAt === "string" && rawUpdatedAt ? rawUpdatedAt : undefined,
			});
		}
		return mapped.length > 0 ? mapped : null;
	} catch (err) {
		if (!(err instanceof DOMException && err.name === "AbortError")) {
			clientLogger.debug("[formulaSyncService] Failed to fetch tooth states", err, {
				module: "Odontogram",
			});
		}
		return null;
	}
}

export async function savePatientToothStatesBatch(
	patientId: string,
	targets: readonly number[],
	nextState: ToothState,
	nextSurfaces: readonly string[] | undefined,
	nowIso: string,
): Promise<void> {
	const idempotencyKey = generateUuidV7();
	const endpoint = `/api/patients/${encodeURIComponent(patientId)}/tooth-states/batch`;
	const payload = {
		toothNumbers: targets,
		state: nextState,
		surfaces: nextSurfaces && nextSurfaces.length > 0 ? nextSurfaces : undefined,
		updatedAt: nowIso,
	};
	try {
		const res = await saveToothStatesBatchCanonicalRawApi(patientId, payload, {
			idempotencyKey,
		});
		if (!res.ok) {
			if (res.status >= 500 || res.status === 429 || res.status === 408) {
				await enqueueOfflineMutation({
					entityType: "odontogram_state",
					entityId: patientId,
					action: "update",
					endpoint,
					idempotencyKey,
					organizationId: resolveActiveOfflineOrgScope(),
					payload,
				});
			}
			clientLogger.warn(
				`[formulaSyncService] Tooth batch sync failed with HTTP ${res.status}`,
				{ patientId, status: res.status },
				{ module: "Odontogram" },
			);
		}
	} catch (err) {
		clientLogger.warn(
			"[formulaSyncService] Network failure saving tooth states batch; enqueuing offline outbox",
			err,
			{ module: "Odontogram" },
		);
		await enqueueOfflineMutation({
			entityType: "odontogram_state",
			entityId: patientId,
			action: "update",
			endpoint,
			idempotencyKey,
			organizationId: resolveActiveOfflineOrgScope(),
			payload,
		});
	}
}

export function broadcastToothEvents(
	patientId: string,
	updated: readonly ToothData[],
	targets: readonly number[],
	nextState: ToothState,
	nextSurfaces?: readonly string[] | undefined,
	onApplyFindingToDiary?: ((toothNumber: number, state: ToothState, surfaces?: readonly string[]) => void) | undefined,
): void {
	if (typeof window === "undefined") return;

	emitClinicEvent("odontogram:update", { patientId, teethData: updated, updatedToothNumbers: targets, state: nextState, surfaces: nextSurfaces });

	const normState = String(nextState || "").toLowerCase();
	if (normState !== "healthy" && normState !== "" && normState !== "0") {
		for (const num of targets) {
			const finding: OdontogramFindingInput = {
				toothNumber: num,
				state: nextState,
				surfaces: nextSurfaces && nextSurfaces.length > 0 ? nextSurfaces : undefined,
			};
			const soap = generateSoapFromOdontogramFinding(finding);
			emitClinicEvent("soap:apply-protocol", { finding, soap, mode: "smart_append", immediate: true });
			const uiState = normState.includes("missing") || normState.includes("extract") ? "missing" : "treatment";
			useVisitStore.getState().setVisitToothRecord(String(num), {
				toothNumber: num,
				state: uiState,
				diagnosis: soap.diagnosisIcd10Label || soap.diagnosisTooth,
				diagnosisIcd10: soap.diagnosisIcd10,
				treatmentPlan: soap.treatmentDescription,
			});
		}
	}

	const singleTarget = targets[0];
	if (targets.length === 1 && singleTarget !== undefined && onApplyFindingToDiary) {
		onApplyFindingToDiary(singleTarget, nextState, nextSurfaces);
	}
}
