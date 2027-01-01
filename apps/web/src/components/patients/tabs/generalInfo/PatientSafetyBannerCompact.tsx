import React from "react";
import { HeartPulse, ShieldCheck } from "lucide-react";
import { DenteButton } from "../../../ui";
import type { PatientClinicalSafetyProfile, PatientSafetyEvaluationResult } from "../../safetyMath";
import { SafetyStatusBadge } from "./SafetyStatusBadge";
import { AllergyChipsGrid } from "./AllergyChipsGrid";

interface PatientSafetyBannerCompactProps {
	currentProfile: PatientClinicalSafetyProfile;
	safetyEvaluation: PatientSafetyEvaluationResult;
	disabled?: boolean;
	handleApplyNormAction: () => void;
	onToggleAllergy: (field: "hasPenicillinAllergy" | "hasNsaidAllergy" | "hasLatexAllergy") => void;
}

export const PatientSafetyBannerCompact: React.FC<PatientSafetyBannerCompactProps> = ({
	currentProfile, safetyEvaluation, disabled = false, handleApplyNormAction, onToggleAllergy,
}) => {
	const [showAllergyEditor, setShowAllergyEditor] = React.useState(false);
	const hasAnyAllergyOrFlag = Boolean(
		currentProfile.hasPenicillinAllergy ||
			currentProfile.hasNsaidAllergy ||
			currentProfile.hasLatexAllergy ||
			safetyEvaluation.hasCriticalStopFlags ||
			safetyEvaluation.hasHighRiskFlags,
	);
	const shouldShowChips = hasAnyAllergyOrFlag || showAllergyEditor;

	return (
		<div className="flex flex-col gap-2.5 max-md:gap-1.5 pt-3 max-md:pt-1.5 border-t border-[var(--line)]">
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<div className="flex items-center gap-2">
					<HeartPulse className="w-3.5 h-3.5 text-[var(--primary-text)]" />
					<span className="font-bold text-xs text-[var(--ink)]">
						Здоровье и аллергии
					</span>
				</div>
				<div className="flex items-center gap-2">
					{(safetyEvaluation.hasCriticalStopFlags || safetyEvaluation.hasHighRiskFlags) && (
						<SafetyStatusBadge evaluation={safetyEvaluation} />
					)}
					{!hasAnyAllergyOrFlag && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							data-testid="btn-expand-allergy-chips"
							onClick={() => setShowAllergyEditor((prev) => !prev)}
							disabled={disabled}
							className="h-auto! min-h-[44px] md:h-7! md:min-h-[28px] px-2.5 text-xs font-medium shrink-0"
						>
							<span>{showAllergyEditor ? "Свернуть" : "Указать аллергию"}</span>
						</DenteButton>
					)}
					{(safetyEvaluation.hasCriticalStopFlags || safetyEvaluation.hasHighRiskFlags) && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							data-testid="btn-somatic-healthy-norm"
							onClick={handleApplyNormAction}
							disabled={disabled}
							className="h-auto! min-h-[44px] md:h-7! md:min-h-[28px] px-2.5 text-xs font-medium shadow-2xs gap-1.5 shrink-0"
							title="Зафиксировать физиологическую норму: соматически здоров"
							leftIcon={<ShieldCheck className="w-3.5 h-3.5 shrink-0" />}
						>
							<span>Норма</span>
						</DenteButton>
					)}
				</div>
			</div>

			{shouldShowChips && (
				<AllergyChipsGrid
					currentProfile={currentProfile}
					disabled={disabled}
					onToggleAllergy={onToggleAllergy}
					variant="compact"
				/>
			)}
		</div>
	);
};
