/**
 * packages/shared/src/intl/countryPackContracts.ts
 *
 * Canonical TypeScript & Zod contracts for CountryCompliancePack.
 */

import { z } from "zod";
import type { WorldCurrencyCode } from "./currencySpecsData.js";

export const COUNTRY_CODES = [
	"RU",
	"KZ",
	"UZ",
	"BY",
	"AM",
	"GE",
	"AZ",
	"DE",
	"GB",
	"FR",
	"ES",
	"TR",
	"AE",
	"SA",
	"KW",
	"BH",
	"OM",
	"IL",
	"US",
	"CA",
	"JP",
] as const;

export const countryCodeSchema = z.enum(COUNTRY_CODES);
export type CountryCode = z.infer<typeof countryCodeSchema>;

export const toothNotationSchema = z.enum(["fdi", "universal", "palmer"]);
export type ToothNotation = z.infer<typeof toothNotationSchema>;

export const textDirectionSchema = z.enum(["ltr", "rtl"]);
export type TextDirection = z.infer<typeof textDirectionSchema>;

export const taxModeSchema = z.enum([
	"none",
	"vat_inclusive",
	"vat_exclusive",
	"sales_tax_line",
]);
export type TaxMode = z.infer<typeof taxModeSchema>;

export const codingSystemSchema = z.enum([
	"ICD-10",
	"ICD-10-CM",
	"ICD-11",
	"CDT",
	"GOZ",
	"BEMA",
	"NHS_UDA",
	"CCAM",
	"RF_804N",
	"LOCAL_CUSTOM",
]);
export type CodingSystem = z.infer<typeof codingSystemSchema>;

export const privacyFrameworkSchema = z.enum([
	"fz152",
	"gdpr",
	"hipaa",
	"uae_pdpl",
	"kz_pd",
	"general",
]);
export type PrivacyFramework = z.infer<typeof privacyFrameworkSchema>;

export const fiscalDriverSchema = z.enum([
	"rf_54fz",
	"kz_webkassa",
	"uz_soliq",
	"by_skko",
	"am_gnk",
	"de_tse",
	"fr_nf525",
	"sa_zatca",
	"eu_peppol",
	"tr_efatura",
	"invoice_only",
]);
export type FiscalDriver = z.infer<typeof fiscalDriverSchema>;

export const govExchangeDriverSchema = z.enum([
	"rf_egisz",
	"kz_damumed",
	"uz_dmed",
	"fhir_r4",
	"none",
]);
export type GovExchangeDriver = z.infer<typeof govExchangeDriverSchema>;

export const nameOrderStyleSchema = z.enum(["family_first", "given_first"]);
export type NameOrderStyle = z.infer<typeof nameOrderStyleSchema>;

export const dateFormatStyleSchema = z.enum([
	"dmy_dot",
	"dmy_slash",
	"mdy_slash",
	"ymd_iso",
]);
export type DateFormatStyle = z.infer<typeof dateFormatStyleSchema>;

export const timeFormatStyleSchema = z.enum(["24h", "12h"]);
export type TimeFormatStyle = z.infer<typeof timeFormatStyleSchema>;

export interface IdentityFieldSpec {
	readonly kind: string;
	readonly labelEn: string;
	readonly labelRu: string;
	readonly placeholder: string;
	readonly pattern: RegExp;
	readonly requiredForWalkinPatient: boolean;
	readonly allowFlexibleBypass: boolean;
	readonly checksumValidatorId?: "ru_inn" | "ru_snils" | "ru_kpp" | undefined;
}

export interface StatutoryRetentionYears {
	readonly medicalRecord: number;
	readonly radiology: number;
	readonly financial: number;
}

export interface CountryCompliancePack {
	readonly countryCode: CountryCode;
	readonly nameEn: string;
	readonly nameRu: string;
	readonly defaultLocale: string;
	readonly supportedLocales: readonly string[];
	readonly direction: TextDirection;
	readonly defaultCurrency: WorldCurrencyCode;
	readonly defaultTimeZone: string;
	readonly defaultToothNotation: ToothNotation;
	readonly codingSystems: readonly CodingSystem[];
	readonly taxMode: TaxMode;
	readonly defaultTaxRatesBps: readonly number[];
	readonly phoneDefaultCountry: CountryCode;
	readonly phoneCallingCode: string;
	readonly orgTaxIdSpec: IdentityFieldSpec;
	readonly patientGovIdSpec: IdentityFieldSpec;
	readonly statutoryRetentionYears: StatutoryRetentionYears;
	readonly privacyFramework: PrivacyFramework;
	readonly fiscalDriver: FiscalDriver;
	readonly govExchangeDriver: GovExchangeDriver;
	readonly regulatoryProfile: "rf_323fz" | "kz_mz" | "by_mz" | "uz_mz" | "am_mz" | "custom";
	readonly weekStartDay: 0 | 1 | 6;
	readonly nameOrderStyle: NameOrderStyle;
	readonly dateFormatStyle: DateFormatStyle;
	readonly timeFormatStyle: TimeFormatStyle;
}

export type IdentityValidationTarget = "org_tax_id" | "patient_gov_id";

export interface IdentityValidationResult {
	readonly valid: boolean;
	readonly normalized: string;
	readonly warningOnly: boolean;
	readonly reason?: string | undefined;
}

export interface ValidateCountryIdentityOptions {
	readonly strict?: boolean | undefined;
	readonly allowEmpty?: boolean | undefined;
}
