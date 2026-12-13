import React from "react";
import { Armchair, Plus } from "lucide-react";
import type { Appointment, Dashboard } from "@dental/shared";
import { DenteButton } from "../../ui";
import type { QuickBookingSlotInfo } from "../QuickBookingDrawer";

export interface ScheduleMobileGridModeProps {
	chairs: Array<{ id: string; name: string; room?: string | null | undefined; active?: boolean | undefined }>;
	appointments: Appointment[];
	effectiveDateKey: string;
	selectedDoctorId: string | null;
	dashboard: Dashboard | null | undefined;
	patientName: (patients: Dashboard["patients"], id: string | null) => string;
	appointmentLabels: Record<string, string>;
	formatTime?: ((iso: string) => string) | undefined;
	toDateTimeLocalValue?: ((iso: string, timezone?: string | null) => string) | undefined;
	timezone?: string | undefined;
	onSlotClick?: ((slot: QuickBookingSlotInfo) => void) | undefined;
	onQuickBooking?: (() => void) | undefined;
	onSelectMobileAppt: (appt: Appointment) => void;
}

function normalizeStatusLabel(raw: string): string {
	if (raw === "Подтвержден") return "Подтверждён";
	if (raw === "Отменен") return "Отменён";
	return raw;
}

export const ScheduleMobileGridMode: React.FC<ScheduleMobileGridModeProps> = ({
	chairs,
	appointments,
	effectiveDateKey,
	selectedDoctorId,
	dashboard,
	patientName,
	appointmentLabels,
	formatTime,
	toDateTimeLocalValue,
	timezone,
	onSlotClick,
	onQuickBooking,
	onSelectMobileAppt,
}) => {
	const formatSlotTime = (iso: string): string => {
		if (formatTime) return formatTime(iso);
		if (toDateTimeLocalValue) return toDateTimeLocalValue(iso, timezone).slice(11, 16);
		return iso.slice(11, 16);
	};

	const isAppointmentOnDate = (appt: Appointment): boolean => {
		const localDate = toDateTimeLocalValue
			? toDateTimeLocalValue(appt.startsAt, timezone).slice(0, 10)
			: appt.startsAt.slice(0, 10);
		return localDate === effectiveDateKey;
	};

	return (
		<div
			className="schedule-mobile-grid-mode p-3 pb-28 flex flex-col gap-3"
			data-testid="schedule-mobile-grid-container"
		>
			{chairs.length === 0 ? (
				<div className="p-6 text-center text-sm text-[var(--muted)] bg-[var(--paper)] rounded-2xl border border-[var(--line)]">
					Кабинеты ещё не настроены
				</div>
			) : (
				chairs.map((chair) => {
					const chairAppts = appointments.filter(
						(a) =>
							a.chairId === chair.id &&
							isAppointmentOnDate(a),
					);
					return (
						<div
							key={chair.id}
							className="schedule-mobile-chair-card p-3 rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-2xs flex flex-col gap-2"
							data-testid={`schedule-mobile-chair-card-${chair.id}`}
						>
							<div className="flex items-center justify-between gap-2">
								<div className="flex items-center gap-2 min-w-0">
									<div className="w-7 h-7 rounded-lg bg-[var(--teal,#0d9488)]/15 text-[var(--teal,#0d9488)] flex items-center justify-center font-bold text-xs shrink-0">
										<Armchair size={15} />
									</div>
									<span className="text-sm font-bold text-[var(--ink)] truncate">
										{chair.name}
									</span>
								</div>
								<div className="flex items-center gap-2 shrink-0">
									<span className="text-xs text-[var(--ink-muted)] font-medium whitespace-nowrap">
										Записей: {chairAppts.length}
									</span>
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										leftIcon={<Plus />}
										aria-label={`Записать в ${chair.name}`}
										onClick={() => {
											if (onSlotClick) {
												onSlotClick({
													dateKey: effectiveDateKey,
													doctorUserId: selectedDoctorId || null,
													chairId: chair.id,
													durationMinutes: 30,
												});
											} else if (onQuickBooking) {
												onQuickBooking();
											}
										}}
									/>
								</div>
							</div>

							{chairAppts.length === 0 ? (
								<div className="py-3 px-3 text-center text-xs font-medium text-[var(--ink-muted)] bg-[var(--paper-soft)] rounded-xl border border-dashed border-[var(--line)]">
									Свободно на весь день
								</div>
							) : (
								<div className="flex flex-col gap-2">
									{chairAppts.map((a) => (
										<div
											key={a.id}
											onClick={() => onSelectMobileAppt(a)}
											className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col gap-1.5 text-xs cursor-pointer active:scale-[0.99] transition-all"
										>
											<div className="flex items-center justify-between gap-2">
												<span className="font-mono font-bold text-[var(--primary)] whitespace-nowrap shrink-0 tabular-nums">
													{formatSlotTime(a.startsAt)} – {formatSlotTime(a.endsAt)}
												</span>
												<span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-[var(--paper)] border border-[var(--line)] text-[var(--ink)] whitespace-nowrap shrink-0">
													{normalizeStatusLabel(appointmentLabels[a.status] || a.status)}
												</span>
											</div>
											<div className="text-sm font-semibold text-[var(--ink)] leading-snug break-words">
												{patientName(
													dashboard?.patients ?? [],
													a.patientId,
												)}
											</div>
											{a.reason ? (
												<div className="text-xs text-[var(--ink-muted)] leading-snug">
													{a.reason}
												</div>
											) : null}
										</div>
									))}
								</div>
							)}
						</div>
					);
				})
			)}
		</div>
	);
};
