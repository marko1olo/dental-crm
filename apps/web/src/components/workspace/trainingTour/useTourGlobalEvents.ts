import { useEffect } from "react";
import { isActionTriggerSatisfied } from "../ClinicalQuestTourEngine";
import { ALL_QUEST_TRACK_IDS, type QuestStep, type QuestTrackId } from "../trainingTourModules/trainingTourTypes";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { clientLogger } from "../../../services/logging/clientLogger";

function parseQuestTrackId(value: unknown): QuestTrackId | undefined {
	if (typeof value !== "string") return undefined;
	return ALL_QUEST_TRACK_IDS.find((id) => id === value);
}

export interface UseTourGlobalEventsParams {
	readonly isOpen: boolean;
	readonly currentStep: QuestStep | null;
	readonly cardRef: React.RefObject<HTMLDivElement | null>;
	readonly onStartTour: (trackId?: QuestTrackId) => void;
	readonly onClose: () => void;
	readonly onStepAccomplished: () => void;
	readonly onBackdropNudge: () => void;
}

export function useTourGlobalEvents({
	isOpen,
	currentStep,
	cardRef,
	onStartTour,
	onClose,
	onStepAccomplished,
	onBackdropNudge,
}: UseTourGlobalEventsParams) {
	useEffect(() => {
		const unsubStart = onClinicEvent("ui:start-doctor-tour", (detail) => {
			const trackId =
				detail && typeof detail === "object" && "trackId" in detail
					? parseQuestTrackId(detail.trackId)
					: undefined;
			onStartTour(trackId);
		});
		const unsubClose = onClinicEvent("ui:close-modals", () => {
			onClose();
		});
		return () => {
			unsubStart();
			unsubClose();
		};
	}, [onStartTour, onClose]);

	useEffect(() => {
		if (!isOpen || !currentStep) return;
		const trigger = currentStep.actionTrigger;
		const handleGlobalClick = (e: MouseEvent) => {
			try {
				const sel = currentStep.targetSelector;
				const fb = currentStep.fallbackTargetSelector;
				const targetEl = document.querySelector<HTMLElement>(sel) || (fb ? document.querySelector<HTMLElement>(fb) : null);
				if (targetEl && e.target instanceof Node && (targetEl === e.target || targetEl.contains(e.target))) {
					if (isActionTriggerSatisfied(trigger, { type: "click" })) onStepAccomplished();
				}
			} catch (err: unknown) {
				clientLogger.warn("[trainingTour] Global click target match failed", err);
			}
		};
		const handleGlobalKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.preventDefault();
				e.stopPropagation();
				onClose();
				return;
			}
			if (isActionTriggerSatisfied(trigger, { type: "keydown", key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey })) {
				onStepAccomplished();
			}
		};
		const unsubQuestAction = onClinicEvent("ui:quest-action-completed", (detail) => {
			const stepId =
				detail && typeof detail === "object" && "stepId" in detail && typeof detail.stepId === "string"
					? detail.stepId
					: undefined;
			if (stepId === currentStep.id) onStepAccomplished();
		});
		window.addEventListener("click", handleGlobalClick, true);
		window.addEventListener("keydown", handleGlobalKeyDown, true);
		return () => {
			window.removeEventListener("click", handleGlobalClick, true);
			window.removeEventListener("keydown", handleGlobalKeyDown, true);
			unsubQuestAction();
		};
	}, [isOpen, currentStep, onClose, onStepAccomplished]);

	useEffect(() => {
		if (!isOpen) return;
		const handlePointerDown = (e: MouseEvent | TouchEvent) => {
			if (!cardRef.current || (e.target instanceof Node && cardRef.current.contains(e.target))) return;
			try {
				const sel = currentStep?.targetSelector;
				const fb = currentStep?.fallbackTargetSelector;
				const el = sel ? (document.querySelector<HTMLElement>(sel) || (fb ? document.querySelector<HTMLElement>(fb) : null)) : null;
				if (el && e.target instanceof Node && (el === e.target || el.contains(e.target))) return;
			} catch (err: unknown) {
				clientLogger.warn("[trainingTour] PointerDown target match failed", err);
			}
			onBackdropNudge();
		};
		const timer = setTimeout(() => {
			document.addEventListener("mousedown", handlePointerDown);
			document.addEventListener("touchstart", handlePointerDown);
		}, 100);
		return () => {
			clearTimeout(timer);
			document.removeEventListener("mousedown", handlePointerDown);
			document.removeEventListener("touchstart", handlePointerDown);
		};
	}, [isOpen, currentStep, cardRef, onBackdropNudge]);
}
