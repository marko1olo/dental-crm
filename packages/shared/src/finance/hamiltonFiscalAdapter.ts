/**
 * hamiltonFiscalAdapter.ts — Единый FFD 1.2 / КНД 1151156 адаптер поверх
 * канонического BigInt-ядра `hamiltonAllocator.ts` (Zero Duplicate Math, 2FP).
 */

import { FFD12_TAG_1199_VAT_CODES, type Ffd12VatRate } from "../fiscal/ffd12Types.js";
import type {
	FiscalCategory,
	MixedReceiptAllocatedLineResult,
} from "../fiscal/mixedVatContracts.js";
import {
	allocateBigIntTenderMatrix,
	allocateHamiltonWeightsBigInt,
	allocatePartialRefundBigInt,
	computeVatExtractionBigInt,
	type Ffd12MixedReceiptSummaryBigInt,
	type MixedReceiptBigIntTenders,
	type RefundableLineStateBigInt,
	roundHalfUpBigIntExact,
	splitMixedVatReceiptBigInt,
} from "./hamiltonAllocator.js";

export type TenderRowBigInt = MixedReceiptBigIntTenders;

export interface HamiltonItemInputBigInt {
	readonly lineId: string;
	readonly invoiceItemId?: string | undefined;
	readonly serviceCatalogItemId?: string | undefined;
	readonly name: string;
	readonly fiscalCategory: FiscalCategory;
	readonly paymentSubject:
		| "commodity"
		| "job"
		| "service"
		| "payment"
		| "agency_fee"
		| "composite"
		| "other"
		| "excisable_goods_without_marking"
		| "excisable_goods_with_marking"
		| "goods_without_marking"
		| "goods_with_marking";
	readonly tag1212: number;
	readonly vatRate: Ffd12VatRate;
	readonly unitPriceKopecks: bigint;
	readonly quantity: number;
	readonly lineDiscountKopecks: bigint;
	readonly allowCheckDiscount: boolean;
	readonly isMedicalTaxDeductible: boolean;
	readonly taxDeductionCode?: "01" | "02" | null | undefined;
	readonly markingCode?: string | null | undefined;
}

export interface AllocateMixedReceiptBigIntInput {
	readonly items: readonly HamiltonItemInputBigInt[];
	readonly globalDiscountKopecks: bigint;
	readonly loyaltyBonusKopecks: bigint;
	readonly tenders: TenderRowBigInt;
}

export interface AllocateMixedReceiptBigIntResult {
	readonly lines: readonly MixedReceiptAllocatedLineResult[];
	readonly totalGrossKopecks: bigint;
	readonly totalDiscountKopecks: bigint;
	readonly totalBonusKopecks: bigint;
	readonly totalNetKopecks: bigint;
	readonly totalVatKopecks: bigint;
	readonly tenders: TenderRowBigInt;
	readonly knd1151156MedicalBaseKopecks: bigint;
	readonly ffd12Summary: Ffd12MixedReceiptSummaryBigInt;
}

export const roundHalfUpBigInt = roundHalfUpBigIntExact;

export function computeExactVatBigInt(
	lineNetKopecks: bigint,
	vatRate: Ffd12VatRate,
): bigint {
	return computeVatExtractionBigInt(lineNetKopecks, vatRate, "half_up");
}

export function allocateHamiltonBigInt(
	totalPool: bigint,
	weights: readonly bigint[],
	eligibility?: readonly boolean[],
): bigint[] {
	return allocateHamiltonWeightsBigInt(totalPool, weights, {
		capToWeights: true,
		...(eligibility !== undefined ? { eligibility } : {}),
	});
}

export function allocateTenderMatrixBigInt(
	lineNets: readonly bigint[],
	totalTenders: TenderRowBigInt,
): TenderRowBigInt[] {
	return allocateBigIntTenderMatrix(lineNets, totalTenders);
}

function isNonMedicalDeductionCategory(
	isMedicalTaxDeductible: boolean,
	fiscalCategory: FiscalCategory,
): boolean {
	return (
		!isMedicalTaxDeductible ||
		fiscalCategory === "retail_goods" ||
		fiscalCategory === "marked_goods" ||
		fiscalCategory === "advance_deposit"
	);
}

export function allocateMixedReceiptBigInt(
	input: AllocateMixedReceiptBigIntInput,
): AllocateMixedReceiptBigIntResult {
	const bySyntheticId = new Map<string, HamiltonItemInputBigInt>();
	const syntheticItems = input.items.map((item, idx) => {
		const syntheticId = `${idx}::${item.lineId}`;
		bySyntheticId.set(syntheticId, item);
		return {
			lineNo: idx + 1,
			lineId: syntheticId,
			name: item.name,
			unitPriceKopecks: item.unitPriceKopecks,
			quantity: item.quantity,
			lineDiscountKopecks: item.lineDiscountKopecks,
			allowCheckDiscount: item.allowCheckDiscount,
			vatRate: item.vatRate,
			isMedicalArt149: item.vatRate === "vat_none",
		};
	});

	const core = splitMixedVatReceiptBigInt({
		items: syntheticItems,
		globalDiscountKopecks: input.globalDiscountKopecks,
		loyaltyBonusKopecks: input.loyaltyBonusKopecks,
		tenders: input.tenders,
		vatRounding: "half_up",
		splitIndivisibleQuantities: true,
	});

	let kndMedicalBase = 0n;
	const lines: MixedReceiptAllocatedLineResult[] = core.lines.map((line) => {
		const orig = bySyntheticId.get(line.sourceLineId);
		if (!orig) {
			throw new Error(`Missing source item for allocated line ${line.sourceLineId}`);
		}
		if (!isNonMedicalDeductionCategory(orig.isMedicalTaxDeductible, orig.fiscalCategory)) {
			kndMedicalBase += line.netKopecks;
		}
		const qtyNum = Number(line.quantity);
		return {
			sourceLineId: orig.lineId,
			...(orig.invoiceItemId !== undefined ? { invoiceItemId: orig.invoiceItemId } : {}),
			...(orig.serviceCatalogItemId !== undefined
				? { serviceCatalogItemId: orig.serviceCatalogItemId }
				: {}),
			name: orig.name,
			fiscalCategory: orig.fiscalCategory,
			paymentSubject: orig.paymentSubject,
			tag1212: orig.tag1212,
			vatRate: orig.vatRate,
			tag1199: FFD12_TAG_1199_VAT_CODES[orig.vatRate],
			quantity: qtyNum,
			quantityMilli: qtyNum * 1000,
			unitPriceKopecks: Number(line.unitPriceKopecks),
			lineGrossKopecks: Number(line.grossKopecks),
			lineDiscountKopecks: Number(line.lineDiscountKopecks + line.checkDiscountKopecks),
			lineBonusKopecks: Number(line.loyaltyBonusKopecks),
			lineNetKopecks: Number(line.netKopecks),
			vatAmountKopecks: Number(line.vatAmountKopecks),
			tenders: {
				cashKopecks: Number(line.tenders.cashKopecks),
				cardKopecks: Number(line.tenders.cardKopecks),
				sbpKopecks: Number(line.tenders.sbpKopecks),
				advanceKopecks: Number(line.tenders.advanceKopecks),
				creditKopecks: Number(line.tenders.creditKopecks),
			},
			isMedicalTaxDeductible: orig.isMedicalTaxDeductible,
			taxDeductionCode: orig.taxDeductionCode ?? null,
			markingCode: orig.markingCode ?? null,
		};
	});

	return {
		lines,
		totalGrossKopecks: core.totalGrossKopecks,
		totalDiscountKopecks: core.totalDiscountKopecks,
		totalBonusKopecks: core.totalBonusKopecks,
		totalNetKopecks: core.totalNetKopecks,
		totalVatKopecks: core.totalVatKopecks,
		tenders: core.tenders,
		knd1151156MedicalBaseKopecks: kndMedicalBase,
		ffd12Summary: core.ffd12Summary,
	};
}

export interface ExistingLineAllocationForRefund {
	readonly id: string;
	readonly itemName: string;
	readonly fiscalCategory: FiscalCategory;
	readonly vatRate: Ffd12VatRate;
	readonly isMedicalTaxDeductible: boolean;
	readonly cashKopecks: bigint;
	readonly cardKopecks: bigint;
	readonly sbpKopecks: bigint;
	readonly advanceKopecks: bigint;
	readonly creditKopecks: bigint;
	readonly refundedCashKopecks: bigint;
	readonly refundedCardKopecks: bigint;
	readonly refundedSbpKopecks: bigint;
	readonly refundedAdvanceKopecks: bigint;
	readonly refundedCreditKopecks: bigint;
}

export interface MonotonicItemRefundLineResult {
	readonly allocationId: string;
	readonly itemName: string;
	readonly fiscalCategory: FiscalCategory;
	readonly vatRate: Ffd12VatRate;
	readonly isMedicalTaxDeductible: boolean;
	readonly refundTotalKopecks: bigint;
	readonly refundVatKopecks: bigint;
	readonly refundTenders: TenderRowBigInt;
}

export function allocateMonotonicRefundByItemsBigInt(params: {
	readonly existingAllocations: readonly ExistingLineAllocationForRefund[];
	readonly requestedItems: readonly {
		readonly allocationId: string;
		readonly refundAmountKopecks: bigint;
	}[];
}): {
	readonly lines: readonly MonotonicItemRefundLineResult[];
	readonly totalRefundKopecks: bigint;
	readonly totalRefundVatKopecks: bigint;
	readonly totalTenders: TenderRowBigInt;
	readonly medicalRefundDeductionDeltaKopecks: bigint;
} {
	const byId = new Map<string, ExistingLineAllocationForRefund>();
	for (const row of params.existingAllocations) {
		byId.set(row.id, row);
	}

	const lines: MonotonicItemRefundLineResult[] = [];
	let totalRefundKopecks = 0n;
	let totalRefundVatKopecks = 0n;
	let medicalRefundDelta = 0n;
	let sumCash = 0n;
	let sumCard = 0n;
	let sumSbp = 0n;
	let sumAdvance = 0n;
	let sumCredit = 0n;

	const seenIds = new Set<string>();
	for (const req of params.requestedItems) {
		if (seenIds.has(req.allocationId)) {
			throw new RangeError(`Duplicate allocationId in refund request: ${req.allocationId}`);
		}
		seenIds.add(req.allocationId);

		const row = byId.get(req.allocationId);
		if (!row) {
			throw new RangeError(`Allocation not found: ${req.allocationId}`);
		}
		if (req.refundAmountKopecks <= 0n) {
			throw new RangeError(`Refund amount must be > 0n for ${req.allocationId}`);
		}

		const lineState: RefundableLineStateBigInt = {
			lineId: row.id,
			vatRate: row.vatRate,
			paidTenders: {
				cashKopecks: row.cashKopecks,
				cardKopecks: row.cardKopecks,
				sbpKopecks: row.sbpKopecks,
				advanceKopecks: row.advanceKopecks,
				creditKopecks: row.creditKopecks,
			},
			alreadyRefundedTenders: {
				cashKopecks: row.refundedCashKopecks,
				cardKopecks: row.refundedCardKopecks,
				sbpKopecks: row.refundedSbpKopecks,
				advanceKopecks: row.refundedAdvanceKopecks,
				creditKopecks: row.refundedCreditKopecks,
			},
		};

		const singleRefund = allocatePartialRefundBigInt([lineState], req.refundAmountKopecks, "half_up");
		const lineResult = singleRefund.lines[0];
		if (!lineResult) {
			throw new Error(`Unexpected empty refund allocation for ${req.allocationId}`);
		}

		lines.push({
			allocationId: row.id,
			itemName: row.itemName,
			fiscalCategory: row.fiscalCategory,
			vatRate: row.vatRate,
			isMedicalTaxDeductible: row.isMedicalTaxDeductible,
			refundTotalKopecks: lineResult.refundTotalKopecks,
			refundVatKopecks: lineResult.refundVatKopecks,
			refundTenders: lineResult.refundTenders,
		});

		totalRefundKopecks += singleRefund.totalRefundKopecks;
		totalRefundVatKopecks += singleRefund.totalRefundVatKopecks;
		sumCash += singleRefund.totalRefundTenders.cashKopecks;
		sumCard += singleRefund.totalRefundTenders.cardKopecks;
		sumSbp += singleRefund.totalRefundTenders.sbpKopecks;
		sumAdvance += singleRefund.totalRefundTenders.advanceKopecks;
		sumCredit += singleRefund.totalRefundTenders.creditKopecks;

		if (!isNonMedicalDeductionCategory(row.isMedicalTaxDeductible, row.fiscalCategory)) {
			medicalRefundDelta += lineResult.refundTotalKopecks;
		}
	}

	return {
		lines,
		totalRefundKopecks,
		totalRefundVatKopecks,
		totalTenders: {
			cashKopecks: sumCash,
			cardKopecks: sumCard,
			sbpKopecks: sumSbp,
			advanceKopecks: sumAdvance,
			creditKopecks: sumCredit,
		},
		medicalRefundDeductionDeltaKopecks: medicalRefundDelta,
	};
}

export interface KndAllocationProjection {
	readonly receiptRole: string;
	readonly fiscalCategory: string;
	readonly isMedicalTaxDeductible: boolean;
	readonly taxDeductionCode: string | null;
	readonly lineNetKopecks: number | bigint;
	readonly refundedCashKopecks: number | bigint;
	readonly refundedCardKopecks: number | bigint;
	readonly refundedSbpKopecks: number | bigint;
	readonly refundedAdvanceKopecks: number | bigint;
	readonly refundedCreditKopecks: number | bigint;
}

const MIN_SAFE_BIGINT_KOPECKS = BigInt(Number.MIN_SAFE_INTEGER);
const MAX_SAFE_BIGINT_KOPECKS = BigInt(Number.MAX_SAFE_INTEGER);

function bigIntKopecksToSafeNumber(value: bigint): number {
	if (value < MIN_SAFE_BIGINT_KOPECKS || value > MAX_SAFE_BIGINT_KOPECKS) {
		throw new RangeError(
			`Kopecks bigint out of safe integer range: ${value.toString()}`,
		);
	}
	return Number(value);
}

/**
 * Normalizes any persisted or FFD/UI tax deduction code token into canonical "01" | "02".
 * SSOT shared across hamiltonFiscalAdapter, PFLA projections, and KND 1151156 calculators.
 */
export function normalizeTaxDeductionCode(
	rawCode: string | null | undefined,
): "01" | "02" | null {
	const trimmed = rawCode?.trim();
	if (
		trimmed === "02" ||
		trimmed === "2" ||
		trimmed === "code_2_expensive_treatment"
	) {
		return "02";
	}
	if (trimmed === "01" || trimmed === "1" || trimmed === "code_1_standard") {
		return "01";
	}
	return null;
}

export function computeKnd1151156MedicalBaseFromAllocations(
	allocations: readonly KndAllocationProjection[],
): {
	readonly totalMedicalKopecks: number;
	readonly standardCode01Kopecks: number;
	readonly expensiveCode02Kopecks: number;
	readonly excludedRetailKopecks: number;
} {
	let standard01 = 0n;
	let expensive02 = 0n;
	let excludedRetail = 0n;

	for (const row of allocations) {
		if (row.receiptRole !== "sell" && row.receiptRole !== "sell_correction") {
			continue;
		}
		const refunded =
			BigInt(row.refundedCashKopecks) +
			BigInt(row.refundedCardKopecks) +
			BigInt(row.refundedSbpKopecks) +
			BigInt(row.refundedAdvanceKopecks) +
			BigInt(row.refundedCreditKopecks);
		const net = BigInt(row.lineNetKopecks) - refunded;
		if (net <= 0n) continue;

		const isRetailOrAdvance =
			!row.isMedicalTaxDeductible ||
			row.fiscalCategory === "retail_goods" ||
			row.fiscalCategory === "marked_goods" ||
			row.fiscalCategory === "advance_deposit";

		if (isRetailOrAdvance) {
			excludedRetail += net;
			continue;
		}

		if (normalizeTaxDeductionCode(row.taxDeductionCode) === "02") {
			expensive02 += net;
		} else {
			standard01 += net;
		}
	}

	return {
		totalMedicalKopecks: bigIntKopecksToSafeNumber(standard01 + expensive02),
		standardCode01Kopecks: bigIntKopecksToSafeNumber(standard01),
		expensiveCode02Kopecks: bigIntKopecksToSafeNumber(expensive02),
		excludedRetailKopecks: bigIntKopecksToSafeNumber(excludedRetail),
	};
}
