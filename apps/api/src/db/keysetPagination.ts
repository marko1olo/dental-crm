import { and, eq, gt, lt, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { createApiLogger, safeLogError } from "../observability/logger.js";

const logger = createApiLogger("keysetPagination");

/** Strict ISO-8601 timestamp format allowing 1..6 fractional digits (PG timestamptz microseconds). */
const ISO_TIMESTAMP_CURSOR_REGEX =
	/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:?\d{2})$/i;

export const PG_UTC_MICROS_FORMAT = 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"';

/**
 * Drizzle SQL projection that formats a PostgreSQL `timestamptz` column as a
 * lossless UTC ISO-8601 string with full 6-digit microsecond precision.
 */
export function pgTimestampUtcMicrosExpr(tsCol: AnyPgColumn): SQL<string> {
	return sql<string>`to_char(${tsCol} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

export interface ParsedIsoTimestampCursor {
	ts: Date;
	tsIsoUs: string;
}

/**
 * Parses an ISO-8601 cursor timestamp while retaining its exact raw string
 * (preserving PostgreSQL microsecond digits that JS `Date` would truncate to ms).
 */
export function parseIsoTimestampCursor(
	raw: string | null | undefined,
): ParsedIsoTimestampCursor | null {
	if (!raw || typeof raw !== "string") return null;
	const trimmed = raw.trim();
	if (!ISO_TIMESTAMP_CURSOR_REGEX.test(trimmed)) return null;
	const parsedDate = new Date(trimmed);
	if (Number.isNaN(parsedDate.getTime())) return null;
	return { ts: parsedDate, tsIsoUs: trimmed };
}

export interface TimestampIdCursor {
	ts: Date;
	tsIsoUs?: string | undefined;
	id: string;
}

export interface StringIdCursor {
	value: string;
	id: string;
}

export interface BooleanTimestampIdCursor {
	flag: boolean;
	ts: Date;
	tsIsoUs?: string | undefined;
	id: string;
}

const CURSOR_SEPARATOR = "::";

/**
 * Encodes a `(Date | microsecond ISO string, id)` keyset cursor cleanly as `<iso>::<id>`.
 */
export function encodeTimestampIdCursor(ts: Date | string, id: string): string {
	const iso = typeof ts === "string" ? ts.trim() : ts.toISOString();
	return `${iso}${CURSOR_SEPARATOR}${id}`;
}

export function decodeTimestampIdCursor(raw: string | null | undefined): TimestampIdCursor | null {
	if (!raw || typeof raw !== "string") return null;
	const trimmed = raw.trim();
	const sepIndex = trimmed.lastIndexOf(CURSOR_SEPARATOR);
	if (sepIndex <= 0) return null;
	const isoPart = trimmed.slice(0, sepIndex);
	const idPart = trimmed.slice(sepIndex + CURSOR_SEPARATOR.length);
	if (!idPart) return null;
	const parsed = parseIsoTimestampCursor(isoPart);
	if (!parsed) return null;
	return { ts: parsed.ts, tsIsoUs: parsed.tsIsoUs, id: idPart };
}

export function encodeStringIdCursor(value: string, id: string): string {
	return `${Buffer.from(value, "utf8").toString("base64url")}${CURSOR_SEPARATOR}${id}`;
}

export function decodeStringIdCursor(raw: string | null | undefined): StringIdCursor | null {
	if (!raw || typeof raw !== "string") return null;
	const trimmed = raw.trim();
	const sepIndex = trimmed.lastIndexOf(CURSOR_SEPARATOR);
	if (sepIndex < 0) return null;
	const b64Part = trimmed.slice(0, sepIndex);
	const idPart = trimmed.slice(sepIndex + CURSOR_SEPARATOR.length);
	if (!idPart) return null;
	try {
		const decoded = Buffer.from(b64Part, "base64url").toString("utf8");
		return { value: decoded, id: idPart };
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err) }, "Failed to decode base64url keyset cursor");
		return null;
	}
}

function resolveCursorTimestampExpr(cursor: TimestampIdCursor): Date | SQL<Date> {
	return cursor.tsIsoUs
		? sql<Date>`${cursor.tsIsoUs}::timestamptz`
		: cursor.ts;
}

export function buildDescTimestampIdKeysetCondition(
	tsCol: AnyPgColumn,
	idCol: AnyPgColumn,
	cursor: TimestampIdCursor | null | undefined,
): SQL | undefined {
	if (!cursor) return undefined;
	const cursorTs = resolveCursorTimestampExpr(cursor);
	return or(
		lt(tsCol, cursorTs),
		and(eq(tsCol, cursorTs), lt(idCol, cursor.id)),
	);
}

export function buildAscTimestampIdKeysetCondition(
	tsCol: AnyPgColumn,
	idCol: AnyPgColumn,
	cursor: TimestampIdCursor | null | undefined,
): SQL | undefined {
	if (!cursor) return undefined;
	const cursorTs = resolveCursorTimestampExpr(cursor);
	return or(
		gt(tsCol, cursorTs),
		and(eq(tsCol, cursorTs), gt(idCol, cursor.id)),
	);
}

export function buildAscStringIdKeysetCondition(
	strCol: AnyPgColumn,
	idCol: AnyPgColumn,
	cursor: StringIdCursor | null | undefined,
): SQL | undefined {
	if (!cursor) return undefined;
	return or(
		gt(strCol, cursor.value),
		and(eq(strCol, cursor.value), gt(idCol, cursor.id)),
	);
}

export function encodeBooleanTimestampIdCursor(
	flag: boolean,
	ts: Date | string,
	id: string,
): string {
	const iso = typeof ts === "string" ? ts.trim() : ts.toISOString();
	return `${flag ? "1" : "0"}${CURSOR_SEPARATOR}${iso}${CURSOR_SEPARATOR}${id}`;
}

export function decodeBooleanTimestampIdCursor(
	raw: string | null | undefined,
): BooleanTimestampIdCursor | null {
	if (!raw || typeof raw !== "string") return null;
	const parts = raw.trim().split(CURSOR_SEPARATOR);
	if (parts.length !== 3) return null;
	const [flagPart, isoPart, idPart] = parts;
	if ((flagPart !== "0" && flagPart !== "1") || !isoPart || !idPart) return null;
	const parsed = parseIsoTimestampCursor(isoPart);
	if (!parsed) return null;
	return { flag: flagPart === "1", ts: parsed.ts, tsIsoUs: parsed.tsIsoUs, id: idPart };
}

export function buildDescBooleanTimestampIdKeysetCondition(
	flagCol: AnyPgColumn,
	tsCol: AnyPgColumn,
	idCol: AnyPgColumn,
	cursor: BooleanTimestampIdCursor | null | undefined,
): SQL | undefined {
	if (!cursor) return undefined;
	const cursorTs = cursor.tsIsoUs
		? sql<Date>`${cursor.tsIsoUs}::timestamptz`
		: cursor.ts;
	const tsIdTieBreak = or(
		lt(tsCol, cursorTs),
		and(eq(tsCol, cursorTs), lt(idCol, cursor.id)),
	);
	if (cursor.flag) {
		return or(eq(flagCol, false), and(eq(flagCol, true), tsIdTieBreak));
	}
	return and(eq(flagCol, false), tsIdTieBreak);
}
