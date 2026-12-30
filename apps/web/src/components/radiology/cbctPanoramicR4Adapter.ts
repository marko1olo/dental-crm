/**
 * DENTE CRM — CBCT Panoramic `W0b-R4 R4_SYNTH` Adapter
 * Bridges `CbctVoxelVolume` + `DentalArchCurve` to the pure dimensionless `@dental/shared/radiology`
 * `R4_SYNTH` engine (`EXP1b` + `EXP2a/b` + `EXP3b` + `EXP4 H5c` + thin Gaussian slab `σ = 1.5 mm`).
 */

import {
	OPG_R4_DEFAULT_SIGMA_MM,
	computeOpgR4MetalRobustLevels,
	executeOpgR4SynthPipeline,
	refineOpgR4ArchH5c,
	type OpgR4BaseGeometry,
	type OpgR4VolumeAccessor,
} from "@dental/shared/radiology";
import type { CbctVoxelVolume } from "./cbctMprMath";
import {
	type DentalArchCurve,
	calculateArchTangentsAndNormals,
	calculateVariableTroughThicknessMm,
	interpolateAdaptiveTroughThicknessMm,
} from "./cbctArchSplineMath";
import {
	calculateToothMarkersOnPano,
	resolveContinuousColumnNormal,
	resolvePanoramicOutputDimensions,
} from "./cbctPanoramicGeometry";
import type {
	PanoramicReconstructionOptions,
	PanoramicReconstructionResult,
} from "./cbctPanoramicCpuEngine";

let scratchColPtX: Float64Array | null = null;
let scratchColPtY: Float64Array | null = null;
let scratchColNormX: Float64Array | null = null;
let scratchColNormY: Float64Array | null = null;
let scratchColZOffMm: Float64Array | null = null;
let scratchColSigmaMm: Float32Array | null = null;
let scratchRowWorldZ: Float64Array | null = null;
let scratchRawField: Float32Array | null = null;
let scratchYField: Float32Array | null = null;

function acquireF64(current: Float64Array | null, minLen: number): Float64Array {
	if (!current || current.length < minLen) {
		return new Float64Array(Math.max(minLen, 1024));
	}
	return current;
}

function acquireF32(current: Float32Array | null, minLen: number): Float32Array {
	if (!current || current.length < minLen) {
		return new Float32Array(Math.max(minLen, 1024));
	}
	return current;
}

function clamp(v: number, lo: number, hi: number): number {
	return v < lo ? lo : v > hi ? hi : v;
}

/** Releases reusable scratch buffers retained by the `R4_SYNTH` adapter. */
export function releasePanoramicR4ScratchBuffers(): void {
	scratchColPtX = null;
	scratchColPtY = null;
	scratchColNormX = null;
	scratchColNormY = null;
	scratchColZOffMm = null;
	scratchColSigmaMm = null;
	scratchRowWorldZ = null;
	scratchRawField = null;
	scratchYField = null;
}

export interface R4SynthSigmaArcContext {
	readonly distanceAlongArchMm: number;
	readonly totalArcLengthMm: number;
	readonly adaptiveTroughThicknessesMm?: readonly number[] | undefined;
}

/**
 * Resolves effective `R4_SYNTH` Gaussian σ (mm) while honoring explicit clinician thickness settings
 * and per-column variable/adaptive focal trough widths (`enableVariableTrough`).
 */
export function resolveR4SynthSigmaMm(
	options: PanoramicReconstructionOptions,
	arcContext?: R4SynthSigmaArcContext,
): number {
	if (options.slabSigmaMm !== undefined && Number.isFinite(options.slabSigmaMm) && options.slabSigmaMm > 0) {
		return clamp(options.slabSigmaMm, 0.25, 10.0);
	}
	if (options.enableVariableTrough === true) {
		const distMm = arcContext?.distanceAlongArchMm ?? 0.5;
		const totalLenMm =
			arcContext?.totalArcLengthMm !== undefined && Number.isFinite(arcContext.totalArcLengthMm) && arcContext.totalArcLengthMm > 0
				? arcContext.totalArcLengthMm
				: 1.0;
		let thicknessMm: number;
		if (options.variableTroughOptions) {
			thicknessMm = calculateVariableTroughThicknessMm(distMm, totalLenMm, options.variableTroughOptions);
		} else if (arcContext?.adaptiveTroughThicknessesMm && arcContext.adaptiveTroughThicknessesMm.length >= 2) {
			thicknessMm = interpolateAdaptiveTroughThicknessMm(arcContext.adaptiveTroughThicknessesMm, distMm, totalLenMm);
		} else {
			thicknessMm = calculateVariableTroughThicknessMm(distMm, totalLenMm);
		}
		return clamp(thicknessMm / 4.0, 0.35, 6.25);
	}
	if (
		options.focalTroughThicknessMm !== undefined &&
		Number.isFinite(options.focalTroughThicknessMm) &&
		options.focalTroughThicknessMm > 0
	) {
		// Exact physical mapping: full ±2σ slab width = 4 * sigmaMm (6.0 mm <-> σ = 1.5 mm).
		return clamp(options.focalTroughThicknessMm / 4.0, 0.35, 6.25);
	}
	return OPG_R4_DEFAULT_SIGMA_MM;
}

export interface R4SynthAdapterInput {
	readonly volume: CbctVoxelVolume;
	readonly originalArchCurve: DentalArchCurve;
	readonly extendedArchCurve: DentalArchCurve;
	readonly extStartExtendMm: number;
	readonly extEndExtendMm: number;
	readonly requestedOpgExtend: number;
	readonly heightMm: number;
	readonly heightPx: number;
	readonly widthPx: number;
	readonly pixelSpacingMm: number;
	readonly centerZMm: number;
	readonly huGain: number;
	readonly huOffset: number;
	readonly effectiveThicknessFallbackMm: number;
	readonly options: PanoramicReconstructionOptions;
}

/**
 * Runs the pure `W0b-R4 R4_SYNTH` pipeline on a CBCT volume.
 * Returns `null` when the volume has zero internal contrast (uniform synthetic phantom),
 * allowing callers to fall back to manual window/level without inventing fake anchors.
 */
export function reconstructPanoramicR4Synth(
	input: R4SynthAdapterInput,
): PanoramicReconstructionResult | null {
	const { volume, originalArchCurve, extendedArchCurve, options } = input;
	if (!volume.data) return null;

	const originX = Number.isFinite(volume.originMm?.x) ? (volume.originMm?.x ?? 0) : 0;
	const originY = Number.isFinite(volume.originMm?.y) ? (volume.originMm?.y ?? 0) : 0;
	const originZ = Number.isFinite(volume.originMm?.z) ? (volume.originMm?.z ?? 0) : 0;
	const safePosSpacing = (v: number | undefined): number =>
		v !== undefined && Number.isFinite(v) && v > 0 ? v : 0.2;
	const spX = safePosSpacing(volume.spacingMm?.x);
	const spY = safePosSpacing(volume.spacingMm?.y);
	const spZ = safePosSpacing(volume.spacingMm?.z);
	const width = volume.dimensions.width;
	const height = volume.dimensions.height;
	const depth = volume.dimensions.depth;
	const safePhys = (v: number | undefined, fallback: number): number =>
		v !== undefined && Number.isFinite(v) && v > 0 ? v : fallback;

	const r4Vol: OpgR4VolumeAccessor = {
		width,
		height,
		depth,
		spacingMm: { x: spX, y: spY, z: spZ },
		originMm: { x: originX, y: originY, z: originZ },
		physicalSizeMm: {
			x: safePhys(volume.physicalSizeMm?.x, width * spX),
			y: safePhys(volume.physicalSizeMm?.y, height * spY),
			z: safePhys(volume.physicalSizeMm?.z, depth * spZ),
		},
		data: volume.data,
		slope: 1.0,
		intercept: 0.0,
		extraGain: input.huGain,
		extraOff: input.huOffset,
	};

	const r4Levels = computeOpgR4MetalRobustLevels(r4Vol, { metalRobustCap: true });
	if (!r4Levels.hasContrast) return null;

	const isSegmentStrategy =
		originalArchCurve.recommendedStrategy === "local_pca_chord" ||
		originalArchCurve.recommendedStrategy === "hemi_spline" ||
		originalArchCurve.isPartialFrontOnly === true;
	const shouldRunH5c =
		options.applyH5cRefinement === true ||
		(options.applyH5cRefinement !== false &&
			!originalArchCurve.isManual &&
			!isSegmentStrategy &&
			input.requestedOpgExtend > 0);

	let activeArch = extendedArchCurve;
	let opgStartExtendMm = input.extStartExtendMm;
	let opgEndExtendMm = input.extEndExtendMm;
	if (shouldRunH5c) {
		const h5c = refineOpgR4ArchH5c(
			r4Vol,
			extendedArchCurve.splinePointsMm,
			input.centerZMm,
			r4Levels,
			{
				isHemi: isSegmentStrategy,
				skipForManualCurve: originalArchCurve.isManual === true,
				allowDistalPad: input.requestedOpgExtend > 0,
			},
		);
		if (h5c.applied && h5c.splinePointsMm.length >= 2) {
			activeArch = {
				...extendedArchCurve,
				splinePointsMm: h5c.splinePointsMm,
				totalArcLengthMm: h5c.totalArcLengthMm,
			};
			opgStartExtendMm = Math.max(
				0,
				Number((input.extStartExtendMm - h5c.trimmedRMm + h5c.paddedRMm).toFixed(1)),
			);
			opgEndExtendMm = Math.max(
				0,
				Number((input.extEndExtendMm - h5c.trimmedLMm + h5c.paddedLMm).toFixed(1)),
			);
		}
	}

	const totalLen = activeArch.totalArcLengthMm || 100.0;
	const resolvedDims =
		activeArch === extendedArchCurve
			? { widthPx: input.widthPx, heightPx: input.heightPx }
			: resolvePanoramicOutputDimensions({
					arcLengthMm: totalLen,
					heightMm: input.heightMm,
					pixelSpacingMm: input.pixelSpacingMm,
					widthPx: options.widthPx,
					heightPx: input.heightPx,
				});
	const outW = resolvedDims.widthPx;
	const outH = resolvedDims.heightPx;
	const vectorField = calculateArchTangentsAndNormals(activeArch.splinePointsMm);
	const nNodes = vectorField.length;
	const denomW = Math.max(1, outW - 1);

	scratchColPtX = acquireF64(scratchColPtX, outW);
	scratchColPtY = acquireF64(scratchColPtY, outW);
	scratchColNormX = acquireF64(scratchColNormX, outW);
	scratchColNormY = acquireF64(scratchColNormY, outW);
	scratchColZOffMm = acquireF64(scratchColZOffMm, outW);
	scratchRowWorldZ = acquireF64(scratchRowWorldZ, outH);

	const colPtX = scratchColPtX;
	const colPtY = scratchColPtY;
	const colNormX = scratchColNormX;
	const colNormY = scratchColNormY;
	const colZOffMm = scratchColZOffMm;
	const rowWorldZ = scratchRowWorldZ;
	const layerOffsetMm =
		options.layerOffsetMm !== undefined && Number.isFinite(options.layerOffsetMm)
			? clamp(options.layerOffsetMm, -15.0, 15.0)
			: 0;
	const useVariableSigma =
		options.enableVariableTrough === true &&
		!(options.slabSigmaMm !== undefined && Number.isFinite(options.slabSigmaMm) && options.slabSigmaMm > 0);
	let colSigmaMm: Float32Array | undefined;
	if (useVariableSigma) {
		scratchColSigmaMm = acquireF32(scratchColSigmaMm, outW);
		colSigmaMm = scratchColSigmaMm;
	}

	let currNode = 0;
	let sumX = 0;
	let sumY = 0;
	for (let col = 0; col < outW; col++) {
		const targetDistMm = (col / denomW) * totalLen;
		while (currNode < nNodes - 2) {
			const nextNode = vectorField[currNode + 1];
			if (!nextNode || nextNode.distanceAlongArchMm >= targetDistMm) break;
			currNode++;
		}
		const n0 = vectorField[currNode];
		if (!n0) continue;
		const n1 = vectorField[currNode + 1] ?? n0;
		const segLen = n1.distanceAlongArchMm - n0.distanceAlongArchMm;
		const frac = segLen > 0.0001 ? clamp((targetDistMm - n0.distanceAlongArchMm) / segLen, 0, 1) : 0;
		const ptX = n0.point.x + (n1.point.x - n0.point.x) * frac;
		const ptY = n0.point.y + (n1.point.y - n0.point.y) * frac;
		const rawNx = n0.normal.x + (n1.normal.x - n0.normal.x) * frac;
		const rawNy = n0.normal.y + (n1.normal.y - n0.normal.y) * frac;
		const prevNx = col > 0 ? (colNormX[col - 1] ?? null) : null;
		const prevNy = col > 0 ? (colNormY[col - 1] ?? null) : null;
		const cont = resolveContinuousColumnNormal(rawNx, rawNy, prevNx, prevNy);
		colPtX[col] = ptX + cont.nx * layerOffsetMm;
		colPtY[col] = ptY + cont.ny * layerOffsetMm;
		colNormX[col] = cont.nx;
		colNormY[col] = cont.ny;
		if (colSigmaMm) {
			colSigmaMm[col] = resolveR4SynthSigmaMm(options, {
				distanceAlongArchMm: targetDistMm,
				totalArcLengthMm: totalLen,
				adaptiveTroughThicknessesMm: activeArch.adaptiveTroughThicknessesMm,
			});
		}
		sumX += ptX;
		sumY += ptY;
	}

	const centerX = sumX / Math.max(1, outW);
	const centerY = sumY / Math.max(1, outW);
	const midlineX = activeArch.headAlignment?.midlineXMm ?? centerX;
	const searchLo = Math.floor(outW * 0.2);
	const searchHi = Math.ceil(outW * 0.8);
	let incisorCol = Math.floor(outW * 0.5);
	let bestDx = Number.POSITIVE_INFINITY;
	for (let col = searchLo; col <= Math.min(outW - 1, searchHi); col++) {
		const dx = Math.abs((colPtX[col] ?? 0) - midlineX);
		if (dx < bestDx) {
			bestDx = dx;
			incisorCol = col;
		}
	}

	const tilt = activeArch.occlusalPlaneTilt;
	const useTilt =
		options.compensateTilt !== false &&
		Boolean(
			tilt &&
				tilt.isCorrected &&
				Number.isFinite(tilt.slopeXMmPerMm) &&
				Number.isFinite(tilt.slopeYMmPerMm),
		);
	if (useTilt && tilt && outW > 0) {
		for (let col = 0; col < outW; col++) {
			const dx = (colPtX[col] ?? 0) - centerX;
			const dy = (colPtY[col] ?? 0) - centerY;
			colZOffMm[col] = clamp(tilt.slopeXMmPerMm * dx + tilt.slopeYMmPerMm * dy, -18.0, 18.0);
		}
	} else {
		colZOffMm.fill(0, 0, outW);
	}

	const zTopMm = input.centerZMm + input.heightMm * 0.5;
	const zStepMm = input.heightMm / Math.max(1, outH);
	for (let row = 0; row < outH; row++) {
		rowWorldZ[row] = zTopMm - (row + 0.5) * zStepMm;
	}

	const geo: OpgR4BaseGeometry = {
		outW,
		outH,
		totalLen,
		colPtX,
		colPtY,
		colNormX,
		colNormY,
		colZOffMm,
		rowWorldZ,
		volMinZ: originZ,
		volMaxZ: originZ + Math.max(0, depth - 1) * spZ,
		centerZMm: input.centerZMm,
		incisorCol,
	};

	const sigmaMm = resolveR4SynthSigmaMm(
		options,
		useVariableSigma
			? {
					distanceAlongArchMm: totalLen * 0.5,
					totalArcLengthMm: totalLen,
					adaptiveTroughThicknessesMm: activeArch.adaptiveTroughThicknessesMm,
				}
			: undefined,
	);
	const pxCount = outW * outH;
	scratchRawField = acquireF32(scratchRawField, pxCount);
	scratchYField = acquireF32(scratchYField, pxCount);
	const outputRgba =
		options.outputBuffer && options.outputBuffer.length >= pxCount * 4
			? options.outputBuffer
			: new Uint8ClampedArray(pxCount * 4);

	const res = executeOpgR4SynthPipeline(r4Vol, geo, {
		sigmaMm,
		colSigmaMm,
		sharpenAmount: options.sharpenAmount,
		enableAnteriorTilt: options.enableAnteriorTilt,
		archCenterXMm: centerX,
		archCenterYMm: centerY,
		levels: r4Levels,
		coarsePreview: options.coarsePreview,
		invert: options.invert,
		outputRgba,
		scratchRawField,
		scratchYField,
	});

	const opgExtendAppliedMm = Number(((opgStartExtendMm + opgEndExtendMm) * 0.5).toFixed(1));
	const focalThicknessMm =
		options.slabSigmaMm !== undefined
			? Number((res.sigmaMm * 4.0).toFixed(2))
			: options.focalTroughThicknessMm ?? input.effectiveThicknessFallbackMm;

	return {
		widthPx: outW,
		heightPx: outH,
		focalThicknessMm,
		projectionMode: options.projectionMode ?? "film_opg",
		centerZMm: input.centerZMm,
		heightMm: input.heightMm,
		pixelSpacingMm: input.pixelSpacingMm,
		pixelData: res.rgba,
		opgExtendAppliedMm,
		opgStartExtendMm,
		opgEndExtendMm,
		opgArcLengthMm: totalLen,
		opgSplinePointsMm: activeArch.splinePointsMm,
		toothMarkersOnPano: calculateToothMarkersOnPano(activeArch, vectorField, totalLen, outW),
	};
}
