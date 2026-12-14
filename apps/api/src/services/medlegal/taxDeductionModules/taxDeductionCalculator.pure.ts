import {
	isNonMedicalGood,
	resolveTaxDeductionCategoryShared,
	type TaxFinancingKind,
} from "@dental/shared";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import type {
	TaxChildRefundRecord,
	TaxSplitResult,
	TaxSubmissionLinkInput,
} from "./taxDeductionTypes.js";

export const TERMINAL_RETIRED_TAX_STATUSES = new Set([
	"superseded_by_correction",
	"cancelled_999",
]);

export function getCalendarYearInTimezone(
	date: Date,
	timeZone: string,
	onInvalidTimeZone?: (err: unknown) => void,
): number {
	try {
		const yearStr = new Intl.DateTimeFormat("en-CA", {
			timeZone,
			year: "numeric",
		}).format(date);
		const parsed = Number.parseInt(yearStr, 10);
		if (Number.isFinite(parsed) && parsed >= 1970 && parsed <= 2100) {
			return parsed;
		}
	} catch (err: unknown) {
		onInvalidTimeZone?.(err);
	}
	return date.getUTCFullYear();
}

export function isReturnOrRefundedReceipt(fiscalReceipt: unknown): boolean {
	if (!isPlainRecord(fiscalReceipt)) return false;
	return (
		fiscalReceipt.operationType === "income_return" ||
		fiscalReceipt.refundedInPlace === true
	);
}

/**
 * Computes net paid kopecks as BIGINT after subtracting all child refund counter-rows.
 */
export function computeNetPaidAfterRefundsKopecks(
	grossAmountKopecks: number | bigint,
	childRefunds: readonly TaxChildRefundRecord[],
): bigint {
	const gross =
		typeof grossAmountKopecks === "bigint"
			? grossAmountKopecks
			: BigInt(Math.trunc(grossAmountKopecks));
	if (gross <= 0n) return 0n;

	let totalRefunded = 0n;
	for (const child of childRefunds) {
		const isRefundRow =
			child.status === "refunded" ||
			child.amountKopecks < 0 ||
			isReturnOrRefundedReceipt(child.fiscalReceipt);
		if (!isRefundRow) continue;
		const amt =
			typeof child.amountKopecks === "bigint"
				? child.amountKopecks
				: BigInt(Math.trunc(child.amountKopecks));
		totalRefunded += amt < 0n ? -amt : amt;
	}

	const net = gross - totalRefunded;
	return net > 0n ? net : 0n;
}

export function resolveFinancingKind(
	explicitKind: TaxFinancingKind | undefined,
	payment: { method: string; installmentContractId: string | null; note: string | null },
): TaxFinancingKind {
	if (explicitKind) return explicitKind;
	if (payment.installmentContractId) return "clinic_internal_installment";
	if (payment.method === "credit" || payment.method === "installment") {
		const noteLower = (payment.note ?? "").toLowerCase();
		if (noteLower.includes("субсид") || noteLower.includes("0-0-")) {
			return "bank_subsidized_installment";
		}
		return "bank_pos_credit";
	}
	return "direct_cash_card_sbp";
}

function classifyCodeToken(
	rawCode: string | null | undefined,
): "1" | "2" | null {
	if (
		rawCode === "2" ||
		rawCode === "02" ||
		rawCode === "code_2_expensive_treatment"
	) {
		return "2";
	}
	if (
		rawCode === "1" ||
		rawCode === "01" ||
		rawCode === "code_1_standard"
	) {
		return "1";
	}
	return null;
}

function scaleSplitToNetCapBigInt(
	code1: bigint,
	code2: bigint,
	grossAmount: bigint,
	netCapKopecks: bigint | undefined,
): TaxSplitResult {
	const total = code1 + code2;
	if (total <= 0n) {
		return { code1Kopecks: 0, code2Kopecks: 0 };
	}
	if (netCapKopecks === undefined || netCapKopecks >= grossAmount) {
		return { code1Kopecks: Number(code1), code2Kopecks: Number(code2) };
	}
	if (netCapKopecks <= 0n) {
		return { code1Kopecks: 0, code2Kopecks: 0 };
	}
	const targetTotal = netCapKopecks < total ? netCapKopecks : total;
	const scaledCode1 = (targetTotal * code1) / total;
	const scaledCode2 = targetTotal - scaledCode1;
	return {
		code1Kopecks: Number(scaledCode1),
		code2Kopecks: Number(scaledCode2),
	};
}

/**
 * Splits a payment into FNS Code 1 (standard) vs Code 2 (expensive per Order EA-7-11/824@)
 * in exact BIGINT kopecks, excluding non-medical goods and return receipts.
 */
export function splitPaymentDeductionKopecks(
	payment: {
		amountKopecks: number | bigint;
		taxDeductionCode: string | null;
		fiscalReceipt: unknown;
	},
	netCapKopecks?: bigint,
): TaxSplitResult {
	const rawAmount =
		typeof payment.amountKopecks === "bigint"
			? (payment.amountKopecks > 0n ? payment.amountKopecks : 0n)
			: BigInt(Math.max(0, Math.trunc(payment.amountKopecks)));
	if (rawAmount === 0n) return { code1Kopecks: 0, code2Kopecks: 0 };
	if (isReturnOrRefundedReceipt(payment.fiscalReceipt)) {
		return { code1Kopecks: 0, code2Kopecks: 0 };
	}

	const receiptRecord = isPlainRecord(payment.fiscalReceipt)
		? payment.fiscalReceipt
		: null;
	if (receiptRecord?.calculationSubject === "commodity") {
		return { code1Kopecks: 0, code2Kopecks: 0 };
	}
	const rawItems =
		receiptRecord && Array.isArray(receiptRecord.items)
			? receiptRecord.items
			: [];

	if (rawItems.length > 0) {
		let code1 = 0n;
		let code2 = 0n;
		let matchedAny = false;
		let skippedNonMedical = false;
		for (const item of rawItems) {
			if (!isPlainRecord(item)) continue;
			const lineKop =
				typeof item.amountKopecks === "number"
					? BigInt(Math.max(0, Math.trunc(item.amountKopecks)))
					: 0n;
			if (lineKop <= 0n) continue;

			const explicitDeductible =
				typeof item.isMedicalTaxDeductible === "boolean"
					? item.isMedicalTaxDeductible
					: undefined;
			const subject =
				typeof item.subject === "string"
					? item.subject
					: typeof item.paymentSubject === "string"
						? item.paymentSubject
						: undefined;
			const category =
				typeof item.fiscalCategory === "string"
					? item.fiscalCategory
					: undefined;
			const itemName = typeof item.name === "string" ? item.name : undefined;
			const itemCode804n =
				typeof item.code804n === "string" ? item.code804n : undefined;
			const nonMedical =
				explicitDeductible === false ||
				category === "retail_goods" ||
				category === "marked_goods" ||
				category === "advance_deposit" ||
				subject === "commodity" ||
				subject === "goods_with_marking" ||
				subject === "goods_without_marking" ||
				isNonMedicalGood(itemName, category);

			if (nonMedical) {
				skippedNonMedical = true;
				continue;
			}

			const explicitItemCode =
				typeof item.taxDeductionCode === "string"
					? classifyCodeToken(item.taxDeductionCode)
					: null;
			const paymentLevelCode = classifyCodeToken(payment.taxDeductionCode);
			const resolvedCode =
				explicitItemCode ??
				paymentLevelCode ??
				resolveTaxDeductionCategoryShared(itemCode804n, itemName);

			if (resolvedCode === "2") {
				code2 += lineKop;
				matchedAny = true;
			} else {
				code1 += lineKop;
				matchedAny = true;
			}
		}
		if (matchedAny || skippedNonMedical) {
			return scaleSplitToNetCapBigInt(code1, code2, rawAmount, netCapKopecks);
		}
	}

	const effectiveAmount =
		netCapKopecks !== undefined && netCapKopecks < rawAmount
			? netCapKopecks > 0n
				? netCapKopecks
				: 0n
			: rawAmount;
	if (classifyCodeToken(payment.taxDeductionCode) === "2") {
		return { code1Kopecks: 0, code2Kopecks: Number(effectiveAmount) };
	}
	return { code1Kopecks: Number(effectiveAmount), code2Kopecks: 0 };
}

export function allocateRefundDeductionsPure(params: {
	allLinks: readonly TaxSubmissionLinkInput[];
	targetPaymentId: string;
	refundAmountKopecks: number;
	hasExplicitItemBreakdown: boolean;
	itemCode1RefundKop: number | null;
	itemCode2RefundKop: number | null;
}): {
	deduct1Total: number;
	deduct2Total: number;
	remainingLinks: TaxSubmissionLinkInput[];
} {
	let deduct1Total = 0n;
	let deduct2Total = 0n;
	const refundKopBigInt = BigInt(
		Math.max(0, Math.trunc(params.refundAmountKopecks)),
	);

	const remainingLinks = params.allLinks.map((link) => {
		if (link.paymentId !== params.targetPaymentId) {
			return {
				paymentId: link.paymentId,
				financingKind: link.financingKind,
				allocatedCode1Kopecks: link.allocatedCode1Kopecks,
				allocatedCode2Kopecks: link.allocatedCode2Kopecks,
			};
		}

		const alloc1 =
			typeof link.allocatedCode1Kopecks === "bigint"
				? link.allocatedCode1Kopecks > 0n
					? link.allocatedCode1Kopecks
					: 0n
				: BigInt(Math.max(0, Math.trunc(link.allocatedCode1Kopecks)));
		const alloc2 =
			typeof link.allocatedCode2Kopecks === "bigint"
				? link.allocatedCode2Kopecks > 0n
					? link.allocatedCode2Kopecks
					: 0n
				: BigInt(Math.max(0, Math.trunc(link.allocatedCode2Kopecks)));
		const linkTotal = alloc1 + alloc2;
		const cappedRefund = linkTotal < refundKopBigInt ? linkTotal : refundKopBigInt;

		if (linkTotal <= 0n || cappedRefund <= 0n) {
			return {
				paymentId: link.paymentId,
				financingKind: link.financingKind,
				allocatedCode1Kopecks: link.allocatedCode1Kopecks,
				allocatedCode2Kopecks: link.allocatedCode2Kopecks,
			};
		}

		let c1Deduct = 0n;
		let c2Deduct = 0n;
		if (
			params.hasExplicitItemBreakdown &&
			params.itemCode1RefundKop !== null &&
			params.itemCode2RefundKop !== null
		) {
			const item1 = BigInt(Math.max(0, Math.trunc(params.itemCode1RefundKop)));
			const item2 = BigInt(Math.max(0, Math.trunc(params.itemCode2RefundKop)));
			c1Deduct = alloc1 < cappedRefund ? alloc1 : cappedRefund;
			if (item1 < c1Deduct) c1Deduct = item1;

			const remRefund = cappedRefund > c1Deduct ? cappedRefund - c1Deduct : 0n;
			c2Deduct = alloc2 < remRefund ? alloc2 : remRefund;
			if (item2 < c2Deduct) c2Deduct = item2;
		} else {
			c1Deduct = (cappedRefund * alloc1) / linkTotal;
			const remRefund = cappedRefund - c1Deduct;
			c2Deduct = alloc2 < remRefund ? alloc2 : remRefund;
		}

		deduct1Total += c1Deduct;
		deduct2Total += c2Deduct;
		return {
			paymentId: link.paymentId,
			financingKind: link.financingKind,
			allocatedCode1Kopecks: Number(alloc1 > c1Deduct ? alloc1 - c1Deduct : 0n),
			allocatedCode2Kopecks: Number(alloc2 > c2Deduct ? alloc2 - c2Deduct : 0n),
		};
	});

	return {
		deduct1Total: Number(deduct1Total),
		deduct2Total: Number(deduct2Total),
		remainingLinks,
	};
}
