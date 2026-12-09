import { downsampleVolumeBoxFilter } from "@dental/shared";
import { solveDicomAffineGeometry, type DicomAffineGeometryResult } from "@dental/shared/radiology";
import { webGlContextLeaseManager } from "../../../imaging/webgl/WebGlContextLeaseManager";
import type { CbctVoxelVolume } from "../../cbctMprMath";

const DEFAULT_MAX_VRAM_BYTES_LOW_SPEC = 96 * 1024 * 1024;
const DEFAULT_MAX_VRAM_BYTES_NOMINAL = 256 * 1024 * 1024;

/**
 * 128 KB IEEE-754 float16 lookup table mapping signed Int16 HU values (index = u16 bits)
 * to half-float uint16 representations for hardware-trilinear R16F 3D textures.
 */
let cachedInt16ToHalfLut: Uint16Array | null = null;

function floatToHalfBits(val: number): number {
	if (val === 0) return 0;
	const sign = val < 0 ? 0x8000 : 0;
	const absVal = Math.abs(val);
	if (absVal >= 65504) return sign | 0x7bff;
	const f32 = new Float32Array(1);
	const u32 = new Uint32Array(f32.buffer);
	f32[0] = absVal;
	const bits = u32[0] ?? 0;
	const exp = ((bits >> 23) & 0xff) - 127 + 15;
	const mant = (bits >> 13) & 0x3ff;
	if (exp <= 0) return sign;
	if (exp >= 31) return sign | 0x7c00;
	return sign | (exp << 10) | mant;
}

export function getInt16ToHalfLut(): Uint16Array {
	if (cachedInt16ToHalfLut) return cachedInt16ToHalfLut;
	const lut = new Uint16Array(65536);
	for (let u = 0; u < 65536; u++) {
		const signed = u >= 32768 ? u - 65536 : u;
		lut[u] = floatToHalfBits(signed);
	}
	cachedInt16ToHalfLut = lut;
	return lut;
}

export function convertInt16HuToHalfFloat(src: Int16Array): Uint16Array {
	const lut = getInt16ToHalfLut();
	const out = new Uint16Array(src.length);
	for (let i = 0; i < src.length; i++) {
		const signed = src[i] ?? 0;
		out[i] = lut[signed & 0xffff] ?? 0;
	}
	return out;
}

export interface CbctSharedVolumeGpuHandle {
	readonly volumeId: string;
	readonly texture: WebGLTexture;
	readonly textureFormat: "R16F" | "R16I";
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
	readonly canvas: unknown;
	isContextLost(): boolean;
	getParameter(pname: number): unknown;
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
			preserveDrawingBuffer: true,
			powerPreference: "high-performance",
			desynchronized: false,
		});
		if (!ctx) {
			webGlContextLeaseManager.releaseLease(this.leaseKey);
			return null;
		}
		this.gl = ctx;
		return ctx;
	}

	public uploadOrGetVolume(
		gl: CbctMinimalGlContext,
		volume: CbctVoxelVolume,
		options?: { readonly lowSpecMode?: boolean | undefined; readonly affine?: DicomAffineGeometryResult | null | undefined },
	): CbctSharedVolumeGpuHandle | null {
		if (!volume.data || volume.isDisposed) return null;
		if (
			this.activeHandle &&
			this.activeHandle.volumeId === volume.id &&
			this.activeDataRef === volume.data
		) {
			return this.activeHandle;
		}

		if (this.activeHandle && this.gl) {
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

		// CbctVramBudgetGuard: downsample if dimensions or byte budget exceed safe VRAM ceiling
		let factor = 1;
		while (
			(Math.max(w, h, d) > max3D || w * h * d * 2 > budgetBytes) &&
			factor < 4
		) {
			factor *= 2;
			const down = downsampleVolumeBoxFilter(
				volume.data,
				volume.dimensions,
				factor,
				factor,
				factor,
			);
			data = down.data;
			w = down.width;
			h = down.height;
			d = down.depth;
		}

		const texture = gl.createTexture();
		if (!texture) return null;

		const supportsHalfLinear = Boolean(
			gl.getExtension("OES_texture_float_linear") ||
				gl.getExtension("OES_texture_half_float_linear"),
		);

		gl.bindTexture(gl.TEXTURE_3D, texture);
		gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);

		let formatUsed: "R16F" | "R16I" = "R16I";
		try {
			if (supportsHalfLinear && typeof gl.HALF_FLOAT === "number") {
				const halfData = convertInt16HuToHalfFloat(data);
				gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
				gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
				gl.texImage3D(
					gl.TEXTURE_3D,
					0,
					gl.R16F,
					w,
					h,
					d,
					0,
					gl.RED,
					gl.HALF_FLOAT,
					halfData,
				);
				formatUsed = "R16F";
			} else {
				gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
				gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
				gl.texImage3D(
					gl.TEXTURE_3D,
					0,
					gl.R16I,
					w,
					h,
					d,
					0,
					gl.RED_INTEGER,
					gl.SHORT,
					data,
				);
				formatUsed = "R16I";
			}
		} catch {
			// Safe fallback to R16I if half-float upload fails on driver
			gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
			gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
			gl.texImage3D(
				gl.TEXTURE_3D,
				0,
				gl.R16I,
				w,
				h,
				d,
				0,
				gl.RED_INTEGER,
				gl.SHORT,
				data,
			);
			formatUsed = "R16I";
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
		if (this.gl) {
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
