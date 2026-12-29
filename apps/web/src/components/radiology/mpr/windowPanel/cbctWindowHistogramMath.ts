/**
 * cbctWindowHistogramMath.ts — Расчёт 128–256 биновой гистограммы плотности и геометрии окна КЛКТ.
 *
 * Работает без копирования волюма и без `readFileSync` (под 4 ГБ ОЗУ / HDD):
 * - либо по разреженной выборке из `volume.data` (<= 24 000 вокселей, буфер ~512–1024 Б),
 * - либо по уже посчитанным бинам `bins` + `rangeMin`/`rangeMax`.
 * При отсутствии реальных данных возвращает `null` (0 выдуманных кривых!).
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Владислав Фисенко, Юрий Понык (разработчики программ Oraxis).
 * Source: Oraxis CT 0.4.9 core/levels.pyd (license SHA-256: af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5).
 * Full license text: research/oraxis_ct_reference/ORAXIS_MIT_LICENSE.txt
 */

import type { AdaptiveTissueLevelsResult } from "../cbctHistogramLevels";
import type { CbctVoxelVolume } from "../../cbctMprMath";

export const DEFAULT_HISTOGRAM_BIN_COUNT = 128;
export const MIN_HISTOGRAM_BIN_COUNT = 128;
export const MAX_HISTOGRAM_BIN_COUNT = 256;
export const HISTOGRAM_TARGET_SAMPLES = 24_000;
export const DEFAULT_MIN_WINDOW_WIDTH = 50;

export type HistogramDragMode = "level" | "low" | "high";

export type HistogramEmptyReason = "no_volume" | "flat_volume";

export interface HistogramTissueAxisLabel {
	readonly id: "air" | "soft" | "bone" | "teeth";
	readonly label: string;
	readonly value: number;
	readonly rawPct: number;
	readonly labelPct: number;
}

export interface CbctWindowHistogramData {
	readonly bins: readonly number[];
	readonly normalizedHeights: readonly number[];
	readonly rangeMin: number;
	readonly rangeMax: number;
	readonly maxBinCount: number;
	readonly sampleCount: number;
	readonly tissueLabels: readonly HistogramTissueAxisLabel[];
}

export type CbctWindowHistogramResult =
	| { readonly ok: true; readonly data: CbctWindowHistogramData }
	| { readonly ok: false; readonly reason: HistogramEmptyReason };

export interface BuildWindowHistogramInput {
	readonly volume?: Pick<CbctVoxelVolume, "data" | "isDisposed"> | null | undefined;
	readonly levels?: AdaptiveTissueLevelsResult | null | undefined;
	readonly bins?: readonly number[] | null | undefined;
	readonly rangeMin?: number | undefined;
	readonly rangeMax?: number | undefined;
	readonly binCount?: number | undefined;
}

function clamp(val: number, lo: number, hi: number): number {
	return Math.max(lo, Math.min(hi, val));
}

function resolveHistogramRange(
	levels: AdaptiveTissueLevelsResult | null | undefined,
	explicitMin: number | undefined,
	explicitMax: number | undefined,
): { readonly lo: number; readonly hi: number } | null {
	if (
		explicitMin !== undefined &&
		explicitMax !== undefined &&
		Number.isFinite(explicitMin) &&
		Number.isFinite(explicitMax) &&
		explicitMax > explicitMin
	) {
		return { lo: explicitMin, hi: explicitMax };
	}
	if (!levels || levels.sampleCount <= 0) return null;
	const pLo = levels.percentiles.p05;
	const pHi = levels.percentiles.p9999;
	if (Number.isFinite(pLo) && Number.isFinite(pHi) && pHi > pLo) {
		return { lo: pLo, hi: pHi };
	}
	if (Number.isFinite(levels.min) && Number.isFinite(levels.max) && levels.max > levels.min) {
		return { lo: levels.min, hi: levels.max };
	}
	return null;
}

/**
 * Computes normalized marker and label positions for the 4 anatomical zones:
 * `воздух` < `мягкие` < `кость` < `эмаль` without hardcoding HU.
 * Preserves exact `rawPct` for tick lines and nudges `labelPct` softly so labels never collide.
 */
export function computeTissueAxisLabels(
	levels: AdaptiveTissueLevelsResult | null | undefined,
	rangeMin: number,
	rangeMax: number,
): readonly HistogramTissueAxisLabel[] {
	if (!levels || !Number.isFinite(rangeMin) || !Number.isFinite(rangeMax) || rangeMax <= rangeMin) {
		return [];
	}
	const span = rangeMax - rangeMin;
	const rawDefs: ReadonlyArray<{
		readonly id: "air" | "soft" | "bone" | "teeth";
		readonly label: string;
		readonly value: number;
	}> = [
		{ id: "air", label: "воздух", value: levels.air },
		{ id: "soft", label: "мягкие", value: levels.soft },
		{ id: "bone", label: "кость", value: levels.bone },
		{ id: "teeth", label: "эмаль", value: levels.teeth },
	];

	const items: HistogramTissueAxisLabel[] = [];
	const minGapPct = 16;
	for (let i = 0; i < rawDefs.length; i++) {
		const def = rawDefs[i];
		if (!def || !Number.isFinite(def.value)) continue;
		const rawPct = clamp(((def.value - rangeMin) / span) * 100, 0, 100);
		items.push({
			id: def.id,
			label: def.label,
			value: def.value,
			rawPct,
			labelPct: clamp(rawPct, 9, 91),
		});
	}

	if (items.length <= 1) return items;

	// Forward pass: keep strictly ascending visual positions with minimum horizontal separation
	const placed = items.map((item) => ({ ...item }));
	for (let i = 1; i < placed.length; i++) {
		const prev = placed[i - 1];
		const cur = placed[i];
		if (!prev || !cur) continue;
		if (cur.labelPct < prev.labelPct + minGapPct) {
			cur.labelPct = prev.labelPct + minGapPct;
		}
	}

	// Backward pass: clamp back inside right margin [9..91] while preserving separation
	const last = placed[placed.length - 1];
	if (last && last.labelPct > 91) {
		last.labelPct = 91;
		for (let i = placed.length - 2; i >= 0; i--) {
			const next = placed[i + 1];
			const cur = placed[i];
			if (!next || !cur) continue;
			if (cur.labelPct > next.labelPct - minGapPct) {
				cur.labelPct = Math.max(9, next.labelPct - minGapPct);
			}
		}
	}

	return placed;
}

function normalizeBinsLog(rawBins: readonly number[]): {
	readonly normalized: readonly number[];
	readonly maxBinCount: number;
} {
	let maxBinCount = 0;
	for (let i = 0; i < rawBins.length; i++) {
		const c = rawBins[i] ?? 0;
		if (Number.isFinite(c) && c > maxBinCount) maxBinCount = c;
	}
	if (maxBinCount <= 0) {
		return { normalized: rawBins.map(() => 0), maxBinCount: 0 };
	}
	const denom = Math.log1p(maxBinCount);
	const normalized = rawBins.map((c) => {
		const safe = Number.isFinite(c) && c > 0 ? c : 0;
		return denom > 0 ? Math.log1p(safe) / denom : 0;
	});
	return { normalized, maxBinCount };
}

/**
 * Builds a real 128–256 bin intensity histogram directly from `volume.data` (stride-sampled,
 * zero volume copy) or from externally provided `bins`. Never fabricates synthetic curves.
 */
export function buildWindowHistogramData(input: BuildWindowHistogramInput): CbctWindowHistogramResult {
	const { volume, levels, bins: externalBins, rangeMin, rangeMax } = input;
	const targetBins = clamp(
		Math.round(input.binCount ?? DEFAULT_HISTOGRAM_BIN_COUNT),
		MIN_HISTOGRAM_BIN_COUNT,
		MAX_HISTOGRAM_BIN_COUNT,
	);

	// 1. Precomputed real bins path (e.g. from worker or tests)
	if (externalBins && externalBins.length > 0) {
		const range = resolveHistogramRange(levels, rangeMin, rangeMax);
		if (!range) return { ok: false, reason: "no_volume" };
		let total = 0;
		const cleanBins: number[] = [];
		for (let i = 0; i < externalBins.length; i++) {
			const c = externalBins[i] ?? 0;
			const safe = Number.isFinite(c) && c > 0 ? c : 0;
			cleanBins.push(safe);
			total += safe;
		}
		if (total <= 0) return { ok: false, reason: "no_volume" };
		const { normalized, maxBinCount } = normalizeBinsLog(cleanBins);
		return {
			ok: true,
			data: {
				bins: cleanBins,
				normalizedHeights: normalized,
				rangeMin: range.lo,
				rangeMax: range.hi,
				maxBinCount,
				sampleCount: total,
				tissueLabels: computeTissueAxisLabels(levels, range.lo, range.hi),
			},
		};
	}

	// 2. Stride-sampled histogram straight from `volume.data` (zero copy, 4GB RAM safe)
	if (!volume?.data || volume.isDisposed || volume.data.length === 0) {
		return { ok: false, reason: "no_volume" };
	}
	const data = volume.data;
	const stride = Math.max(1, Math.floor(data.length / HISTOGRAM_TARGET_SAMPLES));

	let sampleCount = 0;
	let minFound = Number.POSITIVE_INFINITY;
	let maxFound = Number.NEGATIVE_INFINITY;
	for (let i = 0; i < data.length; i += stride) {
		const v = data[i];
		if (v === undefined || !Number.isFinite(v)) continue;
		sampleCount += 1;
		if (v < minFound) minFound = v;
		if (v > maxFound) maxFound = v;
	}
	if (sampleCount === 0 || !Number.isFinite(minFound) || !Number.isFinite(maxFound)) {
		return { ok: false, reason: "no_volume" };
	}
	if (minFound >= maxFound) {
		return { ok: false, reason: "flat_volume" };
	}

	const resolvedRange = resolveHistogramRange(levels, rangeMin, rangeMax) ?? { lo: minFound, hi: maxFound };
	if (resolvedRange.hi <= resolvedRange.lo) {
		return { ok: false, reason: "flat_volume" };
	}

	const lo = resolvedRange.lo;
	const span = resolvedRange.hi - lo;
	const counts = new Float64Array(targetBins);
	for (let i = 0; i < data.length; i += stride) {
		const v = data[i];
		if (v === undefined || !Number.isFinite(v)) continue;
		const norm = (v - lo) / span;
		if (norm < 0 || norm > 1) continue;
		const idx = Math.min(targetBins - 1, Math.floor(norm * (targetBins - 1)));
		counts[idx] = (counts[idx] ?? 0) + 1;
	}

	const rawBins = Array.from(counts);
	const { normalized, maxBinCount } = normalizeBinsLog(rawBins);
	if (maxBinCount <= 0) {
		return { ok: false, reason: "no_volume" };
	}

	return {
		ok: true,
		data: {
			bins: rawBins,
			normalizedHeights: normalized,
			rangeMin: resolvedRange.lo,
			rangeMax: resolvedRange.hi,
			maxBinCount,
			sampleCount,
			tissueLabels: computeTissueAxisLabels(levels, resolvedRange.lo, resolvedRange.hi),
		},
	};
}

export interface WindowBandGeometry {
	readonly lowHu: number;
	readonly highHu: number;
	readonly leftPct: number;
	readonly rightPct: number;
	readonly widthPct: number;
	readonly centerPct: number;
}

export function computeWindowBandPct(
	windowWidth: number,
	windowLevel: number,
	rangeMin: number,
	rangeMax: number,
): WindowBandGeometry {
	const safeW = Number.isFinite(windowWidth) ? Math.max(1, windowWidth) : 1;
	const safeL = Number.isFinite(windowLevel) ? windowLevel : 0;
	const lowHu = safeL - safeW * 0.5;
	const highHu = safeL + safeW * 0.5;
	if (!Number.isFinite(rangeMin) || !Number.isFinite(rangeMax) || rangeMax <= rangeMin) {
		return { lowHu, highHu, leftPct: 0, rightPct: 100, widthPct: 100, centerPct: 50 };
	}
	const span = rangeMax - rangeMin;
	const leftPct = clamp(((lowHu - rangeMin) / span) * 100, 0, 100);
	const rightPct = clamp(((highHu - rangeMin) / span) * 100, 0, 100);
	return {
		lowHu,
		highHu,
		leftPct,
		rightPct,
		widthPct: Math.max(0, rightPct - leftPct),
		centerPct: clamp(((safeL - rangeMin) / span) * 100, 0, 100),
	};
}

/**
 * Applies a normalized horizontal drag delta (`deltaRatio` in `[-1..+1]` of histogram width)
 * to either the window center (`level`) or one of its edges (`low` / `high`) without inverting edges.
 */
export function applyHistogramDragDelta(params: {
	readonly mode: HistogramDragMode;
	readonly startWidth: number;
	readonly startLevel: number;
	readonly deltaRatio: number;
	readonly rangeMin: number;
	readonly rangeMax: number;
	readonly minWidth?: number | undefined;
}): { readonly windowWidth: number; readonly windowLevel: number } {
	const { mode, startWidth, startLevel, deltaRatio, rangeMin, rangeMax } = params;
	const span = Math.max(1, rangeMax - rangeMin);
	const minWidth = Math.max(1, Math.min(span, params.minWidth ?? DEFAULT_MIN_WINDOW_WIDTH));
	const safeDelta = Number.isFinite(deltaRatio) ? deltaRatio * span : 0;
	const safeStartW = Number.isFinite(startWidth) ? Math.max(minWidth, startWidth) : minWidth;
	const safeStartL = Number.isFinite(startLevel) ? startLevel : rangeMin + span * 0.5;

	if (mode === "level") {
		const nextLevel = clamp(safeStartL + safeDelta, rangeMin, rangeMax);
		return {
			windowWidth: Math.round(safeStartW),
			windowLevel: Math.round(nextLevel),
		};
	}

	const startLow = safeStartL - safeStartW * 0.5;
	const startHigh = safeStartL + safeStartW * 0.5;

	if (mode === "low") {
		const nextLow = clamp(startLow + safeDelta, rangeMin, startHigh - minWidth);
		const nextWidth = Math.max(minWidth, startHigh - nextLow);
		const nextLevel = (nextLow + startHigh) * 0.5;
		return {
			windowWidth: Math.round(nextWidth),
			windowLevel: Math.round(nextLevel),
		};
	}

	const nextHigh = clamp(startHigh + safeDelta, startLow + minWidth, rangeMax);
	const nextWidth = Math.max(minWidth, nextHigh - startLow);
	const nextLevel = (startLow + nextHigh) * 0.5;
	return {
		windowWidth: Math.round(nextWidth),
		windowLevel: Math.round(nextLevel),
	};
}

/**
 * Applies a discrete keyboard step (`ArrowLeft` / `ArrowRight`, `Shift` = 5x) on histogram handles.
 */
export function applyHistogramKeyboardStep(params: {
	readonly mode: HistogramDragMode;
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly direction: -1 | 1;
	readonly shiftKey: boolean;
	readonly rangeMin: number;
	readonly rangeMax: number;
	readonly minWidth?: number | undefined;
}): { readonly windowWidth: number; readonly windowLevel: number } {
	const stepRatio = params.shiftKey ? 0.05 : 0.01;
	return applyHistogramDragDelta({
		mode: params.mode,
		startWidth: params.windowWidth,
		startLevel: params.windowLevel,
		deltaRatio: params.direction * stepRatio,
		rangeMin: params.rangeMin,
		rangeMax: params.rangeMax,
		minWidth: params.minWidth,
	});
}
