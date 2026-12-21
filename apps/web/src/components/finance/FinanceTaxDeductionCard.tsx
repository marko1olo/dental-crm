import React from "react";
import { formatKopecksToRub, rublesToKopecks } from "@dental/shared";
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
	money = (val) => (val !== null ? formatKopecksToRub(rublesToKopecks(val)) : "—"),
	className = "",
	onOpenCertificateModal,
}) => {
	const displayValue =
		taxDeductionEligibleRub !== null && taxDeductionEligibleRub !== undefined
			? money(taxDeductionEligibleRub)
			: "—";

	const isZero = taxDeductionEligibleRub === 0;

	return (
		<article
			className={`finance-tax-deduction-card pb-3 min-w-0 overflow-hidden ${className}`.trim()}
			data-testid="finance-tax-deduction-card"
		>
			<span>Вычет</span>
			<strong className={`dente-money font-mono tabular-nums text-left whitespace-nowrap ${isZero ? "text-[var(--ink-muted)]" : "text-[var(--ink)]"}`}>
				{displayValue}
			</strong>
			<p className="leading-relaxed text-[var(--muted)] m-0">
				медицинские услуги, пригодные для справки
			</p>
			{onOpenCertificateModal && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					fullWidth
					onClick={onOpenCertificateModal}
					className="finance-tax-cert-btn mt-1.5"
				>
					Справка ФНС
				</DenteButton>
			)}
		</article>
	);
};
