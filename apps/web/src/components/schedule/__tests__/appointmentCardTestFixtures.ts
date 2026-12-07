import type { Appointment, Dashboard, Patient } from "@dental/shared";
import type { AppointmentCardProps } from "../AppointmentCard";
import {
	createTestAppointment,
	createTestDashboard,
	createTestPatient,
} from "./scheduleTestFixtures";

export const debtorPatient: Patient = createTestPatient({
	id: "pat-debtor",
	organizationId: "org-1",
	fullName: "Кузнецов Петр Сергеевич",
	phone: "+7 (999) 555-44-33",
	birthDate: "1988-03-12",
	balanceRub: -4500,
});

export const advancePatient: Patient = createTestPatient({
	id: "pat-advance",
	organizationId: "org-1",
	fullName: "Васильева Мария Ивановна",
	phone: "+7 (999) 222-33-44",
	birthDate: "1992-07-24",
	balanceRub: 12000,
});

export const zeroPatient: Patient = createTestPatient({
	id: "pat-zero",
	organizationId: "org-1",
	fullName: "Сидоров Иван Павлович",
	phone: "+7 (999) 777-66-55",
	birthDate: "1995-11-05",
	balanceRub: 0,
});

export const mockDashboard: Dashboard = createTestDashboard({
	patients: [debtorPatient, advancePatient, zeroPatient],
	appointments: [],
	clinicSettings: {
		staff: [{ id: "doc-1", fullName: "Д-р Иванов", role: "doctor", active: true }],
		chairs: [{ id: "chair-1", name: "Кабинет 1", active: true }],
		profile: { mode: "small_clinic", timezone: "Europe/Moscow" },
	},
});

export const baseAppointment: Appointment = createTestAppointment({
	id: "app-1",
	organizationId: "org-1",
	patientId: "pat-debtor",
	doctorUserId: "doc-1",
	chairId: "chair-1",
	assistantUserId: null,
	startsAt: "2026-08-20T10:00:00.000Z",
	endsAt: "2026-08-20T10:30:00.000Z",
	status: "planned",
	reason: "Консультация",
	comment: "Первичный прием",
});

export const mockAppointmentLabels: Record<Appointment["status"], string> = {
	planned: "Запланирован",
	confirmed: "Подтвержден",
	arrived: "Прибыл",
	in_treatment: "В кресле",
	completed: "Завершен",
	cancelled: "Отменен",
	no_show: "Не явился",
};

export const activeVisitLockedStatuses = new Set<Appointment["status"]>(["in_treatment"]);

export function createCardProps(
	appt: Appointment,
	dashboard: Dashboard = mockDashboard,
): AppointmentCardProps {
	return {
		appointment: appt,
		dashboard,
		visibleScheduleSuggestions: [],
		appointmentReadinessById: new Map(),
		appointmentLabels: mockAppointmentLabels,
		appointmentDraft: {},
		appointmentSaveState: "idle",
		appointmentSaveError: null,
		appointmentDirty: false,
		appointmentEditing: false,
		appointmentHasOpenVisit: false,
		appointmentActiveVisitStatusLocked: false,
		appointmentMissingSteps: [],
		appointmentReadyToSave: true,
		openScheduleSuggestion: () => {},
		formatTime: () => "10:00",
		patientName: () => "Пациент",
		openAppointmentEditor: () => {},
		repeatAppointment: () => {},
		closeAppointmentEditor: () => {},
		updateAppointmentScheduleDraft: () => {},
		saveAppointmentSchedule: async () => true,
		normalizedAppointmentStatus: (v) =>
			typeof v === "string" && v in mockAppointmentLabels
				? (v as Appointment["status"])
				: "planned",
		toDateTimeLocalValue: (v: string) => v,
		fromDateTimeLocalValue: (v: string) => v,
		useManualSelects: false,
		activeVisitLockedAppointmentStatuses: activeVisitLockedStatuses,
	};
}
