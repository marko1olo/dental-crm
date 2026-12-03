/**
 * Типобезопасные аксессоры нормализованных полей без `as T` / `as Record` / `!`.
 * Layer 1: Shared Loader Helpers.
 */

import { rublesToKopecks } from "@dental/shared";
import type { RowIssue } from "../rowTransform.js";
import { LOAD_BATCH_SIZE } from "./constants.js";
import type { LoadOutcome, StagedRow } from "./types.js";

export function readString(
	values: Record<string, unknown>,
	...keys: string[]
): string | null {
	for (const key of keys) {
		const raw = values[key];
		if (typeof raw === "string") {
			const trimmed = raw.trim();
			if (trimmed) return trimmed;
		}
	}
	return null;
}

export function readNumber(
	values: Record<string, unknown>,
	...keys: string[]
): number | null {
	for (const key of keys) {
		const raw = values[key];
		if (typeof raw === "number" && Number.isFinite(raw)) {
			return raw;
		}
	}
	return null;
}

export function readInt(
	values: Record<string, unknown>,
	...keys: string[]
): number | null {
	const num = readNumber(values, ...keys);
	return num === null ? null : Math.trunc(num);
}

export function readBoolean(
	values: Record<string, unknown>,
	...keys: string[]
): boolean | null {
	for (const key of keys) {
		const raw = values[key];
		if (typeof raw === "boolean") return raw;
	}
	return null;
}

export function readStringArray(
	values: Record<string, unknown>,
	...keys: string[]
): string[] {
	for (const key of keys) {
		const raw = values[key];
		if (Array.isArray(raw)) {
			const out: string[] = [];
			for (const item of raw) {
				if (typeof item === "string" && item.trim()) {
					out.push(item.trim());
				}
			}
			if (out.length > 0) return out;
		}
	}
	return [];
}

export function readStringRecord(
	values: Record<string, unknown>,
	...keys: string[]
): Record<string, string> | null {
	for (const key of keys) {
		const raw = values[key];
		if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
			const out: Record<string, string> = {};
			for (const [entryKey, entryValue] of Object.entries(raw)) {
				if (typeof entryValue === "string") {
					out[entryKey] = entryValue;
				} else if (
					typeof entryValue === "number" ||
					typeof entryValue === "boolean"
				) {
					out[entryKey] = String(entryValue);
				}
			}
			if (Object.keys(out).length > 0) return out;
		}
	}
	return null;
}

export function parseKopecksField(
	values: Record<string, unknown>,
	kopecksKey: string,
	rubKey?: string,
): number | null {
	const kop = readNumber(values, kopecksKey);
	if (kop !== null) return Math.round(kop);
	if (rubKey) {
		const rub = readNumber(values, rubKey);
		if (rub !== null) return rublesToKopecks(rub);
	}
	return null;
}

export function sourceEntityIdOf(
	row: StagedRow,
	...externalKeys: string[]
): string {
	const ext = readString(
		row.transformed.values,
		...(externalKeys.length > 0 ? externalKeys : ["externalId"]),
	);
	if (ext) return ext;
	if (row.naturalKey?.trim()) return row.naturalKey.trim();
	return `row:${row.sourceRowNumber}`;
}

export function chunkRows<T>(
	items: readonly T[],
	size: number = LOAD_BATCH_SIZE,
): T[][] {
	const batches: T[][] = [];
	const safeSize = Math.max(1, Math.min(size, LOAD_BATCH_SIZE));
	for (let i = 0; i < items.length; i += safeSize) {
		batches.push(items.slice(i, i + safeSize));
	}
	return batches;
}

/** Группирует батчи <= 250 строк в транзакционные окна (по умолчанию 10 батчей = 2500 строк на 1 COMMIT). */
export function groupBatches<T>(batches: readonly T[], groupSize = 10): T[][] {
	const groups: T[][] = [];
	const safeGroup = Math.max(1, groupSize);
	for (let i = 0; i < batches.length; i += safeGroup) {
		groups.push(batches.slice(i, i + safeGroup));
	}
	return groups;
}

export function recordRowIssue(
	outcome: LoadOutcome,
	row: StagedRow,
	issue: RowIssue,
): void {
	outcome.failed += 1;
	outcome.issuesByStagingId.set(row.stagingId, issue);
}
