import { parseStrictFiniteNumber } from "@dental/shared";
import type { RetroactiveDayRecord } from "../retroactiveSanpinEngine";

export interface IncompleteRetroactiveDayEntry {
	readonly day: RetroactiveDayRecord;
	readonly missingFields: readonly string[];
}

export interface RetroactiveBatchSelectionAudit {
	readonly selectedDraftCount: number;
	readonly readyDays: readonly RetroactiveDayRecord[];
	readonly incompleteEntries: readonly IncompleteRetroactiveDayEntry[];
	readonly skippedOffDays: readonly RetroactiveDayRecord[];
	readonly skippedSavedDays: readonly RetroactiveDayRecord[];
}

export interface RetroactiveConfirmBatchResult {
	readonly ok: boolean;
	readonly insertedDates: readonly string[];
	readonly skippedDates: readonly string[];
	readonly errorMessage?: string | undefined;
}

export function isSteamAutoclaveRegime(day: RetroactiveDayRecord): boolean {
	const title = day.autoclaveRegimeTitle.toLowerCase();
	if (title.includes("воздушн") || title.includes("сухожар") || title.includes("dry")) {
		return false;
	}
	return true;
}

export function getMissingAutoclaveParams(day: RetroactiveDayRecord): string[] {
	const missing: string[] = [];
	const cycles = parseStrictFiniteNumber(day.autoclaveCyclesCount);
	if (cycles === null || cycles <= 0) {
		missing.push("число циклов");
	}
	const temp = parseStrictFiniteNumber(day.autoclaveTemperature);
	if (temp === null || temp <= 0) {
		missing.push("температура");
	}
	const pressure = parseStrictFiniteNumber(day.autoclavePressure);
	if (pressure === null || pressure < 0 || (isSteamAutoclaveRegime(day) && pressure <= 0)) {
		missing.push("давление");
	}
	const duration = parseStrictFiniteNumber(day.autoclaveDuration);
	if (duration === null || duration <= 0) {
		missing.push("длительность");
	}
	return missing;
}

export function evaluateRetroactiveBatchSelection(
	days: readonly RetroactiveDayRecord[],
	selectedIds: ReadonlySet<string>,
): RetroactiveBatchSelectionAudit {
	const readyDays: RetroactiveDayRecord[] = [];
	const incompleteEntries: IncompleteRetroactiveDayEntry[] = [];
	const skippedOffDays: RetroactiveDayRecord[] = [];
	const skippedSavedDays: RetroactiveDayRecord[] = [];

	for (const day of days) {
		if (!selectedIds.has(day.id)) continue;
		if (!day.isWorkingDay) {
			skippedOffDays.push(day);
			continue;
		}
		if (day.isSavedToDb) {
			skippedSavedDays.push(day);
			continue;
		}
		const missingFields = getMissingAutoclaveParams(day);
		if (missingFields.length > 0) {
			incompleteEntries.push({ day, missingFields });
			continue;
		}
		readyDays.push(day);
	}

	return {
		selectedDraftCount: readyDays.length + incompleteEntries.length,
		readyDays,
		incompleteEntries,
		skippedOffDays,
		skippedSavedDays,
	};
}

export type ConfirmedRetroactivePayloadDay = RetroactiveDayRecord & {
	chemicalIndicator5Verified: true;
};

export function buildConfirmedPayloadDays(
	readyDays: readonly RetroactiveDayRecord[],
): ConfirmedRetroactivePayloadDay[] {
	return readyDays.map((day) => ({
		...day,
		points5Passed: true,
		chemicalIndicator5Verified: true,
		sanpinCompliance100: true,
	}));
}

export function applyConfirmedDatesToDays(
	days: readonly RetroactiveDayRecord[],
	insertedDates: readonly string[],
	markConfirmed: boolean,
): RetroactiveDayRecord[] {
	const confirmedSet = new Set(insertedDates);
	if (confirmedSet.size === 0) return [...days];
	return days.map((day) => {
		if (!confirmedSet.has(day.date)) return day;
		return markConfirmed
			? {
					...day,
					isSavedToDb: true,
					points5Passed: true,
					sanpinCompliance100: true,
				}
			: { ...day, isSavedToDb: true };
	});
}

export function formatIncompleteDaysNotice(
	entries: readonly IncompleteRetroactiveDayEntry[],
): string {
	const preview = entries
		.slice(0, 3)
		.map((e) => `${e.day.date} (${e.missingFields.join(", ")})`)
		.join("; ");
	const tail = entries.length > 3 ? ` и ещё ${entries.length - 3}` : "";
	return `Не заполнены параметры для ${entries.length} смен: ${preview}${tail}. Укажите фактические значения и повторите подтверждение.`;
}
