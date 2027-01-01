/**
 * apps/web/src/components/finance/ServiceReceiptPrintDocument.tsx
 *
 * Канонический документ: Товарный чек / Акт оказанных стоматологических услуг.
 * Печатная форма и визуализация фискального кассового чека, акта услуг и чеков возврата прихода.
 * Clean modular architecture per Mandates 8b, 8ap, 8x (без номеров регуляторных приказов в названиях).
 */

import React, { useMemo } from "react";
import { generateQrCodeSvg, type WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../i18n/formatDisplayMoney";
import { clientLogger } from "../../services/logging/clientLogger.js";
import type { FiscalReceiptResult, FiscalReceipt54FzResult } from "./fiscalReceiptEngine.js";
import {
	ReceiptPrintHeader,
	ReceiptPrintItems,
	ReceiptPrintPayments,
	ReceiptPrintFiscalFooter,
} from "./receiptPrintModules/index.js";

export interface ServiceReceiptPrintDocumentProps {
	readonly receipt: FiscalReceiptResult;
	readonly className?: string | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const ServiceReceiptPrintDocument: React.FC<ServiceReceiptPrintDocumentProps> = ({
	receipt,
	className = "",
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const zeroMoneyLabel = formatMajorDisplayMoney(0, {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	});
	const receiptTitle = receipt.isWarrantyZeroAct
		? `АКТ ГАРАНТИЙНОГО ОБСЛУЖИВАНИЯ (${zeroMoneyLabel})`
		: receipt.isCorrection
			? receipt.operationType === "income_return"
				? "КАССОВЫЙ ЧЕК КОРРЕКЦИИ / ВОЗВРАТ ПРИХОДА"
				: "КАССОВЫЙ ЧЕК КОРРЕКЦИИ / ПРИХОД"
			: receipt.operationType === "income_return"
				? "КАССОВЫЙ ЧЕК / ВОЗВРАТ ПРИХОДА"
				: "КАССОВЫЙ ЧЕК / ПРИХОД";

	const fnsQrSvg = useMemo(() => {
		if (receipt.isWarrantyZeroAct || !receipt.ofdUrl) return null;
		try {
			return generateQrCodeSvg(receipt.ofdUrl, {
				size: 130,
				margin: 1,
				foregroundColor: "#111827",
				backgroundColor: "#ffffff",
				title: `ФНС Чек №${receipt.receiptNumber}`,
			});
		} catch (qrErr: unknown) {
			clientLogger.warn("[ServiceReceiptPrintDocument] Ошибка генерации QR для чека", qrErr, {
				module: "Finance",
			});
			return null;
		}
	}, [receipt.isWarrantyZeroAct, receipt.ofdUrl, receipt.receiptNumber]);

	return (
		<div
			className={`fiscal-receipt-print font-mono text-xs leading-normal bg-[var(--paper-strong)] text-[var(--ink)] p-6 rounded-2xl border border-[var(--line-strong)] shadow-sm max-w-md mx-auto select-text ${className}`.trim()}
			data-testid="fiscal-receipt-print-view"
			data-legacy-testid="order804n-fiscal-receipt-view"
		>
			<ReceiptPrintHeader receipt={receipt} receiptTitle={receiptTitle} />
			<ReceiptPrintItems items={receipt.items} currencyCode={effectiveCurrency} locale={effectiveLocale} />
			<ReceiptPrintPayments receipt={receipt} currencyCode={effectiveCurrency} locale={effectiveLocale} />
			<ReceiptPrintFiscalFooter receipt={receipt} fnsQrSvg={fnsQrSvg} currencyCode={effectiveCurrency} locale={effectiveLocale} />
		</div>
	);
};

export type FiscalReceiptPrintViewProps = ServiceReceiptPrintDocumentProps;
export type Order804nFiscalReceiptPrintProps = ServiceReceiptPrintDocumentProps;

export const FiscalReceiptPrintView = ServiceReceiptPrintDocument;
export const Order804nFiscalReceiptPrint = ServiceReceiptPrintDocument;

export default ServiceReceiptPrintDocument;
