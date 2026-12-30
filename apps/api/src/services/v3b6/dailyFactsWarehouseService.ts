import {
	parseStrictFiniteNumber,
	toExactKopecks,
	type CashflowDailyBucket,
	type CashflowForecastPayload,
	type CashflowForecastQuery,
	type CohortLtvMonthlyRow,
	type CohortsLtvQuery,
	type WarehouseRecomputeBody,
} from "@dental/shared";
import { and, eq, gte, isNull, lte, sql } from "drizzle-orm";
import {
	paymentAbsKopecksSql,
	paymentFlowSignSql,
	paymentSignedFlowKopecksSql,
} from "../../db/paymentRefundSql.js";
import type { TenantDb } from "../../db/rls.js";
import { isNotSandboxPaymentSql } from "../finance/trainingSandboxIsolation.js";
import {
	analyticsDailyFacts,
	cashBoxes,
	cashOperations,
	clinics,
	dmsBillingRegistries,
	doctorPayrollStatements,
	installmentTranches,
	labSettlementActs,
	purchaseOrders,
} from "../../db/schema.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
	postgresKnowsTimeZone,
} from "../reports/managerReports/timezone.js";
import { PG_TIMEZONE_SQL_LITERALS } from "../reports/managerReports/pgTimeZoneLiterals.js";

function formatYmdInTimeZone(date: Date, timeZone: string): string {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(date);
}

function addDaysToYmd(ymd: string, deltaDays: number): string {
	const [yStr, mStr, dStr] = ymd.split("-");
	const y = Number.parseInt(yStr ?? "1970", 10);
	const m = Number.parseInt(mStr ?? "1", 10);
	const d = Number.parseInt(dStr ?? "1", 10);
	const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
	const yy = String(dt.getUTCFullYear()).padStart(4, "0");
	const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
	const dd = String(dt.getUTCDate()).padStart(2, "0");
	return `${yy}-${mm}-${dd}`;
}

function toSafeInt(val: unknown): number {
	if (typeof val === "number") {
		if (!Number.isFinite(val)) return 0;
		return Math.trunc(val);
	}
	if (typeof val === "bigint") {
		return Number(val);
	}
	if (typeof val === "string" && val.trim().length > 0) {
		const n = parseStrictFiniteNumber(val);
		return n !== null ? Math.trunc(n) : 0;
	}
	return 0;
}

async function resolveSafeClinicTimeZoneAndDefaultClinic(
	tx: TenantDb,
	organizationId: string,
	clinicId?: string,
): Promise<{ timezone: string; defaultClinicId: string | null }> {
	if (clinicId) {
		const [clinicRow] = await tx
			.select({ id: clinics.id, timezone: clinics.timezone })
			.from(clinics)
			.where(
				and(eq(clinics.organizationId, organizationId), eq(clinics.id, clinicId)),
			)
			.limit(1);
		if (clinicRow) {
			const validTz = await postgresKnowsTimeZone(clinicRow.timezone, tx);
			return {
				timezone: validTz ?? DEFAULT_CLINIC_TIME_ZONE,
				defaultClinicId: clinicRow.id,
			};
		}
	}

	const [firstClinic] = await tx
		.select({ id: clinics.id, timezone: clinics.timezone })
		.from(clinics)
		.where(eq(clinics.organizationId, organizationId))
		.limit(1);

	const fallbackTz =
		firstClinic?.timezone ?? (await clinicTimeZone(organizationId, tx));
	const validTz = await postgresKnowsTimeZone(fallbackTz, tx);
	return {
		timezone: validTz ?? DEFAULT_CLINIC_TIME_ZONE,
		defaultClinicId: firstClinic?.id ?? null,
	};
}

function getTzSqlLiteral(timezone: string) {
	return (
		PG_TIMEZONE_SQL_LITERALS.get(timezone) ??
		sql.raw(`'${DEFAULT_CLINIC_TIME_ZONE}'`)
	);
}

export async function recomputeDailyFactsInTx(
	tx: TenantDb,
	organizationId: string,
	options: WarehouseRecomputeBody = {},
): Promise<{ rowsUpserted: number; timezone: string }> {
	const { timezone, defaultClinicId } =
		await resolveSafeClinicTimeZoneAndDefaultClinic(
			tx,
			organizationId,
			options.clinicId,
		);
	if (!defaultClinicId) {
		return { rowsUpserted: 0, timezone };
	}

	const tzLiteral = getTzSqlLiteral(timezone);
	const todayYmd = formatYmdInTimeZone(new Date(), timezone);
	const fromDate = options.fromDate ?? addDaysToYmd(todayYmd, -30);
	const toDate = options.toDate ?? todayYmd;

	const clinicFilterSql = options.clinicId
		? sql`AND k.resolved_clinic_id = ${options.clinicId}::uuid`
		: sql``;
	const signExpr = paymentFlowSignSql();
	const absKopExpr = paymentAbsKopecksSql();
	const signedFlowExpr = paymentSignedFlowKopecksSql();
	const notSandboxPaymentSql = isNotSandboxPaymentSql();
	const notVoidedInvoicePaymentSql = sql`(
		COALESCE("payments".invoice_id, "payments".document_id) IS NULL
		OR NOT EXISTS (
			SELECT 1 FROM patient_invoices pi
			WHERE pi.id = COALESCE("payments".invoice_id, "payments".document_id)
				AND pi.organization_id = ${organizationId}::uuid
				AND pi.status IN ('voided', 'cancelled')
		)
	)`;

	const upsertResult = await tx.execute(sql`
		WITH clinic_tz AS (
			SELECT
				c.id AS clinic_id,
				COALESCE(
					(SELECT name FROM pg_timezone_names WHERE name = c.timezone LIMIT 1),
					${DEFAULT_CLINIC_TIME_ZONE}
				) AS tz
			FROM clinics c
			WHERE c.organization_id = ${organizationId}::uuid
		),
		-- Table alias MUST stay "payments" because paymentFlowSignSql() / isNotSandboxPaymentSql() reference "payments".*
		payment_facts AS (
			SELECT
				COALESCE("payments".clinic_id, ${defaultClinicId}::uuid) AS resolved_clinic_id,
				("payments".paid_at AT TIME ZONE COALESCE(ct.tz, ${tzLiteral}))::date AS fact_date,
				COALESCE(a.doctor_user_id, vd.doctor_id) AS doctor_user_id,
				SUM(CASE WHEN ${signExpr} = 1 THEN ${absKopExpr} ELSE 0::bigint END)::bigint AS gross_revenue_kopecks,
				SUM(${signedFlowExpr})::bigint AS net_revenue_kopecks,
				SUM(CASE WHEN ${signExpr} = 1 AND "payments".method = 'cash' THEN ${absKopExpr} ELSE 0::bigint END)::bigint AS cash_collected_kopecks,
				SUM(CASE WHEN ${signExpr} = 1 AND "payments".method = 'card' THEN ${absKopExpr} ELSE 0::bigint END)::bigint AS card_collected_kopecks,
				SUM(CASE WHEN ${signExpr} = 1 AND "payments".method = 'online' THEN ${absKopExpr} ELSE 0::bigint END)::bigint AS sbp_collected_kopecks,
				SUM(CASE WHEN ${signExpr} = -1 THEN ${absKopExpr} ELSE 0::bigint END)::bigint AS refunds_kopecks
			FROM payments "payments"
			LEFT JOIN clinic_tz ct ON ct.clinic_id = COALESCE("payments".clinic_id, ${defaultClinicId}::uuid)
			LEFT JOIN visits v ON v.id = "payments".visit_id AND v.organization_id = "payments".organization_id AND v.is_training_sandbox = false
			LEFT JOIN appointments a ON a.id = v.appointment_id AND a.organization_id = "payments".organization_id AND a.is_training_sandbox = false
			LEFT JOIN LATERAL (
				SELECT d.doctor_id
				FROM visit_diaries d
				WHERE d.visit_id = v.id AND d.organization_id = v.organization_id
				ORDER BY d.created_at DESC
				LIMIT 1
			) vd ON TRUE
			WHERE "payments".organization_id = ${organizationId}::uuid
				AND "payments".status IN ('paid', 'refunded')
				AND ${notSandboxPaymentSql}
				AND ${notVoidedInvoicePaymentSql}
				AND ("payments".paid_at AT TIME ZONE COALESCE(ct.tz, ${tzLiteral}))::date BETWEEN ${fromDate}::date AND ${toDate}::date
			GROUP BY 1, 2, 3
		),
		visit_facts AS (
			SELECT
				${defaultClinicId}::uuid AS resolved_clinic_id,
				(COALESCE(v.signed_at, v.created_at) AT TIME ZONE ${tzLiteral})::date AS fact_date,
				COALESCE(a.doctor_user_id, vd.doctor_id) AS doctor_user_id,
				COUNT(*) FILTER (WHERE v.status = 'signed')::integer AS visits_completed,
				COALESCE(SUM(
					CASE
						WHEN v.status = 'signed' AND a.starts_at IS NOT NULL AND a.ends_at IS NOT NULL
						THEN GREATEST(0, EXTRACT(EPOCH FROM (a.ends_at - a.starts_at)) / 60)::integer
						ELSE 0
					END
				), 0)::integer AS chair_minutes_occupied
			FROM visits v
			JOIN patients pt ON pt.id = v.patient_id AND pt.is_training_sandbox = false
			LEFT JOIN appointments a ON a.id = v.appointment_id AND a.organization_id = v.organization_id AND a.is_training_sandbox = false
			LEFT JOIN LATERAL (
				SELECT d.doctor_id
				FROM visit_diaries d
				WHERE d.visit_id = v.id AND d.organization_id = v.organization_id
				ORDER BY d.created_at DESC
				LIMIT 1
			) vd ON TRUE
			WHERE v.organization_id = ${organizationId}::uuid
				AND v.is_training_sandbox = false
				AND (COALESCE(v.signed_at, v.created_at) AT TIME ZONE ${tzLiteral})::date BETWEEN ${fromDate}::date AND ${toDate}::date
			GROUP BY 1, 2, 3
		),
		no_show_facts AS (
			SELECT
				${defaultClinicId}::uuid AS resolved_clinic_id,
				(a.starts_at AT TIME ZONE ${tzLiteral})::date AS fact_date,
				a.doctor_user_id,
				COUNT(*) FILTER (WHERE a.status = 'no_show')::integer AS visits_no_show
			FROM appointments a
			LEFT JOIN patients pt ON pt.id = a.patient_id
			WHERE a.organization_id = ${organizationId}::uuid
				AND a.is_training_sandbox = false
				AND (pt.id IS NULL OR pt.is_training_sandbox = false)
				AND (a.starts_at AT TIME ZONE ${tzLiteral})::date BETWEEN ${fromDate}::date AND ${toDate}::date
			GROUP BY 1, 2, 3
		),
		discount_facts AS (
			SELECT
				COALESCE(pi.clinic_id, ${defaultClinicId}::uuid) AS resolved_clinic_id,
				(COALESCE(pi.paid_at, pi.issued_at, pi.created_at) AT TIME ZONE ${tzLiteral})::date AS fact_date,
				COALESCE(a.doctor_user_id, NULL::uuid) AS doctor_user_id,
				COALESCE(SUM(GREATEST(0, (ii.unit_price_kopecks * COALESCE(ii.quantity, 1))::bigint - ii.total_price_kopecks)), 0)::bigint AS discounts_kopecks
			FROM invoice_items ii
			JOIN patient_invoices pi ON pi.id = ii.invoice_id AND pi.organization_id = ii.organization_id
			JOIN patients pt ON pt.id = pi.patient_id AND pt.is_training_sandbox = false
			LEFT JOIN visits v ON v.id = pi.visit_id AND v.organization_id = pi.organization_id AND v.is_training_sandbox = false
			LEFT JOIN appointments a ON a.id = v.appointment_id AND a.organization_id = pi.organization_id AND a.is_training_sandbox = false
			WHERE ii.organization_id = ${organizationId}::uuid
				AND pi.is_training_sandbox = false
				AND (COALESCE(pi.paid_at, pi.issued_at, pi.created_at) AT TIME ZONE ${tzLiteral})::date BETWEEN ${fromDate}::date AND ${toDate}::date
			GROUP BY 1, 2, 3
		),
		cogs_facts AS (
			SELECT
				${defaultClinicId}::uuid AS resolved_clinic_id,
				(it.created_at AT TIME ZONE ${tzLiteral})::date AS fact_date,
				COALESCE(a.doctor_user_id, it.user_id) AS doctor_user_id,
				COALESCE(SUM(ABS(COALESCE(it.quantity_changed, it.qty, 0)) * it.unit_cost_kopecks), 0)::bigint AS cogs_materials_kopecks
			FROM inventory_transactions it
			LEFT JOIN visits v ON v.id = it.visit_id AND v.organization_id = it.organization_id
			LEFT JOIN appointments a ON a.id = v.appointment_id AND a.organization_id = it.organization_id
			WHERE it.organization_id = ${organizationId}::uuid
				AND it.transaction_type IN ('writeoff', 'consumption', 'issue', 'expense')
				AND (v.id IS NULL OR v.is_training_sandbox = false)
				AND (it.created_at AT TIME ZONE ${tzLiteral})::date BETWEEN ${fromDate}::date AND ${toDate}::date
			GROUP BY 1, 2, 3
		),
		all_keys AS (
			SELECT resolved_clinic_id, fact_date, doctor_user_id FROM payment_facts
			UNION
			SELECT resolved_clinic_id, fact_date, doctor_user_id FROM visit_facts
			UNION
			SELECT resolved_clinic_id, fact_date, doctor_user_id FROM no_show_facts
			UNION
			SELECT resolved_clinic_id, fact_date, doctor_user_id FROM discount_facts
			UNION
			SELECT resolved_clinic_id, fact_date, doctor_user_id FROM cogs_facts
		),
		merged AS (
			SELECT
				k.resolved_clinic_id,
				k.fact_date,
				k.doctor_user_id,
				COALESCE(pf.gross_revenue_kopecks, 0)::bigint AS gross_revenue_kopecks,
				COALESCE(pf.net_revenue_kopecks, 0)::bigint AS net_revenue_kopecks,
				COALESCE(pf.cash_collected_kopecks, 0)::bigint AS cash_collected_kopecks,
				COALESCE(pf.card_collected_kopecks, 0)::bigint AS card_collected_kopecks,
				COALESCE(pf.sbp_collected_kopecks, 0)::bigint AS sbp_collected_kopecks,
				COALESCE(pf.refunds_kopecks, 0)::bigint AS refunds_kopecks,
				COALESCE(df.discounts_kopecks, 0)::bigint AS discounts_kopecks,
				COALESCE(cf.cogs_materials_kopecks, 0)::bigint AS cogs_materials_kopecks,
				COALESCE(vf.visits_completed, 0)::integer AS visits_completed,
				COALESCE(nf.visits_no_show, 0)::integer AS visits_no_show,
				COALESCE(vf.chair_minutes_occupied, 0)::integer AS chair_minutes_occupied
			FROM all_keys k
			LEFT JOIN payment_facts pf ON pf.resolved_clinic_id = k.resolved_clinic_id AND pf.fact_date = k.fact_date AND pf.doctor_user_id IS NOT DISTINCT FROM k.doctor_user_id
			LEFT JOIN visit_facts vf ON vf.resolved_clinic_id = k.resolved_clinic_id AND vf.fact_date = k.fact_date AND vf.doctor_user_id IS NOT DISTINCT FROM k.doctor_user_id
			LEFT JOIN no_show_facts nf ON nf.resolved_clinic_id = k.resolved_clinic_id AND nf.fact_date = k.fact_date AND nf.doctor_user_id IS NOT DISTINCT FROM k.doctor_user_id
			LEFT JOIN discount_facts df ON df.resolved_clinic_id = k.resolved_clinic_id AND df.fact_date = k.fact_date AND df.doctor_user_id IS NOT DISTINCT FROM k.doctor_user_id
			LEFT JOIN cogs_facts cf ON cf.resolved_clinic_id = k.resolved_clinic_id AND cf.fact_date = k.fact_date AND cf.doctor_user_id IS NOT DISTINCT FROM k.doctor_user_id
			WHERE 1 = 1 ${clinicFilterSql}
		)
		INSERT INTO analytics_daily_facts (
			organization_id,
			clinic_id,
			fact_date,
			doctor_user_id,
			gross_revenue_kopecks,
			net_revenue_kopecks,
			cash_collected_kopecks,
			card_collected_kopecks,
			sbp_collected_kopecks,
			refunds_kopecks,
			discounts_kopecks,
			cogs_materials_kopecks,
			visits_completed,
			visits_no_show,
			chair_minutes_occupied,
			updated_at
		)
		SELECT
			${organizationId}::uuid,
			m.resolved_clinic_id,
			m.fact_date,
			m.doctor_user_id,
			m.gross_revenue_kopecks,
			m.net_revenue_kopecks,
			m.cash_collected_kopecks,
			m.card_collected_kopecks,
			m.sbp_collected_kopecks,
			m.refunds_kopecks,
			m.discounts_kopecks,
			m.cogs_materials_kopecks,
			m.visits_completed,
			m.visits_no_show,
			m.chair_minutes_occupied,
			NOW()
		FROM merged m
		ON CONFLICT (organization_id, clinic_id, fact_date, doctor_user_id)
		DO UPDATE SET
			gross_revenue_kopecks = EXCLUDED.gross_revenue_kopecks,
			net_revenue_kopecks = EXCLUDED.net_revenue_kopecks,
			cash_collected_kopecks = EXCLUDED.cash_collected_kopecks,
			card_collected_kopecks = EXCLUDED.card_collected_kopecks,
			sbp_collected_kopecks = EXCLUDED.sbp_collected_kopecks,
			refunds_kopecks = EXCLUDED.refunds_kopecks,
			discounts_kopecks = EXCLUDED.discounts_kopecks,
			cogs_materials_kopecks = EXCLUDED.cogs_materials_kopecks,
			visits_completed = EXCLUDED.visits_completed,
			visits_no_show = EXCLUDED.visits_no_show,
			chair_minutes_occupied = EXCLUDED.chair_minutes_occupied,
			updated_at = NOW()
		RETURNING id
	`);

	return {
		rowsUpserted: upsertResult.rows.length,
		timezone,
	};
}

export async function getCohortLtvReportInTx(
	tx: TenantDb,
	organizationId: string,
	query: CohortsLtvQuery,
): Promise<{
	timezone: string;
	clinicId: string | null;
	fromYm: string | null;
	toYm: string | null;
	cohorts: CohortLtvMonthlyRow[];
}> {
	const { timezone } = await resolveSafeClinicTimeZoneAndDefaultClinic(
		tx,
		organizationId,
		query.clinicId,
	);
	const tzLiteral = getTzSqlLiteral(timezone);

	const fromYmFilter = query.fromYm
		? sql`AND to_char((pt_cohort.cohort_start_at AT TIME ZONE ${tzLiteral}), 'YYYY-MM') >= ${query.fromYm}`
		: sql``;
	const toYmFilter = query.toYm
		? sql`AND to_char((pt_cohort.cohort_start_at AT TIME ZONE ${tzLiteral}), 'YYYY-MM') <= ${query.toYm}`
		: sql``;
	const paymentClinicFilter = query.clinicId
		? sql`AND "payments".clinic_id = ${query.clinicId}::uuid`
		: sql``;
	const signExpr = paymentFlowSignSql();
	const signedFlowExpr = paymentSignedFlowKopecksSql();
	const notSandboxPaymentSql = isNotSandboxPaymentSql();
	const notVoidedInvoicePaymentSql = sql`(
		COALESCE("payments".invoice_id, "payments".document_id) IS NULL
		OR NOT EXISTS (
			SELECT 1 FROM patient_invoices pi
			WHERE pi.id = COALESCE("payments".invoice_id, "payments".document_id)
				AND pi.organization_id = ${organizationId}::uuid
				AND pi.status IN ('voided', 'cancelled')
		)
	)`;
	const safeSignedFlowExpr = sql`CASE WHEN "payments".id IS NOT NULL THEN ${signedFlowExpr} ELSE 0::bigint END`;

	// Table alias MUST stay "payments" because paymentFlowSignSql() / isNotSandboxPaymentSql() reference "payments".*
	const result = await tx.execute(sql`
		WITH valid_patients AS (
			SELECT pt.id
			FROM patients pt
			WHERE pt.organization_id = ${organizationId}::uuid
				AND pt.is_training_sandbox = false
		),
		first_touch AS (
			SELECT
				vp.id AS patient_id,
				LEAST(
					MIN(CASE WHEN v.status = 'signed' AND v.is_training_sandbox = false THEN COALESCE(v.signed_at, v.created_at) END),
					MIN("payments".paid_at)
				) AS cohort_start_at,
				COUNT(DISTINCT (COALESCE(v.signed_at, v.created_at) AT TIME ZONE ${tzLiteral})::date)
					FILTER (WHERE v.status = 'signed' AND v.is_training_sandbox = false) AS visit_days,
				COUNT(DISTINCT ("payments".paid_at AT TIME ZONE ${tzLiteral})::date)
					FILTER (WHERE "payments".id IS NOT NULL AND ${signExpr} = 1) AS payment_days
			FROM valid_patients vp
			LEFT JOIN visits v ON v.patient_id = vp.id AND v.organization_id = ${organizationId}::uuid
			LEFT JOIN payments "payments" ON "payments".patient_id = vp.id
				AND "payments".organization_id = ${organizationId}::uuid
				AND "payments".status IN ('paid', 'refunded')
				AND ${notSandboxPaymentSql}
				AND ${notVoidedInvoicePaymentSql}
				${paymentClinicFilter}
			GROUP BY vp.id
			HAVING LEAST(
				MIN(CASE WHEN v.status = 'signed' AND v.is_training_sandbox = false THEN COALESCE(v.signed_at, v.created_at) END),
				MIN("payments".paid_at)
			) IS NOT NULL
		),
		pt_cohort AS (
			SELECT
				ft.patient_id,
				ft.cohort_start_at,
				to_char((ft.cohort_start_at AT TIME ZONE ${tzLiteral}), 'YYYY-MM') AS cohort_ym,
				(ft.visit_days >= 2 OR ft.payment_days >= 2) AS is_returned
			FROM first_touch ft
		),
		patient_revenue AS (
			SELECT
				pc.patient_id,
				pc.cohort_ym,
				pc.is_returned,
				COALESCE(SUM(${safeSignedFlowExpr}), 0)::bigint AS total_rev_kopecks,
				COALESCE(SUM(CASE WHEN "payments".paid_at <= pc.cohort_start_at + INTERVAL '30 days' THEN ${safeSignedFlowExpr} ELSE 0::bigint END), 0)::bigint AS m1_rev_kopecks,
				COALESCE(SUM(CASE WHEN "payments".paid_at <= pc.cohort_start_at + INTERVAL '90 days' THEN ${safeSignedFlowExpr} ELSE 0::bigint END), 0)::bigint AS m3_rev_kopecks,
				COALESCE(SUM(CASE WHEN "payments".paid_at <= pc.cohort_start_at + INTERVAL '180 days' THEN ${safeSignedFlowExpr} ELSE 0::bigint END), 0)::bigint AS m6_rev_kopecks,
				COALESCE(SUM(CASE WHEN "payments".paid_at <= pc.cohort_start_at + INTERVAL '365 days' THEN ${safeSignedFlowExpr} ELSE 0::bigint END), 0)::bigint AS m12_rev_kopecks
			FROM pt_cohort pc
			LEFT JOIN payments "payments" ON "payments".patient_id = pc.patient_id
				AND "payments".organization_id = ${organizationId}::uuid
				AND "payments".status IN ('paid', 'refunded')
				AND ${notSandboxPaymentSql}
				AND ${notVoidedInvoicePaymentSql}
				${paymentClinicFilter}
			WHERE 1 = 1
				${fromYmFilter}
				${toYmFilter}
			GROUP BY pc.patient_id, pc.cohort_ym, pc.is_returned
		)
		SELECT
			cohort_ym,
			COUNT(*)::integer AS patients_count,
			COUNT(*) FILTER (WHERE is_returned)::integer AS returned_patients_count,
			COALESCE(SUM(total_rev_kopecks), 0)::bigint AS total_revenue_kopecks,
			COALESCE(SUM(m1_rev_kopecks), 0)::bigint AS sum_m1_kopecks,
			COALESCE(SUM(m3_rev_kopecks), 0)::bigint AS sum_m3_kopecks,
			COALESCE(SUM(m6_rev_kopecks), 0)::bigint AS sum_m6_kopecks,
			COALESCE(SUM(m12_rev_kopecks), 0)::bigint AS sum_m12_kopecks
		FROM patient_revenue
		GROUP BY cohort_ym
		ORDER BY cohort_ym ASC
	`);

	const cohorts: CohortLtvMonthlyRow[] = result.rows.map((row) => {
		const patientsCount = toSafeInt(row.patients_count);
		const returnedPatientsCount = toSafeInt(row.returned_patients_count);
		const totalRevenueKopecks = toExactKopecks(
			toSafeInt(row.total_revenue_kopecks),
		);
		const safeDiv = (sumKop: number): number =>
			patientsCount > 0 ? Math.trunc(sumKop / patientsCount) : 0;

		return {
			cohortYm: typeof row.cohort_ym === "string" ? row.cohort_ym : "",
			patientsCount,
			returnedPatientsCount,
			retentionRateBps:
				patientsCount > 0
					? Math.round((returnedPatientsCount * 10000) / patientsCount)
					: 0,
			totalRevenueKopecks,
			ltvM1Kopecks: safeDiv(toSafeInt(row.sum_m1_kopecks)),
			ltvM3Kopecks: safeDiv(toSafeInt(row.sum_m3_kopecks)),
			ltvM6Kopecks: safeDiv(toSafeInt(row.sum_m6_kopecks)),
			ltvM12Kopecks: safeDiv(toSafeInt(row.sum_m12_kopecks)),
		};
	});

	return {
		timezone,
		clinicId: query.clinicId ?? null,
		fromYm: query.fromYm ?? null,
		toYm: query.toYm ?? null,
		cohorts,
	};
}

export async function getCashflowForecastInTx(
	tx: TenantDb,
	organizationId: string,
	query: CashflowForecastQuery,
): Promise<CashflowForecastPayload> {
	const horizonDays: 30 | 60 = query.horizonDays === 60 ? 60 : 30;
	const { timezone } = await resolveSafeClinicTimeZoneAndDefaultClinic(
		tx,
		organizationId,
		query.clinicId,
	);
	const tzLiteral = getTzSqlLiteral(timezone);
	const todayYmd = formatYmdInTimeZone(new Date(), timezone);
	const endYmd = addDaysToYmd(todayYmd, horizonDays - 1);

	const datesList: string[] = [];
	const bucketMap = new Map<
		string,
		{
			scheduledAppointmentsInflowKopecks: number;
			installmentsInflowKopecks: number;
			dmsInflowKopecks: number;
			payrollOutflowKopecks: number;
			labOutflowKopecks: number;
			supplyOutflowKopecks: number;
			recurringExpensesOutflowKopecks: number;
		}
	>();

	for (let i = 0; i < horizonDays; i++) {
		const ymd = addDaysToYmd(todayYmd, i);
		datesList.push(ymd);
		bucketMap.set(ymd, {
			scheduledAppointmentsInflowKopecks: 0,
			installmentsInflowKopecks: 0,
			dmsInflowKopecks: 0,
			payrollOutflowKopecks: 0,
			labOutflowKopecks: 0,
			supplyOutflowKopecks: 0,
			recurringExpensesOutflowKopecks: 0,
		});
	}

	const clampBucketYmd = (rawYmd: string): string => {
		if (rawYmd < todayYmd) return todayYmd;
		if (rawYmd > endYmd) return endYmd;
		return rawYmd;
	};

	// 1. Opening cash balance from cash_boxes
	const activeBoxes = await tx
		.select({
			id: cashBoxes.id,
			balanceKopecks: cashBoxes.balanceKopecks,
		})
		.from(cashBoxes)
		.where(eq(cashBoxes.organizationId, organizationId));

	let openingCashBalanceKopecks = 0;
	for (const box of activeBoxes) {
		openingCashBalanceKopecks += toSafeInt(box.balanceKopecks);
	}

	// 2. Historical average check per completed visit (non-sandbox) as deterministic fallback
	const [avgFactRow] = await tx
		.select({
			totalNet: sql<string>`COALESCE(SUM(${analyticsDailyFacts.netRevenueKopecks}), 0)::text`,
			totalVisits: sql<string>`COALESCE(SUM(${analyticsDailyFacts.visitsCompleted}), 0)::text`,
		})
		.from(analyticsDailyFacts)
		.where(
			and(
				eq(analyticsDailyFacts.organizationId, organizationId),
				query.clinicId
					? eq(analyticsDailyFacts.clinicId, query.clinicId)
					: sql`1 = 1`,
			),
		);

	const totalFactNet = toSafeInt(avgFactRow?.totalNet);
	const totalFactVisits = toSafeInt(avgFactRow?.totalVisits);
	const avgVisitTicketKopecks =
		totalFactVisits > 0 && totalFactNet > 0
			? Math.trunc(totalFactNet / totalFactVisits)
			: 0;

	// 3. Scheduled appointments inflow (non-sandbox)
	const scheduledRes = await tx.execute(sql`
		SELECT
			(a.starts_at AT TIME ZONE ${tzLiteral})::date::text AS appt_date,
			COALESCE(SUM(
				COALESCE(
					(SELECT SUM(tp.total_price_kopecks) FROM treatment_plans tp JOIN patients tpt ON tpt.id = tp.patient_id WHERE tp.id = a.treatment_plan_id AND tp.organization_id = a.organization_id AND tpt.is_training_sandbox = false),
					${avgVisitTicketKopecks}::bigint
				)
			), 0)::bigint AS planned_kopecks
		FROM appointments a
		LEFT JOIN patients pt ON pt.id = a.patient_id
		WHERE a.organization_id = ${organizationId}::uuid
			AND a.is_training_sandbox = false
			AND (pt.id IS NULL OR pt.is_training_sandbox = false)
			AND a.status IN ('planned', 'confirmed', 'arrived', 'in_treatment')
			AND (a.starts_at AT TIME ZONE ${tzLiteral})::date BETWEEN ${todayYmd}::date AND ${endYmd}::date
		GROUP BY 1
	`);

	for (const row of scheduledRes.rows) {
		const ymd = typeof row.appt_date === "string" ? row.appt_date : "";
		const bucket = bucketMap.get(ymd);
		if (bucket) {
			bucket.scheduledAppointmentsInflowKopecks += Math.max(
				0,
				toSafeInt(row.planned_kopecks),
			);
		}
	}

	// 4. Unpaid installment tranches
	const trancheRows = await tx
		.select({
			amountKopecks: installmentTranches.amountKopecks,
			paidAmountKopecks: installmentTranches.paidAmountKopecks,
			dueDate: installmentTranches.dueDate,
		})
		.from(installmentTranches)
		.where(
			and(
				eq(installmentTranches.organizationId, organizationId),
				eq(installmentTranches.isPaid, false),
				lte(
					installmentTranches.dueDate,
					new Date(Date.now() + (horizonDays + 1) * 86_400_000),
				),
			),
		);

	for (const tr of trancheRows) {
		const remaining = Math.max(
			0,
			toSafeInt(tr.amountKopecks) - toSafeInt(tr.paidAmountKopecks),
		);
		if (remaining <= 0) continue;
		const dueYmd = formatYmdInTimeZone(tr.dueDate, timezone);
		if (dueYmd > endYmd) continue;
		const bucket = bucketMap.get(clampBucketYmd(dueYmd));
		if (bucket) {
			bucket.installmentsInflowKopecks += remaining;
		}
	}

	// 5. Pending DMS registries settlement
	const dmsRows = await tx
		.select({
			periodEnd: dmsBillingRegistries.periodEnd,
			totalInsurerClaimedKopecks:
				dmsBillingRegistries.totalInsurerClaimedKopecks,
			totalInsurerAcceptedKopecks:
				dmsBillingRegistries.totalInsurerAcceptedKopecks,
			status: dmsBillingRegistries.status,
		})
		.from(dmsBillingRegistries)
		.where(
			and(
				eq(dmsBillingRegistries.organizationId, organizationId),
				sql`${dmsBillingRegistries.status} IN ('submitted', 'accepted', 'partially_paid')`,
			),
		);

	for (const dms of dmsRows) {
		const expectedKop =
			toSafeInt(dms.totalInsurerAcceptedKopecks) > 0
				? toSafeInt(dms.totalInsurerAcceptedKopecks)
				: toSafeInt(dms.totalInsurerClaimedKopecks);
		if (expectedKop <= 0) continue;
		const settleYmd = /^\d{4}-\d{2}-\d{2}$/.test(dms.periodEnd)
			? addDaysToYmd(dms.periodEnd, 14)
			: addDaysToYmd(todayYmd, 7);
		if (settleYmd > endYmd) continue;
		const bucket = bucketMap.get(clampBucketYmd(settleYmd));
		if (bucket) {
			bucket.dmsInflowKopecks += expectedKop;
		}
	}

	// 6. Unpaid finalized payroll statements
	const unpaidPayrolls = await tx
		.select({
			netPayoutKopecks: doctorPayrollStatements.netPayoutKopecks,
		})
		.from(doctorPayrollStatements)
		.where(
			and(
				eq(doctorPayrollStatements.organizationId, organizationId),
				eq(doctorPayrollStatements.isFinalized, true),
				isNull(doctorPayrollStatements.paidAt),
			),
		);
	let payrollTotalKop = 0;
	for (const p of unpaidPayrolls) {
		payrollTotalKop += Math.max(0, toSafeInt(p.netPayoutKopecks));
	}
	if (payrollTotalKop > 0) {
		const payoutYmd = addDaysToYmd(todayYmd, Math.min(5, horizonDays - 1));
		const bucket = bucketMap.get(payoutYmd);
		if (bucket) {
			bucket.payrollOutflowKopecks += payrollTotalKop;
		}
	}

	// 7. Approved / sent lab settlement acts
	const unpaidLabActs = await tx
		.select({
			netPayableKopecks: labSettlementActs.netPayableKopecks,
		})
		.from(labSettlementActs)
		.where(
			and(
				eq(labSettlementActs.organizationId, organizationId),
				sql`${labSettlementActs.status} IN ('approved', 'sent_to_lab')`,
			),
		);
	let labTotalKop = 0;
	for (const act of unpaidLabActs) {
		labTotalKop += Math.max(0, toSafeInt(act.netPayableKopecks));
	}
	if (labTotalKop > 0) {
		const labDueYmd = addDaysToYmd(todayYmd, Math.min(7, horizonDays - 1));
		const bucket = bucketMap.get(labDueYmd);
		if (bucket) {
			bucket.labOutflowKopecks += labTotalKop;
		}
	}

	// 8. Open supply purchase orders
	const openPos = await tx
		.select({
			totalKopecks: purchaseOrders.totalKopecks,
		})
		.from(purchaseOrders)
		.where(
			and(
				eq(purchaseOrders.organizationId, organizationId),
				sql`${purchaseOrders.status} IN ('draft', 'sent', 'partially_received')`,
			),
		);
	let poTotalKop = 0;
	for (const po of openPos) {
		poTotalKop += Math.max(0, toSafeInt(po.totalKopecks));
	}
	if (poTotalKop > 0) {
		const poDueYmd = addDaysToYmd(todayYmd, Math.min(10, horizonDays - 1));
		const bucket = bucketMap.get(poDueYmd);
		if (bucket) {
			bucket.supplyOutflowKopecks += poTotalKop;
		}
	}

	// 9. Recurring monthly expenses from cash_operations
	const lookbackStart = new Date(Date.now() - 45 * 86_400_000);
	const expenseOps = await tx
		.select({
			amountKopecks: cashOperations.amountKopecks,
			createdAt: cashOperations.createdAt,
			metadata: cashOperations.metadata,
		})
		.from(cashOperations)
		.where(
			and(
				eq(cashOperations.organizationId, organizationId),
				eq(cashOperations.operationType, "expense"),
				gte(cashOperations.createdAt, lookbackStart),
				sql`${cashOperations.metadata}->>'periodicity' = 'monthly'`,
			),
		);

	for (const exp of expenseOps) {
		const amt = Math.max(0, toSafeInt(exp.amountKopecks));
		if (amt <= 0) continue;
		const origYmd = formatYmdInTimeZone(exp.createdAt, timezone);
		const origDay = Number.parseInt(origYmd.slice(8, 10), 10);
		for (const ymd of datesList) {
			const day = Number.parseInt(ymd.slice(8, 10), 10);
			if (day === origDay && ymd > origYmd) {
				const bucket = bucketMap.get(ymd);
				if (bucket) {
					bucket.recurringExpensesOutflowKopecks += amt;
				}
			}
		}
	}

	let runningBalance = openingCashBalanceKopecks;
	let totalExpectedInflowKopecks = 0;
	let totalExpectedOutflowKopecks = 0;
	const cashGapDates: string[] = [];
	const dailyBuckets: CashflowDailyBucket[] = [];

	for (const date of datesList) {
		const b = bucketMap.get(date);
		if (!b) continue;
		const plannedInflowKopecks =
			b.scheduledAppointmentsInflowKopecks +
			b.installmentsInflowKopecks +
			b.dmsInflowKopecks;
		const plannedOutflowKopecks =
			b.payrollOutflowKopecks +
			b.labOutflowKopecks +
			b.supplyOutflowKopecks +
			b.recurringExpensesOutflowKopecks;
		const netDeltaKopecks = plannedInflowKopecks - plannedOutflowKopecks;
		runningBalance += netDeltaKopecks;
		totalExpectedInflowKopecks += plannedInflowKopecks;
		totalExpectedOutflowKopecks += plannedOutflowKopecks;
		if (runningBalance < 0) {
			cashGapDates.push(date);
		}
		dailyBuckets.push({
			date,
			plannedInflowKopecks,
			scheduledAppointmentsInflowKopecks:
				b.scheduledAppointmentsInflowKopecks,
			installmentsInflowKopecks: b.installmentsInflowKopecks,
			dmsInflowKopecks: b.dmsInflowKopecks,
			plannedOutflowKopecks,
			payrollOutflowKopecks: b.payrollOutflowKopecks,
			labOutflowKopecks: b.labOutflowKopecks,
			supplyOutflowKopecks: b.supplyOutflowKopecks,
			recurringExpensesOutflowKopecks: b.recurringExpensesOutflowKopecks,
			netDeltaKopecks,
			cumulativeBalanceKopecks: runningBalance,
		});
	}

	return {
		horizonDays,
		clinicId: query.clinicId ?? null,
		timezone,
		openingCashBalanceKopecks,
		totalExpectedInflowKopecks,
		totalExpectedOutflowKopecks,
		projectedClosingBalanceKopecks: runningBalance,
		cashGapDates,
		dailyBuckets,
	};
}
