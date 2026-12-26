import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
	findAnestheticByDrugKey,
	findAnestheticsByClinicalId,
	generateMdlpSchema10560Payload,
	isValidGtinChecksum,
	parseMdlpDataMatrix,
	recognizeDentalMedication,
} from "../mdlp/index.js";

describe("MDLP / Chestny Znak Suite (packages/shared/src/tests/mdlp.test.ts)", () => {
	test("1.1 GTIN Modulo 10 checksum verification", () => {
		assert.strictEqual(isValidGtinChecksum("03664798000016"), true);
		assert.strictEqual(isValidGtinChecksum("03664798000023"), true);
		assert.strictEqual(isValidGtinChecksum("03400930000014"), true);
		assert.strictEqual(isValidGtinChecksum("03400930000038"), true);
		assert.strictEqual(isValidGtinChecksum("04046719000012"), true);
		assert.strictEqual(isValidGtinChecksum("03664798000019"), false);
	});

	test("1.2 Dental Anesthetics Catalog recognition", () => {
		assert.strictEqual(
			recognizeDentalMedication("03664798000016")?.tradeName,
			"Ультракаин® Д-С форте",
		);
		assert.strictEqual(
			recognizeDentalMedication("03400930000014")?.tradeName,
			"Септанест с адреналином 1:100 000",
		);
		assert.strictEqual(
			recognizeDentalMedication("03400930000038")?.tradeName,
			"Скандонест 3% без вазоконстриктора",
		);
		assert.strictEqual(
			recognizeDentalMedication("04046719000012")?.tradeName,
			"Убистезин",
		);
		assert.strictEqual(
			recognizeDentalMedication("04607008360035")?.tradeName,
			"Артикаин Бинергия с адреналином",
		);
		assert.strictEqual(
			recognizeDentalMedication("08470001234567")?.tradeName,
			"Артикаин ИНИБСА (Артикаин 4% с эпинефрином)",
		);
	});

	test("1.3 GS1 DataMatrix parser with \\x1d and <GS> separators", () => {
		const raw =
			"0103664798000016211A2B3C4D5E6F7<GS>17280531<GS>10LOT2026<GS>91ABCD<GS>92SIG1234567890abcdefghijklmnopqrstuvwxyz1234";
		const parsed = parseMdlpDataMatrix(raw);

		assert.strictEqual(parsed.isValid, true);
		assert.strictEqual(parsed.gtin, "03664798000016");
		assert.strictEqual(parsed.serialNumber, "1A2B3C4D5E6F7");
		assert.strictEqual(parsed.expirationDate, "2028-05-31");
		assert.strictEqual(parsed.series, "LOT2026");
		assert.strictEqual(parsed.recognizedDrug?.id, "ultracain-ds-forte");
	});

	test("1.4 Schema 10560 XML Document Generation", () => {
		const doc = generateMdlpSchema10560Payload({
			subjectId: "00000000123456",
			docNum: "DOC-804N",
			docDate: "2026-08-25",
			items: [
				{
					sgtin: "036647980000161A2B3C4D5E6F7",
					gtin: "03664798000016",
					serialNumber: "1A2B3C4D5E6F7",
					costRub: 450,
				},
			],
		});

		assert.strictEqual(doc.actionId, 10560);
		assert(doc.xmlContent.includes('<withdrawal action_id="10560">'));
		assert(doc.xmlContent.includes("<sgtin>036647980000161A2B3C4D5E6F7</sgtin>"));
		assert(doc.xmlContent.includes("<cost>450.00</cost>"));
	});

	test("1.5 Lookup in statutory MDLP catalog by clinical ID and drug key", () => {
		// Look up by clinical drug ID
		const articaine100kMatches = findAnestheticsByClinicalId("articaine_4_epi_100k");
		assert.ok(articaine100kMatches.length >= 3);
		assert.ok(articaine100kMatches.some((d) => d.id === "ultracain-ds-forte"));
		assert.ok(articaine100kMatches.some((d) => d.id === "septanest-1-100000"));
		assert.ok(articaine100kMatches.some((d) => d.id === "ubistesin-forte"));

		// Look up by drug key
		const foundByKey = findAnestheticByDrugKey("septanest_100");
		assert.ok(foundByKey);
		assert.strictEqual(foundByKey.id, "septanest-1-100000");
	});

	test("1.6 Recognition of Russian registered Lidocaine and Bupivacaine carpules", () => {
		const lidoPlain = recognizeDentalMedication("04601234567800");
		assert.ok(lidoPlain);
		assert.strictEqual(lidoPlain.id, "lidocaine-2-plain");
		assert.strictEqual(lidoPlain.clinicalDrugId, "lidocaine_2_plain");

		const marcaine = recognizeDentalMedication("07321420000018");
		assert.ok(marcaine);
		assert.strictEqual(marcaine.id, "marcaine-adrenaline");
		assert.strictEqual(marcaine.clinicalDrugId, "bupivacaine_05_epi_200k");
	});
});
