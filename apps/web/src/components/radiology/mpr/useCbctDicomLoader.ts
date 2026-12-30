import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CbctVoxelVolume } from "../cbctMprMath";
import { registerCbctAbortController } from "../cbctMemoryPurge";
import { autoDetectDentalArch, findOcclusalZPlane } from "../dentalCurveEngine";
import {
	formatCbctLoadErrorRu,
	formatInsufficientSlicesErrorRu,
	resolveProgressiveUpdateCadence,
	shouldPublishProgressiveVolumeUpdate,
	type CbctLoaderVolumeCallbacks,
	type ProgressiveVolumeUpdateCadence,
	type UseCbctDicomLoaderParams,
} from "./dicomLoader/dicomLoaderPrimitives";
import { executeDemoCbctLoad } from "./dicomLoader/demoStreamPipeline";
import {
	executeDicomwebCbctLoad,
	executeImageIdsCbctLoad,
	executeLocalFilesCbctLoad,
} from "./dicomLoader/sourceLoadPipelines";

export type { UseCbctDicomLoaderParams, ProgressiveVolumeUpdateCadence };
export {
	resolveProgressiveUpdateCadence,
	shouldPublishProgressiveVolumeUpdate,
	formatCbctLoadErrorRu,
	formatInsufficientSlicesErrorRu,
};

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

	const clearRetry = useCallback(() => {
		lastRetryFnRef.current = null;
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
		setVolume((prev) =>
			prev?.isProgressivePreview ? { ...prev, isProgressivePreview: false } : prev,
		);
	}, [setVolume]);

	useEffect(() => {
		isMountedRef.current = true;
		return () => {
			isMountedRef.current = false;
			activeLoadIdRef.current += 1;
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

	const alignArchAndCrosshair = useCallback(
		(vol: CbctVoxelVolume) => {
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
		},
		[jawType, setArchCurve, setCrosshairMm],
	);

	const handleProgressiveVolumeReady = useCallback(
		(previewVol: CbctVoxelVolume, loadId: number) => {
			if (!isMountedRef.current || loadId !== activeLoadIdRef.current) return;
			setVolume(previewVol);
			setLoadedSliceCount(previewVol.dimensions.depth);
			if (previewVol.defaultWindowWidth) setWindowWidth(previewVol.defaultWindowWidth);
			if (previewVol.defaultWindowLevel) setWindowLevel(previewVol.defaultWindowLevel);
			alignArchAndCrosshair(previewVol);
		},
		[alignArchAndCrosshair, setLoadedSliceCount, setVolume, setWindowLevel, setWindowWidth],
	);

	const volumeCallbacks = useMemo<CbctLoaderVolumeCallbacks>(
		() => ({
			setVolume,
			setLoadedSliceCount,
			setPatientDisplayName,
			setWindowWidth,
			setWindowLevel,
			setDicomLoadingStatus,
			setDicomProgress,
			setDicomLoadError,
			alignArchAndCrosshair,
			handleProgressiveVolumeReady,
			clearRetry,
		}),
		[
			alignArchAndCrosshair,
			clearRetry,
			handleProgressiveVolumeReady,
			setLoadedSliceCount,
			setPatientDisplayName,
			setVolume,
			setWindowLevel,
			setWindowWidth,
		],
	);

	const handleDicomFilesChange = useCallback(
		async (files: File[] | FileList | null | undefined) => {
			if (!files) return;
			const fileArray = Array.from(files);
			if (fileArray.length === 0) return;
			const loadId = ++activeLoadIdRef.current;
			lastRetryFnRef.current = () => {
				void handleDicomFilesChange(fileArray);
			};
			const signal = beginAbortableLoad();
			await executeLocalFilesCbctLoad(fileArray, {
				...volumeCallbacks,
				loadId,
				signal,
				resolvedPatientName,
				isCurrentLoad: () => isMountedRef.current && loadId === activeLoadIdRef.current,
			});
		},
		[beginAbortableLoad, resolvedPatientName, volumeCallbacks],
	);

	const handleLoadFromDicomweb = useCallback(
		async (studyUid: string, seriesUid: string) => {
			const loadId = ++activeLoadIdRef.current;
			lastRetryFnRef.current = () => {
				void handleLoadFromDicomweb(studyUid, seriesUid);
			};
			const signal = beginAbortableLoad();
			await executeDicomwebCbctLoad(studyUid, seriesUid, {
				...volumeCallbacks,
				loadId,
				signal,
				resolvedPatientName,
				isCurrentLoad: () => isMountedRef.current && loadId === activeLoadIdRef.current,
			});
		},
		[beginAbortableLoad, resolvedPatientName, volumeCallbacks],
	);

	const handleSelectDicomFolder = useCallback(
		(e: React.ChangeEvent<HTMLInputElement>) => handleDicomFilesChange(e.target.files),
		[handleDicomFilesChange],
	);

	const handleSelectDicomZip = useCallback(
		(e: React.ChangeEvent<HTMLInputElement>) => handleDicomFilesChange(e.target.files),
		[handleDicomFilesChange],
	);

	const handleDropFiles = useCallback(
		(e: React.DragEvent) => {
			e.preventDefault();
			e.stopPropagation();
			setIsDragOverWindow(false);
			if (e.dataTransfer.files) handleDicomFilesChange(e.dataTransfer.files);
		},
		[handleDicomFilesChange],
	);

	const handleLoadDemoVolume = useCallback(async () => {
		const demoLoadId = ++activeLoadIdRef.current;
		lastRetryFnRef.current = () => {
			void handleLoadDemoVolume();
		};
		const signal = beginAbortableLoad();
		await executeDemoCbctLoad({
			...volumeCallbacks,
			demoLoadId,
			signal,
			isCurrentLoad: () => isMountedRef.current && demoLoadId === activeLoadIdRef.current,
			isMounted: () => isMountedRef.current,
			setCrosshairMm,
			onLoadFallbackFiles: handleDicomFilesChange,
		});
	}, [beginAbortableLoad, handleDicomFilesChange, setCrosshairMm, volumeCallbacks]);

	const handleLoadImageIds = useCallback(
		async (imageIds: readonly string[]) => {
			if (!imageIds || imageIds.length === 0) return;
			const loadId = ++activeLoadIdRef.current;
			lastRetryFnRef.current = () => {
				void handleLoadImageIds(imageIds);
			};
			const signal = beginAbortableLoad();
			await executeImageIdsCbctLoad(imageIds, {
				...volumeCallbacks,
				loadId,
				signal,
				resolvedPatientName,
				isCurrentLoad: () => isMountedRef.current && loadId === activeLoadIdRef.current,
			});
		},
		[beginAbortableLoad, resolvedPatientName, volumeCallbacks],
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
