import {
	classifyRegistrationQuality,
	kabschTransform,
} from "./scanRegistration/eigenAndKabsch.js";
import {
	applyMat4,
	IDENTITY4,
	mul4,
	rigidMatrix,
} from "./scanRegistration/matrixMath4.js";
import { rayTriangleHit } from "./scanRegistration/meshRayPicking.js";
import type { Vec3 } from "./scanRegistration/types.js";

export interface PreparedPointCloud {
	readonly points: readonly Vec3[];
	readonly normals: readonly Vec3[];
	readonly scaleFactorApplied: number;
	readonly boundsMin: Vec3;
	readonly boundsMax: Vec3;
}

export interface CbctEnamelCloudResult {
	readonly points: readonly Vec3[];
	readonly normals: readonly Vec3[];
	readonly metalVoxelsMasked: number;
	readonly voxelCountChecked: number;
}

export interface TrimmedIcpInput {
	readonly sourcePoints: readonly Vec3[];
	readonly targetPoints: readonly Vec3[];
	readonly targetNormals: readonly Vec3[];
	readonly initialMatrix4x4?: readonly number[] | undefined;
	readonly landmarksSrc?: readonly Vec3[] | undefined;
	readonly landmarksTgt?: readonly Vec3[] | undefined;
	readonly maxIterations?: number | undefined;
	readonly trimRatio?: number | undefined;
	readonly huberDeltaMm?: number | undefined;
	readonly maxCorrDistMm?: number | undefined;
	readonly convergenceEpsMm?: number | undefined;
}

export interface TrimmedIcpResult {
	readonly matrix4x4: readonly number[];
	readonly invertedMatrixCbctToStl4x4: readonly number[];
	readonly rmsErrorMm: number;
	readonly p95ErrorMm: number;
	readonly medianErrorMm: number;
	readonly correspondenceRatio: number;
	readonly matchedCount: number;
	readonly iterations: number;
	readonly converged: boolean;
	readonly quality: ReturnType<typeof classifyRegistrationQuality>;
	readonly durationMs: number;
	readonly vertexSignedDistancesMm: readonly number[];
}

function normalizeVec3(x: number, y: number, z: number): Vec3 {
	const len = Math.hypot(x, y, z);
	if (!Number.isFinite(len) || len < 1e-9) return [0, 0, 1];
	return [x / len, y / len, z / len];
}

function dotVec3(a: Vec3, b: Vec3): number {
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function crossVec3(a: Vec3, b: Vec3): Vec3 {
	return [
		a[1] * b[2] - a[2] * b[1],
		a[2] * b[0] - a[0] * b[2],
		a[0] * b[1] - a[1] * b[0],
	];
}

/**
 * Computes unit-scale rigid inverse T^{-1} = [R^T | -R^T t] for OpenGL column-major 4x4.
 */
export function invertRigidMatrix4x4(m: readonly number[]): number[] {
	const r00 = m[0] ?? 1;
	const r10 = m[1] ?? 0;
	const r20 = m[2] ?? 0;
	const r01 = m[4] ?? 0;
	const r11 = m[5] ?? 1;
	const r21 = m[6] ?? 0;
	const r02 = m[8] ?? 0;
	const r12 = m[9] ?? 0;
	const r22 = m[10] ?? 1;
	const tx = m[12] ?? 0;
	const ty = m[13] ?? 0;
	const tz = m[14] ?? 0;

	const itx = -(r00 * tx + r10 * ty + r20 * tz);
	const ity = -(r01 * tx + r11 * ty + r21 * tz);
	const itz = -(r02 * tx + r12 * ty + r22 * tz);

	return [
		r00, r01, r02, 0,
		r10, r11, r12, 0,
		r20, r21, r22, 0,
		itx, ity, itz, 1,
	];
}

function orthogonalizeRigidMatrix4x4(m: readonly number[]): number[] {
	let c0 = normalizeVec3(m[0] ?? 1, m[1] ?? 0, m[2] ?? 0);
	const rawC1: Vec3 = [m[4] ?? 0, m[5] ?? 1, m[6] ?? 0];
	const d01 = dotVec3(c0, rawC1);
	const c1 = normalizeVec3(
		rawC1[0] - d01 * c0[0],
		rawC1[1] - d01 * c0[1],
		rawC1[2] - d01 * c0[2],
	);
	let c2 = crossVec3(c0, c1);
	c2 = normalizeVec3(c2[0], c2[1], c2[2]);
	// Re-ensure right-handedness det(R) = +1
	const det = dotVec3(crossVec3(c0, c1), c2);
	if (det < 0) c2 = [-c2[0], -c2[1], -c2[2]];
	c0 = crossVec3(c1, c2);

	return [
		c0[0], c0[1], c0[2], 0,
		c1[0], c1[1], c1[2], 0,
		c2[0], c2[1], c2[2], 0,
		m[12] ?? 0, m[13] ?? 0, m[14] ?? 0, 1,
	];
}

function transformNormalMat4(m: readonly number[], n: Vec3): Vec3 {
	const x = (m[0] ?? 1) * n[0] + (m[4] ?? 0) * n[1] + (m[8] ?? 0) * n[2];
	const y = (m[1] ?? 0) * n[0] + (m[5] ?? 1) * n[1] + (m[9] ?? 0) * n[2];
	const z = (m[2] ?? 0) * n[0] + (m[6] ?? 0) * n[1] + (m[10] ?? 1) * n[2];
	return normalizeVec3(x, y, z);
}

/**
 * Normalizes STL/PLY coordinates to millimeters (auto-handles meters/micrometers)
 * and voxel-grid downsamples points + normals cleanly for sub-300ms ICP.
 */
export function prepareStlCloudForIcp(
	vertices: Float32Array,
	normals?: Float32Array,
	voxelSizeMm = 0.35,
	maxPoints = 12_000,
): PreparedPointCloud {
	const count = Math.floor(vertices.length / 3);
	const minB: [number, number, number] = [Infinity, Infinity, Infinity];
	const maxB: [number, number, number] = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < count; i++) {
		const x = vertices[i * 3] ?? 0;
		const y = vertices[i * 3 + 1] ?? 0;
		const z = vertices[i * 3 + 2] ?? 0;
		if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
		if (x < minB[0]) minB[0] = x;
		if (y < minB[1]) minB[1] = y;
		if (z < minB[2]) minB[2] = z;
		if (x > maxB[0]) maxB[0] = x;
		if (y > maxB[1]) maxB[1] = y;
		if (z > maxB[2]) maxB[2] = z;
	}
	const extent =
		minB[0] === Infinity
			? 0
			: Math.max(maxB[0] - minB[0], maxB[1] - minB[1], maxB[2] - minB[2]);
	let scale = 1.0;
	if (extent > 1500) scale = 0.001; // micrometers -> mm
	else if (extent > 0 && extent < 1.5) scale = 1000.0; // meters -> mm

	const cell = Math.max(0.15, voxelSizeMm);
	const buckets = new Map<
		string,
		{ sx: number; sy: number; sz: number; nx: number; ny: number; nz: number; n: number }
	>();

	for (let i = 0; i < count; i++) {
		const x = (vertices[i * 3] ?? 0) * scale;
		const y = (vertices[i * 3 + 1] ?? 0) * scale;
		const z = (vertices[i * 3 + 2] ?? 0) * scale;
		if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
		const gx = Math.floor(x / cell);
		const gy = Math.floor(y / cell);
		const gz = Math.floor(z / cell);
		const key = `${gx},${gy},${gz}`;
		const nx = normals ? (normals[i * 3] ?? 0) : 0;
		const ny = normals ? (normals[i * 3 + 1] ?? 0) : 0;
		const nz = normals ? (normals[i * 3 + 2] ?? 1) : 1;

		const existing = buckets.get(key);
		if (existing) {
			existing.sx += x;
			existing.sy += y;
			existing.sz += z;
			existing.nx += nx;
			existing.ny += ny;
			existing.nz += nz;
			existing.n += 1;
		} else {
			buckets.set(key, { sx: x, sy: y, sz: z, nx, ny, nz, n: 1 });
		}
	}

	const points: Vec3[] = [];
	const outNormals: Vec3[] = [];
	const stride = Math.max(1, Math.ceil(buckets.size / maxPoints));
	let idx = 0;
	for (const b of buckets.values()) {
		if (idx % stride === 0) {
			points.push([b.sx / b.n, b.sy / b.n, b.sz / b.n]);
			outNormals.push(normalizeVec3(b.nx, b.ny, b.nz));
		}
		idx++;
	}

	return {
		points,
		normals: outNormals,
		scaleFactorApplied: scale,
		boundsMin:
			minB[0] === Infinity
				? [0, 0, 0]
				: [minB[0] * scale, minB[1] * scale, minB[2] * scale],
		boundsMax:
			maxB[0] === -Infinity
				? [0, 0, 0]
				: [maxB[0] * scale, maxB[1] * scale, maxB[2] * scale],
	};
}

/**
 * Extracts CBCT enamel surface cloud (1800 <= HU <= 3200) or dual-scan fiducial markers,
 * excluding a 2.5mm dilated mask around >3200 HU metallic restorations/brackets.
 */
export function extractCbctEnamelSurfaceCloud(input: {
	readonly data: Int16Array;
	readonly dims: {
		readonly width: number;
		readonly height: number;
		readonly depth: number;
	};
	readonly spacing: {
		readonly x: number;
		readonly y: number;
		readonly z: number;
	};
	readonly mode?: "enamel" | "dual_scan_fiducials" | undefined;
	readonly metalDilateRadiusMm?: number | undefined;
	readonly maxPoints?: number | undefined;
	readonly voxelStep?: number | undefined;
}): CbctEnamelCloudResult {
	const { data, dims, spacing } = input;
	const mode = input.mode ?? "enamel";
	const maxPoints = input.maxPoints ?? 14_000;
	const dilateMm = input.metalDilateRadiusMm ?? 2.5;
	const step = Math.max(
		1,
		input.voxelStep ??
			(dims.width * dims.height * dims.depth > 25_000_000 ? 2 : 1),
	);

	const totalVoxels = dims.width * dims.height * dims.depth;
	const sliceStride = dims.width * dims.height;

	// Build metal exclusion coordinates and dilate within sparse list for speed & low RAM
	const metalMask = new Uint8Array(totalVoxels);
	let metalSeedCount = 0;
	const metalCoords: [number, number, number][] = [];
	for (let z = 0; z < dims.depth; z += step) {
		for (let y = 0; y < dims.height; y += step) {
			const row = z * sliceStride + y * dims.width;
			for (let x = 0; x < dims.width; x += step) {
				if ((data[row + x] ?? -1000) > 3200) {
					metalSeedCount++;
					if (metalCoords.length < 40_000) {
						metalCoords.push([x, y, z]);
					}
				}
			}
		}
	}

	const dxMax = Math.ceil(dilateMm / Math.max(1e-4, spacing.x));
	const dyMax = Math.ceil(dilateMm / Math.max(1e-4, spacing.y));
	const dzMax = Math.ceil(dilateMm / Math.max(1e-4, spacing.z));
	for (const [mx, my, mz] of metalCoords) {
		const z0 = Math.max(0, mz - dzMax);
		const z1 = Math.min(dims.depth - 1, mz + dzMax);
		const y0 = Math.max(0, my - dyMax);
		const y1 = Math.min(dims.height - 1, my + dyMax);
		const x0 = Math.max(0, mx - dxMax);
		const x1 = Math.min(dims.width - 1, mx + dxMax);
		for (let z = z0; z <= z1; z++) {
			for (let y = y0; y <= y1; y++) {
				const row = z * sliceStride + y * dims.width;
				for (let x = x0; x <= x1; x++) {
					metalMask[row + x] = 1;
				}
			}
		}
	}

	const huMin = mode === "dual_scan_fiducials" ? 1400 : 1800;
	const huMax = mode === "dual_scan_fiducials" ? 3000 : 3200;
	const candidatePts: Vec3[] = [];
	const candidateNormals: Vec3[] = [];
	let voxelCountChecked = 0;

	for (let z = 1; z < dims.depth - 1; z += step) {
		for (let y = 1; y < dims.height - 1; y += step) {
			const row = z * sliceStride + y * dims.width;
			for (let x = 1; x < dims.width - 1; x += step) {
				const idx = row + x;
				voxelCountChecked++;
				if (metalMask[idx] === 1) continue;
				const hu = data[idx] ?? -1000;
				if (hu < huMin || hu > huMax) continue;

				// 6-neighbor exterior surface check
				const nLeft = data[idx - 1] ?? -1000;
				const nRight = data[idx + 1] ?? -1000;
				const nUp = data[idx - dims.width] ?? -1000;
				const nDown = data[idx + dims.width] ?? -1000;
				const nBack = data[idx - sliceStride] ?? -1000;
				const nFront = data[idx + sliceStride] ?? -1000;

				const hasOutside =
					nLeft < huMin ||
					nRight < huMin ||
					nUp < huMin ||
					nDown < huMin ||
					nBack < huMin ||
					nFront < huMin;
				if (!hasOutside) continue;

				// Central-difference outward gradient (points from dense tooth toward lower HU air/tissue)
				const gx = (nLeft - nRight) / (2 * Math.max(1e-4, spacing.x));
				const gy = (nUp - nDown) / (2 * Math.max(1e-4, spacing.y));
				const gz = (nBack - nFront) / (2 * Math.max(1e-4, spacing.z));
				const normal = normalizeVec3(gx, gy, gz);

				// Subvoxel zero-crossing offset along outward gradient
				const gradMag = Math.hypot(gx, gy, gz);
				const subOffset =
					gradMag > 50 ? Math.max(-0.45, Math.min(0.45, (hu - huMin) / gradMag)) : 0;

				candidatePts.push([
					x * spacing.x + normal[0] * subOffset,
					y * spacing.y + normal[1] * subOffset,
					z * spacing.z + normal[2] * subOffset,
				]);
				candidateNormals.push(normal);
			}
		}
	}

	if (candidatePts.length <= maxPoints) {
		return {
			points: candidatePts,
			normals: candidateNormals,
			metalVoxelsMasked: metalSeedCount,
			voxelCountChecked,
		};
	}

	const keepStride = Math.ceil(candidatePts.length / maxPoints);
	const points: Vec3[] = [];
	const normals: Vec3[] = [];
	for (let i = 0; i < candidatePts.length; i += keepStride) {
		const p = candidatePts[i];
		const n = candidateNormals[i];
		if (p && n) {
			points.push(p);
			normals.push(n);
		}
	}

	return {
		points,
		normals,
		metalVoxelsMasked: metalSeedCount,
		voxelCountChecked,
	};
}

export class SpatialHashGrid3D {
	private readonly cellSize: number;
	private readonly buckets = new Map<number, number[]>();
	private readonly points: readonly Vec3[];
	private readonly normals: readonly Vec3[];

	constructor(
		points: readonly Vec3[],
		normals: readonly Vec3[],
		cellSizeMm = 2.0,
	) {
		this.points = points;
		this.normals = normals;
		this.cellSize = Math.max(0.25, cellSizeMm);
		for (let i = 0; i < points.length; i++) {
			const p = points[i];
			if (!p) continue;
			const key = this.hashCell(
				Math.floor(p[0] / this.cellSize),
				Math.floor(p[1] / this.cellSize),
				Math.floor(p[2] / this.cellSize),
			);
			const arr = this.buckets.get(key);
			if (arr) arr.push(i);
			else this.buckets.set(key, [i]);
		}
	}

	private hashCell(gx: number, gy: number, gz: number): number {
		// Fast integer key avoiding template string allocations in inner ICP loops
		return ((gx + 2048) * 16_777_216) + ((gy + 2048) * 4096) + (gz + 2048);
	}

	findNearest(
		q: Vec3,
		maxDistMm: number,
	): { readonly index: number; readonly point: Vec3; readonly normal: Vec3; readonly distSq: number } | null {
		const gx = Math.floor(q[0] / this.cellSize);
		const gy = Math.floor(q[1] / this.cellSize);
		const gz = Math.floor(q[2] / this.cellSize);
		const rCells = Math.max(1, Math.ceil(maxDistMm / this.cellSize));
		let bestIdx = -1;
		let bestDistSq = maxDistMm * maxDistMm;

		for (let dz = -rCells; dz <= rCells; dz++) {
			for (let dy = -rCells; dy <= rCells; dy++) {
				for (let dx = -rCells; dx <= rCells; dx++) {
					const arr = this.buckets.get(this.hashCell(gx + dx, gy + dy, gz + dz));
					if (!arr) continue;
					for (let k = 0; k < arr.length; k++) {
						const idx = arr[k] ?? 0;
						const p = this.points[idx];
						if (!p) continue;
						const rx = q[0] - p[0];
						const ry = q[1] - p[1];
						const rz = q[2] - p[2];
						const d2 = rx * rx + ry * ry + rz * rz;
						if (d2 < bestDistSq) {
							bestDistSq = d2;
							bestIdx = idx;
						}
					}
				}
			}
		}

		if (bestIdx === -1) return null;
		const pt = this.points[bestIdx];
		if (!pt) return null;
		const norm = this.normals[bestIdx] ?? [0, 0, 1];
		return { index: bestIdx, point: pt, normal: norm, distSq: bestDistSq };
	}
}

function solveLinear6x6(A: number[][], b: number[]): number[] | null {
	const n = 6;
	const aug: number[][] = [];
	for (let i = 0; i < n; i++) {
		const rowSrc = A[i];
		const row = rowSrc ? [...rowSrc] : new Array<number>(6).fill(0);
		row.push(b[i] ?? 0);
		aug.push(row);
	}

	for (let col = 0; col < n; col++) {
		let maxRow = col;
		let maxVal = Math.abs(aug[col]?.[col] ?? 0);
		for (let r = col + 1; r < n; r++) {
			const val = Math.abs(aug[r]?.[col] ?? 0);
			if (val > maxVal) {
				maxVal = val;
				maxRow = r;
			}
		}
		if (maxVal < 1e-10) return null;
		if (maxRow !== col) {
			const tmp = aug[col];
			const swapRow = aug[maxRow];
			if (tmp && swapRow) {
				aug[col] = swapRow;
				aug[maxRow] = tmp;
			}
		}
		const pivot = aug[col]?.[col] ?? 1;
		for (let r = col + 1; r < n; r++) {
			const factor = (aug[r]?.[col] ?? 0) / pivot;
			for (let c = col; c <= n; c++) {
				const rRow = aug[r];
				const cRow = aug[col];
				if (rRow && cRow) {
					rRow[c] = (rRow[c] ?? 0) - factor * (cRow[c] ?? 0);
				}
			}
		}
	}

	const x = new Array<number>(n).fill(0);
	for (let i = n - 1; i >= 0; i--) {
		let sum = aug[i]?.[n] ?? 0;
		for (let j = i + 1; j < n; j++) {
			sum -= (aug[i]?.[j] ?? 0) * (x[j] ?? 0);
		}
		x[i] = sum / (aug[i]?.[i] ?? 1);
	}
	return x;
}

function rodriguesRigidMatrix(wx: number, wy: number, wz: number, tx: number, ty: number, tz: number): number[] {
	const theta = Math.hypot(wx, wy, wz);
	if (theta < 1e-9) {
		return rigidMatrix(
			[
				[1, -wz, wy],
				[wz, 1, -wx],
				[-wy, wx, 1],
			],
			[tx, ty, tz],
		);
	}
	const kx = wx / theta;
	const ky = wy / theta;
	const kz = wz / theta;
	const c = Math.cos(theta);
	const s = Math.sin(theta);
	const v = 1 - c;

	const R = [
		[kx * kx * v + c, kx * ky * v - kz * s, kx * kz * v + ky * s],
		[ky * kx * v + kz * s, ky * ky * v + c, ky * kz * v - kx * s],
		[kz * kx * v - ky * s, kz * ky * v + kx * s, kz * kz * v + c],
	];
	return rigidMatrix(R, [tx, ty, tz]);
}

/**
 * Trimmed 75% Point-to-Plane ICP with Huber IRLS + SpatialHashGrid3D + Rodrigues SE(3)
 * reusing Kabsch & matrixMath4 from scanRegistration.
 */
export function runTrimmedPointToPlaneIcp(input: TrimmedIcpInput): TrimmedIcpResult {
	const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
	const maxIter = input.maxIterations ?? 24;
	const trimRatio = Math.max(0.4, Math.min(1.0, input.trimRatio ?? 0.75));
	const huberDelta = input.huberDeltaMm ?? 1.2;
	const maxCorrDist = input.maxCorrDistMm ?? 4.0;
	const convergenceEps = input.convergenceEpsMm ?? 1e-3;

	let currentMat: number[] = input.initialMatrix4x4
		? [...input.initialMatrix4x4]
		: [...IDENTITY4];

	if (
		input.landmarksSrc &&
		input.landmarksTgt &&
		input.landmarksSrc.length >= 3 &&
		input.landmarksSrc.length === input.landmarksTgt.length
	) {
		const kabschMat = kabschTransform(
			[...input.landmarksSrc],
			[...input.landmarksTgt],
		);
		if (kabschMat) currentMat = orthogonalizeRigidMatrix4x4(kabschMat);
	}

	const grid = new SpatialHashGrid3D(
		input.targetPoints,
		input.targetNormals,
		Math.max(2.0, maxCorrDist),
	);

	// Subsample working ICP set to <= 900 points for <150ms convergence, then score at end
	const icpStride = Math.max(1, Math.ceil(input.sourcePoints.length / 900));
	const workingSource =
		icpStride === 1
			? input.sourcePoints
			: input.sourcePoints.filter((_, idx) => idx % icpStride === 0);

	let iterations = 0;
	let converged = false;
	let prevRms = Infinity;

	for (let iter = 0; iter < Math.min(maxIter, 18); iter++) {
		iterations = iter + 1;
		const pairs: Array<{
			readonly p: Vec3;
			readonly n: Vec3;
			readonly residual: number;
			readonly absDistSq: number;
		}> = [];

		for (let si = 0; si < workingSource.length; si++) {
			const sp = workingSource[si];
			if (!sp) continue;
			const moved = applyMat4(currentMat, sp);
			const hit = grid.findNearest(moved, maxCorrDist);
			if (!hit) continue;
			const dx = moved[0] - hit.point[0];
			const dy = moved[1] - hit.point[1];
			const dz = moved[2] - hit.point[2];
			const signedPlaneErr =
				dx * hit.normal[0] + dy * hit.normal[1] + dz * hit.normal[2];
			pairs.push({
				p: moved,
				n: hit.normal,
				residual: signedPlaneErr,
				absDistSq: hit.distSq,
			});
		}

		if (pairs.length < 6) break;

		// Trim top (1 - trimRatio) largest outliers
		pairs.sort((a, b) => a.absDistSq - b.absDistSq);
		const keepCount = Math.max(6, Math.floor(pairs.length * trimRatio));
		const kept = pairs.slice(0, keepCount);

		const A: number[][] = Array.from({ length: 6 }, () =>
			new Array<number>(6).fill(0),
		);
		const b = new Array<number>(6).fill(0);
		let sqErrSum = 0;

		for (const item of kept) {
			const absErr = Math.abs(item.residual);
			sqErrSum += item.absDistSq;
			const w = absErr <= huberDelta ? 1.0 : huberDelta / Math.max(1e-6, absErr);
			const c = crossVec3(item.p, item.n);
			const J = [c[0], c[1], c[2], item.n[0], item.n[1], item.n[2]];
			const rhs = -item.residual;
			for (let r = 0; r < 6; r++) {
				const jR = J[r] ?? 0;
				b[r] = (b[r] ?? 0) + w * jR * rhs;
				const row = A[r];
				if (!row) continue;
				for (let col = 0; col < 6; col++) {
					row[col] = (row[col] ?? 0) + w * jR * (J[col] ?? 0);
				}
			}
		}

		for (let d = 0; d < 6; d++) {
			const row = A[d];
			if (row) {
				row[d] = (row[d] ?? 0) + 1e-4;
			}
		}

		const delta = solveLinear6x6(A, b);
		if (!delta) break;

		const wx = delta[0] ?? 0;
		const wy = delta[1] ?? 0;
		const wz = delta[2] ?? 0;
		const tx = delta[3] ?? 0;
		const ty = delta[4] ?? 0;
		const tz = delta[5] ?? 0;
		const stepMag = Math.hypot(wx, wy, wz, tx, ty, tz);
		const deltaMat = rodriguesRigidMatrix(wx, wy, wz, tx, ty, tz);
		currentMat = mul4(deltaMat, currentMat);
		if (iter % 4 === 3) {
			currentMat = orthogonalizeRigidMatrix4x4(currentMat);
		}

		const iterRms = Math.sqrt(sqErrSum / kept.length);
		if (stepMag < convergenceEps && Math.abs(prevRms - iterRms) < convergenceEps * 0.5) {
			converged = true;
			break;
		}
		prevRms = iterRms;
	}

	currentMat = orthogonalizeRigidMatrix4x4(currentMat);

	// Score final error & RMS Heatmap across up to 2000 evenly sampled vertices (<50ms)
	const evalStride = Math.max(1, Math.ceil(input.sourcePoints.length / 2000));
	const signedDistances: number[] = [];
	const absDistances: number[] = [];
	for (let si = 0; si < input.sourcePoints.length; si += evalStride) {
		const sp = input.sourcePoints[si];
		if (!sp) continue;
		const moved = applyMat4(currentMat, sp);
		const hit = grid.findNearest(moved, maxCorrDist * 1.5);
		if (!hit) {
			signedDistances.push(maxCorrDist);
			continue;
		}
		const dx = moved[0] - hit.point[0];
		const dy = moved[1] - hit.point[1];
		const dz = moved[2] - hit.point[2];
		const dist = Math.hypot(dx, dy, dz);
		const sign =
			dx * hit.normal[0] + dy * hit.normal[1] + dz * hit.normal[2] >= 0 ? 1 : -1;
		signedDistances.push(Number((sign * dist).toFixed(3)));
		absDistances.push(dist);
	}

	let rmsErrorMm = maxCorrDist;
	let p95ErrorMm = maxCorrDist;
	let medianErrorMm = maxCorrDist;
	if (absDistances.length > 0) {
		const sq = absDistances.reduce((acc, d) => acc + d * d, 0);
		rmsErrorMm = Math.sqrt(sq / absDistances.length);
		const sorted = [...absDistances].sort((a, b) => a - b);
		medianErrorMm = sorted[Math.floor(sorted.length * 0.5)] ?? rmsErrorMm;
		p95ErrorMm =
			sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ??
			rmsErrorMm;
	}

	const correspondenceRatio =
		input.sourcePoints.length > 0
			? absDistances.length / input.sourcePoints.length
			: 0;
	const t1 = typeof performance !== "undefined" ? performance.now() : Date.now();

	return {
		matrix4x4: currentMat,
		invertedMatrixCbctToStl4x4: invertRigidMatrix4x4(currentMat),
		rmsErrorMm: Number(rmsErrorMm.toFixed(3)),
		p95ErrorMm: Number(p95ErrorMm.toFixed(3)),
		medianErrorMm: Number(medianErrorMm.toFixed(3)),
		correspondenceRatio: Number(correspondenceRatio.toFixed(4)),
		matchedCount: absDistances.length,
		iterations,
		converged,
		quality: classifyRegistrationQuality(rmsErrorMm),
		durationMs: Number(Math.max(0.1, t1 - t0).toFixed(2)),
		vertexSignedDistancesMm: signedDistances,
	};
}

/**
 * Ray-triangle STL probe computing soft-tissue mucosa thickness over bone crest
 * and interocclusal restorative space (antagonist scan vs implant platform).
 */
export function probeStlMucosaAndInterocclusal(params: {
	readonly implantPlatformWorldMm: Vec3;
	readonly axisCoronalUnit: Vec3;
	readonly registeredJawStlTriangles: Float32Array;
	readonly antagonistStlTriangles?: Float32Array | undefined;
}): {
	readonly mucosaThicknessMm: number | null;
	readonly interocclusalClearanceMm: number | null;
} {
	const {
		implantPlatformWorldMm,
		axisCoronalUnit,
		registeredJawStlTriangles,
		antagonistStlTriangles,
	} = params;
	const dir = normalizeVec3(
		axisCoronalUnit[0],
		axisCoronalUnit[1],
		axisCoronalUnit[2],
	);

	// Ray starting slightly apical to platform shooting coronally to intersect mucosa STL surface
	const origin: Vec3 = [
		implantPlatformWorldMm[0] - dir[0] * 1.5,
		implantPlatformWorldMm[1] - dir[1] * 1.5,
		implantPlatformWorldMm[2] - dir[2] * 1.5,
	];

	const findMinHit = (tris: Float32Array): number | null => {
		const triCount = Math.floor(tris.length / 9);
		let best = Infinity;
		for (let t = 0; t < triCount; t++) {
			const o = t * 9;
			const hit = rayTriangleHit(
				origin,
				dir,
				[tris[o] ?? 0, tris[o + 1] ?? 0, tris[o + 2] ?? 0],
				[tris[o + 3] ?? 0, tris[o + 4] ?? 0, tris[o + 5] ?? 0],
				[tris[o + 6] ?? 0, tris[o + 7] ?? 0, tris[o + 8] ?? 0],
			);
			if (hit !== null && hit < best) best = hit;
		}
		return Number.isFinite(best) ? best : null;
	};

	const jawHit = findMinHit(registeredJawStlTriangles);
	const mucosaThicknessMm =
		jawHit !== null
			? Number(Math.max(0.3, Math.min(10.0, jawHit - 1.5)).toFixed(2))
			: null;

	let interocclusalClearanceMm: number | null = null;
	if (antagonistStlTriangles && antagonistStlTriangles.length >= 9) {
		const antHit = findMinHit(antagonistStlTriangles);
		if (antHit !== null) {
			interocclusalClearanceMm = Number(
				Math.max(0, antHit - 1.5).toFixed(2),
			);
		}
	}

	return { mucosaThicknessMm, interocclusalClearanceMm };
}
