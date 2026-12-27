import type { Appointment, Patient, StaffMember } from "@dental/shared";
import { defaultClinicI18nStore, type ShellTranslateFn } from "../../../i18n";
import { formatClockTime as formatShiftClockTime } from "../shiftDateHelpers";

export function formatClockTime(
	value: unknown,
	localeOrTimeZone?: string | null,
	explicitTimeZone?: string | null,
): string {
	if (explicitTimeZone !== undefined && explicitTimeZone !== null) {
		return formatShiftClockTime(value, localeOrTimeZone || "ru-RU", explicitTimeZone);
	}
	const arg = typeof localeOrTimeZone === "string" ? localeOrTimeZone.trim() : "";
	if (arg.includes("/")) {
		return formatShiftClockTime(value, "ru-RU", arg);
	}
	return formatShiftClockTime(value, arg || "ru-RU", undefined);
}

export type ShiftVisitAppointment = {
	readonly id: string;
	readonly startsAt: string;
	readonly endsAt?: string | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly doctorUserId?: string | null | undefined;
	readonly doctorId?: string | null | undefined;
	readonly status?: string | null | undefined;
	readonly appointmentStatus?: string | null | undefined;
	readonly state?: string | null | undefined;
	readonly reason?: string | null | undefined;
	readonly patient?: ShiftVisitPatient | null | undefined;
	readonly patientFullName?: string | null | undefined;
	readonly patientName?: string | null | undefined;
	readonly patientPhone?: string | null | undefined;
};

export type ShiftVisitPatient = Pick<Patient, "id" | "fullName"> & {
	readonly phone?: string | null | undefined;
};

export type ShiftVisitDoctor = Pick<StaffMember, "fullName"> & {
	readonly id?: string | undefined;
};

export interface DoctorShiftVisitsKpiSectionProps {
	readonly todayAppointments: readonly ShiftVisitAppointment[];
	readonly inChairAppointments: readonly ShiftVisitAppointment[];
	readonly waitingAppointments: readonly ShiftVisitAppointment[];
	readonly awaitingPaymentAppointments: readonly ShiftVisitAppointment[];
	readonly patientsById: ReadonlyMap<string, ShiftVisitPatient>;
	readonly staffById: ReadonlyMap<string, ShiftVisitDoctor>;
	readonly currentPatient?: ShiftVisitPatient | null | undefined;
	readonly inChairAppointment?: ShiftVisitAppointment | null | undefined;
	readonly manyDoctors?: boolean | undefined;
	readonly onSelectPatient?: ((patientId: string) => void) | undefined;
	readonly onOpenAppointmentEmk?: ((patientId: string) => void) | undefined;
	readonly onOpenCashier?: ((patientId: string) => void) | undefined;
	readonly onOpenQueueBoardModal?: (() => void) | undefined;
	readonly onOpenSchedule?: (() => void) | undefined;
	readonly canOpenCashier?: boolean | undefined;
	readonly className?: string | undefined;
}

export function appointmentsCountLabel(count: number): string {
	return defaultClinicI18nStore.t("nav.shiftVisitsCount", { count });
}

export function getLocalizedVisitStatusLabel(
	statusKey: string,
	t: ShellTranslateFn,
): string {
	switch (statusKey) {
		case "confirmed":
			return t("nav.shiftStatusConfirmed");
		case "in_chair":
		case "in_treatment":
		case "in_progress":
			return t("nav.shiftStatusInChair");
		case "payment":
		case "billing":
		case "checkout":
			return t("nav.shiftStatusAwaitingPayment");
		case "completed":
		case "done":
			return t("nav.shiftStatusCompleted");
		case "cancelled":
			return t("nav.shiftStatusCancelled");
		case "no_show":
			return t("nav.shiftStatusNoShow");
		case "planned":
		case "scheduled":
		case "pending":
		case "arrived":
		case "waiting":
			return t("nav.shiftStatusWaiting");
		default:
			return "Статус не указан";
	}
}

export const STATUS_LABELS: Record<string, string> = {
	planned: "Ожидает приёма", scheduled: "Ожидает приёма", pending: "Ожидает приёма",
	confirmed: "Подтверждён", arrived: "Ожидает приёма", waiting: "Ожидает приёма",
	in_chair: "На приёме", in_treatment: "На приёме", in_progress: "На приёме",
	completed: "Завершён", done: "Завершён", cancelled: "Отменён", no_show: "Не пришёл",
};
