import type { WorldCurrencyCode } from "@dental/shared";
import { Sparkles } from "lucide-react";
import React from "react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMinorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import type {
	BankInstallmentCalculationResult,
	BankInstallmentProviderConfig,
	BankInstallmentProviderId,
} from "../bankInstallmentEngine";

export interface BankInstallmentBreakdownCardProps {
	readonly calculation: BankInstallmentCalculationResult;
	readonly selectedProvider: BankInstallmentProviderId;
	readonly activeProviderConfig: BankInstallmentProviderConfig;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const BankInstallmentBreakdownCard: React.FC<
	BankInstallmentBreakdownCardProps
> = ({ calculation, selectedProvider, activeProviderConfig, currencyCode, locale }) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		locale ??
		(currencyCode !== undefined && currencyCode !== clinicLocale.currencyCode
			? undefined
			: clinicLocale.staffUiLocale);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
		trimWholeFraction: true,
	};

	return (
		<div className="space-y-4">
			<div className="p-4 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-3">
				<div className="flex items-center justify-between">
					<span className="text-xs text-[var(--muted)]">
						Сумма этапа:
					</span>
					<strong className="dente-money text-sm text-[var(--ink)] font-sans tabular-nums">
						{formatMinorDisplayMoney(calculation.totalKopecks, moneyOpts)}
					</strong>
				</div>

				<div className="flex items-center justify-between pb-2 border-b border-[var(--line)]">
					<span className="text-xs text-[var(--muted)]">
						Переплата:
					</span>
					<span className="font-bold text-[var(--ok-fg)]">
						{formatMinorDisplayMoney(calculation.overpaymentKopecks, moneyOpts)} (0%)
					</span>
				</div>

				<div className="flex items-baseline justify-between pt-1">
					<div>
						<span className="text-xs font-bold text-[var(--ink)] block">
							{selectedProvider === "podeli"
								? "Платёж раз в 2 недели:"
								: "Ежемесячный платёж:"}
						</span>
						<span className="text-[11px] text-[var(--muted)]">
							{selectedProvider === "podeli"
								? "4 равных части по 25%"
								: `На ${calculation.termMonths} мес`}
						</span>
					</div>
					<div className="text-right">
						<span className="dente-money text-xl font-black text-[var(--primary-text)] font-sans tabular-nums">
							{formatMinorDisplayMoney(calculation.monthlyPaymentKopecks, moneyOpts)}
						</span>
						<span className="text-[11px] text-[var(--muted)] block">
							{selectedProvider === "podeli" ? "/ 2 нед." : "/ мес."}
						</span>
					</div>
				</div>
			</div>

			{/* Provider Advantages */}
			<div className="p-3.5 rounded-2xl bg-[var(--ok-bg)] border border-[var(--ok-fg)]/25 text-xs space-y-1.5">
				<div className="flex items-center gap-1.5 font-bold text-[var(--ok-fg)]">
					<Sparkles size={14} className="text-[var(--ok-fg)]" />
					<span>Преимущества {activeProviderConfig.name}:</span>
				</div>
				<ul className="space-y-1 text-[var(--ok-fg)] text-[11px] pl-4 list-disc">
					{activeProviderConfig.advantages.map((adv) => (
						<li key={adv}>{adv}</li>
					))}
				</ul>
			</div>

			{/* Payment Schedule Breakdown */}
			<div className="rounded-2xl border border-[var(--line)] bg-[var(--paper-strong)] p-4 space-y-2">
				<span className="font-bold text-xs text-[var(--ink)] block">
					График списаний:
				</span>
				<div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
					{calculation.schedule.slice(0, 4).map((item) => (
						<div
							key={item.paymentNumber}
							className="p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]"
						>
							<span className="text-[10px] text-[var(--muted)] block truncate">
								{item.dueDateText}
							</span>
							<strong className="dente-money text-xs font-sans tabular-nums text-[var(--ink)] block mt-0.5">
								{formatMinorDisplayMoney(item.amountKopecks, moneyOpts)}
							</strong>
						</div>
					))}
				</div>
			</div>
		</div>
	);
};
