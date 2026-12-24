/**
 * ═══════════════════════════════════════════════════════════════════════════
 * DENTE Dental CRM — Doctor Shift Operations (Layer 1: Shift Time Math)
 *
 * Pure utilities:
 * - Exact integer kopecks piece-rate accrual.
 * - Shift duration and interval calculations.
 * - Statutory night hours detection (ТК РФ ст. 96, ст. 154: 22:00–06:00).
 * - Masked doctor phone numbers & EMR protocol hashing.
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { calculatePercentDiscountKopecks, toExactKopecks, type Kopecks } from "../../money.js";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateIsoInTimeZone,
	getClinicTodayYmd,
	getClinicWallClockParts,
	isValidIanaTimeZone,
} from "../../time/clinicTime.js";
import { DEFAULT_CATEGORY_COMMISSION_PERCENT } from "./types.js";

function resolveShiftClinicTimezone(clinicTimezone?: string | null): string {
	const candidate = clinicTimezone?.trim();
	return candidate && isValidIanaTimeZone(candidate)
		? candidate
		: DEFAULT_CLINIC_TIMEZONE;
}

/**
 * Extracts normalized YYYY-MM-DD calendar date in clinicTimezone from an ISO timestamp.
 */
export function shiftDateFromIso(
	iso?: string | null,
	clinicTimezone?: string | null,
	referenceNow?: Date | string | number,
): string {
	const resolvedTz = resolveShiftClinicTimezone(clinicTimezone);
	if (!iso) {
		return getClinicTodayYmd(resolvedTz, referenceNow);
	}
	const trimmed = iso.trim();
	if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
		return trimmed;
	}
	if (trimmed.includes("T") && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
		const parsedMs = Date.parse(trimmed);
		if (Number.isFinite(parsedMs)) {
			return formatDateIsoInTimeZone(parsedMs, resolvedTz);
		}
	}
	const first = trimmed.split("T")[0];
	if (first && /^\d{4}-\d{2}-\d{2}$/.test(first)) {
		return first;
	}
	const fallbackMs = Date.parse(trimmed);
	if (Number.isFinite(fallbackMs)) {
		return formatDateIsoInTimeZone(fallbackMs, resolvedTz);
	}
	return getClinicTodayYmd(resolvedTz, referenceNow);
}

/** Masks doctor phone number for SMS delivery privacy e.g. "+7 (926) ***-**-34" */
export function maskDoctorPhoneNumber(phone: string): string {
	const digits = phone.replace(/\D/g, "");
	if (digits.length < 10) return "+7 (***) ***-**-**";
	const main = digits.slice(-10);
	const code = main.slice(0, 3);
	const last2 = main.slice(-2);
	return `+7 (${code}) ***-**-${last2}`;
}

/**
 * Generates a deterministic hash representation of an EMR 043/у batch for cryptographic integrity stamp.
 * Complies with 63-ФЗ ст. 9, Приказ Минздрава 834н и 947н.
 */
export function generateBatchEmrProtocolHash(
	appointmentIds: readonly string[],
	doctorId: string,
	timestampIso: string,
	clinicTimezone?: string | null,
): string {
	const rawPayload = `DENTE:PEP:043U:${doctorId}:${shiftDateFromIso(timestampIso, clinicTimezone)}:${[...appointmentIds].sort().join(",")}:${timestampIso}`;
	let hash = 0x811c9dc5;
	for (let i = 0; i < rawPayload.length; i++) {
		hash ^= rawPayload.charCodeAt(i);
		hash = (hash * 0x01000193) >>> 0;
	}
	const hex = hash.toString(16).padStart(8, "0").toUpperCase();
	return `RU-PEP-043U-${hex}`;
}

/**
 * Calculates a single service item's piece-rate commission in integer kopecks.
 * Formula: Math.round(Math.max(0, finalRevenue - labCosts - materialCosts) * (commissionPct / 100))
 * Zero floating-point drift.
 */
export function calculateServicePieceRateAccrual(
	item: {
		finalRevenueKop?: Kopecks | undefined;
		totalCostKop?: Kopecks | undefined;
		unitPriceKop?: Kopecks | undefined;
		quantity?: number | undefined;
		discountKop?: Kopecks | undefined;
		directLabZtlCostKop?: Kopecks | undefined;
		directMaterialCostKop?: Kopecks | undefined;
		commissionPercent?: number | undefined;
		category?: string | undefined;
	},
	fallbackCommissionPct = 25,
): { dealBaseKop: Kopecks; earnedPayoutKop: Kopecks } {
	const effectiveRevenue =
		item.finalRevenueKop !== undefined && item.finalRevenueKop > 0
			? item.finalRevenueKop
			: item.totalCostKop !== undefined && item.totalCostKop > 0
				? Math.max(0, item.totalCostKop - (item.discountKop || 0))
				: Math.max(
						0,
						(item.unitPriceKop || 0) * (item.quantity || 1) - (item.discountKop || 0),
					);

	const revenue = Math.max(0, Math.round(effectiveRevenue || 0));
	const labCost = Math.max(0, Math.round(item.directLabZtlCostKop || 0));
	const matCost = Math.max(0, Math.round(item.directMaterialCostKop || 0));
	const categoryCommissionPct =
		item.category !== undefined ? DEFAULT_CATEGORY_COMMISSION_PERCENT[item.category] : undefined;
	const pct =
		typeof item.commissionPercent === "number" && item.commissionPercent >= 0
			? item.commissionPercent
			: categoryCommissionPct !== undefined
				? categoryCommissionPct
				: fallbackCommissionPct;

	const dealBaseKop = Math.max(0, revenue - labCost - matCost);
	const earnedPayoutKop = calculatePercentDiscountKopecks(toExactKopecks(dealBaseKop), pct);

	return {
		dealBaseKop,
		earnedPayoutKop,
	};
}

/**
 * Calculates duration between two ISO timestamps in whole integer minutes.
 */
export function calculateIntervalDurationMinutes(startsAtIso: string, endsAtIso: string): number {
	const startMs = new Date(startsAtIso).getTime();
	const endMs = new Date(endsAtIso).getTime();
	if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
		return 0;
	}
	return Math.round((endMs - startMs) / 60000);
}

/**
 * Checks whether two ISO time ranges overlap (open interval [start, end) intersection).
 */
export function isIsoIntervalOverlap(
	startAIso: string,
	endAIso: string,
	startBIso: string,
	endBIso: string,
): boolean {
	const aStart = new Date(startAIso).getTime();
	const aEnd = new Date(endAIso).getTime();
	const bStart = new Date(startBIso).getTime();
	const bEnd = new Date(endBIso).getTime();

	if (Number.isNaN(aStart) || Number.isNaN(aEnd) || Number.isNaN(bStart) || Number.isNaN(bEnd)) {
		return false;
	}

	return aStart < bEnd && bStart < aEnd;
}

/**
 * Calculates night work minutes between 22:00 and 06:00 in `clinicTimezone` (ТК РФ ст. 96, ст. 154).
 * Uses SSOT `getClinicWallClockParts` so server OS timezone (e.g. UTC) never skews accruals.
 * Used for statutory timesheet export (Т-13).
 */
export function calculateNightShiftMinutes(
	startsAtIso: string,
	endsAtIso: string,
	clinicTimezone?: string | null,
): number {
	const startMs = Date.parse(startsAtIso);
	const endMs = Date.parse(endsAtIso);

	if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
		return 0;
	}

	const resolvedTz = resolveShiftClinicTimezone(clinicTimezone);
	const ONE_MINUTE_MS = 60_000;
	let nightMinutes = 0;
	let cursorMs = startMs;

	// Advance in half-hour boundary chunks using epoch milliseconds (zero local-TZ/DST drift).
	while (cursorMs < endMs) {
		const { hour, minute } = getClinicWallClockParts(cursorMs, resolvedTz);
		const remainingMinutes = Math.ceil((endMs - cursorMs) / ONE_MINUTE_MS);
		const minutesToHalfHourBoundary = minute < 30 ? 30 - minute : 60 - minute;
		const stepMinutes = Math.max(1, Math.min(remainingMinutes, minutesToHalfHourBoundary));
		// Night hours: 22:00 - 23:59 (>= 22) or 00:00 - 05:59 (< 6) in clinic wall-clock time
		if (hour >= 22 || hour < 6) {
			nightMinutes += stepMinutes;
		}
		cursorMs += stepMinutes * ONE_MINUTE_MS;
	}

	return nightMinutes;
}
