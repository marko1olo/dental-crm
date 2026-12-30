import type React from "react";
import type { Point3D } from "../../cbctMprMath";
import { calibrateWlFromVolumeData } from "../../cbctLutMath";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { isAbortError } from "../../../../lib/abortError";
import {
	MAX_SINGLE_DICOM_FILE_BYTES,
	ResponseSizeLimitError,
	cancelResponseBodyQuietly,
	readResponseArrayBufferWithProgress,
} from "../../realDicomVolumeLoader";
import {
	DEMO_CBCT_FALLBACK_SLICE_URL,
	DEMO_CBCT_MANIFEST_URL,
	DEMO_MANIFEST_TIMEOUT_MS,
	DEMO_SLICE_TIMEOUT_MS,
	fetchWithTimeout,
	formatCbctLoadErrorRu,
	parseDemoCbctManifest,
	resolveDemoSliceUrl,
	type CbctLoaderVolumeCallbacks,
	type DemoCbctManifest,
} from "./dicomLoaderPrimitives";
import {
	buildDemoPreviewVolumeFromCenterSlice,
	buildFinalDemoVolume,
	computeDemoSliceSortPermutation,
	reorderVolumeSlicesInPlace,
} from "./demoVolumeAssembly";
import {
	streamAndDecodeDemoSlices,
	type DemoSliceWorkerBridgeLike,
} from "./demoSliceBatchStreamer";

export interface DemoCbctLoadDeps extends CbctLoaderVolumeCallbacks {
	readonly demoLoadId: number;
	readonly signal: AbortSignal;
	readonly isCurrentLoad: () => boolean;
	readonly isMounted: () => boolean;
	readonly setCrosshairMm: React.Dispatch<React.SetStateAction<Point3D>>;
	readonly onLoadFallbackFiles: (files: File[]) => Promise<void>;
	readonly fetchImpl?: typeof fetch | undefined;
	readonly workerBridge?: DemoSliceWorkerBridgeLike | undefined;
	readonly maxSliceBytes?: number | undefined;
}

function shouldStayInQuickPreviewMode(): boolean {
	return (
		typeof window !== "undefined" &&
		(window.location.search.includes("preview=true") ||
			window.location.search.includes("progressive=true"))
	);
}

/**
 * Loads the demo CBCT series with instant central-slice preview, sliding-window
 * concurrent streaming, single-buffer Caudal->Cranial stabilization, and single-slice fallback.
 */
export async function executeDemoCbctLoad(deps: DemoCbctLoadDeps): Promise<void> {
	const {
		demoLoadId,
		signal,
		isCurrentLoad,
		isMounted,
		setVolume,
		setLoadedSliceCount,
		setPatientDisplayName,
		setWindowWidth,
		setWindowLevel,
		setDicomLoadingStatus,
		setDicomProgress,
		setDicomLoadError,
		setCrosshairMm,
		alignArchAndCrosshair,
		clearRetry,
		onLoadFallbackFiles,
		fetchImpl = fetch,
		workerBridge,
		maxSliceBytes = MAX_SINGLE_DICOM_FILE_BYTES,
	} = deps;

	setDicomLoadingStatus("Читаем данные исследования КЛКТ…");
	setDicomProgress(5);

	try {
		// 1. Fetch manifest.json
		let manifest: DemoCbctManifest | null = null;
		try {
			const res = await fetchWithTimeout(
				DEMO_CBCT_MANIFEST_URL,
				signal,
				DEMO_MANIFEST_TIMEOUT_MS,
				fetchImpl,
			);
			if (signal.aborted || !isCurrentLoad()) {
				await cancelResponseBodyQuietly(res, "demo manifest aborted", "useCbctDicomLoader");
				return;
			}
			if (res.ok) {
				const data: unknown = await res.json();
				manifest = parseDemoCbctManifest(data);
			} else {
				await cancelResponseBodyQuietly(res, `demo manifest HTTP ${res.status}`, "useCbctDicomLoader");
			}
		} catch (err: unknown) {
			if (signal.aborted || !isCurrentLoad()) return;
			if (err instanceof Error && err.name === "TimeoutError") throw err;
			clientLogger.debug(
				"[useCbctDicomLoader] demo manifest fetch failed, falling back to single slice",
				err,
				{ module: "useCbctDicomLoader" },
			);
		}

		if (!isCurrentLoad()) return;

		if (manifest && manifest.slices.length > 0) {
			const totalSlices = manifest.slices.length;
			const demoPatientName = manifest.patientName || "3D КЛКТ исследование";

			// 2. Instant central slice paint (< 1-2s)
			const midIdx = Math.floor(totalSlices / 2);
			setDicomLoadingStatus("Загружаем первый срез КЛКТ…");
			setDicomProgress(8);

			const centerSliceName = manifest.slices[midIdx];
			if (!centerSliceName) {
				throw new Error("Не найден индекс центрального среза КТ в манифесте");
			}
			const centerRes = await fetchWithTimeout(
				resolveDemoSliceUrl(centerSliceName),
				signal,
				DEMO_SLICE_TIMEOUT_MS,
				fetchImpl,
			);
			if (signal.aborted || !isCurrentLoad()) {
				await cancelResponseBodyQuietly(centerRes, "demo center slice aborted", "useCbctDicomLoader");
				return;
			}
			if (!centerRes.ok) {
				await cancelResponseBodyQuietly(centerRes, `demo center slice HTTP ${centerRes.status}`, "useCbctDicomLoader");
				throw new Error(`Не удалось загрузить центральный срез: ${centerRes.statusText}`);
			}
			const centerBuf = await readResponseArrayBufferWithProgress(centerRes, {
				signal,
				maxBytes: maxSliceBytes,
				limitLabel: "Центральный срез КЛКТ",
			});
			if (signal.aborted || !isCurrentLoad()) return;

			const assembly = buildDemoPreviewVolumeFromCenterSlice({
				centerBuf,
				midIdx,
				totalSlices,
				currentLoadId: demoLoadId,
				manifest,
			});
			const wlPreview = calibrateWlFromVolumeData(assembly.previewVol.data, 2600, 720);
			setVolume(assembly.previewVol);
			setLoadedSliceCount(1);
			setPatientDisplayName(demoPatientName);
			setWindowWidth(wlPreview.windowWidth);
			setWindowLevel(wlPreview.windowLevel);
			setCrosshairMm({ x: 0, y: 0, z: assembly.centerZMm });
			setDicomLoadingStatus(`Загружаем срезы: 1 из ${totalSlices}…`);
			setDicomProgress(10);

			if (totalSlices <= 3) {
				const compactVol = {
					...assembly.previewVol,
					isProgressivePreview: false,
					progressiveRevision: undefined,
					loadedSliceCount: totalSlices,
				};
				setVolume(compactVol);
				alignArchAndCrosshair(compactVol);
				setLoadedSliceCount(totalSlices);
				clearRetry();
				setDicomLoadingStatus(null);
				setDicomProgress(100);
				return;
			}

			if (shouldStayInQuickPreviewMode()) {
				alignArchAndCrosshair(assembly.previewVol);
				setLoadedSliceCount(totalSlices);
				clearRetry();
				setDicomLoadingStatus(null);
				setDicomProgress(100);
				return;
			}

			await new Promise<void>((r) => setTimeout(r, 0));
			if (signal.aborted || !isCurrentLoad()) return;

			// 3. Sliding-window concurrent streaming + worker decode batching
			const stats = await streamAndDecodeDemoSlices({
				manifest,
				midIdx,
				assembly,
				signal,
				isCurrentLoad,
				isMounted,
				setVolume,
				setLoadedSliceCount,
				setDicomProgress,
				setDicomLoadingStatus,
				fetchImpl,
				workerBridge,
				maxSliceBytes,
			});
			if (!stats || signal.aborted || !isCurrentLoad()) return;

			// 4. Final stabilization: sort Caudal->Cranial in-place
			const { sortedIndices, effectiveDepth, needsReorder } =
				computeDemoSliceSortPermutation(
					assembly.sliceNormalZ,
					assembly.sliceValidFlags,
					totalSlices,
				);
			if (needsReorder && effectiveDepth > 0) {
				reorderVolumeSlicesInPlace({
					voxelData: assembly.voxelData,
					sliceVoxelCount: assembly.sliceVoxelCount,
					totalSlices,
					sortedIndices,
				});
			}

			const finalVol = buildFinalDemoVolume({
				assembly,
				currentLoadId: demoLoadId,
				effectiveDepth,
				stats,
			});

			setVolume(finalVol);
			setLoadedSliceCount(effectiveDepth);
			const wlFinal = calibrateWlFromVolumeData(finalVol.data, 2600, 720);
			setWindowWidth(wlFinal.windowWidth);
			setWindowLevel(wlFinal.windowLevel);
			if (typeof window !== "undefined" && isMounted() && isCurrentLoad()) {
				Reflect.set(window, "__cbctDemoVolume", finalVol);
			}

			alignArchAndCrosshair(finalVol);
			clearRetry();
			setDicomLoadingStatus(null);
			setDicomProgress(100);
			return;
		}

		// Fallback if demo_cbct folder is missing: load single slice fixture
		if (!isCurrentLoad()) return;
		setDicomLoadingStatus("Загружаем резервный снимок КЛКТ…");
		setDicomProgress(20);
		const fallbackRes = await fetchWithTimeout(
			DEMO_CBCT_FALLBACK_SLICE_URL,
			signal,
			DEMO_SLICE_TIMEOUT_MS,
			fetchImpl,
		);
		if (signal.aborted || !isCurrentLoad()) {
			await cancelResponseBodyQuietly(fallbackRes, "demo fallback slice aborted", "useCbctDicomLoader");
			return;
		}
		if (!fallbackRes.ok) {
			await cancelResponseBodyQuietly(fallbackRes, `demo fallback slice HTTP ${fallbackRes.status}`, "useCbctDicomLoader");
			throw new Error(`Не удалось загрузить демо-файл: ${fallbackRes.statusText}`);
		}
		const fallbackBuf = await readResponseArrayBufferWithProgress(fallbackRes, {
			signal,
			maxBytes: maxSliceBytes,
			limitLabel: "Резервный снимок КЛКТ",
		});
		if (signal.aborted || !isCurrentLoad()) return;
		const file = new File([fallbackBuf], "kavo_op300_cbct_slice.dcm", {
			type: "application/dicom",
		});
		await onLoadFallbackFiles([file]);
	} catch (err: unknown) {
		if (!isCurrentLoad()) return;
		setDicomLoadingStatus(null);
		setDicomProgress(0);
		if (isAbortError(err, signal)) return;
		clientLogger.warn("[useCbctDicomLoader] Demo CBCT load failed", err, {
			module: "useCbctDicomLoader",
		});
		setDicomLoadError(err instanceof ResponseSizeLimitError ? err.message : formatCbctLoadErrorRu(err));
	}
}
