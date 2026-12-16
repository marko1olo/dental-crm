import { Check } from "lucide-react";
import { CHAIR_COLOR_PRESETS } from "./chairPresets";
import { DenteButton } from "../../ui";

interface QuickAddChairColorPickerProps {
	selectedColor: string;
	onSelectColor: (hex: string) => void;
}

export function QuickAddChairColorPicker({
	selectedColor,
	onSelectColor,
}: QuickAddChairColorPickerProps) {
	return (
		<div className="space-y-1.5">
			<span
				id="quick-add-chair-colors-label"
				className="block text-xs font-semibold text-[var(--muted)]"
			>
				Цветовой маркер в сетке
			</span>
			<div
				className="grid grid-cols-7 sm:grid-cols-7 gap-2"
				role="radiogroup"
				aria-labelledby="quick-add-chair-colors-label"
			>
				{CHAIR_COLOR_PRESETS.map((preset) => {
					const isSelected =
						selectedColor.toLowerCase() === preset.hex.toLowerCase();
					return (
						<DenteButton
							key={preset.id}
							type="button"
							variant="ghost"
							size="md"
							onClick={() => onSelectColor(preset.hex)}
							className={`relative rounded-xl ${
								isSelected
									? "scale-110 shadow-md ring-2 ring-[var(--teal,#0d9488)] ring-offset-1"
									: "hover:scale-105"
							}`}
							style={{
								width: "44px",
								height: "44px",
								minHeight: "44px",
								minWidth: "44px",
								backgroundColor: preset.hex,
								borderColor: preset.darkHex,
							}}
							title={preset.label}
							data-testid={`quick-add-chair-color-${preset.id}`}
							role="radio"
							aria-checked={isSelected}
						>
							{isSelected ? (
								<Check className="h-4 w-4 text-white drop-shadow-sm" />
							) : undefined}
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
}
