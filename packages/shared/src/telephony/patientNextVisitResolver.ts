import { formatInClinicTz, resolveClinicTimeZone } from "../time/clinicTime.js";
import { parseClinicInstantMs, resolveClinicDayFlags } from "./clinicInstantParsing.js";
import { getAppointmentDoctorId, getAppointmentStartsAt } from "./patientLastVisitResolver.js";
import type { PatientNextVisitSummary } from "./types.js";
import type {
	TelephonyAppointmentLike,
	TelephonyStaffMemberLike,
} from "./resolverTypes.js";

/**
 * Resolves upcoming next visit date with full descriptive summary in clinic IANA timezone.
 */
export function resolvePatientNextVisit(
	patientId: string | null | undefined,
	appointments: TelephonyAppointmentLike[] | null | undefined,
	staff: TelephonyStaffMemberLike[] | null | undefined,
	nowIso = new Date().toISOString(),
	clinicTimezone?: string | undefined,
): PatientNextVisitSummary {
	if (!patientId || !appointments || appointments.length === 0) {
		return {
			hasNextVisit: false,
			appointmentId: null,
			formattedDate: "—",
			formattedTime: "—",
			doctorName: null,
			doctorSpecialty: null,
			reason: null,
			isToday: false,
			isTomorrow: false,
			startsAt: null,
			fullTextRu: "Следующий визит не запланирован",
		};
	}

	const tz = resolveClinicTimeZone(clinicTimezone);
	const nowMs = parseClinicInstantMs(nowIso, tz) ?? Date.now();

	const upcoming = appointments
		.filter((a) => a.patientId === patientId && (a.status === "planned" || a.status === "confirmed"))
		.flatMap((a) => {
			const startsAt = getAppointmentStartsAt(a);
			const startsMs = parseClinicInstantMs(startsAt, tz);
			if (!startsAt || startsMs === null || startsMs < nowMs) return [];
			return [{ appt: a, startsAt, startsMs }];
		})
		.sort((a, b) => a.startsMs - b.startsMs);

	const nextEntry = upcoming[0];
	if (!nextEntry) {
		return {
			hasNextVisit: false,
			appointmentId: null,
			formattedDate: "—",
			formattedTime: "—",
			doctorName: null,
			doctorSpecialty: null,
			reason: null,
			isToday: false,
			isTomorrow: false,
			startsAt: null,
			fullTextRu: "Следующий визит не запланирован",
		};
	}
	const nextAppt = nextEntry.appt;

	let doctorName: string | null = null;
	let doctorSpecialty: string | null = null;
	const doctorId = getAppointmentDoctorId(nextAppt);
	if (doctorId && staff) {
		const doctor = staff.find((s) => s.id === doctorId);
		if (doctor) {
			doctorName = doctor.fullName;
			if (doctor.specialties && doctor.specialties.length > 0) {
				doctorSpecialty = doctor.specialties[0] ?? null;
			}
		}
	}

	const dateObj = new Date(nextEntry.startsMs);
	const { isToday, isTomorrow } = resolveClinicDayFlags(nextEntry.startsMs, nowMs, tz);

	const formattedDate = new Intl.DateTimeFormat("ru-RU", {
		day: "numeric",
		month: "long",
		weekday: "short",
		timeZone: tz,
	}).format(dateObj);

	const formattedTime = formatInClinicTz(dateObj, tz, "HH:mm");

	const prefix = isToday ? "Сегодня" : isTomorrow ? "Завтра" : formattedDate;
	const docStr = doctorName ? ` (${doctorName})` : "";
	const reasonStr = nextAppt.reason ? ` — ${nextAppt.reason}` : "";
	const fullTextRu = `Следующий визит: ${prefix} в ${formattedTime}${docStr}${reasonStr}`;

	return {
		hasNextVisit: true,
		appointmentId: nextAppt.id,
		formattedDate,
		formattedTime,
		doctorName,
		doctorSpecialty,
		reason: nextAppt.reason || nextAppt.comment || null,
		isToday,
		isTomorrow,
		startsAt: nextEntry.startsAt,
		fullTextRu,
	};
}
