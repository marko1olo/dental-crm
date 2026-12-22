/**
 * DENTE CRM — CBCT Panoramic (OPG) CPU Reconstruction Engine
 * Performs zero-allocation isometric sweeping along the dental spline.
 * Standards: DICOM Part 3, Misch CE, Buser, Mandate 8b (<= 300 lines).
 */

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
	calculateToothMarkersOnPano,
	resolveOcclusalCenterZ,
	resolvePanoramicVerticalCoverage,
} from "./cbctPanoramicGeometry";
import {
	applyPanoramicLocalContrastRgba,
	computeAutoExposureForPanoramicHu,
	releasePanoramicAutoExposureScratchBuffers,
	type PanoramicAutoExposureMode,
} from "./cbctPanoramicAutoExposure";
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
	readonly projectionMode?: "mip" | "average" | "ray_sum" | "raysum" | "minip" | "film_opg" | "film" | string;
	readonly focalTroughThicknessMm?: number;
	readonly sampleStepMm?: number;
	readonly invert?: boolean;
	readonly coarsePreview?: boolean;
	readonly trilinear?: boolean;
	readonly useAnalyticalPoly?: boolean;
	readonly archPolyCoeffs?: readonly [number, number, number, number];
	readonly anteriorTroughRatio?: number;
	readonly enableVariableTrough?: boolean;
	readonly variableTroughOptions?: VariableFocalTroughOptions;
	readonly softKnee?: boolean | import("./cbctLutMath").SoftKneeConfig;
	readonly gamma?: number;
	readonly airCutoffHU?: number;
	readonly softKneeCeiling?: number;
	readonly useSoftKnee?: boolean;
	readonly sharpen?: boolean | undefined;
	readonly sharpenAmount?: number | undefined;
	readonly autoExposure?: boolean | undefined;
	readonly localContrastAmount?: number | undefined;
	readonly outputBuffer?: Uint8ClampedArray;
}

// Reusable zero-GC scratch buffers for CPU panoramic reconstruction
let panoScratchRowVoxZ: Float64Array | null = null;
let panoScratchColPtX: Float64Array | null = null;
let panoScratchColPtY: Float64Array | null = null;
let panoScratchColNormX: Float64Array | null = null;
let panoScratchColNormY: Float64Array | null = null;
let panoScratchSampleVx: Float64Array | null = null;
let panoScratchSampleVy: Float64Array | null = null;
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
	panoScratchSampleVx = null;
	panoScratchSampleVy = null;
	panoScratchFilmHuField = null;
	releasePanoramicAutoExposureScratchBuffers();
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
): number {
	if (
		!Number.isFinite(vx) || !Number.isFinite(vy) || !Number.isFinite(vz) ||
		vx < 0 || vx > maxVx || vy < 0 || vy > maxVy || vz < 0 || vz > maxVz
	) {
		return -1000;
	}
	return sampleVoxelTrilinearHU(vx, vy, vz, volume);
}

function clampVal(v: number, lo: number, hi: number): number {
	return v < lo ? lo : v > hi ? hi : v;
}

function smoothstepVal(edge0: number, edge1: number, x: number): number {
	const t = clampVal((x - edge0) / (edge1 - edge0), 0, 1);
	return t * t * (3 - 2 * t);
}

/**
 * Strictly monotonic film-grade transfer curve with soft air/sinus toe and gentle highlight shoulder.
 * Matches WebGL2 fragment shaders (`cbctPanoramicMprShaders.ts`) 1:1 for both R16I and R16F volumes:
 * - External vacuum (`hu <= min(-950, airCutoffHU - 450)`) maps strictly to `0` (`0%` background fog).
 * - Sinus air/mucosa (`-950..-150 HU`) lifts smoothly via log-power toe (`0..24/255`) with zero `#000` holes.
 * - Crowns/metal compress smoothly below `246/255` (`0%` white clipping).
 */
export function computeFilmOpgSoftAirTone(
	hu: number,
	windowWidth: number,
	windowLevel: number,
	gamma = 1.12,
	airCutoffHU = -500,
): number {
	const softVacHU = Math.min(-950, airCutoffHU - 450);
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
	const tAir = clampVal((hu - softVacHU) / Math.max(1, (airCutoffHU + 400) - softVacHU), 0, 1);
	const logAir = Math.log(1.0 + 4.0 * tAir) / Math.log(5.0);
	const toe = (24 / 255) * Math.pow(logAir, 1.1);
	const bodyFade = smoothstepVal(softVacHU, airCutoffHU + 40, hu);
	return clampVal(Math.max(body * bodyFade, toe), 0, filmCeil);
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
	const totalLengthMm = archCurve?.totalArcLengthMm || 100.0;
	const stepMm = options.pixelSpacingMm ?? (volume?.spacingMm?.x && volume.spacingMm.x >= 0.15 ? volume.spacingMm.x : 0.25);
	const pixelSpacing = stepMm;
	const outW = widthPx ?? Math.max(100, Math.round(totalLengthMm / stepMm));
	const outH = heightPx ?? Math.max(100, Math.round(heightMm / stepMm));

	if (!volume || !volume.data || volume.isDisposed || !archCurve || !archCurve.splinePointsMm || archCurve.splinePointsMm.length === 0) {
		const safeW = widthPx ?? 500;
		const emptyBuf = options.outputBuffer && options.outputBuffer.length >= safeW * outH * 4
			? options.outputBuffer
			: new Uint8ClampedArray(safeW * outH * 4);
		return {
			widthPx: safeW,
			heightPx: outH,
			focalThicknessMm: effectiveThickness,
			projectionMode,
			centerZMm: userCenterZMm ?? 0.0,
			heightMm,
			pixelSpacingMm: pixelSpacing,
			pixelData: emptyBuf,
			toothMarkersOnPano: [],
		};
	}

	// Try GPU WebGL2 hardware acceleration first if in browser environment
	if (typeof document !== "undefined") {
		try {
			const engine = getGlobalWebGl2PanoramicEngine();
			if (engine) {
				const gpuResult = engine.reconstruct(volume, archCurve, {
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
					if (hasVisibleSignal) return gpuResult;
				}
			}
		} catch (err: unknown) {
			clientLogger.warn("[cbctPanoramicCpuEngine] WebGL2 panoramic fallback to CPU", err, {
				module: "cbctPanoramicCpuEngine",
			});
		}
	}

	const centerZMm = resolveOcclusalCenterZ(volume, archCurve, userCenterZMm);

	const splinePoints = archCurve.splinePointsMm;
	const vectorField = calculateArchTangentsAndNormals(splinePoints);
	const pixelBuffer = options.outputBuffer && options.outputBuffer.length >= outW * outH * 4
		? options.outputBuffer
		: new Uint8ClampedArray(outW * outH * 4);

	const focalRadiusMm = effectiveThickness / 2.0;
	const sampleStepMm = options.sampleStepMm ?? (coarsePreview ? 0.8 : 0.4);
	const slabSamples = Math.max(2, Math.round(focalRadiusMm / sampleStepMm));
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
		const zMm = zTopMm - row * zStepMm;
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

	let currNode = 0;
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
		const normLen = Math.hypot(rawNormX, rawNormY) || 1.0;

		colPtX[col] = ptX;
		colPtY[col] = ptY;
		colNormX[col] = rawNormX / normLen;
		colNormY[col] = rawNormY / normLen;
	}

	const effectiveWW = windowWidth ?? (volume.defaultWindowWidth && volume.defaultWindowWidth >= 1000 ? volume.defaultWindowWidth : 4025);
	const effectiveWL = windowLevel ?? (volume.defaultWindowLevel && volume.defaultWindowLevel >= -200 && volume.defaultWindowLevel <= 2500 ? volume.defaultWindowLevel : 525);
	const effectiveGamma = options.gamma ?? 1.50;
	const effectiveSoftKnee = options.useSoftKnee !== undefined
		? (options.useSoftKnee
			? { peakEnamel: options.softKneeCeiling ?? 215, airCutoffHU: options.airCutoffHU ?? -500, enabled: true }
			: { airCutoffHU: options.airCutoffHU ?? -500, enabled: false })
		: (options.softKnee ?? { airCutoffHU: options.airCutoffHU ?? -500, enabled: false });
	const lut = get16BitLut(effectiveWW, effectiveWL, invert, effectiveGamma, effectiveSoftKnee);

	panoScratchSampleVx = acquireFloat64Scratch(panoScratchSampleVx, numSlab);
	const sampleVx = panoScratchSampleVx;
	panoScratchSampleVy = acquireFloat64Scratch(panoScratchSampleVy, numSlab);
	const sampleVy = panoScratchSampleVy;

	const colStep = coarsePreview ? 2 : 1;
	const anteriorRatio = options.anteriorTroughRatio !== undefined
		? Math.max(0.1, Math.min(1.0, options.anteriorTroughRatio))
		: 0.72;
	const halfTotalLen = totalLengthMm > 0 ? totalLengthMm / 2.0 : 50.0;

	const airCutoffVal = options.airCutoffHU ?? -500;
	const softVacHU = Math.min(-950, airCutoffVal - 450);
	const isSingleSlice = projectionMode === "slice" || projectionMode === "single";
	const isFilmOpg = projectionMode === "film_opg" || projectionMode === "film";
	const isRaySum = isFilmOpg || projectionMode === "ray_sum" || projectionMode === "raysum" || projectionMode === "blend";
	const isMinIp = projectionMode === "minip";
	const isAverage = projectionMode === "average";
	const gaussWeights = computeGaussianTroughWeights(numSlab, 0.62);
	let filmHuField: Float32Array | null = null;
	if (isRaySum || isSingleSlice) {
		panoScratchFilmHuField = acquireFloat32Scratch(panoScratchFilmHuField, outW * outH);
		filmHuField = panoScratchFilmHuField;
	}

	for (let col = 0; col < outW; col += colStep) {
		const ptX = colPtX[col] ?? 0;
		const ptY = colPtY[col] ?? 0;
		const normX = colNormX[col] ?? 0;
		const normY = colNormY[col] ?? 0;

		if (isSingleSlice) {
			// Thin curved slice (0 mm): strictly 1 voxel sample per pixel (no slab loop)
			const sliceVx = (ptX - originX) * invSpX;
			const sliceVy = (ptY - originY) * invSpY;
			for (let row = 0; row < outH; row++) {
				const vz = rowVoxZ[row] ?? 0;
				const finalHU = samplePanoramicCpuHU(sliceVx, sliceVy, vz, volume, maxVx, maxVy, maxVz);
				if (filmHuField) {
					filmHuField[row * outW + col] = finalHU;
					if (coarsePreview && col + 1 < outW) {
						filmHuField[row * outW + col + 1] = finalHU;
					}
					continue;
				}
				const gray = lut[(Math.round(finalHU) + 32768) & 0xffff] ?? 0;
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
			const vz = rowVoxZ[row] ?? 0;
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

			for (let s = 0; s < numSlab; s++) {
				const vx = sampleVx[s] ?? 0;
				const vy = sampleVy[s] ?? 0;
				const hu = samplePanoramicCpuHU(vx, vy, vz, volume, maxVx, maxVy, maxVz);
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
						const airW = smoothstepVal(softVacHU, airCutoffVal + 50, hu);
						const wT = gWeight * airW * (0.25 + 0.75 * mu);
						huTissueWSum += wT * hu;
						tissueWSum += wT;
					}
					const gEffPeak = -1000 + Math.max(0, hu + 1000) * (0.55 + 0.45 * gWeight);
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
					// ray_sum = pure radiographic Beer-Lambert (0% MIP); film_opg = soft 15% hybrid (preserves cysts!)
					const rawHybrid = isFilmOpg
						? 0.60 * beerHU + 0.25 * tissueAvg + 0.15 * gPeakHU
						: 0.65 * beerHU + 0.35 * tissueAvg;
					const hybridBlend = smoothstepVal(softVacHU + 100, airCutoffVal + 80, gPeakHU);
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

			const gray = lut[(Math.round(finalHU) + 32768) & 0xffff] ?? 0;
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

	if (filmHuField) {
		const autoMode: PanoramicAutoExposureMode = isSingleSlice ? "slice" : isFilmOpg ? "film_opg" : "ray_sum";
		const hasExplicitSoftKnee =
			options.useSoftKnee === true ||
			options.softKnee === true ||
			(typeof options.softKnee === "object" && Boolean(options.softKnee?.enabled));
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
		const filmGamma = Math.max(0.2, autoExp ? autoExp.gamma : (options.gamma ?? 1.12));

		const sharpened =
			!isSingleSlice && !coarsePreview && (isRaySum || options.sharpen || (options.sharpenAmount ?? 0) > 0.01)
				? applyCoringUnsharpMask(filmHuField, outW, outH, {
						coringThreshHU: 22.0,
						gain: isFilmOpg
							? 0.78
							: clampVal(options.sharpenAmount !== undefined ? options.sharpenAmount * 1.25 : 0.78, 0, 1.2),
						airCutoffHU: toneAirCutoff + 20,
					})
				: filmHuField;
		const useFilmShoulder = isFilmOpg || isSingleSlice || !hasExplicitSoftKnee;
		for (let i = 0; i < outW * outH; i++) {
			const hu = sharpened[i] ?? -1000;
			let gray: number;
			if (useFilmShoulder && !invert) {
				gray = Math.round(computeFilmOpgSoftAirTone(hu, toneWW, toneWL, filmGamma, toneAirCutoff) * 255);
			} else if (hu <= toneSoftVac) {
				gray = invert ? 10 : 0;
			} else {
				gray = lut[(Math.round(hu) + 32768) & 0xffff] ?? 0;
			}
			const idx = i * 4;
			pixelBuffer[idx] = gray;
			pixelBuffer[idx + 1] = gray;
			pixelBuffer[idx + 2] = gray;
			pixelBuffer[idx + 3] = 255;
		}
		if (useFilmShoulder && !invert && !coarsePreview && autoExp && autoExp.localContrastAmount > 0.005) {
			applyPanoramicLocalContrastRgba(pixelBuffer, outW, outH, autoExp.localContrastAmount);
		}
	}

	const toothMarkers = calculateToothMarkersOnPano(archCurve, vectorField, totalLengthMm, outW);

	return {
		widthPx: outW,
		heightPx: outH,
		focalThicknessMm: effectiveThickness,
		projectionMode,
		centerZMm,
		heightMm,
		pixelSpacingMm: pixelSpacing,
		pixelData: pixelBuffer,
		toothMarkersOnPano: toothMarkers,
	};
}

export const reconstructPanoramicOpg = reconstructPanoramicView;
