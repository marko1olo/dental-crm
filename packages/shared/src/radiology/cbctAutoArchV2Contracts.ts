/**
 * ═══════════════════════════════════════════════════════════════════════════
 * CBCT AUTO-ARCH V2 — 0-ML GEOMETRY, CALIBRATION & TILTED OCCLUSAL CONTRACTS
 * ═══════════════════════════════════════════════════════════════════════════
 * Pure deterministic volumetric calibration, tilted occlusal plane RANSAC/IRLS,
 * and focal trough T_opt estimation. Zero DOM/WebGL/ML, zero scanner hardcoding.
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { z } from "zod";
import { vec3Schema, type Vec3 } from "./cbctArchDetectSliceEngine.js";
import {
	cbctJawGeometryClassSchema,
	classifyCbctFovTaxonomy,
	toLegacyJawGeometryClass,
	type CbctJawGeometryClass,
} from "./cbctFovTaxonomy.js";
export {
	magneticArchRoleSchema,
	magneticArchControlPointSchema,
	collapseToAdaptiveMagneticHandles,
	collapseToMagneticControlPoints,
	expandMagneticControlPointsTo16,
	type MagneticArchRole,
	type MagneticArchControlPoint,
	type MagneticControlPointOptions,
} from "./cbctMagneticHandles.js";

export { cbctJawGeometryClassSchema, type CbctJawGeometryClass };

export const cbctHuCalibrationResultSchema = z.object({
	airPeakHu: z.number(),
	softTissuePeakHu: z.number(),
	cancellousBoneThresholdHu: z.number(),
	corticalBoneThresholdHu: z.number(),
	enamelThresholdHu: z.number(),
	metalArtifactThresholdHu: z.number(),
	isShiftedRawScale: z.boolean(),
	shiftOffsetHu: z.number(),
	affineGain: z.number().optional(),
	affineOffsetHu: z.number().optional(),
	confidence: z.number().min(0).max(1),
});

export type CbctHuCalibrationResult = z.infer<typeof cbctHuCalibrationResultSchema>;

/** Maps a raw volume voxel value into canonical Hounsfield Units (additive shift or affine gain+offset). */
export function applyHuCalibration(
	raw: number,
	calibration?: Pick<CbctHuCalibrationResult, "shiftOffsetHu" | "affineGain" | "affineOffsetHu">,
): number {
	if (!calibration) return raw;
	if (calibration.affineGain !== undefined && calibration.affineGain !== 1) {
		if (
			Number.isFinite(calibration.affineGain) &&
			calibration.affineGain > 0 &&
			Number.isFinite(calibration.affineOffsetHu ?? 0)
		) {
			return raw * calibration.affineGain + (calibration.affineOffsetHu ?? 0);
		}
		return Number.isFinite(calibration.shiftOffsetHu) ? raw + calibration.shiftOffsetHu : raw;
	}
	return Number.isFinite(calibration.shiftOffsetHu) ? raw + calibration.shiftOffsetHu : raw;
}

export const cbctOcclusalPlaneTiltSchema = z.object({
	centerZMm: z.number(),
	slopeXMmPerMm: z.number(),
	slopeYMmPerMm: z.number(),
	pitchDeg: z.number(),
	rollDeg: z.number(),
	normal3D: vec3Schema,
	inliersCount: z.number().int().nonnegative(),
	confidence: z.number().min(0).max(1),
	isCorrected: z.boolean(),
});

export type CbctOcclusalPlaneTilt = z.infer<typeof cbctOcclusalPlaneTiltSchema>;

const ADAPTIVE_BIN_COUNT = 180;

function clamp(v: number, min: number, max: number): number {
	return v < min ? min : v > max ? max : v;
}

/**
 * Calibrates voxel intensity peaks directly from the volume's own adaptive histogram
 * (zero hardcoded HU range bounds, zero scanner/vendor assumptions, zero arbitrary
 * high-HU fraction cutoffs):
 * - Strips isolated cylindrical corner padding below air via statistical gap detection
 * - Builds bins over `[minInFov, p995]` so rare metal outliers never crush tissue resolution
 * - Derives canonical shift or affine gain purely from the air-to-soft-tissue modal span (1040 HU).
 */
export function calibrateCbctVolumeHistogram(
	sampledHuValues: ArrayLike<number>,
): CbctHuCalibrationResult {
	const count = sampledHuValues.length;
	const defaultResult: CbctHuCalibrationResult = {
		airPeakHu: -1000,
		softTissuePeakHu: 40,
		cancellousBoneThresholdHu: 320,
		corticalBoneThresholdHu: 650,
		enamelThresholdHu: 1650,
		metalArtifactThresholdHu: 2800,
		isShiftedRawScale: false,
		shiftOffsetHu: 0,
		confidence: 0,
	};
	if (count === 0) return defaultResult;

	const finiteVals: number[] = [];
	let minVal = Number.POSITIVE_INFINITY;
	let maxVal = Number.NEGATIVE_INFINITY;
	for (let i = 0; i < count; i++) {
		const raw = sampledHuValues[i];
		if (raw === undefined || !Number.isFinite(raw)) continue;
		finiteVals.push(raw);
		if (raw < minVal) minVal = raw;
		if (raw > maxVal) maxVal = raw;
	}
	const validCount = finiteVals.length;
	if (validCount === 0 || maxVal <= minVal) return defaultResult;

	finiteVals.sort((a, b) => a - b);
	const p99 = finiteVals[Math.min(validCount - 1, Math.floor(validCount * 0.99))] ?? maxVal;
	const p995 = finiteVals[Math.min(validCount - 1, Math.floor(validCount * 0.995))] ?? maxVal;
	const robustSpan = Math.max(400, p99 - minVal);

	// Detect cylindrical exterior padding sentinel WITHOUT hardcoded HU constants:
	// First check exact lower-tail gap (strips isolated sentinel spikes like -2500 / 0 / -3024),
	// and also detect a broad low-tail padding mode when peaks form [pad -> air -> soft]
	// separated by a deep valley (handles scaled/interpolated padding fringes like slope > 1.0).
	const minTol = Math.max(15, robustSpan * 0.004);
	let firstInteriorIdx = 0;
	while (firstInteriorIdx < validCount && (finiteVals[firstInteriorIdx] ?? minVal) <= minVal + minTol) {
		firstInteriorIdx++;
	}
	const nextHigherVal = finiteVals[firstInteriorIdx];
	const minGapThresh = Math.max(150, robustSpan * 0.035);
	let interiorStart = 0;
	if (
		firstInteriorIdx >= validCount * 0.02 &&
		firstInteriorIdx < validCount * 0.85 &&
		nextHigherVal !== undefined &&
		nextHigherVal - minVal >= minGapThresh
	) {
		const remCount = validCount - firstInteriorIdx;
		const remSpan = Math.max(400, p995 - nextHigherVal);
		const qBins = 90;
		const qStep = remSpan / qBins;
		const qHist = new Int32Array(qBins);
		for (let i = firstInteriorIdx; i < validCount; i++) {
			const rv = finiteVals[i];
			if (rv === undefined) continue;
			const bi = clamp(Math.floor((rv - nextHigherVal) / qStep), 0, qBins - 1);
			qHist[bi] = (qHist[bi] ?? 0) + 1;
		}
		const qSmooth = new Float64Array(qBins);
		for (let i = 0; i < qBins; i++) {
			let ws = 0;
			let wt = 0;
			for (let k = -2; k <= 2; k++) {
				const j = i + k;
				if (j < 0 || j >= qBins) continue;
				const kw = k === 0 ? 4 : Math.abs(k) === 1 ? 2 : 1;
				ws += (qHist[j] ?? 0) * kw;
				wt += kw;
			}
			qSmooth[i] = wt > 0 ? ws / wt : 0;
		}
		const qSep = Math.max(4, Math.floor((Math.max(300, remSpan * 0.1) / remSpan) * qBins));
		const qMinCount = remCount * 0.025;
		const qPeaks: Array<{ bin: number; hu: number; count: number }> = [];
		for (let i = 0; i < qBins; i++) {
			const cur = qSmooth[i] ?? 0;
			if (cur < qMinCount) continue;
			const l = i > 0 ? (qSmooth[i - 1] ?? 0) : -1;
			const r = i < qBins - 1 ? (qSmooth[i + 1] ?? 0) : -1;
			if (cur >= l && cur >= r && (cur > l || cur > r)) {
				const prev = qPeaks[qPeaks.length - 1];
				if (prev && i - prev.bin < qSep) {
					if (cur > prev.count) qPeaks[qPeaks.length - 1] = { bin: i, hu: nextHigherVal + (i + 0.5) * qStep, count: cur };
				} else {
					qPeaks.push({ bin: i, hu: nextHigherVal + (i + 0.5) * qStep, count: cur });
				}
			}
		}
		const p0 = qPeaks[0];
		const p1 = qPeaks[1];
		const p1Area = p1
			? (() => {
					const halfW = Math.max(2, Math.floor(qSep * 0.5));
					let sum = 0;
					for (let b = Math.max(0, p1.bin - halfW); b <= Math.min(qBins - 1, p1.bin + halfW); b++) {
						sum += qHist[b] ?? 0;
					}
					return sum;
			  })()
			: 0;
		const hasDistinctAirAndSoft =
			firstInteriorIdx < validCount * 0.35 &&
			p0 !== undefined &&
			p1 !== undefined &&
			p0.count >= remCount * 0.04 &&
			p1.count >= remCount * 0.04 &&
			p1Area >= remCount * 0.2 &&
			p1.hu - p0.hu >= 720 &&
			p1.hu - p0.hu <= 1480;
		// Strip ONLY genuine 3-mode padding ([pad -> air -> soft]); NEVER strip real background air (-1000)!
		if (hasDistinctAirAndSoft) {
			interiorStart = firstInteriorIdx;
		}
	}

	const effectiveCount = Math.max(1, validCount - interiorStart);
	const minInFovVal = finiteVals[interiorStart] ?? minVal;
	const upperHistVal = Math.max(minInFovVal + 1200, p995);
	const histSpan = Math.max(1200, upperHistVal - minInFovVal);
	const binStep = histSpan / ADAPTIVE_BIN_COUNT;
	const binCenter = (bi: number): number => minInFovVal + (bi + 0.5) * binStep;

	const bins = new Int32Array(ADAPTIVE_BIN_COUNT);
	for (let i = interiorStart; i < validCount; i++) {
		const raw = finiteVals[i];
		if (raw === undefined) continue;
		const bi = clamp(Math.floor((raw - minInFovVal) / binStep), 0, ADAPTIVE_BIN_COUNT - 1);
		bins[bi] = (bins[bi] ?? 0) + 1;
	}

	// Normalized boundary-safe smoothing so modes at bin 0 (exact background air) keep full height
	const smooth = new Float64Array(ADAPTIVE_BIN_COUNT);
	for (let i = 0; i < ADAPTIVE_BIN_COUNT; i++) {
		let ws = 0;
		let wt = 0;
		for (let k = -2; k <= 2; k++) {
			const j = i + k;
			if (j < 0 || j >= ADAPTIVE_BIN_COUNT) continue;
			const kw = k === 0 ? 4 : Math.abs(k) === 1 ? 2 : 1;
			ws += (bins[j] ?? 0) * kw;
			wt += kw;
		}
		smooth[i] = wt > 0 ? ws / wt : 0;
	}

	// Collect prominent local maxima (separated by >= 5% of interior span)
	const minPeakCount = effectiveCount * 0.004;
	const peakSepBins = Math.max(4, Math.floor(ADAPTIVE_BIN_COUNT * 0.05));
	const peaks: Array<{ bin: number; hu: number; count: number }> = [];
	for (let i = 0; i < ADAPTIVE_BIN_COUNT; i++) {
		const cur = smooth[i] ?? 0;
		if (cur < minPeakCount) continue;
		const left = i > 0 ? (smooth[i - 1] ?? 0) : -1;
		const right = i < ADAPTIVE_BIN_COUNT - 1 ? (smooth[i + 1] ?? 0) : -1;
		if (cur >= left && cur >= right && (cur > left || cur > right)) {
			const prev = peaks[peaks.length - 1];
			if (prev && i - prev.bin < peakSepBins) {
				if (cur > prev.count) peaks[peaks.length - 1] = { bin: i, hu: binCenter(i), count: cur };
			} else {
				peaks.push({ bin: i, hu: binCenter(i), count: cur });
			}
		}
	}

	// 3-mode padding mode rejection: if [padMode -> airMode -> softMode] exists with a
	// physiological air→soft separation (720..1450 HU) and padMode sits far below airMode,
	// ignore padMode generically (handles interpolated cylindrical padding fringes without -1450!).
	// Guard: skip if Step 1 already stripped sentinel padding, and require pk2 to be a real
	// dominant tissue mode (not a small bone tail following [air, soft]).
	let startPeakIdx = 0;
	let effectiveMinInFovVal = minInFovVal;
	if (interiorStart === 0 && peaks.length >= 3) {
		const pk0 = peaks[0];
		const pk1 = peaks[1];
		const pk2 = peaks[2];
		if (pk0 && pk1 && pk2) {
			const span01 = pk1.hu - pk0.hu;
			const span12 = pk2.hu - pk1.hu;
			let valley01 = Number.POSITIVE_INFINITY;
			for (let b = pk0.bin; b <= pk1.bin; b++) {
				const v = smooth[b] ?? 0;
				if (v < valley01) valley01 = v;
			}
			const hasDeepPadValley = valley01 <= Math.min(pk0.count, pk1.count) * 0.55;
			const pk2IsMajorTissue = pk2.count >= pk0.count * 0.45 || pk2.count >= pk1.count * 0.6;
			if (
				pk0.count >= effectiveCount * 0.02 &&
				pk1.count >= effectiveCount * 0.02 &&
				pk2.count >= effectiveCount * 0.02 &&
				pk2IsMajorTissue &&
				span01 >= 300 &&
				span12 >= 720 &&
				span12 <= 1480 &&
				hasDeepPadValley
			) {
				startPeakIdx = 1;
				effectiveMinInFovVal = pk1.hu - 120;
			}
		}
	}

	const interiorPeaks = peaks.slice(startPeakIdx);
	const p95 = finiteVals[Math.min(validCount - 1, interiorStart + Math.floor(effectiveCount * 0.95))] ?? upperHistVal;
	const hasCanonicalFloor = effectiveMinInFovVal >= -1300 && effectiveMinInFovVal <= -650;

	// Tight canonical soft-tissue/bone crop (e.g. 50x50mm or 70x70mm ROI inside head with almost no air):
	// if dominant mode lies in [-180..+220] HU and there is no prominent air peak below -650 HU
	// (nor a shifted air->soft ~1040 HU pair above it), keep canonical HU scale instead of
	// mislabeling soft tissue as air!
	const hasProminentCanonicalAir = interiorPeaks.some(
		(p) => p.hu >= -1250 && p.hu <= -650 && p.count >= effectiveCount * 0.012,
	);
	let strongestPeak: { bin: number; hu: number; count: number } | undefined;
	for (const p of interiorPeaks) {
		if (!strongestPeak || p.count > strongestPeak.count) strongestPeak = p;
	}
	const hasCompressedPairAboveStrongest =
		strongestPeak !== undefined &&
		interiorPeaks.some(
			(p) =>
				p.hu - strongestPeak.hu >= 280 &&
				p.hu - strongestPeak.hu <= 560 &&
				p.count >= effectiveCount * 0.04,
		);
	if (
		hasCanonicalFloor &&
		!hasProminentCanonicalAir &&
		!hasCompressedPairAboveStrongest &&
		p95 >= 450 &&
		p95 <= 3800 &&
		strongestPeak !== undefined &&
		strongestPeak.hu >= -180 &&
		strongestPeak.hu <= 220
	) {
		const softAnchor = clamp(strongestPeak.hu, -60, 180);
		return {
			airPeakHu: -1000,
			softTissuePeakHu: Math.round(strongestPeak.hu),
			cancellousBoneThresholdHu: Math.round(softAnchor + 260),
			corticalBoneThresholdHu: Math.round(softAnchor + 610),
			enamelThresholdHu: Math.round(softAnchor + 1560),
			metalArtifactThresholdHu: Math.max(2800, Math.round(softAnchor + 2760)),
			isShiftedRawScale: false,
			shiftOffsetHu: 0,
			confidence: 0.72,
		};
	}

	// 1. Air mode: lowest prominent mode in the lower portion of the interior range
	const airWindowMax = hasCanonicalFloor && p95 <= 3800
		? Math.min(effectiveMinInFovVal + Math.max(600, (upperHistVal - effectiveMinInFovVal) * 0.35), -350)
		: effectiveMinInFovVal + Math.max(900, (upperHistVal - effectiveMinInFovVal) * 0.42);
	const airPeakObj =
		interiorPeaks.find((p) => p.hu <= airWindowMax && p.count >= effectiveCount * 0.015) ??
		interiorPeaks.find((p) => p.hu <= airWindowMax);
	const airPeakRaw = airPeakObj ? airPeakObj.hu : effectiveMinInFovVal;
	const airPeakCount = airPeakObj ? airPeakObj.count : 0;

	// 2. Soft-tissue mode: strongest prominent peak distinctly above air (separated >= max(300, 9% span))
	// and below the sparse high-density enamel/metal tail (<= p95).
	const minSoftSep = Math.max(220, histSpan * 0.09);
	let softPeakObj: { bin: number; hu: number; count: number } | undefined;
	for (const p of interiorPeaks) {
		if (p.hu < airPeakRaw + minSoftSep) continue;
		if (p.hu > Math.max(airPeakRaw + 3200, p95)) continue;
		if (!softPeakObj || p.count > softPeakObj.count) {
			softPeakObj = p;
		}
	}
	// Fallback: wide modal density in [airPeakRaw + 350 .. min(p95, airPeakRaw + 4200)]
	if (!softPeakObj) {
		const wLo = airPeakRaw + 350;
		const wHi = Math.max(wLo + 200, Math.min(p95, airPeakRaw + 4200));
		const bStart = clamp(Math.floor((wLo - minInFovVal) / binStep), 0, ADAPTIVE_BIN_COUNT - 1);
		const bEnd = clamp(Math.floor((wHi - minInFovVal) / binStep), 0, ADAPTIVE_BIN_COUNT - 1);
		let bestB = bStart;
		let bestC = -1;
		for (let b = bStart; b <= bEnd; b++) {
			const c = smooth[b] ?? 0;
			if (c > bestC) {
				bestC = c;
				bestB = b;
			}
		}
		if (bestC > effectiveCount * 0.004) {
			softPeakObj = { bin: bestB, hu: binCenter(bestB), count: bestC };
		}
	}

	const hasDistinctSoft = softPeakObj !== undefined && softPeakObj.count >= effectiveCount * 0.004;
	const rawSpanCheck = softPeakObj ? softPeakObj.hu - airPeakRaw : 0;
	// Detect co-shifted scales (e.g. -200 HU shift putting air at -1200 and soft at -160):
	// when both modes maintain a ~1040 HU separation, both must sit near canonical (-1000 / +40).
	const isCoShiftedNearCanonical =
		hasDistinctSoft &&
		rawSpanCheck >= 800 &&
		rawSpanCheck <= 1280 &&
		(Math.abs(airPeakRaw - (-1000)) > 130 || Math.abs((softPeakObj?.hu ?? 40) - 40) > 130) &&
		Math.sign(airPeakRaw - (-1000)) === Math.sign((softPeakObj?.hu ?? 40) - 40);
	const hasCanonicalAir =
		hasCanonicalFloor &&
		airPeakRaw >= -1240 &&
		airPeakRaw <= -740 &&
		!isCoShiftedNearCanonical;
	const softTissuePeakRaw = softPeakObj ? softPeakObj.hu : hasCanonicalAir ? 40 : airPeakRaw + 1040;
	const softCount = softPeakObj ? softPeakObj.count : 0;
	const airToSoftSpan = softTissuePeakRaw - airPeakRaw;

	// Measure total non-air tissue mass strictly above `airPeakRaw + minSoftSep` so sparse
	// bone-in-air phantoms (1-3% teeth, 0% soft tissue) NEVER trigger stretched affine gain!
	let nonAirTissueCount = 0;
	const nonAirCutoff = airPeakRaw + minSoftSep;
	for (let i = interiorStart; i < validCount; i++) {
		const v = finiteVals[i];
		if (v !== undefined && v >= nonAirCutoff && v <= Math.max(nonAirCutoff + 200, p95)) {
			nonAirTissueCount++;
		}
	}
	const nonAirTissueFraction = nonAirTissueCount / effectiveCount;

	// Case A: Canonical HU range with stretched/compressed gain detected purely from bimodal air→soft span
	// (canonical air=-1000 HU, soft=+40 HU => Δ = 1040 HU).
	// Also verify there is real headroom above `softTissuePeakRaw` (bone/teeth tail) so a shifted
	// bone-in-air block (where the dominant mass IS bone, e.g. [0=air, 1700=bone, 2100=cortex])
	// is calibrated as additive shift instead of compressing bone down to +40 HU soft tissue!
	const hasSubstantialSoftTissue =
		hasDistinctSoft && nonAirTissueFraction >= 0.12 && softCount >= effectiveCount * 0.012;
	const isStretchedGain =
		hasSubstantialSoftTissue &&
		airToSoftSpan > 1480 &&
		(hasCanonicalAir || effectiveMinInFovVal < -1300 || softTissuePeakRaw > 1450) &&
		(p995 - softTissuePeakRaw >= Math.max(900, airToSoftSpan * 0.45));
	const hasCompressionAirAnchor = effectiveMinInFovVal < 0 || airPeakRaw <= 600;
	const hasCompressionBoneRatio = p995 - softTissuePeakRaw <= airToSoftSpan * 2.6;
	const isCompressedGain =
		hasSubstantialSoftTissue &&
		!hasCanonicalAir &&
		!hasCanonicalFloor &&
		hasCompressionAirAnchor &&
		hasCompressionBoneRatio &&
		airToSoftSpan >= 220 &&
		airToSoftSpan < 560 &&
		p995 - airPeakRaw < 1850;

	if (isStretchedGain || isCompressedGain) {
		const rawGain =
			Number.isFinite(airToSoftSpan) && airToSoftSpan > 0 ? 1040 / airToSoftSpan : Number.NaN;
		if (Number.isFinite(rawGain) && rawGain > 0) {
			const affineGain = isStretchedGain ? clamp(rawGain, 0.02, 0.85) : clamp(rawGain, 1.15, 5.0);
			const affineOffsetHu = -1000 - airPeakRaw * affineGain;
			if (Number.isFinite(affineGain) && Number.isFinite(affineOffsetHu)) {
				return {
					airPeakHu: -1000,
					softTissuePeakHu: 40,
					cancellousBoneThresholdHu: 300,
					corticalBoneThresholdHu: 650,
					enamelThresholdHu: 1650,
					metalArtifactThresholdHu: 2800,
					isShiftedRawScale: false,
					shiftOffsetHu: 0,
					affineGain: Number(affineGain.toFixed(5)),
					affineOffsetHu: Number(affineOffsetHu.toFixed(2)),
					confidence: 0.9,
				};
			}
		}
	}

	// High-floor unsigned volume without a physiological air->soft (~720..1480 HU) separation
	// (e.g. shifted +1024 ROI lacking exterior air: bone/cortex or soft/bone modes only):
	// refuse catastrophic affine gain or shift instead of inventing HU anchors.
	// Allow genuine unsigned [0..4095] volumes whose air floor is near zero (<= 200) and
	// whose soft-tissue/bone mass sits well above air (span >= 1450 HU).
	const isCanonicalSoftBoneCropNoAir =
		!hasCanonicalAir &&
		!isCoShiftedNearCanonical &&
		effectiveMinInFovVal >= -180 &&
		effectiveMinInFovVal <= 220 &&
		airPeakRaw >= -180 &&
		airPeakRaw <= 220 &&
		airPeakCount >= effectiveCount * 0.2 &&
		hasDistinctSoft &&
		airToSoftSpan >= 550 &&
		airToSoftSpan <= 850 &&
		p995 >= 1200 &&
		p995 <= 3800;
	if (isCanonicalSoftBoneCropNoAir) {
		const softAnchor = clamp(airPeakRaw, -60, 180);
		return {
			airPeakHu: -1000,
			softTissuePeakHu: Math.round(airPeakRaw),
			cancellousBoneThresholdHu: Math.round(softAnchor + 260),
			corticalBoneThresholdHu: Math.round(softAnchor + 610),
			enamelThresholdHu: Math.round(softAnchor + 1560),
			metalArtifactThresholdHu: Math.max(2800, Math.round(softAnchor + 2760)),
			isShiftedRawScale: false,
			shiftOffsetHu: 0,
			confidence: 0.72,
		};
	}

	const isUnsignedBoneInAirShift =
		effectiveMinInFovVal <= 200 &&
		airPeakRaw <= 200 &&
		hasDistinctSoft &&
		airToSoftSpan >= 1450 &&
		p995 - softTissuePeakRaw < Math.max(900, airToSoftSpan * 0.45);
	const isAmbiguousAirlessShifted =
		!hasCanonicalAir &&
		!isCoShiftedNearCanonical &&
		!isUnsignedBoneInAirShift &&
		(effectiveMinInFovVal > 200 || (interiorStart > 0 && airPeakRaw > 600)) &&
		(!hasDistinctSoft || airToSoftSpan < 720);
	if (isAmbiguousAirlessShifted) {
		return {
			...defaultResult,
			confidence: 0.2,
		};
	}

	// Case B: Additive shift (e.g. unsigned 12-bit [0..4095] or negatively shifted [-1700..+3000]).
	// Avoid false shifting on tight canonical bone/tooth crops that contain little or no air.
	const isShiftedRawScale =
		!hasCanonicalAir &&
		(isCoShiftedNearCanonical ||
			isUnsignedBoneInAirShift ||
			effectiveMinInFovVal < -1300 ||
			effectiveMinInFovVal > 200 ||
			(effectiveMinInFovVal >= -150 && airPeakRaw > -350 && hasDistinctSoft && airToSoftSpan >= 550) ||
			(airPeakRaw > -350 && hasDistinctSoft && softTissuePeakRaw > 350 && airToSoftSpan >= 550));

	let shiftOffsetHu = 0;
	if (isShiftedRawScale) {
		const softPeakHasBoneHeadroom =
			airToSoftSpan <= 1450 || p995 - softTissuePeakRaw >= Math.max(900, airToSoftSpan * 0.45);
		if (
			hasSubstantialSoftTissue &&
			airPeakCount >= effectiveCount * 0.015 &&
			airToSoftSpan >= 720 &&
			airToSoftSpan <= 1450
		) {
			shiftOffsetHu = Math.round(0.5 * ((-1000 - airPeakRaw) + (40 - softTissuePeakRaw)));
		} else if (
			hasSubstantialSoftTissue &&
			softPeakHasBoneHeadroom &&
			airPeakRaw > -350
		) {
			shiftOffsetHu = Math.round(40 - softTissuePeakRaw);
		} else {
			shiftOffsetHu = Math.round(-1000 - airPeakRaw);
		}
	}

	const softNormalized = softTissuePeakRaw + shiftOffsetHu;
	// For canonical HU scans, anchor tissue thresholds inside the physiological soft-tissue band [-60..+180] HU
	const softAnchor = clamp(softNormalized, -60, 180);
	const cancellousBoneThresholdHu = Math.round(softAnchor + 260);
	const corticalBoneThresholdHu = Math.round(softAnchor + 610);
	const enamelThresholdHu = Math.round(softAnchor + 1560);
	const metalArtifactThresholdHu = Math.max(2800, Math.round(softAnchor + 2760));

	let dense = 0;
	for (let i = interiorStart; i < validCount; i++) {
		const raw = finiteVals[i];
		if (raw !== undefined && raw + shiftOffsetHu >= cancellousBoneThresholdHu) dense++;
	}
	const boneAndTeethFraction = dense / effectiveCount;
	const confidence = clamp(
		(airPeakCount > effectiveCount * 0.02 ? 0.5 : 0.25) +
			(softCount > effectiveCount * 0.01 ? 0.3 : 0.1) +
			(boneAndTeethFraction > 0.005 ? 0.2 : 0.05),
		0.1,
		1.0,
	);

	return {
		airPeakHu: Math.round(airPeakRaw + shiftOffsetHu),
		softTissuePeakHu: Math.round(softNormalized),
		cancellousBoneThresholdHu,
		corticalBoneThresholdHu,
		enamelThresholdHu,
		metalArtifactThresholdHu,
		isShiftedRawScale,
		shiftOffsetHu: Math.round(shiftOffsetHu),
		confidence: Number(confidence.toFixed(3)),
	};
}

export interface OcclusalSamplePoint {
	xMm: number;
	yMm: number;
	zMm: number;
	weight: number;
}

function solvePlane3x3(
	sxx: number, sxy: number, sx: number,
	syy: number, sy: number, sw: number,
	sxz: number, syz: number, sz: number,
): { ax: number; ay: number; z0: number } | null {
	const det =
		sxx * (syy * sw - sy * sy) -
		sxy * (sxy * sw - sy * sx) +
		sx * (sxy * sy - syy * sx);
	if (Math.abs(det) < 1e-6) return null;
	const detAx =
		sxz * (syy * sw - sy * sy) -
		sxy * (syz * sw - sy * sz) +
		sx * (syz * sy - syy * sz);
	const detAy =
		sxx * (syz * sw - sy * sz) -
		sxz * (sxy * sw - sy * sx) +
		sx * (sxy * sz - syz * sx);
	const detZ0 =
		sxx * (syy * sz - syz * sy) -
		sxy * (sxy * sz - syz * sx) +
		sxz * (sxy * sy - syy * sx);
	return { ax: detAx / det, ay: detAy / det, z0: detZ0 / det };
}

function selectStratifiedPlaneCandidates(
	valid: ReadonlyArray<OcclusalSamplePoint>,
	maxPoints = 54,
): OcclusalSamplePoint[] {
	if (valid.length <= maxPoints) return [...valid].sort((a, b) => b.weight - a.weight);
	let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
	for (const p of valid) {
		if (p.xMm < minX) minX = p.xMm;
		if (p.xMm > maxX) maxX = p.xMm;
		if (p.yMm < minY) minY = p.yMm;
		if (p.yMm > maxY) maxY = p.yMm;
	}
	const spanX = Math.max(1e-3, maxX - minX);
	const spanY = Math.max(1e-3, maxY - minY);
	const perCellCap = Math.max(4, Math.ceil(maxPoints / 9));
	const buckets: OcclusalSamplePoint[][] = Array.from({ length: 9 }, () => []);
	for (const p of valid) {
		const cx = clamp(Math.floor(((p.xMm - minX) / spanX) * 3), 0, 2);
		const cy = clamp(Math.floor(((p.yMm - minY) / spanY) * 3), 0, 2);
		buckets[cy * 3 + cx]?.push(p);
	}
	const selected: OcclusalSamplePoint[] = [];
	const leftovers: OcclusalSamplePoint[] = [];
	for (const bucket of buckets) {
		if (bucket.length === 0) continue;
		bucket.sort((a, b) => b.weight - a.weight);
		selected.push(...bucket.slice(0, perCellCap));
		if (bucket.length > perCellCap) leftovers.push(...bucket.slice(perCellCap));
	}
	if (selected.length < maxPoints && leftovers.length > 0) {
		leftovers.sort((a, b) => b.weight - a.weight);
		selected.push(...leftovers.slice(0, maxPoints - selected.length));
	}
	return selected.slice(0, maxPoints);
}

/**
 * Estimates a tilted occlusal plane z(x, y) = centerZMm + slopeX * x + slopeY * y
 * using deterministic stratified triplet RANSAC + Huber IRLS (±20° Pitch / ±15° Roll).
 */
export function estimateTiltedOcclusalPlane(
	points: ReadonlyArray<OcclusalSamplePoint>,
	fallbackZMm = 0,
	maxPitchDeg = 20,
	maxRollDeg = 15,
): CbctOcclusalPlaneTilt {
	const valid = points.filter(
		(p) => Number.isFinite(p.xMm) && Number.isFinite(p.yMm) && Number.isFinite(p.zMm) && p.weight > 0,
	);
	if (valid.length < 3) {
		let wSum = 0;
		let zSum = 0;
		for (const p of valid) {
			wSum += p.weight;
			zSum += p.zMm * p.weight;
		}
		return {
			centerZMm: wSum > 0 ? zSum / wSum : fallbackZMm,
			slopeXMmPerMm: 0,
			slopeYMmPerMm: 0,
			pitchDeg: 0,
			rollDeg: 0,
			normal3D: [0, 0, 1],
			inliersCount: valid.length,
			confidence: valid.length > 0 ? 0.35 : 0,
			isCorrected: false,
		};
	}

	const maxRollSlope = Math.tan((maxRollDeg * Math.PI) / 180);
	const maxPitchSlope = Math.tan((maxPitchDeg * Math.PI) / 180);
	const candidates = selectStratifiedPlaneCandidates(valid, 54);
	let bestScore = -1;
	let bestPlane = { ax: 0, ay: 0, z0: fallbackZMm };
	const n = candidates.length;
	const stride = Math.max(1, Math.floor(n / 15));

	for (let i = 0; i < n; i += stride) {
		for (let j = i + stride; j < n; j += stride) {
			for (let k = j + stride; k < n; k += stride) {
				const p1 = candidates[i];
				const p2 = candidates[j];
				const p3 = candidates[k];
				if (!p1 || !p2 || !p3) continue;
				const ux = p2.xMm - p1.xMm, uy = p2.yMm - p1.yMm, uz = p2.zMm - p1.zMm;
				const vx = p3.xMm - p1.xMm, vy = p3.yMm - p1.yMm, vz = p3.zMm - p1.zMm;
				const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
				if (Math.abs(nz) < 25) continue;
				const ax = clamp(-nx / nz, -maxRollSlope, maxRollSlope);
				const ay = clamp(-ny / nz, -maxPitchSlope, maxPitchSlope);
				const z0 = p1.zMm - ax * p1.xMm - ay * p1.yMm;
				let score = 0;
				for (const pt of valid) {
					const err = Math.abs(pt.zMm - (z0 + ax * pt.xMm + ay * pt.yMm));
					if (err <= 4.5) score += pt.weight * (1 - err / 5.5);
				}
				if (score > bestScore) {
					bestScore = score;
					bestPlane = { ax, ay, z0 };
				}
			}
		}
	}

	let cur = { ...bestPlane };
	let inliersCount = 0;
	for (let iter = 0; iter < 4; iter++) {
		let sxx = 0, sxy = 0, sx = 0, syy = 0, sy = 0, sw = 0, sxz = 0, syz = 0, sz = 0;
		inliersCount = 0;
		for (const pt of valid) {
			const resid = Math.abs(pt.zMm - (cur.z0 + cur.ax * pt.xMm + cur.ay * pt.yMm));
			if (resid <= 6.0) inliersCount++;
			const w = pt.weight * (resid <= 2.5 ? 1.0 : 2.5 / resid);
			sxx += w * pt.xMm * pt.xMm;
			sxy += w * pt.xMm * pt.yMm;
			sx += w * pt.xMm;
			syy += w * pt.yMm * pt.yMm;
			sy += w * pt.yMm;
			sw += w;
			sxz += w * pt.xMm * pt.zMm;
			syz += w * pt.yMm * pt.zMm;
			sz += w * pt.zMm;
		}
		const solved = solvePlane3x3(sxx, sxy, sx, syy, sy, sw, sxz, syz, sz);
		if (!solved) break;
		cur = {
			ax: clamp(solved.ax, -maxRollSlope, maxRollSlope),
			ay: clamp(solved.ay, -maxPitchSlope, maxPitchSlope),
			z0: solved.z0,
		};
	}

	const rollDeg = (Math.atan(cur.ax) * 180) / Math.PI;
	const pitchDeg = (Math.atan(cur.ay) * 180) / Math.PI;
	const nLen = Math.hypot(-cur.ax, -cur.ay, 1.0) || 1;
	const normal3D: Vec3 = [
		Number((-cur.ax / nLen).toFixed(5)),
		Number((-cur.ay / nLen).toFixed(5)),
		Number((1.0 / nLen).toFixed(5)),
	];
	const inlierRatio = valid.length > 0 ? inliersCount / valid.length : 0;

	return {
		centerZMm: Number(cur.z0.toFixed(3)),
		slopeXMmPerMm: Number(cur.ax.toFixed(5)),
		slopeYMmPerMm: Number(cur.ay.toFixed(5)),
		pitchDeg: Number(pitchDeg.toFixed(2)),
		rollDeg: Number(rollDeg.toFixed(2)),
		normal3D,
		inliersCount,
		confidence: Number(clamp(0.25 + 0.75 * inlierRatio, 0, 1).toFixed(3)),
		isCorrected: Math.abs(pitchDeg) > 0.35 || Math.abs(rollDeg) > 0.35,
	};
}

export function evaluatePointZOnTiltedPlane(
	plane: CbctOcclusalPlaneTilt,
	xMm: number,
	yMm: number,
): number {
	return plane.centerZMm + plane.slopeXMmPerMm * xMm + plane.slopeYMmPerMm * yMm;
}

export interface JawGeometryClassificationInput {
	fovWidthMm: number;
	fovHeightMm: number;
	fovDepthMm: number;
	centroidXMm: number;
	referenceCenterXMm?: number | undefined;
	pointsXMm?: ReadonlyArray<number> | undefined;
	zPeaksCount?: number | undefined;
	requestedJawType?: "mandible" | "maxilla" | "auto" | undefined;
	hasUpperJawSignal?: boolean | undefined;
	hasLowerJawSignal?: boolean | undefined;
	detectedArchWidthMm?: number | undefined;
	detectedArchDepthMm?: number | undefined;
	isPartialFrontOnly?: boolean | undefined;
	isEdentulous?: boolean | undefined;
}

export interface JawGeometryClassificationOutput {
	jawClass: CbctJawGeometryClass;
	isSmallFov: boolean;
	isHemiJaw: boolean;
	isPediatricSuspected: boolean;
}

/** Classifies CBCT scan via SSOT `classifyCbctFovTaxonomy` and adapts to legacy 5-enum output. */
export function classifyCbctJawGeometry(
	input: JawGeometryClassificationInput,
): JawGeometryClassificationOutput {
	const taxonomy = classifyCbctFovTaxonomy({
		effWidthMm: input.fovWidthMm,
		effApMm: input.fovHeightMm,
		effHeightZMm: input.fovDepthMm,
		boneCentroidXMm: input.centroidXMm,
		referenceCenterXMm: input.referenceCenterXMm ?? 0,
		pointsXMm: input.pointsXMm,
		detectedArchWidthMm: input.detectedArchWidthMm,
		detectedArchDepthMm: input.detectedArchDepthMm,
		hasUpperJawSignal: input.hasUpperJawSignal,
		hasLowerJawSignal: input.hasLowerJawSignal,
		isPartialFrontOnly: input.isPartialFrontOnly,
		isEdentulous: input.isEdentulous,
	});
	return {
		jawClass: toLegacyJawGeometryClass(taxonomy),
		isSmallFov: taxonomy.isSmallFov,
		isHemiJaw: taxonomy.isHemiJaw,
		isPediatricSuspected: taxonomy.isPediatricSuspected,
	};
}

/** Computes optimal panoramic focal trough thickness T_opt (mm) based on ridge/root spread. */
export function computeOptimalTroughThicknessMm(params: {
	ridgeWidthMm?: number | undefined;
	focalRadiusSpreadMm?: number | undefined;
	isEdentulous?: boolean | undefined;
	isPediatric?: boolean | undefined;
}): number {
	const base = params.isPediatric ? 10 : params.isEdentulous ? 14 : 12;
	const widthBonus = params.ridgeWidthMm !== undefined ? clamp((params.ridgeWidthMm - 8) * 0.65, 0, 8) : 0;
	const spreadBonus =
		params.focalRadiusSpreadMm !== undefined ? clamp(params.focalRadiusSpreadMm * 1.1, 0, 7) : 0;
	return Number(clamp(base + widthBonus + spreadBonus, 9, 26).toFixed(1));
}
