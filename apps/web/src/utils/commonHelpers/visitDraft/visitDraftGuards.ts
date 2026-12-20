import type {
	AiJobKind,
	AiRecognitionTarget,
	DocumentIngestionTarget,
	ImagingSourceKind,
	ImagingStudyKind,
	ImportSourceKind,
	PaymentMethod,
	PricelistSourceKind,
	SmartImportMode,
	VisitNoteDraft,
} from "@dental/shared";
import { imagingKindLabels, imagingSourceLabels } from "../../../imagingUiLabels";
import { pricelistSourceKindLabels } from "../../../pricelistUiMeta";
import {
	paymentMethodLabels,
	recognitionTargetLabels,
} from "../../../workspaceUiLabels";
import {
	type VisitNoteForm,
	visitNoteFieldDefinitions,
} from "../../../constants/clinicalConstants";
import {
	type DenteTelegramPortalSection,
	denteTelegramHandoffTargets,
} from "../../TelegramHelpers";
import {
	isNullableString,
	isPlainRecord,
	isRecordKey,
	isStringUnionValue,
} from "../../typeGuards";
import {
	aiJobKindPreferenceValues,
	importSourceLabels,
	ingestionTargetLabels,
	smartImportModeLabels,
} from "./constants";

export function isPaymentMethod(value: unknown): value is PaymentMethod {
	return isRecordKey(value, paymentMethodLabels);
}

export function isPricelistSourceKind(
	value: unknown,
): value is PricelistSourceKind {
	return isRecordKey(value, pricelistSourceKindLabels);
}

export function isAiJobKind(value: unknown): value is AiJobKind {
	return isStringUnionValue(value, aiJobKindPreferenceValues);
}

export function isAiRecognitionTarget(
	value: unknown,
): value is AiRecognitionTarget {
	return isRecordKey(value, recognitionTargetLabels);
}

export function isImportSourceKind(value: unknown): value is ImportSourceKind {
	return isRecordKey(value, importSourceLabels);
}

export function isDocumentIngestionTarget(
	value: unknown,
): value is DocumentIngestionTarget {
	return isRecordKey(value, ingestionTargetLabels);
}

export function isImagingSourceKind(
	value: unknown,
): value is ImagingSourceKind {
	return isRecordKey(value, imagingSourceLabels);
}

export function isSmartImportMode(value: unknown): value is SmartImportMode {
	return isRecordKey(value, smartImportModeLabels);
}

export function isImagingKindFilter(
	value: unknown,
): value is ImagingStudyKind | "all" {
	return value === "all" || isRecordKey(value, imagingKindLabels);
}

export function isVisitNoteForm(value: unknown): value is VisitNoteForm {
	if (!isPlainRecord(value)) return false;
	return visitNoteFieldDefinitions.every(
		({ key }) => typeof value[key] === "string",
	);
}

export function isVisitNoteDraft(value: unknown): value is VisitNoteDraft {
	if (!isPlainRecord(value)) return false;
	return (
		isNullableString(value.complaint) &&
		isNullableString(value.anamnesis) &&
		isNullableString(value.objectiveStatus) &&
		isNullableString(value.diagnosis) &&
		isNullableString(value.treatmentPlan) &&
		Array.isArray(value.warnings) &&
		value.warnings.every((warning) => typeof warning === "string")
	);
}

export function isDenteTelegramPortalSection(
	value: string | null,
): value is DenteTelegramPortalSection {
	return Boolean(value && Object.hasOwn(denteTelegramHandoffTargets, value));
}
