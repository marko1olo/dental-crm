import { useCallback } from "react";
import {
	DEFAULT_CLINIC_TIMEZONE,
	resolveValidIanaTimeZone,
	wallClockToUtcInTimeZone,
} from "@dental/shared";
import { formatBookingDoctorSpecialtyRu } from "../../../../../lib/doctorSpecialtyLabels";
import { clientLogger } from "../../../../../services/logging/clientLogger";
import {
	cancelPortalAppointmentApi,
	createPortalAppointmentApi,
	reschedulePortalAppointmentApi,
} from "../../../../../services/portalApi.js";
import type {
	PatientAppointment,
	PatientPersonalCabinetData,
} from "../../patientCabinetEngine.js";
import type { AvailableDoctorItem } from "../types.js";

const STRICT_DATE_YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const STRICT_TIME_HM_RE = /^(\d{1,2}):(\d{2})$/;

/**
 * Converts clinic-local date (`YYYY-MM-DD`) and wall-clock time (`HH:mm`) into an
 * exact UTC ISO interval `[startsAt, endsAt]` using the clinic's IANA timezone
 * (never the patient's browser OS timezone).
 */
export function buildPortalAppointmentIntervalUtc(
	dateYmd: string,
	timeHm: string,
	clinicTimezone?: string | null,
	durationMinutes = 30,
): { readonly startsAt: string; readonly endsAt: string } | null {
	const trimmedDate = dateYmd.trim();
	const trimmedTime = timeHm.trim();
	if (!STRICT_DATE_YMD_RE.test(trimmedDate)) {
		return null;
	}
	const timeMatch = STRICT_TIME_HM_RE.exec(trimmedTime);
	if (!timeMatch || !timeMatch[1] || !timeMatch[2]) {
		return null;
	}
	const hours = Number.parseInt(timeMatch[1], 10);
	const minutes = Number.parseInt(timeMatch[2], 10);
	if (
		!Number.isInteger(hours) ||
		!Number.isInteger(minutes) ||
		hours < 0 ||
		hours > 23 ||
		minutes < 0 ||
		minutes > 59
	) {
		return null;
	}
	if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
		return null;
	}

	const effectiveTz = resolveValidIanaTimeZone(clinicTimezone, DEFAULT_CLINIC_TIMEZONE);
	const startDateTime = wallClockToUtcInTimeZone(trimmedDate, hours, minutes, effectiveTz);
	if (!startDateTime || Number.isNaN(startDateTime.getTime())) {
		return null;
	}
	const endDateTime = new Date(startDateTime.getTime() + durationMinutes * 60_000);
	return {
		startsAt: startDateTime.toISOString(),
		endsAt: endDateTime.toISOString(),
	};
}

export function useCabinetAppointmentsBooking(
	token: string | undefined,
	availableDoctors: readonly AvailableDoctorItem[],
	setData: React.Dispatch<React.SetStateAction<PatientPersonalCabinetData>>,
	handleShowCabinetToast: (msg: string) => void,
	onAppointmentBooked?: (payload: { specialty: string; preferredDate: string; note?: string }) => void,
	clinicInfo?: PatientPersonalCabinetData["clinicInfo"],
) {
	const handleRescheduleSubmit = useCallback(
		async (req: {
			appointmentId: string;
			newDate: string;
			newTime: string;
			reason: string;
		}) => {
			if (token) {
				try {
					const interval = buildPortalAppointmentIntervalUtc(
						req.newDate,
						req.newTime,
						clinicInfo?.timezone,
					);
					if (!interval) {
						handleShowCabinetToast("Укажите корректную дату и время для переноса записи.");
						return;
					}
					await reschedulePortalAppointmentApi(
						req.appointmentId,
						{
							startsAt: interval.startsAt,
							endsAt: interval.endsAt,
							reason: req.reason,
						},
						token,
					);
					setData((prev) => ({
						...prev,
						appointments: prev.appointments.map((a) =>
							a.id === req.appointmentId
								? { ...a, dateIso: req.newDate, timeRu: req.newTime, status: "scheduled" }
								: a,
						),
					}));
					handleShowCabinetToast(`Запись перенесена на ${req.newDate} в ${req.newTime}.`);
					onAppointmentBooked?.({
						specialty: "Перенос записи",
						preferredDate: `${req.newDate} ${req.newTime}`,
						note: `Перенос визита ${req.appointmentId}. Причина: ${req.reason}`,
					});
					return;
				} catch (err) {
					clientLogger.error("[PatientCabinetModal] Failed to reschedule appointment:", err);
					handleShowCabinetToast(
						err instanceof Error ? err.message : "Не удалось перенести запись на выбранное время.",
					);
					return;
				}
			}
			onAppointmentBooked?.({
				specialty: "Перенос записи",
				preferredDate: `${req.newDate} ${req.newTime}`,
				note: `Перенос визита ${req.appointmentId}. Причина: ${req.reason}`,
			});
		},
		[token, clinicInfo?.timezone, handleShowCabinetToast, onAppointmentBooked, setData],
	);

	const handleBookingSubmit = useCallback(
		async (req: {
			goalId: string;
			doctorId: string;
			doctorName?: string;
			date: string;
			time: string;
			comment: string;
		}) => {
			if (token) {
				try {
					const interval = buildPortalAppointmentIntervalUtc(
						req.date,
						req.time,
						clinicInfo?.timezone,
					);
					if (!interval) {
						handleShowCabinetToast("Укажите корректную дату и время приёма.");
						return;
					}
					const matchingDoc = availableDoctors.find((d) => d.id === req.doctorId || d.fullName === req.doctorId);
					const targetDocId = matchingDoc?.id || (req.doctorId && req.doctorId.includes("-") ? req.doctorId : availableDoctors[0]?.id);

					if (targetDocId) {
						const bookedApptId = await createPortalAppointmentApi(
							{
								doctorId: targetDocId,
								startsAt: interval.startsAt,
								endsAt: interval.endsAt,
								reason: req.goalId,
								comment: req.comment || undefined,
							},
							token,
						);
						const newApt: PatientAppointment = {
							id: bookedApptId,
							dateIso: req.date,
							timeRu: req.time,
							doctorId: targetDocId,
							doctorName: req.doctorName?.trim() || matchingDoc?.fullName?.trim() || "",
							doctorSpecialtyRu: formatBookingDoctorSpecialtyRu(matchingDoc?.specialties?.[0]),
							roomNumber: "Кабинет 1",
							clinicName: clinicInfo?.nameRu || clinicInfo?.legalName || "",
							clinicAddressRu: clinicInfo?.address || "",
							titleRu: req.goalId,
							status: "scheduled",
							reminderSent: true,
							reminderChannel: "sms",
						};
						setData((prev) => ({ ...prev, appointments: [newApt, ...prev.appointments] }));
						handleShowCabinetToast(`Запись подтверждена на ${req.date} в ${req.time}!`);
						onAppointmentBooked?.({ specialty: req.goalId, preferredDate: `${req.date} ${req.time}`, note: req.comment });
						return;
					}
				} catch (err) {
					clientLogger.error("[PatientCabinetModal] Failed to post /api/portal/appointments:", err);
					handleShowCabinetToast(
						err instanceof Error ? err.message : "Не удалось создать запись на приём.",
					);
					return;
				}
			} else {
				handleShowCabinetToast(`Запись оформлена на ${req.date} в ${req.time}! СМС-подтверждение отправлено.`);
				onAppointmentBooked?.({ specialty: req.goalId, preferredDate: `${req.date} ${req.time}`, note: req.comment });
			}
		},
		[token, availableDoctors, handleShowCabinetToast, onAppointmentBooked, setData, clinicInfo],
	);

	const handleCancelAppointment = useCallback(
		async (aptId: string, reason: string) => {
			if (token) {
				try {
					await cancelPortalAppointmentApi(aptId, reason, token);
					handleShowCabinetToast("Запись отменена.");
				} catch (err) {
					clientLogger.error("[PatientCabinetModal] Failed to cancel appointment:", err);
					handleShowCabinetToast(
						err instanceof Error ? err.message : "Не удалось отменить запись. Попробуйте позже.",
					);
					return;
				}
			}
			setData((prev) => ({
				...prev,
				appointments: prev.appointments.map((a) => (a.id === aptId ? { ...a, status: "cancelled", cancellationReason: reason } : a)),
			}));
		},
		[token, handleShowCabinetToast, setData],
	);

	return { handleRescheduleSubmit, handleBookingSubmit, handleCancelAppointment };
}
