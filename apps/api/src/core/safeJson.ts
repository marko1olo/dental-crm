/**
 * safeJson.ts — Безопасная сериализация JSON с поддержкой bigint значений копеек
 * без загрязнения глобального прототипа BigInt.prototype.toJSON.
 */

const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * Преобразует bigint в безопасное JS-число (или десятичную строку при выходе за MAX_SAFE_INTEGER).
 */
export function serializeBigIntValue(value: bigint): number | string {
	if (value >= MIN_SAFE_BIGINT && value <= MAX_SAFE_BIGINT) {
		return Number(value);
	}
	return value.toString();
}

/**
 * Сериализует произвольное значение в JSON, безопасно преобразуя любые bigint.
 */
export function safeJsonStringify(value: unknown, space?: number): string {
	const serialized = JSON.stringify(
		value,
		(_key, current) => (typeof current === "bigint" ? serializeBigIntValue(current) : current),
		space,
	);
	return serialized ?? "null";
}

/**
 * Преобразует bigint (или number/null/undefined) в number для DTO-ответов *Kopecks.
 */
export function toSafeKopecksNumber(value: number | bigint | null | undefined, fallback = 0): number {
	if (typeof value === "number") {
		return Number.isFinite(value) ? Math.trunc(value) : fallback;
	}
	if (typeof value === "bigint") {
		if (value >= MIN_SAFE_BIGINT && value <= MAX_SAFE_BIGINT) {
			return Number(value);
		}
		throw new RangeError(`Kopecks bigint out of safe integer range: ${value.toString()}`);
	}
	return fallback;
}

/**
 * Строго преобразует bigint/number копеек в безопасное целое JS-число.
 * Для null/undefined возвращает 0; для NaN, Infinity, дробных и значений вне ±MAX_SAFE_INTEGER бросает RangeError.
 */
export function requireSafeKopecksNumber(
	raw: number | bigint | null | undefined,
	field: string,
): number {
	if (raw === null || raw === undefined) return 0;
	if (typeof raw === "number" && !Number.isSafeInteger(raw)) {
		throw new RangeError(`${field} out of safe integer range: ${String(raw)}`);
	}
	if (typeof raw === "bigint" && (raw < MIN_SAFE_BIGINT || raw > MAX_SAFE_BIGINT)) {
		throw new RangeError(
			`Kopecks bigint out of safe integer range: ${raw.toString()} (field: ${field})`,
		);
	}
	return toSafeKopecksNumber(raw, Number.NaN);
}
