import { calculatePatientAgeInTimeZone } from "@dental/shared";
import { formatPlural } from "@dental/shared/intl";
import {
	DEFAULT_CLINIC_TIMEZONE,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { isNegativeAllergyStatement } from "../safetyMath";

export function calculateAge(
	birthDateStr?: string | null,
	clinicTimezone?: string | null,
	referenceDate: Date | string | number = new Date(),
): number | null {
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz =
		candidateTz && isValidIanaTimeZone(candidateTz)
			? candidateTz
			: DEFAULT_CLINIC_TIMEZONE;
	const ref = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
	const age = calculatePatientAgeInTimeZone(birthDateStr, ref, resolvedTz);
	return age !== null && age >= 0 && age < 125 ? age : null;
}

export function formatAgeRu(age: number): string {
	return formatPlural("ru-RU", age, {
		one: "{count} год",
		few: "{count} года",
		many: "{count} лет",
		other: "{count} лет",
	});
}

export const ALLERGY_WORD_RE = /(?:аллерги[яиею]|аллергическ\p{L}*)/iu;

export const ALLERGY_PHRASE_RE =
	/(?<![\p{L}\p{N}_])(?<!(?<![\p{L}\p{N}_])без\s+)(?:аллерги[яиею]|аллергическ\p{L}*)\s*(?:на|:)?\s*([^.,;!\n]+)/iu;

export function extractAllergy(notes?: string | null): string | null {
	if (!notes) return null;
	if (isNegativeAllergyStatement(notes)) return null;
	const match = notes.match(ALLERGY_PHRASE_RE);
	if (match && match[1]) {
		const rawVal = match[1].trim();
		if (/отрицает|нет|не отягощ|без осложнен|интактн/i.test(rawVal)) {
			return null;
		}
		const allergen = rawVal.replace(/^(на|к)\s+/i, "").trim();
		if (allergen.length > 0) {
			return allergen;
		}
	}
	return null;
}

export function extractSomaticNote(notes?: string | null): string | null {
	if (!notes) return null;
	const cleaned = notes.replace(/ВНИМАНИЕ:\s*/i, "").trim();
	return cleaned.length > 55 ? `${cleaned.slice(0, 52).trim()}…` : cleaned;
}
