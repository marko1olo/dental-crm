/**
 * rfPublicHolidays.ts — Производственный календарь РФ в часовом поясе клиники (clinics.timezone).
 * Используется RevenueDispatchGate и Gap-Filler для подавления/переноса несрочных
 * маркетинговых и проактивных касаний в праздничные дни.
 */

const RF_FIXED_HOLIDAY_MONTH_DAYS = new Set<string>([
	"01-01",
	"01-02",
	"01-03",
	"01-04",
	"01-05",
	"01-06",
	"01-07",
	"01-08",
	"02-23",
	"03-08",
	"05-01",
	"05-09",
	"06-12",
	"11-04",
]);

export function formatDateKeyInTimeZone(
	date: Date,
	timeZone: string,
): string {
	try {
		return new Intl.DateTimeFormat("en-CA", {
			timeZone,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
		}).format(date);
	} catch {
		return new Intl.DateTimeFormat("en-CA", {
			timeZone: "UTC",
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
		}).format(date);
	}
}

export function isRfPublicHolidayInTz(date: Date, timeZone: string): boolean {
	const ymd = formatDateKeyInTimeZone(date, timeZone);
	const monthDay = ymd.slice(5, 10);
	return RF_FIXED_HOLIDAY_MONTH_DAYS.has(monthDay);
}

/**
 * Сдвигает дату на ближайший непраздничный день в часовом поясе клиники
 * (по умолчанию 10:00 локального времени).
 */
export function nextNonHolidayMorningInTz(
	from: Date,
	timeZone: string,
	morningHour = 10,
): Date {
	const candidate = new Date(from.getTime());
	for (let dayOffset = 0; dayOffset < 14; dayOffset += 1) {
		const probe = new Date(candidate.getTime() + dayOffset * 24 * 60 * 60 * 1000);
		if (!isRfPublicHolidayInTz(probe, timeZone)) {
			// Вычисляем смещение между UTC и целевым TZ в этой точке
			const parts = new Intl.DateTimeFormat("en-GB", {
				timeZone,
				hour: "2-digit",
				minute: "2-digit",
				hour12: false,
			}).formatToParts(probe);
			const localHour = Number.parseInt(
				parts.find((p) => p.type === "hour")?.value ?? "0",
				10,
			);
			const localMinute = Number.parseInt(
				parts.find((p) => p.type === "minute")?.value ?? "0",
				10,
			);
			const targetMinutes = morningHour * 60;
			const currentMinutes = (localHour % 24) * 60 + localMinute;
			const deltaMinutes =
				dayOffset === 0 && currentMinutes < targetMinutes
					? targetMinutes - currentMinutes
					: dayOffset === 0
						? 24 * 60 + targetMinutes - currentMinutes
						: targetMinutes - currentMinutes;
			const adjusted = new Date(probe.getTime() + deltaMinutes * 60_000);
			if (!isRfPublicHolidayInTz(adjusted, timeZone)) {
				return adjusted;
			}
		}
	}
	return new Date(from.getTime() + 24 * 60 * 60 * 1000);
}
