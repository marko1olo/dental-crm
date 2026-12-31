/**
 * money.ts — Canonical Dental Money & Exact Kopecks Arithmetic Engine.
 *
 * Fully compliant with Mandate 8b (Money and legal documents are exact to the kopeck)
 * and Mandate 8s (Law of the Single Indivisible Authority).
 *
 * Holds:
 * 1. Zod schemas for ruble values with exact kopeck precision (moneyRubSchema, positiveMoneyRubSchema, nonNegativeMoneyRubSchema).
 * 2. Exact integer kopeck arithmetic without IEEE-754 floating-point drift (parseKopecks, rublesToKopecks, sumKopecks, multiplyKopecks, splitKopecks, etc.).
 * 3. Exact formatting helpers (formatKopecksRu, formatKopecksToRubles, formatKopecksToRubExact, moneyRub).
 * 4. Exact global discount allocation (allocateGlobalDiscountCents).
 */

import { z } from "zod";
import { kopecksToWordsRu } from "./moneyWordsCore.js";
import { roundMinorUnitsHalfUpToDigits, type MinorUnitDigits } from "./intl/currencySpecs.js";

/**
 * Денежная сумма в рублях с копейками.
 *
 * Раньше суммы объявлялись `z.number().int()`, и клиника не могла принять ни
 * 1500,50, ни 0,50: дробное значение отвергалось на входе схемой, а колонка в
 * базе была integer. Теперь копейки допустимы, но строго две: три знака после
 * запятой — это не деньги, а ошибка ввода или сломанный расчёт, и молча
 * округлять их нельзя.
 *
 * Проверка идёт на копейках целым числом. Сравнение вида `value % 0.01 === 0`
 * на двоичной плавающей точке неверно: 1500.5 % 0.01 не ноль.
 */
const kopecksAreExact = (value: number) =>
	typeof value === "number" &&
	Number.isFinite(value) &&
	!Number.isNaN(value) &&
	Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;

export const moneyRubSchema = z.number().refine(kopecksAreExact, {
	message: "сумма указывается с точностью до копейки",
});

export const positiveMoneyRubSchema = moneyRubSchema.refine(
	(value) => typeof value === "number" && Number.isFinite(value) && !Number.isNaN(value) && value > 0,
	{
		message: "сумма должна быть больше нуля",
	},
);

export const nonNegativeMoneyRubSchema = moneyRubSchema.refine(
	(value) => typeof value === "number" && Number.isFinite(value) && !Number.isNaN(value) && value >= 0,
	{
		message: "сумма не может быть отрицательной",
	},
);

function normalizeKopecksToBigInt(kopecks: number | bigint | null | undefined): bigint | null {
	if (typeof kopecks === "bigint") return kopecks;
	if (typeof kopecks === "number" && Number.isFinite(kopecks)) {
		return BigInt(Math.round(kopecks));
	}
	return null;
}

function splitBigIntKopecks(kopecks: bigint): {
	readonly negative: boolean;
	readonly wholeStr: string;
	readonly fracStr: string;
	readonly hasCents: boolean;
} {
	const negative = kopecks < 0n;
	const abs = negative ? -kopecks : kopecks;
	const padded = abs.toString(10).padStart(3, "0");
	const wholeStr = padded.slice(0, -2);
	const fracStr = padded.slice(-2);
	return { negative, wholeStr, fracStr, hasCents: fracStr !== "00" };
}

function groupDigitsWithSeparator(digits: string, separator: string): string {
	let result = "";
	for (let i = 0; i < digits.length; i++) {
		if (i > 0 && (digits.length - i) % 3 === 0) {
			result += separator;
		}
		result += digits[i] ?? "";
	}
	return result;
}

/**
 * Форматирует целые копейки в строку рублей с двумя знаками ("150.00", "-150.99").
 * Чистый BigInt string-slicing: 0 float `/ 100`, 0 потерь точности при > Number.MAX_SAFE_INTEGER.
 */
export function formatKopecksToRubles(kopecks: number | bigint): string {
	const val = normalizeKopecksToBigInt(kopecks);
	if (val === null) return "0.00";
	const { negative, wholeStr, fracStr } = splitBigIntKopecks(val);
	return `${negative ? "-" : ""}${wholeStr}.${fracStr}`;
}

export const formatKopecksToRubExact = formatKopecksToRubles;

/** Копейки. Ровно целое число (брендированный тип компилятора DENTE); отрицательное значение — долг. */
declare const KopecksBrand: unique symbol;
export type Kopecks = number & { readonly [KopecksBrand]?: "Kopecks" };

/**
 * Строго проверяет, что число является конечным целым числом копеек (защита от IEEE-754 float drift).
 * При наличии дробной части, NaN или бесконечности выбрасывает исключение с детальным описанием ошибки.
 */
export function assertIntegerKopecks(val: number | bigint): asserts val is Kopecks {
	if (typeof val === "bigint") {
		if (val > BigInt(Number.MAX_SAFE_INTEGER) || val < BigInt(Number.MIN_SAFE_INTEGER)) {
			throw new RangeError(`Сумма ${val} копеек выходит за пределы безопасного диапазона целых чисел (Number.isSafeInteger).`);
		}
		return;
	}
	if (typeof val !== "number" || !Number.isFinite(val) || Number.isNaN(val) || !Number.isInteger(val)) {
		throw new Error(
			`Копейки должны быть конечным целым числом, получено: ${val}. Недопустимо использовать дробные числа (float) для денег.`,
		);
	}
	if (!Number.isSafeInteger(val)) {
		throw new RangeError(`Сумма ${val} копеек выходит за пределы безопасного диапазона целых чисел (Number.isSafeInteger).`);
	}
}

/**
 * Валидирует и возвращает значение как строго брендированный тип Kopecks.
 */
export function toExactKopecks(val: number | bigint): Kopecks {
	if (typeof val === "bigint") {
		assertIntegerKopecks(val);
		const num = Number(val);
		assertIntegerKopecks(num);
		return num;
	}
	assertIntegerKopecks(val);
	return val;
}

/**
 * Сложение двух значений копеек со строгой целочисленной защитой.
 */
export function kopecksAdd(a: Kopecks, b: Kopecks): Kopecks {
	assertIntegerKopecks(a);
	assertIntegerKopecks(b);
	const res = a + b;
	assertIntegerKopecks(res);
	return res;
}

/**
 * Вычитание двух значений копеек со строгой целочисленной защитой.
 */
export function kopecksSub(a: Kopecks, b: Kopecks): Kopecks {
	assertIntegerKopecks(a);
	assertIntegerKopecks(b);
	const res = a - b;
	assertIntegerKopecks(res);
	return res;
}

/**
 * Умножение копеек на коэффициент с математически строгим округлением Math.round() без накопления погрешностей.
 */
export function kopecksMul(a: Kopecks, factor: number): Kopecks {
	assertIntegerKopecks(a);
	if (typeof factor !== "number" || !Number.isFinite(factor) || Number.isNaN(factor)) {
		throw new Error(`Множитель должен быть конечным числом, получено: ${factor}`);
	}
	const res = Math.round(a * factor);
	assertIntegerKopecks(res);
	return res;
}

/**
 * Деление копеек на делитель со строгим математическим округлением Math.round().
 */
export function kopecksDiv(a: Kopecks, divisor: number): Kopecks {
	assertIntegerKopecks(a);
	if (typeof divisor !== "number" || !Number.isFinite(divisor) || Number.isNaN(divisor) || divisor === 0) {
		throw new Error(`Делитель должен быть ненулевым конечным числом, получено: ${divisor}`);
	}
	const res = Math.round(a / divisor);
	assertIntegerKopecks(res);
	return res;
}

const KOPECKS_IN_RUBLE = 100;

/**
 * Максимальный абсолютный модуль суммы в рублях, гарантирующий безопасное
 * целочисленное представление в копейках (`Math.floor(Number.MAX_SAFE_INTEGER / 100)`).
 */
export const MAX_SAFE_RUB_ABS = 90_071_992_547_409;

/**
 * Неразрывный пробел (U+00A0) для разрядов и знака рубля: иначе строка может
 * разорваться посередине суммы или оставить "₽" на следующей строке.
 *
 * Записано escape-последовательностью намеренно. Невидимый U+00A0 в исходнике
 * не отличить от обычного пробела глазами — на этом уже спотыкались тесты.
 */
export const RU_MONEY_NBSP = " ";

/** Типографский минус (U+2212), а не дефис: у дефиса другая ширина. */
export const RU_MONEY_MINUS = "−";

/**
 * Разбирает денежное значение из базы в копейки без плавающей точки.
 *
 * Принимает то, что реально приходит из драйвера: строку от `numeric`, число от
 * `integer`, либо null. Строка разбирается регулярным выражением — parseFloat
 * уже на этом шаге внёс бы погрешность.
 *
 * Дробная часть длиннее двух знаков — ошибка, а не повод округлить молча:
 * в базе таких значений быть не должно (numeric(12, 2)), и если они появились,
 * это повреждение данных, о котором нужно узнать.
 */
export function parseKopecks(
	value: string | number | null | undefined,
): Kopecks {
	if (value === null || value === undefined || value === "") return toExactKopecks(0);

	if (typeof value === "number") {
		if (!Number.isFinite(value) || Number.isNaN(value)) {
			throw new Error(`Денежное значение не является числом: ${value}`);
		}
		// Колонки integer хранят целые рубли — тут перевод точный.
		if (Number.isInteger(value)) return toExactKopecks(value * KOPECKS_IN_RUBLE);
		// Нецелое число уже прошло через плавающую точку. Приводим через строку
		// с двумя знаками: это ровно то, что записалось бы в numeric(12, 2).
		return parseKopecks(value.toFixed(2));
	}

	const text = value.trim();
	const match = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(text);
	if (!match) {
		throw new Error(`Не похоже на денежное значение: "${value}"`);
	}
	const [, sign, whole, fraction = ""] = match;
	const kopecks =
		Number(whole) * KOPECKS_IN_RUBLE + Number(fraction.padEnd(2, "0"));
	const result = sign ? -kopecks : kopecks;
	return toExactKopecks(result);
}

const STRICT_WHITESPACE_RE = /[\s\u00a0\u202f]+/g;
const STRICT_DECIMAL_RE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;
const STRICT_INT_10_RE = /^[+-]?\d+$/;
const STRICT_HEX_RE = /^[0-9a-fA-F]+$/;

function normalizeStrictNumericToken(raw: string): string {
	return raw
		.replace(STRICT_WHITESPACE_RE, "")
		.replace(/\u2212/g, "-")
		.replace(/,/g, ".");
}

/**
 * Строгий парсер конечного числа (SSOT против `Number(...) || 0` и `parseFloat(...) || 0`).
 * Понимает русские разрядные пробелы (`"15 000"`, `"15\u00A0000,50"`), запятую и типографский минус.
 * Для пустых строк, мусора (`"abc"`, `"12px"`), `NaN` и `Infinity` возвращает `null` вместо тихого `0`.
 */
export function parseStrictFiniteNumber(value: unknown): number | null {
	if (typeof value === "number") {
		if (!Number.isFinite(value)) return null;
		return Object.is(value, -0) ? 0 : value;
	}
	if (typeof value === "bigint") {
		const num = Number(value);
		return Number.isFinite(num) ? num : null;
	}
	if (typeof value !== "string") return null;
	const normalized = normalizeStrictNumericToken(value);
	if (normalized.length === 0 || !STRICT_DECIMAL_RE.test(normalized)) {
		return null;
	}
	const parsed = Number(normalized);
	if (!Number.isFinite(parsed)) return null;
	return Object.is(parsed, -0) ? 0 : parsed;
}

/**
 * Строгий парсер целого числа по основанию 10 (или 16 для hex-байтов).
 * Возвращает `null` на пустых/некорректных строках вместо тихого `parseInt(...) || 0`.
 */
export function parseStrictInteger(value: unknown, radix: 10 | 16 = 10): number | null {
	if (typeof value === "number") {
		if (!Number.isFinite(value) || !Number.isInteger(value)) return null;
		return Object.is(value, -0) ? 0 : value;
	}
	if (typeof value === "bigint") {
		if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
			return null;
		}
		return Number(value);
	}
	if (typeof value !== "string") return null;
	if (radix === 16) {
		const cleaned = value.trim();
		if (cleaned.length === 0 || !STRICT_HEX_RE.test(cleaned)) return null;
		const parsed = Number.parseInt(cleaned, 16);
		return Number.isSafeInteger(parsed) ? parsed : null;
	}
	const normalized = value.replace(STRICT_WHITESPACE_RE, "").replace(/\u2212/g, "-");
	if (normalized.length === 0 || !STRICT_INT_10_RE.test(normalized)) return null;
	const parsed = Number.parseInt(normalized, 10);
	if (!Number.isSafeInteger(parsed)) return null;
	return Object.is(parsed, -0) ? 0 : parsed;
}

/**
 * Строгий парсер суммы в рублях в целые копейки без тихого `"" -> 0`.
 * Понимает `"15 000"`, `"15\u00A0000,50"`, `15000.5`.
 * Для `null`, `undefined`, пустой строки, `"abc"` или >2 знаков после запятой возвращает `null`.
 */
export function parseStrictRublesToKopecks(
	value: unknown,
): Kopecks | null {
	if (value === null || value === undefined) return null;
	if (typeof value === "number") {
		if (!Number.isFinite(value)) return null;
		return safeParseKopecks(value);
	}
	if (typeof value !== "string") return null;
	let normalized = normalizeStrictNumericToken(value);
	if (normalized.length === 0) return null;
	if (normalized.startsWith("+")) {
		normalized = normalized.slice(1);
	}
	if (normalized.length === 0) return null;
	return safeParseKopecks(normalized);
}

/**
 * Безопасный парсинг копеек без исключений (возвращает null при некорректной строке).
 */
export function safeParseKopecks(
	value: string | number | null | undefined,
): Kopecks | null {
	if (value === null || value === undefined || value === "") return toExactKopecks(0);
	if (typeof value === "number") {
		if (!Number.isFinite(value) || Number.isNaN(value)) return null;
		if (Number.isInteger(value)) return toExactKopecks(value * KOPECKS_IN_RUBLE);
		return safeParseKopecks(value.toFixed(2));
	}
	const text = value.replace(/[\s\u00a0\u202f]+/g, "").replace(",", ".");
	if (text === "") return toExactKopecks(0);
	const match = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(text);
	if (!match) return null;
	const [, sign, whole, fraction = ""] = match;
	const kopecks =
		Number(whole) * KOPECKS_IN_RUBLE + Number(fraction.padEnd(2, "0"));
	const result = sign ? -kopecks : kopecks;
	return toExactKopecks(result);
}

/** Рубли → копейки с защитой от нецелых чисел и плавающей точки (округление до копейки). */
export function rublesToKopecks(rubles: number): Kopecks {
	if (typeof rubles !== "number" || !Number.isFinite(rubles) || Number.isNaN(rubles)) {
		throw new Error(`Ожидалось число рублей, получено ${rubles}`);
	}
	return toExactKopecks(Math.round(rubles * KOPECKS_IN_RUBLE));
}

/** Алиас rublesToKopecks для обратной совместимости и быстрого импорта */
export const rubToKopecks = rublesToKopecks;

const MAX_SAFE_KOPECKS_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE_KOPECKS_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);

/**
 * Преобразование целочисленных копеек в число рублей с плавающей точкой (округление до 2 знаков).
 * Для NaN/Infinity сохраняет контракт (возвращает 0); для значений number И bigint
 * вне безопасного диапазона ±Number.MAX_SAFE_INTEGER бросает RangeError (исключая тихую
 * потерю копеек вроде 9007199254740993n → 90071992547409.92).
 */
export function kopecksToRubles(kopecks: number | bigint): number {
	if (typeof kopecks === "bigint") {
		if (kopecks > MAX_SAFE_KOPECKS_BIGINT || kopecks < MIN_SAFE_KOPECKS_BIGINT) {
			throw new RangeError(
				`Сумма ${kopecks} копеек выходит за пределы безопасного диапазона целых чисел (Number.isSafeInteger).`,
			);
		}
		return Number(kopecks) / KOPECKS_IN_RUBLE;
	}
	if (typeof kopecks !== "number" || !Number.isFinite(kopecks) || Number.isNaN(kopecks)) return 0;
	const rounded = Math.round(kopecks);
	if (!Number.isSafeInteger(rounded)) {
		throw new RangeError(
			`Сумма ${kopecks} копеек выходит за пределы безопасного диапазона целых чисел (Number.isSafeInteger).`,
		);
	}
	return rounded / KOPECKS_IN_RUBLE;
}

/** Алиас kopecksToRubles для обратной совместимости и быстрого импорта */
export const kopecksToRub = kopecksToRubles;

/**
 * Копейки → строка для записи в колонку numeric(12, 2).
 *
 * Именно строка: передать сюда number значило бы снова пустить деньги через
 * double по пути в драйвер. Поддерживает как Kopecks (number), так и bigint из БД Postgres.
 */
export function kopecksToNumericString(kopecks: Kopecks | bigint): string {
	assertWholeKopecks(kopecks);
	const val = typeof kopecks === "bigint" ? kopecks : BigInt(kopecks);
	const { negative, wholeStr, fracStr } = splitBigIntKopecks(val);
	return `${negative ? "-" : ""}${wholeStr}.${fracStr}`;
}

/**
 * Formats integer kopecks (`bigint | number`) as an editable plain decimal ruble string
 * without IEEE-754 float drift or `Number(bigint)` precision loss
 * (e.g. `150000n -> "1500"`, `150050n -> "1500.5"`, `150055n -> "1500.55"`, `-150000n -> "-1500"`, `0n -> "0"`).
 * Throws `RangeError` for unsafe `number` inputs (including floats rounding above `Number.MAX_SAFE_INTEGER`)
 * and `Error` for `NaN`/`Infinity`.
 */
export function formatKopecksForInput(kopecks: bigint | number): string {
	let whole: bigint | Kopecks;
	if (typeof kopecks === "bigint") {
		whole = kopecks;
	} else {
		if (!Number.isFinite(kopecks)) {
			throw new Error(
				`Копейки должны быть конечным числом, получено: ${kopecks}`,
			);
		}
		const rounded = Math.round(kopecks);
		whole = toExactKopecks(Object.is(rounded, -0) ? 0 : rounded);
	}
	const raw = kopecksToNumericString(whole);
	if (raw.endsWith(".00")) return raw.slice(0, -3);
	if (raw.endsWith("0")) return raw.slice(0, -1);
	return raw;
}

/** Целые рубли из копеек. Бросает, если копейки не делятся на 100 без остатка. */
export function kopecksToWholeRubles(kopecks: Kopecks | bigint): number {
	assertWholeKopecks(kopecks);
	const num = typeof kopecks === "bigint" ? Number(kopecks) : kopecks;
	if (num % KOPECKS_IN_RUBLE !== 0) {
		throw new Error(
			`Сумма ${kopecksToNumericString(toExactKopecks(num))} руб. содержит копейки и не может быть выражена целыми рублями`,
		);
	}
	return num / KOPECKS_IN_RUBLE;
}

/** Сумма нескольких значений. Точная: аккумулятор BigInt исключает потерю битов IEEE-754. */
export function sumKopecks(values: readonly (Kopecks | bigint)[]): Kopecks {
	let total = 0n;
	for (const value of values) {
		assertWholeKopecks(value);
		total += typeof value === "bigint" ? value : BigInt(value);
	}
	if (total > MAX_SAFE_KOPECKS_BIGINT || total < MIN_SAFE_KOPECKS_BIGINT) {
		throw new RangeError(
			`Сумма ${total} копеек выходит за пределы безопасного диапазона целых чисел (Number.isSafeInteger).`,
		);
	}
	return toExactKopecks(total);
}

/** Сумма двух значений копеек. Точная: складываются целые. */
export function addKopecks(a: Kopecks, b: Kopecks): Kopecks {
	return kopecksAdd(a, b);
}

/** Цена за единицу × количество. Количество обязано быть целым. */
export function multiplyKopecks(unit: Kopecks, quantity: number): Kopecks {
	assertWholeKopecks(unit);
	if (!Number.isInteger(quantity) || quantity < 0) {
		throw new Error(
			`Количество должно быть целым неотрицательным, получено ${quantity}`,
		);
	}
	return toExactKopecks(unit * quantity);
}

/** Цена за единицу × дробное количество (граммы, миллилитры). Округляет до целых копеек. */
export function multiplyKopecksFractional(
	unit: Kopecks,
	quantity: number,
): Kopecks {
	assertWholeKopecks(unit);
	if (!Number.isFinite(quantity) || quantity < 0) {
		throw new Error(
			`Количество должно быть конечным неотрицательным числом, получено ${quantity}`,
		);
	}
	return toExactKopecks(Math.round(unit * quantity));
}

/**
 * Доля от суммы по проценту — для страхового покрытия и скидок.
 *
 * ПРОЦЕНТНЫЙ КОНТРАКТ (осознанное решение, не баг):
 *
 * `percentageOfKopecks` — ОКРУГЛЕНИЕ ВНИЗ (Math.trunc). Домен: страховое
 * покрытие. Семантика «клиника платит не больше, чем причитается»: покрытие
 * не должно превысить исходную сумму из-за округления вверх, остаток
 * отбрасывается в пользу клиники. Расхождение с `calculatePercentDiscountKopecks`
 * на ±1 копейку на дробных долях — ЗАДАУМАННО, это разные доменные семантики,
 * а не ошибка.
 *
 * Процент задаётся в базисных пунктах (1% = 100 б.п.), чтобы не тащить в расчёт
 * дробное число.
 */
export function percentageOfKopecks(
	amount: Kopecks,
	basisPoints: number,
): Kopecks {
	assertWholeKopecks(amount);
	if (!Number.isInteger(basisPoints) || basisPoints < 0) {
		throw new Error(
			`Процент должен быть целым в базисных пунктах, получено ${basisPoints}`,
		);
	}
	return toExactKopecks(Math.trunc((amount * basisPoints) / 10_000));
}

/**
 * BigInt-вариант `percentageOfKopecks` без промежуточного `Number(...)`:
 * защищает от потери точности при `amount * basisPoints > Number.MAX_SAFE_INTEGER`.
 * Семантика совпадает с `percentageOfKopecks` (усечение к нулю, деление на 10_000n).
 */
export function percentageOfKopecksBigInt(
	amountKopecks: bigint,
	basisPoints: number,
): bigint {
	if (!Number.isInteger(basisPoints) || basisPoints < 0) {
		throw new Error(
			`Процент должен быть целым в базисных пунктах, получено ${basisPoints}`,
		);
	}
	return (amountKopecks * BigInt(basisPoints)) / 10_000n;
}

/**
 * Преобразование процента (например, 15 или 15.5) в целое количество базисных пунктов (1500 или 1550).
 * 1% = 100 базисных пунктов (10 000 б.п. = 100%).
 */
export function basisPointsFromPercent(percent: number): number {
	if (!Number.isFinite(percent) || percent < 0) return 0;
	return Math.round(percent * 100);
}

/**
 * BigInt-вариант расчёта процентной скидки (half-up округление в базисных пунктах)
 * без промежуточного `Number(...)` и потерь точности IEEE-754 выше `Number.MAX_SAFE_INTEGER`.
 *
 * Доменная семантика совпадает с `calculatePercentDiscountKopecks` (round half-up),
 * сохраняя осознанную 1-копеечную разницу с `percentageOfKopecksBigInt` (trunc).
 */
export function calculatePercentDiscountKopecksBigInt(
	amountKopecks: bigint,
	percent: number,
): bigint {
	if (amountKopecks <= 0n || !Number.isFinite(percent) || percent <= 0) {
		return 0n;
	}
	const safePercent = Math.min(100, percent);
	if (safePercent >= 100) {
		return amountKopecks;
	}
	const basisPoints = BigInt(basisPointsFromPercent(safePercent));
	if (basisPoints <= 0n) {
		return 0n;
	}
	if (basisPoints >= 10_000n) {
		return amountKopecks;
	}
	return (amountKopecks * basisPoints + 5_000n) / 10_000n;
}

/**
 * Вычисляет точную процентную скидку от суммы в копейках.
 *
 * ПРОЦЕНТНЫЙ КОНТРАКТ (осознанное решение, не баг):
 *
 * `calculatePercentDiscountKopecks` — МАТЕМАТИЧЕСКОЕ ОКРУГЛЕНИЕ (Math.round,
 * half-up). Домен: скидки. Семантика «скидка не обирает у пациента копейку
 * из-за trunc-остатка»: при 15% от 15 050 коп. точное значение — 2257,5,
 * здесь скидка — 2258 (round), тогда как `percentageOfKopecks` дал бы 2257
 * (trunc). Расхождение в 1 копейку — ЗАДАУМАННАЯ доменная разница между
 * страховкой (trunc) и скидкой (round), НЕ дефект; менял его нельзя —
 * потребители каждого семантического домена рассчитаны на свою функцию.
 *
 * Принимает процент от 0 до 100, исключая операции `* 0.01` с float-дрейфом IEEE-754.
 * Для `bigint` и целых безопасных `number` считает через `BigInt` и проверяет результат
 * через `assertIntegerKopecks` (`RangeError` при выходе за пределы `Number.isSafeInteger`).
 */
export function calculatePercentDiscountKopecks(
	amountKopecks: number | bigint,
	percent: number,
): number {
	if (!Number.isFinite(percent) || percent <= 0) {
		return 0;
	}
	if (typeof amountKopecks === "bigint") {
		const discount = calculatePercentDiscountKopecksBigInt(amountKopecks, percent);
		assertIntegerKopecks(discount);
		return Number(discount);
	}
	if (!Number.isFinite(amountKopecks) || amountKopecks <= 0) {
		return 0;
	}
	if (Number.isSafeInteger(amountKopecks)) {
		const discount = calculatePercentDiscountKopecksBigInt(BigInt(amountKopecks), percent);
		assertIntegerKopecks(discount);
		return Number(discount);
	}
	if (Number.isInteger(amountKopecks)) {
		throw new RangeError(
			`Сумма ${amountKopecks} копеек выходит за пределы безопасного диапазона целых чисел (Number.isSafeInteger).`,
		);
	}
	const safePercent = Math.min(100, Math.max(0, percent));
	const basisPoints = basisPointsFromPercent(safePercent);
	return Math.round((amountKopecks * basisPoints) / 10_000);
}

function toExactBigIntIfInteger(value: number | bigint): bigint | null {
	if (typeof value === "bigint") return value;
	if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
	return null;
}

/**
 * Вычисляет процент скидки в виде форматированной строки (например, "15.00" или "0.00")
 * по валовой сумме и размеру скидки в копейках, предотвращая потерю точности IEEE-754 float.
 * Для `bigint` и целых безопасных `number` выполняется строго в `BigInt` (без `Number(bigint)`).
 */
export function formatDiscountPercent(
	grossKopecks: number | bigint,
	discountKopecks: number | bigint,
): string {
	if (
		(typeof grossKopecks === "number" && (!Number.isFinite(grossKopecks) || grossKopecks <= 0)) ||
		(typeof discountKopecks === "number" && (!Number.isFinite(discountKopecks) || discountKopecks <= 0))
	) {
		return "0.00";
	}
	const grossBig = toExactBigIntIfInteger(grossKopecks);
	const discBig = toExactBigIntIfInteger(discountKopecks);
	if (grossBig !== null && discBig !== null) {
		if (grossBig <= 0n || discBig <= 0n) {
			return "0.00";
		}
		const safeDisc = discBig > grossBig ? grossBig : discBig;
		const bp = (safeDisc * 10_000n + grossBig / 2n) / grossBig;
		const clampedBp = bp > 10_000n ? 10_000n : bp;
		const whole = Number(clampedBp / 100n);
		const fraction = Number(clampedBp % 100n);
		return `${whole}.${fraction.toString().padStart(2, "0")}`;
	}
	const gross = typeof grossKopecks === "bigint" ? Number(grossKopecks) : grossKopecks;
	const disc = typeof discountKopecks === "bigint" ? Number(discountKopecks) : discountKopecks;
	if (!Number.isFinite(gross) || gross <= 0 || !Number.isFinite(disc) || disc <= 0) {
		return "0.00";
	}
	const safeDisc = Math.min(gross, disc);
	const bp = Math.round((safeDisc * 10_000) / gross);
	const clampedBp = Math.min(10_000, Math.max(0, bp));
	const whole = Math.floor(clampedBp / 100);
	const fraction = clampedBp % 100;
	return `${whole}.${fraction.toString().padStart(2, "0")}`;
}

/**
 * Вычисляет процентную долю или маржинальность по суммам в копейках
 * с округлением до заданного числа знаков после запятой (по умолчанию 1).
 * Для `bigint` и безопасных целых `number` расчёт идёт строго в `BigInt` без потери точности IEEE-754.
 * Если знаменатель <= 0 или входные значения некорректны, возвращает 0.
 * Поддерживает отрицательные числители (например, отрицательную маржу).
 */
export function calculateKopecksSharePercent(
	partKopecks: number | bigint,
	totalKopecks: number | bigint,
	decimals = 1,
): number {
	if (
		(typeof partKopecks === "number" && !Number.isFinite(partKopecks)) ||
		(typeof totalKopecks === "number" && !Number.isFinite(totalKopecks))
	) {
		return 0;
	}
	const safeDecimals =
		Number.isInteger(decimals) && decimals >= 0 && decimals <= 4 ? decimals : 1;
	const scale = 10 ** safeDecimals;
	const partBig = toExactBigIntIfInteger(partKopecks);
	const totalBig = toExactBigIntIfInteger(totalKopecks);
	if (partBig !== null && totalBig !== null) {
		if (totalBig <= 0n || partBig === 0n) {
			return 0;
		}
		const negative = partBig < 0n;
		const absPart = negative ? -partBig : partBig;
		const basisMultiplier = 10n ** BigInt(safeDecimals + 2);
		const scaledNumerator = absPart * basisMultiplier;
		const quotient = scaledNumerator / totalBig;
		const remainder = scaledNumerator % totalBig;
		const rounded = remainder * 2n >= totalBig ? quotient + 1n : quotient;
		if (rounded === 0n) {
			return 0;
		}
		const signedUnits = negative ? -Number(rounded) : Number(rounded);
		return signedUnits / scale;
	}
	const numerator = typeof partKopecks === "bigint" ? Number(partKopecks) : partKopecks;
	const denominator = typeof totalKopecks === "bigint" ? Number(totalKopecks) : totalKopecks;
	if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
		return 0;
	}
	const basisMultiplier = 10 ** (safeDecimals + 2);
	const sign = numerator < 0 ? -1 : 1;
	const scaledUnits =
		sign * Math.round((Math.abs(numerator) * basisMultiplier) / denominator);
	return scaledUnits === 0 ? 0 : scaledUnits / scale;
}

export const calculateMarginPercentFromKopecks = calculateKopecksSharePercent;

/**
 * Делит сумму на `parts` частей так, что их сумма РАВНА исходной.
 *
 * Нужно для рассрочки: 100.00 на 3 платежа — это 33.34 + 33.33 + 33.33, а не
 * три раза по 33.33 с потерянной копейкой и не три раза по 33.34 с лишней.
 * Остаток раскидывается по первым частям — так первый платёж чуть больше, что
 * привычно для графиков платежей.
 *
 * Тип возврата — непустой кортеж, а не просто массив. Это не украшение: `parts`
 * меньше единицы отсекается броском ниже, поэтому первая часть существует
 * ВСЕГДА, и вызывающий не обязан её проверять. С обычным `Kopecks[]` при
 * включённом noUncheckedIndexedAccess разбор `const [first] = splitKopecks(...)`
 * давал `Kopecks | undefined`, и график рассрочки в renderDocument.ts не
 * компилировался. Вторая часть по-прежнему может отсутствовать — при `parts: 1`
 * её действительно нет, и это правда, которую тип обязан сохранить.
 */
export function splitKopecks(
	total: Kopecks,
	parts: number,
): [Kopecks, ...Kopecks[]] {
	assertWholeKopecks(total);
	if (!Number.isInteger(parts) || parts <= 0) {
		throw new Error(
			`Число частей должно быть целым положительным, получено ${parts}`,
		);
	}
	const sign = total < 0 ? -1 : 1;
	const absolute = Math.abs(total);
	const base = Math.trunc(absolute / parts);
	const remainder = absolute - base * parts;
	const first = toExactKopecks(sign * (base + (0 < remainder ? 1 : 0)));
	const split: [Kopecks, ...Kopecks[]] = [first];
	for (let index = 1; index < parts; index++) {
		split.push(toExactKopecks(sign * (base + (index < remainder ? 1 : 0))));
	}
	return split;
}

/** Отображение для интерфейса и печатных форм: "1 500,50 ₽". Чистый BigInt string-slicing (0 Number()/float). */
export function formatKopecksRu(kopecks: Kopecks | bigint): string {
	assertWholeKopecks(kopecks);
	const val = typeof kopecks === "bigint" ? kopecks : BigInt(kopecks);
	const { negative, wholeStr, fracStr } = splitBigIntKopecks(val);
	const grouped = groupDigitsWithSeparator(wholeStr, RU_MONEY_NBSP);
	const sign = negative ? RU_MONEY_MINUS : "";
	return `${sign}${grouped},${fracStr}${RU_MONEY_NBSP}₽`;
}

/** Алиас для обратной совместимости */
export const moneyRub = formatKopecksRu;

/** Небросающий вариант formatKopecksRu: для NaN/Infinity/null возвращает "0,00\u00A0₽". */
export function formatKopecksRuSafe(kopecks: number | bigint | null | undefined): string {
	const val = normalizeKopecksToBigInt(kopecks);
	if (val === null) return `0,00${RU_MONEY_NBSP}₽`;
	return formatKopecksRu(val);
}

/** Каноническое форматирование копеек в рубли, чистый BigInt. */
export function formatKopecksToRub(kopecks: number | bigint | null | undefined): string {
	const val = normalizeKopecksToBigInt(kopecks);
	if (val === null) return "0 ₽";
	return formatKopecksRu(val);
}

/**
 * Форматирует копейки с неразрывными разрядами, точными копейками и обычным пробелом перед ₽:
 * 125050 → "1\u00A0250,50 ₽", -5000 → "−50,00 ₽".
 */
export function formatKopecksToRublesDisplay(
	kopecks: number | bigint | null | undefined,
): string {
	const val = normalizeKopecksToBigInt(kopecks) ?? 0n;
	const { negative, wholeStr, fracStr } = splitBigIntKopecks(val);
	const grouped = groupDigitsWithSeparator(wholeStr, RU_MONEY_NBSP);
	const sign = negative ? RU_MONEY_MINUS : "";
	return `${sign}${grouped},${fracStr} ₽`;
}

/**
 * Человекочитаемое форматирование копеек: целые рубли без ",00", дробные с ",XX",
 * NBSP-разряды и обычный пробел перед ₽ (сохраняет отрицательный знак и копейки).
 */
export function formatKopecksHumanRu(
	kopecks: number | bigint | null | undefined,
): string {
	const val = normalizeKopecksToBigInt(kopecks) ?? 0n;
	const { negative, wholeStr, fracStr, hasCents } = splitBigIntKopecks(val);
	const grouped = groupDigitsWithSeparator(wholeStr, RU_MONEY_NBSP);
	const sign = negative ? RU_MONEY_MINUS : "";
	return hasCents ? `${sign}${grouped},${fracStr} ₽` : `${sign}${grouped} ₽`;
}

/**
 * Компактное форматирование копеек с NBSP везде (прайс-лист):
 * 0 -> "0\u00A0₽", 450000 -> "4\u00A0500\u00A0₽", 15050 -> "150,50\u00A0₽".
 */
export function formatKopecksCompactRu(
	kopecks: number | bigint | null | undefined,
): string {
	const val = normalizeKopecksToBigInt(kopecks) ?? 0n;
	const { negative, wholeStr, fracStr, hasCents } = splitBigIntKopecks(val);
	const grouped = groupDigitsWithSeparator(wholeStr, RU_MONEY_NBSP);
	const sign = negative ? RU_MONEY_MINUS : "";
	return hasCents
		? `${sign}${grouped},${fracStr}${RU_MONEY_NBSP}₽`
		: `${sign}${grouped}${RU_MONEY_NBSP}₽`;
}

/**
 * Компактное форматирование копеек с обычными пробелами (аналитика, документы):
 * 0 -> "0 ₽", 150000 -> "1 500 ₽", 550050 -> "5 500,50 ₽", -15099 -> "−150,99 ₽".
 */
export function formatKopecksCompactSpacedRu(
	kopecks: number | bigint | null | undefined,
): string {
	const val = normalizeKopecksToBigInt(kopecks) ?? 0n;
	const { negative, wholeStr, fracStr, hasCents } = splitBigIntKopecks(val);
	const grouped = groupDigitsWithSeparator(wholeStr, " ");
	const sign = negative ? RU_MONEY_MINUS : "";
	return hasCents ? `${sign}${grouped},${fracStr} ₽` : `${sign}${grouped} ₽`;
}

/**
 * Форматирование копеек с обычными пробелами и флагом принудительных копеек (виджеты аналитики):
 * includeKopecks=true -> "145 000,00 ₽", includeKopecks=false -> "145 000 ₽".
 */
export function formatKopecksSpacedRu(
	kopecks: number | bigint | null | undefined,
	includeKopecks = true,
): string {
	const val = normalizeKopecksToBigInt(kopecks) ?? 0n;
	if (!includeKopecks) {
		return formatKopecksCompactSpacedRu(val);
	}
	const { negative, wholeStr, fracStr } = splitBigIntKopecks(val);
	const grouped = groupDigitsWithSeparator(wholeStr, " ");
	const sign = negative ? RU_MONEY_MINUS : "";
	return `${sign}${grouped},${fracStr} ₽`;
}

/** Форматирует выручку в копейках за час: "50 000 ₽/час". */
export function formatKopecksPerHourRu(
	kopecksPerHour: number | bigint | null | undefined,
): string {
	return `${formatKopecksSpacedRu(kopecksPerHour, false)}/час`;
}

/**
 * Округляет копейки до целых рублей (pure BigInt half-up) для показа у кресла:
 * 15400000 -> "154\u00A0000 ₽", 15050 -> "151 ₽", -15050 -> "−151 ₽".
 */
export function formatKopecksWholeRubRu(
	kopecks: number | bigint | null | undefined,
): string {
	const val = normalizeKopecksToBigInt(kopecks) ?? 0n;
	const negative = val < 0n;
	const abs = negative ? -val : val;
	const wholeRub = (abs + 50n) / 100n;
	const sign = negative && wholeRub > 0n ? RU_MONEY_MINUS : "";
	return `${sign}${groupDigitsWithSeparator(wholeRub.toString(10), RU_MONEY_NBSP)} ₽`;
}

/**
 * Группированная сумма в рублях с копейками БЕЗ знака ₽ (дорожная карта плана лечения):
 * 780000 -> "7\u00A0800,00", -15099 -> "−150,99".
 */
export function formatKopecksPlainGroupedRu(
	kopecks: number | bigint | null | undefined,
): string {
	const val = normalizeKopecksToBigInt(kopecks) ?? 0n;
	const { negative, wholeStr, fracStr } = splitBigIntKopecks(val);
	const grouped = groupDigitsWithSeparator(wholeStr, RU_MONEY_NBSP);
	const sign = negative ? RU_MONEY_MINUS : "";
	return `${sign}${grouped},${fracStr}`;
}

/**
 * Негруппированная строка с запятой БЕЗ знака ₽ (накладные, CSV-поля):
 * 650050 -> "6500,50", -15099 -> "-150,99".
 */
export function formatKopecksPlainCommaRu(
	kopecks: number | bigint | null | undefined,
): string {
	const val = normalizeKopecksToBigInt(kopecks) ?? 0n;
	const { negative, wholeStr, fracStr } = splitBigIntKopecks(val);
	return `${negative ? "-" : ""}${wholeStr},${fracStr}`;
}

export interface FormattedKopecksRubAndKop {
	readonly wholeRub: number;
	readonly kop: number;
	readonly formatted: string;
	readonly formattedWithKopecks: string;
	readonly inWords: string;
}

/**
 * Разлагает целые копейки (чистый BigInt) на рубли, копейки, печатные форматы и пропись для договоров ПП РФ № 736.
 */
export function formatKopecksToRubAndKop(
	kopecks: number | bigint,
): FormattedKopecksRubAndKop {
	const val = normalizeKopecksToBigInt(kopecks) ?? 0n;
	const { negative, wholeStr, fracStr } = splitBigIntKopecks(val);
	const abs = negative ? -val : val;
	const wholeBig = abs / 100n;
	const kop = Number(abs % 100n);
	const groupedRub = groupDigitsWithSeparator(wholeStr, RU_MONEY_NBSP);
	const sign = negative ? "-" : "";

	return {
		wholeRub: negative ? -Number(wholeBig) : Number(wholeBig),
		kop,
		formatted: `${sign}${groupedRub},${fracStr}${RU_MONEY_NBSP}₽`,
		formattedWithKopecks: `${sign}${groupedRub} руб. ${fracStr} коп.`,
		inWords: kopecksToWordsRu(val),
	};
}

/**
 * Форматирует рублевую сумму с копейками в стандарте РФ: "1 500,00 ₽" или "1 500,50 ₽".
 * Гарантирует точные 2 знака копеек, неразрывный пробел U+00A0 и знак рубля.
 */
export function formatRublesExactRu(rubles: number | string | null | undefined): string {
	if (rubles === null || rubles === undefined || rubles === "") return `0,00${RU_MONEY_NBSP}₽`;
	const kopecks = parseKopecks(rubles);
	return formatKopecksRu(kopecks);
}

/** Алиас для соответствия банковским и фискальным реестрам */
export const formatCurrencyRu = formatRublesExactRu;

/**
 * Сумма для показа человеку в интерфейсе (Мандат 8b):
 * Круглые суммы отображаются без лишних копеек ("1 500 ₽"), суммы с копейками — с 2 знаками ("1 500,50 ₽").
 * Неопределённые значения заменяются на fallback (по умолчанию "0 ₽" или заданный текст).
 */
export function formatCurrency(
	value: number | string | null | undefined,
	fallback = "0 ₽",
): string {
	if (value === null || value === undefined || value === "") return fallback;
	if (
		typeof value === "number" &&
		(!Number.isFinite(value) ||
			Number.isNaN(value) ||
			Math.abs(value * KOPECKS_IN_RUBLE) > Number.MAX_SAFE_INTEGER)
	) {
		return fallback;
	}
	const kopecks = safeParseKopecks(value);
	if (kopecks === null) return fallback;
	if (kopecks === 0) return `0${RU_MONEY_NBSP}₽`;
	if (kopecks % KOPECKS_IN_RUBLE === 0) {
		const whole = Math.trunc(Math.abs(kopecks) / KOPECKS_IN_RUBLE);
		const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, RU_MONEY_NBSP);
		const sign = kopecks < 0 ? RU_MONEY_MINUS : "";
		return `${sign}${grouped}${RU_MONEY_NBSP}₽`;
	}
	return formatKopecksRu(kopecks);
}

export const formatRubles = formatCurrency;


export function assertWholeKopecks(value: unknown): asserts value is Kopecks | bigint {
	if (typeof value === "bigint") return;
	if (typeof value !== "number" || !Number.isFinite(value) || Number.isNaN(value) || !Number.isInteger(value)) {
		throw new Error(
			`Копейки должны быть целым числом, получено ${value}. Похоже, сумма прошла через плавающую точку.`,
		);
	}
	if (!Number.isSafeInteger(value)) {
		throw new RangeError(`Сумма ${value} копеек выходит за пределы точного целого`);
	}
}

/**
 * Распределяет глобальную скидку (в копейках / центах) между позициями счёта
 * строго пропорционально их стоимости методом наибольшего остатка Гамильтона-Хэра (Hamilton-Hare),
 * без потери ни одной копейки и без риска отрицательных цен (Мандат 8b).
 *
 * Остаток от округления целочисленного деления распределяется по 1 копейке
 * на позиции с наибольшим дробным остатком, гарантируя строгое равенство сумм
 * и отсутствие отрицательных цен даже при 99% скидках.
 *
 * @param items Массив позиций с id и стоимостью в копейках (bigint)
 * @param totalDiscountCents Сумма скидки в копейках (bigint)
 * @returns Map<string, bigint> соответствие id позиции и приходящейся на неё скидки
 */
export function allocateGlobalDiscountCents(
	items: Array<{ id: string; amountCents: bigint }>,
	totalDiscountCents: bigint,
): Map<string, bigint> {
	const result = new Map<string, bigint>();
	if (items.length === 0) {
		return result;
	}

	for (const item of items) {
		result.set(item.id, 0n);
	}

	if (totalDiscountCents <= 0n) {
		return result;
	}

	let totalAmountCents = 0n;
	for (const item of items) {
		if (item.amountCents > 0n) {
			totalAmountCents += item.amountCents;
		}
	}

	if (totalAmountCents <= 0n) {
		return result;
	}

	// Скидка не может превышать общую стоимость позиций
	const effectiveDiscount =
		totalDiscountCents > totalAmountCents
			? totalAmountCents
			: totalDiscountCents;

	let allocatedTotal = 0n;
	interface ItemRemainder {
		id: string;
		amountCents: bigint;
		remainder: bigint;
		index: number;
	}
	const itemRemainders: ItemRemainder[] = [];

	for (let i = 0; i < items.length; i++) {
		const item = items[i];
		if (!item || item.amountCents <= 0n) {
			if (item) result.set(item.id, 0n);
			continue;
		}
		const share = (effectiveDiscount * item.amountCents) / totalAmountCents;
		const rem = (effectiveDiscount * item.amountCents) % totalAmountCents;
		result.set(item.id, share);
		allocatedTotal += share;
		itemRemainders.push({
			id: item.id,
			amountCents: item.amountCents,
			remainder: rem,
			index: i,
		});
	}

	let remainder = effectiveDiscount - allocatedTotal;
	if (remainder > 0n && itemRemainders.length > 0) {
		// Сортируем остатки по убыванию (метод Гамильтона-Хэра).
		// Стабильные tie-breakers: больший amountCents, затем больший индекс
		itemRemainders.sort((a, b) => {
			if (b.remainder !== a.remainder) {
				return b.remainder > a.remainder ? 1 : -1;
			}
			if (b.amountCents !== a.amountCents) {
				return b.amountCents > a.amountCents ? 1 : -1;
			}
			return b.index - a.index;
		});

		for (let i = 0; i < itemRemainders.length && remainder > 0n; i++) {
			const candidate = itemRemainders[i];
			if (!candidate) continue;
			const currentShare = result.get(candidate.id) ?? 0n;
			if (currentShare < candidate.amountCents) {
				result.set(candidate.id, currentShare + 1n);
				remainder -= 1n;
			}
		}
	}

	return result;
}

// --- СНГ-мультивалютность и профили регулирования (V3-B4) ---

export const CIS_CURRENCY_CODES = ["RUB", "KZT", "BYN", "UZS", "AMD", "KGS"] as const;
export const cisCurrencyCodeSchema = z.enum(CIS_CURRENCY_CODES);
export type CisCurrencyCode = z.infer<typeof cisCurrencyCodeSchema>;

export const REGULATORY_PROFILES = [
	"rf_323fz",
	"kz_mz",
	"by_mz",
	"uz_mz",
	"am_mz",
	"custom",
] as const;
export const regulatoryProfileSchema = z.enum(REGULATORY_PROFILES);
export type RegulatoryProfile = z.infer<typeof regulatoryProfileSchema>;

export interface CisCurrencyConfig {
	code: CisCurrencyCode;
	symbol: string;
	nameRu: string;
	minorUnitDigits: MinorUnitDigits;
	displayFractionDigits: MinorUnitDigits;
	defaultRegulatoryProfile: RegulatoryProfile;
	fiscalProviderHint: string;
	usesRfEgiszAndMdlp: boolean;
}

export const CIS_CURRENCY_CONFIGS: Readonly<Record<CisCurrencyCode, CisCurrencyConfig>> = {
	RUB: {
		code: "RUB",
		symbol: "₽",
		nameRu: "Российский рубль",
		minorUnitDigits: 2,
		displayFractionDigits: 2,
		defaultRegulatoryProfile: "rf_323fz",
		fiscalProviderHint: "Онлайн-касса (ОФД РФ)",
		usesRfEgiszAndMdlp: true,
	},
	KZT: {
		code: "KZT",
		symbol: "₸",
		nameRu: "Казахстанский тенге",
		minorUnitDigits: 2,
		displayFractionDigits: 0,
		defaultRegulatoryProfile: "kz_mz",
		fiscalProviderHint: "ОФД РК / Webkassa",
		usesRfEgiszAndMdlp: false,
	},
	BYN: {
		code: "BYN",
		symbol: "Br",
		nameRu: "Белорусский рубль",
		minorUnitDigits: 2,
		displayFractionDigits: 2,
		defaultRegulatoryProfile: "by_mz",
		fiscalProviderHint: "СКНО / СККО РБ",
		usesRfEgiszAndMdlp: false,
	},
	UZS: {
		code: "UZS",
		symbol: "сўм",
		nameRu: "Узбекский сум",
		minorUnitDigits: 2,
		displayFractionDigits: 0,
		defaultRegulatoryProfile: "uz_mz",
		fiscalProviderHint: "Soliq / OFD.uz",
		usesRfEgiszAndMdlp: false,
	},
	AMD: {
		code: "AMD",
		symbol: "֏",
		nameRu: "Армянский драм",
		minorUnitDigits: 2,
		displayFractionDigits: 0,
		defaultRegulatoryProfile: "am_mz",
		fiscalProviderHint: "ККМ ГНК РА",
		usesRfEgiszAndMdlp: false,
	},
	KGS: {
		code: "KGS",
		symbol: "сом",
		nameRu: "Кыргызский сом",
		minorUnitDigits: 2,
		displayFractionDigits: 2,
		defaultRegulatoryProfile: "custom",
		fiscalProviderHint: "ККМ ГНС КР / ОФД КР",
		usesRfEgiszAndMdlp: false,
	},
};

export function getCisCurrencyConfig(code: CisCurrencyCode): CisCurrencyConfig {
	return CIS_CURRENCY_CONFIGS[code];
}

function groupDigitsWithNbsp(digits: string): string {
	let result = "";
	for (let i = 0; i < digits.length; i++) {
		if (i > 0 && (digits.length - i) % 3 === 0) {
			result += RU_MONEY_NBSP;
		}
		result += digits[i] ?? "";
	}
	return result;
}

export interface FormatMinorUnitsOptions {
	displayFractionDigits?: MinorUnitDigits;
	showSymbol?: boolean;
	minorUnitDigits?: MinorUnitDigits;
}

/**
 * Форматирует сумму в минимальных единицах (копейки/тийины/тиыны/лумы/филсы/байзы) в локализованную
 * строку валюты (с поддержкой 0/2/3 знаков после запятой) строго на целочисленной BigInt-арифметике.
 */
export function formatMinorUnits(
	amountMinor: number | bigint,
	currencyCode: CisCurrencyCode = "RUB",
	options?: FormatMinorUnitsOptions,
): string {
	const cfg = CIS_CURRENCY_CONFIGS[currencyCode];
	const minorUnits = options?.minorUnitDigits ?? cfg.minorUnitDigits;
	const displayDigits = options?.displayFractionDigits ?? cfg.displayFractionDigits;
	const showSymbol = options?.showSymbol ?? true;

	let raw: bigint;
	if (typeof amountMinor === "bigint") {
		raw = amountMinor;
	} else {
		if (!Number.isFinite(amountMinor) || Number.isNaN(amountMinor)) {
			raw = 0n;
		} else {
			raw = BigInt(Math.round(amountMinor));
		}
	}

	const isNegative = raw < 0n;
	const absMinor = isNegative ? -raw : raw;
	const {
		majorWhole: wholePart,
		majorFrac,
		effectiveDisplayDigits,
	} = roundMinorUnitsHalfUpToDigits(absMinor, minorUnits, displayDigits);

	const fractionStr =
		effectiveDisplayDigits > 0
			? `,${majorFrac.toString().padStart(effectiveDisplayDigits, "0")}`
			: "";

	const sign =
		isNegative && (wholePart > 0n || majorFrac > 0n) ? RU_MONEY_MINUS : "";
	const groupedWhole = groupDigitsWithNbsp(wholePart.toString());
	const formattedNumber = `${sign}${groupedWhole}${fractionStr}`;
	if (!showSymbol) {
		return formattedNumber;
	}
	return `${formattedNumber}${RU_MONEY_NBSP}${cfg.symbol}`;
}

/**
 * Конвертирует целую сумму `amountMinor` по фиксированному курсу `rateMicros` (1.000000 = 1_000_000n)
 * с математическим half-up округлением в целочисленной BigInt-арифметике (0 IEEE-754 float).
 */
export function convertMinorUnitsByRateMicros(
	amountMinor: number | bigint,
	rateMicros: number | bigint,
): bigint {
	const amt =
		typeof amountMinor === "bigint"
			? amountMinor
			: BigInt(Math.round(Number.isFinite(amountMinor) ? amountMinor : 0));
	const rate =
		typeof rateMicros === "bigint"
			? rateMicros
			: BigInt(Math.round(Number.isFinite(rateMicros) ? rateMicros : 0));
	if (rate <= 0n) {
		throw new Error("rateMicros должен быть положительным целым числом");
	}
	if (amt === 0n) return 0n;
	const isNegative = amt < 0n;
	const absAmt = isNegative ? -amt : amt;
	const converted = (absAmt * rate + 500_000n) / 1_000_000n;
	return isNegative ? -converted : converted;
}

// --- Global Multi-Currency Engine (Phase I1, backwards-compatible extension) ---
export {
	WORLD_CURRENCY_CODES,
	worldCurrencyCodeSchema,
	minorUnitDigitsSchema,
	CURRENCY_SPECS,
	ISO_4217_CURRENCY_REGEX,
	isIsoCurrencyCode,
	isSupportedCurrencyCode,
	findCurrencySpec,
	getCurrencySpec,
	parseMajorInputToMinorUnits,
	majorToMinorUnits,
	minorToMajorNumber,
	formatMinorMoney,
	type WorldCurrencyCode,
	type MinorUnitDigits,
	type CurrencySpec,
	type FormatMinorMoneyOptions,
} from "./intl/currencySpecs.js";

