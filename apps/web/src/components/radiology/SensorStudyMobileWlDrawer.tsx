/**
 * DENTE CRM — Mobile Window/Level (W/L) Tactile Drawer
 * Standards: Apple HIG Native Bottom Sheet, >=44px touch targets.
 */

import React, { useEffect } from "react";
import { Contrast, RotateCcw, Sliders, Sparkles, X } from "lucide-react";
import type { RadiologyQuickFilterState } from "./RadiologyQuickFiltersPanel.js";
import { DenteButton } from "../ui";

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
	useEffect(() => {
		if (isOpen) {
			document.body.style.overflow = "hidden";
		} else {
			document.body.style.overflow = "";
		}
		return () => {
			document.body.style.overflow = "";
		};
	}, [isOpen]);

	if (!isOpen) return null;

	return (
		<div
			className="fixed inset-0 z-50 flex flex-col justify-end"
			data-testid="mobile-wl-drawer"
		>
			{/* Backdrop */}
			<div
				className="fixed inset-0 bg-black/70 backdrop-blur-xs transition-opacity duration-200"
				onClick={onClose}
				aria-hidden="true"
			/>

			{/* Drawer Surface */}
			<div
				className="relative z-10 w-full max-h-[82dvh] flex flex-col rounded-t-[24px] bg-[var(--paper)] border-t border-[var(--line)] shadow-2xl animate-in slide-in-from-bottom duration-250 p-4 pb-[max(20px,env(safe-area-inset-bottom))]"
				role="dialog"
				aria-modal="true"
				aria-label="Настройка яркости и контрастности снимка"
			>
				{/* Tactile Drag Handle */}
				<div className="flex justify-center pb-2 cursor-grab">
					<div className="w-10 h-1.5 rounded-full bg-[var(--line)]" />
				</div>

				{/* Header */}
				<div className="flex items-center justify-between pb-3 border-b border-[var(--line)]">
					<div className="flex items-center gap-2">
						<Sliders size={17} className="text-[var(--primary)]" />
						<h3 className="text-sm font-bold text-[var(--ink)] tracking-tight">
							Яркость и контрастность (W/L)
						</h3>
					</div>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={onClose}
						className="w-9 h-9 min-h-[36px] min-w-[36px] px-0 rounded-full bg-[var(--paper-soft)] text-[var(--ink-muted)] hover:text-[var(--ink)] border border-[var(--line)]"
						aria-label="Закрыть шторку"
					>
						<X size={16} className="shrink-0" />
					</DenteButton>
				</div>

				{/* Sliders Area */}
				<div className="py-3.5 flex flex-col gap-4 overflow-y-auto overscroll-contain">
					{/* Brightness Slider */}
					<div>
						<div className="flex items-center justify-between text-xs text-[var(--ink)] mb-1.5 font-semibold">
							<span>Яркость (Window Level)</span>
							<span className="font-mono text-[var(--primary)] font-bold">
								{brightnessPct > 0 ? `+${brightnessPct}%` : `${brightnessPct}%`}
							</span>
						</div>
						<div className="flex items-center gap-3">
							<input
								type="range"
								min="-100"
								max="100"
								step="5"
								value={brightnessPct}
								onChange={(e) => onBrightnessChange(Number(e.target.value))}
								className="flex-1 h-3 bg-[var(--paper-soft)] rounded-lg appearance-none cursor-pointer accent-[var(--primary)]"
								data-testid="mobile-slider-brightness"
								aria-label="Яркость"
							/>
							<DenteButton
								variant="secondary"
								size="sm"
								onClick={() => onBrightnessChange(0)}
								className="h-7 min-h-0 px-2 py-1 rounded text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink)]"
								title="Сбросить яркость на 0"
							>
								0%
							</DenteButton>
						</div>
					</div>

					{/* Contrast Slider */}
					<div>
						<div className="flex items-center justify-between text-xs text-[var(--ink)] mb-1.5 font-semibold">
							<span>Контрастность (Window Width)</span>
							<span className="font-mono text-[var(--primary)] font-bold">
								{contrastPct > 0 ? `+${contrastPct}%` : `${contrastPct}%`}
							</span>
						</div>
						<div className="flex items-center gap-3">
							<input
								type="range"
								min="-100"
								max="100"
								step="5"
								value={contrastPct}
								onChange={(e) => onContrastChange(Number(e.target.value))}
								className="flex-1 h-3 bg-[var(--paper-soft)] rounded-lg appearance-none cursor-pointer accent-[var(--primary)]"
								data-testid="mobile-slider-contrast"
								aria-label="Контрастность"
							/>
							<DenteButton
								variant="secondary"
								size="sm"
								onClick={() => onContrastChange(0)}
								className="h-7 min-h-0 px-2 py-1 rounded text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink)]"
								title="Сбросить контраст на 0"
							>
								0%
							</DenteButton>
						</div>
					</div>

					{/* Clinical Quick Presets */}
					<div>
						<span className="block text-[11px] font-semibold text-[var(--ink-muted)] tracking-normal mb-2">
							Клинические пресеты:
						</span>
						<div className="grid grid-cols-2 gap-2">
							<DenteButton
								variant="secondary"
								size="lg"
								onClick={() => {
									onFilterChange({ sharpness: true, maxSharpness: false, invert: false, pseudoRelief: false });
									onBrightnessChange(0);
									onContrastChange(20);
								}}
								className="px-3 text-xs font-bold gap-1.5"
								data-testid="preset-sharp-contours"
								leftIcon={<Sparkles size={13} className="text-[var(--primary)] shrink-0" />}
							>
								<span>Резкие контуры</span>
							</DenteButton>

							<DenteButton
								variant="secondary"
								size="lg"
								onClick={() => {
									onFilterChange({ sharpness: true, maxSharpness: false, invert: true, pseudoRelief: false });
									onBrightnessChange(-5);
									onContrastChange(30);
								}}
								className="px-3 text-xs font-bold gap-1.5"
								data-testid="preset-endo-canal"
								leftIcon={<Contrast size={13} className="text-amber-500 shrink-0" />}
							>
								<span>Эндо-канал (верхушки)</span>
							</DenteButton>

							<DenteButton
								variant="secondary"
								size="lg"
								onClick={() => {
									onFilterChange({ sharpness: false, maxSharpness: true, invert: false, pseudoRelief: false });
									onBrightnessChange(10);
									onContrastChange(35);
								}}
								className="px-3 text-xs font-bold gap-1.5"
								data-testid="preset-bone-tissue"
								leftIcon={<Sliders size={13} className="text-cyan-500 shrink-0" />}
							>
								<span>Костная ткань</span>
							</DenteButton>

							<DenteButton
								variant="secondary"
								size="lg"
								onClick={() => {
									onFilterChange({ sharpness: false, maxSharpness: false, invert: false, pseudoRelief: true });
									onBrightnessChange(0);
									onContrastChange(15);
								}}
								className="px-3 text-xs font-bold gap-1.5"
								data-testid="preset-pseudo-relief"
								leftIcon={<Sparkles size={13} className="text-emerald-500 shrink-0" />}
							>
								<span>Псевдо-рельеф 3D</span>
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
			</div>
		</div>
	);
};
