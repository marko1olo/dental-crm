import { useCallback, useEffect, useRef } from "react";
import { useAppStore } from "../../../store/appStore";
import { useVisitStore } from "../../../store/visitStore";
import { getCurrentCopilotUiContext } from "../contextSync/contextStoreReader";
import type { CopilotContext, CopilotNudge } from "./types";

const ICD10_CODE_RE = /(?<![A-Za-zА-Яа-яЁё0-9])([A-Z]\d{2}(?:\.\d{1,2})?)(?![A-Za-zА-Яа-яЁё0-9])/g;
const NON_ICD_PREFIX_RE = /(?:витамин(?:а|ом|у|ы|ов|ами)?|vitamin)\s*$/iu;

export function extractIcd10Code(diagnosis?: string | null): string | undefined {
	if (!diagnosis || typeof diagnosis !== "string") return undefined;
	ICD10_CODE_RE.lastIndex = 0;
	let match: RegExpExecArray | null;
	while ((match = ICD10_CODE_RE.exec(diagnosis)) !== null) {
		const code = match[1];
		if (!code) continue;
		const prefix = diagnosis.slice(0, match.index);
		if (NON_ICD_PREFIX_RE.test(prefix)) continue;
		return code;
	}
	return undefined;
}

interface UseCopilotContextBuilderParams {
	setNudges: React.Dispatch<React.SetStateAction<CopilotNudge[]>>;
}

export function useCopilotContextBuilder({
	setNudges,
}: UseCopilotContextBuilderParams) {
	const activeTooth = useAppStore((s) => s.activeTooth);
	const activePatientId = useAppStore((s) => s.activePatientId);
	const activeSurfaceSnapshot = useAppStore((s) => s.activeSurfaceSnapshot);
	const visitToothStateByCode = useVisitStore((s) => s.visitToothStateByCode);
	const visitAiDiagnosesByCode = useVisitStore((s) => s.visitAiDiagnosesByCode);
	const prevPatientIdRef = useRef<string | null>(activePatientId);

	// Proactive clinical nudge generation based on active tooth & explicit pathology (Mandates 8y/8ba)
	useEffect(() => {
		if (prevPatientIdRef.current !== activePatientId) {
			prevPatientIdRef.current = activePatientId;
			setNudges((prev) => prev.filter((n) => n.kind !== "clinical_tooth_protocol"));
		}
		if (!activeTooth) {
			setNudges((prev) => prev.filter((n) => n.kind !== "clinical_tooth_protocol"));
			return;
		}

		const toothCode = String(activeTooth);
		const diag = visitAiDiagnosesByCode?.[toothCode] || "";
		const state = visitToothStateByCode?.[toothCode] ?? null;
		const lowerDiag = diag.toLowerCase();
		const parsedIcd10 = extractIcd10Code(diag);

		if (
			lowerDiag.includes("пульпит") ||
			lowerDiag.includes("k04.0") ||
			lowerDiag.includes("pulpitis")
		) {
			const nudgeId = `nudge_tooth_${toothCode}_pulpitis_${parsedIcd10 ?? "generic"}`;
			const icdLabel = parsedIcd10 ? ` ${parsedIcd10}` : "";
			const nextDiagnosis = diag.trim() || `Пульпит зуба #${activeTooth}`;
			const pulpitisNudge: CopilotNudge = {
				id: nudgeId,
				kind: "clinical_tooth_protocol",
				created_at: new Date().toISOString(),
				payload: {
					tooth: activeTooth,
					title: `Шаблон дневника: зуб #${activeTooth} (пульпит${icdLabel})`,
					icd10: parsedIcd10 ?? "",
					description: "Подготовить пустой шаблон дневника приёма для осмотра зуба?",
					actionPrompt: `Открой черновик дневника приёма для зуба #${activeTooth} (диагноз пульпит${icdLabel}, поля жалоб и осмотра оставь для врача).`,
					visitDraft: {
						tooth: activeTooth,
						diagnosis: nextDiagnosis,
						complaint: "",
						anamnesis: "",
						objectiveStatus: "",
						treatmentPlan: "",
					},
				},
			};

			setNudges((prev) => {
				const existing = prev.find((n) => n.id === nudgeId);
				if (
					existing &&
					existing.payload?.icd10 === (parsedIcd10 ?? "") &&
					existing.payload?.visitDraft?.diagnosis === nextDiagnosis
				) {
					return prev;
				}
				return [pulpitisNudge, ...prev.filter((n) => n.kind !== "clinical_tooth_protocol")];
			});
		} else if (lowerDiag.includes("кариес") || lowerDiag.includes("k02") || state === "caries") {
			const nudgeId = `nudge_tooth_${toothCode}_caries_${parsedIcd10 ?? "generic"}`;
			const icdLabel = parsedIcd10 ? ` ${parsedIcd10}` : "";
			const nextDiagnosis = diag.trim() || `Кариес зуба #${activeTooth}`;
			const cariesNudge: CopilotNudge = {
				id: nudgeId,
				kind: "clinical_tooth_protocol",
				created_at: new Date().toISOString(),
				payload: {
					tooth: activeTooth,
					title: `Шаблон дневника: зуб #${activeTooth} (кариес${icdLabel})`,
					icd10: parsedIcd10 ?? "",
					description: "Подготовить пустой шаблон дневника приёма для осмотра зуба?",
					actionPrompt: `Открой черновик дневника приёма для зуба #${activeTooth} (поля жалоб и осмотра оставь для врача).`,
					visitDraft: {
						tooth: activeTooth,
						diagnosis: nextDiagnosis,
						complaint: "",
						anamnesis: "",
						objectiveStatus: "",
						treatmentPlan: "",
					},
				},
			};

			setNudges((prev) => {
				const existing = prev.find((n) => n.id === nudgeId);
				if (
					existing &&
					existing.payload?.icd10 === (parsedIcd10 ?? "") &&
					existing.payload?.visitDraft?.diagnosis === nextDiagnosis
				) {
					return prev;
				}
				return [cariesNudge, ...prev.filter((n) => n.kind !== "clinical_tooth_protocol")];
			});
		} else {
			// Healthy, unset, or generic "treatment" tooth without explicit diagnosis: zero phantom pathology noise (8y / 8ba / 8bi)
			setNudges((prev) => prev.filter((n) => n.kind !== "clinical_tooth_protocol"));
		}
	}, [activeTooth, activePatientId, visitToothStateByCode, visitAiDiagnosesByCode, setNudges]);

	const buildClinicalContext = useCallback((): CopilotContext => {
		const uiCtx = getCurrentCopilotUiContext();
		const liveApp = useAppStore.getState();
		const liveVisit = useVisitStore.getState();
		const resolvedTooth = activeTooth ?? liveApp.activeTooth ?? uiCtx.activeTooth ?? null;
		const toothCode = resolvedTooth ? String(resolvedTooth) : undefined;
		const diagnosis =
			(toothCode
				? visitAiDiagnosesByCode?.[toothCode] ??
					liveVisit.visitAiDiagnosesByCode?.[toothCode] ??
					uiCtx.diagnosesByTooth?.[toothCode]
				: undefined) ?? uiCtx.clinicalEmkContext?.diagnosis;
		const surfaceSnapshot = activeSurfaceSnapshot ?? uiCtx.activeSurfaceSnapshot;
		return {
			view: uiCtx.view,
			viewLabel: uiCtx.viewLabel,
			patientId: uiCtx.patientId,
			patientName: uiCtx.patientName,
			activeVisitId: uiCtx.activeVisitId ?? null,
			activeTooth: resolvedTooth,
			...(uiCtx.selectedTeeth?.length ? { selectedTeeth: uiCtx.selectedTeeth } : {}),
			diagnosis,
			complaint: uiCtx.clinicalEmkContext?.complaints,
			allergies: uiCtx.allergies,
			icd10: extractIcd10Code(diagnosis),
			...(uiCtx.focusedEntity ? { focusedEntity: uiCtx.focusedEntity } : {}),
			...(uiCtx.toothFormula ? { toothFormula: uiCtx.toothFormula } : {}),
			...(uiCtx.diagnosesByTooth ? { diagnosesByTooth: uiCtx.diagnosesByTooth } : {}),
			...(uiCtx.todayScheduleSummary ? { todayScheduleSummary: uiCtx.todayScheduleSummary } : {}),
			...(uiCtx.userRole ? { userRole: uiCtx.userRole } : {}),
			...(uiCtx.clinicMode ? { clinicMode: uiCtx.clinicMode } : {}),
			...(uiCtx.isSoloDoctor !== undefined ? { isSoloDoctor: uiCtx.isSoloDoctor } : {}),
			...(uiCtx.clinicTimezone ? { clinicTimezone: uiCtx.clinicTimezone } : {}),
			...(uiCtx.todayDateKey ? { todayDateKey: uiCtx.todayDateKey } : {}),
			...(uiCtx.additionalContext ? { additionalContext: uiCtx.additionalContext } : {}),
			...(uiCtx.clinicalEmkContext ? { clinicalEmkContext: uiCtx.clinicalEmkContext } : {}),
			...(surfaceSnapshot ? { activeSurfaceSnapshot: surfaceSnapshot } : {}),
		};
	}, [activeTooth, activeSurfaceSnapshot, visitAiDiagnosesByCode]);

	return {
		activeTooth,
		activeSurfaceSnapshot,
		visitToothStateByCode,
		visitAiDiagnosesByCode,
		buildClinicalContext,
	};
}
