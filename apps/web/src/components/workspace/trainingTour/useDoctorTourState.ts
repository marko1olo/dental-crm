import { useCallback, useEffect, useRef, useState } from "react";
import { useAppStore } from "../../../store/appStore";
import { useUiSurfaceStore } from "../../../store/uiSurfaceStore";
import {
	CLINICAL_QUEST_TRACKS,
	type QuestProgressState,
	advanceQuestStep,
	getNextTrackId,
	loadQuestProgress,
	saveQuestProgress,
	startQuestTrack,
} from "../ClinicalQuestTourEngine";
import { computeCardPosition } from "./tourCardPosition";
import { useTargetMeasurement } from "./useTargetMeasurement";
import { useTourGlobalEvents } from "./useTourGlobalEvents";
import { useTourActions } from "./useTourActions";

export interface UseDoctorTourStateParams {
	readonly forceOpen?: boolean | undefined;
	readonly forceMobileBottomSheet?: boolean | undefined;
	readonly onClose?: (() => void) | undefined;
	readonly onComplete?: (() => void) | undefined;
}

export function useDoctorTourState({
	forceOpen,
	forceMobileBottomSheet,
	onClose,
	onComplete,
}: UseDoctorTourStateParams) {
	const [progress, setProgress] = useState<QuestProgressState>(() => loadQuestProgress());
	const [isOpen, setIsOpen] = useState<boolean>(() =>
		typeof forceOpen === "boolean" ? forceOpen : false,
	);
	const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() => {
		if (typeof forceMobileBottomSheet === "boolean") return forceMobileBottomSheet;
		if (typeof window === "undefined") return false;
		const touchShell =
			typeof document !== "undefined" &&
			document.documentElement.classList.contains("mobile-touch-shell");
		return window.innerWidth < 768 || touchShell;
	});
	const [isActionSuccessFlash, setIsActionSuccessFlash] = useState<boolean>(false);
	const [isActionNudge, setIsActionNudge] = useState<boolean>(false);
	const cardRef = useRef<HTMLDivElement | null>(null);
	const setCurrentView = useAppStore((s) => s.setCurrentView);

	useEffect(() => {
		if (typeof forceMobileBottomSheet === "boolean") {
			setIsMobileViewport(forceMobileBottomSheet);
			return;
		}
		if (typeof window === "undefined") return;
		const updateViewport = () => {
			const touchShell =
				typeof document !== "undefined" &&
				document.documentElement.classList.contains("mobile-touch-shell");
			setIsMobileViewport(window.innerWidth < 768 || touchShell);
		};
		updateViewport();
		window.addEventListener("resize", updateViewport, { passive: true });
		return () => window.removeEventListener("resize", updateViewport);
	}, [forceMobileBottomSheet]);

	const activeTrack =
		CLINICAL_QUEST_TRACKS.find((t) => t.id === progress.activeTrackId) ??
		CLINICAL_QUEST_TRACKS[0];
	const currentStepIndex = activeTrack
		? Math.min(progress.currentStepIndex, activeTrack.steps.length - 1)
		: 0;
	const currentStep = activeTrack
		? activeTrack.steps[currentStepIndex] ?? activeTrack.steps[0]
		: undefined;
	if (!activeTrack || !currentStep) {
		throw new Error("CLINICAL_QUEST_TRACKS must contain at least one track and step");
	}

	const handleClose = useCallback(() => {
		const updated: QuestProgressState = { ...progress, isTourActive: false };
		saveQuestProgress(updated);
		setProgress(updated);
		setIsOpen(false);
		onClose?.();
	}, [progress, onClose]);

	useEffect(() => {
		if (typeof forceOpen === "boolean") setIsOpen(forceOpen);
	}, [forceOpen]);

	useEffect(() => {
		useUiSurfaceStore.getState().setTrainingTourActive(isOpen);
		return () => {
			useUiSurfaceStore.getState().setTrainingTourActive(false);
		};
	}, [isOpen]);

	const { targetRect } = useTargetMeasurement(isOpen, currentStep, setCurrentView);

	const handleStepAccomplished = useCallback(() => {
		setIsActionSuccessFlash(true);
		setTimeout(() => {
			setIsActionSuccessFlash(false);
			const updated = advanceQuestStep(progress);
			setProgress(updated);
			if (!updated.isTourActive) onComplete?.();
		}, 450);
	}, [progress, onComplete]);

	const handleBackdropNudge = useCallback(() => {
		setIsActionNudge(true);
		setTimeout(() => setIsActionNudge(false), 600);
	}, []);

	useTourGlobalEvents({
		isOpen,
		currentStep,
		cardRef,
		onStartTour: (trackId) => {
			const updated = startQuestTrack(trackId || "solo_doctor");
			setProgress(updated);
			setIsOpen(true);
		},
		onClose: handleClose,
		onStepAccomplished: handleStepAccomplished,
		onBackdropNudge: handleBackdropNudge,
	});

	const actions = useTourActions({
		progress,
		setProgress,
		setIsOpen,
		currentStepIndex,
		currentStep,
		setCurrentView,
		onComplete,
		onClose,
	});

	const cardPositionStyle = computeCardPosition(targetRect);
	const progressPercentage = Math.round(
		((currentStepIndex + 1) / activeTrack.steps.length) * 100,
	);
	const isTrackCompleted = Boolean(
		progress.tracksProgress[activeTrack.id]?.completed && !progress.isTourActive,
	);
	const nextTrackId = getNextTrackId(activeTrack.id);
	const nextTrack = nextTrackId
		? CLINICAL_QUEST_TRACKS.find((t) => t.id === nextTrackId)
		: null;

	return {
		cardRef,
		isOpen,
		isMobileViewport,
		progress,
		activeTrack,
		currentStep,
		currentStepIndex,
		targetRect,
		isActionSuccessFlash,
		isActionNudge,
		cardPositionStyle,
		progressPercentage,
		isTrackCompleted,
		nextTrack,
		handleClose,
		handleStepAccomplished,
		handleBackdropNudge,
		...actions,
	};
}
