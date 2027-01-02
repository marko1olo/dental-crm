import type { Patient } from "@dental/shared/patients";
import { normalizeCyrillicText, normalizePhoneE164, normalizePhoneToNational } from "./stringNormalizers";
import { isFuzzyNameMatch } from "./fuzzyScoring";

export interface NameScoreResult {
	score: number;
	reason: "name" | "fuzzy_name" | null;
	isFuzzy: boolean;
	suggestedName?: string | undefined;
}

export function scoreNameDuplicate(patientName: string, queryName: string): NameScoreResult {
	if (queryName.length < 3) return { score: 0, reason: null, isFuzzy: false };
	const normPatient = normalizeCyrillicText(patientName);
	const normQuery = normalizeCyrillicText(queryName);
	if (normPatient === normQuery) {
		return { score: 100, reason: "name", isFuzzy: false };
	}
	if (normPatient.startsWith(normQuery) || normQuery.startsWith(normPatient)) {
		return { score: 95, reason: "name", isFuzzy: false };
	}
	const fuzzy = isFuzzyNameMatch(patientName, queryName);
	if (fuzzy.isMatch) {
		if (fuzzy.isExact) return { score: 95, reason: "name", isFuzzy: false };
		return {
			score: fuzzy.maxDistance === 1 ? 75 : 65,
			reason: "fuzzy_name",
			isFuzzy: true,
			suggestedName: patientName || undefined,
		};
	}
	return { score: 0, reason: null, isFuzzy: false };
}

function normalizeComparableE164(
	raw: string | null | undefined,
	clinicCountryCode?: string | null | undefined,
): string {
	if (!raw) return "";
	const trimmed = raw.trim();
	const digits = trimmed.replace(/\D/g, "");
	// Only treat as full E.164 when explicit "+" is present or at least 10 digits are entered;
	// short 4..9-digit local fragments must remain partial searches instead of mismatched country codes.
	if (!trimmed.startsWith("+") && digits.length < 10) {
		return "";
	}
	return normalizePhoneE164(trimmed, clinicCountryCode || "RU");
}

function compareFullPhoneE164(
	candidateRaw: string | null | undefined,
	queryRaw: string,
	clinicCountryCode?: string | null | undefined,
): "match" | "country_mismatch" | "partial" {
	const candidateE164 = normalizeComparableE164(candidateRaw, clinicCountryCode);
	const queryE164 = normalizeComparableE164(queryRaw, clinicCountryCode);
	if (candidateE164 && queryE164) {
		return candidateE164 === queryE164 ? "match" : "country_mismatch";
	}
	return "partial";
}

export function scorePhoneDuplicate(
	patient: Patient,
	phoneDigits: string,
	queryPhone: string,
	clinicCountryCode?: string | null | undefined,
): number {
	if (phoneDigits.length < 4) return 0;
	const patDigits = (patient.phone ?? "").replace(/\D/g, "");
	const patNational = normalizePhoneToNational(patient.phone);
	const queryNational = normalizePhoneToNational(queryPhone);

	const primaryCmp = compareFullPhoneE164(patient.phone, queryPhone, clinicCountryCode);
	if (primaryCmp === "match") {
		return 100;
	}
	if (primaryCmp !== "country_mismatch") {
		if (patDigits.endsWith(phoneDigits)) return 85;
		if (patDigits.includes(phoneDigits) || (queryNational.length >= 4 && patNational.includes(queryNational))) {
			return 75;
		}
	}
	const repPhone = patient.administrativeProfile?.legalRepresentativePhone;
	if (repPhone) {
		const repDigits = repPhone.replace(/\D/g, "");
		const repCmp = compareFullPhoneE164(repPhone, queryPhone, clinicCountryCode);
		if (repCmp === "match") return 90;
		if (repCmp !== "country_mismatch" && (repDigits.endsWith(phoneDigits) || repDigits.includes(phoneDigits))) {
			return 75;
		}
	}
	return 0;
}

export function isBirthDateMatch(patientDob: string | null | undefined, queryDob: string): boolean {
	if (!queryDob || !patientDob) return false;
	const cleanQuery = queryDob.replace(/\D/g, "");
	const cleanPat = patientDob.replace(/\D/g, "");
	return cleanQuery === cleanPat && cleanQuery.length >= 8;
}
