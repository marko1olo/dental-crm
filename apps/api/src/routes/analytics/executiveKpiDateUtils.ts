import { type ExecutivePeriod, rublesToKopecks } from "@dental/shared";
import { instantOfLocalTime } from "../../services/reports/managerReports/periodBounds.js";
import { DEFAULT_CLINIC_TIME_ZONE } from "../../services/reports/managerReports/timezone.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const executiveDateLog = createApiLogger("executiveKpiDateUtils");

function extractLocalCalendarParts(
	date: Date,
	timeZone: string,
): { year: number; month: number; day: number; dayOfWeekMon0: number } {
	try {
		const parts = new Map(
			new Intl.DateTimeFormat("en-CA", {
				timeZone,
				year: "numeric",
				month: "2-digit",
				day: "2-digit",
				weekday: "short",
			})
				.formatToParts(date)
				.map((p) => [p.type, p.value] as const),
		);
		const year = Number(parts.get("year"));
		const month = Number(parts.get("month"));
		const day = Number(parts.get("day"));
		const wd = parts.get("weekday") ?? "";
		const wdMap: Record<string, number> = {
			Mon: 0,
			Tue: 1,
			Wed: 2,
			Thu: 3,
			Fri: 4,
			Sat: 5,
			Sun: 6,
		};
		const dayOfWeekMon0 = wdMap[wd] ?? (date.getUTCDay() === 0 ? 6 : date.getUTCDay() - 1);
		if (Number.isFinite(year) && Number.isFinite(month) && Number.isFinite(day)) {
			return { year, month, day, dayOfWeekMon0 };
		}
	} catch (err: unknown) {
		executiveDateLog.warn(
			{ err: safeLogError(err), timeZone },
			"Invalid timeZone in extractLocalCalendarParts, falling back to UTC",
		);
	}
	const utcDow = date.getUTCDay() === 0 ? 6 : date.getUTCDay() - 1;
	return {
		year: date.getUTCFullYear(),
		month: date.getUTCMonth() + 1,
		day: date.getUTCDate(),
		dayOfWeekMon0: utcDow,
	};
}

function zonedDayStart(timeZone: string, year: number, month: number, day: number): Date {
	const ms = instantOfLocalTime(timeZone, year, month, day);
	return ms !== null ? new Date(ms) : new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
}

function zonedDayEnd(timeZone: string, year: number, month: number, day: number): Date {
	const nextDayStart = instantOfLocalTime(timeZone, year, month, day + 1);
	return nextDayStart !== null
		? new Date(nextDayStart - 1)
		: new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999));
}

/**
 * Канонические типизированные коды регламентированных статей расходов РКО (Мандат 8ap & 8bm).
 */
export const CASH_EXPENSE_REASON_CODES = {
	SALARIES_PAYROLL: 1,
	TAXES_AND_FEES: 2,
	SUPPLIES_MATERIALS: 4,
	EQUIPMENT_LEASE: 5,
	MARKETING_ADVERTISING: 6,
	COMMUNICATIONS: 7,
	PETTY_CASH_OTHER: 8,
	UTILITIES: 10,
	DENTAL_LAB_COSTS: 11,
	CLINIC_RENT: 100,
} as const;

export type CashExpenseReasonCode =
	(typeof CASH_EXPENSE_REASON_CODES)[keyof typeof CASH_EXPENSE_REASON_CODES];

export interface ExecutivePeriodRange {
	readonly execPeriod: ExecutivePeriod;
	readonly startDate: Date;
	readonly endDate: Date;
	readonly daysCount: number;
}

export function isExecutivePeriod(val: unknown): val is ExecutivePeriod {
	return (
		typeof val === "string" &&
		["day", "yesterday", "week", "month", "quarter", "year", "custom"].includes(val)
	);
}

function parseDateBoundInTimeZone(
	raw: string,
	timeZone: string,
	mode: "start" | "end",
): Date | null {
	const trimmed = raw.trim();
	const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
	if (ymdMatch) {
		const y = Number(ymdMatch[1]);
		const m = Number(ymdMatch[2]);
		const d = Number(ymdMatch[3]);
		return mode === "start"
			? zonedDayStart(timeZone, y, m, d)
			: zonedDayEnd(timeZone, y, m, d);
	}
	const parsed = new Date(trimmed);
	if (Number.isNaN(parsed.getTime())) return null;
	if (mode === "start") return parsed;
	const parts = extractLocalCalendarParts(parsed, timeZone);
	return zonedDayEnd(timeZone, parts.year, parts.month, parts.day);
}

function daysInLocalMonth(year: number, month1To12: number): number {
	return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

export function resolveExecutiveDateRange(
	period?: string,
	fromDateIso?: string,
	toDateIso?: string,
	timeZone?: string | null,
): ExecutivePeriodRange {
	const execPeriod: ExecutivePeriod = isExecutivePeriod(period) ? period : "month";
	const resolvedTz = timeZone?.trim() || DEFAULT_CLINIC_TIME_ZONE;

	const now = new Date();
	const localNow = extractLocalCalendarParts(now, resolvedTz);
	const endOfToday = zonedDayEnd(resolvedTz, localNow.year, localNow.month, localNow.day);
	let startDate: Date;
	let endDate: Date = endOfToday;

	if (execPeriod === "yesterday") {
		startDate = zonedDayStart(resolvedTz, localNow.year, localNow.month, localNow.day - 1);
		endDate = zonedDayEnd(resolvedTz, localNow.year, localNow.month, localNow.day - 1);
	} else if (execPeriod === "day") {
		startDate = zonedDayStart(resolvedTz, localNow.year, localNow.month, localNow.day);
		endDate = endOfToday;
	} else if (execPeriod === "week") {
		startDate = zonedDayStart(resolvedTz, localNow.year, localNow.month, localNow.day - localNow.dayOfWeekMon0);
		endDate = endOfToday;
	} else if (execPeriod === "quarter") {
		const currentQuarterMonth = Math.floor((localNow.month - 1) / 3) * 3 + 1;
		startDate = zonedDayStart(resolvedTz, localNow.year, currentQuarterMonth, 1);
		endDate = endOfToday;
	} else if (execPeriod === "year") {
		startDate = zonedDayStart(resolvedTz, localNow.year, 1, 1);
		endDate = endOfToday;
	} else if (execPeriod === "custom" && fromDateIso) {
		const parsedFrom = parseDateBoundInTimeZone(fromDateIso, resolvedTz, "start");
		startDate = parsedFrom ?? zonedDayStart(resolvedTz, localNow.year, localNow.month, 1);
		if (toDateIso) {
			const parsedTo = parseDateBoundInTimeZone(toDateIso, resolvedTz, "end");
			endDate = parsedTo ?? endOfToday;
		} else {
			endDate = endOfToday;
		}
		if (startDate.getTime() > endDate.getTime()) {
			throw new RangeError("Начальная дата периода не может быть позже конечной даты.");
		}
	} else {
		startDate = zonedDayStart(resolvedTz, localNow.year, localNow.month, 1);
		endDate = endOfToday;
	}

	const daysCount = Math.max(
		1,
		Math.ceil((endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24)),
	);

	return { execPeriod, startDate, endDate, daysCount };
}

export interface ClinicWorkingHoursSpec {
	workdayStartMinutes: number; // e.g. 9 * 60 = 540
	workdayEndMinutes: number; // e.g. 17 * 60 = 1020 (8h)
	workingDays: Set<number>; // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
}

function resolveScheduleSourceObject(scheduleRaw: unknown): object | null {
	if (!scheduleRaw || typeof scheduleRaw !== "object" || Array.isArray(scheduleRaw)) {
		return null;
	}
	const hasDirectFields =
		Reflect.get(scheduleRaw, "workdayStart") !== undefined ||
		Reflect.get(scheduleRaw, "workdayEnd") !== undefined ||
		Reflect.get(scheduleRaw, "workingDays") !== undefined;
	if (hasDirectFields) {
		return scheduleRaw;
	}
	const nested = Reflect.get(scheduleRaw, "scheduleDefaults");
	if (nested && typeof nested === "object" && !Array.isArray(nested)) {
		return nested;
	}
	return null;
}

/**
 * Проверяет, задан ли в профиле клиники явный график работы (`workdayStart`/`workdayEnd`/`workingDays`
 * напрямую или внутри `scheduleDefaults`).
 */
export function hasExplicitClinicScheduleWorkHours(scheduleRaw: unknown): boolean {
	const src = resolveScheduleSourceObject(scheduleRaw);
	if (!src) return false;
	const workdayStart = Reflect.get(src, "workdayStart");
	const workdayEnd = Reflect.get(src, "workdayEnd");
	const workingDaysRaw = Reflect.get(src, "workingDays");
	return (
		typeof workdayStart === "string" ||
		typeof workdayEnd === "string" ||
		(Array.isArray(workingDaysRaw) && workingDaysRaw.length > 0)
	);
}

/**
 * [ANL-04] Разбор реального расписания клиники из organizations.clinicSchedule.
 * При отсутствии явного графика возвращает нейтральные 0/пустое расписание (без догмы Пн–Пт 09:00–17:00).
 */
export function resolveClinicScheduleWorkHours(scheduleRaw: unknown): ClinicWorkingHoursSpec {
	const emptySpec: ClinicWorkingHoursSpec = {
		workdayStartMinutes: 0,
		workdayEndMinutes: 0,
		workingDays: new Set<number>(),
	};

	const src = resolveScheduleSourceObject(scheduleRaw);
	if (!src) {
		return emptySpec;
	}

	let startMins: number | null = null;
	let endMins: number | null = null;
	let days = new Set<number>();

	const workdayStart = Reflect.get(src, "workdayStart");
	if (typeof workdayStart === "string") {
		const parts = workdayStart.split(":");
		const hStr = parts[0];
		const mStr = parts[1];
		if (hStr !== undefined && mStr !== undefined) {
			const h = Number(hStr);
			const m = Number(mStr);
			if (Number.isFinite(h) && Number.isFinite(m) && h >= 0 && h <= 23 && m >= 0 && m <= 59) {
				startMins = h * 60 + m;
			}
		}
	}
	const workdayEnd = Reflect.get(src, "workdayEnd");
	if (typeof workdayEnd === "string") {
		const parts = workdayEnd.split(":");
		const hStr = parts[0];
		const mStr = parts[1];
		if (hStr !== undefined && mStr !== undefined) {
			const h = Number(hStr);
			const m = Number(mStr);
			if (Number.isFinite(h) && Number.isFinite(m) && h >= 0 && h <= 24 && m >= 0 && m <= 59) {
				endMins = h * 60 + m;
			}
		}
	}

	const workingDaysRaw = Reflect.get(src, "workingDays");
	if (Array.isArray(workingDaysRaw) && workingDaysRaw.length > 0) {
		const validDays = workingDaysRaw
			.map(Number)
			.filter((d) => !isNaN(d) && d >= 0 && d <= 6);
		if (validDays.length > 0) {
			days = new Set(validDays);
		}
	}

	if (startMins === null || endMins === null || endMins <= startMins || days.size === 0) {
		return emptySpec;
	}

	return {
		workdayStartMinutes: startMins,
		workdayEndMinutes: endMins,
		workingDays: days,
	};
}

/**
 * [ANL-04] Честный расчет доступных рабочих минут клиники в периоде
 * в часовом поясе клиники (без привязки к поясу сервера и без жёсткого дефолта 40 ч/нед).
 */
export function calculateWorkingMinutesInPeriod(
	startDate: Date,
	endDate: Date = new Date(),
	scheduleSpec?: ClinicWorkingHoursSpec | number,
	timeZone?: string | null,
): { workingDays: number; availableMinutesPerChair: number } {
	const resolvedTz = timeZone?.trim() || DEFAULT_CLINIC_TIME_ZONE;
	const startParts = extractLocalCalendarParts(startDate, resolvedTz);
	const endParts = extractLocalCalendarParts(endDate, resolvedTz);

	let spec: ClinicWorkingHoursSpec;
	if (typeof scheduleSpec === "object" && scheduleSpec !== null) {
		spec = scheduleSpec;
	} else if (typeof scheduleSpec === "number" && Number.isFinite(scheduleSpec) && scheduleSpec > 0) {
		spec = {
			workdayStartMinutes: 9 * 60,
			workdayEndMinutes: 9 * 60 + scheduleSpec * 60,
			workingDays: new Set([1, 2, 3, 4, 5, 6]),
		};
	} else {
		return { workingDays: 0, availableMinutesPerChair: 0 };
	}

	const dailyMinutes = spec.workdayEndMinutes - spec.workdayStartMinutes;
	if (dailyMinutes <= 0 || spec.workingDays.size === 0) {
		return { workingDays: 0, availableMinutesPerChair: 0 };
	}
	let workingDays = 0;
	const cursorUtc = new Date(Date.UTC(startParts.year, startParts.month - 1, startParts.day));
	const endUtc = new Date(Date.UTC(endParts.year, endParts.month - 1, endParts.day));
	while (cursorUtc.getTime() <= endUtc.getTime()) {
		const dayOfWeek = cursorUtc.getUTCDay(); // 0 = Sunday
		if (spec.workingDays.has(dayOfWeek)) {
			workingDays++;
		}
		cursorUtc.setUTCDate(cursorUtc.getUTCDate() + 1);
	}
	const availableMinutesPerChair = workingDays * dailyMinutes;
	return { workingDays, availableMinutesPerChair };
}

/**
 * [ANL-01 / Мандат 8bm] Честный расчет плановой выручки клиники за период.
 * Без явно заданного плана выручки или целевой ставки часа возвращает null (без жёстких 3 500 ₽/ч).
 */
export function resolveExecutiveRevenuePlanKopecks(params: {
	readonly clinicScheduleRaw: unknown;
	readonly totalAvailableMinutes: number;
	readonly daysCount: number;
	readonly execPeriod: ExecutivePeriod;
	readonly referenceDate?: Date | undefined;
	readonly timeZone?: string | null | undefined;
}): number | null {
	const rawObj =
		params.clinicScheduleRaw && typeof params.clinicScheduleRaw === "object"
			? params.clinicScheduleRaw
			: null;

	const rawRevenuePlanKopecks = rawObj ? Reflect.get(rawObj, "revenuePlanKopecks") : undefined;
	const rawRevenuePlanRub = rawObj ? Reflect.get(rawObj, "revenuePlanRub") : undefined;
	const explicitPlanKopecks =
		typeof rawRevenuePlanKopecks === "number" && Number.isFinite(rawRevenuePlanKopecks) && rawRevenuePlanKopecks > 0
			? rawRevenuePlanKopecks
			: typeof rawRevenuePlanRub === "number" && Number.isFinite(rawRevenuePlanRub) && rawRevenuePlanRub > 0
				? rublesToKopecks(rawRevenuePlanRub)
				: null;

	if (explicitPlanKopecks !== null) {
		const refTz = params.timeZone?.trim() || DEFAULT_CLINIC_TIME_ZONE;
		const refParts = extractLocalCalendarParts(params.referenceDate ?? new Date(), refTz);
		const monthDays =
			params.execPeriod === "yesterday"
				? daysInLocalMonth(
						extractLocalCalendarParts(new Date((params.referenceDate ?? new Date()).getTime() - 86_400_000), refTz).year,
						extractLocalCalendarParts(new Date((params.referenceDate ?? new Date()).getTime() - 86_400_000), refTz).month,
					)
				: daysInLocalMonth(refParts.year, refParts.month);
		switch (params.execPeriod) {
			case "month":
				return Math.round(explicitPlanKopecks);
			case "quarter":
				return Math.round(explicitPlanKopecks * 3);
			case "year":
				return Math.round(explicitPlanKopecks * 12);
			case "week":
				return Math.round((explicitPlanKopecks * 7) / monthDays);
			case "day":
			case "yesterday":
				return Math.round(explicitPlanKopecks / monthDays);
			case "custom":
			default:
				return Math.round((explicitPlanKopecks * Math.max(1, params.daysCount)) / monthDays);
		}
	}

	const rawHourlyKopecks = rawObj ? Reflect.get(rawObj, "targetHourlyRevenueKopecks") : undefined;
	const rawHourlyRub = rawObj ? Reflect.get(rawObj, "targetHourlyRevenueRub") : undefined;
	const hourlyTargetKopecks =
		typeof rawHourlyKopecks === "number" && Number.isFinite(rawHourlyKopecks) && rawHourlyKopecks > 0
			? rawHourlyKopecks
			: typeof rawHourlyRub === "number" && Number.isFinite(rawHourlyRub) && rawHourlyRub > 0
				? rublesToKopecks(rawHourlyRub)
				: null;

	if (hourlyTargetKopecks === null || params.totalAvailableMinutes <= 0) {
		return null;
	}

	const availableHours = params.totalAvailableMinutes / 60;
	return Math.round(availableHours * hourlyTargetKopecks);
}
