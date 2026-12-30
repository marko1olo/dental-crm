import React from "react";
import { MEDICAL_REFUSAL_COMPLICATIONS_PRESET } from "@dental/shared";
import { Activity, Zap } from "lucide-react";
import { DenteButton } from "../../../ui/index.js";

interface RefusalPresetItem {
	readonly refusedIntervention: string;
	readonly clinicalIndication: string;
	readonly explainedRisks: readonly string[];
	readonly alternativesOffered: readonly string[];
	readonly urgentWarningSigns: readonly string[];
}

interface RefusalPresetsBarProps {
	onSelectPreset: (preset: RefusalPresetItem) => void;
}

export const RefusalPresetsBar: React.FC<RefusalPresetsBarProps> = ({ onSelectPreset }) => (
	<div className="mb-2">
		<span className="text-xs text-[var(--ink-muted)] flex items-center gap-1 mb-1.5">
			<Zap size={13} className="text-amber-500 shrink-0" aria-hidden="true" />
			<span>Клинические осложнения при отказе:</span>
		</span>
		<div className="flex flex-wrap gap-1.5">
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				leftIcon={<Activity className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
				onClick={() => onSelectPreset(MEDICAL_REFUSAL_COMPLICATIONS_PRESET.caries_endo_refusal)}
			>
				Отказ от терапии и эндодонтии
			</DenteButton>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => onSelectPreset(MEDICAL_REFUSAL_COMPLICATIONS_PRESET.surgery_extraction_refusal)}
			>
				Отказ от удаления и хирургии
			</DenteButton>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => onSelectPreset(MEDICAL_REFUSAL_COMPLICATIONS_PRESET.prosthetics_implant_refusal)}
			>
				Отказ от протезирования и имплантации
			</DenteButton>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => onSelectPreset(MEDICAL_REFUSAL_COMPLICATIONS_PRESET.anesthesia_refusal)}
			>
				Отказ от анестезии
			</DenteButton>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => onSelectPreset(MEDICAL_REFUSAL_COMPLICATIONS_PRESET.orthodontics_refusal)}
			>
				Отказ от ортодонтии
			</DenteButton>
		</div>
	</div>
);
