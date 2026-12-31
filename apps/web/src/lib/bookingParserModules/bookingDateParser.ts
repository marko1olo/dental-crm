import {
	addCalendarMonthsYmd,
	formatDateKeyInTimeZone,
	getClinicDayBoundsUtc,
	getClinicWallClockParts,
	resolveClinicTimeZone,
	shiftCalendarDay,
} from "@dental/shared";
import { containsAnyFuzzyRoot } from "../stringUtils.js";
import type { ParsedDateResult } from "./bookingParserTypes.js";

const MONTHS: Record<string, number> = {
	янв: 0, фев: 1, мар: 2, апр: 3, мая: 4, май: 4,
	июн: 5, июл: 6, авг: 7, сен: 8, окт: 9, ноя: 10, дек: 11,
};

const WEEKDAYS = ["воскресенье", "понедельник", "вторник", "сред", "четверг", "пятниц", "суббот"];

function clampYearMonthDay(year: number, month1To12: number, dayValue: number): string {
	const daysInMonth = new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
	const clampedDay = Math.min(Math.max(1, dayValue), daysInMonth);
	return `${String(year).padStart(4, "0")}-${String(month1To12).padStart(2, "0")}-${String(clampedDay).padStart(2, "0")}`;
}

function ymdToDatePreservingTime(
	targetYmd: string,
	now: Date,
	clinicTimezone?: string | null,
): Date {
	const hasExplicitTz = typeof clinicTimezone === "string" && clinicTimezone.trim().length > 0;
	if (hasExplicitTz) {
		const tz = resolveClinicTimeZone(clinicTimezone);
		const wall = getClinicWallClockParts(now, tz);
		const { startUtc, endUtc } = getClinicDayBoundsUtc(targetYmd, tz);
		const wallOffsetMs =
			((wall.hour * 60 + wall.minute) * 60 + wall.second) * 1000 + now.getMilliseconds();
		return new Date(Math.min(startUtc.getTime() + wallOffsetMs, endUtc.getTime() - 1));
	}
	const [ty, tm, td] = targetYmd.split("-").map(Number);
	return new Date(
		ty ?? 0,
		(tm ?? 1) - 1,
		td ?? 1,
		now.getHours(),
		now.getMinutes(),
		now.getSeconds(),
		now.getMilliseconds(),
	);
}

export function parseBookingDate(
	text: string,
	baseNow = new Date(),
	clinicTimezone?: string | null,
): ParsedDateResult {
	const now = new Date(baseNow);
	const hasExplicitTz = typeof clinicTimezone === "string" && clinicTimezone.trim().length > 0;
	const tz = hasExplicitTz ? resolveClinicTimeZone(clinicTimezone) : null;
	const todayYmd = formatDateKeyInTimeZone(now, tz);
	const [baseYear = 0, baseMonth = 1] = todayYmd.split("-").map(Number);
	const currentWeekday = tz ? getClinicWallClockParts(now, tz).weekday : now.getDay();

	let targetYmd = todayYmd;
	let remaining = text;
	let dateFound = false;

	const relativeWords = [
		{ word: "послезавтра", addDays: 2 },
		{ word: "завтра", addDays: 1 },
		{ word: "сегодня", addDays: 0 },
		{ word: "щас", addDays: 0 },
		{ word: "сейчас", addDays: 0 },
	];

	for (const rw of relativeWords) {
		if (containsAnyFuzzyRoot(remaining, [rw.word])) {
			targetYmd = shiftCalendarDay(todayYmd, rw.addDays);
			dateFound = true;
			remaining = remaining.replace(new RegExp(`(?:^|[^а-яёa-z0-9])(${rw.word})(?:[^а-яёa-z0-9]|$)`, "ig"), " ");
			break;
		}
	}

	if (!dateFound) {
		const explicitMatch =
			remaining.match(/(?:на\s+)?([1-9]|[12][0-9]|3[01])\s+([а-я]{3,8})/i) ||
			remaining.match(/(?:на\s+)?([1-9]|[12][0-9]|3[01])\s+число/i);

		if (explicitMatch?.[1]) {
			const day = parseInt(explicitMatch[1], 10);
			const monthStr = explicitMatch[2] ? explicitMatch[2].slice(0, 3).toLowerCase() : undefined;
			const monthIndex = monthStr ? (MONTHS[monthStr] ?? null) : null;
			targetYmd = clampYearMonthDay(baseYear, monthIndex !== null ? monthIndex + 1 : baseMonth, day);

			if (targetYmd < todayYmd) {
				targetYmd = addCalendarMonthsYmd(targetYmd, monthIndex !== null ? 12 : 1);
			}
			dateFound = true;
			remaining = remaining.replace(explicitMatch[0], " ");
		} else {
			for (let i = 0; i < WEEKDAYS.length; i++) {
				const dayName = WEEKDAYS[i];
				if (dayName && containsAnyFuzzyRoot(remaining, [dayName])) {
					let diff = i - currentWeekday;
					if (diff <= 0) diff += 7;
					targetYmd = shiftCalendarDay(todayYmd, diff);
					dateFound = true;
					remaining = remaining.replace(new RegExp(`(?:^|[^а-яёa-z0-9])(?:в|на|во|со)?\\s*${dayName}(?:[^а-яёa-z0-9]|$)`, "ig"), " ");
					break;
				}
			}
		}
	}

	const targetDate = ymdToDatePreservingTime(targetYmd, now, clinicTimezone);
	return { targetDate, dateFound, remainingText: remaining };
}
