import { calculatePatientAgeNumber, kopecksToRubles, rublesToKopecks } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAppStore } from "../../../store/appStore";
import { showToast } from "../../GlobalToast";
import { type PatientClinicalSafetyProfile, createHealthySomaticNormProfile, evaluatePatientSafetyFlags } from "../safetyMath";
import { mapPatientToGeneralInfo, resolveInitialSafetyProfile } from "../patientAutonomyActions";
import type { PatientGeneralInfo, PatientGeneralInfoFieldValue } from "../tabs/PatientGeneralInfoTab";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { StaffActionAuditService } from "../../../services/audit/staffActionAuditService";
import type { PatientSectionSaveState } from "../patientCardSavePill";
import { DEMO_SHOWCASE_MODAL_SAFETY, type PatientCardTab, type PatientCardModalProps } from "./patientCardModalTypes";
import { resolveDemoModalPatientFallback } from "../../../utils/demo/demoPatientModalFallback.js";
import { usePatientCardDraftSync } from "./usePatientCardDraftSync";
import { savePatientCardModal } from "./patientCardSaveAction";
import { onClinicEvent } from "../../../lib/clinicEventBus";

export function resolveMatchingPatientBalanceKopecks(
	currentPatientId: string | null | undefined,
	detail: unknown,
): { readonly patientId: string; readonly balanceKopecks: number } | null {
	if (!currentPatientId || typeof currentPatientId !== "string") {
		return null;
	}
	const normalizedCurrentId = currentPatientId.trim();
	if (!normalizedCurrentId || !detail || typeof detail !== "object") {
		return null;
	}
	const detailPatientId =
		"patientId" in detail && typeof detail.patientId === "string"
			? detail.patientId.trim()
			: "";
	if (!detailPatientId || detailPatientId !== normalizedCurrentId) {
		return null;
	}
	const rawKop =
		"newBalanceKopecks" in detail && typeof detail.newBalanceKopecks === "number"
			? detail.newBalanceKopecks
			: "balanceKopecks" in detail && typeof detail.balanceKopecks === "number"
				? detail.balanceKopecks
				: undefined;
	if (typeof rawKop === "number" && Number.isFinite(rawKop)) {
		return { patientId: detailPatientId, balanceKopecks: rawKop };
	}
	const rawRub =
		"newBalanceRub" in detail && typeof detail.newBalanceRub === "number"
			? detail.newBalanceRub
			: "balanceRub" in detail && typeof detail.balanceRub === "number"
				? detail.balanceRub
				: undefined;
	if (typeof rawRub === "number" && Number.isFinite(rawRub)) {
		return { patientId: detailPatientId, balanceKopecks: rublesToKopecks(rawRub) };
	}
	return null;
}

export function usePatientCardModalState(props: PatientCardModalProps) {
	const {
		isOpen, onClose, initialTab, patient: initP, patientData: initPAlias,
		initialSafetyProfile: initS, safetyProfile: initSAlias, onSavePatient, onApplySomaticNorm,
		initialPatientId, patientId: propPatientId,
	} = props;

	const targetId = initialPatientId || propPatientId;
	const storePatient = useAppStore((s) =>
		targetId ? s.dashboard?.patients?.find((p) => p.id === targetId) : undefined,
	);
	const isDemo = isDemoShowcaseMode();
	const fallbackDemoPatient = isDemo ? resolveDemoModalPatientFallback(targetId) : {};

	const rawP = initP ?? initPAlias ?? storePatient ?? fallbackDemoPatient;
	const effP = mapPatientToGeneralInfo(rawP);
	const effS = initS ?? initSAlias ?? (isDemoShowcaseMode() ? DEMO_SHOWCASE_MODAL_SAFETY : undefined);

	const [activeTab, setActiveTab] = useState<PatientCardTab>(() => initialTab ?? "general");
	useEffect(() => { if (initialTab) setActiveTab(initialTab); }, [initialTab]);
	const [patientData, setPatientData] = useState<PatientGeneralInfo>(() => effP);
	const [safetyProfile, setSafetyProfile] = useState<PatientClinicalSafetyProfile>(() => resolveInitialSafetyProfile(rawP, effS));
	const [isDirty, setIsDirty] = useState(false);
	const [saveState, setSaveState] = useState<PatientSectionSaveState>("idle");
	const isDirtyRef = useRef(isDirty);
	isDirtyRef.current = isDirty;
	const baseRawRef = useRef(rawP);
	baseRawRef.current = rawP;
	const baseSafetyRef = useRef(effS);
	baseSafetyRef.current = effS;

	useEffect(() => {
		if (isOpen && effP.id) StaffActionAuditService.logEmrOpen({ patientId: effP.id, cardId: effP.id });
	}, [isOpen, effP.id, effP.fullName]);

	const isChildPatient = useMemo(() => {
		if (patientData.birthDate) {
			const age = calculatePatientAgeNumber(patientData.birthDate, DEFAULT_CLINIC_TIMEZONE);
			if (age !== null && age < 18) return true;
		}
		return !!patientData.representativeType;
	}, [patientData.birthDate, patientData.representativeType]);

	const hydratedPatientIdRef = useRef<string | null | undefined>(effP.id ?? null);
	useEffect(() => {
		const next = initP ?? initPAlias ?? storePatient;
		if (!next) return;
		const mapped = mapPatientToGeneralInfo(next);
		const nextId = mapped.id ?? null;
		if (nextId === hydratedPatientIdRef.current && isDirtyRef.current) {
			return;
		}
		hydratedPatientIdRef.current = nextId;
		setPatientData(mapped);
		setSafetyProfile(resolveInitialSafetyProfile(next, effS));
		setIsDirty(false);
		setSaveState("idle");
	}, [initP, initPAlias, storePatient, effS]);

	useEffect(() => {
		return onClinicEvent("patient:balance-changed", (detail) => {
			const matched = resolveMatchingPatientBalanceKopecks(patientData.id, detail);
			if (!matched) return;
			setPatientData((prev) => {
				if (!prev.id || prev.id.trim() !== matched.patientId) return prev;
				return {
					...prev,
					balanceKopecks: matched.balanceKopecks,
					patientBalanceRub: kopecksToRubles(matched.balanceKopecks),
				};
			});
		});
	}, [patientData.id]);

	const safetyEvaluation = useMemo(() => evaluatePatientSafetyFlags(safetyProfile), [safetyProfile]);

	const inFlightRef = usePatientCardDraftSync({
		isOpen, isDirty, setIsDirty, patientData, setPatientData, safetyProfile, setSafetyProfile, setSaveState, onSavePatient,
	});

	const resetLocalDraft = useCallback(() => {
		setPatientData(mapPatientToGeneralInfo(baseRawRef.current));
		setSafetyProfile(resolveInitialSafetyProfile(baseRawRef.current, baseSafetyRef.current));
		setIsDirty(false);
		setSaveState("idle");
	}, []);

	const handleUpdatePatientField = useCallback((field: keyof PatientGeneralInfo, val: PatientGeneralInfoFieldValue) => {
		setIsDirty(true);
		setPatientData((prev) => ({ ...prev, [field]: val }));
	}, []);

	const handleApplyNorm = useCallback(() => {
		setSafetyProfile(createHealthySomaticNormProfile());
		setIsDirty(true);
		if (onApplySomaticNorm) onApplySomaticNorm();
		showToast("Применена физиологическая норма: соматически здоров", "success", 4000);
	}, [onApplySomaticNorm]);

	const handlePrint = useCallback(() => { if (typeof window !== "undefined") window.print(); }, []);

	const handleSave = useCallback(() => {
		return savePatientCardModal({
			inFlightRef, patientData, safetyProfile, onSavePatient, onClose, setIsDirty, setSaveState,
		});
	}, [patientData, safetyProfile, onSavePatient, onClose, inFlightRef]);

	return {
		patientData, safetyProfile, setSafetyProfile, activeTab, setActiveTab,
		isChildPatient, safetyEvaluation, isDirty, setIsDirty, saveState,
		handleUpdatePatientField, handleApplyNorm, handlePrint, handleSave, resetLocalDraft,
	};
}
