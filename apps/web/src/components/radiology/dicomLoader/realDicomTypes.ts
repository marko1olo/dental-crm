/**
 * realDicomTypes.ts — Типы данных и утилиты прямого GPU-стриминга DICOM (Мандат 8b).
 */

import { isLowSpecDevice } from "../../../lib/hardwareCapabilities";
import { clientLogger } from "../../../services/logging/clientLogger";
import type { CbctVoxelVolume } from "../cbctMprMath";
import type { CbctWorkerBridge } from "../mpr/cbctWorkerBridge";

export interface DicomStreamingUploadTarget {
	gl: WebGL2RenderingContext;
	texture: WebGLTexture;
	allocateStorage?: boolean;
}

export interface DicomVolumeIngestionOptions {
	onProgress?: ((percent: number, message: string) => void) | undefined;
	onSliceDecoded?: ((sliceIndex: number, totalSlices: number, sliceData: Int16Array) => void) | undefined;
	onProgressiveVolumeReady?: ((previewVolume: CbctVoxelVolume) => void) | undefined;
	gpuUploadTarget?: DicomStreamingUploadTarget | null | undefined;
	concurrency?: number | undefined;
	workerBridge?: CbctWorkerBridge | null | undefined;
	enableProgressiveLOD?: boolean | undefined;
	signal?: AbortSignal | undefined;
}

export function resolveAdaptiveDicomConcurrency(requested?: number): number {
	if (typeof requested === "number" && Number.isFinite(requested) && requested > 0) {
		return Math.max(1, Math.min(8, Math.round(requested)));
	}
	return isLowSpecDevice() ? 4 : 6;
}

export function createDicomAbortError(message = "Загрузка исследования отменена"): Error {
	if (typeof DOMException !== "undefined") {
		return new DOMException(message, "AbortError");
	}
	const err = new Error(message);
	err.name = "AbortError";
	return err;
}

export function throwIfDicomAborted(signal?: AbortSignal): void {
	if (signal?.aborted) {
		throw createDicomAbortError();
	}
}

export function formatLoadedMegabytesRu(bytes: number): string {
	const mb = bytes / (1024 * 1024);
	return mb >= 10 ? `${Math.round(mb)} МБ` : `${mb.toFixed(1)} МБ`;
}

export async function readResponseArrayBufferWithProgress(
	res: Response,
	options?: {
		readonly signal?: AbortSignal | undefined;
		readonly onBytesProgress?: ((loadedBytes: number, totalBytes: number | null) => void) | undefined;
	},
): Promise<ArrayBuffer> {
	throwIfDicomAborted(options?.signal);
	const rawLengthHeader = res.headers?.get?.("content-length");
	const parsedTotal = rawLengthHeader ? Number.parseInt(rawLengthHeader, 10) : Number.NaN;
	const totalBytes = Number.isFinite(parsedTotal) && parsedTotal > 0 ? parsedTotal : null;

	const reader = res.body?.getReader?.();
	if (!reader) {
		const buf = await res.arrayBuffer();
		throwIfDicomAborted(options?.signal);
		options?.onBytesProgress?.(buf.byteLength, totalBytes ?? buf.byteLength);
		return buf;
	}

	const chunks: Uint8Array[] = [];
	let loadedBytes = 0;
	let lastNotifyMs = 0;

	const onAbort = () => {
		void reader.cancel(createDicomAbortError()).catch((cancelErr: unknown) => {
			clientLogger.debug("[realDicomTypes] Stream reader cancel rejected on abort", cancelErr, {
				module: "realDicomTypes",
			});
		});
	};
	options?.signal?.addEventListener("abort", onAbort, { once: true });

	try {
		while (true) {
			throwIfDicomAborted(options?.signal);
			const { done, value } = await reader.read();
			if (done) break;
			if (value && value.byteLength > 0) {
				chunks.push(value);
				loadedBytes += value.byteLength;
				const now = typeof performance !== "undefined" ? performance.now() : Date.now();
				if (now - lastNotifyMs >= 80) {
					lastNotifyMs = now;
					options?.onBytesProgress?.(loadedBytes, totalBytes);
				}
			}
		}
		throwIfDicomAborted(options?.signal);
		options?.onBytesProgress?.(loadedBytes, totalBytes ?? loadedBytes);

		if (chunks.length === 1 && chunks[0]) {
			const single = chunks[0];
			if (single.byteOffset === 0 && single.byteLength === single.buffer.byteLength && single.buffer instanceof ArrayBuffer) {
				return single.buffer;
			}
		}
		const merged = new Uint8Array(loadedBytes);
		let offset = 0;
		for (const chunk of chunks) {
			merged.set(chunk, offset);
			offset += chunk.byteLength;
		}
		return merged.buffer;
	} finally {
		options?.signal?.removeEventListener("abort", onAbort);
	}
}

export async function yieldToEventLoop(): Promise<void> {
	await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

export function uploadSliceTo3dTexture(
	gl: WebGL2RenderingContext,
	targetZ: number,
	width: number,
	height: number,
	sliceData: Int16Array,
): void {
	gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
	gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, targetZ, width, height, 1, gl.RED_INTEGER, gl.SHORT, sliceData);
}
