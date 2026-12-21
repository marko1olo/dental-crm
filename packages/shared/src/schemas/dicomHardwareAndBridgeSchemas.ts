import { z } from "zod";
import {
	dicomClientRuntimeProfileSchema,
	dicomViewerKindSchema,
	dicomViewerLaunchManifestResponseSchema,
	dicomViewerPlanningTaskSchema,
	dicomViewerToolConfigSchema,
	dicomViewerToolStateAnnotationSchema,
	dicomViewerToolStateTargetSchema,
	dicomViewerViewportStateSchema,
	dicomWorkstationClientFactsSchema,
	dicomWorkstationReadinessCheckSchema,
	externalViewerPathSchema,
	imagingViewerAnnotationSchema,
	imagingViewerImplantPlanSchema,
	imagingViewerSessionStateSchema,
} from "./imagingViewerAndWorkstationSchemas.js";
import { dicomMprLoadStrategySchema, dicomMprProjectionSchema, dicomMprResourcePolicySchema, dicomMprResourceTierSchema } from "./clinicScaleAndPreviewSchemas.js";
import { dicomFolderSeriesPreviewResponseSchema, dicomSeriesPreviewGroupSchema, dicomWebConnectorCheckResponseSchema } from "./dicomPreviewAndWindowSchemas.js";
import { imagingSourceKindSchema } from "./aiAndEgiszSchemas.js";
import { httpUrlSchema } from "./documentMetaSchemas.js";

export type DicomWorkstationReadinessCheck = z.infer<
	typeof dicomWorkstationReadinessCheckSchema
>;

export const dicomGpuClassSchema = z.enum([
	"none",
	"integrated_low",
	"integrated_ok",
	"discrete_ok",
	"diagnostic",
]);

export type DicomGpuClass = z.infer<typeof dicomGpuClassSchema>;

export const dicomRenderMemoryBudgetClassSchema = z.enum([
	"minimum",
	"constrained",
	"standard",
	"workstation",
	"diagnostic",
]);

export type DicomRenderMemoryBudgetClass = z.infer<
	typeof dicomRenderMemoryBudgetClassSchema
>;

export const dicomDiagnosticPixelPolicySchema = z.enum([
	"metadata_only_no_pixels",
	"browser_preview_not_diagnostic",
	"desktop_app_or_external_review",
]);

export type DicomDiagnosticPixelPolicy = z.infer<
	typeof dicomDiagnosticPixelPolicySchema
>;

export const dicomRenderTextureStrategySchema = z.enum([
	"metadata_only",
	"stack_2d_textures",
	"single_3d_texture",
	"bricked_3d_textures",
	"external_viewer",
]);

export type DicomRenderTextureStrategy = z.infer<
	typeof dicomRenderTextureStrategySchema
>;

export const dicomRenderQualityModeSchema = z.enum([
	"metadata_only",
	"interactive_low",
	"balanced_mpr",
	"diagnostic_full",
	"external",
]);

export type DicomRenderQualityMode = z.infer<
	typeof dicomRenderQualityModeSchema
>;

export const dicomGpuRenderPlanSchema: z.ZodType<DicomGpuRenderPlan, z.ZodTypeDef, DicomGpuRenderPlanInput> = z.object({
	gpuClass: dicomGpuClassSchema,
	textureStrategy: dicomRenderTextureStrategySchema,
	qualityMode: dicomRenderQualityModeSchema,
	downsampleFactor: z.number().int().positive(),
	targetSliceBatch: z.number().int().positive(),
	maxTextureEdge: z.number().int().positive().nullable(),
	max3dTextureEdge: z.number().int().positive().nullable(),
	estimatedGpuMemoryMb: z.number().int().nonnegative(),
	memoryBudgetClass: dicomRenderMemoryBudgetClassSchema.default("standard"),
	hardwareQualityWeight: z.number().min(0).max(1).default(0.5),
	progressiveSliceWindowCap: z.number().int().positive().default(32),
	diagnosticPixelPolicy: dicomDiagnosticPixelPolicySchema.default(
		"browser_preview_not_diagnostic",
	),
	useWebWorker: z.boolean(),
	useOffscreenCanvas: z.boolean(),
	interactionBudgetMs: z.number().int().positive(),
	firstPaintStrategy: z.string(),
	warnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type DicomGpuRenderPlan = {
	gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
	textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
	qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
	downsampleFactor: number;
	targetSliceBatch: number;
	maxTextureEdge: number | null;
	max3dTextureEdge: number | null;
	estimatedGpuMemoryMb: number;
	memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
	hardwareQualityWeight: number;
	progressiveSliceWindowCap: number;
	diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
	useWebWorker: boolean;
	useOffscreenCanvas: boolean;
	interactionBudgetMs: number;
	firstPaintStrategy: string;
	warnings: string[];
	nextAction: string;
};
export type DicomGpuRenderPlanInput = {
	gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
	textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
	qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
	downsampleFactor: number;
	targetSliceBatch: number;
	maxTextureEdge: number | null;
	max3dTextureEdge: number | null;
	estimatedGpuMemoryMb: number;
	useWebWorker: boolean;
	useOffscreenCanvas: boolean;
	interactionBudgetMs: number;
	firstPaintStrategy: string;
	warnings: string[];
	nextAction: string;
	memoryBudgetClass?: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation" | undefined;
	hardwareQualityWeight?: number | undefined;
	progressiveSliceWindowCap?: number | undefined;
	diagnosticPixelPolicy?: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review" | undefined;
};

export const dicomRenderCacheTaskKindSchema = z.enum([
	"metadata_index",
	"thumbnail_first",
	"fetch_slice_range",
	"decode_slice_range",
	"upload_texture_range",
	"build_volume_texture",
	"build_texture_brick",
	"derive_mpr_plane",
	"derive_panoramic_curve",
	"persist_cache_index",
	"external_handoff",
]);

export type DicomRenderCacheTaskKind = z.infer<
	typeof dicomRenderCacheTaskKindSchema
>;

export const dicomRenderCacheTargetSchema = z.enum([
	"main_thread",
	"web_worker",
	"offscreen_canvas",
	"gpu",
	"indexeddb",
	"external_viewer",
]);

export type DicomRenderCacheTarget = z.infer<
	typeof dicomRenderCacheTargetSchema
>;

export const dicomRenderCachePrioritySchema = z.enum([
	"blocking",
	"interactive",
	"prefetch",
	"background",
	"deferred",
]);

export type DicomRenderCachePriority = z.infer<
	typeof dicomRenderCachePrioritySchema
>;

export const dicomRenderCacheTaskSchema: z.ZodType<DicomRenderCacheTask> = z.object({
	id: z.string(),
	kind: dicomRenderCacheTaskKindSchema,
	target: dicomRenderCacheTargetSchema,
	priority: dicomRenderCachePrioritySchema,
	sliceStart: z.number().int().nonnegative().nullable(),
	sliceEnd: z.number().int().nonnegative().nullable(),
	projection: dicomMprProjectionSchema.nullable(),
	estimatedMemoryMb: z.number().int().nonnegative(),
	budgetMs: z.number().int().positive(),
	blocking: z.boolean(),
	label: z.string(),
	nextAction: z.string(),
}).strict();

export type DicomRenderCacheTask = {
	nextAction: string;
	id: string;
	kind: "metadata_index" | "thumbnail_first" | "fetch_slice_range" | "decode_slice_range" | "upload_texture_range" | "build_volume_texture"
		| "build_texture_brick" | "derive_mpr_plane" | "derive_panoramic_curve" | "persist_cache_index" | "external_handoff";
	target: DicomRenderCacheTarget;
	blocking: boolean;
	priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
	sliceStart: number | null;
	sliceEnd: number | null;
	projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
	estimatedMemoryMb: number;
	budgetMs: number;
	label: string;
};

export const dicomRenderInteractionPhaseSchema: z.ZodType<DicomRenderInteractionPhase> = z.object({
	id: z.enum([
		"external_review",
		"first_visible_slice",
		"interactive_navigation",
		"idle_refine",
	]),
	label: z.string(),
	trigger: z.string(),
	targetFrameMs: z.number().int().positive(),
	downsampleFactor: z.number().int().positive(),
	maxResidentSlices: z.number().int().positive(),
	workerCount: z.number().int().nonnegative(),
	nextAction: z.string(),
}).strict();

export type DicomRenderInteractionPhase = {
	downsampleFactor: number;
	nextAction: string;
	id: "external_review" | "first_visible_slice" | "interactive_navigation" | "idle_refine";
	label: string;
	trigger: string;
	targetFrameMs: number;
	maxResidentSlices: number;
	workerCount: number;
};

export const dicomProgressiveLoadStageKindSchema = z.enum([
	"metadata_only",
	"external_handoff",
	"seed_slices",
	"interleaved_decimation",
	"active_window",
	"adjacent_window",
	"idle_refine",
]);

export type DicomProgressiveLoadStageKind = z.infer<
	typeof dicomProgressiveLoadStageKindSchema
>;

export const dicomProgressiveLoadRequestPatternSchema = z.enum([
	"none",
	"center_first",
	"interleaved",
	"active_window",
	"adjacent_window",
	"idle_full",
]);

export type DicomProgressiveLoadRequestPattern = z.infer<
	typeof dicomProgressiveLoadRequestPatternSchema
>;

export const dicomProgressiveLoadCornerstoneRequestTypeSchema = z.enum([
	"none",
	"thumbnail",
	"interaction",
	"prefetch",
	"compute",
	"external",
]);

export type DicomProgressiveLoadCornerstoneRequestType = z.infer<
	typeof dicomProgressiveLoadCornerstoneRequestTypeSchema
>;

export const dicomProgressiveLoadStageSchema: z.ZodType<DicomProgressiveLoadStage> = z.object({
	id: z.string(),
	kind: dicomProgressiveLoadStageKindSchema,
	label: z.string(),
	priority: dicomRenderCachePrioritySchema,
	target: dicomRenderCacheTargetSchema,
	requestPattern: dicomProgressiveLoadRequestPatternSchema,
	cornerstoneRequestType: dicomProgressiveLoadCornerstoneRequestTypeSchema,
	cancelGroupId: z.string().nullable(),
	requiresStageIds: z.array(z.string()),
	sliceStart: z.number().int().nonnegative().nullable(),
	sliceEnd: z.number().int().nonnegative().nullable(),
	sliceOrder: z.array(z.number().int().nonnegative()).max(256),
	decimationFactor: z.number().int().positive(),
	offset: z.number().int().nonnegative(),
	maxResidentSlices: z.number().int().positive(),
	budgetMs: z.number().int().positive(),
	blocking: z.boolean(),
	nextAction: z.string(),
}).strict();

export type DicomProgressiveLoadStage = {
	nextAction: string;
	id: string;
	kind: "metadata_only" | "external_handoff" | "idle_refine" | "seed_slices" | "interleaved_decimation" | "active_window" | "adjacent_window";
	target: DicomRenderCacheTarget;
	blocking: boolean;
	priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
	sliceStart: number | null;
	sliceEnd: number | null;
	budgetMs: number;
	label: string;
	maxResidentSlices: number;
	requestPattern: "none" | "active_window" | "adjacent_window" | "center_first" | "interleaved" | "idle_full";
	cornerstoneRequestType: "none" | "external" | "prefetch" | "thumbnail" | "interaction" | "compute";
	cancelGroupId: string | null;
	requiresStageIds: string[];
	sliceOrder: number[];
	decimationFactor: number;
	offset: number;
};

export const dicomRenderCachePlanRequestSchema: z.ZodType<DicomRenderCachePlanRequest, z.ZodTypeDef, DicomRenderCachePlanRequestInput> = z.object({
	series: dicomSeriesPreviewGroupSchema,
	renderPlan: dicomGpuRenderPlanSchema,
	viewerState: imagingViewerSessionStateSchema.nullable().optional(),
}).strict();

export type DicomRenderCachePlanRequest = {
	series: {
		warnings: string[];
		status: "ready" | "warning" | "blocked";
		id: string;
		kind: "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | "other" | null;
		patientId: string | null;
		patientName: string | null;
		modality: string | null;
		studyInstanceUid: string | null;
		seriesInstanceUid: string | null;
		studyDescription: string | null;
		seriesDescription: string | null;
		capturedAt: string | null;
		fileCount: number;
		imageRows: number | null;
		imageColumns: number | null;
		bitsAllocated: number | null;
		samplesPerPixel: number | null;
		estimatedPixelBytes: number | null;
		firstFilePath: string | null;
		sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
		sourceName: string;
		recommendedViewer: "none" | "two_d_stack" | "cbct_mpr" | "external_dicom";
		mprReadiness: {
			warnings: string[];
			nextAction: string;
			volumeCandidate: boolean;
			canOpenMpr: boolean;
			canBuildPanoramic: boolean;
			recommendedLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
			minSliceCount: number;
			projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
			tools: ("mpr_3up" | "window_level" | "pan" | "zoom" | "slice_scroll" | "crosshair" | "rotate_axes" | "oblique_planes" | "panoramic_curve"
				| "measurement" | "measure_distance" | "measure_angle" | "area_roi" | "volume_roi" | "implant_axis" | "implant_library" | "nerve_canal"
				| "bone_density_probe" | "surgical_guide" | "reset" | "export_snapshot" | "external_open")[];
			resourcePolicy: {
				nextAction: string;
				estimatedMemoryMb: number;
				requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
				maxClientSlices: number;
				thumbnailFirst: boolean;
				downsampleRecommended: boolean;
				cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
				safetyCaps: string[];
			};
			blockers: string[];
		};
	};
	renderPlan: {
		gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
		textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
		qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
		downsampleFactor: number;
		targetSliceBatch: number;
		maxTextureEdge: number | null;
		max3dTextureEdge: number | null;
		estimatedGpuMemoryMb: number;
		memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
		hardwareQualityWeight: number;
		progressiveSliceWindowCap: number;
		diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
		useWebWorker: boolean;
		useOffscreenCanvas: boolean;
		interactionBudgetMs: number;
		firstPaintStrategy: string;
		warnings: string[];
		nextAction: string;
	};
	viewerState?: {
		projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
		zoom: number;
		crosshair: boolean;
		mode: "photo" | "two_d" | "stack" | "mpr";
		activeTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis"
			| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area"
			| "measure_volume" | "note";
		activeQuickActionId: string | null;
		windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
		windowCenter: number | null;
		windowWidth: number | null;
		brightness: number;
		contrast: number;
		inverted: boolean;
		rotationDeg: number;
		flipHorizontal: boolean;
		panX: number;
		panY: number;
		sliceIndex: number | null;
		axisDeg: number;
		slabMm: number;
		linkedPlanes: boolean;
		implantPlan: {
			itemId: string;
			system: string;
			line: string;
			diameterMm: number;
			lengthMm: number;
			platform: string;
			indication: string;
			selectedAt: string | null;
		} | null;
	} | null | undefined;
};
export type DicomRenderCachePlanRequestInput = {
	series: {
		warnings: string[];
		status: "ready" | "warning" | "blocked";
		id: string;
		kind: "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | "other" | null;
		patientId: string | null;
		patientName: string | null;
		modality: string | null;
		studyInstanceUid: string | null;
		seriesInstanceUid: string | null;
		studyDescription: string | null;
		seriesDescription: string | null;
		capturedAt: string | null;
		fileCount: number;
		imageRows: number | null;
		imageColumns: number | null;
		bitsAllocated: number | null;
		samplesPerPixel: number | null;
		estimatedPixelBytes: number | null;
		firstFilePath: string | null;
		sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
		sourceName: string;
		recommendedViewer: "none" | "two_d_stack" | "cbct_mpr" | "external_dicom";
		mprReadiness: {
			warnings: string[];
			nextAction: string;
			volumeCandidate: boolean;
			canOpenMpr: boolean;
			canBuildPanoramic: boolean;
			recommendedLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
			minSliceCount: number;
			projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
			tools: ("mpr_3up" | "window_level" | "pan" | "zoom" | "slice_scroll" | "crosshair" | "rotate_axes" | "oblique_planes" | "panoramic_curve"
				| "measurement" | "measure_distance" | "measure_angle" | "area_roi" | "volume_roi" | "implant_axis" | "implant_library" | "nerve_canal"
				| "bone_density_probe" | "surgical_guide" | "reset" | "export_snapshot" | "external_open")[];
			resourcePolicy: {
				nextAction: string;
				estimatedMemoryMb: number;
				requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
				maxClientSlices: number;
				thumbnailFirst: boolean;
				downsampleRecommended: boolean;
				cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
				safetyCaps: string[];
			};
			blockers: string[];
		};
	};
	renderPlan: {
		gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
		textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
		qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
		downsampleFactor: number;
		targetSliceBatch: number;
		maxTextureEdge: number | null;
		max3dTextureEdge: number | null;
		estimatedGpuMemoryMb: number;
		useWebWorker: boolean;
		useOffscreenCanvas: boolean;
		interactionBudgetMs: number;
		firstPaintStrategy: string;
		warnings: string[];
		nextAction: string;
		memoryBudgetClass?: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation" | undefined;
		hardwareQualityWeight?: number | undefined;
		progressiveSliceWindowCap?: number | undefined;
		diagnosticPixelPolicy?: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review" | undefined;
	};
	viewerState?: {
		projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
		zoom: number;
		crosshair: boolean;
		mode: "photo" | "two_d" | "stack" | "mpr";
		activeTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis"
			| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area"
			| "measure_volume" | "note";
		windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
		windowCenter: number | null;
		windowWidth: number | null;
		brightness: number;
		contrast: number;
		inverted: boolean;
		rotationDeg: number;
		flipHorizontal: boolean;
		panX: number;
		panY: number;
		axisDeg: number;
		slabMm: number;
		linkedPlanes: boolean;
		activeQuickActionId?: string | null | undefined;
		sliceIndex?: number | null | undefined;
		implantPlan?: {
			itemId: string;
			system: string;
			line: string;
			diameterMm: number;
			lengthMm: number;
			platform: string;
			indication: string;
			selectedAt?: string | null | undefined;
		} | null | undefined;
	} | null | undefined;
};

export const dicomRenderCachePlanResponseSchema: z.ZodType<DicomRenderCachePlanResponse> = z.object({
	version: z.literal("dental-crm-dicom-render-cache-v1"),
	generatedAt: z.string(),
	textureStrategy: dicomRenderTextureStrategySchema,
	qualityMode: dicomRenderQualityModeSchema,
	memoryBudgetClass: dicomRenderMemoryBudgetClassSchema,
	hardwareQualityWeight: z.number().min(0).max(1),
	progressiveSliceWindowCap: z.number().int().positive(),
	diagnosticPixelPolicy: dicomDiagnosticPixelPolicySchema,
	activeSliceIndex: z.number().int().nonnegative(),
	centerSliceIndex: z.number().int().nonnegative(),
	firstWindowStart: z.number().int().nonnegative(),
	firstWindowEnd: z.number().int().nonnegative(),
	visibleSliceBudget: z.number().int().positive(),
	maxResidentSlices: z.number().int().positive(),
	totalBatches: z.number().int().positive(),
	decodeConcurrency: z.number().int().positive(),
	uploadConcurrency: z.number().int().positive(),
	workerCount: z.number().int().nonnegative(),
	gpuMemoryBudgetMb: z.number().int().nonnegative(),
	cpuMemoryBudgetMb: z.number().int().nonnegative(),
	shouldPersistToIndexedDb: z.boolean(),
	firstPaintBudgetMs: z.number().int().positive(),
	interactionBudgetMs: z.number().int().positive(),
	interactionPhases: z.array(dicomRenderInteractionPhaseSchema),
	progressiveStages: z.array(dicomProgressiveLoadStageSchema),
	tasks: z.array(dicomRenderCacheTaskSchema),
	warnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type DicomRenderCachePlanResponse = {
	textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
	qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
	memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
	hardwareQualityWeight: number;
	progressiveSliceWindowCap: number;
	diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
	interactionBudgetMs: number;
	warnings: string[];
	nextAction: string;
	maxResidentSlices: number;
	workerCount: number;
	version: "dental-crm-dicom-render-cache-v1";
	generatedAt: string;
	activeSliceIndex: number;
	centerSliceIndex: number;
	firstWindowStart: number;
	firstWindowEnd: number;
	visibleSliceBudget: number;
	totalBatches: number;
	decodeConcurrency: number;
	uploadConcurrency: number;
	gpuMemoryBudgetMb: number;
	cpuMemoryBudgetMb: number;
	shouldPersistToIndexedDb: boolean;
	firstPaintBudgetMs: number;
	interactionPhases: {
		downsampleFactor: number;
		nextAction: string;
		id: "external_review" | "first_visible_slice" | "interactive_navigation" | "idle_refine";
		label: string;
		trigger: string;
		targetFrameMs: number;
		maxResidentSlices: number;
		workerCount: number;
	}[];
	progressiveStages: {
		nextAction: string;
		id: string;
		kind: "metadata_only" | "external_handoff" | "idle_refine" | "seed_slices" | "interleaved_decimation" | "active_window" | "adjacent_window";
		target: DicomRenderCacheTarget;
		blocking: boolean;
		priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
		sliceStart: number | null;
		sliceEnd: number | null;
		budgetMs: number;
		label: string;
		maxResidentSlices: number;
		requestPattern: "none" | "active_window" | "adjacent_window" | "center_first" | "interleaved" | "idle_full";
		cornerstoneRequestType: "none" | "external" | "prefetch" | "thumbnail" | "interaction" | "compute";
		cancelGroupId: string | null;
		requiresStageIds: string[];
		sliceOrder: number[];
		decimationFactor: number;
		offset: number;
	}[];
	tasks: {
		nextAction: string;
		id: string;
		kind: "metadata_index" | "thumbnail_first" | "fetch_slice_range" | "decode_slice_range" | "upload_texture_range" | "build_volume_texture"
			| "build_texture_brick" | "derive_mpr_plane" | "derive_panoramic_curve" | "persist_cache_index" | "external_handoff";
		target: DicomRenderCacheTarget;
		blocking: boolean;
		priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
		sliceStart: number | null;
		sliceEnd: number | null;
		projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
		estimatedMemoryMb: number;
		budgetMs: number;
		label: string;
	}[];
};

export const dicomViewerToolStateBundleRequestSchema: z.ZodType<DicomViewerToolStateBundleRequest, z.ZodTypeDef, DicomViewerToolStateBundleRequestInput> = z.object({
	target: dicomViewerToolStateTargetSchema.default("generic_json"),
	viewerKind: dicomViewerKindSchema.default("ohif"),
	series: dicomSeriesPreviewGroupSchema,
	viewerState: imagingViewerSessionStateSchema.nullable().optional(),
	annotations: z.array(imagingViewerAnnotationSchema).max(200).default([]),
	renderPlan: dicomGpuRenderPlanSchema.nullable().optional(),
}).strict();

export type DicomViewerToolStateBundleRequest = {
	target: "external_viewer" | "cornerstone3d" | "ohif" | "generic_json";
	series: {
		warnings: string[];
		status: "ready" | "warning" | "blocked";
		id: string;
		kind: "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | "other" | null;
		patientId: string | null;
		patientName: string | null;
		modality: string | null;
		studyInstanceUid: string | null;
		seriesInstanceUid: string | null;
		studyDescription: string | null;
		seriesDescription: string | null;
		capturedAt: string | null;
		fileCount: number;
		imageRows: number | null;
		imageColumns: number | null;
		bitsAllocated: number | null;
		samplesPerPixel: number | null;
		estimatedPixelBytes: number | null;
		firstFilePath: string | null;
		sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
		sourceName: string;
		recommendedViewer: "none" | "two_d_stack" | "cbct_mpr" | "external_dicom";
		mprReadiness: {
			warnings: string[];
			nextAction: string;
			volumeCandidate: boolean;
			canOpenMpr: boolean;
			canBuildPanoramic: boolean;
			recommendedLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
			minSliceCount: number;
			projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
			tools: ("mpr_3up" | "window_level" | "pan" | "zoom" | "slice_scroll" | "crosshair" | "rotate_axes" | "oblique_planes" | "panoramic_curve"
				| "measurement" | "measure_distance" | "measure_angle" | "area_roi" | "volume_roi" | "implant_axis" | "implant_library" | "nerve_canal"
				| "bone_density_probe" | "surgical_guide" | "reset" | "export_snapshot" | "external_open")[];
			resourcePolicy: {
				nextAction: string;
				estimatedMemoryMb: number;
				requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
				maxClientSlices: number;
				thumbnailFirst: boolean;
				downsampleRecommended: boolean;
				cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
				safetyCaps: string[];
			};
			blockers: string[];
		};
	};
	viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
	annotations: {
		type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
		id: string;
		label: string;
		note: string | null;
		toothCode: string | null;
		points: {
			x: number;
			y: number;
			z?: number | null | undefined;
			plane?: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null | undefined;
		}[];
		measurementValue: number | null;
		unit: string | null;
		createdByUserId: string | null;
		createdAt: string;
		updatedAt: string;
		semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
	}[];
	renderPlan?: {
		gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
		textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
		qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
		downsampleFactor: number;
		targetSliceBatch: number;
		maxTextureEdge: number | null;
		max3dTextureEdge: number | null;
		estimatedGpuMemoryMb: number;
		memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
		hardwareQualityWeight: number;
		progressiveSliceWindowCap: number;
		diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
		useWebWorker: boolean;
		useOffscreenCanvas: boolean;
		interactionBudgetMs: number;
		firstPaintStrategy: string;
		warnings: string[];
		nextAction: string;
	} | null | undefined;
	viewerState?: {
		projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
		zoom: number;
		crosshair: boolean;
		mode: "photo" | "two_d" | "stack" | "mpr";
		activeTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis"
			| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area"
			| "measure_volume" | "note";
		activeQuickActionId: string | null;
		windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
		windowCenter: number | null;
		windowWidth: number | null;
		brightness: number;
		contrast: number;
		inverted: boolean;
		rotationDeg: number;
		flipHorizontal: boolean;
		panX: number;
		panY: number;
		sliceIndex: number | null;
		axisDeg: number;
		slabMm: number;
		linkedPlanes: boolean;
		implantPlan: {
			itemId: string;
			system: string;
			line: string;
			diameterMm: number;
			lengthMm: number;
			platform: string;
			indication: string;
			selectedAt: string | null;
		} | null;
	} | null | undefined;
};
export type DicomViewerToolStateBundleRequestInput = {
	series: {
		warnings: string[];
		status: "ready" | "warning" | "blocked";
		id: string;
		kind: "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | "other" | null;
		patientId: string | null;
		patientName: string | null;
		modality: string | null;
		studyInstanceUid: string | null;
		seriesInstanceUid: string | null;
		studyDescription: string | null;
		seriesDescription: string | null;
		capturedAt: string | null;
		fileCount: number;
		imageRows: number | null;
		imageColumns: number | null;
		bitsAllocated: number | null;
		samplesPerPixel: number | null;
		estimatedPixelBytes: number | null;
		firstFilePath: string | null;
		sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
		sourceName: string;
		recommendedViewer: "none" | "two_d_stack" | "cbct_mpr" | "external_dicom";
		mprReadiness: {
			warnings: string[];
			nextAction: string;
			volumeCandidate: boolean;
			canOpenMpr: boolean;
			canBuildPanoramic: boolean;
			recommendedLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
			minSliceCount: number;
			projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
			tools: ("mpr_3up" | "window_level" | "pan" | "zoom" | "slice_scroll" | "crosshair" | "rotate_axes" | "oblique_planes" | "panoramic_curve"
				| "measurement" | "measure_distance" | "measure_angle" | "area_roi" | "volume_roi" | "implant_axis" | "implant_library" | "nerve_canal"
				| "bone_density_probe" | "surgical_guide" | "reset" | "export_snapshot" | "external_open")[];
			resourcePolicy: {
				nextAction: string;
				estimatedMemoryMb: number;
				requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
				maxClientSlices: number;
				thumbnailFirst: boolean;
				downsampleRecommended: boolean;
				cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
				safetyCaps: string[];
			};
			blockers: string[];
		};
	};
	target?: "external_viewer" | "cornerstone3d" | "ohif" | "generic_json" | undefined;
	renderPlan?: {
		gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
		textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
		qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
		downsampleFactor: number;
		targetSliceBatch: number;
		maxTextureEdge: number | null;
		max3dTextureEdge: number | null;
		estimatedGpuMemoryMb: number;
		useWebWorker: boolean;
		useOffscreenCanvas: boolean;
		interactionBudgetMs: number;
		firstPaintStrategy: string;
		warnings: string[];
		nextAction: string;
		memoryBudgetClass?: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation" | undefined;
		hardwareQualityWeight?: number | undefined;
		progressiveSliceWindowCap?: number | undefined;
		diagnosticPixelPolicy?: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review" | undefined;
	} | null | undefined;
	viewerState?: {
		projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
		zoom: number;
		crosshair: boolean;
		mode: "photo" | "two_d" | "stack" | "mpr";
		activeTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis"
			| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area"
			| "measure_volume" | "note";
		windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
		windowCenter: number | null;
		windowWidth: number | null;
		brightness: number;
		contrast: number;
		inverted: boolean;
		rotationDeg: number;
		flipHorizontal: boolean;
		panX: number;
		panY: number;
		axisDeg: number;
		slabMm: number;
		linkedPlanes: boolean;
		activeQuickActionId?: string | null | undefined;
		sliceIndex?: number | null | undefined;
		implantPlan?: {
			itemId: string;
			system: string;
			line: string;
			diameterMm: number;
			lengthMm: number;
			platform: string;
			indication: string;
			selectedAt?: string | null | undefined;
		} | null | undefined;
	} | null | undefined;
	viewerKind?: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url" | undefined;
	annotations?: {
		type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
		id: string;
		label: string;
		note: string | null;
		toothCode: string | null;
		points: {
			x: number;
			y: number;
			z?: number | null | undefined;
			plane?: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null | undefined;
		}[];
		measurementValue: number | null;
		unit: string | null;
		createdByUserId: string | null;
		createdAt: string;
		updatedAt: string;
		semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
	}[] | undefined;
};

export const dicomViewerToolStateBundleResponseSchema: z.ZodType<DicomViewerToolStateBundleResponse, z.ZodTypeDef, DicomViewerToolStateBundleResponseInput> = z.object({
	version: z.literal("dental-crm-dicom-tool-state-v1"),
	target: dicomViewerToolStateTargetSchema,
	viewerKind: dicomViewerKindSchema,
	generatedAt: z.string(),
	seriesRef: z.object({
		studyInstanceUid: z.string().nullable(),
		seriesInstanceUid: z.string().nullable(),
		sourceKind: imagingSourceKindSchema,
		sourceName: z.string(),
		cornerstoneVolumeId: z.string().nullable(),
		firstFilePath: z.string().nullable(),
	}),
	adapterHints: z.object({
		cornerstone3d: z.object({
			toolGroupId: z.string(),
			renderingEngineId: z.string(),
			volumeId: z.string().nullable(),
			viewportIds: z.array(z.string()),
		}),
		ohif: z.object({
			measurementSourceName: z.string(),
			displaySetInstanceUid: z.string().nullable(),
			hangingProtocolStage: z.string(),
		}),
	}),
	viewports: z.array(dicomViewerViewportStateSchema),
	tools: z.array(dicomViewerToolConfigSchema),
	annotations: z.array(dicomViewerToolStateAnnotationSchema),
	planningTasks: z.array(dicomViewerPlanningTaskSchema),
	activeQuickActionId: z.string().min(1).max(120).nullable().default(null),
	implantPlan: imagingViewerImplantPlanSchema.nullable().default(null),
	resourcePolicy: dicomMprResourcePolicySchema,
	renderPlan: dicomGpuRenderPlanSchema.nullable(),
	exportHints: z.array(z.string()),
	warnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type DicomViewerToolStateBundleResponse = {
	warnings: string[];
	nextAction: string;
	target: "external_viewer" | "cornerstone3d" | "ohif" | "generic_json";
	tools: {
		mode: "active" | "passive" | "enabled" | "disabled";
		crmTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis" | "implant_library"
			| "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area" | "measure_volume" | "note";
		targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
			| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
		shortcut: string | null;
		reason: string;
	}[];
	resourcePolicy: {
		nextAction: string;
		estimatedMemoryMb: number;
		requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
		loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
		maxClientSlices: number;
		thumbnailFirst: boolean;
		downsampleRecommended: boolean;
		cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
		safetyCaps: string[];
	};
	renderPlan: {
		gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
		textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
		qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
		downsampleFactor: number;
		targetSliceBatch: number;
		maxTextureEdge: number | null;
		max3dTextureEdge: number | null;
		estimatedGpuMemoryMb: number;
		memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
		hardwareQualityWeight: number;
		progressiveSliceWindowCap: number;
		diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
		useWebWorker: boolean;
		useOffscreenCanvas: boolean;
		interactionBudgetMs: number;
		firstPaintStrategy: string;
		warnings: string[];
		nextAction: string;
	} | null;
	activeQuickActionId: string | null;
	implantPlan: {
		itemId: string;
		system: string;
		line: string;
		diameterMm: number;
		lengthMm: number;
		platform: string;
		indication: string;
		selectedAt: string | null;
	} | null;
	version: "dental-crm-dicom-tool-state-v1";
	generatedAt: string;
	viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
	annotations: {
		warnings: string[];
		type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
		id: string;
		label: string;
		measurement: {
			value: number | null;
			unit: string | null;
		};
		note: string | null;
		toothCode: string | null;
		points: {
			plane: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
			world: [number, number, number];
			canvas: [number, number] | null;
			sourceIndex: number;
		}[];
		viewportId: string;
		referencedImageId: string | null;
		targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
			| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
		sourceAnnotationId: string;
		frameOfReferenceUid: string | null;
		locked: boolean;
		needsReview: boolean;
		semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
	}[];
	seriesRef: {
		studyInstanceUid: string | null;
		seriesInstanceUid: string | null;
		firstFilePath: string | null;
		sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
		sourceName: string;
		cornerstoneVolumeId: string | null;
	};
	adapterHints: {
		cornerstone3d: {
			toolGroupId: string;
			renderingEngineId: string;
			volumeId: string | null;
			viewportIds: string[];
		};
		ohif: {
			measurementSourceName: string;
			displaySetInstanceUid: string | null;
			hangingProtocolStage: string;
		};
	};
	viewports: {
		projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
		zoom: number;
		crosshair: boolean;
		windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
		windowCenter: number | null;
		windowWidth: number | null;
		rotationDeg: number;
		sliceIndex: number | null;
		axisDeg: number;
		slabMm: number;
		linkedPlanes: boolean;
		volumeId: string | null;
		viewportId: string;
		viewportType: "stack" | "volume" | "derived";
		referencedImageId: string | null;
	}[];
	planningTasks: {
		warnings: string[];
		status: "ready" | "blocked" | "active";
		id: string;
		kind: "panoramic_reconstruction" | "area_roi" | "volume_roi" | "implant_axis" | "implant_library" | "nerve_canal" | "bone_density_probe"
			| "surgical_guide" | "cross_section_curve" | "distance_measurement" | "angle_measurement";
		projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
		windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
		axisDeg: number;
		slabMm: number;
		implantPlan: {
			itemId: string;
			system: string;
			line: string;
			diameterMm: number;
			lengthMm: number;
			platform: string;
			indication: string;
			selectedAt: string | null;
		} | null;
		targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
			| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
		reason: string;
		title: string;
		requiresVolume: boolean;
		outputUnit: string | null;
	}[];
	exportHints: string[];
};
export type DicomViewerToolStateBundleResponseInput = {
	warnings: string[];
	nextAction: string;
	target: "external_viewer" | "cornerstone3d" | "ohif" | "generic_json";
	tools: {
		mode: "active" | "passive" | "enabled" | "disabled";
		crmTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis" | "implant_library"
			| "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area" | "measure_volume" | "note";
		targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
			| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
		shortcut: string | null;
		reason: string;
	}[];
	resourcePolicy: {
		nextAction: string;
		estimatedMemoryMb: number;
		requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
		loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
		maxClientSlices: number;
		thumbnailFirst: boolean;
		downsampleRecommended: boolean;
		cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
		safetyCaps: string[];
	};
	renderPlan: {
		gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
		textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
		qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
		downsampleFactor: number;
		targetSliceBatch: number;
		maxTextureEdge: number | null;
		max3dTextureEdge: number | null;
		estimatedGpuMemoryMb: number;
		useWebWorker: boolean;
		useOffscreenCanvas: boolean;
		interactionBudgetMs: number;
		firstPaintStrategy: string;
		warnings: string[];
		nextAction: string;
		memoryBudgetClass?: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation" | undefined;
		hardwareQualityWeight?: number | undefined;
		progressiveSliceWindowCap?: number | undefined;
		diagnosticPixelPolicy?: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review" | undefined;
	} | null;
	version: "dental-crm-dicom-tool-state-v1";
	generatedAt: string;
	viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
	annotations: {
		warnings: string[];
		type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
		id: string;
		label: string;
		measurement: {
			value: number | null;
			unit: string | null;
		};
		note: string | null;
		toothCode: string | null;
		points: {
			plane: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
			world: [number, number, number];
			canvas: [number, number] | null;
			sourceIndex: number;
		}[];
		viewportId: string;
		referencedImageId: string | null;
		targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
			| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
		sourceAnnotationId: string;
		frameOfReferenceUid: string | null;
		locked: boolean;
		needsReview: boolean;
		semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
	}[];
	seriesRef: {
		studyInstanceUid: string | null;
		seriesInstanceUid: string | null;
		firstFilePath: string | null;
		sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
		sourceName: string;
		cornerstoneVolumeId: string | null;
	};
	adapterHints: {
		cornerstone3d: {
			toolGroupId: string;
			renderingEngineId: string;
			volumeId: string | null;
			viewportIds: string[];
		};
		ohif: {
			measurementSourceName: string;
			displaySetInstanceUid: string | null;
			hangingProtocolStage: string;
		};
	};
	viewports: {
		projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
		zoom: number;
		crosshair: boolean;
		windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
		windowCenter: number | null;
		windowWidth: number | null;
		rotationDeg: number;
		axisDeg: number;
		slabMm: number;
		linkedPlanes: boolean;
		volumeId: string | null;
		viewportId: string;
		viewportType: "stack" | "volume" | "derived";
		referencedImageId: string | null;
		sliceIndex?: number | null | undefined;
	}[];
	planningTasks: {
		warnings: string[];
		status: "ready" | "blocked" | "active";
		id: string;
		kind: "panoramic_reconstruction" | "area_roi" | "volume_roi" | "implant_axis" | "implant_library" | "nerve_canal" | "bone_density_probe"
			| "surgical_guide" | "cross_section_curve" | "distance_measurement" | "angle_measurement";
		projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
		windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
		axisDeg: number;
		slabMm: number;
		targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
			| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
		reason: string;
		title: string;
		requiresVolume: boolean;
		outputUnit: string | null;
		implantPlan?: {
			itemId: string;
			system: string;
			line: string;
			diameterMm: number;
			lengthMm: number;
			platform: string;
			indication: string;
			selectedAt?: string | null | undefined;
		} | null | undefined;
	}[];
	exportHints: string[];
	activeQuickActionId?: string | null | undefined;
	implantPlan?: {
		itemId: string;
		system: string;
		line: string;
		diameterMm: number;
		lengthMm: number;
		platform: string;
		indication: string;
		selectedAt?: string | null | undefined;
	} | null | undefined;
};

export const dicomWorkstationReadinessRequestSchema: z.ZodType<DicomWorkstationReadinessRequest> = z.object({
	series: dicomSeriesPreviewGroupSchema,
	client: dicomWorkstationClientFactsSchema,
	connector: dicomWebConnectorCheckResponseSchema.nullable().optional(),
}).strict();

export type DicomWorkstationReadinessRequest = {
	series: {
		warnings: string[];
		status: "ready" | "warning" | "blocked";
		id: string;
		kind: "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | "other" | null;
		patientId: string | null;
		patientName: string | null;
		modality: string | null;
		studyInstanceUid: string | null;
		seriesInstanceUid: string | null;
		studyDescription: string | null;
		seriesDescription: string | null;
		capturedAt: string | null;
		fileCount: number;
		imageRows: number | null;
		imageColumns: number | null;
		bitsAllocated: number | null;
		samplesPerPixel: number | null;
		estimatedPixelBytes: number | null;
		firstFilePath: string | null;
		sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
		sourceName: string;
		recommendedViewer: "none" | "two_d_stack" | "cbct_mpr" | "external_dicom";
		mprReadiness: {
			warnings: string[];
			nextAction: string;
			volumeCandidate: boolean;
			canOpenMpr: boolean;
			canBuildPanoramic: boolean;
			recommendedLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
			minSliceCount: number;
			projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
			tools: ("mpr_3up" | "window_level" | "pan" | "zoom" | "slice_scroll" | "crosshair" | "rotate_axes" | "oblique_planes" | "panoramic_curve"
				| "measurement" | "measure_distance" | "measure_angle" | "area_roi" | "volume_roi" | "implant_axis" | "implant_library" | "nerve_canal"
				| "bone_density_probe" | "surgical_guide" | "reset" | "export_snapshot" | "external_open")[];
			resourcePolicy: {
				nextAction: string;
				estimatedMemoryMb: number;
				requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
				maxClientSlices: number;
				thumbnailFirst: boolean;
				downsampleRecommended: boolean;
				cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
				safetyCaps: string[];
			};
			blockers: string[];
		};
	};
	client: {
		deviceMemoryGb: number | null;
		hardwareConcurrency: number | null;
		webgl2Supported: boolean;
		indexedDbSupported: boolean;
		storageQuotaMb: number | null;
		storageUsageMb: number | null;
		online: boolean;
		platform?: string | null | undefined;
		webglVendor?: string | null | undefined;
		webglRenderer?: string | null | undefined;
		maxTextureSize?: number | null | undefined;
		max3dTextureSize?: number | null | undefined;
		maxRenderbufferSize?: number | null | undefined;
		devicePixelRatio?: number | null | undefined;
		offscreenCanvasSupported?: boolean | undefined;
		webWorkerSupported?: boolean | undefined;
		runtimeSurfaceHint?: "unknown" | "mobile_web" | "tablet_web" | "desktop_web" | "desktop_app" | undefined;
		desktopShellBridgeSupported?: boolean | undefined;
		directoryPickerSupported?: boolean | undefined;
		directoryHandlePersistence?: "unsupported" | "session_only" | "persisted_handle" | undefined;
		userAgent?: string | null | undefined;
		hardwareTier?: "potato" | "low" | "balanced" | "ultra" | undefined;
		hardwareScore?: number | undefined;
		gpuType?: "unknown" | "discrete" | "integrated" | "apple_silicon" | "software" | undefined;
	};
	connector?: {
		warnings: string[];
		status: "ready" | "auth_required" | "unreachable" | "misconfigured";
		nextAction: string;
		endpointOrigin: string;
		qidoUrl: string;
		wadoBaseUrl: string;
		stowBaseUrl: string;
		configuredAuthMode: "none" | "bearer" | "basic" | "reverse_proxy";
		canSearch: boolean;
		canRetrieve: boolean;
		storeConfigured: boolean;
		qidoHttpStatus: number | null;
		latencyMs: number;
	} | null | undefined;
};

export const dicomWorkstationReadinessResponseSchema: z.ZodType<DicomWorkstationReadinessResponse, z.ZodTypeDef, DicomWorkstationReadinessResponseInput> = z.object({
	detectedTier: dicomMprResourceTierSchema,
	requiredTier: dicomMprResourceTierSchema,
	effectiveLoadStrategy: dicomMprLoadStrategySchema,
	runtimeProfile: dicomClientRuntimeProfileSchema,
	readinessScore: z.number().int().min(0).max(100),
	canOpenInBrowser: z.boolean(),
	shouldUseExternalViewer: z.boolean(),
	renderPlan: dicomGpuRenderPlanSchema,
	checks: z.array(dicomWorkstationReadinessCheckSchema),
	warnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type DicomWorkstationReadinessResponse = {
	warnings: string[];
	nextAction: string;
	requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
	renderPlan: {
		gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
		textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
		qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
		downsampleFactor: number;
		targetSliceBatch: number;
		maxTextureEdge: number | null;
		max3dTextureEdge: number | null;
		estimatedGpuMemoryMb: number;
		memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
		hardwareQualityWeight: number;
		progressiveSliceWindowCap: number;
		diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
		useWebWorker: boolean;
		useOffscreenCanvas: boolean;
		interactionBudgetMs: number;
		firstPaintStrategy: string;
		warnings: string[];
		nextAction: string;
	};
	detectedTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
	effectiveLoadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
	runtimeProfile: {
		warnings: string[];
		nextAction: string;
		label: string;
		surface: "unknown" | "mobile_web" | "tablet_web" | "desktop_web" | "desktop_app";
		networkMode: "online" | "offline_local" | "offline_remote_blocked";
		executionLane: "metadata_only" | "external_or_local_viewer" | "browser_preview" | "browser_mpr" | "desktop_app_mpr";
		mobileConstrained: boolean;
		desktopAppPreferred: boolean;
		canUseLocalFiles: boolean;
		canUseRemoteArchive: boolean;
		canUseBrowserMpr: boolean;
	};
	readinessScore: number;
	canOpenInBrowser: boolean;
	shouldUseExternalViewer: boolean;
	checks: {
		status: "pass" | "warn" | "fail";
		nextAction: string;
		id: string;
		label: string;
		detail: string;
	}[];
};
export type DicomWorkstationReadinessResponseInput = {
	warnings: string[];
	nextAction: string;
	requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
	renderPlan: {
		gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
		textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
		qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
		downsampleFactor: number;
		targetSliceBatch: number;
		maxTextureEdge: number | null;
		max3dTextureEdge: number | null;
		estimatedGpuMemoryMb: number;
		useWebWorker: boolean;
		useOffscreenCanvas: boolean;
		interactionBudgetMs: number;
		firstPaintStrategy: string;
		warnings: string[];
		nextAction: string;
		memoryBudgetClass?: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation" | undefined;
		hardwareQualityWeight?: number | undefined;
		progressiveSliceWindowCap?: number | undefined;
		diagnosticPixelPolicy?: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review" | undefined;
	};
	detectedTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
	effectiveLoadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
	runtimeProfile: {
		warnings: string[];
		nextAction: string;
		label: string;
		surface: "unknown" | "mobile_web" | "tablet_web" | "desktop_web" | "desktop_app";
		networkMode: "online" | "offline_local" | "offline_remote_blocked";
		executionLane: "metadata_only" | "external_or_local_viewer" | "browser_preview" | "browser_mpr" | "desktop_app_mpr";
		mobileConstrained: boolean;
		desktopAppPreferred: boolean;
		canUseLocalFiles: boolean;
		canUseRemoteArchive: boolean;
		canUseBrowserMpr: boolean;
	};
	readinessScore: number;
	canOpenInBrowser: boolean;
	shouldUseExternalViewer: boolean;
	checks: {
		status: "pass" | "warn" | "fail";
		nextAction: string;
		id: string;
		label: string;
		detail: string;
	}[];
};

export const dicomViewerWorkbenchManifestRequestSchema: z.ZodType<DicomViewerWorkbenchManifestRequest, z.ZodTypeDef, DicomViewerWorkbenchManifestRequestInput> = z.object({
	viewerKind: dicomViewerKindSchema.default("ohif"),
	target: dicomViewerToolStateTargetSchema.default("generic_json"),
	series: dicomSeriesPreviewGroupSchema,
	client: dicomWorkstationClientFactsSchema,
	connector: dicomWebConnectorCheckResponseSchema.nullable().optional(),
	viewerState: imagingViewerSessionStateSchema.nullable().optional(),
	annotations: z.array(imagingViewerAnnotationSchema).max(200).default([]),
	dicomWebBaseUrl: httpUrlSchema.nullable().optional(),
	ohifBaseUrl: httpUrlSchema.nullable().optional(),
	externalViewerPath: externalViewerPathSchema.nullable().optional(),
	allowExternalHandoff: z.boolean().default(true),
}).strict();

export type DicomViewerWorkbenchManifestRequest = {
	target: "external_viewer" | "cornerstone3d" | "ohif" | "generic_json";
	series: {
		warnings: string[];
		status: "ready" | "warning" | "blocked";
		id: string;
		kind: "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | "other" | null;
		patientId: string | null;
		patientName: string | null;
		modality: string | null;
		studyInstanceUid: string | null;
		seriesInstanceUid: string | null;
		studyDescription: string | null;
		seriesDescription: string | null;
		capturedAt: string | null;
		fileCount: number;
		imageRows: number | null;
		imageColumns: number | null;
		bitsAllocated: number | null;
		samplesPerPixel: number | null;
		estimatedPixelBytes: number | null;
		firstFilePath: string | null;
		sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
		sourceName: string;
		recommendedViewer: "none" | "two_d_stack" | "cbct_mpr" | "external_dicom";
		mprReadiness: {
			warnings: string[];
			nextAction: string;
			volumeCandidate: boolean;
			canOpenMpr: boolean;
			canBuildPanoramic: boolean;
			recommendedLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
			minSliceCount: number;
			projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
			tools: ("mpr_3up" | "window_level" | "pan" | "zoom" | "slice_scroll" | "crosshair" | "rotate_axes" | "oblique_planes" | "panoramic_curve"
				| "measurement" | "measure_distance" | "measure_angle" | "area_roi" | "volume_roi" | "implant_axis" | "implant_library" | "nerve_canal"
				| "bone_density_probe" | "surgical_guide" | "reset" | "export_snapshot" | "external_open")[];
			resourcePolicy: {
				nextAction: string;
				estimatedMemoryMb: number;
				requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
				maxClientSlices: number;
				thumbnailFirst: boolean;
				downsampleRecommended: boolean;
				cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
				safetyCaps: string[];
			};
			blockers: string[];
		};
	};
	viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
	annotations: {
		type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
		id: string;
		label: string;
		note: string | null;
		toothCode: string | null;
		points: {
			x: number;
			y: number;
			z?: number | null | undefined;
			plane?: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null | undefined;
		}[];
		measurementValue: number | null;
		unit: string | null;
		createdByUserId: string | null;
		createdAt: string;
		updatedAt: string;
		semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
	}[];
	client: {
		deviceMemoryGb: number | null;
		hardwareConcurrency: number | null;
		webgl2Supported: boolean;
		indexedDbSupported: boolean;
		storageQuotaMb: number | null;
		storageUsageMb: number | null;
		online: boolean;
		platform?: string | null | undefined;
		webglVendor?: string | null | undefined;
		webglRenderer?: string | null | undefined;
		maxTextureSize?: number | null | undefined;
		max3dTextureSize?: number | null | undefined;
		maxRenderbufferSize?: number | null | undefined;
		devicePixelRatio?: number | null | undefined;
		offscreenCanvasSupported?: boolean | undefined;
		webWorkerSupported?: boolean | undefined;
		runtimeSurfaceHint?: "unknown" | "mobile_web" | "tablet_web" | "desktop_web" | "desktop_app" | undefined;
		desktopShellBridgeSupported?: boolean | undefined;
		directoryPickerSupported?: boolean | undefined;
		directoryHandlePersistence?: "unsupported" | "session_only" | "persisted_handle" | undefined;
		userAgent?: string | null | undefined;
		hardwareTier?: "potato" | "low" | "balanced" | "ultra" | undefined;
		hardwareScore?: number | undefined;
		gpuType?: "unknown" | "discrete" | "integrated" | "apple_silicon" | "software" | undefined;
	};
	allowExternalHandoff: boolean;
	viewerState?: {
		projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
		zoom: number;
		crosshair: boolean;
		mode: "photo" | "two_d" | "stack" | "mpr";
		activeTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis"
			| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area"
			| "measure_volume" | "note";
		activeQuickActionId: string | null;
		windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
		windowCenter: number | null;
		windowWidth: number | null;
		brightness: number;
		contrast: number;
		inverted: boolean;
		rotationDeg: number;
		flipHorizontal: boolean;
		panX: number;
		panY: number;
		sliceIndex: number | null;
		axisDeg: number;
		slabMm: number;
		linkedPlanes: boolean;
		implantPlan: {
			itemId: string;
			system: string;
			line: string;
			diameterMm: number;
			lengthMm: number;
			platform: string;
			indication: string;
			selectedAt: string | null;
		} | null;
	} | null | undefined;
	connector?: {
		warnings: string[];
		status: "ready" | "auth_required" | "unreachable" | "misconfigured";
		nextAction: string;
		endpointOrigin: string;
		qidoUrl: string;
		wadoBaseUrl: string;
		stowBaseUrl: string;
		configuredAuthMode: "none" | "bearer" | "basic" | "reverse_proxy";
		canSearch: boolean;
		canRetrieve: boolean;
		storeConfigured: boolean;
		qidoHttpStatus: number | null;
		latencyMs: number;
	} | null | undefined;
	dicomWebBaseUrl?: string | null | undefined;
	ohifBaseUrl?: string | null | undefined;
	externalViewerPath?: string | null | undefined;
};
export type DicomViewerWorkbenchManifestRequestInput = {
	series: {
		warnings: string[];
		status: "ready" | "warning" | "blocked";
		id: string;
		kind: "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | "other" | null;
		patientId: string | null;
		patientName: string | null;
		modality: string | null;
		studyInstanceUid: string | null;
		seriesInstanceUid: string | null;
		studyDescription: string | null;
		seriesDescription: string | null;
		capturedAt: string | null;
		fileCount: number;
		imageRows: number | null;
		imageColumns: number | null;
		bitsAllocated: number | null;
		samplesPerPixel: number | null;
		estimatedPixelBytes: number | null;
		firstFilePath: string | null;
		sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
		sourceName: string;
		recommendedViewer: "none" | "two_d_stack" | "cbct_mpr" | "external_dicom";
		mprReadiness: {
			warnings: string[];
			nextAction: string;
			volumeCandidate: boolean;
			canOpenMpr: boolean;
			canBuildPanoramic: boolean;
			recommendedLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
			minSliceCount: number;
			projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
			tools: ("mpr_3up" | "window_level" | "pan" | "zoom" | "slice_scroll" | "crosshair" | "rotate_axes" | "oblique_planes" | "panoramic_curve"
				| "measurement" | "measure_distance" | "measure_angle" | "area_roi" | "volume_roi" | "implant_axis" | "implant_library" | "nerve_canal"
				| "bone_density_probe" | "surgical_guide" | "reset" | "export_snapshot" | "external_open")[];
			resourcePolicy: {
				nextAction: string;
				estimatedMemoryMb: number;
				requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
				maxClientSlices: number;
				thumbnailFirst: boolean;
				downsampleRecommended: boolean;
				cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
				safetyCaps: string[];
			};
			blockers: string[];
		};
	};
	client: {
		deviceMemoryGb: number | null;
		hardwareConcurrency: number | null;
		webgl2Supported: boolean;
		indexedDbSupported: boolean;
		storageQuotaMb: number | null;
		storageUsageMb: number | null;
		online: boolean;
		platform?: string | null | undefined;
		webglVendor?: string | null | undefined;
		webglRenderer?: string | null | undefined;
		maxTextureSize?: number | null | undefined;
		max3dTextureSize?: number | null | undefined;
		maxRenderbufferSize?: number | null | undefined;
		devicePixelRatio?: number | null | undefined;
		offscreenCanvasSupported?: boolean | undefined;
		webWorkerSupported?: boolean | undefined;
		runtimeSurfaceHint?: "unknown" | "mobile_web" | "tablet_web" | "desktop_web" | "desktop_app" | undefined;
		desktopShellBridgeSupported?: boolean | undefined;
		directoryPickerSupported?: boolean | undefined;
		directoryHandlePersistence?: "unsupported" | "session_only" | "persisted_handle" | undefined;
		userAgent?: string | null | undefined;
		hardwareTier?: "potato" | "low" | "balanced" | "ultra" | undefined;
		hardwareScore?: number | undefined;
		gpuType?: "unknown" | "discrete" | "integrated" | "apple_silicon" | "software" | undefined;
	};
	target?: "external_viewer" | "cornerstone3d" | "ohif" | "generic_json" | undefined;
	viewerState?: {
		projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
		zoom: number;
		crosshair: boolean;
		mode: "photo" | "two_d" | "stack" | "mpr";
		activeTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis"
			| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area"
			| "measure_volume" | "note";
		windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
		windowCenter: number | null;
		windowWidth: number | null;
		brightness: number;
		contrast: number;
		inverted: boolean;
		rotationDeg: number;
		flipHorizontal: boolean;
		panX: number;
		panY: number;
		axisDeg: number;
		slabMm: number;
		linkedPlanes: boolean;
		activeQuickActionId?: string | null | undefined;
		sliceIndex?: number | null | undefined;
		implantPlan?: {
			itemId: string;
			system: string;
			line: string;
			diameterMm: number;
			lengthMm: number;
			platform: string;
			indication: string;
			selectedAt?: string | null | undefined;
		} | null | undefined;
	} | null | undefined;
	viewerKind?: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url" | undefined;
	annotations?: {
		type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
		id: string;
		label: string;
		note: string | null;
		toothCode: string | null;
		points: {
			x: number;
			y: number;
			z?: number | null | undefined;
			plane?: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null | undefined;
		}[];
		measurementValue: number | null;
		unit: string | null;
		createdByUserId: string | null;
		createdAt: string;
		updatedAt: string;
		semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
	}[] | undefined;
	connector?: {
		warnings: string[];
		status: "ready" | "auth_required" | "unreachable" | "misconfigured";
		nextAction: string;
		endpointOrigin: string;
		qidoUrl: string;
		wadoBaseUrl: string;
		stowBaseUrl: string;
		configuredAuthMode: "none" | "bearer" | "basic" | "reverse_proxy";
		canSearch: boolean;
		canRetrieve: boolean;
		storeConfigured: boolean;
		qidoHttpStatus: number | null;
		latencyMs: number;
	} | null | undefined;
	dicomWebBaseUrl?: string | null | undefined;
	ohifBaseUrl?: string | null | undefined;
	externalViewerPath?: string | null | undefined;
	allowExternalHandoff?: boolean | undefined;
};

export const dicomViewerWorkbenchManifestResponseSchema: z.ZodType<DicomViewerWorkbenchManifestResponse, z.ZodTypeDef, DicomViewerWorkbenchManifestResponseInput> = z.object({
	version: z.literal("dental-crm-dicom-workbench-v1"),
	generatedAt: z.string(),
	readiness: dicomWorkstationReadinessResponseSchema,
	renderCachePlan: dicomRenderCachePlanResponseSchema,
	launchManifest: dicomViewerLaunchManifestResponseSchema,
	toolStateBundle: dicomViewerToolStateBundleResponseSchema,
	doctorBlocking: z.boolean(),
	warnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type DicomViewerWorkbenchManifestResponse = {
	warnings: string[];
	nextAction: string;
	version: "dental-crm-dicom-workbench-v1";
	generatedAt: string;
	readiness: {
		warnings: string[];
		nextAction: string;
		requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
		renderPlan: {
			gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
			textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
			qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
			downsampleFactor: number;
			targetSliceBatch: number;
			maxTextureEdge: number | null;
			max3dTextureEdge: number | null;
			estimatedGpuMemoryMb: number;
			memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
			hardwareQualityWeight: number;
			progressiveSliceWindowCap: number;
			diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
			useWebWorker: boolean;
			useOffscreenCanvas: boolean;
			interactionBudgetMs: number;
			firstPaintStrategy: string;
			warnings: string[];
			nextAction: string;
		};
		detectedTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
		effectiveLoadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
		runtimeProfile: {
			warnings: string[];
			nextAction: string;
			label: string;
			surface: "unknown" | "mobile_web" | "tablet_web" | "desktop_web" | "desktop_app";
			networkMode: "online" | "offline_local" | "offline_remote_blocked";
			executionLane: "metadata_only" | "external_or_local_viewer" | "browser_preview" | "browser_mpr" | "desktop_app_mpr";
			mobileConstrained: boolean;
			desktopAppPreferred: boolean;
			canUseLocalFiles: boolean;
			canUseRemoteArchive: boolean;
			canUseBrowserMpr: boolean;
		};
		readinessScore: number;
		canOpenInBrowser: boolean;
		shouldUseExternalViewer: boolean;
		checks: {
			status: "pass" | "warn" | "fail";
			nextAction: string;
			id: string;
			label: string;
			detail: string;
		}[];
	};
	renderCachePlan: {
		textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
		qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
		memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
		hardwareQualityWeight: number;
		progressiveSliceWindowCap: number;
		diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
		interactionBudgetMs: number;
		warnings: string[];
		nextAction: string;
		maxResidentSlices: number;
		workerCount: number;
		version: "dental-crm-dicom-render-cache-v1";
		generatedAt: string;
		activeSliceIndex: number;
		centerSliceIndex: number;
		firstWindowStart: number;
		firstWindowEnd: number;
		visibleSliceBudget: number;
		totalBatches: number;
		decodeConcurrency: number;
		uploadConcurrency: number;
		gpuMemoryBudgetMb: number;
		cpuMemoryBudgetMb: number;
		shouldPersistToIndexedDb: boolean;
		firstPaintBudgetMs: number;
		interactionPhases: {
			downsampleFactor: number;
			nextAction: string;
			id: "external_review" | "first_visible_slice" | "interactive_navigation" | "idle_refine";
			label: string;
			trigger: string;
			targetFrameMs: number;
			maxResidentSlices: number;
			workerCount: number;
		}[];
		progressiveStages: {
			nextAction: string;
			id: string;
			kind: "metadata_only" | "external_handoff" | "idle_refine" | "seed_slices" | "interleaved_decimation" | "active_window" | "adjacent_window";
			target: DicomRenderCacheTarget;
			blocking: boolean;
			priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
			sliceStart: number | null;
			sliceEnd: number | null;
			budgetMs: number;
			label: string;
			maxResidentSlices: number;
			requestPattern: "none" | "active_window" | "adjacent_window" | "center_first" | "interleaved" | "idle_full";
			cornerstoneRequestType: "none" | "external" | "prefetch" | "thumbnail" | "interaction" | "compute";
			cancelGroupId: string | null;
			requiresStageIds: string[];
			sliceOrder: number[];
			decimationFactor: number;
			offset: number;
		}[];
		tasks: {
			nextAction: string;
			id: string;
			kind: "metadata_index" | "thumbnail_first" | "fetch_slice_range" | "decode_slice_range" | "upload_texture_range" | "build_volume_texture"
				| "build_texture_brick" | "derive_mpr_plane" | "derive_panoramic_curve" | "persist_cache_index" | "external_handoff";
			target: DicomRenderCacheTarget;
			blocking: boolean;
			priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
			sliceStart: number | null;
			sliceEnd: number | null;
			projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
			estimatedMemoryMb: number;
			budgetMs: number;
			label: string;
		}[];
	};
	launchManifest: {
		warnings: string[];
		nextAction: string;
		studyInstanceUid: string | null;
		seriesInstanceUid: string | null;
		resourcePolicy: {
			nextAction: string;
			estimatedMemoryMb: number;
			requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
			loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
			maxClientSlices: number;
			thumbnailFirst: boolean;
			downsampleRecommended: boolean;
			cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
			safetyCaps: string[];
		};
		viewerState: {
			projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
			zoom: number;
			crosshair: boolean;
			mode: "photo" | "two_d" | "stack" | "mpr";
			activeTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis"
				| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area"
				| "measure_volume" | "note";
			activeQuickActionId: string | null;
			windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
			windowCenter: number | null;
			windowWidth: number | null;
			brightness: number;
			contrast: number;
			inverted: boolean;
			rotationDeg: number;
			flipHorizontal: boolean;
			panX: number;
			panY: number;
			sliceIndex: number | null;
			axisDeg: number;
			slabMm: number;
			linkedPlanes: boolean;
			implantPlan: {
				itemId: string;
				system: string;
				line: string;
				diameterMm: number;
				lengthMm: number;
				platform: string;
				indication: string;
				selectedAt: string | null;
			} | null;
		} | null;
		viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
		annotations: {
			type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
			id: string;
			label: string;
			note: string | null;
			toothCode: string | null;
			points: {
				x: number;
				y: number;
				z?: number | null | undefined;
				plane?: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null | undefined;
			}[];
			measurementValue: number | null;
			unit: string | null;
			createdByUserId: string | null;
			createdAt: string;
			updatedAt: string;
			semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
		}[];
		cornerstoneVolumeId: string | null;
		launchMode: "external_handoff" | "blocked" | "dicomweb_url" | "local_manifest";
		viewerUrl: string | null;
		dataSource: {
			kind: "none" | "external_viewer" | "dicomweb" | "local_files";
			studyInstanceUid: string | null;
			seriesInstanceUid: string | null;
			sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
			sourceName: string;
			qidoRoot: string | null;
			wadoRoot: string | null;
			stowRoot: string | null;
		};
		displaySetSelector: {
			studyInstanceUid: string | null;
			seriesInstanceUid: string | null;
			projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
			preferredLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
		};
	};
	toolStateBundle: {
		warnings: string[];
		nextAction: string;
		target: "external_viewer" | "cornerstone3d" | "ohif" | "generic_json";
		tools: {
			mode: "active" | "passive" | "enabled" | "disabled";
			crmTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis" | "implant_library"
				| "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area" | "measure_volume" | "note";
			targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
				| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
			shortcut: string | null;
			reason: string;
		}[];
		resourcePolicy: {
			nextAction: string;
			estimatedMemoryMb: number;
			requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
			loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
			maxClientSlices: number;
			thumbnailFirst: boolean;
			downsampleRecommended: boolean;
			cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
			safetyCaps: string[];
		};
		renderPlan: {
			gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
			textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
			qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
			downsampleFactor: number;
			targetSliceBatch: number;
			maxTextureEdge: number | null;
			max3dTextureEdge: number | null;
			estimatedGpuMemoryMb: number;
			memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
			hardwareQualityWeight: number;
			progressiveSliceWindowCap: number;
			diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
			useWebWorker: boolean;
			useOffscreenCanvas: boolean;
			interactionBudgetMs: number;
			firstPaintStrategy: string;
			warnings: string[];
			nextAction: string;
		} | null;
		activeQuickActionId: string | null;
		implantPlan: {
			itemId: string;
			system: string;
			line: string;
			diameterMm: number;
			lengthMm: number;
			platform: string;
			indication: string;
			selectedAt: string | null;
		} | null;
		version: "dental-crm-dicom-tool-state-v1";
		generatedAt: string;
		viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
		annotations: {
			warnings: string[];
			type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
			id: string;
			label: string;
			measurement: {
				value: number | null;
				unit: string | null;
			};
			note: string | null;
			toothCode: string | null;
			points: {
				plane: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
				world: [number, number, number];
				canvas: [number, number] | null;
				sourceIndex: number;
			}[];
			viewportId: string;
			referencedImageId: string | null;
			targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
				| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
			sourceAnnotationId: string;
			frameOfReferenceUid: string | null;
			locked: boolean;
			needsReview: boolean;
			semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
		}[];
		seriesRef: {
			studyInstanceUid: string | null;
			seriesInstanceUid: string | null;
			firstFilePath: string | null;
			sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
			sourceName: string;
			cornerstoneVolumeId: string | null;
		};
		adapterHints: {
			cornerstone3d: {
				toolGroupId: string;
				renderingEngineId: string;
				volumeId: string | null;
				viewportIds: string[];
			};
			ohif: {
				measurementSourceName: string;
				displaySetInstanceUid: string | null;
				hangingProtocolStage: string;
			};
		};
		viewports: {
			projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
			zoom: number;
			crosshair: boolean;
			windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
			windowCenter: number | null;
			windowWidth: number | null;
			rotationDeg: number;
			sliceIndex: number | null;
			axisDeg: number;
			slabMm: number;
			linkedPlanes: boolean;
			volumeId: string | null;
			viewportId: string;
			viewportType: "stack" | "volume" | "derived";
			referencedImageId: string | null;
		}[];
		planningTasks: {
			warnings: string[];
			status: "ready" | "blocked" | "active";
			id: string;
			kind: "panoramic_reconstruction" | "area_roi" | "volume_roi" | "implant_axis" | "implant_library" | "nerve_canal" | "bone_density_probe"
				| "surgical_guide" | "cross_section_curve" | "distance_measurement" | "angle_measurement";
			projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
			windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
			axisDeg: number;
			slabMm: number;
			implantPlan: {
				itemId: string;
				system: string;
				line: string;
				diameterMm: number;
				lengthMm: number;
				platform: string;
				indication: string;
				selectedAt: string | null;
			} | null;
			targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
				| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
			reason: string;
			title: string;
			requiresVolume: boolean;
			outputUnit: string | null;
		}[];
		exportHints: string[];
	};
	doctorBlocking: boolean;
};
export type DicomViewerWorkbenchManifestResponseInput = {
	warnings: string[];
	nextAction: string;
	version: "dental-crm-dicom-workbench-v1";
	generatedAt: string;
	readiness: {
		warnings: string[];
		nextAction: string;
		requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
		renderPlan: {
			gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
			textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
			qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
			downsampleFactor: number;
			targetSliceBatch: number;
			maxTextureEdge: number | null;
			max3dTextureEdge: number | null;
			estimatedGpuMemoryMb: number;
			useWebWorker: boolean;
			useOffscreenCanvas: boolean;
			interactionBudgetMs: number;
			firstPaintStrategy: string;
			warnings: string[];
			nextAction: string;
			memoryBudgetClass?: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation" | undefined;
			hardwareQualityWeight?: number | undefined;
			progressiveSliceWindowCap?: number | undefined;
			diagnosticPixelPolicy?: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review" | undefined;
		};
		detectedTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
		effectiveLoadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
		runtimeProfile: {
			warnings: string[];
			nextAction: string;
			label: string;
			surface: "unknown" | "mobile_web" | "tablet_web" | "desktop_web" | "desktop_app";
			networkMode: "online" | "offline_local" | "offline_remote_blocked";
			executionLane: "metadata_only" | "external_or_local_viewer" | "browser_preview" | "browser_mpr" | "desktop_app_mpr";
			mobileConstrained: boolean;
			desktopAppPreferred: boolean;
			canUseLocalFiles: boolean;
			canUseRemoteArchive: boolean;
			canUseBrowserMpr: boolean;
		};
		readinessScore: number;
		canOpenInBrowser: boolean;
		shouldUseExternalViewer: boolean;
		checks: {
			status: "pass" | "warn" | "fail";
			nextAction: string;
			id: string;
			label: string;
			detail: string;
		}[];
	};
	renderCachePlan: {
		textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
		qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
		memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
		hardwareQualityWeight: number;
		progressiveSliceWindowCap: number;
		diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
		interactionBudgetMs: number;
		warnings: string[];
		nextAction: string;
		maxResidentSlices: number;
		workerCount: number;
		version: "dental-crm-dicom-render-cache-v1";
		generatedAt: string;
		activeSliceIndex: number;
		centerSliceIndex: number;
		firstWindowStart: number;
		firstWindowEnd: number;
		visibleSliceBudget: number;
		totalBatches: number;
		decodeConcurrency: number;
		uploadConcurrency: number;
		gpuMemoryBudgetMb: number;
		cpuMemoryBudgetMb: number;
		shouldPersistToIndexedDb: boolean;
		firstPaintBudgetMs: number;
		interactionPhases: {
			downsampleFactor: number;
			nextAction: string;
			id: "external_review" | "first_visible_slice" | "interactive_navigation" | "idle_refine";
			label: string;
			trigger: string;
			targetFrameMs: number;
			maxResidentSlices: number;
			workerCount: number;
		}[];
		progressiveStages: {
			nextAction: string;
			id: string;
			kind: "metadata_only" | "external_handoff" | "idle_refine" | "seed_slices" | "interleaved_decimation" | "active_window" | "adjacent_window";
			target: DicomRenderCacheTarget;
			blocking: boolean;
			priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
			sliceStart: number | null;
			sliceEnd: number | null;
			budgetMs: number;
			label: string;
			maxResidentSlices: number;
			requestPattern: "none" | "active_window" | "adjacent_window" | "center_first" | "interleaved" | "idle_full";
			cornerstoneRequestType: "none" | "external" | "prefetch" | "thumbnail" | "interaction" | "compute";
			cancelGroupId: string | null;
			requiresStageIds: string[];
			sliceOrder: number[];
			decimationFactor: number;
			offset: number;
		}[];
		tasks: {
			nextAction: string;
			id: string;
			kind: "metadata_index" | "thumbnail_first" | "fetch_slice_range" | "decode_slice_range" | "upload_texture_range" | "build_volume_texture"
				| "build_texture_brick" | "derive_mpr_plane" | "derive_panoramic_curve" | "persist_cache_index" | "external_handoff";
			target: DicomRenderCacheTarget;
			blocking: boolean;
			priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
			sliceStart: number | null;
			sliceEnd: number | null;
			projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
			estimatedMemoryMb: number;
			budgetMs: number;
			label: string;
		}[];
	};
	launchManifest: {
		warnings: string[];
		nextAction: string;
		studyInstanceUid: string | null;
		seriesInstanceUid: string | null;
		resourcePolicy: {
			nextAction: string;
			estimatedMemoryMb: number;
			requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
			loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
			maxClientSlices: number;
			thumbnailFirst: boolean;
			downsampleRecommended: boolean;
			cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
			safetyCaps: string[];
		};
		viewerState: {
			projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
			zoom: number;
			crosshair: boolean;
			mode: "photo" | "two_d" | "stack" | "mpr";
			activeTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis"
				| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area"
				| "measure_volume" | "note";
			windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
			windowCenter: number | null;
			windowWidth: number | null;
			brightness: number;
			contrast: number;
			inverted: boolean;
			rotationDeg: number;
			flipHorizontal: boolean;
			panX: number;
			panY: number;
			axisDeg: number;
			slabMm: number;
			linkedPlanes: boolean;
			activeQuickActionId?: string | null | undefined;
			sliceIndex?: number | null | undefined;
			implantPlan?: {
				itemId: string;
				system: string;
				line: string;
				diameterMm: number;
				lengthMm: number;
				platform: string;
				indication: string;
				selectedAt?: string | null | undefined;
			} | null | undefined;
		} | null;
		viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
		annotations: {
			type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
			id: string;
			label: string;
			note: string | null;
			toothCode: string | null;
			points: {
				x: number;
				y: number;
				z?: number | null | undefined;
				plane?: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null | undefined;
			}[];
			measurementValue: number | null;
			unit: string | null;
			createdByUserId: string | null;
			createdAt: string;
			updatedAt: string;
			semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
		}[];
		cornerstoneVolumeId: string | null;
		launchMode: "external_handoff" | "blocked" | "dicomweb_url" | "local_manifest";
		viewerUrl: string | null;
		dataSource: {
			kind: "none" | "external_viewer" | "dicomweb" | "local_files";
			studyInstanceUid: string | null;
			seriesInstanceUid: string | null;
			sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
			sourceName: string;
			qidoRoot: string | null;
			wadoRoot: string | null;
			stowRoot: string | null;
		};
		displaySetSelector: {
			studyInstanceUid: string | null;
			seriesInstanceUid: string | null;
			projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
			preferredLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
		};
	};
	toolStateBundle: {
		warnings: string[];
		nextAction: string;
		target: "external_viewer" | "cornerstone3d" | "ohif" | "generic_json";
		tools: {
			mode: "active" | "passive" | "enabled" | "disabled";
			crmTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis" | "implant_library"
				| "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area" | "measure_volume" | "note";
			targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
				| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
			shortcut: string | null;
			reason: string;
		}[];
		resourcePolicy: {
			nextAction: string;
			estimatedMemoryMb: number;
			requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
			loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
			maxClientSlices: number;
			thumbnailFirst: boolean;
			downsampleRecommended: boolean;
			cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
			safetyCaps: string[];
		};
		renderPlan: {
			gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
			textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
			qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
			downsampleFactor: number;
			targetSliceBatch: number;
			maxTextureEdge: number | null;
			max3dTextureEdge: number | null;
			estimatedGpuMemoryMb: number;
			useWebWorker: boolean;
			useOffscreenCanvas: boolean;
			interactionBudgetMs: number;
			firstPaintStrategy: string;
			warnings: string[];
			nextAction: string;
			memoryBudgetClass?: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation" | undefined;
			hardwareQualityWeight?: number | undefined;
			progressiveSliceWindowCap?: number | undefined;
			diagnosticPixelPolicy?: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review" | undefined;
		} | null;
		version: "dental-crm-dicom-tool-state-v1";
		generatedAt: string;
		viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
		annotations: {
			warnings: string[];
			type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
			id: string;
			label: string;
			measurement: {
				value: number | null;
				unit: string | null;
			};
			note: string | null;
			toothCode: string | null;
			points: {
				plane: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
				world: [number, number, number];
				canvas: [number, number] | null;
				sourceIndex: number;
			}[];
			viewportId: string;
			referencedImageId: string | null;
			targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
				| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
			sourceAnnotationId: string;
			frameOfReferenceUid: string | null;
			locked: boolean;
			needsReview: boolean;
			semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
		}[];
		seriesRef: {
			studyInstanceUid: string | null;
			seriesInstanceUid: string | null;
			firstFilePath: string | null;
			sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
			sourceName: string;
			cornerstoneVolumeId: string | null;
		};
		adapterHints: {
			cornerstone3d: {
				toolGroupId: string;
				renderingEngineId: string;
				volumeId: string | null;
				viewportIds: string[];
			};
			ohif: {
				measurementSourceName: string;
				displaySetInstanceUid: string | null;
				hangingProtocolStage: string;
			};
		};
		viewports: {
			projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
			zoom: number;
			crosshair: boolean;
			windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
			windowCenter: number | null;
			windowWidth: number | null;
			rotationDeg: number;
			axisDeg: number;
			slabMm: number;
			linkedPlanes: boolean;
			volumeId: string | null;
			viewportId: string;
			viewportType: "stack" | "volume" | "derived";
			referencedImageId: string | null;
			sliceIndex?: number | null | undefined;
		}[];
		planningTasks: {
			warnings: string[];
			status: "ready" | "blocked" | "active";
			id: string;
			kind: "panoramic_reconstruction" | "area_roi" | "volume_roi" | "implant_axis" | "implant_library" | "nerve_canal" | "bone_density_probe"
				| "surgical_guide" | "cross_section_curve" | "distance_measurement" | "angle_measurement";
			projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
			windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
			axisDeg: number;
			slabMm: number;
			targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
				| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
			reason: string;
			title: string;
			requiresVolume: boolean;
			outputUnit: string | null;
			implantPlan?: {
				itemId: string;
				system: string;
				line: string;
				diameterMm: number;
				lengthMm: number;
				platform: string;
				indication: string;
				selectedAt?: string | null | undefined;
			} | null | undefined;
		}[];
		exportHints: string[];
		activeQuickActionId?: string | null | undefined;
		implantPlan?: {
			itemId: string;
			system: string;
			line: string;
			diameterMm: number;
			lengthMm: number;
			platform: string;
			indication: string;
			selectedAt?: string | null | undefined;
		} | null | undefined;
	};
	doctorBlocking: boolean;
};

export const dicomWorkbenchPixelPolicySchema = z.literal(
	"metadata_and_tool_state_only_no_pixels",
);

export type DicomWorkbenchPixelPolicy = z.infer<
	typeof dicomWorkbenchPixelPolicySchema
>;

export const dicomWorkbenchBundleSchema: z.ZodType<DicomWorkbenchBundle, z.ZodTypeDef, DicomWorkbenchBundleInput> = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	seriesKey: z.string(),
	patientId: z.string().uuid().nullable(),
	studyInstanceUid: z.string().nullable(),
	seriesInstanceUid: z.string().nullable(),
	sourceName: z.string(),
	sourceKind: imagingSourceKindSchema,
	pixelPolicy: dicomWorkbenchPixelPolicySchema,
	manifest: dicomViewerWorkbenchManifestResponseSchema,
	clientSavedAt: z.string().nullable(),
	serverSavedAt: z.string(),
	createdAt: z.string(),
	updatedAt: z.string(),
	warnings: z.array(z.string()),
}).strict();

export type DicomWorkbenchBundle = {
	warnings: string[];
	id: string;
	patientId: string | null;
	studyInstanceUid: string | null;
	seriesInstanceUid: string | null;
	sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
	sourceName: string;
	createdAt: string;
	updatedAt: string;
	organizationId: string;
	seriesKey: string;
	pixelPolicy: "metadata_and_tool_state_only_no_pixels";
	manifest: {
		warnings: string[];
		nextAction: string;
		version: "dental-crm-dicom-workbench-v1";
		generatedAt: string;
		readiness: {
			warnings: string[];
			nextAction: string;
			requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
			renderPlan: {
				gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
				textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
				qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
				downsampleFactor: number;
				targetSliceBatch: number;
				maxTextureEdge: number | null;
				max3dTextureEdge: number | null;
				estimatedGpuMemoryMb: number;
				memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
				hardwareQualityWeight: number;
				progressiveSliceWindowCap: number;
				diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
				useWebWorker: boolean;
				useOffscreenCanvas: boolean;
				interactionBudgetMs: number;
				firstPaintStrategy: string;
				warnings: string[];
				nextAction: string;
			};
			detectedTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
			effectiveLoadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
			runtimeProfile: {
				warnings: string[];
				nextAction: string;
				label: string;
				surface: "unknown" | "mobile_web" | "tablet_web" | "desktop_web" | "desktop_app";
				networkMode: "online" | "offline_local" | "offline_remote_blocked";
				executionLane: "metadata_only" | "external_or_local_viewer" | "browser_preview" | "browser_mpr" | "desktop_app_mpr";
				mobileConstrained: boolean;
				desktopAppPreferred: boolean;
				canUseLocalFiles: boolean;
				canUseRemoteArchive: boolean;
				canUseBrowserMpr: boolean;
			};
			readinessScore: number;
			canOpenInBrowser: boolean;
			shouldUseExternalViewer: boolean;
			checks: {
				status: "pass" | "warn" | "fail";
				nextAction: string;
				id: string;
				label: string;
				detail: string;
			}[];
		};
		renderCachePlan: {
			textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
			qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
			memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
			hardwareQualityWeight: number;
			progressiveSliceWindowCap: number;
			diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
			interactionBudgetMs: number;
			warnings: string[];
			nextAction: string;
			maxResidentSlices: number;
			workerCount: number;
			version: "dental-crm-dicom-render-cache-v1";
			generatedAt: string;
			activeSliceIndex: number;
			centerSliceIndex: number;
			firstWindowStart: number;
			firstWindowEnd: number;
			visibleSliceBudget: number;
			totalBatches: number;
			decodeConcurrency: number;
			uploadConcurrency: number;
			gpuMemoryBudgetMb: number;
			cpuMemoryBudgetMb: number;
			shouldPersistToIndexedDb: boolean;
			firstPaintBudgetMs: number;
			interactionPhases: {
				downsampleFactor: number;
				nextAction: string;
				id: "external_review" | "first_visible_slice" | "interactive_navigation" | "idle_refine";
				label: string;
				trigger: string;
				targetFrameMs: number;
				maxResidentSlices: number;
				workerCount: number;
			}[];
			progressiveStages: {
				nextAction: string;
				id: string;
				kind: "metadata_only" | "external_handoff" | "idle_refine" | "seed_slices" | "interleaved_decimation" | "active_window" | "adjacent_window";
				target: DicomRenderCacheTarget;
				blocking: boolean;
				priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
				sliceStart: number | null;
				sliceEnd: number | null;
				budgetMs: number;
				label: string;
				maxResidentSlices: number;
				requestPattern: "none" | "active_window" | "adjacent_window" | "center_first" | "interleaved" | "idle_full";
				cornerstoneRequestType: "none" | "external" | "prefetch" | "thumbnail" | "interaction" | "compute";
				cancelGroupId: string | null;
				requiresStageIds: string[];
				sliceOrder: number[];
				decimationFactor: number;
				offset: number;
			}[];
			tasks: {
				nextAction: string;
				id: string;
				kind: "metadata_index" | "thumbnail_first" | "fetch_slice_range" | "decode_slice_range" | "upload_texture_range"
					| "build_volume_texture" | "build_texture_brick" | "derive_mpr_plane" | "derive_panoramic_curve" | "persist_cache_index"
					| "external_handoff";
				target: DicomRenderCacheTarget;
				blocking: boolean;
				priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
				sliceStart: number | null;
				sliceEnd: number | null;
				projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
				estimatedMemoryMb: number;
				budgetMs: number;
				label: string;
			}[];
		};
		launchManifest: {
			warnings: string[];
			nextAction: string;
			studyInstanceUid: string | null;
			seriesInstanceUid: string | null;
			resourcePolicy: {
				nextAction: string;
				estimatedMemoryMb: number;
				requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
				maxClientSlices: number;
				thumbnailFirst: boolean;
				downsampleRecommended: boolean;
				cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
				safetyCaps: string[];
			};
			viewerState: {
				projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
				zoom: number;
				crosshair: boolean;
				mode: "photo" | "two_d" | "stack" | "mpr";
				activeTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis"
					| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area"
					| "measure_volume" | "note";
				activeQuickActionId: string | null;
				windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
				windowCenter: number | null;
				windowWidth: number | null;
				brightness: number;
				contrast: number;
				inverted: boolean;
				rotationDeg: number;
				flipHorizontal: boolean;
				panX: number;
				panY: number;
				sliceIndex: number | null;
				axisDeg: number;
				slabMm: number;
				linkedPlanes: boolean;
				implantPlan: {
					itemId: string;
					system: string;
					line: string;
					diameterMm: number;
					lengthMm: number;
					platform: string;
					indication: string;
					selectedAt: string | null;
				} | null;
			} | null;
			viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
			annotations: {
				type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
				id: string;
				label: string;
				note: string | null;
				toothCode: string | null;
				points: {
					x: number;
					y: number;
					z?: number | null | undefined;
					plane?: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null | undefined;
				}[];
				measurementValue: number | null;
				unit: string | null;
				createdByUserId: string | null;
				createdAt: string;
				updatedAt: string;
				semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
			}[];
			cornerstoneVolumeId: string | null;
			launchMode: "external_handoff" | "blocked" | "dicomweb_url" | "local_manifest";
			viewerUrl: string | null;
			dataSource: {
				kind: "none" | "external_viewer" | "dicomweb" | "local_files";
				studyInstanceUid: string | null;
				seriesInstanceUid: string | null;
				sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
				sourceName: string;
				qidoRoot: string | null;
				wadoRoot: string | null;
				stowRoot: string | null;
			};
			displaySetSelector: {
				studyInstanceUid: string | null;
				seriesInstanceUid: string | null;
				projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
				preferredLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
			};
		};
		toolStateBundle: {
			warnings: string[];
			nextAction: string;
			target: "external_viewer" | "cornerstone3d" | "ohif" | "generic_json";
			tools: {
				mode: "active" | "passive" | "enabled" | "disabled";
				crmTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis" | "implant_library"
					| "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area" | "measure_volume" | "note";
				targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
					| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
				shortcut: string | null;
				reason: string;
			}[];
			resourcePolicy: {
				nextAction: string;
				estimatedMemoryMb: number;
				requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
				maxClientSlices: number;
				thumbnailFirst: boolean;
				downsampleRecommended: boolean;
				cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
				safetyCaps: string[];
			};
			renderPlan: {
				gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
				textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
				qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
				downsampleFactor: number;
				targetSliceBatch: number;
				maxTextureEdge: number | null;
				max3dTextureEdge: number | null;
				estimatedGpuMemoryMb: number;
				memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
				hardwareQualityWeight: number;
				progressiveSliceWindowCap: number;
				diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
				useWebWorker: boolean;
				useOffscreenCanvas: boolean;
				interactionBudgetMs: number;
				firstPaintStrategy: string;
				warnings: string[];
				nextAction: string;
			} | null;
			activeQuickActionId: string | null;
			implantPlan: {
				itemId: string;
				system: string;
				line: string;
				diameterMm: number;
				lengthMm: number;
				platform: string;
				indication: string;
				selectedAt: string | null;
			} | null;
			version: "dental-crm-dicom-tool-state-v1";
			generatedAt: string;
			viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
			annotations: {
				warnings: string[];
				type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
				id: string;
				label: string;
				measurement: {
					value: number | null;
					unit: string | null;
				};
				note: string | null;
				toothCode: string | null;
				points: {
					plane: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
					world: [number, number, number];
					canvas: [number, number] | null;
					sourceIndex: number;
				}[];
				viewportId: string;
				referencedImageId: string | null;
				targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
					| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
				sourceAnnotationId: string;
				frameOfReferenceUid: string | null;
				locked: boolean;
				needsReview: boolean;
				semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
			}[];
			seriesRef: {
				studyInstanceUid: string | null;
				seriesInstanceUid: string | null;
				firstFilePath: string | null;
				sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
				sourceName: string;
				cornerstoneVolumeId: string | null;
			};
			adapterHints: {
				cornerstone3d: {
					toolGroupId: string;
					renderingEngineId: string;
					volumeId: string | null;
					viewportIds: string[];
				};
				ohif: {
					measurementSourceName: string;
					displaySetInstanceUid: string | null;
					hangingProtocolStage: string;
				};
			};
			viewports: {
				projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
				zoom: number;
				crosshair: boolean;
				windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
				windowCenter: number | null;
				windowWidth: number | null;
				rotationDeg: number;
				sliceIndex: number | null;
				axisDeg: number;
				slabMm: number;
				linkedPlanes: boolean;
				volumeId: string | null;
				viewportId: string;
				viewportType: "stack" | "volume" | "derived";
				referencedImageId: string | null;
			}[];
			planningTasks: {
				warnings: string[];
				status: "ready" | "blocked" | "active";
				id: string;
				kind: "panoramic_reconstruction" | "area_roi" | "volume_roi" | "implant_axis" | "implant_library" | "nerve_canal" | "bone_density_probe"
					| "surgical_guide" | "cross_section_curve" | "distance_measurement" | "angle_measurement";
				projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
				windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
				axisDeg: number;
				slabMm: number;
				implantPlan: {
					itemId: string;
					system: string;
					line: string;
					diameterMm: number;
					lengthMm: number;
					platform: string;
					indication: string;
					selectedAt: string | null;
				} | null;
				targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
					| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
				reason: string;
				title: string;
				requiresVolume: boolean;
				outputUnit: string | null;
			}[];
			exportHints: string[];
		};
		doctorBlocking: boolean;
	};
	clientSavedAt: string | null;
	serverSavedAt: string;
};
export type DicomWorkbenchBundleInput = {
	warnings: string[];
	id: string;
	patientId: string | null;
	studyInstanceUid: string | null;
	seriesInstanceUid: string | null;
	sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
	sourceName: string;
	createdAt: string;
	updatedAt: string;
	organizationId: string;
	seriesKey: string;
	pixelPolicy: "metadata_and_tool_state_only_no_pixels";
	manifest: {
		warnings: string[];
		nextAction: string;
		version: "dental-crm-dicom-workbench-v1";
		generatedAt: string;
		readiness: {
			warnings: string[];
			nextAction: string;
			requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
			renderPlan: {
				gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
				textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
				qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
				downsampleFactor: number;
				targetSliceBatch: number;
				maxTextureEdge: number | null;
				max3dTextureEdge: number | null;
				estimatedGpuMemoryMb: number;
				useWebWorker: boolean;
				useOffscreenCanvas: boolean;
				interactionBudgetMs: number;
				firstPaintStrategy: string;
				warnings: string[];
				nextAction: string;
				memoryBudgetClass?: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation" | undefined;
				hardwareQualityWeight?: number | undefined;
				progressiveSliceWindowCap?: number | undefined;
				diagnosticPixelPolicy?: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review" | undefined;
			};
			detectedTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
			effectiveLoadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
			runtimeProfile: {
				warnings: string[];
				nextAction: string;
				label: string;
				surface: "unknown" | "mobile_web" | "tablet_web" | "desktop_web" | "desktop_app";
				networkMode: "online" | "offline_local" | "offline_remote_blocked";
				executionLane: "metadata_only" | "external_or_local_viewer" | "browser_preview" | "browser_mpr" | "desktop_app_mpr";
				mobileConstrained: boolean;
				desktopAppPreferred: boolean;
				canUseLocalFiles: boolean;
				canUseRemoteArchive: boolean;
				canUseBrowserMpr: boolean;
			};
			readinessScore: number;
			canOpenInBrowser: boolean;
			shouldUseExternalViewer: boolean;
			checks: {
				status: "pass" | "warn" | "fail";
				nextAction: string;
				id: string;
				label: string;
				detail: string;
			}[];
		};
		renderCachePlan: {
			textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
			qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
			memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
			hardwareQualityWeight: number;
			progressiveSliceWindowCap: number;
			diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
			interactionBudgetMs: number;
			warnings: string[];
			nextAction: string;
			maxResidentSlices: number;
			workerCount: number;
			version: "dental-crm-dicom-render-cache-v1";
			generatedAt: string;
			activeSliceIndex: number;
			centerSliceIndex: number;
			firstWindowStart: number;
			firstWindowEnd: number;
			visibleSliceBudget: number;
			totalBatches: number;
			decodeConcurrency: number;
			uploadConcurrency: number;
			gpuMemoryBudgetMb: number;
			cpuMemoryBudgetMb: number;
			shouldPersistToIndexedDb: boolean;
			firstPaintBudgetMs: number;
			interactionPhases: {
				downsampleFactor: number;
				nextAction: string;
				id: "external_review" | "first_visible_slice" | "interactive_navigation" | "idle_refine";
				label: string;
				trigger: string;
				targetFrameMs: number;
				maxResidentSlices: number;
				workerCount: number;
			}[];
			progressiveStages: {
				nextAction: string;
				id: string;
				kind: "metadata_only" | "external_handoff" | "idle_refine" | "seed_slices" | "interleaved_decimation" | "active_window" | "adjacent_window";
				target: DicomRenderCacheTarget;
				blocking: boolean;
				priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
				sliceStart: number | null;
				sliceEnd: number | null;
				budgetMs: number;
				label: string;
				maxResidentSlices: number;
				requestPattern: "none" | "active_window" | "adjacent_window" | "center_first" | "interleaved" | "idle_full";
				cornerstoneRequestType: "none" | "external" | "prefetch" | "thumbnail" | "interaction" | "compute";
				cancelGroupId: string | null;
				requiresStageIds: string[];
				sliceOrder: number[];
				decimationFactor: number;
				offset: number;
			}[];
			tasks: {
				nextAction: string;
				id: string;
				kind: "metadata_index" | "thumbnail_first" | "fetch_slice_range" | "decode_slice_range" | "upload_texture_range"
					| "build_volume_texture" | "build_texture_brick" | "derive_mpr_plane" | "derive_panoramic_curve" | "persist_cache_index"
					| "external_handoff";
				target: DicomRenderCacheTarget;
				blocking: boolean;
				priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
				sliceStart: number | null;
				sliceEnd: number | null;
				projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
				estimatedMemoryMb: number;
				budgetMs: number;
				label: string;
			}[];
		};
		launchManifest: {
			warnings: string[];
			nextAction: string;
			studyInstanceUid: string | null;
			seriesInstanceUid: string | null;
			resourcePolicy: {
				nextAction: string;
				estimatedMemoryMb: number;
				requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
				maxClientSlices: number;
				thumbnailFirst: boolean;
				downsampleRecommended: boolean;
				cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
				safetyCaps: string[];
			};
			viewerState: {
				projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
				zoom: number;
				crosshair: boolean;
				mode: "photo" | "two_d" | "stack" | "mpr";
				activeTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis"
					| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area"
					| "measure_volume" | "note";
				windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
				windowCenter: number | null;
				windowWidth: number | null;
				brightness: number;
				contrast: number;
				inverted: boolean;
				rotationDeg: number;
				flipHorizontal: boolean;
				panX: number;
				panY: number;
				axisDeg: number;
				slabMm: number;
				linkedPlanes: boolean;
				activeQuickActionId?: string | null | undefined;
				sliceIndex?: number | null | undefined;
				implantPlan?: {
					itemId: string;
					system: string;
					line: string;
					diameterMm: number;
					lengthMm: number;
					platform: string;
					indication: string;
					selectedAt?: string | null | undefined;
				} | null | undefined;
			} | null;
			viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
			annotations: {
				type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
				id: string;
				label: string;
				note: string | null;
				toothCode: string | null;
				points: {
					x: number;
					y: number;
					z?: number | null | undefined;
					plane?: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null | undefined;
				}[];
				measurementValue: number | null;
				unit: string | null;
				createdByUserId: string | null;
				createdAt: string;
				updatedAt: string;
				semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
			}[];
			cornerstoneVolumeId: string | null;
			launchMode: "external_handoff" | "blocked" | "dicomweb_url" | "local_manifest";
			viewerUrl: string | null;
			dataSource: {
				kind: "none" | "external_viewer" | "dicomweb" | "local_files";
				studyInstanceUid: string | null;
				seriesInstanceUid: string | null;
				sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
				sourceName: string;
				qidoRoot: string | null;
				wadoRoot: string | null;
				stowRoot: string | null;
			};
			displaySetSelector: {
				studyInstanceUid: string | null;
				seriesInstanceUid: string | null;
				projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
				preferredLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
			};
		};
		toolStateBundle: {
			warnings: string[];
			nextAction: string;
			target: "external_viewer" | "cornerstone3d" | "ohif" | "generic_json";
			tools: {
				mode: "active" | "passive" | "enabled" | "disabled";
				crmTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis" | "implant_library"
					| "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area" | "measure_volume" | "note";
				targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
					| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
				shortcut: string | null;
				reason: string;
			}[];
			resourcePolicy: {
				nextAction: string;
				estimatedMemoryMb: number;
				requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
				maxClientSlices: number;
				thumbnailFirst: boolean;
				downsampleRecommended: boolean;
				cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
				safetyCaps: string[];
			};
			renderPlan: {
				gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
				textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
				qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
				downsampleFactor: number;
				targetSliceBatch: number;
				maxTextureEdge: number | null;
				max3dTextureEdge: number | null;
				estimatedGpuMemoryMb: number;
				useWebWorker: boolean;
				useOffscreenCanvas: boolean;
				interactionBudgetMs: number;
				firstPaintStrategy: string;
				warnings: string[];
				nextAction: string;
				memoryBudgetClass?: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation" | undefined;
				hardwareQualityWeight?: number | undefined;
				progressiveSliceWindowCap?: number | undefined;
				diagnosticPixelPolicy?: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review" | undefined;
			} | null;
			version: "dental-crm-dicom-tool-state-v1";
			generatedAt: string;
			viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
			annotations: {
				warnings: string[];
				type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
				id: string;
				label: string;
				measurement: {
					value: number | null;
					unit: string | null;
				};
				note: string | null;
				toothCode: string | null;
				points: {
					plane: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
					world: [number, number, number];
					canvas: [number, number] | null;
					sourceIndex: number;
				}[];
				viewportId: string;
				referencedImageId: string | null;
				targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
					| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
				sourceAnnotationId: string;
				frameOfReferenceUid: string | null;
				locked: boolean;
				needsReview: boolean;
				semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
			}[];
			seriesRef: {
				studyInstanceUid: string | null;
				seriesInstanceUid: string | null;
				firstFilePath: string | null;
				sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
				sourceName: string;
				cornerstoneVolumeId: string | null;
			};
			adapterHints: {
				cornerstone3d: {
					toolGroupId: string;
					renderingEngineId: string;
					volumeId: string | null;
					viewportIds: string[];
				};
				ohif: {
					measurementSourceName: string;
					displaySetInstanceUid: string | null;
					hangingProtocolStage: string;
				};
			};
			viewports: {
				projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
				zoom: number;
				crosshair: boolean;
				windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
				windowCenter: number | null;
				windowWidth: number | null;
				rotationDeg: number;
				axisDeg: number;
				slabMm: number;
				linkedPlanes: boolean;
				volumeId: string | null;
				viewportId: string;
				viewportType: "stack" | "volume" | "derived";
				referencedImageId: string | null;
				sliceIndex?: number | null | undefined;
			}[];
			planningTasks: {
				warnings: string[];
				status: "ready" | "blocked" | "active";
				id: string;
				kind: "panoramic_reconstruction" | "area_roi" | "volume_roi" | "implant_axis" | "implant_library" | "nerve_canal" | "bone_density_probe"
					| "surgical_guide" | "cross_section_curve" | "distance_measurement" | "angle_measurement";
				projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
				windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
				axisDeg: number;
				slabMm: number;
				targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
					| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
				reason: string;
				title: string;
				requiresVolume: boolean;
				outputUnit: string | null;
				implantPlan?: {
					itemId: string;
					system: string;
					line: string;
					diameterMm: number;
					lengthMm: number;
					platform: string;
					indication: string;
					selectedAt?: string | null | undefined;
				} | null | undefined;
			}[];
			exportHints: string[];
			activeQuickActionId?: string | null | undefined;
			implantPlan?: {
				itemId: string;
				system: string;
				line: string;
				diameterMm: number;
				lengthMm: number;
				platform: string;
				indication: string;
				selectedAt?: string | null | undefined;
			} | null | undefined;
		};
		doctorBlocking: boolean;
	};
	clientSavedAt: string | null;
	serverSavedAt: string;
};

export const saveDicomWorkbenchBundleRequestSchema: z.ZodType<SaveDicomWorkbenchBundleRequest, z.ZodTypeDef, SaveDicomWorkbenchBundleRequestInput> = z.object({
	manifest: dicomViewerWorkbenchManifestResponseSchema,
	clientSavedAt: z.string().nullable().optional(),
	seriesKey: z.string().min(1).max(1000).optional(),
}).strict();

export type SaveDicomWorkbenchBundleRequest = {
	manifest: {
		warnings: string[];
		nextAction: string;
		version: "dental-crm-dicom-workbench-v1";
		generatedAt: string;
		readiness: {
			warnings: string[];
			nextAction: string;
			requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
			renderPlan: {
				gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
				textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
				qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
				downsampleFactor: number;
				targetSliceBatch: number;
				maxTextureEdge: number | null;
				max3dTextureEdge: number | null;
				estimatedGpuMemoryMb: number;
				memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
				hardwareQualityWeight: number;
				progressiveSliceWindowCap: number;
				diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
				useWebWorker: boolean;
				useOffscreenCanvas: boolean;
				interactionBudgetMs: number;
				firstPaintStrategy: string;
				warnings: string[];
				nextAction: string;
			};
			detectedTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
			effectiveLoadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
			runtimeProfile: {
				warnings: string[];
				nextAction: string;
				label: string;
				surface: "unknown" | "mobile_web" | "tablet_web" | "desktop_web" | "desktop_app";
				networkMode: "online" | "offline_local" | "offline_remote_blocked";
				executionLane: "metadata_only" | "external_or_local_viewer" | "browser_preview" | "browser_mpr" | "desktop_app_mpr";
				mobileConstrained: boolean;
				desktopAppPreferred: boolean;
				canUseLocalFiles: boolean;
				canUseRemoteArchive: boolean;
				canUseBrowserMpr: boolean;
			};
			readinessScore: number;
			canOpenInBrowser: boolean;
			shouldUseExternalViewer: boolean;
			checks: {
				status: "pass" | "warn" | "fail";
				nextAction: string;
				id: string;
				label: string;
				detail: string;
			}[];
		};
		renderCachePlan: {
			textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
			qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
			memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
			hardwareQualityWeight: number;
			progressiveSliceWindowCap: number;
			diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
			interactionBudgetMs: number;
			warnings: string[];
			nextAction: string;
			maxResidentSlices: number;
			workerCount: number;
			version: "dental-crm-dicom-render-cache-v1";
			generatedAt: string;
			activeSliceIndex: number;
			centerSliceIndex: number;
			firstWindowStart: number;
			firstWindowEnd: number;
			visibleSliceBudget: number;
			totalBatches: number;
			decodeConcurrency: number;
			uploadConcurrency: number;
			gpuMemoryBudgetMb: number;
			cpuMemoryBudgetMb: number;
			shouldPersistToIndexedDb: boolean;
			firstPaintBudgetMs: number;
			interactionPhases: {
				downsampleFactor: number;
				nextAction: string;
				id: "external_review" | "first_visible_slice" | "interactive_navigation" | "idle_refine";
				label: string;
				trigger: string;
				targetFrameMs: number;
				maxResidentSlices: number;
				workerCount: number;
			}[];
			progressiveStages: {
				nextAction: string;
				id: string;
				kind: "metadata_only" | "external_handoff" | "idle_refine" | "seed_slices" | "interleaved_decimation" | "active_window" | "adjacent_window";
				target: DicomRenderCacheTarget;
				blocking: boolean;
				priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
				sliceStart: number | null;
				sliceEnd: number | null;
				budgetMs: number;
				label: string;
				maxResidentSlices: number;
				requestPattern: "none" | "active_window" | "adjacent_window" | "center_first" | "interleaved" | "idle_full";
				cornerstoneRequestType: "none" | "external" | "prefetch" | "thumbnail" | "interaction" | "compute";
				cancelGroupId: string | null;
				requiresStageIds: string[];
				sliceOrder: number[];
				decimationFactor: number;
				offset: number;
			}[];
			tasks: {
				nextAction: string;
				id: string;
				kind: "metadata_index" | "thumbnail_first" | "fetch_slice_range" | "decode_slice_range" | "upload_texture_range"
					| "build_volume_texture" | "build_texture_brick" | "derive_mpr_plane" | "derive_panoramic_curve" | "persist_cache_index"
					| "external_handoff";
				target: DicomRenderCacheTarget;
				blocking: boolean;
				priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
				sliceStart: number | null;
				sliceEnd: number | null;
				projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
				estimatedMemoryMb: number;
				budgetMs: number;
				label: string;
			}[];
		};
		launchManifest: {
			warnings: string[];
			nextAction: string;
			studyInstanceUid: string | null;
			seriesInstanceUid: string | null;
			resourcePolicy: {
				nextAction: string;
				estimatedMemoryMb: number;
				requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
				maxClientSlices: number;
				thumbnailFirst: boolean;
				downsampleRecommended: boolean;
				cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
				safetyCaps: string[];
			};
			viewerState: {
				projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
				zoom: number;
				crosshair: boolean;
				mode: "photo" | "two_d" | "stack" | "mpr";
				activeTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis"
					| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area"
					| "measure_volume" | "note";
				activeQuickActionId: string | null;
				windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
				windowCenter: number | null;
				windowWidth: number | null;
				brightness: number;
				contrast: number;
				inverted: boolean;
				rotationDeg: number;
				flipHorizontal: boolean;
				panX: number;
				panY: number;
				sliceIndex: number | null;
				axisDeg: number;
				slabMm: number;
				linkedPlanes: boolean;
				implantPlan: {
					itemId: string;
					system: string;
					line: string;
					diameterMm: number;
					lengthMm: number;
					platform: string;
					indication: string;
					selectedAt: string | null;
				} | null;
			} | null;
			viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
			annotations: {
				type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
				id: string;
				label: string;
				note: string | null;
				toothCode: string | null;
				points: {
					x: number;
					y: number;
					z?: number | null | undefined;
					plane?: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null | undefined;
				}[];
				measurementValue: number | null;
				unit: string | null;
				createdByUserId: string | null;
				createdAt: string;
				updatedAt: string;
				semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
			}[];
			cornerstoneVolumeId: string | null;
			launchMode: "external_handoff" | "blocked" | "dicomweb_url" | "local_manifest";
			viewerUrl: string | null;
			dataSource: {
				kind: "none" | "external_viewer" | "dicomweb" | "local_files";
				studyInstanceUid: string | null;
				seriesInstanceUid: string | null;
				sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
				sourceName: string;
				qidoRoot: string | null;
				wadoRoot: string | null;
				stowRoot: string | null;
			};
			displaySetSelector: {
				studyInstanceUid: string | null;
				seriesInstanceUid: string | null;
				projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
				preferredLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
			};
		};
		toolStateBundle: {
			warnings: string[];
			nextAction: string;
			target: "external_viewer" | "cornerstone3d" | "ohif" | "generic_json";
			tools: {
				mode: "active" | "passive" | "enabled" | "disabled";
				crmTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis" | "implant_library"
					| "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area" | "measure_volume" | "note";
				targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
					| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
				shortcut: string | null;
				reason: string;
			}[];
			resourcePolicy: {
				nextAction: string;
				estimatedMemoryMb: number;
				requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
				maxClientSlices: number;
				thumbnailFirst: boolean;
				downsampleRecommended: boolean;
				cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
				safetyCaps: string[];
			};
			renderPlan: {
				gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
				textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
				qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
				downsampleFactor: number;
				targetSliceBatch: number;
				maxTextureEdge: number | null;
				max3dTextureEdge: number | null;
				estimatedGpuMemoryMb: number;
				memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
				hardwareQualityWeight: number;
				progressiveSliceWindowCap: number;
				diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
				useWebWorker: boolean;
				useOffscreenCanvas: boolean;
				interactionBudgetMs: number;
				firstPaintStrategy: string;
				warnings: string[];
				nextAction: string;
			} | null;
			activeQuickActionId: string | null;
			implantPlan: {
				itemId: string;
				system: string;
				line: string;
				diameterMm: number;
				lengthMm: number;
				platform: string;
				indication: string;
				selectedAt: string | null;
			} | null;
			version: "dental-crm-dicom-tool-state-v1";
			generatedAt: string;
			viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
			annotations: {
				warnings: string[];
				type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
				id: string;
				label: string;
				measurement: {
					value: number | null;
					unit: string | null;
				};
				note: string | null;
				toothCode: string | null;
				points: {
					plane: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
					world: [number, number, number];
					canvas: [number, number] | null;
					sourceIndex: number;
				}[];
				viewportId: string;
				referencedImageId: string | null;
				targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
					| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
				sourceAnnotationId: string;
				frameOfReferenceUid: string | null;
				locked: boolean;
				needsReview: boolean;
				semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
			}[];
			seriesRef: {
				studyInstanceUid: string | null;
				seriesInstanceUid: string | null;
				firstFilePath: string | null;
				sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
				sourceName: string;
				cornerstoneVolumeId: string | null;
			};
			adapterHints: {
				cornerstone3d: {
					toolGroupId: string;
					renderingEngineId: string;
					volumeId: string | null;
					viewportIds: string[];
				};
				ohif: {
					measurementSourceName: string;
					displaySetInstanceUid: string | null;
					hangingProtocolStage: string;
				};
			};
			viewports: {
				projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
				zoom: number;
				crosshair: boolean;
				windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
				windowCenter: number | null;
				windowWidth: number | null;
				rotationDeg: number;
				sliceIndex: number | null;
				axisDeg: number;
				slabMm: number;
				linkedPlanes: boolean;
				volumeId: string | null;
				viewportId: string;
				viewportType: "stack" | "volume" | "derived";
				referencedImageId: string | null;
			}[];
			planningTasks: {
				warnings: string[];
				status: "ready" | "blocked" | "active";
				id: string;
				kind: "panoramic_reconstruction" | "area_roi" | "volume_roi" | "implant_axis" | "implant_library" | "nerve_canal" | "bone_density_probe"
					| "surgical_guide" | "cross_section_curve" | "distance_measurement" | "angle_measurement";
				projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
				windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
				axisDeg: number;
				slabMm: number;
				implantPlan: {
					itemId: string;
					system: string;
					line: string;
					diameterMm: number;
					lengthMm: number;
					platform: string;
					indication: string;
					selectedAt: string | null;
				} | null;
				targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
					| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
				reason: string;
				title: string;
				requiresVolume: boolean;
				outputUnit: string | null;
			}[];
			exportHints: string[];
		};
		doctorBlocking: boolean;
	};
	seriesKey?: string | undefined;
	clientSavedAt?: string | null | undefined;
};
export type SaveDicomWorkbenchBundleRequestInput = {
	manifest: {
		warnings: string[];
		nextAction: string;
		version: "dental-crm-dicom-workbench-v1";
		generatedAt: string;
		readiness: {
			warnings: string[];
			nextAction: string;
			requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
			renderPlan: {
				gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
				textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
				qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
				downsampleFactor: number;
				targetSliceBatch: number;
				maxTextureEdge: number | null;
				max3dTextureEdge: number | null;
				estimatedGpuMemoryMb: number;
				useWebWorker: boolean;
				useOffscreenCanvas: boolean;
				interactionBudgetMs: number;
				firstPaintStrategy: string;
				warnings: string[];
				nextAction: string;
				memoryBudgetClass?: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation" | undefined;
				hardwareQualityWeight?: number | undefined;
				progressiveSliceWindowCap?: number | undefined;
				diagnosticPixelPolicy?: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review" | undefined;
			};
			detectedTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
			effectiveLoadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
			runtimeProfile: {
				warnings: string[];
				nextAction: string;
				label: string;
				surface: "unknown" | "mobile_web" | "tablet_web" | "desktop_web" | "desktop_app";
				networkMode: "online" | "offline_local" | "offline_remote_blocked";
				executionLane: "metadata_only" | "external_or_local_viewer" | "browser_preview" | "browser_mpr" | "desktop_app_mpr";
				mobileConstrained: boolean;
				desktopAppPreferred: boolean;
				canUseLocalFiles: boolean;
				canUseRemoteArchive: boolean;
				canUseBrowserMpr: boolean;
			};
			readinessScore: number;
			canOpenInBrowser: boolean;
			shouldUseExternalViewer: boolean;
			checks: {
				status: "pass" | "warn" | "fail";
				nextAction: string;
				id: string;
				label: string;
				detail: string;
			}[];
		};
		renderCachePlan: {
			textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
			qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
			memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
			hardwareQualityWeight: number;
			progressiveSliceWindowCap: number;
			diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
			interactionBudgetMs: number;
			warnings: string[];
			nextAction: string;
			maxResidentSlices: number;
			workerCount: number;
			version: "dental-crm-dicom-render-cache-v1";
			generatedAt: string;
			activeSliceIndex: number;
			centerSliceIndex: number;
			firstWindowStart: number;
			firstWindowEnd: number;
			visibleSliceBudget: number;
			totalBatches: number;
			decodeConcurrency: number;
			uploadConcurrency: number;
			gpuMemoryBudgetMb: number;
			cpuMemoryBudgetMb: number;
			shouldPersistToIndexedDb: boolean;
			firstPaintBudgetMs: number;
			interactionPhases: {
				downsampleFactor: number;
				nextAction: string;
				id: "external_review" | "first_visible_slice" | "interactive_navigation" | "idle_refine";
				label: string;
				trigger: string;
				targetFrameMs: number;
				maxResidentSlices: number;
				workerCount: number;
			}[];
			progressiveStages: {
				nextAction: string;
				id: string;
				kind: "metadata_only" | "external_handoff" | "idle_refine" | "seed_slices" | "interleaved_decimation" | "active_window" | "adjacent_window";
				target: DicomRenderCacheTarget;
				blocking: boolean;
				priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
				sliceStart: number | null;
				sliceEnd: number | null;
				budgetMs: number;
				label: string;
				maxResidentSlices: number;
				requestPattern: "none" | "active_window" | "adjacent_window" | "center_first" | "interleaved" | "idle_full";
				cornerstoneRequestType: "none" | "external" | "prefetch" | "thumbnail" | "interaction" | "compute";
				cancelGroupId: string | null;
				requiresStageIds: string[];
				sliceOrder: number[];
				decimationFactor: number;
				offset: number;
			}[];
			tasks: {
				nextAction: string;
				id: string;
				kind: "metadata_index" | "thumbnail_first" | "fetch_slice_range" | "decode_slice_range" | "upload_texture_range"
					| "build_volume_texture" | "build_texture_brick" | "derive_mpr_plane" | "derive_panoramic_curve" | "persist_cache_index"
					| "external_handoff";
				target: DicomRenderCacheTarget;
				blocking: boolean;
				priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
				sliceStart: number | null;
				sliceEnd: number | null;
				projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
				estimatedMemoryMb: number;
				budgetMs: number;
				label: string;
			}[];
		};
		launchManifest: {
			warnings: string[];
			nextAction: string;
			studyInstanceUid: string | null;
			seriesInstanceUid: string | null;
			resourcePolicy: {
				nextAction: string;
				estimatedMemoryMb: number;
				requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
				maxClientSlices: number;
				thumbnailFirst: boolean;
				downsampleRecommended: boolean;
				cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
				safetyCaps: string[];
			};
			viewerState: {
				projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
				zoom: number;
				crosshair: boolean;
				mode: "photo" | "two_d" | "stack" | "mpr";
				activeTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis"
					| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area"
					| "measure_volume" | "note";
				windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
				windowCenter: number | null;
				windowWidth: number | null;
				brightness: number;
				contrast: number;
				inverted: boolean;
				rotationDeg: number;
				flipHorizontal: boolean;
				panX: number;
				panY: number;
				axisDeg: number;
				slabMm: number;
				linkedPlanes: boolean;
				activeQuickActionId?: string | null | undefined;
				sliceIndex?: number | null | undefined;
				implantPlan?: {
					itemId: string;
					system: string;
					line: string;
					diameterMm: number;
					lengthMm: number;
					platform: string;
					indication: string;
					selectedAt?: string | null | undefined;
				} | null | undefined;
			} | null;
			viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
			annotations: {
				type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
				id: string;
				label: string;
				note: string | null;
				toothCode: string | null;
				points: {
					x: number;
					y: number;
					z?: number | null | undefined;
					plane?: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null | undefined;
				}[];
				measurementValue: number | null;
				unit: string | null;
				createdByUserId: string | null;
				createdAt: string;
				updatedAt: string;
				semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
			}[];
			cornerstoneVolumeId: string | null;
			launchMode: "external_handoff" | "blocked" | "dicomweb_url" | "local_manifest";
			viewerUrl: string | null;
			dataSource: {
				kind: "none" | "external_viewer" | "dicomweb" | "local_files";
				studyInstanceUid: string | null;
				seriesInstanceUid: string | null;
				sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
				sourceName: string;
				qidoRoot: string | null;
				wadoRoot: string | null;
				stowRoot: string | null;
			};
			displaySetSelector: {
				studyInstanceUid: string | null;
				seriesInstanceUid: string | null;
				projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
				preferredLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
			};
		};
		toolStateBundle: {
			warnings: string[];
			nextAction: string;
			target: "external_viewer" | "cornerstone3d" | "ohif" | "generic_json";
			tools: {
				mode: "active" | "passive" | "enabled" | "disabled";
				crmTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis" | "implant_library"
					| "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area" | "measure_volume" | "note";
				targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
					| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
				shortcut: string | null;
				reason: string;
			}[];
			resourcePolicy: {
				nextAction: string;
				estimatedMemoryMb: number;
				requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
				maxClientSlices: number;
				thumbnailFirst: boolean;
				downsampleRecommended: boolean;
				cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
				safetyCaps: string[];
			};
			renderPlan: {
				gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
				textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
				qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
				downsampleFactor: number;
				targetSliceBatch: number;
				maxTextureEdge: number | null;
				max3dTextureEdge: number | null;
				estimatedGpuMemoryMb: number;
				useWebWorker: boolean;
				useOffscreenCanvas: boolean;
				interactionBudgetMs: number;
				firstPaintStrategy: string;
				warnings: string[];
				nextAction: string;
				memoryBudgetClass?: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation" | undefined;
				hardwareQualityWeight?: number | undefined;
				progressiveSliceWindowCap?: number | undefined;
				diagnosticPixelPolicy?: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review" | undefined;
			} | null;
			version: "dental-crm-dicom-tool-state-v1";
			generatedAt: string;
			viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
			annotations: {
				warnings: string[];
				type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
				id: string;
				label: string;
				measurement: {
					value: number | null;
					unit: string | null;
				};
				note: string | null;
				toothCode: string | null;
				points: {
					plane: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
					world: [number, number, number];
					canvas: [number, number] | null;
					sourceIndex: number;
				}[];
				viewportId: string;
				referencedImageId: string | null;
				targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
					| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
				sourceAnnotationId: string;
				frameOfReferenceUid: string | null;
				locked: boolean;
				needsReview: boolean;
				semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
			}[];
			seriesRef: {
				studyInstanceUid: string | null;
				seriesInstanceUid: string | null;
				firstFilePath: string | null;
				sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
				sourceName: string;
				cornerstoneVolumeId: string | null;
			};
			adapterHints: {
				cornerstone3d: {
					toolGroupId: string;
					renderingEngineId: string;
					volumeId: string | null;
					viewportIds: string[];
				};
				ohif: {
					measurementSourceName: string;
					displaySetInstanceUid: string | null;
					hangingProtocolStage: string;
				};
			};
			viewports: {
				projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
				zoom: number;
				crosshair: boolean;
				windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
				windowCenter: number | null;
				windowWidth: number | null;
				rotationDeg: number;
				axisDeg: number;
				slabMm: number;
				linkedPlanes: boolean;
				volumeId: string | null;
				viewportId: string;
				viewportType: "stack" | "volume" | "derived";
				referencedImageId: string | null;
				sliceIndex?: number | null | undefined;
			}[];
			planningTasks: {
				warnings: string[];
				status: "ready" | "blocked" | "active";
				id: string;
				kind: "panoramic_reconstruction" | "area_roi" | "volume_roi" | "implant_axis" | "implant_library" | "nerve_canal" | "bone_density_probe"
					| "surgical_guide" | "cross_section_curve" | "distance_measurement" | "angle_measurement";
				projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
				windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
				axisDeg: number;
				slabMm: number;
				targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
					| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
				reason: string;
				title: string;
				requiresVolume: boolean;
				outputUnit: string | null;
				implantPlan?: {
					itemId: string;
					system: string;
					line: string;
					diameterMm: number;
					lengthMm: number;
					platform: string;
					indication: string;
					selectedAt?: string | null | undefined;
				} | null | undefined;
			}[];
			exportHints: string[];
			activeQuickActionId?: string | null | undefined;
			implantPlan?: {
				itemId: string;
				system: string;
				line: string;
				diameterMm: number;
				lengthMm: number;
				platform: string;
				indication: string;
				selectedAt?: string | null | undefined;
			} | null | undefined;
		};
		doctorBlocking: boolean;
	};
	seriesKey?: string | undefined;
	clientSavedAt?: string | null | undefined;
};

export const dicomWorkbenchBundleResponseSchema: z.ZodType<DicomWorkbenchBundleResponse, z.ZodTypeDef, DicomWorkbenchBundleResponseInput> = z.object({
	bundle: dicomWorkbenchBundleSchema,
	warnings: z.array(z.string()),
}).strict();

export type DicomWorkbenchBundleResponse = {
	warnings: string[];
	bundle: {
		warnings: string[];
		id: string;
		patientId: string | null;
		studyInstanceUid: string | null;
		seriesInstanceUid: string | null;
		sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
		sourceName: string;
		createdAt: string;
		updatedAt: string;
		organizationId: string;
		seriesKey: string;
		pixelPolicy: "metadata_and_tool_state_only_no_pixels";
		manifest: {
			warnings: string[];
			nextAction: string;
			version: "dental-crm-dicom-workbench-v1";
			generatedAt: string;
			readiness: {
				warnings: string[];
				nextAction: string;
				requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				renderPlan: {
					gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
					textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
					qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
					downsampleFactor: number;
					targetSliceBatch: number;
					maxTextureEdge: number | null;
					max3dTextureEdge: number | null;
					estimatedGpuMemoryMb: number;
					memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
					hardwareQualityWeight: number;
					progressiveSliceWindowCap: number;
					diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
					useWebWorker: boolean;
					useOffscreenCanvas: boolean;
					interactionBudgetMs: number;
					firstPaintStrategy: string;
					warnings: string[];
					nextAction: string;
				};
				detectedTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				effectiveLoadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
				runtimeProfile: {
					warnings: string[];
					nextAction: string;
					label: string;
					surface: "unknown" | "mobile_web" | "tablet_web" | "desktop_web" | "desktop_app";
					networkMode: "online" | "offline_local" | "offline_remote_blocked";
					executionLane: "metadata_only" | "external_or_local_viewer" | "browser_preview" | "browser_mpr" | "desktop_app_mpr";
					mobileConstrained: boolean;
					desktopAppPreferred: boolean;
					canUseLocalFiles: boolean;
					canUseRemoteArchive: boolean;
					canUseBrowserMpr: boolean;
				};
				readinessScore: number;
				canOpenInBrowser: boolean;
				shouldUseExternalViewer: boolean;
				checks: {
					status: "pass" | "warn" | "fail";
					nextAction: string;
					id: string;
					label: string;
					detail: string;
				}[];
			};
			renderCachePlan: {
				textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
				qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
				memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
				hardwareQualityWeight: number;
				progressiveSliceWindowCap: number;
				diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
				interactionBudgetMs: number;
				warnings: string[];
				nextAction: string;
				maxResidentSlices: number;
				workerCount: number;
				version: "dental-crm-dicom-render-cache-v1";
				generatedAt: string;
				activeSliceIndex: number;
				centerSliceIndex: number;
				firstWindowStart: number;
				firstWindowEnd: number;
				visibleSliceBudget: number;
				totalBatches: number;
				decodeConcurrency: number;
				uploadConcurrency: number;
				gpuMemoryBudgetMb: number;
				cpuMemoryBudgetMb: number;
				shouldPersistToIndexedDb: boolean;
				firstPaintBudgetMs: number;
				interactionPhases: {
					downsampleFactor: number;
					nextAction: string;
					id: "external_review" | "first_visible_slice" | "interactive_navigation" | "idle_refine";
					label: string;
					trigger: string;
					targetFrameMs: number;
					maxResidentSlices: number;
					workerCount: number;
				}[];
				progressiveStages: {
					nextAction: string;
					id: string;
					kind: "metadata_only" | "external_handoff" | "idle_refine" | "seed_slices" | "interleaved_decimation" | "active_window" | "adjacent_window";
					target: DicomRenderCacheTarget;
					blocking: boolean;
					priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
					sliceStart: number | null;
					sliceEnd: number | null;
					budgetMs: number;
					label: string;
					maxResidentSlices: number;
					requestPattern: "none" | "active_window" | "adjacent_window" | "center_first" | "interleaved" | "idle_full";
					cornerstoneRequestType: "none" | "external" | "prefetch" | "thumbnail" | "interaction" | "compute";
					cancelGroupId: string | null;
					requiresStageIds: string[];
					sliceOrder: number[];
					decimationFactor: number;
					offset: number;
				}[];
				tasks: {
					nextAction: string;
					id: string;
					kind: "metadata_index" | "thumbnail_first" | "fetch_slice_range" | "decode_slice_range" | "upload_texture_range"
						| "build_volume_texture" | "build_texture_brick" | "derive_mpr_plane" | "derive_panoramic_curve" | "persist_cache_index"
						| "external_handoff";
					target: DicomRenderCacheTarget;
					blocking: boolean;
					priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
					sliceStart: number | null;
					sliceEnd: number | null;
					projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
					estimatedMemoryMb: number;
					budgetMs: number;
					label: string;
				}[];
			};
			launchManifest: {
				warnings: string[];
				nextAction: string;
				studyInstanceUid: string | null;
				seriesInstanceUid: string | null;
				resourcePolicy: {
					nextAction: string;
					estimatedMemoryMb: number;
					requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
					loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
					maxClientSlices: number;
					thumbnailFirst: boolean;
					downsampleRecommended: boolean;
					cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
					safetyCaps: string[];
				};
				viewerState: {
					projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
					zoom: number;
					crosshair: boolean;
					mode: "photo" | "two_d" | "stack" | "mpr";
					activeTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis"
						| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area"
						| "measure_volume" | "note";
					activeQuickActionId: string | null;
					windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
					windowCenter: number | null;
					windowWidth: number | null;
					brightness: number;
					contrast: number;
					inverted: boolean;
					rotationDeg: number;
					flipHorizontal: boolean;
					panX: number;
					panY: number;
					sliceIndex: number | null;
					axisDeg: number;
					slabMm: number;
					linkedPlanes: boolean;
					implantPlan: {
						itemId: string;
						system: string;
						line: string;
						diameterMm: number;
						lengthMm: number;
						platform: string;
						indication: string;
						selectedAt: string | null;
					} | null;
				} | null;
				viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
				annotations: {
					type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
					id: string;
					label: string;
					note: string | null;
					toothCode: string | null;
					points: {
						x: number;
						y: number;
						z?: number | null | undefined;
						plane?: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null | undefined;
					}[];
					measurementValue: number | null;
					unit: string | null;
					createdByUserId: string | null;
					createdAt: string;
					updatedAt: string;
					semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
				}[];
				cornerstoneVolumeId: string | null;
				launchMode: "external_handoff" | "blocked" | "dicomweb_url" | "local_manifest";
				viewerUrl: string | null;
				dataSource: {
					kind: "none" | "external_viewer" | "dicomweb" | "local_files";
					studyInstanceUid: string | null;
					seriesInstanceUid: string | null;
					sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
					sourceName: string;
					qidoRoot: string | null;
					wadoRoot: string | null;
					stowRoot: string | null;
				};
				displaySetSelector: {
					studyInstanceUid: string | null;
					seriesInstanceUid: string | null;
					projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
					preferredLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
				};
			};
			toolStateBundle: {
				warnings: string[];
				nextAction: string;
				target: "external_viewer" | "cornerstone3d" | "ohif" | "generic_json";
				tools: {
					mode: "active" | "passive" | "enabled" | "disabled";
					crmTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis"
						| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area"
						| "measure_volume" | "note";
					targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
						| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
					shortcut: string | null;
					reason: string;
				}[];
				resourcePolicy: {
					nextAction: string;
					estimatedMemoryMb: number;
					requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
					loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
					maxClientSlices: number;
					thumbnailFirst: boolean;
					downsampleRecommended: boolean;
					cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
					safetyCaps: string[];
				};
				renderPlan: {
					gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
					textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
					qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
					downsampleFactor: number;
					targetSliceBatch: number;
					maxTextureEdge: number | null;
					max3dTextureEdge: number | null;
					estimatedGpuMemoryMb: number;
					memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
					hardwareQualityWeight: number;
					progressiveSliceWindowCap: number;
					diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
					useWebWorker: boolean;
					useOffscreenCanvas: boolean;
					interactionBudgetMs: number;
					firstPaintStrategy: string;
					warnings: string[];
					nextAction: string;
				} | null;
				activeQuickActionId: string | null;
				implantPlan: {
					itemId: string;
					system: string;
					line: string;
					diameterMm: number;
					lengthMm: number;
					platform: string;
					indication: string;
					selectedAt: string | null;
				} | null;
				version: "dental-crm-dicom-tool-state-v1";
				generatedAt: string;
				viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
				annotations: {
					warnings: string[];
					type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
					id: string;
					label: string;
					measurement: {
						value: number | null;
						unit: string | null;
					};
					note: string | null;
					toothCode: string | null;
					points: {
						plane: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
						world: [number, number, number];
						canvas: [number, number] | null;
						sourceIndex: number;
					}[];
					viewportId: string;
					referencedImageId: string | null;
					targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
						| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
					sourceAnnotationId: string;
					frameOfReferenceUid: string | null;
					locked: boolean;
					needsReview: boolean;
					semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
				}[];
				seriesRef: {
					studyInstanceUid: string | null;
					seriesInstanceUid: string | null;
					firstFilePath: string | null;
					sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
					sourceName: string;
					cornerstoneVolumeId: string | null;
				};
				adapterHints: {
					cornerstone3d: {
						toolGroupId: string;
						renderingEngineId: string;
						volumeId: string | null;
						viewportIds: string[];
					};
					ohif: {
						measurementSourceName: string;
						displaySetInstanceUid: string | null;
						hangingProtocolStage: string;
					};
				};
				viewports: {
					projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
					zoom: number;
					crosshair: boolean;
					windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
					windowCenter: number | null;
					windowWidth: number | null;
					rotationDeg: number;
					sliceIndex: number | null;
					axisDeg: number;
					slabMm: number;
					linkedPlanes: boolean;
					volumeId: string | null;
					viewportId: string;
					viewportType: "stack" | "volume" | "derived";
					referencedImageId: string | null;
				}[];
				planningTasks: {
					warnings: string[];
					status: "ready" | "blocked" | "active";
					id: string;
					kind: "panoramic_reconstruction" | "area_roi" | "volume_roi" | "implant_axis" | "implant_library" | "nerve_canal"
						| "bone_density_probe" | "surgical_guide" | "cross_section_curve" | "distance_measurement" | "angle_measurement";
					projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
					windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
					axisDeg: number;
					slabMm: number;
					implantPlan: {
						itemId: string;
						system: string;
						line: string;
						diameterMm: number;
						lengthMm: number;
						platform: string;
						indication: string;
						selectedAt: string | null;
					} | null;
					targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
						| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
					reason: string;
					title: string;
					requiresVolume: boolean;
					outputUnit: string | null;
				}[];
				exportHints: string[];
			};
			doctorBlocking: boolean;
		};
		clientSavedAt: string | null;
		serverSavedAt: string;
	};
};
export type DicomWorkbenchBundleResponseInput = {
	warnings: string[];
	bundle: {
		warnings: string[];
		id: string;
		patientId: string | null;
		studyInstanceUid: string | null;
		seriesInstanceUid: string | null;
		sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
		sourceName: string;
		createdAt: string;
		updatedAt: string;
		organizationId: string;
		seriesKey: string;
		pixelPolicy: "metadata_and_tool_state_only_no_pixels";
		manifest: {
			warnings: string[];
			nextAction: string;
			version: "dental-crm-dicom-workbench-v1";
			generatedAt: string;
			readiness: {
				warnings: string[];
				nextAction: string;
				requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				renderPlan: {
					gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
					textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
					qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
					downsampleFactor: number;
					targetSliceBatch: number;
					maxTextureEdge: number | null;
					max3dTextureEdge: number | null;
					estimatedGpuMemoryMb: number;
					useWebWorker: boolean;
					useOffscreenCanvas: boolean;
					interactionBudgetMs: number;
					firstPaintStrategy: string;
					warnings: string[];
					nextAction: string;
					memoryBudgetClass?: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation" | undefined;
					hardwareQualityWeight?: number | undefined;
					progressiveSliceWindowCap?: number | undefined;
					diagnosticPixelPolicy?: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review" | undefined;
				};
				detectedTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				effectiveLoadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
				runtimeProfile: {
					warnings: string[];
					nextAction: string;
					label: string;
					surface: "unknown" | "mobile_web" | "tablet_web" | "desktop_web" | "desktop_app";
					networkMode: "online" | "offline_local" | "offline_remote_blocked";
					executionLane: "metadata_only" | "external_or_local_viewer" | "browser_preview" | "browser_mpr" | "desktop_app_mpr";
					mobileConstrained: boolean;
					desktopAppPreferred: boolean;
					canUseLocalFiles: boolean;
					canUseRemoteArchive: boolean;
					canUseBrowserMpr: boolean;
				};
				readinessScore: number;
				canOpenInBrowser: boolean;
				shouldUseExternalViewer: boolean;
				checks: {
					status: "pass" | "warn" | "fail";
					nextAction: string;
					id: string;
					label: string;
					detail: string;
				}[];
			};
			renderCachePlan: {
				textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
				qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
				memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
				hardwareQualityWeight: number;
				progressiveSliceWindowCap: number;
				diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
				interactionBudgetMs: number;
				warnings: string[];
				nextAction: string;
				maxResidentSlices: number;
				workerCount: number;
				version: "dental-crm-dicom-render-cache-v1";
				generatedAt: string;
				activeSliceIndex: number;
				centerSliceIndex: number;
				firstWindowStart: number;
				firstWindowEnd: number;
				visibleSliceBudget: number;
				totalBatches: number;
				decodeConcurrency: number;
				uploadConcurrency: number;
				gpuMemoryBudgetMb: number;
				cpuMemoryBudgetMb: number;
				shouldPersistToIndexedDb: boolean;
				firstPaintBudgetMs: number;
				interactionPhases: {
					downsampleFactor: number;
					nextAction: string;
					id: "external_review" | "first_visible_slice" | "interactive_navigation" | "idle_refine";
					label: string;
					trigger: string;
					targetFrameMs: number;
					maxResidentSlices: number;
					workerCount: number;
				}[];
				progressiveStages: {
					nextAction: string;
					id: string;
					kind: "metadata_only" | "external_handoff" | "idle_refine" | "seed_slices" | "interleaved_decimation" | "active_window" | "adjacent_window";
					target: DicomRenderCacheTarget;
					blocking: boolean;
					priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
					sliceStart: number | null;
					sliceEnd: number | null;
					budgetMs: number;
					label: string;
					maxResidentSlices: number;
					requestPattern: "none" | "active_window" | "adjacent_window" | "center_first" | "interleaved" | "idle_full";
					cornerstoneRequestType: "none" | "external" | "prefetch" | "thumbnail" | "interaction" | "compute";
					cancelGroupId: string | null;
					requiresStageIds: string[];
					sliceOrder: number[];
					decimationFactor: number;
					offset: number;
				}[];
				tasks: {
					nextAction: string;
					id: string;
					kind: "metadata_index" | "thumbnail_first" | "fetch_slice_range" | "decode_slice_range" | "upload_texture_range"
						| "build_volume_texture" | "build_texture_brick" | "derive_mpr_plane" | "derive_panoramic_curve" | "persist_cache_index"
						| "external_handoff";
					target: DicomRenderCacheTarget;
					blocking: boolean;
					priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
					sliceStart: number | null;
					sliceEnd: number | null;
					projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
					estimatedMemoryMb: number;
					budgetMs: number;
					label: string;
				}[];
			};
			launchManifest: {
				warnings: string[];
				nextAction: string;
				studyInstanceUid: string | null;
				seriesInstanceUid: string | null;
				resourcePolicy: {
					nextAction: string;
					estimatedMemoryMb: number;
					requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
					loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
					maxClientSlices: number;
					thumbnailFirst: boolean;
					downsampleRecommended: boolean;
					cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
					safetyCaps: string[];
				};
				viewerState: {
					projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
					zoom: number;
					crosshair: boolean;
					mode: "photo" | "two_d" | "stack" | "mpr";
					activeTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis"
						| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area"
						| "measure_volume" | "note";
					windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
					windowCenter: number | null;
					windowWidth: number | null;
					brightness: number;
					contrast: number;
					inverted: boolean;
					rotationDeg: number;
					flipHorizontal: boolean;
					panX: number;
					panY: number;
					axisDeg: number;
					slabMm: number;
					linkedPlanes: boolean;
					activeQuickActionId?: string | null | undefined;
					sliceIndex?: number | null | undefined;
					implantPlan?: {
						itemId: string;
						system: string;
						line: string;
						diameterMm: number;
						lengthMm: number;
						platform: string;
						indication: string;
						selectedAt?: string | null | undefined;
					} | null | undefined;
				} | null;
				viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
				annotations: {
					type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
					id: string;
					label: string;
					note: string | null;
					toothCode: string | null;
					points: {
						x: number;
						y: number;
						z?: number | null | undefined;
						plane?: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null | undefined;
					}[];
					measurementValue: number | null;
					unit: string | null;
					createdByUserId: string | null;
					createdAt: string;
					updatedAt: string;
					semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
				}[];
				cornerstoneVolumeId: string | null;
				launchMode: "external_handoff" | "blocked" | "dicomweb_url" | "local_manifest";
				viewerUrl: string | null;
				dataSource: {
					kind: "none" | "external_viewer" | "dicomweb" | "local_files";
					studyInstanceUid: string | null;
					seriesInstanceUid: string | null;
					sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
					sourceName: string;
					qidoRoot: string | null;
					wadoRoot: string | null;
					stowRoot: string | null;
				};
				displaySetSelector: {
					studyInstanceUid: string | null;
					seriesInstanceUid: string | null;
					projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
					preferredLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
				};
			};
			toolStateBundle: {
				warnings: string[];
				nextAction: string;
				target: "external_viewer" | "cornerstone3d" | "ohif" | "generic_json";
				tools: {
					mode: "active" | "passive" | "enabled" | "disabled";
					crmTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis"
						| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area"
						| "measure_volume" | "note";
					targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
						| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
					shortcut: string | null;
					reason: string;
				}[];
				resourcePolicy: {
					nextAction: string;
					estimatedMemoryMb: number;
					requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
					loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
					maxClientSlices: number;
					thumbnailFirst: boolean;
					downsampleRecommended: boolean;
					cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
					safetyCaps: string[];
				};
				renderPlan: {
					gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
					textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
					qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
					downsampleFactor: number;
					targetSliceBatch: number;
					maxTextureEdge: number | null;
					max3dTextureEdge: number | null;
					estimatedGpuMemoryMb: number;
					useWebWorker: boolean;
					useOffscreenCanvas: boolean;
					interactionBudgetMs: number;
					firstPaintStrategy: string;
					warnings: string[];
					nextAction: string;
					memoryBudgetClass?: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation" | undefined;
					hardwareQualityWeight?: number | undefined;
					progressiveSliceWindowCap?: number | undefined;
					diagnosticPixelPolicy?: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review" | undefined;
				} | null;
				version: "dental-crm-dicom-tool-state-v1";
				generatedAt: string;
				viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
				annotations: {
					warnings: string[];
					type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
					id: string;
					label: string;
					measurement: {
						value: number | null;
						unit: string | null;
					};
					note: string | null;
					toothCode: string | null;
					points: {
						plane: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
						world: [number, number, number];
						canvas: [number, number] | null;
						sourceIndex: number;
					}[];
					viewportId: string;
					referencedImageId: string | null;
					targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
						| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
					sourceAnnotationId: string;
					frameOfReferenceUid: string | null;
					locked: boolean;
					needsReview: boolean;
					semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
				}[];
				seriesRef: {
					studyInstanceUid: string | null;
					seriesInstanceUid: string | null;
					firstFilePath: string | null;
					sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
					sourceName: string;
					cornerstoneVolumeId: string | null;
				};
				adapterHints: {
					cornerstone3d: {
						toolGroupId: string;
						renderingEngineId: string;
						volumeId: string | null;
						viewportIds: string[];
					};
					ohif: {
						measurementSourceName: string;
						displaySetInstanceUid: string | null;
						hangingProtocolStage: string;
					};
				};
				viewports: {
					projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
					zoom: number;
					crosshair: boolean;
					windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
					windowCenter: number | null;
					windowWidth: number | null;
					rotationDeg: number;
					axisDeg: number;
					slabMm: number;
					linkedPlanes: boolean;
					volumeId: string | null;
					viewportId: string;
					viewportType: "stack" | "volume" | "derived";
					referencedImageId: string | null;
					sliceIndex?: number | null | undefined;
				}[];
				planningTasks: {
					warnings: string[];
					status: "ready" | "blocked" | "active";
					id: string;
					kind: "panoramic_reconstruction" | "area_roi" | "volume_roi" | "implant_axis" | "implant_library" | "nerve_canal"
						| "bone_density_probe" | "surgical_guide" | "cross_section_curve" | "distance_measurement" | "angle_measurement";
					projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
					windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
					axisDeg: number;
					slabMm: number;
					targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
						| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
					reason: string;
					title: string;
					requiresVolume: boolean;
					outputUnit: string | null;
					implantPlan?: {
						itemId: string;
						system: string;
						line: string;
						diameterMm: number;
						lengthMm: number;
						platform: string;
						indication: string;
						selectedAt?: string | null | undefined;
					} | null | undefined;
				}[];
				exportHints: string[];
				activeQuickActionId?: string | null | undefined;
				implantPlan?: {
					itemId: string;
					system: string;
					line: string;
					diameterMm: number;
					lengthMm: number;
					platform: string;
					indication: string;
					selectedAt?: string | null | undefined;
				} | null | undefined;
			};
			doctorBlocking: boolean;
		};
		clientSavedAt: string | null;
		serverSavedAt: string;
	};
};

export const dicomWorkbenchBundleListResponseSchema: z.ZodType<DicomWorkbenchBundleListResponse, z.ZodTypeDef, DicomWorkbenchBundleListResponseInput> = z.object({
	bundles: z.array(dicomWorkbenchBundleSchema),
	total: z.number().int().nonnegative(),
	generatedAt: z.string(),
	warnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type DicomWorkbenchBundleListResponse = {
	warnings: string[];
	nextAction: string;
	generatedAt: string;
	bundles: {
		warnings: string[];
		id: string;
		patientId: string | null;
		studyInstanceUid: string | null;
		seriesInstanceUid: string | null;
		sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
		sourceName: string;
		createdAt: string;
		updatedAt: string;
		organizationId: string;
		seriesKey: string;
		pixelPolicy: "metadata_and_tool_state_only_no_pixels";
		manifest: {
			warnings: string[];
			nextAction: string;
			version: "dental-crm-dicom-workbench-v1";
			generatedAt: string;
			readiness: {
				warnings: string[];
				nextAction: string;
				requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				renderPlan: {
					gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
					textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
					qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
					downsampleFactor: number;
					targetSliceBatch: number;
					maxTextureEdge: number | null;
					max3dTextureEdge: number | null;
					estimatedGpuMemoryMb: number;
					memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
					hardwareQualityWeight: number;
					progressiveSliceWindowCap: number;
					diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
					useWebWorker: boolean;
					useOffscreenCanvas: boolean;
					interactionBudgetMs: number;
					firstPaintStrategy: string;
					warnings: string[];
					nextAction: string;
				};
				detectedTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				effectiveLoadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
				runtimeProfile: {
					warnings: string[];
					nextAction: string;
					label: string;
					surface: "unknown" | "mobile_web" | "tablet_web" | "desktop_web" | "desktop_app";
					networkMode: "online" | "offline_local" | "offline_remote_blocked";
					executionLane: "metadata_only" | "external_or_local_viewer" | "browser_preview" | "browser_mpr" | "desktop_app_mpr";
					mobileConstrained: boolean;
					desktopAppPreferred: boolean;
					canUseLocalFiles: boolean;
					canUseRemoteArchive: boolean;
					canUseBrowserMpr: boolean;
				};
				readinessScore: number;
				canOpenInBrowser: boolean;
				shouldUseExternalViewer: boolean;
				checks: {
					status: "pass" | "warn" | "fail";
					nextAction: string;
					id: string;
					label: string;
					detail: string;
				}[];
			};
			renderCachePlan: {
				textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
				qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
				memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
				hardwareQualityWeight: number;
				progressiveSliceWindowCap: number;
				diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
				interactionBudgetMs: number;
				warnings: string[];
				nextAction: string;
				maxResidentSlices: number;
				workerCount: number;
				version: "dental-crm-dicom-render-cache-v1";
				generatedAt: string;
				activeSliceIndex: number;
				centerSliceIndex: number;
				firstWindowStart: number;
				firstWindowEnd: number;
				visibleSliceBudget: number;
				totalBatches: number;
				decodeConcurrency: number;
				uploadConcurrency: number;
				gpuMemoryBudgetMb: number;
				cpuMemoryBudgetMb: number;
				shouldPersistToIndexedDb: boolean;
				firstPaintBudgetMs: number;
				interactionPhases: {
					downsampleFactor: number;
					nextAction: string;
					id: "external_review" | "first_visible_slice" | "interactive_navigation" | "idle_refine";
					label: string;
					trigger: string;
					targetFrameMs: number;
					maxResidentSlices: number;
					workerCount: number;
				}[];
				progressiveStages: {
					nextAction: string;
					id: string;
					kind: "metadata_only" | "external_handoff" | "idle_refine" | "seed_slices" | "interleaved_decimation" | "active_window" | "adjacent_window";
					target: DicomRenderCacheTarget;
					blocking: boolean;
					priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
					sliceStart: number | null;
					sliceEnd: number | null;
					budgetMs: number;
					label: string;
					maxResidentSlices: number;
					requestPattern: "none" | "active_window" | "adjacent_window" | "center_first" | "interleaved" | "idle_full";
					cornerstoneRequestType: "none" | "external" | "prefetch" | "thumbnail" | "interaction" | "compute";
					cancelGroupId: string | null;
					requiresStageIds: string[];
					sliceOrder: number[];
					decimationFactor: number;
					offset: number;
				}[];
				tasks: {
					nextAction: string;
					id: string;
					kind: "metadata_index" | "thumbnail_first" | "fetch_slice_range" | "decode_slice_range" | "upload_texture_range"
						| "build_volume_texture" | "build_texture_brick" | "derive_mpr_plane" | "derive_panoramic_curve" | "persist_cache_index"
						| "external_handoff";
					target: DicomRenderCacheTarget;
					blocking: boolean;
					priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
					sliceStart: number | null;
					sliceEnd: number | null;
					projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
					estimatedMemoryMb: number;
					budgetMs: number;
					label: string;
				}[];
			};
			launchManifest: {
				warnings: string[];
				nextAction: string;
				studyInstanceUid: string | null;
				seriesInstanceUid: string | null;
				resourcePolicy: {
					nextAction: string;
					estimatedMemoryMb: number;
					requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
					loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
					maxClientSlices: number;
					thumbnailFirst: boolean;
					downsampleRecommended: boolean;
					cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
					safetyCaps: string[];
				};
				viewerState: {
					projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
					zoom: number;
					crosshair: boolean;
					mode: "photo" | "two_d" | "stack" | "mpr";
					activeTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis"
						| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area"
						| "measure_volume" | "note";
					activeQuickActionId: string | null;
					windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
					windowCenter: number | null;
					windowWidth: number | null;
					brightness: number;
					contrast: number;
					inverted: boolean;
					rotationDeg: number;
					flipHorizontal: boolean;
					panX: number;
					panY: number;
					sliceIndex: number | null;
					axisDeg: number;
					slabMm: number;
					linkedPlanes: boolean;
					implantPlan: {
						itemId: string;
						system: string;
						line: string;
						diameterMm: number;
						lengthMm: number;
						platform: string;
						indication: string;
						selectedAt: string | null;
					} | null;
				} | null;
				viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
				annotations: {
					type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
					id: string;
					label: string;
					note: string | null;
					toothCode: string | null;
					points: {
						x: number;
						y: number;
						z?: number | null | undefined;
						plane?: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null | undefined;
					}[];
					measurementValue: number | null;
					unit: string | null;
					createdByUserId: string | null;
					createdAt: string;
					updatedAt: string;
					semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
				}[];
				cornerstoneVolumeId: string | null;
				launchMode: "external_handoff" | "blocked" | "dicomweb_url" | "local_manifest";
				viewerUrl: string | null;
				dataSource: {
					kind: "none" | "external_viewer" | "dicomweb" | "local_files";
					studyInstanceUid: string | null;
					seriesInstanceUid: string | null;
					sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
					sourceName: string;
					qidoRoot: string | null;
					wadoRoot: string | null;
					stowRoot: string | null;
				};
				displaySetSelector: {
					studyInstanceUid: string | null;
					seriesInstanceUid: string | null;
					projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
					preferredLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
				};
			};
			toolStateBundle: {
				warnings: string[];
				nextAction: string;
				target: "external_viewer" | "cornerstone3d" | "ohif" | "generic_json";
				tools: {
					mode: "active" | "passive" | "enabled" | "disabled";
					crmTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis"
						| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area"
						| "measure_volume" | "note";
					targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
						| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
					shortcut: string | null;
					reason: string;
				}[];
				resourcePolicy: {
					nextAction: string;
					estimatedMemoryMb: number;
					requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
					loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
					maxClientSlices: number;
					thumbnailFirst: boolean;
					downsampleRecommended: boolean;
					cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
					safetyCaps: string[];
				};
				renderPlan: {
					gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
					textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
					qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
					downsampleFactor: number;
					targetSliceBatch: number;
					maxTextureEdge: number | null;
					max3dTextureEdge: number | null;
					estimatedGpuMemoryMb: number;
					memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
					hardwareQualityWeight: number;
					progressiveSliceWindowCap: number;
					diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
					useWebWorker: boolean;
					useOffscreenCanvas: boolean;
					interactionBudgetMs: number;
					firstPaintStrategy: string;
					warnings: string[];
					nextAction: string;
				} | null;
				activeQuickActionId: string | null;
				implantPlan: {
					itemId: string;
					system: string;
					line: string;
					diameterMm: number;
					lengthMm: number;
					platform: string;
					indication: string;
					selectedAt: string | null;
				} | null;
				version: "dental-crm-dicom-tool-state-v1";
				generatedAt: string;
				viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
				annotations: {
					warnings: string[];
					type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
					id: string;
					label: string;
					measurement: {
						value: number | null;
						unit: string | null;
					};
					note: string | null;
					toothCode: string | null;
					points: {
						plane: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
						world: [number, number, number];
						canvas: [number, number] | null;
						sourceIndex: number;
					}[];
					viewportId: string;
					referencedImageId: string | null;
					targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
						| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
					sourceAnnotationId: string;
					frameOfReferenceUid: string | null;
					locked: boolean;
					needsReview: boolean;
					semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
				}[];
				seriesRef: {
					studyInstanceUid: string | null;
					seriesInstanceUid: string | null;
					firstFilePath: string | null;
					sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
					sourceName: string;
					cornerstoneVolumeId: string | null;
				};
				adapterHints: {
					cornerstone3d: {
						toolGroupId: string;
						renderingEngineId: string;
						volumeId: string | null;
						viewportIds: string[];
					};
					ohif: {
						measurementSourceName: string;
						displaySetInstanceUid: string | null;
						hangingProtocolStage: string;
					};
				};
				viewports: {
					projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
					zoom: number;
					crosshair: boolean;
					windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
					windowCenter: number | null;
					windowWidth: number | null;
					rotationDeg: number;
					sliceIndex: number | null;
					axisDeg: number;
					slabMm: number;
					linkedPlanes: boolean;
					volumeId: string | null;
					viewportId: string;
					viewportType: "stack" | "volume" | "derived";
					referencedImageId: string | null;
				}[];
				planningTasks: {
					warnings: string[];
					status: "ready" | "blocked" | "active";
					id: string;
					kind: "panoramic_reconstruction" | "area_roi" | "volume_roi" | "implant_axis" | "implant_library" | "nerve_canal"
						| "bone_density_probe" | "surgical_guide" | "cross_section_curve" | "distance_measurement" | "angle_measurement";
					projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
					windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
					axisDeg: number;
					slabMm: number;
					implantPlan: {
						itemId: string;
						system: string;
						line: string;
						diameterMm: number;
						lengthMm: number;
						platform: string;
						indication: string;
						selectedAt: string | null;
					} | null;
					targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
						| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
					reason: string;
					title: string;
					requiresVolume: boolean;
					outputUnit: string | null;
				}[];
				exportHints: string[];
			};
			doctorBlocking: boolean;
		};
		clientSavedAt: string | null;
		serverSavedAt: string;
	}[];
	total: number;
};
export type DicomWorkbenchBundleListResponseInput = {
	warnings: string[];
	nextAction: string;
	generatedAt: string;
	bundles: {
		warnings: string[];
		id: string;
		patientId: string | null;
		studyInstanceUid: string | null;
		seriesInstanceUid: string | null;
		sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
		sourceName: string;
		createdAt: string;
		updatedAt: string;
		organizationId: string;
		seriesKey: string;
		pixelPolicy: "metadata_and_tool_state_only_no_pixels";
		manifest: {
			warnings: string[];
			nextAction: string;
			version: "dental-crm-dicom-workbench-v1";
			generatedAt: string;
			readiness: {
				warnings: string[];
				nextAction: string;
				requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				renderPlan: {
					gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
					textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
					qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
					downsampleFactor: number;
					targetSliceBatch: number;
					maxTextureEdge: number | null;
					max3dTextureEdge: number | null;
					estimatedGpuMemoryMb: number;
					useWebWorker: boolean;
					useOffscreenCanvas: boolean;
					interactionBudgetMs: number;
					firstPaintStrategy: string;
					warnings: string[];
					nextAction: string;
					memoryBudgetClass?: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation" | undefined;
					hardwareQualityWeight?: number | undefined;
					progressiveSliceWindowCap?: number | undefined;
					diagnosticPixelPolicy?: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review" | undefined;
				};
				detectedTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				effectiveLoadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
				runtimeProfile: {
					warnings: string[];
					nextAction: string;
					label: string;
					surface: "unknown" | "mobile_web" | "tablet_web" | "desktop_web" | "desktop_app";
					networkMode: "online" | "offline_local" | "offline_remote_blocked";
					executionLane: "metadata_only" | "external_or_local_viewer" | "browser_preview" | "browser_mpr" | "desktop_app_mpr";
					mobileConstrained: boolean;
					desktopAppPreferred: boolean;
					canUseLocalFiles: boolean;
					canUseRemoteArchive: boolean;
					canUseBrowserMpr: boolean;
				};
				readinessScore: number;
				canOpenInBrowser: boolean;
				shouldUseExternalViewer: boolean;
				checks: {
					status: "pass" | "warn" | "fail";
					nextAction: string;
					id: string;
					label: string;
					detail: string;
				}[];
			};
			renderCachePlan: {
				textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
				qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
				memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
				hardwareQualityWeight: number;
				progressiveSliceWindowCap: number;
				diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
				interactionBudgetMs: number;
				warnings: string[];
				nextAction: string;
				maxResidentSlices: number;
				workerCount: number;
				version: "dental-crm-dicom-render-cache-v1";
				generatedAt: string;
				activeSliceIndex: number;
				centerSliceIndex: number;
				firstWindowStart: number;
				firstWindowEnd: number;
				visibleSliceBudget: number;
				totalBatches: number;
				decodeConcurrency: number;
				uploadConcurrency: number;
				gpuMemoryBudgetMb: number;
				cpuMemoryBudgetMb: number;
				shouldPersistToIndexedDb: boolean;
				firstPaintBudgetMs: number;
				interactionPhases: {
					downsampleFactor: number;
					nextAction: string;
					id: "external_review" | "first_visible_slice" | "interactive_navigation" | "idle_refine";
					label: string;
					trigger: string;
					targetFrameMs: number;
					maxResidentSlices: number;
					workerCount: number;
				}[];
				progressiveStages: {
					nextAction: string;
					id: string;
					kind: "metadata_only" | "external_handoff" | "idle_refine" | "seed_slices" | "interleaved_decimation" | "active_window" | "adjacent_window";
					target: DicomRenderCacheTarget;
					blocking: boolean;
					priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
					sliceStart: number | null;
					sliceEnd: number | null;
					budgetMs: number;
					label: string;
					maxResidentSlices: number;
					requestPattern: "none" | "active_window" | "adjacent_window" | "center_first" | "interleaved" | "idle_full";
					cornerstoneRequestType: "none" | "external" | "prefetch" | "thumbnail" | "interaction" | "compute";
					cancelGroupId: string | null;
					requiresStageIds: string[];
					sliceOrder: number[];
					decimationFactor: number;
					offset: number;
				}[];
				tasks: {
					nextAction: string;
					id: string;
					kind: "metadata_index" | "thumbnail_first" | "fetch_slice_range" | "decode_slice_range" | "upload_texture_range"
						| "build_volume_texture" | "build_texture_brick" | "derive_mpr_plane" | "derive_panoramic_curve" | "persist_cache_index"
						| "external_handoff";
					target: DicomRenderCacheTarget;
					blocking: boolean;
					priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
					sliceStart: number | null;
					sliceEnd: number | null;
					projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
					estimatedMemoryMb: number;
					budgetMs: number;
					label: string;
				}[];
			};
			launchManifest: {
				warnings: string[];
				nextAction: string;
				studyInstanceUid: string | null;
				seriesInstanceUid: string | null;
				resourcePolicy: {
					nextAction: string;
					estimatedMemoryMb: number;
					requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
					loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
					maxClientSlices: number;
					thumbnailFirst: boolean;
					downsampleRecommended: boolean;
					cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
					safetyCaps: string[];
				};
				viewerState: {
					projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
					zoom: number;
					crosshair: boolean;
					mode: "photo" | "two_d" | "stack" | "mpr";
					activeTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis"
						| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area"
						| "measure_volume" | "note";
					windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
					windowCenter: number | null;
					windowWidth: number | null;
					brightness: number;
					contrast: number;
					inverted: boolean;
					rotationDeg: number;
					flipHorizontal: boolean;
					panX: number;
					panY: number;
					axisDeg: number;
					slabMm: number;
					linkedPlanes: boolean;
					activeQuickActionId?: string | null | undefined;
					sliceIndex?: number | null | undefined;
					implantPlan?: {
						itemId: string;
						system: string;
						line: string;
						diameterMm: number;
						lengthMm: number;
						platform: string;
						indication: string;
						selectedAt?: string | null | undefined;
					} | null | undefined;
				} | null;
				viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
				annotations: {
					type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
					id: string;
					label: string;
					note: string | null;
					toothCode: string | null;
					points: {
						x: number;
						y: number;
						z?: number | null | undefined;
						plane?: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null | undefined;
					}[];
					measurementValue: number | null;
					unit: string | null;
					createdByUserId: string | null;
					createdAt: string;
					updatedAt: string;
					semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
				}[];
				cornerstoneVolumeId: string | null;
				launchMode: "external_handoff" | "blocked" | "dicomweb_url" | "local_manifest";
				viewerUrl: string | null;
				dataSource: {
					kind: "none" | "external_viewer" | "dicomweb" | "local_files";
					studyInstanceUid: string | null;
					seriesInstanceUid: string | null;
					sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
					sourceName: string;
					qidoRoot: string | null;
					wadoRoot: string | null;
					stowRoot: string | null;
				};
				displaySetSelector: {
					studyInstanceUid: string | null;
					seriesInstanceUid: string | null;
					projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
					preferredLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
				};
			};
			toolStateBundle: {
				warnings: string[];
				nextAction: string;
				target: "external_viewer" | "cornerstone3d" | "ohif" | "generic_json";
				tools: {
					mode: "active" | "passive" | "enabled" | "disabled";
					crmTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis"
						| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area"
						| "measure_volume" | "note";
					targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
						| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
					shortcut: string | null;
					reason: string;
				}[];
				resourcePolicy: {
					nextAction: string;
					estimatedMemoryMb: number;
					requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
					loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
					maxClientSlices: number;
					thumbnailFirst: boolean;
					downsampleRecommended: boolean;
					cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
					safetyCaps: string[];
				};
				renderPlan: {
					gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
					textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
					qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
					downsampleFactor: number;
					targetSliceBatch: number;
					maxTextureEdge: number | null;
					max3dTextureEdge: number | null;
					estimatedGpuMemoryMb: number;
					useWebWorker: boolean;
					useOffscreenCanvas: boolean;
					interactionBudgetMs: number;
					firstPaintStrategy: string;
					warnings: string[];
					nextAction: string;
					memoryBudgetClass?: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation" | undefined;
					hardwareQualityWeight?: number | undefined;
					progressiveSliceWindowCap?: number | undefined;
					diagnosticPixelPolicy?: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review" | undefined;
				} | null;
				version: "dental-crm-dicom-tool-state-v1";
				generatedAt: string;
				viewerKind: "cornerstone3d" | "ohif" | "weasis" | "radiant" | "external_url";
				annotations: {
					warnings: string[];
					type: "panoramic_curve" | "area_roi" | "volume_roi" | "implant_axis" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "note" | "distance" | "angle" | "roi" | "landmark";
					id: string;
					label: string;
					measurement: {
						value: number | null;
						unit: string | null;
					};
					note: string | null;
					toothCode: string | null;
					points: {
						plane: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
						world: [number, number, number];
						canvas: [number, number] | null;
						sourceIndex: number;
					}[];
					viewportId: string;
					referencedImageId: string | null;
					targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
						| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
					sourceAnnotationId: string;
					frameOfReferenceUid: string | null;
					locked: boolean;
					needsReview: boolean;
					semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
				}[];
				seriesRef: {
					studyInstanceUid: string | null;
					seriesInstanceUid: string | null;
					firstFilePath: string | null;
					sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
					sourceName: string;
					cornerstoneVolumeId: string | null;
				};
				adapterHints: {
					cornerstone3d: {
						toolGroupId: string;
						renderingEngineId: string;
						volumeId: string | null;
						viewportIds: string[];
					};
					ohif: {
						measurementSourceName: string;
						displaySetInstanceUid: string | null;
						hangingProtocolStage: string;
					};
				};
				viewports: {
					projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
					zoom: number;
					crosshair: boolean;
					windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
					windowCenter: number | null;
					windowWidth: number | null;
					rotationDeg: number;
					axisDeg: number;
					slabMm: number;
					linkedPlanes: boolean;
					volumeId: string | null;
					viewportId: string;
					viewportType: "stack" | "volume" | "derived";
					referencedImageId: string | null;
					sliceIndex?: number | null | undefined;
				}[];
				planningTasks: {
					warnings: string[];
					status: "ready" | "blocked" | "active";
					id: string;
					kind: "panoramic_reconstruction" | "area_roi" | "volume_roi" | "implant_axis" | "implant_library" | "nerve_canal"
						| "bone_density_probe" | "surgical_guide" | "cross_section_curve" | "distance_measurement" | "angle_measurement";
					projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
					windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
					axisDeg: number;
					slabMm: number;
					targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
						| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
					reason: string;
					title: string;
					requiresVolume: boolean;
					outputUnit: string | null;
					implantPlan?: {
						itemId: string;
						system: string;
						line: string;
						diameterMm: number;
						lengthMm: number;
						platform: string;
						indication: string;
						selectedAt?: string | null | undefined;
					} | null | undefined;
				}[];
				exportHints: string[];
				activeQuickActionId?: string | null | undefined;
				implantPlan?: {
					itemId: string;
					system: string;
					line: string;
					diameterMm: number;
					lengthMm: number;
					platform: string;
					indication: string;
					selectedAt?: string | null | undefined;
				} | null | undefined;
			};
			doctorBlocking: boolean;
		};
		clientSavedAt: string | null;
		serverSavedAt: string;
	}[];
	total: number;
};

export const dicomFolderWorkupPathSchema = z.enum([
	"open_mpr",
	"downsampled_mpr",
	"external_viewer",
	"metadata_only",
]);

export type DicomFolderWorkupPath = z.infer<typeof dicomFolderWorkupPathSchema>;

export const dicomFolderWorkupPlanRequestSchema: z.ZodType<DicomFolderWorkupPlanRequest, z.ZodTypeDef, DicomFolderWorkupPlanRequestInput> = z.object({
	folderPath: z.string().min(1),
	recursive: z.boolean().default(true),
	sourceName: z.string().min(1).default("dicom_folder_workup"),
	maxFiles: z.number().int().positive().max(5000).default(800),
	maxFolders: z.number().int().positive().max(3000).default(900),
	maxEntriesPerFolder: z.number().int().positive().max(10000).default(2000),
	maxHeaderBytes: z
		.number()
		.int()
		.positive()
		.max(1024 * 1024)
		.default(256 * 1024),
	client: dicomWorkstationClientFactsSchema,
	viewerState: imagingViewerSessionStateSchema.nullable().optional(),
}).strict();

export type DicomFolderWorkupPlanRequest = {
	sourceName: string;
	client: {
		deviceMemoryGb: number | null;
		hardwareConcurrency: number | null;
		webgl2Supported: boolean;
		indexedDbSupported: boolean;
		storageQuotaMb: number | null;
		storageUsageMb: number | null;
		online: boolean;
		platform?: string | null | undefined;
		webglVendor?: string | null | undefined;
		webglRenderer?: string | null | undefined;
		maxTextureSize?: number | null | undefined;
		max3dTextureSize?: number | null | undefined;
		maxRenderbufferSize?: number | null | undefined;
		devicePixelRatio?: number | null | undefined;
		offscreenCanvasSupported?: boolean | undefined;
		webWorkerSupported?: boolean | undefined;
		runtimeSurfaceHint?: "unknown" | "mobile_web" | "tablet_web" | "desktop_web" | "desktop_app" | undefined;
		desktopShellBridgeSupported?: boolean | undefined;
		directoryPickerSupported?: boolean | undefined;
		directoryHandlePersistence?: "unsupported" | "session_only" | "persisted_handle" | undefined;
		userAgent?: string | null | undefined;
		hardwareTier?: "potato" | "low" | "balanced" | "ultra" | undefined;
		hardwareScore?: number | undefined;
		gpuType?: "unknown" | "discrete" | "integrated" | "apple_silicon" | "software" | undefined;
	};
	folderPath: string;
	recursive: boolean;
	maxFiles: number;
	maxFolders: number;
	maxEntriesPerFolder: number;
	maxHeaderBytes: number;
	viewerState?: {
		projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
		zoom: number;
		crosshair: boolean;
		mode: "photo" | "two_d" | "stack" | "mpr";
		activeTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis"
			| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area"
			| "measure_volume" | "note";
		activeQuickActionId: string | null;
		windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
		windowCenter: number | null;
		windowWidth: number | null;
		brightness: number;
		contrast: number;
		inverted: boolean;
		rotationDeg: number;
		flipHorizontal: boolean;
		panX: number;
		panY: number;
		sliceIndex: number | null;
		axisDeg: number;
		slabMm: number;
		linkedPlanes: boolean;
		implantPlan: {
			itemId: string;
			system: string;
			line: string;
			diameterMm: number;
			lengthMm: number;
			platform: string;
			indication: string;
			selectedAt: string | null;
		} | null;
	} | null | undefined;
};
export type DicomFolderWorkupPlanRequestInput = {
	client: {
		deviceMemoryGb: number | null;
		hardwareConcurrency: number | null;
		webgl2Supported: boolean;
		indexedDbSupported: boolean;
		storageQuotaMb: number | null;
		storageUsageMb: number | null;
		online: boolean;
		platform?: string | null | undefined;
		webglVendor?: string | null | undefined;
		webglRenderer?: string | null | undefined;
		maxTextureSize?: number | null | undefined;
		max3dTextureSize?: number | null | undefined;
		maxRenderbufferSize?: number | null | undefined;
		devicePixelRatio?: number | null | undefined;
		offscreenCanvasSupported?: boolean | undefined;
		webWorkerSupported?: boolean | undefined;
		runtimeSurfaceHint?: "unknown" | "mobile_web" | "tablet_web" | "desktop_web" | "desktop_app" | undefined;
		desktopShellBridgeSupported?: boolean | undefined;
		directoryPickerSupported?: boolean | undefined;
		directoryHandlePersistence?: "unsupported" | "session_only" | "persisted_handle" | undefined;
		userAgent?: string | null | undefined;
		hardwareTier?: "potato" | "low" | "balanced" | "ultra" | undefined;
		hardwareScore?: number | undefined;
		gpuType?: "unknown" | "discrete" | "integrated" | "apple_silicon" | "software" | undefined;
	};
	folderPath: string;
	sourceName?: string | undefined;
	viewerState?: {
		projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
		zoom: number;
		crosshair: boolean;
		mode: "photo" | "two_d" | "stack" | "mpr";
		activeTool: "window_level" | "pan" | "zoom" | "panoramic_curve" | "measure_distance" | "measure_angle" | "implant_axis"
			| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "rotate" | "invert" | "measure_area"
			| "measure_volume" | "note";
		windowPreset: "custom" | "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth";
		windowCenter: number | null;
		windowWidth: number | null;
		brightness: number;
		contrast: number;
		inverted: boolean;
		rotationDeg: number;
		flipHorizontal: boolean;
		panX: number;
		panY: number;
		axisDeg: number;
		slabMm: number;
		linkedPlanes: boolean;
		activeQuickActionId?: string | null | undefined;
		sliceIndex?: number | null | undefined;
		implantPlan?: {
			itemId: string;
			system: string;
			line: string;
			diameterMm: number;
			lengthMm: number;
			platform: string;
			indication: string;
			selectedAt?: string | null | undefined;
		} | null | undefined;
	} | null | undefined;
	recursive?: boolean | undefined;
	maxFiles?: number | undefined;
	maxFolders?: number | undefined;
	maxEntriesPerFolder?: number | undefined;
	maxHeaderBytes?: number | undefined;
};

export const dicomFolderWorkupPlanSeriesSchema: z.ZodType<DicomFolderWorkupPlanSeries, z.ZodTypeDef, DicomFolderWorkupPlanSeriesInput> = z.object({
	series: dicomSeriesPreviewGroupSchema,
	readiness: dicomWorkstationReadinessResponseSchema,
	renderCachePlan: dicomRenderCachePlanResponseSchema,
	recommendedPath: dicomFolderWorkupPathSchema,
	doctorBlocking: z.boolean(),
	warnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type DicomFolderWorkupPlanSeries = {
	warnings: string[];
	nextAction: string;
	series: {
		warnings: string[];
		status: "ready" | "warning" | "blocked";
		id: string;
		kind: "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | "other" | null;
		patientId: string | null;
		patientName: string | null;
		modality: string | null;
		studyInstanceUid: string | null;
		seriesInstanceUid: string | null;
		studyDescription: string | null;
		seriesDescription: string | null;
		capturedAt: string | null;
		fileCount: number;
		imageRows: number | null;
		imageColumns: number | null;
		bitsAllocated: number | null;
		samplesPerPixel: number | null;
		estimatedPixelBytes: number | null;
		firstFilePath: string | null;
		sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
		sourceName: string;
		recommendedViewer: "none" | "two_d_stack" | "cbct_mpr" | "external_dicom";
		mprReadiness: {
			warnings: string[];
			nextAction: string;
			volumeCandidate: boolean;
			canOpenMpr: boolean;
			canBuildPanoramic: boolean;
			recommendedLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
			minSliceCount: number;
			projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
			tools: ("mpr_3up" | "window_level" | "pan" | "zoom" | "slice_scroll" | "crosshair" | "rotate_axes" | "oblique_planes" | "panoramic_curve"
				| "measurement" | "measure_distance" | "measure_angle" | "area_roi" | "volume_roi" | "implant_axis" | "implant_library" | "nerve_canal"
				| "bone_density_probe" | "surgical_guide" | "reset" | "export_snapshot" | "external_open")[];
			resourcePolicy: {
				nextAction: string;
				estimatedMemoryMb: number;
				requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
				maxClientSlices: number;
				thumbnailFirst: boolean;
				downsampleRecommended: boolean;
				cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
				safetyCaps: string[];
			};
			blockers: string[];
		};
	};
	readiness: {
		warnings: string[];
		nextAction: string;
		requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
		renderPlan: {
			gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
			textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
			qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
			downsampleFactor: number;
			targetSliceBatch: number;
			maxTextureEdge: number | null;
			max3dTextureEdge: number | null;
			estimatedGpuMemoryMb: number;
			memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
			hardwareQualityWeight: number;
			progressiveSliceWindowCap: number;
			diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
			useWebWorker: boolean;
			useOffscreenCanvas: boolean;
			interactionBudgetMs: number;
			firstPaintStrategy: string;
			warnings: string[];
			nextAction: string;
		};
		detectedTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
		effectiveLoadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
		runtimeProfile: {
			warnings: string[];
			nextAction: string;
			label: string;
			surface: "unknown" | "mobile_web" | "tablet_web" | "desktop_web" | "desktop_app";
			networkMode: "online" | "offline_local" | "offline_remote_blocked";
			executionLane: "metadata_only" | "external_or_local_viewer" | "browser_preview" | "browser_mpr" | "desktop_app_mpr";
			mobileConstrained: boolean;
			desktopAppPreferred: boolean;
			canUseLocalFiles: boolean;
			canUseRemoteArchive: boolean;
			canUseBrowserMpr: boolean;
		};
		readinessScore: number;
		canOpenInBrowser: boolean;
		shouldUseExternalViewer: boolean;
		checks: {
			status: "pass" | "warn" | "fail";
			nextAction: string;
			id: string;
			label: string;
			detail: string;
		}[];
	};
	renderCachePlan: {
		textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
		qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
		memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
		hardwareQualityWeight: number;
		progressiveSliceWindowCap: number;
		diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
		interactionBudgetMs: number;
		warnings: string[];
		nextAction: string;
		maxResidentSlices: number;
		workerCount: number;
		version: "dental-crm-dicom-render-cache-v1";
		generatedAt: string;
		activeSliceIndex: number;
		centerSliceIndex: number;
		firstWindowStart: number;
		firstWindowEnd: number;
		visibleSliceBudget: number;
		totalBatches: number;
		decodeConcurrency: number;
		uploadConcurrency: number;
		gpuMemoryBudgetMb: number;
		cpuMemoryBudgetMb: number;
		shouldPersistToIndexedDb: boolean;
		firstPaintBudgetMs: number;
		interactionPhases: {
			downsampleFactor: number;
			nextAction: string;
			id: "external_review" | "first_visible_slice" | "interactive_navigation" | "idle_refine";
			label: string;
			trigger: string;
			targetFrameMs: number;
			maxResidentSlices: number;
			workerCount: number;
		}[];
		progressiveStages: {
			nextAction: string;
			id: string;
			kind: "metadata_only" | "external_handoff" | "idle_refine" | "seed_slices" | "interleaved_decimation" | "active_window" | "adjacent_window";
			target: DicomRenderCacheTarget;
			blocking: boolean;
			priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
			sliceStart: number | null;
			sliceEnd: number | null;
			budgetMs: number;
			label: string;
			maxResidentSlices: number;
			requestPattern: "none" | "active_window" | "adjacent_window" | "center_first" | "interleaved" | "idle_full";
			cornerstoneRequestType: "none" | "external" | "prefetch" | "thumbnail" | "interaction" | "compute";
			cancelGroupId: string | null;
			requiresStageIds: string[];
			sliceOrder: number[];
			decimationFactor: number;
			offset: number;
		}[];
		tasks: {
			nextAction: string;
			id: string;
			kind: "metadata_index" | "thumbnail_first" | "fetch_slice_range" | "decode_slice_range" | "upload_texture_range" | "build_volume_texture"
				| "build_texture_brick" | "derive_mpr_plane" | "derive_panoramic_curve" | "persist_cache_index" | "external_handoff";
			target: DicomRenderCacheTarget;
			blocking: boolean;
			priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
			sliceStart: number | null;
			sliceEnd: number | null;
			projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
			estimatedMemoryMb: number;
			budgetMs: number;
			label: string;
		}[];
	};
	doctorBlocking: boolean;
	recommendedPath: "metadata_only" | "external_viewer" | "open_mpr" | "downsampled_mpr";
};
export type DicomFolderWorkupPlanSeriesInput = {
	warnings: string[];
	nextAction: string;
	series: {
		warnings: string[];
		status: "ready" | "warning" | "blocked";
		id: string;
		kind: "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | "other" | null;
		patientId: string | null;
		patientName: string | null;
		modality: string | null;
		studyInstanceUid: string | null;
		seriesInstanceUid: string | null;
		studyDescription: string | null;
		seriesDescription: string | null;
		capturedAt: string | null;
		fileCount: number;
		imageRows: number | null;
		imageColumns: number | null;
		bitsAllocated: number | null;
		samplesPerPixel: number | null;
		estimatedPixelBytes: number | null;
		firstFilePath: string | null;
		sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
		sourceName: string;
		recommendedViewer: "none" | "two_d_stack" | "cbct_mpr" | "external_dicom";
		mprReadiness: {
			warnings: string[];
			nextAction: string;
			volumeCandidate: boolean;
			canOpenMpr: boolean;
			canBuildPanoramic: boolean;
			recommendedLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
			minSliceCount: number;
			projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
			tools: ("mpr_3up" | "window_level" | "pan" | "zoom" | "slice_scroll" | "crosshair" | "rotate_axes" | "oblique_planes" | "panoramic_curve"
				| "measurement" | "measure_distance" | "measure_angle" | "area_roi" | "volume_roi" | "implant_axis" | "implant_library" | "nerve_canal"
				| "bone_density_probe" | "surgical_guide" | "reset" | "export_snapshot" | "external_open")[];
			resourcePolicy: {
				nextAction: string;
				estimatedMemoryMb: number;
				requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
				loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
				maxClientSlices: number;
				thumbnailFirst: boolean;
				downsampleRecommended: boolean;
				cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
				safetyCaps: string[];
			};
			blockers: string[];
		};
	};
	readiness: {
		warnings: string[];
		nextAction: string;
		requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
		renderPlan: {
			gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
			textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
			qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
			downsampleFactor: number;
			targetSliceBatch: number;
			maxTextureEdge: number | null;
			max3dTextureEdge: number | null;
			estimatedGpuMemoryMb: number;
			useWebWorker: boolean;
			useOffscreenCanvas: boolean;
			interactionBudgetMs: number;
			firstPaintStrategy: string;
			warnings: string[];
			nextAction: string;
			memoryBudgetClass?: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation" | undefined;
			hardwareQualityWeight?: number | undefined;
			progressiveSliceWindowCap?: number | undefined;
			diagnosticPixelPolicy?: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review" | undefined;
		};
		detectedTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
		effectiveLoadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
		runtimeProfile: {
			warnings: string[];
			nextAction: string;
			label: string;
			surface: "unknown" | "mobile_web" | "tablet_web" | "desktop_web" | "desktop_app";
			networkMode: "online" | "offline_local" | "offline_remote_blocked";
			executionLane: "metadata_only" | "external_or_local_viewer" | "browser_preview" | "browser_mpr" | "desktop_app_mpr";
			mobileConstrained: boolean;
			desktopAppPreferred: boolean;
			canUseLocalFiles: boolean;
			canUseRemoteArchive: boolean;
			canUseBrowserMpr: boolean;
		};
		readinessScore: number;
		canOpenInBrowser: boolean;
		shouldUseExternalViewer: boolean;
		checks: {
			status: "pass" | "warn" | "fail";
			nextAction: string;
			id: string;
			label: string;
			detail: string;
		}[];
	};
	renderCachePlan: {
		textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
		qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
		memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
		hardwareQualityWeight: number;
		progressiveSliceWindowCap: number;
		diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
		interactionBudgetMs: number;
		warnings: string[];
		nextAction: string;
		maxResidentSlices: number;
		workerCount: number;
		version: "dental-crm-dicom-render-cache-v1";
		generatedAt: string;
		activeSliceIndex: number;
		centerSliceIndex: number;
		firstWindowStart: number;
		firstWindowEnd: number;
		visibleSliceBudget: number;
		totalBatches: number;
		decodeConcurrency: number;
		uploadConcurrency: number;
		gpuMemoryBudgetMb: number;
		cpuMemoryBudgetMb: number;
		shouldPersistToIndexedDb: boolean;
		firstPaintBudgetMs: number;
		interactionPhases: {
			downsampleFactor: number;
			nextAction: string;
			id: "external_review" | "first_visible_slice" | "interactive_navigation" | "idle_refine";
			label: string;
			trigger: string;
			targetFrameMs: number;
			maxResidentSlices: number;
			workerCount: number;
		}[];
		progressiveStages: {
			nextAction: string;
			id: string;
			kind: "metadata_only" | "external_handoff" | "idle_refine" | "seed_slices" | "interleaved_decimation" | "active_window" | "adjacent_window";
			target: DicomRenderCacheTarget;
			blocking: boolean;
			priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
			sliceStart: number | null;
			sliceEnd: number | null;
			budgetMs: number;
			label: string;
			maxResidentSlices: number;
			requestPattern: "none" | "active_window" | "adjacent_window" | "center_first" | "interleaved" | "idle_full";
			cornerstoneRequestType: "none" | "external" | "prefetch" | "thumbnail" | "interaction" | "compute";
			cancelGroupId: string | null;
			requiresStageIds: string[];
			sliceOrder: number[];
			decimationFactor: number;
			offset: number;
		}[];
		tasks: {
			nextAction: string;
			id: string;
			kind: "metadata_index" | "thumbnail_first" | "fetch_slice_range" | "decode_slice_range" | "upload_texture_range" | "build_volume_texture"
				| "build_texture_brick" | "derive_mpr_plane" | "derive_panoramic_curve" | "persist_cache_index" | "external_handoff";
			target: DicomRenderCacheTarget;
			blocking: boolean;
			priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
			sliceStart: number | null;
			sliceEnd: number | null;
			projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
			estimatedMemoryMb: number;
			budgetMs: number;
			label: string;
		}[];
	};
	doctorBlocking: boolean;
	recommendedPath: "metadata_only" | "external_viewer" | "open_mpr" | "downsampled_mpr";
};

export const dicomFolderWorkupPlanResponseSchema: z.ZodType<DicomFolderWorkupPlanResponse, z.ZodTypeDef, DicomFolderWorkupPlanResponseInput> = z.object({
	version: z.literal("dental-crm-dicom-folder-workup-v1"),
	generatedAt: z.string(),
	folder: dicomFolderSeriesPreviewResponseSchema,
	selectedSeriesCount: z.number().int().nonnegative(),
	plans: z.array(dicomFolderWorkupPlanSeriesSchema),
	warnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type DicomFolderWorkupPlanResponse = {
	warnings: string[];
	nextAction: string;
	version: "dental-crm-dicom-folder-workup-v1";
	generatedAt: string;
	folder: {
		warnings: string[];
		folderPath: string;
		recursive: boolean;
		filesFound: number;
		filesParsed: number;
		metadataRows: number;
		rawText: string;
		preview: {
			sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
			sourceName: string;
			series: {
				warnings: string[];
				status: "ready" | "warning" | "blocked";
				id: string;
				kind: "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | "other" | null;
				patientId: string | null;
				patientName: string | null;
				modality: string | null;
				studyInstanceUid: string | null;
				seriesInstanceUid: string | null;
				studyDescription: string | null;
				seriesDescription: string | null;
				capturedAt: string | null;
				fileCount: number;
				imageRows: number | null;
				imageColumns: number | null;
				bitsAllocated: number | null;
				samplesPerPixel: number | null;
				estimatedPixelBytes: number | null;
				firstFilePath: string | null;
				sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
				sourceName: string;
				recommendedViewer: "none" | "two_d_stack" | "cbct_mpr" | "external_dicom";
				mprReadiness: {
					warnings: string[];
					nextAction: string;
					volumeCandidate: boolean;
					canOpenMpr: boolean;
					canBuildPanoramic: boolean;
					recommendedLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
					minSliceCount: number;
					projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
					tools: ("mpr_3up" | "window_level" | "pan" | "zoom" | "slice_scroll" | "crosshair" | "rotate_axes" | "oblique_planes"
						| "panoramic_curve" | "measurement" | "measure_distance" | "measure_angle" | "area_roi" | "volume_roi" | "implant_axis"
						| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "export_snapshot" | "external_open")[];
					resourcePolicy: {
						nextAction: string;
						estimatedMemoryMb: number;
						requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
						loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
						maxClientSlices: number;
						thumbnailFirst: boolean;
						downsampleRecommended: boolean;
						cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
						safetyCaps: string[];
					};
					blockers: string[];
				};
			}[];
			totalRows: number;
			totalSeries: number;
			readySeries: number;
			warningSeries: number;
			blockedSeries: number;
			rows: {
				warnings: string[];
				status: "ready" | "warning" | "blocked";
				kind: "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | "other" | null;
				patientId: string | null;
				patientName: string | null;
				modality: string | null;
				studyInstanceUid: string | null;
				seriesInstanceUid: string | null;
				studyDescription: string | null;
				seriesDescription: string | null;
				capturedAt: string | null;
				imageRows: number | null;
				imageColumns: number | null;
				bitsAllocated: number | null;
				samplesPerPixel: number | null;
				estimatedPixelBytes: number | null;
				sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
				sourceName: string;
				rowNumber: number;
				phone: string | null;
				sopInstanceUid: string | null;
				instanceNumber: number | null;
				filePath: string | null;
			}[];
			parserNotes: string[];
		};
	};
	selectedSeriesCount: number;
	plans: {
		warnings: string[];
		nextAction: string;
		series: {
			warnings: string[];
			status: "ready" | "warning" | "blocked";
			id: string;
			kind: "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | "other" | null;
			patientId: string | null;
			patientName: string | null;
			modality: string | null;
			studyInstanceUid: string | null;
			seriesInstanceUid: string | null;
			studyDescription: string | null;
			seriesDescription: string | null;
			capturedAt: string | null;
			fileCount: number;
			imageRows: number | null;
			imageColumns: number | null;
			bitsAllocated: number | null;
			samplesPerPixel: number | null;
			estimatedPixelBytes: number | null;
			firstFilePath: string | null;
			sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
			sourceName: string;
			recommendedViewer: "none" | "two_d_stack" | "cbct_mpr" | "external_dicom";
			mprReadiness: {
				warnings: string[];
				nextAction: string;
				volumeCandidate: boolean;
				canOpenMpr: boolean;
				canBuildPanoramic: boolean;
				recommendedLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
				minSliceCount: number;
				projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
				tools: ("mpr_3up" | "window_level" | "pan" | "zoom" | "slice_scroll" | "crosshair" | "rotate_axes" | "oblique_planes"
					| "panoramic_curve" | "measurement" | "measure_distance" | "measure_angle" | "area_roi" | "volume_roi" | "implant_axis"
					| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "export_snapshot" | "external_open")[];
				resourcePolicy: {
					nextAction: string;
					estimatedMemoryMb: number;
					requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
					loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
					maxClientSlices: number;
					thumbnailFirst: boolean;
					downsampleRecommended: boolean;
					cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
					safetyCaps: string[];
				};
				blockers: string[];
			};
		};
		readiness: {
			warnings: string[];
			nextAction: string;
			requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
			renderPlan: {
				gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
				textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
				qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
				downsampleFactor: number;
				targetSliceBatch: number;
				maxTextureEdge: number | null;
				max3dTextureEdge: number | null;
				estimatedGpuMemoryMb: number;
				memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
				hardwareQualityWeight: number;
				progressiveSliceWindowCap: number;
				diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
				useWebWorker: boolean;
				useOffscreenCanvas: boolean;
				interactionBudgetMs: number;
				firstPaintStrategy: string;
				warnings: string[];
				nextAction: string;
			};
			detectedTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
			effectiveLoadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
			runtimeProfile: {
				warnings: string[];
				nextAction: string;
				label: string;
				surface: "unknown" | "mobile_web" | "tablet_web" | "desktop_web" | "desktop_app";
				networkMode: "online" | "offline_local" | "offline_remote_blocked";
				executionLane: "metadata_only" | "external_or_local_viewer" | "browser_preview" | "browser_mpr" | "desktop_app_mpr";
				mobileConstrained: boolean;
				desktopAppPreferred: boolean;
				canUseLocalFiles: boolean;
				canUseRemoteArchive: boolean;
				canUseBrowserMpr: boolean;
			};
			readinessScore: number;
			canOpenInBrowser: boolean;
			shouldUseExternalViewer: boolean;
			checks: {
				status: "pass" | "warn" | "fail";
				nextAction: string;
				id: string;
				label: string;
				detail: string;
			}[];
		};
		renderCachePlan: {
			textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
			qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
			memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
			hardwareQualityWeight: number;
			progressiveSliceWindowCap: number;
			diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
			interactionBudgetMs: number;
			warnings: string[];
			nextAction: string;
			maxResidentSlices: number;
			workerCount: number;
			version: "dental-crm-dicom-render-cache-v1";
			generatedAt: string;
			activeSliceIndex: number;
			centerSliceIndex: number;
			firstWindowStart: number;
			firstWindowEnd: number;
			visibleSliceBudget: number;
			totalBatches: number;
			decodeConcurrency: number;
			uploadConcurrency: number;
			gpuMemoryBudgetMb: number;
			cpuMemoryBudgetMb: number;
			shouldPersistToIndexedDb: boolean;
			firstPaintBudgetMs: number;
			interactionPhases: {
				downsampleFactor: number;
				nextAction: string;
				id: "external_review" | "first_visible_slice" | "interactive_navigation" | "idle_refine";
				label: string;
				trigger: string;
				targetFrameMs: number;
				maxResidentSlices: number;
				workerCount: number;
			}[];
			progressiveStages: {
				nextAction: string;
				id: string;
				kind: "metadata_only" | "external_handoff" | "idle_refine" | "seed_slices" | "interleaved_decimation" | "active_window" | "adjacent_window";
				target: DicomRenderCacheTarget;
				blocking: boolean;
				priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
				sliceStart: number | null;
				sliceEnd: number | null;
				budgetMs: number;
				label: string;
				maxResidentSlices: number;
				requestPattern: "none" | "active_window" | "adjacent_window" | "center_first" | "interleaved" | "idle_full";
				cornerstoneRequestType: "none" | "external" | "prefetch" | "thumbnail" | "interaction" | "compute";
				cancelGroupId: string | null;
				requiresStageIds: string[];
				sliceOrder: number[];
				decimationFactor: number;
				offset: number;
			}[];
			tasks: {
				nextAction: string;
				id: string;
				kind: "metadata_index" | "thumbnail_first" | "fetch_slice_range" | "decode_slice_range" | "upload_texture_range"
					| "build_volume_texture" | "build_texture_brick" | "derive_mpr_plane" | "derive_panoramic_curve" | "persist_cache_index"
					| "external_handoff";
				target: DicomRenderCacheTarget;
				blocking: boolean;
				priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
				sliceStart: number | null;
				sliceEnd: number | null;
				projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
				estimatedMemoryMb: number;
				budgetMs: number;
				label: string;
			}[];
		};
		doctorBlocking: boolean;
		recommendedPath: "metadata_only" | "external_viewer" | "open_mpr" | "downsampled_mpr";
	}[];
};
export type DicomFolderWorkupPlanResponseInput = {
	warnings: string[];
	nextAction: string;
	version: "dental-crm-dicom-folder-workup-v1";
	generatedAt: string;
	folder: {
		warnings: string[];
		folderPath: string;
		recursive: boolean;
		filesFound: number;
		filesParsed: number;
		metadataRows: number;
		rawText: string;
		preview: {
			sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
			sourceName: string;
			series: {
				warnings: string[];
				status: "ready" | "warning" | "blocked";
				id: string;
				kind: "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | "other" | null;
				patientId: string | null;
				patientName: string | null;
				modality: string | null;
				studyInstanceUid: string | null;
				seriesInstanceUid: string | null;
				studyDescription: string | null;
				seriesDescription: string | null;
				capturedAt: string | null;
				fileCount: number;
				imageRows: number | null;
				imageColumns: number | null;
				bitsAllocated: number | null;
				samplesPerPixel: number | null;
				estimatedPixelBytes: number | null;
				firstFilePath: string | null;
				sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
				sourceName: string;
				recommendedViewer: "none" | "two_d_stack" | "cbct_mpr" | "external_dicom";
				mprReadiness: {
					warnings: string[];
					nextAction: string;
					volumeCandidate: boolean;
					canOpenMpr: boolean;
					canBuildPanoramic: boolean;
					recommendedLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
					minSliceCount: number;
					projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
					tools: ("mpr_3up" | "window_level" | "pan" | "zoom" | "slice_scroll" | "crosshair" | "rotate_axes" | "oblique_planes"
						| "panoramic_curve" | "measurement" | "measure_distance" | "measure_angle" | "area_roi" | "volume_roi" | "implant_axis"
						| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "export_snapshot" | "external_open")[];
					resourcePolicy: {
						nextAction: string;
						estimatedMemoryMb: number;
						requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
						loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
						maxClientSlices: number;
						thumbnailFirst: boolean;
						downsampleRecommended: boolean;
						cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
						safetyCaps: string[];
					};
					blockers: string[];
				};
			}[];
			totalRows: number;
			totalSeries: number;
			readySeries: number;
			warningSeries: number;
			blockedSeries: number;
			rows: {
				warnings: string[];
				status: "ready" | "warning" | "blocked";
				kind: "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | "other" | null;
				patientId: string | null;
				patientName: string | null;
				modality: string | null;
				studyInstanceUid: string | null;
				seriesInstanceUid: string | null;
				studyDescription: string | null;
				seriesDescription: string | null;
				capturedAt: string | null;
				imageRows: number | null;
				imageColumns: number | null;
				bitsAllocated: number | null;
				samplesPerPixel: number | null;
				estimatedPixelBytes: number | null;
				sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
				sourceName: string;
				rowNumber: number;
				phone: string | null;
				sopInstanceUid: string | null;
				instanceNumber: number | null;
				filePath: string | null;
			}[];
			parserNotes: string[];
		};
	};
	selectedSeriesCount: number;
	plans: {
		warnings: string[];
		nextAction: string;
		series: {
			warnings: string[];
			status: "ready" | "warning" | "blocked";
			id: string;
			kind: "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | "other" | null;
			patientId: string | null;
			patientName: string | null;
			modality: string | null;
			studyInstanceUid: string | null;
			seriesInstanceUid: string | null;
			studyDescription: string | null;
			seriesDescription: string | null;
			capturedAt: string | null;
			fileCount: number;
			imageRows: number | null;
			imageColumns: number | null;
			bitsAllocated: number | null;
			samplesPerPixel: number | null;
			estimatedPixelBytes: number | null;
			firstFilePath: string | null;
			sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
			sourceName: string;
			recommendedViewer: "none" | "two_d_stack" | "cbct_mpr" | "external_dicom";
			mprReadiness: {
				warnings: string[];
				nextAction: string;
				volumeCandidate: boolean;
				canOpenMpr: boolean;
				canBuildPanoramic: boolean;
				recommendedLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
				minSliceCount: number;
				projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
				tools: ("mpr_3up" | "window_level" | "pan" | "zoom" | "slice_scroll" | "crosshair" | "rotate_axes" | "oblique_planes"
					| "panoramic_curve" | "measurement" | "measure_distance" | "measure_angle" | "area_roi" | "volume_roi" | "implant_axis"
					| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "export_snapshot" | "external_open")[];
				resourcePolicy: {
					nextAction: string;
					estimatedMemoryMb: number;
					requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
					loadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
					maxClientSlices: number;
					thumbnailFirst: boolean;
					downsampleRecommended: boolean;
					cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
					safetyCaps: string[];
				};
				blockers: string[];
			};
		};
		readiness: {
			warnings: string[];
			nextAction: string;
			requiredTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
			renderPlan: {
				gpuClass: "none" | "integrated_low" | "integrated_ok" | "discrete_ok" | "diagnostic";
				textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
				qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
				downsampleFactor: number;
				targetSliceBatch: number;
				maxTextureEdge: number | null;
				max3dTextureEdge: number | null;
				estimatedGpuMemoryMb: number;
				useWebWorker: boolean;
				useOffscreenCanvas: boolean;
				interactionBudgetMs: number;
				firstPaintStrategy: string;
				warnings: string[];
				nextAction: string;
				memoryBudgetClass?: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation" | undefined;
				hardwareQualityWeight?: number | undefined;
				progressiveSliceWindowCap?: number | undefined;
				diagnosticPixelPolicy?: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review" | undefined;
			};
			detectedTier: "standard" | "workstation" | "low_end" | "diagnostic_workstation";
			effectiveLoadStrategy: "metadata_only" | "external_handoff" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full";
			runtimeProfile: {
				warnings: string[];
				nextAction: string;
				label: string;
				surface: "unknown" | "mobile_web" | "tablet_web" | "desktop_web" | "desktop_app";
				networkMode: "online" | "offline_local" | "offline_remote_blocked";
				executionLane: "metadata_only" | "external_or_local_viewer" | "browser_preview" | "browser_mpr" | "desktop_app_mpr";
				mobileConstrained: boolean;
				desktopAppPreferred: boolean;
				canUseLocalFiles: boolean;
				canUseRemoteArchive: boolean;
				canUseBrowserMpr: boolean;
			};
			readinessScore: number;
			canOpenInBrowser: boolean;
			shouldUseExternalViewer: boolean;
			checks: {
				status: "pass" | "warn" | "fail";
				nextAction: string;
				id: string;
				label: string;
				detail: string;
			}[];
		};
		renderCachePlan: {
			textureStrategy: "metadata_only" | "stack_2d_textures" | "single_3d_texture" | "bricked_3d_textures" | "external_viewer";
			qualityMode: "metadata_only" | "interactive_low" | "balanced_mpr" | "diagnostic_full" | "external";
			memoryBudgetClass: "diagnostic" | "minimum" | "constrained" | "standard" | "workstation";
			hardwareQualityWeight: number;
			progressiveSliceWindowCap: number;
			diagnosticPixelPolicy: "metadata_only_no_pixels" | "browser_preview_not_diagnostic" | "desktop_app_or_external_review";
			interactionBudgetMs: number;
			warnings: string[];
			nextAction: string;
			maxResidentSlices: number;
			workerCount: number;
			version: "dental-crm-dicom-render-cache-v1";
			generatedAt: string;
			activeSliceIndex: number;
			centerSliceIndex: number;
			firstWindowStart: number;
			firstWindowEnd: number;
			visibleSliceBudget: number;
			totalBatches: number;
			decodeConcurrency: number;
			uploadConcurrency: number;
			gpuMemoryBudgetMb: number;
			cpuMemoryBudgetMb: number;
			shouldPersistToIndexedDb: boolean;
			firstPaintBudgetMs: number;
			interactionPhases: {
				downsampleFactor: number;
				nextAction: string;
				id: "external_review" | "first_visible_slice" | "interactive_navigation" | "idle_refine";
				label: string;
				trigger: string;
				targetFrameMs: number;
				maxResidentSlices: number;
				workerCount: number;
			}[];
			progressiveStages: {
				nextAction: string;
				id: string;
				kind: "metadata_only" | "external_handoff" | "idle_refine" | "seed_slices" | "interleaved_decimation" | "active_window" | "adjacent_window";
				target: DicomRenderCacheTarget;
				blocking: boolean;
				priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
				sliceStart: number | null;
				sliceEnd: number | null;
				budgetMs: number;
				label: string;
				maxResidentSlices: number;
				requestPattern: "none" | "active_window" | "adjacent_window" | "center_first" | "interleaved" | "idle_full";
				cornerstoneRequestType: "none" | "external" | "prefetch" | "thumbnail" | "interaction" | "compute";
				cancelGroupId: string | null;
				requiresStageIds: string[];
				sliceOrder: number[];
				decimationFactor: number;
				offset: number;
			}[];
			tasks: {
				nextAction: string;
				id: string;
				kind: "metadata_index" | "thumbnail_first" | "fetch_slice_range" | "decode_slice_range" | "upload_texture_range"
					| "build_volume_texture" | "build_texture_brick" | "derive_mpr_plane" | "derive_panoramic_curve" | "persist_cache_index"
					| "external_handoff";
				target: DicomRenderCacheTarget;
				blocking: boolean;
				priority: "blocking" | "interactive" | "prefetch" | "background" | "deferred";
				sliceStart: number | null;
				sliceEnd: number | null;
				projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
				estimatedMemoryMb: number;
				budgetMs: number;
				label: string;
			}[];
		};
		doctorBlocking: boolean;
		recommendedPath: "metadata_only" | "external_viewer" | "open_mpr" | "downsampled_mpr";
	}[];
};

export const localBridgeKindSchema = z.enum([
	"speech_whisper",
	"speech_vosk",
	"dicom_cbct",
	"ocr_vision",
	"ohif_viewer",
	"migration_staging",
]);

export type LocalBridgeKind = z.infer<typeof localBridgeKindSchema>;

export const localBridgeStatusSchema = z.enum([
	"ready",
	"not_configured",
	"unreachable",
	"blocked",
	"misconfigured",
	"planned",
]);

export type LocalBridgeStatus = z.infer<typeof localBridgeStatusSchema>;

export type LocalBridgeReadinessItemRecord = {
	warnings: string[];
	status: "ready" | "blocked" | "unreachable" | "misconfigured" | "not_configured" | "planned";
	nextAction: string;
	kind: "speech_whisper" | "speech_vosk" | "dicom_cbct" | "ocr_vision" | "ohif_viewer" | "migration_staging";
	title: string;
	latencyMs: number | null;
	configured: boolean;
	reachable: boolean;
	urlRedacted: string | null;
	setupSettingsCount: number;
	role: string;
	workload: string;
	privacyBoundary: string;
};

export const localBridgeReadinessItemSchema: z.ZodType<LocalBridgeReadinessItemRecord> = z.object({
	kind: localBridgeKindSchema,
	title: z.string(),
	status: localBridgeStatusSchema,
	configured: z.boolean(),
	reachable: z.boolean(),
	urlRedacted: z.string().nullable(),
	setupSettingsCount: z.number().int().nonnegative(),
	latencyMs: z.number().int().nonnegative().nullable(),
	role: z.string(),
	workload: z.string(),
	privacyBoundary: z.string(),
	warnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();
