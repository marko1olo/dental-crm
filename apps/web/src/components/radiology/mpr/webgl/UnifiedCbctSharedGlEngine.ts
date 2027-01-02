import { downsampleVolumeBoxFilter } from "@dental/shared";
import { solveDicomAffineGeometry, type DicomAffineGeometryResult } from "@dental/shared/radiology";
import { webGlContextLeaseManager } from "../../../imaging/webgl/WebGlContextLeaseManager";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	convertInt16HuToHalfFloat,
	convertInt16SliceToHalfFloat,
	detectR16fLinearSupport,
	getInt16ToHalfLut,
	invalidateR16fProbeCache,
	isSoftwareWebGlRenderer,
	releaseInt16ToHalfLut,
	uploadInt16VolumeAsR16fSlicewise,
	uploadInt16VolumeAsR16i,
	type CbctVolumeTextureFormat,
} from "./cbctR16fSupport";

export {
	convertInt16HuToHalfFloat,
	convertInt16SliceToHalfFloat,
	detectR16fLinearSupport,
	getInt16ToHalfLut,
	invalidateR16fProbeCache,
	isSoftwareWebGlRenderer,
	releaseInt16ToHalfLut,
	type CbctVolumeTextureFormat,
};

const DEFAULT_MAX_VRAM_BYTES_LOW_SPEC = 96 * 1024 * 1024;
const DEFAULT_MAX_VRAM_BYTES_NOMINAL = 256 * 1024 * 1024;
const activeUnifiedGlEngines = new Set<UnifiedCbctSharedGlEngine>();

export function disposeAllUnifiedCbctSharedGlEngines(): number {
	const snapshot = Array.from(activeUnifiedGlEngines);
	for (const engine of snapshot) {
		engine.dispose();
	}
	activeUnifiedGlEngines.clear();
	return snapshot.length;
}

export interface CbctSharedVolumeGpuHandle {
	readonly volumeId: string;
	readonly texture: WebGLTexture;
	readonly textureFormat: CbctVolumeTextureFormat;
	readonly uploadDim: {
		readonly width: number;
		readonly height: number;
		readonly depth: number;
	};
	readonly vramBytes: number;
	readonly affine: DicomAffineGeometryResult | null;
}

export interface CbctMinimalGlContext {
	readonly MAX_3D_TEXTURE_SIZE: number;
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
	readonly R16F: number;
	readonly RED: number;
	readonly HALF_FLOAT: number;
	readonly R16I: number;
	readonly RED_INTEGER: number;
	readonly SHORT: number;
	readonly NO_ERROR?: number | undefined;
	readonly RENDERER?: number | undefined;
	readonly canvas: unknown;
	isContextLost(): boolean;
	getParameter(pname: number): unknown;
	getError?: (() => number) | undefined;
	createTexture(): WebGLTexture | null;
	bindTexture(target: number, texture: WebGLTexture | null): void;
	texParameteri(target: number, pname: number, param: number): void;
	pixelStorei(pname: number, param: number): void;
	getExtension(name: string): unknown;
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
	deleteTexture(texture: WebGLTexture | null): void;
}

/**
 * UnifiedCbctSharedGlEngine:
 * Single WebGL2 VRAM owner per active CBCT volume under WebGlContextLeaseManager(1).
 * Prefers R16F (via 128KB INT16_TO_HALF_LUT) when OES_texture_float_linear is present
 * for hardware trilinear filtering; falls back cleanly to R16I (gl.SHORT).
 */
export class UnifiedCbctSharedGlEngine {
	private gl: CbctMinimalGlContext | null = null;
	private activeHandle: CbctSharedVolumeGpuHandle | null = null;
	private activeDataRef: Int16Array | null = null;
	private readonly leaseKey = "cbct-unified-shared-volume";

	public getActiveHandle(): CbctSharedVolumeGpuHandle | null {
		return this.activeHandle;
	}

	public ensureContext(canvas: {
		getContext(contextId: "webgl2", options?: unknown): CbctMinimalGlContext | null;
	}): CbctMinimalGlContext | null {
		if (this.gl && this.gl.canvas === canvas && !this.gl.isContextLost()) {
			return this.gl;
		}
		this.dispose();

		const acquired = webGlContextLeaseManager.acquireLease(
			this.leaseKey,
			() => {
				this.dispose();
			},
			"cbct-volume",
		);
		if (!acquired) return null;

		const ctx = canvas.getContext("webgl2", {
			alpha: true,
			antialias: false,
			depth: false,
			preserveDrawingBuffer: false,
			powerPreference: "high-performance",
			desynchronized: false,
		});
		if (!ctx) {
			webGlContextLeaseManager.releaseLease(this.leaseKey);
			return null;
		}
		this.gl = ctx;
		activeUnifiedGlEngines.add(this);
		return ctx;
	}

	public uploadOrGetVolume(
		gl: CbctMinimalGlContext,
		volume: CbctVoxelVolume,
		options?: {
			readonly lowSpecMode?: boolean | undefined;
			readonly affine?: DicomAffineGeometryResult | null | undefined;
			readonly isSoftwareFallback?: boolean | undefined;
		},
	): CbctSharedVolumeGpuHandle | null {
		if (!volume.data || volume.isDisposed) return null;
		if (gl.isContextLost()) {
			if (this.activeHandle) {
				this.activeHandle = null;
				this.activeDataRef = null;
			}
			return null;
		}
		if (
			this.activeHandle &&
			this.activeHandle.volumeId === volume.id &&
			this.activeDataRef === volume.data &&
			this.gl === gl
		) {
			return this.activeHandle;
		}

		if (this.activeHandle && this.gl && !this.gl.isContextLost()) {
			this.gl.deleteTexture(this.activeHandle.texture);
			this.activeHandle = null;
		}

		const budgetBytes = options?.lowSpecMode
			? DEFAULT_MAX_VRAM_BYTES_LOW_SPEC
			: DEFAULT_MAX_VRAM_BYTES_NOMINAL;
		const max3D = Number(gl.getParameter(gl.MAX_3D_TEXTURE_SIZE)) || 512;

		let data = volume.data;
		let w = volume.dimensions.width;
		let h = volume.dimensions.height;
		let d = volume.dimensions.depth;

		// CbctVramBudgetGuard: pyramidal 2x2x2 octave downsampling (step=4 builds from step=2)
		let factor = 1;
		while (
			(Math.max(w, h, d) > max3D || w * h * d * 2 > budgetBytes) &&
			factor < 8
		) {
			factor *= 2;
			const down = downsampleVolumeBoxFilter(
				data,
				{ width: w, height: h, depth: d },
				2,
				2,
				2,
			);
			data = down.data;
			w = down.width;
			h = down.height;
			d = down.depth;
		}

		const supportsHalfLinear = detectR16fLinearSupport(gl, {
			isSoftwareFallback: options?.isSoftwareFallback,
		});

		const texture = gl.createTexture();
		if (!texture) return null;

		gl.bindTexture(gl.TEXTURE_3D, texture);
		gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);

		let formatUsed: CbctVolumeTextureFormat = "R16I";
		let uploadSucceeded = false;
		try {
			if (supportsHalfLinear && uploadInt16VolumeAsR16fSlicewise(gl, w, h, d, data)) {
				formatUsed = "R16F";
				uploadSucceeded = true;
			} else {
				uploadInt16VolumeAsR16i(gl, w, h, d, data);
				formatUsed = "R16I";
				uploadSucceeded = true;
			}
		} catch (err: unknown) {
			// Safe fallback to R16I if half-float upload fails on driver
			clientLogger.warn(
				"[UnifiedCbctSharedGlEngine] R16F upload failed, falling back to R16I",
				err,
				{ module: "UnifiedCbctSharedGlEngine" },
			);
			try {
				uploadInt16VolumeAsR16i(gl, w, h, d, data);
				formatUsed = "R16I";
				uploadSucceeded = true;
			} catch (fallbackErr: unknown) {
				clientLogger.warn(
					"[UnifiedCbctSharedGlEngine] R16I fallback upload failed; releasing texture",
					fallbackErr,
					{ module: "UnifiedCbctSharedGlEngine" },
				);
			}
		}

		if (!uploadSucceeded) {
			gl.bindTexture(gl.TEXTURE_3D, null);
			gl.deleteTexture(texture);
			return null;
		}

		const affine =
			options?.affine !== undefined
				? options.affine
				: solveDicomAffineGeometry(
						[
							{
								sliceIndex: 0,
								imageOrientationPatient: volume.imageOrientationPatient,
								imagePositionPatient: [
									volume.originMm.x,
									volume.originMm.y,
									volume.originMm.z,
								],
								pixelSpacingMm: [volume.spacingMm.x, volume.spacingMm.y],
								sliceThicknessMm: volume.spacingMm.z,
								rows: volume.dimensions.height,
								columns: volume.dimensions.width,
							},
						],
						volume.dimensions,
					);

		this.gl = gl;
		activeUnifiedGlEngines.add(this);
		this.activeDataRef = volume.data;
		this.activeHandle = {
			volumeId: volume.id,
			texture,
			textureFormat: formatUsed,
			uploadDim: { width: w, height: h, depth: d },
			vramBytes: w * h * d * 2,
			affine,
		};
		return this.activeHandle;
	}

	public dispose(): void {
		activeUnifiedGlEngines.delete(this);
		if (this.gl) {
			invalidateR16fProbeCache(this.gl);
			if (this.activeHandle) {
				this.gl.deleteTexture(this.activeHandle.texture);
			}
			const lose: unknown = this.gl.getExtension("WEBGL_lose_context");
			if (typeof lose === "object" && lose !== null) {
				const loseFn: unknown = Reflect.get(lose, "loseContext");
				if (typeof loseFn === "function") {
					Reflect.apply(loseFn, lose, []);
				}
			}
		}
		this.activeHandle = null;
		this.activeDataRef = null;
		this.gl = null;
		webGlContextLeaseManager.releaseLease(this.leaseKey);
	}
}
