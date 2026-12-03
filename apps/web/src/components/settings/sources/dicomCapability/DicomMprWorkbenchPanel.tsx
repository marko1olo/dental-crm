import type {
	DentalModelWorkbenchManifest,
	DicomRenderCachePlanResponse,
	DicomViewerToolStateBundleResponse,
	DicomViewerWorkbenchManifestResponse,
	DicomWorkstationReadinessResponse,
	ImagingViewerImplantPlan,
	ImagingViewerTool,
	LocalBridgeReadinessResponse,
} from "@dental/shared";
import { CtPlanningToolsPanel } from "../../../../ctPlanningTools";
import { DenteButton } from "../../../ui";
import {
	mprLoadStrategyLabels as defaultMprLoadStrategyLabels,
	mprResourceTierLabels as defaultMprResourceTierLabels,
} from "../../../../imagingUiLabels";
import { DicomDiagnosticsPanel } from "./DicomDiagnosticsPanel";
import { DicomMprControlPanel } from "./DicomMprControlPanel";
import { DicomMprHeader } from "./DicomMprHeader";
import { DicomMprRoadmapPanel } from "./DicomMprRoadmapPanel";
import { DicomMprVisualizerPanel } from "./DicomMprVisualizerPanel";
import { DicomOhifBridgePanel } from "./DicomOhifBridgePanel";
import { DicomResourcePolicyPanel } from "./DicomResourcePolicyPanel";
import type { CbctWorkbenchPlane, DicomMprWorkbenchPropsBag } from "./types";
import "../../../../styles/modules/imaging-mpr.css";
import "../../../../styles/modules/mpr-crosshairs.css";
import "../../../../styles/modules/dicom-capabilities.css";
import "../../../../styles/modules/dicom-workstation.css";

export interface DicomMprWorkbenchPanelProps {
	mergedProps: DicomMprWorkbenchPropsBag;
}

export function DicomMprWorkbenchPanel({
	mergedProps,
}: DicomMprWorkbenchPanelProps) {
	const {
		cbctWorkbenchSeries,
		mprLoadStrategyLabels = defaultMprLoadStrategyLabels,
		mprResourceTierLabels = defaultMprResourceTierLabels,
		mprClinicalNextStep,
		mprClinicalChecklist,
		mprOperatorSummaryCards,
		mprControlsReady,
		imagingViewerActiveTool,
		ctPlanningActiveQuickActionId,
		applyCtPlanningQuickAction,
		ctPlanningImplantPlan,
		selectCtPlanningImplantFromSettings,
		dicomViewerWorkbenchManifest,
		dicomViewerToolStateBundle,
		activeDentalModelWorkbenchManifest,
		localBridgeReadiness,
		cbctWorkbenchPlanes,
		cbctWorkbenchProjections,
		mprSeriesRequiredProjectionLabel,
		mprUnavailableProjectionLabel,
		mprProjection,
		setMprProjection,
		mprAxisVisualizerStyle,
		mprAxisVisualizerLabel,
		handleMprKeyboardNavigation,
		mprProjectionCompass,
		mprCrosshairEnabled,
		mprAxisAngleBadge,
		mprSlabBadge,
		mprSliceBadge,
		mprActiveProjectionLabel,
		mprActiveProjectionOrientation,
		mprAxisDirectionLabel,
		mprSlabMm,
		mprSliceLabel,
		mprAxisGuidance,
		mprWorkbenchSummaryText,
		mprLinkedPlanesEnabled,
		mprNearestClinicalPreset,
		applyNearestMprClinicalPreset,
		mprProjectionLabels,
		mprAxisDeg,
		mprAxisRangeValue,
		mprAxisBounds,
		setMprAxisDeg,
		clampMprAxisDeg,
		mprAxisNudgeDeg,
		formatSignedMprStep,
		mprAxisPresetDeg,
		mprSlabRangeValue,
		mprSlabBounds,
		setMprSlabMm,
		clampMprSlabMm,
		mprSlabNudgeMm,
		mprSlabPresetMm,
		mprSliceMaxIndex,
		mprSafeSliceIndex,
		mprSliceRangeValue,
		setMprSliceIndex,
		clampMprSliceIndex,
		mprSliceNudgeSteps,
		mprSlicePresetFractions,
		mprSliceIndexFromFraction,
		resetMprControls,
		mprWorkbenchLocalSavedAt,
		formatTime,
		mprWorkbenchDraftRestored,
		restoreMprWorkbenchLocalDraft,
		mprClinicalPresets,
		describeMprClinicalPresetProjectionFallback,
		mprClinicalPresetButtonClass,
		applyMprClinicalPreset,
		mprWindowPresetLabels,
		mprWindowPreset,
		setMprWindowPreset,
		setMprCrosshairEnabled,
		setMprLinkedPlanesEnabled,
		cbctWorkbenchTools,
		cbctMprBlockers,
		cbctMprWarnings,
		mprCacheModeLabels,
		cbctResourceSafetyCaps,

		dicomWorkstationReadiness,
		dicomLabel,
		dicomExecutionLaneLabels,
		dicomRuntimeTierLabels,
		dicomGpuClassLabels,
		dicomQualityModeLabels,
		dicomTextureStrategyLabels,
		dicomRenderMemoryBudgetClassLabels,
		dicomDiagnosticPixelPolicyLabels,
		isDicomToolStateBuilding,
		isDicomRenderCachePlanning,
		dicomWorkstationGuidanceId,
		buildDicomRenderCachePlan,
		buildDicomViewerToolStateBundle,
		isDicomWebChecking,
		dicomArchiveAddressGuidanceId,
		dicomArchiveAddressReady,
		checkDicomWebConnector,
		isDicomManifestBuilding,
		buildDicomViewerLaunchManifest,
		isDicomWorkstationChecking,
		checkDicomWorkstationReadiness,
		isDicomWorkbenchBuilding,
		dicomWorkbenchSeriesGuidanceId,
		buildDicomViewerWorkbenchManifest,
		setOhifBaseUrl,
		ohifBaseUrl,
		setDicomRenderCachePlan,
		setDicomWorkstationReadiness,
		setDicomWorkbenchLocalSavedAt,
		setDicomViewerWorkbenchManifest,
		setDicomViewerToolStateBundle,
		setDicomViewerLaunchManifest,
		setDicomWebCheck,
		setDicomWebEndpointUrl,
		dicomWebEndpointUrl,
		dicomViewerLaunchManifest,
		dicomReadinessCheckLabels,
		clearDicomWorkbenchRecovery,
		downloadDicomWorkbenchManifest,
		restoreDicomWorkbenchServerBundle,
		isDicomWorkbenchReconnecting,
		imagingFolderPath,
		reconnectDicomWorkbenchFromCurrentFolder,
		isDicomWorkbenchServerSaving,
		saveDicomWorkbenchBundleToServer,
		dicomWorkbenchSourceIsRedacted,
		dicomWorkbenchServerBundle,
		dicomWorkbenchLocalSavedAt,
		dicomViewerLaunchModeLabels,
		dicomWebStatusLabels,
		dicomWebCheck,
	} = mergedProps;

	const typedImagingViewerActiveTool = (imagingViewerActiveTool ?? null) as
		| ImagingViewerTool
		| null
		| undefined;
	const typedCtPlanningActiveQuickActionId = (ctPlanningActiveQuickActionId ?? null) as
		| string
		| null
		| undefined;
	const typedCtPlanningImplantPlan = (ctPlanningImplantPlan ?? null) as
		| ImagingViewerImplantPlan
		| null
		| undefined;
	const typedDicomViewerWorkbenchManifest =
		(dicomViewerWorkbenchManifest ?? null) as DicomViewerWorkbenchManifestResponse | null;
	const typedDicomViewerToolStateBundle =
		(dicomViewerToolStateBundle ?? null) as DicomViewerToolStateBundleResponse | null;
	const typedLocalBridgeReadiness =
		(localBridgeReadiness ?? null) as LocalBridgeReadinessResponse | null;
	const typedCbctWorkbenchProjections = (
		Array.isArray(cbctWorkbenchProjections) ? cbctWorkbenchProjections : []
	) as string[];
	const typedCbctWorkbenchTools = (
		Array.isArray(cbctWorkbenchTools) ? cbctWorkbenchTools : []
	) as string[];
	const typedCbctMprBlockers = (
		Array.isArray(cbctMprBlockers) ? cbctMprBlockers : []
	) as string[];
	const typedCbctMprWarnings = (
		Array.isArray(cbctMprWarnings) ? cbctMprWarnings : []
	) as string[];
	const typedCbctResourceSafetyCaps = (
		Array.isArray(cbctResourceSafetyCaps) ? cbctResourceSafetyCaps : []
	) as string[];
	const typedDicomWorkstationReadiness =
		(dicomWorkstationReadiness ?? null) as DicomWorkstationReadinessResponse | null;
	const typedDicomRenderCachePlan =
		(mergedProps.dicomRenderCachePlan ?? null) as DicomRenderCachePlanResponse | null;

	const handleResetEndpointState = () => {
		setDicomWebCheck?.(null);
		setDicomViewerLaunchManifest?.(null);
		setDicomViewerToolStateBundle?.(null);
		setDicomViewerWorkbenchManifest?.(null);
		setDicomWorkbenchLocalSavedAt?.(null);
		setDicomWorkstationReadiness?.(null);
		setDicomRenderCachePlan?.(null);
	};

	const handleResetOhifState = () => {
		setDicomViewerLaunchManifest?.(null);
		setDicomViewerToolStateBundle?.(null);
		setDicomViewerWorkbenchManifest?.(null);
		setDicomWorkbenchLocalSavedAt?.(null);
		setDicomWorkstationReadiness?.(null);
		setDicomRenderCachePlan?.(null);
	};

	return (
		<section
			className="dicom-mpr-workbench"
			aria-label="Готовность рабочего места КЛКТ и КТ-срезов"
		>
			<DicomMprHeader cbctWorkbenchSeries={cbctWorkbenchSeries} />

			<DicomMprRoadmapPanel
				mprClinicalNextStep={mprClinicalNextStep}
				mprClinicalChecklist={mprClinicalChecklist}
				mprOperatorSummaryCards={mprOperatorSummaryCards}
			/>

			<CtPlanningToolsPanel
				canPlan={Boolean(mprControlsReady)}
				compact
				activeTool={typedImagingViewerActiveTool}
				activeQuickActionId={typedCtPlanningActiveQuickActionId}
				onActivateTool={applyCtPlanningQuickAction ? (action) => applyCtPlanningQuickAction(action.id) : undefined}
				selectedImplantId={typedCtPlanningImplantPlan?.itemId ?? null}
				selectedImplantPlan={typedCtPlanningImplantPlan}
				onSelectImplant={selectCtPlanningImplantFromSettings ? (implant) => selectCtPlanningImplantFromSettings(implant.id) : undefined}
				toolStateBundle={
					typedDicomViewerWorkbenchManifest?.toolStateBundle ??
					typedDicomViewerToolStateBundle
				}
				dentalModelWorkbenchManifest={activeDentalModelWorkbenchManifest as DentalModelWorkbenchManifest | null | undefined}
				localBridgeReadiness={typedLocalBridgeReadiness}
			/>

			<div className="dicom-mpr-layout">
				<div className="mpr-plane-grid">
					{((Array.isArray(cbctWorkbenchPlanes) ? cbctWorkbenchPlanes : []) as CbctWorkbenchPlane[]).map((plane) => {
						const planeSupported = typedCbctWorkbenchProjections.includes(
							plane.key,
						);
						const planeAvailable = mprControlsReady && planeSupported;
						const planeUnavailableReason = !mprControlsReady
							? mprSeriesRequiredProjectionLabel
							: planeSupported
								? ""
								: mprUnavailableProjectionLabel;
						return (
							<DenteButton
								variant={mprProjection === plane.key ? "secondary" : "ghost"}
								size="sm"
								className={`mpr-plane !h-auto flex-col items-start text-left whitespace-normal ${mprProjection === plane.key ? "active" : ""}`}
								key={plane.key}
								type="button"
								onClick={() => setMprProjection?.(plane.key)}
								disabled={!planeAvailable}
								aria-pressed={mprProjection === plane.key}
								aria-label={`${plane.title}: ${plane.detail}${planeUnavailableReason ? `; ${planeUnavailableReason}` : ""}`}
							>
								<span>{plane.title}</span>
								<small>{plane.detail}</small>
								{planeUnavailableReason ? (
									<small className="mpr-plane-unavailable">
										{planeUnavailableReason}
									</small>
								) : null}
							</DenteButton>
						);
					})}
				</div>

				<DicomMprVisualizerPanel
					mprControlsReady={mprControlsReady}
					mprAxisVisualizerStyle={mprAxisVisualizerStyle}
					mprAxisVisualizerLabel={mprAxisVisualizerLabel}
					handleMprKeyboardNavigation={handleMprKeyboardNavigation}
					mprProjectionCompass={mprProjectionCompass}
					mprCrosshairEnabled={mprCrosshairEnabled}
					mprAxisAngleBadge={mprAxisAngleBadge}
					mprSlabBadge={mprSlabBadge}
					mprSliceBadge={mprSliceBadge}
					mprActiveProjectionLabel={mprActiveProjectionLabel}
					mprActiveProjectionOrientation={mprActiveProjectionOrientation}
					mprAxisDirectionLabel={mprAxisDirectionLabel}
					mprSlabMm={mprSlabMm}
					mprSliceLabel={mprSliceLabel}
					mprAxisGuidance={mprAxisGuidance}
					mprWorkbenchSummaryText={mprWorkbenchSummaryText}
					mprLinkedPlanesEnabled={mprLinkedPlanesEnabled}
					mprNearestClinicalPreset={mprNearestClinicalPreset}
					applyNearestMprClinicalPreset={applyNearestMprClinicalPreset}
				/>

				<DicomMprControlPanel
					mprControlsReady={mprControlsReady}
					cbctWorkbenchProjections={typedCbctWorkbenchProjections}
					mprProjection={mprProjection}
					setMprProjection={setMprProjection}
					mprProjectionLabels={mprProjectionLabels}
					mprAxisDeg={mprAxisDeg}
					mprAxisRangeValue={mprAxisRangeValue}
					mprAxisBounds={mprAxisBounds}
					setMprAxisDeg={setMprAxisDeg}
					clampMprAxisDeg={clampMprAxisDeg}
					mprAxisNudgeDeg={mprAxisNudgeDeg}
					formatSignedMprStep={formatSignedMprStep}
					mprAxisPresetDeg={mprAxisPresetDeg}
					mprSlabMm={mprSlabMm}
					mprSlabRangeValue={mprSlabRangeValue}
					mprSlabBounds={mprSlabBounds}
					setMprSlabMm={setMprSlabMm}
					clampMprSlabMm={clampMprSlabMm}
					mprSlabNudgeMm={mprSlabNudgeMm}
					mprSlabPresetMm={mprSlabPresetMm}
					mprSliceLabel={mprSliceLabel}
					mprSliceMaxIndex={mprSliceMaxIndex}
					mprSafeSliceIndex={mprSafeSliceIndex}
					mprSliceRangeValue={mprSliceRangeValue}
					setMprSliceIndex={setMprSliceIndex}
					clampMprSliceIndex={clampMprSliceIndex}
					mprSliceNudgeSteps={mprSliceNudgeSteps}
					mprSlicePresetFractions={mprSlicePresetFractions}
					mprSliceIndexFromFraction={mprSliceIndexFromFraction}
					resetMprControls={resetMprControls}
					mprWorkbenchLocalSavedAt={mprWorkbenchLocalSavedAt}
					formatTime={formatTime}
					mprWorkbenchDraftRestored={mprWorkbenchDraftRestored}
					restoreMprWorkbenchLocalDraft={restoreMprWorkbenchLocalDraft}
					mprClinicalPresets={mprClinicalPresets}
					describeMprClinicalPresetProjectionFallback={
						describeMprClinicalPresetProjectionFallback
					}
					mprClinicalPresetButtonClass={mprClinicalPresetButtonClass}
					applyMprClinicalPreset={applyMprClinicalPreset}
					mprNearestClinicalPreset={mprNearestClinicalPreset}
					mprWindowPresetLabels={mprWindowPresetLabels}
					mprWindowPreset={mprWindowPreset}
					setMprWindowPreset={setMprWindowPreset}
					mprCrosshairEnabled={mprCrosshairEnabled}
					setMprCrosshairEnabled={setMprCrosshairEnabled}
					mprLinkedPlanesEnabled={mprLinkedPlanesEnabled}
					setMprLinkedPlanesEnabled={setMprLinkedPlanesEnabled}
				/>
			</div>

			<div className="recognition-notes">
				{typedCbctWorkbenchTools.map((tool) => (
					<span key={tool}>
						{mergedProps.mprToolLabels?.[tool] ?? "инструмент просмотра"}
					</span>
				))}
				{typedCbctMprBlockers.map((blocker) => (
					<span key={blocker}>{blocker}</span>
				))}
				{typedCbctMprWarnings.map((warning) => (
					<span key={warning}>{warning}</span>
				))}
			</div>

			<DicomResourcePolicyPanel
				cbctWorkbenchSeries={cbctWorkbenchSeries}
				mprLoadStrategyLabels={mprLoadStrategyLabels}
				mprResourceTierLabels={mprResourceTierLabels}
				mprCacheModeLabels={mprCacheModeLabels ?? {}}
				cbctResourceSafetyCaps={typedCbctResourceSafetyCaps}
			/>

			<DicomOhifBridgePanel
				dicomViewerLaunchManifest={dicomViewerLaunchManifest}
				dicomViewerLaunchModeLabels={dicomViewerLaunchModeLabels}
				dicomWebEndpointUrl={dicomWebEndpointUrl}
				setDicomWebEndpointUrl={setDicomWebEndpointUrl}
				ohifBaseUrl={ohifBaseUrl}
				setOhifBaseUrl={setOhifBaseUrl}
				onResetEndpointState={handleResetEndpointState}
				onResetOhifState={handleResetOhifState}
				cbctWorkbenchSeries={cbctWorkbenchSeries}
				isDicomWorkbenchBuilding={isDicomWorkbenchBuilding}
				buildDicomViewerWorkbenchManifest={buildDicomViewerWorkbenchManifest}
				dicomWorkbenchSeriesGuidanceId={dicomWorkbenchSeriesGuidanceId}
				isDicomWorkstationChecking={isDicomWorkstationChecking}
				checkDicomWorkstationReadiness={checkDicomWorkstationReadiness}
				isDicomManifestBuilding={isDicomManifestBuilding}
				buildDicomViewerLaunchManifest={buildDicomViewerLaunchManifest}
				dicomArchiveAddressReady={dicomArchiveAddressReady}
				isDicomWebChecking={isDicomWebChecking}
				checkDicomWebConnector={checkDicomWebConnector}
				dicomArchiveAddressGuidanceId={dicomArchiveAddressGuidanceId}
				buildDicomViewerToolStateBundle={buildDicomViewerToolStateBundle}
				isDicomToolStateBuilding={isDicomToolStateBuilding}
				dicomExecutionLaneLabels={dicomExecutionLaneLabels}
				typedDicomWorkstationReadiness={typedDicomWorkstationReadiness}
				buildDicomRenderCachePlan={buildDicomRenderCachePlan}
				isDicomRenderCachePlanning={isDicomRenderCachePlanning}
				dicomWorkstationGuidanceId={dicomWorkstationGuidanceId}
				dicomWorkstationReadiness={dicomWorkstationReadiness}
				dicomWebCheck={dicomWebCheck}
				dicomWebStatusLabels={dicomWebStatusLabels}
				dicomLabel={dicomLabel}
			/>

			<DicomDiagnosticsPanel
				typedDicomViewerWorkbenchManifest={typedDicomViewerWorkbenchManifest}
				dicomQualityModeLabels={dicomQualityModeLabels}
				dicomViewerLaunchModeLabels={dicomViewerLaunchModeLabels}
				dicomTextureStrategyLabels={dicomTextureStrategyLabels}
				dicomRenderMemoryBudgetClassLabels={dicomRenderMemoryBudgetClassLabels}
				dicomDiagnosticPixelPolicyLabels={dicomDiagnosticPixelPolicyLabels}
				dicomWorkbenchLocalSavedAt={dicomWorkbenchLocalSavedAt ?? null}
				formatTime={formatTime}
				dicomWorkbenchServerBundle={dicomWorkbenchServerBundle}
				dicomWorkbenchSourceIsRedacted={dicomWorkbenchSourceIsRedacted}
				saveDicomWorkbenchBundleToServer={saveDicomWorkbenchBundleToServer}
				isDicomWorkbenchServerSaving={isDicomWorkbenchServerSaving}
				reconnectDicomWorkbenchFromCurrentFolder={
					reconnectDicomWorkbenchFromCurrentFolder
				}
				imagingFolderPath={imagingFolderPath}
				isDicomWorkbenchReconnecting={isDicomWorkbenchReconnecting}
				restoreDicomWorkbenchServerBundle={restoreDicomWorkbenchServerBundle}
				downloadDicomWorkbenchManifest={downloadDicomWorkbenchManifest}
				clearDicomWorkbenchRecovery={clearDicomWorkbenchRecovery}
				typedDicomWorkstationReadiness={typedDicomWorkstationReadiness}
				dicomRuntimeTierLabels={dicomRuntimeTierLabels}
				mprLoadStrategyLabels={mprLoadStrategyLabels}
				dicomGpuClassLabels={dicomGpuClassLabels}
				dicomExecutionLaneLabels={dicomExecutionLaneLabels}
				dicomReadinessCheckLabels={dicomReadinessCheckLabels}
				typedDicomRenderCachePlan={typedDicomRenderCachePlan}
				dicomLabel={dicomLabel}
			/>
		</section>
	);
}
