import React, { useEffect, useRef, useState } from "react";
import { kopecksToRubles } from "@dental/shared";
import { useVisitStore } from "./store/visitStore";
import { useCopilotStore } from "./store/copilotStore";
import {
	CitoEmergencyIntakeModal,
	type CitoInitialSlotContext,
} from "./components/visit/CitoEmergencyIntakeModal";
import { PricelistStudioModal } from "./components/catalog/PricelistStudioModal";
import { showToast } from "./components/GlobalToast";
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

	const pricelistModalNode = s.isPricelistModalOpen ? (
		<PricelistStudioModal
			key={`visit-pricelist-${s.activePatient?.id || "studio"}`}
			isOpen={s.isPricelistModalOpen}
			onClose={() => s.setIsPricelistModalOpen(false)}
			clinicName={s.dashboard?.clinicSettings?.profile?.clinicName || s.dashboard?.clinicSettings?.profile?.legalName || ""}
			onApplyBundleToVisit={(bundle) => {
				const count = Math.max(1, bundle.items.length);
				const unitKopecks = Math.round(bundle.priceKopecks / count);
				const readProp = (rec: object, key: string): unknown => (key in rec ? Reflect.get(rec, key) : undefined);
				bundle.items.forEach((it: unknown, idx: number) => {
					const obj = typeof it === "object" && it !== null ? it : null;
					const rawTitle = obj ? (readProp(obj, "title") ?? readProp(obj, "name")) : it;
					const title = typeof rawTitle === "string" ? rawTitle : String(rawTitle || "");
					const rawCode = obj ? (readProp(obj, "code") ?? readProp(obj, "code804n")) : undefined;
					const code = typeof rawCode === "string" ? rawCode : "";
					const rawKopecks = obj ? readProp(obj, "priceKopecks") : undefined;
					const kopecks = typeof rawKopecks === "number" ? rawKopecks : unitKopecks;
					const priceRub = kopecksToRubles(kopecks);
					emitClinicEvent("billing:add-item", {
						item: {
							id: `bundle-${bundle.id}-${idx}-${Date.now()}`,
							code804n: code,
							title: title || bundle.title,
							name: title || bundle.title,
							quantity: 1,
							unitPriceRub: priceRub,
							priceRub,
							priceKopecks: kopecks,
							discountRub: 0,
						},
					});
				});
				showToast(`Пакет «${bundle.title}» добавлен в смету`, "success", 2500);
			}}
			onAddServiceToInvoice={(item) => {
				const priceRub = kopecksToRubles(item.priceKopecks);
				emitClinicEvent("billing:add-item", {
					item: {
						id: `pl-${item.id}-${Date.now()}`,
						code804n: item.regulatoryCode || item.serviceCode || "",
						title: item.title,
						name: item.title,
						quantity: 1,
						unitPriceRub: priceRub,
						priceRub,
						priceKopecks: item.priceKopecks,
						discountRub: 0,
					},
				});
				showToast(`Услуга «${item.title}» добавлена`, "success", 2000);
			}}
		/>
	) : null;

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
					onOpenPricelist={() => s.setIsPricelistModalOpen(true)}
					onEmergencyIntake={() => {
						setCitoContext(
							s.activeDoctor?.id ? { doctorUserId: s.activeDoctor.id } : null,
						);
						setIsCitoModalOpen(true);
					}}
				/>
				{citoModalNode}
				{pricelistModalNode}
			</>
		);
	}

	return (
		<>
			{s.isMobile ? (
				<VisitViewMobileLayout s={s} />
			) : (
				<VisitViewDesktopLayout s={s} />
			)}
			{citoModalNode}
			{pricelistModalNode}
		</>
	);
}

export default VisitView;
