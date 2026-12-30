import React from "react";
import { RotateCcw, Sliders } from "lucide-react";
import type { RadiologyQuickFilterState } from "./quickFilterTypes.js";
import { DenteButton, DenteCheckbox } from "../../ui";

export interface RadiologyQuickFiltersVerticalProps {
	filterState: RadiologyQuickFilterState;
	isAnyActive: boolean;
	disabled: boolean;
	className?: string;
	brightnessPct: number;
	contrastPct: number;
	onToggle: (key: keyof RadiologyQuickFilterState) => void;
	onReset: () => void;
	onAdjustBrightness?: ((step: number) => void) | undefined;
	onAdjustContrast?: ((step: number) => void) | undefined;
}

export function RadiologyQuickFiltersVertical({
	filterState, isAnyActive, disabled, className = "",
	brightnessPct, contrastPct, onToggle, onReset,
	onAdjustBrightness, onAdjustContrast,
}: RadiologyQuickFiltersVerticalProps) {
	return (
		<div
			data-testid="radiology-quick-filters-panel"
			className={`radiology-quick-filters-vertical flex flex-col gap-2 p-2.5 bg-[var(--paper,#0f172a)] border border-[var(--line,#1e293b)] rounded-lg text-xs select-none w-56 ${className}`}
		>
			<div className="flex items-center justify-between pb-1.5 border-b border-[var(--line,#1e293b)]">
				<span className="font-bold text-slate-200 text-[11px] flex items-center gap-1.5">
					<Sliders size={13} className="text-[#00C853]" />
					Управление окнами
				</span>
				{isAnyActive && (
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={onReset}
						disabled={disabled}
						className="h-auto min-h-0 px-1 py-0 text-[10px] text-[#00C853] hover:underline gap-0.5"
						data-testid="quick-filter-reset-top"
						leftIcon={<RotateCcw size={10} className="shrink-0" />}
					>
						<span>Сброс</span>
					</DenteButton>
				)}
			</div>

			<div className="grid grid-cols-2 gap-1.5 my-0.5">
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={() => onAdjustBrightness?.(10)}
					className="h-7 min-h-0 px-2 py-1 rounded bg-[#0369a1]/25 border border-[#0284c7]/40 text-[#38bdf8] text-[11px] font-bold justify-between hover:bg-[#0369a1]/40"
					title="Регулировка яркости"
					data-testid="quick-filter-brightness-pill"
				>
					<span className="text-[10px]">Яркость:</span>
					<span>{`${100 + brightnessPct}%`}</span>
				</DenteButton>

				<DenteButton
					variant="ghost"
					size="sm"
					onClick={() => onAdjustContrast?.(10)}
					className="h-7 min-h-0 px-2 py-1 rounded bg-[#7c3aed]/25 border border-[#8b5cf6]/40 text-[#c084fc] text-[11px] font-bold justify-between hover:bg-[#7c3aed]/40"
					title="Регулировка контраста"
					data-testid="quick-filter-contrast-pill"
				>
					<span className="text-[10px]">Контраст:</span>
					<span>{`${100 + contrastPct}%`}</span>
				</DenteButton>
			</div>

			<div className="flex flex-col gap-1 mt-1">
				<div data-testid="quick-filter-sharpness-label" className={`px-2 py-1 rounded transition-colors ${filterState.sharpness ? "bg-[rgba(94,234,212,0.18)] text-[var(--palette-teal-200)] font-bold" : "hover:bg-white/5 text-slate-300"}`}>
					<DenteCheckbox label="Резкость (USM)" checked={filterState.sharpness} onCheckedChange={() => onToggle("sharpness")} disabled={disabled} data-testid="quick-filter-sharpness" />
				</div>

				<div data-testid="quick-filter-max-sharpness-label" className={`px-2 py-1 rounded transition-colors ${filterState.maxSharpness ? "bg-[#00C853]/20 text-[#00C853] font-bold border border-[#00C853]/40" : "hover:bg-white/5 text-slate-300"}`}>
					<DenteCheckbox label="Макс. резкость" checked={filterState.maxSharpness} onCheckedChange={() => onToggle("maxSharpness")} disabled={disabled} data-testid="quick-filter-max-sharpness" />
				</div>

				<div data-testid="quick-filter-invert-label" className={`px-2 py-1 rounded transition-colors ${filterState.invert ? "bg-[#e11d48]/25 text-[#fb7185] font-bold" : "hover:bg-white/5 text-slate-300"}`}>
					<DenteCheckbox label="Инверсия (Негатив)" checked={filterState.invert} onCheckedChange={() => onToggle("invert")} disabled={disabled} data-testid="quick-filter-invert" />
				</div>

				<div data-testid="quick-filter-emboss-label" className={`px-2 py-1 rounded transition-colors ${filterState.pseudoRelief ? "bg-[#d97706]/25 text-[#fbbf24] font-bold" : "hover:bg-white/5 text-slate-300"}`}>
					<DenteCheckbox label="Псевдо-рельеф (45°)" checked={filterState.pseudoRelief} onCheckedChange={() => onToggle("pseudoRelief")} disabled={disabled} data-testid="quick-filter-emboss" />
				</div>
			</div>

			<DenteButton
				variant="ghost"
				size="sm"
				onClick={onReset}
				disabled={disabled || !isAnyActive}
				className={`mt-2 w-full font-semibold text-xs border gap-1.5 ${
					isAnyActive ? "bg-[var(--paper-soft,#1e293b)] hover:bg-[var(--paper-strong,#0f172a)] border-[var(--line,#475569)] text-[var(--ink,#c9d1d9)]" : "bg-[var(--paper,#0f172a)] border-[var(--line,#1e293b)] text-[var(--muted,#94a3b8)]"
				}`}
				data-testid="quick-filter-reset"
				leftIcon={<RotateCcw size={12} className="shrink-0" />}
			>
				<span>Сбросить</span>
			</DenteButton>
		</div>
	);
}
