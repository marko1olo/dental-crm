/**
 * dentalLabFdiTeeth.ts — Валидация и парсинг зубной формулы FDI (ISO 3950)
 * для ортопедической зуботехнической лаборатории (постоянный прикус 11..48).
 */

import {
	isPermanentTooth,
	isStrictFdiToothNumber,
	isValidStrictFdiToothInput,
	PERMANENT_TEETH,
} from "@dental/shared";

export const VALID_FDI_TEETH = new Set<number>(PERMANENT_TEETH);

export function isValidFdiTooth(num: unknown): num is number {
	return isStrictFdiToothNumber(num) && isPermanentTooth(num);
}

export function parseFdiTeethString(raw: unknown): number[] {
	if (raw == null) return [];
	if (typeof raw === "number") {
		return isValidFdiTooth(raw) ? [raw] : [];
	}
	if (typeof raw !== "string") return [];
	const str = raw.trim();
	if (!str) return [];
	const parts = str.split(/[\s,;+]+/).filter(Boolean);
	const result: number[] = [];
	for (const p of parts) {
		let token = p.trim();
		// Поддержка клинической записи с точкой: 1.6 -> 16, 2.1 -> 21
		if (/^[1-4]\.[1-8]$/.test(token)) {
			token = token.replace(".", "");
		}
		if (!isValidStrictFdiToothInput(token)) continue;
		const n = Number(token);
		if (isValidFdiTooth(n) && !result.includes(n)) {
			result.push(n);
		}
	}
	return result.sort((a, b) => a - b);
}

export function formatFdiTeethDisplay(teeth: readonly number[] | string | undefined | null): string {
	if (!teeth) return "—";
	if (typeof teeth === "string") {
		const parsed = parseFdiTeethString(teeth);
		if (parsed.length === 0) return teeth;
		teeth = parsed;
	}
	if (!Array.isArray(teeth) || teeth.length === 0) return "—";
	return teeth.join(", ");
}
