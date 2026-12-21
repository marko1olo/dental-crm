/**
 * cbctVolumeCompare.ts — Rigid 3D CBCT Registration (ICP), Field-of-View Overlap (`in_field`),
 * and 2D Signed Distance Map engine for "before / after" bone comparison.
 *
 * Parity with Oraxis CT `cmp3d.pyd` + `register.pyd`:
 * - `sampleBoneSurfacePoints`: deterministic memory-bounded bone boundary sampling (<= 4000 pts).
 * - `computeRigidRegistrationIcp`: trimmed Point-to-Point ICP using Horn's exact unit-quaternion
 *   closed-form solver (guaranteed proper rotation `det(R) = +1`, zero reflection flips) + KD-tree.
 * - `evaluateCompareOverlap`: checks physical FOV overlap & edge proximity (`in_field`),
 *   emitting calm Russian clinical warnings when shared bone is insufficient or near the scan edge.
 * - `computeSignedDistanceMapSlice`: exact 2D Euclidean SDF difference map (mm) + RMSE.
 */

import type { CbctVoxelVolume, Point3D } from "../cbctMprMath";

export const DEFAULT_COMPARE_BONE_THRESHOLD_HU = 400;
export const HARD_MAX_SURFACE_POINTS = 4000;
export const DEFAULT_ICP_MAX_ITERATIONS = 40;
export const DEFAULT_ICP_TOLERANCE_MM = 1e-3;
export const DEFAULT_ICP_TRIM_FRACTION = 0.8;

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

// ─── 3D KD-Tree for fast deterministic nearest-neighbor queries ──────────────

interface KdNode {
	readonly point: Point3D;
	readonly axis: 0 | 1 | 2;
	readonly left: KdNode | null;
	readonly right: KdNode | null;
}

function coordOf(p: Point3D, axis: 0 | 1 | 2): number {
	return axis === 0 ? p.x : axis === 1 ? p.y : p.z;
}

function buildKdTree(points: Point3D[], depth = 0): KdNode | null {
	if (points.length === 0) return null;
	const axis = (depth % 3) as 0 | 1 | 2;
	points.sort((a, b) => coordOf(a, axis) - coordOf(b, axis));
	const mid = points.length >> 1;
	const median = points[mid];
	if (!median) return null;
	return {
		point: median,
		axis,
		left: buildKdTree(points.slice(0, mid), depth + 1),
		right: buildKdTree(points.slice(mid + 1), depth + 1),
	};
}

function findNearestKd(
	node: KdNode | null,
	target: Point3D,
	best: { point: Point3D | null; distSq: number },
): void {
	if (!node) return;
	const p = node.point;
	const dx = target.x - p.x;
	const dy = target.y - p.y;
	const dz = target.z - p.z;
	const dSq = dx * dx + dy * dy + dz * dz;
	if (dSq < best.distSq) {
		best.distSq = dSq;
		best.point = p;
	}
	const diff = coordOf(target, node.axis) - coordOf(p, node.axis);
	const first = diff <= 0 ? node.left : node.right;
	const second = diff <= 0 ? node.right : node.left;
	findNearestKd(first, target, best);
	if (diff * diff < best.distSq) {
		findNearestKd(second, target, best);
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

function solveRigidTransformHorn(
	srcPts: readonly Point3D[],
	dstPts: readonly Point3D[],
): RigidMatrix4x4 {
	const n = srcPts.length;
	if (n < 3 || dstPts.length !== n) {
		return createIdentityMatrix4x4();
	}

	let csx = 0;
	let csy = 0;
	let csz = 0;
	let cdx = 0;
	let cdy = 0;
	let cdz = 0;
	for (let i = 0; i < n; i++) {
		const s = srcPts[i];
		const d = dstPts[i];
		if (!s || !d) continue;
		csx += s.x;
		csy += s.y;
		csz += s.z;
		cdx += d.x;
		cdy += d.y;
		cdz += d.z;
	}
	csx /= n;
	csy /= n;
	csz /= n;
	cdx /= n;
	cdy /= n;
	cdz /= n;

	let sxx = 0;
	let sxy = 0;
	let sxz = 0;
	let syx = 0;
	let syy = 0;
	let syz = 0;
	let szx = 0;
	let szy = 0;
	let szz = 0;

	for (let i = 0; i < n; i++) {
		const s = srcPts[i];
		const d = dstPts[i];
		if (!s || !d) continue;
		const sx = s.x - csx;
		const sy = s.y - csy;
		const sz = s.z - csz;
		const dx = d.x - cdx;
		const dy = d.y - cdy;
		const dz = d.z - cdz;

		sxx += sx * dx;
		sxy += sx * dy;
		sxz += sx * dz;
		syx += sy * dx;
		syy += sy * dy;
		syz += sy * dz;
		szx += sz * dx;
		szy += sz * dy;
		szz += sz * dz;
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

/**
 * Computes rigid 3D registration aligning `movingPts` onto `fixedPts` using
 * Trimmed Point-to-Point ICP with Horn's unit-quaternion solver (`det(R) = +1`).
 */
export function computeRigidRegistrationIcp(
	fixedPts: readonly Point3D[],
	movingPts: readonly Point3D[],
	options?: IcpRegistrationOptions,
): IcpRegistrationResult {
	if (fixedPts.length < 3 || movingPts.length < 3 || arePointsDegenerateOrCollinear(fixedPts) || arePointsDegenerateOrCollinear(movingPts)) {
		return {
			ok: false,
			transform4x4: createIdentityMatrix4x4(),
			rmseMm: Number.POSITIVE_INFINITY,
			meanErrorMm: Number.POSITIVE_INFINITY,
			maxInlierErrorMm: Number.POSITIVE_INFINITY,
			inlierCount: 0,
			iterations: 0,
			converged: false,
			determinant: 1,
			rotationDeg: 0,
			translationMm: { x: 0, y: 0, z: 0 },
			warningRu: "Общей кости на двух КТ слишком мало для надёжного совмещения.",
		};
	}

	const maxIterations = Math.max(1, Math.min(200, Math.floor(options?.maxIterations ?? DEFAULT_ICP_MAX_ITERATIONS)));
	const toleranceMm =
		options?.toleranceMm !== undefined && Number.isFinite(options.toleranceMm) && options.toleranceMm > 0
			? options.toleranceMm
			: DEFAULT_ICP_TOLERANCE_MM;
	const trimFraction = Math.max(0.2, Math.min(1, options?.trimFraction ?? DEFAULT_ICP_TRIM_FRACTION));
	const maxDistSq =
		options?.maxCorrespondenceDistMm !== undefined &&
		Number.isFinite(options.maxCorrespondenceDistMm) &&
		options.maxCorrespondenceDistMm > 0
			? options.maxCorrespondenceDistMm * options.maxCorrespondenceDistMm
			: Number.POSITIVE_INFINITY;

	const tree = buildKdTree(fixedPts.slice());

	const runIcpFrom = (initTransform: RigidMatrix4x4): IcpRegistrationResult => {
		let transform: RigidMatrix4x4 = initTransform;
		let prevRmse = Number.POSITIVE_INFINITY;
		let lastRmse = Number.POSITIVE_INFINITY;
		let lastMean = Number.POSITIVE_INFINITY;
		let lastMax = 0;
		let lastInlierCount = 0;
		let converged = false;
		let iterations = 0;

		interface MatchPair {
			readonly src: Point3D;
			readonly dst: Point3D;
			readonly distSq: number;
		}

		for (let iter = 1; iter <= maxIterations; iter++) {
			iterations = iter;
			const pairs: MatchPair[] = [];

			for (const mp of movingPts) {
				const transformed = applyTransformToPoint(transform, mp);
				const best: { point: Point3D | null; distSq: number } = {
					point: null,
					distSq: Number.POSITIVE_INFINITY,
				};
				findNearestKd(tree, transformed, best);
				if (best.point && best.distSq <= maxDistSq) {
					pairs.push({ src: transformed, dst: best.point, distSq: best.distSq });
				}
			}

			if (pairs.length < 3) {
				return {
					ok: false,
					transform4x4: transform,
					rmseMm: Number.POSITIVE_INFINITY,
					meanErrorMm: Number.POSITIVE_INFINITY,
					maxInlierErrorMm: Number.POSITIVE_INFINITY,
					inlierCount: pairs.length,
					iterations,
					converged: false,
					determinant: computeRotationDeterminant(transform),
					rotationDeg: rotationAngleDegFromMatrix(transform),
					translationMm: { x: transform[3], y: transform[7], z: transform[11] },
					warningRu: "Общей кости на двух КТ слишком мало для надёжного совмещения.",
				};
			}

			pairs.sort((a, b) => a.distSq - b.distSq);
			// Coarse-to-fine annealing: early iterations keep outer lever-arm points so rotation locks in before trimming outliers
			const coarsePhase = iter <= 6 && maxIterations >= 12;
			const effectiveTrim = coarsePhase ? Math.min(1, Math.max(trimFraction, 0.92)) : trimFraction;
			const keepCount = Math.max(3, Math.floor(pairs.length * effectiveTrim));
			const inliers = pairs.slice(0, keepCount);

			let sumSq = 0;
			let sumAbs = 0;
			let maxErr = 0;
			const srcInliers: Point3D[] = [];
			const dstInliers: Point3D[] = [];

			for (const pair of inliers) {
				srcInliers.push(pair.src);
				dstInliers.push(pair.dst);
				sumSq += pair.distSq;
				const d = Math.sqrt(pair.distSq);
				sumAbs += d;
				if (d > maxErr) maxErr = d;
			}

			const rmse = Math.sqrt(sumSq / keepCount);
			const mean = sumAbs / keepCount;
			lastRmse = rmse;
			lastMean = mean;
			lastMax = maxErr;
			lastInlierCount = keepCount;

			const delta = solveRigidTransformHorn(srcInliers, dstInliers);
			transform = multiplyRigidMatrices4x4(delta, transform);

			const deltaTrans = Math.hypot(delta[3], delta[7], delta[11]);
			const deltaAngle = rotationAngleDegFromMatrix(delta);
			if (
				!coarsePhase &&
				Math.abs(prevRmse - rmse) < toleranceMm &&
				deltaTrans < toleranceMm &&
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
	if (primary.rmseMm > 0.25) {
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

function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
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
	const grid = new Float64Array(width * height);
	const sxSq = spacingX * spacingX;
	const sySq = spacingY * spacingY;

	for (let i = 0; i < width * height; i++) {
		grid[i] = mask[i] === targetVal ? 0 : INF_DIST;
	}

	const maxDim = Math.max(width, height);
	const f = new Float64Array(maxDim);
	const d = new Float64Array(maxDim);
	const v = new Int32Array(maxDim);
	const z = new Float64Array(maxDim + 1);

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
		for (let x = 0; x < width; x++) {
			f[x] = (grid[y * width + x] ?? INF_DIST) / sxSq;
		}
		edt1d(f, width, d, v, z);
		for (let x = 0; x < width; x++) {
			grid[y * width + x] = (d[x] ?? INF_DIST) * sxSq;
		}
	}

	const out = new Float32Array(width * height);
	for (let i = 0; i < width * height; i++) {
		out[i] = Math.sqrt(grid[i] ?? INF_DIST);
	}
	return out;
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

/** Сводка 3D-смещения и наклона отдельного зуба между двумя КТ («До → После»). */
export interface ToothMovementDeltaResult {
	readonly toothFdi: number;
	readonly crownShiftMm: number;
	readonly apexShiftMm: number;
	readonly crownDeltaMm: ToothVec3Mm;
	readonly apexDeltaMm: ToothVec3Mm;
	readonly tipTorqueAngleDeg: number;
}

function roundTo2(value: number): number {
	return Number.isFinite(value) ? Number(value.toFixed(2)) : 0;
}

/**
 * Рассчитывает смещение коронки, апекса (мм) и изменение угла наклона (°)
 * отдельного зуба между двумя совмещёнными исследованиями КЛКТ.
 */
export function computeToothMovementDelta(
	before: ToothAxisPoseMm,
	after: ToothAxisPoseMm,
): ToothMovementDeltaResult {
	const cdx = after.crownCenterMm[0] - before.crownCenterMm[0];
	const cdy = after.crownCenterMm[1] - before.crownCenterMm[1];
	const cdz = after.crownCenterMm[2] - before.crownCenterMm[2];
	const adx = after.apexMm[0] - before.apexMm[0];
	const ady = after.apexMm[1] - before.apexMm[1];
	const adz = after.apexMm[2] - before.apexMm[2];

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
	};
}

/**
 * Человечная русская сводка сдвига и наклона зуба для карточки сравнения «До → После».
 */
export function formatToothMovementDeltaRu(delta: ToothMovementDeltaResult): string {
	const crown = delta.crownShiftMm.toFixed(1).replace(".", ",");
	const apex = delta.apexShiftMm.toFixed(1).replace(".", ",");
	const angle = delta.tipTorqueAngleDeg.toFixed(1).replace(".", ",");
	const isNegligible =
		delta.crownShiftMm < 0.1 && delta.apexShiftMm < 0.1 && delta.tipTorqueAngleDeg < 0.5;
	if (isNegligible) {
		return `Зуб ${delta.toothFdi}: без заметного смещения (коронка ${crown} мм, апекс ${apex} мм, наклон ${angle}°).`;
	}
	return `Зуб ${delta.toothFdi}: коронка ${crown} мм, апекс ${apex} мм, наклон ${angle}°.`;
}
