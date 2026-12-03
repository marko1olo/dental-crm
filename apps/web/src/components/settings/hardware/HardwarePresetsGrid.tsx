import React from "react";
import { Plus } from "lucide-react";
import { DenteButton } from "../../ui";
import type { HardwarePreset } from "../../../services/hardware/hardwarePresets.js";

interface Props {
	presets: readonly HardwarePreset[];
	selectedPresetId: string;
	onSelectPreset: (id: string) => void;
	onAddDevice: (presetId: string) => void;
}

export const HardwarePresetsGrid: React.FC<Props> = ({
	presets,
	selectedPresetId,
	onSelectPreset,
	onAddDevice,
}) => {
	return (
		<div className="hw-presets-strip" data-testid="hardware-presets-picker">
			<div className="hw-presets-strip-header">
				<span>Каталог оборудования РФ / СНГ: выберите модель для быстрой настройки</span>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					className="hw-btn-compact"
					onClick={() => onAddDevice(selectedPresetId)}
					leftIcon={<Plus size={13} />}
				>
					Добавить выбранный
				
				</DenteButton>
			</div>

			<div className="hw-presets-grid">
				{presets.map((preset) => (
					<DenteButton
						key={preset.id}
						type="button"
						variant="secondary"
						className={`h-auto hw-preset-card flex-col items-stretch text-left whitespace-normal ${selectedPresetId === preset.id ? "border-[var(--primary)] bg-[var(--paper-soft)]" : ""}`}
						onClick={() => {
							onSelectPreset(preset.id);
							onAddDevice(preset.id);
						}}
					>
						<div className="hw-preset-card-top w-full">
							<span className="hw-preset-title">{preset.name}</span>
							<span className="hw-preset-badge">{preset.badgeText}</span>
						</div>
						<span className="hw-preset-desc font-normal w-full">{preset.description}</span>
					</DenteButton>
				))}
			</div>
		</div>
	);
};
