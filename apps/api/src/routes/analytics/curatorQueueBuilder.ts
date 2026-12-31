import {
	type CuratorFunnelStage,
	type CuratorPatientQueueItem,
	type PatientAdministrativeProfile,
	evaluatePatientUrgency,
	kopecksToRubles,
	rublesToKopecks,
} from "@dental/shared";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import type { CuratorStaffUser } from "./curatorTypes.js";
import { parseStrictBigIntKopecks } from "./executiveDoctorsQuery.js";

export interface RawCuratorPlanRecord {
	readonly id: string;
	readonly name: string | null;
	readonly status: string | null;
	readonly alternativeTier?: string | null | undefined;
	readonly totalPriceKopecks?: bigint | number | string | null | undefined;
	readonly planDiscountKopecks?: bigint | number | string | null | undefined;
	readonly totalPriceRub?: number | string | null | undefined;
	readonly totalPrice: number | string | null;
	readonly createdAt: Date;
	readonly patientId: string;
	readonly doctorId: string | null;
	readonly patientFullName: string | null;
	readonly patientPhone: string | null;
	readonly patientEmail: string | null;
	readonly patientAdminProfile: Partial<PatientAdministrativeProfile> | null;
}

function resolveCuratorPlanTier(alternativeTier?: string | null): "basic" | "optimum" | "premium" {
	const rawTier = (alternativeTier ?? "").toLowerCase().trim();
	if (rawTier === "premium" || rawTier === "vip") return "premium";
	if (rawTier === "basic" || rawTier === "economy" || rawTier === "compromise") return "basic";
	return "optimum";
}

export function buildCuratorQueueItem(
	plan: RawCuratorPlanRecord,
	paymentMap: Map<string, number>,
	doctorMap: Map<string, string>,
	defaultCurator?: CuratorStaffUser | null,
	paymentKopecksMap?: Map<string, number>,
): CuratorPatientQueueItem {
	const adminProf = plan.patientAdminProfile;
	const rawCuratorId =
		typeof adminProf?.curatorId === "string" && adminProf.curatorId
			? adminProf.curatorId
			: (defaultCurator?.id ?? null);
	const curatorId = rawCuratorId === "00000000-0000-0000-0000-000000000001" ? null : rawCuratorId;

	const rawAdminCuratorName =
		typeof adminProf?.curatorFullName === "string" ? adminProf.curatorFullName.trim() : "";
	const curatorName = curatorId
		? rawAdminCuratorName ||
			doctorMap.get(curatorId)?.trim() ||
			defaultCurator?.fullName?.trim() ||
			""
		: "Не назначен";

	const totalPriceKopecksNum =
		plan.totalPriceKopecks != null
			? requireSafeKopecksNumber(
					parseStrictBigIntKopecks(plan.totalPriceKopecks, "treatmentPlans.totalPriceKopecks"),
					"treatmentPlans.totalPriceKopecks",
				)
			: 0;
	const planTotalKopecks =
		totalPriceKopecksNum > 0
			? totalPriceKopecksNum
			: rublesToKopecks(Number(plan.totalPriceRub || plan.totalPrice || 0));
	const planPrice = kopecksToRubles(planTotalKopecks);
	// PLN-05 [SEV-1]: Учет оплат строго по plan.id (treatmentPlanId) — ноль заражения чужими платежами из истории пациента
	const rawPaidKopecks = paymentKopecksMap
		? (paymentKopecksMap.get(plan.id) ?? 0)
		: rublesToKopecks(paymentMap.get(plan.id) || 0);
	const planPaidKopecks = Math.min(planTotalKopecks, Math.max(0, rawPaidKopecks));
	const remainingKopecks = Math.max(0, planTotalKopecks - planPaidKopecks);
	const planPaid = kopecksToRubles(planPaidKopecks);
	const remaining = kopecksToRubles(remainingKopecks);

	const planStages = adminProf?.curatorPlanStages;
	const planStageEntry =
		planStages && typeof planStages === "object" ? planStages[plan.id] : undefined;

	let stage: CuratorFunnelStage = "consultation";
	const candidateStage = planStageEntry?.stage ?? adminProf?.curatorFunnelStage;
	if (
		candidateStage === "consultation" ||
		candidateStage === "plan_negotiation" ||
		candidateStage === "prepayment" ||
		candidateStage === "treatment_start" ||
		candidateStage === "completed"
	) {
		stage = candidateStage;
	} else if (plan.status === "Completed") {
		stage = "completed";
	} else if (plan.status === "Active") {
		stage = "treatment_start";
	} else if (planPaidKopecks > 0) {
		stage = "prepayment";
	} else if (plan.status === "Approved") {
		stage = "plan_negotiation";
	}

	const stageUpdatedAtRaw = planStageEntry?.updatedAt ?? adminProf?.curatorStageUpdatedAt ?? plan.createdAt;
	const stageDate = typeof stageUpdatedAtRaw === "string" ? new Date(stageUpdatedAtRaw) : (stageUpdatedAtRaw instanceof Date ? stageUpdatedAtRaw : new Date(plan.createdAt));
	const validStageDate = Number.isNaN(stageDate.getTime()) ? new Date(plan.createdAt) : stageDate;

	const daysInStage = Math.max(
		0,
		Math.floor((Date.now() - validStageDate.getTime()) / (1000 * 60 * 60 * 24)),
	);
	const tier = resolveCuratorPlanTier(plan.alternativeTier);
	const isVip = adminProf?.loyaltyTier === "gold" || adminProf?.loyaltyTier === "platinum";
	const urgency = evaluatePatientUrgency(daysInStage, stage, planPrice, planPaid, isVip);

	return {
		patientId: plan.patientId,
		patientFullName: plan.patientFullName?.trim() || "",
		patientPhone: plan.patientPhone,
		patientEmail: plan.patientEmail,
		treatmentPlanId: plan.id,
		treatmentPlanTitle: plan.name || "План лечения",
		planTier: tier,
		planTotalPriceRub: planPrice,
		planTotalPriceKopecks: planTotalKopecks,
		paidAmountRub: planPaid,
		paidAmountKopecks: planPaidKopecks,
		remainingAmountRub: remaining,
		remainingAmountKopecks: remainingKopecks,
		funnelStage: stage,
		curatorId,
		curatorFullName: curatorName,
		assignedAt: typeof adminProf?.curatorAssignedAt === "string" ? adminProf.curatorAssignedAt : plan.createdAt.toISOString(),
		stageUpdatedAt: validStageDate.toISOString(),
		daysInStage,
		doctorId: plan.doctorId,
		doctorFullName: plan.doctorId ? doctorMap.get(plan.doctorId) : null,
		priorityScore: urgency.priorityScore,
		attentionFlags: urgency.attentionFlags,
		notes:
			typeof planStageEntry?.notes === "string"
				? planStageEntry.notes
				: typeof adminProf?.curatorNotes === "string"
					? adminProf.curatorNotes
					: null,
	};
}
