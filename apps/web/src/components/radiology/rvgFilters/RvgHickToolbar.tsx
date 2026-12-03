import React from "react";
import {
	ChevronDown, ChevronUp, Contrast, Eye, Layers,
	RotateCcw, RotateCw, Ruler, Sliders, Sparkles,
} from "lucide-react";
import { RVG_FILTER_PRESETS, type RvgFilterPreset, type RvgFilterValues } from "./rvgFilterTypes.js";
import { DenteButton } from "../../ui";

export interface RvgHickToolbarProps {
	filters: RvgFilterValues; activePresetId: string; layout: "toolbar" | "dock"; disabled: boolean;
	showFineTuning: boolean; setShowFineTuning: React.Dispatch<React.SetStateAction<boolean>>;
	isSplitCompare: boolean; onToggleSplitCompare?: ((enabled: boolean) => void) | undefined;
	isMeasuring: boolean; onToggleMeasure?: (() => void) | undefined; onRotate?: (() => void) | undefined;
	onToggle: (key: "invert" | "denoise" | "emboss") => void;
	onSliderChange: (key: keyof RvgFilterValues, value: number) => void;
	onPresetClick: (preset: RvgFilterPreset) => void; onReset: () => void;
}

export function RvgHickToolbar({
	filters, activePresetId, layout, disabled, showFineTuning, setShowFineTuning,
	isSplitCompare, onToggleSplitCompare, isMeasuring, onToggleMeasure, onRotate,
	onToggle, onSliderChange, onPresetClick, onReset,
}: RvgHickToolbarProps) {
	const btnBase = "px-2.5 py-1 h-8 min-h-[32px] max-h-[34px] rounded-md text-xs font-semibold gap-1 shrink-0";
	const btnInactive = "bg-[var(--paper)] border-[var(--line)] text-[var(--ink)] hover:bg-[var(--paper-soft)]";
	const btnActive = "bg-[var(--primary)] border-[var(--primary)] text-white shadow-sm";

	return (
		<div
			className={`rvg-filters-1row-toolbar flex items-center gap-1.5 p-1 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]/95 backdrop-blur-md text-xs shadow-xl ${
				layout === "dock" ? "flex-wrap justify-start" : "justify-between h-9 min-h-[34px] max-h-[36px] overflow-x-auto whitespace-nowrap"
			}`}
			data-testid="rvg-filters-1row-toolbar"
		>
			<div className={`flex items-center gap-1.5 ${layout === "dock" ? "flex-wrap" : "shrink-0"}`}>
				<DenteButton variant={filters.invert ? "primary" : "secondary"} size="sm" disabled={disabled} onClick={() => onToggle("invert")} className={`${btnBase} ${filters.invert ? btnActive : btnInactive}`} title="Инверсия (Негатив / Позитив)" data-testid="rvg-toggle-invert-btn" leftIcon={<Contrast className="w-3.5 h-3.5 shrink-0" />}>
					<span>Негатив</span>
				</DenteButton>

				<select value={activePresetId} onChange={(e) => { const p = RVG_FILTER_PRESETS.find((item) => item.id === e.target.value); if (p) onPresetClick(p); }} className="px-2.5 py-0.5 h-8 min-h-[32px] max-h-[34px] rounded-md text-xs font-semibold border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] outline-none cursor-pointer shrink-0" title="Клинический контраст (Закон Хика)" data-testid="rvg-contrast-preset-select">
					{RVG_FILTER_PRESETS.map((p) => (<option key={p.id} value={p.id} className="bg-[var(--paper)] text-[var(--ink)]">{p.label}</option>))}
				</select>

				<DenteButton variant="secondary" size="sm" disabled={disabled} onClick={() => onSliderChange("sharpness", filters.sharpness === 0 ? 50 : filters.sharpness === 50 ? 100 : 0)} className={`${btnBase} ${filters.sharpness > 0 ? "bg-[var(--primary)]/15 border-[var(--primary)] text-[var(--primary)]" : btnInactive}`} title="Резкость (USM): 0%, 50%, 100%" data-testid="rvg-sharpness-quick-btn" leftIcon={<Sliders className="w-3.5 h-3.5 shrink-0" />}>
					<span>Резкость {filters.sharpness > 0 ? `${filters.sharpness}%` : ""}</span>
				</DenteButton>

				<DenteButton variant={activePresetId === "perio" ? "primary" : "secondary"} size="sm" disabled={disabled} onClick={() => { const perio = RVG_FILTER_PRESETS.find((p) => p.id === "perio"); const std = RVG_FILTER_PRESETS.find((p) => p.id === "standard"); if (perio && std) onPresetClick(activePresetId === "perio" ? std : perio); }} className={`${btnBase} ${activePresetId === "perio" ? btnActive : btnInactive}`} title="Костный фильтр: визуализация трабекул" data-testid="rvg-toggle-bone-filter-btn" leftIcon={<Sparkles className="w-3.5 h-3.5 shrink-0" />}>
					<span>Кость</span>
				</DenteButton>

				<DenteButton variant={filters.emboss ? "primary" : "secondary"} size="sm" disabled={disabled} onClick={() => onToggle("emboss")} className={`${btnBase} ${filters.emboss ? btnActive : btnInactive}`} title="Псевдорельеф 45° (Emboss)" data-testid="rvg-toggle-emboss-btn" leftIcon={<Layers className="w-3.5 h-3.5 shrink-0" />}>
					<span>Рельеф</span>
				</DenteButton>

				{onToggleMeasure && (
					<DenteButton variant={isMeasuring ? "primary" : "secondary"} size="sm" disabled={disabled} onClick={onToggleMeasure} className={`${btnBase} ${isMeasuring ? btnActive : btnInactive}`} title="Инструмент измерения (линейка)" data-testid="rvg-measure-btn" leftIcon={<Ruler className="w-3.5 h-3.5 shrink-0" />}>
						<span>Замер</span>
					</DenteButton>
				)}

				{onRotate && (
					<DenteButton variant="secondary" size="sm" disabled={disabled} onClick={onRotate} className={`${btnBase} ${btnInactive}`} title="Повернуть снимок на 90° (R)" data-testid="rvg-rotate-btn-toolbar" leftIcon={<RotateCcw className="w-3.5 h-3.5 hidden" />}>
						<RotateCw className="w-3.5 h-3.5 shrink-0" /> <span>90°</span>
					</DenteButton>
				)}

				<DenteButton variant="secondary" size="sm" disabled={disabled} onClick={onReset} className={`${btnBase} bg-[var(--paper)] border-[var(--line)] text-[var(--ink-muted)] hover:text-rose-600 hover:bg-[var(--paper-soft)]`} title="Сбросить все фильтры" data-testid="rvg-reset-filters-btn" leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" />}>
					<span>Сброс</span>
				</DenteButton>
			</div>

			<div className="flex items-center gap-1.5 shrink-0 ml-auto">
				{onToggleSplitCompare && (
					<DenteButton variant={isSplitCompare ? "primary" : "secondary"} size="sm" disabled={disabled} onClick={() => onToggleSplitCompare(!isSplitCompare)} className={`px-2 py-1 h-7 min-h-[28px] max-h-[30px] rounded text-xs font-semibold gap-1 shrink-0 ${isSplitCompare ? "bg-cyan-600 border-cyan-500 text-white shadow-sm hover:bg-cyan-700" : btnInactive}`} title="Сравнить (До / После)" data-testid="rvg-toggle-split-btn" leftIcon={<Eye className="w-3.5 h-3.5 shrink-0" />}>
						<span>До/После</span>
					</DenteButton>
				)}
				{layout === "dock" && (
					<DenteButton variant="secondary" size="sm" onClick={() => setShowFineTuning((prev) => !prev)} className="px-2 py-1 h-7 min-h-[28px] max-h-[30px] rounded text-xs font-medium border-[var(--line,#334155)] bg-[var(--paper-strong,#0f172a)] text-[var(--muted,#94a3b8)] hover:text-[var(--ink,#c9d1d9)] gap-1 shrink-0" title="Тонкая настройка слайдеров" data-testid="rvg-toggle-fine-tuning-btn" rightIcon={showFineTuning ? <ChevronUp className="w-3 h-3 shrink-0" /> : <ChevronDown className="w-3 h-3 shrink-0" />}>
						<span>Слайдеры</span>
					</DenteButton>
				)}
			</div>
		</div>
	);
}
