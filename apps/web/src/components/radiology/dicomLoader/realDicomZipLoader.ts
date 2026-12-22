/**
 * realDicomZipLoader.ts — Асинхронная потоковая распаковка ZIP-архивов и серий DICOM.
 */

import * as fflate from "fflate";
import { clientLogger } from "../../../services/logging/clientLogger";
import type { CbctVoxelVolume } from "../cbctMprMath";
import {
	createDicomAbortError,
	type DicomVolumeIngestionOptions,
	resolveAdaptiveDicomConcurrency,
	throwIfDicomAborted,
	yieldToEventLoop,
} from "./realDicomTypes";
import { buildVolumeFromDicomBuffers } from "./realDicomVoxelIngestion";

export async function buildVolumeFromDicomFiles(
	files: File[],
	options?: ((percent: number, message: string) => void) | DicomVolumeIngestionOptions,
): Promise<CbctVoxelVolume> {
	if (!files || files.length === 0) throw new Error("Не передано ни одного файла DICOM для загрузки");
	const onProgress = typeof options === "function" ? options : options?.onProgress;
	const signal = typeof options === "object" ? options?.signal : undefined;
	throwIfDicomAborted(signal);
	const concurrency = resolveAdaptiveDicomConcurrency(
		typeof options === "object" ? options?.concurrency : undefined,
	);
	const total = files.length;
	const items: Array<{ buffer: ArrayBuffer; fileName?: string | undefined } | null> = new Array(total);
	let nextCursor = 0;
	let completed = 0;
	let lastUiMs = 0;

	const workers = Array.from({ length: Math.min(concurrency, total) }, async () => {
		while (true) {
			throwIfDicomAborted(signal);
			const idx = nextCursor++;
			if (idx >= total) return;
			const fileItem = files[idx];
			if (!fileItem) continue;
			const buf = await fileItem.arrayBuffer();
			throwIfDicomAborted(signal);
			items[idx] = { buffer: buf, fileName: fileItem.name };
			completed++;
			const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
			if (nowMs - lastUiMs >= 60 || completed === total || total <= 16) {
				lastUiMs = nowMs;
				const pct = Math.round((completed / total) * 35);
				onProgress?.(pct, `Читаем срезы КЛКТ: ${completed} из ${total} · ${pct}%`);
			}
		}
	});
	await Promise.all(workers);
	const chainedOptions: DicomVolumeIngestionOptions = {};
	if (typeof options === "object" && options !== null) {
		if (options.onSliceDecoded !== undefined) chainedOptions.onSliceDecoded = options.onSliceDecoded;
		if (options.onProgressiveVolumeReady !== undefined) chainedOptions.onProgressiveVolumeReady = options.onProgressiveVolumeReady;
		if (options.gpuUploadTarget !== undefined) chainedOptions.gpuUploadTarget = options.gpuUploadTarget;
		if (options.concurrency !== undefined) chainedOptions.concurrency = options.concurrency;
		if (options.workerBridge !== undefined) chainedOptions.workerBridge = options.workerBridge;
		if (options.enableProgressiveLOD !== undefined) chainedOptions.enableProgressiveLOD = options.enableProgressiveLOD;
		if (options.signal !== undefined) chainedOptions.signal = options.signal;
	}
	if (onProgress) {
		chainedOptions.onProgress = (subPct, msg) => onProgress(Math.round(35 + subPct * 0.65), msg);
	}
	const readyItems: Array<{ buffer: ArrayBuffer; fileName?: string | undefined }> = [];
	for (let i = 0; i < total; i++) {
		const slot = items[i];
		if (slot) readyItems.push(slot);
		items[i] = null;
	}
	const volume = await buildVolumeFromDicomBuffers(readyItems, chainedOptions);
	readyItems.length = 0;
	return volume;
}

const DEFAULT_ZIP_CHUNK_SIZE = 2 * 1024 * 1024;

export interface StreamUnzipDicomZipOptions {
	readonly shouldIncludeEntry?: ((fileName: string) => boolean) | undefined;
	readonly onEntry: (fileName: string, data: Uint8Array) => void | Promise<void>;
	readonly onProgress?: ((loadedBytes: number, totalBytes: number, entryCount: number) => void) | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly chunkSizeBytes?: number | undefined;
}

function isDicomEntry(name: string): boolean {
	const l = name.toLowerCase();
	if (
		l.endsWith("/") ||
		l.includes("__macosx") ||
		l.includes("/._") ||
		l.includes("\\._") ||
		l.startsWith("._") ||
		l.endsWith(".ds_store") ||
		l.endsWith("thumbs.db") ||
		l.endsWith("desktop.ini") ||
		name.toUpperCase().includes("DICOMDIR")
	) {
		return false;
	}
	return l.endsWith(".dcm") || l.endsWith(".dicom") || !l.includes(".");
}

function materializeStandaloneUint8Array(chunks: Uint8Array[]): Uint8Array {
	if (chunks.length === 1 && chunks[0]) {
		const only = chunks[0];
		if (
			only.byteOffset === 0 &&
			only.byteLength === only.buffer.byteLength &&
			only.buffer instanceof ArrayBuffer
		) {
			return only;
		}
		const copy = new Uint8Array(only.byteLength);
		copy.set(only);
		return copy;
	}
	let totalLen = 0;
	for (const c of chunks) {
		totalLen += c.length;
	}
	const out = new Uint8Array(totalLen);
	let offset = 0;
	for (const c of chunks) {
		out.set(c, offset);
		offset += c.length;
	}
	return out;
}

function toStandaloneArrayBuffer(data: Uint8Array): ArrayBuffer {
	if (
		data.byteOffset === 0 &&
		data.byteLength === data.buffer.byteLength &&
		data.buffer instanceof ArrayBuffer
	) {
		return data.buffer;
	}
	const copy = new Uint8Array(data.byteLength);
	copy.set(data);
	return copy.buffer;
}

function getBlobStreamReader(source: Blob): ReadableStreamDefaultReader<Uint8Array> | null {
	if (typeof source.stream === "function") {
		return source.stream().getReader();
	}
	return null;
}

/**
 * Streams a ZIP archive entry-by-entry through `fflate.Unzip` without loading the
 * full compressed archive or an entire unpacked dictionary into RAM at once.
 */
export async function streamUnzipDicomZip(
	source: ArrayBuffer | Blob,
	options: StreamUnzipDicomZipOptions,
): Promise<{ readonly totalEntries: number; readonly processedEntries: number }> {
	const { shouldIncludeEntry, onEntry, onProgress, signal } = options;
	const chunkSize = Math.max(64 * 1024, options.chunkSizeBytes ?? DEFAULT_ZIP_CHUNK_SIZE);
	const totalBytes = source instanceof Blob ? source.size : source.byteLength;
	throwIfDicomAborted(signal);

	let totalEntries = 0;
	let processedEntries = 0;

	await new Promise<void>((resolve, reject) => {
		const unzipper = new fflate.Unzip();
		try {
			unzipper.register(fflate.AsyncUnzipInflate);
		} catch (registerErr) {
			clientLogger.debug("[realDicomZipLoader] AsyncUnzipInflate unavailable, using sync UnzipInflate", registerErr, {
				module: "realDicomZipLoader",
			});
			unzipper.register(fflate.UnzipInflate);
		}

		let activeTasks = 0;
		let streamEnded = false;
		let settled = false;
		let activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null;

		const cancelReaderQuietly = () => {
			if (!activeReader) return;
			const reader = activeReader;
			activeReader = null;
			void reader.cancel(createDicomAbortError()).catch((cancelErr: unknown) => {
				clientLogger.debug("[realDicomZipLoader] Stream reader cancel rejected", cancelErr, {
					module: "realDicomZipLoader",
				});
			});
		};

		const cleanupAbort = () => {
			if (signal) {
				signal.removeEventListener("abort", onAbort);
			}
		};

		const fail = (err: unknown) => {
			if (settled) return;
			settled = true;
			cleanupAbort();
			cancelReaderQuietly();
			reject(err instanceof Error ? err : new Error(String(err)));
		};

		const checkDone = () => {
			if (!settled && streamEnded && activeTasks === 0) {
				settled = true;
				cleanupAbort();
				activeReader = null;
				resolve();
			}
		};

		const onAbort = () => {
			fail(createDicomAbortError());
		};
		signal?.addEventListener("abort", onAbort, { once: true });

		unzipper.onfile = (file: fflate.UnzipFile) => {
			if (settled) return;
			totalEntries += 1;
			if (shouldIncludeEntry && !shouldIncludeEntry(file.name)) {
				return;
			}
			activeTasks += 1;
			let chunks: Uint8Array[] = [];
			file.ondata = (err: fflate.FlateError | null, chunk: Uint8Array, final: boolean) => {
				if (settled) {
					chunks = [];
					return;
				}
				if (signal?.aborted) {
					chunks = [];
					activeTasks -= 1;
					fail(createDicomAbortError());
					return;
				}
				if (err) {
					chunks = [];
					activeTasks -= 1;
					fail(err);
					return;
				}
				if (chunk && chunk.length > 0) {
					chunks.push(chunk);
				}
				if (final) {
					const entryData = materializeStandaloneUint8Array(chunks);
					chunks = [];
					try {
						const maybePromise = onEntry(file.name, entryData);
						if (maybePromise && typeof maybePromise.then === "function") {
							void maybePromise.then(
								() => {
									processedEntries += 1;
									activeTasks -= 1;
									checkDone();
								},
								(entryErr: unknown) => {
									activeTasks -= 1;
									fail(entryErr);
								},
							);
							return;
						}
						processedEntries += 1;
					} catch (entryErr) {
						activeTasks -= 1;
						fail(entryErr);
						return;
					}
					activeTasks -= 1;
					checkDone();
				}
			};
			try {
				file.start();
			} catch (startErr) {
				chunks = [];
				activeTasks -= 1;
				fail(startErr);
			}
		};

		const pump = async () => {
			if (source instanceof Blob) {
				const reader = getBlobStreamReader(source);
				if (reader) {
					activeReader = reader;
					let loadedBytes = 0;
					try {
						while (!settled) {
							throwIfDicomAborted(signal);
							const { done, value } = await reader.read();
							if (settled) break;
							if (done) {
								unzipper.push(new Uint8Array(0), true);
								break;
							}
							if (value && value.byteLength > 0) {
								unzipper.push(value, false);
								loadedBytes += value.byteLength;
								onProgress?.(loadedBytes, totalBytes, processedEntries);
								await yieldToEventLoop();
							}
						}
					} finally {
						if (activeReader === reader) {
							activeReader = null;
						}
						reader.releaseLock();
					}
				} else {
					if (totalBytes === 0) {
						unzipper.push(new Uint8Array(0), true);
					} else {
						for (let offset = 0; offset < totalBytes && !settled; offset += chunkSize) {
							throwIfDicomAborted(signal);
							const end = Math.min(offset + chunkSize, totalBytes);
							const chunkBuf = await source.slice(offset, end).arrayBuffer();
							if (settled) break;
							unzipper.push(new Uint8Array(chunkBuf), end >= totalBytes);
							onProgress?.(end, totalBytes, processedEntries);
							await yieldToEventLoop();
						}
					}
				}
			} else {
				let zipBytes: Uint8Array | null = new Uint8Array(source);
				if (totalBytes === 0) {
					unzipper.push(new Uint8Array(0), true);
				} else {
					for (let offset = 0; offset < totalBytes && !settled; offset += chunkSize) {
						throwIfDicomAborted(signal);
						const end = Math.min(offset + chunkSize, totalBytes);
						unzipper.push(zipBytes.subarray(offset, end), end >= totalBytes);
						onProgress?.(end, totalBytes, processedEntries);
						await yieldToEventLoop();
					}
				}
				zipBytes = null;
			}
			streamEnded = true;
			checkDone();
		};

		void pump().catch(fail);
	});

	return { totalEntries, processedEntries };
}

export async function buildVolumeFromDicomZip(
	zipSource: ArrayBuffer | Blob,
	options?: ((percent: number, message: string) => void) | DicomVolumeIngestionOptions,
): Promise<CbctVoxelVolume> {
	const onProgress = typeof options === "function" ? options : options?.onProgress;
	const signal = typeof options === "object" ? options?.signal : undefined;
	throwIfDicomAborted(signal);
	onProgress?.(2, "Распаковка архива КТ…");

	const items: Array<{ buffer: ArrayBuffer; fileName: string }> = [];
	try {
		await streamUnzipDicomZip(zipSource, {
			shouldIncludeEntry: isDicomEntry,
			signal,
			onEntry: (fileName, data) => {
				items.push({ buffer: toStandaloneArrayBuffer(data), fileName });
			},
			onProgress: (loadedBytes, totalBytes, entryCount) => {
				const denom = Math.max(1, totalBytes);
				const pct = Math.min(35, Math.round(5 + (loadedBytes / denom) * 30));
				onProgress?.(pct, `Распаковка архива КТ: ${pct}% (срезов: ${entryCount})`);
			},
		});
	} catch (err) {
		items.length = 0;
		throw err;
	}

	if (items.length === 0) throw new Error("В переданном ZIP-архиве не найдено файлов DICOM (.dcm)");
	onProgress?.(35, `Распаковано ${items.length} срезов КТ. Построение 3D объема...`);

	const chainedOptions: DicomVolumeIngestionOptions = typeof options === "object" && options !== null ? { ...options } : {};
	chainedOptions.onProgress = (subPct, msg) => onProgress?.(Math.round(35 + subPct * 0.65), msg);

	try {
		return await buildVolumeFromDicomBuffers(items, chainedOptions);
	} finally {
		items.length = 0;
	}
}
