import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("birthDateAge");

/**
 * Pure calendar-date age helpers shared across patient recall and communications audience logic.
 * Avoids floating-point 365.25-day approximations and UTC drift near midnight across clinic time zones.
 */

export function calendarPartsInTimeZone(
	timeZone: string | null | undefined,
	at: Date,
): { year: number; month: number; day: number } {
	if (timeZone) {
		try {
			const parts = new Map(
				new Intl.DateTimeFormat("en-CA", {
					timeZone,
					year: "numeric",
					month: "2-digit",
					day: "2-digit",
				})
					.formatToParts(at)
					.map((part) => [part.type, part.value]),
			);
			const year = Number(parts.get("year"));
			const month = Number(parts.get("month"));
			const day = Number(parts.get("day"));
			if (
				Number.isFinite(year) &&
				Number.isFinite(month) &&
				Number.isFinite(day)
			) {
				return { year, month: month - 1, day };
			}
		} catch (err: unknown) {
			logger.debug(
				{ err: safeLogError(err), timeZone },
				"[birthDateAge] Invalid IANA timezone; falling back to UTC calendar components",
			);
		}
	}
	return {
		year: at.getUTCFullYear(),
		month: at.getUTCMonth(),
		day: at.getUTCDate(),
	};
}

/**
 * Full calendar years since `birthDate` (`YYYY-MM-DD` or ISO timestamp) as of `now` in `timeZone`.
 */
export function ageFromBirthDate(
	birthDate: string | null | undefined,
	now: Date,
	timeZone?: string | null | undefined,
): number | null {
	if (!birthDate) return null;
	const dateMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(birthDate.trim());
	let birthYear: number;
	let birthMonth: number;
	let birthDay: number;
	if (dateMatch) {
		birthYear = Number(dateMatch[1]);
		birthMonth = Number(dateMatch[2]) - 1;
		birthDay = Number(dateMatch[3]);
		const probe = new Date(Date.UTC(birthYear, birthMonth, birthDay));
		if (
			probe.getUTCFullYear() !== birthYear ||
			probe.getUTCMonth() !== birthMonth ||
			probe.getUTCDate() !== birthDay
		) {
			return null;
		}
	} else {
		const parsed = new Date(birthDate);
		if (Number.isNaN(parsed.getTime())) return null;
		birthYear = parsed.getUTCFullYear();
		birthMonth = parsed.getUTCMonth();
		birthDay = parsed.getUTCDate();
	}

	const today = calendarPartsInTimeZone(timeZone, now);
	let age = today.year - birthYear;
	const monthDelta = today.month - birthMonth;
	if (monthDelta < 0 || (monthDelta === 0 && today.day < birthDay)) {
		age -= 1;
	}
	return age >= 0 && age < 130 ? age : null;
}
