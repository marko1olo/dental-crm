/**
 * realDicomZipLoader.ts — Асинхронная потоковая распаковка ZIP-архивов и серий DICOM.
 */

import * as fflate from "fflate";
import { isPlainRecord } from "../../../utils/typeGuards";
import type { CbctVoxelVolume } from "../cbctMprMath";
import {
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
	if (typeof options === "object" && isPlainRecord(options)) {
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

function isDicomEntry(name: string): boolean {
	const l = name.toLowerCase();
	return !l.includes("__macosx") && !l.startsWith("._") && !name.toUpperCase().includes("DICOMDIR") && (l.endsWith(".dcm") || l.endsWith(".dicom") || !l.includes("."));
}

export async function buildVolumeFromDicomZip(
	zipBuffer: ArrayBuffer,
	options?: ((percent: number, message: string) => void) | DicomVolumeIngestionOptions,
): Promise<CbctVoxelVolume> {
	const onProgress = typeof options === "function" ? options : options?.onProgress;
	const signal = typeof options === "object" ? options?.signal : undefined;
	throwIfDicomAborted(signal);
	onProgress?.(2, "Распаковка архива КТ…");

	const zipBytes = new Uint8Array(zipBuffer);
	const totalBytes = zipBytes.length;
	const items: Array<{ buffer: ArrayBuffer; fileName: string }> = [];

	await new Promise<void>((resolve, reject) => {
		const unzipper = new fflate.Unzip();
		try { unzipper.register(fflate.AsyncUnzipInflate); } catch { unzipper.register(fflate.UnzipInflate); }

		let activeFiles = 0;
		let streamEnded = false;
		const checkDone = () => { if (streamEnded && activeFiles === 0) resolve(); };

		unzipper.onfile = (file: fflate.UnzipFile) => {
			if (!isDicomEntry(file.name)) return;
			activeFiles++;
			let chunks: Uint8Array[] = [];
			file.ondata = (err: fflate.FlateError | null, chunk: Uint8Array, final: boolean) => {
				if (signal?.aborted) { activeFiles--; chunks = []; reject(err ?? new Error("Загрузка исследования отменена")); return; }
				if (err) { activeFiles--; chunks = []; reject(err); return; }
				if (chunk?.length) chunks.push(chunk);
				if (final) {
					let buffer: ArrayBuffer;
					if (chunks.length === 1 && chunks[0]) {
						const only = chunks[0];
						if (only.byteOffset === 0 && only.byteLength === only.buffer.byteLength && only.buffer instanceof ArrayBuffer) {
							buffer = only.buffer;
						} else {
							const copy = new Uint8Array(only.byteLength);
							copy.set(only);
							buffer = copy.buffer;
						}
					} else {
						const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
						const u8 = new Uint8Array(totalLen);
						let offset = 0;
						for (const c of chunks) { u8.set(c, offset); offset += c.length; }
						buffer = u8.buffer;
					}
					items.push({ buffer, fileName: file.name });
					chunks = [];
					activeFiles--;
					checkDone();
				}
			};
			file.start();
		};

		const CHUNK_SIZE = 2 * 1024 * 1024;
		(async () => {
			for (let offset = 0; offset < totalBytes; offset += CHUNK_SIZE) {
				throwIfDicomAborted(signal);
				const end = Math.min(offset + CHUNK_SIZE, totalBytes);
				unzipper.push(zipBytes.subarray(offset, end), end >= totalBytes);
				const pct = Math.round(5 + (end / Math.max(1, totalBytes)) * 30);
				onProgress?.(pct, `Распаковка архива КТ: ${pct}% (срезов: ${items.length})`);
				await yieldToEventLoop();
			}
			streamEnded = true;
			checkDone();
		})().catch(reject);
	});

	if (items.length === 0) throw new Error("В переданном ZIP-архиве не найдено файлов DICOM (.dcm)");
	onProgress?.(35, `Распаковано ${items.length} срезов КТ. Построение 3D объема...`);

	const chainedOptions: DicomVolumeIngestionOptions = typeof options === "object" && options !== null ? { ...options } : {};
	chainedOptions.onProgress = (subPct, msg) => onProgress?.(Math.round(35 + subPct * 0.65), msg);

	const volume = await buildVolumeFromDicomBuffers(items, chainedOptions);
	items.length = 0;
	return volume;
}
