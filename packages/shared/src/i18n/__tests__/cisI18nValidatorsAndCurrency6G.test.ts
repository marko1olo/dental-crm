import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	CIS_COUNTRY_CODES,
	CIS_COUNTRY_FISCAL_PROFILES,
	CIS_SIX_CURRENCY_CODES,
	NDFL_CODE1_ANNUAL_LIMIT_KOPECKS_2024_PLUS,
	calculateNdflDeductionSplitBigInt,
	formatCisMoneyBigInt,
	getCisCountryFiscalProfile,
	parseMajorToCisMinorBigInt,
	resolveLocalizedJsonbText,
	resolveNdflDeductionCode,
	roundCisCashMinorBigInt,
	validateKzBinIin,
	validateUzIkpu,
} from "../index.js";

describe("W17 Shared i18n: 6 CIS Currencies in BigInt Minor Units", () => {
	it("supports all 6 CIS countries and currencies (RUB/KZT/UZS/BYN/AMD/KGS) with Intl.NumberFormat", () => {
		assert.deepEqual([...CIS_COUNTRY_CODES], ["RU", "KZ", "UZ", "BY", "AM", "KG"]);
		assert.deepEqual([...CIS_SIX_CURRENCY_CODES], ["RUB", "KZT", "UZS", "BYN", "AMD", "KGS"]);

		for (const country of CIS_COUNTRY_CODES) {
			const profile = getCisCountryFiscalProfile(country);
			assert.equal(profile.countryCode, country);
			const formatted = formatCisMoneyBigInt(15_000_050n, profile.currencyCode);
			assert.ok(formatted.includes("150"), `Formatted ${profile.currencyCode} should contain amount: ${formatted}`);
		}

		// Exact BigInt beyond Number.MAX_SAFE_INTEGER (9_007_199_254_740_991) without float rounding
		const hugeRub = formatCisMoneyBigInt(90_071_992_547_409_993n, "RUB", {
			locale: "ru-RU",
			displayFractionDigits: 2,
		});
		assert.ok(hugeRub.includes("93"), `BigInt tail kopecks must not drift: ${hugeRub}`);

		// Negative refund formatting
		const negKzt = formatCisMoneyBigInt(-250_000n, "KZT", { locale: "ru-RU" });
		assert.ok(negKzt.includes("-") || negKzt.includes("\u2212"), `Negative sign expected: ${negKzt}`);

		// UZS 100-sum cash rounding step (10000n tiyin)
		assert.equal(roundCisCashMinorBigInt(12_345_600n, "UZS"), 12_350_000n);
		assert.equal(roundCisCashMinorBigInt(12_344_900n, "UZS"), 12_340_000n);

		// 3-digit minor/display options work strictly on BigInt while CIS defaults stay at minorUnitDigits = 2
		for (const country of CIS_COUNTRY_CODES) {
			assert.equal(CIS_COUNTRY_FISCAL_PROFILES[country].minorUnitDigits, 2);
		}
		const threeOne = formatCisMoneyBigInt(1000n, "RUB", {
			locale: "en-US",
			minorUnitDigits: 3,
			displayFractionDigits: 3,
			currencyDisplay: "code",
		});
		assert.ok(threeOne.includes("1.000"), `Expected 1.000 in "${threeOne}"`);
		const threeFils = formatCisMoneyBigInt(125n, "RUB", {
			locale: "en-US",
			minorUnitDigits: 3,
			displayFractionDigits: 3,
			currencyDisplay: "code",
		});
		assert.ok(threeFils.includes("0.125"), `Expected 0.125 in "${threeFils}"`);
		const threeBig = formatCisMoneyBigInt(123456n, "RUB", {
			locale: "en-US",
			minorUnitDigits: 3,
			displayFractionDigits: 3,
			currencyDisplay: "code",
		});
		assert.ok(threeBig.includes("123.456"), `Expected 123.456 in "${threeBig}"`);
		const threeNeg = formatCisMoneyBigInt(-125n, "RUB", {
			locale: "en-US",
			minorUnitDigits: 3,
			displayFractionDigits: 3,
			currencyDisplay: "code",
		});
		assert.ok(
			(threeNeg.startsWith("-") || threeNeg.startsWith("\u2212")) && threeNeg.includes("0.125") && !threeNeg.includes("0.-"),
			`Expected -0.125 (no 0.-125 or -0.0125) in "${threeNeg}"`,
		);
		const threeToTwo = formatCisMoneyBigInt(1255n, "RUB", {
			locale: "en-US",
			minorUnitDigits: 3,
			displayFractionDigits: 2,
			currencyDisplay: "code",
		});
		assert.ok(threeToTwo.includes("1.26"), `Expected half-up 1.26 in "${threeToTwo}"`);
		const threeToZero = formatCisMoneyBigInt(1500n, "RUB", {
			locale: "en-US",
			minorUnitDigits: 3,
			displayFractionDigits: 0,
			currencyDisplay: "code",
		});
		assert.ok(threeToZero.includes("2") && !threeToZero.includes("."), `Expected rounded 2 in "${threeToZero}"`);
		const negZeroSuppressed = formatCisMoneyBigInt(-400n, "RUB", {
			locale: "en-US",
			minorUnitDigits: 3,
			displayFractionDigits: 0,
			currencyDisplay: "code",
		});
		assert.ok(!negZeroSuppressed.includes("-") && !negZeroSuppressed.includes("\u2212"), `Negative zero suppressed: "${negZeroSuppressed}"`);
		const hugeThree = formatCisMoneyBigInt(90_071_992_547_409_125n, "RUB", {
			locale: "en-US",
			minorUnitDigits: 3,
			displayFractionDigits: 3,
			currencyDisplay: "code",
		});
		assert.ok(hugeThree.includes(".125"), `Huge 3-digit BigInt tail preserved: "${hugeThree}"`);

		// Parse major strings cleanly to BigInt
		assert.equal(parseMajorToCisMinorBigInt("150 000,50", "RUB"), 15_000_050n);
		assert.equal(parseMajorToCisMinorBigInt("-4200.75", "KGS"), -420_075n);
		assert.throws(() => parseMajorToCisMinorBigInt("12.345", "RUB"));

		// Unknown country safely falls back to RU
		assert.equal(getCisCountryFiscalProfile("XX").countryCode, "RU");
		assert.equal(CIS_COUNTRY_FISCAL_PROFILES.UZ.requiresIkpu, true);
		assert.equal(CIS_COUNTRY_FISCAL_PROFILES.KZ.requiresBinIin, true);
		assert.equal(CIS_COUNTRY_FISCAL_PROFILES.RU.supportsKnd1151156, true);
		assert.equal(CIS_COUNTRY_FISCAL_PROFILES.KZ.supportsKnd1151156, false);
	});

	it("resolves JSONB translations with BCP-47 prefix fallback and never returns empty/undefined", () => {
		const translations = {
			ru: "Имплантация зуба",
			kk: "Тіс имплантациясы",
			uz: "Tish implantatsiyasi",
			en: "Dental implantation",
		};
		assert.equal(
			resolveLocalizedJsonbText("Базовое", translations, "kk-KZ"),
			"Тіс имплантациясы",
		);
		assert.equal(
			resolveLocalizedJsonbText("Базовое", translations, "uz-Latn-UZ"),
			"Tish implantatsiyasi",
		);
		assert.equal(
			resolveLocalizedJsonbText("Базовое", translations, "de-DE", "ru"),
			"Имплантация зуба",
		);
		assert.equal(resolveLocalizedJsonbText("Базовое", {}, "fr-FR"), "Базовое");
	});
});

describe("W17 Shared i18n: Kazakhstan BIN/IIN Mod-11 (2-pass) & Uzbekistan 17-digit IKPU", () => {
	function makeValidKzId(first11: string): { id: string; pass: 1 | 2 } | null {
		const digits = [...first11].map((c) => Number(c));
		const w1 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
		const w2 = [3, 4, 5, 6, 7, 8, 9, 10, 11, 1, 2];
		let check = digits.reduce((acc, d, i) => acc + d * (w1[i] ?? 0), 0) % 11;
		let pass: 1 | 2 = 1;
		if (check === 10) {
			check = digits.reduce((acc, d, i) => acc + d * (w2[i] ?? 0), 0) % 11;
			pass = 2;
		}
		if (check === 10) return null;
		return { id: `${first11}${check}`, pass };
	}

	it("validates KZ BIN/IIN on pass 1, pass 2, rejects double-10 and mutated digits", () => {
		// Pass 1 BIN (5th digit = 4 -> legal entity BIN)
		const binCandidate = makeValidKzId("24054000123");
		assert.ok(binCandidate !== null);
		assert.equal(binCandidate.pass, 1);
		const binRes = validateKzBinIin(binCandidate.id);
		assert.equal(binRes.valid, true);
		assert.equal(binRes.kind, "bin");
		assert.equal(binRes.passUsed, 1);

		// Find a deterministic Pass 2 IIN (5th digit = 1, sum1 % 11 === 10, sum2 % 11 !== 10)
		let pass2Sample: { id: string; pass: 1 | 2 } | null = null;
		for (let n = 10000; n < 19999; n += 1) {
			const candidate = makeValidKzId(`900511${String(n).slice(0, 5)}`);
			if (candidate && candidate.pass === 2) {
				pass2Sample = candidate;
				break;
			}
		}
		assert.ok(pass2Sample !== null, "Must find a valid Pass 2 IIN sample");
		const pass2Res = validateKzBinIin(pass2Sample.id);
		assert.equal(pass2Res.valid, true);
		assert.equal(pass2Res.kind, "iin");
		assert.equal(pass2Res.passUsed, 2);

		// Mutate last check digit -> must FAIL
		const wrongLastDigit = (Number(pass2Sample.id[11]) + 1) % 10;
		const mutated = `${pass2Sample.id.slice(0, 11)}${wrongLastDigit}`;
		const mutatedRes = validateKzBinIin(mutated);
		assert.equal(mutatedRes.valid, false);
		assert.equal(mutatedRes.controlDigitExpected, Number(pass2Sample.id[11]));

		// Find a double-10 candidate (both pass 1 and pass 2 give 10 -> always invalid)
		let doubleTenPrefix: string | null = null;
		for (let n = 0; n < 50000; n += 1) {
			const prefix = `910511${String(n).padStart(5, "0")}`;
			if (makeValidKzId(prefix) === null) {
				doubleTenPrefix = prefix;
				break;
			}
		}
		assert.ok(doubleTenPrefix !== null, "Must locate a double-10 prefix");
		assert.equal(validateKzBinIin(`${doubleTenPrefix}0`).valid, false);

		// All zeros and wrong length rejected
		assert.equal(validateKzBinIin("000000000000").valid, false);
		assert.equal(validateKzBinIin("12345").valid, false);
		assert.equal(validateKzBinIin("12345678901A").valid, false);
	});

	it("validates 17-digit Uzbekistan IKPU (MXIK tasnif.soliq.uz) codes", () => {
		const validDentalIkpu = validateUzIkpu("08601001001000000");
		assert.equal(validDentalIkpu.valid, true);
		assert.equal(validDentalIkpu.groupCode, "086");
		assert.equal(validDentalIkpu.classCode, "01");
		assert.equal(validDentalIkpu.positionCode, "001");
		assert.equal(validDentalIkpu.isMedicalServiceGroup, true);

		assert.equal(validateUzIkpu("0860100100100000").valid, false); // 16 digits
		assert.equal(validateUzIkpu("086010010010000000").valid, false); // 18 digits
		assert.equal(validateUzIkpu("00000000000000000").valid, false); // all zeros
		assert.equal(validateUzIkpu("00001001001000000").valid, false); // group 000 invalid
		assert.equal(validateUzIkpu("0860100100100000X").valid, false); // non-digit
	});
});

describe("W17 & W09 Shared: RF KND 1151156 Code 1 (150k cap) vs Code 2 (unlimited) in BigInt", () => {
	it("classifies dental implantation, implant prosthetics, and bone grafting as Code 2 (unlimited) and therapy as Code 1", () => {
		const implant = resolveNdflDeductionCode({
			serviceName: "Установка дентального имплантата (хирургический этап)",
		});
		assert.equal(implant.code, "2");
		assert.equal(implant.isExpensiveTreatment, true);
		assert.equal(implant.annualLimitKopecks, null);

		const implantProsthetics = resolveNdflDeductionCode({
			serviceName: "Протезирование на имплантатах (циркониевая коронка на имплантат)",
		});
		assert.equal(implantProsthetics.code, "2");

		const boneGraft = resolveNdflDeductionCode({
			serviceName: "Костная пластика и открытый синус-лифтинг",
		});
		assert.equal(boneGraft.code, "2");

		const therapy = resolveNdflDeductionCode({
			serviceName: "Лечение кариеса дентина зуба 4.6",
			code804n: "A16.07.002",
		});
		assert.equal(therapy.code, "1");
		assert.equal(therapy.isExpensiveTreatment, false);
		assert.equal(therapy.annualLimitKopecks, NDFL_CODE1_ANNUAL_LIMIT_KOPECKS_2024_PLUS);

		// DB override from country_fiscal_codes wins over classifier
		const dbOverride = resolveNdflDeductionCode({
			fiscalTaxDeductionCode: "2",
			serviceName: "Сложная реконструкция",
		});
		assert.equal(dbOverride.code, "2");
		assert.equal(dbOverride.source, "country_fiscal_codes");
	});

	it("splits Code 1 (capped at 150 000 RUB) and Code 2 (uncapped) with refunds strictly in BigInt", () => {
		const split = calculateNdflDeductionSplitBigInt(
			[
				// 220 000 RUB standard therapy -> capped to 150 000 RUB after 20 000 refund (200k net -> 150k eligible)
				{ amountKopecks: 22_000_000n, deductionCode: "1" },
				{ amountKopecks: 2_000_000n, deductionCode: "1", isRefund: true },
				// 450 000 RUB implantation + bone grafting -> 100% eligible without cap!
				{ amountKopecks: 45_000_000n, deductionCode: "2" },
			],
			2026,
		);

		assert.equal(split.code1NetKopecks, 20_000_000n);
		assert.equal(split.code1LimitKopecks, 15_000_000n);
		assert.equal(split.code1EligibleKopecks, 15_000_000n);
		assert.equal(split.code2NetKopecks, 45_000_000n);
		assert.equal(split.code2EligibleKopecks, 45_000_000n);
		assert.equal(split.totalEligibleKopecks, 60_000_000n);
		// 13% of 600 000 RUB = 78 000 RUB = 7_800_000n kopecks
		assert.equal(split.estimatedRefund13Kopecks, 7_800_000n);
		// 15% of 600 000 RUB = 90 000 RUB = 9_000_000n kopecks
		assert.equal(split.estimatedRefund15Kopecks, 9_000_000n);
	});
});
