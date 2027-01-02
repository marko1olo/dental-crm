import type { Kopecks, WorldCurrencyCode } from "@dental/shared";
import { CheckCircle2, ShieldCheck } from "lucide-react";
import React from "react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMinorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import { DenteButton } from "../../ui/DenteButton";

export interface BankInstallmentFooterProps {
	readonly isApprovedState: boolean;
	readonly stageAmountKopecks: Kopecks;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
	readonly onClose: () => void;
	readonly onApprove?: () => void;
}

export const BankInstallmentFooter: React.FC<BankInstallmentFooterProps> = ({
	isApprovedState,
	stageAmountKopecks,
	currencyCode,
	locale,
	onClose,
	onApprove,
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

	if (isApprovedState) {
		return (
			<div
				className="p-4 rounded-2xl bg-[var(--ok-bg)] border border-[var(--ok-fg)]/35 text-[var(--ok-fg)] text-xs flex items-center justify-between gap-3"
				data-testid="installment-approved-banner"
			>
				<div className="flex items-center gap-2.5">
					<CheckCircle2 size={20} className="text-[var(--ok-fg)] shrink-0" />
					<div>
						<h4 className="font-bold text-sm">Рассрочка одобрена банком!</h4>
						<p className="text-[11px] mt-0.5">
							Средства в размере {formattedAmount} зачислены
							на эскроу-депозит пациента. Наряд в ЗТЛ разблокирован.
						</p>
					</div>
				</div>
				<DenteButton
					variant="primary"
					size="md"
					onClick={onClose}
					className="shrink-0"
				>
					Готово
				</DenteButton>
			</div>
		);
	}

	return (
		<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-[var(--line)]">
			<div className="text-[11px] text-[var(--ink-muted)] flex items-center gap-1.5">
				<ShieldCheck size={14} className="text-[var(--ok-fg)] shrink-0" />
				<span>
					Деньги поступают на счет клиники сразу после подтверждения банком
				</span>
			</div>

			<div className="flex items-center gap-2">
				{onApprove && (
					<DenteButton
						variant="primary"
						size="md"
						clinicalAutonomy
						onClick={onApprove}
						data-testid="approve-installment-btn"
					>
						Подтвердить одобрение банком
					</DenteButton>
				)}
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onClose}
				>
					Закрыть
				</DenteButton>
			</div>
		</div>
	);
};
