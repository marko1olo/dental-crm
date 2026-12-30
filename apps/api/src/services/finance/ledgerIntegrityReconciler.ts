/**
 * ledgerIntegrityReconciler.ts — Multi-Invariant Financial Ledger Verification Service (FIN-6).
 *
 * Bounded-memory design (4 GB RAM / HDD safe, zero unbounded `SELECT *` on `cash_operations`):
 * - Uses PostgreSQL aggregations (`SUM`, `COUNT`, `GROUP BY`, `HAVING`) across the full tenant history
 *   so duplicates, negative amounts, storno orphans, and box/shift/payment/invoice mismatches are detected
 *   globally regardless of row count (no page-boundary blind spots).
 * - Uses deterministic keyset batches (`id > lastId ORDER BY id ASC LIMIT 250`) only where row-level
 *   inspection is needed (e.g. `payments`, `fiscal_receipt_queue`), preserving `BIGINT *Kopecks` precision.
 * - Executes inside `withTenantReadCtx` (`BEGIN READ ONLY`) when no transaction is passed.
 */

import {
	formatDateKeyInTimeZone,
	formatKopecksToRub,
	parseKopecks,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { paymentFlowSignSql } from "../../db/paymentRefundSql.js";
import { withTenantReadCtx, type TenantDb } from "../../db/rls.js";
import {
	advanceDepositTaggings,
	cashBoxes,
	clinics,
	familyGroups,
} from "../../db/schema.js";

const KEYSET_BATCH_SIZE = 250;

export type LedgerDiscrepancyCode =
	| "CASHBOX_BALANCE_MISMATCH"
	| "INVOICE_ITEMS_TOTAL_MISMATCH"
	| "INVOICE_PAYMENT_SETTLEMENT_MISMATCH"
	| "PAYMENT_TO_CASH_OPERATION_MISMATCH"
	| "DEPOSIT_LEDGER_MISMATCH"
	| "NEGATIVE_DUPLICATE_OPERATION"
	| "FISCAL_QUEUE_AMOUNT_MISMATCH"
	| "CLOSED_SHIFT_MUTATED_AFTER_CLOSE"
	| "FK_INTEGRITY_MISMATCH"
	| "APPEND_ONLY_INVARIANT_MISMATCH";

export interface LedgerDiscrepancy {
	readonly code: LedgerDiscrepancyCode;
	readonly severity: "critical" | "warning";
	readonly entityType: string;
	readonly entityId: string;
	readonly expectedKopecks: number;
	readonly actualKopecks: number;
	readonly deltaKopecks: number;
	readonly message: string;
	readonly details?: Record<string, unknown> | undefined;
}

export interface LedgerIntegrityReport {
	readonly ok: boolean;
	readonly organizationId: string;
	readonly checkedAt: string;
	readonly checksExecuted: readonly string[];
	readonly discrepancies: readonly LedgerDiscrepancy[];
}

function toBigIntStrict(value: unknown): bigint {
	if (typeof value === "bigint") return value;
	if (typeof value === "number" && Number.isFinite(value)) return BigInt(Math.trunc(value));
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (/^-?\d+$/.test(trimmed)) return BigInt(trimmed);
	}
	return 0n;
}

function toSafeNumber(value: bigint): number {
	return Number(value);
}

function toOptionalDate(value: unknown): Date | null {
	if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
	if (typeof value === "string" && value.trim().length > 0) {
		const d = new Date(value);
		return Number.isNaN(d.getTime()) ? null : d;
	}
	return null;
}

function readRowString(row: Record<string, unknown>, key: string): string {
	const v = row[key];
	return typeof v === "string" ? v : v != null ? String(v) : "";
}

function readRowNullableString(row: Record<string, unknown>, key: string): string | null {
	const v = row[key];
	return typeof v === "string" && v.length > 0 ? v : null;
}

function formatReconcilerMoney(kopecks: number | bigint): string {
	return formatKopecksToRub(Number(kopecks)).replace(/,00(?=\u00a0?₽)/, "");
}

function formatReconcilerDateRu(
	value: Date | string | null | undefined,
	timeZone: string,
): string | null {
	if (!value) return null;
	const d = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(d.getTime())) return null;
	const ymd = formatDateKeyInTimeZone(d, timeZone);
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
	if (!match) return ymd;
	return `${match[3]}.${match[2]}.${match[1]}`;
}

function formatShiftLabelRu(
	shift: {
		shiftNumber?: number | null | undefined;
		openedAt?: Date | string | null | undefined;
		closedAt?: Date | string | null | undefined;
	},
	cashBoxName: string | undefined,
	timeZone: string,
): string {
	const numPart =
		typeof shift.shiftNumber === "number" && Number.isFinite(shift.shiftNumber) && shift.shiftNumber > 0
			? `№${shift.shiftNumber}`
			: "";
	const dateRu = formatReconcilerDateRu(shift.openedAt ?? shift.closedAt, timeZone);
	const parts: string[] = [];
	if (numPart) parts.push(numPart);
	if (dateRu) parts.push(`от ${dateRu}`);
	const boxSuffix = cashBoxName ? ` (${cashBoxName})` : "";
	return parts.length > 0 ? `${parts.join(" ")}${boxSuffix}` : `кассы${boxSuffix}`;
}

/**
 * Signed SQL delta expression matching cash box balance movement rules:
 * non-cashbox informational rows (advance offset / deposit refund / off-register cashless) keep before == after -> 0.
 */
const SIGNED_CASH_OP_DELTA_SQL = sql`
	CASE
		WHEN (
			COALESCE(co.metadata->>'isAdvanceOffset', 'false') IN ('true')
			OR COALESCE(co.metadata->>'isDepositRefund', 'false') IN ('true')
			OR COALESCE(co.metadata->>'isOffRegisterCashless', 'false') IN ('true')
		)
		AND co.balance_before_kopecks IS NOT NULL
		AND co.balance_after_kopecks IS NOT NULL
		AND co.balance_before_kopecks = co.balance_after_kopecks
		THEN 0::bigint
		WHEN co.operation_type IN ('income', 'introduction')
		THEN ABS(COALESCE(co.amount_kopecks, 0))::bigint
		WHEN co.operation_type IN ('expense', 'withdrawal', 'income_return')
		THEN (-ABS(COALESCE(co.amount_kopecks, 0)))::bigint
		WHEN co.operation_type = 'transfer' THEN
			CASE
				WHEN co.metadata->>'transferDirection' = 'out' THEN (-ABS(COALESCE(co.amount_kopecks, 0)))::bigint
				WHEN co.metadata->>'transferDirection' = 'in' THEN ABS(COALESCE(co.amount_kopecks, 0))::bigint
				WHEN co.balance_before_kopecks IS NOT NULL AND co.balance_after_kopecks IS NOT NULL
				THEN (co.balance_after_kopecks - co.balance_before_kopecks)::bigint
				ELSE 0::bigint
			END
		WHEN co.balance_before_kopecks IS NOT NULL AND co.balance_after_kopecks IS NOT NULL
		THEN (co.balance_after_kopecks - co.balance_before_kopecks)::bigint
		ELSE 0::bigint
	END
`;

const NOT_SANDBOX_INVOICE_ALIAS_SQL = sql`(
	pi.is_training_sandbox = false
	AND NOT EXISTS (
		SELECT 1 FROM patients p_sb
		WHERE p_sb.id = pi.patient_id AND p_sb.is_training_sandbox = true
	)
)`;

const NOT_SANDBOX_PAYMENT_ALIAS_SQL = sql`(
	NOT EXISTS (
		SELECT 1 FROM patients p_sb
		WHERE p_sb.id = p.patient_id AND p_sb.is_training_sandbox = true
	)
	AND (p.visit_id IS NULL OR NOT EXISTS (
		SELECT 1 FROM visits v_sb
		WHERE v_sb.id = p.visit_id AND v_sb.is_training_sandbox = true
	))
	AND (p.invoice_id IS NULL OR NOT EXISTS (
		SELECT 1 FROM patient_invoices pi_sb
		WHERE pi_sb.id = p.invoice_id AND pi_sb.is_training_sandbox = true
	))
	AND (p.document_id IS NULL OR NOT EXISTS (
		SELECT 1 FROM patient_invoices pi_sb2
		WHERE pi_sb2.id = p.document_id AND pi_sb2.is_training_sandbox = true
	))
)`;

export async function reconcileOrganizationLedgerIntegrityInTx(
	tx: TenantDb,
	organizationId: string,
): Promise<LedgerIntegrityReport> {
	const discrepancies: LedgerDiscrepancy[] = [];
	const [clinicRow] = await tx
		.select({ timezone: clinics.timezone })
		.from(clinics)
		.where(eq(clinics.organizationId, organizationId))
		.limit(1);
	const orgTimeZone = resolveValidIanaTimeZone(clinicRow?.timezone, "Europe/Moscow");
	const checksExecuted = [
		"cashboxes_vs_operations",
		"invoices_vs_items_and_payments",
		"payments_vs_cash_ops_and_deposits",
		"fiscal_queue_vs_payments",
		"closed_shifts_immutability",
		"relational_fk_integrity",
		"cash_operations_append_only",
	] as const;

	// 1. Invariant 1: cash_boxes.balance_kopecks vs SQL-aggregated cash_operations (+ negative/duplicate checks)
	const orgBoxes = await tx
		.select({
			id: cashBoxes.id,
			name: cashBoxes.name,
			balanceKopecks: cashBoxes.balanceKopecks,
		})
		.from(cashBoxes)
		.where(eq(cashBoxes.organizationId, organizationId))
		.orderBy(asc(cashBoxes.id));
	const boxNameById = new Map<string, string>(orgBoxes.map((b) => [b.id, b.name]));

	// 1a. Negative cash_operations across full history via keyset batches (bounded RAM <= 250 rows)
	let lastNegOpId: string | null = null;
	while (true) {
		const negRes = await tx.execute(sql`
			SELECT co.id, co.cash_box_id, co.amount_kopecks, co.created_at
			FROM cash_operations co
			WHERE co.organization_id = ${organizationId}::uuid
				AND co.amount_kopecks < 0
				${lastNegOpId ? sql`AND co.id > ${lastNegOpId}::uuid` : sql``}
			ORDER BY co.id ASC
			LIMIT ${KEYSET_BATCH_SIZE}
		`);
		if (negRes.rows.length === 0) break;
		for (const row of negRes.rows) {
			const opId = readRowString(row, "id");
			const cashBoxId = readRowString(row, "cash_box_id");
			const rawKopBig = toBigIntStrict(row.amount_kopecks);
			const absKopBig = rawKopBig < 0n ? -rawKopBig : rawKopBig;
			const createdAt = toOptionalDate(row.created_at);
			const opDateRu = formatReconcilerDateRu(createdAt, orgTimeZone);
			discrepancies.push({
				code: "NEGATIVE_DUPLICATE_OPERATION",
				severity: "critical",
				entityType: "cash_operation",
				entityId: opId,
				expectedKopecks: toSafeNumber(absKopBig),
				actualKopecks: toSafeNumber(rawKopBig),
				deltaKopecks: toSafeNumber(rawKopBig - absKopBig),
				message: `Кассовая операция${opDateRu ? ` от ${opDateRu}` : ""} содержит отрицательную сумму (${formatReconcilerMoney(rawKopBig)}).`,
				details: {
					createdAt: createdAt?.toISOString() ?? null,
					cashBoxName: boxNameById.get(cashBoxId) ?? null,
					actualKopecks: toSafeNumber(rawKopBig),
					expectedKopecks: toSafeNumber(absKopBig),
				},
			});
			lastNegOpId = opId;
		}
		if (negRes.rows.length < KEYSET_BATCH_SIZE) break;
	}

	// 1b. Duplicate idempotencyKey in cash_operations across full history (global GROUP BY/HAVING)
	const dupCashOpsRes = await tx.execute(sql`
		SELECT
			co.metadata->>'idempotencyKey' AS idem_key,
			COUNT(*)::int AS cnt,
			SUM(COALESCE(co.amount_kopecks, 0))::bigint AS total_kopecks
		FROM cash_operations co
		WHERE co.organization_id = ${organizationId}::uuid
			AND co.metadata->>'idempotencyKey' IS NOT NULL
			AND co.metadata->>'idempotencyKey' <> ''
		GROUP BY co.metadata->>'idempotencyKey'
		HAVING COUNT(*) > 1
		LIMIT 250
	`);
	for (const row of dupCashOpsRes.rows) {
		const idemKey = readRowString(row, "idem_key");
		const cnt = Number(toBigIntStrict(row.cnt));
		const totalKop = toBigIntStrict(row.total_kopecks);
		discrepancies.push({
			code: "NEGATIVE_DUPLICATE_OPERATION",
			severity: "warning",
			entityType: "cash_operation",
			entityId: idemKey,
			expectedKopecks: 1,
			actualKopecks: cnt,
			deltaKopecks: cnt - 1,
			message: `Обнаружена дублирующаяся кассовая проводка (${cnt} записи на сумму ${formatReconcilerMoney(totalKop)}).`,
			details: { duplicateCount: cnt, totalKopecks: toSafeNumber(totalKop) },
		});
	}

	// 1c. Per-cashbox opening balance + signed SQL SUM over entire ledger history
	const boxAggRes = await tx.execute(sql`
		WITH ordered_first AS (
			SELECT DISTINCT ON (co.cash_box_id)
				co.cash_box_id,
				COALESCE(co.balance_before_kopecks, 0)::bigint AS opening_kopecks
			FROM cash_operations co
			WHERE co.organization_id = ${organizationId}::uuid
			ORDER BY co.cash_box_id, co.created_at ASC, co.id ASC
		),
		deltas AS (
			SELECT
				co.cash_box_id,
				COUNT(*)::bigint AS op_count,
				COALESCE(SUM(${SIGNED_CASH_OP_DELTA_SQL}), 0)::bigint AS signed_delta_kopecks
			FROM cash_operations co
			WHERE co.organization_id = ${organizationId}::uuid
			GROUP BY co.cash_box_id
		)
		SELECT
			d.cash_box_id,
			d.op_count,
			f.opening_kopecks,
			d.signed_delta_kopecks
		FROM deltas d
		JOIN ordered_first f ON f.cash_box_id = d.cash_box_id
	`);
	const boxAggById = new Map<string, { openingKop: bigint; signedDeltaKop: bigint; opCount: bigint }>();
	for (const row of boxAggRes.rows) {
		boxAggById.set(readRowString(row, "cash_box_id"), {
			openingKop: toBigIntStrict(row.opening_kopecks),
			signedDeltaKop: toBigIntStrict(row.signed_delta_kopecks),
			opCount: toBigIntStrict(row.op_count),
		});
	}

	for (const box of orgBoxes) {
		const actualBoxKop = toBigIntStrict(box.balanceKopecks);

		if (actualBoxKop < 0n) {
			discrepancies.push({
				code: "CASHBOX_BALANCE_MISMATCH",
				severity: "warning",
				entityType: "cash_box",
				entityId: box.id,
				expectedKopecks: 0,
				actualKopecks: toSafeNumber(actualBoxKop),
				deltaKopecks: toSafeNumber(actualBoxKop),
				message: `Касса «${box.name}» имеет отрицательный остаток (${formatReconcilerMoney(actualBoxKop)}).`,
				details: { cashBoxName: box.name, actualKopecks: toSafeNumber(actualBoxKop), expectedKopecks: 0 },
			});
		}

		const agg = boxAggById.get(box.id);
		if (agg && agg.opCount > 0n) {
			const expectedBoxKop = agg.openingKop + agg.signedDeltaKop;
			if (expectedBoxKop !== actualBoxKop) {
				discrepancies.push({
					code: "CASHBOX_BALANCE_MISMATCH",
					severity: "critical",
					entityType: "cash_box",
					entityId: box.id,
					expectedKopecks: toSafeNumber(expectedBoxKop),
					actualKopecks: toSafeNumber(actualBoxKop),
					deltaKopecks: toSafeNumber(actualBoxKop - expectedBoxKop),
					message: `Баланс кассы «${box.name}» (${formatReconcilerMoney(actualBoxKop)}) не сходится с журналом операций (${formatReconcilerMoney(expectedBoxKop)}).`,
					details: {
						cashBoxName: box.name,
						actualKopecks: toSafeNumber(actualBoxKop),
						expectedKopecks: toSafeNumber(expectedBoxKop),
					},
				});
			}
		}
	}

	// 2. Invariant 2: patient_invoices <-> invoice_items and payments settlement via SQL aggregation
	const invItemsMismatchRes = await tx.execute(sql`
		SELECT
			pi.id,
			pi.total_price_kopecks,
			COALESCE(pi.issued_at, pi.created_at) AS ref_date,
			item_agg.items_sum_kopecks
		FROM patient_invoices pi
		JOIN (
			SELECT ii.invoice_id, SUM(ii.total_price_kopecks)::bigint AS items_sum_kopecks, COUNT(*)::bigint AS cnt
			FROM invoice_items ii
			WHERE ii.organization_id = ${organizationId}::uuid
			GROUP BY ii.invoice_id
		) item_agg ON item_agg.invoice_id = pi.id
		WHERE pi.organization_id = ${organizationId}::uuid
			AND pi.status NOT IN ('voided', 'cancelled')
			AND ${NOT_SANDBOX_INVOICE_ALIAS_SQL}
			AND item_agg.cnt > 0
			AND item_agg.items_sum_kopecks <> COALESCE(pi.total_price_kopecks, 0)
		ORDER BY pi.id ASC
		LIMIT 250
	`);
	for (const row of invItemsMismatchRes.rows) {
		const invId = readRowString(row, "id");
		const invTotalKop = toBigIntStrict(row.total_price_kopecks);
		const itemsSumKop = toBigIntStrict(row.items_sum_kopecks);
		const refDate = toOptionalDate(row.ref_date);
		const invDateRu = formatReconcilerDateRu(refDate, orgTimeZone);
		const invLabel = invDateRu ? `от ${invDateRu}` : "пациента";
		discrepancies.push({
			code: "INVOICE_ITEMS_TOTAL_MISMATCH",
			severity: "critical",
			entityType: "patient_invoice",
			entityId: invId,
			expectedKopecks: toSafeNumber(itemsSumKop),
			actualKopecks: toSafeNumber(invTotalKop),
			deltaKopecks: toSafeNumber(invTotalKop - itemsSumKop),
			message: `Итог счёта ${invLabel} (${formatReconcilerMoney(invTotalKop)}) не совпадает с суммой позиций (${formatReconcilerMoney(itemsSumKop)}).`,
			details: {
				issuedAt: refDate?.toISOString() ?? null,
				actualKopecks: toSafeNumber(invTotalKop),
				expectedKopecks: toSafeNumber(itemsSumKop),
			},
		});
	}

	// 2b. Invariant 2b: invoice <-> payments settlement using canonical paymentFlowSignSql()
	// Note: table alias MUST stay "payments" because paymentFlowSignSql() references "payments".*
	const invSettlementMismatchRes = await tx.execute(sql`
		WITH pay_flows AS (
			SELECT
				COALESCE("payments".invoice_id, "payments".document_id) AS invoice_id,
				COUNT(*)::bigint AS pay_cnt,
				COALESCE(SUM(
					(${paymentFlowSignSql()} * ABS(COALESCE("payments".amount_kopecks, 0)::bigint)::bigint)::bigint
				), 0)::bigint AS net_paid_kopecks
			FROM payments "payments"
			WHERE "payments".organization_id = ${organizationId}::uuid
				AND COALESCE("payments".invoice_id, "payments".document_id) IS NOT NULL
				AND "payments".status IN ('paid', 'refunded')
				AND (
					NOT EXISTS (
						SELECT 1 FROM patients p_sb
						WHERE p_sb.id = "payments".patient_id AND p_sb.is_training_sandbox = true
					)
					AND ("payments".visit_id IS NULL OR NOT EXISTS (
						SELECT 1 FROM visits v_sb
						WHERE v_sb.id = "payments".visit_id AND v_sb.is_training_sandbox = true
					))
					AND ("payments".invoice_id IS NULL OR NOT EXISTS (
						SELECT 1 FROM patient_invoices pi_sb
						WHERE pi_sb.id = "payments".invoice_id AND pi_sb.is_training_sandbox = true
					))
					AND ("payments".document_id IS NULL OR NOT EXISTS (
						SELECT 1 FROM patient_invoices pi_sb2
						WHERE pi_sb2.id = "payments".document_id AND pi_sb2.is_training_sandbox = true
					))
				)
			GROUP BY COALESCE("payments".invoice_id, "payments".document_id)
		)
		SELECT
			pi.id,
			pi.status,
			COALESCE(pi.total_price_kopecks, 0)::bigint AS total_price_kopecks,
			COALESCE(pi.issued_at, pi.created_at) AS ref_date,
			pf.net_paid_kopecks
		FROM patient_invoices pi
		JOIN pay_flows pf ON pf.invoice_id = pi.id
		WHERE pi.organization_id = ${organizationId}::uuid
			AND pi.status NOT IN ('voided', 'cancelled')
			AND ${NOT_SANDBOX_INVOICE_ALIAS_SQL}
			AND pf.pay_cnt > 0
			AND (
				(pi.status = 'paid' AND COALESCE(pi.total_price_kopecks, 0) > 0 AND pf.net_paid_kopecks < COALESCE(pi.total_price_kopecks, 0))
				OR (pi.status = 'refunded' AND pf.net_paid_kopecks > 0)
			)
		ORDER BY pi.id ASC
		LIMIT 250
	`);
	for (const row of invSettlementMismatchRes.rows) {
		const invId = readRowString(row, "id");
		const status = readRowString(row, "status");
		const invTotalKop = toBigIntStrict(row.total_price_kopecks);
		const netPaidKop = toBigIntStrict(row.net_paid_kopecks);
		const refDate = toOptionalDate(row.ref_date);
		const invDateRu = formatReconcilerDateRu(refDate, orgTimeZone);
		const invLabel = invDateRu ? `от ${invDateRu}` : "пациента";
		if (status === "paid") {
			discrepancies.push({
				code: "INVOICE_PAYMENT_SETTLEMENT_MISMATCH",
				severity: "critical",
				entityType: "patient_invoice",
				entityId: invId,
				expectedKopecks: toSafeNumber(invTotalKop),
				actualKopecks: toSafeNumber(netPaidKop),
				deltaKopecks: toSafeNumber(netPaidKop - invTotalKop),
				message: `Счёт ${invLabel} отмечен как оплаченный, но сумма оплат (${formatReconcilerMoney(netPaidKop)}) меньше суммы счёта (${formatReconcilerMoney(invTotalKop)}).`,
				details: {
					issuedAt: refDate?.toISOString() ?? null,
					actualKopecks: toSafeNumber(netPaidKop),
					expectedKopecks: toSafeNumber(invTotalKop),
				},
			});
		} else {
			discrepancies.push({
				code: "INVOICE_PAYMENT_SETTLEMENT_MISMATCH",
				severity: "critical",
				entityType: "patient_invoice",
				entityId: invId,
				expectedKopecks: 0,
				actualKopecks: toSafeNumber(netPaidKop),
				deltaKopecks: toSafeNumber(netPaidKop),
				message: `Счёт ${invLabel} отмечен как возвращённый, но остался чистый платёж (${formatReconcilerMoney(netPaidKop)}).`,
				details: {
					issuedAt: refDate?.toISOString() ?? null,
					actualKopecks: toSafeNumber(netPaidKop),
					expectedKopecks: 0,
				},
			});
		}
	}

	// 3. Invariant 3: payments <-> cash_operations via global SQL aggregation + deposit/family keyset checks
	const paymentCashMismatchRes = await tx.execute(sql`
		WITH op_by_payment AS (
			SELECT
				co.metadata->>'paymentId' AS payment_id,
				SUM(COALESCE(co.amount_kopecks, 0))::bigint AS sum_signed_kopecks,
				SUM(ABS(COALESCE(co.amount_kopecks, 0)))::bigint AS sum_abs_kopecks,
				MIN(co.created_at) AS first_op_at
			FROM cash_operations co
			WHERE co.organization_id = ${organizationId}::uuid
				AND co.metadata->>'paymentId' IS NOT NULL
				AND co.metadata->>'paymentId' <> ''
			GROUP BY co.metadata->>'paymentId'
		),
		valid_payments AS (
			SELECT p.id, p.amount_kopecks, COALESCE(p.paid_at, p.created_at) AS ref_date
			FROM payments p
			WHERE p.organization_id = ${organizationId}::uuid
				AND p.status IN ('paid', 'refunded')
				AND ${NOT_SANDBOX_PAYMENT_ALIAS_SQL}
		)
		SELECT
			op.payment_id,
			op.sum_signed_kopecks,
			op.sum_abs_kopecks,
			op.first_op_at,
			vp.id AS found_payment_id,
			vp.amount_kopecks AS payment_amount_kopecks,
			vp.ref_date AS payment_ref_date
		FROM op_by_payment op
		LEFT JOIN valid_payments vp ON vp.id::text = op.payment_id
		WHERE vp.id IS NULL
			OR (ABS(COALESCE(vp.amount_kopecks, 0)) > 0 AND op.sum_abs_kopecks <> ABS(COALESCE(vp.amount_kopecks, 0)))
		ORDER BY op.payment_id ASC
		LIMIT 250
	`);
	for (const row of paymentCashMismatchRes.rows) {
		const linkedPaymentId = readRowString(row, "payment_id");
		const foundPaymentId = readRowNullableString(row, "found_payment_id");
		if (!foundPaymentId) {
			const sumLinkedKop = toBigIntStrict(row.sum_signed_kopecks);
			const firstOpAt = toOptionalDate(row.first_op_at);
			const opDateRu = formatReconcilerDateRu(firstOpAt, orgTimeZone);
			discrepancies.push({
				code: "PAYMENT_TO_CASH_OPERATION_MISMATCH",
				severity: "critical",
				entityType: "payment",
				entityId: linkedPaymentId,
				expectedKopecks: 0,
				actualKopecks: toSafeNumber(sumLinkedKop),
				deltaKopecks: toSafeNumber(sumLinkedKop),
				message: `Кассовая операция${opDateRu ? ` от ${opDateRu}` : ""} ссылается на отсутствующий или отменённый платёж (${formatReconcilerMoney(sumLinkedKop)}).`,
				details: {
					createdAt: firstOpAt?.toISOString() ?? null,
					actualKopecks: toSafeNumber(sumLinkedKop),
					expectedKopecks: 0,
				},
			});
			continue;
		}
		const paymentAmountRaw = toBigIntStrict(row.payment_amount_kopecks);
		const paymentAbsKop = paymentAmountRaw < 0n ? -paymentAmountRaw : paymentAmountRaw;
		const cashOpsAbsSum = toBigIntStrict(row.sum_abs_kopecks);
		const payDate = toOptionalDate(row.payment_ref_date);
		const payDateRu = formatReconcilerDateRu(payDate, orgTimeZone);
		discrepancies.push({
			code: "PAYMENT_TO_CASH_OPERATION_MISMATCH",
			severity: "warning",
			entityType: "payment",
			entityId: linkedPaymentId,
			expectedKopecks: toSafeNumber(paymentAbsKop),
			actualKopecks: toSafeNumber(cashOpsAbsSum),
			deltaKopecks: toSafeNumber(cashOpsAbsSum - paymentAbsKop),
			message: `Сумма кассовых операций (${formatReconcilerMoney(cashOpsAbsSum)}) по платежу${payDateRu ? ` от ${payDateRu}` : ""} не совпадает с суммой платежа (${formatReconcilerMoney(paymentAbsKop)}).`,
			details: {
				paidAt: payDate?.toISOString() ?? null,
				actualKopecks: toSafeNumber(cashOpsAbsSum),
				expectedKopecks: toSafeNumber(paymentAbsKop),
			},
		});
	}

	let lastFamilyId: string | null = null;
	while (true) {
		const famBatch = await tx
			.select({
				id: familyGroups.id,
				name: familyGroups.name,
				groupName: familyGroups.groupName,
				balance: familyGroups.balance,
				balanceKopecks: familyGroups.balanceKopecks,
			})
			.from(familyGroups)
			.where(
				lastFamilyId
					? and(eq(familyGroups.organizationId, organizationId), gt(familyGroups.id, lastFamilyId))
					: eq(familyGroups.organizationId, organizationId),
			)
			.orderBy(asc(familyGroups.id))
			.limit(KEYSET_BATCH_SIZE);
		if (famBatch.length === 0) break;
		for (const fam of famBatch) {
			const colKop = toBigIntStrict(fam.balanceKopecks);
			const numKop = BigInt(parseKopecks(fam.balance));
			if (colKop < 0n || colKop !== numKop) {
				const famLabel = fam.name || fam.groupName || "Семейный кошелёк";
				discrepancies.push({
					code: "DEPOSIT_LEDGER_MISMATCH",
					severity: "critical",
					entityType: "family_group",
					entityId: fam.id,
					expectedKopecks: toSafeNumber(numKop),
					actualKopecks: toSafeNumber(colKop),
					deltaKopecks: toSafeNumber(colKop - numKop),
					message: `Баланс семейного кошелька «${famLabel}» (${formatReconcilerMoney(colKop)}) расходится с учётным остатком (${formatReconcilerMoney(numKop)}).`,
					details: {
						familyName: famLabel,
						actualKopecks: toSafeNumber(colKop),
						expectedKopecks: toSafeNumber(numKop),
					},
				});
			}
			lastFamilyId = fam.id;
		}
		if (famBatch.length < KEYSET_BATCH_SIZE) break;
	}

	let lastDepositId: string | null = null;
	while (true) {
		const depBatch = await tx
			.select({
				id: advanceDepositTaggings.id,
				depositAmountKopecks: advanceDepositTaggings.depositAmountKopecks,
				createdAt: advanceDepositTaggings.createdAt,
			})
			.from(advanceDepositTaggings)
			.where(
				lastDepositId
					? and(
							eq(advanceDepositTaggings.organizationId, organizationId),
							gt(advanceDepositTaggings.id, lastDepositId),
						)
					: eq(advanceDepositTaggings.organizationId, organizationId),
			)
			.orderBy(asc(advanceDepositTaggings.id))
			.limit(KEYSET_BATCH_SIZE);
		if (depBatch.length === 0) break;
		for (const dep of depBatch) {
			const depKop = toBigIntStrict(dep.depositAmountKopecks);
			if (depKop < 0n) {
				const depDateRu = formatReconcilerDateRu(dep.createdAt, orgTimeZone);
				discrepancies.push({
					code: "DEPOSIT_LEDGER_MISMATCH",
					severity: "critical",
					entityType: "advance_deposit_tagging",
					entityId: dep.id,
					expectedKopecks: 0,
					actualKopecks: toSafeNumber(depKop),
					deltaKopecks: toSafeNumber(depKop),
					message: `Авансовый депозит${depDateRu ? ` от ${depDateRu}` : ""} ушёл в минус (${formatReconcilerMoney(depKop)}).`,
					details: {
						createdAt: dep.createdAt?.toISOString() ?? null,
						actualKopecks: toSafeNumber(depKop),
						expectedKopecks: 0,
					},
				});
			}
			lastDepositId = dep.id;
		}
		if (depBatch.length < KEYSET_BATCH_SIZE) break;
	}

	// 4. Invariant 4: fiscal_receipt_queue consistency vs payments (JOIN in SQL)
	const fiscalMismatchRes = await tx.execute(sql`
		SELECT
			fq.id,
			(fq.payload_json->>'totalKopecks')::bigint AS payload_total_kopecks,
			ABS(COALESCE(p.amount_kopecks, 0))::bigint AS payment_abs_kopecks,
			COALESCE(p.paid_at, p.created_at) AS ref_date
		FROM fiscal_receipt_queue fq
		JOIN payments p ON p.id = fq.payment_id AND p.organization_id = fq.organization_id
		WHERE fq.organization_id = ${organizationId}::uuid
			AND p.status IN ('paid', 'refunded')
			AND ${NOT_SANDBOX_PAYMENT_ALIAS_SQL}
			AND jsonb_typeof(fq.payload_json->'totalKopecks') = 'number'
			AND (fq.payload_json->>'totalKopecks') ~ '^-?\\d+$'
			AND (fq.payload_json->>'totalKopecks')::bigint <> ABS(COALESCE(p.amount_kopecks, 0))::bigint
		ORDER BY fq.id ASC
		LIMIT 250
	`);
	for (const row of fiscalMismatchRes.rows) {
		const fId = readRowString(row, "id");
		const payloadTotalKop = toBigIntStrict(row.payload_total_kopecks);
		const paymentAbsKop = toBigIntStrict(row.payment_abs_kopecks);
		const payDate = toOptionalDate(row.ref_date);
		const payDateRu = formatReconcilerDateRu(payDate, orgTimeZone);
		discrepancies.push({
			code: "FISCAL_QUEUE_AMOUNT_MISMATCH",
			severity: "critical",
			entityType: "fiscal_receipt_queue",
			entityId: fId,
			expectedKopecks: toSafeNumber(paymentAbsKop),
			actualKopecks: toSafeNumber(payloadTotalKop),
			deltaKopecks: toSafeNumber(payloadTotalKop - paymentAbsKop),
			message: `Сумма в очереди чеков (${formatReconcilerMoney(payloadTotalKop)}) не совпадает с платежом${payDateRu ? ` от ${payDateRu}` : ""} (${formatReconcilerMoney(paymentAbsKop)}).`,
			details: {
				paidAt: payDate?.toISOString() ?? null,
				actualKopecks: toSafeNumber(payloadTotalKop),
				expectedKopecks: toSafeNumber(paymentAbsKop),
			},
		});
	}

	// 5. Invariant 5: closed cash_box_shifts immutability and balance delta consistency via SQL
	const mutatedShiftsRes = await tx.execute(sql`
		SELECT
			s.id,
			s.cash_box_id,
			s.shift_number,
			s.opened_at,
			s.closed_at,
			co.amount_kopecks,
			co.created_at AS op_created_at
		FROM cash_box_shifts s
		JOIN cash_operations co ON co.shift_id = s.id AND co.organization_id = s.organization_id
		WHERE s.organization_id = ${organizationId}::uuid
			AND s.status = 'closed'
			AND s.closed_at IS NOT NULL
			AND co.created_at > s.closed_at
		ORDER BY s.id ASC, co.id ASC
		LIMIT 250
	`);
	for (const row of mutatedShiftsRes.rows) {
		const shiftId = readRowString(row, "id");
		const cashBoxName = boxNameById.get(readRowString(row, "cash_box_id"));
		const shiftNumber = Number(toBigIntStrict(row.shift_number));
		const openedAt = toOptionalDate(row.opened_at);
		const closedAt = toOptionalDate(row.closed_at);
		const opCreatedAt = toOptionalDate(row.op_created_at);
		const opAmountKop = toBigIntStrict(row.amount_kopecks);
		const shiftLabel = formatShiftLabelRu(
			{ shiftNumber, openedAt, closedAt },
			cashBoxName,
			orgTimeZone,
		);
		discrepancies.push({
			code: "CLOSED_SHIFT_MUTATED_AFTER_CLOSE",
			severity: "critical",
			entityType: "cash_box_shift",
			entityId: shiftId,
			expectedKopecks: closedAt?.getTime() ?? 0,
			actualKopecks: opCreatedAt?.getTime() ?? 0,
			deltaKopecks: toSafeNumber(opAmountKop),
			message: `В закрытую смену ${shiftLabel} добавлена операция на ${formatReconcilerMoney(opAmountKop)} после времени закрытия.`,
			details: {
				shiftNumber,
				openedAt: openedAt?.toISOString() ?? null,
				closedAt: closedAt?.toISOString() ?? null,
				cashBoxName: cashBoxName ?? null,
				actualKopecks: toSafeNumber(opAmountKop),
				expectedKopecks: 0,
			},
		});
	}

	const shiftBalanceMismatchRes = await tx.execute(sql`
		SELECT
			s.id,
			s.cash_box_id,
			s.shift_number,
			s.opened_at,
			s.closed_at,
			COALESCE(s.start_balance_kopecks, 0)::bigint AS start_balance_kopecks,
			s.closing_balance_kopecks::bigint AS closing_balance_kopecks,
			COALESCE(SUM(${SIGNED_CASH_OP_DELTA_SQL}), 0)::bigint AS shift_delta_kopecks,
			COUNT(co.id)::bigint AS op_count
		FROM cash_box_shifts s
		JOIN cash_operations co ON co.shift_id = s.id AND co.organization_id = s.organization_id
		WHERE s.organization_id = ${organizationId}::uuid
			AND s.status = 'closed'
			AND s.closing_balance_kopecks IS NOT NULL
		GROUP BY s.id, s.cash_box_id, s.shift_number, s.opened_at, s.closed_at, s.start_balance_kopecks, s.closing_balance_kopecks
		HAVING COUNT(co.id) > 0
			AND (COALESCE(s.start_balance_kopecks, 0)::bigint + COALESCE(SUM(${SIGNED_CASH_OP_DELTA_SQL}), 0)::bigint) <> s.closing_balance_kopecks::bigint
		ORDER BY s.id ASC
		LIMIT 250
	`);
	for (const row of shiftBalanceMismatchRes.rows) {
		const shiftId = readRowString(row, "id");
		const cashBoxName = boxNameById.get(readRowString(row, "cash_box_id"));
		const shiftNumber = Number(toBigIntStrict(row.shift_number));
		const openedAt = toOptionalDate(row.opened_at);
		const closedAt = toOptionalDate(row.closed_at);
		const startKop = toBigIntStrict(row.start_balance_kopecks);
		const closeKop = toBigIntStrict(row.closing_balance_kopecks);
		const shiftDeltaKop = toBigIntStrict(row.shift_delta_kopecks);
		const expectedCloseKop = startKop + shiftDeltaKop;
		const shiftLabel = formatShiftLabelRu(
			{ shiftNumber, openedAt, closedAt },
			cashBoxName,
			orgTimeZone,
		);
		discrepancies.push({
			code: "CLOSED_SHIFT_MUTATED_AFTER_CLOSE",
			severity: "critical",
			entityType: "cash_box_shift",
			entityId: shiftId,
			expectedKopecks: toSafeNumber(expectedCloseKop),
			actualKopecks: toSafeNumber(closeKop),
			deltaKopecks: toSafeNumber(closeKop - expectedCloseKop),
			message: `Баланс закрытой смены ${shiftLabel} (${formatReconcilerMoney(closeKop)}) не сходится с открытием и операциями (${formatReconcilerMoney(expectedCloseKop)}).`,
			details: {
				shiftNumber,
				openedAt: openedAt?.toISOString() ?? null,
				closedAt: closedAt?.toISOString() ?? null,
				cashBoxName: cashBoxName ?? null,
				actualKopecks: toSafeNumber(closeKop),
				expectedKopecks: toSafeNumber(expectedCloseKop),
			},
		});
	}

	// 6. Invariant 6: Relational FK integrity via anti-joins & fiscal_receipt_queue.client_mutation_id uniqueness
	const orphanPaymentsRes = await tx.execute(sql`
		SELECT
			p.id,
			COALESCE(p.paid_at, p.created_at) AS ref_date,
			(p.parent_payment_id IS NOT NULL AND NOT EXISTS (
				SELECT 1 FROM payments pp WHERE pp.id = p.parent_payment_id AND pp.organization_id = p.organization_id
			)) AS missing_parent,
			(p.invoice_id IS NOT NULL AND NOT EXISTS (
				SELECT 1 FROM patient_invoices pi WHERE pi.id = p.invoice_id AND pi.organization_id = p.organization_id
			)) AS missing_invoice,
			(p.installment_contract_id IS NOT NULL AND NOT EXISTS (
				SELECT 1 FROM installment_contracts ic WHERE ic.id = p.installment_contract_id AND ic.organization_id = p.organization_id
			)) AS missing_installment
		FROM payments p
		WHERE p.organization_id = ${organizationId}::uuid
			AND p.status IN ('paid', 'refunded')
			AND ${NOT_SANDBOX_PAYMENT_ALIAS_SQL}
			AND (
				(p.parent_payment_id IS NOT NULL AND NOT EXISTS (
					SELECT 1 FROM payments pp WHERE pp.id = p.parent_payment_id AND pp.organization_id = p.organization_id
				))
				OR (p.invoice_id IS NOT NULL AND NOT EXISTS (
					SELECT 1 FROM patient_invoices pi WHERE pi.id = p.invoice_id AND pi.organization_id = p.organization_id
				))
				OR (p.installment_contract_id IS NOT NULL AND NOT EXISTS (
					SELECT 1 FROM installment_contracts ic WHERE ic.id = p.installment_contract_id AND ic.organization_id = p.organization_id
				))
			)
		ORDER BY p.id ASC
		LIMIT 250
	`);
	for (const row of orphanPaymentsRes.rows) {
		const payId = readRowString(row, "id");
		const payDateRu = formatReconcilerDateRu(toOptionalDate(row.ref_date), orgTimeZone);
		if (row.missing_parent === true) {
			discrepancies.push({
				code: "FK_INTEGRITY_MISMATCH",
				severity: "critical",
				entityType: "payment",
				entityId: payId,
				expectedKopecks: 0,
				actualKopecks: 0,
				deltaKopecks: 0,
				message: `Платёж${payDateRu ? ` от ${payDateRu}` : ""} ссылается на отсутствующий родительский платёж.`,
			});
		}
		if (row.missing_invoice === true) {
			discrepancies.push({
				code: "FK_INTEGRITY_MISMATCH",
				severity: "critical",
				entityType: "payment",
				entityId: payId,
				expectedKopecks: 0,
				actualKopecks: 0,
				deltaKopecks: 0,
				message: `Платёж${payDateRu ? ` от ${payDateRu}` : ""} ссылается на отсутствующий счёт пациента.`,
			});
		}
		if (row.missing_installment === true) {
			discrepancies.push({
				code: "FK_INTEGRITY_MISMATCH",
				severity: "critical",
				entityType: "payment",
				entityId: payId,
				expectedKopecks: 0,
				actualKopecks: 0,
				deltaKopecks: 0,
				message: `Платёж${payDateRu ? ` от ${payDateRu}` : ""} ссылается на отсутствующий договор рассрочки.`,
			});
		}
	}

	const orphanInstallmentsRes = await tx.execute(sql`
		SELECT ic.id
		FROM installment_contracts ic
		WHERE ic.organization_id = ${organizationId}::uuid
			AND ic.invoice_id IS NOT NULL
			AND NOT EXISTS (
				SELECT 1 FROM patient_invoices pi
				WHERE pi.id = ic.invoice_id AND pi.organization_id = ic.organization_id
			)
		ORDER BY ic.id ASC
		LIMIT 250
	`);
	for (const row of orphanInstallmentsRes.rows) {
		discrepancies.push({
			code: "FK_INTEGRITY_MISMATCH",
			severity: "critical",
			entityType: "installment_contract",
			entityId: readRowString(row, "id"),
			expectedKopecks: 0,
			actualKopecks: 0,
			deltaKopecks: 0,
			message: "Договор рассрочки ссылается на отсутствующий счёт пациента.",
		});
	}

	const duplicateFiscalCm = await tx.execute(sql`
		SELECT client_mutation_id, COUNT(*)::int AS cnt
		FROM fiscal_receipt_queue
		WHERE organization_id = ${organizationId}::uuid
			AND client_mutation_id IS NOT NULL
		GROUP BY client_mutation_id
		HAVING COUNT(*) > 1
	`);
	for (const dupRow of duplicateFiscalCm.rows) {
		discrepancies.push({
			code: "FK_INTEGRITY_MISMATCH",
			severity: "critical",
			entityType: "fiscal_receipt_queue",
			entityId: String(Reflect.get(dupRow, "client_mutation_id") ?? "unknown"),
			expectedKopecks: 1,
			actualKopecks: Number(Reflect.get(dupRow, "cnt") ?? 2),
			deltaKopecks: 0,
			message: "Обнаружен дубликат кассового чека в очереди печати.",
		});
	}

	// 7. Invariant 7: Append-only trigger protection on cash_operations & storno integrity via SQL anti-join
	const appendOnlyTriggers = await tx.execute(sql`
		SELECT tgname, tgenabled
		FROM pg_trigger
		WHERE tgrelid = 'public.cash_operations'::regclass
			AND NOT tgisinternal
			AND tgname IN ('trg_cash_operations_append_only_row', 'trg_cash_operations_append_only_truncate')
			AND tgenabled IN ('O', 'A')
	`);
	if (appendOnlyTriggers.rows.length < 2) {
		discrepancies.push({
			code: "APPEND_ONLY_INVARIANT_MISMATCH",
			severity: "critical",
			entityType: "cash_operations",
			entityId: organizationId,
			expectedKopecks: 2,
			actualKopecks: appendOnlyTriggers.rows.length,
			deltaKopecks: appendOnlyTriggers.rows.length - 2,
			message: "В журнале кассовых операций отключена защита истории от перезаписи.",
		});
	}

	const orphanStornoRes = await tx.execute(sql`
		SELECT co.id, co.created_at
		FROM cash_operations co
		WHERE co.organization_id = ${organizationId}::uuid
			AND COALESCE(co.metadata->>'isStorno', 'false') IN ('true')
			AND (co.metadata->>'originalCashOperationId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
			AND NOT EXISTS (
				SELECT 1 FROM cash_operations orig
				WHERE orig.organization_id = co.organization_id
					AND orig.id::text = co.metadata->>'originalCashOperationId'
			)
		ORDER BY co.id ASC
		LIMIT 250
	`);
	for (const row of orphanStornoRes.rows) {
		const opDateRu = formatReconcilerDateRu(toOptionalDate(row.created_at), orgTimeZone);
		discrepancies.push({
			code: "APPEND_ONLY_INVARIANT_MISMATCH",
			severity: "warning",
			entityType: "cash_operation",
			entityId: readRowString(row, "id"),
			expectedKopecks: 1,
			actualKopecks: 0,
			deltaKopecks: -1,
			message: `Сторно-операция${opDateRu ? ` от ${opDateRu}` : ""} ссылается на отсутствующую исходную проводку.`,
		});
	}

	return {
		ok: discrepancies.length === 0,
		organizationId,
		checkedAt: new Date().toISOString(),
		checksExecuted,
		discrepancies,
	};
}

export async function reconcileOrganizationLedgerIntegrity(
	organizationId: string,
	existingTx?: TenantDb,
): Promise<LedgerIntegrityReport> {
	if (existingTx) {
		return reconcileOrganizationLedgerIntegrityInTx(existingTx, organizationId);
	}
	return withTenantReadCtx(organizationId, async (tx) =>
		reconcileOrganizationLedgerIntegrityInTx(tx, organizationId),
	);
}
