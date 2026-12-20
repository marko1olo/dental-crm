import { useState, useEffect, useMemo, useRef } from "react";
import { isPrimaryTooth, calculateAge } from "@dental/shared";
import type { ToothData, ToothState } from "../../odontogram/ToothChart";
import { getToothAnatomicalNameRu, getToothFolkAndAnatomicalNameRu } from "../../../lib/clinicalProtocols";
import { showToast } from "../../GlobalToast";
import { SoundFeedbackService } from "../../../services/audio/SoundFeedbackService";
import {
	getSuggestedRecallForToothState,
	type WarmAccordionSection,
	type ToothContextDrawerProps,
} from "./toothDrawerTypes";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import { onClinicEvent } from "../../../lib/clinicEventBus";

interface OdontogramEventDetailItem {
	readonly toothNumber?: number | string | undefined;
	readonly state?: ToothState | undefined;
}

export function executeToothRecallAction(params: {
	readonly toothNumber: number;
	readonly currentState: ToothState;
	readonly onSetRecall?: ToothContextDrawerProps["onSetRecall"];
}) {
	const suggestedRecall = getSuggestedRecallForToothState(params.currentState);
	if (params.onSetRecall) {
		params.onSetRecall(params.toothNumber, suggestedRecall.cycle, suggestedRecall.months);
	} else {
		useModalOrchestratorStore.getState().openStudio({ kind: "recalls" });
	}
	showToast(`Назначен вызов по зубу #${params.toothNumber}: ${suggestedRecall.label}`, "success", 3000);
	SoundFeedbackService.getInstance().playActionSuccess();
	return suggestedRecall;
}

export function useToothDrawerState({
	isOpen,
	onClose,
	toothNumber,
	toothData,
	patient,
	onUpdateTooth,
	onUpdateToothStatus,
	onSetRecall,
	initialSection,
}: ToothContextDrawerProps) {
	const calculatedAge = patient?.birthDate ? calculateAge(patient.birthDate) : undefined;
	const isPediatricTooth = isPrimaryTooth(toothNumber) || (patient?.ageYears !== undefined && patient.ageYears < 14) || (calculatedAge !== undefined && calculatedAge < 14);
	const [currentState, setCurrentState] = useState<ToothState>(toothData?.state ?? "Healthy");
	const currentStateRef = useRef<ToothState>(currentState);
	currentStateRef.current = currentState;
	const isHandlingExternalEventRef = useRef<boolean>(false);

	useEffect(() => {
		if (toothData?.state) setCurrentState(toothData.state);
	}, [toothData?.state]);

	useEffect(() => {
		return onClinicEvent("odontogram:update", (rawDetail) => {
			if (isHandlingExternalEventRef.current || !rawDetail || typeof rawDetail !== "object") return;
			const statesRaw =
				"states" in rawDetail && Array.isArray(rawDetail.states)
					? rawDetail.states
					: [rawDetail];
			const match = statesRaw.find(
				(s): s is OdontogramEventDetailItem =>
					Boolean(s && typeof s === "object" && "toothNumber" in s && Number(s.toothNumber) === toothNumber),
			);
			if (match?.state && match.state !== currentStateRef.current) {
				isHandlingExternalEventRef.current = true;
				try {
					setCurrentState(match.state);
					onUpdateTooth?.(toothNumber, { state: match.state });
					onUpdateToothStatus?.(toothNumber, match.state);
				} finally {
					isHandlingExternalEventRef.current = false;
				}
			}
		});
	}, [toothNumber, onUpdateTooth, onUpdateToothStatus]);

	const suggestedRecall = useMemo(() => getSuggestedRecallForToothState(currentState), [currentState]);

	const handleTriggerRecall = () => {
		executeToothRecallAction({
			toothNumber,
			currentState,
			onSetRecall,
		});
	};

	const handleQuickStateSelect = (newState: ToothState) => {
		setCurrentState(newState);
		const existingSurfaces = toothData?.surfaces;
		const existingClin = toothData?.clinicalData;
		onUpdateTooth?.(toothNumber, {
			state: newState,
			...(existingSurfaces && existingSurfaces.length > 0 ? { surfaces: [...existingSurfaces] } : {}),
			...(existingClin ? { clinicalData: existingClin } : {}),
		});
		onUpdateToothStatus?.(toothNumber, newState);
	};

	const [activeSection, setActiveSection] = useState<WarmAccordionSection>(initialSection ?? (isPediatricTooth ? "pediatric" : "surfaces_endo"));

	useEffect(() => {
		if (isPediatricTooth && !initialSection) setActiveSection("pediatric");
	}, [isPediatricTooth, toothNumber, initialSection]);

	useEffect(() => {
		if (!isOpen) return;
		const handleKeyDown = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [isOpen, onClose]);

	const anatomicalName = useMemo(() => getToothAnatomicalNameRu(toothNumber), [toothNumber]);
	const folkAndAnatomical = useMemo(() => getToothFolkAndAnatomicalNameRu(toothNumber), [toothNumber]);

	const toggleSection = (section: WarmAccordionSection) => {
		setActiveSection((prev) => (prev === section ? null : section));
	};

	return {
		isPediatricTooth,
		currentState,
		suggestedRecall,
		handleTriggerRecall,
		handleQuickStateSelect,
		activeSection,
		setActiveSection,
		toggleSection,
		anatomicalName,
		folkAndAnatomical,
	};
}
