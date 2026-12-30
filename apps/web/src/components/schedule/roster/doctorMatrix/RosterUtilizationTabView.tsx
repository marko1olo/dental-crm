import React, { useMemo } from "react";
import { Activity } from "lucide-react";
import {
	DenteEmptyState,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../../ui";
import type { CabinetDefinition } from "../doctorShiftRosterPresets";
import { calculateChairUtilization, type DoctorShift } from "../doctorShiftRosterEngine";
import type { WeekDayItem } from "./types";

interface RosterUtilizationTabViewProps {
	weekDays: WeekDayItem[];
	weekStartDateIso: string;
	cabinets: CabinetDefinition[];
	shifts: DoctorShift[];
	sanitizedAppointments: Parameters<typeof calculateChairUtilization>[1];
}

interface UtilizationChairRow {
	readonly cab: CabinetDefinition;
	readonly chair: { id: string; name: string };
}

export const RosterUtilizationTabView: React.FC<RosterUtilizationTabViewProps> = ({
	weekDays,
	weekStartDateIso,
	cabinets,
	shifts,
	sanitizedAppointments,
}) => {
	const chairRows = useMemo<readonly UtilizationChairRow[]>(
		() => cabinets.flatMap((cab) => cab.chairs.map((chair) => ({ cab, chair }))),
		[cabinets],
	);

	const columns = useMemo<readonly DenteVirtualColumn<UtilizationChairRow>[]>(
		() => [
			{
				key: "chair",
				header: "Кабинет / Кресло",
				widthClass: "w-[240px]",
				render: ({ cab, chair }) => (
					<div className="roster-lane-header">
						<div className="font-semibold text-[var(--ink)]">{cab.name}</div>
						<div className="text-xs text-[var(--primary-text)]">{chair.name}</div>
					</div>
				),
			},
			...weekDays.map<DenteVirtualColumn<UtilizationChairRow>>((day) => ({
				key: day.dateIso,
				header: `${day.dayName}, ${day.dayNumber}.${weekStartDateIso.substring(5, 7)}`,
				align: "center",
				render: ({ chair }) => {
					const metrics = calculateChairUtilization(
						shifts,
						sanitizedAppointments,
						day.dateIso,
						cabinets,
					);
					const chairMetric = metrics.find((m) => m.chairId === chair.id);
					const rate = chairMetric ? chairMetric.utilizationRatePercent : 0;
					const heat = chairMetric ? chairMetric.heatLevel : "empty";
					return (
						<div className="flex flex-col items-center">
							<div className={`roster-heatmap-chip ${heat}`}>
								<span>{rate.toFixed(0)}%</span>
							</div>
							<div className="text-[11px] text-[var(--ink-muted)] mt-0.5 tabular-nums">
								{chairMetric?.bookedAppointmentMinutes || 0} /{" "}
								{chairMetric?.totalShiftMinutes || 0} мин
							</div>
						</div>
					);
				},
			})),
		],
		[cabinets, sanitizedAppointments, shifts, weekDays, weekStartDateIso],
	);

	return (
		<div className="flex flex-col gap-4">
			<div>
				<h3 className="m-0 text-base font-bold text-[var(--ink)]">
					Тепловая карта загрузки кресел (Chair Utilization Matrix)
				</h3>
				<span className="text-[13px] text-[var(--ink-muted)]">
					Формула: Занятые минуты приемов / Доступные минуты смен × 100%
				</span>
			</div>

			<DenteVirtualTable
				rows={chairRows}
				columns={columns}
				getRowKey={({ chair }) => chair.id}
				rowHeightPx={68}
				containerHeightPx={480}
				ariaLabel="Тепловая карта загрузки кресел"
				emptyState={
					<DenteEmptyState
						icon={<Activity className="w-8 h-8" />}
						title="Для расчета загрузки кресел добавьте хотя бы одно рабочее место"
					>
						<a
							href="/settings?tab=clinic"
							className="roster-btn roster-btn-secondary inline-flex items-center gap-2 min-h-[36px] no-underline"
						>
							+ Настроить кресла
						</a>
					</DenteEmptyState>
				}
				renderMobileCard={({ cab, chair }) => (
					<div className="space-y-2 text-xs">
						<div>
							<div className="font-bold text-sm text-[var(--ink)]">{cab.name}</div>
							<div className="text-[var(--primary-text)]">{chair.name}</div>
						</div>
						<div className="grid grid-cols-2 gap-1.5">
							{weekDays.map((day) => {
								const metrics = calculateChairUtilization(
									shifts,
									sanitizedAppointments,
									day.dateIso,
									cabinets,
								);
								const chairMetric = metrics.find((m) => m.chairId === chair.id);
								const rate = chairMetric ? chairMetric.utilizationRatePercent : 0;
								return (
									<div
										key={day.dateIso}
										className="flex items-center justify-between rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-2 py-1"
									>
										<span className="text-[var(--ink-muted)]">
											{day.dayName} {day.dayNumber}.{weekStartDateIso.substring(5, 7)}
										</span>
										<span className="font-semibold text-[var(--ink)] tabular-nums">
											{rate.toFixed(0)}%
										</span>
									</div>
								);
							})}
						</div>
					</div>
				)}
			/>
		</div>
	);
};
