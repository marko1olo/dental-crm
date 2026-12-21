import type {
	PartialRefundCalculationResult,
	RefundableInvoiceItem,
	RefundReasonCategory,
} from "@dental/shared";
import { REFUND_REASON_LABELS } from "@dental/shared";
import { multiplyKopecksFractional, rublesToKopecks, toExactKopecks } from "@dental/shared/money";
import type { RefundPaymentMethod, RefundServiceItem } from "./types";

export function mapServicesToRefundableItems(
	rawServices: readonly RefundServiceItem[],
	doctorName: string,
	doctorCommissionPct: number,
): RefundableInvoiceItem[] {
	return rawServices.map((s) => {
		const rawUnitPriceKop =
			"priceKop" in s && typeof s.priceKop === "number"
				? s.priceKop
				: rublesToKopecks(Number.isFinite(s.priceRub) ? s.priceRub : 0);
		const unitPriceKop = Number.isFinite(rawUnitPriceKop) ? Math.max(0, Math.round(rawUnitPriceKop)) : 0;
		const quantity = Number.isFinite(s.quantity) && s.quantity > 0 ? s.quantity : 1;
		const totalAmountKop = multiplyKopecksFractional(toExactKopecks(unitPriceKop), quantity);
		const fallbackName = "nameRu" in s && typeof s.nameRu === "string" ? s.nameRu : "";
		return {
			id: s.id,
			name: s.name || fallbackName || "Медицинская услуга",
			code804n: s.code804n || "A16.07.002",
			toothNumber: s.toothNumber,
			unitPriceKop,
			quantity,
			grossAmountKop: totalAmountKop,
			netAmountKop: totalAmountKop,
			doctorName: s.doctorName || doctorName,
			commissionPct: s.commissionPct ?? doctorCommissionPct,
			materialCostKop: rublesToKopecks(
				typeof s.materialCostRub === "number" && Number.isFinite(s.materialCostRub)
					? s.materialCostRub
					: 0,
			),
		};
	});
}

export function buildRefundFiscalPayload(params: {
	clientMutationId: string;
	patientId: string;
	originalPaymentId?: string | undefined;
	invoiceId: string;
	invoiceNumber: string;
	originalReceiptNumber?: string | undefined;
	originalFiscalSign?: string | undefined;
	paymentMethod: RefundPaymentMethod;
	reasonCategory: RefundReasonCategory;
	customReason: string;
	cashierFullName?: string | undefined;
	calculation: PartialRefundCalculationResult;
}) {
	const {
		clientMutationId,
		patientId,
		originalPaymentId,
		invoiceId,
		invoiceNumber,
		originalReceiptNumber,
		originalFiscalSign,
		paymentMethod,
		reasonCategory,
		customReason,
		cashierFullName,
		calculation,
	} = params;

	const isPatientUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(patientId || "");
	const effectivePatientId = isPatientUuid ? patientId : "00000000-0000-0000-0000-000000000001";

	const rawPaymentId = originalPaymentId || invoiceId;
	const isPaymentUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawPaymentId || "");
	const effectivePaymentId = isPaymentUuid ? rawPaymentId : "00000000-0000-0000-0000-000000000001";

	const effectiveOriginalReceiptNumber = originalReceiptNumber?.trim() || invoiceNumber || "CHK-1";

	const refundItems = calculation.refundedItems.map((item) => ({
		name: item.name.length > 128 ? item.name.slice(0, 128) : item.name,
		priceKopecks: item.unitPriceKop,
		quantity: item.quantityRefunded,
		amountKopecks: item.refundedNetKop,
		subject: "service" as const,
		method: "full_payment" as const,
		vatRate: "vat_none" as const,
		measure: "piece" as const,
		taxDeductionCode: "code_1_standard" as const,
		medicalServiceCode804n: item.code804n || undefined,
		toothFdiNumber: item.toothNumber,
	}));

	const refundCashKopecks = paymentMethod === "cash" ? calculation.totalRefundKop : 0;
	const refundElectronicKopecks =
		paymentMethod === "card" || paymentMethod === "sbp" ? calculation.totalRefundKop : 0;
	const refundPrepaidKopecks = paymentMethod === "advance_deposit" ? calculation.totalRefundKop : 0;

	const reasonText = customReason.trim()
		? `${REFUND_REASON_LABELS[reasonCategory] || reasonCategory}: ${customReason.trim()}`
		: (REFUND_REASON_LABELS[reasonCategory] || "Возврат средств за услуги");

	return {
		refundPayload: {
			clientMutationId,
			originalPaymentId: effectivePaymentId,
			originalReceiptNumber: effectiveOriginalReceiptNumber,
			originalFiscalSign: originalFiscalSign || undefined,
			patientId: effectivePatientId,
			refundCashKopecks,
			refundElectronicKopecks,
			refundPrepaidKopecks,
			totalRefundKopecks: calculation.totalRefundKop,
			reason: reasonText.slice(0, 256),
			...(cashierFullName?.trim() ? { cashierFullName: cashierFullName.trim() } : {}),
			items: refundItems,
		},
		refundCashKopecks,
		refundElectronicKopecks,
		refundPrepaidKopecks,
		reasonText,
	};
}
