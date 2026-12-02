import React from "react";
import { Star } from "lucide-react";
import type { TreatmentPlanTier, TreatmentPlanTierId } from "./types";
import { DenteButton } from "../ui/DenteButton";

export interface TreatmentPlan3TierMobileSegmentedProps {
	readonly tiers: readonly TreatmentPlanTier[];
	readonly activeTierId: TreatmentPlanTierId;
	readonly onSelectTier: (tier: TreatmentPlanTier) => void;
	readonly getTierShortLabel: (tier: TreatmentPlanTier) => string;
}

export const TreatmentPlan3TierMobileSegmented: React.FC<TreatmentPlan3TierMobileSegmentedProps> = ({
	tiers,
	activeTierId,
	onSelectTier,
	getTierShortLabel,
}) => {
	return (
		<div
			className="treatment-mobile-tier-bar tp-segmented-control sm:hidden w-full p-1.5 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] shadow-inner flex items-stretch gap-1.5"
			data-testid="treatment-3tier-segmented-control"
		>
			{tiers.map((tier) => {
				const isCurrent = activeTierId === tier.tierId;
				const shortLabel = getTierShortLabel(tier);
				const hasExplicitRecommendation = tiers.some((t) => t.isRecommended);
				const isRecommended = hasExplicitRecommendation
					? Boolean(tier.isRecommended)
					: tier.tierId === "optimum" || tier.tierId === "standard";
				return (
					<DenteButton
						key={tier.tierId}
						variant="secondary"
						size="md"
						onClick={() => onSelectTier(tier)}
						className={`treatment-mobile-tier-btn ${isCurrent ? "active " : ""}${tier.tierId} flex-1 min-h-[50px] !h-auto !py-1.5 !px-2 !rounded-xl !flex-col !gap-0.5 min-w-0 ${
							isCurrent
								? "!bg-[var(--paper-strong,var(--paper))] !text-[var(--ink)] !shadow-md !font-extrabold !border-[var(--primary)]/40"
								: "!bg-[var(--paper-soft)] !text-[var(--ink-muted)] !border-[var(--line-subtle)] font-medium"
						}`}
						data-testid={`segmented-tab-${tier.tierId}`}
						aria-pressed={isCurrent}
					>
						<span className="text-xs truncate flex items-center justify-center gap-1 max-w-full min-w-0 font-bold">
							{isRecommended && (
								<Star size={11} className="text-[var(--primary)] fill-[var(--primary)] shrink-0" />
							)}
							<span className="truncate min-w-0">{shortLabel}</span>
						</span>
						<span
							className={`text-[11px] font-mono font-bold whitespace-nowrap tier-price ${
								isCurrent ? "text-[var(--primary)]" : "opacity-90 text-[var(--ink-muted)]"
							}`}
						>
							{tier.totalRub.toLocaleString("ru-RU")} ₽
						</span>
					</DenteButton>
				);
			})}
		</div>
	);
};
