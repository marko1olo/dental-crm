/**
 * DENTE CRM — CBCT Unilateral / Single-Arc & Segmental PCA Ridge Tracer
 * Traces alveolar ridge along principal axis in head-aligned frame (never ignores headFrame),
 * fits gentle clamped Huber smoothing, and stays strictly inside physical FOV margins.
 */

import type { Point2D } from "../cbctCaliperNerveMath";
import type { CbctHuCalibrationResult } from "../cbctAutoArchTypes";
import { smoothMasked1D } from "../archSpline/cbctArchCatmullRomSpline";
import {
	headToWorldFrame,
	IDENTITY_ARCH_HEAD_FRAME,
	sampleHeadFrameBoneHu,
} from "./archOrientationAndFit";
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
	readonly hasDisconnectedIslands?: boolean | undefined;
}

/**
 * Splits a 2D weighted sample cloud into spatial connected components (cell = 3.0 mm, 8-connected).
 * On tight small FOVs (< 52 mm, e.g. 35x35x35 cropping left+right arch walls with empty tongue between),
 * isolates strictly the dominant connected dental island so PCA NEVER bridges across empty oral air.
 */
function isolateDominantIslandForSmallFov(
	samplesXY: ReadonlyArray<{ readonly x: number; readonly y: number; readonly w: number }>,
	fovSpanX: number,
): {
	readonly samples: ReadonlyArray<{ readonly x: number; readonly y: number; readonly w: number }>;
	readonly hasDisconnectedIslands: boolean;
} {
	if (fovSpanX > 52.0 || samplesXY.length < 16) {
		return { samples: samplesXY, hasDisconnectedIslands: false };
	}
	let minX = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let minY = Number.POSITIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	for (const p of samplesXY) {
		if (p.x < minX) minX = p.x;
		if (p.x > maxX) maxX = p.x;
		if (p.y < minY) minY = p.y;
		if (p.y > maxY) maxY = p.y;
	}
	const cellMm = 3.2;
	const gw = Math.max(2, Math.min(40, Math.ceil((maxX - minX) / cellMm) + 1));
	const gh = Math.max(2, Math.min(40, Math.ceil((maxY - minY) / cellMm) + 1));
	const gridW = new Float64Array(gw * gh);
	for (const p of samplesXY) {
		const gx = Math.max(0, Math.min(gw - 1, Math.floor((p.x - minX) / cellMm)));
		const gy = Math.max(0, Math.min(gh - 1, Math.floor((p.y - minY) / cellMm)));
		gridW[gy * gw + gx] = (gridW[gy * gw + gx] ?? 0) + p.w;
	}
	let maxCellW = 0;
	for (let i = 0; i < gridW.length; i++) {
		const v = gridW[i] ?? 0;
		if (v > maxCellW) maxCellW = v;
	}
	const activeThresh = maxCellW * 0.14;
	const labels = new Int32Array(gw * gh);
	const compWeights: number[] = [0];
	const compCentroidsX: number[] = [0];
	const queue = new Int32Array(gw * gh);
	let nextLabel = 0;

	for (let i = 0; i < gw * gh; i++) {
		if ((gridW[i] ?? 0) < activeThresh || (labels[i] ?? 0) !== 0) continue;
		nextLabel++;
		labels[i] = nextLabel;
		let head = 0;
		let tail = 0;
		queue[tail++] = i;
		let wSum = 0;
		let wxSum = 0;
		while (head < tail) {
			const cur = queue[head++] ?? 0;
			const cx = cur % gw;
			const cy = (cur - cx) / gw;
			const cw = gridW[cur] ?? 0;
			wSum += cw;
			wxSum += cw * (minX + (cx + 0.5) * cellMm);
			for (let dy = -1; dy <= 1; dy++) {
				const ny = cy + dy;
				if (ny < 0 || ny >= gh) continue;
				for (let dx = -1; dx <= 1; dx++) {
					if (dx === 0 && dy === 0) continue;
					const nx = cx + dx;
					if (nx < 0 || nx >= gw) continue;
					const nIdx = ny * gw + nx;
					if ((gridW[nIdx] ?? 0) >= activeThresh && (labels[nIdx] ?? 0) === 0) {
						labels[nIdx] = nextLabel;
						queue[tail++] = nIdx;
					}
				}
			}
		}
		compWeights.push(wSum);
		compCentroidsX.push(wSum > 0 ? wxSum / wSum : 0);
	}

	if (nextLabel < 2) return { samples: samplesXY, hasDisconnectedIslands: false };
	// Find top 2 components by weight
	let bestL = 1;
	let secondL = 0;
	for (let l = 1; l <= nextLabel; l++) {
		if ((compWeights[l] ?? 0) > (compWeights[bestL] ?? 0)) {
			secondL = bestL;
			bestL = l;
		} else if (l !== bestL && (secondL === 0 || (compWeights[l] ?? 0) > (compWeights[secondL] ?? 0))) {
			secondL = l;
		}
	}
	const w1 = compWeights[bestL] ?? 0;
	const w2 = secondL > 0 ? (compWeights[secondL] ?? 0) : 0;
	const sepX = secondL > 0 ? Math.abs((compCentroidsX[bestL] ?? 0) - (compCentroidsX[secondL] ?? 0)) : 0;
	// Genuine bilateral split across empty oral cavity: second island >= 22% of first AND separated >= 14 mm.
	if (w2 < w1 * 0.22 || sepX < 14.0) {
		return { samples: samplesXY, hasDisconnectedIslands: false };
	}
	const dominant = samplesXY.filter((p) => {
		const gx = Math.max(0, Math.min(gw - 1, Math.floor((p.x - minX) / cellMm)));
		const gy = Math.max(0, Math.min(gh - 1, Math.floor((p.y - minY) / cellMm)));
		return (labels[gy * gw + gx] ?? 0) === bestL;
	});
	return dominant.length >= 12
		? { samples: dominant, hasDisconnectedIslands: true }
		: { samples: samplesXY, hasDisconnectedIslands: true };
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

	const iso = isolateDominantIslandForSmallFov(samplesXY, fovSpanX);
	const activeSamples = iso.samples;
	let effMeanX = meanX;
	let effMeanY = meanY;
	if (iso.hasDisconnectedIslands && activeSamples.length > 0) {
		let sw = 0;
		let sx = 0;
		let sy = 0;
		for (const p of activeSamples) {
			sw += p.w;
			sx += p.w * p.x;
			sy += p.w * p.y;
		}
		if (sw > 0) {
			effMeanX = sx / sw;
			effMeanY = sy / sw;
		}
	}

	let sumW = 0;
	let cxx = 0;
	let cyy = 0;
	let cxy = 0;
	for (const p of activeSamples) {
		const dx = p.x - effMeanX;
		const dy = p.y - effMeanY;
		sumW += p.w;
		cxx += p.w * dx * dx;
		cyy += p.w * dy * dy;
		cxy += p.w * dx * dy;
	}
	if (sumW <= 0) return { isSingleArc: false };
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

	const projected = activeSamples.map((p) => ({
		t: (p.x - effMeanX) * ux + (p.y - effMeanY) * uy,
		s: (p.x - effMeanX) * nx + (p.y - effMeanY) * ny,
		w: p.w,
	}));

	const sortedT = projected.map((p) => p.t).sort((a, b) => a - b);
	const sortedS = projected.map((p) => p.s).sort((a, b) => a - b);
	const tMin = sortedT[Math.floor(sortedT.length * 0.03)] ?? sortedT[0] ?? -25;
	const tMax = sortedT[Math.floor(sortedT.length * 0.97)] ?? sortedT[sortedT.length - 1] ?? 25;
	const sMin = sortedS[Math.floor(sortedS.length * 0.02)] ?? sortedS[0] ?? -15;
	const sMax = sortedS[Math.floor(sortedS.length * 0.98)] ?? sortedS[sortedS.length - 1] ?? 15;
	if (tMax - tMin < 10) return { isSingleArc: false };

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
	const isSingleArc =
		rmsPerp <= 9.0 &&
		(bimodalBins <= 2 || (fovSpanX <= 62 && bimodalBins <= 3 && rmsPerp <= 8.8)) &&
		(fovSpanX <= 68 || (fovSpanX <= 76 && bimodalBins <= 1 && rmsPerp <= 8.5) || unilateralRatio > 0.85);

	return {
		isSingleArc: iso.hasDisconnectedIslands || isSingleArc,
		pcaAxis: { ux, uy, nx, ny, meanX: effMeanX, meanY: effMeanY, tMin, tMax, sMin, sMax },
		...(iso.hasDisconnectedIslands ? { hasDisconnectedIslands: true } : {}),
	};
}

/**
 * Fits a robust Huber-weighted quadratic `s(t) = c0 + c1*t + c2*t^2` to prevent high-frequency
 * curvature spikes (k > 0.25) on narrow/metal-heavy segmental & hemi-jaw scans.
 */
function fitGentleQuadratic(
	ts: readonly number[],
	ss: readonly number[],
	mask: readonly boolean[],
): { c0: number; c1: number; c2: number } | null {
	const pts: Array<{ t: number; s: number }> = [];
	for (let i = 0; i < ts.length; i++) {
		if (!mask[i]) continue;
		const t = ts[i];
		const s = ss[i];
		if (t !== undefined && s !== undefined && Number.isFinite(t) && Number.isFinite(s)) {
			pts.push({ t, s });
		}
	}
	if (pts.length < 4) return null;
	const tMean = pts.reduce((acc, p) => acc + p.t, 0) / pts.length;
	const weights = new Array<number>(pts.length).fill(1);
	let c0 = 0;
	let c1 = 0;
	let c2 = 0;
	for (let iter = 0; iter < 4; iter++) {
		let m00 = 0, m01 = 0, m02 = 0, m11 = 0, m12 = 0, m22 = 0;
		let b0 = 0, b1 = 0, b2 = 0;
		m22 += 0.01; // gentle quadratic regularization prevents sharp U-bends on short chords
		for (let i = 0; i < pts.length; i++) {
			const p = pts[i];
			const w = weights[i] ?? 1;
			if (!p) continue;
			const dt = p.t - tMean;
			const dt2 = dt * dt;
			m00 += w;
			m01 += w * dt;
			m02 += w * dt2;
			m11 += w * dt2;
			m12 += w * dt * dt2;
			m22 += w * dt2 * dt2;
			b0 += w * p.s;
			b1 += w * dt * p.s;
			b2 += w * dt2 * p.s;
		}
		const det =
			m00 * (m11 * m22 - m12 * m12) -
			m01 * (m01 * m22 - m12 * m02) +
			m02 * (m01 * m12 - m11 * m02);
		if (Math.abs(det) < 1e-6) return null;
		c0 = (b0 * (m11 * m22 - m12 * m12) - m01 * (b1 * m22 - m12 * b2) + m02 * (b1 * m12 - m11 * b2)) / det;
		c1 = (m00 * (b1 * m22 - m12 * b2) - b0 * (m01 * m22 - m12 * m02) + m02 * (m01 * b2 - b1 * m02)) / det;
		c2 = (m00 * (m11 * b2 - b1 * m12) - m01 * (m01 * b2 - b1 * m02) + b0 * (m01 * m12 - m11 * m02)) / det;
		if (!Number.isFinite(c0) || !Number.isFinite(c1) || !Number.isFinite(c2)) return null;
		// Allow physiological anterior/canine arch curvature (R ~ 16..24 mm => |c2| <= 0.056)
		// while preventing folded U-hooks on short segmental crops.
		const maxHalfSpan = Math.max(
			8,
			Math.abs((pts[0]?.t ?? tMean) - tMean),
			Math.abs((pts[pts.length - 1]?.t ?? tMean) - tMean),
		);
		const isMicroChord = Math.abs((pts[pts.length - 1]?.t ?? 20) - (pts[0]?.t ?? -20)) <= 42;
		const maxC2 = isMicroChord
			? Math.min(0.056, 1.15 / (2 * maxHalfSpan))
			: Math.min(0.042, 0.9 / (2 * maxHalfSpan));
		c2 = Math.max(-maxC2, Math.min(maxC2, c2));
		for (let i = 0; i < pts.length; i++) {
			const p = pts[i];
			if (!p) continue;
			const dt = p.t - tMean;
			const r = Math.abs(p.s - (c0 + c1 * dt + c2 * dt * dt));
			weights[i] = r <= 2.5 ? 1.0 : 2.5 / r;
		}
	}
	return { c0: c0 - c1 * tMean + c2 * tMean * tMean, c1: c1 - 2 * c2 * tMean, c2 };
}

/** Traces `numPoints` world-space ridge coordinates along a unilateral/segmental PCA axis (respecting `headFrame`). */
export function traceSingleArcPointsMm(
	mip: MipSlabRef,
	jawCenter: JawCenterEstimate,
	numPoints: number,
	calibration?: CbctHuCalibrationResult,
): Point2D[] | null {
	const axis = jawCenter.pcaAxis;
	if (!axis || numPoints < 2) return null;

	const frame = jawCenter.headFrame ?? IDENTITY_ARCH_HEAD_FRAME;
	const corticalThresh = Math.max(450, calibration?.corticalBoneThresholdHu ?? 650);
	const metalCap = Math.min(3500, Math.max(2800, calibration?.metalArtifactThresholdHu ?? 2800));
	const ridgeFloorHu = Math.max(280, calibration?.cancellousBoneThresholdHu ?? 340);
	const minFovSpanMm = Math.min(
		jawCenter.fovMaxX - jawCenter.fovMinX,
		jawCenter.fovMaxY - jawCenter.fovMinY,
	);
	const marginMm = minFovSpanMm <= 50 ? 1.5 : 2.5;

	const probeCount = Math.max(numPoints, 24);
	const sLo = axis.sMin - 6.0;
	const sHi = axis.sMax + 6.0;
	const probeT = new Array<number>(probeCount);
	const probeS = new Array<number>(probeCount).fill(0);
	const probeHit = new Array<boolean>(probeCount).fill(false);

	for (let i = 0; i < probeCount; i++) {
		const t = axis.tMin + (i / (probeCount - 1)) * (axis.tMax - axis.tMin);
		probeT[i] = t;
		const samples: Array<{ s: number; hu: number }> = [];
		let maxHU = -1000;
		let peakS = 0;
		let inFovCount = 0;

		for (let s = sLo; s <= sHi; s += 0.5) {
			let stationMax = -1000;
			let anyIn = false;
			for (const dt of [-1.0, 0, 1.0]) {
				const huPos = axis.meanX + (t + dt) * axis.ux + s * axis.nx;
				const hvPos = axis.meanY + (t + dt) * axis.uy + s * axis.ny;
				const wPt = headToWorldFrame(frame, huPos, hvPos);
				if (
					wPt.x < jawCenter.fovMinX + marginMm * 0.5 ||
					wPt.x > jawCenter.fovMaxX - marginMm * 0.5 ||
					wPt.y < jawCenter.fovMinY + marginMm * 0.5 ||
					wPt.y > jawCenter.fovMaxY - marginMm * 0.5
				) {
					continue;
				}
				anyIn = true;
				const hu = sampleHeadFrameBoneHu(mip, frame, huPos, hvPos, metalCap, corticalThresh);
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

		if (inFovCount < 3 || maxHU < Math.max(ridgeFloorHu, corticalThresh * 0.72)) continue;

		const enamelCrownFloor = Math.max(1050, (calibration?.enamelThresholdHu ?? 1600) * 0.72);
		const hasCrown = maxHU >= enamelCrownFloor;
		const rayThresh = hasCrown
			? Math.max(enamelCrownFloor * 0.85, maxHU * 0.58)
			: Math.max(ridgeFloorHu, Math.min(1150, maxHU * 0.58));
		const rayBase = hasCrown
			? Math.max(corticalThresh, rayThresh * 0.72)
			: Math.max(150, rayThresh * 0.65);
		const maxHalfCrown = hasCrown ? 4.5 : 8.5;
		let peakIdx = 0;
		let bestDiff = Number.POSITIVE_INFINITY;
		for (let k = 0; k < samples.length; k++) {
			const diff = Math.abs((samples[k]?.s ?? 0) - peakS);
			if (diff < bestDiff) {
				bestDiff = diff;
				peakIdx = k;
			}
		}
		let loK = peakIdx;
		let hiK = peakIdx;
		for (let k = peakIdx - 1; k >= 0; k--) {
			const cur = samples[k];
			if (!cur) continue;
			if (peakS - cur.s > maxHalfCrown) break;
			if (cur.hu < rayBase && peakS - cur.s >= 1.0) break;
			if (cur.hu >= rayThresh) loK = k;
		}
		for (let k = peakIdx + 1; k < samples.length; k++) {
			const cur = samples[k];
			if (!cur) continue;
			if (cur.s - peakS > maxHalfCrown) break;
			if (cur.hu < rayBase && cur.s - peakS >= 1.0) break;
			if (cur.hu >= rayThresh) hiK = k;
		}
		let wSum = 0;
		let wsSum = 0;
		for (let k = loK; k <= hiK; k++) {
			const cur = samples[k];
			if (!cur || cur.hu < rayBase) continue;
			const w = Math.max(10, cur.hu - rayBase * 0.6);
			wSum += w;
			wsSum += w * cur.s;
		}
		probeS[i] = wSum > 0 ? wsSum / wSum : peakS;
		probeHit[i] = true;
	}

	const hits = probeHit.map((h, idx) => (h ? idx : -1)).filter((idx) => idx >= 0);
	if (hits.length < 2) {
		// Never fall through to bilateral U-fit on an ultra-short/metal-heavy segment: return straight PCA chord
		const fallbackPts: Point2D[] = [];
		for (let i = 0; i < numPoints; i++) {
			const tVal = axis.tMin + (i / (numPoints - 1)) * (axis.tMax - axis.tMin);
			const wPt = headToWorldFrame(frame, axis.meanX + tVal * axis.ux, axis.meanY + tVal * axis.uy);
			fallbackPts.push({
				x: Number(Math.max(jawCenter.fovMinX + marginMm, Math.min(jawCenter.fovMaxX - marginMm, wPt.x)).toFixed(2)),
				y: Number(Math.max(jawCenter.fovMinY + marginMm, Math.min(jawCenter.fovMaxY - marginMm, wPt.y)).toFixed(2)),
			});
		}
		return fallbackPts;
	}

	const firstHitIdx = hits[0] ?? 0;
	const lastHitIdx = hits[hits.length - 1] ?? probeCount - 1;
	const trimmedT = probeT.slice(firstHitIdx, lastHitIdx + 1);
	const trimmedS = probeS.slice(firstHitIdx, lastHitIdx + 1);
	const trimmedMask = probeHit.slice(firstHitIdx, lastHitIdx + 1);
	if (trimmedT.length < 2) return null;

	// Huber quadratic fit guarantees zero high-curvature kinks even with metal crowns on narrow segments
	const quad = fitGentleQuadratic(trimmedT, trimmedS, trimmedMask);
	let smoothCurveS: number[];
	if (quad) {
		smoothCurveS = trimmedT.map((t) => quad.c0 + quad.c1 * t + quad.c2 * t * t);
	} else {
		const med = trimmedS.map((cur, i) => {
			const win: number[] = [];
			for (let k = -2; k <= 2; k++) {
				const j = Math.max(0, Math.min(trimmedS.length - 1, i + k));
				if (trimmedMask[j]) {
					const v = trimmedS[j];
					if (v !== undefined && Number.isFinite(v)) win.push(v);
				}
			}
			if (win.length === 0) return cur;
			win.sort((a, b) => a - b);
			return win[Math.floor(win.length / 2)] ?? cur;
		});
		const smooth = smoothMasked1D(med, trimmedMask, 2.2);
		smoothCurveS = smooth.map((v, i) => (Number.isFinite(v) ? v : (med[i] ?? 0)));
	}

	const result: Point2D[] = [];
	const tStart = trimmedT[0] ?? axis.tMin;
	const tEnd = trimmedT[trimmedT.length - 1] ?? axis.tMax;
	const tSpan = smoothCurveS.length - 1;
	for (let i = 0; i < numPoints; i++) {
		const fracIdx = (i / (numPoints - 1)) * tSpan;
		const lo = Math.floor(fracIdx);
		const hi = Math.min(tSpan, lo + 1);
		const frac = fracIdx - lo;
		const tVal = tStart + (i / (numPoints - 1)) * (tEnd - tStart);
		const sVal = (smoothCurveS[lo] ?? 0) * (1 - frac) + (smoothCurveS[hi] ?? 0) * frac;
		const huPos = axis.meanX + tVal * axis.ux + sVal * axis.nx;
		const hvPos = axis.meanY + tVal * axis.uy + sVal * axis.ny;
		const wPt = headToWorldFrame(frame, huPos, hvPos);
		result.push({
			x: Number(Math.max(jawCenter.fovMinX + marginMm, Math.min(jawCenter.fovMaxX - marginMm, wPt.x)).toFixed(2)),
			y: Number(Math.max(jawCenter.fovMinY + marginMm, Math.min(jawCenter.fovMaxY - marginMm, wPt.y)).toFixed(2)),
		});
	}
	return result;
}
