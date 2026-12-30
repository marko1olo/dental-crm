import type React from "react";
import { useCallback, useRef } from "react";
import { resolveTeethRange } from "@dental/shared";
import { useAppStore } from "../../store/appStore";
import {
	calculateToothMenuCoordinates,
	getSafeBoundingRect,
} from "./odontogramGeometryUtils";
import type { UseOdontogramToothClickHandlerParams } from "./toothClickHandlerTypes";
import type { ToothData } from "./ToothChart";
import { useOdontogramApplyToothState } from "./useOdontogramApplyToothState";

export * from "./toothClickHandlerTypes";

export function useOdontogramToothClickHandler({
	selectedTeeth,
	setSelectedTeeth,
	activeSurfaces,
	setActiveSurfaces,
	isMultiSelectMode,
	odontogramUseSurfaces,
	setMenuConfig,
	setRadialMenuData,
	teethDataRef,
	updateToothState,
	patientId,
	catalog,
}: UseOdontogramToothClickHandlerParams) {
	// Keep fast-changing selection arrays in refs so handleToothClick reference stays 100% stable
	// across 1-tooth selection clicks and all 31 untouched Wheeler 2.5D cells skip re-render.
	const selectedTeethRef = useRef(selectedTeeth);
	selectedTeethRef.current = selectedTeeth;
	const activeSurfacesRef = useRef(activeSurfaces);
	activeSurfacesRef.current = activeSurfaces;

	const handleToothClick = useCallback(
		(
			arg1: number | React.MouseEvent,
			arg2?: DOMRect | number,
			surface?: string,
			eventOrModifier?: React.MouseEvent | boolean,
		) => {
			const { num: toothNumber, safeRect: rect } = getSafeBoundingRect(
				arg1,
				arg2,
			);
			if (!toothNumber) return;
			useAppStore.getState().setActiveTooth(toothNumber);

			const coords = calculateToothMenuCoordinates(rect, toothNumber);
			const currentSelectedTeeth = selectedTeethRef.current;
			const currentActiveSurfaces = activeSurfacesRef.current;

			const mouseEv =
				typeof arg1 === "object" &&
				arg1 !== null &&
				("shiftKey" in arg1 || "ctrlKey" in arg1 || "metaKey" in arg1)
					? arg1
					: typeof eventOrModifier === "object" &&
							eventOrModifier !== null &&
							("shiftKey" in eventOrModifier ||
								"ctrlKey" in eventOrModifier ||
								"metaKey" in eventOrModifier)
						? eventOrModifier
						: null;

			const isShift = Boolean(mouseEv?.shiftKey);
			const isCtrlOrMeta = Boolean(
				mouseEv?.ctrlKey || mouseEv?.metaKey || eventOrModifier === true,
			);

			if (isShift) {
				const lastTooth =
					currentSelectedTeeth.length > 0
						? currentSelectedTeeth[currentSelectedTeeth.length - 1]
						: toothNumber;
				if (lastTooth && lastTooth !== toothNumber) {
					const range = resolveTeethRange(lastTooth, toothNumber);
					const combined = Array.from(new Set([...currentSelectedTeeth, ...range]));
					setSelectedTeeth(combined);
					if (setMenuConfig) setMenuConfig(null);
					return;
				}
			}

			if (isMultiSelectMode || isCtrlOrMeta) {
				const next = currentSelectedTeeth.includes(toothNumber)
					? currentSelectedTeeth.filter((t) => t !== toothNumber)
					: [...currentSelectedTeeth, toothNumber];
				setSelectedTeeth(next);
				if (setMenuConfig) setMenuConfig(null);
			} else {
				let currentSurfaces = !currentSelectedTeeth.includes(toothNumber)
					? []
					: surface
						? [...currentActiveSurfaces]
						: [];
				if (surface && odontogramUseSurfaces) {
					currentSurfaces = currentSurfaces.includes(surface)
						? currentSurfaces.filter((s) => s !== surface)
						: [...currentSurfaces, surface];
				}
				setSelectedTeeth([toothNumber]);
				setActiveSurfaces(currentSurfaces);
				if (setMenuConfig) setMenuConfig(null);

				const currentTooth = teethDataRef.current?.find(
					(t: ToothData) => t.toothNumber === toothNumber,
				);
				setRadialMenuData({
					toothNumber,
					anchorRect: {
						x: rect.left,
						y: rect.top,
						width: rect.width || 48,
						height: rect.height || 90,
					},
					currentState: currentTooth?.state ?? "Healthy",
					concurrentLayers: currentTooth?.concurrentLayers,
					surfaces: currentSurfaces.length > 0 ? currentSurfaces : undefined,
				});
			}
		},
		[
			setSelectedTeeth,
			setActiveSurfaces,
			isMultiSelectMode,
			odontogramUseSurfaces,
			setMenuConfig,
			setRadialMenuData,
			teethDataRef,
		],
	);

	const handleApplyToothState = useOdontogramApplyToothState({
		selectedTeeth,
		activeSurfaces,
		updateToothState,
		patientId,
		catalog,
		setRadialMenuData,
		setMenuConfig,
	});

	return { handleToothClick, handleApplyToothState };
}
