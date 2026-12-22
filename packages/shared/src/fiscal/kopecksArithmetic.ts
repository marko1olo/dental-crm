/**
 * Statutory Kopeck-Exact Arithmetic & Multi-Tender Split Calculator (54-FZ / FFD 1.2).
 * Eliminates IEEE-754 floating point drift and ensures zero-loss penny-accurate balancing.
 */

import { z } from "zod";
import type { Ffd12VatRate } from "./ffd12Types.js";
import {
	type Kopecks,
	assertIntegerKopecks,
	toExactKopecks,
	kopecksAdd,
	kopecksSub,
	kopecksMul,
	kopecksDiv,
	kopecksToNumericString,
	kopecksToRubles,
	parseKopecks,
	rublesToKopecks,
} from "../money.js";

export {
	type Kopecks,
	assertIntegerKopecks,
	toExactKopecks,
	kopecksAdd,
	kopecksSub,
	kopecksMul,
	kopecksDiv,
	kopecksToNumericString,
	kopecksToRubles,
	parseKopecks,
	rublesToKopecks,
};

/**
 * Canonical re-exports mapping legacy names directly to @dental/shared/src/money.ts SSOT.
 * Eliminates duplicate math logic per Mandate 8s and 8bm.
 */
export const rubToKopecks = rublesToKopecks;
export const kopecksToRub = kopecksToRubles;

/**
 * Banker's Rounding (Round Half to Even) to eliminate cumulative rounding bias.
 * Standard round-to-even algorithm per IEEE-754 and statutory financial arithmetic.
 */
export function roundHalfEven(value: number): number {
	if (!Number.isFinite(value)) {
		throw new Error("Значение для округления должно быть конечным числом.");
	}
	const floor = Math.floor(value);
	const diff = value - floor;
	// Handle floating point precision near exact .5
	if (Math.abs(diff - 0.5) < 1e-9) {
		return floor % 2 === 0 ? floor : floor + 1;
	}
	return Math.round(value);
}

// kopecksToNumericString is canonical in money.ts and re-exported via @dental/shared from money.
export { kopecksToNumericString as formatKopecksToRubString } from "../money.js";

export interface MultiTenderSplitInput {
	readonly cashRub?: number | undefined;
	readonly cardRub?: number | undefined;
	readonly sbpRub?: number | undefined;
	readonly advanceOffsetRub?: number | undefined;
	readonly creditPostpaymentRub?: number | undefined;
	readonly certificateRub?: number | undefined;
}

export interface MultiTenderSplitAllocation {
	readonly cashKopecks: Kopecks;
	readonly cashRub: number;
	readonly cardKopecks: Kopecks;
	readonly cardRub: number;
	readonly sbpKopecks: Kopecks;
	readonly sbpRub: number;
	readonly advanceOffsetKopecks: Kopecks;
	readonly advanceOffsetRub: number;
	readonly creditPostpaymentKopecks: Kopecks;
	readonly creditPostpaymentRub: number;
	readonly certificateKopecks: Kopecks;
	readonly certificateRub: number;
	readonly totalElectronicKopecks: Kopecks;
	readonly totalElectronicRub: number;
	readonly totalPaymentsKopecks: Kopecks;
	readonly totalPaymentsRub: number;
	readonly allocatedKopecks: Kopecks;
	readonly remainingKopecks: Kopecks;
	readonly isFullyAllocated: boolean;
	readonly isOverallocated: boolean;
}

/**
 * Calculates multi-tender payment breakdown with strict kopeck integrity.
 */
export function calculateMultiTenderAllocation(
	totalReceiptKopecks: number,
	splits: MultiTenderSplitInput,
): MultiTenderSplitAllocation {
	const cashKopecks = splits.cashRub !== undefined ? Math.max(0, rubToKopecks(splits.cashRub)) : toExactKopecks(0);
	const cardKopecks = splits.cardRub !== undefined ? Math.max(0, rubToKopecks(splits.cardRub)) : toExactKopecks(0);
	const sbpKopecks = splits.sbpRub !== undefined ? Math.max(0, rubToKopecks(splits.sbpRub)) : toExactKopecks(0);
	const advanceOffsetKopecks =
		splits.advanceOffsetRub !== undefined ? Math.max(0, rubToKopecks(splits.advanceOffsetRub)) : toExactKopecks(0);
	const creditPostpaymentKopecks =
		splits.creditPostpaymentRub !== undefined ? Math.max(0, rubToKopecks(splits.creditPostpaymentRub)) : toExactKopecks(0);
	const certificateKopecks =
		splits.certificateRub !== undefined ? Math.max(0, rubToKopecks(splits.certificateRub)) : toExactKopecks(0);

	// In 54-FZ FFD 1.2: Tag 1081 combines Card + SBP/QR electronic tenders
	const totalElectronicKopecks = kopecksAdd(cardKopecks, sbpKopecks);

	// Certificate is treated as advance offset / counter-provision under 54-FZ
	const totalAdvanceOffsetKopecks = kopecksAdd(advanceOffsetKopecks, certificateKopecks);

	const allocatedKopecks = toExactKopecks(
		cashKopecks +
		totalElectronicKopecks +
		totalAdvanceOffsetKopecks +
		creditPostpaymentKopecks,
	);

	const remainingKopecks = toExactKopecks(Math.round(totalReceiptKopecks) - allocatedKopecks);

	return {
		cashKopecks,
		cashRub: kopecksToRub(cashKopecks),
		cardKopecks,
		cardRub: kopecksToRub(cardKopecks),
		sbpKopecks,
		sbpRub: kopecksToRub(sbpKopecks),
		advanceOffsetKopecks: totalAdvanceOffsetKopecks,
		advanceOffsetRub: kopecksToRub(totalAdvanceOffsetKopecks),
		creditPostpaymentKopecks,
		creditPostpaymentRub: kopecksToRub(creditPostpaymentKopecks),
		certificateKopecks,
		certificateRub: kopecksToRub(certificateKopecks),
		totalElectronicKopecks,
		totalElectronicRub: kopecksToRub(totalElectronicKopecks),
		totalPaymentsKopecks: allocatedKopecks,
		totalPaymentsRub: kopecksToRub(allocatedKopecks),
		allocatedKopecks,
		remainingKopecks,
		isFullyAllocated: allocatedKopecks === totalReceiptKopecks,
		isOverallocated: allocatedKopecks > totalReceiptKopecks,
	};
}

/**
 * Calculates advance deposit offset when patient pays an invoice using previous deposit.
 */
export function calculateAdvanceDepositOffset(params: {
	invoiceTotalKopecks: number;
	availableDepositKopecks: number;
}): {
	advanceOffsetKopecks: Kopecks;
	remainingDueKopecks: Kopecks;
	advanceOffsetRub: number;
	remainingDueRub: number;
	isFullyCoveredByDeposit: boolean;
} {
	const advanceOffsetKopecks = toExactKopecks(Math.min(
		Math.max(0, Math.round(params.invoiceTotalKopecks)),
		Math.max(0, Math.round(params.availableDepositKopecks)),
	));
	const remainingDueKopecks = toExactKopecks(Math.max(0, Math.round(params.invoiceTotalKopecks) - advanceOffsetKopecks));

	return {
		advanceOffsetKopecks,
		remainingDueKopecks,
		advanceOffsetRub: kopecksToRub(advanceOffsetKopecks),
		remainingDueRub: kopecksToRub(remainingDueKopecks),
		isFullyCoveredByDeposit: remainingDueKopecks === 0,
	};
}

/**
 * Proportional discount distributor using the Hamilton / Hare-Niemeyer Largest Remainder Method.
 * Guarantees that the sum of line item discounts EXACTLY equals the total discount in kopecks.
 */
export function distributeDiscountProportionally(
	items: readonly { readonly priceKopecks: number; readonly quantity: number }[],
	totalDiscountKopecks: number,
): Kopecks[] {
	if (!items.length || totalDiscountKopecks <= 0) {
		return items.map(() => toExactKopecks(0));
	}

	const itemGrossBig = items.map((i) => {
		const rawQty = i.quantity || 1;
		const price = Math.max(0, Math.round(i.priceKopecks || 0));
		if (Number.isInteger(rawQty) && rawQty >= 0) {
			return BigInt(price) * BigInt(rawQty);
		}
		return BigInt(Math.max(0, Math.round(price * rawQty)));
	});
	const totalGross = itemGrossBig.reduce((sum, amt) => sum + amt, 0n);

	const safeDiscountBig = BigInt(Math.max(0, Math.round(totalDiscountKopecks)));

	if (totalGross <= 0n || safeDiscountBig >= totalGross) {
		// 100% discount or zero gross
		return itemGrossBig.map((amt) => toExactKopecks(Number(amt)));
	}

	// Step 1: exact integer quotient and remainder (Hamilton / Hare-Niemeyer, zero float drift)
	const floorDiscounts: bigint[] = [];
	const indexedRemainders: { index: number; remainder: bigint; gross: bigint }[] = [];
	let allocatedSoFar = 0n;
	for (let idx = 0; idx < itemGrossBig.length; idx++) {
		const gross = itemGrossBig[idx] ?? 0n;
		const numerator = gross * safeDiscountBig;
		const floorVal = numerator / totalGross;
		const remVal = numerator % totalGross;
		floorDiscounts.push(floorVal);
		allocatedSoFar += floorVal;
		indexedRemainders.push({ index: idx, remainder: remVal, gross });
	}
	let remainderKopecks = safeDiscountBig - allocatedSoFar;

	// Step 2: rank items by exact integer remainder descending (tie-breaker: highest gross item, then index)
	indexedRemainders.sort((a, b) => {
		if (b.remainder !== a.remainder) return b.remainder > a.remainder ? 1 : -1;
		if (b.gross !== a.gross) return b.gross > a.gross ? 1 : -1;
		return a.index - b.index;
	});

	// Step 3: distribute remaining pennies to highest exact remainders
	const finalDiscounts = [...floorDiscounts];
	for (let i = 0; i < indexedRemainders.length && remainderKopecks > 0n; i++) {
		const targetIndex = indexedRemainders[i]?.index;
		if (targetIndex !== undefined) {
			const currentDiscount = finalDiscounts[targetIndex] ?? 0n;
			const maxPossibleDiscount = itemGrossBig[targetIndex] ?? 0n;
			if (currentDiscount < maxPossibleDiscount) {
				finalDiscounts[targetIndex] = currentDiscount + 1n;
				remainderKopecks -= 1n;
			}
		}
	}

	return finalDiscounts.map((d) => toExactKopecks(Number(d)));
}

export const calculateHamiltonProportionalSplit = distributeDiscountProportionally;

/**
 * Calculates statutory VAT amount in kopecks for included VAT.
 */
export function calculateVatKopecks(amountKopecks: number, vatRate: Ffd12VatRate): Kopecks {
	const amount = BigInt(Math.trunc(amountKopecks));
	const roundHalfUp = (num: bigint, den: bigint): Kopecks => {
		const sign = num < 0n ? -1n : 1n;
		const absNum = num < 0n ? -num : num;
		return toExactKopecks(Number(sign * ((absNum + den / 2n) / den)));
	};
	switch (vatRate) {
		case "vat_22":
		case "vat_22_122":
			return roundHalfUp(amount * 22n, 122n);
		case "vat_20":
		case "vat_20_120":
			return roundHalfUp(amount * 20n, 120n);
		case "vat_10":
		case "vat_10_110":
			return roundHalfUp(amount * 10n, 110n);
		case "vat_7":
		case "vat_7_107":
			return roundHalfUp(amount * 7n, 107n);
		case "vat_5":
		case "vat_5_105":
			return roundHalfUp(amount * 5n, 105n);
		case "vat_0":
		case "vat_none":
		default:
			return toExactKopecks(0);
	}
}

export interface OriginalPaymentTenders {
	readonly cashKopecks: number;
	readonly cardKopecks: number;
	readonly sbpKopecks: number;
	readonly advanceOffsetKopecks: number;
	readonly totalPaidKopecks?: number | undefined;
}

export interface ProportionalRefundAllocation {
	readonly refundCashKopecks: Kopecks;
	readonly refundCardKopecks: Kopecks;
	readonly refundSbpKopecks: Kopecks;
	readonly refundAdvanceOffsetKopecks: Kopecks;
	readonly refundElectronicKopecks: Kopecks;
	readonly totalRefundKopecks: Kopecks;
	readonly refundCashRub: number;
	readonly refundCardRub: number;
	readonly refundSbpRub: number;
	readonly refundAdvanceOffsetRub: number;
	readonly refundElectronicRub: number;
	readonly totalRefundRub: number;
	readonly isFullRefund: boolean;
	readonly isPartialRefund: boolean;
}

/**
 * Calculates zero-loss proportional refund breakdown across multiple payment tenders (54-FZ).
 * Uses Hamilton / Hare-Niemeyer Largest Remainder method to eliminate fractional kopeck drift.
 * Handles split payments (Cash + SBP QR + Card + Advance/Deposit).
 */
export function calculateProportionalMultiTenderRefund(
	originalTenders: OriginalPaymentTenders,
	requestedRefundKopecks: number,
): ProportionalRefundAllocation {
	const origCash = Math.max(0, Math.round(originalTenders.cashKopecks || 0));
	const origCard = Math.max(0, Math.round(originalTenders.cardKopecks || 0));
	const origSbp = Math.max(0, Math.round(originalTenders.sbpKopecks || 0));
	const origAdvance = Math.max(0, Math.round(originalTenders.advanceOffsetKopecks || 0));

	const totalOriginalPaid =
		originalTenders.totalPaidKopecks !== undefined && originalTenders.totalPaidKopecks > 0
			? Math.round(originalTenders.totalPaidKopecks)
			: origCash + origCard + origSbp + origAdvance;

	const targetRefund = Math.min(Math.max(0, Math.round(requestedRefundKopecks)), totalOriginalPaid);

	if (targetRefund <= 0 || totalOriginalPaid <= 0) {
		const zero = toExactKopecks(0);
		return {
			refundCashKopecks: zero,
			refundCardKopecks: zero,
			refundSbpKopecks: zero,
			refundAdvanceOffsetKopecks: zero,
			refundElectronicKopecks: zero,
			totalRefundKopecks: zero,
			refundCashRub: 0,
			refundCardRub: 0,
			refundSbpRub: 0,
			refundAdvanceOffsetRub: 0,
			refundElectronicRub: 0,
			totalRefundRub: 0,
			isFullRefund: false,
			isPartialRefund: false,
		};
	}

	if (targetRefund === totalOriginalPaid) {
		const totalElectronicKop = toExactKopecks(origCard + origSbp);
		const cashKop = toExactKopecks(origCash);
		const cardKop = toExactKopecks(origCard);
		const sbpKop = toExactKopecks(origSbp);
		const advKop = toExactKopecks(origAdvance);
		const totalKop = toExactKopecks(totalOriginalPaid);
		return {
			refundCashKopecks: cashKop,
			refundCardKopecks: cardKop,
			refundSbpKopecks: sbpKop,
			refundAdvanceOffsetKopecks: advKop,
			refundElectronicKopecks: totalElectronicKop,
			totalRefundKopecks: totalKop,
			refundCashRub: kopecksToRub(cashKop),
			refundCardRub: kopecksToRub(cardKop),
			refundSbpRub: kopecksToRub(sbpKop),
			refundAdvanceOffsetRub: kopecksToRub(advKop),
			refundElectronicRub: kopecksToRub(totalElectronicKop),
			totalRefundRub: kopecksToRub(totalKop),
			isFullRefund: true,
			isPartialRefund: false,
		};
	}

	// Partial refund: exact BigInt Hamilton / Hare-Niemeyer Largest Remainder method (zero float drift)
	const originalBuckets = [origCash, origCard, origSbp, origAdvance].map((b) => BigInt(b));
	const totalPaidBig = BigInt(totalOriginalPaid);
	const targetRefundBig = BigInt(targetRefund);
	const floorShares: bigint[] = [];
	const remainders: { index: number; remainder: bigint; bucket: bigint }[] = [];
	let allocatedFloorSum = 0n;
	for (let idx = 0; idx < originalBuckets.length; idx++) {
		const bucket = originalBuckets[idx] ?? 0n;
		const numerator = bucket * targetRefundBig;
		const q = numerator / totalPaidBig;
		const r = numerator % totalPaidBig;
		floorShares.push(q);
		allocatedFloorSum += q;
		remainders.push({ index: idx, remainder: r, bucket });
	}
	let remainderKopecks = targetRefundBig - allocatedFloorSum;

	remainders.sort((a, b) => {
		if (b.remainder !== a.remainder) return b.remainder > a.remainder ? 1 : -1;
		if (b.bucket !== a.bucket) return b.bucket > a.bucket ? 1 : -1;
		return a.index - b.index;
	});

	const finalAllocations = [...floorShares];
	for (let i = 0; i < remainders.length && remainderKopecks > 0n; i++) {
		const idx = remainders[i]?.index;
		if (idx !== undefined) {
			const maxPossible = originalBuckets[idx] ?? 0n;
			const current = finalAllocations[idx] ?? 0n;
			if (current < maxPossible) {
				finalAllocations[idx] = current + 1n;
				remainderKopecks -= 1n;
			}
		}
	}

	const refundCashKopecks = toExactKopecks(Number(finalAllocations[0] ?? 0n));
	const refundCardKopecks = toExactKopecks(Number(finalAllocations[1] ?? 0n));
	const refundSbpKopecks = toExactKopecks(Number(finalAllocations[2] ?? 0n));
	const refundAdvanceOffsetKopecks = toExactKopecks(Number(finalAllocations[3] ?? 0n));
	const refundElectronicKopecks = kopecksAdd(refundCardKopecks, refundSbpKopecks);
	const totalRefundKopecks = toExactKopecks(
		refundCashKopecks + refundElectronicKopecks + refundAdvanceOffsetKopecks,
	);

	return {
		refundCashKopecks,
		refundCardKopecks,
		refundSbpKopecks,
		refundAdvanceOffsetKopecks,
		refundElectronicKopecks,
		totalRefundKopecks,
		refundCashRub: kopecksToRub(refundCashKopecks),
		refundCardRub: kopecksToRub(refundCardKopecks),
		refundSbpRub: kopecksToRub(refundSbpKopecks),
		refundAdvanceOffsetRub: kopecksToRub(refundAdvanceOffsetKopecks),
		refundElectronicRub: kopecksToRub(refundElectronicKopecks),
		totalRefundRub: kopecksToRub(totalRefundKopecks),
		isFullRefund: totalRefundKopecks === totalOriginalPaid,
		isPartialRefund: totalRefundKopecks > 0 && totalRefundKopecks < totalOriginalPaid,
	};
}
