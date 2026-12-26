import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scrubMedLegalPiiForAi } from "../reclamationMedLegalHelpers.js";
import { sanitizeCephAdvisoryNote } from "../../aesthetic/cephCollageContracts.js";
import { sanitizeClinicalAiOutput } from "../../ai/clinicalTriageEngine.js";
import { postProcessDentalSpeech } from "../../ai/dentalSpeechPostProcessor.js";
import { populateOutpatientTemplateText } from "../../clinical/soap/templateInterpolator.js";
import { formatClinicalSpeechToDiaryEntry } from "../../clinical/stenographer/clinicalVoiceSpeechFormatter.js";
import { formatCanonicalRpLatin } from "../../documents/prescriptions/types.js";
import { matchDenteMarketingChannel } from "../../marketing/romiModules/romiAttributionModel.js";
import { matchOrder804nNomenclature } from "../../pricelist/matcher804n.js";
import { extractFromUnstructuredLine } from "../../pricelist/priceScannerUnstructured.js";
import { scanUnstructuredText } from "../../pricelist/priceScannerUnstructuredScan.js";
import { dentalTermPattern, spokenToothNumberMap } from "../../schemas/dentalSpeechNumbersSchemas.js";

describe("Cyrillic Unicode word boundaries — packages/shared (6G)", () => {
	it("reclamationMedLegalHelpers: маскирует ФИО (2 и 3 слова) и БИК, не ломая подстроки", () => {
		const res3 = scrubMedLegalPiiForAi("Заявил Иванов Иван Иванович, БИК 044525225");
		assert.equal(res3.scrubbedText.includes("Иванов Иван Иванович"), false);
		assert.ok(res3.scrubbedText.includes("[ПАЦИЕНТ]"));
		assert.ok(res3.scrubbedText.includes("[БИК_СКРЫТ]"));

		const res2 = scrubMedLegalPiiForAi("Осмотрена Мария Петровна на приёме");
		assert.equal(res2.scrubbedText.includes("Мария Петровна"), false);
		assert.ok(res2.scrubbedText.includes("[ПАЦИЕНТ]"));

		const neg = scrubMedLegalPiiForAi("Обычный АБИК 123456789 и Иван Ивановичу без маски");
		assert.ok(neg.scrubbedText.includes("АБИК 123456789"));
		assert.ok(neg.scrubbedText.includes("Иван Ивановичу"));
	});

	it("cephCollageContracts & clinicalTriageEngine: чистят диагноз и 804н по Unicode-границе", () => {
		assert.ok(sanitizeCephAdvisoryNote("Предварительный диагноз и назначить осмотр").includes("требует врачебной оценки"));
		assert.equal(sanitizeCephAdvisoryNote("Переназначить визит"), "Переназначить визит");

		assert.equal(sanitizeClinicalAiOutput("Услуга по 804н."), "Услуга по Прейскурант.");
		assert.equal(sanitizeClinicalAiOutput("Код 1804н и 804на"), "Код 1804н и 804на");
	});

	it("dentalSpeechPostProcessor: чинит разрыв в кириллическом МКБ-коде", () => {
		assert.equal(postProcessDentalSpeech("Код К04. 0 зафиксирован").text, "Код К04.0 зафиксирован");
		assert.equal(postProcessDentalSpeech("Код K04. 0 зафиксирован").text, "Код K04.0 зафиксирован");
		// "АК04. 0" still gets collapsed by the decimal-number rule (\d+\.\s+\d+),
		// while a trailing Cyrillic letter after digit ("К04. 0а") is rejected by Unicode boundary.
		assert.equal(postProcessDentalSpeech("Код К04. 0а").text, "Код К04. 0а");
	});

	it("templateInterpolator: подставляет номер зуба перед 'зуб' без захвата подслов", () => {
		assert.equal(populateOutpatientTemplateText("Осмотрен ___ зуб.", { toothNumber: 36 }), "Осмотрен 36 зуб.");
		assert.equal(populateOutpatientTemplateText("___ зубной ряд", { toothNumber: 36 }), "___ зубной ряд");
	});

	it("clinicalVoiceSpeechFormatter: удаляет слова-паразиты, сохраняя корни", () => {
		const cleaned = formatClinicalSpeechToDiaryEntry("Ну вот значит так сказать нужно осмотреть живот").formattedText;
		assert.equal(cleaned, "Нужно осмотреть живот.");
	});

	it("prescriptions/types: переводит '500 г' в '500 g', не ломая 'граммов'", () => {
		assert.equal(formatCanonicalRpLatin("Rp.: Amoxicillini 500 г."), "Rp.: Amoxicillini 500 g.");
		assert.equal(formatCanonicalRpLatin("Rp.: Sol. 500 граммов"), "Rp.: Sol. 500 граммов");
	});

	it("romiAttributionModel: определяет канал 'вк' отдельно, не путая с 'вкус'", () => {
		assert.equal(matchDenteMarketingChannel("пришёл из вк"), "vk");
		assert.equal(matchDenteMarketingChannel("хороший вкус"), "word_of_mouth");
	});

	it("pricelist matcher804n & priceScannerUnstructured*: кириллический код, цена и год", () => {
		assert.equal(matchOrder804nNomenclature("А16.07.002 Пломбирование").code804n, "A16.07.002");
		assert.equal(extractFromUnstructuredLine("Услуга цена 3500 ₽").priceResult.priceKopecks, 350_000);
		assert.equal(extractFromUnstructuredLine("Уценка 3500").priceResult.success, true);
		const scannedHeader = scanUnstructuredText("Прайс-лист 2025 года", []);
		assert.equal(scannedHeader.items.length, 0);
	});

	it("dentalSpeechNumbersSchemas: dentalTermPattern и spokenToothNumberMap работают на кириллице", () => {
		assert.equal(dentalTermPattern("шестнадцат(?:ый|ого)?").test("зуб шестнадцатый"), true);
		assert.equal(dentalTermPattern("шестнадцат(?:ый|ого)?").test("подшестнадцатый"), false);
		const tooth16 = spokenToothNumberMap.find(([, code]) => code === "16");
		assert.ok(tooth16);
		tooth16[0].lastIndex = 0;
		assert.equal(tooth16[0].test("один шесть"), true);
		tooth16[0].lastIndex = 0;
		assert.equal(tooth16[0].test("подшестнадцатый"), false);
	});
});
