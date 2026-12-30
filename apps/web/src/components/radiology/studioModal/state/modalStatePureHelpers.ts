/**
 * state/modalStatePureHelpers.ts — Layer 1 pure helpers & types for CBCT Studio modal state.
 * Zero React runtime dependencies (DAG leaf).
 */

import {
	calculateSplineLength3DMm,
	interpolateNerveSpline3D,
} from "../../cbctCaliperNerveMath";
import type { Point3D } from "../../cbctMprMath";
import type { NerveCanalSide } from "../../mpr/cbctStudioTypes";

export type PanoTroughPreset = "1mm" | "6.5mm" | "12mm" | "variable" | "25mm";

const TROUGH_TOLERANCE_EPS = 1e-9;

export function resolveFixedPanoTroughPreset(
	thicknessMm: number,
): Exclude<PanoTroughPreset, "variable"> {
	if (Math.abs(thicknessMm - 1.0) <= 0.15 + TROUGH_TOLERANCE_EPS) return "1mm";
	if (Math.abs(thicknessMm - 12.0) <= 0.25 + TROUGH_TOLERANCE_EPS) return "12mm";
	if (Math.abs(thicknessMm - 25.0) <= 0.5 + TROUGH_TOLERANCE_EPS) return "25mm";
	return "6.5mm";
}

/** Avoids colliding with fixed 1/6.5/12/25 mm presets so "variable" round-trips cleanly in localStorage. */
export function resolveVariableTroughThicknessMm(optimalThicknessMm?: number | null | undefined): number {
	if (
		optimalThicknessMm === undefined ||
		optimalThicknessMm === null ||
		!Number.isFinite(optimalThicknessMm) ||
		Math.abs(optimalThicknessMm - 1.0) <= 0.15 + TROUGH_TOLERANCE_EPS ||
		Math.abs(optimalThicknessMm - 6.5) <= 0.25 + TROUGH_TOLERANCE_EPS ||
		Math.abs(optimalThicknessMm - 12.0) <= 0.25 + TROUGH_TOLERANCE_EPS ||
		Math.abs(optimalThicknessMm - 25.0) <= 0.5 + TROUGH_TOLERANCE_EPS
	) {
		return 14.0;
	}
	return optimalThicknessMm;
}

export interface DualNerveCanalsState {
	readonly activeNerveSide: NerveCanalSide;
	readonly rightNervePoints: Point3D[];
	readonly leftNervePoints: Point3D[];
}

export function createInitialDualNerveCanalsState(
	initialNervePoints?: readonly Point3D[] | undefined,
): DualNerveCanalsState {
	return {
		activeNerveSide: "right",
		rightNervePoints: initialNervePoints ? [...initialNervePoints] : [],
		leftNervePoints: [],
	};
}

export function getActiveSideNervePoints(state: DualNerveCanalsState): Point3D[] {
	return state.activeNerveSide === "right" ? state.rightNervePoints : state.leftNervePoints;
}

export function updateDualNerveCanalPoints(
	state: DualNerveCanalsState,
	action: Point3D[] | ((prev: Point3D[]) => Point3D[]),
): DualNerveCanalsState {
	const current = getActiveSideNervePoints(state);
	const resolved = typeof action === "function" ? action(current) : action;
	return state.activeNerveSide === "right"
		? { ...state, rightNervePoints: resolved }
		: { ...state, leftNervePoints: resolved };
}

export function computeDualNerveTotalLengthMm(points: readonly Point3D[]): number {
	const mutablePoints = [...points];
	const interpolated = mutablePoints.length < 2 ? mutablePoints : interpolateNerveSpline3D(mutablePoints, 12);
	return interpolated.length < 2 ? 0 : calculateSplineLength3DMm(interpolated);
}
