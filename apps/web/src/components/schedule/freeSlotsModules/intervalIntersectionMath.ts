/**
 * intervalIntersectionMath.ts — Mathematical helpers for schedule intervals and working hours.
 */

import type { ClinicWorkingHoursWindow } from "./freeSlotsTypes";
import { isPlainRecord } from "../../../utils/typeGuards";

export function clockToHour(value: unknown): number | null {
	const match = /^(\d{1,2}):(\d{2})$/.exec(
		typeof value === "string" ? value.trim() : "",
	);
	if (!match) return null;
	const hour = Number(match[1]);
	return Number.isFinite(hour) && hour >= 0 && hour <= 23 ? hour : null;
}

export function getTimeOfDayCategory(hour: number): "morning" | "day" | "evening" {
	if (hour < 12) return "morning";
	if (hour < 16) return "day";
	return "evening";
}

export function formatRussianDayHeader(dateStr: string): { dateFormatted: string; dayOfWeek: string } {
	const dateObj = new Date(`${dateStr}T12:00:00Z`);
	const formatted = dateObj.toLocaleDateString("ru-RU", {
		day: "numeric",
		month: "short",
		weekday: "short",
	});
	const parts = formatted.split(",");
	return {
		dateFormatted: formatted,
		dayOfWeek: parts[0]?.trim() || "",
	};
}

/**
 * Honest clinic working window derived from live settings and doctor profile.
 */
export function deriveClinicWorkingHours(
	dashboard: unknown,
	doctorId?: string | null | undefined,
): ClinicWorkingHoursWindow {
	const settings = isPlainRecord(dashboard) && isPlainRecord(dashboard.clinicSettings)
		? dashboard.clinicSettings
		: null;
	const profile = settings && isPlainRecord(settings.profile) ? settings.profile : null;
	const scheduleDefaults =
		profile && isPlainRecord(profile.scheduleDefaults) ? profile.scheduleDefaults : null;

	const parsedStart = clockToHour(scheduleDefaults?.workdayStart);
	const parsedEnd = clockToHour(scheduleDefaults?.workdayEnd);
	const clinicStartHour = parsedStart ?? 9;
	const clinicEndHour = parsedEnd && parsedEnd > clinicStartHour ? parsedEnd : 20;

	const result: ClinicWorkingHoursWindow = { clinicStartHour, clinicEndHour };
	const rawWorkingDays = scheduleDefaults?.workingDays;
	if (Array.isArray(rawWorkingDays) && rawWorkingDays.length > 0) {
		const validDays = rawWorkingDays.filter((d): d is number => typeof d === "number");
		if (validDays.length > 0) {
			result.workingDays = validDays;
		}
	}

	if (!doctorId) return result;

	const staff = settings && Array.isArray(settings.staff) ? settings.staff : null;
	const doctor = staff?.find((member) => isPlainRecord(member) && member.id === doctorId);
	const doctorSchedule = isPlainRecord(doctor) && Array.isArray(doctor.workingHours)
		? doctor.workingHours
		: null;
	if (!doctorSchedule || doctorSchedule.length === 0) {
		return result;
	}

	const perDay: Record<number, { startHour: number; endHour: number }> = {};
	for (const day of doctorSchedule) {
		if (!isPlainRecord(day) || day.enabled === false) continue;
		const weekday = day.weekday;
		const dayStart = clockToHour(day.start);
		const dayEnd = clockToHour(day.end);
		if (
			typeof weekday !== "number" ||
			!Number.isInteger(weekday) ||
			weekday < 0 ||
			weekday > 6 ||
			dayStart === null ||
			dayEnd === null ||
			dayEnd <= dayStart
		) {
			continue;
		}
		perDay[weekday] = {
			startHour: Math.max(dayStart, clinicStartHour),
			endHour: Math.min(dayEnd, clinicEndHour),
		};
	}

	result.perDayWorkingHours = perDay;
	const configuredDays = Object.keys(perDay).map(Number);
	if (result.workingDays) {
		result.workingDays = result.workingDays.filter((d) => perDay[d] !== undefined);
	} else {
		result.workingDays = configuredDays;
	}
	return result;
}
