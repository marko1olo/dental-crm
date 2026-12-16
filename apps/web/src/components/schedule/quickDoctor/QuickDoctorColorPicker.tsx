/**
 * QuickDoctorColorPicker.tsx — Color palette selector for QuickAddDoctorModal.
 */

import React from "react";
import { Check, Palette } from "lucide-react";
import { DOCTOR_COLOR_PRESETS } from "./quickDoctorTypes";
import { DenteButton } from "../../ui";

interface QuickDoctorColorPickerProps {
	selectedColor: string;
	onSelectColor: (hex: string) => void;
}

export function QuickDoctorColorPicker({ selectedColor, onSelectColor }: QuickDoctorColorPickerProps) {
	return (
		<div className="space-y-1.5">
			<span
				id="quick-doctor-color-label"
				className="block text-xs font-semibold text-[var(--muted)] flex items-center gap-1.5"
			>
				<Palette className="w-3.5 h-3.5 text-[var(--teal)]" />
				<span>Цветовой бейдж врача (палитра)</span>
			</span>
			<div
				className="flex flex-wrap gap-2.5 pt-1"
				role="radiogroup"
				aria-labelledby="quick-doctor-color-label"
				data-testid="quick-doctor-color"
			>
				{DOCTOR_COLOR_PRESETS.map((preset) => {
					const isSelected = selectedColor.toLowerCase() === preset.hex.toLowerCase();
					return (
						<DenteButton
							key={preset.id}
							type="button"
							variant="ghost"
							size="md"
							onClick={() => onSelectColor(preset.hex)}
							className={`relative rounded-xl select-none ${
								isSelected
									? "scale-110 shadow-sm ring-2 ring-[var(--teal,#0d9488)]"
									: "hover:scale-105"
							}`}
							style={{
								width: "44px",
								height: "44px",
								backgroundColor: preset.hex,
								borderColor: isSelected ? "var(--ink,#0f172a)" : "rgba(0,0,0,0.1)",
								minHeight: "44px",
								minWidth: "44px",
							}}
							title={`${preset.label} (${preset.hex})`}
							data-testid={`quick-doctor-color-${preset.id}`}
							role="radio"
							aria-checked={isSelected}
						>
							{isSelected ? (
								<Check className="h-5 w-5 text-white drop-shadow-md" aria-hidden="true" />
							) : undefined}
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
}
