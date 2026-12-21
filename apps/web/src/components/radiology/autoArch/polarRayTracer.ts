/**
 * DENTE CRM — CBCT Polar Ridge Ray Tracing
 * Standards: DICOM Part 3, Misch CE, Mandate 8b (<= 120 lines).
 */

import type { Point2D } from "../cbctCaliperNerveMath";
import type { AxialMIPSlab, CbctHuCalibrationResult } from "../cbctAutoArchTypes";
import { sampleMipHUContinuous } from "./axialMipExtractor";
import { analyzeSingleArcPcaGeometry, type PcaAxisEstimate } from "./singleArcPcaTracer";

export type MipSlabRef =
	| AxialMIPSlab
	| { data: Float32Array; width: number; height: number; originMm: Point2D; spacingMm: Point2D };

export interface JawCenterEstimate {
	centerX: number;
	centerY: number;
	anteriorSignY: -1 | 1;
	hasSignal: boolean;
	fovMinX: number;
	fovMaxX: number;
	fovMinY: number;
	fovMaxY: number;
	signalMinX: number;
	signalMaxX: number;
	signalMinY: number;
	signalMaxY: number;
	archSpanXMm: number;
	archDepthYMm: number;
	isHemiJaw: boolean;
	pcaAxis?: PcaAxisEstimate | undefined;
}

export interface PolarRaySampleResult {
	radius: number;
	hasBoneSignal: boolean;
	inFov: boolean;
	peakHU: number;
	isLowConfidence?: boolean | undefined;
	confidenceScore?: number | undefined;
	reasonRu?: string | undefined;
}

function clampVal(v: number, min: number, max: number): number {
	return v < min ? min : v > max ? max : v;
}

/**
 * Computes the weighted anatomical jaw center from Axial MIP slab without hardcoded [-45,45] / +25 limits.
 * Handles full arches, edentulous jaws, pediatric narrow arches, hemi-jaws, and small 5x5/8x8 FOVs.
 */
export function computeJawCenter(
	mip: MipSlabRef,
	calibration?: CbctHuCalibrationResult,
): JawCenterEstimate {
	const sx = mip.spacingMm.x || 0.25;
	const sy = mip.spacingMm.y || 0.25;
	const fovMinX = mip.originMm.x;
	const fovMaxX = mip.originMm.x + Math.max(0, mip.width - 1) * sx;
	const fovMinY = mip.originMm.y;
	const fovMaxY = mip.originMm.y + Math.max(0, mip.height - 1) * sy;
	const fovSpanX = fovMaxX - fovMinX;
	const fovSpanY = fovMaxY - fovMinY;
	const fovMidX = (fovMinX + fovMaxX) * 0.5;
	const fovMidY = (fovMinY + fovMaxY) * 0.5;

	const cancellousThresh = Math.max(220, calibration?.cancellousBoneThresholdHu ?? 350);
	const corticalThresh = Math.max(450, calibration?.corticalBoneThresholdHu ?? 650);
	const enamelThresh = Math.max(1200, calibration?.enamelThresholdHu ?? 1650);
	const metalCap = Math.min(3500, Math.max(2800, calibration?.metalArtifactThresholdHu ?? 2800));
	const titaniumCoreHu = Math.max(3650, (calibration?.metalArtifactThresholdHu ?? 3200) + 600);

	// Estimate non-metal tissue maxHU + fraction above enamel so isolated titanium pins do not hijack arch orientation
	let maxHU = -1000;
	let enamelSampleCount = 0;
	let boneSampleCount = 0;
	for (let i = 0; i < mip.data.length; i++) {
		const rawHu = mip.data[i] ?? -1000;
		const hu = rawHu >= titaniumCoreHu ? corticalThresh + 120 : Math.min(rawHu, metalCap);
		if (hu > maxHU) maxHU = hu;
		if (rawHu >= enamelThresh && rawHu < titaniumCoreHu) enamelSampleCount++;
		if (hu >= cancellousThresh) boneSampleCount++;
	}
	const hasNaturalEnamelCoverage = boneSampleCount > 0 && enamelSampleCount / boneSampleCount >= 0.04;

	let threshold = cancellousThresh;
	let baseline = Math.max(150, cancellousThresh - 100);
	let weightPow = 1.0;
	if (hasNaturalEnamelCoverage && maxHU >= enamelThresh) {
		threshold = Math.max(600, corticalThresh);
		baseline = Math.max(400, corticalThresh - 120);
		weightPow = 1.35;
	} else if (maxHU >= corticalThresh) {
		threshold = Math.max(420, corticalThresh - 150);
		baseline = Math.max(280, cancellousThresh);
		weightPow = 1.15;
	}

	// Ignore extreme posterior cervical spine zone only on large full-head FOVs
	const posteriorCutoffY = fovSpanY > 95 ? fovMinY + fovSpanY * 0.82 : fovMaxY + 1;

	let totalW = 0, sumX = 0, sumY = 0;
	let sigMinX = Number.POSITIVE_INFINITY, sigMaxX = Number.NEGATIVE_INFINITY;
	let sigMinY = Number.POSITIVE_INFINITY, sigMaxY = Number.NEGATIVE_INFINITY;
	let leftW = 0, rightW = 0;
	const samplesXY: Array<{ x: number; y: number; w: number }> = [];

	for (let y = 0; y < mip.height; y++) {
		const worldY = fovMinY + y * sy;
		if (worldY > posteriorCutoffY) continue;
		const rowOffset = y * mip.width;
		for (let x = 0; x < mip.width; x++) {
			const rawHu = mip.data[rowOffset + x] ?? -1000;
			const hu = rawHu >= titaniumCoreHu ? corticalThresh + 120 : Math.min(rawHu, metalCap);
			if (hu >= threshold) {
				const worldX = fovMinX + x * sx;
				const w = Math.pow(hu - baseline, weightPow);
				totalW += w;
				sumX += w * worldX;
				sumY += w * worldY;
				if (worldX < sigMinX) sigMinX = worldX;
				if (worldX > sigMaxX) sigMaxX = worldX;
				if (worldY < sigMinY) sigMinY = worldY;
				if (worldY > sigMaxY) sigMaxY = worldY;
				if (worldX < fovMidX - 3) rightW += w;
				else if (worldX > fovMidX + 3) leftW += w;
				if ((x & 1) === 0 && (y & 1) === 0) samplesXY.push({ x: worldX, y: worldY, w });
			}
		}
	}

	if (totalW > 50 && Number.isFinite(sigMinX)) {
		const teethX = sumX / totalW;
		const teethY = sumY / totalW;
		const archSpanXMm = Math.max(0, sigMaxX - sigMinX);
		const archDepthYMm = Math.max(8, sigMaxY - sigMinY);

		const isUnilateral =
			(leftW + rightW > 0 && Math.max(leftW, rightW) / (leftW + rightW) > 0.85 && archSpanXMm < 36) ||
			fovSpanX <= 65;

		// Determine Anterior-Posterior arch orientation purely from U-arch geometry:
		// The anterior incisal apex sits narrower around midline (|X - teethX| <= 16mm)
		// whereas the posterior open arms (molars/rami) spread wider bilaterally with an empty midline.
		let anteriorSignY: -1 | 1 = -1;
		if (samplesXY.length >= 12 && archDepthYMm > 12) {
			const midY = (sigMinY + sigMaxY) * 0.5;
			let topW = 0, topMidW = 0, topX2 = 0;
			let botW = 0, botMidW = 0, botX2 = 0;
			for (const pt of samplesXY) {
				const dx = Math.abs(pt.x - teethX);
				if (pt.y <= midY) {
					topW += pt.w;
					topX2 += pt.w * dx * dx;
					if (dx <= 16) topMidW += pt.w;
				} else {
					botW += pt.w;
					botX2 += pt.w * dx * dx;
					if (dx <= 16) botMidW += pt.w;
				}
			}
			const topSpread = topW > 0 ? Math.sqrt(topX2 / topW) : 30;
			const botSpread = botW > 0 ? Math.sqrt(botX2 / botW) : 30;
			const topMidRatio = topW > 0 ? topMidW / topW : 0;
			const botMidRatio = botW > 0 ? botMidW / botW : 0;
			const topAnteriorScore = topMidRatio * 2.0 - topSpread * 0.03;
			const botAnteriorScore = botMidRatio * 2.0 - botSpread * 0.03;
			if (botAnteriorScore > topAnteriorScore + 0.08) {
				anteriorSignY = 1;
			}
		}

		// Anchor polar center directly from the anterior dental midline crest (anteriorApexY),
		// immune to posterior cervical spine / ramus artifacts at the back of the FOV!
		let centerX = teethX;
		if (isUnilateral && archSpanXMm < 34) {
			centerX = teethX < fovMidX ? teethX + 20.0 : teethX - 20.0;
		}
		const midlineYVals: number[] = [];
		for (const pt of samplesXY) {
			if (Math.abs(pt.x - centerX) <= 14.0) {
				midlineYVals.push(pt.y);
			}
		}
		midlineYVals.sort((a, b) => a - b);
		let anteriorApexY = anteriorSignY < 0 ? sigMinY : sigMaxY;
		if (midlineYVals.length >= 4) {
			// Pick 12th percentile (if anterior is -Y) or 88th percentile (if anterior is +Y) to skip isolated noise
			const qIdx =
				anteriorSignY < 0
					? Math.floor(midlineYVals.length * 0.12)
					: Math.floor(midlineYVals.length * 0.88);
			anteriorApexY = midlineYVals[clampVal(qIdx, 0, midlineYVals.length - 1)] ?? anteriorApexY;
		}
		// Anatomical incisor-to-molar pole depth scales with jaw width (~22mm pediatric, ~32mm adult)
		const poleDepthFromApex = clampVal(
			archSpanXMm > 20 ? archSpanXMm * 0.56 : 30.0,
			22.0,
			34.0,
		);
		const centerY = isUnilateral
			? teethY - anteriorSignY * clampVal(archDepthYMm * 0.4, 11.0, 22.0)
			: anteriorApexY - anteriorSignY * poleDepthFromApex;

		const pcaStats = analyzeSingleArcPcaGeometry(samplesXY, fovSpanX, leftW, rightW, teethX, teethY);
		const isHemiDetected = (isUnilateral && archSpanXMm < 36) || pcaStats.isSingleArc;

		return {
			centerX,
			centerY,
			anteriorSignY,
			hasSignal: true,
			fovMinX,
			fovMaxX,
			fovMinY,
			fovMaxY,
			signalMinX: sigMinX,
			signalMaxX: sigMaxX,
			signalMinY: sigMinY,
			signalMaxY: sigMaxY,
			archSpanXMm,
			archDepthYMm,
			isHemiJaw: isHemiDetected,
			...(pcaStats.pcaAxis ? { pcaAxis: pcaStats.pcaAxis } : {}),
		};
	}

	return {
		centerX: fovMidX,
		centerY: fovMidY + Math.min(20.0, fovSpanY * 0.2),
		anteriorSignY: -1,
		hasSignal: false,
		fovMinX,
		fovMaxX,
		fovMinY,
		fovMaxY,
		signalMinX: fovMidX - 25,
		signalMaxX: fovMidX + 25,
		signalMinY: fovMidY - 25,
		signalMaxY: fovMidY + 10,
		archSpanXMm: 50,
		archDepthYMm: 35,
		isHemiJaw: false,
	};
}

/** Samples ridge radius along polar angle theta with explicit FOV bounds checking and anatomical maxR. */
export function rayTraceRidgeRadiusDetailed(
	mip: MipSlabRef,
	theta: number,
	defaultR: number,
	jawCenter: JawCenterEstimate | { centerX: number; centerY: number; hasSignal: boolean; anteriorSignY?: -1 | 1 },
	calibration?: CbctHuCalibrationResult,
): PolarRaySampleResult {
	const anteriorSign = jawCenter.anteriorSignY ?? -1;
	const dirX = -Math.cos(theta);
	const dirY = anteriorSign * Math.sin(theta);

	const fullCenter: JawCenterEstimate =
		"fovMinX" in jawCenter
			? jawCenter
			: {
					...jawCenter,
					anteriorSignY: anteriorSign,
					fovMinX: mip.originMm.x,
					fovMaxX: mip.originMm.x + Math.max(0, mip.width - 1) * (mip.spacingMm.x || 0.25),
					fovMinY: mip.originMm.y,
					fovMaxY: mip.originMm.y + Math.max(0, mip.height - 1) * (mip.spacingMm.y || 0.25),
					signalMinX: -40,
					signalMaxX: 40,
					signalMinY: -60,
					signalMaxY: 10,
					archSpanXMm: 60,
					archDepthYMm: 45,
					isHemiJaw: false,
				};

	// For adult bilateral arches (archSpanXMm >= 68), skip inner floor-of-mouth/torus noise (< ~20mm from tongue pole);
	// keep tight minR = 8mm for hemi-jaws, pediatric, and small FOVs.
	const minR = !fullCenter.hasSignal
		? Math.max(10.0, defaultR - 16.0)
		: !fullCenter.isHemiJaw && fullCenter.archSpanXMm >= 68
			? Math.min(21.5, Math.max(14.0, fullCenter.archSpanXMm * 0.21))
			: 8.0;
	// Anatomically bound maxR so rays stay on the dental arch and do not shoot out to zygoma/condyle/spine
	const maxAnatomicalR = Math.min(54.0, Math.max(38.0, fullCenter.archSpanXMm * 0.72));
	const maxR = fullCenter.hasSignal ? maxAnatomicalR : Math.min(56.0, defaultR + 14.0);
	const metalCap = Math.min(3500, Math.max(2800, calibration?.metalArtifactThresholdHu ?? 2800));
	const ridgeFloorHu = Math.max(240, calibration?.cancellousBoneThresholdHu ?? 320);

	const samples: Array<{ r: number; hu: number }> = [];
	let maxHU = -1000;
	let peakR = defaultR;
	let inFovSamples = 0;

	for (let r = minR; r <= maxR; r += 0.5) {
		const sx = fullCenter.centerX + r * dirX;
		const sy = fullCenter.centerY + r * dirY;
		if (
			sx < fullCenter.fovMinX ||
			sx > fullCenter.fovMaxX ||
			sy < fullCenter.fovMinY ||
			sy > fullCenter.fovMaxY
		) {
			continue;
		}
		inFovSamples++;
		const hu = Math.min(sampleMipHUContinuous(mip, sx, sy), metalCap);
		samples.push({ r, hu });
		if (hu > maxHU) {
			maxHU = hu;
			peakR = r;
		}
	}

	if (inFovSamples < 4 || maxHU < ridgeFloorHu) {
		const reasonRu =
			inFovSamples < 4
				? "Луч выходит за пределы поля КТ"
				: "Вдоль луча не найдена костная ткань";
		return {
			radius: Math.min(maxR, defaultR),
			hasBoneSignal: false,
			inFov: inFovSamples >= 4,
			peakHU: maxHU,
			isLowConfidence: true,
			confidenceScore: 0,
			reasonRu,
		};
	}

	// Edge front_fade confidence penalty when ray only barely grazes the FOV or barely exceeds ridge floor
	const fovCoverage = clampVal(inFovSamples / Math.max(8, (maxR - minR) * 0.6), 0, 1);
	const snrScore = clampVal((maxHU - ridgeFloorHu) / Math.max(300, ridgeFloorHu * 1.5), 0, 1);
	const confidenceScore = Number(clampVal(fovCoverage * 0.45 + snrScore * 0.55, 0, 1).toFixed(3));
	const isLowConfidence = confidenceScore < 0.35;
	const lowConfidenceReason = isLowConfidence ? "Низкая достоверность на границе поля КТ" : undefined;

	// Use adaptive cortical/trabecular threshold anchored around 55% of ray peak
	const rayThresh = Math.max(ridgeFloorHu, Math.min(950, maxHU * 0.55));
	const rayBase = Math.max(150, rayThresh * 0.65);

	// Bracket the contiguous bone/tooth ridge containing peakR (walk inward & outward from peakIdx)
	let peakIdx = 0;
	let bestDiff = Number.POSITIVE_INFINITY;
	for (let i = 0; i < samples.length; i++) {
		const s = samples[i];
		if (!s) continue;
		const diff = Math.abs(s.r - peakR);
		if (diff < bestDiff) {
			bestDiff = diff;
			peakIdx = i;
		}
	}

	let rPal = samples[peakIdx]?.r ?? peakR;
	let rVest = rPal;
	for (let i = peakIdx - 1; i >= 0; i--) {
		const s = samples[i];
		if (!s) continue;
		if (peakR - s.r > 10.0) break;
		if (s.hu < rayBase && peakR - s.r >= 1.0) break;
		if (s.hu >= rayThresh) rPal = s.r;
	}
	for (let i = peakIdx + 1; i < samples.length; i++) {
		const s = samples[i];
		if (!s) continue;
		if (s.r - peakR > 10.0) break;
		if (s.hu < rayBase && s.r - peakR >= 1.0) break;
		if (s.hu >= rayThresh) rVest = s.r;
	}
	if (rVest > rPal + 0.5) {
		return {
			radius: (rPal + rVest) / 2.0,
			hasBoneSignal: true,
			inFov: true,
			peakHU: maxHU,
			isLowConfidence,
			confidenceScore,
			...(lowConfidenceReason !== undefined ? { reasonRu: lowConfidenceReason } : {}),
		};
	}

	let sumW = 0, sumWR = 0;
	for (const s of samples) {
		if (Math.abs(s.r - peakR) <= 6.0 && s.hu >= rayThresh) {
			const w = Math.pow(s.hu - rayBase, 1.2);
			sumW += w;
			sumWR += w * s.r;
		}
	}
	return {
		radius: sumW > 0 ? sumWR / sumW : peakR,
		hasBoneSignal: true,
		inFov: true,
		peakHU: maxHU,
		isLowConfidence,
		confidenceScore,
		...(lowConfidenceReason !== undefined ? { reasonRu: lowConfidenceReason } : {}),
	};
}

/** Backwards-compatible scalar radius wrapper for polar ridge ray tracing. */
export function rayTraceRidgeRadius(
	mip: MipSlabRef,
	theta: number,
	defaultR: number,
	jawCenter: JawCenterEstimate | { centerX: number; centerY: number; hasSignal: boolean },
	calibration?: CbctHuCalibrationResult,
): number {
	return rayTraceRidgeRadiusDetailed(mip, theta, defaultR, jawCenter, calibration).radius;
}
