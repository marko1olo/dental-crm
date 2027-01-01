import React from "react";
import { sanitizeSignatureSvg, type WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import type { FiscalReceipt54FzResult } from "../fiscalReceiptEngine.js";

export interface ReceiptPrintFiscalFooterProps {
	readonly receipt: FiscalReceipt54FzResult;
	readonly fnsQrSvg: string | null;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const ReceiptPrintFiscalFooter: React.FC<ReceiptPrintFiscalFooterProps> = ({
	receipt,
	fnsQrSvg,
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
	return (
		<>
			{/* Fiscal Requisites (54-FZ mandatory tags) */}
			<div className="py-3 space-y-1.5 text-xs text-[var(--muted,#64748b)] border-b border-dashed border-[var(--border,#cbd5e1)]">
				{receipt.fnSerial && (
					<div className="flex justify-between">
						<span>ФН:</span>
						<span className="font-bold text-[var(--ink)]">{receipt.fnSerial}</span>
					</div>
				)}
				{receipt.fiscalDocumentNumber && (
					<div className="flex justify-between">
						<span>ФД:</span>
						<span className="font-bold text-[var(--ink)]">{receipt.fiscalDocumentNumber}</span>
					</div>
				)}
				{receipt.fiscalSign && (
					<div className="flex justify-between">
						<span>ФПД:</span>
						<span className="font-bold text-[var(--ink)]">{receipt.fiscalSign}</span>
					</div>
				)}
				<div className="flex justify-between">
					<span>Налоговый режим:</span>
					<span className="font-semibold text-[var(--ink)]">{receipt.taxationSystemName}</span>
				</div>
				<div className="flex justify-between">
					<span>СПРАВКА ДЛЯ ВЫЧЕТА (13%):</span>
					<span className="font-bold text-[var(--primary-text)]">
						{receipt.taxDeductionCategory === "2"
							? "КОД 02 (Дорогостоящее)"
							: "КОД 01 (Стандартное)"}
					</span>
				</div>
			</div>

			{/* OFD QR and Verification Footer */}
			<div className="pt-3 text-center space-y-2">
				{receipt.isWarrantyZeroAct ? (
					<div className="p-3 rounded-xl bg-[var(--violet-50)] border border-[var(--violet-200)] text-xs text-[var(--violet-700)]">
						<span className="font-bold block">Гарантия 100% · Внутренний акт клиники</span>
						<span className="text-[11px] opacity-90">
							Внутренний документ: чек на {zeroMoneyLabel} не направляется в онлайн-кассу.
						</span>
					</div>
				) : (
					<div className="flex flex-col items-center justify-center p-3.5 rounded-xl bg-[var(--paper-soft,#f8fafc)] border border-[var(--border,#cbd5e1)] gap-2.5">
						{fnsQrSvg && (
							<div
								className="w-[132px] h-[132px] p-2 bg-white dark:bg-white text-black rounded-lg border border-[var(--border,#cbd5e1)] shadow-2xs flex items-center justify-center shrink-0"
								data-preserve-white="true"
								data-testid="fns-fiscal-qr-svg"
								dangerouslySetInnerHTML={{ __html: sanitizeSignatureSvg(fnsQrSvg) }}
							/>
						)}
						<div className="space-y-1">
							<div className="text-xs font-semibold text-[var(--muted,#64748b)]">
								Проверка кассового чека ФНС / ОФД:
							</div>
							<a
								href={receipt.ofdUrl}
								target="_blank"
								rel="noopener noreferrer"
								className="text-xs text-[var(--primary-text)] hover:underline break-all block font-semibold"
							>
								{receipt.ofdUrl}
							</a>
						</div>
					</div>
				)}

				<p className="text-xs font-semibold text-[var(--muted,#64748b)] pt-1">
					Спасибо за обращение в нашу клинику!
				</p>
			</div>
		</>
	);
};
