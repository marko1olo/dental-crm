import type { WorldCurrencyCode } from "@dental/shared";
import { Layers } from "lucide-react";
import type React from "react";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../i18n/formatDisplayMoney";

export interface LiveInvoiceCategoryBreakdownProps {
	readonly categoryBreakdown: Record<
		string,
		{ count: number; subtotal: number }
	>;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const LiveInvoiceCategoryBreakdown: React.FC<
	LiveInvoiceCategoryBreakdownProps
> = ({ categoryBreakdown, currencyCode, locale }) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const entries = Object.entries(categoryBreakdown);
	if (entries.length === 0) return null;

	return (
		<div className="px-3 py-2 bg-[var(--paper-soft)] border-b border-[var(--line)] flex flex-wrap items-center gap-1.5 text-xs">
			<span className="text-[var(--muted)] font-semibold flex items-center gap-1">
				<Layers size={12} className="shrink-0 text-current" /> Разделы:
			</span>
			{entries.map(([cat, stat]) => (
				<span
					key={cat}
					className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--paper-strong)] border border-[var(--line)] text-[var(--ink)] font-medium"
				>
					<span>{cat}:</span>
					<strong className="dente-money text-[var(--ok-fg)] font-sans tabular-nums">
						{formatMajorDisplayMoney(stat.subtotal, {
							currencyCode: effectiveCurrency,
							locale: effectiveLocale,
							trimWholeFraction: true,
						})}
					</strong>
				</span>
			))}
		</div>
	);
};
