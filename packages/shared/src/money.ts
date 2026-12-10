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

/**
 * Форматирует целые копейки в строку рублей с двумя знаками ("150.00").
 */
export function formatKopecksToRubles(kopecks: number | bigint): string {
	const num = typeof kopecks === "bigint" ? Number(kopecks) : kopecks;
	if (!Number.isFinite(num)) return "0.00";
	return (Math.round(num) / 100).toFixed(2);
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
			throw new Error(`Сумма ${val} копеек выходит за пределы безопасного диапазона целых чисел (Number.isSafeInteger).`);
		}
		return;
	}
	if (typeof val !== "number" || !Number.isFinite(val) || Number.isNaN(val) || !Number.isInteger(val)) {
		throw new Error(
			`Копейки должны быть конечным целым числом, получено: ${val}. Недопустимо использовать дробные числа (float) для денег.`,
		);
	}
	if (!Number.isSafeInteger(val)) {
		throw new Error(`Сумма ${val} копеек выходит за пределы безопасного диапазона целых чисел (Number.isSafeInteger).`);
	}
}

/**
 * Валидирует и возвращает значение как строго брендированный тип Kopecks.
 */
export function toExactKopecks(val: number | bigint): Kopecks {
	if (typeof val === "bigint") {
		assertIntegerKopecks(val);
		return Number(val) as Kopecks;
	}
	assertIntegerKopecks(val);
	return val as Kopecks;
}

/**
 * Сложение двух значений копеек со строгой целочисленной защитой.
 */
export function kopecksAdd(a: Kopecks, b: Kopecks): Kopecks {
	assertIntegerKopecks(a);
	assertIntegerKopecks(b);
	const res = a + b;
	assertIntegerKopecks(res);
	return res as Kopecks;
}

/**
 * Вычитание двух значений копеек со строгой целочисленной защитой.
 */
export function kopecksSub(a: Kopecks, b: Kopecks): Kopecks {
	assertIntegerKopecks(a);
	assertIntegerKopecks(b);
	const res = a - b;
	assertIntegerKopecks(res);
	return res as Kopecks;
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
	return res as Kopecks;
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
	return res as Kopecks;
}

const KOPECKS_IN_RUBLE = 100;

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
	const text = value.trim();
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

/**
 * Преобразование целочисленных копеек в число рублей с плавающей точкой (округление до 2 знаков).
 */
export function kopecksToRubles(kopecks: number | bigint): number {
	const num = typeof kopecks === "bigint" ? Number(kopecks) : kopecks;
	if (typeof num !== "number" || !Number.isFinite(num) || Number.isNaN(num)) return 0;
	return Math.round(num) / KOPECKS_IN_RUBLE;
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
	const num = typeof kopecks === "bigint" ? Number(kopecks) : kopecks;
	const negative = num < 0;
	const absolute = Math.abs(num);
	const whole = Math.trunc(absolute / KOPECKS_IN_RUBLE);
	const fraction = absolute % KOPECKS_IN_RUBLE;
	return `${negative ? "-" : ""}${whole}.${String(fraction).padStart(2, "0")}`;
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

/** Сумма нескольких значений. Точная: складываются целые. */
export function sumKopecks(values: readonly Kopecks[]): Kopecks {
	let total = 0;
	for (const value of values) {
		assertWholeKopecks(value);
		total += value;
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
 * Процент задаётся в базисных пунктах (1% = 100 б.п.), чтобы не тащить в расчёт
 * дробное число. Остаток отбрасывается: доля покрытия не должна оказаться
 * больше самой суммы из-за округления вверх.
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
 * Преобразование процента (например, 15 или 15.5) в целое количество базисных пунктов (1500 или 1550).
 * 1% = 100 базисных пунктов (10 000 б.п. = 100%).
 */
export function basisPointsFromPercent(percent: number): number {
	if (!Number.isFinite(percent) || percent < 0) return 0;
	return Math.round(percent * 100);
}

/**
 * Вычисляет точную процентную долю/скидку от суммы в копейках.
 * Принимает процент от 0 до 100 (например, 15 для 15%), исключая операции `* 0.01` с float-дрейфом IEEE-754.
 */
export function calculatePercentDiscountKopecks(
	amountKopecks: number | bigint,
	percent: number,
): number {
	const amt = typeof amountKopecks === "bigint" ? Number(amountKopecks) : amountKopecks;
	if (!Number.isFinite(amt) || amt <= 0 || !Number.isFinite(percent) || percent <= 0) {
		return 0;
	}
	const safePercent = Math.min(100, Math.max(0, percent));
	const basisPoints = Math.round(safePercent * 100);
	return Math.round((amt * basisPoints) / 10_000);
}

/**
 * Вычисляет процент скидки в виде форматированной строки (например, "15.00" или "0.00")
 * по валовой сумме и размеру скидки в копейках, предотвращая потерю точности IEEE-754 float.
 */
export function formatDiscountPercent(
	grossKopecks: number | bigint,
	discountKopecks: number | bigint,
): string {
	const gross = typeof grossKopecks === "bigint" ? Number(grossKopecks) : grossKopecks;
	const disc = typeof discountKopecks === "bigint" ? Number(discountKopecks) : discountKopecks;
	if (!Number.isFinite(gross) || gross <= 0 || !Number.isFinite(disc) || disc <= 0) {
		return "0.00";
	}
	const safeGross = Math.max(0, gross);
	const safeDisc = Math.min(safeGross, Math.max(0, disc));
	const bp = Math.round((safeDisc * 10_000) / safeGross);
	const clampedBp = Math.min(10_000, Math.max(0, bp));
	const whole = Math.floor(clampedBp / 100);
	const fraction = clampedBp % 100;
	return `${whole}.${fraction.toString().padStart(2, "0")}`;
}

/**
 * Вычисляет процентную долю или маржинальность по суммам в копейках
 * с округлением до заданного числа знаков после запятой (по умолчанию 1).
 * Если знаменатель <= 0 или входные значения некорректны, возвращает 0.
 * Поддерживает отрицательные числители (например, отрицательную маржу).
 */
export function calculateKopecksSharePercent(
	partKopecks: number | bigint,
	totalKopecks: number | bigint,
	decimals = 1,
): number {
	const numerator = typeof partKopecks === "bigint" ? Number(partKopecks) : partKopecks;
	const denominator = typeof totalKopecks === "bigint" ? Number(totalKopecks) : totalKopecks;
	if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
		return 0;
	}
	const safeDecimals =
		Number.isInteger(decimals) && decimals >= 0 && decimals <= 4 ? decimals : 1;
	const scale = 10 ** safeDecimals;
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
	const split = Array.from(
		{ length: parts },
		(_, index) => toExactKopecks(sign * (base + (index < remainder ? 1 : 0))),
	);
	return split as [Kopecks, ...Kopecks[]];
}

/** Отображение для интерфейса и печатных форм: "1 500,50 ₽". Поддерживает как Kopecks (number), так и bigint из БД Postgres. */
export function formatKopecksRu(kopecks: Kopecks | bigint): string {
	assertWholeKopecks(kopecks);
	const num = typeof kopecks === "bigint" ? Number(kopecks) : kopecks;
	const negative = num < 0;
	const absolute = Math.abs(num);
	const whole = Math.trunc(absolute / KOPECKS_IN_RUBLE);
	const fraction = absolute % KOPECKS_IN_RUBLE;
	const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, RU_MONEY_NBSP);
	const sign = negative ? RU_MONEY_MINUS : "";
	return `${sign}${grouped},${String(fraction).padStart(2, "0")}${RU_MONEY_NBSP}₽`;
}

/** Алиас для обратной совместимости */
export const moneyRub = formatKopecksRu;

/** Каноническое форматирование копеек в рубли для UI (Мандат 8bm) */
export function formatKopecksToRub(kopecks: number | bigint | null | undefined): string {
	if (kopecks === null || kopecks === undefined) return "0 ₽";
	const num = typeof kopecks === "bigint" ? Number(kopecks) : kopecks;
	if (!Number.isFinite(num)) return "0 ₽";
	return formatKopecksRu(Math.round(num));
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
		throw new Error(`Сумма ${value} копеек выходит за пределы точного целого`);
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
	minorUnitDigits: 0 | 2;
	displayFractionDigits: 0 | 2;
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
	displayFractionDigits?: 0 | 2;
	showSymbol?: boolean;
	minorUnitDigits?: 0 | 2;
}

/**
 * Форматирует сумму в минимальных единицах (копейки/тийины/тиыны/лумы) в локализованную
 * строку валюты СНГ (RUB/KZT/BYN/UZS/AMD) строго на целочисленной BigInt-арифметике.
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
	const minorBase = minorUnits === 2 ? 100n : 1n;

	let wholePart: bigint;
	let fractionStr = "";

	if (displayDigits === 0) {
		wholePart =
			minorBase === 100n ? (absMinor + 50n) / 100n : absMinor;
	} else {
		if (minorBase === 100n) {
			wholePart = absMinor / 100n;
			const frac = absMinor % 100n;
			fractionStr = `,${frac.toString().padStart(2, "0")}`;
		} else {
			wholePart = absMinor;
			fractionStr = ",00";
		}
	}

	const sign = isNegative ? RU_MONEY_MINUS : "";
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

