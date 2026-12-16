/**
 * packages/shared/src/emr/recordPrint/index.ts
 *
 * Публичный баррель печатной цепи ЭМК 043/у (D3 / S21-1): генератор A4-бланка
 * и его секции переехали из apps/web как чистый TS поверх shared.
 *
 * Экспортируем ИМЕНОВАННО, а не `export *`, потому что три перенесённых модуля
 * содержат символы, уже занятые в корневом барреле @dental/shared:
 *   - VisitDiaryEntry043 (алиас в recordDataTypes) конфликтует с emrProtocolDiary;
 *   - escapeHtml (клон в recordMathFormatting) конфликтует с каноном utils/strings;
 *   - calculateOhiSScore (клон в recordMathIndices) конфликтует с perio/hygieneOhis.
 * Клоны остаются в перенесённых файлах только ради сигнатуры web-шим; канон —
 * в strings.ts (см. S21-2).
 */

// Типы карты приёма и печати (кроме алиаса VisitDiaryEntry043 — см. шапку)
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
} from "./recordDataTypes.js";

// Генератор и секции бланка
export { generateMedicalRecordPrintHtml } from "./recordHtmlGenerator.js";
export { getMedicalRecordPrintStyles } from "./recordHtmlStyles.js";
export {
	renderClinicHeaderHtml,
	renderCardTitleBlockHtml,
	renderPassportSectionHtml,
} from "./recordPassportHtml.js";
export { renderAnamnesisSectionHtml } from "./recordAnamnesisHtml.js";
export { renderOdontogramSectionHtml } from "./recordOdontogramHtml.js";
export { renderDiariesSectionHtml } from "./recordDiariesHtml.js";
export { renderEpicrisisAndSignaturesHtml } from "./recordEpicrisisHtml.js";
export { renderFdiFormulaTableHtml } from "./recordHtmlFdiTable.js";

// Клиническая математика печати (без calculateOhiSScore — см. шапку)
export { formatPatientAge } from "./recordMathFormatting.js";
export { calculateDmftIndex, calculateCpitnIndex } from "./recordMathIndices.js";
