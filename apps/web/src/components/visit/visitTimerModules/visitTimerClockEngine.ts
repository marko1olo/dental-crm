import { getClinicWallClockParts, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { formatTimerSeconds } from "../clinicalVisitWorkflow";

export const STALE_CHAIR_TIMER_THRESHOLD_MS = 8 * 60 * 60 * 1000;

export function isChairTimerStale(
	startTimeIso: string | null | undefined,
	nowMs: number = Date.now(),
): boolean {
	if (!startTimeIso || typeof startTimeIso !== "string") return false;
	const start = new Date(startTimeIso).getTime();
	if (!Number.isFinite(start) || Number.isNaN(start)) return false;
	return nowMs - start > STALE_CHAIR_TIMER_THRESHOLD_MS;
}

export interface ComputeChairElapsedOptions {
	readonly nowMs?: number | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

export function computeChairElapsed(
	startTimeIso: string | null | undefined,
	options?: ComputeChairElapsedOptions,
): string {
	if (!startTimeIso || typeof startTimeIso !== "string") return "";
	const start = new Date(startTimeIso).getTime();
	if (!Number.isFinite(start) || Number.isNaN(start)) return "";
	const nowMs = options?.nowMs ?? Date.now();
	if (nowMs - start > STALE_CHAIR_TIMER_THRESHOLD_MS) {
		const tz = resolveClinicTimeZone(options?.clinicTimezone);
		const parts = getClinicWallClockParts(new Date(start), tz);
		const pad = (n: number) => String(n).padStart(2, "0");
		return `Начат ${pad(parts.day)}.${pad(parts.month)} ${pad(parts.hour)}:${pad(parts.minute)}`;
	}
	const diffSec = Math.max(0, Math.floor((nowMs - start) / 1000));
	return formatTimerSeconds(diffSec);
}

export function computeDoctorElapsed(
	isDoctorHere: boolean,
	doctorWorkSec: number,
	sliceStartMs: number,
): string {
	if (isDoctorHere) {
		const currentSliceSec = Math.max(
			0,
			Math.floor((Date.now() - sliceStartMs) / 1000),
		);
		return formatTimerSeconds(doctorWorkSec + currentSliceSec);
	}
	return formatTimerSeconds(doctorWorkSec);
}

export function computeAnesthesiaCountdown(
	startedAtIso: string | null | undefined,
	durationMinutes: number,
): string | null {
	if (!startedAtIso) return null;
	const anesMs = new Date(startedAtIso).getTime();
	const targetSec = durationMinutes * 60;
	const anesElapsedSec = Math.max(0, Math.floor((Date.now() - anesMs) / 1000));
	const remSec = targetSec - anesElapsedSec;
	if (remSec > 0) {
		const remMin = Math.ceil(remSec / 60);
		return `${remMin} мин`;
	}
	return "Готово";
}
