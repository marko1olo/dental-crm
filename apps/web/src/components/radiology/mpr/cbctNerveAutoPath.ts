/**
 * DENTE CRM — CBCT 3D Mandibular Canal (IAN) Semi-Automatic Path Tracer
 * Pure deterministic bounded-corridor A* + local cortical-ring enclosure + Catmull-Rom smoothing.
 * Memory-safe for 4 GB RAM hosts: never allocates a full-volume float buffer.
 * Zero DOM/WebGL/ML dependencies, strict TypeScript (no any/!).
 */

import type { CbctVoxelVolume, Point3D } from "../cbctMprMath";
import {
	calibrateVolumeFromCbct,
	type CbctHuCalibrationResult,
} from "../cbctAutoArchTypes";

export interface TraceMandibularCanalOptions {
	readonly volume: CbctVoxelVolume | null | undefined;
	readonly startMm: Point3D;
	readonly endMm: Point3D;
	readonly paddingMm?: number | undefined;
	readonly maxBboxVoxels?: number | undefined;
	readonly maxNodesExpanded?: number | undefined;
	readonly maxControlPoints?: number | undefined;
	readonly calibration?: CbctHuCalibrationResult | undefined;
	readonly signal?: AbortSignal | undefined;
}

export interface TraceMandibularCanalSuccess {
	readonly ok: true;
	readonly pointsMm: Point3D[];
	readonly rawPathLengthMm: number;
	readonly meanHu: number;
	readonly minHu: number;
	readonly maxHu: number;
	readonly confidence: number;
	readonly expandedNodes: number;
	readonly strideVoxels: number;
}

export interface TraceMandibularCanalFailure {
	readonly ok: false;
	readonly reasonRu: string;
	readonly aborted?: boolean | undefined;
}

export type TraceMandibularCanalResult =
	| TraceMandibularCanalSuccess
	| TraceMandibularCanalFailure;

const MIN_COST_PER_MM = 0.5;
const DEFAULT_PADDING_MM = 8.0;
const DEFAULT_MAX_BBOX_VOXELS = 120_000;
const DEFAULT_MAX_NODES_EXPANDED = 80_000;
const DEFAULT_MAX_CONTROL_POINTS = 12;

function clampInt(v: number, min: number, max: number): number {
	return v < min ? min : v > max ? max : v;
}

function isFinitePoint3D(p: Point3D | null | undefined): p is Point3D {
	return (
		p !== null &&
		p !== undefined &&
		Number.isFinite(p.x) &&
		Number.isFinite(p.y) &&
		Number.isFinite(p.z)
	);
}

/** Compact typed binary min-heap (zero per-node object allocations). */
class TypedMinHeap {
	private indices: Int32Array;
	private priorities: Float32Array;
	private count = 0;

	constructor(initialCapacity: number) {
		const cap = Math.max(64, initialCapacity);
		this.indices = new Int32Array(cap);
		this.priorities = new Float32Array(cap);
	}

	get size(): number {
		return this.count;
	}

	private ensureCapacity(): void {
		if (this.count < this.indices.length) return;
		const nextCap = this.indices.length * 2;
		const nextIdx = new Int32Array(nextCap);
		nextIdx.set(this.indices);
		const nextPri = new Float32Array(nextCap);
		nextPri.set(this.priorities);
		this.indices = nextIdx;
		this.priorities = nextPri;
	}

	push(nodeIdx: number, priority: number): void {
		this.ensureCapacity();
		let i = this.count++;
		this.indices[i] = nodeIdx;
		this.priorities[i] = priority;
		while (i > 0) {
			const parent = (i - 1) >> 1;
			const pPri = this.priorities[parent] ?? Number.POSITIVE_INFINITY;
			if (pPri <= priority) break;
			this.indices[i] = this.indices[parent] ?? 0;
			this.priorities[i] = pPri;
			i = parent;
		}
		this.indices[i] = nodeIdx;
		this.priorities[i] = priority;
	}

	pop(): number {
		const top = this.indices[0] ?? -1;
		const lastIdx = --this.count;
		if (lastIdx > 0) {
			const movedNode = this.indices[lastIdx] ?? 0;
			const movedPri = this.priorities[lastIdx] ?? 0;
			let i = 0;
			const half = lastIdx >> 1;
			while (i < half) {
				let child = (i << 1) + 1;
				let cPri = this.priorities[child] ?? Number.POSITIVE_INFINITY;
				const right = child + 1;
				if (right < lastIdx) {
					const rPri = this.priorities[right] ?? Number.POSITIVE_INFINITY;
					if (rPri < cPri) {
						child = right;
						cPri = rPri;
					}
				}
				if (movedPri <= cPri) break;
				this.indices[i] = this.indices[child] ?? 0;
				this.priorities[i] = cPri;
				i = child;
			}
			this.indices[i] = movedNode;
			this.priorities[i] = movedPri;
		}
		return top;
	}
}

/**
 * Evaluates a uniform Catmull-Rom 3D spline passing through controlPoints.
 * Endpoints are strictly preserved.
 */
export function smoothCatmullRom3D(
	controlPoints: readonly Point3D[],
	samplesPerSegment = 4,
): Point3D[] {
	const n = controlPoints.length;
	if (n <= 2 || samplesPerSegment < 1) {
		return controlPoints.map((p) => ({ x: p.x, y: p.y, z: p.z }));
	}
	const out: Point3D[] = [];
	for (let i = 0; i < n - 1; i++) {
		const p0 = controlPoints[Math.max(0, i - 1)] ?? controlPoints[0];
		const p1 = controlPoints[i];
		const p2 = controlPoints[i + 1];
		const p3 = controlPoints[Math.min(n - 1, i + 2)] ?? controlPoints[n - 1];
		if (!p0 || !p1 || !p2 || !p3) continue;

		for (let s = 0; s < samplesPerSegment; s++) {
			const t = s / samplesPerSegment;
			const t2 = t * t;
			const t3 = t2 * t;
			const x =
				0.5 *
				(2 * p1.x +
					(-p0.x + p2.x) * t +
					(2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
					(-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
			const y =
				0.5 *
				(2 * p1.y +
					(-p0.y + p2.y) * t +
					(2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
					(-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);
			const z =
				0.5 *
				(2 * p1.z +
					(-p0.z + p2.z) * t +
					(2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
					(-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3);
			out.push({
				x: Number(x.toFixed(2)),
				y: Number(y.toFixed(2)),
				z: Number(z.toFixed(2)),
			});
		}
	}
	const last = controlPoints[n - 1];
	if (last) out.push({ x: last.x, y: last.y, z: last.z });
	return out;
}

function downsamplePathArcLength(
	pathMm: readonly Point3D[],
	maxPoints: number,
): Point3D[] {
	const n = pathMm.length;
	const target = Math.max(2, maxPoints);
	if (n <= target) {
		return pathMm.map((p) => ({
			x: Number(p.x.toFixed(2)),
			y: Number(p.y.toFixed(2)),
			z: Number(p.z.toFixed(2)),
		}));
	}
	const cumLen = new Float64Array(n);
	for (let i = 1; i < n; i++) {
		const a = pathMm[i - 1];
		const b = pathMm[i];
		const seg = a && b ? Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) : 0;
		cumLen[i] = (cumLen[i - 1] ?? 0) + seg;
	}
	const totalLen = cumLen[n - 1] ?? 0;
	if (totalLen <= 0) {
		const first = pathMm[0];
		const last = pathMm[n - 1];
		return first && last ? [first, last] : [];
	}

	const first = pathMm[0];
	const last = pathMm[n - 1];
	if (!first || !last) return [];

	const result: Point3D[] = [
		{ x: Number(first.x.toFixed(2)), y: Number(first.y.toFixed(2)), z: Number(first.z.toFixed(2)) },
	];
	let cursor = 0;
	for (let k = 1; k < target - 1; k++) {
		const wantLen = (k / (target - 1)) * totalLen;
		while (cursor < n - 2 && (cumLen[cursor + 1] ?? 0) < wantLen) {
			cursor++;
		}
		const a = pathMm[cursor];
		const b = pathMm[cursor + 1];
		const la = cumLen[cursor] ?? 0;
		const lb = cumLen[cursor + 1] ?? la;
		const frac = lb > la ? (wantLen - la) / (lb - la) : 0;
		if (a && b) {
			result.push({
				x: Number((a.x + (b.x - a.x) * frac).toFixed(2)),
				y: Number((a.y + (b.y - a.y) * frac).toFixed(2)),
				z: Number((a.z + (b.z - a.z) * frac).toFixed(2)),
			});
		}
	}
	result.push({
		x: Number(last.x.toFixed(2)),
		y: Number(last.y.toFixed(2)),
		z: Number(last.z.toFixed(2)),
	});
	return result;
}

/**
 * Light Laplacian + endpoint-preserving smoothing pass on control nodes so the resulting
 * spline does not zig-zag on discrete voxel grid corners while staying inside the canal.
 */
function gentlySmoothControlPoints(points: readonly Point3D[]): Point3D[] {
	if (points.length <= 2) return [...points];
	const out: Point3D[] = [];
	const first = points[0];
	if (first) out.push(first);
	for (let i = 1; i < points.length - 1; i++) {
		const prev = points[i - 1];
		const cur = points[i];
		const next = points[i + 1];
		if (!prev || !cur || !next) continue;
		out.push({
			x: Number((0.2 * prev.x + 0.6 * cur.x + 0.2 * next.x).toFixed(2)),
			y: Number((0.2 * prev.y + 0.6 * cur.y + 0.2 * next.y).toFixed(2)),
			z: Number((0.2 * prev.z + 0.6 * cur.z + 0.2 * next.z).toFixed(2)),
		});
	}
	const last = points[points.length - 1];
	if (last) out.push(last);
	return out;
}

/**
 * Computes a minimum-cost 3D path along a dark intraosseous mandibular canal between
 * two clinician-selected seed points (mental foramen <-> mandibular foramen).
 * Works strictly inside a padded corridor bounding box with automatic voxel striding.
 */
export function traceMandibularCanalAutoPath(
	options: TraceMandibularCanalOptions,
): TraceMandibularCanalResult {
	const {
		volume,
		startMm,
		endMm,
		paddingMm = DEFAULT_PADDING_MM,
		maxBboxVoxels = DEFAULT_MAX_BBOX_VOXELS,
		maxNodesExpanded = DEFAULT_MAX_NODES_EXPANDED,
		maxControlPoints = DEFAULT_MAX_CONTROL_POINTS,
		signal,
	} = options;

	if (signal?.aborted) {
		return { ok: false, reasonRu: "Трассировка канала отменена", aborted: true };
	}

	if (
		!volume ||
		!volume.data ||
		volume.isDisposed ||
		volume.dimensions.width < 2 ||
		volume.dimensions.height < 2 ||
		volume.dimensions.depth < 2
	) {
		return { ok: false, reasonRu: "Объём КТ недоступен для трассировки канала" };
	}

	if (!isFinitePoint3D(startMm) || !isFinitePoint3D(endMm)) {
		return { ok: false, reasonRu: "Некорректные координаты начальной или конечной точки" };
	}

	const { width, height, depth } = volume.dimensions;
	const sx = volume.spacingMm.x > 0 ? volume.spacingMm.x : 0.25;
	const sy = volume.spacingMm.y > 0 ? volume.spacingMm.y : 0.25;
	const sz = volume.spacingMm.z > 0 ? volume.spacingMm.z : 0.25;
	const ox = volume.originMm.x;
	const oy = volume.originMm.y;
	const oz = volume.originMm.z;

	const minBoundX = ox - sx * 0.5;
	const maxBoundX = ox + (width - 1) * sx + sx * 0.5;
	const minBoundY = oy - sy * 0.5;
	const maxBoundY = oy + (height - 1) * sy + sy * 0.5;
	const minBoundZ = oz - sz * 0.5;
	const maxBoundZ = oz + (depth - 1) * sz + sz * 0.5;

	const inBounds = (p: Point3D): boolean =>
		p.x >= minBoundX &&
		p.x <= maxBoundX &&
		p.y >= minBoundY &&
		p.y <= maxBoundY &&
		p.z >= minBoundZ &&
		p.z <= maxBoundZ;

	if (!inBounds(startMm) || !inBounds(endMm)) {
		return { ok: false, reasonRu: "Указанные точки находятся за пределами поля КТ" };
	}

	const straightDistMm = Math.hypot(
		endMm.x - startMm.x,
		endMm.y - startMm.y,
		endMm.z - startMm.z,
	);
	if (straightDistMm < 2.0) {
		return {
			ok: false,
			reasonRu: "Точки слишком близко — укажите ментальное и нижнечелюстное отверстия",
		};
	}

	const cal =
		options.calibration ??
		(volume.isCalibrated === true || volume.minHU <= -600
			? {
					airPeakHu: -1000,
					softTissuePeakHu: 40,
					cancellousBoneThresholdHu: 320,
					corticalBoneThresholdHu: 650,
					enamelThresholdHu: 1650,
					metalArtifactThresholdHu: 2800,
					isShiftedRawScale: false,
					shiftOffsetHu: 0,
					confidence: 1,
				}
			: calibrateVolumeFromCbct(volume));
	const shiftHu = cal.shiftOffsetHu;
	const cancellousThresh = Math.max(220, cal.cancellousBoneThresholdHu);
	const corticalThresh = Math.max(cancellousThresh + 200, cal.corticalBoneThresholdHu);
	const lumenMaxHu = Math.max(220, cancellousThresh * 0.85);
	const boneWallThresh = Math.max(280, cancellousThresh);

	const data = volume.data;
	const sliceSize = width * height;

	const startVx = clampInt(Math.round((startMm.x - ox) / sx), 0, width - 1);
	const startVy = clampInt(Math.round((startMm.y - oy) / sy), 0, height - 1);
	const startVz = clampInt(Math.round((startMm.z - oz) / sz), 0, depth - 1);
	const endVx = clampInt(Math.round((endMm.x - ox) / sx), 0, width - 1);
	const endVy = clampInt(Math.round((endMm.y - oy) / sy), 0, height - 1);
	const endVz = clampInt(Math.round((endMm.z - oz) / sz), 0, depth - 1);

	const pad = Math.max(3.0, Math.min(20.0, paddingMm));
	const padX = Math.ceil(pad / sx);
	const padY = Math.ceil(pad / sy);
	const padZ = Math.ceil(pad / sz);

	const boxMinX = clampInt(Math.min(startVx, endVx) - padX, 0, width - 1);
	const boxMaxX = clampInt(Math.max(startVx, endVx) + padX, 0, width - 1);
	const boxMinY = clampInt(Math.min(startVy, endVy) - padY, 0, height - 1);
	const boxMaxY = clampInt(Math.max(startVy, endVy) + padY, 0, height - 1);
	const boxMinZ = clampInt(Math.min(startVz, endVz) - padZ, 0, depth - 1);
	const boxMaxZ = clampInt(Math.max(startVz, endVz) + padZ, 0, depth - 1);

	const spanX = boxMaxX - boxMinX + 1;
	const spanY = boxMaxY - boxMinY + 1;
	const spanZ = boxMaxZ - boxMinZ + 1;

	const bboxBudget = Math.max(1000, maxBboxVoxels);
	let stride = 1;
	let gx = spanX;
	let gy = spanY;
	let gz = spanZ;
	while (gx * gy * gz > bboxBudget && stride < 8) {
		stride++;
		gx = Math.floor((spanX - 1) / stride) + 1;
		gy = Math.floor((spanY - 1) / stride) + 1;
		gz = Math.floor((spanZ - 1) / stride) + 1;
	}

	const nodeCount = gx * gy * gz;
	const gSlice = gx * gy;

	const toGridX = (vx: number) => clampInt(Math.round((vx - boxMinX) / stride), 0, gx - 1);
	const toGridY = (vy: number) => clampInt(Math.round((vy - boxMinY) / stride), 0, gy - 1);
	const toGridZ = (vz: number) => clampInt(Math.round((vz - boxMinZ) / stride), 0, gz - 1);

	const sGx = toGridX(startVx);
	const sGy = toGridY(startVy);
	const sGz = toGridZ(startVz);
	const eGx = toGridX(endVx);
	const eGy = toGridY(endVy);
	const eGz = toGridZ(endVz);

	const startIdx = sGz * gSlice + sGy * gx + sGx;
	const goalIdx = eGz * gSlice + eGy * gx + eGx;

	const stepMmX = sx * stride;
	const stepMmY = sy * stride;
	const stepMmZ = sz * stride;

	const readRawHu = (vx: number, vy: number, vz: number): number => {
		const cx = clampInt(vx, 0, width - 1);
		const cy = clampInt(vy, 0, height - 1);
		const cz = clampInt(vz, 0, depth - 1);
		return (data[cz * sliceSize + cy * width + cx] ?? -1000) + shiftHu;
	};

	const readSmoothedHu = (vx: number, vy: number, vz: number): number => {
		const c = readRawHu(vx, vy, vz);
		const n1 = readRawHu(vx - 1, vy, vz);
		const n2 = readRawHu(vx + 1, vy, vz);
		const n3 = readRawHu(vx, vy - 1, vz);
		const n4 = readRawHu(vx, vy + 1, vz);
		const n5 = readRawHu(vx, vy, vz - 1);
		const n6 = readRawHu(vx, vy, vz + 1);
		return (2 * c + n1 + n2 + n3 + n4 + n5 + n6) * 0.125;
	};

	// Cortical ring offsets at ~2.2 mm and ~3.4 mm to distinguish enclosed canal lumen from open exterior air
	const ring1X = Math.max(1, Math.round(2.2 / sx));
	const ring1Y = Math.max(1, Math.round(2.2 / sy));
	const ring1Z = Math.max(1, Math.round(2.2 / sz));
	const ring2X = Math.max(ring1X + 1, Math.round(3.4 / sx));
	const ring2Y = Math.max(ring1Y + 1, Math.round(3.4 / sy));
	const ring2Z = Math.max(ring1Z + 1, Math.round(3.4 / sz));

	const computeEnclosureRatio = (vx: number, vy: number, vz: number): number => {
		let boneDirs = 0;
		const checkDir = (dx1: number, dy1: number, dz1: number, dx2: number, dy2: number, dz2: number): boolean => {
			return (
				readRawHu(vx + dx1, vy + dy1, vz + dz1) >= boneWallThresh ||
				readRawHu(vx + dx2, vy + dy2, vz + dz2) >= boneWallThresh
			);
		};
		if (checkDir(ring1X, 0, 0, ring2X, 0, 0)) boneDirs++;
		if (checkDir(-ring1X, 0, 0, -ring2X, 0, 0)) boneDirs++;
		if (checkDir(0, ring1Y, 0, 0, ring2Y, 0)) boneDirs++;
		if (checkDir(0, -ring1Y, 0, 0, -ring2Y, 0)) boneDirs++;
		if (checkDir(0, 0, ring1Z, 0, 0, ring2Z)) boneDirs++;
		if (checkDir(0, 0, -ring1Z, 0, 0, -ring2Z)) boneDirs++;
		return boneDirs / 6;
	};

	const costCache = new Float32Array(nodeCount).fill(-1);
	const getNodeCostPerMm = (idx: number, gxi: number, gyi: number, gzi: number): number => {
		const cached = costCache[idx] ?? -1;
		if (cached >= 0) return cached;

		const vx = boxMinX + gxi * stride;
		const vy = boxMinY + gyi * stride;
		const vz = boxMinZ + gzi * stride;
		const hu = readSmoothedHu(vx, vy, vz);

		let costPerMm: number;
		if (hu < -700) {
			costPerMm = 18.0 + Math.min(20.0, (-700 - hu) * 0.02);
		} else if (hu < -450) {
			costPerMm = 10.0;
		} else if (hu <= lumenMaxHu) {
			const enclosed = computeEnclosureRatio(vx, vy, vz);
			if (enclosed >= 0.5) {
				const huBias = Math.max(0, hu - 60) / Math.max(200, lumenMaxHu);
				costPerMm = MIN_COST_PER_MM + (1.0 - enclosed) * 0.8 + huBias * 0.35;
			} else if (enclosed < 0.25) {
				costPerMm = 4.5 + (0.25 - enclosed) * 16.0;
			} else {
				costPerMm = 1.4 + (0.5 - enclosed) * 4.0;
			}
		} else if (hu <= corticalThresh) {
			const denom = Math.max(150, corticalThresh - lumenMaxHu);
			const t = (hu - lumenMaxHu) / denom;
			costPerMm = 3.5 + t * 8.5;
		} else {
			costPerMm = 14.0 + Math.min(25.0, (hu - corticalThresh) * 0.015);
		}

		costCache[idx] = costPerMm;
		return costPerMm;
	};

	// Precompute 26-neighbor offsets and Euclidean step distances in mm
	const neighborDx = new Int8Array(26);
	const neighborDy = new Int8Array(26);
	const neighborDz = new Int8Array(26);
	const neighborDist = new Float32Array(26);
	let nCursor = 0;
	for (let dz = -1; dz <= 1; dz++) {
		for (let dy = -1; dy <= 1; dy++) {
			for (let dx = -1; dx <= 1; dx++) {
				if (dx === 0 && dy === 0 && dz === 0) continue;
				neighborDx[nCursor] = dx;
				neighborDy[nCursor] = dy;
				neighborDz[nCursor] = dz;
				neighborDist[nCursor] = Math.hypot(dx * stepMmX, dy * stepMmY, dz * stepMmZ);
				nCursor++;
			}
		}
	}

	const gScore = new Float32Array(nodeCount).fill(Number.POSITIVE_INFINITY);
	const parent = new Int32Array(nodeCount).fill(-1);
	const closed = new Uint8Array(nodeCount);
	const heap = new TypedMinHeap(Math.min(nodeCount, 4096));

	const heuristic = (x: number, y: number, z: number): number =>
		Math.hypot((eGx - x) * stepMmX, (eGy - y) * stepMmY, (eGz - z) * stepMmZ) * MIN_COST_PER_MM;

	gScore[startIdx] = 0;
	heap.push(startIdx, heuristic(sGx, sGy, sGz));

	let expanded = 0;
	let reached = false;
	const expandLimit = Math.max(500, maxNodesExpanded);

	while (heap.size > 0) {
		if ((expanded & 1023) === 0 && signal?.aborted) {
			return { ok: false, reasonRu: "Трассировка канала отменена", aborted: true };
		}
		if (expanded >= expandLimit) {
			return {
				ok: false,
				reasonRu: "Не удалось уверенно выделить канал в пределах бюджета поиска — уточните положение точек",
			};
		}

		const curIdx = heap.pop();
		if (curIdx < 0 || closed[curIdx] === 1) continue;
		closed[curIdx] = 1;
		expanded++;

		if (curIdx === goalIdx) {
			reached = true;
			break;
		}

		const cz = Math.floor(curIdx / gSlice);
		const rem = curIdx - cz * gSlice;
		const cy = Math.floor(rem / gx);
		const cx = rem - cy * gx;
		const curG = gScore[curIdx] ?? Number.POSITIVE_INFINITY;
		const curCost = getNodeCostPerMm(curIdx, cx, cy, cz);

		for (let k = 0; k < 26; k++) {
			const nx = cx + (neighborDx[k] ?? 0);
			const ny = cy + (neighborDy[k] ?? 0);
			const nz = cz + (neighborDz[k] ?? 0);
			if (nx < 0 || nx >= gx || ny < 0 || ny >= gy || nz < 0 || nz >= gz) continue;

			const nIdx = nz * gSlice + ny * gx + nx;
			if (closed[nIdx] === 1) continue;

			const stepDist = neighborDist[k] ?? 1.0;
			const nextCost = getNodeCostPerMm(nIdx, nx, ny, nz);
			const edgeCost = stepDist * 0.5 * (curCost + nextCost);
			const tentativeG = curG + edgeCost;

			if (tentativeG < (gScore[nIdx] ?? Number.POSITIVE_INFINITY)) {
				gScore[nIdx] = tentativeG;
				parent[nIdx] = curIdx;
				heap.push(nIdx, tentativeG + heuristic(nx, ny, nz));
			}
		}
	}

	if (!reached) {
		return {
			ok: false,
			reasonRu: "Путь между указанными точками не найден — проверьте область обзора КТ",
		};
	}

	// Reconstruct world-mm path and sample true HU statistics along the canal centerline
	const rawPath: Point3D[] = [];
	let huSum = 0;
	let minHu = Number.POSITIVE_INFINITY;
	let maxHu = Number.NEGATIVE_INFINITY;
	let huSamples = 0;
	let traceIdx = goalIdx;
	let safety = 0;

	while (traceIdx >= 0 && safety <= nodeCount) {
		safety++;
		const tz = Math.floor(traceIdx / gSlice);
		const rem = traceIdx - tz * gSlice;
		const ty = Math.floor(rem / gx);
		const tx = rem - ty * gx;

		const vx = clampInt(boxMinX + tx * stride, 0, width - 1);
		const vy = clampInt(boxMinY + ty * stride, 0, height - 1);
		const vz = clampInt(boxMinZ + tz * stride, 0, depth - 1);
		const hu = readRawHu(vx, vy, vz);
		huSum += hu;
		if (hu < minHu) minHu = hu;
		if (hu > maxHu) maxHu = hu;
		huSamples++;

		rawPath.push({
			x: ox + vx * sx,
			y: oy + vy * sy,
			z: oz + vz * sz,
		});

		if (traceIdx === startIdx) break;
		traceIdx = parent[traceIdx] ?? -1;
	}

	rawPath.reverse();
	if (rawPath.length < 2) {
		return { ok: false, reasonRu: "Получена слишком короткая траектория канала" };
	}

	// Preserve exact clinician seed coordinates at both ends
	rawPath[0] = { x: startMm.x, y: startMm.y, z: startMm.z };
	rawPath[rawPath.length - 1] = { x: endMm.x, y: endMm.y, z: endMm.z };

	let rawPathLengthMm = 0;
	for (let i = 1; i < rawPath.length; i++) {
		const a = rawPath[i - 1];
		const b = rawPath[i];
		if (a && b) rawPathLengthMm += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
	}

	const meanHu = huSamples > 0 ? huSum / huSamples : 0;
	const downsampled = downsamplePathArcLength(rawPath, maxControlPoints);
	const controlPoints = gentlySmoothControlPoints(downsampled);

	// Honest confidence score: drops sharply if the path had to cut through dense bone or exterior air
	let confidence = 0.92;
	if (meanHu > corticalThresh) {
		confidence = 0.25;
	} else if (meanHu > cancellousThresh) {
		confidence = 0.5;
	} else if (meanHu < -600) {
		confidence = 0.3;
	} else if (meanHu > lumenMaxHu) {
		confidence = 0.72;
	}

	return {
		ok: true,
		pointsMm: controlPoints,
		rawPathLengthMm: Number(rawPathLengthMm.toFixed(2)),
		meanHu: Number(meanHu.toFixed(1)),
		minHu: Number((Number.isFinite(minHu) ? minHu : 0).toFixed(1)),
		maxHu: Number((Number.isFinite(maxHu) ? maxHu : 0).toFixed(1)),
		confidence: Number(confidence.toFixed(2)),
		expandedNodes: expanded,
		strideVoxels: stride,
	};
}
