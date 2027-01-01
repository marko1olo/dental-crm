import React from "react";
import { RU_MONEY_MINUS, type WorldCurrencyCode } from "@dental/shared";
import { Wallet } from "lucide-react";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../../i18n/formatDisplayMoney";

export interface PersonalBalanceCardProps {
	readonly fullName?: string | null | undefined;
	readonly personalBalance: number;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const PersonalBalanceCard: React.FC<PersonalBalanceCardProps> = ({
	fullName: _fullName,
	personalBalance,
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
	const isPositive = personalBalance > 0;
	const isNegative = personalBalance < 0;
	const zeroLabel = formatMajorDisplayMoney(0, moneyOpts);
	const balanceLabel = formatMajorDisplayMoney(Math.abs(personalBalance), moneyOpts);

	return (
		<div
			className="p-3 sm:p-3.5 rounded-2xl bg-[var(--paper-soft)] border border-[var(--glass-border)] shadow-xs flex flex-col justify-between gap-1.5"
			data-testid="patient-balance-card"
		>
			<div className="flex items-start justify-between gap-2.5">
				<div className="flex items-center gap-3">
					<div className="w-11 h-11 rounded-xl bg-[var(--teal-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0 border border-[var(--primary)]/20">
						<Wallet className="w-6 h-6" />
					</div>
					<div>
						<span className="text-xs font-medium text-[var(--ink-muted)] block">
							Текущий баланс
						</span>
					</div>
				</div>

				<span
					className={`text-[11px] font-semibold px-2.5 py-1 rounded-full border shrink-0 ${
						isPositive
							? "bg-[var(--success-soft)] border-[var(--success-line)] text-[var(--success-ink)]"
							: isNegative
								? "bg-[var(--danger-soft)] border-[var(--danger-line)] text-[var(--danger-ink)]"
								: "bg-[var(--paper)] border-[var(--glass-border)] text-[var(--ink-muted)]"
					}`}
				>
					{isPositive ? "Аванс на счёте" : isNegative ? "Задолженность" : `Баланс ${zeroLabel}`}
				</span>
			</div>

			<div className="flex flex-wrap items-baseline gap-2 pt-1">
				<span
					className={`dente-money text-2xl sm:text-3xl font-black tracking-tight font-sans tabular-nums ${
						isPositive
							? "text-[var(--success-ink)]"
							: isNegative
								? "text-[var(--danger-ink)]"
								: "text-[var(--ink)]"
					}`}
					data-testid="personal-balance-amount-display"
				>
					{isPositive ? "+" : isNegative ? RU_MONEY_MINUS : ""}
					{balanceLabel}
				</span>
				{isPositive ? (
					<span className="text-xs text-[var(--muted)] font-medium">
						(доступно для списания)
					</span>
				) : null}
			</div>

			<p className="text-[11px] text-[var(--muted)] m-0 leading-normal border-t border-[var(--glass-border)] pt-2.5">
				{isNegative
					? "Не оплачено по счетам и плану лечения — примите оплату в кассе."
					: "Аванс можно списать на приёме сразу, без оплаты по терминалу."}
			</p>
		</div>
	);
};
