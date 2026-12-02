import React from "react";
import { DenteButton } from "../ui";

export interface FinanceTaxDeductionCardProps {
	taxDeductionEligibleRub?: number | null | undefined;
	money?: ((val: number | null) => string) | undefined;
	className?: string | undefined;
	onOpenCertificateModal?: (() => void) | undefined;
}

/**
 * FinanceTaxDeductionCard — Карточка расчета налогового вычета (13% / 15% НДФЛ, Код 01 / Код 02)
 * с безопасными отступами pb-3 и relaxed-интерлиньяжем для предотвращения обрезания текста.
 */
export const FinanceTaxDeductionCard: React.FC<FinanceTaxDeductionCardProps> = ({
	taxDeductionEligibleRub = null,
	money = (val) => (val !== null ? `${val.toLocaleString("ru-RU")} ₽` : "—"),
	className = "",
	onOpenCertificateModal,
}) => {
	const displayValue =
		taxDeductionEligibleRub !== null && taxDeductionEligibleRub !== undefined
			? money(taxDeductionEligibleRub)
			: "—";

	return (
		<article
			className={`finance-tax-deduction-card pb-3 flex flex-col justify-between gap-1.5 min-w-0 overflow-hidden ${className}`.trim()}
			data-testid="finance-tax-deduction-card"
		>
			<div className="finance-tax-card-header flex items-baseline justify-between gap-2 min-w-0 flex-wrap">
				<span className="text-xs font-bold text-[var(--muted)] shrink-0">Вычет</span>
				<strong className="font-mono tracking-tight tabular-nums text-[var(--ink)] whitespace-nowrap">{displayValue}</strong>
			</div>
			<p className="sr-only leading-relaxed text-xs text-[var(--muted)] m-0">
				медицинские услуги, пригодные для справки
			</p>
			{onOpenCertificateModal && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					fullWidth
					onClick={onOpenCertificateModal}
					className="finance-tax-cert-btn"
				>
					Справка ФНС
				</DenteButton>
			)}
		</article>
	);
};
