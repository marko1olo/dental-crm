import type { ClinicalEvidenceEvaluationResult } from "@dental/shared";
import type { TenantDb } from "../../db/rls.js";
import { visitLegalEvidenceSnapshots } from "../../db/schema.js";
import {
	computeVisitClinicalEvidenceReadOnlyInTx,
	formatDateYmdInTimezone,
	getDailyEvidenceDigestInTx,
} from "./clinicalEvidenceReadOnly.js";

export {
	computeVisitClinicalEvidenceReadOnlyInTx,
	formatDateYmdInTimezone,
	getDailyEvidenceDigestInTx,
};

export async function evaluateVisitClinicalEvidenceInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		visitId: string;
		actorUserId?: string | null | undefined;
		persistSnapshot?: boolean | undefined;
	},
): Promise<ClinicalEvidenceEvaluationResult> {
	const result = await computeVisitClinicalEvidenceReadOnlyInTx(tx, {
		organizationId: params.organizationId,
		visitId: params.visitId,
	});

	if (params.persistSnapshot !== false) {
		const missingRequired = result.refusalOverrideApplied
			? []
			: result.items.filter((item) => !item.satisfied);
		const evaluatedAt = new Date(result.evaluatedAt);

		await tx.insert(visitLegalEvidenceSnapshots).values({
			organizationId: params.organizationId,
			visitId: result.visitId,
			patientId: result.patientId,
			clinicalProfile: result.profile,
			ageRegime: result.ageRegime,
			isDmsVisit: result.isDmsVisit,
			refusalOverrideApplied: result.refusalOverrideApplied,
			scorePercent: result.scorePercent,
			missingItemsJson: missingRequired.map((m) => ({
				code: m.code,
				titleRu: m.titleRu,
				weightPercent: m.weightPercent,
				severity: m.severity,
				statutoryBasis: m.statutoryBasis,
			})),
			allItemsJson: result.items.map((m) => ({
				code: m.code,
				titleRu: m.titleRu,
				weightPercent: m.weightPercent,
				severity: m.severity,
				satisfied: m.satisfied,
				statutoryBasis: m.statutoryBasis,
			})),
			evaluatedByUserId: params.actorUserId ?? null,
			evaluatedAt,
		});
	}

	return result;
}
