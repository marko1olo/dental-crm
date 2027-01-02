import {
	type CountryCode,
	findCountryCompliancePack,
	formatPhoneForLocale,
	normalizePhoneToE164,
} from "@dental/shared/intl";
import { formatPhoneNumber, isValidRussianPhone } from "../utils/inputSanitation";

const COUNTRY_SAMPLE_LOCAL_PHONE: Readonly<Record<CountryCode, string>> = {
	RU: "9991234567",
	KZ: "7011234567",
	UZ: "901234567",
	BY: "291234567",
	AM: "91123456",
	GE: "555123456",
	AZ: "501234567",
	DE: "15123456789",
	GB: "7700900123",
	FR: "612345678",
	ES: "612345678",
	TR: "5321234567",
	AE: "501234567",
	SA: "501234567",
	KW: "50123456",
	BH: "36123456",
	OM: "91234567",
	IL: "501234567",
	US: "5551234567",
	CA: "4165550123",
	JP: "9012345678",
};

/**
 * Returns a localized, country-appropriate synthetic sample phone number
 * formatted via `@dental/shared/intl` (`formatPhoneForLocale`) without
 * hardcoding `+7` in UI components.
 */
export function getSamplePhoneForCountry(countryCode: CountryCode = "RU"): string {
	const localSample = COUNTRY_SAMPLE_LOCAL_PHONE[countryCode] ?? COUNTRY_SAMPLE_LOCAL_PHONE.RU;
	return formatPhoneForLocale(localSample, countryCode);
}

function resolveNormalizedCountryCode(countryCode?: string | null | undefined): CountryCode {
	const pack = countryCode ? findCountryCompliancePack(countryCode) : null;
	return pack ? pack.countryCode : "RU";
}

function hasExplicitForeignPhonePrefix(trimmed: string): boolean {
	return (trimmed.startsWith("+") && !trimmed.startsWith("+7")) || trimmed.startsWith("00");
}

function hasPhoneMaskChars(trimmed: string): boolean {
	return /[*•]/.test(trimmed);
}

function sanitizeMaskedPhone(raw: string): string {
	return raw.replace(/[^\d+\s().\-*•]/g, "").trim();
}

/**
 * Formats live phone input without hijacking non-RU numbers with a `+7` mask.
 * - Preserves already-masked numbers (`*` / `•`, 152-FZ) while stripping unsafe/non-phone characters.
 * - Uses smooth `+7 (XXX) ...` typing mask strictly for RU numbers without a foreign `+` or `00` prefix.
 * - Delegates all international prefixes (`+49`, `+998`, `+971`, `+1`, `0049`, etc.) and non-RU locales
 *   (including KZ `701...` / `8701...` mobile codes) to `@dental/shared/intl` `formatPhoneForLocale`,
 *   preserving trailing whitespace while the user is still typing a partial number.
 */
export function formatPhoneInputForLocale(
	raw: string | null | undefined,
	countryCode: string | null | undefined = "RU",
): string {
	if (!raw) return "";
	const trimmed = raw.trim();
	if (!trimmed) return "";
	if (hasPhoneMaskChars(trimmed)) {
		return sanitizeMaskedPhone(trimmed);
	}
	const resolvedCountry = resolveNormalizedCountryCode(countryCode);
	if (!hasExplicitForeignPhonePrefix(trimmed) && resolvedCountry === "RU") {
		return formatPhoneNumber(raw);
	}
	const sanitized = raw.replace(/[^\d+\s().\-]/g, "");
	const normalized = formatPhoneForLocale(sanitized, resolvedCountry);
	if (normalized === sanitized.trim()) {
		return sanitized;
	}
	return normalized;
}

/**
 * Validates a phone number using E.164 rules for non-RU clinics and explicit international prefixes
 * (`+49`, `+998`, `+971`, `+1`, `00...`), while keeping strict RU validation for bare Russian numbers.
 */
export function isValidPhoneForLocale(
	raw: string | null | undefined,
	countryCode: string | null | undefined = "RU",
): boolean {
	if (!raw) return false;
	const trimmed = raw.trim();
	if (!trimmed) return false;
	const resolvedCountry = resolveNormalizedCountryCode(countryCode);
	if (resolvedCountry === "RU" && !hasExplicitForeignPhonePrefix(trimmed)) {
		return isValidRussianPhone(trimmed);
	}
	return normalizePhoneToE164(trimmed, resolvedCountry) !== null;
}
