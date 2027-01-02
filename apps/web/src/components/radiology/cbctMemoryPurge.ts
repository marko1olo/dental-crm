/**
 * DENTE CRM — CBCT Intel UHD 4 GB RAM Armor, <= 64 MB Cache Lease & Full Session Disposal
 * (Wave W26 / F11 / V3-F5..F6)
 */

import type { CbctVoxelVolume } from "./cbctMprMath";
import { disposeCbctVolume } from "./cbctVolumeLifecycleMath";
import { releaseCbctFilterScratchBuffers } from "./cbctColorizeFilter";
import { clearLutCache } from "./cbctLutMath";
import { releasePanoramicScratchBuffers } from "./cbctPanoramicCpuEngine";
import { disposeGlobalWebGl2PanoramicEngine } from "./cbctPanoramicWebGlEngine";
import { resetGlobalCbctNerveWorkerBridge } from "./cbctNerveWorkerBridge";
import { releaseTrgScratchBuffers } from "./mpr/trg/cbctTrgProjection";
import { clearCachedActiveCbctVolume } from "./mpr/cbctStudioSyncChannel";
import { releaseInt16ToHalfLut } from "./mpr/webgl/cbctR16fSupport";
import { releaseGlReadPixelsScratch } from "./mpr/webgl/volumeGlContext/glRenderPipelines";
import { disposeSharedCbctGlContext } from "./mpr/webgl/CbctVolumeGlContext";
import { disposeAllUnifiedCbctSharedGlEngines } from "./mpr/webgl/UnifiedCbctSharedGlEngine";
import { disposeSharedCbctWorkerBridge } from "./mpr/workerBridge/cbctWorkerBridgeCore";
import { purgeWorkerVolumeCache } from "./mpr/sliceWorker/cbctWorkerVolumeLifecycle";
import { teardownViewportCanvases } from "../../utils/viewportTeardownHelper";
import { clientLogger } from "../../services/logging/clientLogger";

export const CBCT_LOW_SPEC_CACHE_LIMIT_BYTES = 64 * 1024 * 1024; // 64 MiB hard cap
export const CBCT_STANDARD_CACHE_LIMIT_BYTES = 128 * 1024 * 1024; // 128 MiB cap

export interface CbctHardwareProfileHints {
	readonly deviceMemoryGb?: number | undefined;
	readonly gpuRenderer?: string | undefined;
	readonly max3DTextureSize?: number | undefined;
	readonly isLowSpecModeClass?: boolean | undefined;
}

export interface CbctDynamicMemoryProfile {
	readonly tier: "low" | "standard";
	readonly zSkipStep3DPreview: number;
	readonly keep2dMprNativeResolution: true;
	readonly max3DTextureDim: number;
	readonly maxDecoderCacheBytes: number;
	readonly reason: string;
}

const trackedObjectUrls = new Set<string>();
const trackedAbortControllers = new Set<AbortController>();
let externalDicomCachePurgeHook: (() => void) | null = null;
let lastPurgeCount = 0;

export function detectIntelUhdOrLowSpecProfile(
	hints: CbctHardwareProfileHints = {},
): CbctDynamicMemoryProfile {
	const navMem =
		hints.deviceMemoryGb ??
		(typeof navigator !== "undefined" && "deviceMemory" in navigator
			? Number((navigator as Navigator & { deviceMemory?: number }).deviceMemory)
			: undefined);
	const hasLowSpecClass =
		hints.isLowSpecModeClass ??
		(typeof document !== "undefined" &&
			Boolean(document.documentElement?.classList?.contains("low-spec-mode")));
	const rendererStr = String(hints.gpuRenderer ?? "").toLowerCase();
	const isIntelUhd =
		rendererStr.includes("intel") &&
		(rendererStr.includes("uhd") ||
			rendererStr.includes("hd graphics") ||
			rendererStr.includes("iris") ||
			rendererStr.includes("swiftshader"));
	const lowMax3D =
		typeof hints.max3DTextureSize === "number" &&
		hints.max3DTextureSize > 0 &&
		hints.max3DTextureSize <= 512;
	const lowRam = typeof navMem === "number" && Number.isFinite(navMem) && navMem <= 4;

	if (hasLowSpecClass || lowRam || isIntelUhd || lowMax3D) {
		const reasons: string[] = [];
		if (hasLowSpecClass) reasons.push("low-spec-mode");
		if (lowRam) reasons.push(`ram<=${navMem}GB`);
		if (isIntelUhd) reasons.push("intel-uhd-igpu");
		if (lowMax3D) reasons.push(`max3d<=${hints.max3DTextureSize}`);
		return {
			tier: "low",
			zSkipStep3DPreview: 2,
			keep2dMprNativeResolution: true,
			max3DTextureDim: 256,
			maxDecoderCacheBytes: CBCT_LOW_SPEC_CACHE_LIMIT_BYTES,
			reason: reasons.join("+"),
		};
	}

	return {
		tier: "standard",
		zSkipStep3DPreview: 1,
		keep2dMprNativeResolution: true,
		max3DTextureDim: 512,
		maxDecoderCacheBytes: CBCT_STANDARD_CACHE_LIMIT_BYTES,
		reason: "standard-gpu",
	};
}

/**
 * Builds a Z-axis skip-slice downsampled Int16Array specifically for 3D WebGL2 preview
 * on Intel UHD / 4 GB RAM PCs while keeping the original `volume.data` 100% native
 * for 2D MPR / OPG / implant cross-sections.
 */
export function buildSkipSliceZPreviewData(
	data: Int16Array,
	dim: { readonly width: number; readonly height: number; readonly depth: number },
	zSkipStep = 2,
): { readonly data: Int16Array; readonly width: number; readonly height: number; readonly depth: number } {
	const step = Math.max(1, Math.floor(zSkipStep));
	if (step <= 1 || dim.depth <= 2) {
		return { data, width: dim.width, height: dim.height, depth: dim.depth };
	}
	const outDepth = Math.max(1, Math.ceil(dim.depth / step));
	const sliceLen = dim.width * dim.height;
	const out = new Int16Array(sliceLen * outDepth);
	let dstZ = 0;
	for (let srcZ = 0; srcZ < dim.depth && dstZ < outDepth; srcZ += step, dstZ++) {
		const srcOff = srcZ * sliceLen;
		out.set(data.subarray(srcOff, srcOff + sliceLen), dstZ * sliceLen);
	}
	return { data: out, width: dim.width, height: dim.height, depth: outDepth };
}

export function trackCbctObjectUrl(url: string): string {
	if (url && url.startsWith("blob:")) {
		trackedObjectUrls.add(url);
	}
	return url;
}

export function untrackCbctObjectUrl(url: string): void {
	if (url) {
		trackedObjectUrls.delete(url);
	}
}

export function revokeAllCbctObjectUrls(): number {
	let revoked = 0;
	for (const url of trackedObjectUrls) {
		try {
			if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
				URL.revokeObjectURL(url);
			}
			revoked += 1;
		} catch (err) {
			clientLogger.debug("[cbctMemoryPurge] URL.revokeObjectURL failed", err, { module: "cbctMemoryPurge" });
		}
	}
	trackedObjectUrls.clear();
	return revoked;
}

export function registerCbctAbortController(controller: AbortController): () => void {
	trackedAbortControllers.add(controller);
	return () => {
		trackedAbortControllers.delete(controller);
	};
}

export function abortAllCbctRequests(reason = "cbct_session_disposed"): number {
	let aborted = 0;
	for (const ctrl of trackedAbortControllers) {
		try {
			if (!ctrl.signal.aborted) {
				ctrl.abort(reason);
				aborted += 1;
			}
		} catch (err) {
			clientLogger.debug("[cbctMemoryPurge] AbortController.abort failed", err, { module: "cbctMemoryPurge" });
		}
	}
	trackedAbortControllers.clear();
	return aborted;
}

export function setDicomImageLoaderPurgeHook(hook: (() => void) | null): void {
	externalDicomCachePurgeHook = hook;
}

export function purgeDicomImageLoader(): { readonly workerVolumesCleared: number; readonly purgeSequence: number } {
	const workerVolumesCleared = purgeWorkerVolumeCache();
	disposeAllUnifiedCbctSharedGlEngines();
	disposeGlobalWebGl2PanoramicEngine();
	releaseCbctFilterScratchBuffers();
	releaseTrgScratchBuffers();
	releasePanoramicScratchBuffers();
	releaseGlReadPixelsScratch();
	releaseInt16ToHalfLut();
	clearLutCache();
	if (externalDicomCachePurgeHook) {
		try {
			externalDicomCachePurgeHook();
		} catch (err) {
			clientLogger.warn("[cbctMemoryPurge] External DICOM cache purge hook threw", err, {
				module: "cbctMemoryPurge",
			});
		}
	}
	lastPurgeCount += 1;
	return { workerVolumesCleared, purgeSequence: lastPurgeCount };
}

export interface DisposeCbctViewportSessionOptions {
	readonly container?: HTMLElement | null | undefined;
	readonly volume?: CbctVoxelVolume | null | undefined;
	readonly preserveVolume?: boolean | undefined;
	readonly glContexts?: ReadonlyArray<WebGL2RenderingContext | WebGLRenderingContext | null | undefined> | undefined;
	readonly onDisposeCustomGl?: (() => void) | undefined;
	readonly terminateWorkers?: (() => void) | undefined;
}

export interface DisposeCbctViewportSessionReport {
	readonly abortedRequests: number;
	readonly revokedObjectUrls: number;
	readonly workerVolumesCleared: number;
	readonly glContextsLost: number;
	readonly volumeDisposed: boolean;
}

/**
 * Unified ironclad session cleanup invoked on patient change, modal close, or low-memory preemption:
 * Aborts DICOM fetches -> deletes/loses WebGL contexts -> revokes ObjectURLs -> purges DICOM/worker caches -> disposes TypedArray.
 */
export function disposeCbctViewportSession(
	options: DisposeCbctViewportSessionOptions = {},
): DisposeCbctViewportSessionReport {
	const abortedRequests = abortAllCbctRequests("cbct_viewport_session_disposed");

	if (options.container) {
		teardownViewportCanvases(options.container);
	}

	if (options.onDisposeCustomGl) {
		try {
			options.onDisposeCustomGl();
		} catch (err) {
			clientLogger.warn("[cbctMemoryPurge] Custom GL dispose callback threw", err, { module: "cbctMemoryPurge" });
		}
	}

	let glContextsLost = 0;
	for (const gl of options.glContexts ?? []) {
		if (!gl) continue;
		try {
			const loseExt = gl.getExtension?.("WEBGL_lose_context");
			if (loseExt && typeof loseExt.loseContext === "function") {
				loseExt.loseContext();
				glContextsLost += 1;
			}
		} catch (err) {
			clientLogger.debug("[cbctMemoryPurge] Explicit WEBGL_lose_context skipped", err, { module: "cbctMemoryPurge" });
		}
	}

	disposeSharedCbctGlContext();
	disposeAllUnifiedCbctSharedGlEngines();

	const revokedObjectUrls = revokeAllCbctObjectUrls();
	disposeSharedCbctWorkerBridge();
	resetGlobalCbctNerveWorkerBridge();
	const { workerVolumesCleared } = purgeDicomImageLoader();

	if (options.terminateWorkers) {
		try {
			options.terminateWorkers();
		} catch (err) {
			clientLogger.warn("[cbctMemoryPurge] Worker termination callback threw", err, { module: "cbctMemoryPurge" });
		}
	}

	let volumeDisposed = false;
	if (options.volume && !options.preserveVolume && !options.volume.isDisposed) {
		disposeCbctVolume(options.volume);
		volumeDisposed = true;
	}

	if (!options.preserveVolume) {
		clearCachedActiveCbctVolume(options.volume);
	}

	if (!options.preserveVolume && typeof window !== "undefined") {
		const win = window as typeof window & {
			__cbctActiveVolume?: CbctVoxelVolume | undefined;
			__cbctSharedVolume?: CbctVoxelVolume | undefined;
			__cbctDemoVolume?: CbctVoxelVolume | undefined;
		};
		const globalKeys = ["__cbctActiveVolume", "__cbctSharedVolume", "__cbctDemoVolume"] as const;
		const target = options.volume ?? null;
		for (const key of globalKeys) {
			const candidate = win[key];
			if (!candidate) continue;
			const shouldClear =
				!target ||
				candidate === target ||
				candidate.isDisposed ||
				candidate.id === target.id ||
				(target.data !== null && candidate.data === target.data);
			if (shouldClear) {
				if (!candidate.isDisposed && candidate !== target) {
					disposeCbctVolume(candidate);
				}
				win[key] = undefined;
			}
		}
	}

	return {
		abortedRequests,
		revokedObjectUrls,
		workerVolumesCleared,
		glContextsLost,
		volumeDisposed,
	};
}

export function getTrackedCbctResourceCounts(): { readonly objectUrls: number; readonly abortControllers: number } {
	return {
		objectUrls: trackedObjectUrls.size,
		abortControllers: trackedAbortControllers.size,
	};
}
