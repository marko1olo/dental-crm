import React from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import { formatMajorDisplayMoney, formatMinorDisplayMoney, getCurrencyInputMeta } from "../../../i18n/formatDisplayMoney.js";
import type { ActPalette } from "./types.js";

export interface ActPrintServicesTableTotalsProps {
	readonly grossServicesRub: number;
	readonly discountTotalRub: number;
	readonly netServicesRub: number;
	readonly netServicesKopecks?: number;
	readonly palette: ActPalette;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const ActPrintServicesTableTotals: React.FC<ActPrintServicesTableTotalsProps> = ({
	grossServicesRub,
	discountTotalRub,
	netServicesRub,
	netServicesKopecks,
	palette,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const currencyMeta = getCurrencyInputMeta(effectiveCurrency);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		displayFractionDigits: currencyMeta.displayFractionDigits,
	};
	const netFormatted =
		typeof netServicesKopecks === "number" && Number.isFinite(netServicesKopecks) && Number.isInteger(netServicesKopecks)
			? formatMinorDisplayMoney(netServicesKopecks, moneyOpts)
			: formatMajorDisplayMoney(netServicesRub, moneyOpts);
	return (
		<>
			{/* Subtotals & Breakdown */}
			<tr className="bg-slate-50 text-slate-700 text-xs font-semibold">
				<td colSpan={6} className="border border-slate-300 p-2 text-right">
					Стоимость оказанных услуг без учета скидки:
				</td>
				<td className="border border-slate-300 p-2 text-right dente-money font-sans tabular-nums">
					{formatMajorDisplayMoney(grossServicesRub, moneyOpts)}
				</td>
			</tr>
			{discountTotalRub > 0 && (
				<tr className="bg-slate-50 text-slate-700 text-xs font-semibold">
					<td colSpan={6} className="border border-slate-300 p-2 text-right text-emerald-700">
						Сумма предоставленной скидки:
					</td>
					<td className="border border-slate-300 p-2 text-right dente-money font-sans tabular-nums text-emerald-700">
						{`−${formatMajorDisplayMoney(discountTotalRub, moneyOpts)}`}
					</td>
				</tr>
			)}
			<tr
				className="font-extrabold text-xs"
				style={{
					backgroundColor: palette.softBg,
					color: palette.primaryDark,
				}}
			>
				<td colSpan={6} className="border border-slate-300 p-2.5 text-right text-xs tracking-normal font-semibold">
					{effectiveCurrency === "RUB"
						? "Итого стоимость оказанных медицинских услуг (НДС не облагается):"
						: "Итого стоимость оказанных медицинских услуг:"}
				</td>
				<td
					className="border border-slate-300 p-2.5 text-right dente-money font-sans tabular-nums text-sm font-black"
					style={{ color: palette.primaryDark }}
				>
					{netFormatted}
				</td>
			</tr>
		</>
	);
};
