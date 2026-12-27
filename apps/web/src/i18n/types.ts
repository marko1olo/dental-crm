import type {
	CountryCode,
	DateFormatStyle,
	NameOrderStyle,
	TextDirection,
	TimeFormatStyle,
	ToothNotation,
	WorldCurrencyCode,
} from "@dental/shared/intl";
import type { ruRuAuth } from "./dictionaries/ru-RU/auth";
import type { ruRuBilling } from "./dictionaries/ru-RU/billing";
import type { ruRuClinical } from "./dictionaries/ru-RU/clinical";
import type { ruRuCommon } from "./dictionaries/ru-RU/common";
import type { ruRuNav } from "./dictionaries/ru-RU/nav";
import type { ruRuPatients } from "./dictionaries/ru-RU/patients";
import type { ruRuPortal } from "./dictionaries/ru-RU/portal";
import type { ruRuPrint } from "./dictionaries/ru-RU/print";
import type { ruRuSchedule } from "./dictionaries/ru-RU/schedule";
import type { ruRuSettings } from "./dictionaries/ru-RU/settings";

export const SUPPORTED_UI_LOCALES = [
	"ru-RU",
	"en-US",
	"kk-KZ",
	"uz-Latn-UZ",
	"de-DE",
	"es-ES",
	"ar-AE",
] as const;

export type SupportedUiLocale = (typeof SUPPORTED_UI_LOCALES)[number];

export const I18N_NAMESPACES = [
	"common",
	"nav",
	"auth",
	"schedule",
	"patients",
	"clinical",
	"billing",
	"portal",
	"print",
	"settings",
] as const;

export type I18nNamespace = (typeof I18N_NAMESPACES)[number];

export interface CanonicalRuDictionary {
	readonly common: typeof ruRuCommon;
	readonly nav: typeof ruRuNav;
	readonly auth: typeof ruRuAuth;
	readonly schedule: typeof ruRuSchedule;
	readonly patients: typeof ruRuPatients;
	readonly clinical: typeof ruRuClinical;
	readonly billing: typeof ruRuBilling;
	readonly portal: typeof ruRuPortal;
	readonly print: typeof ruRuPrint;
	readonly settings: typeof ruRuSettings;
}

export type NamespaceDictionary<N extends I18nNamespace> = Readonly<
	Record<keyof CanonicalRuDictionary[N], string>
>;

export type LocaleDictionary = {
	readonly [N in I18nNamespace]: NamespaceDictionary<N>;
};

export type PartialLocaleDictionary = {
	readonly [N in I18nNamespace]?: NamespaceDictionary<N> | undefined;
};

type KeyOfNamespace<N extends I18nNamespace> = `${N}.${string & keyof CanonicalRuDictionary[N]}`;

export type I18nKey = {
	[N in I18nNamespace]: KeyOfNamespace<N>;
}[I18nNamespace];

export interface UiLocaleMeta {
	readonly locale: SupportedUiLocale;
	readonly nativeLabel: string;
	readonly shortCode: string;
	readonly countryCode: CountryCode;
	readonly direction: TextDirection;
	readonly defaultCurrency: WorldCurrencyCode;
	readonly defaultTimeZone: string;
	readonly defaultToothNotation: ToothNotation;
	readonly nameOrderStyle: NameOrderStyle;
	readonly dateFormatStyle: DateFormatStyle;
	readonly timeFormatStyle: TimeFormatStyle;
}

export const UI_LOCALE_METADATA: Readonly<Record<SupportedUiLocale, UiLocaleMeta>> = Object.freeze({
	"ru-RU": {
		locale: "ru-RU",
		nativeLabel: "Русский",
		shortCode: "RU",
		countryCode: "RU",
		direction: "ltr",
		defaultCurrency: "RUB",
		defaultTimeZone: "Europe/Moscow",
		defaultToothNotation: "fdi",
		nameOrderStyle: "family_first",
		dateFormatStyle: "dmy_dot",
		timeFormatStyle: "24h",
	},
	"en-US": {
		locale: "en-US",
		nativeLabel: "English",
		shortCode: "EN",
		countryCode: "US",
		direction: "ltr",
		defaultCurrency: "USD",
		defaultTimeZone: "America/New_York",
		defaultToothNotation: "universal",
		nameOrderStyle: "given_first",
		dateFormatStyle: "mdy_slash",
		timeFormatStyle: "12h",
	},
	"kk-KZ": {
		locale: "kk-KZ",
		nativeLabel: "Қазақша",
		shortCode: "KZ",
		countryCode: "KZ",
		direction: "ltr",
		defaultCurrency: "KZT",
		defaultTimeZone: "Asia/Almaty",
		defaultToothNotation: "fdi",
		nameOrderStyle: "family_first",
		dateFormatStyle: "dmy_dot",
		timeFormatStyle: "24h",
	},
	"uz-Latn-UZ": {
		locale: "uz-Latn-UZ",
		nativeLabel: "Oʻzbekcha",
		shortCode: "UZ",
		countryCode: "UZ",
		direction: "ltr",
		defaultCurrency: "UZS",
		defaultTimeZone: "Asia/Tashkent",
		defaultToothNotation: "fdi",
		nameOrderStyle: "family_first",
		dateFormatStyle: "dmy_dot",
		timeFormatStyle: "24h",
	},
	"de-DE": {
		locale: "de-DE",
		nativeLabel: "Deutsch",
		shortCode: "DE",
		countryCode: "DE",
		direction: "ltr",
		defaultCurrency: "EUR",
		defaultTimeZone: "Europe/Berlin",
		defaultToothNotation: "fdi",
		nameOrderStyle: "given_first",
		dateFormatStyle: "dmy_dot",
		timeFormatStyle: "24h",
	},
	"es-ES": {
		locale: "es-ES",
		nativeLabel: "Español (España)",
		shortCode: "ES",
		countryCode: "ES",
		direction: "ltr",
		defaultCurrency: "EUR",
		defaultTimeZone: "Europe/Madrid",
		defaultToothNotation: "fdi",
		nameOrderStyle: "given_first",
		dateFormatStyle: "dmy_slash",
		timeFormatStyle: "24h",
	},
	"ar-AE": {
		locale: "ar-AE",
		nativeLabel: "العربية",
		shortCode: "AR",
		countryCode: "AE",
		direction: "rtl",
		defaultCurrency: "AED",
		defaultTimeZone: "Asia/Dubai",
		defaultToothNotation: "fdi",
		nameOrderStyle: "given_first",
		dateFormatStyle: "dmy_slash",
		timeFormatStyle: "12h",
	},
});

export function isSupportedUiLocale(value: string | null | undefined): value is SupportedUiLocale {
	if (!value) return false;
	return (SUPPORTED_UI_LOCALES as readonly string[]).includes(value);
}

export function resolveSupportedUiLocale(
	value: string | null | undefined,
	fallback: SupportedUiLocale = "ru-RU",
): SupportedUiLocale {
	if (!value) return fallback;
	const trimmed = value.trim();
	if (isSupportedUiLocale(trimmed)) return trimmed;
	const lower = trimmed.toLowerCase();
	if (lower.startsWith("ru")) return "ru-RU";
	if (lower.startsWith("en")) return "en-US";
	if (lower.startsWith("kk")) return "kk-KZ";
	if (lower.startsWith("uz")) return "uz-Latn-UZ";
	if (lower.startsWith("de")) return "de-DE";
	if (lower.startsWith("es")) return "es-ES";
	if (lower.startsWith("ar")) return "ar-AE";
	return fallback;
}
