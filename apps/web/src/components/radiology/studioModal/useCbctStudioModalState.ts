/**
 * useCbctStudioModalState.ts — стейт и реактивные вычисления для модального окна 3D КЛКТ Студии.
 * Mandate 8b: Модульность, строго < 200 строк.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { OPG_R4_SHARPEN_AMOUNT } from "@dental/shared/radiology";
import {
	type CbctVoxelVolume,
	type Point2D,
	type Point3D,
	type SlabProjectionMode,
	type ObliqueRotationAngles,
	type ViewportTransform,
	type CbctMeasurementRuler,
	type CbctAngleMeasurement,
	type CbctProbeMarker,
	type CbctViewportType,
	DEFAULT_OBLIQUE_ROTATION,
	DEFAULT_VIEWPORT_TRANSFORM,
	sampleVoxelHU,
	sealReactTypedArrayProps,
	worldMmToVoxel,
} from "../cbctMprMath";
import {
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
	type CrossSectionSliceData,
	type DentalArchCurve,
	type PanoramicReconstructionResult,
	buildDentalArchCurve,
} from "../dentalCurveEngine";
import {
	type ImplantBrandKey,
	type VirtualImplantSpec,
	type CrossSectionImplantPose,
	type MandibularCanalCrossSection,
	type Implant3DWorldProjection,
	type LiveImplantTelemetry,
	type Vec3,
	STANDARD_IMPLANT_CATALOG,
	auditNerveSafetyMargin,
	calculateApexCoordinates,
	calculateImplant3DWorldPose,
	computeLiveImplantTelemetry,
	sampleCrossSectionHUProfile,
} from "../implantSafetyEngine";
import {
	calculateSplineLength3DMm,
	interpolateNerveSpline3D,
	project3DNerveToCrossSection,
	type AlveolarRidgeCaliperMeasurement,
} from "../cbctCaliperNerveMath";
import { measureCrossSectionRidgeWidths2_4_6 } from "../cbctRidgeCaliperMath";
import {
	type HUZoneSampling,
	type MischClassificationResult,
	classifyMischBoneQuality,
} from "../boneDensityMischMath";
import type { CbctToolMode } from "../CbctLeftToolDock";
import type { MeasurementHandleDragDescriptor } from "../mpr/curvedViewport/types";
import {
	type StudioMode,
	type ViewLayoutMode,
	type NerveCanalSide,
	type CbctWindowScope,
	type CbctViewportWindowOverrides,
	applyScopedWindowChange,
	getDefaultViewportTransforms,
	resolveEffectiveWindowScope,
	resolveViewportWindow,
} from "../mpr/cbctStudioTypes";
import { isDemoShowcaseMode, isDemoPatientId } from "../../../utils/demoModeEngine.js";
import { loadDoctorCbctSettings } from "../cbctLutMath";
import type { ArchControlDisplayMode } from "../archSpline/cbctArchManipulatorRenderer";
import type { PanoTiltMode } from "../mpr/panoramic/CbctPanoramicCurvePanel";
import { useImplantAxisProState } from "./useImplantAxisProState";
import type { CbctInspectorSection } from "../mpr/sidebar/CbctSidebarTypes";
import type { LesionSegmentationResult } from "../mpr/cbctLesionVolume3D";
import type {
	CbctPolylineMeasurement,
	CbctRoiCircleMeasurement,
} from "../mpr/measurements/cbctMeasurementRegistryAdapter";
import type {
	CbctActiveAreaDraft,
	CbctAreaMeasurement,
	CbctArrowAnnotation,
	CbctPendingArrowDraft,
} from "../mpr/measurements/cbctAreaArrowTools";

export type PanoTroughPreset = "1mm" | "6.5mm" | "12mm" | "variable" | "25mm";

export function resolveFixedPanoTroughPreset(
	thicknessMm: number,
): Exclude<PanoTroughPreset, "variable"> {
	if (Math.abs(thicknessMm - 1.0) <= 0.15) return "1mm";
	if (Math.abs(thicknessMm - 12.0) <= 0.25) return "12mm";
	if (Math.abs(thicknessMm - 25.0) <= 0.5) return "25mm";
	return "6.5mm";
}

/** Avoids colliding with fixed 1/6.5/12/25 mm presets so "variable" round-trips cleanly in localStorage. */
export function resolveVariableTroughThicknessMm(optimalThicknessMm?: number | null | undefined): number {
	if (
		optimalThicknessMm === undefined ||
		optimalThicknessMm === null ||
		!Number.isFinite(optimalThicknessMm) ||
		Math.abs(optimalThicknessMm - 1.0) <= 0.15 ||
		Math.abs(optimalThicknessMm - 6.5) <= 0.25 ||
		Math.abs(optimalThicknessMm - 12.0) <= 0.25 ||
		Math.abs(optimalThicknessMm - 25.0) <= 0.5
	) {
		return 14.0;
	}
	return optimalThicknessMm;
}

export interface DualNerveCanalsState {
	readonly activeNerveSide: NerveCanalSide;
	readonly rightNervePoints: Point3D[];
	readonly leftNervePoints: Point3D[];
}

export function createInitialDualNerveCanalsState(
	initialNervePoints?: readonly Point3D[] | undefined,
): DualNerveCanalsState {
	return {
		activeNerveSide: "right",
		rightNervePoints: initialNervePoints ? [...initialNervePoints] : [],
		leftNervePoints: [],
	};
}

export function getActiveSideNervePoints(state: DualNerveCanalsState): Point3D[] {
	return state.activeNerveSide === "right" ? state.rightNervePoints : state.leftNervePoints;
}

export function updateDualNerveCanalPoints(
	state: DualNerveCanalsState,
	action: React.SetStateAction<Point3D[]>,
): DualNerveCanalsState {
	const current = getActiveSideNervePoints(state);
	const resolved = typeof action === "function" ? action(current) : action;
	return state.activeNerveSide === "right"
		? { ...state, rightNervePoints: resolved }
		: { ...state, leftNervePoints: resolved };
}

export function computeDualNerveTotalLengthMm(points: readonly Point3D[]): number {
	const mutablePoints = [...points];
	const interpolated = mutablePoints.length < 2 ? mutablePoints : interpolateNerveSpline3D(mutablePoints, 12);
	return interpolated.length < 2 ? 0 : calculateSplineLength3DMm(interpolated);
}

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

	const [volume, setVolumeRaw] = useState<CbctVoxelVolume | null>(() => {
		if (initialVolume) return sealReactTypedArrayProps(initialVolume, ["data"]);
		if ((isDemoShowcaseMode() || isDemoPatientId(patientId)) && typeof window !== "undefined") {
			const win = window as typeof window & { __cbctDemoVolume?: CbctVoxelVolume };
			if (win.__cbctDemoVolume && !win.__cbctDemoVolume.isDisposed && win.__cbctDemoVolume.data !== null) {
				return sealReactTypedArrayProps(win.__cbctDemoVolume, ["data"]);
			}
		}
		return null;
	});
	const setVolume: React.Dispatch<React.SetStateAction<CbctVoxelVolume | null>> = useCallback((next) => {
		setVolumeRaw((prev) => {
			const resolved = typeof next === "function" ? next(prev) : next;
			return resolved ? sealReactTypedArrayProps(resolved, ["data"]) : null;
		});
	}, []);
	const [doctorDefaults] = useState(() => loadDoctorCbctSettings());
	const [activePreset, setActivePreset] = useState<string>(() => doctorDefaults.defaultPreset ?? "teeth");
	const [windowWidth, setWindowWidth] = useState<number>(() => doctorDefaults.windowWidth);
	const [windowLevel, setWindowLevel] = useState<number>(() => doctorDefaults.windowLevel);
	const [windowScope, setWindowScope] = useState<CbctWindowScope>("all");
	const [viewportWindowOverrides, setViewportWindowOverrides] = useState<CbctViewportWindowOverrides | null>(null);
	const isAltHeldRef = useRef<boolean>(false);
	useEffect(() => {
		if (typeof window === "undefined") return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Alt" || e.altKey) isAltHeldRef.current = true;
		};
		const onKeyUp = (e: KeyboardEvent) => {
			if (e.key === "Alt" || !e.altKey) isAltHeldRef.current = false;
		};
		const onBlur = () => {
			isAltHeldRef.current = false;
		};
		window.addEventListener("keydown", onKeyDown);
		window.addEventListener("keyup", onKeyUp);
		window.addEventListener("blur", onBlur);
		return () => {
			window.removeEventListener("keydown", onKeyDown);
			window.removeEventListener("keyup", onKeyUp);
			window.removeEventListener("blur", onBlur);
			isAltHeldRef.current = false;
		};
	}, []);
	const prevVolumeIdRef = useRef<string | null>(volume?.id ?? null);
	useEffect(() => {
		const nextId = volume?.id ?? null;
		if (prevVolumeIdRef.current !== nextId) {
			prevVolumeIdRef.current = nextId;
			setWindowScope("all");
			setViewportWindowOverrides(null);
		}
	}, [volume?.id]);
	const [colorMap, setColorMap] = useState<string>(() => doctorDefaults.colorMap ?? "grayscale");
	const [sharpenAmount, setSharpenAmount] = useState<number>(() => doctorDefaults.sharpenAmount ?? 0.25);
	const [gamma, setGamma] = useState<number>(() => {
		const raw = doctorDefaults.gamma;
		return Number.isFinite(raw) ? Math.max(0.4, Math.min(2.4, raw)) : 1.05;
	});
	const [denoiseAmount, setDenoiseAmount] = useState<number>(0);
	const [metalArtifactReduction, setMetalArtifactReduction] = useState<boolean>(false);
	const [invertColors, setInvertColors] = useState<boolean>(false);
	const [slabMode, setSlabMode] = useState<SlabProjectionMode>("single");
	const [slabThicknessMm, setSlabThicknessMm] = useState<number>(() => doctorDefaults.mprThicknessMm);
	const [panoThicknessMm, setPanoThicknessMm] = useState<number>(() => doctorDefaults.panoThicknessMm);
	const [panoProjectionMode, setPanoProjectionMode] = useState<string>("film_opg");
	const [panoTiltMode, setPanoTiltMode] = useState<PanoTiltMode>("teeth");
	const [panoSharpnessAmount, setPanoSharpnessAmount] = useState<number>(OPG_R4_SHARPEN_AMOUNT);
	const [panoHeightMm, setPanoHeightMm] = useState<number | undefined>(undefined);
	const [panoLayerOffsetMm, setPanoLayerOffsetMm] = useState<number>(0);
	const [isDrawingArch, setIsDrawingArch] = useState<boolean>(false);
	const [drawnArchPointsMm, setDrawnArchPointsMm] = useState<Point2D[]>([]);
	const [loadedSliceCount, setLoadedSliceCount] = useState<number>(() =>
		volume && !volume.isDisposed && volume.data && !volume.isProgressivePreview ? volume.dimensions.depth : 0,
	);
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

	const [jawType, setJawType] = useState<"mandible" | "maxilla">("mandible");
	const [showDentalArch, setShowDentalArch] = useState<boolean>(initialStudioMode === "panoramic");
	const [archControlMode, setArchControlMode] = useState<ArchControlDisplayMode>("magnetic_5");
	const [isDraggingArchCurve, setIsDraggingArchCurve] = useState<boolean>(false);
	const [panoTroughPreset, setPanoTroughPreset] = useState<PanoTroughPreset>("6.5mm");
	const [showEdgeRulers, setShowEdgeRulers] = useState<boolean>(false);
	const [hoveredViewport, setHoveredViewport] = useState<CbctViewportType | null>(null);
	const [archCurve, setArchCurve] = useState<DentalArchCurve>(() =>
		buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible"),
	);
	const [panoramicData, setPanoramicDataRaw] = useState<PanoramicReconstructionResult | null>(null);
	const setPanoramicData: React.Dispatch<React.SetStateAction<PanoramicReconstructionResult | null>> = useCallback((next) => {
		setPanoramicDataRaw((prev) => {
			const resolved = typeof next === "function" ? next(prev) : next;
			return resolved ? sealReactTypedArrayProps(resolved, ["pixelData"]) : null;
		});
	}, []);
	const [crossSections, setCrossSectionsRaw] = useState<CrossSectionSliceData[]>([]);
	const setCrossSections: React.Dispatch<React.SetStateAction<CrossSectionSliceData[]>> = useCallback((next) => {
		setCrossSectionsRaw((prev) => {
			const resolved = typeof next === "function" ? next(prev) : next;
			for (const slice of resolved) {
				sealReactTypedArrayProps(slice, ["pixelData", "rawHuData"]);
			}
			return resolved;
		});
	}, []);
	const [activeCrossSectionIdx, setActiveCrossSectionIdx] = useState<number>(0);
	const [crossSectionStepMm, setCrossSectionStepMm] = useState<number>(() => doctorDefaults.crossSectionStepMm ?? 1.5);

	const [selectedBrand, setSelectedBrand] = useState<ImplantBrandKey>(() => {
		const b = doctorDefaults.preferredImplantBrand;
		const matched = b ? STANDARD_IMPLANT_CATALOG.find((item) => item.brand === b) : undefined;
		if (matched) return matched.brand;
		const fallback = STANDARD_IMPLANT_CATALOG[0]?.brand;
		if (!fallback) {
			throw new Error("STANDARD_IMPLANT_CATALOG must not be empty");
		}
		return fallback;
	});
	const [selectedDiameterMm, setSelectedDiameterMm] = useState<number>(4.0);
	const [selectedLengthMm, setSelectedLengthMm] = useState<number>(10.0);
	const [implantEntryXOffsetMm, setImplantEntryXOffsetMm] = useState<number>(0.0);
	const [implantEntryDepthMm, setImplantEntryDepthMm] = useState<number>(2.0);
	const [implantAngulationDeg, setImplantAngulationDeg] = useState<number>(0.0);
	const [activeNerveSide, setActiveNerveSide] = useState<NerveCanalSide>(
		() => createInitialDualNerveCanalsState(initialNervePoints).activeNerveSide,
	);
	const [rightNervePoints, setRightNervePoints] = useState<Point3D[]>(
		() => createInitialDualNerveCanalsState(initialNervePoints).rightNervePoints,
	);
	const [leftNervePoints, setLeftNervePoints] = useState<Point3D[]>(
		() => createInitialDualNerveCanalsState(initialNervePoints).leftNervePoints,
	);
	const [selectedNerveNodeIdx, setSelectedNerveNodeIdx] = useState<number | null>(null);

	const nervePoints = useMemo(
		() =>
			getActiveSideNervePoints({
				activeNerveSide,
				rightNervePoints,
				leftNervePoints,
			}),
		[activeNerveSide, rightNervePoints, leftNervePoints],
	);
	const setNervePoints = useCallback((action: React.SetStateAction<Point3D[]>) => {
		if (activeNerveSide === "right") setRightNervePoints(action);
		else setLeftNervePoints(action);
	}, [activeNerveSide]);

	const [dragImplantPart, setDragImplantPart] = useState<string | null>(null);
	const [hoveredImplantPart, setHoveredImplantPart] = useState<string | null>(null);
	const [crossSectionDragStart, setCrossSectionDragStart] = useState<{ clientX: number; clientY: number; startX: number; startY: number; startAng: number } | null>(null);
	const [canalXOffsetMm, setCanalXOffsetMm] = useState<number>(2.0);
	const [canalYDepthMm, setCanalYDepthMm] = useState<number>(16.5);

	const [activeTool, setActiveTool] = useState<CbctToolMode>(() => initialTool ?? "crosshair");
	const [activeViewport, setActiveViewport] = useState<CbctViewportType>("axial");
	const [rulers, setRulers] = useState<CbctMeasurementRuler[]>([]);
	const [activeRuler, setActiveRuler] = useState<(CbctMeasurementRuler & { currentMm: Point3D }) | null>(null);
	const [angles, setAngles] = useState<CbctAngleMeasurement[]>([]);
	const [activeAngle, setActiveAngle] = useState<(CbctAngleMeasurement & { currentMm: Point3D }) | null>(null);
	const [areaMeasurements, setAreaMeasurements] = useState<CbctAreaMeasurement[]>([]);
	const [activeArea, setActiveArea] = useState<CbctActiveAreaDraft | null>(null);
	const [arrowAnnotations, setArrowAnnotations] = useState<CbctArrowAnnotation[]>([]);
	const [activeArrow, setActiveArrow] = useState<CbctPendingArrowDraft | null>(null);
	const [pendingArrowDraft, setPendingArrowDraft] = useState<CbctPendingArrowDraft | null>(null);
	const [probeMarkers, setProbeMarkers] = useState<CbctProbeMarker[]>([]);
	const [roiCircles, setRoiCircles] = useState<CbctRoiCircleMeasurement[]>([]);
	const [polylines, setPolylines] = useState<CbctPolylineMeasurement[]>([]);
	const [lesionResult, setLesionResult] = useState<LesionSegmentationResult | null>(null);
	const [inspectorSection, setInspectorSection] = useState<CbctInspectorSection>("plan");
	const [activeProbe, setActiveProbe] = useState<(CbctProbeMarker & { hu: number; tissueName: string }) | null>(null);
	const [selectedMeasurement, setSelectedMeasurement] = useState<CbctMeasurementRuler | CbctAngleMeasurement | CbctProbeMarker | CbctAreaMeasurement | CbctArrowAnnotation | null>(null);
	const [hoveredMeasurementHandle, setHoveredMeasurementHandle] = useState<MeasurementHandleDragDescriptor | null>(null);
	const [draggingMeasurementHandle, setDraggingMeasurementHandle] = useState<MeasurementHandleDragDescriptor | null>(null);
	const [transforms, setTransforms] = useState<Record<CbctViewportType, ViewportTransform>>(getDefaultViewportTransforms);

	const changeWindowScope = useCallback((nextScope: CbctWindowScope) => {
		setWindowScope(nextScope);
		if (nextScope === "all") {
			setViewportWindowOverrides(null);
		}
	}, []);

	const isActiveViewportOrthogonal =
		activeViewport === "axial" ||
		activeViewport === "coronal" ||
		activeViewport === "sagittal";

	const activeResolvedWindow = useMemo(
		() =>
			isActiveViewportOrthogonal
				? resolveViewportWindow(activeViewport, windowWidth, windowLevel, viewportWindowOverrides)
				: { ww: windowWidth, wl: windowLevel },
		[isActiveViewportOrthogonal, activeViewport, windowWidth, windowLevel, viewportWindowOverrides],
	);

	const setScopedWindowWidth: React.Dispatch<React.SetStateAction<number>> = useCallback((action) => {
		const effectiveScope = resolveEffectiveWindowScope(windowScope, isAltHeldRef.current);
		if (
			effectiveScope === "active" &&
			(activeViewport === "axial" || activeViewport === "coronal" || activeViewport === "sagittal")
		) {
			setViewportWindowOverrides((prev) => {
				const current = resolveViewportWindow(activeViewport, windowWidth, windowLevel, prev);
				const nextWw = typeof action === "function" ? action(current.ww) : action;
				return applyScopedWindowChange({
					scope: "active",
					activeViewport,
					baseWw: windowWidth,
					baseWl: windowLevel,
					overrides: prev,
					nextWw,
				}).overrides;
			});
			return;
		}
		setViewportWindowOverrides(null);
		setWindowWidth(action);
	}, [windowScope, activeViewport, windowWidth, windowLevel]);

	const setScopedWindowLevel: React.Dispatch<React.SetStateAction<number>> = useCallback((action) => {
		const effectiveScope = resolveEffectiveWindowScope(windowScope, isAltHeldRef.current);
		if (
			effectiveScope === "active" &&
			(activeViewport === "axial" || activeViewport === "coronal" || activeViewport === "sagittal")
		) {
			setViewportWindowOverrides((prev) => {
				const current = resolveViewportWindow(activeViewport, windowWidth, windowLevel, prev);
				const nextWl = typeof action === "function" ? action(current.wl) : action;
				return applyScopedWindowChange({
					scope: "active",
					activeViewport,
					baseWw: windowWidth,
					baseWl: windowLevel,
					overrides: prev,
					nextWl,
				}).overrides;
			});
			return;
		}
		setViewportWindowOverrides(null);
		setWindowLevel(action);
	}, [windowScope, activeViewport, windowWidth, windowLevel]);

	const axialBaseCanvasRef = useRef<HTMLCanvasElement | null>(null);
	const axialOverlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
	const coronalBaseCanvasRef = useRef<HTMLCanvasElement | null>(null);
	const coronalOverlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
	const sagittalBaseCanvasRef = useRef<HTMLCanvasElement | null>(null);
	const sagittalOverlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
	const panoBaseCanvasRef = useRef<HTMLCanvasElement | null>(null);
	const panoOverlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
	const crossSectionBaseCanvasRef = useRef<HTMLCanvasElement | null>(null);
	const crossSectionOverlayCanvasRef = useRef<HTMLCanvasElement | null>(null);

	const currentVoxel = useMemo(() => volume ? worldMmToVoxel(crosshairMm, volume) : { x: 0, y: 0, z: 0 }, [volume, crosshairMm]);
	const sampledVoxelHU = useMemo(() => volume ? sampleVoxelHU(currentVoxel.x, currentVoxel.y, currentVoxel.z, volume) : 0, [volume, currentVoxel]);
	const interpolatedNerve3D = useMemo(() => nervePoints.length < 2 ? nervePoints : interpolateNerveSpline3D(nervePoints, 12), [nervePoints]);
	const nerveTotalLengthMm = useMemo(() => computeDualNerveTotalLengthMm(nervePoints), [nervePoints]);

	const currentImplantSpec: VirtualImplantSpec = useMemo(() => {
		const match = STANDARD_IMPLANT_CATALOG.find(
			(i) => i.brand === selectedBrand && Math.abs(i.diameterMm - selectedDiameterMm) <= 0.25 && Math.abs(i.lengthMm - selectedLengthMm) <= 0.5,
		);
		const fallback = STANDARD_IMPLANT_CATALOG[0];
		if (!fallback) {
			throw new Error("STANDARD_IMPLANT_CATALOG cannot be empty");
		}
		return match ?? fallback;
	}, [selectedBrand, selectedDiameterMm, selectedLengthMm]);

	const activeCrossSection: CrossSectionSliceData | null = useMemo(() => {
		if (crossSections.length === 0) return null;
		const idx = Math.max(0, Math.min(crossSections.length - 1, activeCrossSectionIdx));
		return crossSections[idx] ?? null;
	}, [crossSections, activeCrossSectionIdx]);

	const activeRidgeMorphometry = useMemo(() => {
		if (!activeCrossSection || !activeCrossSection.pixelData || activeCrossSection.pixelData.length === 0) return null;
		return measureCrossSectionRidgeWidths2_4_6(
			activeCrossSection.pixelData,
			activeCrossSection.widthPx,
			activeCrossSection.heightPx,
			activeCrossSection.pixelSpacingMm || 0.25,
			jawType,
			activeCrossSection.rawHuData,
		);
	}, [activeCrossSection, jawType]);

	const currentImplantPose: CrossSectionImplantPose = useMemo(() => {
		const entry = { x: implantEntryXOffsetMm, y: implantEntryDepthMm };
		const apex = calculateApexCoordinates(entry, implantAngulationDeg, currentImplantSpec.lengthMm);
		const parsedToothFdi = activeCrossSection?.nearestToothFdi
			? Number.parseInt(activeCrossSection.nearestToothFdi, 10)
			: Number.NaN;
		return {
			implantSpec: currentImplantSpec,
			entryPoint: entry,
			apexPoint: apex,
			angulationDeg: implantAngulationDeg,
			...(Number.isFinite(parsedToothFdi) && parsedToothFdi > 0 ? { targetToothFdi: parsedToothFdi } : {}),
		};
	}, [currentImplantSpec, implantEntryXOffsetMm, implantEntryDepthMm, implantAngulationDeg, activeCrossSection]);

	const implant3DWorld: Implant3DWorldProjection | null = useMemo(() => {
		if (!activeCrossSection) return null;
		const isMaxilla = jawType === "maxilla";
		const fallbackCrest = isMaxilla
			? activeCrossSection.heightMm * 0.62
			: Math.max(4.0, activeCrossSection.heightMm * 0.35);
		const rawCrestY = activeRidgeMorphometry?.isDetected
			? activeRidgeMorphometry.crestApexMm.y
			: fallbackCrest;
		const minMaxillaCrestY = currentImplantPose.implantSpec.lengthMm + 4.2;
		const topCrestMarginMm = isMaxilla
			? Math.min(
					Math.max(minMaxillaCrestY, rawCrestY < activeCrossSection.heightMm * 0.42 ? fallbackCrest : rawCrestY),
					Math.max(minMaxillaCrestY, activeCrossSection.heightMm - 5.0),
				)
			: rawCrestY;
		return calculateImplant3DWorldPose(
			currentImplantPose,
			activeCrossSection.centerPointMm,
			activeCrossSection.normalVector2D,
			activeCrossSection.heightMm,
			topCrestMarginMm,
			jawType,
		);
	}, [currentImplantPose, activeCrossSection, activeRidgeMorphometry, jawType]);

	const currentCanal: MandibularCanalCrossSection | null = useMemo(() => {
		if (activeCrossSection && interpolatedNerve3D.length >= 2) {
			const proj = project3DNerveToCrossSection(
				interpolatedNerve3D, activeCrossSection.centerPointMm, activeCrossSection.normalVector2D,
				activeCrossSection.tangentVector2D, activeCrossSection.heightMm, 4.0,
			);
			if (proj) return { center: { x: proj.xOffsetMm, y: proj.yDepthMm }, radiusMm: 1.4, safetyMarginMm: 2.0 };
		}
		return null;
	}, [activeCrossSection, interpolatedNerve3D]);

	const nerveAuditResult = useMemo(() => auditNerveSafetyMargin(currentImplantPose, currentCanal), [currentImplantPose, currentCanal]);
	const huSamplingResult: HUZoneSampling = useMemo(() => sampleCrossSectionHUProfile(volume, currentImplantPose, implant3DWorld), [volume, currentImplantPose, implant3DWorld]);
	const mischClassification: MischClassificationResult = useMemo(() => classifyMischBoneQuality(huSamplingResult), [huSamplingResult]);

	const liveImplantTelemetry: LiveImplantTelemetry | null = useMemo(() => {
		if (!implant3DWorld && !currentImplantPose) return null;
		const implantTarget = implant3DWorld ?? currentImplantPose;
		const markers = interpolatedNerve3D.length >= 2
			? [{ id: "ian-nerve-spline", type: "nerve" as const, radius: 1.4, points: interpolatedNerve3D.map((p) => [p.x, p.y, p.z] as Vec3) }]
			: [];
		return computeLiveImplantTelemetry(implantTarget, volume, markers, []);
	}, [implant3DWorld, currentImplantPose, volume, interpolatedNerve3D]);

	const hasVolumeReady = Boolean(volume && !volume.isDisposed && volume.data && loadedSliceCount > 0);
	const isBoneMeasured =
		hasVolumeReady &&
		(Boolean(liveImplantTelemetry?.boneDensity.isMeasured && liveImplantTelemetry.boneClass) ||
			(huSamplingResult.status === "measured" && mischClassification.mischClass !== "unmeasured"));
	const displayBoneClass = !isBoneMeasured
		? "—"
		: (liveImplantTelemetry?.boneClass ?? mischClassification.mischClass);
	const displayMeanHU = !isBoneMeasured
		? null
		: (liveImplantTelemetry?.meanHU ?? (huSamplingResult.status === "measured" ? huSamplingResult.overallMeanHU : null));
	const displayTorque = !isBoneMeasured
		? "—"
		: liveImplantTelemetry?.recommendedTorqueNcm && liveImplantTelemetry.recommendedTorqueNcm !== "—"
			? liveImplantTelemetry.recommendedTorqueNcm
			: mischClassification.estimatedInsertionTorqueNcm.expectedNcm > 0
				? `${mischClassification.estimatedInsertionTorqueNcm.expectedNcm} Н·см`
				: "—";
	// Never display a fabricated nerve clearance when the mandibular canal has not been traced
	const displayNerveClearanceMm = interpolatedNerve3D.length >= 2
		? (liveImplantTelemetry?.nerveClearanceMm ?? (nerveAuditResult.safetyStatus !== "unmeasured" ? nerveAuditResult.netClearanceToCanalWallMm : null))
		: null;
	const displayDrillingProtocol = !isBoneMeasured
		? "Плотность не измерялась (загрузите КЛКТ)"
		: (liveImplantTelemetry?.drillingProtocol ?? mischClassification.recommendedDrillingRpm);

	// Switching focal trough thickness preserves pan & zoom (preserveViewportTransform: true)
	const selectPanoTroughPreset = useCallback((preset: PanoTroughPreset) => {
		setPanoTroughPreset(preset);
		if (preset === "1mm") setPanoThicknessMm(1.0);
		else if (preset === "6.5mm") setPanoThicknessMm(6.5);
		else if (preset === "12mm") setPanoThicknessMm(12.0);
		else if (preset === "25mm") setPanoThicknessMm(25.0);
		else setPanoThicknessMm(resolveVariableTroughThicknessMm(archCurve.optimalTroughThicknessMm));
	}, [archCurve.optimalTroughThicknessMm]);

	// Manual thickness edits exit "variable" mode atomically so the shader honors the slider value.
	const setManualPanoThicknessMm = useCallback((nextMm: number) => {
		setPanoThicknessMm(nextMm);
		setPanoTroughPreset((prev) =>
			prev === "variable" ? resolveFixedPanoTroughPreset(nextMm) : prev,
		);
	}, []);

	const implantAxisPro = useImplantAxisProState({
		activeCrossSection,
		currentImplantSpec,
		jawType,
		implantEntryXOffsetMm,
		setImplantEntryXOffsetMm,
		implantEntryDepthMm,
		setImplantEntryDepthMm,
		implantAngulationDeg,
		setImplantAngulationDeg,
		interpolatedNerve3D,
		displayMeanHU,
		setObliqueAngles,
	});

	const implants3DWorld: Implant3DWorldProjection[] = useMemo(() => {
		const list: Implant3DWorldProjection[] = implantAxisPro.plannedImplants.map((imp) => {
			const entry3D = { x: imp.platformWorldMm[0], y: imp.platformWorldMm[1], z: imp.platformWorldMm[2] };
			const apex3D = {
				x: imp.platformWorldMm[0] + imp.axisUnit3D[0] * imp.lengthMm,
				y: imp.platformWorldMm[1] + imp.axisUnit3D[1] * imp.lengthMm,
				z: imp.platformWorldMm[2] + imp.axisUnit3D[2] * imp.lengthMm,
			};
			const matchingSlice = crossSections.find((cs) => Number.parseInt(cs.nearestToothFdi, 10) === imp.toothFdi);
			const normal2D = matchingSlice?.normalVector2D ?? { x: 0, y: -1 };
			return {
				entry3D,
				apex3D,
				axisUnit3D: { x: imp.axisUnit3D[0], y: imp.axisUnit3D[1], z: imp.axisUnit3D[2] },
				lengthMm: imp.lengthMm,
				diameterMm: imp.diameterMm,
				platformDiameterMm: imp.diameterMm,
				apexDiameterMm: Number(Math.max(2.6, imp.diameterMm * 0.8).toFixed(2)),
				angulationDeg: imp.buccoLingualDeg,
				targetToothFdi: imp.toothFdi,
				normal2D,
			};
		});
		if (implant3DWorld && !list.some((item) => item.targetToothFdi === implant3DWorld.targetToothFdi)) {
			list.push(implant3DWorld);
		}
		return list;
	}, [implantAxisPro.plannedImplants, implant3DWorld, crossSections]);

	return {
		studioMode, setStudioMode,
		isSidebarOpen, setIsSidebarOpen,
		isSettingsOpen, setIsSettingsOpen,
		doctorDefaults,
		activeCaliper, setActiveCaliper,
		viewLayout, setViewLayout,
		maximizedViewport, setMaximizedViewport,
		isFullscreen, setIsFullscreen,
		isStudioMenuOpen, setIsStudioMenuOpen,
		studioMenuRef,
		isUnsharpActive, setIsUnsharpActive,
		isComparisonSplitOpen, setIsComparisonSplitOpen,
		volume, setVolume,
		activePreset, setActivePreset,
		windowWidth, setWindowWidth,
		windowLevel, setWindowLevel,
		windowScope, setWindowScope, changeWindowScope,
		viewportWindowOverrides, setViewportWindowOverrides,
		activeWindowWidth: activeResolvedWindow.ww,
		activeWindowLevel: activeResolvedWindow.wl,
		setScopedWindowWidth, setScopedWindowLevel,
		colorMap, setColorMap,
		sharpenAmount, setSharpenAmount,
		gamma, setGamma,
		denoiseAmount, setDenoiseAmount,
		metalArtifactReduction, setMetalArtifactReduction,
		invertColors, setInvertColors,
		slabMode, setSlabMode,
		slabThicknessMm, setSlabThicknessMm,
		panoThicknessMm, setPanoThicknessMm, setManualPanoThicknessMm,
		panoProjectionMode, setPanoProjectionMode,
		panoTiltMode, setPanoTiltMode,
		panoSharpnessAmount, setPanoSharpnessAmount,
		panoHeightMm, setPanoHeightMm,
		panoLayerOffsetMm, setPanoLayerOffsetMm,
		isDrawingArch, setIsDrawingArch,
		drawnArchPointsMm, setDrawnArchPointsMm,
		loadedSliceCount, setLoadedSliceCount,
		patientDisplayName, setPatientDisplayName,
		crosshairMm, setCrosshairMm,
		obliqueAngles, setObliqueAngles,
		mobileActiveTab, setMobileActiveTab,
		jawType, setJawType,
		showDentalArch, setShowDentalArch,
		archControlMode, setArchControlMode,
		isDraggingArchCurve, setIsDraggingArchCurve,
		panoTroughPreset, setPanoTroughPreset, selectPanoTroughPreset,
		showEdgeRulers, setShowEdgeRulers,
		hoveredViewport, setHoveredViewport,
		archCurve, setArchCurve,
		panoramicData, setPanoramicData,
		crossSections, setCrossSections,
		activeCrossSectionIdx, setActiveCrossSectionIdx,
		crossSectionStepMm, setCrossSectionStepMm,
		selectedBrand, setSelectedBrand,
		selectedDiameterMm, setSelectedDiameterMm,
		selectedLengthMm, setSelectedLengthMm,
		implantEntryXOffsetMm, setImplantEntryXOffsetMm,
		implantEntryDepthMm, setImplantEntryDepthMm,
		implantAngulationDeg, setImplantAngulationDeg,
		activeNerveSide, setActiveNerveSide,
		nervePoints, setNervePoints,
		selectedNerveNodeIdx, setSelectedNerveNodeIdx,
		dragImplantPart, setDragImplantPart,
		hoveredImplantPart, setHoveredImplantPart,
		crossSectionDragStart, setCrossSectionDragStart,
		canalXOffsetMm, setCanalXOffsetMm,
		canalYDepthMm, setCanalYDepthMm,
		activeTool, setActiveTool,
		activeViewport, setActiveViewport,
		rulers, setRulers,
		activeRuler, setActiveRuler,
		angles, setAngles,
		activeAngle, setActiveAngle,
		areaMeasurements, setAreaMeasurements,
		activeArea, setActiveArea,
		arrowAnnotations, setArrowAnnotations,
		activeArrow, setActiveArrow,
		pendingArrowDraft, setPendingArrowDraft,
		probeMarkers, setProbeMarkers,
		roiCircles, setRoiCircles,
		polylines, setPolylines,
		lesionResult, setLesionResult,
		inspectorSection, setInspectorSection,
		activeProbe, setActiveProbe,
		selectedMeasurement, setSelectedMeasurement,
		hoveredMeasurementHandle, setHoveredMeasurementHandle,
		draggingMeasurementHandle, setDraggingMeasurementHandle,
		transforms, setTransforms,
		axialBaseCanvasRef, axialOverlayCanvasRef,
		coronalBaseCanvasRef, coronalOverlayCanvasRef,
		sagittalBaseCanvasRef, sagittalOverlayCanvasRef,
		panoBaseCanvasRef, panoOverlayCanvasRef,
		crossSectionBaseCanvasRef, crossSectionOverlayCanvasRef,
		currentVoxel, sampledVoxelHU,
		interpolatedNerve3D, nerveTotalLengthMm,
		currentImplantSpec, activeCrossSection,
		currentImplantPose, implant3DWorld, implants3DWorld,
		currentCanal, nerveAuditResult,
		huSamplingResult, mischClassification,
		liveImplantTelemetry, displayBoneClass,
		displayMeanHU, displayTorque,
		displayNerveClearanceMm, displayDrillingProtocol,
		...implantAxisPro,
	};
}
