/**
 * apps/api/src/routes/cashbox/refundModules/refundExecutionEngine.ts
 * Stage 2: Atomic ACID cashbox refund, deposit restoration, 54-FZ queue & invoice recalculation.
 */

import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { toSafeKopecksNumber } from "../../../core/safeJson.js";
import {
	buildCanonicalRefundPaymentAmounts,
	classifyPaymentFlowRecord,
	kopecksToNumericString,
	kopecksToRub,
	normalizePaymentMethod,
} from "@dental/shared";
import {
	advanceDepositTaggings,
	appointments,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	familyGroups,
	fiscalReceiptQueue,
	organizations,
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
import { normalizeTaxationSystem } from "../../../db/settings/clinicFiscalQueries.js";
import { ensureOrganizationCashBoxes } from "../../../db/seeds/seed_cash_and_reasons.js";
import { createApiLogger } from "../../../observability/logger.js";
import { buildAndPersistMixedRefundFiscalPayloadInTx } from "../../../services/fiscal/invoiceMixedFiscalBuilder.js";
import { enqueueVisitUnitMarginRecompute } from "../../../services/supplyEdo/unitEconomicsMaterializer.js";
import { onPaymentRefundedForTaxInTx } from "../../../services/medlegal/taxDeductionBatchService.js";
import { syncRefundToAttributionInTx } from "../../../services/revenue/attribution/revenueAttributionEngine.js";
import { FiscalReceiptFactory } from "../../../services/kkt/FiscalReceiptFactory.js";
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
import { revertTreatmentItemsOnFullRefundTx } from "../../billingRoutes/invoiceBalanceReconciler.js";
import type { CashRefundTxResult, ExecuteCashRefundParams } from "./types.js";

const refundLogger = createApiLogger("refundExecutionEngine");

function readTaxationSystemFromFlags(flags: unknown): unknown {
	if (!flags || typeof flags !== "object") return undefined;
	return Reflect.get(flags, "taxationSystem");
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
		const { linkedPayment, inferredPayment, linkedInvoice } = validation.targets;
		const effectivePayment = linkedPayment ?? inferredPayment;
		const inferredAbsKop = inferredPayment
			? classifyPaymentFlowRecord(inferredPayment, "ledger").absKopecks
			: 0n;
		const canAttributeToInferred = Boolean(
			inferredPayment && BigInt(refundKop) <= inferredAbsKop,
		);
		const attributedPayment =
			linkedPayment ?? (canAttributeToInferred ? inferredPayment : undefined);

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
					: methodHint === "card" || methodHint === "sbp" || methodHint === "online"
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

		const refundKopBig = BigInt(refundKop);
		const balanceBeforeKop = BigInt(targetBox.balanceKopecks ?? 0n);

		if (!isDepositRefund && balanceBeforeKop < refundKopBig) {
			return {
				kind: "insufficient_funds",
				balanceBeforeKop: Number(balanceBeforeKop),
				requestedKop: refundKop,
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

		let updatedBox = targetBox;
		let balanceAfterKop = balanceBeforeKop;

		if (!isDepositRefund) {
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

			if (activeShift) {
				const prevExpenseKop = BigInt(activeShift.expenseTotalKopecks ?? 0n);
				const nextExpenseKop = prevExpenseKop + refundKopBig;
				await tx
					.update(cashBoxShifts)
					.set({
						expenseTotalKopecks: nextExpenseKop,
						updatedAt: new Date(),
					})
					.where(and(eq(cashBoxShifts.id, activeShift.id), eq(cashBoxShifts.organizationId, orgId)));
			}
		}

		// Все возвраты пациентам отражаются типом "expense" с флагом isDepositRefund в metadata
		// ("withdrawal" зарезервирован исключительно под инкассацию).
		const [operation] = await tx
			.insert(cashOperations)
			.values({
				organizationId: orgId,
				cashBoxId: targetBox.id,
				shiftId: activeShift?.id ?? null,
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
				metadata: {
					idempotencyKey: effectiveMutationId,
					isRefund: true,
					isDepositRefund,
					...(method ? { refundMethod: method } : {}),
					...(attributedPayment ? { originalPaymentId: attributedPayment.id } : {}),
				},
			})
			.returning();

		let resolvedCashierName = cashierFullName?.trim() || "";
		if (!resolvedCashierName && operatorId) {
			const [opUser] = await tx
				.select({ fullName: users.fullName })
				.from(users)
				.where(and(eq(users.id, operatorId), eq(users.organizationId, orgId)))
				.limit(1);
			if (opUser?.fullName) {
				resolvedCashierName = opUser.fullName;
			}
		}
		if (!resolvedCashierName) {
			resolvedCashierName = effectivePayment?.payerFullName || "Администратор кассы";
		}

		let effectivePatientId = patientId || effectivePayment?.patientId || linkedInvoice?.patientId || null;
		let patientName = "Розничный покупатель";

		if (effectivePatientId) {
			const [pat] = await tx
				.select({ id: patients.id, fullName: patients.fullName, familyGroupId: patients.familyGroupId })
				.from(patients)
				.where(and(eq(patients.id, effectivePatientId), eq(patients.organizationId, orgId)))
				.limit(1);
			if (pat?.fullName) {
				patientName = pat.fullName;
			}

			if (isDepositRefund) {
				if (effectivePayment?.method === "family_wallet") {
					let targetFamilyGroupId = pat?.familyGroupId || null;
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
								const relPats = await tx
									.select({ familyGroupId: patients.familyGroupId })
									.from(patients)
									.where(
										and(
											eq(patients.organizationId, orgId),
											inArray(patients.id, otherIds),
										),
									);
								targetFamilyGroupId =
									relPats.find((rp) => Boolean(rp.familyGroupId))?.familyGroupId ?? null;
							}
						}
					}

					let lockedFg: { id: string; balanceKopecks: bigint; balance: string } | null = null;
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
						lockedFg = fgRow ?? null;
					}

					if (lockedFg) {
						const currentKopBig = resolveFamilyBalanceKopecks(lockedFg);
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
							.where(and(eq(familyGroups.id, lockedFg.id), eq(familyGroups.organizationId, orgId)));
					} else {
						await tx.insert(advanceDepositTaggings).values({
							organizationId: orgId,
							patientId: effectivePatientId,
							patientName,
							depositAmountKopecks: refundKopBig,
							taggedTargetType: "family_wallet_refund",
							taggedTargetName: `Возврат средств на семейный кошелек (${linkedInvoice?.id || effectivePayment?.id || "б/н"})`,
							allocationStatus: "unallocated",
						});
					}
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
		const isFamilyWalletRefund =
			isDepositRefund && effectivePayment?.method === "family_wallet";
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

		if (effectivePatientId) {
			const canonicalRefundAmounts = buildCanonicalRefundPaymentAmounts(BigInt(refundKop));
			const [insertedPayment] = await tx
				.insert(payments)
				.values({
					organizationId: orgId,
					patientId: effectivePatientId,
					visitId: effectivePayment?.visitId || linkedInvoice?.visitId || null,
					documentId: linkedInvoice?.id || (effectivePayment?.documentId ?? null),
					parentPaymentId: attributedPayment?.id ?? null,
					invoiceId: linkedInvoice?.id ?? effectivePayment?.invoiceId ?? null,
					installmentContractId: effectivePayment?.installmentContractId ?? null,
					clientMutationId: effectiveMutationId,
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
					payerFullName: effectivePayment?.payerFullName ?? null,
					note: (() => {
						const baseNote =
							reasonText ||
							(isDepositRefund
								? `Возврат на депозит на сумму -${amountRub} ₽`
								: `Возврат денежных средств на сумму -${amountRub} ₽`);
						return linkedPayment ? `${baseNote} [ref:${linkedPayment.id}]` : baseNote;
					})(),
				})
				.returning({ id: payments.id });

			if (insertedPayment) {
				refundPaymentId = insertedPayment.id;

				// Internal deposit / family_wallet refunds restore patient credit without paying cash/card out of KKT drawer.
				// Online acquiring payments owned by acquirer_cloud_kkt MUST NOT enqueue a duplicate local KKT return receipt.
				let isAcquirerFiscalizedOriginal = false;
				if (!isDepositRefund && attributedPayment?.id) {
					const [sagaRow] = await tx
						.select({ lastError: paymentExecutionSagas.lastError })
						.from(paymentExecutionSagas)
						.where(
							and(
								eq(paymentExecutionSagas.organizationId, orgId),
								eq(paymentExecutionSagas.paymentId, attributedPayment.id),
							),
						)
						.limit(1);
					if (sagaRow?.lastError === "fiscalizationOwner:acquirer_cloud_kkt") {
						isAcquirerFiscalizedOriginal = true;
					}
				}
				if (!isDepositRefund && !isAcquirerFiscalizedOriginal) {
					const [orgRow] = await tx
						.select({ workspaceFeatureFlags: organizations.workspaceFeatureFlags })
						.from(organizations)
						.where(eq(organizations.id, orgId))
						.limit(1);
					const rawTaxationSystem = readTaxationSystemFromFlags(orgRow?.workspaceFeatureFlags);
					if (typeof rawTaxationSystem !== "string" || rawTaxationSystem.trim().length === 0) {
						refundLogger.warn(
							{ orgId },
							"Organization taxationSystem not configured; using default usn_income for refund fiscal receipt",
						);
					}
					const taxationSystem = normalizeTaxationSystem(
						typeof rawTaxationSystem === "string" ? rawTaxationSystem : undefined,
					);

					const mixedRefund = await buildAndPersistMixedRefundFiscalPayloadInTx(tx, {
						organizationId: orgId,
						clinicId: effectivePayment?.clinicId ?? linkedInvoice?.clinicId ?? null,
						refundPaymentId: insertedPayment.id,
						originalPaymentId: attributedPayment?.id ?? null,
						refundedItemIds: refundedItemIds ?? undefined,
						patientId: effectivePatientId,
						patientName,
						cashierFullName: resolvedCashierName,
						totalRefundKopecks: refundKop,
						cashKopecks: !isCashlessOfd ? refundKop : 0,
						cardKopecks:
							isCashlessOfd && refundMethod !== "online" ? refundKop : 0,
						sbpKopecks: isCashlessOfd && refundMethod === "online" ? refundKop : 0,
						reasonText: reasonText || "Возврат денежных средств покупателю",
						fallbackTaxationSystem: taxationSystem,
					});
					const refundFfdPayload = mixedRefund.ffdPayload;

					const [queuedReceipt] = await tx
						.insert(fiscalReceiptQueue)
						.values({
							organizationId: orgId,
							paymentId: insertedPayment.id,
							visitId: effectivePayment?.visitId || linkedInvoice?.visitId || null,
							clientMutationId: effectiveMutationId,
							receiptType: "income_return",
							status: "pending_print",
							payloadJson: {
								...refundFfdPayload,
								clientMutationId: effectiveMutationId,
								originalFiscalReceiptNumber: effectivePayment?.fiscalReceiptNumber || null,
								originalPaymentId: linkedPayment?.id || null,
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
		}

		// При полном возврате по исходному платежу переводим его в status = "refunded" с пометкой refundedInPlace,
		// чтобы леджер/отчёты по потоку учитывали ровно отрицательную контр-строку без двойного списания.
		let isFullPaymentRefund = false;
		if (attributedPayment && attributedPayment.status !== "refunded") {
			const origFlow = classifyPaymentFlowRecord(attributedPayment, "ledger");
			const origKop = origFlow.absKopecks;
			if (origKop > 0n) {
				const refTag = `[ref:${attributedPayment.id}]`;
				// Relational link first (parentPaymentId is written on every refund row);
				// the note tag stays only as a legacy fallback for refunds created before
				// the column was populated — the note is free text and users can edit it.
				const [linkedRefundAgg] = await tx
					.select({
						totalRefundKop: sql<string>`coalesce(sum(abs(coalesce(${payments.amountKopecks}, 0))::bigint), 0)::text`,
					})
					.from(payments)
					.where(
						and(
							eq(payments.organizationId, orgId),
							or(
								eq(payments.parentPaymentId, attributedPayment.id),
								sql`${payments.note} like ${`%${refTag}%`}`,
							),
						),
					);
				let cumulativeRefundKop = BigInt(linkedRefundAgg?.totalRefundKop ?? "0");
				if (cumulativeRefundKop === 0n && refundPaymentId) {
					cumulativeRefundKop = BigInt(refundKop);
				}
				if (cumulativeRefundKop >= origKop) {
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
								eq(payments.id, attributedPayment.id),
								eq(payments.organizationId, orgId),
							),
						);
				}
			}
		}

		let didFullItemRevert = false;
		if (linkedInvoice) {
			const invoiceTotalKop = resolveInvoiceTotalKopecks(linkedInvoice);
			const invoicePayments = await tx
				.select({
					status: payments.status,
					amountKopecks: payments.amountKopecks,
					fiscalReceipt: payments.fiscalReceipt,
				})
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, orgId),
						or(
							eq(payments.documentId, linkedInvoice.id),
							eq(payments.invoiceId, linkedInvoice.id),
						),
					),
				);
			let totalPaidKop = 0n;
			let totalRefundedKop = 0n;
			for (const row of invoicePayments) {
				const flow = classifyPaymentFlowRecord(row, "ledger");
				if (flow.kind === "payment") {
					totalPaidKop += flow.absKopecks;
				} else if (flow.kind === "refund") {
					totalRefundedKop += flow.absKopecks;
				}
			}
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
			await tx
				.update(treatmentItems)
				.set({
					status: "approved",
					version: sql`${treatmentItems.version} + 1`,
				})
				.where(and(...itemScopeConds));
		}

		if (!operation || !updatedBox) {
			throw new Error("Не удалось зафиксировать операцию возврата из кассы");
		}

		// При возврате за закрытый прошлый период создаём payroll_clawback_adjustment в текущем открытом периоде
		let payrollClawbackAdjustment: Awaited<
			ReturnType<typeof createPayrollClawbackAdjustmentForClosedPeriodRefund>
		> | null = null;
		if (effectivePayment?.paidAt && refundPaymentId) {
			let resolvedDoctorId: string | null = null;
			const targetVisitId = effectivePayment.visitId ?? linkedInvoice?.visitId ?? null;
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

			payrollClawbackAdjustment =
				await createPayrollClawbackAdjustmentForClosedPeriodRefund(tx, {
					organizationId: orgId,
					originalPaymentId: effectivePayment.id,
					refundPaymentId,
					invoiceId: linkedInvoice?.id ?? effectivePayment.invoiceId ?? null,
					doctorId: resolvedDoctorId,
					originalPaidAt: new Date(effectivePayment.paidAt),
					refundDate: effectiveRefundDate,
					refundAmountKopecks: refundKop,
					reason:
						reasonText ||
						"Корректировка удержания комиссии при возврате за закрытый период",
				});
		}

		if (attributedPayment?.id && refundPaymentId && refundKop > 0) {
			await syncRefundToAttributionInTx(tx, orgId, {
				originalPaymentId: attributedPayment.id,
				refundAmountKopecks: refundKop,
			});
			await onPaymentRefundedForTaxInTx(tx, {
				organizationId: orgId,
				originalPaymentId: attributedPayment.id,
				refundPaymentId,
				refundAmountKopecks: refundKop,
				refundedItemIds,
				actorUserId: operatorId ?? null,
				reason: reasonText || undefined,
			});
		} else if (attributedPayment?.id && refundKop > 0) {
			await syncRefundToAttributionInTx(tx, orgId, {
				originalPaymentId: attributedPayment.id,
				refundAmountKopecks: refundKop,
			});
		}

		if (refundPaymentId) {
			const auditReasonParts = [
				`amountKopecks=${refundKop}`,
				...(attributedPayment?.id ? [`paymentId=${attributedPayment.id}`] : []),
				...(reasonText ? [`reason=${reasonText}`] : []),
			];
			try {
				await recordAuditWithMetaInTx(tx, orgId, {
					entityType: "payment",
					entityId: refundPaymentId,
					action: "payment_refund",
					reason: auditReasonParts.join("; "),
					actorUserId: operatorId ?? null,
					patientId: effectivePatientId ?? null,
					meta: {
						amountKopecks: refundKop,
						...(attributedPayment?.id
							? { originalPaymentId: attributedPayment.id }
							: {}),
						oldState: attributedPayment
							? {
									paymentId: attributedPayment.id,
									status: attributedPayment.status,
									method: attributedPayment.method,
									amountKopecks: serializeAuditMetaKopecks(
										attributedPayment.amountKopecks,
									),
								}
							: null,
						newState: {
							refundPaymentId,
							status: "refunded",
							method: refundMethod,
							amountKopecks: -refundKop,
							isDepositRefund,
							isFullPaymentRefund,
						},
					},
				});
			} catch (auditErr) {
				refundLogger.warn(
					{ err: auditErr, refundPaymentId, orgId },
					"Failed to record payment_refund audit event",
				);
			}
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
