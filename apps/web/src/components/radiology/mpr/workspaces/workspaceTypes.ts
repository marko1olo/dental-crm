import React from "react";
import type {
	CbctVoxelVolume,
	CbctViewportType,
	MprPlane,
	Point3D,
	SlabProjectionMode,
	ObliqueRotationAngles,
	RotationHandlePosition,
	ViewportTransform,
	CbctMeasurementRuler,
} from "../../cbctMprMath";
import type { CrossSectionSliceData, DentalArchCurve } from "../../dentalCurveEngine";
import type { StudioMode, ViewLayoutMode } from "../cbctStudioTypes";
import type { ImplantBrandKey, VirtualImplantSpec, Implant3DWorldProjection } from "../../implantSafetyEngine";
import type { HUZoneSampling } from "../../boneDensityMischMath";

export interface ViewportRenderers {
	renderAxial: (extraClassName?: string, options?: { showJawSwitcher?: boolean }) => React.ReactNode;
	renderCoronal: (extraClassName?: string) => React.ReactNode;
	renderSagittal: (extraClassName?: string) => React.ReactNode;
	renderPanoramic: (extraClassName?: string, options?: { showRibbonToggle?: boolean }) => React.ReactNode;
	renderCrossSection: (extraClassName?: string, isMaximized?: boolean) => React.ReactNode;
	renderVolume3D: (
		extraClassName?: string,
		options?: {
			readonly isEndoMode?: boolean | undefined;
			readonly initialPreset?: "skull" | "dense_bone" | "soft_tissue" | "mip" | "hard_bone" | "transparent_skull" | "airway" | undefined;
			readonly hideImplants?: boolean | undefined;
			readonly initialClipping?: Partial<{ clipMin: [number, number, number]; clipMax: [number, number, number] }> | undefined;
		},
	) => React.ReactNode;
}

export interface WorkspaceCommonProps {
	readonly volume: CbctVoxelVolume | null;
	readonly renderers: ViewportRenderers;
	readonly activeViewport: CbctViewportType;
	readonly setActiveViewport: (v: CbctViewportType) => void;
	readonly maximizedViewport: CbctViewportType | null;
	readonly handleToggleMaximize: (v: CbctViewportType) => void;
	readonly mobileActiveTab: string;
	readonly patientDisplayName?: string | undefined;
	readonly patientId?: string | undefined;
	readonly jawType?: "mandible" | "maxilla" | undefined;
	readonly onSwitchJaw?: ((jaw: "mandible" | "maxilla") => void) | undefined;
	readonly archCurve?: DentalArchCurve | undefined;
	readonly activeCrossSection?: CrossSectionSliceData | null | undefined;
	readonly activeCrossSectionIdx?: number | undefined;
	readonly crossSections?: CrossSectionSliceData[] | undefined;
	readonly onChangeCrossSectionIdx?: ((idx: number) => void) | undefined;
	readonly crossSectionStepMm?: number | undefined;
	readonly onChangeCrossSectionStepMm?: ((step: number) => void) | undefined;
	readonly handleSelectTooth?: ((toothFdi: number | string) => void) | undefined;
	readonly isUnsharpActive?: boolean | undefined;
	readonly onToggleUnsharp?: (() => void) | undefined;
	readonly crosshairMm?: Point3D | undefined;
	readonly onChangeCrosshairMm?: ((pt: Point3D) => void) | undefined;
	readonly windowWidth?: number | undefined;
	readonly windowLevel?: number | undefined;
	readonly activePresetId?: string | undefined;
	readonly onSelectClinicalPreset?: ((id: string) => void) | undefined;
	readonly onFocusEndoTooth?: ((toothFdi: number | string) => void) | undefined;
	// Implant & Misch telemetry
	readonly selectedBrand?: ImplantBrandKey | undefined;
	readonly onSelectBrand?: ((b: ImplantBrandKey) => void) | undefined;
	readonly selectedDiameterMm?: number | undefined;
	readonly onSelectDiameterMm?: ((d: number) => void) | undefined;
	readonly selectedLengthMm?: number | undefined;
	readonly onSelectLengthMm?: ((l: number) => void) | undefined;
	readonly displayBoneClass?: string | undefined;
	readonly displayMeanHU?: number | null | undefined;
	readonly displayTorque?: string | undefined;
	readonly displayNerveClearanceMm?: number | null | undefined;
	readonly displayDrillingProtocol?: string | undefined;
	readonly nerveSafetyStatus?: "safe" | "warning" | "danger" | "unmeasured" | undefined;
	readonly handleExportToEmr?: (() => void) | undefined;
	readonly handleExportToPlan?: (() => void) | undefined;
	// Interactive implant positioning
	readonly implantEntryXOffsetMm?: number | undefined;
	readonly onChangeImplantEntryXOffsetMm?: ((val: number) => void) | undefined;
	readonly implantEntryDepthMm?: number | undefined;
	readonly onChangeImplantEntryDepthMm?: ((val: number) => void) | undefined;
	readonly implantAngulationDeg?: number | undefined;
	readonly onChangeImplantAngulationDeg?: ((val: number) => void) | undefined;
	readonly activeTool?: string | undefined;
	readonly onSelectTool?: ((tool: "ruler" | "crosshair" | "angle" | string) => void) | undefined;
	readonly rulers?: readonly CbctMeasurementRuler[] | undefined;
	readonly onClearRulers?: ((plane?: CbctViewportType) => void) | undefined;
	readonly implantAxisProControls?: Partial<import("./modules/implant/ImplantPoseControls.js").ImplantPoseControlsProps> | undefined;
}
