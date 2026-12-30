import type React from "react";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import { detectIntelUhdOrLowSpecProfile } from "../../cbctMemoryPurge";
import { computeSliceNormalDistance } from "../../dicomSliceHeaderParser";
import {
	MAX_SINGLE_DICOM_FILE_BYTES,
	cancelResponseBodyQuietly,
	isLocalizerOrScoutSlice,
	parseDicomSliceHeader,
	readResponseArrayBufferWithProgress,
	resolveAdaptiveDicomConcurrency,
} from "../../realDicomVolumeLoader";
import {
	getSharedCbctWorkerBridge,
	syncDecodeDicomSlices,
	type DecodedSliceResult,
	type DecodeDicomSliceTask,
} from "../cbctWorkerBridge";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	DEMO_SLICE_TIMEOUT_MS,
	fetchSliceWithRetry,
	resolveDemoSliceUrl,
	resolveProgressiveUpdateCadence,
	shouldPublishProgressiveVolumeUpdate,
	type DemoCbctManifest,
} from "./dicomLoaderPrimitives";
import {
	buildProgressiveDemoPatch,
	type DemoCenterSliceAssembly,
	type DemoVolumeAccumulatedStats,
} from "./demoVolumeAssembly";

const DECODE_CHUNK_SIZE = 16;

interface PendingDemoSliceItem {
	readonly idx: number;
	readonly ab: ArrayBuffer;
	readonly header: ReturnType<typeof parseDicomSliceHeader>;
}

export interface DemoSliceWorkerBridgeLike {
	decodeDicomSlices(tasks: DecodeDicomSliceTask[], lowPriority?: boolean): Promise<DecodedSliceResult[]>;
}

export interface StreamDemoSlicesParams {
	readonly manifest: DemoCbctManifest;
	readonly midIdx: number;
	readonly assembly: DemoCenterSliceAssembly;
	readonly signal: AbortSignal;
	readonly isCurrentLoad: () => boolean;
	readonly isMounted: () => boolean;
	readonly setVolume: React.Dispatch<React.SetStateAction<CbctVoxelVolume | null>>;
	readonly setLoadedSliceCount: React.Dispatch<React.SetStateAction<number>>;
	readonly setDicomProgress: React.Dispatch<React.SetStateAction<number>>;
	readonly setDicomLoadingStatus: React.Dispatch<React.SetStateAction<string | null>>;
	readonly fetchImpl: typeof fetch;
	readonly workerBridge?: DemoSliceWorkerBridgeLike | undefined;
	readonly maxSliceBytes?: number | undefined;
}

function nowMs(): number {
	return typeof performance !== "undefined" ? performance.now() : Date.now();
}

/**
 * Streams all non-center slices of a demo CBCT study with sliding-window concurrency,
 * batches worker decoding (with guarded CPU fallback), throttles progressive volume
 * updates without copying `Int16Array`, and clears queues on abort or completion.
 */
export async function streamAndDecodeDemoSlices(
	params: StreamDemoSlicesParams,
): Promise<DemoVolumeAccumulatedStats | null> {
	const {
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
		workerBridge = getSharedCbctWorkerBridge(),
		maxSliceBytes = MAX_SINGLE_DICOM_FILE_BYTES,
	} = params;

	const {
		previewVol,
		voxelData,
		sliceNormalZ,
		sliceValidFlags,
		width,
		height,
		sliceVoxelCount,
		totalSlices,
		bitsStored,
		isSigned,
		slope,
		intercept,
	} = assembly;

	const otherIndices: number[] = [];
	for (let i = 0; i < totalSlices; i++) {
		if (i !== midIdx) otherIndices.push(i);
	}

	const concurrency = resolveAdaptiveDicomConcurrency();
	const progressiveCadence = resolveProgressiveUpdateCadence(
		detectIntelUhdOrLowSpecProfile().tier === "low",
	);
	let loadedSlices = 1;
	let decodedSliceCount = 1;
	let lastPublishedDecodedCount = 1;
	let progressiveRevision = 0;
	let lastProgressivePublishMs = nowMs();
	let globalMinHU = assembly.initialMinHU;
	let globalMaxHU = assembly.initialMaxHU;
	let globalClippedVoxels = assembly.initialClippedVoxels;
	let globalClippedLow = assembly.initialClippedLow;
	let globalClippedHigh = assembly.initialClippedHigh;
	let globalPreClipMinHU = assembly.initialPreClipMinHU;
	let globalPreClipMaxHU = assembly.initialPreClipMaxHU;
	let nextQueueCursor = 0;
	let lastProgressUiMs = lastProgressivePublishMs;
	const pendingDecodeQueue: PendingDemoSliceItem[] = [];
	const headerByIdx = new Map<number, ReturnType<typeof parseDicomSliceHeader>>();
	let decodeInFlight: Promise<void> = Promise.resolve();

	const flushDecodeBatch = async (forceAll: boolean): Promise<void> => {
		if (signal.aborted || !isCurrentLoad()) return;
		if (!forceAll && pendingDecodeQueue.length < DECODE_CHUNK_SIZE) return;
		const batch = pendingDecodeQueue.splice(
			0,
			forceAll ? pendingDecodeQueue.length : DECODE_CHUNK_SIZE,
		);
		if (batch.length === 0) return;

		const validBatch = batch.filter(
			(item) =>
				item.header.cols === width &&
				item.header.rows === height &&
				!isLocalizerOrScoutSlice(item.header),
		);
		if (validBatch.length === 0) return;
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

		let decodedBatch: DecodedSliceResult[];
		try {
			decodedBatch = await workerBridge.decodeDicomSlices(tasks, true);
		} catch (workerErr: unknown) {
			if (!tasks.every((t) => t.buffer.byteLength > 0)) {
				throw workerErr;
			}
			clientLogger.warn(
				"[useCbctDicomLoader] Worker slice decode failed, using CPU fallback",
				workerErr,
				{ module: "useCbctDicomLoader" },
			);
			decodedBatch = syncDecodeDicomSlices(tasks);
		}
		if (signal.aborted || !isCurrentLoad()) return;

		headerByIdx.clear();
		for (const item of validBatch) headerByIdx.set(item.idx, item.header);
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

		const nowPublishMs = nowMs();
		if (
			shouldPublishProgressiveVolumeUpdate({
				decodedSliceCount,
				lastPublishedDecodedCount,
				totalSlices,
				elapsedMs: nowPublishMs - lastProgressivePublishMs,
				cadence: progressiveCadence,
				isAborted: signal.aborted || !isMounted() || !isCurrentLoad(),
			})
		) {
			lastPublishedDecodedCount = decodedSliceCount;
			lastProgressivePublishMs = nowPublishMs;
			progressiveRevision += 1;
			const nextLoadedCount = decodedSliceCount;
			const nextRev = progressiveRevision;
			const nextStats: DemoVolumeAccumulatedStats = {
				minHU: globalMinHU,
				maxHU: globalMaxHU,
				clippedVoxelCount: globalClippedVoxels,
				clippedLowCount: globalClippedLow,
				clippedHighCount: globalClippedHigh,
				preClipMinHU: globalPreClipMinHU,
				preClipMaxHU: globalPreClipMaxHU,
			};
			setVolume((prev) => {
				if (!prev || prev.id !== previewVol.id || prev.isDisposed) return prev;
				return buildProgressiveDemoPatch({
					prev,
					voxelData,
					stats: nextStats,
					loadedSliceCount: nextLoadedCount,
					progressiveRevision: nextRev,
				});
			});
		}
	};

	const scheduleDecodeIfNeeded = (forceAll = false): Promise<void> => {
		if (
			pendingDecodeQueue.length >= DECODE_CHUNK_SIZE ||
			(forceAll && pendingDecodeQueue.length > 0)
		) {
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

	const streamWorker = async (): Promise<void> => {
		try {
			while (true) {
				if (signal.aborted || batchAbort.signal.aborted || !isCurrentLoad()) return;
				const pos = nextQueueCursor++;
				if (pos >= otherIndices.length) return;
				const idx = otherIndices[pos];
				if (idx === undefined) return;
				const name = manifest.slices[idx];
				if (!name) throw new Error(`Отсутствует срез #${idx + 1} в исследовании КЛКТ`);
				const res = await fetchSliceWithRetry(
					resolveDemoSliceUrl(name),
					batchAbort.signal,
					DEMO_SLICE_TIMEOUT_MS,
					undefined,
					fetchImpl,
				);
				if (!res.ok) {
					await cancelResponseBodyQuietly(res, `demo slice HTTP ${res.status}`, "useCbctDicomLoader");
					throw new Error(`HTTP ${res.status} при загрузке среза ${idx + 1}`);
				}
				if (signal.aborted || batchAbort.signal.aborted || !isCurrentLoad()) {
					await cancelResponseBodyQuietly(res, "demo slice aborted", "useCbctDicomLoader");
					return;
				}
				const ab = await readResponseArrayBufferWithProgress(res, {
					signal: batchAbort.signal,
					maxBytes: maxSliceBytes,
					limitLabel: "Срез КЛКТ",
				});
				if (signal.aborted || batchAbort.signal.aborted || !isCurrentLoad()) return;

				pendingDecodeQueue.push({ idx, ab, header: parseDicomSliceHeader(ab) });
				loadedSlices += 1;

				const currentMs = nowMs();
				if (isMounted() && (currentMs - lastProgressUiMs >= 140 || loadedSlices >= totalSlices)) {
					lastProgressUiMs = currentMs;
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
		await Promise.all(
			Array.from({ length: Math.min(concurrency, otherIndices.length) }, () => streamWorker()),
		);
	} finally {
		signal.removeEventListener("abort", onOuterAbort);
		if (signal.aborted || !isCurrentLoad()) {
			pendingDecodeQueue.length = 0;
			headerByIdx.clear();
		}
	}
	await scheduleDecodeIfNeeded(true);
	pendingDecodeQueue.length = 0;
	headerByIdx.clear();

	if (signal.aborted || !isCurrentLoad()) return null;

	return {
		minHU: globalMinHU,
		maxHU: globalMaxHU,
		clippedVoxelCount: globalClippedVoxels,
		clippedLowCount: globalClippedLow,
		clippedHighCount: globalClippedHigh,
		preClipMinHU: globalPreClipMinHU,
		preClipMaxHU: globalPreClipMaxHU,
	};
}
