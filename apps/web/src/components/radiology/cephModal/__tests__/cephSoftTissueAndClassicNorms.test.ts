/**
 * cephSoftTissueAndClassicNorms.test.ts — Tests for MIT Oraxis ports:
 *   - 21-slice 3D sagittal soft-tissue silhouette slab (`extractSoftTissueSilhouette3D`, `extractSoftTissueProfile3D`)
 *   - 1D skin-profile curve (`extractProfileFromSilhouetteMask`) with median(7) sentinel & normalized Gaussian(σ=3.0)
 *   - Secondary soft-tissue landmarks (`Gs`, `As`, `Su`, `Sl`, `Mp`, `Gp`, `Cv`) + primary (`Prn`, `Sn`, `Ls`, `Li`, `Pog'`, `Sm`)
 *   - Classic norms: Kim EI, Slavicek IVP / LFH 2010, Ricketts age_norm(12 vs 25), Rocabado, Merrifield, Jarabak, Md = U6 + 7 mm
 *   - `NOTE_DOUBT` 4 clinical Russian reasons, `contourPointCount < 3`, `LR = 4.5 mm`, 2D (28) & 3D (90) typical SD tables
 *   - `AbortSignal` clean cancellation
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	CEPH_DOUBT_PARAMS,
	CEPH_NOTE_DOUBT_REASONS_RU,
	CEPH_TYPICAL_2D_SD_MM,
	CEPH_TYPICAL_3D_SD_MM,
	ORAXIS_MD_DISTAL_OFFSET_MM,
	ORAXIS_MD_LANDMARK_NOTE_RU,
	ROCABADO_NORMS,
	computeCephTypical3dDoubtThresholdMm,
	computeJarabakExtendedAnalysis,
	computeKimExtractionIndex,
	computeMerrifieldHeights,
	computeOraxisMdLandmarkFromU6AndUit,
	computeRocabadoAnalysis,
	computeSlavicekIvpFromAngles,
	computeSlavicekLfh2010FromAngles,
	evaluateCephLandmarkDoubts,
	getRickettsAgeAdjustedNorm,
} from "../cephQualityAndWhatIf";
import {
	computeContourDraftLandmarks,
	detectSoftTissueProfileLandmarks,
	extractSoftTissueProfileCurve,
	type SoftTissueBoneAnchors,
} from "../cephContourAutoAlign";
import {
	detectSecondarySoftTissueLandmarks,
	extractProfileFromSilhouetteMask,
	extractSoftTissueProfile3D,
	extractSoftTissueSilhouette3D,
	type Matrix4x4RowMajor,
	type SoftTissueHeadFrame3D,
} from "../cephSoftTissueProfile";
import { CLASS_I_NORMAL_LANDMARKS_PRESET } from "../../../orthodontics/cephalometricMath";

function dist(a: { x: number; y: number }, b: { x: number; y: number }): number {
	return Math.hypot(a.x - b.x, a.y - b.y);
}

function buildIdentityWorldToIjk(
	offsetX: number,
	offsetY: number,
	offsetZ: number,
	invStep = 1,
): Matrix4x4RowMajor {
	return [
		invStep, 0, 0, -offsetX * invStep,
		0, invStep, 0, -offsetY * invStep,
		0, 0, invStep, -offsetZ * invStep,
		0, 0, 0, 1,
	];
}

/**
 * Builds a synthetic 3D head volume where:
 *   - world `x` = lateral `l ∈ [-25..+25 mm]`
 *   - world `y` = anterior `a ∈ [-10..+60 mm]`
 *   - world `z` = superior `s ∈ [-45..+45 mm]`
 * Includes nose peak, upper lip, lower lip, mentolabial fold, and chin.
 */
function buildSynthetic3DProfileVolume(opts: {
	readonly airVal: number;
	readonly softVal: number;
	readonly boneVal: number;
	readonly injectWhisker?: boolean;
	readonly injectNanVoxels?: boolean;
}) {
	const vw = 51; // x: -25..+25 (1 mm)
	const vh = 71; // y: -10..+60 (1 mm)
	const vd = 91; // z: -45..+45 (1 mm)
	const vol = new Float32Array(vw * vh * vd);
	vol.fill(opts.airVal);

	const skinAnteriorAt = (sMm: number): number | null => {
		if (sMm < -36 || sMm > 36) return null;
		// Nose peak near s=+16 (a=46), Sn s=+6 (a=30), Ls s=-4 (a=40), stomion s=-10 (a=28),
		// Li s=-16 (a=38), Sm s=-22 (a=24), Pog' s=-30 (a=34)
		let a = 24;
		a += 22 * Math.exp(-Math.pow((sMm - 16) / 4.5, 2)); // nose
		a += 16 * Math.exp(-Math.pow((sMm + 4) / 3.2, 2)); // upper lip
		a += 14 * Math.exp(-Math.pow((sMm + 16) / 3.2, 2)); // lower lip
		a += 10 * Math.exp(-Math.pow((sMm + 30) / 3.5, 2)); // chin
		return a;
	};

	const sliceStride = vw * vh;
	for (let k = 0; k < vd; k++) {
		const sMm = k - 45;
		const skinA = skinAnteriorAt(sMm);
		if (skinA === null) continue;
		for (let j = 0; j < vh; j++) {
			const aMm = j - 10;
			if (aMm > skinA) continue;
			const isBone = aMm < skinA - 8;
			const val = isBone ? opts.boneVal : opts.softVal;
			for (let i = 0; i < vw; i++) {
				const lMm = i - 25;
				if (Math.abs(lMm) <= 14) {
					vol[k * sliceStride + j * vw + i] = val;
				}
			}
		}
	}

	if (opts.injectWhisker) {
		// 1-voxel-thick bright whisker sticking far anteriorly into air at l=0, s=0 (k=45, i=25)
		for (let j = 42; j <= 57; j++) {
			vol[45 * sliceStride + j * vw + 25] = opts.boneVal;
		}
	}

	if (opts.injectNanVoxels) {
		// Inject NaN at top and bottom margins and one interior voxel
		for (let j = 0; j < vh; j++) {
			vol[2 * sliceStride + j * vw + 25] = Number.NaN;
			vol[(vd - 3) * sliceStride + j * vw + 25] = Number.NaN;
		}
		vol[45 * sliceStride + 20 * vw + 25] = Number.NaN;
	}

	const frame: SoftTissueHeadFrame3D = {
		originMm: [0, 0, 0],
		leftUnit: [1, 0, 0],
		anteriorUnit: [0, 1, 0],
		superiorUnit: [0, 0, 1],
	};

	return {
		volume: vol,
		dimensions: { width: vw, height: vh, depth: vd },
		worldToIjk: buildIdentityWorldToIjk(-25, -10, -45, 1),
		frame,
	};
}

function buildFull2DFaceProfile(facing: "right" | "left") {
	const width = 240;
	const height = 260;
	const gray = new Float32Array(width * height);
	const smoothstep = (t: number) => {
		const c = Math.max(0, Math.min(1, t));
		return c * c * (3 - 2 * c);
	};
	const knots: ReadonlyArray<readonly [number, number]> = [
		[18, 152], // forehead top
		[38, 166], // Gs (glabella' protrusion above N at y=60)
		[58, 154], // Ns concavity
		[96, 198], // Prn (nose tip)
		[112, 170], // Sn (subnasale)
		[120, 166], // As concavity between Sn and Ls
		[130, 186], // Ls (upper lip)
		[140, 166], // Su/Sl closed lip contact (or cleft center)
		[150, 182], // Li (lower lip)
		[166, 162], // Sm (mentolabial fold)
		[184, 176], // Pog' (soft chin)
		[200, 158], // Mp (Me' inferior chin)
		[218, 118], // Cv (deep cervical/throat angle)
		[252, 114], // neck descending
	];
	const evalX = (y: number): number | null => {
		if (y < 18 || y > 252) return null;
		for (let i = 0; i < knots.length - 1; i++) {
			const k0 = knots[i];
			const k1 = knots[i + 1];
			if (!k0 || !k1) continue;
			if (y >= k0[0] && y <= k1[0]) {
				const t = (y - k0[0]) / Math.max(1e-6, k1[0] - k0[0]);
				return k0[1] + (k1[1] - k0[1]) * smoothstep(t);
			}
		}
		return null;
	};

	for (let y = 0; y < height; y++) {
		const sx = evalX(y);
		if (sx === null) continue;
		for (let x = 0; x < width; x++) {
			const cx = facing === "right" ? x : width - 1 - x;
			if (cx >= 36 && cx <= sx) {
				gray[y * width + x] = cx <= sx - 8 ? 200 : 48;
			}
		}
	}

	const m = (x: number, y: number) => ({ x: facing === "right" ? x : width - 1 - x, y });
	const anchors: SoftTissueBoneAnchors = {
		S: m(84, 68),
		N: m(146, 58),
		ANS: m(156, 108),
		A: m(152, 118),
		U1t: m(162, 138),
		B: m(146, 160),
		Pog: m(150, 182),
		Me: m(140, 198),
		scaleMmPerPixel: 1.0,
	};

	return { gray, width, height, anchors, m };
}

describe("Oraxis MIT cephoutline: 3D 21-slice silhouette & 1D profile", () => {
	it("samples 21 sagittal slices [-20..+20 mm, step 2], suppresses 1-px whisker via median(7), and avoids NaN edge pull", () => {
		const v = buildSynthetic3DProfileVolume({
			airVal: -1000,
			softVal: -40,
			boneVal: 900,
			injectWhisker: true,
			injectNanVoxels: true,
		});

		const res = extractSoftTissueProfile3D({
			...v,
			levels: { airSoft: -1000, soft: -40 },
			anteriorRangeMm: [60, -10],
			superiorRangeMm: [45, -45],
			anteriorStepMm: 1.0,
			superiorStepMm: 1.0,
			binaryOpening: false, // Prove median(7) alone defeats the 1-row whisker!
		});

		assert.equal(res.silhouette.sliceCount, 21);
		assert.equal(res.silhouette.lateralStepMm, 2.0);
		assert.ok(Math.abs(res.silhouette.threshold - (-1000 + 0.15 * 960)) < 1e-6);
		assert.equal(res.profile.isUsable, true);

		// At s=0 (row 45), rawXByRow catches the whisker (~57 mm), smoothed xByRow kills it back near ~26 mm!
		const whiskerRow = 45;
		const rawVal = res.profile.rawXByRow[whiskerRow] ?? Number.NaN;
		const smoothVal = res.profile.xByRow[whiskerRow] ?? Number.NaN;
		assert.ok(rawVal > 45, `Expected raw whisker spike > 45 mm, got ${rawVal}`);
		assert.ok(smoothVal < 36, `Expected median(7) to suppress whisker < 36 mm, got ${smoothVal}`);

		// Edges bordering NaN rows at top/bottom must stay near true skin (~24 mm), NOT pulled to 0!
		const topValid = Array.from(res.profile.xByRow).findIndex((x) => Number.isFinite(x));
		assert.ok(topValid > 0);
		const edgeVal = res.profile.xByRow[topValid] ?? 0;
		assert.ok(edgeVal > 18 && edgeVal < 32, `Expected edge near 24 mm without NaN/0 pull, got ${edgeVal}`);

		// Exact straight vertical line x=100 bordered by NaN must stay exactly 100.0 (NOT drop to 50.0!)
		const straightMask = new Uint8Array(60 * 50);
		const antCoords = new Float64Array(60);
		for (let i = 0; i < 60; i++) antCoords[i] = 159 - i; // col 59 => 100.0
		const supCoords = new Float64Array(50);
		for (let r = 0; r < 50; r++) supCoords[r] = 49 - r;
		for (let r = 10; r < 40; r++) {
			straightMask[r * 60 + 59] = 1;
		}
		straightMask[25 * 60 + 19] = 1; // isolated spike at 140.0
		const straightProfile = extractProfileFromSilhouetteMask({
			width: 60,
			height: 50,
			sliceCount: 1,
			anteriorStepMm: 1,
			superiorStepMm: 1,
			lateralStepMm: 2,
			anteriorCoordsMm: antCoords,
			superiorCoordsMm: supCoords,
			mask: straightMask,
			threshold: 0,
			airSoft: 0,
			soft: 1,
			foregroundCount: 31,
		});
		assert.equal(straightProfile.rawXByRow[25], 140);
		assert.ok(Math.abs((straightProfile.xByRow[25] ?? 0) - 100) < 1e-6);
		assert.ok(Math.abs((straightProfile.xByRow[10] ?? 0) - 100) < 1e-6);
		assert.ok(Math.abs((straightProfile.xByRow[39] ?? 0) - 100) < 1e-6);
		assert.equal(Number.isNaN(straightProfile.xByRow[9]), true);
		assert.equal(Number.isNaN(straightProfile.xByRow[40]), true);

		// NaN rows stay NaN (not converted into 0)
		assert.equal(Number.isNaN(res.profile.xByRow[0]), true);
		assert.equal(Number.isNaN(res.profile.xByRow[res.profile.xByRow.length - 1]), true);
		assert.ok(res.profile.segments.length >= 1);
	});

	it("preserves exact affine invariance (air=-1000 vs +1024, scale ×2.5)", () => {
		const baseAir = -1000;
		const baseSoft = -40;
		const baseBone = 900;
		const v1 = buildSynthetic3DProfileVolume({
			airVal: baseAir,
			softVal: baseSoft,
			boneVal: baseBone,
		});

		const scale = 2.5;
		const offset = 1024 - baseAir * scale; // maps -1000 -> +1024
		const v2 = buildSynthetic3DProfileVolume({
			airVal: baseAir * scale + offset,
			softVal: baseSoft * scale + offset,
			boneVal: baseBone * scale + offset,
		});

		const p1 = extractSoftTissueProfile3D({
			...v1,
			levels: { airSoft: baseAir, soft: baseSoft },
			anteriorRangeMm: [60, -10],
			superiorRangeMm: [45, -45],
			anteriorStepMm: 1.0,
			superiorStepMm: 1.0,
		});
		const p2 = extractSoftTissueProfile3D({
			...v2,
			levels: { airSoft: baseAir * scale + offset, soft: baseSoft * scale + offset },
			anteriorRangeMm: [60, -10],
			superiorRangeMm: [45, -45],
			anteriorStepMm: 1.0,
			superiorStepMm: 1.0,
		});

		assert.deepEqual(p2.silhouette.mask, p1.silhouette.mask);
		assert.equal(p2.profile.validCount, p1.profile.validCount);
		for (let i = 0; i < p1.profile.xByRow.length; i++) {
			const a = p1.profile.xByRow[i] ?? Number.NaN;
			const b = p2.profile.xByRow[i] ?? Number.NaN;
			if (Number.isNaN(a)) {
				assert.equal(Number.isNaN(b), true);
			} else {
				assert.ok(Math.abs(a - b) < 1e-6, `Affine mismatch at row ${i}: ${a} vs ${b}`);
			}
		}
	});

	it("enforces maxGridCells RAM guard and aborts cleanly via AbortSignal", () => {
		const v = buildSynthetic3DProfileVolume({ airVal: -1000, softVal: -40, boneVal: 900 });
		const capped = extractSoftTissueSilhouette3D({
			...v,
			levels: { airSoft: -1000, soft: -40 },
			anteriorRangeMm: [140, -60],
			superiorRangeMm: [170, -130],
			anteriorStepMm: 0.5,
			superiorStepMm: 0.5,
			maxGridCells: 1000,
		});
		assert.ok(capped.width * capped.height <= 1200);
		assert.ok(capped.anteriorStepMm > 0.5);

		// Pre-aborted signal throws AbortError immediately
		const preAborted = new AbortController();
		preAborted.abort();
		assert.throws(
			() =>
				extractSoftTissueSilhouette3D({
					...v,
					levels: { airSoft: -1000, soft: -40 },
					anteriorRangeMm: [60, -10],
					superiorRangeMm: [45, -45],
					signal: preAborted.signal,
				}),
			(err: unknown) => err instanceof Error && err.name === "AbortError",
		);
		assert.throws(
			() => extractProfileFromSilhouetteMask(capped, { signal: preAborted.signal }),
			(err: unknown) => err instanceof Error && err.name === "AbortError",
		);
		assert.throws(
			() => computeContourDraftLandmarks({ frameWidth: 200, frameHeight: 200, signal: preAborted.signal }),
			(err: unknown) => err instanceof Error && err.name === "AbortError",
		);

		// Mid-flight abort inside slice 3 stops before slice 20
		const midAbort = new AbortController();
		let slicesVisited = 0;
		assert.throws(
			() =>
				extractSoftTissueSilhouette3D({
					...v,
					levels: { airSoft: -1000, soft: -40 },
					anteriorRangeMm: [60, -10],
					superiorRangeMm: [45, -45],
					anteriorStepMm: 2.0,
					superiorStepMm: 2.0,
					signal: midAbort.signal,
					onSlice: (idx) => {
						slicesVisited += 1;
						if (idx === 2) midAbort.abort();
					},
				}),
			(err: unknown) => err instanceof Error && err.name === "AbortError",
		);
		assert.equal(slicesVisited, 3);
	});
});

describe("Oraxis MIT _more_soft: secondary landmarks (Gs, As, Su, Sl, Mp, Gp, Cv)", () => {
	it("detects primary and secondary landmarks within accuracy budget on both right and left profiles", () => {
		for (const facing of ["right", "left"] as const) {
			const { gray, width, height, anchors, m } = buildFull2DFaceProfile(facing);
			const curve = extractSoftTissueProfileCurve(gray, width, height, facing);
			assert.equal(curve.isUsable, true);

			// Note: Gaussian σ=3.0 shifts narrow sharp peak maxima inward by ~2–5 px (Ls 186 -> 180.9, Sn 112 -> 118).
			const primary = detectSoftTissueProfileLandmarks(curve, anchors, facing);
			assert.equal(primary.isUsable, true);
			assert.ok(primary.Prn && dist(primary.Prn, m(198, 96)) <= 2.5);
			assert.ok(primary.Ls && dist(primary.Ls, m(186, 130)) <= 5.5);
			assert.ok(primary.Li && dist(primary.Li, m(182, 150)) <= 3.5);
			assert.ok(primary.Pog_prime && dist(primary.Pog_prime, m(176, 184)) <= 2.5);
			assert.ok(primary.Sm && dist(primary.Sm, m(162, 166)) <= 2.5);
			assert.ok(primary.Sn && dist(primary.Sn, m(170, 112)) <= 7.0);

			const secondary = detectSecondarySoftTissueLandmarks(curve, primary, anchors, facing);
			assert.ok(secondary.Gs && dist(secondary.Gs, m(166, 38)) <= 2.5, `Gs mismatch (${facing})`);
			assert.ok(secondary.As && dist(secondary.As, m(166, 120)) <= 4.0, `As mismatch (${facing})`);
			assert.ok(secondary.Su && secondary.Sl, `Missing Su/Sl (${facing})`);
			assert.ok(secondary.Gp, `Missing Gp (${facing})`);
			assert.ok(secondary.Mp && secondary.Mp.y >= 198, `Mp too high (${facing}): ${String(secondary.Mp?.y)}`);
			assert.ok(secondary.Cv && dist(secondary.Cv, m(118, 218)) <= 6.0, `Cv mismatch (${facing})`);

			// Strict Y-down anatomical order (no sign-inversion flipping lips & nose):
			// Gs < N < Prn < Sn < Ls < Su <= Sl < Li < Sm < Pog' < Mp < Cv
			assert.ok(secondary.Gs && anchors.N && secondary.Gs.y < anchors.N.y);
			assert.ok(anchors.N && primary.Prn && anchors.N.y < primary.Prn.y);
			assert.ok(primary.Prn && primary.Sn && primary.Prn.y < primary.Sn.y);
			assert.ok(primary.Sn && primary.Ls && primary.Sn.y < primary.Ls.y);
			assert.ok(primary.Ls && secondary.Su && primary.Ls.y < secondary.Su.y);
			assert.ok(secondary.Su && secondary.Sl && secondary.Su.y <= secondary.Sl.y);
			assert.ok(secondary.Sl && primary.Li && secondary.Sl.y < primary.Li.y);
			assert.ok(primary.Li && primary.Sm && primary.Li.y < primary.Sm.y);
			assert.ok(primary.Sm && primary.Pog_prime && primary.Sm.y < primary.Pog_prime.y);
			assert.ok(primary.Pog_prime && secondary.Mp && primary.Pog_prime.y < secondary.Mp.y);
			assert.ok(secondary.Mp && secondary.Cv && secondary.Mp.y < secondary.Cv.y);
		}
	});

	it("returns null honestly when windows contain fewer than 3 valid points or < 10 for Cv", () => {
		const width = 100;
		const height = 100;
		const xByRow = new Float64Array(height).fill(Number.NaN);
		// Only 2 valid rows above N -> Gs must be null; only 6 rows below Me -> Cv must be null
		xByRow[30] = 60;
		xByRow[31] = 60;
		for (let y = 70; y < 76; y++) xByRow[y] = 55;

		const sparseCurve = {
			width,
			height,
			facing: "right" as const,
			xByRow,
			rawXByRow: xByRow,
			segments: [],
			validCount: 8,
			minValidY: 30,
			maxValidY: 75,
			backgroundLevel: 0,
			tissueLevel: 1,
			threshold: 0.15,
			anteriorBorderClipRatio: 0,
			isAnteriorCropped: false,
			isUsable: true,
			doubtReasonRu: null,
		};
		const emptyPrimary = {
			Prn: null,
			Sn: null,
			Ls: null,
			Li: null,
			Pog_prime: null,
			Ns: null,
			Sm: null,
			detectedCount: 0,
			isUsable: false,
			doubt: true,
			doubtReasonsRu: [],
		};
		const res = detectSecondarySoftTissueLandmarks(
			sparseCurve,
			emptyPrimary,
			{ N: { x: 50, y: 50 }, Me: { x: 50, y: 70 }, scaleMmPerPixel: 1.0 },
			"right",
		);
		assert.equal(res.Gs, null);
		assert.equal(res.As, null);
		assert.equal(res.Su, null);
		assert.equal(res.Sl, null);
		assert.equal(res.Cv, null);
	});
});

describe("Oraxis MIT classic norms: Kim EI, Slavicek, Ricketts, Rocabado, Merrifield, Jarabak & Md", () => {
	it("verifies Rocabado craniocervical norms, negative hyoid triangle, and honest null handling", () => {
		assert.equal(ROCABADO_NORMS.craniocervicalAngleDeg.mean, 101);
		assert.equal(ROCABADO_NORMS.craniocervicalAngleDeg.sd, 5);
		assert.equal(ROCABADO_NORMS.c0C1MinMm, 4);
		assert.equal(ROCABADO_NORMS.c0C1MaxMm, 9);
		assert.equal(ROCABADO_NORMS.c1C2MinMm, 4);
		assert.equal(ROCABADO_NORMS.c1C2MaxMm, 9);
		assert.equal(ROCABADO_NORMS.hyoidHBelowC3RGnMm.mean, 5);
		assert.equal(ROCABADO_NORMS.hyoidHBelowC3RGnMm.sd, 2);

		const normal = computeRocabadoAnalysis({
			pns: { x: 100, y: 0 },
			oc: { x: 0, y: 0 }, // horizontal McGregor plane
			c2: { x: 0, y: 100 },
			od: { x: Math.tan((-11 * Math.PI) / 180) * 100, y: 0 }, // angle = 101 deg
			c1: { x: 0, y: 6 }, // C0-C1 = 6 mm
			c1i: { x: 10, y: 10 },
			c2s: { x: 10, y: 17 }, // C1-C2 = 7 mm
			c3: { x: 0, y: 80 },
			rgn: { x: 80, y: 80 },
			h: { x: 40, y: 85 }, // +5 mm below C3-RGn
			scaleMmPerPixel: 1.0,
		});
		assert.equal(normal.craniocervicalAngleDeg, 101);
		assert.equal(normal.craniocervicalStatus, "normal");
		assert.equal(normal.c0C1Mm, 6);
		assert.equal(normal.c0C1Status, "normal");
		assert.equal(normal.c1C2Mm, 7);
		assert.equal(normal.c1C2Status, "normal");
		assert.equal(normal.hyoidHBelowC3RGnMm, 5);
		assert.equal(normal.hyoidStatus, "normal");
		assert.equal(normal.hyoidTriangleNegative, false);
		assert.equal(normal.availableCount, 4);

		// Hyoid above C3-RGn line -> negative triangle
		const negHyoid = computeRocabadoAnalysis({
			c3: { x: 0, y: 80 },
			rgn: { x: 80, y: 80 },
			h: { x: 40, y: 76 },
			scaleMmPerPixel: 1.0,
		});
		assert.equal(negHyoid.hyoidHBelowC3RGnMm, -4);
		assert.equal(negHyoid.hyoidTriangleNegative, true);
		assert.equal(negHyoid.hyoidStatus, "low");
		assert.equal(negHyoid.c0C1Mm, null);
		assert.equal(negHyoid.c1C2Mm, null);

		// Missing scale returns null for linear distances while keeping angle
		const unscaled = computeRocabadoAnalysis({
			pns: { x: 100, y: 0 },
			oc: { x: 0, y: 0 },
			c1: { x: 0, y: 6 },
			c2: { x: 0, y: 100 },
			od: { x: -19.4, y: 0 },
		});
		assert.equal(unscaled.c0C1Mm, null);
		assert.ok(unscaled.craniocervicalAngleDeg !== null);
	});

	it("cross-verifies Kim EI, Slavicek IVP/LFH2010, Ricketts age(12 vs 25), Merrifield, Jarabak & Md", () => {
		const ei = computeKimExtractionIndex({
			odiDeg: 70,
			apdiDeg: 80,
			interincisalDeg: 130,
			upperLipELineMm: 2,
			lowerLipELineMm: 1,
		});
		assert.equal(ei?.value, 147);
		assert.equal(ei?.zone, "extraction");

		assert.equal(computeSlavicekIvpFromAngles(25, 90, 45)?.ivpDeg, 45);
		assert.equal(computeSlavicekLfh2010FromAngles(64, 80, 90)?.lfh2010Deg, 43.97);

		const age12 = getRickettsAgeAdjustedNorm("u6_to_ptv", 12);
		const age25 = getRickettsAgeAdjustedNorm("u6_to_ptv", 25);
		assert.equal(age12.mean, 15);
		assert.equal(age25.mean, 21);
		assert.equal(age25.effectiveAgeYears, 18);

		const merr = computeMerrifieldHeights(
			{
				ANS: { x: 100, y: 0 },
				PNS: { x: 0, y: 0 },
				Me: { x: 100, y: 100 },
				Go: { x: 0, y: 100 },
				Ar: { x: 0, y: 30 },
			},
			1.0,
		);
		assert.equal(merr?.ratioPercent, 70);

		const jar = computeJarabakExtendedAnalysis(
			{
				S: { x: 0, y: 0 },
				N: { x: 71, y: 0 },
				Ar: { x: 0, y: 32 },
				Go: { x: 0, y: 76 },
				Me: { x: 71, y: 76 },
			},
			1.0,
		);
		assert.equal(jar.sArToArGoPercent, 72.7);
		assert.equal(jar.goMeToSnPercent, 100);

		const md = computeOraxisMdLandmarkFromU6AndUit({ x: 100, y: 200 }, { x: 200, y: 200 }, 0.5);
		assert.equal(ORAXIS_MD_DISTAL_OFFSET_MM, 7.0);
		assert.equal(md?.point.x, 86);
		assert.equal(md?.noteRu, ORAXIS_MD_LANDMARK_NOTE_RU);
	});
});

describe("Oraxis MIT cephdoubt: LR=4.5 mm, 2D/3D SD tables & NOTE_DOUBT reasons", () => {
	it("includes all 28 2D SD entries and 90 3D SD entries with max(k_doubt*sd, floor)", () => {
		assert.equal(Object.keys(CEPH_TYPICAL_2D_SD_MM).length, 28);
		assert.equal(CEPH_TYPICAL_2D_SD_MM.U6, 3.3);
		assert.equal(CEPH_TYPICAL_2D_SD_MM.L6, 2.6);
		assert.equal(CEPH_TYPICAL_2D_SD_MM.R1, 5.3);
		assert.equal(CEPH_TYPICAL_2D_SD_MM.R3, 5.0);
		assert.equal(CEPH_TYPICAL_2D_SD_MM.Sn, 2.7);

		assert.equal(Object.keys(CEPH_TYPICAL_3D_SD_MM).length, 90);
		assert.equal(CEPH_TYPICAL_3D_SD_MM.XiL?.sdMm, 2.2);
		assert.equal(CEPH_TYPICAL_3D_SD_MM.WaL?.sdMm, 11.0);
		assert.equal(CEPH_TYPICAL_3D_SD_MM.S?.sdMm, 4.2);
		assert.equal(CEPH_DOUBT_PARAMS.kDoubt, 2.0);
		assert.equal(CEPH_DOUBT_PARAMS.floorMm, 2.5);
		assert.equal(CEPH_DOUBT_PARAMS.bilateralDivergenceMm, 4.5);

		// max(2.0 * 1.0, 2.5) = 2.5 floor; max(2.0 * 4.2, 2.5) = 8.4
		assert.equal(computeCephTypical3dDoubtThresholdMm("UNKNOWN_POINT"), 2.5);
		assert.equal(computeCephTypical3dDoubtThresholdMm("S"), 8.4);
		assert.equal(computeCephTypical3dDoubtThresholdMm("LIT"), 4.2);
	});

	it("uses LR=4.5 mm default and emits all 4 NOTE_DOUBT reasons + <3 contour points warning", () => {
		// 3.8 mm bilateral gap -> silent under default LR = 4.5 mm
		const silent = evaluateCephLandmarkDoubts(CLASS_I_NORMAL_LANDMARKS_PRESET, 800, 700, {
			scaleMmPerPixel: 0.2,
			bilateralPairs: {
				Go: { left: { x: 250, y: 430 }, right: { x: 250, y: 449 } }, // 19 * 0.2 = 3.8 mm
			},
		});
		assert.deepEqual(silent, []);

		// 4.8 mm bilateral gap -> flagged under default LR = 4.5 mm
		const flagged = evaluateCephLandmarkDoubts(CLASS_I_NORMAL_LANDMARKS_PRESET, 800, 700, {
			scaleMmPerPixel: 0.2,
			bilateralPairs: {
				Go: { left: { x: 250, y: 430 }, right: { x: 250, y: 454 } }, // 24 * 0.2 = 4.8 mm
			},
			sellaUncertain: true,
			sellaAtFovEdge: true,
			metalNearLowerIncisor: true,
			frankfurtUnreliable: true,
			contourPointCount: 2,
		});

		const codes = flagged.map((d) => `${d.key}:${d.code}`);
		assert.ok(codes.includes("Go:bilateral_asymmetry"));
		assert.ok(codes.includes("S:sella_uncertain"));
		assert.ok(codes.includes("S:sella_fov_edge"));
		assert.ok(codes.includes("L1t:metal_near_lower_incisor"));
		assert.ok(codes.includes("L1a:metal_near_lower_incisor"));
		assert.ok(codes.includes("Po:frankfurt_unreliable"));
		assert.ok(codes.includes("N:insufficient_contour_points"));

		const sellaEdge = flagged.find((d) => d.code === "sella_fov_edge");
		assert.ok(sellaEdge?.messageRu.includes(CEPH_NOTE_DOUBT_REASONS_RU.sellaAtFovEdge));
		const metal = flagged.find((d) => d.code === "metal_near_lower_incisor");
		assert.ok(metal?.messageRu.includes(CEPH_NOTE_DOUBT_REASONS_RU.metalNearLowerIncisor));
	});
});
