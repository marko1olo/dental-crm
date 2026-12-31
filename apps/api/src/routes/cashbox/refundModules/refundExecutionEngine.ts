/**
 * apps/api/src/routes/cashbox/refundModules/refundExecutionEngine.ts
 * Stage 2: Atomic ACID cashbox refund, deposit restoration, 54-FZ queue & invoice recalculation.
 */

import { and, asc, eq, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import { toSafeKopecksNumber } from "../../../core/safeJson.js";
import {
	buildCanonicalRefundPaymentAmounts,
	classifyPaymentFlowRecord,
	isValidUuid,
	kopecksToNumericString,
	normalizePaymentMethod,
	parseStrictFiniteNumber,
} from "@dental/shared";
import {
	advanceDepositTaggings,
	appointments,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	familyGroups,
	fiscalReceiptQueue,
	patientInvoices,
	patientRelationships,
	patients,
	paymentExecutionSagas,
	payments,
	treatmentItems,
	users,
	visits,
} from "../../../db/schema.js";
import { onTenantTxCommit, type TenantDb, withTenantWriteCtx } from "../../../db/rls.js";
import {
	recordAuditWithMetaInTx,
	serializeAuditMetaKopecks,
} from "../../../db/auditQuery.js";
import { ensureOrganizationCashBoxes } from "../../../db/seeds/seed_cash_and_reasons.js";
import {
	isNotVoidedOrCancelledInvoicePaymentSql,
	paymentAbsKopecksSql,
	paymentFlowSignSql,
} from "../../../db/paymentRefundSql.js";
import { isNotSandboxPaymentSql } from "../../../services/finance/trainingSandboxIsolation.js";
import { createApiLogger } from "../../../observability/logger.js";
import { buildAndPersistMixedRefundFiscalPayloadInTx } from "../../../services/fiscal/invoiceMixedFiscalBuilder.js";
import { enqueueVisitUnitMarginRecompute } from "../../../services/supplyEdo/unitEconomicsMaterializer.js";
import { onPaymentRefundedForTaxInTx } from "../../../services/medlegal/taxDeductionBatchService.js";
import { syncRefundToAttributionInTx } from "../../../services/revenue/attribution/revenueAttributionEngine.js";
import { resolveEffectiveCashierFullName } from "../../../services/kkt/resolveCashierFullName.js";
import {
	assertAccountingPeriodOpen,
	createPayrollClawbackAdjustmentForClosedPeriodRefund,
} from "../../../services/finance/accountingPeriodsService.js";
import {
	checkCashRefundReplay,
	lockAndValidateRefundTargets,
	resolveInvoiceTotalKopecks,
} from "./refundLookupAndValidation.js";
import { resolveFamilyBalanceKopecks } from "../../../services/familyWallet/familyWalletTypes.js";
import {
	reconcileInvoiceBalanceInDb,
	revertTreatmentItemsOnFullRefundTx,
} from "../../billingRoutes/invoiceBalanceReconciler.js";
import type { CashRefundTxResult, ExecuteCashRefundParams } from "./types.js";

const refundLogger = createApiLogger("refundExecutionEngine");

function resolveTreatmentItemNetKopecks(row: {
	priceKopecks: bigint | null;
	unitPriceKopecks: bigint | null;
	discountKopecks: bigint | null;
	quantity: string | number | null;
}): bigint {
	if (row.priceKopecks !== null && row.priceKopecks > 0n) {
		return row.priceKopecks;
	}
	if (row.unitPriceKopecks !== null && row.unitPriceKopecks > 0n) {
		const parsedQty = parseStrictFiniteNumber(row.quantity);
		if (parsedQty === null) {
			throw new RangeError(
				`Invalid treatment_item quantity during refund reconciliation: ${String(row.quantity)}`,
			);
		}
		if (parsedQty <= 0) {
			return 0n;
		}
		const qtyMilli = BigInt(Math.round(parsedQty * 1000));
		const gross = (row.unitPriceKopecks * qtyMilli + 500n) / 1000n;
		const disc =
			row.discountKopecks !== null && row.discountKopecks > 0n
				? row.discountKopecks
				: 0n;
		return gross > disc ? gross - disc : 0n;
	}
	return 0n;
}

export async function executeCashRefundTransaction(
	orgId: string,
	params: ExecuteCashRefundParams,
	externalTx?: TenantDb,
): Promise<CashRefundTxResult> {
	const {
		cashBoxId,
		refundKop,
		amountRub,
		method,
		reasonText,
		operatorId,
		invoiceId,
		paymentId,
		patientId,
		refundedItemIds,
		cashierFullName,
		refundDate,
		effectiveMutationId,
	} = params;

	const runRefund = async (tx: TenantDb): Promise<CashRefundTxResult> => {
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtext(${orgId} || ':cashbox_refund:' || ${effectiveMutationId}))`,
		);

		const replayResult = await checkCashRefundReplay(
			tx,
			orgId,
			effectiveMutationId,
			cashBoxId,
		);
		if (replayResult) {
			return replayResult;
		}

		const parsedRefundDate = refundDate ? new Date(refundDate) : null;
		const effectiveRefundDate =
			parsedRefundDate && !Number.isNaN(parsedRefundDate.getTime())
				? parsedRefundDate
				: new Date();
		await assertAccountingPeriodOpen(tx, orgId, refundDate ?? effectiveRefundDate);

		const validation = await lockAndValidateRefundTargets(
			tx,
			orgId,
			refundKop,
			paymentId,
			invoiceId,
		);
		if (!validation.ok) {
			return validation.failure;
		}
		const { linkedPayment, inferredPayment, inferredAllocations, linkedInvoice } = validation.targets;
		const effectivePayment = linkedPayment ?? inferredPayment;
		const attributedPayment = linkedPayment ?? inferredPayment;
		const refundKopBig = BigInt(refundKop);
		const refundAllocations: Array<{
			readonly payment: typeof payments.$inferSelect | undefined;
			readonly amountKopecks: bigint;
		}> = linkedPayment
			? [{ payment: linkedPayment, amountKopecks: refundKopBig }]
			: inferredAllocations.length > 0
				? inferredAllocations.map((a) => ({ payment: a.payment, amountKopecks: a.amountKopecks }))
				: [{ payment: undefined, amountKopecks: refundKopBig }];
		const attributedPaymentIds = refundAllocations
			.map((a) => a.payment?.id)
			.filter((id): id is string => typeof id === "string" && id.length > 0);

		await ensureOrganizationCashBoxes(tx, orgId);

		const isDepositRefund =
			method === "advance_deposit" ||
			(!method &&
				(effectivePayment?.method === "family_wallet" ||
					String(effectivePayment?.method ?? "") === "deposit"));

		const methodHint =
			method ?? (typeof effectivePayment?.method === "string" ? effectivePayment.method : undefined);
		const isNonCashRefundMethod =
			!isDepositRefund &&
			(methodHint === "card" ||
				methodHint === "sbp" ||
				methodHint === "online" ||
				methodHint === "bank_transfer");

		let targetBox: typeof cashBoxes.$inferSelect | undefined;
		if (cashBoxId) {
			const [box] = await tx
				.select()
				.from(cashBoxes)
				.where(and(eq(cashBoxes.id, cashBoxId), eq(cashBoxes.organizationId, orgId)))
				.orderBy(asc(cashBoxes.id))
				.for("update")
				.limit(1);
			if (
				box &&
				isNonCashRefundMethod &&
				(box.type === "main" || (!box.isCashless && box.type !== "cashless" && box.type !== "sbp" && box.type !== "account"))
			) {
				return {
					kind: "invalid_cashbox_for_method",
					method: methodHint || "card",
				};
			}
			// Зеркальная проверка к ветке выше: наличный возврат обязан списываться
			// только с наличного ящика. Без неё cash-возврат с явным cashBoxId
			// проходил по cashless-ящику и уводил его баланс в минус (R10 R-1).
			if (
				box &&
				!isDepositRefund &&
				methodHint === "cash" &&
				(box.isCashless || box.type === "cashless" || box.type === "sbp" || box.type === "account")
			) {
				return {
					kind: "invalid_cashbox_for_method",
					method: methodHint,
				};
			}
			targetBox = box;
		} else {
			const preferredBoxTypes: string[] = isDepositRefund
				? ["main", "cashless", "account"]
				: methodHint === "bank_transfer"
					? ["account", "cashless"]
					: methodHint === "sbp" || methodHint === "online"
						? ["sbp", "cashless", "account"]
						: methodHint === "card"
							? ["cashless", "account"]
							: ["main"];

			for (const boxType of preferredBoxTypes) {
				const [box] = await tx
					.select()
					.from(cashBoxes)
					.where(and(eq(cashBoxes.organizationId, orgId), eq(cashBoxes.type, boxType)))
					.orderBy(asc(cashBoxes.id))
					.for("update")
					.limit(1);
				if (box) {
					targetBox = box;
					break;
				}
			}

			if (!targetBox && !isDepositRefund && (methodHint === "card" || methodHint === "sbp" || methodHint === "online" || methodHint === "bank_transfer")) {
				const [cashlessFallback] = await tx
					.select()
					.from(cashBoxes)
					.where(and(eq(cashBoxes.organizationId, orgId), eq(cashBoxes.isCashless, true)))
					.orderBy(asc(cashBoxes.id))
					.for("update")
					.limit(1);
				targetBox = cashlessFallback;
			}
		}

		if (!targetBox) {
			return { kind: "box_not_found" };
		}

		const rawBalanceBeforeKop = BigInt(targetBox.balanceKopecks ?? 0n);
		const balanceBeforeKop = rawBalanceBeforeKop < 0n ? 0n : rawBalanceBeforeKop;
		const isOffRegisterCashless =
			!isDepositRefund && isNonCashRefundMethod && balanceBeforeKop < refundKopBig;

		if (!isDepositRefund && !isNonCashRefundMethod && balanceBeforeKop < refundKopBig) {
			return {
				kind: "insufficient_funds",
				balanceBeforeKop: Number(balanceBeforeKop),
				requestedKop: refundKop,
			};
		}

		// Предварительно проверяем пациента и семейный кошелёк ДО любых изменений кассы/смен/проводок,
		// чтобы при отсутствующей семейной группе вернуть 409 без записи в личный аванс пациента.
		const isFamilyWalletRefund =
			isDepositRefund && effectivePayment?.method === "family_wallet";
		let effectivePatientId = patientId || effectivePayment?.patientId || linkedInvoice?.patientId || null;
		let patientName = "Розничный покупатель";
		let lockedFamilyGroup: { id: string; balanceKopecks: bigint; balance: string } | null = null;

		if (effectivePatientId) {
			const [pat] = await tx
				.select({ id: patients.id, fullName: patients.fullName, familyGroupId: patients.familyGroupId })
				.from(patients)
				.where(and(eq(patients.id, effectivePatientId), eq(patients.organizationId, orgId)))
				.limit(1);
			if (pat?.fullName) {
				patientName = pat.fullName;
			}

			if (isFamilyWalletRefund) {
				let targetFamilyGroupId = pat?.familyGroupId || null;
				if (!targetFamilyGroupId && effectivePayment?.documentId && isValidUuid(effectivePayment.documentId)) {
					const [docFg] = await tx
						.select({ id: familyGroups.id })
						.from(familyGroups)
						.where(
							and(
								eq(familyGroups.id, effectivePayment.documentId),
								eq(familyGroups.organizationId, orgId),
							),
						)
						.orderBy(asc(familyGroups.id))
						.for("update")
						.limit(1);
					if (docFg) targetFamilyGroupId = docFg.id;
				}
				if (!targetFamilyGroupId) {
					const [headFg] = await tx
						.select({ id: familyGroups.id })
						.from(familyGroups)
						.where(
							and(
								or(
									eq(familyGroups.headPatientId, effectivePatientId),
									eq(familyGroups.primaryPatientId, effectivePatientId),
								),
								eq(familyGroups.organizationId, orgId),
							),
						)
						.orderBy(asc(familyGroups.id))
						.for("update")
						.limit(1);
					if (headFg) targetFamilyGroupId = headFg.id;
				}
				if (!targetFamilyGroupId) {
					const relRows = await tx
						.select({
							patientId: patientRelationships.patientId,
							relatedPatientId: patientRelationships.relatedPatientId,
						})
						.from(patientRelationships)
						.where(
							and(
								eq(patientRelationships.organizationId, orgId),
								eq(patientRelationships.canSpendFamilyWallet, true),
								or(
									eq(patientRelationships.patientId, effectivePatientId),
									eq(patientRelationships.relatedPatientId, effectivePatientId),
								),
							),
						);
					const otherIds = Array.from(
						new Set(
							relRows
								.map((r) =>
									r.patientId === effectivePatientId ? r.relatedPatientId : r.patientId,
								)
								.filter((id): id is string => Boolean(id)),
						),
					);
					if (otherIds.length > 0) {
						const [relFg] = await tx
							.select({ id: familyGroups.id })
							.from(familyGroups)
							.where(
								and(
									eq(familyGroups.organizationId, orgId),
									or(
										inArray(familyGroups.headPatientId, otherIds),
										inArray(familyGroups.primaryPatientId, otherIds),
									),
								),
							)
							.orderBy(asc(familyGroups.id))
							.for("update")
							.limit(1);
						if (relFg) {
							targetFamilyGroupId = relFg.id;
						} else {
							const [relPat] = await tx
								.select({ familyGroupId: patients.familyGroupId })
								.from(patients)
								.where(
									and(
										eq(patients.organizationId, orgId),
										inArray(patients.id, otherIds),
										isNotNull(patients.familyGroupId),
									),
								)
								.orderBy(asc(patients.id))
								.limit(1);
							targetFamilyGroupId = relPat?.familyGroupId ?? null;
						}
					}
				}

				if (targetFamilyGroupId) {
					const [fgRow] = await tx
						.select({
							id: familyGroups.id,
							balanceKopecks: familyGroups.balanceKopecks,
							balance: familyGroups.balance,
						})
						.from(familyGroups)
						.where(
							and(
								eq(familyGroups.id, targetFamilyGroupId),
								eq(familyGroups.organizationId, orgId),
							),
						)
						.orderBy(asc(familyGroups.id))
						.for("update")
						.limit(1);
					lockedFamilyGroup = fgRow ?? null;
				}
			}
		}

		if (isFamilyWalletRefund && !lockedFamilyGroup) {
			return {
				kind: "family_group_not_found",
				patientId: effectivePatientId ?? undefined,
			};
		}

		const [activeShift] = await tx
			.select()
			.from(cashBoxShifts)
			.where(
				and(
					eq(cashBoxShifts.organizationId, orgId),
					eq(cashBoxShifts.cashBoxId, targetBox.id),
					eq(cashBoxShifts.status, "open"),
				),
			)
			.orderBy(asc(cashBoxShifts.id))
			.for("update")
			.limit(1);

		const isBackdatedBeforeActiveShift = Boolean(
			refundDate &&
				activeShift?.openedAt &&
				effectiveRefundDate.getTime() < new Date(activeShift.openedAt).getTime(),
		);
		const shiftForOperation = isBackdatedBeforeActiveShift ? null : activeShift ?? null;

		let updatedBox = targetBox;
		let balanceAfterKop = balanceBeforeKop;

		if (isOffRegisterCashless) {
			refundLogger.warn(
				{
					organizationId: orgId,
					cashBoxId: targetBox.id,
					cashBoxType: targetBox.type,
					balanceBeforeKopecks: balanceBeforeKop.toString(),
					refundKopecks: refundKopBig.toString(),
					effectiveMutationId,
				},
				"Non-cash refund exceeds local cashless register balance; recording as off-register cashless operation without violating non-negative constraint",
			);
		} else if (!isDepositRefund) {
			balanceAfterKop = balanceBeforeKop - refundKopBig;

			const [savedBox] = await tx
				.update(cashBoxes)
				.set({
					balanceKopecks: balanceAfterKop,
					updatedAt: new Date(),
				})
				.where(and(eq(cashBoxes.id, targetBox.id), eq(cashBoxes.organizationId, orgId)))
				.returning();
			if (savedBox) updatedBox = savedBox;

			if (shiftForOperation) {
				const prevExpenseKop = BigInt(shiftForOperation.expenseTotalKopecks ?? 0n);
				const nextExpenseKop = prevExpenseKop + refundKopBig;
				await tx
					.update(cashBoxShifts)
					.set({
						expenseTotalKopecks: nextExpenseKop,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(cashBoxShifts.id, shiftForOperation.id),
							eq(cashBoxShifts.organizationId, orgId),
						),
					);
			}
		}

		// 54-ФЗ тег 1021: реальный сотрудник-кассир (никогда не ФИО пациента/плательщика и не фантом)
		let resolvedCashierName = cashierFullName?.trim() || "";
		if (!resolvedCashierName && operatorId) {
			const [opUser] = await tx
				.select({ fullName: users.fullName })
				.from(users)
				.where(and(eq(users.id, operatorId), eq(users.organizationId, orgId)))
				.limit(1);
			if (opUser?.fullName?.trim()) {
				resolvedCashierName = opUser.fullName.trim();
			}
		}
		if (!resolvedCashierName) {
			resolvedCashierName = await resolveEffectiveCashierFullName(tx, orgId, "");
		}

		// Все возвраты пациентам отражаются типом "expense" с флагом isDepositRefund в metadata
		// ("withdrawal" зарезервирован исключительно под инкассацию).
		const [operation] = await tx
			.insert(cashOperations)
			.values({
				organizationId: orgId,
				cashBoxId: targetBox.id,
				shiftId: shiftForOperation?.id ?? null,
				operationType: "expense",
				amountKopecks: refundKopBig,
				balanceBeforeKopecks: balanceBeforeKop,
				balanceAfterKopecks: balanceAfterKop,
				reasonText:
					reasonText ||
					(isDepositRefund
						? "Возврат средств на депозит пациента (без выдачи наличных)"
						: "Возврат денежных средств покупателю"),
				operatorId: operatorId ?? null,
				operatorName: resolvedCashierName || null,
				createdAt: effectiveRefundDate,
				metadata: {
					idempotencyKey: effectiveMutationId,
					isRefund: true,
					isDepositRefund,
					...(isOffRegisterCashless
						? {
								isOffRegisterCashless: true,
								pendingBankDebitKopecks: refundKopBig.toString(),
							}
						: {}),
					...(method ? { refundMethod: method } : {}),
					...(attributedPayment ? { originalPaymentId: attributedPayment.id } : {}),
					...(attributedPaymentIds.length > 1
						? { originalPaymentIds: attributedPaymentIds }
						: {}),
				},
			})
			.returning();

		if (effectivePatientId) {
			if (isDepositRefund) {
				if (isFamilyWalletRefund && lockedFamilyGroup) {
					const currentKopBig = resolveFamilyBalanceKopecks(lockedFamilyGroup);
					const newBalanceKopBig = currentKopBig + refundKopBig;
					const newBalanceRubStr = kopecksToNumericString(
						toSafeKopecksNumber(newBalanceKopBig),
					);

					await tx
						.update(familyGroups)
						.set({
							balanceKopecks: newBalanceKopBig,
							balance: newBalanceRubStr,
							updatedAt: new Date(),
						})
						.where(and(eq(familyGroups.id, lockedFamilyGroup.id), eq(familyGroups.organizationId, orgId)));
				} else {
					await tx.insert(advanceDepositTaggings).values({
						organizationId: orgId,
						patientId: effectivePatientId,
						patientName,
						depositAmountKopecks: refundKopBig,
						taggedTargetType: "deposit_refund",
						taggedTargetName: `Возврат средств на авансовый депозит (${linkedInvoice?.id || effectivePayment?.id || "б/н"})`,
						allocationStatus: "unallocated",
					});
				}
			}
		} else {
			const [existingRetail] = await tx
				.select({ id: patients.id, fullName: patients.fullName })
				.from(patients)
				.where(and(eq(patients.organizationId, orgId), eq(patients.fullName, "Розничный покупатель")))
				.limit(1);
			if (existingRetail) {
				effectivePatientId = existingRetail.id;
			} else {
				const [createdRetail] = await tx
					.insert(patients)
					.values({
						organizationId: orgId,
						fullName: "Розничный покупатель",
						notes: "Системная запись для возвратов и розничных продаж (54-ФЗ)",
					})
					.returning({ id: patients.id });
				effectivePatientId = createdRetail?.id ?? null;
			}
		}

		// До подтверждения от ККТ номер ФД строго null
		const refundReceiptNumber = null;
		const refundMethod = isFamilyWalletRefund
			? "family_wallet"
			: isDepositRefund
				? "other"
				: method === "sbp" || (!method && (effectivePayment?.method === "online" || targetBox.type === "sbp"))
					? "online"
					: method === "bank_transfer"
						? "bank_transfer"
						: method === "card"
							? "card"
							: method === "cash"
								? "cash"
								: targetBox.isCashless
									? "card"
									: effectivePayment?.method || "cash";
		const isCashlessOfd =
			targetBox.isCashless ||
			method === "card" ||
			method === "sbp" ||
			method === "bank_transfer";

		let refundPaymentId: string | undefined;
		let queuedReceiptId: string | undefined;
		let isFullPaymentRefund = false;
		const createdRefundAllocations: Array<{
			readonly originalPayment: typeof payments.$inferSelect | undefined;
			readonly refundPaymentId: string;
			readonly amountKopecks: number;
			readonly isFullPaymentRefund: boolean;
		}> = [];
		const aggregatedFfdItems: Array<Record<string, unknown>> = [];
		let primaryFfdPayload: Awaited<
			ReturnType<typeof buildAndPersistMixedRefundFiscalPayloadInTx>
		>["ffdPayload"] | undefined;
		let totalFiscalizedRefundKop = 0;
		let combinedCashKop = 0;
		let combinedCardKop = 0;
		let combinedSbpKop = 0;
		let combinedPrepaidKop = 0;
		let combinedCreditKop = 0;

		if (effectivePatientId) {
			for (let allocIdx = 0; allocIdx < refundAllocations.length; allocIdx += 1) {
				const alloc = refundAllocations[allocIdx];
				if (!alloc || alloc.amountKopecks <= 0n) continue;
				const allocKopNum = toSafeKopecksNumber(alloc.amountKopecks);
				const allocAmountRubStr = kopecksToNumericString(alloc.amountKopecks);
				const allocMutationId =
					allocIdx === 0 ? effectiveMutationId : `${effectiveMutationId}:fifo:${allocIdx}`;
				const allocTargetPayment = alloc.payment;
				const canonicalRefundAmounts = buildCanonicalRefundPaymentAmounts(alloc.amountKopecks);

				const [insertedPayment] = await tx
					.insert(payments)
					.values({
						organizationId: orgId,
						patientId: effectivePatientId,
						visitId: allocTargetPayment?.visitId || effectivePayment?.visitId || linkedInvoice?.visitId || null,
						documentId: linkedInvoice?.id || (allocTargetPayment?.documentId ?? effectivePayment?.documentId ?? null),
						parentPaymentId: allocTargetPayment?.id ?? null,
						invoiceId: linkedInvoice?.id ?? allocTargetPayment?.invoiceId ?? effectivePayment?.invoiceId ?? null,
						installmentContractId: allocTargetPayment?.installmentContractId ?? effectivePayment?.installmentContractId ?? null,
						clientMutationId: allocMutationId,
						amountKopecks: canonicalRefundAmounts.amountKopecks,
						method: normalizePaymentMethod(refundMethod),
						status: canonicalRefundAmounts.status,
						paidAt: effectiveRefundDate,
						fiscalReceiptNumber: refundReceiptNumber,
						fiscalReceiptIssuedAt: null,
						fiscalReceipt: {
							operationType: "income_return",
							...(isFamilyWalletRefund ? { isFamilyWallet: true } : {}),
							...(isDepositRefund && !isFamilyWalletRefund ? { isPersonalAdvanceRefund: true } : {}),
							...(refundedItemIds && refundedItemIds.length > 0 ? { refundedItemIds: [...refundedItemIds] } : {}),
						},
						payerFullName: allocTargetPayment?.payerFullName ?? effectivePayment?.payerFullName ?? null,
						note: (() => {
							const baseNote =
								reasonText ||
								(isDepositRefund
									? `Возврат на депозит на сумму -${allocAmountRubStr} ₽`
									: `Возврат денежных средств на сумму -${allocAmountRubStr} ₽`);
							return allocTargetPayment ? `${baseNote} [ref:${allocTargetPayment.id}]` : baseNote;
						})(),
					})
					.returning({ id: payments.id });

				if (!insertedPayment) continue;
				if (!refundPaymentId) {
					refundPaymentId = insertedPayment.id;
				}

				// Internal deposit / family_wallet refunds restore patient credit without paying cash/card out of KKT drawer.
				// Online acquiring payments owned by acquirer_cloud_kkt MUST NOT enqueue a duplicate local KKT return receipt.
				let isAcquirerFiscalizedOriginal = false;
				if (!isDepositRefund && allocTargetPayment?.id) {
					const [sagaRow] = await tx
						.select({ lastError: paymentExecutionSagas.lastError })
						.from(paymentExecutionSagas)
						.where(
							and(
								eq(paymentExecutionSagas.organizationId, orgId),
								eq(paymentExecutionSagas.paymentId, allocTargetPayment.id),
							),
						)
						.limit(1);
					if (sagaRow?.lastError?.includes("fiscalizationOwner:acquirer_cloud_kkt")) {
						isAcquirerFiscalizedOriginal = true;
					}
				}
				if (!isDepositRefund && !isAcquirerFiscalizedOriginal) {
					const mixedRefund = await buildAndPersistMixedRefundFiscalPayloadInTx(tx, {
						organizationId: orgId,
						clinicId: allocTargetPayment?.clinicId ?? effectivePayment?.clinicId ?? linkedInvoice?.clinicId ?? null,
						refundPaymentId: insertedPayment.id,
						originalPaymentId: allocTargetPayment?.id ?? null,
						refundedItemIds: refundedItemIds ?? undefined,
						patientId: effectivePatientId,
						patientName,
						cashierFullName: resolvedCashierName,
						totalRefundKopecks: allocKopNum,
						cashKopecks: !isCashlessOfd ? allocKopNum : 0,
						cardKopecks:
							isCashlessOfd && refundMethod !== "online" ? allocKopNum : 0,
						sbpKopecks: isCashlessOfd && refundMethod === "online" ? allocKopNum : 0,
						reasonText: reasonText || "Возврат денежных средств покупателю",
					});
					if (!primaryFfdPayload) {
						primaryFfdPayload = mixedRefund.ffdPayload;
					}
					totalFiscalizedRefundKop += allocKopNum;
					combinedCashKop += mixedRefund.ffdPayload.payments.cashKopecks;
					combinedCardKop += mixedRefund.ffdPayload.payments.electronicCardKopecks;
					combinedSbpKop += mixedRefund.ffdPayload.payments.sbpKopecks;
					combinedPrepaidKop += mixedRefund.ffdPayload.payments.prepaidKopecks;
					combinedCreditKop += mixedRefund.ffdPayload.payments.creditKopecks ?? 0;
					for (const item of mixedRefund.ffdPayload.items) {
						aggregatedFfdItems.push({ ...item });
					}
				}

				// При полном возврате по исходному платежу переводим его в status = "refunded" с пометкой refundedInPlace,
				// чтобы леджер/отчёты по потоку учитывали ровно отрицательную контр-строку без двойного списания.
				let allocFullRefund = false;
				if (allocTargetPayment && allocTargetPayment.status !== "refunded") {
					const origFlow = classifyPaymentFlowRecord(allocTargetPayment, "ledger");
					const origKop = origFlow.absKopecks;
					if (origKop > 0n) {
						const refTag = `[ref:${allocTargetPayment.id}]`;
						const [linkedRefundAgg] = await tx
							.select({
								totalRefundKop: sql<string>`coalesce(sum(abs(coalesce(${payments.amountKopecks}, 0))::bigint), 0)::text`,
							})
							.from(payments)
							.where(
								and(
									eq(payments.organizationId, orgId),
									or(
										eq(payments.parentPaymentId, allocTargetPayment.id),
										sql`${payments.note} like ${`%${refTag}%`}`,
									),
									or(
										lt(payments.amountKopecks, 0n),
										eq(payments.status, "refunded"),
									),
								),
							);
						let cumulativeRefundKop = BigInt(linkedRefundAgg?.totalRefundKop ?? "0");
						if (cumulativeRefundKop === 0n) {
							cumulativeRefundKop = alloc.amountKopecks;
						}
						if (cumulativeRefundKop >= origKop) {
							allocFullRefund = true;
							isFullPaymentRefund = true;
							await tx
								.update(payments)
								.set({
									status: "refunded",
									fiscalReceipt: sql`jsonb_set(coalesce(${payments.fiscalReceipt}, '{}'::jsonb), '{refundedInPlace}', 'true'::jsonb)`,
									updatedAt: new Date(),
								})
								.where(
									and(
										eq(payments.id, allocTargetPayment.id),
										eq(payments.organizationId, orgId),
									),
								);
						}
					}
				}

				createdRefundAllocations.push({
					originalPayment: allocTargetPayment,
					refundPaymentId: insertedPayment.id,
					amountKopecks: allocKopNum,
					isFullPaymentRefund: allocFullRefund,
				});
			}

			if (!isDepositRefund && primaryFfdPayload && refundPaymentId && totalFiscalizedRefundKop > 0) {
				const combinedTotalKop = totalFiscalizedRefundKop;
				const combinedElectronicKop = combinedCardKop + combinedSbpKop;
				const [queuedReceipt] = await tx
					.insert(fiscalReceiptQueue)
					.values({
						organizationId: orgId,
						paymentId: refundPaymentId,
						visitId: effectivePayment?.visitId || linkedInvoice?.visitId || null,
						clientMutationId: effectiveMutationId,
						receiptType: "income_return",
						status: "pending_print",
						payloadJson: {
							...primaryFfdPayload,
							tag1020_totalRub: kopecksToNumericString(combinedTotalKop),
							totalKopecks: combinedTotalKop,
							payments: {
								...primaryFfdPayload.payments,
								tag1031_cashRub: kopecksToNumericString(combinedCashKop),
								cashKopecks: combinedCashKop,
								tag1081_electronicRub: kopecksToNumericString(combinedElectronicKop),
								electronicCardKopecks: combinedCardKop,
								sbpKopecks: combinedSbpKop,
								tag1215_prepaidAdvanceOffsetRub: kopecksToNumericString(combinedPrepaidKop),
								prepaidKopecks: combinedPrepaidKop,
								...(combinedCreditKop > 0
									? {
											tag1216_creditRub: kopecksToNumericString(combinedCreditKop),
											creditKopecks: combinedCreditKop,
										}
									: {}),
							},
							items: aggregatedFfdItems,
							clientMutationId: effectiveMutationId,
							originalFiscalReceiptNumber: effectivePayment?.fiscalReceiptNumber || null,
							originalPaymentId: linkedPayment?.id || attributedPayment?.id || null,
							...(attributedPaymentIds.length > 1
								? { originalPaymentIds: attributedPaymentIds }
								: {}),
							patientId: effectivePatientId,
							patientName,
							invoiceId: linkedInvoice?.id || null,
							refundedItemIds: refundedItemIds ? [...refundedItemIds] : [],
							reasonText: reasonText || "Возврат денежных средств покупателю",
						},
						retryCount: 0,
					})
					.returning({ id: fiscalReceiptQueue.id });

				queuedReceiptId = queuedReceipt?.id;
			}
		}

		let didFullItemRevert = false;
		if (linkedInvoice) {
			await reconcileInvoiceBalanceInDb(tx, orgId, linkedInvoice.id);
			const invoiceTotalKop = resolveInvoiceTotalKopecks(linkedInvoice);
			const [invoiceAgg] = await tx
				.select({
					totalPaidKop: sql<string>`coalesce(sum(case when ${paymentFlowSignSql()} = 1 then ${paymentAbsKopecksSql()} else 0::bigint end), 0)::text`,
					totalRefundedKop: sql<string>`coalesce(sum(case when ${paymentFlowSignSql()} = -1 then ${paymentAbsKopecksSql()} else 0::bigint end), 0)::text`,
				})
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, orgId),
						sql`coalesce(${payments.invoiceId}, ${payments.documentId}) = ${linkedInvoice.id}`,
						isNotSandboxPaymentSql(),
						isNotVoidedOrCancelledInvoicePaymentSql(orgId),
					),
				);
			const totalPaidKop = BigInt(invoiceAgg?.totalPaidKop ?? "0");
			const totalRefundedKop = BigInt(invoiceAgg?.totalRefundedKop ?? "0");
			const netPaidKop = totalPaidKop > totalRefundedKop ? totalPaidKop - totalRefundedKop : 0n;
			const nextStatus =
				netPaidKop <= 0n || totalRefundedKop >= invoiceTotalKop ? "refunded" : "partially_refunded";
			await tx
				.update(patientInvoices)
				.set({
					status: nextStatus,
					paidAt: null,
					version: sql`${patientInvoices.version} + 1`,
				})
				.where(
					and(
						eq(patientInvoices.id, linkedInvoice.id),
						eq(patientInvoices.organizationId, orgId),
					),
				);

			if (netPaidKop <= 0n && totalRefundedKop > 0n) {
				didFullItemRevert = true;
				await revertTreatmentItemsOnFullRefundTx(tx, orgId, {
					invoiceId: linkedInvoice.id,
					visitId: linkedPayment?.visitId || linkedInvoice.visitId || null,
				});
			}
		} else if (linkedPayment?.visitId && isFullPaymentRefund) {
			didFullItemRevert = true;
			await revertTreatmentItemsOnFullRefundTx(tx, orgId, {
				visitId: linkedPayment.visitId,
			});
		}

		if (!didFullItemRevert && refundedItemIds && refundedItemIds.length > 0 && (effectivePatientId || linkedInvoice || linkedPayment?.visitId)) {
			const itemScopeConds = [
				eq(treatmentItems.organizationId, orgId),
				inArray(treatmentItems.id, [...refundedItemIds]),
				eq(treatmentItems.status, "completed"),
			];
			if (effectivePatientId) {
				itemScopeConds.push(eq(treatmentItems.patientId, effectivePatientId));
			}
			if (linkedInvoice) {
				const scopeVisitId = linkedPayment?.visitId ?? linkedInvoice.visitId;
				const invScope = scopeVisitId
					? or(
							eq(treatmentItems.invoiceId, linkedInvoice.id),
							eq(treatmentItems.visitId, scopeVisitId),
						)
					: eq(treatmentItems.invoiceId, linkedInvoice.id);
				if (invScope) itemScopeConds.push(invScope);
			} else if (linkedPayment?.visitId) {
				itemScopeConds.push(eq(treatmentItems.visitId, linkedPayment.visitId));
			}
			const candidateItems = await tx
				.select({
					id: treatmentItems.id,
					priceKopecks: treatmentItems.priceKopecks,
					unitPriceKopecks: treatmentItems.unitPriceKopecks,
					discountKopecks: treatmentItems.discountKopecks,
					quantity: treatmentItems.quantity,
				})
				.from(treatmentItems)
				.where(and(...itemScopeConds))
				.orderBy(asc(treatmentItems.id))
				.for("update");

			if (candidateItems.length > 0) {
				const selectedIds = candidateItems.map((ci) => ci.id);
				const selectedTotalKop = candidateItems.reduce(
					(acc, ci) => acc + resolveTreatmentItemNetKopecks(ci),
					0n,
				);

				const refundScopeCond = linkedInvoice
					? sql`coalesce(${payments.invoiceId}, ${payments.documentId}) = ${linkedInvoice.id}`
					: linkedPayment?.visitId
						? eq(payments.visitId, linkedPayment.visitId)
						: attributedPaymentIds.length > 0
							? inArray(payments.parentPaymentId, attributedPaymentIds)
							: inArray(
									payments.id,
									createdRefundAllocations.map((a) => a.refundPaymentId),
								);
				const selectedArraySql = sql`ARRAY[${sql.join(
					selectedIds.map((id) => sql`${id}::text`),
					sql`, `,
				)}]::text[]`;
				const [coveredAgg] = await tx
					.select({
						coveredKopecks: sql<string>`coalesce(sum(abs(${payments.amountKopecks})), 0)::bigint::text`,
					})
					.from(payments)
					.where(
						and(
							eq(payments.organizationId, orgId),
							lt(payments.amountKopecks, 0n),
							refundScopeCond,
							sql`jsonb_typeof(${payments.fiscalReceipt}->'refundedItemIds') = 'array'`,
							sql`jsonb_array_length(${payments.fiscalReceipt}->'refundedItemIds') > 0`,
							sql`NOT EXISTS (
								SELECT 1
								FROM jsonb_array_elements_text(${payments.fiscalReceipt}->'refundedItemIds') AS item_ref(id_text)
								WHERE NOT (item_ref.id_text = ANY(${selectedArraySql}))
							)`,
						),
					);
				const coveredRefundKop = BigInt(coveredAgg?.coveredKopecks ?? "0");

				if (selectedTotalKop > 0n && coveredRefundKop >= selectedTotalKop) {
					await tx
						.update(treatmentItems)
						.set({
							status: "approved",
							version: sql`${treatmentItems.version} + 1`,
						})
						.where(
							and(
								eq(treatmentItems.organizationId, orgId),
								inArray(treatmentItems.id, selectedIds),
								eq(treatmentItems.status, "completed"),
							),
						);
				}
			}
		}

		if (!operation || !updatedBox) {
			throw new Error("Не удалось зафиксировать операцию возврата из кассы");
		}

		// При возврате за закрытый прошлый период создаём payroll_clawback_adjustment в текущем открытом периоде
		let payrollClawbackAdjustment: Awaited<
			ReturnType<typeof createPayrollClawbackAdjustmentForClosedPeriodRefund>
		> | null = null;
		for (const createdAlloc of createdRefundAllocations) {
			const origPay = createdAlloc.originalPayment;
			if (!origPay?.paidAt) continue;
			let resolvedDoctorId: string | null = null;
			const targetVisitId = origPay.visitId ?? linkedInvoice?.visitId ?? null;
			if (targetVisitId) {
				const [visitRow] = await tx
					.select({
						appointmentId: visits.appointmentId,
					})
					.from(visits)
					.where(and(eq(visits.id, targetVisitId), eq(visits.organizationId, orgId)))
					.limit(1);
				if (visitRow?.appointmentId) {
					const [apptRow] = await tx
						.select({ doctorUserId: appointments.doctorUserId })
						.from(appointments)
						.where(
							and(
								eq(appointments.id, visitRow.appointmentId),
								eq(appointments.organizationId, orgId),
							),
						)
						.limit(1);
					resolvedDoctorId = apptRow?.doctorUserId ?? null;
				}
			}
			if (!resolvedDoctorId && linkedInvoice) {
				const [tiRow] = await tx
					.select({ doctorId: treatmentItems.plannedDoctorUserId })
					.from(treatmentItems)
					.where(
						and(
							eq(treatmentItems.organizationId, orgId),
							eq(treatmentItems.invoiceId, linkedInvoice.id),
						),
					)
					.limit(1);
				resolvedDoctorId = tiRow?.doctorId ?? null;
			}

			const createdClawback =
				await createPayrollClawbackAdjustmentForClosedPeriodRefund(tx, {
					organizationId: orgId,
					originalPaymentId: origPay.id,
					refundPaymentId: createdAlloc.refundPaymentId,
					invoiceId: linkedInvoice?.id ?? origPay.invoiceId ?? null,
					doctorId: resolvedDoctorId,
					originalPaidAt: new Date(origPay.paidAt),
					refundDate: effectiveRefundDate,
					refundAmountKopecks: createdAlloc.amountKopecks,
					reason:
						reasonText ||
						"Корректировка удержания комиссии при возврате за закрытый период",
				});
			if (!payrollClawbackAdjustment && createdClawback) {
				payrollClawbackAdjustment = createdClawback;
			}
		}

		for (const createdAlloc of createdRefundAllocations) {
			const origPay = createdAlloc.originalPayment;
			if (origPay?.id && createdAlloc.amountKopecks > 0) {
				await syncRefundToAttributionInTx(tx, orgId, {
					originalPaymentId: origPay.id,
					refundAmountKopecks: createdAlloc.amountKopecks,
				});
				await onPaymentRefundedForTaxInTx(tx, {
					organizationId: orgId,
					originalPaymentId: origPay.id,
					refundPaymentId: createdAlloc.refundPaymentId,
					refundAmountKopecks: createdAlloc.amountKopecks,
					refundedItemIds,
					actorUserId: operatorId ?? null,
					reason: reasonText || undefined,
				});
			}
		}

		for (const createdAlloc of createdRefundAllocations) {
			const origPay = createdAlloc.originalPayment;
			const auditReasonParts = [
				`amountKopecks=${createdAlloc.amountKopecks}`,
				...(origPay?.id ? [`paymentId=${origPay.id}`] : []),
				...(reasonText ? [`reason=${reasonText}`] : []),
			];
			// Финансовый аудит строго атомарен с возвратом: при сбое записи в audit_events
			// исключение откатывает всю транзакцию (emergencyRecord уже пишется в auditQuery).
			await recordAuditWithMetaInTx(tx, orgId, {
				entityType: "payment",
				entityId: createdAlloc.refundPaymentId,
				action: "payment_refund",
				reason: auditReasonParts.join("; "),
				actorUserId: operatorId ?? null,
				patientId: effectivePatientId ?? null,
				meta: {
					amountKopecks: createdAlloc.amountKopecks,
					...(origPay?.id
						? { originalPaymentId: origPay.id }
						: {}),
					oldState: origPay
						? {
								paymentId: origPay.id,
								status: origPay.status,
								method: origPay.method,
								amountKopecks: serializeAuditMetaKopecks(
									origPay.amountKopecks,
								),
							}
						: null,
					newState: {
						refundPaymentId: createdAlloc.refundPaymentId,
						status: "refunded",
						method: refundMethod,
						amountKopecks: -createdAlloc.amountKopecks,
						isDepositRefund,
						isFullPaymentRefund: createdAlloc.isFullPaymentRefund,
						isOffRegisterCashless,
					},
				},
			});
		}

		const refundVisitId = effectivePayment?.visitId ?? linkedInvoice?.visitId ?? null;
		if (refundVisitId) {
			onTenantTxCommit(() => {
				void enqueueVisitUnitMarginRecompute(
					orgId,
					refundVisitId,
					`cashbox_refund:${refundPaymentId ?? effectiveMutationId}`,
				);
			});
		}

		return {
			kind: "ok",
			operation,
			cashBox: updatedBox,
			refundPaymentId,
			queuedReceiptId,
			fiscalReceiptNumber: refundReceiptNumber,
			payrollClawbackAdjustment,
		};
	};

	return externalTx ? runRefund(externalTx) : withTenantWriteCtx(orgId, runRefund);
}
