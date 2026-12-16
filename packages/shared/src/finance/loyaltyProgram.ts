/**
 * DENTE Dental CRM — Statutory Dental Loyalty, Cashback & Gift Certificate Engine
 *
 * Statutory 54-FZ Fiscal Receipt Split, Hamilton / Hare-Niemeyer Largest Remainder
 * Line-Item Discount Distribution, Luhn 16-Digit Certificate Serials, and Family Points Pooling.
 */

import {
	kopecksToRubles,
	rublesToKopecks,
	distributeDiscountProportionally,
} from "../fiscal/kopecksArithmetic.js";
import { percentageOfKopecks, toExactKopecks, basisPointsFromPercent } from "../money.js";

export type LoyaltyTierId = "silver" | "gold" | "platinum" | "family";

export interface LoyaltyTierDefinition {
	readonly id: LoyaltyTierId;
	readonly nameRu: string;
	readonly cashbackPercent: number; // e.g. 3%, 5%, 10%
	readonly maxInvoiceCoveragePercent: number; // max % of invoice payable with points (e.g. 30%, 50%, 70%)
	readonly minLifetimeSpentKop: number; // in kopecks
	readonly minLifetimeSpentRub: number;
	readonly badgeColor: string;
	readonly perksRu: readonly string[];
}

export const LOYALTY_TIER_PRESETS: readonly LoyaltyTierDefinition[] = [
	{
		id: "silver",
		nameRu: "Серебряный (Базовый)",
		cashbackPercent: 3,
		maxInvoiceCoveragePercent: 30,
		minLifetimeSpentKop: 0,
		minLifetimeSpentRub: 0,
		badgeColor: "#94a3b8",
		perksRu: [
			"3% кешбэк баллами на все терапевтические и гигиенические услуги",
			"Оплата бонусами до 30% стоимости чека",
			"Срок действия баллов: 12 месяцев",
		],
	},
	{
		id: "gold",
		nameRu: "Золотой (Постоянный)",
		cashbackPercent: 5,
		maxInvoiceCoveragePercent: 50,
		minLifetimeSpentKop: 15000000, // 150 000 ₽
		minLifetimeSpentRub: 150000,
		badgeColor: "#eab308",
		perksRu: [
			"5% кешбэк баллами со всех услуг клиники",
			"Оплата бонусами до 50% стоимости чека",
			"Бесплатная ежегодная 3D-диагностика (ОПТГ)",
			"Приоритетная запись к ведущим специалистам",
		],
	},
	{
		id: "platinum",
		nameRu: "Платиновый (VIP)",
		cashbackPercent: 10,
		maxInvoiceCoveragePercent: 70,
		minLifetimeSpentKop: 40000000, // 400 000 ₽
		minLifetimeSpentRub: 400000,
		badgeColor: "#06b6d4",
		perksRu: [
			"10% кешбэк баллами на весь чек",
			"Оплата бонусами до 70% стоимости лечения",
			"Приоритетная связь с лечащим врачом",
			"Бесплатная семейная гигиена 1 раз в год",
		],
	},
	{
		id: "family",
		nameRu: "Семейный (Единый пул)",
		cashbackPercent: 7,
		maxInvoiceCoveragePercent: 50,
		minLifetimeSpentKop: 0, // Activated upon creating family group
		minLifetimeSpentRub: 0,
		badgeColor: "#8b5cf6",
		perksRu: [
			"7% кешбэк со счетов всех членов семьи в единый баланс",
			"Оплата бонусами до 50% любого счета семьи",
			"Возможность списания баллов детьми и пожилыми родителями",
		],
	},
];

export interface LoyaltyAccrualInput {
	readonly grossInvoiceKop: number;
	readonly discountKop?: number | undefined;
	readonly pointsRedeemedKop?: number | undefined;
	readonly certificateRedeemedKop?: number | undefined;
	readonly excludedFromAccrualKop?: number | undefined;
	readonly tierId: LoyaltyTierId;
	readonly customCashbackPercent?: number | undefined;
}

export interface LoyaltyAccrualResult {
	readonly grossInvoiceKop: number;
	readonly totalDeductionsKop: number;
	readonly paidOutOfPocketKop: number;
	readonly excludedFromAccrualKop: number;
	readonly eligibleBaseKop: number;
	readonly cashbackPercent: number;
	readonly accruedPointsKop: number;
	readonly accruedPointsRub: number;
	readonly tierId: LoyaltyTierId;
	readonly tierNameRu: string;
}

export interface LineItemForRedemption {
	readonly id: string;
	readonly name: string;
	readonly priceKop: number;
	readonly quantity: number;
	readonly isExcludedFromLoyalty?: boolean | undefined;
}

export interface LoyaltyRedemptionInput {
	readonly items: readonly LineItemForRedemption[];
	readonly availablePointsBalanceRub: number;
	readonly requestedPointsRub: number;
	readonly tierId: LoyaltyTierId;
	readonly customMaxCoveragePercent?: number | undefined;
}

export interface ItemDiscountSplitResult {
	readonly id: string;
	readonly name: string;
	readonly grossKop: number;
	readonly discountKop: number;
	readonly netPayableKop: number;
	readonly pricePerUnitNetKop: number;
}

export interface LoyaltyRedemptionResult {
	readonly grossInvoiceKop: number;
	readonly eligibleBaseKop: number;
	readonly excludedBaseKop: number;
	readonly maxCoveragePercent: number;
	readonly maxAllowedPointsRub: number;
	readonly actualRedeemedPointsRub: number;
	readonly actualRedeemedPointsKop: number;
	readonly remainingPointsBalanceRub: number;
	readonly netPayableKop: number;
	readonly netPayableRub: number;
	readonly lineItemsDiscounts: readonly ItemDiscountSplitResult[];
	readonly fiscal54FzSplit: {
		readonly tag1031CashKop: number;
		readonly tag1081ElectronicKop: number;
		readonly tag1215AdvanceOffsetBonusKop: number;
		readonly tag1043LineDiscountsTotalKop: number;
	};
}

/**
 * Retrieves tier definition by ID.
 */
export function getLoyaltyTierDefinition(tierId: LoyaltyTierId): LoyaltyTierDefinition {
	const found = LOYALTY_TIER_PRESETS.find((t) => t.id === tierId);
	if (found) return found;
	const defaultTier = LOYALTY_TIER_PRESETS[0];
	if (!defaultTier) {
		throw new Error("LOYALTY_TIER_PRESETS is empty");
	}
	return defaultTier;
}

/**
 * 1. Calculates kopeck-exact loyalty cashback points accrual on paid invoice.
 */
export function calculateLoyaltyAccrual(input: LoyaltyAccrualInput): LoyaltyAccrualResult {
	const discountKop = Math.max(0, input.discountKop ?? 0);
	const pointsRedeemedKop = Math.max(0, input.pointsRedeemedKop ?? 0);
	const certRedeemedKop = Math.max(0, input.certificateRedeemedKop ?? 0);
	const excludedKop = Math.max(0, input.excludedFromAccrualKop ?? 0);

	const totalDeductionsKop = discountKop + pointsRedeemedKop + certRedeemedKop;
	const paidOutOfPocketKop = Math.max(0, input.grossInvoiceKop - totalDeductionsKop);
	const eligibleBaseKop = Math.max(0, paidOutOfPocketKop - excludedKop);

	const tier = getLoyaltyTierDefinition(input.tierId);
	const cashbackPercent = input.customCashbackPercent ?? tier.cashbackPercent;

	const accruedPointsKop = percentageOfKopecks(toExactKopecks(eligibleBaseKop), basisPointsFromPercent(cashbackPercent));
	const accruedPointsRub = Math.round(kopecksToRubles(accruedPointsKop));

	return {
		grossInvoiceKop: input.grossInvoiceKop,
		totalDeductionsKop,
		paidOutOfPocketKop,
		excludedFromAccrualKop: excludedKop,
		eligibleBaseKop,
		cashbackPercent,
		accruedPointsKop,
		accruedPointsRub,
		tierId: tier.id,
		tierNameRu: tier.nameRu,
	};
}

/**
 * 2. Calculates 54-FZ statutory line-item discount distribution (Tag 1043)
 * using the Hamilton / Hare-Niemeyer largest remainder method.
 * Guarantees zero floating point error and exact penny matching on receipt rows.
 */
export function calculateLoyaltyRedemption54Fz(
	input: LoyaltyRedemptionInput,
): LoyaltyRedemptionResult {
	let grossInvoiceKop = 0;
	let eligibleBaseKop = 0;
	let excludedBaseKop = 0;

	for (const item of input.items) {
		const lineGross = Math.max(0, Math.round(item.priceKop * (item.quantity || 1)));
		grossInvoiceKop += lineGross;
		if (item.isExcludedFromLoyalty) {
			excludedBaseKop += lineGross;
		} else {
			eligibleBaseKop += lineGross;
		}
	}

	const tier = getLoyaltyTierDefinition(input.tierId);
	const maxCoveragePercent = input.customMaxCoveragePercent ?? tier.maxInvoiceCoveragePercent;

	const maxAllowedKop = percentageOfKopecks(toExactKopecks(eligibleBaseKop), basisPointsFromPercent(maxCoveragePercent));
	const maxAllowedPointsRub = Math.floor(kopecksToRubles(maxAllowedKop));

	const rawAvailablePointsKop = rublesToKopecks(input.availablePointsBalanceRub);
	const redeemablePointsKop = rawAvailablePointsKop > 0 ? rawAvailablePointsKop : 0;
	const requestedPointsKop = Math.max(0, rublesToKopecks(input.requestedPointsRub));

	const actualRedeemedPointsKop = Math.min(
		redeemablePointsKop,
		requestedPointsKop,
		maxAllowedKop,
	);
	const actualRedeemedPointsRub = kopecksToRubles(actualRedeemedPointsKop);

	// Distribute redemption discount proportionally across eligible items
	const eligibleItems = input.items.filter((it) => !it.isExcludedFromLoyalty);
	const discountItemsInput = eligibleItems.map((it) => ({
		priceKopecks: it.priceKop,
		quantity: it.quantity || 1,
	}));

	const distributedDiscounts = distributeDiscountProportionally(
		discountItemsInput,
		actualRedeemedPointsKop,
	);

	let eligibleIdx = 0;
	const lineItemsDiscounts: ItemDiscountSplitResult[] = input.items.map((item) => {
		const lineGross = Math.max(0, Math.round(item.priceKop * (item.quantity || 1)));
		if (item.isExcludedFromLoyalty) {
			return {
				id: item.id,
				name: item.name,
				grossKop: lineGross,
				discountKop: 0,
				netPayableKop: lineGross,
				pricePerUnitNetKop: item.priceKop,
			};
		}

		const discountForLine = distributedDiscounts[eligibleIdx] ?? 0;
		eligibleIdx++;
		const netPayableKop = lineGross - discountForLine;
		const qty = item.quantity || 1;
		const pricePerUnitNetKop = Math.round(netPayableKop / qty);

		return {
			id: item.id,
			name: item.name,
			grossKop: lineGross,
			discountKop: discountForLine,
			netPayableKop,
			pricePerUnitNetKop,
		};
	});

	const netPayableKop = grossInvoiceKop - actualRedeemedPointsKop;
	const remainingPointsKop = rawAvailablePointsKop - actualRedeemedPointsKop;

	return {
		grossInvoiceKop,
		eligibleBaseKop,
		excludedBaseKop,
		maxCoveragePercent,
		maxAllowedPointsRub,
		actualRedeemedPointsRub,
		actualRedeemedPointsKop,
		remainingPointsBalanceRub: kopecksToRubles(remainingPointsKop),
		netPayableKop,
		netPayableRub: kopecksToRubles(netPayableKop),
		lineItemsDiscounts,
		fiscal54FzSplit: {
			tag1031CashKop: 0,
			tag1081ElectronicKop: netPayableKop,
			tag1215AdvanceOffsetBonusKop: actualRedeemedPointsKop,
			tag1043LineDiscountsTotalKop: actualRedeemedPointsKop,
		},
	};
}

/**
 * Calculates the canonical Luhn Modulo-10 check digit for an incomplete 15-digit number string.
 */
export function calculateLuhnModulo10CheckDigit(digits15: string): number {
	let sum = 0;
	for (let i = 0; i < 15; i++) {
		let d = parseInt(digits15[i] ?? "0", 10);
		if (i % 2 === 0) {
			d *= 2;
			if (d > 9) d -= 9;
		}
		sum += d;
	}
	return (10 - (sum % 10)) % 10;
}

function getCspRngDigit(): number {
	if (typeof globalThis !== "undefined" && globalThis.crypto?.getRandomValues) {
		const buf = new Uint8Array(1);
		globalThis.crypto.getRandomValues(buf);
		return (buf[0] ?? 0) % 10;
	}
	return (Date.now() + 7) % 10;
}

/**
 * 3. Generates a 16-digit gift certificate serial number with canonical Luhn Modulo-10 check digit.
 * Format: 7701-XXXX-XXXX-XXXC (7701 is Moscow Dental Clinic prefix)
 */
export function generateLuhn16Certificate(randomSeed?: number): string {
	const prefix = "7701";
	let digits = prefix;

	for (let i = 0; i < 11; i++) {
		const rand =
			randomSeed !== undefined
				? Math.abs(Math.floor(randomSeed * (i + 1) * 7)) % 10
				: getCspRngDigit();
		digits += rand.toString();
	}

	// Compute canonical Luhn Modulo-10 checksum digit
	const checkDigit = calculateLuhnModulo10CheckDigit(digits);
	digits += checkDigit.toString();

	return `${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8, 12)}-${digits.slice(12, 16)}`;
}

/**
 * Validates a 16-digit gift certificate serial number using the Luhn algorithm.
 */
export function validateLuhn16Certificate(formattedSerial: string): boolean {
	const cleaned = formattedSerial.replace(/[\s-]/g, "");
	if (!/^\d{16}$/.test(cleaned)) {
		return false;
	}

	let sum = 0;
	for (let i = 0; i < 16; i++) {
		let d = parseInt(cleaned[i] ?? "0", 10);
		if (i % 2 === 0) {
			d *= 2;
			if (d > 9) d -= 9;
		}
		sum += d;
	}
	return sum % 10 === 0;
}

