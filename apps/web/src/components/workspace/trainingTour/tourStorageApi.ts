import {
	DENTE_TOUR_STORAGE_KEY,
	type QuestStep,
	type QuestTrackId,
	SOLO_DOCTOR_TRACK_STEPS,
	pauseQuestTour,
	startQuestTrack,
} from "../ClinicalQuestTourEngine";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

export { DENTE_TOUR_STORAGE_KEY };
export { pauseQuestTour as pauseDoctorTour };

export type ClinicalTourStep = QuestStep;

export const CLINICAL_TRAINING_STEPS: readonly ClinicalTourStep[] = SOLO_DOCTOR_TRACK_STEPS;

export function startDoctorTour(trackId: QuestTrackId = "solo_doctor"): void {
	if (typeof window === "undefined") return;
	startQuestTrack(trackId);
	emitClinicEvent("ui:start-doctor-tour", { trackId });
}
