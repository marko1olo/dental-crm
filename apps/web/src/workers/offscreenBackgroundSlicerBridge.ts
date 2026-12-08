/**
 * offscreenBackgroundSlicerBridge.ts — Silent background worker launcher
 * for OffscreenBackgroundVoxelSlicer with <=64 MB ROI slicing, AbortController,
 * and low-spec device throttle.
 */

import {
	implantSlicerCollageRequestSchema,
	type BackgroundSlicerSliceCount,
	type BackgroundSlicerStepMm,
	type ImplantSlicerCollageRequestV2,
} from "@dental/shared/radiology";
import type { CbctVoxelVolume } from "../components/radiology/cbctMprMath";
import { projectPointOntoArchSpline, type DentalArchCurve } from "../components/radiology/dentalCurveEngine";
import { isLowSpecDevice } from "../lib/hardwareCapabilities/domAdapter";
import { clientLogger } from "../utils/logger";
import {
	executeBackgroundSlicerJob,
	type BackgroundSlicerWorkerRequest,
	type BackgroundSlicerWorkerResponse,
} from "./offscreenBackgroundVoxelSlicer.worker";

export interface RunBackgroundSlicerParams {
	readonly volume: CbctVoxelVolume;
	readonly archCurve: DentalArchCurve;
	readonly toothFdi: number;
	readonly sliceCount: BackgroundSlicerSliceCount;
	readonly stepMm: BackgroundSlicerStepMm;
	readonly windowWidth?: number | undefined;
	readonly windowLevel?: number | undefined;
	readonly studyId?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}

const MAX_ROI_BYTES = 64 * 1024 * 1024;

function extractBoundedRoiSlab(
	volume: CbctVoxelVolume,
	centerZMm: number,
	slabHalfHeightMm = 20,
): { roiZStartIdx: number; roiData: Int16Array } {
	const { width, height, depth } = volume.dimensions;
	const data = volume.data;
	if (!data || volume.isDisposed || depth === 0) {
		return { roiZStartIdx: 0, roiData: new Int16Array(0) };
	}
	const sliceStride = width * height;
	const maxAllowedSlices = Math.max(1, Math.floor(MAX_ROI_BYTES / Math.max(2, sliceStride * 2)));
	const sz = Math.abs(volume.spacingMm.z || 0.25);
	const centerK = Math.round((centerZMm - volume.originMm.z) / sz);
	const desiredHalfSlices = Math.ceil(slabHalfHeightMm / sz);
	const halfSlices = Math.max(0, Math.min(desiredHalfSlices, Math.floor((maxAllowedSlices - 1) / 2)));
	const startK = Math.max(0, centerK - halfSlices);
	const endK = Math.min(depth - 1, startK + Math.min(maxAllowedSlices - 1, halfSlices * 2));
	const sliceCount = Math.max(1, endK - startK + 1);
	const copyLen = sliceCount * sliceStride;
	const roiData = new Int16Array(copyLen);
	roiData.set(data.subarray(startK * sliceStride, startK * sliceStride + copyLen));
	return { roiZStartIdx: startK, roiData };
}

function resolveToothArcDistMm(archCurve: DentalArchCurve, toothFdi: number): number {
	const anchor = archCurve.anchors.find((a) => Number.parseInt(a.toothFdi, 10) === toothFdi);
	if (anchor && archCurve.splinePointsMm.length > 1) {
		return projectPointOntoArchSpline(anchor.positionMm, archCurve.splinePointsMm).distanceAlongArchMm;
	}
	return archCurve.totalArcLengthMm * 0.5;
}

export async function runOffscreenBackgroundVoxelSlicer(
	params: RunBackgroundSlicerParams,
): Promise<ImplantSlicerCollageRequestV2> {
	if (params.signal?.aborted) {
		throw new DOMException("Background voxel slicing aborted", "AbortError");
	}
	const lowSpec = isLowSpecDevice();
	const centerZMm = params.archCurve.planeZMm ?? params.volume.originMm.z + params.volume.physicalSizeMm.z * 0.5;
	const { roiZStartIdx, roiData } = extractBoundedRoiSlab(params.volume, centerZMm, lowSpec ? 16 : 22);
	const targetArcDistMm = resolveToothArcDistMm(params.archCurve, params.toothFdi);
	const jobId = `bg-slicer-${params.toothFdi}-${Date.now()}`;

	const req: BackgroundSlicerWorkerRequest = {
		jobId,
		toothFdi: params.toothFdi,
		jaw: params.archCurve.jawType,
		sliceCount: params.sliceCount,
		stepMm: params.stepMm,
		targetArcDistMm,
		controlPoints: params.archCurve.splinePointsMm.map((p) => ({ x: p.x, y: p.y })),
		dimensions: [params.volume.dimensions.width, params.volume.dimensions.height, params.volume.dimensions.depth],
		originMm: [params.volume.originMm.x, params.volume.originMm.y, params.volume.originMm.z],
		spacingMm: [params.volume.spacingMm.x, params.volume.spacingMm.y, params.volume.spacingMm.z],
		roiZStartIdx,
		roiData,
		windowWidth: params.windowWidth ?? 4200,
		windowLevel: params.windowLevel ?? 900,
		isLowSpec: lowSpec,
	};

	const canUseWorker = typeof window !== "undefined" && typeof Worker !== "undefined";
	let response: BackgroundSlicerWorkerResponse;
	if (canUseWorker) {
		response = await new Promise<BackgroundSlicerWorkerResponse>((resolve, reject) => {
			let worker: Worker | null = null;
			try {
				worker = new Worker(new URL("./offscreenBackgroundVoxelSlicer.worker.ts", import.meta.url), {
					type: "module",
				});
			} catch (err: unknown) {
				clientLogger.warn("[offscreenBackgroundSlicerBridge] Worker unavailable, running CPU fallback", err);
				resolve(executeBackgroundSlicerJob(req));
				return;
			}

			const onAbort = () => {
				worker?.terminate();
				reject(new DOMException("Background voxel slicing aborted", "AbortError"));
			};
			params.signal?.addEventListener("abort", onAbort, { once: true });

			worker.onmessage = (e: MessageEvent<BackgroundSlicerWorkerResponse>) => {
				params.signal?.removeEventListener("abort", onAbort);
				worker?.terminate();
				resolve(e.data);
			};
			worker.onerror = (err) => {
				params.signal?.removeEventListener("abort", onAbort);
				worker?.terminate();
				clientLogger.warn("[offscreenBackgroundSlicerBridge] Worker error, falling back to CPU", err);
				resolve(executeBackgroundSlicerJob(req));
			};
			// Zero-copy transfer of bounded <=64MB ROI slab
			worker.postMessage(req, [req.roiData.buffer]);
		});
	} else {
		response = executeBackgroundSlicerJob(req);
	}

	if (!response.success || !response.collageImageBase64 || !response.slices) {
		throw new Error(response.error ?? "Background voxel slicing failed");
	}

	return implantSlicerCollageRequestSchema.parse({
		...(params.studyId ? { studyId: params.studyId } : {}),
		toothFdi: params.toothFdi,
		jaw: params.archCurve.jawType,
		sliceCount: params.sliceCount,
		stepMm: params.stepMm,
		collageImageBase64: response.collageImageBase64,
		slices: response.slices,
	});
}
