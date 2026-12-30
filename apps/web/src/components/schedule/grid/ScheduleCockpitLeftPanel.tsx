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
	const dayStats = React.useMemo(() => {
		let total = 0;
		let confirmed = 0;
		let inChair = 0;
		for (const a of appointments) {
			if (!a.startsAt || a.status === "cancelled" || a.status === "no_show") continue;
			const dayIso = toDateTimeLocalValue
				? toDateTimeLocalValue(a.startsAt, timezone).slice(0, 10)
				: a.startsAt.slice(0, 10);
			if (dayIso !== dateKey) continue;
			total += 1;
			if (a.status === "confirmed") confirmed += 1;
			if (a.status === "in_treatment") inChair += 1;
		}
		return { total, confirmed, inChair };
	}, [appointments, dateKey, toDateTimeLocalValue, timezone]);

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
					title="Развернуть календарь"
					aria-label="Развернуть календарь"
					data-testid="schedule-cockpit-toggle-btn"
					leftIcon={<PanelLeftOpen />}
				/>
			</aside>
		);
	}

	return (
		<aside
			className="hidden lg:flex w-[220px] shrink-0 flex-col gap-2.5 overflow-y-auto pr-0.5"
			style={{ maxHeight: "calc(100vh - 156px)" }}
			data-testid="schedule-cockpit-left-panel"
			aria-label="Панель обзора расписания"
		>
			<div className="flex items-center justify-between px-3 py-2 rounded-xl border border-[var(--line)] bg-[var(--paper)] shadow-xs shrink-0">
				<span className="text-xs font-semibold text-[var(--ink)] truncate">
					Календарь
				</span>
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onToggleOpen}
					title="Свернуть календарь"
					aria-label="Свернуть календарь"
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

			<div className="p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] shadow-xs space-y-2 text-xs">
				<div className="font-semibold text-[var(--ink)]">Сводка дня</div>
				<div className="grid grid-cols-3 gap-1.5 text-center">
					<div className="p-1.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]">
						<div className="text-[11px] text-[var(--muted)]">Всего</div>
						<div className="font-bold text-sm text-[var(--ink)] tabular-nums">{dayStats.total}</div>
					</div>
					<div className="p-1.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]">
						<div className="text-[11px] text-[var(--muted)]">Подтв.</div>
						<div className="font-bold text-sm text-emerald-600 dark:text-emerald-400 tabular-nums">{dayStats.confirmed}</div>
					</div>
					<div className="p-1.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]">
						<div className="text-[11px] text-[var(--muted)]">В кресле</div>
						<div className="font-bold text-sm text-[var(--primary-text)] tabular-nums">{dayStats.inChair}</div>
					</div>
				</div>
			</div>

			<UrgentScheduleRequestsWidget onBookUrgentRequest={onBookUrgentRequest} />
		</aside>
	);
}
