/**
 * packages/shared/src/tests/order804nRegistryDecomposition.test.ts
 * Rigorous test suite for decomposed Order 804n Registry (6G Live SUT).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
	ORDER_804N_CODE_RE,
	ORDER_804N_CODE_REGEX,
	ORDER_804N_STATUTORY_REGISTRY,
	createOrder804nCodeRegex,
	findOrder804nCode,
	normalize804nCode,
	isOrder804nCode,
	validate804nCode,
	find804nEntryByCode,
	get804nEntriesByCategory,
	get804nEntriesBySpecialty,
	search804nRegistry,
	get804nCategorySummaries,
	stemCyrillicWord,
	tokenizeAndStem,
	THERAPEUTIC_AND_DIAGNOSTIC_804N_CATALOG,
	THERAPEUTIC_AND_DIAGNOSTIC_BASE_CATALOG,
	PEDIATRIC_804N_CATALOG,
	RADIOLOGY_804N_CATALOG,
	SURGICAL_804N_CATALOG,
	ORTHO_AND_PROSTHETIC_804N_CATALOG,
	SURGICAL_AND_ORTHO_804N_CATALOG,
} from "../pricelist/order804n/index.js";

import {
	ORDER_804N_STATUTORY_REGISTRY as FACADE_REGISTRY,
} from "../pricelist/order804nRegistry.js";
import { matchOrder804nNomenclature } from "../pricelist/matcher804n.js";

describe("Minzdrav Order 804n Statutory Registry Decomposition Suite (6G Live SUT)", () => {
	it("1. Behavioral Conservation: exact count and identity between facade and registry", () => {
		assert.equal(ORDER_804N_STATUTORY_REGISTRY.length, 78, "Registry must contain statutory services");
		assert.equal(FACADE_REGISTRY.length, 78, "Facade must export statutory services");
		assert.deepEqual(FACADE_REGISTRY, ORDER_804N_STATUTORY_REGISTRY, "Facade and decomposed registry must be 100% identical");
		const allCodes = ORDER_804N_STATUTORY_REGISTRY.map((s) => s.code);
		const duplicateCodes = allCodes.filter((code, idx) => allCodes.indexOf(code) !== idx);
		assert.deepEqual(duplicateCodes, [], `Global duplicate Order 804n codes forbidden: ${duplicateCodes.join(", ")}`);
		assert.equal(new Set(allCodes).size, ORDER_804N_STATUTORY_REGISTRY.length, "All statutory registry codes must be globally unique");
		assert.equal(
			new Set(RADIOLOGY_804N_CATALOG.map((s) => s.code)).size,
			RADIOLOGY_804N_CATALOG.length,
			"Radiology catalog must not contain duplicate statutory codes",
		);
		assert.ok(ORDER_804N_STATUTORY_REGISTRY.some((s) => s.code === "A16.07.019" && /пародонт/i.test(s.title)), "A16.07.019 must map to periodontal splinting");
		assert.ok(ORDER_804N_STATUTORY_REGISTRY.some((s) => s.code === "A15.07.001" && /иммобилизацион/i.test(s.title)), "A15.07.001 must map to trauma immobilization splint");
		assert.ok(ORDER_804N_STATUTORY_REGISTRY.some((s) => s.code === "A16.07.097" && /Наложение шва/i.test(s.title)), "A16.07.097 must map to mucosal suturing");
		assert.ok(ORDER_804N_STATUTORY_REGISTRY.some((s) => s.code === "A16.30.069" && /Снятие послеоперационных швов/i.test(s.title)), "A16.30.069 must map to suture removal");
		assert.ok(ORDER_804N_STATUTORY_REGISTRY.some((s) => s.code === "A16.07.046" && /держател.*мест/i.test(s.title)), "A16.07.046 must map to fixed orthodontic space maintainer");
		assert.ok(ORDER_804N_STATUTORY_REGISTRY.some((s) => s.code === "A23.07.003" && /ретейнер/i.test(s.title)), "A23.07.003 must map to retainer fitting and placement");
		assert.ok(ORDER_804N_STATUTORY_REGISTRY.some((s) => s.code === "A06.07.004" && /Ортопантомография/i.test(s.title)), "Must map A06.07.004 to OPTG");
		assert.ok(ORDER_804N_STATUTORY_REGISTRY.some((s) => s.code === "A06.07.007" && /прикус/i.test(s.title)), "Must map A06.07.007 to bite-wing");
		assert.ok(ORDER_804N_STATUTORY_REGISTRY.some((s) => s.code === "A06.07.010" && /челюстно-лицевой/i.test(s.title) && !/ОПТГ/i.test(s.title)), "Must map A06.07.010 to maxillofacial RVG, not OPTG");
		assert.ok(ORDER_804N_STATUTORY_REGISTRY.some((s) => s.code === "A06.07.012" && /Радиовизиография/i.test(s.title)), "Must include A06.07.012 digital RVG");
		assert.ok(ORDER_804N_STATUTORY_REGISTRY.some((s) => s.code === "A06.07.013" && /Компьютерная томография/i.test(s.title)), "Must map A06.07.013 to CBCT");
		assert.ok(ORDER_804N_STATUTORY_REGISTRY.some((s) => s.code === "A16.07.039"), "Must include A16.07.039 closed curettage");
		assert.ok(ORDER_804N_STATUTORY_REGISTRY.some((s) => s.code === "A11.07.010"), "Must include A11.07.010 pocket medication");
		assert.equal(ORDER_804N_STATUTORY_REGISTRY.some((s) => s.code === "A16.07.018"), false, "Must not include bogus A16.07.018 curettage duplicate");
		assert.equal(ORDER_804N_STATUTORY_REGISTRY.some((s) => s.code === "A16.07.027"), false, "Must not map A16.07.027 osteotomy as pocket medication");
		assert.equal(ORDER_804N_STATUTORY_REGISTRY.some((s) => s.code === "A16.07.091"), false, "Must not map A16.07.091 temp filling removal as Ca(OH)2");
		assert.equal(ORDER_804N_STATUTORY_REGISTRY.some((s) => s.code === "A16.07.030.003"), true, "Must map Ca(OH)2 temp medication to A16.07.030.003");
		assert.equal(matchOrder804nNomenclature("Гемисекция зуба 36").code804n, "A16.07.059", "Hemisection must match A16.07.059, not complex extraction A16.07.001.003");
		assert.equal(matchOrder804nNomenclature("Ультразвуковой скейлинг").code804n, "A22.07.002", "Ultrasonic scaling must match A22.07.002");
		assert.equal(matchOrder804nNomenclature("Ультразвуковое удаление зубных отложений").code804n, "A22.07.002", "Ultrasonic calculus removal must match A22.07.002");
		assert.equal(matchOrder804nNomenclature("Ультразвуковое удаление наддесневых и поддесневых зубных отложений").code804n, "A22.07.002", "Full ultrasonic calculus removal must match A22.07.002");
		assert.equal(matchOrder804nNomenclature("Удаление зубных отложений ультразвуком").code804n, "A22.07.002", "Reversed word order ultrasonic calculus removal must match A22.07.002");
		assert.equal(matchOrder804nNomenclature("Удаление зубного камня ультразвуком").code804n, "A22.07.002", "Ultrasonic tartar removal must match A22.07.002");
		assert.equal(matchOrder804nNomenclature("Удаление зубных отложений ручным методом кюретами").code804n, "A16.07.020", "Manual calculus removal must match A16.07.020");
		assert.equal(matchOrder804nNomenclature("Удаление наддесневых зубных отложений").code804n, "A16.07.020", "Generic supragingival calculus removal must match A16.07.020");
		assert.equal(/ультразвук/i.test(find804nEntryByCode("A16.07.020")?.title ?? ""), false, "A16.07.020 title must not claim ultrasonic method");
		// Official Order 804n (zdravmedinform.ru): A16.07.003 = inlays/veneers/half-crown, A16.07.005 = fixed bridges
		assert.ok(ORDER_804N_STATUTORY_REGISTRY.some((s) => s.code === "A16.07.003" && /винир/i.test(s.title) && /вкладк/i.test(s.title)), "A16.07.003 must map to inlays/veneers/half-crown");
		assert.ok(ORDER_804N_STATUTORY_REGISTRY.some((s) => s.code === "A16.07.005" && /мостовидн/i.test(s.title)), "A16.07.005 must map to fixed bridge prostheses");
		assert.equal(find804nEntryByCode("A16.07.005.003")?.code, "A16.07.005.003", "Pontic subcode .005.003 must resolve before base .005");
		assert.equal(find804nEntryByCode("A16.07.005.004")?.code, "A16.07.005.004", "Pontic subcode .005.004 must resolve before base .005");
		assert.equal(matchOrder804nNomenclature("Керамический винир E.max").code804n, "A16.07.003");
		assert.equal(matchOrder804nNomenclature("Керамическая вкладка inlay").code804n, "A16.07.003");
		assert.equal(matchOrder804nNomenclature("Мостовидный протез металлокерамический").code804n, "A16.07.005");
		assert.equal(matchOrder804nNomenclature("Мостовидный протез из диоксида циркония").code804n, "A16.07.005");
		assert.equal(matchOrder804nNomenclature("Фасетка МК в мостовидном протезе").code804n, "A16.07.005.003");
		assert.equal(matchOrder804nNomenclature("Промежуточная часть мостовидного протеза из диоксида циркония").code804n, "A16.07.005.004");
		assert.equal(matchOrder804nNomenclature("Опорная коронка в мостовидном протезе из циркония").code804n, "A16.07.004");
		// Official Order 804n (zdravmedinform.ru): B01.003.004.001 = местная, .002 = проводниковая, .004 = аппликационная, .005 = инфильтрационная
		assert.match(find804nEntryByCode("B01.003.004.005")?.title ?? "", /инфильтрац/i);
		assert.match(find804nEntryByCode("B01.003.004.002")?.title ?? "", /проводник/i);
		assert.match(find804nEntryByCode("B01.003.004.004")?.title ?? "", /аппликац/i);
		assert.equal(matchOrder804nNomenclature("Проводниковая анестезия").code804n, "B01.003.004.002");
		assert.equal(matchOrder804nNomenclature("Аппликационная анестезия").code804n, "B01.003.004.004");
		assert.equal(matchOrder804nNomenclature("Инфильтрационная анестезия").code804n, "B01.003.004.005");
		const localAnesMatch = matchOrder804nNomenclature("B01.003.004.001 Местная анестезия");
		assert.equal(localAnesMatch.code804n, "B01.003.004.001");
		assert.equal(localAnesMatch.category, "other");
	});

	it("2. Layer 1 Catalog Partitioning: exact subcatalog sizes and completeness", () => {
		assert.equal(THERAPEUTIC_AND_DIAGNOSTIC_BASE_CATALOG.length, 35, "Base therapeutic catalog has 35 items");
		assert.equal(PEDIATRIC_804N_CATALOG.length, 10, "Pediatric catalog has 10 items");
		assert.equal(THERAPEUTIC_AND_DIAGNOSTIC_804N_CATALOG.length, 45, "Combined therapeutic catalog has 45 items");

		assert.equal(SURGICAL_AND_ORTHO_804N_CATALOG.length, 33, "Combined surgical & ortho catalog has 33 items");
		assert.equal(
			SURGICAL_804N_CATALOG.length + ORTHO_AND_PROSTHETIC_804N_CATALOG.length,
			SURGICAL_AND_ORTHO_804N_CATALOG.length,
		);

		assert.equal(
			THERAPEUTIC_AND_DIAGNOSTIC_804N_CATALOG.length + SURGICAL_AND_ORTHO_804N_CATALOG.length,
			78,
			"Sum of modular catalogs must equal 78",
		);
	});

	it("3. Statutory Code Syntax & Cyrillic Normalization", () => {
		assert.equal(normalize804nCode("а16.07.002"), "A16.07.002");
		assert.equal(normalize804nCode("в01.065.001"), "B01.065.001");
		assert.equal(normalize804nCode("  A16.07.054  "), "A16.07.054");

		assert.equal(ORDER_804N_CODE_RE, ORDER_804N_CODE_REGEX);
		assert.equal(ORDER_804N_CODE_RE.global, false, "SSOT regex must not carry global flag");

		for (const valid of [
			"A16.07.002",
			"A16.07.006.004",
			"B01.065.001",
			"B04.065.001",
			"B01.065.001.002",
			"А16.07.002",
			"В01.065.001",
		]) {
			assert.equal(ORDER_804N_CODE_RE.test(valid), true, `Expected valid: ${valid}`);
			assert.equal(ORDER_804N_CODE_RE.test(valid), true, `Expected idempotent repeat: ${valid}`);
			assert.equal(isOrder804nCode(valid), true, `isOrder804nCode valid: ${valid}`);
			assert.equal(findOrder804nCode(`Услуга ${valid} — тест`)?.normalizedCode, normalize804nCode(valid));
		}

		for (const invalid of [
			"Z99.99.999",
			"K02.1",
			"12.34.567",
			"INVALID_CODE",
			"A16.07",
			"A16.07.002.12",
		]) {
			assert.equal(ORDER_804N_CODE_RE.test(invalid), false, `Expected invalid: ${invalid}`);
			assert.equal(isOrder804nCode(invalid), false, `isOrder804nCode invalid: ${invalid}`);
			assert.equal(findOrder804nCode(invalid), null, `findOrder804nCode invalid: ${invalid}`);
		}

		const r1 = createOrder804nCodeRegex();
		const r2 = createOrder804nCodeRegex();
		assert.notEqual(r1, r2, "Factory must return independent RegExp instances");
		assert.equal(r1.global, false);
		assert.equal(r1.test("B01.065.001"), true);
		assert.equal(r1.test("B01.065.001"), true);

		const consultMatch = matchOrder804nNomenclature("B01.065.001 Приём врача-стоматолога");
		assert.equal(consultMatch.code804n, "B01.065.001");
		assert.equal(consultMatch.category, "consultation");
		assert.equal(consultMatch.confidenceKind, "exact_code");
	});

	it("4. Validation & Lookup by Code", () => {
		const val1 = validate804nCode("A16.07.002");
		assert.equal(val1.isValid, true);
		assert.equal(val1.entry?.title, "Восстановление зуба пломбой (лечение кариеса)");

		const valInvalid = validate804nCode("not-a-code");
		assert.equal(valInvalid.isValid, false);
		assert.ok(valInvalid.error?.includes("Недопустимый формат кода"));

		const found = find804nEntryByCode("A16.07.054");
		assert.ok(found);
		assert.equal(found?.title, "Внутрикостная дентальная имплантация");
		assert.equal(found?.category, "surgery");
		assert.equal(found?.defaultPriceRub, 35000);
	});

	it("5. Search Engine & Lexical Ranking", () => {
		const searchByCode = search804nRegistry("A16.07.002");
		assert.ok(searchByCode.length > 0);
		assert.equal(searchByCode[0]?.entry.code, "A16.07.002");
		assert.equal(searchByCode[0]?.matchType, "exact_code");

		const searchTherapy = search804nRegistry("Лечение кариеса пломбой световой");
		assert.ok(searchTherapy.length > 0);
		assert.equal(searchTherapy[0]?.entry.code, "A16.07.002");

		const searchCT = search804nRegistry("КЛКТ 3D снимок двух челюстей");
		assert.ok(searchCT.length > 0);
		assert.equal(searchCT[0]?.entry.code, "A06.07.013");

		const searchFiltered = search804nRegistry("осмотр", { categoryFilter: "consultation" });
		assert.ok(searchFiltered.length > 0);
		assert.ok(searchFiltered.every((r) => r.entry.category === "consultation"));
	});

	it("6. Lemmatization & Tokenization Helpers", () => {
		assert.equal(stemCyrillicWord("стоматологический"), "стоматолог");
		assert.equal(stemCyrillicWord("пломбирование"), "пломбир");
		const tokens = tokenizeAndStem("Лечение кариеса зуба 36 светоотверждаемым композитом");
		assert.ok(tokens.length >= 4);
		assert.ok(tokens.includes("леч"));
		assert.ok(tokens.includes("кариес"));
	});

	it("7. Category Summaries & Filtering", () => {
		const surgeries = get804nEntriesByCategory("surgery");
		assert.ok(surgeries.length >= 10);
		assert.ok(surgeries.every((s) => s.category === "surgery"));

		const summaries = get804nCategorySummaries();
		assert.ok(summaries.length > 0);
		const therapySum = summaries.find((s) => s.category === "therapy");
		assert.ok(therapySum);
		assert.ok((therapySum?.count ?? 0) >= 10);
		assert.ok((therapySum?.totalAveragePriceRub ?? 0) > 0);
	});

	it("8. Specialty Filtering & Empty/Invalid Input Guards", () => {
		const orthoEntries = get804nEntriesBySpecialty("orthodontist");
		assert.ok(orthoEntries.length > 0);
		assert.ok(
			orthoEntries.every(
				(entry) => entry.specialty === "orthodontist" || entry.specialty === "universal",
			),
		);

		assert.equal(normalize804nCode("   "), "");
		assert.equal(validate804nCode("").isValid, false);
		assert.equal(find804nEntryByCode("A99.99.999"), undefined);
		assert.deepEqual(search804nRegistry(""), []);
		assert.deepEqual(search804nRegistry("zzz_nonexistent_dental_xyz_12345"), []);
	});
});
