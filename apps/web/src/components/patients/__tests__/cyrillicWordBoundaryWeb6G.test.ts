import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseSafetyProfileFromText } from "../safetyMath.js";
import { extractPriceFromLine } from "../../catalog/pricelist/servicePricelist/unstructuredPriceLineExtractor.js";
import { parseTeethInput } from "../../schedule/appointmentCard/nameFormatters.js";
import { migrationHumanTextReplacements } from "../../settings/helpers/migrationHumanTextReplacements.js";
import { extractFdiToothFromText } from "../../visit/clinicalCatalog/clinicalProtocolsPatches.js";
import { splitIntoClinicalClauses } from "../../voice/clinicalCommands/registry/splitIntoClinicalClauses.js";
import { sanitizeClinicalEvidenceItemTitle } from "../../../features/medlegal/medlegalCopyHelpers.js";
import { normalizeMessengerOverviewChannel } from "../../../features/revenue-autopilot/revenueAutopilotContracts.js";
import { splitSingleParagraphAnamnesis } from "../../../lib/protocols/protocolMerge.js";
import { parsePriceDictationLocal } from "../../../lib/smartPriceParser.js";
import { extractPerioVoiceMeasurements } from "../../../services/voice/dentalGrammar/grammarModules/perioGrammar.js";
import { splitSpeechClauses } from "../../../services/voice/dentalGrammar/grammarModules/speechClausesParser.js";

describe("Cyrillic Unicode word boundaries — apps/web (6G)", () => {
	it("somaticTextParser: выделяет фразу аллергии и не теряет кастомные аллергены", () => {
		const profile = parseSafetyProfileFromText("Аллергия на хлоргексидин. Гипертония");
		assert.equal(profile.customAllergyNotes, "хлоргексидин");
		assert.equal(profile.customChronicNotes, "Гипертония");
		assert.equal(profile.hasHypertension, true);

		const neg = parseSafetyProfileFromText("Аллергийный ринит в прошлом, жалоб нет");
		assert.equal(neg.customAllergyNotes, undefined);
	});

	it("unstructuredPriceLineExtractor: ловит цену с ₽/руб/р в середине строки", () => {
		assert.equal(extractPriceFromLine("Кариес 3500 ₽ за зуб").priceRub, 3500);
		assert.equal(extractPriceFromLine("Кариес 4200 руб за зуб").priceRub, 4200);
		assert.equal(extractPriceFromLine("Кариес 1800 р за зуб").priceRub, 1800);
		assert.equal(extractPriceFromLine("Услуга 15 раз повторить").priceRub, 0);
	});

	it("nameFormatters & clinicalProtocolsPatches: зубы с кириллическими границами", () => {
		assert.deepEqual(parseTeethInput("зубы 24 25"), ["24", "25"]);
		assert.deepEqual(parseTeethInput("зуб 16, FDI 36"), ["16", "36"]);
		assert.equal(extractFdiToothFromText("кариес 36 зуб"), 36);
		assert.equal(extractFdiToothFromText("кариес 116 зуб"), null);
	});

	it("migrationHumanTextReplacements, medlegalCopyHelpers & revenueAutopilotContracts", () => {
		const uidSeries = migrationHumanTextReplacements.find(([re]) => re.source.includes("UID серии"));
		assert.ok(uidSeries);
		assert.equal("UID серии 123".replace(uidSeries[0], uidSeries[1]), "код серии 123");
		assert.equal("UID серииный 123".replace(uidSeries[0], uidSeries[1]), "UID серииный 123");

		assert.equal(sanitizeClinicalEvidenceItemTitle("Подпись ПЭП и ПДн"), "Подпись электронной подписи и персональных данных");
		assert.equal(sanitizeClinicalEvidenceItemTitle("ПЭПы"), "ПЭПы");

		const ch = normalizeMessengerOverviewChannel({
			id: "tg_bot",
			channel: "telegram",
			status: "configured",
			details: "Нужны токены бота",
		});
		assert.equal(ch.subtitle, "Нужны ключ доступа бота");
		const negCh = normalizeMessengerOverviewChannel({
			id: "tg_bot",
			channel: "telegram",
			status: "configured",
			details: "микротокен",
		});
		assert.equal(negCh.subtitle, "микротокен");
	});

	it("splitIntoClinicalClauses & speechClausesParser: режут по 'затем'/'далее', не ломая 'затемнение'", () => {
		assert.deepEqual(splitIntoClinicalClauses("Кариес 16 затем пульпит 36"), ["Кариес 16", "пульпит 36"]);
		assert.deepEqual(splitIntoClinicalClauses("На снимке затемнение корня"), ["На снимке затемнение корня"]);
		assert.deepEqual(splitSpeechClauses("Кариес 16 далее пломба"), ["Кариес 16", "пломба"]);
	});

	it("protocolMerge: распознаёт односложный анамнез со словоформами", () => {
		assert.deepEqual(splitSingleParagraphAnamnesis("Хронический гастрит"), { complaint: "", anamnesis: "Хронический гастрит" });
		assert.deepEqual(splitSingleParagraphAnamnesis("Аллергия на латекс"), { complaint: "", anamnesis: "Аллергия на латекс" });
		assert.deepEqual(splitSingleParagraphAnamnesis("Нездоровый блеск эмали"), { complaint: "Нездоровый блеск эмали", anamnesis: "" });
	});

	it("smartPriceParser & perioGrammar: кириллические единицы и степень подвижности", () => {
		assert.equal(parsePriceDictationLocal("осмотр 5 тр").price, 5000);
		assert.equal(parsePriceDictationLocal("гигиена 3500 р").price, 3500);
		assert.equal(parsePriceDictationLocal("осмотр 5 три").price, null);

		const perio = extractPerioVoiceMeasurements("зуб 36 подвижность ст 2");
		assert.equal(perio.length, 1);
		assert.equal(perio[0]?.mobility, 2);
		const perioNeg = extractPerioVoiceMeasurements("зуб 36 подвижность старая");
		assert.equal(perioNeg[0]?.mobility, undefined);
	});
});
