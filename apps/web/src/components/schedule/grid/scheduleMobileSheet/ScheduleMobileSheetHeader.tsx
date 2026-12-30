import type { Appointment } from "@dental/shared";
import { X } from "lucide-react";
import React from "react";
import { DenteButton } from "../../../ui";
import {
	getNormalizedAppointmentStatusLabel,
	isAppointmentInChair,
} from "../../AppointmentGridCard";

export interface ScheduleMobileSheetHeaderProps {
	selectedMobileAppt: Appointment;
	mPatName: string;
	mStart: string;
	mEnd: string;
	appointmentLabels: Record<Appointment["status"], string>;
	onClose: () => void;
	hideModalChrome?: boolean | undefined;
}

export const ScheduleMobileSheetHeader: React.FC<
	ScheduleMobileSheetHeaderProps
> = ({
	selectedMobileAppt,
	mPatName,
	mStart,
	mEnd,
	appointmentLabels,
	onClose,
	hideModalChrome = false,
}) => {
	const inChair = isAppointmentInChair(selectedMobileAppt.status);
	const statusLabel =
		selectedMobileAppt.status === "arrived"
			? "В холле"
			: getNormalizedAppointmentStatusLabel(
					selectedMobileAppt.status,
					appointmentLabels,
				);

	const statusBadge = (
		<span
			className={`text-xs font-semibold px-2 py-0.5 rounded-lg shrink-0 inline-flex items-center gap-1 ${
				inChair
					? "bg-[var(--primary)] text-[var(--primary-fg)] shadow-xs"
					: selectedMobileAppt.status === "arrived"
						? "bg-[var(--warning-soft)] text-[var(--warning-ink)] border border-[var(--warning-line)]"
						: selectedMobileAppt.status === "confirmed"
							? "bg-[var(--success-soft)] text-[var(--success-ink)] border border-[var(--success-line)]"
							: selectedMobileAppt.status === "completed"
								? "bg-[var(--paper-soft)] text-[var(--ink-muted)] border border-[var(--line)]"
								: "bg-[var(--paper-soft)] text-[var(--ink)] border border-[var(--line)]"
			}`}
		>
			{inChair && (
				<span className="w-1.5 h-1.5 rounded-full bg-[var(--primary-fg)] animate-ping shrink-0" />
			)}
			<span>{statusLabel}</span>
		</span>
	);

	if (hideModalChrome) {
		return <div className="flex items-center gap-2 flex-wrap">{statusBadge}</div>;
	}

	return (
		<>
			<div className="w-9 h-1.5 rounded-full bg-[var(--line)] mx-auto my-3 pointer-events-none shrink-0" aria-hidden="true" />
			<div className="flex items-center justify-between gap-2 border-b border-[var(--line)] pb-3">
				<div className="min-w-0 flex-1">
					<div className="text-lg font-black text-[var(--ink)] truncate">
						{mPatName}
					</div>
					<div className="text-xs text-[var(--ink-muted)] font-medium flex items-center gap-1.5 flex-wrap mt-0.5">
						<span>
							{selectedMobileAppt.reason
								? `${mStart} – ${mEnd} · ${selectedMobileAppt.reason}`
								: `${mStart} – ${mEnd}`}
						</span>
						{statusBadge}
					</div>
				</div>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onClose}
					aria-label="Закрыть"
					leftIcon={<X />}
				/>
			</div>
		</>
	);
};
