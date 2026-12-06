import {
	aiRecognitionJobSchema,
	dicomFirstFramePreviewResponseSchema,
	dicomFolderSeriesPreviewResponseSchema,
	dicomFolderWorkupPlanResponseSchema,
	dicomLocalFolderDiscoveryResponseSchema,
	dicomRenderCachePlanResponseSchema,
	dicomSeriesPreviewGroupSchema,
	dicomViewerToolStateBundleResponseSchema,
	dicomViewerWorkbenchManifestResponseSchema,
	dicomWorkstationReadinessResponseSchema,
	imagingFolderScanResponseSchema,
	imagingImportPreviewResponseSchema,
	imagingViewerImplantPlanSchema,
	imagingViewerToolSchema,
	localBridgeReadinessResponseSchema,
	localBridgeUsePlansResponseSchema,
	localImagingOrganizerResponseSchema,
	speechRecordingRecoveryListSchema,
	type AiRecognitionJob,
	type Dashboard,
	type DentalModelWorkbenchManifest,
	type DicomFirstFramePreviewResponse,
	type DicomFolderSeriesPreviewResponse,
	type DicomFolderWorkupPlanResponse,
	type DicomLocalFolderDiscoveryResponse,
	type DicomMprTool,
	type DicomRenderCachePlanResponse,
	type DicomSeriesPreviewGroup,
	type DicomViewerToolStateBundleResponse,
	type DicomViewerWorkbenchManifestResponse,
	type DicomWorkstationReadinessResponse,
	type ImagingFolderScanResponse,
	type ImagingImportPreviewResponse,
	type ImagingSourceKind,
	type ImagingViewerImplantPlan,
	type ImagingViewerTool,
	type LocalBridgeReadinessResponse,
	type LocalBridgeUsePlansResponse,
	type LocalImagingOrganizerResponse,
	type SpeechRecordingRecoveryList,
} from "@dental/shared";
import { z } from "zod";
import { isStringUnionValue } from "../../utils/typeGuards";
import type { KeyboardEvent } from "react";
import type { CtImplantLibraryItem, CtPlanningQuickAction } from "../../ctPlanningTools";
import {
	type MprClinicalPreset,
	type MprProjection,
	mprClinicalPresets,
	mprProjectionOrientationLabels,
} from "../../imagingUiLabels";
import {
	buildMprClinicalChecklist,
	buildMprOperatorSummary,
	buildMprWorkbenchSummary,
	findNearestMprClinicalPreset,
	mprClinicalNextAction,
	resolveMprClinicalPresetProjection,
} from "../../mprClinicalStatus";
import type {
	ImagingConnectorCard,
	ImagingViewerCapability,
	RecognitionPreset,
} from "../../settingsStaticData";
import {
	buildMprAxisGuidance,
	clampMprAxisDeg,
	clampMprSlabMm,
	clampMprSliceIndex,
	formatMprAxisAngleBadge,
	formatMprAxisDirectionLabel,
	formatMprAxisRangeValue,
	formatMprAxisVisualizerLabel,
	formatMprSlabBadge,
	formatMprSlabRangeValue,
	formatMprSliceBadge,
	formatMprSliceRangeValue,
	mprProjectionCompassLabels,
	mprSliceFraction,
	mprSliceIndexFromFraction,
	resolveMprKeyboardAdjustment,
} from "../../utils/math/mprMath";
import type {
	BrowserContinuityCheck,
	DicomFirstFrameViewerState,
	InputChangeEvent,
	MprAxisVisualizerStyle,
	PersistenceIntegrityReport,
} from "./types";

const DEFAULT_CBCT_TOOLS: DicomMprTool[] = ["window_level", "pan", "zoom", "external_open"];
const MPR_PROJECTION_VALUES = ["axial", "coronal", "sagittal", "panoramic"] as const;
const DEFAULT_DICOM_FIRST_FRAME_STATE: DicomFirstFrameViewerState = {
	rotationDeg: 0,
	flipHorizontal: false,
	inverted: false,
	brightness: 1,
	contrast: 1,
	zoom: 1,
};

const dicomFirstFrameViewerStateSchema = z.object({
	rotationDeg: z.number(),
	flipHorizontal: z.boolean(),
	inverted: z.boolean(),
	brightness: z.number(),
	contrast: z.number(),
	zoom: z.number(),
});

const persistenceIntegrityReportSchema = z.object({
	ok: z.boolean(),
	checkedAt: z.string(),
	stateFileHash: z.string().nullable(),
	checksumVerified: z.boolean().nullable(),
	stateCounts: z.record(z.string(), z.number()),
	backups: z.array(
		z.object({
			fileName: z.string(),
			savedAt: z.string(),
			sizeBytes: z.number(),
			fileHash: z.string().nullable(),
			checksumVerified: z.boolean().nullable(),
			readable: z.boolean(),
			warning: z.string().nullable(),
		}),
	),
	warnings: z.array(z.string()),
	nextAction: z.string(),
});

function parseOptionalSchema<T>(schema: z.ZodType<T>, raw: unknown): T | null {
	if (raw === null || raw === undefined) return null;
	const parsed = schema.safeParse(raw);
	return parsed.success ? parsed.data : null;
}

export function formatBrowserImagingScanElapsed(
	elapsedMs: number | null | undefined,
): string {
	const safeMs =
		typeof elapsedMs === "number" && Number.isFinite(elapsedMs)
			? Math.max(0, Math.round(elapsedMs))
			: 0;
	if (safeMs < 1000) return `${safeMs} ms`;
	const totalSeconds = Math.floor(safeMs / 1000);
	const minutes = Math.floor(totalSeconds / 60);
	const seconds = totalSeconds % 60;
	if (minutes <= 0) return `${seconds} s`;
	return `${minutes} m ${String(seconds).padStart(2, "0")} s`;
}

export interface HardwareDerivationsParams {
	dashboard?: Dashboard | null;
	dicomWebEndpointUrl?: string;
	recognitionText?: string;
	imagingImportText?: string;
	importText?: string;
	imagingFolderPath?: string;
	imagingConnectorCards?: ImagingConnectorCard[];
	imagingViewerCapabilities?: ImagingViewerCapability[];
	ctPlanningImplantPlan?: unknown;
	ctPlanningActiveQuickActionId?: unknown;
	imagingViewerActiveTool?: unknown;
	recognitionPresets?: RecognitionPreset[];
	recognitionJob?: unknown;
	speechRecordingRecovery?: unknown;
	imagingSourceChoices?: ImagingSourceKind[];
	imagingImportPreview?: unknown;
	browserContinuityChecks?: BrowserContinuityCheck[];
	localBridgeReadiness?: unknown;
	localBridgeUsePlans?: unknown;
	persistenceIntegrity?: unknown;
	dicomFirstFramePreview?: unknown;
	dicomFirstFrameViewerState?: unknown;
	defaultDicomFirstFrameViewerState?: unknown;
	isDicomFirstFramePreviewing?: boolean;
	dicomSeriesPreview?: {
		series?: DicomSeriesPreviewGroup[];
		parserNotes?: string[];
	} | null;
	cbctWorkbenchSeries?: unknown;
	dicomViewerWorkbenchManifest?: unknown;
	dicomWorkstationReadiness?: unknown;
	dicomRenderCachePlan?: unknown;
	dicomViewerToolStateBundle?: unknown;
	dicomLocalFolderDiscovery?: unknown;
	localImagingOrganizer?: unknown;
	localImagingFolderDraft?: { folderFingerprint?: string } | null;
	imagingFolderScan?: unknown;
	dicomFolderSeriesScan?: unknown;
	dicomFolderWorkupPlan?: unknown;
	cbctWorkbenchTools?: DicomMprTool[];
	cbctWorkbenchProjections?: MprProjection[];
	mprSliceIndex?: number | undefined;
	mprAxisDeg?: number | undefined;
	mprSlabMm?: number | undefined;
	mprProjection?: string | undefined;
	mprWindowPreset?: string | undefined;
	mprCrosshairEnabled?: boolean | undefined;
	mprLinkedPlanesEnabled?: boolean | undefined;
	mprProjectionLabels?: Record<string, string> | undefined;
	mprWindowPresetLabels?: Record<string, string> | undefined;
	setDicomFirstFrameViewerState?: (
		updater: (state: DicomFirstFrameViewerState) => DicomFirstFrameViewerState,
	) => void;
	setMprProjection?: ((projection: MprProjection) => void) | undefined;
	setMprAxisDeg?: ((deg: number) => void) | undefined;
	setMprSlabMm?: ((mm: number) => void) | undefined;
	setMprSliceIndex?: ((index: number) => void) | undefined;
	setMprWindowPreset?: ((preset: string) => void) | undefined;
	setMprCrosshairEnabled?: ((enabled: boolean) => void) | undefined;
	setMprLinkedPlanesEnabled?: ((enabled: boolean) => void) | undefined;
	setCtPlanningActiveQuickActionId?: ((id: string | null) => void) | undefined;
	setImagingViewerActiveTool?: ((tool: ImagingViewerTool) => void) | undefined;
	selectCtPlanningImplant?: ((implant: CtImplantLibraryItem) => void) | undefined;
}

export function deriveHardwareSettings(params: HardwareDerivationsParams) {
	const {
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
		mprSliceIndex = 0,
		mprAxisDeg = 0,
		mprSlabMm = 1,
		mprProjection = "axial",
		mprWindowPreset = "bone",
		mprCrosshairEnabled = false,
		mprLinkedPlanesEnabled = false,
		mprProjectionLabels,
		mprWindowPresetLabels,
		setDicomFirstFrameViewerState = () => {},
		setMprProjection = () => {},
		setMprAxisDeg = () => {},
		setMprSlabMm = () => {},
		setMprSliceIndex = () => {},
		setMprWindowPreset = () => {},
		setMprCrosshairEnabled = () => {},
		setMprLinkedPlanesEnabled = () => {},
		setCtPlanningActiveQuickActionId,
		setImagingViewerActiveTool = () => {},
		selectCtPlanningImplant = () => {},
	} = params;

	const _recognitionInputReady = (recognitionText || "").trim().length > 0;
	const _imagingImportInputReady = (imagingImportText || "").trim().length > 0;
	const _patientImportInputReady = (importText || "").trim().length > 0;
	const _localImagingFolderReady = (imagingFolderPath || "").trim().length > 0;

	const _typedImagingConnectorCards = imagingConnectorCards ?? [];
	const _typedImagingViewerCapabilities = imagingViewerCapabilities ?? [];
	const _typedCtPlanningImplantPlan =
		parseOptionalSchema(imagingViewerImplantPlanSchema, ctPlanningImplantPlan);
	const _typedCtPlanningActiveQuickActionId =
		typeof ctPlanningActiveQuickActionId === "string"
			? ctPlanningActiveQuickActionId
			: null;
	const parsedImagingViewerTool = imagingViewerToolSchema.safeParse(imagingViewerActiveTool);
	const _typedImagingViewerActiveTool: ImagingViewerTool =
		parsedImagingViewerTool.success ? parsedImagingViewerTool.data : "window_level";
	const _typedIntegrationPresets = dashboard?.clinicSettings?.integrationPresets ?? [];
	const _typedSpeechProviders = dashboard?.speechProviders ?? [];
	const _typedRecognitionPresets = recognitionPresets ?? [];
	const _typedRecognitionJob: AiRecognitionJob | null =
		parseOptionalSchema(aiRecognitionJobSchema, recognitionJob);
	const _typedSpeechRecordingRecovery: SpeechRecordingRecoveryList | null =
		parseOptionalSchema(speechRecordingRecoveryListSchema, speechRecordingRecovery);
	const _typedImagingSourceChoices = imagingSourceChoices ?? [];
	const _typedImagingImportPreview: ImagingImportPreviewResponse | null =
		parseOptionalSchema(imagingImportPreviewResponseSchema, imagingImportPreview);
	const _typedBrowserContinuityChecks = browserContinuityChecks ?? [];
	const _typedLocalBridgeReadiness: LocalBridgeReadinessResponse | null =
		parseOptionalSchema(localBridgeReadinessResponseSchema, localBridgeReadiness);
	const _typedLocalBridgeUsePlans: LocalBridgeUsePlansResponse | null =
		parseOptionalSchema(localBridgeUsePlansResponseSchema, localBridgeUsePlans);
	const _typedPersistenceIntegrity: PersistenceIntegrityReport | null =
		parseOptionalSchema(persistenceIntegrityReportSchema, persistenceIntegrity);

	const dicomArchiveAddressGuidanceId = "dicom-archive-address-guidance";
	const localDicomFolderGuidanceId = "local-dicom-folder-guidance";
	const dicomArchiveAddressReady =
		(dicomWebEndpointUrl || "").trim().length > 0;

	const typedDicomFirstFramePreview: DicomFirstFramePreviewResponse | null =
		parseOptionalSchema(dicomFirstFramePreviewResponseSchema, dicomFirstFramePreview);
	const typedDicomFirstFrameViewerState: DicomFirstFrameViewerState =
		parseOptionalSchema(dicomFirstFrameViewerStateSchema, dicomFirstFrameViewerState) ??
		DEFAULT_DICOM_FIRST_FRAME_STATE;
	const typedDefaultDicomFirstFrameViewerState: DicomFirstFrameViewerState =
		parseOptionalSchema(dicomFirstFrameViewerStateSchema, defaultDicomFirstFrameViewerState) ??
		DEFAULT_DICOM_FIRST_FRAME_STATE;
	const dicomFirstFrameSelectableCount =
		typedDicomFirstFramePreview?.selectableFileCount ?? 0;
	const dicomFirstFrameCurrentIndex =
		typedDicomFirstFramePreview?.sourceFileIndex ?? null;
	const dicomFirstFrameSliceMaxIndex = Math.max(
		0,
		dicomFirstFrameSelectableCount - 1,
	);
	const dicomFirstFrameLandmarkSlices =
		dicomFirstFrameSelectableCount > 3
			? [
					{
						label: "25%",
						targetIndex: Math.round(dicomFirstFrameSliceMaxIndex * 0.25),
					},
					{
						label: "Центр",
						targetIndex: Math.round(dicomFirstFrameSliceMaxIndex * 0.5),
					},
					{
						label: "75%",
						targetIndex: Math.round(dicomFirstFrameSliceMaxIndex * 0.75),
					},
				].filter(
					(item, index, items) =>
						items.findIndex(
							(candidate) => candidate.targetIndex === item.targetIndex,
						) === index,
				)
			: [];
	const dicomFirstFrameCanSelectPrevious =
		typeof dicomFirstFrameCurrentIndex === "number" &&
		dicomFirstFrameCurrentIndex > 0 &&
		!isDicomFirstFramePreviewing;
	const dicomFirstFrameCanSelectNext =
		typeof dicomFirstFrameCurrentIndex === "number" &&
		dicomFirstFrameSelectableCount > 0 &&
		dicomFirstFrameCurrentIndex < dicomFirstFrameSelectableCount - 1 &&
		!isDicomFirstFramePreviewing;
	const typedDicomSeriesPreviewSeries = dicomSeriesPreview?.series ?? [];
	const typedDicomSeriesPreviewParserNotes = dicomSeriesPreview?.parserNotes ?? [];
	const typedCbctWorkbenchSeries: DicomSeriesPreviewGroup | null =
		parseOptionalSchema(dicomSeriesPreviewGroupSchema, cbctWorkbenchSeries);
	const typedDicomViewerWorkbenchManifest =
		parseOptionalSchema(dicomViewerWorkbenchManifestResponseSchema, dicomViewerWorkbenchManifest);
	const typedDicomWorkstationReadiness =
		parseOptionalSchema(dicomWorkstationReadinessResponseSchema, dicomWorkstationReadiness);
	const typedDicomRenderCachePlan: DicomRenderCachePlanResponse | null =
		parseOptionalSchema(dicomRenderCachePlanResponseSchema, dicomRenderCachePlan);
	const typedDicomViewerToolStateBundle =
		parseOptionalSchema(dicomViewerToolStateBundleResponseSchema, dicomViewerToolStateBundle);
	const typedDicomLocalFolderDiscovery: DicomLocalFolderDiscoveryResponse | null =
		parseOptionalSchema(dicomLocalFolderDiscoveryResponseSchema, dicomLocalFolderDiscovery);
	const typedLocalImagingOrganizer: LocalImagingOrganizerResponse | null =
		parseOptionalSchema(localImagingOrganizerResponseSchema, localImagingOrganizer);
	const _activeDentalModelWorkbenchManifest: DentalModelWorkbenchManifest | null =
		typedLocalImagingOrganizer?.cases.find(
			(caseItem) =>
				localImagingFolderDraft?.folderFingerprint &&
				caseItem.folderFingerprint.toUpperCase() ===
					String(localImagingFolderDraft.folderFingerprint).toUpperCase() &&
				caseItem.modelWorkbenchManifest.totalModels > 0,
		)?.modelWorkbenchManifest ??
		typedLocalImagingOrganizer?.cases.find(
			(caseItem) => caseItem.modelWorkbenchManifest.ctSurfaceModels > 0,
		)?.modelWorkbenchManifest ??
		typedLocalImagingOrganizer?.cases.find(
			(caseItem) => caseItem.modelWorkbenchManifest.totalModels > 0,
		)?.modelWorkbenchManifest ??
		null;
	const typedImagingFolderScan: ImagingFolderScanResponse | null =
		parseOptionalSchema(imagingFolderScanResponseSchema, imagingFolderScan);
	const typedDicomFolderSeriesScan: DicomFolderSeriesPreviewResponse | null =
		parseOptionalSchema(dicomFolderSeriesPreviewResponseSchema, dicomFolderSeriesScan);
	const typedDicomFolderWorkupPlan =
		parseOptionalSchema(dicomFolderWorkupPlanResponseSchema, dicomFolderWorkupPlan);
	const typedCbctWorkbenchTools: DicomMprTool[] =
		typedCbctWorkbenchSeries?.mprReadiness?.tools?.length && cbctWorkbenchTools
			? cbctWorkbenchTools
			: DEFAULT_CBCT_TOOLS;
	const typedCbctMprBlockers =
		typedCbctWorkbenchSeries?.mprReadiness?.blockers ?? [];
	const typedCbctMprWarnings =
		typedCbctWorkbenchSeries?.mprReadiness?.warnings ?? [];
	const typedCbctResourceSafetyCaps =
		typedCbctWorkbenchSeries?.mprReadiness?.resourcePolicy?.safetyCaps ?? [];
	const mprControlsReady = Boolean(
		typedCbctWorkbenchSeries?.mprReadiness?.canOpenMpr,
	);
	const mprSliceMaxIndex = Math.max(
		0,
		(typedCbctWorkbenchSeries?.fileCount ?? 1) - 1,
	);
	const mprCenterSliceIndex = Math.floor(mprSliceMaxIndex / 2);
	const typedCbctWorkbenchProjections: MprProjection[] = cbctWorkbenchProjections ?? [];
	const mprSafeSliceIndex = clampMprSliceIndex(mprSliceIndex, mprSliceMaxIndex);
	const updateDicomFirstFrameViewerState = (
		updater: (state: DicomFirstFrameViewerState) => DicomFirstFrameViewerState,
	) =>
		setDicomFirstFrameViewerState((state: DicomFirstFrameViewerState) =>
			updater(state),
		);
	const updateDicomFirstFrameViewerNumber = (
		key: "brightness" | "contrast",
		event: InputChangeEvent,
	) => {
		const value = Number(event.target.value);
		updateDicomFirstFrameViewerState((state) => ({ ...state, [key]: value }));
	};
	const typedMprProjection: MprProjection = isStringUnionValue(
		mprProjection,
		MPR_PROJECTION_VALUES,
	)
		? mprProjection
		: "axial";
	const mprAxisDirectionLabel = formatMprAxisDirectionLabel({
		canOpenMpr: mprControlsReady,
		axisDeg: mprAxisDeg,
	});
	const mprAxisAngleBadge = formatMprAxisAngleBadge(
		mprAxisDeg,
		mprControlsReady,
	);
	const mprSlabBadge = formatMprSlabBadge(mprSlabMm, mprControlsReady);
	const mprSliceBadge = formatMprSliceBadge({
		canOpenMpr: mprControlsReady,
		sliceIndex: mprSafeSliceIndex,
		maxIndex: mprSliceMaxIndex,
	});
	const mprSlabVisualWidth = `${Math.min(86, Math.max(18, 14 + mprSlabMm * 2.2))}%`;
	const mprSlicePositionPercent =
		mprSliceMaxIndex > 0
			? `${(mprSafeSliceIndex / mprSliceMaxIndex) * 100}%`
			: "50%";
	const mprCurrentSliceFraction = mprSliceFraction(
		mprSafeSliceIndex,
		mprSliceMaxIndex,
	);
	const mprSliceLabel = mprControlsReady
		? `срез ${mprSafeSliceIndex + 1} из ${mprSliceMaxIndex + 1}`
		: "срез включится после КЛКТ/КТ-серии";
	const mprAxisRangeValue = formatMprAxisRangeValue({
		canOpenMpr: mprControlsReady,
		axisDeg: mprAxisDeg,
	});
	const mprSlabRangeValue = formatMprSlabRangeValue({
		canOpenMpr: mprControlsReady,
		slabMm: mprSlabMm,
	});
	const mprSliceRangeValue = formatMprSliceRangeValue({
		canOpenMpr: mprControlsReady,
		sliceIndex: mprSafeSliceIndex,
		maxIndex: mprSliceMaxIndex,
	});
	const _mprAxisVisualizerStyle: MprAxisVisualizerStyle = {
		"--mpr-axis-deg": `${mprAxisDeg}deg`,
		"--mpr-slab-width": mprSlabVisualWidth,
		"--mpr-slice-position": mprSlicePositionPercent,
	};
	const mprActiveProjectionLabel =
		mprProjectionLabels?.[typedMprProjection] ?? typedMprProjection;
	const mprActiveProjectionOrientation =
		mprProjectionOrientationLabels[typedMprProjection] ?? "плоскость просмотра";
	const mprProjectionCompass = mprProjectionCompassLabels(typedMprProjection);
	const mprAxisGuidance = buildMprAxisGuidance({
		canOpenMpr: mprControlsReady,
		axisDeg: mprAxisDeg,
		slabMm: mprSlabMm,
		sliceFraction: mprCurrentSliceFraction,
	});
	const mprNearestClinicalPreset = findNearestMprClinicalPreset(
		{
			canOpenMpr: mprControlsReady,
			projection: typedMprProjection,
			availableProjections: typedCbctWorkbenchProjections,
			axisDeg: mprAxisDeg,
			slabMm: mprSlabMm,
			sliceFraction: mprCurrentSliceFraction,
			windowPreset: mprWindowPreset,
			crosshair: mprCrosshairEnabled,
			linkedPlanes: mprLinkedPlanesEnabled,
		},
		mprClinicalPresets,
	);
	const mprClinicalInput = {
		hasSeries: Boolean(typedCbctWorkbenchSeries),
		canOpenMpr: mprControlsReady,
		hasWorkbenchManifest: Boolean(typedDicomViewerWorkbenchManifest),
		hasWorkstationReadiness: Boolean(typedDicomWorkstationReadiness),
		protocolExact: mprNearestClinicalPreset.exact,
		protocolCanApply: mprNearestClinicalPreset.deltas.length > 0,
		protocolLabel: mprNearestClinicalPreset.label,
		projectionLabel: mprActiveProjectionLabel,
		axisLabel: mprAxisDirectionLabel,
		slabMm: mprSlabMm,
		sliceLabel: mprSliceLabel,
		windowLabel: mprWindowPresetLabels?.[mprWindowPreset] ?? mprWindowPreset,
		crosshair: mprCrosshairEnabled,
		linkedPlanes: mprLinkedPlanesEnabled,
	};
	const mprWorkbenchSummaryText = buildMprWorkbenchSummary(mprClinicalInput);
	const mprOperatorSummaryCards = buildMprOperatorSummary({
		...mprClinicalInput,
		protocolDeltas: mprNearestClinicalPreset.deltas,
	});
	const mprAxisVisualizerLabel = formatMprAxisVisualizerLabel({
		canOpenMpr: mprControlsReady,
		workbenchSummary: mprWorkbenchSummaryText,
		compassSummary: mprProjectionCompass.summary,
		guidanceSummary: mprAxisGuidance.summary,
	});
	const mprClinicalChecklist = buildMprClinicalChecklist(mprClinicalInput);
	const mprClinicalNextStep = mprClinicalNextAction(mprClinicalChecklist);
	const mprClinicalPresetButtonClass = (preset: MprClinicalPreset) =>
		[
			"mpr-clinical-preset",
			mprNearestClinicalPreset.title === preset.title ? "nearest" : "",
			mprNearestClinicalPreset.exact &&
			mprNearestClinicalPreset.title === preset.title
				? "active"
				: "",
		]
			.filter(Boolean)
			.join(" ");
	const resetMprControls = () => {
		const defaultProjection =
			typedCbctWorkbenchSeries?.mprReadiness.projections.includes("axial")
				? "axial"
				: (typedCbctWorkbenchSeries?.mprReadiness.projections[0] ?? "axial");
		setMprProjection(defaultProjection);
		setMprAxisDeg(0);
		setMprSlabMm(1);
		setMprSliceIndex(mprCenterSliceIndex);
		setMprWindowPreset("bone");
		setMprCrosshairEnabled(true);
		setMprLinkedPlanesEnabled(true);
	};
	const applyMprClinicalPreset = (preset: MprClinicalPreset) => {
		const projection = resolveMprClinicalPresetProjection(
			preset.projection,
			typedCbctWorkbenchProjections,
		);
		setMprProjection(projection);
		setMprAxisDeg(clampMprAxisDeg(preset.axisDeg));
		setMprSlabMm(clampMprSlabMm(preset.slabMm));
		setMprSliceIndex(
			mprSliceIndexFromFraction(preset.sliceFraction, mprSliceMaxIndex),
		);
		setMprWindowPreset(preset.windowPreset);
		setMprCrosshairEnabled(preset.crosshair);
		setMprLinkedPlanesEnabled(preset.linkedPlanes);
	};
	const applyCtPlanningQuickAction = (action: CtPlanningQuickAction) => {
		if (action.requiresVolume && !mprControlsReady) return;
		const projection = resolveMprClinicalPresetProjection(
			action.projection,
			typedCbctWorkbenchProjections,
		);
		setCtPlanningActiveQuickActionId?.(action.id);
		setImagingViewerActiveTool(action.tool);
		setMprProjection(projection);
		setMprAxisDeg(clampMprAxisDeg(action.axisDeg));
		setMprSlabMm(clampMprSlabMm(action.slabMm));
		setMprSliceIndex(
			mprSliceIndexFromFraction(action.sliceFraction, mprSliceMaxIndex),
		);
		setMprWindowPreset(action.windowPreset);
		setMprCrosshairEnabled(true);
		setMprLinkedPlanesEnabled(true);
	};
	const selectCtPlanningImplantFromSettings = (
		implant: CtImplantLibraryItem,
	) => {
		setCtPlanningActiveQuickActionId?.("implant_library");
		selectCtPlanningImplant(implant);
	};
	const applyNearestMprClinicalPreset = () => {
		const preset = mprClinicalPresets.find(
			(candidate) => candidate.title === mprNearestClinicalPreset.title,
		);
		if (preset) applyMprClinicalPreset(preset);
	};
	const handleMprKeyboardNavigation = (
		event: KeyboardEvent<HTMLDivElement>,
	) => {
		if (!mprControlsReady) return;
		const adjustment = resolveMprKeyboardAdjustment({
			key: event.key,
			shiftKey: event.shiftKey,
			axisDeg: mprAxisDeg,
			slabMm: mprSlabMm,
			sliceIndex: mprSafeSliceIndex,
			maxIndex: mprSliceMaxIndex,
		});
		if (!adjustment) return;
		event.preventDefault();
		if (adjustment.kind === "axis") setMprAxisDeg(adjustment.value);
		if (adjustment.kind === "slab") setMprSlabMm(adjustment.value);
		if (adjustment.kind === "slice") setMprSliceIndex(adjustment.value);
	};

	return {
		dicomArchiveAddressGuidanceId,
		localDicomFolderGuidanceId,
		dicomArchiveAddressReady,
		typedDicomFirstFramePreview,
		typedDicomFirstFrameViewerState,
		typedDefaultDicomFirstFrameViewerState,
		dicomFirstFrameSelectableCount,
		dicomFirstFrameCurrentIndex,
		dicomFirstFrameSliceMaxIndex,
		dicomFirstFrameLandmarkSlices,
		dicomFirstFrameCanSelectPrevious,
		dicomFirstFrameCanSelectNext,
		typedDicomSeriesPreviewSeries,
		typedDicomSeriesPreviewParserNotes,
		typedCbctWorkbenchSeries,
		typedDicomViewerWorkbenchManifest,
		typedDicomWorkstationReadiness,
		typedDicomRenderCachePlan,
		typedDicomViewerToolStateBundle,
		typedDicomLocalFolderDiscovery,
		typedLocalImagingOrganizer,
		typedImagingFolderScan,
		typedDicomFolderSeriesScan,
		typedDicomFolderWorkupPlan,
		typedCbctWorkbenchTools,
		typedCbctMprBlockers,
		typedCbctMprWarnings,
		typedCbctResourceSafetyCaps,
		mprControlsReady,
		mprSliceMaxIndex,
		mprCenterSliceIndex,
		typedCbctWorkbenchProjections,
		mprSafeSliceIndex,
		updateDicomFirstFrameViewerState,
		updateDicomFirstFrameViewerNumber,
		typedMprProjection,
		mprAxisDirectionLabel,
		mprAxisAngleBadge,
		mprSlabBadge,
		mprSliceBadge,
		mprSlabVisualWidth,
		mprSlicePositionPercent,
		mprCurrentSliceFraction,
		mprSliceLabel,
		mprAxisRangeValue,
		mprSlabRangeValue,
		mprSliceRangeValue,
		mprActiveProjectionLabel,
		mprActiveProjectionOrientation,
		mprProjectionCompass,
		mprAxisGuidance,
		mprNearestClinicalPreset,
		mprClinicalInput,
		mprWorkbenchSummaryText,
		mprOperatorSummaryCards,
		mprAxisVisualizerLabel,
		mprClinicalChecklist,
		mprClinicalNextStep,
		mprClinicalPresetButtonClass,
		resetMprControls,
		applyMprClinicalPreset,
		applyCtPlanningQuickAction,
		selectCtPlanningImplantFromSettings,
		applyNearestMprClinicalPreset,
		handleMprKeyboardNavigation,
		_activeDentalModelWorkbenchManifest,
		_typedImagingConnectorCards,
		_typedImagingViewerCapabilities,
		_typedCtPlanningImplantPlan,
		_typedCtPlanningActiveQuickActionId,
		_typedImagingViewerActiveTool,
		_typedIntegrationPresets,
		_typedSpeechProviders,
		_typedRecognitionPresets,
		_typedRecognitionJob,
		_typedSpeechRecordingRecovery,
		_typedImagingSourceChoices,
		_typedImagingImportPreview,
		_typedBrowserContinuityChecks,
		_typedLocalBridgeReadiness,
		_typedLocalBridgeUsePlans,
		_typedPersistenceIntegrity,
		_recognitionInputReady,
		_imagingImportInputReady,
		_patientImportInputReady,
		_localImagingFolderReady,
		_mprAxisVisualizerStyle,
	};
}
