/**
 * hamiltonAllocator.ts — Canonical Pure-BigInt Hamilton-Hare Financial & FFD 1.2 Allocator SSOT.
 *
 * Strictly integer BigInt arithmetic (0 float drift, 0 Number() truncation, safe beyond 2^53 - 1).
 * Complies with:
 * - Federal Law 54-FZ & 176-FZ (USN VAT 5%/7% + 5/105, 7/107)
 * - FNS Order No. ED-7-20/1038@ dated 15.11.2024 (FFD 1.2 tags 1105/1183, 1199, 1115/1119/1120, 1215, 10531)
 * - RF Tax Code Art. 149 (medical services VAT exemption)
 * - Republic of Kazakhstan Tax Code (VAT 12% / 12/112)
 *
 * Mathematical invariant enforced at runtime on every allocation:
 *   SUM(allocatedLines.netKopecks) === targetTotalKopecks  (delta === 0n kopecks ALWAYS).
 */

export type CanonicalHamiltonVatRate =
	| "none"
	| "vat0"
	| "vat5"
	| "vat7"
	| "vat5_105"
	| "vat7_107"
	| "vat10"
	| "vat10_110"
	| "vat12"
	| "vat12_112"
	| "vat20"
	| "vat20_120"
	| "vat22"
	| "vat22_122";

export type LegacyFfd12VatRateAlias =
	| "vat_none"
	| "vat_0"
	| "vat_5"
	| "vat_7"
	| "vat_5_105"
	| "vat_7_107"
	| "vat_10"
	| "vat_10_110"
	| "vat_12"
	| "vat_12_112"
	| "vat_20"
	| "vat_20_120"
	| "vat_22"
	| "vat_22_122";

export type HamiltonVatRateInput = CanonicalHamiltonVatRate | LegacyFfd12VatRateAlias;

export type VatRoundingMode = "half_up" | "floor";

export interface VatRateSpec {
	readonly rate: CanonicalHamiltonVatRate;
	/** Numerator for inclusive VAT extraction: vat = amount * num / den */
	readonly numerator: bigint;
	/** Denominator for inclusive VAT extraction (e.g., 105n for 5%, 112n for KZ 12%) */
	readonly denominator: bigint;
	/** FFD 1.2 Tag 1199 statutory code for RF (null for KZ-specific 12% rate) */
	readonly tag1199: number | null;
	/** Jurisdiction owning the rate */
	readonly jurisdiction: "RU" | "KZ";
	/** True when exempt under RF Tax Code Art. 149 (tags 1105 / 1183) */
	readonly isArt149Exempt: boolean;
	/** Calculation rate to apply on advance/prepayment receipts (Tag 1215) */
	readonly advanceRate: CanonicalHamiltonVatRate;
}

const VAT_RATE_ALIAS_MAP: Readonly<Record<HamiltonVatRateInput, CanonicalHamiltonVatRate>> = {
	none: "none",
	vat_none: "none",
	vat0: "vat0",
	vat_0: "vat0",
	vat5: "vat5",
	vat_5: "vat5",
	vat7: "vat7",
	vat_7: "vat7",
	vat5_105: "vat5_105",
	vat_5_105: "vat5_105",
	vat7_107: "vat7_107",
	vat_7_107: "vat7_107",
	vat10: "vat10",
	vat_10: "vat10",
	vat10_110: "vat10_110",
	vat_10_110: "vat10_110",
	vat12: "vat12",
	vat_12: "vat12",
	vat12_112: "vat12_112",
	vat_12_112: "vat12_112",
	vat20: "vat20",
	vat_20: "vat20",
	vat20_120: "vat20_120",
	vat_20_120: "vat20_120",
	vat22: "vat22",
	vat_22: "vat22",
	vat22_122: "vat22_122",
	vat_22_122: "vat22_122",
};

/**
 * Canonical FFD 1.2 + KZ VAT rate specifications.
 * Tag 1199 codes per FNS Order No. ED-7-20/1038@ (15.11.2024):
 * 1=20%, 2=10%, 3=20/120, 4=10/110, 5=0%, 6=Без НДС (ст. 149), 7=5%, 8=7%, 9=5/105, 10=7/107, 11=22%, 12=22/122.
 */
export const HAMILTON_VAT_SPECS: Readonly<Record<CanonicalHamiltonVatRate, VatRateSpec>> = {
	none: {
		rate: "none",
		numerator: 0n,
		denominator: 1n,
		tag1199: 6,
		jurisdiction: "RU",
		isArt149Exempt: true,
		advanceRate: "none",
	},
	vat0: {
		rate: "vat0",
		numerator: 0n,
		denominator: 1n,
		tag1199: 5,
		jurisdiction: "RU",
		isArt149Exempt: false,
		advanceRate: "vat0",
	},
	vat5: {
		rate: "vat5",
		numerator: 5n,
		denominator: 105n,
		tag1199: 7,
		jurisdiction: "RU",
		isArt149Exempt: false,
		advanceRate: "vat5_105",
	},
	vat7: {
		rate: "vat7",
		numerator: 7n,
		denominator: 107n,
		tag1199: 8,
		jurisdiction: "RU",
		isArt149Exempt: false,
		advanceRate: "vat7_107",
	},
	vat5_105: {
		rate: "vat5_105",
		numerator: 5n,
		denominator: 105n,
		tag1199: 9,
		jurisdiction: "RU",
		isArt149Exempt: false,
		advanceRate: "vat5_105",
	},
	vat7_107: {
		rate: "vat7_107",
		numerator: 7n,
		denominator: 107n,
		tag1199: 10,
		jurisdiction: "RU",
		isArt149Exempt: false,
		advanceRate: "vat7_107",
	},
	vat10: {
		rate: "vat10",
		numerator: 10n,
		denominator: 110n,
		tag1199: 2,
		jurisdiction: "RU",
		isArt149Exempt: false,
		advanceRate: "vat10_110",
	},
	vat10_110: {
		rate: "vat10_110",
		numerator: 10n,
		denominator: 110n,
		tag1199: 4,
		jurisdiction: "RU",
		isArt149Exempt: false,
		advanceRate: "vat10_110",
	},
	vat12: {
		rate: "vat12",
		numerator: 12n,
		denominator: 112n,
		tag1199: null,
		jurisdiction: "KZ",
		isArt149Exempt: false,
		advanceRate: "vat12_112",
	},
	vat12_112: {
		rate: "vat12_112",
		numerator: 12n,
		denominator: 112n,
		tag1199: null,
		jurisdiction: "KZ",
		isArt149Exempt: false,
		advanceRate: "vat12_112",
	},
	vat20: {
		rate: "vat20",
		numerator: 20n,
		denominator: 120n,
		tag1199: 1,
		jurisdiction: "RU",
		isArt149Exempt: false,
		advanceRate: "vat20_120",
	},
	vat20_120: {
		rate: "vat20_120",
		numerator: 20n,
		denominator: 120n,
		tag1199: 3,
		jurisdiction: "RU",
		isArt149Exempt: false,
		advanceRate: "vat20_120",
	},
	vat22: {
		rate: "vat22",
		numerator: 22n,
		denominator: 122n,
		tag1199: 11,
		jurisdiction: "RU",
		isArt149Exempt: false,
		advanceRate: "vat22_122",
	},
	vat22_122: {
		rate: "vat22_122",
		numerator: 22n,
		denominator: 122n,
		tag1199: 12,
		jurisdiction: "RU",
		isArt149Exempt: false,
		advanceRate: "vat22_122",
	},
};

export class HamiltonInvariantError extends Error {
	public readonly code: string;

	constructor(code: string, message: string) {
		super(message);
		this.name = "HamiltonInvariantError";
		this.code = code;
	}
}

export function normalizeHamiltonVatRate(rate: HamiltonVatRateInput): CanonicalHamiltonVatRate | undefined {
	if (typeof rate !== "string" || !Object.prototype.hasOwnProperty.call(VAT_RATE_ALIAS_MAP, rate)) {
		return undefined;
	}
	return VAT_RATE_ALIAS_MAP[rate];
}

export function getVatRateSpec(rate: HamiltonVatRateInput): VatRateSpec {
	const canonical = normalizeHamiltonVatRate(rate);
	if (!canonical) {
		throw new RangeError(`Unsupported VAT rate: ${String(rate)}`);
	}
	return HAMILTON_VAT_SPECS[canonical];
}

/**
 * Exact half-up BigInt division: sign(n) * floor((|n| + floor(d / 2)) / d).
 */
export function roundHalfUpBigIntExact(numerator: bigint, denominator: bigint): bigint {
	if (denominator <= 0n) {
		throw new RangeError(`Denominator must be > 0n, received ${denominator.toString()}`);
	}
	if (numerator === 0n) return 0n;
	const negative = numerator < 0n;
	const absNum = negative ? -numerator : numerator;
	const quotient = (absNum + denominator / 2n) / denominator;
	return negative ? -quotient : quotient;
}

/**
 * Exact VAT extraction from a VAT-inclusive kopeck amount in BigInt.
 * Supports RF FFD 1.2 (none/0/5/7/5_105/7_107/10/10_110/20/20_120/22/22_122) and KZ (12/12_112).
 */
export function computeVatExtractionBigInt(
	amountKopecks: bigint,
	vatRate: HamiltonVatRateInput,
	rounding: VatRoundingMode = "half_up",
): bigint {
	if (amountKopecks < 0n) {
		throw new RangeError(`amountKopecks must be >= 0n, received ${amountKopecks.toString()}`);
	}
	const spec = getVatRateSpec(vatRate);
	if (spec.numerator === 0n || amountKopecks === 0n) {
		return 0n;
	}
	const scaled = amountKopecks * spec.numerator;
	return rounding === "floor"
		? scaled / spec.denominator
		: roundHalfUpBigIntExact(scaled, spec.denominator);
}

export interface HamiltonAllocationOptions {
	/** When true, guarantees 0n <= allocated[i] <= weights[i] (requires targetTotalKop <= sum(eligibleWeights)). */
	readonly capToWeights?: boolean | undefined;
	/** Optional boolean eligibility mask aligned with weights. */
	readonly eligibility?: readonly boolean[] | undefined;
}

/**
 * Deterministic Hamilton-Hare (Largest Remainder Method) allocator in pure BigInt.
 *
 * Guarantees:
 * - SUM(result) === targetTotalKop (0n kopeck discrepancy across any scale, including > 2^53 - 1)
 * - 0n <= result[i] for all i
 * - When capToWeights !== false (default true): result[i] <= weights[i] for all i
 * - Deterministic tie-breaking: largest remainder first, then stable ascending index (lineNo).
 */
export function allocateHamiltonWeightsBigInt(
	targetTotalKop: bigint,
	weights: readonly bigint[],
	options?: HamiltonAllocationOptions,
): bigint[] {
	if (targetTotalKop < 0n) {
		throw new RangeError(`targetTotalKop must be >= 0n, received ${targetTotalKop.toString()}`);
	}
	if (weights.length === 0) {
		if (targetTotalKop > 0n) {
			throw new RangeError("Cannot allocate positive targetTotalKop across 0 weights");
		}
		return [];
	}

	const capToWeights = options?.capToWeights ?? true;
	const eligibility = options?.eligibility;

	let eligibleSum = 0n;
	let eligibleCount = 0;
	for (let i = 0; i < weights.length; i += 1) {
		const w = weights[i] ?? 0n;
		if (w < 0n) {
			throw new RangeError(`Weight at index ${i} must be >= 0n, received ${w.toString()}`);
		}
		const isEligible = eligibility ? Boolean(eligibility[i]) : true;
		if (isEligible) {
			eligibleSum += w;
			eligibleCount += 1;
		}
	}

	if (targetTotalKop === 0n) {
		return new Array<bigint>(weights.length).fill(0n);
	}
	if (eligibleCount === 0) {
		throw new RangeError("No eligible weights available for positive targetTotalKop");
	}
	if (capToWeights && targetTotalKop > eligibleSum) {
		throw new RangeError(
			`targetTotalKop (${targetTotalKop.toString()}) exceeds eligible weight sum (${eligibleSum.toString()})`,
		);
	}

	// If all eligible weights are 0n (allowed only when capToWeights === false), split uniformly among eligible slots
	const effectiveWeights: bigint[] = [];
	let effectiveSum = eligibleSum;
	if (effectiveSum === 0n) {
		effectiveSum = BigInt(eligibleCount);
		for (let i = 0; i < weights.length; i += 1) {
			const isEligible = eligibility ? Boolean(eligibility[i]) : true;
			effectiveWeights.push(isEligible ? 1n : 0n);
		}
	} else {
		for (let i = 0; i < weights.length; i += 1) {
			const isEligible = eligibility ? Boolean(eligibility[i]) : true;
			effectiveWeights.push(isEligible ? (weights[i] ?? 0n) : 0n);
		}
	}

	interface RemainderSlot {
		readonly index: number;
		readonly remainder: bigint;
		readonly weight: bigint;
	}

	const allocated: bigint[] = new Array<bigint>(weights.length).fill(0n);
	const slots: RemainderSlot[] = [];
	let allocatedSum = 0n;

	for (let i = 0; i < effectiveWeights.length; i += 1) {
		const w = effectiveWeights[i] ?? 0n;
		if (w === 0n) continue;
		const scaled = targetTotalKop * w;
		const quota = scaled / effectiveSum;
		const remainder = scaled % effectiveSum;
		allocated[i] = quota;
		allocatedSum += quota;
		slots.push({ index: i, remainder, weight: w });
	}

	// Deterministic tie-break: largest remainder first, then stable ascending index (lineNo)
	slots.sort((a, b) => {
		if (a.remainder !== b.remainder) {
			return a.remainder > b.remainder ? -1 : 1;
		}
		return a.index - b.index;
	});

	let deficit = targetTotalKop - allocatedSum;
	let cursor = 0;
	while (deficit > 0n && cursor < slots.length) {
		const slot = slots[cursor];
		if (!slot) break;
		const current = allocated[slot.index] ?? 0n;
		const cap = weights[slot.index] ?? 0n;
		if (!capToWeights || current < cap) {
			allocated[slot.index] = current + 1n;
			deficit -= 1n;
		}
		cursor += 1;
	}

	if (deficit !== 0n) {
		throw new HamiltonInvariantError(
			"ALLOCATION_RESIDUAL_NON_ZERO",
			`Hamilton allocator residual deficit ${deficit.toString()} !== 0n`,
		);
	}

	let verifySum = 0n;
	for (let i = 0; i < allocated.length; i += 1) {
		const val = allocated[i] ?? 0n;
		if (val < 0n) {
			throw new HamiltonInvariantError("NEGATIVE_ALLOCATION", `Negative allocation at index ${i}`);
		}
		if (capToWeights && val > (weights[i] ?? 0n)) {
			throw new HamiltonInvariantError("CAP_EXCEEDED", `Allocation exceeded weight at index ${i}`);
		}
		verifySum += val;
	}
	if (verifySum !== targetTotalKop) {
		throw new HamiltonInvariantError(
			"SUM_INVARIANT_VIOLATED",
			`SUM(allocated)=${verifySum.toString()} !== target=${targetTotalKop.toString()}`,
		);
	}

	return allocated;
}

export interface DiscountAllocatableItem {
	readonly lineId: string;
	readonly grossKopecks: bigint;
	readonly lineDiscountKopecks?: bigint | undefined;
	readonly allowCheckDiscount?: boolean | undefined;
}

export interface AllocatedDiscountLine {
	readonly lineId: string;
	readonly grossKopecks: bigint;
	readonly lineDiscountKopecks: bigint;
	readonly checkDiscountKopecks: bigint;
	readonly totalDiscountKopecks: bigint;
	readonly netKopecks: bigint;
}

export interface AllocateDiscountBigIntResult {
	readonly lines: readonly AllocatedDiscountLine[];
	readonly totalGrossKopecks: bigint;
	readonly totalLineDiscountKopecks: bigint;
	readonly totalCheckDiscountKopecks: bigint;
	readonly totalDiscountKopecks: bigint;
	readonly totalNetKopecks: bigint;
}

/**
 * Distributes a receipt-level discount across items in pure BigInt.
 * Respects per-item `allowCheckDiscount` flags and enforces exact 0n kopeck sum conservation.
 */
export function allocateDiscountBigInt(
	items: readonly DiscountAllocatableItem[],
	globalDiscountKopecks: bigint,
): AllocateDiscountBigIntResult {
	if (globalDiscountKopecks < 0n) {
		throw new RangeError(`globalDiscountKopecks must be >= 0n, received ${globalDiscountKopecks.toString()}`);
	}

	const afterLineDiscount: bigint[] = [];
	const eligibility: boolean[] = [];
	let totalGrossKopecks = 0n;
	let totalLineDiscountKopecks = 0n;

	for (const item of items) {
		const lineDisc = item.lineDiscountKopecks ?? 0n;
		if (item.grossKopecks < 0n || lineDisc < 0n || lineDisc > item.grossKopecks) {
			throw new RangeError(`Invalid gross/lineDiscount on line ${item.lineId}`);
		}
		totalGrossKopecks += item.grossKopecks;
		totalLineDiscountKopecks += lineDisc;
		afterLineDiscount.push(item.grossKopecks - lineDisc);
		eligibility.push(item.allowCheckDiscount !== false);
	}

	const checkDiscounts = allocateHamiltonWeightsBigInt(globalDiscountKopecks, afterLineDiscount, {
		capToWeights: true,
		eligibility,
	});

	let totalCheckDiscountKopecks = 0n;
	let totalNetKopecks = 0n;
	const lines: AllocatedDiscountLine[] = items.map((item, idx) => {
		const lineDisc = item.lineDiscountKopecks ?? 0n;
		const checkDisc = checkDiscounts[idx] ?? 0n;
		const totalDisc = lineDisc + checkDisc;
		const net = item.grossKopecks - totalDisc;
		totalCheckDiscountKopecks += checkDisc;
		totalNetKopecks += net;
		return {
			lineId: item.lineId,
			grossKopecks: item.grossKopecks,
			lineDiscountKopecks: lineDisc,
			checkDiscountKopecks: checkDisc,
			totalDiscountKopecks: totalDisc,
			netKopecks: net,
		};
	});

	if (totalCheckDiscountKopecks !== globalDiscountKopecks) {
		throw new HamiltonInvariantError(
			"DISCOUNT_SUM_MISMATCH",
			`Allocated check discount ${totalCheckDiscountKopecks.toString()} !== requested ${globalDiscountKopecks.toString()}`,
		);
	}
	if (totalNetKopecks !== totalGrossKopecks - totalLineDiscountKopecks - globalDiscountKopecks) {
		throw new HamiltonInvariantError("DISCOUNT_NET_MISMATCH", "Total net does not match gross - discounts");
	}

	return {
		lines,
		totalGrossKopecks,
		totalLineDiscountKopecks,
		totalCheckDiscountKopecks,
		totalDiscountKopecks: totalLineDiscountKopecks + totalCheckDiscountKopecks,
		totalNetKopecks,
	};
}

export interface PartialPaymentAllocatableItem {
	readonly lineId: string;
	readonly netKopecks: bigint;
	readonly vatRate?: HamiltonVatRateInput | undefined;
}

export interface PartialPaymentAllocatedLine {
	readonly lineId: string;
	readonly originalNetKopecks: bigint;
	readonly allocatedPaymentKopecks: bigint;
	readonly remainingBalanceKopecks: bigint;
	readonly vatAmountKopecks: bigint;
}

/**
 * Allocates a partial payment proportionally across invoice/receipt items in pure BigInt.
 * Guarantees SUM(allocatedPaymentKopecks) === partialPaymentKopecks.
 */
export function allocatePartialPaymentBigInt(
	items: readonly PartialPaymentAllocatableItem[],
	partialPaymentKopecks: bigint,
	vatRounding: VatRoundingMode = "half_up",
): {
	readonly lines: readonly PartialPaymentAllocatedLine[];
	readonly totalAllocatedKopecks: bigint;
	readonly totalRemainingKopecks: bigint;
	readonly totalVatKopecks: bigint;
} {
	const weights = items.map((item) => item.netKopecks);
	const shares = allocateHamiltonWeightsBigInt(partialPaymentKopecks, weights, {
		capToWeights: true,
	});

	let totalAllocatedKopecks = 0n;
	let totalRemainingKopecks = 0n;
	let totalVatKopecks = 0n;

	const lines: PartialPaymentAllocatedLine[] = items.map((item, idx) => {
		const paid = shares[idx] ?? 0n;
		const remaining = item.netKopecks - paid;
		const vat = item.vatRate ? computeVatExtractionBigInt(paid, item.vatRate, vatRounding) : 0n;
		totalAllocatedKopecks += paid;
		totalRemainingKopecks += remaining;
		totalVatKopecks += vat;
		return {
			lineId: item.lineId,
			originalNetKopecks: item.netKopecks,
			allocatedPaymentKopecks: paid,
			remainingBalanceKopecks: remaining,
			vatAmountKopecks: vat,
		};
	});

	return {
		lines,
		totalAllocatedKopecks,
		totalRemainingKopecks,
		totalVatKopecks,
	};
}

export interface AdvanceOffsetItemInput {
	readonly lineId: string;
	readonly netKopecks: bigint;
	readonly vatRate: HamiltonVatRateInput;
}

export interface AdvanceOffsetAllocatedLine {
	readonly lineId: string;
	readonly netKopecks: bigint;
	/** Tag 1215 advance offset portion allocated to this line */
	readonly advanceOffsetTag1215Kopecks: bigint;
	/** Cash/card/SBP/credit amount remaining after Tag 1215 offset */
	readonly payableNowKopecks: bigint;
	/** Statutory VAT rate for the advance offset part (e.g. vat5 -> vat5_105, vat7 -> vat7_107) */
	readonly advanceVatRate: CanonicalHamiltonVatRate;
	/** VAT extracted on the advance offset part */
	readonly advanceVatKopecks: bigint;
}

/**
 * Allocates FFD 1.2 Tag 1215 advance offset (зачёт предоплаты/аванса) across mixed VAT items.
 * Guarantees SUM(advanceOffsetTag1215Kopecks) === advanceOffsetKopecks and 0n <= offset <= net.
 */
export function allocateAdvanceOffsetTag1215BigInt(
	items: readonly AdvanceOffsetItemInput[],
	advanceOffsetKopecks: bigint,
	vatRounding: VatRoundingMode = "half_up",
): {
	readonly lines: readonly AdvanceOffsetAllocatedLine[];
	readonly tag1215_totalAdvanceOffsetKopecks: bigint;
	readonly totalPayableNowKopecks: bigint;
	readonly totalAdvanceVatKopecks: bigint;
} {
	const weights = items.map((item) => item.netKopecks);
	const offsets = allocateHamiltonWeightsBigInt(advanceOffsetKopecks, weights, {
		capToWeights: true,
	});

	let totalAdvance = 0n;
	let totalPayableNow = 0n;
	let totalAdvanceVat = 0n;

	const lines: AdvanceOffsetAllocatedLine[] = items.map((item, idx) => {
		const offset = offsets[idx] ?? 0n;
		const payableNow = item.netKopecks - offset;
		const spec = getVatRateSpec(item.vatRate);
		const advanceVat = computeVatExtractionBigInt(offset, spec.advanceRate, vatRounding);
		totalAdvance += offset;
		totalPayableNow += payableNow;
		totalAdvanceVat += advanceVat;
		return {
			lineId: item.lineId,
			netKopecks: item.netKopecks,
			advanceOffsetTag1215Kopecks: offset,
			payableNowKopecks: payableNow,
			advanceVatRate: spec.advanceRate,
			advanceVatKopecks: advanceVat,
		};
	});

	return {
		lines,
		tag1215_totalAdvanceOffsetKopecks: totalAdvance,
		totalPayableNowKopecks: totalPayableNow,
		totalAdvanceVatKopecks: totalAdvanceVat,
	};
}

export interface MixedReceiptBigIntTenders {
	readonly cashKopecks: bigint;
	readonly cardKopecks: bigint;
	readonly sbpKopecks: bigint;
	/** FFD 1.2 Tag 1215: advance/prepayment offset */
	readonly advanceKopecks: bigint;
	readonly creditKopecks: bigint;
}

export interface MixedVatReceiptItemInput {
	readonly lineId: string;
	readonly lineNo?: number | undefined;
	readonly name: string;
	readonly unitPriceKopecks: bigint;
	readonly quantity: bigint | number;
	readonly lineDiscountKopecks?: bigint | undefined;
	readonly allowCheckDiscount?: boolean | undefined;
	readonly vatRate: HamiltonVatRateInput;
	readonly isMedicalArt149?: boolean | undefined;
}

export interface SplitMixedVatReceiptInput {
	readonly items: readonly MixedVatReceiptItemInput[];
	readonly globalDiscountKopecks?: bigint | undefined;
	readonly loyaltyBonusKopecks?: bigint | undefined;
	/** Optional explicit target total (e.g. partial payment on an invoice); when omitted equals net after discounts & bonuses. */
	readonly partialPaymentTargetKopecks?: bigint | undefined;
	readonly tenders: MixedReceiptBigIntTenders;
	readonly vatRounding?: VatRoundingMode | undefined;
	/** When true (default), splits multi-quantity lines whose net is not divisible by quantity so unitPrice * qty === net (tag 1079 * 1023 === 1043). */
	readonly splitIndivisibleQuantities?: boolean | undefined;
}

export interface MixedVatAllocatedLineBigInt {
	readonly lineNo: number;
	readonly lineId: string;
	readonly sourceLineId: string;
	readonly name: string;
	readonly vatRate: CanonicalHamiltonVatRate;
	readonly tag1199: number | null;
	readonly jurisdiction: "RU" | "KZ";
	readonly isMedicalArt149: boolean;
	readonly quantity: bigint;
	readonly unitPriceKopecks: bigint;
	readonly grossKopecks: bigint;
	readonly lineDiscountKopecks: bigint;
	readonly checkDiscountKopecks: bigint;
	readonly loyaltyBonusKopecks: bigint;
	readonly netKopecks: bigint;
	readonly vatAmountKopecks: bigint;
	readonly tenders: MixedReceiptBigIntTenders;
}

/**
 * FFD 1.2 Tag 1115 item (per FNS Order ED-7-20/1038@):
 * Tag 1119 (taxable base for VAT rate) + Tag 1120 (VAT sum for rate) + Tag 1199 (rate code).
 */
export interface Ffd12Tag1119VatSummaryEntry {
	readonly vatRate: CanonicalHamiltonVatRate;
	readonly tag1199_vatRateCode: number | null;
	readonly jurisdiction: "RU" | "KZ";
	readonly tag1119_taxableBaseKopecks: bigint;
	readonly tag1120_vatAmountKopecks: bigint;
}

export interface Ffd12MixedReceiptSummaryBigInt {
	/** Tag 10531 / Tag 1020: Receipt grand total (strictly equals SUM(lines.netKopecks) and SUM(tenders)) */
	readonly tag10531_receiptTotalKopecks: bigint;
	/** Tag 1105: Total turnover without VAT (Art. 149 medical services) */
	readonly tag1105_withoutVatBaseKopecks: bigint;
	/** Tag 1183: Receipt sum without VAT (mirrors Tag 1105 per FFD 1.2) */
	readonly tag1183_withoutVatSumKopecks: bigint;
	/** Tag 1104: Total turnover at 0% VAT */
	readonly tag1104_vat0BaseKopecks: bigint;
	/** Tag 1115: Structured per-rate VAT breakdown (Tag 1199 + Tag 1119 + Tag 1120) */
	readonly tag1115_vatTotals: readonly Ffd12Tag1119VatSummaryEntry[];
	/** Tag 1215: Total advance/prepayment offset applied to receipt */
	readonly tag1215_advanceOffsetKopecks: bigint;
	/** Total extracted VAT across all taxable lines */
	readonly totalVatKopecks: bigint;
	/** Mathematical proof invariant: SUM(lines.netKopecks) - tag10531_receiptTotalKopecks === 0n */
	readonly invariantDeltaKopecks: 0n;
}

export interface SplitMixedVatReceiptResult {
	readonly lines: readonly MixedVatAllocatedLineBigInt[];
	readonly totalGrossKopecks: bigint;
	readonly totalDiscountKopecks: bigint;
	readonly totalBonusKopecks: bigint;
	readonly totalNetKopecks: bigint;
	readonly totalVatKopecks: bigint;
	readonly tenders: MixedReceiptBigIntTenders;
	readonly ffd12Summary: Ffd12MixedReceiptSummaryBigInt;
}

function toBigIntQuantity(qty: bigint | number, lineId: string): bigint {
	if (typeof qty === "bigint") {
		if (qty <= 0n) {
			throw new RangeError(`Quantity must be > 0n on line ${lineId}`);
		}
		return qty;
	}
	if (!Number.isInteger(qty) || qty <= 0) {
		throw new RangeError(`Quantity must be a positive integer on line ${lineId}, received ${qty}`);
	}
	return BigInt(qty);
}

function sumBigIntTenders(tenders: MixedReceiptBigIntTenders): bigint {
	if (
		tenders.cashKopecks < 0n ||
		tenders.cardKopecks < 0n ||
		tenders.sbpKopecks < 0n ||
		tenders.advanceKopecks < 0n ||
		tenders.creditKopecks < 0n
	) {
		throw new RangeError("Negative tender amounts are forbidden");
	}
	return (
		tenders.cashKopecks +
		tenders.cardKopecks +
		tenders.sbpKopecks +
		tenders.advanceKopecks +
		tenders.creditKopecks
	);
}

/**
 * 2D sequential residual Hamilton-Hare tender matrix allocator in pure BigInt.
 * Guarantees BOTH:
 * - Row sums: sum(tenders[i]) === lineNets[i]
 * - Column sums: sum(tenders[*].channel) === totalTenders.channel
 */
export function allocateBigIntTenderMatrix(
	lineNets: readonly bigint[],
	totalTenders: MixedReceiptBigIntTenders,
): MixedReceiptBigIntTenders[] {
	const totalNet = lineNets.reduce((acc, v) => acc + v, 0n);
	const tenderSum = sumBigIntTenders(totalTenders);
	if (totalNet !== tenderSum) {
		throw new RangeError(
			`Tender sum (${tenderSum.toString()}) !== total line net (${totalNet.toString()})`,
		);
	}

	const remaining = [...lineNets];
	const allocChannel = (pool: bigint): bigint[] => {
		const parts = allocateHamiltonWeightsBigInt(pool, remaining, { capToWeights: true });
		for (let i = 0; i < remaining.length; i += 1) {
			remaining[i] = (remaining[i] ?? 0n) - (parts[i] ?? 0n);
		}
		return parts;
	};

	const cash = allocChannel(totalTenders.cashKopecks);
	const card = allocChannel(totalTenders.cardKopecks);
	const sbp = allocChannel(totalTenders.sbpKopecks);
	const advance = allocChannel(totalTenders.advanceKopecks);
	const credit = allocChannel(totalTenders.creditKopecks);

	for (let i = 0; i < remaining.length; i += 1) {
		if ((remaining[i] ?? 0n) !== 0n) {
			throw new HamiltonInvariantError(
				"TENDER_MATRIX_RESIDUAL",
				`Tender matrix residual ${(remaining[i] ?? 0n).toString()} at line ${i}`,
			);
		}
	}

	return lineNets.map((_, idx) => ({
		cashKopecks: cash[idx] ?? 0n,
		cardKopecks: card[idx] ?? 0n,
		sbpKopecks: sbp[idx] ?? 0n,
		advanceKopecks: advance[idx] ?? 0n,
		creditKopecks: credit[idx] ?? 0n,
	}));
}

/**
 * Full pure-BigInt mixed-VAT receipt allocator (FFD 1.2 + KZ VAT 12%).
 *
 * Pipeline:
 * 1. Compute line gross = unitPrice * qty, subtract per-line discounts.
 * 2. Allocate global check discount across eligible lines via Hamilton-Hare.
 * 3. Allocate loyalty bonus across remaining net via Hamilton-Hare.
 * 4. If partialPaymentTargetKopecks is set, scale net lines proportionally to targetTotalKop.
 * 5. Allocate 2D tender matrix M[line][cash|card|sbp|advance(1215)|credit].
 * 6. Split multi-quantity lines when net % qty !== 0n so unitPrice * qty === net identically in pure BigInt.
 * 7. Extract VAT per line & build FFD 1.2 tags 1105/1183, 1104, 1115/1119/1120, 1215, 10531.
 * 8. Runtime invariant assertion: SUM(lines.netKopecks) === targetTotalKop (delta === 0n).
 */
export function splitMixedVatReceiptBigInt(
	input: SplitMixedVatReceiptInput,
): SplitMixedVatReceiptResult {
	if (input.items.length === 0) {
		throw new RangeError("splitMixedVatReceiptBigInt requires at least 1 item");
	}
	const globalDiscountKopecks = input.globalDiscountKopecks ?? 0n;
	const loyaltyBonusKopecks = input.loyaltyBonusKopecks ?? 0n;
	if (globalDiscountKopecks < 0n || loyaltyBonusKopecks < 0n) {
		throw new RangeError("globalDiscountKopecks and loyaltyBonusKopecks must be >= 0n");
	}
	const vatRounding: VatRoundingMode = input.vatRounding ?? "half_up";
	const splitIndivisible = input.splitIndivisibleQuantities !== false;

	const quantities: bigint[] = [];
	const discountItems: DiscountAllocatableItem[] = [];
	for (const item of input.items) {
		const qty = toBigIntQuantity(item.quantity, item.lineId);
		if (item.unitPriceKopecks < 0n) {
			throw new RangeError(`unitPriceKopecks must be >= 0n on line ${item.lineId}`);
		}
		quantities.push(qty);
		discountItems.push({
			lineId: item.lineId,
			grossKopecks: item.unitPriceKopecks * qty,
			lineDiscountKopecks: item.lineDiscountKopecks ?? 0n,
			allowCheckDiscount: item.allowCheckDiscount,
		});
	}

	const discounted = allocateDiscountBigInt(discountItems, globalDiscountKopecks);
	const afterDiscounts = discounted.lines.map((l) => l.netKopecks);

	const bonusParts = allocateHamiltonWeightsBigInt(loyaltyBonusKopecks, afterDiscounts, {
		capToWeights: true,
	});
	const prePartialNets = afterDiscounts.map((net, idx) => net - (bonusParts[idx] ?? 0n));
	const prePartialSum = prePartialNets.reduce((acc, v) => acc + v, 0n);

	const targetTotalKop =
		input.partialPaymentTargetKopecks !== undefined
			? input.partialPaymentTargetKopecks
			: prePartialSum;

	const lineNets =
		input.partialPaymentTargetKopecks !== undefined
			? allocateHamiltonWeightsBigInt(targetTotalKop, prePartialNets, {
					capToWeights: targetTotalKop <= prePartialSum,
				})
			: prePartialNets;

	const tenderRows = allocateBigIntTenderMatrix(lineNets, input.tenders);

	const emitted: MixedVatAllocatedLineBigInt[] = [];
	let emittedLineNo = 1;

	for (let i = 0; i < input.items.length; i += 1) {
		const item = input.items[i];
		const discLine = discounted.lines[i];
		if (!item || !discLine) continue;

		const qty = quantities[i] ?? 1n;
		const bonus = bonusParts[i] ?? 0n;
		const net = lineNets[i] ?? 0n;
		const tenders = tenderRows[i] ?? {
			cashKopecks: 0n,
			cardKopecks: 0n,
			sbpKopecks: 0n,
			advanceKopecks: 0n,
			creditKopecks: 0n,
		};
		const spec = getVatRateSpec(item.vatRate);
		const isArt149 = item.isMedicalArt149 ?? spec.isArt149Exempt;

		const baseUnit = net / qty;
		const rem = net % qty;

		if (!splitIndivisible || rem === 0n || qty === 1n) {
			const effectiveUnit = rem === 0n ? baseUnit : net;
			const effectiveQty = rem === 0n ? qty : 1n;
			const vatAmount = computeVatExtractionBigInt(net, spec.rate, vatRounding);
			emitted.push({
				lineNo: item.lineNo ?? emittedLineNo,
				lineId: item.lineId,
				sourceLineId: item.lineId,
				name: item.name,
				vatRate: spec.rate,
				tag1199: spec.tag1199,
				jurisdiction: spec.jurisdiction,
				isMedicalArt149: isArt149,
				quantity: effectiveQty,
				unitPriceKopecks: effectiveUnit,
				grossKopecks: discLine.grossKopecks,
				lineDiscountKopecks: discLine.lineDiscountKopecks,
				checkDiscountKopecks: discLine.checkDiscountKopecks,
				loyaltyBonusKopecks: bonus,
				netKopecks: net,
				vatAmountKopecks: vatAmount,
				tenders,
			});
			emittedLineNo += 1;
			continue;
		}

		// Pure BigInt Quantity Splitter: qLow units at baseUnit, qHigh = rem units at baseUnit + 1n
		const qHigh = rem;
		const qLow = qty - qHigh;
		const netLow = qLow * baseUnit;
		const netHigh = qHigh * (baseUnit + 1n);
		const subNets: readonly bigint[] = [netLow, netHigh];

		const subLineDiscounts = allocateHamiltonWeightsBigInt(discLine.lineDiscountKopecks, subNets, {
			capToWeights: false,
		});
		const subCheckDiscounts = allocateHamiltonWeightsBigInt(discLine.checkDiscountKopecks, subNets, {
			capToWeights: false,
		});
		const subBonuses = allocateHamiltonWeightsBigInt(bonus, subNets, {
			capToWeights: false,
		});
		const subGross = allocateHamiltonWeightsBigInt(discLine.grossKopecks, subNets, {
			capToWeights: false,
		});
		const subTenders = allocateBigIntTenderMatrix(subNets, tenders);

		const subParts = [
			{
				suffix: "#1",
				qty: qLow,
				unit: baseUnit,
				net: netLow,
				gross: subGross[0] ?? 0n,
				lineDisc: subLineDiscounts[0] ?? 0n,
				checkDisc: subCheckDiscounts[0] ?? 0n,
				bonus: subBonuses[0] ?? 0n,
				tenders: subTenders[0],
			},
			{
				suffix: "#2",
				qty: qHigh,
				unit: baseUnit + 1n,
				net: netHigh,
				gross: subGross[1] ?? 0n,
				lineDisc: subLineDiscounts[1] ?? 0n,
				checkDisc: subCheckDiscounts[1] ?? 0n,
				bonus: subBonuses[1] ?? 0n,
				tenders: subTenders[1],
			},
		];

		for (const part of subParts) {
			if (part.qty <= 0n || !part.tenders) continue;
			const vatAmount = computeVatExtractionBigInt(part.net, spec.rate, vatRounding);
			emitted.push({
				lineNo: emittedLineNo,
				lineId: `${item.lineId}${part.suffix}`,
				sourceLineId: item.lineId,
				name: item.name,
				vatRate: spec.rate,
				tag1199: spec.tag1199,
				jurisdiction: spec.jurisdiction,
				isMedicalArt149: isArt149,
				quantity: part.qty,
				unitPriceKopecks: part.unit,
				grossKopecks: part.gross,
				lineDiscountKopecks: part.lineDisc,
				checkDiscountKopecks: part.checkDisc,
				loyaltyBonusKopecks: part.bonus,
				netKopecks: part.net,
				vatAmountKopecks: vatAmount,
				tenders: part.tenders,
			});
			emittedLineNo += 1;
		}
	}

	let totalGrossKopecks = 0n;
	let totalDiscountKopecks = 0n;
	let totalBonusKopecks = 0n;
	let totalNetKopecks = 0n;
	let totalVatKopecks = 0n;
	let tag1105WithoutVatBase = 0n;
	let tag1104Vat0Base = 0n;

	const vatBuckets = new Map<
		CanonicalHamiltonVatRate,
		{
			readonly vatRate: CanonicalHamiltonVatRate;
			readonly tag1199_vatRateCode: number | null;
			readonly jurisdiction: "RU" | "KZ";
			taxableBaseKopecks: bigint;
			vatAmountKopecks: bigint;
		}
	>();

	for (const line of emitted) {
		if (line.unitPriceKopecks * line.quantity !== line.netKopecks) {
			throw new HamiltonInvariantError(
				"LINE_UNIT_TIMES_QTY_MISMATCH",
				`Line ${line.lineId}: ${line.unitPriceKopecks.toString()} * ${line.quantity.toString()} !== ${line.netKopecks.toString()}`,
			);
		}
		totalGrossKopecks += line.grossKopecks;
		totalDiscountKopecks += line.lineDiscountKopecks + line.checkDiscountKopecks;
		totalBonusKopecks += line.loyaltyBonusKopecks;
		totalNetKopecks += line.netKopecks;
		totalVatKopecks += line.vatAmountKopecks;

		if (line.vatRate === "none") {
			tag1105WithoutVatBase += line.netKopecks;
		} else if (line.vatRate === "vat0") {
			tag1104Vat0Base += line.netKopecks;
		} else {
			const bucket = vatBuckets.get(line.vatRate);
			if (bucket) {
				bucket.taxableBaseKopecks += line.netKopecks;
				bucket.vatAmountKopecks += line.vatAmountKopecks;
			} else {
				vatBuckets.set(line.vatRate, {
					vatRate: line.vatRate,
					tag1199_vatRateCode: line.tag1199,
					jurisdiction: line.jurisdiction,
					taxableBaseKopecks: line.netKopecks,
					vatAmountKopecks: line.vatAmountKopecks,
				});
			}
		}
	}

	if (totalNetKopecks !== targetTotalKop) {
		throw new HamiltonInvariantError(
			"RECEIPT_TOTAL_INVARIANT_VIOLATED",
			`SUM(lines.netKopecks)=${totalNetKopecks.toString()} !== targetTotalKop=${targetTotalKop.toString()}`,
		);
	}

	const tag1115VatTotals: Ffd12Tag1119VatSummaryEntry[] = [...vatBuckets.values()].map((b) => ({
		vatRate: b.vatRate,
		tag1199_vatRateCode: b.tag1199_vatRateCode,
		jurisdiction: b.jurisdiction,
		tag1119_taxableBaseKopecks: b.taxableBaseKopecks,
		tag1120_vatAmountKopecks: b.vatAmountKopecks,
	}));

	return {
		lines: emitted,
		totalGrossKopecks,
		totalDiscountKopecks,
		totalBonusKopecks,
		totalNetKopecks,
		totalVatKopecks,
		tenders: input.tenders,
		ffd12Summary: {
			tag10531_receiptTotalKopecks: totalNetKopecks,
			tag1105_withoutVatBaseKopecks: tag1105WithoutVatBase,
			tag1183_withoutVatSumKopecks: tag1105WithoutVatBase,
			tag1104_vat0BaseKopecks: tag1104Vat0Base,
			tag1115_vatTotals: tag1115VatTotals,
			tag1215_advanceOffsetKopecks: input.tenders.advanceKopecks,
			totalVatKopecks,
			invariantDeltaKopecks: 0n,
		},
	};
}

export interface RefundableLineStateBigInt {
	readonly lineId: string;
	readonly vatRate: HamiltonVatRateInput;
	readonly paidTenders: MixedReceiptBigIntTenders;
	readonly alreadyRefundedTenders: MixedReceiptBigIntTenders;
}

export interface PartialRefundLineAllocationBigInt {
	readonly lineId: string;
	readonly vatRate: CanonicalHamiltonVatRate;
	readonly refundTotalKopecks: bigint;
	readonly refundVatKopecks: bigint;
	readonly refundTenders: MixedReceiptBigIntTenders;
	readonly remainingAfterRefundTenders: MixedReceiptBigIntTenders;
}

/**
 * Pure-BigInt Monotonic Remaining Cell Refund Allocator.
 * Supports arbitrary chains of partial refunds across mixed tenders and mixed VAT rates,
 * guaranteeing 0n over-refund per tender cell and SUM(lines.refundTotalKopecks) === targetRefundKopecks.
 */
export function allocatePartialRefundBigInt(
	lines: readonly RefundableLineStateBigInt[],
	targetRefundKopecks: bigint,
	vatRounding: VatRoundingMode = "half_up",
): {
	readonly lines: readonly PartialRefundLineAllocationBigInt[];
	readonly totalRefundKopecks: bigint;
	readonly totalRefundVatKopecks: bigint;
	readonly totalRefundTenders: MixedReceiptBigIntTenders;
} {
	if (targetRefundKopecks < 0n) {
		throw new RangeError(`targetRefundKopecks must be >= 0n, received ${targetRefundKopecks.toString()}`);
	}

	const remainingPerLine: bigint[] = [];
	const remainingCells: MixedReceiptBigIntTenders[] = [];

	for (const line of lines) {
		const remCash = line.paidTenders.cashKopecks - line.alreadyRefundedTenders.cashKopecks;
		const remCard = line.paidTenders.cardKopecks - line.alreadyRefundedTenders.cardKopecks;
		const remSbp = line.paidTenders.sbpKopecks - line.alreadyRefundedTenders.sbpKopecks;
		const remAdv = line.paidTenders.advanceKopecks - line.alreadyRefundedTenders.advanceKopecks;
		const remCred = line.paidTenders.creditKopecks - line.alreadyRefundedTenders.creditKopecks;
		if (remCash < 0n || remCard < 0n || remSbp < 0n || remAdv < 0n || remCred < 0n) {
			throw new RangeError(`Already refunded exceeds paid tenders on line ${line.lineId}`);
		}
		remainingCells.push({
			cashKopecks: remCash,
			cardKopecks: remCard,
			sbpKopecks: remSbp,
			advanceKopecks: remAdv,
			creditKopecks: remCred,
		});
		remainingPerLine.push(remCash + remCard + remSbp + remAdv + remCred);
	}

	const lineRefunds = allocateHamiltonWeightsBigInt(targetRefundKopecks, remainingPerLine, {
		capToWeights: true,
	});

	let totalRefundKopecks = 0n;
	let totalRefundVatKopecks = 0n;
	let sumCash = 0n;
	let sumCard = 0n;
	let sumSbp = 0n;
	let sumAdv = 0n;
	let sumCred = 0n;

	const resultLines: PartialRefundLineAllocationBigInt[] = lines.map((line, idx) => {
		const lineRefund = lineRefunds[idx] ?? 0n;
		const rem = remainingCells[idx] ?? {
			cashKopecks: 0n,
			cardKopecks: 0n,
			sbpKopecks: 0n,
			advanceKopecks: 0n,
			creditKopecks: 0n,
		};
		const cellAlloc = allocateHamiltonWeightsBigInt(
			lineRefund,
			[rem.cashKopecks, rem.cardKopecks, rem.sbpKopecks, rem.advanceKopecks, rem.creditKopecks],
			{ capToWeights: true },
		);
		const refundTenders: MixedReceiptBigIntTenders = {
			cashKopecks: cellAlloc[0] ?? 0n,
			cardKopecks: cellAlloc[1] ?? 0n,
			sbpKopecks: cellAlloc[2] ?? 0n,
			advanceKopecks: cellAlloc[3] ?? 0n,
			creditKopecks: cellAlloc[4] ?? 0n,
		};
		const remainingAfterRefundTenders: MixedReceiptBigIntTenders = {
			cashKopecks: rem.cashKopecks - refundTenders.cashKopecks,
			cardKopecks: rem.cardKopecks - refundTenders.cardKopecks,
			sbpKopecks: rem.sbpKopecks - refundTenders.sbpKopecks,
			advanceKopecks: rem.advanceKopecks - refundTenders.advanceKopecks,
			creditKopecks: rem.creditKopecks - refundTenders.creditKopecks,
		};
		const canonicalRate = normalizeHamiltonVatRate(line.vatRate);
		if (!canonicalRate) {
			throw new RangeError(`Unsupported VAT rate on line ${line.lineId}: ${String(line.vatRate)}`);
		}
		const refundVatKopecks = computeVatExtractionBigInt(lineRefund, canonicalRate, vatRounding);

		totalRefundKopecks += lineRefund;
		totalRefundVatKopecks += refundVatKopecks;
		sumCash += refundTenders.cashKopecks;
		sumCard += refundTenders.cardKopecks;
		sumSbp += refundTenders.sbpKopecks;
		sumAdv += refundTenders.advanceKopecks;
		sumCred += refundTenders.creditKopecks;

		return {
			lineId: line.lineId,
			vatRate: canonicalRate,
			refundTotalKopecks: lineRefund,
			refundVatKopecks,
			refundTenders,
			remainingAfterRefundTenders,
		};
	});

	if (totalRefundKopecks !== targetRefundKopecks) {
		throw new HamiltonInvariantError(
			"REFUND_TOTAL_INVARIANT_VIOLATED",
			`SUM(refunds)=${totalRefundKopecks.toString()} !== target=${targetRefundKopecks.toString()}`,
		);
	}

	return {
		lines: resultLines,
		totalRefundKopecks,
		totalRefundVatKopecks,
		totalRefundTenders: {
			cashKopecks: sumCash,
			cardKopecks: sumCard,
			sbpKopecks: sumSbp,
			advanceKopecks: sumAdv,
			creditKopecks: sumCred,
		},
	};
}
