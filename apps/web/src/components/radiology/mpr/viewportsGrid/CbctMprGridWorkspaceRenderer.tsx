import React from "react";
import type { CbctMprViewportsGridProps } from "./CbctMprGridProps";
import {
	CbctTmjWorkspace,
	EndoWorkspace,
	ImplantWorkspace,
	MprQuadWorkspace,
	PanoramicWorkspace,
	type ViewportRenderers,
} from "../workspaces";
import { CbctVolume3DViewport } from "../CbctVolume3DViewport";
import { CbctTrgFromCtWorkspace } from "../trg/CbctTrgFromCtWorkspace";
import { CbctCompareWorkspace } from "../compare";
import { CbctViewportOrientationLabels } from "../../CbctViewportHud";
import type { CbctViewportType, CbctVoxelVolume, MprPlane } from "../../cbctMprMath";
import type { WorkspaceCommonProps } from "../workspaces/workspaceTypes";

const anonVolumeIds = new WeakMap<object, number>();
let nextAnonVolumeId = 1;

function getVolumeIdentityToken(volume: CbctVoxelVolume | null | undefined): string {
	if (!volume) return "no-volume";
	const trimmedId = volume.id?.trim();
	if (trimmedId) return `vol:${trimmedId}`;
	const existing = anonVolumeIds.get(volume);
	if (existing !== undefined) return `vol-ref:${existing}`;
	const assigned = nextAnonVolumeId++;
	anonVolumeIds.set(volume, assigned);
	return `vol-ref:${assigned}`;
}

export function resolveCbctWorkspaceIdentityKey(
	patientId: string | undefined,
	studyId: string | undefined,
	volume: CbctVoxelVolume | null | undefined,
): string {
	const cleanPatientId = patientId?.trim() ?? "";
	const cleanStudyId = studyId?.trim() ?? "";
	if (cleanPatientId && cleanStudyId) {
		return `${cleanPatientId}:${cleanStudyId}`;
	}
	return `${cleanPatientId}:${cleanStudyId}:${getVolumeIdentityToken(volume)}`;
}

function resolveNerveSafetyStatus(status: string | undefined): "safe" | "warning" | "danger" | "unmeasured" {
	if (status === "danger" || status === "warning" || status === "safe") return status;
	return "unmeasured";
}

export const CbctMprGridWorkspaceRenderer: React.FC<CbctMprViewportsGridProps> = (props) => {
	const {
		studioMode = "diagnostic",
		volume,
		archCurve,
		maximizedViewport,
		mobileActiveTab,
		patientDisplayName,
		activeCrossSection,
		activeCrossSectionIdx,
		crossSections,
		onChangeCrossSectionIdx,
		handleSelectTooth,
		selectedBrand,
		onSelectBrand,
		selectedDiameterMm,
		onSelectDiameterMm,
		selectedLengthMm,
		onSelectLengthMm,
		windowWidth,
		windowLevel,
		viewLayout = "quad_view",
	} = props;

	const hasLoadedVolume = Boolean(
		volume &&
		!volume.isDisposed &&
		volume.data &&
		volume.dimensions.width > 0 &&
		volume.dimensions.height > 0 &&
		volume.dimensions.depth > 0,
	);

	const renderViewport = (
		type: "axial" | "coronal" | "sagittal" | "panoramic" | "cross_section",
		baseRef: React.RefObject<HTMLCanvasElement | null>,
		overlayRef: React.RefObject<HTMLCanvasElement | null>,
		borderClass: string,
		extraClassName = "flex-1 flex flex-col",
	) => {
		const isMpr = type === "axial" || type === "coronal" || type === "sagittal";
		const mprPlane: MprPlane | null = isMpr ? (type as MprPlane) : null;

		return (
			<div
				onDoubleClick={() => props.handleToggleMaximize(type)}
				onPointerDownCapture={() => props.setActiveViewport(type)}
				onMouseEnter={() => props.onHoverViewport?.(type)}
				onMouseLeave={() => props.onHoverViewport?.(null)}
				className={`relative bg-black rounded-lg overflow-hidden transition-all min-h-0 w-full h-full ${
					props.activeViewport === type
						? "border border-[var(--palette-teal-300)] shadow-md"
						: "border border-[var(--line)] hover:border-[rgba(94,234,212,0.55)]"
				} ${extraClassName}`}
				style={{ backgroundColor: "#000000" }}
				data-testid={`cbct-viewport-container-${type}`}
			>
				<div
					className="absolute inset-0 w-full h-full min-h-0 min-w-0 overflow-hidden"
					style={{ backgroundColor: "#000000" }}
				>
					<canvas
						ref={baseRef}
						style={{ backgroundColor: "#000000" }}
						className="absolute inset-0 w-full h-full object-contain pointer-events-none z-0"
					/>
					<canvas
						ref={overlayRef}
						onDoubleClick={(e) => {
							if (mprPlane) props.handleCanvasDoubleClick(mprPlane, e);
						}}
						onMouseDown={(e) => {
							if (mprPlane) {
								props.handleCanvasMouseDown(mprPlane, e);
							} else if (type === "panoramic") {
								props.handlePanoMouseDown(e);
							} else if (type === "cross_section") {
								props.handleCrossSectionMouseDown(e);
							}
						}}
						onMouseMove={(e) => {
							if (mprPlane) {
								props.handleCanvasMouseMove(mprPlane, e);
							} else if (type === "panoramic") {
								props.handlePanoMouseMove(e);
							} else if (type === "cross_section") {
								props.handleCrossSectionMouseMove(e);
							}
						}}
						onMouseUp={() => {
							if (mprPlane) {
								props.handleCanvasMouseUp();
							} else if (type === "panoramic") {
								props.handlePanoMouseUp();
							} else if (type === "cross_section") {
								props.handleCrossSectionMouseUp();
							}
						}}
						onWheel={(e) => props.handleCanvasWheel(type as CbctViewportType, e)}
						style={{
							cursor: (mprPlane ? props.getCanvasCursor(mprPlane) : undefined) || "crosshair",
						}}
						className="absolute inset-0 w-full h-full object-contain z-10 touch-none"
					/>
					{hasLoadedVolume && <CbctViewportOrientationLabels viewportType={type} />}
					{props.renderViewportOverlays(type as CbctViewportType)}
					{(type === "coronal" || type === "sagittal") && volume?.isProgressivePreview && !props.dicomLoadError && (
						<div
							data-testid={`cbct-progressive-viewport-badge-${type}`}
							className="pointer-events-none absolute bottom-2 left-2 z-10 rounded-md border border-white/15 bg-black/75 px-2 py-0.5 text-[11px] font-medium tabular-nums text-slate-200"
						>
							{typeof volume.loadedSliceCount === "number" && volume.loadedSliceCount > 1
								? `Загружено ${Math.max(0, Math.min(100, Math.round(props.dicomProgress || 0)))}%`
								: `Дозагружаем объём (${Math.max(0, Math.min(100, Math.round(props.dicomProgress || 0)))}%)`}
						</div>
					)}
					{type === "panoramic" && volume && (volume.isProgressivePreview || !archCurve || archCurve.splinePointsMm.length < 2) && (
						<div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4 z-10">
							<div className="rounded-lg border border-white/15 bg-black/70 px-3 py-2 text-center text-xs text-slate-200 max-w-xs">
								{volume.isProgressivePreview
									? "Панорамная реконструкция формируется после загрузки полного 3D-объёма"
									: "Дуга не построена — нажмите «Найти автоматически» или «Нарисовать»"}
							</div>
						</div>
					)}
				</div>
			</div>
		);
	};

	const renderers: ViewportRenderers = {
		renderAxial: (cls) =>
			renderViewport("axial", props.axialBaseCanvasRef, props.axialOverlayCanvasRef, "border-[var(--palette-teal-300)]", cls),
		renderCoronal: (cls) =>
			renderViewport("coronal", props.coronalBaseCanvasRef, props.coronalOverlayCanvasRef, "border-[var(--palette-teal-300)]", cls),
		renderSagittal: (cls) =>
			renderViewport("sagittal", props.sagittalBaseCanvasRef, props.sagittalOverlayCanvasRef, "border-[var(--palette-teal-300)]", cls),
		renderPanoramic: (cls) =>
			renderViewport("panoramic", props.panoBaseCanvasRef, props.panoOverlayCanvasRef, "border-[var(--palette-teal-300)]", cls),
		renderCrossSection: (cls) =>
			renderViewport(
				"cross_section",
				props.crossSectionBaseCanvasRef,
				props.crossSectionOverlayCanvasRef,
				"border-[var(--palette-teal-300)]",
				cls,
			),
		renderVolume3D: (cls, options) => (
			<CbctVolume3DViewport
				volume={volume}
				extraClassName={cls}
				isActive={props.activeViewport === "panoramic"}
				onPointerDownCapture={() => props.setActiveViewport("panoramic")}
				onMouseEnter={() => props.onHoverViewport?.("panoramic")}
				onMouseLeave={() => props.onHoverViewport?.(null)}
				onDoubleClick={() => props.handleToggleMaximize("panoramic")}
				isMaximized={maximizedViewport === "panoramic"}
				onToggleMaximize={() => props.handleToggleMaximize("panoramic")}
				nervePoints={props.nervePoints}
				crosshairMm={props.crosshairMm}
				archCurve={archCurve}
				colorMap={props.colorMap}
				implant3DWorld={props.implant3DWorld}
				implants3DWorld={props.implants3DWorld}
				initialPreset={options?.initialPreset}
				hideImplants={options?.hideImplants}
				initialClipping={options?.initialClipping}
			/>
		),
	};

	const commonProps: WorkspaceCommonProps = {
		volume,
		archCurve,
		renderers,
		maximizedViewport,
		mobileActiveTab,
		patientDisplayName,
		activeCrossSection,
		activeCrossSectionIdx,
		crossSections,
		onChangeCrossSectionIdx,
		handleSelectTooth: handleSelectTooth
			? (fdi: number | string) => handleSelectTooth(Number(fdi))
			: undefined,
		crosshairMm: props.crosshairMm,
		onChangeCrosshairMm: props.onChangeCrosshairMm,
		onSelectClinicalPreset: props.onSelectClinicalPreset,
		activePresetId: props.activePresetId,
		onFocusEndoTooth: props.onFocusEndoTooth,
		selectedBrand,
		onSelectBrand,
		selectedDiameterMm,
		onSelectDiameterMm,
		selectedLengthMm,
		onSelectLengthMm,
		windowWidth,
		windowLevel,
		activeViewport: props.activeViewport || "axial",
		setActiveViewport: props.setActiveViewport || (() => {}),
		handleToggleMaximize: props.handleToggleMaximize || (() => {}),
		jawType: props.jawType,
		onSwitchJaw: props.onSwitchJaw,
		crossSectionStepMm: props.crossSectionStepMm,
		onChangeCrossSectionStepMm: props.onChangeCrossSectionStepMm,
		isUnsharpActive: props.isUnsharpActive,
		onToggleUnsharp: props.onToggleUnsharp,
		displayBoneClass: props.displayBoneClass,
		displayMeanHU: props.displayMeanHU,
		displayTorque: props.displayTorque,
		displayNerveClearanceMm: props.displayNerveClearanceMm,
		displayDrillingProtocol: props.displayDrillingProtocol,
		nerveSafetyStatus: resolveNerveSafetyStatus(props.nerveSafetyStatus),
		handleExportToEmr: props.handleExportToEmr,
		handleExportToPlan: props.handleExportToPlan,
		implantEntryXOffsetMm: props.implantEntryXOffsetMm,
		onChangeImplantEntryXOffsetMm: props.onChangeImplantEntryXOffsetMm,
		implantEntryDepthMm: props.implantEntryDepthMm,
		onChangeImplantEntryDepthMm: props.onChangeImplantEntryDepthMm,
		implantAngulationDeg: props.implantAngulationDeg,
		onChangeImplantAngulationDeg: props.onChangeImplantAngulationDeg,
		implantAxisProControls: props.implantAxisProControls,
	};

	const workspaceIdentityKey = resolveCbctWorkspaceIdentityKey(props.patientId, props.studyId, volume);

	if (studioMode === "panoramic") {
		return (
			<PanoramicWorkspace
				key={workspaceIdentityKey}
				{...commonProps}
				onChangeWindowWidth={props.onChangeWindowWidth}
				onChangeWindowLevel={props.onChangeWindowLevel}
				panoThicknessMm={props.panoThicknessMm}
				onChangePanoThicknessMm={props.onChangePanoThicknessMm}
				panoProjectionMode={props.panoProjectionMode}
				onChangePanoProjectionMode={props.onChangePanoProjectionMode}
				onSelectClinicalPreset={props.onSelectClinicalPreset}
				activePresetId={props.activePresetId}
				archControlMode={props.archControlMode}
				onToggleArchControlMode={props.onToggleArchControlMode}
				onAlignOcclusalHorizon={props.onAlignOcclusalHorizon}
				panoTroughPreset={props.panoTroughPreset}
				onSelectPanoTroughPreset={props.onSelectPanoTroughPreset}
				onAutoDetectArch={props.onAutoDetectArch}
				onDrawArch={props.onDrawArch}
				isDrawingArch={props.isDrawingArch}
				onClearArch={props.onClearArch}
				panoTiltMode={props.panoTiltMode}
				onChangePanoTiltMode={props.onChangePanoTiltMode}
				sharpnessAmount={props.sharpnessAmount}
				onChangeSharpnessAmount={props.onChangeSharpnessAmount}
				panoHeightMm={props.panoHeightMm}
				onChangePanoHeightMm={props.onChangePanoHeightMm}
				panoLayerOffsetMm={props.panoLayerOffsetMm}
				onChangePanoLayerOffsetMm={props.onChangePanoLayerOffsetMm}
				nervePoints={props.nervePoints}
				onOpenEndoTab={props.onOpenEndoTab}
				onOpenImplantTab={props.onOpenImplantTab}
			/>
		);
	}
	if (studioMode === "volume3d") {
		return (
			<div
				key={workspaceIdentityKey}
				className="flex-1 flex min-h-0 min-w-0 w-full h-full p-0.5 bg-[var(--paper-soft)]"
				data-testid="cbct-workspace-volume3d-root"
			>
				{renderers.renderVolume3D("flex-1 flex flex-col w-full h-full")}
			</div>
		);
	}
	if (studioMode === "trg") {
		return (
			<CbctTrgFromCtWorkspace
				key={workspaceIdentityKey}
				volume={volume}
				patientDisplayName={patientDisplayName}
				patientId={props.patientId}
				onOpenCephalometry={props.onOpenCephalometry}
			/>
		);
	}
	if (studioMode === "tmj") {
		return (
			<CbctTmjWorkspace
				key={workspaceIdentityKey}
				volume={volume}
				windowWidth={windowWidth}
				windowLevel={windowLevel}
				patientDisplayName={patientDisplayName}
			/>
		);
	}
	if (studioMode === "compare") {
		return (
			<CbctCompareWorkspace
				key={workspaceIdentityKey}
				beforeVolume={volume}
				patientId={props.patientId ?? null}
				patientDisplayName={patientDisplayName}
				currentStudyId={props.studyId ?? volume?.id ?? null}
				windowWidth={windowWidth}
				windowLevel={windowLevel}
				onSelectSecondStudy={props.onSelectSecondStudy}
			/>
		);
	}
	if (studioMode === "endo") return <EndoWorkspace key={workspaceIdentityKey} {...commonProps} activeToothFdi={props.activeToothFdi} />;
	if (studioMode === "implant") return <ImplantWorkspace key={workspaceIdentityKey} {...commonProps} />;
	return <MprQuadWorkspace key={workspaceIdentityKey} {...commonProps} viewLayout={viewLayout} />;
};
