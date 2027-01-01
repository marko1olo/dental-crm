/**
 * Phone Number Normalization & Fuzzy Match Algorithms (E.164-safe)
 */

import { normalizeInternationalPhoneToE164 } from "../intl/personAndPhoneFormatters.js";

export interface NormalizePhoneOptions {
	readonly defaultCountryCode?: string | null | undefined;
	readonly assumeRussiaForLocalDigits?: boolean | undefined;
}

type CountryOrOptions = string | NormalizePhoneOptions | null | undefined;

function resolveCountryOptions(countryOrOptions?: CountryOrOptions): {
	readonly countryCode: string | null;
	readonly assumeRussiaForLocalDigits: boolean;
} {
	if (typeof countryOrOptions === "string") {
		const trimmed = countryOrOptions.trim().toUpperCase();
		return {
			countryCode: trimmed || null,
			assumeRussiaForLocalDigits: trimmed === "RU",
		};
	}
	if (countryOrOptions && typeof countryOrOptions === "object") {
		const rawCode = countryOrOptions.defaultCountryCode?.trim().toUpperCase() || null;
		const assumeRu =
			countryOrOptions.assumeRussiaForLocalDigits === true ||
			(countryOrOptions.assumeRussiaForLocalDigits !== false && rawCode === "RU");
		return {
			countryCode: rawCode,
			assumeRussiaForLocalDigits: assumeRu,
		};
	}
	return {
		countryCode: null,
		assumeRussiaForLocalDigits: false,
	};
}

function hasExplicitInternationalPrefix(raw: string): boolean {
	const trimmed = raw.trim();
	if (trimmed.startsWith("+")) return true;
	const digits = trimmed.replace(/\D/g, "");
	return digits.startsWith("00") && digits.length >= 9;
}

export function normalizePhoneDigits(phone: string | null | undefined): string {
	if (!phone) return "";
	return phone.replace(/\D/g, "");
}

export function normalizePhone(
	value: string | null | undefined,
	defaultCountryCodeOrOptions?: CountryOrOptions,
): string | null {
	if (!value) return null;
	const trimmed = String(value).trim();
	if (!trimmed) return null;

	const hasPlus = trimmed.startsWith("+");
	if (hasPlus && trimmed.indexOf("+", 1) !== -1) {
		return null;
	}

	const digits = trimmed.replace(/\D/g, "");
	if (!digits) return null;

	// Explicit '+' international numbers keep their real calling code (never rewritten to +7).
	if (hasPlus) {
		if (digits.length >= 7 && digits.length <= 15) {
			return `+${digits}`;
		}
		return null;
	}

	// Explicit '00' international dialing prefix (e.g., 00493012345678).
	if (digits.startsWith("00") && digits.length >= 9 && digits.length <= 17) {
		const intlDigits = digits.slice(2);
		if (intlDigits.length >= 7 && intlDigits.length <= 15 && !intlDigits.startsWith("0")) {
			return `+${intlDigits}`;
		}
		return null;
	}

	const { countryCode, assumeRussiaForLocalDigits } = resolveCountryOptions(
		defaultCountryCodeOrOptions,
	);

	// Only assume Russia (+7) for bare 10-digit or leading-8 11-digit numbers when explicitly opted in.
	if (assumeRussiaForLocalDigits) {
		if (digits.length === 10) return `+7${digits}`;
		if (digits.length === 11 && digits.startsWith("8")) return `+7${digits.slice(1)}`;
		if (digits.length === 11 && digits.startsWith("7")) return `+${digits}`;
	}

	// Explicit non-RU country code delegates to ITU-T E.164 rules SSOT.
	if (countryCode && countryCode !== "RU") {
		return normalizeInternationalPhoneToE164(trimmed, countryCode);
	}

	// Without explicit country context: never coerce ambiguous 10-digit or 8-prefixed numbers to +7.
	if (digits.length === 10 || (digits.length === 11 && digits.startsWith("8"))) {
		return null;
	}

	if (digits.length >= 11 && digits.length <= 15) {
		return `+${digits}`;
	}

	return null;
}

export function getNationalPhoneDigits(phone: string | null | undefined): string {
	const digits = normalizePhoneDigits(phone);
	if (digits.length >= 10) {
		return digits.slice(-10);
	}
	return digits;
}

export function fuzzyMatchPhone(
	phoneA: string | null | undefined,
	phoneB: string | null | undefined,
	defaultCountryCodeOrOptions?: CountryOrOptions,
): boolean {
	if (!phoneA || !phoneB) return false;
	const digitsA = normalizePhoneDigits(phoneA);
	const digitsB = normalizePhoneDigits(phoneB);

	if (digitsA.length === 0 || digitsB.length === 0) return false;

	const intlA = hasExplicitInternationalPrefix(phoneA);
	const intlB = hasExplicitInternationalPrefix(phoneB);
	const e164A = normalizePhone(phoneA, defaultCountryCodeOrOptions);
	const e164B = normalizePhone(phoneB, defaultCountryCodeOrOptions);

	// Both numbers normalize to E.164 -> require exact country + subscriber match.
	if (e164A && e164B) {
		return e164A === e164B;
	}

	// Never fuzzy-match across explicit international prefixes or mismatched countries.
	if (intlA || intlB) {
		return false;
	}

	if (digitsA === digitsB) return true;

	// Distinct full-length national/international numbers without matching E.164 must not collide.
	if (digitsA.length >= 10 && digitsB.length >= 10) {
		return false;
	}

	// Allow 7-digit local subscriber match strictly for short non-international numbers (<= 10 digits).
	if (
		digitsA.length >= 7 &&
		digitsB.length >= 7 &&
		digitsA.length <= 10 &&
		digitsB.length <= 10
	) {
		return digitsA.slice(-7) === digitsB.slice(-7);
	}

	return false;
}

export function normalizePhoneToNational(value: string | null | undefined): string {
	return getNationalPhoneDigits(value);
}

export function normalizePhoneToE164(
	value: string | null | undefined,
	defaultCountryCodeOrOptions?: CountryOrOptions,
): string | null {
	return normalizePhone(value, defaultCountryCodeOrOptions);
}

/**
 * Builds a safe `tel:` URI without blindly prepending `+7` to non-RU numbers.
 * Preserves explicit `+<cc>...` E.164 numbers, formats national numbers when
 * `defaultCountryCodeOrOptions` is supplied, and otherwise emits plain digits.
 */
export function sanitizeTelHref(
	phone: string | null | undefined,
	defaultCountryCodeOrOptions?: CountryOrOptions,
): string | null {
	if (typeof phone !== "string") return null;
	const trimmed = phone.trim();
	if (!trimmed) return null;
	if (!/^\+?[\d\s().-]+$/.test(trimmed)) return null;
	if (trimmed.startsWith("+") && trimmed.indexOf("+", 1) !== -1) return null;

	const digits = normalizePhoneDigits(trimmed);
	if (digits.length < 7 || digits.length > 15) return null;

	if (trimmed.startsWith("+")) {
		return `tel:+${digits}`;
	}

	const normalized = normalizePhoneToE164(trimmed, defaultCountryCodeOrOptions);
	if (normalized) {
		return `tel:${normalized}`;
	}

	if (digits.startsWith("00") && digits.length >= 9 && digits.length <= 17) {
		return `tel:+${digits.slice(2)}`;
	}

	return `tel:${digits}`;
}

export function normalizePhoneRu(value: string | null | undefined): string {
	return normalizePhone(value, "RU") ?? "";
}

export function isValidRussianPhone(value: string | null | undefined): boolean {
	if (!value) return false;
	const normalized = normalizePhone(value, "RU");
	if (!normalized || !normalized.startsWith("+7") || normalized.length !== 12) {
		return false;
	}
	const firstDigit = normalized[2];
	return firstDigit === "9" || firstDigit === "3" || firstDigit === "4" || firstDigit === "8";
}
