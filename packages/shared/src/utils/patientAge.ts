/**
 * @dental/shared/utils/patientAge.ts
 * Canonical patient age helper extracted from legacy anesthesia safety & somatic radar modules.
 * Supports clinic IANA timezone midnight rollover and strict calendar validation.
 */

import { formatDateKeyInTimeZone, isValidDateParts } from "../datetime/index.js";

function parseBirthDateParts(
	birthDateStr?: string | null,
): { year: number; month: number; day: number } | null {
	if (!birthDateStr) return null;
	const trimmed = birthDateStr.trim();
	if (!trimmed) return null;

	const isoDateMatch = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/.exec(trimmed);
	if (isoDateMatch) {
		const year = Number(isoDateMatch[1]);
		const month = Number(isoDateMatch[2]);
		const day = Number(isoDateMatch[3]);
		return isValidDateParts(year, month, day) ? { year, month, day } : null;
	}

	const ruDateMatch = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(trimmed);
	if (ruDateMatch) {
		const day = Number(ruDateMatch[1]);
		const month = Number(ruDateMatch[2]);
		const year = Number(ruDateMatch[3]);
		return isValidDateParts(year, month, day) ? { year, month, day } : null;
	}

	const parsed = new Date(trimmed);
	if (Number.isNaN(parsed.getTime())) return null;
	return {
		year: parsed.getFullYear(),
		month: parsed.getMonth() + 1,
		day: parsed.getDate(),
	};
}

function resolveReferenceParts(
	refDate: Date,
	timeZone?: string | null,
): { year: number; month: number; day: number } | null {
	if (Number.isNaN(refDate.getTime())) return null;
	if (timeZone && timeZone.trim().length > 0) {
		const dateKey = formatDateKeyInTimeZone(refDate, timeZone);
		const parts = dateKey.split("-");
		const year = Number(parts[0]);
		const month = Number(parts[1]);
		const day = Number(parts[2]);
		if (isValidDateParts(year, month, day)) {
			return { year, month, day };
		}
	}
	return {
		year: refDate.getFullYear(),
		month: refDate.getMonth() + 1,
		day: refDate.getDate(),
	};
}

/**
 * Computes exact patient age in full years using optional clinic IANA timezone.
 * Returns `null` when birth date is missing, invalid, or in the future relative to refDate.
 */
export function calculatePatientAgeInTimeZone(
	birthDateStr?: string | null,
	refDate: Date = new Date(),
	timeZone?: string | null,
): number | null {
	const birth = parseBirthDateParts(birthDateStr);
	if (!birth) return null;
	const ref = resolveReferenceParts(refDate, timeZone);
	if (!ref) return null;

	let age = ref.year - birth.year;
	if (ref.month < birth.month || (ref.month === birth.month && ref.day < birth.day)) {
		age -= 1;
	}
	return age >= 0 ? age : null;
}

/**
 * Legacy-compatible numeric helper returning 0 when birth date is missing/invalid/future.
 */
export function calculateAge(
	birthDateStr?: string | null,
	refDate?: Date,
	timeZone?: string | null,
): number {
	return calculatePatientAgeInTimeZone(birthDateStr, refDate ?? new Date(), timeZone) ?? 0;
}
