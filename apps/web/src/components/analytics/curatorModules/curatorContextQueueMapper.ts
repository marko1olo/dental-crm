import {
	type CuratorAttentionFlag,
	type CuratorFunnelStage,
	type CuratorPatientQueueItem,
	kopecksToRubles,
	parseStrictFiniteNumber,
	rublesToKopecks,
} from "@dental/shared";
import { normalizeToCuratorFunnelStage } from "../../treatment-plans/curatorStageMapping";

export interface ContextTreatmentPlan {
	readonly id: string;
	readonly patientId?: string | null;
	readonly name?: string | null;
	readonly title?: string | null;
	readonly totalPriceKopecks?: number | bigint | string | null;
	readonly totalPriceRub?: number | string | null;
	readonly totalPrice?: number | string | null;
	readonly paidAmountKopecks?: number | bigint | string | null;
	readonly paidAmountRub?: number | string | null;
	readonly status?: string | null;
	readonly createdAt?: string | Date | null;
	readonly doctorId?: string | null;
}

function resolveNonNegativePlanKopecks(
	kopecksRaw: number | bigint | string | null | undefined,
	rubRaw: number | string | null | undefined,
): number {
	if (kopecksRaw !== null && kopecksRaw !== undefined && String(kopecksRaw).trim() !== "") {
		const parsedKopecks = parseStrictFiniteNumber(kopecksRaw);
		return parsedKopecks !== null ? Math.max(0, Math.round(parsedKopecks)) : 0;
	}
	if (rubRaw !== null && rubRaw !== undefined && String(rubRaw).trim() !== "") {
		const parsedRub = parseStrictFiniteNumber(rubRaw);
		return parsedRub !== null ? Math.max(0, rublesToKopecks(parsedRub)) : 0;
	}
	return 0;
}

export interface ContextPatient {
	readonly id: string;
	readonly fullName?: string | null;
	readonly phone?: string | null;
	readonly email?: string | null;
	readonly balanceRub?: number | string | null;
	readonly administrativeProfile?: {
		readonly curatorId?: string | null;
		readonly curatorFullName?: string | null;
		readonly curatorAssignedAt?: string | null;
		readonly curatorFunnelStage?: CuratorFunnelStage | null;
		readonly curatorNotes?: string | null;
	} | null;
}

export interface ContextStaffMember {
	readonly id: string;
	readonly fullName?: string | null;
	readonly name?: string | null;
	readonly role?: string | null;
	readonly active?: boolean;
}

export function mapDashboardContextToQueue(
	plans: readonly ContextTreatmentPlan[],
	patients: readonly ContextPatient[],
	staff: readonly ContextStaffMember[],
	staffCurators: readonly ContextStaffMember[],
): CuratorPatientQueueItem[] {
	if (!plans || plans.length === 0) return [];

	const staffMap = new Map<string, string>(
		staff.map((s) => [s.id, s.fullName || s.name || "Сотрудник"]),
	);
	const defaultCurator = staffCurators[0] ?? null;

	return plans.flatMap((plan) => {
		const patient = patients.find((p) => p.id === plan.patientId);
		const resolvedPatientId = (plan.patientId || patient?.id || "").trim();
		if (!resolvedPatientId) {
			return [];
		}
		const adminProf = patient?.administrativeProfile;
		const curatorId = adminProf?.curatorId || defaultCurator?.id || null;
		const curatorName =
			adminProf?.curatorFullName ||
			(curatorId ? staffMap.get(curatorId) : null) ||
			defaultCurator?.fullName ||
			"Не назначен";

		const totalPriceKopecks = resolveNonNegativePlanKopecks(
			plan.totalPriceKopecks,
			plan.totalPriceRub ?? plan.totalPrice,
		);
		// Строго оплата именно этого плана — без смешения с общим депозитом/долгом patient.balanceRub
		const paidAmountKopecks = resolveNonNegativePlanKopecks(
			plan.paidAmountKopecks,
			plan.paidAmountRub,
		);
		const remainingAmountKopecks = Math.max(0, totalPriceKopecks - paidAmountKopecks);
		const priceRub = kopecksToRubles(totalPriceKopecks);
		const paidRub = kopecksToRubles(paidAmountKopecks);
		const remainingRub = kopecksToRubles(remainingAmountKopecks);

		let stage: CuratorFunnelStage = "consultation";
		if (adminProf?.curatorFunnelStage) {
			stage = normalizeToCuratorFunnelStage(adminProf.curatorFunnelStage);
		} else if (plan.status === "Completed") {
			stage = "completed";
		} else if (plan.status === "Active") {
			stage = "treatment_start";
		} else if (paidAmountKopecks > 0) {
			stage = "prepayment";
		} else if (plan.status === "Approved") {
			stage = "plan_negotiation";
		}

		const parsedCreatedMs = plan.createdAt ? new Date(plan.createdAt).getTime() : Date.now();
		const safeCreatedMs = Number.isFinite(parsedCreatedMs) ? parsedCreatedMs : Date.now();
		const days = Math.max(
			1,
			Math.floor((Date.now() - safeCreatedMs) / (1000 * 60 * 60 * 24)),
		);
		const tier = totalPriceKopecks >= 15_000_000 ? "premium" : totalPriceKopecks < 5_000_000 ? "basic" : "optimum";
		const attentionFlags: CuratorAttentionFlag[] = [];
		if (days > 5 && stage !== "completed") attentionFlags.push("stagnant_plan");
		if (totalPriceKopecks >= 15_000_000) attentionFlags.push("high_value_plan");
		if (stage === "plan_negotiation" && days >= 3 && paidAmountKopecks === 0) {
			attentionFlags.push("pending_prepayment");
			attentionFlags.push("requires_followup_call");
		}

		return [{
			patientId: resolvedPatientId,
			patientFullName: patient?.fullName || "Пациент клиники",
			patientPhone: patient?.phone || null,
			patientEmail: patient?.email || null,
			treatmentPlanId: plan.id,
			treatmentPlanTitle: plan.name || plan.title || "Комплексный план лечения",
			planTier: tier,
			planTotalPriceRub: priceRub,
			planTotalPriceKopecks: totalPriceKopecks,
			paidAmountRub: paidRub,
			paidAmountKopecks: paidAmountKopecks,
			remainingAmountRub: remainingRub,
			remainingAmountKopecks: remainingAmountKopecks,
			funnelStage: stage,
			curatorId,
			curatorFullName: curatorName,
			assignedAt: adminProf?.curatorAssignedAt || new Date().toISOString(),
			stageUpdatedAt: new Date().toISOString(),
			daysInStage: days,
			doctorId: plan.doctorId || null,
			doctorFullName: plan.doctorId ? (staffMap.get(plan.doctorId) ?? null) : null,
			priorityScore: Math.min(100, Math.max(10, 50 + (days > 4 ? 20 : 0) + (totalPriceKopecks > 15_000_000 ? 15 : 0))),
			attentionFlags,
			notes: adminProf?.curatorNotes || null,
		}];
	});
}
