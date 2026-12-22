import {
	generateUuidV7,
	patientSchema,
	type Dashboard,
	type Patient,
} from "@dental/shared";
import { useEffect, useRef } from "react";
import type { PatientCoreDraft } from "../../../../AppConstants";
import {
	buildPatientAdministrativeProfilePayload,
	buildPatientCorePayload,
	emptyPatientCoreDraft,
	nullablePatientDraftValue,
	operatorWorkflowFailureMessage,
	patientAdministrativeProfileDraftFromPatient,
	patientCoreDraftFromPatient,
	patientCoreDraftSignature,
	responseErrorMessage,
} from "../../../../AppHelpers";
import { showToast } from "../../../../components/GlobalToast";
import { shouldResetPatientDraftState } from "../../../../components/patients/patientDraftResetDecision.js";
import {
	getErrorStatus,
	isPlainRecord,
	parseJsonEnvelope,
	readApiErrorPayload,
} from "../../../../lib/apiResponseHandler";
import { actionFailureToast } from "../../../../lib/panelStateText";
import {
	Conflict409Error,
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
	useClinicMutation,
	useClinicDomainInvalidation,
} from "../../../../lib/query/index";
import { usePatientStore } from "../../../../store/patientStore";
import {
	createPatientRecord,
	PatientConflictError as PatientsApiConflictError,
} from "../../../../services/patientsApi";
import { fetchWithHandling } from "../../../../utils/networkUtils";
import type { PatientMutationAuthContext } from "../patientLogicTypes";

class PatientConflictError extends Error {
	public readonly status: number;
	public readonly duplicateData: unknown;

	constructor(message: string, status: number, duplicateData: unknown) {
		super(message);
		this.name = "PatientConflictError";
		this.status = status;
		this.duplicateData = duplicateData;
	}
}

function isDuplicatePatientError(
	err: unknown,
): err is { status?: number; duplicateData?: unknown } {
	if (err instanceof PatientConflictError) return true;
	if (!isPlainRecord(err)) return false;
	return err.status === 409 || Boolean(err.duplicateData);
}

export interface UsePatientCoreSaveProps {
	dashboard: Dashboard | null | undefined;
	setDashboard: React.Dispatch<React.SetStateAction<Dashboard | null>>;
	setError: (error: string | null) => void;
	auth: PatientMutationAuthContext;
	selectedPatient: Patient | null;
	setSelectedPatientId: (id: string | null) => void;
	setQuery: (query: string) => void;
	savedByThisScreenUpdatedAtRef: React.MutableRefObject<string | null>;
}

/**
 * Хук сохранения базовой карточки пациента (ФИО, телефон, дата рождения, заметки).
 * Реализует Мандат 8e: 1-кликовая автономия врача без блокировок кнопки «Сохранить»
 * из-за отсутствия необязательных полей.
 */
export function usePatientCoreSave({
	dashboard: _dashboard,
	setDashboard,
	setError,
	auth,
	selectedPatient,
	setSelectedPatientId,
	setQuery,
	savedByThisScreenUpdatedAtRef,
}: UsePatientCoreSaveProps) {
	const patientCoreDraft = usePatientStore((s) => s.patientCoreDraft);
	const setPatientCoreDraft = usePatientStore((s) => s.setPatientCoreDraft);
	const patientCoreSaveState = usePatientStore((s) => s.patientCoreSaveState);
	const setPatientCoreSaveState = usePatientStore((s) => s.setPatientCoreSaveState);
	const patientCoreDirty = usePatientStore((s) => s.patientCoreDirty);
	const setPatientCoreDirty = usePatientStore((s) => s.setPatientCoreDirty);

	const setNewPatientName = usePatientStore((s) => s.setNewPatientName);
	const setNewPatientPhone = usePatientStore((s) => s.setNewPatientPhone);
	const setNewPatientBirthDate = usePatientStore((s) => s.setNewPatientBirthDate);
	const setIsPatientCreating = usePatientStore((s) => s.setIsPatientCreating);

	const patientCoreDraftRef = useRef<PatientCoreDraft>(emptyPatientCoreDraft());
	const activeOrgId = resolveActiveClinicQueryOrgId();
	const invalidateDomains = useClinicDomainInvalidation(activeOrgId);
	const updatePatientCoreMutation = useClinicMutation<
		{
			patientId: string;
			payload: ReturnType<typeof buildPatientCorePayload>;
			expectedUpdatedAt?: string | undefined;
		},
		Patient
	>({
		endpoint: (input) => `/api/patients/${input.patientId}`,
		method: "PUT",
		responseSchema: patientSchema,
		invalidates: () => [clinicQueryKeys.patients.all(activeOrgId)],
		offlinePolicy: "online_only_with_retry_toast",
		errorTitle: "Карточка пациента не сохранена",
		headers: auth.denteClinicalMutationHeaders({
			"Content-Type": "application/json",
		}),
		buildBody: (input) => ({
			...input.payload,
			...(input.expectedUpdatedAt ? { expectedUpdatedAt: input.expectedUpdatedAt } : {}),
		}),
	});

	useEffect(() => {
		if (
			!shouldResetPatientDraftState({
				incomingUpdatedAt: selectedPatient?.updatedAt,
				savedByThisScreenUpdatedAt: savedByThisScreenUpdatedAtRef.current,
			})
		) {
			return;
		}
		setPatientCoreDraft(patientCoreDraftFromPatient(selectedPatient));
		setPatientCoreSaveState("idle");
		setPatientCoreDirty(false);
	}, [
		selectedPatient?.id,
		selectedPatient?.updatedAt,
		setPatientCoreSaveState,
		setPatientCoreDirty,
		setPatientCoreDraft,
		selectedPatient,
		savedByThisScreenUpdatedAtRef,
	]);

	useEffect(() => {
		patientCoreDraftRef.current = patientCoreDraft;
	}, [patientCoreDraft]);

	function updatePatientCoreDraft<K extends keyof PatientCoreDraft>(
		key: K,
		value: PatientCoreDraft[K],
	) {
		setPatientCoreDraft((current) => ({ ...current, [key]: value }));
		setPatientCoreDirty(true);
		setPatientCoreSaveState("idle");
	}

	async function savePatientCore(): Promise<boolean> {
		if (patientCoreSaveState === "saving") {
			setError("Дождитесь завершения сохранения карточки пациента.");
			return false;
		}
		if (!selectedPatient) {
			setError("Выберите пациента перед сохранением карточки.");
			return false;
		}
		if (!patientCoreDirty) return true;
		const payload = buildPatientCorePayload(patientCoreDraft);
		const expectedSignature = patientCoreDraftSignature(patientCoreDraft);
		if (!payload.fullName?.trim()) {
			setPatientCoreSaveState("error");
			setError("ФИО пациента обязательно для расписания, документов и связи.");
			return false;
		}
		setPatientCoreSaveState("saving");
		try {
			const outcome = await updatePatientCoreMutation.mutateAsync({
				patientId: selectedPatient.id,
				payload,
				...(selectedPatient.updatedAt ? { expectedUpdatedAt: selectedPatient.updatedAt } : {}),
			});
			if (outcome.status !== "synced") {
				setPatientCoreSaveState("idle");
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
			setSelectedPatientId(savedPatient.id);
			const latestMatchesSaved =
				patientCoreDraftSignature(patientCoreDraftRef.current) ===
				expectedSignature;
			if (latestMatchesSaved) {
				setPatientCoreDraft(patientCoreDraftFromPatient(savedPatient));
				setPatientCoreDirty(false);
			}
			savedByThisScreenUpdatedAtRef.current = savedPatient.updatedAt ?? null;
			setPatientCoreSaveState(latestMatchesSaved ? "saved" : "idle");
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
					"Карточка пациента изменена на другом рабочем месте. Загружена актуальная версия.",
					"warning",
				);
				setPatientCoreSaveState("error");
				setError(saveError.message);
				return false;
			}
			showToast(
				actionFailureToast(
					"Карточка пациента не сохранена",
					getErrorStatus(saveError),
				),
				"error",
			);
			setPatientCoreSaveState("error");
			setError(
				operatorWorkflowFailureMessage(
					"Карточка пациента не сохранена",
					saveError,
				),
			);
			return false;
		}
	}

	async function createPatient(options?: { allowDuplicate?: boolean }): Promise<Patient | null> {
		if (usePatientStore.getState().isPatientCreating) {
			setError("Дождитесь завершения создания карточки пациента.");
			return null;
		}
		const storeState = usePatientStore.getState();
		const fullName = (storeState.newPatientName || storeState.patientCoreDraft.fullName || "").trim();
		if (!fullName) {
			setError("Укажите ФИО пациента перед созданием карточки.");
			return null;
		}
		const phone = nullablePatientDraftValue(
			storeState.newPatientPhone || storeState.patientCoreDraft.phone,
		);
		const birthDate = nullablePatientDraftValue(
			storeState.newPatientBirthDate || storeState.patientCoreDraft.birthDate,
		);
		const isAnon = storeState.patientAdministrativeProfileDraft.isAnonymous === true;
		const anonymousCode = isAnon
			? (storeState.patientAdministrativeProfileDraft.anonymousCode || null)
			: null;
		const administrativeProfile = buildPatientAdministrativeProfilePayload({
			...storeState.patientAdministrativeProfileDraft,
			isAnonymous: isAnon,
			anonymousCode,
		});
		const notes = nullablePatientDraftValue(storeState.patientCoreDraft.notes);
		const payload = {
			fullName,
			phone,
			birthDate,
			notes,
			isAnonymous: isAnon,
			anonymousCode,
			administrativeProfile,
			allowDuplicate: Boolean(options?.allowDuplicate),
		};
		setIsPatientCreating(true);
		try {
			const createdRaw = await createPatientRecord(payload, {
				headers: auth.denteClinicalMutationHeaders({}),
				idempotencyKey: generateUuidV7(),
			});
			const parsedPatient = patientSchema.safeParse(createdRaw);
			if (!parsedPatient.success) {
				throw new Error("Пациент не создан: некорректный ответ сервера.");
			}
			const patient = parsedPatient.data;
			setNewPatientName("");
			setNewPatientPhone("");
			setNewPatientBirthDate("");
			setPatientCoreDraft(patientCoreDraftFromPatient(patient));
			usePatientStore.getState().setPatientAdministrativeProfileDraft(
				patientAdministrativeProfileDraftFromPatient(patient),
			);
			savedByThisScreenUpdatedAtRef.current = patient.updatedAt ?? null;
			setSelectedPatientId(patient.id);
			setQuery(patient.fullName);
			setDashboard((current) =>
				current
					? {
							...current,
							patients: [
								patient,
								...current.patients.filter((entry) => entry.id !== patient.id),
							],
						}
					: current,
			);
			void invalidateDomains(["patients"]);
			setError(null);
			return patient;
		} catch (patientError: unknown) {
			if (patientError instanceof PatientsApiConflictError) {
				const conflictErr = new PatientConflictError(
					patientError.message,
					patientError.status,
					patientError.duplicateData,
				);
				setError(conflictErr.message);
				if (isDuplicatePatientError(conflictErr)) {
					throw conflictErr;
				}
				showToast(
					actionFailureToast(
						"Пациент не создан",
						patientError.status,
					),
					"error",
				);
				setError(
					operatorWorkflowFailureMessage("Пациент не создан", conflictErr),
				);
				return null;
			}
			if (isDuplicatePatientError(patientError)) {
				throw patientError;
			}
			showToast(
				actionFailureToast(
					"Пациент не создан",
					getErrorStatus(patientError),
				),
				"error",
			);
			setError(
				operatorWorkflowFailureMessage("Пациент не создан", patientError),
			);
			return null;
		} finally {
			setIsPatientCreating(false);
		}
	}

	return {
		patientCoreDraftRef,
		updatePatientCoreDraft,
		savePatientCore,
		createPatient,
	};
}
