/**
 * DENTE Dental CRM — Shift Custom Time Interval
 * Custom Start & End Time Input (Mandate 8e, 8n)
 */

import React from "react";
import { Clock } from "lucide-react";
import { DenteDateInput } from "../../../../ui";

export interface ShiftCustomTimeIntervalProps {
	startTime: string;
	endTime: string;
	onChangeStartTime: (time: string) => void;
	onChangeEndTime: (time: string) => void;
}

export const ShiftCustomTimeInterval: React.FC<ShiftCustomTimeIntervalProps> = ({
	startTime,
	endTime,
	onChangeStartTime,
	onChangeEndTime,
}) => {
	return (
		<div className="flex flex-col gap-1.5">
			<div className="shift-editor-section-title flex items-center gap-1.5">
				<Clock size={14} className="text-[var(--ink-muted)]" />
				<span>Произвольное время смены</span>
			</div>
			<div className="grid grid-cols-2 gap-3">
				<DenteDateInput
					id="shift-custom-start-time"
					mode="time"
					label="Начало"
					value={startTime}
					onChange={onChangeStartTime}
				/>
				<DenteDateInput
					id="shift-custom-end-time"
					mode="time"
					label="Окончание"
					value={endTime}
					onChange={onChangeEndTime}
				/>
			</div>
		</div>
	);
};
