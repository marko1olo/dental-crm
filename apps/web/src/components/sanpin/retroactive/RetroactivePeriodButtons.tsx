import React from "react";
import { Calendar } from "lucide-react";
import { DenteButton, DenteCard, DenteDateInput } from "../../ui/index.js";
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
				Выберите период
			</span>
			<div className="flex flex-wrap gap-2 items-center">
				{PERIOD_PRESETS.map((preset) => {
					const isActive = periodPreset === preset.id;
					return (
						<DenteButton
							key={preset.id}
							type="button"
							variant="secondary"
							size="md"
							aria-pressed={isActive}
							onClick={() => setPeriodPreset(preset.id)}
							className={
								isActive
									? "border-[var(--primary)] bg-[var(--teal-soft)] text-[var(--primary-text)] font-semibold"
									: ""
							}
							data-testid={preset.testId}
							leftIcon={<Calendar className="w-4 h-4" />}
						>
							{preset.label}
						</DenteButton>
					);
				})}
			</div>

			{periodPreset === "custom" && (
				<DenteCard padding="sm" className="mt-1 flex flex-wrap items-end gap-3">
					<DenteDateInput
						mode="date"
						label="С"
						value={customStartDate}
						onChange={setCustomStartDate}
						containerClassName="w-full sm:w-44"
					/>
					<DenteDateInput
						mode="date"
						label="По"
						value={customEndDate}
						onChange={setCustomEndDate}
						containerClassName="w-full sm:w-44"
					/>
					<span className="text-xs text-[var(--ink-muted)] pb-2">
						Активный диапазон: <strong>{customStartDate}</strong> — <strong>{customEndDate}</strong>
					</span>
				</DenteCard>
			)}
		</div>
	);
}
