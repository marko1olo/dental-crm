import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { PatientAdministrativeProfileDraft } from "../../../AppConstants";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { printPrimaryIntakePackage } from "../../documents/primaryIntakePackagePrintEngine";
import { showToast } from "../../GlobalToast";
import { TOAST_BLANK_CONTRACT_PRINTED } from "./constants";

export function printBlankContractHelper(
	appLogic: unknown,
	newPatientName: string,
	newPatientPhone: string,
	newPatientBirthDate: string,
	patientAdministrativeProfileDraft: PatientAdministrativeProfileDraft,
	isSomaticNorm: boolean,
) {
	const dashboard = isPlainRecord(appLogic) && isPlainRecord(appLogic.dashboard) ? appLogic.dashboard : null;
	const clinicSettings = dashboard && isPlainRecord(dashboard.clinicSettings) ? dashboard.clinicSettings : null;
	const clinicProfile = clinicSettings && isPlainRecord(clinicSettings.profile) ? clinicSettings.profile : null;
	const clinicAddress =
		clinicProfile && typeof clinicProfile.actualAddress === "string" && clinicProfile.actualAddress
			? clinicProfile.actualAddress
			: clinicProfile && typeof clinicProfile.address === "string"
				? clinicProfile.address
				: undefined;
	const clinicName = clinicProfile && typeof clinicProfile.clinicName === "string" ? clinicProfile.clinicName : undefined;
	const legalName = clinicProfile && typeof clinicProfile.legalName === "string" ? clinicProfile.legalName : undefined;
	const inn = clinicProfile && typeof clinicProfile.inn === "string" ? clinicProfile.inn : undefined;
	const ogrn = clinicProfile && typeof clinicProfile.ogrn === "string" ? clinicProfile.ogrn : undefined;
	const phone = clinicProfile && typeof clinicProfile.phone === "string" ? clinicProfile.phone : undefined;
	printPrimaryIntakePackage({
		patient: {
			fullName: newPatientName.trim() || undefined,
			phone: newPatientPhone.trim() || undefined,
			birthDate: newPatientBirthDate.trim() || undefined,
			snils: patientAdministrativeProfileDraft.snils || undefined,
			passport: patientAdministrativeProfileDraft.identityDocument || undefined,
		},
		clinic: clinicProfile
			? {
					...(clinicName !== undefined ? { clinicName } : {}),
					...(legalName !== undefined ? { legalName } : {}),
					...(inn !== undefined ? { inn } : {}),
					...(ogrn !== undefined ? { ogrn } : {}),
					...(phone !== undefined ? { phone } : {}),
					...(clinicAddress !== undefined ? { address: clinicAddress } : {}),
				}
			: undefined,
		doctorFullName: null,
		intakeNormApplied: isSomaticNorm,
	});
	showToast(TOAST_BLANK_CONTRACT_PRINTED, "info", 4000);
}

export function handleQuickCreateKeyDownHelper(
	e: ReactKeyboardEvent<HTMLInputElement>,
	handleCreate: () => Promise<void>,
) {
	if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
		e.preventDefault();
		void handleCreate();
	}
}
