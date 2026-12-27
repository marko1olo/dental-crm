import { isPrimaryTooth } from "@dental/shared";
import type React from "react";
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { triggerHaptic } from "../../native/mobileBridge";
import { usePatientStore } from "../../store/patientStore";
import type { ToothState } from "./ToothChart";
import { ToothRadialMobileSheet } from "./ToothRadialMobileSheet";
import { buildPrimaryRadialItems, buildSecondaryRadialItems } from "./radialMenu/radialMenuPresets";
import type { RadialMenuItem, ToothRadialMenuProps } from "./radialMenu/radialMenuTypes";
import { ToothRadialFooterActions } from "./radialMenu/ToothRadialFooterActions";
import { ToothRadialHeader } from "./radialMenu/ToothRadialHeader";
import { ToothRadialLayersPanel } from "./radialMenu/ToothRadialLayersPanel";
import { ToothRadialPrimaryGrid } from "./radialMenu/ToothRadialPrimaryGrid";
import { ToothRadialResorptionBar } from "./radialMenu/ToothRadialResorptionBar";
import { ToothRadialSecondaryAccordion } from "./radialMenu/ToothRadialSecondaryAccordion";
import { ToothRadialSurfaceBar } from "./radialMenu/ToothRadialSurfaceBar";
import { useRadialKeyboardAndGestures } from "./radialMenu/useRadialKeyboardAndGestures";
import { useToothScanThumbnail } from "./radialMenu/useToothScanThumbnail";

export type { RadialMenuItem, ToothRadialMenuProps };

export const ToothRadialMenu: React.FC<ToothRadialMenuProps> = ({
	toothNumber, anchorRect, currentState = "Healthy", concurrentLayers, iropz, surfaces, selectedTeeth,
	onSelectState, onRemoveLayer, onAddSupernumerary, onToggleDualPair,
	onSelectSurfaces, onOpenEndo, onOpenTherapy, onAddToInvoice, onClose,
}) => {
	const isTouchOrMobile = typeof window !== "undefined" && (window.innerWidth <= 768 || (window.innerWidth <= 1024 && ("ontouchstart" in window || (Boolean(navigator.maxTouchPoints) && navigator.maxTouchPoints > 0))));
	const selectedPatientId = usePatientStore((s) => s.selectedPatientId);
	const [isMoreStatusesOpen, setIsMoreStatusesOpen] = useState(false);
	const [layerMode, setLayerMode] = useState<"stack" | "replace">("stack");
	const [selectedSurfaces, setSelectedSurfaces] = useState<string[]>(() => (surfaces ? [...surfaces] : []));
	const isPrimary = isPrimaryTooth(toothNumber);
	const selectedTeethCount = selectedTeeth?.length;

	const primaryItems = useMemo(() => buildPrimaryRadialItems(isPrimary), [isPrimary]);
	const secondaryItems = useMemo(() => buildSecondaryRadialItems(), []);
	const allItems = useMemo(() => [...primaryItems, ...secondaryItems], [primaryItems, secondaryItems]);

	const { toothScanThumbnail, scanLoadError, retryLoadScan, handleOpenRvg } = useToothScanThumbnail(toothNumber, selectedPatientId);
	const handleSelectStateWithHaptic = (state: ToothState, surfs?: readonly string[], subType?: string) => {
		triggerHaptic("success");
		const shouldStack = layerMode === "stack" && state !== "Healthy" && state !== "Missing";
		onSelectState(state, surfs, {
			layerMode: shouldStack ? "stack" : "replace",
			keepMenuOpen: shouldStack,
			...(subType ? { subType } : {}),
		});
		if (!shouldStack) {
			onClose();
		}
	};

	const gestures = useRadialKeyboardAndGestures(onClose, allItems, selectedSurfaces, surfaces, handleSelectStateWithHaptic);
	const vw = typeof window !== "undefined" ? window.innerWidth : 1440;
	const vh = typeof window !== "undefined" ? window.innerHeight : 900;
	const clampedX = vw < 472 ? Math.max(12, Math.round(vw / 2)) : Math.max(236, Math.min(vw - 236, anchorRect.x + anchorRect.width / 2));
	const clampedY = vh < 660 ? Math.max(12, Math.round(vh / 2)) : Math.max(330, Math.min(vh - 330, anchorRect.y + anchorRect.height / 2));

	const content = (
		<div
			data-fullscreen-backdrop="true"
			className={`radial-tooth-menu-overlay fixed inset-0 z-[var(--z-modal-popover,150)] pointer-events-auto animate-fadeIn ${isTouchOrMobile ? "flex flex-col justify-end p-0 sm:p-4" : ""}`}
			style={{ backgroundColor: "rgba(15, 23, 42, 0.45)", backdropFilter: "blur(3px)" }}
			data-testid="tooth-radial-menu-overlay"
			onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
		>
			{isTouchOrMobile ? (
				<ToothRadialMobileSheet
					menuRef={gestures.menuRef} dragOffsetY={gestures.dragOffsetY} isDraggingSheet={gestures.isDraggingSheet}
					handleSheetTouchStart={gestures.handleSheetTouchStart} handleSheetTouchMove={gestures.handleSheetTouchMove} handleSheetTouchEnd={gestures.handleSheetTouchEnd}
					toothNumber={toothNumber} currentState={currentState} concurrentLayers={concurrentLayers}
					layerMode={layerMode} onLayerModeChange={setLayerMode}
					onRemoveLayer={onRemoveLayer} onAddSupernumerary={onAddSupernumerary} onToggleDualPair={onToggleDualPair}
					items={allItems}
					selectedSurfaces={selectedSurfaces} surfaces={surfaces} selectedTeeth={selectedTeeth} setSelectedSurfaces={setSelectedSurfaces}
					onSelectSurfaces={onSelectSurfaces} toggleSurface={(s) => setSelectedSurfaces((p) => p.includes(s) ? p.filter((x) => x !== s) : [...p, s])}
					handleSelectStateWithHaptic={handleSelectStateWithHaptic} onSelectState={onSelectState} iropz={iropz}
					onOpenTherapy={onOpenTherapy} onAddToInvoice={onAddToInvoice} onOpenEndo={onOpenEndo}
					toothScanThumbnail={toothScanThumbnail} scanLoadError={scanLoadError} onRetryLoadScan={retryLoadScan} onOpenRvg={() => handleOpenRvg(onClose)} onClose={onClose}
				/>
			) : (
				<div
					ref={gestures.menuRef}
					className="tooth-desktop-popover absolute select-none flex flex-col rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-2xl p-3 gap-2 text-[var(--ink)] overflow-y-auto"
					style={{ left: `${clampedX}px`, top: `${clampedY}px`, width: "448px", maxHeight: "min(700px, calc(100dvh - 24px))", transform: "translate(-50%, -50%)", boxShadow: "0 24px 48px -12px rgba(0, 0, 0, 0.45), 0 0 0 1px var(--line)" }}
					role="dialog" aria-label={`Клиническое меню зуба ${toothNumber}`} onClick={(e) => e.stopPropagation()}
				>
					<ToothRadialHeader toothNumber={toothNumber} currentState={currentState} onClose={onClose} selectedTeethCount={selectedTeethCount} />
					<ToothRadialLayersPanel
						toothNumber={toothNumber}
						layerMode={layerMode}
						onLayerModeChange={setLayerMode}
						concurrentLayers={concurrentLayers}
						onRemoveLayer={onRemoveLayer}
						onAddSupernumerary={onAddSupernumerary}
						onToggleDualPair={onToggleDualPair}
					/>
					<ToothRadialSurfaceBar isPrimary={isPrimary} selectedSurfaces={selectedSurfaces} setSelectedSurfaces={setSelectedSurfaces} onSelectSurfaces={onSelectSurfaces} />
					<ToothRadialPrimaryGrid primaryItems={primaryItems} currentState={currentState} selectedSurfaces={selectedSurfaces} surfaces={surfaces} onSelectWithHaptic={handleSelectStateWithHaptic} selectedTeethCount={selectedTeethCount} />
					<ToothRadialSecondaryAccordion secondaryItems={secondaryItems} currentState={currentState} selectedSurfaces={selectedSurfaces} surfaces={surfaces} onSelectWithHaptic={handleSelectStateWithHaptic} isOpen={isMoreStatusesOpen} setIsOpen={setIsMoreStatusesOpen} selectedTeethCount={selectedTeethCount} />
					<ToothRadialResorptionBar isPrimary={isPrimary} iropz={iropz} currentState={currentState} onSelectState={onSelectState} onClose={onClose} />
					<ToothRadialFooterActions toothNumber={toothNumber} currentState={currentState} toothScanThumbnail={toothScanThumbnail} scanLoadError={scanLoadError} onRetryLoadScan={retryLoadScan} onOpenRvg={() => handleOpenRvg(onClose)} onOpenTherapy={onOpenTherapy} onAddToInvoice={onAddToInvoice} onOpenEndo={onOpenEndo} onClose={onClose} />
				</div>
			)}
		</div>
	);

	return typeof document !== "undefined" ? createPortal(content, document.body) : content;
};

export { ToothRadialMenu as RadialToothMenu, ToothRadialMenu as ToothClinicalPopover };
