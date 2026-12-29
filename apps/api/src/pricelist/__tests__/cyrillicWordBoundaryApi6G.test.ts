import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { categoryRules, detectToothScope, materialRules } from "../analyzer/categoryClassifiers.js";
import { blankNotMoney, documentEditionPatterns, notMoneyPatterns } from "../analyzer/textNormalizers.js";
import { stripPriceFromTitle } from "../analyzer/priceScanner.js";
import { cleanDicomName } from "../../routes/imaging/fioBinding/translitUtils.js";
import { extractLinesFromPriceList, extractPriceAndTitleFromLine } from "../../services/ai/pricelistIngest/documentTabularParser.js";
import { DIAGNOSTIC_STATUTORY_REGISTRY } from "../../services/ai/pricelistIngest/matcherModules/registry/diagnosticRegistry.js";
import { IMPLANT_STATUTORY_REGISTRY } from "../../services/ai/pricelistIngest/matcherModules/registry/implantRegistry.js";
import { ORTHOPEDIC_STATUTORY_REGISTRY } from "../../services/ai/pricelistIngest/matcherModules/registry/orthopedicRegistry.js";
import { sanitizePhoneValue } from "../../services/imports/dirtyDataFieldSanitizers.js";

describe("Cyrillic Unicode word boundaries — apps/api (6G)", () => {
	it("categoryClassifiers: КТ/КЛКТ/АКТ/СИЦ/зуб без ложных срабатываний на подстроки", () => {
		const imagingCat = categoryRules.find((r) => r.value === "imaging");
		const docCat = categoryRules.find((r) => r.value === "documents");
		const gicMat = materialRules.find((r) => r.value === "glass_ionomer");
		assert.ok(imagingCat && docCat && gicMat);

		assert.equal(imagingCat.patterns.some((re) => re.test("КТ челюсти")), true);
		assert.equal(imagingCat.patterns.some((re) => re.test("КЛКТ двух челюстей")), true);
		assert.equal(imagingCat.patterns.some((re) => re.test("Акт выполненных работ")), false);
		assert.equal(imagingCat.patterns.some((re) => re.test("Контактный пункт")), false);
		assert.equal(docCat.patterns.some((re) => re.test("Акт сверки")), true);
		assert.equal(docCat.patterns.some((re) => re.test("Контакт")), false);
		assert.equal(gicMat.patterns.some((re) => re.test("Пломба СИЦ")), true);
		assert.equal(gicMat.patterns.some((re) => re.test("СИЦа")), false);

		assert.equal(detectToothScope("удаление зуб 36"), "36");
		assert.equal(detectToothScope("код 36а"), null);
	});

	it("textNormalizers: кириллические и B01/B04 коды услуг без lastIndex-дрейфа и 'изменения от'", () => {
		const codeRe = notMoneyPatterns[0];
		assert.ok(codeRe);
		assert.equal(codeRe.global, false);
		assert.equal(codeRe.test("А16.07.001"), true);
		assert.equal(codeRe.test("А16.07.001"), true);
		assert.equal(codeRe.test("B01.065.001"), true);
		assert.equal(codeRe.test("B04.065.001"), true);
		assert.equal(codeRe.test("A16.07.006.004"), true);
		assert.equal(codeRe.test("Z99.99.999"), false);
		assert.equal(codeRe.test("K02.1"), false);
		assert.equal(codeRe.test("12.34.567"), false);
		assert.equal(blankNotMoney("A16.07.002 B01.065.001 3500").trim(), "3500");
		assert.equal(stripPriceFromTitle("B01.065.001 Осмотр 12.34.567", null), "Осмотр 12.34.567");
		assert.equal(documentEditionPatterns.some((re) => re.test("изменения от 01.01.2025")), true);
		assert.equal(documentEditionPatterns.some((re) => re.test("изменение отзыва")), false);
	});

	it("translitUtils: удаляет кириллический префикс 'Пациент ', не ломая фамилию 'Пациентов'", () => {
		assert.equal(cleanDicomName("Пациент Иванов Иван"), "Иванов Иван");
		assert.equal(cleanDicomName("Пациентов Иван"), "Пациентов Иван");
	});

	it("documentTabularParser: отсекает заголовки с годом и распознаёт 'р' на конце строки", () => {
		assert.deepEqual(extractLinesFromPriceList("Прайс-лист 2025 года"), []);
		assert.equal(extractPriceAndTitleFromLine("Осмотр 1500 р").priceKopecks, 150_000);
		assert.equal(extractPriceAndTitleFromLine("Осмотр 1500 ра").priceKopecks, 0);
	});

	it("pricelistIngest registries: ОПТГ/КЛКТ/КТ/ФДМ/МК матчатся по Unicode-границе", () => {
		const optg = DIAGNOSTIC_STATUTORY_REGISTRY.find((r) => r.code === "A06.07.004");
		const cbct = DIAGNOSTIC_STATUTORY_REGISTRY.find((r) => r.code === "A06.07.013");
		const fdm = IMPLANT_STATUTORY_REGISTRY.find((r) => r.code === "A16.07.054.005");
		const mk = ORTHOPEDIC_STATUTORY_REGISTRY.find((r) => r.code === "A16.07.004");
		assert.ok(optg && cbct && fdm && mk);

		assert.equal(optg.primaryKeywords.some((re) => re.test("Снимок ОПТГ")), true);
		assert.equal(optg.primaryKeywords.some((re) => re.test("ОПТГшка")), false);
		assert.equal(cbct.primaryKeywords.some((re) => re.test("КЛКТ")), true);
		assert.equal(cbct.primaryKeywords.some((re) => re.test("КТ нижней челюсти")), true);
		assert.equal(cbct.primaryKeywords.some((re) => re.test("АКТ челюсти")), false);
		assert.equal(fdm.primaryKeywords.some((re) => re.test("ФДМ на имплант")), true);
		assert.equal(fdm.primaryKeywords.some((re) => re.test("ФДМы")), false);
		assert.equal(mk.primaryKeywords.some((re) => re.test("Коронка МК")), true);
		assert.equal(mk.primaryKeywords.some((re) => re.test("МКа")), false);
		assert.equal(mk.primaryKeywords.some((re) => re.test("Мостовидный протез металлокерамический")), false);

		const veneer = ORTHOPEDIC_STATUTORY_REGISTRY.find((r) => r.code === "A16.07.003");
		const bridge = ORTHOPEDIC_STATUTORY_REGISTRY.find((r) => r.code === "A16.07.005");
		assert.ok(veneer && bridge);
		assert.equal(veneer.primaryKeywords.some((re) => re.test("Керамический винир E.max")), true);
		assert.equal(veneer.primaryKeywords.some((re) => re.test("Керамическая вкладка")), true);
		assert.equal(bridge.primaryKeywords.some((re) => re.test("Мостовидный протез металлокерамический")), true);
		assert.equal(bridge.primaryKeywords.some((re) => re.test("Керамический винир E.max")), false);
	});

	it("dirtyDataFieldSanitizers: разделяет два телефона словом 'или'", () => {
		const parsed = sanitizePhoneValue("+79991112233 или +79994445566");
		assert.equal(parsed.primaryPhone, "+79991112233");
		assert.equal(parsed.secondaryPhone, "+79994445566");
	});
});
