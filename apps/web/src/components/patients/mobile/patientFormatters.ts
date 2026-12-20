import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicWallClockParts,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { isNegativeAllergyStatement } from "../safetyMath";

export function calculateAge(
	birthDateStr?: string | null,
	clinicTimezone?: string | null,
	referenceDate: Date | string | number = new Date(),
): number | null {
	if (!birthDateStr) return null;
	const trimmed = birthDateStr.trim();
	if (!trimmed) return null;
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz =
		candidateTz && isValidIanaTimeZone(candidateTz)
			? candidateTz
			: DEFAULT_CLINIC_TIMEZONE;

	let birthYear: number;
	let birthMonth: number;
	let birthDay: number;
	const isoDateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
	const ruDateOnly = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(trimmed);
	if (isoDateOnly) {
		birthYear = Number(isoDateOnly[1]);
		birthMonth = Number(isoDateOnly[2]);
		birthDay = Number(isoDateOnly[3]);
	} else if (ruDateOnly) {
		birthYear = Number(ruDateOnly[3]);
		birthMonth = Number(ruDateOnly[2]);
		birthDay = Number(ruDateOnly[1]);
	} else {
		const birth = new Date(trimmed);
		if (Number.isNaN(birth.getTime())) return null;
		const birthParts = getClinicWallClockParts(birth, resolvedTz);
		birthYear = birthParts.year;
		birthMonth = birthParts.month;
		birthDay = birthParts.day;
	}

	const nowParts = getClinicWallClockParts(referenceDate, resolvedTz);
	let age = nowParts.year - birthYear;
	const m = nowParts.month - birthMonth;
	if (m < 0 || (m === 0 && nowParts.day < birthDay)) {
		age--;
	}
	return age >= 0 && age < 125 ? age : null;
}

export function formatAgeRu(age: number): string {
	const mod10 = age % 10;
	const mod100 = age % 100;
	if (mod100 >= 11 && mod100 <= 14) return `${age} лет`;
	if (mod10 === 1) return `${age} год`;
	if (mod10 >= 2 && mod10 <= 4) return `${age} года`;
	return `${age} лет`;
}

export function extractAllergy(notes?: string | null): string | null {
	if (!notes) return null;
	if (isNegativeAllergyStatement(notes)) return null;
	const match = notes.match(/(?:аллерги[яиею]|аллергическ\w*)\s*(?:на|:)?\s*([^.,;!\n]+)/i);
	if (match && match[1]) {
		const rawVal = match[1].trim();
		if (/отрицает|нет|не отягощ|без осложнен|интактн/i.test(rawVal)) {
			return null;
		}
		let allergen = rawVal.replace(/^(на|к)\s+/i, "").trim();
		if (allergen.length > 32) {
			allergen = `${allergen.slice(0, 30).trim()}…`;
		}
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
