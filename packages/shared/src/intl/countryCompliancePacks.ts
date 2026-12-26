/**
 * packages/shared/src/intl/countryCompliancePacks.ts
 *
 * Unified CountryCompliancePack registry ("Plugins, not if/else") and
 * identity validation helpers.
 */

import { validateRussianInn, validateRussianKpp } from "../finance/taxDeduction.js";
import { isValidSnils } from "../utils/snils.js";
import {
	type CodingSystem,
	codingSystemSchema,
	COUNTRY_CODES,
	type CountryCode,
	countryCodeSchema,
	type CountryCompliancePack,
	type DateFormatStyle,
	dateFormatStyleSchema,
	type FiscalDriver,
	fiscalDriverSchema,
	type GovExchangeDriver,
	govExchangeDriverSchema,
	type IdentityFieldSpec,
	type IdentityValidationResult,
	type IdentityValidationTarget,
	type NameOrderStyle,
	nameOrderStyleSchema,
	type PrivacyFramework,
	privacyFrameworkSchema,
	type StatutoryRetentionYears,
	type TaxMode,
	taxModeSchema,
	type TextDirection,
	textDirectionSchema,
	type TimeFormatStyle,
	timeFormatStyleSchema,
	type ToothNotation,
	toothNotationSchema,
	type ValidateCountryIdentityOptions,
} from "./countryPackContracts.js";
import { COUNTRY_PACKS_CIS_EU } from "./countryPacksCisEu.js";
import { COUNTRY_PACKS_GLOBAL } from "./countryPacksGlobal.js";

export {
	codingSystemSchema,
	COUNTRY_CODES,
	countryCodeSchema,
	dateFormatStyleSchema,
	fiscalDriverSchema,
	govExchangeDriverSchema,
	nameOrderStyleSchema,
	privacyFrameworkSchema,
	taxModeSchema,
	textDirectionSchema,
	timeFormatStyleSchema,
	toothNotationSchema,
	type CodingSystem,
	type CountryCode,
	type CountryCompliancePack,
	type DateFormatStyle,
	type FiscalDriver,
	type GovExchangeDriver,
	type IdentityFieldSpec,
	type IdentityValidationResult,
	type IdentityValidationTarget,
	type NameOrderStyle,
	type PrivacyFramework,
	type StatutoryRetentionYears,
	type TaxMode,
	type TextDirection,
	type TimeFormatStyle,
	type ToothNotation,
	type ValidateCountryIdentityOptions,
};

export const COUNTRY_COMPLIANCE_PACKS: Readonly<Record<CountryCode, CountryCompliancePack>> =
	Object.freeze({
		...COUNTRY_PACKS_CIS_EU,
		...COUNTRY_PACKS_GLOBAL,
	});

export const ISO_3166_ALPHA2_REGEX = /^[A-Z]{2}$/;

export function isIsoCountryCode(code: unknown): code is string {
	return typeof code === "string" && ISO_3166_ALPHA2_REGEX.test(code);
}

export function isSupportedCountryCode(code: string): code is CountryCode {
	return countryCodeSchema.safeParse(code.trim().toUpperCase()).success;
}

export function findCountryCompliancePack(
	countryCode: string | null | undefined,
): CountryCompliancePack | null {
	if (!countryCode) return null;
	const parsed = countryCodeSchema.safeParse(countryCode.trim().toUpperCase());
	return parsed.success ? COUNTRY_COMPLIANCE_PACKS[parsed.data] : null;
}

export function getCountryCompliancePack(
	countryCode: CountryCode | string = "RU",
): CountryCompliancePack {
	const pack = findCountryCompliancePack(countryCode);
	if (!pack) {
		throw new Error(`Неподдерживаемый код страны ISO 3166-1: "${countryCode}".`);
	}
	return pack;
}

/**
 * Validates and normalizes tax or patient government IDs according to the active
 * CountryCompliancePack without blocking flexible/walk-in input by default.
 */
export function validateCountryIdentityId(
	countryCode: CountryCode | string,
	target: IdentityValidationTarget,
	rawValue: string | null | undefined,
	options?: ValidateCountryIdentityOptions,
): IdentityValidationResult {
	const pack = getCountryCompliancePack(countryCode);
	const spec = target === "org_tax_id" ? pack.orgTaxIdSpec : pack.patientGovIdSpec;
	const trimmed = (rawValue ?? "").trim();

	if (trimmed.length === 0) {
		const allowEmpty = options?.allowEmpty ?? !spec.requiredForWalkinPatient;
		if (allowEmpty || !options?.strict) {
			return { valid: true, normalized: "", warningOnly: false };
		}
		return {
			valid: false,
			normalized: "",
			warningOnly: false,
			reason: `${spec.labelRu}: значение обязательно в строгом режиме.`,
		};
	}

	const normalized = trimmed.toUpperCase().replace(/[\s\-_]+/g, "");
	const strict = options?.strict ?? !spec.allowFlexibleBypass;

	if (spec.checksumValidatorId === "ru_inn") {
		const innCheck = validateRussianInn(normalized);
		if (!innCheck.isValid) {
			return {
				valid: !strict,
				normalized,
				warningOnly: !strict,
				reason:
					innCheck.errorMessageRu ??
					`${spec.labelRu}: некорректный формат или контрольное число.`,
			};
		}
		return { valid: true, normalized, warningOnly: false };
	}

	if (spec.checksumValidatorId === "ru_snils") {
		if (!isValidSnils(trimmed)) {
			return {
				valid: !strict,
				normalized,
				warningOnly: !strict,
				reason: `${spec.labelRu}: некорректный формат или контрольное число.`,
			};
		}
		return { valid: true, normalized, warningOnly: false };
	}

	if (spec.checksumValidatorId === "ru_kpp") {
		const kppCheck = validateRussianKpp(normalized);
		if (!kppCheck.isValid) {
			return {
				valid: !strict,
				normalized,
				warningOnly: !strict,
				reason: kppCheck.errorMessageRu ?? `${spec.labelRu}: некорректный КПП.`,
			};
		}
		return { valid: true, normalized, warningOnly: false };
	}

	if (!spec.pattern.test(normalized)) {
		return {
			valid: !strict,
			normalized,
			warningOnly: !strict,
			reason: `${spec.labelRu}: формат не соответствует шаблону (${spec.placeholder}).`,
		};
	}

	return { valid: true, normalized, warningOnly: false };
}
