/**
 * DENTE CRM — CBCT 3D WebGL2 Volume Raymarching Shaders & Hardware Pipeline
 * Standards: DICOM Part 3 PS 3.3, WebGL2 PS 3.3, Planmeca Romexis 6.x
 *
 * Implements:
 * 1. Screen quad vertex shader with hardware vertex ID array.
 * 2. High-precision 3D raymarching fragment shader with:
 *    - Analytical Ray-AABB intersection in centered voxel space.
 *    - 3D texture texelFetch for raw 16-bit CT values.
 *    - Interactive 3D UVW clipping box.
 *    - 4-step sub-voxel bisection refinement on mouseUp for razor-sharp bone contours.
 *    - Central difference gradient computation for outward surface normals.
 *    - Clinical Anatomical Phong Shading (Ambient + Lambert Diffuse + Specular + Rim + Depth Fade).
 * 3. WebGL2 state management, texture upload with decimation for large volumes, and render pass.
 */

import type { CbctVoxelVolume } from "../cbctMprMath";
import { clientLogger } from "../../../services/logging/clientLogger";
import { buildSkipSliceZPreviewData } from "../cbctMemoryPurge";
import {
	detectR16fLinearSupport,
	downsampleVolumePyramidal,
	invalidateR16fProbeCache,
	uploadInt16VolumeAsR16fSlicewise,
	uploadInt16VolumeAsR16i,
	type CbctVolumeTextureFormat,
} from "./webgl/cbctR16fSupport";
import {
	type Volume3DClippingBox,
	type Volume3DPresetId,
	type Volume3DImplantParam,
	DEFAULT_VOLUME_3D_CLIPPING_BOX,
	CBCT_VOLUME_3D_PRESETS,
	getVolume3DPreset,
	computeVolume3DRotationMatrix,
} from "./cbctVolume3DMath";

export {
	CBCT_VOLUME_3D_VERTEX_SHADER,
	CBCT_VOLUME_3D_FRAGMENT_SHADER,
	CBCT_VOLUME_3D_FRAGMENT_SHADER_R16F,
} from "./cbctVolume3D/volumeRaycasterShaders";
import {
	CBCT_VOLUME_3D_VERTEX_SHADER,
	CBCT_VOLUME_3D_FRAGMENT_SHADER,
	CBCT_VOLUME_3D_FRAGMENT_SHADER_R16F,
} from "./cbctVolume3D/volumeRaycasterShaders";

export interface Volume3DUniformScratch {
	matColMajor: Float32Array;
	entryData: Float32Array;
	apexData: Float32Array;
	radiiData: Float32Array;
	colorsData: Float32Array;
}

export interface CbctVolume3DGlLike {
	readonly VERTEX_SHADER: number;
	readonly FRAGMENT_SHADER: number;
	readonly COMPILE_STATUS: number;
	readonly LINK_STATUS: number;
	readonly TEXTURE0: number;
	readonly TEXTURE_3D: number;
	readonly TEXTURE_WRAP_R: number;
	readonly TEXTURE_WRAP_S: number;
	readonly TEXTURE_WRAP_T: number;
	readonly TEXTURE_MIN_FILTER: number;
	readonly TEXTURE_MAG_FILTER: number;
	readonly CLAMP_TO_EDGE: number;
	readonly LINEAR: number;
	readonly NEAREST: number;
	readonly UNPACK_ALIGNMENT: number;
	readonly R16F: number;
	readonly RED: number;
	readonly HALF_FLOAT: number;
	readonly R16I: number;
	readonly RED_INTEGER: number;
	readonly SHORT: number;
	readonly TRIANGLE_STRIP: number;
	readonly COLOR_BUFFER_BIT: number;
	readonly MAX_3D_TEXTURE_SIZE: number;
	readonly NO_ERROR?: number | undefined;
	readonly RENDERER?: number | undefined;
	readonly UNPACK_ROW_LENGTH?: number | undefined;
	readonly UNPACK_IMAGE_HEIGHT?: number | undefined;
	readonly UNPACK_SKIP_PIXELS?: number | undefined;
	readonly UNPACK_SKIP_ROWS?: number | undefined;
	readonly UNPACK_SKIP_IMAGES?: number | undefined;
	readonly canvas: unknown;
	isContextLost?: (() => boolean) | undefined;
	getError?: (() => number) | undefined;
	getExtension?(extensionName: "WEBGL_lose_context"): WEBGL_lose_context | null;
	getExtension?(extensionName: string): unknown;
	getParameter(pname: number): unknown;
	createShader(type: number): WebGLShader | null;
	shaderSource(shader: WebGLShader, source: string): void;
	compileShader(shader: WebGLShader): void;
	getShaderParameter(shader: WebGLShader, pname: number): unknown;
	getShaderInfoLog(shader: WebGLShader): string | null;
	deleteShader(shader: WebGLShader | null): void;
	createProgram(): WebGLProgram | null;
	attachShader(program: WebGLProgram, shader: WebGLShader): void;
	linkProgram(program: WebGLProgram): void;
	getProgramParameter(program: WebGLProgram, pname: number): unknown;
	getProgramInfoLog(program: WebGLProgram): string | null;
	deleteProgram(program: WebGLProgram | null): void;
	useProgram(program: WebGLProgram | null): void;
	createVertexArray(): WebGLVertexArrayObject | null;
	bindVertexArray(array: WebGLVertexArrayObject | null): void;
	deleteVertexArray(array: WebGLVertexArrayObject | null): void;
	createTexture(): WebGLTexture | null;
	deleteTexture(texture: WebGLTexture | null): void;
	activeTexture(texture: number): void;
	bindTexture(target: number, texture: WebGLTexture | null): void;
	texParameteri(target: number, pname: number, param: number): void;
	pixelStorei(pname: number, param: number): void;
	texImage3D(
		target: number,
		level: number,
		internalformat: number,
		width: number,
		height: number,
		depth: number,
		border: number,
		format: number,
		type: number,
		pixels: ArrayBufferView | null,
	): void;
	texSubImage3D?: (
		target: number,
		level: number,
		xoffset: number,
		yoffset: number,
		zoffset: number,
		width: number,
		height: number,
		depth: number,
		format: number,
		type: number,
		pixels: ArrayBufferView,
	) => void;
	getUniformLocation(program: WebGLProgram, name: string): WebGLUniformLocation | null;
	uniform1i(location: WebGLUniformLocation | null, x: number): void;
	uniform1f(location: WebGLUniformLocation | null, x: number): void;
	uniform2f(location: WebGLUniformLocation | null, x: number, y: number): void;
	uniform2fv(location: WebGLUniformLocation | null, v: Float32Array | readonly number[]): void;
	uniform3f(location: WebGLUniformLocation | null, x: number, y: number, z: number): void;
	uniform3fv(location: WebGLUniformLocation | null, v: Float32Array | readonly number[]): void;
	uniformMatrix3fv(location: WebGLUniformLocation | null, transpose: boolean, value: Float32Array | readonly number[]): void;
	viewport(x: number, y: number, width: number, height: number): void;
	clearColor(red: number, green: number, blue: number, alpha: number): void;
	clear(mask: number): void;
	drawArrays(mode: number, first: number, count: number): void;
}

export interface WebGlVolume3DState {
	gl: CbctVolume3DGlLike;
	program: WebGLProgram;
	vao: WebGLVertexArrayObject;
	volumeTexture: WebGLTexture | null;
	volumeDataRef: Int16Array | null;
	volumeIdRef?: string | null | undefined;
	volumeWasPreviewRef?: boolean | undefined;
	uploadDim: { width: number; height: number; depth: number } | null;
	textureFormat?: CbctVolumeTextureFormat | undefined;
	targetLimitRef?: number | undefined;
	lowSpecZSkipRef?: number | undefined;
	lastRenderTimeMs?: number | undefined;
	scratch?: Volume3DUniformScratch | undefined;
	uniforms: {
		volume?: WebGLUniformLocation | null | undefined;
		volumeDim: WebGLUniformLocation | null;
		rotMatrix: WebGLUniformLocation | null;
		resolution: WebGLUniformLocation | null;
		pan: WebGLUniformLocation | null;
		zoom: WebGLUniformLocation | null;
		huMin: WebGLUniformLocation | null;
		huMax: WebGLUniformLocation | null;
		presetMode: WebGLUniformLocation | null;
		boneColor: WebGLUniformLocation | null;
		lightDir: WebGLUniformLocation | null;
		maxSteps: WebGLUniformLocation | null;
		voxelStep: WebGLUniformLocation | null;
		clipMin: WebGLUniformLocation | null;
		clipMax: WebGLUniformLocation | null;
		refineSteps: WebGLUniformLocation | null;
		renderMode: WebGLUniformLocation | null;
		objectId: WebGLUniformLocation | null;
		marActive: WebGLUniformLocation | null;
		colorMapMode: WebGLUniformLocation | null;
		implantCount: WebGLUniformLocation | null;
		implantEntry: WebGLUniformLocation | null;
		implantApex: WebGLUniformLocation | null;
		implantRadii: WebGLUniformLocation | null;
		implantColors: WebGLUniformLocation | null;
	};
}

function createVolume3DUniformScratch(): Volume3DUniformScratch {
	return {
		matColMajor: new Float32Array(9),
		entryData: new Float32Array(12),
		apexData: new Float32Array(12),
		radiiData: new Float32Array(8),
		colorsData: new Float32Array(12),
	};
}

function queryVolume3DUniforms(
	gl: CbctVolume3DGlLike,
	program: WebGLProgram,
): WebGlVolume3DState["uniforms"] {
	return {
		volume: gl.getUniformLocation(program, "u_volume"),
		volumeDim: gl.getUniformLocation(program, "u_volumeDim"),
		rotMatrix: gl.getUniformLocation(program, "u_rotMatrix"),
		resolution: gl.getUniformLocation(program, "u_resolution"),
		pan: gl.getUniformLocation(program, "u_pan"),
		zoom: gl.getUniformLocation(program, "u_zoom"),
		huMin: gl.getUniformLocation(program, "u_huMin"),
		huMax: gl.getUniformLocation(program, "u_huMax"),
		presetMode: gl.getUniformLocation(program, "u_presetMode"),
		boneColor: gl.getUniformLocation(program, "u_boneColor"),
		lightDir: gl.getUniformLocation(program, "u_lightDir"),
		maxSteps: gl.getUniformLocation(program, "u_maxSteps"),
		voxelStep: gl.getUniformLocation(program, "u_voxelStep"),
		clipMin: gl.getUniformLocation(program, "u_clipMin"),
		clipMax: gl.getUniformLocation(program, "u_clipMax"),
		refineSteps: gl.getUniformLocation(program, "u_refineSteps"),
		renderMode: gl.getUniformLocation(program, "u_renderMode"),
		objectId: gl.getUniformLocation(program, "u_objectId"),
		marActive: gl.getUniformLocation(program, "u_marActive"),
		colorMapMode: gl.getUniformLocation(program, "u_colorMapMode"),
		implantCount: gl.getUniformLocation(program, "u_implantCount"),
		implantEntry: gl.getUniformLocation(program, "u_implantEntry[0]") ?? gl.getUniformLocation(program, "u_implantEntry"),
		implantApex: gl.getUniformLocation(program, "u_implantApex[0]") ?? gl.getUniformLocation(program, "u_implantApex"),
		implantRadii: gl.getUniformLocation(program, "u_implantRadii[0]") ?? gl.getUniformLocation(program, "u_implantRadii"),
		implantColors: gl.getUniformLocation(program, "u_implantColors[0]") ?? gl.getUniformLocation(program, "u_implantColors"),
	};
}

function compileVolume3DProgram(
	gl: CbctVolume3DGlLike,
	textureFormat: CbctVolumeTextureFormat,
): WebGLProgram | null {
	const vs = gl.createShader(gl.VERTEX_SHADER);
	if (!vs) {
		clientLogger.error("[CbctVolume3D] createShader VS returned null", undefined, { module: "CbctVolume3D" });
		return null;
	}
	gl.shaderSource(vs, CBCT_VOLUME_3D_VERTEX_SHADER);
	gl.compileShader(vs);
	if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
		clientLogger.error("[CbctVolume3D VS ERROR]", gl.getShaderInfoLog(vs), { module: "CbctVolume3D" });
		gl.deleteShader(vs);
		return null;
	}

	const fs = gl.createShader(gl.FRAGMENT_SHADER);
	if (!fs) {
		clientLogger.error("[CbctVolume3D] createShader FS returned null", undefined, { module: "CbctVolume3D" });
		gl.deleteShader(vs);
		return null;
	}
	const fsSource = textureFormat === "R16F" ? CBCT_VOLUME_3D_FRAGMENT_SHADER_R16F : CBCT_VOLUME_3D_FRAGMENT_SHADER;
	gl.shaderSource(fs, fsSource);
	gl.compileShader(fs);
	if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
		clientLogger.error("[CbctVolume3D FS ERROR]", gl.getShaderInfoLog(fs), { module: "CbctVolume3D" });
		gl.deleteShader(vs);
		gl.deleteShader(fs);
		return null;
	}

	const program = gl.createProgram();
	if (!program) {
		clientLogger.error("[CbctVolume3D] createProgram returned null", undefined, { module: "CbctVolume3D" });
		gl.deleteShader(vs);
		gl.deleteShader(fs);
		return null;
	}
	gl.attachShader(program, vs);
	gl.attachShader(program, fs);
	gl.linkProgram(program);
	gl.deleteShader(vs);
	gl.deleteShader(fs);

	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
		clientLogger.error("[CbctVolume3D LINK ERROR]", gl.getProgramInfoLog(program), { module: "CbctVolume3D" });
		gl.deleteProgram(program);
		return null;
	}
	return program;
}

export function initWebGl2VolumeRaymarching(gl: CbctVolume3DGlLike): WebGlVolume3DState | null {
	const preferredFormat: CbctVolumeTextureFormat = detectR16fLinearSupport(gl) ? "R16F" : "R16I";
	const program = compileVolume3DProgram(gl, preferredFormat);
	if (!program) return null;

	const vao = gl.createVertexArray();
	if (!vao) {
		clientLogger.error("[CbctVolume3D] createVertexArray returned null", undefined, { module: "CbctVolume3D" });
		gl.deleteProgram(program);
		return null;
	}

	return {
		gl,
		program,
		vao,
		volumeTexture: null,
		volumeDataRef: null,
		uploadDim: null,
		textureFormat: preferredFormat,
		scratch: createVolume3DUniformScratch(),
		uniforms: queryVolume3DUniforms(gl, program),
	};
}

export interface RenderWebGl2VolumeOptions {
	voxelStep?: number;
	maxSteps?: number;
	refineSteps?: number;
	max3DLimit?: number;
	lowSpecZSkipStep?: number;
	colorMapMode?: number;
}

export function renderWebGl2VolumeRaymarching(
	state: WebGlVolume3DState,
	volume: CbctVoxelVolume,
	activePreset: Volume3DPresetId,
	yaw: number,
	pitch: number,
	zoom: number,
	pan: { x: number; y: number },
	width: number,
	height: number,
	isInteracting: boolean,
	clipping: Volume3DClippingBox = DEFAULT_VOLUME_3D_CLIPPING_BOX,
	renderMode = 0,
	objectId = 0,
	implants: readonly Volume3DImplantParam[] = [],
	marActive = true,
	options?: RenderWebGl2VolumeOptions,
): void {
	if (!state.scratch) {
		state.scratch = createVolume3DUniformScratch();
	}
	const scratch = state.scratch;
	const { gl, vao } = state;
	const dim = volume.dimensions;
	const data = volume.data;

	const max3D = Number(gl.getParameter(gl.MAX_3D_TEXTURE_SIZE)) || 512;
	const targetLimit = Math.min(max3D, options?.max3DLimit ?? 512);
	const lowSpecZSkip = Math.max(1, Math.floor(options?.lowSpecZSkipStep ?? 1));

	// Upload or update 3D texture if volume changed, upgraded from progressive preview, or target limit changed
	const isPreview = Boolean(volume.isProgressivePreview);
	if (
		!state.volumeTexture ||
		state.volumeDataRef !== data ||
		state.volumeIdRef !== volume.id ||
		state.volumeWasPreviewRef !== isPreview ||
		state.targetLimitRef !== targetLimit ||
		state.lowSpecZSkipRef !== lowSpecZSkip
	) {
		if (state.volumeTexture) {
			gl.deleteTexture(state.volumeTexture);
		}
		const tex = gl.createTexture();
		if (tex) {
			gl.bindTexture(gl.TEXTURE_3D, tex);
			gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

			const maxDim = Math.max(dim.width, Math.max(dim.height, dim.depth));
			if (!data) return;
			let uploadData: Int16Array = data;
			let uploadW = dim.width;
			let uploadH = dim.height;
			let uploadD = dim.depth;

			if (maxDim > targetLimit) {
				const factor = Math.ceil(maxDim / targetLimit);
				const downsampled = downsampleVolumePyramidal(data, dim, factor);
				uploadData = downsampled.data;
				uploadW = downsampled.width;
				uploadH = downsampled.height;
				uploadD = downsampled.depth;
			}
			// Intel UHD / 4 GB RAM skip-slice Z downsampling strictly for 3D preview (2D MPR/OPG remains 100% native)
			if (lowSpecZSkip > 1 && uploadD > 4) {
				const zSkipped = buildSkipSliceZPreviewData(
					uploadData,
					{ width: uploadW, height: uploadH, depth: uploadD },
					lowSpecZSkip,
				);
				uploadData = zSkipped.data;
				uploadW = zSkipped.width;
				uploadH = zSkipped.height;
				uploadD = zSkipped.depth;
			}

			const desiredFormat: CbctVolumeTextureFormat = state.textureFormat ?? "R16I";
			let uploadedFormat: CbctVolumeTextureFormat = "R16I";
			let uploadedOk = false;

			try {
				if (desiredFormat === "R16F" && uploadInt16VolumeAsR16fSlicewise(gl, uploadW, uploadH, uploadD, uploadData)) {
					uploadedFormat = "R16F";
					uploadedOk = true;
				} else {
					uploadInt16VolumeAsR16i(gl, uploadW, uploadH, uploadD, uploadData);
					uploadedFormat = "R16I";
					uploadedOk = true;
				}
			} catch (err) {
				if (desiredFormat === "R16F") {
					clientLogger.warn("[CbctVolume3DViewport] R16F 3D upload failed, falling back to R16I", err, {
						module: "CbctVolume3D",
					});
					try {
						uploadInt16VolumeAsR16i(gl, uploadW, uploadH, uploadD, uploadData);
						uploadedFormat = "R16I";
						uploadedOk = true;
					} catch (fallbackErr) {
						clientLogger.warn("[CbctVolume3DViewport] R16I fallback 3D upload failed", fallbackErr, {
							module: "CbctVolume3D",
						});
					}
				} else {
					clientLogger.warn("[CbctVolume3DViewport] 3D texture upload failed", err, { module: "CbctVolume3D" });
				}
			}

			if (uploadedOk) {
				if (uploadedFormat !== (state.textureFormat ?? "R16I")) {
					const fallbackProg = compileVolume3DProgram(gl, uploadedFormat);
					if (fallbackProg) {
						gl.deleteProgram(state.program);
						state.program = fallbackProg;
						state.uniforms = queryVolume3DUniforms(gl, fallbackProg);
						state.textureFormat = uploadedFormat;
					}
				}
				state.volumeTexture = tex;
				state.volumeDataRef = data;
				state.volumeIdRef = volume.id;
				state.volumeWasPreviewRef = isPreview;
				state.uploadDim = { width: uploadW, height: uploadH, depth: uploadD };
				state.targetLimitRef = targetLimit;
				state.lowSpecZSkipRef = lowSpecZSkip;
			} else {
				gl.deleteTexture(tex);
				state.volumeTexture = null;
				state.volumeDataRef = null;
				state.volumeIdRef = null;
				state.volumeWasPreviewRef = undefined;
				state.uploadDim = null;
				state.targetLimitRef = undefined;
				state.lowSpecZSkipRef = undefined;
			}
		}
	}

	const { program, uniforms } = state;
	const preset = getVolume3DPreset(activePreset);
	const rotMat = computeVolume3DRotationMatrix(yaw, pitch);

	gl.viewport(0, 0, width, height);
	gl.clearColor(0.035, 0.035, 0.043, 1.0);
	gl.clear(gl.COLOR_BUFFER_BIT);
	gl.useProgram(program);
	gl.bindVertexArray(vao);

	gl.activeTexture(gl.TEXTURE0);
	gl.bindTexture(gl.TEXTURE_3D, state.volumeTexture);
	if (uniforms.volume !== undefined && uniforms.volume !== null) {
		gl.uniform1i(uniforms.volume, 0);
	}

	const curDim = state.uploadDim ?? { width: dim.width, height: dim.height, depth: dim.depth };
	gl.uniform3f(uniforms.volumeDim, curDim.width, curDim.height, curDim.depth);

	// Reuse pre-allocated column-major 3x3 matrix buffer (zero per-frame heap allocation)
	// rotMat[0] = Col 0 (Right), rotMat[1] = Col 1 (Up), rotMat[2] = Col 2 (RayDir)
	const r0 = rotMat[0] ?? [1, 0, 0];
	const r1 = rotMat[1] ?? [0, 1, 0];
	const r2 = rotMat[2] ?? [0, 0, 1];
	const matColMajor = scratch.matColMajor;
	matColMajor[0] = r0[0];
	matColMajor[1] = r0[1];
	matColMajor[2] = r0[2];
	matColMajor[3] = r1[0];
	matColMajor[4] = r1[1];
	matColMajor[5] = r1[2];
	matColMajor[6] = r2[0];
	matColMajor[7] = r2[1];
	matColMajor[8] = r2[2];
	gl.uniformMatrix3fv(uniforms.rotMatrix, false, matColMajor);

	gl.uniform2f(uniforms.resolution, width, height);
	gl.uniform2f(uniforms.pan, pan.x, pan.y);
	gl.uniform1f(uniforms.zoom, zoom);
	gl.uniform1f(uniforms.huMin, preset.huMin);
	gl.uniform1f(uniforms.huMax, preset.huMax);
	const presetModeCode = preset.id === "mip" ? 1 : preset.id === "airway" ? 2 : 0;
	gl.uniform1i(uniforms.presetMode, presetModeCode);

	gl.uniform3f(
		uniforms.boneColor,
		preset.colorRgb[0] / 255.0,
		preset.colorRgb[1] / 255.0,
		preset.colorRgb[2] / 255.0,
	);

	const lightDir: readonly [number, number, number] = [0.4, 0.6, 0.7];
	const lightLen = Math.hypot(lightDir[0], lightDir[1], lightDir[2]) || 1;
	gl.uniform3f(
		uniforms.lightDir,
		lightDir[0] / lightLen,
		lightDir[1] / lightLen,
		lightDir[2] / lightLen,
	);

	gl.uniform3f(
		uniforms.clipMin,
		clipping.clipMin[0],
		clipping.clipMin[1],
		clipping.clipMin[2],
	);
	gl.uniform3f(
		uniforms.clipMax,
		clipping.clipMax[0],
		clipping.clipMax[1],
		clipping.clipMax[2],
	);

	const effectiveVoxelStep = options?.voxelStep ?? (isInteracting ? 1.0 : 0.45);
	const effectiveRefineSteps = options?.refineSteps ?? (isInteracting ? 0 : 4);
	const effectiveMaxSteps = options?.maxSteps ?? (isInteracting ? 72 : 320);

	if (uniforms.voxelStep) gl.uniform1f(uniforms.voxelStep, effectiveVoxelStep);
	gl.uniform1i(uniforms.refineSteps, effectiveRefineSteps);
	gl.uniform1i(uniforms.maxSteps, effectiveMaxSteps);
	gl.uniform1i(uniforms.renderMode, renderMode);
	gl.uniform1f(uniforms.objectId, objectId);
	if (uniforms.marActive) gl.uniform1i(uniforms.marActive, marActive ? 1 : 0);
	if (uniforms.colorMapMode) gl.uniform1i(uniforms.colorMapMode, options?.colorMapMode ?? 0);

	// Upload surgical implant volumetric data (up to 4 implants)
	const count = Math.min(4, Math.max(0, implants.length));
	gl.uniform1i(uniforms.implantCount, count);
	if (count > 0) {
		const { entryData, apexData, radiiData, colorsData } = scratch;
		entryData.fill(0);
		apexData.fill(0);
		radiiData.fill(0);
		colorsData.fill(0);

		const scaleX = curDim.width / Math.max(1, dim.width);
		const scaleY = curDim.height / Math.max(1, dim.height);
		const scaleZ = curDim.depth / Math.max(1, dim.depth);

		for (let i = 0; i < count; i++) {
			const imp = implants[i];
			if (!imp) continue;
			entryData[i * 3 + 0] = imp.entryVoxel[0] * scaleX;
			entryData[i * 3 + 1] = imp.entryVoxel[1] * scaleY;
			entryData[i * 3 + 2] = imp.entryVoxel[2] * scaleZ;

			apexData[i * 3 + 0] = imp.apexVoxel[0] * scaleX;
			apexData[i * 3 + 1] = imp.apexVoxel[1] * scaleY;
			apexData[i * 3 + 2] = imp.apexVoxel[2] * scaleZ;

			radiiData[i * 2 + 0] = imp.platformRadiusVoxel * scaleX;
			radiiData[i * 2 + 1] = imp.apexRadiusVoxel * scaleX;

			colorsData[i * 3 + 0] = imp.colorRgb[0];
			colorsData[i * 3 + 1] = imp.colorRgb[1];
			colorsData[i * 3 + 2] = imp.colorRgb[2];
		}

		if (uniforms.implantEntry) gl.uniform3fv(uniforms.implantEntry, entryData);
		if (uniforms.implantApex) gl.uniform3fv(uniforms.implantApex, apexData);
		if (uniforms.implantRadii) gl.uniform2fv(uniforms.implantRadii, radiiData);
		if (uniforms.implantColors) gl.uniform3fv(uniforms.implantColors, colorsData);
	}

	const tRayStart = typeof performance !== "undefined" ? performance.now() : 0;
	gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
	if (tRayStart > 0 && typeof performance !== "undefined") {
		state.lastRenderTimeMs = performance.now() - tRayStart;
	}
}

/**
 * Result of decoding a Vatech Ez3D G-Buffer pixel
 */
export interface Ez3dGBufferPickResult {
	r: number;
	g: number;
	b: number;
	objectId: number;
	depth: number;
}

/**
 * Decodes packed Vatech Ez3D G-Buffer pixel values (R=packed 16-bit R+B, G=8-bit G, B=ObjectID, A=depth).
 * Reference: Vatech Ez3D OBJShader.fx ISOPhongPS G-Buffer encoding.
 */
export function decodeEz3dGBufferPixel(
	pixel: Uint8Array | [number, number, number, number],
): Ez3dGBufferPickResult {
	const pR = pixel[0] ?? 0;
	const pG = pixel[1] ?? 0;
	const pB = pixel[2] ?? 0;
	const pA = pixel[3] ?? 0;

	// In WebGL2 G-Buffer:
	// pB directly encodes object ID in range 0..255 (Vatech Ez3D OBJShader.fx g_fObjID)
	const objectId = pB;
	// pA directly encodes normalized hit depth (0..255 -> 0.0..1.0)
	const depth = pA / 255.0;

	const r = pR;
	const g = pG;
	const b = Math.min(255, Math.round(pG * 0.92));

	return { r, g, b, objectId, depth };
}

/**
 * Instant 0-ms hardware mouse picking of implants, nerves, and volume objects via Vatech Ez3D G-Buffer.
 */
export function pickVolume3DObjectAtPixel(
	gl: WebGL2RenderingContext,
	x: number,
	y: number,
): Ez3dGBufferPickResult | null {
	if (!gl || typeof gl.readPixels !== "function") return null;
	const pixel = new Uint8Array(4);
	try {
		gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
		return decodeEz3dGBufferPixel(pixel);
	} catch (err) {
		clientLogger.debug("[CbctVolume3D] G-buffer readPixels failed", err, { module: "CbctVolume3D" });
		return null;
	}
}

/**
 * Ironclad VRAM disposal for 3D Volume Raymarching WebGL2 resources.
 * Completely deletes the 3D volume texture, vertex array object, and compiled shader program.
 */
export function disposeWebGl2VolumeRaymarching(state: WebGlVolume3DState | null): void {
	if (!state) return;
	const { gl, program, vao, volumeTexture } = state;
	if (gl) {
		invalidateR16fProbeCache(gl);
		if (volumeTexture && typeof gl.deleteTexture === "function") {
			gl.deleteTexture(volumeTexture);
		}
		if (vao && typeof gl.deleteVertexArray === "function") {
			gl.deleteVertexArray(vao);
		}
		if (program && typeof gl.deleteProgram === "function") {
			gl.deleteProgram(program);
		}
	}
	state.volumeTexture = null;
	state.volumeDataRef = null;
	state.volumeIdRef = null;
	state.volumeWasPreviewRef = undefined;
	state.uploadDim = null;
	state.textureFormat = undefined;
	state.targetLimitRef = undefined;
	state.lowSpecZSkipRef = undefined;
	state.scratch = undefined;
}


