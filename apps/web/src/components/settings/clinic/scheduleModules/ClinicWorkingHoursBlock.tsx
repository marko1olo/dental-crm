import React from "react";
import { DenteButton, DenteSelect } from "../../../ui";
import { buildChairTimeOptions } from "../chairsModules/chairTimeOptions";

interface ClinicWorkingHoursBlockProps {
	start: string;
	end: string;
	onStartChange: (val: string) => void;
	onEndChange: (val: string) => void;
	onApplyPreset: (start: string, end: string, label: string) => void;
}

export function ClinicWorkingHoursBlock({
	start,
	end,
	onStartChange,
	onEndChange,
	onApplyPreset,
}: ClinicWorkingHoursBlockProps) {
	return (
		<div className="space-y-2">
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
				<span className="text-xs font-semibold text-[var(--ink-muted)]">
					Часы работы клиники:
				</span>
				<div className="flex items-center gap-1.5 flex-wrap">
					<span className="text-[11px] text-[var(--ink-muted)]">Быстрый выбор:</span>
					<DenteButton
						type="button"
						variant="secondary"
						onClick={() => onApplyPreset("08:00", "20:00", "08:00–20:00")}
					>
						08:00–20:00
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						onClick={() => onApplyPreset("08:00", "21:00", "08:00–21:00")}
					>
						08:00–21:00
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						onClick={() => onApplyPreset("09:00", "21:00", "09:00–21:00")}
					>
						09:00–21:00
					</DenteButton>
				</div>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
				<DenteSelect
					label="Открытие (начало приёма)"
					testId="clinic-working-hours-start"
					options={buildChairTimeOptions(start)}
					value={start}
					onChange={onStartChange}
				/>

				<DenteSelect
					label="Закрытие (окончание смены)"
					testId="clinic-working-hours-end"
					options={buildChairTimeOptions(end)}
					value={end}
					onChange={onEndChange}
				/>
			</div>
		</div>
	);
}
