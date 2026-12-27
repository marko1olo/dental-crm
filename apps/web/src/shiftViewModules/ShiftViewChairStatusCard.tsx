import React from "react";
import { useClinicLocale } from "../i18n";
import {
	DoctorShiftHeroCard,
	formatClockTime as defaultFormatClockTime,
} from "../components/shift";
import type { ShiftChairStatusCardProps } from "./shiftViewTypes";

export const ShiftViewChairStatusCard: React.FC<ShiftChairStatusCardProps> = ({
	isShiftOpen = true,
	onToggleShift,
	inChairAppointment = null,
	currentPatient,
	currentPatientHasCallablePhone = false,
	currentPatientCallablePhone = null,
	currentAppointmentReason = "",
	nextAppointment = null,
	nextAppointmentPatient = null,
	todayAppointmentsCount = 0,
	formatClockTime = defaultFormatClockTime,
	onOpenVisit,
	onOpenImaging,
	onCallPatientError,
	onStartNextAppointment,
	onOpenSchedule,
}) => {
	const { staffUiLocale, clinicTimeZone } = useClinicLocale();
	return (
		<div className="shift-chair-status-card-container space-y-4" data-testid="shift-chair-status-card">
			{/* Карточка пациента в кресле и следующего визита */}
			<DoctorShiftHeroCard
				isShiftOpen={isShiftOpen}
				isActuallyInChair={Boolean(inChairAppointment)}
				onToggleShift={onToggleShift}
				currentPatient={currentPatient}
				currentPatientHasCallablePhone={currentPatientHasCallablePhone}
				currentPatientCallablePhone={currentPatientCallablePhone || ""}
				currentAppointmentReason={currentAppointmentReason}
				nextAppointment={nextAppointment}
				nextAppointmentPatient={nextAppointmentPatient}
				todayAppointmentsCount={todayAppointmentsCount}
				formatClockTime={(value: unknown) =>
					formatClockTime === defaultFormatClockTime
						? defaultFormatClockTime(value, staffUiLocale, clinicTimeZone)
						: formatClockTime(typeof value === "string" ? value : undefined)
				}
				onOpenVisit={(patientId) => {
					onOpenVisit?.(patientId);
				}}
				onOpenImaging={(patientId) => {
					onOpenImaging?.(patientId);
				}}
				onCallPatientError={(msg) => {
					onCallPatientError?.(msg);
				}}
				onStartNextAppointment={(patientId) => {
					onStartNextAppointment?.(patientId);
				}}
				onOpenSchedule={() => {
					onOpenSchedule?.();
				}}
			/>
		</div>
	);
};
