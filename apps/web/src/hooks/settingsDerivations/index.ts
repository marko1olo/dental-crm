import { useAppLogicContext } from "../../contexts/AppLogicContext";
import { useAppStore } from "../../store/appStore";
import { useImagingStore } from "../../store/imagingStore";
import { useSettingsStore } from "../../store/settingsStore";
import { deriveBillingSettings } from "./billingDerivations";
import { deriveHardwareSettings } from "./hardwareDerivations";
import { deriveMigrationSettings } from "./migrationDerivations";
import { deriveScheduleSettings } from "./scheduleDerivations";
import { deriveStaffSettings } from "./staffDerivations";
import { deriveTelegramSettings } from "./telegramDerivations";
import { useShallow } from "zustand/react/shallow";

export function useSettingsDerivations() {
	const appLogic = useAppLogicContext();
	const settingsStore = useSettingsStore(useShallow((s) => s));
	const imagingStore = useImagingStore(
		useShallow((s) => ({
			dicomWebEndpointUrl: s.dicomWebEndpointUrl,
			dicomFirstFramePreview: s.dicomFirstFramePreview,
			dicomFirstFrameViewerState: s.dicomFirstFrameViewerState,
			isDicomFirstFramePreviewing: s.isDicomFirstFramePreviewing,
			dicomSeriesPreview: s.dicomSeriesPreview,
			isDicomSeriesPreviewLoading: s.isDicomSeriesPreviewLoading,
			dicomViewerToolStateBundle: s.dicomViewerToolStateBundle,
			dicomViewerWorkbenchManifest: s.dicomViewerWorkbenchManifest,
			dicomWorkstationReadiness: s.dicomWorkstationReadiness,
			dicomRenderCachePlan: s.dicomRenderCachePlan,
			imagingViewerActiveTool: s.imagingViewerActiveTool,
			ctPlanningActiveQuickActionId: s.ctPlanningActiveQuickActionId,
			ctPlanningImplantPlan: s.ctPlanningImplantPlan,
			mprAxisDeg: s.mprAxisDeg,
			mprCrosshairEnabled: s.mprCrosshairEnabled,
			mprLinkedPlanesEnabled: s.mprLinkedPlanesEnabled,
			mprProjection: s.mprProjection,
			mprSlabMm: s.mprSlabMm,
			mprSliceIndex: s.mprSliceIndex,
			mprWindowPreset: s.mprWindowPreset,
		})),
	);
	const syncStoreState = useAppStore(
		useShallow((s) => ({
			localBridgeReadiness: s.localBridgeReadiness,
			localBridgeUsePlans: s.localBridgeUsePlans,
			persistenceIntegrity: s.persistenceIntegrity,
			persistenceHealth: s.persistenceHealth,
		})),
	);

	const {
		activeWorkspaceProfile,
		cbctWorkbenchProjections,
		cbctWorkbenchSeries,
		cbctWorkbenchTools,
		clinicModeLabels,
		clinicProfileDraft,
		clinicProfileSaveState,
		clinicalRuleActionLabels,
		clinicalRuleSeverityLabels,
		clinicPublicLookup,
		dashboard,
		defaultDicomFirstFrameViewerState,
		dicomFolderSeriesScan,
		dicomFolderWorkupPlan,
		dicomLocalFolderDiscovery,
		documentIngestion,
		hiddenTelegramOutboxItemCount,
		imagingConnectorCards,
		imagingFolderScan,
		imagingFolderPath,
		imagingImportPreview,
		imagingImportText,
		imagingSourceChoices,
		imagingViewerCapabilities,
		importIntake,
		importPreview,
		importSourceLabels,
		importText,
		ingestionTargetLabels,
		isTelegramLoading,
		isTelegramSendingDue,
		localImagingFolderDraft,
		localImagingOrganizer,
		newChairName,
		newStaffName,
		recognitionJob,
		recognitionPresets,
		recognitionText,
		selectCtPlanningImplant,
		serviceCategoryLabels,
		setCtPlanningActiveQuickActionId,
		setDicomFirstFrameViewerState,
		setImagingViewerActiveTool,
		setMprAxisDeg,
		setMprCrosshairEnabled,
		setMprLinkedPlanesEnabled,
		setMprProjection,
		setMprSlabMm,
		setMprSliceIndex,
		setMprWindowPreset,
		settingsTab,
		speechRecordingRecovery,
		telegramAdminSecretDraft,
		telegramFeatureHelp,
		telegramFeatureOptions,
		telegramFeaturePlan,
		telegramInlineButtonKindLabels,
		telegramInlineButtonRowsFromReplyMarkup,
		telegramLinkStaffOptions,
		telegramOutboxStatusFilterOptions,
		telegramOutboxTemplateFilterOptions,
		telegramPostVisitCheckupDelayFields,
		telegramPreview,
		telegramSendingItemId,
		telegramStatus,
		telegramVisualCardFields,
		uiLanguageOptions,
		updateClinicProfileDraft,
		visibleTelegramOutboxItems,
		weekdayOptions,
		browserContinuityChecks,
	} = appLogic;

	const dicomWebEndpointUrl = imagingStore.dicomWebEndpointUrl;
	const dicomFirstFramePreview = imagingStore.dicomFirstFramePreview;
	const dicomFirstFrameViewerState = imagingStore.dicomFirstFrameViewerState;
	const isDicomFirstFramePreviewing = imagingStore.isDicomFirstFramePreviewing;
	const dicomSeriesPreview = imagingStore.dicomSeriesPreview;
	const dicomViewerToolStateBundle = imagingStore.dicomViewerToolStateBundle;
	const dicomViewerWorkbenchManifest = imagingStore.dicomViewerWorkbenchManifest;
	const dicomWorkstationReadiness = imagingStore.dicomWorkstationReadiness;
	const dicomRenderCachePlan = imagingStore.dicomRenderCachePlan;
	const imagingViewerActiveTool = imagingStore.imagingViewerActiveTool;
	const ctPlanningActiveQuickActionId = imagingStore.ctPlanningActiveQuickActionId;
	const ctPlanningImplantPlan = imagingStore.ctPlanningImplantPlan;
	const mprAxisDeg = imagingStore.mprAxisDeg;
	const mprCrosshairEnabled = imagingStore.mprCrosshairEnabled;
	const mprLinkedPlanesEnabled = imagingStore.mprLinkedPlanesEnabled;
	const mprProjection = imagingStore.mprProjection;
	const mprSlabMm = imagingStore.mprSlabMm;
	const mprSliceIndex = imagingStore.mprSliceIndex;
	const mprWindowPreset = imagingStore.mprWindowPreset;

	const localBridgeReadiness = syncStoreState.localBridgeReadiness;
	const localBridgeUsePlans = syncStoreState.localBridgeUsePlans;
	const persistenceIntegrity = syncStoreState.persistenceIntegrity;

	const telegramChatLinks = settingsStore.telegramChatLinks;
	const telegramEnabledFeaturesDraft = settingsStore.telegramEnabledFeaturesDraft;
	const telegramLinkCodes = settingsStore.telegramLinkCodes;
	const telegramOutbox = settingsStore.telegramOutbox;
	const telegramPostVisitCheckupDelayDrafts =
		settingsStore.telegramPostVisitCheckupDelayDrafts;

	const schedule = deriveScheduleSettings({
		clinicProfileSaveState,
		clinicModeLabels,
		dashboard,
		weekdayOptions,
		uiLanguageOptions,
	});

	const staff = deriveStaffSettings({
		newStaffName,
		newChairName,
		telegramAdminSecretDraft:
			telegramAdminSecretDraft || settingsStore.telegramAdminSecretDraft,
		settingsTab,
		dashboard,
		telegramLinkStaffOptions,
		activeWorkspaceProfile,
	});

	const billing = deriveBillingSettings({
		dashboard,
		clinicalRuleActionLabels,
		clinicalRuleSeverityLabels,
		serviceCategoryLabels,
	});

	const hardware = deriveHardwareSettings({
		dashboard,
		dicomWebEndpointUrl,
		recognitionText,
		imagingImportText,
		importText,
		imagingFolderPath,
		imagingConnectorCards,
		imagingViewerCapabilities,
		ctPlanningImplantPlan,
		ctPlanningActiveQuickActionId,
		imagingViewerActiveTool,
		recognitionPresets,
		recognitionJob,
		speechRecordingRecovery,
		imagingSourceChoices,
		imagingImportPreview,
		browserContinuityChecks,
		localBridgeReadiness,
		localBridgeUsePlans,
		persistenceIntegrity,
		dicomFirstFramePreview,
		dicomFirstFrameViewerState,
		defaultDicomFirstFrameViewerState,
		isDicomFirstFramePreviewing,
		dicomSeriesPreview,
		cbctWorkbenchSeries,
		dicomViewerWorkbenchManifest,
		dicomWorkstationReadiness,
		dicomRenderCachePlan,
		dicomViewerToolStateBundle,
		dicomLocalFolderDiscovery,
		localImagingOrganizer,
		localImagingFolderDraft,
		imagingFolderScan,
		dicomFolderSeriesScan,
		dicomFolderWorkupPlan,
		cbctWorkbenchTools,
		cbctWorkbenchProjections,
		mprSliceIndex,
		mprAxisDeg,
		mprSlabMm,
		mprProjection,
		mprWindowPreset,
		mprCrosshairEnabled,
		mprLinkedPlanesEnabled,
		mprProjectionLabels: {
			axial: "Аксиальная",
			coronal: "Фронтальная (Корональная)",
			sagittal: "Сагиттальная",
			panoramic: "Панорамная",
		},
		mprWindowPresetLabels: {
			bone: "Костное окно",
			soft_tissue: "Мягкотканное окно",
			enamel: "Эмаль / Дентин",
			airway: "Дыхательные пути",
		},
		setDicomFirstFrameViewerState,
		setMprProjection,
		setMprAxisDeg,
		setMprSlabMm,
		setMprSliceIndex,
		setMprWindowPreset,
		setMprCrosshairEnabled,
		setMprLinkedPlanesEnabled,
		setCtPlanningActiveQuickActionId,
		setImagingViewerActiveTool,
		selectCtPlanningImplant,
	});

	const telegram = deriveTelegramSettings({
		isTelegramLoading,
		isTelegramSendingDue,
		telegramSendingItemId,
		telegramChatLinks,
		telegramLinkCodes,
		telegramPreview,
		telegramOutbox,
		visibleTelegramOutboxItems,
		hiddenTelegramOutboxItemCount,
		telegramStatus,
		telegramOutboxStatusFilterOptions,
		telegramOutboxTemplateFilterOptions,
		telegramInlineButtonKindLabels,
		telegramFeaturePlan,
		telegramEnabledFeaturesDraft,
		telegramFeatureOptions,
		telegramFeatureHelp,
		telegramPostVisitCheckupDelayFields,
		telegramPostVisitCheckupDelayDrafts,
		telegramVisualCardFields,
		telegramInlineButtonRowsFromReplyMarkup,
	});

	const normalizedImportSourceLabels: Record<string, string> | undefined =
		importSourceLabels
			? Object.fromEntries(
					Object.entries(importSourceLabels).map(([key, val]) => [
						key,
						typeof val === "string" ? val : (val?.title ?? key),
					]),
				)
			: undefined;

	const migration = deriveMigrationSettings({
		dashboard,
		clinicProfileDraft,
		clinicPublicLookup,
		...(normalizedImportSourceLabels
			? { importSourceLabels: normalizedImportSourceLabels }
			: {}),
		ingestionTargetLabels,
		documentIngestion,
		importIntake,
		importPreview,
		updateClinicProfileDraft,
	});

	return {
		...appLogic,
		...imagingStore,
		...settingsStore,
		...syncStoreState,
		...staff,
		...schedule,
		...telegram,
		dicomArchiveAddressGuidanceId: hardware.dicomArchiveAddressGuidanceId,
		localDicomFolderGuidanceId: hardware.localDicomFolderGuidanceId,
		migrationHandoffReportGuidanceId: migration.migrationHandoffReportGuidanceId,
		dicomArchiveAddressReady: hardware.dicomArchiveAddressReady,
		clinicLookupSuggestionFieldEntries: migration.clinicLookupSuggestionFieldEntries,
		clinicLookupSuggestionApplySummary: migration.clinicLookupSuggestionApplySummary,
		applyClinicLookupSuggestion: migration.applyClinicLookupSuggestion,
		clinicProfileSaveButtonText: schedule.clinicProfileSaveButtonText,
		typedClinicPublicLookup: migration.typedClinicPublicLookup,
		typedDicomFirstFramePreview: hardware.typedDicomFirstFramePreview,
		typedDicomFirstFrameViewerState: hardware.typedDicomFirstFrameViewerState,
		typedDefaultDicomFirstFrameViewerState:
			hardware.typedDefaultDicomFirstFrameViewerState,
		dicomFirstFrameSelectableCount: hardware.dicomFirstFrameSelectableCount,
		dicomFirstFrameCurrentIndex: hardware.dicomFirstFrameCurrentIndex,
		dicomFirstFrameSliceMaxIndex: hardware.dicomFirstFrameSliceMaxIndex,
		dicomFirstFrameLandmarkSlices: hardware.dicomFirstFrameLandmarkSlices,
		dicomFirstFrameCanSelectPrevious: hardware.dicomFirstFrameCanSelectPrevious,
		dicomFirstFrameCanSelectNext: hardware.dicomFirstFrameCanSelectNext,
		typedDicomSeriesPreviewSeries: hardware.typedDicomSeriesPreviewSeries,
		typedDicomSeriesPreviewParserNotes: hardware.typedDicomSeriesPreviewParserNotes,
		typedCbctWorkbenchSeries: hardware.typedCbctWorkbenchSeries,
		typedDicomViewerWorkbenchManifest: hardware.typedDicomViewerWorkbenchManifest,
		typedDicomWorkstationReadiness: hardware.typedDicomWorkstationReadiness,
		typedDicomRenderCachePlan: hardware.typedDicomRenderCachePlan,
		typedDicomViewerToolStateBundle: hardware.typedDicomViewerToolStateBundle,
		typedDicomLocalFolderDiscovery: hardware.typedDicomLocalFolderDiscovery,
		typedLocalImagingOrganizer: hardware.typedLocalImagingOrganizer,
		typedImagingFolderScan: hardware.typedImagingFolderScan,
		typedDicomFolderSeriesScan: hardware.typedDicomFolderSeriesScan,
		typedDicomFolderWorkupPlan: hardware.typedDicomFolderWorkupPlan,
		typedCbctWorkbenchTools: hardware.typedCbctWorkbenchTools,
		typedCbctMprBlockers: hardware.typedCbctMprBlockers,
		typedCbctMprWarnings: hardware.typedCbctMprWarnings,
		typedCbctResourceSafetyCaps: hardware.typedCbctResourceSafetyCaps,
		mprControlsReady: hardware.mprControlsReady,
		mprSliceMaxIndex: hardware.mprSliceMaxIndex,
		mprCenterSliceIndex: hardware.mprCenterSliceIndex,
		typedCbctWorkbenchProjections: hardware.typedCbctWorkbenchProjections,
		mprSafeSliceIndex: hardware.mprSafeSliceIndex,
		updateDicomFirstFrameViewerState: hardware.updateDicomFirstFrameViewerState,
		updateDicomFirstFrameViewerNumber: hardware.updateDicomFirstFrameViewerNumber,
		typedMprProjection: hardware.typedMprProjection,
		mprAxisDirectionLabel: hardware.mprAxisDirectionLabel,
		mprAxisAngleBadge: hardware.mprAxisAngleBadge,
		mprSlabBadge: hardware.mprSlabBadge,
		mprSliceBadge: hardware.mprSliceBadge,
		mprSlabVisualWidth: hardware.mprSlabVisualWidth,
		mprSlicePositionPercent: hardware.mprSlicePositionPercent,
		mprCurrentSliceFraction: hardware.mprCurrentSliceFraction,
		mprSliceLabel: hardware.mprSliceLabel,
		mprAxisRangeValue: hardware.mprAxisRangeValue,
		mprSlabRangeValue: hardware.mprSlabRangeValue,
		mprSliceRangeValue: hardware.mprSliceRangeValue,
		mprActiveProjectionLabel: hardware.mprActiveProjectionLabel,
		mprActiveProjectionOrientation: hardware.mprActiveProjectionOrientation,
		mprProjectionCompass: hardware.mprProjectionCompass,
		mprAxisGuidance: hardware.mprAxisGuidance,
		mprNearestClinicalPreset: hardware.mprNearestClinicalPreset,
		mprClinicalInput: hardware.mprClinicalInput,
		mprWorkbenchSummaryText: hardware.mprWorkbenchSummaryText,
		mprOperatorSummaryCards: hardware.mprOperatorSummaryCards,
		mprAxisVisualizerLabel: hardware.mprAxisVisualizerLabel,
		mprClinicalChecklist: hardware.mprClinicalChecklist,
		mprClinicalNextStep: hardware.mprClinicalNextStep,
		mprClinicalPresetButtonClass: hardware.mprClinicalPresetButtonClass,
		resetMprControls: hardware.resetMprControls,
		applyMprClinicalPreset: hardware.applyMprClinicalPreset,
		applyCtPlanningQuickAction: hardware.applyCtPlanningQuickAction,
		selectCtPlanningImplantFromSettings:
			hardware.selectCtPlanningImplantFromSettings,
		applyNearestMprClinicalPreset: hardware.applyNearestMprClinicalPreset,
		handleMprKeyboardNavigation: hardware.handleMprKeyboardNavigation,
		typedClinicPublicLookupSuggestions:
			migration.typedClinicPublicLookupSuggestions,
		typedClinicPublicLookupTargets: migration.typedClinicPublicLookupTargets,
		migrationClinicLookupFieldCount: migration.migrationClinicLookupFieldCount,
		migrationClinicFieldsFound: migration.migrationClinicFieldsFound,
		typedClinicalRuleActionLabels: billing.typedClinicalRuleActionLabels,
		typedClinicalRuleActions: billing.typedClinicalRuleActions,
		typedClinicalRuleSeverityLabels: billing.typedClinicalRuleSeverityLabels,
		typedClinicalRuleSeverities: billing.typedClinicalRuleSeverities,
		typedClinicalRules: billing.typedClinicalRules,
		typedServiceCatalog: billing.typedServiceCatalog,
		typedServiceCategoryLabels: billing.typedServiceCategoryLabels,
		typedServiceCategories: billing.typedServiceCategories,
	};
}

export * from "./complianceAnchors";
export type * from "./types";
export * from "./scheduleDerivations";
export * from "./staffDerivations";
export * from "./billingDerivations";
export * from "./hardwareDerivations";
export * from "./telegramDerivations";
export * from "./migrationDerivations";
