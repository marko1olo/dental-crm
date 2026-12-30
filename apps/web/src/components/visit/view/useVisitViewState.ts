/**
 * ═══════════════════════════════════════════════════════════════════════════
 * DENTE Dental CRM — Visit View State Master Hook (Facade <= 250 Lines)
 * ═══════════════════════════════════════════════════════════════════════════
 * 
 * Фасадный хук состояния окна визита врача (Мандат 8e / Анти-монолит).
 * Декомпозирован на суб-модули:
 * - useVisitProtocolSync (синхронизация с бэкендом, L2 IndexedDB и Continuity Intake)
 * - useVisitFastPrintState (быстрая печать 043/у, ИДС, акта, соматические бейджи)
 * - useVisitBillingState (связка сметы визита с кассой и 54-ФЗ)
 * - useVisitToothHandlers (клик по зубам, поверхности, мост одонтограммы в ЭМК)
 * - useVisitModalsState (флаги открытия клинических диалогов)
 */

import React, { useCallback, useEffect, useState } from "react";
import { useSoftPresence } from "../../../hooks/useSoftPresence";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext";
import { useIsMobile } from "../../../hooks/useIsMobile";
import type { VisitViewProps } from "./types";
import { useVisitProtocolSync } from "./viewStateModules/useVisitProtocolSync";
import { useVisitFastPrintState } from "./viewStateModules/useVisitFastPrintState";
import { useVisitBillingState } from "./viewStateModules/useVisitBillingState";
import { useVisitToothHandlers } from "./viewStateModules/useVisitToothHandlers";
import { useVisitModalsState } from "./viewStateModules/useVisitModalsState";
import { emitClinicEvent, onClinicEvent } from "../../../lib/clinicEventBus";
import { resolveRealVisitId } from "../../../lib/resolveRealVisitId";
import {
	getClinicHashRouteSnapshot,
	subscribeClinicHashRoute,
	type ClinicHashRouteSnapshot,
} from "../../../router/hashRouteBus";

function isQueueCockpitRequested(snap: ClinicHashRouteSnapshot): boolean {
	return (
		snap.hash.includes("queue") ||
		snap.hash.includes("cockpit") ||
		snap.params.get("cockpit") === "true" ||
		snap.params.get("queue") === "true"
	);
}

export function useVisitViewState(rawProps?: Partial<VisitViewProps>) {
	const appLogic = useOptionalAppLogicContext();
	const props = { ...(appLogic as Record<string, unknown> | null), ...(rawProps || {}) } as VisitViewProps;

	const {
		activePatient,
		activeAppointment,
		activeDoctor,
		dashboard,
		transcript = "",
		setTranscript,
		hasVisitTranscriptText,
		isTranscriptPolishing,
		polishTranscript,
		updateVisitNoteField,
		visitNoteForm,
		flushPendingVisitSaves,
		toothRows = [
			["18", "17", "16", "15", "14", "13", "12", "11", "21", "22", "23", "24", "25", "26", "27", "28"],
			["48", "47", "46", "45", "44", "43", "42", "41", "31", "32", "33", "34", "35", "36", "37", "38"],
		],
		toothStateByCode = {},
		setToothState = () => {},
		draft,
		visitWarnings,
		visitPrimaryAction,
		setSelectedPatientId,
	} = props;

	const resolvedVisitId = resolveRealVisitId(dashboard, activeAppointment);
	const { activePeers, summaryText } = useSoftPresence({
		patientId: activePatient?.id,
		visitId: resolvedVisitId,
	});

	const isMobile = useIsMobile(768);

	const [visitSubViewTab, setVisitSubViewTab] = useState<string>(() => {
		if (props.visitSubViewTab) return props.visitSubViewTab;
		if (typeof window !== "undefined") {
			const snap = getClinicHashRouteSnapshot();
			const urlTab =
				(snap.appView === "visit" ? snap.route.subTab : undefined) ||
				snap.params.get("subTab") ||
				snap.params.get("subtab") ||
				snap.params.get("tab");
			if (urlTab) return urlTab;
		}
		return "odontogram";
	});

	useEffect(() => {
		if (props.visitSubViewTab && props.visitSubViewTab !== visitSubViewTab) {
			setVisitSubViewTab(props.visitSubViewTab);
		}
	}, [props.visitSubViewTab]);
	const [activeQuadrant, setActiveQuadrant] = useState<number | null>(null);
	const [activeStamp, setActiveStamp] = useState<string>("watch");
	const activeStampRef = React.useRef<string>("watch");
	const [selectedToothForMenu, setSelectedToothForMenu] = useState<{
		code: string;
		label?: string;
		state?: string;
	} | null>(null);
	const [materialCategory, setMaterialCategory] = useState<string | null>(null);
	const [selectedSurfaces, setSelectedSurfaces] = useState<string[]>([]);
	const [isSurfaceMode, setIsSurfaceMode] = useState<boolean>(false);
	const [isQueueCockpitForced, setIsQueueCockpitForced] = useState<boolean>(() => {
		if (typeof window === "undefined") return false;
		return isQueueCockpitRequested(getClinicHashRouteSnapshot());
	});

	useEffect(() => {
		return subscribeClinicHashRoute((snap) => {
			if (isQueueCockpitRequested(snap)) {
				setIsQueueCockpitForced(true);
			}
		});
	}, []);

	// Модальные окна приёма
	const modalsState = useVisitModalsState({
		onOpenLabOrderModal: props.onOpenLabOrderModal,
		selectedToothForMenu,
	});

	// Синхронизация протокола и планов лечения
	const { loadedTreatmentPlan, flushAll } = useVisitProtocolSync({
		activePatient,
		activeAppointment,
		dashboard,
		updateVisitNoteField,
		flushPendingVisitSaves,
		isQueueCockpitForced,
		setSelectedPatientId,
		appLogic: appLogic ?? undefined,
	});

	// Быстрая печать и соматические бейджи
	const fastPrintState = useVisitFastPrintState({
		activePatient,
		activeDoctor,
		activeAppointment,
		visitNoteForm,
		dashboard,
		toothStateByCode,
		selectedToothForMenu,
		updateVisitNoteField,
	});

	// Касса и услуги приёма
	const { handleFinishVisitAction, onAddServiceToTooth } = useVisitBillingState({
		activePatient,
		activeAppointment,
		activeDoctor,
		dashboard,
		visitNoteForm,
		updateVisitNoteField,
		flushPendingVisitSaves,
	});

	// Интерактивная одонтограмма
	const toothHandlers = useVisitToothHandlers({
		activePatient,
		toothStateByCode,
		setToothState,
		visitNoteForm,
		updateVisitNoteField,
		activeStamp,
		selectedToothForMenu,
		setSelectedToothForMenu,
		selectedSurfaces,
		setSelectedSurfaces,
		catalog: dashboard?.serviceCatalog,
	});

	const handleTabChange = useCallback((newTab: string) => {
		flushAll();
		setVisitSubViewTab(newTab);
		emitClinicEvent("visit:tab-change", { tab: newTab, source: "visit-view" });
	}, [flushAll]);

	useEffect(() => {
		return onClinicEvent("visit:tab-change", (detail) => {
			if (!detail || typeof detail !== "object") return;
			const tab = "tab" in detail && typeof detail.tab === "string" ? detail.tab : undefined;
			const source = "source" in detail && typeof detail.source === "string" ? detail.source : undefined;
			if (tab && source !== "visit-view") {
				flushAll();
				setVisitSubViewTab(tab);
			}
		});
	}, [flushAll]);

	const safeVisitPrimaryAction = visitPrimaryAction || {
		label: "Сохранить приём",
		detail: "Автосохранение активно",
		onClick: flushAll,
		kind: "save",
	};

	return {
		props,
		appLogic,
		activePatient,
		activeAppointment,
		activeDoctor,
		dashboard,
		transcript,
		setTranscript,
		hasVisitTranscriptText,
		isTranscriptPolishing,
		polishTranscript,
		updateVisitNoteField,
		visitNoteForm,
		flushPendingVisitSaves,
		toothRows,
		toothStateByCode,
		setToothState,
		draft,
		visitWarnings,
		visitPrimaryAction,
		setSelectedPatientId,
		activePeers,
		summaryText,
		isMobile,
		visitSubViewTab,
		setVisitSubViewTab,
		activeQuadrant,
		setActiveQuadrant,
		activeStamp,
		setActiveStamp,
		activeStampRef,
		selectedToothForMenu,
		setSelectedToothForMenu,
		materialCategory,
		setMaterialCategory,
		selectedSurfaces,
		setSelectedSurfaces,
		isSurfaceMode,
		setIsSurfaceMode,
		isQueueCockpitForced,
		setIsQueueCockpitForced,
		...modalsState,
		loadedTreatmentPlan,
		resolvedVisitId,
		...fastPrintState,
		flushAll,
		handleFinishVisitAction,
		handleTabChange,
		...toothHandlers,
		safeVisitPrimaryAction,
		onAddServiceToTooth,
	};
}
