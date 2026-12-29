/**
 * SPDX-License-Identifier: MIT | Copyright (c) 2026 Владислав Фисенко, Юрий Понык (Vladislav Fisenko, Yuri Ponyk)
 * Source: Oraxis CT 0.4.9 (installed copy, license SHA-256 af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CbctVoxelVolume, Point3D } from "../../../cbctMprMath";
import {
	METAL_GLARE_DEFAULT_SIGMA_XY,
	METAL_GLARE_DEFAULT_SIGMA_Z,
	METAL_PART_DEFAULT_EDT_MM,
	METAL_PART_EDT_MAX_VOXELS,
	computeMetalGlarePenaltyMap,
	detectMetalCoreMask,
} from "../../cbctMetalGlareMath";
import {
	ORAXIS_TEETH_ANTHROPOMETRY_MM,
	ORAXIS_POLAR_LEAN,
	ORAXIS_ROOT_OFFSETS_MM,
	TOOTH_QA_LENGTH_MAX_RATIO,
	TOOTH_QA_LENGTH_MIN_RATIO,
	TOOTH_QA_OVERLAP_THRESHOLD,
	TOOTH_QA_WIDTH_MAX_RATIO,
	TOOTH_QA_WIDTH_MIN_RATIO,
	getFdiToothExpectedDimensions,
	resolveAdaptiveMetalThresholdHu,
	segmentAdjacentTeethWatershed,
	segmentToothAndAxis,
	validateSegmentedToothGeometry,
} from "../../cbctToothAxisSegmentation";
import {
	ORAXIS_POLAR_LEAN as DIRECT_POLAR_LEAN,
	ORAXIS_ROOT_OFFSETS_MM as DIRECT_ROOT_OFFSETS_MM,
	ORAXIS_TEETH_ANTHROPOMETRY_MM as DIRECT_ANTHRO,
} from "../cbctToothAnthropometry";
import {
	buildCanonicalOraxisArchSlots,
	detectDuplicateFdiConflicts,
	numberArchSegmentsFdiDp,
} from "../../toothArch/archToothFdiDp";
import { ORAXIS_ROOT_OFFSETS_MM as POLAR_ROOT_OFFSETS_MM } from "../../toothArch/archToothPolarAndRoots";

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
		id: "anthropometry-test-vol",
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

describe("Oraxis CT teethaxes + teethpolar SSOT anthropometry & QA", () => {
	it("exports single-source tables (zero clones) with verified MIT values and MISSING[8] < MISSING[1]", () => {
		// Re-export identity proves zero duplicated copies across modules
		assert.equal(ORAXIS_TEETH_ANTHROPOMETRY_MM, DIRECT_ANTHRO);
		assert.equal(ORAXIS_POLAR_LEAN, DIRECT_POLAR_LEAN);
		assert.equal(ORAXIS_ROOT_OFFSETS_MM, DIRECT_ROOT_OFFSETS_MM);
		assert.equal(ORAXIS_ROOT_OFFSETS_MM, POLAR_ROOT_OFFSETS_MM);

		for (const table of [
			ORAXIS_TEETH_ANTHROPOMETRY_MM.CROWN,
			ORAXIS_TEETH_ANTHROPOMETRY_MM.ROOT,
			ORAXIS_TEETH_ANTHROPOMETRY_MM.WIDE,
			ORAXIS_TEETH_ANTHROPOMETRY_MM.DEEP,
			ORAXIS_TEETH_ANTHROPOMETRY_MM.NECK,
			ORAXIS_TEETH_ANTHROPOMETRY_MM.NECK_DEEP,
			ORAXIS_TEETH_ANTHROPOMETRY_MM.WHOLE,
		]) {
			assert.equal(table.upper.length, 8);
			assert.equal(table.lower.length, 8);
			for (let i = 0; i < 8; i++) {
				assert.ok((table.upper[i] ?? 0) > 0);
				assert.ok((table.lower[i] ?? 0) > 0);
			}
		}

		assert.deepEqual(ORAXIS_TEETH_ANTHROPOMETRY_MM.ONE_ROOT.upper[6], [3.8, 4.6]);
		assert.deepEqual(ORAXIS_TEETH_ANTHROPOMETRY_MM.ONE_ROOT.lower[6], [4.0, 6.6]);
		assert.equal(ORAXIS_TEETH_ANTHROPOMETRY_MM.TAPER.t.length, 7);
		assert.equal(ORAXIS_TEETH_ANTHROPOMETRY_MM.TAPER.k.length, 7);
		assert.equal(ORAXIS_TEETH_ANTHROPOMETRY_MM.MISSING[7], 0.3);
		assert.ok((ORAXIS_TEETH_ANTHROPOMETRY_MM.MISSING[7] ?? 99) < (ORAXIS_TEETH_ANTHROPOMETRY_MM.MISSING[0] ?? 0));

		// teethpolar.LEAN (lower 1..8) and ROOTS
		assert.deepEqual(ORAXIS_POLAR_LEAN.lower, [0, 0, 0.04, 0.08, 0.12, 0.18, 0.25, 0.3]);
		assert.equal(getFdiToothExpectedDimensions(48)?.lowerLean, 0.3);
		assert.equal(getFdiToothExpectedDimensions(41)?.lowerLean, 0);
		assert.equal(getFdiToothExpectedDimensions(18)?.lowerLean, null);
		assert.equal(ORAXIS_ROOT_OFFSETS_MM.premolar.length, 2);
		assert.equal(ORAXIS_ROOT_OFFSETS_MM.upperMolar.length, 3);
		assert.equal(ORAXIS_ROOT_OFFSETS_MM.lowerMolar.length, 2);
	});

	it("validates DP FDI numbering across full 16, missing 8, missing 2/4, duplicates, empty, and mirrored reversed arch", () => {
		const mid = 80;
		const upperSlots = buildCanonicalOraxisArchSlots("upper");
		const lowerSlots = buildCanonicalOraxisArchSlots("lower");

		// (a) Full 16-tooth upper & lower arches
		const fullUpper = upperSlots.map((slot, id) => ({
			id,
			centerArcMm: mid + slot.expectedOffsetFromMidMm,
			widthMdMm: slot.expectedWidthMm,
		}));
		const resFullUpper = numberArchSegmentsFdiDp(fullUpper, { arch: "upper", totalArchLengthMm: 160, midlineArcMm: mid });
		assert.deepEqual(resFullUpper.assignments.map((a) => a.fdi), upperSlots.map((s) => s.fdi));
		assert.deepEqual(resFullUpper.missingFdis, []);
		assert.deepEqual(resFullUpper.duplicateFdis, []);

		const fullLower = lowerSlots.map((slot, id) => ({
			id,
			centerArcMm: mid + slot.expectedOffsetFromMidMm,
			widthMdMm: slot.expectedWidthMm,
		}));
		const resFullLower = numberArchSegmentsFdiDp(fullLower, { arch: "lower", totalArchLengthMm: 160, midlineArcMm: mid });
		assert.deepEqual(resFullLower.assignments.map((a) => a.fdi), lowerSlots.map((s) => s.fdi));

		// (b) Missing wisdom teeth 18 & 28 must NOT shift 17 -> 18 or 27 -> 28
		const noEights = upperSlots
			.filter((s) => s.toothNumber !== 8)
			.map((slot, id) => ({
				id,
				centerArcMm: mid + slot.expectedOffsetFromMidMm,
				widthMdMm: slot.expectedWidthMm,
			}));
		const resNoEights = numberArchSegmentsFdiDp(noEights, { arch: "upper", totalArchLengthMm: 160, midlineArcMm: mid });
		assert.deepEqual(resNoEights.missingFdis, [18, 28]);
		assert.equal(resNoEights.assignments[0]?.fdi, 17);
		assert.equal(resNoEights.assignments[resNoEights.assignments.length - 1]?.fdi, 27);

		// (b2) Missing 18 & 28 PLUS distally shifted 17/27 (+2.5 mm) must still stay 17/27 (never snap to 18/28!)
		const noEightsShifted7 = upperSlots
			.filter((s) => s.toothNumber !== 8)
			.map((slot, id) => ({
				id,
				centerArcMm:
					mid +
					slot.expectedOffsetFromMidMm +
					(slot.fdi === 17 ? -2.5 : slot.fdi === 27 ? 2.5 : 0),
				widthMdMm: slot.expectedWidthMm,
			}));
		const resShifted7 = numberArchSegmentsFdiDp(noEightsShifted7, {
			arch: "upper",
			totalArchLengthMm: 160,
			midlineArcMm: mid,
		});
		assert.deepEqual(resShifted7.missingFdis, [18, 28]);
		assert.equal(resShifted7.assignments[0]?.fdi, 17);
		assert.equal(resShifted7.assignments[resShifted7.assignments.length - 1]?.fdi, 27);

		// (c) Missing lateral incisor 12 and first premolar 24 with real inter-run gaps
		const missing2And4 = upperSlots
			.filter((s) => s.fdi !== 12 && s.fdi !== 24)
			.map((slot, id) => ({
				id,
				centerArcMm: mid + slot.expectedOffsetFromMidMm,
				widthMdMm: slot.expectedWidthMm,
				hasLeftGap: slot.fdi === 11 || slot.fdi === 25,
				hasRightGap: slot.fdi === 13 || slot.fdi === 23,
			}));
		const resGap = numberArchSegmentsFdiDp(missing2And4, { arch: "upper", totalArchLengthMm: 160, midlineArcMm: mid });
		assert.deepEqual(resGap.missingFdis, [12, 24]);
		assert.ok(resGap.assignments.some((a) => a.fdi === 11));
		assert.ok(resGap.assignments.some((a) => a.fdi === 13));
		assert.ok(resGap.assignments.some((a) => a.fdi === 23));
		assert.ok(resGap.assignments.some((a) => a.fdi === 25));

		// (d) Duplicate FDI conflict detection
		assert.deepEqual(detectDuplicateFdiConflicts([{ fdi: 16 }, { fdi: 26 }, { fdi: 16 }, { fdi: 26 }]), [16, 26]);

		// (e) Empty arch input
		const resEmpty = numberArchSegmentsFdiDp([], { arch: "lower", totalArchLengthMm: 140 });
		assert.equal(resEmpty.assignments.length, 0);
		assert.equal(resEmpty.missingFdis.length, 16);

		// (f) Mirrored reversed arch direction (patient left -> patient right: 28..21, 11..18)
		// Previously buggy inside solveNumberingDpTable (un-negated expectedOffsetFromMidMm!).
		const mirrored = [...upperSlots].reverse().map((slot, id) => ({
			id,
			centerArcMm: mid - slot.expectedOffsetFromMidMm,
			widthMdMm: slot.expectedWidthMm,
		}));
		const resReversed = numberArchSegmentsFdiDp(mirrored, {
			arch: "upper",
			totalArchLengthMm: 160,
			midlineArcMm: mid,
			reversedArchDirection: true,
		});
		assert.deepEqual(
			resReversed.assignments.map((a) => a.fdi),
			[...upperSlots].reverse().map((s) => s.fdi),
		);
		for (const a of resReversed.assignments) {
			assert.ok(a.positionErrorMm < 0.01, `Mirrored FDI ${a.fdi} had positionErrorMm=${a.positionErrorMm}`);
			assert.equal(a.lowConfidence, false, `Mirrored FDI ${a.fdi} should be confident`);
		}
		assert.equal(resReversed.missingFdis.length, 0);
	});

	it("validates geometry ratios, unusual tilt (>50 deg), overlap (>0.08 vs <=0.08), and structureKind without diagnostic jargon", () => {
		const d38 = getFdiToothExpectedDimensions(38);
		assert.ok(d38);
		const L = d38.wholeLengthMm;
		const W = d38.widthMdMm;
		const D = d38.depthBlMm;

		// Pin literal Oraxis spec ratios (never tautologically compare against imported constants alone)
		assert.equal(TOOTH_QA_LENGTH_MIN_RATIO, 0.74);
		assert.equal(TOOTH_QA_LENGTH_MAX_RATIO, 1.3);
		assert.equal(TOOTH_QA_WIDTH_MIN_RATIO, 0.5);
		assert.equal(TOOTH_QA_WIDTH_MAX_RATIO, 1.6);
		assert.equal(TOOTH_QA_OVERLAP_THRESHOLD, 0.08);

		const maskA = Int32Array.from({ length: 100 }, (_, i) => i);
		const mask8Pct = Int32Array.from({ length: 100 }, (_, i) => (i < 8 ? i : 500 + i));
		const mask9Pct = Int32Array.from({ length: 100 }, (_, i) => (i < 9 ? i : 500 + i));

		const okBoundary = validateSegmentedToothGeometry(
			{
				lengthMm: L * 0.74,
				widthMm: W * 0.5,
				thicknessMm: D,
				tiltFromVerticalDeg: 50,
			},
			{ fdi: 38, voxelIndices: maskA, neighborMasks: [mask8Pct] },
		);
		assert.equal(okBoundary.status, "ok");
		assert.equal(okBoundary.unusualTilt, false);
		assert.equal(okBoundary.overlapFlag, false);
		assert.equal(okBoundary.overlapFraction, 0.08);
		assert.equal(okBoundary.warningRu, null);

		const badMax = validateSegmentedToothGeometry(
			{
				lengthMm: L * 1.35,
				widthMm: W * 1.65,
				thicknessMm: D,
				longAxisUnit: { x: Math.sin((62 * Math.PI) / 180), y: 0, z: Math.cos((62 * Math.PI) / 180) } satisfies Point3D,
				elongationRatio: 2.1,
			},
			{
				fdi: 38,
				archNormal: { x: 0, y: 0, z: 1 },
				voxelIndices: maskA,
				neighborMasks: [mask9Pct],
				structureKind: "implant",
			},
		);
		assert.equal(badMax.status, "warning");
		assert.equal(badMax.unusualTilt, true);
		assert.equal(badMax.overlapFlag, true);
		assert.equal(badMax.structureKind, "implant");
		assert.ok(badMax.flags.includes("too_long"));
		assert.ok(badMax.flags.includes("too_wide"));
		assert.ok(badMax.flags.includes("unusual_tilt"));
		assert.ok(badMax.warningsRu.some((w) => w.includes("Заходит в соседний зуб")));

		const badMin = validateSegmentedToothGeometry(
			{
				lengthMm: L * 0.72,
				widthMm: W * 0.48,
				thicknessMm: D,
			},
			{ fdi: 38 },
		);
		assert.ok(badMin.flags.includes("too_short"));
		assert.ok(badMin.flags.includes("too_narrow"));

		// Verify zero diagnostic claims (MINE-10) in emitted hints
		const diagPattern = /диагноз|перелом|кариес|периодонтит|пульпит|киста|гранул[её]м|резорбци|аденти|ретенц|дистопи/i;
		for (const msg of [...badMax.warningsRu, ...badMin.warningsRu]) {
			assert.equal(diagPattern.test(msg), false, `Forbidden diagnostic term in warning: ${msg}`);
		}
	});
});

describe("Affine-invariant adaptive metal, exact 3D EDT (<=1.5mm), and anisotropic glare (sigma_xy=9, sigma_z=2)", () => {
	it("preserves exact affine invariance T(x) = s*x + b for resolveAdaptiveMetalThresholdHu and live 3D segmentToothAndAxis", () => {
		const baseAir = -1000;
		const baseDentine = 1200;
		const baseThr = resolveAdaptiveMetalThresholdHu(undefined, undefined, { air: baseAir, dentine: baseDentine });
		assert.equal(baseThr, -1000 + 2.2 * 2200); // 3840

		for (const [scale, shift] of [
			[1, 1024],
			[2.5, 0],
			[3.0, 1024],
		] as const) {
			const t = (v: number) => scale * v + shift;
			const got = resolveAdaptiveMetalThresholdHu(undefined, undefined, {
				air: t(baseAir),
				dentine: t(baseDentine),
			});
			assert.ok(
				Math.abs(got - t(baseThr)) < 1e-6,
				`Expected T(${baseThr})=${t(baseThr)} for scale=${scale}, shift=${shift}, got ${got}`,
			);
		}

		// Live 3D segmentation invariance under +1024 intensity shift
		const buildToothVol = (shift: number) =>
			makeVolume(44, 36, 44, { x: 0.4, y: 0.4, z: 0.5 }, { x: -8.8, y: -7.2, z: -11 }, (wx, wy, wz) => {
				if (Math.hypot(wx, wy) <= 2.2 && Math.abs(wz) <= 8.0) return 1200 + shift; // dentine
				if (wx >= 2.0 && wx <= 6.8 && Math.abs(wy) <= 2.4 && wz >= 2.0 && wz <= 7.0) return 4200 + shift; // metal > 3840+shift
				return -1000 + shift; // air
			});

		const calRes = segmentToothAndAxis(buildToothVol(0), { x: 0, y: 0, z: 0 }, {
			minToothHu: 600,
			adaptiveLevels: { air: -1000, dentine: 1200 },
			fdi: 36,
			includeQualityCheck: true,
			includeStructureKind: true,
			excludeMetalGlare: true,
			glareProfile: "oraxis_anisotropic",
		});
		const shiftedRes = segmentToothAndAxis(buildToothVol(1024), { x: 0, y: 0, z: 0 }, {
			minToothHu: 600 + 1024,
			adaptiveLevels: { air: 24, dentine: 2224 },
			fdi: 36,
			includeQualityCheck: true,
			includeStructureKind: true,
			excludeMetalGlare: true,
			glareProfile: "oraxis_anisotropic",
		});

		assert.equal(calRes.ok, true);
		assert.equal(shiftedRes.ok, true);
		if (!calRes.ok || !shiftedRes.ok) return;

		assert.equal(calRes.metalThresholdHuUsed, 3840);
		assert.equal(shiftedRes.metalThresholdHuUsed, 4864);
		assert.equal(calRes.voxelCount, shiftedRes.voxelCount);
		assert.equal(calRes.hasMetalArtifact, true);
		assert.equal(shiftedRes.hasMetalArtifact, true);
		assert.equal(calRes.structureKind, "natural");
		assert.ok(calRes.qualityCheck && "overlapFlag" in calRes.qualityCheck);
		assert.ok(calRes.tiltFromVerticalDeg <= 3.0);
		assert.ok(Math.abs(calRes.tiltFromVerticalDeg - shiftedRes.tiltFromVerticalDeg) < 1e-6);

		// Verify watershed attaches per-cluster qualityCheck & overlapFraction when requested
		const ws = segmentAdjacentTeethWatershed(buildToothVol(0), [{ x: 0, y: 0, z: -2 }, { x: 0, y: 0, z: 2 }], {
			minToothHu: 600,
			adaptiveLevels: { air: -1000, dentine: 1200 },
			includeQualityCheck: true,
			fdi: 36,
		});
		assert.equal(ws.ok, true);
		if (ws.ok) {
			assert.equal(ws.clusters.length, 2);
			assert.ok(ws.clusters.every((c) => c.qualityCheck !== undefined && c.metalThresholdHuUsed === 3840));
		}
	});

	it("dilates metal cores using exact physical Euclidean distance (EDT <= 1.5 mm) on anisotropic spacing", () => {
		assert.equal(METAL_PART_DEFAULT_EDT_MM, 1.5);
		assert.equal(METAL_PART_EDT_MAX_VOXELS, 2_000_000);

		const width = 21;
		const height = 21;
		const depth = 13;
		const sx = 0.25;
		const sy = 0.25;
		const sz = 0.5;
		const data = new Int16Array(width * height * depth).fill(-1000);
		const cx = 10;
		const cy = 10;
		const cz = 6;
		const idx = (x: number, y: number, z: number) => z * width * height + y * width + x;
		data[idx(cx, cy, cz)] = 4500;

		const mask = detectMetalCoreMask(data, { width, height, depth }, {
			adaptiveLevels: { air: -1000, dentine: 1200 },
			edtDilateMm: METAL_PART_DEFAULT_EDT_MM,
			spacingMm: { x: sx, y: sy, z: sz },
		});
		assert.ok(mask !== null);

		// Verify EVERY single voxel matches exact Euclidean distance <= 1.5 mm
		let expectedOnes = 0;
		let actualOnes = 0;
		for (let z = 0; z < depth; z++) {
			for (let y = 0; y < height; y++) {
				for (let x = 0; x < width; x++) {
					const distMm = Math.hypot((x - cx) * sx, (y - cy) * sy, (z - cz) * sz);
					const expected = distMm <= 1.5 ? 1 : 0;
					const actual = mask[idx(x, y, z)] ?? 0;
					expectedOnes += expected;
					actualOnes += actual;
					assert.equal(actual, expected, `EDT mismatch at (${x},${y},${z}) dist=${distMm.toFixed(4)}mm`);
				}
			}
		}
		assert.equal(actualOnes, expectedOnes);

		// Explicit corner check: (5,0,2) -> sqrt(1.25^2 + 1.0^2) = 1.6008 > 1.5 (0); (4,0,2) -> 1.4142 <= 1.5 (1)
		assert.equal(mask[idx(cx + 5, cy, cz + 2)], 0);
		assert.equal(mask[idx(cx + 4, cy, cz + 2)], 1);
		// Z exact boundary: (0,0,3) -> 1.5 mm (1); (0,0,4) -> 2.0 mm (0)
		assert.equal(mask[idx(cx, cy, cz + 3)], 1);
		assert.equal(mask[idx(cx, cy, cz + 4)], 0);
		// X exact boundary: (6,0,0) -> 1.5 mm (1); (7,0,0) -> 1.75 mm (0)
		assert.equal(mask[idx(cx + 6, cy, cz)], 1);
		assert.equal(mask[idx(cx + 7, cy, cz)], 0);

		const ac = new AbortController();
		ac.abort();
		assert.equal(
			detectMetalCoreMask(data, { width, height, depth }, {
				adaptiveLevels: { air: -1000, dentine: 1200 },
				edtDilateMm: 1.5,
				spacingMm: { x: sx, y: sy, z: sz },
				signal: ac.signal,
			}),
			null,
		);
	});

	it("keeps ~4.5x wider physical XY vs Z glare spread (sigma_xy=9mm, sigma_z=2mm) across 0.25mm and 0.40mm spacings", () => {
		assert.equal(METAL_GLARE_DEFAULT_SIGMA_XY, 9.0);
		assert.equal(METAL_GLARE_DEFAULT_SIGMA_Z, 2.0);

		for (const sp of [
			{ x: 0.25, y: 0.25, z: 0.25 },
			{ x: 0.4, y: 0.4, z: 0.4 },
			{ x: 0.2, y: 0.2, z: 0.6 },
		] as const) {
			// Physical box 60 x 60 x 24 mm centered at voxel (cx, cy, cz)
			const w = Math.floor(60 / sp.x) | 1;
			const h = Math.floor(60 / sp.y) | 1;
			const d = Math.floor(24 / sp.z) | 1;
			const mask = new Uint8Array(w * h * d);
			const cx = (w - 1) >> 1;
			const cy = (h - 1) >> 1;
			const cz = (d - 1) >> 1;
			// Small 3x3x3 metal core so k=4 downsampling sees clean symmetric energy
			for (let dz = -1; dz <= 1; dz++) {
				for (let dy = -1; dy <= 1; dy++) {
					for (let dx = -1; dx <= 1; dx++) {
						mask[(cz + dz) * w * h + (cy + dy) * w + (cx + dx)] = 1;
					}
				}
			}
			const glare = computeMetalGlarePenaltyMap(mask, { width: w, height: h, depth: d }, mask, {
				sigmaXY: METAL_GLARE_DEFAULT_SIGMA_XY,
				sigmaZ: METAL_GLARE_DEFAULT_SIGMA_Z,
				sigmaInMm: true,
				spacingMm: sp,
				maxVoxels: w * h * d,
			});
			assert.ok(glare !== null && glare.hasMetal);

			const peak = glare.sampleAt(cx, cy, cz);
			assert.ok(peak > 0);
			const target = peak * Math.exp(-0.5);

			const findHalfSigmaMm = (axis: "x" | "z"): number => {
				const maxStep = axis === "x" ? cx : cz;
				const stepMm = axis === "x" ? sp.x : sp.z;
				let prevVal = peak;
				let prevMm = 0;
				for (let step = 1; step <= maxStep; step++) {
					const val = axis === "x" ? glare.sampleAt(cx + step, cy, cz) : glare.sampleAt(cx, cy, cz + step);
					const mm = step * stepMm;
					if (val <= target) {
						const frac = (prevVal - target) / Math.max(1e-12, prevVal - val);
						return prevMm + frac * (mm - prevMm);
					}
					prevVal = val;
					prevMm = mm;
				}
				return maxStep * stepMm;
			};

			const sigXyMm = findHalfSigmaMm("x");
			const sigZMm = findHalfSigmaMm("z");
			const ratio = sigXyMm / Math.max(1e-6, sigZMm);
			const label = `${sp.x}x${sp.y}x${sp.z}`;
			assert.ok(
				sigXyMm >= 7.5 && sigXyMm <= 12.0,
				`Expected physical XY sigma ~9mm at spacing=${label}, got ${sigXyMm.toFixed(2)}mm`,
			);
			assert.ok(
				sigZMm >= 1.5 && sigZMm <= 3.5,
				`Expected physical Z sigma ~2mm at spacing=${label}, got ${sigZMm.toFixed(2)}mm`,
			);
			assert.ok(
				ratio >= 3.0 && ratio <= 6.0,
				`Expected XY/Z glare spread ratio ~4.5x at spacing=${label}, got ${ratio.toFixed(2)}x (xy=${sigXyMm.toFixed(2)}, z=${sigZMm.toFixed(2)})`,
			);
		}
	});
});
