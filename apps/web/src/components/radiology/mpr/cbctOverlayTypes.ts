import type {
	CbctVoxelVolume,
	Point3D,
	SlabProjectionMode,
	ObliqueRotationAngles,
	RotationHandlePosition,
	ViewportTransform,
	CbctMeasurementRuler,
	CbctAngleMeasurement,
	CbctProbeMarker,
	MprPlane,
} from "../cbctMprMath";
import type { DentalArchCurve, CrossSectionSliceData } from "../dentalCurveEngine";
import type { Implant3DWorldProjection } from "../implantSafetyEngine";
import type { CbctToolMode } from "../CbctLeftToolDock";
import type { StudioMode } from "./cbctStudioTypes";
import type {
	CbctActiveAreaDraft,
	CbctAreaMeasurement,
	CbctArrowAnnotation,
	CbctPendingArrowDraft,
} from "./measurements/cbctAreaArrowTools";

export interface MprOverlayParams {
	volume: CbctVoxelVolume;
	crosshairMm: Point3D;
	transform: ViewportTransform;
	invertColors: boolean;
	slabMode: SlabProjectionMode;
	slabThicknessMm: number;
	rulers: CbctMeasurementRuler[];
	activeRuler: (CbctMeasurementRuler & { currentMm: Point3D }) | null;
	angles: CbctAngleMeasurement[];
	activeAngle: (CbctAngleMeasurement & { currentMm: Point3D }) | null;
	areaMeasurements?: readonly CbctAreaMeasurement[] | undefined;
	activeArea?: CbctActiveAreaDraft | null | undefined;
	arrowAnnotations?: readonly CbctArrowAnnotation[] | undefined;
	activeArrow?: CbctPendingArrowDraft | null | undefined;
	probeMarkers: CbctProbeMarker[];
	activeProbe: (CbctProbeMarker & { hu: number; tissueName: string }) | null;
	selectedMeasurement: CbctMeasurementRuler | CbctAngleMeasurement | CbctProbeMarker | CbctAreaMeasurement | CbctArrowAnnotation | null;
	hoveredMeasurementHandle: { id: string; handleIndex: number } | null;
	draggingMeasurementHandle: { id: string; handleIndex: number } | null;
	activeTool: CbctToolMode;
	studioMode: StudioMode;
	implant3DWorld: Implant3DWorldProjection | null;
	implants3DWorld?: readonly Implant3DWorldProjection[] | undefined;
	nerveAuditResult: {
		isDangerous: boolean;
		isWarning: boolean;
		netClearanceToCanalWallMm: number;
		clinicalMessageRu: string;
	};
	interpolatedNerve3D: Point3D[];
	nervePoints: readonly Point3D[];
	nerveTotalLengthMm: number;
	selectedNerveNodeIdx: number | null;
	obliqueAngles: ObliqueRotationAngles;
	activeRotationHandle: { plane: MprPlane; handle: RotationHandlePosition } | null;
	hoveredHandle: { plane: MprPlane; handle: RotationHandlePosition } | null;
	showDentalArch?: boolean | undefined;
	showEdgeRulers?: boolean | undefined;
	isHovered?: boolean | undefined;
	archCurve?: DentalArchCurve | undefined;
	activeCrossSection?: CrossSectionSliceData | null | undefined;
	crossSections?: readonly CrossSectionSliceData[] | undefined;
	activeCrossSectionIdx?: number | undefined;
	selectedArchAnchorIdx?: number | null;
	hoveredArchAnchorIdx?: number | null;
	isDraggingArchAnchor?: number | null;
	archControlMode?: "magnetic_5" | "full_16" | undefined;
}
