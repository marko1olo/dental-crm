import { FFD12_TAG_1199_VAT_CODES, type Ffd12VatRate } from "./ffd12Types.js";
import type {
	FiscalCategory,
	MixedReceiptAllocatedLineResult,
} from "./mixedVatContracts.js";

export interface TenderRowBigInt {
	readonly cashKopecks: bigint;
	readonly cardKopecks: bigint;
	readonly sbpKopecks: bigint;
	readonly advanceKopecks: bigint;
	readonly creditKopecks: bigint;
}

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
}

/**
 * Half-up BigInt division: (numerator + floor(denominator / 2)) / denominator.
 */
export function roundHalfUpBigInt(numerator: bigint, denominator: bigint): bigint {
	if (denominator <= 0n) {
		throw new RangeError(`Denominator must be > 0n, received ${denominator.toString()}`);
	}
	if (numerator === 0n) return 0n;
	const sign = numerator < 0n ? -1n : 1n;
	const absNum = numerator < 0n ? -numerator : numerator;
	return sign * ((absNum + denominator / 2n) / denominator);
}

/**
 * Exact statutory VAT calculation in integer kopecks using BigInt.
 */
export function computeExactVatBigInt(
	lineNetKopecks: bigint,
	vatRate: Ffd12VatRate,
): bigint {
	if (lineNetKopecks < 0n) {
		throw new RangeError("lineNetKopecks must be non-negative");
	}
	switch (vatRate) {
		case "vat_22":
		case "vat_22_122":
			return roundHalfUpBigInt(lineNetKopecks * 22n, 122n);
		case "vat_20":
		case "vat_20_120":
			return roundHalfUpBigInt(lineNetKopecks * 20n, 120n);
		case "vat_10":
		case "vat_10_110":
			return roundHalfUpBigInt(lineNetKopecks * 10n, 110n);
		case "vat_7":
		case "vat_7_107":
			return roundHalfUpBigInt(lineNetKopecks * 7n, 107n);
		case "vat_5":
		case "vat_5_105":
			return roundHalfUpBigInt(lineNetKopecks * 5n, 105n);
		case "vat_0":
		case "vat_none":
			return 0n;
	}
}

/**
 * Deterministic Hamilton-Hare Largest Remainder integer allocator in BigInt.
 * Guarantees sum(allocated) === totalPool and 0n <= allocated[i] <= weights[i]
 * whenever totalPool <= sum(eligibleWeights).
 */
export function allocateHamiltonBigInt(
	totalPool: bigint,
	weights: readonly bigint[],
	eligibility?: readonly boolean[],
): bigint[] {
	if (totalPool < 0n) {
		throw new RangeError(`totalPool must be >= 0n, got ${totalPool.toString()}`);
	}
	if (weights.length === 0) {
		if (totalPool > 0n) {
			throw new RangeError("Cannot allocate positive pool across 0 weights");
		}
		return [];
	}

	const eligibleFlags = weights.map((_, idx) =>
		eligibility ? Boolean(eligibility[idx]) : true,
	);
	let eligibleSum = 0n;
	for (let i = 0; i < weights.length; i += 1) {
		const w = weights[i] ?? 0n;
		if (w < 0n) {
			throw new RangeError(`Weight at index ${i} must be >= 0n`);
		}
		if (eligibleFlags[i]) {
			eligibleSum += w;
		}
	}

	if (totalPool === 0n) {
		return weights.map(() => 0n);
	}
	if (eligibleSum === 0n) {
		throw new RangeError("Eligible weight sum is 0n for non-zero pool");
	}
	if (totalPool > eligibleSum) {
		throw new RangeError(
			`Pool ${totalPool.toString()} exceeds eligible weight sum ${eligibleSum.toString()}`,
		);
	}

	interface RemainderEntry {
		readonly index: number;
		readonly weight: bigint;
		readonly remainder: bigint;
	}

	const result: bigint[] = new Array<bigint>(weights.length).fill(0n);
	const entries: RemainderEntry[] = [];
	let allocatedSum = 0n;

	for (let i = 0; i < weights.length; i += 1) {
		const weight = weights[i] ?? 0n;
		if (!eligibleFlags[i] || weight === 0n) {
			continue;
		}
		const scaled = totalPool * weight;
		const floorShare = scaled / eligibleSum;
		const remainder = scaled % eligibleSum;
		result[i] = floorShare;
		allocatedSum += floorShare;
		entries.push({ index: i, weight, remainder });
	}

	entries.sort((a, b) => {
		if (a.remainder !== b.remainder) {
			return a.remainder > b.remainder ? -1 : 1;
		}
		if (a.weight !== b.weight) {
			return a.weight > b.weight ? -1 : 1;
		}
		return a.index - b.index;
	});

	let deficit = totalPool - allocatedSum;
	let cursor = 0;
	while (deficit > 0n && cursor < entries.length) {
		const entry = entries[cursor];
		if (!entry) break;
		const idx = entry.index;
		const current = result[idx] ?? 0n;
		const maxAllowed = weights[idx] ?? 0n;
		if (current < maxAllowed) {
			result[idx] = current + 1n;
			deficit -= 1n;
		}
		cursor += 1;
	}

	if (deficit !== 0n) {
		throw new Error(`Hamilton allocator residual deficit ${deficit.toString()} != 0n`);
	}
	return result;
}

/**
 * Proportional BigInt Hamilton-Hare splitter without upper-bound weight clamping
 * (used when splitting gross/discount/bonus metadata proportionally to sub-line nets).
 */
function splitProportionalBigInt(
	totalPool: bigint,
	weights: readonly bigint[],
): bigint[] {
	if (totalPool === 0n || weights.length === 0) {
		return weights.map(() => 0n);
	}
	const sumWeights = weights.reduce((acc, w) => acc + w, 0n);
	if (sumWeights <= 0n) {
		const fallbackWeights = weights.map(() => 1n);
		return splitProportionalBigInt(totalPool, fallbackWeights);
	}
	const result: bigint[] = new Array<bigint>(weights.length).fill(0n);
	const remainders: Array<{ index: number; weight: bigint; rem: bigint }> = [];
	let allocated = 0n;
	for (let i = 0; i < weights.length; i += 1) {
		const w = weights[i] ?? 0n;
		const scaled = totalPool * w;
		const floorShare = scaled / sumWeights;
		result[i] = floorShare;
		allocated += floorShare;
		remainders.push({ index: i, weight: w, rem: scaled % sumWeights });
	}
	remainders.sort((a, b) => {
		if (a.rem !== b.rem) return a.rem > b.rem ? -1 : 1;
		if (a.weight !== b.weight) return a.weight > b.weight ? -1 : 1;
		return a.index - b.index;
	});
	let deficit = totalPool - allocated;
	let cursor = 0;
	while (deficit > 0n && cursor < remainders.length) {
		const item = remainders[cursor];
		if (item) {
			result[item.index] = (result[item.index] ?? 0n) + 1n;
			deficit -= 1n;
		}
		cursor += 1;
	}
	return result;
}

function sumTenderRow(t: TenderRowBigInt): bigint {
	return (
		t.cashKopecks +
		t.cardKopecks +
		t.sbpKopecks +
		t.advanceKopecks +
		t.creditKopecks
	);
}

/**
 * Allocates a 2D matrix M[item][tender] using sequential residual Hamilton-Hare
 * so BOTH row sums (item net) and column sums (total tender) match to 0 kopecks.
 */
export function allocateTenderMatrixBigInt(
	lineNets: readonly bigint[],
	tenders: TenderRowBigInt,
): TenderRowBigInt[] {
	const totalLineNet = lineNets.reduce((acc, v) => acc + v, 0n);
	const totalTenders = sumTenderRow(tenders);
	if (totalLineNet !== totalTenders) {
		throw new RangeError(
			`Tender sum ${totalTenders.toString()} does not equal total net ${totalLineNet.toString()}`,
		);
	}
	if (
		tenders.cashKopecks < 0n ||
		tenders.cardKopecks < 0n ||
		tenders.sbpKopecks < 0n ||
		tenders.advanceKopecks < 0n ||
		tenders.creditKopecks < 0n
	) {
		throw new RangeError("Negative tender amounts are forbidden");
	}

	const remaining = [...lineNets];
	const cashAlloc = allocateHamiltonBigInt(tenders.cashKopecks, remaining);
	for (let i = 0; i < remaining.length; i += 1) {
		remaining[i] = (remaining[i] ?? 0n) - (cashAlloc[i] ?? 0n);
	}

	const cardAlloc = allocateHamiltonBigInt(tenders.cardKopecks, remaining);
	for (let i = 0; i < remaining.length; i += 1) {
		remaining[i] = (remaining[i] ?? 0n) - (cardAlloc[i] ?? 0n);
	}

	const sbpAlloc = allocateHamiltonBigInt(tenders.sbpKopecks, remaining);
	for (let i = 0; i < remaining.length; i += 1) {
		remaining[i] = (remaining[i] ?? 0n) - (sbpAlloc[i] ?? 0n);
	}

	const advanceAlloc = allocateHamiltonBigInt(tenders.advanceKopecks, remaining);
	for (let i = 0; i < remaining.length; i += 1) {
		remaining[i] = (remaining[i] ?? 0n) - (advanceAlloc[i] ?? 0n);
	}

	const creditAlloc = allocateHamiltonBigInt(tenders.creditKopecks, remaining);
	for (let i = 0; i < remaining.length; i += 1) {
		const left = (remaining[i] ?? 0n) - (creditAlloc[i] ?? 0n);
		if (left !== 0n) {
			throw new Error(`Tender matrix residual ${left.toString()} at line ${i}`);
		}
	}

	return lineNets.map((_, i) => ({
		cashKopecks: cashAlloc[i] ?? 0n,
		cardKopecks: cardAlloc[i] ?? 0n,
		sbpKopecks: sbpAlloc[i] ?? 0n,
		advanceKopecks: advanceAlloc[i] ?? 0n,
		creditKopecks: creditAlloc[i] ?? 0n,
	}));
}

interface SplitCandidate {
	readonly sourceLineId: string;
	readonly invoiceItemId?: string | undefined;
	readonly serviceCatalogItemId?: string | undefined;
	readonly name: string;
	readonly fiscalCategory: FiscalCategory;
	readonly paymentSubject: HamiltonItemInputBigInt["paymentSubject"];
	readonly tag1212: number;
	readonly vatRate: Ffd12VatRate;
	readonly quantity: number;
	readonly lineGrossKopecks: bigint;
	readonly lineDiscountKopecks: bigint;
	readonly lineBonusKopecks: bigint;
	readonly lineNetKopecks: bigint;
	readonly tenders: TenderRowBigInt;
	readonly isMedicalTaxDeductible: boolean;
	readonly taxDeductionCode: "01" | "02" | null;
	readonly markingCode: string | null;
}

/**
 * Splits a multi-quantity line when lineNetKopecks is not divisible by quantity,
 * ensuring tag1079 * tag1023 === tag1043 identically for every emitted KKT line.
 */
function splitQuantityLineIfNeeded(
	item: SplitCandidate,
): MixedReceiptAllocatedLineResult[] {
	const qty = BigInt(item.quantity);
	if (qty <= 0n) {
		throw new RangeError(`Quantity must be positive, got ${item.quantity}`);
	}
	const tag1199 = FFD12_TAG_1199_VAT_CODES[item.vatRate];
	const baseUnitPrice = item.lineNetKopecks / qty;
	const rem = item.lineNetKopecks % qty;

	if (rem === 0n || item.quantity === 1) {
		const vatAmount = computeExactVatBigInt(item.lineNetKopecks, item.vatRate);
		return [
			{
				sourceLineId: item.sourceLineId,
				...(item.invoiceItemId !== undefined
					? { invoiceItemId: item.invoiceItemId }
					: {}),
				...(item.serviceCatalogItemId !== undefined
					? { serviceCatalogItemId: item.serviceCatalogItemId }
					: {}),
				name: item.name,
				fiscalCategory: item.fiscalCategory,
				paymentSubject: item.paymentSubject,
				tag1212: item.tag1212,
				vatRate: item.vatRate,
				tag1199,
				quantity: item.quantity,
				quantityMilli: item.quantity * 1000,
				unitPriceKopecks: Number(baseUnitPrice),
				lineGrossKopecks: Number(item.lineGrossKopecks),
				lineDiscountKopecks: Number(item.lineDiscountKopecks),
				lineBonusKopecks: Number(item.lineBonusKopecks),
				lineNetKopecks: Number(item.lineNetKopecks),
				vatAmountKopecks: Number(vatAmount),
				tenders: {
					cashKopecks: Number(item.tenders.cashKopecks),
					cardKopecks: Number(item.tenders.cardKopecks),
					sbpKopecks: Number(item.tenders.sbpKopecks),
					advanceKopecks: Number(item.tenders.advanceKopecks),
					creditKopecks: Number(item.tenders.creditKopecks),
				},
				isMedicalTaxDeductible: item.isMedicalTaxDeductible,
				taxDeductionCode: item.taxDeductionCode,
				markingCode: item.markingCode,
			},
		];
	}

	const qHigh = Number(rem);
	const qLow = item.quantity - qHigh;
	const netLow = BigInt(qLow) * baseUnitPrice;
	const netHigh = BigInt(qHigh) * (baseUnitPrice + 1n);
	const subNets: readonly bigint[] = [netLow, netHigh];

	const discountParts = splitProportionalBigInt(
		item.lineDiscountKopecks,
		subNets,
	);
	const bonusParts = splitProportionalBigInt(item.lineBonusKopecks, subNets);
	const grossParts: readonly bigint[] = [
		netLow + (discountParts[0] ?? 0n) + (bonusParts[0] ?? 0n),
		netHigh + (discountParts[1] ?? 0n) + (bonusParts[1] ?? 0n),
	];
	const subTenders = allocateTenderMatrixBigInt(subNets, item.tenders);

	const parts: Array<{
		qtyCount: number;
		unitPrice: bigint;
		net: bigint;
		gross: bigint;
		discount: bigint;
		bonus: bigint;
		tenders: TenderRowBigInt;
	}> = [
		{
			qtyCount: qLow,
			unitPrice: baseUnitPrice,
			net: netLow,
			gross: grossParts[0] ?? 0n,
			discount: discountParts[0] ?? 0n,
			bonus: bonusParts[0] ?? 0n,
			tenders: subTenders[0] ?? {
				cashKopecks: 0n,
				cardKopecks: 0n,
				sbpKopecks: 0n,
				advanceKopecks: 0n,
				creditKopecks: 0n,
			},
		},
		{
			qtyCount: qHigh,
			unitPrice: baseUnitPrice + 1n,
			net: netHigh,
			gross: grossParts[1] ?? 0n,
			discount: discountParts[1] ?? 0n,
			bonus: bonusParts[1] ?? 0n,
			tenders: subTenders[1] ?? {
				cashKopecks: 0n,
				cardKopecks: 0n,
				sbpKopecks: 0n,
				advanceKopecks: 0n,
				creditKopecks: 0n,
			},
		},
	];

	return parts
		.filter((part) => part.qtyCount > 0)
		.map((part, idx) => {
			const vatAmount = computeExactVatBigInt(part.net, item.vatRate);
			return {
				sourceLineId: `${item.sourceLineId}#${idx + 1}`,
				...(item.invoiceItemId !== undefined
					? { invoiceItemId: item.invoiceItemId }
					: {}),
				...(item.serviceCatalogItemId !== undefined
					? { serviceCatalogItemId: item.serviceCatalogItemId }
					: {}),
				name: item.name,
				fiscalCategory: item.fiscalCategory,
				paymentSubject: item.paymentSubject,
				tag1212: item.tag1212,
				vatRate: item.vatRate,
				tag1199,
				quantity: part.qtyCount,
				quantityMilli: part.qtyCount * 1000,
				unitPriceKopecks: Number(part.unitPrice),
				lineGrossKopecks: Number(part.gross),
				lineDiscountKopecks: Number(part.discount),
				lineBonusKopecks: Number(part.bonus),
				lineNetKopecks: Number(part.net),
				vatAmountKopecks: Number(vatAmount),
				tenders: {
					cashKopecks: Number(part.tenders.cashKopecks),
					cardKopecks: Number(part.tenders.cardKopecks),
					sbpKopecks: Number(part.tenders.sbpKopecks),
					advanceKopecks: Number(part.tenders.advanceKopecks),
					creditKopecks: Number(part.tenders.creditKopecks),
				},
				isMedicalTaxDeductible: item.isMedicalTaxDeductible,
				taxDeductionCode: item.taxDeductionCode,
				markingCode: item.markingCode,
			};
		});
}

/**
 * Full 5-step BigInt Hamilton-Hare mixed receipt allocator:
 * 1. Line gross & line discounts
 * 2. Check-level discount over allowCheckDiscount=true lines
 * 3. Loyalty bonus over remaining net
 * 4. 2D tender allocation M[item][tender]
 * 5. Exact QuantityLineSplitter (tag1079 * tag1023 === tag1043) & VAT calculation
 */
export function allocateMixedReceiptBigInt(
	input: AllocateMixedReceiptBigIntInput,
): AllocateMixedReceiptBigIntResult {
	if (input.items.length === 0) {
		throw new RangeError("Mixed receipt allocation requires at least 1 item");
	}
	if (input.globalDiscountKopecks < 0n || input.loyaltyBonusKopecks < 0n) {
		throw new RangeError("Global discount and loyalty bonus must be >= 0n");
	}

	const grossWeights: bigint[] = [];
	const afterLineDiscount: bigint[] = [];
	const discountEligibility: boolean[] = [];

	for (const item of input.items) {
		if (item.unitPriceKopecks < 0n || item.quantity <= 0 || item.lineDiscountKopecks < 0n) {
			throw new RangeError(`Invalid pricing or quantity on line ${item.lineId}`);
		}
		const gross = item.unitPriceKopecks * BigInt(item.quantity);
		if (item.lineDiscountKopecks > gross) {
			throw new RangeError(
				`Line discount exceeds gross on line ${item.lineId}`,
			);
		}
		grossWeights.push(gross);
		afterLineDiscount.push(gross - item.lineDiscountKopecks);
		discountEligibility.push(item.allowCheckDiscount);
	}

	const globalDiscountParts = allocateHamiltonBigInt(
		input.globalDiscountKopecks,
		afterLineDiscount,
		discountEligibility,
	);

	const afterAllDiscounts = afterLineDiscount.map(
		(val, idx) => val - (globalDiscountParts[idx] ?? 0n),
	);

	const bonusParts = allocateHamiltonBigInt(
		input.loyaltyBonusKopecks,
		afterAllDiscounts,
	);

	const lineNets = afterAllDiscounts.map(
		(val, idx) => val - (bonusParts[idx] ?? 0n),
	);

	const tenderRows = allocateTenderMatrixBigInt(lineNets, input.tenders);

	const emittedLines: MixedReceiptAllocatedLineResult[] = [];
	for (let i = 0; i < input.items.length; i += 1) {
		const item = input.items[i];
		if (!item) continue;
		const gross = grossWeights[i] ?? 0n;
		const totalItemDiscount =
			item.lineDiscountKopecks + (globalDiscountParts[i] ?? 0n);
		const bonus = bonusParts[i] ?? 0n;
		const net = lineNets[i] ?? 0n;
		const tenders = tenderRows[i] ?? {
			cashKopecks: 0n,
			cardKopecks: 0n,
			sbpKopecks: 0n,
			advanceKopecks: 0n,
			creditKopecks: 0n,
		};

		const splitLines = splitQuantityLineIfNeeded({
			sourceLineId: item.lineId,
			...(item.invoiceItemId !== undefined
				? { invoiceItemId: item.invoiceItemId }
				: {}),
			...(item.serviceCatalogItemId !== undefined
				? { serviceCatalogItemId: item.serviceCatalogItemId }
				: {}),
			name: item.name,
			fiscalCategory: item.fiscalCategory,
			paymentSubject: item.paymentSubject,
			tag1212: item.tag1212,
			vatRate: item.vatRate,
			quantity: item.quantity,
			lineGrossKopecks: gross,
			lineDiscountKopecks: totalItemDiscount,
			lineBonusKopecks: bonus,
			lineNetKopecks: net,
			tenders,
			isMedicalTaxDeductible: item.isMedicalTaxDeductible,
			taxDeductionCode: item.taxDeductionCode ?? null,
			markingCode: item.markingCode ?? null,
		});
		emittedLines.push(...splitLines);
	}

	let totalGrossKopecks = 0n;
	let totalDiscountKopecks = 0n;
	let totalBonusKopecks = 0n;
	let totalNetKopecks = 0n;
	let totalVatKopecks = 0n;
	let kndMedicalBase = 0n;

	for (const line of emittedLines) {
		totalGrossKopecks += BigInt(line.lineGrossKopecks);
		totalDiscountKopecks += BigInt(line.lineDiscountKopecks);
		totalBonusKopecks += BigInt(line.lineBonusKopecks);
		totalNetKopecks += BigInt(line.lineNetKopecks);
		totalVatKopecks += BigInt(line.vatAmountKopecks);
		if (
			line.isMedicalTaxDeductible &&
			line.fiscalCategory !== "retail_goods" &&
			line.fiscalCategory !== "marked_goods" &&
			line.fiscalCategory !== "advance_deposit"
		) {
			kndMedicalBase += BigInt(line.lineNetKopecks);
		}
	}

	return {
		lines: emittedLines,
		totalGrossKopecks,
		totalDiscountKopecks,
		totalBonusKopecks,
		totalNetKopecks,
		totalVatKopecks,
		tenders: input.tenders,
		knd1151156MedicalBaseKopecks: kndMedicalBase,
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

/**
 * Monotonic Remaining Cell Allocation for partial item-level refunds:
 * guarantees each refund allocates strictly <= remaining paid tender per cell
 * and sum(refundTenders) === refundTotalKopecks across any sequence of partial refunds.
 */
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

		const remainingTenders: readonly bigint[] = [
			row.cashKopecks - row.refundedCashKopecks,
			row.cardKopecks - row.refundedCardKopecks,
			row.sbpKopecks - row.refundedSbpKopecks,
			row.advanceKopecks - row.refundedAdvanceKopecks,
			row.creditKopecks - row.refundedCreditKopecks,
		];
		const totalRemaining = remainingTenders.reduce((acc, v) => acc + v, 0n);
		if (req.refundAmountKopecks > totalRemaining) {
			throw new RangeError(
				`Requested refund ${req.refundAmountKopecks.toString()} exceeds remaining refundable ${totalRemaining.toString()} on line ${req.allocationId}`,
			);
		}

		const allocated = allocateHamiltonBigInt(
			req.refundAmountKopecks,
			remainingTenders,
		);
		const refundTenders: TenderRowBigInt = {
			cashKopecks: allocated[0] ?? 0n,
			cardKopecks: allocated[1] ?? 0n,
			sbpKopecks: allocated[2] ?? 0n,
			advanceKopecks: allocated[3] ?? 0n,
			creditKopecks: allocated[4] ?? 0n,
		};
		const refundVatKopecks = computeExactVatBigInt(
			req.refundAmountKopecks,
			row.vatRate,
		);

		lines.push({
			allocationId: row.id,
			itemName: row.itemName,
			fiscalCategory: row.fiscalCategory,
			vatRate: row.vatRate,
			isMedicalTaxDeductible: row.isMedicalTaxDeductible,
			refundTotalKopecks: req.refundAmountKopecks,
			refundVatKopecks,
			refundTenders,
		});

		totalRefundKopecks += req.refundAmountKopecks;
		totalRefundVatKopecks += refundVatKopecks;
		sumCash += refundTenders.cashKopecks;
		sumCard += refundTenders.cardKopecks;
		sumSbp += refundTenders.sbpKopecks;
		sumAdvance += refundTenders.advanceKopecks;
		sumCredit += refundTenders.creditKopecks;

		if (
			row.isMedicalTaxDeductible &&
			row.fiscalCategory !== "retail_goods" &&
			row.fiscalCategory !== "marked_goods" &&
			row.fiscalCategory !== "advance_deposit"
		) {
			medicalRefundDelta += req.refundAmountKopecks;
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
	readonly lineNetKopecks: number;
	readonly refundedCashKopecks: number;
	readonly refundedCardKopecks: number;
	readonly refundedSbpKopecks: number;
	readonly refundedAdvanceKopecks: number;
	readonly refundedCreditKopecks: number;
}

/**
 * Computes net КНД 1151156 medical tax deduction base strictly excluding retail goods
 * and subtracting only medical refunds.
 */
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

		if (row.taxDeductionCode === "02") {
			expensive02 += net;
		} else {
			standard01 += net;
		}
	}

	return {
		totalMedicalKopecks: Number(standard01 + expensive02),
		standardCode01Kopecks: Number(standard01),
		expensiveCode02Kopecks: Number(expensive02),
		excludedRetailKopecks: Number(excludedRetail),
	};
}
