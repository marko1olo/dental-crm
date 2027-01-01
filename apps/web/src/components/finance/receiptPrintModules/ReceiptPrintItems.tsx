import React from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import { formatMinorDisplayMoney } from "../../../i18n/formatDisplayMoney.js";
import { formatReceiptVatLabel } from "../fiscalEngine/receiptItemMapper.js";
import type { FiscalReceipt54FzResult } from "../fiscalReceiptEngine.js";

export interface ReceiptPrintItemsProps {
	readonly items: FiscalReceipt54FzResult["items"];
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const ReceiptPrintItems: React.FC<ReceiptPrintItemsProps> = ({
	items,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const compactMoneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	};
	const exactMoneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
	};
	return (
		<div className="py-3 space-y-2.5 border-b border-dashed border-[var(--border,#cbd5e1)]">
			<div className="text-xs font-bold text-[var(--muted,#64748b)] tracking-wide">
				Предмет расчёта (услуги)
			</div>
			<div className="space-y-2.5">
				{items.map((it, idx) => (
					<div
						key={it.id || idx}
						className="space-y-1 pb-2 border-b border-dotted border-[var(--border,#cbd5e1)] last:border-0 last:pb-0"
					>
						<div className="flex items-start justify-between gap-2">
							<div
								className="font-bold text-xs text-[var(--ink)] leading-snug break-words min-w-0"
								title={it.name}
							>
								{idx + 1}. {it.name}
							</div>
							{it.isMarkedItem && (
								<span
									className="shrink-0 px-2 py-0.5 rounded-md bg-[var(--ink)] text-[var(--paper)] text-xs font-mono font-bold"
									title="Маркированный товар (Честный ЗНАК)"
								>
									[М]
								</span>
							)}
						</div>
						{it.stageCategoryTitle && (
							<div className="text-xs text-[var(--muted,#64748b)]">
								Этап: {it.stageCategoryTitle}
							</div>
						)}
						<div className="flex justify-between text-xs text-[var(--ink)]">
							<span className="text-[var(--muted,#64748b)]">
								{it.quantity} шт. × <span className="dente-money font-sans tabular-nums">{formatMinorDisplayMoney(it.unitPriceKopecks, compactMoneyOpts)}</span>
								{it.discountKopecks > 0 ? (
									<> (- скидка <span className="dente-money font-sans tabular-nums">{formatMinorDisplayMoney(it.discountKopecks, compactMoneyOpts)}</span>)</>
								) : null}
							</span>
							<span className="dente-money font-sans tabular-nums font-bold">={formatMinorDisplayMoney(it.amountKopecks, compactMoneyOpts)}</span>
						</div>
						<div className="flex justify-between text-xs text-[var(--muted,#64748b)]">
							<span>
								{it.vatRate && it.vatRate !== "vat_none" && it.vatRate !== "none"
									? <>{formatReceiptVatLabel(it.vatRate)} = <span className="dente-money font-sans tabular-nums">{formatMinorDisplayMoney(it.taxRateKopecks || 0, exactMoneyOpts)}</span></>
									: "Без НДС"}
							</span>
							<span
								className={
									it.isRetail
										? "text-[var(--muted,#64748b)]"
										: "font-semibold text-[var(--primary-text)]"
								}
							>
								{it.isRetail ? "Без вычета" : `Вычет, код 0${it.taxDeductionCategory}`}
							</span>
						</div>
					</div>
				))}
			</div>
		</div>
	);
};
