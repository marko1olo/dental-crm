import {
	safeLocalStorageGetItem,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage";
import { isDentalSpecialty } from "../../clinicProfileUtils";
import {
	localSavedAtFresh,
	organizationScopedLocalStorageKey,
} from "../../localStorageHelpers";
import { sensitiveLocalDraftRetentionMs } from "../documentDraftHelpers";
import { isVisitNoteForm } from "./visitDraftGuards";
import type { VisitLocalDraft } from "./types";
import { logger } from "../../logger";

export function browserGeneratedId(prefix: string): string {
	return `${prefix}-${crypto.randomUUID()}`;
}

export function visitLocalDraftKey(
	visitId: string,
	organizationId: string | null | undefined = null,
): string {
	return organizationScopedLocalStorageKey(
		`dental-crm:visit-draft:${visitId}`,
		organizationId,
	);
}

export function loadVisitLocalDraft(
	visitId: string,
	organizationId: string | null | undefined = null,
): VisitLocalDraft | null {
	if (typeof window === "undefined") return null;
	try {
		const raw =
			safeLocalStorageGetItem(visitLocalDraftKey(visitId, organizationId)) ??
			(organizationId
				? safeLocalStorageGetItem(visitLocalDraftKey(visitId))
				: null);
		if (!raw) return null;
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object") return null;
		const version = Reflect.get(parsed, "version");
		const parsedVisitId = Reflect.get(parsed, "visitId");
		const savedAt = Reflect.get(parsed, "savedAt");
		const transcript = Reflect.get(parsed, "transcript");
		const selectedSpecialty = Reflect.get(parsed, "selectedSpecialty");
		const visitNoteForm = Reflect.get(parsed, "visitNoteForm");
		if (
			version !== 1 ||
			parsedVisitId !== visitId ||
			typeof savedAt !== "string" ||
			typeof transcript !== "string" ||
			!isDentalSpecialty(selectedSpecialty) ||
			!isVisitNoteForm(visitNoteForm)
		) {
			return null;
		}
		if (!localSavedAtFresh(savedAt, sensitiveLocalDraftRetentionMs)) {
			safeLocalStorageRemoveItem(visitLocalDraftKey(visitId, organizationId));
			if (organizationId)
				safeLocalStorageRemoveItem(visitLocalDraftKey(visitId));
			return null;
		}
		return {
			version: 1,
			visitId: parsedVisitId,
			savedAt,
			transcript,
			selectedSpecialty,
			visitNoteForm,
		};
	} catch (err: unknown) {
		logger.warn(`[VisitDraft] Failed to load local draft for visit ${visitId}:`, err);
		return null;
	}
}

export function saveVisitLocalDraft(
	draft: VisitLocalDraft,
	organizationId: string | null | undefined = null,
): void {
	if (typeof window === "undefined") return;
	const key = visitLocalDraftKey(draft.visitId, organizationId);
	safeLocalStorageSetItem(
		key,
		JSON.stringify(draft),
	);
	// Dual-storage resilience: asynchronous backup to IndexedDB
	try {
		void import("../../offlineMutationQueue").then(({ saveOfflineDraft }) => {
			void saveOfflineDraft(
				key,
				"RECORD_DIARY_DRAFT",
				draft.visitId,
				draft,
				organizationId || undefined,
			);
		}).catch((err: unknown) => {
			logger.warn("[VisitDraft] offline save failed", err);
		});
	} catch (err: unknown) {
		logger.warn("[VisitDraft] dynamic offline import unavailable", err);
	}
}
