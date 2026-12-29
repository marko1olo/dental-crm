/**
 * DENTE CRM — CBCT Panoramic WebGL2 Hardware Reconstruction Engine
 * Hardware GPU-accelerated panoramic swept volume projection (< 1ms per frame).
 * Standards: DICOM Part 3, WebGL 2.0, OpenGL ES 3.0
 * Decomposed from cbctPanoramicReconstructionMath.ts per Mandate 8b.
 */

import type { CbctVoxelVolume } from "./cbctMprMath";
import {
	type PanoramicReconstructionOptions,
	type PanoramicReconstructionResult,
} from "./cbctPanoramicReconstructionMath";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	type DentalArchCurve,
	calculateArchTangentsAndNormals,
} from "./cbctArchSplineMath";
import {
	CBCT_PANORAMIC_CURVED_VERTEX_SHADER,
	CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER,
	CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER_R16F,
	CBCT_PANORAMIC_VERTEX_SHADER,
	CBCT_PANORAMIC_FRAGMENT_SHADER,
	CBCT_PANORAMIC_FRAGMENT_SHADER_R16F,
} from "./mpr/webgl/cbctMprShaders";
import {
	detectR16fLinearSupport,
	downsampleVolumePyramidal,
	invalidateR16fProbeCache,
	uploadInt16VolumeAsR16fSlicewise,
	uploadInt16VolumeAsR16i,
	type CbctVolumeTextureFormat,
} from "./mpr/webgl/cbctR16fSupport";
import {
	applyPanoramicLocalContrastRgba,
	computeAutoExposureForPanoramicHu,
	probePanoramicHuField,
	type PanoramicAutoExposureMode,
} from "./cbctPanoramicAutoExposure";
import {
	calculateToothMarkersOnPano,
	resolveContinuousColumnNormal,
	resolveOcclusalCenterZ,
	resolvePanoramicOutputDimensions,
	resolvePanoramicVerticalCoverage,
} from "./cbctPanoramicGeometry";

export {
	CBCT_PANORAMIC_CURVED_VERTEX_SHADER,
	CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER,
	CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER_R16F,
	CBCT_PANORAMIC_VERTEX_SHADER,
	CBCT_PANORAMIC_FRAGMENT_SHADER,
	CBCT_PANORAMIC_FRAGMENT_SHADER_R16F,
};

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
	const shader = gl.createShader(type);
	if (!shader) return null;
	gl.shaderSource(shader, source);
	gl.compileShader(shader);
	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
		gl.deleteShader(shader);
		return null;
	}
	return shader;
}

function createProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram | null {
	const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
	if (!vs) return null;
	const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
	if (!fs) {
		gl.deleteShader(vs);
		return null;
	}
	const prog = gl.createProgram();
	if (!prog) {
		gl.deleteShader(vs);
		gl.deleteShader(fs);
		return null;
	}
	gl.attachShader(prog, vs);
	gl.attachShader(prog, fs);
	gl.linkProgram(prog);
	gl.deleteShader(vs);
	gl.deleteShader(fs);
	if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
		gl.deleteProgram(prog);
		return null;
	}
	return prog;
}

export class WebGl2PanoramicEngine {
	readonly gl: WebGL2RenderingContext;
	readonly canvas: HTMLCanvasElement;
	private program: WebGLProgram | null = null;
	private vao: WebGLVertexArrayObject | null = null;
	private volumeTexture: WebGLTexture | null = null;
	private volumeDataRef: Int16Array | null = null;
	private volumeIdRef: string | null = null;
	private volumeWasPreviewRef: boolean | null = null;
	private splineTexture: WebGLTexture | null = null;
	private splineWidth: number = 0;
	private splineBuffer: Float32Array | null = null;
	private probeColPtX: Float64Array | null = null;
	private probeColPtY: Float64Array | null = null;
	private probeColNormX: Float64Array | null = null;
	private probeColNormY: Float64Array | null = null;
	private readPixelsScratch: Uint8Array | null = null;
	private readPixelsClampedView: Uint8ClampedArray | null = null;
	private uploadDim: { width: number; height: number; depth: number; factor: number } | null = null;
	private textureFormat: CbctVolumeTextureFormat = "R16I";
	private uniforms: {
		volumeDim: WebGLUniformLocation | null;
		originMm: WebGLUniformLocation | null;
		invSpacingMm: WebGLUniformLocation | null;
		zTopMm: WebGLUniformLocation | null;
		zBottomMm: WebGLUniformLocation | null;
		focalRadiusMm: WebGLUniformLocation | null;
		outWidth: WebGLUniformLocation | null;
		numSlabSamples: WebGLUniformLocation | null;
		projectionMode: WebGLUniformLocation | null;
		flipY: WebGLUniformLocation | null;
		windowWidth: WebGLUniformLocation | null;
		windowLevel: WebGLUniformLocation | null;
		invert: WebGLUniformLocation | null;
		volume: WebGLUniformLocation | null;
		archSplineTexture: WebGLUniformLocation | null;
		trilinear: WebGLUniformLocation | null;
		archPolyCoeffs: WebGLUniformLocation | null;
		useAnalyticalPoly: WebGLUniformLocation | null;
		anteriorTroughRatio: WebGLUniformLocation | null;
		sharpenAmount: WebGLUniformLocation | null;
		gamma: WebGLUniformLocation | null;
		useSoftKnee: WebGLUniformLocation | null;
		softKneeCeiling: WebGLUniformLocation | null;
		airCutoffHU: WebGLUniformLocation | null;
		useTilt: WebGLUniformLocation | null;
		tiltParams: WebGLUniformLocation | null;
		variableTrough: WebGLUniformLocation | null;
		huCal: WebGLUniformLocation | null;
	} | null = null;

	constructor(gl: WebGL2RenderingContext) {
		this.gl = gl;
		this.canvas = gl.canvas as HTMLCanvasElement;
		this.init();
	}

	private init(forcedFormat?: CbctVolumeTextureFormat): boolean {
		const gl = this.gl;
		const targetFormat: CbctVolumeTextureFormat = forcedFormat ?? (detectR16fLinearSupport(gl) ? "R16F" : "R16I");
		const fsSource = targetFormat === "R16F" ? CBCT_PANORAMIC_FRAGMENT_SHADER_R16F : CBCT_PANORAMIC_FRAGMENT_SHADER;
		const prog = createProgram(gl, CBCT_PANORAMIC_VERTEX_SHADER, fsSource);
		if (!prog) return false;
		if (this.program) {
			gl.deleteProgram(this.program);
		}
		this.program = prog;
		this.textureFormat = targetFormat;

		if (!this.vao) {
			const vao = gl.createVertexArray();
			if (!vao) {
				gl.deleteProgram(prog);
				this.program = null;
				return false;
			}
			this.vao = vao;
		}

		this.uniforms = {
			volumeDim: gl.getUniformLocation(prog, "u_volumeDim"),
			originMm: gl.getUniformLocation(prog, "u_originMm"),
			invSpacingMm: gl.getUniformLocation(prog, "u_invSpacingMm"),
			zTopMm: gl.getUniformLocation(prog, "u_zTopMm"),
			zBottomMm: gl.getUniformLocation(prog, "u_zBottomMm"),
			focalRadiusMm: gl.getUniformLocation(prog, "u_focalRadiusMm"),
			outWidth: gl.getUniformLocation(prog, "u_outWidth"),
			numSlabSamples: gl.getUniformLocation(prog, "u_numSlabSamples"),
			projectionMode: gl.getUniformLocation(prog, "u_projectionMode"),
			flipY: gl.getUniformLocation(prog, "u_flipY"),
			windowWidth: gl.getUniformLocation(prog, "u_windowWidth"),
			windowLevel: gl.getUniformLocation(prog, "u_windowLevel"),
			invert: gl.getUniformLocation(prog, "u_invert"),
			volume: gl.getUniformLocation(prog, "u_volume"),
			archSplineTexture: gl.getUniformLocation(prog, "u_archSplineTexture"),
			trilinear: gl.getUniformLocation(prog, "u_trilinear"),
			archPolyCoeffs: gl.getUniformLocation(prog, "u_archPolyCoeffs"),
			useAnalyticalPoly: gl.getUniformLocation(prog, "u_useAnalyticalPoly"),
			anteriorTroughRatio: gl.getUniformLocation(prog, "u_anteriorTroughRatio"),
			sharpenAmount: gl.getUniformLocation(prog, "u_sharpenAmount"),
			gamma: gl.getUniformLocation(prog, "u_gamma"),
			useSoftKnee: gl.getUniformLocation(prog, "u_useSoftKnee"),
			softKneeCeiling: gl.getUniformLocation(prog, "u_softKneeCeiling"),
			airCutoffHU: gl.getUniformLocation(prog, "u_airCutoffHU"),
			useTilt: gl.getUniformLocation(prog, "u_useTilt"),
			tiltParams: gl.getUniformLocation(prog, "u_tiltParams"),
			variableTrough: gl.getUniformLocation(prog, "u_variableTrough"),
			huCal: gl.getUniformLocation(prog, "u_huCal"),
		};
		return true;
	}

	reconstruct(
		volume: CbctVoxelVolume,
		archCurve: DentalArchCurve,
		options: PanoramicReconstructionOptions = {},
	): PanoramicReconstructionResult | null {
		const gl = this.gl;
		if (typeof gl.isContextLost === "function" && gl.isContextLost()) return null;
		if (!volume || !volume.data || volume.isDisposed) return null;
		if (!this.program || !this.vao || !this.uniforms) {
			if (!this.init()) return null;
		}
		const uniforms = this.uniforms;
		if (!this.program || !this.vao || !uniforms) return null;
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
		// Isometric CPR resolution: 1 mm along arc = 1 mm along Z (floor matches CPU engine: 100 px)
		const pixelSpacing = volume?.spacingMm?.x || 0.25;
		const { widthPx: outW, heightPx: outH } = resolvePanoramicOutputDimensions({
			arcLengthMm: archCurve.totalArcLengthMm,
			heightMm,
			pixelSpacingMm: pixelSpacing,
			widthPx,
			heightPx,
		});

		const preferredCenterZ = resolveOcclusalCenterZ(volume, archCurve, userCenterZMm);
		const isClinicalRadiograph =
			projectionMode === "film_opg" ||
			projectionMode === "film" ||
			projectionMode === "ray_sum" ||
			projectionMode === "raysum" ||
			projectionMode === "blend";
		const clampedCoverage = resolvePanoramicVerticalCoverage(volume, {
			minHeightMm: 55.0,
			preferredCenterZMm: preferredCenterZ,
			heightMm,
			clampCenterToVolume: userCenterZMm === undefined && isClinicalRadiograph,
		});
		const shouldClampZ = userCenterZMm === undefined && isClinicalRadiograph && clampedCoverage.physicalHeightMm >= 55.0;
		const centerZMm = shouldClampZ ? clampedCoverage.centerZMm : preferredCenterZ;
		const splinePoints = archCurve.splinePointsMm;
		const vectorField = calculateArchTangentsAndNormals(splinePoints);
		const nNodes = vectorField.length;
		const totalLengthMm = archCurve.totalArcLengthMm || 100;

		// Adaptive slab sampling
		const focalRadiusMm = effectiveThickness / 2.0;
		const maxTroughThicknessMm = options.enableVariableTrough
			? Math.max(effectiveThickness, options.variableTroughOptions?.molarThicknessMm ?? 20.0)
			: effectiveThickness;
		const sampleStepMm = options.sampleStepMm ?? (coarsePreview ? 0.8 : 0.4);
		const slabSamples = Math.max(2, Math.round((maxTroughThicknessMm / 2.0) / sampleStepMm));
		const numSlab = 2 * slabSamples + 1;

		// Precompute spline 2D positions, normal vectors, and tangent vectors for 2-row texture (outW x 2)
		const denomW = Math.max(1, outW - 1);
		const requiredSplineLen = outW * 8;
		if (!this.splineBuffer || this.splineBuffer.length < requiredSplineLen) {
			this.splineBuffer = new Float32Array(requiredSplineLen);
		}
		const splineBuf = this.splineBuffer;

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
			const n1 = vectorField[currNode + 1] || n0;
			const d0 = n0.distanceAlongArchMm;
			const d1 = n1.distanceAlongArchMm;
			const segLen = d1 - d0;
			const frac = segLen > 0.0001 ? Math.max(0, Math.min(1, (targetDistMm - d0) / segLen)) : 0;

			const ptX = n0.point.x + (n1.point.x - n0.point.x) * frac;
			const ptY = n0.point.y + (n1.point.y - n0.point.y) * frac;
			pivotSumX += ptX;
			pivotSumY += ptY;
			const rawNormX = n0.normal.x + (n1.normal.x - n0.normal.x) * frac;
			const rawNormY = n0.normal.y + (n1.normal.y - n0.normal.y) * frac;
			const prevNx = col > 0 ? (splineBuf[(col - 1) * 4 + 2] ?? null) : null;
			const prevNy = col > 0 ? (splineBuf[(col - 1) * 4 + 3] ?? null) : null;
			const contNorm = resolveContinuousColumnNormal(rawNormX, rawNormY, prevNx, prevNy);

			const rawTanX = n0.tangent.x + (n1.tangent.x - n0.tangent.x) * frac;
			const rawTanY = n0.tangent.y + (n1.tangent.y - n0.tangent.y) * frac;
			const tanLen = Math.hypot(rawTanX, rawTanY) || 1.0;

			const curv = (n0.curvature ?? 0.0) + ((n1.curvature ?? 0.0) - (n0.curvature ?? 0.0)) * frac;

			// Row 0: Point + Normal (RGBA32F)
			const idx0 = col * 4;
			splineBuf[idx0 + 0] = ptX;
			splineBuf[idx0 + 1] = ptY;
			splineBuf[idx0 + 2] = contNorm.nx;
			splineBuf[idx0 + 3] = contNorm.ny;

			// Row 1: Tangent + Curvature + ArcDistance (RGBA32F)
			const idx1 = (outW + col) * 4;
			splineBuf[idx1 + 0] = rawTanX / tanLen;
			splineBuf[idx1 + 1] = rawTanY / tanLen;
			splineBuf[idx1 + 2] = curv;
			splineBuf[idx1 + 3] = targetDistMm;
		}

		// Upload or reuse 3D volume texture with gl.MAX_3D_TEXTURE_SIZE protection
		const dim = volume.dimensions;
		if (!volume.data) return null;
		if (
			!this.volumeTexture ||
			this.volumeDataRef !== volume.data ||
			this.volumeIdRef !== volume.id ||
			this.volumeWasPreviewRef !== Boolean(volume.isProgressivePreview)
		) {
			if (this.volumeTexture) {
				gl.deleteTexture(this.volumeTexture);
			}
			const tex = gl.createTexture();
			if (!tex) return null;
			gl.bindTexture(gl.TEXTURE_3D, tex);
			gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

			const max3D = gl.getParameter(gl.MAX_3D_TEXTURE_SIZE) || 512;
			const maxDim = Math.max(dim.width, Math.max(dim.height, dim.depth));
			let uploadData: Int16Array = volume.data;
			let uploadW = dim.width;
			let uploadH = dim.height;
			let uploadD = dim.depth;
			let factor = 1;

			if (maxDim > max3D) {
				factor = Math.ceil(maxDim / max3D);
				const downsampled = downsampleVolumePyramidal(volume.data, dim, factor);
				uploadData = downsampled.data;
				uploadW = downsampled.width;
				uploadH = downsampled.height;
				uploadD = downsampled.depth;
			}

			gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
			gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
			gl.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, 0);
			gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
			gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
			gl.pixelStorei(gl.UNPACK_SKIP_IMAGES, 0);

			let uploadedFormat: CbctVolumeTextureFormat = "R16I";
			try {
				if (this.textureFormat === "R16F" && uploadInt16VolumeAsR16fSlicewise(gl, uploadW, uploadH, uploadD, uploadData)) {
					uploadedFormat = "R16F";
				} else {
					uploadInt16VolumeAsR16i(gl, uploadW, uploadH, uploadD, uploadData);
					uploadedFormat = "R16I";
				}
			} catch (err) {
				if (this.textureFormat === "R16F") {
					clientLogger.warn("[cbctPanoramicWebGlEngine] R16F upload failed, falling back to R16I", err, {
						module: "cbctPanoramicWebGlEngine",
					});
					try {
						uploadInt16VolumeAsR16i(gl, uploadW, uploadH, uploadD, uploadData);
						uploadedFormat = "R16I";
					} catch (fallbackErr) {
						clientLogger.warn("[cbctPanoramicWebGlEngine] R16I fallback upload failed, releasing texture", fallbackErr, {
							module: "cbctPanoramicWebGlEngine",
						});
						gl.deleteTexture(tex);
						this.volumeTexture = null;
						this.volumeDataRef = null;
						this.volumeIdRef = null;
						this.volumeWasPreviewRef = null;
						this.uploadDim = null;
						return null;
					}
				} else {
					clientLogger.warn("[cbctPanoramicWebGlEngine] texImage3D failed, releasing texture", err, {
						module: "cbctPanoramicWebGlEngine",
					});
					gl.deleteTexture(tex);
					this.volumeTexture = null;
					this.volumeDataRef = null;
					this.volumeIdRef = null;
					this.volumeWasPreviewRef = null;
					this.uploadDim = null;
					return null;
				}
			}
			if (uploadedFormat !== this.textureFormat) {
				if (!this.init(uploadedFormat)) {
					gl.deleteTexture(tex);
					return null;
				}
			}
			this.volumeTexture = tex;
			this.volumeDataRef = volume.data;
			this.volumeIdRef = volume.id;
			this.volumeWasPreviewRef = Boolean(volume.isProgressivePreview);
			this.uploadDim = { width: uploadW, height: uploadH, depth: uploadD, factor };
		}

		// Upload or update 2D spline texture (outW x 2)
		if (!this.splineTexture || this.splineWidth !== outW) {
			if (this.splineTexture) gl.deleteTexture(this.splineTexture);
			const sTex = gl.createTexture();
			if (!sTex) return null;
			gl.bindTexture(gl.TEXTURE_2D, sTex);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
			gl.texImage2D(
				gl.TEXTURE_2D,
				0,
				gl.RGBA32F,
				outW,
				2,
				0,
				gl.RGBA,
				gl.FLOAT,
				splineBuf.subarray(0, requiredSplineLen),
			);
			this.splineTexture = sTex;
			this.splineWidth = outW;
		} else {
			gl.bindTexture(gl.TEXTURE_2D, this.splineTexture);
			gl.texSubImage2D(
				gl.TEXTURE_2D,
				0,
				0,
				0,
				outW,
				2,
				gl.RGBA,
				gl.FLOAT,
				splineBuf.subarray(0, requiredSplineLen),
			);
		}

		// Resize offscreen canvas
		if (this.canvas.width !== outW || this.canvas.height !== outH) {
			this.canvas.width = outW;
			this.canvas.height = outH;
		}

		gl.viewport(0, 0, outW, outH);
		gl.useProgram(this.program);
		gl.bindVertexArray(this.vao);

		// Bind textures
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_3D, this.volumeTexture);
		gl.uniform1i(uniforms.volume, 0);

		gl.activeTexture(gl.TEXTURE1);
		gl.bindTexture(gl.TEXTURE_2D, this.splineTexture);
		gl.uniform1i(uniforms.archSplineTexture, 1);

		// Set uniforms
		const curUpload = this.uploadDim ?? {
			width: volume.dimensions.width,
			height: volume.dimensions.height,
			depth: volume.dimensions.depth,
			factor: 1,
		};
		gl.uniform3f(uniforms.volumeDim, curUpload.width, curUpload.height, curUpload.depth);
		gl.uniform3f(
			uniforms.originMm,
			volume.originMm?.x ?? 0.0,
			volume.originMm?.y ?? 0.0,
			volume.originMm?.z ?? 0.0,
		);
		const effSpX = Math.max(0.001, (volume.spacingMm?.x || 0.2) * curUpload.factor);
		const effSpY = Math.max(0.001, (volume.spacingMm?.y || 0.2) * curUpload.factor);
		const effSpZ = Math.max(0.001, (volume.spacingMm?.z || 0.2) * curUpload.factor);
		gl.uniform3f(
			uniforms.invSpacingMm,
			1.0 / effSpX,
			1.0 / effSpY,
			1.0 / effSpZ,
		);

		const zTopMm = centerZMm + heightMm / 2.0;
		const zBottomMm = centerZMm - heightMm / 2.0;
		gl.uniform1f(uniforms.zTopMm, zTopMm);
		gl.uniform1f(uniforms.zBottomMm, zBottomMm);
		gl.uniform1f(uniforms.focalRadiusMm, focalRadiusMm);
		gl.uniform1f(uniforms.outWidth, outW);
		gl.uniform1i(uniforms.numSlabSamples, numSlab);

		const effAirCutoff = options.airCutoffHU ?? (typeof options.softKnee === "object" && typeof options.softKnee?.airCutoffHU === "number" ? options.softKnee.airCutoffHU : -500.0);
		const effUseSoftKnee = options.useSoftKnee !== undefined
			? options.useSoftKnee
			: (typeof options.softKnee === "object" ? Boolean(options.softKnee.enabled ?? false) : Boolean(options.softKnee));
		const effAnteriorRatio = options.anteriorTroughRatio !== undefined
			? Math.max(0.1, Math.min(1.0, options.anteriorTroughRatio))
			: 0.72;

		let modeInt = 0;
		if (projectionMode === "ray_sum" || projectionMode === "raysum" || projectionMode === "blend") modeInt = 1;
		else if (projectionMode === "minip") modeInt = 2;
		else if (projectionMode === "average") modeInt = 3;
		else if (projectionMode === "film_opg" || projectionMode === "film") modeInt = 4;
		else if (projectionMode === "slice" || projectionMode === "single") modeInt = 5;

		let autoExp: ReturnType<typeof computeAutoExposureForPanoramicHu> = null;
		if (
			(modeInt === 1 || modeInt === 4 || modeInt === 5) &&
			options.autoExposure !== false &&
			!invert &&
			!effUseSoftKnee
		) {
			const autoMode: PanoramicAutoExposureMode = modeInt === 5 ? "slice" : modeInt === 4 ? "film_opg" : "ray_sum";
			let colPtX = this.probeColPtX;
			let colPtY = this.probeColPtY;
			let colNormX = this.probeColNormX;
			let colNormY = this.probeColNormY;
			if (
				!colPtX || colPtX.length < outW ||
				!colPtY || colPtY.length < outW ||
				!colNormX || colNormX.length < outW ||
				!colNormY || colNormY.length < outW
			) {
				colPtX = new Float64Array(outW);
				colPtY = new Float64Array(outW);
				colNormX = new Float64Array(outW);
				colNormY = new Float64Array(outW);
				this.probeColPtX = colPtX;
				this.probeColPtY = colPtY;
				this.probeColNormX = colNormX;
				this.probeColNormY = colNormY;
			}
			for (let col = 0; col < outW; col++) {
				const idx0 = col * 4;
				colPtX[col] = splineBuf[idx0 + 0] ?? 0;
				colPtY[col] = splineBuf[idx0 + 1] ?? 0;
				colNormX[col] = splineBuf[idx0 + 2] ?? 0;
				colNormY[col] = splineBuf[idx0 + 3] ?? 0;
			}
			const probe = probePanoramicHuField(
				volume,
				colPtX,
				colPtY,
				colNormX,
				colNormY,
				outW,
				outH,
				zTopMm,
				zBottomMm,
				focalRadiusMm,
				autoMode,
				effAirCutoff,
				effAnteriorRatio,
			);
			autoExp = computeAutoExposureForPanoramicHu(probe.field, probe.count, {
				mode: autoMode,
				baseAirCutoffHU: effAirCutoff,
				localContrastOverride: options.localContrastAmount,
				gammaOverride: options.gamma,
			});
		}

		gl.uniform1i(uniforms.projectionMode, modeInt);

		gl.uniform1i(uniforms.flipY, 0); // readPixels alignment: row 0 is zTopMm

		const effectiveWW = autoExp
			? autoExp.windowWidth
			: (windowWidth ?? (volume.defaultWindowWidth && volume.defaultWindowWidth >= 1000 ? volume.defaultWindowWidth : 4025));
		const effectiveWL = autoExp
			? autoExp.windowLevel
			: (windowLevel ?? (volume.defaultWindowLevel && volume.defaultWindowLevel >= -200 && volume.defaultWindowLevel <= 2500 ? volume.defaultWindowLevel : 525));
		gl.uniform1f(uniforms.windowWidth, effectiveWW);
		gl.uniform1f(uniforms.windowLevel, effectiveWL);
		gl.uniform1i(uniforms.invert, invert ? 1 : 0);

		gl.uniform1i(
			uniforms.trilinear,
			options.trilinear !== undefined ? (options.trilinear ? 1 : 0) : coarsePreview ? 0 : 1,
		);
		gl.uniform1i(uniforms.useAnalyticalPoly, options.useAnalyticalPoly ? 1 : 0);
		const poly = options.archPolyCoeffs ?? [0.035, 0.0, -56.5, 0.0];
		gl.uniform4f(uniforms.archPolyCoeffs, poly[0], poly[1], poly[2], poly[3]);
		gl.uniform1f(uniforms.anteriorTroughRatio, effAnteriorRatio);

		const effSharpen = options.sharpenAmount ?? (modeInt === 5 ? 0.0 : options.sharpen || modeInt === 4 || modeInt === 1 ? 0.82 : 0.0);
		if (uniforms.sharpenAmount) {
			gl.uniform1f(uniforms.sharpenAmount, effSharpen);
		}

		const effGamma = autoExp ? autoExp.gamma : (options.gamma ?? (modeInt === 1 || modeInt === 4 || modeInt === 5 ? 1.12 : 1.50));
		if (uniforms.gamma) {
			gl.uniform1f(uniforms.gamma, effGamma);
		}

		if (uniforms.useSoftKnee) {
			gl.uniform1i(uniforms.useSoftKnee, effUseSoftKnee ? 1 : 0);
		}

		const effCeiling = options.softKneeCeiling ?? (typeof options.softKnee === "object" && typeof options.softKnee?.peakEnamel === "number" ? options.softKnee.peakEnamel : 215.0);
		if (uniforms.softKneeCeiling) {
			gl.uniform1f(uniforms.softKneeCeiling, effCeiling);
		}

		const finalAirCutoff = autoExp ? autoExp.airCutoffHU : effAirCutoff;
		if (uniforms.airCutoffHU) {
			gl.uniform1f(uniforms.airCutoffHU, finalAirCutoff);
		}

		const tilt = archCurve.occlusalPlaneTilt;
		const useTilt =
			options.compensateTilt !== false &&
			Boolean(
				tilt &&
					tilt.isCorrected &&
					Number.isFinite(tilt.slopeXMmPerMm) &&
					Number.isFinite(tilt.slopeYMmPerMm),
			);
		if (uniforms.useTilt) {
			gl.uniform1i(uniforms.useTilt, useTilt ? 1 : 0);
		}
		if (uniforms.tiltParams) {
			const pivotX = outW > 0 ? pivotSumX / outW : 0;
			const pivotY = outW > 0 ? pivotSumY / outW : 0;
			gl.uniform4f(
				uniforms.tiltParams,
				useTilt && tilt ? tilt.slopeXMmPerMm : 0,
				useTilt && tilt ? tilt.slopeYMmPerMm : 0,
				pivotX,
				pivotY,
			);
		}
		if (uniforms.variableTrough) {
			if (options.enableVariableTrough) {
				const vt = options.variableTroughOptions;
				gl.uniform4f(
					uniforms.variableTrough,
					1.0,
					(vt?.anteriorThicknessMm ?? 9.0) * 0.5,
					(vt?.premolarThicknessMm ?? 13.0) * 0.5,
					(vt?.molarThicknessMm ?? 20.0) * 0.5,
				);
			} else {
				gl.uniform4f(uniforms.variableTrough, 0.0, 0.0, 0.0, 0.0);
			}
		}
		if (uniforms.huCal) {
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
			gl.uniform2f(uniforms.huCal, huGain, huOffset);
		}

		// Draw quad
		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

		// Read back pixel data: reuse caller outputBuffer, or reusable scratch during coarse arch drag
		// (full-res frames without outputBuffer keep independent buffers so multi-layer callers never alias).
		const requiredBytes = outW * outH * 4;
		let u8: Uint8Array;
		let pixelData: Uint8ClampedArray;
		if (options.outputBuffer && options.outputBuffer.length >= requiredBytes) {
			u8 = new Uint8Array(options.outputBuffer.buffer, options.outputBuffer.byteOffset, requiredBytes);
			pixelData =
				options.outputBuffer.length === requiredBytes
					? options.outputBuffer
					: options.outputBuffer.subarray(0, requiredBytes);
		} else if (coarsePreview) {
			const scratch = this.acquireReadPixelsScratch(requiredBytes);
			u8 = scratch.u8;
			pixelData = scratch.clamped;
		} else {
			u8 = new Uint8Array(requiredBytes);
			pixelData = new Uint8ClampedArray(u8.buffer);
		}
		gl.readPixels(0, 0, outW, outH, gl.RGBA, gl.UNSIGNED_BYTE, u8);

		if (autoExp && !coarsePreview && !invert && !effUseSoftKnee && autoExp.localContrastAmount > 0.005) {
			applyPanoramicLocalContrastRgba(pixelData, outW, outH, autoExp.localContrastAmount);
		}

		// Calculate tooth markers on panorama
		const toothMarkersOnPano = calculateToothMarkersOnPano(archCurve, vectorField, totalLengthMm, outW);

		return {
			widthPx: outW,
			heightPx: outH,
			focalThicknessMm: effectiveThickness,
			projectionMode,
			centerZMm,
			heightMm,
			pixelSpacingMm: pixelSpacing,
			pixelData,
			toothMarkersOnPano,
		};
	}

	private acquireReadPixelsScratch(byteLength: number): {
		readonly u8: Uint8Array;
		readonly clamped: Uint8ClampedArray;
	} {
		if (!this.readPixelsScratch || this.readPixelsScratch.length < byteLength) {
			this.readPixelsScratch = new Uint8Array(byteLength);
			this.readPixelsClampedView = new Uint8ClampedArray(this.readPixelsScratch.buffer);
		}
		const baseClamped = this.readPixelsClampedView ?? new Uint8ClampedArray(this.readPixelsScratch.buffer);
		this.readPixelsClampedView = baseClamped;
		return {
			u8:
				this.readPixelsScratch.length === byteLength
					? this.readPixelsScratch
					: this.readPixelsScratch.subarray(0, byteLength),
			clamped:
				baseClamped.length === byteLength
					? baseClamped
					: baseClamped.subarray(0, byteLength),
		};
	}

	releaseScratchBuffers(): void {
		this.splineBuffer = null;
		this.probeColPtX = null;
		this.probeColPtY = null;
		this.probeColNormX = null;
		this.probeColNormY = null;
		this.readPixelsScratch = null;
		this.readPixelsClampedView = null;
	}

	dispose(): void {
		const gl = this.gl;
		invalidateR16fProbeCache(gl);
		const isLost = typeof gl.isContextLost === "function" && gl.isContextLost();
		if (!isLost) {
			if (this.volumeTexture) {
				gl.deleteTexture(this.volumeTexture);
			}
			if (this.splineTexture) {
				gl.deleteTexture(this.splineTexture);
			}
			if (this.program) {
				gl.deleteProgram(this.program);
			}
			if (this.vao) {
				gl.deleteVertexArray(this.vao);
			}
		}
		this.volumeTexture = null;
		this.splineTexture = null;
		this.program = null;
		this.vao = null;
		this.volumeDataRef = null;
		this.volumeIdRef = null;
		this.volumeWasPreviewRef = null;
		this.uploadDim = null;
		this.textureFormat = "R16I";
		this.releaseScratchBuffers();
		if (this.canvas) {
			this.canvas.width = 0;
			this.canvas.height = 0;
		}
		if (!isLost && typeof gl.getExtension === "function") {
			const loseExt = gl.getExtension("WEBGL_lose_context");
			if (loseExt && typeof loseExt.loseContext === "function") {
				loseExt.loseContext();
			}
		}
	}
}

let globalWebGl2Engine: WebGl2PanoramicEngine | null = null;

/**
 * Disposes the shared panoramic WebGL2 engine, releasing its 3D volume texture,
 * `volumeDataRef` (preventing 200+ MB Int16Array retention), spline buffer, and GL context.
 */
export function disposeGlobalWebGl2PanoramicEngine(): boolean {
	if (!globalWebGl2Engine) return false;
	const engine = globalWebGl2Engine;
	globalWebGl2Engine = null;
	engine.dispose();
	return true;
}

export function getGlobalWebGl2PanoramicEngine(): WebGl2PanoramicEngine | null {
	if (globalWebGl2Engine) return globalWebGl2Engine;
	if (typeof document === "undefined") return null;

	try {
		const canvas = document.createElement("canvas");
		const gl = canvas.getContext("webgl2", {
			alpha: false,
			antialias: false,
			depth: false,
			stencil: false,
			preserveDrawingBuffer: false,
			powerPreference: "high-performance",
		});
		if (!gl) return null;
		globalWebGl2Engine = new WebGl2PanoramicEngine(gl);
		canvas.addEventListener("webglcontextlost", (e) => {
			e.preventDefault();
			if (globalWebGl2Engine) {
				globalWebGl2Engine.dispose();
				globalWebGl2Engine = null;
			}
		});
		canvas.addEventListener("webglcontextrestored", () => {
			if (globalWebGl2Engine) {
				globalWebGl2Engine.dispose();
				globalWebGl2Engine = null;
			}
		});
		return globalWebGl2Engine;
	} catch (err) {
		clientLogger.debug("[cbctPanoramicWebGlEngine] WebGL2 init unavailable", err, {
			module: "cbctPanoramicWebGlEngine",
		});
		return null;
	}
}

/**
 * Reconstructs a full panoramic radiograph (OPG) using hardware GPU WebGL2 acceleration.
 * Falls back to null if WebGL2 is not available.
 */
export function reconstructPanoramicViewWebGl2(
	volume: CbctVoxelVolume,
	archCurve: DentalArchCurve,
	options: PanoramicReconstructionOptions = {},
): PanoramicReconstructionResult | null {
	const engine = getGlobalWebGl2PanoramicEngine();
	if (!engine) return null;
	try {
		return engine.reconstruct(volume, archCurve, options);
	} catch (err) {
		clientLogger.warn("[cbctPanoramicWebGlEngine] WebGL2 panoramic reconstruction fallback to CPU", err, {
			module: "cbctPanoramicWebGlEngine",
		});
		return null;
	}
}
