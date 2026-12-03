import type {
	Dashboard,
	ImagingSourceKind,
	ImagingStudyKind,
	DicomMprTool,
	ImagingViewerTool,
} from "@dental/shared";
import type { OfflineSyncLogicSlice, SettingsAndIntegrationsLogicSlice } from "../types.js";
import type { MprProjection } from "../../../imagingUiLabels";
import type { DicomFirstFrameViewerState } from "../../settingsDerivations/types";
import {
	type ImagingViewerSaveState,
	defaultDicomFirstFrameViewerState,
	defaultImagingViewerState,
	dicomFirstFrameStatusLabels,
	imagingSourceChoices,
	xrayPregnancyStatusOptions,
	xrayStudyTypeOptions,
} from "../../../AppHelpers";
import { describeMprClinicalPresetProjectionFallback } from "../../../mprClinicalStatus";
import {
	imagingConnectorCards,
	imagingViewerCapabilities,
} from "../../../settingsStaticData";
import {
	clampMprAxisDeg,
	clampMprSlabMm,
	clampMprSliceIndex,
	formatSignedMprStep,
	mprAxisBounds,
	mprAxisNudgeDeg,
	mprSlabBounds,
	mprSlabNudgeMm,
	mprSliceIndexFromFraction,
	mprSliceNudgeSteps,
	mprSlicePresetFractions,
} from "../../../utils/math/mprMath";
import { dicomFolderWorkupPathLabels } from "../../../workspaceUiLabels";

export interface AppLogicImagingCompatibilityParams {
	offlineSync?: OfflineSyncLogicSlice | (Record<string, unknown> & { isOnline?: boolean | undefined }) | Record<string, unknown> | null | undefined;
	settingsAndIntegrations?:
		| SettingsAndIntegrationsLogicSlice
		| (Record<string, unknown> & {
				visibleImagingStudies?: Dashboard["imagingStudies"] | undefined;
				dicomWorkbenchModule?: { selectedImagingStudy?: Dashboard["imagingStudies"][number] | null | undefined } | null | undefined;
				mprAxisDeg?: number;
				mprAxisGuidance?: unknown;
				mprCrosshairEnabled?: boolean;
				mprLinkedPlanesEnabled?: boolean;
				mprProjection?: "axial" | "coronal" | "sagittal" | "panoramic" | "3d_reconstruction" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip";
				mprProjectionCompass?: unknown;
				mprSlabMm?: number;
				mprSliceIndex?: number;
				mprWindowPreset?: string;
				setMprAxisDeg?: (deg: number) => void;
				setMprCrosshairEnabled?: (enabled: boolean) => void;
				setMprLinkedPlanesEnabled?: (enabled: boolean) => void;
				setMprProjection?: (projection: "axial" | "coronal" | "sagittal" | "panoramic" | "3d_reconstruction" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip") => void;
				setMprSlabMm?: (mm: number) => void;
				setMprSliceIndex?: (index: number) => void;
				setMprWindowPreset?: (preset: string) => void;
		  })
		| Record<string, unknown>
		| null
		| undefined;
	appLogicBag: Record<string, unknown>;
}

function propOf(obj: unknown, key: string): unknown {
	return typeof obj === "object" && obj !== null ? Reflect.get(obj, key) : undefined;
}

function fn1<A>(obj: unknown, key: string): (arg: A) => void {
	const candidate = propOf(obj, key);
	if (typeof candidate === "function") {
		return (arg: A) => {
			candidate(arg);
		};
	}
	return () => {};
}

function numProp(obj: unknown, key: string, fallback: number): number {
	const val = propOf(obj, key);
	return typeof val === "number" ? val : fallback;
}

function strProp(obj: unknown, key: string, fallback: string): string {
	const val = propOf(obj, key);
	return typeof val === "string" ? val : fallback;
}

function stringRecordProp(obj: unknown, key: string): Record<string, string> {
	const raw = propOf(obj, key);
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		return {};
	}
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(raw)) {
		if (typeof v === "string") out[k] = v;
	}
	return out;
}

export function buildAppLogicImagingCompatibility(params: AppLogicImagingCompatibilityParams) {
	const {
		offlineSync,
		settingsAndIntegrations,
		appLogicBag,
	} = params;

	const isOnline = Boolean(offlineSync && "isOnline" in offlineSync ? offlineSync.isOnline : false);
	const settingsObj: unknown = settingsAndIntegrations ?? {};
	const rawVisibleStudies = propOf(settingsObj, "visibleImagingStudies");
	const visibleImagingStudies: Dashboard["imagingStudies"] = Array.isArray(rawVisibleStudies)
		? rawVisibleStudies
		: [];
	const dicomWorkbenchModule: unknown = propOf(settingsObj, "dicomWorkbenchModule") ?? {};

	const activeImagingStudies = visibleImagingStudies;
	const canRetryImagingViewerSave = false;

	const imagingViewerSaveTitle: Record<ImagingViewerSaveState, string> = {
		idle: "Сессия просмотра",
		local: "Локальный черновик сохранен",
		saving: "Сохраняю просмотр",
		saved: "Просмотр сохранен",
		queued: isOnline
			? "Повтор серверного сохранения в очереди"
			: "Офлайн-черновик сохранен",
		error: "Сохранение требует проверки",
	};

	const imagingPreviewSource = (
		study: Dashboard["imagingStudies"][number],
	) => {
		if (!study) return undefined;
		const imageUrl = propOf(study, "imageUrl");
		return (
			study.previewUrl ||
			(typeof imageUrl === "string" ? imageUrl : undefined) ||
			`/api/imaging/studies/${study.id}/preview.svg`
		);
	};

	const imagingViewerHref = (_study: Dashboard["imagingStudies"][number]) => "";
	const imagingViewerNoteReady = false;
	const imagingViewerNoteMissingId = "imaging-viewer-note-missing";
	const imagingViewerRetryMissingId = "imaging-viewer-retry-missing";

	const createImagingStudy = async (_kind: ImagingStudyKind) => {};

	const setDicomSeriesPreview = fn1<unknown>(appLogicBag, "setDicomSeriesPreview");
	const setDicomViewerLaunchManifest = fn1<unknown>(appLogicBag, "setDicomViewerLaunchManifest");
	const setDicomViewerToolStateBundle = fn1<unknown>(appLogicBag, "setDicomViewerToolStateBundle");
	const setDicomViewerWorkbenchManifest = fn1<unknown>(appLogicBag, "setDicomViewerWorkbenchManifest");
	const setDicomWebCheck = fn1<unknown>(appLogicBag, "setDicomWebCheck");
	const setDicomWebEndpointUrl = fn1<string>(appLogicBag, "setDicomWebEndpointUrl");
	const setImagingImportCommit = fn1<unknown>(appLogicBag, "setImagingImportCommit");
	const setImagingImportPreview = fn1<unknown>(appLogicBag, "setImagingImportPreview");
	const setImagingImportSourceKind = fn1<ImagingSourceKind>(appLogicBag, "setImagingImportSourceKind");

	return {
		activeImagingStudies,
		canRetryImagingViewerSave,
		imagingViewerSaveTitle,
		imagingPreviewSource,
		imagingViewerHref,
		imagingViewerNoteReady,
		imagingViewerNoteMissingId,
		imagingViewerRetryMissingId,
		createImagingStudy,
		cbctWorkbenchPlanes: null,
		cbctWorkbenchProjections: (appLogicBag.cbctWorkbenchProjections as MprProjection[] | undefined) ?? ["axial", "coronal", "sagittal"],
		cbctWorkbenchTools: (appLogicBag.cbctWorkbenchTools as DicomMprTool[] | undefined) ?? [],
		createCtPlanningArtifact: null,
		ctPlanningActiveQuickActionId: appLogicBag.ctPlanningActiveQuickActionId ?? null,
		ctPlanningAnnotationRefs: [],
		ctPlanningImplantPlan: appLogicBag.ctPlanningImplantPlan ?? null,
		dicomDiagnosticPixelPolicyLabels: appLogicBag.dicomDiagnosticPixelPolicyLabels ?? {},
		dicomExecutionLaneLabels: appLogicBag.dicomExecutionLaneLabels ?? {},
		dicomFirstFramePreview: appLogicBag.dicomFirstFramePreview ?? null,
		dicomFirstFrameStatusLabels,
		dicomFirstFrameViewerState: appLogicBag.dicomFirstFrameViewerState ?? null,
		dicomFolderSeriesScan: appLogicBag.dicomFolderSeriesScan ?? null,
		dicomFolderWorkupPathLabels,
		dicomFolderWorkupPlan: appLogicBag.dicomFolderWorkupPlan ?? null,
		dicomGpuClassLabels: appLogicBag.dicomGpuClassLabels ?? {},
		dicomLabel: appLogicBag.dicomLabel ?? (() => ""),
		dicomLocalFolderDiscovery: appLogicBag.dicomLocalFolderDiscovery ?? null,
		dicomQualityModeLabels: appLogicBag.dicomQualityModeLabels ?? {},
		dicomReadinessCheckLabels: appLogicBag.dicomReadinessCheckLabels ?? {},
		dicomRenderCachePlan: appLogicBag.dicomRenderCachePlan ?? null,
		dicomRenderMemoryBudgetClassLabels: appLogicBag.dicomRenderMemoryBudgetClassLabels ?? {},
		dicomRuntimeTierLabels: appLogicBag.dicomRuntimeTierLabels ?? {},
		dicomSeriesPreview: appLogicBag.dicomSeriesPreview ?? null,
		dicomSeriesViewerLabels: appLogicBag.dicomSeriesViewerLabels ?? {},
		dicomTextureStrategyLabels: appLogicBag.dicomTextureStrategyLabels ?? {},
		dicomViewerLaunchManifest: appLogicBag.dicomViewerLaunchManifest ?? null,
		dicomViewerLaunchModeLabels: appLogicBag.dicomViewerLaunchModeLabels ?? {},
		dicomViewerToolStateBundle: appLogicBag.dicomViewerToolStateBundle ?? null,
		dicomViewerWorkbenchManifest: appLogicBag.dicomViewerWorkbenchManifest ?? null,
		dicomWebCheck: appLogicBag.dicomWebCheck ?? null,
		dicomWebEndpointUrl: typeof appLogicBag.dicomWebEndpointUrl === "string" ? appLogicBag.dicomWebEndpointUrl : "",
		dicomWebStatusLabels: appLogicBag.dicomWebStatusLabels ?? {},
		dicomWorkbenchLocalSavedAt: appLogicBag.dicomWorkbenchLocalSavedAt ?? null,
		dicomWorkbenchServerBundle: appLogicBag.dicomWorkbenchServerBundle ?? null,
		dicomWorkstationReadiness: appLogicBag.dicomWorkstationReadiness ?? null,
		imagingConnectorCards,
		imagingCreateSavingKind: appLogicBag.imagingCreateSavingKind ?? null,
		imagingFolderPath: typeof appLogicBag.imagingFolderPath === "string" ? appLogicBag.imagingFolderPath : "",
		imagingFolderScan: appLogicBag.imagingFolderScan ?? null,
		imagingImportCommit: appLogicBag.imagingImportCommit ?? null,
		imagingImportPreview: appLogicBag.imagingImportPreview ?? null,
		imagingImportSourceKind: (appLogicBag.imagingImportSourceKind as ImagingSourceKind | undefined) ?? "manual_upload",
		imagingImportText: typeof appLogicBag.imagingImportText === "string" ? appLogicBag.imagingImportText : "",
		imagingKindFilter: appLogicBag.imagingKindFilter ?? "all",
		imagingToothFilter: appLogicBag.imagingToothFilter ?? "all",
		imagingKindLabels: appLogicBag.imagingKindLabels ?? {},
		imagingKindOptions: appLogicBag.imagingKindOptions ?? [],
		imagingSourceChoices,
		imagingSourceDetails: appLogicBag.imagingSourceDetails ?? {},
		imagingSourceLabels: (appLogicBag.imagingSourceLabels as Record<ImagingSourceKind, string> | undefined) ?? ({} as Record<ImagingSourceKind, string>),
		imagingViewerActiveTool: appLogicBag.imagingViewerActiveTool ?? "select",
		imagingViewerAnnotations: appLogicBag.imagingViewerAnnotations ?? [],
		imagingViewerCapabilities,
		imagingViewerImageStyle: null,
		imagingViewerNote: appLogicBag.imagingViewerNote ?? "",
		imagingViewerSaveDetail: appLogicBag.imagingViewerSaveDetail ?? null,
		imagingViewerSaveState: appLogicBag.imagingViewerSaveState ?? "idle",
		imagingViewerSessionReady: appLogicBag.imagingViewerSessionReady ?? false,
		imagingViewerState: appLogicBag.imagingViewerState ?? null,
		imagingViewerToolLabels: appLogicBag.imagingViewerToolLabels ?? {},
		isBrowserImagingFolderPicking: appLogicBag.isBrowserImagingFolderPicking ?? false,
		isDicomFirstFramePreviewing: typeof appLogicBag.isDicomFirstFramePreviewing === "boolean" ? appLogicBag.isDicomFirstFramePreviewing : false,
		isDicomFolderWorkupPlanning: appLogicBag.isDicomFolderWorkupPlanning ?? false,
		isDicomLocalDiscovering: appLogicBag.isDicomLocalDiscovering ?? false,
		isDicomManifestBuilding: appLogicBag.isDicomManifestBuilding ?? false,
		isDicomRenderCachePlanning: appLogicBag.isDicomRenderCachePlanning ?? false,
		isDicomSeriesPreviewLoading: appLogicBag.isDicomSeriesPreviewLoading ?? false,
		isDicomToolStateBuilding: appLogicBag.isDicomToolStateBuilding ?? false,
		isDicomWebChecking: appLogicBag.isDicomWebChecking ?? false,
		isDicomWorkbenchBuilding: appLogicBag.isDicomWorkbenchBuilding ?? false,
		isDicomWorkbenchReconnecting: appLogicBag.isDicomWorkbenchReconnecting ?? false,
		isDicomWorkbenchServerSaving: appLogicBag.isDicomWorkbenchServerSaving ?? false,
		isDicomWorkstationChecking: appLogicBag.isDicomWorkstationChecking ?? false,
		isImagingFolderScanning: appLogicBag.isImagingFolderScanning ?? false,
		isImagingImportCommitting: appLogicBag.isImagingImportCommitting ?? false,
		isImagingImportLoading: appLogicBag.isImagingImportLoading ?? false,
		isLocalDicomOperationActive: appLogicBag.isLocalDicomOperationActive ?? false,
		isLocalImagingOrganizing: appLogicBag.isLocalImagingOrganizing ?? false,
		localImagingFolderDraft: appLogicBag.localImagingFolderDraft ?? null,
		localImagingModelRoleLabels: appLogicBag.localImagingModelRoleLabels ?? {},
		localImagingOrganizer: appLogicBag.localImagingOrganizer ?? null,
		localImagingOrganizerActionLabels: appLogicBag.localImagingOrganizerActionLabels ?? {},
		mprActiveProjectionLabel: null,
		mprActiveProjectionOrientation: null,
		mprAxisAngleBadge: null,
		mprAxisBounds,
		mprAxisDeg: numProp(settingsObj, "mprAxisDeg", 0),
		mprAxisDirectionLabel: null,
		mprAxisGuidance: propOf(settingsObj, "mprAxisGuidance"),
		mprAxisNudgeDeg,
		mprAxisPresetDeg: Array.isArray(appLogicBag.mprAxisPresetDeg) ? appLogicBag.mprAxisPresetDeg : [-30, -15, 0, 15, 30],
		mprAxisRangeValue: null,
		mprAxisVisualizerLabel: null,
		mprAxisVisualizerStyle: null,
		mprCacheModeLabels: appLogicBag.mprCacheModeLabels ?? {},
		mprClinicalChecklist: null,
		mprClinicalNextStep: null,
		mprClinicalPresetButtonClass: null,
		mprClinicalPresets: appLogicBag.mprClinicalPresets ?? [],
		mprControlsAutoOpen: null,
		mprControlsReady: null,
		mprCrosshairEnabled: Boolean(propOf(settingsObj, "mprCrosshairEnabled")),
		mprLinkedPlanesEnabled: Boolean(propOf(settingsObj, "mprLinkedPlanesEnabled")),
		mprLoadStrategyLabels: appLogicBag.mprLoadStrategyLabels ?? {},
		mprNearestClinicalPreset: null,
		mprOperatorSummaryCards: [],
		mprProjection: (propOf(settingsObj, "mprProjection") as "axial" | "coronal" | "sagittal" | "panoramic" | "3d_reconstruction" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | undefined) ?? "axial",
		mprProjectionCompass: propOf(settingsObj, "mprProjectionCompass"),
		mprProjectionLabels: stringRecordProp(appLogicBag, "mprProjectionLabels"),
		mprResourceTierLabels: appLogicBag.mprResourceTierLabels ?? {},
		mprSeriesRequiredProjectionLabel: appLogicBag.mprSeriesRequiredProjectionLabel ?? (() => ""),
		mprSlabBadge: null,
		mprSlabBounds,
		mprSlabMm: numProp(settingsObj, "mprSlabMm", 1),
		mprSlabNudgeMm,
		mprSlabPresetMm: Array.isArray(appLogicBag.mprSlabPresetMm) ? appLogicBag.mprSlabPresetMm : [1, 2, 3, 5, 10, 20],
		mprSlabRangeValue: null,
		mprSliceBadge: null,
		mprSliceIndex: numProp(settingsObj, "mprSliceIndex", 0),
		mprSliceIndexFromFraction,
		mprSliceLabel: null,
		mprSliceNudgeSteps,
		mprSlicePresetFractions,
		mprSliceRangeValue: null,
		mprToolLabels: appLogicBag.mprToolLabels ?? {},
		mprUnavailableProjectionLabel: appLogicBag.mprUnavailableProjectionLabel ?? (() => ""),
		mprWindowPreset: strProp(settingsObj, "mprWindowPreset", "bone"),
		mprWindowPresetLabels: stringRecordProp(appLogicBag, "mprWindowPresetLabels"),
		mprWorkbenchDraftRestored: appLogicBag.mprWorkbenchDraftRestored ?? false,
		mprWorkbenchLocalSavedAt: appLogicBag.mprWorkbenchLocalSavedAt ?? null,
		mprWorkbenchSummaryText: null,
		resetMprControls: null,
		selectedImagingStudy: (propOf(dicomWorkbenchModule, "selectedImagingStudy") as Dashboard["imagingStudies"][number] | null | undefined) ?? null,
		visibleImagingStudies,
		applyCtPlanningQuickAction: null,
		applyMprClinicalPreset: null,
		applyNearestMprClinicalPreset: null,
		browserImagingFileInputAccept: ".dcm,.dicom,.zip,.png,.jpg,.jpeg,.stl,.obj",
		browserImagingFilesInputRef: { current: null },
		cancelBrowserImagingFolderScan: false,
		clearBrowserPickedImagingFolderPreview: null,
		clearLocalImagingFolderRecovery: null,
		defaultDicomFirstFrameViewerState,
		defaultImagingViewerState,
		describeMprClinicalPresetProjectionFallback,
		handleMprKeyboardNavigation: async (..._args: unknown[]) => {},
		imagingComparisonCandidates: [],
		setCtPlanningActiveQuickActionId: fn1<string | null>(appLogicBag, "setCtPlanningActiveQuickActionId"),
		setCtPlanningImplantPlan: appLogicBag.setCtPlanningImplantPlan ?? (() => {}),
		setDicomFirstFramePreview: appLogicBag.setDicomFirstFramePreview ?? (() => {}),
		setDicomFirstFrameViewerState: fn1<(state: DicomFirstFrameViewerState) => DicomFirstFrameViewerState>(appLogicBag, "setDicomFirstFrameViewerState"),
		setDicomFolderSeriesScan: appLogicBag.setDicomFolderSeriesScan ?? (() => {}),
		setDicomFolderWorkupPlan: appLogicBag.setDicomFolderWorkupPlan ?? (() => {}),
		setDicomLocalFolderDiscovery: appLogicBag.setDicomLocalFolderDiscovery ?? (() => {}),
		setDicomRenderCachePlan: appLogicBag.setDicomRenderCachePlan ?? (() => {}),
		setDicomSeriesPreview,
		setDicomViewerLaunchManifest,
		setDicomViewerToolStateBundle,
		setDicomViewerWorkbenchManifest,
		setDicomWebCheck,
		setDicomWebEndpointUrl,
		setDicomWorkbenchLocalSavedAt: appLogicBag.setDicomWorkbenchLocalSavedAt ?? (() => {}),
		setDicomWorkstationReadiness: appLogicBag.setDicomWorkstationReadiness ?? (() => {}),
		setImagingFolderPath: appLogicBag.setImagingFolderPath ?? (() => {}),
		setImagingFolderScan: appLogicBag.setImagingFolderScan ?? (() => {}),
		setImagingImportCommit,
		setImagingImportPreview,
		setImagingImportSourceKind,
		setImagingImportText: appLogicBag.setImagingImportText ?? (() => {}),
		setImagingKindFilter: appLogicBag.setImagingKindFilter ?? (() => {}),
		setImagingToothFilter: appLogicBag.setImagingToothFilter ?? (() => {}),
		setImagingViewerActiveTool: fn1<ImagingViewerTool>(appLogicBag, "setImagingViewerActiveTool"),
		setImagingViewerNote: appLogicBag.setImagingViewerNote ?? (() => {}),
		setImagingViewerState: appLogicBag.setImagingViewerState ?? (() => {}),
		setLocalImagingOrganizer: appLogicBag.setLocalImagingOrganizer ?? (() => {}),
		setMprAxisDeg: fn1<number>(settingsObj, "setMprAxisDeg"),
		setMprCrosshairEnabled: fn1<boolean>(settingsObj, "setMprCrosshairEnabled"),
		setMprLinkedPlanesEnabled: fn1<boolean>(settingsObj, "setMprLinkedPlanesEnabled"),
		setMprProjection: fn1<"axial" | "coronal" | "sagittal" | "panoramic" | "3d_reconstruction" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip">(settingsObj, "setMprProjection"),
		setMprSlabMm: fn1<number>(settingsObj, "setMprSlabMm"),
		setMprSliceIndex: fn1<number>(settingsObj, "setMprSliceIndex"),
		setMprWindowPreset: fn1<string>(settingsObj, "setMprWindowPreset"),
		setSelectedImagingStudyId: appLogicBag.setSelectedImagingStudyId ?? (() => {}),
		xrayPregnancyStatusOptions,
		xrayStudyTypeOptions,
		clampMprAxisDeg,
		clampMprSlabMm,
		clampMprSliceIndex,
		formatSignedMprStep,
	};
}

export type AppLogicImagingCompatibilitySlice = ReturnType<typeof buildAppLogicImagingCompatibility>;
