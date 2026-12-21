/**
 * DENTE CRM — CBCT Unilateral / Single-Arc PCA Ridge Tracer
 * Pure CT physics & geometry: separates unilateral hemi-jaws / partial sectors from bilateral U-arches
 * and traces the alveolar ridge along the bone cloud's principal axis without phantom contralateral wings.
 */

import type { Point2D } from "../cbctCaliperNerveMath";
import type { CbctHuCalibrationResult } from "../cbctAutoArchTypes";
import { sampleMipHUContinuous } from "./axialMipExtractor";
import type { JawCenterEstimate, MipSlabRef } from "./polarRayTracer";

export interface PcaAxisEstimate {
	readonly ux: number;
	readonly uy: number;
	readonly nx: number;
	readonly ny: number;
	readonly meanX: number;
	readonly meanY: number;
	readonly tMin: number;
	readonly tMax: number;
	readonly sMin: number;
	readonly sMax: number;
}

export interface SingleArcPcaAnalysis {
	readonly isSingleArc: boolean;
	readonly pcaAxis?: PcaAxisEstimate | undefined;
}

export function analyzeSingleArcPcaGeometry(
	samplesXY: ReadonlyArray<{ readonly x: number; readonly y: number; readonly w: number }>,
	fovSpanX: number,
	leftW: number,
	rightW: number,
	meanX: number,
	meanY: number,
): SingleArcPcaAnalysis {
	if (samplesXY.length < 12) {
		return { isSingleArc: false };
	}

	let sumW = 0;
	let cxx = 0;
	let cyy = 0;
	let cxy = 0;
	for (const p of samplesXY) {
		const dx = p.x - meanX;
		const dy = p.y - meanY;
		sumW += p.w;
		cxx += p.w * dx * dx;
		cyy += p.w * dy * dy;
		cxy += p.w * dx * dy;
	}
	if (sumW <= 0) {
		return { isSingleArc: false };
	}
	cxx /= sumW;
	cyy /= sumW;
	cxy /= sumW;

	const ang = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
	let ux = Math.cos(ang);
	let uy = Math.sin(ang);
	if (Math.abs(ux) >= 0.2 ? ux < 0 : uy < 0) {
		ux = -ux;
		uy = -uy;
	}
	const nx = -uy;
	const ny = ux;

	const projected = samplesXY.map((p) => ({
		t: (p.x - meanX) * ux + (p.y - meanY) * uy,
		s: (p.x - meanX) * nx + (p.y - meanY) * ny,
		w: p.w,
	}));

	const sortedT = projected.map((p) => p.t).sort((a, b) => a - b);
	const sortedS = projected.map((p) => p.s).sort((a, b) => a - b);
	const tMin = sortedT[Math.floor(sortedT.length * 0.02)] ?? sortedT[0] ?? -25;
	const tMax = sortedT[Math.floor(sortedT.length * 0.98)] ?? sortedT[sortedT.length - 1] ?? 25;
	const sMin = sortedS[Math.floor(sortedS.length * 0.01)] ?? sortedS[0] ?? -15;
	const sMax = sortedS[Math.floor(sortedS.length * 0.99)] ?? sortedS[sortedS.length - 1] ?? 15;
	if (tMax - tMin < 12) {
		return { isSingleArc: false };
	}

	const bins = 10;
	let sqErr = 0;
	let binW = 0;
	let bimodalBins = 0;
	for (let b = 0; b < bins; b++) {
		const lo = tMin + (b / bins) * (tMax - tMin);
		const hi = tMin + ((b + 1) / bins) * (tMax - tMin);
		const sub = projected.filter((p) => p.t >= lo && p.t <= hi).sort((a, b2) => a.s - b2.s);
		if (sub.length < 3) continue;
		const medS = sub[Math.floor(sub.length * 0.5)]?.s ?? 0;
		const p10 = sub[Math.floor(sub.length * 0.1)]?.s ?? medS;
		const p90 = sub[Math.floor(sub.length * 0.9)]?.s ?? medS;
		const negSide = sub.filter((p) => p.s < medS - 12).length;
		const posSide = sub.filter((p) => p.s > medS + 12).length;
		if (negSide >= 2 && posSide >= 2 && p90 - p10 >= 28) {
			bimodalBins++;
		}
		for (const p of sub) {
			const ds = p.s - medS;
			sqErr += p.w * ds * ds;
			binW += p.w;
		}
	}

	const rmsPerp = Math.sqrt(sqErr / (binW || 1));
	const totalLat = leftW + rightW;
	const unilateralRatio = totalLat > 0 ? Math.max(leftW, rightW) / totalLat : 0;
	const isSingleArc = rmsPerp <= 9.0 && bimodalBins <= 2 && (fovSpanX <= 65 || unilateralRatio > 0.85);

	return {
		isSingleArc,
		...(isSingleArc
			? { pcaAxis: { ux, uy, nx, ny, meanX, meanY, tMin, tMax, sMin, sMax } }
			: {}),
	};
}

/** Traces `numPoints` alveolar ridge world coordinates along a unilateral jaw's PCA axis. */
export function traceSingleArcPointsMm(
	mip: MipSlabRef,
	jawCenter: JawCenterEstimate,
	numPoints: number,
	calibration?: CbctHuCalibrationResult,
): Point2D[] | null {
	const axis = jawCenter.pcaAxis;
	if (!axis || numPoints < 2) return null;

	const corticalThresh = Math.max(450, calibration?.corticalBoneThresholdHu ?? 650);
	const metalCap = Math.min(3500, Math.max(2800, calibration?.metalArtifactThresholdHu ?? 2800));
	const titaniumCoreHu = Math.max(3650, (calibration?.metalArtifactThresholdHu ?? 3200) + 600);
	const ridgeFloorHu = Math.max(240, calibration?.cancellousBoneThresholdHu ?? 320);
	const minFovSpanMm = Math.min(jawCenter.fovMaxX - jawCenter.fovMinX, jawCenter.fovMaxY - jawCenter.fovMinY);
	const marginMm = minFovSpanMm <= 50 ? 0.5 : 1.5;

	const sLo = axis.sMin - 8.0;
	const sHi = axis.sMax + 8.0;
	const rawS = new Array<number>(numPoints).fill(0);
	const hasHit = new Array<boolean>(numPoints).fill(false);

	for (let i = 0; i < numPoints; i++) {
		const t = axis.tMin + (i / (numPoints - 1)) * (axis.tMax - axis.tMin);
		const samples: Array<{ s: number; hu: number }> = [];
		let maxHU = -1000;
		let peakS = 0;
		let inFovCount = 0;

		for (let s = sLo; s <= sHi; s += 0.5) {
			let stationMax = -1000;
			let anyIn = false;
			for (const dt of [-1.0, 0, 1.0]) {
				const wx = axis.meanX + (t + dt) * axis.ux + s * axis.nx;
				const wy = axis.meanY + (t + dt) * axis.uy + s * axis.ny;
				if (
					wx < jawCenter.fovMinX ||
					wx > jawCenter.fovMaxX ||
					wy < jawCenter.fovMinY ||
					wy > jawCenter.fovMaxY
				) {
					continue;
				}
				anyIn = true;
				const rawHu = sampleMipHUContinuous(mip, wx, wy);
				const hu = rawHu >= titaniumCoreHu ? corticalThresh + 200 : Math.min(rawHu, metalCap);
				if (hu > stationMax) stationMax = hu;
			}
			if (!anyIn) continue;
			inFovCount++;
			samples.push({ s, hu: stationMax });
			if (stationMax > maxHU) {
				maxHU = stationMax;
				peakS = s;
			}
		}

		if (inFovCount < 3 || maxHU < ridgeFloorHu) continue;

		const rayThresh = Math.max(ridgeFloorHu, Math.min(1150, maxHU * 0.58));
		const rayBase = Math.max(150, rayThresh * 0.65);
		let peakIdx = 0;
		let bestDiff = Number.POSITIVE_INFINITY;
		for (let k = 0; k < samples.length; k++) {
			const diff = Math.abs((samples[k]?.s ?? 0) - peakS);
			if (diff < bestDiff) {
				bestDiff = diff;
				peakIdx = k;
			}
		}
		let sPal = samples[peakIdx]?.s ?? peakS;
		let sVest = sPal;
		for (let k = peakIdx - 1; k >= 0; k--) {
			const cur = samples[k];
			if (!cur) continue;
			if (peakS - cur.s > 9.0) break;
			if (cur.hu < rayBase && peakS - cur.s >= 1.0) break;
			if (cur.hu >= rayThresh) sPal = cur.s;
		}
		for (let k = peakIdx + 1; k < samples.length; k++) {
			const cur = samples[k];
			if (!cur) continue;
			if (cur.s - peakS > 9.0) break;
			if (cur.hu < rayBase && cur.s - peakS >= 1.0) break;
			if (cur.hu >= rayThresh) sVest = cur.s;
		}
		rawS[i] = 0.5 * (sPal + sVest);
		hasHit[i] = true;
	}

	const hits = hasHit.map((h, idx) => (h ? idx : -1)).filter((idx) => idx >= 0);
	if (hits.length < 2) return null;
	const firstHit = hits[0] ?? 0;
	const lastHit = hits[hits.length - 1] ?? numPoints - 1;
	for (let i = 0; i < numPoints; i++) {
		if (hasHit[i]) continue;
		if (i < firstHit) rawS[i] = rawS[firstHit] ?? 0;
		else if (i > lastHit) rawS[i] = rawS[lastHit] ?? 0;
		else {
			let prev = firstHit;
			let next = lastHit;
			for (const h of hits) {
				if (h < i) prev = h;
				if (h > i) {
					next = h;
					break;
				}
			}
			const frac = next > prev ? (i - prev) / (next - prev) : 0.5;
			rawS[i] = (rawS[prev] ?? 0) * (1 - frac) + (rawS[next] ?? 0) * frac;
		}
	}

	// Median filter + chord spike guard + step clamping + Gaussian smooth
	const med = rawS.map((cur, i) => {
		const prev = rawS[Math.max(0, i - 1)] ?? cur;
		const next = rawS[Math.min(numPoints - 1, i + 1)] ?? cur;
		return [prev, cur, next].sort((a, b) => a - b)[1] ?? cur;
	});
	for (let pass = 0; pass < 3; pass++) {
		for (let i = 1; i < numPoints - 1; i++) {
			const mid = 0.5 * ((med[i - 1] ?? 0) + (med[i + 1] ?? 0));
			if (Math.abs((med[i] ?? 0) - mid) > 3.0) {
				med[i] = mid;
			}
		}
	}
	for (let i = 1; i < numPoints; i++) {
		const diff = (med[i] ?? 0) - (med[i - 1] ?? 0);
		if (Math.abs(diff) > 3.0) med[i] = (med[i - 1] ?? 0) + Math.sign(diff) * 3.0;
	}
	for (let i = numPoints - 2; i >= 0; i--) {
		const diff = (med[i] ?? 0) - (med[i + 1] ?? 0);
		if (Math.abs(diff) > 3.0) med[i] = (med[i + 1] ?? 0) + Math.sign(diff) * 3.0;
	}
	const smooth = med.map((cur, i) => {
		const prev = med[Math.max(0, i - 1)] ?? cur;
		const next = med[Math.min(numPoints - 1, i + 1)] ?? cur;
		return 0.2 * prev + 0.6 * cur + 0.2 * next;
	});

	return smooth.map((sVal, i) => {
		const t = axis.tMin + (i / (numPoints - 1)) * (axis.tMax - axis.tMin);
		const wx = axis.meanX + t * axis.ux + sVal * axis.nx;
		const wy = axis.meanY + t * axis.uy + sVal * axis.ny;
		return {
			x: Number(Math.max(jawCenter.fovMinX + marginMm, Math.min(jawCenter.fovMaxX - marginMm, wx)).toFixed(2)),
			y: Number(Math.max(jawCenter.fovMinY + marginMm, Math.min(jawCenter.fovMaxY - marginMm, wy)).toFixed(2)),
		};
	});
}
