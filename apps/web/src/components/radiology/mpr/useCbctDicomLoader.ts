import React, { useCallback, useEffect, useRef, useState } from "react";
import type { CbctVoxelVolume, Point3D } from "../cbctMprMath";
import {
	detectIntelUhdOrLowSpecProfile,
	registerCbctAbortController,
} from "../cbctMemoryPurge";
import { calibrateWlFromVolumeData } from "../cbctLutMath";
import type { DentalArchCurve } from "../dentalCurveEngine";
import {
	autoDetectDentalArch,
	findOcclusalZPlane,
} from "../dentalCurveEngine";
import {
	buildVolumeFromDicomBuffers,
	buildVolumeFromDicomFiles,
	buildVolumeFromDicomZip,
	buildVolumeFromDicomweb,
	formatLoadedMegabytesRu,
	parseDicomSliceHeader,
	readResponseArrayBufferWithProgress,
	resolveAdaptiveDicomConcurrency,
	decodeSliceVoxels,
	isLocalizerOrScoutSlice,
} from "../realDicomVolumeLoader";
import { computeSliceNormalDistance } from "../dicomSliceHeaderParser";
import {
	getSharedCbctWorkerBridge,
	syncDecodeDicomSlices,
	type DecodeDicomSliceTask,
} from "./cbctWorkerBridge";
import {
	describeImagingIoErrorRu,
	describeInsufficientSlicesRu,
} from "./cbctHumanErrorMessages";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { getDenteAuthHeaders } from "../../../lib/denteRequestHeaders";
import {
	hasAlternateCbctVolumeFile,
	loadAlternateCbctVolumeFromFiles,
} from "./cbctAltVolumeLoader";
import { Nifti1IoError } from "./cbctNiftiIo";
import { VolumeMetaNrrdError } from "./cbctMetaNrrdIo";
import { isAbortError } from "../../../lib/abortError";

export interface UseCbctDicomLoaderParams {
	jawType: "mandible" | "maxilla";
	resolvedPatientName: string;
	setVolume: React.Dispatch<React.SetStateAction<CbctVoxelVolume | null>>;
	setLoadedSliceCount: React.Dispatch<React.SetStateAction<number>>;
	setPatientDisplayName: React.Dispatch<React.SetStateAction<string>>;
	setWindowWidth: React.Dispatch<React.SetStateAction<number>>;
	setWindowLevel: React.Dispatch<React.SetStateAction<number>>;
	setArchCurve: React.Dispatch<React.SetStateAction<DentalArchCurve>>;
	setShowDentalArch: React.Dispatch<React.SetStateAction<boolean>>;
	setCrosshairMm: React.Dispatch<React.SetStateAction<Point3D>>;
}

const DEMO_MANIFEST_TIMEOUT_MS = 15_000;
const DEMO_SLICE_TIMEOUT_MS = 30_000;
const DEMO_SLICE_MAX_RETRIES = 3;

export interface ProgressiveVolumeUpdateCadence {
	readonly minIntervalMs: number;
	readonly minSlicesDelta: number;
}

export function resolveProgressiveUpdateCadence(isLowSpec: boolean): ProgressiveVolumeUpdateCadence {
	return isLowSpec
		? { minIntervalMs: 1400, minSlicesDelta: 96 }
		: { minIntervalMs: 700, minSlicesDelta: 48 };
}

export function shouldPublishProgressiveVolumeUpdate(params: {
	readonly decodedSliceCount: number;
	readonly lastPublishedDecodedCount: number;
	readonly totalSlices: number;
	readonly elapsedMs: number;
	readonly cadence: ProgressiveVolumeUpdateCadence;
	readonly isAborted: boolean;
}): boolean {
	if (params.isAborted) return false;
	if (params.decodedSliceCount >= params.totalSlices) return false;
	if (params.decodedSliceCount - params.lastPublishedDecodedCount < params.cadence.minSlicesDelta) return false;
	return params.elapsedMs >= params.cadence.minIntervalMs;
}

function parseRetryAfterMs(headerVal: string | null, fallbackMs: number): number {
	if (!headerVal) return fallbackMs;
	const seconds = Number.parseFloat(headerVal.trim());
	if (Number.isFinite(seconds) && seconds > 0) {
		return Math.min(3000, Math.max(150, Math.round(seconds * 1000)));
	}
	return fallbackMs;
}

function waitAbortable(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		if (signal.aborted) {
			const abortErr = new Error("Загрузка отменена");
			abortErr.name = "AbortError";
			reject(abortErr);
			return;
		}
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			const abortErr = new Error("Загрузка отменена");
			abortErr.name = "AbortError";
			reject(abortErr);
		};
		signal.addEventListener("abort", onAbort, { once: true });
	});
}

async function fetchSliceWithRetry(
	url: string,
	signal: AbortSignal,
	timeoutMs: number,
): Promise<Response> {
	for (let attempt = 1; attempt <= DEMO_SLICE_MAX_RETRIES; attempt++) {
		const res = await fetchWithTimeout(url, signal, timeoutMs);
		const isTransient = res.status === 429 || res.status === 502 || res.status === 503;
		if (!isTransient || attempt >= DEMO_SLICE_MAX_RETRIES) {
			return res;
		}
		const retryDelay = parseRetryAfterMs(res.headers.get("retry-after"), 250 * attempt);
		await waitAbortable(retryDelay, signal);
	}
	return fetchWithTimeout(url, signal, timeoutMs);
}

async function fetchWithTimeout(
	url: string,
	outerSignal: AbortSignal,
	timeoutMs: number,
): Promise<Response> {
	const timeoutCtrl = new AbortController();
	let timedOut = false;
	const onOuterAbort = () => {
		if (!timeoutCtrl.signal.aborted) {
			timeoutCtrl.abort(outerSignal.reason);
		}
	};
	if (outerSignal.aborted) {
		timeoutCtrl.abort(outerSignal.reason);
	} else {
		outerSignal.addEventListener("abort", onOuterAbort, { once: true });
	}
	const timerId = setTimeout(() => {
		timedOut = true;
		const timeoutErr = new Error("Request timeout while loading CBCT study");
		timeoutErr.name = "TimeoutError";
		timeoutCtrl.abort(timeoutErr);
	}, timeoutMs);
	try {
		return await fetch(url, { signal: timeoutCtrl.signal });
	} catch (err: unknown) {
		if (timedOut && !outerSignal.aborted) {
			const timeoutErr = new Error("Request timeout while loading CBCT study");
			timeoutErr.name = "TimeoutError";
			throw timeoutErr;
		}
		throw err;
	} finally {
		clearTimeout(timerId);
		outerSignal.removeEventListener("abort", onOuterAbort);
	}
}

/** Formats any CBCT/DICOM load error into calm clinical Russian without raw dev tokens. */
export function formatCbctLoadErrorRu(err: unknown): string {
	const desc = describeImagingIoErrorRu(err);
	return `${desc.titleRu} ${desc.hintRu}`.trim();
}

/** Formats an insufficient-slices condition into calm clinical Russian. */
export function formatInsufficientSlicesErrorRu(validSliceCount: number, minRequired = 2): string {
	const desc = describeInsufficientSlicesRu(validSliceCount, minRequired);
	return `${desc.titleRu} ${desc.hintRu}`.trim();
}

export function useCbctDicomLoader(params: UseCbctDicomLoaderParams) {
	const {
		jawType,
		resolvedPatientName,
		setVolume,
		setLoadedSliceCount,
		setPatientDisplayName,
		setWindowWidth,
		setWindowLevel,
		setArchCurve,
		setShowDentalArch,
		setCrosshairMm,
	} = params;

	const [dicomLoadingStatus, setDicomLoadingStatus] = useState<string | null>(null);
	const [dicomProgress, setDicomProgress] = useState<number>(0);
	const [dicomLoadError, setDicomLoadError] = useState<string | null>(null);
	const [isDragOverWindow, setIsDragOverWindow] = useState<boolean>(false);

	const folderInputRef = useRef<HTMLInputElement | null>(null);
	const zipInputRef = useRef<HTMLInputElement | null>(null);
	const activeLoadIdRef = useRef<number>(0);
	const isMountedRef = useRef<boolean>(true);
	const abortControllerRef = useRef<AbortController | null>(null);
	const unregisterAbortRef = useRef<(() => void) | null>(null);
	const lastRetryFnRef = useRef<(() => void) | null>(null);

	const beginAbortableLoad = useCallback((): AbortSignal => {
		if (abortControllerRef.current && !abortControllerRef.current.signal.aborted) {
			abortControllerRef.current.abort("superseded_by_new_cbct_load");
		}
		unregisterAbortRef.current?.();
		const nextCtrl = new AbortController();
		abortControllerRef.current = nextCtrl;
		unregisterAbortRef.current = registerCbctAbortController(nextCtrl);
		setDicomLoadError(null);
		return nextCtrl.signal;
	}, []);

	const abortLoad = useCallback(() => {
		activeLoadIdRef.current += 1;
		if (abortControllerRef.current && !abortControllerRef.current.signal.aborted) {
			abortControllerRef.current.abort("aborted_by_user");
		}
		unregisterAbortRef.current?.();
		unregisterAbortRef.current = null;
		abortControllerRef.current = null;
		lastRetryFnRef.current = null;
		if (folderInputRef.current) folderInputRef.current.value = "";
		if (zipInputRef.current) zipInputRef.current.value = "";
		setDicomLoadingStatus(null);
		setDicomProgress(0);
		setDicomLoadError(null);
		setVolume((prev) => (prev?.isProgressivePreview ? { ...prev, isProgressivePreview: false } : prev));
	}, [setVolume]);

	useEffect(() => {
		isMountedRef.current = true;
		return () => {
			isMountedRef.current = false;
			if (abortControllerRef.current && !abortControllerRef.current.signal.aborted) {
				abortControllerRef.current.abort("cbct_dicom_loader_unmounted");
			}
			unregisterAbortRef.current?.();
			unregisterAbortRef.current = null;
			abortControllerRef.current = null;
			lastRetryFnRef.current = null;
			if (folderInputRef.current) folderInputRef.current.value = "";
			if (zipInputRef.current) zipInputRef.current.value = "";
		};
	}, []);

	const alignArchAndCrosshair = useCallback((vol: CbctVoxelVolume) => {
		const arch = autoDetectDentalArch(vol, jawType, undefined, 2.0);
		setArchCurve(arch);
		const occlusalZMm = findOcclusalZPlane(vol, jawType);
		let archCenterX = 0;
		let archCenterY = 0;
		if (arch.splinePointsMm.length > 0) {
			const midIdx = Math.floor(arch.splinePointsMm.length / 2);
			archCenterX = arch.splinePointsMm[midIdx]?.x ?? 0;
			archCenterY = arch.splinePointsMm[midIdx]?.y ?? 0;
		} else if (arch.anchors.length > 0) {
			const midAnchor = arch.anchors[Math.floor(arch.anchors.length / 2)];
			archCenterX = midAnchor?.positionMm.x ?? 0;
			archCenterY = midAnchor?.positionMm.y ?? 0;
		}
		setCrosshairMm({ x: archCenterX, y: archCenterY, z: occlusalZMm });
		return arch;
	}, [jawType, setArchCurve, setCrosshairMm]);

	const handleProgressiveVolumeReady = useCallback(
		(previewVol: CbctVoxelVolume, loadId: number) => {
			if (loadId !== activeLoadIdRef.current) return;
			setVolume(previewVol);
			setLoadedSliceCount(previewVol.dimensions.depth);
			if (previewVol.defaultWindowWidth) setWindowWidth(previewVol.defaultWindowWidth);
			if (previewVol.defaultWindowLevel) setWindowLevel(previewVol.defaultWindowLevel);
			alignArchAndCrosshair(previewVol);
		},
		[alignArchAndCrosshair, setLoadedSliceCount, setVolume, setWindowLevel, setWindowWidth],
	);

	const handleDicomFilesChange = useCallback(
		async (files: File[] | FileList | null | undefined) => {
			if (!files) return;
			const fileArray = Array.from(files);
			if (fileArray.length === 0) return;

			const currentLoadId = ++activeLoadIdRef.current;
			lastRetryFnRef.current = () => {
				void handleDicomFilesChange(fileArray);
			};
			const signal = beginAbortableLoad();
			const zipFile = fileArray.find((f) => f.name.toLowerCase().endsWith(".zip"));
			if (zipFile) {
				setDicomLoadingStatus("Читаем архив исследования…");
				setDicomProgress(5);
				try {
					const buf = await zipFile.arrayBuffer();
					if (signal.aborted || currentLoadId !== activeLoadIdRef.current) return;
					const vol = await buildVolumeFromDicomZip(buf, {
						onProgress: (pct, msg) => {
							if (currentLoadId !== activeLoadIdRef.current) return;
							setDicomProgress(pct);
							setDicomLoadingStatus(msg);
						},
						onProgressiveVolumeReady: (preview) => handleProgressiveVolumeReady(preview, currentLoadId),
						workerBridge: getSharedCbctWorkerBridge(),
						enableProgressiveLOD: true,
						signal,
					});

					if (currentLoadId !== activeLoadIdRef.current) return;
					setVolume(vol);
					setLoadedSliceCount(vol.dimensions.depth);
					const wlZip = calibrateWlFromVolumeData(vol.data, vol.defaultWindowWidth ?? 2600, vol.defaultWindowLevel ?? 720);
					setWindowWidth(wlZip.windowWidth);
					setWindowLevel(wlZip.windowLevel);
					alignArchAndCrosshair(vol);
					lastRetryFnRef.current = null;
					setDicomLoadingStatus(null);
					setDicomProgress(100);
					showToast(`Исследование загружено: ${vol.dimensions.depth} срезов, дуга ОПТГ авто-выровнена`, "success");
				} catch (err: unknown) {
					if (currentLoadId !== activeLoadIdRef.current) return;
					setDicomLoadingStatus(null);
					setDicomProgress(0);
					if (isAbortError(err, signal)) return;
					clientLogger.warn("[useCbctDicomLoader] Archive CBCT load failed", err, { module: "useCbctDicomLoader" });
					const errMsg = formatCbctLoadErrorRu(err);
					setDicomLoadError(errMsg);
				}
				return;
			}

			if (hasAlternateCbctVolumeFile(fileArray)) {
				setDicomLoadingStatus("Читаем 3D-объём исследования…");
				setDicomProgress(15);
				try {
					const altResult = await loadAlternateCbctVolumeFromFiles(fileArray, {
						id: `cbct-alt-${currentLoadId}`,
						patientName: resolvedPatientName,
						signal,
					});
					if (!altResult.handled) {
						setDicomLoadingStatus(null);
						setDicomProgress(0);
					} else {
						if (signal.aborted || currentLoadId !== activeLoadIdRef.current) return;
						const vol = altResult.volume;
						setVolume(vol);
						setLoadedSliceCount(vol.dimensions.depth);
						setPatientDisplayName(resolvedPatientName);
						const wlAlt = calibrateWlFromVolumeData(vol.data, vol.defaultWindowWidth ?? 2600, vol.defaultWindowLevel ?? 720);
						setWindowWidth(wlAlt.windowWidth);
						setWindowLevel(wlAlt.windowLevel);
						alignArchAndCrosshair(vol);
						lastRetryFnRef.current = null;
						setDicomLoadingStatus(null);
						setDicomProgress(100);
						showToast(`Исследование загружено (${altResult.formatLabel}): ${vol.dimensions.depth} срезов`, "success");
						return;
					}
				} catch (err: unknown) {
					if (currentLoadId !== activeLoadIdRef.current) return;
					setDicomLoadingStatus(null);
					setDicomProgress(0);
					if (isAbortError(err, signal)) return;
					clientLogger.warn("[useCbctDicomLoader] Alternate 3D volume load failed", err, {
						module: "useCbctDicomLoader",
					});
					const errMsg =
						err instanceof Nifti1IoError || err instanceof VolumeMetaNrrdError
							? err.message
							: formatCbctLoadErrorRu(err);
					setDicomLoadError(errMsg);
					return;
				}
			}

			const dcmFiles = fileArray.filter(
				(f) => f.name.toLowerCase().endsWith(".dcm") || f.name.toLowerCase().endsWith(".dicom") || !f.name.includes("."),
			);

			if (dcmFiles.length === 0) {
				const emptyMsg = formatInsufficientSlicesErrorRu(0, 2);
				setDicomLoadError(emptyMsg);
				return;
			}

			setDicomLoadingStatus(`Загружаем срезы: 0 из ${dcmFiles.length}…`);
			setDicomProgress(5);

			try {
				const vol = await buildVolumeFromDicomFiles(dcmFiles, {
					onProgress: (pct, msg) => {
						if (currentLoadId !== activeLoadIdRef.current) return;
						setDicomProgress(pct);
						setDicomLoadingStatus(msg);
					},
					onProgressiveVolumeReady: (preview) => handleProgressiveVolumeReady(preview, currentLoadId),
					workerBridge: getSharedCbctWorkerBridge(),
					enableProgressiveLOD: true,
					signal,
				});

				if (currentLoadId !== activeLoadIdRef.current) return;
				setVolume(vol);
				setLoadedSliceCount(vol.dimensions.depth);
				setPatientDisplayName(resolvedPatientName);
				const wlFiles = calibrateWlFromVolumeData(vol.data, vol.defaultWindowWidth ?? 2600, vol.defaultWindowLevel ?? 720);
				setWindowWidth(wlFiles.windowWidth);
				setWindowLevel(wlFiles.windowLevel);
				const arch = alignArchAndCrosshair(vol);
				lastRetryFnRef.current = null;
				setDicomLoadingStatus(null);
				setDicomProgress(100);
				showToast(`КЛКТ: ${vol.dimensions.depth} срезов · дуга ${arch.totalArcLengthMm.toFixed(0)} мм`, "success", 1800);
			} catch (err: unknown) {
				if (currentLoadId !== activeLoadIdRef.current) return;
				setDicomLoadingStatus(null);
				setDicomProgress(0);
				if (isAbortError(err, signal)) return;
				clientLogger.warn("[useCbctDicomLoader] Local files CBCT load failed", err, { module: "useCbctDicomLoader" });
				const msg = formatCbctLoadErrorRu(err);
				setDicomLoadError(msg);
			}
		},
		[alignArchAndCrosshair, beginAbortableLoad, handleProgressiveVolumeReady, resolvedPatientName, setLoadedSliceCount, setPatientDisplayName, setVolume, setWindowLevel, setWindowWidth],
	);

	const handleLoadFromDicomweb = useCallback(
		async (studyUid: string, seriesUid: string) => {
			const currentLoadId = ++activeLoadIdRef.current;
			lastRetryFnRef.current = () => {
				void handleLoadFromDicomweb(studyUid, seriesUid);
			};
			const signal = beginAbortableLoad();
			setDicomLoadingStatus("Загружаем исследование…");
			setDicomProgress(5);
			try {
				const authHeaders = getDenteAuthHeaders();
				const vol = await buildVolumeFromDicomweb(studyUid, seriesUid, {
					headers: authHeaders,
					onProgress: (pct, msg) => {
						if (currentLoadId !== activeLoadIdRef.current) return;
						setDicomProgress(pct);
						setDicomLoadingStatus(msg);
					},
					onProgressiveVolumeReady: (preview) => handleProgressiveVolumeReady(preview, currentLoadId),
					workerBridge: getSharedCbctWorkerBridge(),
					enableProgressiveLOD: true,
					signal,
				});
				if (currentLoadId !== activeLoadIdRef.current) return;
				setVolume(vol);
				setLoadedSliceCount(vol.dimensions.depth);
				setPatientDisplayName(resolvedPatientName);
				const wlDw = calibrateWlFromVolumeData(vol.data, vol.defaultWindowWidth ?? 2600, vol.defaultWindowLevel ?? 720);
				setWindowWidth(wlDw.windowWidth);
				setWindowLevel(wlDw.windowLevel);
				alignArchAndCrosshair(vol);
				lastRetryFnRef.current = null;
				setDicomLoadingStatus(null);
				setDicomProgress(100);
				showToast(`Исследование загружено: ${vol.dimensions.depth} срезов`, "success");
			} catch (err: unknown) {
				if (currentLoadId !== activeLoadIdRef.current) return;
				setDicomLoadingStatus(null);
				setDicomProgress(0);
				if (isAbortError(err, signal)) return;
				clientLogger.warn("[useCbctDicomLoader] Study stream CBCT load failed", err, { module: "useCbctDicomLoader" });
				const msg = formatCbctLoadErrorRu(err);
				setDicomLoadError(msg);
			}
		},
		[alignArchAndCrosshair, beginAbortableLoad, handleProgressiveVolumeReady, resolvedPatientName, setLoadedSliceCount, setPatientDisplayName, setVolume, setWindowLevel, setWindowWidth],
	);

	const handleSelectDicomFolder = useCallback(
		(e: React.ChangeEvent<HTMLInputElement>) => {
			handleDicomFilesChange(e.target.files);
		},
		[handleDicomFilesChange],
	);

	const handleSelectDicomZip = useCallback(
		(e: React.ChangeEvent<HTMLInputElement>) => {
			handleDicomFilesChange(e.target.files);
		},
		[handleDicomFilesChange],
	);

	const handleDropFiles = useCallback(
		(e: React.DragEvent) => {
			e.preventDefault();
			e.stopPropagation();
			setIsDragOverWindow(false);
			if (e.dataTransfer.files) {
				handleDicomFilesChange(e.dataTransfer.files);
			}
		},
		[handleDicomFilesChange],
	);

interface DemoCbctManifest {
	readonly seriesDescription?: string;
	readonly patientName?: string;
	readonly sliceCount?: number;
	readonly voxelSpacing?: readonly [number, number, number];
	readonly slices: readonly string[];
}

	const handleLoadDemoVolume = useCallback(async () => {
		const demoLoadId = ++activeLoadIdRef.current;
		lastRetryFnRef.current = () => {
			void handleLoadDemoVolume();
		};
		const signal = beginAbortableLoad();
		setDicomLoadingStatus("Читаем данные исследования КЛКТ…");
		setDicomProgress(5);
		try {
			// 1. Fetch manifest.json
			let manifest: DemoCbctManifest | null = null;

			try {
				const res = await fetchWithTimeout("/radiology/demo_cbct/manifest.json", signal, DEMO_MANIFEST_TIMEOUT_MS);
				if (res.ok) {
					const data: unknown = await res.json();
					if (
						data &&
						typeof data === "object" &&
						"slices" in data &&
						Array.isArray(data.slices)
					) {
						const safeSlices = data.slices.filter(
							(item): item is string => typeof item === "string",
						);
						const safePatientName =
							"patientName" in data && typeof data.patientName === "string"
								? data.patientName
								: undefined;
						let safeSpacing: readonly [number, number, number] | undefined;
						if ("voxelSpacing" in data && Array.isArray(data.voxelSpacing) && data.voxelSpacing.length === 3) {
							const s0 = data.voxelSpacing[0];
							const s1 = data.voxelSpacing[1];
							const s2 = data.voxelSpacing[2];
							if (typeof s0 === "number" && typeof s1 === "number" && typeof s2 === "number") {
								safeSpacing = [s0, s1, s2];
							}
						}
						manifest = {
							...(safePatientName !== undefined ? { patientName: safePatientName } : {}),
							...(safeSpacing !== undefined ? { voxelSpacing: safeSpacing } : {}),
							slices: safeSlices,
						};
					}
				}
			} catch (err: unknown) {
				if (signal.aborted || demoLoadId !== activeLoadIdRef.current) return;
				if (err instanceof Error && err.name === "TimeoutError") {
					throw err;
				}
				clientLogger.debug("[useCbctDicomLoader] demo manifest fetch failed, falling back to single slice", err, {
					module: "useCbctDicomLoader",
				});
			}

			if (demoLoadId !== activeLoadIdRef.current) return;

			// If manifest is available with slices
			if (manifest && manifest.slices.length > 0) {
				const totalSlices = manifest.slices.length;
				const currentLoadId = demoLoadId;
				const demoPatientName = manifest.patientName || "3D КЛКТ исследование";

				// 2. INSTANT FIRST SLICE (Z=156):
				// Fetch and decode central slice immediately for instant 2D Axial viewport paint (< 1-2s)
				const midIdx = Math.floor(totalSlices / 2);
				setDicomLoadingStatus("Загружаем первый срез КЛКТ…");
				setDicomProgress(8);

				const centerSliceName = manifest.slices[midIdx];
				if (!centerSliceName) {
					throw new Error("Не найден индекс центрального среза КТ в манифесте");
				}
				const centerUrl = centerSliceName.startsWith("/") || centerSliceName.startsWith("http")
					? centerSliceName
					: `/radiology/demo_cbct/${centerSliceName}`;

				const centerRes = await fetchWithTimeout(centerUrl, signal, DEMO_SLICE_TIMEOUT_MS);
				if (!centerRes.ok) throw new Error(`Не удалось загрузить центральный срез: ${centerRes.statusText}`);
				const centerBuf = await centerRes.arrayBuffer();

				if (currentLoadId !== activeLoadIdRef.current) return;

				const centerHeader = parseDicomSliceHeader(centerBuf);
				const width = centerHeader.cols;
				const height = centerHeader.rows;
				const sliceVoxelCount = width * height;
				const totalVoxels = width * height * totalSlices;
				const voxelData = new Int16Array(totalVoxels).fill(-1000);
				const sliceNormalZ = new Float64Array(totalSlices).fill(Number.NaN);
				const sliceValidFlags = new Uint8Array(totalSlices);

				const isSigned = centerHeader.pixelRepresentation === 1;
				const bitsStored = centerHeader.bitsStored > 0 && centerHeader.bitsStored <= 16 ? centerHeader.bitsStored : 16;
				const slope = Number.isFinite(centerHeader.rescaleSlope) && centerHeader.rescaleSlope > 0 ? centerHeader.rescaleSlope : 1.0;
				const intercept = Number.isFinite(centerHeader.rescaleIntercept) ? centerHeader.rescaleIntercept : 0.0;
				const isLinearInteger = slope === 1.0 && Math.floor(intercept) === intercept;
				const intIntercept = intercept | 0;

				const offset = centerHeader.pixelDataByteOffset;
				let rawSlice: Int16Array | Uint16Array;
				if (offset % 2 === 0 && centerBuf.byteLength >= offset + sliceVoxelCount * 2) {
					rawSlice = isSigned ? new Int16Array(centerBuf, offset, sliceVoxelCount) : new Uint16Array(centerBuf, offset, sliceVoxelCount);
				} else {
					const sliceBuf = centerBuf.slice(offset, offset + sliceVoxelCount * 2);
					const validEven = sliceBuf.byteLength - (sliceBuf.byteLength % 2);
					const safeBuf = validEven === sliceBuf.byteLength ? sliceBuf : sliceBuf.slice(0, validEven);
					rawSlice = isSigned ? new Int16Array(safeBuf) : new Uint16Array(safeBuf);
				}

				const baseIdx = midIdx * sliceVoxelCount;
				const centerStats = decodeSliceVoxels({
					rawSlice,
					voxelData,
					baseIdx,
					sliceVoxelCount,
					width,
					height,
					bitsStored,
					isSigned,
					isLinearInteger,
					intIntercept,
					slope,
					intercept,
					hasEmbeddedOverlay: Boolean(centerHeader.hasEmbeddedOverlay),
					flipX: false,
					flipY: false,
				});
				sliceNormalZ[midIdx] = computeSliceNormalDistance(
					centerHeader.imagePositionPatient,
					centerHeader.imageOrientationPatient,
					centerHeader.sliceLocationZ,
				);
				sliceValidFlags[midIdx] = 1;

				const spacingZ = manifest.voxelSpacing?.[2] ?? (centerHeader.sliceThickness > 0.01 ? centerHeader.sliceThickness : 0.25);
				const spacingX = manifest.voxelSpacing?.[0] ?? centerHeader.pixelSpacing.x;
				const spacingY = manifest.voxelSpacing?.[1] ?? centerHeader.pixelSpacing.y;
				const physicalWidthMm = width * spacingX;
				const physicalHeightMm = height * spacingY;
				const physicalDepthMm = totalSlices * spacingZ;
				const centerZMm = (midIdx - totalSlices * 0.5) * spacingZ;

				const previewVol: CbctVoxelVolume = {
					id: `cbct-demo-${currentLoadId}-preview`,
					dimensions: { width, height, depth: totalSlices },
					spacingMm: { x: spacingX, y: spacingY, z: spacingZ },
					originMm: { x: -physicalWidthMm * 0.5, y: -physicalHeightMm * 0.5, z: -physicalDepthMm * 0.5 },
					physicalSizeMm: { x: physicalWidthMm, y: physicalHeightMm, z: physicalDepthMm },
					data: voxelData,
					minHU: centerStats.minHU,
					maxHU: centerStats.maxHU,
					clippedVoxelCount: centerStats.clippedVoxelCount,
					...(centerStats.clippedVoxelCount > 0
						? {
								clippedLowCount: centerStats.clippedLowCount,
								clippedHighCount: centerStats.clippedHighCount,
								preClipMinHU: centerStats.preClipMinHU,
								preClipMaxHU: centerStats.preClipMaxHU,
							}
						: {}),
					rescaleSlope: centerHeader.rescaleSlope,
					rescaleIntercept: centerHeader.rescaleIntercept,
					bitsStored,
					bitsAllocated: centerHeader.bitsAllocated > 0 && centerHeader.bitsAllocated <= 32 ? centerHeader.bitsAllocated : undefined,
					defaultWindowWidth: 4400,
					defaultWindowLevel: 1300,
					isProgressivePreview: true,
					progressiveRevision: 0,
					loadedSliceCount: 1,
					isDisposed: false,
				};

				// Paint instant 2D Axial slice immediately (< 1-2s)
				const wlPreview = calibrateWlFromVolumeData(previewVol.data, 2600, 720);
				setVolume(previewVol);
				setLoadedSliceCount(1);
				setPatientDisplayName(demoPatientName);
				setWindowWidth(wlPreview.windowWidth);
				setWindowLevel(wlPreview.windowLevel);
				setCrosshairMm({ x: 0, y: 0, z: centerZMm });
				setDicomLoadingStatus(`Загружаем срезы: 1 из ${totalSlices}…`);
				setDicomProgress(10);

				// If quick progressive mode requested via URL, stabilize immediately on central slice (Z=156)
				if (totalSlices <= 3) {
					const compactVol: CbctVoxelVolume = {
						...previewVol,
						isProgressivePreview: false,
						progressiveRevision: undefined,
						loadedSliceCount: totalSlices,
					};
					setVolume(compactVol);
					alignArchAndCrosshair(compactVol);
					setLoadedSliceCount(totalSlices);
					setDicomLoadingStatus(null);
					setDicomProgress(100);
					return;
				}

				// If quick preview mode requested explicitly via URL, keep axial slice instant while allowing OPG reconstruction
				if (
					typeof window !== "undefined" &&
					(window.location.search.includes("preview=true") ||
						window.location.search.includes("progressive=true"))
				) {
					alignArchAndCrosshair(previewVol);
					setLoadedSliceCount(totalSlices);
					setDicomLoadingStatus(null);
					setDicomProgress(100);
					return;
				}

				await new Promise<void>((r) => setTimeout(r, 0));

				// 3. SLIDING-WINDOW CONCURRENT STREAMING (HTTP/1.1 Chromium max 6 sockets/origin + 2 prefetch = 8)
				const otherIndices: number[] = [];
				for (let i = 0; i < totalSlices; i++) {
					if (i !== midIdx) otherIndices.push(i);
				}

				const workerBridge = getSharedCbctWorkerBridge();
				const CONCURRENCY = resolveAdaptiveDicomConcurrency();
				const DECODE_CHUNK_SIZE = 16;
				const progressiveCadence = resolveProgressiveUpdateCadence(
					detectIntelUhdOrLowSpecProfile().tier === "low",
				);
				let loadedSlices = 1;
				let decodedSliceCount = 1;
				let lastPublishedDecodedCount = 1;
				let progressiveRevision = 0;
				let lastProgressivePublishMs = typeof performance !== "undefined" ? performance.now() : Date.now();
				let globalMinHU = centerStats.minHU;
				let globalMaxHU = centerStats.maxHU;
				let globalClippedVoxels = centerStats.clippedVoxelCount;
				let globalClippedLow = centerStats.clippedLowCount;
				let globalClippedHigh = centerStats.clippedHighCount;
				let globalPreClipMinHU = centerStats.clippedVoxelCount > 0 ? centerStats.preClipMinHU : Infinity;
				let globalPreClipMaxHU = centerStats.clippedVoxelCount > 0 ? centerStats.preClipMaxHU : -Infinity;
				let nextQueueCursor = 0;
				let lastProgressUiMs = lastProgressivePublishMs;
				const pendingDecodeQueue: Array<{ idx: number; ab: ArrayBuffer; header: ReturnType<typeof parseDicomSliceHeader> }> = [];
				const headerByIdx = new Map<number, ReturnType<typeof parseDicomSliceHeader>>();
				let decodeInFlight: Promise<void> = Promise.resolve();

				const flushDecodeBatch = async (forceAll: boolean) => {
					if (signal.aborted || currentLoadId !== activeLoadIdRef.current) return;
					if (!forceAll && pendingDecodeQueue.length < DECODE_CHUNK_SIZE) return;
					const batch = pendingDecodeQueue.splice(0, forceAll ? pendingDecodeQueue.length : DECODE_CHUNK_SIZE);
					if (batch.length === 0) return;

					const validBatch = batch.filter(
						(item) =>
							item.header.cols === width &&
							item.header.rows === height &&
							!isLocalizerOrScoutSlice(item.header),
					);
					const tasks: DecodeDicomSliceTask[] = validBatch.map((item) => ({
						sliceIndex: item.idx,
						buffer: item.ab,
						pixelDataByteOffset: item.header.pixelDataByteOffset,
						width,
						height,
						bitsStored,
						isSigned,
						hasEmbeddedOverlay: Boolean(item.header.hasEmbeddedOverlay),
						rescaleSlope: slope,
						rescaleIntercept: intercept,
						flipX: false,
						flipY: false,
					}));

					let decodedBatch;
					try {
						decodedBatch = await workerBridge.decodeDicomSlices(tasks, true);
					} catch (workerErr: unknown) {
						const canFallback = tasks.every((t) => t.buffer.byteLength > 0);
						if (!canFallback) {
							throw workerErr;
						}
						clientLogger.warn("[useCbctDicomLoader] Worker slice decode failed, using CPU fallback", workerErr, {
							module: "useCbctDicomLoader",
						});
						decodedBatch = syncDecodeDicomSlices(tasks);
					}
					if (signal.aborted || currentLoadId !== activeLoadIdRef.current) return;

					headerByIdx.clear();
					for (const item of validBatch) {
						headerByIdx.set(item.idx, item.header);
					}
					for (const res of decodedBatch) {
						voxelData.set(res.data, res.sliceIndex * sliceVoxelCount);
						const hdr = headerByIdx.get(res.sliceIndex);
						if (hdr) {
							sliceNormalZ[res.sliceIndex] = computeSliceNormalDistance(
								hdr.imagePositionPatient,
								hdr.imageOrientationPatient,
								hdr.sliceLocationZ,
							);
							sliceValidFlags[res.sliceIndex] = 1;
						}
						decodedSliceCount += 1;
						if (res.minHU < globalMinHU) globalMinHU = res.minHU;
						if (res.maxHU > globalMaxHU) globalMaxHU = res.maxHU;
						if ((res.clippedVoxelCount ?? 0) > 0) {
							globalClippedVoxels += res.clippedVoxelCount ?? 0;
							globalClippedLow += res.clippedLowCount ?? 0;
							globalClippedHigh += res.clippedHighCount ?? 0;
							if (res.preClipMinHU !== undefined && res.preClipMinHU < globalPreClipMinHU) {
								globalPreClipMinHU = res.preClipMinHU;
							}
							if (res.preClipMaxHU !== undefined && res.preClipMaxHU > globalPreClipMaxHU) {
								globalPreClipMaxHU = res.preClipMaxHU;
							}
						}
					}
					const nowPublishMs = typeof performance !== "undefined" ? performance.now() : Date.now();
					if (
						shouldPublishProgressiveVolumeUpdate({
							decodedSliceCount,
							lastPublishedDecodedCount,
							totalSlices,
							elapsedMs: nowPublishMs - lastProgressivePublishMs,
							cadence: progressiveCadence,
							isAborted:
								signal.aborted || !isMountedRef.current || currentLoadId !== activeLoadIdRef.current,
						})
					) {
						lastPublishedDecodedCount = decodedSliceCount;
						lastProgressivePublishMs = nowPublishMs;
						progressiveRevision += 1;
						const nextLoadedCount = decodedSliceCount;
						const nextMinHU = globalMinHU;
						const nextMaxHU = globalMaxHU;
						const nextClippedVoxels = globalClippedVoxels;
						const nextClippedLow = globalClippedLow;
						const nextClippedHigh = globalClippedHigh;
						const nextPreClipMin = globalPreClipMinHU;
						const nextPreClipMax = globalPreClipMaxHU;
						const nextRev = progressiveRevision;
						setVolume((prev) => {
							if (!prev || prev.id !== previewVol.id || prev.isDisposed) return prev;
							return {
								...prev,
								data: voxelData,
								minHU: nextMinHU,
								maxHU: nextMaxHU,
								clippedVoxelCount: nextClippedVoxels,
								...(nextClippedVoxels > 0
									? {
											clippedLowCount: nextClippedLow,
											clippedHighCount: nextClippedHigh,
											preClipMinHU: Number.isFinite(nextPreClipMin) ? nextPreClipMin : nextMinHU,
											preClipMaxHU: Number.isFinite(nextPreClipMax) ? nextPreClipMax : nextMaxHU,
										}
									: {}),
								loadedSliceCount: nextLoadedCount,
								progressiveRevision: nextRev,
								isProgressivePreview: true,
							};
						});
					}
				};

				const scheduleDecodeIfNeeded = (forceAll = false) => {
					if (pendingDecodeQueue.length >= DECODE_CHUNK_SIZE || (forceAll && pendingDecodeQueue.length > 0)) {
						decodeInFlight = decodeInFlight.then(() => flushDecodeBatch(forceAll));
					}
					return decodeInFlight;
				};

				const batchAbort = new AbortController();
				const onOuterAbort = () => {
					if (!batchAbort.signal.aborted) batchAbort.abort(signal.reason);
				};
				if (signal.aborted) {
					batchAbort.abort(signal.reason);
				} else {
					signal.addEventListener("abort", onOuterAbort, { once: true });
				}

				const streamWorker = async () => {
					try {
						while (true) {
							if (signal.aborted || batchAbort.signal.aborted || currentLoadId !== activeLoadIdRef.current) return;
							const pos = nextQueueCursor++;
							if (pos >= otherIndices.length) return;
							const idx = otherIndices[pos];
							if (idx === undefined) return;
							const name = manifest.slices[idx];
							if (!name) {
								throw new Error(`Отсутствует срез #${idx + 1} в исследовании КЛКТ`);
							}
							const u = name.startsWith("/") || name.startsWith("http") ? name : `/radiology/demo_cbct/${name}`;
							const res = await fetchSliceWithRetry(u, batchAbort.signal, DEMO_SLICE_TIMEOUT_MS);
							if (!res.ok) throw new Error(`HTTP ${res.status} при загрузке среза ${idx + 1}`);
							const ab = await res.arrayBuffer();
							if (signal.aborted || batchAbort.signal.aborted || currentLoadId !== activeLoadIdRef.current) return;

							pendingDecodeQueue.push({ idx, ab, header: parseDicomSliceHeader(ab) });
							loadedSlices += 1;

							const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
							if (
								isMountedRef.current &&
								(nowMs - lastProgressUiMs >= 140 || loadedSlices >= totalSlices)
							) {
								lastProgressUiMs = nowMs;
								const pct = 10 + Math.round((loadedSlices / totalSlices) * 88);
								setLoadedSliceCount(loadedSlices);
								setDicomProgress(pct);
								setDicomLoadingStatus(`Загружаем срезы: ${loadedSlices} из ${totalSlices} · ${pct}%`);
							}

							if (pendingDecodeQueue.length >= DECODE_CHUNK_SIZE * 2) {
								await scheduleDecodeIfNeeded(false);
							} else {
								void scheduleDecodeIfNeeded(false);
							}
						}
					} catch (workerErr: unknown) {
						if (!batchAbort.signal.aborted) batchAbort.abort(workerErr);
						throw workerErr;
					}
				};

				try {
					await Promise.all(Array.from({ length: Math.min(CONCURRENCY, otherIndices.length) }, () => streamWorker()));
				} finally {
					signal.removeEventListener("abort", onOuterAbort);
					if (signal.aborted || currentLoadId !== activeLoadIdRef.current) {
						pendingDecodeQueue.length = 0;
						headerByIdx.clear();
					}
				}
				await scheduleDecodeIfNeeded(true);
				pendingDecodeQueue.length = 0;
				headerByIdx.clear();

				if (signal.aborted || currentLoadId !== activeLoadIdRef.current) return;

				// 4. FINAL VOLUME STABILIZATION: Sort slices Caudal->Cranial (inferior->superior)
				// strictly matching realDicomSliceOrganizer so Coronal/Sagittal/3D Skull never invert Z.
				const validIndices: number[] = [];
				for (let i = 0; i < totalSlices; i++) {
					if (sliceValidFlags[i] === 1) validIndices.push(i);
				}
				const sortedIndices = validIndices.length > 0 ? [...validIndices] : Array.from({ length: totalSlices }, (_, i) => i);
				sortedIndices.sort((a, b) => {
					const da = sliceNormalZ[a];
					const db = sliceNormalZ[b];
					const validA = typeof da === "number" && Number.isFinite(da);
					const validB = typeof db === "number" && Number.isFinite(db);
					if (validA && validB && Math.abs(da - db) > 0.0001) return da - db;
					return a - b;
				});
				const effectiveDepth = sortedIndices.length;
				const needsReorder =
					effectiveDepth !== totalSlices ||
					sortedIndices.some((srcIdx, dstIdx) => srcIdx !== dstIdx);
				if (needsReorder && effectiveDepth > 0) {
					// Append dropped scout indices so permutation is always a bijection over 0..totalSlices-1,
					// enabling 100% in-place cycle swap using only 1 slice (~600 KB) of scratch RAM.
					const validSet = new Set(sortedIndices);
					const fullPerm = [...sortedIndices];
					for (let i = 0; i < totalSlices; i++) {
						if (!validSet.has(i)) fullPerm.push(i);
					}
					const scratchSlice = new Int16Array(sliceVoxelCount);
					const visited = new Uint8Array(totalSlices);
					for (let i = 0; i < totalSlices; i++) {
						if (visited[i] === 1 || fullPerm[i] === i) {
							visited[i] = 1;
							continue;
						}
						let cur = i;
						scratchSlice.set(voxelData.subarray(cur * sliceVoxelCount, (cur + 1) * sliceVoxelCount));
						while (true) {
							visited[cur] = 1;
							const nextSrc = fullPerm[cur] ?? cur;
							if (nextSrc === i) {
								voxelData.set(scratchSlice, cur * sliceVoxelCount);
								break;
							}
							voxelData.set(
								voxelData.subarray(nextSrc * sliceVoxelCount, (nextSrc + 1) * sliceVoxelCount),
								cur * sliceVoxelCount,
							);
							cur = nextSrc;
						}
					}
				}

				const finalDepthMm = effectiveDepth * spacingZ;
				const finalData = effectiveDepth < totalSlices ? voxelData.subarray(0, effectiveDepth * sliceVoxelCount) : voxelData;

				const finalVol: CbctVoxelVolume = {
					...previewVol,
					id: `cbct-demo-${currentLoadId}`,
					dimensions: { width, height, depth: effectiveDepth },
					originMm: { x: -physicalWidthMm * 0.5, y: -physicalHeightMm * 0.5, z: -finalDepthMm * 0.5 },
					physicalSizeMm: { x: physicalWidthMm, y: physicalHeightMm, z: finalDepthMm },
					data: finalData,
					minHU: globalMinHU,
					maxHU: globalMaxHU,
					clippedVoxelCount: globalClippedVoxels,
					...(globalClippedVoxels > 0
						? {
								clippedLowCount: globalClippedLow,
								clippedHighCount: globalClippedHigh,
								preClipMinHU: Number.isFinite(globalPreClipMinHU) ? globalPreClipMinHU : globalMinHU,
								preClipMaxHU: Number.isFinite(globalPreClipMaxHU) ? globalPreClipMaxHU : globalMaxHU,
							}
						: {}),
					loadedSliceCount: effectiveDepth,
					progressiveRevision: undefined,
					isProgressivePreview: false,
				};

				setVolume(finalVol);
				setLoadedSliceCount(effectiveDepth);
				const wlFinal = calibrateWlFromVolumeData(finalVol.data, 2600, 720);
				setWindowWidth(wlFinal.windowWidth);
				setWindowLevel(wlFinal.windowLevel);
				if (typeof window !== "undefined") {
					Reflect.set(window, "__cbctDemoVolume", finalVol);
				}

				alignArchAndCrosshair(finalVol);
				lastRetryFnRef.current = null;
				setDicomLoadingStatus(null);
				setDicomProgress(100);
				return;
			}

			// Fallback if demo_cbct folder is missing: load single slice fixture
			if (demoLoadId !== activeLoadIdRef.current) return;
			setDicomLoadingStatus("Загружаем резервный снимок КЛКТ…");
			setDicomProgress(20);
			const fallbackRes = await fetchWithTimeout("/radiology/kavo_op300_cbct_slice.dcm", signal, DEMO_SLICE_TIMEOUT_MS);
			if (demoLoadId !== activeLoadIdRef.current) return;
			if (!fallbackRes.ok) {
				throw new Error(`Не удалось загрузить демо-файл: ${fallbackRes.statusText}`);
			}
			const blob = await fallbackRes.blob();
			if (demoLoadId !== activeLoadIdRef.current) return;
			const file = new File([blob], "kavo_op300_cbct_slice.dcm", { type: "application/dicom" });
			await handleDicomFilesChange([file]);
		} catch (err: unknown) {
			setDicomLoadingStatus(null);
			setDicomProgress(0);
			if (isAbortError(err, signal)) return;
			if (demoLoadId !== activeLoadIdRef.current) return;
			clientLogger.warn("[useCbctDicomLoader] Demo CBCT load failed", err, { module: "useCbctDicomLoader" });
			const msg = formatCbctLoadErrorRu(err);
			setDicomLoadError(msg);
		}
	}, [
		alignArchAndCrosshair,
		beginAbortableLoad,
		handleDicomFilesChange,
		setLoadedSliceCount,
		setPatientDisplayName,
		setVolume,
		setWindowLevel,
		setWindowWidth,
		setCrosshairMm,
	]);

	const handleLoadImageIds = useCallback(
		async (imageIds: readonly string[]) => {
			if (!imageIds || imageIds.length === 0) return;
			const currentLoadId = ++activeLoadIdRef.current;
			lastRetryFnRef.current = () => {
				void handleLoadImageIds(imageIds);
			};
			const signal = beginAbortableLoad();
			const isSingleFile = imageIds.length === 1;
			setDicomLoadingStatus(isSingleFile ? "Загружаем снимок…" : `Загружаем срезы: 0 из ${imageIds.length}…`);
			setDicomProgress(isSingleFile ? 0 : 4);
			try {
				let loaded = 0;
				let nextCursor = 0;
				let lastProgressUiMs = typeof performance !== "undefined" ? performance.now() : Date.now();
				const totalCount = imageIds.length;
				const sliceBuffers: Array<{ buffer: ArrayBuffer; fileName: string }> = new Array(totalCount);
				const concurrency = resolveAdaptiveDicomConcurrency();
				const authHeaders = getDenteAuthHeaders({ Accept: "application/dicom" });
				const batchAbort = new AbortController();
				const onOuterAbort = () => {
					if (!batchAbort.signal.aborted) batchAbort.abort(signal.reason);
				};
				if (signal.aborted) {
					batchAbort.abort(signal.reason);
				} else {
					signal.addEventListener("abort", onOuterAbort, { once: true });
				}

				const worker = async () => {
					try {
						while (true) {
							if (signal.aborted || batchAbort.signal.aborted || currentLoadId !== activeLoadIdRef.current) return;
							const idx = nextCursor++;
							if (idx >= totalCount) return;
							const rawId = imageIds[idx];
							if (!rawId) continue;
							const cleanUrl = rawId.replace(/^wadouri:/, "");
							const res = await fetch(cleanUrl, { headers: authHeaders, signal: batchAbort.signal });
							if (!res.ok) throw new Error(`HTTP ${res.status} при загрузке среза ${idx + 1}`);
							const ab = await readResponseArrayBufferWithProgress(res, {
								signal: batchAbort.signal,
								onBytesProgress: isSingleFile
									? (loadedBytes, totalBytes) => {
										if (currentLoadId !== activeLoadIdRef.current) return;
										if (totalBytes && totalBytes > 0) {
											const bytePct = Math.round((loadedBytes / totalBytes) * 100);
											const mappedPct = Math.max(2, Math.min(45, Math.round((loadedBytes / totalBytes) * 45)));
											setDicomProgress(mappedPct);
											setDicomLoadingStatus(`Загружаем снимок: ${bytePct}% (${formatLoadedMegabytesRu(loadedBytes)})`);
										} else {
											setDicomProgress(0);
											setDicomLoadingStatus(`Загружаем снимок: ${formatLoadedMegabytesRu(loadedBytes)}…`);
										}
									}
									: undefined,
							});
							if (signal.aborted || batchAbort.signal.aborted || currentLoadId !== activeLoadIdRef.current) return;
							sliceBuffers[idx] = {
								buffer: ab,
								fileName: `slice_${String(idx).padStart(3, "0")}.dcm`,
							};
							loaded += 1;
							if (!isSingleFile) {
								const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
								if (nowMs - lastProgressUiMs >= 100 || loaded >= totalCount) {
									lastProgressUiMs = nowMs;
									const pct = 4 + Math.round((loaded / totalCount) * 41);
									setDicomProgress(pct);
									setDicomLoadingStatus(`Загружаем срезы: ${loaded} из ${totalCount} · ${pct}%`);
								}
							}
						}
					} catch (workerErr: unknown) {
						if (!batchAbort.signal.aborted) batchAbort.abort(workerErr);
						throw workerErr;
					}
				};

				try {
					await Promise.all(
						Array.from({ length: Math.min(concurrency, totalCount) }, () => worker()),
					);
				} finally {
					signal.removeEventListener("abort", onOuterAbort);
				}

				if (signal.aborted || currentLoadId !== activeLoadIdRef.current) return;
				const completedBuffers = sliceBuffers.filter(
					(entry): entry is { buffer: ArrayBuffer; fileName: string } => entry !== undefined,
				);
				const vol = await buildVolumeFromDicomBuffers(completedBuffers, {
					onProgress: (pct, msg) => {
						if (currentLoadId !== activeLoadIdRef.current) return;
						setDicomProgress(45 + Math.round(pct * 0.55));
						setDicomLoadingStatus(msg);
					},
					onProgressiveVolumeReady: (preview) => handleProgressiveVolumeReady(preview, currentLoadId),
					workerBridge: getSharedCbctWorkerBridge(),
					enableProgressiveLOD: true,
					signal,
				});
				if (currentLoadId !== activeLoadIdRef.current) return;
				setVolume(vol);
				setLoadedSliceCount(vol.dimensions.depth);
				setPatientDisplayName(resolvedPatientName);
				const wlIds = calibrateWlFromVolumeData(vol.data, vol.defaultWindowWidth ?? 2600, vol.defaultWindowLevel ?? 720);
				setWindowWidth(wlIds.windowWidth);
				setWindowLevel(wlIds.windowLevel);
				const arch = alignArchAndCrosshair(vol);
				lastRetryFnRef.current = null;
				setDicomLoadingStatus(null);
				setDicomProgress(100);
				showToast(`Загружена 3D КЛКТ: ${vol.dimensions.depth} срезов, дуга ОПТГ ${arch.totalArcLengthMm.toFixed(1)} мм`, "success");
			} catch (err: unknown) {
				if (currentLoadId !== activeLoadIdRef.current) return;
				setDicomLoadingStatus(null);
				setDicomProgress(0);
				if (isAbortError(err, signal)) return;
				clientLogger.warn("[useCbctDicomLoader] Image IDs CBCT load failed", err, { module: "useCbctDicomLoader" });
				const msg = formatCbctLoadErrorRu(err);
				setDicomLoadError(msg);
			}
		},
		[alignArchAndCrosshair, beginAbortableLoad, handleProgressiveVolumeReady, resolvedPatientName, setLoadedSliceCount, setPatientDisplayName, setVolume, setWindowLevel, setWindowWidth],
	);

	const retryLastLoad = useCallback(() => {
		lastRetryFnRef.current?.();
	}, []);

	return {
		dicomLoadingStatus,
		dicomProgress,
		dicomLoadError,
		isDragOverWindow,
		setIsDragOverWindow,
		folderInputRef,
		zipInputRef,
		handleDicomFilesChange,
		handleLoadFromDicomweb,
		handleLoadImageIds,
		handleSelectDicomFolder,
		handleSelectDicomZip,
		handleDropFiles,
		handleLoadDemoVolume,
		abortLoad,
		retryLastLoad,
	};
}
