/**
 * prescriptionMemoFormatter.ts — Patient Prescription Memo Plain Text Formatter
 * DENTE Dental CRM (Mandate 8b <= 120 lines).
 */

import { DEFAULT_CLINIC_TIMEZONE, formatInClinicTz } from "@dental/shared/time/clinicTime";
import type { PatientPrescriptionMemoParams } from "./prescriptionEngineTypes";

export function formatPatientPrescriptionMemo(
	params: PatientPrescriptionMemoParams,
): string {
	const { clinicName, clinicPhone, prescriptionDate, clinicTimezone, medications } = params;

	const patient = (params.patientName || params.patientFullName || "").trim();
	const doctor = (params.doctorName || params.doctorFullName || "").trim();
	const dateStr =
		prescriptionDate ||
		formatInClinicTz(new Date(), clinicTimezone || DEFAULT_CLINIC_TIMEZONE, "DD.MM.YYYY");

	const medsList = medications.map((med, idx) => {
		const tradeName =
			med.tradeNameRu ||
			("nameRu" in med ? String(med.nameRu) : undefined) ||
			med.id;
		const details = med.activeSubstanceRu
			? ` (${med.activeSubstanceRu}${med.formRu ? `, ${med.formRu}` : ""})`
			: "";
		const cleanSigna = (med.signaRu || "")
			.replace(/^(?:D\.?\s*)?S[.:]?\s*/i, "")
			.trim();
		return `${idx + 1}. ${tradeName}${details}:\n   Способ применения: ${cleanSigna}`;
	});

	const lines = [
		`Схема приёма лекарственных препаратов${clinicName ? ` (клиника «${clinicName}»)` : ""}:`,
		...(patient ? [`Пациент: ${patient}`] : []),
		...(doctor ? [`Лечащий врач: ${doctor}`] : []),
		`Дата назначения: ${dateStr}`,
		"Назначенные препараты:",
		...medsList,
		`Памятка: строго соблюдайте назначенную дозировку и график приёма. Не прекращайте курс антибиотиков раньше указанного срока. При любых признаках непереносимости или аллергии немедленно свяжитесь с клиникой${clinicPhone ? `: ${clinicPhone}` : ""}.`,
		"Рекомендации: официальный регламент назначения и отпуска лекарственных препаратов.",
	];

	return lines.join("\n");
}
