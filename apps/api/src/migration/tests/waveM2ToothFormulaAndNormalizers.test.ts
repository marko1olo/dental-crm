import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { stripRtfToText } from "../formats/rtfStripper.js";
import {
	convertToothFormula,
	detectTableToothNotation,
	normalizeToothCode,
	normalizeToothColumnWithDisambiguation,
} from "../valueNormalize.js";

describe("Wave M2 — Universal Dental Formula Converter & Disambiguation (D-10)", () => {
	it("disambiguates Universal 1..32 (#16 -> FDI 28) vs FDI (16 -> FDI 16) at table level", () => {
		// Universal table containing numbers outside FDI (1, 19, 29)
		const universalCol = ["1", "16", "19", "29", "32"];
		const universalDetected = detectTableToothNotation(universalCol);
		assert.equal(universalDetected.notation, "universal_1_32");

		const convertedUniversal = normalizeToothColumnWithDisambiguation(universalCol);
		assert.equal(convertedUniversal.notation, "universal_1_32");
		assert.deepEqual(
			convertedUniversal.results.map((r) => r.value),
			["18", "28", "36", "45", "48"],
		);
		assert.equal(normalizeToothCode("16", "universal_1_32").value, "28");

		// Deciduous Universal A..T
		const deciduousCol = ["A", "E", "F", "J", "K", "T"];
		const deciduousRes = normalizeToothColumnWithDisambiguation(deciduousCol);
		assert.equal(deciduousRes.notation, "universal_1_32");
		assert.deepEqual(
			deciduousRes.results.map((r) => r.value),
			["55", "51", "61", "65", "75", "85"],
		);

		// Genuine FDI table must keep 16 as FDI 16
		const fdiCol = ["11", "16", "26", "36", "46"];
		const fdiDetected = detectTableToothNotation(fdiCol);
		assert.equal(fdiDetected.notation, "fdi");
		const convertedFdi = normalizeToothColumnWithDisambiguation(fdiCol);
		assert.deepEqual(
			convertedFdi.results.map((r) => r.value),
			["11", "16", "26", "36", "46"],
		);
		assert.equal(normalizeToothCode("16", "fdi").value, "16");
	});

	it("converts Palmer/Zsigmondy glyphs, +/- prefixes, and deciduous Roman numerals", () => {
		const samples = ["6┘", "└6", "6┐", "┌6", "UR4", "UL II", "+6", "6+"];
		const res = normalizeToothColumnWithDisambiguation(samples);
		assert.equal(res.notation, "palmer");
		assert.deepEqual(
			res.results.map((r) => r.value),
			["16", "26", "46", "36", "14", "62", "26", "16"],
		);
	});

	it("handles DentalPRO 100/101/102 and StomX JU/JL/C arch markers without expanding 32 fake teeth", () => {
		const dpAll = convertToothFormula("100", {
			notation: "dentalpro_fdi_jaws",
			rawStateToken: "П",
		});
		assert.equal(dpAll.records.length, 0);
		assert.equal(dpAll.archScopes[0]?.scope, "all_teeth");

		const dpUpper = convertToothFormula("101", { notation: "dentalpro_fdi_jaws" });
		const dpLower = convertToothFormula("102", { notation: "dentalpro_fdi_jaws" });
		assert.equal(dpUpper.archScopes[0]?.scope, "upper_jaw");
		assert.equal(dpLower.archScopes[0]?.scope, "lower_jaw");

		const stomxUpper = convertToothFormula("JU", { notation: "stomx_id_catalog" });
		const stomxLower = convertToothFormula("JL", { notation: "stomx_id_catalog" });
		const stomxOral = convertToothFormula("C", { notation: "stomx_id_catalog" });
		assert.equal(stomxUpper.archScopes[0]?.scope, "upper_jaw");
		assert.equal(stomxLower.archScopes[0]?.scope, "lower_jaw");
		assert.equal(stomxOral.archScopes[0]?.scope, "all_teeth");

		// StomX defect_id catalog mapping
		const stomxDefect = convertToothFormula("36", {
			notation: "stomx_id_catalog",
			rawStateToken: "9", // implant_crown
			rawSurfaceToken: "MODBL",
		});
		assert.equal(stomxDefect.records[0]?.toothFdi, "36");
		assert.equal(stomxDefect.records[0]?.state, "Crown");
		assert.equal(stomxDefect.records[0]?.detailedCondition, "implant_crown");
		assert.deepEqual(stomxDefect.records[0]?.surfaceKeys, ["M", "O", "D", "V", "L"]);
	});

	it("parses compact Russian/Latin clinical formulas (C/P/Pt/R/П/К/О/ИМ/В/ВК) and MODBL surfaces", () => {
		const formula = "18-О 17-П 16-C(MO) 26-P(MOD) 36-Pt 46-ИМ 11-ВК 21-В";
		const res = convertToothFormula(formula);
		assert.equal(res.detectedNotation, "ru_letter_formula");
		assert.equal(res.records.length, 8);

		const byTooth = new Map(res.records.map((r) => [r.toothFdi, r]));
		assert.equal(byTooth.get("18")?.state, "Missing");
		assert.equal(byTooth.get("17")?.state, "Filled");
		assert.equal(byTooth.get("16")?.state, "Caries");
		assert.deepEqual(byTooth.get("16")?.surfaceKeys, ["M", "O"]);
		assert.deepEqual(byTooth.get("16")?.surfaces, ["mesial", "occlusal"]);
		assert.equal(byTooth.get("26")?.state, "Pulpitis");
		assert.deepEqual(byTooth.get("26")?.surfaceKeys, ["M", "O", "D"]);
		assert.equal(byTooth.get("36")?.state, "Periodontitis");
		assert.equal(byTooth.get("46")?.state, "Implant");
		assert.equal(byTooth.get("11")?.state, "Root");
		assert.equal(byTooth.get("11")?.detailedCondition, "stump_inlay");
		assert.equal(byTooth.get("21")?.state, "Filled");
		assert.equal(byTooth.get("21")?.detailedCondition, "inlay");
	});

	it("extracts teeth from YCLIENTS free-text notes and decodes CP1251 RTF BLOBs", () => {
		const yclientsNote = "Кариес 16 зуба МО, установка пломбы";
		const extracted = convertToothFormula(yclientsNote, {
			notation: "free_text_extract",
		});
		assert.equal(extracted.records.length, 1);
		assert.equal(extracted.records[0]?.toothFdi, "16");
		assert.equal(extracted.records[0]?.state, "Caries");
		assert.equal(extracted.records[0]?.confidence, 0.7);
		assert.deepEqual(extracted.records[0]?.surfaceKeys, ["M", "O"]);

		const rtfBlob =
			"{\\rtf1\\ansi\\ansicpg1251{\\fonttbl{\\f0 Arial;}}\\f0 \\'ca\\'e0\\'f0\\'e8\\'e5\\'f1 2.6 \\par \\'ef\\'eb\\'ee\\'ec\\'e1\\'e0}";
		const decoded = stripRtfToText(rtfBlob);
		assert.ok(decoded.toLowerCase().includes("кариес 2.6"));
		assert.ok(decoded.toLowerCase().includes("пломба"));
	});
});
