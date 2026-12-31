import { DEMO_CLINIC_LEGAL_REQUISITES } from "../../../../utils/demoModeEngine.js";
import { isPlainRecord } from "../../../../lib/apiResponseHandler.js";
import { isDemoPatientId, isDemoShowcaseMode } from "../../../../lib/demoMode.js";
import type { PatientPersonalCabinetData } from "../patientCabinetEngine.js";

export interface ResolvedClinicDocumentMeta {
	readonly isDemo: boolean;
	readonly clinicName: string;
	readonly clinicInn: string;
	readonly clinicKpp: string;
	readonly clinicOgrn: string;
	readonly clinicLicense: string;
	readonly clinicAddress: string;
	readonly clinicPhone: string;
	readonly directorName: string;
	readonly bankName: string;
	readonly bankBic: string;
	readonly bankCorrAccount: string;
	readonly checkingAccount: string;
	readonly kktZn: string;
	readonly fnNumber: string;
}

function getOptionalString(rec: Record<string, unknown> | null, key: string): string {
	if (!rec) return "";
	const value = Reflect.get(rec, key);
	return typeof value === "string" ? value.trim() : "";
}

/**
 * Resolves clinic legal, bank, and fiscal requisites strictly from `data.clinicInfo`.
 * In production mode (`!isDemo`), missing fields remain empty strings rather than
 * injecting synthetic INN, license numbers, addresses, or doctor names.
 */
export function resolveClinicDocumentMeta(
	data: PatientPersonalCabinetData,
): ResolvedClinicDocumentMeta {
	const isDemo = isDemoShowcaseMode() || isDemoPatientId(data.patientId);
	const info = data.clinicInfo;
	const infoRec = isPlainRecord(info) ? info : null;

	const clinicName =
		info?.legalName?.trim() ||
		info?.nameRu?.trim() ||
		(isDemo ? DEMO_CLINIC_LEGAL_REQUISITES.clinicFullName : "");

	const clinicInn = info?.inn?.trim() || (isDemo ? DEMO_CLINIC_LEGAL_REQUISITES.clinicInn : "");
	const clinicKpp =
		info?.kpp?.trim() || (isDemo ? (DEMO_CLINIC_LEGAL_REQUISITES.clinicKpp ?? "") : "");
	const clinicOgrn = info?.ogrn?.trim() || (isDemo ? DEMO_CLINIC_LEGAL_REQUISITES.clinicOgrn : "");
	const clinicLicense =
		info?.licenseNumber?.trim() ||
		(isDemo ? DEMO_CLINIC_LEGAL_REQUISITES.medicalLicenseNumber : "");
	const clinicAddress =
		info?.address?.trim() || (isDemo ? DEMO_CLINIC_LEGAL_REQUISITES.clinicAddress : "");
	const clinicPhone =
		info?.phone?.trim() || (isDemo ? DEMO_CLINIC_LEGAL_REQUISITES.clinicPhone : "");

	const directorName =
		getOptionalString(infoRec, "directorName") ||
		data.curatingDoctor ||
		(isDemo ? (DEMO_CLINIC_LEGAL_REQUISITES.chiefDoctorFullName ?? "Руководитель клиники") : "Руководитель клиники");

	return {
		isDemo,
		clinicName,
		clinicInn,
		clinicKpp,
		clinicOgrn,
		clinicLicense,
		clinicAddress,
		clinicPhone,
		directorName,
		bankName: getOptionalString(infoRec, "bankName"),
		bankBic: getOptionalString(infoRec, "bankBic"),
		bankCorrAccount: getOptionalString(infoRec, "bankCorrAccount"),
		checkingAccount: getOptionalString(infoRec, "checkingAccount"),
		kktZn: getOptionalString(infoRec, "kktZn"),
		fnNumber: getOptionalString(infoRec, "fnNumber"),
	};
}

export function formatClinicRequisitesLine(meta: ResolvedClinicDocumentMeta): string {
	const parts: string[] = [];
	if (meta.clinicInn) parts.push(`ИНН ${meta.clinicInn}`);
	if (meta.clinicKpp) parts.push(`КПП ${meta.clinicKpp}`);
	if (meta.clinicLicense) parts.push(`Лицензия ${meta.clinicLicense}`);
	if (meta.clinicAddress) parts.push(meta.clinicAddress);
	if (meta.clinicPhone) parts.push(`Тел: ${meta.clinicPhone}`);
	return parts.join(" • ");
}
