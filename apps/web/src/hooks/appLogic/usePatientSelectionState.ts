import { useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import type { Dashboard } from "@dental/shared";
import type { ClinicProfileDraft } from "../../AppConstants";
import { useAppStore } from "../../store/appStore";
import { usePatientLogic } from "../domains/usePatientLogic";
import { usePatientIntakeLogic } from "../domains/usePatientIntakeLogic";
import type { PatientMutationAuthContext } from "../domains/patientLogicModules/patientLogicTypes";
import { logger } from "../../utils/logger";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
	useClinicMutation,
} from "../../lib/query/index";
import type { PatientSelectionStateSlice } from "./types";
import type { VisitNoteForm } from "../../AppHelpers";
import { useShallow } from "zustand/react/shallow";

const EMPTY_VISIT_NOTE_FORM = {} as VisitNoteForm;
const EMPTY_TOOTH_ROWS_VALUE = () => [];

interface UsePatientSelectionStateProps {
	dashboard: Dashboard | null;
	setDashboard: (dashboard: Dashboard | null) => void;
	auth: PatientMutationAuthContext;
	setError: (err: string | null) => void;
	clinicProfileDraft: ClinicProfileDraft;
	activeOrganizationId: string | null;
}

export function usePatientSelectionState({
	dashboard,
	setDashboard,
	auth,
	setError,
	clinicProfileDraft,
	activeOrganizationId,
}: UsePatientSelectionStateProps): PatientSelectionStateSlice {
	const { query, setQuery } = useAppStore(useShallow((s) => ({ query: s.query, setQuery: s.setQuery })));
	const recordedPatientViewRef = useRef<string | null>(null);
	const [_recentPatientViewsVersion, setRecentPatientViewsVersion] = useState<number>(0);

	const patient = usePatientLogic({
		dashboard,
		query,
		setError,
		auth,
		setDashboard,
		setQuery,
	});

	const patientIntakeLogic = usePatientIntakeLogic({
		dashboard,
		setError,
		documentPatient: patient.documentPatient,
		documentPatientMatchesActiveVisit: false,
		documentLocalPersistenceOrganizationId: activeOrganizationId ?? "",
		clinicProfileDraft,
		activeDoctor: null,
		activeAppointment: null,
		visitNoteForm: EMPTY_VISIT_NOTE_FORM,
		clinicalToothRowsValue: EMPTY_TOOTH_ROWS_VALUE,
	});

	const {
		selectedPatientId,
		setSelectedPatientId,
		activePatient,
		activeVisitPatient,
		selectedPatient,
		activePatientCallablePhone,
		activePatientHasCallablePhone,
		activePatientInsight,
		updatePatientCoreDraft,
		updatePatientAdministrativeProfileDraft,
		savePatientCore,
		createPatient,
	} = patient;

	const orgId = activeOrganizationId?.trim() || resolveActiveClinicQueryOrgId();
	const recordRecentPatientMutation = useClinicMutation<
		{ patientId: string },
		Record<string, unknown>
	>({
		endpoint: "/api/hr/recent-patients",
		method: "POST",
		responseSchema: z.record(z.string(), z.unknown()),
		invalidates: () => [clinicQueryKeys.patients.all(orgId)],
		offlinePolicy: "online_only_with_retry_toast",
		errorTitle: "Ошибка записи недавнего просмотра пациента",
		headers: auth.denteClinicalMutationHeaders({ "Content-Type": "application/json" }),
	});
	const recordRecentPatientMutateAsync = recordRecentPatientMutation.mutateAsync;

	useEffect(() => {
		if (!selectedPatientId || !dashboard) return;
		if (recordedPatientViewRef.current === selectedPatientId) return;
		recordedPatientViewRef.current = selectedPatientId;
		void recordRecentPatientMutateAsync({ patientId: selectedPatientId })
			.then(() => {
				setRecentPatientViewsVersion((version) => version + 1);
			})
			.catch((err) => {
				logger.error("[Dente] Failed to record recent patient view", err);
			});
	}, [selectedPatientId, dashboard, recordRecentPatientMutateAsync]);

	return useMemo(
		() => ({
			...patient,
			query,
			setQuery,
			selectedPatientId,
			setSelectedPatientId,
			selectedPatient,
			activePatient,
			activeVisitPatient,
			activePatientCallablePhone,
			activePatientHasCallablePhone,
			activePatientInsight,
			savePatientCore,
			createPatient,
			updatePatientCoreDraft,
			updatePatientAdministrativeProfileDraft,
			patient,
			patientIntakeLogic,
		}),
		[
			patient,
			query,
			setQuery,
			selectedPatientId,
			setSelectedPatientId,
			selectedPatient,
			activePatient,
			activeVisitPatient,
			activePatientCallablePhone,
			activePatientHasCallablePhone,
			activePatientInsight,
			savePatientCore,
			createPatient,
			updatePatientCoreDraft,
			updatePatientAdministrativeProfileDraft,
			patientIntakeLogic,
		],
	);
}
