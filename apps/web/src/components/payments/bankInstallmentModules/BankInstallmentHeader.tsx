import type { Kopecks, WorldCurrencyCode } from "@dental/shared";
import { CreditCard, X } from "lucide-react";
import React from "react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMinorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import { DenteButton } from "../../ui/DenteButton";

export interface BankInstallmentHeaderProps {
	readonly stageTitle?: string | undefined;
	readonly stageAmountKopecks: Kopecks;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
	readonly patientName?: string | undefined;
	readonly onClose: () => void;
}

export const BankInstallmentHeader: React.FC<BankInstallmentHeaderProps> = ({
	stageTitle = "Комплексный этап лечения",
	stageAmountKopecks,
	currencyCode,
	locale,
	patientName = "",
	onClose,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		locale ??
		(currencyCode !== undefined && currencyCode !== clinicLocale.currencyCode
			? undefined
			: clinicLocale.staffUiLocale);
	const formattedAmount = formatMinorDisplayMoney(stageAmountKopecks, {
		currencyCode: effectiveCurrency,
		...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
		trimWholeFraction: true,
	});

	return (
		<header className="bank-installment-header">
			<div className="flex items-center gap-3">
				<div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--teal-surface)] text-[var(--primary-text)] border border-[var(--teal-border)]">
					<CreditCard className="h-6 w-6" />
				</div>
				<div>
					<h3
						id="bank-installment-title"
						className="text-base font-bold text-[var(--ink)] flex flex-wrap items-center gap-2 m-0"
					>
						Оформление банковской рассрочки
						<span className="rounded-full bg-[var(--ok-bg)] px-2.5 py-0.5 text-xs font-bold text-[var(--ok-fg)] border border-[var(--ok-fg)]/30">
							0% переплат
						</span>
					</h3>
					<p className="text-xs text-[var(--ink-muted)] m-0 mt-0.5">
						{patientName ? `${patientName} · ` : ""}{stageTitle} (
						<strong className="text-[var(--ink)]">
							{formattedAmount}
						</strong>
						)
					</p>
				</div>
			</div>

			<DenteButton
				variant="ghost"
				size="sm"
				onClick={onClose}
				className="shrink-0"
				aria-label="Закрыть"
				data-testid="bank-installment-close-btn"
			>
				<X className="h-5 w-5" />
			</DenteButton>
		</header>
	);
};
