/**
 * CbctMprGridProps.ts — Пропсы сетки вьюпортов КЛКТ (Мандат 8b).
 */

import type React from "react";
import type {
	CbctAngleMeasurement,
	CbctMeasurementRuler,
	CbctViewportType,
	CbctVoxelVolume,
	MprPlane,
	ObliqueRotationAngles,
	Point3D,
	RotationHandlePosition,
	SlabProjectionMode,
	ViewportTransform,
} from "../../cbctMprMath";
import type { CrossSectionSliceData, DentalArchCurve } from "../../dentalCurveEngine";
import type {
	ImplantBrandKey,
	Implant3DWorldProjection,
	NerveSafetyAuditResult,
} from "../../implantSafetyEngine";
import type { StudioMode, ViewLayoutMode } from "../cbctStudioTypes";

export interface CbctMprViewportsGridProps {
	readonly isSidebarOpen: boolean;
	readonly mobileActiveTab: string;
	readonly patientDisplayName?: string | undefined;
	readonly patientId?: string | undefined;
	readonly studyId?: string | undefined;
	readonly onSelectSecondStudy?: ((payload: import("../compare/CbctSecondStudyModal.js").SelectedSecondStudyPayload) => void) | undefined;
	readonly onSelectMobileTab?: ((tab: "axial" | "coronal" | "sagittal" | "panoramic" | "endo" | "planner" | "volume3d" | "trg") => void) | undefined;
	readonly onToggleSidebar?: (() => void) | undefined;
	readonly hoveredViewport?: CbctViewportType | null | undefined;
	readonly onHoverViewport?: ((v: CbctViewportType | null) => void) | undefined;
	readonly showEdgeRulers?: boolean | undefined;
	readonly volume: CbctVoxelVolume | null;
	readonly dicomLoadingStatus: string | null;
	readonly dicomProgress: number;
	readonly dicomLoadError?: string | null | undefined;
	readonly onAbortDicomLoad?: (() => void) | undefined;
	readonly onRetryDicomLoad?: (() => void) | undefined;
	readonly maximizedViewport: CbctViewportType | null;
	readonly viewLayout: ViewLayoutMode;
	readonly studioMode?: StudioMode | undefined;
	readonly onSelectStudioMode?: ((mode: StudioMode) => void) | undefined;
	readonly folderInputRef: React.RefObject<HTMLInputElement | null>;
	readonly zipInputRef: React.RefObject<HTMLInputElement | null>;
	readonly handleDicomFilesChange: (files: FileList | File[]) => void;
	readonly activeViewport: CbctViewportType;
	readonly setActiveViewport: (v: CbctViewportType) => void;
	readonly handleToggleMaximize: (v: CbctViewportType) => void;
	readonly axialBaseCanvasRef: React.RefObject<HTMLCanvasElement | null>; readonly axialOverlayCanvasRef: React.RefObject<HTMLCanvasElement | null>;
	readonly coronalBaseCanvasRef: React.RefObject<HTMLCanvasElement | null>; readonly coronalOverlayCanvasRef: React.RefObject<HTMLCanvasElement | null>;
	readonly sagittalBaseCanvasRef: React.RefObject<HTMLCanvasElement | null>; readonly sagittalOverlayCanvasRef: React.RefObject<HTMLCanvasElement | null>;
	readonly panoBaseCanvasRef: React.RefObject<HTMLCanvasElement | null>; readonly panoOverlayCanvasRef: React.RefObject<HTMLCanvasElement | null>;
	readonly crossSectionBaseCanvasRef: React.RefObject<HTMLCanvasElement | null>; readonly crossSectionOverlayCanvasRef: React.RefObject<HTMLCanvasElement | null>;
	readonly handleCanvasDoubleClick: (plane: MprPlane, e: React.MouseEvent<HTMLCanvasElement>) => void;
	readonly handleCanvasMouseDown: (plane: MprPlane, e: React.MouseEvent<HTMLCanvasElement>) => void;
	readonly handleCanvasMouseMove: (plane: MprPlane, e: React.MouseEvent<HTMLCanvasElement>) => void;
	readonly handleCanvasMouseUp: () => void;
	readonly handleCanvasWheel: (plane: CbctViewportType, e: React.WheelEvent<HTMLCanvasElement>) => void;
	readonly getCanvasCursor: (plane: MprPlane) => string;
	readonly crosshairMm: Point3D;
	readonly onChangeCrosshairMm?: ((pt: Point3D) => void) | undefined;
	readonly colorMap?: string | undefined;
	readonly onFocusEndoTooth?: ((toothFdi: number | string) => void) | undefined;
	readonly currentVoxel: Point3D;
	readonly slabMode: SlabProjectionMode;
	readonly slabThicknessMm: number;
	readonly obliqueAngles: ObliqueRotationAngles;
	readonly setObliqueAngles: React.Dispatch<React.SetStateAction<ObliqueRotationAngles>>;
	readonly handleFullResetViewport: (plane: CbctViewportType) => void;
	readonly activeRotationHandle: { plane: MprPlane; handle: RotationHandlePosition } | null;
	readonly isShiftRotating: { plane: MprPlane } | null;
	readonly hoveredHandle: { plane: MprPlane; handle: RotationHandlePosition } | null;
	readonly transforms: Record<CbctViewportType, ViewportTransform>;
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly renderViewportOverlays: (v: CbctViewportType) => React.ReactNode;
	readonly handlePanoMouseDown: (e: React.MouseEvent<HTMLCanvasElement>) => void;
	readonly handlePanoMouseMove: (e: React.MouseEvent<HTMLCanvasElement>) => void;
	readonly handlePanoMouseUp: () => void;
	readonly handleCrossSectionMouseDown: (e: React.MouseEvent<HTMLCanvasElement>) => void;
	readonly handleCrossSectionMouseMove: (e: React.MouseEvent<HTMLCanvasElement>) => void;
	readonly handleCrossSectionMouseUp: () => void;
	readonly dragImplantPart: string | null; readonly hoveredImplantPart: string | null;
	readonly activeCrossSection: CrossSectionSliceData | null | undefined;
	readonly activeCrossSectionIdx: number; readonly crossSections: CrossSectionSliceData[];
	readonly onLoadDemoVolume?: (() => void) | undefined;
	readonly activeTool?: string | undefined; readonly onSelectTool?: ((tool: "ruler" | "crosshair" | "angle") => void) | undefined;
	readonly rulers?: readonly CbctMeasurementRuler[] | undefined; readonly onClearRulers?: ((plane?: CbctViewportType) => void) | undefined;
	readonly angles?: readonly CbctAngleMeasurement[] | undefined; readonly onClearAngles?: ((plane?: CbctViewportType) => void) | undefined;
	readonly onSelectQuickWlPreset?: ((preset: { windowWidth: number; windowLevel: number }) => void) | undefined;
	readonly handleSelectTooth?: ((toothFdi: number | string) => void) | undefined;
	readonly archCurve?: DentalArchCurve | undefined; readonly jawType?: "mandible" | "maxilla" | undefined;
	readonly onSwitchJaw?: ((jaw: "mandible" | "maxilla") => void) | undefined;
	readonly activeToothFdi?: string | number | undefined;
	readonly isUnsharpActive?: boolean | undefined; readonly onToggleUnsharp?: (() => void) | undefined;
	readonly onChangeCrossSectionIdx?: ((idx: number) => void) | undefined;
	readonly selectedBrand?: ImplantBrandKey | undefined; readonly onSelectBrand?: ((b: ImplantBrandKey) => void) | undefined;
	readonly selectedDiameterMm?: number | undefined; readonly onSelectDiameterMm?: ((d: number) => void) | undefined;
	readonly selectedLengthMm?: number | undefined; readonly onSelectLengthMm?: ((l: number) => void) | undefined;
	readonly displayBoneClass?: string | undefined; readonly displayMeanHU?: number | null | undefined; readonly displayTorque?: string | undefined;
	readonly displayNerveClearanceMm?: number | null | undefined; readonly displayDrillingProtocol?: string | undefined;
	readonly nerveSafetyStatus?: string | undefined; readonly nervePoints?: readonly Point3D[] | undefined; readonly interpolatedNerve3D?: readonly Point3D[] | undefined;
	readonly implant3DWorld?: Implant3DWorldProjection | null | undefined;
	readonly implants3DWorld?: readonly Implant3DWorldProjection[] | undefined;
	readonly nerveAuditResult?: NerveSafetyAuditResult | null | undefined;
	readonly handleExportToEmr?: (() => void) | undefined; readonly handleExportToPlan?: (() => void) | undefined;
	readonly onChangeWindowWidth?: ((w: number) => void) | undefined; readonly onChangeWindowLevel?: ((l: number) => void) | undefined;
	readonly onChangeSlabThicknessMm?: ((t: number) => void) | undefined; readonly onChangeSlabMode?: ((m: SlabProjectionMode) => void) | undefined;
	readonly onSelectClinicalPreset?: ((p: string) => void) | undefined; readonly activePresetId?: string | undefined;
	readonly panoThicknessMm?: number | undefined; readonly onChangePanoThicknessMm?: ((t: number) => void) | undefined;
	readonly panoProjectionMode?: string | undefined; readonly onChangePanoProjectionMode?: ((m: string) => void) | undefined;
	readonly crossSectionStepMm?: number | undefined; readonly onChangeCrossSectionStepMm?: ((s: number) => void) | undefined;
	readonly implantEntryXOffsetMm?: number | undefined; readonly onChangeImplantEntryXOffsetMm?: ((o: number) => void) | undefined;
	readonly implantEntryDepthMm?: number | undefined; readonly onChangeImplantEntryDepthMm?: ((d: number) => void) | undefined;
	readonly implantAngulationDeg?: number | undefined; readonly onChangeImplantAngulationDeg?: ((a: number) => void) | undefined;
	readonly archControlMode?: "magnetic_5" | "full_16" | undefined;
	readonly onToggleArchControlMode?: (() => void) | undefined;
	readonly onAlignOcclusalHorizon?: (() => void) | undefined;
	readonly panoTroughPreset?: "1mm" | "6.5mm" | "12mm" | "variable" | "25mm" | undefined;
	readonly onSelectPanoTroughPreset?: ((preset: "1mm" | "6.5mm" | "12mm" | "variable" | "25mm") => void) | undefined;
	readonly onAutoDetectArch?: (() => void) | undefined;
	readonly onDrawArch?: (() => void) | undefined;
	readonly isDrawingArch?: boolean | undefined;
	readonly onClearArch?: (() => void) | undefined;
	readonly panoTiltMode?: import("../panoramic/CbctPanoramicCurvePanel.js").PanoTiltMode | undefined;
	readonly onChangePanoTiltMode?: ((mode: import("../panoramic/CbctPanoramicCurvePanel.js").PanoTiltMode) => void) | undefined;
	readonly sharpnessAmount?: number | undefined;
	readonly onChangeSharpnessAmount?: ((amount: number) => void) | undefined;
	readonly panoHeightMm?: number | undefined;
	readonly onChangePanoHeightMm?: ((heightMm: number) => void) | undefined;
	readonly panoLayerOffsetMm?: number | undefined;
	readonly onChangePanoLayerOffsetMm?: ((offsetMm: number) => void) | undefined;
	readonly onOpenEndoTab?: (() => void) | undefined;
	readonly onOpenImplantTab?: (() => void) | undefined;
	readonly implantAxisProControls?: Partial<import("../workspaces/modules/implant/ImplantPoseControls.js").ImplantPoseControlsProps> | undefined;
	readonly onOpenCephalometry?: ((payload: {
		readonly imageUrl: string;
		readonly scaleMmPerPixel: number;
		readonly view: "right" | "left" | "ap";
	}) => void) | undefined;
}
