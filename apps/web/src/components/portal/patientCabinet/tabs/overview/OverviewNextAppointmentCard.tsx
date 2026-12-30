import React from "react";
import { Calendar, Check, Clock, MapPin } from "lucide-react";
import { formatRussianDateIso, type PatientAppointment } from "../../patientCabinetEngine";
import { OverviewCalendarButtons } from "./OverviewCalendarButtons";
import { OverviewNextAppointmentActions } from "./OverviewNextAppointmentActions";

export interface OverviewNextAppointmentCardProps {
	readonly appt: PatientAppointment;
	readonly countdown: string | null;
	readonly clinicPhone?: string | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly onOpenSelfCheckin: () => void;
	readonly onOpenReceptionQr: () => void;
	readonly onOpenReschedule?: (() => void) | undefined;
}

export const OverviewNextAppointmentCard: React.FC<OverviewNextAppointmentCardProps> = ({
	appt,
	countdown,
	clinicPhone,
	clinicTimezone,
	onOpenSelfCheckin,
	onOpenReceptionQr,
	onOpenReschedule,
}) => {
	const formattedDate = formatRussianDateIso(appt.dateIso);

	return (
		<div className="pc-card pc-next-appointment-card" data-testid="pc-next-appointment-card">
			<div className="pc-card-header gap-2">
				<div className="pc-card-title flex items-center gap-2 min-w-0">
					<Calendar size={18} className="pc-icon-primary text-[var(--pc-accent-text)] shrink-0" />
					<span>Ближайший приём</span>
				</div>
				<div className="pc-header-tags flex items-center flex-wrap gap-1.5 shrink-0 max-w-full">
					<span className="pc-status-badge paid whitespace-nowrap">
						<Check size={13} className="shrink-0" />
						<span>Подтверждено</span>
					</span>
					{countdown && (
						<span className="pc-status-badge unpaid pc-countdown-badge whitespace-nowrap">
							<Clock size={13} className="shrink-0" />
							<span>
								{/^(сегодня|приём|прием|идёт|идет)/i.test(countdown.trim())
									? countdown
									: `Через ${countdown}`}
							</span>
						</span>
					)}
				</div>
			</div>

			<div className="pc-next-appt-body flex flex-col gap-1.5 sm:gap-2">
				<div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 pb-1 sm:pb-1.5 border-b border-[var(--line)]">
					<div className="pc-time-room-highlight">
						<span className="pc-next-visit-time tabular-nums">{appt.timeRu}</span>
						{appt.roomNumber && <span className="pc-next-visit-room">{appt.roomNumber}</span>}
					</div>
					<time dateTime={appt.dateIso} data-date-iso={appt.dateIso} className="text-xs font-medium text-[var(--pc-text-muted)]">
						{formattedDate}
					</time>
				</div>

				<div className="pc-next-appt-info flex flex-col gap-1.5">
					<div className="text-sm font-semibold text-[var(--pc-text-main)] leading-snug">
						{appt.titleRu}
					</div>
					<div className="pc-appt-meta flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--pc-text-muted)] leading-relaxed">
						<span>
							Врач: <strong className="font-semibold text-[var(--pc-text-main)]">{appt.doctorName}</strong>
							{appt.doctorSpecialtyRu ? ` (${appt.doctorSpecialtyRu})` : ""}
						</span>
						{(appt.clinicName || appt.clinicAddressRu) && (
							<span className="pc-appt-address hidden sm:inline-flex items-center gap-1 text-xs text-[var(--pc-text-muted)]">
								<MapPin size={13} className="shrink-0" />
								<span>{[appt.clinicName, appt.clinicAddressRu].filter(Boolean).join(" • ")}</span>
							</span>
						)}
					</div>
				</div>
			</div>

			<div className="pt-1.5 sm:pt-2 border-t border-[var(--line)] flex flex-col gap-1.5">
				<OverviewNextAppointmentActions
					appt={appt}
					clinicPhone={clinicPhone}
					onOpenSelfCheckin={onOpenSelfCheckin}
					onOpenReceptionQr={onOpenReceptionQr}
					onOpenReschedule={onOpenReschedule}
				/>

				<OverviewCalendarButtons appt={appt} clinicTimezone={clinicTimezone} clinicPhone={clinicPhone} />
			</div>
		</div>
	);
};
