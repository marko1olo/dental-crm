import {
	getClinicDayBoundsUtc,
	getClinicWallClockParts,
} from "../time/clinicTime.js";

const YMD_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_DATETIME_NO_TZ_RE =
	/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?$/;
const ISO_DATETIME_WITH_TZ_RE =
	/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;

export function isValidCalendarYmdParts(year: number, month: number, day: number): boolean {
	if (month < 1 || month > 12 || day < 1 || day > 31) return false;
	const probe = new Date(Date.UTC(year, month - 1, day));
	return (
		probe.getUTCFullYear() === year &&
		probe.getUTCMonth() === month - 1 &&
		probe.getUTCDate() === day
	);
}

function isValidTimeParts(hour: number, minute: number, second: number): boolean {
	return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59 && second >= 0 && second <= 59;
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

/**
 * Parses YYYY-MM-DD, offsetless local datetime (incl. PG timestamp with up to 6 fractional digits),
 * or ISO datetime with explicit offset into UTC epoch milliseconds using `ianaTz`.
 * Rejects impossible calendar dates (e.g. non-leap 2026-02-29) and invalid time components.
 */
export function parseClinicInstantMs(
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
		if (!isValidCalendarYmdParts(year, month, day) || !isValidTimeParts(hour, minute, second)) {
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

	const zonedMatch = ISO_DATETIME_WITH_TZ_RE.exec(trimmed);
	if (zonedMatch) {
		const year = Number.parseInt(zonedMatch[1] ?? "", 10);
		const month = Number.parseInt(zonedMatch[2] ?? "", 10);
		const day = Number.parseInt(zonedMatch[3] ?? "", 10);
		const hour = Number.parseInt(zonedMatch[4] ?? "", 10);
		const minute = Number.parseInt(zonedMatch[5] ?? "", 10);
		const second = zonedMatch[6] ? Number.parseInt(zonedMatch[6], 10) : 0;
		if (!isValidCalendarYmdParts(year, month, day) || !isValidTimeParts(hour, minute, second)) {
			return null;
		}
		const ms = Date.parse(trimmed);
		return Number.isFinite(ms) ? ms : null;
	}

	return null;
}

/**
 * Compares two UTC instants against the clinic calendar day in `ianaTz`.
 */
export function resolveClinicDayFlags(
	instantMs: number,
	nowMs: number,
	ianaTz: string,
): { isToday: boolean; isTomorrow: boolean } {
	const nowWall = getClinicWallClockParts(nowMs, ianaTz);
	const dateWall = getClinicWallClockParts(instantMs, ianaTz);
	const isToday =
		dateWall.year === nowWall.year &&
		dateWall.month === nowWall.month &&
		dateWall.day === nowWall.day;
	const tomorrowUtc = new Date(Date.UTC(nowWall.year, nowWall.month - 1, nowWall.day + 1));
	const isTomorrow =
		dateWall.year === tomorrowUtc.getUTCFullYear() &&
		dateWall.month === tomorrowUtc.getUTCMonth() + 1 &&
		dateWall.day === tomorrowUtc.getUTCDate();
	return { isToday, isTomorrow };
}
