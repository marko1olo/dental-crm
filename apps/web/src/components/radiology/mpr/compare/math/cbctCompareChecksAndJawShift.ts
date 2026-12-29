/**
 * cbctCompareChecksAndJawShift.ts — `compare.pyd::checks`, skull/jaw bone selectors
 * (`STABLE`, `jaw_bone`, `chin`), LOO-Kabsch jaw shift wrapper (`MANDIBLE`), `cmpteeth.pyd`
 * anthropometry (`BOOK`/`CROWN`), local `(o, m, v, u)` kinematics with Shepperd quaternion,
 * and translation-only local tooth shift ICP (`compare.pyd::tooth._shift`).
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Владислав Фисенко, Юрий Понык (разработчики программ Oraxis)
 * Source reference: Oraxis CT 0.4.9 (`compare.pyd`, `cmp3d.pyd`, `cmpteeth.pyd`),
 * license SHA-256: `af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5`.
 * Full MIT notice with decompilation permission: `research/oraxis_ct_reference/ORAXIS_MIT_LICENSE.txt`.
 *
 * Reuses SSOT `evaluateVolumeCompareChecks` and `evaluateMandibleKinematics` from
 * `cbctVolumeCompare.ts` without duplicating Kabsch or compatibility logic.
 */

import type { Point3D } from "../../../cbctMprMath";
import {
	MANDIBLE_LANDMARK_LABELS,
	TOOTH_MOVEMENT_SURE_SPREAD_MM,
	applyTransformToPoint,
	evaluateMandibleKinematics,
	evaluateVolumeCompareChecks,
	type MandibleKinematicsOptions,
	type MandibleKinematicsResult,
	type MandibleLandmarkLabel,
	type MandibleLandmarkMap,
	type RigidMatrix4x4,
	type VolumeCompareCheckWarning,
	type VolumeCompareMeta,
} from "../../cbctVolumeCompare";
import { computeMedianInPlace, type SurfaceCloudWithNormals } from "./cbctPointToPlaneAndHuberNcc";

// ─── Exact Constants from `compare.pyd` & `cmp3d.pyd` ─────────────────────────

/** 11 stable cranial-base landmarks (`compare.pyd::STABLE`). */
export const STABLE_SKULL_LANDMARKS = [
	"S", "N", "Ba", "OrL", "OrR", "PoL", "PoR", "PtL", "PtR", "Si", "CG",
] as const;

export type StableSkullLandmarkLabel = (typeof STABLE_SKULL_LANDMARKS)[number];

export const PALATE_UP_MM = 8.0;
export const CONDYLE_EXCLUSION_RADIUS_MM = 18.0;
export const CHIN_RADIUS_MM = 20.0;
export const CHIN_HEIGHT_MM = 40.0;
export const CHIN_HALF_WIDTH_MM = 22.0;
export const JAW_MIN_IN_FIELD_RATIO = 0.1;
export const JAW_MIN_NON_TOOTH_POINTS = 3000;
export const DEFAULT_TOOTH_EXCLUSION_GAP_MM = 5.0;

export const ABOVE_OCCLUSION_MIN_MM: Readonly<Record<"OrR" | "OrL" | "PoR" | "PoL" | "S" | "N", number>> = {
	OrR: 18.0,
	OrL: 18.0,
	PoR: 18.0,
	PoL: 18.0,
	S: 38.0,
	N: 43.0,
};

export const JAW_REGION_SPOTS = {
	upper: ["ANS", "PNS"] as const,
	lower: ["Me", "CoR", "CoL"] as const,
} as const;

export const NO_SKULL_BASE_WARNING_RU =
	"Основания черепа в общем поле двух КТ нет: совместить по нему нельзя.";

export type CompareRegistrationRegion = "skull" | "upper" | "lower";

export interface JawRegionLandmarks extends MandibleLandmarkMap {
	readonly ANS?: Point3D | null | undefined;
	readonly PNS?: Point3D | null | undefined;
	readonly occlusalZMm?: number | null | undefined;
	readonly palateZMm?: number | null | undefined;
}

export interface JawBoneSelectionOptions {
	readonly toothCentersMm?: readonly Point3D[] | undefined;
	readonly toothGapMm?: number | undefined;
	readonly inFieldMask?: ArrayLike<number> | undefined;
	readonly minNonToothPoints?: number | undefined;
	readonly minInFieldRatio?: number | undefined;
}

export interface JawBoneSelectionResult {
	readonly ok: boolean;
	readonly role: "upper" | "lower";
	readonly cloud: SurfaceCloudWithNormals;
	readonly inFieldRatio: number;
	readonly excludedToothCount: number;
	readonly warningRu: string | null;
}

// ─── Exact Constants from `cmpteeth.pyd` ──────────────────────────────────────

/** Crown heights (mm) for incisors..third molars (1..8). */
export const CROWN_HEIGHT_UPPER_MM = [10.5, 9.0, 10.0, 8.5, 8.5, 7.5, 7.0, 6.5] as const;
export const CROWN_HEIGHT_LOWER_MM = [9.0, 9.5, 11.0, 8.5, 8.0, 7.5, 7.0, 7.0] as const;

/** Anatomical textbook tooth dimensions `[lengthMm, mesioDistalMm, buccoLingualMm]` for teeth 1..8. */
export const TOOTH_BOOK_UPPER_MM: readonly (readonly [number, number, number])[] = [
	[23.5, 8.5, 7.0],
	[22.0, 6.5, 6.0],
	[27.0, 7.5, 8.0],
	[22.5, 7.0, 9.0],
	[22.5, 7.0, 9.0],
	[20.0, 10.0, 11.0],
	[19.0, 9.0, 11.0],
	[17.5, 8.5, 10.0],
];

export const TOOTH_BOOK_LOWER_MM: readonly (readonly [number, number, number])[] = [
	[21.5, 5.0, 6.0],
	[23.5, 5.5, 6.5],
	[27.0, 7.0, 7.5],
	[22.5, 7.0, 7.5],
	[22.5, 7.0, 8.0],
	[21.5, 11.0, 10.5],
	[20.0, 10.5, 10.0],
	[18.0, 10.0, 9.5],
];

export const ARCH_BACK_UPPER_DEG = [9, 27, 52, 69, 74, 77, 78, 78] as const;
export const ARCH_BACK_LOWER_DEG = [9, 26, 46, 63, 71, 74, 75, 75] as const;
export const TOOTH_SLOPE_DEG = [8.0, 5.0, 3.0] as const;
export const LYING_AXIS_LIMITS = { maxTiltDeg: 50.0, minElongationRatio: 1.3 } as const;
export const ARCH_KNOT_MM = 12.0;
export const TOOTH_CROP_RADIUS_MM = 6.0;
export const TOOTH_LEVEL_FRACTION = 0.75;

export const LOCAL_TOOTH_ICP_DIST_START_MM = 4.0;
export const LOCAL_TOOTH_ICP_DIST_END_MM = 1.0;
export const LOCAL_TOOTH_ICP_MIN_DOT = 0.5;
export const LOCAL_TOOTH_ICP_MIN_COUNT = 80;
export const LOCAL_TOOTH_ICP_MAD_FACTOR = 2.5;
export const LOCAL_TOOTH_ICP_STOP_MM = 0.001;

// ─── Compatibility Checks Wrapper (`compare.pyd::checks`) ─────────────────────

/**
 * Evaluates non-blocking compatibility warnings between two CBCT studies (`before`, `after`),
 * delegating directly to SSOT `evaluateVolumeCompareChecks`.
 */
export function evaluateCompareStudyChecks(
	beforeMeta: VolumeCompareMeta | null | undefined,
	afterMeta: VolumeCompareMeta | null | undefined,
): VolumeCompareCheckWarning[] {
	return evaluateVolumeCompareChecks(beforeMeta, afterMeta);
}

// ─── Skull Base & Jaw Region Bone Filtering (`stable`, `chin`, `jaw_bone`) ────

function isFinitePt(p: Point3D | null | undefined): p is Point3D {
	return Boolean(p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
}

function isNearAnyPoint(p: Point3D, centers: readonly Point3D[], radiusMm: number): boolean {
	const rSq = radiusMm * radiusMm;
	for (const c of centers) {
		const dx = p.x - c.x;
		const dy = p.y - c.y;
		const dz = p.z - c.z;
		if (dx * dx + dy * dy + dz * dz < rSq) return true;
	}
	return false;
}

/**
 * Excludes condylar regions (`CONDYLE_EXCLUSION_RADIUS_MM = 18 mm` around `CoR`/`CoL`) and
 * keeps points above `palateZMm + PALATE_UP_MM` (8 mm) when landmarks are provided (`compare.pyd::stable`).
 */
export function filterStableSkullBonePoints(
	cloud: SurfaceCloudWithNormals,
	landmarks?: JawRegionLandmarks | null | undefined,
): SurfaceCloudWithNormals {
	if (!landmarks || cloud.points.length === 0) return cloud;
	const condyles: Point3D[] = [];
	if (isFinitePt(landmarks.CoR)) condyles.push(landmarks.CoR);
	if (isFinitePt(landmarks.CoL)) condyles.push(landmarks.CoL);
	const minZ = typeof landmarks.palateZMm === "number" && Number.isFinite(landmarks.palateZMm)
		? landmarks.palateZMm + PALATE_UP_MM
		: null;
	if (condyles.length === 0 && minZ === null) return cloud;

	const points: Point3D[] = [];
	const normals: Point3D[] = [];
	for (let i = 0; i < cloud.points.length; i++) {
		const p = cloud.points[i];
		const n = cloud.normals[i];
		if (!p || !n) continue;
		if (minZ !== null && p.z < minZ) continue;
		if (condyles.length > 0 && isNearAnyPoint(p, condyles, CONDYLE_EXCLUSION_RADIUS_MM)) continue;
		points.push(p);
		normals.push(n);
	}
	return { points, normals };
}

/**
 * Selects maxillary (`upper`: `ANS`/`PNS` box) or mandibular (`lower`: `chin` 40/22 mm band)
 * bone points outside teeth (`cmp3d.pyd::jaw_bone` + `compare.pyd::chin`).
 */
export function selectJawBonePoints(
	cloud: SurfaceCloudWithNormals,
	role: "upper" | "lower",
	landmarks: JawRegionLandmarks | null | undefined,
	options?: JawBoneSelectionOptions,
): JawBoneSelectionResult {
	const toothCenters = options?.toothCentersMm ?? [];
	const gapMm = options?.toothGapMm ?? DEFAULT_TOOTH_EXCLUSION_GAP_MM;
	const minNonTooth = Math.max(20, Math.floor(options?.minNonToothPoints ?? JAW_MIN_NON_TOOTH_POINTS));
	const minInField = options?.minInFieldRatio ?? JAW_MIN_IN_FIELD_RATIO;

	if (role === "upper" && !isFinitePt(landmarks?.ANS)) {
		return {
			ok: false,
			role,
			cloud: { points: [], normals: [] },
			inFieldRatio: 0,
			excludedToothCount: 0,
			warningRu: "Не найдена передняя носовая ость: совместить по верхней челюсти нельзя.",
		};
	}
	if (role === "lower" && !isFinitePt(landmarks?.Me) && !isFinitePt(landmarks?.Pog) && !isFinitePt(landmarks?.Gn)) {
		return {
			ok: false,
			role,
			cloud: { points: [], normals: [] },
			inFieldRatio: 0,
			excludedToothCount: 0,
			warningRu: "Не найдены ориентиры подбородка: совместить по нижней челюсти нельзя.",
		};
	}

	const regionPts: Point3D[] = [];
	const regionNrm: Point3D[] = [];
	const keepPts: Point3D[] = [];
	const keepNrm: Point3D[] = [];
	let inFieldHits = 0;
	let excludedToothCount = 0;

	const ans = landmarks?.ANS ?? null;
	const chinAnchor = isFinitePt(landmarks?.Me)
		? landmarks.Me
		: (isFinitePt(landmarks?.Gn) ? landmarks.Gn : (landmarks?.Pog ?? null));

	for (let i = 0; i < cloud.points.length; i++) {
		const p = cloud.points[i];
		const n = cloud.normals[i];
		if (!p || !n) continue;

		let insideRegion = false;
		if (role === "upper" && ans) {
			// Maxilla box relative to ANS (`cmp3d.pyd::jaw_bone`): z ∈ [0, 32], |lat| < 42, ap ∈ (-62, 6).
			const lat = p.x - ans.x;
			const ap = p.y - ans.y;
			const dz = p.z - ans.z;
			insideRegion = dz >= 0 && dz <= 32 && Math.abs(lat) < 42 && ap > -62 && ap < 6;
		} else if (role === "lower" && chinAnchor) {
			// Chin band (`compare.pyd::chin` 40/22 mm + `cmp3d.pyd::CHIN` 20 mm around Me).
			const lat = Math.abs(p.x - chinAnchor.x);
			const dz = p.z - chinAnchor.z;
			const distMe = Math.hypot(p.x - chinAnchor.x, p.y - chinAnchor.y, dz);
			insideRegion = (lat <= CHIN_HALF_WIDTH_MM && dz >= -5 && dz <= CHIN_HEIGHT_MM) || distMe <= CHIN_RADIUS_MM;
		}
		if (!insideRegion) continue;

		regionPts.push(p);
		regionNrm.push(n);
		if (!options?.inFieldMask || (options.inFieldMask[i] ?? 0) !== 0) {
			inFieldHits++;
		}
		if (toothCenters.length > 0 && isNearAnyPoint(p, toothCenters, gapMm)) {
			excludedToothCount++;
			continue;
		}
		keepPts.push(p);
		keepNrm.push(n);
	}

	const inFieldRatio = regionPts.length > 0 ? inFieldHits / regionPts.length : 0;
	if (regionPts.length === 0 || inFieldRatio < minInField) {
		return {
			ok: false,
			role,
			cloud: { points: [], normals: [] },
			inFieldRatio,
			excludedToothCount,
			warningRu: "Этой челюсти в поле другой КТ почти нет.",
		};
	}
	if (keepPts.length < minNonTooth) {
		return {
			ok: false,
			role,
			cloud: { points: keepPts, normals: keepNrm },
			inFieldRatio,
			excludedToothCount,
			warningRu: "Кости челюсти вне зубов слишком мало для совмещения.",
		};
	}
	return {
		ok: true,
		role,
		cloud: { points: keepPts, normals: keepNrm },
		inFieldRatio,
		excludedToothCount,
		warningRu: null,
	};
}

// ─── LOO-Kabsch Jaw Shift Wrapper (`compare.pyd::jaw`) ───────────────────────

export interface JawShiftLooKabschResult extends MandibleKinematicsResult {
	readonly landmarkCount: number;
	readonly region: CompareRegistrationRegion;
}

/**
 * Computes 8-landmark mandibular rigid shift (`Me, Pog, Gn, B, GoR, GoL, CoR, CoL`) with
 * Leave-One-Out Kabsch outlier rejection (`det(R) = +1`), reusing SSOT `evaluateMandibleKinematics`.
 */
export function computeJawShiftLooKabsch(
	beforeLandmarks: MandibleLandmarkMap | null | undefined,
	afterLandmarks: MandibleLandmarkMap | null | undefined,
	options?: MandibleKinematicsOptions & { readonly region?: CompareRegistrationRegion | undefined },
): JawShiftLooKabschResult {
	const base = evaluateMandibleKinematics(beforeLandmarks, afterLandmarks, options);
	let landmarkCount = 0;
	if (beforeLandmarks && afterLandmarks) {
		for (const label of MANDIBLE_LANDMARK_LABELS) {
			if (isFinitePt(beforeLandmarks[label]) && isFinitePt(afterLandmarks[label])) {
				landmarkCount++;
			}
		}
	}
	return {
		...base,
		landmarkCount,
		region: options?.region ?? "lower",
	};
}

export type { MandibleLandmarkLabel };

// ─── `cmpteeth.pyd::move` + Shepperd Quaternion ───────────────────────────────

/** Orthonormal local tooth basis `(origin, mesioDistal, vestibuloOral, longAxis)`. */
export interface ToothLocalAxisFrame {
	readonly originMm: Point3D;
	readonly mesioDistalUnit: Point3D;
	readonly vestibuloOralUnit: Point3D;
	readonly longAxisUnit: Point3D;
}

export interface ToothLocalMoveResult {
	readonly mm: number;
	readonly deltaLocalMm: readonly [number, number, number];
	readonly tipDeg: number;
	readonly torqueDeg: number;
	readonly rotDeg: number;
	readonly turnDeg: number;
	readonly spreadMm?: number | undefined;
	readonly sure?: boolean | undefined;
}

function normalizeVec(v: Point3D): Point3D {
	const len = Math.hypot(v.x, v.y, v.z);
	return len > 1e-9 ? { x: v.x / len, y: v.y / len, z: v.z / len } : { x: 0, y: 0, z: 1 };
}

function dot3(a: Point3D, b: Point3D): number {
	return a.x * b.x + a.y * b.y + a.z * b.z;
}

function wrapDeg180(deg: number): number {
	let a = ((deg + 180) % 360 + 360) % 360 - 180;
	if (a <= -180) a += 360;
	return a;
}

/**
 * Numerically stable Shepperd (1978) conversion from 3×3 rotation matrix (row-major)
 * to unit quaternion `[w, x, y, z]` (`w >= 0`).
 */
export function rotationMatrixToQuaternionShepperd(
	r00: number, r01: number, r02: number,
	r10: number, r11: number, r12: number,
	r20: number, r21: number, r22: number,
): readonly [number, number, number, number] {
	const trace = r00 + r11 + r22;
	let w = 1; let x = 0; let y = 0; let z = 0;
	if (trace > 0) {
		const s = 0.5 / Math.sqrt(trace + 1.0);
		w = 0.25 / s;
		x = (r21 - r12) * s;
		y = (r02 - r20) * s;
		z = (r10 - r01) * s;
	} else if (r00 > r11 && r00 > r22) {
		const s = 2.0 * Math.sqrt(Math.max(1e-12, 1.0 + r00 - r11 - r22));
		w = (r21 - r12) / s;
		x = 0.25 * s;
		y = (r01 + r10) / s;
		z = (r02 + r20) / s;
	} else if (r11 > r22) {
		const s = 2.0 * Math.sqrt(Math.max(1e-12, 1.0 + r11 - r00 - r22));
		w = (r02 - r20) / s;
		x = (r01 + r10) / s;
		y = 0.25 * s;
		z = (r12 + r21) / s;
	} else {
		const s = 2.0 * Math.sqrt(Math.max(1e-12, 1.0 + r22 - r00 - r11));
		w = (r10 - r01) / s;
		x = (r02 + r20) / s;
		y = (r12 + r21) / s;
		z = 0.25 * s;
	}
	const norm = Math.hypot(w, x, y, z);
	if (norm < 1e-12) return [1, 0, 0, 0];
	const sign = w < 0 ? -1 : 1;
	return [(w * sign) / norm, (x * sign) / norm, (y * sign) / norm, (z * sign) / norm];
}

/**
 * Projects a rigid delta transform `D` into a tooth's local orthonormal frame `(o, m, v, u)`
 * (`cmpteeth.pyd::move`), returning linear shift `mm`, `tipDeg`, `torqueDeg`, axial `rotDeg`
 * via Shepperd quaternion, total `turnDeg`, and honesty gate `sure: spreadMm < 0.5 mm`.
 */
export function computeToothLocalMove(
	frame: ToothLocalAxisFrame,
	deltaTransform: RigidMatrix4x4,
	spreadMm?: number | undefined,
): ToothLocalMoveResult {
	const m = normalizeVec(frame.mesioDistalUnit);
	const v = normalizeVec(frame.vestibuloOralUnit);
	const u = normalizeVec(frame.longAxisUnit);

	const movedOrigin = applyTransformToPoint(deltaTransform, frame.originMm);
	const dWorld: Point3D = {
		x: movedOrigin.x - frame.originMm.x,
		y: movedOrigin.y - frame.originMm.y,
		z: movedOrigin.z - frame.originMm.z,
	};
	const dm = dot3(dWorld, m);
	const dv = dot3(dWorld, v);
	const du = dot3(dWorld, u);
	const mm = Math.hypot(dWorld.x, dWorld.y, dWorld.z);

	const applyRot = (vec: Point3D): Point3D => ({
		x: deltaTransform[0] * vec.x + deltaTransform[1] * vec.y + deltaTransform[2] * vec.z,
		y: deltaTransform[4] * vec.x + deltaTransform[5] * vec.y + deltaTransform[6] * vec.z,
		z: deltaTransform[8] * vec.x + deltaTransform[9] * vec.y + deltaTransform[10] * vec.z,
	});
	const mRot = applyRot(m);
	const vRot = applyRot(v);
	const uRot = applyRot(u);

	const radToDeg = 180 / Math.PI;
	const um = dot3(uRot, m);
	const uv = dot3(uRot, v);
	const uu = dot3(uRot, u);
	const tipDeg = Math.hypot(um, uu) >= 0.5 ? wrapDeg180(Math.atan2(um, uu) * radToDeg) : 0;
	const torqueDeg = Math.hypot(uv, uu) >= 0.5 ? wrapDeg180(Math.atan2(uv, uu) * radToDeg) : 0;

	// Local rotation matrix R_local = B^T * R * B with basis columns [m, v, u]
	const l00 = dot3(m, mRot); const l01 = dot3(m, vRot); const l02 = dot3(m, uRot);
	const l10 = dot3(v, mRot); const l11 = dot3(v, vRot); const l12 = dot3(v, uRot);
	const l20 = dot3(u, mRot); const l21 = dot3(u, vRot); const l22 = dot3(u, uRot);
	const [qw, , , qz] = rotationMatrixToQuaternionShepperd(l00, l01, l02, l10, l11, l12, l20, l21, l22);
	const rotDeg = wrapDeg180(2 * Math.atan2(qz, qw) * radToDeg);
	const cosTurn = Math.max(-1, Math.min(1, (l00 + l11 + l22 - 1) * 0.5));
	const turnDeg = Math.acos(cosTurn) * radToDeg;

	const hasSpread = spreadMm !== undefined;
	const sure = hasSpread ? (Number.isFinite(spreadMm) && spreadMm >= 0 && spreadMm < TOOTH_MOVEMENT_SURE_SPREAD_MM) : undefined;
	return {
		mm,
		deltaLocalMm: [dm, dv, du],
		tipDeg,
		torqueDeg,
		rotDeg,
		turnDeg,
		...(hasSpread && Number.isFinite(spreadMm) ? { spreadMm } : {}),
		...(sure !== undefined ? { sure } : {}),
	};
}

// ─── Local Translation-Only Tooth Shift ICP (`compare.pyd::tooth._shift`) ─────

export interface LocalToothShiftOptions {
	readonly maxIterations?: number | undefined;
	readonly distStartMm?: number | undefined;
	readonly distEndMm?: number | undefined;
	readonly normalMinDot?: number | undefined;
	readonly minCount?: number | undefined;
	readonly madFactor?: number | undefined;
	readonly stopMm?: number | undefined;
	readonly spreadMm?: number | undefined;
	readonly signal?: AbortSignal | undefined;
}

export interface LocalToothShiftResult {
	readonly ok: boolean;
	readonly aborted: boolean;
	readonly translationMm: Point3D;
	readonly rmseMm: number;
	readonly spreadMm: number | null;
	readonly sure: boolean;
	readonly inlierCount: number;
	readonly iterations: number;
	readonly converged: boolean;
	readonly warningRu: string | null;
}

function solve3x3(a: Float64Array, b: Float64Array): readonly [number, number, number] | null {
	// Gaussian elimination with partial pivoting on 3x3 normal equations
	const m = new Float64Array(a);
	const r = new Float64Array(b);
	for (let col = 0; col < 3; col++) {
		let piv = col;
		let maxV = Math.abs(m[col * 3 + col] ?? 0);
		for (let row = col + 1; row < 3; row++) {
			const v = Math.abs(m[row * 3 + col] ?? 0);
			if (v > maxV) { maxV = v; piv = row; }
		}
		if (maxV < 1e-10) return null;
		if (piv !== col) {
			for (let k = col; k < 3; k++) {
				const t = m[col * 3 + k] ?? 0;
				m[col * 3 + k] = m[piv * 3 + k] ?? 0;
				m[piv * 3 + k] = t;
			}
			const tb = r[col] ?? 0; r[col] = r[piv] ?? 0; r[piv] = tb;
		}
		const diag = m[col * 3 + col] ?? 0;
		for (let row = col + 1; row < 3; row++) {
			const f = (m[row * 3 + col] ?? 0) / diag;
			for (let k = col + 1; k < 3; k++) m[row * 3 + k] = (m[row * 3 + k] ?? 0) - f * (m[col * 3 + k] ?? 0);
			r[row] = (r[row] ?? 0) - f * (r[col] ?? 0);
		}
	}
	const z = (r[2] ?? 0) / (m[8] ?? 1);
	const y = ((r[1] ?? 0) - (m[5] ?? 0) * z) / (m[4] ?? 1);
	const x = ((r[0] ?? 0) - (m[1] ?? 0) * y - (m[2] ?? 0) * z) / (m[0] ?? 1);
	if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
	return [x, y, z];
}

/**
 * Translation-only local point-to-plane ICP for a single tooth (`compare.pyd::tooth._shift`):
 * `iters = 40`, `distance_upper_bound`: `4.0 -> 1.0 mm`, `dot(N1, N2) > 0.5`, `minCount = 80`,
 * MAD `2.5`, stop `||Δt|| < 0.001 mm`.
 */
export function localToothShiftIcp(
	fixedPts: readonly Point3D[],
	fixedNormals: readonly Point3D[],
	movingPts: readonly Point3D[],
	movingNormals: readonly Point3D[],
	options?: LocalToothShiftOptions,
): LocalToothShiftResult {
	if (options?.signal?.aborted) {
		return { ok: false, aborted: true, translationMm: { x: 0, y: 0, z: 0 }, rmseMm: Number.POSITIVE_INFINITY, spreadMm: null, sure: false, inlierCount: 0, iterations: 0, converged: false, warningRu: "Расчёт смещения зуба отменён." };
	}
	const minCount = Math.max(6, Math.floor(options?.minCount ?? LOCAL_TOOTH_ICP_MIN_COUNT));
	if (fixedPts.length < minCount || movingPts.length < minCount || fixedNormals.length !== fixedPts.length || movingNormals.length !== movingPts.length) {
		return { ok: false, aborted: false, translationMm: { x: 0, y: 0, z: 0 }, rmseMm: Number.POSITIVE_INFINITY, spreadMm: null, sure: false, inlierCount: 0, iterations: 0, converged: false, warningRu: "Недостаточно точек поверхности зуба для локального совмещения." };
	}

	const maxIters = Math.max(1, Math.min(80, Math.floor(options?.maxIterations ?? 40)));
	const distStart = options?.distStartMm ?? LOCAL_TOOTH_ICP_DIST_START_MM;
	const distEnd = Math.min(distStart, options?.distEndMm ?? LOCAL_TOOTH_ICP_DIST_END_MM);
	const minDot = options?.normalMinDot ?? LOCAL_TOOTH_ICP_MIN_DOT;
	const madFactor = options?.madFactor ?? LOCAL_TOOTH_ICP_MAD_FACTOR;
	const stopMm = options?.stopMm ?? LOCAL_TOOTH_ICP_STOP_MM;

	let tx = 0; let ty = 0; let tz = 0;
	let boundMm = distStart;
	let iterations = 0;
	let converged = false;
	let lastRmse = Number.POSITIVE_INFINITY;
	let lastInliers = 0;

	const resBuf = new Float64Array(movingPts.length);
	const absBuf = new Float64Array(movingPts.length);
	const nX = new Float64Array(movingPts.length);
	const nY = new Float64Array(movingPts.length);
	const nZ = new Float64Array(movingPts.length);
	const ata = new Float64Array(9);
	const atr = new Float64Array(3);

	for (let iter = 1; iter <= maxIters; iter++) {
		if (options?.signal?.aborted) {
			return { ok: false, aborted: true, translationMm: { x: tx, y: ty, z: tz }, rmseMm: lastRmse, spreadMm: null, sure: false, inlierCount: lastInliers, iterations, converged: false, warningRu: "Расчёт смещения зуба отменён." };
		}
		iterations = iter;
		const maxSq = boundMm * boundMm;
		let pairs = 0;
		for (let i = 0; i < movingPts.length; i++) {
			const mp = movingPts[i];
			const mn = movingNormals[i];
			if (!mp || !mn) continue;
			const qx = mp.x + tx; const qy = mp.y + ty; const qz = mp.z + tz;
			let bestSq = maxSq;
			let bestIdx = -1;
			for (let j = 0; j < fixedPts.length; j++) {
				const fp = fixedPts[j];
				if (!fp) continue;
				const dx = qx - fp.x; const dy = qy - fp.y; const dz = qz - fp.z;
				const dSq = dx * dx + dy * dy + dz * dz;
				if (dSq < bestSq) { bestSq = dSq; bestIdx = j; }
			}
			if (bestIdx < 0) continue;
			const fp = fixedPts[bestIdx];
			const fn = fixedNormals[bestIdx];
			if (!fp || !fn) continue;
			if (dot3(mn, fn) <= minDot) continue;
			const r = (qx - fp.x) * fn.x + (qy - fp.y) * fn.y + (qz - fp.z) * fn.z;
			resBuf[pairs] = r; absBuf[pairs] = Math.abs(r);
			nX[pairs] = fn.x; nY[pairs] = fn.y; nZ[pairs] = fn.z;
			pairs++;
		}
		if (pairs < minCount) {
			return { ok: false, aborted: false, translationMm: { x: tx, y: ty, z: tz }, rmseMm: lastRmse, spreadMm: null, sure: false, inlierCount: pairs, iterations, converged: false, warningRu: "Недостаточно согласованных граней зуба для локального совмещения." };
		}
		const cut = madFactor * Math.max(computeMedianInPlace(absBuf, pairs), 1e-4);
		ata.fill(0); atr.fill(0);
		let inliers = 0; let sumSq = 0;
		for (let k = 0; k < pairs; k++) {
			const r = resBuf[k] ?? 0;
			if (Math.abs(r) > cut) continue;
			const nx = nX[k] ?? 0; const ny = nY[k] ?? 0; const nz = nZ[k] ?? 0;
			ata[0] = (ata[0] ?? 0) + nx * nx; ata[1] = (ata[1] ?? 0) + nx * ny; ata[2] = (ata[2] ?? 0) + nx * nz;
			ata[4] = (ata[4] ?? 0) + ny * ny; ata[5] = (ata[5] ?? 0) + ny * nz; ata[8] = (ata[8] ?? 0) + nz * nz;
			atr[0] = (atr[0] ?? 0) - nx * r; atr[1] = (atr[1] ?? 0) - ny * r; atr[2] = (atr[2] ?? 0) - nz * r;
			sumSq += r * r; inliers++;
		}
		if (inliers < 3) break;
		ata[3] = ata[1] ?? 0; ata[6] = ata[2] ?? 0; ata[7] = ata[5] ?? 0;
		ata[0] = (ata[0] ?? 0) * 1.001 + 1e-9; ata[4] = (ata[4] ?? 0) * 1.001 + 1e-9; ata[8] = (ata[8] ?? 0) * 1.001 + 1e-9;
		const step = solve3x3(ata, atr);
		if (!step) break;
		tx += step[0]; ty += step[1]; tz += step[2];
		lastRmse = Math.sqrt(sumSq / inliers);
		lastInliers = inliers;
		if (Math.hypot(step[0], step[1], step[2]) < stopMm) {
			converged = true;
			break;
		}
		if (boundMm > distEnd) {
			boundMm = Math.max(distEnd, boundMm * 0.75);
		}
	}

	const spreadMm = options?.spreadMm !== undefined && Number.isFinite(options.spreadMm) && options.spreadMm >= 0
		? options.spreadMm
		: lastRmse;
	const ok = Number.isFinite(lastRmse) && lastInliers >= Math.min(minCount, 3);
	const sure = ok && spreadMm < TOOTH_MOVEMENT_SURE_SPREAD_MM;
	return {
		ok,
		aborted: false,
		translationMm: { x: tx, y: ty, z: tz },
		rmseMm: lastRmse,
		spreadMm: Number.isFinite(spreadMm) ? spreadMm : null,
		sure,
		inlierCount: lastInliers,
		iterations,
		converged,
		warningRu: ok && !sure ? "Низкая точность оценки сдвига зуба — перепроверьте на срезах." : null,
	};
}
