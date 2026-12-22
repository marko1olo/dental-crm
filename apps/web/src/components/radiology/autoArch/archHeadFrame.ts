/**
 * DENTE CRM — CBCT Head-Frame Transforms, Bounds, Band Peak Picker & Glare-Safe Bone Sampling
 * Pure zero-DOM geometry, zero vendor/patient hardcoding, bounded allocations.
 */

import type { Point2D } from "../cbctCaliperNerveMath";
import type { AxialMIPSlab } from "../cbctAutoArchTypes";
import {
	sampleMipHUContinuous,
	sampleRawMetalMask2D,
	sampleSlabField2DContinuous,
} from "./axialMipExtractor";
import { GLARE_FACTOR } from "../mpr/cbctMetalGlareMath";

export interface ArchHeadFrame {
	readonly pivotX: number;
	readonly pivotY: number;
	readonly yawDeg: number;
	readonly cosY: number;
	readonly sinY: number;
	readonly applied: boolean;
}

export interface MipBoundsMm {
	readonly fovMinX: number;
	readonly fovMaxX: number;
	readonly fovMinY: number;
	readonly fovMaxY: number;
}

export interface ArchSampleXYW {
	readonly x: number;
	readonly y: number;
	readonly w: number;
}

export interface BandPickResult {
	readonly offset: number;
	readonly found: boolean;
	readonly peakVal: number;
}

export type ArchMipLike =
	| AxialMIPSlab
	| {
			data: Float32Array;
			width: number;
			height: number;
			originMm: Point2D;
			spacingMm: Point2D;
			rawMetalMask2D?: Uint8Array | undefined;
			metalGlare2D?: Float32Array | undefined;
	  };

export const IDENTITY_ARCH_HEAD_FRAME: ArchHeadFrame = {
	pivotX: 0,
	pivotY: 0,
	yawDeg: 0,
	cosY: 1,
	sinY: 0,
	applied: false,
};

export function clampVal(v: number, min: number, max: number): number {
	return v < min ? min : v > max ? max : v;
}

export function medianOf(values: readonly number[]): number {
	if (values.length === 0) return 0;
	const sorted = [...values].sort((a, b) => a - b);
	const m = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 1
		? (sorted[m] ?? 0)
		: ((sorted[m - 1] ?? 0) + (sorted[m] ?? 0)) * 0.5;
}

export function createArchHeadFrame(
	pivotX: number,
	pivotY: number,
	yawDeg: number,
	applied: boolean,
): ArchHeadFrame {
	if (!applied || !Number.isFinite(yawDeg) || Math.abs(yawDeg) < 0.25) {
		return { pivotX, pivotY, yawDeg: 0, cosY: 1, sinY: 0, applied: false };
	}
	const rad = (yawDeg * Math.PI) / 180;
	return { pivotX, pivotY, yawDeg, cosY: Math.cos(rad), sinY: Math.sin(rad), applied: true };
}

/** Transforms world `(wx, wy)` into yaw-aligned head frame `(u, v)`. */
export function worldToHeadFrame(frame: ArchHeadFrame, wx: number, wy: number): Point2D {
	if (!frame.applied) return { x: wx, y: wy };
	const dx = wx - frame.pivotX;
	const dy = wy - frame.pivotY;
	return {
		x: frame.pivotX + dx * frame.cosY + dy * frame.sinY,
		y: frame.pivotY - dx * frame.sinY + dy * frame.cosY,
	};
}

/** Transforms head-frame `(u, v)` back into world `(wx, wy)`. */
export function headToWorldFrame(frame: ArchHeadFrame, u: number, v: number): Point2D {
	if (!frame.applied) return { x: u, y: v };
	const du = u - frame.pivotX;
	const dv = v - frame.pivotY;
	return {
		x: frame.pivotX + du * frame.cosY - dv * frame.sinY,
		y: frame.pivotY + du * frame.sinY + dv * frame.cosY,
	};
}

export function isPointInsideMipMargin(
	bounds: MipBoundsMm,
	x: number,
	y: number,
	marginMm = 2.0,
): boolean {
	return (
		x >= bounds.fovMinX + marginMm &&
		x <= bounds.fovMaxX - marginMm &&
		y >= bounds.fovMinY + marginMm &&
		y <= bounds.fovMaxY - marginMm
	);
}

export function getMipBoundsMm(mip: {
	width: number;
	height: number;
	originMm: Point2D;
	spacingMm: Point2D;
}): MipBoundsMm {
	const sx = mip.spacingMm.x || 0.25;
	const sy = mip.spacingMm.y || 0.25;
	return {
		fovMinX: mip.originMm.x,
		fovMaxX: mip.originMm.x + Math.max(0, mip.width - 1) * sx,
		fovMinY: mip.originMm.y,
		fovMaxY: mip.originMm.y + Math.max(0, mip.height - 1) * sy,
	};
}

/**
 * Applies physical Gaussian-glare attenuation using `GLARE_FACTOR` from `cbctMetalGlareMath`
 * (SSOT, zero artificial 420 HU floor that keeps metal starburst rays masquerading as bone).
 */
export function attenuateGlareBoneHu(cappedHu: number, glare: number): number {
	if (glare <= 0.12) return cappedHu;
	const damp = clampVal(1 - (glare - 0.12) * GLARE_FACTOR, 0.22, 1.0);
	return cappedHu * damp;
}

/**
 * Samples glare-aware non-metal bone HU in head frame `(u, v)`.
 * Metal core voxels strictly return `0` (reliability = 0), and surrounding beam-hardening halos
 * are smoothly attenuated via `attenuateGlareBoneHu`.
 */
export function sampleHeadFrameBoneHu(
	mip: ArchMipLike,
	frame: ArchHeadFrame,
	u: number,
	v: number,
	metalCapHu: number,
	corticalFallbackHu: number,
): number {
	const wPt = headToWorldFrame(frame, u, v);
	const rawHu = sampleMipHUContinuous(mip, wPt.x, wPt.y);
	const rawMetal = "rawMetalMask2D" in mip ? mip.rawMetalMask2D : undefined;
	if (rawMetal && sampleRawMetalMask2D(rawMetal, mip, wPt.x, wPt.y)) {
		// In a fused bone slab (`workingBoneSlab`), metallic crown pixels carry clean root-slab bone HU beneath them.
		// Preserve root-supported restorations at normal crown density (clamped, zero 10x metal pull)
		// while rejecting floating metal artifacts over air (rawHu < boneFloor) or un-fused raw metal (> metalCapHu).
		const rootSupportFloor = Math.max(220, corticalFallbackHu * 0.45);
		if (rawHu >= rootSupportFloor && rawHu <= metalCapHu) {
			return Math.min(metalCapHu, Math.max(rawHu, corticalFallbackHu + 450));
		}
		return 0;
	}
	const capped = Math.min(rawHu, metalCapHu);
	const glareField = "metalGlare2D" in mip ? mip.metalGlare2D : undefined;
	if (glareField && capped > corticalFallbackHu * 0.65) {
		const glare = sampleSlabField2DContinuous(glareField, mip, wPt.x, wPt.y);
		if (glare > 0.12) {
			return attenuateGlareBoneHu(capped, glare);
		}
	}
	return capped;
}

/**
 * Selects ridge center along a 1D profile using peak-relative weighted centroid inside `±winMm`.
 */
export function pickWeightedBandCenter(
	offsets: readonly number[],
	values: readonly number[],
	floorValue: number,
	priorOffset = 0,
	distancePenaltyPerMm = 0.015,
	winMm = 4.5,
): BandPickResult {
	let bestScore = -1e12;
	let peakIdx = -1;
	let peakVal = -1e12;
	for (let i = 0; i < offsets.length; i++) {
		const v = values[i];
		const d = offsets[i];
		if (v === undefined || d === undefined || !Number.isFinite(v) || !Number.isFinite(d)) continue;
		if (v < floorValue) continue;
		const dist = Math.abs(d - priorOffset);
		const score = v * (1 - Math.min(0.65, distancePenaltyPerMm * dist));
		if (score > bestScore) {
			bestScore = score;
			peakIdx = i;
			peakVal = v;
		}
	}
	if (peakIdx < 0) return { offset: priorOffset, found: false, peakVal: -1000 };
	const peakOffset = offsets[peakIdx] ?? priorOffset;
	const bandFloor = Math.max(floorValue, peakVal * 0.35);
	let sumW = 0;
	let sumWD = 0;
	for (let i = 0; i < offsets.length; i++) {
		const v = values[i];
		const d = offsets[i];
		if (v === undefined || d === undefined || !Number.isFinite(v) || !Number.isFinite(d)) continue;
		if (Math.abs(d - peakOffset) > winMm) continue;
		if (v < bandFloor) continue;
		const w = Math.max(0, v - bandFloor * 0.7);
		sumW += w;
		sumWD += w * d;
	}
	return {
		offset: sumW > 0 ? sumWD / sumW : peakOffset,
		found: true,
		peakVal,
	};
}

/**
 * Connected-corridor ridge center picker: prevents jumping across a continuous
 * low-HU soft-tissue/air gap (>= `maxGapMm`, e.g. cheek/vestibule) onto distant
 * high-density structures like the ascending mandibular ramus or zygoma.
 * Selects the strongest connected bone component anchored closest to `priorOffset`,
 * and returns the medial-weighted center across that component's thickness.
 */
export function pickConnectedBandCenter(
	offsets: readonly number[],
	values: readonly number[],
	floorValue: number,
	priorOffset = 0,
	maxGapMm = 2.5,
	maxAnchorShiftMm = 6.5,
	winMm = 4.5,
): BandPickResult {
	const n = Math.min(offsets.length, values.length);
	if (n === 0) return { offset: priorOffset, found: false, peakVal: -1000 };

	const gapFloor = floorValue * 0.85;
	interface Comp {
		startIdx: number;
		endIdx: number;
		minDistToPrior: number;
		peakVal: number;
		peakOffset: number;
	}
	const comps: Comp[] = [];
	let curStart = -1;
	let lastBoneIdx = -1;
	let lastBoneD = 0;

	const flush = () => {
		if (curStart < 0 || lastBoneIdx < curStart) {
			curStart = -1;
			return;
		}
		let minDist = Number.POSITIVE_INFINITY;
		let peakV = -1e12;
		let peakD = priorOffset;
		for (let i = curStart; i <= lastBoneIdx; i++) {
			const d = offsets[i];
			const v = values[i];
			if (d === undefined || v === undefined || v < floorValue) continue;
			const dist = Math.abs(d - priorOffset);
			if (dist < minDist) minDist = dist;
			if (v > peakV) {
				peakV = v;
				peakD = d;
			}
		}
		if (Number.isFinite(minDist)) {
			comps.push({
				startIdx: curStart,
				endIdx: lastBoneIdx,
				minDistToPrior: minDist,
				peakVal: peakV,
				peakOffset: peakD,
			});
		}
		curStart = -1;
	};

	for (let i = 0; i < n; i++) {
		const d = offsets[i];
		const v = values[i];
		if (d === undefined || v === undefined || !Number.isFinite(d) || !Number.isFinite(v)) continue;
		if (v >= gapFloor) {
			if (curStart < 0) {
				curStart = i;
			} else if (d - lastBoneD > maxGapMm) {
				flush();
				curStart = i;
			}
			lastBoneIdx = i;
			lastBoneD = d;
		}
	}
	flush();

	const reachable = comps.filter((c) => c.minDistToPrior <= maxAnchorShiftMm);
	if (reachable.length === 0) {
		return { offset: priorOffset, found: false, peakVal: -1000 };
	}

	// Score favors continuous bone closest to `priorOffset` (zero jump across soft tissue to outer ramus)
	let bestComp = reachable[0];
	let bestScore = -1e12;
	for (const c of reachable) {
		const score = c.peakVal / (1 + c.minDistToPrior * 0.35);
		if (score > bestScore) {
			bestScore = score;
			bestComp = c;
		}
	}
	if (!bestComp) return { offset: priorOffset, found: false, peakVal: -1000 };

	// Center across the full medial thickness of the chosen component (fixes lingual drift on thin edentulous bone)
	const bandFloor = Math.max(floorValue, bestComp.peakVal * 0.32);
	let leftEdge = bestComp.peakOffset;
	let rightEdge = bestComp.peakOffset;
	let sumW = 0;
	let sumWD = 0;
	for (let i = bestComp.startIdx; i <= bestComp.endIdx; i++) {
		const d = offsets[i];
		const v = values[i];
		if (d === undefined || v === undefined || v < bandFloor) continue;
		if (Math.abs(d - bestComp.peakOffset) > winMm) continue;
		if (d < leftEdge) leftEdge = d;
		if (d > rightEdge) rightEdge = d;
		const w = Math.max(1, v - bandFloor * 0.7);
		sumW += w;
		sumWD += w * d;
	}
	const midEdge = 0.5 * (leftEdge + rightEdge);
	const centroid = sumW > 0 ? sumWD / sumW : bestComp.peakOffset;
	// Blend geometric medial axis (55%) with intensity centroid (45%) so thin lingual cortex never pulls off-center
	return {
		offset: 0.55 * midEdge + 0.45 * centroid,
		found: true,
		peakVal: bestComp.peakVal,
	};
}

/** Sliding median filter with outlier guard on radial ridge samples. */
export function filterMedianWindowWithOutlierGuard(
	values: readonly number[],
	validMask: readonly boolean[],
	windowSize = 9,
	maxDevMm = 6.0,
): { readonly filtered: number[]; readonly keepMask: boolean[] } {
	const n = values.length;
	const half = Math.max(1, Math.floor(windowSize / 2));
	const filtered = [...values];
	const keepMask = validMask.map(Boolean);
	for (let i = 0; i < n; i++) {
		const neighborhood: number[] = [];
		for (let k = -half; k <= half; k++) {
			const idx = clampVal(i + k, 0, n - 1);
			if (validMask[idx]) {
				const v = values[idx];
				if (v !== undefined && Number.isFinite(v)) neighborhood.push(v);
			}
		}
		if (neighborhood.length < 3) continue;
		const med = medianOf(neighborhood);
		const cur = values[i] ?? med;
		if (!validMask[i] || Math.abs(cur - med) > maxDevMm) {
			filtered[i] = med;
			keepMask[i] = false;
		}
	}
	return { filtered, keepMask };
}

/**
 * Estimates true midsagittal U coordinate from the intact anterior dental band
 * (`|v - anteriorApexV| <= 20 mm`), immune to unilateral posterior molar loss.
 */
export function estimateAnteriorMidlineU(
	samples: readonly ArchSampleXYW[],
	anteriorSignY: -1 | 1,
	anteriorApexV: number,
	fallbackU: number,
): number {
	let wSum = 0;
	let uSum = 0;
	let minU = Number.POSITIVE_INFINITY;
	let maxU = Number.NEGATIVE_INFINITY;
	for (const p of samples) {
		const dv = (anteriorApexV - p.y) * anteriorSignY;
		if (dv < -4.0 || dv > 20.0) continue;
		wSum += p.w;
		uSum += p.w * p.x;
		if (p.x < minU) minU = p.x;
		if (p.x > maxU) maxU = p.x;
	}
	if (wSum <= 0 || !Number.isFinite(minU)) return fallbackU;
	const bboxMid = 0.5 * (minU + maxU);
	const wMean = uSum / wSum;
	return 0.5 * wMean + 0.5 * bboxMid;
}
