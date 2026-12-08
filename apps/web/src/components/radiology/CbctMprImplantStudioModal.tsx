import React, { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getTissueNameFromHU } from "./cbctMprMath";
import { CbctHotkeysStatusBar } from "./CbctHotkeysStatusBar";
import { CbctLeftToolDock } from "./CbctLeftToolDock";
import {
	type StudioMode,
	type ViewLayoutMode,
	type CbctMprImplantStudioModalProps,
	DEFAULT_IAN_NERVE_POINTS,
	formatNerveNodesPlural,
	ROTATE_CURSOR,
} from "./mpr/cbctStudioTypes";
import { CbctHeaderBar } from "./mpr/CbctHeaderBar";
import { CbctBalanceAndColorBar } from "./mpr/CbctBalanceAndColorBar";
import { CbctSettingsDrawer } from "./mpr/CbctSettingsDrawer";
import { CbctRightSidebar } from "./mpr/CbctRightSidebar";
import { CbctMprViewportsGrid } from "./mpr/CbctMprViewportsGrid";
import { RadiologyConsultationSplit } from "./RadiologyConsultationSplit";
import { DentalLabStudioModal } from "../lab/DentalLabStudioModal";
import type { CbctVoxelVolume } from "./cbctMprMath";
import type { RadiologyStudy } from "./types.js";
import { useCbctStudioModalState } from "./studioModal/useCbctStudioModalState";
import { useCbctStudioController } from "./studioModal/useCbctStudioController";
import { useCbctDicomLoader } from "./mpr/useCbctDicomLoader";
import { CbctEmptyVolumeDropzone } from "./mpr/CbctEmptyVolumeDropzone";
import "./tuner/cbctTunerStyles.css";

export type { StudioMode, ViewLayoutMode, CbctMprImplantStudioModalProps };
export { DEFAULT_IAN_NERVE_POINTS, formatNerveNodesPlural, ROTATE_CURSOR, getTissueNameFromHU };
export { useCbctDicomLoader, CbctEmptyVolumeDropzone };

export const CbctMprImplantStudioModal: React.FC<
	CbctMprImplantStudioModalProps & {
		readonly initialViewLayout?: ViewLayoutMode | undefined;
		readonly initialVolume?: CbctVoxelVolume | null | undefined;
	}
> = (props) => {
	const {
		isOpen, onClose, study, patientName, patientId, onApplyToDiary, onApplyToDiary043, onApplyToPlan,
		initialStudioMode, initialSidebarOpen, initialCaliper, initialViewLayout, initialVolume, initialImageIds, autoLoadDemo,
		initialTool, initialNervePoints,
	} = props;
	const effectiveApplyToDiary = onApplyToDiary ?? onApplyToDiary043;
	const modalId = "cbct-studio-modal";
	const modalContainerRef = useRef<HTMLDivElement | null>(null);

	const studyDoctorId = study && typeof study === "object" && "doctorId" in study && typeof study.doctorId === "string" ? study.doctorId : undefined;
	const studyDoctorName = study && typeof study === "object" && "doctorName" in study && typeof study.doctorName === "string" ? study.doctorName : undefined;
	const consultationStudy = study && typeof study === "object" && "id" in study && typeof study.id === "string"
		? {
				id: study.id,
				modality: "modality" in study && typeof study.modality === "string" ? study.modality : "cbct_3d",
				studyDate: "studyDate" in study && typeof study.studyDate === "string" ? study.studyDate : new Date().toISOString(),
				...("title" in study && typeof study.title === "string" ? { title: study.title } : {}),
		  }
		: undefined;

	const state = useCbctStudioModalState({
		initialStudioMode, initialSidebarOpen, initialCaliper, initialViewLayout, initialVolume,
		initialTool, initialNervePoints, patientName: patientName ?? undefined, patientId: patientId ?? undefined,
	});

	const ctrl = useCbctStudioController({
		isOpen, onClose, study: (study && "studyType" in study ? (study as RadiologyStudy) : null), patientName: patientName ?? undefined, patientId: patientId ?? undefined, onApplyToDiary: effectiveApplyToDiary, onApplyToDiary043: effectiveApplyToDiary, onApplyToPlan,
		initialVolume, initialImageIds, autoLoadDemo, state, modalContainerRef,
	});

	const { studioMode } = state;
	const { handleSelectStudioMode } = ctrl;
	const [isHelpOpen, setIsHelpOpen] = useState(false);

	if (!isOpen) return null;

	if (ctrl.isLabOrderModalOpen && ctrl.labOrderDraft) {
		const standaloneLab = (
			<DentalLabStudioModal
				isOpen={true}
				onClose={() => ctrl.setIsLabOrderModalOpen(false)}
				initialOrder={ctrl.labOrderDraft}
				patientId={patientId ?? undefined}
				patientName={state.patientDisplayName}
				doctorId={studyDoctorId}
				doctorName={studyDoctorName}
				initialToothFdi={ctrl.labOrderDraft.toothFdi ?? undefined}
				onOrderSaved={() => ctrl.setIsLabOrderModalOpen(false)}
			/>
		);
		return typeof document !== "undefined" && document.body ? createPortal(standaloneLab, document.body) : standaloneLab;
	}

	const modalContent = (
		<div
			id={`cbct-modal-${modalId}`}
			data-testid="cbct-studio-modal"
			className={`fixed inset-0 z-50 flex flex-col bg-[var(--paper)] text-[var(--ink)] font-sans select-none overflow-hidden ${
				state.isFullscreen ? "p-0" : "p-0 sm:p-2 bg-[var(--paper-soft)]/80 backdrop-blur-sm"
			}`}
		>
			<div
				ref={modalContainerRef}
				className="flex-1 flex flex-col w-full h-full min-h-0 bg-[var(--paper)] border border-[var(--line)] rounded-lg overflow-hidden shadow-2xl relative"
				onDragOver={(e) => {
					e.preventDefault();
					ctrl.dicomLoader.setIsDragOverWindow(true);
				}}
				onDragLeave={() => ctrl.dicomLoader.setIsDragOverWindow(false)}
				onDrop={ctrl.dicomLoader.handleDropFiles}
			>
				<CbctHeaderBar
					modalId={modalId}
					patientDisplayName={state.patientDisplayName}
					resolvedPatientName={state.patientDisplayName}
					loadedSliceCount={state.loadedSliceCount}
					volume={state.volume}
					studioMode={state.studioMode}
					handleSelectStudioMode={ctrl.handleSelectStudioMode}
					handleExportToEmr={ctrl.handleExportToEmr}
					handleExportCbctToFinance={ctrl.handleExportCbctToFinance}
					handleExportToPlan={ctrl.handleExportToPlan}
					handleExportToLab={ctrl.handleExportToLab}
					isSidebarOpen={state.isSidebarOpen}
					setIsSidebarOpen={state.setIsSidebarOpen}
					isStudioMenuOpen={state.isStudioMenuOpen}
					setIsStudioMenuOpen={state.setIsStudioMenuOpen}
					studioMenuRef={state.studioMenuRef}
					handleResetAll={ctrl.handleResetAll}
					handleAutoDetectArch={ctrl.handleAutoDetectArch}
					showDentalArch={state.showDentalArch}
					setShowDentalArch={state.setShowDentalArch}
					showEdgeRulers={state.showEdgeRulers}
					setShowEdgeRulers={state.setShowEdgeRulers}
					archControlMode={state.archControlMode}
					onToggleArchControlMode={() => state.setArchControlMode((m) => (m === "magnetic_5" ? "full_16" : "magnetic_5"))}
					handleAlignOcclusalHorizon={ctrl.handleAlignOcclusalHorizon}
					handleExportPdfReport={ctrl.handleExportPdfReport}
					maximizedViewport={state.maximizedViewport}
					setMaximizedViewport={state.setMaximizedViewport}
					viewLayout={state.viewLayout}
					setViewLayout={state.setViewLayout}
					isFullscreen={state.isFullscreen}
					handleToggleFullscreenModal={() => state.setIsFullscreen((prev) => !prev)}
					onClose={ctrl.handleCloseStudio}
					onOpenPopoutWindow={ctrl.handleOpenPopoutWindow}
					studyId={study?.id}
					patientId={patientId ?? undefined}
					activePresetId={state.activePreset}
					onSelectPreset={ctrl.handleSelectPreset}
					crossSectionStepMm={state.crossSectionStepMm}
					onChangeCrossSectionStepMm={state.setCrossSectionStepMm}
					isUnsharpActive={state.isUnsharpActive}
					onToggleUnsharp={ctrl.handleToggleUnsharp}
					sharpenAmount={state.isUnsharpActive ? 0.18 : 0.0}
					windowWidth={state.windowWidth}
					onChangeWindowWidth={state.setWindowWidth}
					windowLevel={state.windowLevel}
					onChangeWindowLevel={state.setWindowLevel}
					slabThicknessMm={state.slabThicknessMm}
					onChangeSlabThicknessMm={state.setSlabThicknessMm}
					slabMode={state.slabMode}
					onChangeSlabMode={state.setSlabMode}
					panoThicknessMm={state.panoThicknessMm}
					onChangePanoThicknessMm={state.setPanoThicknessMm}
					onSelectClinicalPreset={ctrl.handleSelectClinicalPreset}
					onCopySnapshotToClipboard={ctrl.clipboardSnapshot.copySnapshotToClipboard}
					onOpenComparisonSplit={() => state.setIsComparisonSplitOpen(true)}
				/>

				<CbctBalanceAndColorBar
					windowWidth={state.windowWidth}
					windowLevel={state.windowLevel}
					onChangeWindowWidth={state.setWindowWidth}
					onChangeWindowLevel={state.setWindowLevel}
					sharpenAmount={state.sharpenAmount}
					onChangeSharpenAmount={ctrl.handleChangeSharpenAmount}
					colorMap={state.colorMap}
					onChangeColorMap={ctrl.handleChangeColorMap}
					activePresetId={state.activePreset}
					onSelectPreset={ctrl.handleSelectPreset}
					invertColors={state.invertColors}
					onToggleInvertColors={() => state.setInvertColors((prev) => !prev)}
					onOpenSettings={() => state.setIsSettingsOpen(true)}
				/>

				<main className="flex-1 flex min-h-0 w-full overflow-hidden relative">
					<CbctLeftToolDock
						activeTool={state.activeTool}
						onSelectTool={state.setActiveTool}
						activePresetId={state.activePreset}
						onSelectPreset={ctrl.handleSelectPreset}
						colorMap={state.colorMap as "grayscale" | "bone_density" | "endo" | "inverted"}
						onSelectColorMap={(m) => ctrl.handleChangeColorMap(m)}
						sharpenAmount={state.sharpenAmount}
						onChangeSharpenAmount={ctrl.handleChangeSharpenAmount}
						slabMode={state.slabMode}
						onSelectSlabMode={state.setSlabMode}
						slabThicknessMm={state.slabThicknessMm}
						onChangeSlabThicknessMm={state.setSlabThicknessMm}
						invertColors={state.invertColors}
						onToggleInvertColors={() => state.setInvertColors((prev) => !prev)}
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

					<CbctMprViewportsGrid
						isSidebarOpen={state.isSidebarOpen}
						onToggleSidebar={() => state.setIsSidebarOpen((prev) => !prev)}
						mobileActiveTab={state.mobileActiveTab}
						patientDisplayName={state.patientDisplayName}
						patientId={patientId ?? undefined}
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
							} else if ((tab === "axial" || tab === "coronal" || tab === "sagittal") && studioMode !== "diagnostic" && studioMode !== "endo") {
								handleSelectStudioMode("diagnostic");
								state.setMobileActiveTab(tab);
							}
						}}
						volume={state.volume}
						dicomLoadingStatus={ctrl.dicomLoader.dicomLoadingStatus}
						dicomProgress={ctrl.dicomLoader.dicomProgress}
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
						renderViewportOverlays={ctrl.renderViewportOverlays}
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
						onChangePanoThicknessMm={state.setPanoThicknessMm}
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
						implantAxisProControls={{
							mesioDistalDeg: state.implantMesioDistalDeg,
							onChangeMesioDistalDeg: state.setImplantMesioDistalDeg,
							abutmentAngleDeg: state.abutmentAngleDeg,
							onChangeAbutmentAngleDeg: state.setAbutmentAngleDeg,
							showVirtualCrown: state.showVirtualCrown,
							onToggleVirtualCrown: () => state.setShowVirtualCrown((v) => !v),
							implantViewFocusMode: state.implantViewFocusMode,
							onToggleImplantCentricLock: state.toggleImplantCentricLock,
							radialSpinDeg: state.radialSpinDeg,
							onChangeRadialSpinDeg: state.updateRadialSpinDeg,
							plannedImplants: state.plannedImplants,
							activeImplantId: state.activeImplantId,
							onAddPlannedImplant: () => { state.addPlannedImplantAtSite(); },
							onSelectPlannedImplant: state.selectPlannedImplant,
							onAlignImplantsParallel: () => { state.alignPlannedImplantsParallel(); },
							canUndo: state.canUndoImplant,
							canRedo: state.canRedoImplant,
							onUndo: () => { state.undoImplantAction(); },
							onRedo: () => { state.redoImplantAction(); },
							safetyHalo: state.safetyHaloResult,
							positionCriticReport: state.positionCriticReport,
							onRunPositionCritic: () => { state.runImplantPositionCritic(); },
							onApplyGhostCorrection: () => { state.applyGhostPositionCorrection(); },
						}}
					/>

					<CbctRightSidebar
						isSidebarOpen={state.isSidebarOpen}
						setIsSidebarOpen={state.setIsSidebarOpen}
						mobileActiveTab={state.mobileActiveTab}
						activeCrossSection={state.activeCrossSection}
						activeCrossSectionIdx={state.activeCrossSectionIdx}
						setActiveCrossSectionIdx={state.setActiveCrossSectionIdx}
						crossSections={state.crossSections}
						studioMode={state.studioMode}
						setStudioMode={state.setStudioMode}
						implantAngulationDeg={state.implantAngulationDeg}
						setImplantAngulationDeg={state.setImplantAngulationDeg}
						volume={state.volume}
						handleToggleMaximize={ctrl.handleToggleMaximize}
						crossSectionBaseCanvasRef={state.crossSectionBaseCanvasRef}
						crossSectionOverlayCanvasRef={state.crossSectionOverlayCanvasRef}
						handleCrossSectionMouseDown={ctrl.interactions.handleCrossSectionMouseDown}
						handleCrossSectionMouseMove={ctrl.interactions.handleCrossSectionMouseMove}
						handleCrossSectionMouseUp={ctrl.interactions.handleCrossSectionMouseUp}
						dragImplantPart={state.dragImplantPart}
						hoveredImplantPart={state.hoveredImplantPart}
						handleFullResetViewport={ctrl.handleFullResetViewport}
						maximizedViewport={state.maximizedViewport}
						windowWidth={state.windowWidth}
						windowLevel={state.windowLevel}
						renderViewportOverlays={ctrl.renderViewportOverlays}
						sampledVoxelHU={state.sampledVoxelHU}
						handleSelectTooth={ctrl.interactions.handleSelectTooth}
						implant3DWorld={state.implant3DWorld}
						nerveAuditResult={state.nerveAuditResult}
						huSamplingResult={state.huSamplingResult}
						currentImplantSpec={state.currentImplantSpec}
						nervePoints={state.nervePoints}
						setNervePoints={state.setNervePoints}
						nerveTotalLengthMm={state.nerveTotalLengthMm}
						selectedNerveNodeIdx={state.selectedNerveNodeIdx}
						setSelectedNerveNodeIdx={state.setSelectedNerveNodeIdx}
						activeNerveSide={state.activeNerveSide}
						onSwitchNerveSide={state.setActiveNerveSide}
						displayBoneClass={state.displayBoneClass}
						displayMeanHU={state.displayMeanHU ?? null}
						displayTorque={state.displayTorque}
						displayNerveClearanceMm={state.displayNerveClearanceMm ?? null}
						displayDrillingProtocol={state.displayDrillingProtocol}
						selectedBrand={state.selectedBrand}
						setSelectedBrand={state.setSelectedBrand}
						selectedDiameterMm={state.selectedDiameterMm}
						setSelectedDiameterMm={state.setSelectedDiameterMm}
						selectedLengthMm={state.selectedLengthMm}
						setSelectedLengthMm={state.setSelectedLengthMm}
						implantEntryXOffsetMm={state.implantEntryXOffsetMm}
						setImplantEntryXOffsetMm={state.setImplantEntryXOffsetMm}
						setImplantEntryDepthMm={state.setImplantEntryDepthMm}
						activeCaliper={state.activeCaliper}
						handleExportToEmr={ctrl.handleExportToEmr}
						handleExportPdfReport={() => { void ctrl.handleExportPdfReport(); }}
						handleExportToPlan={ctrl.handleExportToPlan}
						handleExportToSchedule={ctrl.handleExportToSchedule}
						handleExportToFinance={ctrl.handleExportCbctToFinance}
						studyId={study?.id}
						patientId={patientId ?? undefined}
						archCurve={state.archCurve}
						jawType={state.jawType}
						onApplyArchCurve={state.setArchCurve}
					/>
				</main>

				<CbctHotkeysStatusBar
					activeViewport={state.activeViewport}
					isHelpOpen={isHelpOpen}
					onToggleHelp={() => setIsHelpOpen((prev) => !prev)}
					isPanelOpen={state.isSidebarOpen}
					onTogglePanel={() => state.setIsSidebarOpen((prev) => !prev)}
					isMaximized={state.maximizedViewport !== null}
					onToggleMaximize={() => ctrl.handleToggleMaximize(state.activeViewport)}
					isVolume3DActive={
						state.studioMode !== "panoramic" &&
						state.studioMode !== "implant" &&
						(state.activeViewport === "panoramic" || state.maximizedViewport === "panoramic")
					}
				/>

				{state.isSettingsOpen && (
					<CbctSettingsDrawer
						isOpen={state.isSettingsOpen}
						onClose={() => state.setIsSettingsOpen(false)}
						onApplySaved={ctrl.handleApplyDoctorSettings}
					/>
				)}

				{state.isComparisonSplitOpen && (
					<div className="fixed inset-0 z-[100]" data-testid="cbct-comparison-split-overlay">
						<RadiologyConsultationSplit
							patientName={patientName || state.patientDisplayName}
							initialLeftStudy={consultationStudy}
							initialSplitMode="dynamics"
							onClose={() => state.setIsComparisonSplitOpen(false)}
							onInsertProtocol={(note) => { effectiveApplyToDiary?.(note); }}
						/>
					</div>
				)}
			</div>
		</div>
	);

	return typeof document !== "undefined" && document.body ? createPortal(modalContent, document.body) : modalContent;
};
