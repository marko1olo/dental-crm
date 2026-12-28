import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	auditI18nDictionaries,
	DEFAULT_DICTIONARIES_DIR,
	loadDictionariesFromDirectory,
} from "../../../../../scripts/check-i18n.mjs";
import { getLocaleDirection, isRtlLocale } from "@dental/shared/intl";
import {
	buildToothNotationSegmentedOptions,
	buildUiLocaleSelectOptions,
	ClinicalLtrBoundary,
	ClinicLocaleProvider,
	ClinicLocaleSwitcherPanel,
	createI18nStore,
	formatToothForUi,
	I18N_NAMESPACES,
	loadLocaleDictionary,
	loadLocaleNamespace,
	parseToothInputToFdi,
	resolveSupportedUiLocale,
	SUPPORTED_UI_LOCALES,
} from "../index";
import { arAeSettings } from "../dictionaries/ar-AE/settings";
import { formatFriendlyTimeZoneLabel } from "../../features/settings-onboarding/sections/clinic/ClinicLocalizationSettingsCard";

test("Lazy dictionary loaders fetch isolated locale chunks on demand without static bundling", async () => {
	const store = createI18nStore({
		staffUiLocale: "ru-RU",
		patientPreferredLocale: "ru-RU",
	});

	assert.equal(store.isLocaleLoaded("ru-RU"), false);
	assert.equal(store.isLocaleLoaded("ar-AE"), false);

	const navEn = await loadLocaleNamespace("en-US", "nav");
	assert.equal(navEn.clinical, "Treatment record");
	assert.equal(navEn.pricelist, "Fee schedule");
	assert.equal(navEn.billing, "Checkout");
	assert.equal(store.isLocaleLoaded("en-US"), false);

	for (const locale of SUPPORTED_UI_LOCALES) {
		await store.setStaffUiLocale(locale, { syncFormatDefaults: true });
		assert.equal(store.isLocaleLoaded(locale), true);
		assert.equal(store.getSnapshot().staffUiLocale, locale);
	}

	assert.equal(store.getSnapshot().loadedLocales.length, SUPPORTED_UI_LOCALES.length);
});

test("RTL direction switches cleanly for ar-AE while ClinicalLtrBoundary preserves anatomical LTR", async () => {
	const [ruDict, arDict] = await Promise.all([
		loadLocaleDictionary("ru-RU"),
		loadLocaleDictionary("ar-AE"),
	]);

	const store = createI18nStore({
		staffUiLocale: "ar-AE",
		patientPreferredLocale: "ru-RU",
		toothNotation: "fdi",
		initialDictionaries: {
			"ru-RU": ruDict,
			"ar-AE": arDict,
		},
	});

	const snap = store.getSnapshot();
	assert.equal(snap.direction, "rtl");
	assert.equal(snap.isRtl, true);
	assert.equal(snap.patientDirection, "ltr");
	assert.equal(snap.isPatientRtl, false);
	assert.equal(isRtlLocale("ar-SA"), true);
	assert.equal(isRtlLocale("he-IL"), true);
	assert.equal(getLocaleDirection("he-IL"), "rtl");
	assert.equal(resolveSupportedUiLocale("ar-SA"), "ar-AE");
	assert.equal(resolveSupportedUiLocale("es-MX"), "es-ES");

	const html = renderToStaticMarkup(
		React.createElement(
			ClinicLocaleProvider,
			{ store, syncDocumentDir: false },
			React.createElement(
				"div",
				{ dir: snap.direction },
				React.createElement(
					ClinicalLtrBoundary,
					{ "data-testid": "odontogram-guard" } as Record<string, unknown>,
					React.createElement("span", null, store.formatTooth(11)),
				),
				React.createElement(ClinicLocaleSwitcherPanel, null),
			),
		),
	);

	assert.ok(html.includes('dir="rtl"'), "Expected outer workspace wrapper to render dir='rtl'");
	assert.ok(
		html.includes('dir="ltr"') && html.includes('data-clinical-ltr="true"'),
		"Expected ClinicalLtrBoundary to protect dental formula in dir='ltr'",
	);
	assert.equal(/(?:043\/у|804н|54-ФЗ|1 клик|indexeddb|UUID|#2dd4bf|#1e293b)/i.test(html), false);
});

test("Dual-locale contour separates clinician workspace language from patient estimate language", async () => {
	const [ruDict, arDict, kkDict] = await Promise.all([
		loadLocaleDictionary("ru-RU"),
		loadLocaleDictionary("ar-AE"),
		loadLocaleDictionary("kk-KZ"),
	]);

	const store = createI18nStore({
		staffUiLocale: "ru-RU",
		patientPreferredLocale: "ar-AE",
		currencyCode: "RUB",
		patientCurrencyCode: "AED",
		clinicTimeZone: "Asia/Dubai",
		initialDictionaries: {
			"ru-RU": ruDict,
			"ar-AE": arDict,
			"kk-KZ": kkDict,
		},
	});

	assert.equal(store.t("nav.clinical"), "Медкарта приёма");
	assert.equal(store.tPatient("nav.clinical"), "السجل الطبي للزيارة");
	assert.equal(store.tPatient("billing.totalDue"), "الإجمالي المستحق");

	await store.setPatientPreferredLocale("kk-KZ", { syncFormatDefaults: true });
	assert.equal(store.t("nav.clinical"), "Медкарта приёма");
	assert.equal(store.tPatient("nav.clinical"), "Қабылдау медкартасы");
	assert.equal(store.getSnapshot().patientCurrencyCode, "KZT");
});

test("Tooth notation mapper projects canonical FDI into Universal and Palmer and parses back roundtrip", () => {
	assert.equal(formatToothForUi(11, "fdi"), "11");
	assert.equal(formatToothForUi(11, "universal"), "#8");
	assert.equal(formatToothForUi(11, "palmer"), "UR1");

	assert.equal(formatToothForUi(36, "universal"), "#19");
	assert.equal(formatToothForUi(36, "palmer"), "LL6");

	assert.equal(formatToothForUi(55, "universal"), "A");
	assert.equal(formatToothForUi(55, "palmer"), "URE");
	assert.equal(formatToothForUi(51, "universal"), "E");
	assert.equal(formatToothForUi(51, "palmer"), "URA");

	assert.equal(parseToothInputToFdi("#19", "universal"), 36);
	assert.equal(parseToothInputToFdi("LL6", "palmer"), 36);
	assert.equal(parseToothInputToFdi("A", "universal"), 55);
	assert.equal(parseToothInputToFdi("URE", "palmer"), 55);
	assert.equal(parseToothInputToFdi("16", "fdi"), 16);
});

test("Multi-currency minor units (KWD 3-dec, JPY 0-dec, KZT, RUB), timezones, person names, and E.164 formatters", async () => {
	const store = createI18nStore({
		staffUiLocale: "en-US",
		patientPreferredLocale: "ru-RU",
		currencyCode: "KWD",
		patientCurrencyCode: "JPY",
		clinicTimeZone: "Asia/Dubai",
		timeFormatStyle: "12h",
		dateFormatStyle: "mdy_slash",
		nameOrderStyle: "given_first",
	});

	const kwdFormatted = store.formatMoney(12345n);
	assert.ok(kwdFormatted.includes("12.345") || kwdFormatted.includes("12,345"), `Expected 3 decimal KWD, got: ${kwdFormatted}`);

	const jpyFormatted = store.formatMoney(1500n, { forPatient: true });
	assert.ok(!jpyFormatted.includes(".00") && !jpyFormatted.includes(",00"), `Expected 0 decimal JPY, got: ${jpyFormatted}`);
	assert.ok(jpyFormatted.includes("1") && jpyFormatted.includes("500"), `Expected 1500 JPY, got: ${jpyFormatted}`);

	const kztFormatted = store.formatMoney(250050n, { currencyCode: "KZT" });
	assert.ok(kztFormatted.includes("2") && kztFormatted.includes("500") && kztFormatted.includes("50"));

	assert.equal(
		store.formatPersonName({ firstName: "Layla", lastName: "Al-Mansoori" }),
		"Layla Al-Mansoori",
	);
	assert.equal(
		store.formatPersonName(
			{ firstName: "Елена", lastName: "Воронова", middleName: "Павловна" },
			{ forPatient: true },
		),
		"Воронова Елена Павловна",
	);

	assert.equal(store.formatPhone("8 916 442 18 90", "RU"), "+7 (916) 442-18-90");
	assert.equal(store.formatPhone("050 123 4567", "AE"), "+971501234567");
	assert.equal(store.formatDate("2026-12-08T22:30:00Z"), "12/09/2026");

	await store.applyCountryCompliancePreset("DE");
	const deSnap = store.getSnapshot();
	assert.equal(deSnap.staffUiLocale, "de-DE");
	assert.equal(deSnap.currencyCode, "EUR");
	assert.equal(deSnap.toothNotation, "fdi");
	assert.equal(deSnap.timeFormatStyle, "24h");
	assert.equal(store.getWeekStartDay(), 1);
});

test("ICU pluralization handles ru-RU, en-US, es-ES, and ar-AE across 0, 1, 2, 5, 11, 21 without hardcoded suffixes", async () => {
	const [ruDict, enDict, esDict, arDict] = await Promise.all([
		loadLocaleDictionary("ru-RU"),
		loadLocaleDictionary("en-US"),
		loadLocaleDictionary("es-ES"),
		loadLocaleDictionary("ar-AE"),
	]);

	const store = createI18nStore({
		staffUiLocale: "ru-RU",
		patientPreferredLocale: "ar-AE",
		initialDictionaries: {
			"ru-RU": ruDict,
			"en-US": enDict,
			"es-ES": esDict,
			"ar-AE": arDict,
		},
	});

	assert.equal(store.t("patients.teethAffected", { count: 0 }), "Без поражений");
	assert.equal(store.t("patients.teethAffected", { count: 1 }), "1 зуб");
	assert.equal(store.t("patients.teethAffected", { count: 2 }), "2 зуба");
	assert.equal(store.t("patients.teethAffected", { count: 5 }), "5 зубов");
	assert.equal(store.t("patients.teethAffected", { count: 11 }), "11 зубов");
	assert.equal(store.t("patients.teethAffected", { count: 21 }), "21 зуб");

	assert.equal(store.t("patients.teethAffected", { count: 1 }, "en-US"), "1 tooth");
	assert.equal(store.t("patients.teethAffected", { count: 2 }, "en-US"), "2 teeth");

	assert.equal(store.t("patients.teethAffected", { count: 0 }, "es-ES"), "Sin piezas afectadas");
	assert.equal(store.t("patients.teethAffected", { count: 1 }, "es-ES"), "1 diente");
	assert.equal(store.t("patients.teethAffected", { count: 2 }, "es-ES"), "2 dientes");
	assert.equal(store.t("patients.teethAffected", { count: 5 }, "es-ES"), "5 dientes");
	assert.equal(store.t("nav.inventoryReorderTitle", { count: 1 }, "es-ES"), "Reposición necesaria: 1 artículo");
	assert.equal(store.t("nav.inventoryReorderTitle", { count: 3 }, "es-ES"), "Reposición necesaria: 3 artículos");

	assert.equal(store.tPatient("patients.teethAffected", { count: 2 }), "سنان");
	assert.ok(store.tPatient("patients.teethAffected", { count: 5 }).includes("أسنان"));
});

test("check-i18n CI gate passes on real dictionaries and catches missing key, placeholder mismatch, banned copy, and malformed ICU", async () => {
	const realDictionaries = loadDictionariesFromDirectory(DEFAULT_DICTIONARIES_DIR);
	const cleanReport = await auditI18nDictionaries(realDictionaries);
	assert.equal(cleanReport.ok, true, `Expected clean i18n gate, got errors: ${JSON.stringify(cleanReport.errors)}`);
	assert.equal(cleanReport.stats.localesChecked, SUPPORTED_UI_LOCALES.length);
	assert.equal(cleanReport.stats.namespacesChecked, SUPPORTED_UI_LOCALES.length * I18N_NAMESPACES.length);

	// Mutation 1: missing translation key in en-US
	const missingKeyDicts = structuredClone(realDictionaries);
	delete missingKeyDicts["en-US"].clinical.treatmentPlanTitle;
	const missingRes = await auditI18nDictionaries(missingKeyDicts);
	assert.equal(missingRes.ok, false);
	assert.ok(
		missingRes.errors.some(
			(e: { code: string; locale: string; key: string }) =>
				e.code === "MISSING_TRANSLATION_KEY" &&
				e.locale === "en-US" &&
				e.key === "clinical.treatmentPlanTitle",
		),
	);

	// Mutation 2: mismatched ICU placeholder
	const mismatchDicts = structuredClone(realDictionaries);
	mismatchDicts["de-DE"].billing.estimateForPatient = "Kostenvoranschlag für {wrongName}: {amount}";
	const mismatchRes = await auditI18nDictionaries(mismatchDicts);
	assert.equal(mismatchRes.ok, false);
	assert.ok(
		mismatchRes.errors.some(
			(e: { code: string; locale: string; key: string }) =>
				e.code === "ICU_PLACEHOLDER_MISMATCH" &&
				e.locale === "de-DE" &&
				e.key === "billing.estimateForPatient",
		),
	);

	// Mutation 3: banned Mandate 8x/8zg copy (043/у, 1 клик, UUID)
	const bannedDicts = structuredClone(realDictionaries);
	bannedDicts["en-US"].nav.clinical = "Form 043/у UUID";
	const bannedRes = await auditI18nDictionaries(bannedDicts);
	assert.equal(bannedRes.ok, false);
	assert.ok(
		bannedRes.errors.some(
			(e: { code: string; locale: string }) =>
				e.code === "FORBIDDEN_CLINICAL_COPY" && e.locale === "en-US",
		),
	);

	// Mutation 4: broken ICU plural syntax
	const brokenIcuDicts = structuredClone(realDictionaries);
	brokenIcuDicts["kk-KZ"].schedule.appointmentsCount = "{count, plural, one {# приём}";
	const brokenIcuRes = await auditI18nDictionaries(brokenIcuDicts);
	assert.equal(brokenIcuRes.ok, false);
	assert.ok(
		brokenIcuRes.errors.some(
			(e: { code: string; locale: string }) =>
				e.code === "INVALID_ICU_SYNTAX" && e.locale === "kk-KZ",
		),
	);

	// Mutation 5: Spanish UI locale missing key, API jargon, and brand/SOAP Unicode boundary checks
	const esMissingDicts = structuredClone(realDictionaries);
	delete esMissingDicts["es-ES"].billing.checkoutPrimary;
	esMissingDicts["es-ES"].nav.clinical = "Historia API clínica";
	esMissingDicts["es-ES"].nav.patients = "Modelo Straumannñ";
	esMissingDicts["es-ES"].nav.billing = "Implant Straumann demo";
	esMissingDicts["es-ES"].nav.schedule = "Soapbox clínica";
	esMissingDicts["es-ES"].nav.portal = "Nota SOAP clínica";
	const esMissingRes = await auditI18nDictionaries(esMissingDicts);
	assert.equal(esMissingRes.ok, false);
	assert.ok(
		esMissingRes.errors.some(
			(e: { code: string; locale: string; key: string }) =>
				e.code === "MISSING_TRANSLATION_KEY" &&
				e.locale === "es-ES" &&
				e.key === "billing.checkoutPrimary",
		),
	);
	assert.ok(
		esMissingRes.errors.some(
			(e: { code: string; locale: string; key: string }) =>
				e.code === "FORBIDDEN_CLINICAL_COPY" &&
				e.locale === "es-ES" &&
				e.key === "nav.clinical",
		),
	);
	assert.equal(
		esMissingRes.errors.some(
			(e: { key: string }) => e.key === "nav.patients",
		),
		false,
		"Unicode boundary must not split on ñ inside Straumannñ",
	);
	assert.ok(
		esMissingRes.errors.some(
			(e: { code: string; locale: string; key: string }) =>
				e.code === "FORBIDDEN_CLINICAL_COPY" && e.key === "nav.billing",
		),
	);
	assert.equal(
		esMissingRes.errors.some((e: { key: string }) => e.key === "nav.schedule"),
		false,
		"Unicode boundary must not falsely match SOAP inside Soapbox",
	);
	assert.ok(
		esMissingRes.errors.some(
			(e: { code: string; locale: string; key: string }) =>
				e.code === "FORBIDDEN_CLINICAL_COPY" && e.key === "nav.portal",
		),
	);
});

test("RTL Bidi isolates preserve tooth ranges, Arabic GMT offset sign, and native language labels", () => {
	// 1. Tooth ranges in ar-AE settings must isolate parenthesized Latin/digit ranges in LRI..PDI
	assert.equal(arAeSettings.notationShortFdi, "دولي \u2066(11–48)\u2069");
	assert.equal(arAeSettings.notationShortUniversal, "أمريكي \u2066(1–32)\u2069");
	assert.equal(arAeSettings.notationShortPalmer, "بالمر \u2066(UR1–LL8)\u2069");

	// 2. Timezone label in ar-AE must isolate strictly the signed numeric offset, NOT the Arabic word
	const arMoscowTz = formatFriendlyTimeZoneLabel("Europe/Moscow", "ar-AE");
	assert.ok(
		arMoscowTz.includes("غرينتش \u2066+3\u2069"),
		`Expected isolated signed offset after Arabic word, got: ${JSON.stringify(arMoscowTz)}`,
	);
	assert.equal(
		arMoscowTz.includes("\u2066غرينتش"),
		false,
		"Must not wrap Arabic word together with +3 in a single LTR isolate",
	);
	const ruMoscowTz = formatFriendlyTimeZoneLabel("Europe/Moscow", "ru-RU");
	assert.ok(
		ruMoscowTz.includes("\u2066UTC+3\u2069"),
		`Expected LTR UTC+3 isolate in ru-RU, got: ${JSON.stringify(ruMoscowTz)}`,
	);
	const arNyTz = formatFriendlyTimeZoneLabel("America/New_York", "ar-AE");
	assert.ok(
		arNyTz.includes("غرينتش \u2066-4\u2069"),
		`Expected isolated negative offset in ar-AE, got: ${JSON.stringify(arNyTz)}`,
	);

	// 3. Language selector must isolate full LTR native label + code together (not just code)
	const localeOptions = buildUiLocaleSelectOptions();
	const ruOpt = localeOptions.find((opt) => opt.value === "ru-RU");
	const enOpt = localeOptions.find((opt) => opt.value === "en-US");
	const arOpt = localeOptions.find((opt) => opt.value === "ar-AE");
	assert.equal(ruOpt?.label, "\u2066Русский (RU)\u2069");
	assert.equal(enOpt?.label, "\u2066English (EN)\u2069");
	assert.equal(arOpt?.label, "\u2067العربية \u2066(AR)\u2069\u2069");

	// 4. Tooth notation segmented shortLabels must show full ranges (never truncated 'UR1') with LTR isolate
	const notationOpts = buildToothNotationSegmentedOptions((key) => key, "test-notation");
	assert.deepEqual(
		notationOpts.map((o) => ({ value: o.value, shortLabel: o.shortLabel })),
		[
			{ value: "fdi", shortLabel: "\u206611–48\u2069" },
			{ value: "universal", shortLabel: "\u20661–32\u2069" },
			{ value: "palmer", shortLabel: "\u2066UR1–LL8\u2069" },
		],
	);
});
