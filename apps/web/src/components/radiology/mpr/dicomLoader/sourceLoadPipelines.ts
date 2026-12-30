import type { CbctVoxelVolume } from "../../cbctMprMath";
import { calibrateWlFromVolumeData } from "../../cbctLutMath";
import type { DentalArchCurve } from "../../dentalCurveEngine";
import {
	DicomFileLimitError,
	buildVolumeFromDicomBuffers,
	buildVolumeFromDicomFiles,
	buildVolumeFromDicomZip,
	buildVolumeFromDicomweb,
	formatLoadedMegabytesRu,
	readResponseArrayBufferWithProgress,
	resolveAdaptiveDicomConcurrency,
} from "../../realDicomVolumeLoader";
import { getSharedCbctWorkerBridge } from "../cbctWorkerBridge";
import {
	hasAlternateCbctVolumeFile,
	loadAlternateCbctVolumeFromFiles,
} from "../cbctAltVolumeLoader";
import { Nifti1IoError } from "../cbctNiftiIo";
import { VolumeMetaNrrdError } from "../cbctMetaNrrdIo";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { showToast } from "../../../GlobalToast";
import { getDenteAuthHeaders } from "../../../../lib/denteRequestHeaders";
import { isAbortError } from "../../../../lib/abortError";
import {
	formatCbctLoadErrorRu,
	formatInsufficientSlicesErrorRu,
	type CbctLoaderVolumeCallbacks,
} from "./dicomLoaderPrimitives";

export interface SourceLoadBaseDeps extends CbctLoaderVolumeCallbacks {
	readonly loadId: number;
	readonly signal: AbortSignal;
	readonly resolvedPatientName: string;
	readonly isCurrentLoad: () => boolean;
}

function finalizeLoadedVolume(params: {
	readonly deps: SourceLoadBaseDeps;
	readonly vol: CbctVoxelVolume;
	readonly updatePatientName: boolean;
	readonly toastMessage: (arch: DentalArchCurve) => string;
	readonly toastDurationMs?: number | undefined;
}): void {
	const { deps, vol, updatePatientName, toastMessage, toastDurationMs } = params;
	deps.setVolume(vol);
	deps.setLoadedSliceCount(vol.dimensions.depth);
	if (updatePatientName) {
		deps.setPatientDisplayName(deps.resolvedPatientName);
	}
	const wl = calibrateWlFromVolumeData(
		vol.data,
		vol.defaultWindowWidth ?? 2600,
		vol.defaultWindowLevel ?? 720,
	);
	deps.setWindowWidth(wl.windowWidth);
	deps.setWindowLevel(wl.windowLevel);
	const arch = deps.alignArchAndCrosshair(vol);
	deps.clearRetry();
	deps.setDicomLoadingStatus(null);
	deps.setDicomProgress(100);
	showToast(toastMessage(arch), "success", toastDurationMs);
}

/** Filters local files down to DICOM candidates (`.dcm`, `.dicom`, or extensionless). */
export function filterDicomCandidateFiles(files: readonly File[]): File[] {
	return files.filter((f) => {
		const lower = f.name.toLowerCase();
		return lower.endsWith(".dcm") || lower.endsWith(".dicom") || !f.name.includes(".");
	});
}

/** Loads a CBCT study from local `.zip`, alternate 3D formats (NIfTI/NRRD/MetaImage), or DICOM file arrays. */
export async function executeLocalFilesCbctLoad(
	fileArray: readonly File[],
	deps: SourceLoadBaseDeps,
): Promise<void> {
	const { loadId, signal, resolvedPatientName, isCurrentLoad } = deps;
	const zipFile = fileArray.find((f) => f.name.toLowerCase().endsWith(".zip"));
	if (zipFile) {
		if (signal.aborted || !isCurrentLoad()) return;
		if (!Number.isFinite(zipFile.size) || zipFile.size <= 0) {
			deps.setDicomLoadingStatus(null);
			deps.setDicomProgress(0);
			deps.setDicomLoadError(
				"Архив исследования пуст. Выберите другой ZIP-архив или папку со срезами .dcm.",
			);
			return;
		}
		deps.setDicomLoadingStatus("Читаем архив исследования");
		deps.setDicomProgress(5);
		try {
			const vol = await buildVolumeFromDicomZip(zipFile, {
				onProgress: (pct, msg) => {
					if (!isCurrentLoad()) return;
					deps.setDicomProgress(pct);
					deps.setDicomLoadingStatus(msg);
				},
				onProgressiveVolumeReady: (preview) =>
					deps.handleProgressiveVolumeReady(preview, loadId),
				workerBridge: getSharedCbctWorkerBridge(),
				enableProgressiveLOD: true,
				signal,
			});
			if (!isCurrentLoad()) return;
			finalizeLoadedVolume({
				deps,
				vol,
				updatePatientName: false,
				toastMessage: () =>
					`Исследование загружено: ${vol.dimensions.depth} срезов, дуга ОПТГ авто-выровнена`,
			});
		} catch (err: unknown) {
			if (!isCurrentLoad()) return;
			deps.setDicomLoadingStatus(null);
			deps.setDicomProgress(0);
			if (isAbortError(err, signal)) return;
			clientLogger.warn("[useCbctDicomLoader] Archive CBCT load failed", err, {
				module: "useCbctDicomLoader",
			});
			deps.setDicomLoadError(
				err instanceof DicomFileLimitError ? err.message : formatCbctLoadErrorRu(err),
			);
		}
		return;
	}

	if (hasAlternateCbctVolumeFile(fileArray)) {
		deps.setDicomLoadingStatus("Читаем 3D-объём исследования…");
		deps.setDicomProgress(15);
		try {
			const altResult = await loadAlternateCbctVolumeFromFiles(fileArray, {
				id: `cbct-alt-${loadId}`,
				patientName: resolvedPatientName,
				signal,
			});
			if (!altResult.handled) {
				if (isCurrentLoad()) {
					deps.setDicomLoadingStatus(null);
					deps.setDicomProgress(0);
				}
			} else {
				if (signal.aborted || !isCurrentLoad()) return;
				const vol = altResult.volume;
				finalizeLoadedVolume({
					deps,
					vol,
					updatePatientName: true,
					toastMessage: () =>
						`Исследование загружено (${altResult.formatLabel}): ${vol.dimensions.depth} срезов`,
				});
				return;
			}
		} catch (err: unknown) {
			if (!isCurrentLoad()) return;
			deps.setDicomLoadingStatus(null);
			deps.setDicomProgress(0);
			if (isAbortError(err, signal)) return;
			clientLogger.warn("[useCbctDicomLoader] Alternate 3D volume load failed", err, {
				module: "useCbctDicomLoader",
			});
			const errMsg =
				err instanceof Nifti1IoError || err instanceof VolumeMetaNrrdError
					? err.message
					: formatCbctLoadErrorRu(err);
			deps.setDicomLoadError(errMsg);
			return;
		}
	}

	const dcmFiles = filterDicomCandidateFiles(fileArray);
	if (dcmFiles.length === 0) {
		deps.setDicomLoadError(formatInsufficientSlicesErrorRu(0, 2));
		return;
	}

	deps.setDicomLoadingStatus(`Загружаем срезы: 0 из ${dcmFiles.length}…`);
	deps.setDicomProgress(5);

	try {
		const vol = await buildVolumeFromDicomFiles(dcmFiles, {
			onProgress: (pct, msg) => {
				if (!isCurrentLoad()) return;
				deps.setDicomProgress(pct);
				deps.setDicomLoadingStatus(msg);
			},
			onProgressiveVolumeReady: (preview) =>
				deps.handleProgressiveVolumeReady(preview, loadId),
			workerBridge: getSharedCbctWorkerBridge(),
			enableProgressiveLOD: true,
			signal,
		});
		if (!isCurrentLoad()) return;
		finalizeLoadedVolume({
			deps,
			vol,
			updatePatientName: true,
			toastMessage: (arch) =>
				`КЛКТ: ${vol.dimensions.depth} срезов · дуга ${arch.totalArcLengthMm.toFixed(0)} мм`,
			toastDurationMs: 1800,
		});
	} catch (err: unknown) {
		if (!isCurrentLoad()) return;
		deps.setDicomLoadingStatus(null);
		deps.setDicomProgress(0);
		if (isAbortError(err, signal)) return;
		clientLogger.warn("[useCbctDicomLoader] Local files CBCT load failed", err, {
			module: "useCbctDicomLoader",
		});
		deps.setDicomLoadError(
			err instanceof DicomFileLimitError ? err.message : formatCbctLoadErrorRu(err),
		);
	}
}

/** Loads a CBCT study from the clinic DICOMweb stream. */
export async function executeDicomwebCbctLoad(
	studyUid: string,
	seriesUid: string,
	deps: SourceLoadBaseDeps,
): Promise<void> {
	const { loadId, signal, isCurrentLoad } = deps;
	deps.setDicomLoadingStatus("Загружаем исследование…");
	deps.setDicomProgress(5);
	try {
		const authHeaders = getDenteAuthHeaders();
		const vol = await buildVolumeFromDicomweb(studyUid, seriesUid, {
			headers: authHeaders,
			onProgress: (pct, msg) => {
				if (!isCurrentLoad()) return;
				deps.setDicomProgress(pct);
				deps.setDicomLoadingStatus(msg);
			},
			onProgressiveVolumeReady: (preview) =>
				deps.handleProgressiveVolumeReady(preview, loadId),
			workerBridge: getSharedCbctWorkerBridge(),
			enableProgressiveLOD: true,
			signal,
		});
		if (!isCurrentLoad()) return;
		finalizeLoadedVolume({
			deps,
			vol,
			updatePatientName: true,
			toastMessage: () => `Исследование загружено: ${vol.dimensions.depth} срезов`,
		});
	} catch (err: unknown) {
		if (!isCurrentLoad()) return;
		deps.setDicomLoadingStatus(null);
		deps.setDicomProgress(0);
		if (isAbortError(err, signal)) return;
		clientLogger.warn("[useCbctDicomLoader] Study stream CBCT load failed", err, {
			module: "useCbctDicomLoader",
		});
		deps.setDicomLoadError(formatCbctLoadErrorRu(err));
	}
}

async function cancelSliceResponseBodyQuietly(res: Response, context: string): Promise<void> {
	if (res.body && !res.bodyUsed && typeof res.body.cancel === "function") {
		try {
			await res.body.cancel();
		} catch (cancelErr: unknown) {
			clientLogger.debug(
				`[useCbctDicomLoader] Failed to cancel ${context} slice response body`,
				cancelErr,
				{ module: "useCbctDicomLoader" },
			);
		}
	}
}

/** Loads a CBCT study from explicit `wadouri:` or HTTP slice URLs with bounded concurrency. */
export async function executeImageIdsCbctLoad(
	imageIds: readonly string[],
	deps: SourceLoadBaseDeps,
	fetchImpl: typeof fetch = fetch,
): Promise<void> {
	const { loadId, signal, isCurrentLoad } = deps;
	const isSingleFile = imageIds.length === 1;
	deps.setDicomLoadingStatus(
		isSingleFile ? "Загружаем снимок…" : `Загружаем срезы: 0 из ${imageIds.length}…`,
	);
	deps.setDicomProgress(isSingleFile ? 0 : 4);
	try {
		let loaded = 0;
		let nextCursor = 0;
		let lastProgressUiMs =
			typeof performance !== "undefined" ? performance.now() : Date.now();
		const totalCount = imageIds.length;
		const sliceBuffers: Array<{ buffer: ArrayBuffer; fileName: string }> =
			new Array(totalCount);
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

		const worker = async (): Promise<void> => {
			try {
				while (true) {
					if (signal.aborted || batchAbort.signal.aborted || !isCurrentLoad()) return;
					const idx = nextCursor++;
					if (idx >= totalCount) return;
					const rawId = imageIds[idx];
					if (!rawId) continue;
					const cleanUrl = rawId.replace(/^wadouri:/, "");
					const res = await fetchImpl(cleanUrl, {
						headers: authHeaders,
						signal: batchAbort.signal,
					});
					if (!res.ok) {
						await cancelSliceResponseBodyQuietly(res, `HTTP ${res.status}`);
						throw new Error(`HTTP ${res.status} при загрузке среза ${idx + 1}`);
					}
					if (signal.aborted || batchAbort.signal.aborted || !isCurrentLoad()) {
						await cancelSliceResponseBodyQuietly(res, "aborted");
						return;
					}
					const ab = await readResponseArrayBufferWithProgress(res, {
						signal: batchAbort.signal,
						...(isSingleFile
							? {
									onBytesProgress: (loadedBytes: number, totalBytes: number | null) => {
										if (!isCurrentLoad()) return;
										if (totalBytes && totalBytes > 0) {
											const bytePct = Math.round((loadedBytes / totalBytes) * 100);
											const mappedPct = Math.max(
												2,
												Math.min(45, Math.round((loadedBytes / totalBytes) * 45)),
											);
											deps.setDicomProgress(mappedPct);
											deps.setDicomLoadingStatus(
												`Загружаем снимок: ${bytePct}% (${formatLoadedMegabytesRu(loadedBytes)})`,
											);
										} else {
											deps.setDicomProgress(0);
											deps.setDicomLoadingStatus(
												`Загружаем снимок: ${formatLoadedMegabytesRu(loadedBytes)}…`,
											);
										}
									},
								}
							: {}),
					});
					if (signal.aborted || batchAbort.signal.aborted || !isCurrentLoad()) return;
					sliceBuffers[idx] = {
						buffer: ab,
						fileName: `slice_${String(idx).padStart(3, "0")}.dcm`,
					};
					loaded += 1;
					if (!isSingleFile) {
						const nowMs =
							typeof performance !== "undefined" ? performance.now() : Date.now();
						if (nowMs - lastProgressUiMs >= 100 || loaded >= totalCount) {
							lastProgressUiMs = nowMs;
							const pct = 4 + Math.round((loaded / totalCount) * 41);
							deps.setDicomProgress(pct);
							deps.setDicomLoadingStatus(`Загружаем срезы: ${loaded} из ${totalCount} · ${pct}%`);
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

		if (signal.aborted || !isCurrentLoad()) return;
		const completedBuffers = sliceBuffers.filter(
			(entry): entry is { buffer: ArrayBuffer; fileName: string } => entry !== undefined,
		);
		const vol = await buildVolumeFromDicomBuffers(completedBuffers, {
			onProgress: (pct, msg) => {
				if (!isCurrentLoad()) return;
				deps.setDicomProgress(45 + Math.round(pct * 0.55));
				deps.setDicomLoadingStatus(msg);
			},
			onProgressiveVolumeReady: (preview) =>
				deps.handleProgressiveVolumeReady(preview, loadId),
			workerBridge: getSharedCbctWorkerBridge(),
			enableProgressiveLOD: true,
			signal,
		});
		if (!isCurrentLoad()) return;
		finalizeLoadedVolume({
			deps,
			vol,
			updatePatientName: true,
			toastMessage: (arch) =>
				`Загружена 3D КЛКТ: ${vol.dimensions.depth} срезов, дуга ОПТГ ${arch.totalArcLengthMm.toFixed(1)} мм`,
		});
	} catch (err: unknown) {
		if (!isCurrentLoad()) return;
		deps.setDicomLoadingStatus(null);
		deps.setDicomProgress(0);
		if (isAbortError(err, signal)) return;
		clientLogger.warn("[useCbctDicomLoader] Image IDs CBCT load failed", err, {
			module: "useCbctDicomLoader",
		});
		deps.setDicomLoadError(formatCbctLoadErrorRu(err));
	}
}
