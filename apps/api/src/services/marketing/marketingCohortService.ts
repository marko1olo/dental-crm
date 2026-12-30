/**
 * marketingCohortService.ts
 *
 * Real PostgreSQL 18 queries for patient cohorts and 3D RFM matrix ([LOY-10 & LOY-11]).
 * Zero hardcoded dioramas, 100% grounded in transactional tables:
 * - patients
 * - appointments
 * - payments
 */

import { parseStrictFiniteNumber } from "@dental/shared";
import { sql } from "drizzle-orm";
import { paymentSignedFlowKopecksSql } from "../../db/paymentRefundSql.js";
import { withTenantReadCtx, type TenantDb } from "../../db/rls.js";
import { isNotSandboxPaymentSql } from "../finance/trainingSandboxIsolation.js";

function toSafeInt(val: unknown): number {
	if (typeof val === "number") return Number.isFinite(val) ? Math.trunc(val) : 0;
	if (typeof val === "bigint") return Number(val);
	if (typeof val === "string" && val.trim().length > 0) {
		const n = parseStrictFiniteNumber(val);
		return n !== null ? Math.trunc(n) : 0;
	}
	return 0;
}

export interface RfmCohortSummary {
	readonly vipCount: number;
	readonly loyalCount: number;
	readonly newCount: number;
	readonly sleepingCount: number;
	readonly lostCount: number;
	readonly noVisitsCount: number;
	readonly totalRevenueKopecks: number;
	readonly avgCheckKopecks: number;
}

export interface MarketingSegmentMetric {
	readonly id: string;
	readonly name: string;
	readonly count: number;
	readonly description: string;
	readonly revenueKopecks?: number;
}

export interface MarketingCohortReport {
	readonly organizationId: string;
	readonly totalActivePatients: number;
	readonly segments: readonly MarketingSegmentMetric[];
	readonly rfm: RfmCohortSummary;
	readonly calculatedAt: string;
}

export async function calculateRealMarketingCohorts(
	organizationId: string,
	executor?: TenantDb,
): Promise<MarketingCohortReport> {
	const refNow = new Date();
	const refNowIso = refNow.toISOString();
	const oneYearAgoIso = new Date(refNow.getTime() - 365 * 86_400_000).toISOString();

	// Single-pass SQL aggregation (returns 1 row, zero unbounded patient scans in Node RAM).
	// Table alias in pay_agg MUST stay "payments" because paymentSignedFlowKopecksSql()
	// and isNotSandboxPaymentSql() reference "payments".*
	const runAggQuery = async (tx: TenantDb) =>
		tx.execute(sql`
			WITH active_patients AS (
				SELECT pt.id
				FROM patients pt
				WHERE pt.organization_id = ${organizationId}::uuid
				  AND pt.status = 'active'
				  AND pt.merged_into_patient_id IS NULL
				  AND pt.is_training_sandbox = false
			),
			appt_agg AS (
				SELECT
					a.patient_id,
					MAX(a.starts_at) FILTER (WHERE a.status = 'completed') AS last_completed_at,
					MAX(a.starts_at) FILTER (
						WHERE a.status = 'completed'
						  AND (
							lower(coalesce(a.reason, '')) LIKE '%гигиен%' OR
							lower(coalesce(a.reason, '')) LIKE '%чистк%' OR
							lower(coalesce(a.reason, '')) LIKE '%air-flow%' OR
							lower(coalesce(a.reason, '')) LIKE '%ультразвук%'
						  )
					) AS last_hygiene_at,
					COUNT(*) FILTER (
						WHERE a.starts_at > ${refNowIso}::timestamptz
						  AND a.status IN ('planned', 'confirmed', 'arrived', 'in_treatment')
					)::int AS future_count,
					COUNT(*) FILTER (
						WHERE a.status = 'completed'
						  AND a.starts_at >= ${oneYearAgoIso}::timestamptz
					)::int AS visits_past_12m,
					COUNT(*) FILTER (WHERE a.status = 'completed')::int AS total_completed_visits,
					COUNT(*) FILTER (
						WHERE lower(coalesce(a.reason, '')) LIKE '%ортодонт%' OR
							  lower(coalesce(a.reason, '')) LIKE '%брекет%' OR
							  lower(coalesce(a.reason, '')) LIKE '%терап%' OR
							  lower(coalesce(a.reason, '')) LIKE '%кариес%' OR
							  lower(coalesce(a.reason, '')) LIKE '%пульпит%'
					)::int AS has_ortho_therapy,
					COUNT(*) FILTER (
						WHERE a.status = 'completed'
						  AND (
							lower(coalesce(a.reason, '')) LIKE '%гигиен%' OR
							lower(coalesce(a.reason, '')) LIKE '%чистк%' OR
							lower(coalesce(a.reason, '')) LIKE '%air-flow%' OR
							lower(coalesce(a.reason, '')) LIKE '%ультразвук%'
						  )
					)::int AS has_hygiene
				FROM appointments a
				INNER JOIN active_patients ap ON ap.id = a.patient_id
				WHERE a.organization_id = ${organizationId}::uuid
				  AND a.is_training_sandbox = false
				GROUP BY a.patient_id
			),
			pay_agg AS (
				SELECT
					"payments".patient_id,
					GREATEST(0::bigint, COALESCE(SUM(${paymentSignedFlowKopecksSql()}), 0)::bigint) AS revenue_kop
				FROM payments "payments"
				INNER JOIN active_patients ap ON ap.id = "payments".patient_id
				WHERE "payments".organization_id = ${organizationId}::uuid
				  AND "payments".status IN ('paid', 'refunded')
				  AND ${isNotSandboxPaymentSql()}
				  AND COALESCE("payments".paid_at, "payments".created_at) >= ${oneYearAgoIso}::timestamptz
				  AND (
					COALESCE("payments".invoice_id, "payments".document_id) IS NULL
					OR NOT EXISTS (
						SELECT 1 FROM patient_invoices pi
						WHERE pi.id = COALESCE("payments".invoice_id, "payments".document_id)
						  AND pi.organization_id = ${organizationId}::uuid
						  AND pi.status IN ('voided', 'cancelled')
					)
				  )
				GROUP BY "payments".patient_id
			),
			patient_metrics AS (
				SELECT
					ap.id,
					COALESCE(aa.total_completed_visits, 0)::int AS total_completed_visits,
					COALESCE(aa.visits_past_12m, 0)::int AS visits_past_12m,
					COALESCE(aa.future_count, 0)::int AS future_count,
					COALESCE(aa.has_ortho_therapy, 0)::int AS has_ortho_therapy,
					COALESCE(aa.has_hygiene, 0)::int AS has_hygiene,
					CASE
						WHEN aa.last_completed_at IS NOT NULL
						THEN FLOOR(EXTRACT(EPOCH FROM (${refNowIso}::timestamptz - aa.last_completed_at)) / 86400)
						ELSE NULL
					END AS days_since_last_visit,
					CASE
						WHEN aa.last_hygiene_at IS NOT NULL
						THEN FLOOR(EXTRACT(EPOCH FROM (${refNowIso}::timestamptz - aa.last_hygiene_at)) / 86400)
						ELSE NULL
					END AS days_since_hygiene,
					COALESCE(pa.revenue_kop, 0::bigint) AS revenue_kop
				FROM active_patients ap
				LEFT JOIN appt_agg aa ON aa.patient_id = ap.id
				LEFT JOIN pay_agg pa ON pa.patient_id = ap.id
			)
			SELECT
				COUNT(*)::int AS all_active_count,
				COALESCE(SUM(revenue_kop), 0)::bigint AS total_revenue_kop,
				COUNT(*) FILTER (WHERE revenue_kop > 0)::int AS total_paid_patients_count,
				COUNT(*) FILTER (
					WHERE total_completed_visits > 0
					  AND days_since_last_visit IS NOT NULL
					  AND days_since_last_visit > 180
					  AND future_count = 0
				)::int AS no_visit_6m_count,
				COALESCE(SUM(revenue_kop) FILTER (
					WHERE total_completed_visits > 0
					  AND days_since_last_visit IS NOT NULL
					  AND days_since_last_visit > 180
					  AND future_count = 0
				), 0)::bigint AS no_visit_6m_revenue_kop,
				COUNT(*) FILTER (
					WHERE future_count = 0 AND (
						(days_since_hygiene IS NOT NULL AND days_since_hygiene > 180)
						OR (has_hygiene = 0 AND total_completed_visits > 0 AND days_since_last_visit IS NOT NULL AND days_since_last_visit > 180)
					)
				)::int AS missed_hygiene_count,
				COALESCE(SUM(revenue_kop) FILTER (
					WHERE future_count = 0 AND (
						(days_since_hygiene IS NOT NULL AND days_since_hygiene > 180)
						OR (has_hygiene = 0 AND total_completed_visits > 0 AND days_since_last_visit IS NOT NULL AND days_since_last_visit > 180)
					)
				), 0)::bigint AS missed_hygiene_revenue_kop,
				COUNT(*) FILTER (WHERE has_ortho_therapy > 0)::int AS ortho_therapy_count,
				COALESCE(SUM(revenue_kop) FILTER (WHERE has_ortho_therapy > 0), 0)::bigint AS ortho_therapy_revenue_kop,
				COUNT(*) FILTER (WHERE total_completed_visits = 0)::int AS no_visits_count,
				COUNT(*) FILTER (
					WHERE total_completed_visits > 0
					  AND days_since_last_visit IS NOT NULL
					  AND days_since_last_visit <= 90
					  AND visits_past_12m >= 3
					  AND revenue_kop >= 5000000
				)::int AS vip_count,
				COUNT(*) FILTER (
					WHERE total_completed_visits > 0
					  AND NOT (days_since_last_visit IS NOT NULL AND days_since_last_visit <= 90 AND visits_past_12m >= 3 AND revenue_kop >= 5000000)
					  AND days_since_last_visit IS NOT NULL
					  AND days_since_last_visit <= 180
					  AND visits_past_12m >= 2
				)::int AS loyal_count,
				COUNT(*) FILTER (
					WHERE total_completed_visits > 0
					  AND NOT (days_since_last_visit IS NOT NULL AND days_since_last_visit <= 90 AND visits_past_12m >= 3 AND revenue_kop >= 5000000)
					  AND NOT (days_since_last_visit IS NOT NULL AND days_since_last_visit <= 180 AND visits_past_12m >= 2)
					  AND days_since_last_visit IS NOT NULL
					  AND days_since_last_visit <= 90
					  AND visits_past_12m = 1
				)::int AS new_count,
				COUNT(*) FILTER (
					WHERE total_completed_visits > 0
					  AND NOT (days_since_last_visit IS NOT NULL AND days_since_last_visit <= 90 AND visits_past_12m >= 3 AND revenue_kop >= 5000000)
					  AND NOT (days_since_last_visit IS NOT NULL AND days_since_last_visit <= 180 AND visits_past_12m >= 2)
					  AND NOT (days_since_last_visit IS NOT NULL AND days_since_last_visit <= 90 AND visits_past_12m = 1)
					  AND days_since_last_visit IS NOT NULL
					  AND days_since_last_visit > 180
					  AND days_since_last_visit <= 365
				)::int AS sleeping_count,
				COUNT(*) FILTER (
					WHERE total_completed_visits > 0
					  AND NOT (days_since_last_visit IS NOT NULL AND days_since_last_visit <= 90 AND visits_past_12m >= 3 AND revenue_kop >= 5000000)
					  AND NOT (days_since_last_visit IS NOT NULL AND days_since_last_visit <= 180 AND visits_past_12m >= 2)
					  AND NOT (days_since_last_visit IS NOT NULL AND days_since_last_visit <= 90 AND visits_past_12m = 1)
					  AND NOT (days_since_last_visit IS NOT NULL AND days_since_last_visit > 180 AND days_since_last_visit <= 365)
				)::int AS lost_count
			FROM patient_metrics
		`);

	const result = executor
		? await runAggQuery(executor)
		: await withTenantReadCtx(organizationId, runAggQuery);
	const row = result.rows[0];

	const allActiveCount = toSafeInt(row?.all_active_count);
	const totalRevenueKop = toSafeInt(row?.total_revenue_kop);
	const totalPaidPatientsCount = toSafeInt(row?.total_paid_patients_count);
	const noVisit6mCount = toSafeInt(row?.no_visit_6m_count);
	const noVisit6mRevenueKop = toSafeInt(row?.no_visit_6m_revenue_kop);
	const missedHygieneCount = toSafeInt(row?.missed_hygiene_count);
	const missedHygieneRevenueKop = toSafeInt(row?.missed_hygiene_revenue_kop);
	const orthoTherapyCount = toSafeInt(row?.ortho_therapy_count);
	const orthoTherapyRevenueKop = toSafeInt(row?.ortho_therapy_revenue_kop);
	const noVisitsCount = toSafeInt(row?.no_visits_count);
	const vipCount = toSafeInt(row?.vip_count);
	const loyalCount = toSafeInt(row?.loyal_count);
	const newCount = toSafeInt(row?.new_count);
	const sleepingCount = toSafeInt(row?.sleeping_count);
	const lostCount = toSafeInt(row?.lost_count);

	const avgCheckKopecks = totalPaidPatientsCount > 0 ? Math.round(totalRevenueKop / totalPaidPatientsCount) : 0;

	const segments: MarketingSegmentMetric[] = [
		{
			id: "no_visit_6m",
			name: "Пациенты без визита > 6 мес.",
			count: noVisit6mCount,
			description: "Прошли лечение более полугода назад, требуется контрольный осмотр и гигиена",
			revenueKopecks: noVisit6mRevenueKop,
		},
		{
			id: "missed_hygiene",
			name: "Пропустили регулярную гигиену",
			count: missedHygieneCount,
			description: "Индивидуальный график профгигиены нарушен более чем на 2 месяца",
			revenueKopecks: missedHygieneRevenueKop,
		},
		{
			id: "ortho_therapy",
			name: "Ортодонтия и терапия",
			count: orthoTherapyCount,
			description: "Пациенты с активными или незавершенными планами терапевтического лечения",
			revenueKopecks: orthoTherapyRevenueKop,
		},
		{
			id: "all_active",
			name: "Вся активная база клиники",
			count: allActiveCount,
			description: "Все активные карточки пациентов клиники без объединённых дублей",
			revenueKopecks: totalRevenueKop,
		},
	];

	return {
		organizationId,
		totalActivePatients: allActiveCount,
		segments,
		rfm: {
			vipCount,
			loyalCount,
			newCount,
			sleepingCount,
			lostCount,
			noVisitsCount,
			totalRevenueKopecks: totalRevenueKop,
			avgCheckKopecks,
		},
		calculatedAt: refNowIso,
	};
}
