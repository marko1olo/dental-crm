import { kopecksToNumericString } from "@dental/shared";
import { and, asc, eq, sql } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import { bonusTransactions, patientBonusBalances } from "../../../db/schema.js";
import {
	computePendingBonusUnlockAmount,
	computeZoZppBonusClawbackSplit,
} from "./abonement.pure.js";

export async function lockPendingBonusOnPurchaseInTx(
	tx: TenantDb,
	params: {
		orgId: string;
		patientId: string;
		abonementId: string;
		purchasePaymentId: string | null;
		earnedBonusPoints: number;
		title: string;
		createdById?: string | null | undefined;
	},
): Promise<void> {
	const {
		orgId,
		patientId,
		abonementId,
		purchasePaymentId,
		earnedBonusPoints,
		title,
		createdById,
	} = params;

	await tx
		.insert(patientBonusBalances)
		.values({
			organizationId: orgId,
			patientId,
			activePoints: "0.00",
			pendingPoints: String(earnedBonusPoints),
			lifetimeEarnedPoints: String(earnedBonusPoints),
		})
		.onConflictDoUpdate({
			target: [patientBonusBalances.organizationId, patientBonusBalances.patientId],
			set: {
				pendingPoints: sql`${patientBonusBalances.pendingPoints} + ${String(earnedBonusPoints)}::numeric`,
				lifetimeEarnedPoints: sql`${patientBonusBalances.lifetimeEarnedPoints} + ${String(earnedBonusPoints)}::numeric`,
				updatedAt: new Date(),
			},
		});

	const [bal] = await tx
		.select({ activePoints: patientBonusBalances.activePoints })
		.from(patientBonusBalances)
		.where(
			and(
				eq(patientBonusBalances.organizationId, orgId),
				eq(patientBonusBalances.patientId, patientId),
			),
		)
		.limit(1);

	await tx.insert(bonusTransactions).values({
		organizationId: orgId,
		patientId,
		relatedPaymentId: purchasePaymentId,
		clientMutationId: `ab_bonus_pending:${abonementId}`,
		type: "abonement_pending",
		amountPoints: String(earnedBonusPoints),
		balanceAfterPoints: bal?.activePoints ?? "0.00",
		unspentPoints: String(earnedBonusPoints),
		description: `Отложенные баллы за абонемент «${title}» (разблокируются при прохождении визитов)`,
		createdById: createdById ?? null,
	});
}

export async function unlockProportionalBonusOnRedeemInTx(
	tx: TenantDb,
	params: {
		orgId: string;
		patientId: string;
		usageId: string;
		abonementTitle: string;
		earnedBonusPoints: bigint;
		totalUnits: number;
		unitsToDeduct: number;
		newRemainingUnits: number;
		createdById?: string | null | undefined;
	},
): Promise<void> {
	const {
		orgId,
		patientId,
		usageId,
		abonementTitle,
		earnedBonusPoints,
		totalUnits,
		unitsToDeduct,
		newRemainingUnits,
		createdById,
	} = params;
	if (earnedBonusPoints <= 0n || totalUnits <= 0) return;

	const [balRow] = await tx
		.select({
			activePoints: patientBonusBalances.activePoints,
			pendingPoints: patientBonusBalances.pendingPoints,
		})
		.from(patientBonusBalances)
		.where(
			and(
				eq(patientBonusBalances.organizationId, orgId),
				eq(patientBonusBalances.patientId, patientId),
			),
		)
		.orderBy(asc(patientBonusBalances.id))
		.for("update")
		.limit(1);

	if (!balRow) return;

	const { unlockAmount, nextActiveBalance } = computePendingBonusUnlockAmount({
		earnedBonusPoints,
		totalUnits,
		unitsToDeduct,
		newRemainingUnits,
		currentPendingRaw: balRow.pendingPoints,
		currentActiveRaw: balRow.activePoints,
	});
	if (unlockAmount <= 0) return;

	await tx
		.update(patientBonusBalances)
		.set({
			pendingPoints: sql`GREATEST(0, ${patientBonusBalances.pendingPoints} - ${String(unlockAmount)}::numeric)`,
			activePoints: sql`${patientBonusBalances.activePoints} + ${String(unlockAmount)}::numeric`,
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(patientBonusBalances.organizationId, orgId),
				eq(patientBonusBalances.patientId, patientId),
			),
		);

	await tx.insert(bonusTransactions).values({
		organizationId: orgId,
		patientId,
		clientMutationId: `ab_bonus_unlock:${usageId}`,
		type: "abonement_unlock",
		amountPoints: String(unlockAmount),
		balanceAfterPoints: String(nextActiveBalance),
		unspentPoints: String(unlockAmount),
		description: `Разблокировка баллов после списания визита по абонементу «${abonementTitle}»`,
		createdById: createdById ?? null,
	});
}

export async function readBonusBalanceForUpdateInTx(
	tx: TenantDb,
	orgId: string,
	patientId: string,
): Promise<{ activePoints: string | null; pendingPoints: string | null } | null> {
	const [balRow] = await tx
		.select({
			activePoints: patientBonusBalances.activePoints,
			pendingPoints: patientBonusBalances.pendingPoints,
		})
		.from(patientBonusBalances)
		.where(
			and(
				eq(patientBonusBalances.organizationId, orgId),
				eq(patientBonusBalances.patientId, patientId),
			),
		)
		.orderBy(asc(patientBonusBalances.id))
		.for("update")
		.limit(1);
	return balRow ?? null;
}

export async function clawbackBonusOnRefundInTx(
	tx: TenantDb,
	params: {
		orgId: string;
		patientId: string;
		abonementId: string;
		refundPaymentId: string | null;
		pendingPts: number;
		activePts: number;
		bonusPointsToClawback: number;
		bonusClawbackPolicy: string;
		netCashRefundKopecks: number;
		createdById?: string | null | undefined;
	},
): Promise<void> {
	const {
		orgId,
		patientId,
		abonementId,
		refundPaymentId,
		pendingPts,
		activePts,
		bonusPointsToClawback,
		bonusClawbackPolicy,
		netCashRefundKopecks,
		createdById,
	} = params;

	const { nextPendingPts, nextActivePts } = computeZoZppBonusClawbackSplit({
		pendingPts,
		activePts,
		bonusPointsToClawback,
		bonusClawbackPolicy,
	});

	await tx
		.update(patientBonusBalances)
		.set({
			pendingPoints: String(nextPendingPts),
			activePoints: String(nextActivePts),
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(patientBonusBalances.organizationId, orgId),
				eq(patientBonusBalances.patientId, patientId),
			),
		);

	await tx.insert(bonusTransactions).values({
		organizationId: orgId,
		patientId,
		relatedPaymentId: refundPaymentId,
		clientMutationId: `ab_bonus_clawback:${abonementId}`,
		type: "refund_clawback",
		amountPoints: String(-bonusPointsToClawback),
		balanceAfterPoints: String(nextActivePts),
		unspentPoints: "0.00",
		description: `Аннулирование начисленных баллов при возврате абонемента по ст. 32 ЗоЗПП (${kopecksToNumericString(netCashRefundKopecks)} ₽)`,
		createdById: createdById ?? null,
	});
}
