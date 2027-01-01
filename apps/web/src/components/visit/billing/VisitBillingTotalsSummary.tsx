/**
 * apps/web/src/components/visit/billing/VisitBillingTotalsSummary.tsx
 * Gross totals, doctor discount summary, and final total due.
 * Compliant with Mandate 8b (<= 120 lines).
 */

import type { WorldCurrencyCode } from "@dental/shared";
import React from "react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import type { VisitBillingTotals } from "../visitBillingTypes.js";
import { VisitBillingDiscountPopover } from "./VisitBillingDiscountPopover.js";

export interface VisitBillingTotalsSummaryProps {
	totals: VisitBillingTotals;
	isGlobalWarranty100: boolean;
	globalDiscountPercent: number;
	globalDiscountReason: string;
	onApplyGlobalDiscount: (percent: number, reason: string) => void;
	currencyCode?: WorldCurrencyCode | undefined;
	locale?: string | undefined;
}

export const VisitBillingTotalsSummary: React.FC<VisitBillingTotalsSummaryProps> = ({
	totals,
	isGlobalWarranty100,
	globalDiscountPercent,
	globalDiscountReason,
	onApplyGlobalDiscount,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	};
	return (
		<div className="flex items-center justify-between flex-wrap gap-2 text-xs">
			<div className="space-y-0.5">
				<div className="text-[var(--muted,#64748b)]">
					Сумма по прейскуранту:{" "}
					<strong className="dente-money text-[var(--ink,#0f172a)] font-sans tabular-nums">
						{formatMajorDisplayMoney(totals.rawTotalRub, moneyOpts)}
					</strong>
				</div>
				{totals.discountRub > 0 && (
					<div className="text-amber-700 dark:text-amber-300 font-medium">
						Скидка врача:{" "}
						<strong className="dente-money font-sans tabular-nums">
							−{formatMajorDisplayMoney(totals.discountRub, moneyOpts)} ({totals.effectiveDiscountPercent}%)
						</strong>
					</div>
				)}
				{totals.totalLabCostRub && totals.totalLabCostRub > 0 ? (
					<div className="text-amber-800 dark:text-amber-300 font-medium" data-testid="badge-total-lab-cost">
						Себестоимость ЗТЛ:{" "}
						<strong className="dente-money font-sans tabular-nums">
							{formatMajorDisplayMoney(totals.totalLabCostRub, moneyOpts)}
						</strong>
					</div>
				) : null}
			</div>

			<div className="flex items-center gap-3 flex-wrap">
				<VisitBillingDiscountPopover
					isGlobalWarranty100={isGlobalWarranty100}
					globalDiscountPercent={globalDiscountPercent}
					globalDiscountReason={globalDiscountReason}
					onApplyGlobalDiscount={onApplyGlobalDiscount}
				/>

				<div className="text-right">
					<div className="text-xs text-[var(--muted)] font-semibold">
						Итого к оплате:
					</div>
					<div
						className={`dente-money text-lg font-black font-sans tabular-nums ${
							totals.isWarranty100
								? "text-emerald-600 dark:text-emerald-400"
								: "text-[var(--ink,#0f172a)]"
						}`}
						data-testid="visit-billing-total-due"
					>
						{totals.isWarranty100
							? `${formatMajorDisplayMoney(0, moneyOpts)} (Гарантия)`
							: formatMajorDisplayMoney(totals.totalDueRub, moneyOpts)}
					</div>
				</div>
			</div>
		</div>
	);
};
