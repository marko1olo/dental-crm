/**
 * paymentRefundSql.ts — Canonical Drizzle SQL predicates & expressions for `payments` refund handling.
 *
 * Mirrors `packages/shared/src/finance/paymentRefundNormalization.ts` so PostgreSQL aggregations
 * handle all 3 refund formats identically:
 *   1. Negative counter-entry (`status = 'refunded'` and `amount_kopecks < 0`)
 *   2. Explicit refund metadata or negative amount on `paid` (`amount_kopecks < 0` / `amount_rub < 0` /
 *      `fiscal_receipt->>'operationType' = 'income_return'` / `fiscal_receipt->>'type' in (...)`)
 *   3. Standalone positive `status = 'refunded'` (excluding `refundedInPlace = true`)
 */

import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import type { TenantDb } from "./rls.js";
import { generatedDocuments, payments } from "./schema.js";

const SQL_KOPECKS_PER_RUBLE = 100;

/**
 * Exact non-negative integer kopecks expression (`bigint`) preferring non-zero `amount_kopecks`
 * and falling back to `round(amount_rub * 100)` for legacy rows.
 */
export function paymentAbsKopecksSql(): SQL<number> {
	return sql<number>`abs(coalesce(${payments.amountKopecks}, 0)::bigint)::bigint`;
}

/**
 * Exact non-negative legacy ruble expression (for queries selecting separate exact/legacy buckets).
 */
export function paymentAbsRubSql(): SQL<number> {
	return sql<number>`(abs(coalesce(${payments.amountKopecks}, 0)::bigint)::numeric / ${SQL_KOPECKS_PER_RUBLE})`;
}

/**
 * SQL predicate identifying explicit refund rows (negative amount or explicit refund metadata)
 * as opposed to an original positive `paid` payment flipped in-place to `status = 'refunded'`.
 */
export function isPaymentExplicitRefundRowSql(): SQL {
	return sql`(
		coalesce(${payments.amountKopecks}, 0) < 0
		or lower(coalesce(${payments.fiscalReceipt}->>'operationType', '')) in ('income_return', 'refund')
		or lower(coalesce(${payments.fiscalReceipt}->>'type', '')) in ('refund', 'income_return', 'advance_refund', 'return', 'refund_correction')
	)`;
}

/**
 * SQL predicate identifying whether a `payments` row is a refund across all 3 formats.
 */
export function isPaymentRefundFlowSql(): SQL {
	return sql`(
		${payments.status} = 'refunded'
		or ${isPaymentExplicitRefundRowSql()}
	)`;
}

/**
 * SQL predicate identifying an in-place voided/refunded payment tagged `refundedInPlace = true`.
 */
export function isPaymentInPlaceRefundedSql(): SQL {
	return sql`(${payments.status} = 'refunded' and coalesce((${payments.fiscalReceipt}->>'refundedInPlace')::boolean, false) = true)`;
}

/**
 * SQL predicate detecting whether a positive `payments` row has a paired refund counter-entry row
 * linked via `parent_payment_id` or legacy `[ref:<id>]` note tag.
 */
export function hasPairedRefundCounterEntrySql(): SQL {
	return sql`exists (
		select 1 from payments pr
		where pr.organization_id = "payments"."organization_id"
			and pr.id <> "payments"."id"
			and (
				pr.parent_payment_id = "payments"."id"
				or strpos(coalesce(pr.note, ''), '[ref:' || "payments"."id"::text || ']') > 0
			)
			and (
				coalesce(pr.amount_kopecks, 0) < 0
				or lower(coalesce(pr.fiscal_receipt->>'operationType', '')) in ('income_return', 'refund')
				or lower(coalesce(pr.fiscal_receipt->>'type', '')) in ('refund', 'income_return', 'advance_refund', 'return', 'refund_correction')
			)
			and pr.status in ('paid', 'refunded')
	)`;
}

/**
 * SQL predicate detecting legacy positive `status = 'refunded'` rows that were flipped in-place
 * by `applyPaymentRefundSettlementsInDb` before `refundedInPlace = true` was written.
 * `generated_documents.payload_json` is `text`, so `strpos` avoids throwing on malformed JSON.
 */
export function hasIssuedRefundDocumentSql(): SQL {
	return sql`exists (
		select 1 from generated_documents gd
		where gd.organization_id = "payments"."organization_id"
			and gd.patient_id = "payments"."patient_id"
			and gd.kind = 'payment_refund_correction_request'
			and gd.status = 'issued'
			and strpos(coalesce(gd.payload_json, ''), "payments"."id"::text) > 0
	)`;
}

/**
 * Returns the subset of `candidateIds` that have at least one paired refund counter-entry row
 * in `payments` (`parent_payment_id` or legacy `[ref:<id>]` note tag).
 */
export async function findPairedRefundOriginalPaymentIds(
	tx: TenantDb,
	organizationId: string,
	candidateIds: readonly string[],
): Promise<Set<string>> {
	const paired = new Set<string>();
	if (candidateIds.length === 0) return paired;

	const idList = [...new Set(candidateIds)];
	const refConditions = idList.map(
		(id) => sql`strpos(coalesce(${payments.note}, ''), ${`[ref:${id}]`}) > 0`,
	);
	const rows = await tx
		.select({
			parentPaymentId: payments.parentPaymentId,
			note: payments.note,
		})
		.from(payments)
		.where(
			and(
				eq(payments.organizationId, organizationId),
				inArray(payments.status, ["paid", "refunded"]),
				isPaymentExplicitRefundRowSql(),
				or(inArray(payments.parentPaymentId, idList), ...refConditions),
			),
		);

	const candidateSet = new Set(idList);
	for (const row of rows) {
		if (row.parentPaymentId && candidateSet.has(row.parentPaymentId)) {
			paired.add(row.parentPaymentId);
		}
		if (row.note) {
			for (const id of idList) {
				if (row.note.includes(`[ref:${id}]`)) {
					paired.add(id);
				}
			}
		}
	}
	return paired;
}

/**
 * Returns the subset of `candidateIds` referenced by an issued `payment_refund_correction_request`
 * document in `generated_documents` (covers legacy rows flipped before `refundedInPlace = true`).
 */
export async function findIssuedRefundDocumentPaymentIds(
	tx: TenantDb,
	organizationId: string,
	candidateIds: readonly string[],
): Promise<Set<string>> {
	const matched = new Set<string>();
	if (candidateIds.length === 0) return matched;

	const idList = [...new Set(candidateIds)];
	const refConditions = idList.map(
		(id) => sql`strpos(coalesce(${generatedDocuments.payloadJson}, ''), ${id}) > 0`,
	);
	const rows = await tx
		.select({ payloadJson: generatedDocuments.payloadJson })
		.from(generatedDocuments)
		.where(
			and(
				eq(generatedDocuments.organizationId, organizationId),
				eq(generatedDocuments.kind, "payment_refund_correction_request"),
				eq(generatedDocuments.status, "issued"),
				or(...refConditions),
			),
		);

	for (const row of rows) {
		if (!row.payloadJson) continue;
		for (const id of idList) {
			if (row.payloadJson.includes(id)) {
				matched.add(id);
			}
		}
	}
	return matched;
}

/**
 * SQL predicate matching true income payment rows (excluding refunds and in-place reversals).
 */
export function isIncomePaymentRowSql(): SQL {
	return sql`(${payments.status} = 'paid' and not (${isPaymentRefundFlowSql()}))`;
}

/**
 * Signed flow multiplier:
 *   • `0`  for ignored statuses or unpaired in-place refunded originals (`refundedInPlace = true` or legacy issued refund doc)
 *   • `-1` for explicit refund counter-entries / negative rows / standalone legacy positive `status = 'refunded'`
 *   • `+1` for `paid` income rows AND original positive `refunded` rows paired with a counter-entry row
 *
 * Double-entry invariant:
 *   • Paired cashbox/acquiring refund (`+X` original + `-X` counter-entry) nets to `0`, preserving cash-date attribution.
 *   • Unpaired document/webhook in-place refund (`+X` flipped to `refunded`, no counter-entry) contributes `0` instead of `-X`.
 */
export function paymentFlowSignSql(): SQL<number> {
	return sql<number>`(case
		when ${payments.status} not in ('paid', 'refunded') then 0
		when ${isPaymentExplicitRefundRowSql()} then -1
		when ${payments.status} = 'paid' then 1
		when ${hasPairedRefundCounterEntrySql()} then 1
		when ${isPaymentInPlaceRefundedSql()} then 0
		when ${hasIssuedRefundDocumentSql()} then 0
		else -1
	end)`;
}

/**
 * Signed integer kopecks (`bigint`) for period flow / revenue / doctor profitability queries.
 */
export function paymentSignedFlowKopecksSql(): SQL<number> {
	return sql<number>`(${paymentFlowSignSql()} * ${paymentAbsKopecksSql()})::bigint`;
}

/**
 * Signed legacy ruble amount (`numeric`) for legacy rows where `amount_kopecks` is null or 0.
 */
export function paymentSignedLegacyFlowRubSql(): SQL<number> {
	return sql<number>`(case when (${payments.amountKopecks} is null or ${payments.amountKopecks} = 0) then (${paymentFlowSignSql()} * ${paymentAbsRubSql()}) else 0 end)`;
}

/**
 * SQL predicate excluding payments linked (via `invoice_id` or legacy `document_id`)
 * to a `voided` or `cancelled` `patient_invoices` row.
 * Uses `COALESCE(invoice_id, document_id)` so autonomous `invoice_id`-only payments
 * cannot bypass void/cancellation filters.
 * When `orgId` is omitted, correlates against `"payments"."organization_id"`.
 */
export function isNotVoidedOrCancelledInvoicePaymentSql(orgId?: string): SQL {
	const orgPredicate = orgId
		? sql`pi.organization_id = ${orgId}`
		: sql`pi.organization_id = "payments"."organization_id"`;
	return sql`(coalesce(${payments.invoiceId}, ${payments.documentId}) is null or not exists (
		select 1 from patient_invoices pi
		where pi.id = coalesce(${payments.invoiceId}, ${payments.documentId})
			and ${orgPredicate}
			and pi.status in ('voided', 'cancelled')
	))`;
}

/**
 * Exact integer kopecks (`bigint`) when `amount_kopecks` is populated, else 0 (to pair with legacy ruble fallback).
 */
export function paymentSignedExactFlowKopecksSql(): SQL<number> {
	return sql<number>`(case when ${payments.amountKopecks} is not null and ${payments.amountKopecks} <> 0 then ${paymentSignedFlowKopecksSql()} else 0::bigint end)::bigint`;
}
