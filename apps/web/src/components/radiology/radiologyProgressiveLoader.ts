/**
 * radiologyProgressiveLoader.ts — Прогрессивная подгрузка радиовизиографических снимков.
 *
 * Compliance: Mandates 8e, 8k, 8n (Instant Preview & Low-RAM 4GB Protection).
 * Modular decomposition <= 120 lines (Mandate 8b).
 */

import { isAbortError } from "../../lib/abortError.js";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import {
	cancelResponseBodyQuietly,
	readResponseArrayBufferWithProgress,
} from "./dicomLoader/realDicomTypes.js";
import { MAX_SINGLE_RVG_FILE_BYTES } from "./directRvgFileValidation.js";

export interface VisiographProgressiveConfig {
	readonly zoomThreshold?: number | undefined;
	readonly defaultWindowWidth?: number | undefined;
	readonly defaultWindowCenter?: number | undefined;
}

export interface ProgressiveScanState {
	readonly previewUrl: string;
	readonly raw16BitUrl?: string | undefined;
	readonly width: number;
	readonly height: number;
	is16BitLoaded: boolean;
	isLoading16Bit: boolean;
	raw16BitBuffer: Uint16Array | null;
}

export const DEFAULT_VISIOGRAPH_ZOOM_THRESHOLD = 1.25;

export function shouldLoad16BitBuffer(
	zoomLevel: number,
	threshold = DEFAULT_VISIOGRAPH_ZOOM_THRESHOLD,
): boolean {
	return zoomLevel > threshold;
}

export async function decodeVisiographPreview(previewUrl: string): Promise<HTMLImageElement> {
	if (typeof Image === "undefined") {
		throw new Error("decodeVisiographPreview requires a browser DOM environment with Image constructor");
	}
	return new Promise((resolve, reject) => {
		const img = new Image();
		img.crossOrigin = "anonymous";
		img.onload = () => {
			if (typeof img.decode === "function") {
				img.decode().then(() => resolve(img)).catch(() => resolve(img));
			} else {
				resolve(img);
			}
		};
		img.onerror = () => reject(new Error(`Failed to load visiograph preview from: ${previewUrl}`));
		img.src = previewUrl;
	});
}

export function convert16BitToRgbaImageData(
	raw16: Uint16Array,
	width: number,
	height: number,
	options?: {
		windowWidth?: number | undefined;
		windowCenter?: number | undefined;
		invert?: boolean | undefined;
	} | undefined,
): ImageData {
	const totalPixels = width * height;
	if (raw16.length < totalPixels) {
		throw new Error(
			`16-bit buffer length (${raw16.length}) is smaller than dimensions (${width}x${height} = ${totalPixels})`,
		);
	}

	const windowWidth = options?.windowWidth ?? 4096;
	const windowCenter = options?.windowCenter ?? 2048;
	const invert = Boolean(options?.invert);
	const minVal = windowCenter - windowWidth / 2;
	const maxVal = windowCenter + windowWidth / 2;
	const range = Math.max(1, maxVal - minVal);
	const rgbaBytes = new Uint8ClampedArray(totalPixels * 4);

	for (let i = 0; i < totalPixels; i++) {
		const rawVal = raw16[i] ?? 0;
		let normalized = ((rawVal - minVal) / range) * 255;
		let clamped = Math.max(0, Math.min(255, Math.round(normalized)));
		if (invert) clamped = 255 - clamped;

		const byteIdx = i * 4;
		rgbaBytes[byteIdx] = clamped;
		rgbaBytes[byteIdx + 1] = clamped;
		rgbaBytes[byteIdx + 2] = clamped;
		rgbaBytes[byteIdx + 3] = 255;
	}

	const ImgDataCtor = typeof ImageData !== "undefined" ? ImageData : null;

	if (ImgDataCtor) {
		return new ImgDataCtor(rgbaBytes, width, height);
	}
	throw new Error("convert16BitToRgbaImageData requires a browser DOM environment with ImageData constructor");
}

export class ProgressiveVisiographController {
	private state: ProgressiveScanState;
	private readonly zoomThreshold: number;
	private readonly maxRawBytes: number;
	private readonly rawBufferFetcher?: (() => Promise<Uint16Array | ArrayBuffer>) | undefined;
	private loadGeneration = 0;

	constructor(
		previewUrl: string,
		width: number,
		height: number,
		options?: {
			raw16BitUrl?: string | undefined;
			rawBufferFetcher?: (() => Promise<Uint16Array | ArrayBuffer>) | undefined;
			zoomThreshold?: number | undefined;
			maxRawBytes?: number | undefined;
		} | undefined,
	) {
		this.zoomThreshold = options?.zoomThreshold ?? DEFAULT_VISIOGRAPH_ZOOM_THRESHOLD;
		this.maxRawBytes =
			typeof options?.maxRawBytes === "number" &&
			Number.isFinite(options.maxRawBytes) &&
			options.maxRawBytes > 0
				? Math.floor(options.maxRawBytes)
				: MAX_SINGLE_RVG_FILE_BYTES;
		this.rawBufferFetcher = options?.rawBufferFetcher;
		this.state = {
			previewUrl,
			raw16BitUrl: options?.raw16BitUrl,
			width,
			height,
			is16BitLoaded: false,
			isLoading16Bit: false,
			raw16BitBuffer: null,
		};
	}

	public getState(): Readonly<ProgressiveScanState> {
		return this.state;
	}

	public async onZoomChanged(zoomLevel: number, signal?: AbortSignal): Promise<boolean> {
		if (
			signal?.aborted ||
			!shouldLoad16BitBuffer(zoomLevel, this.zoomThreshold) ||
			this.state.is16BitLoaded ||
			this.state.isLoading16Bit
		) {
			return false;
		}

		if (!this.rawBufferFetcher && !this.state.raw16BitUrl) {
			return false;
		}

		const generation = this.loadGeneration;
		this.state.isLoading16Bit = true;
		try {
			let buffer: Uint16Array;
			if (this.rawBufferFetcher) {
				const res = await this.rawBufferFetcher();
				if (signal?.aborted || generation !== this.loadGeneration) {
					if (generation === this.loadGeneration) {
						this.state.isLoading16Bit = false;
					}
					return false;
				}
				if (res.byteLength > this.maxRawBytes) {
					throw new Error("Размер 16-битного снимка превышает допустимый лимит.");
				}
				if (res instanceof Uint16Array) {
					buffer = res;
				} else {
					if (res.byteLength % 2 !== 0) {
						throw new Error("Получен повреждённый 16-битный снимок — неверный формат данных.");
					}
					buffer = new Uint16Array(res);
				}
			} else if (this.state.raw16BitUrl && typeof fetch === "function") {
				const res = await fetch(this.state.raw16BitUrl, {
					...(signal ? { signal } : {}),
					headers: denteClinicalReadHeaders(),
				});
				if (!res.ok) {
					await cancelResponseBodyQuietly(res, `HTTP ${res.status}`, "radiologyProgressiveLoader");
					throw new Error(`HTTP ${res.status} loading 16-bit buffer`);
				}
				if (signal?.aborted || generation !== this.loadGeneration) {
					await cancelResponseBodyQuietly(res, "aborted", "radiologyProgressiveLoader");
					if (generation === this.loadGeneration) {
						this.state.isLoading16Bit = false;
					}
					return false;
				}
				const arrayBuf = await readResponseArrayBufferWithProgress(res, {
					...(signal ? { signal } : {}),
					maxBytes: this.maxRawBytes,
					limitLabel: "16-битный снимок",
				});
				if (signal?.aborted || generation !== this.loadGeneration) {
					if (generation === this.loadGeneration) {
						this.state.isLoading16Bit = false;
					}
					return false;
				}
				if (arrayBuf.byteLength % 2 !== 0) {
					throw new Error("Получен повреждённый 16-битный снимок — неверный формат данных.");
				}
				buffer = new Uint16Array(arrayBuf);
			} else {
				this.state.isLoading16Bit = false;
				return false;
			}

			if (signal?.aborted || generation !== this.loadGeneration) {
				if (generation === this.loadGeneration) {
					this.state.isLoading16Bit = false;
				}
				return false;
			}

			this.state.raw16BitBuffer = buffer;
			this.state.is16BitLoaded = true;
			this.state.isLoading16Bit = false;
			return true;
		} catch (err: unknown) {
			if (isAbortError(err, signal)) {
				clientLogger.debug("[ProgressiveVisiographController] 16-bit buffer load aborted", err, {
					module: "radiologyProgressiveLoader",
				});
			} else {
				clientLogger.warn("[ProgressiveVisiographController] Failed to load 16-bit buffer", err, {
					module: "radiologyProgressiveLoader",
				});
			}
			if (generation === this.loadGeneration) {
				this.state.isLoading16Bit = false;
			}
			return false;
		}
	}

	public releaseRawBuffer(): void {
		this.loadGeneration += 1;
		this.state.raw16BitBuffer = null;
		this.state.is16BitLoaded = false;
		this.state.isLoading16Bit = false;
	}
}
