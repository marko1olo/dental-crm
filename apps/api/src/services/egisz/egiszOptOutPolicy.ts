import { and, eq } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";

export type EgiszOptOutCheckResult =
	| { allowed: true }
	| {
			allowed: false;
			status: 403;
			error: "EgiszBlankExportForbidden" | "PatientEgiszOptOut";
			message: string;
	  };

/**
 * Единая политика проверки прав выгрузки бланка ЕГИСЗ и отказа пациента
 * (`patient_opt_out_respect`): вызывается как при постановке в очередь, так и при
 * каждом ретрае в диспетчере `outboxRowSender`.
 */
export async function checkEgiszBlankPermissionsAndOptOut(params: {
	orgId: string;
	patientId: string;
	docTypeNsiCode?: string | undefined;
	targetDb: TenantDb;
}): Promise<EgiszOptOutCheckResult> {
	const { orgId, patientId, docTypeNsiCode, targetDb } = params;
	const permissionRows = await targetDb
		.select({
			blankCode: schema.egiszBlankPermissions.blankCode,
			blankTitle: schema.egiszBlankPermissions.blankTitle,
			isAllowed: schema.egiszBlankPermissions.isAllowed,
			patientOptOutRespect: schema.egiszBlankPermissions.patientOptOutRespect,
		})
		.from(schema.egiszBlankPermissions)
		.where(eq(schema.egiszBlankPermissions.organizationId, orgId));

	const matchingRows = permissionRows.filter((row) => {
		const codeLower = (row.blankCode || "").toLowerCase();
		const titleLower = (row.blankTitle || "").toLowerCase();
		if (
			docTypeNsiCode &&
			(codeLower.includes(docTypeNsiCode.toLowerCase()) ||
				titleLower.includes(docTypeNsiCode.toLowerCase()))
		) {
			return true;
		}
		if (docTypeNsiCode === "108" || !docTypeNsiCode) {
			return (
				codeLower.includes("медицинская карта") ||
				codeLower.includes("протокол") ||
				codeLower.includes("043") ||
				codeLower === "all"
			);
		}
		return false;
	});

	const blockedBlank = matchingRows.find((r) => r.isAllowed === false);
	if (blockedBlank) {
		return {
			allowed: false,
			status: 403,
			error: "EgiszBlankExportForbidden",
			message: `Выгрузка бланка «${blockedBlank.blankTitle || blockedBlank.blankCode}» в ЕГИСЗ запрещена политикой клиники.`,
		};
	}

	const respectOptOut =
		matchingRows.length === 0
			? true
			: matchingRows.some((r) => r.patientOptOutRespect !== false);

	if (respectOptOut) {
		const [consents, patientRows] = await Promise.all([
			targetDb
				.select({
					kind: schema.patientConsents.kind,
					grantedAt: schema.patientConsents.grantedAt,
					revokedAt: schema.patientConsents.revokedAt,
				})
				.from(schema.patientConsents)
				.where(
					and(
						eq(schema.patientConsents.organizationId, orgId),
						eq(schema.patientConsents.patientId, patientId),
					),
				),
			targetDb
				.select({ administrativeProfile: schema.patients.administrativeProfile })
				.from(schema.patients)
				.where(
					and(
						eq(schema.patients.id, patientId),
						eq(schema.patients.organizationId, orgId),
					),
				)
				.limit(1),
		]);

		const hasRefusalConsent = consents.some((c) => {
			const kindLower = (c.kind || "").toLowerCase();
			if (
				kindLower === "egisz_opt_out" ||
				kindLower === "otkaz_v_peredache_dannykh_v_egisz" ||
				kindLower === "egisz_refusal"
			) {
				return c.grantedAt !== null && c.revokedAt === null;
			}
			if (kindLower === "egisz_transfer" || kindLower === "egisz") {
				return c.revokedAt !== null;
			}
			return false;
		});

		const rawProfile = patientRows[0]?.administrativeProfile;
		const adminProfile = isPlainRecord(rawProfile) ? rawProfile : null;
		const rawConsentSignatures = adminProfile?.consentSignatures;
		const consentSignatures = isPlainRecord(rawConsentSignatures)
			? rawConsentSignatures
			: null;
		const hasProfileOptOut =
			(adminProfile !== null &&
				Reflect.get(adminProfile, "egiszOptOut") === true) ||
			(adminProfile !== null &&
				Reflect.get(adminProfile, "otkazVPeredacheDannykhVEgisz") === true) ||
			consentSignatures?.egiszOptOut === true ||
			consentSignatures?.otkaz_v_peredache_dannykh_v_egisz === true;

		if (hasRefusalConsent || hasProfileOptOut) {
			return {
				allowed: false,
				status: 403,
				error: "PatientEgiszOptOut",
				message:
					"Пациент оформил отказ от передачи медицинских данных в ЕГИСЗ.",
			};
		}
	}

	return { allowed: true };
}
