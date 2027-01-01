/**
 * ChairsideServiceHeader.tsx
 * Service item title, tooth badge, 804n code and ZTL lab order chip.
 */

import type { WorldCurrencyCode } from "@dental/shared";
import React from "react";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../i18n/formatDisplayMoney";
import type { VisitBillingServiceItem } from "./visitBillingTypes.js";

interface ChairsideServiceHeaderProps {
	item: VisitBillingServiceItem;
	index: number;
	currencyCode?: WorldCurrencyCode | undefined;
	locale?: string | undefined;
}

export const ChairsideServiceHeader: React.FC<ChairsideServiceHeaderProps> = ({
	item,
	index,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	return (
		<div className="flex items-center gap-2 flex-wrap">
			<span className="text-xs font-mono font-bold text-[var(--ink-2)]">#{index + 1}</span>
			{item.toothCode ? (
				<span className="text-xs font-mono font-bold px-1.5 py-0.5 rounded bg-[var(--info-bg)] text-[var(--info-fg)] border border-[var(--info-border)]">
					{item.toothCode.includes(",") ? `зубы ${item.toothCode}` : `зуб ${item.toothCode}`}
				</span>
			) : (
				<span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[var(--paper)] text-[var(--ink-2)] border border-[var(--line)]">
					Общая
				</span>
			)}
			<span className="text-xs font-bold text-[var(--ink)] break-words">{item.title}</span>
			{item.code804n ? (
				<span className="text-[10px] font-mono text-[var(--ink-2)] bg-[var(--paper)] px-1.5 py-0.5 rounded border border-[var(--line)]">
					{item.code804n}
				</span>
			) : null}
			{item.labOrderNumber ? (
				<span
					className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]"
					data-testid={`chairside-lab-order-chip-${item.id}`}
				>
					Наряд: {item.labOrderNumber}
				</span>
			) : null}
			{item.labCostRub && item.labCostRub > 0 ? (
				<span
					className="dente-money text-[10px] font-sans tabular-nums font-bold px-1.5 py-0.5 rounded bg-[var(--violet-50)] text-[var(--violet-700)] border border-[var(--violet-200)]"
					data-testid={`lab-cost-chip-${item.id}`}
					title="Себестоимость изготовления в зуботехнической лаборатории"
				>
					ЗТЛ: {formatMajorDisplayMoney(item.labCostRub, {
						currencyCode: effectiveCurrency,
						locale: effectiveLocale,
						trimWholeFraction: true,
					})}
				</span>
			) : null}
		</div>
	);
};
