/**
 * ═══════════════════════════════════════════════════════════════════════════
 * DENTE Dental CRM — Visit Fast Print & Clinical Status Badges Hook
 * ═══════════════════════════════════════════════════════════════════════════
 * 
 * Подготовка данных для быстрой печати дневника 043/у, информированного согласия (ИДС),
 * акта оказанных услуг, сметы лечения, а также соматические бейджи и норма в 1 клик.
 */

import { useMemo, useCallback } from "react";
import { formatAgeRu } from "../../../patients/mobile/patientFormatters";
import { showToast } from "../../../GlobalToast";
import { isPlainRecord } from "../../../../utils/typeGuards";
import { calculateActivePatientCriticalBadges } from "../visitCriticalBadges";
import { executeApplySomaticNormAutonomy } from "../visitViewAutonomyActions";
import {
	buildConsolidatedAllergyChip,
	buildConsolidatedSomaticChip,
} from "./visitCriticalChipsBuilder";
import {
	executeFastPrint043u,
	executeFastPrintInformedConsent,
	executeFastPrintCompletedAct,
	executeFastPrintTreatmentPlanEstimate,
} from "../visitFastPrint";
import type { VisitViewProps } from "../types";

export interface UseVisitFastPrintStateParams {
	activePatient: VisitViewProps["activePatient"];
	activeDoctor: VisitViewProps["activeDoctor"];
	activeAppointment: VisitViewProps["activeAppointment"];
	visitNoteForm: VisitViewProps["visitNoteForm"];
	dashboard: VisitViewProps["dashboard"];
	toothStateByCode: VisitViewProps["toothStateByCode"];
	selectedToothForMenu?: string | number | { code: string; label?: string; state?: string; [key: string]: unknown } | null | undefined;
	updateVisitNoteField: VisitViewProps["updateVisitNoteField"];
}

export function useVisitFastPrintState({
	activePatient,
	activeDoctor,
	activeAppointment,
	visitNoteForm,
	dashboard,
	toothStateByCode,
	selectedToothForMenu,
	updateVisitNoteField,
}: UseVisitFastPrintStateParams) {
	const patientAge = useMemo(() => {
		if (!activePatient?.birthDate) return null;
		const diff = Date.now() - new Date(activePatient.birthDate).getTime();
		const years = Math.floor(diff / (365.25 * 24 * 3600 * 1000));
		return Number.isFinite(years) && years >= 0 ? formatAgeRu(years) : null;
	}, [activePatient?.birthDate]);

	// Tier 1 Critical Badges & Autonomy (Mandates 8e, 8i, 8y)
	const activePatientCriticalBadges = useMemo(() => {
		return calculateActivePatientCriticalBadges(activePatient, visitNoteForm?.anamnesis);
	}, [activePatient, visitNoteForm?.anamnesis]);

	// Суверенный чип аллергии (только реальные аллергены)
	const consolidatedAllergyChip = useMemo(() => {
		return buildConsolidatedAllergyChip(activePatient, activePatientCriticalBadges);
	}, [activePatient, activePatientCriticalBadges]);

	// Суверенный чип соматического риска (АГ, ССЗ, ЭКС, СД, Бронхиальная астма, Беременность)
	const consolidatedSomaticChip = useMemo(() => {
		return buildConsolidatedSomaticChip(activePatientCriticalBadges);
	}, [activePatientCriticalBadges]);

	const handleApplySomaticNormQuick = useCallback(() => {
		return executeApplySomaticNormAutonomy({
			updateVisitNoteField,
			visitNoteForm,
			showToastFn: showToast,
			activePatient,
		});
	}, [updateVisitNoteField, visitNoteForm, activePatient]);

	// Dynamic treatment plan age & soft expiration calculation
	const activePlan = useMemo(() => {
		const scenarios = dashboard?.treatmentPlanScenarios || [];
		const patientScenarios = scenarios.filter((s) => s.patientId === activePatient?.id);
		if (patientScenarios.length > 0) return patientScenarios[0];
		const items = dashboard?.treatmentPlanItems || [];
		const patientItems = items.filter((i) => i.patientId === activePatient?.id);
		if (patientItems.length > 0) return patientItems[0];
		return null;
	}, [dashboard?.treatmentPlanScenarios, dashboard?.treatmentPlanItems, activePatient?.id]);

	const treatmentPlanAgeDays = useMemo(() => {
		if (!activePlan) return 0;
		const rawDate =
			("createdAt" in activePlan ? activePlan.createdAt : undefined) ||
			(isPlainRecord(activePlan) && "plannedAt" in activePlan && activePlan.plannedAt != null
				? String(activePlan.plannedAt)
				: undefined) ||
			("completedAt" in activePlan ? activePlan.completedAt : undefined) ||
			undefined;
		if (!rawDate) return 0;
		const createdTime = new Date(String(rawDate)).getTime();
		if (Number.isNaN(createdTime)) return 0;
		return Math.max(0, Math.floor((Date.now() - createdTime) / (1000 * 60 * 60 * 24)));
	}, [activePlan]);

	const isTreatmentPlanExpiredSoft = activePlan !== null && treatmentPlanAgeDays > 30;

	const handlePrintForm043uFast = useCallback(() => {
		const isClosed =
			activeAppointment?.status === "completed" ||
			activeAppointment?.status === "signed" ||
			activeAppointment?.status === "closed" ||
			visitNoteForm?.status === "completed" ||
			visitNoteForm?.status === "signed";
		const visitNoteRec = isPlainRecord(visitNoteForm) ? visitNoteForm : undefined;
		const revisionCount =
			visitNoteRec && "revisionCount" in visitNoteRec
				? Number(visitNoteRec.revisionCount ?? 0)
				: 0;
		const isRevising =
			visitNoteRec && "isRevising" in visitNoteRec
				? Boolean(visitNoteRec.isRevising)
				: false;
		const watermarkText =
			revisionCount > 0 || isRevising
				? `ИСПРАВЛЕННОМУ ВЕРИТЬ (РЕДАКЦИЯ ${revisionCount + (isRevising ? 1 : 0)})`
				: isClosed
					? "ПОДПИСАНО ВРАЧОМ"
					: "ЧЕРНОВИК";
		executeFastPrint043u({
			activePatient,
			activeDoctor,
			activeAppointment,
			visitNoteForm,
			isClosed,
			watermarkText,
			dashboard,
			teethFormula: toothStateByCode,
			selectedToothForMenu,
		});
	}, [activeAppointment, activeDoctor, activePatient, dashboard, selectedToothForMenu, toothStateByCode, visitNoteForm]);

	const handlePrintInformedConsentFast = useCallback(() => {
		executeFastPrintInformedConsent({
			activePatient,
			activeDoctor,
			activeAppointment,
			visitNoteForm,
			dashboard,
			selectedToothForMenu,
		});
	}, [activeAppointment, activeDoctor, activePatient, dashboard, selectedToothForMenu, visitNoteForm]);

	const handlePrintCompletedActFast = useCallback(() => {
		const isClosed =
			activeAppointment?.status === "completed" ||
			activeAppointment?.status === "signed" ||
			activeAppointment?.status === "closed" ||
			visitNoteForm?.status === "completed" ||
			visitNoteForm?.status === "signed";
		executeFastPrintCompletedAct({
			activePatient,
			activeDoctor,
			activeAppointment,
			visitNoteForm,
			dashboard,
			activePlan,
			isClosed,
		});
	}, [activeAppointment, activeDoctor, activePatient, activePlan, dashboard, visitNoteForm]);

	const handlePrintEstimateFast = useCallback(() => {
		executeFastPrintTreatmentPlanEstimate({
			activePatient,
			activeDoctor,
			activeAppointment,
			dashboard,
			activePlan,
		});
	}, [activeAppointment, activeDoctor, activePatient, activePlan, dashboard]);

	return {
		patientAge,
		activePatientCriticalBadges,
		consolidatedAllergyChip,
		consolidatedSomaticChip,
		handleApplySomaticNormQuick,
		activePlan,
		treatmentPlanAgeDays,
		isTreatmentPlanExpiredSoft,
		handlePrintClinicalDiaryFast: handlePrintForm043uFast,
		handlePrintMedicalCardFast: handlePrintForm043uFast,
		handlePrintForm043uFast,
		handlePrintInformedConsentFast,
		handlePrintCompletedActFast,
		handlePrintEstimateFast,
	};
}
