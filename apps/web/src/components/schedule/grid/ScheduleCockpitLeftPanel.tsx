import React from "react";
import type { Appointment, UrgentScheduleRequest } from "@dental/shared";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { DenteButton } from "../../ui";
import { ScheduleMiniMonthCalendar } from "../inspector/ScheduleMiniMonthCalendar";
import { UrgentScheduleRequestsWidget } from "../UrgentScheduleRequestsWidget";

export interface ScheduleCockpitLeftPanelProps {
	isOpen: boolean;
	onToggleOpen: () => void;
	dateKey: string;
	onDateChange: (date: string) => void;
	appointments: readonly Appointment[];
	toDateTimeLocalValue?: ((iso: string, tz?: string) => string) | undefined;
	timezone?: string | undefined;
	onBookUrgentRequest: (request: UrgentScheduleRequest) => void;
}

export function ScheduleCockpitLeftPanel({
	isOpen,
	onToggleOpen,
	dateKey,
	onDateChange,
	appointments,
	toDateTimeLocalValue,
	timezone,
	onBookUrgentRequest,
}: ScheduleCockpitLeftPanelProps) {
	if (!isOpen) {
		return (
			<aside
				className="hidden lg:flex w-10 shrink-0 flex-col items-center py-2.5 gap-2 rounded-2xl border border-[var(--line)] bg-[var(--paper)] shadow-xs"
				data-testid="schedule-cockpit-collapsed-rail"
				aria-label="Свёрнутая панель обзора"
			>
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onToggleOpen}
					title="Развернуть панель обзора"
					aria-label="Развернуть панель обзора"
					data-testid="schedule-cockpit-toggle-btn"
					leftIcon={<PanelLeftOpen />}
				/>
			</aside>
		);
	}

	return (
		<aside
			className="hidden lg:flex w-[236px] shrink-0 flex-col gap-2.5 overflow-y-auto pr-0.5"
			style={{ maxHeight: "calc(100vh - 156px)" }}
			data-testid="schedule-cockpit-left-panel"
			aria-label="Панель обзора расписания"
		>
			<div className="flex items-center justify-between px-3 py-2 rounded-xl border border-[var(--line)] bg-[var(--paper)] shadow-xs shrink-0">
				<span className="text-xs font-semibold text-[var(--ink)] truncate">
					Навигация и обращения
				</span>
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onToggleOpen}
					title="Свернуть панель обзора"
					aria-label="Свернуть панель обзора"
					data-testid="schedule-cockpit-toggle-btn"
					leftIcon={<PanelLeftClose />}
				/>
			</div>

			<ScheduleMiniMonthCalendar
				selectedDate={dateKey}
				onSelectDate={onDateChange}
				appointments={appointments}
				toDateTimeLocalValue={toDateTimeLocalValue}
				timezone={timezone}
				showClinicLoad={true}
			/>

			<UrgentScheduleRequestsWidget onBookUrgentRequest={onBookUrgentRequest} />
		</aside>
	);
}
