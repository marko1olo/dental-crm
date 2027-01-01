import {
	FNS_IDENTITY_DOC_TYPES,
	type FnsIdentityDocument,
	type FnsKinshipCode,
} from "@dental/shared";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import type { TaxPayerResolutionResult } from "./taxDeductionTypes.js";

const VALID_FNS_IDENTITY_DOC_CODES = new Set<string>(
	FNS_IDENTITY_DOC_TYPES.map((item) => item.code),
);

export function readExplicitIdentityDocTypeCode(
	source: unknown,
	keys: readonly string[],
): string | undefined {
	if (!isPlainRecord(source)) return undefined;
	for (const key of keys) {
		const rawVal = Reflect.get(source, key);
		if (typeof rawVal === "string") {
			const trimmed = rawVal.trim();
			if (trimmed) return trimmed;
		}
	}
	return undefined;
}

export function parseIdentityDocString(
	raw: string | null | undefined,
	explicitDocTypeCode?: string | null | undefined,
): FnsIdentityDocument | undefined {
	if (!raw) return undefined;
	const trimmed = raw.trim();
	if (!trimmed) return undefined;

	const explicitCode = explicitDocTypeCode?.trim();
	if (explicitCode) {
		if (!VALID_FNS_IDENTITY_DOC_CODES.has(explicitCode)) {
			return undefined;
		}
		return {
			docTypeCode: explicitCode,
			seriesAndNumber: trimmed,
		};
	}

	const lower = trimmed.toLocaleLowerCase("ru-RU").replace(/ё/g, "е");
	if (/(?:паспорт\s+иностран|иностранн\p{L}*\s+паспорт|зарубежн\p{L}*\s+паспорт|foreign\s+passport)/iu.test(lower)) {
		return { docTypeCode: "10", seriesAndNumber: trimmed };
	}
	if (/(?:вид\s+на\s+жительство|(?<![\p{L}\d])внж(?![\p{L}\d]))/iu.test(lower)) {
		return { docTypeCode: "12", seriesAndNumber: trimmed };
	}
	if (/(?:свидетельств\p{L}*\s+о\s+рождени)/iu.test(lower)) {
		return { docTypeCode: "03", seriesAndNumber: trimmed };
	}
	if (/(?:военн\p{L}*\s+билет)/iu.test(lower)) {
		return { docTypeCode: "07", seriesAndNumber: trimmed };
	}
	if (/(?:временн\p{L}*\s+удостоверени)/iu.test(lower)) {
		return { docTypeCode: "14", seriesAndNumber: trimmed };
	}
	// Accepts 10-digit RU passport without spaces (e.g. "4510123456") per validateRussianPassport in packages/shared/src/finance/tax/validators.ts.
	if (
		/(?:паспорт\s+(?:гражданина\s+)?(?:рф|росси)|^паспорт\s+\d{2}\s*\d{2}\s*\d{6}(?:\D|$)|^\d{2}\s*\d{2}\s*\d{6}$)/iu.test(
			lower,
		)
	) {
		return { docTypeCode: "21", seriesAndNumber: trimmed };
	}

	return undefined;
}

export function inferKinshipCodeFromRelationship(
	relationshipType: string | null | undefined,
): FnsKinshipCode {
	const relType = (relationshipType ?? "").toLowerCase();
	if (relType.includes("spouse") || relType.includes("супруг")) return "2";
	if (relType.includes("parent") || relType.includes("родит")) return "3";
	if (relType.includes("child") || relType.includes("ребен")) return "4";
	return "5";
}

export function resolvePayerAndKinshipPure(params: {
	explicitPayerFullName?: string | null | undefined;
	explicitPayerInn?: string | null | undefined;
	explicitPayerBirthDate?: string | null | undefined;
	explicitPayerIdentityDocument?: string | null | undefined;
	explicitKinshipCode: FnsKinshipCode;
	paymentPayerFullName?: string | null | undefined;
	paymentPayerInn?: string | null | undefined;
	paymentPayerBirthDate?: string | null | undefined;
	paymentPayerIdentityDocument?: string | null | undefined;
	patientFullName: string;
	patientBirthDate?: string | null | undefined;
	patientAdminProfile: Record<string, unknown> | null;
	familyPayerPatient: {
		fullName: string;
		birthDate: string | null;
		administrativeProfile: unknown;
	} | null;
	inferredKinshipFromFamily: FnsKinshipCode | null;
}): TaxPayerResolutionResult {
	const familyPayerAdmin =
		params.familyPayerPatient &&
		isPlainRecord(params.familyPayerPatient.administrativeProfile)
			? params.familyPayerPatient.administrativeProfile
			: null;

	const payerFullName =
		params.explicitPayerFullName ??
		params.paymentPayerFullName ??
		params.familyPayerPatient?.fullName ??
		params.patientFullName;

	const payerInn =
		params.explicitPayerInn ??
		params.paymentPayerInn ??
		(familyPayerAdmin && typeof familyPayerAdmin.taxpayerInn === "string"
			? familyPayerAdmin.taxpayerInn
			: null) ??
		(params.patientAdminProfile &&
		typeof params.patientAdminProfile.taxpayerInn === "string"
			? params.patientAdminProfile.taxpayerInn
			: null);

	const payerBirthDate =
		params.explicitPayerBirthDate ??
		params.paymentPayerBirthDate ??
		params.familyPayerPatient?.birthDate ??
		params.patientBirthDate ??
		"";

	const payerIdentityDocument =
		params.explicitPayerIdentityDocument ??
		params.paymentPayerIdentityDocument ??
		(familyPayerAdmin && typeof familyPayerAdmin.identityDocument === "string"
			? familyPayerAdmin.identityDocument
			: null) ??
		(params.patientAdminProfile &&
		typeof params.patientAdminProfile.identityDocument === "string"
			? params.patientAdminProfile.identityDocument
			: null);

	const patientKinshipCode: FnsKinshipCode =
		params.explicitKinshipCode !== "1"
			? params.explicitKinshipCode
			: params.inferredKinshipFromFamily ?? "1";

	return {
		payerFullName,
		payerInn,
		payerBirthDate,
		payerIdentityDocument,
		patientKinshipCode,
	};
}
