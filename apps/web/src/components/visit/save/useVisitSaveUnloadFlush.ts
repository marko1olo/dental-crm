import { useEffect, type MutableRefObject } from "react";
import { generateUuidV7, type DentalSpecialty } from "@dental/shared";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import type { VisitNoteForm } from "../../../AppHelpers";
import { queuePendingVisitSave, visitNoteDraftFromForm } from "../../../AppHelpers";
import { flushPendingStorageWrites } from "../../../lib/safeLocalStorage";
import {
	flushPendingOfflineDrafts,
	saveVisitDraft,
} from "../../../services/offline/offlineStorage";
import { clientLogger } from "../../../services/logging/clientLogger";
import { isPersistableVisitId } from "../../../hooks/domains/visit/useVisitAutosave";

interface UseVisitSaveUnloadFlushParams {
	isMountedRef: MutableRefObject<boolean>;
	debounceTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>;
	currentFormRef: MutableRefObject<VisitNoteForm>;
	currentTranscriptRef: MutableRefObject<string>;
	visitId?: string | null | undefined;
	patientId?: string | null | undefined;
	organizationId?: string | null | undefined;
	activeVisitId?: string | null | undefined;
	activeVisitPatientId?: string | null | undefined;
	activeVisitOrgId?: string | null | undefined;
	activeVisitRevision?: number | null | undefined;
	activeVisitStatus?: string | null | undefined;
	selectedSpecialty?: DentalSpecialty | string | null | undefined;
	executeSave: (opts?: { silent?: boolean; force?: boolean }) => Promise<{ success: boolean; error?: string }>;
}

export const MAX_KEEPALIVE_PAYLOAD_BYTES = 60 * 1024;

export async function flushVisitDraftKeepaliveOnExit(params: {
	readonly visitId: string;
	readonly patientId: string;
	readonly idempotencyKey?: string | undefined;
	readonly selectedSpecialty?: DentalSpecialty | string | null | undefined;
	readonly transcript: string;
	readonly draftPayload: ReturnType<typeof visitNoteDraftFromForm>;
	readonly baseRevision: number | null;
}): Promise<boolean> {
	if (typeof fetch !== "function") return false;
	const unloadPayload = JSON.stringify({
		patientId: params.patientId,
		selectedSpecialty: params.selectedSpecialty,
		transcript: params.transcript,
		draft: params.draftPayload,
		baseRevision: params.baseRevision,
		clientDraftId: `visit-draft-${params.visitId}`,
		clientSavedAt: new Date().toISOString(),
	});
	const payloadBytes = new TextEncoder().encode(unloadPayload).byteLength;
	if (payloadBytes > MAX_KEEPALIVE_PAYLOAD_BYTES) {
		clientLogger.warn("[useVisitSaveUnloadFlush] Skipping keepalive fetch (>60 KiB); queued in local offline storage for retry", {
			visitId: params.visitId,
			payloadBytes,
			limitBytes: MAX_KEEPALIVE_PAYLOAD_BYTES,
		});
		return false;
	}
	try {
		const res = await fetch(`/api/visits/${params.visitId}/draft/autosave`, {
			method: "PUT",
			keepalive: true,
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": params.idempotencyKey || generateUuidV7(),
			}),
			body: unloadPayload,
		});
		if (!res.ok) {
			clientLogger.warn("[useVisitSaveUnloadFlush] keepalive autosave returned non-OK", {
				status: res.status,
				visitId: params.visitId,
			});
			return false;
		}
		return true;
	} catch (err) {
		clientLogger.warn("[useVisitSaveUnloadFlush] keepalive autosave failed on unload", err);
		return false;
	}
}

export function useVisitSaveUnloadFlush(params: UseVisitSaveUnloadFlushParams): void {
	const {
		isMountedRef, debounceTimerRef, currentFormRef, currentTranscriptRef,
		visitId, patientId, organizationId, activeVisitId, activeVisitPatientId,
		activeVisitOrgId, activeVisitRevision, activeVisitStatus, selectedSpecialty, executeSave,
	} = params;

	useEffect(() => {
		isMountedRef.current = true;

		const flushOnExit = () => {
			if (debounceTimerRef.current) {
				clearTimeout(debounceTimerRef.current);
				debounceTimerRef.current = null;
			}

			flushPendingStorageWrites();
			void flushPendingOfflineDrafts();

			const form = currentFormRef.current;
			const effVisitId = visitId || activeVisitId;
			const effPatientId = patientId || activeVisitPatientId;
			const effOrgId = (organizationId || activeVisitOrgId) ?? undefined;

			if (form && effVisitId && effVisitId !== "no-active-visit") {
				const draftPayload = visitNoteDraftFromForm(form, [
					"Автосохранение врача solo при закрытии вкладки. Дневник зафиксирован.",
				]);
				void saveVisitDraft(effVisitId, draftPayload, effOrgId, { immediate: true });
				const unloadMutationId = generateUuidV7();
				void queuePendingVisitSave(
					{
						visitId: effVisitId,
						clientMutationId: unloadMutationId,
						baseRevision: activeVisitRevision ?? null,
						draft: draftPayload,
						doctorSummary: null,
						transcript: currentTranscriptRef.current,
						selectedSpecialty: (selectedSpecialty as DentalSpecialty) || "universal",
					},
					effOrgId,
				);

				const canFlushServerDraft =
					isPersistableVisitId(effVisitId) &&
					isPersistableVisitId(effPatientId) &&
					!(activeVisitId === effVisitId && (activeVisitStatus === "signed" || activeVisitStatus === "voided"));
				if (canFlushServerDraft && effPatientId) {
					void flushVisitDraftKeepaliveOnExit({
						visitId: effVisitId,
						patientId: effPatientId,
						idempotencyKey: unloadMutationId,
						selectedSpecialty,
						transcript: currentTranscriptRef.current,
						draftPayload,
						baseRevision: activeVisitRevision ?? null,
					});
				}
			}

			void executeSave({ silent: true, force: true });
		};

		const handleVisibilityChange = () => {
			if (document.visibilityState === "hidden") flushOnExit();
		};

		document.addEventListener("visibilitychange", handleVisibilityChange);
		window.addEventListener("beforeunload", flushOnExit);
		window.addEventListener("pagehide", flushOnExit);

		return () => {
			isMountedRef.current = false;
			document.removeEventListener("visibilitychange", handleVisibilityChange);
			window.removeEventListener("beforeunload", flushOnExit);
			window.removeEventListener("pagehide", flushOnExit);
			if (debounceTimerRef.current) {
				clearTimeout(debounceTimerRef.current);
				debounceTimerRef.current = null;
			}
		};
	}, [executeSave, visitId, activeVisitId, patientId, activeVisitPatientId, organizationId, activeVisitOrgId, activeVisitRevision, activeVisitStatus, selectedSpecialty, isMountedRef, debounceTimerRef, currentFormRef, currentTranscriptRef]);
}
