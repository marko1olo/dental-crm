import { useMutation } from "@tanstack/react-query";
import {
	type Dashboard,
	type DocumentKind,
	type GeneratedDocument,
	type Patient,
	type StaffMember,
} from "@dental/shared";
import { patientName, requestFailureMessage } from "../../../AppHelpers";
import { showToast } from "../../../components/GlobalToast";
import {
	documentPayloadForKind,
	withDocumentCreationTimestamps,
} from "../../../documentLogic";
import { validateDocumentPayloadForKind } from "../../../documentValidators";
import type { useAuthLogic } from "../../../hooks/domains/useAuthLogic";
import { getErrorStatus } from "../../../lib/apiResponseHandler";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
	useClinicDomainInvalidation,
	useSafeClinicQueryClient,
} from "../../../lib/query/index";
import { createClinicDocument } from "../../../services/documentsApi";
import type { DocumentState } from "../../../store/documentStore";
import { actionFailureToast } from "../../../lib/panelStateText";
import { type DocumentPackageId } from "../../../utils/documentPackages";
import { documentLabels } from "../../../workspaceUiLabels";

export interface UseDocumentCreationProps {
	dashboard: Dashboard | null;
	auth: ReturnType<typeof useAuthLogic>;
	activeDoctor: StaffMember | null;
	documentPatient: Patient | null;
	documentPatientMatchesActiveVisit: boolean;
	documentState: DocumentState;
	documentCreateSavingKind: DocumentKind | null;
	setDocumentCreateSavingKind: (kind: DocumentKind | null) => void;
	setError: (err: string | null) => void;
	loadDashboard: (options?: { adminSecret?: string }) => Promise<void>;
}

export function useDocumentCreation({
	dashboard,
	auth,
	activeDoctor,
	documentPatient,
	documentPatientMatchesActiveVisit,
	documentState,
	documentCreateSavingKind,
	setDocumentCreateSavingKind,
	setError,
}: UseDocumentCreationProps) {
	const activeOrgId = resolveActiveClinicQueryOrgId();
	const invalidateDomains = useClinicDomainInvalidation(activeOrgId);
	const queryClient = useSafeClinicQueryClient();
	const createDocumentMutation = useMutation<
		GeneratedDocument,
		Error,
		{
			patientId: string;
			kind: DocumentKind;
			payload: Record<string, unknown>;
			visitId: string | null;
		}
	>({
		mutationFn: async (input) =>
			createClinicDocument(input, {
				headers: auth.denteClinicalMutationHeaders({ "Content-Type": "application/json" }),
			}),
		onSuccess: async () => {
			await Promise.all([
				queryClient.invalidateQueries({ queryKey: clinicQueryKeys.documents.all(activeOrgId) }),
				queryClient.invalidateQueries({ queryKey: clinicQueryKeys.patients.all(activeOrgId) }),
			]);
		},
	}, queryClient);
	function applyQuickDocumentPackage(packageId: DocumentPackageId) {
		const patientNameStr =
			dashboard && documentPatient
				? patientName(dashboard.patients, documentPatient.id)
				: "";
		documentState.applyDocumentPackage(packageId, {
			doctorFullName: activeDoctor?.fullName || "",
			patientFullName: patientNameStr,
			taxYear: documentState.taxDocumentYear,
		});
	}

	async function createDocument(
		kindOrInput:
			| DocumentKind
			| { kind: DocumentKind; payload?: Record<string, unknown> | null | undefined; visitId?: string | null | undefined },
	): Promise<GeneratedDocument | null> {
		if (!documentPatient) {
			const msg = "Выберите пациента для создания документа.";
			setError(msg);
			showToast(msg, "error");
			return null;
		}

		const kind: DocumentKind =
			typeof kindOrInput === "string" ? kindOrInput : kindOrInput.kind;

		if (documentCreateSavingKind) {
			setError("Дождитесь завершения создания текущего документа.");
			return null;
		}

		setDocumentCreateSavingKind(kind);
		try {
			// Подставляем временные метки создания документа
			const preparedState = withDocumentCreationTimestamps(documentState);

			let payload =
				typeof kindOrInput === "object" && kindOrInput.payload
					? kindOrInput.payload
					: null;
			if (!payload) {
				payload = documentPayloadForKind(kind, preparedState);
			}

			// Валидация специфичных полей документа
			const validation = validateDocumentPayloadForKind(kind, preparedState);
			if (!validation.valid) {
				const errorMsg =
					validation.error || "Ошибка заполнения обязательных полей документа.";
				setError(errorMsg);
				showToast(errorMsg, "error");
				return null;
			}

			const visitId =
				typeof kindOrInput === "object" && kindOrInput.visitId !== undefined
					? kindOrInput.visitId
					: documentPatientMatchesActiveVisit
						? dashboard?.activeVisit?.id ?? null
						: null;

			const finalPayload: Record<string, unknown> = payload ?? {};
			const created = await createDocumentMutation.mutateAsync({
				patientId: documentPatient.id,
				kind,
				payload: finalPayload,
				visitId,
			});
			showToast(
				`Документ «${documentLabels[kind] || kind}» успешно создан`,
				"success",
			);
			setError(null);

			try {
				await invalidateDomains(["documents", "patients"]);
			} catch (reloadErr) {
				showToast(
					actionFailureToast(
						"Документ создан, но список не обновился",
						getErrorStatus(reloadErr),
					),
					"error",
				);
			}

			return created;
		} catch (error) {
			const errorMsg = requestFailureMessage(
				"Не удалось создать документ",
				error,
			);
			showToast(errorMsg, "error");
			setError(errorMsg);
			return null;
		} finally {
			setDocumentCreateSavingKind(null);
		}
	}

	return {
		applyQuickDocumentPackage,
		createDocument,
	};
}
