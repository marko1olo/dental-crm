import type { Patient } from "@dental/shared";
import type { DocumentClinicProfileRequisites } from "../tabs/formSwitch/documentFormSwitchTypes";
import { useDocumentStore } from "../../../store/documentStore";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";
import { showToast } from "../../GlobalToast";
import { printPrimaryIntakePackage } from "../primaryIntakePackagePrintEngine";

export interface FastPrintIntakeParams {
	patient?: Patient | null | undefined;
	clinicProfileDraft?: DocumentClinicProfileRequisites | Record<string, unknown> | null | undefined;
	clinicName?: string | undefined;
	doctorName?: string | undefined;
}

export function executeFastPrintPrimaryIntake({
	patient,
	clinicProfileDraft,
	clinicName,
	doctorName,
}: FastPrintIntakeParams): void {
	const docStore = useDocumentStore.getState();
	const pAdmin = patient?.administrativeProfile;
	const repFullName =
		readOptionalStringProp(pAdmin, "legalRepresentativeFullName") ||
		docStore.minorRepresentativeFullName;
	const representative = repFullName
		? {
				fullName: repFullName,
				relationship:
					readOptionalStringProp(pAdmin, "legalRepresentativeRelationship") ||
					docStore.minorRepresentativeRelationship ||
					"Законный представитель",
				phone:
					readOptionalStringProp(pAdmin, "legalRepresentativePhone") ||
					docStore.minorRepresentativePhone ||
					patient?.phone,
				passport:
					readOptionalStringProp(pAdmin, "legalRepresentativeIdentityDocument") ||
					docStore.minorRepresentativeIdentityDocument,
				basisDocument:
					readOptionalStringProp(pAdmin, "legalRepresentativeBasisDocument") ||
					docStore.minorRepresentativeAuthorityDocument,
			}
		: null;

	const draftRecord = isPlainRecord(clinicProfileDraft) ? clinicProfileDraft : null;
	const clinicPrintPayload = draftRecord
		? {
				clinicName:
					readOptionalStringProp(draftRecord, "clinicName") || "Стоматологическая клиника",
				legalName:
					readOptionalStringProp(draftRecord, "legalName") ||
					readOptionalStringProp(draftRecord, "clinicName") ||
					"",
				inn: readOptionalStringProp(draftRecord, "inn") ?? "",
				kpp: readOptionalStringProp(draftRecord, "kpp") ?? "",
				ogrn: readOptionalStringProp(draftRecord, "ogrn") ?? "",
				licenseNumber:
					readOptionalStringProp(draftRecord, "licenseNumber") ||
					readOptionalStringProp(draftRecord, "medicalLicenseNumber") ||
					"",
				licenseDate:
					readOptionalStringProp(draftRecord, "licenseDate") ||
					readOptionalStringProp(draftRecord, "medicalLicenseIssuedAt") ||
					"",
				address: readOptionalStringProp(draftRecord, "address") ?? "",
				phone: readOptionalStringProp(draftRecord, "phone") ?? "",
				directorFullName: readOptionalStringProp(draftRecord, "directorFullName") ?? "",
				city: readOptionalStringProp(draftRecord, "city") ?? "",
			}
		: {
				clinicName: clinicName || "Стоматологическая клиника",
				legalName: clinicName || "",
				directorFullName: "",
				city: "",
			};

	const patientAddress = readOptionalStringProp(patient, "address");
	const patientRegistrationAddress =
		readOptionalStringProp(pAdmin, "registrationAddress") || patientAddress;
	const patientGender = readOptionalStringProp(patient, "gender");

	printPrimaryIntakePackage({
		patient: patient
			? {
					fullName: patient.fullName,
					birthDate: patient.birthDate,
					phone: patient.phone,
					snils: readOptionalStringProp(pAdmin, "snils") || readOptionalStringProp(patient, "snils"),
					registrationAddress: patientRegistrationAddress,
					address: patientRegistrationAddress,
					passportSeries: readOptionalStringProp(pAdmin, "passportSeries"),
					passportNumber: readOptionalStringProp(pAdmin, "passportNumber"),
					passportIssuedBy: readOptionalStringProp(pAdmin, "passportIssuedBy"),
					passportIssuedDate: readOptionalStringProp(pAdmin, "passportIssuedDate"),
					passportDepartmentCode: readOptionalStringProp(pAdmin, "passportDepartmentCode"),
					gender: patientGender,
					cardNumber: readOptionalStringProp(patient, "cardNumber"),
				}
			: null,
		representative,
		clinic: clinicPrintPayload,
		doctorFullName: doctorName || null,
		intakeNormApplied: Boolean(docStore.intakeAccuracyConfirmed),
	});
	showToast(
		"✓ Пакет первичного приёма (Договор + ИДС + Персданные) отправлен на печать",
		"success",
		3500,
	);
}
