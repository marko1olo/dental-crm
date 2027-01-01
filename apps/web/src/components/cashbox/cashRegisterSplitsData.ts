/**
 * apps/web/src/components/cashbox/cashRegisterSplitsData.ts
 *
 * Modular Reconciliation, Multi-Tender Remainder Allocation, Presets & Discounts.
 * Layer 4: Compliant with Mandate 8b (file size <= 400 lines) and integer kopeck precision.
 */

import {
	basisPointsFromPercent,
	formatDiscountPercent,
	formatMinorMoney,
	getCurrencySpec,
	kopecksToRubles,
	majorToMinorUnits,
	minorToMajorNumber,
	percentageOfKopecks,
	type WorldCurrencyCode,
} from "@dental/shared";
import { requireSafeKopecksNumber } from "../../utils/strictNumberParsing.js";
import { rubToKopecks, kopecksToRub } from "./cashRegisterCatalogData.js";

function safeRubToKopecksNumber(rub: number, field: string): number {
	return requireSafeKopecksNumber(rubToKopecks(rub), field);
}

export * from "./stageAdvanceCalculator.js";
export * from "./fiscalReceiptPayloadBuilder.js";
export * from "./fastCheckoutPresetEngine.js";

export type PaymentMethodTab =
	| "card"
	| "card_terminal"
	| "cash"
	| "sbp"
	| "sbp_qr"
	| "deposit"
	| "family"
	| "family_deposit"
	| "split"
	| "warranty"
	| "installment";

export interface CashboxReconciliationResult {
	readonly expectedCashRub: number;
	readonly expectedCashKop: number;
	readonly actualCashRub: number;
	readonly actualCashKop: number;
	readonly discrepancyRub: number;
	readonly discrepancyKop: number;
	readonly isBalanced: boolean;
	readonly statusRu: "Сбалансировано" | "Излишек" | "Недостача";
	readonly descriptionRu: string;
}

export interface MultiTenderStateRub {
	readonly cardRub?: number | undefined;
	readonly cashRub?: number | undefined;
	readonly sbpRub?: number | undefined;
	readonly depositRub?: number | undefined;
	readonly familyRub?: number | undefined;
	readonly certificateRub?: number | undefined;
	readonly bonusRub?: number | undefined;
	readonly dmsRub?: number | undefined;
}

export type TenderAllocationTarget =
	| "card"
	| "cash"
	| "sbp"
	| "deposit"
	| "family"
	| "certificate"
	| "bonus"
	| "dms"
	| "card_and_cash_5050";

export interface FastTenderPreset {
	readonly id: string;
	readonly title: string;
	readonly description: string;
	readonly tenders: MultiTenderStateRub;
}

export interface CashChangeResult {
	readonly totalDueRub: number;
	readonly receivedCashRub: number;
	readonly changeRub: number;
	readonly changeKopecks: number;
	readonly shortageRub: number;
	readonly shortageKopecks: number;
	readonly isExact: boolean;
	readonly isExactWithoutChange: boolean;
	readonly isInsufficient: boolean;
	readonly isShortage: boolean;
}

export interface ZeroDiscountCheckoutResult {
	readonly isZeroDue: boolean;
	readonly totalGrossRub: number;
	readonly totalDiscountRub: number;
	readonly totalNetRub: number;
	readonly totalNetKop: number;
	readonly status: "completed" | "ready_for_payment";
	readonly paymentStatus: "Оплачено (скидка 100%)" | "Ожидает оплаты";
	readonly statusBannerText: string;
	readonly bypassKktZeroReceipt: boolean;
	readonly fiscalSign: string;
	readonly receiptDocNumber: number;
}

export interface PaymentDiscountCalculation {
	readonly rawTotalDueRub: number;
	readonly discountRub: number;
	readonly discountKopecks: number;
	readonly totalDueRub: number;
	readonly totalDueKopecks: number;
	readonly effectiveDiscountPercent: number;
	readonly discountPercent: number;
	readonly isWarranty100: boolean;
}

export function reconcileShiftCounters(params: {
	readonly initialCashRub: number;
	readonly cashIncomeRub: number;
	readonly cashExpenseRub: number;
	readonly actualCashRub?: number | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}): CashboxReconciliationResult {
	const currencyCode: WorldCurrencyCode = params.currencyCode ?? "RUB";
	const locale = params.locale?.trim() || getCurrencySpec(currencyCode).defaultLocale;
	const fmtMinor = (minor: number | bigint) =>
		formatMinorMoney(minor, { currencyCode, locale });
	const initKop = requireSafeKopecksNumber(
		majorToMinorUnits(Math.max(0, params.initialCashRub || 0), currencyCode),
		"params.initialCashRub",
	);
	const incomeKop = requireSafeKopecksNumber(
		majorToMinorUnits(Math.max(0, params.cashIncomeRub || 0), currencyCode),
		"params.cashIncomeRub",
	);
	const expenseKop = requireSafeKopecksNumber(
		majorToMinorUnits(Math.max(0, params.cashExpenseRub || 0), currencyCode),
		"params.cashExpenseRub",
	);

	const expectedKop = Math.max(0, initKop + incomeKop - expenseKop);
	const expectedCashRub = minorToMajorNumber(expectedKop, currencyCode);

	const actualProvided = typeof params.actualCashRub === "number" && !Number.isNaN(params.actualCashRub);
	const actualKop = actualProvided && params.actualCashRub !== undefined
		? requireSafeKopecksNumber(
				majorToMinorUnits(Math.max(0, params.actualCashRub), currencyCode),
				"params.actualCashRub",
			)
		: expectedKop;
	const actualCashRub = minorToMajorNumber(actualKop, currencyCode);

	const discrepancyKop = actualKop - expectedKop;
	const discrepancyRub = minorToMajorNumber(Math.abs(discrepancyKop), currencyCode);
	const isBalanced = discrepancyKop === 0;

	let statusRu: "Сбалансировано" | "Излишек" | "Недостача" = "Сбалансировано";
	let descriptionRu = `Касса сходится копейка в копейку (${fmtMinor(expectedKop)})`;

	if (discrepancyKop > 0) {
		statusRu = "Излишек";
		descriptionRu = `Обнаружен излишек: +${fmtMinor(discrepancyKop)}`;
	} else if (discrepancyKop < 0) {
		statusRu = "Недостача";
		descriptionRu = `Обнаружена недостача: −${fmtMinor(Math.abs(discrepancyKop))}`;
	}

	return {
		expectedCashRub,
		expectedCashKop: expectedKop,
		actualCashRub,
		actualCashKop: actualKop,
		discrepancyRub: isBalanced ? 0 : (discrepancyKop < 0 ? -discrepancyRub : discrepancyRub),
		discrepancyKop,
		isBalanced,
		statusRu,
		descriptionRu,
	};
}

export function calculateShiftTotals(
	operations: ReadonlyArray<{
		readonly operationType: string;
		readonly amountRub: number;
		readonly method?: string | undefined;
	}>,
): {
	readonly totalIncomeRub: number;
	readonly totalExpenseRub: number;
	readonly cashIncomeRub: number;
	readonly cardIncomeRub: number;
	readonly sbpIncomeRub: number;
} {
	let cashIncKop = 0;
	let cardIncKop = 0;
	let sbpIncKop = 0;
	let expKop = 0;

	for (const op of operations) {
		const kop = safeRubToKopecksNumber(op.amountRub || 0, "operation.amountRub");
		if (op.operationType === "income") {
			if (op.method === "card") {
				cardIncKop += kop;
			} else if (op.method === "sbp") {
				sbpIncKop += kop;
			} else {
				cashIncKop += kop;
			}
		} else if (op.operationType === "expense" || op.operationType === "cash_out") {
			expKop += kop;
		}
	}

	const totalIncomeKop = cashIncKop + cardIncKop + sbpIncKop;

	return {
		totalIncomeRub: kopecksToRub(totalIncomeKop),
		totalExpenseRub: kopecksToRub(expKop),
		cashIncomeRub: kopecksToRub(cashIncKop),
		cardIncomeRub: kopecksToRub(cardIncKop),
		sbpIncomeRub: kopecksToRub(sbpIncKop),
	};
}

export function calculateCashChange(totalDueRub: number, receivedCashRub: number): CashChangeResult {
	const safeDueRub = Number.isFinite(totalDueRub) ? Math.max(0, totalDueRub) : 0;
	const safeRecRub = Number.isFinite(receivedCashRub) ? Math.max(0, receivedCashRub) : 0;
	const dueKop = safeRubToKopecksNumber(safeDueRub, "totalDueRub");
	const recKop = safeRubToKopecksNumber(safeRecRub, "receivedCashRub");
	const isExact = recKop === dueKop;
	const isShortage = recKop < dueKop;
	const changeKop = isShortage ? 0 : recKop - dueKop;
	const shortageKop = isShortage ? dueKop - recKop : 0;
	return {
		totalDueRub: kopecksToRub(dueKop),
		receivedCashRub: kopecksToRub(recKop),
		changeRub: kopecksToRub(changeKop),
		changeKopecks: changeKop,
		shortageRub: kopecksToRub(shortageKop),
		shortageKopecks: shortageKop,
		isExact,
		isExactWithoutChange: isExact,
		isInsufficient: isShortage,
		isShortage,
	};
}

export type FastCheckoutDiscountPreset =
	| "none"
	| "round_hundreds"
	| "discount_3"
	| "discount_5"
	| "discount_10"
	| "discount_15"
	| "discount_20"
	| "discount_50"
	| "warranty_100"
	| "colleague_100"
	| "manual_percent";

export interface FastCheckoutDiscountResult {
	readonly grossKop: number;
	readonly discountKop: number;
	readonly netKop: number;
	readonly discountRub: number;
	readonly netRub: number;
	readonly savingsText: string;
	readonly effectivePercent: number;
}

export function calculateFastCheckoutDiscount(params: {
	readonly grossKop: number;
	readonly preset: FastCheckoutDiscountPreset;
	readonly customPercent?: number | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}): FastCheckoutDiscountResult {
	const currencyCode: WorldCurrencyCode = params.currencyCode ?? "RUB";
	const locale = params.locale?.trim() || getCurrencySpec(currencyCode).defaultLocale;
	const fmtMinor = (minor: number | bigint) =>
		formatMinorMoney(minor, { currencyCode, locale });
	const gross = Math.max(0, Math.round(params.grossKop));
	if (gross === 0 || params.preset === "none") {
		return { grossKop: gross, discountKop: 0, netKop: gross, discountRub: 0, netRub: kopecksToRubles(gross), savingsText: fmtMinor(0), effectivePercent: 0 };
	}

	let discountKop = 0;
	if (params.preset === "round_hundreds") {
		const divisor = gross >= 10000 ? 10000 : 100;
		discountKop = gross - Math.floor(gross / divisor) * divisor;
	} else if (params.preset === "discount_3") discountKop = percentageOfKopecks(gross, 300);
	else if (params.preset === "discount_5") discountKop = percentageOfKopecks(gross, 500);
	else if (params.preset === "discount_10") discountKop = percentageOfKopecks(gross, 1000);
	else if (params.preset === "discount_15") discountKop = percentageOfKopecks(gross, 1500);
	else if (params.preset === "discount_20") discountKop = percentageOfKopecks(gross, 2000);
	else if (params.preset === "discount_50") discountKop = percentageOfKopecks(gross, 5000);
	else if (params.preset === "warranty_100" || params.preset === "colleague_100") discountKop = gross;
	else if (params.preset === "manual_percent") {
		const pct = Math.max(0, Math.min(100, params.customPercent ?? 0));
		discountKop = percentageOfKopecks(gross, basisPointsFromPercent(pct));
	}

	discountKop = Math.max(0, Math.min(gross, discountKop));
	const netKop = gross - discountKop;
	const effectivePercent = Math.round(Number(formatDiscountPercent(gross, discountKop)));
	const discountRub = kopecksToRubles(discountKop);

	return {
		grossKop: gross,
		discountKop,
		netKop,
		discountRub,
		netRub: kopecksToRubles(netKop),
		savingsText: fmtMinor(discountKop),
		effectivePercent,
	};
}

export function calculatePaymentDiscount(
	rawTotalDueRub: number,
	options: {
		isWarranty100?: boolean | undefined;
		customDiscountRub?: number | undefined;
		discountPercent?: number | undefined;
	} = {},
): PaymentDiscountCalculation {
	const rawKop = safeRubToKopecksNumber(rawTotalDueRub, "rawTotalDueRub");
	if (options.isWarranty100) {
		return { rawTotalDueRub, discountRub: rawTotalDueRub, discountKopecks: rawKop, totalDueRub: 0, totalDueKopecks: 0, effectiveDiscountPercent: 100, discountPercent: 100, isWarranty100: true };
	}
	let cappedDiscountKop = 0;
	let effPercent = 0;
	if (options.customDiscountRub !== undefined && options.customDiscountRub > 0) {
		const customKop = safeRubToKopecksNumber(options.customDiscountRub, "options.customDiscountRub");
		cappedDiscountKop = Math.min(rawKop, customKop);
		effPercent = Math.round(Number(formatDiscountPercent(rawKop, cappedDiscountKop)));
	} else if (options.discountPercent !== undefined && options.discountPercent > 0) {
		const basisPoints = basisPointsFromPercent(options.discountPercent);
		const discountKop = percentageOfKopecks(rawKop, basisPoints);
		cappedDiscountKop = Math.min(rawKop, discountKop);
		effPercent = options.discountPercent;
	}
	const dueKop = Math.max(0, rawKop - cappedDiscountKop);
	return {
		rawTotalDueRub,
		discountRub: kopecksToRub(cappedDiscountKop),
		discountKopecks: cappedDiscountKop,
		totalDueRub: kopecksToRub(dueKop),
		totalDueKopecks: dueKop,
		effectiveDiscountPercent: effPercent,
		discountPercent: effPercent,
		isWarranty100: false,
	};
}

export function process100PercentDiscountCheckout(params: {
	readonly totalGrossRub: number;
	readonly discountPercent?: number | undefined;
	readonly isWarrantyRework?: boolean | undefined;
	readonly isStaffColleague?: boolean | undefined;
	readonly customDiscountRub?: number | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}): ZeroDiscountCheckoutResult {
	const currencyCode: WorldCurrencyCode = params.currencyCode ?? "RUB";
	const locale = params.locale?.trim() || getCurrencySpec(currencyCode).defaultLocale;
	const is100Percent =
		Boolean(params.isWarrantyRework) ||
		Boolean(params.isStaffColleague) ||
		(typeof params.discountPercent === "number" && params.discountPercent >= 100);

	const calc = calculatePaymentDiscount(params.totalGrossRub, {
		isWarranty100: is100Percent,
		customDiscountRub: params.customDiscountRub,
		discountPercent: params.discountPercent,
	});

	const grossKop = safeRubToKopecksNumber(calc.rawTotalDueRub, "calc.rawTotalDueRub");
	const discountKop = calc.discountKopecks;
	const netKop = calc.totalDueKopecks;
	const isZeroDue = netKop === 0;

	if (isZeroDue) {
		const bannerReason = params.isStaffColleague
			? "Лечение персонала / 100% скидка"
			: "Гарантийный прием / 100% скидка";
		return {
			isZeroDue: true,
			totalGrossRub: kopecksToRub(grossKop),
			totalDiscountRub: kopecksToRub(discountKop),
			totalNetRub: 0,
			totalNetKop: 0,
			status: "completed",
			paymentStatus: "Оплачено (скидка 100%)",
			statusBannerText: `${bannerReason} • Оплачено (скидка 100%)`,
			bypassKktZeroReceipt: true,
			fiscalSign: "WARRANTY-100-GUARANTEE",
			receiptDocNumber: 0,
		};
	}

	return {
		isZeroDue: false,
		totalGrossRub: kopecksToRub(grossKop),
		totalDiscountRub: kopecksToRub(discountKop),
		totalNetRub: kopecksToRub(netKop),
		totalNetKop: netKop,
		status: "ready_for_payment",
		paymentStatus: "Ожидает оплаты",
		statusBannerText: `К оплате: ${formatMinorMoney(netKop, { currencyCode, locale })}`,
		bypassKktZeroReceipt: false,
		fiscalSign: "",
		receiptDocNumber: 0,
	};
}
