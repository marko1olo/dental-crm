import { formatDateKeyInTimeZone, formatKopecksToRub } from "@dental/shared";
import { and, eq, gte, sql } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import {
	appointments,
	callAiAnalyses,
	internalClinicalHandoffs,
	payments,
	proactiveClinicalAlerts,
} from "../../../db/schema.js";
import { clinicTimeZone, DEFAULT_CLINIC_TIME_ZONE } from "../../reports/managerReports/timezone.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface OwnerAnomalyEvaluationSummary {
	readonly alertsRaised: number;
	readonly domainsTriggered: readonly string[];
}

/**
 * Evaluates real-time operational & financial anomalies inside a tenant transaction
 * and persists deduplicated alerts into `proactive_clinical_alerts` for Owner Cockpit 2.0.
 */
export async function evaluateOwnerAnomaliesInTx(
	tx: TenantDb,
	organizationId: string,
	now: Date = new Date(),
): Promise<OwnerAnomalyEvaluationSummary> {
	const since24h = new Date(now.getTime() - DAY_MS);
	const tz = (await clinicTimeZone(organizationId, tx)) || DEFAULT_CLINIC_TIME_ZONE;
	const dayBucket = formatDateKeyInTimeZone(now, tz);
	const domainsTriggered: string[] = [];

	// 1. Refund spike check (refunds >= 30% of gross paid in last 24h & >= 50 000 RUB)
	const [paymentStats] = await tx
		.select({
			grossPaidKop: sql<number>`coalesce(sum(case when ${payments.status} = 'paid' and ${payments.amountKopecks} > 0 then ${payments.amountKopecks} else 0 end), 0)::bigint`,
			refundedKop: sql<number>`coalesce(sum(case when ${payments.status} = 'refunded' then abs(${payments.amountKopecks}) else 0 end), 0)::bigint`,
		})
		.from(payments)
		.where(
			and(
				eq(payments.organizationId, organizationId),
				gte(payments.createdAt, since24h),
			),
		);

	const grossPaidKop = Number(paymentStats?.grossPaidKop ?? 0);
	const refundedKop = Number(paymentStats?.refundedKop ?? 0);
	if (refundedKop >= 5_000_000 && (grossPaidKop === 0 || refundedKop * 10 >= grossPaidKop * 3)) {
		await tx
			.insert(proactiveClinicalAlerts)
			.values({
				organizationId,
				alertDomain: "refund_spike",
				dedupeKey: `refund_spike:${organizationId}:${dayBucket}`,
				severity: "critical",
				title: "Всплеск возвратов за 24 часа",
				message: `Сумма возвратов составила ${formatKopecksToRub(refundedKop)} при поступлениях ${formatKopecksToRub(grossPaidKop)}.`,
				payloadJson: { grossPaidKop, refundedKop, dayBucket },
				status: "active",
			})
			.onConflictDoNothing();
		domainsTriggered.push("refund_spike");
	}

	// 2. No-show spike (>= 3 no-shows in last 24h and >= 25% of scheduled)
	const [apptStats] = await tx
		.select({
			total: sql<number>`count(*)::int`,
			noShows: sql<number>`count(*) filter (where ${appointments.status} = 'no_show')::int`,
		})
		.from(appointments)
		.where(
			and(
				eq(appointments.organizationId, organizationId),
				gte(appointments.startsAt, since24h),
			),
		);

	const totalAppts = Number(apptStats?.total ?? 0);
	const noShows = Number(apptStats?.noShows ?? 0);
	if (noShows >= 3 && totalAppts > 0 && noShows * 4 >= totalAppts) {
		await tx
			.insert(proactiveClinicalAlerts)
			.values({
				organizationId,
				alertDomain: "no_show_spike",
				dedupeKey: `no_show_spike:${organizationId}:${dayBucket}`,
				severity: "warning",
				title: "Рост неявок пациентов",
				message: `Зафиксировано ${noShows} неявок из ${totalAppts} визитов за сутки.`,
				payloadJson: { totalAppts, noShows, dayBucket },
				status: "active",
			})
			.onConflictDoNothing();
		domainsTriggered.push("no_show_spike");
	}

	// 3. Call conversion drop (>= 5 analyzed calls, > 50% lost)
	const [callStats] = await tx
		.select({
			total: sql<number>`count(*)::int`,
			lost: sql<number>`count(*) filter (where ${callAiAnalyses.outcome} like 'lost_%' or ${callAiAnalyses.outcome} = 'missed_no_callback')::int`,
		})
		.from(callAiAnalyses)
		.where(
			and(
				eq(callAiAnalyses.organizationId, organizationId),
				gte(callAiAnalyses.createdAt, since24h),
			),
		);

	const totalCalls = Number(callStats?.total ?? 0);
	const lostCalls = Number(callStats?.lost ?? 0);
	if (totalCalls >= 5 && lostCalls * 2 > totalCalls) {
		await tx
			.insert(proactiveClinicalAlerts)
			.values({
				organizationId,
				alertDomain: "conversion_drop",
				dedupeKey: `conversion_drop:${organizationId}:${dayBucket}`,
				severity: "warning",
				title: "Просадка конверсии входящих звонков",
				message: `Потеряно ${lostCalls} из ${totalCalls} целевых обращений за 24 часа.`,
				payloadJson: { totalCalls, lostCalls, dayBucket },
				status: "active",
			})
			.onConflictDoNothing();
		domainsTriggered.push("conversion_drop");
	}

	// 4. Lost internal handoffs SLA radar
	const [handoffStats] = await tx
		.select({
			lostCount: sql<number>`count(*)::int`,
		})
		.from(internalClinicalHandoffs)
		.where(
			and(
				eq(internalClinicalHandoffs.organizationId, organizationId),
				eq(internalClinicalHandoffs.status, "lost"),
				gte(internalClinicalHandoffs.updatedAt, since24h),
			),
		);

	const lostHandoffs = Number(handoffStats?.lostCount ?? 0);
	if (lostHandoffs > 0) {
		await tx
			.insert(proactiveClinicalAlerts)
			.values({
				organizationId,
				alertDomain: "lost_handoff_sla",
				dedupeKey: `lost_handoff_sla:${organizationId}:${dayBucket}`,
				severity: "warning",
				title: "Пропущены внутренние передачи пациентов",
				message: `Потеряны по SLA ${lostHandoffs} внутренних направлений между специалистами.`,
				payloadJson: { lostHandoffs, dayBucket },
				status: "active",
			})
			.onConflictDoNothing();
		domainsTriggered.push("lost_handoff_sla");
	}

	return {
		alertsRaised: domainsTriggered.length,
		domainsTriggered,
	};
}
