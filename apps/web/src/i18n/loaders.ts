import { ruRuAuth } from "./dictionaries/ru-RU/auth";
import { ruRuCommon } from "./dictionaries/ru-RU/common";
import { ruRuNav } from "./dictionaries/ru-RU/nav";
import {
	I18N_NAMESPACES,
	type I18nNamespace,
	type LocaleDictionary,
	type NamespaceDictionary,
	type SupportedUiLocale,
} from "./types";

type NamespaceLoader<N extends I18nNamespace> = () => Promise<NamespaceDictionary<N>>;

type LocaleNamespaceLoaders = {
	readonly [N in I18nNamespace]: NamespaceLoader<N>;
};

function firstExportedDictionary<N extends I18nNamespace>(
	mod: Record<string, unknown>,
): NamespaceDictionary<N> {
	for (const val of Object.values(mod)) {
		if (val && typeof val === "object") {
			return val as NamespaceDictionary<N>;
		}
	}
	throw new Error("[i18n/loaders] Dictionary chunk module did not export a dictionary object");
}

const LOCALE_NAMESPACE_LOADERS: Readonly<Record<SupportedUiLocale, LocaleNamespaceLoaders>> = {
	"ru-RU": {
		common: () => Promise.resolve(ruRuCommon),
		nav: () => Promise.resolve(ruRuNav),
		auth: () => Promise.resolve(ruRuAuth),
		schedule: () => import("./dictionaries/ru-RU/schedule").then((m) => m.ruRuSchedule),
		patients: () => import("./dictionaries/ru-RU/patients").then((m) => m.ruRuPatients),
		clinical: () => import("./dictionaries/ru-RU/clinical").then((m) => m.ruRuClinical),
		billing: () => import("./dictionaries/ru-RU/billing").then((m) => m.ruRuBilling),
		portal: () => import("./dictionaries/ru-RU/portal").then((m) => m.ruRuPortal),
		print: () => import("./dictionaries/ru-RU/print").then((m) => m.ruRuPrint),
		settings: () => import("./dictionaries/ru-RU/settings").then((m) => m.ruRuSettings),
	},
	"en-US": {
		common: () => import("./dictionaries/en-US/common").then((m) => m.enUsCommon),
		nav: () => import("./dictionaries/en-US/nav").then((m) => m.enUsNav),
		auth: () => import("./dictionaries/en-US/auth").then((m) => m.enUsAuth),
		schedule: () => import("./dictionaries/en-US/schedule").then((m) => m.enUsSchedule),
		patients: () => import("./dictionaries/en-US/patients").then((m) => m.enUsPatients),
		clinical: () => import("./dictionaries/en-US/clinical").then((m) => m.enUsClinical),
		billing: () => import("./dictionaries/en-US/billing").then((m) => m.enUsBilling),
		portal: () => import("./dictionaries/en-US/portal").then((m) => m.enUsPortal),
		print: () => import("./dictionaries/en-US/print").then((m) => m.enUsPrint),
		settings: () => import("./dictionaries/en-US/settings").then((m) => m.enUsSettings),
	},
	"kk-KZ": {
		common: () => import("./dictionaries/kk-KZ/common").then((m) => m.kkKzCommon),
		nav: () => import("./dictionaries/kk-KZ/nav").then((m) => m.kkKzNav),
		auth: () => import("./dictionaries/kk-KZ/auth").then((m) => m.kkKzAuth),
		schedule: () => import("./dictionaries/kk-KZ/schedule").then((m) => m.kkKzSchedule),
		patients: () => import("./dictionaries/kk-KZ/patients").then((m) => m.kkKzPatients),
		clinical: () => import("./dictionaries/kk-KZ/clinical").then((m) => m.kkKzClinical),
		billing: () => import("./dictionaries/kk-KZ/billing").then((m) => m.kkKzBilling),
		portal: () => import("./dictionaries/kk-KZ/portal").then((m) => m.kkKzPortal),
		print: () => import("./dictionaries/kk-KZ/print").then((m) => m.kkKzPrint),
		settings: () => import("./dictionaries/kk-KZ/settings").then((m) => m.kkKzSettings),
	},
	"uz-Latn-UZ": {
		common: () => import("./dictionaries/uz-Latn-UZ/common").then((m) => m.uzLatnUzCommon),
		nav: () => import("./dictionaries/uz-Latn-UZ/nav").then((m) => m.uzLatnUzNav),
		auth: () => import("./dictionaries/uz-Latn-UZ/auth").then((m) => m.uzLatnUzAuth),
		schedule: () => import("./dictionaries/uz-Latn-UZ/schedule").then((m) => m.uzLatnUzSchedule),
		patients: () => import("./dictionaries/uz-Latn-UZ/patients").then((m) => m.uzLatnUzPatients),
		clinical: () => import("./dictionaries/uz-Latn-UZ/clinical").then((m) => m.uzLatnUzClinical),
		billing: () => import("./dictionaries/uz-Latn-UZ/billing").then((m) => m.uzLatnUzBilling),
		portal: () => import("./dictionaries/uz-Latn-UZ/portal").then((m) => m.uzLatnUzPortal),
		print: () => import("./dictionaries/uz-Latn-UZ/print").then((m) => m.uzLatnUzPrint),
		settings: () => import("./dictionaries/uz-Latn-UZ/settings").then((m) => m.uzLatnUzSettings),
	},
	"de-DE": {
		common: () => import("./dictionaries/de-DE/common").then((m) => m.deDeCommon),
		nav: () => import("./dictionaries/de-DE/nav").then((m) => m.deDeNav),
		auth: () => import("./dictionaries/de-DE/auth").then((m) => m.deDeAuth),
		schedule: () => import("./dictionaries/de-DE/schedule").then((m) => m.deDeSchedule),
		patients: () => import("./dictionaries/de-DE/patients").then((m) => m.deDePatients),
		clinical: () => import("./dictionaries/de-DE/clinical").then((m) => m.deDeClinical),
		billing: () => import("./dictionaries/de-DE/billing").then((m) => m.deDeBilling),
		portal: () => import("./dictionaries/de-DE/portal").then((m) => m.deDePortal),
		print: () => import("./dictionaries/de-DE/print").then((m) => m.deDePrint),
		settings: () => import("./dictionaries/de-DE/settings").then((m) => m.deDeSettings),
	},
	"es-ES": {
		common: () => import("./dictionaries/es-ES/common").then((m) => m.esEsCommon),
		nav: () => import("./dictionaries/es-ES/nav").then((m) => m.esEsNav),
		auth: () => import("./dictionaries/es-ES/auth").then((m) => m.esEsAuth),
		schedule: () => import("./dictionaries/es-ES/schedule").then((m) => m.esEsSchedule),
		patients: () => import("./dictionaries/es-ES/patients").then((m) => m.esEsPatients),
		clinical: () => import("./dictionaries/es-ES/clinical").then((m) => m.esEsClinical),
		billing: () => import("./dictionaries/es-ES/billing").then((m) => m.esEsBilling),
		portal: () => import("./dictionaries/es-ES/portal").then((m) => m.esEsPortal),
		print: () => import("./dictionaries/es-ES/print").then((m) => m.esEsPrint),
		settings: () => import("./dictionaries/es-ES/settings").then((m) => m.esEsSettings),
	},
	"ar-AE": {
		common: () => import("./dictionaries/ar-AE/common").then((m) => m.arAeCommon),
		nav: () => import("./dictionaries/ar-AE/nav").then((m) => m.arAeNav),
		auth: () => import("./dictionaries/ar-AE/auth").then((m) => m.arAeAuth),
		schedule: () => import("./dictionaries/ar-AE/schedule").then((m) => m.arAeSchedule),
		patients: () => import("./dictionaries/ar-AE/patients").then((m) => m.arAePatients),
		clinical: () => import("./dictionaries/ar-AE/clinical").then((m) => m.arAeClinical),
		billing: () => import("./dictionaries/ar-AE/billing").then((m) => m.arAeBilling),
		portal: () => import("./dictionaries/ar-AE/portal").then((m) => m.arAePortal),
		print: () => import("./dictionaries/ar-AE/print").then((m) => m.arAePrint),
		settings: () => import("./dictionaries/ar-AE/settings").then((m) => m.arAeSettings),
	},
};

export const SHELL_I18N_NAMESPACES: readonly I18nNamespace[] = ["common", "nav", "auth"];

const inFlightNamespaceLoads = new Map<string, Promise<unknown>>();

export async function loadLocaleNamespace<N extends I18nNamespace>(
	locale: SupportedUiLocale,
	namespace: N,
): Promise<NamespaceDictionary<N>> {
	const cacheKey = `${locale}:${namespace}`;
	const existing = inFlightNamespaceLoads.get(cacheKey);
	if (existing) {
		return (await existing) as NamespaceDictionary<N>;
	}

	const loader = LOCALE_NAMESPACE_LOADERS[locale][namespace];
	const promise = loader()
		.then((dict) => {
			if (!dict || typeof dict !== "object") {
				return firstExportedDictionary<N>({});
			}
			return dict;
		})
		.finally(() => {
			inFlightNamespaceLoads.delete(cacheKey);
		});

	inFlightNamespaceLoads.set(cacheKey, promise);
	return await promise;
}

export async function loadLocaleNamespaces(
	locale: SupportedUiLocale,
	namespaces: readonly I18nNamespace[] = I18N_NAMESPACES,
): Promise<Partial<LocaleDictionary>> {
	const entries = await Promise.all(
		namespaces.map(async (ns) => [ns, await loadLocaleNamespace(locale, ns)] as const),
	);
	const result: Partial<Record<I18nNamespace, Record<string, string>>> = {};
	for (const [ns, dict] of entries) {
		result[ns] = dict;
	}
	return result as Partial<LocaleDictionary>;
}

export async function loadLocaleDictionary(locale: SupportedUiLocale): Promise<LocaleDictionary> {
	const [
		common,
		nav,
		auth,
		schedule,
		patients,
		clinical,
		billing,
		portal,
		print,
		settings,
	] = await Promise.all([
		loadLocaleNamespace(locale, "common"),
		loadLocaleNamespace(locale, "nav"),
		loadLocaleNamespace(locale, "auth"),
		loadLocaleNamespace(locale, "schedule"),
		loadLocaleNamespace(locale, "patients"),
		loadLocaleNamespace(locale, "clinical"),
		loadLocaleNamespace(locale, "billing"),
		loadLocaleNamespace(locale, "portal"),
		loadLocaleNamespace(locale, "print"),
		loadLocaleNamespace(locale, "settings"),
	]);

	return {
		common,
		nav,
		auth,
		schedule,
		patients,
		clinical,
		billing,
		portal,
		print,
		settings,
	};
}
