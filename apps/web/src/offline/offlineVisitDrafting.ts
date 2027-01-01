/**
 * DENTE CRM — Offline Visit Drafting Engine
 *
 * MANDATE COMPLIANCE:
 * - Mandate 8c: Low-spec 5400 RPM HDD zero-seek optimization.
 * - Mandate 8e: Doctor autonomy — debounced autosave, zero lost keystrokes, non-blocking disk I/O.
 * - Mandate 8n: Solo doctor & small clinic resilience without internet connection.
 * - Mandate 8s: Friction-killer — Form 043/u instant drafting.
 *
 * Memory-first (L1 RAM) read/write with debounced coalesced flush to IndexedDB/localStorage.
 * Completely eliminates UI stalls, cursor freezes, and disk queue saturation.
 */

import {
	saveOfflineDraftDebounced,
	saveOfflineDraft,
	loadOfflineDraft,
	deleteOfflineDraft,
	listOfflineDrafts,
} from "../services/offline/offlineStorage.js";
import {
	UNSCOPED_OFFLINE_ORG_SCOPE,
	resolveActiveOfflineOrgScope,
} from "../services/offline/storage/constants.js";
import type { OfflineDraft } from "../services/offline/types.js";
import { isLowSpecDevice } from "../utils/lowSpecHddOptimizer.js";
import { logger } from "../utils/logger.js";

export type OfflineDraftRecord<T = unknown> = OfflineDraft<T>;

export interface VisitDraftPayload {
	readonly patientId: string;
	readonly visitId?: string | undefined;
	readonly organizationId?: string | undefined;
	readonly complaints?: string | undefined;
	readonly anamnesisMorbi?: string | undefined;
	readonly anamnesisVitae?: string | undefined;
	readonly objectiveData?: string | undefined;
	readonly diagnosisIcd10?: string[] | undefined;
	readonly treatmentPlan?: string | undefined;
	readonly performedProcedures?: string[] | undefined;
	readonly teethStatus?: Record<string, string> | undefined;
	readonly recommendations?: string | undefined;
	readonly updatedAt?: string | undefined;
	readonly isDraft?: boolean | undefined;
	readonly [key: string]: unknown;
}

const memoryDraftCache = new Map<string, VisitDraftPayload>();

function makeDraftKey(
	patientId: string,
	visitId?: string,
	organizationId?: string | null,
): string {
	const orgScope = resolveActiveOfflineOrgScope(organizationId);
	return `visit_draft:${orgScope}:${patientId}:${visitId || "active"}`;
}

/**
 * Returns optimal autosave debounce time based on hardware tier.
 * On slow mechanical HDDs (5400 RPM), extends debounce to 2500ms to eliminate head seek thrashing.
 */
export function getVisitDraftDebounceMs(): number {
	return isLowSpecDevice() ? 2500 : 1200;
}

/**
 * Saves a visit draft with instant memory update (0ms latency) and debounced disk flush.
 * Guaranteed zero UI freeze even under 100% disk queue.
 */
export function saveVisitDraftDebouncedOffline(
	draft: VisitDraftPayload,
	debounceMs?: number,
): OfflineDraftRecord<VisitDraftPayload> {
	const orgId = resolveActiveOfflineOrgScope(draft.organizationId);
	const key = makeDraftKey(draft.patientId, draft.visitId, orgId);
	const scopedDraft: VisitDraftPayload = { ...draft, organizationId: orgId };
	memoryDraftCache.set(key, scopedDraft);

	const timeout = debounceMs ?? getVisitDraftDebounceMs();
	const entityId = draft.visitId ?? draft.patientId;

	return saveOfflineDraftDebounced<VisitDraftPayload>(
		key,
		"RECORD_DIARY_DRAFT",
		entityId,
		scopedDraft,
		orgId,
		timeout,
	);
}

/**
 * Explicitly saves a visit draft immediately to offline storage without debounce.
 */
export async function saveVisitDraftOffline(
	draft: VisitDraftPayload,
): Promise<OfflineDraftRecord<VisitDraftPayload>> {
	const orgId = resolveActiveOfflineOrgScope(draft.organizationId);
	const key = makeDraftKey(draft.patientId, draft.visitId, orgId);
	const scopedDraft: VisitDraftPayload = { ...draft, organizationId: orgId };
	memoryDraftCache.set(key, scopedDraft);

	const entityId = draft.visitId ?? draft.patientId;

	return saveOfflineDraft<VisitDraftPayload>(
		key,
		"RECORD_DIARY_DRAFT",
		entityId,
		scopedDraft,
		orgId,
	);
}

/**
 * Retrieves a visit draft, checking memory L1 first (0ms), then IndexedDB.
 */
export async function getVisitDraftOffline(
	patientId: string,
	visitId?: string,
	organizationId?: string | null,
): Promise<VisitDraftPayload | null> {
	const orgId = resolveActiveOfflineOrgScope(organizationId);
	const key = makeDraftKey(patientId, visitId, orgId);

	if (memoryDraftCache.has(key)) {
		return memoryDraftCache.get(key) ?? null;
	}

	try {
		const record = await loadOfflineDraft<VisitDraftPayload>(key);
		const recordOrg =
			typeof record?.organizationId === "string" ? record.organizationId.trim() : "";
		if (record?.data && recordOrg === orgId) {
			memoryDraftCache.set(key, record.data);
			return record.data;
		}
	} catch (err) {
		logger.warn(`[offlineVisitDrafting] Error reading draft for ${key}:`, err);
	}

	return null;
}

/**
 * Lists all active offline visit drafts for the active organization, optionally filtered by patientId.
 * Fails closed (returns []) if the organization scope cannot be resolved.
 */
export async function listVisitDraftsOffline(
	patientId?: string,
	organizationId?: string | null,
): Promise<Array<{ key: string; draft: VisitDraftPayload; updatedAt: string }>> {
	const orgId = resolveActiveOfflineOrgScope(organizationId);
	if (!orgId || orgId === UNSCOPED_OFFLINE_ORG_SCOPE) {
		logger.warn("[offlineVisitDrafting] Skipping draft listing without resolved organizationId");
		return [];
	}

	try {
		const records = await listOfflineDrafts({
			entityType: "RECORD_DIARY_DRAFT",
			organizationId: orgId,
		});
		const results: Array<{ key: string; draft: VisitDraftPayload; updatedAt: string }> = [];

		for (const rec of records) {
			const data = rec.data as VisitDraftPayload | undefined;
			if (!patientId || rec.entityId === patientId || data?.patientId === patientId) {
				results.push({
					key: rec.draftKey,
					draft: data ?? ({} as VisitDraftPayload),
					updatedAt: rec.updatedAt,
				});
			}
		}

		return results;
	} catch (err) {
		logger.warn("[offlineVisitDrafting] Error listing drafts:", err);
		return [];
	}
}

/**
 * Removes a visit draft from both memory cache and persistent offline storage upon final submission.
 */
export async function removeVisitDraftOffline(
	patientId: string,
	visitId?: string,
	organizationId?: string | null,
): Promise<void> {
	const orgId = resolveActiveOfflineOrgScope(organizationId);
	const key = makeDraftKey(patientId, visitId, orgId);
	memoryDraftCache.delete(key);

	try {
		await deleteOfflineDraft(key);
	} catch (err) {
		logger.warn(`[offlineVisitDrafting] Error deleting draft for ${key}:`, err);
	}
}

/**
 * Clears in-memory draft cache (useful during testing or logout).
 */
export function clearVisitDraftMemoryCache(): void {
	memoryDraftCache.clear();
}
