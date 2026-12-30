import {
	formatInClinicTz,
	getClinicDayBoundsUtc,
	getClinicWallClockParts,
	resolveClinicTimeZone,
} from "../time/clinicTime.js";
import type { PatientUpcomingAppointmentSummary } from "./types.js";
import type {
	TelephonyAppointmentLike,
	TelephonyStaffMemberLike,
} from "./resolverTypes.js";
import {
	getAppointmentDoctorId,
	getAppointmentEndsAt,
	getAppointmentStartsAt,
} from "./patientLastVisitResolver.js";

const YMD_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_DATETIME_NO_TZ_RE =
	/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?$/;

function isValidCalendarYmdParts(year: number, month: number, day: number): boolean {
	const probe = new Date(Date.UTC(year, month - 1, day));
	return (
		probe.getUTCFullYear() === year &&
		probe.getUTCMonth() === month - 1 &&
		probe.getUTCDate() === day
	);
}

function zonedWallClockToUtcMs(
	year: number,
	month: number,
	day: number,
	hour: number,
	minute: number,
	second: number,
	millisecond: number,
	ianaTz: string,
): number {
	const targetUtcMs = Date.UTC(year, month - 1, day, hour, minute, second, millisecond);
	let candidateMs = targetUtcMs;
	for (let iter = 0; iter < 4; iter += 1) {
		const wall = getClinicWallClockParts(candidateMs, ianaTz);
		const wallAsUtcMs = Date.UTC(
			wall.year,
			wall.month - 1,
			wall.day,
			wall.hour,
			wall.minute,
			wall.second,
			millisecond,
		);
		const diffMs = wallAsUtcMs - targetUtcMs;
		if (diffMs === 0) {
			return candidateMs;
		}
		candidateMs -= diffMs;
	}
	return candidateMs;
}

function parseClinicInstantMs(
	raw: string | null | undefined,
	ianaTz: string,
): number | null {
	if (!raw) return null;
	const trimmed = raw.trim();
	if (!trimmed) return null;
	const ymdMatch = YMD_ONLY_RE.exec(trimmed);
	if (ymdMatch) {
		const year = Number.parseInt(ymdMatch[1] ?? "", 10);
		const month = Number.parseInt(ymdMatch[2] ?? "", 10);
		const day = Number.parseInt(ymdMatch[3] ?? "", 10);
		if (!isValidCalendarYmdParts(year, month, day)) return null;
		return getClinicDayBoundsUtc(trimmed, ianaTz).startUtc.getTime();
	}
	const localMatch = LOCAL_DATETIME_NO_TZ_RE.exec(trimmed);
	if (localMatch) {
		const year = Number.parseInt(localMatch[1] ?? "", 10);
		const month = Number.parseInt(localMatch[2] ?? "", 10);
		const day = Number.parseInt(localMatch[3] ?? "", 10);
		const hour = Number.parseInt(localMatch[4] ?? "", 10);
		const minute = Number.parseInt(localMatch[5] ?? "", 10);
		const second = localMatch[6] ? Number.parseInt(localMatch[6], 10) : 0;
		const msRaw = (localMatch[7] ?? "").slice(0, 3);
		const millisecond = msRaw ? Number.parseInt(msRaw.padEnd(3, "0"), 10) : 0;
		if (
			!isValidCalendarYmdParts(year, month, day) ||
			hour < 0 ||
			hour > 23 ||
			minute < 0 ||
			minute > 59 ||
			second < 0 ||
			second > 59
		) {
			return null;
		}
		return zonedWallClockToUtcMs(
			year,
			month,
			day,
			hour,
			minute,
			second,
			millisecond,
			ianaTz,
		);
	}
	const ms = Date.parse(trimmed);
	return Number.isFinite(ms) ? ms : null;
}

/**
 * Resolves upcoming future appointment for a patient using clinic IANA timezone
 * and real UTC epoch instant comparisons.
 */
export function resolvePatientUpcomingAppointment(
	patientId: string | null | undefined,
	appointments: TelephonyAppointmentLike[] | null | undefined,
	staff: TelephonyStaffMemberLike[] | null | undefined,
	nowIso = new Date().toISOString(),
	clinicTimezone?: string | undefined,
): PatientUpcomingAppointmentSummary | null {
	if (!patientId || !appointments || appointments.length === 0) return null;

	const tz = resolveClinicTimeZone(clinicTimezone);
	const nowMs = parseClinicInstantMs(nowIso, tz) ?? Date.now();

	const upcoming = appointments
		.filter(
			(a) =>
				a.patientId === patientId &&
				(a.status === "planned" || a.status === "confirmed"),
		)
		.flatMap((a) => {
			const startsAt = getAppointmentStartsAt(a);
			const startsMs = parseClinicInstantMs(startsAt, tz);
			if (!startsAt || startsMs === null || startsMs < nowMs) return [];
			return [{ appt: a, startsAt, startsMs }];
		})
		.sort((a, b) => a.startsMs - b.startsMs);

	const nextEntry = upcoming[0];
	if (!nextEntry) return null;
	const nextAppt = nextEntry.appt;

	let doctorName: string | null = null;
	const doctorId = getAppointmentDoctorId(nextAppt);
	if (doctorId && staff) {
		const doctor = staff.find((s) => s.id === doctorId);
		if (doctor) doctorName = doctor.fullName;
	}

	const rawStartsAt = nextEntry.startsAt;
	const rawEndsAt = getAppointmentEndsAt(nextAppt) || rawStartsAt;
	const dateObj = new Date(nextEntry.startsMs);
	const nowDate = new Date(nowMs);

	const nowWall = getClinicWallClockParts(nowDate, tz);
	const dateWall = getClinicWallClockParts(dateObj, tz);

	const isToday =
		dateWall.year === nowWall.year &&
		dateWall.month === nowWall.month &&
		dateWall.day === nowWall.day;

	const tomorrowUtc = new Date(
		Date.UTC(nowWall.year, nowWall.month - 1, nowWall.day + 1),
	);
	const isTomorrow =
		dateWall.year === tomorrowUtc.getUTCFullYear() &&
		dateWall.month === tomorrowUtc.getUTCMonth() + 1 &&
		dateWall.day === tomorrowUtc.getUTCDate();

	const formattedDate = new Intl.DateTimeFormat("ru-RU", {
		day: "numeric",
		month: "long",
		weekday: "short",
		timeZone: tz,
	}).format(dateObj);

	const formattedTime = formatInClinicTz(dateObj, tz, "HH:mm");

	const resolvedStatus: "planned" | "confirmed" =
		nextAppt.status === "confirmed" ? "confirmed" : "planned";

	return {
		appointmentId: nextAppt.id,
		startsAt: rawStartsAt,
		endsAt: rawEndsAt,
		formattedDate,
		formattedTime,
		doctorName,
		chairName: null,
		reason: nextAppt.reason || nextAppt.comment || null,
		status: resolvedStatus,
		isToday,
		isTomorrow,
	};
}
