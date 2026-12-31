/**
 * apps/api/src/routes/cashbox/paymentStages/settlementAndBomStage.ts
 *
 * Stage 8: Invoice Settlement, Visit Signing, BOM Materials Write-Off & Change-to-Deposit.
 * Governed by Mandate 8e, 8v, 8bm, 8bo (Soft Negative Stock & Clinical Autonomy).
 */

import { and, asc, eq, inArray, ne, notInArray, sql } from "drizzle-orm";
import {
	normalizePaymentMethod,
	parseStrictFiniteNumber,
} from "@dental/shared";
import {
	advanceDepositTaggings,
	appointments,
	patientInvoices,
	payments,
	treatmentItems,
	visits,
} from "../../../db/schema.js";
import {
	isNotVoidedOrCancelledInvoicePaymentSql,
	paymentSignedFlowKopecksSql,
} from "../../../db/paymentRefundSql.js";
import { withSavepoint } from "../../../db/rls.js";
import { isNotSandboxPaymentSql } from "../../../services/finance/trainingSandboxIsolation.js";
import { TreatmentConsumablesService } from "../../../services/treatmentConsumables/index.js";
import { finalizeLoyaltyBonusDeduction } from "./loyaltyBonusStage.js";
import { finalizeGiftCertificateDeduction } from "./giftCertificateStage.js";
import { finalizeDmsDeduction } from "./dmsStage.js";
import { reconcileInvoiceBalanceInDb } from "../../billingRoutes/invoiceBalanceReconciler.js";
import {
	type PaymentProcessingContext,
	type StageStepResult,
	type TenantTransaction,
} from "./types.js";

export async function processSettlementAndBomStage(
	tx: TenantTransaction,
	ctx: PaymentProcessingContext,
): Promise<StageStepResult> {
	if (ctx.isWarrantyPayment) {
		return { success: true };
	}

	const {
		orgId,
		body,
		totalKopecks,
		resolvedPatientId,
		patientName,
		effectiveVisitId,
		newPayment,
		logger,
	} = ctx;

	// 1. Обновление целевого инвойса через SSOT балансировщик (учитывает сплиты, рассрочки и возвраты)
	if (body.invoiceId) {
		await reconcileInvoiceBalanceInDb(tx, orgId, body.invoiceId);
	}

	// 2. Обновление счетов визита и списание BOM
	if (effectiveVisitId) {
		const visitInvoices = await tx
			.select({
				id: patientInvoices.id,
			})
			.from(patientInvoices)
			.where(
				and(
					eq(patientInvoices.visitId, effectiveVisitId),
					eq(patientInvoices.organizationId, orgId),
					...(body.invoiceId ? [ne(patientInvoices.id, body.invoiceId)] : []),
				),
			)
			.orderBy(asc(patientInvoices.id));

		for (const inv of visitInvoices) {
			await reconcileInvoiceBalanceInDb(tx, orgId, inv.id);
		}

		// Проверка переплаты по визиту и автоматическое зачисление сдачи на авансовый депозит (Мандат 8e)
		const activeTreatmentItems = await tx
			.select({
				priceKopecks: treatmentItems.priceKopecks,
				unitPriceKopecks: treatmentItems.unitPriceKopecks,
				discountKopecks: treatmentItems.discountKopecks,
				quantity: treatmentItems.quantity,
			})
			.from(treatmentItems)
			.where(
				and(
					eq(treatmentItems.organizationId, orgId),
					eq(treatmentItems.visitId, effectiveVisitId),
					ne(treatmentItems.status, "cancelled"),
				),
			);

		let isVisitFullySettled = false;

		if (activeTreatmentItems.length > 0) {
			const chargedVisitKopecksBig = activeTreatmentItems.reduce((acc, item) => {
				if (item.priceKopecks !== null && item.priceKopecks !== undefined && item.priceKopecks > 0n) {
					return acc + item.priceKopecks;
				}
				if (item.unitPriceKopecks !== null && item.unitPriceKopecks !== undefined && item.unitPriceKopecks > 0n) {
					const parsedQty = parseStrictFiniteNumber(item.quantity);
					if (parsedQty === null) {
						throw new RangeError(
							`Некорректное количество услуги в визите ${effectiveVisitId}: ${String(item.quantity)}`,
						);
					}
					if (parsedQty <= 0) {
						return acc;
					}
					const qtyMilli = BigInt(Math.round(parsedQty * 1000));
					const grossLineKop = (item.unitPriceKopecks * qtyMilli + 500n) / 1000n;
					const discKop =
						item.discountKopecks !== null && item.discountKopecks !== undefined && item.discountKopecks > 0n
							? item.discountKopecks
							: 0n;
					return acc + (grossLineKop > discKop ? grossLineKop - discKop : 0n);
				}
				return acc;
			}, 0n);

			// Учёт всех форматов возвратов через SSOT paymentRefundSql + изоляция песочницы и аннулированных счетов
			const [priorPaidAgg] = await tx
				.select({
					netPaidKopecks: sql<string>`coalesce(sum(${paymentSignedFlowKopecksSql()}), 0)::bigint::text`,
				})
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, orgId),
						eq(payments.visitId, effectiveVisitId),
						inArray(payments.status, ["paid", "refunded"]),
						isNotSandboxPaymentSql(),
						isNotVoidedOrCancelledInvoicePaymentSql(orgId),
						ctx.createdPaymentIds.length > 0
							? notInArray(payments.id, ctx.createdPaymentIds)
							: newPayment?.id
								? ne(payments.id, newPayment.id)
								: sql`true`,
					),
				);

			const rawPriorPaidKop = BigInt(priorPaidAgg?.netPaidKopecks ?? "0");
			const priorPaidKopecksBig = rawPriorPaidKop > 0n ? rawPriorPaidKop : 0n;
			const remainingVisitKopecksBig =
				chargedVisitKopecksBig > priorPaidKopecksBig
					? chargedVisitKopecksBig - priorPaidKopecksBig
					: 0n;

			const effectivePaidKopecks =
				ctx.patientCoPayKopecks && ctx.patientCoPayKopecks > 0n
					? totalKopecks > ctx.patientCoPayKopecks
						? totalKopecks - ctx.patientCoPayKopecks
						: 0n
					: totalKopecks;
			if (effectivePaidKopecks > remainingVisitKopecksBig) {
				const overpaymentKopecksBig = effectivePaidKopecks - remainingVisitKopecksBig;
				const normMethod = normalizePaymentMethod(body.method);
				const isInvoiceBound = Boolean(body.invoiceId && ctx.lockedInvoice);
				// Наличная сдача при оплате визита (не пополнение аванса и не оплата счёта с иным итогом)
				// зачисляется на депозит пациента строго в пределах фактически внесённых наличных (Мандат 8e).
				const cashPortionKopBig =
					ctx.resolvedCashKop > 0
						? BigInt(ctx.resolvedCashKop)
						: ctx.splitTenderCount <= 1 && normMethod === "cash"
							? effectivePaidKopecks
							: 0n;
				const depositChangeKopBig =
					overpaymentKopecksBig < cashPortionKopBig
						? overpaymentKopecksBig
						: cashPortionKopBig;
				if (
					normMethod === "cash" &&
					!body.isAdvanceDeposit &&
					!isInvoiceBound &&
					depositChangeKopBig > 0n
				) {
					await tx.insert(advanceDepositTaggings).values({
						organizationId: orgId,
						patientId: resolvedPatientId,
						patientName: patientName?.trim() || "",
						depositAmountKopecks: depositChangeKopBig,
						taggedTargetType: "patient_deposit",
						taggedTargetName: `Авансовый депозит по приему ${effectiveVisitId}`,
						allocationStatus: "unallocated",
					});
				}
			}

			if (effectivePaidKopecks >= remainingVisitKopecksBig) {
				isVisitFullySettled = true;
			}
		} else {
			isVisitFullySettled = true;
		}

		// Полноценный сеттлмент визита: draft -> signed, appointments -> completed, warehouse BOM deduction
		const [visitRow] = await tx
			.select({
				id: visits.id,
				status: visits.status,
				appointmentId: visits.appointmentId,
			})
			.from(visits)
			.where(and(eq(visits.id, effectiveVisitId), eq(visits.organizationId, orgId)))
			.orderBy(asc(visits.id))
			.for("update")
			.limit(1);

		if (isVisitFullySettled && visitRow) {
			if (visitRow.status === "draft") {
				await tx
					.update(visits)
					.set({
						status: "signed",
						signedAt: new Date(),
						updatedAt: new Date(),
					})
					.where(and(eq(visits.id, visitRow.id), eq(visits.organizationId, orgId)));
			} else {
				await tx
					.update(visits)
					.set({ updatedAt: new Date() })
					.where(and(eq(visits.id, visitRow.id), eq(visits.organizationId, orgId)));
			}

			if (visitRow.appointmentId) {
				await tx
					.update(appointments)
					.set({ status: "completed" })
					.where(
						and(
							eq(appointments.id, visitRow.appointmentId),
							eq(appointments.organizationId, orgId),
						),
					);
			}

			// Автоматическое списание расходных материалов по техкартам процедур (BOM) визита (Мандаты 8e, 8v)
			const cashierUserId = body.cashierUserId || body.operatorId || null;
			try {
				await withSavepoint(tx, async (spTx) => {
					await TreatmentConsumablesService.deductForVisit(spTx, {
						organizationId: orgId,
						visitId: effectiveVisitId,
						userId: cashierUserId,
						transactionType: "auto_deduct",
						clientMutationId: ctx.effectiveMutationId || body.clientMutationId || null,
						patientId: resolvedPatientId,
						carpulesCount: body.carpulesCount,
						drugName: body.drugName,
						mdlpItems: body.mdlpItems,
						allowOverdraft: true,
					});
				});
			} catch (deductErr) {
				// Soft Negative Stock: ошибка списания никогда не блокирует кассовый расчет визита
				logger?.warn(
					{ err: deductErr, visitId: effectiveVisitId, orgId },
					"BOM materials auto-deduction completed with warning",
				);
			}

			await tx
				.update(treatmentItems)
				.set({ status: "completed" })
				.where(
					and(
						eq(treatmentItems.organizationId, orgId),
						eq(treatmentItems.visitId, effectiveVisitId),
						ne(treatmentItems.status, "completed"),
						ne(treatmentItems.status, "cancelled"),
					),
				);
		} else {
			await tx
				.update(visits)
				.set({ updatedAt: new Date() })
				.where(and(eq(visits.id, effectiveVisitId), eq(visits.organizationId, orgId)));
		}
	}

	// 3. Финализация списания лояльности, сертификатов и ДМС
	await finalizeLoyaltyBonusDeduction(tx, ctx);
	await finalizeGiftCertificateDeduction(tx, ctx);
	await finalizeDmsDeduction(tx, ctx);

	return { success: true };
}
