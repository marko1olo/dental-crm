/**
 * CbctStudioHeaderSection.tsx — верхняя панель 3D-студии КЛКТ (Layer 4).
 * Идентичное перенесение пропсов CbctHeaderBar без изменения DOM и контрактов.
 */

import React from "react";
import { CbctHeaderBar } from "../../mpr/CbctHeaderBar";
import type { useCbctStudioController } from "../useCbctStudioController";
import type { CbctStudioModalState } from "./cbctStudioModalHelpers";

type CbctStudioController = ReturnType<typeof useCbctStudioController>;

export interface CbctStudioHeaderSectionProps {
	readonly modalId: string;
	readonly studyId?: string | undefined;
	readonly patientId?: string | null | undefined;
	readonly state: CbctStudioModalState;
	readonly ctrl: CbctStudioController;
	readonly activeViewportLabel?: string | undefined;
	readonly onResetViewportWindow: () => void;
}

export const CbctStudioHeaderSection: React.FC<CbctStudioHeaderSectionProps> = ({
	modalId,
	studyId,
	patientId,
	state,
	ctrl,
	activeViewportLabel,
	onResetViewportWindow,
}) => (
	<CbctHeaderBar
		modalId={modalId}
		patientDisplayName={state.patientDisplayName}
		resolvedPatientName={state.patientDisplayName}
		loadedSliceCount={state.loadedSliceCount}
		volume={state.volume}
		crosshairMm={state.volume && !state.volume.isDisposed ? state.crosshairMm : null}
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
		studyId={studyId}
		patientId={patientId ?? undefined}
		activePresetId={state.activePreset}
		onSelectPreset={ctrl.handleSelectPreset}
		crossSectionStepMm={state.crossSectionStepMm}
		onChangeCrossSectionStepMm={state.setCrossSectionStepMm}
		isUnsharpActive={state.isUnsharpActive}
		onToggleUnsharp={ctrl.handleToggleUnsharp}
		sharpenAmount={state.sharpenAmount}
		onChangeSharpenAmount={ctrl.handleChangeSharpenAmount}
		gamma={state.gamma}
		onChangeGamma={state.setGamma}
		denoiseAmount={state.denoiseAmount}
		onChangeDenoiseAmount={state.setDenoiseAmount}
		metalArtifactReduction={state.metalArtifactReduction}
		onToggleMetalArtifactReduction={state.setMetalArtifactReduction}
		windowWidth={state.activeWindowWidth}
		onChangeWindowWidth={state.setScopedWindowWidth}
		windowLevel={state.activeWindowLevel}
		onChangeWindowLevel={state.setScopedWindowLevel}
		windowScope={state.windowScope}
		onChangeWindowScope={state.changeWindowScope}
		activeViewportLabel={activeViewportLabel}
		onResetViewportWindow={onResetViewportWindow}
		invertColors={state.invertColors}
		onToggleInvertColors={() => state.setInvertColors((prev) => !prev)}
		colorMap={state.colorMap}
		onSelectColorMap={(m) => ctrl.handleChangeColorMap(m)}
		slabThicknessMm={state.slabThicknessMm}
		onChangeSlabThicknessMm={state.setSlabThicknessMm}
		slabMode={state.slabMode}
		onChangeSlabMode={state.setSlabMode}
		panoThicknessMm={state.panoThicknessMm}
		onChangePanoThicknessMm={state.setManualPanoThicknessMm}
		panoTroughPreset={state.panoTroughPreset}
		onSelectPanoTroughPreset={state.selectPanoTroughPreset}
		onSelectClinicalPreset={ctrl.handleSelectClinicalPreset}
		onCopySnapshotToClipboard={ctrl.clipboardSnapshot.copySnapshotToClipboard}
		reportShots={ctrl.reportShots}
		isAnonymized={ctrl.isAnonymized}
		clinicTimezone={ctrl.resolvedClinicTimezone}
		onOpenDicomFolder={() => ctrl.dicomLoader.folderInputRef.current?.click()}
		onOpenDicomZip={() => ctrl.dicomLoader.zipInputRef.current?.click()}
		onCaptureReportShot={ctrl.handleCaptureReportShot}
		onRenameReportShot={ctrl.handleRenameReportShot}
		onRemoveReportShot={ctrl.handleRemoveReportShot}
		onToggleReportShotIncluded={ctrl.handleToggleReportShotIncluded}
		onMoveReportShot={ctrl.handleMoveReportShot}
		onOpenComparisonSplit={() => state.setIsComparisonSplitOpen(true)}
	/>
);
