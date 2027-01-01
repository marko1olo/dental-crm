import {
	formatToothForDisplay,
	type FormatToothDisplayOptions,
	parseToothLabelToFdi,
} from "@dental/shared/dental";
import {
	type CountryCode,
	type DateFormatStyle,
	formatClinicDate,
	formatClinicDateTime,
	formatClinicTime,
	formatIcuMessage,
	formatMinorMoney,
	formatPersonFullName,
	formatPersonShortName,
	formatPhoneForLocale,
	getCountryCompliancePack,
	getLocaleDirection,
	getLocaleWeekStartDay,
	type IcuParams,
	isRtlLocale,
	type MinorUnitDigits,
	type NameOrderStyle,
	type PersonNameParts,
	type TextDirection,
	type TimeFormatStyle,
	type ToothNotation,
	type WorldCurrencyCode,
} from "@dental/shared/intl";
import { activeStaffUiLocaleState } from "./activeLocaleState.js";
import { ruRuAuth } from "./dictionaries/ru-RU/auth";
import { ruRuCommon } from "./dictionaries/ru-RU/common";
import { ruRuNav } from "./dictionaries/ru-RU/nav";
import { loadLocaleDictionary, loadLocaleNamespace } from "./loaders";
import {
	I18N_NAMESPACES,
	type I18nKey,
	type I18nNamespace,
	type LocaleDictionary,
	type NamespaceDictionary,
	type PartialLocaleDictionary,
	resolveSupportedUiLocale,
	type SupportedUiLocale,
	UI_LOCALE_METADATA,
} from "./types";

export interface ClinicI18nState {
	readonly clinicDefaultLocale: SupportedUiLocale;
	readonly staffUiLocale: SupportedUiLocale;
	readonly patientPreferredLocale: SupportedUiLocale;
	readonly currencyCode: WorldCurrencyCode;
	readonly patientCurrencyCode: WorldCurrencyCode;
	readonly toothNotation: ToothNotation;
	readonly clinicTimeZone: string;
	readonly timeFormatStyle: TimeFormatStyle;
	readonly dateFormatStyle: DateFormatStyle;
	readonly nameOrderStyle: NameOrderStyle;
	readonly countryCode: CountryCode;
	readonly direction: TextDirection;
	readonly patientDirection: TextDirection;
	readonly isRtl: boolean;
	readonly isPatientRtl: boolean;
	readonly loadedLocales: readonly SupportedUiLocale[];
	readonly loadedNamespacesByLocale: Readonly<Record<string, readonly I18nNamespace[]>>;
	readonly version: number;
}

export interface CreateI18nStoreOptions {
	readonly clinicDefaultLocale?: SupportedUiLocale | undefined;
	readonly staffUiLocale?: SupportedUiLocale | undefined;
	readonly patientPreferredLocale?: SupportedUiLocale | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly patientCurrencyCode?: WorldCurrencyCode | undefined;
	readonly toothNotation?: ToothNotation | undefined;
	readonly clinicTimeZone?: string | undefined;
	readonly timeFormatStyle?: TimeFormatStyle | undefined;
	readonly dateFormatStyle?: DateFormatStyle | undefined;
	readonly nameOrderStyle?: NameOrderStyle | undefined;
	readonly countryCode?: CountryCode | undefined;
	readonly initialDictionaries?: Partial<Record<SupportedUiLocale, PartialLocaleDictionary>> | undefined;
}

export interface SetLocaleOptions {
	readonly syncFormatDefaults?: boolean | undefined;
}

export interface FormatStoreMoneyOptions {
	readonly forPatient?: boolean | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly displayFractionDigits?: MinorUnitDigits | undefined;
	readonly currencyDisplay?: "symbol" | "narrowSymbol" | "code" | "name" | undefined;
}

export interface FormatStoreDateTimeOptions {
	readonly forPatient?: boolean | undefined;
	readonly timeZone?: string | undefined;
	readonly fallback?: string | undefined;
}

export interface FormatStorePersonOptions {
	readonly forPatient?: boolean | undefined;
	readonly short?: boolean | undefined;
}

/**
 * Formats canonical FDI tooth number (11..48, 51..85) into active UI notation (FDI | Universal | Palmer).
 */
export function formatToothForUi(
	fdi: number | string,
	notation: ToothNotation = "fdi",
	options?: FormatToothDisplayOptions,
): string {
	return formatToothForDisplay(fdi, notation, options);
}

/**
 * Parses user/voice input in active UI notation back to canonical FDI tooth number (11..48, 51..85).
 */
export function parseToothInputToFdi(
	input: string | number,
	notation: ToothNotation = "fdi",
): number | null {
	return parseToothLabelToFdi(input, notation);
}

function splitI18nKey(key: I18nKey): { readonly namespace: I18nNamespace; readonly itemKey: string } {
	const dotIdx = key.indexOf(".");
	const ns = key.slice(0, dotIdx) as I18nNamespace;
	const itemKey = key.slice(dotIdx + 1);
	return { namespace: ns, itemKey };
}

function buildStateSnapshot(
	internal: Omit<
		ClinicI18nState,
		"direction" | "patientDirection" | "isRtl" | "isPatientRtl" | "loadedLocales" | "loadedNamespacesByLocale"
	>,
	dictionaries: ReadonlyMap<SupportedUiLocale, Partial<Record<I18nNamespace, Record<string, string>>>>,
): ClinicI18nState {
	const loadedLocales: SupportedUiLocale[] = [];
	const loadedNamespacesByLocale: Record<string, readonly I18nNamespace[]> = {};

	for (const [loc, nsMap] of dictionaries.entries()) {
		const loadedNs = I18N_NAMESPACES.filter((ns) => Boolean(nsMap[ns]));
		loadedNamespacesByLocale[loc] = loadedNs;
		if (loadedNs.length === I18N_NAMESPACES.length) {
			loadedLocales.push(loc);
		}
	}

	const direction = getLocaleDirection(internal.staffUiLocale);
	const patientDirection = getLocaleDirection(internal.patientPreferredLocale);

	return {
		...internal,
		direction,
		patientDirection,
		isRtl: isRtlLocale(internal.staffUiLocale),
		isPatientRtl: isRtlLocale(internal.patientPreferredLocale),
		loadedLocales,
		loadedNamespacesByLocale,
	};
}

export interface ClinicLocalizationPatch {
	readonly countryCode?: CountryCode | undefined;
	readonly clinicDefaultLocale?: SupportedUiLocale | string | undefined;
	readonly staffUiLocale?: SupportedUiLocale | string | undefined;
	readonly patientPreferredLocale?: SupportedUiLocale | string | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly patientCurrencyCode?: WorldCurrencyCode | undefined;
	readonly toothNotation?: ToothNotation | undefined;
	readonly clinicTimeZone?: string | undefined;
	readonly timeFormatStyle?: TimeFormatStyle | undefined;
	readonly dateFormatStyle?: DateFormatStyle | undefined;
	readonly nameOrderStyle?: NameOrderStyle | undefined;
}

export interface ClinicI18nStore {
	readonly getSnapshot: () => ClinicI18nState;
	readonly subscribe: (listener: () => void) => () => void;
	readonly registerDictionary: (
		locale: SupportedUiLocale,
		dict: PartialLocaleDictionary,
	) => void;
	readonly preloadLocale: (locale: SupportedUiLocale) => Promise<LocaleDictionary>;
	readonly preloadNamespace: <N extends I18nNamespace>(
		locale: SupportedUiLocale,
		namespace: N,
	) => Promise<NamespaceDictionary<N>>;
	readonly setStaffUiLocale: (
		locale: SupportedUiLocale | string,
		options?: SetLocaleOptions,
	) => Promise<void>;
	readonly setPatientPreferredLocale: (
		locale: SupportedUiLocale | string,
		options?: SetLocaleOptions,
	) => Promise<void>;
	readonly setClinicDefaultLocale: (locale: SupportedUiLocale | string) => Promise<void>;
	readonly setToothNotation: (notation: ToothNotation) => void;
	readonly setCurrencyCode: (currencyCode: WorldCurrencyCode) => void;
	readonly setPatientCurrencyCode: (currencyCode: WorldCurrencyCode) => void;
	readonly setClinicTimeZone: (timeZone: string) => void;
	readonly setTimeFormatStyle: (style: TimeFormatStyle) => void;
	readonly setDateFormatStyle: (style: DateFormatStyle) => void;
	readonly setNameOrderStyle: (style: NameOrderStyle) => void;
	readonly applyCountryCompliancePreset: (countryCode: CountryCode) => Promise<void>;
	readonly hydrateLocalizationState: (patch: ClinicLocalizationPatch) => Promise<void>;
	readonly resetToDefaults: () => void;
	readonly isLocaleLoaded: (locale: SupportedUiLocale) => boolean;
	readonly t: (
		key: I18nKey,
		params?: IcuParams,
		overrideLocale?: SupportedUiLocale,
	) => string;
	readonly tPatient: (key: I18nKey, params?: IcuParams) => string;
	readonly formatMoney: (
		minorUnits: number | bigint,
		options?: FormatStoreMoneyOptions,
	) => string;
	readonly formatDate: (
		value: Date | string | number | null | undefined,
		options?: FormatStoreDateTimeOptions,
	) => string;
	readonly formatTime: (
		value: Date | string | number | null | undefined,
		options?: FormatStoreDateTimeOptions,
	) => string;
	readonly formatDateTime: (
		value: Date | string | number | null | undefined,
		options?: FormatStoreDateTimeOptions,
	) => string;
	readonly formatPersonName: (
		parts: PersonNameParts | null | undefined,
		options?: FormatStorePersonOptions,
	) => string;
	readonly formatPhone: (
		raw: string | null | undefined,
		countryCode?: CountryCode,
	) => string;
	readonly formatTooth: (
		fdi: number | string,
		notationOverride?: ToothNotation,
		options?: FormatToothDisplayOptions,
	) => string;
	readonly parseTooth: (
		input: string | number,
		notationOverride?: ToothNotation,
	) => number | null;
	readonly getWeekStartDay: (forPatient?: boolean) => 0 | 1 | 6;
}

export function createI18nStore(options?: CreateI18nStoreOptions): ClinicI18nStore {
	const initialStaff = options?.staffUiLocale ?? options?.clinicDefaultLocale ?? "ru-RU";
	const initialMeta = UI_LOCALE_METADATA[initialStaff];
	const initialPatient = options?.patientPreferredLocale ?? initialStaff;
	const initialPatientMeta = UI_LOCALE_METADATA[initialPatient];

	let internalState = {
		clinicDefaultLocale: options?.clinicDefaultLocale ?? initialStaff,
		staffUiLocale: initialStaff,
		patientPreferredLocale: initialPatient,
		currencyCode: options?.currencyCode ?? initialMeta.defaultCurrency,
		patientCurrencyCode: options?.patientCurrencyCode ?? initialPatientMeta.defaultCurrency,
		toothNotation: options?.toothNotation ?? initialMeta.defaultToothNotation,
		clinicTimeZone: options?.clinicTimeZone ?? initialMeta.defaultTimeZone,
		timeFormatStyle: options?.timeFormatStyle ?? initialMeta.timeFormatStyle,
		dateFormatStyle: options?.dateFormatStyle ?? initialMeta.dateFormatStyle,
		nameOrderStyle: options?.nameOrderStyle ?? initialMeta.nameOrderStyle,
		countryCode: options?.countryCode ?? initialMeta.countryCode,
		version: 0,
	};

	const dictionaries = new Map<
		SupportedUiLocale,
		Partial<Record<I18nNamespace, Record<string, string>>>
	>();

	if (options?.initialDictionaries) {
		for (const [loc, partial] of Object.entries(options.initialDictionaries)) {
			if (!partial) continue;
			const resolvedLoc = resolveSupportedUiLocale(loc);
			const target: Partial<Record<I18nNamespace, Record<string, string>>> = {};
			for (const ns of I18N_NAMESPACES) {
				const nsDict = partial[ns];
				if (nsDict) {
					target[ns] = { ...nsDict };
				}
			}
			dictionaries.set(resolvedLoc, target);
		}
	}

	let snapshot: ClinicI18nState = buildStateSnapshot(internalState, dictionaries);
	const listeners = new Set<() => void>();

	const commit = () => {
		internalState = {
			...internalState,
			version: internalState.version + 1,
		};
		snapshot = buildStateSnapshot(internalState, dictionaries);
		for (const listener of listeners) {
			listener();
		}
	};

	const registerDictionary = (
		locale: SupportedUiLocale,
		dict: PartialLocaleDictionary,
	): void => {
		const existing = dictionaries.get(locale) ?? {};
		const next: Partial<Record<I18nNamespace, Record<string, string>>> = { ...existing };
		let changed = false;
		for (const ns of I18N_NAMESPACES) {
			const nsDict = dict[ns];
			if (nsDict) {
				next[ns] = { ...nsDict };
				changed = true;
			}
		}
		if (changed) {
			dictionaries.set(locale, next);
			commit();
		}
	};

	const preloadLocale = async (locale: SupportedUiLocale): Promise<LocaleDictionary> => {
		const dict = await loadLocaleDictionary(locale);
		registerDictionary(locale, dict);
		return dict;
	};

	const preloadNamespace = async <N extends I18nNamespace>(
		locale: SupportedUiLocale,
		namespace: N,
	): Promise<NamespaceDictionary<N>> => {
		const nsDict = await loadLocaleNamespace(locale, namespace);
		registerDictionary(locale, { [namespace]: nsDict } as PartialLocaleDictionary);
		return nsDict;
	};

	const isLocaleLoaded = (locale: SupportedUiLocale): boolean => {
		const entry = dictionaries.get(locale);
		if (!entry) return false;
		return I18N_NAMESPACES.every((ns) => Boolean(entry[ns]));
	};

	const ensureFallbackLoaded = async (): Promise<void> => {
		if (!isLocaleLoaded("ru-RU")) {
			await preloadLocale("ru-RU");
		}
	};

	const setStaffUiLocale = async (
		locale: SupportedUiLocale | string,
		opts?: SetLocaleOptions,
	): Promise<void> => {
		const resolved = resolveSupportedUiLocale(locale, internalState.staffUiLocale);
		if (!isLocaleLoaded(resolved)) {
			await preloadLocale(resolved);
		}
		if (opts?.syncFormatDefaults) {
			const meta = UI_LOCALE_METADATA[resolved];
			internalState = {
				...internalState,
				staffUiLocale: resolved,
				timeFormatStyle: meta.timeFormatStyle,
				dateFormatStyle: meta.dateFormatStyle,
				nameOrderStyle: meta.nameOrderStyle,
			};
		} else {
			internalState = {
				...internalState,
				staffUiLocale: resolved,
			};
		}
		commit();
	};

	const setPatientPreferredLocale = async (
		locale: SupportedUiLocale | string,
		opts?: SetLocaleOptions,
	): Promise<void> => {
		const resolved = resolveSupportedUiLocale(locale, internalState.patientPreferredLocale);
		if (!isLocaleLoaded(resolved)) {
			await preloadLocale(resolved);
		}
		if (opts?.syncFormatDefaults) {
			const meta = UI_LOCALE_METADATA[resolved];
			internalState = {
				...internalState,
				patientPreferredLocale: resolved,
				patientCurrencyCode: meta.defaultCurrency,
			};
		} else {
			internalState = {
				...internalState,
				patientPreferredLocale: resolved,
			};
		}
		commit();
	};

	const setClinicDefaultLocale = async (locale: SupportedUiLocale | string): Promise<void> => {
		const resolved = resolveSupportedUiLocale(locale, internalState.clinicDefaultLocale);
		if (!isLocaleLoaded(resolved)) {
			await preloadLocale(resolved);
		}
		internalState = {
			...internalState,
			clinicDefaultLocale: resolved,
		};
		commit();
	};

	const setToothNotation = (toothNotation: ToothNotation): void => {
		if (internalState.toothNotation === toothNotation) return;
		internalState = { ...internalState, toothNotation };
		commit();
	};

	const setCurrencyCode = (currencyCode: WorldCurrencyCode): void => {
		if (internalState.currencyCode === currencyCode) return;
		internalState = { ...internalState, currencyCode };
		commit();
	};

	const setPatientCurrencyCode = (patientCurrencyCode: WorldCurrencyCode): void => {
		if (internalState.patientCurrencyCode === patientCurrencyCode) return;
		internalState = { ...internalState, patientCurrencyCode };
		commit();
	};

	const setClinicTimeZone = (clinicTimeZone: string): void => {
		const trimmed = clinicTimeZone.trim();
		if (!trimmed || internalState.clinicTimeZone === trimmed) return;
		internalState = { ...internalState, clinicTimeZone: trimmed };
		commit();
	};

	const setTimeFormatStyle = (timeFormatStyle: TimeFormatStyle): void => {
		if (internalState.timeFormatStyle === timeFormatStyle) return;
		internalState = { ...internalState, timeFormatStyle };
		commit();
	};

	const setDateFormatStyle = (dateFormatStyle: DateFormatStyle): void => {
		if (internalState.dateFormatStyle === dateFormatStyle) return;
		internalState = { ...internalState, dateFormatStyle };
		commit();
	};

	const setNameOrderStyle = (nameOrderStyle: NameOrderStyle): void => {
		if (internalState.nameOrderStyle === nameOrderStyle) return;
		internalState = { ...internalState, nameOrderStyle };
		commit();
	};

	let hydrationSeq = 0;

	const applyCountryCompliancePreset = async (countryCode: CountryCode): Promise<void> => {
		const seq = ++hydrationSeq;
		const pack = getCountryCompliancePack(countryCode);
		const resolvedLocale = resolveSupportedUiLocale(pack.defaultLocale, "en-US");
		if (!isLocaleLoaded(resolvedLocale)) {
			await preloadLocale(resolvedLocale);
		}
		await ensureFallbackLoaded();
		if (seq !== hydrationSeq) return;
		internalState = {
			...internalState,
			countryCode: pack.countryCode,
			clinicDefaultLocale: resolvedLocale,
			staffUiLocale: resolvedLocale,
			currencyCode: pack.defaultCurrency,
			toothNotation: pack.defaultToothNotation,
			clinicTimeZone: pack.defaultTimeZone,
			timeFormatStyle: pack.timeFormatStyle,
			dateFormatStyle: pack.dateFormatStyle,
			nameOrderStyle: pack.nameOrderStyle,
		};
		commit();
	};

	const hydrateLocalizationState = async (patch: ClinicLocalizationPatch): Promise<void> => {
		const seq = ++hydrationSeq;
		const nextClinicLocale =
			patch.clinicDefaultLocale !== undefined
				? resolveSupportedUiLocale(patch.clinicDefaultLocale, internalState.clinicDefaultLocale)
				: internalState.clinicDefaultLocale;
		const nextStaffLocale =
			patch.staffUiLocale !== undefined
				? resolveSupportedUiLocale(patch.staffUiLocale, nextClinicLocale)
				: internalState.staffUiLocale;
		const nextPatientLocale =
			patch.patientPreferredLocale !== undefined
				? resolveSupportedUiLocale(patch.patientPreferredLocale, nextClinicLocale)
				: internalState.patientPreferredLocale;

		const localesToLoad = new Set<SupportedUiLocale>([
			nextStaffLocale,
			nextPatientLocale,
			nextClinicLocale,
			"ru-RU",
		]);
		const loadTasks: Array<Promise<unknown>> = [];
		for (const loc of localesToLoad) {
			if (!isLocaleLoaded(loc)) {
				loadTasks.push(preloadLocale(loc));
			}
		}
		if (loadTasks.length > 0) {
			await Promise.all(loadTasks);
		}
		if (seq !== hydrationSeq) return;

		const nextTimeZone =
			patch.clinicTimeZone !== undefined && patch.clinicTimeZone.trim().length > 0
				? patch.clinicTimeZone.trim()
				: internalState.clinicTimeZone;

		internalState = {
			...internalState,
			countryCode: patch.countryCode ?? internalState.countryCode,
			clinicDefaultLocale: nextClinicLocale,
			staffUiLocale: nextStaffLocale,
			patientPreferredLocale: nextPatientLocale,
			currencyCode: patch.currencyCode ?? internalState.currencyCode,
			patientCurrencyCode:
				patch.patientCurrencyCode ??
				patch.currencyCode ??
				internalState.patientCurrencyCode,
			toothNotation: patch.toothNotation ?? internalState.toothNotation,
			clinicTimeZone: nextTimeZone,
			timeFormatStyle: patch.timeFormatStyle ?? internalState.timeFormatStyle,
			dateFormatStyle: patch.dateFormatStyle ?? internalState.dateFormatStyle,
			nameOrderStyle: patch.nameOrderStyle ?? internalState.nameOrderStyle,
		};
		commit();
	};

	const resetToDefaults = (): void => {
		hydrationSeq += 1;
		const ruMeta = UI_LOCALE_METADATA["ru-RU"];
		internalState = {
			...internalState,
			countryCode: ruMeta.countryCode,
			clinicDefaultLocale: "ru-RU",
			staffUiLocale: "ru-RU",
			patientPreferredLocale: "ru-RU",
			currencyCode: ruMeta.defaultCurrency,
			patientCurrencyCode: ruMeta.defaultCurrency,
			toothNotation: ruMeta.defaultToothNotation,
			clinicTimeZone: ruMeta.defaultTimeZone,
			timeFormatStyle: ruMeta.timeFormatStyle,
			dateFormatStyle: ruMeta.dateFormatStyle,
			nameOrderStyle: ruMeta.nameOrderStyle,
		};
		commit();
	};

	const resolveTemplate = (
		locale: SupportedUiLocale,
		namespace: I18nNamespace,
		itemKey: string,
	): string | null => {
		const chain: SupportedUiLocale[] = [locale, "en-US", "ru-RU"];
		for (const candidate of chain) {
			const nsDict = dictionaries.get(candidate)?.[namespace];
			const value = nsDict?.[itemKey];
			if (typeof value === "string" && value.length > 0) {
				return value;
			}
		}
		return null;
	};

	const t = (
		key: I18nKey,
		params: IcuParams = {},
		overrideLocale?: SupportedUiLocale,
	): string => {
		const targetLocale = overrideLocale ?? internalState.staffUiLocale;
		const { namespace, itemKey } = splitI18nKey(key);
		const template = resolveTemplate(targetLocale, namespace, itemKey);
		if (!template) {
			return key;
		}
		return formatIcuMessage(template, params, targetLocale);
	};

	const tPatient = (key: I18nKey, params: IcuParams = {}): string => {
		return t(key, params, internalState.patientPreferredLocale);
	};

	const formatMoney = (
		minorUnits: number | bigint,
		opts?: FormatStoreMoneyOptions,
	): string => {
		const forPatient = Boolean(opts?.forPatient);
		const targetLocale = forPatient
			? internalState.patientPreferredLocale
			: internalState.staffUiLocale;
		const targetCurrency =
			opts?.currencyCode ??
			(forPatient ? internalState.patientCurrencyCode : internalState.currencyCode);
		return formatMinorMoney(minorUnits, {
			currencyCode: targetCurrency,
			locale: targetLocale,
			...(opts?.displayFractionDigits !== undefined
				? { displayFractionDigits: opts.displayFractionDigits }
				: {}),
			...(opts?.currencyDisplay !== undefined
				? { currencyDisplay: opts.currencyDisplay }
				: {}),
		});
	};

	const formatDate = (
		value: Date | string | number | null | undefined,
		opts?: FormatStoreDateTimeOptions,
	): string => {
		const forPatient = Boolean(opts?.forPatient);
		const targetLocale = forPatient
			? internalState.patientPreferredLocale
			: internalState.staffUiLocale;
		const dateStyle = forPatient
			? UI_LOCALE_METADATA[targetLocale].dateFormatStyle
			: internalState.dateFormatStyle;
		return formatClinicDate(value, {
			locale: targetLocale,
			timeZone: opts?.timeZone ?? internalState.clinicTimeZone,
			dateFormatStyle: dateStyle,
			...(opts?.fallback !== undefined ? { fallback: opts.fallback } : {}),
		});
	};

	const formatTime = (
		value: Date | string | number | null | undefined,
		opts?: FormatStoreDateTimeOptions,
	): string => {
		const forPatient = Boolean(opts?.forPatient);
		const targetLocale = forPatient
			? internalState.patientPreferredLocale
			: internalState.staffUiLocale;
		const timeStyle = forPatient
			? UI_LOCALE_METADATA[targetLocale].timeFormatStyle
			: internalState.timeFormatStyle;
		return formatClinicTime(value, {
			locale: targetLocale,
			timeZone: opts?.timeZone ?? internalState.clinicTimeZone,
			timeFormatStyle: timeStyle,
			...(opts?.fallback !== undefined ? { fallback: opts.fallback } : {}),
		});
	};

	const formatDateTime = (
		value: Date | string | number | null | undefined,
		opts?: FormatStoreDateTimeOptions,
	): string => {
		const forPatient = Boolean(opts?.forPatient);
		const targetLocale = forPatient
			? internalState.patientPreferredLocale
			: internalState.staffUiLocale;
		const meta = UI_LOCALE_METADATA[targetLocale];
		return formatClinicDateTime(value, {
			locale: targetLocale,
			timeZone: opts?.timeZone ?? internalState.clinicTimeZone,
			dateFormatStyle: forPatient ? meta.dateFormatStyle : internalState.dateFormatStyle,
			timeFormatStyle: forPatient ? meta.timeFormatStyle : internalState.timeFormatStyle,
			...(opts?.fallback !== undefined ? { fallback: opts.fallback } : {}),
		});
	};

	const formatPersonName = (
		parts: PersonNameParts | null | undefined,
		opts?: FormatStorePersonOptions,
	): string => {
		const forPatient = Boolean(opts?.forPatient);
		const orderStyle = forPatient
			? UI_LOCALE_METADATA[internalState.patientPreferredLocale].nameOrderStyle
			: internalState.nameOrderStyle;
		return opts?.short
			? formatPersonShortName(parts, orderStyle)
			: formatPersonFullName(parts, orderStyle);
	};

	const formatPhone = (
		raw: string | null | undefined,
		countryCode?: CountryCode,
	): string => {
		return formatPhoneForLocale(raw, countryCode ?? internalState.countryCode);
	};

	const formatTooth = (
		fdi: number | string,
		notationOverride?: ToothNotation,
		displayOptions?: FormatToothDisplayOptions,
	): string => {
		return formatToothForUi(fdi, notationOverride ?? internalState.toothNotation, displayOptions);
	};

	const parseTooth = (
		input: string | number,
		notationOverride?: ToothNotation,
	): number | null => {
		return parseToothInputToFdi(input, notationOverride ?? internalState.toothNotation);
	};

	const getWeekStartDay = (forPatient?: boolean): 0 | 1 | 6 => {
		const targetLocale = forPatient
			? internalState.patientPreferredLocale
			: internalState.staffUiLocale;
		return getLocaleWeekStartDay(targetLocale);
	};

	return {
		getSnapshot: () => snapshot,
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		registerDictionary,
		preloadLocale,
		preloadNamespace,
		setStaffUiLocale,
		setPatientPreferredLocale,
		setClinicDefaultLocale,
		setToothNotation,
		setCurrencyCode,
		setPatientCurrencyCode,
		setClinicTimeZone,
		setTimeFormatStyle,
		setDateFormatStyle,
		setNameOrderStyle,
		applyCountryCompliancePreset,
		hydrateLocalizationState,
		resetToDefaults,
		isLocaleLoaded,
		t,
		tPatient,
		formatMoney,
		formatDate,
		formatTime,
		formatDateTime,
		formatPersonName,
		formatPhone,
		formatTooth,
		parseTooth,
		getWeekStartDay,
	};
}

export const defaultClinicI18nStore = createI18nStore({
	initialDictionaries: {
		"ru-RU": {
			common: ruRuCommon,
			nav: ruRuNav,
			auth: ruRuAuth,
		},
	},
});

const initialSnapshot = defaultClinicI18nStore.getSnapshot();
activeStaffUiLocaleState.current = initialSnapshot.staffUiLocale;
activeStaffUiLocaleState.currencyCode = initialSnapshot.currencyCode;
activeStaffUiLocaleState.countryCode = initialSnapshot.countryCode;
defaultClinicI18nStore.subscribe(() => {
	const snap = defaultClinicI18nStore.getSnapshot();
	activeStaffUiLocaleState.current = snap.staffUiLocale;
	activeStaffUiLocaleState.currencyCode = snap.currencyCode;
	activeStaffUiLocaleState.countryCode = snap.countryCode;
});
