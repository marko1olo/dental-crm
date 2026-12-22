import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	CLASS_I_NORMAL_LANDMARKS_PRESET,
	type LandmarkMap,
} from "../../../orthodontics/cephalometricMath";
import { buildExtendedCephTable } from "../cephExtendedTableMath";
import {
	CEPH_DOUBT_FOLLOW_MAP,
	CEPH_DOUBT_PARAMS,
	CEPH_FOLLOW_LANDMARK_KEYS,
	HOLDAWAY_H_ANGLE_NORM,
	JARABAK_NORMS,
	KIM_EXTRACTION_INDEX_NORM,
	LEGAN_BURSTONE_NORMS,
	MERRIFIELD_NORMS,
	RICKETTS_LOWER_FACIAL_HEIGHT_NORM,
	SLAVICEK_INCISOR_NORMS,
	computeAnsXiPmFromPoints,
	computeCephDoubtThresholdMm,
	computeHoldawayHAngle,
	computeHoldawayHAngleFromPoints,
	computeJarabakExtendedAnalysis,
	computeKimExtractionIndex,
	computeKimIndicators,
	computeLeganBurstoneSoftTissue,
	computeMerrifieldHeights,
	computeOraxisMdLandmarkFromU6AndUit,
	ORAXIS_MD_DISTAL_OFFSET_MM,
	ORAXIS_MD_LANDMARK_NOTE_RU,
	computeSlavicekIvp,
	computeSlavicekIvpFromAngles,
	computeSlavicekLfh2010,
	computeSlavicekLfh2010FromAngles,
	evaluateCephLandmarkDoubts,
	evaluateRickettsAnsXiPm,
	evaluateSlavicekIncisorNorms,
	getCephFollowCascadeForLandmark,
	getRickettsAgeAdjustedNorm,
} from "../cephQualityAndWhatIf";

function mirrorLandmarksX(source: LandmarkMap, width = 800): LandmarkMap {
	const mirrored: LandmarkMap = {};
	for (const [k, pt] of Object.entries(source)) {
		if (pt) {
			Reflect.set(mirrored, k, { x: width - pt.x, y: pt.y });
		}
	}
	return mirrored;
}

describe("Oraxis MIT parity: Kim Extraction Index (EI)", () => {
	it("matches exact formula (ODI + APDI) + (II - 130)/5 - (Ls + Li) and zone thresholds", () => {
		assert.equal(KIM_EXTRACTION_INDEX_NORM.mean, 155.9);
		assert.equal(KIM_EXTRACTION_INDEX_NORM.sd, 6.9);

		// 70 + 80 + (135 - 130)/5 - (1 + 2) = 150 + 1 - 3 = 148.0 -> extraction
		const extraction = computeKimExtractionIndex({
			odiDeg: 70,
			apdiDeg: 80,
			interincisalDeg: 135,
			upperLipELineMm: 1,
			lowerLipELineMm: 2,
		});
		assert.ok(extraction);
		assert.equal(extraction.value, 148);
		assert.equal(extraction.zone, "extraction");

		// Exactly 149.0 -> borderline
		const lowerBorder = computeKimExtractionIndex({
			odiDeg: 70,
			apdiDeg: 80,
			interincisalDeg: 130,
			upperLipELineMm: 0.5,
			lowerLipELineMm: 0.5,
		});
		assert.ok(lowerBorder);
		assert.equal(lowerBorder.value, 149);
		assert.equal(lowerBorder.zone, "borderline");

		// Exactly 155.9 -> borderline (upper edge)
		const upperBorder = computeKimExtractionIndex({
			odiDeg: 74.5,
			apdiDeg: 81.4,
			interincisalDeg: 130,
			upperLipELineMm: 0,
			lowerLipELineMm: 0,
		});
		assert.ok(upperBorder);
		assert.equal(upperBorder.value, 155.9);
		assert.equal(upperBorder.zone, "borderline");

		// 74.5 + 81.4 + (140 - 130)/5 - (-4 + -2) = 155.9 + 2 + 6 = 163.9 -> non_extraction
		const nonExtraction = computeKimExtractionIndex({
			odiDeg: 74.5,
			apdiDeg: 81.4,
			interincisalDeg: 140,
			upperLipELineMm: -4,
			lowerLipELineMm: -2,
		});
		assert.ok(nonExtraction);
		assert.equal(nonExtraction.value, 163.9);
		assert.equal(nonExtraction.zone, "non_extraction");

		// Non-finite input yields null (never NaN/Infinity)
		assert.equal(
			computeKimExtractionIndex({
				odiDeg: Number.NaN,
				apdiDeg: 80,
				interincisalDeg: 130,
				upperLipELineMm: 0,
				lowerLipELineMm: 0,
			}),
			null,
		);
	});

	it("wires computeKimIndicators honestly, stays invariant under X-mirror, and rejects missing Pog'/Ls/scale", () => {
		const right = computeKimIndicators(CLASS_I_NORMAL_LANDMARKS_PRESET, 0.15);
		assert.equal(right.extractionIndexAvailable, true);
		assert.ok(
			right.odiDeg !== null &&
				right.apdiDeg !== null &&
				right.interincisalDeg !== null &&
				right.upperLipELineMm !== null &&
				right.lowerLipELineMm !== null &&
				right.extractionIndexDeg !== null,
		);
		const expectedEi = Number(
			(
				right.odiDeg +
				right.apdiDeg +
				(right.interincisalDeg - 130) / 5 -
				(right.upperLipELineMm + right.lowerLipELineMm)
			).toFixed(1),
		);
		assert.equal(right.extractionIndexDeg, expectedEi);

		// Mirrored left-facing profile produces identical Kim values
		const mirrored = computeKimIndicators(mirrorLandmarksX(CLASS_I_NORMAL_LANDMARKS_PRESET), 0.15);
		assert.equal(mirrored.odiDeg, right.odiDeg);
		assert.equal(mirrored.apdiDeg, right.apdiDeg);
		assert.equal(mirrored.upperLipELineMm, right.upperLipELineMm);
		assert.equal(mirrored.lowerLipELineMm, right.lowerLipELineMm);
		assert.equal(mirrored.extractionIndexDeg, right.extractionIndexDeg);

		// Removing Pog_prime MUST NOT silently fall back to bony Pog
		const withoutPogPrime: LandmarkMap = { ...CLASS_I_NORMAL_LANDMARKS_PRESET };
		delete withoutPogPrime.Pog_prime;
		const noSoftPog = computeKimIndicators(withoutPogPrime, 0.15);
		assert.equal(noSoftPog.extractionIndexAvailable, false);
		assert.equal(noSoftPog.extractionIndexDeg, null);
		assert.ok(noSoftPog.noteRu.includes("Pog'"));

		// Missing Ls or invalid scale disables EI cleanly without NaN
		const withoutLs: LandmarkMap = { ...CLASS_I_NORMAL_LANDMARKS_PRESET };
		delete withoutLs.Ls;
		assert.equal(computeKimIndicators(withoutLs, 0.15).extractionIndexAvailable, false);

		for (const badScale of [0, -0.2, Number.NaN, Number.POSITIVE_INFINITY]) {
			const res = computeKimIndicators(CLASS_I_NORMAL_LANDMARKS_PRESET, badScale);
			assert.equal(res.extractionIndexAvailable, false);
			assert.equal(res.extractionIndexDeg, null);
			assert.equal(res.upperLipELineMm, null);
			assert.equal(res.lowerLipELineMm, null);
		}
	});
});

describe("Oraxis MIT parity: Slavicek IVP, LFH 2010 & incisor norms", () => {
	it("computes IVP = 58 + 0.2*A - 0.2*B with ±1° tolerance and handles missing points", () => {
		// A = 25, B = 90 -> 58 + 5 - 18 = 45
		const noCompare = computeSlavicekIvpFromAngles(25, 90);
		assert.ok(noCompare);
		assert.equal(noCompare.ivpDeg, 45);
		assert.equal(noCompare.relation, null);

		assert.equal(computeSlavicekIvpFromAngles(25, 90, 44)?.relation, "match");
		assert.equal(computeSlavicekIvpFromAngles(25, 90, 46)?.relation, "match");
		assert.equal(computeSlavicekIvpFromAngles(25, 90, 43.9)?.relation, "below");
		assert.equal(computeSlavicekIvpFromAngles(25, 90, 46.1)?.relation, "above");
		assert.equal(computeSlavicekIvpFromAngles(Number.NaN, 90), null);

		const fromPreset = computeSlavicekIvp(CLASS_I_NORMAL_LANDMARKS_PRESET, { ansXiPmDeg: 47 });
		assert.ok(fromPreset);
		assert.ok(Number.isFinite(fromPreset.ivpDeg));
		assert.equal(fromPreset.diffDeg, Number((47 - fromPreset.ivpDeg).toFixed(2)));
		assert.equal(computeSlavicekIvp({}), null);
	});

	it("computes exact LFH 2010 formula and Slavicek incisor norms", () => {
		const baseline = computeSlavicekLfh2010FromAngles(64, 80, 90);
		assert.ok(baseline);
		assert.equal(baseline.zScore, 0);
		assert.equal(baseline.lfh2010Deg, 43.97);
		assert.equal(baseline.referenceSdDeg, 5.7);

		// mp=66.5 (+1 SD * 0.5 = 0.5), sna=82.5 (+1 SD * 0.3 = 0.3), md=93 (+1 SD * 0.2 = 0.2) -> z = 1.0
		const plusOneSd = computeSlavicekLfh2010FromAngles(66.5, 82.5, 93);
		assert.ok(plusOneSd);
		assert.equal(plusOneSd.zScore, 1);
		assert.equal(plusOneSd.lfh2010Deg, Number((43.97 - 0.671).toFixed(2)));
		assert.equal(computeSlavicekLfh2010FromAngles(64, Number.POSITIVE_INFINITY, 90), null);

		const fromPreset = computeSlavicekLfh2010(CLASS_I_NORMAL_LANDMARKS_PRESET);
		assert.ok(fromPreset);
		assert.ok(Number.isFinite(fromPreset.lfh2010Deg));
		assert.equal(computeSlavicekLfh2010({ S: { x: 0, y: 0 } }), null);

		assert.equal(SLAVICEK_INCISOR_NORMS.u1ToNsl.mean, 102);
		assert.equal(SLAVICEK_INCISOR_NORMS.u1ToNsl.sd, 2);
		assert.equal(SLAVICEK_INCISOR_NORMS.l1ToMl.mean, 90);
		assert.equal(SLAVICEK_INCISOR_NORMS.l1ToMl.sd, 3);
		assert.equal(SLAVICEK_INCISOR_NORMS.interincisal.mean, 132.5);
		assert.equal(SLAVICEK_INCISOR_NORMS.interincisal.sd, 2.5);

		const incisors = evaluateSlavicekIncisorNorms(CLASS_I_NORMAL_LANDMARKS_PRESET);
		assert.ok(incisors.u1ToNslDeg !== null && incisors.u1ToNslStatus !== null);
		assert.ok(incisors.l1ToMlDeg !== null && incisors.l1ToMlStatus !== null);
		assert.ok(incisors.interincisalDeg !== null && incisors.interincisalStatus !== null);
		assert.equal(evaluateSlavicekIncisorNorms({}).u1ToNslDeg, null);
	});
});

describe("Oraxis MIT parity: Holdaway, Merrifield, Legan–Burstone & Jarabak", () => {
	it("computes Holdaway H-angle accurately and never substitutes bony N for N'", () => {
		assert.equal(HOLDAWAY_H_ANGLE_NORM.mean, 11);
		assert.equal(HOLDAWAY_H_ANGLE_NORM.sd, 4);

		// Pog' at origin, N' straight up -> angle = atan2(dx, dy)
		const normal = computeHoldawayHAngleFromPoints(
			{ x: Math.tan((11 * Math.PI) / 180) * 100, y: -100 },
			{ x: 0, y: 0 },
			{ x: 0, y: -200 },
		);
		assert.ok(normal);
		assert.equal(normal.angleDeg, 11);
		assert.equal(normal.zone, "normal");

		const retruded = computeHoldawayHAngleFromPoints(
			{ x: Math.tan((5 * Math.PI) / 180) * 100, y: -100 },
			{ x: 0, y: 0 },
			{ x: 0, y: -200 },
		);
		assert.equal(retruded?.zone, "retruded");

		const protruded = computeHoldawayHAngleFromPoints(
			{ x: Math.tan((18 * Math.PI) / 180) * 100, y: -100 },
			{ x: 0, y: 0 },
			{ x: 0, y: -200 },
		);
		assert.equal(protruded?.zone, "protruded");

		// Missing nPrime returns null even though skeletal N is in the preset
		assert.equal(computeHoldawayHAngle(CLASS_I_NORMAL_LANDMARKS_PRESET), null);
		const withNPrime = computeHoldawayHAngle(CLASS_I_NORMAL_LANDMARKS_PRESET, {
			nPrime: { x: 470, y: 155 },
		});
		assert.ok(withNPrime && Number.isFinite(withNPrime.angleDeg));
	});

	it("computes Merrifield PFH/AFH with perpendicular and R2 tangent modes", () => {
		assert.equal(MERRIFIELD_NORMS.pfhToAfhPercent.mean, 70);
		assert.equal(MERRIFIELD_NORMS.pfhToAfhPercent.sd, 5);

		const synthetic: LandmarkMap = {
			ANS: { x: 100, y: 0 },
			PNS: { x: 0, y: 0 },
			Me: { x: 100, y: 100 }, // AFH = 100 px
			Go: { x: 0, y: 100 },
			Ar: { x: 0, y: 30 }, // PFH = 70 px -> 70%
		};
		const perp = computeMerrifieldHeights(synthetic, 0.5);
		assert.ok(perp);
		assert.equal(perp.pfhPx, 70);
		assert.equal(perp.afhPx, 100);
		assert.equal(perp.pfhMm, 35);
		assert.equal(perp.afhMm, 50);
		assert.equal(perp.ratioPercent, 70);
		assert.equal(perp.status, "normal");
		assert.equal(perp.usedR2Tangent, false);

		// Diagonal R2 line hits Go-Me further along -> larger PFH
		const tangent = computeMerrifieldHeights(synthetic, 0.5, { r2Point: { x: 10, y: 40 } });
		assert.ok(tangent);
		assert.equal(tangent.usedR2Tangent, true);
		assert.ok(tangent.pfhPx > perp.pfhPx);

		// Parallel R2 line (horizontal along y=30, parallel to Go-Me y=100) falls back to perpendicular
		const parallel = computeMerrifieldHeights(synthetic, 0.5, { r2Point: { x: 50, y: 30 } });
		assert.ok(parallel);
		assert.equal(parallel.usedR2Tangent, false);
		assert.equal(parallel.pfhPx, 70);

		// Invalid scale hides mm values but keeps scale-invariant ratio
		const noScale = computeMerrifieldHeights(synthetic, 0);
		assert.ok(noScale);
		assert.equal(noScale.pfhMm, null);
		assert.equal(noScale.afhMm, null);
		assert.equal(noScale.ratioPercent, 70);
		assert.equal(computeMerrifieldHeights({}, 0.5), null);
	});

	it("computes Legan–Burstone soft-tissue metrics with mirror invariance", () => {
		assert.equal(LEGAN_BURSTONE_NORMS.facialConvexityDeg.mean, 12);
		assert.equal(LEGAN_BURSTONE_NORMS.maxillaGPrimeSnMm.mean, 6);
		assert.equal(LEGAN_BURSTONE_NORMS.mandibleGPrimePogPrimeMm.mean, 0);

		const res = computeLeganBurstoneSoftTissue({
			gPrime: { x: 100, y: 0 },
			sn: { x: 130, y: 100 }, // +30 px * 0.2 = +6.0 mm
			pogPrime: { x: 100, y: 200 }, // 0.0 mm
			anteriorUnit: { x: 1, y: 0 },
			scaleMmPerPixel: 0.2,
		});
		assert.equal(res.maxillaGPrimeSnMm, 6);
		assert.equal(res.maxillaStatus, "normal");
		assert.equal(res.mandibleGPrimePogPrimeMm, 0);
		assert.equal(res.mandibleStatus, "normal");
		assert.ok(res.facialConvexityDeg !== null && res.facialConvexityDeg > 0);

		// Concave profile flips convexity sign negative
		const concave = computeLeganBurstoneSoftTissue({
			gPrime: { x: 100, y: 0 },
			sn: { x: 80, y: 100 },
			pogPrime: { x: 100, y: 200 },
			anteriorUnit: { x: 1, y: 0 },
			scaleMmPerPixel: 0.2,
		});
		assert.ok(concave.facialConvexityDeg !== null && concave.facialConvexityDeg < 0);

		// Mirrored left-facing profile matches right-facing convexity & offsets
		const mirrored = computeLeganBurstoneSoftTissue({
			gPrime: { x: 700, y: 0 },
			sn: { x: 670, y: 100 },
			pogPrime: { x: 700, y: 200 },
			anteriorUnit: { x: -1, y: 0 },
			scaleMmPerPixel: 0.2,
		});
		assert.equal(mirrored.facialConvexityDeg, res.facialConvexityDeg);
		assert.equal(mirrored.maxillaGPrimeSnMm, res.maxillaGPrimeSnMm);
		assert.equal(mirrored.mandibleGPrimePogPrimeMm, res.mandibleGPrimePogPrimeMm);

		// Missing scale yields null for mm metrics only
		const unscaled = computeLeganBurstoneSoftTissue({
			gPrime: { x: 100, y: 0 },
			sn: { x: 130, y: 100 },
			pogPrime: { x: 100, y: 200 },
		});
		assert.equal(unscaled.facialConvexityDeg, res.facialConvexityDeg);
		assert.equal(unscaled.maxillaGPrimeSnMm, null);
		assert.equal(unscaled.mandibleGPrimePogPrimeMm, null);
	});

	it("computes Jarabak linear and proportional metrics against Oraxis norms", () => {
		assert.equal(JARABAK_NORMS.snMm.mean, 71);
		assert.equal(JARABAK_NORMS.sArMm.mean, 32);
		assert.equal(JARABAK_NORMS.arGoMm.mean, 44);
		assert.equal(JARABAK_NORMS.goMeMm.mean, 71);
		assert.equal(JARABAK_NORMS.sArToArGoPercent.mean, 75);
		assert.equal(JARABAK_NORMS.goMeToSnPercent.mean, 100);
		assert.equal(JARABAK_NORMS.yAxisToSnDeg.mean, 65.7);
		assert.equal(JARABAK_NORMS.u1ToNPogMm.mean, 5);
		assert.equal(JARABAK_NORMS.sGoMaleMm.mean, 79);
		assert.equal(JARABAK_NORMS.nMeMaleMm.mean, 119);

		const synthetic: LandmarkMap = {
			S: { x: 0, y: 0 },
			N: { x: 71, y: 0 },
			Ar: { x: 0, y: 32 },
			Go: { x: 0, y: 76 },
			Me: { x: 71, y: 76 },
			Gn: { x: 0, y: 70 },
			Pog: { x: 71, y: 70 },
			U1t: { x: 76, y: 40 },
		};
		const j = computeJarabakExtendedAnalysis(synthetic, 1.0);
		assert.equal(j.snMm, 71);
		assert.equal(j.sArMm, 32);
		assert.equal(j.arGoMm, 44);
		assert.equal(j.goMeMm, 71);
		assert.equal(j.sArToArGoPercent, 72.7);
		assert.equal(j.goMeToSnPercent, 100);
		assert.equal(j.yAxisToSnDeg, 90);
		assert.equal(j.u1ToNPogMm, 5);
		assert.equal(j.sGoMm, 76);
		assert.equal(j.nMeMm, 76);

		const empty = computeJarabakExtendedAnalysis({}, 1.0);
		assert.equal(empty.snMm, null);
		assert.equal(empty.u1ToNPogMm, null);
		assert.equal(empty.sArToArGoPercent, null);
	});
});

describe("Oraxis MIT parity: Ricketts age norms & ANS–Xi–Pm", () => {
	it("adjusts norms for ages 5/9/14/18/25, clamps at 18, and keeps base norm when age is omitted", () => {
		// U6 to PTV: age + 3 ± 3, max 18 -> 21
		assert.equal(getRickettsAgeAdjustedNorm("u6_to_ptv", 5).mean, 8);
		assert.equal(getRickettsAgeAdjustedNorm("u6_to_ptv", 9).mean, 12);
		assert.equal(getRickettsAgeAdjustedNorm("u6_to_ptv", 14).mean, 17);
		assert.equal(getRickettsAgeAdjustedNorm("u6_to_ptv", 18).mean, 21);
		const clamped25 = getRickettsAgeAdjustedNorm("u6_to_ptv", 25);
		assert.equal(clamped25.mean, 21);
		assert.equal(clamped25.effectiveAgeYears, 18);
		assert.equal(clamped25.isAgeAdjusted, true);

		// Missing / invalid ages return base norm without fabricating age
		for (const missingAge of [undefined, null, Number.NaN, -3]) {
			const base = getRickettsAgeAdjustedNorm("facial_depth", missingAge);
			assert.equal(base.mean, 87);
			assert.equal(base.effectiveAgeYears, null);
			assert.equal(base.isAgeAdjusted, false);
		}

		// Facial depth: base 9, +1/3 per year, max 18 -> 90 at 18 and 25
		assert.equal(getRickettsAgeAdjustedNorm("facial_depth", 14).mean, 88.67);
		assert.equal(getRickettsAgeAdjustedNorm("facial_depth", 25).mean, 90);

		// Mandibular plane: base 9, -1/3 per year, max 18 -> 23 at 18 and 25
		assert.equal(getRickettsAgeAdjustedNorm("mandibular_plane", 25).mean, 23);

		// Mandibular arc: base 8.5, +0.5/year, max 18 -> 30.75
		assert.equal(getRickettsAgeAdjustedNorm("mandibular_arc", 8.5).mean, 26);
		assert.equal(getRickettsAgeAdjustedNorm("mandibular_arc", 25).mean, 30.75);

		// Convexity A-NPog: base 9, -0.2/year, max 18 -> 0.2
		assert.equal(getRickettsAgeAdjustedNorm("convexity_a_npog", 14).mean, 1);
		assert.equal(getRickettsAgeAdjustedNorm("convexity_a_npog", 25).mean, 0.2);

		// Anterior cranial base CC-N: base 8.5, +0.8/year, max 18 -> 62.6
		assert.equal(getRickettsAgeAdjustedNorm("anterior_cranial_base", 8.5).mean, 55);
		assert.equal(getRickettsAgeAdjustedNorm("anterior_cranial_base", 25).mean, 62.6);
	});

	it("evaluates ANS–Xi–Pm against 47 ± 4°", () => {
		assert.equal(RICKETTS_LOWER_FACIAL_HEIGHT_NORM.mean, 47);
		assert.equal(RICKETTS_LOWER_FACIAL_HEIGHT_NORM.sd, 4);

		const angle = computeAnsXiPmFromPoints(
			{ x: 100, y: 0 },
			{ x: 0, y: 0 },
			{ x: 100, y: Math.tan((47 * Math.PI) / 180) * 100 },
		);
		assert.equal(angle, 47);
		assert.equal(evaluateRickettsAnsXiPm(47)?.status, "normal");
		assert.equal(evaluateRickettsAnsXiPm(42.9)?.status, "low");
		assert.equal(evaluateRickettsAnsXiPm(51.1)?.status, "high");
		assert.equal(computeAnsXiPmFromPoints({ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 1 }), null);
	});
});

describe("Oraxis MIT parity: cephdoubt constants & 7 FOLLOW cascade pairs", () => {
	it("exposes exact k_doubt=2.0, floor=2.5, LR=4.5 and 7 FOLLOW entries", () => {
		assert.equal(CEPH_DOUBT_PARAMS.kDoubt, 2.0);
		assert.equal(CEPH_DOUBT_PARAMS.floorMm, 2.5);
		assert.equal(CEPH_DOUBT_PARAMS.bilateralDivergenceMm, 4.5);
		assert.deepEqual(CEPH_FOLLOW_LANDMARK_KEYS, [
			"Gn",
			"XiL",
			"XiR",
			"R2L",
			"R2R",
			"R4L",
			"R4R",
		]);
		assert.equal(Object.keys(CEPH_DOUBT_FOLLOW_MAP).length, 7);

		// max(k_doubt * sd, floor)
		assert.equal(computeCephDoubtThresholdMm(0.5), 2.5);
		assert.equal(computeCephDoubtThresholdMm(1.9), 3.8);
		assert.equal(computeCephDoubtThresholdMm(4.0), 8.0);
		assert.equal(computeCephDoubtThresholdMm(Number.NaN), 2.5);
		assert.equal(computeCephDoubtThresholdMm(1.0, { kDoubt: 3.0, floorMm: 2.0 }), 3.0);

		const meCascade = getCephFollowCascadeForLandmark("Me");
		assert.deepEqual(meCascade.followKeys, ["Gn"]);
		assert.ok(meCascade.affectedMetricsRu.includes("SN-GoGn"));

		const poCascade = getCephFollowCascadeForLandmark("Po");
		assert.deepEqual(poCascade.followKeys, ["XiL", "XiR", "R2L", "R2R", "R4L", "R4R"]);
		assert.ok(poCascade.affectedMetricsRu.includes("ANS–Xi–Pm"));
	});

	it("attaches thresholdMm and FOLLOW cascade to evaluateCephLandmarkDoubts without flipping frame or diagnostic claims", () => {
		const doubts = evaluateCephLandmarkDoubts(
			{
				...CLASS_I_NORMAL_LANDMARKS_PRESET,
				Me: { x: 120, y: 120 },
				Or: { x: 950, y: 230 }, // out of frame -> cascades to XiL, XiR, R2L, R2R, R4L, R4R
			},
			800,
			700,
			{ scaleMmPerPixel: 0.15 },
		);

		// A single misplaced Me must not flip the inferior axis via majority vote
		assert.deepEqual(
			doubts.map((d) => `${d.key}:${d.code}`).sort(),
			["Me:anatomical_outlier", "Or:out_of_frame"],
		);

		const meDoubt = doubts.find((d) => d.key === "Me" && d.code === "anatomical_outlier");
		assert.ok(meDoubt);
		assert.equal(meDoubt.thresholdMm, 3.8); // max(2.0 * 1.9, 2.5)
		assert.deepEqual(meDoubt.affectedFollowPoints, ["Gn"]);
		assert.ok(meDoubt.messageRu.includes("Затронет зависимые ориентиры: Gn"));

		const orDoubt = doubts.find((d) => d.key === "Or" && d.code === "out_of_frame");
		assert.ok(orDoubt);
		assert.deepEqual(orDoubt.affectedFollowPoints, ["XiL", "XiR", "R2L", "R2R", "R4L", "R4R"]);
		assert.ok(orDoubt.messageRu.includes("ANS–Xi–Pm"));

		// Verify Gn itself does not redundantly list "Затронет зависимые ориентиры: Gn"
		const gnDoubts = evaluateCephLandmarkDoubts(
			{ ...CLASS_I_NORMAL_LANDMARKS_PRESET, Gn: { x: 120, y: 120 } },
			800,
			700,
			{ scaleMmPerPixel: 0.15 },
		);
		const gnDoubt = gnDoubts.find((d) => d.key === "Gn");
		assert.ok(gnDoubt);
		assert.equal(gnDoubt.messageRu.includes("Затронет зависимые ориентиры: Gn"), false);
		assert.ok(gnDoubt.messageRu.includes("Пересчитаются: SN-GoGn"));

		// Verify zero MINE-10 diagnostic phrasing leaks
		for (const d of [...doubts, ...gnDoubts]) {
			assert.equal(/диагноз|рекоменду|ИИ-диагностик|заключение ИИ/i.test(d.messageRu), false);
		}
	});
});

describe("Oraxis MIT parity: distal upper molar landmark Md (U6 + 7 mm)", () => {
	it("computes Md = U6 + 7 * (U6 - UIT)/norm across scales and facings, rejects degenerate inputs, and wires into table", () => {
		assert.equal(ORAXIS_MD_DISTAL_OFFSET_MM, 7.0);

		// Horizontal 3-4-5 diagonal from UIT(100,100) to U6(103,104) => norm=5, unit=(0.6, 0.8)
		const md1 = computeOraxisMdLandmarkFromU6AndUit({ x: 103, y: 104 }, { x: 100, y: 100 }, 1.0);
		assert.ok(md1);
		assert.ok(Math.abs(md1.point.x - (103 + 7 * 0.6)) < 1e-9);
		assert.ok(Math.abs(md1.point.y - (104 + 7 * 0.8)) < 1e-9);
		assert.equal(md1.offsetPx, 7.0);
		assert.equal(md1.noteRu, ORAXIS_MD_LANDMARK_NOTE_RU);

		// mmPerPx = 0.5 => shift is 14 px (= 7 mm)
		const mdHalf = computeOraxisMdLandmarkFromU6AndUit({ x: 200, y: 300 }, { x: 100, y: 300 }, 0.5);
		assert.ok(mdHalf);
		assert.ok(Math.abs(mdHalf.point.x - 214) < 1e-9);
		assert.ok(Math.abs(mdHalf.point.y - 300) < 1e-9);
		assert.equal(mdHalf.offsetPx, 14);

		// Mirror / facing left: U6 is left of UIT => shifts further left (distally)
		const mdLeft = computeOraxisMdLandmarkFromU6AndUit({ x: 100, y: 300 }, { x: 200, y: 300 }, 0.25);
		assert.ok(mdLeft);
		assert.ok(Math.abs(mdLeft.point.x - 72) < 1e-9);
		assert.equal(mdLeft.offsetPx, 28);

		// Degenerate zero-length vector & invalid scales => null
		assert.equal(computeOraxisMdLandmarkFromU6AndUit({ x: 50, y: 50 }, { x: 50, y: 50 }, 0.2), null);
		assert.equal(computeOraxisMdLandmarkFromU6AndUit({ x: 50, y: 50 }, { x: 50 + 5e-7, y: 50 }, 0.2), null);
		assert.equal(computeOraxisMdLandmarkFromU6AndUit({ x: 100, y: 100 }, { x: 50, y: 100 }, 0), null);
		assert.equal(computeOraxisMdLandmarkFromU6AndUit({ x: 100, y: 100 }, { x: 50, y: 100 }, -0.5), null);
		assert.equal(computeOraxisMdLandmarkFromU6AndUit({ x: 100, y: 100 }, { x: 50, y: 100 }, Number.NaN), null);
		assert.equal(computeOraxisMdLandmarkFromU6AndUit({ x: 100, y: 100 }, { x: 50, y: 100 }, undefined), null);
		assert.equal(computeOraxisMdLandmarkFromU6AndUit({ x: 100, y: 100 }, { x: 50, y: 100 }, 1e-308), null);

		// Live wiring in buildExtendedCephTable surfaces Md note on ricketts_u6_to_ptv hint
		const table = buildExtendedCephTable({
			landmarks: CLASS_I_NORMAL_LANDMARKS_PRESET,
			scaleMmPerPixel: 0.2,
			u6Point: { x: 350, y: 400 },
		});
		const u6Row = table.primaryGroups.flatMap((g) => g.rows).find((r) => r.id === "ricketts_u6_to_ptv");
		assert.ok(u6Row?.hintRu?.includes("Md рассчитана"));
		assert.ok(u6Row?.hintRu?.includes(ORAXIS_MD_LANDMARK_NOTE_RU));
	});
});
