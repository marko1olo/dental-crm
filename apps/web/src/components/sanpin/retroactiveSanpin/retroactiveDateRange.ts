import { shiftCalendarDay } from "@dental/shared";
import { getClinicTodayYmd, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import type { PeriodPreset } from "./types.js";

export const RUSSIAN_DAYS_OF_WEEK = [
	"Воскресенье",
	"Понедельник",
	"Вторник",
	"Среда",
	"Четверг",
	"Пятница",
	"Суббота",
] as const;

function parseYmdParts(ymd: string): { year: number; month: number; day: number } {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
	if (!match || !match[1] || !match[2] || !match[3]) {
		throw new RangeError(`Expected YYYY-MM-DD date string, got "${ymd}"`);
	}
	return {
		year: Number.parseInt(match[1], 10),
		month: Number.parseInt(match[2], 10),
		day: Number.parseInt(match[3], 10),
	};
}

function formatYmd(year: number, month: number, day: number): string {
	return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function calculatePeriodDateRange(
	preset: PeriodPreset,
	customStart?: string,
	customEnd?: string,
	referenceDateStr?: string,
	clinicTimezone?: string | null,
): { startDate: string; endDate: string; labelRu: string } {
	const resolvedTz = resolveClinicTimeZone(clinicTimezone);
	const refYmd =
		referenceDateStr && /^\d{4}-\d{2}-\d{2}$/.test(referenceDateStr.trim())
			? referenceDateStr.trim()
			: getClinicTodayYmd(resolvedTz, referenceDateStr ? new Date(referenceDateStr) : undefined);
	const { year: y, month: m } = parseYmdParts(refYmd);
	const monthStartYmd = formatYmd(y, m, 1);

	if (preset === "last_week") {
		const startDate = shiftCalendarDay(refYmd, -6);
		return {
			startDate,
			endDate: refYmd,
			labelRu: `Последняя неделя (${startDate} — ${refYmd})`,
		};
	}

	if (preset === "current_month") {
		return {
			startDate: monthStartYmd,
			endDate: refYmd,
			labelRu: `Текущий месяц (${monthStartYmd} — ${refYmd})`,
		};
	}

	if (preset === "previous_month") {
		const prevYear = m === 1 ? y - 1 : y;
		const prevMonth = m === 1 ? 12 : m - 1;
		const daysInPrevMonth = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
		const startDate = formatYmd(prevYear, prevMonth, 1);
		const endDate = formatYmd(prevYear, prevMonth, daysInPrevMonth);
		return {
			startDate,
			endDate,
			labelRu: `Прошлый месяц (${startDate} — ${endDate})`,
		};
	}

	if (preset === "current_quarter") {
		const quarterIndex = Math.floor((m - 1) / 3);
		const startMonth = quarterIndex * 3 + 1;
		const startDate = formatYmd(y, startMonth, 1);
		return {
			startDate,
			endDate: refYmd,
			labelRu: `Текущий ${quarterIndex + 1}-й квартал (${startDate} — ${refYmd})`,
		};
	}

	const s = customStart || monthStartYmd;
	const e = customEnd || refYmd;
	return {
		startDate: s,
		endDate: e,
		labelRu: `Выбранный период (${s} — ${e})`,
	};
}
