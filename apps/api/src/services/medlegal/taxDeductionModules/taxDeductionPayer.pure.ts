import {
	readExplicitIdentityDocTypeCode,
	resolveFnsIdentityDocTypeCode,
	type FnsIdentityDocument,
	type FnsKinshipCode,
} from "@dental/shared";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import type { TaxPayerResolutionResult } from "./taxDeductionTypes.js";

export { readExplicitIdentityDocTypeCode };

export function parseIdentityDocString(
	raw: string | null | undefined,
	explicitDocTypeCode?: string | null | undefined,
): FnsIdentityDocument | undefined {
	const resolved = resolveFnsIdentityDocTypeCode(raw, explicitDocTypeCode);
	return resolved.ok ? resolved.doc : undefined;
}

export function inferKinshipCodeFromRelationship(
	relationshipType: string | null | undefined,
): FnsKinshipCode {
	const relType = (relationshipType ?? "").toLowerCase().replaceAll("ё", "е");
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
