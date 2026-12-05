/**
 * DENTE CRM — Attach Tooth and Visit Metadata to Imaging Study
 * Mandate 8b (<= 120 lines).
 */

import { useCallback } from "react";
import { z } from "zod";
import { showToast } from "../../components/GlobalToast";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
	useClinicDomainInvalidation,
	useClinicMutation,
} from "../../lib/query/index";
import { clientLogger } from "../../services/logging/clientLogger";
import type { ImagingStudy } from "./imagingViewTypes";
import { emitClinicEvent } from "../../lib/clinicEventBus";

const imagingStudyPatchSchema = z.object({ id: z.string() }).passthrough();

function isImagingStudyCandidate(val: unknown): val is ImagingStudy {
	return (
		typeof val === "object" &&
		val !== null &&
		"id" in val &&
		typeof val.id === "string"
	);
}

export function useImagingStudyMetadataAttach(
	selectedImagingStudy: ImagingStudy | null,
	auth: { denteClinicalMutationHeaders?: (headers?: Record<string, string>) => Record<string, string> } | null | undefined,
	props: { onStudyUpdated?: ((study: ImagingStudy) => void) | undefined; [key: string]: unknown },
	_appLogic: { loadDashboard?: () => Promise<unknown> | void; [key: string]: unknown } | null | undefined,
) {
	const activeOrgId = resolveActiveClinicQueryOrgId();
	const invalidateDomains = useClinicDomainInvalidation(activeOrgId);
	const patchStudyMutation = useClinicMutation<
		{ studyId: string; body: Record<string, unknown> },
		z.infer<typeof imagingStudyPatchSchema>
	>({
		endpoint: (input) => `/api/imaging/studies/${input.studyId}`,
		method: "PATCH",
		responseSchema: imagingStudyPatchSchema,
		invalidates: () => [clinicQueryKeys.imaging.all(activeOrgId), clinicQueryKeys.visit.all(activeOrgId)],
		offlinePolicy: "online_only_with_retry_toast",
		headers: auth?.denteClinicalMutationHeaders
			? auth.denteClinicalMutationHeaders({ "Content-Type": "application/json" })
			: { "Content-Type": "application/json" },
		buildBody: (input) => input.body,
	});

	const handleAttachTooth = useCallback(async (toothCode: string) => {
		if (!selectedImagingStudy?.id) return;
		props.onStudyUpdated?.({ ...selectedImagingStudy, toothCode: toothCode || null });
		try {
			const outcome = await patchStudyMutation.mutateAsync({
				studyId: selectedImagingStudy.id,
				body: { toothCode: toothCode || null },
			});
			if (outcome.status === "synced" && isImagingStudyCandidate(outcome.data)) {
				props.onStudyUpdated?.(outcome.data);
			}
			if (typeof window !== "undefined") {
				emitClinicEvent("odontogram:scan-bound", { studyId: selectedImagingStudy.id, toothCode: toothCode || null });
				emitClinicEvent("radiology:xray-updated");
			}
			void invalidateDomains(["imaging", "visit", "patients"]);
			showToast(toothCode ? `Снимок привязан к зубу ${toothCode}` : "Привязка к зубу снята", "success");
		} catch (err: unknown) {
			clientLogger.warn("[useImagingStudyMetadataAttach] Error attaching tooth", err, {
				module: "useImagingStudyMetadataAttach",
			});
			showToast("Не удалось обновить привязку к зубу", "error");
		}
	}, [selectedImagingStudy, props, patchStudyMutation, invalidateDomains]);

	const handleAttachVisit = useCallback(async (visitId: string) => {
		if (!selectedImagingStudy?.id) return;
		try {
			const outcome = await patchStudyMutation.mutateAsync({
				studyId: selectedImagingStudy.id,
				body: { visitId: visitId || null },
			});
			if (outcome.status === "synced" && isImagingStudyCandidate(outcome.data)) {
				props.onStudyUpdated?.(outcome.data);
			}
			void invalidateDomains(["imaging", "visit", "patients"]);
			showToast("Снимок привязан к текущему приёму", "success");
		} catch (err: unknown) {
			clientLogger.warn("[useImagingStudyMetadataAttach] Error attaching visit", err, {
				module: "useImagingStudyMetadataAttach",
			});
			showToast("Не удалось обновить привязку к визиту", "error");
		}
	}, [selectedImagingStudy?.id, props, patchStudyMutation, invalidateDomains]);

	return { handleAttachTooth, handleAttachVisit };
}
