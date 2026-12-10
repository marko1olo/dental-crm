/**
 * cbctWorkerVolumeLifecycle.ts — Управление жизненным циклом и кэшем объемов воркера (Мандат 8b).
 */

import type { CbctVoxelVolume } from "../../cbctMprMath";
import type { AbortRequestPayload, CbctWorkerOutboundMessage, DisposeVolumePayload, InitVolumePayload } from "./cbctSliceWorkerTypes";

export const MAX_WORKER_VOLUME_CACHE_BYTES = 64 * 1024 * 1024; // 64 MiB hard cap (W26 Intel UHD / 4 GB RAM)
export const workerVolumeCache = new Map<string, CbctVoxelVolume>();
export const cancelledRequestIds = new Set<number>();

export function getWorkerCacheBytes(cache = workerVolumeCache): number {
	let total = 0;
	for (const vol of cache.values()) {
		if (vol.data) total += vol.data.byteLength;
	}
	return total;
}

export function enforceWorkerCacheLimit(
	maxBytes = MAX_WORKER_VOLUME_CACHE_BYTES,
	cache = workerVolumeCache,
	keepVolumeId?: string,
): number {
	let evicted = 0;
	while (getWorkerCacheBytes(cache) > maxBytes && cache.size > 1) {
		const oldestKey = Array.from(cache.keys()).find((k) => k !== keepVolumeId);
		if (!oldestKey) break;
		const oldVol = cache.get(oldestKey);
		if (oldVol) {
			oldVol.data = null;
			(oldVol as { isDisposed: boolean }).isDisposed = true;
		}
		cache.delete(oldestKey);
		evicted += 1;
	}
	return evicted;
}

export function purgeWorkerVolumeCache(cache = workerVolumeCache): number {
	const count = cache.size;
	for (const vol of cache.values()) {
		vol.data = null;
		(vol as { isDisposed: boolean }).isDisposed = true;
	}
	cache.clear();
	cancelledRequestIds.clear();
	return count;
}

export function clearCancelledRequests(): void {
	cancelledRequestIds.clear();
}

export function handleInitVolume(
	msg: InitVolumePayload,
	postMessage: (resp: CbctWorkerOutboundMessage) => void,
	cache = workerVolumeCache,
): void {
	try {
		const vol: CbctVoxelVolume = {
			id: msg.volumeId,
			dimensions: msg.dimensions,
			spacingMm: msg.spacingMm,
			originMm: msg.originMm,
			physicalSizeMm: msg.physicalSizeMm ?? {
				x: msg.dimensions.width * msg.spacingMm.x,
				y: msg.dimensions.height * msg.spacingMm.y,
				z: msg.dimensions.depth * msg.spacingMm.z,
			},
			data: msg.data,
			minHU: msg.minHU,
			maxHU: msg.maxHU,
			...(msg.rescaleSlope !== undefined ? { rescaleSlope: msg.rescaleSlope } : {}),
			...(msg.rescaleIntercept !== undefined ? { rescaleIntercept: msg.rescaleIntercept } : {}),
			...(msg.defaultWindowWidth !== undefined ? { defaultWindowWidth: msg.defaultWindowWidth } : {}),
			...(msg.defaultWindowLevel !== undefined ? { defaultWindowLevel: msg.defaultWindowLevel } : {}),
			isDisposed: false,
		};
		cache.set(msg.volumeId, vol);
		enforceWorkerCacheLimit(MAX_WORKER_VOLUME_CACHE_BYTES, cache, msg.volumeId);
		postMessage({ type: "VOLUME_INITIALIZED", volumeId: msg.volumeId });
	} catch (err) {
		postMessage({ type: "ERROR", volumeId: msg.volumeId, error: `Init error: ${err instanceof Error ? err.message : String(err)}` });
	}
}

export function handleDisposeVolume(
	msg: DisposeVolumePayload,
	postMessage: (resp: CbctWorkerOutboundMessage) => void,
	cache = workerVolumeCache,
): void {
	cache.delete(msg.volumeId);
	postMessage({ type: "VOLUME_DISPOSED", volumeId: msg.volumeId });
}

export function handleAbortRequest(
	msg: AbortRequestPayload,
	postMessage: (resp: CbctWorkerOutboundMessage) => void,
): void {
	cancelledRequestIds.add(msg.requestId);
	postMessage({ type: "REQUEST_ABORTED", requestId: msg.requestId, ...(msg.plane ? { plane: msg.plane } : {}) });
}
