import { clientLogger } from "../../../../services/logging/clientLogger.js";
import type { RoadmapStageData } from "../types.js";
import { emitClinicEvent } from "../../../../lib/clinicEventBus";
import { buildScheduleQuickBookingDraftStorageKey } from "../../../../lib/orgScope";
import { navigateClinicHash } from "../../../../router/hashRouteBus";
import { useModalOrchestratorStore } from "../../../../store/modalOrchestratorStore";

export interface RoadmapBookingParams {
	readonly stage: RoadmapStageData;
	readonly patientId?: string | undefined;
	readonly effectivePatientName: string;
	readonly planId?: string | undefined;
	readonly effectivePlanNumber?: string | undefined;
	readonly onBookStage?: ((stage: RoadmapStageData) => void) | undefined;
	readonly onSelectStage?: ((stage: RoadmapStageData) => void) | undefined;
	readonly onBookStageSlot?: ((stageNumber: number, stage: RoadmapStageData) => void) | undefined;
}

export function dispatchRoadmapBooking(params: RoadmapBookingParams) {
	const {
		stage,
		patientId,
		effectivePatientName,
		planId,
		effectivePlanNumber,
		onBookStage,
		onSelectStage,
		onBookStageSlot,
	} = params;

	onBookStage?.(stage);
	onSelectStage?.(stage);
	onBookStageSlot?.(stage.stageNumber, stage);

	if (typeof window === "undefined") return;

	const estimatedMins =
		stage.procedures && stage.procedures.length > 0
			? Math.min(120, Math.max(30, stage.procedures.length * 20))
			: 30;

	const bookingDetail = {
		treatmentPlanId: planId || (effectivePlanNumber ? `PLAN-${effectivePlanNumber}` : undefined),
		planId: planId || (effectivePlanNumber ? `PLAN-${effectivePlanNumber}` : undefined),
		patientId: patientId || undefined,
		patientName: effectivePatientName,
		patientFullName: effectivePatientName,
		stageId: stage.stageKind || String(stage.stageNumber),
		stageNumber: stage.stageNumber,
		stageTitle: stage.titleRu,
		timelineRu: stage.timelineRu,
		services: stage.procedures,
		items: stage.procedures,
		procedures: stage.procedures,
		reason: `Этап ${stage.stageNumber}: ${stage.titleRu}`,
		estimatedDurationMinutes: estimatedMins,
		durationMinutes: estimatedMins,
	};

	try {
		window.localStorage.setItem(buildScheduleQuickBookingDraftStorageKey(), JSON.stringify(bookingDetail));
	} catch (e) {
		clientLogger.warn("[RoadmapBooking] Ошибка сохранения черновика быстрой записи в localStorage", e, { module: "TreatmentPlans" });
	}

	emitClinicEvent("schedule:book-stage-appointment", bookingDetail);
	emitClinicEvent("schedule:quick-appointment-draft", bookingDetail);
	useModalOrchestratorStore.getState().openStudio({ kind: "quick_booking" });
	navigateClinicHash({
		view: "schedule",
		...(patientId ? { patientId } : {}),
		preserveParams: true,
	});
}
