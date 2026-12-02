import React from "react";
import { PenTool } from "lucide-react";
import type { TreatmentPlanTier } from "./types";
import { formatPlanPriceRub } from "./planPricing";
import { DenteButton } from "../ui/DenteButton";

export interface TreatmentPlan3TierMobileThumbBarProps {
	readonly activeTier: TreatmentPlanTier;
	readonly activePaymentMode: "installment" | "staged" | "discount";
	readonly installmentMonths: 3 | 6 | 12 | 24;
	readonly getTierShortLabel: (tier: TreatmentPlanTier) => string;
	readonly onSignClick: (e: React.MouseEvent, tier: TreatmentPlanTier) => void;
}

export const TreatmentPlan3TierMobileThumbBar: React.FC<TreatmentPlan3TierMobileThumbBarProps> = ({
	activeTier,
	activePaymentMode,
	installmentMonths,
	getTierShortLabel,
	onSignClick,
}) => {
	return (
		<div
			className="sm:hidden fixed left-0 right-0 bottom-0 z-40 px-4 py-3 pb-[max(14px,calc(12px+env(safe-area-inset-bottom,0px)))] bg-[var(--paper-strong,var(--paper,#ffffff))] backdrop-blur-2xl border-t border-[var(--line,var(--border,#cbd5e1))] shadow-2xl flex items-center justify-between gap-3"
			data-testid="treatment-mobile-floating-thumb-bar"
		>
			<div className="flex flex-col min-w-0 flex-1">
				<div className="flex items-center gap-1 text-xs text-[var(--muted,#64748b)] font-medium truncate">
					<span>Выбран:</span>
					<span className="font-extrabold text-[var(--ink,#0f172a)] truncate">
						{getTierShortLabel(activeTier)}
					</span>
				</div>
				<div className="text-lg font-black font-mono text-[var(--teal,var(--brand-primary))] whitespace-nowrap">
					{formatPlanPriceRub(activeTier.totalRub)}
				</div>
				{activePaymentMode === "installment" && (
					<div className="text-[10px] text-[var(--muted,#64748b)] font-mono whitespace-nowrap truncate">
						Рассрочка 0%: {(activeTier.installments?.[installmentMonths]?.monthlyPaymentRub ?? Math.round(activeTier.totalRub / installmentMonths)).toLocaleString("ru-RU")} ₽/мес
					</div>
				)}
			</div>

			<DenteButton
				variant="primary"
				size="lg"
				onClick={(e) => onSignClick(e, activeTier)}
				className="min-h-[52px] h-[52px] px-5 shrink-0 font-extrabold text-sm whitespace-nowrap"
				data-testid="mobile-primary-sign-btn"
				leftIcon={<PenTool className="w-4 h-4 shrink-0" />}
			>
				Утвердить план
			</DenteButton>
		</div>
	);
};
