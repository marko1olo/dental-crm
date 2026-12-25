import {
	patientSchema,
	type Dashboard,
	type Patient,
} from "@dental/shared";
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { PatientAdministrativeProfileDraft } from "../../../../AppConstants";
import {
	buildPatientAdministrativeProfilePayload,
	emptyPatientAdministrativeProfileDraft,
	operatorWorkflowFailureMessage,
	patientAdministrativeProfileDraftFromPatient,
	patientAdministrativeProfileDraftIssue,
	patientAdministrativeProfileDraftSignature,
	patientAdministrativeProfileTimeWarning,
} from "../../../../AppHelpers";
import { showToast } from "../../../../components/GlobalToast";
import { shouldResetPatientDraftState } from "../../../../components/patients/patientDraftResetDecision.js";
import { getErrorStatus } from "../../../../lib/apiResponseHandler";
import { actionFailureToast } from "../../../../lib/panelStateText";
import {
	Conflict409Error,
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
	useClinicDomainInvalidation,
	useClinicMutation,
} from "../../../../lib/query/index";
import { updatePatientAdministrativeProfileRawRequest } from "../../../../services/patientsApi";
import { usePatientStore } from "../../../../store/patientStore";
import type { PatientMutationAuthContext } from "../patientLogicTypes";

export interface UsePatientAdministrativeSaveProps {
	dashboard: Dashboard | null | undefined;
	setDashboard: React.Dispatch<React.SetStateAction<Dashboard | null>>;
	setError: (error: string | null) => void;
	auth: PatientMutationAuthContext;
	selectedPatient: Patient | null;
	savedByThisScreenUpdatedAtRef: React.MutableRefObject<string | null>;
}

/**
 * Хук фонового сохранения административного профиля пациента
 * (паспортные данные, полис ОМС/ДМС, СНИЛС, адрес регистрации, предпочтительное время).
 * Убран в фоновый бэкофис без навязывания врачу у кресла (Мандат 8e, Мандат 8n).
 */
export function usePatientAdministrativeSave({
	dashboard: _dashboard,
	setDashboard,
	setError,
	auth,
	selectedPatient,
	savedByThisScreenUpdatedAtRef,
}: UsePatientAdministrativeSaveProps) {
	const patientAdministrativeProfileDraft = usePatientStore(
		(s) => s.patientAdministrativeProfileDraft,
	);
	const setPatientAdministrativeProfileDraft = usePatientStore(
		(s) => s.setPatientAdministrativeProfileDraft,
	);
	const patientAdministrativeProfileSaveState = usePatientStore(
		(s) => s.patientAdministrativeProfileSaveState,
	);
	const setPatientAdministrativeProfileSaveState = usePatientStore(
		(s) => s.setPatientAdministrativeProfileSaveState,
	);
	const patientAdministrativeProfileDirty = usePatientStore(
		(s) => s.patientAdministrativeProfileDirty,
	);
	const setPatientAdministrativeProfileDirty = usePatientStore(
		(s) => s.setPatientAdministrativeProfileDirty,
	);

	const patientAdministrativeProfileDraftRef =
		useRef<PatientAdministrativeProfileDraft>(
			emptyPatientAdministrativeProfileDraft(),
		);
	const activeOrgId = resolveActiveClinicQueryOrgId();
	const invalidateDomains = useClinicDomainInvalidation(activeOrgId);
	const updateAdminProfileMutation = useClinicMutation<
		{
			patientId: string;
			payload: ReturnType<typeof buildPatientAdministrativeProfilePayload>;
			expectedUpdatedAt?: string | undefined;
		},
		Patient
	>({
		requestFn: ({ input, headers, idempotencyKey, signal }) =>
			updatePatientAdministrativeProfileRawRequest(
				input.patientId,
				{
					...input.payload,
					...(input.expectedUpdatedAt ? { expectedUpdatedAt: input.expectedUpdatedAt } : {}),
				},
				{ headers, idempotencyKey, signal },
			),
		method: "PUT",
		responseSchema: patientSchema,
		invalidates: () => [clinicQueryKeys.patients.all(activeOrgId)],
		offlinePolicy: "online_only_with_retry_toast",
		errorTitle: "Данные пациента не сохранены",
		headers: auth.denteClinicalMutationHeaders({
			"Content-Type": "application/json",
		}),
		buildBody: (input) => ({
			...input.payload,
			...(input.expectedUpdatedAt ? { expectedUpdatedAt: input.expectedUpdatedAt } : {}),
		}),
	});
	const updateAdminProfileMutateAsync = updateAdminProfileMutation.mutateAsync;

	const patientAdministrativeProfileValidationMessage = useMemo(
		() =>
			patientAdministrativeProfileDraftIssue(patientAdministrativeProfileDraft),
		[patientAdministrativeProfileDraft],
	);

	const savePatientAdministrativeProfile = useCallback(async () => {
		if (patientAdministrativeProfileSaveState === "saving") {
			setError("Дождитесь завершения сохранения реквизитов пациента.");
			return false;
		}
		if (!selectedPatient) {
			setError("Выберите пациента перед сохранением реквизитов.");
			return false;
		}
		if (!patientAdministrativeProfileDirty) return true;
		const timeWarning = patientAdministrativeProfileTimeWarning(
			patientAdministrativeProfileDraft,
		);
		if (timeWarning) {
			showToast(
				`Удобное время приема скорректировано: ${timeWarning} Остальные реквизиты пациента сохранены.`,
				"info",
			);
		}
		if (patientAdministrativeProfileValidationMessage) {
			showToast(patientAdministrativeProfileValidationMessage, "warning");
		}
		const expectedSignature = patientAdministrativeProfileDraftSignature(
			patientAdministrativeProfileDraft,
		);
		setPatientAdministrativeProfileSaveState("saving");
		try {
			const outcome = await updateAdminProfileMutateAsync({
				patientId: selectedPatient.id,
				payload: buildPatientAdministrativeProfilePayload(
					patientAdministrativeProfileDraft,
				),
				...(selectedPatient.updatedAt ? { expectedUpdatedAt: selectedPatient.updatedAt } : {}),
			});
			if (outcome.status !== "synced") {
				setPatientAdministrativeProfileSaveState("idle");
				return false;
			}
			const savedPatient = outcome.data;
			setDashboard((current) =>
				current
					? {
							...current,
							patients: current.patients.map((patient) =>
								patient.id === savedPatient.id ? savedPatient : patient,
							),
						}
					: current,
			);
			const latestDraft = patientAdministrativeProfileDraftRef.current;
			const latestMatchesSaved =
				patientAdministrativeProfileDraftSignature(latestDraft) ===
				expectedSignature;
			if (latestMatchesSaved) {
				setPatientAdministrativeProfileDraft(
					patientAdministrativeProfileDraftFromPatient(savedPatient),
				);
				setPatientAdministrativeProfileDirty(false);
			}
			savedByThisScreenUpdatedAtRef.current = savedPatient.updatedAt ?? null;
			setPatientAdministrativeProfileSaveState(
				latestMatchesSaved ? "saved" : "idle",
			);
			setError(null);
			return true;
		} catch (saveError) {
			if (saveError instanceof Conflict409Error) {
				const parsedServerPatient = patientSchema.safeParse(saveError.serverEntity);
				if (parsedServerPatient.success) {
					setDashboard((current) =>
						current
							? {
									...current,
									patients: current.patients.map((patient) =>
										patient.id === parsedServerPatient.data.id
											? parsedServerPatient.data
											: patient,
									),
								}
							: current,
					);
				}
				void invalidateDomains(["patients"]);
				showToast(
					"Реквизиты пациента обновлены на другом устройстве. Загружена актуальная версия.",
					"warning",
				);
				setPatientAdministrativeProfileSaveState("error");
				setError(saveError.message);
				return false;
			}
			showToast(
				actionFailureToast(
					"Данные пациента не сохранены",
					getErrorStatus(saveError),
				),
				"error",
			);
			setPatientAdministrativeProfileSaveState("error");
			setError(
				operatorWorkflowFailureMessage(
					"Данные пациента не сохранены",
					saveError,
				),
			);
			return false;
		}
	}, [
		patientAdministrativeProfileSaveState,
		setError,
		selectedPatient,
		patientAdministrativeProfileDirty,
		patientAdministrativeProfileValidationMessage,
		patientAdministrativeProfileDraft,
		updateAdminProfileMutateAsync,
		invalidateDomains,
		setPatientAdministrativeProfileSaveState,
		setDashboard,
		setPatientAdministrativeProfileDraft,
		setPatientAdministrativeProfileDirty,
		savedByThisScreenUpdatedAtRef,
	]);

	useEffect(() => {
		if (
			!shouldResetPatientDraftState({
				incomingUpdatedAt: selectedPatient?.updatedAt,
				savedByThisScreenUpdatedAt: savedByThisScreenUpdatedAtRef.current,
			})
		) {
			return;
		}
		setPatientAdministrativeProfileDraft(
			patientAdministrativeProfileDraftFromPatient(selectedPatient),
		);
		setPatientAdministrativeProfileSaveState("idle");
		setPatientAdministrativeProfileDirty(false);
	}, [
		selectedPatient?.id,
		selectedPatient?.updatedAt,
		selectedPatient,
		setPatientAdministrativeProfileDirty,
		setPatientAdministrativeProfileSaveState,
		setPatientAdministrativeProfileDraft,
		savedByThisScreenUpdatedAtRef,
	]);

	const pendingProfileSaveRef = useRef(false);

	useEffect(() => {
		if (
			!selectedPatient ||
			!patientAdministrativeProfileDirty ||
			patientAdministrativeProfileSaveState === "saving" ||
			patientAdministrativeProfileValidationMessage
		) {
			return undefined;
		}
		const saveTimer = window.setTimeout(() => {
			pendingProfileSaveRef.current = false;
			void savePatientAdministrativeProfile();
		}, 1400);
		pendingProfileSaveRef.current = true;
		return () => {
			window.clearTimeout(saveTimer);
			if (pendingProfileSaveRef.current) {
				pendingProfileSaveRef.current = false;
				void savePatientAdministrativeProfile();
			}
		};
	}, [
		selectedPatient?.id,
		patientAdministrativeProfileDirty,
		patientAdministrativeProfileSaveState,
		patientAdministrativeProfileValidationMessage,
		selectedPatient,
		savePatientAdministrativeProfile,
	]);

	function updatePatientAdministrativeProfileDraft<
		K extends keyof PatientAdministrativeProfileDraft,
	>(key: K, value: PatientAdministrativeProfileDraft[K]) {
		setPatientAdministrativeProfileDraft((current) => ({
			...current,
			[key]: value,
		}));
		setPatientAdministrativeProfileDirty(true);
		setPatientAdministrativeProfileSaveState("idle");
	}

	return {
		patientAdministrativeProfileDraftRef,
		patientAdministrativeProfileValidationMessage,
		updatePatientAdministrativeProfileDraft,
		savePatientAdministrativeProfile,
	};
}
