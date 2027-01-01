/**
 * apps/web/src/components/billing/invoices/InvoicesSecondaryModals.tsx
 *
 * Secondary modals for InvoicesView: Print receipt, Refund, Installment QR.
 * CashRegisterStudioModal is unified exclusively in InvoicesModalsLayer (Mandate 8b, 8bf).
 * Strictly <= 120 lines per Mandate 8b.
 */

import React from "react";
import { rubToKopecks, type WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import {
	formatMajorDisplayMoney,
	formatMinorDisplayMoney,
} from "../../../i18n/formatDisplayMoney.js";
import { showToast } from "../../GlobalToast.js";
import { CashReceiptPrintModal } from "../../finance/CashReceiptPrintModal";
import { RefundServiceModal } from "../../finance/refunds/RefundServiceModal.js";
import { BankInstallmentQrModal } from "../../payments/BankInstallmentQrModal.js";
import type { BillingInvoice } from "../invoiceTypes.js";

interface InvoicesSecondaryModalsProps {
	readonly clinicLegalName: string;
	readonly currentDoctorName: string;
	readonly activeSplitInvoice?: BillingInvoice | null | undefined;
	readonly setActiveSplitInvoice?: ((inv: BillingInvoice | null) => void) | undefined;
	readonly receiptToPrint: BillingInvoice | null;
	readonly setReceiptToPrint: (inv: BillingInvoice | null) => void;
	readonly refundInvoice: BillingInvoice | null;
	readonly setRefundInvoice: (inv: BillingInvoice | null) => void;
	readonly bankInstallmentInvoice: BillingInvoice | null;
	readonly setBankInstallmentInvoice: (inv: BillingInvoice | null) => void;
	readonly onUpdateInvoice?: ((inv: BillingInvoice) => void) | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const InvoicesSecondaryModals: React.FC<InvoicesSecondaryModalsProps> = (props) => {
	const {
		clinicLegalName, currentDoctorName,
		receiptToPrint, setReceiptToPrint, refundInvoice, setRefundInvoice,
		bankInstallmentInvoice, setBankInstallmentInvoice,
		currencyCode, locale,
	} = props;
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const moneyOpts = { currencyCode: effectiveCurrency, locale: effectiveLocale };

	return (
		<>
			{receiptToPrint && (
				<CashReceiptPrintModal
					isOpen={Boolean(receiptToPrint)} onClose={() => setReceiptToPrint(null)}
					invoice={receiptToPrint} clinicName={clinicLegalName} attendingDoctorName={receiptToPrint.doctorName}
					cashierFullName={currentDoctorName}
				/>
			)}

			{refundInvoice && (
				<RefundServiceModal
					isOpen={Boolean(refundInvoice)} onClose={() => setRefundInvoice(null)}
					invoiceId={refundInvoice.id} invoiceNumber={refundInvoice.number}
					patientId={refundInvoice.patientId} patientName={refundInvoice.patientName}
					patientPhone={refundInvoice.patientPhone || ""} doctorName={refundInvoice.doctorName}
					cashBoxId={refundInvoice.cashBoxId} originalPaymentId={refundInvoice.originalPaymentId}
					services={(refundInvoice.items || []).map((it) => ({
						id: it.id, name: it.name, code: it.code || "", toothNumber: undefined,
						priceRub: it.priceRub, quantity: it.quantity, doctorName: refundInvoice.doctorName, commissionPct: undefined,
					}))}
					onRefundSuccess={(res) => {
						setRefundInvoice(null);
						showToast(`Возврат по счёту ${refundInvoice.number} на сумму ${formatMajorDisplayMoney(res.totalRefundRub, moneyOpts)} проведён, чек возврата сформирован`, "success");
					}}
				/>
			)}

			{bankInstallmentInvoice && (
				<BankInstallmentQrModal
					isOpen={Boolean(bankInstallmentInvoice)} onClose={() => setBankInstallmentInvoice(null)}
					stageTitle={`Оплата по счету ${bankInstallmentInvoice.number}`}
					stageAmountKopecks={rubToKopecks(bankInstallmentInvoice.totalAmountRub)}
					patientId={bankInstallmentInvoice.patientId} patientName={bankInstallmentInvoice.patientName}
					patientPhone={bankInstallmentInvoice.patientPhone || ""} clinicName={clinicLegalName}
					onInstallmentApproved={(appr) => {
						setBankInstallmentInvoice(null);
						showToast(`Рассрочка одобрена! Сумма: ${formatMinorDisplayMoney(appr.approvedAmountKopecks, moneyOpts)} (${formatMajorDisplayMoney(appr.monthlyPaymentRub, moneyOpts)}/мес)`, "success");
					}}
				/>
			)}
		</>
	);
};
