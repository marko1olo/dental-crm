import { useMemo, useState } from "react";
import { formatShortEntityCode } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../../../store/appStore";
import {
	calculateMultiItemWarrantyTerms,
	generateCertificateId,
	generateQrCodeSvg,
	generateSha256,
	generateWarrantyCertificateHtml,
	type WarrantyCalculationResult,
	type WarrantyCertificateData,
	type WarrantyItem,
	type WarrantyRemediationOrder,
	type WarrantyRiskFactors,
} from "../../warrantyEngine.js";
import type { WarrantyPatientMeta } from "../types";

export interface UseWarrantyCertificateBuildParams {
	patient?: WarrantyPatientMeta | null | undefined;
	doctorName?: string | null | undefined;
	doctorSpecialty?: string | null | undefined;
	clinicName?: string | null | undefined;
	clinicLegalName?: string | null | undefined;
	clinicLicenseNumber?: string | null | undefined;
	clinicAddress?: string | null | undefined;
	clinicPhone?: string | null | undefined;
	clinicWebsite?: string | null | undefined;
	items: WarrantyItem[];
	attachedStatus: boolean;
	remediations: WarrantyRemediationOrder[];
}

export function useWarrantyCertificateBuild({
	patient,
	doctorName: rawDoctorName,
	doctorSpecialty: rawDoctorSpecialty,
	clinicName: rawClinicName,
	clinicLegalName: rawClinicLegalName,
	clinicLicenseNumber: rawClinicLicenseNumber,
	clinicAddress: rawClinicAddress,
	clinicPhone: rawClinicPhone,
	clinicWebsite: rawClinicWebsite,
	items,
	attachedStatus,
	remediations,
}: UseWarrantyCertificateBuildParams) {
	const doctorName = rawDoctorName?.trim() || "";
	const doctorSpecialty = rawDoctorSpecialty?.trim() || "";
	const clinicName = (rawClinicName ?? "").trim();
	const clinicLegalName = (rawClinicLegalName ?? "").trim();
	const clinicLicenseNumber = (rawClinicLicenseNumber ?? "").trim();
	const clinicAddress = (rawClinicAddress ?? "").trim();
	const clinicPhone = (rawClinicPhone ?? "").trim();
	const clinicWebsite = (rawClinicWebsite ?? "").trim();
	const clinicTz = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.timezone) || DEFAULT_CLINIC_TIMEZONE;
	const [certificateId, setCertificateId] = useState(() => generateCertificateId("WAR"));
	const [issueDate, setIssueDate] = useState(() => getClinicTodayYmd(clinicTz));
	const [riskFactors, setRiskFactors] = useState<WarrantyRiskFactors>({
		hygieneScore: 1.0, kpuIndex: 4, bruxism: false, nightGuardPrescribed: false, nightGuardUsed: false,
		smoking: "none", diabetes: "none", malocclusion: false, periodontitis: "none", poorCompliance: false, osteoporosis: false,
	});

	const calculation: WarrantyCalculationResult = useMemo(() => {
		return calculateMultiItemWarrantyTerms(items, riskFactors, issueDate, clinicTz);
	}, [items, riskFactors, issueDate, clinicTz]);

	const certificateData: WarrantyCertificateData = useMemo(() => {
		const pName = (patient?.fullName ?? "").trim();
		const shortPatientCardCode = formatShortEntityCode(patient?.id, 6);
		const pCard = (patient?.cardNumber ?? "").trim() || (shortPatientCardCode ? `МК-${shortPatientCardCode}` : "");
		const cardParam = pCard ? `&card=${encodeURIComponent(pCard)}` : "";
		const vUrl = clinicWebsite
			? `${clinicWebsite}/portal/warranty?cert=${certificateId}${cardParam}`
			: `/portal/warranty?cert=${certificateId}${cardParam}`;
		const qr = generateQrCodeSvg(vUrl, { size: 140 });

		const rawForHash = `${certificateId}|${issueDate}|${pName}|${pCard}|${doctorName}|${items.map((i) => `${i.toothNumber}:${i.category}:${i.materialName}:${i.lotNumber || ""}:${i.serviceCode804n || ""}`).join(";")}|${calculation.adjustedWarrantyMonths}|${calculation.totalRiskMultiplier}`;
		const hash = generateSha256(rawForHash);

		return {
			certificateId, issueDate,
			patient: {
				fullName: pName,
				birthDate: patient?.birthDate ?? undefined,
				cardNumber: pCard,
				phone: patient?.phone ?? undefined,
				snils: patient?.snils ?? undefined,
			},
			doctor: { fullName: doctorName, specialty: doctorSpecialty },
			clinic: { name: clinicName, legalName: clinicLegalName, licenseNumber: clinicLicenseNumber, address: clinicAddress, phone: clinicPhone, ...(clinicWebsite ? { website: clinicWebsite } : {}) },
			items, calculation, verificationUrl: vUrl, qrCodeSvg: qr, integrityHash: hash,
			signedByDoctor: true, signedByChief: true, attachedToMedicalRecord: attachedStatus, attachedToForm043u: attachedStatus,
			...(remediations.length > 0 ? { remediations } : {}),
		};
	}, [certificateId, issueDate, patient, doctorName, doctorSpecialty, clinicName, clinicLegalName, clinicLicenseNumber, clinicAddress, clinicPhone, clinicWebsite, items, calculation, attachedStatus, remediations]);

	const certificateHtml = useMemo(() => generateWarrantyCertificateHtml(certificateData), [certificateData]);

	return {
		certificateId, setCertificateId, issueDate, setIssueDate, riskFactors, setRiskFactors,
		calculation, certificateData, certificateHtml,
	};
}
