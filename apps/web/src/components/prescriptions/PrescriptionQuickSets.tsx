/**
 * prescriptionQuickSets.tsx — Compact ready clinical regimen sets for A5 prescriptions.
 */

import React from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { CLINICAL_FAST_SETS, type DentalFastPrescriptionSet } from "./prescriptionCatalogData";

export interface PrescriptionQuickSetsProps {
	readonly quickSets?: readonly DentalFastPrescriptionSet[];
	readonly onSelectFastSet: (set: DentalFastPrescriptionSet) => void;
	readonly hasPenicillinAllergy: boolean;
	readonly hasNsaidAllergy: boolean;
}

export const PrescriptionQuickSets: React.FC<PrescriptionQuickSetsProps> = ({
	quickSets = CLINICAL_FAST_SETS,
	onSelectFastSet,
	hasPenicillinAllergy,
	hasNsaidAllergy,
}) => {
	const [showMobileSets, setShowMobileSets] = React.useState(false);

	return (
		<div>
			<div className="rx-section-header">
				<span>Готовые наборы</span>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => setShowMobileSets((prev) => !prev)}
					rightIcon={
						showMobileSets ? (
							<ChevronUp className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />
						) : (
							<ChevronDown className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />
						)
					}
					className="sm:hidden min-h-[44px] h-11 px-3 text-xs font-semibold rounded-xl"
					data-testid="rx-mobile-quick-sets-toggle"
				>
					{showMobileSets ? "Скрыть наборы" : `Наборы (${quickSets.length})`}
				</DenteButton>
				<span className="hidden sm:inline text-xs text-[var(--rx-ink-muted)] font-normal">
					{quickSets.length} схем
				</span>
			</div>
			<div className={showMobileSets ? "" : "hidden sm:block"}>
				<div className="rx-express-grid">
					{quickSets.map((set) => {
						const isSetConflicting =
							(hasPenicillinAllergy && set.drugIds.some((id) => id.includes("amoxiclav"))) ||
							(hasNsaidAllergy && set.drugIds.some((id) => id.includes("nimesulide")));
						return (
							<DenteButton
								key={set.id}
								type="button"
								variant="ghost"
								size="md"
								multiline
								onClick={() => onSelectFastSet(set)}
								className="rx-express-card max-md:min-h-[44px] min-h-[68px] h-auto flex-col items-stretch text-left"
								data-testid={isSetConflicting ? `preset-allergy-badge-${set.id}` : undefined}
							>
								<div className="rx-express-card-title whitespace-normal break-words leading-snug line-clamp-2">
									{set.label}
								</div>
								<div className="rx-express-card-desc hidden sm:block whitespace-normal break-words">
									{set.desc}
								</div>
							</DenteButton>
						);
					})}
				</div>
			</div>
		</div>
	);
};

PrescriptionQuickSets.displayName = "PrescriptionQuickSets";
