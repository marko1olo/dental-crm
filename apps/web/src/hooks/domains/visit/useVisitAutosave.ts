import { z } from "zod";
import type { VisitDraftAutosaveResponse } from "@dental/shared";
import { useCallback } from "react";
import {
	operatorWorkflowFailureMessage,
	responseErrorMessage,
	visitNoteDraftFromForm,
} from "../../../AppHelpers";
import { showToast } from "../../../components/GlobalToast";
import { getErrorStatus } from "../../../lib/apiResponseHandler";
import { actionFailureToast } from "../../../lib/panelStateText";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
	useClinicMutation,
} from "../../../lib/query/index";
import { autosaveVisitDraftRawApi } from "../../../services/visitApi";
import { fetchWithHandling } from "../../../utils/networkUtils";
import { visitDraftSignature } from "./helpers";
import type { UseVisitAutosaveParams, UseVisitAutosaveReturn } from "./types";
import { NIL_VISIT_UUID } from "../patientLogicModules/patientLogicTypes";

export { NIL_VISIT_UUID };

const VISIT_UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isPersistableVisitId(
	visitId: string | null | undefined,
): visitId is string {
	if (typeof visitId !== "string") return false;
	const trimmed = visitId.trim();
	return (
		VISIT_UUID_RE.test(trimmed) &&
		trimmed.toLowerCase() !== NIL_VISIT_UUID
	);
}

const visitDraftAutosaveResponseSchema = z
	.object({
		serverDraft: z
			.object({
				serverSavedAt: z.string().nullable().optional(),
			})
			.passthrough()
			.nullable()
			.optional(),
	})
	.passthrough();

export function useVisitAutosave({
	auth,
	setError,
	dashboard,
	isOnline,
	transcript,
	selectedSpecialty,
	visitNoteForm,
	hasVisitNoteFormText,
	lastServerDraftSignatureRef,
	setServerDraftSyncState,
	setLastServerDraftSavedAt,
}: UseVisitAutosaveParams): UseVisitAutosaveReturn {
	const activeOrgId = resolveActiveClinicQueryOrgId();
	const saveDraftMutation = useClinicMutation<
		{ visitId: string; body: Record<string, unknown> },
		z.infer<typeof visitDraftAutosaveResponseSchema>
	>({
		requestFn: ({ input, headers, idempotencyKey, signal }) =>
			autosaveVisitDraftRawApi(input.visitId, input.body, {
				headers,
				idempotencyKey,
				signal,
			}),
		method: "PUT",
		responseSchema: visitDraftAutosaveResponseSchema,
		invalidates: () => [clinicQueryKeys.visit.all(activeOrgId)],
		offlinePolicy: "online_only_with_retry_toast",
		headers: auth.denteClinicalMutationHeaders({ "Content-Type": "application/json" }),
		buildBody: (input) => input.body,
	});

	const loadServerVisitDraft = useCallback(
		async (
			visitId: string | null | undefined,
		): Promise<VisitDraftAutosaveResponse> => {
			if (!isPersistableVisitId(visitId)) return { serverDraft: null };
			const normalizedVisitId = visitId.trim();
			const activeVisit = dashboard?.activeVisit;
			if (
				activeVisit?.id === normalizedVisitId &&
				(activeVisit.status === "signed" || activeVisit.status === "voided")
			) {
				return { serverDraft: null };
			}
			const response = await fetchWithHandling(
				`/api/visits/${normalizedVisitId}/draft/autosave`,
				{
					cache: "no-store",
					headers: auth.denteClinicalReadHeaders(),
				},
			);
			if (!response.ok)
				throw new Error(
					await responseErrorMessage(
						response,
						"Серверный черновик не загружен",
					),
				);
			return (await response.json()) as VisitDraftAutosaveResponse;
		},
		[auth.denteClinicalReadHeaders, dashboard?.activeVisit],
	);

	const syncVisitDraftAutosave = useCallback(
		async (clientSavedAt: string, options: { silent?: boolean } = {}) => {
			const activeVisit = dashboard?.activeVisit;
			const activeVisitId = activeVisit?.id;
			if (
				!isPersistableVisitId(activeVisitId) ||
				activeVisit?.status === "signed" ||
				activeVisit?.status === "voided"
			) {
				return;
			}
			const normalizedVisitId = activeVisitId.trim();
			const signature = visitDraftSignature(
				transcript,
				selectedSpecialty,
				visitNoteForm,
			);
			if (lastServerDraftSignatureRef.current === signature) return;
			if (!transcript.trim() && !hasVisitNoteFormText) return;

			if (!isOnline) {
				setServerDraftSyncState("queued");
				return;
			}

			setServerDraftSyncState("saving");
			try {
				const outcome = await saveDraftMutation.mutateAsync({
					visitId: normalizedVisitId,
					body: {
						patientId: dashboard?.activeVisit?.patientId,
						selectedSpecialty,
						transcript,
						draft: visitNoteDraftFromForm(visitNoteForm, [
							"Серверный снимок автосохранения. Перед принятием черновика ЭМК врач все равно проверяет текст.",
						]),
						baseRevision: dashboard?.activeVisit?.revision ?? null,
						clientDraftId: `visit-draft-${normalizedVisitId}`,
						clientSavedAt,
					},
				});
				const result = outcome.status === "synced" ? outcome.data : null;
				lastServerDraftSignatureRef.current = signature;
				setLastServerDraftSavedAt(
					result?.serverDraft?.serverSavedAt ?? clientSavedAt,
				);
				setServerDraftSyncState("saved");
			} catch (syncError) {
				if (!options.silent) {
					showToast(
						actionFailureToast(
							"Серверный черновик не сохранен",
							getErrorStatus(syncError),
						),
						"error",
					);
					setError(
						operatorWorkflowFailureMessage(
							"Серверный черновик не сохранен",
							syncError,
						),
					);
				}
				setServerDraftSyncState("error");
			}
		},
		[
			dashboard?.activeVisit?.patientId,
			transcript,
			dashboard?.activeVisit?.id,
			setError,
			visitNoteForm,
			setServerDraftSyncState,
			hasVisitNoteFormText,
			dashboard?.activeVisit?.revision,
			selectedSpecialty,
			saveDraftMutation,
			setLastServerDraftSavedAt,
			isOnline,
			lastServerDraftSignatureRef,
		],
	);

	return {
		visitDraftSignature,
		loadServerVisitDraft,
		syncVisitDraftAutosave,
	};
}
