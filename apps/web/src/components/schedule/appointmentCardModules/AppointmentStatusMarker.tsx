import { ChevronDown } from "lucide-react";
import React from "react";
import type { AppointmentStatusMarkerProps } from "./appointmentCardTypes";
import {
	getNormalizedAppointmentStatusLabel,
	isAppointmentInChair,
	getAppointmentElapsedMinutes,
} from "../appointmentCardHelpers";
import { GridAppointmentStatusPopover } from "../GridAppointmentStatusPopover";

function getStatusDotColorClass(status: string): string {
	const s = String(status || "").toLowerCase();
	if (s === "confirmed") return "bg-emerald-500";
	if (s === "arrived" || s === "in_clinic" || s === "waiting") return "bg-amber-500";
	if (s === "in_treatment" || s === "in_chair" || s === "in_progress") return "bg-teal-600";
	if (s === "completed") return "bg-slate-400";
	if (s === "cancelled" || s === "no_show") return "bg-rose-500";
	return "bg-sky-500";
}

export const AppointmentStatusMarker: React.FC<AppointmentStatusMarkerProps> = ({
	appointment: a,
	appointmentLabels,
	isStatusPickerOpen,
	pName,
	onToggleStatusPicker,
	onCloseStatusPicker,
	onQuickStatusChange,
}) => {
	const normalizedLabel = getNormalizedAppointmentStatusLabel(a.status, appointmentLabels);
	const inChair = isAppointmentInChair(a.status);
	const elapsedMinutes = getAppointmentElapsedMinutes(a);
	const statusStr = String(a.status);
	const isWaitingOrArrived =
		a.status === "arrived" ||
		statusStr === "in_clinic" ||
		statusStr === "waiting";
	const dotColorClass = getStatusDotColorClass(a.status);
	const timerTooltipSuffix = isWaitingOrArrived
		? ` (ждёт ${elapsedMinutes}м)`
		: inChair
			? ` (приём ${elapsedMinutes}м)`
			: "";

	return (
		<div className="flex items-center gap-1 shrink-0 relative">
			{/* Screen-reader / telemetry hooks without polluting the visual card face */}
			{isWaitingOrArrived && (
				<span className="sr-only" data-testid={`appointment-live-timer-arrived-${a.id}`}>
					Ждёт {elapsedMinutes}м
				</span>
			)}
			{inChair && (
				<span className="sr-only" data-testid={`appointment-live-timer-chair-${a.id}`}>
					Приём {elapsedMinutes}м
				</span>
			)}

			{/* Uniform Status Pill across every card duration and status */}
			<div className="relative shrink-0">
				<button
					type="button"
					onClick={(e) => {
						e.stopPropagation();
						if (onQuickStatusChange) {
							onToggleStatusPicker(a.id);
						}
					}}
					className="h-7 min-h-[28px] max-h-[28px] text-[11px] font-medium px-2 rounded-md border border-[var(--line)] bg-[var(--paper-soft)] text-[var(--ink)] hover:border-[var(--primary)]/50 shrink-0 inline-flex items-center gap-1.5 transition-colors cursor-pointer touch-manipulation"
					title={`Статус: ${normalizedLabel}${timerTooltipSuffix}. Нажмите для смены`}
					aria-label={`Сменить статус визита, текущий: ${normalizedLabel}`}
					data-testid={`appointment-card-status-badge-${a.id}`}
				>
					<span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColorClass}`} aria-hidden="true" />
					<span className="whitespace-nowrap">{normalizedLabel}</span>
					{onQuickStatusChange && (
						<ChevronDown size={11} className="shrink-0 opacity-65" aria-hidden="true" />
					)}
				</button>

				{/* Status Picker Popover */}
				{onQuickStatusChange && (
					<GridAppointmentStatusPopover
						appointmentId={a.id}
						currentStatus={a.status}
						patientId={a.patientId}
						patientName={pName}
						isOpen={isStatusPickerOpen}
						onClose={onCloseStatusPicker}
						onQuickStatusChange={onQuickStatusChange}
					/>
				)}
			</div>
		</div>
	);
};
