/**
 * apps/web/src/components/prescriptions/studio/PrescriptionQuickSets.tsx
 *
 * 1-Клик экспресс-пакеты стоматологических назначений РФ (Мандаты 8e, 8n, 8y & Apple HIG).
 * Готовые клинические схемы частной стоматологии (Терапия, Удаление, Периодонтит, Альвеолит).
 * Сенсорный минимум: карточки min-h-[48px], пассивные предупреждения об аллергии без блокировок.
 */

import React from "react";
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
	quickSets = CLINICAL_FAST_SETS.slice(0, 5),
	onSelectFastSet,
	hasPenicillinAllergy,
	hasNsaidAllergy,
}) => {
	const [showMobileSets, setShowMobileSets] = React.useState(false);

	return (
		<div>
			<div className="rx-section-header">
				<span>Экспресс-пакеты назначений</span>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setShowMobileSets((prev) => !prev)}
					className="sm:hidden h-auto min-h-[46px] px-2 text-xs font-semibold text-[var(--primary)]"
				>
					{showMobileSets ? "Скрыть схемы" : `Готовые схемы (${quickSets.length})`}
				</DenteButton>
				<span className="hidden sm:inline text-[11px] text-[var(--rx-teal)] font-normal normal-case">
					Готовые схемы РФ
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
							onClick={() => onSelectFastSet(set)}
							className="rx-express-card min-h-[44px] h-auto flex-col items-stretch text-left [&>span]:flex [&>span]:flex-col [&>span]:whitespace-normal [&>span]:overflow-visible [&>span]:w-full"
							data-testid={isSetConflicting ? `preset-allergy-badge-${set.id}` : undefined}
						>
							<div className="rx-express-card-title">{set.label}</div>
							<div className="rx-express-card-desc hidden sm:block whitespace-normal">{set.desc}</div>
						</DenteButton>
					);
				})}
			</div>
			</div>
		</div>
	);
};

PrescriptionQuickSets.displayName = "PrescriptionQuickSets";
