/**
 * DENTE CRM — Mobile Window/Level (W/L) Tactile Drawer
 * Standards: Apple HIG Native Bottom Sheet, >=44px touch targets.
 */

import React from "react";
import { Contrast, Eye, Layers, RotateCcw, Sliders } from "lucide-react";
import type { RadiologyQuickFilterState } from "./RadiologyQuickFiltersPanel.js";
import { DenteButton, DenteDrawer, DenteSlider } from "../ui";

export interface SensorStudyMobileWlDrawerProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly brightnessPct: number;
	readonly contrastPct: number;
	readonly onBrightnessChange: (val: number) => void;
	readonly onContrastChange: (val: number) => void;
	readonly filters: RadiologyQuickFilterState;
	readonly onFilterChange: (next: Partial<RadiologyQuickFilterState>) => void;
	readonly onReset: () => void;
}

export const SensorStudyMobileWlDrawer: React.FC<SensorStudyMobileWlDrawerProps> = ({
	isOpen,
	onClose,
	brightnessPct,
	contrastPct,
	onBrightnessChange,
	onContrastChange,
	filters,
	onFilterChange,
	onReset,
}) => {
	return (
		<DenteDrawer
			open={isOpen}
			onClose={onClose}
			title="Яркость и контрастность (W/L)"
			side="right"
			testId="mobile-wl-drawer"
		>
			<div className="flex flex-col gap-4">
				{/* Brightness Slider (symmetric 100% baseline matches HotFolder) */}
				<div className="flex items-end gap-2">
					<DenteSlider
						label="Яркость"
						min={-100}
						max={100}
						step={5}
						value={brightnessPct}
						formatValue={(val) => `${100 + val}%`}
						onChange={onBrightnessChange}
						testId="mobile-slider-brightness"
						ariaLabel="Яркость"
						className="flex-1"
					/>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onBrightnessChange(0)}
						className="w-11 h-11 min-w-[44px] min-h-[44px] px-0 shrink-0"
						title="Сбросить яркость"
						aria-label="Сбросить яркость"
					>
						<RotateCcw size={15} className="shrink-0" />
					</DenteButton>
				</div>

				{/* Contrast Slider (symmetric 100% baseline matches HotFolder) */}
				<div className="flex items-end gap-2">
					<DenteSlider
						label="Контрастность"
						min={-100}
						max={100}
						step={5}
						value={contrastPct}
						formatValue={(val) => `${100 + val}%`}
						onChange={onContrastChange}
						testId="mobile-slider-contrast"
						ariaLabel="Контрастность"
						className="flex-1"
					/>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onContrastChange(0)}
						className="w-11 h-11 min-w-[44px] min-h-[44px] px-0 shrink-0"
						title="Сбросить контраст"
						aria-label="Сбросить контраст"
					>
						<RotateCcw size={15} className="shrink-0" />
					</DenteButton>
				</div>

				{/* Clinical Quick Presets */}
				<div>
					<span className="block text-[11px] font-semibold text-[var(--ink-muted)] tracking-normal mb-2">
						Клинические пресеты:
					</span>
						<div className="grid grid-cols-2 gap-2">
							<DenteButton
								variant="secondary"
								size="md"
								onClick={() => {
									onFilterChange({ sharpness: true, maxSharpness: false, invert: false, pseudoRelief: false });
									onBrightnessChange(0);
									onContrastChange(20);
								}}
								className="min-h-[44px] h-11 px-2 text-xs font-semibold gap-1.5 justify-start"
								title="Повысить резкость контуров"
								data-testid="preset-sharp-contours"
								leftIcon={<Eye size={14} className="text-[var(--ink-muted)] shrink-0" />}
							>
								<span>Резкость</span>
							</DenteButton>

							<DenteButton
								variant="secondary"
								size="md"
								onClick={() => {
									onFilterChange({ sharpness: true, maxSharpness: false, invert: true, pseudoRelief: false });
									onBrightnessChange(-5);
									onContrastChange(30);
								}}
								className="min-h-[44px] h-11 px-2 text-xs font-semibold gap-1.5 justify-start"
								title="Контраст эндо-каналов и верхушек корней"
								data-testid="preset-endo-canal"
								leftIcon={<Contrast size={14} className="text-[var(--ink-muted)] shrink-0" />}
							>
								<span>Эндо-канал</span>
							</DenteButton>

							<DenteButton
								variant="secondary"
								size="md"
								onClick={() => {
									onFilterChange({ sharpness: false, maxSharpness: true, invert: false, pseudoRelief: false });
									onBrightnessChange(10);
									onContrastChange(35);
								}}
								className="min-h-[44px] h-11 px-2 text-xs font-semibold gap-1.5 justify-start"
								title="Выделение костной ткани и трабекул"
								data-testid="preset-bone-tissue"
								leftIcon={<Sliders size={14} className="text-[var(--ink-muted)] shrink-0" />}
							>
								<span>Кость</span>
							</DenteButton>

							<DenteButton
								variant="secondary"
								size="md"
								onClick={() => {
									onFilterChange({ sharpness: false, maxSharpness: false, invert: false, pseudoRelief: true });
									onBrightnessChange(0);
									onContrastChange(15);
								}}
								className="min-h-[44px] h-11 px-2 text-xs font-semibold gap-1.5 justify-start"
								title="Псевдо-рельеф поверхности тканей"
								data-testid="preset-pseudo-relief"
								leftIcon={<Layers size={14} className="text-[var(--ink-muted)] shrink-0" />}
							>
								<span>Рельеф</span>
							</DenteButton>
						</div>
					</div>

					{/* Reset */}
					<div className="pt-2 border-t border-[var(--line)]">
						<DenteButton
							variant="secondary"
							size="lg"
							onClick={onReset}
							className="w-full text-xs font-bold gap-2"
							data-testid="mobile-btn-reset-filters"
							leftIcon={<RotateCcw size={14} className="shrink-0" />}
						>
							<span>Сбросить все настройки на норму</span>
						</DenteButton>
					</div>
				</div>
		</DenteDrawer>
	);
};
