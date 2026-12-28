/**
 * apps/web/src/i18n/localePersistence.ts
 *
 * Canonical persistence & hydration bridge between PG18 SettingsV2
 * (`GET /api/settings/v2/resolved`, `PUT /api/settings/v2/batch`),
 * clinic-scoped localStorage cache (`dente_clinic_locale_snapshot_v1`, automatically
 * wiped by `clearClinicScopedLocalStorage` on logout / PIN-switch / branch switch),
 * and `defaultClinicI18nStore`.
 */

import {
	COUNTRY_CODES,
	COUNTRY_COMPLIANCE_PACKS,
	CURRENCY_SPECS,
	type CountryCode,
	type DateFormatStyle,
	findCountryCompliancePack,
	findCurrencySpec,
	getCountryCompliancePack,
	isRtlLocale,
	type NameOrderStyle,
	type TimeFormatStyle,
	type ToothNotation,
	type WorldCurrencyCode,
} from "@dental/shared/intl";
import { resolveClinicLocalizationContext } from "@dental/shared/settings";
import { z } from "zod";
import type { DenteSegmentedOption, DenteSelectOption } from "../components/ui";
import { isPlainRecord } from "../lib/apiResponseHandler";
import { clinicQueryKeys, resolveActiveClinicQueryOrgId } from "../lib/query/clinicQueryKeys";
import { denteQueryClient } from "../lib/queryClient";
import {
	readDenteClinicToken,
	readDenteStaffToken,
	safeLocalStorageGetItem,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage";
import { clientLogger } from "../services/logging/clientLogger";
import {
	fetchResolvedSettingsMapApi,
	saveSettingsBatchItemsApi,
	type SettingsBatchItemPayload,
} from "../services/settingsApi";
import {
	type ClinicI18nState,
	type ClinicI18nStore,
	type ClinicLocalizationPatch,
	defaultClinicI18nStore,
} from "./i18nStore";
import {
	type I18nKey,
	resolveSupportedUiLocale,
	SUPPORTED_UI_LOCALES,
	type SupportedUiLocale,
	UI_LOCALE_METADATA,
} from "./types";

/**
 * Intentionally uses `dente_*` prefix OUTSIDE `SAFE_DEVICE_UI_PREF_KEYS` so
 * `clearClinicScopedLocalStorage()` automatically wipes clinic country/currency/locale
 * on logout, PIN-switch, and branch switch (152-ФЗ isolation, zero cross-clinic bleed).
 */
export const CLINIC_LOCALE_CACHE_STORAGE_KEY = "dente_clinic_locale_snapshot_v1";

export const CLINIC_LOCALIZATION_SETTING_KEYS = [
	"clinic.localization.country_code",
	"clinic.localization.default_locale",
	"clinic.localization.currency_code",
	"clinic.localization.tooth_notation",
	"clinic.localization.name_order_style",
	"clinic.localization.date_format_style",
	"clinic.localization.time_format_style",
	"clinic.localization.patient_default_preferred_locale",
	"clinic.localization.timezone",
	"profile.localization.preferred_locale",
] as const;

export const SELECTABLE_CLINIC_CURRENCIES: readonly WorldCurrencyCode[] = [
	"RUB",
	"KZT",
	"UZS",
	"BYN",
	"AMD",
	"GEL",
	"AZN",
	"KGS",
	"USD",
	"EUR",
	"GBP",
	"AED",
	"SAR",
	"TRY",
	"ILS",
	"CAD",
	"KWD",
	"JPY",
];

const cachedLocaleSnapshotSchema = z.object({
	organizationId: z.string(),
	branchId: z.string().nullable(),
	userId: z.string().nullable(),
	countryCode: z.string(),
	clinicDefaultLocale: z.string(),
	staffUiLocale: z.string(),
	patientPreferredLocale: z.string(),
	currencyCode: z.string(),
	patientCurrencyCode: z.string(),
	toothNotation: z.enum(["fdi", "universal", "palmer"]),
	clinicTimeZone: z.string(),
	timeFormatStyle: z.enum(["24h", "12h"]),
	dateFormatStyle: z.enum(["dmy_dot", "dmy_slash", "mdy_slash", "ymd_iso"]),
	nameOrderStyle: z.enum(["family_first", "given_first"]),
});

export interface ActiveLocaleAuthScope {
	readonly organizationId: string;
	readonly branchId: string | null;
	readonly userId: string | null;
}

export function hasRealLocaleAuthToken(): boolean {
	return Boolean(readDenteStaffToken() || readDenteClinicToken());
}

export function readActiveStaffUserIdFromStorage(): string | null {
	const raw = safeLocalStorageGetItem("dente_cached_active_staff_user");
	if (!raw) return null;
	try {
		const parsed: unknown = JSON.parse(raw);
		if (isPlainRecord(parsed) && typeof parsed.id === "string" && parsed.id.trim().length > 0) {
			return parsed.id.trim();
		}
	} catch (err: unknown) {
		clientLogger.debug("[i18n/localePersistence] Failed to parse cached active staff user", err, {
			module: "i18n",
		});
	}
	return null;
}

export function resolveCurrentLocaleAuthScope(options?: {
	readonly organizationId?: string | null | undefined;
	readonly branchId?: string | null | undefined;
	readonly userId?: string | null | undefined;
}): ActiveLocaleAuthScope {
	const organizationId = resolveActiveClinicQueryOrgId(options?.organizationId);
	const rawBranch = options?.branchId ?? safeLocalStorageGetItem("dente_active_branch_id");
	const branchId =
		typeof rawBranch === "string" && rawBranch.trim().length > 0 && rawBranch.trim() !== "all"
			? rawBranch.trim()
			: null;
	const rawUser = options?.userId ?? readActiveStaffUserIdFromStorage();
	const userId = typeof rawUser === "string" && rawUser.trim().length > 0 ? rawUser.trim() : null;
	return { organizationId, branchId, userId };
}

function readExplicitResolvedString(
	resolvedMap: Readonly<Record<string, unknown>>,
	key: string,
	allowedScopes?: readonly string[],
): string | undefined {
	const entry = resolvedMap[key];
	if (!isPlainRecord(entry)) return undefined;
	const scope = typeof entry.effectiveScope === "string" ? entry.effectiveScope : "default";
	if (scope === "default") return undefined;
	if (allowedScopes && !allowedScopes.includes(scope)) return undefined;
	return typeof entry.value === "string" && entry.value.trim().length > 0
		? entry.value.trim()
		: undefined;
}

/**
 * Converts a raw `GET /api/settings/v2/resolved` dictionary into an exact localization patch.
 * Crucial semantics:
 * - Unset (`effectiveScope === "default"`) personal `profile.localization.preferred_locale`
 *   does NOT override a clinic's explicit `clinic.localization.default_locale`!
 * - Explicitly saved `user` `profile.localization.preferred_locale` overrides clinic UI locale
 *   without changing clinic currency, country, or patient estimate defaults.
 */
export function extractResolvedLocalizationPatch(
	resolvedMap: Readonly<Record<string, unknown>>,
): ClinicLocalizationPatch {
	const explicitCountry = readExplicitResolvedString(
		resolvedMap,
		"clinic.localization.country_code",
	);
	const explicitClinicLocale = readExplicitResolvedString(
		resolvedMap,
		"clinic.localization.default_locale",
	);
	const explicitStaffLocale = readExplicitResolvedString(
		resolvedMap,
		"profile.localization.preferred_locale",
		["user"],
	);
	const explicitPatientLocale = readExplicitResolvedString(
		resolvedMap,
		"clinic.localization.patient_default_preferred_locale",
	);
	const explicitCurrency = readExplicitResolvedString(
		resolvedMap,
		"clinic.localization.currency_code",
	);
	const explicitNotation = readExplicitResolvedString(
		resolvedMap,
		"clinic.localization.tooth_notation",
	);
	const explicitNameOrder = readExplicitResolvedString(
		resolvedMap,
		"clinic.localization.name_order_style",
	);
	const explicitDateFormat = readExplicitResolvedString(
		resolvedMap,
		"clinic.localization.date_format_style",
	);
	const explicitTimeFormat = readExplicitResolvedString(
		resolvedMap,
		"clinic.localization.time_format_style",
	);
	const explicitTimeZone = readExplicitResolvedString(
		resolvedMap,
		"clinic.localization.timezone",
	);

	const resolved = resolveClinicLocalizationContext({
		countryCode: explicitCountry ?? "RU",
		defaultLocale: explicitClinicLocale,
		staffPreferredLocale: explicitStaffLocale,
		patientDefaultPreferredLocale: explicitPatientLocale,
		currencyCode: explicitCurrency,
		toothNotation:
			explicitNotation === "fdi" ||
			explicitNotation === "universal" ||
			explicitNotation === "palmer"
				? explicitNotation
				: undefined,
		nameOrderStyle:
			explicitNameOrder === "family_first" || explicitNameOrder === "given_first"
				? explicitNameOrder
				: undefined,
		dateFormatStyle:
			explicitDateFormat === "dmy_dot" ||
			explicitDateFormat === "dmy_slash" ||
			explicitDateFormat === "mdy_slash" ||
			explicitDateFormat === "ymd_iso"
				? explicitDateFormat
				: undefined,
		timeFormatStyle:
			explicitTimeFormat === "24h" || explicitTimeFormat === "12h"
				? explicitTimeFormat
				: undefined,
		timeZone: explicitTimeZone,
	});

	const clinicUiLocale = resolveSupportedUiLocale(resolved.clinicLocale, "ru-RU");
	const staffUiLocale = resolveSupportedUiLocale(resolved.uiLocale, clinicUiLocale);
	const patientUiLocale = resolveSupportedUiLocale(resolved.patientDefaultLocale, clinicUiLocale);

	return {
		countryCode: resolved.countryCode,
		clinicDefaultLocale: clinicUiLocale,
		staffUiLocale,
		patientPreferredLocale: patientUiLocale,
		currencyCode: resolved.currencyCode,
		patientCurrencyCode: resolved.currencyCode,
		toothNotation: resolved.toothNotation,
		clinicTimeZone: resolved.timeZone,
		timeFormatStyle: resolved.timeFormatStyle,
		dateFormatStyle: resolved.dateFormatStyle,
		nameOrderStyle: resolved.nameOrderStyle,
	};
}

export function readCachedClinicLocalePatch(
	scope: ActiveLocaleAuthScope,
): ClinicLocalizationPatch | null {
	const raw = safeLocalStorageGetItem(CLINIC_LOCALE_CACHE_STORAGE_KEY);
	if (!raw) return null;
	try {
		const parsedJson: unknown = JSON.parse(raw);
		const validated = cachedLocaleSnapshotSchema.safeParse(parsedJson);
		if (!validated.success) return null;
		const snap = validated.data;
		if (
			snap.organizationId !== scope.organizationId ||
			snap.branchId !== scope.branchId ||
			snap.userId !== scope.userId
		) {
			return null;
		}
		const pack = findCountryCompliancePack(snap.countryCode);
		const currencySpec = findCurrencySpec(snap.currencyCode);
		const patientCurrencySpec = findCurrencySpec(snap.patientCurrencyCode);
		if (!pack || !currencySpec || !patientCurrencySpec) return null;

		return {
			countryCode: pack.countryCode,
			clinicDefaultLocale: resolveSupportedUiLocale(snap.clinicDefaultLocale, "ru-RU"),
			staffUiLocale: resolveSupportedUiLocale(snap.staffUiLocale, "ru-RU"),
			patientPreferredLocale: resolveSupportedUiLocale(snap.patientPreferredLocale, "ru-RU"),
			currencyCode: currencySpec.code,
			patientCurrencyCode: patientCurrencySpec.code,
			toothNotation: snap.toothNotation,
			clinicTimeZone: snap.clinicTimeZone,
			timeFormatStyle: snap.timeFormatStyle,
			dateFormatStyle: snap.dateFormatStyle,
			nameOrderStyle: snap.nameOrderStyle,
		};
	} catch (err: unknown) {
		clientLogger.debug("[i18n/localePersistence] Corrupt cached locale snapshot ignored", err, {
			module: "i18n",
		});
		return null;
	}
}

export function writeCachedClinicLocaleSnapshot(
	scope: ActiveLocaleAuthScope,
	state: ClinicI18nState,
): void {
	safeLocalStorageSetItem(
		CLINIC_LOCALE_CACHE_STORAGE_KEY,
		JSON.stringify({
			organizationId: scope.organizationId,
			branchId: scope.branchId,
			userId: scope.userId,
			countryCode: state.countryCode,
			clinicDefaultLocale: state.clinicDefaultLocale,
			staffUiLocale: state.staffUiLocale,
			patientPreferredLocale: state.patientPreferredLocale,
			currencyCode: state.currencyCode,
			patientCurrencyCode: state.patientCurrencyCode,
			toothNotation: state.toothNotation,
			clinicTimeZone: state.clinicTimeZone,
			timeFormatStyle: state.timeFormatStyle,
			dateFormatStyle: state.dateFormatStyle,
			nameOrderStyle: state.nameOrderStyle,
		}),
	);
}

export function clearCachedClinicLocaleSnapshot(): void {
	safeLocalStorageRemoveItem(CLINIC_LOCALE_CACHE_STORAGE_KEY);
}

export interface HydrateClinicLocaleOptions {
	readonly organizationId?: string | null | undefined;
	readonly branchId?: string | null | undefined;
	readonly userId?: string | null | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly store?: ClinicI18nStore | undefined;
}

/**
 * Hydrates `ClinicI18nStore` from PG18 (`GET /api/settings/v2/resolved`).
 * Strictly skips network calls when no real staff/clinic token is present (0 login-screen 401/403).
 */
export async function hydrateClinicLocaleFromServer(
	options: HydrateClinicLocaleOptions = {},
): Promise<ClinicLocalizationPatch | null> {
	if (!hasRealLocaleAuthToken()) {
		return null;
	}
	const targetStore = options.store ?? defaultClinicI18nStore;
	const scope = resolveCurrentLocaleAuthScope(options);
	const resolvedMap = await fetchResolvedSettingsMapApi(
		CLINIC_LOCALIZATION_SETTING_KEYS,
		scope.branchId,
		null,
		options.signal ? { signal: options.signal } : undefined,
	);
	if (options.signal?.aborted) return null;

	const patch = extractResolvedLocalizationPatch(resolvedMap);
	await targetStore.hydrateLocalizationState(patch);
	if (options.signal?.aborted) return null;

	writeCachedClinicLocaleSnapshot(scope, targetStore.getSnapshot());
	return patch;
}

export interface SaveClinicLocalizationInput {
	readonly countryCode: CountryCode;
	readonly clinicDefaultLocale: SupportedUiLocale;
	readonly patientPreferredLocale: SupportedUiLocale;
	readonly currencyCode: WorldCurrencyCode;
	readonly toothNotation: ToothNotation;
	readonly timeFormatStyle: TimeFormatStyle;
	readonly dateFormatStyle: DateFormatStyle;
	readonly nameOrderStyle: NameOrderStyle;
	readonly clinicTimeZone: string;
	readonly organizationId?: string | null | undefined;
	readonly branchId?: string | null | undefined;
	readonly userId?: string | null | undefined;
	readonly syncCurrentStaffLocale?: boolean | undefined;
	readonly store?: ClinicI18nStore | undefined;
}

/**
 * Builds canonical SettingsV2 batch items for clinic localization.
 * Respects `allowedScopes`: `clinic.localization.currency_code` is strictly `org`-scoped,
 * while country/locale/notation/time/date/name-order support `branch` overrides when a branch is active.
 */
export function buildClinicLocalizationBatchItems(
	input: SaveClinicLocalizationInput,
): readonly SettingsBatchItemPayload[] {
	const scope = resolveCurrentLocaleAuthScope(input);
	const clinicScopeType = scope.branchId ? "branch" : "org";
	const clinicScopeId = scope.branchId ?? undefined;

	return [
		{
			scopeType: clinicScopeType,
			...(clinicScopeId ? { scopeId: clinicScopeId } : {}),
			key: "clinic.localization.country_code",
			value: input.countryCode,
		},
		{
			scopeType: clinicScopeType,
			...(clinicScopeId ? { scopeId: clinicScopeId } : {}),
			key: "clinic.localization.default_locale",
			value: input.clinicDefaultLocale,
		},
		{
			scopeType: clinicScopeType,
			...(clinicScopeId ? { scopeId: clinicScopeId } : {}),
			key: "clinic.localization.patient_default_preferred_locale",
			value: input.patientPreferredLocale,
		},
		{
			scopeType: "org",
			key: "clinic.localization.currency_code",
			value: input.currencyCode,
		},
		{
			scopeType: clinicScopeType,
			...(clinicScopeId ? { scopeId: clinicScopeId } : {}),
			key: "clinic.localization.tooth_notation",
			value: input.toothNotation,
		},
		{
			scopeType: clinicScopeType,
			...(clinicScopeId ? { scopeId: clinicScopeId } : {}),
			key: "clinic.localization.time_format_style",
			value: input.timeFormatStyle,
		},
		{
			scopeType: clinicScopeType,
			...(clinicScopeId ? { scopeId: clinicScopeId } : {}),
			key: "clinic.localization.date_format_style",
			value: input.dateFormatStyle,
		},
		{
			scopeType: clinicScopeType,
			...(clinicScopeId ? { scopeId: clinicScopeId } : {}),
			key: "clinic.localization.name_order_style",
			value: input.nameOrderStyle,
		},
		{
			scopeType: clinicScopeType,
			...(clinicScopeId ? { scopeId: clinicScopeId } : {}),
			key: "clinic.localization.timezone",
			value: input.clinicTimeZone,
		},
	];
}

export async function saveClinicLocalizationSettings(
	input: SaveClinicLocalizationInput,
): Promise<void> {
	const targetStore = input.store ?? defaultClinicI18nStore;
	const scope = resolveCurrentLocaleAuthScope(input);
	const items = buildClinicLocalizationBatchItems(input);

	await saveSettingsBatchItemsApi(items, "Обновление настроек языка, страны и валюты");

	await targetStore.hydrateLocalizationState({
		countryCode: input.countryCode,
		clinicDefaultLocale: input.clinicDefaultLocale,
		...(input.syncCurrentStaffLocale ? { staffUiLocale: input.clinicDefaultLocale } : {}),
		patientPreferredLocale: input.patientPreferredLocale,
		currencyCode: input.currencyCode,
		patientCurrencyCode: input.currencyCode,
		toothNotation: input.toothNotation,
		clinicTimeZone: input.clinicTimeZone,
		timeFormatStyle: input.timeFormatStyle,
		dateFormatStyle: input.dateFormatStyle,
		nameOrderStyle: input.nameOrderStyle,
	});

	writeCachedClinicLocaleSnapshot(scope, targetStore.getSnapshot());
	void denteQueryClient.invalidateQueries({
		queryKey: clinicQueryKeys.settings.all(scope.organizationId),
	});
}

export interface SavePersonalLocalizationInput {
	readonly staffUiLocale?: SupportedUiLocale | undefined;
	readonly toothNotation?: ToothNotation | undefined;
	readonly organizationId?: string | null | undefined;
	readonly branchId?: string | null | undefined;
	readonly userId?: string | null | undefined;
	readonly store?: ClinicI18nStore | undefined;
}

export async function savePersonalLocalizationSettings(
	input: SavePersonalLocalizationInput,
): Promise<void> {
	const targetStore = input.store ?? defaultClinicI18nStore;
	const scope = resolveCurrentLocaleAuthScope(input);
	const items: SettingsBatchItemPayload[] = [];

	if (input.staffUiLocale) {
		items.push({
			scopeType: "user",
			...(scope.userId ? { scopeId: scope.userId } : {}),
			key: "profile.localization.preferred_locale",
			value: input.staffUiLocale,
		});
	}
	if (input.toothNotation) {
		items.push({
			scopeType: "user",
			...(scope.userId ? { scopeId: scope.userId } : {}),
			key: "clinic.localization.tooth_notation",
			value: input.toothNotation,
		});
	}
	if (items.length === 0) return;

	await saveSettingsBatchItemsApi(items, "Обновление личных языковых настроек сотрудника");

	await targetStore.hydrateLocalizationState({
		...(input.staffUiLocale ? { staffUiLocale: input.staffUiLocale } : {}),
		...(input.toothNotation ? { toothNotation: input.toothNotation } : {}),
	});

	writeCachedClinicLocaleSnapshot(scope, targetStore.getSnapshot());
	void denteQueryClient.invalidateQueries({
		queryKey: clinicQueryKeys.settings.all(scope.organizationId),
	});
}

export function applyCountryDefaultsToDraft(countryCode: CountryCode): {
	readonly countryCode: CountryCode;
	readonly clinicDefaultLocale: SupportedUiLocale;
	readonly patientPreferredLocale: SupportedUiLocale;
	readonly currencyCode: WorldCurrencyCode;
	readonly toothNotation: ToothNotation;
	readonly timeFormatStyle: TimeFormatStyle;
	readonly dateFormatStyle: DateFormatStyle;
	readonly nameOrderStyle: NameOrderStyle;
	readonly clinicTimeZone: string;
} {
	const pack = getCountryCompliancePack(countryCode);
	const uiLocale = resolveSupportedUiLocale(pack.defaultLocale, "en-US");
	return {
		countryCode: pack.countryCode,
		clinicDefaultLocale: uiLocale,
		patientPreferredLocale: uiLocale,
		currencyCode: pack.defaultCurrency,
		toothNotation: pack.defaultToothNotation,
		timeFormatStyle: pack.timeFormatStyle,
		dateFormatStyle: pack.dateFormatStyle,
		nameOrderStyle: pack.nameOrderStyle,
		clinicTimeZone: pack.defaultTimeZone,
	};
}

export function buildUiLocaleSelectOptions(): readonly DenteSelectOption[] {
	return SUPPORTED_UI_LOCALES.map((loc) => {
		const meta = UI_LOCALE_METADATA[loc];
		const label = isRtlLocale(loc)
			? `\u2067${meta.nativeLabel} \u2066(${meta.shortCode})\u2069\u2069`
			: `\u2066${meta.nativeLabel} (${meta.shortCode})\u2069`;
		return {
			value: loc,
			label,
			description: `\u2066${meta.defaultCurrency}\u2069 · ${meta.defaultTimeZone}`,
		};
	});
}

function resolveLocalizedRegionName(
	code: CountryCode,
	uiLocale: SupportedUiLocale,
	fallbackRu: string,
	fallbackEn: string,
): string {
	try {
		if (typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function") {
			const displayNames = new Intl.DisplayNames([uiLocale], { type: "region" });
			const localized = displayNames.of(code);
			if (localized && localized !== code) return localized;
		}
	} catch (err) {
		clientLogger.warn("[i18n/localePersistence] Intl.DisplayNames region lookup failed", err, {
			module: "i18n",
			code,
			uiLocale,
		});
	}
	return uiLocale === "ru-RU" || uiLocale === "kk-KZ" ? fallbackRu : fallbackEn;
}

export function buildCountrySelectOptions(uiLocale: SupportedUiLocale): readonly DenteSelectOption[] {
	return COUNTRY_CODES.map((code) => {
		const pack = COUNTRY_COMPLIANCE_PACKS[code];
		const regionName = resolveLocalizedRegionName(code, uiLocale, pack.nameRu, pack.nameEn);
		return {
			value: code,
			label: `${regionName} \u2066(${code})\u2069`,
			description: `\u2066${pack.defaultCurrency}\u2069 · \u2066${pack.phoneCallingCode}\u2069 · ${pack.defaultTimeZone}`,
		};
	});
}

export function buildCurrencySelectOptions(
	uiLocale: SupportedUiLocale,
	codes: readonly WorldCurrencyCode[] = SELECTABLE_CLINIC_CURRENCIES,
): readonly DenteSelectOption[] {
	const preferRussianName = uiLocale === "ru-RU" || uiLocale === "kk-KZ";
	return codes.map((code) => {
		const spec = CURRENCY_SPECS[code];
		return {
			value: code,
			label: `\u2066${spec.code} (${spec.symbol})\u2069`,
			description: preferRussianName ? spec.nameRu : spec.nameEn,
		};
	});
}

export function buildToothNotationSegmentedOptions(
	t: (key: I18nKey) => string,
	testIdPrefix = "i18n-notation",
): readonly DenteSegmentedOption<ToothNotation>[] {
	return [
		{
			value: "fdi",
			label: t("settings.notationShortFdi"),
			shortLabel: "\u206611–48\u2069",
			testId: `${testIdPrefix}-fdi`,
		},
		{
			value: "universal",
			label: t("settings.notationShortUniversal"),
			shortLabel: "\u20661–32\u2069",
			testId: `${testIdPrefix}-universal`,
		},
		{
			value: "palmer",
			label: t("settings.notationShortPalmer"),
			shortLabel: "\u2066UR1–LL8\u2069",
			testId: `${testIdPrefix}-palmer`,
		},
	];
}
