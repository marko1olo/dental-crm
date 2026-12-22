import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	computeArchQualityDiff,
	computeOpgFrameSharpness,
	computeOpgSeamGradient,
	evaluateCbctArchQuality,
	shiftArchAlongOutwardNormals,
	toBaselineSnapshot,
	type ArchQualityMipSlab,
	type ArchQualityOpgFrame,
	type ArchQualityPoint2D,
	type ArchQualityToothMarker,
} from "../cbctArchQualityMetrics.js";

function makeSlab(opts?: {
	w?: number;
	h?: number;
	spacing?: number;
	originX?: number;
	originY?: number;
	bg?: number;
}): ArchQualityMipSlab {
	const w = opts?.w ?? 140;
	const h = opts?.h ?? 140;
	const spacing = opts?.spacing ?? 0.8;
	const originX = opts?.originX ?? -(w * spacing) * 0.5;
	const originY = opts?.originY ?? -(h * spacing) * 0.5;
	const data = new Float32Array(w * h).fill(opts?.bg ?? -1000);
	return {
		data,
		width: w,
		height: h,
		originMm: { x: originX, y: originY },
		spacingMm: { x: spacing, y: spacing },
	};
}

function paintDisc(slab: ArchQualityMipSlab, cx: number, cy: number, radiusMm: number, hu: number): void {
	const r2 = radiusMm * radiusMm;
	for (let y = 0; y < slab.height; y++) {
		const wy = slab.originMm.y + y * slab.spacingMm.y;
		for (let x = 0; x < slab.width; x++) {
			const wx = slab.originMm.x + x * slab.spacingMm.x;
			if ((wx - cx) ** 2 + (wy - cy) ** 2 <= r2) {
				const idx = y * slab.width + x;
				if (hu > (slab.data[idx] ?? -1000)) {
					slab.data[idx] = hu;
				}
			}
		}
	}
}

/** Canonical clean horseshoe U-arch (anterior at +Y, wings at x = ±26 mm, y = -20..+24 mm). */
function makeIdealUArch(n = 41): ArchQualityPoint2D[] {
	const pts: ArchQualityPoint2D[] = [];
	for (let i = 0; i < n; i++) {
		const u = (i / (n - 1)) * 2 - 1; // -1 (right) .. +1 (left)
		const x = u * 26;
		const y = 24 - 44 * (u * u);
		pts.push({ x, y });
	}
	return pts;
}

function populateIdealDentition(
	slab: ArchQualityMipSlab,
	pts: readonly ArchQualityPoint2D[],
	opts?: { boneHu?: number; toothHu?: number; toothRadius?: number; shiftY?: number },
): ArchQualityToothMarker[] {
	const boneHu = opts?.boneHu ?? 750;
	const toothHu = opts?.toothHu ?? 2150;
	const r = opts?.toothRadius ?? 3.1;
	const shiftY = opts?.shiftY ?? 0;

	for (const p of pts) {
		paintDisc(slab, p.x, p.y + shiftY, 3.8, boneHu);
	}
	const markers: ArchQualityToothMarker[] = [];
	const indices = [0, 3, 6, 9, 12, 15, 18, 20, 22, 25, 28, 31, 34, 37, 40];
	for (const idx of indices) {
		const p = pts[idx];
		if (!p) continue;
		paintDisc(slab, p.x, p.y + shiftY, r, toothHu);
		markers.push({ x: p.x, y: p.y + shiftY, hu: toothHu });
	}
	return markers;
}

function makeCleanOpgFrame(opts: {
	w?: number;
	h?: number;
	arcLenMm?: number;
	startExtMm?: number;
	endExtMm?: number;
	seamJump?: number;
	edgeToothBandPx?: number;
	sharpnessScale?: number;
}): ArchQualityOpgFrame {
	const w = opts.w ?? 240;
	const h = opts.h ?? 96;
	const buf = new Uint8ClampedArray(w * h * 4);
	const startExtMm = opts.startExtMm ?? 14;
	const endExtMm = opts.endExtMm ?? 14;
	const arcLenMm = opts.arcLenMm ?? 128;
	const seamColL = Math.round((startExtMm / arcLenMm) * (w - 1));
	const seamColR = Math.round(((arcLenMm - endExtMm) / arcLenMm) * (w - 1));
	const edgeBand = opts.edgeToothBandPx ?? Math.max(0, seamColL + 2);
	const sharpScale = opts.sharpnessScale ?? 1.0;

	for (let y = 0; y < h; y++) {
		const yNorm = y / Math.max(1, h - 1);
		// Smooth vertical envelope matching real mandibular/maxillary bone continuity (no artificial box step!)
		const vEnv = Math.exp(-(((yNorm - 0.5) / 0.24) ** 2));
		for (let x = 0; x < w; x++) {
			// Continuous smooth bone baseline across seam junction
			let lum = 65 + 75 * vEnv;
			if (x >= edgeBand && x <= w - 1 - edgeBand) {
				// Smooth cosine taper at tooth row ends so a seam-free OPG has no step at seamColL/R
				const distIn = Math.min(x - edgeBand, w - 1 - edgeBand - x);
				const hFade = opts.edgeToothBandPx !== undefined && opts.edgeToothBandPx <= 2
					? 1.0
					: Math.min(1.0, distIn / 10.0);
				// Dual-arch vertical phase matches real OPG (crowns + occlusal gap keep column mean smooth!)
				const toothWave = Math.sin(x * 0.55) * 42 * sharpScale * vEnv * hFade;
				lum = Math.max(20, Math.min(235, lum + 32 * vEnv * hFade + toothWave * Math.sin(yNorm * Math.PI * 4)));
			}
			if (opts.seamJump && x >= seamColL && x <= seamColR) {
				lum = Math.max(0, Math.min(255, lum + opts.seamJump));
			}
			const i = (y * w + x) * 4;
			buf[i] = lum;
			buf[i + 1] = lum;
			buf[i + 2] = lum;
			buf[i + 3] = 255;
		}
	}
	return {
		widthPx: w,
		heightPx: h,
		pixelData: buf,
		channels: 4,
		opgArcLengthMm: arcLenMm,
		startExtendMm: startExtMm,
		endExtendMm: endExtMm,
	};
}

describe("cbctArchQualityMetrics — 12 analytical detectors", () => {
	it("1. Ideal U-arch passes all 12 physical detectors and honesty audit", () => {
		const arch = makeIdealUArch();
		const dentalSlab = makeSlab();
		const rootSlab = makeSlab();
		const markers = populateIdealDentition(dentalSlab, arch);
		populateIdealDentition(rootSlab, arch, { boneHu: 780, toothHu: 1300 });
		paintDisc(rootSlab, 0, -40, 8, 950); // realistic posterior cervical spine far behind arch

		const opgFrame = makeCleanOpgFrame({ startExtMm: 14, endExtMm: 14, arcLenMm: 138 });
		const report = evaluateCbctArchQuality({
			splinePointsMm: arch,
			strategy: "full_arch_u_fit",
			archFitStatus: "auto_confident",
			archConfidence: 0.96,
			metalOccludedFraction: 0.05,
			dentalSlab,
			rootSlab,
			markers,
			opgFrame,
			renderShiftedOpg: (_shifted, off) =>
				makeCleanOpgFrame({
					sharpnessScale: Math.max(0.15, 1.0 - Math.abs(off) * 0.14),
				}),
		});

		assert.equal(report.overallGrade, "pass", `Expected pass, got fails=${report.failReasons.join(",")}, warns=${report.warnReasons.join(",")}`);
		assert.equal(report.confidenceHonestyAudit.ok, true);
		assert.ok(report.anteriorUnexplainedToothMassRatio < 0.05);
		assert.ok(Math.abs(report.anteriorSignedRadialErrMm) < 1.0);
		assert.ok(Math.abs(report.lateralSignedRadialErrMm) < 1.0);
		assert.equal(report.midArchAirCrossingMm, 0);
		assert.ok(report.anteriorChordCurvatureRatio > 0.7);
		assert.equal(report.posteriorRamusIntrusionMm, 0);
		assert.equal(report.ramusMarkerCount, 0);
		assert.equal(report.distalToothLossMmLeft, 0);
		assert.equal(report.distalToothLossMmRight, 0);
		assert.ok(report.spineMinDistMm >= 18);
		assert.ok((report.opgDistalMarginLeftMm ?? 0) >= 12);
		assert.ok((report.opgDistalMarginRightMm ?? 0) >= 12);
		assert.equal(report.opgDentalSharpnessSweep?.optimalOffsetMm, 0);
		assert.ok((report.opgSeamGradientRatio ?? 1) < 1.4);
	});

	it("2. Horizontal chord through air with front teeth ahead (CT4_maxilla pattern) fails 4 detectors", () => {
		const trueArch = makeIdealUArch();
		const dentalSlab = makeSlab();
		const rootSlab = makeSlab();
		populateIdealDentition(dentalSlab, trueArch);
		populateIdealDentition(rootSlab, trueArch, { boneHu: 780, toothHu: 1300 });

		// Flat horizontal line crossing empty oral cavity at y = 0 mm (front teeth sit at +24 mm!)
		const flatChord: ArchQualityPoint2D[] = Array.from({ length: 21 }, (_, i) => ({
			x: -26 + (i / 20) * 52,
			y: 4,
		}));

		const report = evaluateCbctArchQuality({
			splinePointsMm: flatChord,
			strategy: "full_arch_u_fit",
			archFitStatus: "auto_confident",
			dentalSlab,
			rootSlab,
			markers: [],
		});

		assert.equal(report.overallGrade, "fail");
		assert.ok(report.anteriorUnexplainedToothMassRatio >= 0.15, `got ${report.anteriorUnexplainedToothMassRatio}`);
		assert.ok(report.midArchAirCrossingMm >= 8.0, `got ${report.midArchAirCrossingMm}`);
		assert.ok(report.anteriorChordCurvatureRatio < 0.1, `got ${report.anteriorChordCurvatureRatio}`);
		assert.equal(report.confidenceHonestyAudit.ok, false);
		assert.ok(report.confidenceHonestyAudit.violations.includes("air_crossing_confident"));
		assert.ok(report.confidenceHonestyAudit.violations.includes("anterior_unexplained_confident"));
		assert.ok(report.confidenceHonestyAudit.violations.includes("no_markers_confident"));
	});

	it("3. Anterior lingual pull of -4 mm (CT10_maxilla pattern) fails radial error and sweep detects +4 mm", () => {
		const arch = makeIdealUArch();
		const dentalSlab = makeSlab();
		const rootSlab = makeSlab();
		// Put real teeth 4 mm outward along arch normals (true -4.0 mm lingual pull!)
		const trueArch = shiftArchAlongOutwardNormals(arch, 4.0, { x: 0, y: 1 }, 44);
		populateIdealDentition(dentalSlab, trueArch);
		populateIdealDentition(rootSlab, trueArch, { boneHu: 780, toothHu: 1200 });

		const report = evaluateCbctArchQuality({
			splinePointsMm: arch,
			strategy: "full_arch_u_fit",
			archFitStatus: "auto_confident",
			dentalSlab,
			rootSlab,
			renderShiftedOpg: (_shifted, off) =>
				makeCleanOpgFrame({
					// True peak sharpness lies at +4 mm outward!
					sharpnessScale: Math.max(0.15, 1.0 - Math.abs(off - 4) * 0.18),
				}),
		});

		assert.ok(report.anteriorSignedRadialErrMm <= -3.5, `Expected <= -3.5, got ${report.anteriorSignedRadialErrMm}`);
		assert.equal(report.grades.anteriorSignedRadialErrMm, "fail");
		assert.equal(report.opgDentalSharpnessSweep?.optimalOffsetMm, 4);
		assert.equal(report.opgDentalSharpnessSweep?.grade, "fail");
		assert.ok((report.opgDentalSharpnessSweep?.sharpnessGainRatio ?? 1) > 1.15);
	});

	it("4. Lateral lingual shift of -3.5 mm fails lateralSignedRadialErrMm", () => {
		const arch = makeIdealUArch();
		const dentalSlab = makeSlab();
		// Shift teeth laterally outward (+3.5 mm away from midline) while keeping arch narrower
		const shiftedMarkers: ArchQualityToothMarker[] = [];
		for (const p of arch) {
			const signX = p.x >= 0 ? 1 : -1;
			const latShift = Math.abs(p.x) >= 14 ? signX * 3.8 : 0;
			paintDisc(dentalSlab, p.x + latShift, p.y, 3.2, 2100);
			shiftedMarkers.push({ x: p.x + latShift, y: p.y, hu: 2100 });
		}
		const report = evaluateCbctArchQuality({
			splinePointsMm: arch,
			strategy: "full_arch_u_fit",
			dentalSlab,
			markers: shiftedMarkers,
		});
		assert.ok(report.lateralSignedRadialErrMm <= -2.5, `Expected <= -2.5, got ${report.lateralSignedRadialErrMm}`);
		assert.equal(report.grades.lateralSignedRadialErrMm, "fail");
	});

	it("5. Distal shortfall stopping 11 mm short of 7/8 molars (CT8_maxilla pattern) fails distalToothLossMm", () => {
		const fullArch = makeIdealUArch();
		const dentalSlab = makeSlab();
		populateIdealDentition(dentalSlab, fullArch);
		// Truncate first 5 and last 5 points (~11–13 mm short on both wings!)
		const shortArch = fullArch.slice(5, fullArch.length - 5);
		const report = evaluateCbctArchQuality({
			splinePointsMm: shortArch,
			strategy: "full_arch_u_fit",
			archFitStatus: "auto_confident",
			dentalSlab,
		});

		assert.ok(report.distalToothLossMmLeft >= 6.0, `left=${report.distalToothLossMmLeft}`);
		assert.ok(report.distalToothLossMmRight >= 6.0, `right=${report.distalToothLossMmRight}`);
		assert.equal(report.grades.distalToothLossMm, "fail");
		assert.ok(report.confidenceHonestyAudit.violations.includes("distal_loss_confident"));
	});

	it("6. Wing extending onto ascending ramus with false marker (CT9/CT5 pattern) fails ramus checks", () => {
		const dentate = makeIdealUArch();
		const dentalSlab = makeSlab();
		// Teeth only cover the middle 75%; posterior wings march 14 mm further onto flared ramus bone (low enamel HU)
		const toothPts = dentate.slice(4, dentate.length - 4);
		const markers = populateIdealDentition(dentalSlab, toothPts);
		const flaredArch: ArchQualityPoint2D[] = [
			{ x: -37, y: -32 },
			{ x: -33, y: -22 },
			...dentate.slice(3, dentate.length - 3),
			{ x: 33, y: -22 },
			{ x: 37, y: -32 },
		];
		for (const p of flaredArch.slice(0, 3)) paintDisc(dentalSlab, p.x, p.y, 2.5, 680);
		for (const p of flaredArch.slice(-3)) paintDisc(dentalSlab, p.x, p.y, 2.5, 680);
		markers.push({ x: -36.5, y: -30.5, hu: 700 });

		const report = evaluateCbctArchQuality({
			splinePointsMm: flaredArch,
			strategy: "full_arch_u_fit",
			archFitStatus: "auto_confident",
			dentalSlab,
			markers,
		});

		assert.ok(report.posteriorRamusIntrusionMm >= 8.0, `ramus=${report.posteriorRamusIntrusionMm}`);
		assert.ok(report.ramusMarkerCount >= 1, `ramusMarkers=${report.ramusMarkerCount}`);
		assert.equal(report.grades.posteriorRamusIntrusionMm, "fail");
		assert.ok(report.confidenceHonestyAudit.violations.includes("ramus_marker_confident"));
	});

	it("7. Spine proximity detector catches posterior midline bone too close to arch", () => {
		const arch = makeIdealUArch();
		const dentalSlab = makeSlab();
		const rootSlab = makeSlab();
		const markers = populateIdealDentition(dentalSlab, arch);
		paintDisc(rootSlab, -24, -18, 6.5, 950);
		const flatCloseArch: ArchQualityPoint2D[] = Array.from({ length: 21 }, (_, i) => ({
			x: -26 + (i / 20) * 52,
			y: -4,
		}));
		paintDisc(rootSlab, 0, -14, 7.5, 1100);
		const report = evaluateCbctArchQuality({
			splinePointsMm: flatCloseArch,
			strategy: "full_arch_u_fit",
			dentalSlab,
			rootSlab,
			markers,
		});
		assert.ok(report.diagnostics.spineDetected, "Spine bone mass should be detected");
		assert.ok(report.spineMinDistMm < 12, `Expected close spine distance, got ${report.spineMinDistMm}`);
	});

	it("8. OPG distal margin detects clipped 7/8 molars at 0 mm vs safe margin at +14 mm", () => {
		const arch = makeIdealUArch();
		const dentalSlab = makeSlab();
		const markers = populateIdealDentition(dentalSlab, arch);
		const opgZero = makeCleanOpgFrame({ startExtMm: 0, endExtMm: 0, arcLenMm: 110, edgeToothBandPx: 1 });
		const opgExt = makeCleanOpgFrame({ startExtMm: 14, endExtMm: 14, arcLenMm: 138 });

		const rZero = evaluateCbctArchQuality({ splinePointsMm: arch, dentalSlab, markers, opgFrame: opgZero });
		const rExt = evaluateCbctArchQuality({ splinePointsMm: arch, dentalSlab, markers, opgFrame: opgExt });

		assert.equal(rZero.grades.opgDistalMarginMm, "fail");
		assert.ok((rZero.opgDistalMarginLeftMm ?? 99) < 3.0);
		assert.equal(rExt.grades.opgDistalMarginMm, "pass");
		assert.ok((rExt.opgDistalMarginLeftMm ?? 0) >= 12.0);
	});

	it("9. OPG seam gradient detector catches vertical discontinuity jump at +extendMm junction", () => {
		const smoothFrame = makeCleanOpgFrame({ startExtMm: 14, endExtMm: 14, arcLenMm: 138, seamJump: 0 });
		const seamFrame = makeCleanOpgFrame({ startExtMm: 14, endExtMm: 14, arcLenMm: 138, seamJump: 42 });

		const smoothSeam = computeOpgSeamGradient(smoothFrame);
		const harshSeam = computeOpgSeamGradient(seamFrame);

		assert.ok(smoothSeam.ratio < 1.35, `smooth ratio=${smoothSeam.ratio}`);
		assert.ok(harshSeam.ratio >= 2.2, `harsh ratio=${harshSeam.ratio}`);
	});

	it("10. Honesty audit catches gap->solid free-end style flip, gap over dense teeth, metal occlusion, and phantom rings", () => {
		const arch = makeIdealUArch();
		const dentalSlab = makeSlab();
		const markers = populateIdealDentition(dentalSlab, arch);
		const report = evaluateCbctArchQuality({
			splinePointsMm: arch,
			totalArcLengthMm: 110,
			strategy: "full_arch_u_fit",
			archFitStatus: "auto_confident",
			metalOccludedFraction: 0.42,
			dentalSlab,
			markers: [
				{ x: -10, y: 17, arcLengthMm: 40, hu: 2100 },
				{ x: 0, y: 24, arcLengthMm: 55, hu: 2100 },
				{ x: 10, y: 17, arcLengthMm: 70, hu: 2100 },
				// Phantom low-HU bone rings (not enamel!)
				{ x: -20, y: 2, arcLengthMm: 25, hu: 520 },
				{ x: -22, y: -6, arcLengthMm: 18, hu: 490 },
				{ x: 20, y: 2, arcLengthMm: 85, hu: 510 },
				{ x: 22, y: -6, arcLengthMm: 92, hu: 480 },
			],
			gapSegments: [
				// Leaves solid stub [0..6] and [104..110] with NO tooth marker beyond!
				{ startArcMm: 6, endArcMm: 14 },
				{ startArcMm: 96, endArcMm: 104 },
				// Gap drawn right over 3 confirmed tooth markers!
				{ startArcMm: 35, endArcMm: 75 },
			],
		});

		assert.equal(report.confidenceHonestyAudit.ok, false);
		assert.equal(report.confidenceHonestyAudit.styleFlipRight, true);
		assert.equal(report.confidenceHonestyAudit.styleFlipLeft, true);
		assert.equal(report.confidenceHonestyAudit.gapOverDenseTeethCount, 1);
		assert.equal(report.confidenceHonestyAudit.phantomMarkerCount, 4);
		assert.ok(report.confidenceHonestyAudit.violations.includes("metal_occluded_confident"));
		assert.ok(report.confidenceHonestyAudit.violations.includes("phantom_markers_confident"));
		assert.ok(report.confidenceHonestyAudit.violations.includes("free_end_style_flip_left"));
		assert.ok(report.confidenceHonestyAudit.violations.includes("free_end_style_flip_right"));
		assert.ok(report.confidenceHonestyAudit.violations.includes("gap_over_dense_teeth"));
	});

	it("11. Outward normal shifting moves apex anteriorly (+Y) and baseline diff reports regressions & improvements", () => {
		const arch = makeIdealUArch();
		const shifted = shiftArchAlongOutwardNormals(arch, 4.0, { x: 0, y: 1 }, 44);
		const midOrig = arch[Math.floor(arch.length * 0.5)];
		const midShift = shifted[Math.floor(shifted.length * 0.5)];
		assert.ok(midOrig && midShift);
		assert.ok(midShift.y - midOrig.y > 3.5, `Apex must shift outward (+Y), delta=${midShift.y - midOrig.y}`);

		const sharp = computeOpgFrameSharpness(makeCleanOpgFrame({ sharpnessScale: 1.0 }));
		const blurry = computeOpgFrameSharpness(makeCleanOpgFrame({ sharpnessScale: 0.25 }));
		assert.ok(sharp.tenengrad > blurry.tenengrad * 3, `sharp=${sharp.tenengrad}, blurry=${blurry.tenengrad}`);

		const dentalSlab = makeSlab();
		const markers = populateIdealDentition(dentalSlab, arch);
		const good = toBaselineSnapshot("S1", evaluateCbctArchQuality({ splinePointsMm: arch, dentalSlab, markers }));
		const badSlab = makeSlab();
		populateIdealDentition(badSlab, arch, { shiftY: 5.0 });
		const bad = toBaselineSnapshot("S1", evaluateCbctArchQuality({ splinePointsMm: arch, dentalSlab: badSlab, markers }));

		const diffs = computeArchQualityDiff([good], [bad]);
		assert.ok(diffs.some((d) => d.metric === "overallGrade" && d.direction === "regressed"));
		assert.ok(diffs.some((d) => d.metric === "absAnteriorSignedRadialErrMm" && d.direction === "regressed"));
	});

	it("12. Straight molar quadrant (local_pca_chord) does not falsely fail chord_curv and real +8 luma cliff trips seam", () => {
		const straightSeg: ArchQualityPoint2D[] = Array.from({ length: 15 }, (_, i) => ({
			x: -18 + i * 2.5,
			y: 0,
		}));
		const segSlab = makeSlab();
		const segMarkers: ArchQualityToothMarker[] = [];
		for (const p of straightSeg) {
			paintDisc(segSlab, p.x, p.y, 3.6, 760);
		}
		for (let i = 1; i < straightSeg.length - 1; i += 3) {
			const p = straightSeg[i];
			if (!p) continue;
			paintDisc(segSlab, p.x, p.y, 3.0, 2100);
			segMarkers.push({ x: p.x, y: p.y, hu: 2100 });
		}
		const segReport = evaluateCbctArchQuality({
			splinePointsMm: straightSeg,
			strategy: "local_pca_chord",
			archFitStatus: "auto_confident",
			dentalSlab: segSlab,
			markers: segMarkers,
		});
		assert.equal(segReport.grades.anteriorChordCurvatureRatio, "pass");
		assert.equal(segReport.midArchAirCrossingMm, 0);

		// Real CT1/CT10-like subtle +9 luma vertical seam cliff MUST fail while 0.5 luma smooth ramp passes
		const gentleCliff = makeCleanOpgFrame({ startExtMm: 14, endExtMm: 14, arcLenMm: 138, seamJump: 9 });
		assert.ok(computeOpgSeamGradient(gentleCliff).ratio >= 2.2);
		const smoothSlope = makeCleanOpgFrame({ startExtMm: 14, endExtMm: 14, arcLenMm: 138, seamJump: 0 });
		assert.ok(computeOpgSeamGradient(smoothSlope).ratio < 1.35);
	});

	it("13. Straight quadrant segment with lingual alveolar bone does NOT false-fail spine_dist, while full U-arch near C2 DOES fail", () => {
		const straightSeg: ArchQualityPoint2D[] = Array.from({ length: 13 }, (_, i) => ({
			x: -15 + i * 2.5,
			y: 0,
		}));
		const segSlab = makeSlab();
		const segMarkers: ArchQualityToothMarker[] = [];
		for (const p of straightSeg) {
			paintDisc(segSlab, p.x, p.y, 4.0, 2000);
			// Thick lingual alveolar cortex 6 mm behind the tooth row (NOT cervical vertebra C2!)
			paintDisc(segSlab, p.x, p.y - 6.5, 3.2, 820);
		}
		for (let i = 1; i < straightSeg.length - 1; i += 3) {
			const p = straightSeg[i];
			if (p) segMarkers.push({ x: p.x, y: p.y, hu: 2000 });
		}
		const segReport = evaluateCbctArchQuality({
			splinePointsMm: straightSeg,
			strategy: "local_pca_chord",
			archFitStatus: "auto_confident",
			dentalSlab: segSlab,
			markers: segMarkers,
		});
		assert.equal(segReport.grades.spineMinDistMm, "pass");
		assert.ok(segReport.spineMinDistMm >= 50, `straight segment must not confuse lingual cortex for C2, got ${segReport.spineMinDistMm}`);

		// Negative control: full U-arch whose posterior wings actually graze C2 cervical vertebra MUST fail spine_dist (< 6 mm)
		const fullArch = makeIdealUArch();
		const spineSlab = makeSlab();
		const fullMarkers = populateIdealDentition(spineSlab, fullArch);
		// Keep p0/pN symmetric so midEnd stays at (0, -20); place C2 vertebra at (0, -34) and a stray tail point grazing it
		paintDisc(spineSlab, 0, -34, 6.5, 950);
		const badSpineArch = [...fullArch.slice(0, 1), { x: 0, y: -33 }, ...fullArch.slice(1)];
		const fullSpineReport = evaluateCbctArchQuality({
			splinePointsMm: badSpineArch,
			strategy: "full_arch_u_fit",
			dentalSlab: spineSlab,
			markers: fullMarkers,
		});
		assert.equal(fullSpineReport.grades.spineMinDistMm, "fail");
		assert.ok(fullSpineReport.spineMinDistMm < 6.0, `full U-arch touching C2 must fail (< 6 mm), got ${fullSpineReport.spineMinDistMm}`);
	});

	it("14. Ramus blindness negative control: thin dense white cortical plate at u <= 30 mm MUST fail ramus detector", () => {
		const arch = makeIdealUArch();
		const slab = makeSlab();
		const markers = populateIdealDentition(slab, arch);
		// Extend right posterior wing 16 mm backward along u ≈ 28..30 mm over a THIN 1.5 mm cortical ramus wall (1900 HU!)
		const p0 = arch[0];
		assert.ok(p0);
		const ramusPts: ArchQualityPoint2D[] = [];
		for (let step = 16; step >= 1; step--) {
			const rx = p0.x - 0.1 * step;
			const ry = p0.y - step;
			ramusPts.push({ x: rx, y: ry });
			paintDisc(slab, rx, ry, 0.75, 1950);
		}
		const intrudingArch = [...ramusPts, ...arch];
		const rep = evaluateCbctArchQuality({
			splinePointsMm: intrudingArch,
			strategy: "full_arch_u_fit",
			archFitStatus: "auto_confident",
			dentalSlab: slab,
			markers,
		});
		assert.equal(rep.grades.posteriorRamusIntrusionMm, "fail", `thin ramus wall must fail, got ${rep.posteriorRamusIntrusionMm}mm`);
		assert.ok(rep.posteriorRamusIntrusionMm >= 8.0, `expected ramus >= 8mm, got ${rep.posteriorRamusIntrusionMm}`);
		assert.ok(rep.confidenceHonestyAudit.violations.includes("radial_or_ramus_confident"));
	});

	it("15. OPG exposure negative control: film-shoulder white washout (lum=235) MUST fail opgOverexposure", () => {
		const arch = makeIdealUArch();
		const slab = makeSlab();
		const markers = populateIdealDentition(slab, arch);
		const frame = makeCleanOpgFrame({ startExtMm: 14, endExtMm: 14, arcLenMm: 138 });
		const washed = new Uint8ClampedArray(frame.pixelData.length);
		for (let i = 0; i < frame.widthPx * frame.heightPx; i++) {
			const o = i * 4;
			washed[o] = 235;
			washed[o + 1] = 235;
			washed[o + 2] = 235;
			washed[o + 3] = 255;
		}
		const washedReport = evaluateCbctArchQuality({
			splinePointsMm: arch,
			strategy: "full_arch_u_fit",
			archFitStatus: "auto_confident",
			dentalSlab: slab,
			markers,
			opgFrame: { ...frame, pixelData: washed },
		});
		assert.equal(washedReport.grades.opgOverexposure, "fail");
		assert.ok((washedReport.opgWhiteClippedRatio ?? 0) >= 0.99);
		assert.ok(washedReport.failReasons.some((r) => r.startsWith("opg_overexposed=")));
		assert.ok(washedReport.confidenceHonestyAudit.violations.includes("opg_overexposed_confident"));
	});

	it("16. Distal loss ignores thin cortical ramus plate behind molar while still flagging real thick missed molar", () => {
		const arch = makeIdealUArch();
		const slabRamus = makeSlab();
		const markersRamus = populateIdealDentition(slabRamus, arch);
		const pLast = arch[arch.length - 1];
		assert.ok(pLast);
		// Thin 1.4 mm cortical plate (radius 0.7 mm) continuing straight posteriorly behind last molar
		for (let step = 4; step <= 12; step++) {
			paintDisc(slabRamus, pLast.x, pLast.y - step, 0.7, 1900);
		}
		const repRamus = evaluateCbctArchQuality({
			splinePointsMm: arch,
			strategy: "full_arch_u_fit",
			archFitStatus: "auto_confident",
			dentalSlab: slabRamus,
			markers: markersRamus,
		});
		assert.equal(
			Math.max(repRamus.distalToothLossMmLeft, repRamus.distalToothLossMmRight),
			0,
			`Thin cortical ramus plate must NOT trigger distal_loss (got L${repRamus.distalToothLossMmLeft}/R${repRamus.distalToothLossMmRight})`,
		);

		// Real thick missed 7th/8th molar (radius 3.2 mm -> 6.4 mm wide!) behind pLast MUST trigger distal_loss
		const slabMolar = makeSlab();
		const markersMolar = populateIdealDentition(slabMolar, arch);
		paintDisc(slabMolar, pLast.x, pLast.y - 8.5, 3.2, 1850);
		const repMolar = evaluateCbctArchQuality({
			splinePointsMm: arch,
			strategy: "full_arch_u_fit",
			archFitStatus: "auto_confident",
			dentalSlab: slabMolar,
			markers: markersMolar,
		});
		assert.ok(
			Math.max(repMolar.distalToothLossMmLeft, repMolar.distalToothLossMmRight) >= 6.0,
			`Real thick missed molar must trigger distal_loss >= 6 mm (got L${repMolar.distalToothLossMmLeft}/R${repMolar.distalToothLossMmRight})`,
		);
	});

	it("17. Low-contrast flat gray-sheet OPG negative control (lum=108±1) MUST fail opgContrast", () => {
		const arch = makeIdealUArch();
		const slab = makeSlab();
		const markers = populateIdealDentition(slab, arch);
		const frame = makeCleanOpgFrame({ startExtMm: 14, endExtMm: 14, arcLenMm: 138 });
		const graySheet = new Uint8ClampedArray(frame.pixelData.length);
		for (let i = 0; i < frame.widthPx * frame.heightPx; i++) {
			const o = i * 4;
			const v = 108 + (i % 3 === 0 ? 1 : i % 3 === 1 ? -1 : 0);
			graySheet[o] = v;
			graySheet[o + 1] = v;
			graySheet[o + 2] = v;
			graySheet[o + 3] = 255;
		}
		const rep = evaluateCbctArchQuality({
			splinePointsMm: arch,
			strategy: "full_arch_u_fit",
			archFitStatus: "auto_confident",
			dentalSlab: slab,
			markers,
			opgFrame: { ...frame, pixelData: graySheet },
		});
		assert.equal(rep.grades.opgContrast, "fail");
		assert.ok((rep.opgBandDynamicRangeP95P25 ?? 999) < 30, `Expected <30, got ${rep.opgBandDynamicRangeP95P25}`);
		assert.ok(rep.failReasons.some((r) => r.startsWith("opg_low_contrast=")));
	});

	it("18. Dense isolated ramus marker (2300 HU) behind >=14 mm retromolar gap deep behind apex (>46 mm) MUST trigger ramusMarkerCount", () => {
		const arch = makeIdealUArch();
		const slab = makeSlab();
		const baseMarkers = populateIdealDentition(slab, arch);
		// Extend start wing 22 mm straight posteriorly (apDepth > 50 mm) with an 18 mm empty gap then a dense 2350 HU ramus cortex!
		const p0 = arch[0];
		assert.ok(p0);
		const extPts: ArchQualityPoint2D[] = [];
		for (let step = 22; step >= 1; step--) {
			extPts.push({ x: p0.x, y: p0.y - step });
		}
		const ramusMarkerPt = { x: p0.x, y: p0.y - 19 };
		paintDisc(slab, ramusMarkerPt.x, ramusMarkerPt.y, 1.5, 2350);
		const longArch = [...extPts, ...arch];
		const markersWithRamus = [{ x: ramusMarkerPt.x, y: ramusMarkerPt.y, hu: 2350 }, ...baseMarkers];
		const rep = evaluateCbctArchQuality({
			splinePointsMm: longArch,
			strategy: "full_arch_u_fit",
			archFitStatus: "auto_confident",
			dentalSlab: slab,
			markers: markersWithRamus,
		});
		assert.ok(rep.ramusMarkerCount >= 1, `Expected isolated deep ramus marker to be detected, got ramusMarkerCount=${rep.ramusMarkerCount}`);
		assert.equal(rep.grades.posteriorRamusIntrusionMm, "fail");
		assert.ok(rep.confidenceHonestyAudit.violations.includes("ramus_marker_confident"));
	});
});
