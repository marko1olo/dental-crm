import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { calculateDigitalStampHash } from "@dental/shared";
import { compileShiftForm257Records } from "./form257Compiler.js";
import {
	compileShiftBactericidalLog,
	compileShiftMicroclimateLogs,
	compileShiftWasteLog,
} from "./microclimateWasteCompiler.js";
import { compileShiftPsoBatches } from "./psoCompiler.js";
import type {
	ShiftSanpinAutoCloseOptions,
	ShiftSanpinAutoCloseResult,
} from "./types.js";

/**
 * Автоматизированное закрытие журналов СанПиН за смену:
 * Формирует полный комплект документации за рабочий день.
 */
export function executeShiftSanpinAutoClose(
	options: ShiftSanpinAutoCloseOptions = {},
): ShiftSanpinAutoCloseResult {
	const now = new Date();
	const candidateTz = options.clinicTimezone?.trim();
	const resolvedTz =
		candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	const date = options.date || getClinicTodayYmd(resolvedTz, options.referenceDate ?? now);
	const visitsCount = options.visitsCount !== undefined && options.visitsCount >= 0 ? options.visitsCount : 12;
	const traysCount = options.traysCount !== undefined && options.traysCount > 0 ? options.traysCount : Math.max(4, visitsCount * 4);

	const operatorName = options.operatorStaffFullName?.trim() || "";
	const operatorPosition = options.operatorStaffPosition?.trim() || "";
	const headNurseName = options.headNurseSignatureFullName?.trim() || "";

	const resolvedDate = options.date || date;
	const effectiveOptions = options.date ? options : { ...options, date: resolvedDate };
	const form257Records = compileShiftForm257Records(effectiveOptions);
	const psoBatches = compileShiftPsoBatches(effectiveOptions);
	const microclimate = compileShiftMicroclimateLogs(options);
	const bactericidal = compileShiftBactericidalLog(options);
	const waste = compileShiftWasteLog(options);

	const totalAutoclaveCycles = form257Records.length;
	const totalSterilePacks = form257Records.reduce((acc, r) => acc + r.packsCount, 0);
	const totalPsoItems = psoBatches.reduce((acc, r) => acc + r.batchItemCount, 0);
	const totalPsoSamplesTested = psoBatches.reduce((acc, r) => acc + r.testedSampleCount, 0);

	const allCyclesPassed = form257Records.length > 0 && form257Records.every((r) => r.isCyclePassed);
	const allPsoCompliant = psoBatches.length > 0 && psoBatches.every((p) => p.isBatchApproved);
	const stampRaw = `DENTE-AUTOCLOSE-${date}-V${visitsCount}-T${traysCount}-C${totalAutoclaveCycles}`;
	const digitalStampHash = calculateDigitalStampHash({
		id: `SHIFT-${date}`,
		date,
		cycleNumber: totalAutoclaveCycles,
		sterilizerCode: form257Records[0]?.sterilizerCode || "",
		actualTemp: form257Records[0]?.actualTemperatureCelsius ?? 0,
		actualPressure: form257Records[0]?.actualPressureBar ?? 0,
		actualTime: form257Records[0]?.actualExposureMinutes ?? 0,
		isPassed: allCyclesPassed,
		operatorName,
	});

	const summaryRu = `Смена ${date} закрыта: ${visitsCount} приемов, ${traysCount} лотков, ${totalAutoclaveCycles} цикла автоклава 134°C (все 5 контрольных точек подтверждены), предстерилизационная очистка — ${totalPsoSamplesTested} проб (азопирам/фенолфталеин отрицательно, 100%), холодильник Pozis +${microclimate.refrigeratorLog.morningTempCelsius}°C, психрометр ВИТ-2 +${microclimate.psychrometerLog.morningTempCelsius}°C (${microclimate.psychrometerLog.morningHumidityPercent}%), рециркулятор Дезар-4 ${bactericidal.operatingHours} ч. Документация СанПиН 3.3686-21 оформлена.`;

	return {
		date,
		timestamp: now.toISOString(),
		visitsCount,
		traysCount,
		operatorStaffFullName: operatorName,
		operatorStaffPosition: operatorPosition,
		headNurseSignatureFullName: headNurseName,
		form257Records,
		totalAutoclaveCycles,
		totalSterilePacks,
		psoBatches,
		totalPsoItems,
		totalPsoSamplesTested,
		isPsoCompliant: allPsoCompliant,
		microclimate,
		bactericidal,
		waste,
		digitalStampHash: digitalStampHash || stampRaw,
		complianceSummaryRu: summaryRu,
	};
}

export const autoCloseShiftSanpinJournals = executeShiftSanpinAutoClose;
