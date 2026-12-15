import { toSafeKopecksNumber } from "../../../lib/moneyBigint.js";
import {
	AbonementDomainError,
	type AbonementStatusFilter,
	type CashBoxRow,
	type DbPaymentMethod,
} from "./abonement.types.js";

const NON_CASH_PAYMENT_METHODS = new Set(["card", "sbp", "online", "bank_transfer"]);

export function isNonCashPaymentMethod(method: string): boolean {
	return NON_CASH_PAYMENT_METHODS.has(method);
}

export function resolvePreferredCashBoxTypes(method: string): readonly string[] {
	if (method === "bank_transfer") {
		return ["account", "cashless"];
	}
	if (isNonCashPaymentMethod(method)) {
		return ["cashless", "account"];
	}
	return ["main"];
}

export function assertCashBoxAllowedForMethod(box: CashBoxRow, method: string): void {
	const isNonCash = isNonCashPaymentMethod(method);
	if (
		isNonCash &&
		(box.type === "main" ||
			(!box.isCashless &&
				box.type !== "cashless" &&
				box.type !== "sbp" &&
				box.type !== "account"))
	) {
		throw new AbonementDomainError(
			400,
			"InvalidCashboxForRefundMethod",
			"Безналичная операция не может проводиться через наличную кассу main",
			{ cashBoxId: box.id, cashBoxType: box.type, method },
		);
	}
}

export function toDbPaymentMethod(method: string): DbPaymentMethod {
	if (method === "sbp" || method === "online") {
		return "online";
	}
	if (method === "cash") {
		return "cash";
	}
	if (method === "bank_transfer") {
		return "bank_transfer";
	}
	return "card";
}

export function parseAbonementStatusFilter(
	raw: string | undefined,
): AbonementStatusFilter | null {
	if (
		raw === "active" ||
		raw === "exhausted" ||
		raw === "expired" ||
		raw === "refunded"
	) {
		return raw;
	}
	return null;
}

export function computeRedeemedRevenueAllocation(params: {
	remainingUnitsBefore: number;
	unitsToDeduct: number;
	unitAllocatedKopecks: bigint;
	lastUnitAllocatedKopecks: bigint;
}): {
	newRemainingUnits: number;
	allocatedBig: bigint;
	allocatedRevenueKopecks: number;
	nextStatus: "active" | "exhausted";
} {
	const {
		remainingUnitsBefore,
		unitsToDeduct,
		unitAllocatedKopecks,
		lastUnitAllocatedKopecks,
	} = params;
	const newRemainingUnits = remainingUnitsBefore - unitsToDeduct;
	let allocatedBig = 0n;
	if (newRemainingUnits === 0 && unitsToDeduct > 0) {
		allocatedBig =
			BigInt(unitsToDeduct - 1) * unitAllocatedKopecks + lastUnitAllocatedKopecks;
	} else {
		allocatedBig = BigInt(unitsToDeduct) * unitAllocatedKopecks;
	}
	return {
		newRemainingUnits,
		allocatedBig,
		allocatedRevenueKopecks: toSafeKopecksNumber(allocatedBig),
		nextStatus: newRemainingUnits === 0 ? "exhausted" : "active",
	};
}

export function computePendingBonusUnlockAmount(params: {
	earnedBonusPoints: bigint;
	totalUnits: number;
	unitsToDeduct: number;
	newRemainingUnits: number;
	currentPendingRaw: string | number | null | undefined;
	currentActiveRaw: string | number | null | undefined;
}): {
	unlockAmount: number;
	nextActiveBalance: number;
} {
	const {
		earnedBonusPoints,
		totalUnits,
		unitsToDeduct,
		newRemainingUnits,
		currentPendingRaw,
		currentActiveRaw,
	} = params;
	if (earnedBonusPoints <= 0n || totalUnits <= 0) {
		return { unlockAmount: 0, nextActiveBalance: Number(currentActiveRaw ?? 0) };
	}
	const unlockBig =
		newRemainingUnits === 0
			? undefined
			: (earnedBonusPoints * BigInt(unitsToDeduct)) / BigInt(totalUnits);
	const pendingVal = Number(currentPendingRaw ?? 0);
	const unlockAmount = Math.min(
		pendingVal,
		unlockBig === undefined ? pendingVal : Number(unlockBig),
	);
	const activeVal = Number(currentActiveRaw ?? 0);
	return {
		unlockAmount,
		nextActiveBalance: activeVal + Math.max(0, unlockAmount),
	};
}

export function computeRefundBonusState(params: {
	pendingPointsRaw: string | number | null | undefined;
	activePointsRaw: string | number | null | undefined;
	earnedBonusPoints: bigint;
}): {
	pendingPts: number;
	activePts: number;
	earnedBonusPts: number;
	spentEarnedBonusPoints: number;
} {
	const pendingPts = Math.max(0, Math.floor(Number(params.pendingPointsRaw ?? 0)));
	const activePts = Math.max(0, Math.floor(Number(params.activePointsRaw ?? 0)));
	const earnedBonusPts = toSafeKopecksNumber(params.earnedBonusPoints);
	const unlockedOrRemainingEarned = Math.min(earnedBonusPts, pendingPts + activePts);
	const spentEarnedBonusPoints = Math.max(0, earnedBonusPts - unlockedOrRemainingEarned);
	return {
		pendingPts,
		activePts,
		earnedBonusPts,
		spentEarnedBonusPoints,
	};
}

export function computeZoZppBonusClawbackSplit(params: {
	pendingPts: number;
	activePts: number;
	bonusPointsToClawback: number;
	bonusClawbackPolicy: string;
}): {
	nextPendingPts: number;
	nextActivePts: number;
} {
	const { pendingPts, activePts, bonusPointsToClawback, bonusClawbackPolicy } = params;
	const takePending = Math.min(pendingPts, bonusPointsToClawback);
	const remainingClawback = bonusPointsToClawback - takePending;
	const takeActive = Math.min(activePts, remainingClawback);
	const debtPts = Math.max(0, remainingClawback - takeActive);
	const nextActivePts =
		bonusClawbackPolicy === "bonus_debt_only"
			? activePts - takeActive - debtPts
			: activePts - takeActive;
	return {
		nextPendingPts: pendingPts - takePending,
		nextActivePts,
	};
}

export function buildSaleFiscalPayload(params: {
	purchasePriceKopecks: number;
	title: string;
	sellingLegalInn: string;
}): Record<string, unknown> {
	return {
		tag1214Method: "advance",
		tag1199Vat: "vat_none",
		amountKopecks: params.purchasePriceKopecks,
		itemTitle: `Аванс по абонементу: ${params.title}`,
		sellingLegalInn: params.sellingLegalInn,
	};
}

export function buildRedeemOffsetFiscalPayload(params: {
	allocatedRevenueKopecks: number;
	title: string;
	redeemingLegalInn: string;
}): Record<string, unknown> {
	return {
		tag1214Method: "full_payment",
		tag1215AdvanceOffsetKopecks: params.allocatedRevenueKopecks,
		tag1199Vat: "vat_none",
		itemTitle: `Зачёт аванса по абонементу: ${params.title}`,
		redeemingLegalInn: params.redeemingLegalInn,
	};
}

export function buildRefundFiscalPayload(params: {
	netCashRefundKopecks: number;
	title: string;
	sellingLegalInn: string;
}): Record<string, unknown> {
	return {
		tag1214Method: "full_payment",
		tag1199Vat: "vat_none",
		amountKopecks: params.netCashRefundKopecks,
		itemTitle: `Возврат за неиспользованный остаток абонемента: ${params.title}`,
		sellingLegalInn: params.sellingLegalInn,
	};
}
