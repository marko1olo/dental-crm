/**
 * cbctPanoramicCurvePanelMath.ts — Чистые хелперы правой панели панорамы:
 * подсчёт точек/длины дуги, честное форматирование О/У и кэшированный read-only расчёт уровней.
 */

import type { CbctVoxelVolume } from "../../cbctMprMath";
import type { DentalArchCurve } from "../../dentalCurveEngine";
import {
	computeAdaptiveTissueLevels,
	type AdaptiveTissueLevelsResult,
} from "../cbctHistogramLevels";

const UI_LEVELS_MAX_SAMPLES = 65_536;

interface CachedLevelsEntry {
	readonly length: number;
	readonly signature: number;
	readonly levels: AdaptiveTissueLevelsResult;
}

const adaptiveLevelsCache = new WeakMap<object, CachedLevelsEntry>();

export function getAdaptiveLevelsReadonly(
	volume: CbctVoxelVolume | null | undefined,
): AdaptiveTissueLevelsResult | null {
	if (!volume?.data || volume.isDisposed || volume.isProgressivePreview || volume.data.length === 0) {
		return null;
	}
	const data = volume.data;
	const len = data.length;
	const first = data[0] ?? 0;
	const mid = data[len >> 1] ?? 0;
	const last = data[len - 1] ?? 0;
	const signature = first * 31 + mid * 17 + last;
	const cached = adaptiveLevelsCache.get(data);
	if (cached && cached.length === len && cached.signature === signature) {
		return cached.levels;
	}
	const computed = computeAdaptiveTissueLevels(data, {
		dimensions: volume.dimensions,
		maxSamples: UI_LEVELS_MAX_SAMPLES,
	});
	adaptiveLevelsCache.set(data, { length: len, signature, levels: computed });
	return computed;
}

export function getArchControlPointCount(archCurve?: DentalArchCurve | null | undefined): number {
	if (!archCurve) return 0;
	if (archCurve.magneticControlPoints && archCurve.magneticControlPoints.length > 0) {
		return archCurve.magneticControlPoints.length;
	}
	return archCurve.anchors?.length ?? 0;
}

export function hasValidArchCurve(archCurve?: DentalArchCurve | null | undefined): boolean {
	if (!archCurve) return false;
	const pointCount = getArchControlPointCount(archCurve);
	const splineCount = archCurve.splinePointsMm?.length ?? 0;
	return (
		pointCount >= 2 &&
		splineCount >= 2 &&
		Number.isFinite(archCurve.totalArcLengthMm) &&
		archCurve.totalArcLengthMm > 0
	);
}

/** Honest arch summary in Russian decimal notation; never fabricates counts or length. */
export function formatArchCurveSummaryRu(archCurve?: DentalArchCurve | null | undefined): string {
	if (!archCurve || !hasValidArchCurve(archCurve)) {
		return "Дуга не построена";
	}
	const pointCount = getArchControlPointCount(archCurve);
	const lenText = archCurve.totalArcLengthMm.toFixed(1).replace(".", ",");
	return `Точек: ${pointCount}, длина ${lenText} мм`;
}

export function formatWindowLevelReadoutRu(
	windowWidth: number | undefined,
	windowLevel: number | undefined,
): string {
	if (
		windowWidth === undefined ||
		windowLevel === undefined ||
		!Number.isFinite(windowWidth) ||
		!Number.isFinite(windowLevel)
	) {
		return "О — / У —";
	}
	return `О ${Math.round(windowWidth)} / У ${Math.round(windowLevel)}`;
}

export function formatSignedMmRu(value: number): string {
	const safe = Math.abs(value) < 0.05 ? 0 : value;
	const prefix = safe > 0 ? "+" : "";
	return `${prefix}${safe.toFixed(1).replace(".", ",")} мм`;
}
