import type { WorldCurrencyCode } from "@dental/shared";
import { CreditCard } from "lucide-react";
import React from "react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import { DenteBadge } from "../../ui";

export function AppointmentBalanceBadge({
	balance,
	currencyCode,
	locale,
}: {
	balance: number | null;
	currencyCode?: WorldCurrencyCode | undefined;
	locale?: string | undefined;
}) {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	};
	if (balance === null) return null;
	if (balance < 0) {
		const absFormatted = formatMajorDisplayMoney(Math.abs(balance), moneyOpts);
		return (
			<span
				title={`Задолженность пациента: ${absFormatted}`}
				data-testid="appointment-debt-badge"
				className="inline-flex shrink-0"
			>
				<DenteBadge
					tone="danger"
					icon={<CreditCard className="w-3 h-3 text-current shrink-0" />}
					className="tabular-nums border-[var(--bad-line)]"
				>
					Долг: {absFormatted}
				</DenteBadge>
			</span>
		);
	}
	if (balance > 0) {
		const formatted = formatMajorDisplayMoney(balance, moneyOpts);
		return (
			<span
				title={`Аванс/депозит пациента: ${formatted}`}
				className="inline-flex shrink-0"
			>
				<DenteBadge
					tone="success"
					className="tabular-nums border-[var(--ok-border)]"
				>
					Аванс: {formatted}
				</DenteBadge>
			</span>
		);
	}
	return null;
}
