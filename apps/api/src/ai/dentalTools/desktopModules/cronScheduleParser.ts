/**
 * @file cronScheduleParser.ts
 * @description Минимальный детерминированный парсер 5-полевых cron-выражений без внешних зависимостей.
 */

export interface ParsedCronSchedule {
	readonly minutes: ReadonlySet<number>;
	readonly hours: ReadonlySet<number>;
	readonly daysOfMonth: ReadonlySet<number>;
	readonly months: ReadonlySet<number>;
	readonly daysOfWeek: ReadonlySet<number>;
}

function parseField(field: string, min: number, max: number, normalizeSevenToZero = false): Set<number> | null {
	const result = new Set<number>();
	const parts = field.split(",");
	for (const rawPart of parts) {
		const part = rawPart.trim();
		if (!part) return null;

		let rangeStr = part;
		let step = 1;
		const slashIdx = part.indexOf("/");
		if (slashIdx !== -1) {
			rangeStr = part.slice(0, slashIdx);
			const stepRaw = part.slice(slashIdx + 1);
			if (!/^\d+$/.test(stepRaw)) return null;
			step = Number.parseInt(stepRaw, 10);
			if (step <= 0 || step > max - min + 1) return null;
		}

		let start: number;
		let end: number;
		if (rangeStr === "*") {
			start = min;
			end = max;
		} else if (rangeStr.includes("-")) {
			const bounds = rangeStr.split("-");
			if (bounds.length !== 2 || !/^\d+$/.test(bounds[0] ?? "") || !/^\d+$/.test(bounds[1] ?? "")) {
				return null;
			}
			start = Number.parseInt(bounds[0] ?? "", 10);
			end = Number.parseInt(bounds[1] ?? "", 10);
			if (start > end) return null;
		} else if (/^\d+$/.test(rangeStr)) {
			start = Number.parseInt(rangeStr, 10);
			end = slashIdx !== -1 ? max : start;
		} else {
			return null;
		}

		if (start < min || end > max) return null;
		for (let v = start; v <= end; v += step) {
			result.add(normalizeSevenToZero && v === 7 ? 0 : v);
		}
	}
	return result.size > 0 ? result : null;
}

export function parseCronExpression(expr: string): ParsedCronSchedule | null {
	const fields = expr.trim().split(/\s+/);
	if (fields.length !== 5) return null;
	const [minF, hourF, domF, monF, dowF] = fields;
	if (!minF || !hourF || !domF || !monF || !dowF) return null;

	const minutes = parseField(minF, 0, 59);
	const hours = parseField(hourF, 0, 23);
	const daysOfMonth = parseField(domF, 1, 31);
	const months = parseField(monF, 1, 12);
	const daysOfWeek = parseField(dowF, 0, 7, true);
	if (!minutes || !hours || !daysOfMonth || !months || !daysOfWeek) return null;

	return { minutes, hours, daysOfMonth, months, daysOfWeek };
}

export function computeNextCronFireMs(parsed: ParsedCronSchedule, afterMs: number): number | null {
	const cursor = new Date(afterMs);
	cursor.setSeconds(0, 0);
	cursor.setMinutes(cursor.getMinutes() + 1);

	const MAX_MINUTES_SCAN = 366 * 24 * 60;
	for (let i = 0; i < MAX_MINUTES_SCAN; i += 1) {
		const month = cursor.getMonth() + 1;
		if (!parsed.months.has(month)) {
			cursor.setMonth(cursor.getMonth() + 1, 1);
			cursor.setHours(0, 0, 0, 0);
			continue;
		}
		if (!parsed.daysOfMonth.has(cursor.getDate()) || !parsed.daysOfWeek.has(cursor.getDay())) {
			cursor.setDate(cursor.getDate() + 1);
			cursor.setHours(0, 0, 0, 0);
			continue;
		}
		if (!parsed.hours.has(cursor.getHours())) {
			cursor.setHours(cursor.getHours() + 1, 0, 0, 0);
			continue;
		}
		if (!parsed.minutes.has(cursor.getMinutes())) {
			cursor.setMinutes(cursor.getMinutes() + 1, 0, 0);
			continue;
		}
		return cursor.getTime();
	}
	return null;
}
