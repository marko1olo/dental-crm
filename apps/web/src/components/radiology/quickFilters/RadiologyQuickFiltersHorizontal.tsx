import React from "react";
import { RotateCcw, Sliders } from "lucide-react";
import type { RadiologyQuickFilterState } from "./quickFilterTypes.js";
import { DenteButton, DenteCheckbox } from "../../ui";

export interface RadiologyQuickFiltersHorizontalProps {
	filterState: RadiologyQuickFilterState;
	isAnyActive: boolean;
	disabled: boolean;
	className?: string;
	onToggle: (key: keyof RadiologyQuickFilterState) => void;
	onReset: () => void;
}

const FILTER_ITEMS = [
	{ key: "sharpness" as const, label: "Резкость", testId: "sharpness", active: "bg-[var(--teal,#0f766e)] border-[var(--teal,#0f766e)] text-[var(--on-teal)]", accent: "accent-[var(--teal,#0f766e)]" },
	{ key: "maxSharpness" as const, label: "Макс. резкость", testId: "max-sharpness", active: "bg-[#00C853]/25 border-[#00C853] text-[#00C853]", accent: "accent-[#00C853]" },
	{ key: "invert" as const, label: "Инверсия", testId: "invert", active: "bg-[#e11d48]/30 border-[#f43f5e] text-[#fb7185]", accent: "accent-[#e11d48]" },
	{ key: "pseudoRelief" as const, label: "Псевдо-рельеф", testId: "emboss", active: "bg-[#d97706]/30 border-[#f59e0b] text-[#fbbf24]", accent: "accent-[#d97706]" },
];

export function RadiologyQuickFiltersHorizontal({
	filterState, isAnyActive, disabled, className = "", onToggle, onReset,
}: RadiologyQuickFiltersHorizontalProps) {
	return (
		<div
			data-testid="radiology-quick-filters-panel"
			className={`radiology-quick-filters-horizontal flex items-center gap-2 px-2.5 py-1 bg-[var(--paper,#0f172a)] border border-[var(--line,#1e293b)] rounded-lg text-xs select-none h-9 min-h-[34px] max-h-[36px] overflow-x-auto whitespace-nowrap ${className}`}
		>
			<span className="text-[10px] font-semibold text-slate-400 flex items-center gap-1 shrink-0">
				<Sliders size={12} className="text-[#00C853]" />
				Фильтры:
			</span>

			{FILTER_ITEMS.map((item) => (
				<div
					key={item.key}
					data-testid={`quick-filter-${item.testId}-label`}
					className={`flex items-center px-2 py-0.5 rounded border text-[11px] font-semibold transition-colors shrink-0 ${
						filterState[item.key] ? item.active : "border-white/10 bg-[var(--palette-graphite-900)] text-slate-300 hover:text-white"
					}`}
				>
					<DenteCheckbox
						label={item.label}
						checked={filterState[item.key]}
						onCheckedChange={() => onToggle(item.key)}
						disabled={disabled}
						data-testid={`quick-filter-${item.testId}`}
					/>
				</div>
			))}

			<DenteButton
				variant="ghost"
				size="sm"
				onClick={() => {
					if (!isAnyActive) return;
					onReset();
				}}
				className={`px-2 py-0.5 h-7 min-h-0 rounded text-[11px] font-semibold border gap-1 shrink-0 ${
					isAnyActive
						? "bg-[var(--paper-soft,#1e293b)] hover:bg-[var(--paper-strong,#0f172a)] border-[var(--line,#475569)] text-[var(--ink,#c9d1d9)]"
						: "bg-[var(--paper,#0f172a)] border-[var(--line,#1e293b)] text-[var(--muted,#94a3b8)] opacity-60"
				}`}
				data-testid="quick-filter-reset"
				title="Сбросить фильтры (0)"
				leftIcon={<RotateCcw size={11} className="shrink-0" />}
			>
				<span>Сброс</span>
			</DenteButton>
		</div>
	);
}
