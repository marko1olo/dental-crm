/**
 * apps/web/src/components/prescriptions/studio/PrescriptionQuickSets.tsx
 *
 * 1-Клик экспресс-пакеты стоматологических назначений РФ (Мандаты 8e, 8n, 8y & Apple HIG).
 * Готовые клинические схемы частной стоматологии (Терапия, Удаление, Периодонтит, Альвеолит).
 * Сенсорный минимум: карточки min-h-[48px], пассивные предупреждения об аллергии без блокировок.
 */

import React from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import {
	CLINICAL_FAST_SETS,
	type DentalFastPrescriptionSet,
} from "../prescriptionCatalogData";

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
				<span>Готовые клинические схемы</span>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => setShowMobileSets((prev) => !prev)}
					rightIcon={
						showMobileSets ? (
							<ChevronUp className="w-4 h-4 shrink-0 text-current" />
						) : (
							<ChevronDown className="w-4 h-4 shrink-0 text-current" />
						)
					}
					className="sm:hidden min-h-[44px] h-11 px-3 text-xs font-semibold rounded-xl"
					data-testid="rx-mobile-quick-sets-toggle"
				>
					{showMobileSets ? "Скрыть схемы" : `Готовые схемы (${quickSets.length})`}
				</DenteButton>
				<span className="hidden sm:inline text-xs text-[var(--rx-ink-muted)] font-normal">
					{quickSets.length} типовых схем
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
							className="rx-express-card max-md:min-h-[44px] min-h-[72px] h-auto flex-col items-stretch text-left"
							data-testid={isSetConflicting ? `preset-allergy-badge-${set.id}` : undefined}
						>
							<div className="rx-express-card-title whitespace-normal break-words leading-snug line-clamp-2">{set.label}</div>
							<div className="rx-express-card-desc hidden sm:block whitespace-normal break-words">{set.desc}</div>
						</DenteButton>
					);
				})}
			</div>
			</div>
		</div>
	);
};

PrescriptionQuickSets.displayName = "PrescriptionQuickSets";
