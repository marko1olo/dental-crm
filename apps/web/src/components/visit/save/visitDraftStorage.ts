import type { VisitNoteForm } from "../../../AppHelpers";
import { logger } from "../../../utils/logger";
import { buildOrgScopedStorageKey } from "../../../lib/orgScope";
import {
	deleteVisitDraft,
	loadVisitDraftSync,
	saveVisitDraft,
} from "../../../services/offline/offlineStorage";

/**
 * Изолированный ключ локального хранилища для черновика визита (с orgId для 152-ФЗ).
 * Исключает коллизии между параллельными визитами и между клиниками на одном ПК.
 */
export function getIsolatedVisitDraftKey(visitId: string, organizationId?: string | null): string {
	const sanitized = (visitId || "anonymous").trim().replace(/[^a-zA-Z0-9_-]/g, "_");
	return buildOrgScopedStorageKey(`dente_visit_draft_${sanitized}`, organizationId);
}

export function loadIsolatedVisitDraft<T = VisitNoteForm>(
	visitId: string,
	organizationId?: string | null,
): T | null {
	if (!visitId || visitId === "no-active-visit") return null;
	try {
		const syncDraft = loadVisitDraftSync<T>(visitId, organizationId);
		if (syncDraft?.data && typeof syncDraft.data === "object") {
			return syncDraft.data as T;
		}
		if (typeof localStorage !== "undefined") {
			const raw = localStorage.getItem(getIsolatedVisitDraftKey(visitId, organizationId));
			if (raw) {
				const parsed = JSON.parse(raw);
				return (parsed?.data ?? parsed) as T;
			}
		}
	} catch (err) {
		logger.debug("[visitDraftStorage] Failed to load isolated visit draft", err);
	}
	return null;
}

export function saveIsolatedVisitDraft<T = VisitNoteForm>(
	visitId: string,
	data: T,
	organizationId?: string,
): void {
	if (!visitId || visitId === "no-active-visit") return;
	try {
		void saveVisitDraft(visitId, data, organizationId, { immediate: true });
		if (typeof localStorage !== "undefined") {
			localStorage.setItem(
				getIsolatedVisitDraftKey(visitId, organizationId),
				JSON.stringify({
					visitId,
					data,
					savedAt: new Date().toISOString(),
				}),
			);
		}
	} catch (err) {
		logger.warn("[visitDraftStorage] Failed to persist isolated visit draft", err);
	}
}

export function clearIsolatedVisitDraft(visitId: string, organizationId?: string | null): void {
	if (!visitId || visitId === "no-active-visit") return;
	try {
		void deleteVisitDraft(visitId, organizationId);
		if (typeof localStorage !== "undefined") {
			localStorage.removeItem(getIsolatedVisitDraftKey(visitId, organizationId));
		}
	} catch (err) {
		logger.debug("[visitDraftStorage] Failed to clear isolated visit draft", err);
	}
}

export function verifyZeroDraftCollision(visitIdA: string, visitIdB: string): boolean {
	const keyA = getIsolatedVisitDraftKey(visitIdA);
	const keyB = getIsolatedVisitDraftKey(visitIdB);
	return keyA !== keyB;
}
