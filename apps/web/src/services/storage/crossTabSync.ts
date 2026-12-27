/**
 * DENTE CRM — Cross-Tab State Synchronization Engine
 *
 * Provides instantaneous (<10ms) state synchronization between adjacent open browser tabs
 * without requiring manual page reload (F5):
 * 1. Visit status changes (e.g. "in_treatment", "completed", "cancelled")
 * 2. Patient balance updates (cash payments, card POS, SBP QR, deposits)
 * 3. Clinical entity updates (odontogram findings, diary autosave snapshots)
 *
 * Dual-Transport Reliability:
 * - Primary: BroadcastChannel ("dente_cross_tab_sync_v1")
 * - Secondary/Fallback: localStorage ("dente_crosstab_sync_event_v1") via storage event
 * - Self-Echo Suppression: sourceTabId filtering prevents tabs from handling their own events
 * - Deduplication: 30s LRU cache prevents double-processing across dual transports
 */

import { generateUuidV7 } from "@dental/shared/sync/hashing";
import { z } from "zod";
import { logger } from "../../utils/logger";
import {
	safeLocalStorageSetItem,
} from "../../lib/safeLocalStorage";
import type {
	ClinicalEntityChangedPayload,
	CrossTabAuthLogoutPayload,
	CrossTabBranchSwitchedPayload,
	CrossTabStaffSwitchedPayload,
	CrossTabSyncEvent,
	CrossTabSyncEventType,
	PatientBalanceChangedPayload,
	VisitStatusChangedPayload,
} from "./storageTypes";
import { emitClinicEvent } from "../../lib/clinicEventBus";

export const CROSS_TAB_CHANNEL_NAME = "dente_cross_tab_sync_v1";
export const LOCAL_STORAGE_CROSS_TAB_KEY = "dente_crosstab_sync_event_v1";

const crossTabEventTypeSchema = z.enum([
	"visit_status_changed",
	"patient_balance_changed",
	"clinical_entity_changed",
	"auth_logout",
	"staff_switched",
	"branch_switched",
]);

const crossTabEnvelopeSchema = z.object({
	eventId: z.string().min(1),
	type: crossTabEventTypeSchema,
	payload: z.unknown(),
	timestamp: z.number().finite(),
	sourceTabId: z.string().min(1),
});

const visitStatusPayloadSchema = z.object({
	visitId: z.string().min(1),
	status: z.string().min(1),
	previousStatus: z.string().optional(),
	patientId: z.string().optional(),
	patientName: z.string().optional(),
	doctorId: z.string().optional(),
	updatedAt: z.string().min(1),
	sourceTabId: z.string().min(1),
});

const patientBalancePayloadSchema = z.object({
	patientId: z.string().min(1),
	patientName: z.string().optional(),
	balanceRub: z.number().finite().optional(),
	balanceKopecks: z.number().finite().optional(),
	deltaRub: z.number().finite().optional(),
	reason: z.string().optional(),
	updatedAt: z.string().min(1),
	sourceTabId: z.string().min(1),
});

const clinicalEntityPayloadSchema = z.object({
	entityKind: z.string().optional(),
	entityType: z.string().optional(),
	entityId: z.string().min(1),
	patientId: z.string().optional(),
	version: z.number().finite().optional(),
	updatedAt: z.string().min(1),
	sourceTabId: z.string().min(1),
});

const authLogoutPayloadSchema = z.object({
	reason: z.enum(["clinic_logout", "staff_lock", "session_expired"]),
	organizationId: z.string().nullable().optional(),
	updatedAt: z.string().min(1),
	sourceTabId: z.string().min(1),
});

const staffSwitchedPayloadSchema = z.object({
	nextUserId: z.string().nullable().optional(),
	nextRole: z.string().nullable().optional(),
	updatedAt: z.string().min(1),
	sourceTabId: z.string().min(1),
});

const branchSwitchedPayloadSchema = z.object({
	branchId: z.string().nullable(),
	prevBranchId: z.string().nullable().optional(),
	organizationId: z.string().nullable().optional(),
	prevOrganizationId: z.string().nullable().optional(),
	updatedAt: z.string().min(1),
	sourceTabId: z.string().min(1),
});

function generateSecureUuid(): string {
	return generateUuidV7();
}

let tabInstanceId = "";
export function getCrossTabInstanceId(): string {
	if (!tabInstanceId) {
		tabInstanceId = `tab-${generateSecureUuid()}-${Date.now()}`;
	}
	return tabInstanceId;
}


let broadcastChannelInstance: BroadcastChannel | null = null;
let isStorageListenerAttached = false;

const seenEventIds = new Map<string, number>();
const SEEN_EVENT_TTL_MS = 30_000;
const MAX_SEEN_EVENTS = 1_000;

const visitStatusListeners = new Set<(payload: VisitStatusChangedPayload) => void>();
const patientBalanceListeners = new Set<(payload: PatientBalanceChangedPayload) => void>();
const clinicalEntityListeners = new Set<(payload: ClinicalEntityChangedPayload) => void>();
const authLogoutListeners = new Set<(payload: CrossTabAuthLogoutPayload) => void>();
const staffSwitchedListeners = new Set<(payload: CrossTabStaffSwitchedPayload) => void>();
const branchSwitchedListeners = new Set<(payload: CrossTabBranchSwitchedPayload) => void>();
const anyEventListeners = new Set<(event: CrossTabSyncEvent) => void>();

let totalSentCount = 0;
let totalReceivedCount = 0;
let lastReceivedEventIso: string | null = null;

function cleanupSeenEventIds(nowMs: number): void {
	if (seenEventIds.size > MAX_SEEN_EVENTS) {
		for (const [id, time] of seenEventIds.entries()) {
			if (nowMs - time > SEEN_EVENT_TTL_MS) {
				seenEventIds.delete(id);
			}
		}
	}
}

function handleIncomingCrossTabEvent(rawEvent: unknown): void {
	const parsedEnvelope = crossTabEnvelopeSchema.safeParse(rawEvent);
	if (!parsedEnvelope.success) {
		logger.warn("[CrossTabSync] Dropped malformed cross-tab event envelope", parsedEnvelope.error.issues[0]?.message);
		return;
	}
	const event: CrossTabSyncEvent = {
		eventId: parsedEnvelope.data.eventId,
		type: parsedEnvelope.data.type,
		payload: parsedEnvelope.data.payload,
		timestamp: parsedEnvelope.data.timestamp,
		sourceTabId: parsedEnvelope.data.sourceTabId,
	};

	// 1. Filter out own tab echoes
	if (event.sourceTabId === getCrossTabInstanceId()) return;

	// 2. Deduplicate events delivered by both BroadcastChannel & localStorage
	const nowMs = Date.now();
	if (seenEventIds.has(event.eventId)) return;
	seenEventIds.set(event.eventId, nowMs);
	cleanupSeenEventIds(nowMs);

	totalReceivedCount++;
	lastReceivedEventIso = new Date().toISOString();

	// 3. Dispatch to internal listener callbacks after strict per-event payload validation
	try {
		switch (event.type) {
			case "visit_status_changed": {
				const parsedPayload = visitStatusPayloadSchema.safeParse(event.payload);
				if (!parsedPayload.success) {
					logger.warn("[CrossTabSync] Dropped invalid visit_status_changed payload");
					return;
				}
				const payload: VisitStatusChangedPayload = parsedPayload.data;
				anyEventListeners.forEach((listener) => {
					try {
						listener({ ...event, payload });
					} catch (err) {
						logger.warn("[CrossTabSync] Error in anyEvent listener:", err);
					}
				});
				visitStatusListeners.forEach((listener) => {
					try {
						listener(payload);
					} catch (err) {
						logger.warn("[CrossTabSync] Error in visitStatus listener:", err);
					}
				});
				if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
					emitClinicEvent("cross-tab:visit-status-changed", payload);
				}
				break;
			}
			case "patient_balance_changed": {
				const parsedPayload = patientBalancePayloadSchema.safeParse(event.payload);
				if (!parsedPayload.success) {
					logger.warn("[CrossTabSync] Dropped invalid patient_balance_changed payload");
					return;
				}
				const payload: PatientBalanceChangedPayload = parsedPayload.data;
				anyEventListeners.forEach((listener) => {
					try {
						listener({ ...event, payload });
					} catch (err) {
						logger.warn("[CrossTabSync] Error in anyEvent listener:", err);
					}
				});
				patientBalanceListeners.forEach((listener) => {
					try {
						listener(payload);
					} catch (err) {
						logger.warn("[CrossTabSync] Error in patientBalance listener:", err);
					}
				});
				if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
					emitClinicEvent("cross-tab:patient-balance-changed", payload);
				}
				break;
			}
			case "clinical_entity_changed": {
				const parsedPayload = clinicalEntityPayloadSchema.safeParse(event.payload);
				if (!parsedPayload.success) {
					logger.warn("[CrossTabSync] Dropped invalid clinical_entity_changed payload");
					return;
				}
				const payload: ClinicalEntityChangedPayload = parsedPayload.data;
				anyEventListeners.forEach((listener) => {
					try {
						listener({ ...event, payload });
					} catch (err) {
						logger.warn("[CrossTabSync] Error in anyEvent listener:", err);
					}
				});
				clinicalEntityListeners.forEach((listener) => {
					try {
						listener(payload);
					} catch (err) {
						logger.warn("[CrossTabSync] Error in clinicalEntity listener:", err);
					}
				});
				if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
					emitClinicEvent("cross-tab:clinical-entity-changed", payload);
				}
				break;
			}
			case "auth_logout": {
				const parsedPayload = authLogoutPayloadSchema.safeParse(event.payload);
				if (!parsedPayload.success) {
					logger.warn("[CrossTabSync] Dropped invalid auth_logout payload");
					return;
				}
				const payload: CrossTabAuthLogoutPayload = parsedPayload.data;
				anyEventListeners.forEach((listener) => {
					try {
						listener({ ...event, payload });
					} catch (err) {
						logger.warn("[CrossTabSync] Error in anyEvent listener:", err);
					}
				});
				authLogoutListeners.forEach((listener) => {
					try {
						listener(payload);
					} catch (err) {
						logger.warn("[CrossTabSync] Error in authLogout listener:", err);
					}
				});
				if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
					emitClinicEvent("cross-tab:auth-logout", payload);
				}
				break;
			}
			case "staff_switched": {
				const parsedPayload = staffSwitchedPayloadSchema.safeParse(event.payload);
				if (!parsedPayload.success) {
					logger.warn("[CrossTabSync] Dropped invalid staff_switched payload");
					return;
				}
				const payload: CrossTabStaffSwitchedPayload = parsedPayload.data;
				anyEventListeners.forEach((listener) => {
					try {
						listener({ ...event, payload });
					} catch (err) {
						logger.warn("[CrossTabSync] Error in anyEvent listener:", err);
					}
				});
				staffSwitchedListeners.forEach((listener) => {
					try {
						listener(payload);
					} catch (err) {
						logger.warn("[CrossTabSync] Error in staffSwitched listener:", err);
					}
				});
				if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
					emitClinicEvent("cross-tab:staff-switched", payload);
				}
				break;
			}
			case "branch_switched": {
				const parsedPayload = branchSwitchedPayloadSchema.safeParse(event.payload);
				if (!parsedPayload.success) {
					logger.warn("[CrossTabSync] Dropped invalid branch_switched payload");
					return;
				}
				const payload: CrossTabBranchSwitchedPayload = parsedPayload.data;
				anyEventListeners.forEach((listener) => {
					try {
						listener({ ...event, payload });
					} catch (err) {
						logger.warn("[CrossTabSync] Error in anyEvent listener:", err);
					}
				});
				branchSwitchedListeners.forEach((listener) => {
					try {
						listener(payload);
					} catch (err) {
						logger.warn("[CrossTabSync] Error in branchSwitched listener:", err);
					}
				});
				if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
					emitClinicEvent("cross-tab:branch-switched", payload);
				}
				break;
			}
		}
	} catch (err) {
		logger.warn("[CrossTabSync] Error dispatching incoming event:", err);
	}
}

interface UnreffableBroadcastChannel extends BroadcastChannel {
	unref?: (() => void) | undefined;
}

function initBroadcastChannel(): void {
	if (broadcastChannelInstance) return;
	if (typeof BroadcastChannel !== "undefined") {
		try {
			const channel: UnreffableBroadcastChannel = new BroadcastChannel(CROSS_TAB_CHANNEL_NAME);
			broadcastChannelInstance = channel;
			if (typeof channel.unref === "function") {
				channel.unref();
			}
			channel.onmessage = (e: MessageEvent) => {
				handleIncomingCrossTabEvent(e.data);
			};
			channel.onmessageerror = (err) => {
				logger.warn("[CrossTabSync] BroadcastChannel error:", err);
			};
		} catch (err) {
			logger.warn("[CrossTabSync] BroadcastChannel initialization failed:", err);
			broadcastChannelInstance = null;
		}
	}
}

function initStorageEventListener(): void {
	if (isStorageListenerAttached || typeof window === "undefined" || !window.addEventListener) return;
	isStorageListenerAttached = true;
	window.addEventListener("storage", (e: StorageEvent) => {
		if (e.key === LOCAL_STORAGE_CROSS_TAB_KEY && e.newValue) {
			try {
				const parsed = JSON.parse(e.newValue);
				handleIncomingCrossTabEvent(parsed);
			} catch (err) {
				logger.debug("[CrossTabSync] Error parsing storage event payload:", err);
			}
		}
	});
}

/**
 * Initializes cross-tab synchronization listeners on app startup.
 */
export function ensureCrossTabSyncInitialized(): void {
	initBroadcastChannel();
	initStorageEventListener();
}

/**
 * Broadcasts a cross-tab event across open browser tabs using dual transports.
 */
export function broadcastCrossTabEvent<T>(
	type: CrossTabSyncEventType,
	payload: T,
): CrossTabSyncEvent<T> {
	ensureCrossTabSyncInitialized();

	const eventId = `cte-${Date.now()}-${generateSecureUuid()}`;
	const event: CrossTabSyncEvent<T> = {
		eventId,
		type,
		payload,
		timestamp: Date.now(),
		sourceTabId: getCrossTabInstanceId(),
	};

	// Mark in local dedup so we never process our own event if storage event reflects
	seenEventIds.set(eventId, Date.now());
	totalSentCount++;

	// 1. Primary: BroadcastChannel
	if (broadcastChannelInstance) {
		try {
			broadcastChannelInstance.postMessage(event);
		} catch (err) {
			logger.warn("[CrossTabSync] Failed to post to BroadcastChannel:", err);
		}
	}

	// 2. Secondary/Fallback: localStorage storage event
	try {
		const serialized = JSON.stringify(event);
		safeLocalStorageSetItem(LOCAL_STORAGE_CROSS_TAB_KEY, serialized);
	} catch (err) {
		logger.debug("[CrossTabSync] Failed to mirror event to localStorage:", err);
	}

	return event;
}

/**
 * Broadcasts a visit status change to all other open tabs.
 */
export function broadcastVisitStatusChange(
	payload: Omit<VisitStatusChangedPayload, "sourceTabId">,
): CrossTabSyncEvent<VisitStatusChangedPayload> {
	return broadcastCrossTabEvent<VisitStatusChangedPayload>("visit_status_changed", {
		...payload,
		sourceTabId: getCrossTabInstanceId(),
	});
}

/**
 * Broadcasts a patient balance change to all other open tabs.
 */
export function broadcastPatientBalanceChange(
	payload: Omit<PatientBalanceChangedPayload, "sourceTabId">,
): CrossTabSyncEvent<PatientBalanceChangedPayload> {
	return broadcastCrossTabEvent<PatientBalanceChangedPayload>("patient_balance_changed", {
		...payload,
		sourceTabId: getCrossTabInstanceId(),
	});
}

/**
 * Broadcasts a generic clinical entity update to all other open tabs.
 */
export function broadcastClinicalEntityChange(
	payload: Omit<ClinicalEntityChangedPayload, "sourceTabId">,
): CrossTabSyncEvent<ClinicalEntityChangedPayload> {
	return broadcastCrossTabEvent<ClinicalEntityChangedPayload>("clinical_entity_changed", {
		...payload,
		sourceTabId: getCrossTabInstanceId(),
	});
}

export function broadcastAuthLogout(
	payload: Omit<CrossTabAuthLogoutPayload, "sourceTabId">,
): CrossTabSyncEvent<CrossTabAuthLogoutPayload> {
	return broadcastCrossTabEvent<CrossTabAuthLogoutPayload>("auth_logout", {
		...payload,
		sourceTabId: getCrossTabInstanceId(),
	});
}

export function broadcastStaffSwitched(
	payload: Omit<CrossTabStaffSwitchedPayload, "sourceTabId">,
): CrossTabSyncEvent<CrossTabStaffSwitchedPayload> {
	return broadcastCrossTabEvent<CrossTabStaffSwitchedPayload>("staff_switched", {
		...payload,
		sourceTabId: getCrossTabInstanceId(),
	});
}

export function broadcastBranchSwitched(
	payload: Omit<CrossTabBranchSwitchedPayload, "sourceTabId">,
): CrossTabSyncEvent<CrossTabBranchSwitchedPayload> {
	return broadcastCrossTabEvent<CrossTabBranchSwitchedPayload>("branch_switched", {
		...payload,
		sourceTabId: getCrossTabInstanceId(),
	});
}

export function onCrossTabAuthLogout(
	listener: (payload: CrossTabAuthLogoutPayload) => void,
): () => void {
	ensureCrossTabSyncInitialized();
	authLogoutListeners.add(listener);
	return () => {
		authLogoutListeners.delete(listener);
	};
}

export function onCrossTabStaffSwitched(
	listener: (payload: CrossTabStaffSwitchedPayload) => void,
): () => void {
	ensureCrossTabSyncInitialized();
	staffSwitchedListeners.add(listener);
	return () => {
		staffSwitchedListeners.delete(listener);
	};
}

export function onCrossTabBranchSwitched(
	listener: (payload: CrossTabBranchSwitchedPayload) => void,
): () => void {
	ensureCrossTabSyncInitialized();
	branchSwitchedListeners.add(listener);
	return () => {
		branchSwitchedListeners.delete(listener);
	};
}

/**
 * Registers a listener for cross-tab visit status updates.
 */
export function onCrossTabVisitStatusChange(
	listener: (payload: VisitStatusChangedPayload) => void,
): () => void {
	ensureCrossTabSyncInitialized();
	visitStatusListeners.add(listener);
	return () => {
		visitStatusListeners.delete(listener);
	};
}

/**
 * Registers a listener for cross-tab patient balance updates.
 */
export function onCrossTabPatientBalanceChange(
	listener: (payload: PatientBalanceChangedPayload) => void,
): () => void {
	ensureCrossTabSyncInitialized();
	patientBalanceListeners.add(listener);
	return () => {
		patientBalanceListeners.delete(listener);
	};
}

/**
 * Registers a listener for cross-tab clinical entity updates.
 */
export function onCrossTabClinicalEntityChange(
	listener: (payload: ClinicalEntityChangedPayload) => void,
): () => void {
	ensureCrossTabSyncInitialized();
	clinicalEntityListeners.add(listener);
	return () => {
		clinicalEntityListeners.delete(listener);
	};
}

/**
 * Registers a listener for any cross-tab event.
 */
export function onAnyCrossTabEvent(
	listener: (event: CrossTabSyncEvent) => void,
): () => void {
	ensureCrossTabSyncInitialized();
	anyEventListeners.add(listener);
	return () => {
		anyEventListeners.delete(listener);
	};
}

export interface CrossTabSyncStatus {
	tabId: string;
	isBroadcastChannelActive: boolean;
	totalSentCount: number;
	totalReceivedCount: number;
	lastReceivedEventIso: string | null;
}

export function getCrossTabSyncStatus(): CrossTabSyncStatus {
	return {
		tabId: getCrossTabInstanceId(),
		isBroadcastChannelActive: broadcastChannelInstance !== null,
		totalSentCount,
		totalReceivedCount,
		lastReceivedEventIso,
	};
}

/**
 * Resets cross-tab sync state (used in automated unit tests).
 */
export function resetCrossTabSyncForTesting(): void {
	if (broadcastChannelInstance) {
		try {
			broadcastChannelInstance.close();
		} catch (err: unknown) {
			logger.debug("[CrossTabSync] BroadcastChannel close skipped:", err);
		}
		broadcastChannelInstance = null;
	}
	visitStatusListeners.clear();
	patientBalanceListeners.clear();
	clinicalEntityListeners.clear();
	authLogoutListeners.clear();
	staffSwitchedListeners.clear();
	branchSwitchedListeners.clear();
	anyEventListeners.clear();
	seenEventIds.clear();
	totalSentCount = 0;
	totalReceivedCount = 0;
	lastReceivedEventIso = null;
	tabInstanceId = "";
	isStorageListenerAttached = false;
}
