/**
 * apps/web/src/components/visit/anamnesisTab/useAnamnesisState.ts
 *
 * Layer 3: Оркестратор реактивного состояния анамнеза (Мандаты 8e, 8k, 8x).
 * Автосохранение, 1-клик норма, синхронизация с электронной медкартой приёма.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAppLogicContext } from "../../../contexts/AppLogicContext";
import type { VisitAnamnesisTabProps } from "./types";
import { getAnamnesisStorageKey, loadAnamnesisDraft } from "./anamnesisDraftStorage";
import { extractPatientSafetyDefaults } from "./anamnesisDefaults";
import { useAnamnesisAllergies } from "./useAnamnesisAllergies";
import { useAnamnesisRisks } from "./useAnamnesisRisks";
import {
	hasNonNormSomaticText,
	isAnamnesisDraftEmpty,
	useAnamnesisAutosave,
	type AnamnesisAutosaveContext,
} from "./useAnamnesisAutosave";
import { useAnamnesisActions } from "./useAnamnesisActions";
import type { PregnancyTrimester } from "./types";

export function useAnamnesisState(props: VisitAnamnesisTabProps) {
	const { onAppendAnamnesis, onAppendComorbidities } = props;
	const appLogic = useAppLogicContext();
	const activePat = appLogic?.activePatient;
	const storageKey = getAnamnesisStorageKey(activePat?.id);

	const autosaveContext: AnamnesisAutosaveContext | undefined = useMemo(() => {
		if (!appLogic) return undefined;
		return {
			...(appLogic.activePatient ? { activePatient: appLogic.activePatient } : {}),
			...(appLogic.dashboard?.patients ? { dashboard: { patients: appLogic.dashboard.patients } } : {}),
			...(typeof appLogic.updateVisitNoteField === "function" ? { updateVisitNoteField: appLogic.updateVisitNoteField } : {}),
		};
	}, [appLogic?.activePatient, appLogic?.dashboard?.patients, appLogic?.updateVisitNoteField]);

	const allergies = useAnamnesisAllergies({});
	const risks = useAnamnesisRisks([]);
	const [selectedHistory, setSelectedHistory] = useState<string[]>([]);
	const [selectedComplaints, setSelectedComplaints] = useState<string[]>([]);
	const [customNotes, setCustomNotesState] = useState("");
	const [isDirty, setIsDirty] = useState(false);
	const [allowClearSomatic, setAllowClearSomatic] = useState(false);
	const isDirtyRef = useRef(false);
	const loadedKeyRef = useRef<string | null>(null);
	const hydratedHasServerDataRef = useRef(false);

	const markDirty = useCallback(() => {
		isDirtyRef.current = true;
		setIsDirty(true);
	}, []);

	const markSomaticDirty = useCallback(() => {
		isDirtyRef.current = true;
		setIsDirty(true);
		setAllowClearSomatic(true);
	}, []);

	useEffect(() => {
		const def = extractPatientSafetyDefaults(activePat);
		const patientHasServerSafety =
			Object.keys(def.allergies).length > 0 ||
			def.risks.length > 0 ||
			hasNonNormSomaticText(activePat?.somaticNotes) ||
			hasNonNormSomaticText(activePat?.concomitantDiseases);
		const keyChanged = loadedKeyRef.current !== storageKey;
		const serverArrivedAfterEmpty =
			!keyChanged &&
			!isDirtyRef.current &&
			!hydratedHasServerDataRef.current &&
			patientHasServerSafety;

		if (!keyChanged && !serverArrivedAfterEmpty) return;

		loadedKeyRef.current = storageKey;
		hydratedHasServerDataRef.current = patientHasServerSafety;
		isDirtyRef.current = false;
		setIsDirty(false);
		setAllowClearSomatic(false);

		const draft = loadAnamnesisDraft(storageKey);
		const ignoreEmptyStaleDraft =
			draft !== null && isAnamnesisDraftEmpty(draft) && patientHasServerSafety;
		if (draft && !ignoreEmptyStaleDraft) {
			allergies.setSelectedAllergies(draft.selectedAllergies);
			risks.setSelectedRisks(draft.selectedRisks);
			risks.setAnticoagulantName(draft.anticoagulantName);
			risks.setBisphosphonateName(draft.bisphosphonateName);
			risks.setPregnancyTrimester(draft.pregnancyTrimester);
			setSelectedHistory(draft.selectedHistory);
			setSelectedComplaints(draft.selectedComplaints);
			setCustomNotesState(draft.customNotes);
			return;
		}
		allergies.setSelectedAllergies(def.allergies ?? {});
		risks.setSelectedRisks(def.risks ?? []);
		risks.setAnticoagulantName("");
		risks.setBisphosphonateName("");
		risks.setPregnancyTrimester(def.pregnancyTrimester ?? "trimester_2");
		setSelectedHistory([]);
		setSelectedComplaints([]);
		setCustomNotesState("");
	}, [storageKey, activePat]);

	const currentPayload = useMemo(() => ({
		selectedAllergies: allergies.selectedAllergies,
		selectedRisks: risks.selectedRisks,
		anticoagulantName: risks.anticoagulantName,
		bisphosphonateName: risks.bisphosphonateName,
		pregnancyTrimester: risks.pregnancyTrimester,
		selectedHistory,
		selectedComplaints,
		customNotes,
	}), [allergies.selectedAllergies, risks.selectedRisks, risks.anticoagulantName, risks.bisphosphonateName, risks.pregnancyTrimester, selectedHistory, selectedComplaints, customNotes]);

	const { syncWithPatient } = useAnamnesisAutosave(
		storageKey,
		currentPayload,
		autosaveContext,
		{ isDirty, allowClearSomatic },
	);

	const toggleAllergen = useCallback((name: string) => {
		markDirty();
		allergies.toggleAllergen(name);
	}, [allergies.toggleAllergen, markDirty]);

	const setAllergyReaction = useCallback((name: string, reaction: string) => {
		markDirty();
		allergies.setAllergyReaction(name, reaction);
	}, [allergies.setAllergyReaction, markDirty]);

	const toggleRisk = useCallback((risk: string) => {
		markSomaticDirty();
		risks.toggleRisk(risk);
	}, [risks.toggleRisk, markSomaticDirty]);

	const setAnticoagulantName = useCallback((value: string) => {
		markSomaticDirty();
		risks.setAnticoagulantName(value);
	}, [risks.setAnticoagulantName, markSomaticDirty]);

	const setBisphosphonateName = useCallback((value: string) => {
		markSomaticDirty();
		risks.setBisphosphonateName(value);
	}, [risks.setBisphosphonateName, markSomaticDirty]);

	const setPregnancyTrimester = useCallback((value: PregnancyTrimester) => {
		markDirty();
		risks.setPregnancyTrimester(value);
	}, [risks.setPregnancyTrimester, markDirty]);

	const setCustomNotes = useCallback((value: string) => {
		markDirty();
		setCustomNotesState(value);
	}, [markDirty]);

	const toggleHistory = useCallback((lbl: string) => {
		markDirty();
		setSelectedHistory((prev) => (prev.includes(lbl) ? prev.filter((x) => x !== lbl) : [...prev, lbl]));
	}, [markDirty]);

	const toggleComplaint = useCallback((itm: string) => {
		markDirty();
		setSelectedComplaints((prev) => (prev.includes(itm) ? prev.filter((x) => x !== itm) : [...prev, itm]));
	}, [markDirty]);

	const rawActions = useAnamnesisActions({
		activePatient: activePat,
		allergies,
		risks,
		selectedComplaints,
		setSelectedComplaints,
		selectedHistory,
		setSelectedHistory,
		customNotes,
		setCustomNotes: setCustomNotesState,
		syncWithPatient,
		currentPayload,
		appLogic: appLogic ? { updateVisitNoteField: appLogic.updateVisitNoteField } : undefined,
		onAppendAnamnesis,
		onAppendComorbidities,
	});

	const handleApplyPhysiologicalNorm = useCallback(() => {
		markDirty();
		rawActions.handleApplyPhysiologicalNorm();
	}, [markDirty, rawActions.handleApplyPhysiologicalNorm]);

	const applyToDiary = useCallback(() => {
		markDirty();
		rawActions.applyToDiary();
	}, [markDirty, rawActions.applyToDiary]);

	return {
		activePat,
		selectedAllergies: allergies.selectedAllergies,
		selectedRisks: risks.selectedRisks,
		anticoagulantName: risks.anticoagulantName,
		setAnticoagulantName,
		bisphosphonateName: risks.bisphosphonateName,
		setBisphosphonateName,
		pregnancyTrimester: risks.pregnancyTrimester,
		setPregnancyTrimester,
		selectedHistory,
		selectedComplaints,
		customNotes,
		setCustomNotes,
		toggleAllergen,
		setAllergyReaction,
		toggleRisk,
		toggleHistory,
		toggleComplaint,
		handleApplyPhysiologicalNorm,
		applyToDiary,
		hasCriticalAllergies: allergies.hasCriticalAllergies,
		hasCriticalStopRisks: risks.hasCriticalStopRisks,
		totalCriticalAlerts: allergies.hasCriticalAllergies || risks.hasCriticalStopRisks,
		selectedAllergyCount: allergies.selectedAllergyCount,
	};
}
