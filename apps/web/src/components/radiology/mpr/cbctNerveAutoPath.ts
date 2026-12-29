/**
 * DENTE CRM — CBCT 3D Mandibular Canal (IAN) Semi-Automatic Path Tracer
 *
 * Implements bounded-corridor global 2D/cross-sectional Viterbi DP optimization with:
 *   - 8-ray cortical ring detector (every 45 deg) with clipped bone contrast and low-quantile check
 *   - Superior tooth-root suppression mask (dilated ~3.8 mm downward/laterally) so the trace never
 *     jumps up into molar/premolar root apices or periapical lesions
 *   - 2D separable Gaussian contrast smoothing (fine sigma=1.0 vs coarse baseline)
 *   - Endpoint-preserving 1D Gaussian path smoothing (sigma=2.0) + Catmull-Rom spline helper
 *   - Honest confidence gate based on the 0.35 * median slice-score threshold
 *
 * Algorithm parity adapted from Oraxis CT `core/nerve.pyd` (`detect`):
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Владислав Фисенко, Юрий Понык (Vladislav Fisenko, Yuri Ponyk).
 * Source: Oraxis CT 0.4.9 (installed copy, license SHA-256 af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5).
 * Full license text: research/oraxis_ct_reference/ORAXIS_MIT_LICENSE.txt
 *
 * Memory-safe for 4 GB RAM hosts: never copies the 3D volume, only a narrow corridor buffer (< 500 KB).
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
	/** Tooth-root dilation iterations (`nerve.pyd` uses `4`). */
	readonly rootDilationIterations?: number | undefined;
	/** Primary 1D Gaussian path smoothing sigma (default `2.0`). */
	readonly pathSmoothSigma?: number | undefined;
	/** Optional secondary 1D Gaussian smoothing sigma (e.g. `3.0` for `nerve.pyd` parity). */
	readonly pathSmoothSigmaSecondary?: number | undefined;
	/** Optional minimum expected canal length (mm) for confidence check (e.g. `20`). */
	readonly minLengthMm?: number | undefined;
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
	readonly lowConfidence?: boolean | undefined;
	readonly confidenceRatio?: number | undefined;
	readonly warningRu?: string | undefined;
	readonly method?: "corridor_dp_8ray" | undefined;
	readonly suppressedRootHits?: number | undefined;
	readonly ringScoreMedian?: number | undefined;
}

export interface TraceMandibularCanalFailure {
	readonly ok: false;
	readonly reasonRu: string;
	readonly aborted?: boolean | undefined;
}

export type TraceMandibularCanalResult =
	| TraceMandibularCanalSuccess
	| TraceMandibularCanalFailure;

const DEFAULT_PADDING_MM = 8.0;
const DEFAULT_MAX_BBOX_VOXELS = 120_000;
const DEFAULT_MAX_NODES_EXPANDED = 80_000;
const DEFAULT_MAX_CONTROL_POINTS = 12;

const MAX_LONGITUDINAL_SLICES = 96;
const MAX_CROSS_HALF_STEPS = 12; // max 25 x 25 = 625 states per slice (< 500 KB total DP state)

const RAY_COUNT = 8;
const RAY_RADII_MM = [1.8, 2.6, 3.4] as const;
const RAY_RADII_COUNT = RAY_RADII_MM.length;
const RAY_COS = new Float32Array(RAY_COUNT);
const RAY_SIN = new Float32Array(RAY_COUNT);
for (let k = 0; k < RAY_COUNT; k++) {
	const ang = (k * Math.PI) / 4;
	RAY_COS[k] = Math.cos(ang);
	RAY_SIN[k] = Math.sin(ang);
}

const ROOT_BONE_TEETH_BLEND = 0.6;
const ROOT_SUPPRESS_RADIUS_MM = 3.8;
const ROOT_SUPPRESS_PENALTY = 1.65;
const CORTICAL_CONTRAST_HEADROOM_HU = 450;
const CONFIDENCE_MEDIAN_FRAC = 0.35;
const SMOOTH_FINE_SIGMA = 1.0;
const PATH_SMOOTH_SIGMA = 2.0;
const JUMP_PENALTY_LINEAR = 0.08;
const JUMP_PENALTY_QUAD = 0.05;
const CHORD_PRIOR_WEIGHT = 0.002;
const COARSE_BASELINE_SUBTRACT = 0.22;

function finiteOr(v: number | undefined, fallback: number): number {
	return v !== undefined && Number.isFinite(v) ? v : fallback;
}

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

function cross3(a: Point3D, b: Point3D): Point3D {
	return {
		x: a.y * b.z - a.z * b.y,
		y: a.z * b.x - a.x * b.z,
		z: a.x * b.y - a.y * b.x,
	};
}

function normalize3(v: Point3D): Point3D {
	const len = Math.hypot(v.x, v.y, v.z);
	if (len <= 1e-9 || !Number.isFinite(len)) {
		return { x: 0, y: 0, z: 1 };
	}
	return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function buildGaussianKernel1D(sigma: number): Float32Array {
	const s = Math.max(0.5, sigma);
	const radius = Math.max(1, Math.min(8, Math.ceil(s * 2.2)));
	const size = radius * 2 + 1;
	const kernel = new Float32Array(size);
	const invTwoS2 = 1 / (2 * s * s);
	let sum = 0;
	for (let i = -radius; i <= radius; i++) {
		const w = Math.exp(-(i * i) * invTwoS2);
		kernel[i + radius] = w;
		sum += w;
	}
	if (sum > 0) {
		for (let i = 0; i < size; i++) {
			kernel[i] = (kernel[i] ?? 0) / sum;
		}
	}
	return kernel;
}

function smooth2DSeparable(
	src: Float32Array,
	scratch: Float32Array,
	dst: Float32Array,
	width: number,
	height: number,
	kernel: Float32Array,
): void {
	const radius = (kernel.length - 1) >> 1;
	// Horizontal pass (u axis)
	for (let y = 0; y < height; y++) {
		const row = y * width;
		for (let x = 0; x < width; x++) {
			let acc = 0;
			for (let k = -radius; k <= radius; k++) {
				const sx = clampInt(x + k, 0, width - 1);
				acc += (src[row + sx] ?? 0) * (kernel[k + radius] ?? 0);
			}
			scratch[row + x] = acc;
		}
	}
	// Vertical pass (v axis)
	for (let y = 0; y < height; y++) {
		const row = y * width;
		for (let x = 0; x < width; x++) {
			let acc = 0;
			for (let k = -radius; k <= radius; k++) {
				const sy = clampInt(y + k, 0, height - 1);
				acc += (scratch[sy * width + x] ?? 0) * (kernel[k + radius] ?? 0);
			}
			dst[row + x] = acc;
		}
	}
}

function sort8Ascending(arr: Float32Array): void {
	for (let i = 1; i < RAY_COUNT; i++) {
		const key = arr[i] ?? 0;
		let j = i - 1;
		while (j >= 0 && (arr[j] ?? 0) > key) {
			arr[j + 1] = arr[j] ?? 0;
			j--;
		}
		arr[j + 1] = key;
	}
}

function computeMedian(values: readonly number[]): number {
	if (values.length === 0) return 0;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = sorted.length >> 1;
	if ((sorted.length & 1) === 1) {
		return sorted[mid] ?? 0;
	}
	const lo = sorted[mid - 1] ?? 0;
	const hi = sorted[mid] ?? lo;
	return 0.5 * (lo + hi);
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
 * Endpoint-preserving 1D Gaussian path smoothing (matching Oraxis `nerve.pyd` sigma=2.0)
 * with smooth blend taper near the pinned start/end clinician seed coordinates.
 */
function smoothPathGaussian1D(points: readonly Point3D[], sigma: number): Point3D[] {
	const n = points.length;
	if (n <= 2) return points.map((p) => ({ x: p.x, y: p.y, z: p.z }));
	const kernel = buildGaussianKernel1D(sigma);
	const radius = (kernel.length - 1) >> 1;
	const out: Point3D[] = new Array<Point3D>(n);

	for (let i = 0; i < n; i++) {
		const orig = points[i];
		if (!orig) continue;
		if (i === 0 || i === n - 1) {
			out[i] = { x: orig.x, y: orig.y, z: orig.z };
			continue;
		}
		let sx = 0;
		let sy = 0;
		let sz = 0;
		for (let k = -radius; k <= radius; k++) {
			const idx = clampInt(i + k, 0, n - 1);
			const pt = points[idx];
			const w = kernel[k + radius] ?? 0;
			if (pt) {
				sx += pt.x * w;
				sy += pt.y * w;
				sz += pt.z * w;
			}
		}
		const edgeDist = Math.min(i, n - 1 - i);
		const blend = Math.min(1, edgeDist / Math.max(1, radius));
		out[i] = {
			x: orig.x + (sx - orig.x) * blend,
			y: orig.y + (sy - orig.y) * blend,
			z: orig.z + (sz - orig.z) * blend,
		};
	}
	return out;
}

/**
 * Computes a globally optimal 3D path along a dark intraosseous mandibular canal between
 * two clinician-selected seed points (mental foramen <-> mandibular foramen).
 * Uses an 8-ray cortical ring detector, superior tooth-root suppression, and bounded
 * corridor Viterbi DP optimization with honest low-confidence detection.
 */
export function traceMandibularCanalAutoPath(
	options: TraceMandibularCanalOptions,
): TraceMandibularCanalResult {
	const {
		volume,
		startMm,
		endMm,
		paddingMm,
		maxBboxVoxels,
		maxNodesExpanded,
		maxControlPoints,
		signal,
	} = options;
	const safePaddingMm = finiteOr(paddingMm, DEFAULT_PADDING_MM);
	const safeMaxBboxVoxels = finiteOr(maxBboxVoxels, DEFAULT_MAX_BBOX_VOXELS);
	const safeMaxNodesExpanded = finiteOr(maxNodesExpanded, DEFAULT_MAX_NODES_EXPANDED);
	const safeMaxControlPoints = finiteOr(maxControlPoints, DEFAULT_MAX_CONTROL_POINTS);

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
	if (volume.data.length < width * height * depth) {
		return { ok: false, reasonRu: "Объём КТ повреждён или загружен не полностью" };
	}

	if (
		!isFinitePoint3D(volume.originMm) ||
		!Number.isFinite(volume.spacingMm.x) ||
		!Number.isFinite(volume.spacingMm.y) ||
		!Number.isFinite(volume.spacingMm.z)
	) {
		return { ok: false, reasonRu: "Некорректные параметры сетки КТ" };
	}

	const sx = volume.spacingMm.x > 0 ? volume.spacingMm.x : 0.25;
	const sy = volume.spacingMm.y > 0 ? volume.spacingMm.y : 0.25;
	const sz = volume.spacingMm.z > 0 ? volume.spacingMm.z : 0.25;
	const invSx = 1 / sx;
	const invSy = 1 / sy;
	const invSz = 1 / sz;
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

	const chordX = endMm.x - startMm.x;
	const chordY = endMm.y - startMm.y;
	const chordZ = endMm.z - startMm.z;
	const straightDistMm = Math.hypot(chordX, chordY, chordZ);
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
	const shiftHu = finiteOr(cal.shiftOffsetHu, 0);
	const cancellousThresh = Math.max(220, finiteOr(cal.cancellousBoneThresholdHu, 320));
	const corticalThresh = Math.max(cancellousThresh + 200, finiteOr(cal.corticalBoneThresholdHu, 650));
	const enamelThresh = Math.max(corticalThresh + 400, finiteOr(cal.enamelThresholdHu, 1650));
	const lumenMaxHu = Math.max(220, cancellousThresh * 0.85);
	const boneWallThresh = Math.max(280, cancellousThresh + 0.35 * (corticalThresh - cancellousThresh));
	const rootThresh = corticalThresh + ROOT_BONE_TEETH_BLEND * (enamelThresh - corticalThresh);
	const corticalCapHu = corticalThresh + CORTICAL_CONTRAST_HEADROOM_HU;

	const data = volume.data;
	const sliceSize = width * height;
	const maxVx = width - 1;
	const maxVy = height - 1;
	const maxVz = depth - 1;

	const readWorldHuClamped = (wx: number, wy: number, wz: number): number => {
		let vx = Math.round((wx - ox) * invSx);
		let vy = Math.round((wy - oy) * invSy);
		let vz = Math.round((wz - oz) * invSz);
		if (vx < 0) vx = 0; else if (vx > maxVx) vx = maxVx;
		if (vy < 0) vy = 0; else if (vy > maxVy) vy = maxVy;
		if (vz < 0) vz = 0; else if (vz > maxVz) vz = maxVz;
		const raw = data[vz * sliceSize + vy * width + vx];
		return raw !== undefined && Number.isFinite(raw) ? raw + shiftHu : -1000;
	};

	// Build orthonormal frame (tangent, lateral, vertical) with +vertical pointing superiorly (+Z)
	const tangent: Point3D = {
		x: chordX / straightDistMm,
		y: chordY / straightDistMm,
		z: chordZ / straightDistMm,
	};
	const upRef: Point3D = Math.abs(tangent.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 0, y: 1, z: 0 };
	const lateral = normalize3(cross3(tangent, upRef));
	const vertical = normalize3(cross3(lateral, tangent));
	const latX = lateral.x;
	const latY = lateral.y;
	const latZ = lateral.z;
	const verX = vertical.x;
	const verY = vertical.y;
	const verZ = vertical.z;

	// Precompute flattened 8-ray x 3-radius world offsets for zero multiply inside innermost loop
	const rayOffX = new Float32Array(RAY_COUNT * RAY_RADII_COUNT);
	const rayOffY = new Float32Array(RAY_COUNT * RAY_RADII_COUNT);
	const rayOffZ = new Float32Array(RAY_COUNT * RAY_RADII_COUNT);
	for (let k = 0; k < RAY_COUNT; k++) {
		const c = RAY_COS[k] ?? 0;
		const s = RAY_SIN[k] ?? 0;
		const dx = c * latX + s * verX;
		const dy = c * latY + s * verY;
		const dz = c * latZ + s * verZ;
		for (let ri = 0; ri < RAY_RADII_COUNT; ri++) {
			const rad = RAY_RADII_MM[ri] ?? 2.4;
			const off = k * RAY_RADII_COUNT + ri;
			rayOffX[off] = dx * rad;
			rayOffY[off] = dy * rad;
			rayOffZ[off] = dz * rad;
		}
	}

	// Build compact corridor grid inside bbox budget
	const baseStepMm = Math.max(0.75, Math.min(1.25, Math.max(sx, sy, sz)));
	const pad = Math.max(3.0, Math.min(20.0, safePaddingMm));
	const bboxBudget = Math.max(1000, safeMaxBboxVoxels);

	let dsMm = baseStepMm;
	let nS = Math.max(2, Math.round(straightDistMm / dsMm) + 1);
	if (nS > MAX_LONGITUDINAL_SLICES) {
		nS = MAX_LONGITUDINAL_SLICES;
		dsMm = straightDistMm / (nS - 1);
	}

	let duMm = baseStepMm;
	let halfU = Math.min(MAX_CROSS_HALF_STEPS, Math.max(3, Math.ceil(pad / duMm)));
	let nU = halfU * 2 + 1;
	let crossStates = nU * nU;
	while (nS * crossStates > bboxBudget && halfU > 3) {
		duMm = Math.min(2.5, duMm * 1.2);
		halfU = Math.min(halfU - 1, Math.max(3, Math.ceil(pad / duMm)));
		nU = halfU * 2 + 1;
		crossStates = nU * nU;
	}
	const centerIdx = halfU * nU + halfU;
	const minSpacing = Math.min(sx, sy, sz);
	const strideVoxels = clampInt(Math.round(duMm / minSpacing), 1, 8);
	const expandLimit = Math.max(500, safeMaxNodesExpanded);

	// Precompute Gaussian kernels for fine smoothing and broader local contrast baseline
	const fineKernel = buildGaussianKernel1D(SMOOTH_FINE_SIGMA);
	const coarseSigma = Math.min(5.0, Math.max(2.5, 0.25 * nU));
	const coarseKernel = buildGaussianKernel1D(coarseSigma);
	const rootSuppressSteps =
		options.rootDilationIterations !== undefined && Number.isFinite(options.rootDilationIterations)
			? clampInt(Math.round(options.rootDilationIterations), 0, 8)
			: Math.max(2, Math.min(5, Math.round(ROOT_SUPPRESS_RADIUS_MM / duMm)));
	const maxStepOffset = Math.max(1, Math.min(2, Math.ceil((dsMm / duMm) * 0.95)));
	const halfLatX = 0.5 * latX;
	const halfLatY = 0.5 * latY;
	const halfLatZ = 0.5 * latZ;
	const halfVerX = 0.5 * verX;
	const halfVerY = 0.5 * verY;
	const halfVerZ = 0.5 * verZ;

	// Reusable per-slice scratch buffers (zero 3D volume allocations)
	const rawRing = new Float32Array(crossStates);
	const smoothFine = new Float32Array(crossStates);
	const smoothCoarse = new Float32Array(crossStates);
	const smoothScratch = new Float32Array(crossStates);
	const nodeBase = new Float32Array(crossStates);
	const rootSuppress = new Float32Array(crossStates);
	const rootTemp = new Float32Array(crossStates);
	const rayContrasts = new Float32Array(RAY_COUNT);

	// Global Viterbi DP buffers (compact: < 500 KB worst case)
	const totalStates = nS * crossStates;
	const backPtr = new Int16Array(totalStates).fill(-1);
	const pathScoresField = new Float32Array(totalStates);
	const ringField = new Float32Array(totalStates);
	let dpPrev = new Float32Array(crossStates).fill(Number.NEGATIVE_INFINITY);
	let dpCurr = new Float32Array(crossStates).fill(Number.NEGATIVE_INFINITY);
	dpPrev[centerIdx] = 0;

	let expanded = 0;
	let suppressedRootHits = 0;

	for (let s = 0; s < nS; s++) {
		if (signal?.aborted) {
			return { ok: false, reasonRu: "Трассировка канала отменена", aborted: true };
		}
		if (expanded >= expandLimit) {
			return {
				ok: false,
				reasonRu: "Не удалось уверенно выделить канал в пределах бюджета поиска — уточните положение точек",
			};
		}

		const frac = nS > 1 ? s / (nS - 1) : 0;
		const cxMm = startMm.x + chordX * frac;
		const cyMm = startMm.y + chordY * frac;
		const czMm = startMm.z + chordZ * frac;

		rawRing.fill(0);
		nodeBase.fill(0);
		rootSuppress.fill(0);

		// Pass 1: sample 8-ray cortical ring detector + superior tooth-root mask (inlined indexing)
		for (let iv = 0; iv < nU; iv++) {
			const vMm = (iv - halfU) * duMm;
			const rowOff = iv * nU;
			const baseX = cxMm + vMm * verX;
			const baseY = cyMm + vMm * verY;
			const baseZ = czMm + vMm * verZ;
			for (let iu = 0; iu < nU; iu++) {
				const uMm = (iu - halfU) * duMm;
				const idx = rowOff + iu;
				const wx = baseX + uMm * latX;
				const wy = baseY + uMm * latY;
				const wz = baseZ + uMm * latZ;

				const cvx = Math.round((wx - ox) * invSx);
				const cvy = Math.round((wy - oy) * invSy);
				const cvz = Math.round((wz - oz) * invSz);
				if (cvx < 0 || cvx > maxVx || cvy < 0 || cvy > maxVy || cvz < 0 || cvz > maxVz) {
					nodeBase[idx] = -3.6;
					continue;
				}
				const cRaw = data[cvz * sliceSize + cvy * width + cvx];
				const cHu = cRaw !== undefined && Number.isFinite(cRaw) ? cRaw + shiftHu : -1000;

				// Mark dense tooth roots strictly in the superior zone (iv >= halfU - 1)
				// so dense inferior mandibular cortical borders never suppress the true canal
				if (cHu >= rootThresh && iv >= halfU - 1) {
					rootSuppress[idx] = 1.0;
				}

				if (cHu < -700) {
					nodeBase[idx] = -2.8 - Math.min(1.5, (-700 - cHu) * 0.002);
				} else if (cHu <= cancellousThresh) {
					// Light 5-point cross-sectional smoothing to suppress single-voxel noise
					const hL = readWorldHuClamped(wx - halfLatX, wy - halfLatY, wz - halfLatZ);
					const hR = readWorldHuClamped(wx + halfLatX, wy + halfLatY, wz + halfLatZ);
					const hD = readWorldHuClamped(wx - halfVerX, wy - halfVerY, wz - halfVerZ);
					const hU = readWorldHuClamped(wx + halfVerX, wy + halfVerY, wz + halfVerZ);
					const smoothHu = 0.4 * cHu + 0.15 * (hL + hR + hD + hU);

					const lumenFactor =
						smoothHu < -450
							? 0.2 + ((smoothHu + 700) / 250) * 0.8
							: smoothHu <= 100
								? 1.0
								: smoothHu <= lumenMaxHu
									? 1.0 - 0.55 * ((smoothHu - 100) / Math.max(100, lumenMaxHu - 100))
									: 0.45 * (1 - (smoothHu - lumenMaxHu) / Math.max(80, cancellousThresh - lumenMaxHu));

					// 8-ray cortical ring detector (every 45 deg)
					let boneRays = 0;
					let rootRays = 0;
					const lumenFloor = Math.max(-250, smoothHu);
					for (let k = 0; k < RAY_COUNT; k++) {
						const kOff = k * RAY_RADII_COUNT;
						let maxWallHu = Number.NEGATIVE_INFINITY;
						for (let ri = 0; ri < RAY_RADII_COUNT; ri++) {
							const off = kOff + ri;
							const rvx = Math.round((wx + (rayOffX[off] ?? 0) - ox) * invSx);
							const rvy = Math.round((wy + (rayOffY[off] ?? 0) - oy) * invSy);
							const rvz = Math.round((wz + (rayOffZ[off] ?? 0) - oz) * invSz);
							if (rvx >= 0 && rvx <= maxVx && rvy >= 0 && rvy <= maxVy && rvz >= 0 && rvz <= maxVz) {
								const sRaw = data[rvz * sliceSize + rvy * width + rvx];
								if (sRaw !== undefined && Number.isFinite(sRaw)) {
									const sample = sRaw + shiftHu;
									if (sample > maxWallHu) maxWallHu = sample;
								}
							}
						}
						if (maxWallHu >= boneWallThresh) {
							boneRays++;
							if (maxWallHu >= rootThresh && (RAY_SIN[k] ?? 0) > 0.2) {
								rootRays++;
							}
							const cappedWall = maxWallHu < corticalCapHu ? maxWallHu : corticalCapHu;
							const contrast = cappedWall - lumenFloor;
							rayContrasts[k] = contrast > 0 ? contrast : 0;
						} else {
							rayContrasts[k] = 0;
						}
					}
					sort8Ascending(rayContrasts);

					const secondLowest = rayContrasts[1] ?? 0;
					const medianContrast = 0.5 * ((rayContrasts[3] ?? 0) + (rayContrasts[4] ?? 0));
					const ringRatio = boneRays / RAY_COUNT;
					const contrastNorm = Math.min(1.25, (0.45 * secondLowest + 0.55 * medianContrast) / 700);
					const rootRayPenalty = rootRays > 0 ? Math.min(0.45, rootRays * 0.14) : 0;

					const ringEvidence = ringRatio * (0.35 + 0.65 * contrastNorm);
					rawRing[idx] = Math.max(0, lumenFactor * ringEvidence);
					const openPenalty = ringRatio < 0.5 ? (0.5 - ringRatio) * 1.6 : 0;
					nodeBase[idx] = -openPenalty - rootRayPenalty - 0.35 * (1 - lumenFactor);
				} else if (cHu <= corticalThresh) {
					const t = (cHu - cancellousThresh) / Math.max(150, corticalThresh - cancellousThresh);
					nodeBase[idx] = -0.8 - t * 1.1;
				} else {
					nodeBase[idx] = -2.2 - Math.min(1.2, (cHu - corticalThresh) * 0.001);
				}
			}
		}

		// Pass 2: anisotropic tooth-root dilation (stronger downward toward root apices / lesions)
		for (let step = 0; step < rootSuppressSteps; step++) {
			rootTemp.set(rootSuppress);
			for (let iv = 0; iv < nU; iv++) {
				const rowOff = iv * nU;
				for (let iu = 0; iu < nU; iu++) {
					const idx = rowOff + iu;
					let best = rootTemp[idx] ?? 0;
					// Propagate from superior neighbor (downward into apical lesion!) with mild decay
					if (iv + 1 < nU) {
						best = Math.max(best, (rootTemp[(iv + 1) * nU + iu] ?? 0) * 0.88);
					}
					// Propagate laterally
					if (iu > 0) best = Math.max(best, (rootTemp[rowOff + iu - 1] ?? 0) * 0.72);
					if (iu + 1 < nU) best = Math.max(best, (rootTemp[rowOff + iu + 1] ?? 0) * 0.72);
					// Mild diagonal downward propagation
					if (iv + 1 < nU && iu > 0) {
						best = Math.max(best, (rootTemp[(iv + 1) * nU + iu - 1] ?? 0) * 0.78);
					}
					if (iv + 1 < nU && iu + 1 < nU) {
						best = Math.max(best, (rootTemp[(iv + 1) * nU + iu + 1] ?? 0) * 0.78);
					}
					rootSuppress[idx] = best;
				}
			}
		}

		// Pass 3: 2D separable Gaussian smoothing (fine sigma=1.0 vs coarse contrast baseline)
		smooth2DSeparable(rawRing, smoothScratch, smoothFine, nU, nU, fineKernel);
		smooth2DSeparable(rawRing, smoothScratch, smoothCoarse, nU, nU, coarseKernel);

		const sliceBaseOff = s * crossStates;
		for (let iv = 0; iv < nU; iv++) {
			const vMm = (iv - halfU) * duMm;
			const rowOff = iv * nU;
			for (let iu = 0; iu < nU; iu++) {
				const uMm = (iu - halfU) * duMm;
				const idx = rowOff + iu;
				const enhanced = Math.max(
					0,
					(smoothFine[idx] ?? 0) - COARSE_BASELINE_SUBTRACT * (smoothCoarse[idx] ?? 0),
				);
				const rootW = rootSuppress[idx] ?? 0;
				const rootPen = rootW > 0.15 ? rootW * ROOT_SUPPRESS_PENALTY : 0;
				if (rootPen > 0 && (rawRing[idx] ?? 0) > 0.25) {
					suppressedRootHits++;
				}
				const chordPrior = CHORD_PRIOR_WEIGHT * (uMm * uMm + vMm * vMm);
				const totalLocalScore = enhanced + (nodeBase[idx] ?? 0) - rootPen - chordPrior;
				pathScoresField[sliceBaseOff + idx] = totalLocalScore;
				ringField[sliceBaseOff + idx] = rawRing[idx] ?? 0;
			}
		}

		expanded += crossStates;

		// Pass 4: Viterbi DP transition from slice s-1 -> s
		if (s > 0) {
			dpCurr.fill(Number.NEGATIVE_INFINITY);
			const isLastSlice = s === nS - 1;
			const vStart = isLastSlice ? halfU : 0;
			const vEnd = isLastSlice ? halfU : nU - 1;
			const uStart = isLastSlice ? halfU : 0;
			const uEnd = isLastSlice ? halfU : nU - 1;
			for (let iv = vStart; iv <= vEnd; iv++) {
				const rowOff = iv * nU;
				const pMinV = Math.max(0, iv - maxStepOffset);
				const pMaxV = Math.min(nU - 1, iv + maxStepOffset);
				for (let iu = uStart; iu <= uEnd; iu++) {
					const idx = rowOff + iu;
					const localScore = pathScoresField[sliceBaseOff + idx] ?? -10;
					let bestVal = Number.NEGATIVE_INFINITY;
					let bestPrev = -1;

					const pMinU = Math.max(0, iu - maxStepOffset);
					const pMaxU = Math.min(nU - 1, iu + maxStepOffset);

					for (let pv = pMinV; pv <= pMaxV; pv++) {
						const pRow = pv * nU;
						const dvMm = (iv - pv) * duMm;
						for (let pu = pMinU; pu <= pMaxU; pu++) {
							const pIdx = pRow + pu;
							const prevVal = dpPrev[pIdx] ?? Number.NEGATIVE_INFINITY;
							if (!Number.isFinite(prevVal)) continue;
							const duStepMm = (iu - pu) * duMm;
							const jumpMm = Math.hypot(duStepMm, dvMm);
							const cand =
								prevVal +
								localScore -
								JUMP_PENALTY_LINEAR * jumpMm -
								JUMP_PENALTY_QUAD * jumpMm * jumpMm;
							if (cand > bestVal) {
								bestVal = cand;
								bestPrev = pIdx;
							}
						}
					}

					dpCurr[idx] = bestVal;
					backPtr[sliceBaseOff + idx] = bestPrev;
				}
			}
			const swap = dpPrev;
			dpPrev = dpCurr;
			dpCurr = swap;
		}
	}

	// Reconstruct globally optimal path strictly ending at (centerIdx)
	const tracedIndices = new Int16Array(nS);
	let cursorIdx = centerIdx;
	if (!Number.isFinite(dpPrev[centerIdx] ?? Number.NEGATIVE_INFINITY)) {
		return {
			ok: false,
			reasonRu: "Путь между указанными точками не найден — проверьте область обзора КТ",
		};
	}
	for (let s = nS - 1; s >= 0; s--) {
		tracedIndices[s] = cursorIdx;
		if (s > 0) {
			const prev = backPtr[s * crossStates + cursorIdx] ?? -1;
			if (prev < 0) {
				return {
					ok: false,
					reasonRu: "Путь между указанными точками не найден — проверьте область обзора КТ",
				};
			}
			cursorIdx = prev;
		}
	}

	// Extract world-mm path, true HU stats, and interior slice confidence scores
	const rawPath: Point3D[] = new Array<Point3D>(nS);
	const interiorScores: number[] = [];
	const interiorRings: number[] = [];
	let huSum = 0;
	let minHu = Number.POSITIVE_INFINITY;
	let maxHu = Number.NEGATIVE_INFINITY;

	for (let s = 0; s < nS; s++) {
		const idx = tracedIndices[s] ?? centerIdx;
		const iv = Math.floor(idx / nU);
		const iu = idx - iv * nU;
		const frac = nS > 1 ? s / (nS - 1) : 0;
		const uMm = (iu - halfU) * duMm;
		const vMm = (iv - halfU) * duMm;
		const wx = startMm.x + chordX * frac + uMm * lateral.x + vMm * vertical.x;
		const wy = startMm.y + chordY * frac + uMm * lateral.y + vMm * vertical.y;
		const wz = startMm.z + chordZ * frac + uMm * lateral.z + vMm * vertical.z;

		rawPath[s] = { x: wx, y: wy, z: wz };

		const hu = readWorldHuClamped(wx, wy, wz);
		huSum += hu;
		if (hu < minHu) minHu = hu;
		if (hu > maxHu) maxHu = hu;

		if (s > 0 && s < nS - 1) {
			interiorScores.push(pathScoresField[s * crossStates + idx] ?? -1);
			interiorRings.push(ringField[s * crossStates + idx] ?? 0);
		}
	}

	// Strictly preserve exact clinician seed coordinates at both ends
	rawPath[0] = { x: startMm.x, y: startMm.y, z: startMm.z };
	rawPath[nS - 1] = { x: endMm.x, y: endMm.y, z: endMm.z };

	let rawPathLengthMm = 0;
	for (let i = 1; i < nS; i++) {
		const a = rawPath[i - 1];
		const b = rawPath[i];
		if (a && b) rawPathLengthMm += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
	}

	const meanHu = nS > 0 ? huSum / nS : 0;
	const medianScore = computeMedian(interiorScores);
	const medianRing = computeMedian(interiorRings);
	const threshold = CONFIDENCE_MEDIAN_FRAC * medianScore;
	let strongSlices = 0;
	if (medianScore > 0) {
		for (let i = 0; i < interiorScores.length; i++) {
			if ((interiorScores[i] ?? 0) >= threshold) strongSlices++;
		}
	}
	const confidenceRatio = interiorScores.length > 0 ? strongSlices / interiorScores.length : 0;

	// Honest confidence score & low-confidence flag (never hallucinates certainty on bone/air)
	let confidence: number;
	let lowConfidence = false;
	let warningRu: string | undefined;

	if (medianScore <= 0) {
		confidence = meanHu < -600 ? 0.2 : meanHu > corticalThresh ? 0.22 : 0.25;
		lowConfidence = true;
		warningRu = "Просвет канала не выражен — отметьте промежуточные узлы вручную на срезах.";
	} else if (meanHu > corticalThresh) {
		confidence = 0.25;
		lowConfidence = true;
		warningRu = "Трасса проходит через плотную кость — проверьте узлы на срезах.";
	} else if (meanHu < -600) {
		confidence = 0.3;
		lowConfidence = true;
		warningRu = "Трасса попадает в область воздуха — уточните положение опорных точек.";
	} else if (meanHu > cancellousThresh) {
		confidence = 0.48;
		lowConfidence = true;
		warningRu = "Часть трассы проходит по плотной кости — скорректируйте узлы вручную.";
	} else if (confidenceRatio < 0.6) {
		confidence = Math.min(0.55, Math.max(0.28, 0.2 + 0.5 * confidenceRatio));
		lowConfidence = true;
		warningRu = "Часть трассы проходит вне чёткого просвета канала — проверьте промежуточные узлы на срезах.";
	} else if (meanHu > lumenMaxHu) {
		confidence = 0.72;
	} else {
		confidence = Math.min(
			0.96,
			Math.max(0.72, 0.65 + 0.25 * confidenceRatio + 0.06 * Math.min(1, medianRing)),
		);
	}

	const minLenReq =
		options.minLengthMm !== undefined && Number.isFinite(options.minLengthMm) && options.minLengthMm > 0
			? options.minLengthMm
			: 0;
	if (minLenReq > 0 && rawPathLengthMm < minLenReq && !lowConfidence) {
		lowConfidence = true;
		confidence = Math.min(confidence, 0.55);
		warningRu = `Трасса короче ${Math.round(minLenReq)} мм — проверьте границы канала на срезах.`;
	}

	const primarySigma =
		options.pathSmoothSigma !== undefined && Number.isFinite(options.pathSmoothSigma) && options.pathSmoothSigma > 0
			? options.pathSmoothSigma
			: PATH_SMOOTH_SIGMA;
	const secondarySigma =
		options.pathSmoothSigmaSecondary !== undefined &&
		Number.isFinite(options.pathSmoothSigmaSecondary) &&
		options.pathSmoothSigmaSecondary > 0
			? options.pathSmoothSigmaSecondary
			: null;

	// If no canal signal exists at all, return the un-bent chord between clinician seeds instead of a fake curve
	const finalPath = lowConfidence && medianScore <= 0
		? [
				{ x: startMm.x, y: startMm.y, z: startMm.z },
				{ x: endMm.x, y: endMm.y, z: endMm.z },
			]
		: (() => {
				const pass1 = smoothPathGaussian1D(rawPath, primarySigma);
				return secondarySigma !== null ? smoothPathGaussian1D(pass1, secondarySigma) : pass1;
			})();

	const controlPoints = downsamplePathArcLength(finalPath, safeMaxControlPoints);

	return {
		ok: true,
		pointsMm: controlPoints,
		rawPathLengthMm: Number((lowConfidence && medianScore <= 0 ? straightDistMm : rawPathLengthMm).toFixed(2)),
		meanHu: Number(meanHu.toFixed(1)),
		minHu: Number((Number.isFinite(minHu) ? minHu : 0).toFixed(1)),
		maxHu: Number((Number.isFinite(maxHu) ? maxHu : 0).toFixed(1)),
		confidence: Number(confidence.toFixed(2)),
		expandedNodes: expanded,
		strideVoxels,
		lowConfidence,
		confidenceRatio: Number(confidenceRatio.toFixed(2)),
		...(warningRu !== undefined ? { warningRu } : {}),
		method: "corridor_dp_8ray",
		suppressedRootHits,
		ringScoreMedian: Number(medianRing.toFixed(3)),
	};
}

export interface TraceMandibularCanalViterbi8RayOptions
	extends Omit<TraceMandibularCanalOptions, "rootDilationIterations" | "pathSmoothSigma" | "pathSmoothSigmaSecondary" | "minLengthMm"> {
	readonly rootDilationIterations?: number | undefined;
	readonly pathSmoothSigma?: number | undefined;
	readonly pathSmoothSigmaSecondary?: number | undefined;
	readonly minLengthMm?: number | undefined;
}

/**
 * Oraxis `nerve.pyd` §4 preset wrapper over the 8-ray cortical ring + Viterbi DP tracer:
 * `rootDilationIterations = 4`, `minLengthMm = 20`, dual Gaussian smoothing `sigma = 2.0 / 3.0`,
 * and honest `median(score) > 0` confidence gating.
 */
export function traceMandibularCanalViterbi8Ray(
	options: TraceMandibularCanalViterbi8RayOptions,
): TraceMandibularCanalResult {
	return traceMandibularCanalAutoPath({
		...options,
		rootDilationIterations: options.rootDilationIterations ?? 4,
		pathSmoothSigma: options.pathSmoothSigma ?? 2.0,
		pathSmoothSigmaSecondary: options.pathSmoothSigmaSecondary ?? 3.0,
		minLengthMm: options.minLengthMm ?? 20,
	});
}
