import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CbctVoxelVolume, Point2D, Point3D } from "../../../cbctMprMath";
import { ORAXIS_TEETH_ANTHROPOMETRY_MM, TOOTH_QA_OVERLAP_THRESHOLD } from "../../cbctToothAxisSegmentation";
import {
	deriveAdaptiveMetalBaselineLevels,
	extractPanoramicBandStrip,
	findCrownSeamCutsDp,
	sampleArchSplineUniform,
} from "../archCrownSeamDp";
import { resolveAdaptiveMetalThresholdHu } from "../../cbctToothAxisSegmentation";
import {
	buildCanonicalOraxisArchSlots,
	computeFdiWidthMismatchCost,
	detectDuplicateFdiConflicts,
	numberArchSegmentsFdiDp,
} from "../archToothFdiDp";
import {
	POLAR_MAX_NODES,
	classifyArchToothStructure,
	detectMultiRootsInTooth,
	runPolarToothContourPass,
} from "../archToothPolarAndRoots";
import {
	ENSEMBLE_APART_GAP_MM,
	ENSEMBLE_SINGLE_WAY_GAP_MM,
	estimateFullArchWorkingMemoryBytes,
	fuseToothConsensusSdf,
	segmentFullArchTeethEnsemble,
	type FullArchToothEntry,
	type ToothPassCandidate,
} from "../archToothSdfEnsemble";
import { CbctFullArchToothMapPanel } from "../CbctFullArchToothMapPanel";
import { runFullArchToothMapCheck } from "../../cbctTools3DActions";

function makeVolume(
	width: number,
	height: number,
	depth: number,
	spacingMm: { x: number; y: number; z: number },
	originMm: { x: number; y: number; z: number },
	fillFn: (wx: number, wy: number, wz: number) => number,
): CbctVoxelVolume {
	const data = new Int16Array(width * height * depth);
	let minHU = 32767;
	let maxHU = -32768;
	for (let z = 0; z < depth; z++) {
		const wz = originMm.z + z * spacingMm.z;
		for (let y = 0; y < height; y++) {
			const wy = originMm.y + y * spacingMm.y;
			for (let x = 0; x < width; x++) {
				const wx = originMm.x + x * spacingMm.x;
				const v = Math.round(fillFn(wx, wy, wz));
				data[z * width * height + y * width + x] = v;
				if (v < minHU) minHU = v;
				if (v > maxHU) maxHU = v;
			}
		}
	}
	return {
		id: "full-arch-test-vol",
		dimensions: { width, height, depth },
		spacingMm,
		originMm,
		physicalSizeMm: {
			x: width * spacingMm.x,
			y: height * spacingMm.y,
			z: depth * spacingMm.z,
		},
		data,
		minHU,
		maxHU,
		isCalibrated: true,
		isDisposed: false,
	};
}

const STRAIGHT_ARCH: readonly Point2D[] = [
	{ x: -18, y: 0 },
	{ x: 0, y: 0 },
	{ x: 18, y: 0 },
];

describe("Helium-219: Panoramic DP crown seam separation (find_cuts)", () => {
	it("splits two densely contacting crowns along the interproximal valley and respects AbortSignal", () => {
		const vol = makeVolume(80, 32, 48, { x: 0.5, y: 0.5, z: 0.5 }, { x: -20, y: -8, z: -12 }, (wx, wy, wz) => {
			if (Math.abs(wz) > 9.5 || Math.abs(wy) > 3.5) return -900;
			const dLeft = Math.hypot(wx + 4.0, wy);
			const dRight = Math.hypot(wx - 4.0, wy);
			if (dLeft <= 3.6 || dRight <= 3.6) {
				// Narrow contact dip right at x = 0 mm
				if (Math.abs(wx) < 0.7) return 750;
				return wz >= 3.0 ? 2100 : 1450;
			}
			// Faint touching enamel bridge so crowns belong to a single connected run
			if (Math.abs(wx) <= 1.0 && Math.abs(wy) <= 1.6 && wz >= 1.0 && wz <= 7.0) {
				return 820;
			}
			return -900;
		});

		const strip = extractPanoramicBandStrip(vol, STRAIGHT_ARCH, {
			stepMm: 0.4,
			heightMm: 19.0,
			planeZMm: 0,
			crownDirection: "+z",
			dentineHu: 1400,
		});
		assert.ok(strip, "Expected valid panoramic strip");
		const res = findCrownSeamCutsDp(strip);
		assert.equal(res.ok, true);
		if (!res.ok) return;

		assert.ok(res.cuts.length >= 1, `Expected at least 1 DP seam cut, got ${res.cuts.length}`);
		assert.equal(res.segments.length, 2, `Expected 2 separated crown segments, got ${res.segments.length}`);
		const cutArc = res.cuts[0]?.arcMm ?? 0;
		const midArc = res.totalArchLengthMm * 0.5;
		assert.ok(Math.abs(cutArc - midArc) <= 2.2, `Expected cut near contact midline ${midArc}, got ${cutArc}`);

		// Mutation check: uniform merged block without valley must yield different cut structure or fewer cuts
		const solidVol = makeVolume(80, 32, 48, { x: 0.5, y: 0.5, z: 0.5 }, { x: -20, y: -8, z: -12 }, (wx, wy, wz) => {
			if (Math.abs(wz) <= 9.0 && Math.abs(wy) <= 3.0 && Math.abs(wx) <= 7.5) return 1500;
			return -900;
		});
		const solidStrip = extractPanoramicBandStrip(solidVol, STRAIGHT_ARCH, {
			stepMm: 0.4,
			heightMm: 19.0,
			planeZMm: 0,
			dentineHu: 1400,
		});
		assert.ok(solidStrip);
		const solidRes = findCrownSeamCutsDp(solidStrip, { maxToothWidthMm: 22.0 });
		assert.equal(solidRes.ok, true);
		if (solidRes.ok) {
			assert.equal(solidRes.cuts.length, 0, "Uniform block without dip should not invent a fake valley cut");
			assert.equal(solidRes.segments.length, 1);
		}

		// Aborted signal returns honest ABORTED failure
		const ac = new AbortController();
		ac.abort();
		assert.equal(extractPanoramicBandStrip(vol, STRAIGHT_ARCH, { signal: ac.signal }), null);
		const abortedSeam = findCrownSeamCutsDp(strip, { signal: ac.signal });
		assert.equal(abortedSeam.ok, false);
		if (!abortedSeam.ok) assert.equal(abortedSeam.code, "ABORTED");

		// Empty air volume returns EMPTY_STRIP
		const airVol = makeVolume(32, 16, 16, { x: 0.5, y: 0.5, z: 0.5 }, { x: -16, y: -4, z: -4 }, () => -950);
		const airStrip = extractPanoramicBandStrip(airVol, STRAIGHT_ARCH, { stepMm: 0.5, heightMm: 8.0, planeZMm: 0 });
		assert.ok(airStrip);
		const emptyRes = findCrownSeamCutsDp(airStrip);
		assert.equal(emptyRes.ok, false);
		if (!emptyRes.ok) assert.equal(emptyRes.code, "EMPTY_STRIP");
		assert.ok(sampleArchSplineUniform([], 0.4).length === 0);

		// Affine invariance (+1024 / x2.5) on extractPanoramicBandStrip without hardcoded HU
		const makeAff = (scale: number, shift: number) =>
			makeVolume(44, 24, 32, { x: 0.5, y: 0.5, z: 0.5 }, { x: -11, y: -6, z: -8 }, (wx, wy, wz) => {
				const base = Math.hypot(wx, wy) <= 2.4 && Math.abs(wz) <= 6 ? (wz >= 4.0 ? 3600 : 1400) : -900;
				return base * scale + shift;
			});
		const baseStrip = extractPanoramicBandStrip(makeAff(1, 0), [{ x: -8, y: 0 }, { x: 8, y: 0 }], {
			stepMm: 0.5,
			heightMm: 14,
			planeZMm: 0,
		});
		const shiftedStrip = extractPanoramicBandStrip(makeAff(1, 1024), [{ x: -8, y: 0 }, { x: 8, y: 0 }], {
			stepMm: 0.5,
			heightMm: 14,
			planeZMm: 0,
		});
		const scaledStrip = extractPanoramicBandStrip(makeAff(2.5, 0), [{ x: -8, y: 0 }, { x: 8, y: 0 }], {
			stepMm: 0.5,
			heightMm: 14,
			planeZMm: 0,
		});
		assert.ok(baseStrip && shiftedStrip && scaledStrip);
		assert.ok(Number.isFinite(baseStrip.metalThresholdHuUsed));
		assert.ok(Math.abs(shiftedStrip.metalThresholdHuUsed - (baseStrip.metalThresholdHuUsed + 1024)) <= 5);
		assert.ok(Math.abs(scaledStrip.metalThresholdHuUsed - baseStrip.metalThresholdHuUsed * 2.5) <= 10);

		// Degenerate / dentine <= air guards
		assert.equal(deriveAdaptiveMetalBaselineLevels(undefined), undefined);
		assert.equal(
			resolveAdaptiveMetalThresholdHu(1400, undefined, { air: 1500, dentine: 1000 }),
			Math.round(1400 * 2.2),
		);
	});

	it("separates a metallic implant/crown from its adjacent natural tooth via metal edge weighting", () => {
		const vol = makeVolume(80, 32, 48, { x: 0.5, y: 0.5, z: 0.5 }, { x: -20, y: -8, z: -12 }, (wx, wy, wz) => {
			if (Math.abs(wz) > 9.0 || Math.abs(wy) > 3.2) return -900;
			// Natural tooth on left at x = -4.2 (1450 HU)
			if (Math.hypot(wx + 4.2, wy) <= 3.0) return 1450;
			// Metallic implant fixture on right at x = +4.0 (4000 HU > 2.2 * 1400)
			if (Math.hypot(wx - 4.0, wy) <= 2.5) return 4000;
			// Touching crown contact halo at x = -0.5..+1.5
			if (wx >= -1.2 && wx <= 1.6 && Math.abs(wy) <= 1.6 && wz >= 0 && wz <= 6) return 900;
			return -900;
		});

		const strip = extractPanoramicBandStrip(vol, STRAIGHT_ARCH, {
			stepMm: 0.4,
			heightMm: 19.0,
			planeZMm: 0,
			dentineHu: 1400,
		});
		assert.ok(strip);
		const res = findCrownSeamCutsDp(strip);
		assert.equal(res.ok, true);
		if (!res.ok) return;
		assert.ok(res.segments.length >= 2, `Expected natural tooth + implant to separate, got ${res.segments.length}`);
		const metalSegs = res.segments.filter((s) => s.isMetalDominant);
		const naturalSegs = res.segments.filter((s) => !s.isMetalDominant);
		assert.ok(metalSegs.length >= 1, "Expected at least one metal-dominant implant segment");
		assert.ok(naturalSegs.length >= 1, "Expected natural tooth preserved separately");
	});
});

describe("Helium-219: Oraxis DP FDI tooth numbering", () => {
	it("distinguishes upper vs lower WIDE tables, skips missing wisdom teeth cheaply (0.3), and preserves gap numbering", () => {
		// Verify canonical tables directly link to ORAXIS_TEETH_ANTHROPOMETRY_MM
		const upperSlots = buildCanonicalOraxisArchSlots("upper");
		const lowerSlots = buildCanonicalOraxisArchSlots("lower");
		assert.equal(upperSlots.length, 16);
		assert.equal(lowerSlots.length, 16);
		assert.equal(upperSlots[7]?.fdi, 11);
		assert.equal(upperSlots[8]?.fdi, 21);
		assert.equal(lowerSlots[7]?.fdi, 41);
		assert.equal(lowerSlots[8]?.fdi, 31);
		assert.equal(upperSlots[7]?.expectedWidthMm, 8.5);
		assert.equal(lowerSlots[7]?.expectedWidthMm, 5.0);
		assert.equal(upperSlots[0]?.missingPenalty, 0.3);
		assert.equal(upperSlots[7]?.missingPenalty, 4.0);
		assert.equal(ORAXIS_TEETH_ANTHROPOMETRY_MM.WIDE.upper[0], 8.5);
		assert.equal(ORAXIS_TEETH_ANTHROPOMETRY_MM.WIDE.lower[0], 5.0);

		// 14 upper teeth (missing 18 & 28) -> must skip 18 and 28, NOT central incisors or molars
		const mid = 80;
		const upper14 = upperSlots.slice(1, 15).map((slot, idx) => ({
			id: idx,
			centerArcMm: mid + slot.expectedOffsetFromMidMm,
			widthMdMm: slot.expectedWidthMm,
		}));
		const numUpper14 = numberArchSegmentsFdiDp(upper14, {
			arch: "upper",
			totalArchLengthMm: 160,
			midlineArcMm: mid,
		});
		assert.equal(numUpper14.assignments.length, 14);
		assert.deepEqual(numUpper14.missingFdis, [18, 28]);
		assert.deepEqual(numUpper14.duplicateFdis, []);
		assert.equal(numUpper14.assignments[0]?.fdi, 17);
		assert.equal(numUpper14.assignments[13]?.fdi, 27);

		// Missing lower first molar (46) + metal implant in slot 36 -> zero shift!
		const lowerGap = lowerSlots
			.filter((s) => s.fdi !== 46 && s.fdi !== 48 && s.fdi !== 38)
			.map((slot, idx) => ({
				id: idx,
				centerArcMm: mid + slot.expectedOffsetFromMidMm,
				widthMdMm: slot.fdi === 36 ? 4.4 : slot.expectedWidthMm,
				isImplant: slot.fdi === 36,
				hasRightGap: slot.fdi === 47,
				hasLeftGap: slot.fdi === 37 ? false : slot.fdi === 45,
			}));
		const numLowerGap = numberArchSegmentsFdiDp(lowerGap, {
			arch: "lower",
			totalArchLengthMm: 160,
			midlineArcMm: mid,
		});
		const fdis = numLowerGap.assignments.map((a) => a.fdi);
		assert.ok(fdis.includes(45), "45 must stay 45");
		assert.ok(fdis.includes(47), "47 must stay 47 without shifting to 46");
		assert.ok(fdis.includes(36), "Narrow implant in 36 must stay 36");
		assert.ok(numLowerGap.missingFdis.includes(46));
		assert.ok(
			computeFdiWidthMismatchCost(4.4, "lower", 6, true) < computeFdiWidthMismatchCost(4.4, "lower", 6, false),
			"Implant under-width penalty must be relaxed compared to natural crown",
		);

		// Duplicate conflict detection helper
		const dups = detectDuplicateFdiConflicts([{ fdi: 16 }, { fdi: 15 }, { fdi: 16 }, { fdi: 26 }]);
		assert.deepEqual(dups, [16]);

		// Empty input handled gracefully
		const emptyRes = numberArchSegmentsFdiDp([], { arch: "upper", totalArchLengthMm: 120 });
		assert.equal(emptyRes.assignments.length, 0);
		assert.equal(emptyRes.missingFdis.length, 16);
		assert.ok(emptyRes.warningsRu.length > 0);
	});

	it("flags ambiguous low-confidence numbering when segment width sharply disagrees with slot", () => {
		const res = numberArchSegmentsFdiDp(
			[
				{ id: 0, centerArcMm: 48, widthMdMm: 5.2 },
				{ id: 1, centerArcMm: 55, widthMdMm: 5.2 },
			],
			{ arch: "upper", totalArchLengthMm: 100, midlineArcMm: 50 },
		);
		assert.equal(res.assignments.length, 2);
		assert.ok(
			res.assignments.some((a) => a.lowConfidence && a.warningRu !== null),
			"Ambiguous undersized pair should flag lowConfidence warning",
		);
	});
});

describe("Helium-219: Polar contour pass, multi-root detector & implant/pontic classification", () => {
	it("extracts bounded polar contour nodes (<= 900), detects 3 upper molar roots and 2 lower molar roots", () => {
		// Upper molar phantom with 3 distinct roots matching Oraxis offsets
		const upperMolarVol = makeVolume(44, 44, 56, { x: 0.4, y: 0.4, z: 0.4 }, { x: -8.8, y: -8.8, z: -11.2 }, (wx, wy, wz) => {
			if (wz <= -1.0 && wz >= -8.0 && Math.hypot(wx, wy) <= 4.4) {
				return 1800; // crown down (-Z)
			}
			if (wz > -1.0 && wz <= 9.5) {
				const r1 = Math.hypot(wx - 2.6, wy - 2.0);
				const r2 = Math.hypot(wx + 2.6, wy - 2.4);
				const r3 = Math.hypot(wx + 0.2, wy + 3.3);
				if (r1 <= 1.6 || r2 <= 1.6 || r3 <= 1.7) return 1450;
				return 320; // alveolar trabecular bone
			}
			return -900;
		});

		const polar = runPolarToothContourPass(upperMolarVol, { x: 0, y: 0, z: -2.0 }, {
			arch: "upper",
			crownDirection: "-z",
			expectedLengthMm: 20,
			dentineHu: 1400,
		});
		assert.equal(polar.ok, true);
		if (!polar.ok) return;
		assert.ok(polar.nodeCount <= POLAR_MAX_NODES);
		assert.ok(polar.surfacePointsMm.length >= 20);

		const upperRoots = detectMultiRootsInTooth(upperMolarVol, {
			centroidMm: { x: 0, y: 0, z: 0 },
			longAxisUnit: { x: 0, y: 0, z: -1 },
			rootApexMm: { x: 0, y: 0, z: 9.0 },
			lengthMm: 18,
			arch: "upper",
			toothNumber: 6,
			dentineHu: 1400,
		});
		assert.equal(upperRoots.expectedRootCount, 3);
		assert.equal(upperRoots.detectedRootCount, 3);
		assert.equal(upperRoots.isMultiRootDoubtful, false);

		// Lower molar phantom with 2 roots at ±2.7 mm
		const lowerMolarVol = makeVolume(44, 44, 56, { x: 0.4, y: 0.4, z: 0.4 }, { x: -8.8, y: -8.8, z: -11.2 }, (wx, wy, wz) => {
			if (wz >= 1.0 && wz <= 8.0 && Math.hypot(wx, wy) <= 4.5) return 1800;
			if (wz < 1.0 && wz >= -9.5) {
				if (Math.hypot(wx + 2.7, wy) <= 1.8 || Math.hypot(wx - 2.7, wy) <= 1.8) return 1450;
				return 320;
			}
			return -900;
		});
		const lowerRoots = detectMultiRootsInTooth(lowerMolarVol, {
			centroidMm: { x: 0, y: 0, z: 0 },
			longAxisUnit: { x: 0, y: 0, z: 1 },
			rootApexMm: { x: 0, y: 0, z: -9.0 },
			lengthMm: 18,
			arch: "lower",
			toothNumber: 6,
			dentineHu: 1400,
		});
		assert.equal(lowerRoots.expectedRootCount, 2);
		assert.equal(lowerRoots.detectedRootCount, 2);
		assert.equal(lowerRoots.isMultiRootDoubtful, false);

		// Doubtful single-blob molar marks isMultiRootDoubtful honestly
		const singleBlobVol = makeVolume(40, 40, 48, { x: 0.4, y: 0.4, z: 0.4 }, { x: -8, y: -8, z: -9.6 }, (wx, wy, wz) => {
			if (Math.hypot(wx, wy) <= 2.2 && Math.abs(wz) <= 8.0) return 1450;
			return -900;
		});
		const doubtful = detectMultiRootsInTooth(singleBlobVol, {
			centroidMm: { x: 0, y: 0, z: 0 },
			longAxisUnit: { x: 0, y: 0, z: 1 },
			rootApexMm: { x: 0, y: 0, z: -8.0 },
			lengthMm: 16,
			arch: "upper",
			toothNumber: 6,
			dentineHu: 1400,
		});
		assert.equal(doubtful.expectedRootCount, 3);
		assert.ok(doubtful.detectedRootCount < 3);
		assert.equal(doubtful.isMultiRootDoubtful, true);
		assert.ok(doubtful.noteRu?.includes("Корни плохо разделяются"));

		// Structure classification bridge: adaptive 2.2×dentineHu classifies implant vs pontic vs natural
		const implantVol = makeVolume(48, 48, 48, { x: 0.4, y: 0.4, z: 0.5 }, { x: -9.6, y: -9.6, z: -12 }, (wx, wy, wz) => {
			if (Math.hypot(wx, wy) <= 2.0 && wz >= -6.0 && wz <= 4.0) return 4000;
			if (wz <= 4.0 && Math.abs(wx) <= 8.0 && Math.abs(wy) <= 8.0) return 500;
			return -950;
		});
		assert.equal(classifyArchToothStructure(implantVol, { x: 0, y: 0, z: -1 }, { dentineHu: 1400 }).kind, "implant");

		const ponticVol = makeVolume(48, 48, 48, { x: 0.4, y: 0.4, z: 0.5 }, { x: -9.6, y: -9.6, z: -12 }, (wx, wy, wz) => {
			if (Math.hypot(wx, wy) <= 3.5 && wz >= 2.0 && wz <= 9.0) return 1800;
			if (wz <= -2.0) return 500;
			return -950;
		});
		assert.equal(classifyArchToothStructure(ponticVol, { x: 0, y: 0, z: 5.5 }, { dentineHu: 1400 }).kind, "pontic");

		const ac = new AbortController();
		ac.abort();
		assert.equal(runPolarToothContourPass(upperMolarVol, { x: 0, y: 0, z: 0 }, { signal: ac.signal }).ok, false);
	});
});

describe("Helium-219: 3-pass SDF consensus ensemble, QA flags & RAM budget", () => {
	it("sets gapMm = 9.0 on single-pass teeth, warns on disagreement > 0.8 mm, and honors RAM cap", () => {
		const vol = makeVolume(40, 40, 48, { x: 0.5, y: 0.5, z: 0.5 }, { x: -10, y: -10, z: -12 }, (wx, wy, wz) => {
			if (Math.hypot(wx, wy) <= 2.6 && Math.abs(wz) <= 9.0) return 1450;
			return -900;
		});

		const baseCand: ToothPassCandidate = {
			pass: "axes",
			centroidMm: { x: 0, y: 0, z: 0 },
			longAxisUnit: { x: 0, y: 0, z: 1 },
			rootApexMm: { x: 0, y: 0, z: -9 },
			crownEndMm: { x: 0, y: 0, z: 9 },
			lengthMm: 18,
			widthMm: 5.2,
			thicknessMm: 5.2,
			tiltFromVerticalDeg: 0,
			elongationRatio: 3.0,
			hasMetalArtifact: false,
			voxelIndices: Int32Array.from([1, 2, 3]),
		};
		const single = fuseToothConsensusSdf([baseCand], vol);
		assert.ok(single);
		assert.equal(single.ways, 1);
		assert.equal(single.gapMm, ENSEMBLE_SINGLE_WAY_GAP_MM);
		assert.ok(single.warningsRu.some((w) => w.includes("Зуб виден плохо")));

		const shifted: ToothPassCandidate = {
			...baseCand,
			pass: "polar",
			centroidMm: { x: 1.8, y: 0, z: 0 },
			widthMm: 6.4,
		};
		const disagree = fuseToothConsensusSdf([baseCand, shifted], vol);
		assert.ok(disagree);
		assert.equal(disagree.ways, 2);
		assert.ok(disagree.gapMm > ENSEMBLE_APART_GAP_MM, `Expected gapMm > 0.8, got ${disagree.gapMm}`);
		assert.ok(disagree.warningsRu.some((w) => w.includes("Граница зуба местами видна плохо")));

		// Working memory estimate stays under 4 MB even at upper caps (safe for 4 GB RAM / HDD hosts)
		const memBytes = estimateFullArchWorkingMemoryBytes(180_000, 45_000);
		assert.ok(memBytes < 4 * 1024 * 1024, `Working RAM estimate too high: ${memBytes} bytes`);
	});

	it("runs full end-to-end pipeline with implant, lying tooth (>=50°), single-pass mode, coarse refusal & AbortSignal", () => {
		const rad60 = (60 * Math.PI) / 180;
		const sin60 = Math.sin(rad60);
		const cos60 = Math.cos(rad60);

		const archVol = makeVolume(112, 36, 52, { x: 0.5, y: 0.5, z: 0.5 }, { x: -28, y: -9, z: -13 }, (wx, wy, wz) => {
			// Tooth 1: natural tooth at x = -16 mm
			if (Math.hypot(wx + 16, wy) <= 2.4 && wz >= -9.0 && wz <= 9.0) return wz >= 3 ? 2100 : 1450;
			// Tooth 2: titanium implant fixture in bone at x = -2 mm
			if (Math.hypot(wx + 2, wy) <= 2.0 && wz >= -7.0 && wz <= 5.0) return 4100;
			// Tooth 3: steeply lying tooth (60°) at x = +15 mm
			const dx = wx - 15;
			const along = dx * sin60 + wz * cos60;
			const perp = dx * cos60 - wz * sin60;
			if (Math.abs(along) <= 7.5 && Math.hypot(perp, wy) <= 2.2) return 1500;
			// Alveolar bone base around root zone
			if (wz <= 2.0 && wz >= -10.0 && Math.abs(wy) <= 6.5 && Math.abs(wx) <= 24.0) return 420;
			return -950;
		});

		const archPts: Point2D[] = [
			{ x: -24, y: 0 },
			{ x: 0, y: 0 },
			{ x: 24, y: 0 },
		];

		const res = segmentFullArchTeethEnsemble(archVol, {
			arch: "lower",
			archPointsMm: archPts,
			planeZMm: 0,
			crownDirection: "+z",
			dentineHu: 1400,
		});
		assert.equal(res.ok, true, res.ok ? "" : res.messageRu);
		if (!res.ok) return;
		assert.ok(res.teeth.length >= 2, `Expected >=2 detected teeth, got ${res.teeth.length}`);
		assert.ok(res.teeth.some((t) => t.structureKind === "implant"), "Expected implant detection on arch");
		assert.ok(
			res.teeth.some((t) => t.warningsRu.some((w) => w.includes("Зуб лежит необычно"))),
			"Expected lying tooth (>=50°) warning",
		);
		assert.ok(res.peakWorkingBytes < 4 * 1024 * 1024);

		// Single-pass run sets gapMm = 9.0 and simplified note
		const singlePass = segmentFullArchTeethEnsemble(archVol, {
			arch: "lower",
			archPointsMm: archPts,
			planeZMm: 0,
			dentineHu: 1400,
			enabledPasses: ["axes"],
		});
		assert.equal(singlePass.ok, true);
		if (singlePass.ok) {
			assert.ok(singlePass.teeth.every((t) => t.ways === 1 && t.gapMm === 9.0));
			assert.ok(singlePass.simplifiedNotesRu.length > 0);
		}

		// Coarse spacing refusal (> 0.6 mm)
		const coarseVol = makeVolume(16, 16, 16, { x: 0.8, y: 0.8, z: 0.8 }, { x: -6, y: -6, z: -6 }, () => 800);
		const coarseRes = runFullArchToothMapCheck(coarseVol);
		assert.equal(coarseRes.ok, false);
		if (!coarseRes.ok) {
			assert.equal(coarseRes.code, "VOXEL_SPACING_TOO_COARSE");
			assert.ok(coarseRes.messageRu.includes("0,80 мм"));
		}

		// Mid-run AbortSignal stops cleanly via onProgress
		const ac = new AbortController();
		const aborted = segmentFullArchTeethEnsemble(archVol, {
			arch: "lower",
			archPointsMm: archPts,
			planeZMm: 0,
			dentineHu: 1400,
			signal: ac.signal,
			onProgress: (ev) => {
				if (ev.phase === "segment") ac.abort();
			},
		});
		assert.equal(aborted.ok, false);
		if (!aborted.ok) assert.equal(aborted.code, "ABORTED");
	});

	it("verifies overlap > 0.08 flag logic when two neighboring consensus masks overlap", () => {
		const vol = makeVolume(60, 28, 44, { x: 0.5, y: 0.5, z: 0.5 }, { x: -15, y: -7, z: -11 }, (wx, wy, wz) => {
			if (Math.hypot(wx + 2.2, wy) <= 3.0 && Math.abs(wz) <= 8.0) return 1500;
			if (Math.hypot(wx - 2.2, wy) <= 3.0 && Math.abs(wz) <= 8.0) return 1500;
			return -950;
		});
		const res = segmentFullArchTeethEnsemble(vol, {
			arch: "lower",
			archPointsMm: [{ x: -12, y: 0 }, { x: 12, y: 0 }],
			planeZMm: 0,
			dentineHu: 1400,
			enabledPasses: ["axes", "polar"],
		});
		assert.equal(res.ok, true);
		if (!res.ok) return;
		for (const tooth of res.teeth) {
			if (tooth.overlapFraction > TOOTH_QA_OVERLAP_THRESHOLD) {
				assert.equal(tooth.overlapFlag, true);
				assert.ok(tooth.warningsRu.some((w) => w.includes("Заходит в соседний зуб")));
			}
		}
	});
});

describe("Helium-219: CbctFullArchToothMapPanel SSR smoke & anti-jargon check", () => {
	const forbiddenUiJargon = [
		/teethseg/i,
		/teethaxes/i,
		/teethpolar/i,
		/teethshed/i,
		/\bSDF\b/,
		/\bDP\b/,
		/watershed/i,
		/Viterbi/i,
		/\bUUID\b/i,
		/\bAPI\b/,
		/\bHU\b/,
		/\bPCA\b/,
		/Oraxis/i,
		/1 клик/i,
		/диагноз|перелом|кариес|периодонтит|пульпит|киста|аденти/i,
	];

	const sampleTooth: FullArchToothEntry = {
		segmentId: 0,
		fdi: 46,
		toothNumber: 6,
		quadrant: 4,
		structureKind: "natural",
		centroidMm: { x: 0, y: 0, z: 0 } satisfies Point3D,
		longAxisUnit: { x: 0, y: 0, z: 1 },
		rootApexMm: { x: 0, y: 0, z: -10 },
		crownEndMm: { x: 0, y: 0, z: 10 },
		lengthMm: 20.5,
		widthMm: 10.8,
		thicknessMm: 10.2,
		tiltFromVerticalDeg: 8.4,
		elongationRatio: 2.1,
		ways: 3,
		passesFound: ["axes", "polar", "shed"],
		gapMm: 0.4,
		hasMetalArtifact: false,
		overlapFraction: 0,
		overlappingFdi: null,
		overlapFlag: false,
		lowFdiConfidence: false,
		conflictDuplicateFdi: false,
		fdiConfidence: 0.94,
		qualityFlags: [],
		roots: {
			expectedRootCount: 2,
			detectedRootCount: 2,
			roots: [],
			isMultiRootDoubtful: false,
			noteRu: null,
		},
		consensusVoxelIndices: new Int32Array(0),
		warningsRu: [],
		hasAttentionFlag: false,
	};

	it("renders idle, running, error, and done states with zero disabled buttons and zero dev jargon", () => {
		const idleHtml = renderToStaticMarkup(
			React.createElement(CbctFullArchToothMapPanel, { volume: null }),
		);
		const runningHtml = renderToStaticMarkup(
			React.createElement(CbctFullArchToothMapPanel, {
				volume: null,
				initialStatus: "running",
				initialProgress: { phase: "seams", current: 2, total: 5, labelRu: "Ищу контакты между коронками" },
			}),
		);
		const errorHtml = renderToStaticMarkup(
			React.createElement(CbctFullArchToothMapPanel, {
				volume: null,
				initialStatus: "error",
				initialErrorRu: "Сначала загрузите снимок КТ, чтобы построить карту зубов дуги.",
			}),
		);
		const doneHtml = renderToStaticMarkup(
			React.createElement(CbctFullArchToothMapPanel, {
				volume: null,
				initialResult: {
					ok: true,
					arch: "lower",
					teeth: [
						sampleTooth,
						{
							...sampleTooth,
							segmentId: 1,
							fdi: 36,
							structureKind: "implant",
							warningsRu: ["Плотный металлический цилиндр в кости, похожий на имплантат. Проверьте контур на срезах."],
							hasAttentionFlag: true,
						},
						{
							...sampleTooth,
							segmentId: 2,
							fdi: 37,
							structureKind: "pontic",
							overlapFlag: true,
							warningsRu: ["Заходит в соседний зуб 36."],
							hasAttentionFlag: true,
						},
					],
					missingFdis: [48, 38],
					unassignedSegmentIds: [],
					duplicateFdis: [],
					seamCount: 2,
					midlineArcMm: 45,
					metalThresholdHuUsed: 3080,
					peakWorkingBytes: 1_500_000,
					elapsedMs: 120,
					warningsRu: [],
					simplifiedNotesRu: [],
				},
			}),
		);

		assert.ok(idleHtml.includes("Построить карту зубов"));
		assert.ok(runningHtml.includes("Ищу контакты между коронками"));
		assert.ok(runningHtml.includes("Остановить расчёт"));
		assert.ok(errorHtml.includes("Повторить"));
		assert.ok(doneHtml.includes("Зуб 46"));
		assert.ok(doneHtml.includes("Имплантат"));
		assert.ok(doneHtml.includes("Навесная коронка"));
		assert.ok(doneHtml.includes("Не найдены на дуге: 48, 38"));

		for (const html of [idleHtml, runningHtml, errorHtml, doneHtml]) {
			assert.equal(/\bdisabled(?:=""|="disabled")?(?=[\s>])/.test(html), false, "No button may be disabled");
			assert.equal(html.includes("..."), false, "No ellipses allowed in panel text");
			for (const rx of forbiddenUiJargon) {
				assert.equal(rx.test(html), false, `Forbidden jargon/diagnosis ${rx} found in panel HTML`);
			}
		}
	});
});
