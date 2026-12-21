import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import type { DisinfectionRoomType, GeneralCleaningScheduleStatus } from "./disinfectionTypes";

function resolveCleaningTz(clinicTimezone?: string | null): string {
	const candidate = clinicTimezone?.trim();
	return candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
}

function addCalendarDaysYmd(ymd: string, days: number): string {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
	if (!match) return ymd;
	const year = Number.parseInt(match[1] ?? "", 10);
	const month = Number.parseInt(match[2] ?? "", 10);
	const day = Number.parseInt(match[3] ?? "", 10);
	return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function parseCleaningCalendarYmd(raw: string, clinicTimezone?: string | null): string | null {
	const trimmed = raw.trim();
	if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
	const parsed = new Date(trimmed);
	if (Number.isNaN(parsed.getTime())) return null;
	return getClinicTodayYmd(resolveCleaningTz(clinicTimezone), parsed);
}

export function calculateNextGeneralCleaningDate(
	lastCleaningDateStr: string,
	clinicTimezone?: string | null,
	referenceDate?: Date | string | number,
): string {
	const parsedYmd = parseCleaningCalendarYmd(lastCleaningDateStr, clinicTimezone);
	const baseYmd =
		parsedYmd ?? getClinicTodayYmd(resolveCleaningTz(clinicTimezone), referenceDate);
	return addCalendarDaysYmd(baseYmd, 7);
}

export function validateGeneralCleaningSchedule(
	lastCleaningDateStr: string,
	roomName: string = "Хирургический кабинет № 1",
	roomType: DisinfectionRoomType = "surgical",
	checkDateStr?: string,
	clinicTimezone?: string | null,
	referenceDate?: Date | string | number,
): GeneralCleaningScheduleStatus {
	const resolvedTz = resolveCleaningTz(clinicTimezone);
	const effectiveCheckStr = checkDateStr ?? getClinicTodayYmd(resolvedTz, referenceDate);
	const lastYmd = parseCleaningCalendarYmd(lastCleaningDateStr, resolvedTz);
	const checkYmd = parseCleaningCalendarYmd(effectiveCheckStr, resolvedTz);
	const lastDate = lastYmd ? new Date(`${lastYmd}T00:00:00Z`) : new Date(Number.NaN);
	const checkDate = checkYmd ? new Date(`${checkYmd}T00:00:00Z`) : new Date(Number.NaN);

	if (Number.isNaN(lastDate.getTime()) || Number.isNaN(checkDate.getTime())) {
		return {
			roomName,
			roomType,
			lastCleaningDate: lastCleaningDateStr,
			nextPlannedDate: calculateNextGeneralCleaningDate(lastCleaningDateStr, resolvedTz, referenceDate),
			daysElapsed: 0,
			daysRemaining: 7,
			isOverdue: false,
			status: "optimal",
			statusMessageRu: "Некорректная дата уборки",
		};
	}

	const diffMs = checkDate.getTime() - lastDate.getTime();
	const daysElapsed = Math.floor(diffMs / (24 * 60 * 60 * 1000));
	const daysRemaining = 7 - daysElapsed;
	const nextPlannedDate = calculateNextGeneralCleaningDate(lastCleaningDateStr, resolvedTz, referenceDate);

	if (daysElapsed > 7) {
		const overdueDays = daysElapsed - 7;
		return {
			roomName,
			roomType,
			lastCleaningDate: lastCleaningDateStr,
			nextPlannedDate,
			daysElapsed,
			daysRemaining,
			isOverdue: true,
			status: "overdue",
			statusMessageRu: `ВНИМАНИЕ! Просрочена генеральная уборка на ${overdueDays} дн.! (СанПиН 3.3686-21 требует проведение генеральной уборки не реже 1 раза в 7 дней).`,
		};
	}

	if (daysRemaining <= 1) {
		return {
			roomName,
			roomType,
			lastCleaningDate: lastCleaningDateStr,
			nextPlannedDate,
			daysElapsed,
			daysRemaining,
			isOverdue: false,
			status: "approaching_limit",
			statusMessageRu: `Срок проведения генеральной уборки наступает ${daysRemaining === 0 ? "СЕГОДНЯ" : "ЗАВТРА"}. Интервал: 7 дней.`,
		};
	}

	return {
		roomName,
		roomType,
		lastCleaningDate: lastCleaningDateStr,
		nextPlannedDate,
		daysElapsed,
		daysRemaining,
		isOverdue: false,
		status: "optimal",
		statusMessageRu: `График генеральных уборок в норме (до следующей уборки ${daysRemaining} дн.).`,
	};
}
