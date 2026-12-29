/**
 * SPDX-License-Identifier: MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk
 * Source: Oraxis CT 0.4.9 (installed copy, SHA-256 license af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)
 *
 * cbctHeadAlign3dFrankfurt.ts — 3D binary-dilation bone symmetry alignment (`step = 2.0 mm`,
 * `size >= 500`, deterministic seeded sampling without `Math.random()`, `±3°` fine search)
 * and Frankfurt horizontal (FH) plane orthonormalization (`PoL/PoR`, `OrL/OrR`, `norm > 10 mm`).
 *
 * Ported from Oraxis CT `core/align.pyd` §2 (`_bone`, `symmetry`, `frame`).
 */

import type { CbctVoxelVolume, Point3D } from "../../cbctMprMath";
import { calibrateVolumeFromCbct, type CbctHuCalibrationResult } from "../../cbctAutoArchTypes";
import { binaryDilate6, binaryOpening6 } from "../cbctMandibleMaskCodec";

export const ALIGN_3D_STEP_MM = 2.0;
export const ALIGN_3D_MIN_BONE_VOXELS = 500;
export const ALIGN_3D_FINE_RANGE_DEG = 3.0;
export const ALIGN_3D_MAX_SAMPLE_POINTS = 4_000;
export const ALIGN_3D_MAX_GRID_VOXELS = 125_000;
export const FRANKFURT_MIN_PROJECTION_MM = 10.0;

export interface FrankfurtLandmarks {
	readonly PoL?: Point3D | undefined;
	readonly PoR?: Point3D | undefined;
	readonly OrL?: Point3D | undefined;
	readonly OrR?: Point3D | undefined;
}

export interface HeadFrameBasis {
	readonly originMm: Point3D;
	readonly right: Point3D;
	readonly forward: Point3D;
	readonly up: Point3D;
}

export interface FrankfurtPlaneResult {
	readonly ok: true;
	readonly frame: HeadFrameBasis;
	readonly porionMidMm: Point3D;
	readonly orbitaleMidMm: Point3D;
	readonly fhVectorLengthMm: number;
	readonly turnDeg: number;
}

export type FrankfurtPlaneOutcome =
	| FrankfurtPlaneResult
	| { readonly ok: false; readonly reasonRu: string };

export interface HeadAlign3DOptions {
	readonly volume: CbctVoxelVolume | null | undefined;
	readonly stepMm?: number | undefined;
	readonly maxYawDeg?: number | undefined;
	readonly maxRollDeg?: number | undefined;
	readonly maxShiftMm?: number | undefined;
	readonly minBoneVoxels?: number | undefined;
	readonly calibration?: CbctHuCalibrationResult | undefined;
	readonly frankfurtLandmarks?: FrankfurtLandmarks | undefined;
}

export interface HeadAlign3DSuccess {
	readonly ok: true;
	readonly midlineXMm: number;
	readonly centerYMm: number;
	readonly yawDeg: number;
	readonly rollDeg: number;
	readonly shiftMm: number;
	readonly symmetryScore: number;
	readonly boneVoxelsCount: number;
	readonly sampledPointsCount: number;
	readonly stepMm: number;
	readonly frame: HeadFrameBasis;
	readonly frankfurtFrame?: FrankfurtPlaneResult | undefined;
	readonly turnDeg: number;
	readonly isNearZeroTilt: boolean;
	readonly summaryRu: string;
}

export interface HeadAlign3DFailure {
	readonly ok: false;
	readonly code: "INVALID_VOLUME" | "INSUFFICIENT_BONE_FOR_MIDLINE";
	readonly reasonRu: string;
}

export type HeadAlign3DResult = HeadAlign3DSuccess | HeadAlign3DFailure;

function roundN(v: number, digits: number): number {
	const scale = 10 ** digits;
	const r = Math.round(v * scale) / scale;
	return Object.is(r, -0) ? 0 : r;
}

function clamp(v: number, lo: number, hi: number): number {
	return v < lo ? lo : v > hi ? hi : v;
}

function isFinitePt(p: Point3D | undefined | null): p is Point3D {
	return Boolean(p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
}

function dot3(a: Point3D, b: Point3D): number {
	return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross3(a: Point3D, b: Point3D): Point3D {
	return {
		x: a.y * b.z - a.z * b.y,
		y: a.z * b.x - a.x * b.z,
		z: a.x * b.y - a.y * b.x,
	};
}

function normalize3(v: Point3D): Point3D | null {
	const len = Math.hypot(v.x, v.y, v.z);
	if (!Number.isFinite(len) || len <= 1e-9) return null;
	return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function roundVec6(v: Point3D): Point3D {
	return { x: roundN(v.x, 6), y: roundN(v.y, 6), z: roundN(v.z, 6) };
}

function roundPt3(v: Point3D): Point3D {
	return { x: roundN(v.x, 3), y: roundN(v.y, 3), z: roundN(v.z, 3) };
}

/** Deterministic PRNG (Mulberry32 seeded with `0` for `default_rng(0)` parity; zero `Math.random()`). */
function createSeededPrng(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/**
 * Computes orthonormal Frankfurt Horizontal (FH) frame from bilateral landmarks `PoL/PoR` and `OrL/OrR`.
 * Rejects projections with `norm <= 10 mm` honestly.
 */
export function computeFrankfurtPlaneFrame(
	landmarks: FrankfurtLandmarks | null | undefined,
	baseFrame?: HeadFrameBasis | undefined,
): FrankfurtPlaneOutcome {
	if (
		!landmarks ||
		!isFinitePt(landmarks.PoL) ||
		!isFinitePt(landmarks.PoR) ||
		!isFinitePt(landmarks.OrL) ||
		!isFinitePt(landmarks.OrR)
	) {
		return { ok: false, reasonRu: "Укажите все четыре ориентира плоскости Франкфурта (PoL, PoR, OrL, OrR)." };
	}
	const poMid: Point3D = {
		x: 0.5 * (landmarks.PoL.x + landmarks.PoR.x),
		y: 0.5 * (landmarks.PoL.y + landmarks.PoR.y),
		z: 0.5 * (landmarks.PoL.z + landmarks.PoR.z),
	};
	const orMid: Point3D = {
		x: 0.5 * (landmarks.OrL.x + landmarks.OrR.x),
		y: 0.5 * (landmarks.OrL.y + landmarks.OrR.y),
		z: 0.5 * (landmarks.OrL.z + landmarks.OrR.z),
	};
	const rightRaw = baseFrame?.right ?? {
		x: landmarks.PoL.x - landmarks.PoR.x,
		y: landmarks.PoL.y - landmarks.PoR.y,
		z: landmarks.PoL.z - landmarks.PoR.z,
	};
	const right = normalize3(rightRaw);
	if (!right) {
		return { ok: false, reasonRu: "Правая и левая точки слухового прохода совпадают." };
	}
	const fhRaw: Point3D = {
		x: orMid.x - poMid.x,
		y: orMid.y - poMid.y,
		z: orMid.z - poMid.z,
	};
	// Project FH vector onto the sagittal plane orthogonal to `right`.
	const projDot = dot3(fhRaw, right);
	const fhProj: Point3D = {
		x: fhRaw.x - projDot * right.x,
		y: fhRaw.y - projDot * right.y,
		z: fhRaw.z - projDot * right.z,
	};
	const fhLen = Math.hypot(fhProj.x, fhProj.y, fhProj.z);
	if (!Number.isFinite(fhLen) || fhLen <= FRANKFURT_MIN_PROJECTION_MM) {
		return {
			ok: false,
			reasonRu: "Расстояние между линиями слухового прохода и глазницы меньше 10 мм — уточните ориентиры.",
		};
	}
	const forward = { x: fhProj.x / fhLen, y: fhProj.y / fhLen, z: fhProj.z / fhLen };
	const upCand = normalize3(cross3(right, forward));
	if (!upCand) {
		return { ok: false, reasonRu: "Не удалось ортогонализировать плоскость Франкфурта." };
	}
	// Keep +up aligned with baseFrame.up (or world +Z).
	const refUp = baseFrame?.up ?? { x: 0, y: 0, z: 1 };
	const up = dot3(upCand, refUp) < 0 ? { x: -upCand.x, y: -upCand.y, z: -upCand.z } : upCand;
	const orthoRight = normalize3(cross3(forward, up)) ?? right;
	const turnDeg = roundN(
		(Math.acos(clamp(dot3(refUp, up), -1, 1)) * 180) / Math.PI,
		1,
	);
	return {
		ok: true,
		frame: {
			originMm: roundPt3(baseFrame?.originMm ?? poMid),
			right: roundVec6(orthoRight),
			forward: roundVec6(forward),
			up: roundVec6(up),
		},
		porionMidMm: roundPt3(poMid),
		orbitaleMidMm: roundPt3(orMid),
		fhVectorLengthMm: roundN(fhLen, 2),
		turnDeg,
	};
}

function resolveCal(volume: CbctVoxelVolume, override?: CbctHuCalibrationResult): CbctHuCalibrationResult {
	if (override) return override;
	if (volume.isCalibrated === true || volume.minHU <= -600) {
		return {
			airPeakHu: -1000,
			softTissuePeakHu: 40,
			cancellousBoneThresholdHu: 320,
			corticalBoneThresholdHu: 650,
			enamelThresholdHu: 1650,
			metalArtifactThresholdHu: 2800,
			isShiftedRawScale: false,
			shiftOffsetHu: 0,
			confidence: 1,
		};
	}
	return calibrateVolumeFromCbct(volume);
}

/**
 * Builds the 3D symmetry-plane normal `n = (cosR * cosY, cosR * sinY, -sinR)`
 * corresponding to world yaw (around Z) + coronal roll (around Y).
 */
function buildSymmetryNormal(yawDeg: number, rollDeg: number): Point3D {
	const yaw = (yawDeg * Math.PI) / 180;
	const roll = (rollDeg * Math.PI) / 180;
	const cosY = Math.cos(yaw);
	const sinY = Math.sin(yaw);
	const cosR = Math.cos(roll);
	const sinR = Math.sin(roll);
	return {
		x: cosR * cosY,
		y: cosR * sinY,
		z: sinR,
	};
}

/**
 * 3D binary-dilation bone symmetry alignment (`align.pyd` §2 parity):
 * - Resamples volume at `step = 2.0 mm` (clamped safely to `<= 125_000` voxels for 4 GB RAM).
 * - Binarizes bone (`> boneThreshold`, skipping metal) + `binaryOpening6(..., 1)`.
 * - Enforces `boneVoxelsCount >= 500`.
 * - Dilates target mask (`binaryDilate6(..., 1)`), deterministically samples bone coordinates (`seed=0`),
 *   runs coarse `(yaw, roll, d)` mirror-reflection search + `±3°` fine refinement pass.
 * - Optionally refines orientation with Frankfurt horizontal plane (`PoL/PoR`, `OrL/OrR`, `norm > 10 mm`).
 */
export function alignCbctHeadMidline3D(options: HeadAlign3DOptions): HeadAlign3DResult {
	const { volume } = options;
	if (
		!volume ||
		!volume.data ||
		volume.isDisposed ||
		volume.dimensions.width < 4 ||
		volume.dimensions.height < 4 ||
		volume.dimensions.depth < 2 ||
		!Number.isFinite(volume.spacingMm.x) || !Number.isFinite(volume.spacingMm.y) || !Number.isFinite(volume.spacingMm.z) ||
		!(volume.spacingMm.x > 0) || !(volume.spacingMm.y > 0) || !(volume.spacingMm.z > 0) ||
		!Number.isFinite(volume.originMm.x) || !Number.isFinite(volume.originMm.y) || !Number.isFinite(volume.originMm.z)
	) {
		return { ok: false, code: "INVALID_VOLUME", reasonRu: "Объём КТ недоступен для выравнивания головы." };
	}

	const { width, height, depth } = volume.dimensions;
	const { x: sx, y: sy, z: sz } = volume.spacingMm;
	const { x: ox, y: oy, z: oz } = volume.originMm;
	const fovX = (width - 1) * sx;
	const fovY = (height - 1) * sy;
	const fovZ = (depth - 1) * sz;

	let stepMm = Math.max(0.5, options.stepMm ?? ALIGN_3D_STEP_MM);
	let gw = Math.max(4, Math.floor(fovX / stepMm) + 1);
	let gh = Math.max(4, Math.floor(fovY / stepMm) + 1);
	let gd = Math.max(2, Math.floor(fovZ / stepMm) + 1);
	while (gw * gh * gd > ALIGN_3D_MAX_GRID_VOXELS) {
		stepMm *= 1.15;
		gw = Math.max(4, Math.floor(fovX / stepMm) + 1);
		gh = Math.max(4, Math.floor(fovY / stepMm) + 1);
		gd = Math.max(2, Math.floor(fovZ / stepMm) + 1);
	}

	const cal = resolveCal(volume, options.calibration);
	const shiftHu = cal.shiftOffsetHu;
	const boneThr = Math.max(260, cal.corticalBoneThresholdHu * 0.85);
	const metalSkipHu = Math.max(3000, cal.metalArtifactThresholdHu + 150);
	const sliceSize = width * height;
	const gSlice = gw * gh;
	const gTotal = gSlice * gd;
	const data = volume.data;

	const rawMask = new Uint8Array(gTotal);
	for (let gz = 0; gz < gd; gz++) {
		const vz = clamp(Math.round((gz * stepMm) / sz), 0, depth - 1);
		const zOff = gz * gSlice;
		const szOff = vz * sliceSize;
		for (let gy = 0; gy < gh; gy++) {
			const vy = clamp(Math.round((gy * stepMm) / sy), 0, height - 1);
			const yOff = zOff + gy * gw;
			const syOff = szOff + vy * width;
			for (let gx = 0; gx < gw; gx++) {
				const vx = clamp(Math.round((gx * stepMm) / sx), 0, width - 1);
				const raw = data[syOff + vx];
				if (raw === undefined || !Number.isFinite(raw)) continue;
				const hu = raw + shiftHu;
				if (hu >= boneThr && hu < metalSkipHu) {
					rawMask[yOff + gx] = 1;
				}
			}
		}
	}

	const gridDim = { width: gw, height: gh, depth: gd };
	const opened = binaryOpening6(rawMask, gridDim, 1);
	const minBoneVoxels = Math.max(1, Math.floor(options.minBoneVoxels ?? ALIGN_3D_MIN_BONE_VOXELS));
	const activeIndices: number[] = [];
	let sumX = 0;
	let sumY = 0;
	let sumZ = 0;
	for (let gz = 0; gz < gd; gz++) {
		const wz = oz + gz * stepMm;
		const zOff = gz * gSlice;
		for (let gy = 0; gy < gh; gy++) {
			const wy = oy + gy * stepMm;
			const yOff = zOff + gy * gw;
			for (let gx = 0; gx < gw; gx++) {
				const idx = yOff + gx;
				if (opened[idx] !== 0) {
					activeIndices.push(idx);
					sumX += ox + gx * stepMm;
					sumY += wy;
					sumZ += wz;
				}
			}
		}
	}

	if (activeIndices.length < minBoneVoxels) {
		return {
			ok: false,
			code: "INSUFFICIENT_BONE_FOR_MIDLINE",
			reasonRu: "Мало кости на КТ, чтобы найти среднюю линию.",
		};
	}

	const boneCount = activeIndices.length;
	const cx = sumX / boneCount;
	const cy = sumY / boneCount;
	const cz = sumZ / boneCount;

	// Deterministic Fisher-Yates subsampling (seed 0, zero Math.random()) capped to <= 4000 points.
	const targetSamples = Math.min(boneCount, ALIGN_3D_MAX_SAMPLE_POINTS);
	const rng = createSeededPrng(0);
	const sampleIdx = new Int32Array(targetSamples);
	if (boneCount <= targetSamples) {
		for (let i = 0; i < boneCount; i++) sampleIdx[i] = activeIndices[i] ?? 0;
	} else {
		for (let i = 0; i < targetSamples; i++) sampleIdx[i] = activeIndices[i] ?? 0;
		for (let i = targetSamples; i < boneCount; i++) {
			const j = Math.floor(rng() * (i + 1));
			if (j < targetSamples) sampleIdx[j] = activeIndices[i] ?? 0;
		}
	}

	const ptsX = new Float32Array(targetSamples);
	const ptsY = new Float32Array(targetSamples);
	const ptsZ = new Float32Array(targetSamples);
	for (let i = 0; i < targetSamples; i++) {
		const idx = sampleIdx[i] ?? 0;
		const gz = Math.floor(idx / gSlice);
		const rem = idx - gz * gSlice;
		const gy = Math.floor(rem / gw);
		const gx = rem - gy * gw;
		ptsX[i] = ox + gx * stepMm - cx;
		ptsY[i] = oy + gy * stepMm - cy;
		ptsZ[i] = oz + gz * stepMm - cz;
	}

	const dilated = binaryDilate6(opened, gridDim, 1);
	const invStep = 1 / stepMm;
	const evalScore = (yawDeg: number, rollDeg: number, dMm: number, stride: number): number => {
		const n = buildSymmetryNormal(yawDeg, rollDeg);
		let hits = 0;
		let total = 0;
		for (let i = 0; i < targetSamples; i += stride) {
			const px = ptsX[i] ?? 0;
			const py = ptsY[i] ?? 0;
			const pz = ptsZ[i] ?? 0;
			const signed = px * n.x + py * n.y + pz * n.z - dMm;
			const rx = px - 2 * signed * n.x + cx;
			const ry = py - 2 * signed * n.y + cy;
			const rz = pz - 2 * signed * n.z + cz;
			const gx = Math.round((rx - ox) * invStep);
			const gy = Math.round((ry - oy) * invStep);
			const gz = Math.round((rz - oz) * invStep);
			total++;
			if (gx >= 0 && gx < gw && gy >= 0 && gy < gh && gz >= 0 && gz < gd) {
				if (dilated[gz * gSlice + gy * gw + gx] !== 0) hits++;
			}
		}
		return total > 0 ? hits / total : 0;
	};

	const maxYaw = clamp(Math.abs(options.maxYawDeg ?? 20), 3, 35);
	const maxRoll = clamp(Math.abs(options.maxRollDeg ?? 18), 3, 30);
	const maxShift = clamp(Math.abs(options.maxShiftMm ?? 12), 2, 24);
	const coarseStride = targetSamples > 1200 ? 2 : 1;

	let bestYaw = 0;
	let bestRoll = 0;
	let bestShift = 0;
	let bestScore = -1;
	for (let yaw = -maxYaw; yaw <= maxYaw + 1e-6; yaw += 4) {
		for (let roll = -maxRoll; roll <= maxRoll + 1e-6; roll += 4) {
			for (let d = -maxShift; d <= maxShift + 1e-6; d += 3) {
				const s = evalScore(yaw, roll, d, coarseStride);
				if (s > bestScore) {
					bestScore = s;
					bestYaw = yaw;
					bestRoll = roll;
					bestShift = d;
				}
			}
		}
	}

	// Fine refinement pass strictly in ±3° window (matching align.pyd `INT(3)`).
	const fineYawLo = Math.max(-maxYaw, bestYaw - ALIGN_3D_FINE_RANGE_DEG);
	const fineYawHi = Math.min(maxYaw, bestYaw + ALIGN_3D_FINE_RANGE_DEG);
	const fineRollLo = Math.max(-maxRoll, bestRoll - ALIGN_3D_FINE_RANGE_DEG);
	const fineRollHi = Math.min(maxRoll, bestRoll + ALIGN_3D_FINE_RANGE_DEG);
	const fineShiftLo = Math.max(-maxShift, bestShift - 2);
	const fineShiftHi = Math.min(maxShift, bestShift + 2);
	bestScore = -1;
	for (let yaw = fineYawLo; yaw <= fineYawHi + 1e-6; yaw += 0.5) {
		for (let roll = fineRollLo; roll <= fineRollHi + 1e-6; roll += 1) {
			for (let d = fineShiftLo; d <= fineShiftHi + 1e-6; d += 1) {
				const s = evalScore(yaw, roll, d, 1);
				if (s > bestScore) {
					bestScore = s;
					bestYaw = yaw;
					bestRoll = roll;
					bestShift = d;
				}
			}
		}
	}

	const symNormal = buildSymmetryNormal(bestYaw, bestRoll);
	const yawRad = (bestYaw * Math.PI) / 180;
	const rawForward: Point3D = { x: -Math.sin(yawRad), y: Math.cos(yawRad), z: 0 };
	const fDot = dot3(rawForward, symNormal);
	const forward = normalize3({
		x: rawForward.x - fDot * symNormal.x,
		y: rawForward.y - fDot * symNormal.y,
		z: rawForward.z - fDot * symNormal.z,
	}) ?? { x: 0, y: 1, z: 0 };
	const upRaw = normalize3(cross3(symNormal, forward)) ?? { x: 0, y: 0, z: 1 };
	const up = upRaw.z < 0 ? { x: -upRaw.x, y: -upRaw.y, z: -upRaw.z } : upRaw;
	const right = normalize3(cross3(forward, up)) ?? symNormal;

	let frame: HeadFrameBasis = {
		originMm: roundPt3({
			x: cx + bestShift * symNormal.x,
			y: cy + bestShift * symNormal.y,
			z: cz + bestShift * symNormal.z,
		}),
		right: roundVec6(right),
		forward: roundVec6(forward),
		up: roundVec6(up),
	};
	let turnDeg = roundN((Math.acos(clamp(up.z, -1, 1)) * 180) / Math.PI, 1);
	let frankfurtFrame: FrankfurtPlaneResult | undefined;
	if (options.frankfurtLandmarks) {
		const fh = computeFrankfurtPlaneFrame(options.frankfurtLandmarks, frame);
		if (fh.ok) {
			frankfurtFrame = fh;
			frame = fh.frame;
			turnDeg = fh.turnDeg;
		}
	}

	const roundedYaw = roundN(bestYaw, 1);
	const roundedRoll = roundN(bestRoll, 1);
	const isNearZeroTilt = Math.abs(roundedYaw) <= 1.5 && Math.abs(roundedRoll) <= 1.5;
	const summaryRu = isNearZeroTilt
		? "Положение головы ровное, срединная линия найдена по 3D-симметрии кости."
		: `Обнаружен наклон головы: поворот ${roundedYaw.toFixed(1)}°, крен ${roundedRoll.toFixed(1)}°.`;

	return {
		ok: true,
		midlineXMm: roundN(cx + bestShift * symNormal.x, 2),
		centerYMm: roundN(cy + bestShift * symNormal.y, 2),
		yawDeg: roundedYaw,
		rollDeg: roundedRoll,
		shiftMm: roundN(bestShift, 2),
		symmetryScore: roundN(clamp(bestScore, 0, 1), 3),
		boneVoxelsCount: boneCount,
		sampledPointsCount: targetSamples,
		stepMm: roundN(stepMm, 2),
		frame,
		...(frankfurtFrame ? { frankfurtFrame } : {}),
		turnDeg,
		isNearZeroTilt,
		summaryRu,
	};
}
