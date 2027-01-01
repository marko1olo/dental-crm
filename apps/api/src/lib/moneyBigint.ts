/**
 * moneyBigint.ts — Canonical pure BigInt minor-unit (kopecks) arithmetic & JSON serialization helpers.
 *
 * Wave W15 invariants:
 * - Zero `BigInt.prototype.toJSON` monkey-patching (never hide unserialized BigInts globally).
 * - Zero IEEE-754 float math (`Number()`, `parseFloat`, `* 100`, `/ 100`) inside money calculations.
 * - Supports arbitrary-precision totals exceeding `Number.MAX_SAFE_INTEGER` (2^53 - 1).
 */

import { serializeBigIntValue } from "../core/safeJson.js";

export { serializeBigIntValue, toSafeKopecksNumber } from "../core/safeJson.js";

const INTEGER_STRING_RE = /^[+-]?\d+$/;

export class MoneyBigIntError extends Error {
	readonly code = "INVALID_MONEY_BIGINT" as const;

	constructor(message: string) {
		super(message);
		this.name = "MoneyBigIntError";
	}
}

/**
 * Strictly converts a bigint, safe integer number, or integer string (in kopecks / minor units)
 * into a native `bigint`. Rejects floats, NaN, Infinity, unsafe numbers, and malformed strings.
 */
export function toBigIntKopecks(value: bigint | number | string): bigint {
	if (typeof value === "bigint") {
		return value;
	}
	if (typeof value === "number") {
		if (!Number.isFinite(value) || !Number.isInteger(value)) {
			throw new MoneyBigIntError(
				`Expected integer kopecks, received non-integer number: ${String(value)}`,
			);
		}
		if (!Number.isSafeInteger(value)) {
			throw new MoneyBigIntError(
				`Received unsafe integer number (${String(value)}); pass bigint or string instead to avoid precision loss`,
			);
		}
		return BigInt(value);
	}
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (trimmed.length === 0 || !INTEGER_STRING_RE.test(trimmed)) {
			throw new MoneyBigIntError(
				`Expected integer kopecks string, received: ${JSON.stringify(value)}`,
			);
		}
		return BigInt(trimmed);
	}
	throw new MoneyBigIntError(
		`Unsupported kopecks value type: ${typeof value}`,
	);
}

/**
 * Converts a nullable/optional kopecks input into `bigint | null`.
 */
export function toNullableBigIntKopecks(
	value: bigint | number | string | null | undefined,
): bigint | null {
	if (value === null || value === undefined) return null;
	if (typeof value === "string" && value.trim().length === 0) return null;
	return toBigIntKopecks(value);
}

export interface ParseStrictKopecksBigIntOptions {
	readonly allowNegative?: boolean | undefined;
}

/**
 * Strictly parses an unknown boundary value (Drizzle row, JSON, mock driver) into exact integer
 * `bigint` kopecks. Fails closed with `MoneyBigIntError` on `null`, `undefined`, objects, booleans,
 * `NaN`, `Infinity`, fractional values (e.g. `"100.50"`, `100.5`), unsafe JS integers, and
 * negative values when `allowNegative: false`.
 */
export function parseStrictKopecksBigInt(
	value: unknown,
	field = "kopecks",
	options?: ParseStrictKopecksBigIntOptions,
): bigint {
	if (typeof value !== "bigint" && typeof value !== "number" && typeof value !== "string") {
		throw new MoneyBigIntError(
			`Expected integer kopecks for ${field}, received ${value === null ? "null" : typeof value}`,
		);
	}
	let parsed: bigint;
	try {
		parsed = toBigIntKopecks(value);
	} catch (err: unknown) {
		const detail = err instanceof Error ? err.message : String(err);
		throw new MoneyBigIntError(`${field}: ${detail}`);
	}
	if (options?.allowNegative === false && parsed < 0n) {
		throw new MoneyBigIntError(
			`Expected non-negative integer kopecks for ${field}, received: ${parsed.toString(10)}`,
		);
	}
	return parsed;
}

/**
 * Serializes a BigInt kopecks value to a canonical decimal string safe for JSON / Fastify `reply.send()`.
 * Accepts `bigint | number | string` for convenience at DTO boundaries.
 */
export function formatBigIntForJson(value: bigint | number | string): string {
	return toBigIntKopecks(value).toString(10);
}

function isPassthroughBinaryOrStreamObject(value: object): boolean {
	if (
		value instanceof Date ||
		value instanceof RegExp ||
		Buffer.isBuffer(value) ||
		ArrayBuffer.isView(value) ||
		value instanceof ArrayBuffer
	) {
		return true;
	}
	if ("pipe" in value && typeof Reflect.get(value, "pipe") === "function") {
		return true;
	}
	return false;
}

/**
 * Zero-allocation fast-path predicate checking whether `value` contains any native `bigint`.
 * Skips primitives, null/undefined, Date, RegExp, Buffer/Uint8Array/TypedArrays, and streams.
 * Uses WeakSet cycle protection so cyclic graphs never overflow the call stack.
 */
export function containsBigInt(
	value: unknown,
	visited?: WeakSet<object>,
): boolean {
	if (typeof value === "bigint") {
		return true;
	}
	if (value === null || value === undefined || typeof value !== "object") {
		return false;
	}
	if (isPassthroughBinaryOrStreamObject(value)) {
		return false;
	}
	const seen = visited ?? new WeakSet<object>();
	if (seen.has(value)) {
		return false;
	}
	seen.add(value);
	if (Array.isArray(value)) {
		for (let i = 0; i < value.length; i += 1) {
			if (containsBigInt(value[i], seen)) {
				return true;
			}
		}
		return false;
	}
	for (const key in value) {
		if (!Object.prototype.hasOwnProperty.call(value, key)) {
			continue;
		}
		if (containsBigInt(Reflect.get(value, key), seen)) {
			return true;
		}
	}
	return false;
}

/**
 * Recursively transforms `bigint` fields in a Fastify response payload into JSON-safe values
 * (`number` within `±Number.MAX_SAFE_INTEGER` and exact base-10 `string` beyond safe integer bounds)
 * without mutating `BigInt.prototype`. Preserves Dates, Buffers, TypedArrays, and streams.
 */
export function serializeBigIntsForFastifyPayload(
	value: unknown,
	ancestors: WeakSet<object> = new WeakSet(),
): unknown {
	if (typeof value === "bigint") {
		return serializeBigIntValue(value);
	}
	if (value === null || value === undefined || typeof value !== "object") {
		return value;
	}
	if (isPassthroughBinaryOrStreamObject(value)) {
		return value;
	}
	if (ancestors.has(value)) {
		throw new MoneyBigIntError(
			"Circular reference detected while serializing BigInt Fastify payload",
		);
	}
	ancestors.add(value);
	try {
		if (Array.isArray(value)) {
			const out: unknown[] = new Array<unknown>(value.length);
			for (let i = 0; i < value.length; i += 1) {
				out[i] = serializeBigIntsForFastifyPayload(value[i], ancestors);
			}
			return out;
		}
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(value)) {
			out[k] = serializeBigIntsForFastifyPayload(v, ancestors);
		}
		return out;
	} finally {
		ancestors.delete(value);
	}
}

/**
 * Recursively transforms any `bigint` fields in a DTO payload into canonical base-10 strings
 * before `reply.send()`, guaranteeing zero `TypeError: Do not know how to serialize a BigInt`
 * without mutating `BigInt.prototype`.
 */
export function serializeBigIntsForJson(
	value: unknown,
	seen: WeakSet<object> = new WeakSet(),
): unknown {
	if (typeof value === "bigint") {
		return value.toString(10);
	}
	if (value === null || value === undefined || typeof value !== "object") {
		return value;
	}
	if (isPassthroughBinaryOrStreamObject(value)) {
		return value;
	}
	if (seen.has(value)) {
		throw new MoneyBigIntError("Circular reference detected while serializing BigInt DTO");
	}
	seen.add(value);
	try {
		if (Array.isArray(value)) {
			return value.map((item) => serializeBigIntsForJson(item, seen));
		}
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(value)) {
			out[k] = serializeBigIntsForJson(v, seen);
		}
		return out;
	} finally {
		seen.delete(value);
	}
}

export function addKopecks(
	a: bigint | number | string,
	b: bigint | number | string,
): bigint {
	return toBigIntKopecks(a) + toBigIntKopecks(b);
}

export function subKopecks(
	a: bigint | number | string,
	b: bigint | number | string,
): bigint {
	return toBigIntKopecks(a) - toBigIntKopecks(b);
}

export function sumKopecksBigInt(
	values: readonly (bigint | number | string)[],
): bigint {
	let acc = 0n;
	for (const v of values) {
		acc += toBigIntKopecks(v);
	}
	return acc;
}

/**
 * Formats arbitrary-precision BigInt minor units (default 2 decimals, e.g. kopecks -> rubles)
 * using pure string slicing without IEEE-754 float conversion.
 */
export function formatKopecksDecimalString(
	kopecks: bigint | number | string,
	minorDigits = 2,
): string {
	if (!Number.isInteger(minorDigits) || minorDigits < 0 || minorDigits > 6) {
		throw new MoneyBigIntError(`Invalid minorDigits: ${String(minorDigits)}`);
	}
	const val = toBigIntKopecks(kopecks);
	const sign = val < 0n ? "-" : "";
	const absStr = (val < 0n ? -val : val).toString(10);
	if (minorDigits === 0) {
		return `${sign}${absStr}`;
	}
	const padded = absStr.padStart(minorDigits + 1, "0");
	const intPart = padded.slice(0, -minorDigits);
	const fracPart = padded.slice(-minorDigits);
	return `${sign}${intPart}.${fracPart}`;
}

/**
 * Exact Largest-Remainder (Hamilton / Hare-Niemeyer) allocation in pure BigInt.
 * Guarantees `sum(result) === totalKopecks` with zero float rounding drift.
 * Supports positive, zero, and negative `totalKopecks` (for refunds).
 */
export function allocateHamiltonBigInt(
	totalKopecks: bigint,
	weights: readonly bigint[],
): bigint[] {
	if (weights.length === 0) {
		if (totalKopecks !== 0n) {
			throw new MoneyBigIntError(
				"Cannot allocate non-zero totalKopecks across empty weights array",
			);
		}
		return [];
	}

	let weightSum = 0n;
	for (const w of weights) {
		if (w < 0n) {
			throw new MoneyBigIntError(
				`Hamilton allocation weights must be non-negative, got: ${w.toString()}`,
			);
		}
		weightSum += w;
	}

	if (weightSum === 0n) {
		if (totalKopecks !== 0n) {
			throw new MoneyBigIntError(
				"Cannot allocate non-zero totalKopecks when sum of weights is 0",
			);
		}
		return weights.map(() => 0n);
	}

	const sign = totalKopecks < 0n ? -1n : 1n;
	const absTotal = totalKopecks < 0n ? -totalKopecks : totalKopecks;

	const floors: bigint[] = new Array<bigint>(weights.length);
	const remainders: Array<{ index: number; rem: bigint }> = [];
	let allocated = 0n;

	for (let i = 0; i < weights.length; i += 1) {
		const weight = weights[i] ?? 0n;
		const numerator = absTotal * weight;
		const quotient = numerator / weightSum;
		const rem = numerator % weightSum;
		floors[i] = quotient;
		allocated += quotient;
		remainders.push({ index: i, rem });
	}

	let leftover = absTotal - allocated;
	remainders.sort((a, b) => {
		if (b.rem > a.rem) return 1;
		if (b.rem < a.rem) return -1;
		return a.index - b.index;
	});

	for (let i = 0; i < remainders.length && leftover > 0n; i += 1) {
		const entry = remainders[i];
		if (!entry) break;
		floors[entry.index] = (floors[entry.index] ?? 0n) + 1n;
		leftover -= 1n;
	}

	return floors.map((v) => (v === 0n ? 0n : v * sign));
}
