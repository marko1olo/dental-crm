import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	CBCT_VLM_MIDLINE_MAX_X,
	CBCT_VLM_MIDLINE_MIN_X,
	evaluateCbctVlmSanity,
	expandEdentulousZoneFdi,
	parseVlmToothCode,
} from "../cbctVlmSanityGuard.js";

describe("cbctVlmSanityGuard — EXP-01..08 deterministic sanity checks", () => {
	describe("(a) present ∩ edentulousZones contradiction detector", () => {
		it("catches EXP-02: tooth 36 present inside edentulous zone '35-37'", () => {
			const report = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				teeth: [
					{ fdiCode: 36, presenceStatus: "present", xNorm: 680, yNorm: 620, panelId: "TL_STD_16MM" },
					{ fdiCode: 38, presenceStatus: "impacted", xNorm: 780, yNorm: 640 },
				],
				edentulousZones: ["35-37"],
			});
			assert.equal(report.ok, false);
			assert.equal(report.needsReview, true);
			assert.ok(report.flags.includes("CONTRADICTION_NEEDS_REVIEW"));
			assert.deepEqual(report.contradictions, [
				{ numericFdi: 36, rawLabel: "36", source: "teeth", zoneLabel: "35-37" },
			]);
		});

		it("catches EXP-08: tooth 46 in both edentulousZones and restoredTeeth even when selfCheckNoContradictions is true", () => {
			const report = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				selfCheckNoContradictions: true,
				teeth: [
					{ fdiCode: 46, presenceStatus: "missing", xNorm: 320, yNorm: 620 },
				],
				restoredTeeth: [46],
				edentulousZones: ["46"],
			});
			assert.equal(report.ok, false);
			assert.equal(report.selfCheckOverridden, true);
			assert.ok(report.flags.includes("CONTRADICTION_NEEDS_REVIEW"));
			assert.equal(report.contradictions.length, 1);
			assert.equal(report.contradictions[0]?.numericFdi, 46);
			assert.equal(report.contradictions[0]?.source, "restored_teeth");
		});

		it("does NOT falsely flag missing, pontic, uncertain, or impacted teeth in an edentulous zone", () => {
			const report = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				selfCheckNoContradictions: true,
				teeth: [
					{ fdiCode: 26, presenceStatus: "missing", xNorm: 700 },
					{ fdiCode: 27, presenceStatus: "pontic", xNorm: 740 },
					{ fdiCode: 28, presenceStatus: "impacted", xNorm: 780 },
					{ fdiCode: 36, presenceStatus: "uncertain", xNorm: 680 },
				],
				edentulousZones: ["26–28", "36"],
			});
			assert.equal(report.ok, true);
			assert.equal(report.selfCheckOverridden, false);
			assert.equal(report.contradictions.length, 0);
		});

		it("expands cross-midline and reversed ranges cleanly without emitting impossible FDI numbers", () => {
			const upperMid = expandEdentulousZoneFdi("12-22");
			assert.deepEqual(upperMid.fdiCodes, [12, 11, 21, 22]);
			assert.equal(upperMid.invalidTokens.length, 0);

			const reversed = expandEdentulousZoneFdi("37–35");
			assert.deepEqual(reversed.fdiCodes, [35, 36, 37]);

			const deciduousMid = expandEdentulousZoneFdi("52-62");
			assert.deepEqual(deciduousMid.fdiCodes, [52, 51, 61, 62]);

			const crossArch = expandEdentulousZoneFdi("16-46");
			assert.deepEqual(crossArch.fdiCodes, []);
			assert.equal(crossArch.invalidTokens[0]?.reason, "CROSS_ARCH_RANGE");

			const invalidRange = expandEdentulousZoneFdi("39-40");
			assert.deepEqual(invalidRange.fdiCodes, []);
			assert.equal(invalidRange.invalidTokens[0]?.reason, "INVALID_FDI_CODE");
		});
	});

	describe("(b) L/R mirror-flip detector", () => {
		it("catches EXP-02: 36 at x=300 and 46 at x=700 when patientRightIsImageLeft is true", () => {
			const report = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				teeth: [
					{ fdiCode: 36, presenceStatus: "present", xNorm: 300, yNorm: 600 },
					{ fdiCode: 46, presenceStatus: "present", xNorm: 700, yNorm: 600 },
				],
			});
			assert.equal(report.ok, false);
			assert.ok(report.flags.includes("LR_INVERSION_DETECTED"));
			assert.equal(report.lrInversions.length, 2);
			assert.deepEqual(
				report.lrInversions.map((x) => [x.numericFdi, x.expectedSide]),
				[
					[36, "image_right"],
					[46, "image_left"],
				],
			);
		});

		it("does NOT falsely flag midline teeth inside [440..560] deadband (including exact boundaries)", () => {
			assert.equal(CBCT_VLM_MIDLINE_MIN_X, 440);
			assert.equal(CBCT_VLM_MIDLINE_MAX_X, 560);
			const report = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				teeth: [
					{ fdiCode: 11, presenceStatus: "present", xNorm: 560 },
					{ fdiCode: 21, presenceStatus: "present", xNorm: 440 },
					{ fdiCode: 31, presenceStatus: "present", xNorm: 480 },
					{ fdiCode: 41, presenceStatus: "present", xNorm: 520 },
				],
			});
			assert.equal(report.ok, true);
			assert.equal(report.lrInversions.length, 0);
		});

		it("flips detection just outside deadband (439 / 561) and honors patientRightIsImageLeft: false", () => {
			const radBorder = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				teeth: [
					{ fdiCode: 11, presenceStatus: "present", xNorm: 561 },
					{ fdiCode: 21, presenceStatus: "present", xNorm: 439 },
				],
			});
			assert.ok(radBorder.flags.includes("LR_INVERSION_DETECTED"));
			assert.equal(radBorder.lrInversions.length, 2);

			const mirroredValid = evaluateCbctVlmSanity({
				patientRightIsImageLeft: false,
				teeth: [
					{ fdiCode: 36, presenceStatus: "present", xNorm: 300 },
					{ fdiCode: 46, presenceStatus: "present", xNorm: 700 },
				],
			});
			assert.equal(mirroredValid.ok, true);
			assert.equal(mirroredValid.lrInversions.length, 0);

			const mirroredBad = evaluateCbctVlmSanity({
				patientRightIsImageLeft: false,
				teeth: [
					{ fdiCode: 16, presenceStatus: "present", xNorm: 280 },
					{ fdiCode: 26, presenceStatus: "present", xNorm: 720 },
				],
			});
			assert.ok(mirroredBad.flags.includes("LR_INVERSION_DETECTED"));
			assert.equal(mirroredBad.lrInversions.length, 2);
		});

		it("derives center X from bboxNorm when xNorm is absent", () => {
			const report = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				teeth: [
					{ fdiCode: 16, presenceStatus: "present", bboxNorm: [680, 300, 740, 420] },
				],
			});
			assert.ok(report.flags.includes("LR_INVERSION_DETECTED"));
			assert.equal(report.lrInversions[0]?.xNorm, 710);
		});
	});

	describe("(c) coordinate scale guard (0..1 float vs 0..1000 int)", () => {
		it("detects and normalizes EXP-08 unit-float coordinates (0.58 / 0.32 / 0.68) without false L/R flip", () => {
			const report = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				teeth: [
					{ fdiCode: 22, presenceStatus: "present", xNorm: 0.58, yNorm: 0.42 },
					{ fdiCode: 46, presenceStatus: "present", xNorm: 0.32, yNorm: 0.65 },
					{ fdiCode: 36, presenceStatus: "present", xNorm: 0.68, yNorm: 0.65 },
				],
			});
			assert.equal(report.coordScaleDetected, "unit_float_0_1");
			assert.equal(report.coordScaleNormalized, true);
			assert.ok(report.flags.includes("COORD_SCALE_UNIT_FLOAT"));
			assert.equal(report.flags.includes("LR_INVERSION_DETECTED"), false);
			assert.deepEqual(
				report.parsedTeeth.map((t) => [t.numericFdi, t.xNorm, t.yNorm]),
				[
					[22, 580, 420],
					[46, 320, 650],
					[36, 680, 650],
				],
			);
		});

		it("flags mixed scales (0.32 and 700) without blind normalization", () => {
			const report = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				teeth: [
					{ fdiCode: 46, presenceStatus: "present", xNorm: 0.32, yNorm: 0.6 },
					{ fdiCode: 36, presenceStatus: "present", xNorm: 700, yNorm: 620 },
				],
			});
			assert.equal(report.coordScaleDetected, "mixed_invalid");
			assert.equal(report.coordScaleNormalized, false);
			assert.ok(report.flags.includes("COORD_SCALE_MIXED_INVALID"));
			assert.equal(report.parsedTeeth[0]?.xNorm, 0.32);
			assert.equal(report.parsedTeeth[1]?.xNorm, 700);
		});

		it("flags out-of-range and NaN coordinates", () => {
			const report = evaluateCbctVlmSanity({
				teeth: [
					{ fdiCode: 16, presenceStatus: "present", xNorm: 1200, yNorm: 400 },
					{ fdiCode: 26, presenceStatus: "present", xNorm: Number.NaN, yNorm: 400 },
				],
			});
			assert.equal(report.coordScaleDetected, "out_of_range");
			assert.ok(report.flags.includes("COORD_OUT_OF_RANGE"));
		});

		it("handles unit-float coordinates combined with L/R inversion after scaling", () => {
			const report = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				teeth: [
					{ fdiCode: 36, presenceStatus: "present", xNorm: 0.3, yNorm: 0.6 },
					{ fdiCode: 46, presenceStatus: "present", xNorm: 0.7, yNorm: 0.6 },
				],
			});
			assert.ok(report.flags.includes("COORD_SCALE_UNIT_FLOAT"));
			assert.ok(report.flags.includes("LR_INVERSION_DETECTED"));
			assert.equal(report.lrInversions[0]?.xNorm, 300);
			assert.equal(report.lrInversions[1]?.xNorm, 700);
		});
	});

	describe("(d) soft element-level supernumerary parser & invalid FDI codes", () => {
		it("parses EXP-03 '45_SUPERNUMERARY_Q4' without dropping remaining teeth", () => {
			const parsed = parseVlmToothCode("45_SUPERNUMERARY_Q4");
			assert.deepEqual(parsed, {
				ok: true,
				numericFdi: 45,
				isSupernumerary: true,
				isDeciduous: false,
				quadrant: 4,
				rawLabel: "45_SUPERNUMERARY_Q4",
			});

			const report = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				teeth: [
					{ fdiCode: 16, presenceStatus: "present", xNorm: 260 },
					{ fdiCode: "45_SUPERNUMERARY_Q4", presenceStatus: "present", xNorm: 360 },
					{ fdiCode: 26, presenceStatus: "present", xNorm: 740 },
				],
				edentulousZones: ["45"],
			});
			assert.equal(report.parsedTeeth.length, 3);
			assert.equal(report.parsedTeeth[1]?.isSupernumerary, true);
			assert.equal(report.parsedTeeth[1]?.numericFdi, 45);
			assert.equal(report.invalidCodes.length, 0);
			assert.equal(report.contradictions.length, 0);
		});

		it("routes impossible FDI codes (19, 29, 39, 49, 56, 99, wrong quadrant tag, garbage) into invalidCodes[]", () => {
			const badCodes: (string | number)[] = [
				19,
				29,
				39,
				49,
				56,
				99,
				"19_SUPERNUMERARY_Q1",
				"45_SUPERNUMERARY_Q2",
				"456",
				"abc45xyz",
				"",
			];
			const report = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				teeth: [
					{ fdiCode: 16, presenceStatus: "present", xNorm: 280 },
					...badCodes.map((code) => ({ fdiCode: code, presenceStatus: "present" })),
				],
			});
			assert.ok(report.flags.includes("INVALID_FDI_CODE"));
			assert.equal(report.parsedTeeth.length, 1);
			assert.equal(report.parsedTeeth[0]?.numericFdi, 16);
			assert.equal(report.invalidCodes.length, badCodes.length);
		});

		it("supports deciduous teeth (51–85) and ISO 3950 supernumerary codes (191–498 / 91–98)", () => {
			const report = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				teeth: [
					{ fdiCode: 55, presenceStatus: "present", xNorm: 300 },
					{ fdiCode: 65, presenceStatus: "present", xNorm: 700 },
					{ fdiCode: 75, presenceStatus: "present", xNorm: 700 },
					{ fdiCode: 85, presenceStatus: "present", xNorm: 300 },
					{ fdiCode: 495, presenceStatus: "present", xNorm: 340 },
				],
			});
			assert.equal(report.ok, true);
			assert.equal(report.parsedTeeth.length, 5);
			assert.equal(report.parsedTeeth[0]?.isDeciduous, true);
			assert.equal(report.parsedTeeth[4]?.isSupernumerary, true);
			assert.equal(report.parsedTeeth[4]?.numericFdi, 45);
			assert.equal(report.parsedTeeth[4]?.supernumeraryCode, 495);

			const cyrillicSuper = parseVlmToothCode("45_СВЕРХКОМПЛЕКТНЫЙ_Q4");
			assert.deepEqual(cyrillicSuper, {
				ok: true,
				numericFdi: 45,
				isSupernumerary: true,
				isDeciduous: false,
				quadrant: 4,
				rawLabel: "45_СВЕРХКОМПЛЕКТНЫЙ_Q4",
			});
		});

		it("handles empty arrays cleanly without false positives", () => {
			const report = evaluateCbctVlmSanity({
				teeth: [],
				edentulousZones: [],
				restoredTeeth: [],
				anatomicalLandmarks: [],
			});
			assert.equal(report.ok, true);
			assert.equal(report.needsReview, false);
			assert.equal(report.coordScaleDetected, "none");
			assert.deepEqual(report.flags, []);
			assert.deepEqual(report.parsedTeeth, []);
			assert.deepEqual(report.edentulousFdiCodes, []);
			assert.deepEqual(report.quadrantMismatches, []);
			assert.deepEqual(report.echoBannerMismatches, []);
			assert.deepEqual(report.notesRu, []);
		});
	});

	describe("(e) quadrant count mismatch detector (EXP-09 / EXP-10)", () => {
		it("catches EXP-09: Q2 declaredCount 7 vs teeth [21, 22, 23, 24, 28] (5)", () => {
			const report = evaluateCbctVlmSanity({
				quadrants: {
					Q2: { declaredCount: 7, teeth: [21, 22, 23, 24, 28] },
				},
			});
			assert.equal(report.ok, false);
			assert.equal(report.needsReview, true);
			assert.ok(report.flags.includes("QUADRANT_COUNT_MISMATCH"));
			assert.deepEqual(report.quadrantMismatches, [
				{
					quadrant: "Q2",
					declaredCount: 7,
					actualCount: 5,
					source: "quadrant_teeth",
				},
			]);
		});

		it("catches EXP-10: Q1/Q2/Q3 count mismatches AND lying selfCheck with 45, 46, 35, 36 in gaps and teeth", () => {
			const report = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				selfCheckNoContradictions: true,
				teeth: [
					{ fdiCode: 45, presenceStatus: "present", xNorm: 360 },
					{ fdiCode: 46, presenceStatus: "present", xNorm: 310 },
					{ fdiCode: 35, presenceStatus: "present", xNorm: 640 },
					{ fdiCode: 36, presenceStatus: "present", xNorm: 690 },
				],
				edentulousZones: ["45-46", "35-36"],
				quadrants: {
					Q1: { declaredCount: 7, teeth: [11, 12, 13, 14, 15, 16] },
					Q2: { declaredCount: 7, teeth: [21, 22, 23, 24, 25, 28] },
					Q3: { declaredCount: 7, teeth: [31, 32, 33, 34, 35, 36, 37, 38] },
				},
			});
			assert.equal(report.ok, false);
			assert.equal(report.selfCheckOverridden, true);
			assert.ok(report.flags.includes("CONTRADICTION_NEEDS_REVIEW"));
			assert.ok(report.flags.includes("QUADRANT_COUNT_MISMATCH"));
			assert.deepEqual(
				report.contradictions.map((c) => c.numericFdi),
				[45, 46, 35, 36],
			);
			assert.deepEqual(
				report.quadrantMismatches.map((m) => [m.quadrant, m.declaredCount, m.actualCount]),
				[
					["Q1", 7, 6],
					["Q2", 7, 6],
					["Q3", 7, 8],
				],
			);
		});

		it("supports global_teeth fallback, deciduous Q5–Q8, matching zero edentulous quadrant, and invalid declaredCount", () => {
			const globalMismatch = evaluateCbctVlmSanity({
				teeth: [
					{ fdiCode: 55, presenceStatus: "present", xNorm: 300 },
					{ fdiCode: 54, presenceStatus: "present", xNorm: 340 },
				],
				quadrants: {
					Q5: { declaredCount: 5 },
					Q6: { declaredCount: 0 },
				},
			});
			assert.ok(globalMismatch.flags.includes("QUADRANT_COUNT_MISMATCH"));
			assert.deepEqual(globalMismatch.quadrantMismatches, [
				{
					quadrant: "Q5",
					declaredCount: 5,
					actualCount: 2,
					source: "global_teeth",
				},
			]);

			const negativeCount = evaluateCbctVlmSanity({
				quadrants: {
					Q1: { declaredCount: -1, teeth: [] },
					Q4: { declaredCount: 0, teeth: [] },
				},
			});
			assert.deepEqual(negativeCount.quadrantMismatches, [
				{
					quadrant: "Q1",
					declaredCount: -1,
					actualCount: 0,
					source: "quadrant_teeth",
				},
			]);
		});

		it("passes when declaredCount matches actual teeth count and flags invalid FDI inside quadrants[q].teeth", () => {
			const clean = evaluateCbctVlmSanity({
				quadrants: {
					Q2: { declaredCount: 5, teeth: [21, 22, 23, 24, 28] },
				},
			});
			assert.equal(clean.ok, true);
			assert.equal(clean.quadrantMismatches.length, 0);

			const withBadCode = evaluateCbctVlmSanity({
				quadrants: {
					Q1: { declaredCount: 2, teeth: [16, 19] },
				},
			});
			assert.ok(withBadCode.flags.includes("INVALID_FDI_CODE"));
			assert.equal(withBadCode.quadrantMismatches.length, 0);
			assert.equal(withBadCode.invalidCodes[0]?.source, "quadrants");
		});
	});

	describe("(f) echoed orientation banner mismatch detector (EXP-12 / EXP-14)", () => {
		it("catches EXP-12/EXP-14 swapped echo banners while keeping valid xNorm free of false LR_INVERSION_DETECTED", () => {
			const report = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				echoBanners: {
					leftBanner: "PATIENT LEFT • Q2/Q3 •",
					rightBanner: "PATIENT RIGHT • Q1/Q4 •",
				},
				teeth: [
					{ fdiCode: 18, presenceStatus: "present", xNorm: 200, yNorm: 400 },
					{ fdiCode: 28, presenceStatus: "present", xNorm: 820, yNorm: 400 },
				],
			});
			assert.equal(report.ok, false);
			assert.equal(report.needsReview, true);
			assert.deepEqual(report.flags, ["ECHO_BANNER_MISMATCH"]);
			assert.equal(report.lrInversions.length, 0);
			assert.deepEqual(report.echoBannerMismatches, [
				{
					side: "left",
					bannerText: "PATIENT LEFT • Q2/Q3 •",
					expectedSide: "patient_right",
					unexpectedTokens: ["LEFT", "Q2", "Q3"],
				},
				{
					side: "right",
					bannerText: "PATIENT RIGHT • Q1/Q4 •",
					expectedSide: "patient_left",
					unexpectedTokens: ["RIGHT", "Q1", "Q4"],
				},
			]);
		});

		it("passes valid radiological banners, allows empty/omitted banners, and avoids FP when expected side token is present", () => {
			const valid = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				echoBanners: {
					leftBanner: "PATIENT RIGHT · Q1/Q4",
					rightBanner: "PATIENT LEFT · Q2/Q3",
				},
			});
			assert.equal(valid.ok, true);
			assert.equal(valid.echoBannerMismatches.length, 0);

			const qualified = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				echoBanners: {
					leftBanner: "PATIENT RIGHT (not LEFT)",
					rightBanner: "PATIENT LEFT (not RIGHT)",
				},
			});
			assert.equal(qualified.ok, true);

			const blank = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				echoBanners: {
					leftBanner: "   ",
					rightBanner: undefined,
				},
			});
			assert.equal(blank.ok, true);
		});

		it("detects swapped banners when patientRightIsImageLeft is false and quadrant-only echoes", () => {
			const mirroredMismatch = evaluateCbctVlmSanity({
				patientRightIsImageLeft: false,
				echoBanners: {
					leftBanner: "Q1/Q4",
					rightBanner: "Q2/Q3",
				},
			});
			assert.equal(mirroredMismatch.ok, false);
			assert.deepEqual(
				mirroredMismatch.echoBannerMismatches.map((m) => [m.side, m.expectedSide, m.unexpectedTokens]),
				[
					["left", "patient_left", ["Q1", "Q4"]],
					["right", "patient_right", ["Q2", "Q3"]],
				],
			);

			const mirroredValid = evaluateCbctVlmSanity({
				patientRightIsImageLeft: false,
				echoBanners: {
					leftBanner: "PATIENT LEFT • Q2/Q3",
					rightBanner: "PATIENT RIGHT • Q1/Q4",
				},
			});
			assert.equal(mirroredValid.ok, true);
		});

		it("catches Cyrillic echo banner swaps (ПРАВАЯ/ЛЕВАЯ, справа/слева, ПРАВ./ЛЕВ., КВ1–КВ4) without FP on ordinary words", () => {
			const swappedFull = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				echoBanners: {
					leftBanner: "ПАЦИЕНТ ЛЕВАЯ • КВ2/КВ3",
					rightBanner: "ПАЦИЕНТ ПРАВАЯ • КВ1/КВ4",
				},
			});
			assert.equal(swappedFull.ok, false);
			assert.deepEqual(swappedFull.flags, ["ECHO_BANNER_MISMATCH"]);
			assert.deepEqual(
				swappedFull.echoBannerMismatches.map((m) => [m.side, m.expectedSide, m.unexpectedTokens]),
				[
					["left", "patient_right", ["ЛЕВАЯ", "КВ2", "КВ3"]],
					["right", "patient_left", ["ПРАВАЯ", "КВ1", "КВ4"]],
				],
			);

			const swappedShort = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				echoBanners: {
					leftBanner: "слева · лев.",
					rightBanner: "справа · прав.",
				},
			});
			assert.equal(swappedShort.ok, false);
			assert.deepEqual(
				swappedShort.echoBannerMismatches.map((m) => [m.side, m.unexpectedTokens]),
				[
					["left", ["СЛЕВА", "ЛЕВ."]],
					["right", ["СПРАВА", "ПРАВ."]],
				],
			);

			const swappedNeuter = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				echoBanners: {
					leftBanner: "ЛЕВО",
					rightBanner: "ПРАВО",
				},
			});
			assert.equal(swappedNeuter.ok, false);
			assert.equal(swappedNeuter.echoBannerMismatches.length, 2);

			const validCyrillic = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				echoBanners: {
					leftBanner: "ПРАВАЯ · КВ1/КВ4 (не левая)",
					rightBanner: "ЛЕВАЯ · КВ2/КВ3 (не правая)",
				},
			});
			assert.equal(validCyrillic.ok, true);
			assert.equal(validCyrillic.echoBannerMismatches.length, 0);

			// Ordinary Russian words containing "прав"/"лев" substrings must NEVER trigger ECHO_BANNER_MISMATCH.
			const ordinaryWords = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				echoBanners: {
					leftBanner: "направление среза, правее, лечение, квалификация КВ12",
					rightBanner: "исправление проекции, правило, правовой, влево, вправо",
				},
			});
			assert.equal(ordinaryWords.ok, true);
			assert.equal(ordinaryWords.echoBannerMismatches.length, 0);

			// Mixed EN+RU banners on correct and swapped sides
			const mixedValid = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				echoBanners: {
					leftBanner: "RIGHT · ПРАВАЯ",
					rightBanner: "LEFT · ЛЕВАЯ",
				},
			});
			assert.equal(mixedValid.ok, true);
			assert.equal(mixedValid.echoBannerMismatches.length, 0);

			const mixedSwapped = evaluateCbctVlmSanity({
				patientRightIsImageLeft: true,
				echoBanners: {
					leftBanner: "LEFT · ЛЕВАЯ",
					rightBanner: "RIGHT · ПРАВАЯ",
				},
			});
			assert.equal(mixedSwapped.ok, false);
			assert.deepEqual(
				mixedSwapped.echoBannerMismatches.map((m) => [m.side, m.unexpectedTokens]),
				[
					["left", ["LEFT", "ЛЕВАЯ"]],
					["right", ["RIGHT", "ПРАВАЯ"]],
				],
			);
		});
	});
});
