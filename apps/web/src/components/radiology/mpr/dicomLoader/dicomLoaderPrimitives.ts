import type React from "react";
import type { CbctVoxelVolume, Point3D } from "../../cbctMprMath";
import type { DentalArchCurve } from "../../dentalCurveEngine";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	describeImagingIoErrorRu,
	describeInsufficientSlicesRu,
} from "../cbctHumanErrorMessages";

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

export interface ProgressiveVolumeUpdateCadence {
	readonly minIntervalMs: number;
	readonly minSlicesDelta: number;
}

export interface DemoCbctManifest {
	readonly seriesDescription?: string | undefined;
	readonly patientName?: string | undefined;
	readonly sliceCount?: number | undefined;
	readonly voxelSpacing?: readonly [number, number, number] | undefined;
	readonly slices: readonly string[];
}

export interface CbctLoaderVolumeCallbacks {
	readonly setVolume: React.Dispatch<React.SetStateAction<CbctVoxelVolume | null>>;
	readonly setLoadedSliceCount: React.Dispatch<React.SetStateAction<number>>;
	readonly setPatientDisplayName: React.Dispatch<React.SetStateAction<string>>;
	readonly setWindowWidth: React.Dispatch<React.SetStateAction<number>>;
	readonly setWindowLevel: React.Dispatch<React.SetStateAction<number>>;
	readonly setDicomLoadingStatus: React.Dispatch<React.SetStateAction<string | null>>;
	readonly setDicomProgress: React.Dispatch<React.SetStateAction<number>>;
	readonly setDicomLoadError: React.Dispatch<React.SetStateAction<string | null>>;
	readonly alignArchAndCrosshair: (vol: CbctVoxelVolume) => DentalArchCurve;
	readonly handleProgressiveVolumeReady: (previewVol: CbctVoxelVolume, loadId: number) => void;
	readonly clearRetry: () => void;
}

export const DEMO_MANIFEST_TIMEOUT_MS = 15_000;
export const DEMO_SLICE_TIMEOUT_MS = 30_000;
export const DEMO_SLICE_MAX_RETRIES = 3;
export const DEMO_CBCT_BASE_PATH = "/radiology/demo_cbct/";
export const DEMO_CBCT_MANIFEST_URL = "/radiology/demo_cbct/manifest.json";
export const DEMO_CBCT_FALLBACK_SLICE_URL = "/radiology/kavo_op300_cbct_slice.dcm";

export function resolveProgressiveUpdateCadence(
	isLowSpec: boolean,
): ProgressiveVolumeUpdateCadence {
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
	if (
		params.decodedSliceCount - params.lastPublishedDecodedCount <
		params.cadence.minSlicesDelta
	) {
		return false;
	}
	return params.elapsedMs >= params.cadence.minIntervalMs;
}

/** Validates and extracts a typed demo CBCT manifest from untrusted JSON output. */
export function parseDemoCbctManifest(data: unknown): DemoCbctManifest | null {
	if (!data || typeof data !== "object" || !("slices" in data) || !Array.isArray(data.slices)) {
		return null;
	}
	const safeSlices = data.slices.filter((item): item is string => typeof item === "string");
	const safePatientName =
		"patientName" in data && typeof data.patientName === "string"
			? data.patientName
			: undefined;
	const safeSeriesDescription =
		"seriesDescription" in data && typeof data.seriesDescription === "string"
			? data.seriesDescription
			: undefined;
	const safeSliceCount =
		"sliceCount" in data &&
		typeof data.sliceCount === "number" &&
		Number.isFinite(data.sliceCount) &&
		data.sliceCount >= 0
			? Math.floor(data.sliceCount)
			: undefined;
	let safeSpacing: readonly [number, number, number] | undefined;
	if (
		"voxelSpacing" in data &&
		Array.isArray(data.voxelSpacing) &&
		data.voxelSpacing.length === 3
	) {
		const s0 = data.voxelSpacing[0];
		const s1 = data.voxelSpacing[1];
		const s2 = data.voxelSpacing[2];
		if (
			typeof s0 === "number" &&
			Number.isFinite(s0) &&
			s0 > 0 &&
			typeof s1 === "number" &&
			Number.isFinite(s1) &&
			s1 > 0 &&
			typeof s2 === "number" &&
			Number.isFinite(s2) &&
			s2 > 0
		) {
			safeSpacing = [s0, s1, s2];
		}
	}
	return {
		...(safeSeriesDescription !== undefined ? { seriesDescription: safeSeriesDescription } : {}),
		...(safePatientName !== undefined ? { patientName: safePatientName } : {}),
		...(safeSliceCount !== undefined ? { sliceCount: safeSliceCount } : {}),
		...(safeSpacing !== undefined ? { voxelSpacing: safeSpacing } : {}),
		slices: safeSlices,
	};
}

/** Resolves a demo slice entry from manifest.json into a fetchable URL. */
export function resolveDemoSliceUrl(sliceName: string): string {
	return sliceName.startsWith("/") || sliceName.startsWith("http")
		? sliceName
		: `${DEMO_CBCT_BASE_PATH}${sliceName}`;
}

export function parseRetryAfterMs(headerVal: string | null, fallbackMs: number): number {
	if (!headerVal) return fallbackMs;
	const seconds = Number.parseFloat(headerVal.trim());
	if (Number.isFinite(seconds) && seconds > 0) {
		return Math.min(3000, Math.max(150, Math.round(seconds * 1000)));
	}
	return fallbackMs;
}

export function waitAbortable(ms: number, signal: AbortSignal): Promise<void> {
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

export async function fetchWithTimeout(
	url: string,
	outerSignal: AbortSignal,
	timeoutMs: number,
	fetchImpl: typeof fetch = fetch,
): Promise<Response> {
	if (outerSignal.aborted) {
		const abortErr =
			outerSignal.reason instanceof Error
				? outerSignal.reason
				: Object.assign(new Error("Загрузка отменена"), { name: "AbortError" });
		throw abortErr;
	}
	const timeoutCtrl = new AbortController();
	let timedOut = false;
	const onOuterAbort = () => {
		if (!timeoutCtrl.signal.aborted) {
			timeoutCtrl.abort(outerSignal.reason);
		}
	};
	outerSignal.addEventListener("abort", onOuterAbort, { once: true });
	const timerId = setTimeout(() => {
		timedOut = true;
		const timeoutErr = new Error("Request timeout while loading CBCT study");
		timeoutErr.name = "TimeoutError";
		timeoutCtrl.abort(timeoutErr);
	}, timeoutMs);
	try {
		return await fetchImpl(url, { signal: timeoutCtrl.signal });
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

export async function fetchSliceWithRetry(
	url: string,
	signal: AbortSignal,
	timeoutMs: number,
	maxRetries: number = DEMO_SLICE_MAX_RETRIES,
	fetchImpl: typeof fetch = fetch,
): Promise<Response> {
	const effectiveMaxRetries = Number.isFinite(maxRetries) && maxRetries >= 1
		? Math.floor(maxRetries)
		: 1;
	let attempt = 1;
	while (true) {
		const res = await fetchWithTimeout(url, signal, timeoutMs, fetchImpl);
		const isTransient = res.status === 429 || res.status === 502 || res.status === 503;
		if (!isTransient || attempt >= effectiveMaxRetries) {
			return res;
		}
		if (res.body && !res.bodyUsed && typeof res.body.cancel === "function") {
			try {
				await res.body.cancel();
			} catch (cancelErr: unknown) {
				clientLogger.debug(
					"[dicomLoader] Failed to cancel retried slice response body",
					cancelErr,
					{ module: "useCbctDicomLoader" },
				);
			}
		}
		const retryDelay = parseRetryAfterMs(res.headers.get("retry-after"), 250 * attempt);
		await waitAbortable(retryDelay, signal);
		attempt += 1;
	}
}

/** Formats any CBCT/DICOM load error into calm clinical Russian without raw dev tokens. */
export function formatCbctLoadErrorRu(err: unknown): string {
	const desc = describeImagingIoErrorRu(err);
	return `${desc.titleRu} ${desc.hintRu}`.trim();
}

/** Formats an insufficient-slices condition into calm clinical Russian. */
export function formatInsufficientSlicesErrorRu(
	validSliceCount: number,
	minRequired = 2,
): string {
	const desc = describeInsufficientSlicesRu(validSliceCount, minRequired);
	return `${desc.titleRu} ${desc.hintRu}`.trim();
}
