/**
 * CashReceiptPrintModal.tsx — 54-FZ Cash Receipt & Sales Slip Print Modal (80mm Tape & A4).
 * Decomposed into ./cashReceiptPrintModules/ per Mandate 8b (<= 80 lines).
 */

import React from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../i18n/formatDisplayMoney";
import { DenteSegmented, ResponsiveModalSurface } from "../ui";
import { ServiceReceiptPrintDocument } from "./ServiceReceiptPrintDocument.js";
import {
	type CashReceiptPrintModalProps,
	CashReceiptA4Document,
	CashReceiptModalFooter,
	useCashReceiptPrintState,
} from "./cashReceiptPrintModules/index.js";

export type { CashReceiptPrintModalProps };

export const CashReceiptPrintModal: React.FC<
	CashReceiptPrintModalProps & {
		readonly currencyCode?: WorldCurrencyCode | undefined;
		readonly locale?: string | undefined;
	}
> = (props) => {
	const { isOpen, onClose, currencyCode, locale } = props;
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const zeroMoneyLabel = formatMajorDisplayMoney(0, {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	});
	const {
		format,
		setFormat,
		isCopied,
		effectiveReceipt,
		receiptValidationError,
		attendingDoctorName,
		handlePrint,
		handleCopyText,
	} = useCashReceiptPrintState(props);

	if (!isOpen) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title={
				effectiveReceipt.isWarrantyZeroAct
					? `Гарантийный акт (${zeroMoneyLabel})`
					: "Кассовый чек и слип"
			}
			subtitle={`${effectiveReceipt.isWarrantyZeroAct ? "Акт" : "Чек"} №${effectiveReceipt.receiptNumber} · ${effectiveReceipt.receiptDateRu}`}
			size="lg"
			testId="cash-receipt-print-modal"
			headerActions={
				<DenteSegmented
					size="sm"
					value={format}
					onChange={setFormat}
					ariaLabel="Формат чека"
					options={[
						{ value: "80mm", label: "Лента 80мм", testId: "format-80mm-btn" },
						{ value: "a4", label: "А4 Товарный чек", testId: "format-a4-btn" },
					]}
				/>
			}
			footer={
				<CashReceiptModalFooter
					effectiveReceipt={effectiveReceipt}
					isCopied={isCopied}
					onPrint={handlePrint}
					onCopyText={handleCopyText}
					onClose={onClose}
				/>
			}
		>
			<div className="p-4 sm:p-6 bg-[var(--paper-soft)] rounded-xl flex flex-col items-center gap-3">
				{receiptValidationError ? (
					<div
						role="alert"
						data-testid="cash-receipt-validation-error"
						className="w-full max-w-xl rounded-xl border border-[var(--warning)]/40 bg-[var(--warning-soft)] px-3.5 py-2.5 text-xs text-[var(--warning-ink,var(--warning))]"
					>
						Проверьте позиции счёта перед печатью: {receiptValidationError}
					</div>
				) : null}
				{format === "80mm" ? (
					<div className="w-full max-w-sm">
						<ServiceReceiptPrintDocument receipt={effectiveReceipt} />
					</div>
				) : (
					<CashReceiptA4Document
						effectiveReceipt={effectiveReceipt}
						attendingDoctorName={attendingDoctorName}
					/>
				)}
			</div>
		</ResponsiveModalSurface>
	);
};

export default CashReceiptPrintModal;
