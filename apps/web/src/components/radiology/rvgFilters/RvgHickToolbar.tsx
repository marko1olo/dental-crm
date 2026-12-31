import React from "react";
import {
	ChevronDown, ChevronUp, Contrast, Eye, Layers,
	RotateCcw, RotateCw, Ruler, Sliders, Sparkles,
} from "lucide-react";
import { RVG_FILTER_PRESETS, type RvgFilterPreset, type RvgFilterValues } from "./rvgFilterTypes.js";
import { DenteButton, DenteSelect } from "../../ui";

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
	const btnBase = "h-8 min-h-[32px] px-2.5 rounded-md text-xs font-semibold gap-1.5 shrink-0 whitespace-nowrap";
	const btnInactive = "bg-[var(--paper)] border-[var(--line)] text-[var(--ink)] hover:bg-[var(--paper-soft)]";
	const btnActive = "bg-[rgba(94,234,212,0.18)] border-[var(--palette-teal-300)] text-[var(--ink)]";

	return (
		<div
			className={`rvg-filters-1row-toolbar flex items-center gap-1 p-1 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]/95 text-xs shadow-xl min-w-0 max-w-full flex-wrap ${
				layout === "dock" ? "justify-start" : "justify-end"
			}`}
			data-testid="rvg-filters-1row-toolbar"
		>
			<div className="flex items-center gap-1 flex-wrap min-w-0">
				<DenteButton variant="secondary" size="sm" disabled={disabled} onClick={() => onToggle("invert")} className={`${btnBase} ${filters.invert ? btnActive : btnInactive}`} title="Инверсия (Негатив / Позитив)" data-testid="rvg-toggle-invert-btn" leftIcon={<Contrast className="w-3.5 h-3.5 shrink-0" />}>
					<span>Негатив</span>
				</DenteButton>

				<div className="min-w-[104px] shrink-0" title="Контраст снимка">
					<DenteSelect
						value={activePresetId}
						options={RVG_FILTER_PRESETS.map((p) => ({
							value: p.id,
							label: p.label,
						}))}
						onChange={(val) => {
							const p = RVG_FILTER_PRESETS.find((item) => item.id === val);
							if (p) onPresetClick(p);
						}}
						testId="rvg-contrast-preset-select"
						ariaLabel="Контраст снимка"
					/>
				</div>

				<DenteButton variant="secondary" size="sm" disabled={disabled} onClick={() => onSliderChange("sharpness", filters.sharpness === 0 ? 50 : filters.sharpness === 50 ? 100 : 0)} className={`${btnBase} ${filters.sharpness > 0 ? btnActive : btnInactive}`} title="Резкость (USM): 0%, 50%, 100%" data-testid="rvg-sharpness-quick-btn" leftIcon={<Sliders className="w-3.5 h-3.5 shrink-0" />}>
					<span>Резкость{filters.sharpness > 0 ? ` ${filters.sharpness}%` : ""}</span>
				</DenteButton>

				<DenteButton variant="secondary" size="sm" disabled={disabled} onClick={() => { const perio = RVG_FILTER_PRESETS.find((p) => p.id === "perio"); const std = RVG_FILTER_PRESETS.find((p) => p.id === "standard"); if (perio && std) onPresetClick(activePresetId === "perio" ? std : perio); }} className={`${btnBase} ${activePresetId === "perio" ? btnActive : btnInactive}`} title="Костный фильтр: визуализация трабекул" data-testid="rvg-toggle-bone-filter-btn" leftIcon={<Sparkles className="w-3.5 h-3.5 shrink-0" />}>
					<span>Кость</span>
				</DenteButton>

				<DenteButton variant="secondary" size="sm" disabled={disabled} onClick={() => onToggle("emboss")} className={`${btnBase} ${filters.emboss ? btnActive : btnInactive}`} title="Псевдорельеф 45° (Emboss)" data-testid="rvg-toggle-emboss-btn" leftIcon={<Layers className="w-3.5 h-3.5 shrink-0" />}>
					<span>Рельеф</span>
				</DenteButton>

				{onToggleMeasure && (
					<DenteButton variant="secondary" size="sm" disabled={disabled} onClick={onToggleMeasure} className={`${btnBase} ${isMeasuring ? btnActive : btnInactive}`} title="Инструмент измерения (линейка)" data-testid="rvg-measure-btn" leftIcon={<Ruler className="w-3.5 h-3.5 shrink-0" />}>
						<span>Замер</span>
					</DenteButton>
				)}

				{onRotate && (
					<DenteButton variant="secondary" size="sm" disabled={disabled} onClick={onRotate} className={`${btnBase} ${btnInactive}`} title="Повернуть снимок на 90° (R)" data-testid="rvg-rotate-btn-toolbar" leftIcon={<RotateCw className="w-3.5 h-3.5 shrink-0" />}>
						<span>90°</span>
					</DenteButton>
				)}

				<DenteButton variant="secondary" size="sm" disabled={disabled} onClick={onReset} className={`${btnBase} bg-[var(--paper)] border-[var(--line)] text-[var(--ink-muted)] hover:text-[var(--bad-fg)] hover:bg-[var(--paper-soft)]`} title="Сбросить все фильтры" data-testid="rvg-reset-filters-btn" leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" />}>
					<span>Сброс</span>
				</DenteButton>
			</div>

			<div className="flex items-center gap-1.5 shrink-0">
				{onToggleSplitCompare && (
					<DenteButton variant="secondary" size="sm" disabled={disabled} onClick={() => onToggleSplitCompare(!isSplitCompare)} className={`${btnBase} ${isSplitCompare ? btnActive : btnInactive}`} title="Сравнить (До / После)" data-testid="rvg-toggle-split-btn" leftIcon={<Eye className="w-3.5 h-3.5 shrink-0" />}>
						<span>До/После</span>
					</DenteButton>
				)}
				{layout === "dock" && (
					<DenteButton variant="secondary" size="sm" onClick={() => setShowFineTuning((prev) => !prev)} className={`${btnBase} ${btnInactive}`} title="Тонкая настройка слайдеров" data-testid="rvg-toggle-fine-tuning-btn" rightIcon={showFineTuning ? <ChevronUp className="w-3 h-3 shrink-0" /> : <ChevronDown className="w-3 h-3 shrink-0" />}>
						<span>Слайдеры</span>
					</DenteButton>
				)}
			</div>
		</div>
	);
}
