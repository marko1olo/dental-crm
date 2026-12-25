import { shiftCalendarDay } from "@dental/shared";
import { resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import {
	AUTOCLAVE_REGIME_PRESETS,
	RUSSIAN_DAYS_OF_WEEK,
	STATUTORY_CLINIC_CABINETS,
	calculatePeriodDateRange,
	resolveAutoclaveRegime,
} from "./retroactiveDisinfectionMatcher.js";
import {
	buildRetroactiveOffDay,
	buildRetroactiveWorkDay,
} from "./retroactiveSingleDayBuilder.js";
import type {
	RetroactiveDayRecord,
	RetroactiveGenerationOptions,
} from "./types.js";

export {
	calculateAutoclaveCycles,
	calculateEstimatedTrays,
	calculatePsoSampleSize,
	calculateRetroactiveBatchStats,
} from "./retroactiveDayCalculators.js";

export function generateRetroactiveSanpinDays(
	options: RetroactiveGenerationOptions,
	referenceDateStr?: string,
): RetroactiveDayRecord[] {
	const resolvedTz = resolveClinicTimeZone(options.clinicTimezone);
	const { startDate, endDate } = calculatePeriodDateRange(
		options.preset,
		options.startDate,
		options.endDate,
		referenceDateStr,
		resolvedTz,
	);

	const regime = resolveAutoclaveRegime(options.autoclaveRegimeId);

	const selectedCabinets = STATUTORY_CLINIC_CABINETS.filter((c) =>
		options.selectedCabinets.includes(c.id),
	);
	const activeCabinetsList =
		selectedCabinets.length > 0
			? selectedCabinets.map((c) => c.shortName).join(", ")
			: "Все кабинеты (1, 2, 3, ЦСО)";

	const activeCabCount = Math.max(1, selectedCabinets.length);
	const visitsPerCab = options.averageVisitsPerCabinetDay ?? 6;
	const days: RetroactiveDayRecord[] = [];
	let currentYmd = startDate;
	let safetyCounter = 0;

	while (currentYmd <= endDate && safetyCounter < 400) {
		safetyCounter += 1;
		const currentNoonUtc = new Date(`${currentYmd}T12:00:00Z`);
		const dayOfWeekIndex = currentNoonUtc.getUTCDay();
		const dayOfWeekRu = RUSSIAN_DAYS_OF_WEEK[dayOfWeekIndex] || "Будни";
		const isSunday = dayOfWeekIndex === 0;
		const isWorkingDay = options.excludeSundays ? !isSunday : true;

		if (!isWorkingDay) {
			days.push(buildRetroactiveOffDay(currentYmd, dayOfWeekRu, options.dutyNurseFullName, regime.indicatorNameRu));
		} else {
			days.push(buildRetroactiveWorkDay(
				currentYmd,
				dayOfWeekRu,
				currentNoonUtc,
				dayOfWeekIndex,
				activeCabCount,
				activeCabinetsList,
				visitsPerCab,
				regime,
				options,
			));
		}

		currentYmd = shiftCalendarDay(currentYmd, 1);
	}

	return days;
}
