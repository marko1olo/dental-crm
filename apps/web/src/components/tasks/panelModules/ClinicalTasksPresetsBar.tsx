import React from "react";
import { CLINICAL_TASK_PRESETS } from "../clinicalTasksPresets";
import type { ClinicalTaskPreset } from "../clinicalTasksTypes";
import { DenteButton } from "../../ui";

export interface ClinicalTasksPresetsBarProps {
	readonly onCreatePresetTask: (preset: ClinicalTaskPreset) => void;
}

export const ClinicalTasksPresetsBar: React.FC<ClinicalTasksPresetsBarProps> = ({
	onCreatePresetTask,
}) => {
	return (
		<div className="clinical-task-presets mb-4 p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]">
			<span className="block mb-2 font-semibold text-sm text-[var(--ink)]">
				Быстрые клинические пресеты:
			</span>
			<div className="flex flex-wrap gap-2">
				{CLINICAL_TASK_PRESETS.map((preset) => (
					<DenteButton
						key={preset.id}
						variant="secondary"
						size="sm"
						data-testid={preset.testId}
						title={preset.hint}
						onClick={() => void onCreatePresetTask(preset)}
					>
						{preset.label}
					</DenteButton>
				))}
			</div>
		</div>
	);
};
