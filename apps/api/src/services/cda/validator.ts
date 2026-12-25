/**
 * apps/api/src/services/cda/validator.ts
 *
 * Facade delegating CDA parameter validation to canonical @dental/shared/cda per Mandate 8s.
 */

export * from "@dental/shared/cda";
import {
	validateCdaParams as canonicalValidateCdaParams,
	validateFdiToothNumber,
	type CdaValidationResult,
} from "@dental/shared/cda";
import { formatDateKeyInTimeZone, resolveValidIanaTimeZone, validateRussianInn, validateRussianOgrn } from "@dental/shared";

export {
	validateFdiToothNumber as validateFdiTooth,
	validateRussianInn,
	validateRussianOgrn,
};

export interface FlatCdaPersonName {
	first?: string | undefined;
	last?: string | undefined;
	middle?: string | undefined;
}

export interface LegacyFlatCdaParams {
	docKind?: string | undefined;
	documentId?: string | undefined;
	visitDate?: string | Date | undefined;
	patientId?: string | undefined;
	patientName?: FlatCdaPersonName | undefined;
	patientSnils?: string | undefined;
	patientBirthDate?: string | Date | undefined;
	patientGender?: "1" | "2" | undefined;
	doctorName?: FlatCdaPersonName | undefined;
	doctorSnils?: string | undefined;
	doctorPosition?: string | undefined;
	doctorPositionCode?: string | undefined;
	clinicOid?: string | undefined;
	clinicName?: string | undefined;
	clinicOgrn?: string | undefined;
	clinicInn?: string | undefined;
	icd10Code?: string | undefined;
	diagnosisText?: string | undefined;
	diagnosisTooth?: number | undefined;
	dentalStatus?: unknown;
	odontogram?: unknown;
	services?: unknown;
	servicesRendered?: unknown;
	patient?: unknown;
	doctor?: unknown;
	clinic?: unknown;
	diagnoses?: unknown;
}

export type CdaValidationInput = LegacyFlatCdaParams | Record<string, unknown> | unknown;

function isRecordObject(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readStr(obj: Record<string, unknown>, key: string): string | undefined {
	const v = obj[key];
	return typeof v === "string" ? v : undefined;
}

function readNum(obj: Record<string, unknown>, key: string): number | undefined {
	const v = obj[key];
	return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function readDateOrStr(obj: Record<string, unknown>, key: string): string | Date | undefined {
	const v = obj[key];
	return typeof v === "string" || v instanceof Date ? v : undefined;
}

function readPersonName(value: unknown): FlatCdaPersonName {
	if (!isRecordObject(value)) return { first: "", last: "" };
	return {
		first: typeof value.first === "string" ? value.first : "",
		last: typeof value.last === "string" ? value.last : "",
		middle: typeof value.middle === "string" ? value.middle : undefined,
	};
}

export function validateCdaParams(p: CdaValidationInput): CdaValidationResult {
	if (!isRecordObject(p)) return canonicalValidateCdaParams(p);
	const obj = Object.fromEntries(Object.entries(p));
	if (obj["patient"] && obj["doctor"]) {
		return canonicalValidateCdaParams(obj);
	}
	const visitDateRaw = readDateOrStr(obj, "visitDate");
	const patientBirthDateRaw = readDateOrStr(obj, "patientBirthDate");
	const genderRaw = readStr(obj, "patientGender");
	const patientGender: "1" | "2" | undefined =
		genderRaw === "1" || genderRaw === "2" ? genderRaw : undefined;
	const icd10Code = readStr(obj, "icd10Code");
	const c = {
		docKind: readStr(obj, "docKind") || "108",
		documentId:
			"documentId" in obj
				? (readStr(obj, "documentId") ?? "")
				: "preflight-draft",
		visitDate: visitDateRaw ? new Date(visitDateRaw) : new Date(),
		patient: {
			patientId: readStr(obj, "patientId"),
			name: readPersonName(obj["patientName"]),
			snils: readStr(obj, "patientSnils"),
			birthDate:
				typeof patientBirthDateRaw === "string"
					? patientBirthDateRaw
					: patientBirthDateRaw
						? formatDateKeyInTimeZone(
								patientBirthDateRaw,
								resolveValidIanaTimeZone(readStr(obj, "clinicTimeZone") ?? readStr(obj, "timeZone")),
							)
						: "1980-01-01",
			gender: patientGender,
		},
		doctor: {
			name: readPersonName(obj["doctorName"]),
			snils: readStr(obj, "doctorSnils"),
			position: readStr(obj, "doctorPosition"),
			positionCode: readStr(obj, "doctorPositionCode"),
		},
		clinic: {
			oid: readStr(obj, "clinicOid"),
			name: readStr(obj, "clinicName") || "",
			ogrn: readStr(obj, "clinicOgrn"),
			inn: readStr(obj, "clinicInn"),
		},
		diagnoses: icd10Code
			? [
					{
						icd10Code,
						diagnosisText: readStr(obj, "diagnosisText") || "",
						tooth: readNum(obj, "diagnosisTooth"),
					},
				]
			: [],
		dentalStatus: obj["dentalStatus"] || obj["odontogram"],
		services: obj["services"] || obj["servicesRendered"],
	};
	return canonicalValidateCdaParams(c);
}
