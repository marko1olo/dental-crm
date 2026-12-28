import React from "react";
import { Clock } from "lucide-react";
import { DenteButton } from "../../../ui";
import type { WeekdayOption } from "./clinicChairsTypes";

interface ClinicChairDaysBarProps {
	chairId: string;
	chairName: string;
	workingDays: number[];
	typedWeekdayOptions: WeekdayOption[];
	setChairPresetDays: (chairId: string, days: number[]) => void;
	applyChairHoursToAll: (chairId: string) => void;
	toggleChairWorkingDay: (chairId: string, dayValue: number) => void;
}

export const ClinicChairDaysBar: React.FC<ClinicChairDaysBarProps> = ({
	chairId,
	chairName,
	workingDays,
	typedWeekdayOptions,
	setChairPresetDays,
	applyChairHoursToAll,
	toggleChairWorkingDay,
}) => {
	return (
		<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 border-t border-[var(--line)]">
			<div className="flex items-center gap-1 flex-wrap">
				<span className="text-[11px] text-[var(--muted)] font-semibold">Дни:</span>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => setChairPresetDays(chairId, [1, 2, 3, 4, 5])}
				>
					Пн–Пт
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => setChairPresetDays(chairId, [1, 2, 3, 4, 5, 6])}
				>
					Пн–Сб
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => setChairPresetDays(chairId, [1, 2, 3, 4, 5, 6, 7])}
				>
					Все дни
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					className="text-[var(--primary-text)] hover:bg-[var(--primary-soft)]"
					onClick={() => applyChairHoursToAll(chairId)}
					title="Скопировать часы кресла ко всем выбранным дням"
					leftIcon={<Clock size={12} />}
				>
					<span>Часы ко всем дням</span>
				</DenteButton>
			</div>

			<fieldset
				className="flex items-center gap-1 flex-wrap"
				style={{ border: "none", padding: 0, margin: 0 }}
				aria-label={`Рабочие дни кресла: ${chairName}`}
			>
				{typedWeekdayOptions.map((day) => {
					const isWorking = workingDays.includes(day.value);
					return (
						<DenteButton
							className={`min-w-[42px] max-md:min-w-[44px] !px-1.5 text-[11px] font-bold ${isWorking ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] hover:bg-[var(--primary-soft)]" : "text-[var(--muted)]"}`}
							key={day.value}
							type="button"
							size="sm"
							variant="secondary"
							aria-pressed={isWorking}
							onClick={() => toggleChairWorkingDay(chairId, day.value)}
						>
							{day.label}
						</DenteButton>
					);
				})}
			</fieldset>
		</div>
	);
};
