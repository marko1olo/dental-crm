import { resolveClinicTimeZone } from "../time/clinicTime.js";
import { parseClinicInstantMs } from "./clinicInstantParsing.js";
import type { PatientLastVisitSummary } from "./types.js";
import type {
	TelephonyAppointmentLike,
	TelephonyStaffMemberLike,
} from "./resolverTypes.js";

function getNonEmptyStringField(obj: unknown, keys: readonly string[]): string | null {
	if (!obj || typeof obj !== "object") return null;
	for (const key of keys) {
		const value = Reflect.get(obj, key);
		if (typeof value === "string" && value.trim()) {
			return value.trim();
		}
	}
	return null;
}

/**
 * Safely extracts startsAt date string from Appointment or legacy runtime object.
 */
export function getAppointmentStartsAt(appointment: unknown): string | null {
	return getNonEmptyStringField(appointment, ["startsAt", "startIso", "date"]);
}

/**
 * Safely extracts endsAt date string from Appointment or legacy runtime object.
 */
export function getAppointmentEndsAt(appointment: unknown): string | null {
	return getNonEmptyStringField(appointment, ["endsAt", "endIso"]);
}

/**
 * Safely extracts doctor identifier from Appointment or legacy runtime object.
 */
export function getAppointmentDoctorId(appointment: unknown): string | null {
	return getNonEmptyStringField(appointment, ["doctorUserId", "doctorId"]);
}

export function getAppointmentTimestamp(
	appointment: unknown,
	clinicTimezone?: string | undefined,
): number {
	const startsAt = getAppointmentStartsAt(appointment);
	if (!startsAt) return 0;
	const tz = resolveClinicTimeZone(clinicTimezone);
	const time = parseClinicInstantMs(startsAt, tz);
	return time !== null && Number.isFinite(time) ? time : 0;
}

/**
 * Resolves the last completed/past visit and attending doctor for a patient.
 */
export function resolvePatientLastVisit(
	patientId: string | null | undefined,
	appointments: TelephonyAppointmentLike[] | null | undefined,
	staff: TelephonyStaffMemberLike[] | null | undefined,
	nowIso = new Date().toISOString(),
	clinicTimezone?: string | undefined,
): PatientLastVisitSummary {
	if (!patientId || !appointments || appointments.length === 0) {
		return {
			lastVisitDate: null,
			formattedLastVisit: "Первичный приём (визитов нет)",
			doctorName: null,
			doctorSpecialty: null,
			appointmentReason: null,
			isNewPatient: true,
		};
	}

	const tz = resolveClinicTimeZone(clinicTimezone);
	const nowMs = parseClinicInstantMs(nowIso, tz) ?? Date.now();

	const patientAppointments = appointments
		.filter((a) => a.patientId === patientId && a.status !== "cancelled" && a.status !== "no_show")
		.flatMap((a) => {
			const startsAt = getAppointmentStartsAt(a);
			const startsMs = parseClinicInstantMs(startsAt, tz);
			if (!startsAt || startsMs === null) return [];
			if (a.status !== "completed" && startsMs > nowMs) return [];
			return [{ appt: a, startsAt, startsMs }];
		})
		.sort((a, b) => b.startsMs - a.startsMs);

	const latestEntry = patientAppointments[0];
	if (!latestEntry) {
		return {
			lastVisitDate: null,
			formattedLastVisit: "Первичный приём (визитов нет)",
			doctorName: null,
			doctorSpecialty: null,
			appointmentReason: null,
			isNewPatient: true,
		};
	}
	const latest = latestEntry.appt;

	let doctorName: string | null = null;
	let doctorSpecialty: string | null = null;

	const doctorId = getAppointmentDoctorId(latest);
	if (doctorId && staff) {
		const doctor = staff.find((s) => s.id === doctorId);
		if (doctor) {
			doctorName = doctor.fullName;
			if (doctor.specialties && doctor.specialties.length > 0) {
				doctorSpecialty = doctor.specialties[0] ?? null;
			}
		}
	}

	const dateObj = new Date(latestEntry.startsMs);
	const formattedLastVisit = new Intl.DateTimeFormat("ru-RU", {
		day: "numeric",
		month: "short",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
		timeZone: tz,
	}).format(dateObj);

	return {
		lastVisitDate: latestEntry.startsAt,
		formattedLastVisit,
		doctorName,
		doctorSpecialty,
		appointmentReason: latest.reason || latest.comment || null,
		isNewPatient: false,
	};
}
