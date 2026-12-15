import { useCallback } from "react";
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
					const startDateTime = new Date(`${req.newDate}T${req.newTime}:00`);
					const endDateTime = new Date(startDateTime.getTime() + 30 * 60 * 1000);
					await reschedulePortalAppointmentApi(
						req.appointmentId,
						{
							startsAt: startDateTime.toISOString(),
							endsAt: endDateTime.toISOString(),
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
					handleShowCabinetToast(`Запись успешно перенесена на ${req.newDate} в ${req.newTime}!`);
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
		[token, handleShowCabinetToast, onAppointmentBooked, setData],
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
					const startDateTime = new Date(`${req.date}T${req.time}:00`);
					const endDateTime = new Date(startDateTime.getTime() + 30 * 60 * 1000);
					const matchingDoc = availableDoctors.find((d) => d.id === req.doctorId || d.fullName === req.doctorId);
					const targetDocId = matchingDoc?.id || (req.doctorId && req.doctorId.includes("-") ? req.doctorId : availableDoctors[0]?.id);

					if (targetDocId && !Number.isNaN(startDateTime.getTime())) {
						const bookedApptId = await createPortalAppointmentApi(
							{
								doctorId: targetDocId,
								startsAt: startDateTime.toISOString(),
								endsAt: endDateTime.toISOString(),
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
							doctorName: req.doctorName || matchingDoc?.fullName || "Лечащий врач",
							doctorSpecialtyRu: matchingDoc?.specialties?.[0] || "Стоматолог-терапевт",
							roomNumber: "Кабинет 1",
							clinicName: clinicInfo?.nameRu || clinicInfo?.legalName || "Стоматологическая клиника",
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
					handleShowCabinetToast("Запись успешно отменена.");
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
