import React from "react";
import { Calendar, Check, Clock, MapPin } from "lucide-react";
import { formatRussianDateIso, type PatientAppointment } from "../../patientCabinetEngine";
import { OverviewCalendarButtons } from "./OverviewCalendarButtons";
import { OverviewNextAppointmentActions } from "./OverviewNextAppointmentActions";

export interface OverviewNextAppointmentCardProps {
	readonly appt: PatientAppointment;
	readonly countdown: string | null;
	readonly clinicPhone?: string | undefined;
	readonly onOpenSelfCheckin: () => void;
	readonly onOpenReceptionQr: () => void;
	readonly onOpenReschedule?: (() => void) | undefined;
}

export const OverviewNextAppointmentCard: React.FC<OverviewNextAppointmentCardProps> = ({
	appt,
	countdown,
	clinicPhone,
	onOpenSelfCheckin,
	onOpenReceptionQr,
	onOpenReschedule,
}) => {
	const formattedDate = formatRussianDateIso(appt.dateIso);

	return (
		<div className="pc-card pc-next-appointment-card" data-testid="pc-next-appointment-card">
			<div className="pc-card-header">
				<div className="pc-card-title">
					<Calendar size={18} className="pc-icon-primary" />
					<span>Ближайший приём</span>
				</div>
				<div className="pc-header-tags">
					<span className="pc-status-badge paid">
						<Check size={13} />
						<span>Подтверждено</span>
					</span>
					{countdown && (
						<span className="pc-status-badge unpaid pc-countdown-badge">
							<Clock size={13} />
							<span>Через {countdown}</span>
						</span>
					)}
				</div>
			</div>

			<div className="pc-next-appt-body">
				<div className="pc-time-room-highlight">
					<span className="pc-next-visit-time">{appt.timeRu}</span>
					{appt.roomNumber && <span className="pc-next-visit-room">{appt.roomNumber}</span>}
				</div>
				<div className="pc-next-appt-info">
					<div className="flex flex-col gap-0.5">
						<time dateTime={appt.dateIso} data-date-iso={appt.dateIso} className="text-xs font-medium text-[var(--pc-text-muted)]">
							{formattedDate}
						</time>
						<span className="text-sm font-semibold text-[var(--pc-text-main)] leading-snug">{appt.titleRu}</span>
					</div>
					<div className="pc-appt-meta">
						Врач: <strong>{appt.doctorName}</strong>
						{appt.doctorSpecialtyRu ? ` (${appt.doctorSpecialtyRu})` : ""}
					</div>
					{(appt.clinicName || appt.clinicAddressRu) && (
						<div className="pc-appt-address flex items-center gap-1.5 text-xs text-[var(--pc-text-muted)]">
							<MapPin size={14} className="shrink-0" />
							<span>
								{[appt.clinicName, appt.clinicAddressRu].filter(Boolean).join(" • ")}
							</span>
						</div>
					)}
				</div>
			</div>

			<OverviewNextAppointmentActions
				appt={appt}
				clinicPhone={clinicPhone}
				onOpenSelfCheckin={onOpenSelfCheckin}
				onOpenReceptionQr={onOpenReceptionQr}
				onOpenReschedule={onOpenReschedule}
			/>

			<OverviewCalendarButtons appt={appt} />
		</div>
	);
};
