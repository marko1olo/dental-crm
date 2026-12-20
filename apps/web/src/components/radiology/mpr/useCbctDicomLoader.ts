import React, { useCallback, useEffect, useRef, useState } from "react";
import type { CbctVoxelVolume, Point3D } from "../cbctMprMath";
import { registerCbctAbortController } from "../cbctMemoryPurge";
import { calibrateWlFromVolumeData } from "../cbctLutMath";
import type { DentalArchCurve } from "../dentalCurveEngine";
import {
	autoDetectDentalArch,
	findOcclusalZPlane,
} from "../dentalCurveEngine";
import {
	buildVolumeFromDicomFiles,
	buildVolumeFromDicomZip,
	buildVolumeFromDicomweb,
	parseDicomSliceHeader,
	decodeSliceVoxels,
	isLocalizerOrScoutSlice,
} from "../realDicomVolumeLoader";
import { computeSliceNormalDistance } from "../dicomSliceHeaderParser";
import {
	getSharedCbctWorkerBridge,
	syncDecodeDicomSlices,
	type DecodeDicomSliceTask,
} from "./cbctWorkerBridge";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { getDenteAuthHeaders } from "../../../lib/denteRequestHeaders";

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
	const [isDragOverWindow, setIsDragOverWindow] = useState<boolean>(false);

	const folderInputRef = useRef<HTMLInputElement | null>(null);
	const zipInputRef = useRef<HTMLInputElement | null>(null);
	const activeLoadIdRef = useRef<number>(0);
	const abortControllerRef = useRef<AbortController | null>(null);
	const unregisterAbortRef = useRef<(() => void) | null>(null);

	const beginAbortableLoad = useCallback((): AbortSignal => {
		if (abortControllerRef.current && !abortControllerRef.current.signal.aborted) {
			abortControllerRef.current.abort("superseded_by_new_cbct_load");
		}
		unregisterAbortRef.current?.();
		const nextCtrl = new AbortController();
		abortControllerRef.current = nextCtrl;
		unregisterAbortRef.current = registerCbctAbortController(nextCtrl);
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
		setDicomLoadingStatus(null);
		setDicomProgress(0);
		setVolume((prev) => (prev?.isProgressivePreview ? { ...prev, isProgressivePreview: false } : prev));
	}, [setVolume]);

	useEffect(() => {
		return () => {
			if (abortControllerRef.current && !abortControllerRef.current.signal.aborted) {
				abortControllerRef.current.abort("cbct_dicom_loader_unmounted");
			}
			unregisterAbortRef.current?.();
			unregisterAbortRef.current = null;
			abortControllerRef.current = null;
		};
	}, []);

	const alignArchAndCrosshair = useCallback((vol: CbctVoxelVolume) => {
		const arch = autoDetectDentalArch(vol, jawType, 12.0, 2.0);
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
			const zipFile = fileArray.find((f) => f.name.toLowerCase().endsWith(".zip"));
			if (zipFile) {
				setDicomLoadingStatus("Распаковка ZIP-архива КТ...");
				setDicomProgress(5);
				try {
					const buf = await zipFile.arrayBuffer();
					const vol = await buildVolumeFromDicomZip(buf, {
						onProgress: (pct, msg) => {
							if (currentLoadId !== activeLoadIdRef.current) return;
							setDicomProgress(pct);
							setDicomLoadingStatus(msg);
						},
						onProgressiveVolumeReady: (preview) => handleProgressiveVolumeReady(preview, currentLoadId),
						workerBridge: getSharedCbctWorkerBridge(),
						enableProgressiveLOD: true,
					});

					if (currentLoadId !== activeLoadIdRef.current) return;
					setVolume(vol);
					setLoadedSliceCount(vol.dimensions.depth);
					const wlZip = calibrateWlFromVolumeData(vol.data, vol.defaultWindowWidth ?? 2600, vol.defaultWindowLevel ?? 720);
					setWindowWidth(wlZip.windowWidth);
					setWindowLevel(wlZip.windowLevel);
					alignArchAndCrosshair(vol);
					setDicomLoadingStatus(null);
					showToast(`Загружен ZIP-архив КТ: ${vol.dimensions.depth} срезов, дуга ОПТГ авто-выровнена`, "success");
				} catch (err: unknown) {
					if (currentLoadId !== activeLoadIdRef.current) return;
					setDicomLoadingStatus(null);
					showToast(err instanceof Error ? err.message : "Ошибка архива", "error");
				}
				return;
			}

			const dcmFiles = fileArray.filter(
				(f) => f.name.toLowerCase().endsWith(".dcm") || f.name.toLowerCase().endsWith(".dicom") || !f.name.includes("."),
			);

			if (dcmFiles.length === 0) {
				showToast("В выбранных файлах не найдено файлов DICOM (.dcm)", "error");
				return;
			}

			setDicomLoadingStatus(`Загрузка ${dcmFiles.length} срезов DICOM...`);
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
				});

				if (currentLoadId !== activeLoadIdRef.current) return;
				setVolume(vol);
				setLoadedSliceCount(vol.dimensions.depth);
				setPatientDisplayName(resolvedPatientName);
				const wlFiles = calibrateWlFromVolumeData(vol.data, vol.defaultWindowWidth ?? 2600, vol.defaultWindowLevel ?? 720);
				setWindowWidth(wlFiles.windowWidth);
				setWindowLevel(wlFiles.windowLevel);
				const arch = alignArchAndCrosshair(vol);
				setDicomLoadingStatus(null);
				showToast(`КЛКТ: ${vol.dimensions.depth} срезов · дуга ${arch.totalArcLengthMm.toFixed(0)} мм`, "success", 1800);
			} catch (err: unknown) {
				if (currentLoadId !== activeLoadIdRef.current) return;
				setDicomLoadingStatus(null);
				const msg = err instanceof Error ? err.message : "Ошибка чтения DICOM";
				showToast(msg, "error");
			}
		},
		[alignArchAndCrosshair, handleProgressiveVolumeReady, resolvedPatientName, setLoadedSliceCount, setPatientDisplayName, setVolume, setWindowLevel, setWindowWidth],
	);

	const handleLoadFromDicomweb = useCallback(
		async (studyUid: string, seriesUid: string) => {
			const currentLoadId = ++activeLoadIdRef.current;
			setDicomLoadingStatus("Загрузка исследования из DICOMweb...");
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
				});
				if (currentLoadId !== activeLoadIdRef.current) return;
				setVolume(vol);
				setLoadedSliceCount(vol.dimensions.depth);
				setPatientDisplayName(resolvedPatientName);
				const wlDw = calibrateWlFromVolumeData(vol.data, vol.defaultWindowWidth ?? 2600, vol.defaultWindowLevel ?? 720);
				setWindowWidth(wlDw.windowWidth);
				setWindowLevel(wlDw.windowLevel);
				alignArchAndCrosshair(vol);
				setDicomLoadingStatus(null);
				showToast(`Загружено КТ из DICOMweb: ${vol.dimensions.depth} срезов`, "success");
			} catch (err: unknown) {
				if (currentLoadId !== activeLoadIdRef.current) return;
				setDicomLoadingStatus(null);
				const msg = err instanceof Error ? err.message : "Ошибка DICOMweb";
				showToast(msg, "error");
			}
		},
		[alignArchAndCrosshair, handleProgressiveVolumeReady, resolvedPatientName, setLoadedSliceCount, setPatientDisplayName, setVolume, setWindowLevel, setWindowWidth],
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
		const signal = beginAbortableLoad();
		setDicomLoadingStatus("Чтение манифеста многосрезовой 3D КЛКТ...");
		setDicomProgress(5);
		try {
			// 1. Fetch manifest.json
			let manifest: DemoCbctManifest | null = null;

			try {
				const res = await fetch("/radiology/demo_cbct/manifest.json", { signal });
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
				setDicomLoadingStatus(`Загрузка центрального среза КТ (Z=${midIdx + 1})...`);
				setDicomProgress(8);

				const centerSliceName = manifest.slices[midIdx];
				if (!centerSliceName) {
					throw new Error("Не найден индекс центрального среза КТ в манифесте");
				}
				const centerUrl = centerSliceName.startsWith("/") || centerSliceName.startsWith("http")
					? centerSliceName
					: `/radiology/demo_cbct/${centerSliceName}`;

				const centerRes = await fetch(centerUrl, { signal });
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
				const mask = bitsStored < 16 ? (1 << bitsStored) - 1 : 0xffff;
				const signBit = bitsStored < 16 ? 1 << (bitsStored - 1) : 0x8000;
				const signExt = bitsStored < 16 ? 1 << bitsStored : 0x10000;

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
					mask,
					signBit,
					signExt,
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
					rescaleSlope: centerHeader.rescaleSlope,
					rescaleIntercept: centerHeader.rescaleIntercept,
					defaultWindowWidth: 4400,
					defaultWindowLevel: 1300,
					isProgressivePreview: true,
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
				setDicomLoadingStatus(`Загрузка 3D КЛКТ (1/${totalSlices})...`);
				setDicomProgress(10);

				// If quick progressive mode requested via URL, stabilize immediately on central slice (Z=156)
				if (totalSlices <= 3) {
					const compactVol: CbctVoxelVolume = { ...previewVol, isProgressivePreview: false };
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
				const CONCURRENCY = 8;
				const DECODE_CHUNK_SIZE = 16;
				let loadedSlices = 1;
				let globalMinHU = centerStats.minHU;
				let globalMaxHU = centerStats.maxHU;
				let nextQueueCursor = 0;
				let lastProgressUiMs = typeof performance !== "undefined" ? performance.now() : Date.now();
				const pendingDecodeQueue: Array<{ idx: number; ab: ArrayBuffer; header: ReturnType<typeof parseDicomSliceHeader> }> = [];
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
						rescaleSlope: slope,
						rescaleIntercept: intercept,
						flipX: false,
						flipY: false,
					}));

					let decodedBatch;
					try {
						decodedBatch = await workerBridge.decodeDicomSlices(tasks, false);
					} catch (workerErr: unknown) {
						clientLogger.warn("[useCbctDicomLoader] Worker slice decode failed, using CPU fallback", workerErr, {
							module: "useCbctDicomLoader",
						});
						decodedBatch = syncDecodeDicomSlices(tasks);
					}
					if (signal.aborted || currentLoadId !== activeLoadIdRef.current) return;

					const headerByIdx = new Map<number, ReturnType<typeof parseDicomSliceHeader>>();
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
						if (res.minHU < globalMinHU) globalMinHU = res.minHU;
						if (res.maxHU > globalMaxHU) globalMaxHU = res.maxHU;
					}
				};

				const scheduleDecodeIfNeeded = (forceAll = false) => {
					if (pendingDecodeQueue.length >= DECODE_CHUNK_SIZE || (forceAll && pendingDecodeQueue.length > 0)) {
						decodeInFlight = decodeInFlight.then(() => flushDecodeBatch(forceAll));
					}
					return decodeInFlight;
				};

				const streamWorker = async () => {
					while (true) {
						if (signal.aborted || currentLoadId !== activeLoadIdRef.current) return;
						const pos = nextQueueCursor++;
						if (pos >= otherIndices.length) return;
						const idx = otherIndices[pos];
						if (idx === undefined) return;
						const name = manifest.slices[idx];
						if (!name) {
							throw new Error(`Отсутствует имя среза #${idx} в манифесте КЛКТ`);
						}
						const u = name.startsWith("/") || name.startsWith("http") ? name : `/radiology/demo_cbct/${name}`;
						const res = await fetch(u, { signal });
						if (!res.ok) throw new Error(`HTTP ${res.status} при загрузке ${name}`);
						const ab = await res.arrayBuffer();
						if (signal.aborted || currentLoadId !== activeLoadIdRef.current) return;

						pendingDecodeQueue.push({ idx, ab, header: parseDicomSliceHeader(ab) });
						loadedSlices += 1;

						const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
						if (nowMs - lastProgressUiMs >= 140 || loadedSlices >= totalSlices) {
							lastProgressUiMs = nowMs;
							const pct = 10 + Math.round((loadedSlices / totalSlices) * 88);
							setLoadedSliceCount(loadedSlices);
							setDicomProgress(pct);
							setDicomLoadingStatus(`Дозагрузка объёма (${loadedSlices}/${totalSlices})...`);
						}

						if (pendingDecodeQueue.length >= DECODE_CHUNK_SIZE * 2) {
							await scheduleDecodeIfNeeded(false);
						} else {
							void scheduleDecodeIfNeeded(false);
						}
					}
				};

				await Promise.all(Array.from({ length: Math.min(CONCURRENCY, otherIndices.length) }, () => streamWorker()));
				await scheduleDecodeIfNeeded(true);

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
				setDicomLoadingStatus(null);
				setDicomProgress(100);
				return;
			}

			// Fallback if demo_cbct folder is missing: load single slice fixture
			if (demoLoadId !== activeLoadIdRef.current) return;
			setDicomLoadingStatus("Загрузка тестового среза КТ (резервный режим)...");
			setDicomProgress(20);
			const fallbackRes = await fetch("/radiology/kavo_op300_cbct_slice.dcm", { signal });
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
			setVolume((prev) => (prev?.isProgressivePreview ? { ...prev, isProgressivePreview: false } : prev));
			if (signal.aborted || (err instanceof Error && err.name === "AbortError")) return;
			if (demoLoadId !== activeLoadIdRef.current) return;
			const msg = err instanceof Error ? err.message : "Ошибка загрузки демо КТ";
			showToast(msg, "error");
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
			const signal = beginAbortableLoad();
			setDicomLoadingStatus(`Загрузка ${imageIds.length} срезов КТ...`);
			setDicomProgress(5);
			try {
				let loaded = 0;
				const files: File[] = [];
				const CHUNK_SIZE = 10;
				const authHeaders = getDenteAuthHeaders({ Accept: "application/dicom" });
				for (let i = 0; i < imageIds.length; i += CHUNK_SIZE) {
					if (currentLoadId !== activeLoadIdRef.current) return;
					const chunk = imageIds.slice(i, i + CHUNK_SIZE);
					const chunkFiles = await Promise.all(
						chunk.map(async (id, idx) => {
							const cleanUrl = id.replace(/^wadouri:/, "");
							const res = await fetch(cleanUrl, { headers: authHeaders, signal });
							if (!res.ok) throw new Error(`HTTP ${res.status} при загрузке среза ${i + idx + 1}`);
							const blob = await res.blob();
							return new File([blob], `slice_${String(i + idx).padStart(3, "0")}.dcm`, { type: "application/dicom" });
						}),
					);
					files.push(...chunkFiles);
					loaded += chunkFiles.length;
					setDicomProgress(5 + Math.round((loaded / imageIds.length) * 40));
					setDicomLoadingStatus(`Загружено ${loaded} из ${imageIds.length} срезов...`);
					await new Promise<void>((r) => setTimeout(r, 0));
				}
				if (currentLoadId !== activeLoadIdRef.current) return;
				const vol = await buildVolumeFromDicomFiles(files, {
					onProgress: (pct, msg) => {
						if (currentLoadId !== activeLoadIdRef.current) return;
						setDicomProgress(45 + Math.round(pct * 0.55));
						setDicomLoadingStatus(msg);
					},
					onProgressiveVolumeReady: (preview) => handleProgressiveVolumeReady(preview, currentLoadId),
					workerBridge: getSharedCbctWorkerBridge(),
					enableProgressiveLOD: true,
				});
				if (currentLoadId !== activeLoadIdRef.current) return;
				setVolume(vol);
				setLoadedSliceCount(vol.dimensions.depth);
				setPatientDisplayName(resolvedPatientName);
				const wlIds = calibrateWlFromVolumeData(vol.data, vol.defaultWindowWidth ?? 2600, vol.defaultWindowLevel ?? 720);
				setWindowWidth(wlIds.windowWidth);
				setWindowLevel(wlIds.windowLevel);
				const arch = alignArchAndCrosshair(vol);
				setDicomLoadingStatus(null);
				setDicomProgress(100);
				showToast(`Загружена 3D КЛКТ: ${vol.dimensions.depth} срезов, дуга ОПТГ ${arch.totalArcLengthMm.toFixed(1)} мм`, "success");
			} catch (err: unknown) {
				if (currentLoadId !== activeLoadIdRef.current) return;
				setDicomLoadingStatus(null);
				setDicomProgress(0);
				const msg = err instanceof Error ? err.message : "Ошибка загрузки срезов";
				showToast(msg, "error");
			}
		},
		[alignArchAndCrosshair, beginAbortableLoad, handleProgressiveVolumeReady, resolvedPatientName, setLoadedSliceCount, setPatientDisplayName, setVolume, setWindowLevel, setWindowWidth],
	);

	return {
		dicomLoadingStatus,
		dicomProgress,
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
	};
}
