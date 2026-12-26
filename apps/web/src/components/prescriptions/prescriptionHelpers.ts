/**
 * prescriptionHelpers.ts — Pure payload builder, history parser & clipboard memo helper.
 */

import { copyToClinicClipboard } from "../ui/CopyableValue";
import { isPlainRecord } from "../../lib/apiResponseHandler";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import type { CreatePrescriptionApiPayload } from "./prescriptionApiClient";
import type { DentalOutpatientDrug } from "./prescriptionCatalogData";
import { formatPatientPrescriptionMemo } from "./prescriptionMemoFormatter";

export const PRESCRIPTION_UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PatientPrescriptionHistoryRow {
	readonly id: string;
	readonly number: string;
	readonly dateLabel: string;
	readonly diagnosis: string;
}

export function parsePatientPrescriptionHistory(rows: readonly unknown[]): PatientPrescriptionHistoryRow[] {
	const result: PatientPrescriptionHistoryRow[] = [];
	for (let i = 0; i < rows.length; i += 1) {
		const row = rows[i];
		if (!isPlainRecord(row)) continue;
		const id = typeof row.id === "string" && row.id.trim() ? row.id.trim() : `rx-${i}`;
		const number =
			typeof row.prescriptionNumber === "string" && row.prescriptionNumber.trim()
				? row.prescriptionNumber.trim()
				: "Бланк";
		const rawDate =
			typeof row.issuedAt === "string" && row.issuedAt.trim()
				? row.issuedAt.trim()
				: typeof row.createdAt === "string" && row.createdAt.trim()
					? row.createdAt.trim()
					: "";
		const dateLabel = rawDate ? rawDate.slice(0, 10) : "";
		const diagnosis =
			typeof row.clinicalDiagnosisMkb10 === "string" && row.clinicalDiagnosisMkb10.trim()
				? row.clinicalDiagnosisMkb10.trim()
				: "";
		result.push({ id, number, dateLabel, diagnosis });
	}
	return result;
}

export function buildPrescriptionApiPayload(params: {
	readonly patientId: string;
	readonly formType: "standard" | "special";
	readonly selectedDrugs: readonly DentalOutpatientDrug[];
	readonly patientAddress?: string | undefined;
	readonly patientSnils?: string | undefined;
	readonly patientOmsPolicy?: string | undefined;
	readonly diagnosisIcd10?: string | undefined;
	readonly notes?: string | undefined;
}): CreatePrescriptionApiPayload | null {
	const cleanPatientId = params.patientId.trim();
	if (!PRESCRIPTION_UUID_RE.test(cleanPatientId) || params.selectedDrugs.length === 0) {
		return null;
	}
	const boundedItems = params.selectedDrugs.slice(0, 3).map((d) => ({
		catalogDrugId: d.id.slice(0, 64),
		innLatin: (d.latinName.replace(/^Rp\.:\s*/, "").trim() || d.tradeName).slice(0, 240),
		dosageFormLatin: (d.formRu || d.form || "таблетки").slice(0, 120),
		dosageDoseConcentration: (d.dosageRu || d.dosage || d.quantityLabel || "стандартная").slice(0, 80),
		dispenseInstructionLatin: (d.dispenseLatin || "D.t.d. N 1").slice(0, 200),
		signatureDirectionRussian: (d.signaRussian || "По назначению врача").slice(0, 500),
		tradeName: d.tradeName.slice(0, 120),
	}));
	return {
		patientId: cleanPatientId,
		formType: params.formType === "special" ? "form_148_1_u_88" : "form_107_1_u",
		validityPeriod: params.formType === "special" ? "days_15" : "days_60",
		patientAddress: params.patientAddress?.trim().slice(0, 240) || null,
		patientSnils: params.patientSnils?.trim().slice(0, 32) || null,
		patientOmsPolicy: params.patientOmsPolicy?.trim().slice(0, 32) || null,
		clinicalDiagnosisMkb10: params.diagnosisIcd10?.trim().slice(0, 32) || null,
		notes: params.notes?.trim().slice(0, 500) || null,
		items: boundedItems,
	};
}

export async function copyPrescriptionPatientMemo(params: {
	readonly selectedDrugs: readonly DentalOutpatientDrug[];
	readonly clinicName: string;
	readonly clinicPhone: string;
	readonly patientName: string;
	readonly doctorName: string;
	readonly clinicTimezone?: string | undefined;
	readonly copyFn?: ((text: string) => Promise<boolean>) | undefined;
}): Promise<{ readonly status: "empty" | "copied" | "failed"; readonly text: string }> {
	const {
		selectedDrugs,
		clinicName,
		clinicPhone,
		patientName,
		doctorName,
		clinicTimezone,
		copyFn = copyToClinicClipboard,
	} = params;
	if (selectedDrugs.length === 0) {
		if (typeof window !== "undefined") {
			emitClinicEvent("toast:show", { text: "Выберите хотя бы один препарат", type: "warning" });
		}
		return { status: "empty", text: "" };
	}

	const text = formatPatientPrescriptionMemo({
		clinicName,
		clinicPhone,
		patientName,
		doctorName,
		clinicTimezone,
		medications: selectedDrugs.map((d) => ({
			tradeNameRu: d.tradeName,
			activeSubstanceRu: d.activeSubstanceRu,
			dosageRu: d.dosageRu,
			formRu: d.formRu,
			signaRu: d.signaRussian,
		})),
	});

	const ok = await copyFn(text);
	if (ok) {
		emitClinicEvent("toast:show", {
			text: "Схема приёма скопирована — можно отправить пациенту",
			type: "success",
		});
		return { status: "copied", text };
	}

	emitClinicEvent("toast:show", {
		text: "Не удалось скопировать схему приёма — попробуйте ещё раз",
		type: "warning",
	});
	return { status: "failed", text };
}
