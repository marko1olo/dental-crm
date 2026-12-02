import React from "react";
import { Calendar } from "lucide-react";
import { DenteButton, DenteCard, DenteInput } from "../../ui/index.js";
import type { PeriodPreset } from "../retroactiveSanpinEngine";

export interface RetroactivePeriodButtonsProps {
	readonly periodPreset: PeriodPreset;
	readonly setPeriodPreset: (preset: PeriodPreset) => void;
	readonly customStartDate: string;
	readonly setCustomStartDate: (d: string) => void;
	readonly customEndDate: string;
	readonly setCustomEndDate: (d: string) => void;
}

const PERIOD_PRESETS: readonly { readonly id: PeriodPreset; readonly label: string; readonly testId: string }[] = [
	{ id: "last_week", label: "За последнюю неделю", testId: "period-last-week-btn" },
	{ id: "current_month", label: "За текущий месяц", testId: "period-current-month-btn" },
	{ id: "previous_month", label: "За прошлый месяц", testId: "period-previous-month-btn" },
	{ id: "current_quarter", label: "За квартал", testId: "period-current-quarter-btn" },
	{ id: "custom", label: "Выбрать даты", testId: "period-custom-dates-btn" },
];

export function RetroactivePeriodButtons({
	periodPreset,
	setPeriodPreset,
	customStartDate,
	setCustomStartDate,
	customEndDate,
	setCustomEndDate,
}: RetroactivePeriodButtonsProps) {
	return (
		<div className="flex flex-col gap-2">
			<span className="text-sm font-semibold text-[var(--ink-muted)]">
				1. Выберите период отчёта:
			</span>
			<div className="flex flex-wrap gap-2 items-center">
				{PERIOD_PRESETS.map((preset) => (
					<DenteButton
						key={preset.id}
						type="button"
						variant={periodPreset === preset.id ? "primary" : "secondary"}
						size="md"
						onClick={() => setPeriodPreset(preset.id)}
						data-testid={preset.testId}
						leftIcon={<Calendar className="w-4 h-4" />}
					>
						{preset.label}
					</DenteButton>
				))}
			</div>

			{periodPreset === "custom" && (
				<DenteCard padding="sm" className="mt-1 flex flex-wrap items-end gap-3">
					<DenteInput
						type="date"
						label="С"
						value={customStartDate}
						onChange={(e) => setCustomStartDate(e.target.value)}
						containerClassName="w-44"
					/>
					<DenteInput
						type="date"
						label="По"
						value={customEndDate}
						onChange={(e) => setCustomEndDate(e.target.value)}
						containerClassName="w-44"
					/>
					<span className="text-xs text-[var(--ink-muted)] pb-2">
						Активный диапазон: <strong>{customStartDate}</strong> — <strong>{customEndDate}</strong>
					</span>
				</DenteCard>
			)}
		</div>
	);
}
