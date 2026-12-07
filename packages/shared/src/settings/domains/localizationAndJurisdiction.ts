/**
 * packages/shared/src/settings/domains/localizationAndJurisdiction.ts
 *
 * Global localization, jurisdiction, dental notation, and date/name/locale settings
 * integrated cleanly with CountryCompliancePack while preserving RU (ru-RU / RUB / fdi) defaults.
 */

import { z } from "zod";
import {
	type CountryCode,
	type CountryCompliancePack,
	countryCodeSchema,
	type DateFormatStyle,
	dateFormatStyleSchema,
	getCountryCompliancePack,
	type NameOrderStyle,
	nameOrderStyleSchema,
	type TextDirection,
	type TimeFormatStyle,
	timeFormatStyleSchema,
	type ToothNotation,
	toothNotationSchema,
} from "../../intl/countryCompliancePacks.js";
import { type WorldCurrencyCode, worldCurrencyCodeSchema } from "../../intl/currencySpecs.js";
import { getLocaleDirection, getLocaleWeekStartDay } from "../../intl/dateAndLocaleFormatters.js";
import { defineSetting, type SettingDefinition } from "../registryTypes.js";

const BCP47_LOCALE_REGEX = /^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-[A-Z]{2}|\d{3})?$/;
export const bcp47LocaleSchema = z
	.string()
	.trim()
	.min(2)
	.max(16)
	.regex(BCP47_LOCALE_REGEX, "Укажите корректный языковой тег BCP 47 (например, ru-RU, en-US, kk-KZ).");

export const localizationAndJurisdictionSettings: readonly SettingDefinition[] = [
	defineSetting({
		key: "clinic.localization.country_code",
		domain: "clinic_branches",
		section: "clinic",
		subsection: "Регион и язык",
		titleRu: "Страна и юрисдикция клиники",
		descriptionRu: "Определяет налоговые правила, форматы идентификаторов, хранение карт и стандарты по умолчанию.",
		keywordsRu: ["страна", "юрисдикция", "регион", "пакет страны", "законодательство"],
		schema: countryCodeSchema,
		defaultValue: "RU",
		allowedScopes: ["org", "branch"],
		tier: "basic",
		saveMode: "dirty_save_bar",
		minRole: "owner",
		readPermission: "settings.read",
		writePermission: "settings.write",
		impactWarningRu: "Смена страны обновляет рекомендуемую валюту, формат дат и правила документов.",
		exportableInBranchClone: true,
	}),
	defineSetting({
		key: "clinic.localization.default_locale",
		domain: "clinic_branches",
		section: "clinic",
		subsection: "Регион и язык",
		titleRu: "Основной язык интерфейса и бланков клиники",
		descriptionRu: "Базовый язык организации для интерфейса, шаблонов уведомлений и документов.",
		keywordsRu: ["язык клиники", "локализация", "перевод", "локаль", "интерфейс"],
		schema: bcp47LocaleSchema,
		defaultValue: "ru-RU",
		allowedScopes: ["org", "branch"],
		tier: "basic",
		saveMode: "dirty_save_bar",
		minRole: "owner",
		readPermission: "settings.read",
		writePermission: "settings.write",
		exportableInBranchClone: true,
	}),
	defineSetting({
		key: "clinic.localization.currency_code",
		domain: "finance_cashbox",
		section: "finance",
		subsection: "Валюта и расчёты",
		titleRu: "Основная валюта клиники",
		descriptionRu: "Международный код валюты расчётов, прейскуранта и счетов клиники.",
		keywordsRu: ["валюта", "рубль", "тенге", "доллар", "евро", "сум", "дирхам"],
		schema: worldCurrencyCodeSchema,
		defaultValue: "RUB",
		allowedScopes: ["org"],
		tier: "basic",
		saveMode: "dirty_save_bar",
		minRole: "owner",
		readPermission: "finance.read",
		writePermission: "settings.write",
		impactWarningRu: "После проведения первого платежа смена валюты организации блокируется.",
		exportableInBranchClone: true,
	}),
	defineSetting({
		key: "clinic.localization.tooth_notation",
		domain: "clinical_emr",
		section: "clinical",
		subsection: "Зубная формула",
		titleRu: "Система нумерации зубов в интерфейсе и печати",
		descriptionRu: "Отображение номеров зубов для врачей и пациентов (внутри всегда сохраняется стандарт FDI).",
		keywordsRu: ["нумерация зубов", "зубная формула", "нотация", "fdi", "universal", "palmer"],
		schema: toothNotationSchema,
		defaultValue: "fdi",
		allowedScopes: ["org", "branch", "user"],
		tier: "guided",
		saveMode: "instant_optimistic",
		minRole: "doctor",
		readPermission: "clinical.read",
		writePermission: "clinical.write",
		exportableInBranchClone: true,
	}),
	defineSetting({
		key: "clinic.localization.name_order_style",
		domain: "clinic_branches",
		section: "clinic",
		subsection: "Регион и язык",
		titleRu: "Порядок отображения имени пациента",
		descriptionRu: "Фамилия первой (Иванов Иван) или имя первым (John Smith).",
		keywordsRu: ["фио", "имя", "фамилия", "порядок имени", "отчество"],
		schema: nameOrderStyleSchema,
		defaultValue: "family_first",
		allowedScopes: ["org", "branch"],
		tier: "power_user",
		saveMode: "instant_optimistic",
		minRole: "owner",
		readPermission: "settings.read",
		writePermission: "settings.write",
		exportableInBranchClone: true,
	}),
	defineSetting({
		key: "clinic.localization.date_format_style",
		domain: "clinic_branches",
		section: "clinic",
		subsection: "Регион и время",
		titleRu: "Формат дат клиники",
		descriptionRu: "Стандарт отображения календарных дат в расписании, счетах и карточках.",
		keywordsRu: ["формат даты", "дата", "календарь", "дд.мм.гггг", "мм/дд/гггг"],
		schema: dateFormatStyleSchema,
		defaultValue: "dmy_dot",
		allowedScopes: ["org", "branch"],
		tier: "power_user",
		saveMode: "instant_optimistic",
		minRole: "owner",
		readPermission: "settings.read",
		writePermission: "settings.write",
		exportableInBranchClone: true,
	}),
	defineSetting({
		key: "clinic.localization.time_format_style",
		domain: "clinic_branches",
		section: "clinic",
		subsection: "Регион и время",
		titleRu: "Формат времени суток",
		descriptionRu: "24-часовой формат или 12-часовой формат AM/PM в сетке приёмов и печати.",
		keywordsRu: ["формат времени", "часы", "24 часа", "12 часов", "расписание"],
		schema: timeFormatStyleSchema,
		defaultValue: "24h",
		allowedScopes: ["org", "branch"],
		tier: "power_user",
		saveMode: "instant_optimistic",
		minRole: "owner",
		readPermission: "settings.read",
		writePermission: "settings.write",
		exportableInBranchClone: true,
	}),
	defineSetting({
		key: "profile.localization.preferred_locale",
		domain: "profile",
		section: "profile",
		subsection: "Формат данных",
		titleRu: "Личный язык интерфейса сотрудника",
		descriptionRu: "Позволяет врачу или администратору работать на удобном языке независимо от страны клиники.",
		keywordsRu: ["мой язык", "язык интерфейса", "перевод", "локаль врача"],
		schema: bcp47LocaleSchema,
		defaultValue: "ru-RU",
		allowedScopes: ["user"],
		tier: "basic",
		saveMode: "instant_optimistic",
		minRole: "assistant",
		readPermission: "authenticated",
		writePermission: "authenticated",
		exportableInBranchClone: false,
	}),
	defineSetting({
		key: "clinic.localization.patient_default_preferred_locale",
		domain: "clinic_branches",
		section: "clinic",
		subsection: "Регион и язык",
		titleRu: "Язык общения с новым пациентом по умолчанию",
		descriptionRu: "Подставляется новым пациентам для смет, согласий и напоминаний, если не выбран иной.",
		keywordsRu: ["язык пациента", "портал пациента", "напоминания", "смета", "согласие"],
		schema: bcp47LocaleSchema,
		defaultValue: "ru-RU",
		allowedScopes: ["org", "branch"],
		tier: "guided",
		saveMode: "instant_optimistic",
		minRole: "senior_admin",
		readPermission: "settings.read",
		writePermission: "settings.write",
		exportableInBranchClone: true,
	}),
];

export interface ClinicLocalizationContextInput {
	readonly countryCode?: CountryCode | string | null | undefined;
	readonly defaultLocale?: string | null | undefined;
	readonly currencyCode?: WorldCurrencyCode | string | null | undefined;
	readonly toothNotation?: ToothNotation | null | undefined;
	readonly nameOrderStyle?: NameOrderStyle | null | undefined;
	readonly dateFormatStyle?: DateFormatStyle | null | undefined;
	readonly timeFormatStyle?: TimeFormatStyle | null | undefined;
	readonly staffPreferredLocale?: string | null | undefined;
	readonly patientDefaultPreferredLocale?: string | null | undefined;
	readonly timeZone?: string | null | undefined;
}

export interface ResolvedClinicLocalizationContext {
	readonly countryCode: CountryCode;
	readonly compliancePack: CountryCompliancePack;
	readonly clinicLocale: string;
	readonly uiLocale: string;
	readonly patientDefaultLocale: string;
	readonly currencyCode: WorldCurrencyCode;
	readonly toothNotation: ToothNotation;
	readonly nameOrderStyle: NameOrderStyle;
	readonly dateFormatStyle: DateFormatStyle;
	readonly timeFormatStyle: TimeFormatStyle;
	readonly timeZone: string;
	readonly direction: TextDirection;
	readonly weekStartDay: 0 | 1 | 6;
}

/**
 * Resolves effective clinic & user localization context from settings overrides
 * on top of CountryCompliancePack defaults (RU / ru-RU / RUB / fdi by default).
 */
export function resolveClinicLocalizationContext(
	input?: ClinicLocalizationContextInput,
): ResolvedClinicLocalizationContext {
	const parsedCountry = countryCodeSchema.safeParse(
		input?.countryCode?.trim().toUpperCase() ?? "RU",
	);
	const countryCode: CountryCode = parsedCountry.success ? parsedCountry.data : "RU";
	const pack = getCountryCompliancePack(countryCode);

	const clinicLocaleParsed = bcp47LocaleSchema.safeParse(input?.defaultLocale ?? "");
	const clinicLocale = clinicLocaleParsed.success
		? clinicLocaleParsed.data
		: pack.defaultLocale;

	const staffLocaleParsed = bcp47LocaleSchema.safeParse(input?.staffPreferredLocale ?? "");
	const uiLocale = staffLocaleParsed.success ? staffLocaleParsed.data : clinicLocale;

	const patientLocaleParsed = bcp47LocaleSchema.safeParse(
		input?.patientDefaultPreferredLocale ?? "",
	);
	const patientDefaultLocale = patientLocaleParsed.success
		? patientLocaleParsed.data
		: clinicLocale;

	const currencyParsed = worldCurrencyCodeSchema.safeParse(
		input?.currencyCode?.trim().toUpperCase() ?? "",
	);
	const currencyCode = currencyParsed.success ? currencyParsed.data : pack.defaultCurrency;

	const notationParsed = toothNotationSchema.safeParse(input?.toothNotation ?? "");
	const toothNotation = notationParsed.success ? notationParsed.data : pack.defaultToothNotation;

	const nameOrderParsed = nameOrderStyleSchema.safeParse(input?.nameOrderStyle ?? "");
	const nameOrderStyle = nameOrderParsed.success ? nameOrderParsed.data : pack.nameOrderStyle;

	const dateFormatParsed = dateFormatStyleSchema.safeParse(input?.dateFormatStyle ?? "");
	const dateFormatStyle = dateFormatParsed.success ? dateFormatParsed.data : pack.dateFormatStyle;

	const timeFormatParsed = timeFormatStyleSchema.safeParse(input?.timeFormatStyle ?? "");
	const timeFormatStyle = timeFormatParsed.success ? timeFormatParsed.data : pack.timeFormatStyle;

	const timeZone = input?.timeZone?.trim() || pack.defaultTimeZone;

	return {
		countryCode,
		compliancePack: pack,
		clinicLocale,
		uiLocale,
		patientDefaultLocale,
		currencyCode,
		toothNotation,
		nameOrderStyle,
		dateFormatStyle,
		timeFormatStyle,
		timeZone,
		direction: getLocaleDirection(uiLocale),
		weekStartDay: getLocaleWeekStartDay(uiLocale),
	};
}
