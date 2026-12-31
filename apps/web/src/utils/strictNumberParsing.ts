/**
 * strictNumberParsing.ts — Canonical Strict Numeric & Money Input Parser (SSOT).
 *
 * Eliminates silent `Number(...) || 0`, `parseInt(...) || 0`, and `parseFloat(...) || 0`
 * fallbacks across frontend billing, cashbox, DMS, warehouse, and analytics modules (Mandates 8bi, 8bm, 8bs).
 *
 * Delegates all money-to-kopecks conversions to `@dental/shared` (`safeParseKopecks`, `kopecksToRubles`).
 */

import {
	formatKopecksForInput,
	kopecksToRubles,
	safeParseKopecks,
	type Kopecks,
} from "@dental/shared";

const WHITESPACE_GROUP_RE = /[\s\u00A0\u202F]+/g;
const STRICT_DECIMAL_RE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;
const STRICT_INT_RE = /^[+-]?\d+$/;

function normalizeNumericToken(raw: string): string {
	return raw
		.replace(WHITESPACE_GROUP_RE, "")
		.replace(/\u2212/g, "-")
		.replace(/,/g, ".");
}

/**
 * Strictly parses a finite decimal number from user input or API payloads.
 * Supports Russian thousand-space grouping ("15 000") and comma decimals ("1 250,50").
 * Returns `null` for empty strings, non-numeric text ("abc", "12px"), `NaN`, or `Infinity`.
 */
export function parseStrictFiniteNumber(value: unknown): number | null {
	if (typeof value === "number") {
		if (!Number.isFinite(value)) return null;
		return Object.is(value, -0) ? 0 : value;
	}
	if (typeof value !== "string") return null;
	const normalized = normalizeNumericToken(value);
	if (normalized.length === 0 || !STRICT_DECIMAL_RE.test(normalized)) {
		return null;
	}
	const parsed = Number(normalized);
	if (!Number.isFinite(parsed)) return null;
	return Object.is(parsed, -0) ? 0 : parsed;
}

/**
 * Strictly parses a ruble amount into exact integer `Kopecks` via `@dental/shared` `safeParseKopecks`.
 * Unlike `safeParseKopecks("") === 0`, empty/blank/null/undefined inputs return `null` so callers
 * can distinguish cleared fields from invalid input without silent zeroing.
 */
export function parseStrictRublesToKopecks(
	value: string | number | null | undefined,
): Kopecks | null {
	if (value === null || value === undefined) return null;
	if (typeof value === "number") {
		if (!Number.isFinite(value)) return null;
		return safeParseKopecks(value);
	}
	if (typeof value !== "string") return null;
	let normalized = normalizeNumericToken(value);
	if (normalized.length === 0) return null;
	if (normalized.startsWith("+")) {
		normalized = normalized.slice(1);
	}
	if (normalized.length === 0) return null;
	return safeParseKopecks(normalized);
}

/**
 * Strictly parses a ruble input into exact `bigint` kopecks, or `null` when empty/invalid.
 * Supports huge integer amounts above `Number.MAX_SAFE_INTEGER` without IEEE-754 rounding.
 */
export function parseStrictRublesToKopecksBigInt(
	value: string | number | null | undefined,
): bigint | null {
	if (typeof value === "string") {
		const normalized = normalizeNumericToken(value).replace(/^\+/, "");
		if (normalized.length === 0) return null;
		const match = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(normalized);
		if (!match) return null;
		const [, sign, whole = "0", frac = ""] = match;
		const kop = BigInt(whole) * 100n + BigInt(frac.padEnd(2, "0"));
		return sign ? -kop : kop;
	}
	const kop = parseStrictRublesToKopecks(value);
	return kop === null ? null : BigInt(kop);
}

export { formatKopecksForInput };

/**
 * Safely converts integer kopecks (`bigint | number`) to a JS `number` of kopecks
 * without silently losing precision above `Number.MAX_SAFE_INTEGER`.
 */
export function requireSafeKopecksNumber(
	kopecks: bigint | number,
	field: string,
): number {
	const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
	const minSafe = BigInt(Number.MIN_SAFE_INTEGER);
	if (typeof kopecks === "bigint") {
		if (kopecks > maxSafe || kopecks < minSafe) {
			throw new RangeError(
				`${field} (${kopecks.toString()}) exceeds safe integer kopecks range`,
			);
		}
		return Number(kopecks);
	}
	if (!Number.isSafeInteger(kopecks)) {
		throw new RangeError(
			`${field} (${String(kopecks)}) exceeds safe integer kopecks range`,
		);
	}
	return kopecks;
}

/**
 * Strictly parses a ruble input (e.g. "15 000" -> 15000, "1 250,50" -> 1250.5) via exact kopecks.
 * Returns `null` for empty/blank/malformed inputs ("abc" -> null, never silently 0).
 */
export function parseStrictRublesInput(
	value: string | number | null | undefined,
): number | null {
	const kop = parseStrictRublesToKopecks(value);
	return kop === null ? null : kopecksToRubles(kop);
}

/**
 * Strictly parses an integer kopecks value (e.g. from PG BIGINT string/number) into `bigint`.
 * Returns `null` for empty/fractional/corrupted values instead of silently zeroing.
 */
export function parseStrictKopecksBigInt(
	value: string | number | bigint | null | undefined,
): bigint | null {
	if (value === null || value === undefined) return null;
	if (typeof value === "bigint") return value;
	if (typeof value === "number") {
		if (!Number.isFinite(value) || !Number.isInteger(value)) return null;
		return BigInt(value);
	}
	if (typeof value !== "string") return null;
	const normalized = normalizeNumericToken(value);
	if (normalized.length === 0 || !STRICT_INT_RE.test(normalized)) return null;
	return BigInt(normalized);
}

export type NonNegativeRublesDraftResult =
	| { readonly kind: "empty" }
	| { readonly kind: "valid"; readonly kopecks: bigint; readonly rubles: number }
	| { readonly kind: "invalid" };

/**
 * Classifies a non-negative ruble input field value for cashbox / invoice / DMS forms:
 * - empty/whitespace -> `{ kind: "empty" }` (explicit clear)
 * - valid non-negative ruble amount ("15 000", "1 250,50") -> `{ kind: "valid", kopecks, rubles }`
 * - negative or malformed ("-100", "abc", "12.345") -> `{ kind: "invalid" }`
 */
export function parseNonNegativeRublesDraft(raw: string): NonNegativeRublesDraftResult {
	if (raw.trim() === "") return { kind: "empty" };
	const kopecks = parseStrictRublesToKopecksBigInt(raw);
	if (kopecks === null || kopecks < 0n) return { kind: "invalid" };
	const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
	if (kopecks > maxSafe) return { kind: "invalid" };
	return {
		kind: "valid",
		kopecks,
		rubles: kopecksToRubles(kopecks),
	};
}
