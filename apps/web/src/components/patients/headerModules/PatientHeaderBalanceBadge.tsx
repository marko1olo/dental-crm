import { Wallet } from "lucide-react";
import React from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";

export interface PatientHeaderBalanceBadgeProps {
	readonly patientId?: string | undefined;
	readonly patientFullName?: string | undefined;
	readonly balance: number | null | undefined;
	readonly testId?: string | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const PatientHeaderBalanceBadge: React.FC<
	PatientHeaderBalanceBadgeProps
> = ({
	patientId,
	patientFullName,
	balance,
	testId = "header-balance-badge",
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
	const handleQuickFinanceNav = () => {
		if (patientId) {
			usePatientStore.getState().setSelectedPatientId(patientId);
		}
		useAppStore.getState().setCurrentView("finance");
		showToast(
			patientFullName ? `Открыта касса: ${patientFullName}` : "Открыта касса",
			"info",
		);
	};

	const isUnknown = balance === null || balance === undefined || !Number.isFinite(balance);

	const balanceText = isUnknown
		? "—"
		: balance > 0
			? `+${formatMajorDisplayMoney(balance, moneyOpts)}`
			: balance < 0
				? `Долг ${formatMajorDisplayMoney(Math.abs(balance), moneyOpts)}`
				: formatMajorDisplayMoney(0, moneyOpts);

	const tooltip = isUnknown
		? "Баланс не рассчитан. Открыть кассу"
		: balance > 0
			? "Аванс и депозит пациента. Открыть кассу"
			: balance < 0
				? "Задолженность за оказанные услуги. Открыть кассу"
				: "Баланс нулевой — все услуги оплачены. Открыть кассу";

	const badgeColorClasses = isUnknown
		? "bg-[var(--paper-soft)] text-[var(--muted)] border-[var(--line)] hover:bg-[var(--paper)]"
		: balance > 0
			? "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)] hover:brightness-95"
			: balance < 0
				? "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)] hover:brightness-95"
				: "bg-[var(--paper-soft)] text-[var(--muted)] border-[var(--line)] hover:bg-[var(--paper)]";

	return (
		<DenteButton
			type="button"
			variant="secondary"
			onClick={handleQuickFinanceNav}
			className={`dente-money px-3 rounded-xl text-xs font-sans tabular-nums font-bold shrink-0 whitespace-nowrap gap-1.5 shadow-2xs ${badgeColorClasses}`}
			title={tooltip}
			data-testid={testId}
			leftIcon={<Wallet size={14} className="text-current shrink-0" />}
		>
			<span>{balanceText}</span>
		</DenteButton>
	);
};
