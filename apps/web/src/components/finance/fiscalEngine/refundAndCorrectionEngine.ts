/**
 * refundAndCorrectionEngine.ts — Layer 2: Расчет пропорционального распределения возврата при смешанной оплате
 * (Hamilton / Largest Remainder) и генерация фискальных чеков возврата прихода (Тег 1054) и коррекции (Тег 1173).
 */

import {
	calculateProportionalMultiTenderRefund,
	type Ffd12CorrectionType,
	type Ffd12OperationType,
	type Ffd12TaxationSystem,
	type Kopecks,
	toExactKopecks,
} from "@dental/shared";
import type { TreatmentPlanItem } from "../../treatment-plans/types";
import type {
	FiscalReceiptResult,
	FiscalReceipt54FzResult,
	SplitPaymentAllocation,
	SplitPaymentInput,
} from "./types";
import {
	generateFiscalReceipt,
	generateFiscalReceipt54Fz,
	mapTreatmentItemsToFiscalReceipt,
} from "./receiptBuilders";

/**
 * Пропорциональный расчет возврата средств по способам оплаты с гарантией нулевой потери копеек (Hamilton / Largest Remainder).
 */
export function calculateProportionalRefundAllocation(
	originalPayments: SplitPaymentAllocation,
	refundTotalKopecks: Kopecks,
): SplitPaymentAllocation {
	const refundCalc = calculateProportionalMultiTenderRefund(
		{
			cashKopecks: originalPayments.cashKopecks,
			cardKopecks: originalPayments.cardKopecks,
			sbpKopecks: originalPayments.sbpKopecks,
			advanceOffsetKopecks: originalPayments.advanceOffsetKopecks,
			totalPaidKopecks: originalPayments.allocatedKopecks,
		},
		refundTotalKopecks,
	);

	const zeroKop = toExactKopecks(0);
	const cashKop = toExactKopecks(refundCalc.refundCashKopecks);
	const cardKop = toExactKopecks(refundCalc.refundCardKopecks);
	const sbpKop = toExactKopecks(refundCalc.refundSbpKopecks);
	const advanceKop = toExactKopecks(refundCalc.refundAdvanceOffsetKopecks);
	const totalKop = toExactKopecks(refundCalc.totalRefundKopecks);

	return {
		cashRub: refundCalc.refundCashRub,
		cashKopecks: cashKop,
		receivedCashRub: refundCalc.refundCashRub,
		receivedCashKopecks: cashKop,
		changeRub: 0,
		changeKopecks: zeroKop,
		isCashShortage: false,
		cashShortageRub: 0,
		cardRub: refundCalc.refundCardRub,
		cardKopecks: cardKop,
		sbpRub: refundCalc.refundSbpRub,
		sbpKopecks: sbpKop,
		depositRub: refundCalc.refundAdvanceOffsetRub,
		depositKopecks: advanceKop,
		advanceOffsetRub: refundCalc.refundAdvanceOffsetRub,
		advanceOffsetKopecks: advanceKop,
		familyWalletRub: 0,
		familyWalletKopecks: zeroKop,
		certificateRub: 0,
		certificateKopecks: zeroKop,
		insuranceRub: 0,
		insuranceKopecks: zeroKop,
		patientCoPayRub: refundCalc.totalRefundRub,
		patientCoPayKopecks: totalKop,
		totalRub: refundCalc.totalRefundRub,
		totalKopecks: totalKop,
		allocatedKopecks: totalKop,
		remainingKopecks: zeroKop,
		isFullyAllocated: true,
		isOverallocated: false,
	};
}

/**
 * Генерация фискального кассового чека возврата прихода (Мандат 8ap)
 * при отказе от части или всех услуг плана лечения с сохранением копеечной точности.
 */
export function generateFiscalRefundReceipt(params: {
	readonly items: readonly TreatmentPlanItem[];
	readonly originalReceipt: {
		readonly receiptNumber: string;
		readonly fiscalDocumentNumber?: string | undefined;
		readonly fiscalSign?: string | undefined;
		readonly payments?: SplitPaymentAllocation | undefined;
		readonly patientId?: string | undefined;
		readonly patientName?: string | undefined;
		readonly customerContact?: string | undefined;
		readonly cashierFullName?: string | undefined;
		readonly clinicLegalName?: string | undefined;
		readonly clinicInn?: string | undefined;
		readonly clinicAddress?: string | undefined;
		readonly taxationSystem?: Ffd12TaxationSystem | undefined;
	};
	readonly refundReason: string;
	readonly splitRefund?: SplitPaymentInput | undefined;
	readonly customReceiptNumber?: string | undefined;
	readonly cashierFullName?: string | undefined;
}): FiscalReceiptResult {
	const {
		items,
		originalReceipt,
		refundReason,
		splitRefund,
		customReceiptNumber,
		cashierFullName = originalReceipt.cashierFullName || "Кассир-администратор",
	} = params;

	const fiscalItemsData = mapTreatmentItemsToFiscalReceipt(items);

	// Если splitRefund не передан явно, рассчитываем пропорционально способам оплаты исходного чека
	let splitPaymentInput: SplitPaymentInput;
	if (splitRefund) {
		splitPaymentInput = splitRefund;
	} else if (originalReceipt.payments) {
		const propAlloc = calculateProportionalRefundAllocation(
			originalReceipt.payments,
			fiscalItemsData.totalKopecks,
		);
		splitPaymentInput = {
			cashRub: propAlloc.cashRub,
			cardRub: propAlloc.cardRub,
			sbpRub: propAlloc.sbpRub,
			depositRub: propAlloc.depositRub,
		};
	} else {
		// По умолчанию возвращаем на банковскую карту
		splitPaymentInput = { cardRub: fiscalItemsData.totalRub };
	}

	return generateFiscalReceipt({
		items,
		splitPayment: splitPaymentInput,
		patientId: originalReceipt.patientId || "unknown-patient",
		patientName: originalReceipt.patientName?.trim() || "",
		customerContact: originalReceipt.customerContact || "+7 000 000-00-00",
		cashierFullName,
		clinicLegalName: originalReceipt.clinicLegalName,
		clinicInn: originalReceipt.clinicInn,
		clinicAddress: originalReceipt.clinicAddress,
		taxationSystem: originalReceipt.taxationSystem || "usn_income",
		customReceiptNumber,
		operationType: "income_return",
		originalReceiptNumber: originalReceipt.receiptNumber,
		originalFiscalDocumentNumber: originalReceipt.fiscalDocumentNumber,
		originalFiscalSign: originalReceipt.fiscalSign,
		refundReason,
	});
}

// Алиас обратной совместимости (Мандат 8ap)
export const generateFiscalRefundReceipt54Fz = generateFiscalRefundReceipt;

/**
 * Генерация фискального чека коррекции (Мандат 8ap).
 */
export function generateFiscalCorrectionReceipt(params: {
	readonly items: readonly TreatmentPlanItem[];
	readonly splitPayment: SplitPaymentInput;
	readonly operationType?: Ffd12OperationType | undefined;
	readonly correctionType: Ffd12CorrectionType; // "self_initiated" | "by_instruction"
	readonly correctionDocDate: string; // YYYY-MM-DD
	readonly correctionDocNumber: string;
	readonly correctionReason: string;
	readonly patientId: string;
	readonly patientName: string;
	readonly customerContact: string;
	readonly cashierFullName?: string | undefined;
	readonly clinicLegalName?: string | undefined;
	readonly clinicInn?: string | undefined;
	readonly clinicAddress?: string | undefined;
	readonly taxationSystem?: Ffd12TaxationSystem | undefined;
	readonly customReceiptNumber?: string | undefined;
	readonly originalReceiptNumber?: string | undefined;
}): FiscalReceiptResult {
	const {
		items,
		splitPayment,
		operationType = "income",
		correctionType,
		correctionDocDate,
		correctionDocNumber,
		correctionReason,
		patientId,
		patientName,
		customerContact,
		cashierFullName,
		clinicLegalName,
		clinicInn,
		clinicAddress,
		taxationSystem,
		customReceiptNumber,
		originalReceiptNumber,
	} = params;

	return generateFiscalReceipt({
		items,
		splitPayment,
		patientId,
		patientName,
		customerContact,
		cashierFullName,
		clinicLegalName,
		clinicInn,
		clinicAddress,
		taxationSystem,
		customReceiptNumber,
		operationType,
		isCorrection: true,
		correctionType,
		correctionDocDate,
		correctionDocNumber,
		correctionReason,
		originalReceiptNumber,
	});
}

// Алиас обратной совместимости (Мандат 8ap)
export const generateFiscalCorrectionReceipt54Fz = generateFiscalCorrectionReceipt;
