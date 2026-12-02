import {
	type ToothNotationMode,
	isDentalIcd10Code,
} from "@dental/shared";
import {
	type DateFormatHint,
	detectDateOrder,
	detectTableToothNotation,
	isNullToken,
	normalizeDateValue,
	normalizeEmailValue,
	normalizeGenderValue,
	normalizeMoneyValue,
	normalizeNameValue,
	normalizePhoneValue,
	normalizeSignedMoneyKopecks,
	normalizeToothCode,
} from "./valueNormalize.js";
import { isRtfText } from "./formats/rtfStripper.js";

/**
 * Статистический портрет колонки источника.
 *
 * ЗАЧЕМ ЭТО ЕСТЬ
 * Сопоставить колонку с полем по одному имени нельзя: в выгрузках попадаются
 * «F1», «Поле3», «DR», «NKART» — имя не значит ничего. Зато содержимое значит
 * почти всё: колонка, где 98% значений разбираются как российский мобильный
 * номер, — это телефон, как бы она ни называлась.
 *
 * ЗАЧЕМ ИМЕННО ПОРТРЕТ, А НЕ ЗНАЧЕНИЯ
 * Этот портрет — единственное, что уходит в языковую модель. Он не содержит ни
 * одного настоящего значения: только доли разбора, длины и МАСКИ вида
 * «99.99.9999». Отправлять ФИО и телефоны пациентов внешнему провайдеру для
 * решения задачи «как называется эта колонка» не требуется, а значит и не
 * должно происходить: врачебная тайна не обсуждается с подрядчиком ради
 * удобства разработчика.
 *
 * Портрет при этом информативнее сырых значений: доля успешного разбора по
 * каждому нормализатору — прямой ответ на вопрос «что здесь лежит».
 */

export interface ColumnProfile {
	name: string;
	/** Индекс колонки в таблице источника. */
	index: number;
	totalRows: number;
	nonEmptyCount: number;
	/** Число различных значений — отличает идентификатор от справочного поля. */
	distinctCount: number;
	minLength: number;
	maxLength: number;
	averageLength: number;
	/** Доли значений, разобравшихся соответствующим нормализатором: 0..1. */
	parseRates: {
		date: number;
		phone: number;
		money: number;
		email: number;
		personName: number;
		gender: number;
		toothCode: number;
		integer: number;
		icd10: number;
		order804n: number;
		formulaRuCompact: number;
		snilsRu: number;
		innRu: number;
		passportRu: number;
		signedMoney: number;
		rtfOrHtmlBlob: number;
	};
	composition: {
		digitRatio: number;
		cyrillicRatio: number;
		latinRatio: number;
	};
	/** Маски значений: форма без содержимого. */
	valueShapes: string[];
	/** Похоже на первичный ключ: целые числа, почти все различны, без пропусков. */
	looksLikePrimaryKey: boolean;
	/** Подсказка о порядке компонентов даты, посчитанная по всей колонке. */
	dateHint: DateFormatHint;
	/** Классификация нотации зубной формулы по всей колонке (D-10). */
	toothNotationHint: ToothNotationMode;
	/** Доминирующий тип колонки по 17 сигнатурам Stage 2. */
	inferredKind: string;
	/** Сколько отрицательных денежных значений встретилось в выборке (возвраты/долги). */
	negativeMoneyCount: number;
}

/**
 * Сколько значений брать для оценки. Полный проход по колонке в миллион строк
 * ради определения типа не нужен: доля разбора стабилизируется на первых
 * сотнях. Выборка берётся не подряд, а с шагом — начало выгрузки часто
 * отличается от середины (сначала идут старые записи с пустыми полями).
 */
const PROFILE_SAMPLE_LIMIT = 400;
const SHAPE_SAMPLE_LIMIT = 5;

function sampleValues(rows: string[][], columnIndex: number): string[] {
	const total = rows.length;
	if (total === 0) return [];
	const step = Math.max(1, Math.floor(total / PROFILE_SAMPLE_LIMIT));
	const values: string[] = [];
	for (
		let index = 0;
		index < total && values.length < PROFILE_SAMPLE_LIMIT;
		index += step
	) {
		values.push(rows[index]?.[columnIndex] ?? "");
	}
	return values;
}

/** Маска значения: форма без содержимого. */
export function maskValueShape(value: string, maxLength = 24): string {
	const truncated =
		value.length > maxLength ? `${value.slice(0, maxLength)}…` : value;
	return truncated.replace(/[\s\S]/gu, (char) => {
		if (/\d/.test(char)) return "9";
		if (/[а-яё]/.test(char)) return "а";
		if (/[А-ЯЁ]/.test(char)) return "А";
		if (/[a-z]/.test(char)) return "a";
		if (/[A-Z]/.test(char)) return "A";
		return char;
	});
}

function ratio(matched: number, total: number): number {
	return total === 0 ? 0 : matched / total;
}

const ORDER_804N_CODE_RE = /^[AB]\d{2}\.\d{2}\.\d{3}(?:\.\d{3})?$/i;
const RU_COMPACT_FORMULA_RE = /\b[1-8]\.?[1-8]\s*[-–:]\s*[А-ЯЁA-Z]{1,4}(?:\([MODVLCМОДВЛЦЯЩН]+\))?/i;
const PASSPORT_RU_RE = /^\d{2}\s?\d{2}\s+\d{6}$/;
const HTML_BLOB_RE = /<(?:p|div|br|table|span|html|body)\b[^>]*>/i;

export function isOrder804nCode(raw: string): boolean {
	return ORDER_804N_CODE_RE.test(raw.trim());
}

/** Validates 11-digit Russian SNILS checksum (modulo 101 rule). */
export function isValidSnils(raw: string): boolean {
	const digits = raw.replace(/[\s-]/g, "");
	if (!/^\d{11}$/.test(digits)) return false;
	const base = digits.slice(0, 9);
	if (Number(base) <= 1001998) return false;
	const control = Number(digits.slice(9, 11));
	let sum = 0;
	for (let i = 0; i < 9; i++) {
		sum += Number(base[i]) * (9 - i);
	}
	const rem = sum % 101;
	const expected = rem === 100 ? 0 : rem;
	return expected === control;
}

/** Validates 10-digit (legal) or 12-digit (individual) Russian INN checksum. */
export function isValidInnRu(raw: string): boolean {
	const digits = raw.trim();
	if (/^\d{10}$/.test(digits)) {
		const w = [2, 4, 10, 3, 5, 9, 4, 6, 8];
		let sum = 0;
		for (let i = 0; i < 9; i++) sum += Number(digits[i]) * (w[i] ?? 0);
		return (sum % 11) % 10 === Number(digits[9]);
	}
	if (/^\d{12}$/.test(digits)) {
		const w11 = [7, 2, 4, 10, 3, 5, 9, 4, 6, 8];
		const w12 = [3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8];
		let s11 = 0;
		for (let i = 0; i < 10; i++) s11 += Number(digits[i]) * (w11[i] ?? 0);
		let s12 = 0;
		for (let i = 0; i < 11; i++) s12 += Number(digits[i]) * (w12[i] ?? 0);
		return (s11 % 11) % 10 === Number(digits[10]) && (s12 % 11) % 10 === Number(digits[11]);
	}
	return false;
}

export function isValidPassportRu(raw: string): boolean {
	return PASSPORT_RU_RE.test(raw.trim());
}

function resolveDominantKind(
	rates: ColumnProfile["parseRates"],
	looksLikePk: boolean,
): string {
	if (looksLikePk) return "primary_key";
	const ordered: Array<[string, number]> = [
		["snils_ru", rates.snilsRu],
		["inn_ru", rates.innRu],
		["passport_ru", rates.passportRu],
		["phone_ru", rates.phone],
		["email", rates.email],
		["order_804n", rates.order804n],
		["icd10", rates.icd10],
		["formula_ru_compact", rates.formulaRuCompact],
		["rtf_or_html_blob", rates.rtfOrHtmlBlob],
		["tooth_code", rates.toothCode],
		["date_ru", rates.date],
		["money_signed", rates.signedMoney],
		["money", rates.money],
		["full_name_ru", rates.personName],
		["gender", rates.gender],
		["integer", rates.integer],
	];
	let bestName = "text";
	let bestScore = 0.5;
	for (const [kind, rate] of ordered) {
		if (rate >= bestScore) {
			bestScore = rate;
			bestName = kind;
		}
	}
	return bestName;
}

function profileColumn(
	name: string,
	index: number,
	rows: string[][],
): ColumnProfile {
	const samples = sampleValues(rows, index);
	const filled = samples.filter((value) => !isNullToken(value, false));
	const dateHint = detectDateOrder(filled);
	const toothNotationResult = detectTableToothNotation(filled, { columnName: name });

	let dateOk = 0;
	let phoneOk = 0;
	let moneyOk = 0;
	let signedMoneyOk = 0;
	let negativeMoneyCount = 0;
	let emailOk = 0;
	let nameOk = 0;
	let genderOk = 0;
	let toothOk = 0;
	let integerOk = 0;
	let icd10Ok = 0;
	let order804nOk = 0;
	let formulaRuOk = 0;
	let snilsOk = 0;
	let innOk = 0;
	let passportOk = 0;
	let rtfOrHtmlOk = 0;

	let digits = 0;
	let cyrillic = 0;
	let latin = 0;
	let characters = 0;
	let lengthSum = 0;
	let minLength = Number.MAX_SAFE_INTEGER;
	let maxLength = 0;

	const distinct = new Set<string>();
	const shapes = new Map<string, number>();

	for (const value of filled) {
		distinct.add(value);
		lengthSum += value.length;
		if (value.length < minLength) minLength = value.length;
		if (value.length > maxLength) maxLength = value.length;

		for (const char of value) {
			characters += 1;
			if (/\d/.test(char)) digits += 1;
			else if (/[А-Яа-яЁё]/.test(char)) cyrillic += 1;
			else if (/[A-Za-z]/.test(char)) latin += 1;
		}

		const shape = maskValueShape(value);
		shapes.set(shape, (shapes.get(shape) ?? 0) + 1);

		if (normalizeDateValue(value, dateHint).value !== null) dateOk += 1;
		if (normalizePhoneValue(value).value !== null) phoneOk += 1;
		if (normalizeMoneyValue(value).value !== null) moneyOk += 1;
		const signedMoney = normalizeSignedMoneyKopecks(value);
		if (signedMoney.value !== null) {
			signedMoneyOk += 1;
			if (signedMoney.value < 0) negativeMoneyCount += 1;
		}
		if (normalizeEmailValue(value).value !== null) emailOk += 1;
		if (normalizeGenderValue(value).value !== null) genderOk += 1;
		if (normalizeToothCode(value, toothNotationResult.notation).value !== null) {
			toothOk += 1;
		}
		if (/^-?\d{1,12}$/.test(value.trim())) integerOk += 1;
		if (isDentalIcd10Code(value.trim())) icd10Ok += 1;
		if (isOrder804nCode(value)) order804nOk += 1;
		if (RU_COMPACT_FORMULA_RE.test(value)) formulaRuOk += 1;
		if (isValidSnils(value)) snilsOk += 1;
		if (isValidInnRu(value)) innOk += 1;
		if (isValidPassportRu(value)) passportOk += 1;
		if (isRtfText(value) || HTML_BLOB_RE.test(value)) rtfOrHtmlOk += 1;

		const nameParsed = normalizeNameValue(value);
		if (nameParsed.value !== null) {
			const words = nameParsed.value.fullName.split(/\s+/).filter(Boolean);
			const nameLike = words.filter(
				(word) =>
					/^[\p{L}][\p{L}'’-]*$/u.test(word) ||
					/^(?:[\p{L}]\.){1,3}$/u.test(word),
			).length;
			const foreign = words.length - nameLike;
			if (nameLike >= 2 && words.length <= 5 && foreign <= 1) nameOk += 1;
		}
	}

	const total = filled.length;
	const looksLikePrimaryKey =
		total > 3 &&
		ratio(integerOk, total) > 0.98 &&
		distinct.size / total >= 0.95 &&
		ratio(total, samples.length) > 0.95;

	const topShapes = [...shapes.entries()]
		.sort((left, right) => right[1] - left[1])
		.slice(0, SHAPE_SAMPLE_LIMIT)
		.map(([shape]) => shape);

	const parseRates: ColumnProfile["parseRates"] = {
		date: ratio(dateOk, total),
		phone: ratio(phoneOk, total),
		money: ratio(moneyOk, total),
		email: ratio(emailOk, total),
		personName: ratio(nameOk, total),
		gender: ratio(genderOk, total),
		toothCode: ratio(toothOk, total),
		integer: ratio(integerOk, total),
		icd10: ratio(icd10Ok, total),
		order804n: ratio(order804nOk, total),
		formulaRuCompact: ratio(formulaRuOk, total),
		snilsRu: ratio(snilsOk, total),
		innRu: ratio(innOk, total),
		passportRu: ratio(passportOk, total),
		signedMoney: ratio(signedMoneyOk, total),
		rtfOrHtmlBlob: ratio(rtfOrHtmlOk, total),
	};

	return {
		name,
		index,
		totalRows: rows.length,
		nonEmptyCount: total,
		distinctCount: distinct.size,
		minLength: total === 0 ? 0 : minLength,
		maxLength,
		averageLength: total === 0 ? 0 : Math.round((lengthSum / total) * 10) / 10,
		parseRates,
		composition: {
			digitRatio: ratio(digits, characters),
			cyrillicRatio: ratio(cyrillic, characters),
			latinRatio: ratio(latin, characters),
		},
		valueShapes: topShapes,
		looksLikePrimaryKey,
		dateHint,
		toothNotationHint: toothNotationResult.notation,
		inferredKind: resolveDominantKind(parseRates, looksLikePrimaryKey),
		negativeMoneyCount,
	};
}

export function profileTable(
	columns: string[],
	rows: string[][],
): ColumnProfile[] {
	return columns.map((name, index) => profileColumn(name, index, rows));
}

/**
 * Краткая сводка портрета для языковой модели и для отчёта оператору.
 *
 * Формат намеренно плотный: модель получает десятки колонок в одном запросе, и
 * многословное описание каждой только размывает внимание. Настоящих значений
 * здесь нет — только доли, длины и маски.
 */
export function describeColumnForModel(profile: ColumnProfile): string {
	const rates = Object.entries(profile.parseRates)
		.filter(([, rate]) => rate >= 0.5)
		.map(([kind, rate]) => `${kind}=${Math.round(rate * 100)}%`)
		.join(" ");

	const fillRate =
		profile.totalRows === 0
			? 0
			: Math.round(
					(profile.nonEmptyCount /
						Math.min(profile.totalRows, PROFILE_SAMPLE_LIMIT)) *
						100,
				);

	const parts = [
		`имя="${profile.name}"`,
		`заполнено=${fillRate}%`,
		`различных=${profile.distinctCount}`,
		`длина=${profile.minLength}-${profile.maxLength}`,
	];
	if (rates) parts.push(`разбор: ${rates}`);
	if (profile.looksLikePrimaryKey) parts.push("похоже на первичный ключ");
	if (profile.valueShapes.length > 0)
		parts.push(`маски: ${profile.valueShapes.slice(0, 3).join(" | ")}`);

	return parts.join("; ");
}
