import React from "react";
import { CalendarPlus, ExternalLink } from "lucide-react";
import { DenteButton } from "../../../../ui/DenteButton";
import {
	generateGoogleCalendarUrl,
	generateYandexCalendarUrl,
} from "../../../../booking/engine/bookingCalendarExportUtils";
import {
	downloadIcsCalendarFile,
	resolveAppointmentInstantRange,
} from "../../patientCabinetAppointments";
import type { PatientAppointment } from "../../patientCabinetEngine";

export interface OverviewCalendarButtonsProps {
	readonly appt: PatientAppointment;
	readonly clinicTimezone?: string | null | undefined;
	readonly clinicPhone?: string | undefined;
}

function buildAppointmentCalendarEvent(appt: PatientAppointment, clinicTimezone?: string | null) {
	const range = resolveAppointmentInstantRange(appt, clinicTimezone, 60);
	const cleanDoctor = (appt.doctorName || "").trim();
	const cleanTitle = (appt.titleRu || "").trim();
	const cleanClinic = (appt.clinicName || "").trim();
	const cleanAddress = (appt.clinicAddressRu || "").trim();
	const cleanRoom = (appt.roomNumber || "").trim();
	const title = cleanDoctor ? `Приём у стоматолога: ${cleanDoctor}` : "Приём у стоматолога";
	const location = [cleanClinic, cleanAddress, cleanRoom].filter(Boolean).join(", ");
	const description = [
		cleanTitle ? `Процедура: ${cleanTitle}` : "",
		cleanDoctor ? `Врач: ${cleanDoctor}` : "",
		location ? `Адрес: ${location}` : "",
	]
		.filter(Boolean)
		.join("\n");
	return { title, description, location, startsAt: range.startsAtIso, endsAt: range.endsAtIso };
}

export const OverviewCalendarButtons: React.FC<OverviewCalendarButtonsProps> = ({
	appt,
	clinicTimezone,
	clinicPhone,
}) => {
	const handleAppleCal = () => {
		downloadIcsCalendarFile(appt, appt.clinicAddressRu, clinicPhone, clinicTimezone);
	};

	const handleGoogleCal = () => {
		const event = buildAppointmentCalendarEvent(appt, clinicTimezone);
		window.open(generateGoogleCalendarUrl(event), "_blank", "noopener,noreferrer");
	};

	const handleYandexCal = () => {
		const event = buildAppointmentCalendarEvent(appt, clinicTimezone);
		window.open(generateYandexCalendarUrl(event), "_blank", "noopener,noreferrer");
	};

	return (
		<div className="pc-calendar-export-strip flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-dashed border-[var(--line)] !mt-0">
			<span className="pc-cal-label hidden sm:inline">Добавить в календарь:</span>
			<div className="pc-cal-buttons flex items-center gap-1.5 flex-wrap max-md:!grid max-md:!grid-cols-3 max-md:!w-full max-md:!gap-1.5">
				<DenteButton
					variant="ghost"
					size="sm"
					className="max-md:!px-1.5 max-md:!min-w-0 max-md:w-full"
					leftIcon={<CalendarPlus className="w-3.5 h-3.5 shrink-0" />}
					onClick={handleAppleCal}
					data-testid="next-appt-apple-cal-btn"
				>
					Apple iCal
				</DenteButton>
				<DenteButton
					variant="ghost"
					size="sm"
					className="max-md:!px-1.5 max-md:!min-w-0 max-md:w-full"
					leftIcon={<ExternalLink className="w-3.5 h-3.5 shrink-0" />}
					onClick={handleGoogleCal}
					data-testid="next-appt-google-cal-btn"
				>
					Google
				</DenteButton>
				<DenteButton
					variant="ghost"
					size="sm"
					className="max-md:!px-1.5 max-md:!min-w-0 max-md:w-full"
					leftIcon={<ExternalLink className="w-3.5 h-3.5 shrink-0" />}
					onClick={handleYandexCal}
					data-testid="next-appt-yandex-cal-btn"
				>
					Яндекс
				</DenteButton>
			</div>
		</div>
	);
};
