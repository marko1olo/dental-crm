/**
 * realDicomWebClient.ts — Загрузка серий КЛКТ из PACS через DICOMweb WADO-RS (Мандат 8b).
 */

import { unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { getDenteAuthHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import type { CbctVoxelVolume } from "../cbctMprMath";
import type { CbctWorkerBridge } from "../mpr/cbctWorkerBridge";
import type { DicomStreamingUploadTarget, DicomVolumeIngestionOptions } from "./realDicomTypes";
import {
	ResponseSizeLimitError,
	cancelResponseBodyQuietly,
	createDicomAbortError,
	formatLoadedMegabytesRu,
	readResponseArrayBufferWithProgress,
	resolveAdaptiveDicomConcurrency,
	throwIfDicomAborted,
} from "./realDicomTypes";
import { buildVolumeFromDicomBuffers } from "./realDicomVoxelIngestion";
import { MAX_SINGLE_DICOM_FILE_BYTES } from "./realDicomZipLoader";

function getViteApiUrl(): string {
	try {
		if (typeof import.meta !== "undefined" && import.meta.env && typeof import.meta.env.VITE_API_URL === "string") {
			return import.meta.env.VITE_API_URL;
		}
	} catch (err) {
		clientLogger.warn("[realDicomWebClient] VITE_API_URL unavailable", err, {
			module: "realDicomWebClient",
		});
	}
	return "";
}

export function buildDicomwebWadoUrl(studyUid: string, seriesUid: string, instanceUid: string, baseUrl?: string): string {
	const apiBase = (baseUrl ?? getViteApiUrl()).replace(/\/+$/, "");
	return `${apiBase}/api/dicomweb/studies/${encodeURIComponent(studyUid)}/series/${encodeURIComponent(seriesUid)}/instances/${encodeURIComponent(instanceUid)}`;
}

export function buildCornerstoneWadoImageId(studyUid: string, seriesUid: string, instanceUid: string, baseUrl?: string): string {
	return `wadouri:${buildDicomwebWadoUrl(studyUid, seriesUid, instanceUid, baseUrl)}`;
}

export interface DicomInstanceCacheEntry {
	readonly etag: string;
	readonly buffer: ArrayBuffer;
}

export interface DicomInstanceCacheAdapter {
	get(url: string): Promise<DicomInstanceCacheEntry | null> | DicomInstanceCacheEntry | null;
	set(url: string, entry: DicomInstanceCacheEntry): Promise<void> | void;
}

export async function buildVolumeFromDicomweb(
	studyUid: string,
	seriesUid: string,
	options?: {
		onProgress?: (percent: number, message: string) => void;
		headers?: Record<string, string>;
		baseUrl?: string;
		onProgressiveVolumeReady?: (previewVolume: CbctVoxelVolume) => void;
		workerBridge?: CbctWorkerBridge | null;
		enableProgressiveLOD?: boolean;
		gpuUploadTarget?: DicomStreamingUploadTarget | null;
		concurrency?: number;
		signal?: AbortSignal | undefined;
		fetchFn?: typeof fetch | undefined;
		skipCorruptSlices?: boolean | undefined;
		etagCache?: DicomInstanceCacheAdapter | undefined;
	},
): Promise<CbctVoxelVolume> {
	const onProgress = options?.onProgress;
	const callerSignal = options?.signal;
	const fetchImpl = options?.fetchFn ?? fetch;
	throwIfDicomAborted(callerSignal);

	onProgress?.(5, "Читаем данные исследования…");
	const apiBase = (options?.baseUrl ?? getViteApiUrl()).replace(/\/+$/, "");
	const defaultAuth = getDenteAuthHeaders();
	const headers: Record<string, string> = { ...defaultAuth, ...(options?.headers ?? {}) };

	const metaUrl = `${apiBase}/api/dicomweb/studies/${encodeURIComponent(studyUid)}/series/${encodeURIComponent(seriesUid)}/metadata`;
	const metaRes = await fetchImpl(metaUrl, {
		headers: { Accept: "application/dicom+json", ...headers },
		...(callerSignal ? { signal: callerSignal } : {}),
	});
	if (!metaRes.ok) {
		await cancelResponseBodyQuietly(metaRes, `metadata HTTP ${metaRes.status}`, "realDicomWebClient");
		throw new Error(`Не удалось получить данные исследования (HTTP ${metaRes.status})`);
	}

	const rawMetaJson: unknown = unwrapApiEnvelope(await metaRes.json());
	if (!Array.isArray(rawMetaJson) || rawMetaJson.length === 0) throw new Error("В исследовании не найдено снимков КЛКТ");

	const validEntries: Array<{ sopUid: string; index: number }> = [];
	for (let i = 0; i < rawMetaJson.length; i++) {
		const item: unknown = rawMetaJson[i];
		if (!item || typeof item !== "object") continue;
		const tag = Reflect.get(item, "00080018");
		if (!tag || typeof tag !== "object") continue;
		const values = Reflect.get(tag, "Value");
		if (!Array.isArray(values)) continue;
		const sopUidCandidate = values[0];
		if (typeof sopUidCandidate === "string" && sopUidCandidate.length > 0) {
			validEntries.push({ sopUid: sopUidCandidate, index: i });
		}
	}
	if (validEntries.length === 0) throw new Error("В исследовании не найдено снимков КЛКТ");

	const total = validEntries.length;
	const concurrency = resolveAdaptiveDicomConcurrency(options?.concurrency);
	const items: Array<{ buffer: ArrayBuffer; fileName: string } | undefined> = new Array(total);
	let completedCount = 0;
	let loadedSuccessCount = 0;
	let failedCount = 0;
	let sizeLimitFailedCount = 0;
	let firstSizeLimitIndex = Number.POSITIVE_INFINITY;
	let firstSizeLimitError: Error | null = null;
	let currentIndex = 0;
	let lastProgressUiMs = 0;

	const poolController = new AbortController();
	const abortPool = () => poolController.abort(createDicomAbortError());
	callerSignal?.addEventListener("abort", abortPool, { once: true });

	const workerCount = Math.min(concurrency, total);
	const workers = Array.from({ length: workerCount }, async () => {
		while (true) {
			throwIfDicomAborted(poolController.signal);
			const taskIndex = currentIndex++;
			if (taskIndex >= total) return;
			const entry = validEntries[taskIndex];
			if (!entry) continue;
			const frameUrl = `${apiBase}/api/dicomweb/studies/${encodeURIComponent(studyUid)}/series/${encodeURIComponent(seriesUid)}/instances/${encodeURIComponent(entry.sopUid)}`;
			try {
				const cached = options?.etagCache ? await options.etagCache.get(frameUrl) : null;
				const requestHeaders: Record<string, string> = { Accept: "application/dicom", ...headers };
				if (cached?.etag) {
					requestHeaders["If-None-Match"] = cached.etag;
				}
				const frameRes = await fetchImpl(frameUrl, {
					headers: requestHeaders,
					signal: poolController.signal,
				});
				if (frameRes.status === 304 && cached) {
					items[taskIndex] = { buffer: cached.buffer, fileName: `${entry.sopUid}.dcm` };
					loadedSuccessCount++;
				} else {
					if (!frameRes.ok) {
						await cancelResponseBodyQuietly(frameRes, `slice HTTP ${frameRes.status}`, "realDicomWebClient");
						throw new Error(`Ошибка загрузки среза (${entry.sopUid}): HTTP ${frameRes.status}`);
					}
					if (poolController.signal.aborted) {
						await cancelResponseBodyQuietly(frameRes, "slice aborted", "realDicomWebClient");
						throwIfDicomAborted(poolController.signal);
					}
					const buf = await readResponseArrayBufferWithProgress(frameRes, {
						signal: poolController.signal,
						maxBytes: MAX_SINGLE_DICOM_FILE_BYTES,
						limitLabel: total === 1 ? "Снимок КЛКТ" : `Срез КЛКТ №${taskIndex + 1}`,
						...(total === 1
							? {
									onBytesProgress: (loadedBytes, totalBytes) => {
										if (totalBytes && totalBytes > 0) {
											const pct = 10 + Math.round((loadedBytes / totalBytes) * 35);
											onProgress?.(pct, `Загружаем снимок: ${pct}% (${formatLoadedMegabytesRu(loadedBytes)})`);
										} else {
											onProgress?.(0, `Загружаем снимок: ${formatLoadedMegabytesRu(loadedBytes)}…`);
										}
									},
							  }
							: {}),
					});
					const responseEtag = frameRes.headers?.get?.("etag");
					if (options?.etagCache && responseEtag) {
						await options.etagCache.set(frameUrl, { etag: responseEtag, buffer: buf });
					}
					items[taskIndex] = { buffer: buf, fileName: `${entry.sopUid}.dcm` };
					loadedSuccessCount++;
				}
			} catch (sliceErr: unknown) {
				if (poolController.signal.aborted || (sliceErr instanceof Error && sliceErr.name === "AbortError")) {
					throw sliceErr;
				}
				if (options?.skipCorruptSlices) {
					failedCount++;
					if (
						sliceErr instanceof ResponseSizeLimitError ||
						(sliceErr instanceof Error && sliceErr.name === "ResponseSizeLimitError")
					) {
						sizeLimitFailedCount++;
						if (taskIndex < firstSizeLimitIndex) {
							firstSizeLimitIndex = taskIndex;
							firstSizeLimitError = sliceErr;
						}
					}
					clientLogger.warn("[realDicomWebClient] Slice download failed and skipped", sliceErr, {
						sopUid: entry.sopUid,
					});
				} else {
					abortPool();
					throw sliceErr;
				}
			} finally {
				completedCount++;
			}

			if (total > 1) {
				const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
				if (nowMs - lastProgressUiMs >= 60 || completedCount === total || total <= 32) {
					lastProgressUiMs = nowMs;
					const pct = 10 + Math.round((completedCount / total) * 35);
					onProgress?.(pct, `Загружаем срезы: ${completedCount} из ${total} · ${pct}%`);
				}
			}
		}
	});

	try {
		await Promise.all(workers);
	} finally {
		callerSignal?.removeEventListener("abort", abortPool);
	}

	const readyItems: Array<{ buffer: ArrayBuffer; fileName: string }> = [];
	for (let i = 0; i < total; i++) {
		const slot = items[i];
		if (slot) readyItems.push(slot);
		items[i] = undefined;
	}
	if (readyItems.length === 0) {
		if (firstSizeLimitError) {
			const otherFailedCount = failedCount - sizeLimitFailedCount;
			if (otherFailedCount <= 0) {
				throw firstSizeLimitError;
			}
			const baseMsg = firstSizeLimitError.message.trim() || "Файл исследования превышает допустимый размер.";
			throw new ResponseSizeLimitError(
				`${baseMsg} Остальные срезы не загрузились (${otherFailedCount}).`,
			);
		}
		throw new Error(
			failedCount > 0
				? "Не удалось загрузить ни одного среза КЛКТ — проверьте соединение с сервером."
				: "В исследовании не найдено снимков КЛКТ",
		);
	}

	const ingestionOptions: DicomVolumeIngestionOptions = {
		onProgress: onProgress
			? (subPct, msg) => onProgress(45 + Math.round(subPct * 0.55), msg)
			: undefined,
		onProgressiveVolumeReady: options?.onProgressiveVolumeReady,
		workerBridge: options?.workerBridge,
		enableProgressiveLOD: options?.enableProgressiveLOD,
		gpuUploadTarget: options?.gpuUploadTarget,
		...(callerSignal ? { signal: callerSignal } : {}),
	};
	const volume = await buildVolumeFromDicomBuffers(readyItems, ingestionOptions);
	readyItems.length = 0;
	return volume;
}
