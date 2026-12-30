import { ChevronDown } from "lucide-react";
import React from "react";
import type { AppointmentStatusMarkerProps } from "./appointmentCardTypes";
import {
	getNormalizedAppointmentStatusLabel,
	isAppointmentInChair,
	getAppointmentElapsedMinutes,
} from "../appointmentCardHelpers";
import { GridAppointmentStatusPopover } from "../GridAppointmentStatusPopover";
import { DenteButton } from "../../ui";
import { SCHEDULE_CARD_CONTROL_CLASS } from "./AppointmentCardChips";

function getStatusDotColorClass(status: string): string {
	const s = String(status || "").toLowerCase();
	if (s === "confirmed") return "bg-emerald-500";
	if (s === "arrived" || s === "in_clinic" || s === "waiting") return "bg-amber-500";
	if (s === "in_treatment" || s === "in_chair" || s === "in_progress") return "bg-[var(--primary)]";
	if (s === "completed") return "bg-slate-400";
	if (s === "cancelled" || s === "no_show") return "bg-rose-500";
	return "bg-sky-500";
}

function getCompactStatusLabel(normalizedLabel: string): string {
	const lower = normalizedLabel.trim().toLowerCase();
	if (lower === "запланирован" || lower === "запланировано") return "План";
	if (lower === "не явился" || lower === "не пришёл") return "Неявка";
	return normalizedLabel;
}

export const AppointmentStatusMarker: React.FC<AppointmentStatusMarkerProps> = ({
	appointment: a,
	appointmentLabels,
	isStatusPickerOpen,
	pName,
	compact = false,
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
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={(e) => {
						e.stopPropagation();
						if (onQuickStatusChange) {
							onToggleStatusPicker(a.id);
						}
					}}
					className={`${SCHEDULE_CARD_CONTROL_CLASS} touch-manipulation`}
					title={`Статус: ${normalizedLabel}${timerTooltipSuffix}. Нажмите для смены`}
					aria-label={`Сменить статус визита, текущий: ${normalizedLabel}`}
					data-testid={`appointment-card-status-badge-${a.id}`}
					leftIcon={
						<span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotColorClass}`} aria-hidden="true" />
					}
					rightIcon={
						onQuickStatusChange ? (
							<ChevronDown size={11} className="shrink-0 opacity-65" aria-hidden="true" />
						) : undefined
					}
				>
					{compact ? (
						<>
							<span className="@[340px]:hidden">{getCompactStatusLabel(normalizedLabel)}</span>
							<span className="hidden @[340px]:inline">{normalizedLabel}</span>
						</>
					) : (
						normalizedLabel
					)}
				</DenteButton>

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
