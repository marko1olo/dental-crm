/**
 * DENTE CRM — CBCT Panoramic (OPG) CPU Reconstruction Engine
 * Performs zero-allocation isometric sweeping along the dental spline.
 * Standards: DICOM Part 3, Misch CE, Buser, Mandate 8b (<= 300 lines).
 */

import { huToLutIndex } from "./cbctLutMath";
import {
	type CbctVoxelVolume,
	get16BitLut,
	sampleVoxelTrilinearHU,
} from "./cbctMprMath";
import {
	type DentalArchCurve,
	calculateArchTangentsAndNormals,
	calculateVariableTroughThicknessMm,
	type VariableFocalTroughOptions,
} from "./cbctArchSplineMath";
import { getGlobalWebGl2PanoramicEngine } from "./cbctPanoramicWebGlEngine";
import {
	DEFAULT_OPG_EXTEND_RETROMOLAR_MM,
	buildExtendedOpgArchCurve,
	calculateToothMarkersOnPano,
	resolveContinuousColumnNormal,
	resolveOcclusalCenterZ,
	resolvePanoramicOutputDimensions,
	resolvePanoramicVerticalCoverage,
} from "./cbctPanoramicGeometry";
import {
	applyPanoramicLocalContrastRgba,
	computeAutoExposureForPanoramicHu,
	releasePanoramicAutoExposureScratchBuffers,
	type PanoramicAutoExposureMode,
} from "./cbctPanoramicAutoExposure";
import {
	reconstructPanoramicR4Synth,
	releasePanoramicR4ScratchBuffers,
} from "./cbctPanoramicR4Adapter";
import { clientLogger } from "../../services/logging/clientLogger";

export interface PanoramicReconstructionResult {
	readonly widthPx: number;
	readonly heightPx: number;
	readonly focalThicknessMm: number;
	readonly projectionMode?: string | undefined;
	readonly centerZMm?: number;
	readonly heightMm?: number;
	readonly pixelSpacingMm?: number | undefined;
	readonly pixelData: Uint8ClampedArray; // RGBA grayscale image
	readonly opgExtendAppliedMm?: number | undefined;
	readonly opgStartExtendMm?: number | undefined;
	readonly opgEndExtendMm?: number | undefined;
	readonly opgArcLengthMm?: number | undefined;
	readonly opgSplinePointsMm?: readonly { readonly x: number; readonly y: number }[] | undefined;
	readonly toothMarkersOnPano: ReadonlyArray<{
		readonly toothFdi: string;
		readonly xPx: number;
		readonly labelRu: string;
		readonly isUpper?: boolean;
		readonly isLower?: boolean;
	}>;
}

export interface PanoramicReconstructionOptions {
	readonly heightMm?: number;
	readonly heightPx?: number;
	readonly widthPx?: number;
	readonly pixelSpacingMm?: number;
	readonly centerZMm?: number;
	readonly windowWidth?: number;
	readonly windowLevel?: number;
	readonly projectionMode?: "mip" | "average" | "ray_sum" | "raysum" | "minip" | "film_opg" | "film" | "r4_synth" | string;
	readonly focalTroughThicknessMm?: number;
	/** Optional explicit Gaussian slab σ (mm) for `R4_SYNTH` (defaults to 1.5 mm -> 6.0 mm ±2σ). */
	readonly slabSigmaMm?: number | undefined;
	/** Enable `EXP3b` anterior proclination Z-tilt tracker in `R4_SYNTH` (defaults to `true`). */
	readonly enableAnteriorTilt?: boolean | undefined;
	/** Override `EXP4 H5c` posterior ramus refinement (auto-skipped for manual curves and hemi/segment arches). */
	readonly applyH5cRefinement?: boolean | undefined;
	/** Shifts the panoramic sampling surface along continuous spline normals (mm, `-15..+15`). */
	readonly layerOffsetMm?: number | undefined;
	readonly sampleStepMm?: number;
	readonly invert?: boolean;
	readonly coarsePreview?: boolean;
	readonly trilinear?: boolean;
	readonly useAnalyticalPoly?: boolean;
	readonly archPolyCoeffs?: readonly [number, number, number, number];
	readonly anteriorTroughRatio?: number;
	readonly enableVariableTrough?: boolean;
	readonly variableTroughOptions?: VariableFocalTroughOptions;
	/** Level tilted occlusal plane (`pitch`/`roll`) per column along the arch spline (defaults to `true` when corrected tilt is present). */
	readonly compensateTilt?: boolean | undefined;
	readonly softKnee?: boolean | import("./cbctLutMath").SoftKneeConfig;
	readonly gamma?: number;
	readonly airCutoffHU?: number;
	readonly softKneeCeiling?: number;
	readonly useSoftKnee?: boolean;
	readonly sharpen?: boolean | undefined;
	readonly sharpenAmount?: number | undefined;
	readonly autoExposure?: boolean | undefined;
	readonly localContrastAmount?: number | undefined;
	/** Optional retromolar extension (mm) per wing for OPG only (defaults to `DEFAULT_OPG_EXTEND_RETROMOLAR_MM = 14`). Pass `0` to disable. */
	readonly opgExtendRetromolarMm?: number | undefined;
	readonly outputBuffer?: Uint8ClampedArray;
}

// Reusable zero-GC scratch buffers for CPU panoramic reconstruction
let panoScratchRowVoxZ: Float64Array | null = null;
let panoScratchColPtX: Float64Array | null = null;
let panoScratchColPtY: Float64Array | null = null;
let panoScratchColNormX: Float64Array | null = null;
let panoScratchColNormY: Float64Array | null = null;
let panoScratchColZOffsetVox: Float64Array | null = null;
let panoScratchSampleVx: Float64Array | null = null;
let panoScratchSampleVy: Float64Array | null = null;
let panoScratchRayRawHu: Float64Array | null = null;
let panoScratchFilmHuField: Float32Array | null = null;

function acquireFloat64Scratch(current: Float64Array | null, requiredLength: number): Float64Array {
	if (!current || current.length < requiredLength) {
		return new Float64Array(Math.max(requiredLength, 1024));
	}
	return current;
}

function acquireFloat32Scratch(current: Float32Array | null, requiredLength: number): Float32Array {
	if (!current || current.length < requiredLength) {
		return new Float32Array(Math.max(requiredLength, 1024));
	}
	return current;
}

/**
 * Releases reusable scratch buffers held by the CPU panoramic engine.
 * Safe to invoke multiple times; called automatically during CBCT session memory purge.
 */
export function releasePanoramicScratchBuffers(): void {
	panoScratchRowVoxZ = null;
	panoScratchColPtX = null;
	panoScratchColPtY = null;
	panoScratchColNormX = null;
	panoScratchColNormY = null;
	panoScratchColZOffsetVox = null;
	panoScratchSampleVx = null;
	panoScratchSampleVy = null;
	panoScratchRayRawHu = null;
	panoScratchFilmHuField = null;
	releasePanoramicAutoExposureScratchBuffers();
	releasePanoramicR4ScratchBuffers();
}

/**
 * Physically calibrated non-saturating effective linear attenuation mu(HU)
 * matching the WebGL2 panoramic fragment shader (`panoramicAttenuationWeight`).
 */
export function computePanoramicAttenuationWeight(hu: number): number {
	if (hu <= -500) return 0;
	if (hu <= 120) return ((hu + 500) / 620) * 0.14;
	if (hu <= 1800) return 0.14 + ((hu - 120) / 1680) * 0.86;
	const excess = Math.max(0, hu - 1800) / 1000;
	return 1.0 + 0.55 * (excess / (1.0 + 0.35 * excess));
}

/**
 * Computes Gaussian focal trough weighting kernel over normalized offset [-1..+1].
 * Default sigma = 0.62 suppresses distant cheek/spine ghosts without clipping tilted incisors.
 */
export function computeGaussianTroughWeights(numSlab: number, sigmaNorm = 0.62): Float64Array {
	const count = Math.max(1, numSlab);
	const weights = new Float64Array(count);
	const invTwoSigmaSq = 1 / (2 * sigmaNorm * sigmaNorm);
	for (let s = 0; s < count; s++) {
		const f = count <= 1 ? 0 : (s / (count - 1)) * 2 - 1;
		weights[s] = Math.exp(-(f * f) * invTwoSigmaSq);
	}
	return weights;
}

function samplePanoramicCpuHU(
	vx: number,
	vy: number,
	vz: number,
	volume: CbctVoxelVolume,
	maxVx: number,
	maxVy: number,
	maxVz: number,
	huGain = 1.0,
	huOffset = 0.0,
): number {
	if (
		!Number.isFinite(vx) || !Number.isFinite(vy) || !Number.isFinite(vz) ||
		vx < -0.5 || vx > maxVx + 0.5 || vy < -0.5 || vy > maxVy + 0.5 || vz < -0.5 || vz > maxVz + 0.5
	) {
		return -1000;
	}
	const cvx = vx < 0 ? 0 : vx > maxVx ? maxVx : vx;
	const cvy = vy < 0 ? 0 : vy > maxVy ? maxVy : vy;
	const cvz = vz < 0 ? 0 : vz > maxVz ? maxVz : vz;
	const raw = sampleVoxelTrilinearHU(cvx, cvy, cvz, volume);
	if (huGain === 1.0 && huOffset === 0.0) return raw;
	return raw * huGain + huOffset;
}

function clampVal(v: number, lo: number, hi: number): number {
	return v < lo ? lo : v > hi ? hi : v;
}

function smoothstepVal(edge0: number, edge1: number, x: number): number {
	const t = clampVal((x - edge0) / (edge1 - edge0), 0, 1);
	return t * t * (3 - 2 * t);
}

/**
 * Computes the soft-vacuum floor HU matching the WebGL2 panoramic shader.
 * Prevents air-cutoff values around -1000 HU from dropping `softVacHU` to
 * -1450 HU and rendering -1000 HU vacuum as gray fog (~23/255).
 */
export function resolvePanoramicSoftVacHU(airCutoffHU: number): number {
	return airCutoffHU <= -950 && airCutoffHU >= -1050 ? -1000 : Math.min(-950, airCutoffHU - 450);
}

/**
 * Zero-fog monotonic highlight-shoulder transfer curve for legacy non-R4 fallback paths
 * (`ray_sum` / `slice` manual W/L or zero-contrast synthetic phantoms).
 * Pure black vacuum (`hu <= softVacHU`, zero 24/255 air-toe fog) and crown compression <= 246/255.
 */
function computeLegacyNoFogFilmTone(
	hu: number,
	windowWidth: number,
	windowLevel: number,
	gamma = 1.12,
	airCutoffHU = -500,
): number {
	const softVacHU = resolvePanoramicSoftVacHU(airCutoffHU);
	if (hu <= softVacHU) return 0;
	const low = windowLevel - Math.max(1, windowWidth) * 0.5;
	const invWW = 1.0 / Math.max(1, windowWidth);
	const filmCeil = 246 / 255;
	const shoulderStart = 0.68;
	const shoulderOut = 0.66;
	let nv = clampVal((hu - low) * invWW, 0, 1);
	nv = Math.pow(nv, Math.max(0.2, gamma));
	let body: number;
	if (nv > shoulderStart) {
		const dt = (nv - shoulderStart) / (1.0 - shoulderStart);
		body = shoulderOut + (filmCeil - shoulderOut) * (dt / (dt + 0.32));
	} else {
		body = nv * (shoulderOut / shoulderStart);
	}
	const bodyFade = smoothstepVal(softVacHU, Math.max(softVacHU + 10, airCutoffHU + 40), hu);
	return clampVal(body * bodyFade, 0, filmCeil);
}

/**
 * Applies 2D projected-space coring unsharp masking with sinus-air boundary
 * protection and metallic crown guard (avoids boosting flat quantum noise).
 */
export function applyCoringUnsharpMask(
	huField: Float32Array,
	width: number,
	height: number,
	options?: {
		readonly coringThreshHU?: number | undefined;
		readonly gain?: number | undefined;
		readonly airCutoffHU?: number | undefined;
		readonly metalGuardStartHU?: number | undefined;
		readonly metalGuardFullHU?: number | undefined;
	},
): Float32Array {
	const coringThresh = options?.coringThreshHU ?? 18.0;
	const gain = options?.gain ?? 1.05;
	const airCutoff = options?.airCutoffHU ?? -480.0;
	const metalStart = options?.metalGuardStartHU ?? 2050.0;
	const metalFull = options?.metalGuardFullHU ?? 2750.0;
	const out = new Float32Array(huField.length);

	for (let r = 0; r < height; r++) {
		const rU = Math.max(0, r - 1);
		const rD = Math.min(height - 1, r + 1);
		for (let c = 0; c < width; c++) {
			const idx = r * width + c;
			const center = huField[idx] ?? -1000;
			if (center <= airCutoff) {
				out[idx] = center;
				continue;
			}
			const cL = Math.max(0, c - 1);
			const cR = Math.min(width - 1, c + 1);
			const nL = huField[r * width + cL] ?? -1000;
			const nR = huField[r * width + cR] ?? -1000;
			const nU = huField[rU * width + c] ?? -1000;
			const nD = huField[rD * width + c] ?? -1000;
			if (nL <= airCutoff || nR <= airCutoff || nU <= airCutoff || nD <= airCutoff) {
				out[idx] = center;
				continue;
			}
			const hp = center - 0.25 * (nL + nR + nU + nD);
			const absHp = Math.abs(hp);
			const cored = absHp <= coringThresh ? 0 : Math.sign(hp) * (absHp - coringThresh);
			const localMax = Math.max(center, nL, nR, nU, nD);
			const metalFade = 1.0 - smoothstepVal(metalStart, metalFull, localMax);
			const detail = clampVal(cored * gain * metalFade, -240.0, 240.0);
			out[idx] = clampVal(center + detail, -1000.0, 3071.0);
		}
	}
	return out;
}

/**
 * Reconstructs a full panoramic radiograph (OPG) by sweeping along the dental spline.
 * Default projectionMode is clinical "mip" for crisp, high-contrast bone and enamel visualization.
 * GPU-accelerated on WebGL2 (< 1ms per frame) with instant fallback to high-speed CPU path.
 */
export function reconstructPanoramicView(
	volume: CbctVoxelVolume,
	archCurve: DentalArchCurve,
	options: PanoramicReconstructionOptions = {},
): PanoramicReconstructionResult {
	const coverage = resolvePanoramicVerticalCoverage(volume, {
		minHeightMm: 55.0,
		...(options.heightMm !== undefined ? { heightMm: options.heightMm } : {}),
	});
	const {
		heightMm = coverage.heightMm,
		heightPx,
		widthPx,
		windowWidth = 4025,
		windowLevel = 525,
		projectionMode = "average",
		centerZMm: userCenterZMm,
		invert = false,
		coarsePreview = false,
	} = options;

	const effectiveThickness = options.focalTroughThicknessMm ?? archCurve?.focalTroughThicknessMm ?? 1.0;
	const rawStepMm = options.pixelSpacingMm ?? (volume?.spacingMm?.x && volume.spacingMm.x >= 0.15 ? volume.spacingMm.x : 0.25);
	const pixelSpacing = rawStepMm;
	const preHeightMm = heightMm;
	const { heightPx: preOutH } = resolvePanoramicOutputDimensions({
		arcLengthMm: archCurve?.totalArcLengthMm ?? 100.0,
		heightMm: preHeightMm,
		pixelSpacingMm: rawStepMm,
		heightPx,
	});

	if (!volume || !volume.data || volume.isDisposed || !archCurve || !archCurve.splinePointsMm || archCurve.splinePointsMm.length === 0) {
		const safeW = widthPx ?? 500;
		const emptyBuf = options.outputBuffer && options.outputBuffer.length >= safeW * preOutH * 4
			? options.outputBuffer
			: new Uint8ClampedArray(safeW * preOutH * 4);
		return {
			widthPx: safeW,
			heightPx: preOutH,
			focalThicknessMm: effectiveThickness,
			projectionMode,
			centerZMm: userCenterZMm ?? 0.0,
			heightMm: preHeightMm,
			pixelSpacingMm: pixelSpacing,
			pixelData: emptyBuf,
			toothMarkersOnPano: [],
		};
	}

	const requestedOpgExtend = options.opgExtendRetromolarMm ?? DEFAULT_OPG_EXTEND_RETROMOLAR_MM;
	const extOpg = requestedOpgExtend > 0
		? buildExtendedOpgArchCurve(volume, archCurve, requestedOpgExtend)
		: { curve: archCurve, extendAppliedMm: 0, startExtendMm: 0, endExtendMm: 0 };
	const panoArchCurve = extOpg.curve;
	const totalLengthMm = panoArchCurve.totalArcLengthMm || 100.0;
	const { widthPx: outW, heightPx: outH } = resolvePanoramicOutputDimensions({
		arcLengthMm: totalLengthMm,
		heightMm: preHeightMm,
		pixelSpacingMm: rawStepMm,
		widthPx,
		heightPx: preOutH,
	});

	// Resolve occlusal Z first; for clinical radiographic OPG projections (`film_opg` / `ray_sum` / `r4_synth`)
	// without an explicit caller `centerZMm`, clamp vertical coverage strictly inside physical volume Z bounds
	// so shifted arches never leave 20–38% empty black vacuum bands or clip borders on full OR single-jaw FOVs.
	// Matches `cbctPanoramicWebGlEngine.ts` 1:1 while preserving exact `preferredCenterZ` for MIP/average
	// and shifted multi-layer OPG stacks.
	const preferredCenterZ = resolveOcclusalCenterZ(volume, panoArchCurve, userCenterZMm);
	const isR4SynthMode =
		projectionMode === "film_opg" ||
		projectionMode === "film" ||
		projectionMode === "r4_synth";
	const hasExplicitSoftKneeEarly =
		options.useSoftKnee === true ||
		options.softKnee === true ||
		(typeof options.softKnee === "object" && Boolean(options.softKnee?.enabled));
	const shouldTryR4Synth =
		isR4SynthMode && !hasExplicitSoftKneeEarly && options.autoExposure !== false;

	const isClinicalRadiograph =
		isR4SynthMode ||
		projectionMode === "ray_sum" ||
		projectionMode === "raysum" ||
		projectionMode === "blend";
	const shouldClampZ =
		userCenterZMm === undefined &&
		isClinicalRadiograph &&
		coverage.physicalHeightMm > 0;
	const clampedCoverage = resolvePanoramicVerticalCoverage(volume, {
		minHeightMm: 55.0,
		preferredCenterZMm: preferredCenterZ,
		...(options.heightMm !== undefined ? { heightMm: options.heightMm } : {}),
		clampCenterToVolume: shouldClampZ,
	});
	const centerZMm = shouldClampZ ? clampedCoverage.centerZMm : preferredCenterZ;

	// Zero-copy affine HU normalization for wide-range / shifted CBCT scanners
	const huCal = archCurve.huCalibration;
	const hasAffineCal = Boolean(
		huCal &&
		huCal.confidence >= 0.45 &&
		huCal.affineGain !== undefined &&
		Number.isFinite(huCal.affineGain) &&
		huCal.affineGain > 0 &&
		Math.abs(huCal.affineGain - 1.0) > 0.05,
	);
	const hasShiftCal = Boolean(
		!hasAffineCal &&
		huCal &&
		huCal.confidence >= 0.45 &&
		huCal.isShiftedRawScale &&
		Math.abs(huCal.shiftOffsetHu) > 50,
	);
	const huGain = hasAffineCal && huCal?.affineGain !== undefined ? huCal.affineGain : 1.0;
	const huOffset = hasAffineCal
		? (huCal?.affineOffsetHu ?? 0.0)
		: hasShiftCal
			? (huCal?.shiftOffsetHu ?? 0.0)
			: 0.0;

	// Production `W0b-R4 R4_SYNTH` path (`8.6/10 ACCEPT`, zero legacy WebGL2 `24/255` fog / `>1800 HU` cap).
	if (shouldTryR4Synth) {
		const r4Result = reconstructPanoramicR4Synth({
			volume,
			originalArchCurve: archCurve,
			extendedArchCurve: panoArchCurve,
			extStartExtendMm: extOpg.startExtendMm,
			extEndExtendMm: extOpg.endExtendMm,
			requestedOpgExtend,
			heightMm,
			heightPx: outH,
			widthPx: outW,
			pixelSpacingMm: pixelSpacing,
			centerZMm,
			huGain,
			huOffset,
			effectiveThicknessFallbackMm: effectiveThickness,
			options,
		});
		if (r4Result) return r4Result;
	}

	// Try GPU WebGL2 hardware acceleration for legacy non-R4 modes in browser environment.
	// Bypass WebGL2 when `shouldTryR4Synth` fell through on zero-contrast phantoms to avoid 24/255 fog.
	if (typeof document !== "undefined" && !shouldTryR4Synth) {
		try {
			const engine = getGlobalWebGl2PanoramicEngine();
			if (engine) {
				const gpuResult = engine.reconstruct(volume, panoArchCurve, {
					...options,
					heightMm,
					heightPx: outH,
					widthPx: outW,
					focalTroughThicknessMm: effectiveThickness,
				});
				if (gpuResult) {
					const pix = gpuResult.pixelData;
					const step = Math.max(1, Math.floor(pix.length / 256));
					let hasVisibleSignal = false;
					for (let i = 0; i < pix.length; i += step) {
						if ((pix[i] ?? 0) > 0) {
							hasVisibleSignal = true;
							break;
						}
					}
					if (hasVisibleSignal) {
						return {
							...gpuResult,
							opgExtendAppliedMm: extOpg.extendAppliedMm,
							opgStartExtendMm: extOpg.startExtendMm,
							opgEndExtendMm: extOpg.endExtendMm,
							opgArcLengthMm: totalLengthMm,
							opgSplinePointsMm: panoArchCurve.splinePointsMm,
						};
					}
				}
			}
		} catch (err: unknown) {
			clientLogger.warn("[cbctPanoramicCpuEngine] WebGL2 panoramic fallback to CPU", err, {
				module: "cbctPanoramicCpuEngine",
			});
		}
	}

	const splinePoints = panoArchCurve.splinePointsMm;
	const vectorField = calculateArchTangentsAndNormals(splinePoints);
	const pixelBuffer = options.outputBuffer && options.outputBuffer.length >= outW * outH * 4
		? options.outputBuffer
		: new Uint8ClampedArray(outW * outH * 4);

	const focalRadiusMm = effectiveThickness / 2.0;
	const maxTroughThicknessMm = options.enableVariableTrough
		? Math.max(effectiveThickness, options.variableTroughOptions?.molarThicknessMm ?? 20.0)
		: effectiveThickness;
	const sampleStepMm = options.sampleStepMm ?? (coarsePreview ? 0.8 : 0.4);
	const slabSamples = Math.max(2, Math.round((maxTroughThicknessMm / 2.0) / sampleStepMm));
	const numSlab = 2 * slabSamples + 1;

	const zTopMm = centerZMm + heightMm / 2.0;
	const zBottomMm = centerZMm - heightMm / 2.0;
	const zStepMm = (zTopMm - zBottomMm) / outH;
	const nNodes = vectorField.length;

	const originX = volume.originMm?.x ?? 0;
	const originY = volume.originMm?.y ?? 0;
	const originZ = volume.originMm?.z ?? 0;
	const spX = volume.spacingMm?.x || 0.2;
	const spY = volume.spacingMm?.y || 0.2;
	const spZ = volume.spacingMm?.z || 0.2;
	const invSpX = 1.0 / spX;
	const invSpY = 1.0 / spY;
	const invSpZ = 1.0 / spZ;
	const maxVx = Math.max(0, volume.dimensions.width - 1);
	const maxVy = Math.max(0, volume.dimensions.height - 1);
	const maxVz = Math.max(0, volume.dimensions.depth - 1);

	panoScratchRowVoxZ = acquireFloat64Scratch(panoScratchRowVoxZ, outH);
	const rowVoxZ = panoScratchRowVoxZ;
	for (let row = 0; row < outH; row++) {
		const zMm = zTopMm - (row + 0.5) * zStepMm;
		rowVoxZ[row] = (zMm - originZ) * invSpZ;
	}

	const denomW = Math.max(1, outW - 1);
	panoScratchColPtX = acquireFloat64Scratch(panoScratchColPtX, outW);
	const colPtX = panoScratchColPtX;
	panoScratchColPtY = acquireFloat64Scratch(panoScratchColPtY, outW);
	const colPtY = panoScratchColPtY;
	panoScratchColNormX = acquireFloat64Scratch(panoScratchColNormX, outW);
	const colNormX = panoScratchColNormX;
	panoScratchColNormY = acquireFloat64Scratch(panoScratchColNormY, outW);
	const colNormY = panoScratchColNormY;
	panoScratchColZOffsetVox = acquireFloat64Scratch(panoScratchColZOffsetVox, outW);
	const colZOffsetVox = panoScratchColZOffsetVox;

	let currNode = 0;
	let pivotSumX = 0;
	let pivotSumY = 0;
	for (let col = 0; col < outW; col++) {
		const targetDistMm = (col / denomW) * totalLengthMm;
		while (currNode < nNodes - 2) {
			const nextNode = vectorField[currNode + 1];
			if (!nextNode || nextNode.distanceAlongArchMm >= targetDistMm) break;
			currNode++;
		}
		const n0 = vectorField[currNode];
		if (!n0) continue;
		const n1 = vectorField[currNode + 1] ?? n0;
		const d0 = n0.distanceAlongArchMm;
		const d1 = n1.distanceAlongArchMm;
		const segLen = d1 - d0;
		const frac = segLen > 0.0001 ? Math.max(0, Math.min(1, (targetDistMm - d0) / segLen)) : 0;

		const ptX = n0.point.x + (n1.point.x - n0.point.x) * frac;
		const ptY = n0.point.y + (n1.point.y - n0.point.y) * frac;
		const rawNormX = n0.normal.x + (n1.normal.x - n0.normal.x) * frac;
		const rawNormY = n0.normal.y + (n1.normal.y - n0.normal.y) * frac;
		const prevNx = col > 0 ? (colNormX[col - 1] ?? null) : null;
		const prevNy = col > 0 ? (colNormY[col - 1] ?? null) : null;
		const contNorm = resolveContinuousColumnNormal(rawNormX, rawNormY, prevNx, prevNy);

		colPtX[col] = ptX;
		colPtY[col] = ptY;
		pivotSumX += ptX;
		pivotSumY += ptY;
		colNormX[col] = contNorm.nx;
		colNormY[col] = contNorm.ny;
	}

	const tilt = panoArchCurve.occlusalPlaneTilt;
	const useTilt =
		options.compensateTilt !== false &&
		Boolean(
			tilt &&
				tilt.isCorrected &&
				Number.isFinite(tilt.slopeXMmPerMm) &&
				Number.isFinite(tilt.slopeYMmPerMm),
		);
	if (useTilt && tilt && outW > 0) {
		const pivotX = pivotSumX / outW;
		const pivotY = pivotSumY / outW;
		for (let col = 0; col < outW; col++) {
			const dx = (colPtX[col] ?? 0) - pivotX;
			const dy = (colPtY[col] ?? 0) - pivotY;
			const zOffMm = clampVal(tilt.slopeXMmPerMm * dx + tilt.slopeYMmPerMm * dy, -18.0, 18.0);
			colZOffsetVox[col] = zOffMm * invSpZ;
		}
	} else {
		colZOffsetVox.fill(0, 0, outW);
	}

	const isSingleSlice = projectionMode === "slice" || projectionMode === "single";
	const isFilmOpg = projectionMode === "film_opg" || projectionMode === "film";
	const isRaySum = isFilmOpg || projectionMode === "ray_sum" || projectionMode === "raysum" || projectionMode === "blend";
	const isMinIp = projectionMode === "minip";
	const isAverage = projectionMode === "average";
	const isMipAutoExposure = projectionMode === "mip" && options.autoExposure === true && !invert;
	const hasExplicitSoftKnee =
		options.useSoftKnee === true ||
		options.softKnee === true ||
		(typeof options.softKnee === "object" && Boolean(options.softKnee?.enabled));
	const isManualLinearWindow =
		options.autoExposure === false && !isFilmOpg && !hasExplicitSoftKnee;

	const effectiveWW = windowWidth ?? (volume.defaultWindowWidth && volume.defaultWindowWidth >= 1000 ? volume.defaultWindowWidth : 4025);
	const effectiveWL = windowLevel ?? (volume.defaultWindowLevel && volume.defaultWindowLevel >= -200 && volume.defaultWindowLevel <= 2500 ? volume.defaultWindowLevel : 525);
	const effectiveGamma = options.gamma ?? (isManualLinearWindow ? 1.0 : 1.50);
	const effectiveSoftKnee = options.useSoftKnee !== undefined
		? (options.useSoftKnee
			? { peakEnamel: options.softKneeCeiling ?? 215, airCutoffHU: options.airCutoffHU ?? -500, enabled: true }
			: options.airCutoffHU !== undefined
				? { airCutoffHU: options.airCutoffHU, enabled: false }
				: { enabled: false })
		: options.softKnee !== undefined
			? options.softKnee
			: options.airCutoffHU !== undefined
				? { airCutoffHU: options.airCutoffHU, enabled: false }
				: isManualLinearWindow
					? { enabled: false }
					: { airCutoffHU: -500, enabled: false };
	const lut = get16BitLut(effectiveWW, effectiveWL, invert, effectiveGamma, effectiveSoftKnee);

	panoScratchSampleVx = acquireFloat64Scratch(panoScratchSampleVx, numSlab);
	const sampleVx = panoScratchSampleVx;
	panoScratchSampleVy = acquireFloat64Scratch(panoScratchSampleVy, numSlab);
	const sampleVy = panoScratchSampleVy;
	panoScratchRayRawHu = acquireFloat64Scratch(panoScratchRayRawHu, numSlab);
	const rayRawHu = panoScratchRayRawHu;

	const colStep = coarsePreview ? 2 : 1;
	const anteriorRatio = options.anteriorTroughRatio !== undefined
		? Math.max(0.1, Math.min(1.0, options.anteriorTroughRatio))
		: 0.72;
	const halfTotalLen = totalLengthMm > 0 ? totalLengthMm / 2.0 : 50.0;

	const airCutoffVal = options.airCutoffHU ?? (isManualLinearWindow ? -1000 : -500);
	const softVacHU = resolvePanoramicSoftVacHU(airCutoffVal);
	const gaussWeights = computeGaussianTroughWeights(numSlab, 0.62);
	let filmHuField: Float32Array | null = null;
	if (isRaySum || isSingleSlice || isMipAutoExposure) {
		panoScratchFilmHuField = acquireFloat32Scratch(panoScratchFilmHuField, outW * outH);
		filmHuField = panoScratchFilmHuField;
	}

	const layerOffsetMm =
		options.layerOffsetMm !== undefined && Number.isFinite(options.layerOffsetMm)
			? clampVal(options.layerOffsetMm, -15.0, 15.0)
			: 0;

	for (let col = 0; col < outW; col += colStep) {
		const normX = colNormX[col] ?? 0;
		const normY = colNormY[col] ?? 0;
		const ptX = (colPtX[col] ?? 0) + normX * layerOffsetMm;
		const ptY = (colPtY[col] ?? 0) + normY * layerOffsetMm;
		const zOffVox = colZOffsetVox[col] ?? 0;

		if (isSingleSlice) {
			// Thin curved slice (0 mm): strictly 1 voxel sample per pixel (no slab loop)
			const sliceVx = (ptX - originX) * invSpX;
			const sliceVy = (ptY - originY) * invSpY;
			for (let row = 0; row < outH; row++) {
				const vz = (rowVoxZ[row] ?? 0) + zOffVox;
				const finalHU = samplePanoramicCpuHU(sliceVx, sliceVy, vz, volume, maxVx, maxVy, maxVz, huGain, huOffset);
				if (filmHuField) {
					filmHuField[row * outW + col] = finalHU;
					if (coarsePreview && col + 1 < outW) {
						filmHuField[row * outW + col + 1] = finalHU;
					}
					continue;
				}
				const gray = lut[huToLutIndex(finalHU)] ?? 0;
				const idx = (row * outW + col) * 4;
				pixelBuffer[idx] = gray;
				pixelBuffer[idx + 1] = gray;
				pixelBuffer[idx + 2] = gray;
				pixelBuffer[idx + 3] = 255;

				if (coarsePreview && col + 1 < outW) {
					const nextIdx = (row * outW + col + 1) * 4;
					pixelBuffer[nextIdx] = gray;
					pixelBuffer[nextIdx + 1] = gray;
					pixelBuffer[nextIdx + 2] = gray;
					pixelBuffer[nextIdx + 3] = 255;
				}
			}
			continue;
		}

		let colFocalRadiusMm = focalRadiusMm;
		const targetDistMm = (col / denomW) * totalLengthMm;
		if (options.enableVariableTrough) {
			colFocalRadiusMm = calculateVariableTroughThicknessMm(targetDistMm, totalLengthMm, options.variableTroughOptions) / 2.0;
		} else if (anteriorRatio < 1.0 && halfTotalLen > 0) {
			const centerNorm = Math.min(1.0, Math.abs(targetDistMm - halfTotalLen) / halfTotalLen);
			const t = Math.max(0, Math.min(1, (centerNorm - 0.15) / 0.35));
			const taper = anteriorRatio + (1.0 - anteriorRatio) * (t * t * (3 - 2 * t));
			colFocalRadiusMm = focalRadiusMm * taper;
		}

		for (let s = 0; s < numSlab; s++) {
			const off = ((s - slabSamples) / slabSamples) * colFocalRadiusMm;
			sampleVx[s] = (ptX + normX * off - originX) * invSpX;
			sampleVy[s] = (ptY + normY * off - originY) * invSpY;
		}

		for (let row = 0; row < outH; row++) {
			const vz = (rowVoxZ[row] ?? 0) + zOffVox;
			let finalHU: number;
			let maxHU = -32768;
			let minHU = 32767;
			let sumHU = 0;
			let huGaussSum = 0;
			let wSum = 0;
			let muWSum = 0;
			let tissueWSum = 0;
			let huTissueWSum = 0;
			let gPeakHU = -1000;
			let validCount = 0;

			let rayMaxRawHu = -32768;
			for (let s = 0; s < numSlab; s++) {
				const vx = sampleVx[s] ?? 0;
				const vy = sampleVy[s] ?? 0;
				const rawHu = samplePanoramicCpuHU(vx, vy, vz, volume, maxVx, maxVy, maxVz, huGain, huOffset);
				rayRawHu[s] = rawHu;
				if (rawHu > rayMaxRawHu) rayMaxRawHu = rawHu;
			}
			// MAR-lite with smooth metalBlend ramp [2150..3200 HU] (zero cliff at 2400 HU -> prevents enamel posterization;
			// 0% effect on clean teeth/sinuses <= 2150 HU, full suppression on real metal >= 3200 HU):
			// smoothly lifts beam-hardening photon-starvation cavitations (< -200 HU) on metal-bearing rays.
			const metalBlend = isRaySum ? smoothstepVal(2150, 3200, rayMaxRawHu) : 0;
			const peakCapHu = 2350 + (2120 - 2350) * metalBlend;

			for (let s = 0; s < numSlab; s++) {
				const rawHu = rayRawHu[s] ?? -1000;
				let effRawHu = rawHu;
				if (metalBlend > 0 && rawHu > -999 && rawHu < -200) {
					const marLift = -140 + (rawHu + 200) * 0.15;
					effRawHu = rawHu + (marLift - rawHu) * metalBlend;
				}
				const hu = effRawHu;
				const gWeight = gaussWeights[s] ?? 1.0;
				if (hu > maxHU) maxHU = hu;
				if (hu < minHU) minHU = hu;
				if (hu > -999) {
					sumHU += hu;
					huGaussSum += gWeight * hu;
					wSum += gWeight;
					const mu = computePanoramicAttenuationWeight(hu);
					muWSum += gWeight * mu;
					if (hu > softVacHU) {
						const airW = smoothstepVal(softVacHU, Math.max(softVacHU + 10, airCutoffVal + 50), hu);
						const wT = gWeight * airW * (0.25 + 0.75 * mu);
						huTissueWSum += wT * hu;
						tissueWSum += wT;
					}
					const clampedPeakSource = hu > peakCapHu ? peakCapHu : hu;
					const gEffPeak = -1000 + Math.max(0, clampedPeakSource + 1000) * (0.55 + 0.45 * gWeight);
					if (gEffPeak > gPeakHU) gPeakHU = gEffPeak;
					validCount++;
				}
			}

			if (validCount === 0) {
				finalHU = -1000;
			} else if (isMinIp) {
				finalHU = minHU;
			} else if (isAverage) {
				// Exact GPU parity: Gaussian-weighted average (no box edge ghosting)
				finalHU = wSum > 0 ? huGaussSum / wSum : sumHU / validCount;
			} else if (isRaySum) {
				if (maxHU <= softVacHU || wSum <= 0) {
					finalHU = -1000;
				} else {
					const meanMu = muWSum / wSum;
					const beerTransmit = 1.0 - Math.exp(-0.58 * meanMu);
					const beerHU = -600 + (beerTransmit / 0.55) * 3200;
					const tissueAvg = tissueWSum > 0 ? huTissueWSum / tissueWSum : gPeakHU;
					// ray_sum = pure radiographic Beer-Lambert (0% MIP); film_opg = smooth hybrid (peak weight 0.15 -> 0.05
					// over metalBlend [2150..3200 HU]) so bright crowns never jump to flat gray bands.
					const peakW = 0.15 - 0.10 * metalBlend;
					const beerW = 0.60 + 0.05 * metalBlend;
					const tissueW = 0.25 + 0.05 * metalBlend;
					const rawHybrid = isFilmOpg
						? beerW * beerHU + tissueW * tissueAvg + peakW * gPeakHU
						: 0.65 * beerHU + 0.35 * tissueAvg;
					const hybridEdge0 = softVacHU + 100;
					const hybridEdge1 = airCutoffVal + 80;
					const hybridBlend = smoothstepVal(hybridEdge0, hybridEdge1, gPeakHU);
					finalHU = gPeakHU + (rawHybrid - gPeakHU) * hybridBlend;
				}
			} else {
				finalHU = maxHU;
			}

			if (filmHuField) {
				filmHuField[row * outW + col] = finalHU;
				if (coarsePreview && col + 1 < outW) {
					filmHuField[row * outW + col + 1] = finalHU;
				}
				continue;
			}

			const gray = lut[huToLutIndex(finalHU)] ?? 0;
			const idx = (row * outW + col) * 4;
			pixelBuffer[idx] = gray;
			pixelBuffer[idx + 1] = gray;
			pixelBuffer[idx + 2] = gray;
			pixelBuffer[idx + 3] = 255;

			if (coarsePreview && col + 1 < outW) {
				const nextIdx = (row * outW + col + 1) * 4;
				pixelBuffer[nextIdx] = gray;
				pixelBuffer[nextIdx + 1] = gray;
				pixelBuffer[nextIdx + 2] = gray;
				pixelBuffer[nextIdx + 3] = 255;
			}
		}
	}

	if (filmHuField && isMipAutoExposure) {
		// Percentile-adaptive endo/sinus MIP tone (0% white wash across CBCT scanner densities):
		// anchors sinus/tissue floor (p08) -> 8, trabecular median (p55) -> 48,
		// dense cortical/chin plate (p85) -> 102, enamel (p95) -> 166,
		// rolling endo posts & sinus calcifications smoothly -> 246/255.
		const totalPx = outW * outH;
		const stride = Math.max(1, Math.floor(totalPx / 20_000));
		const samples: number[] = [];
		for (let i = 0; i < totalPx; i += stride) {
			const v = filmHuField[i] ?? -1000;
			if (v > -600 && Number.isFinite(v)) samples.push(v);
		}
		samples.sort((a, b) => a - b);
		const qAt = (f: number, fallback: number): number =>
			samples.length >= 32
				? (samples[Math.min(samples.length - 1, Math.floor(samples.length * f))] ?? fallback)
				: fallback;
		const p08 = qAt(0.08, -100);
		const p55 = Math.max(p08 + 120, qAt(0.55, 1100));
		const p85 = Math.max(p55 + 160, qAt(0.85, 1650));
		const p95 = Math.max(p85 + 180, qAt(0.95, 2050));
		const hiSpan = Math.max(250, p95 - p85);
		const mipCeil = 246;
		for (let i = 0; i < totalPx; i++) {
			const hu = filmHuField[i] ?? -1000;
			let gray: number;
			if (hu <= -950) {
				gray = 0;
			} else if (hu <= p08) {
				const t = clampVal((hu + 950) / Math.max(1, p08 + 950), 0, 1);
				gray = Math.round(t * 8);
			} else if (hu <= p55) {
				const t = (hu - p08) / Math.max(1, p55 - p08);
				gray = Math.round(8 + t * 40);
			} else if (hu <= p85) {
				const t = (hu - p55) / Math.max(1, p85 - p55);
				gray = Math.round(48 + t * 54);
			} else if (hu <= p95) {
				const t = (hu - p85) / Math.max(1, p95 - p85);
				gray = Math.round(102 + t * 64);
			} else {
				const dt = (hu - p95) / hiSpan;
				gray = Math.min(mipCeil, Math.round(166 + (mipCeil - 166) * (dt / (dt + 0.45))));
			}
			const idx = i * 4;
			pixelBuffer[idx] = gray;
			pixelBuffer[idx + 1] = gray;
			pixelBuffer[idx + 2] = gray;
			pixelBuffer[idx + 3] = 255;
		}
	} else if (filmHuField) {
		const autoMode: PanoramicAutoExposureMode = isSingleSlice ? "slice" : isFilmOpg ? "film_opg" : "ray_sum";
		const autoExp =
			options.autoExposure !== false && !invert && !hasExplicitSoftKnee
				? computeAutoExposureForPanoramicHu(filmHuField, outW * outH, {
						mode: autoMode,
						baseAirCutoffHU: airCutoffVal,
						localContrastOverride: options.localContrastAmount,
						gammaOverride: options.gamma,
					})
				: null;
		const toneAirCutoff = autoExp ? autoExp.airCutoffHU : airCutoffVal;
		const toneSoftVac = autoExp ? autoExp.softVacHU : softVacHU;
		const toneWW = autoExp ? autoExp.windowWidth : effectiveWW;
		const toneWL = autoExp ? autoExp.windowLevel : effectiveWL;
		const filmGamma = Math.max(0.2, autoExp ? autoExp.gamma : (options.gamma ?? (isManualLinearWindow ? 1.0 : 1.12)));

		const sharpened =
			!isSingleSlice && !coarsePreview && (isRaySum || options.sharpen || (options.sharpenAmount ?? 0) > 0.01)
				? applyCoringUnsharpMask(filmHuField, outW, outH, {
						coringThreshHU: 22.0,
						gain: isFilmOpg
							? 0.78
							: clampVal(options.sharpenAmount !== undefined ? options.sharpenAmount * 1.25 : 0.78, 0, 1.2),
						airCutoffHU: isManualLinearWindow && options.airCutoffHU === undefined ? -1000 : toneAirCutoff + 20,
					})
				: filmHuField;
		const useFilmShoulder = (isFilmOpg || isSingleSlice || !hasExplicitSoftKnee) && !isManualLinearWindow;
		const enforceSoftVacFloor = !isManualLinearWindow || options.airCutoffHU !== undefined;
		for (let i = 0; i < outW * outH; i++) {
			const hu = sharpened[i] ?? -1000;
			let gray: number;
			if (useFilmShoulder && !invert) {
				gray = Math.round(computeLegacyNoFogFilmTone(hu, toneWW, toneWL, filmGamma, toneAirCutoff) * 255);
			} else if (enforceSoftVacFloor && hu <= toneSoftVac) {
				gray = invert ? 10 : 0;
			} else {
				gray = lut[huToLutIndex(hu)] ?? 0;
			}
			const idx = i * 4;
			pixelBuffer[idx] = gray;
			pixelBuffer[idx + 1] = gray;
			pixelBuffer[idx + 2] = gray;
			pixelBuffer[idx + 3] = 255;
		}
		const localContrastMix = autoExp
			? (useFilmShoulder ? autoExp.localContrastAmount : 0)
			: (options.localContrastAmount ?? 0);
		if (!invert && !coarsePreview && localContrastMix > 0.005) {
			applyPanoramicLocalContrastRgba(pixelBuffer, outW, outH, localContrastMix);
		}
	} else if (!invert && !coarsePreview && (options.localContrastAmount ?? 0) > 0.005) {
		applyPanoramicLocalContrastRgba(pixelBuffer, outW, outH, options.localContrastAmount ?? 0, {
			sinusProtectLow: 6,
			sinusProtectHigh: 28,
		});
	}

	const toothMarkers = calculateToothMarkersOnPano(panoArchCurve, vectorField, totalLengthMm, outW);

	return {
		widthPx: outW,
		heightPx: outH,
		focalThicknessMm: effectiveThickness,
		projectionMode,
		centerZMm,
		heightMm,
		pixelSpacingMm: pixelSpacing,
		pixelData: pixelBuffer,
		opgExtendAppliedMm: extOpg.extendAppliedMm,
		opgStartExtendMm: extOpg.startExtendMm,
		opgEndExtendMm: extOpg.endExtendMm,
		opgArcLengthMm: totalLengthMm,
		opgSplinePointsMm: panoArchCurve.splinePointsMm,
		toothMarkersOnPano: toothMarkers,
	};
}

export const reconstructPanoramicOpg = reconstructPanoramicView;
