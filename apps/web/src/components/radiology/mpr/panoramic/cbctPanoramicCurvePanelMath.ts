/**
 * cbctPanoramicCurvePanelMath.ts — Чистые хелперы правой панели панорамы:
 * подсчёт точек/длины дуги, честное форматирование О/У и кэшированный read-only расчёт уровней.
 */

import type { CbctVoxelVolume } from "../../cbctMprMath";
import type { DentalArchCurve } from "../../dentalCurveEngine";
import {
	getCachedAdaptiveTissueLevels,
	type AdaptiveTissueLevelsResult,
} from "../cbctHistogramLevels";

export function getAdaptiveLevelsReadonly(
	volume: CbctVoxelVolume | null | undefined,
): AdaptiveTissueLevelsResult | null {
	if (!volume || volume.isProgressivePreview) {
		return null;
	}
	return getCachedAdaptiveTissueLevels(volume);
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
