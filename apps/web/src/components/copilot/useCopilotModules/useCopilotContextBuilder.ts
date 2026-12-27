import { useCallback, useEffect } from "react";
import { useAppStore } from "../../../store/appStore";
import { useVisitStore } from "../../../store/visitStore";
import { getCurrentCopilotUiContext } from "../contextSync/contextStoreReader";
import type { CopilotContext, CopilotNudge } from "./types";

const ICD10_CODE_RE = /\b([A-Z]\d{2}(?:\.\d{1,2})?)\b/i;

export function extractIcd10Code(diagnosis?: string | null): string | undefined {
	if (!diagnosis || typeof diagnosis !== "string") return undefined;
	const match = ICD10_CODE_RE.exec(diagnosis);
	return match?.[1] ? match[1].toUpperCase() : undefined;
}

interface UseCopilotContextBuilderParams {
	setNudges: React.Dispatch<React.SetStateAction<CopilotNudge[]>>;
}

export function useCopilotContextBuilder({
	setNudges,
}: UseCopilotContextBuilderParams) {
	const activeTooth = useAppStore((s) => s.activeTooth);
	const activeSurfaceSnapshot = useAppStore((s) => s.activeSurfaceSnapshot);
	const visitToothStateByCode = useVisitStore((s) => s.visitToothStateByCode);
	const visitAiDiagnosesByCode = useVisitStore((s) => s.visitAiDiagnosesByCode);

	// Proactive clinical nudge generation based on active tooth & explicit pathology (Mandates 8y/8ba)
	useEffect(() => {
		if (!activeTooth) return;

		const toothCode = String(activeTooth);
		const diag = visitAiDiagnosesByCode?.[toothCode] || "";
		const state = visitToothStateByCode?.[toothCode] ?? null;
		const lowerDiag = diag.toLowerCase();

		const nudgeId = `nudge_tooth_${toothCode}`;

		if (
			lowerDiag.includes("пульпит") ||
			lowerDiag.includes("k04.0") ||
			lowerDiag.includes("pulpitis") ||
			state === "treatment"
		) {
			const pulpitisNudge: CopilotNudge = {
				id: nudgeId,
				kind: "clinical_tooth_protocol",
				created_at: new Date().toISOString(),
				payload: {
					tooth: activeTooth,
					title: `Клинический протокол: зуб #${activeTooth} (пульпит K04.0)`,
					icd10: "K04.0",
					description: "Подготовить черновик дневника приёма по эндодонтическому протоколу?",
					actionPrompt: `Заполни дневник приёма для зуба #${activeTooth} по протоколу эндодонтического лечения пульпита K04.0.`,
					form043: {
						tooth: activeTooth,
						diagnosis: `K04.0 Пульпит зуба #${activeTooth}`,
						complaint: `Самопроизвольная боль в зубе #${activeTooth}, усиливающаяся от температурных раздражителей.`,
						anamnesis: `Жалобы со слов пациента; ранее зуб лечен по поводу кариеса.`,
						objectiveStatus: `На поверхности зуба #${activeTooth} глубокая кариозная полость. Осмотр и перкуссия зафиксированы врачом.`,
						treatmentPlan: `Инфильтрационная/проводниковая анестезия по показаниям. Эндодонтическая обработка корневых каналов, временная обтурация и герметичная повязка.`,
					},
				},
			};

			setNudges((prev) =>
				prev.some((n) => n.id === nudgeId)
					? prev
					: [pulpitisNudge, ...prev.filter((n) => n.kind !== "clinical_tooth_protocol")],
			);
		} else if (lowerDiag.includes("кариес") || lowerDiag.includes("k02") || state === "watch") {
			const cariesNudge: CopilotNudge = {
				id: nudgeId,
				kind: "clinical_tooth_protocol",
				created_at: new Date().toISOString(),
				payload: {
					tooth: activeTooth,
					title: `Клинический протокол: зуб #${activeTooth} (кариес K02.1)`,
					icd10: "K02.1",
					description: "Подготовить черновик дневника приёма для прямой композитной реставрации?",
					actionPrompt: `Заполни дневник приёма для зуба #${activeTooth} по протоколу лечения кариеса дентина K02.1.`,
					form043: {
						tooth: activeTooth,
						diagnosis: `K02.1 Кариес дентина зуба #${activeTooth}`,
						complaint: `Кратковременные боли от холодного и сладкого в зубе #${activeTooth}.`,
						anamnesis: `Жалобы выявлены при осмотре.`,
						objectiveStatus: `Кариозная полость средней глубины в зубе #${activeTooth}. Перкуссия безболезненна.`,
						treatmentPlan: `Анестезия по показаниям. Препарирование кариозной полости, адгезивный протокол, послойная композитная реставрация, шлифовка и полировка.`,
					},
				},
			};

			setNudges((prev) =>
				prev.some((n) => n.id === nudgeId)
					? prev
					: [cariesNudge, ...prev.filter((n) => n.kind !== "clinical_tooth_protocol")],
			);
		} else {
			// Healthy or unset tooth: zero proactive pathology noise (8y / 8ba)
			setNudges((prev) => prev.filter((n) => n.kind !== "clinical_tooth_protocol"));
		}
	}, [activeTooth, visitToothStateByCode, visitAiDiagnosesByCode, setNudges]);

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
