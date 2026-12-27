/**
 * DENTE Dental CRM — Endodontic Irrigation & Obturation Protocol Rules (Layer 1)
 * @dental/shared/clinical/endo/irrigationObturationRules.ts
 *
 * Клинические протоколы ирригации, временной и постоянной обтурации корневых каналов:
 * - Быстрые пресеты протоколов обработки для медицинской карты приёма:
 *     1. Первичное эндо: машинная NiTi система + NaOCl 3% / EDTA 17% с УЗ + паста Ca(OH)2
 *     2. Повторное эндо (ретритмент): распломбировка ротационными файлами + ревизия + Ca(OH)2
 *     3. Постоянная обтурация: латеральная/вертикальная конденсация + эпоксидный полимерный силер
 *     4. Экспресс-обтурация до апекса по апекслокатору Apex 0.0 и контрольной RVG
 *     5. Сопутствующие протоколы (пульпит визит 1, обтурация, деструктивный периодонтит, Ca(OH)2)
 * - Форматирование таблицы протокола лечения (псевдографические таблицы без эмодзи)
 * - Памятка пациенту после эндодонтического лечения (спокойный клинический стиль)
 */

import {
	getAnatomicalWorkingLength,
	getDefaultCanalsForTooth,
} from "./canalAnatomyRules.js";
import type {
	EndoCanalData,
	EndoPatientMemoParams,
	EndoProtocolPreset,
} from "./types.js";

/** Методики трёхмерной обтурации корневых каналов */
export const OBTURATION_TECHNIQUE_OPTIONS = [
	"Гуттаперча + эпоксидный полимерный силер",
	"Латеральная компакция холодной гуттаперчи",
	"Вертикальная конденсация разогретой гуттаперчи (непрерывная волна)",
	"Горячая гуттаперча на носителе",
	"Биокерамика (биокерамический силер)",
	"Моноштифт + биокерамический силер",
	"Временная обтурация пастой Ca(OH)2",
] as const;

// ─── 1-КЛИК КЛИНИЧЕСКИЕ ПРОТОКОЛЫ (МАНДАТЫ 8e, 8k, 8n) ──────────────────────

/**
 * 1-клик протокол: Первичное эндо
 * Мехобработка машинной NiTi системой, ирригация 3% NaOCl + 17% EDTA с УЗ-активацией,
 * временное пломбирование гидроксидом кальция на 7–14 дней под дентин-пасту.
 */
export const PRIMARY_ENDO_PRESET: EndoProtocolPreset = {
	id: "primary_endo",
	titleRu: "Первичное эндо: машинная NiTi система + NaOCl/EDTA УЗ + лечебная паста Ca(OH)2",
	shortLabelRu: "Первичное эндо",
	descriptionRu:
		"Мехобработка никель-титановой ротационной системой, ирригация 3% NaOCl + 17% EDTA с ультразвуковой активацией, временное пломбирование гидроксидом кальция на 7–14 дней",
	rotarySystem:
		"Мехобработка никель-титановой ротационной системой по методике Crown-Down",
	irrigation:
		"Обильная ирригация 3% NaOCl + 17% EDTA с ультразвуковой активацией",
	radiologyControl:
		"Контрольная радиовизиография: временное пломбирование гидроксидом кальция Ca(OH)2 до апекса на 7–14 дней под герметичную дентин-пасту",
	obturationTechnique: "Временная обтурация пастой Ca(OH)2",
	sealer: "Лечебная паста гидроксида кальция Ca(OH)2",
	masterApicalFile: "ISO 25 (#25 красный)",
	taper: ".06 (Конусность 6%)",
	notes:
		"Первичное эндо: мехобработка машинной NiTi системой, ирригация 3% NaOCl + 17% EDTA с УЗ-активацией, временное пломбирование гидроксидом кальция Ca(OH)2 на 7–14 дней",
};

/**
 * 1-клик протокол: Повторное эндо (перелечивание / ретритмент)
 * Распломбировка гуттаперчи ротационными файлами для распломбирования, ревизия устьев, временное пломбирование.
 */
export const RETREATMENT_ENDO_PRESET: EndoProtocolPreset = {
	id: "retreatment_endo",
	titleRu: "Повторное эндо: распломбировка ротационными файлами + ревизия + Ca(OH)2",
	shortLabelRu: "Повторное эндо (ретритмент)",
	descriptionRu:
		"Распломбировка гуттаперчи ротационными файлами для распломбирования, ревизия устьев, временное пломбирование гидроксидом кальция Ca(OH)2",
	rotarySystem:
		"Распломбировка гуттаперчи ротационными файлами для распломбирования, ревизия устьев корневых каналов, финишная инструментальная обработка машинной NiTi системой",
	irrigation:
		"Обильная ирригация 3% NaOCl + 17% EDTA с ультразвуковой активацией, обильный лаваж физиологическим раствором",
	radiologyControl:
		"Контрольная радиовизиография: каналы распломбированы до апекса, ревизия устьев выполнена, временное пломбирование гидроксидом кальция Ca(OH)2 под герметичную повязку",
	obturationTechnique: "Временная обтурация пастой Ca(OH)2",
	sealer: "Лечебная паста гидроксида кальция Ca(OH)2",
	masterApicalFile: "ISO 25 (#25 красный)",
	taper: ".06 (Конусность 6%)",
	notes:
		"Повторное эндо (перелечивание): распломбировка гуттаперчи ротационными файлами, ревизия устьев, временное пломбирование гидроксидом кальция Ca(OH)2",
};

/**
 * 1-клик протокол: Обтурация каналов (постоянная трехмерная обтурация)
 * Постоянная пломбировка методом латеральной компакции / вертикальной конденсации с эпоксидным полимерным силером.
 */
export const OBTURATION_PERMANENT_PRESET: EndoProtocolPreset = {
	id: "obturation_permanent",
	titleRu: "Обтурация каналов: латеральная компакция / вертикальная конденсация + эпоксидный силер",
	shortLabelRu: "Постоянная обтурация",
	descriptionRu:
		"Постоянная пломбировка методом латеральной компакции / вертикальной конденсации с эпоксидным полимерным силером, рентген-контроль гомогенно до апекса, без выхода за верхушку",
	rotarySystem:
		"Окончательное калибрование MAF машинной NiTi системой до ISO 25 (.06)",
	irrigation:
		"3% NaOCl + 17% EDTA с ультразвуковой активацией, финальное высушивание стерильными бумажными штифтами",
	radiologyControl:
		"Контрольная радиовизиография: корневые каналы обтурированы плотно, гомогенно до физиологического апекса, без выведения за верхушку (без выхода за верхушку).",
	obturationTechnique:
		"Латеральная компакция / вертикальная конденсация с эпоксидным силером",
	sealer: "Эпоксидный полимерный силер",
	masterApicalFile: "ISO 25 (#25 красный)",
	taper: ".06 (Конусность 6%)",
	notes:
		"Постоянное пломбирование: каналы высушены, обтурация гуттаперча + эпоксидный полимерный силер, рентген-контроль гомогенно до апекса",
};

/**
 * 1-клик протокол: Экспресс-обтурация до апекса
 * Каналы обработаны и обтурированы до физиологического апекса (длина подтверждена апекслокатором Apex 0.0 и снимком).
 */
export const EXPRESS_APICAL_OBTURATION_PRESET: EndoProtocolPreset = {
	id: "express_apical",
	titleRu: "Обтурация до апекса: подтверждено апекслокатором Apex 0.0 и RVG",
	shortLabelRu: "Обтурированы до апекса",
	descriptionRu:
		"Каналы обработаны и обтурированы до физиологического апекса (длина подтверждена апекслокатором Apex 0.0 и контрольным снимком)",
	rotarySystem:
		"Машинная обработка Ni-Ti ротационной системой до физиологического апекса",
	irrigation:
		"3% NaOCl + 17% EDTA с ультразвуковой активацией (активный протокол ирригации), высушивание бумажными штифтами",
	radiologyControl:
		"Контрольная радиовизиография: корневые каналы обтурированы плотно, гомогенно до физиологического апекса (длина подтверждена апекслокатором Apex 0.0 и контрольным снимком).",
	obturationTechnique: "Гуттаперча + эпоксидный полимерный силер",
	sealer: "Эпоксидный полимерный силер",
	masterApicalFile: "ISO 25 (#25 красный)",
	taper: ".06 (Конусность 6%)",
	notes:
		"Каналы обработаны и обтурированы до физиологического апекса (длина подтверждена апекслокатором и снимком)",
};

// ─── Дополнительные совместимые пресеты ───────────────────────────────────────

export const PULPITIS_VISIT1_PRESET: EndoProtocolPreset = {
	id: "pulpitis_visit1",
	titleRu: "Пульпит (1-е посещение): экстирпация, машинная NiTi, NaOCl 3% + EDTA 17%, лечебная паста Ca(OH)2",
	shortLabelRu: "Пульпит 1 эт. (Ca(OH)2)",
	descriptionRu:
		"Экстирпация пульпы, мехобработка машинной NiTi системой, NaOCl 3% + ЭДТА 17%, временное пломбирование гидроксидом кальция под дентин-пасту",
	rotarySystem: "Машинная обработка NiTi системой до MAF",
	irrigation: "3% NaOCl + 17% EDTA с ультразвуковой активацией (активный протокол ирригации)",
	radiologyControl:
		"Контрольная радиовизиография: временное пломбирование гидроксидом кальция Ca(OH)2 до физиологического апекса под герметичную дентин-пасту.",
	obturationTechnique: "Временная обтурация пастой Ca(OH)2",
	sealer: "Лечебная паста гидроксида кальция Ca(OH)2",
	masterApicalFile: "ISO 25 (#25 красный)",
	taper: ".06 (Конусность 6%)",
	notes:
		"Пульпит (1-е посещение): экстирпация, мехобработка машинной NiTi системой, NaOCl 3% + ЭДТА 17%, временное пломбирование гидроксидом кальция Ca(OH)2 под дентин-пасту",
};

export const PULPITIS_OBTURATION_PRESET: EndoProtocolPreset = {
	id: "pulpitis_obturation",
	titleRu: "Пульпит 2-е посещение: распломбирование временной пасты, постоянная обтурация силером",
	shortLabelRu: "Пульпит 2 эт. (обтурация)",
	descriptionRu:
		"Распломбирование временной пасты, высушивание бумажными штифтами, постоянная обтурация гуттаперчей с эпоксидным силером, RVG контроль",
	rotarySystem: "Машинная обработка NiTi системой до MAF",
	irrigation: "3% NaOCl + 17% EDTA с ультразвуковой активацией, высушивание бумажными штифтами",
	radiologyControl:
		"Контрольная радиовизиография (RVG контроль): постоянная обтурация гуттаперчей методом латеральной конденсации с эпоксидным силером до физиологического апекса.",
	obturationTechnique: "Латеральная компакция холодной гуттаперчи",
	sealer: "Эпоксидный полимерный силер",
	masterApicalFile: "ISO 25 (#25 красный)",
	taper: ".06 (Конусность 6%)",
	notes:
		"Пульпит (2-е посещение) / Обтурация: распломбирование временной пасты, высушивание бумажными штифтами, постоянная обтурация гуттаперчей методом латеральной конденсации с эпоксидным силером, RVG контроль",
};

export const PERIODONTITIS_DESTRUCTIVE_PRESET: EndoProtocolPreset = {
	id: "periodontitis_destructive",
	titleRu: "Периодонтит деструктивный: УЗ дезинфекция + паста Ca(OH)2 длительного действия на 14 дней",
	shortLabelRu: "Периодонтит деструкт.",
	descriptionRu:
		"Механическая и ультразвуковая дезинфекция каналов, паста Ca(OH)2 длительного действия на 14 дней",
	rotarySystem: "Ревизия и машинная обработка NiTi с ультразвуковой дезинфекцией",
	irrigation:
		"3% NaOCl ➔ 0.9% NaCl (буферный отмыв) ➔ 17% EDTA ➔ 0.9% NaCl (буферный отмыв) ➔ 2% хлоргексидин с ультразвуковой активацией (исключено образование токсичного парахлоранилина PCA), просушивание бумажными штифтами",
	radiologyControl:
		"Контрольная радиовизиография: пролонгированная паста Ca(OH)2 введена плотно до верхушки на 14 дней, герметичная повязка.",
	obturationTechnique: "Временная обтурация пастой Ca(OH)2",
	sealer: "Лечебная паста гидроксида кальция Ca(OH)2",
	masterApicalFile: "ISO 25 (#25 красный)",
	taper: ".06 (Конусность 6%)",
	notes:
		"Периодонтит (деструктивный): механическая и ультразвуковая дезинфекция каналов, паста Ca(OH)2 длительного действия на 14 дней",
};

/**
 * Клинический инвариант безопасности ирригации:
 * Запрещено прямое смешивание гипохлорита натрия (NaOCl) и хлоргексидина (образуется осадок токсичного парахлоранилина PCA).
 * Между NaOCl и хлоргексидином ОБЯЗАТЕЛЕН промежуточный буферный отмыв 0.9% раствором NaCl.
 */
export const PCA_AVOIDANCE_IRRIGATION_WARNING =
	"Внимание: NaOCl и хлоргексидин не должны контактировать напрямую, чтобы не образовался токсичный осадок PCA (парахлоранилина). Обязателен промежуточный отмыв 0.9% раствором NaCl.";

export function validateIrrigationSafety(irrigationProtocol: string): { isSafe: boolean; warning?: string } {
	const lower = irrigationProtocol.toLowerCase();
	const hasNaOCl = lower.includes("naocl") || lower.includes("гипохлорит");
	const hasChx = lower.includes("хлоргексидин") || lower.includes("chx");
	const hasNaclBuffer = lower.includes("nacl") || lower.includes("физ") || lower.includes("буфер");

	if (hasNaOCl && hasChx && !hasNaclBuffer) {
		return {
			isSafe: false,
			warning: PCA_AVOIDANCE_IRRIGATION_WARNING,
		};
	}
	return { isSafe: true };
}

export const PULPITIS_COMPLETE_PRESET: EndoProtocolPreset = {
	id: "pulpitis_complete",
	titleRu: "Пульпит (полный цикл): экстирпация, NaOCl 3%, машинная NiTi, латеральная компакция",
	shortLabelRu: "Пульпит (полный цикл)",
	descriptionRu:
		"Экстирпация пульпы, медикаментозная обработка NaOCl 3%, машинная NiTi система, латеральная компакция с эпоксидным силером, норма",
	rotarySystem: "Машинная обработка NiTi системой до MAF (25.06)",
	irrigation: "3% NaOCl + 17% EDTA с ультразвуковой активацией (активный протокол ирригации)",
	radiologyControl:
		"Контрольная радиовизиография: корневые каналы обтурированы плотно, гомогенно до верхушки, патологических изменений в периапикальных тканях нет.",
	obturationTechnique: "Латеральная компакция холодной гуттаперчи",
	sealer: "Эпоксидный полимерный силер",
	masterApicalFile: "ISO 25 (#25 красный)",
	taper: ".06 (Конусность 6%)",
	notes:
		"Пульпит: экстирпация пульпы, медикаментозная обработка NaOCl 3%, машинная NiTi система, латеральная компакция с эпоксидным силером, норма",
};

export const PERIODONTITIS_TEMP_PRESET: EndoProtocolPreset = {
	id: "periodontitis_temp",
	titleRu: "Периодонтит 1 посещение: распломбировка, УЗ-активация NaOCl, временное вложение Ca(OH)2 на 14 дней",
	shortLabelRu: "Периодонтит: паста Ca(OH)2",
	descriptionRu:
		"Периодонтит 1 посещение: распломбировка, УЗ-активация NaOCl, временное вложение гидроксида кальция на 14 дней",
	rotarySystem: "Ревизия / машинная обработка NiTi системой для распломбирования с УЗ-активацией",
	irrigation: "3% NaOCl + 17% EDTA с ультразвуковой активацией, обильное промывание 0.9% NaCl",
	radiologyControl:
		"Контрольная радиовизиография: лечебная паста Ca(OH)2 выведена на всю рабочую длину до апекса, герметичная повязка.",
	obturationTechnique: "Временная обтурация пастой Ca(OH)2",
	sealer: "Лечебная паста гидроксида кальция Ca(OH)2",
	masterApicalFile: "ISO 25 (#25 красный)",
	taper: ".06 (Конусность 6%)",
	notes:
		"Периодонтит 1 посещение: распломбировка, УЗ-активация NaOCl, временное вложение гидроксида кальция на 14 дней",
};

export const STANDARD_ENDO_PRESET: EndoProtocolPreset = {
	id: "standard",
	titleRu: "Стандартный протокол: машинная NiTi система + NaOCl 3% + эпоксидный силер",
	shortLabelRu: "Стандарт (эпоксидный силер)",
	descriptionRu:
		"Стандартная машинная обработка NiTi системой, NaOCl 3% + EDTA, обтурация гуттаперча + эпоксидный силер",
	rotarySystem: "Машинная обработка NiTi системой до MAF",
	irrigation: "3% NaOCl + 17% EDTA с ультразвуковой активацией (активный протокол ирригации)",
	radiologyControl:
		"Контрольная визиография: корневые каналы обтурированы плотно, гомогенно до физиологического апекса, без выведения материала за верхушку.",
	obturationTechnique: "Гуттаперча + эпоксидный полимерный силер",
	sealer: "Эпоксидный полимерный силер",
	masterApicalFile: "ISO 25 (#25 красный)",
	taper: ".06 (Конусность 6%)",
	notes: "Стандартный эндо-протокол: машинная NiTi система + NaOCl + эпоксидный силер",
};

export const CAOH2_ENDO_PRESET: EndoProtocolPreset = {
	id: "caoh2",
	titleRu: "Лечебная повязка Ca(OH)2 (гидроксид кальция)",
	shortLabelRu: "Повязка Ca(OH)2",
	descriptionRu:
		"Машинная обработка, антисептический лаваж, временное пломбирование гидроксидом кальция Ca(OH)2",
	rotarySystem: "Машинная обработка NiTi системой до MAF",
	irrigation: "3% NaOCl + 17% EDTA с ультразвуковой активацией, обильное промывание 0.9% NaCl",
	radiologyControl:
		"Контрольная радиовизиография: лечебная паста Ca(OH)2 выведена на всю рабочую длину до апекса, герметичная повязка.",
	obturationTechnique: "Временная обтурация пастой Ca(OH)2",
	sealer: "Лечебная паста гидроксида кальция Ca(OH)2",
	masterApicalFile: "ISO 25 (#25 красный)",
	taper: ".06 (Конусность 6%)",
	notes: "Временная лечебная повязка гидроксидом кальция Ca(OH)2",
};

export const ALL_ENDO_PROTOCOL_PRESETS: readonly EndoProtocolPreset[] = [
	PRIMARY_ENDO_PRESET,
	RETREATMENT_ENDO_PRESET,
	OBTURATION_PERMANENT_PRESET,
	EXPRESS_APICAL_OBTURATION_PRESET,
	PULPITIS_VISIT1_PRESET,
	PULPITIS_OBTURATION_PRESET,
	PERIODONTITIS_DESTRUCTIVE_PRESET,
	PULPITIS_COMPLETE_PRESET,
	PERIODONTITIS_TEMP_PRESET,
	STANDARD_ENDO_PRESET,
	CAOH2_ENDO_PRESET,
];

// ─── УНИВЕРСАЛЬНЫЕ ПРИМЕНИТЕЛИ ПРЕСЕТОВ ─────────────────────────────────────

/**
 * Универсальный применитель любого 1-клик пресета к списку каналов.
 * Включает обязательную клиническую защиту молочного прикуса (51–85) от гуттаперчи:
 * для молочных зубов автоматически подставляются резорбируемые пасты и герметики.
 */
export function applyEndoProtocolPreset(
	preset: EndoProtocolPreset,
	canals: readonly EndoCanalData[],
	toothNumber: number,
): {
	canals: EndoCanalData[];
	irrigation: string;
	rotarySystem: string;
	radiologyControl: string;
} {
	const defaultCanals = getDefaultCanalsForTooth(toothNumber);
	const targetCanals = canals.length > 0 ? canals : defaultCanals;
	const quadrant = Math.floor(toothNumber / 10);
	const isPrimary = quadrant >= 5 && quadrant <= 8;

	const safeObturationTechnique = isPrimary
		? "Резорбируемая паста (гидроксид кальция / цинкоксидэвгенол)"
		: preset.obturationTechnique;
	const safeSealer = isPrimary
		? "Резорбируемый герметик"
		: preset.sealer;

	const updatedCanals: EndoCanalData[] = targetCanals.map((c, idx) => {
		const def = defaultCanals[idx] || defaultCanals[0];
		const defLength = getAnatomicalWorkingLength(toothNumber, c.canalName) || def?.workingLengthMm || 21.0;
		return {
			...c,
			isObliterated: Boolean(c.isObliterated),
			workingLengthMm: c.isObliterated ? 0 : (c.workingLengthMm || defLength),
			masterApicalFile: preset.masterApicalFile || c.masterApicalFile || "ISO 25 (#25 красный)",
			taper: preset.taper || c.taper || ".06 (Конусность 6%)",
			referencePoint: c.referencePoint || def?.referencePoint || "Реперный ориентир",
			obturationTechnique: safeObturationTechnique,
			sealer: safeSealer,
			notes: preset.notes,
		};
	});

	return {
		canals: updatedCanals,
		irrigation: preset.irrigation,
		rotarySystem: preset.rotarySystem,
		radiologyControl: preset.radiologyControl,
	};
}

export function applyPrimaryEndoProtocol(
	canals: readonly EndoCanalData[],
	toothNumber: number,
) {
	return applyEndoProtocolPreset(PRIMARY_ENDO_PRESET, canals, toothNumber);
}

export function applyRetreatmentEndoProtocol(
	canals: readonly EndoCanalData[],
	toothNumber: number,
) {
	return applyEndoProtocolPreset(RETREATMENT_ENDO_PRESET, canals, toothNumber);
}

export function applyObturationPermanentProtocol(
	canals: readonly EndoCanalData[],
	toothNumber: number,
) {
	return applyEndoProtocolPreset(OBTURATION_PERMANENT_PRESET, canals, toothNumber);
}

export function applyExpressApicalEndoProtocol(
	canals: readonly EndoCanalData[],
	toothNumber: number,
) {
	return applyEndoProtocolPreset(EXPRESS_APICAL_OBTURATION_PRESET, canals, toothNumber);
}

export function applyPulpitisVisit1Protocol(
	canals: readonly EndoCanalData[],
	toothNumber: number,
) {
	return applyEndoProtocolPreset(PULPITIS_VISIT1_PRESET, canals, toothNumber);
}

export function applyPulpitisObturationProtocol(
	canals: readonly EndoCanalData[],
	toothNumber: number,
) {
	return applyEndoProtocolPreset(PULPITIS_OBTURATION_PRESET, canals, toothNumber);
}

export function applyPeriodontitisDestructiveProtocol(
	canals: readonly EndoCanalData[],
	toothNumber: number,
) {
	return applyEndoProtocolPreset(PERIODONTITIS_DESTRUCTIVE_PRESET, canals, toothNumber);
}

export function applyPulpitisProtocol(
	canals: readonly EndoCanalData[],
	toothNumber: number,
) {
	return applyEndoProtocolPreset(PULPITIS_COMPLETE_PRESET, canals, toothNumber);
}

export function applyPulpitisCompleteProtocol(
	canals: readonly EndoCanalData[],
	toothNumber: number,
) {
	return applyEndoProtocolPreset(PULPITIS_COMPLETE_PRESET, canals, toothNumber);
}

export function applyPeriodontitisTempProtocol(
	canals: readonly EndoCanalData[],
	toothNumber: number,
) {
	return applyEndoProtocolPreset(PERIODONTITIS_TEMP_PRESET, canals, toothNumber);
}

export function applyStandardEndoProtocol(
	canals: readonly EndoCanalData[],
	toothNumber: number,
) {
	return applyEndoProtocolPreset(STANDARD_ENDO_PRESET, canals, toothNumber);
}

export function applyCaOh2EndoProtocol(
	canals: readonly EndoCanalData[],
	toothNumber: number,
) {
	return applyEndoProtocolPreset(CAOH2_ENDO_PRESET, canals, toothNumber);
}

// ─── ГЕНЕРАЦИЯ ОФИЦИАЛЬНОЙ ДОКУМЕНТАЦИИ 043/у (БЕЗ ЭМОДЗИ) ───────────────────

/**
 * Генерация текстовой таблицы учета рабочей длины корневых каналов для Формы 043/у.
 * Строго официальный стиль (ноль эмодзи).
 */
export function generateEndoCanalsTable043(canals: readonly EndoCanalData[]): string {
	const header = [
		"┌──────────────┬─────────────────────────────┬─────────────┬─────────────┬──────────────────────────────┐",
		"│ Канал        │ Реперный ориентир           │ Длина (WL)  │ Мастер-файл │ Метод обтурации / Силер      │",
		"├──────────────┼─────────────────────────────┼─────────────┼─────────────┼──────────────────────────────┤",
	];

	const rows = canals.map((c) => {
		const mafMatch = String(c.masterApicalFile).match(/(?:ISO\s*\d+|#\d+|\d+)/i);
		const mafClean = mafMatch ? mafMatch[0] : c.masterApicalFile;
		const taperMatch = String(c.taper).match(/\.\d+/);
		const taperClean = taperMatch ? taperMatch[0] : c.taper;
		const mafFormatted = `${mafClean || "—"}/${taperClean || ""}`.trim();
		const lengthStr = c.isObliterated
			? "Облитерирован"
			: c.workingLengthMm
				? `${c.workingLengthMm} мм`
				: "—";
		const obt = c.obturationTechnique
			? `${c.obturationTechnique}${c.sealer ? ` + ${c.sealer}` : ""}`
			: "—";

		const colCanal = (c.canalName || "—").padEnd(12);
		const colRef = (c.referencePoint || "—").slice(0, 27).padEnd(27);
		const colWl = lengthStr.padEnd(11);
		const colMaf = mafFormatted.padEnd(11);
		const colObt = obt.slice(0, 28).padEnd(28);

		return `│ ${colCanal} │ ${colRef} │ ${colWl} │ ${colMaf} │ ${colObt} │`;
	});

	const footer = "└──────────────┴─────────────────────────────┴─────────────┴─────────────┴──────────────────────────────┘";

	return [
		"Таблица учёта рабочей длины корневых каналов (протокол лечения):",
		...header,
		...rows,
		footer,
	].join("\n");
}

export const generateEndoCanalsTable = generateEndoCanalsTable043;
/** Канонический алиас без советского канцелярита "043/у" (Мандаты 8x, 8ap) */
export const generateEndoClinicalProtocolTable = generateEndoCanalsTable043;

export function formatEndoCanalsTable043(
	canals: readonly EndoCanalData[],
	options?: {
		readonly apexLocatorModel?: string | undefined;
		readonly radiologyControl?: string | undefined;
	},
): string {
	const table = generateEndoCanalsTable043(canals);
	const apex = options?.apexLocatorModel || "Электронный апекслокатор (Apex 0.0)";
	const rad = options?.radiologyControl || "Контрольная визиография: каналы обтурированы гомогенно до физиологического апекса";

	return [
		table,
		`Контроль рабочей длины: ${apex}`,
		`Рентгенологический контроль: ${rad}`,
	].join("\n");
}

export const formatEndoCanalsTable = formatEndoCanalsTable043;
/** Канонический алиас без советского канцелярита "043/у" (Мандаты 8x, 8ap) */
export const formatEndoClinicalProtocolTable = formatEndoCanalsTable043;

/**
 * Каноническая генерация структурированного протокола эндодонтии для медицинской карты приёма / дневника визита.
 * Без советского канцелярита («043/у»), ноль эмодзи, точность медицинских формулировок и стандарты СтАР (Мандаты 8e, 8x, 8ap).
 */
export function formatEndoClinicalDiaryProtocol(params: {
	toothNumber: number;
	toothTitle?: string;
	canals: readonly EndoCanalData[];
	irrigation?: string;
	rotarySystem?: string;
	apexLocator?: string;
	radiologyControl?: string;
	/**
	 * @deprecated Use radiologyControl instead.
	 */
	xrayControl?: string;
	notes?: string;
}): string {
	const { toothNumber, canals } = params;
	const toothDisplay = params.toothTitle || `Зуб ${toothNumber}`;

	const canalLines = canals.map((c) => {
		const mafMatch = String(c.masterApicalFile).match(/(?:ISO\s*\d+|#\d+|\d+)/i);
		const mafClean = mafMatch ? mafMatch[0] : c.masterApicalFile;
		const taperMatch = String(c.taper).match(/\.\d+/);
		const taperClean = taperMatch ? taperMatch[0] : c.taper;
		const lengthStr = c.workingLengthMm ? `${c.workingLengthMm} мм` : "—";
		const refStr = c.referencePoint ? ` (репер: ${c.referencePoint})` : "";
		const sealerStr = c.sealer ? `, силер: ${c.sealer}` : "";
		const notesStr = c.notes ? ` [${c.notes}]` : "";
		return `  • Канал ${c.canalName}${refStr}: WL = ${lengthStr} (апекслокатор), MAF = ${mafClean}/${taperClean}, обтурация: ${c.obturationTechnique}${sealerStr}${notesStr}`;
	});

	const canalNamesRu = canals.map((c) => c.canalName).join(", ");
	const canalDetailsRu = canals
		.map((c) => {
			const lengthStr = c.workingLengthMm ? `${c.workingLengthMm} мм` : "—";
			const mafMatch = String(c.masterApicalFile).match(/(?:ISO\s*\d+|#\d+|\d+)/i);
			const mafClean = mafMatch ? mafMatch[0] : c.masterApicalFile;
			const taperMatch = String(c.taper).match(/\.\d+/);
			const taperClean = taperMatch ? taperMatch[0] : c.taper;
			return `${c.canalName} (РД: ${lengthStr} по апекслокатору, MAF: ${mafClean}/${taperClean})`;
		})
		.join("; ");
	const obtTechnique = canals[0]?.obturationTechnique || "латеральная компакция холодной гуттаперчи";
	const sealerStr = canals[0]?.sealer ? ` с силером ${canals[0].sealer}` : "";
	const diaryNarrative =
		`Проведена инструментальная и медикаментозная обработка каналов ${canalNamesRu}: ${canalDetailsRu}. ` +
		`Корневые каналы обтурированы до физиологического апекса (${obtTechnique}${sealerStr}). ` +
		`Контрольная визиография: каналы обтурированы плотно и гомогенно до верхушки.`;

	const table = generateEndoCanalsTable043(canals);
	const irrigation =
		params.irrigation ||
		"3% NaOCl + 17% EDTA с ультразвуковой активацией (активный протокол ирригации)";
	const radiology =
		params.radiologyControl ||
		params.xrayControl ||
		"Контрольная визиография: корневые каналы обтурированы плотно, гомогенно до физиологического апекса, без выведения материала за верхушку.";
	const apexLocatorText = params.apexLocator || "Электронный апекслокатор (Apex 0.0)";
	const rotary =
		params.rotarySystem ||
		"Машинная обработка NiTi ротационной системой до MAF";

	return [
		`Протокол эндодонтического лечения (${toothDisplay}):`,
		diaryNarrative,
		"",
		"Изоляция операционного поля: коффердам. Препарирование эндодонтического доступа, раскрытие устьев каналов.",
		`Инструментальная обработка: ${rotary}.`,
		"Параметры инструментальной и медикаментозной обработки каналов:",
		...canalLines,
		"",
		table,
		"",
		`Апекслокация и контроль длины: ${apexLocatorText}.`,
		`Медикаментозная обработка: ${irrigation}. Высушивание бумажными штифтами.`,
		`Рентгенологический контроль: ${radiology}`,
	].join("\n");
}

/**
 * @deprecated Use formatEndoClinicalDiaryProtocol instead (Мандат 8x / 8ap: искоренение советского канцелярита '043/у').
 */
export const generateEndoProtocol043 = formatEndoClinicalDiaryProtocol;

// ─── 1-КЛИК ПАМЯТКА ПАЦИЕНТУ ПОСЛЕ ЛЕЧЕНИЯ КАНАЛОВ (МАНДАТЫ 8e, 8k, 8n) ───────

/**
 * 1-клик генерация структурированной памятки пациенту после эндодонтического лечения (Мандаты 8e, 8k, 8n)
 * Для мессенджеров (WhatsApp / Telegram) и печати А4.
 * Строго официальный тон без мультяшных эмодзи (Мандат 8d п. 7).
 */
export function formatEndoPatientMemo(params: EndoPatientMemoParams): string {
	const clinicName = params.clinicName.trim() || "Стоматологическая клиника";
	const clinicPhone = params.clinicPhone ? params.clinicPhone.trim() : "";
	const patientName = params.patientName.trim();
	const doctorName = params.doctorName.trim() || "______________________";
	const date = params.date || new Date().toLocaleDateString("ru-RU");
	const toothName = params.toothAnatomicalNameRu
		? `${params.toothNumber} (${params.toothAnatomicalNameRu})`
		: `зуб ${params.toothNumber}`;
	const stage = params.isPermanentObturation
		? "Постоянная трёхмерная обтурация корневых каналов гуттаперчей с герметиком"
		: "Антисептическая обработка каналов и временное пломбирование гидроксидом кальция Ca(OH)2";
	const nextVisit = params.nextVisitDays
		? `${params.nextVisitDays}`
		: params.isPermanentObturation
			? "через 10–14 дней (контрольный снимок и постоянная реставрация или коронка)"
			: "через 10–14 дней для замены лекарства или постоянного пломбирования каналов";

	return [
		`Памятка после лечения корневых каналов («${clinicName}»):`,
		...(patientName ? [`Пациент: ${patientName}`] : []),
		`Лечащий врач: ${doctorName}`,
		`Дата приёма: ${date}`,
		`Пролеченный зуб: ${toothName}`,
		`Этап лечения: ${stage}`,
		`Что делать после приёма:`,
		`1. Не ешьте 2 часа — временная пломба должна полностью затвердеть, а онемение от анестезии пройти, чтобы не прикусить щёку или язык.`,
		`2. Не жуйте твёрдую и липкую пищу (орехи, сухари, ириски) на стороне зуба до постоянной пломбы или коронки — стенки зуба ослаблены и могут сколоться.`,
		`3. Небольшая болезненность при накусывании 2–5 дней — обычная реакция после обработки каналов. Если дискомфорт мешает, примите обезболивающее, которое рекомендовал врач.`,
		`4. Следующий визит: ${nextVisit}.`,
		clinicPhone
			? `5. Срочно свяжитесь с клиникой (${clinicPhone}), если усиливается отёк десны или щеки, поднялась температура выше 38 °C или появилась пульсирующая боль.`
			: `5. Срочно свяжитесь с клиникой, если усиливается отёк десны или щеки, поднялась температура выше 38 °C или появилась пульсирующая боль.`,
	].join("\n");
}
