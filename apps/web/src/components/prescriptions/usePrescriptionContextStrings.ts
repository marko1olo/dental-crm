/**
 * usePrescriptionContextStrings.ts — Clinic & Patient Context Strings Resolvers
 * Decomposed hook <= 120 lines (Mandate 8b).
 */

import type { PrescriptionPrintModalProps } from "./PrescriptionPrintModal";

export function usePrescriptionContextStrings(
	props: PrescriptionPrintModalProps,
) {
	const {
		patient,
		patientName: patientNameProp,
		doctorName,
		doctorSpecialty,
		doctorSnils,
		clinicName,
		clinicAddress,
		clinicPhone,
		clinicOgrn,
		clinicInn,
		medicalLicenseNumber = "",
	} = props;

	return {
		patientName: patient?.fullName || patientNameProp || "",
		patientBirth: patient?.birthDate || "",
		patientCard: patient?.medicalCardNumber || patient?.cardNumber || "",
		docName: doctorName || "",
		docSpecialty: doctorSpecialty || "",
		docSnils: doctorSnils || "",
		clinic: clinicName || "Стоматологическая клиника",
		address: clinicAddress || "",
		phone: clinicPhone || "",
		ogrn: clinicOgrn || "",
		inn: clinicInn || "",
		licNum: medicalLicenseNumber,
	};
}
