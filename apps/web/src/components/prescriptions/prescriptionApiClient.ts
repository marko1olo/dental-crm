import { getDenteAuthHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { readOptionalStringProp } from "../../utils/typeGuards";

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

export async function savePrescriptionToBackend(
	payload: CreatePrescriptionApiPayload,
) {
	const res = await fetch("/api/prescriptions", {
		method: "POST",
		headers: getDenteAuthHeaders({
			"Content-Type": "application/json",
		}),
		body: JSON.stringify(payload),
	});

	if (!res.ok) {
		let errMessage: string | undefined;
		try {
			const errJson: unknown = await res.json();
			errMessage =
				readOptionalStringProp(errJson, "message") ||
				readOptionalStringProp(errJson, "error");
		} catch (parseErr) {
			clientLogger.warn("[prescriptionApiClient] savePrescription error JSON parse failed", {
				status: res.status,
				error: String(parseErr),
			});
		}
		const errMsg =
			errMessage ||
			`Не удалось сохранить рецепт (${res.status} ${res.statusText})`;
		throw new Error(errMsg);
	}

	return await res.json();
}

export async function fetchPatientPrescriptions(patientId: string) {
	if (!patientId) return [];
	const res = await fetch(
		`/api/prescriptions?patientId=${encodeURIComponent(patientId)}`,
		{
			headers: getDenteAuthHeaders(),
		},
	);
	if (!res.ok) {
		let errMessage: string | undefined;
		try {
			const errJson: unknown = await res.json();
			errMessage =
				readOptionalStringProp(errJson, "message") ||
				readOptionalStringProp(errJson, "error");
		} catch (parseErr) {
			clientLogger.warn("[prescriptionApiClient] fetchPatientPrescriptions error JSON parse failed", {
				status: res.status,
				error: String(parseErr),
			});
		}
		throw new Error(
			errMessage || `Не удалось загрузить рецепты (${res.status} ${res.statusText})`,
		);
	}
	const data = await res.json();
	return data.prescriptions || [];
}

export async function signPrescriptionOnBackend(
	prescriptionId: string,
	ukepData: {
		pkcs7Signature: string;
		certificateSerialNumber?: string | undefined;
		certificateThumbprint?: string | undefined;
		certificateIssuer?: string | undefined;
		certificateValidFrom?: string | undefined;
		certificateValidTo?: string | undefined;
		doctorSnils?: string | undefined;
		signatureAlgorithm?: string | undefined;
		egiszDocumentId?: string | undefined;
	},
) {
	const res = await fetch(
		`/api/prescriptions/${encodeURIComponent(prescriptionId)}/sign-ukep`,
		{
			method: "POST",
			headers: getDenteAuthHeaders({
				"Content-Type": "application/json",
			}),
			body: JSON.stringify(ukepData),
		},
	);

	if (!res.ok) {
		let errMessage: string | undefined;
		try {
			const errJson: unknown = await res.json();
			errMessage =
				readOptionalStringProp(errJson, "message") ||
				readOptionalStringProp(errJson, "error");
		} catch (parseErr) {
			clientLogger.warn("[prescriptionApiClient] sign-ukep error JSON parse failed", {
				prescriptionId,
				status: res.status,
				error: String(parseErr),
			});
		}
		throw new Error(
			errMessage || "Ошибка сохранения подписи УКЭП",
		);
	}

	return await res.json();
}
