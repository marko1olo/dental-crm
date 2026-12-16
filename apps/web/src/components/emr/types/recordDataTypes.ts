/**
 * apps/web/src/components/emr/types/recordDataTypes.ts
 *
 * Shim (перенос D3 / S21-1): канонический SSOT-модуль типов медицинской карты
 * приёма и клинических дневников переехал в packages/shared/src/emr/recordPrint/.
 * Все типы реэкспортируются из @dental/shared, кроме алиаса VisitDiaryEntry043:
 * в shared это имя уже занято SOAP-интерфейсом emrProtocolDiary, а здесь исторически
 * алиасит ClinicalVisitDiaryEntry — сохраняем локальное поведение без коллизии.
 */

export type {
	ClinicRequisitesData,
	ClinicRequisites043,
	MedicalRecordPrintConfig,
	Form043PrintConfig,
	MedicalRecordValidationResult,
	Form043ValidationResult,
	HygieneIndexOhiS,
	ClinicalPassportData,
	Form043PassportData,
	ClinicalAnamnesisData,
	Form043AnamnesisData,
	ClinicalDentalStatusData,
	Form043DentalStatusData,
	ClinicalVisitDiaryEntry,
	Form043VisitDiaryEntry,
	ClinicalEpicrisisData,
	Form043EpicrisisData,
	MedicalRecordData,
	RecordTabType,
	ExtendedMedicalRecordInitialData,
	MedicalRecordStudioModalProps,
} from "@dental/shared";

import type { ClinicalVisitDiaryEntry } from "@dental/shared";

/** Алиас для обратной совместимости (локальный: в shared имя занято SOAP-дневником) */
export type VisitDiaryEntry043 = ClinicalVisitDiaryEntry;
