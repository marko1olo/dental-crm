/**
 * RadiologyStudiesGrid.tsx — Layer 4: Сетка временных фильтров, табов и исследований
 * Обеспечивает сегментированный выбор периода и кастомный интервал дат по стандарту DENTE.
 */

import React from "react";
import { Calendar, Clock } from "lucide-react";
import {
	DATE_FILTER_TABS,
	type TactileDatePreset,
} from "./types";
import { DenteButton } from "../../ui";

export interface RadiologyStudiesGridProps {
	readonly datePreset: TactileDatePreset;
	readonly onSelectDatePreset: (preset: TactileDatePreset) => void;
	readonly customDateFrom: string;
	readonly customDateTo: string;
	readonly onCustomDateFromChange: (val: string) => void;
	readonly onCustomDateToChange: (val: string) => void;
}

export const RadiologyStudiesGrid: React.FC<RadiologyStudiesGridProps> = ({
	datePreset,
	onSelectDatePreset,
	customDateFrom,
	customDateTo,
	onCustomDateFromChange,
	onCustomDateToChange,
}) => {
	return (
		<div className="flex flex-col gap-2">
			<div className="flex items-center justify-between">
				<span className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
					<Clock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
					Период снимков визиографа
				</span>
				<span className="text-[11px] text-slate-500 dark:text-slate-400">
					Быстрый выбор временного диапазона архива
				</span>
			</div>

			{/* Сегментированный переключатель 4 быстрых табов */}
			<div
				className="w-full grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/80"
				role="radiogroup"
				aria-label="Быстрый фильтр по времени"
			>
				{DATE_FILTER_TABS.map((tab) => {
					const isSelected = datePreset === tab.id;
					return (
						<DenteButton
							key={tab.id}
							variant="ghost"
							role="radio"
							aria-checked={isSelected}
							onClick={() => onSelectDatePreset(tab.id)}
							className={`h-auto min-h-[54px] flex-col items-center justify-center py-2.5 px-2 rounded-lg border text-center gap-0 ${
								isSelected
									? "bg-[var(--paper)] text-[var(--primary)] border-[var(--primary)]/40 shadow-xs font-semibold hover:bg-[var(--paper)]"
									: "bg-transparent text-[var(--ink)] border-transparent hover:bg-[var(--paper)]/60 font-medium"
							}`}
							data-testid={`tactile-date-${tab.id}`}
						>
							<span className="text-xs font-bold leading-normal">{tab.label}</span>
							<span
								className={`text-[10px] leading-normal mt-0.5 ${
									isSelected
										? "text-emerald-700 dark:text-emerald-300 font-semibold"
										: "text-slate-500 dark:text-slate-400 font-normal"
								}`}
							>
								{tab.subtitle}
							</span>
						</DenteButton>
					);
				})}
			</div>

			{/* Дополнительные быстрые чипы для совместимости */}
			<div className="dente-filter-chips pt-1">
				<span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">Быстро:</span>
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={() => onSelectDatePreset("yesterday")}
					className={`dente-filter-chip h-auto min-h-0 ${datePreset === "yesterday" ? "active" : ""}`}
					data-testid="tactile-date-yesterday"
				>
					Вчера
				</DenteButton>
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={() => onSelectDatePreset("3days")}
					className={`dente-filter-chip h-auto min-h-0 ${datePreset === "3days" ? "active" : ""}`}
					data-testid="tactile-date-3days"
				>
					3 дня
				</DenteButton>
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={() => onSelectDatePreset("last_week")}
					className={`dente-filter-chip h-auto min-h-0 ${datePreset === "last_week" ? "active" : ""}`}
					data-testid="tactile-date-last_week"
				>
					7 дней
				</DenteButton>
			</div>

			{/* Календарный диапазон «С ... По ...» без перегруза */}
			{datePreset === "custom" && (
				<div
					className="mt-1 p-3 rounded-xl bg-slate-50 dark:bg-[#101b2f] border border-emerald-400/40 flex flex-col gap-2 animate-in fade-in slide-in-from-top-1 duration-150"
					data-testid="tactile-custom-date-container"
				>
					<div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-300">
						<Calendar className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
						<span>Произвольный диапазон дат архива:</span>
					</div>
					<div className="grid grid-cols-2 gap-3">
						<div>
							<label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 block mb-1">
								С даты (начало):
							</label>
							<input
								type="date"
								value={customDateFrom}
								onChange={(e) => onCustomDateFromChange(e.target.value)}
								className="w-full h-8 px-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] text-[var(--ink)] text-xs focus:outline-none focus:border-[var(--primary)] focus:ring-1 focus:ring-[var(--primary)]"
								data-testid="input-custom-date-from"
							/>
						</div>
						<div>
							<label className="text-[11px] font-semibold text-[var(--ink-muted)] block mb-1">
								По дату (конец):
							</label>
							<input
								type="date"
								value={customDateTo}
								onChange={(e) => onCustomDateToChange(e.target.value)}
								className="w-full h-8 px-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] text-[var(--ink)] text-xs focus:outline-none focus:border-[var(--primary)] focus:ring-1 focus:ring-[var(--primary)]"
								data-testid="input-custom-date-to"
							/>
						</div>
					</div>
				</div>
			)}
		</div>
	);
};
