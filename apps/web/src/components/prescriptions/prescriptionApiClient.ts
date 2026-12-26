/**
 * prescriptionApiClient.ts — Honest HTTP client for /api/prescriptions.
 * Backend routes apps/api/src/routes/prescriptions/** stay untouched.
 */

import { generateUuidV7 } from "@dental/shared";
import {
	extractErrorMessageFromPayload,
	isPlainRecord,
	unwrapApiEnvelope,
} from "../../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	getDenteAuthHeaders,
} from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";

export interface PrescriptionItemPayload {
	catalogDrugId?: string | null;
	innLatin: string;
	dosageFormLatin: string;
	dosageDoseConcentration: string;
	dispenseInstructionLatin: string;
	signatureDirectionRussian: string;
	tradeName?: string | null;
	quantityPackages?: number;
	durationDays?: number;
	frequencyTimesPerDay?: number;
	mealRelation?: "before_meal" | "with_meal" | "after_meal" | "independent";
}

export interface CreatePrescriptionApiPayload {
	patientId: string;
	visitId?: string | null;
	prescribingDoctorId?: string | null | undefined;
	formType: "form_107_1_u" | "form_148_1_u_88" | "form_148_1_u_04_l";
	validityPeriod: "days_15" | "days_30" | "days_60" | "year_1";
	isSpecialChronicIndication?: boolean;
	chronicDispenseFrequencyNotes?: string | null;
	patientAddress?: string | null;
	patientSnils?: string | null;
	patientOmsPolicy?: string | null;
	clinicalDiagnosisMkb10?: string | null;
	clinicalDiagnosisDescription?: string | null;
	notes?: string | null;
	items: PrescriptionItemPayload[];
	ukepSignature?: unknown;
}

export function extractCreatedPrescription(res: unknown): unknown {
	if (!isPlainRecord(res)) {
		throw new Error("Сервер вернул некорректный ответ при сохранении рецепта");
	}
	if ("prescription" in res) {
		if (res.prescription === null || res.prescription === undefined) {
			throw new Error("Сервер не вернул карточку созданного рецепта");
		}
		return res.prescription;
	}
	return res;
}

export async function savePrescriptionToBackend(payload: CreatePrescriptionApiPayload) {
	const res = await fetch("/api/prescriptions", {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(payload),
	});

	if (!res.ok) {
		let errMessage = `Не удалось сохранить назначение (${res.status} ${res.statusText})`;
		try {
			const errJson: unknown = await res.json();
			errMessage = extractErrorMessageFromPayload(errJson, errMessage, res.status);
		} catch (parseErr) {
			clientLogger.warn("[prescriptionApiClient] savePrescription error JSON parse failed", {
				status: res.status,
				error: String(parseErr),
			});
		}
		throw new Error(errMessage);
	}

	const payloadJson: unknown = unwrapApiEnvelope(await res.json());
	return extractCreatedPrescription(payloadJson);
}

export async function fetchPatientPrescriptions(patientId: string) {
	if (!patientId) return [];
	const res = await fetch(
		`/api/prescriptions?patientId=${encodeURIComponent(patientId)}`,
		{ headers: getDenteAuthHeaders() },
	);
	if (!res.ok) {
		let errMessage = `Не удалось загрузить назначения (${res.status} ${res.statusText})`;
		try {
			const errJson: unknown = await res.json();
			errMessage = extractErrorMessageFromPayload(errJson, errMessage, res.status);
		} catch (parseErr) {
			clientLogger.warn("[prescriptionApiClient] fetchPatientPrescriptions error JSON parse failed", {
				status: res.status,
				error: String(parseErr),
			});
		}
		throw new Error(errMessage);
	}
	const data: unknown = unwrapApiEnvelope(await res.json());
	if (Array.isArray(data)) return data;
	if (isPlainRecord(data) && Array.isArray(data.prescriptions)) return data.prescriptions;
	return [];
}
