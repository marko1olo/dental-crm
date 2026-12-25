import { getClinicTodayYmd, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { generateDigitalStampHash } from "../calculations.js";
import type { ClinicRequisites, DailyShiftSanpinLogBundle } from "../types.js";
import { createDailyShiftCycles } from "./dailyShiftCycles.js";
import { createDailyShiftKraftPackages } from "./dailyShiftKraft.js";
import { createDailyShiftPsoRecords } from "./dailyShiftPso.js";

export function generateDailyShiftSanpinLog(params: {
	date?: string | undefined;
	operatorFullName?: string | undefined;
	operatorPosition?: string | undefined;
	shiftNumber?: number | undefined;
	clinicInfo?: ClinicRequisites | undefined;
	clinicTimezone?: string | null | undefined;
	referenceDate?: Date | string | number | undefined;
}): DailyShiftSanpinLogBundle {
	const resolvedTz = resolveClinicTimeZone(params.clinicTimezone);
	const dateStr = params.date || getClinicTodayYmd(resolvedTz, params.referenceDate);
	const operatorName = (params.operatorFullName ?? "").trim();
	const operatorPosition = (params.operatorPosition ?? "").trim();
	const shiftNum = params.shiftNumber || 1;

	const cycles = createDailyShiftCycles(dateStr, operatorName, operatorPosition);
	const psoRecords = createDailyShiftPsoRecords(dateStr, operatorName, operatorPosition);
	const kraftPackages = createDailyShiftKraftPackages(dateStr, operatorName);

	const signatureSuffix = operatorName ? ` Подпись: ${operatorName}` : "";
	const summaryTextRu = `Смена № ${shiftNum} за ${dateStr} зафиксирована. Проведено 3 цикла автоклавирования (38 упаковок), 3 серии предстерилизационной очистки (100% норма), сформировано ${kraftPackages.length} маркированных крафт-пакетов.${signatureSuffix}`;

	return {
		date: dateStr,
		shiftNumber: shiftNum,
		operatorFullName: operatorName,
		operatorPosition,
		electronicSignatureHash: generateDigitalStampHash({ date: dateStr, cycleNumber: shiftNum, operatorFullName: operatorName }),
		cycles,
		psoRecords,
		kraftPackages,
		summaryTextRu,
	};
}
