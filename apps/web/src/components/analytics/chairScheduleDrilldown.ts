import {
	formatDateKeyInTimeZone,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { emitClinicEvent } from "../../lib/clinicEventBus.js";
import { useAppStore } from "../../store/appStore.js";

export interface ScheduleFreeSlotsTarget {
	readonly date?: string | null | undefined;
	readonly chairId?: string | null | undefined;
	readonly chairName?: string | null | undefined;
}

export function resolveClinicTodayDateKey(
	clinicTimezone?: string | null,
	now: Date = new Date(),
): string {
	const storeTimezone =
		typeof useAppStore.getState().clinicProfileDraft?.timezone === "string"
			? useAppStore.getState().clinicProfileDraft.timezone
			: undefined;
	const tz = resolveValidIanaTimeZone(clinicTimezone ?? storeTimezone);
	return formatDateKeyInTimeZone(now, tz);
}

export function isChairBarUnderCorridor(
	datum: Readonly<Record<string, unknown>>,
	valueKey: string,
	minPct: number,
): boolean {
	const raw = datum[valueKey];
	const num = typeof raw === "number" ? raw : Number(raw ?? Number.NaN);
	return Number.isFinite(num) && num < minPct;
}

export function buildScheduleFreeSlotsHash(
	target: ScheduleFreeSlotsTarget,
): string {
	const params = new URLSearchParams();
	params.set("freeSlots", "1");
	const date = typeof target.date === "string" ? target.date.trim() : "";
	const chairId = typeof target.chairId === "string" ? target.chairId.trim() : "";
	const chairName =
		typeof target.chairName === "string" ? target.chairName.trim() : "";
	if (date) params.set("date", date);
	if (chairId) params.set("chairId", chairId);
	if (chairName) params.set("chairName", chairName);
	return `#schedule?${params.toString()}`;
}

export function navigateToScheduleFreeSlots(params: {
	readonly date?: string | null | undefined;
	readonly chairId?: string | null | undefined;
	readonly chairName?: string | null | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly win?:
		| { readonly location?: { hash: string } | null | undefined }
		| null
		| undefined;
}): string {
	const effectiveDate =
		typeof params.date === "string" && params.date.trim()
			? params.date.trim()
			: resolveClinicTodayDateKey(params.clinicTimezone);
	const trimmedChairId =
		typeof params.chairId === "string" && params.chairId.trim()
			? params.chairId.trim()
			: undefined;
	const trimmedChairName =
		typeof params.chairName === "string" && params.chairName.trim()
			? params.chairName.trim()
			: undefined;

	const nextHash = buildScheduleFreeSlotsHash({
		date: effectiveDate,
		chairId: trimmedChairId,
		chairName: trimmedChairName,
	});

	const targetWin =
		params.win !== undefined
			? params.win
			: typeof window !== "undefined"
				? window
				: null;
	if (targetWin?.location) {
		targetWin.location.hash = nextHash;
	}

	emitClinicEvent("schedule:open-free-slots", {
		source: "chair-occupancy-kpi",
		date: effectiveDate,
		...(trimmedChairId ? { chairId: trimmedChairId } : {}),
		...(trimmedChairName ? { chairName: trimmedChairName } : {}),
	});

	return nextHash;
}
