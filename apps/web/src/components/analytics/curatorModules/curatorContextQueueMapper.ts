import {
	type CuratorAttentionFlag,
	type CuratorFunnelStage,
	type CuratorPatientQueueItem,
	rublesToKopecks,
} from "@dental/shared";
import { normalizeToCuratorFunnelStage } from "../../treatment-plans/curatorStageMapping";

// Веса клиентской эвристики приоритизации очереди куратора (не серверное значение).
const QUEUE_PRIORITY_BASE_SCORE = 50;
const QUEUE_PRIORITY_STAGNATION_DAYS = 4;
const QUEUE_PRIORITY_STAGNATION_BONUS = 20;
const QUEUE_PRIORITY_HIGH_VALUE_RUB = 150_000;
const QUEUE_PRIORITY_HIGH_VALUE_BONUS = 15;

export interface ContextTreatmentPlan {
	readonly id: string;
	readonly patientId?: string | null;
	readonly name?: string | null;
	readonly title?: string | null;
	readonly totalPriceRub?: number | string | null;
	readonly totalPrice?: number | string | null;
	readonly paidAmountRub?: number | string | null;
	readonly status?: string | null;
	readonly createdAt?: string | Date | null;
	readonly doctorId?: string | null;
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

	return plans.map((plan) => {
		const patient = patients.find((p) => p.id === plan.patientId);
		const adminProf = patient?.administrativeProfile;
		const curatorId = adminProf?.curatorId || defaultCurator?.id || null;
		const curatorName =
			adminProf?.curatorFullName ||
			(curatorId ? staffMap.get(curatorId) : null) ||
			defaultCurator?.fullName ||
			"Не назначен";

		const priceRub = Number(plan.totalPriceRub || plan.totalPrice || 0);
		const paidRub = Math.max(0, Number(plan.paidAmountRub || patient?.balanceRub || 0));
		const remainingRub = Math.max(0, priceRub - paidRub);

		let stage: CuratorFunnelStage = "consultation";
		if (adminProf?.curatorFunnelStage) {
			stage = normalizeToCuratorFunnelStage(adminProf.curatorFunnelStage);
		} else if (plan.status === "Completed") {
			stage = "completed";
		} else if (plan.status === "Active") {
			stage = "treatment_start";
		} else if (paidRub > 0) {
			stage = "prepayment";
		} else if (plan.status === "Approved") {
			stage = "plan_negotiation";
		}

		const days = Math.max(
			1,
			Math.floor((Date.now() - new Date(plan.createdAt || Date.now()).getTime()) / (1000 * 60 * 60 * 24)),
		);
		const tier = priceRub >= 150_000 ? "premium" : priceRub < 50_000 ? "basic" : "optimum";
		const attentionFlags: CuratorAttentionFlag[] = [];
		if (days > 5 && stage !== "completed") attentionFlags.push("stagnant_plan");
		if (priceRub >= 150_000) attentionFlags.push("high_value_plan");
		if (stage === "plan_negotiation" && days >= 3 && paidRub === 0) {
			attentionFlags.push("pending_prepayment");
			attentionFlags.push("requires_followup_call");
		}

		return {
			patientId: plan.patientId || patient?.id || "00000000-0000-0000-0000-000000000000",
			patientFullName: patient?.fullName || "Не указано",
			patientPhone: patient?.phone || null,
			patientEmail: patient?.email || null,
			treatmentPlanId: plan.id,
			treatmentPlanTitle: plan.name || plan.title || "Комплексный план лечения",
			planTier: tier,
			planTotalPriceRub: priceRub,
			planTotalPriceKopecks: rublesToKopecks(priceRub),
			paidAmountRub: paidRub,
			paidAmountKopecks: rublesToKopecks(paidRub),
			remainingAmountRub: remainingRub,
			remainingAmountKopecks: rublesToKopecks(remainingRub),
			funnelStage: stage,
			curatorId,
			curatorFullName: curatorName,
			assignedAt: adminProf?.curatorAssignedAt || new Date().toISOString(),
			stageUpdatedAt: new Date().toISOString(),
			daysInStage: days,
			doctorId: plan.doctorId || null,
			doctorFullName: plan.doctorId ? staffMap.get(plan.doctorId) : "Не указано",
			// Эвристика приоритизации очереди куратора (клиентская, НЕ серверное значение): базовый вес 50,
			// +20 за стагнацию этапа (>4 дней), +15 за крупный чек (>150 000 ₽), ограничение 10..100.
			priorityScore: Math.min(
				100,
				Math.max(10, QUEUE_PRIORITY_BASE_SCORE + (days > QUEUE_PRIORITY_STAGNATION_DAYS ? QUEUE_PRIORITY_STAGNATION_BONUS : 0) + (priceRub > QUEUE_PRIORITY_HIGH_VALUE_RUB ? QUEUE_PRIORITY_HIGH_VALUE_BONUS : 0)),
			),
			attentionFlags,
			notes: adminProf?.curatorNotes || null,
		};
	});
}
