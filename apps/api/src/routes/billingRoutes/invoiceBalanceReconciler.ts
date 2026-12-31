import { and, asc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { sumPaymentFlowBigInt } from "@dental/shared";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import { onTenantTxCommit, withSavepoint, type TenantDb } from "../../db/rls.js";
import {
	dmsGuaranteeLetters,
	installmentContracts,
	patientInvoices,
	payments,
	treatmentItems,
} from "../../db/schema.js";
import { createApiLogger } from "../../observability/logger.js";
import { isValidUuid } from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { TaskQueueService } from "../../services/tasks/TaskQueueService.js";
import { reconcileInstallmentContractFromPaymentsTx } from "../cashbox/installmentModules/installmentHelpers.js";
import { releaseDmsCoverageUsageTx } from "../cashbox/paymentStages/dmsStage.js";
import { reverseVisitConsumablesTx } from "../inventory/storno/stornoOperationHandlers.js";

const reconcilerLogger = createApiLogger("invoiceBalanceReconciler");

/** BigInt kopecks -> safe JS integer via SSOT `requireSafeKopecksNumber` (throws RangeError on overflow). */
export function bigintToSafeKopecks(value: bigint, field = "kopecks"): number {
	return requireSafeKopecksNumber(value, field);
}

/**
 * Atomically reverts completed treatment items back to "approved" inside `tx`
 * when an invoice or visit has reached a full refund (net paid <= 0 and refunded > 0).
 */
export async function revertTreatmentItemsOnFullRefundTx(
	tx: TenantDb,
	organizationId: string,
	params: { invoiceId?: string | null; visitId?: string | null },
): Promise<void> {
	const { invoiceId, visitId } = params;
	if (invoiceId && isValidUuid(invoiceId)) {
		await tx
			.update(treatmentItems)
			.set({
				status: "approved",
				version: sql`${treatmentItems.version} + 1`,
			})
			.where(
				and(
					eq(treatmentItems.organizationId, organizationId),
					eq(treatmentItems.invoiceId, invoiceId),
					eq(treatmentItems.status, "completed"),
				),
			);
	}

	if (visitId && isValidUuid(visitId)) {
		const visitInvoices = await tx
			.select({
				id: patientInvoices.id,
				status: patientInvoices.status,
			})
			.from(patientInvoices)
			.where(
				and(
					eq(patientInvoices.organizationId, organizationId),
					eq(patientInvoices.visitId, visitId),
					ne(patientInvoices.status, "voided"),
				),
			);
		const hasActivePaidInvoice = visitInvoices.some(
			(inv) => inv.status === "paid" || inv.status === "partially_paid",
		);
		if (hasActivePaidInvoice) {
			return;
		}

		const visitPayments = await tx
			.select({
				amountKopecks: payments.amountKopecks,
				status: payments.status,
				fiscalReceipt: payments.fiscalReceipt,
			})
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, organizationId),
					eq(payments.visitId, visitId),
					or(eq(payments.status, "paid"), eq(payments.status, "refunded")),
				),
			);
		const visitFlow = sumPaymentFlowBigInt(visitPayments, "ledger");
		const visitFullFlow = sumPaymentFlowBigInt(visitPayments, "flow");
		const hasInPlaceVisitRefund = visitPayments.some(
			(p) => (p.status ?? "").trim().toLowerCase() === "refunded",
		);
		const hasAnyVisitRefund =
			visitFlow.refundedKopecks > 0n ||
			visitFullFlow.refundedKopecks > 0n ||
			hasInPlaceVisitRefund;
		if (visitFlow.netKopecks <= 0n && hasAnyVisitRefund) {
			await tx
				.update(treatmentItems)
				.set({
					status: "approved",
					version: sql`${treatmentItems.version} + 1`,
				})
				.where(
					and(
						eq(treatmentItems.organizationId, organizationId),
						eq(treatmentItems.visitId, visitId),
						eq(treatmentItems.status, "completed"),
					),
				);

			try {
				await withSavepoint(tx, async (spTx) => {
					await reverseVisitConsumablesTx(spTx, {
						organizationId,
						visitId,
						userId: null,
						reason: "full_refund",
						notes: "Авто-сторно возвратных расходников при полном возврате оплаты визита",
						excludeNonReturnableOnRefund: true,
					});
				});
			} catch (stornoErr: unknown) {
				// Non-blocking savepoint: payment refund and treatment status rollback stay atomic;
				// emit warning and schedule manual warehouse reconciliation task post-commit.
				const errorMessage =
					stornoErr instanceof Error ? stornoErr.message : String(stornoErr);
				reconcilerLogger.warn(
					{
						err: stornoErr,
						organizationId,
						visitId,
						invoiceId: invoiceId ?? null,
					},
					"Auto-storno of visit consumables failed on full refund; scheduling manual warehouse reconciliation",
				);
				onTenantTxCommit(async () => {
					try {
						await TaskQueueService.enqueue({
							organizationId,
							queueName: "warehouse",
							taskName: "warehouse_manual_reconciliation",
							payload: {
								visitId,
								invoiceId: invoiceId ?? null,
								reason: "full_refund_storno_failed",
								errorMessage,
							},
							idempotencyKey: `warehouse_reconcile:${organizationId}:${visitId}:${invoiceId ?? "visit"}`,
						});
					} catch (enqueueErr: unknown) {
						reconcilerLogger.warn(
							{
								err: enqueueErr,
								organizationId,
								visitId,
								invoiceId: invoiceId ?? null,
							},
							"Failed to enqueue manual warehouse reconciliation job after full refund storno failure",
						);
					}
				});
			}
		}
	}
}

export interface InvoiceReconciliationResult {
	invoiceTotalKopecks: number;
	paidKopecks: number;
	remainingKopecks: number;
	isFullyPaid: boolean;
}

/**
 * Reconciles invoice balance and updates invoice status atomically within a tenant transaction.
 * Accounts for direct invoice payments, linked installment contract payments ([invoice:<uuid>]),
 * single-invoice visit legacy payments, and negative cashbox refund entries.
 */
export async function reconcileInvoiceBalanceInDb(
	tx: TenantDb,
	organizationId: string,
	invoiceId: string,
): Promise<InvoiceReconciliationResult> {
	if (!isValidUuid(invoiceId)) {
		return {
			invoiceTotalKopecks: 0,
			paidKopecks: 0,
			remainingKopecks: 0,
			isFullyPaid: false,
		};
	}

	const [invoice] = await tx
		.select()
		.from(patientInvoices)
		.where(
			and(
				eq(patientInvoices.organizationId, organizationId),
				eq(patientInvoices.id, invoiceId),
			),
		)
		.orderBy(asc(patientInvoices.id))
		.for("update")
		.limit(1);

	if (!invoice) {
		return {
			invoiceTotalKopecks: 0,
			paidKopecks: 0,
			remainingKopecks: 0,
			isFullyPaid: false,
		};
	}

	const invoiceTotalKop = BigInt(invoice.totalPriceKopecks ?? 0n);

	let useLegacyVisitFallback = false;
	if (invoice.visitId) {
		const [visitInvCount] = await tx
			.select({ cnt: sql<number>`count(*)::int` })
			.from(patientInvoices)
			.where(
				and(
					eq(patientInvoices.organizationId, organizationId),
					eq(patientInvoices.visitId, invoice.visitId),
				),
			);
		useLegacyVisitFallback = (visitInvCount?.cnt ?? 0) === 1;
	}

	const linkedContracts = await tx
		.select({ id: installmentContracts.id })
		.from(installmentContracts)
		.where(
			and(
				eq(installmentContracts.organizationId, organizationId),
				eq(installmentContracts.patientId, invoice.patientId),
				or(
					eq(installmentContracts.invoiceId, invoice.id),
					sql`${installmentContracts.notes} like ${`%[invoice:${invoice.id}]%`}`,
				),
			),
		);
	const linkedContractIds = linkedContracts.map((c) => c.id);

	const linkConditions = [
		sql`coalesce(${payments.invoiceId}, ${payments.documentId}) = ${invoice.id}`,
	];
	if (linkedContractIds.length > 0) {
		linkConditions.push(inArray(payments.installmentContractId, linkedContractIds));
		const contractDocCond = and(
			isNull(payments.invoiceId),
			inArray(payments.documentId, linkedContractIds),
		);
		if (contractDocCond) {
			linkConditions.push(contractDocCond);
		}
	}
	if (invoice.visitId && useLegacyVisitFallback) {
		const visitLegacyCond = and(
			eq(payments.visitId, invoice.visitId),
			isNull(payments.documentId),
			isNull(payments.invoiceId),
		);
		if (visitLegacyCond) {
			linkConditions.push(visitLegacyCond);
		}
	}
	const linkScope =
		linkConditions.length === 1 ? linkConditions[0] : or(...linkConditions);

	const INVOICE_PAYMENTS_HARD_LIMIT = 1000;
	const invoicePayments = await tx
		.select({
			id: payments.id,
			amountKopecks: payments.amountKopecks,
			status: payments.status,
			method: payments.method,
			documentId: payments.documentId,
			fiscalReceipt: payments.fiscalReceipt,
		})
		.from(payments)
		.where(
			and(
				eq(payments.organizationId, organizationId),
				eq(payments.patientId, invoice.patientId),
				or(eq(payments.status, "paid"), eq(payments.status, "refunded")),
				linkScope,
			),
		)
		.orderBy(asc(payments.id))
		.limit(INVOICE_PAYMENTS_HARD_LIMIT)
		.for("update");
	if (invoicePayments.length >= INVOICE_PAYMENTS_HARD_LIMIT) {
		throw new RangeError(
			`Invoice ${invoiceId} exceeds max reconcilable payment rows (${INVOICE_PAYMENTS_HARD_LIMIT})`,
		);
	}

	const flowSummary = sumPaymentFlowBigInt(invoicePayments, "ledger");
	const fullFlowSummary = sumPaymentFlowBigInt(invoicePayments, "flow");
	const hasInPlaceRefund = invoicePayments.some(
		(p) => (p.status ?? "").trim().toLowerCase() === "refunded",
	);
	const hasAnyRefund =
		flowSummary.refundedKopecks > 0n ||
		fullFlowSummary.refundedKopecks > 0n ||
		hasInPlaceRefund;
	const netPaidKop = flowSummary.netKopecks > 0n ? flowSummary.netKopecks : 0n;
	const remainingKop = netPaidKop >= invoiceTotalKop ? 0n : invoiceTotalKop - netPaidKop;
	const isFullyPaid = netPaidKop >= invoiceTotalKop;

	const nextStatus =
		invoice.status === "voided" || invoice.status === "cancelled"
			? invoice.status
			: isFullyPaid && (invoiceTotalKop > 0n || !hasAnyRefund)
				? invoice.status === "paid_warranty"
					? "paid_warranty"
					: "paid"
				: netPaidKop > 0n
					? hasAnyRefund
						? "partially_refunded"
						: "partially_paid"
					: hasAnyRefund
						? "refunded"
						: "draft";

	await tx
		.update(patientInvoices)
		.set({
			status: nextStatus,
			paidAt:
				nextStatus === "paid" || nextStatus === "paid_warranty"
					? (invoice.paidAt ?? new Date())
					: null,
		})
		.where(
			and(
				eq(patientInvoices.organizationId, organizationId),
				eq(patientInvoices.id, invoiceId),
			),
		);

	if (hasAnyRefund && linkedContractIds.length > 0) {
		for (const contractId of linkedContractIds) {
			await reconcileInstallmentContractFromPaymentsTx(tx, organizationId, contractId);
		}
	}

	// Release refunded DMS/insurance delta back to its guarantee letter idempotently
	// by comparing total refundable kopecks for each row against `fiscalReceipt.dmsCoverageReleasedKopecks`
	// (fallback to `abs(amountKopecks)` when legacy stamp has only `dmsCoverageReleasedAt`).
	// Also reads `fiscalReceipt.guaranteeLetterId` when `refundExecutionEngine` stored `invoice.id` in `documentId`.
	if (hasAnyRefund) {
		const resolveDmsLetterId = (row: {
			documentId: string | null;
			fiscalReceipt: unknown;
		}): string | null => {
			if (row.documentId && isValidUuid(row.documentId) && row.documentId !== invoice.id) {
				return row.documentId;
			}
			if (typeof row.fiscalReceipt === "object" && row.fiscalReceipt !== null) {
				const rawLetterId = Reflect.get(row.fiscalReceipt, "guaranteeLetterId");
				if (typeof rawLetterId === "string" && isValidUuid(rawLetterId) && rawLetterId !== invoice.id) {
					return rawLetterId;
				}
			}
			return null;
		};
		const dmsRefundByLetter = new Map<string, bigint>();
		const dmsRowsToStamp: Array<{ id: string; cumulativeReleasedKopecks: bigint }> = [];
		const letterByRowId = new Map<string, string>();
		for (const row of invoicePayments) {
			if (row.method !== "insurance") continue;
			const resolvedLetterId = resolveDmsLetterId(row);
			if (!resolvedLetterId) {
				continue;
			}
			letterByRowId.set(row.id, resolvedLetterId);
			const amt = BigInt(row.amountKopecks ?? 0n);
			const statusLower = (row.status ?? "").trim().toLowerCase();
			let refundableDmsKop = 0n;
			if (amt < 0n) {
				refundableDmsKop = -amt;
			} else if (statusLower === "refunded" && amt > 0n) {
				const isInPlace =
					typeof row.fiscalReceipt === "object" &&
					row.fiscalReceipt !== null &&
					Reflect.get(row.fiscalReceipt, "refundedInPlace") === true;
				if (!isInPlace) {
					refundableDmsKop = amt;
				}
			}
			if (refundableDmsKop <= 0n) {
				continue;
			}

			let prevReleasedKop = 0n;
			if (typeof row.fiscalReceipt === "object" && row.fiscalReceipt !== null) {
				const rawPrev = Reflect.get(row.fiscalReceipt, "dmsCoverageReleasedKopecks");
				if (typeof rawPrev === "string" && /^\d+$/.test(rawPrev.trim())) {
					prevReleasedKop = BigInt(rawPrev.trim());
				} else if (typeof rawPrev === "number" && Number.isSafeInteger(rawPrev) && rawPrev >= 0) {
					prevReleasedKop = BigInt(rawPrev);
				} else if (Reflect.get(row.fiscalReceipt, "dmsCoverageReleasedAt")) {
					prevReleasedKop = refundableDmsKop;
				}
			}
			const deltaToReleaseKop =
				refundableDmsKop > prevReleasedKop ? refundableDmsKop - prevReleasedKop : 0n;
			if (deltaToReleaseKop > 0n) {
				dmsRefundByLetter.set(
					resolvedLetterId,
					(dmsRefundByLetter.get(resolvedLetterId) ?? 0n) + deltaToReleaseKop,
				);
				dmsRowsToStamp.push({ id: row.id, cumulativeReleasedKopecks: refundableDmsKop });
			}
		}
		const releasedLetterIds = new Set<string>();
		for (const [letterId, refundDmsKop] of dmsRefundByLetter.entries()) {
			const [letterExists] = await tx
				.select({ id: dmsGuaranteeLetters.id })
				.from(dmsGuaranteeLetters)
				.where(
					and(
						eq(dmsGuaranteeLetters.id, letterId),
						eq(dmsGuaranteeLetters.organizationId, organizationId),
					),
				)
				.limit(1);
			if (letterExists) {
				await releaseDmsCoverageUsageTx(tx, {
					orgId: organizationId,
					letterId,
					releaseKopecks: refundDmsKop,
				});
				releasedLetterIds.add(letterId);
			}
		}
		const stampedAtIso = new Date().toISOString();
		for (const entry of dmsRowsToStamp) {
			const letterId = letterByRowId.get(entry.id);
			if (!letterId || !releasedLetterIds.has(letterId)) continue;
			await tx
				.update(payments)
				.set({
					fiscalReceipt: sql`jsonb_set(jsonb_set(coalesce(${payments.fiscalReceipt}, '{}'::jsonb), '{dmsCoverageReleasedAt}', to_jsonb(${stampedAtIso}::text)), '{dmsCoverageReleasedKopecks}', to_jsonb(${entry.cumulativeReleasedKopecks.toString()}::text))`,
					updatedAt: new Date(),
				})
				.where(and(eq(payments.organizationId, organizationId), eq(payments.id, entry.id)));
		}
	}

	if (flowSummary.netKopecks <= 0n && hasAnyRefund) {
		await revertTreatmentItemsOnFullRefundTx(tx, organizationId, {
			invoiceId,
			visitId: invoice.visitId,
		});
	}

	return {
		invoiceTotalKopecks: bigintToSafeKopecks(invoiceTotalKop, "invoiceTotalKopecks"),
		paidKopecks: bigintToSafeKopecks(netPaidKop, "paidKopecks"),
		remainingKopecks: bigintToSafeKopecks(remainingKop, "remainingKopecks"),
		isFullyPaid,
	};
}
