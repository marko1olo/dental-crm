import React, { useEffect, useRef, useState } from "react";
import { useVisitStore } from "./store/visitStore";
import { useCopilotStore } from "./store/copilotStore";
import {
	CitoEmergencyIntakeModal,
	type CitoInitialSlotContext,
} from "./components/visit/CitoEmergencyIntakeModal";
import { VisitIntakeCockpit } from "./components/visit/VisitIntakeCockpit";
import { VisitPlanStageHandoffBanner } from "./components/visit/VisitPlanStageHandoffBanner";
import "./styles/VisitView.css";
import "./components/visit/VisitAnamnesisTab.css";

import {
	type VisitViewProps,
	executePolishTranscriptAutonomy,
	executeApplySomaticNormAutonomy,
	executeApplyHygienePresetAutonomy,
	executeApplyAnesthesiaPresetAutonomy,
	useVisitViewState,
} from "./components/visit/view";
import { VisitViewMobileLayout } from "./components/visit/view/VisitViewMobileLayout";
import { VisitViewDesktopLayout } from "./components/visit/view/VisitViewDesktopLayout";
import { emitClinicEvent, onClinicEvent } from "./lib/clinicEventBus";

export type { VisitViewProps };
export {
	executePolishTranscriptAutonomy,
	executeApplySomaticNormAutonomy,
	executeApplyHygienePresetAutonomy,
	executeApplyAnesthesiaPresetAutonomy,
	VisitPlanStageHandoffBanner,
};
export { AnesthesiaQuickBar } from "./components/anesthesia/AnesthesiaQuickBar";
export * from "./components/visit/visitPlanStageHandoff";
export {
	handlePrintMedicalCardFast,
	handlePrintClinicalDiaryFast,
	/** @deprecated Канонический вызов: handlePrintMedicalCardFast («Медицинская карта приёма», Мандаты 8x/8ap) */
	handlePrintForm043uFast,
} from "./components/visit/view";

export function VisitView(rawProps?: Partial<VisitViewProps>) {
	const s = useVisitViewState(rawProps);
	const autoMicTriggeredVisitRef = useRef<string | null>(null);
	const [isCitoModalOpen, setIsCitoModalOpen] = useState(false);
	const [citoContext, setCitoContext] = useState<CitoInitialSlotContext | null>(null);

	useEffect(() => {
		return onClinicEvent("visit:open-cito-intake", (detail) => {
			if (detail && typeof detail === "object") {
				const dateKey = Reflect.get(detail, "dateKey");
				const startsAt = Reflect.get(detail, "startsAt");
				const doctorUserId = Reflect.get(detail, "doctorUserId");
				const chairId = Reflect.get(detail, "chairId");
				setCitoContext({
					dateKey: typeof dateKey === "string" ? dateKey : undefined,
					startsAt: typeof startsAt === "string" ? startsAt : undefined,
					doctorUserId:
						typeof doctorUserId === "string" ? doctorUserId : s.activeDoctor?.id,
					chairId: typeof chairId === "string" ? chairId : undefined,
				});
			} else {
				setCitoContext(
					s.activeDoctor?.id ? { doctorUserId: s.activeDoctor?.id } : null,
				);
			}
			setIsCitoModalOpen(true);
		});
	}, [s.activeDoctor?.id]);

	// Zero-Leak Draft (Мандаты 8zq/8bn): очистка черновика визита при unmount
	useEffect(() => {
		return () => {
			useVisitStore.getState().resetDraft();
		};
	}, []);

	// Автоматический старт микрофона при открытии приёма согласно настройке Копайлота
	useEffect(() => {
		if (typeof window === "undefined") return;
		if (!s.activePatient || s.isQueueCockpitForced) return;
		const visitKey = s.activeAppointment?.id || s.activePatient.id;
		if (!visitKey || autoMicTriggeredVisitRef.current === visitKey) return;
		if (!useCopilotStore.getState().settings.autoMicOnAppointmentOpen) return;
		autoMicTriggeredVisitRef.current = visitKey;
		emitClinicEvent("voice:open", { source: "auto_mic_appointment", visitKey });
	}, [s.activePatient, s.activeAppointment?.id, s.isQueueCockpitForced]);

	const citoModalNode = (
		<CitoEmergencyIntakeModal
			open={isCitoModalOpen}
			onClose={() => setIsCitoModalOpen(false)}
			dashboard={s.dashboard}
			initialContext={
				citoContext ?? (s.activeDoctor?.id ? { doctorUserId: s.activeDoctor.id } : null)
			}
			onSuccess={(result) => {
				s.setIsQueueCockpitForced(false);
				s.setSelectedPatientId?.(result.patient.id);
				setIsCitoModalOpen(false);
			}}
		/>
	);

	if (!s.activePatient || s.isQueueCockpitForced) {
		const handleSelect = (id: string) => {
			s.setIsQueueCockpitForced(false);
			s.setSelectedPatientId?.(id);
		};
		return (
			<>
				<VisitIntakeCockpit
					dashboard={s.dashboard}
					activeDoctor={s.activeDoctor}
					onSelectPatient={handleSelect}
					onEmergencyIntake={() => {
						setCitoContext(
							s.activeDoctor?.id ? { doctorUserId: s.activeDoctor.id } : null,
						);
						setIsCitoModalOpen(true);
					}}
				/>
				{citoModalNode}
			</>
		);
	}

	if (s.isMobile) {
		return (
			<>
				<VisitViewMobileLayout s={s} />
				{citoModalNode}
			</>
		);
	}

	return (
		<>
			<VisitViewDesktopLayout s={s} />
			{citoModalNode}
		</>
	);
}

export default VisitView;
