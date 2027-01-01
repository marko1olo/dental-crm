import React from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import { formatMajorDisplayMoney, formatMinorDisplayMoney, getCurrencyInputMeta } from "../../../i18n/formatDisplayMoney.js";
import type { CompletedActProcedureItem, ActPalette } from "./types.js";

export interface ActPrintServiceRowProps {
	readonly item: CompletedActProcedureItem;
	readonly index: number;
	readonly palette: ActPalette;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const ActPrintServiceRow: React.FC<ActPrintServiceRowProps> = ({ item, index, palette, currencyCode, locale }) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const currencyMeta = getCurrencyInputMeta(effectiveCurrency);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		displayFractionDigits: currencyMeta.displayFractionDigits,
	};
	const zeroExactLabel = formatMinorDisplayMoney(0n, moneyOpts);
	return (
		<tr className="hover:bg-slate-50 transition-colors border-b border-slate-300 text-xs">
			<td className="border border-slate-300 p-2 text-center text-slate-500 font-mono text-[11px]">
				{index + 1}
			</td>
			<td className="border border-slate-300 p-2 text-center">
				{item.toothNumber ? (
					<span
						className="px-2 py-0.5 rounded-md font-mono font-extrabold text-xs inline-block border"
						style={{
							backgroundColor: palette.softBg,
							borderColor: palette.accentBorder,
							color: palette.primaryDark,
						}}
					>
						№{item.toothNumber}
					</span>
				) : (
					<span className="text-slate-400 font-mono">—</span>
				)}
			</td>
			<td className="border border-[var(--line)] print:border-slate-300 p-2 font-medium text-[var(--ink)] print:text-slate-900 leading-snug">
				<div className="flex items-baseline gap-1.5 flex-wrap">
					{(item.serviceCode || item.code804n) && (
						<span className="font-mono font-bold text-[var(--ink-2)] print:text-slate-700 shrink-0 text-[11px] bg-[var(--paper-soft)] print:bg-slate-100 px-1 py-0.5 rounded border border-[var(--line)] print:border-slate-200">
							{item.serviceCode || item.code804n}
						</span>
					)}
					<span className="font-semibold text-[var(--ink)] print:text-slate-900">{item.name}</span>
				</div>
				{item.clinicalRationale && (
					<div className="text-[11px] text-[var(--ink-muted)] print:text-slate-500 italic mt-0.5">
						Клиническое показание: {item.clinicalRationale}
					</div>
				)}
			</td>
			<td className="border border-[var(--line)] print:border-slate-300 p-2 text-center font-mono font-bold">
				{item.quantity}
			</td>
			<td className="border border-[var(--line)] print:border-slate-300 p-2 text-right dente-money font-sans tabular-nums text-[var(--ink-2)] print:text-slate-700">
				{formatMajorDisplayMoney(item.unitPriceRub ?? item.priceRub ?? 0, moneyOpts)}
			</td>
			<td className="border border-[var(--line)] print:border-slate-300 p-2 text-right dente-money font-sans tabular-nums text-[var(--ink-muted)] print:text-slate-500">
				{item.discountRub > 0 ? `−${formatMajorDisplayMoney(item.discountRub, moneyOpts)}` : zeroExactLabel}
			</td>
			<td className="border border-[var(--line)] print:border-slate-300 p-2 text-right dente-money font-sans tabular-nums font-bold text-[var(--ink)] print:text-slate-950">
				{formatMajorDisplayMoney(item.priceRub, moneyOpts)}
			</td>
		</tr>
	);
};
