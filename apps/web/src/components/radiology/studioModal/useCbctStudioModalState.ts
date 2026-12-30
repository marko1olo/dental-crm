/**
 * useCbctStudioModalState.ts — thin Layer 5 facade coordinating state hooks for the 3D CBCT Studio modal.
 * Preserves 100% return-key parity, hook ordering, and pure helper re-exports.
 *
 * Delegates to acyclic DAG modules under `./state/`:
 * - `modalStatePureHelpers.ts` (Layer 1: trough presets & dual mandibular nerve helpers, 0 React deps)
 * - `useCbctWindowAndDisplayState.ts` (Layer 3: volume lifecycle, doctor defaults, scoped W/L, filters)
 * - `useCbctArchAndMeasurementsState.ts` (Layer 3: arch/trough, cross-sections, measurements, canvas refs)
 * - `useCbctImplantTelemetry.ts` (Layer 3: implant planning, dual nerve canals, HU/Misch, 6-DOF axis)
 */

import { useRef, useState } from "react";
import type { CbctVoxelVolume, ObliqueRotationAngles, Point3D, CbctViewportType } from "../cbctMprMath";
import { DEFAULT_OBLIQUE_ROTATION } from "../cbctMprMath";
import type { AlveolarRidgeCaliperMeasurement } from "../cbctCaliperNerveMath";
import type { CbctToolMode } from "../CbctLeftToolDock";
import type { StudioMode, ViewLayoutMode } from "../mpr/cbctStudioTypes";
import { useCbctArchAndMeasurementsState } from "./state/useCbctArchAndMeasurementsState";
import { useCbctImplantTelemetry } from "./state/useCbctImplantTelemetry";
import { useCbctWindowAndDisplayState } from "./state/useCbctWindowAndDisplayState";

export {
	computeDualNerveTotalLengthMm,
	createInitialDualNerveCanalsState,
	getActiveSideNervePoints,
	resolveFixedPanoTroughPreset,
	resolveVariableTroughThicknessMm,
	updateDualNerveCanalPoints,
	type DualNerveCanalsState,
	type PanoTroughPreset,
} from "./state/modalStatePureHelpers";

export interface UseCbctStudioModalStateProps {
	readonly initialStudioMode?: StudioMode | undefined;
	readonly initialSidebarOpen?: boolean | undefined;
	readonly initialCaliper?: AlveolarRidgeCaliperMeasurement | null | undefined;
	readonly initialViewLayout?: ViewLayoutMode | undefined;
	readonly initialVolume?: CbctVoxelVolume | null | undefined;
	readonly initialTool?: CbctToolMode | undefined;
	readonly initialNervePoints?: readonly Point3D[] | undefined;
	readonly patientName?: string | undefined;
	readonly patientId?: string | undefined;
}

export function useCbctStudioModalState({
	initialStudioMode,
	initialSidebarOpen,
	initialCaliper,
	initialViewLayout,
	initialVolume,
	initialTool,
	initialNervePoints,
	patientName,
	patientId,
}: UseCbctStudioModalStateProps) {
	const resolvedInitialMode: StudioMode = initialStudioMode ?? "diagnostic";
	const [studioMode, setStudioMode] = useState<StudioMode>(resolvedInitialMode);
	const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(
		initialSidebarOpen ??
			(typeof window !== "undefined" &&
				window.innerWidth >= 768 &&
				(resolvedInitialMode === "implant" || resolvedInitialMode === "endo")),
	);
	const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
	const [activeCaliper, setActiveCaliper] = useState<AlveolarRidgeCaliperMeasurement | null>(initialCaliper ?? null);
	const [viewLayout, setViewLayout] = useState<ViewLayoutMode>(initialViewLayout ?? "quad_view");
	const [maximizedViewport, setMaximizedViewport] = useState<CbctViewportType | null>(null);
	const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
	const [isStudioMenuOpen, setIsStudioMenuOpen] = useState<boolean>(false);
	const studioMenuRef = useRef<HTMLDivElement | null>(null);
	const [isUnsharpActive, setIsUnsharpActive] = useState<boolean>(false);
	const [isComparisonSplitOpen, setIsComparisonSplitOpen] = useState<boolean>(false);
	const [activeTool, setActiveTool] = useState<CbctToolMode>(() => initialTool ?? "crosshair");
	const [activeViewport, setActiveViewport] = useState<CbctViewportType>("axial");
	const [patientDisplayName, setPatientDisplayName] = useState<string>(patientName || "3D КЛКТ исследование");
	const [crosshairMm, setCrosshairMm] = useState<Point3D>({ x: 0, y: 0, z: 0 });
	const [obliqueAngles, setObliqueAngles] = useState<ObliqueRotationAngles>(DEFAULT_OBLIQUE_ROTATION);
	const [mobileActiveTab, setMobileActiveTab] = useState<"axial" | "coronal" | "sagittal" | "panoramic" | "endo" | "planner" | "volume3d" | "trg">(() => {
		if (initialStudioMode === "panoramic") return "panoramic";
		if (initialStudioMode === "implant") return "planner";
		if (initialStudioMode === "endo") return "endo";
		if (initialStudioMode === "volume3d") return "volume3d";
		if (initialStudioMode === "trg") return "trg";
		return "axial";
	});

	const windowAndDisplay = useCbctWindowAndDisplayState({
		initialVolume,
		patientId,
		activeViewport,
	});
	const [loadedSliceCount, setLoadedSliceCount] = useState<number>(() =>
		windowAndDisplay.volume &&
			!windowAndDisplay.volume.isDisposed &&
			windowAndDisplay.volume.data &&
			!windowAndDisplay.volume.isProgressivePreview
			? windowAndDisplay.volume.dimensions.depth
			: 0,
	);
	const archAndMeasurements = useCbctArchAndMeasurementsState({
		initialStudioMode,
		doctorDefaults: windowAndDisplay.doctorDefaults,
	});
	const implantTelemetry = useCbctImplantTelemetry({
		volume: windowAndDisplay.volume,
		loadedSliceCount,
		crosshairMm,
		jawType: archAndMeasurements.jawType,
		crossSections: archAndMeasurements.crossSections,
		activeCrossSectionIdx: archAndMeasurements.activeCrossSectionIdx,
		doctorDefaults: windowAndDisplay.doctorDefaults,
		initialNervePoints,
		setObliqueAngles,
	});

	return {
		studioMode, setStudioMode,
		isSidebarOpen, setIsSidebarOpen,
		isSettingsOpen, setIsSettingsOpen,
		activeCaliper, setActiveCaliper,
		viewLayout, setViewLayout,
		maximizedViewport, setMaximizedViewport,
		isFullscreen, setIsFullscreen,
		isStudioMenuOpen, setIsStudioMenuOpen,
		studioMenuRef,
		isUnsharpActive, setIsUnsharpActive,
		isComparisonSplitOpen, setIsComparisonSplitOpen,
		loadedSliceCount, setLoadedSliceCount,
		patientDisplayName, setPatientDisplayName,
		crosshairMm, setCrosshairMm,
		obliqueAngles, setObliqueAngles,
		mobileActiveTab, setMobileActiveTab,
		activeTool, setActiveTool,
		activeViewport, setActiveViewport,
		...windowAndDisplay,
		...archAndMeasurements,
		...implantTelemetry,
	};
}
