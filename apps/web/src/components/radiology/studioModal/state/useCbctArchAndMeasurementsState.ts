/**
 * state/useCbctArchAndMeasurementsState.ts — Layer 3 state hook for dental arch, panoramic trough,
 * cross-sections, viewport measurements, transforms, and canvas refs.
 */

import { useCallback, useRef, useState } from "react";
import { OPG_R4_SHARPEN_AMOUNT } from "@dental/shared/radiology";
import {
	type CbctAngleMeasurement,
	type CbctMeasurementRuler,
	type CbctProbeMarker,
	type CbctViewportType,
	type Point2D,
	type Point3D,
	type ViewportTransform,
	sealReactTypedArrayProps,
} from "../../cbctMprMath";
import {
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
	type CrossSectionSliceData,
	type DentalArchCurve,
	type PanoramicReconstructionResult,
	buildDentalArchCurve,
} from "../../dentalCurveEngine";
import type { ArchControlDisplayMode } from "../../archSpline/cbctArchManipulatorRenderer";
import type { PanoTiltMode } from "../../mpr/panoramic/CbctPanoramicCurvePanel";
import type { StudioMode } from "../../mpr/cbctStudioTypes";
import { getDefaultViewportTransforms } from "../../mpr/cbctStudioTypes";
import type { DoctorCbctDefaultSettings } from "../../cbctLutMath";
import type { CbctInspectorSection } from "../../mpr/sidebar/CbctSidebarTypes";
import type { LesionSegmentationResult } from "../../mpr/cbctLesionVolume3D";
import type { MeasurementHandleDragDescriptor } from "../../mpr/curvedViewport/types";
import type {
	CbctPolylineMeasurement,
	CbctRoiCircleMeasurement,
} from "../../mpr/measurements/cbctMeasurementRegistryAdapter";
import type {
	CbctActiveAreaDraft,
	CbctAreaMeasurement,
	CbctArrowAnnotation,
	CbctPendingArrowDraft,
} from "../../mpr/measurements/cbctAreaArrowTools";
import {
	type PanoTroughPreset,
	resolveFixedPanoTroughPreset,
	resolveVariableTroughThicknessMm,
} from "./modalStatePureHelpers";

export interface UseCbctArchAndMeasurementsStateParams {
	readonly initialStudioMode?: StudioMode | undefined;
	readonly doctorDefaults: DoctorCbctDefaultSettings;
}

export function useCbctArchAndMeasurementsState({
	initialStudioMode,
	doctorDefaults,
}: UseCbctArchAndMeasurementsStateParams) {
	const [panoThicknessMm, setPanoThicknessMm] = useState<number>(() => doctorDefaults.panoThicknessMm);
	const [panoProjectionMode, setPanoProjectionMode] = useState<string>("film_opg");
	const [panoTiltMode, setPanoTiltMode] = useState<PanoTiltMode>("teeth");
	const [panoSharpnessAmount, setPanoSharpnessAmount] = useState<number>(OPG_R4_SHARPEN_AMOUNT);
	const [panoHeightMm, setPanoHeightMm] = useState<number | undefined>(undefined);
	const [panoLayerOffsetMm, setPanoLayerOffsetMm] = useState<number>(0);
	const [isDrawingArch, setIsDrawingArch] = useState<boolean>(false);
	const [drawnArchPointsMm, setDrawnArchPointsMm] = useState<Point2D[]>([]);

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

	return {
		panoThicknessMm, setPanoThicknessMm, setManualPanoThicknessMm,
		panoProjectionMode, setPanoProjectionMode,
		panoTiltMode, setPanoTiltMode,
		panoSharpnessAmount, setPanoSharpnessAmount,
		panoHeightMm, setPanoHeightMm,
		panoLayerOffsetMm, setPanoLayerOffsetMm,
		isDrawingArch, setIsDrawingArch,
		drawnArchPointsMm, setDrawnArchPointsMm,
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
	};
}
