/**
 * DENTE Dental CRM — Statutory Currency Formatting & Ruble Financial Interfaces
 * Compacted per Mandates 8s, 8i, 8k (Russian outpatient 100% 54-FZ Ruble settlement).
 */

import { kopecksToNumericString, kopecksToRub, rubToKopecks } from "../fiscal/kopecksArithmetic.js";
import { basisPointsFromPercent } from "../money.js";
import {
	formatDateIsoInTimeZone,
	getClinicYear,
	resolveClinicTimeZone,
} from "../time/clinicTime.js";

const RATE_SCALE = 100_000_000n;
const BPS_SCALE = 10_000n;

function roundHalfUpBigIntDiv(numerator: bigint, denominator: bigint): bigint {
	if (denominator <= 0n) return 0n;
	if (numerator <= 0n) return 0n;
	return (numerator + denominator / 2n) / denominator;
}

export type SupportedCurrency = "RUB" | "USD" | "EUR" | "KZT" | "BYN" | "CNY" | "AED" | "GEL" | "AMD" | "UZS";

export interface CurrencyMetadata {
	readonly code: SupportedCurrency;
	readonly symbol: string;
	readonly nameRu: string;
	readonly nameEn: string;
	readonly nominal: number;
	readonly cbrRateRub: number;
	readonly minorUnitRatio: number;
	readonly minorUnitNameRu: string;
}

const cbr = (code: SupportedCurrency, symbol: string, nameRu: string, nameEn: string, nominal: number, cbrRateRub: number, minorUnitNameRu: string): CurrencyMetadata =>
	({ code, symbol, nameRu, nameEn, nominal, cbrRateRub, minorUnitRatio: 100, minorUnitNameRu });

export const CBR_CURRENCIES: Record<SupportedCurrency, CurrencyMetadata> = {
	RUB: cbr("RUB", "₽", "Российский рубль", "Russian Ruble", 1, 1.0, "копейка"),
	USD: cbr("USD", "$", "Доллар США", "US Dollar", 1, 91.5, "цент"),
	EUR: cbr("EUR", "€", "Евро", "Euro", 1, 99.8, "цент"),
	KZT: cbr("KZT", "₸", "Казахстанский тенге", "Kazakhstani Tenge", 100, 19.5, "тиын"),
	BYN: cbr("BYN", "Br", "Белорусский рубль", "Belarusian Ruble", 1, 28.2, "копейка"),
	CNY: cbr("CNY", "¥", "Китайский юань", "Chinese Yuan", 1, 12.8, "фынь"),
	AED: cbr("AED", "AED", "Дирхам ОАЭ", "UAE Dirham", 1, 24.9, "филс"),
	GEL: cbr("GEL", "₾", "Грузинский лари", "Georgian Lari", 1, 34.1, "тетри"),
	AMD: cbr("AMD", "֏", "Армянский драм", "Armenian Dram", 100, 23.4, "лума"),
	UZS: cbr("UZS", "so'm", "Узбекский сум", "Uzbek Som", 10000, 72.5, "тийин"),
};

export interface CurrencyConversionInput {
	readonly amountRubKopecks: number;
	readonly targetCurrency: SupportedCurrency;
	readonly customRateRub?: number | undefined;
	readonly bankSpreadPercent?: number | undefined;
}

export interface CurrencyConversionResult {
	readonly sourceRubKopecks: number;
	readonly sourceRubFormatted: string;
	readonly targetCurrency: SupportedCurrency;
	readonly targetSymbol: string;
	readonly nominal: number;
	readonly officialCbrRateRub: number;
	readonly effectiveRateRub: number;
	readonly bankSpreadPercent: number;
	readonly targetAmountMinor: number;
	readonly targetAmountDecimal: number;
	readonly targetFormatted: string;
}

export interface MedicalTourismQuoteItem {
	readonly serviceNameRu: string;
	readonly serviceNameEn: string;
	readonly code804n?: string | undefined;
	readonly quantity: number;
	readonly priceRub: number;
}

export interface MedicalTourismQuoteInput {
	readonly patientFullName: string;
	readonly countryRu: string;
	readonly countryEn: string;
	readonly targetCurrency: SupportedCurrency;
	readonly items: readonly MedicalTourismQuoteItem[];
	readonly discountRub?: number | undefined;
	readonly bankSpreadPercent?: number | undefined;
	readonly validDays?: number | undefined;
	readonly clinicNameRu?: string | undefined;
	readonly clinicNameEn?: string | undefined;
	readonly quoteSequenceNumber?: number | undefined;
	readonly quoteNumberOverride?: string | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly referenceDate?: Date | string | undefined;
}

const DEFAULT_QUOTE_SEQUENCE = 1000;

export function resetMedicalTourismQuoteSequence(_start = DEFAULT_QUOTE_SEQUENCE): void {
	// Stateless by design: callers must pass explicit quoteSequenceNumber / quoteNumberOverride.
}

export function getNextMedicalTourismQuoteSequence(): number {
	return DEFAULT_QUOTE_SEQUENCE;
}

export interface MedicalTourismQuoteResult {
	readonly quoteNumber: string;
	readonly patientFullName: string;
	readonly dateIso: string;
	readonly validUntilIso: string;
	readonly targetCurrency: SupportedCurrency;
	readonly targetSymbol: string;
	readonly officialCbrRate: number;
	readonly effectiveRate: number;
	readonly totalGrossRub: number;
	readonly totalGrossRubKopecks: number;
	readonly discountRub: number;
	readonly totalNetRub: number;
	readonly totalNetRubKopecks: number;
	readonly totalNetForeignDecimal: number;
	readonly totalNetForeignFormatted: string;
	readonly items: readonly { readonly serviceNameRu: string; readonly serviceNameEn: string; readonly quantity: number; readonly priceRub: number; readonly totalRub: number; readonly totalForeignDecimal: number; readonly totalForeignFormatted: string }[];
	readonly recommendedPaymentChannelsRu: readonly string[];
	readonly recommendedPaymentChannelsEn: readonly string[];
}

export function formatCurrencyAmount(amount: number, currency: SupportedCurrency, isMinorUnit = false): string {
	const meta = CBR_CURRENCIES[currency] ?? CBR_CURRENCIES.RUB;
	const num = (isMinorUnit ? amount / meta.minorUnitRatio : amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
	const symMap: Record<string, string> = { RUB: `${num.replace(/,/g, " ")} ₽`, USD: `$${num}`, EUR: `€${num}`, KZT: `${num.replace(/,/g, " ")} ₸`, BYN: `${num.replace(/,/g, " ")} Br`, CNY: `¥${num}`, AED: `${num} AED`, GEL: `${num} ₾`, AMD: `${num.replace(/,/g, " ")} ֏`, UZS: `${num.replace(/,/g, " ")} so'm` };
	return symMap[currency] ?? `${num} ${currency}`;
}

export function convertRubToForeignCurrency(input: CurrencyConversionInput): CurrencyConversionResult {
	const rubKop = Math.max(0, Math.round(input.amountRubKopecks));
	const meta = CBR_CURRENCIES[input.targetCurrency] ?? CBR_CURRENCIES.RUB;
	if (meta.code === "RUB") {
		const f = formatCurrencyAmount(kopecksToRub(rubKop), "RUB");
		return { sourceRubKopecks: rubKop, sourceRubFormatted: f, targetCurrency: "RUB", targetSymbol: "₽", nominal: 1, officialCbrRateRub: 1, effectiveRateRub: 1, bankSpreadPercent: 0, targetAmountMinor: rubKop, targetAmountDecimal: kopecksToRub(rubKop), targetFormatted: f };
	}
	const spread = Math.max(0, input.bankSpreadPercent ?? 0);
	const baseRate = input.customRateRub ?? meta.cbrRateRub;
	const baseRateScaled = BigInt(Math.max(1, Math.round(baseRate * Number(RATE_SCALE))));
	const spreadBps = BigInt(basisPointsFromPercent(spread));
	const effRateScaled = roundHalfUpBigIntDiv(baseRateScaled * (BPS_SCALE + spreadBps), BPS_SCALE);
	const effRate = Number(roundHalfUpBigIntDiv(effRateScaled * 10_000n, RATE_SCALE)) / 10_000;
	const targetMinorBig = roundHalfUpBigIntDiv(
		BigInt(rubKop) * BigInt(meta.nominal) * BigInt(meta.minorUnitRatio) * RATE_SCALE,
		effRateScaled * 100n,
	);
	const targetMinor = Number(targetMinorBig);
	const targetDec = targetMinor / meta.minorUnitRatio;
	return {
		sourceRubKopecks: rubKop, sourceRubFormatted: `${kopecksToNumericString(rubKop)} ₽`,
		targetCurrency: meta.code, targetSymbol: meta.symbol, nominal: meta.nominal,
		officialCbrRateRub: meta.cbrRateRub, effectiveRateRub: effRate,
		bankSpreadPercent: spread, targetAmountMinor: targetMinor, targetAmountDecimal: targetDec,
		targetFormatted: formatCurrencyAmount(targetDec, meta.code, false),
	};
}

export function convertForeignCurrencyToRub(params: { foreignAmountMinor: number; currency: SupportedCurrency; customRateRub?: number; bankSpreadPercent?: number }): { rubKopecks: number; rubDecimal: number; formattedRub: string } {
	const meta = CBR_CURRENCIES[params.currency] ?? CBR_CURRENCIES.RUB;
	const minor = Math.max(0, Math.round(params.foreignAmountMinor));
	if (meta.code === "RUB") return { rubKopecks: minor, rubDecimal: kopecksToRub(minor), formattedRub: `${kopecksToNumericString(minor)} ₽` };
	const spread = Math.max(0, params.bankSpreadPercent ?? 0);
	const baseRate = params.customRateRub ?? meta.cbrRateRub;
	const baseRateScaled = BigInt(Math.max(1, Math.round(baseRate * Number(RATE_SCALE))));
	const spreadBps = BigInt(basisPointsFromPercent(spread));
	const netFactor = BPS_SCALE > spreadBps ? BPS_SCALE - spreadBps : 0n;
	const effRateScaled = roundHalfUpBigIntDiv(baseRateScaled * netFactor, BPS_SCALE);
	const rubKopBig = roundHalfUpBigIntDiv(
		BigInt(minor) * effRateScaled * 100n,
		BigInt(meta.nominal) * BigInt(meta.minorUnitRatio) * RATE_SCALE,
	);
	const rubKop = Number(rubKopBig);
	const rubDec = kopecksToRub(rubKop);
	return { rubKopecks: rubKop, rubDecimal: rubDec, formattedRub: formatCurrencyAmount(rubDec, "RUB", false) };
}

export function calculateMedicalTourismQuote(input: MedicalTourismQuoteInput): MedicalTourismQuoteResult {
	const tz = resolveClinicTimeZone(input.clinicTimezone);
	const rawNow = input.referenceDate !== undefined ? new Date(input.referenceDate) : new Date();
	const now = Number.isNaN(rawNow.getTime()) ? new Date() : rawNow;
	const validUntil = new Date(now.getTime() + (input.validDays ?? 14) * 86400000);
	let grossKop = 0;
	for (const it of input.items) grossKop += rubToKopecks(it.priceRub || 0) * (it.quantity || 1);
	const discountKop = input.discountRub ? rubToKopecks(input.discountRub) : 0;
	const netKop = Math.max(0, grossKop - discountKop);
	const netConv = convertRubToForeignCurrency({ amountRubKopecks: netKop, targetCurrency: input.targetCurrency, bankSpreadPercent: input.bankSpreadPercent });
	const items = input.items.map((item) => {
		const lineKop = rubToKopecks(item.priceRub || 0) * (item.quantity || 1);
		const conv = convertRubToForeignCurrency({ amountRubKopecks: lineKop, targetCurrency: input.targetCurrency, bankSpreadPercent: input.bankSpreadPercent });
		return { serviceNameRu: item.serviceNameRu, serviceNameEn: item.serviceNameEn, quantity: item.quantity || 1, priceRub: item.priceRub, totalRub: kopecksToRub(lineKop), totalForeignDecimal: conv.targetAmountDecimal, totalForeignFormatted: conv.targetFormatted };
	});
	const seq = input.quoteSequenceNumber ?? getNextMedicalTourismQuoteSequence();
	const quoteYear = getClinicYear(tz, now);
	const quoteNumber = input.quoteNumberOverride || `MED-TOUR-${quoteYear}-${String(seq).padStart(4, "0")}`;
	return {
		quoteNumber,
		patientFullName: input.patientFullName, dateIso: formatDateIsoInTimeZone(now, tz), validUntilIso: formatDateIsoInTimeZone(validUntil, tz),
		targetCurrency: input.targetCurrency, targetSymbol: netConv.targetSymbol, officialCbrRate: netConv.officialCbrRateRub, effectiveRate: netConv.effectiveRateRub,
		totalGrossRub: kopecksToRub(grossKop), totalGrossRubKopecks: grossKop, discountRub: kopecksToRub(discountKop), totalNetRub: kopecksToRub(netKop), totalNetRubKopecks: netKop,
		totalNetForeignDecimal: netConv.targetAmountDecimal, totalNetForeignFormatted: netConv.targetFormatted, items,
		recommendedPaymentChannelsRu: ["Банковская карта МИР / UnionPay (оплата на терминале клиники)", "Оплата через СБП (Система быстрых платежей / QR-код)", "Прямой банковский перевод по реквизитам клиники (RUB/CNY)", "Наличный расчет в кассе клиники (RUB)"],
		recommendedPaymentChannelsEn: ["UnionPay / Mir International Bank Cards (POS Terminal at clinic)", "Fast Payment System (SBP Dynamic QR Code)", "Direct Bank Wire Transfer (RUB / CNY invoice)", "Cash settlement in clinic cashier desk (RUB)"],
	};
}

