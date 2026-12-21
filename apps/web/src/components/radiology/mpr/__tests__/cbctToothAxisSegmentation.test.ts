import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CbctVoxelVolume, Point3D } from "../../cbctMprMath";
import {
	ADAPTIVE_METAL_MAX_HU,
	ADAPTIVE_METAL_MIN_HU,
	DEFAULT_TOOTH_METAL_HU,
	ORAXIS_TEETH_ANTHROPOMETRY_MM,
	TOOTH_QA_LENGTH_MAX_RATIO,
	TOOTH_QA_LENGTH_MIN_RATIO,
	TOOTH_QA_LYING_TILT_DEG,
	TOOTH_QA_OVERLAP_THRESHOLD,
	TOOTH_QA_WIDTH_MAX_RATIO,
	TOOTH_QA_WIDTH_MIN_RATIO,
	checkSegmentedToothQuality,
	classifySegmentedStructureKind,
	computeToothMaskOverlapFraction,
	getFdiToothExpectedDimensions,
	jacobiEigenSymmetric3x3,
	resolveAdaptiveMetalThresholdHu,
	segmentAdjacentTeethWatershed,
	segmentToothAndAxis,
} from "../cbctToothAxisSegmentation";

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
				const v = fillFn(wx, wy, wz);
				data[z * width * height + y * width + x] = v;
				if (v < minHU) minHU = v;
				if (v > maxHU) maxHU = v;
			}
		}
	}
	return {
		id: "tooth-axis-test",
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
		isDisposed: false,
	};
}

function pointToSegmentDistAndProj(
	p: Point3D,
	center: Point3D,
	axis: Point3D,
): { radialDist: number; axialProj: number } {
	const dx = p.x - center.x;
	const dy = p.y - center.y;
	const dz = p.z - center.z;
	const proj = dx * axis.x + dy * axis.y + dz * axis.z;
	const rx = dx - proj * axis.x;
	const ry = dy - proj * axis.y;
	const rz = dz - proj * axis.z;
	return { radialDist: Math.hypot(rx, ry, rz), axialProj: proj };
}

describe("CBCT-W6C: 3D Tooth Axis Segmentation, Metal Exclusion & Watershed", () => {
	it("recovers 20° tilted cylinder tooth axis (<= 3°) and 22mm length (<= 1.5mm) with anisotropic spacing", () => {
		const sx = 0.2;
		const sy = 0.2;
		const sz = 0.4;
		const origin = { x: -10, y: -10, z: -16 };
		// 100 x 100 x 80 -> 20 x 20 x 32 mm volume
		const tiltDeg = 20;
		const rad = (tiltDeg * Math.PI) / 180;
		const trueAxis: Point3D = { x: Math.sin(rad), y: 0, z: Math.cos(rad) };
		const center: Point3D = { x: 0, y: 0, z: 0 };
		const halfLen = 11.0; // total length = 22.0 mm
		const radius = 2.6;

		const vol = makeVolume(100, 100, 80, { x: sx, y: sy, z: sz }, origin, (wx, wy, wz) => {
			const { radialDist, axialProj } = pointToSegmentDistAndProj({ x: wx, y: wy, z: wz }, center, trueAxis);
			if (Math.abs(axialProj) <= halfLen && radialDist <= radius) {
				return axialProj > 5 ? 2100 : 1400; // enamel crown vs root dentin
			}
			return -200; // soft tissue / air
		});

		const res = segmentToothAndAxis(vol, center, {
			minToothHu: 600,
			metalThresholdHu: 3000,
			roiHalfExtentMm: { x: 10, y: 10, z: 14 },
		});
		assert.equal(res.ok, true);
		if (!res.ok) return;

		const dot = Math.max(
			-1,
			Math.min(1, res.longAxisUnit.x * trueAxis.x + res.longAxisUnit.y * trueAxis.y + res.longAxisUnit.z * trueAxis.z),
		);
		const angleErrorDeg = (Math.acos(Math.abs(dot)) * 180) / Math.PI;
		assert.ok(angleErrorDeg <= 3.0, `Expected angle error <= 3°, got ${angleErrorDeg.toFixed(2)}°`);
		assert.ok(
			Math.abs(res.tiltFromVerticalDeg - tiltDeg) <= 3.0,
			`Expected tilt ≈ ${tiltDeg}°, got ${res.tiltFromVerticalDeg.toFixed(2)}°`,
		);
		assert.ok(
			Math.abs(res.lengthMm - 22.0) <= 1.5,
			`Expected length ≈ 22mm, got ${res.lengthMm.toFixed(2)}mm`,
		);
		assert.equal(res.hasMetalArtifact, false);
		assert.equal(res.touchesBoundary, false);
		assert.ok(res.elongationRatio > 2.5);
	});

	it("separates two densely touching adjacent teeth with multi-seed geodesic watershed (zero overlap)", () => {
		// Two vertical teeth at x = -3.0 and x = +3.0, radius 3.1 (touching in the middle at x=0!)
		const origin = { x: -12, y: -8, z: -12 };
		const vol = makeVolume(60, 40, 48, { x: 0.4, y: 0.4, z: 0.5 }, origin, (wx, wy, wz) => {
			if (Math.abs(wz) > 9.0) return -300;
			const dLeft = Math.hypot(wx + 3.0, wy);
			const dRight = Math.hypot(wx - 3.0, wy);
			if (dLeft <= 2.9 || dRight <= 2.9) {
				// Slightly lower density in narrow contact bridge
				if (Math.abs(wx) < 0.5) return 800;
				return 1500;
			}
			return -200;
		});

		const res = segmentAdjacentTeethWatershed(
			vol,
			[
				{ x: -3.0, y: 0, z: 0 },
				{ x: 3.0, y: 0, z: 0 },
			],
			{ minToothHu: 600, metalThresholdHu: 3000, roiHalfExtentMm: { x: 8, y: 8, z: 12 } },
		);
		assert.equal(res.ok, true);
		if (!res.ok) return;

		assert.equal(res.clusters.length, 2);
		assert.equal(res.hasAnyOverlap, false);
		const c0 = res.clusters[0];
		const c1 = res.clusters[1];
		assert.ok(c0 && c1);

		// Verify strict disjointness of voxel index sets
		const set0 = new Set<number>(c0.voxelIndices);
		for (const idx of c1.voxelIndices) {
			assert.equal(set0.has(idx), false, `Found overlapping voxel ${idx} between adjacent teeth`);
		}

		// Each tooth centroid must stay on its own side (left < -1.5, right > +1.5)
		assert.ok(c0.centroidMm.x < -1.5, `Left centroid drifted: ${c0.centroidMm.x}`);
		assert.ok(c1.centroidMm.x > 1.5, `Right centroid drifted: ${c1.centroidMm.x}`);
		assert.ok(c0.tiltFromVerticalDeg <= 3.0);
		assert.ok(c1.tiltFromVerticalDeg <= 3.0);
	});

	it("excludes adjacent +4500 HU metal crown/post so long axis is not deflected", () => {
		const origin = { x: -12, y: -8, z: -12 };
		const vol = makeVolume(60, 40, 48, { x: 0.4, y: 0.4, z: 0.5 }, origin, (wx, wy, wz) => {
			// Vertical tooth root/body at (0, 0), z in [-9, +9], r = 2.4
			if (Math.abs(wz) <= 9.0 && Math.hypot(wx, wy) <= 2.4) {
				return 1450;
			}
			// Huge metallic restoration/wing at +X side touching the tooth crown (+4500 HU)
			if (wx >= 2.2 && wx <= 9.0 && Math.abs(wy) <= 3.0 && wz >= 3.0 && wz <= 9.5) {
				return 4500;
			}
			return -200;
		});

		const res = segmentToothAndAxis(vol, { x: 0, y: 0, z: 0 }, {
			minToothHu: 600,
			metalThresholdHu: 3000,
			roiHalfExtentMm: { x: 10, y: 8, z: 12 },
		});
		assert.equal(res.ok, true);
		if (!res.ok) return;

		assert.equal(res.hasMetalArtifact, true);
		assert.ok(res.metalVoxelCount > 0);
		assert.ok(res.warningsRu.some((w) => w.includes("металл")));
		// Axis MUST stay vertical (not dragged sideways toward +X metal block!)
		assert.ok(res.tiltFromVerticalDeg <= 3.0, `Metal deflected axis to ${res.tiltFromVerticalDeg}°`);
		assert.ok(Math.abs(res.centroidMm.x) < 0.8, `Metal pulled centroid X to ${res.centroidMm.x}`);
	});

	it("rejects air click, metal click, out-of-bounds, disposed volume, and AbortSignal cleanly", () => {
		const vol = makeVolume(20, 20, 20, { x: 0.5, y: 0.5, z: 0.5 }, { x: 0, y: 0, z: 0 }, (wx) =>
			wx >= 7 ? 4200 : -900,
		);

		const air = segmentToothAndAxis(vol, { x: 2, y: 2, z: 2 });
		assert.equal(air.ok, false);
		if (!air.ok) assert.equal(air.code, "SEED_BELOW_TOOTH_HU");

		const metal = segmentToothAndAxis(vol, { x: 8, y: 2, z: 2 });
		assert.equal(metal.ok, false);
		if (!metal.ok) assert.equal(metal.code, "SEED_IN_METAL");

		const oob = segmentToothAndAxis(vol, { x: 999, y: 0, z: 0 });
		assert.equal(oob.ok, false);
		if (!oob.ok) assert.equal(oob.code, "SEED_OUT_OF_BOUNDS");

		const disposed: CbctVoxelVolume = { ...vol, data: null, isDisposed: true };
		const dispRes = segmentToothAndAxis(disposed, { x: 2, y: 2, z: 2 });
		assert.equal(dispRes.ok, false);
		if (!dispRes.ok) assert.equal(dispRes.code, "INVALID_VOLUME");

		const ac = new AbortController();
		ac.abort();
		const aborted = segmentToothAndAxis(vol, { x: 2, y: 2, z: 2 }, { signal: ac.signal });
		assert.equal(aborted.ok, false);
		if (!aborted.ok) assert.equal(aborted.code, "ABORTED");

		// Sanity check exact Jacobi 3x3 diagonal eigenvalues descending
		const eig = jacobiEigenSymmetric3x3([2, 0, 0, 0, 9, 0, 0, 0, 4]);
		assert.deepEqual(
			eig.eigenvalues.map((e) => Math.round(e)),
			[9, 4, 2],
		);
	});

	it("returns exact Oraxis MIT anthropometry for all 32 permanent FDI codes and null for primary/invalid codes", () => {
		const upperQuadrants = [1, 2] as const;
		const lowerQuadrants = [3, 4] as const;
		let validatedCount = 0;

		for (const q of [...upperQuadrants, ...lowerQuadrants]) {
			const expectedArch = q === 1 || q === 2 ? "upper" : "lower";
			for (let t = 1; t <= 8; t++) {
				const fdi = q * 10 + t;
				const idx = t - 1;
				const dims = getFdiToothExpectedDimensions(fdi);
				assert.ok(dims, `Expected dimensions for FDI ${fdi}`);
				validatedCount++;
				assert.equal(dims.fdi, fdi);
				assert.equal(dims.arch, expectedArch);
				assert.equal(dims.quadrant, q);
				assert.equal(dims.toothNumber, t);
				assert.equal(dims.crownMm, ORAXIS_TEETH_ANTHROPOMETRY_MM.CROWN[expectedArch][idx]);
				assert.equal(dims.rootMm, ORAXIS_TEETH_ANTHROPOMETRY_MM.ROOT[expectedArch][idx]);
				assert.equal(dims.widthMdMm, ORAXIS_TEETH_ANTHROPOMETRY_MM.WIDE[expectedArch][idx]);
				assert.equal(dims.depthBlMm, ORAXIS_TEETH_ANTHROPOMETRY_MM.DEEP[expectedArch][idx]);
				assert.equal(dims.neckMdMm, ORAXIS_TEETH_ANTHROPOMETRY_MM.NECK[expectedArch][idx]);
				assert.equal(dims.neckBlMm, ORAXIS_TEETH_ANTHROPOMETRY_MM.NECK_DEEP[expectedArch][idx]);
				assert.equal(dims.wholeLengthMm, ORAXIS_TEETH_ANTHROPOMETRY_MM.WHOLE[expectedArch][idx]);
				assert.equal(dims.missingPenalty, ORAXIS_TEETH_ANTHROPOMETRY_MM.MISSING[idx]);
			}
		}
		assert.equal(validatedCount, 32);

		// Spot-check upper vs lower and canine vs premolar distinctions + string formatting
		const upperCanine = getFdiToothExpectedDimensions("#13");
		const upperPremolar = getFdiToothExpectedDimensions(" 24 ");
		const lowerMolar = getFdiToothExpectedDimensions(46);
		const lowerWisdom = getFdiToothExpectedDimensions(38);
		assert.ok(upperCanine && upperPremolar && lowerMolar && lowerWisdom);
		assert.equal(upperCanine.wholeLengthMm, 26.4);
		assert.equal(upperCanine.oneRootRangeMm, null);
		assert.equal(upperPremolar.wholeLengthMm, 21.5);
		assert.deepEqual(upperPremolar.oneRootRangeMm, [3.4, 3.6]);
		assert.equal(lowerMolar.wholeLengthMm, 20.9);
		assert.deepEqual(lowerMolar.oneRootRangeMm, [4.0, 6.6]);
		assert.equal(lowerWisdom.missingPenalty, 0.3);

		// Taper curve and primary/invalid exclusions
		assert.equal(ORAXIS_TEETH_ANTHROPOMETRY_MM.TAPER.t.length, 7);
		assert.equal(ORAXIS_TEETH_ANTHROPOMETRY_MM.TAPER.k.length, 7);
		assert.equal(ORAXIS_TEETH_ANTHROPOMETRY_MM.TAPER.k[0], 1.0);
		assert.equal(ORAXIS_TEETH_ANTHROPOMETRY_MM.TAPER.k[6], 0.08);

		const invalidInputs: Array<number | string | null | undefined> = [
			0, -11, 10, 19, 20, 29, 30, 39, 40, 49,
			51, 55, 61, 65, 71, 75, 81, 85,
			99, 11.5, Number.NaN, Number.POSITIVE_INFINITY,
			"", "abc", "11abc", "#51", "99", null, undefined,
		];
		for (const bad of invalidInputs) {
			assert.equal(getFdiToothExpectedDimensions(bad), null, `Expected null for invalid FDI ${String(bad)}`);
		}
	});

	it("enforces exact Oraxis length [0.74..1.30] and width [0.50..1.60] QA boundaries without diagnostic claims", () => {
		const dims16 = getFdiToothExpectedDimensions(16);
		assert.ok(dims16);
		const L = dims16.wholeLengthMm; // 20.1
		const W = dims16.widthMdMm; // 10.0

		// Exact inclusive boundaries must pass as "ok" with null warningRu
		const exactMin = checkSegmentedToothQuality(
			{ lengthMm: L * TOOTH_QA_LENGTH_MIN_RATIO, widthMm: W * TOOTH_QA_WIDTH_MIN_RATIO, thicknessMm: 10 },
			16,
		);
		assert.equal(exactMin.status, "ok");
		assert.equal(exactMin.warningRu, null);
		assert.deepEqual(exactMin.flags, []);
		assert.equal(exactMin.usedExpectedDimensions, true);

		const exactMax = checkSegmentedToothQuality(
			{ lengthMm: L * TOOTH_QA_LENGTH_MAX_RATIO, widthMm: W * TOOTH_QA_WIDTH_MAX_RATIO, thicknessMm: 10 },
			16,
		);
		assert.equal(exactMax.status, "ok");
		assert.equal(exactMax.warningRu, null);

		// Slightly outside boundaries must warn
		const tooShort = checkSegmentedToothQuality({ lengthMm: L * 0.739, widthMm: W, thicknessMm: 10 }, 16);
		assert.equal(tooShort.status, "warning");
		assert.deepEqual(tooShort.flags, ["too_short"]);
		assert.ok(tooShort.warningRu?.includes("короче"));

		const tooLong = checkSegmentedToothQuality({ lengthMm: L * 1.301, widthMm: W, thicknessMm: 10 }, 16);
		assert.equal(tooLong.status, "warning");
		assert.deepEqual(tooLong.flags, ["too_long"]);
		assert.ok(tooLong.warningRu?.includes("длиннее"));

		const tooNarrow = checkSegmentedToothQuality({ lengthMm: L, widthMm: W * 0.499, thicknessMm: 10 }, 16);
		assert.equal(tooNarrow.status, "warning");
		assert.deepEqual(tooNarrow.flags, ["too_narrow"]);
		assert.ok(tooNarrow.warningRu?.includes("тоньше"));

		const tooWide = checkSegmentedToothQuality({ lengthMm: L, widthMm: W * 1.601, thicknessMm: 10 }, 16);
		assert.equal(tooWide.status, "warning");
		assert.deepEqual(tooWide.flags, ["too_wide"]);
		assert.ok(tooWide.warningRu?.includes("толще"));

		// Fallback broad physiological bounds [8..34 mm] when FDI is omitted or primary
		const genericOk = checkSegmentedToothQuality({ lengthMm: 8.0, widthMm: 5.0, thicknessMm: 5.0 });
		assert.equal(genericOk.status, "ok");
		assert.equal(genericOk.usedExpectedDimensions, false);
		assert.equal(genericOk.warningRu, null);

		const genericOkMax = checkSegmentedToothQuality({ lengthMm: 34.0, widthMm: 10.0, thicknessMm: 9.0 }, 51);
		assert.equal(genericOkMax.status, "ok");
		assert.equal(genericOkMax.fdi, null);
		assert.equal(genericOkMax.warningRu, null);

		const genericShort = checkSegmentedToothQuality({ lengthMm: 7.9, widthMm: 5.0, thicknessMm: 5.0 });
		assert.equal(genericShort.status, "warning");
		assert.deepEqual(genericShort.flags, ["too_short"]);

		const genericLong = checkSegmentedToothQuality({ lengthMm: 34.1, widthMm: 5.0, thicknessMm: 5.0 });
		assert.equal(genericLong.status, "warning");
		assert.deepEqual(genericLong.flags, ["too_long"]);

		// Invalid / NaN / negative metrics
		for (const bad of [
			null,
			undefined,
			{ lengthMm: Number.NaN, widthMm: 5, thicknessMm: 5 },
			{ lengthMm: 0, widthMm: 5, thicknessMm: 5 },
			{ lengthMm: -10, widthMm: 5, thicknessMm: 5 },
			{ lengthMm: 20, widthMm: Number.POSITIVE_INFINITY, thicknessMm: 5 },
			{ lengthMm: 20, widthMm: 5, thicknessMm: -1 },
		]) {
			const res = checkSegmentedToothQuality(bad, 16);
			assert.equal(res.status, "invalid");
			assert.deepEqual(res.flags, ["invalid_metrics"]);
			assert.ok(res.warningRu && res.warningRu.length > 0);
		}

		// Zero diagnostic claims (MINE-10) in any emitted warning
		const diagPattern = /диагноз|перелом|кариес|периодонтит|пульпит|киста|гранул[её]м|резорбци|аденти/i;
		for (const sample of [tooShort, tooLong, tooNarrow, tooWide, genericShort, genericLong]) {
			assert.equal(diagPattern.test(sample.warningRu ?? ""), false, `Unexpected diagnostic text: ${sample.warningRu}`);
		}
	});

	it("computes deduplicated voxel mask overlap fraction around exact 0.08 threshold", () => {
		assert.equal(TOOTH_QA_OVERLAP_THRESHOLD, 0.08);
		assert.equal(computeToothMaskOverlapFraction([], [1, 2, 3]), 0);
		assert.equal(computeToothMaskOverlapFraction([1, 2, 3], []), 0);
		assert.equal(computeToothMaskOverlapFraction(null, [1, 2]), 0);
		assert.equal(computeToothMaskOverlapFraction([Number.NaN, Number.POSITIVE_INFINITY], [1, 2]), 0);

		const maskA = Int32Array.from({ length: 100 }, (_, i) => i);
		const maskExact8 = Int32Array.from({ length: 100 }, (_, i) => (i < 8 ? i : 1000 + i));
		const mask9 = Int32Array.from({ length: 100 }, (_, i) => (i < 9 ? i : 1000 + i));

		const frac8 = computeToothMaskOverlapFraction(maskA, maskExact8);
		const frac9 = computeToothMaskOverlapFraction(maskA, mask9);
		assert.equal(frac8, 0.08);
		assert.equal(frac8 > TOOTH_QA_OVERLAP_THRESHOLD, false);
		assert.equal(frac9, 0.09);
		assert.equal(frac9 > TOOTH_QA_OVERLAP_THRESHOLD, true);

		// Duplicate indices must not inflate overlap beyond 1.0; denom is min(|A|, |B|)
		const dupA = [1, 1, 1, 2, 3, 4]; // unique size 4
		const dupB = [1, 1, 2, 2, 9, 9]; // unique size 3, shared {1, 2} => 2/3
		assert.equal(computeToothMaskOverlapFraction(dupA, dupB), 2 / 3);
		assert.equal(computeToothMaskOverlapFraction([1, 2], [1, 2, 3, 4]), 1);
	});

	it("resolves adaptive metal threshold via 2.2 × dentineHu with [1800, 4500] clamp and explicit override", () => {
		assert.equal(ADAPTIVE_METAL_MIN_HU, 1800);
		assert.equal(ADAPTIVE_METAL_MAX_HU, 4500);
		assert.equal(resolveAdaptiveMetalThresholdHu(900), 1980);
		assert.equal(resolveAdaptiveMetalThresholdHu(1500), 3300);
		assert.equal(resolveAdaptiveMetalThresholdHu(500), 1800);
		assert.equal(resolveAdaptiveMetalThresholdHu(2500), 4500);
		// Explicit override always takes precedence (even outside clamp range)
		assert.equal(resolveAdaptiveMetalThresholdHu(900, 2750), 2750);
		assert.equal(resolveAdaptiveMetalThresholdHu(500, 1200), 1200);
		// Invalid / absent dentineHu falls back cleanly to legacy 3000 HU
		assert.equal(resolveAdaptiveMetalThresholdHu(undefined, undefined), DEFAULT_TOOTH_METAL_HU);
		assert.equal(resolveAdaptiveMetalThresholdHu(null, Number.NaN), DEFAULT_TOOTH_METAL_HU);
		assert.equal(resolveAdaptiveMetalThresholdHu(0), DEFAULT_TOOTH_METAL_HU);
		assert.equal(resolveAdaptiveMetalThresholdHu(-600), DEFAULT_TOOTH_METAL_HU);

		// Verify live wiring into segmentToothAndAxis: a 2200 HU crown is excluded when dentineHu=900 (threshold 1980 HU),
		// yet treated as tooth tissue when dentineHu=1500 (threshold 3300 HU).
		const origin = { x: -10, y: -8, z: -12 };
		const vol = makeVolume(50, 40, 48, { x: 0.4, y: 0.4, z: 0.5 }, origin, (wx, wy, wz) => {
			if (Math.abs(wz) <= 8.0 && Math.hypot(wx, wy) <= 2.2) return 1400;
			if (wx >= 2.0 && wx <= 7.0 && Math.abs(wy) <= 2.4 && wz >= 2.0 && wz <= 8.0) return 2200;
			return -200;
		});
		const lowDose = segmentToothAndAxis(vol, { x: 0, y: 0, z: 0 }, { dentineHu: 900 });
		const overExposed = segmentToothAndAxis(vol, { x: 0, y: 0, z: 0 }, { dentineHu: 1500 });
		assert.equal(lowDose.ok, true);
		assert.equal(overExposed.ok, true);
		if (!lowDose.ok || !overExposed.ok) return;
		assert.equal(lowDose.hasMetalArtifact, true);
		assert.equal(overExposed.hasMetalArtifact, false);
		assert.ok(overExposed.voxelCount > lowDose.voxelCount * 1.3);
	});

	it("flags unusual tooth tilt > 50° against archNormal/expectedUpVector with zero noise for normal teeth", () => {
		assert.equal(TOOTH_QA_LYING_TILT_DEG, 50);
		const dims38 = getFdiToothExpectedDimensions(38);
		assert.ok(dims38);

		const rad62 = (62 * Math.PI) / 180;
		const impactedAxis: Point3D = { x: Math.sin(rad62), y: 0, z: Math.cos(rad62) };
		const impacted = checkSegmentedToothQuality(
			{
				lengthMm: dims38.wholeLengthMm,
				widthMm: dims38.widthMdMm,
				thicknessMm: dims38.depthBlMm,
				longAxisUnit: impactedAxis,
				elongationRatio: 2.3,
			},
			38,
			{ archNormal: { x: 0, y: 0, z: 1 } },
		);
		assert.equal(impacted.status, "warning");
		assert.deepEqual(impacted.flags, ["unusual_tilt"]);
		assert.ok(impacted.tiltAngleDeg !== null && Math.abs(impacted.tiltAngleDeg - 62) < 0.05);
		assert.ok(impacted.warningRu?.includes("Зуб лежит необычно"));

		// Normal 12° tooth produces zero warnings
		const rad12 = (12 * Math.PI) / 180;
		const normal = checkSegmentedToothQuality(
			{
				lengthMm: dims38.wholeLengthMm,
				widthMm: dims38.widthMdMm,
				thicknessMm: dims38.depthBlMm,
				longAxisUnit: { x: Math.sin(rad12), y: 0, z: Math.cos(rad12) },
				elongationRatio: 2.4,
			},
			38,
			{ expectedUpVector: { x: 0, y: 0, z: 1 } },
		);
		assert.equal(normal.status, "ok");
		assert.deepEqual(normal.flags, []);
		assert.equal(normal.warningsRu.length, 0);
		assert.equal(normal.warningRu, null);

		// Exact 50° boundary passes without warning; 50.1° warns; non-elongated blob (< 1.3) suppresses unstable PCA tilt
		const boundary50 = checkSegmentedToothQuality(
			{ lengthMm: dims38.wholeLengthMm, widthMm: dims38.widthMdMm, thicknessMm: dims38.depthBlMm, tiltFromVerticalDeg: 50 },
			38,
		);
		assert.equal(boundary50.status, "ok");
		assert.equal(boundary50.warningRu, null);

		const over50 = checkSegmentedToothQuality(
			{ lengthMm: dims38.wholeLengthMm, widthMm: dims38.widthMdMm, thicknessMm: dims38.depthBlMm, tiltFromVerticalDeg: 50.1 },
			38,
		);
		assert.equal(over50.status, "warning");
		assert.deepEqual(over50.flags, ["unusual_tilt"]);

		const roundBlob = checkSegmentedToothQuality(
			{
				lengthMm: dims38.wholeLengthMm,
				widthMm: dims38.widthMdMm,
				thicknessMm: dims38.depthBlMm,
				longAxisUnit: impactedAxis,
				elongationRatio: 1.15,
			},
			38,
		);
		assert.equal(roundBlob.status, "ok");
		assert.equal(roundBlob.warningRu, null);

		// Custom rotated archNormal: axis tilted 62° from +Z aligns directly with that archNormal -> 0 warnings
		const alignedToTiltedArch = checkSegmentedToothQuality(
			{
				lengthMm: dims38.wholeLengthMm,
				widthMm: dims38.widthMdMm,
				thicknessMm: dims38.depthBlMm,
				longAxisUnit: impactedAxis,
				elongationRatio: 2.3,
			},
			38,
			{ archNormal: { x: -impactedAxis.x, y: 0, z: -impactedAxis.z } },
		);
		assert.equal(alignedToTiltedArch.status, "ok");
		assert.equal(alignedToTiltedArch.warningRu, null);

		// MINE-10 check: zero diagnostic claims in tilt hint
		const diagPattern = /диагноз|перелом|кариес|периодонтит|пульпит|киста|гранул[её]м|резорбци|аденти|ретенц|дистопи/i;
		assert.equal(diagPattern.test(impacted.warningRu ?? ""), false, `Unexpected diagnostic text: ${impacted.warningRu}`);
	});

	it("classifies cylindrical metal fixture in bone as implant, suspended crown over air as pontic, and rooted tooth as natural", () => {
		const spacing = { x: 0.4, y: 0.4, z: 0.5 };
		const origin = { x: -10, y: -10, z: -12 };

		// 1. Titanium implant cylinder (r=2.0mm, L=10mm, 4000 HU) embedded in cortical/trabecular bone (500 HU)
		const implantVol = makeVolume(50, 50, 48, spacing, origin, (wx, wy, wz) => {
			if (Math.hypot(wx, wy) <= 2.0 && wz >= -6.0 && wz <= 4.0) return 4000;
			if (wz <= 4.0 && Math.abs(wx) <= 8.0 && Math.abs(wy) <= 8.0) return 500;
			return -950;
		});
		const implantRes = classifySegmentedStructureKind(implantVol, { x: 0, y: 0, z: -1.0 });
		assert.equal(implantRes.kind, "implant");
		assert.ok(implantRes.metalVoxelFraction > 0.9);
		assert.ok(implantRes.crossSectionCircularity > 0.8);
		assert.ok(implantRes.boneContactFraction > 0.7);
		assert.ok(implantRes.rootDepthMm >= 8.0);
		assert.ok(implantRes.hintRu && implantRes.hintRu.includes("имплантат"));

		// 2. Pontic crown (height=7mm, 1800 HU ceramic) suspended over air above ridge crest (bone at z <= -2)
		const ponticVol = makeVolume(50, 50, 48, spacing, origin, (wx, wy, wz) => {
			if (Math.hypot(wx, wy) <= 3.6 && wz >= 2.0 && wz <= 9.0) return 1800;
			if (wz <= -2.0) return 500;
			return -950;
		});
		const ponticRes = classifySegmentedStructureKind(ponticVol, { x: 0, y: 0, z: 5.5 });
		assert.equal(ponticRes.kind, "pontic");
		assert.equal(ponticRes.boneContactFraction, 0);
		assert.equal(ponticRes.rootDepthMm, 0);
		assert.ok(ponticRes.crownAirUnderneathFraction > 0.9);
		assert.ok(ponticRes.hintRu && ponticRes.hintRu.includes("Коронка без корня"));

		// 3. Natural tooth (20mm long, root in 450 HU bone with 0.4mm PDL gap, crown in air) -> "natural" with null hintRu
		const naturalVol = makeVolume(50, 50, 56, spacing, { x: -10, y: -10, z: -14 }, (wx, wy, wz) => {
			const r = Math.hypot(wx, wy);
			if (r <= 2.6 && wz >= -11.0 && wz <= 9.0) return wz >= 1.0 ? 2100 : 1400;
			if (wz <= 0.0 && r > 3.0) return 450; // thin 0.4mm soft-tissue PDL gap around root
			if (wz <= 0.0 && r > 2.6) return 40;
			return -950;
		});
		const naturalRes = classifySegmentedStructureKind(naturalVol, { x: 0, y: 0, z: 0 });
		assert.equal(naturalRes.kind, "natural");
		assert.equal(naturalRes.hintRu, null);
		assert.ok(naturalRes.boneContactFraction > 0.5);

		// 4. Flat metal plate in bone must NOT be misclassified as a cylindrical implant
		const plateVol = makeVolume(50, 50, 48, spacing, origin, (wx, wy, wz) => {
			if (Math.abs(wx) <= 5.0 && Math.abs(wy) <= 0.4 && wz >= -5.0 && wz <= 5.0) return 4000;
			if (wz <= 4.0) return 500;
			return -950;
		});
		const plateRes = classifySegmentedStructureKind(plateVol, { x: 0, y: 0, z: 0 });
		assert.notEqual(plateRes.kind, "implant");

		// 5. Metal pontic crown floating over air must classify as pontic, NOT implant
		const metalPonticVol = makeVolume(50, 50, 48, spacing, origin, (wx, wy, wz) => {
			if (Math.hypot(wx, wy) <= 3.2 && wz >= 2.5 && wz <= 9.5) return 4200;
			if (wz <= -2.0) return 500;
			return -950;
		});
		const metalPonticRes = classifySegmentedStructureKind(metalPonticVol, { x: 0, y: 0, z: 6.0 });
		assert.equal(metalPonticRes.kind, "pontic");

		// 6. Air seed / disposed volume / AbortSignal -> safe neutral fallback
		assert.equal(classifySegmentedStructureKind(implantVol, { x: -8, y: -8, z: 8 }).confidence, 0);
		assert.equal(classifySegmentedStructureKind({ ...implantVol, isDisposed: true }, { x: 0, y: 0, z: -1 }).confidence, 0);
		const ac = new AbortController();
		ac.abort();
		assert.equal(classifySegmentedStructureKind(implantVol, { x: 0, y: 0, z: -1 }, { signal: ac.signal }).confidence, 0);

		// MINE-10 check: zero diagnostic claims in structure hints
		const diagPattern = /диагноз|перелом|кариес|периодонтит|пульпит|киста|гранул[её]м|резорбци|аденти/i;
		assert.equal(diagPattern.test(implantRes.hintRu ?? ""), false);
		assert.equal(diagPattern.test(ponticRes.hintRu ?? ""), false);
	});
});
