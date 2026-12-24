import type { ChairDoctorSubShift } from "../gridTypes";

function extractMinuteSuffix(shiftHours: string | undefined, partIndex: 0 | 1): string {
	if (!shiftHours) return "00";
	const parts = shiftHours.split(/[–-]/);
	const raw = parts[partIndex]?.trim() ?? "";
	const match = raw.match(/^\d{1,2}:(\d{2})$/);
	return match?.[1] ?? "00";
}

function formatTimeHm(hour: number, minute: string): string {
	return `${String(hour).padStart(2, "0")}:${minute}`;
}

/**
 * Normalizes a 2-doctor subShift pair on a single chair when both entries carry
 * the exact same full-day interval (e.g. both 09:00–21:00 or both 08:00–20:00, span >= 8h).
 * Splits the day cleanly at the midpoint (e.g. 09:00–15:00 & 15:00–21:00) so:
 * - Morning & evening doctors never display identical overlapping 12h hours;
 * - On-duty status and slot doctor resolution split accurately between Shift 1 and Shift 2.
 */
export function normalizeDualChairSubShifts(
	subShifts: readonly ChairDoctorSubShift[] | undefined,
): ChairDoctorSubShift[] {
	if (!subShifts || subShifts.length === 0) return [];
	if (subShifts.length !== 2) return [...subShifts];

	const first = subShifts[0];
	const second = subShifts[1];
	if (!first || !second) return [...subShifts];

	const start0 = Number.isFinite(first.startHour) ? first.startHour : 8;
	const end0 = Number.isFinite(first.endHour) ? first.endHour : 20;
	const start1 = Number.isFinite(second.startHour) ? second.startHour : 8;
	const end1 = Number.isFinite(second.endHour) ? second.endHour : 20;

	const isIdenticalFullDayOverlap =
		start0 === start1 && end0 === end1 && end0 - start0 >= 8;

	if (!isIdenticalFullDayOverlap) {
		return [...subShifts];
	}

	const midHour = Math.floor((start0 + end0) / 2);
	const startMinute = extractMinuteSuffix(first.shiftHours, 0);
	const endMinute = extractMinuteSuffix(first.shiftHours, 1);
	const midMinute = startMinute === endMinute ? startMinute : "00";

	const startStr = formatTimeHm(start0, startMinute);
	const midStr = formatTimeHm(midHour, midMinute);
	const endStr = formatTimeHm(end0, endMinute);

	return [
		{
			...first,
			startHour: start0,
			endHour: midHour,
			shiftHours: `${startStr}–${midStr}`,
			...(first.startTime !== undefined ? { startTime: startStr } : {}),
			...(first.endTime !== undefined ? { endTime: midStr } : {}),
		},
		{
			...second,
			startHour: midHour,
			endHour: end0,
			shiftHours: `${midStr}–${endStr}`,
			...(second.startTime !== undefined ? { startTime: midStr } : {}),
			...(second.endTime !== undefined ? { endTime: endStr } : {}),
		},
	];
}
