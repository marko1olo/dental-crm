import type {
	PostVisitCareTopic,
	ProcedureSpecificConsentProcedure,
} from "@dental/shared";
import {
	photoVideoMaterialOptions,
	procedureSpecificConsentProcedureOptions,
} from "../../constants/clinicalConstants";
import { defaultUiPreferences } from "../../utils/preferencesUtils";
import { postVisitCareTopicOptions } from "../../workspaceStaticOptions";

export type MedicalDocumentReleaseChannel =
	| "paper"
	| "pdf"
	| "dicom_archive"
	| "secure_link"
	| "physical_media"
	| "other";

export { photoVideoMaterialOptions, procedureSpecificConsentProcedureOptions };

export const medicalDocumentReleaseChannelLabels: Record<
	MedicalDocumentReleaseChannel,
	string
> = {
	paper: "Бумага",
	pdf: "PDF",
	dicom_archive: "архив снимков",
	secure_link: "Защищенная ссылка",
	physical_media: "Физический носитель",
	other: "Иной канал",
};

export function isProcedureSpecificConsentProcedurePreference(
	value: unknown,
): value is ProcedureSpecificConsentProcedure {
	return procedureSpecificConsentProcedureOptions.some((opt) => opt.value === value);
}

export function isPostVisitCareTopicPreference(
	value: unknown,
): value is PostVisitCareTopic {
	return postVisitCareTopicOptions.some((opt) => opt.value === value);
}

export function normalizedProcedureSpecificConsentProcedure(
	value: unknown,
): ProcedureSpecificConsentProcedure {
	return isProcedureSpecificConsentProcedurePreference(value)
		? value
		: defaultUiPreferences.procedureConsentProcedureType;
}

export function normalizedMedicalDocumentReleaseChannel(
	value: unknown,
): MedicalDocumentReleaseChannel {
	return typeof value === "string" && value in medicalDocumentReleaseChannelLabels
		? (value as MedicalDocumentReleaseChannel)
		: "paper";
}
