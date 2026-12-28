/**
 * DENTE CRM — CBCT Polar Ridge Ray Tracing & Anatomical Jaw Center Estimation
 * Pure CT physics & head-aligned geometry (zero scanner/patient hardcoding).
 */

import type { Point2D } from "../cbctCaliperNerveMath";
import type { AxialMIPSlab, CbctHuCalibrationResult } from "../cbctAutoArchTypes";
import { sampleRawMetalMask2D } from "./axialMipExtractor";
import { analyzeSingleArcPcaGeometry, type PcaAxisEstimate } from "./singleArcPcaTracer";
import {
	attenuateGlareBoneHu,
	clampVal,
	detectAnteriorSignY,
	estimateAnteriorMidlineU,
	getPosteriorKeepBoundsY,
	headToWorldFrame,
	IDENTITY_ARCH_HEAD_FRAME,
	pickWeightedBandCenter,
	sampleHeadFrameBoneHu,
	worldToHeadFrame,
	type ArchHeadFrame,
	type ArchMipLike,
} from "./archOrientationAndFit";

export type MipSlabRef = ArchMipLike;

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
	isPartialFrontOnly?: boolean | undefined;
	hasDisconnectedIslands?: boolean | undefined;
	/** Un-shifted bone/teeth centroid X in head frame (mm) — safe fallback for hemi-jaw side classification. */
	rawBoneCentroidXMm?: number | undefined;
	/** Posterior-pointing X component of hemi-arch PCA axis (head frame; >0 = left Q2/Q3, <0 = right Q1/Q4). */
	hemiArchPostUx?: number | undefined;
	/** Active soft-tissue/skull center X in head frame (fallback to FOV midpoint when no soft tissue exists). */
	referenceCenterXMm?: number | undefined;
	unilateralDefectSide?: "left" | "right" | undefined;
	headFrame?: ArchHeadFrame | undefined;
	pcaAxis?: PcaAxisEstimate | undefined;
}

export interface PolarRaySampleResult {
	radius: number;
	hasBoneSignal: boolean;
	inFov: boolean;
	peakHU: number;
	hitMetalCore?: boolean | undefined;
	isLowConfidence?: boolean | undefined;
	confidenceScore?: number | undefined;
	reasonRu?: string | undefined;
}

function getHeadFrameBounds(
	fovMinX: number,
	fovMaxX: number,
	fovMinY: number,
	fovMaxY: number,
	headFrame: ArchHeadFrame,
): { minU: number; maxU: number; minV: number; maxV: number; midU: number; spanV: number } {
	if (!headFrame.applied) {
		return {
			minU: fovMinX,
			maxU: fovMaxX,
			minV: fovMinY,
			maxV: fovMaxY,
			midU: (fovMinX + fovMaxX) * 0.5,
			spanV: fovMaxY - fovMinY,
		};
	}
	const c1 = worldToHeadFrame(headFrame, fovMinX, fovMinY);
	const c2 = worldToHeadFrame(headFrame, fovMaxX, fovMinY);
	const c3 = worldToHeadFrame(headFrame, fovMinX, fovMaxY);
	const c4 = worldToHeadFrame(headFrame, fovMaxX, fovMaxY);
	const minU = Math.min(c1.x, c2.x, c3.x, c4.x);
	const maxU = Math.max(c1.x, c2.x, c3.x, c4.x);
	const minV = Math.min(c1.y, c2.y, c3.y, c4.y);
	const maxV = Math.max(c1.y, c2.y, c3.y, c4.y);
	return { minU, maxU, minV, maxV, midU: (minU + maxU) * 0.5, spanV: maxV - minV };
}

/** Detects whether bone mass separates into disconnected LR islands with >= 18 mm wide gap. */
function detectDisconnectedIslandsU(
	samples: ReadonlyArray<{ x: number; y: number; w: number }>,
	minU: number,
	maxU: number,
): boolean {
	const spanU = maxU - minU;
	if (samples.length < 16 || spanU < 38) return false;
	const numBins = Math.min(32, Math.max(12, Math.round(spanU / 2.5)));
	const binW = new Float64Array(numBins);
	let totalW = 0;
	for (const p of samples) {
		const bi = clampVal(Math.floor(((p.x - minU) / spanU) * numBins), 0, numBins - 1);
		binW[bi] = (binW[bi] ?? 0) + p.w;
		totalW += p.w;
	}
	const thresh = (totalW / numBins) * 0.12;
	const mmPerBin = spanU / numBins;
	let sawFirst = false;
	let emptyRun = 0;
	for (let i = 0; i < numBins; i++) {
		if ((binW[i] ?? 0) >= thresh) {
			if (sawFirst && emptyRun * mmPerBin >= 18.0) return true;
			sawFirst = true;
			emptyRun = 0;
		} else if (sawFirst) {
			emptyRun++;
		}
	}
	return false;
}

/**
 * Computes weighted anatomical jaw center strictly in head-aligned frame `(u, v)`.
 * Keeps FOV/spine bounds transformed into head frame and never uses world `0` as midline.
 */
export function computeJawCenter(
	mip: MipSlabRef,
	calibration?: CbctHuCalibrationResult,
	headFrame: ArchHeadFrame = IDENTITY_ARCH_HEAD_FRAME,
	precomputedAnteriorSignY?: -1 | 1,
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
	const hBounds = getHeadFrameBounds(fovMinX, fovMaxX, fovMinY, fovMaxY, headFrame);

	const cancellousThresh = Math.max(220, calibration?.cancellousBoneThresholdHu ?? 350);
	const corticalThresh = Math.max(450, calibration?.corticalBoneThresholdHu ?? 650);
	const enamelThresh = Math.max(1200, calibration?.enamelThresholdHu ?? 1650);
	const metalCap = Math.min(3500, Math.max(2800, calibration?.metalArtifactThresholdHu ?? 2800));
	const rawMetal = "rawMetalMask2D" in mip ? mip.rawMetalMask2D : undefined;
	const glareField = "metalGlare2D" in mip ? mip.metalGlare2D : undefined;

	let anteriorSignY: -1 | 1 =
		precomputedAnteriorSignY ?? detectAnteriorSignY(mip, calibration, headFrame);

	// Step 2: Tissue histogram + active soft-tissue reference center X (head frame)
	let maxHU = -1000;
	let enamelSampleCount = 0;
	let boneSampleCount = 0;
	let softCnt = 0;
	let softSumU = 0;
	const strideSoft = mip.width * mip.height > 100_000 ? 2 : 1;
	for (let y = 0; y < mip.height; y += strideSoft) {
		const wy = fovMinY + y * sy;
		const row = y * mip.width;
		for (let x = 0; x < mip.width; x += strideSoft) {
			const idx = row + x;
			const isMetal = rawMetal !== undefined && (rawMetal[idx] ?? 0) !== 0;
			const rawHu = mip.data[idx] ?? -1000;
			if (rawHu >= -60 && rawHu <= 180) {
				const wx = fovMinX + x * sx;
				const u = headFrame.applied ? worldToHeadFrame(headFrame, wx, wy).x : wx;
				softSumU += u;
				softCnt++;
			}
			const hu = isMetal ? corticalThresh + 120 : Math.min(rawHu, metalCap);
			if (hu > maxHU) maxHU = hu;
			if (!isMetal && rawHu >= enamelThresh && rawHu < metalCap - 10) enamelSampleCount++;
			if (hu >= cancellousThresh) boneSampleCount++;
		}
	}
	const refMidU = headFrame.applied
		? headFrame.pivotX
		: softCnt >= 40
			? softSumU / softCnt
			: hBounds.midU;
	const hasNaturalEnamelCoverage = boneSampleCount > 0 && enamelSampleCount / boneSampleCount >= 0.04;

	// Measure non-spine bone stats strictly in head frame
	const edentLowCutV = hBounds.minV + hBounds.spanV * 0.72;
	const edentHighCutV = hBounds.maxV - hBounds.spanV * 0.72;
	let archMaxNonSpineHu = -1000;
	let nonSpineBoneSamples = 0;
	let nonSpineCorticalSamples = 0;
	for (let y = 0; y < mip.height; y += 2) {
		const wy = fovMinY + y * sy;
		const row = y * mip.width;
		for (let x = 0; x < mip.width; x += 2) {
			const wx = fovMinX + x * sx;
			const hPt = headFrame.applied ? worldToHeadFrame(headFrame, wx, wy) : { x: wx, y: wy };
			const inPostMid =
				Math.abs(hPt.x - refMidU) <= 13.0 &&
				(anteriorSignY < 0 ? hPt.y > edentLowCutV : hPt.y < edentHighCutV);
			if (inPostMid) continue;
			const idx = row + x;
			const isMetal = rawMetal !== undefined && (rawMetal[idx] ?? 0) !== 0;
			const rawHu = mip.data[idx] ?? -1000;
			const hu = isMetal ? corticalThresh + 120 : Math.min(rawHu, metalCap);
			if (hu > archMaxNonSpineHu) archMaxNonSpineHu = hu;
			if (hu >= cancellousThresh) nonSpineBoneSamples++;
			if (hu >= corticalThresh) nonSpineCorticalSamples++;
		}
	}
	const hasArchCorticalCoverage =
		archMaxNonSpineHu >= corticalThresh &&
		nonSpineBoneSamples > 0 &&
		nonSpineCorticalSamples / nonSpineBoneSamples >= 0.04;

	let threshold = cancellousThresh;
	let baseline = Math.max(150, cancellousThresh - 100);
	let weightPow = 1.0;
	if (hasNaturalEnamelCoverage && maxHU >= enamelThresh) {
		threshold = Math.max(600, corticalThresh);
		baseline = Math.max(400, corticalThresh - 120);
		weightPow = 1.35;
	} else if (hasArchCorticalCoverage) {
		threshold = Math.max(420, corticalThresh - 150);
		baseline = Math.max(280, cancellousThresh);
		weightPow = 1.15;
	}

	const edentSpineCutV =
		!hasNaturalEnamelCoverage && hBounds.spanV >= 60
			? anteriorSignY < 0
				? hBounds.minV + hBounds.spanV * 0.72
				: hBounds.maxV - hBounds.spanV * 0.72
			: null;

	// Collect non-metal bone cloud strictly inside posterior-trimmed bounds.
	// Note: NEVER discard bone inside wide metal halos via hard `-1000` — instead downweight glare so
	// an anterior jaw hidden behind a metal bridge (e.g. bilateral crowns) never vanishes from
	// `anteriorApexV` / `poleDepth`, which otherwise collapses the entire arch into a posterior chord!
	const collectCloud = (signY: -1 | 1, useSpineCutV: number | null) => {
		const kV = getPosteriorKeepBoundsY(hBounds.minV, hBounds.maxV, signY, 0.78);
		let tw = 0;
		let su = 0;
		let sv = 0;
		let minU = Infinity;
		let maxU = -Infinity;
		let minV = Infinity;
		let maxV = -Infinity;
		let lw = 0;
		let rw = 0;
		const arr: Array<{ x: number; y: number; w: number }> = [];
		for (let y = 0; y < mip.height; y++) {
			const worldY = fovMinY + y * sy;
			const rowOffset = y * mip.width;
			for (let x = 0; x < mip.width; x++) {
				const idx = rowOffset + x;
				const isMetal = rawMetal !== undefined && (rawMetal[idx] ?? 0) !== 0;
				const rawHu = mip.data[idx] ?? -1000;
				let hu: number;
				if (isMetal) {
					// Root-supported metallic crowns in fused workingBoneSlab sit ON the dental arch!
					// Retain them at normal crown weight (never > metalCap, zero 10x metal pull) while dropping air-floating metal.
					if (rawHu < cancellousThresh || rawHu > metalCap) continue;
					hu = Math.min(metalCap, Math.max(rawHu, corticalThresh + 450));
				} else {
					hu = Math.min(rawHu, metalCap);
					if (glareField && hu > corticalThresh * 0.65) {
						const glare = glareField[idx] ?? 0;
						if (glare > 0.12) {
							hu = attenuateGlareBoneHu(hu, glare);
						}
					}
				}
				if (hu < threshold) continue;
				const worldX = fovMinX + x * sx;
				const hPt = headFrame.applied ? worldToHeadFrame(headFrame, worldX, worldY) : { x: worldX, y: worldY };
				if (hPt.y < kV.minKeepY || hPt.y > kV.maxKeepY) continue;
				if (
					useSpineCutV !== null &&
					Math.abs(hPt.x - refMidU) <= 13.0 &&
					(signY < 0 ? hPt.y > useSpineCutV : hPt.y < useSpineCutV)
				) {
					continue;
				}
				const w = Math.pow(hu - baseline, weightPow);
				tw += w;
				su += w * hPt.x;
				sv += w * hPt.y;
				if (hPt.x < minU) minU = hPt.x;
				if (hPt.x > maxU) maxU = hPt.x;
				if (hPt.y < minV) minV = hPt.y;
				if (hPt.y > maxV) maxV = hPt.y;
				if (hPt.x < refMidU - 3) rw += w;
				else if (hPt.x > refMidU + 3) lw += w;
				if ((x & 1) === 0 && (y & 1) === 0) arr.push({ x: hPt.x, y: hPt.y, w });
			}
		}
		return { tw, su, sv, minU, maxU, minV, maxV, lw, rw, arr };
	};

	let spineCut = edentSpineCutV;
	let cloud = collectCloud(anteriorSignY, spineCut);
	if (!hasNaturalEnamelCoverage && hBounds.spanV >= 60 && Number.isFinite(cloud.minU) && cloud.maxU - cloud.minU < 22) {
		const flippedSign: -1 | 1 = anteriorSignY > 0 ? -1 : 1;
		const flippedCut =
			flippedSign < 0
				? hBounds.minV + hBounds.spanV * 0.72
				: hBounds.maxV - hBounds.spanV * 0.72;
		const altCloud = collectCloud(flippedSign, flippedCut);
		if (Number.isFinite(altCloud.minU) && altCloud.maxU - altCloud.minU >= 36) {
			anteriorSignY = flippedSign;
			spineCut = flippedCut;
			cloud = altCloud;
		}
	}

	const { tw: totalW, su: sumU, sv: sumV, minU: sigMinU, maxU: sigMaxU, minV: sigMinV, maxV: sigMaxV, lw: leftW, rw: rightW, arr: samplesXY } = cloud;

	if (totalW > 50 && Number.isFinite(sigMinU)) {
		const teethU = sumU / totalW;
		const teethV = sumV / totalW;
		let archSpanXMm = Math.max(0, sigMaxU - sigMinU);
		let archDepthYMm = Math.max(8, sigMaxV - sigMinV);
		let effSigMinU = sigMinU;
		let effSigMaxU = sigMaxU;
		let effSigMinV = sigMinV;
		let effSigMaxV = sigMaxV;

		// On large craniofacial / dual-arch FOVs where lateral zygoma/rami widen total bone span > 70 mm,
		// isolate the dentition core (enamel + root-supported crowns) to obtain true dental arch width (52..68 mm)
		// and midline without rami/condyles distorting pole depth or bounding symmetry!
		if (hasNaturalEnamelCoverage && archSpanXMm > 70.0) {
			const dentalCoreThresh = Math.max(enamelThresh * 0.82, corticalThresh + 380);
			const dentU: number[] = [];
			const dentV: number[] = [];
			const kVDent = getPosteriorKeepBoundsY(hBounds.minV, hBounds.maxV, anteriorSignY, 0.72);
			for (let y = 0; y < mip.height; y += 2) {
				const wy = fovMinY + y * sy;
				const row = y * mip.width;
				for (let x = 0; x < mip.width; x += 2) {
					const idx = row + x;
					const isMet = rawMetal !== undefined && (rawMetal[idx] ?? 0) !== 0;
					const rawHu = mip.data[idx] ?? -1000;
					const isDentalCore = isMet
						? rawHu >= cancellousThresh && rawHu <= metalCap
						: rawHu >= dentalCoreThresh && rawHu <= metalCap;
					if (!isDentalCore) continue;
					const wx = fovMinX + x * sx;
					const hPt = headFrame.applied ? worldToHeadFrame(headFrame, wx, wy) : { x: wx, y: wy };
					if (hPt.y < kVDent.minKeepY || hPt.y > kVDent.maxKeepY) continue;
					if (Math.abs(hPt.x - refMidU) > 42.0) continue;
					dentU.push(hPt.x);
					dentV.push(hPt.y);
				}
			}
			if (dentU.length >= 24) {
				dentU.sort((a, b) => a - b);
				dentV.sort((a, b) => a - b);
				const dMinU = dentU[Math.floor(dentU.length * 0.02)] ?? sigMinU;
				const dMaxU = dentU[Math.min(dentU.length - 1, Math.floor(dentU.length * 0.98))] ?? sigMaxU;
				const dMinV = dentV[Math.floor(dentV.length * 0.02)] ?? sigMinV;
				const dMaxV = dentV[Math.min(dentV.length - 1, Math.floor(dentV.length * 0.98))] ?? sigMaxV;
				const dSpanU = dMaxU - dMinU;
				if (dSpanU >= 26.0 && dSpanU <= 78.0) {
					effSigMinU = dMinU;
					effSigMaxU = dMaxU;
					effSigMinV = dMinV;
					effSigMaxV = dMaxV;
					archSpanXMm = dSpanU;
					archDepthYMm = Math.max(8, dMaxV - dMinV);
				}
			}
		}

		const pcaStats = analyzeSingleArcPcaGeometry(samplesXY, fovSpanX, leftW, rightW, teethU, teethV);
		const totalLat = leftW + rightW;
		const lateralDominance = totalLat > 0 ? Math.max(leftW, rightW) / totalLat : 0;

		// Distinguish anterior-only partial dentition (e.g. 4 incisors remaining) BEFORE hemi-jaw classification
		// Never classify two disconnected bilateral islands across empty air as a centered front incisor arc!
		const isCenteredNarrowFront =
			!pcaStats.hasDisconnectedIslands &&
			archSpanXMm < 34 &&
			sigMaxV - sigMinV < 25 &&
			Math.abs(teethU - refMidU) < 12.0 &&
			(lateralDominance < 0.85 || archSpanXMm <= 26);

		const isUnilateralSmall =
			!isCenteredNarrowFront &&
			((lateralDominance > 0.85 && archSpanXMm < 38) || pcaStats.isSingleArc);
		const isHemiDetected = isUnilateralSmall;
		const isPartialFrontOnly = isCenteredNarrowFront;
		const hasDisconnectedIslands =
			Boolean(pcaStats.hasDisconnectedIslands) ||
			(!isHemiDetected && !isPartialFrontOnly && detectDisconnectedIslandsU(samplesXY, sigMinU, sigMaxU));

		const initialMidU = headFrame.applied ? headFrame.pivotX : teethU;
		const midlineVVals: number[] = [];
		for (const pt of samplesXY) {
			if (Math.abs(pt.x - initialMidU) <= 16.0) midlineVVals.push(pt.y);
		}
		if (midlineVVals.length < 4) {
			for (const pt of samplesXY) {
				if (Math.abs(pt.x - initialMidU) <= 24.0) midlineVVals.push(pt.y);
			}
		}
		// Include raw metal positions inside the anterior midline band strictly for apex-extent estimation
		// (NEVER for radius/centroid fitting!) so heavy anterior metallic bridges (e.g. bilateral
		// porcelain-fused-to-metal) do not push `anteriorApexV` 18 mm back into the tongue!
		if (rawMetal !== undefined && !isPartialFrontOnly && !isHemiDetected) {
			const strideM = mip.width * mip.height > 40_000 ? 2 : 1;
			for (let y = 0; y < mip.height; y += strideM) {
				const wy = fovMinY + y * sy;
				const rowOff = y * mip.width;
				for (let x = 0; x < mip.width; x += strideM) {
					if ((rawMetal[rowOff + x] ?? 0) === 0) continue;
					const wx = fovMinX + x * sx;
					const hPt = headFrame.applied ? worldToHeadFrame(headFrame, wx, wy) : { x: wx, y: wy };
					if (Math.abs(hPt.x - initialMidU) <= 16.0 && (hPt.y - teethV) * anteriorSignY >= 0) {
						midlineVVals.push(hPt.y);
					}
				}
			}
		}
		midlineVVals.sort((a, b) => a - b);
		let anteriorApexV = anteriorSignY < 0 ? effSigMinV : effSigMaxV;
		if (midlineVVals.length >= 4) {
			// Use 5th / 95th percentile so bright anterior incisors sit at the true apex rather than
			// being dragged 6–12 mm backward behind broad palatal roots or metal voids!
			const qIdx =
				anteriorSignY < 0
					? Math.floor(midlineVVals.length * 0.05)
					: Math.floor(midlineVVals.length * 0.95);
			anteriorApexV = midlineVVals[clampVal(qIdx, 0, midlineVVals.length - 1)] ?? anteriorApexV;
		}

		// Posterior unilateral bone loss (Kennedy II) vs intact anterior band
		let postLeftW = 0;
		let postRightW = 0;
		let antLeftW = 0;
		let antRightW = 0;
		const antMidEstimateU = estimateAnteriorMidlineU(samplesXY, anteriorSignY, anteriorApexV, initialMidU);
		for (const pt of samplesXY) {
			const distFromApex = (anteriorApexV - pt.y) * anteriorSignY;
			if (distFromApex >= 16.0) {
				if (pt.x > antMidEstimateU + 6.0) postLeftW += pt.w;
				else if (pt.x < antMidEstimateU - 6.0) postRightW += pt.w;
			} else if (distFromApex >= -4.0) {
				if (pt.x > antMidEstimateU + 3.0) antLeftW += pt.w;
				else if (pt.x < antMidEstimateU - 3.0) antRightW += pt.w;
			}
		}
		const postTotal = postLeftW + postRightW;
		const postRatio = postTotal > 0 ? Math.max(postLeftW, postRightW) / postTotal : 0;
		const antTotal = antLeftW + antRightW;
		const antBalanced = antTotal > 0 && Math.min(antLeftW, antRightW) / Math.max(antLeftW, antRightW) >= 0.35;
		const hasUnilateralPosteriorDefect =
			!isHemiDetected && !isPartialFrontOnly && postTotal > 0 && postRatio >= 0.78 && antBalanced;
		const unilateralDefectSide: "left" | "right" | undefined = hasUnilateralPosteriorDefect
			? postLeftW < postRightW
				? "left"
				: "right"
			: undefined;

		const pcaPostUx = (() => {
			const pca = pcaStats.pcaAxis;
			if (!pca) return undefined;
			const flip = pca.uy * -anteriorSignY >= 0 ? 1 : -1;
			const postUx = pca.ux * flip;
			const postUy = pca.uy * flip;
			return Math.abs(postUy) >= 0.25 && Math.abs(postUx) >= 0.12 ? postUx : undefined;
		})();

		let centerX = teethU;
		if (headFrame.applied) {
			centerX = headFrame.pivotX;
		} else if (hasUnilateralPosteriorDefect || isPartialFrontOnly) {
			centerX = antMidEstimateU;
		} else if (isHemiDetected && archSpanXMm < 34) {
			const isRightHemi = pcaPostUx !== undefined ? pcaPostUx < 0 : teethU < refMidU;
			centerX = isRightHemi ? teethU + 20.0 : teethU - 20.0;
		} else if (archSpanXMm >= 44) {
			const bboxMidU = 0.5 * (effSigMinU + effSigMaxU);
			const blended = 0.82 * bboxMidU + 0.18 * antMidEstimateU;
			centerX = Math.abs(blended - bboxMidU) > 1.2 ? bboxMidU + Math.sign(blended - bboxMidU) * 1.2 : blended;
		}

		const effectiveSpanXMm = hasUnilateralPosteriorDefect
			? Math.max(archSpanXMm, 2 * Math.max(Math.abs(effSigMaxU - centerX), Math.abs(centerX - effSigMinU)))
			: archSpanXMm;
		const poleDepthFromApex = isPartialFrontOnly
			? 30.0
			: clampVal(effectiveSpanXMm > 28 ? effectiveSpanXMm * 0.52 : 30.0, 22.0, 32.0);
		const centerY = isHemiDetected
			? teethV - anteriorSignY * clampVal(archDepthYMm * 0.4, 11.0, 22.0)
			: anteriorApexV - anteriorSignY * poleDepthFromApex;

		return {
			centerX,
			centerY,
			anteriorSignY,
			hasSignal: true,
			fovMinX,
			fovMaxX,
			fovMinY,
			fovMaxY,
			signalMinX: effSigMinU,
			signalMaxX: effSigMaxU,
			signalMinY: effSigMinV,
			signalMaxY: effSigMaxV,
			archSpanXMm: effectiveSpanXMm,
			archDepthYMm,
			isHemiJaw: isHemiDetected,
			isPartialFrontOnly,
			hasDisconnectedIslands,
			rawBoneCentroidXMm: teethU,
			...(pcaPostUx !== undefined ? { hemiArchPostUx: pcaPostUx } : {}),
			referenceCenterXMm: refMidU,
			...(unilateralDefectSide !== undefined ? { unilateralDefectSide } : {}),
			...(headFrame.applied ? { headFrame } : {}),
			...(pcaStats.pcaAxis ? { pcaAxis: pcaStats.pcaAxis } : {}),
		};
	}

	return {
		centerX: hBounds.midU,
		centerY: (hBounds.minV + hBounds.maxV) * 0.5 + Math.min(20.0, fovSpanY * 0.2),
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
		isPartialFrontOnly: false,
		hasDisconnectedIslands: false,
		referenceCenterXMm: refMidU,
	};
}

/** Samples ridge radius along polar angle theta in head frame with glare/metal guard and FOV checks. */
export function rayTraceRidgeRadiusDetailed(
	mip: MipSlabRef,
	theta: number,
	defaultR: number,
	jawCenter:
		| JawCenterEstimate
		| { centerX: number; centerY: number; hasSignal: boolean; anteriorSignY?: -1 | 1; headFrame?: ArchHeadFrame | undefined },
	calibration?: CbctHuCalibrationResult,
): PolarRaySampleResult {
	const anteriorSign = jawCenter.anteriorSignY ?? -1;
	const dirU = -Math.cos(theta);
	const dirV = anteriorSign * Math.sin(theta);
	const frame = jawCenter.headFrame ?? IDENTITY_ARCH_HEAD_FRAME;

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

		// Detect whether bone sits strictly on the outermost sides leaving a bright frontal arch missed:
		// ensure anterior polar rays are NOT stopped prematurely inside dark palatal air / metal dropout!
		const minR = !fullCenter.hasSignal
			? Math.max(10.0, defaultR - 16.0)
			: !fullCenter.isHemiJaw && fullCenter.archSpanXMm >= 68
				? Math.min(21.5, Math.max(14.0, fullCenter.archSpanXMm * 0.21))
				: 8.0;
	const maxAnatomicalR = Math.min(56.0, Math.max(38.0, fullCenter.archSpanXMm * 0.72));
	const maxR = fullCenter.hasSignal ? maxAnatomicalR : Math.min(56.0, defaultR + 14.0);
	const metalCap = Math.min(3500, Math.max(2800, calibration?.metalArtifactThresholdHu ?? 2800));
	const corticalFallback = Math.max(450, calibration?.corticalBoneThresholdHu ?? 620);
	const ridgeFloorHu = Math.max(240, calibration?.cancellousBoneThresholdHu ?? 320);

	const rawMetal = "rawMetalMask2D" in mip ? mip.rawMetalMask2D : undefined;
	const samples: Array<{ r: number; hu: number; isMetal: boolean }> = [];
	let maxHU = -1000;
	let peakR = defaultR;
	let inFovSamples = 0;
	let sawMetalCore = false;
	let firstMetalR = Number.POSITIVE_INFINITY;
	let lastMetalR = -1;

	for (let r = minR; r <= maxR; r += 0.5) {
		const su = fullCenter.centerX + r * dirU;
		const sv = fullCenter.centerY + r * dirV;
		const wPt = headToWorldFrame(frame, su, sv);
		if (
			wPt.x < fullCenter.fovMinX ||
			wPt.x > fullCenter.fovMaxX ||
			wPt.y < fullCenter.fovMinY ||
			wPt.y > fullCenter.fovMaxY
		) {
			continue;
		}
		inFovSamples++;
		const isMetalHere = rawMetal !== undefined && sampleRawMetalMask2D(rawMetal, mip, wPt.x, wPt.y);
		if (isMetalHere) {
			sawMetalCore = true;
			if (r < firstMetalR) firstMetalR = r;
			lastMetalR = r;
			const supportedHu = sampleHeadFrameBoneHu(mip, frame, su, sv, metalCap, corticalFallback);
			if (supportedHu >= ridgeFloorHu) {
				samples.push({ r, hu: supportedHu, isMetal: true });
				if (supportedHu > maxHU) {
					maxHU = supportedHu;
					peakR = r;
				}
				continue;
			}
			// Floating metal over air: reliability = 0
			samples.push({ r, hu: -200, isMetal: true });
			continue;
		}
		let hu = sampleHeadFrameBoneHu(mip, frame, su, sv, metalCap, corticalFallback);
		if (hu < ridgeFloorHu) {
			const perpU = -dirV;
			const perpV = dirU;
			const step1 = Math.min(1.8, r * 0.045);
			const step2 = Math.min(3.5, r * 0.09);
			for (const off of [step1, -step1, step2, -step2]) {
				const hProbe = sampleHeadFrameBoneHu(mip, frame, su + off * perpU, sv + off * perpV, metalCap, corticalFallback);
				if (hProbe > hu) hu = hProbe;
				if (hu >= corticalFallback) break;
			}
		}
		samples.push({ r, hu, isMetal: isMetalHere });
		if (hu > maxHU) {
			maxHU = hu;
			peakR = r;
		}
	}

	if (inFovSamples < 4 || maxHU < ridgeFloorHu) {
		return {
			radius: Math.min(maxR, defaultR),
			hasBoneSignal: false,
			inFov: inFovSamples >= 4,
			peakHU: maxHU,
			...(sawMetalCore ? { hitMetalCore: true } : {}),
			isLowConfidence: true,
			confidenceScore: 0,
			reasonRu: sawMetalCore
				? "Участок перекрыт металлом — нет чистой костной опоры"
				: inFovSamples < 4
					? "Луч выходит за пределы поля КТ"
					: "Вдоль луча не найдена костная ткань",
		};
	}

	const fovCoverage = clampVal(inFovSamples / Math.max(8, (maxR - minR) * 0.6), 0, 1);
	const snrScore = clampVal((maxHU - ridgeFloorHu) / Math.max(300, ridgeFloorHu * 1.5), 0, 1);
	const confidenceScore = Number(clampVal(fovCoverage * 0.45 + snrScore * 0.55, 0, 1).toFixed(3));
	const isLowConfidence = confidenceScore < 0.35;
	const lowConfidenceReason = isLowConfidence ? "Низкая достоверность на границе поля КТ" : undefined;

	const enamelDominanceFloor = Math.max(1050, (calibration?.enamelThresholdHu ?? 1600) * 0.72);
	const isCrownStrength = maxHU >= enamelDominanceFloor;
	const rayThresh = isCrownStrength
		? Math.max(enamelDominanceFloor * 0.88, maxHU * 0.62)
		: Math.max(ridgeFloorHu, Math.min(950, maxHU * 0.55));
	const rayBase = isCrownStrength
		? Math.max(corticalFallback, rayThresh * 0.75)
		: Math.max(150, rayThresh * 0.65);

	// Soft-tissue gap guard: if the ray crosses >= 3.0 mm of dark cheek/vestibule soft tissue
	// between an inner alveolar/dental peak and a brighter outer lateral structure (ramus/zygoma),
	// keep the INNER dental arch component!
	// Exception: in the anterior sector (sin(theta) >= 0.62), narrow inner palatal/symphysis bone
	// can lie behind a bright tooth arch separated by a dark dropout — NEVER lock onto a faint inner
	// tongue/palate ridge if an outer enamel/crown arch lies further forward along the same ray!
	const innerCandidateFloor = Math.max(ridgeFloorHu * 1.15, corticalFallback * 0.62);
	const isAnteriorRay = Math.sin(theta) >= 0.62;
	let effectivePeakR = peakR;
	let firstCompEnd = -1;
	let firstCompPeakHU = -1000;
	let firstCompPeakR = peakR;
	let inFirst = false;
	for (let i = 0; i < samples.length; i++) {
		const s = samples[i];
		if (!s) continue;
		if (s.hu >= innerCandidateFloor) {
			inFirst = true;
			firstCompEnd = s.r;
			if (s.hu > firstCompPeakHU) {
				firstCompPeakHU = s.hu;
				firstCompPeakR = s.r;
			}
		} else if (inFirst && s.r - firstCompEnd >= 3.0) {
			const outerIsStrongerEnamel =
				isAnteriorRay &&
				maxHU >= enamelDominanceFloor &&
				firstCompPeakHU < maxHU * 0.82 &&
				peakR <= firstCompEnd + 24.0;
			if (!outerIsStrongerEnamel && peakR > firstCompEnd + 2.5 && firstCompPeakHU >= innerCandidateFloor) {
				effectivePeakR = firstCompPeakR;
				maxHU = firstCompPeakHU;
			}
			break;
		}
	}

	let peakIdx = 0;
	let bestDiff = Number.POSITIVE_INFINITY;
	for (let i = 0; i < samples.length; i++) {
		const s = samples[i];
		if (!s) continue;
		const diff = Math.abs(s.r - effectivePeakR);
		if (diff < bestDiff) {
			bestDiff = diff;
			peakIdx = i;
		}
	}

	const maxHalfCrownMm = isCrownStrength ? 4.5 : 8.5;
	let loIdx = peakIdx;
	let hiIdx = peakIdx;
	for (let i = peakIdx - 1; i >= 0; i--) {
		const s = samples[i];
		if (!s) continue;
		if (effectivePeakR - s.r > maxHalfCrownMm) break;
		if (s.hu < rayBase && effectivePeakR - s.r >= 1.0) break;
		if (s.hu >= rayThresh) loIdx = i;
	}
	for (let i = peakIdx + 1; i < samples.length; i++) {
		const s = samples[i];
		if (!s) continue;
		if (s.r - effectivePeakR > maxHalfCrownMm) break;
		if (s.hu < rayBase && s.r - effectivePeakR >= 1.0) break;
		if (s.hu >= rayThresh) hiIdx = i;
	}
	if (hiIdx > loIdx) {
		let wSum = 0;
		let wrSum = 0;
		for (let i = loIdx; i <= hiIdx; i++) {
			const s = samples[i];
			if (!s || s.hu < rayBase) continue;
			const w = Math.max(10, s.hu - rayBase * 0.6);
			wSum += w;
			wrSum += w * s.r;
		}
		if (wSum > 0) {
			return {
				radius: wrSum / wSum,
				hasBoneSignal: true,
				inFov: true,
				peakHU: maxHU,
				isLowConfidence,
				confidenceScore,
				...(lowConfidenceReason !== undefined ? { reasonRu: lowConfidenceReason } : {}),
			};
		}
	}

	const band = pickWeightedBandCenter(
		samples.map((s) => s.r),
		samples.map((s) => s.hu),
		rayThresh,
		effectivePeakR,
		0,
		5.0,
	);
	return {
		radius: band.found ? band.offset : effectivePeakR,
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
