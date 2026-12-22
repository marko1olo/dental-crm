/**
 * SPDX-License-Identifier: MIT | Copyright (c) 2026 Владислав Фисенко, Юрий Понык (Vladislav Fisenko, Yuri Ponyk)
 * Source: Oraxis CT 0.4.9 (installed copy, license SHA-256 af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)
 *
 * archToothSdfFusion.ts — Bounded local SDF consensus fusion (`GRID = 0.35 mm`, pad `1.5 mm`),
 * axes cut-window PCA pass, fallback arch polyline estimation, and working-memory budgeting.
 */

import type { CbctVoxelVolume, Point2D, Point3D } from "../../cbctMprMath";
import { jacobiEigenSymmetric3x3 } from "../cbctToothAxisSegmentation";
import type { DetectedArchCrownSegment } from "./archCrownSeamDp";

export type ToothSegmentationPassName = "axes" | "polar" | "shed";

export const ENSEMBLE_PASS_ORDER: readonly ToothSegmentationPassName[] = ["axes", "polar", "shed"];
export const ENSEMBLE_VOXEL_STEP_LIMIT_MM = 0.6;
export const ENSEMBLE_SDF_GRID_MM = 0.35;
export const ENSEMBLE_SDF_PAD_MM = 1.5;
export const ENSEMBLE_NEAR_CENTROID_MM = 4.5;
export const ENSEMBLE_APART_GAP_MM = 0.8;
export const ENSEMBLE_SINGLE_WAY_GAP_MM = 9.0;
export const ENSEMBLE_MAX_SDF_CELLS_PER_TOOTH = 45_000;
export const ENSEMBLE_MAX_SEGMENTS = 32;

export interface ToothPassCandidate {
	readonly pass: ToothSegmentationPassName;
	readonly centroidMm: Point3D;
	readonly longAxisUnit: Point3D;
	readonly rootApexMm: Point3D;
	readonly crownEndMm: Point3D;
	readonly lengthMm: number;
	readonly widthMm: number;
	readonly thicknessMm: number;
	readonly tiltFromVerticalDeg: number;
	readonly elongationRatio: number;
	readonly hasMetalArtifact: boolean;
	readonly voxelIndices: Int32Array;
}

export interface ToothSdfConsensusResult {
	readonly ways: number;
	readonly passesFound: readonly ToothSegmentationPassName[];
	readonly centroidMm: Point3D;
	readonly longAxisUnit: Point3D;
	readonly rootApexMm: Point3D;
	readonly crownEndMm: Point3D;
	readonly lengthMm: number;
	readonly widthMm: number;
	readonly thicknessMm: number;
	readonly tiltFromVerticalDeg: number;
	readonly elongationRatio: number;
	readonly gapMm: number;
	readonly sdfGridStepUsedMm: number;
	readonly sdfCellCount: number;
	readonly consensusVoxelIndices: Int32Array;
	readonly warningsRu: readonly string[];
}

export function dist3Mm(a: Point3D, b: Point3D): number {
	return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/**
 * Estimates worst-case working memory (bytes) of our bounded per-tooth ensemble buffers
 * (zero full-volume float allocations, safe for 4 GB RAM / HDD hosts).
 */
export function estimateFullArchWorkingMemoryBytes(
	stripCells = 180_000,
	sdfCellsPerTooth = ENSEMBLE_MAX_SDF_CELLS_PER_TOOTH,
): number {
	const clampedStrip = Math.max(0, Math.min(250_000, Math.floor(stripCells)));
	const clampedSdf = Math.max(0, Math.min(ENSEMBLE_MAX_SDF_CELLS_PER_TOOTH, Math.floor(sdfCellsPerTooth)));
	const stripBytes = clampedStrip * (4 * 4);
	// Streaming SDF fusion evaluates mean distance on the fly (no persistent full SDF float grid needed)
	const sdfBytes = clampedSdf * 2;
	const localRoiBytes = 40_000 * (2 + 4);
	return stripBytes + sdfBytes + localRoiBytes;
}

/**
 * Estimates a compact horseshoe polyline from a small band around mid-Z when no explicit
 * `DentalArchCurve` is provided. Never allocates a full-volume buffer.
 */
export function buildFallbackArchPolyline(
	volume: CbctVoxelVolume,
	minToothHu: number,
	planeZMm: number,
): Point2D[] {
	const data = volume.data;
	if (!data) return [];
	const { width, height, depth } = volume.dimensions;
	const { x: sx, y: sy, z: sz } = volume.spacingMm;
	const zCenter = Math.max(0, Math.min(depth - 1, Math.round((planeZMm - volume.originMm.z) / sz)));
	const zMin = Math.max(0, zCenter - 2);
	const zMax = Math.min(depth - 1, zCenter + 2);
	const step = Math.max(1, Math.floor(Math.max(width, height) / 96));

	const ptsX: number[] = [];
	const ptsY: number[] = [];
	const sliceStride = width * height;
	for (let z = zMin; z <= zMax; z++) {
		const zOff = z * sliceStride;
		for (let y = 0; y < height; y += step) {
			const yOff = zOff + y * width;
			for (let x = 0; x < width; x += step) {
				const hu = data[yOff + x] ?? -1024;
				if (hu >= minToothHu) {
					ptsX.push(volume.originMm.x + x * sx);
					ptsY.push(volume.originMm.y + y * sy);
				}
			}
		}
	}
	if (ptsX.length < 16) return [];

	let minX = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let sumX = 0;
	let sumY = 0;
	for (let i = 0; i < ptsX.length; i++) {
		const px = ptsX[i] ?? 0;
		const py = ptsY[i] ?? 0;
		if (px < minX) minX = px;
		if (px > maxX) maxX = px;
		sumX += px;
		sumY += py;
	}
	const spanX = maxX - minX;
	if (spanX < 6.0) return [];
	const midY = sumY / ptsY.length;

	const bins = 17;
	const binWidth = spanX / (bins - 1);
	const rawPoly: Point2D[] = [];
	for (let b = 0; b < bins; b++) {
		const bx = minX + b * binWidth;
		let accY = 0;
		let cnt = 0;
		for (let i = 0; i < ptsX.length; i++) {
			const px = ptsX[i] ?? 0;
			if (Math.abs(px - bx) <= binWidth * 0.75) {
				accY += ptsY[i] ?? midY;
				cnt++;
			}
		}
		if (cnt > 0) rawPoly.push({ x: bx, y: accY / cnt });
	}
	return rawPoly.length >= 2 ? rawPoly : [{ x: minX, y: midY }, { x: sumX / ptsX.length, y: midY }, { x: maxX, y: midY }];
}

/**
 * Pass 1 (`axes`): bounded cut-window extraction along `[sStartMm..sEndMm]` using PCA/Jacobi.
 * Supports metal-dominant implant fixtures without rejecting them as `SEED_IN_METAL`.
 */
export function runAxesCutWindowPass(
	volume: CbctVoxelVolume,
	seg: DetectedArchCrownSegment,
	minToothHu: number,
	metalThresholdHu: number,
	crownDirection: "+z" | "-z",
): ToothPassCandidate | null {
	const data = volume.data;
	if (!data) return null;
	const { width, height, depth } = volume.dimensions;
	const { x: sx, y: sy, z: sz } = volume.spacingMm;
	const halfMd = Math.max(2.6, Math.min(11.0, seg.widthMdMm * 0.58));
	const halfBl = 5.8;
	const halfZ = Math.max(7.5, Math.min(13.5, Math.max(seg.crownHeightMm * 0.85, 10.5)));
	const c = seg.centerWorldMm;
	const rHoriz = Math.hypot(halfMd, halfBl);

	const x0 = Math.max(0, Math.floor((c.x - rHoriz - volume.originMm.x) / sx));
	const x1 = Math.min(width - 1, Math.ceil((c.x + rHoriz - volume.originMm.x) / sx));
	const y0 = Math.max(0, Math.floor((c.y - rHoriz - volume.originMm.y) / sy));
	const y1 = Math.min(height - 1, Math.ceil((c.y + rHoriz - volume.originMm.y) / sy));
	const z0 = Math.max(0, Math.floor((c.z - halfZ - volume.originMm.z) / sz));
	const z1 = Math.min(depth - 1, Math.ceil((c.z + halfZ - volume.originMm.z) / sz));

	const tx = seg.archTangent.x;
	const ty = seg.archTangent.y;
	const nx = seg.buccalNormal.x;
	const ny = seg.buccalNormal.y;
	const sliceStride = width * height;

	const collected: number[] = [];
	const xs: number[] = [];
	const ys: number[] = [];
	const zs: number[] = [];
	let metalCount = 0;

	for (let z = z0; z <= z1; z++) {
		const wz = volume.originMm.z + z * sz;
		const zOff = z * sliceStride;
		for (let y = y0; y <= y1; y++) {
			const wy = volume.originMm.y + y * sy;
			const dyC = wy - c.y;
			const yOff = zOff + y * width;
			for (let x = x0; x <= x1; x++) {
				const wx = volume.originMm.x + x * sx;
				const dxC = wx - c.x;
				if (Math.abs(dxC * tx + dyC * ty) > halfMd) continue;
				if (Math.abs(dxC * nx + dyC * ny) > halfBl) continue;
				const hu = data[yOff + x] ?? -1024;
				const isMetal = hu >= metalThresholdHu;
				if (isMetal) metalCount++;
				const keep = seg.isMetalDominant ? isMetal : hu >= minToothHu && !isMetal;
				if (!keep) continue;
				collected.push(yOff + x);
				xs.push(wx);
				ys.push(wy);
				zs.push(wz);
			}
		}
	}

	if (collected.length < 12) return null;

	const n = collected.length;
	let sumX = 0;
	let sumY = 0;
	let sumZ = 0;
	for (let i = 0; i < n; i++) {
		sumX += xs[i] ?? 0;
		sumY += ys[i] ?? 0;
		sumZ += zs[i] ?? 0;
	}
	const cx = sumX / n;
	const cy = sumY / n;
	const cz = sumZ / n;

	let cxx = 0;
	let cxy = 0;
	let cxz = 0;
	let cyy = 0;
	let cyz = 0;
	let czz = 0;
	for (let i = 0; i < n; i++) {
		const dx = (xs[i] ?? cx) - cx;
		const dy = (ys[i] ?? cy) - cy;
		const dz = (zs[i] ?? cz) - cz;
		cxx += dx * dx;
		cxy += dx * dy;
		cxz += dx * dz;
		cyy += dy * dy;
		cyz += dy * dz;
		czz += dz * dz;
	}
	const invN = 1 / n;
	const { eigenvalues, eigenvectors } = jacobiEigenSymmetric3x3([
		cxx * invN, cxy * invN, cxz * invN,
		cxy * invN, cyy * invN, cyz * invN,
		cxz * invN, cyz * invN, czz * invN,
	]);
	let axis = eigenvectors[0];
	const upSign = crownDirection === "-z" ? -1 : 1;
	if (axis.z * upSign < 0) {
		axis = { x: -axis.x, y: -axis.y, z: -axis.z };
	}
	const u1 = eigenvectors[1];
	const u2 = eigenvectors[2];

	let minP0 = Number.POSITIVE_INFINITY;
	let maxP0 = Number.NEGATIVE_INFINITY;
	let minP1 = Number.POSITIVE_INFINITY;
	let maxP1 = Number.NEGATIVE_INFINITY;
	let minP2 = Number.POSITIVE_INFINITY;
	let maxP2 = Number.NEGATIVE_INFINITY;
	for (let i = 0; i < n; i++) {
		const dx = (xs[i] ?? cx) - cx;
		const dy = (ys[i] ?? cy) - cy;
		const dz = (zs[i] ?? cz) - cz;
		const p0 = dx * axis.x + dy * axis.y + dz * axis.z;
		const p1 = dx * u1.x + dy * u1.y + dz * u1.z;
		const p2 = dx * u2.x + dy * u2.y + dz * u2.z;
		if (p0 < minP0) minP0 = p0;
		if (p0 > maxP0) maxP0 = p0;
		if (p1 < minP1) minP1 = p1;
		if (p1 > maxP1) maxP1 = p1;
		if (p2 < minP2) minP2 = p2;
		if (p2 > maxP2) maxP2 = p2;
	}

	const pad0 = Math.abs(axis.x) * sx + Math.abs(axis.y) * sy + Math.abs(axis.z) * sz;
	const pad1 = Math.abs(u1.x) * sx + Math.abs(u1.y) * sy + Math.abs(u1.z) * sz;
	const pad2 = Math.abs(u2.x) * sx + Math.abs(u2.y) * sy + Math.abs(u2.z) * sz;
	const elongationRatio =
		eigenvalues[1] > 1e-6 ? Math.sqrt(Math.max(0, eigenvalues[0]) / eigenvalues[1]) : 1;
	const tiltFromVerticalDeg = (Math.acos(Math.max(0, Math.min(1, Math.abs(axis.z)))) * 180) / Math.PI;

	return {
		pass: "axes",
		centroidMm: { x: cx, y: cy, z: cz },
		longAxisUnit: axis,
		rootApexMm: { x: cx + axis.x * minP0, y: cy + axis.y * minP0, z: cz + axis.z * minP0 },
		crownEndMm: { x: cx + axis.x * maxP0, y: cy + axis.y * maxP0, z: cz + axis.z * maxP0 },
		lengthMm: Math.max(0, maxP0 - minP0 + pad0),
		widthMm: Math.max(0, maxP1 - minP1 + pad1),
		thicknessMm: Math.max(0, maxP2 - minP2 + pad2),
		tiltFromVerticalDeg,
		elongationRatio,
		hasMetalArtifact: metalCount > 0,
		voxelIndices: Int32Array.from(collected),
	};
}

function signedDistanceToEllipticCylinder(
	px: number,
	py: number,
	pz: number,
	cand: ToothPassCandidate,
): number {
	const dx = px - cand.centroidMm.x;
	const dy = py - cand.centroidMm.y;
	const dz = pz - cand.centroidMm.z;
	const ax = cand.longAxisUnit;
	const axial = dx * ax.x + dy * ax.y + dz * ax.z;
	const rx = dx - axial * ax.x;
	const ry = dy - axial * ax.y;
	const rz = dz - axial * ax.z;
	const radial = Math.hypot(rx, ry, rz);
	const halfLen = Math.max(0.5, cand.lengthMm * 0.5);
	const effRadius = Math.max(0.5, (cand.widthMm + cand.thicknessMm) * 0.25);
	const dAxial = Math.abs(axial) - halfLen;
	const dRadial = radial - effRadius;
	const outside = Math.hypot(Math.max(dAxial, 0), Math.max(dRadial, 0));
	const inside = Math.min(Math.max(dAxial, dRadial), 0);
	return outside + inside;
}

/**
 * Streaming consensus SDF fusion (`teethseg.fuse`) across 1–3 independent geometric passes on a compact
 * per-tooth regular grid (`GRID = 0.35 mm`, padding `1.5 mm`, adaptive step capped at `45_000` cells).
 * - If `ways === 1`: sets `gapMm = 9.0` and emits `'Зуб виден плохо...'`.
 * - If `ways >= 2 && gapMm > 0.8`: emits `'Граница зуба местами видна плохо.'`.
 */
export function fuseToothConsensusSdf(
	candidates: readonly ToothPassCandidate[],
	volume: CbctVoxelVolume,
	signal?: AbortSignal | undefined,
): ToothSdfConsensusResult | null {
	if (signal?.aborted || candidates.length === 0) return null;

	const anchor = candidates[0];
	if (!anchor) return null;
	const grouped: ToothPassCandidate[] = [];
	const seenPass = new Set<ToothSegmentationPassName>();
	for (const cand of candidates) {
		if (seenPass.has(cand.pass)) continue;
		if (dist3Mm(cand.centroidMm, anchor.centroidMm) <= ENSEMBLE_NEAR_CENTROID_MM) {
			grouped.push(cand);
			seenPass.add(cand.pass);
		}
	}
	if (grouped.length === 0) grouped.push(anchor);

	const ways = grouped.length;
	const passesFound = grouped.map((g) => g.pass);
	const invW = 1 / ways;
	let cx = 0;
	let cy = 0;
	let cz = 0;
	let axX = 0;
	let axY = 0;
	let axZ = 0;
	let sumLen = 0;
	let sumWid = 0;
	let sumThk = 0;
	let sumElong = 0;

	const refAxis = grouped[0]?.longAxisUnit ?? { x: 0, y: 0, z: 1 };
	for (const g of grouped) {
		cx += g.centroidMm.x;
		cy += g.centroidMm.y;
		cz += g.centroidMm.z;
		const sign =
			g.longAxisUnit.x * refAxis.x +
				g.longAxisUnit.y * refAxis.y +
				g.longAxisUnit.z * refAxis.z >=
			0
				? 1
				: -1;
		axX += g.longAxisUnit.x * sign;
		axY += g.longAxisUnit.y * sign;
		axZ += g.longAxisUnit.z * sign;
		sumLen += g.lengthMm;
		sumWid += g.widthMm;
		sumThk += g.thicknessMm;
		sumElong += g.elongationRatio;
	}
	const centroidMm: Point3D = { x: cx * invW, y: cy * invW, z: cz * invW };
	const axLen = Math.hypot(axX, axY, axZ) || 1;
	const longAxisUnit: Point3D = { x: axX / axLen, y: axY / axLen, z: axZ / axLen };
	const lengthMm = sumLen * invW;
	const widthMm = sumWid * invW;
	const thicknessMm = sumThk * invW;
	const elongationRatio = sumElong * invW;
	const tiltFromVerticalDeg =
		(Math.acos(Math.max(0, Math.min(1, Math.abs(longAxisUnit.z)))) * 180) / Math.PI;
	const rootApexMm: Point3D = {
		x: centroidMm.x - longAxisUnit.x * lengthMm * 0.5,
		y: centroidMm.y - longAxisUnit.y * lengthMm * 0.5,
		z: centroidMm.z - longAxisUnit.z * lengthMm * 0.5,
	};
	const crownEndMm: Point3D = {
		x: centroidMm.x + longAxisUnit.x * lengthMm * 0.5,
		y: centroidMm.y + longAxisUnit.y * lengthMm * 0.5,
		z: centroidMm.z + longAxisUnit.z * lengthMm * 0.5,
	};

	const halfExtentXY = Math.max(2.5, Math.max(widthMm, thicknessMm) * 0.55) + ENSEMBLE_SDF_PAD_MM;
	const halfExtentZ = Math.max(3.5, lengthMm * 0.55) + ENSEMBLE_SDF_PAD_MM;
	let gridStep = ENSEMBLE_SDF_GRID_MM;
	let nx = Math.max(3, Math.ceil((halfExtentXY * 2) / gridStep) + 1);
	let ny = Math.max(3, Math.ceil((halfExtentXY * 2) / gridStep) + 1);
	let nz = Math.max(3, Math.ceil((halfExtentZ * 2) / gridStep) + 1);
	if (nx * ny * nz > ENSEMBLE_MAX_SDF_CELLS_PER_TOOTH) {
		const scale = Math.cbrt((nx * ny * nz) / ENSEMBLE_MAX_SDF_CELLS_PER_TOOTH);
		gridStep = gridStep * scale * 1.05;
		nx = Math.max(3, Math.ceil((halfExtentXY * 2) / gridStep) + 1);
		ny = Math.max(3, Math.ceil((halfExtentXY * 2) / gridStep) + 1);
		nz = Math.max(3, Math.ceil((halfExtentZ * 2) / gridStep) + 1);
	}
	const sdfCellCount = nx * ny * nz;
	const xMin = centroidMm.x - ((nx - 1) * gridStep) * 0.5;
	const yMin = centroidMm.y - ((ny - 1) * gridStep) * 0.5;
	const zMin = centroidMm.z - ((nz - 1) * gridStep) * 0.5;

	let gapMm: number;
	const consensusVoxels = new Set<number>();
	const { width: vw, height: vh, depth: vd } = volume.dimensions;
	const vSlice = vw * vh;
	const boundaryDiffs: number[] = [];

	for (let k = 0; k < nz; k++) {
		if ((k & 3) === 0 && signal?.aborted) return null;
		const wz = zMin + k * gridStep;
		const vz = Math.round((wz - volume.originMm.z) / volume.spacingMm.z);
		for (let j = 0; j < ny; j++) {
			const wy = yMin + j * gridStep;
			const vy = Math.round((wy - volume.originMm.y) / volume.spacingMm.y);
			for (let i = 0; i < nx; i++) {
				const wx = xMin + i * gridStep;
				let sumD = 0;
				let minD = Number.POSITIVE_INFINITY;
				let maxD = Number.NEGATIVE_INFINITY;
				for (let p = 0; p < grouped.length; p++) {
					const cand = grouped[p];
					if (!cand) continue;
					const d = signedDistanceToEllipticCylinder(wx, wy, wz, cand);
					sumD += d;
					if (d < minD) minD = d;
					if (d > maxD) maxD = d;
				}
				const meanD = sumD * invW;
				if (ways >= 2 && Math.abs(meanD) <= gridStep * 0.9) {
					boundaryDiffs.push(maxD - minD);
				}
				if (meanD <= 0 && vz >= 0 && vz < vd && vy >= 0 && vy < vh) {
					const vx = Math.round((wx - volume.originMm.x) / volume.spacingMm.x);
					if (vx >= 0 && vx < vw) {
						consensusVoxels.add(vz * vSlice + vy * vw + vx);
					}
				}
			}
		}
	}

	const warningsRu: string[] = [];
	if (ways === 1) {
		gapMm = ENSEMBLE_SINGLE_WAY_GAP_MM;
		warningsRu.push("Зуб виден плохо — контур подтверждён только одним проходом.");
	} else {
		if (boundaryDiffs.length > 0) {
			boundaryDiffs.sort((a, b) => a - b);
			const p90Idx = Math.min(boundaryDiffs.length - 1, Math.floor(boundaryDiffs.length * 0.9));
			gapMm = boundaryDiffs[p90Idx] ?? 0;
		} else {
			gapMm = 0;
		}
		if (gapMm > ENSEMBLE_APART_GAP_MM) {
			warningsRu.push("Граница зуба местами видна плохо.");
		}
	}

	if (consensusVoxels.size === 0) {
		for (const g of grouped) {
			for (let i = 0; i < g.voxelIndices.length; i++) {
				const idx = g.voxelIndices[i];
				if (idx !== undefined) consensusVoxels.add(idx);
			}
		}
	}

	return {
		ways,
		passesFound,
		centroidMm,
		longAxisUnit,
		rootApexMm,
		crownEndMm,
		lengthMm,
		widthMm,
		thicknessMm,
		tiltFromVerticalDeg,
		elongationRatio,
		gapMm: Number(gapMm.toFixed(2)),
		sdfGridStepUsedMm: Number(gridStep.toFixed(3)),
		sdfCellCount,
		consensusVoxelIndices: Int32Array.from(consensusVoxels),
		warningsRu,
	};
}
