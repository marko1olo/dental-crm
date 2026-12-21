/**
 * cbctVolumeCompare.ts — Rigid 3D CBCT Registration (ICP + Huber IRLS / Point-to-Plane),
 * Field-of-View Overlap (`in_field`), compatibility checks (`checks`), and 2D Signed Distance Map
 * engine for "before / after" bone comparison.
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Владислав Фисенко, Юрий Понык (разработчики программ Oraxis)
 * Source reference: Oraxis CT 0.4.9 (`cmp3d.pyd`, `compare.pyd`, `register.pyd`, `cmpteeth.pyd`),
 * license SHA-256: `af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5`.
 * Full MIT notice with decompilation permission: `research/oraxis_ct_reference/ORAXIS_MIT_LICENSE.txt`.
 *
 * - `sampleBoneSurfacePoints`: deterministic memory-bounded bone boundary sampling (<= 4000 pts).
 * - `computeRigidRegistrationIcp`: Huber/MAD (`1.4826`) IRLS ICP using Horn's exact unit-quaternion
 *   solver (`det(R) = +1`), optional normal consistency (`dot(R*N2, N1) > 0.3`) + linearized
 *   point-to-plane 6-DoF Gauss-Newton refinement, `||Δt|| < 0.005 mm` convergence, and `AbortSignal`.
 * - `evaluateVolumeCompareChecks`: non-blocking compatibility warnings (name/sex/birth mismatch,
 *   inverted dates, duplicate series, `< 18` years skull growth, `spacing_ratio > 1.6`).
 * - `evaluateCompareOverlap`: checks physical FOV overlap & edge proximity (`in_field`).
 * - `computeSignedDistanceMapSlice`: exact 2D Euclidean SDF difference map (mm) + RMSE.
 * - `computeToothMovementDelta`: 3D crown/apex shift, tilt, and `sure: spread < 0.5 mm` confidence.
 */

import type { CbctVoxelVolume, Point3D } from "../cbctMprMath";

export const DEFAULT_COMPARE_BONE_THRESHOLD_HU = 400;
export const HARD_MAX_SURFACE_POINTS = 4000;
export const DEFAULT_ICP_MAX_ITERATIONS = 40;
export const DEFAULT_ICP_TOLERANCE_MM = 1e-3;
export const DEFAULT_ICP_TRANSLATION_CONVERGENCE_MM = 0.005;
export const DEFAULT_ICP_TRIM_FRACTION = 0.8;
export const HUBER_MAD_SCALE = 1.4826;
export const DEFAULT_HUBER_K = 1.5;
export const DEFAULT_ICP_NORMAL_MIN_DOT = 0.3;
export const MAX_COMPARE_SPACING_RATIO = 1.6;
export const GROWTH_WARNING_AGE_YEARS = 18;
export const TOOTH_MOVEMENT_SURE_SPREAD_MM = 0.5;
export const THIN_BONE_WALL_MM = 1.5;

/** Row-major 4×4 rigid transform matrix: `[m00, m01, m02, tx, m10, m11, m12, ty, m20, m21, m22, tz, 0, 0, 0, 1]`. */
export type RigidMatrix4x4 = readonly [
	number, number, number, number,
	number, number, number, number,
	number, number, number, number,
	number, number, number, number,
];

export interface IcpRegistrationOptions {
	readonly maxIterations?: number | undefined;
	readonly toleranceMm?: number | undefined;
	readonly trimFraction?: number | undefined;
	readonly maxCorrespondenceDistMm?: number | undefined;
	readonly initialTransform?: RigidMatrix4x4 | undefined;
	readonly initializeByCentroid?: boolean | undefined;
	/** Взвешивание Huber IRLS + масштаб MAD (`1.4826`) для подавления выбросов (по умолчанию `true`). */
	readonly useHuberIrls?: boolean | undefined;
	/** Безразмерный коэффициент порога Huber `huberK * (1.4826 * MAD)` (по умолчанию `1.5`). */
	readonly huberK?: number | undefined;
	/** Порог согласованности нормалей `dot(R*N2, N1) > normalMinDot` (по умолчанию `0.3`). */
	readonly normalMinDot?: number | undefined;
	/** Опциональные единичные нормали поверхности `fixedPts` (той же длины). */
	readonly fixedNormals?: readonly Point3D[] | undefined;
	/** Опциональные единичные нормали поверхности `movingPts` (той же длины). */
	readonly movingNormals?: readonly Point3D[] | undefined;
	/** Сигнал отмены для долгих вычислений на слабых ПК. */
	readonly signal?: AbortSignal | undefined;
}

export interface IcpRegistrationResult {
	readonly ok: boolean;
	readonly transform4x4: RigidMatrix4x4;
	readonly rmseMm: number;
	readonly meanErrorMm: number;
	readonly maxInlierErrorMm: number;
	readonly inlierCount: number;
	readonly iterations: number;
	readonly converged: boolean;
	readonly determinant: number;
	readonly rotationDeg: number;
	readonly translationMm: Point3D;
	readonly warningRu: string | null;
	readonly aborted?: boolean | undefined;
	readonly weightedRmseMm?: number | undefined;
}

export interface VolumeCompareMeta {
	readonly patientName?: string | null | undefined;
	readonly patientSex?: string | null | undefined;
	readonly birthDate?: string | null | undefined;
	readonly studyDate?: string | null | undefined;
	readonly seriesUid?: string | null | undefined;
	readonly spacingMm?: { readonly x: number; readonly y: number; readonly z: number } | null | undefined;
}

export type VolumeCompareCheckCode =
	| "duplicate_series"
	| "patient_name_mismatch"
	| "patient_sex_mismatch"
	| "birth_date_mismatch"
	| "study_date_inverted"
	| "patient_under_18_growth"
	| "spacing_ratio_high";

export interface VolumeCompareCheckWarning {
	readonly code: VolumeCompareCheckCode;
	readonly severity: "warn" | "info";
	readonly messageRu: string;
}

export interface CompareOverlapOptions {
	readonly boneThresholdHu?: number | undefined;
	readonly minOverlapRatio?: number | undefined;
	readonly minSharedBoneSamples?: number | undefined;
	readonly edgeMarginMm?: number | undefined;
	readonly targetCenterMm?: Point3D | undefined;
	readonly gridResolution?: number | undefined;
}

export interface CompareOverlapResult {
	readonly ok: boolean;
	readonly inField: boolean;
	readonly isNearBoundary: boolean;
	readonly overlapRatioFixed: number;
	readonly overlapRatioMoving: number;
	readonly overlapRatioMin: number;
	readonly sharedBoneSamples: number;
	readonly totalFixedSamples: number;
	readonly warningRu: string | null;
}

export interface CompareSlice2D {
	readonly width: number;
	readonly height: number;
	readonly data: Int16Array | Float32Array;
	readonly zMm?: number | undefined;
}

export interface CompareSliceSpacing2D {
	readonly x: number;
	readonly y: number;
}

export interface SignedDistanceMapOptions {
	readonly boneThresholdHu?: number | undefined;
}

export interface SignedDistanceMapSliceResult {
	readonly width: number;
	readonly height: number;
	/** Signed bone difference in mm: + gain (moving > fixed), - resorption (moving < fixed), NaN out of moving FOV. */
	readonly signedDistancesMm: Float32Array;
	readonly rmseMm: number;
	readonly meanAbsDistanceMm: number;
	readonly maxGainMm: number;
	readonly maxResorptionMm: number;
	readonly validPixelCount: number;
	readonly inFieldFraction: number;
}

export function createIdentityMatrix4x4(): RigidMatrix4x4 {
	return [
		1, 0, 0, 0,
		0, 1, 0, 0,
		0, 0, 1, 0,
		0, 0, 0, 1,
	];
}

export function applyTransformToPoint(m: RigidMatrix4x4, p: Point3D): Point3D {
	return {
		x: m[0] * p.x + m[1] * p.y + m[2] * p.z + m[3],
		y: m[4] * p.x + m[5] * p.y + m[6] * p.z + m[7],
		z: m[8] * p.x + m[9] * p.y + m[10] * p.z + m[11],
	};
}

export function multiplyRigidMatrices4x4(a: RigidMatrix4x4, b: RigidMatrix4x4): RigidMatrix4x4 {
	return [
		a[0] * b[0] + a[1] * b[4] + a[2] * b[8],
		a[0] * b[1] + a[1] * b[5] + a[2] * b[9],
		a[0] * b[2] + a[1] * b[6] + a[2] * b[10],
		a[0] * b[3] + a[1] * b[7] + a[2] * b[11] + a[3],

		a[4] * b[0] + a[5] * b[4] + a[6] * b[8],
		a[4] * b[1] + a[5] * b[5] + a[6] * b[9],
		a[4] * b[2] + a[5] * b[6] + a[6] * b[10],
		a[4] * b[3] + a[5] * b[7] + a[6] * b[11] + a[7],

		a[8] * b[0] + a[9] * b[4] + a[10] * b[8],
		a[8] * b[1] + a[9] * b[5] + a[10] * b[9],
		a[8] * b[2] + a[9] * b[6] + a[10] * b[10],
		a[8] * b[3] + a[9] * b[7] + a[10] * b[11] + a[11],

		0, 0, 0, 1,
	];
}

export function invertRigidMatrix4x4(m: RigidMatrix4x4): RigidMatrix4x4 {
	const r00 = m[0];
	const r01 = m[1];
	const r02 = m[2];
	const tx = m[3];
	const r10 = m[4];
	const r11 = m[5];
	const r12 = m[6];
	const ty = m[7];
	const r20 = m[8];
	const r21 = m[9];
	const r22 = m[10];
	const tz = m[11];

	// Inverse of rigid transform: R^T and -R^T * t
	const itx = -(r00 * tx + r10 * ty + r20 * tz);
	const ity = -(r01 * tx + r11 * ty + r21 * tz);
	const itz = -(r02 * tx + r12 * ty + r22 * tz);

	return [
		r00, r10, r20, itx,
		r01, r11, r21, ity,
		r02, r12, r22, itz,
		0, 0, 0, 1,
	];
}

export function computeRotationDeterminant(m: RigidMatrix4x4): number {
	return (
		m[0] * (m[5] * m[10] - m[6] * m[9]) -
		m[1] * (m[4] * m[10] - m[6] * m[8]) +
		m[2] * (m[4] * m[9] - m[5] * m[8])
	);
}

export function rotationAngleDegFromMatrix(m: RigidMatrix4x4): number {
	const trace = m[0] + m[5] + m[10];
	const cosTheta = Math.max(-1, Math.min(1, (trace - 1) * 0.5));
	return (Math.acos(cosTheta) * 180) / Math.PI;
}

function isValidVolume(volume: CbctVoxelVolume | null | undefined): volume is CbctVoxelVolume & { data: Int16Array } {
	if (!volume || volume.isDisposed || !(volume.data instanceof Int16Array)) {
		return false;
	}
	const { width, height, depth } = volume.dimensions;
	if (width <= 0 || height <= 0 || depth <= 0) return false;
	const expected = width * height * depth;
	if (!Number.isSafeInteger(expected) || volume.data.length < expected) return false;
	const { x: sx, y: sy, z: sz } = volume.spacingMm;
	return Number.isFinite(sx) && sx > 0 && Number.isFinite(sy) && sy > 0 && Number.isFinite(sz) && sz > 0;
}

/**
 * Deterministic, memory-bounded bone boundary sampling in physical mm (`maxPoints <= 4000`).
 */
export function sampleBoneSurfacePoints(
	volume: CbctVoxelVolume | null | undefined,
	boneThresholdHu = DEFAULT_COMPARE_BONE_THRESHOLD_HU,
	maxPoints = HARD_MAX_SURFACE_POINTS,
): Point3D[] {
	if (!isValidVolume(volume)) return [];

	const safeMax = Math.max(1, Math.min(HARD_MAX_SURFACE_POINTS, Math.floor(maxPoints)));
	const { width, height, depth } = volume.dimensions;
	const { x: sx, y: sy, z: sz } = volume.spacingMm;
	const ox = Number.isFinite(volume.originMm.x) ? volume.originMm.x : 0;
	const oy = Number.isFinite(volume.originMm.y) ? volume.originMm.y : 0;
	const oz = Number.isFinite(volume.originMm.z) ? volume.originMm.z : 0;
	const data = volume.data;
	const sliceStride = width * height;
	const totalVoxels = sliceStride * depth;

	// Adaptive deterministic stride to avoid buffering millions of candidates on 512³ volumes
	const step = Math.max(1, Math.floor(Math.cbrt(totalVoxels / 120_000)));
	const candidates: Point3D[] = [];

	for (let z = 0; z < depth; z += step) {
		const zOff = z * sliceStride;
		for (let y = 0; y < height; y += step) {
			const yOff = zOff + y * width;
			for (let x = 0; x < width; x += step) {
				const idx = yOff + x;
				const hu = data[idx] ?? -1024;
				if (hu < boneThresholdHu) continue;

				const isBoundary =
					x === 0 ||
					x === width - 1 ||
					y === 0 ||
					y === height - 1 ||
					z === 0 ||
					z === depth - 1 ||
					(data[idx - 1] ?? -1024) < boneThresholdHu ||
					(data[idx + 1] ?? -1024) < boneThresholdHu ||
					(data[idx - width] ?? -1024) < boneThresholdHu ||
					(data[idx + width] ?? -1024) < boneThresholdHu ||
					(data[idx - sliceStride] ?? -1024) < boneThresholdHu ||
					(data[idx + sliceStride] ?? -1024) < boneThresholdHu;

				if (isBoundary) {
					candidates.push({
						x: ox + x * sx,
						y: oy + y * sy,
						z: oz + z * sz,
					});
				}
			}
		}
	}

	if (candidates.length <= safeMax) {
		return candidates;
	}

	const result: Point3D[] = [];
	const ratio = candidates.length / safeMax;
	for (let i = 0; i < safeMax; i++) {
		const pick = candidates[Math.floor(i * ratio)];
		if (pick) result.push(pick);
	}
	return result;
}

// ─── Compatibility Checks (`compare.checks` port, non-blocking) ──────────────

const IGNORED_PATIENT_NAMES = new Set([
	"",
	"без имени",
	"anonymous",
	"anon",
	"unknown",
	"неизвестен",
	"неизвестно",
	"no name",
]);

interface ParsedCalendarDate {
	readonly year: number;
	readonly month: number;
	readonly day: number;
}

function normalizePatientName(raw: string | null | undefined): string {
	if (!raw) return "";
	return raw
		.trim()
		.toLowerCase()
		.replace(/\^+/g, " ")
		.replace(/\s+/g, " ");
}

function normalizePatientSex(raw: string | null | undefined): "M" | "F" | null {
	if (!raw) return null;
	const token = raw.trim().toUpperCase();
	if (token === "M" || token === "М" || token === "MALE") return "M";
	if (token === "F" || token === "Ж" || token === "FEMALE") return "F";
	return null;
}

function parseCalendarDate(raw: string | null | undefined): ParsedCalendarDate | null {
	if (!raw) return null;
	const trimmed = raw.trim();
	const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(trimmed);
	const separated = compact ? null : /^(\d{4})[-./](\d{2})[-./](\d{2})(?:$|[T\s])/.exec(trimmed);
	const match = compact ?? separated;
	if (!match) return null;
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
	if (year < 1850 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return null;
	const check = new Date(Date.UTC(year, month - 1, day));
	if (
		check.getUTCFullYear() !== year ||
		check.getUTCMonth() !== month - 1 ||
		check.getUTCDate() !== day
	) {
		return null;
	}
	return { year, month, day };
}

function compareCalendarDates(a: ParsedCalendarDate, b: ParsedCalendarDate): number {
	if (a.year !== b.year) return a.year - b.year;
	if (a.month !== b.month) return a.month - b.month;
	return a.day - b.day;
}

function computeAgeYears(birth: ParsedCalendarDate, ref: ParsedCalendarDate): number | null {
	let age = ref.year - birth.year;
	if (ref.month < birth.month || (ref.month === birth.month && ref.day < birth.day)) {
		age -= 1;
	}
	if (!Number.isFinite(age) || age < 0 || age >= 120) return null;
	return age;
}

function computeMaxSpacingRatio(
	a: VolumeCompareMeta["spacingMm"],
	b: VolumeCompareMeta["spacingMm"],
): number {
	if (!a || !b) return 1;
	let maxRatio = 1;
	const pairs: readonly [number, number][] = [
		[a.x, b.x],
		[a.y, b.y],
		[a.z, b.z],
	];
	for (const [va, vb] of pairs) {
		if (!Number.isFinite(va) || !Number.isFinite(vb) || va <= 0 || vb <= 0) continue;
		const ratio = va >= vb ? va / vb : vb / va;
		if (ratio > maxRatio) maxRatio = ratio;
	}
	return maxRatio;
}

/**
 * Checks compatibility between two CBCT scans ("before / after") without blocking the doctor.
 * Returns an empty array for a valid adult pair with compatible voxel spacing.
 */
export function evaluateVolumeCompareChecks(
	beforeMeta: VolumeCompareMeta | null | undefined,
	afterMeta: VolumeCompareMeta | null | undefined,
): VolumeCompareCheckWarning[] {
	if (!beforeMeta || !afterMeta) return [];
	const warnings: VolumeCompareCheckWarning[] = [];

	const beforeUid = beforeMeta.seriesUid?.trim() ?? "";
	const afterUid = afterMeta.seriesUid?.trim() ?? "";
	if (beforeUid.length > 0 && afterUid.length > 0 && beforeUid === afterUid) {
		warnings.push({
			code: "duplicate_series",
			severity: "warn",
			messageRu: "Выбрано одно и то же исследование КЛКТ — сравниваются одинаковые снимки.",
		});
	}

	const nameBefore = normalizePatientName(beforeMeta.patientName);
	const nameAfter = normalizePatientName(afterMeta.patientName);
	if (
		!IGNORED_PATIENT_NAMES.has(nameBefore) &&
		!IGNORED_PATIENT_NAMES.has(nameAfter) &&
		nameBefore !== nameAfter
	) {
		warnings.push({
			code: "patient_name_mismatch",
			severity: "warn",
			messageRu: "ФИО пациента на двух КЛКТ различается — сверьте карту перед сравнением.",
		});
	}

	const sexBefore = normalizePatientSex(beforeMeta.patientSex);
	const sexAfter = normalizePatientSex(afterMeta.patientSex);
	if (sexBefore !== null && sexAfter !== null && sexBefore !== sexAfter) {
		warnings.push({
			code: "patient_sex_mismatch",
			severity: "warn",
			messageRu: "В двух КЛКТ указан разный пол пациента — проверьте, что выбраны снимки одного человека.",
		});
	}

	const birthBefore = parseCalendarDate(beforeMeta.birthDate);
	const birthAfter = parseCalendarDate(afterMeta.birthDate);
	if (birthBefore && birthAfter && compareCalendarDates(birthBefore, birthAfter) !== 0) {
		warnings.push({
			code: "birth_date_mismatch",
			severity: "warn",
			messageRu: "В двух КЛКТ указана разная дата рождения — проверьте, что снимки принадлежат одному пациенту.",
		});
	}

	const studyBefore = parseCalendarDate(beforeMeta.studyDate);
	const studyAfter = parseCalendarDate(afterMeta.studyDate);
	if (studyBefore && studyAfter && compareCalendarDates(studyAfter, studyBefore) < 0) {
		warnings.push({
			code: "study_date_inverted",
			severity: "warn",
			messageRu: "Вторая КЛКТ снята раньше первой — направления сдвигов и изменения кости могут быть перевёрнуты.",
		});
	}

	const birthForAge = birthBefore ?? birthAfter;
	const refForAge =
		studyBefore && studyAfter
			? compareCalendarDates(studyBefore, studyAfter) <= 0
				? studyBefore
				: studyAfter
			: (studyBefore ?? studyAfter);
	if (birthForAge && refForAge) {
		const age = computeAgeYears(birthForAge, refForAge);
		if (age !== null && age < GROWTH_WARNING_AGE_YEARS) {
			warnings.push({
				code: "patient_under_18_growth",
				severity: "info",
				messageRu: "Пациенту меньше 18 лет — основание черепа ещё растёт, учитывайте это при оценке динамики.",
			});
		}
	}

	const spacingRatio = computeMaxSpacingRatio(beforeMeta.spacingMm, afterMeta.spacingMm);
	if (spacingRatio > MAX_COMPARE_SPACING_RATIO) {
		warnings.push({
			code: "spacing_ratio_high",
			severity: "info",
			messageRu: "Шаг снимка на двух КЛКТ различается более чем в 1,6 раза — мелкие костные стенки могут отображаться с разной резкостью.",
		});
	}

	return warnings;
}

// ─── Flat Typed-Array 3D KD-Tree with in-place quickselect (O(N log N), 0 slice) ─

interface FlatKdTree {
	readonly xs: Float64Array;
	readonly ys: Float64Array;
	readonly zs: Float64Array;
	readonly origIdx: Int32Array;
	readonly count: number;
}

interface FlatKdBest {
	x: number;
	y: number;
	z: number;
	origIdx: number;
	distSq: number;
}

function swapKdPoint(
	xs: Float64Array,
	ys: Float64Array,
	zs: Float64Array,
	origIdx: Int32Array,
	i: number,
	j: number,
): void {
	if (i === j) return;
	const tx = xs[i] ?? 0;
	const ty = ys[i] ?? 0;
	const tz = zs[i] ?? 0;
	const ti = origIdx[i] ?? 0;
	xs[i] = xs[j] ?? 0;
	ys[i] = ys[j] ?? 0;
	zs[i] = zs[j] ?? 0;
	origIdx[i] = origIdx[j] ?? 0;
	xs[j] = tx;
	ys[j] = ty;
	zs[j] = tz;
	origIdx[j] = ti;
}

function quickSelectKd(
	xs: Float64Array,
	ys: Float64Array,
	zs: Float64Array,
	origIdx: Int32Array,
	left: number,
	right: number,
	k: number,
	axisArr: Float64Array,
): void {
	let lo = left;
	let hi = right;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		// Median-of-three pivot selection prevents worst-case O(N^2) on sorted dental arches
		if ((axisArr[mid] ?? 0) < (axisArr[lo] ?? 0)) swapKdPoint(xs, ys, zs, origIdx, lo, mid);
		if ((axisArr[hi] ?? 0) < (axisArr[lo] ?? 0)) swapKdPoint(xs, ys, zs, origIdx, lo, hi);
		if ((axisArr[hi] ?? 0) < (axisArr[mid] ?? 0)) swapKdPoint(xs, ys, zs, origIdx, mid, hi);
		const pivot = axisArr[mid] ?? 0;

		let i = lo;
		let j = hi;
		while (i <= j) {
			while ((axisArr[i] ?? 0) < pivot) i++;
			while ((axisArr[j] ?? 0) > pivot) j--;
			if (i <= j) {
				swapKdPoint(xs, ys, zs, origIdx, i, j);
				i++;
				j--;
			}
		}
		if (j < k) lo = i;
		if (k < i) hi = j;
	}
}

const KD_LEAF_SIZE = 16;

function buildFlatKdRange(
	xs: Float64Array,
	ys: Float64Array,
	zs: Float64Array,
	origIdx: Int32Array,
	lo: number,
	hi: number,
	depth: number,
): void {
	if (hi - lo <= KD_LEAF_SIZE) return;
	const mid = (lo + hi) >>> 1;
	const axis = depth % 3;
	const axisArr = axis === 0 ? xs : axis === 1 ? ys : zs;
	quickSelectKd(xs, ys, zs, origIdx, lo, hi - 1, mid, axisArr);
	buildFlatKdRange(xs, ys, zs, origIdx, lo, mid, depth + 1);
	buildFlatKdRange(xs, ys, zs, origIdx, mid + 1, hi, depth + 1);
}

function buildFlatKdTree(points: readonly Point3D[]): FlatKdTree {
	const count = points.length;
	const xs = new Float64Array(count);
	const ys = new Float64Array(count);
	const zs = new Float64Array(count);
	const origIdx = new Int32Array(count);
	for (let i = 0; i < count; i++) {
		const p = points[i];
		xs[i] = p ? p.x : 0;
		ys[i] = p ? p.y : 0;
		zs[i] = p ? p.z : 0;
		origIdx[i] = i;
	}
	buildFlatKdRange(xs, ys, zs, origIdx, 0, count, 0);
	return { xs, ys, zs, origIdx, count };
}

function findNearestFlatKdIterative(
	xs: Float64Array,
	ys: Float64Array,
	zs: Float64Array,
	origIdx: Int32Array,
	count: number,
	qx: number,
	qy: number,
	qz: number,
	best: FlatKdBest,
	stackLo: Int32Array,
	stackHi: Int32Array,
	stackDepth: Int32Array,
	stackMinDistSq: Float64Array,
): void {
	let bestDistSq = Number.POSITIVE_INFINITY;
	let bestX = 0;
	let bestY = 0;
	let bestZ = 0;
	let bestOrigIdx = 0;

	let sp = 0;
	stackLo[0] = 0;
	stackHi[0] = count;
	stackDepth[0] = 0;
	stackMinDistSq[0] = 0;
	sp = 1;

	while (sp > 0) {
		sp--;
		const minD = stackMinDistSq[sp] ?? 0;
		if (minD >= bestDistSq) continue;
		const lo = stackLo[sp] ?? 0;
		const hi = stackHi[sp] ?? 0;
		const len = hi - lo;
		if (len <= KD_LEAF_SIZE) {
			for (let i = lo; i < hi; i++) {
				const px = xs[i] ?? 0;
				const py = ys[i] ?? 0;
				const pz = zs[i] ?? 0;
				const dx = qx - px;
				const dy = qy - py;
				const dz = qz - pz;
				const dSq = dx * dx + dy * dy + dz * dz;
				if (dSq < bestDistSq) {
					bestDistSq = dSq;
					bestX = px;
					bestY = py;
					bestZ = pz;
					bestOrigIdx = origIdx[i] ?? 0;
				}
			}
			continue;
		}

		const depth = stackDepth[sp] ?? 0;
		const mid = (lo + hi) >>> 1;
		const px = xs[mid] ?? 0;
		const py = ys[mid] ?? 0;
		const pz = zs[mid] ?? 0;
		const dx = qx - px;
		const dy = qy - py;
		const dz = qz - pz;
		const dSq = dx * dx + dy * dy + dz * dz;
		if (dSq < bestDistSq) {
			bestDistSq = dSq;
			bestX = px;
			bestY = py;
			bestZ = pz;
			bestOrigIdx = origIdx[mid] ?? 0;
		}

		const axis = depth % 3;
		const diff = axis === 0 ? dx : axis === 1 ? dy : dz;
		const diffSq = diff * diff;
		const nextDepth = depth + 1;

		// Push far child first so near child is popped next (tighter bound faster)
		if (diff <= 0) {
			if (diffSq < bestDistSq) {
				stackLo[sp] = mid + 1;
				stackHi[sp] = hi;
				stackDepth[sp] = nextDepth;
				stackMinDistSq[sp] = diffSq;
				sp++;
			}
			stackLo[sp] = lo;
			stackHi[sp] = mid;
			stackDepth[sp] = nextDepth;
			stackMinDistSq[sp] = 0;
			sp++;
		} else {
			if (diffSq < bestDistSq) {
				stackLo[sp] = lo;
				stackHi[sp] = mid;
				stackDepth[sp] = nextDepth;
				stackMinDistSq[sp] = diffSq;
				sp++;
			}
			stackLo[sp] = mid + 1;
			stackHi[sp] = hi;
			stackDepth[sp] = nextDepth;
			stackMinDistSq[sp] = 0;
			sp++;
		}
	}

	best.distSq = bestDistSq;
	best.x = bestX;
	best.y = bestY;
	best.z = bestZ;
	best.origIdx = bestOrigIdx;
}

function quickSelectOrderByDist(
	orderIdx: Int32Array,
	distSqBuf: Float64Array,
	count: number,
	k: number,
): void {
	let lo = 0;
	let hi = count - 1;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		const pivot = distSqBuf[orderIdx[mid] ?? 0] ?? 0;
		let i = lo;
		let j = hi;
		while (i <= j) {
			while ((distSqBuf[orderIdx[i] ?? 0] ?? 0) < pivot) i++;
			while ((distSqBuf[orderIdx[j] ?? 0] ?? 0) > pivot) j--;
			if (i <= j) {
				const tmp = orderIdx[i] ?? 0;
				orderIdx[i] = orderIdx[j] ?? 0;
				orderIdx[j] = tmp;
				i++;
				j--;
			}
		}
		if (j < k) lo = i;
		if (k < i) hi = j;
	}
}

// ─── Exact Horn (1987) Unit-Quaternion Rigid Solver (det(R) = +1) ────────────

function jacobiSymmetric4x4MaxEigenvector(matrix: number[]): [number, number, number, number] {
	// matrix is 16 elements (row-major 4x4 symmetric)
	const a = matrix.slice();
	const v = [
		1, 0, 0, 0,
		0, 1, 0, 0,
		0, 0, 1, 0,
		0, 0, 0, 1,
	];

	for (let iter = 0; iter < 50; iter++) {
		let p = 0;
		let q = 1;
		let maxOff = 0;
		for (let i = 0; i < 4; i++) {
			for (let j = i + 1; j < 4; j++) {
				const val = Math.abs(a[i * 4 + j] ?? 0);
				if (val > maxOff) {
					maxOff = val;
					p = i;
					q = j;
				}
			}
		}
		if (maxOff < 1e-12) break;

		const app = a[p * 4 + p] ?? 0;
		const aqq = a[q * 4 + q] ?? 0;
		const apq = a[p * 4 + q] ?? 0;
		const phi = 0.5 * Math.atan2(2 * apq, aqq - app);
		const c = Math.cos(phi);
		const s = Math.sin(phi);

		for (let i = 0; i < 4; i++) {
			if (i !== p && i !== q) {
				const aip = a[i * 4 + p] ?? 0;
				const aiq = a[i * 4 + q] ?? 0;
				const nip = c * aip - s * aiq;
				const niq = s * aip + c * aiq;
				a[i * 4 + p] = nip;
				a[p * 4 + i] = nip;
				a[i * 4 + q] = niq;
				a[q * 4 + i] = niq;
			}
		}

		a[p * 4 + p] = c * c * app - 2 * s * c * apq + s * s * aqq;
		a[q * 4 + q] = s * s * app + 2 * s * c * apq + c * c * aqq;
		a[p * 4 + q] = 0;
		a[q * 4 + p] = 0;

		for (let i = 0; i < 4; i++) {
			const vip = v[i * 4 + p] ?? 0;
			const viq = v[i * 4 + q] ?? 0;
			v[i * 4 + p] = c * vip - s * viq;
			v[i * 4 + q] = s * vip + c * viq;
		}
	}

	let maxIdx = 0;
	let maxEig = a[0] ?? -Infinity;
	for (let i = 1; i < 4; i++) {
		const eig = a[i * 4 + i] ?? -Infinity;
		if (eig > maxEig) {
			maxEig = eig;
			maxIdx = i;
		}
	}

	let qw = v[maxIdx] ?? 1;
	let qx = v[4 + maxIdx] ?? 0;
	let qy = v[8 + maxIdx] ?? 0;
	let qz = v[12 + maxIdx] ?? 0;
	const norm = Math.hypot(qw, qx, qy, qz);
	if (norm < 1e-12) {
		return [1, 0, 0, 0];
	}
	if (qw < 0) {
		qw = -qw;
		qx = -qx;
		qy = -qy;
		qz = -qz;
	}
	return [qw / norm, qx / norm, qy / norm, qz / norm];
}

function solveRigidTransformHornWeightedFlat(
	srcX: Float64Array,
	srcY: Float64Array,
	srcZ: Float64Array,
	dstX: Float64Array,
	dstY: Float64Array,
	dstZ: Float64Array,
	orderIdx: Int32Array,
	weights: Float64Array | null,
	n: number,
): RigidMatrix4x4 {
	if (n < 3) {
		return createIdentityMatrix4x4();
	}

	let sumW = 0;
	let csx = 0;
	let csy = 0;
	let csz = 0;
	let cdx = 0;
	let cdy = 0;
	let cdz = 0;
	for (let k = 0; k < n; k++) {
		const idx = orderIdx[k] ?? 0;
		const w = weights ? (weights[idx] ?? 0) : 1;
		if (w <= 0) continue;
		sumW += w;
		csx += w * (srcX[idx] ?? 0);
		csy += w * (srcY[idx] ?? 0);
		csz += w * (srcZ[idx] ?? 0);
		cdx += w * (dstX[idx] ?? 0);
		cdy += w * (dstY[idx] ?? 0);
		cdz += w * (dstZ[idx] ?? 0);
	}
	if (sumW <= 1e-12) {
		return createIdentityMatrix4x4();
	}
	const invW = 1 / sumW;
	csx *= invW;
	csy *= invW;
	csz *= invW;
	cdx *= invW;
	cdy *= invW;
	cdz *= invW;

	let sxx = 0;
	let sxy = 0;
	let sxz = 0;
	let syx = 0;
	let syy = 0;
	let syz = 0;
	let szx = 0;
	let szy = 0;
	let szz = 0;

	for (let k = 0; k < n; k++) {
		const idx = orderIdx[k] ?? 0;
		const w = weights ? (weights[idx] ?? 0) : 1;
		if (w <= 0) continue;
		const sx = (srcX[idx] ?? 0) - csx;
		const sy = (srcY[idx] ?? 0) - csy;
		const sz = (srcZ[idx] ?? 0) - csz;
		const dx = (dstX[idx] ?? 0) - cdx;
		const dy = (dstY[idx] ?? 0) - cdy;
		const dz = (dstZ[idx] ?? 0) - cdz;

		sxx += w * sx * dx;
		sxy += w * sx * dy;
		sxz += w * sx * dz;
		syx += w * sy * dx;
		syy += w * sy * dy;
		syz += w * sy * dz;
		szx += w * sz * dx;
		szy += w * sz * dy;
		szz += w * sz * dz;
	}

	const nMat = [
		sxx + syy + szz, syz - szy, szx - sxz, sxy - syx,
		syz - szy, sxx - syy - szz, sxy + syx, szx + sxz,
		szx - sxz, sxy + syx, -sxx + syy - szz, syz + szy,
		sxy - syx, szx + sxz, syz + szy, -sxx - syy + szz,
	];

	const [w, x, y, z] = jacobiSymmetric4x4MaxEigenvector(nMat);

	const r00 = 1 - 2 * (y * y + z * z);
	const r01 = 2 * (x * y - w * z);
	const r02 = 2 * (x * z + w * y);
	const r10 = 2 * (x * y + w * z);
	const r11 = 1 - 2 * (x * x + z * z);
	const r12 = 2 * (y * z - w * x);
	const r20 = 2 * (x * z - w * y);
	const r21 = 2 * (y * z + w * x);
	const r22 = 1 - 2 * (x * x + y * y);

	const tx = cdx - (r00 * csx + r01 * csy + r02 * csz);
	const ty = cdy - (r10 * csx + r11 * csy + r12 * csz);
	const tz = cdz - (r20 * csx + r21 * csy + r22 * csz);

	return [
		r00, r01, r02, tx,
		r10, r11, r12, ty,
		r20, r21, r22, tz,
		0, 0, 0, 1,
	];
}

function rodriguesRigidMatrix(wx: number, wy: number, wz: number, tx: number, ty: number, tz: number): RigidMatrix4x4 {
	const theta = Math.hypot(wx, wy, wz);
	if (theta < 1e-12) {
		return [
			1, 0, 0, tx,
			0, 1, 0, ty,
			0, 0, 1, tz,
			0, 0, 0, 1,
		];
	}
	const invT = 1 / theta;
	const kx = wx * invT;
	const ky = wy * invT;
	const kz = wz * invT;
	const s = Math.sin(theta);
	const c = 1 - Math.cos(theta);
	// R = I + sin(theta)*K + (1-cos(theta))*K^2 (guaranteed det(R) = +1)
	const kxy = kx * ky;
	const kxz = kx * kz;
	const kyz = ky * kz;
	return [
		1 - c * (ky * ky + kz * kz), c * kxy - s * kz, c * kxz + s * ky, tx,
		c * kxy + s * kz, 1 - c * (kx * kx + kz * kz), c * kyz - s * kx, ty,
		c * kxz - s * ky, c * kyz + s * kx, 1 - c * (kx * kx + ky * ky), tz,
		0, 0, 0, 1,
	];
}

function solveLinear6x6Gaussian(aMat: Float64Array, bVec: Float64Array, out: Float64Array): boolean {
	// Partial-pivoting Gaussian elimination on reused 6x6 scratch copy
	const m = new Float64Array(aMat);
	const r = new Float64Array(bVec);
	for (let col = 0; col < 6; col++) {
		let pivotRow = col;
		let maxAbs = Math.abs(m[col * 6 + col] ?? 0);
		for (let row = col + 1; row < 6; row++) {
			const val = Math.abs(m[row * 6 + col] ?? 0);
			if (val > maxAbs) {
				maxAbs = val;
				pivotRow = row;
			}
		}
		if (maxAbs < 1e-12 || !Number.isFinite(maxAbs)) return false;
		if (pivotRow !== col) {
			for (let k = col; k < 6; k++) {
				const tmp = m[col * 6 + k] ?? 0;
				m[col * 6 + k] = m[pivotRow * 6 + k] ?? 0;
				m[pivotRow * 6 + k] = tmp;
			}
			const tmpB = r[col] ?? 0;
			r[col] = r[pivotRow] ?? 0;
			r[pivotRow] = tmpB;
		}
		const diag = m[col * 6 + col] ?? 0;
		for (let row = col + 1; row < 6; row++) {
			const factor = (m[row * 6 + col] ?? 0) / diag;
			if (factor === 0) continue;
			m[row * 6 + col] = 0;
			for (let k = col + 1; k < 6; k++) {
				m[row * 6 + k] = (m[row * 6 + k] ?? 0) - factor * (m[col * 6 + k] ?? 0);
			}
			r[row] = (r[row] ?? 0) - factor * (r[col] ?? 0);
		}
	}
	for (let row = 5; row >= 0; row--) {
		let sum = r[row] ?? 0;
		for (let k = row + 1; k < 6; k++) {
			sum -= (m[row * 6 + k] ?? 0) * (out[k] ?? 0);
		}
		const diag = m[row * 6 + row] ?? 0;
		if (Math.abs(diag) < 1e-12) return false;
		const val = sum / diag;
		if (!Number.isFinite(val)) return false;
		out[row] = val;
	}
	return true;
}

function solvePointToPlaneGaussNewtonStep(
	srcX: Float64Array,
	srcY: Float64Array,
	srcZ: Float64Array,
	dstX: Float64Array,
	dstY: Float64Array,
	dstZ: Float64Array,
	nrmX: Float64Array,
	nrmY: Float64Array,
	nrmZ: Float64Array,
	orderIdx: Int32Array,
	weights: Float64Array,
	n: number,
	jtj: Float64Array,
	jtr: Float64Array,
	sol: Float64Array,
): RigidMatrix4x4 | null {
	jtj.fill(0);
	jtr.fill(0);
	let activeCount = 0;
	for (let k = 0; k < n; k++) {
		const idx = orderIdx[k] ?? 0;
		const w = weights[idx] ?? 0;
		if (w <= 0) continue;
		const px = srcX[idx] ?? 0;
		const py = srcY[idx] ?? 0;
		const pz = srcZ[idx] ?? 0;
		const nx = nrmX[idx] ?? 0;
		const ny = nrmY[idx] ?? 0;
		const nz = nrmZ[idx] ?? 0;
		const res = (px - (dstX[idx] ?? 0)) * nx + (py - (dstY[idx] ?? 0)) * ny + (pz - (dstZ[idx] ?? 0)) * nz;
		// Jacobian row: [p x n, n]
		const j0 = py * nz - pz * ny;
		const j1 = pz * nx - px * nz;
		const j2 = px * ny - py * nx;
		const j = [j0, j1, j2, nx, ny, nz];
		for (let r = 0; r < 6; r++) {
			const wr = w * (j[r] ?? 0);
			jtr[r] = (jtr[r] ?? 0) - wr * res;
			const rowOff = r * 6;
			for (let c = r; c < 6; c++) {
				jtj[rowOff + c] = (jtj[rowOff + c] ?? 0) + wr * (j[c] ?? 0);
			}
		}
		activeCount++;
	}
	if (activeCount < 6) return null;
	// Symmetrize & add Levenberg-Marquardt damping (`diag * 1e-3 + I * 1e-9` from cmp3d.fit)
	for (let r = 0; r < 6; r++) {
		jtj[r * 6 + r] = (jtj[r * 6 + r] ?? 0) * 1.001 + 1e-9;
		for (let c = r + 1; c < 6; c++) {
			jtj[c * 6 + r] = jtj[r * 6 + c] ?? 0;
		}
	}
	if (!solveLinear6x6Gaussian(jtj, jtr, sol)) return null;
	const wx = sol[0] ?? 0;
	const wy = sol[1] ?? 0;
	const wz = sol[2] ?? 0;
	const tx = sol[3] ?? 0;
	const ty = sol[4] ?? 0;
	const tz = sol[5] ?? 0;
	const wNorm = Math.hypot(wx, wy, wz);
	const tNorm = Math.hypot(tx, ty, tz);
	if (wNorm > 0.35 || tNorm > 15) return null;
	return rodriguesRigidMatrix(wx, wy, wz, tx, ty, tz);
}

function computeMedianFromScratch(buf: Float64Array, count: number): number {
	if (count <= 0) return 0;
	const slice = buf.subarray(0, count);
	slice.sort();
	const mid = count >>> 1;
	return count % 2 === 1 ? (slice[mid] ?? 0) : ((slice[mid - 1] ?? 0) + (slice[mid] ?? 0)) * 0.5;
}

function filterFinitePointsAndNormals(
	points: readonly Point3D[],
	normals?: readonly Point3D[] | undefined,
): { points: Point3D[]; normals: Point3D[] | null } {
	const hasMatchingNormals = normals !== undefined && normals.length === points.length;
	const outPts: Point3D[] = [];
	const outNrm: Point3D[] | null = hasMatchingNormals ? [] : null;
	for (let i = 0; i < points.length; i++) {
		const p = points[i];
		if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) continue;
		if (hasMatchingNormals && outNrm) {
			const n = normals[i];
			if (!n || !Number.isFinite(n.x) || !Number.isFinite(n.y) || !Number.isFinite(n.z)) continue;
			const len = Math.hypot(n.x, n.y, n.z);
			if (len < 1e-9) continue;
			outPts.push(p);
			outNrm.push({ x: n.x / len, y: n.y / len, z: n.z / len });
		} else {
			outPts.push(p);
		}
	}
	return { points: outPts, normals: outNrm };
}

function computeMedianCentroid(pts: readonly Point3D[]): Point3D {
	const n = pts.length;
	if (n === 0) return { x: 0, y: 0, z: 0 };
	const xs = pts.map((p) => p.x).sort((a, b) => a - b);
	const ys = pts.map((p) => p.y).sort((a, b) => a - b);
	const zs = pts.map((p) => p.z).sort((a, b) => a - b);
	const mid = n >> 1;
	return {
		x: n % 2 === 1 ? (xs[mid] ?? 0) : ((xs[mid - 1] ?? 0) + (xs[mid] ?? 0)) * 0.5,
		y: n % 2 === 1 ? (ys[mid] ?? 0) : ((ys[mid - 1] ?? 0) + (ys[mid] ?? 0)) * 0.5,
		z: n % 2 === 1 ? (zs[mid] ?? 0) : ((zs[mid - 1] ?? 0) + (zs[mid] ?? 0)) * 0.5,
	};
}

function arePointsDegenerateOrCollinear(pts: readonly Point3D[]): boolean {
	if (pts.length < 3) return true;
	const p0 = pts[0];
	if (!p0) return true;
	let refX = 0;
	let refY = 0;
	let refZ = 0;
	let refLen = 0;
	for (let i = 1; i < pts.length; i++) {
		const p = pts[i];
		if (!p) continue;
		const dx = p.x - p0.x;
		const dy = p.y - p0.y;
		const dz = p.z - p0.z;
		const len = Math.hypot(dx, dy, dz);
		if (len > refLen) {
			refLen = len;
			refX = dx;
			refY = dy;
			refZ = dz;
		}
	}
	if (refLen < 1e-6) return true;
	let maxCross = 0;
	for (let i = 1; i < pts.length; i++) {
		const p = pts[i];
		if (!p) continue;
		const dx = p.x - p0.x;
		const dy = p.y - p0.y;
		const dz = p.z - p0.z;
		const cx = refY * dz - refZ * dy;
		const cy = refZ * dx - refX * dz;
		const cz = refX * dy - refY * dx;
		const cross = Math.hypot(cx, cy, cz) / refLen;
		if (cross > maxCross) maxCross = cross;
	}
	return maxCross < 1e-5;
}

function makeFailedIcpResult(
	transform4x4: RigidMatrix4x4,
	warningRu: string,
	aborted?: boolean | undefined,
	inlierCount = 0,
	iterations = 0,
): IcpRegistrationResult {
	return {
		ok: false,
		transform4x4,
		rmseMm: Number.POSITIVE_INFINITY,
		meanErrorMm: Number.POSITIVE_INFINITY,
		maxInlierErrorMm: Number.POSITIVE_INFINITY,
		inlierCount,
		iterations,
		converged: false,
		determinant: computeRotationDeterminant(transform4x4),
		rotationDeg: rotationAngleDegFromMatrix(transform4x4),
		translationMm: { x: transform4x4[3], y: transform4x4[7], z: transform4x4[11] },
		warningRu,
		...(aborted !== undefined ? { aborted } : {}),
	};
}

/**
 * Computes rigid 3D registration aligning `movingPts` onto `fixedPts` using
 * Huber/MAD IRLS Horn-quaternion ICP (`det(R) = +1`), with optional normal consistency
 * filtering (`dot(R*N2, N1) > 0.3`) and point-to-plane Gauss-Newton refinement.
 */
export function computeRigidRegistrationIcp(
	fixedPtsRaw: readonly Point3D[],
	movingPtsRaw: readonly Point3D[],
	options?: IcpRegistrationOptions,
): IcpRegistrationResult {
	if (options?.signal?.aborted) {
		return makeFailedIcpResult(
			options.initialTransform ?? createIdentityMatrix4x4(),
			"Совмещение КЛКТ отменено.",
			true,
		);
	}

	const fixedClean = filterFinitePointsAndNormals(fixedPtsRaw, options?.fixedNormals);
	const movingClean = filterFinitePointsAndNormals(movingPtsRaw, options?.movingNormals);
	const fixedPts = fixedClean.points;
	const movingPts = movingClean.points;

	if (fixedPts.length < 3 || movingPts.length < 3 || arePointsDegenerateOrCollinear(fixedPts) || arePointsDegenerateOrCollinear(movingPts)) {
		return makeFailedIcpResult(
			createIdentityMatrix4x4(),
			"Общей кости на двух КТ слишком мало для надёжного совмещения.",
		);
	}

	const maxIterations = Math.max(1, Math.min(200, Math.floor(options?.maxIterations ?? DEFAULT_ICP_MAX_ITERATIONS)));
	const explicitTol =
		options?.toleranceMm !== undefined && Number.isFinite(options.toleranceMm) && options.toleranceMm > 0
			? options.toleranceMm
			: undefined;
	const toleranceMm = explicitTol ?? DEFAULT_ICP_TOLERANCE_MM;
	const transConvMm = explicitTol ?? DEFAULT_ICP_TRANSLATION_CONVERGENCE_MM;
	const trimFraction = Math.max(0.2, Math.min(1, options?.trimFraction ?? DEFAULT_ICP_TRIM_FRACTION));
	const useHuberIrls = options?.useHuberIrls ?? true;
	const huberK =
		options?.huberK !== undefined && Number.isFinite(options.huberK) && options.huberK > 0
			? options.huberK
			: DEFAULT_HUBER_K;
	const normalMinDot =
		options?.normalMinDot !== undefined && Number.isFinite(options.normalMinDot)
			? Math.max(-1, Math.min(0.99, options.normalMinDot))
			: DEFAULT_ICP_NORMAL_MIN_DOT;
	const maxDistSq =
		options?.maxCorrespondenceDistMm !== undefined &&
		Number.isFinite(options.maxCorrespondenceDistMm) &&
		options.maxCorrespondenceDistMm > 0
			? options.maxCorrespondenceDistMm * options.maxCorrespondenceDistMm
			: Number.POSITIVE_INFINITY;

	const useNormals = fixedClean.normals !== null && movingClean.normals !== null;
	const fixedNormals = fixedClean.normals;
	const movingNormals = movingClean.normals;

	const tree = buildFlatKdTree(fixedPts);
	const movCount = movingPts.length;
	const movX = new Float64Array(movCount);
	const movY = new Float64Array(movCount);
	const movZ = new Float64Array(movCount);
	const movNX = useNormals ? new Float64Array(movCount) : null;
	const movNY = useNormals ? new Float64Array(movCount) : null;
	const movNZ = useNormals ? new Float64Array(movCount) : null;
	for (let i = 0; i < movCount; i++) {
		const mp = movingPts[i];
		movX[i] = mp ? mp.x : 0;
		movY[i] = mp ? mp.y : 0;
		movZ[i] = mp ? mp.z : 0;
		if (useNormals && movingNormals && movNX && movNY && movNZ) {
			const mn = movingNormals[i];
			movNX[i] = mn ? mn.x : 0;
			movNY[i] = mn ? mn.y : 0;
			movNZ[i] = mn ? mn.z : 0;
		}
	}

	// Reused scratch buffers across all ICP iterations & primary/fallback runs (zero per-point GC)
	const srcX = new Float64Array(movCount);
	const srcY = new Float64Array(movCount);
	const srcZ = new Float64Array(movCount);
	const dstX = new Float64Array(movCount);
	const dstY = new Float64Array(movCount);
	const dstZ = new Float64Array(movCount);
	const dstNX = useNormals ? new Float64Array(movCount) : null;
	const dstNY = useNormals ? new Float64Array(movCount) : null;
	const dstNZ = useNormals ? new Float64Array(movCount) : null;
	const distSqBuf = new Float64Array(movCount);
	const absResScratch = new Float64Array(movCount);
	const weightsBuf = new Float64Array(movCount);
	const orderIdx = new Int32Array(movCount);
	const stackLo = new Int32Array(64);
	const stackHi = new Int32Array(64);
	const stackDepth = new Int32Array(64);
	const stackMinDistSq = new Float64Array(64);
	const jtj = new Float64Array(36);
	const jtr = new Float64Array(6);
	const gnSol = new Float64Array(6);
	const best: FlatKdBest = { x: 0, y: 0, z: 0, origIdx: 0, distSq: Number.POSITIVE_INFINITY };

	const runIcpFrom = (initTransform: RigidMatrix4x4): IcpRegistrationResult => {
		let transform: RigidMatrix4x4 = initTransform;
		let prevRmse = Number.POSITIVE_INFINITY;
		let lastRmse = Number.POSITIVE_INFINITY;
		let lastWeightedRmse = Number.POSITIVE_INFINITY;
		let lastMean = Number.POSITIVE_INFINITY;
		let lastMax = 0;
		let lastInlierCount = 0;
		let converged = false;
		let iterations = 0;

		for (let iter = 1; iter <= maxIterations; iter++) {
			if (options?.signal?.aborted) {
				return makeFailedIcpResult(transform, "Совмещение КЛКТ отменено.", true, lastInlierCount, iterations);
			}
			iterations = iter;
			const m0 = transform[0];
			const m1 = transform[1];
			const m2 = transform[2];
			const m3 = transform[3];
			const m4 = transform[4];
			const m5 = transform[5];
			const m6 = transform[6];
			const m7 = transform[7];
			const m8 = transform[8];
			const m9 = transform[9];
			const m10 = transform[10];
			const m11 = transform[11];

			let pairCount = 0;
			for (let i = 0; i < movCount; i++) {
				const px = movX[i] ?? 0;
				const py = movY[i] ?? 0;
				const pz = movZ[i] ?? 0;
				const qx = m0 * px + m1 * py + m2 * pz + m3;
				const qy = m4 * px + m5 * py + m6 * pz + m7;
				const qz = m8 * px + m9 * py + m10 * pz + m11;

				findNearestFlatKdIterative(
					tree.xs,
					tree.ys,
					tree.zs,
					tree.origIdx,
					tree.count,
					qx,
					qy,
					qz,
					best,
					stackLo,
					stackHi,
					stackDepth,
					stackMinDistSq,
				);
				if (best.distSq > maxDistSq) continue;

				if (useNormals && fixedNormals && movNX && movNY && movNZ && dstNX && dstNY && dstNZ) {
					const fn = fixedNormals[best.origIdx];
					if (!fn) continue;
					const mnx = movNX[i] ?? 0;
					const mny = movNY[i] ?? 0;
					const mnz = movNZ[i] ?? 0;
					const rnx = m0 * mnx + m1 * mny + m2 * mnz;
					const rny = m4 * mnx + m5 * mny + m6 * mnz;
					const rnz = m8 * mnx + m9 * mny + m10 * mnz;
					const dot = rnx * fn.x + rny * fn.y + rnz * fn.z;
					if (dot <= normalMinDot) continue;
					dstNX[pairCount] = fn.x;
					dstNY[pairCount] = fn.y;
					dstNZ[pairCount] = fn.z;
				}

				srcX[pairCount] = qx;
				srcY[pairCount] = qy;
				srcZ[pairCount] = qz;
				dstX[pairCount] = best.x;
				dstY[pairCount] = best.y;
				dstZ[pairCount] = best.z;
				distSqBuf[pairCount] = best.distSq;
				orderIdx[pairCount] = pairCount;
				pairCount++;
			}

			if (pairCount < 3) {
				return makeFailedIcpResult(
					transform,
					"Общей кости на двух КТ слишком мало для надёжного совмещения.",
					false,
					pairCount,
					iterations,
				);
			}

			// Coarse-to-fine annealing: early iterations keep outer lever-arm points so rotation locks in before trimming outliers
			const coarsePhase = iter <= 6 && maxIterations >= 12;
			const effectiveTrim = coarsePhase ? Math.min(1, Math.max(trimFraction, 0.92)) : trimFraction;
			const keepCount = Math.max(3, Math.floor(pairCount * effectiveTrim));
			if (keepCount < pairCount) {
				quickSelectOrderByDist(orderIdx, distSqBuf, pairCount, keepCount - 1);
			}

			let activeWeights: Float64Array | null = null;
			let sumSq = 0;
			let sumAbs = 0;
			let maxErr = 0;
			let wSumSq = 0;
			let wTotal = 0;
			let inlierCount = 0;

			if (useHuberIrls) {
				for (let k = 0; k < keepCount; k++) {
					const idx = orderIdx[k] ?? 0;
					absResScratch[k] = Math.sqrt(distSqBuf[idx] ?? 0);
				}
				const medR = computeMedianFromScratch(absResScratch, keepCount);
				const scale = Math.max(HUBER_MAD_SCALE * medR, 1e-6);
				const huberThresh = huberK * scale;
				// MAD hard-reject far outliers after coarse lock-in so 20% gross outliers get zero pull
				const hardCut = coarsePhase ? Number.POSITIVE_INFINITY : 2.5 * Math.max(medR, 0.15);

				for (let k = 0; k < keepCount; k++) {
					const idx = orderIdx[k] ?? 0;
					const dSq = distSqBuf[idx] ?? 0;
					const d = Math.sqrt(dSq);
					if (d > hardCut) {
						weightsBuf[idx] = 0;
						continue;
					}
					const w = d > 1e-6 ? Math.min(1.0, huberThresh / d) : 1.0;
					weightsBuf[idx] = w;
					wSumSq += w * dSq;
					wTotal += w;
					sumSq += dSq;
					sumAbs += d;
					if (d > maxErr) maxErr = d;
					inlierCount++;
				}

				if (inlierCount < 3 || wTotal <= 1e-12) {
					// Fall back to unweighted trimmed set when MAD collapses under extreme noise
					wSumSq = 0;
					wTotal = 0;
					sumSq = 0;
					sumAbs = 0;
					maxErr = 0;
					inlierCount = keepCount;
					for (let k = 0; k < keepCount; k++) {
						const idx = orderIdx[k] ?? 0;
						weightsBuf[idx] = 1;
						const dSq = distSqBuf[idx] ?? 0;
						const d = Math.sqrt(dSq);
						sumSq += dSq;
						sumAbs += d;
						wSumSq += dSq;
						wTotal += 1;
						if (d > maxErr) maxErr = d;
					}
				}
				activeWeights = weightsBuf;
			} else {
				inlierCount = keepCount;
				for (let k = 0; k < keepCount; k++) {
					const idx = orderIdx[k] ?? 0;
					const dSq = distSqBuf[idx] ?? 0;
					sumSq += dSq;
					const d = Math.sqrt(dSq);
					sumAbs += d;
					if (d > maxErr) maxErr = d;
				}
				wSumSq = sumSq;
				wTotal = keepCount;
			}

			const rmse = Math.sqrt(sumSq / inlierCount);
			const wRmse = wTotal > 0 ? Math.sqrt(wSumSq / wTotal) : rmse;
			const mean = sumAbs / inlierCount;
			lastRmse = rmse;
			lastWeightedRmse = wRmse;
			lastMean = mean;
			lastMax = maxErr;
			lastInlierCount = inlierCount;

			let delta: RigidMatrix4x4 | null = null;
			if (useNormals && !coarsePhase && dstNX && dstNY && dstNZ && activeWeights) {
				delta = solvePointToPlaneGaussNewtonStep(
					srcX, srcY, srcZ,
					dstX, dstY, dstZ,
					dstNX, dstNY, dstNZ,
					orderIdx, activeWeights, keepCount,
					jtj, jtr, gnSol,
				);
			}
			if (!delta) {
				delta = solveRigidTransformHornWeightedFlat(
					srcX, srcY, srcZ,
					dstX, dstY, dstZ,
					orderIdx, activeWeights, keepCount,
				);
			}
			transform = multiplyRigidMatrices4x4(delta, transform);

			const deltaTrans = Math.hypot(delta[3], delta[7], delta[11]);
			const deltaAngle = rotationAngleDegFromMatrix(delta);
			if (
				!coarsePhase &&
				Math.abs(prevRmse - rmse) < toleranceMm &&
				deltaTrans < transConvMm &&
				deltaAngle < 0.01
			) {
				converged = true;
				break;
			}
			prevRmse = coarsePhase ? Number.POSITIVE_INFINITY : rmse;
		}

		const det = computeRotationDeterminant(transform);
		const ok = Number.isFinite(lastRmse) && Math.abs(det - 1) < 1e-3;
		const warningRu = !ok
			? "Совмещение двух КТ не сошлось — проверьте, что области перекрываются."
			: lastRmse > 2.0
				? "Высокая невязка совмещения — проверьте наличие металлических артефактов или смещение челюсти."
				: null;

		return {
			ok,
			transform4x4: transform,
			rmseMm: lastRmse,
			meanErrorMm: lastMean,
			maxInlierErrorMm: lastMax,
			inlierCount: lastInlierCount,
			iterations,
			converged,
			determinant: det,
			rotationDeg: rotationAngleDegFromMatrix(transform),
			translationMm: { x: transform[3], y: transform[7], z: transform[11] },
			warningRu,
			aborted: false,
			weightedRmseMm: lastWeightedRmse,
		};
	};

	const identity = createIdentityMatrix4x4();
	if (options?.initialTransform) {
		return runIcpFrom(options.initialTransform);
	}
	if (options?.initializeByCentroid === false) {
		return runIcpFrom(identity);
	}

	const cf = computeMedianCentroid(fixedPts);
	const cm = computeMedianCentroid(movingPts);
	const centroidInit: RigidMatrix4x4 = [
		1, 0, 0, cf.x - cm.x,
		0, 1, 0, cf.y - cm.y,
		0, 0, 1, cf.z - cm.z,
		0, 0, 0, 1,
	];
	const primary = runIcpFrom(centroidInit);
	// Guard against row-slip local minima on symmetric dental arches
	if (!primary.aborted && primary.rmseMm > 0.25) {
		const fallback = runIcpFrom(identity);
		if (fallback.ok && fallback.rmseMm < primary.rmseMm) {
			return fallback;
		}
	}
	return primary;
}

function sampleVolumeHuNearest(volume: CbctVoxelVolume & { data: Int16Array }, worldPt: Point3D): number | null {
	const ox = Number.isFinite(volume.originMm.x) ? volume.originMm.x : 0;
	const oy = Number.isFinite(volume.originMm.y) ? volume.originMm.y : 0;
	const oz = Number.isFinite(volume.originMm.z) ? volume.originMm.z : 0;
	const vx = Math.round((worldPt.x - ox) / volume.spacingMm.x);
	const vy = Math.round((worldPt.y - oy) / volume.spacingMm.y);
	const vz = Math.round((worldPt.z - oz) / volume.spacingMm.z);
	const { width, height, depth } = volume.dimensions;
	if (vx < 0 || vx >= width || vy < 0 || vy >= height || vz < 0 || vz >= depth) {
		return null;
	}
	return volume.data[vz * width * height + vy * width + vx] ?? null;
}

function isInsidePhysicalBounds(volume: CbctVoxelVolume, pt: Point3D): boolean {
	const ox = Number.isFinite(volume.originMm.x) ? volume.originMm.x : 0;
	const oy = Number.isFinite(volume.originMm.y) ? volume.originMm.y : 0;
	const oz = Number.isFinite(volume.originMm.z) ? volume.originMm.z : 0;
	const maxX = ox + (volume.dimensions.width - 1) * volume.spacingMm.x;
	const maxY = oy + (volume.dimensions.height - 1) * volume.spacingMm.y;
	const maxZ = oz + (volume.dimensions.depth - 1) * volume.spacingMm.z;
	return pt.x >= ox && pt.x <= maxX && pt.y >= oy && pt.y <= maxY && pt.z >= oz && pt.z <= maxZ;
}

function minDistanceToVolumeEdgeMm(volume: CbctVoxelVolume, pt: Point3D): number {
	const ox = Number.isFinite(volume.originMm.x) ? volume.originMm.x : 0;
	const oy = Number.isFinite(volume.originMm.y) ? volume.originMm.y : 0;
	const oz = Number.isFinite(volume.originMm.z) ? volume.originMm.z : 0;
	const maxX = ox + (volume.dimensions.width - 1) * volume.spacingMm.x;
	const maxY = oy + (volume.dimensions.height - 1) * volume.spacingMm.y;
	const maxZ = oz + (volume.dimensions.depth - 1) * volume.spacingMm.z;
	return Math.min(
		pt.x - ox,
		maxX - pt.x,
		pt.y - oy,
		maxY - pt.y,
		pt.z - oz,
		maxZ - pt.z,
	);
}

/**
 * Evaluates physical FOV overlap (`in_field`) and edge proximity between two CBCT volumes
 * under `transform4x4` (mapping `movingVolume` mm → `fixedVolume` mm).
 */
export function evaluateCompareOverlap(
	fixedVolume: CbctVoxelVolume | null | undefined,
	movingVolume: CbctVoxelVolume | null | undefined,
	transform4x4: RigidMatrix4x4,
	options?: CompareOverlapOptions,
): CompareOverlapResult {
	if (!isValidVolume(fixedVolume) || !isValidVolume(movingVolume)) {
		return {
			ok: false,
			inField: false,
			isNearBoundary: false,
			overlapRatioFixed: 0,
			overlapRatioMoving: 0,
			overlapRatioMin: 0,
			sharedBoneSamples: 0,
			totalFixedSamples: 0,
			warningRu: "Общей кости на двух КТ слишком мало для надёжного совмещения.",
		};
	}

	const boneThresholdHu = options?.boneThresholdHu ?? DEFAULT_COMPARE_BONE_THRESHOLD_HU;
	const minOverlapRatio = options?.minOverlapRatio ?? 0.15;
	const minSharedBoneSamples = options?.minSharedBoneSamples ?? 5;
	const edgeMarginMm = options?.edgeMarginMm ?? 3.0;
	const res = Math.max(3, Math.min(17, Math.floor(options?.gridResolution ?? 9)));

	const inv = invertRigidMatrix4x4(transform4x4);

	// 1. Sample fixed volume grid → transform into moving frame
	let fixedInMovingCount = 0;
	let sharedBoneSamples = 0;
	const totalSamples = res * res * res;

	const fox = Number.isFinite(fixedVolume.originMm.x) ? fixedVolume.originMm.x : 0;
	const foy = Number.isFinite(fixedVolume.originMm.y) ? fixedVolume.originMm.y : 0;
	const foz = Number.isFinite(fixedVolume.originMm.z) ? fixedVolume.originMm.z : 0;
	const fSpanX = Math.max(0, (fixedVolume.dimensions.width - 1) * fixedVolume.spacingMm.x);
	const fSpanY = Math.max(0, (fixedVolume.dimensions.height - 1) * fixedVolume.spacingMm.y);
	const fSpanZ = Math.max(0, (fixedVolume.dimensions.depth - 1) * fixedVolume.spacingMm.z);

	for (let iz = 0; iz < res; iz++) {
		const fz = foz + (fSpanZ * iz) / (res - 1);
		for (let iy = 0; iy < res; iy++) {
			const fy = foy + (fSpanY * iy) / (res - 1);
			for (let ix = 0; ix < res; ix++) {
				const fx = fox + (fSpanX * ix) / (res - 1);
				const fPt: Point3D = { x: fx, y: fy, z: fz };
				const mPt = applyTransformToPoint(inv, fPt);
				if (isInsidePhysicalBounds(movingVolume, mPt)) {
					fixedInMovingCount++;
					const fHu = sampleVolumeHuNearest(fixedVolume, fPt);
					const mHu = sampleVolumeHuNearest(movingVolume, mPt);
					if (fHu !== null && mHu !== null && fHu >= boneThresholdHu && mHu >= boneThresholdHu) {
						sharedBoneSamples++;
					}
				}
			}
		}
	}

	// 2. Sample moving volume grid → transform into fixed frame
	let movingInFixedCount = 0;
	const mox = Number.isFinite(movingVolume.originMm.x) ? movingVolume.originMm.x : 0;
	const moy = Number.isFinite(movingVolume.originMm.y) ? movingVolume.originMm.y : 0;
	const moz = Number.isFinite(movingVolume.originMm.z) ? movingVolume.originMm.z : 0;
	const mSpanX = Math.max(0, (movingVolume.dimensions.width - 1) * movingVolume.spacingMm.x);
	const mSpanY = Math.max(0, (movingVolume.dimensions.height - 1) * movingVolume.spacingMm.y);
	const mSpanZ = Math.max(0, (movingVolume.dimensions.depth - 1) * movingVolume.spacingMm.z);

	for (let iz = 0; iz < res; iz++) {
		const mz = moz + (mSpanZ * iz) / (res - 1);
		for (let iy = 0; iy < res; iy++) {
			const my = moy + (mSpanY * iy) / (res - 1);
			for (let ix = 0; ix < res; ix++) {
				const mx = mox + (mSpanX * ix) / (res - 1);
				const fPt = applyTransformToPoint(transform4x4, { x: mx, y: my, z: mz });
				if (isInsidePhysicalBounds(fixedVolume, fPt)) {
					movingInFixedCount++;
				}
			}
		}
	}

	const overlapRatioFixed = fixedInMovingCount / totalSamples;
	const overlapRatioMoving = movingInFixedCount / totalSamples;
	const overlapRatioMin = Math.min(overlapRatioFixed, overlapRatioMoving);

	const centerInFixed = options?.targetCenterMm ?? {
		x: fox + fSpanX * 0.5,
		y: foy + fSpanY * 0.5,
		z: foz + fSpanZ * 0.5,
	};
	const centerInMoving = applyTransformToPoint(inv, centerInFixed);
	const edgeDistMm = minDistanceToVolumeEdgeMm(movingVolume, centerInMoving);
	const isNearBoundary = edgeDistMm >= 0 && edgeDistMm < edgeMarginMm;

	const insufficient =
		overlapRatioFixed < minOverlapRatio ||
		overlapRatioMoving < minOverlapRatio ||
		sharedBoneSamples < minSharedBoneSamples;

	if (insufficient) {
		return {
			ok: false,
			inField: false,
			isNearBoundary: false,
			overlapRatioFixed,
			overlapRatioMoving,
			overlapRatioMin,
			sharedBoneSamples,
			totalFixedSamples: totalSamples,
			warningRu: "Общей кости на двух КТ слишком мало для надёжного совмещения.",
		};
	}

	return {
		ok: true,
		inField: true,
		isNearBoundary,
		overlapRatioFixed,
		overlapRatioMoving,
		overlapRatioMin,
		sharedBoneSamples,
		totalFixedSamples: totalSamples,
		warningRu: isNearBoundary ? "Эта область у края поля второй КТ." : null,
	};
}

// ─── Exact 2D Euclidean Signed Distance Transform (Felzenszwalb-Huttenlocher) ─

const INF_DIST = 1e18;

function edt1d(f: Float32Array, n: number, d: Float32Array, v: Int32Array, z: Float32Array): void {
	let k = 0;
	v[0] = 0;
	z[0] = -INF_DIST;
	z[1] = INF_DIST;

	for (let q = 1; q < n; q++) {
		const fq = f[q] ?? INF_DIST;
		let s = 0;
		for (;;) {
			const vk = v[k] ?? 0;
			const fvk = f[vk] ?? INF_DIST;
			s = ((fq + q * q) - (fvk + vk * vk)) / (2 * q - 2 * vk);
			if (s <= (z[k] ?? -INF_DIST) && k > 0) {
				k--;
			} else {
				break;
			}
		}
		k++;
		v[k] = q;
		z[k] = s;
		z[k + 1] = INF_DIST;
	}

	k = 0;
	for (let q = 0; q < n; q++) {
		while ((z[k + 1] ?? INF_DIST) < q) {
			k++;
		}
		const vk = v[k] ?? 0;
		const diff = q - vk;
		d[q] = diff * diff + (f[vk] ?? INF_DIST);
	}
}

function computeSquaredEdt2d(
	mask: Uint8Array,
	width: number,
	height: number,
	targetVal: 0 | 1,
	spacingX: number,
	spacingY: number,
): Float32Array {
	const total = width * height;
	const grid = new Float32Array(total);
	const sxSq = spacingX * spacingX;
	const sySq = spacingY * spacingY;

	for (let i = 0; i < total; i++) {
		grid[i] = mask[i] === targetVal ? 0 : INF_DIST;
	}

	const maxDim = Math.max(width, height);
	const f = new Float32Array(maxDim);
	const d = new Float32Array(maxDim);
	const v = new Int32Array(maxDim);
	const z = new Float32Array(maxDim + 1);

	// Pass 1: columns (Y axis scaled by sy^2)
	for (let x = 0; x < width; x++) {
		for (let y = 0; y < height; y++) {
			f[y] = (grid[y * width + x] ?? INF_DIST) / sySq;
		}
		edt1d(f, height, d, v, z);
		for (let y = 0; y < height; y++) {
			grid[y * width + x] = (d[y] ?? INF_DIST) * sySq;
		}
	}

	// Pass 2: rows (X axis scaled by sx^2)
	for (let y = 0; y < height; y++) {
		const rowOff = y * width;
		for (let x = 0; x < width; x++) {
			f[x] = (grid[rowOff + x] ?? INF_DIST) / sxSq;
		}
		edt1d(f, width, d, v, z);
		for (let x = 0; x < width; x++) {
			grid[rowOff + x] = (d[x] ?? INF_DIST) * sxSq;
		}
	}

	// In-place sqrt reuses grid Float32Array (-66.7% RAM vs separate Float64Array + Float32Array)
	for (let i = 0; i < total; i++) {
		grid[i] = Math.sqrt(grid[i] ?? INF_DIST);
	}
	return grid;
}

function computeSignedDistanceField2d(
	slice: CompareSlice2D,
	boneThresholdHu: number,
	spacingX: number,
	spacingY: number,
): Float32Array {
	const { width, height, data } = slice;
	const n = width * height;
	const mask = new Uint8Array(n);
	let hasBone = false;
	let hasBg = false;

	for (let i = 0; i < n; i++) {
		const isBone = (data[i] ?? -1024) >= boneThresholdHu;
		mask[i] = isBone ? 1 : 0;
		if (isBone) hasBone = true;
		else hasBg = true;
	}

	if (!hasBone) {
		const out = new Float32Array(n);
		out.fill(Number.POSITIVE_INFINITY);
		return out;
	}
	if (!hasBg) {
		const out = new Float32Array(n);
		out.fill(Number.NEGATIVE_INFINITY);
		return out;
	}

	const distToBone = computeSquaredEdt2d(mask, width, height, 1, spacingX, spacingY);
	const distToBg = computeSquaredEdt2d(mask, width, height, 0, spacingX, spacingY);

	const sdf = new Float32Array(n);
	// Center zero-isosurface halfway between boundary voxels to avoid 1-voxel bias on bone shift diffs
	const halfStep = 0.5 * Math.min(spacingX, spacingY);
	for (let i = 0; i < n; i++) {
		// Negative inside bone, positive outside bone
		sdf[i] =
			mask[i] === 1
				? -Math.max(0, (distToBg[i] ?? 0) - halfStep)
				: Math.max(0, (distToBone[i] ?? 0) - halfStep);
	}
	return sdf;
}

function sampleBilinear(field: Float32Array, width: number, height: number, x: number, y: number): number {
	const x0 = Math.floor(x);
	const y0 = Math.floor(y);
	const x1 = Math.min(width - 1, x0 + 1);
	const y1 = Math.min(height - 1, y0 + 1);
	const fx = x - x0;
	const fy = y - y0;
	const v00 = field[y0 * width + x0] ?? 0;
	const v10 = field[y0 * width + x1] ?? 0;
	const v01 = field[y1 * width + x0] ?? 0;
	const v11 = field[y1 * width + x1] ?? 0;
	const top = v00 * (1 - fx) + v10 * fx;
	const bot = v01 * (1 - fx) + v11 * fx;
	return top * (1 - fy) + bot * fy;
}

/**
 * Computes a 2D signed bone-surface distance difference map (mm) and RMSE between
 * a `fixedSlice` and `movingSlice` under rigid `transform4x4` (moving → fixed).
 * Positive values indicate bone gain in `movingSlice`; negative values indicate resorption.
 */
export function computeSignedDistanceMapSlice(
	fixedSlice: CompareSlice2D,
	movingSlice: CompareSlice2D,
	transform: RigidMatrix4x4,
	spacing: CompareSliceSpacing2D,
	options?: SignedDistanceMapOptions,
): SignedDistanceMapSliceResult {
	const { width, height } = fixedSlice;
	const n = width * height;
	const signedDistancesMm = new Float32Array(n);
	signedDistancesMm.fill(Number.NaN);

	if (
		width <= 0 ||
		height <= 0 ||
		movingSlice.width <= 0 ||
		movingSlice.height <= 0 ||
		spacing.x <= 0 ||
		spacing.y <= 0 ||
		!Number.isFinite(spacing.x) ||
		!Number.isFinite(spacing.y)
	) {
		return {
			width,
			height,
			signedDistancesMm,
			rmseMm: Number.NaN,
			meanAbsDistanceMm: Number.NaN,
			maxGainMm: 0,
			maxResorptionMm: 0,
			validPixelCount: 0,
			inFieldFraction: 0,
		};
	}

	const boneThresholdHu = options?.boneThresholdHu ?? DEFAULT_COMPARE_BONE_THRESHOLD_HU;
	const fixedSdf = computeSignedDistanceField2d(fixedSlice, boneThresholdHu, spacing.x, spacing.y);
	const movingSdf = computeSignedDistanceField2d(movingSlice, boneThresholdHu, spacing.x, spacing.y);
	const inv = invertRigidMatrix4x4(transform);
	const zMm = fixedSlice.zMm ?? 0;

	let sumSq = 0;
	let sumAbs = 0;
	let maxGainMm = 0;
	let maxResorptionMm = 0;
	let validPixelCount = 0;

	for (let y = 0; y < height; y++) {
		const fyMm = y * spacing.y;
		for (let x = 0; x < width; x++) {
			const fxMm = x * spacing.x;
			const mPt = applyTransformToPoint(inv, { x: fxMm, y: fyMm, z: zMm });
			const mx = mPt.x / spacing.x;
			const my = mPt.y / spacing.y;

			if (mx < 0 || mx > movingSlice.width - 1 || my < 0 || my > movingSlice.height - 1) {
				continue;
			}

			const dFixed = fixedSdf[y * width + x] ?? 0;
			const dMoving = sampleBilinear(movingSdf, movingSlice.width, movingSlice.height, mx, my);
			if (!Number.isFinite(dFixed) || !Number.isFinite(dMoving)) {
				continue;
			}

			// Positive = bone gain (moving bone extends past fixed); Negative = resorption
			const diff = dFixed - dMoving;
			signedDistancesMm[y * width + x] = diff;
			sumSq += diff * diff;
			sumAbs += Math.abs(diff);
			if (diff > maxGainMm) maxGainMm = diff;
			if (diff < maxResorptionMm) maxResorptionMm = diff;
			validPixelCount++;
		}
	}

	return {
		width,
		height,
		signedDistancesMm,
		rmseMm: validPixelCount > 0 ? Math.sqrt(sumSq / validPixelCount) : Number.NaN,
		meanAbsDistanceMm: validPixelCount > 0 ? sumAbs / validPixelCount : Number.NaN,
		maxGainMm,
		maxResorptionMm,
		validPixelCount,
		inFieldFraction: n > 0 ? validPixelCount / n : 0,
	};
}

// ─── Single-Tooth Axis Movement Delta ("Before -> After") ───────────────────

export type ToothVec3Mm = readonly [number, number, number];

/** Поза оси отдельного зуба в физических мм (система совмещённой КТ). */
export interface ToothAxisPoseMm {
	readonly toothFdi: number;
	readonly crownCenterMm: ToothVec3Mm;
	readonly apexMm: ToothVec3Mm;
	/** Вектор длинной оси (апекс → коронка). */
	readonly longAxisUnit: ToothVec3Mm;
}

/** Дополнительные параметры надёжности оценки сдвига зуба (`compare.tooth`). */
export interface ToothMovementDeltaOptions {
	/** Внешний разброс (мм), например по повторным локальным совмещениям зуба. */
	readonly spreadMm?: number | undefined;
	/** Повторные оценки вектора смещения коронки (мм) для LOO/MAD-отсева выбросов и расчёта `spreadMm`. */
	readonly candidateCrownDeltasMm?: readonly ToothVec3Mm[] | undefined;
	/** Порог надёжности `sure` (по умолчанию `0.5` мм). */
	readonly sureSpreadThresholdMm?: number | undefined;
}

/** Сводка 3D-смещения и наклона отдельного зуба между двумя КТ («До → После»). */
export interface ToothMovementDeltaResult {
	readonly toothFdi: number;
	readonly crownShiftMm: number;
	readonly apexShiftMm: number;
	readonly crownDeltaMm: ToothVec3Mm;
	readonly apexDeltaMm: ToothVec3Mm;
	readonly tipTorqueAngleDeg: number;
	/** Разброс (мм) по оценкам положения или LOO-кандидатам. */
	readonly spreadMm?: number | undefined;
	/** Надёжно ли измерение по порогу `spread < 0.5 мм` (из Oraxis `compare.tooth`). */
	readonly sure?: boolean | undefined;
	/** Число отсеянных выбросов среди повторных замеров. */
	readonly outliersFilteredCount?: number | undefined;
}

function roundTo2(value: number): number {
	return Number.isFinite(value) ? Number(value.toFixed(2)) : 0;
}

function isFiniteVec3(v: ToothVec3Mm): boolean {
	return Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);
}

function filterToothDeltaCandidatesRobust(candidates: readonly ToothVec3Mm[]): {
	delta: ToothVec3Mm;
	spreadMm: number;
	outliersFilteredCount: number;
} | null {
	const valid = candidates.filter(isFiniteVec3);
	if (valid.length < 2) return null;

	const xs = valid.map((c) => c[0]).sort((a, b) => a - b);
	const ys = valid.map((c) => c[1]).sort((a, b) => a - b);
	const zs = valid.map((c) => c[2]).sort((a, b) => a - b);
	const mid = valid.length >>> 1;
	const medX = valid.length % 2 === 1 ? (xs[mid] ?? 0) : ((xs[mid - 1] ?? 0) + (xs[mid] ?? 0)) * 0.5;
	const medY = valid.length % 2 === 1 ? (ys[mid] ?? 0) : ((ys[mid - 1] ?? 0) + (ys[mid] ?? 0)) * 0.5;
	const medZ = valid.length % 2 === 1 ? (zs[mid] ?? 0) : ((zs[mid - 1] ?? 0) + (zs[mid] ?? 0)) * 0.5;

	const dists = valid.map((c) => Math.hypot(c[0] - medX, c[1] - medY, c[2] - medZ));
	const sortedDists = dists.slice().sort((a, b) => a - b);
	const medDist = sortedDists.length % 2 === 1
		? (sortedDists[mid] ?? 0)
		: ((sortedDists[mid - 1] ?? 0) + (sortedDists[mid] ?? 0)) * 0.5;
	const cutoff = valid.length >= 4 ? 2.5 * Math.max(medDist, 0.05) : Number.POSITIVE_INFINITY;

	const inliers: ToothVec3Mm[] = [];
	for (let i = 0; i < valid.length; i++) {
		const c = valid[i];
		const d = dists[i] ?? 0;
		if (c && d <= cutoff) inliers.push(c);
	}
	const kept = inliers.length >= 2 ? inliers : valid;

	let sx = 0;
	let sy = 0;
	let sz = 0;
	for (const c of kept) {
		sx += c[0];
		sy += c[1];
		sz += c[2];
	}
	const mx = sx / kept.length;
	const my = sy / kept.length;
	const mz = sz / kept.length;
	let maxSpread = 0;
	for (const c of kept) {
		const d = Math.hypot(c[0] - mx, c[1] - my, c[2] - mz);
		if (d > maxSpread) maxSpread = d;
	}

	return {
		delta: [mx, my, mz],
		spreadMm: maxSpread,
		outliersFilteredCount: valid.length - kept.length,
	};
}

/**
 * Рассчитывает смещение коронки, апекса (мм) и изменение угла наклона (°)
 * отдельного зуба между двумя совмещёнными исследованиями КЛКТ.
 * При передаче `options` также оценивает `sure: spread < 0.5 мм` (из Oraxis `compare.tooth`).
 */
export function computeToothMovementDelta(
	before: ToothAxisPoseMm,
	after: ToothAxisPoseMm,
	options?: ToothMovementDeltaOptions,
): ToothMovementDeltaResult {
	let cdx = after.crownCenterMm[0] - before.crownCenterMm[0];
	let cdy = after.crownCenterMm[1] - before.crownCenterMm[1];
	let cdz = after.crownCenterMm[2] - before.crownCenterMm[2];
	const adx = after.apexMm[0] - before.apexMm[0];
	const ady = after.apexMm[1] - before.apexMm[1];
	const adz = after.apexMm[2] - before.apexMm[2];

	const inputsFinite =
		isFiniteVec3(before.crownCenterMm) &&
		isFiniteVec3(after.crownCenterMm) &&
		isFiniteVec3(before.apexMm) &&
		isFiniteVec3(after.apexMm) &&
		isFiniteVec3(before.longAxisUnit) &&
		isFiniteVec3(after.longAxisUnit);

	const sureThreshold =
		options?.sureSpreadThresholdMm !== undefined &&
		Number.isFinite(options.sureSpreadThresholdMm) &&
		options.sureSpreadThresholdMm > 0
			? options.sureSpreadThresholdMm
			: TOOTH_MOVEMENT_SURE_SPREAD_MM;

	let spreadMm: number | undefined;
	let sure: boolean | undefined;
	let outliersFilteredCount: number | undefined;

	if (options?.candidateCrownDeltasMm && options.candidateCrownDeltasMm.length >= 2) {
		const filtered = filterToothDeltaCandidatesRobust(options.candidateCrownDeltasMm);
		if (filtered) {
			cdx = filtered.delta[0];
			cdy = filtered.delta[1];
			cdz = filtered.delta[2];
			spreadMm = roundTo2(filtered.spreadMm);
			sure = inputsFinite && filtered.spreadMm < sureThreshold;
			outliersFilteredCount = filtered.outliersFilteredCount;
		}
	}

	if (options?.spreadMm !== undefined) {
		const rawSpread = options.spreadMm;
		if (Number.isFinite(rawSpread) && rawSpread >= 0) {
			spreadMm = roundTo2(rawSpread);
			sure = inputsFinite && rawSpread < sureThreshold;
		} else {
			sure = false;
		}
	} else if (!inputsFinite) {
		sure = false;
	}

	const dot =
		before.longAxisUnit[0] * after.longAxisUnit[0] +
		before.longAxisUnit[1] * after.longAxisUnit[1] +
		before.longAxisUnit[2] * after.longAxisUnit[2];
	const normA = Math.hypot(before.longAxisUnit[0], before.longAxisUnit[1], before.longAxisUnit[2]);
	const normB = Math.hypot(after.longAxisUnit[0], after.longAxisUnit[1], after.longAxisUnit[2]);
	const cosTheta =
		normA > 1e-6 && normB > 1e-6 && Number.isFinite(dot)
			? Math.max(-1, Math.min(1, dot / (normA * normB)))
			: 1;

	return {
		toothFdi: before.toothFdi,
		crownShiftMm: roundTo2(Math.hypot(cdx, cdy, cdz)),
		apexShiftMm: roundTo2(Math.hypot(adx, ady, adz)),
		crownDeltaMm: [roundTo2(cdx), roundTo2(cdy), roundTo2(cdz)],
		apexDeltaMm: [roundTo2(adx), roundTo2(ady), roundTo2(adz)],
		tipTorqueAngleDeg: roundTo2((Math.acos(cosTheta) * 180) / Math.PI),
		...(spreadMm !== undefined ? { spreadMm } : {}),
		...(sure !== undefined ? { sure } : {}),
		...(outliersFilteredCount !== undefined ? { outliersFilteredCount } : {}),
	};
}

/**
 * Человечная русская сводка сдвига и наклона зуба для карточки сравнения «До → После».
 */
export function formatToothMovementDeltaRu(delta: ToothMovementDeltaResult): string {
	const crown = delta.crownShiftMm.toFixed(1).replace(".", ",");
	const apex = delta.apexShiftMm.toFixed(1).replace(".", ",");
	const angle = delta.tipTorqueAngleDeg.toFixed(1).replace(".", ",");
	const uncertaintySuffix =
		delta.sure === false ? " — низкая точность, перепроверьте на срезах" : "";
	const isNegligible =
		delta.crownShiftMm < 0.1 && delta.apexShiftMm < 0.1 && delta.tipTorqueAngleDeg < 0.5;
	if (isNegligible) {
		return `Зуб ${delta.toothFdi}: без заметного смещения (коронка ${crown} мм, апекс ${apex} мм, наклон ${angle}°)${uncertaintySuffix}.`;
	}
	return `Зуб ${delta.toothFdi}: коронка ${crown} мм, апекс ${apex} мм, наклон ${angle}°${uncertaintySuffix}.`;
}
