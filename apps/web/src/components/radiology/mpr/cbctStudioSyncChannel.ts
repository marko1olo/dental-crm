/**
 * DENTE CRM — Radiology Pop-Out Window & Studio Inter-Tab Sync Channel
 *
 * MANDATE COMPLIANCE:
 * - Mandate 8e: Doctor autonomy — zero blocking UI modals, pop-out CBCT onto second monitor.
 * - Mandate 8l: Complete radiology PACS functionality without synthetic mocks.
 * - Zero-Manual-F5: Real-time synchronization between pop-out window and CRM parent tab via BroadcastChannel + Storage fallback.
 */

import { generateUuidV7 } from "@dental/shared";
import { logger } from "../../../utils/logger";
import {
	safeLocalStorageGetItem,
	safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage";
import type { CbctVoxelVolume } from "../cbctMprMath";
import { z } from "zod";

export const CBCT_SYNC_CHANNEL_NAME = "dente_cbct_sync";
export const CBCT_STORAGE_SYNC_KEY = "dente_cbct_sync_event";
export const CBCT_SESSION_CACHE_PREFIX = "dente_cbct_session_";

export type CbctStudioSyncEventType =
	| "IMPLANT_PLACED"
	| "NERVE_TRACED"
	| "CALIPER_MEASURED"
	| "STUDIO_CLOSED"
	| "STUDIO_SNAPSHOT_SAVED"
	| "STUDIO_OPENED";

export interface CbctStudioSyncMessage<T = unknown> {
	readonly id: string;
	readonly type: CbctStudioSyncEventType;
	readonly studyId?: string | undefined;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly timestamp: number;
	readonly payload: T;
}

export interface ImplantPlacedPayload {
	readonly brand: string;
	readonly diameterMm: number;
	readonly lengthMm: number;
	readonly toothFdi: number | string;
	readonly entryPoint?: { x: number; y: number } | undefined;
	readonly apexPoint?: { x: number; y: number } | undefined;
	readonly angulationDeg?: number | undefined;
	readonly nerveSafetyMarginMm?: number | undefined;
	readonly boneQuality?: string | undefined;
	readonly summaryText?: string | undefined;
}

export interface NerveTracedPayload {
	readonly side: "left" | "right";
	readonly pointsCount: number;
	readonly lengthMm: number;
	readonly points?: Array<{ x: number; y: number; z: number }> | undefined;
}

export interface CaliperMeasuredPayload {
	readonly toothFdi?: number | string | undefined;
	readonly ridgeWidthMm: number;
	readonly crestHeightMm: number;
	readonly boneDensityHU?: number | undefined;
	readonly label?: string | undefined;
}

export interface StudioSnapshotPayload {
	readonly snapshotDataUri?: string | undefined;
	readonly toothFdi?: string | number | undefined;
	readonly protocolNote?: string | undefined;
	readonly capturedAtIso: string;
}

export interface StudioClosedPayload {
	readonly reason?: string | undefined;
	readonly durationSeconds?: number | undefined;
}

const cbctSyncMessageSchema = z.object({
	id: z.string(),
	type: z.enum([
		"IMPLANT_PLACED",
		"NERVE_TRACED",
		"CALIPER_MEASURED",
		"STUDIO_CLOSED",
		"STUDIO_SNAPSHOT_SAVED",
		"STUDIO_OPENED",
	]),
	studyId: z.string().optional(),
	patientId: z.string().optional(),
	patientName: z.string().optional(),
	timestamp: z.number(),
	payload: z.unknown(),
});

function isCbctVoxelVolume(candidate: unknown): candidate is CbctVoxelVolume {
	return (
		typeof candidate === "object" &&
		candidate !== null &&
		"dimensions" in candidate &&
		"data" in candidate &&
		"spacingMm" in candidate
	);
}

function readWindowVolumeProperty(target: unknown, key: string): CbctVoxelVolume | null {
	if (!target || typeof target !== "object") return null;
	const candidate = Reflect.get(target, key);
	if (!isCbctVoxelVolume(candidate)) return null;
	if (candidate.isDisposed || candidate.data === null) return null;
	return candidate;
}

// In-memory cache for shared volumes between opener and popout window
let inMemorySharedVolume: CbctVoxelVolume | null = null;

function shouldClearSharedVolume(
	cached: CbctVoxelVolume,
	target?: CbctVoxelVolume | null,
): boolean {
	if (!target) return true;
	if (cached === target) return true;
	if (cached.isDisposed || cached.data === null) return true;
	if (cached.id === target.id) return true;
	if (target.data !== null && cached.data === target.data) return true;
	return false;
}

export function cacheActiveCbctVolume(volume: CbctVoxelVolume | null): void {
	inMemorySharedVolume = volume;
	if (typeof window !== "undefined") {
		try {
			Reflect.set(window, "__cbctSharedVolume", volume);
		} catch (err: unknown) {
			logger.warn("[cbctStudioSyncChannel] cacheActiveCbctVolume window attach failed:", err);
		}
	}
}

/**
 * Releases the module-level shared CBCT volume cache (and `window.__cbctSharedVolume`).
 * When `targetVolume` is provided, clears matching references (same object, id, backing buffer, or disposed).
 */
export function clearCachedActiveCbctVolume(targetVolume?: CbctVoxelVolume | null): boolean {
	let cleared = false;
	if (inMemorySharedVolume && shouldClearSharedVolume(inMemorySharedVolume, targetVolume)) {
		inMemorySharedVolume = null;
		cleared = true;
	}
	if (typeof window !== "undefined") {
		try {
			const current = Reflect.get(window, "__cbctSharedVolume");
			if (isCbctVoxelVolume(current) && shouldClearSharedVolume(current, targetVolume)) {
				Reflect.set(window, "__cbctSharedVolume", undefined);
				cleared = true;
			} else if (!targetVolume && current !== undefined) {
				Reflect.set(window, "__cbctSharedVolume", undefined);
				cleared = true;
			}
		} catch (err: unknown) {
			logger.warn("[cbctStudioSyncChannel] clearCachedActiveCbctVolume window detach failed:", err);
		}
	}
	return cleared;
}

export function getCachedActiveCbctVolume(): CbctVoxelVolume | null {
	if (inMemorySharedVolume) {
		if (inMemorySharedVolume.isDisposed || inMemorySharedVolume.data === null) {
			inMemorySharedVolume = null;
		} else {
			return inMemorySharedVolume;
		}
	}
	if (typeof window !== "undefined") {
		const shared = readWindowVolumeProperty(window, "__cbctSharedVolume");
		if (shared) return shared;
		try {
			const opener: unknown = window.opener;
			if (opener) {
				const openerShared = readWindowVolumeProperty(opener, "__cbctSharedVolume");
				if (openerShared) return openerShared;
				const openerActive = readWindowVolumeProperty(opener, "__cbctActiveVolume");
				if (openerActive) return openerActive;
				const openerDemo = readWindowVolumeProperty(opener, "__cbctDemoVolume");
				if (openerDemo) return openerDemo;
			}
		} catch (err: unknown) {
			logger.warn("[cbctStudioSyncChannel] opener volume access blocked:", err);
		}
	}
	return null;
}

// BroadcastChannel instance singleton
const inMemorySubscribers = new Set<(message: CbctStudioSyncMessage<unknown>) => void>();
let broadcastChannelInstance: BroadcastChannel | null = null;

function getBroadcastChannel(): BroadcastChannel | null {
	const BC =
		typeof BroadcastChannel !== "undefined"
			? BroadcastChannel
			: typeof globalThis !== "undefined" && typeof globalThis.BroadcastChannel !== "undefined"
				? globalThis.BroadcastChannel
				: null;
	if (!BC) {
		return null;
	}
	if (!broadcastChannelInstance) {
		try {
			broadcastChannelInstance = new BC(CBCT_SYNC_CHANNEL_NAME);
		} catch (err: unknown) {
			logger.warn("[cbctStudioSyncChannel] BroadcastChannel initialization failed:", err);
			broadcastChannelInstance = null;
		}
	}
	return broadcastChannelInstance;
}

/**
 * Publishes a CBCT radiology studio synchronization event across all windows and tabs.
 */
export function publishCbctSyncEvent<T = unknown>(
	type: CbctStudioSyncEventType,
	payload: T,
	metadata?: Partial<Omit<CbctStudioSyncMessage<T>, "id" | "type" | "timestamp" | "payload">>,
): CbctStudioSyncMessage<T> {
	const message: CbctStudioSyncMessage<T> = {
		id: `cbct_sync_${generateUuidV7()}`,
		type,
		studyId: metadata?.studyId,
		patientId: metadata?.patientId,
		patientName: metadata?.patientName,
		timestamp: Date.now(),
		payload,
	};

	// 0. Immediate in-process / intra-window subscribers (0ms latency, works in all environments)
	for (const sub of inMemorySubscribers) {
		try {
			sub(message);
		} catch (err: unknown) {
			logger.warn("[cbctStudioSyncChannel] inMemorySubscriber error:", err);
		}
	}

	// 1. BroadcastChannel (cross-tab / secondary window, native HTML5)
	const channel = getBroadcastChannel();
	if (channel) {
		try {
			channel.postMessage(message);
		} catch (err: unknown) {
			logger.warn("[cbctStudioSyncChannel] postMessage failed:", err);
		}
	}

	// 2. localStorage fallback for cross-tab notification in restricted sandboxes
	try {
		safeLocalStorageSetItem(CBCT_STORAGE_SYNC_KEY, JSON.stringify(message));
	} catch (err: unknown) {
		logger.warn("[cbctStudioSyncChannel] localStorage sync publish failed:", err);
	}

	return message;
}

/**
 * Subscribes to CBCT radiology studio synchronization events from any window or tab.
 * Returns an unsubscribe cleanup function.
 */
export function subscribeCbctSyncEvents(
	handler: (message: CbctStudioSyncMessage<unknown>) => void,
): () => void {
	// Register for intra-process / intra-window notifications
	inMemorySubscribers.add(handler);

	if (typeof window === "undefined") {
		return () => {
			inMemorySubscribers.delete(handler);
		};
	}

	// 1. BroadcastChannel listener (inter-window / inter-tab)
	const channel = getBroadcastChannel();
	const onChannelMessage = (ev: MessageEvent<CbctStudioSyncMessage<unknown>>) => {
		if (ev?.data && ev.data.type) {
			handler(ev.data);
		}
	};
	channel?.addEventListener("message", onChannelMessage);

	// 2. localStorage storage event listener (cross-tab fallback)
	const onStorageEvent = (ev: StorageEvent) => {
		if (ev.key === CBCT_STORAGE_SYNC_KEY && ev.newValue) {
			try {
				const rawParsed: unknown = JSON.parse(ev.newValue);
				const parsed = cbctSyncMessageSchema.safeParse(rawParsed);
				if (parsed.success) {
					handler({
						id: parsed.data.id,
						type: parsed.data.type,
						studyId: parsed.data.studyId,
						patientId: parsed.data.patientId,
						patientName: parsed.data.patientName,
						timestamp: parsed.data.timestamp,
						payload: parsed.data.payload,
					});
				}
			} catch (err: unknown) {
				logger.warn("[cbctStudioSyncChannel] Invalid sync payload in storage event:", err);
			}
		}
	};
	window.addEventListener("storage", onStorageEvent);

	return () => {
		inMemorySubscribers.delete(handler);
		channel?.removeEventListener("message", onChannelMessage);
		window.removeEventListener("storage", onStorageEvent);
	};
}

/**
 * Closes the underlying BroadcastChannel to allow deterministic cleanup.
 */
export function closeCbctSyncChannel(): void {
	if (broadcastChannelInstance) {
		try {
			broadcastChannelInstance.close();
		} catch (err: unknown) {
			logger.warn("[cbctStudioSyncChannel] closeCbctSyncChannel failed:", err);
		}
		broadcastChannelInstance = null;
	}
	inMemorySubscribers.clear();
}

/**
 * Persists CBCT session state into localStorage/sessionStorage.
 */
export function saveCbctSessionState<T = unknown>(key: string, data: T): void {
	try {
		safeLocalStorageSetItem(`${CBCT_SESSION_CACHE_PREFIX}${key}`, JSON.stringify(data));
	} catch (err: unknown) {
		logger.warn("[cbctStudioSyncChannel] saveCbctSessionState failed:", err);
	}
}

/**
 * Restores CBCT session state from storage.
 */
export function loadCbctSessionState(key: string): Record<string, unknown> | null {
	try {
		const raw = safeLocalStorageGetItem(`${CBCT_SESSION_CACHE_PREFIX}${key}`);
		if (!raw) return null;
		const rawParsed: unknown = JSON.parse(raw);
		const parsed = z.record(z.unknown()).safeParse(rawParsed);
		return parsed.success ? parsed.data : null;
	} catch (err: unknown) {
		logger.warn("[cbctStudioSyncChannel] loadCbctSessionState failed:", err);
		return null;
	}
}
