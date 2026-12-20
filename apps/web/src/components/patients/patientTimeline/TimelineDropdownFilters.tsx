import React from "react";
import { DenteSelect } from "../../ui";
import { FDI_TEETH_LIST, type TimelineDatePreset } from "./types";

export interface TimelineDropdownFiltersProps {
	selectedDateFilter: string;
	onSelectDateFilter: (date: string) => void;
	availableDates: readonly string[];
	selectedDatePreset: TimelineDatePreset | string;
	onSelectDatePreset: (preset: TimelineDatePreset) => void;
	selectedToothFilter: string;
	onSelectToothFilter: (tooth: string) => void;
	availableTeeth: readonly string[];
	selectedModalityFilter: string;
	onSelectModalityFilter: (modality: string) => void;
}

export const TIMELINE_MODALITY_FILTER_OPTIONS = [
	{ value: "all", label: "Все режимы" },
	{ value: "io", label: "IO-сенсор (RVG)" },
	{ value: "opg", label: "Панорама (ОПТГ)" },
	{ value: "cbct", label: "КТ 3D (КЛКТ)" },
	{ value: "ceph", label: "Цефалостат (ТРГ)" },
	{ value: "camera", label: "IO-камера (Видео)" },
	{ value: "other", label: "Другое (TWAIN/Фото)" },
] as const;

export const TimelineDropdownFilters: React.FC<TimelineDropdownFiltersProps> = ({
	selectedDateFilter,
	onSelectDateFilter,
	availableDates,
	onSelectDatePreset,
	selectedToothFilter,
	onSelectToothFilter,
	availableTeeth,
	selectedModalityFilter,
	onSelectModalityFilter,
}) => {
	return (
		<>
			<div className="flex items-center gap-1.5 text-slate-300">
				<span className="text-[#00C853] font-black">●</span>
				<span className="font-semibold text-slate-300">Дата:</span>
				<DenteSelect
					value={selectedDateFilter}
					onChange={(val) => {
						onSelectDateFilter(val);
						if (val !== "all") onSelectDatePreset("all");
					}}
					className="min-w-[120px]"
					testId="timeline-date-filter"
					ariaLabel="Фильтр по дате снимка"
					options={[
						{ value: "all", label: "Все даты" },
						...availableDates.map((dateStr) => ({ value: dateStr, label: dateStr })),
					]}
				/>
			</div>

			<div className="flex items-center gap-1.5 text-slate-300">
				<span className="text-[#00C853] font-black">●</span>
				<span className="font-semibold text-slate-300">Зуб:</span>
				<DenteSelect
					value={selectedToothFilter}
					onChange={onSelectToothFilter}
					className="min-w-[120px]"
					testId="timeline-tooth-filter"
					ariaLabel="Фильтр по зубу"
					options={[
						{ value: "all", label: "Все зубы" },
						...FDI_TEETH_LIST.map((tooth) => ({
							value: tooth,
							label: `#${tooth} ${availableTeeth.includes(tooth) ? "● (есть)" : ""}`.trim(),
						})),
					]}
				/>
			</div>

			<div className="flex items-center gap-1.5 text-slate-300">
				<span className="text-[#00C853] font-black">●</span>
				<span className="font-semibold text-slate-300">Режим:</span>
				<DenteSelect
					value={selectedModalityFilter}
					onChange={onSelectModalityFilter}
					className="min-w-[150px]"
					testId="timeline-modality-filter"
					ariaLabel="Фильтр по режиму снимка"
					options={TIMELINE_MODALITY_FILTER_OPTIONS}
				/>
			</div>
		</>
	);
};
