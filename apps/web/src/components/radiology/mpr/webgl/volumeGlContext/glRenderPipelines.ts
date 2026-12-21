/**
 * DENTE CRM — WebGL2 Hardware GPU 3D-Texture Engine (FEAT-010 / GPU Overhaul)
 * Render Pipelines & Draw Call Dispatch (Mandate 8b / Layer 1 <= 120 lines)
 */

import {
	type GlSliceCoordinates, type GlSliceRenderOptions, applySafeDprToCanvas,
	resolveColorMapCode, resolveInterpolationCode,
} from "../CbctVolumeGlTextures";
import type { GlSliceDrawResult, GlUniformLocations, GlVolumeUploadDim } from "./types";

let readPixelsScratch: Uint8Array | null = null;
const MAX_READPIXELS_SCRATCH_BYTES = 1024 * 1024 * 4;

function acquireReadPixelsScratch(byteLen: number): Uint8Array {
	if (byteLen <= MAX_READPIXELS_SCRATCH_BYTES) {
		if (!readPixelsScratch || readPixelsScratch.byteLength < byteLen) {
			readPixelsScratch = new Uint8Array(byteLen);
		}
		return readPixelsScratch.length === byteLen ? readPixelsScratch : readPixelsScratch.subarray(0, byteLen);
	}
	return new Uint8Array(byteLen);
}

export function releaseGlReadPixelsScratch(): void {
	readPixelsScratch = null;
}

export function clearCanvasToBlack(gl: WebGL2RenderingContext): void {
	if (typeof gl.clearColor === "function") gl.clearColor(0.0, 0.0, 0.0, 1.0);
	if (typeof gl.clear === "function" && typeof gl.COLOR_BUFFER_BIT === "number") gl.clear(gl.COLOR_BUFFER_BIT);
}

export function updateSliceBasisUniformsOnProgram(
	gl: WebGL2RenderingContext, program: WebGLProgram, uniforms: GlUniformLocations, coords: GlSliceCoordinates,
): boolean {
	gl.useProgram(program);
	if (uniforms.sliceOrigin) gl.uniform3fv(uniforms.sliceOrigin, coords.sliceOrigin);
	if (uniforms.axisU) gl.uniform3fv(uniforms.axisU, coords.axisU);
	if (uniforms.axisV) gl.uniform3fv(uniforms.axisV, coords.axisV);
	if (uniforms.axisNorm) gl.uniform3fv(uniforms.axisNorm, coords.axisNorm);
	return true;
}

export interface SliceDrawGlLike {
	readonly TEXTURE0: number;
	readonly TEXTURE_3D: number;
	readonly TRIANGLE_STRIP: number;
	readonly RGBA: number;
	readonly UNSIGNED_BYTE: number;
	viewport(x: number, y: number, width: number, height: number): void;
	useProgram(program: WebGLProgram | null): void;
	bindVertexArray?(array: WebGLVertexArrayObject | null): void;
	activeTexture(texture: number): void;
	bindTexture(target: number, texture: WebGLTexture | null): void;
	uniform1i(location: WebGLUniformLocation | null, x: number): void;
	uniform1f(location: WebGLUniformLocation | null, x: number): void;
	uniform3f(location: WebGLUniformLocation | null, x: number, y: number, z: number): void;
	uniform3fv(location: WebGLUniformLocation | null, v: Float32Array | readonly number[]): void;
	drawArrays(mode: number, first: number, count: number): void;
	readPixels(x: number, y: number, width: number, height: number, format: number, type: number, pixels: ArrayBufferView | null): void;
}

export interface SliceCanvasLike {
	width: number;
	height: number;
	style?: { width: string; height: string } | undefined;
	getContext?: ((contextId: "2d") => { drawImage(...args: unknown[]): void } | null) | undefined;
}

function bindSliceUniforms(
	gl: SliceDrawGlLike, uniforms: GlUniformLocations, uploadDim: GlVolumeUploadDim | null,
	coords: GlSliceCoordinates, options: GlSliceRenderOptions, fallbackColorMap: number, fallbackSharpenAmount: number,
): void {
	if (uniforms.volumeDim && uploadDim) gl.uniform3f(uniforms.volumeDim, uploadDim.width, uploadDim.height, uploadDim.depth);
	if (uniforms.sliceOrigin) gl.uniform3fv(uniforms.sliceOrigin, coords.sliceOrigin);
	if (uniforms.axisU) gl.uniform3fv(uniforms.axisU, coords.axisU);
	if (uniforms.axisV) gl.uniform3fv(uniforms.axisV, coords.axisV);
	if (uniforms.axisNorm) gl.uniform3fv(uniforms.axisNorm, coords.axisNorm);
	if (uniforms.windowWidth) gl.uniform1f(uniforms.windowWidth, options.windowWidth);
	if (uniforms.windowLevel) gl.uniform1f(uniforms.windowLevel, options.windowLevel);
	if (uniforms.invert) gl.uniform1i(uniforms.invert, options.invert ? 1 : 0);
	if (uniforms.slabMode) gl.uniform1i(uniforms.slabMode, coords.slabModeCode);
	if (uniforms.slabSteps) gl.uniform1i(uniforms.slabSteps, coords.slabSteps);
	const interpCode = resolveInterpolationCode(options.interpolation);
	if (uniforms.interpolationMode) gl.uniform1i(uniforms.interpolationMode, interpCode);
	if (uniforms.trilinear) gl.uniform1i(uniforms.trilinear, interpCode !== 0 ? 1 : 0);

	const colorMapCode = options.colorMap !== undefined ? resolveColorMapCode(options.colorMap) : fallbackColorMap;
	const sharpen = options.sharpenAmount !== undefined ? Math.max(0.0, Math.min(1.0, options.sharpenAmount)) : fallbackSharpenAmount;
	if (uniforms.colorMap) gl.uniform1i(uniforms.colorMap, colorMapCode);
	if (uniforms.sharpenAmount) gl.uniform1f(uniforms.sharpenAmount, sharpen);
	if (uniforms.gamma) gl.uniform1f(uniforms.gamma, options.gamma ?? 1.50);
	if (uniforms.useSoftKnee) gl.uniform1i(uniforms.useSoftKnee, options.useSoftKnee ? 1 : 0);
	if (uniforms.softKneeCeiling) gl.uniform1f(uniforms.softKneeCeiling, options.softKneeCeiling ?? 215.0);
	if (uniforms.airCutoffHU) gl.uniform1f(uniforms.airCutoffHU, options.airCutoffHU ?? -500.0);
}

export function dispatchSliceDrawPipeline(
	gl: SliceDrawGlLike, canvas: SliceCanvasLike, vao: WebGLVertexArrayObject | null,
	volumeTexture: WebGLTexture | null, uploadDim: GlVolumeUploadDim | null, prog: WebGLProgram,
	uniforms: GlUniformLocations, coords: GlSliceCoordinates, options: GlSliceRenderOptions,
	fallbackColorMap: number, fallbackSharpenAmount: number,
	targetCanvas?: SliceCanvasLike | null | undefined, readPixels?: boolean | undefined,
): GlSliceDrawResult | null {
	if (targetCanvas) {
		if (options.clampDpr && targetCanvas.style) {
			applySafeDprToCanvas(targetCanvas, coords.widthPx, coords.heightPx, options.safeDpr);
		} else if (targetCanvas.width !== coords.widthPx || targetCanvas.height !== coords.heightPx) {
			targetCanvas.width = coords.widthPx; targetCanvas.height = coords.heightPx;
		}
		if (canvas.width < coords.widthPx || canvas.height < coords.heightPx) {
			canvas.width = Math.max(canvas.width, coords.widthPx); canvas.height = Math.max(canvas.height, coords.heightPx);
		}
	} else if (canvas.width !== coords.widthPx || canvas.height !== coords.heightPx) {
		canvas.width = coords.widthPx; canvas.height = coords.heightPx;
	}

	gl.viewport(0, 0, coords.widthPx, coords.heightPx);
	gl.useProgram(prog);
	if (vao && gl.bindVertexArray) gl.bindVertexArray(vao);
	gl.activeTexture(gl.TEXTURE0);
	gl.bindTexture(gl.TEXTURE_3D, volumeTexture);
	if (uniforms.volume) gl.uniform1i(uniforms.volume, 0);

	bindSliceUniforms(gl, uniforms, uploadDim, coords, options, fallbackColorMap, fallbackSharpenAmount);
	const useGpuFlipY = Boolean(readPixels && !targetCanvas && uniforms.flipY);
	if (uniforms.flipY) gl.uniform1i(uniforms.flipY, useGpuFlipY ? 1 : 0);

	const tDrawStart = typeof performance !== "undefined" ? performance.now() : 0;
	gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
	const elapsed = tDrawStart > 0 && typeof performance !== "undefined" ? performance.now() - tDrawStart : 0.05;

	let pixelData: Uint8ClampedArray | undefined;
	if (readPixels) {
		const rowBytes = coords.widthPx * 4;
		const totalBytes = rowBytes * coords.heightPx;
		if (useGpuFlipY) {
			// Shader rendered directly in readPixels bottom-up order -> zero CPU row-flip and zero second copy.
			const directU8 = new Uint8Array(totalBytes);
			gl.readPixels(0, 0, coords.widthPx, coords.heightPx, gl.RGBA, gl.UNSIGNED_BYTE, directU8);
			pixelData = new Uint8ClampedArray(directU8.buffer);
		} else {
			const raw = acquireReadPixelsScratch(totalBytes);
			gl.readPixels(0, 0, coords.widthPx, coords.heightPx, gl.RGBA, gl.UNSIGNED_BYTE, raw);
			pixelData = new Uint8ClampedArray(totalBytes);
			for (let y = 0; y < coords.heightPx; y++) {
				const srcY = coords.heightPx - 1 - y;
				pixelData.set(raw.subarray(srcY * rowBytes, (srcY + 1) * rowBytes), y * rowBytes);
			}
		}
	}

	if (targetCanvas) {
		const targetCtx = targetCanvas.getContext?.("2d") ?? null;
		if (targetCtx) {
			const sourceY = canvas.height - coords.heightPx;
			targetCtx.drawImage(canvas, 0, sourceY, coords.widthPx, coords.heightPx, 0, 0, targetCanvas.width, targetCanvas.height);
		}
	}

	return { coords, pixelData, renderTimeMs: elapsed };
}
