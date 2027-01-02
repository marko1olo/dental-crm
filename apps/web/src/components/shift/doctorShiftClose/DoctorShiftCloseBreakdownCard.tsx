import React from "react";
import { Banknote, Clock, CreditCard, QrCode } from "lucide-react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../i18n/formatDisplayMoney";

export interface DoctorShiftCloseBreakdownCardProps {
	readonly cashRub: number;
	readonly cardRub: number;
	readonly sbpRub: number;
	readonly depositRub: number;
	readonly effectiveTotalCashRub: number;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const DoctorShiftCloseBreakdownCard: React.FC<DoctorShiftCloseBreakdownCardProps> = ({
	cashRub,
	cardRub,
	sbpRub,
	depositRub,
	effectiveTotalCashRub,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const formatMoney = (amount: number): string =>
		formatMajorDisplayMoney(amount, {
			currencyCode: effectiveCurrency,
			locale: effectiveLocale,
			trimWholeFraction: true,
		});
	return (
	<div className="border border-[var(--line)] rounded-xl p-3 sm:p-3.5 bg-[var(--paper-soft)]">
		<div className="flex items-center justify-between mb-2.5">
			<span className="text-xs font-semibold text-[var(--muted)] flex items-center gap-1.5">
				<Banknote className="w-3.5 h-3.5 text-[var(--primary-text)]" /> Сданная касса и выручка
			</span>
			<span className="dente-money font-sans tabular-nums text-right text-xs font-bold text-[var(--ink)]">
				{formatMoney(effectiveTotalCashRub)}
			</span>
		</div>
		<div className="space-y-1.5 text-xs">
			<div className="flex items-center justify-between py-1 border-b border-[var(--line)]/50">
				<span className="flex items-center gap-1.5 text-[var(--muted)]">
					<Banknote className="w-3.5 h-3.5 text-[var(--muted)]" /> Наличные
				</span>
				<span className="dente-money font-sans tabular-nums text-right font-semibold text-[var(--ink)]">{formatMoney(cashRub)}</span>
			</div>
			<div className="flex items-center justify-between py-1 border-b border-[var(--line)]/50">
				<span className="flex items-center gap-1.5 text-[var(--muted)]">
					<CreditCard className="w-3.5 h-3.5 text-[var(--muted)]" /> Карты / POS-терминал
				</span>
				<span className="dente-money font-sans tabular-nums text-right font-semibold text-[var(--ink)]">{formatMoney(cardRub)}</span>
			</div>
			<div className="flex items-center justify-between py-1 border-b border-[var(--line)]/50">
				<span className="flex items-center gap-1.5 text-[var(--muted)]">
					<QrCode className="w-3.5 h-3.5 text-[var(--muted)]" /> СБП QR-код
				</span>
				<span className="dente-money font-sans tabular-nums text-right font-semibold text-[var(--ink)]">{formatMoney(sbpRub)}</span>
			</div>
			<div className="flex items-center justify-between py-1">
				<span className="flex items-center gap-1.5 text-[var(--muted)]">
					<Clock className="w-3.5 h-3.5 text-[var(--muted)]" /> Зачёт депозитов
				</span>
				<span className="dente-money font-sans tabular-nums text-right font-semibold text-[var(--ink)]">{formatMoney(depositRub)}</span>
			</div>
		</div>
	</div>
	);
};
