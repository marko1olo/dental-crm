import { resolveClinicDisplayName, type ProstheticWarrantyPassport } from "@dental/shared";

export type { ProstheticWarrantyPassport };

export type ProstheticWarrantyPassportWithNullableProtocol = Omit<
	ProstheticWarrantyPassport,
	"cementationProtocol"
> & {
	readonly cementationProtocol: string | null;
};

export interface OrthopedicPassportData {
	readonly orderId?: string | undefined;
	readonly orderNumber?: string | undefined;
	readonly passportNumber?: string | undefined;
	readonly issueDate?: string | undefined;
	readonly clinicName?: string | undefined;
	readonly clinicAddress?: string | undefined;
	readonly clinicPhone?: string | undefined;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly patientChartNumber?: string | undefined;
	readonly doctorId?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly technicianName?: string | null | undefined;
	readonly labName?: string | null | undefined;
	readonly toothFdi: string;
	readonly constructionName: string;
	readonly material: string;
	readonly colorVita: string;
	readonly stumpShade?: string | undefined;
	readonly preparationMarginLabel?: string | undefined;
	readonly fixationTypeLabel?: string | undefined;
	readonly warrantyMonths?: number | undefined;
	readonly warrantyLabelRu?: string | undefined;
	readonly batchLotNumber?: string | null | undefined;
	readonly standardsCompliance?: string | undefined;
	readonly careNotes?: readonly string[] | undefined;
	readonly integritySha256?: string | undefined;
	readonly canonicalPassport?: ProstheticWarrantyPassportWithNullableProtocol | undefined;
}

function isCanonicalWarrantyPassport(
	input: OrthopedicPassportData | ProstheticWarrantyPassportWithNullableProtocol,
): input is ProstheticWarrantyPassportWithNullableProtocol {
	return "patientFullName" in input && "doctorFullName" in input;
}

export function normalizeToOrthopedicPassportData(
	input: OrthopedicPassportData | ProstheticWarrantyPassportWithNullableProtocol,
): OrthopedicPassportData {
	if (isCanonicalWarrantyPassport(input)) {
		const p = input;
		const resolvedWarrantyMonths = p.warrantyMonths ?? p.warrantyYears * 12;
		const warrantyYearsWhole = resolvedWarrantyMonths / 12;
		const warrantyLabelRu =
			resolvedWarrantyMonths < 12 || resolvedWarrantyMonths % 12 !== 0
				? `${resolvedWarrantyMonths} мес.`
				: `${warrantyYearsWhole} ${warrantyYearsWhole === 1 ? "год" : warrantyYearsWhole < 5 ? "года" : "лет"}`;
		return {
			orderNumber: p.orderNumber,
			passportNumber: p.certificateNumber ? `ГП-${p.certificateNumber}` : `ГП-${p.orderNumber}`,
			patientName: p.patientFullName,
			doctorName: p.doctorFullName,
			clinicName: resolveClinicDisplayName(p.clinicName, { fallback: "" }),
			technicianName: p.technicianLabName ?? undefined,
			labName: p.technicianLabName ?? undefined,
			toothFdi: p.toothFdi,
			constructionName: p.restorationType,
			material: p.frameworkMaterial,
			colorVita: p.shade,
			stumpShade: p.shadeStump ?? undefined,
			fixationTypeLabel: p.cementationProtocol ?? undefined,
			warrantyMonths: resolvedWarrantyMonths,
			warrantyLabelRu,
			batchLotNumber: p.batchCode ?? undefined,
			standardsCompliance: `${p.gostStandard} · ${p.sanpinDisinfectionMark}`,
			issueDate: p.fixationDate,
			integritySha256: p.integritySha256,
			canonicalPassport: p,
		};
	}
	return input;
}

export interface OrthopedicPassportA4ModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly passport: OrthopedicPassportData | ProstheticWarrantyPassportWithNullableProtocol;
	readonly embedded?: boolean | undefined;
}
