/**
 * apps/api/src/routes/cashbox/refundModules/refundLookupAndValidation.ts
 * Stage 1: Idempotent replay check & row-locked over-refund guards for payments/invoices.
 */

import { and, asc, eq, inArray, lt, or, sql } from "drizzle-orm";
import { kopecksToNumericString } from "@dental/shared";
import {
	cashBoxes,
	cashOperations,
	fiscalReceiptQueue,
	patientInvoices,
	payments,
} from "../../../db/schema.js";
import type { TenantDb } from "../../../db/rls.js";
import { isNotVoidedOrCancelledInvoicePaymentSql } from "../../../db/paymentRefundSql.js";
import { isNotSandboxPaymentSql } from "../../../services/finance/trainingSandboxIsolation.js";
import { isValidUuid } from "../../../utils/httpIdempotency.js";
import type { CashRefundTxResult } from "./types.js";

function resolveSignedPaymentKopecks(row: {
	amountKopecks: bigint | number | null | undefined;
}): bigint {
	if (row.amountKopecks !== null && row.amountKopecks !== undefined) {
		return BigInt(row.amountKopecks);
	}
	return 0n;
}

export function resolveInvoiceTotalKopecks(inv: typeof patientInvoices.$inferSelect): bigint {
	return BigInt(inv.totalPriceKopecks ?? 0);
}

export async function checkCashRefundReplay(
	tx: TenantDb,
	orgId: string,
	effectiveMutationId: string,
	requestedCashBoxId?: string,
): Promise<Extract<CashRefundTxResult, { kind: "replay" }> | null> {
	const [existingRefund] = await tx
		.select()
		.from(payments)
		.where(
			and(
				eq(payments.organizationId, orgId),
				eq(payments.clientMutationId, effectiveMutationId),
				lt(payments.amountKopecks, 0n),
			),
		)
		.limit(1);

	if (!existingRefund) {
		return null;
	}

	const [existingOp] = await tx
		.select()
		.from(cashOperations)
		.where(
			and(
				eq(cashOperations.organizationId, orgId),
				sql`${cashOperations.metadata}->>'idempotencyKey' = ${effectiveMutationId}`,
			),
		)
		.limit(1);

	const replayBoxId = existingOp?.cashBoxId || requestedCashBoxId;
	let currentBox: typeof cashBoxes.$inferSelect | undefined;
	if (replayBoxId && isValidUuid(replayBoxId)) {
		const [foundBox] = await tx
			.select()
			.from(cashBoxes)
			.where(and(eq(cashBoxes.organizationId, orgId), eq(cashBoxes.id, replayBoxId)))
			.limit(1);
		currentBox = foundBox;
	}

	const [queuedReceipt] = await tx
		.select({ id: fiscalReceiptQueue.id })
		.from(fiscalReceiptQueue)
		.where(
			and(
				eq(fiscalReceiptQueue.organizationId, orgId),
				or(
					eq(fiscalReceiptQueue.paymentId, existingRefund.id),
					eq(fiscalReceiptQueue.clientMutationId, effectiveMutationId),
				),
			),
		)
		.limit(1);

	return {
		kind: "replay",
		operation: existingOp,
		cashBox: currentBox,
		refundPaymentId: existingRefund.id,
		queuedReceiptId: queuedReceipt?.id,
		fiscalReceiptNumber: existingRefund.fiscalReceiptNumber,
	};
}

export interface RefundPaymentAllocation {
	readonly payment: typeof payments.$inferSelect;
	readonly amountKopecks: bigint;
	readonly priorRefundedKopecks: bigint;
	readonly originalKopecks: bigint;
}

export interface LockedRefundTargets {
	readonly linkedPayment: typeof payments.$inferSelect | undefined;
	readonly inferredPayment: typeof payments.$inferSelect | undefined;
	readonly inferredAllocations: readonly RefundPaymentAllocation[];
	readonly linkedInvoice: typeof patientInvoices.$inferSelect | undefined;
}

export type LockTargetsOutcome =
	| { ok: true; targets: LockedRefundTargets }
	| { ok: false; failure: CashRefundTxResult };

export async function lockAndValidateRefundTargets(
	tx: TenantDb,
	orgId: string,
	refundKop: number,
	paymentId?: string,
	invoiceId?: string,
): Promise<LockTargetsOutcome> {
	let linkedPayment: typeof payments.$inferSelect | undefined;
	let linkedInvoice: typeof patientInvoices.$inferSelect | undefined;

	// Canonical global lock order: advisory_lock -> cashBoxes -> cashBoxShifts -> patientInvoices -> payments -> installmentContracts.
	// Resolve targetInvoiceId without locking payments first so concurrent invoiceBalanceReconciler calls never ABBA deadlock (40P01).
	let targetInvoiceId = invoiceId;
	if (!targetInvoiceId && paymentId) {
		const [payHint] = await tx
			.select({ invoiceId: payments.invoiceId, documentId: payments.documentId })
			.from(payments)
			.where(and(eq(payments.id, paymentId), eq(payments.organizationId, orgId)))
			.limit(1);
		targetInvoiceId = payHint?.invoiceId ?? payHint?.documentId ?? undefined;
	}
	if (targetInvoiceId && isValidUuid(targetInvoiceId)) {
		const [inv] = await tx
			.select()
			.from(patientInvoices)
			.where(and(eq(patientInvoices.id, targetInvoiceId), eq(patientInvoices.organizationId, orgId)))
			.orderBy(asc(patientInvoices.id))
			.for("update")
			.limit(1);
		if (!inv) {
			if (invoiceId) {
				return {
					ok: false,
					failure: { kind: "invoice_not_found", invoiceId },
				};
			}
		} else {
			linkedInvoice = inv;
		}
	} else if (invoiceId) {
		return {
			ok: false,
			failure: { kind: "invoice_not_found", invoiceId },
		};
	}

	if (paymentId) {
		const [p] = await tx
			.select()
			.from(payments)
			.where(and(eq(payments.id, paymentId), eq(payments.organizationId, orgId)))
			.orderBy(asc(payments.id))
			.for("update")
			.limit(1);
		if (!p) {
			return {
				ok: false,
				failure: { kind: "payment_not_found", paymentId },
			};
		}
		if (p.status !== "paid" && p.status !== "refunded") {
			return {
				ok: false,
				failure: { kind: "invalid_payment_status", paymentId, status: p.status },
			};
		}
		linkedPayment = p;

		// Защита от Over-Refund по исходному платежу через реляционный parentPaymentId,
		// метаданные очереди и legacy-маркер [ref:<paymentId>]
		const paymentRefTag = `[ref:${linkedPayment.id}]`;
		const taggedRefunds = await tx
			.select({
				id: payments.id,
				amountKopecks: payments.amountKopecks,
			})
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, orgId),
					isNotSandboxPaymentSql(),
					isNotVoidedOrCancelledInvoicePaymentSql(orgId),
					sql`${payments.amountKopecks} < 0`,
					or(
						eq(payments.parentPaymentId, linkedPayment.id),
						sql`strpos(coalesce(${payments.note}, ''), ${paymentRefTag}) > 0`,
					),
				),
			)
			.orderBy(asc(payments.id))
			.limit(500);
		const fiscalLinkedRefunds = await tx
			.select({ paymentId: fiscalReceiptQueue.paymentId })
			.from(fiscalReceiptQueue)
			.where(
				and(
					eq(fiscalReceiptQueue.organizationId, orgId),
					sql`${fiscalReceiptQueue.payloadJson}->>'originalPaymentId' = ${linkedPayment.id}`,
				),
			);

		const countedIds = new Set(taggedRefunds.map((r) => r.id));
		let prevRefundKop = 0n;
		for (const row of taggedRefunds) {
			const signed = resolveSignedPaymentKopecks(row);
			prevRefundKop += signed < 0n ? -signed : signed;
		}

		const extraPaymentIds = fiscalLinkedRefunds
			.map((r) => r.paymentId)
			.filter((id): id is string => typeof id === "string" && id.length > 0)
			.filter((id) => !countedIds.has(id));
		if (extraPaymentIds.length > 0) {
			const extraRows = await tx
				.select({
					id: payments.id,
					amountKopecks: payments.amountKopecks,
				})
				.from(payments)
				.where(and(eq(payments.organizationId, orgId), inArray(payments.id, extraPaymentIds)));
			for (const row of extraRows) {
				const signed = resolveSignedPaymentKopecks(row);
				if (signed < 0n) prevRefundKop += -signed;
			}
		}

		const rawOrigPaidKop = resolveSignedPaymentKopecks(linkedPayment);
		const availableToRefundKop =
			rawOrigPaidKop <= 0n || linkedPayment.status === "refunded"
				? 0n
				: rawOrigPaidKop - prevRefundKop;

		if (BigInt(refundKop) > availableToRefundKop) {
			const safeAvailBig = availableToRefundKop > 0n ? availableToRefundKop : 0n;
			return {
				ok: false,
				failure: {
					kind: "over_refund_forbidden",
					availableRub: kopecksToNumericString(safeAvailBig),
					requestedRub: kopecksToNumericString(refundKop),
				},
			};
		}
	}

	let inferredPayment: typeof payments.$inferSelect | undefined;
	const inferredAllocations: RefundPaymentAllocation[] = [];
	const resolvedInvoiceIdForLookup =
		linkedInvoice?.id ?? linkedPayment?.invoiceId ?? linkedPayment?.documentId;
	if (!linkedInvoice && resolvedInvoiceIdForLookup && isValidUuid(resolvedInvoiceIdForLookup)) {
		const [lateInv] = await tx
			.select()
			.from(patientInvoices)
			.where(
				and(
					eq(patientInvoices.id, resolvedInvoiceIdForLookup),
					eq(patientInvoices.organizationId, orgId),
				),
			)
			.orderBy(asc(patientInvoices.id))
			.for("update")
			.limit(1);
		if (lateInv) {
			linkedInvoice = lateInv;
		}
	}
	if (linkedInvoice) {
		const invoiceLinkCond = sql`coalesce(${payments.invoiceId}, ${payments.documentId}) = ${linkedInvoice.id}`;
			const MAX_INVOICE_PAYMENT_ROWS = 500;
			const paidRows = await tx
				.select()
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, orgId),
						invoiceLinkCond,
						isNotSandboxPaymentSql(),
						isNotVoidedOrCancelledInvoicePaymentSql(orgId),
						or(
							eq(payments.status, "paid"),
							and(
								eq(payments.status, "refunded"),
								sql`coalesce((${payments.fiscalReceipt}->>'refundedInPlace')::boolean, false) = true`,
							),
						),
						sql`${payments.amountKopecks} > 0`,
					),
				)
				.orderBy(asc(payments.paidAt), asc(payments.createdAt), asc(payments.id))
				.limit(MAX_INVOICE_PAYMENT_ROWS);
			const refundRows = await tx
				.select({
					id: payments.id,
					parentPaymentId: payments.parentPaymentId,
					note: payments.note,
					amountKopecks: payments.amountKopecks,
				})
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, orgId),
						invoiceLinkCond,
						isNotSandboxPaymentSql(),
						isNotVoidedOrCancelledInvoicePaymentSql(orgId),
						or(
							sql`${payments.amountKopecks} < 0`,
							and(
								eq(payments.status, "refunded"),
								sql`coalesce((${payments.fiscalReceipt}->>'refundedInPlace')::boolean, false) = false`,
							),
						),
					),
				)
				.orderBy(asc(payments.createdAt), asc(payments.id))
				.limit(MAX_INVOICE_PAYMENT_ROWS);

			if (
				paidRows.length >= MAX_INVOICE_PAYMENT_ROWS ||
				refundRows.length >= MAX_INVOICE_PAYMENT_ROWS
			) {
				throw new RangeError(
					`INVOICE_PAYMENT_HISTORY_LIMIT_EXCEEDED: invoice ${linkedInvoice.id} exceeds ${MAX_INVOICE_PAYMENT_ROWS} payment/refund rows`,
				);
			}

			const invoiceTotalKop = resolveInvoiceTotalKopecks(linkedInvoice);
			let paidOnInvoiceKop = 0n;
			for (const row of paidRows) {
				const val = resolveSignedPaymentKopecks(row);
				if (val > 0n) paidOnInvoiceKop += val;
			}
			let prevRefundKop = 0n;
			for (const row of refundRows) {
				const val = resolveSignedPaymentKopecks(row);
				prevRefundKop += val < 0n ? -val : val;
			}

			const invoiceCapKop =
				paidOnInvoiceKop > 0n
					? paidOnInvoiceKop < invoiceTotalKop
						? paidOnInvoiceKop
						: invoiceTotalKop
					: linkedInvoice.status === "paid" || linkedInvoice.status === "partially_refunded"
						? invoiceTotalKop
						: 0n;
			const availableToRefundKop = invoiceCapKop - prevRefundKop;

			if (BigInt(refundKop) > availableToRefundKop) {
				const safeAvailBig = availableToRefundKop > 0n ? availableToRefundKop : 0n;
				return {
					ok: false,
					failure: {
						kind: "over_refund_forbidden",
						availableRub: kopecksToNumericString(safeAvailBig),
						requestedRub: kopecksToNumericString(refundKop),
					},
				};
			}

			// FIFO attribution across paid invoice rows considering prior refunds per payment
			if (!linkedPayment && paidRows.length > 0) {
				const paidIdList = paidRows.map((r) => r.id);
				const paidIdSet = new Set(paidIdList);
				const refundedByPaymentId = new Map<string, bigint>();
				const countedRefundIds = new Set<string>();
				let unattributedRefundKop = 0n;

				const addAttributedRefund = (targetPayId: string, absKop: bigint) => {
					refundedByPaymentId.set(
						targetPayId,
						(refundedByPaymentId.get(targetPayId) ?? 0n) + absKop,
					);
				};

				for (const refRow of refundRows) {
					const rawVal = resolveSignedPaymentKopecks(refRow);
					const absKop = rawVal < 0n ? -rawVal : rawVal;
					if (absKop <= 0n) continue;
					if (refRow.parentPaymentId && paidIdSet.has(refRow.parentPaymentId)) {
						countedRefundIds.add(refRow.id);
						addAttributedRefund(refRow.parentPaymentId, absKop);
						continue;
					}
					const noteStr = refRow.note ?? "";
					const matchedPaid = paidRows.find((p) => noteStr.includes(`[ref:${p.id}]`));
					if (matchedPaid) {
						countedRefundIds.add(refRow.id);
						addAttributedRefund(matchedPaid.id, absKop);
					}
				}

				// Match any refunds linked only via fiscal_receipt_queue.payload_json->>'originalPaymentId'
				const fiscalLinks = await tx
					.select({
						paymentId: fiscalReceiptQueue.paymentId,
						originalPaymentId: sql<string | null>`${fiscalReceiptQueue.payloadJson}->>'originalPaymentId'`,
					})
					.from(fiscalReceiptQueue)
					.where(
						and(
							eq(fiscalReceiptQueue.organizationId, orgId),
							inArray(
								sql`${fiscalReceiptQueue.payloadJson}->>'originalPaymentId'`,
								paidIdList,
							),
						),
					)
					.limit(MAX_INVOICE_PAYMENT_ROWS);
				const missingFiscalRefundIds = fiscalLinks
					.map((r) => r.paymentId)
					.filter((id): id is string => typeof id === "string" && id.length > 0 && !countedRefundIds.has(id));
				const refundAmountById = new Map<string, bigint>();
				for (const r of refundRows) {
					const rawVal = resolveSignedPaymentKopecks(r);
					refundAmountById.set(r.id, rawVal < 0n ? -rawVal : rawVal);
				}
				const extraFiscalIds = missingFiscalRefundIds.filter((id) => !refundAmountById.has(id));
				if (extraFiscalIds.length > 0) {
					const extraRows = await tx
						.select({ id: payments.id, amountKopecks: payments.amountKopecks })
						.from(payments)
						.where(
							and(
								eq(payments.organizationId, orgId),
								inArray(payments.id, extraFiscalIds),
								lt(payments.amountKopecks, 0n),
							),
						)
						.limit(extraFiscalIds.length);
					for (const er of extraRows) {
						const rawVal = resolveSignedPaymentKopecks(er);
						if (rawVal < 0n) refundAmountById.set(er.id, -rawVal);
					}
				}
				for (const link of fiscalLinks) {
					if (!link.paymentId || !link.originalPaymentId) continue;
					if (countedRefundIds.has(link.paymentId) || !paidIdSet.has(link.originalPaymentId)) continue;
					const absKop = refundAmountById.get(link.paymentId) ?? 0n;
					if (absKop > 0n) {
						countedRefundIds.add(link.paymentId);
						addAttributedRefund(link.originalPaymentId, absKop);
					}
				}

				for (const refRow of refundRows) {
					if (countedRefundIds.has(refRow.id)) continue;
					const rawVal = resolveSignedPaymentKopecks(refRow);
					const absKop = rawVal < 0n ? -rawVal : rawVal;
					if (absKop > 0n) unattributedRefundKop += absKop;
				}

				// Compute FIFO remaining balances per paid row, deducting any unattributed refunds FIFO first
				const fifoRemainders = paidRows.map((row) => {
					const origKop = resolveSignedPaymentKopecks(row);
					const priorAttrKop = refundedByPaymentId.get(row.id) ?? 0n;
					let remKop =
						row.status === "paid" && origKop > priorAttrKop
							? origKop - priorAttrKop
							: 0n;
					let priorTotalKop = priorAttrKop;
					if (unattributedRefundKop > 0n && remKop > 0n) {
						const consume = unattributedRefundKop < remKop ? unattributedRefundKop : remKop;
						remKop -= consume;
						priorTotalKop += consume;
						unattributedRefundKop -= consume;
					}
					return { row, origKop, priorTotalKop, remKop };
				});

				let toAllocateKop = BigInt(refundKop);
				for (const entry of fifoRemainders) {
					if (toAllocateKop <= 0n) break;
					if (entry.remKop <= 0n) continue;
					const takeKop = toAllocateKop < entry.remKop ? toAllocateKop : entry.remKop;
					inferredAllocations.push({
						payment: entry.row,
						amountKopecks: takeKop,
						priorRefundedKopecks: entry.priorTotalKop,
						originalKopecks: entry.origKop,
					});
					toAllocateKop -= takeKop;
				}
				inferredPayment = inferredAllocations[0]?.payment;
			}
	}

	return {
		ok: true,
		targets: { linkedPayment, inferredPayment, inferredAllocations, linkedInvoice },
	};
}
