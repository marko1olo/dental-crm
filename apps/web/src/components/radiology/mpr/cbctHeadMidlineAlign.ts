/**
 * DENTE CRM — CBCT Head Midline & Orientation Symmetry Aligner
 * (Oraxis align.pyd parity: axial bone projection + bilateral mirror symmetry search
 *  for yawDeg & midsagittal X plane + coronal rollDeg estimate.)
 *
 * Pure zero-DOM math, memory-safe for 4 GB RAM hosts (downsampled 2D bone projection <= 160x160).
 * Strict TypeScript: fully typed, no blind casts, no silent catches.
 */

import type { CbctVoxelVolume } from "../cbctMprMath";
import {
	calibrateVolumeFromCbct,
	type CbctHuCalibrationResult,
} from "../cbctAutoArchTypes";

export type HeadMidlineErrorCode =
	| "INVALID_VOLUME"
	| "INSUFFICIENT_BONE_FOR_MIDLINE";

export interface HeadMidlineAlignFailure {
	readonly ok: false;
	readonly code: HeadMidlineErrorCode;
	readonly reasonRu: string;
}

export interface HeadMidlineAlignSuccess {
	readonly ok: true;
	/** World X coordinate (mm) of the estimated midsagittal symmetry plane at centerYMm. */
	readonly midlineXMm: number;
	/** Weighted bone centroid Y coordinate (mm). */
	readonly centerYMm: number;
	/** Axial head rotation around Z axis (deg). Positive means arch front rotated toward +X. */
	readonly yawDeg: number;
	/** Coronal tilt around Y axis (deg) estimated from left/right bone Z centroids. */
	readonly rollDeg: number;
	/** Bilateral mirror-symmetry correlation score in [0..1]. */
	readonly symmetryScore: number;
	/** Bone fraction inside projection used for alignment. */
	readonly boneCoverageRatio: number;
	/** Horizontal physical span of bone cloud (mm). */
	readonly boneSpanXMm: number;
	/** True when both yaw and roll are within <= 1.5 deg (no realignment warning needed). */
	readonly isNearZeroTilt: boolean;
	readonly summaryRu: string;
}

export type HeadMidlineAlignResult =
	| HeadMidlineAlignSuccess
	| HeadMidlineAlignFailure;

export interface HeadMidlineAlignOptions {
	readonly volume: CbctVoxelVolume | null | undefined;
	/** Maximum coarse-grid resolution per axial axis (4 GB RAM guard). Default: 128. */
	readonly maxGridSize?: number | undefined;
	/** Search range for axial yaw angle (±deg). Default: 20. */
	readonly maxYawDeg?: number | undefined;
	/** Minimum horizontal bone span (mm) required to declare bilateral symmetry. Default: 42. */
	readonly minBoneSpanXMm?: number | undefined;
	/** Minimum FOV width (mm) required unless bone span cleanly covers both sides. Default: 62. */
	readonly minFovWidthMm?: number | undefined;
	readonly calibration?: CbctHuCalibrationResult | undefined;
}

const DEFAULT_MAX_GRID_SIZE = 128;
const DEFAULT_MAX_YAW_DEG = 20;
const DEFAULT_MIN_BONE_SPAN_X_MM = 42;
const DEFAULT_MIN_FOV_WIDTH_MM = 62;
const INSUFFICIENT_BONE_RU = "Мало кости на КТ, чтобы найти среднюю линию.";

function roundVal(v: number, digits = 2): number {
	const scale = 10 ** digits;
	const r = Math.round(v * scale) / scale;
	return Object.is(r, -0) ? 0 : r;
}

function clamp(v: number, min: number, max: number): number {
	return v < min ? min : v > max ? max : v;
}

function resolveCalibration(
	volume: CbctVoxelVolume,
	override?: CbctHuCalibrationResult,
): CbctHuCalibrationResult {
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

/** Bilinearly samples a 2D Float32Array grid; returns 0 outside bounds. */
function sampleGridBilinear(
	grid: Float32Array,
	gw: number,
	gh: number,
	x: number,
	y: number,
): number {
	if (x < 0 || x > gw - 1 || y < 0 || y > gh - 1) return 0;
	const x0 = Math.floor(x);
	const y0 = Math.floor(y);
	const x1 = Math.min(gw - 1, x0 + 1);
	const y1 = Math.min(gh - 1, y0 + 1);
	const fx = x - x0;
	const fy = y - y0;
	const v00 = grid[y0 * gw + x0] ?? 0;
	const v10 = grid[y0 * gw + x1] ?? 0;
	const v01 = grid[y1 * gw + x0] ?? 0;
	const v11 = grid[y1 * gw + x1] ?? 0;
	const top = v00 + fx * (v10 - v00);
	const bot = v01 + fx * (v11 - v01);
	return top + fy * (bot - top);
}

/**
 * Estimates the midsagittal plane of symmetry, axial yaw rotation (deg), and coronal
 * roll tilt (deg) from a downsampled binary/weighted bone projection.
 */
export function alignCbctHeadMidline(
	options: HeadMidlineAlignOptions,
): HeadMidlineAlignResult {
	const {
		volume,
		maxGridSize = DEFAULT_MAX_GRID_SIZE,
		maxYawDeg = DEFAULT_MAX_YAW_DEG,
		minBoneSpanXMm = DEFAULT_MIN_BONE_SPAN_X_MM,
		minFovWidthMm = DEFAULT_MIN_FOV_WIDTH_MM,
	} = options;

	if (
		!volume ||
		!volume.data ||
		volume.isDisposed ||
		volume.dimensions.width < 4 ||
		volume.dimensions.height < 4 ||
		volume.dimensions.depth < 2 ||
		!(volume.spacingMm.x > 0) ||
		!(volume.spacingMm.y > 0) ||
		!(volume.spacingMm.z > 0)
	) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			reasonRu: "Объём КТ недоступен для оценки средней линии.",
		};
	}

	const { width, height, depth } = volume.dimensions;
	const sx = volume.spacingMm.x;
	const sy = volume.spacingMm.y;
	const sz = volume.spacingMm.z;
	const ox = volume.originMm.x;
	const oy = volume.originMm.y;
	const oz = volume.originMm.z;

	const fovWidthMm = Math.max(
		volume.physicalSizeMm.x > 0 ? volume.physicalSizeMm.x : 0,
		(width - 1) * sx,
	);
	if (fovWidthMm < minFovWidthMm) {
		return {
			ok: false,
			code: "INSUFFICIENT_BONE_FOR_MIDLINE",
			reasonRu: INSUFFICIENT_BONE_RU,
		};
	}

	const cal = resolveCalibration(volume, options.calibration);
	const shiftHu = cal.shiftOffsetHu;
	const boneThresholdHu = Math.max(260, cal.corticalBoneThresholdHu * 0.85);
	const metalSkipHu = Math.max(3200, cal.metalArtifactThresholdHu + 250);

	const gridCap = clamp(Math.floor(maxGridSize), 32, 160);
	const stepX = Math.max(1, Math.ceil(width / gridCap));
	const stepY = Math.max(1, Math.ceil(height / gridCap));
	const stepZ = Math.max(1, Math.ceil(depth / 48));

	const gw = Math.floor((width - 1) / stepX) + 1;
	const gh = Math.floor((height - 1) / stepY) + 1;
	const gSize = gw * gh;

	const proj = new Float32Array(gSize);
	const zSum = new Float32Array(gSize);
	const zCnt = new Uint16Array(gSize);

	const data = volume.data;
	const sliceSize = width * height;

	let boneCells = 0;
	let sumW = 0;
	let sumGx = 0;
	let sumGy = 0;
	let minBoneX = Number.POSITIVE_INFINITY;
	let maxBoneX = Number.NEGATIVE_INFINITY;
	let minBoneY = Number.POSITIVE_INFINITY;
	let maxBoneY = Number.NEGATIVE_INFINITY;

	const cellSpacingX = sx * stepX;
	const cellSpacingY = sy * stepY;

	for (let gy = 0; gy < gh; gy++) {
		const vy = gy * stepY;
		const wy = oy + vy * sy;
		const rowOff = vy * width;
		for (let gx = 0; gx < gw; gx++) {
			const vx = gx * stepX;
			const wx = ox + vx * sx;
			let count = 0;
			let localZSum = 0;
			let localPeakHu = -1000;
			for (let vz = 0; vz < depth; vz += stepZ) {
				const hu = (data[vz * sliceSize + rowOff + vx] ?? -1000) + shiftHu;
				if (hu >= boneThresholdHu && hu < metalSkipHu) {
					count++;
					localZSum += oz + vz * sz;
					if (hu > localPeakHu) localPeakHu = hu;
				}
			}
			if (count > 0) {
				const idx = gy * gw + gx;
				// Clamp strong weight so a single dense crown does not dominate global symmetry
				const huWeight = clamp((localPeakHu - boneThresholdHu) / 900, 0.25, 1.0);
				const val = Math.min(1.0, (count / 6) * 0.6 + huWeight * 0.4);
				proj[idx] = val;
				zSum[idx] = localZSum;
				zCnt[idx] = count;
				boneCells++;
				sumW += val;
				sumGx += val * gx;
				sumGy += val * gy;
				if (wx < minBoneX) minBoneX = wx;
				if (wx > maxBoneX) maxBoneX = wx;
				if (wy < minBoneY) minBoneY = wy;
				if (wy > maxBoneY) maxBoneY = wy;
			}
		}
	}

	const boneCoverageRatio = gSize > 0 ? boneCells / gSize : 0;
	const boneSpanXMm = Number.isFinite(minBoneX) ? maxBoneX - minBoneX : 0;
	const boneSpanYMm = Number.isFinite(minBoneY) ? maxBoneY - minBoneY : 0;

	if (
		boneCells < 24 ||
		sumW <= 1.0 ||
		boneSpanXMm < minBoneSpanXMm ||
		boneSpanYMm < 14
	) {
		return {
			ok: false,
			code: "INSUFFICIENT_BONE_FOR_MIDLINE",
			reasonRu: INSUFFICIENT_BONE_RU,
		};
	}

	// Mild 3x3 smoothing suppresses isolated voxel noise (binary_opening parity)
	const smooth = new Float32Array(gSize);
	for (let gy = 1; gy < gh - 1; gy++) {
		for (let gx = 1; gx < gw - 1; gx++) {
			const idx = gy * gw + gx;
			const sum =
				(proj[idx] ?? 0) * 4 +
				(proj[idx - 1] ?? 0) +
				(proj[idx + 1] ?? 0) +
				(proj[idx - gw] ?? 0) +
				(proj[idx + gw] ?? 0);
			smooth[idx] = sum * 0.125;
		}
	}

	const cx = sumGx / sumW;
	const cy = sumGy / sumW;
	const centerYMm = oy + cy * cellSpacingY;

	// Search symmetry plane (yawDeg, xShiftCells) maximizing mirror-overlap cosine score
	const evaluateMirror = (yawRad: number, shiftCells: number): number => {
		const cosA = Math.cos(yawRad);
		const sinA = Math.sin(yawRad);
		const midX = cx + shiftCells;
		let dot = 0;
		let normA = 0;
		let normB = 0;

		const halfWidthCells = Math.floor(Math.min(gw, Math.ceil((boneSpanXMm * 0.65) / cellSpacingX)));
		const halfHeightCells = Math.floor(Math.min(gh, Math.ceil((boneSpanYMm * 0.65) / cellSpacingY)));

		for (let v = -halfHeightCells; v <= halfHeightCells; v++) {
			for (let u = 1; u <= halfWidthCells; u++) {
				// World-isotropic offsets around (midX, cy) rotated by yawRad
				const wxPos = u * cellSpacingX;
				const wyPos = v * cellSpacingY;
				const gxPos = midX + (wxPos * cosA - wyPos * sinA) / cellSpacingX;
				const gyPos = cy + (wxPos * sinA + wyPos * cosA) / cellSpacingY;
				const gxNeg = midX + (-wxPos * cosA - wyPos * sinA) / cellSpacingX;
				const gyNeg = cy + (-wxPos * sinA + wyPos * cosA) / cellSpacingY;

				const a = sampleGridBilinear(smooth, gw, gh, gxPos, gyPos);
				const b = sampleGridBilinear(smooth, gw, gh, gxNeg, gyNeg);
				if (a <= 0.01 && b <= 0.01) continue;
				dot += a * b;
				normA += a * a;
				normB += b * b;
			}
		}

		const denom = Math.sqrt(normA * normB);
		return denom > 1e-6 ? dot / denom : 0;
	};

	const yawLimit = clamp(Math.abs(maxYawDeg), 5, 35);
	let bestYawDeg = 0;
	let bestShiftCells = 0;
	let bestScore = -1;

	// Coarse pass: 2 deg yaw steps, 1.5 cell shift steps around weighted centroid
	const shiftRangeCells = Math.min(8, Math.max(3, Math.round(6.0 / cellSpacingX)));
	for (let yaw = -yawLimit; yaw <= yawLimit; yaw += 2) {
		const rad = (yaw * Math.PI) / 180;
		for (let sh = -shiftRangeCells; sh <= shiftRangeCells; sh += 1.5) {
			const s = evaluateMirror(rad, sh);
			if (s > bestScore) {
				bestScore = s;
				bestYawDeg = yaw;
				bestShiftCells = sh;
			}
		}
	}

	// Fine pass: 0.5 deg yaw steps, 0.5 cell shift steps around coarse winner
	const fineYawStart = Math.max(-yawLimit, bestYawDeg - 2.5);
	const fineYawEnd = Math.min(yawLimit, bestYawDeg + 2.5);
	const fineShiftStart = bestShiftCells - 2.0;
	const fineShiftEnd = bestShiftCells + 2.0;
	for (let yaw = fineYawStart; yaw <= fineYawEnd; yaw += 0.5) {
		const rad = (yaw * Math.PI) / 180;
		for (let sh = fineShiftStart; sh <= fineShiftEnd; sh += 0.5) {
			const s = evaluateMirror(rad, sh);
			if (s > bestScore) {
				bestScore = s;
				bestYawDeg = yaw;
				bestShiftCells = sh;
			}
		}
	}

	if (bestScore < 0.25) {
		return {
			ok: false,
			code: "INSUFFICIENT_BONE_FOR_MIDLINE",
			reasonRu: INSUFFICIENT_BONE_RU,
		};
	}

	const midlineGridX = cx + bestShiftCells;
	const midlineXMm = ox + midlineGridX * cellSpacingX;

	// Estimate coronal roll (deg) from left vs right mean Z height in the yaw-aligned frame
	const yawRad = (bestYawDeg * Math.PI) / 180;
	const cosY = Math.cos(yawRad);
	const sinY = Math.sin(yawRad);
	let leftZSum = 0;
	let leftW = 0;
	let leftXSum = 0;
	let rightZSum = 0;
	let rightW = 0;
	let rightXSum = 0;

	for (let gy = 0; gy < gh; gy++) {
		for (let gx = 0; gx < gw; gx++) {
			const idx = gy * gw + gx;
			const cnt = zCnt[idx] ?? 0;
			if (cnt === 0) continue;
			const meanZ = (zSum[idx] ?? 0) / cnt;
			const dxMm = (gx - midlineGridX) * cellSpacingX;
			const dyMm = (gy - cy) * cellSpacingY;
			// Project onto axis perpendicular to midline plane
			const uMm = dxMm * cosY + dyMm * sinY;
			const w = proj[idx] ?? 0;
			if (uMm < -4.0) {
				leftZSum += meanZ * w;
				leftXSum += uMm * w;
				leftW += w;
			} else if (uMm > 4.0) {
				rightZSum += meanZ * w;
				rightXSum += uMm * w;
				rightW += w;
			}
		}
	}

	let rollDeg = 0;
	if (leftW > 0.5 && rightW > 0.5) {
		const leftZ = leftZSum / leftW;
		const rightZ = rightZSum / rightW;
		const leftX = leftXSum / leftW;
		const rightX = rightXSum / rightW;
		const spanLR = rightX - leftX;
		if (spanLR > 10.0) {
			rollDeg = clamp((Math.atan2(rightZ - leftZ, spanLR) * 180) / Math.PI, -20, 20);
		}
	}

	const roundedYaw = roundVal(bestYawDeg, 1);
	const roundedRoll = roundVal(rollDeg, 1);
	const isNearZeroTilt = Math.abs(roundedYaw) <= 1.5 && Math.abs(roundedRoll) <= 1.5;
	const summaryRu = isNearZeroTilt
		? "Положение головы ровное, срединная линия найдена."
		: `Обнаружен наклон головы: поворот ${roundedYaw.toFixed(1)}°, крен ${roundedRoll.toFixed(1)}°.`;

	return {
		ok: true,
		midlineXMm: roundVal(midlineXMm, 2),
		centerYMm: roundVal(centerYMm, 2),
		yawDeg: roundedYaw,
		rollDeg: roundedRoll,
		symmetryScore: roundVal(clamp(bestScore, 0, 1), 3),
		boneCoverageRatio: roundVal(boneCoverageRatio, 4),
		boneSpanXMm: roundVal(boneSpanXMm, 1),
		isNearZeroTilt,
		summaryRu,
	};
}
