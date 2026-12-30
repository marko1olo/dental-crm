/**
 * DENTE Dental CRM — Doctor Chair Schedule Grid & Range Timeline (Layer 4)
 *
 * Mode tab switching (Day vs Date Range), visual shift timeline preview (08:00–20:00),
 * and multi-day rotation templates (2/2, 5/2, Full week, Morning/Evening pool).
 */

import React from "react";
import { CalendarRange, Clock } from "lucide-react";
import { DenteButton, DenteDateInput, DenteSegmented } from "../../ui";
import {
	CHAIR_SHIFT_PRESETS,
	type ChairShiftPresetId,
} from "../chairRosterMath";
import type { RangeRotationPreset, ScheduleModalTab } from "./types";

export interface DoctorChairScheduleGridProps {
	activeTab: ScheduleModalTab;
	onSelectTab: (tab: ScheduleModalTab) => void;
	selectedShiftPreset: ChairShiftPresetId;
	rangeStartDate: string;
	onChangeRangeStartDate: (date: string) => void;
	rangeEndDate: string;
	onChangeRangeEndDate: (date: string) => void;
	rangeRotationPreset: RangeRotationPreset;
	onSelectRangeRotationPreset: (preset: RangeRotationPreset) => void;
}

const ROTATION_TEMPLATES: readonly { id: RangeRotationPreset; label: string; sub: string }[] = [
	{ id: "five_day", label: "Пятидневка Пн–Пт", sub: "08:00–20:00" },
	{ id: "two_two", label: "График 2/2", sub: "Чередование" },
	{ id: "full", label: "Каждый день", sub: "Без выходных" },
	{ id: "morning", label: "1 см. 08–14", sub: "Утренний пул" },
	{ id: "evening", label: "2 см. 14–20", sub: "Вечерний пул" },
];

export const DoctorChairScheduleGrid: React.FC<DoctorChairScheduleGridProps> = ({
	activeTab,
	onSelectTab,
	selectedShiftPreset,
	rangeStartDate,
	onChangeRangeStartDate,
	rangeEndDate,
	onChangeRangeEndDate,
	rangeRotationPreset,
	onSelectRangeRotationPreset,
}) => {
	const currentPreset = CHAIR_SHIFT_PRESETS.find((p) => p.id === selectedShiftPreset);
	const startHour = currentPreset?.startHour ?? 8;
	const endHour = currentPreset?.endHour ?? 14;

	// Visual timeline calculation: percentage within 08:00–20:00 (12 hours span)
	const totalSpan = 12; // 8 to 20
	const leftPercent = Math.max(0, Math.min(100, ((startHour - 8) / totalSpan) * 100));
	const widthPercent = Math.max(5, Math.min(100, ((endHour - startHour) / totalSpan) * 100));

	return (
		<div className="space-y-3.5">
			<DenteSegmented<ScheduleModalTab>
				fullWidth
				value={activeTab}
				onChange={onSelectTab}
				ariaLabel="Режим назначения смены"
				options={[
					{
						value: "day",
						label: "На выбранный день",
						icon: <Clock className="w-4 h-4" />,
						testId: "tab-schedule-day",
					},
					{
						value: "range",
						label: "На диапазон дат (2/2, 5/2)",
						icon: <CalendarRange className="w-4 h-4" />,
						testId: "tab-schedule-range",
					},
				]}
			/>

			{/* Visual Shift Timeline Coverage Strip (08:00 - 20:00) */}
			{activeTab === "day" && (
				<div
					className="px-3 py-2 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-1.5"
					data-testid="chair-shift-visual-timeline"
				>
					<div className="flex items-center justify-between text-[11px] font-semibold text-[var(--ink-muted)]">
						<span>Таймлайн смены установки:</span>
						<span className="font-bold text-[var(--primary-text)]">
							{currentPreset?.label || "Смена"} ({currentPreset?.hours || "08:00–14:00"})
						</span>
					</div>
					{/* 12-hour bar track */}
					<div className="relative h-4 rounded-md bg-[var(--line)] overflow-hidden">
						{/* Hour dividing markers */}
						<div className="absolute inset-0 flex justify-between px-1 pointer-events-none opacity-40">
							<span className="w-px h-full bg-[var(--ink)]/20" />
							<span className="w-px h-full bg-[var(--ink)]/20" />
							<span className="w-px h-full bg-[var(--ink)]/20" />
							<span className="w-px h-full bg-[var(--ink)]/20" />
						</div>
						{/* Active shift coverage fill */}
						<div
							className="absolute top-0 bottom-0 bg-[var(--primary)] rounded-xs transition-all duration-200 flex items-center justify-center text-[9px] font-bold text-[var(--primary-fg)] shadow-2xs"
							style={{
								left: `${leftPercent}%`,
								width: `${widthPercent}%`,
							}}
							title={`${currentPreset?.hours}`}
						>
							{currentPreset?.hours}
						</div>
					</div>
					<div className="flex justify-between text-[10px] text-[var(--ink-muted)] font-mono">
						<span>08:00</span>
						<span>11:00</span>
						<span>14:00</span>
						<span>17:00</span>
						<span>20:00</span>
					</div>
				</div>
			)}

			{activeTab === "range" && (
				<div className="space-y-3.5">
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
						<DenteDateInput
							mode="date"
							label="С даты:"
							value={rangeStartDate}
							onChange={onChangeRangeStartDate}
						/>
						<DenteDateInput
							mode="date"
							label="По дату:"
							value={rangeEndDate}
							onChange={onChangeRangeEndDate}
						/>
					</div>

					<div>
						<label className="block text-xs font-semibold text-[var(--ink-muted)] mb-1.5">
							Шаблон графика:
						</label>
						<div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
							{ROTATION_TEMPLATES.map((tpl) => {
								const isSelected = rangeRotationPreset === tpl.id;
								return (
									<DenteButton
										key={tpl.id}
										variant={isSelected ? "primary" : "secondary"}
										size="sm"
										multiline
										onClick={() => onSelectRangeRotationPreset(tpl.id)}
										className="flex-col text-center py-2"
									>
										<span className="text-xs font-bold">{tpl.label}</span>
										<span
											className={`text-[10px] ${
												isSelected ? "text-[var(--primary-fg)] opacity-85" : "text-[var(--ink-muted)]"
											}`}
										>
											{tpl.sub}
										</span>
									</DenteButton>
								);
							})}
						</div>
					</div>
				</div>
			)}
		</div>
	);
};
