/**
 * useCbctStudioController.tsx — тонкий фасад-оркестратор 3D КЛКТ студии (Layer 5).
 * Декомпозирован на 4 ациклических DAG-модуля в `./controller/` со 100% паритетом API и ключей.
 */

import React, { useCallback, useEffect, useRef } from "react";
import type { CbctViewportType, CbctVoxelVolume } from "../cbctMprMath";
import { useAppStore } from "../../../store/appStore";
import type { StudioMode } from "../mpr/cbctStudioTypes";
import { CbctNerveTracingHud } from "../CbctNerveTracingHud";
import { useCbctDicomLoader } from "../mpr/useCbctDicomLoader";
import { useCbctClipboardSnapshot } from "../mpr/useCbctClipboardSnapshot";
import type { useCbctStudioModalState } from "./useCbctStudioModalState";
import type { RadiologyStudy } from "../types";
import type { TreatmentPlanItem } from "../../treatment-plans/types";
import { useCbctStudioLifecycle } from "./useCbctStudioLifecycle";
import { useCbctStudioArchReconstruction } from "./useCbctStudioArchReconstruction";
import { useCbctStudioHotkeys } from "./useCbctStudioHotkeys";
import { useCbctPlanningMarkupSync } from "./useCbctPlanningMarkupSync";
import { useCbctStudioViewerPersistence } from "./useCbctStudioViewerPersistence";
import {
	applyCbctStudioResetAll,
	buildInitialImageIdsKey,
	resolveActiveViewportHudInfo,
	resolveAdaptivePresetWindow,
	resolveCbctEndoToothFdi,
	type CbctResetAllStateSlice,
} from "./controller/cbctControllerPureHelpers";
import { useCbctDisplayAndPresets } from "./controller/useCbctDisplayAndPresets";
import { useCbctReportAndExports } from "./controller/useCbctReportAndExports";
import { useCbctViewportPipelines } from "./controller/useCbctViewportPipelines";

export type { CbctResetAllStateSlice };
export {
	applyCbctStudioResetAll,
	resolveCbctEndoToothFdi,
	resolveAdaptivePresetWindow,
};

export interface UseCbctStudioControllerProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly study?: RadiologyStudy | null | undefined;
	readonly studyIdForPersistence?: string | null | undefined;
	readonly studySeriesUidForPersistence?: string | null | undefined;
	readonly patientName?: string | undefined;
	readonly patientId?: string | undefined;
	readonly initialStudioMode?: StudioMode | undefined;
	readonly onApplyToDiary?: ((diaryText: string) => void) | undefined;
	readonly onApplyToDiary043?: ((diaryText: string) => void) | undefined;
	readonly onApplyToPlan?: ((item: TreatmentPlanItem) => void) | undefined;
	readonly initialVolume?: CbctVoxelVolume | null | undefined;
	readonly initialImageIds?: readonly string[] | undefined;
	readonly autoLoadDemo?: boolean | undefined;
	readonly state: ReturnType<typeof useCbctStudioModalState>;
	readonly modalContainerRef: React.RefObject<HTMLDivElement | null>;
	readonly clinicTimezone?: string | null | undefined;
}

export function useCbctStudioController({
	isOpen,
	onClose,
	study,
	studyIdForPersistence,
	studySeriesUidForPersistence,
	patientName,
	patientId,
	initialStudioMode,
	onApplyToDiary,
	onApplyToDiary043,
	onApplyToPlan,
	initialVolume,
	initialImageIds,
	autoLoadDemo,
	state,
	modalContainerRef,
	clinicTimezone: clinicTimezoneProp,
}: UseCbctStudioControllerProps) {
	const storeClinicTimezone = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.timezone);
	const resolvedClinicTimezone = clinicTimezoneProp ?? storeClinicTimezone ?? undefined;
	const effectiveApplyToDiary = onApplyToDiary ?? onApplyToDiary043;

	const reportAndExports = useCbctReportAndExports({
		isOpen,
		study,
		studyIdForPersistence,
		studySeriesUidForPersistence,
		patientName,
		patientId,
		effectiveApplyToDiary,
		onApplyToDiary043,
		onApplyToPlan,
		resolvedClinicTimezone,
		state,
	});

	const display = useCbctDisplayAndPresets(state);

	const {
		handleAutoDetectArch,
		handleDrawArch,
		handleAddDrawArchPoint,
		handleFinishDrawArch,
		handleCancelDrawArch,
		handleClearArch,
		handleSwitchJaw,
		handleAlignOcclusalHorizon,
		handleGenerateShiftedPanoramicLayers,
	} = useCbctStudioArchReconstruction({
		isOpen,
		state,
		onSelectStudioMode: display.handleSelectStudioMode,
	});

	const clipboardSnapshot = useCbctClipboardSnapshot({
		activeViewport: state.activeViewport,
		patientDisplayName: state.patientDisplayName,
		clinicTimezone: resolvedClinicTimezone,
		crossSectionBaseCanvasRef: state.crossSectionBaseCanvasRef,
		crossSectionOverlayCanvasRef: state.crossSectionOverlayCanvasRef,
		panoBaseCanvasRef: state.panoBaseCanvasRef,
		panoOverlayCanvasRef: state.panoOverlayCanvasRef,
		axialBaseCanvasRef: state.axialBaseCanvasRef,
		axialOverlayCanvasRef: state.axialOverlayCanvasRef,
		coronalBaseCanvasRef: state.coronalBaseCanvasRef,
		coronalOverlayCanvasRef: state.coronalOverlayCanvasRef,
		sagittalBaseCanvasRef: state.sagittalBaseCanvasRef,
		sagittalOverlayCanvasRef: state.sagittalOverlayCanvasRef,
		isEnabled: isOpen,
	});

	const dicomLoader = useCbctDicomLoader({
		jawType: state.jawType,
		resolvedPatientName: state.patientDisplayName,
		setVolume: state.setVolume,
		setLoadedSliceCount: state.setLoadedSliceCount,
		setPatientDisplayName: state.setPatientDisplayName,
		setWindowWidth: state.setWindowWidth,
		setWindowLevel: state.setWindowLevel,
		setArchCurve: state.setArchCurve,
		setShowDentalArch: state.setShowDentalArch,
		setCrosshairMm: state.setCrosshairMm,
	});

	// Dedup guard prevents retry storms when initialImageIds is passed inline or fails to load.
	const lastAutoLoadedImageIdsKeyRef = useRef<string | null>(null);
	const initialImageIdsKey = buildInitialImageIdsKey(initialImageIds);
	useEffect(() => {
		if (!isOpen || !initialImageIds || initialImageIds.length === 0 || !initialImageIdsKey) {
			lastAutoLoadedImageIdsKeyRef.current = null;
			return;
		}
		if (state.volume) return;
		if (lastAutoLoadedImageIdsKeyRef.current === initialImageIdsKey) return;
		lastAutoLoadedImageIdsKeyRef.current = initialImageIdsKey;
		void dicomLoader.handleLoadImageIds(initialImageIds);
	}, [isOpen, state.volume, initialImageIds, initialImageIdsKey, dicomLoader.handleLoadImageIds]);

	const { flushViewerState, lastSavedAtIso } = useCbctStudioViewerPersistence({
		isOpen,
		study,
		studyIdOverride: studyIdForPersistence,
		studySeriesUidOverride: studySeriesUidForPersistence,
		patientId,
		initialStudioMode,
		state,
	});

	useCbctPlanningMarkupSync({
		isOpen,
		patientId,
		study,
		studyIdOverride: studyIdForPersistence,
		studySeriesUidOverride: studySeriesUidForPersistence,
		state,
	});

	const { handleCloseStudio: handleCloseStudioBase, handleOpenPopoutWindow } = useCbctStudioLifecycle({
		isOpen,
		onClose,
		study,
		patientName,
		patientId,
		initialVolume,
		autoLoadDemo,
		state,
		modalContainerRef,
		handleLoadDemoVolume: dicomLoader.handleLoadDemoVolume,
		onAbortDicomLoad: dicomLoader.abortLoad,
	});

	const handleCloseStudio = useCallback(() => {
		flushViewerState();
		handleCloseStudioBase();
	}, [flushViewerState, handleCloseStudioBase]);

	const { handleToggleUnsharp } = useCbctStudioHotkeys({
		isOpen,
		state,
		onToggleMaximize: display.handleToggleMaximize,
		onFullResetViewport: display.handleFullResetViewport,
		onCancelDrawArch: handleCancelDrawArch,
		onCloseStudio: handleCloseStudio,
	});

	const { interactions } = useCbctViewportPipelines({
		isOpen,
		state,
		handleToggleMaximize: display.handleToggleMaximize,
		handleSwitchJaw,
		handleAddDrawArchPoint,
		handleFinishDrawArch,
	});

	const {
		activeViewport,
		activePreset,
		windowWidth,
		windowLevel,
		viewportWindowOverrides,
		activeTool,
		activeNerveSide,
		setActiveNerveSide,
		nervePoints,
		nerveTotalLengthMm,
		selectedNerveNodeIdx,
	} = state;

	const renderViewportOverlays = useCallback(
		(viewport: CbctViewportType) => {
			const hud = resolveActiveViewportHudInfo({
				viewport,
				activeViewport,
				activePreset,
				windowWidth,
				windowLevel,
				viewportWindowOverrides,
			});
			if (!hud) return null;
			return (
				<>
					<div
						className="absolute bottom-1.5 right-1.5 z-20 pointer-events-none px-1.5 py-0.5 rounded bg-black/70 border border-white/15 text-[11px] font-sans text-zinc-200 flex items-center gap-1.5 tabular-nums"
						data-testid="cbct-active-wl-hud"
						title={`Ширина ${hud.hudWin.ww} · Уровень ${hud.hudWin.wl}`}
					>
						<span className="text-sky-300 font-semibold">{hud.presetLabel}</span>
						<span className="text-zinc-500">·</span>
						<span>Окно {hud.hudWin.ww} / {hud.hudWin.wl}</span>
						{hud.hasViewportOverride && (
							<>
								<span className="text-zinc-500">·</span>
								<span className="text-amber-300 font-sans">Это окно</span>
							</>
						)}
					</div>
					<CbctNerveTracingHud
						activeTool={activeTool}
						activeSide={activeNerveSide}
						onSwitchSide={setActiveNerveSide}
						nervePoints={nervePoints}
						nerveTotalLengthMm={nerveTotalLengthMm}
						selectedNerveNodeIdx={selectedNerveNodeIdx}
						onResetNerve={display.handleResetNerve}
						onDeleteSelectedNode={display.handleDeleteSelectedNode}
					/>
				</>
			);
		},
		[
			activeViewport,
			activePreset,
			windowWidth,
			windowLevel,
			viewportWindowOverrides,
			activeTool,
			activeNerveSide,
			setActiveNerveSide,
			nervePoints,
			nerveTotalLengthMm,
			selectedNerveNodeIdx,
			display.handleResetNerve,
			display.handleDeleteSelectedNode,
		],
	);

	return {
		isLabOrderModalOpen: reportAndExports.isLabOrderModalOpen,
		setIsLabOrderModalOpen: reportAndExports.setIsLabOrderModalOpen,
		labOrderDraft: reportAndExports.labOrderDraft,
		handleOpenLabOrder: reportAndExports.handleOpenLabOrder,
		handleToggleUnsharp,
		handleToggleMaximize: display.handleToggleMaximize,
		handleSelectStudioMode: display.handleSelectStudioMode,
		focusEndoToothRoi: display.focusEndoToothRoi,
		handleChangeColorMap: display.handleChangeColorMap,
		handleChangeSharpenAmount: display.handleChangeSharpenAmount,
		handleApplyDoctorSettings: display.handleApplyDoctorSettings,
		clipboardSnapshot,
		handleAutoDetectArch,
		handleDrawArch,
		handleClearArch,
		handleSwitchJaw,
		handleAlignOcclusalHorizon,
		handleGenerateShiftedPanoramicLayers,
		handleResetAll: display.handleResetAll,
		handleFullResetViewport: display.handleFullResetViewport,
		handleClearRulers: display.handleClearRulers,
		handleClearAngles: display.handleClearAngles,
		handleSelectQuickWlPreset: display.handleSelectQuickWlPreset,
		dicomLoader,
		interactions,
		handleSelectPreset: display.handleSelectPreset,
		handleSelectClinicalPreset: display.handleSelectClinicalPreset,
		handleExportToEmr: reportAndExports.handleExportToEmr,
		handleExportToPlan: reportAndExports.handleExportToPlan,
		handleExportToSchedule: reportAndExports.handleExportToSchedule,
		handleExportCbctToFinance: reportAndExports.handleExportCbctToFinance,
		handleExportToLab: reportAndExports.handleExportToLab,
		handleExportPdfReport: reportAndExports.handleExportPdfReport,
		reportShots: reportAndExports.reportShots,
		isAnonymized: reportAndExports.isAnonymized,
		handleCaptureReportShot: reportAndExports.handleCaptureReportShot,
		handleRenameReportShot: reportAndExports.handleRenameReportShot,
		handleRemoveReportShot: reportAndExports.handleRemoveReportShot,
		handleToggleReportShotIncluded: reportAndExports.handleToggleReportShotIncluded,
		handleMoveReportShot: reportAndExports.handleMoveReportShot,
		handleResetNerve: display.handleResetNerve,
		handleDeleteSelectedNode: display.handleDeleteSelectedNode,
		renderViewportOverlays,
		handleOpenPopoutWindow,
		handleCloseStudio,
		lastSavedAtIso,
		resolvedClinicTimezone,
	};
}
