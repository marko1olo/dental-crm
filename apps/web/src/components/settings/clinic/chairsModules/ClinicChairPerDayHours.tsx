import React from "react";
import { ChevronDown } from "lucide-react";
import { DenteSelect } from "../../../ui";
import { buildChairTimeOptions } from "./chairTimeOptions";
import type { WeekdayOption } from "./clinicChairsTypes";

interface ClinicChairPerDayHoursProps {
	chairId: string;
	chairName: string;
	workingDays: number[];
	typedWeekdayOptions: WeekdayOption[];
	perDay?: Record<number, { start?: string; end?: string }>;
	defaultStart: string;
	defaultEnd: string;
	updateChairScheduleDay: (
		chairId: string,
		dayValue: number,
		patch: { start?: string; end?: string },
	) => void;
}

export const ClinicChairPerDayHours: React.FC<ClinicChairPerDayHoursProps> = ({
	chairId,
	chairName,
	workingDays,
	typedWeekdayOptions,
	perDay,
	defaultStart,
	defaultEnd,
	updateChairScheduleDay,
}) => {
	const activeDays = typedWeekdayOptions.filter((day) => workingDays.includes(day.value));

	return (
		<details className="settings-advanced-block pt-1">
			<summary className="settings-advanced-toggle cursor-pointer text-xs text-[var(--muted)] flex items-center gap-1 hover:text-[var(--ink)]">
				<ChevronDown size={13} className="shrink-0" />
				<span>Индивидуальные часы по отдельным дням недели</span>
			</summary>
			<section
				className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-2"
				aria-label={`Часы по дням кресла: ${chairName}`}
			>
				{activeDays.map((day) => {
					const dayHours = perDay?.[day.value];
					const dayStart = dayHours?.start ?? defaultStart;
					const dayEnd = dayHours?.end ?? defaultEnd;
					return (
						<div
							key={`chair-hours-${chairId}-${day.value}`}
							className="p-2 rounded-lg bg-[var(--paper-soft)] flex flex-wrap items-center justify-between gap-1 text-xs"
						>
							<span className="font-bold text-[var(--ink)]">{day.label}</span>
							<div className="flex items-center gap-1">
								<DenteSelect
									ariaLabel={`${day.label}, начало кресла`}
									testId={`chair-day-start-${chairId}-${day.value}`}
									options={buildChairTimeOptions(dayStart)}
									value={dayStart}
									onChange={(nextStart) =>
										updateChairScheduleDay(chairId, day.value, {
											start: nextStart,
										})
									}
									className="w-[88px] shrink-0 text-xs"
								/>
								<span>–</span>
								<DenteSelect
									ariaLabel={`${day.label}, конец кресла`}
									testId={`chair-day-end-${chairId}-${day.value}`}
									options={buildChairTimeOptions(dayEnd)}
									value={dayEnd}
									onChange={(nextEnd) =>
										updateChairScheduleDay(chairId, day.value, {
											end: nextEnd,
										})
									}
									className="w-[88px] shrink-0 text-xs"
								/>
							</div>
						</div>
					);
				})}
			</section>
		</details>
	);
};
