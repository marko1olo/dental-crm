import { isValidOdontogramToothNumber, parseStrictInteger } from "@dental/shared";
import type React from "react";
import { useEffect } from "react";
import { showToast } from "../GlobalToast";
import type { OdontogramQuadrantId, ToothState } from "./ToothChart";
import { useGlobalVoiceListener } from "./useGlobalVoiceListener";
import { onClinicEvent } from "../../lib/clinicEventBus";

export interface UseOdontogramContainerVoiceAndEventsParams {
	readonly activeStampTool: ToothState | null;
	readonly setActiveStampTool: React.Dispatch<
		React.SetStateAction<ToothState | null>
	>;
	readonly isMoreMenuOpen: boolean;
	readonly setIsMoreMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
	readonly setIsVoiceListening: React.Dispatch<React.SetStateAction<boolean>>;
	readonly setVoiceInterimText: React.Dispatch<React.SetStateAction<string>>;
	readonly onQuadrantChange?:
		| ((quadrant: OdontogramQuadrantId) => void)
		| undefined;
	readonly onQuickStateChange?:
		| ((
				targets: number[],
				state: ToothState,
				surfaces?: readonly string[] | undefined,
		  ) => void)
		| undefined;
	readonly onTogglePerio?: (() => void) | undefined;
	readonly isPerioOpen?: boolean | undefined;
	readonly setIsOrthoCephOpen: React.Dispatch<React.SetStateAction<boolean>>;
	readonly setOrthoDrawerTooth: React.Dispatch<
		React.SetStateAction<number | null>
	>;
	readonly selectedTeeth: number[];
	readonly pediatricMode?: boolean | undefined;
}

export function useOdontogramContainerVoiceAndEvents(
	params: UseOdontogramContainerVoiceAndEventsParams,
) {
	const {
		activeStampTool,
		setActiveStampTool,
		isMoreMenuOpen,
		setIsMoreMenuOpen,
		setOrthoDrawerTooth,
		selectedTeeth,
	} = params;

	useEffect(() => {
		const handleGlobalKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				if (activeStampTool) setActiveStampTool(null);
				if (isMoreMenuOpen) setIsMoreMenuOpen(false);
			}
		};
		window.addEventListener("keydown", handleGlobalKeyDown);
		return () => window.removeEventListener("keydown", handleGlobalKeyDown);
	}, [activeStampTool, isMoreMenuOpen, setActiveStampTool, setIsMoreMenuOpen]);

	useEffect(() => {
		return onClinicEvent("odontogram:open-orthopedics-panel", (detail) => {
			const toothNum =
				detail && typeof detail === "object" && "toothNumber" in detail ? detail.toothNumber : undefined;
			const parsedEventTooth = parseStrictInteger(toothNum);
			const tooth =
				parsedEventTooth !== null && isValidOdontogramToothNumber(parsedEventTooth)
					? parsedEventTooth
					: selectedTeeth[0] !== undefined && isValidOdontogramToothNumber(selectedTeeth[0])
						? selectedTeeth[0]
						: null;
			if (tooth === null) {
				showToast("Выберите зуб на формуле", "warning", 3000);
			}
			setOrthoDrawerTooth(tooth);
		});
	}, [selectedTeeth, setOrthoDrawerTooth]);

	useGlobalVoiceListener(params);
}
