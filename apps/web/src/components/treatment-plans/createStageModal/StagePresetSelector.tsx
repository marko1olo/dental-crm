import React from "react";
import {
	STAGE_PRESETS,
	type StagePresetId,
} from "./stagePresetTypes";
import { DenteButton } from "../../ui/DenteButton";

export interface StagePresetSelectorProps {
	readonly selectedPreset: StagePresetId;
	readonly onSelectPreset: (preset: StagePresetId) => void;
}

export const StagePresetSelector: React.FC<StagePresetSelectorProps> = ({
	selectedPreset,
	onSelectPreset,
}) => {
	return (
		<div className="space-y-1.5">
			<label className="text-[11px] font-bold text-[var(--ink-muted)]">
				Клиническая специализация этапа:
			</label>
			<div className="grid grid-cols-2 gap-2">
				{STAGE_PRESETS.map((preset) => {
					const isSelected = selectedPreset === preset.id;
					return (
						<DenteButton
							key={preset.id}
							variant="secondary"
							size="md"
							onClick={() => onSelectPreset(preset.id)}
							className={`!h-auto !p-2.5 !rounded-xl !text-left !flex-col !items-start ${
								isSelected
									? "!bg-[var(--primary-soft)] !border-[var(--primary)] shadow-xs"
									: "!bg-[var(--paper-soft)]"
							}`}
						>
							<div className="font-bold text-xs text-[var(--ink,#0f172a)]">
								{preset.label}
							</div>
							<div className="text-[10px] text-[var(--ink-muted,#64748b)] mt-0.5 line-clamp-1 font-normal">
								{preset.desc}
							</div>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
