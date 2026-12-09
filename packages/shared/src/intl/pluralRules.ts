/**
 * packages/shared/src/intl/pluralRules.ts
 *
 * Native Intl.PluralRules helper (I18N-10) supporting all 6 CLDR plural categories:
 * `zero | one | two | few | many | other` (Arabic 6 forms, Russian 3 forms, English 2 forms, Kazakh 1 form).
 *
 * Replaces fragile manual `mod10 / mod100` Russian plural helpers across UI and A4 print.
 */

export const PLURAL_CATEGORIES = [
	"zero",
	"one",
	"two",
	"few",
	"many",
	"other",
] as const;

export type PluralCategory = (typeof PLURAL_CATEGORIES)[number];

export type PluralForms = Partial<Record<PluralCategory, string>> & {
	readonly other: string;
};

export interface FormatPluralOptions {
	readonly type?: "cardinal" | "ordinal" | undefined;
	/** Defaults to "latn" (Western Arabic 0-9) per I18N-05 #6 so tooth/receipt counts remain readable in Arabic clinics. */
	readonly numberingSystem?: "latn" | "locale" | undefined;
	/** When true (default), replaces `{count}` and `#` placeholders inside the chosen form. */
	readonly interpolateCount?: boolean | undefined;
}

const MAX_CACHE_ENTRIES = 64;
const pluralRulesCache = new Map<string, Intl.PluralRules>();
const numberFormatCache = new Map<string, Intl.NumberFormat>();

function resolveSupportedIntlLocale(
	locale: string,
	checker: (locales: string[]) => string[],
): string {
	const candidate = locale.trim();
	if (!candidate || !/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(candidate)) {
		return "en-US";
	}
	const supported = checker([candidate]);
	return supported[0] ?? "en-US";
}

function getCachedPluralRules(
	locale: string,
	type: "cardinal" | "ordinal",
): Intl.PluralRules {
	const safeLocale = resolveSupportedIntlLocale(
		locale,
		(list) => Intl.PluralRules.supportedLocalesOf(list),
	);
	const key = `${safeLocale}::${type}`;
	const cached = pluralRulesCache.get(key);
	if (cached) return cached;

	if (pluralRulesCache.size >= MAX_CACHE_ENTRIES) {
		const oldestKey = pluralRulesCache.keys().next().value;
		if (oldestKey !== undefined) {
			pluralRulesCache.delete(oldestKey);
		}
	}

	const rules = new Intl.PluralRules(safeLocale, { type });
	pluralRulesCache.set(key, rules);
	return rules;
}

function getCachedNumberFormat(
	locale: string,
	numberingSystem: "latn" | "locale",
): Intl.NumberFormat {
	const safeLocale = resolveSupportedIntlLocale(
		locale,
		(list) => Intl.NumberFormat.supportedLocalesOf(list),
	);
	const key = `${safeLocale}::${numberingSystem}`;
	const cached = numberFormatCache.get(key);
	if (cached) return cached;

	if (numberFormatCache.size >= MAX_CACHE_ENTRIES) {
		const oldestKey = numberFormatCache.keys().next().value;
		if (oldestKey !== undefined) {
			numberFormatCache.delete(oldestKey);
		}
	}

	const fmt = new Intl.NumberFormat(
		safeLocale,
		numberingSystem === "latn" ? { numberingSystem: "latn" } : {},
	);
	numberFormatCache.set(key, fmt);
	return fmt;
}

function isPluralCategory(value: string): value is PluralCategory {
	return (PLURAL_CATEGORIES as readonly string[]).includes(value);
}

/**
 * Resolves the CLDR plural category (`zero | one | two | few | many | other`)
 * for `count` in the given BCP-47 locale using native `Intl.PluralRules`.
 */
export function selectPluralCategory(
	locale: string,
	count: number,
	type: "cardinal" | "ordinal" = "cardinal",
): PluralCategory {
	const safeCount = Number.isFinite(count) ? count : 0;
	const rules = getCachedPluralRules(locale, type);
	const selected = rules.select(safeCount);
	return isPluralCategory(selected) ? selected : "other";
}

/**
 * Formats a localized plural string using native `Intl.PluralRules`.
 *
 * Supports:
 * - Arabic (`ar` / `ar-AE`): all 6 forms (`zero`, `one`, `two`, `few`, `many`, `other`)
 * - Russian (`ru` / `ru-RU`): `one`, `few`, `many`, `other`
 * - English (`en` / `en-US`): `one`, `other`
 * - Kazakh (`kk` / `kk-KZ`): `other` (or `one` when supplied)
 *
 * Replaces `{count}` and `#` placeholders with the formatted count (Western digits by default).
 */
export function formatPlural(
	locale: string,
	count: number,
	forms: PluralForms,
	options?: FormatPluralOptions,
): string {
	const safeCount = Number.isFinite(count) ? count : 0;
	const type = options?.type ?? "cardinal";
	const numberingSystem = options?.numberingSystem ?? "latn";
	const interpolateCount = options?.interpolateCount ?? true;

	const category = selectPluralCategory(locale, safeCount, type);
	const template =
		(safeCount === 0 && forms.zero !== undefined ? forms.zero : undefined) ??
		forms[category] ??
		forms.other;

	if (!interpolateCount) {
		return template;
	}

	const formattedCount = getCachedNumberFormat(locale, numberingSystem).format(safeCount);
	return template
		.replace(/\{count\}/g, formattedCount)
		.replace(/#/g, formattedCount);
}
