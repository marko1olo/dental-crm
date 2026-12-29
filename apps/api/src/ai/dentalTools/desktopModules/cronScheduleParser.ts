/**
 * @file cronScheduleParser.ts
 * @description Минимальный детерминированный парсер 5-полевых cron-выражений без внешних зависимостей.
 */

import {
	DEFAULT_CLINIC_TIMEZONE,
	addCalendarMonthsYmd,
	getClinicDayBoundsUtc,
	getClinicWallClockParts,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";

export interface ParsedCronSchedule {
	readonly minutes: ReadonlySet<number>;
	readonly hours: ReadonlySet<number>;
	readonly daysOfMonth: ReadonlySet<number>;
	readonly months: ReadonlySet<number>;
	readonly daysOfWeek: ReadonlySet<number>;
}

function parseField(field: string, min: number, max: number, normalizeSevenToZero = false): Set<number> | null {
	const result = new Set<number>();
	const parts = field.split(",");
	for (const rawPart of parts) {
		const part = rawPart.trim();
		if (!part) return null;

		let rangeStr = part;
		let step = 1;
		const slashIdx = part.indexOf("/");
		if (slashIdx !== -1) {
			rangeStr = part.slice(0, slashIdx);
			const stepRaw = part.slice(slashIdx + 1);
			if (!/^\d+$/.test(stepRaw)) return null;
			step = Number.parseInt(stepRaw, 10);
			if (step <= 0 || step > max - min + 1) return null;
		}

		let start: number;
		let end: number;
		if (rangeStr === "*") {
			start = min;
			end = max;
		} else if (rangeStr.includes("-")) {
			const bounds = rangeStr.split("-");
			if (bounds.length !== 2 || !/^\d+$/.test(bounds[0] ?? "") || !/^\d+$/.test(bounds[1] ?? "")) {
				return null;
			}
			start = Number.parseInt(bounds[0] ?? "", 10);
			end = Number.parseInt(bounds[1] ?? "", 10);
			if (start > end) return null;
		} else if (/^\d+$/.test(rangeStr)) {
			start = Number.parseInt(rangeStr, 10);
			end = slashIdx !== -1 ? max : start;
		} else {
			return null;
		}

		if (start < min || end > max) return null;
		for (let v = start; v <= end; v += step) {
			result.add(normalizeSevenToZero && v === 7 ? 0 : v);
		}
	}
	return result.size > 0 ? result : null;
}

export function parseCronExpression(expr: string): ParsedCronSchedule | null {
	const fields = expr.trim().split(/\s+/);
	if (fields.length !== 5) return null;
	const [minF, hourF, domF, monF, dowF] = fields;
	if (!minF || !hourF || !domF || !monF || !dowF) return null;

	const minutes = parseField(minF, 0, 59);
	const hours = parseField(hourF, 0, 23);
	const daysOfMonth = parseField(domF, 1, 31);
	const months = parseField(monF, 1, 12);
	const daysOfWeek = parseField(dowF, 0, 7, true);
	if (!minutes || !hours || !daysOfMonth || !months || !daysOfWeek) return null;

	return { minutes, hours, daysOfMonth, months, daysOfWeek };
}

export function computeNextCronFireMs(
	parsed: ParsedCronSchedule,
	afterMs: number,
	timeZone: string = DEFAULT_CLINIC_TIMEZONE,
): number | null {
	if (!Number.isFinite(afterMs)) return null;
	const tz = resolveClinicTimeZone(timeZone);
	const startMs = Math.floor(afterMs / 60_000) * 60_000 + 60_000;
	const maxCursorMs = startMs + 366 * 24 * 60 * 60_000;
	let cursorMs = startMs;

	const MAX_MINUTES_SCAN = 366 * 24 * 60;
	for (let i = 0; i < MAX_MINUTES_SCAN && cursorMs <= maxCursorMs; i += 1) {
		const wall = getClinicWallClockParts(cursorMs, tz);
		const curYmd = `${String(wall.year).padStart(4, "0")}-${String(wall.month).padStart(2, "0")}-${String(wall.day).padStart(2, "0")}`;
		if (!parsed.months.has(wall.month)) {
			const nextMonthFirstYmd = `${addCalendarMonthsYmd(curYmd, 1).slice(0, 7)}-01`;
			cursorMs = getClinicDayBoundsUtc(nextMonthFirstYmd, tz).startUtc.getTime();
			continue;
		}
		if (!parsed.daysOfMonth.has(wall.day) || !parsed.daysOfWeek.has(wall.weekday)) {
			cursorMs = getClinicDayBoundsUtc(curYmd, tz).endUtc.getTime();
			continue;
		}
		if (!parsed.hours.has(wall.hour)) {
			const minutesToNextHour = Math.max(1, 60 - wall.minute);
			cursorMs += minutesToNextHour * 60_000;
			continue;
		}
		if (!parsed.minutes.has(wall.minute)) {
			cursorMs += 60_000;
			continue;
		}
		return cursorMs;
	}
	return null;
}
