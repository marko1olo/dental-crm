/**
 * packages/shared/src/intl/__tests__/intlGlobalFoundation6G.test.ts
 *
 * 6Г Behavioral, Boundary & Mutation-Resistant Tests for Phase I1 (Global-Ready Core).
 * Zero phantom tests, zero source-grep, zero silent returns, zero `any`/`!`.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ALL_FDI_TEETH } from "../../clinical/dentalFormulaFdi.js";
import {
	fdiToPalmer,
	fdiToUniversal,
	formatToothForDisplay,
	palmerToFdi,
	parseToothLabelToFdi,
	universalToFdi,
} from "../../dental/index.js";
import {
	formatKopecksRu,
	formatMinorUnits,
	majorToMinorUnits as moneyMajorToMinor,
	rublesToKopecks,
} from "../../money.js";
import {
	getSettingDefinition,
	resolveClinicLocalizationContext,
	searchSettingsRegistry,
	SETTINGS_BY_KEY,
	validateSettingsRegistryIntegrity,
} from "../../settings/index.js";
import {
	compileIcuMessage,
	COUNTRY_CODES,
	COUNTRY_COMPLIANCE_PACKS,
	CURRENCY_SPECS,
	extractIcuVariables,
	formatClinicDate,
	formatClinicDateTime,
	formatClinicTime,
	formatIcuMessage,
	formatMinorMoney,
	formatPersonFullName,
	formatPersonShortName,
	formatPhoneForLocale,
	getCountryCompliancePack,
	getCurrencySpec,
	getLocaleDirection,
	getLocaleWeekStartDay,
	isRtlLocale,
	isSupportedCountryCode,
	isSupportedCurrencyCode,
	majorToMinorUnits,
	minorToMajorNumber,
	normalizePhoneToE164,
	parseMajorInputToMinorUnits,
	validateCountryIdentityId,
	WORLD_CURRENCY_CODES,
} from "../index.js";

describe("Phase I1.1 — Multi-Currency Minor Units Engine (0 / 2 / 3 decimal places)", () => {
	it("contains all required CIS, EU, MENA, US, and APAC currencies with exact minorUnitDigits", () => {
		const expectedDigits: Readonly<Record<string, 0 | 2 | 3>> = {
			RUB: 2,
			KZT: 2,
			BYN: 2,
			UZS: 2,
			AMD: 2,
			AZN: 2,
			KGS: 2,
			GEL: 2,
			USD: 2,
			EUR: 2,
			GBP: 2,
			CHF: 2,
			PLN: 2,
			TRY: 2,
			AED: 2,
			SAR: 2,
			ILS: 2,
			JPY: 0,
			KRW: 0,
			KWD: 3,
			BHD: 3,
			OMR: 3,
			CAD: 2,
		};

		for (const [code, digits] of Object.entries(expectedDigits)) {
			assert.equal(isSupportedCurrencyCode(code), true, `Missing currency ${code}`);
			const spec = getCurrencySpec(code);
			assert.equal(spec.minorUnitDigits, digits, `Wrong minorUnitDigits for ${code}`);
		}
		assert.equal(CURRENCY_SPECS.UZS.defaultDisplayFractionDigits, 0);
		assert.equal(CURRENCY_SPECS.AMD.defaultDisplayFractionDigits, 0);
		assert.ok(WORLD_CURRENCY_CODES.length >= 22);
	});

	it("parses RU/US/EU strings and numbers into BigInt minor units without IEEE-754 drift", () => {
		// Classic IEEE-754 float trap: 19.99 * 100 = 1998.9999999999998
		assert.equal(majorToMinorUnits(19.99, "USD"), 1999n);
		assert.equal(majorToMinorUnits(0.29, "EUR"), 29n);
		assert.equal(majorToMinorUnits(4.35, "RUB"), 435n);
		assert.equal(moneyMajorToMinor("1 500,50", "RUB"), 150050n);
		assert.equal(parseMajorInputToMinorUnits("1\u00A0500,50", "RUB"), 150050n);
		assert.equal(parseMajorInputToMinorUnits("1,500.50", "USD"), 150050n);
		assert.equal(parseMajorInputToMinorUnits("1.500,50", "EUR"), 150050n);
		assert.equal(parseMajorInputToMinorUnits("1,234,567.89", "USD"), 123456789n);
		assert.equal(parseMajorInputToMinorUnits("−42,75", "RUB"), -4275n);
		assert.equal(parseMajorInputToMinorUnits("-0.00", "USD"), 0n);
	});

	it("enforces 3-decimal currencies (KWD/BHD/OMR) and rejects fractional 0-decimal currencies (JPY/KRW)", () => {
		assert.equal(parseMajorInputToMinorUnits("1.250", "KWD"), 1250n);
		assert.equal(parseMajorInputToMinorUnits("1,500.250", "OMR"), 1500250n);
		assert.equal(majorToMinorUnits(1.234, "BHD"), 1234n);
		assert.equal(minorToMajorNumber(1250n, "KWD"), 1.25);
		assert.throws(() => parseMajorInputToMinorUnits("1.2505", "KWD"), /Слишком много знаков/);
		assert.throws(() => majorToMinorUnits(1.2345, "KWD"), /превышает точность/);

		assert.equal(majorToMinorUnits(1500, "JPY"), 1500n);
		assert.equal(parseMajorInputToMinorUnits("1,500", "JPY"), 1500n);
		assert.equal(minorToMajorNumber(1500n, "JPY"), 1500);
		assert.throws(() => majorToMinorUnits(1500.5, "JPY"), /не поддерживает дробные/);
		assert.throws(() => parseMajorInputToMinorUnits("1500.50", "JPY"), /не допускает дробную часть/);
		assert.throws(() => parseMajorInputToMinorUnits("1500,5", "KRW"), /не допускает дробную часть/);
	});

	it("fails closed on unknown currency or malformed strings and formats Intl.NumberFormat accurately", () => {
		assert.throws(() => getCurrencySpec("XYZ"), /Неподдерживаемый код валюты/);
		assert.throws(() => parseMajorInputToMinorUnits("", "RUB"), /Пустая строка/);
		assert.throws(() => parseMajorInputToMinorUnits("abc", "USD"), /Некорректный формат/);
		assert.throws(() => minorToMajorNumber(12.5, "USD"), /целым числом/);

		const kwdFormatted = formatMinorMoney(1250n, { currencyCode: "KWD", locale: "en-KW" });
		assert.ok(kwdFormatted.includes("1.250"), `Expected 3 decimals in "${kwdFormatted}"`);
		const kwdOne = formatMinorMoney(1000n, { currencyCode: "KWD", locale: "en-KW", currencyDisplay: "code" });
		assert.ok(kwdOne.includes("1.000"), `Expected 1.000 KWD in "${kwdOne}"`);
		const kwdFils = formatMinorMoney(125n, { currencyCode: "KWD", locale: "en-KW", currencyDisplay: "code" });
		assert.ok(kwdFils.includes("0.125"), `Expected 0.125 KWD in "${kwdFils}"`);
		const bhdAmount = formatMinorMoney(123456n, { currencyCode: "BHD", locale: "en-BH", currencyDisplay: "code" });
		assert.ok(bhdAmount.includes("123.456"), `Expected 123.456 BHD in "${bhdAmount}"`);
		const omrNeg = formatMinorMoney(-125n, { currencyCode: "OMR", locale: "en-OM", currencyDisplay: "code" });
		assert.ok(omrNeg.includes("0.125") && (omrNeg.includes("-") || omrNeg.includes("\u2212")), `Expected -0.125 OMR in "${omrNeg}"`);
		const eurFormatted = formatMinorMoney(12345n, { currencyCode: "EUR", locale: "en-US", currencyDisplay: "code" });
		assert.ok(eurFormatted.includes("123.45"), `Expected 123.45 EUR in "${eurFormatted}"`);
		const usdFormatted = formatMinorMoney(100n, { currencyCode: "USD", locale: "en-US", currencyDisplay: "code" });
		assert.ok(usdFormatted.includes("1.00"), `Expected 1.00 USD in "${usdFormatted}"`);

		const jpyFormatted = formatMinorMoney(1500n, { currencyCode: "JPY", locale: "ja-JP" });
		assert.ok(jpyFormatted.includes("1,500") && !jpyFormatted.includes("."), `Expected 0 decimals in "${jpyFormatted}"`);

		// UZS defaultDisplayFractionDigits = 0 with half-up rounding: 150050 tiyin = 1500.50 -> 1501
		const uzsRounded = formatMinorMoney(150050n, { currencyCode: "UZS", locale: "en-US", currencyDisplay: "code" });
		assert.ok(uzsRounded.includes("1,501"), `Expected half-up rounded 1,501 in "${uzsRounded}"`);

		const uzsExact = formatMinorMoney(150050n, {
			currencyCode: "UZS",
			locale: "en-US",
			displayFractionDigits: 2,
			currencyDisplay: "code",
		});
		assert.ok(uzsExact.includes("1,500.50"), `Expected 1,500.50 in "${uzsExact}"`);

		// Huge BigInt beyond Number.MAX_SAFE_INTEGER formats without precision loss or crash
		const huge = formatMinorMoney(90_000_000_000_000_050n, { currencyCode: "RUB", locale: "ru-RU" });
		assert.ok(huge.includes("900") && huge.includes(",50"), `Expected intact huge amount in "${huge}"`);
		const hugeKwd = formatMinorMoney(90_071_992_547_409_125n, { currencyCode: "KWD", locale: "en-KW", currencyDisplay: "code" });
		assert.ok(hugeKwd.includes(".125"), `Expected intact 3-digit BigInt tail in "${hugeKwd}"`);

		// Existing RF helpers remain untouched and green, and formatMinorUnits supports 0/2/3 digits cleanly
		assert.equal(rublesToKopecks(150.5), 15050);
		assert.ok(formatKopecksRu(15050).includes("150,50"));
		assert.ok(formatMinorUnits(150000n, "KZT").includes("1"));
		assert.equal(formatMinorUnits(1000n, "RUB", { minorUnitDigits: 3, displayFractionDigits: 3, showSymbol: false }), "1,000");
		assert.equal(formatMinorUnits(125n, "RUB", { minorUnitDigits: 3, displayFractionDigits: 3, showSymbol: false }), "0,125");
		assert.equal(formatMinorUnits(123456n, "RUB", { minorUnitDigits: 3, displayFractionDigits: 3, showSymbol: false }), "123,456");
		assert.equal(formatMinorUnits(-125n, "RUB", { minorUnitDigits: 3, displayFractionDigits: 3, showSymbol: false }), "\u22120,125");
		assert.equal(formatMinorUnits(-123456n, "RUB", { minorUnitDigits: 3, displayFractionDigits: 3, showSymbol: false }), "\u2212123,456");
		assert.equal(formatMinorUnits(1255n, "RUB", { minorUnitDigits: 3, displayFractionDigits: 2, showSymbol: false }), "1,26");
		assert.equal(formatMinorUnits(1500n, "RUB", { minorUnitDigits: 3, displayFractionDigits: 0, showSymbol: false }), "2");
		assert.equal(formatMinorUnits(125n, "RUB", { minorUnitDigits: 2, displayFractionDigits: 3, showSymbol: false }), "1,250");
		assert.equal(formatMinorUnits(-400n, "RUB", { minorUnitDigits: 3, displayFractionDigits: 0, showSymbol: false }), "0");
		assert.equal(formatMinorUnits(1500n, "RUB", { minorUnitDigits: 0, displayFractionDigits: 0, showSymbol: false }), "1\u00A0500");
	});
});

describe("Phase I1.2 — Country Compliance Packs Registry & ID Validators", () => {
	it("registers all 21 target countries (including KW/BH/OM) and preserves RU as non-blocking default", () => {
		assert.equal(COUNTRY_CODES.length, 21);
		for (const code of COUNTRY_CODES) {
			assert.equal(isSupportedCountryCode(code), true);
			const pack = COUNTRY_COMPLIANCE_PACKS[code];
			assert.equal(pack.countryCode, code);
			assert.ok(pack.supportedLocales.includes(pack.defaultLocale));
			assert.ok(pack.defaultTaxRatesBps.length >= 1);
			assert.ok(pack.statutoryRetentionYears.medicalRecord >= 5);
		}

		const kw = getCountryCompliancePack("KW");
		assert.equal(kw.defaultCurrency, "KWD");
		assert.equal(kw.direction, "rtl");
		assert.equal(kw.phoneCallingCode, "+965");
		assert.equal(kw.taxMode, "none");
		assert.deepEqual(kw.defaultTaxRatesBps, [0]);
		assert.equal(normalizePhoneToE164("51234567", "KW"), "+96551234567");
		assert.equal(validateCountryIdentityId("KW", "patient_gov_id", "290010112345", { strict: true }).valid, true);
		assert.equal(validateCountryIdentityId("KW", "org_tax_id", "123456", { strict: true }).valid, true);

		const bh = getCountryCompliancePack("BH");
		assert.equal(bh.defaultCurrency, "BHD");
		assert.equal(bh.direction, "rtl");
		assert.equal(bh.phoneCallingCode, "+973");
		assert.deepEqual(bh.defaultTaxRatesBps, [0, 1000]);
		assert.equal(normalizePhoneToE164("36123456", "BH"), "+97336123456");
		assert.equal(validateCountryIdentityId("BH", "patient_gov_id", "900112345", { strict: true }).valid, true);
		assert.equal(validateCountryIdentityId("BH", "org_tax_id", "200000000000002", { strict: true }).valid, true);

		const om = getCountryCompliancePack("OM");
		assert.equal(om.defaultCurrency, "OMR");
		assert.equal(om.direction, "rtl");
		assert.equal(om.phoneCallingCode, "+968");
		assert.deepEqual(om.defaultTaxRatesBps, [0, 500]);
		assert.equal(normalizePhoneToE164("91234567", "OM"), "+96891234567");
		assert.equal(validateCountryIdentityId("OM", "patient_gov_id", "12345678", { strict: true }).valid, true);
		assert.equal(validateCountryIdentityId("OM", "org_tax_id", "OM1100123456", { strict: true }).valid, true);
		assert.equal(validateCountryIdentityId("OM", "org_tax_id", "1100123456", { strict: true }).valid, false);

		const ru = getCountryCompliancePack("RU");
		assert.equal(ru.regulatoryProfile, "rf_323fz");
		assert.equal(ru.defaultLocale, "ru-RU");
		assert.equal(ru.defaultCurrency, "RUB");
		assert.equal(ru.defaultToothNotation, "fdi");
		assert.equal(ru.privacyFramework, "fz152");
		assert.equal(ru.fiscalDriver, "rf_54fz");
		assert.equal(ru.govExchangeDriver, "rf_egisz");
		assert.equal(ru.statutoryRetentionYears.medicalRecord, 25);
		assert.equal(ru.orgTaxIdSpec.requiredForWalkinPatient, false);

		const us = getCountryCompliancePack("US");
		assert.equal(us.defaultToothNotation, "universal");
		assert.equal(us.privacyFramework, "hipaa");
		assert.equal(us.dateFormatStyle, "mdy_slash");
		assert.equal(us.timeFormatStyle, "12h");
		assert.equal(us.weekStartDay, 0);

		const ae = getCountryCompliancePack("AE");
		assert.equal(ae.direction, "rtl");
		assert.equal(ae.defaultCurrency, "AED");
		assert.equal(ae.privacyFramework, "uae_pdpl");

		const gb = getCountryCompliancePack("GB");
		assert.equal(gb.defaultToothNotation, "palmer");
		assert.equal(gb.privacyFramework, "gdpr");

		assert.throws(() => getCountryCompliancePack("ZZ"), /Неподдерживаемый код страны/);
	});

	it("validates country tax/gov IDs without blocking flexible walk-in flows", () => {
		// Valid Russian INN (Sberbank INN checksum valid)
		const ruInnOk = validateCountryIdentityId("RU", "org_tax_id", "7707083893");
		assert.equal(ruInnOk.valid, true);
		assert.equal(ruInnOk.warningOnly, false);

		// Invalid INN checksum: flexible mode warns instead of hard-blocking, strict mode fails
		const ruInnWarn = validateCountryIdentityId("RU", "org_tax_id", "7707083890");
		assert.equal(ruInnWarn.valid, true);
		assert.equal(ruInnWarn.warningOnly, true);
		assert.ok(ruInnWarn.reason);

		const ruInnStrict = validateCountryIdentityId("RU", "org_tax_id", "7707083890", { strict: true });
		assert.equal(ruInnStrict.valid, false);

		// Empty walk-in ID allowed by default, rejected only on strict + allowEmpty:false
		assert.equal(validateCountryIdentityId("RU", "patient_gov_id", "").valid, true);
		assert.equal(
			validateCountryIdentityId("DE", "patient_gov_id", "", { strict: true, allowEmpty: false }).valid,
			false,
		);

		// International IDs
		assert.equal(validateCountryIdentityId("DE", "org_tax_id", "DE123456789", { strict: true }).valid, true);
		assert.equal(
			validateCountryIdentityId("AE", "patient_gov_id", "784-1990-1234567-1", { strict: true }).valid,
			true,
		);
		assert.equal(validateCountryIdentityId("US", "org_tax_id", "12-3456789", { strict: true }).valid, true);
	});
});

describe("Phase I1.3 — Dental Tooth Notation Bijective Mapper (All 52 Teeth: FDI <-> Universal <-> Palmer)", () => {
	it("verifies exact 1-to-1 bijection across all 32 permanent and 20 deciduous teeth", () => {
		assert.equal(ALL_FDI_TEETH.length, 52);

		const universalOutputs = new Set<string>();
		const palmerOutputs = new Set<string>();

		for (const fdi of ALL_FDI_TEETH) {
			const univ = fdiToUniversal(fdi);
			assert.ok(univ !== null, `fdiToUniversal returned null for ${fdi}`);
			assert.equal(universalOutputs.has(univ), false, `Duplicate Universal code ${univ}`);
			universalOutputs.add(univ);
			assert.equal(universalToFdi(univ), fdi, `Universal roundtrip failed for ${fdi} <-> ${univ}`);

			const palmer = fdiToPalmer(fdi);
			assert.ok(palmer !== null, `fdiToPalmer returned null for ${fdi}`);
			assert.equal(palmerOutputs.has(palmer), false, `Duplicate Palmer code ${palmer}`);
			palmerOutputs.add(palmer);
			assert.equal(palmerToFdi(palmer), fdi, `Palmer roundtrip failed for ${fdi} <-> ${palmer}`);

			for (const notation of ["fdi", "universal", "palmer"] as const) {
				const displayed = formatToothForDisplay(fdi, notation);
				const parsedBack = parseToothLabelToFdi(displayed, notation);
				assert.equal(
					parsedBack,
					fdi,
					`Display roundtrip failed for ${fdi} (${notation}): displayed="${displayed}", parsed=${parsedBack}`,
				);
			}
		}

		assert.equal(universalOutputs.size, 52);
		assert.equal(palmerOutputs.size, 52);
	});

	it("pins exact anatomical quadrant landmarks and rejects invalid tooth codes", () => {
		// Permanent Universal landmarks (#1=18 .. #8=11 -> #9=21 .. #16=28 -> #17=38 .. #24=31 -> #25=41 .. #32=48)
		assert.equal(fdiToUniversal(18), "1");
		assert.equal(fdiToUniversal(11), "8");
		assert.equal(fdiToUniversal(21), "9");
		assert.equal(fdiToUniversal(28), "16");
		assert.equal(fdiToUniversal(38), "17");
		assert.equal(fdiToUniversal(36), "19");
		assert.equal(fdiToUniversal(31), "24");
		assert.equal(fdiToUniversal(41), "25");
		assert.equal(fdiToUniversal(48), "32");

		// Deciduous Universal landmarks (A=55..E=51, F=61..J=65, K=75..O=71, P=81..T=85)
		assert.equal(fdiToUniversal(55), "A");
		assert.equal(fdiToUniversal(51), "E");
		assert.equal(fdiToUniversal(61), "F");
		assert.equal(fdiToUniversal(65), "J");
		assert.equal(fdiToUniversal(75), "K");
		assert.equal(fdiToUniversal(71), "O");
		assert.equal(fdiToUniversal(81), "P");
		assert.equal(fdiToUniversal(85), "T");

		// Palmer ASCII + symbolic brackets
		assert.equal(formatToothForDisplay(11, "universal"), "#8");
		assert.equal(formatToothForDisplay(55, "universal"), "A");
		assert.equal(fdiToPalmer(11), "UR1");
		assert.equal(fdiToPalmer(26), "UL6");
		assert.equal(fdiToPalmer(36), "LL6");
		assert.equal(fdiToPalmer(48), "LR8");
		assert.equal(fdiToPalmer(55), "URE");
		assert.equal(fdiToPalmer(85), "LRE");

		assert.equal(palmerToFdi("1┘"), 11);
		assert.equal(palmerToFdi("└6"), 26);
		assert.equal(palmerToFdi("┌6"), 36);
		assert.equal(palmerToFdi("8┐"), 48);
		assert.equal(palmerToFdi("E┘"), 55);

		// Invalid inputs fail cleanly with null
		assert.equal(fdiToUniversal(19), null);
		assert.equal(fdiToUniversal(56), null);
		assert.equal(universalToFdi(0), null);
		assert.equal(universalToFdi(33), null);
		assert.equal(universalToFdi("Z"), null);
		assert.equal(palmerToFdi("UR9"), null);
		assert.equal(palmerToFdi("URF"), null);
		assert.equal(parseToothLabelToFdi("99", "fdi"), null);
	});
});

describe("Phase I1.4 — ICU MessageFormat Engine, Phones E.164, Names & Date/Locale Formatters", () => {
	it("evaluates ICU plurals across ru, en, ar, and kk/uz without eval or dependencies", () => {
		const ruTpl = "{count, plural, =0 {Нет выбранных зубов} one {# зуб} few {# зуба} many {# зубов} other {# зубов}}";
		assert.equal(formatIcuMessage(ruTpl, { count: 0 }, "ru-RU"), "Нет выбранных зубов");
		assert.equal(formatIcuMessage(ruTpl, { count: 1 }, "ru-RU"), "1 зуб");
		assert.equal(formatIcuMessage(ruTpl, { count: 2 }, "ru-RU"), "2 зуба");
		assert.equal(formatIcuMessage(ruTpl, { count: 5 }, "ru-RU"), "5 зубов");
		assert.equal(formatIcuMessage(ruTpl, { count: 11 }, "ru-RU"), "11 зубов");
		assert.equal(formatIcuMessage(ruTpl, { count: 21 }, "ru-RU"), "21 зуб");

		const enTpl = "{count, plural, one {# consent} other {# consents}}";
		assert.equal(formatIcuMessage(enTpl, { count: 1 }, "en-US"), "1 consent");
		assert.equal(formatIcuMessage(enTpl, { count: 3 }, "en-US"), "3 consents");

		// Arabic 6-form pluralization
		const arTpl =
			"{count, plural, zero {لا أسنان} one {سن واحد} two {سنان} few {# أسنان} many {# سنا} other {# سن}}";
		assert.equal(formatIcuMessage(arTpl, { count: 0 }, "ar-AE"), "لا أسنان");
		assert.equal(formatIcuMessage(arTpl, { count: 1 }, "ar-AE"), "سن واحد");
		assert.equal(formatIcuMessage(arTpl, { count: 2 }, "ar-AE"), "سنان");
		assert.equal(formatIcuMessage(arTpl, { count: 5 }, "ar-AE"), "5 أسنان");

		// Kazakh / Uzbek
		const kkTpl = "{count, plural, one {# тіс} other {# тіс}}";
		assert.equal(formatIcuMessage(kkTpl, { count: 1 }, "kk-KZ"), "1 тіс");
		assert.equal(formatIcuMessage(kkTpl, { count: 4 }, "kk-KZ"), "4 тіс");

		// Nested select + offset + escaping
		const nested = compileIcuMessage(
			"'{ID}': {gender, select, female {Пациентка {name}} male {Пациент {name}} other {{name}}} — {extra, plural, offset:1 =0 {без доплат} one {ещё # процедура} few {ещё # процедуры} many {ещё # процедур} other {ещё # процедур}}",
			"ru-RU",
		);
		assert.deepEqual(nested.variables, ["extra", "gender", "name"]);
		assert.equal(
			nested.format({ gender: "female", name: "Анна", extra: 3 }),
			"{ID}: Пациентка Анна — ещё 2 процедуры",
		);
		assert.deepEqual(
			extractIcuVariables("{patientName}: {count, plural, one {#} other {#}}"),
			["count", "patientName"],
		);

		// Malformed template degrades cleanly without throwing
		const broken = formatIcuMessage("Привет, {name}! {unclosed", { name: "Иван" }, "ru-RU");
		assert.equal(broken, "Привет, Иван! {unclosed");
	});

	it("normalizes E.164 phones across RU/KZ/UZ/DE/AE/US without hijacking non-CIS '8...' numbers", () => {
		assert.equal(normalizePhoneToE164("8 (999) 123-45-67", "RU"), "+79991234567");
		assert.equal(normalizePhoneToE164("9991234567", "RU"), "+79991234567");
		assert.equal(normalizePhoneToE164("8 701 123 45 67", "KZ"), "+77011234567");
		assert.equal(normalizePhoneToE164("90 123 45 67", "UZ"), "+998901234567");
		assert.equal(normalizePhoneToE164("0901234567", "UZ"), "+998901234567");
		assert.equal(normalizePhoneToE164("+998 90 123 45 67", "RU"), "+998901234567");
		assert.equal(normalizePhoneToE164("030 12345678", "DE"), "+493012345678");
		assert.equal(normalizePhoneToE164("050 123 4567", "AE"), "+971501234567");
		assert.equal(normalizePhoneToE164("(415) 555-2671", "US"), "+14155552671");
		// Crucial boundary: 800... in US is +1800..., and 11-digit 8... in US must NOT turn into +7!
		assert.equal(normalizePhoneToE164("8005551234", "US"), "+18005551234");
		assert.equal(normalizePhoneToE164("81234567890", "US"), null);

		// Invalid / too short rejected
		assert.equal(normalizePhoneToE164("+998 123", "UZ"), null);
		assert.equal(normalizePhoneToE164("abc-123", "RU"), null);
		assert.equal(normalizePhoneToE164("", "RU"), null);

		assert.equal(formatPhoneForLocale("+79991234567", "RU"), "+7 (999) 123-45-67");
		assert.equal(formatPhoneForLocale("+14155552671", "US"), "+1 (415) 555-2671");
	});

	it("formats person names, clinic datetimes across timezones, RTL direction, and week starts", () => {
		assert.equal(
			formatPersonFullName(
				{ lastName: "Иванов", firstName: "Иван", middleName: "Петрович" },
				"family_first",
			),
			"Иванов Иван Петрович",
		);
		assert.equal(
			formatPersonFullName({ firstName: "John", lastName: "Doe" }, "given_first"),
			"John Doe",
		);
		assert.equal(
			formatPersonShortName(
				{ lastName: "Смирнова", firstName: "Елена", middleName: "Андреевна" },
				"family_first",
			),
			"Смирнова Е. А.",
		);
		assert.equal(
			formatPersonShortName({ firstName: "Jane", lastName: "Smith" }, "given_first"),
			"Jane Smith",
		);

		// Timezone shift check: 2026-05-12T22:30:00Z is May 13 in Tokyo, May 12 in New York
		const utcInstant = "2026-05-12T22:30:00Z";
		assert.equal(
			formatClinicDate(utcInstant, { timeZone: "Asia/Tokyo", dateFormatStyle: "ymd_iso" }),
			"2026-05-13",
		);
		assert.equal(
			formatClinicDate(utcInstant, { timeZone: "America/New_York", dateFormatStyle: "mdy_slash" }),
			"05/12/2026",
		);
		const nyTime = formatClinicTime(utcInstant, {
			locale: "en-US",
			timeZone: "America/New_York",
			timeFormatStyle: "12h",
		});
		assert.ok(nyTime.includes("6:30") && /PM/i.test(nyTime), `Expected 6:30 PM, got "${nyTime}"`);

		const mskDateTime = formatClinicDateTime(utcInstant, {
			locale: "ru-RU",
			timeZone: "Europe/Moscow",
			dateFormatStyle: "dmy_dot",
			timeFormatStyle: "24h",
		});
		assert.equal(mskDateTime, "13.05.2026 01:30");

		assert.equal(isRtlLocale("ar-AE"), true);
		assert.equal(isRtlLocale("he-IL"), true);
		assert.equal(isRtlLocale("en-AE"), false);
		assert.equal(getLocaleDirection("ar-SA"), "rtl");
		assert.equal(getLocaleDirection("ru-RU"), "ltr");
		assert.equal(getLocaleWeekStartDay("en-US"), 0);
		assert.equal(getLocaleWeekStartDay("ru-RU"), 1);
	});
});

describe("Phase I1.5 — Settings Registry Integration & RU Default Preservation", () => {
	it("registers all 9 localization & jurisdiction keys cleanly and keeps registry integrity 100%", () => {
		const integrity = validateSettingsRegistryIntegrity();
		assert.equal(integrity.valid, true, `Registry errors: ${integrity.errors.join("; ")}`);

		const expectedKeys = [
			"clinic.localization.country_code",
			"clinic.localization.default_locale",
			"clinic.localization.currency_code",
			"clinic.localization.tooth_notation",
			"clinic.localization.name_order_style",
			"clinic.localization.date_format_style",
			"clinic.localization.time_format_style",
			"profile.localization.preferred_locale",
			"clinic.localization.patient_default_preferred_locale",
		] as const;

		for (const key of expectedKeys) {
			assert.equal(SETTINGS_BY_KEY.has(key), true, `Missing setting ${key}`);
			const def = getSettingDefinition(key);
			assert.ok(def);
		}

		// Searchable in Russian
		const notationSearch = searchSettingsRegistry({ query: "нумерация зубов", role: "doctor" });
		assert.ok(notationSearch.some((r) => r.definition.key === "clinic.localization.tooth_notation"));

		// Default resolution preserves RU / ru-RU / RUB / fdi without breaking existing clinics
		const ruDefaults = resolveClinicLocalizationContext();
		assert.equal(ruDefaults.countryCode, "RU");
		assert.equal(ruDefaults.clinicLocale, "ru-RU");
		assert.equal(ruDefaults.uiLocale, "ru-RU");
		assert.equal(ruDefaults.currencyCode, "RUB");
		assert.equal(ruDefaults.toothNotation, "fdi");
		assert.equal(ruDefaults.nameOrderStyle, "family_first");
		assert.equal(ruDefaults.dateFormatStyle, "dmy_dot");
		assert.equal(ruDefaults.timeFormatStyle, "24h");
		assert.equal(ruDefaults.direction, "ltr");

		// Bilingual clinic override: US clinic with Spanish-speaking doctor
		const usOverride = resolveClinicLocalizationContext({
			countryCode: "US",
			staffPreferredLocale: "es-US",
		});
		assert.equal(usOverride.countryCode, "US");
		assert.equal(usOverride.clinicLocale, "en-US");
		assert.equal(usOverride.uiLocale, "es-US");
		assert.equal(usOverride.currencyCode, "USD");
		assert.equal(usOverride.toothNotation, "universal");
		assert.equal(usOverride.dateFormatStyle, "mdy_slash");
		assert.equal(usOverride.timeFormatStyle, "12h");
	});
});
