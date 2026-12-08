export {
	SUPPORTED_UI_LOCALES,
	I18N_NAMESPACES,
	UI_LOCALE_METADATA,
	isSupportedUiLocale,
	resolveSupportedUiLocale,
	type SupportedUiLocale,
	type I18nNamespace,
	type CanonicalRuDictionary,
	type NamespaceDictionary,
	type LocaleDictionary,
	type PartialLocaleDictionary,
	type I18nKey,
	type UiLocaleMeta,
} from "./types";

export {
	SHELL_I18N_NAMESPACES,
	loadLocaleNamespace,
	loadLocaleNamespaces,
	loadLocaleDictionary,
} from "./loaders";

export {
	createI18nStore,
	defaultClinicI18nStore,
	formatToothForUi,
	parseToothInputToFdi,
	type ClinicI18nState,
	type ClinicI18nStore,
	type CreateI18nStoreOptions,
	type SetLocaleOptions,
	type FormatStoreMoneyOptions,
	type FormatStoreDateTimeOptions,
	type FormatStorePersonOptions,
} from "./i18nStore";

export {
	ClinicLocaleProvider,
	useClinicLocale,
	useTranslation,
	useToothNotation,
	ClinicalLtrBoundary,
	type ClinicLocaleContextValue,
	type ClinicLocaleProviderProps,
	type ClinicalLtrBoundaryProps,
} from "./ClinicLocaleContext";

export {
	ClinicLocaleSwitcherPanel,
	type ClinicLocaleSwitcherPanelProps,
} from "./ClinicLocaleSwitcherPanel";

export {
	LocalizedDentalChartPreview,
	type LocalizedDentalChartPreviewProps,
	type SampleToothCondition,
} from "./LocalizedDentalChartPreview";
