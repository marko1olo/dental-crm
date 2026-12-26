/**
 * index.ts — Clean barrel export for the canonical A5 Prescription module.
 */

export {
	PrescriptionModal,
	buildPrescriptionApiPayload,
	copyPrescriptionPatientMemo,
	type PrescriptionModalProps,
} from "./PrescriptionModal";
export { PrescriptionPrintSheet, formatPrescriptionDateRu, type PrescriptionPrintSheetProps } from "./PrescriptionPrintSheet";
export { PrescriptionQuickSets, type PrescriptionQuickSetsProps } from "./PrescriptionQuickSets";
export { PrescriptionDrugList, type PrescriptionDrugListProps } from "./PrescriptionDrugList";
export { PrescriptionFooterActions, type PrescriptionFooterActionsProps } from "./PrescriptionFooterActions";
export {
	CANONICAL_DENTAL_DRUGS,
	CLINICAL_FAST_SETS,
	DENTAL_FAST_PRESCRIPTION_SETS,
	DENTAL_PRESCRIPTION_CATEGORIES,
	PATIENT_CARE_RECOMMENDATIONS,
	findDrugById,
	formatMessengerPatientMemo,
	formatSoapPrescriptionText,
	type DentalFastPrescriptionSet,
	type DentalOutpatientDrug,
	type DentalPrescriptionCategory,
	type PrescriptionDrugItem,
	type PrescriptionFormType,
} from "./prescriptionCatalogData";
export {
	formatPatientPrescriptionMemo,
	type PatientPrescriptionMemoMedication,
	type PatientPrescriptionMemoParams,
} from "./prescriptionMemoFormatter";
export {
	cleanHumanInstruction,
	generatePatientMemoPrintHtml,
	type PatientMemoPrintHtmlOptions,
} from "./prescriptionPrintHtml";
export {
	extractCreatedPrescription,
	fetchPatientPrescriptions,
	savePrescriptionToBackend,
	type CreatePrescriptionApiPayload,
	type PrescriptionItemPayload,
} from "./prescriptionApiClient";
export {
	PRESCRIPTION_UUID_RE,
	parsePatientPrescriptionHistory,
	type PatientPrescriptionHistoryRow,
} from "./prescriptionHelpers";
