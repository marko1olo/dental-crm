import { and, eq, gt, lt, or, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { createApiLogger, safeLogError } from "../observability/logger.js";

const logger = createApiLogger("keysetPagination");

export interface TimestampIdCursor {
	ts: Date;
	id: string;
}

export interface StringIdCursor {
	value: string;
	id: string;
}

export interface BooleanTimestampIdCursor {
	flag: boolean;
	ts: Date;
	id: string;
}

const CURSOR_SEPARATOR = "::";

/**
 * Encodes a `(Date, uuid)` keyset cursor cleanly as `<epochMs>::<id>` (or ISO+id).
 */
export function encodeTimestampIdCursor(ts: Date, id: string): string {
	return `${ts.toISOString()}${CURSOR_SEPARATOR}${id}`;
}

export function decodeTimestampIdCursor(raw: string | null | undefined): TimestampIdCursor | null {
	if (!raw || typeof raw !== "string") return null;
	const trimmed = raw.trim();
	const sepIndex = trimmed.lastIndexOf(CURSOR_SEPARATOR);
	if (sepIndex <= 0) return null;
	const isoPart = trimmed.slice(0, sepIndex);
	const idPart = trimmed.slice(sepIndex + CURSOR_SEPARATOR.length);
	if (!idPart) return null;
	const parsedDate = new Date(isoPart);
	if (Number.isNaN(parsedDate.getTime())) return null;
	return { ts: parsedDate, id: idPart };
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

export function buildDescTimestampIdKeysetCondition(
	tsCol: AnyPgColumn,
	idCol: AnyPgColumn,
	cursor: TimestampIdCursor | null | undefined,
): SQL | undefined {
	if (!cursor) return undefined;
	return or(
		lt(tsCol, cursor.ts),
		and(eq(tsCol, cursor.ts), lt(idCol, cursor.id)),
	);
}

export function buildAscTimestampIdKeysetCondition(
	tsCol: AnyPgColumn,
	idCol: AnyPgColumn,
	cursor: TimestampIdCursor | null | undefined,
): SQL | undefined {
	if (!cursor) return undefined;
	return or(
		gt(tsCol, cursor.ts),
		and(eq(tsCol, cursor.ts), gt(idCol, cursor.id)),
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
	ts: Date,
	id: string,
): string {
	return `${flag ? "1" : "0"}${CURSOR_SEPARATOR}${ts.toISOString()}${CURSOR_SEPARATOR}${id}`;
}

export function decodeBooleanTimestampIdCursor(
	raw: string | null | undefined,
): BooleanTimestampIdCursor | null {
	if (!raw || typeof raw !== "string") return null;
	const parts = raw.trim().split(CURSOR_SEPARATOR);
	if (parts.length !== 3) return null;
	const [flagPart, isoPart, idPart] = parts;
	if ((flagPart !== "0" && flagPart !== "1") || !isoPart || !idPart) return null;
	const parsedDate = new Date(isoPart);
	if (Number.isNaN(parsedDate.getTime())) return null;
	return { flag: flagPart === "1", ts: parsedDate, id: idPart };
}
