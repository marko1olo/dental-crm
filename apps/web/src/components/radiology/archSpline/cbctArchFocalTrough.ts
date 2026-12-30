import {
	applyHuCalibration,
	computeOptimalTroughThicknessMm,
	enforceContinuousNormalSign,
} from "@dental/shared/radiology";
import type { CbctVoxelVolume } from "../cbctMprMath";
import type { Point2D } from "../cbctCaliperNerveMath";
import { calibrateVolumeFromCbct, type CbctHuCalibrationResult } from "../cbctAutoArchTypes";
import { measureDualJawApOffsetAndTroughDirectly } from "../autoArch/archModelFitter";
import type { DentalArchCurve } from "./cbctArchSplineTypes";
import { calculateArchTangentsAndNormals } from "./cbctArchTangentsNormals";

export interface VariableFocalTroughOptions {
	readonly anteriorThicknessMm?: number;
	readonly premolarThicknessMm?: number;
	readonly molarThicknessMm?: number;
	readonly enabled?: boolean;
}

/** Calculates continuous variable focal trough thickness along the dental arch (incisors ~9mm, molars ~20mm). */
export function calculateVariableTroughThicknessMm(
	distanceAlongArchMm: number,
	totalArchLengthMm: number,
	options?: VariableFocalTroughOptions,
): number {
	const ant = options?.anteriorThicknessMm ?? 9.0;
	const premolar = options?.premolarThicknessMm ?? 13.0;
	const molar = options?.molarThicknessMm ?? 20.0;

	if (totalArchLengthMm <= 0) return ant;
	const s = Math.max(0, Math.min(1, distanceAlongArchMm / totalArchLengthMm));
	const u = Math.abs(2.0 * (s - 0.5));

	if (u <= 0.5) {
		const t = u / 0.5;
		const smoothT = t * t * (3.0 - 2.0 * t);
		return Number((ant + (premolar - ant) * smoothT).toFixed(2));
	} else {
		const t = (u - 0.5) / 0.5;
		const smoothT = t * t * (3.0 - 2.0 * t);
		return Number((premolar + (molar - premolar) * smoothT).toFixed(2));
	}
}

/** Computes parallel inner and outer boundary curves of the focal trough offset along normal vectors. */
export function getFocalTroughBoundaryCurves(
	spline: readonly Point2D[],
	thicknessMm: number,
	anteriorTroughRatio: number | VariableFocalTroughOptions = 1.0,
	variableOptions?: VariableFocalTroughOptions,
): {
	innerBoundary: Point2D[];
	outerBoundary: Point2D[];
} {
	const isOptionsObj = typeof anteriorTroughRatio === "object" && anteriorTroughRatio !== null;
	const varOpts = variableOptions ?? (isOptionsObj ? anteriorTroughRatio : undefined);
	const numRatio = isOptionsObj ? 1.0 : (typeof anteriorTroughRatio === "number" && Number.isFinite(anteriorTroughRatio) ? anteriorTroughRatio : 1.0);

	const validThickness = Number.isFinite(thicknessMm) && thicknessMm > 0 ? thicknessMm : 12.0;
	const halfThickness = validThickness / 2.0;
	const vectorField = calculateArchTangentsAndNormals(spline);
	const innerBoundary: Point2D[] = [];
	const outerBoundary: Point2D[] = [];

	const totalLengthMm = vectorField.length > 0 ? (vectorField[vectorField.length - 1]?.distanceAlongArchMm || 100.0) : 100.0;
	const halfArchLength = totalLengthMm > 0 ? totalLengthMm / 2.0 : 50.0;
	const ratioClamped = Math.max(0.1, Math.min(1.0, numRatio));

	for (const node of vectorField) {
		let effHalf = halfThickness;
		if (varOpts?.enabled) {
			effHalf = calculateVariableTroughThicknessMm(node.distanceAlongArchMm, totalLengthMm, varOpts) / 2.0;
		} else if (ratioClamped < 1.0 && halfArchLength > 0) {
			const centerNorm = Math.min(1.0, Math.abs(node.distanceAlongArchMm - halfArchLength) / halfArchLength);
			const t = Math.max(0, Math.min(1, (centerNorm - 0.15) / 0.35));
			const taper = ratioClamped + (1.0 - ratioClamped) * (t * t * (3 - 2 * t));
			effHalf = halfThickness * taper;
		}

		innerBoundary.push({
			x: Number((node.point.x - node.normal.x * effHalf).toFixed(2)),
			y: Number((node.point.y - node.normal.y * effHalf).toFixed(2)),
		});
		outerBoundary.push({
			x: Number((node.point.x + node.normal.x * effHalf).toFixed(2)),
			y: Number((node.point.y + node.normal.y * effHalf).toFixed(2)),
		});
	}

	return { innerBoundary, outerBoundary };
}

/** Linearly interpolates per-station adaptive trough widths (mm) along normalized arc distance. */
export function interpolateAdaptiveTroughThicknessMm(
	thicknessesMm: readonly number[],
	distanceAlongArchMm: number,
	totalArchLengthMm: number,
): number {
	const valid = thicknessesMm.filter((v) => typeof v === "number" && Number.isFinite(v) && v > 0);
	if (valid.length === 0) return 12.0;
	const first = valid[0] ?? 12.0;
	if (valid.length === 1 || !Number.isFinite(totalArchLengthMm) || totalArchLengthMm <= 0) {
		return Number(first.toFixed(2));
	}
	const s = Math.max(0, Math.min(1, distanceAlongArchMm / totalArchLengthMm));
	const f = s * (valid.length - 1);
	const i0 = Math.floor(f);
	const i1 = Math.min(valid.length - 1, i0 + 1);
	const t = f - i0;
	const v0 = valid[i0] ?? first;
	const v1 = valid[i1] ?? v0;
	return Number((v0 + (v1 - v0) * t).toFixed(2));
}

export interface RemeasureArchTroughOptions {
	readonly zCenterMm?: number | undefined;
	readonly halfBandMm?: number | undefined;
	readonly preserveManualThickness?: boolean | undefined;
	readonly markManual?: boolean | undefined;
	readonly calibration?: CbctHuCalibrationResult | undefined;
}

function clampTrough(v: number, lo: number, hi: number): number {
	return v < lo ? lo : v > hi ? hi : v;
}

function computeMedianValue(values: readonly number[]): number {
	if (values.length === 0) return 12.0;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	if (sorted.length % 2 === 1) return sorted[mid] ?? 12.0;
	return ((sorted[mid - 1] ?? 12.0) + (sorted[mid] ?? 12.0)) * 0.5;
}

/**
 * Fast, zero-slab direct 3D re-measurement of local adaptive focal trough thickness along an
 * edited or newly drawn dental arch spline. Preserves `isManual: true` and honors optional
 * `preserveManualThickness` so clinician overrides are never silently wiped.
 */
export function remeasureArchCurveAdaptiveTrough(
	archCurve: DentalArchCurve,
	volume: CbctVoxelVolume | null | undefined,
	options?: RemeasureArchTroughOptions,
): DentalArchCurve {
	if (
		!archCurve ||
		archCurve.splinePointsMm.length < 2 ||
		!volume ||
		!volume.data ||
		volume.isDisposed ||
		volume.dimensions.width <= 0 ||
		volume.dimensions.height <= 0 ||
		volume.dimensions.depth <= 0
	) {
		return archCurve;
	}
	const spX = volume.spacingMm?.x;
	const spY = volume.spacingMm?.y;
	const spZ = volume.spacingMm?.z;
	if (
		spX === undefined || !Number.isFinite(spX) || spX <= 0 ||
		spY === undefined || !Number.isFinite(spY) || spY <= 0 ||
		spZ === undefined || !Number.isFinite(spZ) || spZ === 0
	) {
		return archCurve;
	}
	const vectorField = calculateArchTangentsAndNormals(archCurve.splinePointsMm);
	if (vectorField.length < 2) return archCurve;
	const totalLen = vectorField[vectorField.length - 1]?.distanceAlongArchMm ?? archCurve.totalArcLengthMm;
	if (!Number.isFinite(totalLen) || totalLen <= 0.1) return archCurve;

	const calibration = options?.calibration ?? archCurve.huCalibration ?? calibrateVolumeFromCbct(volume);
	const rawBoneFloor =
		calibration.cancellousBoneThresholdHu > 0
			? calibration.cancellousBoneThresholdHu * 0.85
			: 300;
	const boneFloor = Math.max(250, rawBoneFloor);
	const metalCap = Math.min(3500, Math.max(2800, calibration.metalArtifactThresholdHu || 2800));
	const data = volume.data;
	const { width, height, depth } = volume.dimensions;
	const ox = volume.originMm?.x ?? 0;
	const oy = volume.originMm?.y ?? 0;
	const oz = volume.originMm?.z ?? 0;
	const sliceVox = width * height;
	const absSpZ = Math.abs(spZ);
	const zMidVol = oz + (depth - 1) * spZ * 0.5;
	const centerZ =
		options?.zCenterMm !== undefined && Number.isFinite(options.zCenterMm)
			? options.zCenterMm
			: archCurve.planeZMm !== undefined && Number.isFinite(archCurve.planeZMm)
				? archCurve.planeZMm
				: archCurve.centerZMm !== undefined && Number.isFinite(archCurve.centerZMm)
					? archCurve.centerZMm
					: zMidVol;
	const halfBandMm =
		options?.halfBandMm !== undefined && Number.isFinite(options.halfBandMm) && options.halfBandMm > 0
			? Math.min(8.0, options.halfBandMm)
			: 4.0;
	const zA = Math.floor((centerZ - halfBandMm - oz) / spZ);
	const zB = Math.ceil((centerZ + halfBandMm - oz) / spZ);
	const zMin = Math.max(0, Math.min(depth - 1, Math.min(zA, zB)));
	const zMax = Math.max(0, Math.min(depth - 1, Math.max(zA, zB)));
	const zStep = Math.max(1, Math.ceil((zMax - zMin) / 6), Math.floor(1.0 / absSpZ));

	const nStations = Math.min(24, Math.max(9, archCurve.anchors.length));
	const normalStepMm = 0.5;
	const normalHalfMm = 12.0;
	const nOffsets = Math.round((normalHalfMm * 2) / normalStepMm) + 1;
	const centerIdx = Math.floor(nOffsets / 2);
	const profile = new Float32Array(nOffsets);
	const rawLocal: Array<number | null> = new Array(nStations).fill(null);

	let prevNx: number | null = null;
	let prevNy: number | null = null;
	let currNode = 0;
	let measuredCount = 0;

	for (let st = 0; st < nStations; st++) {
		const targetDist = (st / Math.max(1, nStations - 1)) * totalLen;
		while (currNode < vectorField.length - 2) {
			const nextNode = vectorField[currNode + 1];
			if (!nextNode || nextNode.distanceAlongArchMm >= targetDist) break;
			currNode++;
		}
		const n0 = vectorField[currNode];
		if (!n0) continue;
		const n1 = vectorField[currNode + 1] ?? n0;
		const segLen = n1.distanceAlongArchMm - n0.distanceAlongArchMm;
		const frac = segLen > 1e-4 ? clampTrough((targetDist - n0.distanceAlongArchMm) / segLen, 0, 1) : 0;
		const px = n0.point.x + (n1.point.x - n0.point.x) * frac;
		const py = n0.point.y + (n1.point.y - n0.point.y) * frac;
		const rawNx = n0.normal.x + (n1.normal.x - n0.normal.x) * frac;
		const rawNy = n0.normal.y + (n1.normal.y - n0.normal.y) * frac;
		const nLen = Math.hypot(rawNx, rawNy) || 1;
		const cont: { readonly nx: number; readonly ny: number } =
			prevNx !== null && prevNy !== null
				? enforceContinuousNormalSign(rawNx / nLen, rawNy / nLen, prevNx, prevNy)
				: { nx: rawNx / nLen, ny: rawNy / nLen };
		prevNx = cont.nx;
		prevNy = cont.ny;

		let peakIdx = -1;
		let peakHu = -1000;
		const innerRadius = Math.round(6.5 / normalStepMm);
		for (let k = 0; k < nOffsets; k++) {
			const d = -normalHalfMm + k * normalStepMm;
			const ix = Math.round((px + cont.nx * d - ox) / spX);
			const iy = Math.round((py + cont.ny * d - oy) / spY);
			if (ix < 0 || ix >= width || iy < 0 || iy >= height) {
				profile[k] = -1000;
				continue;
			}
			const col = iy * width + ix;
			let maxHu = -1000;
			for (let z = zMin; z <= zMax; z += zStep) {
				const raw = applyHuCalibration(data[z * sliceVox + col] ?? -1000, calibration);
				const val = raw > metalCap ? Math.min(raw, boneFloor + 650) : raw;
				if (val > maxHu) maxHu = val;
			}
			profile[k] = maxHu;
			if (Math.abs(k - centerIdx) <= innerRadius && maxHu >= boneFloor && maxHu > peakHu) {
				peakHu = maxHu;
				peakIdx = k;
			}
		}
		if (peakIdx < 0) {
			for (let k = 0; k < nOffsets; k++) {
				const val = profile[k] ?? -1000;
				if (val >= boneFloor && val > peakHu) {
					peakHu = val;
					peakIdx = k;
				}
			}
		}
		if (peakIdx < 0) continue;

		// Expand left & right allowing at most 1 single trabecular 0.5 mm dip
		let leftIdx = peakIdx;
		let gaps = 0;
		for (let k = peakIdx - 1; k >= 0; k--) {
			if ((profile[k] ?? -1000) >= boneFloor) {
				leftIdx = k;
				gaps = 0;
			} else if (gaps < 1 && k > 0 && (profile[k - 1] ?? -1000) >= boneFloor) {
				gaps++;
			} else {
				break;
			}
		}
		let rightIdx = peakIdx;
		gaps = 0;
		for (let k = peakIdx + 1; k < nOffsets; k++) {
			if ((profile[k] ?? -1000) >= boneFloor) {
				rightIdx = k;
				gaps = 0;
			} else if (gaps < 1 && k < nOffsets - 1 && (profile[k + 1] ?? -1000) >= boneFloor) {
				gaps++;
			} else {
				break;
			}
		}
		const ridgeWidthMm = (rightIdx - leftIdx + 1) * normalStepMm;
		const peakOffsetMm = Math.abs((peakIdx - centerIdx) * normalStepMm);
		const localMm = clampTrough(
			Math.max(ridgeWidthMm, peakOffsetMm * 2.0 + ridgeWidthMm * 0.5) + 2.0,
			6.0,
			26.0,
		);
		rawLocal[st] = localMm;
		measuredCount++;
	}

	const nextManual = archCurve.isManual === true || options?.markManual === true ? true : archCurve.isManual;
	if (measuredCount === 0) {
		const {
			adaptiveTroughThicknessesMm: _prevAdapt,
			optimalTroughThicknessMm: _prevOpt,
			dualJawTrough: _prevDual,
			...rest
		} = archCurve;
		return {
			...rest,
			...(nextManual !== undefined ? { isManual: nextManual } : {}),
		};
	}

	const fallbackBase = computeOptimalTroughThicknessMm({
		isEdentulous: archCurve.isEdentulous,
		isPediatric: archCurve.isPediatricSuspected,
	});
	const filled: number[] = rawLocal.map((v, idx) => {
		if (v !== null) return v;
		for (let d = 1; d < nStations; d++) {
			const prev = rawLocal[idx - d];
			if (prev !== undefined && prev !== null) return prev;
			const next = rawLocal[idx + d];
			if (next !== undefined && next !== null) return next;
		}
		return fallbackBase;
	});

	const smoothed: number[] = filled.map((cur, idx) => {
		const prev = filled[Math.max(0, idx - 1)] ?? cur;
		const next = filled[Math.min(filled.length - 1, idx + 1)] ?? cur;
		return Number(clampTrough(prev * 0.25 + cur * 0.5 + next * 0.25, 6.0, 26.0).toFixed(1));
	});

	const medianLocalMm = Number(clampTrough(computeMedianValue(smoothed), 6.0, 26.0).toFixed(1));
	const nextDualJawTrough =
		archCurve.dualJawTrough !== undefined && archCurve.anchors.length >= 10
			? measureDualJawApOffsetAndTroughDirectly(
					archCurve.anchors,
					centerZ,
					volume,
					archCurve.dualJawTrough.opposingJawZMm,
					calibration,
					3.0,
				)
			: undefined;
	const optimalTroughThicknessMm = nextDualJawTrough
		? Math.max(medianLocalMm, nextDualJawTrough.recommendedDualJawTroughMm)
		: medianLocalMm;
	const nextFocalThicknessMm = options?.preserveManualThickness
		? archCurve.focalTroughThicknessMm
		: optimalTroughThicknessMm;

	const { dualJawTrough: _oldDual, ...restCurve } = archCurve;
	return {
		...restCurve,
		focalTroughThicknessMm: nextFocalThicknessMm,
		optimalTroughThicknessMm,
		adaptiveTroughThicknessesMm: smoothed,
		huCalibration: calibration,
		...(nextDualJawTrough ? { dualJawTrough: nextDualJawTrough } : {}),
		...(nextManual !== undefined ? { isManual: nextManual } : {}),
	};
}
