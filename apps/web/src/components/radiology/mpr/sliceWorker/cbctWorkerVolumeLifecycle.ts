/**
 * cbctWorkerVolumeLifecycle.ts — Управление жизненным циклом и кэшем объемов воркера (Мандат 8b).
 */

import type { CbctVoxelVolume } from "../../cbctMprMath";
import { disposeCbctVolume } from "../../cbctVolumeLifecycleMath";
import type { AbortRequestPayload, CbctWorkerOutboundMessage, DisposeVolumePayload, InitVolumePayload } from "./cbctSliceWorkerTypes";

export const MAX_WORKER_VOLUME_CACHE_BYTES = 64 * 1024 * 1024; // 64 MiB hard cap (W26 Intel UHD / 4 GB RAM)
export const DEFAULT_OVERSIZED_VOLUME_IDLE_MS = 30_000; // Reclaim non-isolated >64 MiB clone after idle pause without interrupting MPR drag
export const workerVolumeCache = new Map<string, CbctVoxelVolume>();
export const cancelledRequestIds = new Set<number>();

interface IdleDisposeEntry {
	timer: ReturnType<typeof setTimeout>;
	idleMs: number;
	onIdleDispose: () => void;
}

const idleTimersByCache = new WeakMap<Map<string, CbctVoxelVolume>, Map<string, IdleDisposeEntry>>();

function isCrossOriginIsolatedRuntime(): boolean {
	return (
		typeof globalThis !== "undefined" &&
		"crossOriginIsolated" in globalThis &&
		globalThis.crossOriginIsolated === true
	);
}

function getCacheTimerMap(cache: Map<string, CbctVoxelVolume>): Map<string, IdleDisposeEntry> {
	let map = idleTimersByCache.get(cache);
	if (!map) {
		map = new Map<string, IdleDisposeEntry>();
		idleTimersByCache.set(cache, map);
	}
	return map;
}

function clearIdleDisposeTimer(cache: Map<string, CbctVoxelVolume>, volumeId: string): void {
	const map = idleTimersByCache.get(cache);
	const entry = map?.get(volumeId);
	if (entry) {
		clearTimeout(entry.timer);
		map?.delete(volumeId);
	}
}

function clearAllIdleDisposeTimers(cache: Map<string, CbctVoxelVolume>): void {
	const map = idleTimersByCache.get(cache);
	if (!map) return;
	for (const entry of map.values()) {
		clearTimeout(entry.timer);
	}
	map.clear();
}

function startIdleDisposeTimer(
	cache: Map<string, CbctVoxelVolume>,
	volumeId: string,
	idleMs: number,
	onIdleDispose: () => void,
): void {
	clearIdleDisposeTimer(cache, volumeId);
	if (!Number.isFinite(idleMs) || idleMs <= 0) return;
	const timer = setTimeout(() => {
		const map = idleTimersByCache.get(cache);
		map?.delete(volumeId);
		onIdleDispose();
	}, idleMs);
	if (typeof timer === "object" && timer !== null && "unref" in timer && typeof timer.unref === "function") {
		timer.unref();
	}
	getCacheTimerMap(cache).set(volumeId, { timer, idleMs, onIdleDispose });
}

export function touchWorkerVolume(volumeId: string, cache = workerVolumeCache): void {
	const map = idleTimersByCache.get(cache);
	const entry = map?.get(volumeId);
	if (!entry) return;
	startIdleDisposeTimer(cache, volumeId, entry.idleMs, entry.onIdleDispose);
}

export function hasPendingIdleDisposeTimer(volumeId: string, cache = workerVolumeCache): boolean {
	return Boolean(idleTimersByCache.get(cache)?.has(volumeId));
}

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
		clearIdleDisposeTimer(cache, oldestKey);
		if (oldVol) {
			disposeCbctVolume(oldVol);
		}
		cache.delete(oldestKey);
		evicted += 1;
	}
	return evicted;
}

export function purgeWorkerVolumeCache(cache = workerVolumeCache): number {
	const count = cache.size;
	clearAllIdleDisposeTimers(cache);
	for (const vol of cache.values()) {
		disposeCbctVolume(vol);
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
	idleDisposeMs = DEFAULT_OVERSIZED_VOLUME_IDLE_MS,
): void {
	try {
		clearIdleDisposeTimer(cache, msg.volumeId);
		const prevVol = cache.get(msg.volumeId);
		if (prevVol && prevVol.data !== msg.data) {
			disposeCbctVolume(prevVol);
		}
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

		// When crossOriginIsolated is disabled and a single volume exceeds the 64 MiB cap,
		// keep it live during interactive MPR dragging (reset on each render) and release it
		// after idle timeout so the 224+ MiB structured clone does not linger indefinitely.
		const volBytes = msg.data?.byteLength ?? 0;
		const isShared =
			typeof SharedArrayBuffer !== "undefined" &&
			msg.data?.buffer instanceof SharedArrayBuffer;
		if (!isCrossOriginIsolatedRuntime() && !isShared && cache.size === 1 && volBytes > MAX_WORKER_VOLUME_CACHE_BYTES) {
			startIdleDisposeTimer(cache, msg.volumeId, idleDisposeMs, () => {
				handleDisposeVolume({ volumeId: msg.volumeId }, postMessage, cache);
			});
		}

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
	clearIdleDisposeTimer(cache, msg.volumeId);
	const oldVol = cache.get(msg.volumeId);
	if (oldVol) {
		disposeCbctVolume(oldVol);
	}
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
