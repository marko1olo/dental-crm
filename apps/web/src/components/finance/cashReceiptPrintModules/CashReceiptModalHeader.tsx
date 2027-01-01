import React from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { Receipt, ShieldCheck, X } from "lucide-react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import { DenteBadge, DenteButton, DenteSegmented } from "../../ui";
import type { FiscalReceipt54FzResult } from "../fiscalReceiptEngine.js";

export interface CashReceiptModalHeaderProps {
	readonly effectiveReceipt: FiscalReceipt54FzResult;
	readonly format: "80mm" | "a4";
	readonly onSetFormat: (f: "80mm" | "a4") => void;
	readonly onClose: () => void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const CashReceiptModalHeader: React.FC<CashReceiptModalHeaderProps> = ({
	effectiveReceipt,
	format,
	onSetFormat,
	onClose,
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
		<div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--line)] bg-[var(--paper-soft)] shrink-0 gap-2">
			<div className="flex items-center gap-2.5 min-w-0">
				{effectiveReceipt.isWarrantyZeroAct ? (
					<ShieldCheck className="w-5 h-5 text-purple-600 dark:text-purple-400 shrink-0" aria-hidden="true" />
				) : (
					<Receipt className="w-5 h-5 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
				)}
				<div className="min-w-0">
					<h3
						id="cash-receipt-modal-title"
						className="text-sm font-bold m-0 text-[var(--ink)] flex items-center gap-2 flex-wrap"
					>
						<span>
							{effectiveReceipt.isWarrantyZeroAct
								? `Гарантийный акт (${zeroMoneyLabel})`
								: "Кассовый чек и слип"}
						</span>
						<DenteBadge tone={effectiveReceipt.isWarrantyZeroAct ? "info" : "accent"}>
							{effectiveReceipt.isWarrantyZeroAct ? "Гарантия 100%" : "Онлайн-чек"}
						</DenteBadge>
					</h3>
					<p className="text-xs text-[var(--muted)] m-0">
						{effectiveReceipt.isWarrantyZeroAct ? "Акт" : "Чек"} №{effectiveReceipt.receiptNumber} · {effectiveReceipt.receiptDateRu}
					</p>
				</div>
			</div>

			<div className="flex items-center gap-2 shrink-0">
				<DenteSegmented
					size="sm"
					value={format}
					onChange={onSetFormat}
					ariaLabel="Формат чека"
					options={[
						{ value: "80mm", label: "Лента 80мм", testId: "format-80mm-btn" },
						{ value: "a4", label: "А4 Товарный чек", testId: "format-a4-btn" },
					]}
				/>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onClose}
					className="!w-8 !h-8 !p-0 shrink-0"
					aria-label="Закрыть окно чека"
					data-testid="btn-close-receipt-modal"
					leftIcon={<X className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
				/>
			</div>
		</div>
	);
};
