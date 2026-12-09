import type { Chair } from "@dental/shared";
import { shiftDayKey } from "../scheduleDayGrouping";

export interface FreeSlotsRouteRequest {
	readonly date?: string | undefined;
	readonly chairId?: string | undefined;
	readonly chairName?: string | undefined;
}

export interface FreeSlotsDrilldownTarget extends FreeSlotsRouteRequest {
	readonly nonce: number;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDateKey(value: unknown): value is string {
	return typeof value === "string" && ISO_DATE_RE.test(value.trim());
}

export function parseScheduleFreeSlotsHash(
	hashOrSearch: string,
): FreeSlotsRouteRequest | null {
	const raw = hashOrSearch.trim();
	if (!raw) return null;
	const withoutHash = raw.startsWith("#") ? raw.slice(1) : raw;
	const qIndex = withoutHash.indexOf("?");
	if (qIndex < 0) return null;

	const routeToken = withoutHash.slice(0, qIndex).replace(/^\/+/, "").toLowerCase();
	if (routeToken && routeToken !== "schedule") {
		return null;
	}

	const params = new URLSearchParams(withoutHash.slice(qIndex + 1));
	const freeSlotsFlag = (params.get("freeSlots") ?? params.get("free_slots") ?? "")
		.trim()
		.toLowerCase();
	if (freeSlotsFlag !== "1" && freeSlotsFlag !== "true") {
		return null;
	}

	const rawDate = params.get("date")?.trim();
	const rawChairId = (params.get("chairId") ?? params.get("chair_id"))?.trim();
	const rawChairName = (params.get("chairName") ?? params.get("chair_name"))?.trim();

	return {
		...(rawDate && isValidIsoDateKey(rawDate) ? { date: rawDate } : {}),
		...(rawChairId ? { chairId: rawChairId } : {}),
		...(rawChairName ? { chairName: rawChairName } : {}),
	};
}

export function resolveFreeSlotsInitialChairId(
	chairs: readonly Chair[],
	chairId?: string | null,
	chairName?: string | null,
): string {
	const trimmedId = typeof chairId === "string" ? chairId.trim() : "";
	if (trimmedId) {
		const exactById = chairs.find((c) => c.id === trimmedId);
		if (exactById) return exactById.id;
	}

	const trimmedName = typeof chairName === "string" ? chairName.trim().toLowerCase() : "";
	if (trimmedName) {
		const exactByName = chairs.find(
			(c) => c.name.trim().toLowerCase() === trimmedName,
		);
		if (exactByName) return exactByName.id;
		const partialMatches = chairs.filter((c) =>
			c.name.trim().toLowerCase().includes(trimmedName) ||
			trimmedName.includes(c.name.trim().toLowerCase()),
		);
		if (partialMatches.length === 1 && partialMatches[0]) {
			return partialMatches[0].id;
		}
	}

	return "";
}

export function formatScheduleDayRangeLabel(
	dateIso: string,
	clinicTodayIso: string,
): string {
	if (dateIso === clinicTodayIso) return "Сегодня";
	if (dateIso === shiftDayKey(clinicTodayIso, 1)) return "Завтра";
	const [yStr, mStr, dStr] = dateIso.split("-");
	if (yStr && mStr && dStr) {
		return `${dStr}.${mStr}.${yStr}`;
	}
	return dateIso;
}
