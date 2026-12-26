/**
 * prescriptionMemoFormatter.ts — Plain-text patient prescription memo formatter.
 */

import { DEFAULT_CLINIC_TIMEZONE, formatInClinicTz } from "@dental/shared/time/clinicTime";

export interface PatientPrescriptionMemoMedication {
	readonly id?: string | undefined;
	readonly nameRu?: string | undefined;
	readonly tradeNameRu?: string | undefined;
	readonly activeSubstanceRu?: string | undefined;
	readonly formRu?: string | undefined;
	readonly dosageRu?: string | undefined;
	readonly signaRu?: string | undefined;
}

export interface PatientPrescriptionMemoParams {
	readonly clinicName: string;
	readonly clinicPhone: string;
	readonly patientName?: string | undefined;
	readonly patientFullName?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly doctorFullName?: string | undefined;
	readonly prescriptionDate?: string | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly medications: readonly PatientPrescriptionMemoMedication[];
	readonly additionalNotesRu?: string | undefined;
}

export function formatPatientPrescriptionMemo(params: PatientPrescriptionMemoParams): string {
	const { clinicName, clinicPhone, prescriptionDate, clinicTimezone, medications, additionalNotesRu } = params;

	const patient = (params.patientName || params.patientFullName || "").trim();
	const doctor = (params.doctorName || params.doctorFullName || "").trim();
	const dateStr =
		prescriptionDate ||
		formatInClinicTz(new Date(), clinicTimezone || DEFAULT_CLINIC_TIMEZONE, "DD.MM.YYYY");

	const medsList = medications.map((med, idx) => {
		const tradeName = med.tradeNameRu || med.nameRu || med.id || "Препарат";
		const details = med.activeSubstanceRu
			? ` (${med.activeSubstanceRu}${med.formRu ? `, ${med.formRu}` : ""})`
			: "";
		const cleanSigna = (med.signaRu || "")
			.replace(/^(?:D\.?\s*)?S[.:]?\s*/i, "")
			.trim();
		return `${idx + 1}. ${tradeName}${details}:\n   Способ применения: ${cleanSigna}`;
	});

	const lines = [
		`Схема приёма препаратов${clinicName ? ` (клиника «${clinicName}»)` : ""}:`,
		...(patient ? [`Пациент: ${patient}`] : []),
		...(doctor ? [`Врач: ${doctor}`] : []),
		`Дата: ${dateStr}`,
		"Назначенные препараты:",
		...medsList,
		...(additionalNotesRu?.trim() ? [`Дополнительно: ${additionalNotesRu.trim()}`] : []),
		`Памятка: соблюдайте дозировку и график приёма. Не прекращайте курс антибиотика раньше срока. При температуре выше 38,5 °C, нарастающем отёке или сыпи обратитесь в клинику${clinicPhone ? `: ${clinicPhone}` : ""}.`,
	];

	return lines.join("\n");
}
