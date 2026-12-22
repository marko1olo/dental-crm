/**
 * SPDX-License-Identifier: MIT | Copyright (c) 2026 Владислав Фисенко, Юрий Понык (Vladislav Fisenko, Yuri Ponyk)
 * Source: Oraxis CT 0.4.9 (installed copy, license SHA-256 af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)
 *
 * archCrownSeamDp.ts — DP crown seam finder (`find_cuts`) over a panoramic band strip.
 * Re-exports `archPanoramicStrip.ts` so callers keep a single import door.
 */

import type { Point2D, Point3D } from "../../cbctMprMath";
import {
	ARCH_DEFAULT_MAX_TOOTH_WIDTH_MM,
	ARCH_DEFAULT_MIN_SEGMENT_OCCUPANCY,
	ARCH_DEFAULT_MIN_TOOTH_SPACING_MM,
	ARCH_SEAM_COST_WEIGHTS,
	ARCH_SEAM_SMOOTH_SIGMA,
	ARCH_STIFF_PENALTY,
	smoothStripGaussian2D,
	type PanoramicBandStrip,
} from "./archPanoramicStrip";

export * from "./archPanoramicStrip";

export interface CrownSeamCut {
	readonly seamIndex: number;
	readonly seedCol: number;
	readonly arcMm: number;
	readonly pathColsByRow: Int32Array;
	readonly meanCost: number;
	readonly confidence: number;
}

export interface DetectedArchCrownSegment {
	readonly segmentIndex: number;
	readonly startCol: number;
	readonly endCol: number;
	readonly sStartMm: number;
	readonly sEndMm: number;
	readonly centerArcMm: number;
	readonly widthMdMm: number;
	readonly crownHeightMm: number;
	readonly meanIntensityNorm: number;
	readonly peakIntensityHu: number;
	readonly metalFraction: number;
	readonly leftCutConfidence: number;
	readonly rightCutConfidence: number;
	readonly centerWorldMm: Point3D;
	readonly buccalNormal: Point2D;
	readonly archTangent: Point2D;
	readonly hasLeftGap: boolean;
	readonly hasRightGap: boolean;
	readonly isMetalDominant: boolean;
}

export interface CrownSeamDetectionOptions {
	readonly minToothSpacingMm?: number | undefined;
	readonly maxToothWidthMm?: number | undefined;
	readonly minSegmentOccupancy?: number | undefined;
	readonly stiffPenalty?: number | undefined;
	readonly smoothSigma?: number | undefined;
	readonly signal?: AbortSignal | undefined;
}

export interface CrownSeamDetectionResult {
	readonly ok: true;
	readonly cuts: readonly CrownSeamCut[];
	readonly segments: readonly DetectedArchCrownSegment[];
	readonly totalArchLengthMm: number;
	readonly colProfile: Float32Array;
	readonly seamCostMap: Float32Array;
}

export type CrownSeamDetectionFailure = {
	readonly ok: false;
	readonly code: "INVALID_INPUT" | "EMPTY_STRIP" | "ABORTED";
	readonly messageRu: string;
};

/**
 * Traces one optimal slanted seam path from `seedCol` in row `0` down to row `rows - 1`
 * via dynamic programming (`_ways` / `_trace`) with diagonal stiffness `STIFF = 0.22`.
 */
function traceSingleSeamPathDp(
	costMap: Float32Array,
	cols: number,
	rows: number,
	seedCol: number,
	minBoundCol: number,
	maxBoundCol: number,
	stiffPenalty: number,
): { path: Int32Array; meanCost: number } {
	const bandMin = Math.max(0, Math.min(cols - 1, minBoundCol));
	const bandMax = Math.max(bandMin, Math.min(cols - 1, maxBoundCol));
	const bandW = bandMax - bandMin + 1;
	const dp = new Float32Array(rows * bandW);
	const back = new Int8Array(rows * bandW);

	const seedClamped = Math.max(bandMin, Math.min(bandMax, seedCol));
	for (let bi = 0; bi < bandW; bi++) {
		const c = bandMin + bi;
		const distFromSeed = Math.abs(c - seedClamped);
		dp[bi] = (costMap[c] ?? 1) + distFromSeed * stiffPenalty * 1.5;
	}

	const stepOffsets: readonly number[] = [-1, 0, 1];
	for (let r = 1; r < rows; r++) {
		const prevOff = (r - 1) * bandW;
		const curOff = r * bandW;
		const costRowOff = r * cols;
		for (let bi = 0; bi < bandW; bi++) {
			const c = bandMin + bi;
			const localCost = costMap[costRowOff + c] ?? 1;
			let bestPrev = Number.POSITIVE_INFINITY;
			let bestDelta = 0;
			for (const delta of stepOffsets) {
				const pbi = bi + delta;
				if (pbi < 0 || pbi >= bandW) continue;
				const stepCost = delta === 0 ? 0 : stiffPenalty;
				const cand = (dp[prevOff + pbi] ?? Number.POSITIVE_INFINITY) + stepCost;
				if (cand < bestPrev) {
					bestPrev = cand;
					bestDelta = delta;
				}
			}
			dp[curOff + bi] = bestPrev + localCost;
			back[curOff + bi] = bestDelta;
		}
	}

	const lastOff = (rows - 1) * bandW;
	let bestEndBi = 0;
	let bestTotal = Number.POSITIVE_INFINITY;
	for (let bi = 0; bi < bandW; bi++) {
		const val = dp[lastOff + bi] ?? Number.POSITIVE_INFINITY;
		if (val < bestTotal) {
			bestTotal = val;
			bestEndBi = bi;
		}
	}

	const path = new Int32Array(rows);
	let curBi = bestEndBi;
	let sumLocal = 0;
	for (let r = rows - 1; r >= 0; r--) {
		const c = bandMin + curBi;
		path[r] = c;
		sumLocal += costMap[r * cols + c] ?? 0;
		if (r > 0) {
			const delta = back[r * bandW + curBi] ?? 0;
			curBi = Math.max(0, Math.min(bandW - 1, curBi + delta));
		}
	}

	return {
		path,
		meanCost: sumLocal / Math.max(1, rows),
	};
}

/**
 * Finds interproximal crown cuts and dental-arch tooth segments on a panoramic band strip
 * using Oraxis `find_cuts` gradients, dynamic programming minimum-cost seams, and metal-edge awareness.
 */
export function findCrownSeamCutsDp(
	strip: PanoramicBandStrip | null | undefined,
	options?: CrownSeamDetectionOptions | undefined,
): CrownSeamDetectionResult | CrownSeamDetectionFailure {
	if (options?.signal?.aborted) {
		return { ok: false, code: "ABORTED", messageRu: "Поиск контактов между зубами остановлен." };
	}
	if (!strip || strip.cols < 4 || strip.rows < 4 || strip.samples.length < 4) {
		return {
			ok: false,
			code: "INVALID_INPUT",
			messageRu: "Недостаточно данных развёртки дуги для поиска границ зубов.",
		};
	}

	const { cols, rows, colStepMm, rowStepMm, cutMaxRows, samples, rawMaxHu, metalFraction } = strip;
	const smoothSigma =
		options?.smoothSigma !== undefined && Number.isFinite(options.smoothSigma) && options.smoothSigma >= 0
			? options.smoothSigma
			: ARCH_SEAM_SMOOTH_SIGMA;
	const smoothed =
		Math.abs(smoothSigma - ARCH_SEAM_SMOOTH_SIGMA) < 1e-3
			? strip.smoothedNorm
			: smoothStripGaussian2D(strip.smoothedNorm, cols, rows, smoothSigma);

	const stiffPenalty =
		options?.stiffPenalty !== undefined && Number.isFinite(options.stiffPenalty) && options.stiffPenalty >= 0
			? options.stiffPenalty
			: ARCH_STIFF_PENALTY;
	const minToothSpacingMm =
		options?.minToothSpacingMm !== undefined &&
		Number.isFinite(options.minToothSpacingMm) &&
		options.minToothSpacingMm >= 2.0
			? options.minToothSpacingMm
			: ARCH_DEFAULT_MIN_TOOTH_SPACING_MM;
	const maxToothWidthMm =
		options?.maxToothWidthMm !== undefined &&
		Number.isFinite(options.maxToothWidthMm) &&
		options.maxToothWidthMm >= 6.0
			? options.maxToothWidthMm
			: ARCH_DEFAULT_MAX_TOOTH_WIDTH_MM;
	const minOccupancy =
		options?.minSegmentOccupancy !== undefined &&
		Number.isFinite(options.minSegmentOccupancy) &&
		options.minSegmentOccupancy >= 0
			? options.minSegmentOccupancy
			: ARCH_DEFAULT_MIN_SEGMENT_OCCUPANCY;

	const seamCostMap = new Float32Array(cols * rows);
	let globalPeak = 0;
	for (let r = 0; r < cutMaxRows; r++) {
		const rOff = r * cols;
		for (let c = 0; c < cols; c++) {
			const v = smoothed[rOff + c] ?? 0;
			if (v > globalPeak) globalPeak = v;
		}
	}
	if (globalPeak < 0.08) {
		return {
			ok: false,
			code: "EMPTY_STRIP",
			messageRu: "На выбранной дуге не найдено плотных коронок зубов.",
		};
	}

	for (let r = 0; r < rows; r++) {
		const rOff = r * cols;
		for (let c = 0; c < cols; c++) {
			const v = smoothed[rOff + c] ?? 0;
			const vLeft = smoothed[rOff + Math.max(0, c - 1)] ?? v;
			const vRight = smoothed[rOff + Math.min(cols - 1, c + 1)] ?? v;
			const mCur = metalFraction[rOff + c] ?? 0;
			const mLeft = metalFraction[rOff + Math.max(0, c - 1)] ?? mCur;
			const mRight = metalFraction[rOff + Math.min(cols - 1, c + 1)] ?? mCur;
			const valleyCurvature = Math.max(0, (vLeft + vRight) * 0.5 - v);
			const metalEdge = Math.min(1, Math.abs(mRight - mLeft) * 1.5);
			const metalInteriorPenalty = mCur > 0.35 && metalEdge < 0.15 ? 0.55 : 0;
			const cost =
				ARCH_SEAM_COST_WEIGHTS.valley * (v / Math.max(0.5, globalPeak)) +
				ARCH_SEAM_COST_WEIGHTS.gradient * Math.max(0, 0.5 - valleyCurvature * 2.5) +
				ARCH_SEAM_COST_WEIGHTS.metalEdge * (1 - metalEdge) +
				metalInteriorPenalty;
			seamCostMap[rOff + c] = Math.max(0, cost);
		}
	}

	if (options?.signal?.aborted) {
		return { ok: false, code: "ABORTED", messageRu: "Поиск контактов между зубами остановлен." };
	}

	// Blend mean and top-quartile crown projection so upright and tilted (>=50°) teeth remain visible
	const colProfile = new Float32Array(cols);
	const colCost = new Float32Array(cols);
	const colScratch = new Float32Array(cutMaxRows);
	const normBase = Math.max(-200, strip.minToothHuUsed - 600);
	const boneFloorNorm = Math.max(
		0.1,
		(strip.minToothHuUsed - normBase) / Math.max(250, (strip.dentineByRow[0] ?? strip.dentineHuUsed) - normBase),
	);
	const topK = Math.max(2, Math.min(cutMaxRows, Math.ceil(cutMaxRows * 0.2)));
	for (let c = 0; c < cols; c++) {
		let sumVal = 0;
		let sumCost = 0;
		for (let r = 0; r < cutMaxRows; r++) {
			const val = smoothed[r * cols + c] ?? 0;
			const clipped = val >= boneFloorNorm * 0.88 ? val : val * 0.25;
			colScratch[r] = clipped;
			sumVal += clipped;
			sumCost += seamCostMap[r * cols + c] ?? 0;
		}
		colScratch.sort();
		let topSum = 0;
		for (let k = cutMaxRows - topK; k < cutMaxRows; k++) {
			topSum += colScratch[k] ?? 0;
		}
		colProfile[c] = (sumVal / cutMaxRows) * 0.35 + (topSum / topK) * 0.65;
		colCost[c] = sumCost / cutMaxRows;
	}

	const profilePeak = colProfile.reduce((m, v) => (v > m ? v : m), 0);
	const occupancyFloor = Math.max(minOccupancy, profilePeak * 0.28, boneFloorNorm * 0.72);
	const rawRuns: Array<{ startCol: number; endCol: number }> = [];
	let runStart = -1;
	for (let c = 0; c < cols; c++) {
		const isTooth = (colProfile[c] ?? 0) >= occupancyFloor;
		if (isTooth && runStart === -1) {
			runStart = c;
		} else if (!isTooth && runStart !== -1) {
			if ((c - 1 - runStart) * colStepMm >= 1.6) rawRuns.push({ startCol: runStart, endCol: c - 1 });
			runStart = -1;
		}
	}
	if (runStart !== -1 && (cols - 1 - runStart) * colStepMm >= 1.6) {
		rawRuns.push({ startCol: runStart, endCol: cols - 1 });
	}

	const runs: Array<{ startCol: number; endCol: number }> = [];
	for (const run of rawRuns) {
		const prev = runs[runs.length - 1];
		if (prev && (run.startCol - prev.endCol) * colStepMm < 1.2) {
			runs[runs.length - 1] = { startCol: prev.startCol, endCol: run.endCol };
		} else {
			runs.push({ ...run });
		}
	}

	const minSpacingCols = Math.max(2, Math.round(minToothSpacingMm / Math.max(0.1, colStepMm)));
	const maxDriftCols = Math.max(2, Math.round(2.4 / Math.max(0.1, colStepMm)));
	const cuts: CrownSeamCut[] = [];
	const segments: DetectedArchCrownSegment[] = [];

	const makeSegment = (
		sCol: number,
		eCol: number,
		leftConf: number,
		rightConf: number,
		hasLeftGap: boolean,
		hasRightGap: boolean,
	): DetectedArchCrownSegment | null => {
		if (eCol <= sCol) return null;
		const widthMdMm = (eCol - sCol + 1) * colStepMm;
		if (widthMdMm < 2.2) return null;
		const midCol = Math.round((sCol + eCol) * 0.5);
		const midSample = samples[Math.max(0, Math.min(cols - 1, midCol))];
		if (!midSample) return null;

		let sumNorm = 0;
		let peakHu = -1024;
		let metalCells = 0;
		let activeRowsMin = rows;
		let activeRowsMax = -1;
		let totalSamples = 0;
		for (let c = sCol; c <= eCol; c++) {
			for (let r = 0; r < rows; r++) {
				const idx = r * cols + c;
				sumNorm += smoothed[idx] ?? 0;
				const hu = rawMaxHu[idx] ?? -1024;
				if (hu > peakHu) peakHu = hu;
				if ((metalFraction[idx] ?? 0) > 0.25) metalCells++;
				if (hu >= strip.minToothHuUsed) {
					if (r < activeRowsMin) activeRowsMin = r;
					if (r > activeRowsMax) activeRowsMax = r;
				}
				totalSamples++;
			}
		}

		const crownHeightMm = activeRowsMax >= activeRowsMin ? (activeRowsMax - activeRowsMin + 1) * rowStepMm : 0;
		const normalOff = strip.peakNormalOffsetMmByCol[midCol] ?? 0;
		const centerZ = strip.peakZMmByCol[midCol] ?? strip.zStartMm;
		const segMetalFraction = totalSamples > 0 ? metalCells / totalSamples : 0;
		const isMetalDominant = segMetalFraction >= 0.25 || peakHu >= strip.metalThresholdHuUsed;

		return {
			segmentIndex: segments.length,
			startCol: sCol,
			endCol: eCol,
			sStartMm: samples[sCol]?.sMm ?? sCol * colStepMm,
			sEndMm: samples[eCol]?.sMm ?? eCol * colStepMm,
			centerArcMm: midSample.sMm,
			widthMdMm,
			crownHeightMm,
			meanIntensityNorm: totalSamples > 0 ? sumNorm / totalSamples : 0,
			peakIntensityHu: peakHu === -1024 ? 0 : peakHu,
			metalFraction: segMetalFraction,
			leftCutConfidence: leftConf,
			rightCutConfidence: rightConf,
			centerWorldMm: {
				x: midSample.x + midSample.nx * normalOff,
				y: midSample.y + midSample.ny * normalOff,
				z: centerZ,
			},
			buccalNormal: { x: midSample.nx, y: midSample.ny },
			archTangent: { x: midSample.tx, y: midSample.ty },
			hasLeftGap,
			hasRightGap,
			isMetalDominant,
		};
	};

	for (let rIdx = 0; rIdx < runs.length; rIdx++) {
		if (options?.signal?.aborted) {
			return { ok: false, code: "ABORTED", messageRu: "Поиск контактов между зубами остановлен." };
		}
		const run = runs[rIdx];
		if (!run) continue;
		const prevRun = rIdx > 0 ? (runs[rIdx - 1] ?? null) : null;
		const nextRun = rIdx + 1 < runs.length ? (runs[rIdx + 1] ?? null) : null;
		const hasLeftGap = prevRun !== null ? (run.startCol - prevRun.endCol) * colStepMm >= 2.2 : false;
		const hasRightGap = nextRun !== null ? (nextRun.startCol - run.endCol) * colStepMm >= 2.2 : false;

		if ((run.endCol - run.startCol + 1) * colStepMm <= minToothSpacingMm * 1.45) {
			const seg = makeSegment(run.startCol, run.endCol, 0.9, 0.9, hasLeftGap, hasRightGap);
			if (seg) segments.push(seg);
			continue;
		}

		const candidates: Array<{ col: number; score: number }> = [];
		for (let c = run.startCol + minSpacingCols; c <= run.endCol - minSpacingCols; c++) {
			const prof = colProfile[c] ?? 0;
			const isDip = prof <= (colProfile[c - 1] ?? prof) + 1e-4 && prof <= (colProfile[c + 1] ?? prof) + 1e-4;
			const leftMax = Math.max(
				colProfile[Math.max(run.startCol, c - Math.floor(minSpacingCols * 0.8))] ?? 0,
				colProfile[Math.max(run.startCol, c - Math.floor(minSpacingCols * 0.4))] ?? 0,
			);
			const rightMax = Math.max(
				colProfile[Math.min(run.endCol, c + Math.floor(minSpacingCols * 0.8))] ?? 0,
				colProfile[Math.min(run.endCol, c + Math.floor(minSpacingCols * 0.4))] ?? 0,
			);
			const prominence = Math.min(leftMax, rightMax) - prof;
			let metalDiffSum = 0;
			for (let r = 0; r < cutMaxRows; r++) {
				metalDiffSum += Math.abs(
					(metalFraction[r * cols + Math.min(cols - 1, c + 1)] ?? 0) -
						(metalFraction[r * cols + Math.max(0, c - 1)] ?? 0),
				);
			}
			const meanMetalEdge = metalDiffSum / cutMaxRows;
			if ((isDip && prominence >= 0.04) || meanMetalEdge >= 0.25) {
				candidates.push({ col: c, score: prominence * 2.5 + meanMetalEdge * 1.4 - (colCost[c] ?? 0) * 0.35 });
			}
		}

		candidates.sort((a, b) => b.score - a.score);
		const pickedSeedCols: number[] = [];
		for (const cand of candidates) {
			if (pickedSeedCols.every((existing) => Math.abs(existing - cand.col) >= minSpacingCols)) {
				pickedSeedCols.push(cand.col);
			}
		}
		pickedSeedCols.sort((a, b) => a - b);

		const anchors = [run.startCol, ...pickedSeedCols, run.endCol];
		const expandedSeedCols: number[] = [];
		for (let i = 0; i < anchors.length - 1; i++) {
			const a = anchors[i] ?? run.startCol;
			const b = anchors[i + 1] ?? run.endCol;
			if (i > 0) expandedSeedCols.push(a);
			const spanMm = (b - a + 1) * colStepMm;
			if (spanMm > maxToothWidthMm) {
				const pieces = Math.max(2, Math.ceil(spanMm / 9.5));
				for (let p = 1; p < pieces; p++) {
					const approx = Math.round(a + ((b - a) * p) / pieces);
					let bestCol = approx;
					let bestCost = colCost[approx] ?? Number.POSITIVE_INFINITY;
					for (let dc = -2; dc <= 2; dc++) {
						const cc = Math.max(a + 1, Math.min(b - 1, approx + dc));
						const cVal = colCost[cc] ?? Number.POSITIVE_INFINITY;
						if (cVal < bestCost) {
							bestCost = cVal;
							bestCol = cc;
						}
					}
					expandedSeedCols.push(bestCol);
				}
			}
		}
		expandedSeedCols.sort((a, b) => a - b);

		const runCuts: CrownSeamCut[] = [];
		for (const seedCol of expandedSeedCols) {
			const { path, meanCost } = traceSingleSeamPathDp(
				seamCostMap,
				cols,
				rows,
				seedCol,
				Math.max(run.startCol + 1, seedCol - maxDriftCols),
				Math.min(run.endCol - 1, seedCol + maxDriftCols),
				stiffPenalty,
			);
			const crownCol = path[0] ?? seedCol;
			const confidence = Math.max(0.25, Math.min(0.98, 1.0 - meanCost * 0.65));
			const cut: CrownSeamCut = {
				seamIndex: cuts.length,
				seedCol,
				arcMm: samples[crownCol]?.sMm ?? crownCol * colStepMm,
				pathColsByRow: path,
				meanCost,
				confidence,
			};
			cuts.push(cut);
			runCuts.push(cut);
		}

		const midRow = Math.max(0, Math.min(rows - 1, Math.floor(cutMaxRows * 0.5)));
		let segStart = run.startCol;
		let prevCutConf = 0.9;
		for (let i = 0; i < runCuts.length; i++) {
			const cut = runCuts[i];
			if (!cut) continue;
			const cutCol = cut.pathColsByRow[midRow] ?? cut.seedCol;
			const seg = makeSegment(segStart, Math.max(segStart, cutCol - 1), prevCutConf, cut.confidence, i === 0 ? hasLeftGap : false, false);
			if (seg) segments.push(seg);
			segStart = Math.min(run.endCol, cutCol + 1);
			prevCutConf = cut.confidence;
		}
		const lastSeg = makeSegment(segStart, run.endCol, prevCutConf, 0.9, runCuts.length === 0 ? hasLeftGap : false, hasRightGap);
		if (lastSeg) segments.push(lastSeg);
	}

	return {
		ok: true,
		cuts,
		segments,
		totalArchLengthMm: samples[cols - 1]?.sMm ?? 0,
		colProfile,
		seamCostMap,
	};
}
