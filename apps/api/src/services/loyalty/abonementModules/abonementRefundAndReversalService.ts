import {
	calculateZoZppAbonementRefund,
	formatDateKeyInTimeZone,
	type RefundAbonementBody,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import { type TenantDb, withTenantWriteCtx } from "../../../db/rls.js";
import {
	interBranchClearingEntries,
	patientAbonements,
	patientAbonementUsages,
} from "../../../db/schema.js";
import { toSafeKopecksNumber } from "../../../lib/moneyBigint.js";
import { createApiLogger } from "../../../observability/logger.js";
import { assertAccountingPeriodOpen } from "../../finance/accountingPeriodsService.js";
import { clinicTimeZone } from "../../reports/managerReports/timezone.js";
import {
	buildRefundFiscalPayload,
	computeRefundBonusState,
	toDbPaymentMethod,
} from "./abonement.pure.js";
import {
	AbonementDomainError,
	type AbonementUsageReversalParams,
	type RefundPatientAbonementResult,
} from "./abonement.types.js";
import {
	clawbackBonusOnRefundInTx,
	readBonusBalanceForUpdateInTx,
} from "./abonementBonusRepo.js";
import {
	postAbonementCashRefundExpenseInTx,
	resolveTargetCashBoxForMethodInTx,
} from "./abonementCashboxRepo.js";
import {
	findActiveUsagesForCancelInTx,
	insertPaymentAndFiscalReceiptInTx,
	insertPayrollClawbackAdjustmentInTx,
	lockAbonementForUpdateInTx,
} from "./abonementLedgerRepo.js";

const abonementLogger = createApiLogger("abonementService");

/**
 * ст. 32 ЗоЗПП refund with anti-bonus-fraud clawback and cashless cashbox routing.
 */
export async function refundPatientAbonementZoZpp(
	orgId: string,
	abonementId: string,
	input: RefundAbonementBody,
	externalTx?: TenantDb,
	createdById?: string | null | undefined,
): Promise<RefundPatientAbonementResult> {
	const run = async (tx: TenantDb): Promise<RefundPatientAbonementResult> => {
		await assertAccountingPeriodOpen(tx, orgId, new Date());
		const abonement = await lockAbonementForUpdateInTx(tx, orgId, abonementId);
		if (abonement.status === "refunded") {
			throw new AbonementDomainError(
				409,
				"AbonementAlreadyRefunded",
				"Возврат по этому абонементу уже выполнен",
			);
		}

		const balRow = await readBonusBalanceForUpdateInTx(tx, orgId, abonement.patientId);
		const bonusState = computeRefundBonusState({
			pendingPointsRaw: balRow?.pendingPoints,
			activePointsRaw: balRow?.activePoints,
			earnedBonusPoints: abonement.earnedBonusPoints,
		});

		const zozpp = calculateZoZppAbonementRefund({
			purchasePriceKopecks: toSafeKopecksNumber(abonement.purchasePriceKopecks),
			unitAllocatedKopecks: toSafeKopecksNumber(abonement.unitAllocatedKopecks),
			lastUnitAllocatedKopecks: toSafeKopecksNumber(abonement.lastUnitAllocatedKopecks),
			listPricePerUnitKopecks: toSafeKopecksNumber(abonement.listPricePerUnitKopecks),
			totalUnits: abonement.totalUnits,
			remainingUnits: abonement.remainingUnits,
			calculationMode: input.calculationMode,
			earnedBonusPoints: bonusState.earnedBonusPts,
			spentEarnedBonusPoints: bonusState.spentEarnedBonusPoints,
			bonusClawbackPolicy: input.bonusClawbackPolicy,
		});

		const refundMethod = input.method ?? abonement.paymentMethod;
		const targetBox = await resolveTargetCashBoxForMethodInTx(
			tx,
			orgId,
			refundMethod,
			input.cashBoxId,
		);
		if (!targetBox) {
			throw new AbonementDomainError(
				404,
				"RefundCashboxNotFound",
				`Не найдена касса для возврата методом ${refundMethod}`,
			);
		}

		const zozppRefundBig = BigInt(zozpp.netCashRefundKopecks);
		const reasonText =
			input.reasonText ?? `Возврат абонемента по ст. 32 ЗоЗПП: ${abonement.title}`;

		await postAbonementCashRefundExpenseInTx(tx, {
			orgId,
			clinicId: abonement.sellingClinicId,
			patientId: abonement.patientId,
			targetBox,
			refundAmountKopecks: zozppRefundBig,
			operatorId: input.operatorId ?? null,
			reasonText,
		});

		const refundPaymentId = await insertPaymentAndFiscalReceiptInTx(tx, {
			orgId,
			clinicId: abonement.sellingClinicId,
			patientId: abonement.patientId,
			parentPaymentId: abonement.purchasePaymentId,
			amountKopecks: -zozppRefundBig,
			method: toDbPaymentMethod(refundMethod),
			status: "refunded",
			clientMutationId: `ab_refund:${abonement.id}`,
			note: reasonText,
			receiptClientMutationId: "ab_refund_receipt:{paymentId}",
			receiptType: "income_return",
			receiptPayloadJson: buildRefundFiscalPayload({
				netCashRefundKopecks: zozpp.netCashRefundKopecks,
				title: abonement.title,
				sellingLegalInn: abonement.sellingLegalInn,
			}),
		});

		if (zozpp.bonusPointsToClawback > 0 && balRow) {
			await clawbackBonusOnRefundInTx(tx, {
				orgId,
				patientId: abonement.patientId,
				abonementId: abonement.id,
				refundPaymentId,
				pendingPts: bonusState.pendingPts,
				activePts: bonusState.activePts,
				bonusPointsToClawback: zozpp.bonusPointsToClawback,
				bonusClawbackPolicy: input.bonusClawbackPolicy,
				netCashRefundKopecks: zozpp.netCashRefundKopecks,
				createdById: createdById ?? null,
			});
		}

		await tx
			.update(patientAbonements)
			.set({
				status: "refunded",
				remainingUnits: 0,
				refundedKopecks: zozppRefundBig,
				refundPaymentId,
				updatedAt: new Date(),
			})
			.where(eq(patientAbonements.id, abonement.id));

		return {
			abonementId: abonement.id,
			status: "refunded",
			cashBoxId: targetBox.id,
			cashBoxType: targetBox.type,
			refundPaymentId,
			...zozpp,
		};
	};

	return externalTx ? run(externalTx) : withTenantWriteCtx(orgId, run);
}

/**
 * Reverses active abonement usages if a linked appointment/visit is cancelled or marked no_show.
 * Restores units, creates clearing reversal if applicable, and logs payroll clawback if period closed.
 */
export async function reverseAbonementUsageOnVisitCancel(
	tx: TenantDb,
	orgId: string,
	params: AbonementUsageReversalParams,
): Promise<number> {
	const activeUsages = await findActiveUsagesForCancelInTx(tx, orgId, params);
	if (activeUsages.length === 0) return 0;

	let reversedCount = 0;
	for (const usage of activeUsages) {
		const [abonement] = await tx
			.select()
			.from(patientAbonements)
			.where(
				and(
					eq(patientAbonements.id, usage.abonementId),
					eq(patientAbonements.organizationId, orgId),
				),
			)
			.orderBy(asc(patientAbonements.id))
			.for("update")
			.limit(1);

		await tx
			.update(patientAbonementUsages)
			.set({
				isReversed: true,
				reversedAt: new Date(),
				reversedReason: params.reason ?? "visit_cancelled_or_no_show",
			})
			.where(eq(patientAbonementUsages.id, usage.id));

		if (abonement && abonement.status !== "refunded") {
			const restoredUnits = Math.min(
				abonement.totalUnits,
				abonement.remainingUnits + usage.unitsDeducted,
			);
			await tx
				.update(patientAbonements)
				.set({
					remainingUnits: restoredUnits,
					status: restoredUnits > 0 ? "active" : abonement.status,
					updatedAt: new Date(),
				})
				.where(eq(patientAbonements.id, abonement.id));
		}

		if (usage.clearingEntryId) {
			await tx
				.update(interBranchClearingEntries)
				.set({ status: "reversed" })
				.where(
					and(
						eq(interBranchClearingEntries.id, usage.clearingEntryId),
						eq(interBranchClearingEntries.organizationId, orgId),
					),
				);
		}

		if (abonement?.purchasePaymentId && usage.doctorUserId) {
			const tz = resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx));
			const redeemedMonth = formatDateKeyInTimeZone(usage.redeemedAt, tz).slice(0, 7);
			const currentMonth = formatDateKeyInTimeZone(new Date(), tz).slice(0, 7);
			if (redeemedMonth !== currentMonth) {
				await insertPayrollClawbackAdjustmentInTx(tx, {
					orgId,
					doctorId: usage.doctorUserId,
					originalPaymentId: abonement.purchasePaymentId,
					sourcePeriodMonth: redeemedMonth,
					targetPeriodMonth: currentMonth,
					amountKopecks: BigInt(usage.allocatedRevenueKopecks),
					reason: `Сторно списания абонемента (${params.reason ?? "отмена визита"})`,
				});
			}
		}

		if (usage.visitId) {
			abonementLogger.info(
				{ orgId, usageId: usage.id, visitId: usage.visitId },
				"[reverseAbonementUsageOnVisitCancel] Restored abonement unit on visit cancellation",
			);
		}

		reversedCount += 1;
	}

	return reversedCount;
}
