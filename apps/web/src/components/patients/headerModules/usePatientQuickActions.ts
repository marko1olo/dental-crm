import {
	extractWallTimePartsInTimeZone,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import { getEffectiveClinicTimezoneFromStore } from "../../../lib/effectiveClinicTimezone";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { useScheduleStore } from "../../../store/scheduleStore";
import { fromDateTimeLocalValue } from "../../../utils/dateTimeUtils";
import { showToast } from "../../GlobalToast";
import type { PatientHeaderQuickActionsProps } from "./patientHeaderTypes";

export function usePatientQuickActions({
	resolvedPatient,
	fullName,
}: Pick<PatientHeaderQuickActionsProps, "resolvedPatient" | "fullName">) {
	const handleOpenVisit = () => {
		if (!resolvedPatient?.id) return;
		usePatientStore.getState().setSelectedPatientId(resolvedPatient.id);
		useAppStore.getState().setCurrentView("visit");
		showToast(`Открыт приём: ${fullName}`, "success");
	};

	const handleBookAppointment = () => {
		if (!resolvedPatient?.id) return;
		const clinicTimezone = getEffectiveClinicTimezoneFromStore();
		const wallParts = extractWallTimePartsInTimeZone(new Date(), clinicTimezone);
		const pad = (n: number) => String(n).padStart(2, "0");
		const todayIso = wallParts?.dateKey ?? todayDateKeyInTimeZone(clinicTimezone);
		const currentHour = wallParts?.hours ?? 9;
		const startHour = Math.min(Math.max(currentHour + 1, 9), 20);
		const endHour = Math.min(startHour + 1, 21);
		const startsAt = fromDateTimeLocalValue(
			`${todayIso}T${pad(startHour)}:00`,
			clinicTimezone,
		);
		const endsAt = fromDateTimeLocalValue(
			`${todayIso}T${pad(endHour)}:00`,
			clinicTimezone,
		);

		useScheduleStore.getState().setNewAppointmentDraft({
			patientId: resolvedPatient.id,
			doctorUserId: "",
			assistantUserId: "",
			chairId: "",
			status: "planned",
			startsAt,
			endsAt,
			reason: "Консультация и осмотр",
			comment: "",
		});
		useAppStore.getState().setCurrentView("schedule");
		showToast(`Пациент ${fullName} выбран для записи в расписание`, "success");
	};

	return {
		handleOpenVisit,
		handleBookAppointment,
	};
}
