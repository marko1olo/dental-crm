/**
 * realDicomTypes.ts — Типы данных и утилиты прямого GPU-стриминга DICOM (Мандат 8b).
 */

import { isLowSpecDevice } from "../../../lib/hardwareCapabilities";
import { clientLogger } from "../../../services/logging/clientLogger";
import type { CbctVoxelVolume } from "../cbctMprMath";
import { formatBytesRu } from "../mpr/tools3dActions/tools3dGeometryAndFormat";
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

export class ResponseSizeLimitError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ResponseSizeLimitError";
	}
}

/** Formats a byte-limit overflow message in calm clinical Russian without repeating identical limit labels. */
export function formatByteLimitExceededRu(
	actualBytes: number,
	maxBytes: number,
	subjectRu = "Файл исследования",
): string {
	const limitLabel = formatBytesRu(maxBytes).replace(",00", "");
	const sizeLabel = formatBytesRu(actualBytes).replace(",00", "");
	const sizeDetail = sizeLabel !== limitLabel ? ` (${sizeLabel})` : "";
	return `${subjectRu} превышает лимит ${limitLabel}${sizeDetail}.`;
}

/** Cancels an unconsumed fetch response body safely and logs cancellation failures at debug level. */
export async function cancelResponseBodyQuietly(
	res: Response | null | undefined,
	context: string,
	logModule = "realDicomTypes",
): Promise<void> {
	if (!res?.body || res.bodyUsed || typeof res.body.cancel !== "function") {
		return;
	}
	try {
		await res.body.cancel();
	} catch (cancelErr: unknown) {
		clientLogger.debug(`[${logModule}] Failed to cancel response body (${context})`, cancelErr, {
			module: logModule,
		});
	}
}

function parseStrictContentLength(res: Response): number | null {
	const rawLengthHeader = res.headers?.get?.("content-length");
	if (!rawLengthHeader) return null;
	const trimmed = rawLengthHeader.trim();
	if (!/^\d+$/.test(trimmed)) return null;
	const parsedTotal = Number(trimmed);
	return Number.isSafeInteger(parsedTotal) && parsedTotal > 0 ? parsedTotal : null;
}

export async function readResponseArrayBufferWithProgress(
	res: Response,
	options?: {
		readonly signal?: AbortSignal | undefined;
		readonly maxBytes?: number | undefined;
		readonly limitLabel?: string | undefined;
		readonly onBytesProgress?: ((loadedBytes: number, totalBytes: number | null) => void) | undefined;
	},
): Promise<ArrayBuffer> {
	throwIfDicomAborted(options?.signal);
	const maxBytes =
		typeof options?.maxBytes === "number" &&
		Number.isFinite(options.maxBytes) &&
		options.maxBytes > 0
			? Math.floor(options.maxBytes)
			: null;
	const limitLabel = options?.limitLabel ?? "Файл исследования";
	const totalBytes = parseStrictContentLength(res);

	if (maxBytes !== null && totalBytes !== null && totalBytes > maxBytes) {
		const limitErr = new ResponseSizeLimitError(
			formatByteLimitExceededRu(totalBytes, maxBytes, limitLabel),
		);
		if (res.body && !res.bodyUsed && typeof res.body.cancel === "function") {
			try {
				await res.body.cancel(limitErr);
			} catch (cancelErr: unknown) {
				clientLogger.debug("[realDicomTypes] Body cancel rejected on content-length overflow", cancelErr, {
					module: "realDicomTypes",
				});
			}
		} else {
			const overflowReader = res.body?.getReader?.();
			if (overflowReader && typeof overflowReader.cancel === "function") {
				try {
					await overflowReader.cancel(limitErr);
				} catch (cancelErr: unknown) {
					clientLogger.debug("[realDicomTypes] Reader cancel rejected on content-length overflow", cancelErr, {
						module: "realDicomTypes",
					});
				}
			}
		}
		throw limitErr;
	}

	const reader = res.body?.getReader?.();
	if (!reader) {
		const buf = await res.arrayBuffer();
		throwIfDicomAborted(options?.signal);
		if (maxBytes !== null && buf.byteLength > maxBytes) {
			throw new ResponseSizeLimitError(
				formatByteLimitExceededRu(buf.byteLength, maxBytes, limitLabel),
			);
		}
		options?.onBytesProgress?.(buf.byteLength, totalBytes ?? buf.byteLength);
		return buf;
	}

	const chunks: Uint8Array[] = [];
	let loadedBytes = 0;
	let lastNotifyMs = 0;
	let shouldCancelOnExit = true;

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
			if (done) {
				shouldCancelOnExit = false;
				break;
			}
			if (value && value.byteLength > 0) {
				const nextLoadedBytes = loadedBytes + value.byteLength;
				if (maxBytes !== null && nextLoadedBytes > maxBytes) {
					const limitErr = new ResponseSizeLimitError(
						formatByteLimitExceededRu(nextLoadedBytes, maxBytes, limitLabel),
					);
					shouldCancelOnExit = false;
					if (typeof reader.cancel === "function") {
						try {
							await reader.cancel(limitErr);
						} catch (cancelErr: unknown) {
							clientLogger.debug("[realDicomTypes] Stream reader cancel rejected on overflow", cancelErr, {
								module: "realDicomTypes",
							});
						}
					}
					throw limitErr;
				}
				chunks.push(value);
				loadedBytes = nextLoadedBytes;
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
		if (shouldCancelOnExit && typeof reader.cancel === "function") {
			void reader.cancel().catch((cancelErr: unknown) => {
				clientLogger.debug("[realDicomTypes] Stream reader cancel rejected on exit", cancelErr, {
					module: "realDicomTypes",
				});
			});
		}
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
