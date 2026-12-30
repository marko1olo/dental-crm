/**
 * CbctStudioWorkspaceMain.tsx — основная рабочая зона 3D-студии КЛКТ (Layer 4).
 * Возвращает React.Fragment без лишних div-обёрток, чтобы не нарушать flex-макет <main>.
 */

import React, { useCallback } from "react";
import type { ImagingStudy } from "@dental/shared";
import { CbctLeftToolDock } from "../../CbctLeftToolDock";
import { CbctMprViewportsGrid } from "../../mpr/CbctMprViewportsGrid";
import type {
	CbctMeasurementKind,
	CbctMeasurementPlane,
	CbctRegistryEntry,
} from "../../mpr/measurements/cbctMeasurementRegistryAdapter";
import { resolvePanoramicVerticalCoverage } from "../../dentalCurveEngine";
import {
	sliceStlMeshOnMprPlane,
	type RegisteredStlMeshOverlay,
} from "../../stlRegistrationWorkerBridge";
import type { useCbctStudioController } from "../useCbctStudioController";
import {
	resolveDockColorMap,
	type CbctCephLaunchPayload,
	type CbctStudioModalState,
} from "./cbctStudioModalHelpers";
import { CbctStudioSidebarSlotsSection } from "./CbctStudioSidebarSlotsSection";

type CbctStudioController = ReturnType<typeof useCbctStudioController>;
type CbctOverlayViewport = Parameters<CbctStudioController["renderViewportOverlays"]>[0];

function renderStlContourOverlaySvg(params: {
	readonly viewport: CbctOverlayViewport;
	readonly stlOverlay: RegisteredStlMeshOverlay;
	readonly state: CbctStudioModalState;
}): React.ReactNode {
	const { viewport, stlOverlay, state } = params;
	if (!state.volume) return null;
	if (viewport !== "axial" && viewport !== "coronal" && viewport !== "sagittal") {
		return null;
	}
	const normal: [number, number, number] =
		viewport === "axial" ? [0, 0, 1] : viewport === "coronal" ? [0, 1, 0] : [1, 0, 0];
	const segs = sliceStlMeshOnMprPlane({
		overlay: stlOverlay,
		planeNormal: normal,
		planePoint: [state.crosshairMm.x, state.crosshairMm.y, state.crosshairMm.z],
	});
	if (segs.length === 0) return null;
	const halfW = Math.max(20, state.volume.physicalSizeMm.x * 0.5);
	const halfH = Math.max(20, (viewport === "axial" ? state.volume.physicalSizeMm.y : state.volume.physicalSizeMm.z) * 0.5);
	return (
		<svg
			viewBox={`${-halfW} ${-halfH} ${halfW * 2} ${halfH * 2}`}
			className="absolute inset-0 w-full h-full pointer-events-none z-20"
			preserveAspectRatio="xMidYMid meet"
			data-testid={`cbct-stl-contour-overlay-${viewport}`}
		>
			{segs.slice(0, 600).map((s, idx) => {
				const x1 = viewport === "sagittal" ? s.a[1] : s.a[0];
				const y1 = viewport === "axial" ? s.a[1] : -s.a[2];
				const x2 = viewport === "sagittal" ? s.b[1] : s.b[0];
				const y2 = viewport === "axial" ? s.b[1] : -s.b[2];
				return (
					<line
						key={idx}
						x1={x1}
						y1={y1}
						x2={x2}
						y2={y2}
						stroke="#14b8a6"
						strokeWidth={0.45}
						strokeLinecap="round"
					/>
				);
			})}
		</svg>
	);
}

export interface CbctStudioWorkspaceMainProps {
	readonly studyId?: string | undefined;
	readonly studyDateIso: string | null;
	readonly patientId?: string | null | undefined;
	readonly state: CbctStudioModalState;
	readonly ctrl: CbctStudioController;
	readonly activeViewportLabel?: string | undefined;
	readonly hasActiveViewportWindowOverride: boolean;
	readonly onResetViewportWindow: () => void;
	readonly implantAxisProControls: React.ComponentProps<typeof CbctMprViewportsGrid>["implantAxisProControls"];
	readonly measurementEntries: readonly CbctRegistryEntry[];
	readonly currentMeasurementPlane: CbctMeasurementPlane | null;
	readonly onJumpToMeasurement: (anchorMm: { x: number; y: number; z: number }, plane: CbctMeasurementPlane | null) => void;
	readonly onToggleMeasurementVisibility: (kind: CbctMeasurementKind, sourceId: string) => void;
	readonly onChangeMeasurementToothFdi: (kind: CbctMeasurementKind, sourceId: string, fdiTooth: string | null) => void;
	readonly onDeleteMeasurement: (kind: CbctMeasurementKind, sourceId: string) => void;
	readonly onSaveMeasurementsToEmr: () => void;
	readonly stlOverlay: RegisteredStlMeshOverlay | null;
	readonly showStlContours: boolean;
	readonly setStlOverlay: React.Dispatch<React.SetStateAction<RegisteredStlMeshOverlay | null>>;
	readonly setShowStlContours: React.Dispatch<React.SetStateAction<boolean>>;
	readonly embedded2DStudy: ImagingStudy | null;
	readonly setEmbedded2DStudy: React.Dispatch<React.SetStateAction<ImagingStudy | null>>;
	readonly onOpenCephalometry: (payload: CbctCephLaunchPayload) => void;
}

export const CbctStudioWorkspaceMain: React.FC<CbctStudioWorkspaceMainProps> = ({
	studyId,
	studyDateIso,
	patientId,
	state,
	ctrl,
	activeViewportLabel,
	hasActiveViewportWindowOverride,
	onResetViewportWindow,
	implantAxisProControls,
	measurementEntries,
	currentMeasurementPlane,
	onJumpToMeasurement,
	onToggleMeasurementVisibility,
	onChangeMeasurementToothFdi,
	onDeleteMeasurement,
	onSaveMeasurementsToEmr,
	stlOverlay,
	showStlContours,
	setStlOverlay,
	setShowStlContours,
	embedded2DStudy,
	setEmbedded2DStudy,
	onOpenCephalometry,
}) => {
	const { studioMode } = state;
	const { handleSelectStudioMode } = ctrl;

	const renderViewportOverlaysWithStl = useCallback(
		(viewport: CbctOverlayViewport) => {
			const baseOverlay = ctrl.renderViewportOverlays(viewport);
			if (!stlOverlay || !showStlContours || !state.volume) return baseOverlay;
			const stlSvg = renderStlContourOverlaySvg({ viewport, stlOverlay, state });
			if (!stlSvg) return baseOverlay;
			return (
				<>
					{baseOverlay}
					{stlSvg}
				</>
			);
		},
		[
			ctrl.renderViewportOverlays,
			stlOverlay,
			showStlContours,
			state.volume,
			state.crosshairMm.x,
			state.crosshairMm.y,
			state.crosshairMm.z,
		],
	);

	return (
		<>
			{studioMode !== "trg" && studioMode !== "compare" && (
				<CbctLeftToolDock
					activeTool={state.activeTool}
					onSelectTool={state.setActiveTool}
					volume={state.volume}
					activePresetId={state.activePreset}
					onSelectPreset={ctrl.handleSelectPreset}
					colorMap={resolveDockColorMap(state.colorMap)}
					onSelectColorMap={(m) => ctrl.handleChangeColorMap(m)}
					sharpenAmount={state.sharpenAmount}
					onChangeSharpenAmount={ctrl.handleChangeSharpenAmount}
					gamma={state.gamma}
					onChangeGamma={state.setGamma}
					denoiseAmount={state.denoiseAmount}
					onChangeDenoiseAmount={state.setDenoiseAmount}
					metalArtifactReduction={state.metalArtifactReduction}
					onToggleMetalArtifactReduction={state.setMetalArtifactReduction}
					slabMode={state.slabMode}
					onSelectSlabMode={state.setSlabMode}
					slabThicknessMm={state.slabThicknessMm}
					onChangeSlabThicknessMm={state.setSlabThicknessMm}
					invertColors={state.invertColors}
					onToggleInvertColors={() => state.setInvertColors((prev) => !prev)}
					windowWidth={state.activeWindowWidth}
					windowLevel={state.activeWindowLevel}
					onChangeWindowWidth={state.setScopedWindowWidth}
					onChangeWindowLevel={state.setScopedWindowLevel}
					windowScope={state.windowScope}
					onChangeWindowScope={state.changeWindowScope}
					activeViewportLabel={activeViewportLabel}
					hasActiveViewportWindowOverride={hasActiveViewportWindowOverride}
					onResetViewportWindow={onResetViewportWindow}
					onOpenSettings={() => state.setIsSettingsOpen(true)}
					onOpenDicomFolder={() => ctrl.dicomLoader.folderInputRef.current?.click()}
					onOpenLesionVolume={() => {
						state.setIsSidebarOpen(true);
						state.setInspectorSection("measurements");
					}}
					onOpenRidgeWidth={() => {
						state.setIsSidebarOpen(true);
						state.setInspectorSection("plan");
					}}
					onResetAll={ctrl.handleResetAll}
					onResetView={ctrl.handleResetAll}
					showDentalArch={state.showDentalArch}
					onToggleDentalArch={() => {
						state.setShowDentalArch((prev) => {
							const next = !prev;
							if (next && state.studioMode !== "panoramic") ctrl.handleSelectStudioMode("panoramic");
							return next;
						});
					}}
					onAutoDetectArch={ctrl.handleAutoDetectArch}
				/>
			)}

			<CbctMprViewportsGrid
				isSidebarOpen={state.isSidebarOpen}
				onToggleSidebar={() => state.setIsSidebarOpen((prev) => !prev)}
				mobileActiveTab={state.mobileActiveTab}
				patientDisplayName={state.patientDisplayName}
				patientId={patientId ?? undefined}
				studyId={studyId}
				onSelectMobileTab={(tab) => {
					state.setMobileActiveTab(tab);
					if (tab === "planner" && studioMode !== "implant") {
						handleSelectStudioMode("implant");
					} else if (tab === "panoramic" && studioMode !== "panoramic") {
						handleSelectStudioMode("panoramic");
					} else if (tab === "endo" && studioMode !== "endo") {
						handleSelectStudioMode("endo");
					} else if (tab === "volume3d" && studioMode !== "volume3d") {
						handleSelectStudioMode("volume3d");
					} else if (tab === "trg" && studioMode !== "trg") {
						handleSelectStudioMode("trg");
					} else if ((tab === "axial" || tab === "coronal" || tab === "sagittal") && studioMode !== "diagnostic" && studioMode !== "endo") {
						handleSelectStudioMode("diagnostic");
						state.setMobileActiveTab(tab);
					}
				}}
				volume={state.volume}
				dicomLoadingStatus={ctrl.dicomLoader.dicomLoadingStatus}
				dicomProgress={ctrl.dicomLoader.dicomProgress}
				dicomLoadError={ctrl.dicomLoader.dicomLoadError}
				onAbortDicomLoad={ctrl.dicomLoader.abortLoad}
				onRetryDicomLoad={ctrl.dicomLoader.retryLastLoad}
				maximizedViewport={state.maximizedViewport}
				viewLayout={state.viewLayout}
				studioMode={studioMode}
				onSelectStudioMode={handleSelectStudioMode}
				folderInputRef={ctrl.dicomLoader.folderInputRef}
				zipInputRef={ctrl.dicomLoader.zipInputRef}
				handleDicomFilesChange={ctrl.dicomLoader.handleDicomFilesChange}
				activeViewport={state.activeViewport}
				setActiveViewport={state.setActiveViewport}
				hoveredViewport={state.hoveredViewport}
				onHoverViewport={state.setHoveredViewport}
				showEdgeRulers={state.showEdgeRulers}
				handleToggleMaximize={ctrl.handleToggleMaximize}
				axialBaseCanvasRef={state.axialBaseCanvasRef}
				axialOverlayCanvasRef={state.axialOverlayCanvasRef}
				coronalBaseCanvasRef={state.coronalBaseCanvasRef}
				coronalOverlayCanvasRef={state.coronalOverlayCanvasRef}
				sagittalBaseCanvasRef={state.sagittalBaseCanvasRef}
				sagittalOverlayCanvasRef={state.sagittalOverlayCanvasRef}
				panoBaseCanvasRef={state.panoBaseCanvasRef}
				panoOverlayCanvasRef={state.panoOverlayCanvasRef}
				crossSectionBaseCanvasRef={state.crossSectionBaseCanvasRef}
				crossSectionOverlayCanvasRef={state.crossSectionOverlayCanvasRef}
				handleCanvasDoubleClick={ctrl.interactions.handleCanvasDoubleClick}
				handleCanvasMouseDown={ctrl.interactions.handleCanvasMouseDown}
				handleCanvasMouseMove={ctrl.interactions.handleCanvasMouseMove}
				handleCanvasMouseUp={ctrl.interactions.handleCanvasMouseUp}
				handleCanvasWheel={ctrl.interactions.handleCanvasWheel}
				getCanvasCursor={ctrl.interactions.getCanvasCursor}
				crosshairMm={state.crosshairMm}
				onChangeCrosshairMm={state.setCrosshairMm}
				colorMap={state.colorMap}
				onFocusEndoTooth={ctrl.focusEndoToothRoi}
				currentVoxel={state.currentVoxel}
				slabMode={state.slabMode}
				slabThicknessMm={state.slabThicknessMm}
				obliqueAngles={state.obliqueAngles}
				setObliqueAngles={state.setObliqueAngles}
				handleFullResetViewport={ctrl.handleFullResetViewport}
				activeRotationHandle={ctrl.interactions.activeRotationHandle}
				isShiftRotating={ctrl.interactions.isShiftRotating}
				hoveredHandle={ctrl.interactions.hoveredHandle}
				transforms={state.transforms}
				windowWidth={state.windowWidth}
				windowLevel={state.windowLevel}
				renderViewportOverlays={renderViewportOverlaysWithStl}
				handlePanoMouseDown={ctrl.interactions.handlePanoMouseDown}
				handlePanoMouseMove={ctrl.interactions.handlePanoMouseMove}
				handlePanoMouseUp={ctrl.interactions.handlePanoMouseUp}
				handleCrossSectionMouseDown={ctrl.interactions.handleCrossSectionMouseDown}
				handleCrossSectionMouseMove={ctrl.interactions.handleCrossSectionMouseMove}
				handleCrossSectionMouseUp={ctrl.interactions.handleCrossSectionMouseUp}
				dragImplantPart={state.dragImplantPart}
				hoveredImplantPart={state.hoveredImplantPart}
				activeCrossSection={state.activeCrossSection}
				activeCrossSectionIdx={state.activeCrossSectionIdx}
				crossSections={state.crossSections}
				onLoadDemoVolume={ctrl.dicomLoader.handleLoadDemoVolume}
				activeTool={state.activeTool}
				onSelectTool={state.setActiveTool}
				rulers={state.rulers}
				onClearRulers={ctrl.handleClearRulers}
				angles={state.angles}
				onClearAngles={ctrl.handleClearAngles}
				onSelectQuickWlPreset={ctrl.handleSelectQuickWlPreset}
				handleSelectTooth={ctrl.interactions.handleSelectTooth}
				archCurve={state.archCurve}
				jawType={state.jawType}
				onSwitchJaw={ctrl.handleSwitchJaw}
				activeToothFdi={state.activeCrossSection?.nearestToothFdi}
				isUnsharpActive={state.isUnsharpActive}
				onToggleUnsharp={ctrl.handleToggleUnsharp}
				onChangeCrossSectionIdx={state.setActiveCrossSectionIdx}
				selectedBrand={state.selectedBrand}
				onSelectBrand={state.setSelectedBrand}
				selectedDiameterMm={state.selectedDiameterMm}
				onSelectDiameterMm={state.setSelectedDiameterMm}
				selectedLengthMm={state.selectedLengthMm}
				onSelectLengthMm={state.setSelectedLengthMm}
				displayBoneClass={state.displayBoneClass}
				displayMeanHU={state.displayMeanHU ?? null}
				displayTorque={state.displayTorque}
				displayNerveClearanceMm={state.displayNerveClearanceMm ?? null}
				displayDrillingProtocol={state.displayDrillingProtocol}
				nerveSafetyStatus={state.nerveAuditResult.safetyStatus === "danger" ? "danger" : state.nerveAuditResult.safetyStatus === "warning" ? "warning" : "safe"}
				nervePoints={state.nervePoints}
				interpolatedNerve3D={state.interpolatedNerve3D}
				implant3DWorld={state.implant3DWorld}
				implants3DWorld={state.implants3DWorld}
				nerveAuditResult={state.nerveAuditResult}
				handleExportToEmr={ctrl.handleExportToEmr}
				handleExportToPlan={ctrl.handleExportToPlan}
				onChangeWindowWidth={state.setWindowWidth}
				onChangeWindowLevel={state.setWindowLevel}
				onChangeSlabThicknessMm={state.setSlabThicknessMm}
				onChangeSlabMode={state.setSlabMode}
				onSelectClinicalPreset={ctrl.handleSelectClinicalPreset}
				activePresetId={state.activePreset}
				panoThicknessMm={state.panoThicknessMm}
				onChangePanoThicknessMm={state.setManualPanoThicknessMm}
				panoProjectionMode={state.panoProjectionMode}
				onChangePanoProjectionMode={state.setPanoProjectionMode}
				crossSectionStepMm={state.crossSectionStepMm}
				onChangeCrossSectionStepMm={state.setCrossSectionStepMm}
				implantEntryXOffsetMm={state.implantEntryXOffsetMm}
				onChangeImplantEntryXOffsetMm={state.setImplantEntryXOffsetMm}
				implantEntryDepthMm={state.implantEntryDepthMm}
				onChangeImplantEntryDepthMm={state.setImplantEntryDepthMm}
				implantAngulationDeg={state.implantAngulationDeg}
				onChangeImplantAngulationDeg={state.setImplantAngulationDeg}
				archControlMode={state.archControlMode}
				onToggleArchControlMode={() => state.setArchControlMode((m) => (m === "magnetic_5" ? "full_16" : "magnetic_5"))}
				onAlignOcclusalHorizon={ctrl.handleAlignOcclusalHorizon}
				panoTroughPreset={state.panoTroughPreset}
				onSelectPanoTroughPreset={state.selectPanoTroughPreset}
				onAutoDetectArch={ctrl.handleAutoDetectArch}
				onDrawArch={ctrl.handleDrawArch}
				isDrawingArch={state.isDrawingArch}
				onClearArch={ctrl.handleClearArch}
				panoTiltMode={state.panoTiltMode}
				onChangePanoTiltMode={state.setPanoTiltMode}
				sharpnessAmount={state.panoSharpnessAmount}
				onChangeSharpnessAmount={state.setPanoSharpnessAmount}
				panoHeightMm={
					state.panoHeightMm ??
					(state.volume ? Math.round(resolvePanoramicVerticalCoverage(state.volume).heightMm) : undefined)
				}
				onChangePanoHeightMm={state.setPanoHeightMm}
				panoLayerOffsetMm={state.panoLayerOffsetMm}
				onChangePanoLayerOffsetMm={state.setPanoLayerOffsetMm}
				onOpenEndoTab={() => handleSelectStudioMode("endo")}
				onOpenImplantTab={() => handleSelectStudioMode("implant")}
				implantAxisProControls={implantAxisProControls}
				onOpenCephalometry={onOpenCephalometry}
			/>

			<CbctStudioSidebarSlotsSection
				studyId={studyId}
				studyDateIso={studyDateIso}
				patientId={patientId}
				state={state}
				ctrl={ctrl}
				renderViewportOverlays={renderViewportOverlaysWithStl}
				implantAxisProControls={implantAxisProControls}
				measurementEntries={measurementEntries}
				currentMeasurementPlane={currentMeasurementPlane}
				onJumpToMeasurement={onJumpToMeasurement}
				onToggleMeasurementVisibility={onToggleMeasurementVisibility}
				onChangeMeasurementToothFdi={onChangeMeasurementToothFdi}
				onDeleteMeasurement={onDeleteMeasurement}
				onSaveMeasurementsToEmr={onSaveMeasurementsToEmr}
				showStlContours={showStlContours}
				setStlOverlay={setStlOverlay}
				setShowStlContours={setShowStlContours}
				embedded2DStudy={embedded2DStudy}
				setEmbedded2DStudy={setEmbedded2DStudy}
			/>
		</>
	);
};
