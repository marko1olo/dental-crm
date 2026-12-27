/**
 * currencyAndFiscalHelpers.ts — Typed parsers, strict exchange rate math,
 * and RBAC helpers for CurrencyAndFiscalCodesCard (Mandates 8n, 8be, 8bi, 8bm).
 */

import {
	CIS_CURRENCY_CODES,
	CIS_CURRENCY_CONFIGS,
	type CisCurrencyCode,
	type MinorUnitDigits,
	type RegulatoryProfile,
} from "@dental/shared";
import { isPlainRecord } from "../../../../lib/apiResponseHandler";
import { getCachedActiveStaffUser } from "../../../../services/offline/offlineStorage";
import { extractCachedStaffRole } from "../../../../native/workstation/workstationStandbyAndLeaseClient";
import {
	parseStrictFiniteNumber,
	parseStrictKopecksBigInt,
} from "../../../../utils/strictNumberParsing";
import type { SettingsVisibilityContext } from "../../shell/types";

const BLOCKED_ROLES: ReadonlySet<string> = new Set([
	"doctor",
	"assistant",
	"nurse",
	"senior_nurse",
	"dental_technician",
	"lab_technician",
	"call_center_operator",
	"marketer",
	"registrar",
	"curator",
]);

export type CisCountryCodeUi = "RU" | "KZ" | "BY" | "UZ" | "AM" | "KG";

export const CIS_COUNTRY_OPTIONS: readonly {
	readonly value: CisCountryCodeUi;
	readonly label: string;
}[] = [
	{ value: "RU", label: "Россия (RU)" },
	{ value: "KZ", label: "Казахстан (KZ)" },
	{ value: "BY", label: "Беларусь (BY)" },
	{ value: "UZ", label: "Узбекистан (UZ)" },
	{ value: "AM", label: "Армения (AM)" },
	{ value: "KG", label: "Кыргызстан (KG)" },
];

export const REGULATORY_PROFILE_OPTIONS: readonly {
	readonly value: RegulatoryProfile;
	readonly label: string;
}[] = [
	{ value: "rf_323fz", label: "Россия (стандарты РФ)" },
	{ value: "kz_mz", label: "Казахстан (стандарты РК)" },
	{ value: "by_mz", label: "Беларусь (стандарты РБ)" },
	{ value: "uz_mz", label: "Узбекистан (стандарты РУз)" },
	{ value: "am_mz", label: "Армения (стандарты РА)" },
	{ value: "custom", label: "Свободный профиль" },
];

export const CIS_CURRENCY_OPTIONS: readonly {
	readonly value: CisCurrencyCode;
	readonly label: string;
}[] = CIS_CURRENCY_CODES.map((code) => {
	const cfg = CIS_CURRENCY_CONFIGS[code];
	return {
		value: code,
		label: `${cfg.code} (${cfg.symbol}) — ${cfg.nameRu}`,
	};
});

export function canAccessCurrencyAndFiscalSettings(
	visibility: SettingsVisibilityContext | undefined,
	storeClinicMode: string | null | undefined,
): boolean {
	const isSolo =
		visibility?.isSoloDoctor === true ||
		visibility?.clinicMode === "solo_doctor" ||
		storeClinicMode === "solo_doctor";
	if (isSolo) return true;
	const rawRole = visibility?.role ?? extractCachedStaffRole(getCachedActiveStaffUser());
	const normalizedRole = (rawRole ?? "").trim().toLowerCase();
	if (!normalizedRole) return true;
	return !BLOCKED_ROLES.has(normalizedRole);
}

export function isCisCurrencyCode(val: string): val is CisCurrencyCode {
	return (CIS_CURRENCY_CODES as readonly string[]).includes(val);
}

export function isRegulatoryProfile(val: string): val is RegulatoryProfile {
	return (
		val === "rf_323fz" ||
		val === "kz_mz" ||
		val === "by_mz" ||
		val === "uz_mz" ||
		val === "am_mz" ||
		val === "custom"
	);
}

export function isCisCountryCodeUi(val: string): val is CisCountryCodeUi {
	return (
		val === "RU" ||
		val === "KZ" ||
		val === "BY" ||
		val === "UZ" ||
		val === "AM" ||
		val === "KG"
	);
}

export interface ClinicCurrencySettingsDto {
	readonly currencyCode: CisCurrencyCode;
	readonly minorUnitDigits: MinorUnitDigits;
	readonly displayFractionDigits: MinorUnitDigits;
	readonly regulatoryProfile: RegulatoryProfile;
	readonly currencyLocked: boolean;
	readonly symbol: string;
	readonly fiscalProviderHint: string;
}

export interface CurrencyExchangeSnapshotDto {
	readonly id: string;
	readonly baseCurrency: CisCurrencyCode;
	readonly quoteCurrency: CisCurrencyCode;
	readonly rateMicros: bigint;
	readonly effectiveDate: string;
	readonly sourceCode: string;
}

export interface ConsolidatedCurrencyLineDto {
	readonly branchLabel: string;
	readonly sourceCurrency: CisCurrencyCode;
	readonly sourceAmountMinor: bigint;
	readonly targetAmountMinor: bigint;
}

export interface ConsolidatedCurrencyResultDto {
	readonly targetCurrency: CisCurrencyCode;
	readonly effectiveDate: string;
	readonly totalTargetMinor: bigint;
	readonly lines: readonly ConsolidatedCurrencyLineDto[];
}

export interface CisFiscalCodeItemDto {
	readonly id: string;
	readonly serviceCatalogItemId: string;
	readonly countryCode: CisCountryCodeUi;
	readonly fiscalCode: string;
	readonly packageCode: string | null;
	readonly taxDeductionCode: "1" | "2" | null;
}

function readStr(rec: Record<string, unknown>, key: string): string | null {
	const val = rec[key];
	return typeof val === "string" && val.trim().length > 0 ? val.trim() : null;
}

function readBigInt(rec: Record<string, unknown>, key: string): bigint | null {
	const val = rec[key];
	if (typeof val === "bigint" || typeof val === "number" || typeof val === "string") {
		return parseStrictKopecksBigInt(val);
	}
	return null;
}

export function parseClinicCurrencySettings(
	raw: Record<string, unknown>,
): ClinicCurrencySettingsDto {
	const rawCode = readStr(raw, "currencyCode") ?? "RUB";
	const currencyCode: CisCurrencyCode = isCisCurrencyCode(rawCode) ? rawCode : "RUB";
	const cfg = CIS_CURRENCY_CONFIGS[currencyCode];
	const rawProfile = readStr(raw, "regulatoryProfile") ?? cfg.defaultRegulatoryProfile;
	const regulatoryProfile: RegulatoryProfile = isRegulatoryProfile(rawProfile)
		? rawProfile
		: cfg.defaultRegulatoryProfile;
	const minorUnitDigits: MinorUnitDigits =
		raw.minorUnitDigits === 0 ? 0 : raw.minorUnitDigits === 3 ? 3 : 2;
	const displayFractionDigits: MinorUnitDigits =
		raw.displayFractionDigits === 0 ? 0 : raw.displayFractionDigits === 3 ? 3 : 2;
	return {
		currencyCode,
		minorUnitDigits,
		displayFractionDigits,
		regulatoryProfile,
		currencyLocked: raw.currencyLocked === true,
		symbol: readStr(raw, "symbol") ?? cfg.symbol,
		fiscalProviderHint: readStr(raw, "fiscalProviderHint") ?? cfg.fiscalProviderHint,
	};
}

export function parseExchangeSnapshotsResponse(
	raw: Record<string, unknown>,
): CurrencyExchangeSnapshotDto[] {
	const list = Array.isArray(raw.snapshots) ? raw.snapshots : [];
	const items: CurrencyExchangeSnapshotDto[] = [];
	for (const entry of list) {
		if (!isPlainRecord(entry)) continue;
		const id = readStr(entry, "id");
		const baseRaw = readStr(entry, "baseCurrency");
		const quoteRaw = readStr(entry, "quoteCurrency");
		const rateMicros = readBigInt(entry, "rateMicros");
		if (!id || !baseRaw || !quoteRaw || !isCisCurrencyCode(baseRaw) || !isCisCurrencyCode(quoteRaw) || rateMicros === null) {
			continue;
		}
		items.push({
			id,
			baseCurrency: baseRaw,
			quoteCurrency: quoteRaw,
			rateMicros,
			effectiveDate: readStr(entry, "effectiveDate") ?? "",
			sourceCode: readStr(entry, "sourceCode") ?? "manual",
		});
	}
	return items;
}

export function parseConsolidationResponse(
	raw: Record<string, unknown>,
	fallbackCurrency: CisCurrencyCode,
	fallbackDate: string,
): ConsolidatedCurrencyResultDto {
	const targetRaw = readStr(raw, "targetCurrency") ?? fallbackCurrency;
	const targetCurrency: CisCurrencyCode = isCisCurrencyCode(targetRaw)
		? targetRaw
		: fallbackCurrency;
	const totalTargetMinor =
		readBigInt(raw, "totalTargetMinor") ??
		readBigInt(raw, "totalMinor") ??
		0n;
	const rawLines = Array.isArray(raw.lines) ? raw.lines : [];
	const lines: ConsolidatedCurrencyLineDto[] = [];
	for (const entry of rawLines) {
		if (!isPlainRecord(entry)) continue;
		const srcRaw = readStr(entry, "sourceCurrency") ?? targetCurrency;
		const sourceCurrency: CisCurrencyCode = isCisCurrencyCode(srcRaw) ? srcRaw : targetCurrency;
		lines.push({
			branchLabel: readStr(entry, "branchLabel") ?? "Филиал",
			sourceCurrency,
			sourceAmountMinor: readBigInt(entry, "sourceAmountMinor") ?? 0n,
			targetAmountMinor: readBigInt(entry, "targetAmountMinor") ?? 0n,
		});
	}
	return {
		targetCurrency,
		effectiveDate: readStr(raw, "effectiveDate") ?? fallbackDate,
		totalTargetMinor,
		lines,
	};
}

export function parseCisFiscalCodesList(
	rawList: readonly Record<string, unknown>[],
): CisFiscalCodeItemDto[] {
	const items: CisFiscalCodeItemDto[] = [];
	for (const entry of rawList) {
		const id = readStr(entry, "id") ?? readStr(entry, "serviceCatalogItemId");
		const serviceCatalogItemId = readStr(entry, "serviceCatalogItemId");
		const countryRaw = readStr(entry, "countryCode");
		const fiscalCode = readStr(entry, "fiscalCode");
		if (!id || !serviceCatalogItemId || !countryRaw || !isCisCountryCodeUi(countryRaw) || !fiscalCode) {
			continue;
		}
		const taxRaw = readStr(entry, "taxDeductionCode");
		const taxDeductionCode: "1" | "2" | null =
			taxRaw === "1" ? "1" : taxRaw === "2" ? "2" : null;
		items.push({
			id,
			serviceCatalogItemId,
			countryCode: countryRaw,
			fiscalCode,
			packageCode: readStr(entry, "packageCode"),
			taxDeductionCode,
		});
	}
	return items;
}

/**
 * Strictly parses a decimal exchange rate (e.g. "5.45", "12 750,5") into integer `rateMicros` (10^6 scale).
 * Returns null for empty, non-positive, or invalid inputs (zero silent fallbacks).
 */
export function parseExchangeRateToMicros(raw: string): number | null {
	const parsed = parseStrictFiniteNumber(raw);
	if (parsed === null || parsed <= 0) return null;
	const micros = Math.round(parsed * 1_000_000);
	if (!Number.isSafeInteger(micros) || micros <= 0 || micros > 1_000_000_000_000) {
		return null;
	}
	return micros;
}

export function formatRateMicros(rateMicros: bigint): string {
	const whole = rateMicros / 1_000_000n;
	const frac = (rateMicros % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
	return frac.length > 0 ? `${whole.toString()},${frac}` : whole.toString();
}

export function formatExchangeSourceLabel(sourceCode: string): string {
	switch (sourceCode.toLowerCase()) {
		case "manual":
			return "Вручную";
		case "cbr":
			return "ЦБ РФ";
		case "nbrk":
			return "НБ РК";
		case "nbrb":
			return "НБ РБ";
		case "cbu":
			return "ЦБ РУз";
		default:
			return sourceCode;
	}
}
