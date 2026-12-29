/**
 * SPDX-License-Identifier: MIT | Copyright (c) 2026 Владислав Фисенко, Юрий Понык (Vladislav Fisenko, Yuri Ponyk)
 * Source: Oraxis CT 0.4.9 (installed copy, license SHA-256 af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)
 *
 * cbctToothAnthropometry.ts — SSOT Oraxis CT tooth anthropometry tables (`teethaxes.pyd` + `teethpolar.pyd`),
 * geometric segmentation QA (`teethseg.pyd::check` + `cmpteeth.LYING`), and neighbor overlap check (`inside > 0.08`).
 *
 * Zero UI dependencies, zero external deps, zero diagnostic claims (MINE-10).
 * Re-exported from `cbctToothAxisSegmentation.ts` and `archToothPolarAndRoots.ts` for full backward compatibility.
 */

import type { Point3D } from "../../cbctMprMath";

export type ToothArchKey = "upper" | "lower";

/** Expected tooth dimensions (mm) indexed by permanent tooth number 1..8 (array index 0..7). */
export const ORAXIS_TEETH_ANTHROPOMETRY_MM = {
	CROWN: {
		upper: [10.5, 9.0, 10.0, 8.5, 8.5, 7.5, 7.0, 6.5] as const,
		lower: [9.0, 9.5, 11.0, 8.5, 8.0, 7.5, 7.0, 7.0] as const,
	},
	ROOT: {
		upper: [13.0, 13.0, 17.0, 14.0, 14.0, 13.0, 12.0, 11.0] as const,
		lower: [12.5, 14.0, 16.0, 14.0, 14.5, 14.0, 13.0, 11.0] as const,
	},
	WIDE: {
		upper: [8.5, 6.5, 7.5, 7.0, 7.0, 10.0, 9.0, 8.5] as const,
		lower: [5.0, 5.5, 7.0, 7.0, 7.0, 11.0, 10.5, 10.0] as const,
	},
	DEEP: {
		upper: [7.0, 6.0, 8.0, 9.0, 9.0, 11.0, 11.0, 10.0] as const,
		lower: [6.0, 6.5, 7.5, 7.5, 8.0, 10.5, 10.0, 9.5] as const,
	},
	NECK: {
		upper: [6.5, 5.0, 5.6, 5.0, 5.0, 8.0, 7.7, 7.0] as const,
		lower: [3.6, 4.0, 5.5, 5.0, 5.2, 9.0, 8.5, 8.0] as const,
	},
	NECK_DEEP: {
		upper: [6.0, 5.2, 7.2, 8.0, 8.0, 10.0, 10.0, 9.5] as const,
		lower: [5.5, 5.8, 7.2, 6.8, 7.0, 9.0, 9.0, 9.0] as const,
	},
	WHOLE: {
		upper: [23.6, 22.5, 26.4, 21.5, 21.2, 20.1, 20.0, 17.5] as const,
		lower: [20.8, 22.1, 25.9, 22.4, 22.1, 20.9, 20.6, 18.2] as const,
	},
	ONE_ROOT: {
		upper: {
			4: [3.4, 3.6] as const,
			5: [3.4, 3.6] as const,
			6: [3.8, 4.6] as const,
			7: [3.6, 4.2] as const,
			8: [3.4, 3.8] as const,
		} satisfies Partial<Record<number, readonly [number, number]>>,
		lower: {
			6: [4.0, 6.6] as const,
			7: [3.8, 6.2] as const,
			8: [3.8, 5.6] as const,
		} satisfies Partial<Record<number, readonly [number, number]>>,
	},
	TAPER: {
		t: [0, 0.25, 0.5, 0.75, 0.9, 0.97, 1.0] as const,
		k: [1.0, 0.94, 0.83, 0.65, 0.46, 0.28, 0.08] as const,
	},
	/** DP penalty for skipping permanent tooth position 1..8 when numbering an arch. */
	MISSING: [4.0, 2.5, 4.0, 2.0, 2.5, 3.0, 3.0, 0.3] as const,
} as const;

/**
 * Oral/mesial inclination coefficients (1..8) confirmed in `teeth_arch_seg_spec.md` (`teethpolar.LEAN`).
 * Note: the upper-arch tuple is not disclosed in the static spec, so `upper` is intentionally omitted
 * instead of fabricating constants.
 */
export const ORAXIS_POLAR_LEAN = {
	lower: [0, 0, 0.04, 0.08, 0.12, 0.18, 0.25, 0.3] as const,
} as const;

/** Canonical root offset templates (MD, BL in mm) from Oraxis `teethpolar.ROOTS`. */
export const ORAXIS_ROOT_OFFSETS_MM = {
	premolar: [
		{ md: -2.0, bl: 0.0 },
		{ md: 2.0, bl: 0.0 },
	] as const,
	upperMolar: [
		{ md: 2.6, bl: 2.0 },
		{ md: -2.6, bl: 2.4 },
		{ md: -0.2, bl: -3.3 },
	] as const,
	lowerMolar: [
		{ md: -2.7, bl: 0.0 },
		{ md: 2.7, bl: 0.0 },
	] as const,
} as const;

export const TOOTH_QA_LENGTH_MIN_RATIO = 0.74;
export const TOOTH_QA_LENGTH_MAX_RATIO = 1.3;
export const TOOTH_QA_WIDTH_MIN_RATIO = 0.5;
export const TOOTH_QA_WIDTH_MAX_RATIO = 1.6;
export const TOOTH_QA_GENERAL_MIN_LENGTH_MM = 8.0;
export const TOOTH_QA_GENERAL_MAX_LENGTH_MM = 34.0;
/** Mutual voxel/vertex overlap threshold above which adjacent tooth separation is flagged (`inside > 0.08`). */
export const TOOTH_QA_OVERLAP_THRESHOLD = 0.08;
/** Oraxis CT `cmpteeth.LYING = (50.0, 1.3)`: tilt angle threshold (deg) and minimum elongation for axis tilt QA. */
export const TOOTH_QA_LYING_TILT_DEG = 50.0;
export const TOOTH_QA_LYING_MIN_ELONGATION = 1.3;

export interface FdiToothExpectedDimensions {
	readonly fdi: number;
	readonly arch: ToothArchKey;
	readonly quadrant: 1 | 2 | 3 | 4;
	readonly toothNumber: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
	readonly crownMm: number;
	readonly rootMm: number;
	readonly widthMdMm: number;
	readonly depthBlMm: number;
	readonly neckMdMm: number;
	readonly neckBlMm: number;
	readonly wholeLengthMm: number;
	readonly oneRootRangeMm: readonly [number, number] | null;
	readonly missingPenalty: number;
	readonly lowerLean: number | null;
}

function parsePermanentFdiCode(raw: number | string | null | undefined): number | null {
	if (raw === null || raw === undefined) return null;
	let code: number;
	if (typeof raw === "number") {
		if (!Number.isInteger(raw)) return null;
		code = raw;
	} else if (typeof raw === "string") {
		const match = /^\s*#?(\d{2})\s*$/.exec(raw);
		if (!match?.[1]) return null;
		code = Number.parseInt(match[1], 10);
	} else {
		return null;
	}
	const quadrant = Math.floor(code / 10);
	const toothNumber = code % 10;
	if (quadrant < 1 || quadrant > 4 || toothNumber < 1 || toothNumber > 8) {
		return null;
	}
	return code;
}

/**
 * Looks up Oraxis CT 0.4.9 MIT expected anatomical dimensions (mm) for permanent FDI teeth 11–48.
 * Returns `null` for primary teeth (51–85), non-numeric strings, or out-of-range codes.
 */
export function getFdiToothExpectedDimensions(
	fdi: number | string | null | undefined,
): FdiToothExpectedDimensions | null {
	const code = parsePermanentFdiCode(fdi);
	if (code === null) return null;
	const quadrant = Math.floor(code / 10) as 1 | 2 | 3 | 4;
	const toothNumber = (code % 10) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
	const idx = toothNumber - 1;
	const arch: ToothArchKey = quadrant === 1 || quadrant === 2 ? "upper" : "lower";

	const crownMm = ORAXIS_TEETH_ANTHROPOMETRY_MM.CROWN[arch][idx];
	const rootMm = ORAXIS_TEETH_ANTHROPOMETRY_MM.ROOT[arch][idx];
	const widthMdMm = ORAXIS_TEETH_ANTHROPOMETRY_MM.WIDE[arch][idx];
	const depthBlMm = ORAXIS_TEETH_ANTHROPOMETRY_MM.DEEP[arch][idx];
	const neckMdMm = ORAXIS_TEETH_ANTHROPOMETRY_MM.NECK[arch][idx];
	const neckBlMm = ORAXIS_TEETH_ANTHROPOMETRY_MM.NECK_DEEP[arch][idx];
	const wholeLengthMm = ORAXIS_TEETH_ANTHROPOMETRY_MM.WHOLE[arch][idx];
	const missingPenalty = ORAXIS_TEETH_ANTHROPOMETRY_MM.MISSING[idx];
	if (
		crownMm === undefined ||
		rootMm === undefined ||
		widthMdMm === undefined ||
		depthBlMm === undefined ||
		neckMdMm === undefined ||
		neckBlMm === undefined ||
		wholeLengthMm === undefined ||
		missingPenalty === undefined
	) {
		return null;
	}

	const oneRootTable: Partial<Record<number, readonly [number, number]>> =
		ORAXIS_TEETH_ANTHROPOMETRY_MM.ONE_ROOT[arch];
	const oneRootRangeMm = oneRootTable[toothNumber] ?? null;
	const lowerLean = arch === "lower" ? (ORAXIS_POLAR_LEAN.lower[idx] ?? null) : null;

	return {
		fdi: code,
		arch,
		quadrant,
		toothNumber,
		crownMm,
		rootMm,
		widthMdMm,
		depthBlMm,
		neckMdMm,
		neckBlMm,
		wholeLengthMm,
		oneRootRangeMm,
		missingPenalty,
		lowerLean,
	};
}

export type ToothQualityFlag =
	| "invalid_metrics"
	| "too_short"
	| "too_long"
	| "too_narrow"
	| "too_wide"
	| "unusual_tilt";

export interface ToothQualityCheckInput {
	readonly lengthMm: number;
	readonly widthMm: number;
	readonly thicknessMm: number;
	readonly longAxisUnit?: Point3D | null | undefined;
	readonly elongationRatio?: number | null | undefined;
	readonly tiltFromVerticalDeg?: number | null | undefined;
}

export interface ToothQualityCheckOptions {
	/** Expected occlusal/arch up-normal vector (default world +Z `{ x: 0, y: 0, z: 1 }`). */
	readonly archNormal?: Point3D | null | undefined;
	/** Alias for `archNormal` when caller supplies an explicit arch up-vector. */
	readonly expectedUpVector?: Point3D | null | undefined;
	/** Override tilt warning threshold in degrees (default `TOOTH_QA_LYING_TILT_DEG = 50.0`). */
	readonly maxTiltDeg?: number | undefined;
}

export interface ToothQualityCheckResult {
	readonly status: "ok" | "warning" | "invalid";
	readonly flags: readonly ToothQualityFlag[];
	readonly fdi: number | null;
	readonly usedExpectedDimensions: boolean;
	readonly lengthRatio: number | null;
	readonly widthRatio: number | null;
	readonly thicknessRatio: number | null;
	readonly tiltAngleDeg: number | null;
	readonly warningsRu: readonly string[];
	readonly warningRu: string | null;
}

function normalizeUnitVector(vec: Point3D | null | undefined): Point3D | null {
	if (!vec || !Number.isFinite(vec.x) || !Number.isFinite(vec.y) || !Number.isFinite(vec.z)) {
		return null;
	}
	const len = Math.hypot(vec.x, vec.y, vec.z);
	if (!Number.isFinite(len) || len < 1e-6) {
		return null;
	}
	return { x: vec.x / len, y: vec.y / len, z: vec.z / len };
}

function resolveTiltAngleDeg(
	segmented: ToothQualityCheckInput,
	options?: ToothQualityCheckOptions | undefined,
): number | null {
	const customRef = normalizeUnitVector(options?.archNormal) ?? normalizeUnitVector(options?.expectedUpVector);
	const axisUnit = normalizeUnitVector(segmented.longAxisUnit);
	if (axisUnit) {
		const ref = customRef ?? { x: 0, y: 0, z: 1 };
		const absDot = Math.max(
			0,
			Math.min(1, Math.abs(axisUnit.x * ref.x + axisUnit.y * ref.y + axisUnit.z * ref.z)),
		);
		return (Math.acos(absDot) * 180) / Math.PI;
	}
	if (
		!customRef &&
		segmented.tiltFromVerticalDeg !== null &&
		segmented.tiltFromVerticalDeg !== undefined &&
		Number.isFinite(segmented.tiltFromVerticalDeg) &&
		segmented.tiltFromVerticalDeg >= 0
	) {
		return Math.min(90, segmented.tiltFromVerticalDeg);
	}
	return null;
}

/**
 * Geometric QA check for a segmented tooth contour against Oraxis CT `teethseg.check` & `cmpteeth.LYING`:
 * - When a valid permanent FDI code (11–48) is provided: length ratio `[0.74..1.30]`, width ratio `[0.50..1.60]`.
 * - Otherwise: broad physiological tooth length bounds `[8..34 mm]`.
 * - When axis orientation is supplied (and elongation >= 1.3 or omitted): flags tilt > `50°` against `archNormal`/`expectedUpVector` (or +Z).
 * Returns calm Russian contour-review hints without diagnostic claims (MINE-10).
 */
export function checkSegmentedToothQuality(
	segmented: ToothQualityCheckInput | null | undefined,
	fdi?: number | string | null | undefined,
	options?: ToothQualityCheckOptions | undefined,
): ToothQualityCheckResult {
	const expected = getFdiToothExpectedDimensions(fdi);
	if (
		!segmented ||
		!Number.isFinite(segmented.lengthMm) ||
		segmented.lengthMm <= 0 ||
		!Number.isFinite(segmented.widthMm) ||
		segmented.widthMm < 0 ||
		!Number.isFinite(segmented.thicknessMm) ||
		segmented.thicknessMm < 0
	) {
		const messageRu = "Не удалось оценить размеры контура зуба — повторите расчёт на срезах.";
		return {
			status: "invalid",
			flags: ["invalid_metrics"],
			fdi: expected?.fdi ?? null,
			usedExpectedDimensions: expected !== null,
			lengthRatio: null,
			widthRatio: null,
			thicknessRatio: null,
			tiltAngleDeg: null,
			warningsRu: [messageRu],
			warningRu: messageRu,
		};
	}

	const flags: ToothQualityFlag[] = [];
	const warningsRu: string[] = [];
	let lengthRatio: number | null = null;
	let widthRatio: number | null = null;
	let thicknessRatio: number | null = null;

	if (expected) {
		lengthRatio = segmented.lengthMm / expected.wholeLengthMm;
		widthRatio = segmented.widthMm / expected.widthMdMm;
		thicknessRatio =
			segmented.thicknessMm > 0 ? segmented.thicknessMm / expected.depthBlMm : null;

		if (lengthRatio < TOOTH_QA_LENGTH_MIN_RATIO) {
			flags.push("too_short");
			warningsRu.push("Контур зуба короче обычного — проверьте границы коронки и верхушки корня на срезах.");
		} else if (lengthRatio > TOOTH_QA_LENGTH_MAX_RATIO) {
			flags.push("too_long");
			warningsRu.push("Контур зуба длиннее обычного — возможно, захвачена кость или соседний зуб.");
		}

		if (widthRatio < TOOTH_QA_WIDTH_MIN_RATIO) {
			flags.push("too_narrow");
			warningsRu.push("Контур зуба тоньше обычного — проверьте порог выделения на срезах.");
		} else if (widthRatio > TOOTH_QA_WIDTH_MAX_RATIO) {
			flags.push("too_wide");
			warningsRu.push("Контур зуба толще обычного — возможно, в выделение попал соседний зуб.");
		}
	} else {
		if (segmented.lengthMm < TOOTH_QA_GENERAL_MIN_LENGTH_MM) {
			flags.push("too_short");
			warningsRu.push("Контур зуба короче обычного (меньше 8 мм) — проверьте границы на срезах.");
		} else if (segmented.lengthMm > TOOTH_QA_GENERAL_MAX_LENGTH_MM) {
			flags.push("too_long");
			warningsRu.push("Контур зуба длиннее обычного (больше 34 мм) — возможно, захвачена кость или соседний зуб.");
		}
	}

	const tiltAngleDeg = resolveTiltAngleDeg(segmented, options);
	const maxTiltDeg =
		options?.maxTiltDeg !== undefined &&
		Number.isFinite(options.maxTiltDeg) &&
		options.maxTiltDeg > 0 &&
		options.maxTiltDeg < 90
			? options.maxTiltDeg
			: TOOTH_QA_LYING_TILT_DEG;
	const hasSufficientElongation =
		segmented.elongationRatio === null ||
		segmented.elongationRatio === undefined ||
		!Number.isFinite(segmented.elongationRatio) ||
		segmented.elongationRatio >= TOOTH_QA_LYING_MIN_ELONGATION;
	if (tiltAngleDeg !== null && hasSufficientElongation && tiltAngleDeg > maxTiltDeg) {
		flags.push("unusual_tilt");
		warningsRu.push("Зуб лежит необычно. Проверьте направление оси на срезах.");
	}

	return {
		status: flags.length > 0 ? "warning" : "ok",
		flags,
		fdi: expected?.fdi ?? null,
		usedExpectedDimensions: expected !== null,
		lengthRatio,
		widthRatio,
		thicknessRatio,
		tiltAngleDeg,
		warningsRu,
		warningRu: warningsRu.length > 0 ? warningsRu.join(" ") : null,
	};
}

/**
 * Computes mutual voxel overlap fraction `|A ∩ B| / min(|A|, |B|)` in `[0..1]`
 * for two segmented tooth voxel-index lists (deduplicated, NaN-safe).
 * Compare against `TOOTH_QA_OVERLAP_THRESHOLD` (`0.08`) to flag merged neighbors.
 */
export function computeToothMaskOverlapFraction(
	maskA: Int32Array | readonly number[] | null | undefined,
	maskB: Int32Array | readonly number[] | null | undefined,
): number {
	if (!maskA || !maskB || maskA.length === 0 || maskB.length === 0) {
		return 0;
	}
	const setA = new Set<number>();
	for (let i = 0; i < maskA.length; i++) {
		const idx = maskA[i];
		if (idx !== undefined && Number.isFinite(idx)) {
			setA.add(idx);
		}
	}
	if (setA.size === 0) return 0;

	const setB = new Set<number>();
	for (let i = 0; i < maskB.length; i++) {
		const idx = maskB[i];
		if (idx !== undefined && Number.isFinite(idx)) {
			setB.add(idx);
		}
	}
	if (setB.size === 0) return 0;

	const smaller = setA.size <= setB.size ? setA : setB;
	const larger = setA.size <= setB.size ? setB : setA;
	let shared = 0;
	for (const idx of smaller) {
		if (larger.has(idx)) {
			shared++;
		}
	}
	return shared / smaller.size;
}

export interface ValidateSegmentedToothGeometryOptions extends ToothQualityCheckOptions {
	/** Optional permanent FDI code (11–48) for table-based dimension checks. */
	readonly fdi?: number | string | null | undefined;
	/** Optional voxel mask of the tooth under review for overlap checks. */
	readonly voxelIndices?: Int32Array | readonly number[] | null | undefined;
	/** Optional neighboring tooth voxel masks (`inside > 0.08`). */
	readonly neighborMasks?: readonly (Int32Array | readonly number[])[] | undefined;
	/** Optional structure classification attached by caller (`natural` | `implant` | `pontic`). */
	readonly structureKind?: "natural" | "implant" | "pontic" | undefined;
}

export interface ValidateSegmentedToothGeometryResult extends ToothQualityCheckResult {
	readonly unusualTilt: boolean;
	readonly structureKind: "natural" | "implant" | "pontic";
	readonly overlapFraction: number;
	readonly overlapFlag: boolean;
}

/**
 * Combined geometric QA wrapper (`teethseg.pyd::check` + `inside > 0.08`):
 * reuses `checkSegmentedToothQuality` and `computeToothMaskOverlapFraction` without duplicating rules.
 */
export function validateSegmentedToothGeometry(
	segmented: ToothQualityCheckInput | null | undefined,
	options?: ValidateSegmentedToothGeometryOptions | undefined,
): ValidateSegmentedToothGeometryResult {
	const base = checkSegmentedToothQuality(segmented, options?.fdi, options);
	let maxOverlap = 0;
	if (options?.voxelIndices && options.neighborMasks && options.neighborMasks.length > 0) {
		for (const neighbor of options.neighborMasks) {
			const frac = computeToothMaskOverlapFraction(options.voxelIndices, neighbor);
			if (frac > maxOverlap) maxOverlap = frac;
		}
	}
	const overlapFlag = maxOverlap > TOOTH_QA_OVERLAP_THRESHOLD;
	const warningsRu = overlapFlag
		? [...base.warningsRu, "Заходит в соседний зуб."]
		: base.warningsRu;
	const status = base.status === "invalid" ? "invalid" : overlapFlag || base.flags.length > 0 ? "warning" : "ok";

	return {
		...base,
		status,
		unusualTilt: base.flags.includes("unusual_tilt"),
		structureKind: options?.structureKind ?? "natural",
		overlapFraction: maxOverlap,
		overlapFlag,
		warningsRu,
		warningRu: warningsRu.length > 0 ? warningsRu.join(" ") : null,
	};
}
