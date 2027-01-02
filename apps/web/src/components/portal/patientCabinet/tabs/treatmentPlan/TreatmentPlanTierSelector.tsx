import React from "react";
import { CheckCircle2, Sparkles } from "lucide-react";
import { DenteSegmented } from "../../../../ui/DenteSegmented";
import type { PatientPersonalCabinetData, TreatmentPlanTier } from "../../patientCabinetEngine.js";
import { formatRubles } from "../../patientCabinetEngine.js";

interface TreatmentPlanTierSelectorProps {
	readonly threeTierModel: NonNullable<PatientPersonalCabinetData["threeTierModel"]>;
	readonly selectedTier: "basic" | "standard" | "premium" | null;
	readonly onSelectTier: (tier: "basic" | "standard" | "premium") => void;
}

export const TreatmentPlanTierSelector: React.FC<TreatmentPlanTierSelectorProps> = ({
	threeTierModel,
	selectedTier,
	onSelectTier,
}) => {
	const getTier = (key: "basic" | "standard" | "premium"): TreatmentPlanTier | undefined => {
		if (Array.isArray(threeTierModel.tiers)) {
			return threeTierModel.tiers.find(
				(t) => t.tierId === key || ("id" in t && t.id === key),
			);
		}
		return undefined;
	};

	const currentTierObj = selectedTier ? getTier(selectedTier) : undefined;
	const benefitsList: readonly string[] = currentTierObj?.advantagesRu ?? currentTierObj?.benefits ?? [];
	const summaryText: string = currentTierObj?.summaryRu ?? currentTierObj?.subtitleRu ?? "";

	return (
		<div className="pc-card pc-tier-selector-card" data-testid="pc-3tier-selector">
			<div className="pc-tier-header">
				<span className="pc-tier-label">Сравнение тарифов лечения:</span>
				<span className="pc-tier-current-badge">
					Выбран тариф:{" "}
					<strong>
						{selectedTier === "basic"
							? "Эконом"
							: selectedTier === "standard"
								? "Оптимум"
								: selectedTier === "premium"
									? "Премиум"
									: "Не выбран"}
					</strong>
				</span>
			</div>

			<DenteSegmented
				ariaLabel="Сравнение тарифов лечения"
				fullWidth
				className="pc-tier-segmented-control"
				value={selectedTier}
				onChange={onSelectTier}
				options={(["basic", "standard", "premium"] as const).map((tierKey) => {
					const tierObj = getTier(tierKey);
					const shortName = tierKey === "basic" ? "Эконом" : tierKey === "premium" ? "Премиум" : "Оптимум";
					const priceText = tierObj?.totalCostRub != null ? formatRubles(tierObj.totalCostRub) : "—";
					return {
						value: tierKey,
						label: `${shortName} (${priceText})`,
						shortLabel: shortName,
						testId: `btn-tier-${tierKey}`,
						...(tierKey === "standard" ? { icon: <Sparkles className="w-3.5 h-3.5 shrink-0" /> } : {}),
					};
				})}
			/>

			{currentTierObj && (
				<div className="pc-tier-details-box">
					<div className="flex items-center justify-between gap-2 flex-wrap mb-1">
						<strong className="text-sm text-[var(--pc-text-main)]">
							{currentTierObj.titleRu || currentTierObj.nameRu || currentTierObj.tierNameRu}
						</strong>
						<strong className="text-sm font-bold text-[var(--pc-accent-text)] dente-money">
							{formatRubles(currentTierObj.totalCostRub)}
						</strong>
					</div>
					{summaryText && <p className="pc-tier-summary">{summaryText}</p>}
					{benefitsList.length > 0 && (
						<div className="pc-tier-features-list">
							{benefitsList.map((adv, i) => (
								<div key={i} className="pc-tier-feature-item">
									<CheckCircle2 size={15} className="pc-icon-success" />
									<span>{adv}</span>
								</div>
							))}
						</div>
					)}
				</div>
			)}
		</div>
	);
};
