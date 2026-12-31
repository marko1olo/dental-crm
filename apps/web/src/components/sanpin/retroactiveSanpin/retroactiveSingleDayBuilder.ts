import {
	calculateAutoclaveCycles,
	calculateEstimatedTrays,
} from "./retroactiveDayCalculators.js";
import type {
	AutoclaveRegimeConfig,
	RetroactiveDayRecord,
	RetroactiveGenerationOptions,
} from "./types.js";

export { buildRetroactiveOffDay } from "./retroactiveOffDayBuilder.js";

export function buildRetroactiveWorkDay(
	dateStr: string,
	dayOfWeekRu: string,
	_current: Date,
	dayOfWeekIndex: number,
	activeCabCount: number,
	activeCabinetsList: string,
	visitsPerCab: number,
	regime: AutoclaveRegimeConfig,
	options: RetroactiveGenerationOptions,
): RetroactiveDayRecord {
	const isSaturday = dayOfWeekIndex === 6;
	const dayVisits = isSaturday
		? Math.round(activeCabCount * visitsPerCab * 0.7)
		: activeCabCount * visitsPerCab;

	const traysCount = calculateEstimatedTrays(dayVisits);
	const cyclesCount = calculateAutoclaveCycles(traysCount);

	return {
		id: `AUTOCLAVE-BATCH-${dateStr}`,
		date: dateStr,
		dayOfWeekRu,
		isWorkingDay: true,
		cabinetsCount: activeCabCount,
		cabinetsListRu: activeCabinetsList,
		visitsCount: dayVisits,
		traysProcessedCount: traysCount,
		psoBatchCount: 0,
		psoSampleCount: 0,
		psoSampleRequirementRu: "",
		isAzopyramNegative: false,
		isPhenolphthaleinNegative: false,
		isPsoApproved: false,
		psoDetergent: "",
		autoclaveCyclesCount: cyclesCount,
		autoclaveRegimeTitle: options.sterilizerModelName.trim()
			? `${regime.nameRu} (${options.sterilizerModelName.trim()})`
			: regime.nameRu,
		autoclaveTemperature: regime.temperatureCelsius,
		autoclavePressure: regime.pressureBar,
		autoclaveDuration: regime.durationMinutes,
		points5Passed: false,
		indicatorTradeName: regime.indicatorNameRu,
		recirculatorOperatingHours: 0,
		isGeneralCleaningDay: false,
		cleaningTypeRu: "",
		cleaningDisinfectant: "",
		cabinetsReadinessStatus: "not_conducted",
		cabinetsReadinessMessageRu: "",
		wasteClassBWeightKg: 0,
		wasteClassAWeightKg: 0,
		refrigeratorTempMorning: 0,
		refrigeratorTempEvening: 0,
		roomTempMorning: 0,
		roomHumidityMorning: 0,
		sanpinCompliance100: false,
		nurseFullName: options.dutyNurseFullName.trim(),
		electronicStampHash: "",
		isSavedToDb: false,
		notes: "Черновик циклов автоклавирования за смену — проверьте перед сохранением.",
	};
}
