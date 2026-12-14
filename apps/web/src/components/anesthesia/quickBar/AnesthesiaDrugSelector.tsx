/**
 * @dental/web/components/anesthesia/quickBar/AnesthesiaDrugSelector.tsx
 * Quick Technique & Drug Preset Selector for Chairside Anesthesia (Mandates 8e, 8y, 8am, 8ze)
 * 1-click presets, min-h-[44px] touch target, zero cartoon emojis.
 */

import React from "react";
import { CheckCircle2, Syringe } from "lucide-react";
import { DenteButton, DenteSegmented, type DenteSegmentedOption } from "../../ui";
import {
	CLINICAL_FAST_PRESETS,
	type AnestheticDrugId,
	type ClinicalFastPresetItem,
	type InjectionTechniqueId,
} from "../anesthesiaCatalogData";

type QuickTechniqueId = "infiltration" | "mandibular_torus" | "intraligamentary_sta";

const TECHNIQUE_OPTIONS: readonly DenteSegmentedOption<QuickTechniqueId>[] = [
	{ value: "infiltration", label: "Инфильтрационная", testId: "technique-btn-infiltration" },
	{ value: "mandibular_torus", label: "Проводниковая", testId: "technique-btn-mandibular" },
	{ value: "intraligamentary_sta", label: "Интралигаментарная", testId: "technique-btn-intraligamentary" },
];

export interface AnesthesiaDrugSelectorProps {
	readonly techniqueId: InjectionTechniqueId;
	readonly onSelectTechnique: (tech: InjectionTechniqueId) => void;
	readonly selectedDrugId: AnestheticDrugId | "none";
	readonly carpulesCount: number;
	readonly onApplyPreset: (drugId: AnestheticDrugId | "none", count: number, technique: InjectionTechniqueId) => void;
}

export function AnesthesiaDrugSelector({
	techniqueId,
	onSelectTechnique,
	selectedDrugId,
	carpulesCount,
	onApplyPreset,
}: AnesthesiaDrugSelectorProps) {
	const activeTechnique: QuickTechniqueId =
		techniqueId === "mandibular_torus" || techniqueId === "intraligamentary_sta"
			? techniqueId
			: "infiltration";

	return (
		<div className="flex items-center gap-1.5 flex-wrap min-w-0" data-testid="anesthesia-chips-group">
			<DenteSegmented<QuickTechniqueId>
				options={TECHNIQUE_OPTIONS}
				value={activeTechnique}
				onChange={(next) => onSelectTechnique(next)}
				size="sm"
				ariaLabel="Техника анестезии"
			/>

			{CLINICAL_FAST_PRESETS.map((p: ClinicalFastPresetItem) => {
				const isSel = selectedDrugId === p.drugId;
				const isCardio = p.isCardioRecommended;
				return (
					<DenteButton
						key={p.testId}
						type="button"
						variant="secondary"
						size="md"
						onClick={() =>
							onApplyPreset(
								p.drugId,
								p.drugId === "none" ? 0 : carpulesCount > 0 ? carpulesCount : p.count,
								p.defaultTechnique ?? techniqueId,
							)
						}
						className={`secondary-button anesthesia-quick-btn min-h-[44px] h-11 shrink-0 whitespace-nowrap ${
							isSel
								? isCardio
									? "border-2 border-amber-600 bg-amber-500/10 font-bold"
									: "border-2 border-[var(--primary)] bg-[var(--teal-surface)] font-bold"
								: ""
						}`}
						data-testid={p.testId}
						leftIcon={
							p.drugId === "none" ? (
								<CheckCircle2 size={14} className="text-[var(--ink-muted)] shrink-0" />
							) : (
								<Syringe size={14} className={isCardio ? "text-amber-600 shrink-0" : "text-[var(--primary)] shrink-0"} />
							)
						}
					>
						<span>{p.shortLabelRu}</span>
						<span className="sr-only">{p.srOnlyText}</span>
					</DenteButton>
				);
			})}
		</div>
	);
}
