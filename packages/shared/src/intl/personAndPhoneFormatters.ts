/**
 * packages/shared/src/intl/personAndPhoneFormatters.ts
 *
 * International E.164 phone normalization (ITU-T E.164 rules for RU/CIS/EU/UK/TR/MENA/US/CA/JP)
 * and locale-aware person name formatting (family_first vs given_first, without mandatory patronymic).
 */

import { type CountryCode, findCountryCompliancePack, type NameOrderStyle } from "./countryCompliancePacks.js";

interface ItuCallingRule {
	readonly callingDigits: string;
	readonly minNsnLength: number;
	readonly maxNsnLength: number;
	readonly trunkPrefix?: string | undefined;
}

const ITU_CALLING_RULES: readonly ItuCallingRule[] = [
	// 3-digit codes first (longest prefix match)
	{ callingDigits: "998", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" }, // UZ
	{ callingDigits: "996", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" }, // KG
	{ callingDigits: "995", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" }, // GE
	{ callingDigits: "994", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" }, // AZ
	{ callingDigits: "993", minNsnLength: 8, maxNsnLength: 8, trunkPrefix: "8" }, // TM
	{ callingDigits: "992", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" }, // TJ
	{ callingDigits: "974", minNsnLength: 8, maxNsnLength: 8 }, // QA
	{ callingDigits: "973", minNsnLength: 8, maxNsnLength: 8 }, // BH
	{ callingDigits: "972", minNsnLength: 8, maxNsnLength: 9, trunkPrefix: "0" }, // IL
	{ callingDigits: "971", minNsnLength: 8, maxNsnLength: 9, trunkPrefix: "0" }, // AE
	{ callingDigits: "968", minNsnLength: 8, maxNsnLength: 8 }, // OM
	{ callingDigits: "966", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" }, // SA
	{ callingDigits: "965", minNsnLength: 8, maxNsnLength: 8 }, // KW
	{ callingDigits: "375", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "8" }, // BY
	{ callingDigits: "374", minNsnLength: 8, maxNsnLength: 8, trunkPrefix: "0" }, // AM
	{ callingDigits: "373", minNsnLength: 8, maxNsnLength: 8, trunkPrefix: "0" }, // MD
	{ callingDigits: "372", minNsnLength: 7, maxNsnLength: 8 }, // EE
	{ callingDigits: "371", minNsnLength: 8, maxNsnLength: 8 }, // LV
	{ callingDigits: "370", minNsnLength: 8, maxNsnLength: 8, trunkPrefix: "8" }, // LT
	{ callingDigits: "420", minNsnLength: 9, maxNsnLength: 9 }, // CZ
	{ callingDigits: "421", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" }, // SK
	{ callingDigits: "380", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" }, // UA
	{ callingDigits: "351", minNsnLength: 9, maxNsnLength: 9 }, // PT
	// 2-digit codes
	{ callingDigits: "90", minNsnLength: 10, maxNsnLength: 10, trunkPrefix: "0" }, // TR
	{ callingDigits: "82", minNsnLength: 9, maxNsnLength: 10, trunkPrefix: "0" }, // KR
	{ callingDigits: "81", minNsnLength: 9, maxNsnLength: 10, trunkPrefix: "0" }, // JP
	{ callingDigits: "65", minNsnLength: 8, maxNsnLength: 8 }, // SG
	{ callingDigits: "61", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" }, // AU
	{ callingDigits: "49", minNsnLength: 7, maxNsnLength: 12, trunkPrefix: "0" }, // DE
	{ callingDigits: "48", minNsnLength: 9, maxNsnLength: 9 }, // PL
	{ callingDigits: "44", minNsnLength: 9, maxNsnLength: 10, trunkPrefix: "0" }, // GB
	{ callingDigits: "43", minNsnLength: 7, maxNsnLength: 13, trunkPrefix: "0" }, // AT
	{ callingDigits: "41", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" }, // CH
	{ callingDigits: "39", minNsnLength: 8, maxNsnLength: 11 }, // IT
	{ callingDigits: "34", minNsnLength: 9, maxNsnLength: 9 }, // ES
	{ callingDigits: "33", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" }, // FR
	{ callingDigits: "31", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" }, // NL
	// 1-digit codes
	{ callingDigits: "7", minNsnLength: 10, maxNsnLength: 10, trunkPrefix: "8" }, // RU / KZ
	{ callingDigits: "1", minNsnLength: 10, maxNsnLength: 10 }, // US / CA (NANP)
];

const COUNTRY_DEFAULT_CALLING_RULE: Readonly<Record<CountryCode, ItuCallingRule>> = {
	RU: { callingDigits: "7", minNsnLength: 10, maxNsnLength: 10, trunkPrefix: "8" },
	KZ: { callingDigits: "7", minNsnLength: 10, maxNsnLength: 10, trunkPrefix: "8" },
	UZ: { callingDigits: "998", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" },
	BY: { callingDigits: "375", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "8" },
	AM: { callingDigits: "374", minNsnLength: 8, maxNsnLength: 8, trunkPrefix: "0" },
	GE: { callingDigits: "995", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" },
	AZ: { callingDigits: "994", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" },
	DE: { callingDigits: "49", minNsnLength: 7, maxNsnLength: 12, trunkPrefix: "0" },
	GB: { callingDigits: "44", minNsnLength: 9, maxNsnLength: 10, trunkPrefix: "0" },
	FR: { callingDigits: "33", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" },
	ES: { callingDigits: "34", minNsnLength: 9, maxNsnLength: 9 },
	TR: { callingDigits: "90", minNsnLength: 10, maxNsnLength: 10, trunkPrefix: "0" },
	AE: { callingDigits: "971", minNsnLength: 8, maxNsnLength: 9, trunkPrefix: "0" },
	SA: { callingDigits: "966", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" },
	KW: { callingDigits: "965", minNsnLength: 8, maxNsnLength: 8 },
	BH: { callingDigits: "973", minNsnLength: 8, maxNsnLength: 8 },
	OM: { callingDigits: "968", minNsnLength: 8, maxNsnLength: 8 },
	IL: { callingDigits: "972", minNsnLength: 8, maxNsnLength: 9, trunkPrefix: "0" },
	US: { callingDigits: "1", minNsnLength: 10, maxNsnLength: 10 },
	CA: { callingDigits: "1", minNsnLength: 10, maxNsnLength: 10 },
	JP: { callingDigits: "81", minNsnLength: 9, maxNsnLength: 10, trunkPrefix: "0" },
};

function findItuRuleForInternationalDigits(digits: string): ItuCallingRule | null {
	for (const rule of ITU_CALLING_RULES) {
		if (digits.startsWith(rule.callingDigits)) {
			return rule;
		}
	}
	return null;
}

/**
 * Returns the ITU-T calling code prefix (e.g. "7", "1", "49", "375", "998")
 * for an E.164 string or international digit sequence.
 */
export function getCallingCodeForE164(raw: string | null | undefined): string | null {
	if (!raw) return null;
	const digits = raw.replace(/\D/g, "");
	if (!digits) return null;
	const rule = findItuRuleForInternationalDigits(digits);
	return rule ? rule.callingDigits : null;
}

function validateInternationalDigits(digits: string): string | null {
	if (!/^[1-9]\d{6,14}$/.test(digits)) {
		return null;
	}
	const rule = findItuRuleForInternationalDigits(digits);
	if (!rule) {
		return `+${digits}`;
	}
	const nsn = digits.slice(rule.callingDigits.length);
	if (nsn.length < rule.minNsnLength || nsn.length > rule.maxNsnLength) {
		return null;
	}
	return `+${digits}`;
}

function sanitizePhoneCharacters(raw: string): string | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	// Reject letters or unexpected symbols; allow digits, leading +, spaces, (), -, .
	if (!/^\+?[\d\s().\-]+$/.test(trimmed)) {
		return null;
	}
	// '+' is only valid at position 0
	if (trimmed.indexOf("+", 1) !== -1) {
		return null;
	}
	return trimmed;
}

/**
 * Normalizes a phone number into strict ITU-T E.164 format ("+<cc><nsn>")
 * using the country's dialing rules when no explicit '+' international prefix is provided.
 *
 * Notice: Local '8...' -> '+7...' normalization is applied STRICTLY when
 * `defaultCountryCode` is "RU" or "KZ" (never hijacking US/EU/MENA numbers).
 */
export function normalizePhoneToE164(
	raw: string | null | undefined,
	defaultCountryCode: CountryCode | string = "RU",
): string | null {
	if (!raw) return null;
	const sanitized = sanitizePhoneCharacters(raw);
	if (!sanitized) return null;

	const hasPlus = sanitized.startsWith("+");
	const digits = sanitized.replace(/\D/g, "");
	if (!digits) return null;

	if (hasPlus) {
		return validateInternationalDigits(digits);
	}

	// Explicit "00" international dialing prefix (e.g., "0049301234567")
	if (digits.startsWith("00") && digits.length >= 9) {
		const intlCandidate = digits.slice(2);
		const validated = validateInternationalDigits(intlCandidate);
		if (validated) return validated;
	}

	const pack = findCountryCompliancePack(defaultCountryCode);
	const country: CountryCode = pack ? pack.countryCode : "RU";
	const rule = COUNTRY_DEFAULT_CALLING_RULE[country];

	// Country-specific local trunk handling:
	// 1. RU / KZ: 11 digits starting with 8 -> replace leading 8 with 7
	if ((country === "RU" || country === "KZ") && digits.length === 11 && digits.startsWith("8")) {
		return validateInternationalDigits(`7${digits.slice(1)}`);
	}

	// 2. BY: 11 digits starting with 80 -> replace leading 80 with 375
	if (country === "BY" && digits.length === 11 && digits.startsWith("80")) {
		return validateInternationalDigits(`375${digits.slice(2)}`);
	}

	// 3. National number already prefixed with country calling code without '+'
	if (digits.startsWith(rule.callingDigits)) {
		const withoutCcLength = digits.length - rule.callingDigits.length;
		if (withoutCcLength >= rule.minNsnLength && withoutCcLength <= rule.maxNsnLength) {
			return validateInternationalDigits(digits);
		}
	}

	// 4. Trunk prefix '0' for countries that use '0' domestically (DE, GB, FR, UZ, AE, SA, IL, TR, JP, AM, GE, AZ)
	let nationalDigits = digits;
	if (rule.trunkPrefix === "0" && nationalDigits.startsWith("0")) {
		nationalDigits = nationalDigits.slice(1);
	}

	if (nationalDigits.length >= rule.minNsnLength && nationalDigits.length <= rule.maxNsnLength) {
		return validateInternationalDigits(`${rule.callingDigits}${nationalDigits}`);
	}

	return null;
}

export const normalizeInternationalPhoneToE164 = normalizePhoneToE164;

/**
 * Formats an E.164 (or raw) phone string into readable grouped display.
 */
export function formatPhoneForLocale(
	raw: string | null | undefined,
	defaultCountryCode: CountryCode | string = "RU",
): string {
	const e164 = normalizePhoneToE164(raw, defaultCountryCode);
	if (!e164) return (raw ?? "").trim();

	if (e164.startsWith("+7") && e164.length === 12) {
		const nsn = e164.slice(2);
		return `+7 (${nsn.slice(0, 3)}) ${nsn.slice(3, 6)}-${nsn.slice(6, 8)}-${nsn.slice(8, 10)}`;
	}
	if (e164.startsWith("+1") && e164.length === 12) {
		const nsn = e164.slice(2);
		return `+1 (${nsn.slice(0, 3)}) ${nsn.slice(3, 6)}-${nsn.slice(6, 10)}`;
	}
	return e164;
}

export interface PersonNameParts {
	readonly lastName?: string | null | undefined;
	readonly firstName?: string | null | undefined;
	readonly middleName?: string | null | undefined;
	readonly patronymic?: string | null | undefined;
	readonly fullName?: string | null | undefined;
}

function cleanPart(value: string | null | undefined): string {
	return (value ?? "").trim().replace(/\s+/g, " ");
}

/**
 * Formats a person's full name according to the active locale convention:
 * - "family_first" (RU/CIS/JP): "Family Given [Middle]"
 * - "given_first" (EU/UK/US/MENA): "Given [Middle] Family"
 * Never requires patronymic/middleName and cleanly falls back to `fullName`.
 */
export function formatPersonFullName(
	parts: PersonNameParts | null | undefined,
	nameOrderStyle: NameOrderStyle = "family_first",
): string {
	if (!parts) return "";
	const last = cleanPart(parts.lastName);
	const first = cleanPart(parts.firstName);
	const middle = cleanPart(parts.middleName ?? parts.patronymic);

	const ordered =
		nameOrderStyle === "given_first"
			? [first, middle, last]
			: [last, first, middle];

	const nonEmpty = ordered.filter((segment) => segment.length > 0);
	if (nonEmpty.length > 0) {
		return nonEmpty.join(" ");
	}
	return cleanPart(parts.fullName);
}

/**
 * Formats a compact display name (e.g. "Иванов А. С." for family_first, "Alice Smith" for given_first).
 */
export function formatPersonShortName(
	parts: PersonNameParts | null | undefined,
	nameOrderStyle: NameOrderStyle = "family_first",
): string {
	if (!parts) return "";
	const last = cleanPart(parts.lastName);
	const first = cleanPart(parts.firstName);
	const middle = cleanPart(parts.middleName ?? parts.patronymic);

	if (!last && !first) {
		return cleanPart(parts.fullName);
	}

	if (nameOrderStyle === "given_first") {
		if (first && last) return `${first} ${last}`;
		return first || last;
	}

	const firstInitial = first ? `${first.slice(0, 1)}.` : "";
	const middleInitial = middle ? `${middle.slice(0, 1)}.` : "";
	const segments = [last, firstInitial, middleInitial].filter((s) => s.length > 0);
	return segments.join(" ");
}
