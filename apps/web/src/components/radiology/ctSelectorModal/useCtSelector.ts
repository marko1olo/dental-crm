import { useCallback, useEffect, useRef, useState } from "react";
import { showToast } from "../../GlobalToast";
import { fetchImagingStudiesApi } from "../../../services/imagingApi";
import { isAbortError } from "../../../lib/abortError";
import { logger } from "../../../utils/logger";
import {
	getDicomImageLoader,
	purgeDicomImageLoader,
} from "../../dicom/archiveUploader/dicomStowUploader";
import {
	isDicomEntry,
	isDicomdirEntry,
	sortDicomEntries,
} from "../../dicom/dicomArchiveFilter";
import { trackCbctObjectUrl, untrackCbctObjectUrl } from "../cbctMemoryPurge";
import { streamUnzipDicomZip } from "../dicomLoader/realDicomZipLoader";
import {
	detectExternalCtViewers,
	isDesktopApp,
	openCbctPopoutWindow,
	openInExternalViewer,
	scanDownloadsForCt,
	type DesktopCtDownloadItem,
	type DesktopExternalViewerInfo,
} from "../../../native/desktopBridge";
import type { CtLaunchMode, CtRecentStudyItem, CtSelectorModalProps } from "./types";

function createFileFromUint8Array(data: Uint8Array, fileName: string): File {
	const part: BlobPart =
		data.byteOffset === 0 &&
		data.byteLength === data.buffer.byteLength &&
		data.buffer instanceof ArrayBuffer
			? data.buffer
			: new Uint8Array(data);
	return new File([part], fileName);
}

function shouldIncludeZipEntryPath(fileName: string): boolean {
	const lower = fileName.toLowerCase();
	if (
		lower.endsWith("/") ||
		lower.includes("__macosx") ||
		lower.includes("/._") ||
		lower.includes("\\._") ||
		lower.startsWith("._") ||
		lower.endsWith(".ds_store") ||
		lower.endsWith("thumbs.db") ||
		lower.endsWith("desktop.ini")
	) {
		return false;
	}
	return !isDicomdirEntry(fileName);
}

/**
 * Creates a single-shot idempotent release handle for fallback Blob URLs handed off
 * from CtSelectorModal to an opened CBCT studio window.
 */
export function createCtFallbackUrlLease(
	urls: readonly string[],
	onRevoke: (url: string) => void,
): (() => void) | undefined {
	if (urls.length === 0) return undefined;
	const ownedUrls = [...urls];
	let released = false;
	return () => {
		if (released) return;
		released = true;
		for (const url of ownedUrls) {
			onRevoke(url);
		}
	};
}

function readStudyStringField(study: unknown, key: "id" | "storagePath"): string | undefined {
	if (!study || typeof study !== "object") return undefined;
	const value = Reflect.get(study, key);
	return typeof value === "string" ? value : undefined;
}

function isCtRecentStudyItem(candidate: unknown): candidate is CtRecentStudyItem {
	return (
		candidate !== null &&
		typeof candidate === "object" &&
		"id" in candidate &&
		typeof candidate.id === "string"
	);
}

export function useCtSelector(props: CtSelectorModalProps) {
	const {
		isOpen,
		onClose,
		patientId,
		patientName,
		cardNumber,
		studies: propStudies,
		onSelectStudy,
		onOpenCbctStudio,
		onImagesLoaded,
	} = props;

	// Mode selector state
	const [launchMode, setLaunchMode] = useState<CtLaunchMode>("crm_window");

	// Downloads intake state
	const [downloads, setDownloads] = useState<DesktopCtDownloadItem[]>([]);
	const [isScanningDownloads, setIsScanningDownloads] = useState<boolean>(false);
	const [externalViewers, setExternalViewers] = useState<DesktopExternalViewerInfo[]>([]);
	const [selectedViewerId, setSelectedViewerId] = useState<string | null>(null);

	// Drag & Drop / Extraction state
	const [isDragOver, setIsDragOver] = useState<boolean>(false);
	const [isExtracting, setIsExtracting] = useState<boolean>(false);
	const [extractionStatus, setExtractionStatus] = useState<string>("");
	const [extractionPercent, setExtractionPercent] = useState<number | null>(null);

	// Recent Patient Studies State
	const [patientStudies, setPatientStudies] = useState<readonly CtRecentStudyItem[]>(propStudies ?? []);
	const [isLoadingStudies, setIsLoadingStudies] = useState<boolean>(false);

	const isDesktop = isDesktopApp();

	// Scan downloads
	const refreshDownloads = useCallback(async () => {
		setIsScanningDownloads(true);
		try {
			const items = await scanDownloadsForCt();
			const mapped: DesktopCtDownloadItem[] = items.map((it, idx) => ({
				id: `dl-${idx}-${it.fileName}`,
				fileName: it.fileName,
				filePath: it.path,
				fileSizeBytes: it.sizeBytes,
				detectedAtIso: it.createdAt,
				patientName: it.patientHint?.trim() || "—",
				modality: "cbct",
				source: "downloads",
				isZip: it.fileName.toLowerCase().endsWith(".zip"),
			}));
			setDownloads(mapped);
		} catch (err) {
			logger.warn("[CtSelectorModal] Scan downloads error:", err);
			setDownloads([]);
		} finally {
			setIsScanningDownloads(false);
		}
	}, []);

	// Initial load + AbortController + DICOM memory cleanup on cancel/unmount
	const launchedInCrmRef = useRef(false);
	const handedOffUrlsRef = useRef(false);
	const fallbackBlobUrlsRef = useRef<Set<string>>(new Set());
	const zipAbortControllerRef = useRef<AbortController | null>(null);
	const isMountedRef = useRef(true);

	const revokeFallbackUrlSet = useCallback((urls: Iterable<string>) => {
		for (const url of urls) {
			if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
				URL.revokeObjectURL(url);
			}
			untrackCbctObjectUrl(url);
			fallbackBlobUrlsRef.current.delete(url);
		}
	}, []);

	const revokeFallbackBlobUrls = useCallback(() => {
		revokeFallbackUrlSet(Array.from(fallbackBlobUrlsRef.current));
	}, [revokeFallbackUrlSet]);

	const createUrlReleaseCallback = useCallback(
		(urls: readonly string[]): (() => void) | undefined =>
			createCtFallbackUrlLease(urls, (url) => {
				if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
					URL.revokeObjectURL(url);
				}
				untrackCbctObjectUrl(url);
				fallbackBlobUrlsRef.current.delete(url);
			}),
		[],
	);

	const abortActiveZipExtraction = useCallback(() => {
		if (zipAbortControllerRef.current && !zipAbortControllerRef.current.signal.aborted) {
			zipAbortControllerRef.current.abort();
		}
		zipAbortControllerRef.current = null;
	}, []);

	useEffect(() => {
		if (!isOpen) {
			abortActiveZipExtraction();
			if (!launchedInCrmRef.current) {
				purgeDicomImageLoader();
			}
			if (!handedOffUrlsRef.current) {
				revokeFallbackBlobUrls();
			}
			return;
		}

		launchedInCrmRef.current = false;
		handedOffUrlsRef.current = false;
		const abortController = new AbortController();

		void refreshDownloads();

		void detectExternalCtViewers().then((viewers) => {
			if (abortController.signal.aborted) return;
			setExternalViewers(viewers);
			if (viewers.length > 0) {
				const available = viewers.find((v) => v.isAvailable);
				setSelectedViewerId(available ? available.id : (viewers[0]?.id ?? null));
			} else {
				setSelectedViewerId(null);
			}
		});

		// Load patient studies if not passed via props
		if (!propStudies && patientId) {
			setIsLoadingStudies(true);
			fetchImagingStudiesApi({ patientId }, { signal: abortController.signal })
				.then((studies) => {
					if (abortController.signal.aborted) return;
					const validStudies = studies.filter(isCtRecentStudyItem);
					const cbctOnly = validStudies.filter((s) => {
						const kind: string = String(Reflect.get(s, "kind") ?? "");
						const modality: string = String(Reflect.get(s, "modality") ?? "");
						return kind === "cbct" || kind === "ct" || modality === "CT";
					});
					setPatientStudies(cbctOnly.length > 0 ? cbctOnly : validStudies);
				})
				.catch((err) => {
					if (isAbortError(err, abortController.signal)) {
						return;
					}
					logger.warn("[CtSelectorModal] Failed to fetch patient studies:", err);
				})
				.finally(() => {
					if (!abortController.signal.aborted) {
						setIsLoadingStudies(false);
					}
				});
		} else if (propStudies) {
			setPatientStudies(propStudies);
		}

		return () => {
			abortController.abort();
		};
	}, [isOpen, refreshDownloads, patientId, propStudies, revokeFallbackBlobUrls, abortActiveZipExtraction]);

	useEffect(() => {
		isMountedRef.current = true;
		return () => {
			isMountedRef.current = false;
			abortActiveZipExtraction();
			if (!launchedInCrmRef.current) {
				purgeDicomImageLoader();
			}
			if (!handedOffUrlsRef.current) {
				revokeFallbackBlobUrls();
			}
		};
	}, [revokeFallbackBlobUrls, abortActiveZipExtraction]);

	// Close on Escape
	useEffect(() => {
		if (!isOpen) return;
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.stopPropagation();
				onClose();
			}
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [isOpen, onClose]);

	// Execute study opening according to chosen mode
	const launchStudy = useCallback(
		async (
			study: unknown,
			imageIds?: string[],
			filePath?: string,
			createdFallbackUrls: readonly string[] = [],
		) => {
			const releaseUrls = createUrlReleaseCallback(createdFallbackUrls);
			if (launchMode === "crm_window") {
				launchedInCrmRef.current = true;
				if (onSelectStudy) {
					onSelectStudy(study, "crm_window");
				}
				const hasConsumerForUrls = Boolean(
					(onImagesLoaded && imageIds && imageIds.length > 0) || onOpenCbctStudio,
				);
				if (releaseUrls && hasConsumerForUrls) {
					// Ownership of fallback Blob URLs moves to the opened CBCT consumer via releaseUrls().
					handedOffUrlsRef.current = true;
				}
				if (onImagesLoaded && imageIds && imageIds.length > 0) {
					onImagesLoaded(imageIds, study, releaseUrls);
				}
				if (onOpenCbctStudio) {
					onOpenCbctStudio(study, imageIds, releaseUrls);
				}
				if (releaseUrls && !hasConsumerForUrls) {
					releaseUrls();
				}
				onClose();
			} else if (launchMode === "standalone_window") {
				releaseUrls?.();
				const studyId = readStudyStringField(study, "id") ?? "quick-ct";
				const res = await openCbctPopoutWindow({
					studyId,
					patientId: patientId || undefined,
					patientName: patientName || undefined,
					title: `3D КТ - ${patientName || "Исследование"}`,
				});
				if (!res.success && res.error) {
					showToast(res.error, "error");
				} else {
					showToast("Окно 3D КТ открыто для внешнего монитора", "success");
					onClose();
				}
			} else if (launchMode === "external_app") {
				releaseUrls?.();
				if (!selectedViewerId) {
					showToast("Внешний просмотрщик не обнаружен. Выберите программу вручную.", "warning");
					return;
				}
				const resolvedPath = filePath || readStudyStringField(study, "storagePath");
				const res = await openInExternalViewer({
					viewerId: selectedViewerId,
					filePath: resolvedPath,
				});
				if (res.success) {
					showToast("КТ запущено во внешнем просмотрщике", "success");
					onClose();
				} else {
					showToast(res.error || "Не удалось запустить внешний просмотрщик", "error");
				}
			}
		},
		[
			createUrlReleaseCallback,
			launchMode,
			onSelectStudy,
			onImagesLoaded,
			onOpenCbctStudio,
			onClose,
			patientId,
			patientName,
			selectedViewerId,
		],
	);

	// Parse individual files
	const processFileList = useCallback(
		async (fileList: FileList | File[]) => {
			const files = Array.from(fileList);
			if (files.length === 0) return;

			// Check if single zip file
			const zipFile = files.find(
				(f) =>
					f.name.toLowerCase().endsWith(".zip") ||
					f.type === "application/zip" ||
					f.type === "application/x-zip-compressed",
			);

			if (zipFile && files.length === 1) {
				await processZipFile(zipFile);
				return;
			}

			// Direct DICOM files processing
			setIsExtracting(true);
			setExtractionStatus(`Обработка файлов DICOM (${files.length} шт.)...`);
			setExtractionPercent(0);

			const createdFallbackUrls: string[] = [];
			let handedOff = false;
			try {
				const imageIds: string[] = [];
				let processed = 0;
				const dicomLoader = await getDicomImageLoader();

				for (const file of files) {
					if (isDicomdirEntry(file.name)) continue;

					// Quick 1KB header check
					const slice = await file.slice(0, 1024).arrayBuffer();
					const u8 = new Uint8Array(slice);

					if (isDicomEntry(file.name, u8)) {
						try {
							let id = dicomLoader?.wadouri?.fileManager?.add(file);
							if (!id) {
								id = trackCbctObjectUrl(URL.createObjectURL(file));
								fallbackBlobUrlsRef.current.add(id);
								createdFallbackUrls.push(id);
							}
							imageIds.push(id);
						} catch (err) {
							logger.warn("[CtSelectorModal] Error adding DICOM file:", err);
						}
					}
					processed++;
					setExtractionPercent(Math.round((processed / files.length) * 100));
				}

				if (imageIds.length === 0) {
					showToast("В выбранных файлах не обнаружено валидных срезов DICOM", "error");
					return;
				}

				showToast(`Загрузили ${imageIds.length} срезов КТ`, "success");
				const meta = {
					id: `import-${Date.now()}`,
					title: `КТ: ${files[0]?.name || "Импортированная серия"} (${imageIds.length} срезов)`,
					kind: "cbct",
					sliceCount: imageIds.length,
					capturedAt: new Date().toISOString(),
				};

			const hasOwnUrls = createdFallbackUrls.length > 0;
			const hasConsumer = Boolean(onImagesLoaded || onOpenCbctStudio);
			handedOff = launchMode === "crm_window" && hasOwnUrls && hasConsumer;
			await launchStudy(meta, imageIds, undefined, createdFallbackUrls);
			} catch (err) {
				logger.error("[CtSelectorModal] Error reading files:", err);
				showToast("Сбой при разборе файлов исследования", "error");
			} finally {
				if (!handedOff && createdFallbackUrls.length > 0) {
					revokeFallbackUrlSet(createdFallbackUrls);
				}
				setIsExtracting(false);
				setExtractionStatus("");
				setExtractionPercent(null);
			}
		},
			[launchMode, launchStudy, onImagesLoaded, onOpenCbctStudio, revokeFallbackUrlSet],
	);

	// Process ZIP archive via streaming fflate.Unzip (never loads full compressed ZIP into RAM)
	const processZipFile = useCallback(
		async (zipFile: File) => {
			abortActiveZipExtraction();
			const abortController = new AbortController();
			zipAbortControllerRef.current = abortController;

			setIsExtracting(true);
			setExtractionStatus(`Распаковка архива КТ: ${zipFile.name}...`);
			setExtractionPercent(0);

			const loadedEntries: Array<{ name: string; imageId: string }> = [];
			const createdFallbackUrls: string[] = [];
			let committedToCrm = false;
			let lastProgressUiMs = 0;

			try {
				const dicomLoader = await getDicomImageLoader();
				if (abortController.signal.aborted || !isMountedRef.current) {
					return;
				}

				await streamUnzipDicomZip(zipFile, {
					shouldIncludeEntry: shouldIncludeZipEntryPath,
					signal: abortController.signal,
					onEntry: (filename, fileData) => {
						if (!isDicomEntry(filename, fileData)) return;
						const file = createFileFromUint8Array(fileData, filename);
						let id = dicomLoader?.wadouri?.fileManager?.add(file);
						if (!id) {
							id = trackCbctObjectUrl(URL.createObjectURL(file));
							fallbackBlobUrlsRef.current.add(id);
							createdFallbackUrls.push(id);
						}
						loadedEntries.push({ name: filename, imageId: id });
					},
					onProgress: (loadedBytes, totalBytes, entryCount) => {
						if (!isMountedRef.current || abortController.signal.aborted) return;
						const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
						if (nowMs - lastProgressUiMs < 60 && loadedBytes < totalBytes) return;
						lastProgressUiMs = nowMs;
						const pct = totalBytes > 0 ? Math.min(100, Math.round((loadedBytes / totalBytes) * 100)) : 0;
						setExtractionPercent(pct);
						setExtractionStatus(
							`Обработка срезов КЛКТ: ${pct}% (обработано ${entryCount}, найдено ${loadedEntries.length} DICOM)...`,
						);
					},
				});

				if (abortController.signal.aborted || !isMountedRef.current) {
					loadedEntries.length = 0;
					return;
				}

				const imageIds = sortDicomEntries(loadedEntries).map((entry) => entry.imageId);
				loadedEntries.length = 0;

				setIsExtracting(false);
				setExtractionPercent(null);
				setExtractionStatus("");

				if (imageIds.length === 0) {
					showToast(
						"В архиве не найдено корректных срезов КТ/DICOM. Убедитесь, что это архив томограммы.",
						"error",
					);
					return;
				}

				showToast(`Распаковано и загружено ${imageIds.length} срезов КТ`, "success");
				const studyMeta = {
					id: `zip-${Date.now()}`,
					title: `КТ из архива: ${zipFile.name} (${imageIds.length} срезов)`,
					kind: "cbct",
					sliceCount: imageIds.length,
					capturedAt: new Date().toISOString(),
				};

				committedToCrm = launchMode === "crm_window";
				await launchStudy(studyMeta, imageIds, undefined, createdFallbackUrls);
			} catch (err) {
				loadedEntries.length = 0;
				if (abortController.signal.aborted || isAbortError(err)) {
					return;
				}
				logger.error("[CtSelectorModal] Unzip error:", err);
				if (isMountedRef.current) {
					showToast("Повреждённый ZIP-архив КТ. Проверьте целостность файла.", "error");
				}
			} finally {
				if (!committedToCrm && !handedOffUrlsRef.current && createdFallbackUrls.length > 0) {
					revokeFallbackUrlSet(createdFallbackUrls);
				}
				if (zipAbortControllerRef.current === abortController) {
					zipAbortControllerRef.current = null;
				}
				if (isMountedRef.current) {
					setIsExtracting(false);
					setExtractionPercent(null);
					setExtractionStatus("");
				}
			}
		},
		[abortActiveZipExtraction, launchMode, launchStudy, revokeFallbackUrlSet],
	);

	// Drag & Drop handlers
	const handleDragOver = (e: React.DragEvent) => {
		e.preventDefault();
		e.stopPropagation();
		if (!isDragOver) setIsDragOver(true);
	};

	const handleDragLeave = (e: React.DragEvent) => {
		e.preventDefault();
		e.stopPropagation();
		setIsDragOver(false);
	};

	const handleDrop = async (e: React.DragEvent) => {
		e.preventDefault();
		e.stopPropagation();
		setIsDragOver(false);

		const items = e.dataTransfer.items;
		if (items && items.length > 0) {
			const files: File[] = [];
			for (let i = 0; i < items.length; i++) {
				const item = items[i];
				if (item && item.kind === "file") {
					const file = item.getAsFile();
					if (file) files.push(file);
				}
			}
			if (files.length > 0) {
				await processFileList(files);
				return;
			}
		}

		if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
			await processFileList(e.dataTransfer.files);
		}
	};


	return {
		launchMode,
		setLaunchMode,
		downloads,
		isScanningDownloads,
		refreshDownloads,
		externalViewers,
		selectedViewerId,
		setSelectedViewerId,
		isDragOver,
		isExtracting,
		extractionStatus,
		extractionPercent,
		patientStudies,
		isLoadingStudies,
		isDesktop,
		launchStudy,
		processFileList,
		processZipFile,
		handleDragOver,
		handleDragLeave,
		handleDrop,
	};
}
