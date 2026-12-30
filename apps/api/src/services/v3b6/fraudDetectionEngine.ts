import {
	parseStrictFiniteNumber,
	type ListFraudAuditAlertsQuery,
	type ResolveFraudAuditAlertBody,
	type RunFraudAuditScanBody,
	type V3B6AnomalyRuleCode,
	type V3B6AnomalySeverity,
} from "@dental/shared";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import {
	paymentAbsKopecksSql,
	paymentFlowSignSql,
} from "../../db/paymentRefundSql.js";
import type { TenantDb } from "../../db/rls.js";
import { clinicAnomalyAlerts, clinics, users } from "../../db/schema.js";
import { isNotSandboxPaymentSql } from "../finance/trainingSandboxIsolation.js";
import {
	enrichFraudAuditAlertsInTx,
	type EnrichedFraudAuditAlert,
} from "./fraudAlertContextEnricher.js";
import { reconcileOrganizationLedgerIntegrityInTx } from "../finance/ledgerIntegrityReconciler.js";
import { PG_TIMEZONE_SQL_LITERALS } from "../reports/managerReports/pgTimeZoneLiterals.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
	postgresKnowsTimeZone,
} from "../reports/managerReports/timezone.js";

function toSafeInt(val: unknown): number {
	if (typeof val === "number") return Number.isFinite(val) ? Math.trunc(val) : 0;
	if (typeof val === "bigint") return Number(val);
	if (typeof val === "string" && val.trim().length > 0) {
		const n = parseStrictFiniteNumber(val);
		return n !== null ? Math.trunc(n) : 0;
	}
	return 0;
}

interface PendingAnomalyAlert {
	clinicId: string | null;
	ruleCode: V3B6AnomalyRuleCode;
	severity: V3B6AnomalySeverity;
	entityType: string;
	entityId: string | null;
	actorUserId: string | null;
	estimatedExposureKopecks: number;
	evidence: Record<string, unknown>;
	dedupeKey: string;
}

export class FraudAuditDomainError extends Error {
	readonly statusCode: number;
	readonly code: string;

	constructor(statusCode: number, code: string, message: string) {
		super(message);
		this.name = "FraudAuditDomainError";
		this.statusCode = statusCode;
		this.code = code;
	}
}

async function resolveScanTimeZone(
	tx: TenantDb,
	organizationId: string,
	clinicId?: string,
): Promise<string> {
	if (clinicId) {
		const [row] = await tx
			.select({ timezone: clinics.timezone })
			.from(clinics)
			.where(
				and(eq(clinics.organizationId, organizationId), eq(clinics.id, clinicId)),
			)
			.limit(1);
		if (!row) {
			throw new FraudAuditDomainError(
				404,
				"ClinicNotFound",
				"Указанный филиал не найден в текущей организации.",
			);
		}
		const valid = await postgresKnowsTimeZone(row.timezone, tx);
		if (valid) return valid;
	}
	const fallback = await clinicTimeZone(organizationId, tx);
	const valid = await postgresKnowsTimeZone(fallback, tx);
	return valid ?? DEFAULT_CLINIC_TIME_ZONE;
}

export async function runFraudAuditScanInTx(
	tx: TenantDb,
	organizationId: string,
	options: Partial<RunFraudAuditScanBody> = {},
): Promise<{
	scannedRules: number;
	alertsDetected: number;
	alertsInserted: number;
	byRule: Record<V3B6AnomalyRuleCode, number>;
}> {
	const lookbackDays = options.lookbackDays ?? 30;
	const timezone = await resolveScanTimeZone(
		tx,
		organizationId,
		options.clinicId,
	);
	const tzLiteral =
		PG_TIMEZONE_SQL_LITERALS.get(timezone) ??
		sql.raw(`'${DEFAULT_CLINIC_TIME_ZONE}'`);
	const cutoff = new Date(Date.now() - lookbackDays * 86_400_000);
	const twoHoursAgo = new Date(Date.now() - 2 * 3600_000);
	const sevenDaysAgo = new Date(Date.now() - 7 * 86_400_000);
	const oneDayAgo = new Date(Date.now() - 24 * 3600_000);

	const pending: PendingAnomalyAlert[] = [];
	const byRule: Record<V3B6AnomalyRuleCode, number> = {
		ghost_visit_with_clinical_trace: 0,
		completed_visit_zero_billing: 0,
		cash_refund_spike: 0,
		unattributed_implant_writeoff: 0,
		off_hours_financial_mutation: 0,
		ledger_drift_detected: 0,
		price_override_abuse: 0,
		shift_cash_discrepancy: 0,
		acquiring_zreport_mismatch: 0,
	};

	// Rule 1: ghost_visit_with_clinical_trace (cancelled/no_show appointment + clinical trace within +-12h + 0 payments)
	const ghostRows = await tx.execute(sql`
		SELECT
			a.id AS appointment_id,
			a.patient_id,
			a.doctor_user_id,
			a.status AS appointment_status,
			a.starts_at,
			COALESCE((SELECT tp.total_price_kopecks FROM treatment_plans tp WHERE tp.id = a.treatment_plan_id AND tp.organization_id = a.organization_id LIMIT 1), 0)::bigint AS exposure_kopecks,
			EXISTS (SELECT 1 FROM visit_diaries vd WHERE vd.organization_id = a.organization_id AND vd.patient_id = a.patient_id AND vd.created_at BETWEEN a.starts_at - INTERVAL '12 hours' AND a.starts_at + INTERVAL '12 hours') AS has_diary,
			EXISTS (SELECT 1 FROM tooth_state_history tsh WHERE tsh.organization_id = a.organization_id AND tsh.patient_id = a.patient_id AND tsh.changed_at BETWEEN a.starts_at - INTERVAL '12 hours' AND a.starts_at + INTERVAL '12 hours') AS has_odontogram,
			EXISTS (SELECT 1 FROM imaging_studies ims WHERE ims.organization_id = a.organization_id AND ims.patient_id = a.patient_id AND ims.captured_at BETWEEN a.starts_at - INTERVAL '12 hours' AND a.starts_at + INTERVAL '12 hours') AS has_imaging,
			EXISTS (SELECT 1 FROM attachments att WHERE att.organization_id = a.organization_id AND att.patient_id = a.patient_id AND att.created_at BETWEEN a.starts_at - INTERVAL '12 hours' AND a.starts_at + INTERVAL '12 hours') AS has_attachment
		FROM appointments a
		JOIN patients pt ON pt.id = a.patient_id AND pt.is_training_sandbox = false
		WHERE a.organization_id = ${organizationId}::uuid
			AND a.is_training_sandbox = false
			AND a.status IN ('cancelled', 'no_show')
			AND a.starts_at >= ${cutoff}
			AND a.patient_id IS NOT NULL
			AND (
				EXISTS (SELECT 1 FROM visit_diaries vd WHERE vd.organization_id = a.organization_id AND vd.patient_id = a.patient_id AND vd.created_at BETWEEN a.starts_at - INTERVAL '12 hours' AND a.starts_at + INTERVAL '12 hours')
				OR EXISTS (SELECT 1 FROM tooth_state_history tsh WHERE tsh.organization_id = a.organization_id AND tsh.patient_id = a.patient_id AND tsh.changed_at BETWEEN a.starts_at - INTERVAL '12 hours' AND a.starts_at + INTERVAL '12 hours')
				OR EXISTS (SELECT 1 FROM imaging_studies ims WHERE ims.organization_id = a.organization_id AND ims.patient_id = a.patient_id AND ims.captured_at BETWEEN a.starts_at - INTERVAL '12 hours' AND a.starts_at + INTERVAL '12 hours')
				OR EXISTS (SELECT 1 FROM attachments att WHERE att.organization_id = a.organization_id AND att.patient_id = a.patient_id AND att.created_at BETWEEN a.starts_at - INTERVAL '12 hours' AND a.starts_at + INTERVAL '12 hours')
			)
			AND NOT EXISTS (
				SELECT 1 FROM payments p
				WHERE p.organization_id = a.organization_id
					AND p.patient_id = a.patient_id
					AND p.status = 'paid'
					AND p.amount_kopecks > 0
					AND p.paid_at BETWEEN a.starts_at - INTERVAL '12 hours' AND a.starts_at + INTERVAL '12 hours'
			)
		LIMIT 100
	`);

	for (const row of ghostRows.rows) {
		const appointmentId = String(row.appointment_id ?? "");
		if (!appointmentId) continue;
		byRule.ghost_visit_with_clinical_trace++;
		pending.push({
			clinicId: options.clinicId ?? null,
			ruleCode: "ghost_visit_with_clinical_trace",
			severity: "critical",
			entityType: "appointment",
			entityId: appointmentId,
			actorUserId:
				typeof row.doctor_user_id === "string" ? row.doctor_user_id : null,
			estimatedExposureKopecks: Math.max(0, toSafeInt(row.exposure_kopecks)),
			evidence: {
				appointmentId,
				patientId: row.patient_id,
				appointmentStatus: row.appointment_status,
				hasDiary: Boolean(row.has_diary),
				hasOdontogram: Boolean(row.has_odontogram),
				hasImaging: Boolean(row.has_imaging),
				hasAttachment: Boolean(row.has_attachment),
			},
			dedupeKey: `ghost_visit_with_clinical_trace:${appointmentId}`,
		});
	}

	// Rule 2: completed_visit_zero_billing
	const zeroBillingRows = await tx.execute(sql`
		SELECT
			v.id AS visit_id,
			v.patient_id,
			a.doctor_user_id,
			COALESCE((SELECT SUM(ti.unit_price_kopecks * COALESCE(ti.quantity, 1)) FROM treatment_items ti WHERE ti.visit_id = v.id AND ti.organization_id = v.organization_id), 0)::bigint AS planned_items_kopecks
		FROM visits v
		JOIN patients pt ON pt.id = v.patient_id AND pt.is_training_sandbox = false
		LEFT JOIN appointments a ON a.id = v.appointment_id AND a.organization_id = v.organization_id
		WHERE v.organization_id = ${organizationId}::uuid
			AND v.is_training_sandbox = false
			AND v.status = 'signed'
			AND COALESCE(v.signed_at, v.created_at) >= ${cutoff}
			AND COALESCE(v.signed_at, v.created_at) <= ${twoHoursAgo}
			AND (
				EXISTS (SELECT 1 FROM visit_diaries vd WHERE vd.visit_id = v.id AND vd.organization_id = v.organization_id)
				OR EXISTS (SELECT 1 FROM treatment_items ti WHERE ti.visit_id = v.id AND ti.organization_id = v.organization_id)
			)
			AND NOT EXISTS (
				SELECT 1 FROM patient_invoices pi
				WHERE pi.visit_id = v.id
					AND pi.organization_id = v.organization_id
					AND pi.is_training_sandbox = false
					AND pi.total_price_kopecks > 0
			)
			AND NOT EXISTS (
				SELECT 1 FROM payments p
				WHERE p.visit_id = v.id
					AND p.organization_id = v.organization_id
					AND p.status = 'paid'
					AND p.amount_kopecks > 0
			)
		LIMIT 100
	`);

	for (const row of zeroBillingRows.rows) {
		const visitId = String(row.visit_id ?? "");
		if (!visitId) continue;
		byRule.completed_visit_zero_billing++;
		pending.push({
			clinicId: options.clinicId ?? null,
			ruleCode: "completed_visit_zero_billing",
			severity: "high",
			entityType: "visit",
			entityId: visitId,
			actorUserId:
				typeof row.doctor_user_id === "string" ? row.doctor_user_id : null,
			estimatedExposureKopecks: Math.max(0, toSafeInt(row.planned_items_kopecks)),
			evidence: {
				visitId,
				patientId: row.patient_id,
				plannedItemsKopecks: toSafeInt(row.planned_items_kopecks),
			},
			dedupeKey: `completed_visit_zero_billing:${visitId}`,
		});
	}

	// Rule 3: cash_refund_spike (7d rolling window > 15% of gross cash or >=3 cash refunds)
	// Table alias MUST stay "payments" because paymentFlowSignSql() / isNotSandboxPaymentSql() reference "payments".*
	const signExpr = paymentFlowSignSql();
	const absKopExpr = paymentAbsKopecksSql();
	const refundSpikeRes = await tx.execute(sql`
		SELECT
			COALESCE(SUM(CASE WHEN ${signExpr} = 1 THEN ${absKopExpr} ELSE 0::bigint END), 0)::bigint AS gross_cash_kopecks,
			COALESCE(SUM(CASE WHEN ${signExpr} = -1 THEN ${absKopExpr} ELSE 0::bigint END), 0)::bigint AS refund_cash_kopecks,
			COUNT(*) FILTER (WHERE ${signExpr} = -1)::integer AS refund_count,
			to_char((NOW() AT TIME ZONE ${tzLiteral})::date, 'YYYY-MM-DD') AS local_day
		FROM payments "payments"
		WHERE "payments".organization_id = ${organizationId}::uuid
			AND "payments".method = 'cash'
			AND "payments".status IN ('paid', 'refunded')
			AND ${isNotSandboxPaymentSql()}
			AND (
				COALESCE("payments".invoice_id, "payments".document_id) IS NULL
				OR NOT EXISTS (
					SELECT 1 FROM patient_invoices pi
					WHERE pi.id = COALESCE("payments".invoice_id, "payments".document_id)
						AND pi.organization_id = ${organizationId}::uuid
						AND pi.status IN ('voided', 'cancelled')
				)
			)
			AND "payments".paid_at >= ${sevenDaysAgo}
	`);

	const refundRow = refundSpikeRes.rows[0];
	if (refundRow) {
		const grossCash = toSafeInt(refundRow.gross_cash_kopecks);
		const refundCash = toSafeInt(refundRow.refund_cash_kopecks);
		const refundCount = toSafeInt(refundRow.refund_count);
		const exceedsRatio =
			(grossCash > 0 && refundCash * 10000 > grossCash * 1500 && refundCount >= 2) ||
			(grossCash === 0 && refundCash > 0 && refundCount >= 2) ||
			refundCount >= 3;
		if (exceedsRatio) {
			byRule.cash_refund_spike++;
			const localDay =
				typeof refundRow.local_day === "string"
					? refundRow.local_day
					: "current";
			pending.push({
				clinicId: options.clinicId ?? null,
				ruleCode: "cash_refund_spike",
				severity: "high",
				entityType: "cash_refund_window",
				entityId: null,
				actorUserId: null,
				estimatedExposureKopecks: refundCash,
				evidence: {
					windowDays: 7,
					grossCashKopecks: grossCash,
					refundCashKopecks: refundCash,
					refundCount,
				},
				dedupeKey: `cash_refund_spike:${localDay}`,
			});
		}
	}

	// Rule 4: unattributed_implant_writeoff
	const implantRows = await tx.execute(sql`
		SELECT
			it.id AS tx_id,
			it.visit_id,
			it.user_id,
			ii.name AS item_name,
			ABS(COALESCE(it.quantity_changed, it.qty, 1)) AS qty_used,
			(ABS(COALESCE(it.quantity_changed, it.qty, 1)) * GREATEST(it.unit_cost_kopecks, ii.unit_cost_kopecks))::bigint AS cost_kopecks
		FROM inventory_transactions it
		JOIN inventory_items ii ON ii.id = COALESCE(it.inventory_item_id, it.item_id) AND ii.organization_id = it.organization_id
		WHERE it.organization_id = ${organizationId}::uuid
			AND it.created_at >= ${cutoff}
			AND it.transaction_type IN ('writeoff', 'consumption', 'issue', 'expense')
			AND (
				ii.category ILIKE '%implant%'
				OR ii.name ILIKE '%имплант%'
				OR ii.name ILIKE '%implant%'
			)
			AND (
				it.visit_id IS NULL
				OR NOT EXISTS (
					SELECT 1 FROM patient_invoices pi
					WHERE pi.visit_id = it.visit_id
						AND pi.organization_id = it.organization_id
						AND pi.is_training_sandbox = false
						AND pi.total_price_kopecks > 0
				)
			)
		LIMIT 100
	`);

	for (const row of implantRows.rows) {
		const txId = String(row.tx_id ?? "");
		if (!txId) continue;
		byRule.unattributed_implant_writeoff++;
		pending.push({
			clinicId: options.clinicId ?? null,
			ruleCode: "unattributed_implant_writeoff",
			severity: "high",
			entityType: "inventory_transaction",
			entityId: txId,
			actorUserId: typeof row.user_id === "string" ? row.user_id : null,
			estimatedExposureKopecks: Math.max(0, toSafeInt(row.cost_kopecks)),
			evidence: {
				transactionId: txId,
				visitId: row.visit_id ?? null,
				itemName: row.item_name,
				qtyUsed: row.qty_used,
			},
			dedupeKey: `unattributed_implant_writeoff:${txId}`,
		});
	}

	// Rule 5: off_hours_financial_mutation (outside 07:00..22:00 local clinic time)
	const offHoursPayments = await tx.execute(sql`
		SELECT
			p.id AS payment_id,
			p.amount_kopecks,
			p.method,
			p.paid_at,
			EXTRACT(HOUR FROM (p.paid_at AT TIME ZONE ${tzLiteral}))::integer AS local_hour
		FROM payments p
		JOIN patients pt ON pt.id = p.patient_id AND pt.is_training_sandbox = false
		WHERE p.organization_id = ${organizationId}::uuid
			AND p.status IN ('paid', 'refunded')
			AND p.paid_at >= ${cutoff}
			AND (
				EXTRACT(HOUR FROM (p.paid_at AT TIME ZONE ${tzLiteral})) < 7
				OR EXTRACT(HOUR FROM (p.paid_at AT TIME ZONE ${tzLiteral})) >= 22
			)
		LIMIT 100
	`);

	for (const row of offHoursPayments.rows) {
		const paymentId = String(row.payment_id ?? "");
		if (!paymentId) continue;
		byRule.off_hours_financial_mutation++;
		pending.push({
			clinicId: options.clinicId ?? null,
			ruleCode: "off_hours_financial_mutation",
			severity: "medium",
			entityType: "payment",
			entityId: paymentId,
			actorUserId: null,
			estimatedExposureKopecks: Math.abs(toSafeInt(row.amount_kopecks)),
			evidence: {
				paymentId,
				method: row.method,
				localHour: toSafeInt(row.local_hour),
				timezone,
			},
			dedupeKey: `off_hours_financial_mutation:payment:${paymentId}`,
		});
	}

	// Rule 6: ledger_drift_detected
	const ledgerReport = await reconcileOrganizationLedgerIntegrityInTx(
		tx,
		organizationId,
	);
	if (!ledgerReport.ok && ledgerReport.discrepancies.length > 0) {
		byRule.ledger_drift_detected++;
		const totalDriftKop = ledgerReport.discrepancies.reduce(
			(acc, d) => acc + Math.abs(d.deltaKopecks),
			0,
		);
		pending.push({
			clinicId: options.clinicId ?? null,
			ruleCode: "ledger_drift_detected",
			severity: "critical",
			entityType: "organization_ledger",
			entityId: organizationId,
			actorUserId: null,
			estimatedExposureKopecks: totalDriftKop,
			evidence: {
				discrepanciesCount: ledgerReport.discrepancies.length,
				sampleDiscrepancies: ledgerReport.discrepancies.slice(0, 10),
			},
			dedupeKey: `ledger_drift_detected:${organizationId}`,
		});
	}

	// Rule 7: price_override_abuse (discount >= 50% or unit price < 50% of catalog price)
	const overrideRows = await tx.execute(sql`
		SELECT
			ii.id AS invoice_item_id,
			pi.id AS invoice_id,
			ii.name AS item_name,
			ii.unit_price_kopecks,
			sci.price_kopecks AS catalog_price_kopecks,
			ii.discount_percent,
			GREATEST(0, COALESCE(sci.price_kopecks, ii.unit_price_kopecks) - ii.unit_price_kopecks)::bigint AS delta_kopecks
		FROM invoice_items ii
		JOIN patient_invoices pi ON pi.id = ii.invoice_id AND pi.organization_id = ii.organization_id
		JOIN patients pt ON pt.id = pi.patient_id AND pt.is_training_sandbox = false
		LEFT JOIN service_catalog_items sci ON sci.id = ii.price_list_item_id AND sci.organization_id = ii.organization_id
		WHERE ii.organization_id = ${organizationId}::uuid
			AND pi.is_training_sandbox = false
			AND ii.created_at >= ${cutoff}
			AND (
				ii.discount_percent >= 50
				OR (sci.price_kopecks > 0 AND ii.unit_price_kopecks < (sci.price_kopecks / 2))
			)
		LIMIT 100
	`);

	for (const row of overrideRows.rows) {
		const itemId = String(row.invoice_item_id ?? "");
		if (!itemId) continue;
		byRule.price_override_abuse++;
		pending.push({
			clinicId: options.clinicId ?? null,
			ruleCode: "price_override_abuse",
			severity: "medium",
			entityType: "invoice_item",
			entityId: itemId,
			actorUserId: null,
			estimatedExposureKopecks: Math.max(0, toSafeInt(row.delta_kopecks)),
			evidence: {
				invoiceItemId: itemId,
				invoiceId: row.invoice_id,
				itemName: row.item_name,
				unitPriceKopecks: toSafeInt(row.unit_price_kopecks),
				catalogPriceKopecks: toSafeInt(row.catalog_price_kopecks),
				discountPercent: row.discount_percent,
			},
			dedupeKey: `price_override_abuse:${itemId}`,
		});
	}

	// Rule 8: shift_cash_discrepancy
	const shiftRows = await tx.execute(sql`
		SELECT
			d.cash_shift_id,
			d.delta_kopecks,
			d.outgoing_cashier_user_id,
			d.resolution_mode
		FROM cash_shift_handover_discrepancies d
		WHERE d.organization_id = ${organizationId}::uuid
			AND d.resolution_mode = 'pending_review'
			AND ABS(d.delta_kopecks) >= 10000
			AND d.created_at >= ${cutoff}
		LIMIT 100
	`);

	for (const row of shiftRows.rows) {
		const shiftId = String(row.cash_shift_id ?? "");
		if (!shiftId) continue;
		const delta = toSafeInt(row.delta_kopecks);
		byRule.shift_cash_discrepancy++;
		pending.push({
			clinicId: options.clinicId ?? null,
			ruleCode: "shift_cash_discrepancy",
			severity: Math.abs(delta) >= 500_000 ? "critical" : "high",
			entityType: "cash_box_shift",
			entityId: shiftId,
			actorUserId:
				typeof row.outgoing_cashier_user_id === "string"
					? row.outgoing_cashier_user_id
					: null,
			estimatedExposureKopecks: Math.abs(delta),
			evidence: {
				shiftId,
				deltaKopecks: delta,
				resolutionMode: row.resolution_mode,
			},
			dedupeKey: `shift_cash_discrepancy:${shiftId}`,
		});
	}

	// Rule 9: acquiring_zreport_mismatch (unresolved > 24h)
	const acqRows = await tx.execute(sql`
		SELECT
			r.id AS recon_id,
			r.cash_shift_id,
			r.provider,
			r.reconciliation_date,
			r.delta_kopecks,
			r.unmatched_terminal_count,
			r.unmatched_crm_count
		FROM acquiring_shift_reconciliations r
		WHERE r.organization_id = ${organizationId}::uuid
			AND r.status = 'discrepancy_detected'
			AND (r.created_at <= ${oneDayAgo} OR r.reconciliation_date < (NOW() AT TIME ZONE ${tzLiteral})::date - 1)
		LIMIT 100
	`);

	for (const row of acqRows.rows) {
		const reconId = String(row.recon_id ?? "");
		if (!reconId) continue;
		byRule.acquiring_zreport_mismatch++;
		pending.push({
			clinicId: options.clinicId ?? null,
			ruleCode: "acquiring_zreport_mismatch",
			severity: "high",
			entityType: "acquiring_shift_reconciliation",
			entityId: reconId,
			actorUserId: null,
			estimatedExposureKopecks: Math.abs(toSafeInt(row.delta_kopecks)),
			evidence: {
				reconciliationId: reconId,
				shiftId: row.cash_shift_id,
				provider: row.provider,
				reconciliationDate: row.reconciliation_date,
				deltaKopecks: toSafeInt(row.delta_kopecks),
				unmatchedTerminalCount: toSafeInt(row.unmatched_terminal_count),
				unmatchedCrmCount: toSafeInt(row.unmatched_crm_count),
			},
			dedupeKey: `acquiring_zreport_mismatch:${reconId}`,
		});
	}

	let alertsInserted = 0;
	for (const alert of pending) {
		const inserted = await tx
			.insert(clinicAnomalyAlerts)
			.values({
				organizationId,
				clinicId: alert.clinicId,
				ruleCode: alert.ruleCode,
				severity: alert.severity,
				entityType: alert.entityType,
				entityId: alert.entityId,
				actorUserId: alert.actorUserId,
				estimatedExposureKopecks: BigInt(alert.estimatedExposureKopecks),
				evidence: alert.evidence,
				status: "open",
				dedupeKey: alert.dedupeKey,
			})
			.onConflictDoNothing({
				target: [
					clinicAnomalyAlerts.organizationId,
					clinicAnomalyAlerts.dedupeKey,
				],
			})
			.returning({ id: clinicAnomalyAlerts.id });
		if (inserted.length > 0) {
			alertsInserted++;
		}
	}

	return {
		scannedRules: 9,
		alertsDetected: pending.length,
		alertsInserted,
		byRule,
	};
}

export async function listFraudAuditAlertsInTx(
	tx: TenantDb,
	organizationId: string,
	query: ListFraudAuditAlertsQuery,
): Promise<EnrichedFraudAuditAlert[]> {
	const conditions = [eq(clinicAnomalyAlerts.organizationId, organizationId)];
	if (query.status) {
		conditions.push(eq(clinicAnomalyAlerts.status, query.status));
	}
	if (query.severity) {
		conditions.push(eq(clinicAnomalyAlerts.severity, query.severity));
	}
	if (query.ruleCode) {
		conditions.push(eq(clinicAnomalyAlerts.ruleCode, query.ruleCode));
	}
	if (query.clinicId) {
		conditions.push(eq(clinicAnomalyAlerts.clinicId, query.clinicId));
	}

	const rows = await tx
		.select()
		.from(clinicAnomalyAlerts)
		.where(and(...conditions))
		.orderBy(desc(clinicAnomalyAlerts.detectedAt))
		.limit(query.limit);

	return enrichFraudAuditAlertsInTx(tx, organizationId, rows);
}

export async function resolveFraudAuditAlertInTx(
	tx: TenantDb,
	organizationId: string,
	alertId: string,
	actorUserId: string | null | undefined,
	body: ResolveFraudAuditAlertBody,
): Promise<
	| { ok: true; alert: EnrichedFraudAuditAlert }
	| { ok: false; statusCode: number; error: string; message: string }
> {
	const [existing] = await tx
		.select()
		.from(clinicAnomalyAlerts)
		.where(
			and(
				eq(clinicAnomalyAlerts.organizationId, organizationId),
				eq(clinicAnomalyAlerts.id, alertId),
			),
		)
		.orderBy(asc(clinicAnomalyAlerts.id))
		.for("update")
		.limit(1);

	if (!existing) {
		return {
			ok: false,
			statusCode: 404,
			error: "AnomalyAlertNotFound",
			message: "Сигнал финансовой аномалии не найден.",
		};
	}

	let validActorId: string | null = null;
	if (actorUserId) {
		const [u] = await tx
			.select({ id: users.id })
			.from(users)
			.where(
				and(eq(users.id, actorUserId), eq(users.organizationId, organizationId)),
			)
			.limit(1);
		validActorId = u?.id ?? null;
	}

	const [updated] = await tx
		.update(clinicAnomalyAlerts)
		.set({
			status: body.status,
			resolutionNote: body.resolutionNote,
			resolvedByUserId: validActorId,
			resolvedAt: new Date(),
		})
		.where(
			and(
				eq(clinicAnomalyAlerts.organizationId, organizationId),
				eq(clinicAnomalyAlerts.id, alertId),
			),
		)
		.returning();

	if (!updated) {
		throw new Error("Не удалось обновить статус сигнала финансовой аномалии");
	}

	const [enriched] = await enrichFraudAuditAlertsInTx(tx, organizationId, [
		updated,
	]);
	if (!enriched) {
		throw new Error("Не удалось обогатить сигнал финансовой аномалии");
	}

	return {
		ok: true,
		alert: enriched,
	};
}
