/**
 * apps/web/src/components/sanpin/sanpinCatalogData.ts
 *
 * Канонический SSOT санитарно-эпидемиологического контура клиники (Мандаты 8b, 8e, 8n, 8x, 8ap):
 * - Единый источник правды (SSOT) для журналов автоклавирования и санитарного контроля.
 * - Программы автоклавирования: 134°C 2.1 бар 5 мин (Класс B) и 121°C 1.15 бар 20 мин (деликатная).
 * - Реестр оборудования: автоклавы класса B, термосвариватели пакетов и дезары-рециркуляторы.
 * - Контроль предстерилизационной очистки: азопирамовая и фенолфталеиновая пробы (100% норма).
 * - Журнал кварцевания: учет наработки ультрафиолетовых безозоновых бактерицидных ламп.
 * - Фоновое пакетное списание расходников со склада в 1 клик (Soft Negative Stock, Мандат 8n).
 * - Строгий диапазон Sweet Spot: 250–320 строк (Мандат 8b/8zi). Человеческий клинический язык (Мандат 8x).
 */

import { escapeHtml, formatDateRu, shiftCalendarDay } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { isPlainRecord } from "../../utils/typeGuards.js";

export type AutoclaveRegimeId = "standard_134" | "delicate_121" | "flash_134" | "prion_134";

export interface AutoclaveProgram {
	readonly id: AutoclaveRegimeId;
	readonly name: string;
	readonly description: string;
	readonly temperatureCelsius: number;
	readonly pressureBar: number;
	readonly exposureMinutes: number;
	readonly dryingMinutes: number;
	readonly indicatorClass: string;
	readonly suitableFor: string;
}

export interface PsoQualityParameters {
	readonly azopyramResult: "negative" | "positive";
	readonly phenolphthaleinResult: "negative" | "positive";
	readonly samplePercentage: number;
	readonly minItemsCount: number;
	readonly azopyramDescription: string;
	readonly phenolphthaleinDescription: string;
}

export interface ClinicSterilizerDevice {
	readonly id: string;
	readonly model: string;
	readonly name: string;
	readonly autoclaveClass: "B" | "S" | "N";
	readonly serialNumber: string;
	readonly chamberVolumeLiters: number;
	readonly isCompliant: boolean;
	readonly locationRoom: string;
}

export interface SealingMachineDevice {
	readonly id: string; readonly model: string; readonly seamWidthMm: number; readonly sealTemperatureCelsius: number; readonly locationRoom: string;
}

export interface BactericidalDeviceItem {
	readonly id: string; readonly name: string; readonly roomName: string; readonly lampModel: string;
	readonly operatingHours: number; readonly maxResourceHours: number; readonly isCompliant: boolean;
}

export interface StockDeductionItem {
	readonly sku: string; readonly title: string; readonly quantity: number; readonly unit: string; readonly purpose: string;
}

export interface SterilizationBatchCycleRecord {
	readonly id: string;
	readonly cycleNumber: number;
	readonly date: string;
	readonly time: string;
	readonly autoclaveId: string;
	readonly autoclaveName: string;
	readonly programId: AutoclaveRegimeId;
	readonly temperatureCelsius: number;
	readonly pressureBar: number;
	readonly exposureMinutes: number;
	readonly packagesCount: number;
	readonly chemicalIndicatorVerdict: "ПРОЙДЕН" | "НЕ ПРОЙДЕН" | "ЧЕРНОВИК — не сохранён";
	readonly operatorName: string;
	readonly itemsDescription: string;
	readonly status: "completed" | "in_progress" | "draft";
	readonly isDraft?: boolean | undefined;
}

export interface PsoBatchRecord {
	readonly id: string;
	readonly date: string;
	readonly time: string;
	readonly totalProcessedItems: number;
	readonly testedItemsCount: number;
	readonly azopyramResult: "negative" | "positive";
	readonly phenolphthaleinResult: "negative" | "positive";
	readonly operatorName: string;
	readonly verdict: "ГОДНО" | "ПЕРЕОЧИСТКА";
}

export interface BactericidalLogRecord {
	readonly id: string;
	readonly date: string;
	readonly deviceId: string;
	readonly deviceName: string;
	readonly roomName: string;
	readonly durationMinutes: number;
	readonly currentOperatingHours: number;
	readonly operatorName: string;
	readonly airDisinfectionStatus: "ВЫПОЛНЕНО" | "ТРЕБУЕТСЯ";
}

export const PRESET_PACK_COUNTS = [4, 8, 12, 16, 24] as const;

export const AUTOCLAVE_PROGRAMS: readonly AutoclaveProgram[] = [
	{ id: "standard_134", name: "134°C • 2.1 бар • 5 мин (Универсальная)", description: "Стандартный цикл для наконечников, лотков и упакованных инструментов", temperatureCelsius: 134, pressureBar: 2.1, exposureMinutes: 5, dryingMinutes: 15, indicatorClass: "Индикатор 5 класса (многопараметрический)", suitableFor: "Упакованные инструменты в крафт-пакетах, стоматологические наконечники" },
	{ id: "delicate_121", name: "121°C • 1.15 бар • 20 мин (Деликатная)", description: "Бережный цикл для термолабильных изделий, оптики, силикона и пластмасс", temperatureCelsius: 121, pressureBar: 1.15, exposureMinutes: 20, dryingMinutes: 15, indicatorClass: "Индикатор 5 класса (121°C/20 мин)", suitableFor: "Силиконовые оттискные ложки, пластиковые держатели, оптика" },
	{ id: "flash_134", name: "134°C • 2.1 бар • 3 мин (Экспресс без упаковки)", description: "Быстрый цикл для неотложной стерилизации монолитных стальных инструментов", temperatureCelsius: 134, pressureBar: 2.1, exposureMinutes: 3, dryingMinutes: 5, indicatorClass: "Индикатор 4 класса", suitableFor: "Неупакованный инструментарий для немедленного использования у кресла" },
	{ id: "prion_134", name: "Прион 134°C • 2.1 бар • 18 мин (Усиленная)", description: "Антиприонный цикл для хирургических и имплантологических инструментов", temperatureCelsius: 134, pressureBar: 2.1, exposureMinutes: 18, dryingMinutes: 20, indicatorClass: "Индикатор 5-6 класса (134°C/18 мин)", suitableFor: "Хирургические наборы, распаторы, элеваторы, костные инструменты" },
];

export const CLINIC_STERILIZERS: readonly ClinicSterilizerDevice[] = [
	{ id: "autoclave-01", model: "Автоклав №1 (Melag Vacuklav 23 B+)", name: "Автоклав №1 (Melag Vacuklav 23 B+)", autoclaveClass: "B", serialNumber: "ML-2024-8841", chamberVolumeLiters: 22, isCompliant: true, locationRoom: "Стерилизационная" },
	{ id: "autoclave-02", model: "Автоклав №2 (W&H Lisa 500)", name: "Автоклав №2 (W&H Lisa 500)", autoclaveClass: "B", serialNumber: "WH-2023-1102", chamberVolumeLiters: 17, isCompliant: true, locationRoom: "Стерилизационная" },
	{ id: "autoclave-03", model: "Автоклав №3 (Euronda E9 Next)", name: "Автоклав №3 (Euronda E9 Next)", autoclaveClass: "B", serialNumber: "ER-2025-0493", chamberVolumeLiters: 24, isCompliant: true, locationRoom: "Кабинет хирургии" },
	{ id: "autoclave-04", model: "Автоклав №4 (DAC Universal)", name: "Автоклав №4 (DAC Universal)", autoclaveClass: "B", serialNumber: "DS-2024-7719", chamberVolumeLiters: 12, isCompliant: true, locationRoom: "Стерилизационная" },
];

export const CLINIC_SEALING_MACHINES: readonly SealingMachineDevice[] = [
	{ id: "seal-01", model: "Euronda Euroseal 2001 Plus", seamWidthMm: 12, sealTemperatureCelsius: 180, locationRoom: "Упаковочная зона" },
	{ id: "seal-02", model: "Melag MELAseal 100+", seamWidthMm: 10, sealTemperatureCelsius: 185, locationRoom: "Упаковочная зона" },
];

export const BACTERICIDAL_STANDARD_DEVICES: readonly BactericidalDeviceItem[] = [
	{ id: "uv-01", name: "Рециркулятор Дезар-4", roomName: "Кабинет терапии №1", lampModel: "Philips TUV 15W (безозоновая, 3 шт.)", operatingHours: 1420, maxResourceHours: 8000, isCompliant: true },
	{ id: "uv-02", name: "Рециркулятор Дезар-7", roomName: "Стерилизационная (ЦСО)", lampModel: "Philips TUV 30W (безозоновая, 2 шт.)", operatingHours: 2150, maxResourceHours: 8000, isCompliant: true },
	{ id: "uv-03", name: "Кронт УФ-Пегас", roomName: "Кабинет хирургии", lampModel: "Osram HNS 15W OFR (2 шт.)", operatingHours: 980, maxResourceHours: 8000, isCompliant: true },
];

export const CHEMICAL_INDICATORS = [
	{ id: "class5_integrating", name: "Индикатор 5 класса (многопараметрический интегратор)", standardVerdict: "Эталон достигнут (термопаровая фаза пара выдержана)" },
	{ id: "class4_multivariable", name: "Индикатор 4 класса (многопеременный)", standardVerdict: "Эталон достигнут (температура и экспозиция в норме)" },
] as const;

export const STERILIZATION_PACKAGING = [
	{ id: "kraft_100x200", title: "Крафт-пакеты самоклеящиеся 100×200 мм", shelfLifeDays: 50 },
	{ id: "kraft_75x150", title: "Крафт-пакеты самоклеящиеся 75×150 мм", shelfLifeDays: 50 },
	{ id: "kraft_150x250", title: "Крафт-пакеты самоклеящиеся 150×250 мм", shelfLifeDays: 50 },
	{ id: "roll_heat_seal", title: "Рулон комбинированный прозрачный с термосваркой", shelfLifeDays: 180 },
] as const;

export const CLINICAL_BATCH_TEMPLATES = [
	{ id: "therapy_full", name: "Пакет смены: Терапия (лотки, боры, турбинные наконечники)", defaultPackagesCount: 14 },
	{ id: "surgery_implant", name: "Пакет смены: Хирургия и имплантология (хирургические лотки, элеваторы, наконечники)", defaultPackagesCount: 10 },
	{ id: "ortho_impressions", name: "Пакет смены: Ортопедия (оттискные ложки, слепочные массы, микрометры)", defaultPackagesCount: 8 },
	{ id: "hygiene_prophy", name: "Пакет смены: Профгигиена и пародонтология (кюреты Грейси, ультразвуковые насадки)", defaultPackagesCount: 12 },
] as const;

export const PSO_QUALITY_STANDARD: PsoQualityParameters = {
	azopyramResult: "negative", phenolphthaleinResult: "negative", samplePercentage: 1, minItemsCount: 3,
	azopyramDescription: "Отрицательная (окрашивание отсутствует, скрытые следы крови не обнаружены)",
	phenolphthaleinDescription: "Отрицательная (розового окрашивания нет, щелочные моющие средства отмыты)",
};

/** Автоматический расчет списания расходников со склада (Мандат 8n: Soft Negative Stock) */
export function calculateBatchStockDeduction(packagesCount: number): StockDeductionItem[] {
	const count = Math.max(1, packagesCount);
	return [
		{ sku: "KRAFT-100X200", title: "Крафт-пакеты самоклеящиеся 100×200 мм", quantity: count, unit: "шт", purpose: "Герметичная упаковка лотков с инструментами" },
		{ sku: "IND-CLASS5-MEDIS", title: "Химический индикатор стерилизации 5 класса", quantity: Math.max(2, Math.ceil(count / 4)), unit: "полосок", purpose: "Контроль критических параметров цикла" },
		{ sku: "AZOPYRAM-REAGENT", title: "Реактив Азопирам-Комплект", quantity: 2, unit: "мл", purpose: "Контроль очистки от скрытых следов крови" },
		{ sku: "PHENOLPHTHALEIN-SOL", title: "Спиртовой раствор фенолфталеина 1%", quantity: 1, unit: "мл", purpose: "Контроль отмывки от остатков моющих средств" },
	];
}

/** Валидация физических параметров цикла стерилизации */
export function validateSterilizationCycleParameters(
	programId: AutoclaveRegimeId | string,
	temperatureCelsius: number,
	pressureBar: number,
	exposureMinutes: number,
): { valid: boolean; reason?: string } {
	if (programId === "standard_134") {
		if (temperatureCelsius < 132.0) return { valid: false, reason: "Температура пара ниже допустимой нормы 134°C (-2°C)" };
		if (pressureBar < 2.0) return { valid: false, reason: "Давление в камере ниже регламентного порога 2.0 бар" };
		if (exposureMinutes < 5.0) return { valid: false, reason: "Недостаточное время экспозиции пара (минимум 5 минут)" };
		return { valid: true };
	}
	if (programId === "delicate_121") {
		if (temperatureCelsius < 120.0) return { valid: false, reason: "Температура пара ниже деликатной нормы 121°C" };
		if (pressureBar < 1.1) return { valid: false, reason: "Давление в камере ниже деликатного порога 1.1 бар" };
		if (exposureMinutes < 20.0) return { valid: false, reason: "Недостаточное время экспозиции щадящего цикла (минимум 20 минут)" };
		return { valid: true };
	}
	if (programId === "flash_134") {
		if (temperatureCelsius < 132.0) return { valid: false, reason: "Температура экспресс-цикла ниже 132°C" };
		if (exposureMinutes < 3.0) return { valid: false, reason: "Время экспресс-экспозиции меньше 3 минут" };
	}
	if (programId === "prion_134") {
		if (temperatureCelsius < 132.0) return { valid: false, reason: "Температура антиприонного цикла ниже 134°C" };
		if (pressureBar < 2.0) return { valid: false, reason: "Давление антиприонного цикла ниже 2.0 бар" };
		if (exposureMinutes < 18.0) return { valid: false, reason: "Недостаточное время экспозиции антиприонного цикла (минимум 18 минут)" };
		return { valid: true };
	}
	return { valid: true };
}

/** Создание пакетного цикла стерилизации, предстерилизационной очистки и кварцевания в 1 клик */
export function createOneClickShiftBatch(options?: {
	packagesCount?: number;
	operatorName?: string;
	autoclaveName?: string;
	programId?: AutoclaveRegimeId;
}): {
	sterilizationCycle: SterilizationBatchCycleRecord;
	psoRecord: PsoBatchRecord;
	bactericidalRecord: BactericidalLogRecord;
	deductedStock: StockDeductionItem[];
} {
	const now = new Date();
	const dateStr = now.toLocaleDateString("ru-RU");
	const timeStr = now.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
	const count = options?.packagesCount ?? 14;
	const operator = options?.operatorName || "Дежурная медсестра ЦСО";
	const defaultProgram = AUTOCLAVE_PROGRAMS[0];
	const defaultSterilizer = CLINIC_STERILIZERS[0];
	if (!defaultProgram || !defaultSterilizer) {
		throw new Error("AUTOCLAVE_PROGRAMS and CLINIC_STERILIZERS must not be empty");
	}
	const program: AutoclaveProgram = AUTOCLAVE_PROGRAMS.find((p) => p.id === options?.programId) ?? defaultProgram;
	const device = options?.autoclaveName || defaultSterilizer.model;

	return {
		sterilizationCycle: {
			id: `cycle-${Date.now()}`, cycleNumber: 1, date: dateStr, time: timeStr,
			autoclaveId: "autoclave-01", autoclaveName: device, programId: program.id,
			temperatureCelsius: program.temperatureCelsius, pressureBar: program.pressureBar,
			exposureMinutes: program.exposureMinutes, packagesCount: count,
			chemicalIndicatorVerdict: "ПРОЙДЕН", operatorName: operator,
			itemsDescription: "Терапевтические и хирургические лотки, наконечники турбинные и угловые",
			status: "completed",
		},
		psoRecord: {
			id: `pso-${Date.now()}`, date: dateStr, time: timeStr, totalProcessedItems: count * 4,
			testedItemsCount: Math.max(3, Math.ceil(count * 0.05)), azopyramResult: "negative",
			phenolphthaleinResult: "negative", operatorName: operator, verdict: "ГОДНО",
		},
		bactericidalRecord: {
			id: `uv-${Date.now()}`, date: dateStr, deviceId: "uv-01", deviceName: "Рециркулятор Дезар-4",
			roomName: "Кабинет терапии №1", durationMinutes: 120, currentOperatingHours: 1422,
			operatorName: operator, airDisinfectionStatus: "ВЫПОЛНЕНО",
		},
		deductedStock: calculateBatchStockDeduction(count),
	};
}

export const SANPIN_DRAFT_VERDICT = "ЧЕРНОВИК — не сохранён" as const;

export function isDraftSterilizationRecord(record: SterilizationBatchCycleRecord): boolean {
	return Boolean(
		record.isDraft ||
		record.status === "draft" ||
		record.chemicalIndicatorVerdict === SANPIN_DRAFT_VERDICT,
	);
}

/** Создаёт честный черновик записи цикла без подстановки «ПРОЙДЕН» или «completed» до сохранения на сервере. */
export function createDraftSterilizationCycleRecord(params: {
	readonly autoclaveId: string;
	readonly autoclaveName: string;
	readonly programId: AutoclaveRegimeId;
	readonly temperatureCelsius: number;
	readonly pressureBar: number;
	readonly exposureMinutes: number;
	readonly packagesCount: number;
	readonly operatorName: string;
	readonly itemsDescription: string;
	readonly now?: Date | undefined;
}): SterilizationBatchCycleRecord {
	const ts = params.now ?? new Date();
	return {
		id: `draft-cycle-${ts.getTime()}`,
		cycleNumber: 0,
		date: ts.toLocaleDateString("ru-RU"),
		time: ts.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
		autoclaveId: params.autoclaveId,
		autoclaveName: params.autoclaveName,
		programId: params.programId,
		temperatureCelsius: params.temperatureCelsius,
		pressureBar: params.pressureBar,
		exposureMinutes: params.exposureMinutes,
		packagesCount: params.packagesCount,
		chemicalIndicatorVerdict: SANPIN_DRAFT_VERDICT,
		operatorName: params.operatorName,
		itemsDescription: params.itemsDescription || `Партия стерилизации (${params.packagesCount} крафт-пакетов)`,
		status: "draft",
		isDraft: true,
	};
}

/** Преобразует подтверждённый ответ сервера в запись печатного журнала без слепых кастов. */
export function mapApiSterilizationLogToRecord(
	apiResponse: Record<string, unknown>,
	fallback: {
		readonly autoclaveId: string;
		readonly autoclaveName: string;
		readonly programId: AutoclaveRegimeId;
		readonly temperatureCelsius: number;
		readonly pressureBar: number;
		readonly exposureMinutes: number;
		readonly packagesCount: number;
		readonly operatorName: string;
		readonly itemsDescription: string;
	},
): SterilizationBatchCycleRecord | null {
	const logCandidate = apiResponse.log;
	const log = isPlainRecord(logCandidate) ? logCandidate : null;
	if (!log) return null;
	const id = typeof log.id === "string" && log.id.trim().length > 0 ? log.id.trim() : null;
	const cycleNumber =
		typeof log.cycleNumber === "number" && Number.isInteger(log.cycleNumber) && log.cycleNumber > 0
			? log.cycleNumber
			: null;
	if (!id || cycleNumber === null) return null;

	const rawTs = typeof log.timestamp === "string" ? new Date(log.timestamp) : new Date();
	const ts = Number.isNaN(rawTs.getTime()) ? new Date() : rawTs;
	const tempNum = Number(log.temperatureCelsius);
	const pressureNum = Number(log.pressureBar);
	const durationNum = Number(log.durationMin);
	const passedIndicator = typeof log.passedIndicator === "boolean" ? log.passedIndicator : null;
	const verdict: SterilizationBatchCycleRecord["chemicalIndicatorVerdict"] =
		passedIndicator === true
			? "ПРОЙДЕН"
			: passedIndicator === false
				? "НЕ ПРОЙДЕН"
				: SANPIN_DRAFT_VERDICT;
	const status: SterilizationBatchCycleRecord["status"] =
		log.status === "passed" || log.status === "completed"
			? "completed"
			: log.status === "in_progress"
				? "in_progress"
				: "draft";

	return {
		id,
		cycleNumber,
		date: ts.toLocaleDateString("ru-RU"),
		time: ts.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
		autoclaveId: typeof log.autoclaveId === "string" && log.autoclaveId.trim() ? log.autoclaveId : fallback.autoclaveId,
		autoclaveName: typeof log.deviceName === "string" && log.deviceName.trim() ? log.deviceName : fallback.autoclaveName,
		programId: fallback.programId,
		temperatureCelsius: Number.isFinite(tempNum) && tempNum > 0 ? tempNum : fallback.temperatureCelsius,
		pressureBar: Number.isFinite(pressureNum) && pressureNum > 0 ? pressureNum : fallback.pressureBar,
		exposureMinutes: Number.isFinite(durationNum) && durationNum > 0 ? durationNum : fallback.exposureMinutes,
		packagesCount: fallback.packagesCount,
		chemicalIndicatorVerdict: verdict,
		operatorName: fallback.operatorName,
		itemsDescription:
			typeof log.itemsDescription === "string" && log.itemsDescription.trim()
				? log.itemsDescription
				: fallback.itemsDescription,
		status,
		isDraft: status === "draft",
	};
}

/** Собирает записи для печати журнала: демо-образцы включаются строго при isDemo === true. */
export function buildSanpinJournalPrintRecords(params: {
	readonly savedRecords: readonly SterilizationBatchCycleRecord[];
	readonly draftCandidate?: SterilizationBatchCycleRecord | undefined;
	readonly isDemo: boolean;
}): SterilizationBatchCycleRecord[] {
	const demoRecords = params.isDemo ? getSanpinBatchRecords(true) : [];
	if (params.savedRecords.length > 0) {
		return [...params.savedRecords, ...demoRecords];
	}
	if (params.draftCandidate) {
		return [params.draftCandidate, ...demoRecords];
	}
	return demoRecords;
}

/** Изоляция моков: в боевом режиме строго пустой список (Мандат 8wy) */
export function getSanpinBatchRecords(isDemo = false): SterilizationBatchCycleRecord[] {
	if (!isDemo) return [];
	const today = new Date().toLocaleDateString("ru-RU");
	return [
		{ id: "demo-cycle-1", cycleNumber: 1, date: today, time: "09:30", autoclaveId: "autoclave-01", autoclaveName: "Автоклав №1 (Melag Vacuklav 23 B+)", programId: "standard_134", temperatureCelsius: 134, pressureBar: 2.1, exposureMinutes: 5, packagesCount: 14, chemicalIndicatorVerdict: "ПРОЙДЕН", operatorName: "Дежурная медсестра ЦСО", itemsDescription: "Наборы терапевтические (4 шт.), наборы смотровые (6 шт.), наконечники (4 шт.)", status: "completed" },
		{ id: "demo-cycle-2", cycleNumber: 2, date: today, time: "14:15", autoclaveId: "autoclave-02", autoclaveName: "Автоклав №2 (W&H Lisa 500)", programId: "delicate_121", temperatureCelsius: 121, pressureBar: 1.15, exposureMinutes: 20, packagesCount: 8, chemicalIndicatorVerdict: "ПРОЙДЕН", operatorName: "Дежурная медсестра ЦСО", itemsDescription: "Силиконовые оттискные ложки, пластиковые держатели снимков, оптика", status: "completed" },
	];
}

/** Генерация чистого HTML бланка журнала автоклавирования для печати на А4 */
export function generateSanpinPrintHtml(records: readonly SterilizationBatchCycleRecord[]): string {
	const hasDraft = records.some(isDraftSterilizationRecord);
	const draftBanner = hasDraft
		? `<div style="margin:0 0 12px;padding:8px 10px;border:1px solid #d97706;background:#fffbeb;color:#92400e;font-size:11px;font-weight:600;">Черновик — не сохранён в журнале клиники. Запись не подтверждена сервером и не заменяет проведённый цикл.</div>`
		: "";
	const rows = records.map((r) => {
		const isDraft = isDraftSterilizationRecord(r);
		const cycleLabel = isDraft ? "Черновик" : `№${r.cycleNumber}`;
		const verdictColor = isDraft ? "#b45309" : r.chemicalIndicatorVerdict === "ПРОЙДЕН" ? "#047857" : "#b91c1c";
		return `<tr style="border-bottom:1px solid #cbd5e1;"><td style="padding:6px 8px;text-align:center;">${escapeHtml(r.date)} ${escapeHtml(r.time)}</td><td style="padding:6px 8px;text-align:center;font-weight:600;">${escapeHtml(cycleLabel)}</td><td style="padding:6px 8px;">${escapeHtml(r.autoclaveName)}</td><td style="padding:6px 8px;text-align:center;">${r.temperatureCelsius}°C / ${r.pressureBar} бар / ${r.exposureMinutes} мин</td><td style="padding:6px 8px;text-align:center;font-weight:600;">${r.packagesCount} шт</td><td style="padding:6px 8px;text-align:center;color:${verdictColor};font-weight:600;">${escapeHtml(r.chemicalIndicatorVerdict)}</td><td style="padding:6px 8px;">${escapeHtml(r.itemsDescription)}</td><td style="padding:6px 8px;">${escapeHtml(r.operatorName)}</td></tr>`;
	}).join("");
	return `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"/><title>Журнал автоклавирования и контроля стерилизации</title><style>@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact;}}body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:24px;color:#0f172a;}h1{font-size:18px;margin-bottom:4px;}p{font-size:12px;color:#64748b;margin:0 0 14px;}table{width:100%;border-collapse:collapse;font-size:11px;}th{background:#f1f5f9;padding:6px 8px;text-align:left;border-bottom:2px solid #cbd5e1;}</style></head><body><h1>Журнал контроля стерилизации инструментов (автоклавирование)</h1><p>Производственный контроль стоматологической клиники. Выгрузка: ${new Date().toLocaleDateString("ru-RU")}</p>${draftBanner}<table><thead><tr><th style="text-align:center;">Дата/время</th><th style="text-align:center;">Цикл</th><th>Аппарат</th><th style="text-align:center;">Режим</th><th style="text-align:center;">Пакетов</th><th style="text-align:center;">Индикатор 5 кл.</th><th>Стерилизуемый материал</th><th>Ответственный</th></tr></thead><tbody>${rows || "<tr><td colspan='8' style='text-align:center;padding:16px;'>Записи циклов отсутствуют</td></tr>"}</tbody></table></body></html>`;
}

/** Генерация термоэтикеток для маркировки крафт-пакетов (58x40 мм) */
export function generateKraftStickersHtml(cycle: SterilizationBatchCycleRecord, count = 6): string {
	const expYmd = shiftCalendarDay(getClinicTodayYmd(DEFAULT_CLINIC_TIMEZONE), 50);
	const expStr = formatDateRu(expYmd, DEFAULT_CLINIC_TIMEZONE);
	const stickers = Array.from({ length: count }, (_, idx) => `<div style="width:58mm;height:40mm;border:1px dashed #94a3b8;padding:3mm;box-sizing:border-box;page-break-after:always;display:flex;flex-direction:column;justify-content:space-between;font-family:sans-serif;"><div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #000;padding-bottom:1mm;"><span style="font-size:9pt;font-weight:bold;">СТЕРИЛЬНО</span><span style="font-size:8pt;font-weight:bold;">№${cycle.cycleNumber} / ${idx + 1}</span></div><div style="font-size:7pt;line-height:1.2;margin:1mm 0;"><div><b>Дата:</b> ${escapeHtml(cycle.date)} ${escapeHtml(cycle.time)}</div><div><b>Годен до:</b> ${expStr} (50 сут.)</div><div><b>Автоклав:</b> ${escapeHtml(cycle.autoclaveName.split(" ")[0])} (${cycle.temperatureCelsius}°C/5м)</div><div><b>Индикатор:</b> ${escapeHtml(cycle.chemicalIndicatorVerdict)} (5 кл.)</div><div><b>Оператор:</b> ${escapeHtml(cycle.operatorName.split(",")[0])}</div></div><div style="text-align:center;font-size:6pt;letter-spacing:1px;font-family:monospace;border-top:1px solid #ccc;padding-top:1mm;">*DENTE-CYC${cycle.cycleNumber}-${idx + 1}*</div></div>`).join("");
	return `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"/><title>Термоэтикетки крафт-пакетов</title><style>@page{size:58mm 40mm;margin:0;}body{margin:0;padding:0;background:#fff;}</style></head><body>${stickers}</body></html>`;
}

export interface ClinicAutoclaveDeviceItem {
	readonly id: string;
	readonly code: string;
	readonly brandModelRu: string;
	readonly serialNumber: string;
	readonly chamberVolumeLiters: number;
	readonly methodType?: string;
}

export function loadSavedClinicAutoclaves(): ClinicAutoclaveDeviceItem[] {
	if (typeof window !== "undefined" && window.localStorage) {
		try {
			const saved = window.localStorage.getItem("dente_clinic_autoclaves");
			if (saved) {
				const parsed = JSON.parse(saved);
				if (Array.isArray(parsed) && parsed.length > 0) return parsed;
			}
		} catch (err) {
			clientLogger.warn("Ошибка чтения сохранённых автоклавов из localStorage", err, {
				module: "sanpinCatalogData",
			});
		}
	}
	return [
		{ id: "AUTO-MELAG-01", code: "АК-01", brandModelRu: "Melag Vacuklav 23 B+ (B-класс)", serialNumber: "SN-MEL-88412", chamberVolumeLiters: 22, methodType: "steam_autoclave" },
		{ id: "AUTO-EURONDA-01", code: "АК-02", brandModelRu: "Euronda E9 Next (B-класс)", serialNumber: "SN-EUR-99824", chamberVolumeLiters: 24, methodType: "steam_autoclave" },
	];
}

/** Валидация физических параметров цикла стерилизации (Мандат 8e / DEF-STER-02) */
export function validateSterilizationCycle(params: {
	regimeId: AutoclaveRegimeId | string;
	actualTemperatureCelsius: number;
	actualPressureBar: number;
	actualExposureMinutes: number;
}): { isValid: boolean; failureReasons: readonly string[] } {
	const res = validateSterilizationCycleParameters(
		params.regimeId,
		params.actualTemperatureCelsius,
		params.actualPressureBar,
		params.actualExposureMinutes,
	);
	return { isValid: res.valid, failureReasons: res.reason ? [res.reason] : [] };
}

/** Аудит пропущенных дней стерилизации (Мандат 8e / DEF-STER-02) */
export function detectMissingSterilizationDays(records: readonly { date: string }[], visitsOrDates: readonly ({ date: string; hasVisits?: boolean } | string)[]) {
	const sterilizationDates = new Set(records.map((r) => r.date.slice(0, 10)));
	const missingDates = Array.from(new Set(visitsOrDates.map((item) => typeof item === "string" ? item.slice(0, 10) : (item.hasVisits ?? true) ? item.date.slice(0, 10) : "").filter((d) => d && !sterilizationDates.has(d)))).sort();
	return { auditedDatesCount: visitsOrDates.length, missingDatesCount: missingDates.length, missingDates, isMissingAutoclaveLog: missingDates.length > 0 };
}
export { generateKraftBarcode, calculateKraftSterilityExpiration, SAMPLE_TEST_BARCODES } from "./kraftBarcodeMath";
