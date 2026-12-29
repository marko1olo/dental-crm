/**
 * DENTE CRM — Shared WebGL2 R16F Half-Float 3D Texture Support & Pyramidal Downsampling SSOT
 *
 * Centralizes:
 * 1. IEEE-754 float32 <-> float16 conversion (round-to-nearest-even; bit-exact for |HU| <= 2048,
 *    <= 1 HU error in 2048..4096 range).
 * 2. Slice-wise Int16 -> Float16 conversion using ONE reusable width*height scratch buffer
 *    (~512-720 KB peak instead of +214 MB full-volume duplicate).
 * 3. Driver-safe R16F + LINEAR capability detection with software-renderer rejection and a
 *    real 1x1x1 R16F completeness/error probe (WebGL2 filters R16F linearly in core spec;
 *    OES_texture_half_float_linear is requested best-effort for legacy drivers/mocks).
 * 4. Pyramidal 2x2x2 octave downsampling (step=4 from step=2, step=8 from step=4).
 */

import { downsampleVolumeBoxFilter } from "@dental/shared";
import { clientLogger } from "../../../../services/logging/clientLogger";

export type CbctVolumeTextureFormat = "R16F" | "R16I";

const FLOAT32_SCRATCH = new Float32Array(1);
const UINT32_VIEW = new Uint32Array(FLOAT32_SCRATCH.buffer);
const PROBE_CACHE = new WeakMap<object, boolean>();

let cachedInt16ToHalfLut: Uint16Array | null = null;

/**
 * Converts a finite JS number to IEEE-754 binary16 bits using round-to-nearest-even.
 * Exact for every integer in [-2048, 2048]; for [2048, 4096] ulp is 2 HU (max error 1 HU).
 */
export function float32ToFloat16Bits(val: number): number {
	if (!Number.isFinite(val)) {
		return Number.isNaN(val) ? 0x7e00 : val > 0 ? 0x7c00 : 0xfc00;
	}
	if (val === 0) return Object.is(val, -0) ? 0x8000 : 0;

	const sign = val < 0 ? 0x8000 : 0;
	const absVal = Math.abs(val);
	if (absVal >= 65504) return sign | 0x7bff;

	FLOAT32_SCRATCH[0] = absVal;
	const bits = UINT32_VIEW[0] ?? 0;
	const f32Exp = (bits >>> 23) & 0xff;
	const f32Mant = bits & 0x7fffff;

	// Exponent bias adjustment: float32 (127) -> float16 (15)
	const exp = f32Exp - 127 + 15;

	if (exp <= 0) {
		// Subnormal or underflow to zero
		const shift = 14 - exp;
		if (shift > 24) return sign;
		const fullMant = f32Mant | 0x800000;
		let halfMant = fullMant >>> shift;
		const roundMask = 1 << (shift - 1);
		const stickyMask = roundMask - 1;
		const roundBit = fullMant & roundMask;
		const stickyBits = fullMant & stickyMask;
		if (roundBit !== 0 && (stickyBits !== 0 || (halfMant & 1) !== 0)) {
			halfMant += 1;
		}
		return sign | halfMant;
	}

	if (exp >= 31) {
		return sign | 0x7bff;
	}

	// Normal float16: round-to-nearest-even on the 13 dropped mantissa bits
	let halfMant = f32Mant >>> 13;
	const roundBit = f32Mant & 0x1000;
	const stickyBits = f32Mant & 0x0fff;
	let halfExp = exp;

	if (roundBit !== 0 && (stickyBits !== 0 || (halfMant & 1) !== 0)) {
		halfMant += 1;
		if (halfMant === 0x400) {
			halfMant = 0;
			halfExp += 1;
			if (halfExp >= 31) return sign | 0x7bff;
		}
	}

	return sign | (halfExp << 10) | halfMant;
}

/**
 * Decodes IEEE-754 binary16 bits back to a JS number (used by verification tests and diagnostics).
 */
export function float16BitsToFloat32(halfBits: number): number {
	const bits = halfBits & 0xffff;
	const sign = (bits & 0x8000) !== 0 ? -1 : 1;
	const exp = (bits >>> 10) & 0x1f;
	const mant = bits & 0x3ff;

	if (exp === 0) {
		return mant === 0 ? (sign < 0 ? -0 : 0) : sign * (mant / 1024) * 2 ** -14;
	}
	if (exp === 31) {
		return mant === 0 ? sign * Infinity : NaN;
	}
	return sign * (1 + mant / 1024) * 2 ** (exp - 15);
}

/**
 * Lazy 128 KB lookup table mapping signed Int16 HU values (indexed by `val & 0xffff`)
 * to IEEE-754 binary16 bit patterns.
 */
export function getInt16ToHalfLut(): Uint16Array {
	if (cachedInt16ToHalfLut) return cachedInt16ToHalfLut;
	const lut = new Uint16Array(65536);
	for (let u = 0; u < 65536; u++) {
		const signed = u >= 32768 ? u - 65536 : u;
		lut[u] = float32ToFloat16Bits(signed);
	}
	cachedInt16ToHalfLut = lut;
	return lut;
}

export function releaseInt16ToHalfLut(): void {
	cachedInt16ToHalfLut = null;
}

/**
 * Invalidates the cached R16F + LINEAR driver probe result for a WebGL2 context
 * (MUST be called on webglcontextlost / dispose so a restored driver is re-probed cleanly).
 */
export function invalidateR16fProbeCache(gl: object | null | undefined): void {
	if (gl) {
		PROBE_CACHE.delete(gl);
	}
}

/**
 * Converts a single 2D slice (or contiguous range) of Int16 HU voxels into a reusable
 * Uint16Array half-float slice buffer (~512-720 KB vs +214 MB full-volume allocation).
 */
export function convertInt16SliceToHalfFloat(
	src: Int16Array,
	srcOffset: number,
	dst: Uint16Array,
	count: number,
): void {
	const lut = getInt16ToHalfLut();
	const safeCount = Math.max(0, Math.min(count, dst.length, Math.max(0, src.length - srcOffset)));
	for (let i = 0; i < safeCount; i++) {
		const signed = src[srcOffset + i] ?? 0;
		dst[i] = lut[signed & 0xffff] ?? 0;
	}
}

/**
 * Full-volume Int16 -> Uint16 half-float conversion kept for legacy callers/tests without
 * `texSubImage3D`. Production WebGL2 uploads should prefer `uploadInt16VolumeAsR16fSlicewise`.
 */
export function convertInt16HuToHalfFloat(src: Int16Array): Uint16Array {
	const out = new Uint16Array(src.length);
	convertInt16SliceToHalfFloat(src, 0, out, src.length);
	return out;
}

export interface CbctR16fProbeGlContext {
	readonly TEXTURE_3D: number;
	readonly TEXTURE_WRAP_R: number;
	readonly TEXTURE_WRAP_S: number;
	readonly TEXTURE_WRAP_T: number;
	readonly TEXTURE_MIN_FILTER: number;
	readonly TEXTURE_MAG_FILTER: number;
	readonly CLAMP_TO_EDGE: number;
	readonly UNPACK_ALIGNMENT: number;
	readonly LINEAR: number;
	readonly NEAREST: number;
	readonly R16F?: number | undefined;
	readonly RED?: number | undefined;
	readonly HALF_FLOAT?: number | undefined;
	readonly R16I: number;
	readonly RED_INTEGER: number;
	readonly SHORT: number;
	readonly NO_ERROR?: number | undefined;
	readonly RENDERER?: number | undefined;
	readonly UNPACK_ROW_LENGTH?: number | undefined;
	readonly UNPACK_IMAGE_HEIGHT?: number | undefined;
	readonly UNPACK_SKIP_PIXELS?: number | undefined;
	readonly UNPACK_SKIP_ROWS?: number | undefined;
	readonly UNPACK_SKIP_IMAGES?: number | undefined;
	readonly FRAMEBUFFER?: number | undefined;
	readonly COLOR_ATTACHMENT0?: number | undefined;
	readonly FRAMEBUFFER_COMPLETE?: number | undefined;
	isContextLost?: (() => boolean) | undefined;
	getParameter?: ((pname: number) => unknown) | undefined;
	getExtension?: ((name: string) => unknown) | undefined;
	getError?: (() => number) | undefined;
	createTexture: () => WebGLTexture | null;
	bindTexture: (target: number, texture: WebGLTexture | null) => void;
	texParameteri: (target: number, pname: number, param: number) => void;
	pixelStorei: (pname: number, param: number) => void;
	createFramebuffer?: (() => WebGLFramebuffer | null) | undefined;
	bindFramebuffer?: ((target: number, fb: WebGLFramebuffer | null) => void) | undefined;
	framebufferTextureLayer?: ((target: number, attachment: number, texture: WebGLTexture | null, level: number, layer: number) => void) | undefined;
	checkFramebufferStatus?: ((target: number) => number) | undefined;
	deleteFramebuffer?: ((fb: WebGLFramebuffer | null) => void) | undefined;
	texImage3D: (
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
	) => void;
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
		srcData: ArrayBufferView,
	) => void;
	deleteTexture: (texture: WebGLTexture | null) => void;
}

export interface DetectR16fOptions {
	readonly isSoftwareFallback?: boolean | undefined;
	readonly bypassCache?: boolean | undefined;
	/**
	 * When true, requires an explicit `OES_texture_half_float_linear` extension object.
	 * Default is false because WebGL2 (OpenGL ES 3.0) mandates linear filtering for R16F in core
	 * and Chrome/ANGLE does not expose this legacy WebGL1 extension in WebGL2 contexts.
	 */
	readonly requireHalfFloatLinearExtension?: boolean | undefined;
}

/**
 * Returns true when the active WebGL2 renderer string indicates a software rasterizer
 * (SwiftShader, llvmpipe, Microsoft Basic Render Driver, WARP, etc.).
 */
export function isSoftwareWebGlRenderer(gl: Pick<CbctR16fProbeGlContext, "getExtension" | "getParameter" | "RENDERER">): boolean {
	if (typeof gl.getParameter !== "function") return false;
	try {
		let rendererRaw: unknown = null;
		const debugExt: unknown = gl.getExtension ? gl.getExtension("WEBGL_debug_renderer_info") : null;
		if (
			typeof debugExt === "object" &&
			debugExt !== null &&
			"UNMASKED_RENDERER_WEBGL" in debugExt &&
			typeof debugExt.UNMASKED_RENDERER_WEBGL === "number"
		) {
			rendererRaw = gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL);
		} else {
			rendererRaw = gl.getParameter(gl.RENDERER ?? 7937);
		}
		if (typeof rendererRaw !== "string" || rendererRaw.length === 0) return false;
		const lower = rendererRaw.toLowerCase();
		return (
			lower.includes("swiftshader") ||
			lower.includes("llvmpipe") ||
			lower.includes("software") ||
			lower.includes("basic render") ||
			lower.includes("microsoft basic") ||
			lower.includes("warp")
		);
	} catch (err: unknown) {
		clientLogger.debug("[cbctR16fSupport] Renderer probe failed; assuming non-software", err, {
			module: "cbctR16fSupport",
		});
		return false;
	}
}

/**
 * Probes whether the given WebGL2 context reliably supports `gl.R16F` + `gl.LINEAR` 3D textures.
 *
 * Strategy:
 * 1. Reject software fallback overrides and software rasterizers (SwiftShader/llvmpipe/RDP WARP).
 * 2. Require WebGL2 R16F constants (`R16F`, `RED`, `HALF_FLOAT`, `LINEAR`).
 * 3. Request `OES_texture_half_float_linear` best-effort (legacy WebGL1 / driver quirks).
 * 4. When `gl.getError` is available, allocate and validate a real 1x1x1 R16F 3D texture
 *    with `gl.LINEAR` filtering to catch ANGLE/RDP driver failures before touching the real volume.
 */
export function detectR16fLinearSupport(
	gl: CbctR16fProbeGlContext,
	options?: DetectR16fOptions,
): boolean {
	if (options?.isSoftwareFallback) return false;
	if (typeof gl.isContextLost === "function" && gl.isContextLost()) return false;
	if (!options?.bypassCache && PROBE_CACHE.has(gl)) {
		return PROBE_CACHE.get(gl) ?? false;
	}

	const cacheAndReturn = (supported: boolean): boolean => {
		if (!options?.bypassCache) {
			PROBE_CACHE.set(gl, supported);
		}
		return supported;
	};

	if (isSoftwareWebGlRenderer(gl)) {
		return cacheAndReturn(false);
	}

	if (
		typeof gl.R16F !== "number" ||
		typeof gl.RED !== "number" ||
		typeof gl.HALF_FLOAT !== "number" ||
		typeof gl.LINEAR !== "number"
	) {
		return cacheAndReturn(false);
	}

	const halfFloatLinearExt = gl.getExtension?.("OES_texture_half_float_linear") ?? null;
	if (options?.requireHalfFloatLinearExtension && !halfFloatLinearExt) {
		return cacheAndReturn(false);
	}

	if (typeof gl.getError !== "function") {
		return cacheAndReturn(true);
	}

	const noError = typeof gl.NO_ERROR === "number" ? gl.NO_ERROR : 0;
	// Drain any pre-existing GL errors (bounded to prevent infinite loop on broken mocks).
	for (let i = 0; i < 4; i++) {
		if (gl.getError() === noError) break;
	}

	const probeTex = gl.createTexture();
	if (!probeTex) {
		return cacheAndReturn(false);
	}

	try {
		const probeVoxel = new Uint16Array([float32ToFloat16Bits(500)]);
		gl.bindTexture(gl.TEXTURE_3D, probeTex);
		gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
		gl.texImage3D(
			gl.TEXTURE_3D,
			0,
			gl.R16F,
			1,
			1,
			1,
			0,
			gl.RED,
			gl.HALF_FLOAT,
			probeVoxel,
		);
		const errCode = gl.getError();
		if (errCode !== noError) {
			return cacheAndReturn(false);
		}
		// Optional 1x1x1 FBO completeness check when render-to-half-float is advertised
		const hasColorBufHalf = Boolean(
			gl.getExtension?.("EXT_color_buffer_half_float") ||
				gl.getExtension?.("EXT_color_buffer_float"),
		);
		if (
			hasColorBufHalf &&
			typeof gl.createFramebuffer === "function" &&
			typeof gl.bindFramebuffer === "function" &&
			typeof gl.framebufferTextureLayer === "function" &&
			typeof gl.checkFramebufferStatus === "function" &&
			typeof gl.deleteFramebuffer === "function"
		) {
			const fbTarget = gl.FRAMEBUFFER ?? 0x8d40;
			const att0 = gl.COLOR_ATTACHMENT0 ?? 0x8ce0;
			const fbComplete = gl.FRAMEBUFFER_COMPLETE ?? 0x8cd5;
			const probeFb = gl.createFramebuffer();
			if (probeFb) {
				try {
					gl.bindFramebuffer(fbTarget, probeFb);
					gl.framebufferTextureLayer(fbTarget, att0, probeTex, 0, 0);
					const status = gl.checkFramebufferStatus(fbTarget);
					if (status !== fbComplete) {
						return cacheAndReturn(false);
					}
				} finally {
					gl.bindFramebuffer(fbTarget, null);
					gl.deleteFramebuffer(probeFb);
				}
			}
		}
		return cacheAndReturn(true);
	} catch (err: unknown) {
		clientLogger.warn("[cbctR16fSupport] 1x1x1 R16F completeness probe failed; falling back to R16I", err, {
			module: "cbctR16fSupport",
		});
		return cacheAndReturn(false);
	} finally {
		gl.bindTexture(gl.TEXTURE_3D, null);
		gl.deleteTexture(probeTex);
	}
}

function resetUnpackPixelStore(gl: CbctR16fProbeGlContext): void {
	if (typeof gl.UNPACK_ROW_LENGTH === "number") gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
	if (typeof gl.UNPACK_IMAGE_HEIGHT === "number") gl.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, 0);
	if (typeof gl.UNPACK_SKIP_PIXELS === "number") gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
	if (typeof gl.UNPACK_SKIP_ROWS === "number") gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
	if (typeof gl.UNPACK_SKIP_IMAGES === "number") gl.pixelStorei(gl.UNPACK_SKIP_IMAGES, 0);
	// Uint16 / Int16 voxels are 2-byte aligned, which stays exact even for odd slice widths (e.g. 513 px).
	gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
}

/**
 * Uploads an Int16 HU volume to a currently bound TEXTURE_3D as `gl.R16F` + `gl.LINEAR`.
 * When `gl.texSubImage3D` is available, streams one Z slice at a time through ONE reusable
 * `width * height` Uint16Array buffer (~512-720 KB peak instead of +214 MB full-volume copy).
 * Returns false if unsupported or aborted mid-upload via `options.isAborted`.
 */
export function uploadInt16VolumeAsR16fSlicewise(
	gl: CbctR16fProbeGlContext,
	width: number,
	height: number,
	depth: number,
	data: Int16Array,
	options?: { readonly isAborted?: (() => boolean) | undefined },
): boolean {
	if (
		typeof gl.R16F !== "number" ||
		typeof gl.RED !== "number" ||
		typeof gl.HALF_FLOAT !== "number" ||
		typeof gl.LINEAR !== "number"
	) {
		return false;
	}
	if (options?.isAborted?.()) {
		return false;
	}

	gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
	gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
	resetUnpackPixelStore(gl);

	if (typeof gl.texSubImage3D === "function") {
		gl.texImage3D(
			gl.TEXTURE_3D,
			0,
			gl.R16F,
			width,
			height,
			depth,
			0,
			gl.RED,
			gl.HALF_FLOAT,
			null,
		);
		const sliceLen = width * height;
		const sliceBuf = new Uint16Array(sliceLen);
		for (let z = 0; z < depth; z++) {
			if (options?.isAborted?.()) {
				return false;
			}
			convertInt16SliceToHalfFloat(data, z * sliceLen, sliceBuf, sliceLen);
			gl.texSubImage3D(
				gl.TEXTURE_3D,
				0,
				0,
				0,
				z,
				width,
				height,
				1,
				gl.RED,
				gl.HALF_FLOAT,
				sliceBuf,
			);
		}
		return true;
	}

	const fullHalf = convertInt16HuToHalfFloat(data);
	gl.texImage3D(
		gl.TEXTURE_3D,
		0,
		gl.R16F,
		width,
		height,
		depth,
		0,
		gl.RED,
		gl.HALF_FLOAT,
		fullHalf,
	);
	return true;
}

/**
 * Uploads an Int16 HU volume to a currently bound TEXTURE_3D as `gl.R16I` + `gl.NEAREST`.
 */
export function uploadInt16VolumeAsR16i(
	gl: CbctR16fProbeGlContext,
	width: number,
	height: number,
	depth: number,
	data: Int16Array,
): void {
	gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
	gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
	resetUnpackPixelStore(gl);
	gl.texImage3D(
		gl.TEXTURE_3D,
		0,
		gl.R16I,
		width,
		height,
		depth,
		0,
		gl.RED_INTEGER,
		gl.SHORT,
		data,
	);
}

export interface PyramidalDownsampleResult {
	readonly data: Int16Array;
	readonly width: number;
	readonly height: number;
	readonly depth: number;
	readonly minHU: number;
	readonly maxHU: number;
}

/**
 * Packs a 2D `dCenter` + optional `width3D` surface into IEEE-754 half-float buffers
 * for WebGL2 2D lookup textures (`RG16F`: 4B/texel, `R16F`: 2B/texel, `R8` fallback: 1B/texel
 * quantized across `[-16..+16] mm`). Zero render-behavior side effects until wired in V11.2.
 */
export function packDCenterMapToRg16f(
	dCenterMm: Float32Array,
	width3DMm?: Float32Array,
): Uint16Array {
	const out = new Uint16Array(dCenterMm.length * 2);
	for (let i = 0; i < dCenterMm.length; i++) {
		out[i * 2] = float32ToFloat16Bits(dCenterMm[i] ?? 0);
		out[i * 2 + 1] = float32ToFloat16Bits(width3DMm ? (width3DMm[i] ?? 6.0) : 6.0);
	}
	return out;
}

export function packDCenterMapToR16f(dCenterMm: Float32Array): Uint16Array {
	const out = new Uint16Array(dCenterMm.length);
	for (let i = 0; i < dCenterMm.length; i++) {
		out[i] = float32ToFloat16Bits(dCenterMm[i] ?? 0);
	}
	return out;
}

export function packDCenterMapToR8(dCenterMm: Float32Array): Uint8Array {
	const out = new Uint8Array(dCenterMm.length);
	for (let i = 0; i < dCenterMm.length; i++) {
		const d = Math.max(-16, Math.min(16, dCenterMm[i] ?? 0));
		out[i] = Math.round(((d + 16) / 32) * 255);
	}
	return out;
}

/**
 * Downsamples a 3D volume using 2x2x2 pyramidal octave passes whenever possible:
 * `step=4` builds from `step=2`, `step=8` builds from `step=4` (1.8x-3x faster on large scans).
 */
export function downsampleVolumePyramidal(
	srcData: Int16Array,
	srcDim: { readonly width: number; readonly height: number; readonly depth: number },
	targetFactor: number,
): PyramidalDownsampleResult {
	let remaining = Math.max(1, Math.floor(targetFactor));
	let curData = srcData;
	let curW = srcDim.width;
	let curH = srcDim.height;
	let curD = srcDim.depth;
	let minHU = -1000;
	let maxHU = 3000;

	while (remaining >= 2 && remaining % 2 === 0) {
		const next = downsampleVolumeBoxFilter(
			curData,
			{ width: curW, height: curH, depth: curD },
			2,
			2,
			2,
		);
		curData = next.data;
		curW = next.width;
		curH = next.height;
		curD = next.depth;
		minHU = next.minHU;
		maxHU = next.maxHU;
		remaining = Math.floor(remaining / 2);
	}

	if (remaining > 1) {
		const next = downsampleVolumeBoxFilter(
			curData,
			{ width: curW, height: curH, depth: curD },
			remaining,
			remaining,
			remaining,
		);
		curData = next.data;
		curW = next.width;
		curH = next.height;
		curD = next.depth;
		minHU = next.minHU;
		maxHU = next.maxHU;
	}

	return {
		data: curData,
		width: curW,
		height: curH,
		depth: curD,
		minHU,
		maxHU,
	};
}
