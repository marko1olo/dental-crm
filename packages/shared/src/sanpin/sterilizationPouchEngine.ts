/**
 * ============================================================================
 * SANPIN 3.3686-21 STERILIZATION & CSO SHIFT BATCH ENGINE (Мандаты 8aa, 8e, 8ap)
 * Фиксация регламентной нормы стерильности инструментов у стоматологического кресла,
 * автоматический сменный пакетный автопилот автоклавирования ЦСО (134°C / 2.1 бар / 5 мин),
 * 1-клик запись в дневник приёма (ЭМК / SOAP) без процедурной симуляции и
 * сквозная криптографическая связь с журналом автоклавирования.
 * ============================================================================
 */

import {
	type AutoclaveCycleRecord,
	type Form257Record,
	generateForm257RecordId,
	calculateDigitalStampHash,
	createForm257Record,
	createDefault5ChamberPoints,
} from "./sanpinRegistryEngine.js";
import {
	createCanonicalShiftAutoclaveBatch,
	type CanonicalShiftAutoclaveOptions,
} from "./shiftAutopilot/autoclaveShiftGenerator.js";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateIsoInTimeZone,
	getClinicTodayYmd,
	getClinicWallClockParts,
	resolveClinicTimeZone,
} from "../time/clinicTime.js";

export { createCanonicalShiftAutoclaveBatch, type CanonicalShiftAutoclaveOptions };

// ─────────────────────────────────────────────────────────────────────────────
// 1. DATA CONTRACTS & TYPES (CLEAN DOMAIN MODEL WITHOUT SIMULATION)
// ─────────────────────────────────────────────────────────────────────────────

export const DEFAULT_CHAIRSIDE_STERILITY_SNIPPET =
	"Инструменты стерильны, крафт-пакет вскрыт при пациенте.";

export type ChemicalIndicatorClass = 4 | 5;

export interface ChairsideAutoclaveParams {
	readonly autoclaveModel: string;
	readonly autoclaveCode: string;
	readonly regimeName: string;
	readonly temperatureC: number;
	readonly pressureBar: number;
	readonly exposureMinutes: number;
	readonly dateIso: string; // YYYY-MM-DD
	readonly shiftName: string; // e.g. "Смена 1 (утро)" | "Смена 2 (вечер)"
	readonly cycleNumber: number;
	readonly operatorName: string;
}

export interface ChairsideIndicatorState {
	readonly indicatorClass: ChemicalIndicatorClass;
	readonly colorStatusText: string;
	readonly isPassed: boolean;
	readonly verifiedAtIso: string;
}

export interface JournalAutoclaveRecord {
	readonly recordId: string; // e.g. F257-20260925-АК01-C01
	readonly journalTitleRu: string;
	readonly digitalStampHash: string; // DENTE-CSO-257-...
	readonly isLinked: boolean;
	readonly sanpinClauseRu: string;
}

export type Form257LinkRef = JournalAutoclaveRecord;
export type JournalAutoclaveLinkRef = JournalAutoclaveRecord;

export type ChairsideTrayKind =
	| "therapeutic"
	| "surgical"
	| "endodontic"
	| "examination"
	| "custom";

export interface ChairsidePouchRecord {
	readonly id: string;
	readonly pouchCode: string; // e.g. "КП-0925-14"
	readonly rawInput: string;
	readonly trayKind: ChairsideTrayKind;
	readonly trayNameRu: string;
	readonly packDateIso: string;
	readonly expDateIso: string;
	readonly daysRemaining: number;
	readonly isExpired: boolean;
	readonly openedInPresenceOfPatient: boolean;
	readonly packagingIntegrityPreserved: boolean;
	readonly indicator: ChairsideIndicatorState;
	readonly autoclave: ChairsideAutoclaveParams;
	readonly form257Link: Form257LinkRef;
	readonly autoclaveLink?: JournalAutoclaveRecord | undefined;
	readonly formattedDiaryText043: string;
	readonly formattedDiaryText?: string | undefined;
	readonly statutoryDiarySnippet: string;
	readonly createdAtIso: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. DEFAULT STATUTORY PRESETS
// ─────────────────────────────────────────────────────────────────────────────

export const DEFAULT_CHAIRSIDE_AUTOCLAVE_PARAMS: ChairsideAutoclaveParams = {
	autoclaveModel: "Melag Vacuklav 23 B+ (Класс B)",
	autoclaveCode: "АК-01",
	regimeName: "Режим 134°C, 2.1 бар, экспозиция 5 мин",
	temperatureC: 134,
	pressureBar: 2.1,
	exposureMinutes: 5,
	dateIso: getClinicTodayYmd(DEFAULT_CLINIC_TIMEZONE),
	shiftName: "Смена 1 (утро)",
	cycleNumber: 1,
	operatorName: "Медсестра ЦСО",
};

export const DEFAULT_CHAIRSIDE_INDICATOR_STATE: ChairsideIndicatorState = {
	indicatorClass: 5,
	colorStatusText: "Индикатор 5 класса (норма, стерильно)",
	isPassed: true,
	verifiedAtIso: new Date().toISOString(),
};

export interface ChairsideTrayPreset {
	readonly trayKind: ChairsideTrayKind;
	readonly labelRu: string;
	readonly shortLabelRu: string;
	readonly defaultSuffix: string;
	readonly packageMaterialRu: string;
	readonly shelfLifeDays: number;
}

const DEFAULT_CHAIRSIDE_TRAY_PRESET: ChairsideTrayPreset = {
	trayKind: "therapeutic",
	labelRu: "Терапевтический лоток смотровой (зеркало, зонд, пинцет, гладилка)",
	shortLabelRu: "Лоток терапевта",
	defaultSuffix: "01",
	packageMaterialRu: "Крафт-пакет бумажный самоклеящийся",
	shelfLifeDays: 50,
};

export const CHAIRSIDE_TRAY_PRESETS: readonly ChairsideTrayPreset[] = [
	DEFAULT_CHAIRSIDE_TRAY_PRESET,
	{
		trayKind: "surgical",
		labelRu: "Хирургический набор экстракционный (элеваторы, щипцы, кюрета)",
		shortLabelRu: "Хирургический лоток",
		defaultSuffix: "02",
		packageMaterialRu: "Крафт-пакет двойной стерильный",
		shelfLifeDays: 60,
	},
	{
		trayKind: "endodontic",
		labelRu: "Эндодонтический набор (файлы Ni-Ti, спредер, плаггер)",
		shortLabelRu: "Эндо-набор",
		defaultSuffix: "03",
		packageMaterialRu: "Комби-пакет бумага+пленка термосварочный",
		shelfLifeDays: 180,
	},
	{
		trayKind: "examination",
		labelRu: "Базовый смотровой набор врача-стоматолога",
		shortLabelRu: "Смотровой набор",
		defaultSuffix: "04",
		packageMaterialRu: "Крафт-пакет бумажный одинарный",
		shelfLifeDays: 50,
	},
];

// ─────────────────────────────────────────────────────────────────────────────
// 3. CODE GENERATION & PARSING
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Генерирует регламентный номер крафт-пакета по СанПиН (например «КП-0925-14»).
 * Формат: КП-{MMDD}-{SEQUENCE} или пользовательский префикс.
 */
export function generateChairsidePouchCode(
	date: Date | string = new Date(),
	sequence = 14,
	prefix = "КП",
	clinicTimezone?: string | undefined,
): string {
	const seq = String(Math.max(1, sequence)).padStart(2, "0");
	if (typeof date === "string") {
		const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
		if (ymd) {
			return `${prefix}-${ymd[2]}${ymd[3]}-${seq}`;
		}
	}
	const dt = typeof date === "string" ? new Date(date) : date;
	const validDt = Number.isNaN(dt.getTime()) ? new Date() : dt;
	const parts = getClinicWallClockParts(validDt, resolveClinicTimeZone(clinicTimezone));

	const mm = String(parts.month).padStart(2, "0");
	const dd = String(parts.day).padStart(2, "0");

	return `${prefix}-${mm}${dd}-${seq}`;
}

/**
 * Нормализует введенный номер крафт-пакета или штрихкод.
 * Исправляет латинские буквы KP/КП, удаляет лишние пробелы.
 */
export function normalizeChairsidePouchCode(
	raw: string,
	clinicTimezone?: string | undefined,
	referenceDate?: Date | string | undefined,
): string {
	const trimmed = (raw || "").trim().toUpperCase();
	if (!trimmed) return "";

	// Преобразование KP -> КП
	if (trimmed.startsWith("KP-")) {
		return `КП-${trimmed.slice(3)}`;
	}
	if (trimmed.startsWith("KP")) {
		return `КП-${trimmed.slice(2)}`;
	}
	// Если передали просто цифры (например «14» или «0925-14»)
	if (/^\d{1,3}$/.test(trimmed)) {
		const rawRef = referenceDate !== undefined ? new Date(referenceDate) : new Date();
		const validRef = Number.isNaN(rawRef.getTime()) ? new Date() : rawRef;
		const parts = getClinicWallClockParts(validRef, resolveClinicTimeZone(clinicTimezone));
		const mm = String(parts.month).padStart(2, "0");
		const dd = String(parts.day).padStart(2, "0");
		return `КП-${mm}${dd}-${trimmed.padStart(2, "0")}`;
	}

	return trimmed;
}

/**
 * Парсит произвольный ввод: короткий номер «КП-0925-14», 1D-штрихкод «KB2609250014»,
 * или 2D DataMatrix с разделителями «|».
 */
export function parseChairsidePouchInput(
	rawInput: string,
	referenceDate: Date | string = new Date(),
): {
	readonly pouchCode: string;
	readonly detectedKind: ChairsideTrayKind;
	readonly detectedCycleNumber: number;
	readonly detectedAutoclaveCode: string;
	readonly parsedPackDateIso: string;
} {
	const input = (rawInput || "").trim();
	const refDt = typeof referenceDate === "string" ? new Date(referenceDate) : referenceDate;
	const refDateIso = Number.isNaN(refDt.getTime()) ? getClinicTodayYmd(DEFAULT_CLINIC_TIMEZONE) : formatDateIsoInTimeZone(refDt, DEFAULT_CLINIC_TIMEZONE);

	if (!input) {
		const defaultCode = generateChairsidePouchCode(refDateIso, 14);
		return {
			pouchCode: defaultCode,
			detectedKind: "therapeutic",
			detectedCycleNumber: 1,
			detectedAutoclaveCode: "АК-01",
			parsedPackDateIso: refDateIso,
		};
	}

	// 1. Формат 2D DataMatrix (BATCH#SERIAL|AUTOCLAVE|CYC|PACK|EXP|OPERATOR|TOOLSET)
	if (input.includes("|")) {
		const parts = input.split("|").map((p) => p.trim());
		const autoCode = parts[1] || "АК-01";
		const cycNum = parseInt((parts[2] || "CYC1").replace(/[^0-9]/g, ""), 10) || 1;
		const packIso = parts[3] ? parts[3].slice(0, 10) : refDateIso;
		const toolSet = parts[6] || "";

		let kind: ChairsideTrayKind = "therapeutic";
		if (toolSet.includes("surg") || toolSet.includes("SURG")) kind = "surgical";
		else if (toolSet.includes("endo") || toolSet.includes("ENDO")) kind = "endodontic";

		const rawBatch = parts[0] || "КП";
		const pouchCode = rawBatch.includes("#") ? rawBatch.replace("#", "-") : rawBatch;

		return {
			pouchCode: normalizeChairsidePouchCode(pouchCode),
			detectedKind: kind,
			detectedCycleNumber: cycNum,
			detectedAutoclaveCode: autoCode,
			parsedPackDateIso: packIso,
		};
	}

	// 2. Формат 1D штрихкода KB{YYMMDD}{NNNN}
	const kbMatch = /^KB(\d{2})(\d{2})(\d{2})(\d{4})$/i.exec(input);
	if (kbMatch) {
		const yy = kbMatch[1];
		const mm = kbMatch[2];
		const dd = kbMatch[3];
		const seq = parseInt(kbMatch[4] || "14", 10) % 100;
		const packIso = `20${yy}-${mm}-${dd}`;
		const cycleNum = Math.max(1, Math.floor(parseInt(kbMatch[4] || "1", 10) / 100) || 1);

		return {
			pouchCode: `КП-${mm}${dd}-${String(seq).padStart(2, "0")}`,
			detectedKind: "therapeutic",
			detectedCycleNumber: cycleNum,
			detectedAutoclaveCode: "АК-01",
			parsedPackDateIso: packIso,
		};
	}

	// 3. Формат со специфическими метками лотков
	let kind: ChairsideTrayKind = "therapeutic";
	const upper = input.toUpperCase();
	if (upper.includes("ХИР") || upper.includes("SURG")) kind = "surgical";
	else if (upper.includes("ЭНДО") || upper.includes("ENDO")) kind = "endodontic";
	else if (upper.includes("СМОТР") || upper.includes("EXAM")) kind = "examination";

	return {
		pouchCode: normalizeChairsidePouchCode(input),
		detectedKind: kind,
		detectedCycleNumber: 1,
		detectedAutoclaveCode: "АК-01",
		parsedPackDateIso: refDateIso,
	};
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. LINK WITH FORM 257/У (ELECTRONIC STERILIZATION REGISTER)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Создает криптографическую связку крафт-пакета с записью журнала автоклавирования Формы 257/у.
 */
export function createForm257Link(
	pouchCode: string,
	autoclave: ChairsideAutoclaveParams,
	isPassed = true,
): Form257LinkRef {
	const recordId = generateForm257RecordId(autoclave.dateIso, autoclave.cycleNumber, autoclave.autoclaveCode);
	const digitalStampHash = calculateDigitalStampHash({
		id: `${recordId}-${pouchCode}`,
		date: autoclave.dateIso,
		cycleNumber: autoclave.cycleNumber,
		sterilizerCode: autoclave.autoclaveCode,
		actualTemp: autoclave.temperatureC,
		actualPressure: autoclave.pressureBar,
		actualTime: autoclave.exposureMinutes,
		isPassed,
		operatorName: autoclave.operatorName,
	});

	return {
		recordId,
		journalTitleRu: "Журнал автоклавирования (контроль работы стерилизаторов)",
		digitalStampHash,
		isLinked: true,
		sanpinClauseRu: "СанПиН 3.3686-21 п. 3630, 3632 (Таблица 3.12)",
	};
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. TEXT FORMATTING FOR FORM 043/У DIARY
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Формирует компактную и регламентную запись для дневника приёма Формы 043/у.
 * Точно соответствует клиническому стандарту:
 * «Стерильный лоток №КП-0925-14 вскрыт в присутствии пациента, индикатор 5 класса сработал»
 * или регламентная норма по умолчанию:
 * «Инструменты стерильны, крафт-пакет вскрыт при пациенте.»
 */
export function formatPouch043StatutorySnippet(params?: {
	readonly pouchCode?: string | undefined;
	readonly indicatorClass?: ChemicalIndicatorClass | undefined;
	readonly openedInPresenceOfPatient?: boolean | undefined;
	readonly isPassed?: boolean | undefined;
}): string {
	if (!params || (!params.pouchCode && params.isPassed !== false)) {
		return DEFAULT_CHAIRSIDE_STERILITY_SNIPPET;
	}
	const code = normalizeChairsidePouchCode(params.pouchCode || "") || "КП-0925-14";
	const cls = params.indicatorClass ?? 5;
	const presence = params.openedInPresenceOfPatient !== false ? "в присутствии пациента" : "перед приёмом";

	if (params.isPassed === false) {
		return `[САНПИН НАРУШЕНИЕ] Стерильный лоток №${code} вскрыт ${presence}, индикатор ${cls} класса НЕ СРАБОТАЛ (инструмент отбракован)!`;
	}

	return `Стерильный лоток №${code} вскрыт ${presence}, индикатор ${cls} класса сработал.`;
}

/**
 * Формирует полную развернутую запись стерилизации для медкарты со всеми параметрами автоклава B-класса
 * и штампом журнала 257/у.
 */
export function formatPouch043FullDiaryText(params: {
	readonly pouchCode: string;
	readonly trayNameRu?: string | undefined;
	readonly indicator: ChairsideIndicatorState;
	readonly autoclave: ChairsideAutoclaveParams;
	readonly form257Link: Form257LinkRef;
	readonly openedInPresenceOfPatient?: boolean | undefined;
	readonly packagingIntegrityPreserved?: boolean | undefined;
}): string {
	const snippet = formatPouch043StatutorySnippet({
		pouchCode: params.pouchCode,
		indicatorClass: params.indicator.indicatorClass,
		openedInPresenceOfPatient: params.openedInPresenceOfPatient,
		isPassed: params.indicator.isPassed,
	});

	const trayPart = params.trayNameRu ? ` [${params.trayNameRu}]` : "";
	const auto = params.autoclave;
	const autoPart = `${auto.autoclaveModel} (${auto.regimeName}, ${auto.autoclaveCode}, ${auto.shiftName})`;
	const integrity = params.packagingIntegrityPreserved !== false ? "Целостность упаковки сохранена." : "Внимание: целостность упаковки под вопросом.";

	return `${snippet}${trayPart} ${integrity} Параметры: ${autoPart}. Контроль индикатора: ${params.indicator.colorStatusText}. [Журнал автоклавирования: ${params.form257Link.recordId}]. Ответственная медсестра ЦСО: ${auto.operatorName}.`;
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. BUILD COMPLETE RECORD ENGINE (CLEAN DOMAIN RECORD)
// ─────────────────────────────────────────────────────────────────────────────

export interface CreateChairsidePouchOptions {
	readonly rawInput?: string | undefined;
	readonly customCode?: string | undefined;
	readonly trayKind?: ChairsideTrayKind | undefined;
	readonly indicatorClass?: ChemicalIndicatorClass | undefined;
	readonly indicatorPassed?: boolean | undefined;
	readonly autoclaveParams?: Partial<ChairsideAutoclaveParams> | undefined;
	readonly openedInPresenceOfPatient?: boolean | undefined;
	readonly packagingIntegrityPreserved?: boolean | undefined;
	readonly referenceDate?: Date | string | undefined;
}

/**
 * Создает готовую запись крафт-пакета с параметрами автоклава B-класса
 * и привязкой к Журналу 257/у.
 */
export function createChairsidePouchRecord(
	options: CreateChairsidePouchOptions = {},
): ChairsidePouchRecord {
	const refDt = typeof options.referenceDate === "string" ? new Date(options.referenceDate) : options.referenceDate || new Date();
	const refDateIso = Number.isNaN(refDt.getTime()) ? getClinicTodayYmd(DEFAULT_CLINIC_TIMEZONE) : formatDateIsoInTimeZone(refDt, DEFAULT_CLINIC_TIMEZONE);

	const parsed = parseChairsidePouchInput(options.rawInput || options.customCode || "", refDateIso);
	const pouchCode = normalizeChairsidePouchCode(options.customCode || parsed.pouchCode);
	const trayKind: ChairsideTrayKind = options.trayKind || parsed.detectedKind;

	const trayPreset =
		CHAIRSIDE_TRAY_PRESETS.find((p) => p.trayKind === trayKind) ??
		DEFAULT_CHAIRSIDE_TRAY_PRESET;
	const packDateIso = parsed.parsedPackDateIso || refDateIso;

	// Срок годности по СанПиН (50-180 суток в зависимости от упаковки)
	const expDt = new Date(`${packDateIso}T12:00:00.000Z`);
	expDt.setUTCDate(expDt.getUTCDate() + trayPreset.shelfLifeDays);
	const expDateIso = formatDateIsoInTimeZone(expDt, DEFAULT_CLINIC_TIMEZONE);

	const todayDt = new Date(`${refDateIso}T00:00:00.000Z`).getTime();
	const expTime = new Date(`${expDateIso}T00:00:00.000Z`).getTime();
	const daysRemaining = Math.round((expTime - todayDt) / (24 * 3600 * 1000));
	const isExpired = daysRemaining < 0;

	// Параметры автоклава B-класса D-типа
	const autoclave: ChairsideAutoclaveParams = {
		...DEFAULT_CHAIRSIDE_AUTOCLAVE_PARAMS,
		dateIso: packDateIso,
		cycleNumber: parsed.detectedCycleNumber,
		autoclaveCode: parsed.detectedAutoclaveCode,
		...options.autoclaveParams,
	};

	// Индикатор стерильности 4–5 класса (доказательная фиксация нормы)
	const indClass: ChemicalIndicatorClass = options.indicatorClass ?? 5;
	const isPassed = options.indicatorPassed ?? !isExpired;

	const colorStatusText = isPassed
		? `Индикатор ${indClass} класса (норма, стерильно)`
		: `Индикатор ${indClass} класса НЕ сработал! Использование запрещено!`;

	const indicator: ChairsideIndicatorState = {
		indicatorClass: indClass,
		colorStatusText,
		isPassed,
		verifiedAtIso: new Date().toISOString(),
	};

	const form257Link = createForm257Link(pouchCode, autoclave, isPassed);

	const openedInPresenceOfPatient = options.openedInPresenceOfPatient !== false;
	const packagingIntegrityPreserved = options.packagingIntegrityPreserved !== false;

	const statutoryDiarySnippet = formatPouch043StatutorySnippet({
		pouchCode,
		indicatorClass: indClass,
		openedInPresenceOfPatient,
		isPassed,
	});

	const formattedDiaryText043 = formatPouch043FullDiaryText({
		pouchCode,
		trayNameRu: trayPreset.labelRu,
		indicator,
		autoclave,
		form257Link,
		openedInPresenceOfPatient,
		packagingIntegrityPreserved,
	});

	return {
		id: `chairside-pouch-${Date.now()}-${pouchCode.replace(/[^a-zA-Z0-9]/g, "")}`,
		pouchCode,
		rawInput: options.rawInput || pouchCode,
		trayKind,
		trayNameRu: trayPreset.labelRu,
		packDateIso,
		expDateIso,
		daysRemaining,
		isExpired,
		openedInPresenceOfPatient,
		packagingIntegrityPreserved,
		indicator,
		autoclave,
		form257Link,
		autoclaveLink: form257Link,
		formattedDiaryText043,
		formattedDiaryText: formattedDiaryText043,
		statutoryDiarySnippet,
		createdAtIso: new Date().toISOString(),
	};
}

export const createAutoclaveLink = createForm257Link;
export const formatSterilizationDiarySnippet = formatPouch043StatutorySnippet;
export const formatSterilizationFullDiaryText = formatPouch043FullDiaryText;

/**
 * Создает полноценную запись цикла автоклавирования для электронного журнала,
 * когда крафт-пакет вскрывается у кресла.
 */
export function exportChairsidePouchToAutoclaveRecord(
	record: ChairsidePouchRecord,
): AutoclaveCycleRecord {
	const regimeId = record.autoclave.temperatureC >= 134 ? "steam_134_5min" : "steam_121_20min";
	return createForm257Record({
		date: record.autoclave.dateIso,
		cycleNumber: record.autoclave.cycleNumber,
		sterilizerId: record.autoclave.autoclaveCode,
		sterilizerCode: record.autoclave.autoclaveCode,
		sterilizerBrandModel: record.autoclave.autoclaveModel,
		regimeId,
		sensors: {
			actualTemperatureCelsius: record.autoclave.temperatureC,
			actualPressureBar: record.autoclave.pressureBar,
			actualExposureMinutes: record.autoclave.exposureMinutes,
		},
		itemsDescriptionRu: `${record.trayNameRu} (пакет №${record.pouchCode})`,
		packsCount: 1,
		packagingNameRu: "Крафт-пакет стерилизационный",
		chamberPoints: createDefault5ChamberPoints(regimeId),
		operatorStaffFullName: record.autoclave.operatorName,
		notes: `Сменный пакетный цикл автоклавирования ЦСО (Мандат 8aa). Привязка к приёму: ${record.statutoryDiarySnippet}`,
	});
}

export const exportChairsidePouchToForm257Record = exportChairsidePouchToAutoclaveRecord;
