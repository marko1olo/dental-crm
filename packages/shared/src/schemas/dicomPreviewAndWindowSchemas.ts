import { z } from "zod";
import { imagingSourceKindSchema, imagingStudyKindSchema } from "./aiAndEgiszSchemas.js";
import { dicomMprReadinessSchema, dicomSeriesViewerSchema } from "./clinicScaleAndPreviewSchemas.js";
import { httpUrlSchema } from "./documentMetaSchemas.js";

export const dicomSeriesPreviewRowSchema: z.ZodType<DicomSeriesPreviewRow> = z.object({
	rowNumber: z.number().int().positive(),
	patientId: z.string().uuid().nullable(),
	patientName: z.string().nullable(),
	phone: z.string().nullable(),
	kind: imagingStudyKindSchema.nullable(),
	modality: z.string().nullable(),
	studyInstanceUid: z.string().nullable(),
	seriesInstanceUid: z.string().nullable(),
	sopInstanceUid: z.string().nullable(),
	studyDescription: z.string().nullable(),
	seriesDescription: z.string().nullable(),
	instanceNumber: z.number().int().nonnegative().nullable(),
	imageRows: z.number().int().positive().nullable(),
	imageColumns: z.number().int().positive().nullable(),
	bitsAllocated: z.number().int().positive().nullable(),
	samplesPerPixel: z.number().int().positive().nullable(),
	estimatedPixelBytes: z.number().int().nonnegative().nullable(),
	capturedAt: z.string().nullable(),
	filePath: z.string().nullable(),
	sourceKind: imagingSourceKindSchema,
	sourceName: z.string(),
	status: z.enum(["ready", "warning", "blocked"]),
	warnings: z.array(z.string()),
}).strict();

export type DicomSeriesPreviewRow = {
	rowNumber: number;
	patientId: string | null;
	patientName: string | null;
	phone: string | null;
	kind: "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | "other" | null;
	modality: string | null;
	studyInstanceUid: string | null;
	seriesInstanceUid: string | null;
	sopInstanceUid: string | null;
	studyDescription: string | null;
	seriesDescription: string | null;
	instanceNumber: number | null;
	imageRows: number | null;
	imageColumns: number | null;
	bitsAllocated: number | null;
	samplesPerPixel: number | null;
	estimatedPixelBytes: number | null;
	capturedAt: string | null;
	filePath: string | null;
	sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
	sourceName: string;
	status: "ready" | "warning" | "blocked";
	warnings: string[];
};

export const dicomSeriesPreviewGroupSchema: z.ZodType<DicomSeriesPreviewGroup> = z.object({
	id: z.string(),
	patientId: z.string().uuid().nullable(),
	patientName: z.string().nullable(),
	kind: imagingStudyKindSchema.nullable(),
	modality: z.string().nullable(),
	studyInstanceUid: z.string().nullable(),
	seriesInstanceUid: z.string().nullable(),
	studyDescription: z.string().nullable(),
	seriesDescription: z.string().nullable(),
	capturedAt: z.string().nullable(),
	fileCount: z.number().int().nonnegative(),
	imageRows: z.number().int().positive().nullable(),
	imageColumns: z.number().int().positive().nullable(),
	bitsAllocated: z.number().int().positive().nullable(),
	samplesPerPixel: z.number().int().positive().nullable(),
	estimatedPixelBytes: z.number().int().nonnegative().nullable(),
	firstFilePath: z.string().nullable(),
	sourceKind: imagingSourceKindSchema,
	sourceName: z.string(),
	recommendedViewer: dicomSeriesViewerSchema,
	mprReadiness: dicomMprReadinessSchema,
	status: z.enum(["ready", "warning", "blocked"]),
	warnings: z.array(z.string()),
}).strict();

export type DicomSeriesPreviewGroup = {
	patientId: string | null;
	patientName: string | null;
	kind: "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | "other" | null;
	modality: string | null;
	studyInstanceUid: string | null;
	seriesInstanceUid: string | null;
	studyDescription: string | null;
	seriesDescription: string | null;
	imageRows: number | null;
	imageColumns: number | null;
	bitsAllocated: number | null;
	samplesPerPixel: number | null;
	estimatedPixelBytes: number | null;
	capturedAt: string | null;
	sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
	sourceName: string;
	status: "ready" | "warning" | "blocked";
	warnings: string[];
	id: string;
	fileCount: number;
	firstFilePath: string | null;
	recommendedViewer: "none" | "two_d_stack" | "cbct_mpr" | "external_dicom";
	mprReadiness: {
		warnings: string[];
		volumeCandidate: boolean;
		canOpenMpr: boolean;
		canBuildPanoramic: boolean;
		recommendedLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
		minSliceCount: number;
		projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
		tools: ("mpr_3up" | "window_level" | "pan" | "zoom" | "slice_scroll" | "crosshair" | "rotate_axes" | "oblique_planes" | "panoramic_curve"
			| "measurement" | "measure_distance" | "measure_angle" | "area_roi" | "volume_roi" | "implant_axis" | "implant_library" | "nerve_canal"
			| "bone_density_probe" | "surgical_guide" | "reset" | "export_snapshot" | "external_open")[];
		nextAction: string;
		resourcePolicy: {
			requiredTier: "low_end" | "standard" | "workstation" | "diagnostic_workstation";
			loadStrategy: "metadata_only" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full" | "external_handoff";
			estimatedMemoryMb: number;
			maxClientSlices: number;
			thumbnailFirst: boolean;
			downsampleRecommended: boolean;
			cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
			safetyCaps: string[];
			nextAction: string;
		};
		blockers: string[];
	};
};

export const dicomSeriesPreviewResponseSchema: z.ZodType<DicomSeriesPreviewResponse> = z.object({
	sourceName: z.string(),
	sourceKind: imagingSourceKindSchema,
	totalRows: z.number().int().nonnegative(),
	totalSeries: z.number().int().nonnegative(),
	readySeries: z.number().int().nonnegative(),
	warningSeries: z.number().int().nonnegative(),
	blockedSeries: z.number().int().nonnegative(),
	rows: z.array(dicomSeriesPreviewRowSchema),
	series: z.array(dicomSeriesPreviewGroupSchema),
	parserNotes: z.array(z.string()),
}).strict();

export type DicomSeriesPreviewResponse = {
	sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
	sourceName: string;
	totalRows: number;
	totalSeries: number;
	readySeries: number;
	warningSeries: number;
	blockedSeries: number;
	rows: {
		rowNumber: number;
		patientId: string | null;
		patientName: string | null;
		phone: string | null;
		kind: "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | "other" | null;
		modality: string | null;
		studyInstanceUid: string | null;
		seriesInstanceUid: string | null;
		sopInstanceUid: string | null;
		studyDescription: string | null;
		seriesDescription: string | null;
		instanceNumber: number | null;
		imageRows: number | null;
		imageColumns: number | null;
		bitsAllocated: number | null;
		samplesPerPixel: number | null;
		estimatedPixelBytes: number | null;
		capturedAt: string | null;
		filePath: string | null;
		sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
		sourceName: string;
		status: "ready" | "warning" | "blocked";
		warnings: string[];
	}[];
	series: {
		patientId: string | null;
		patientName: string | null;
		kind: "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | "other" | null;
		modality: string | null;
		studyInstanceUid: string | null;
		seriesInstanceUid: string | null;
		studyDescription: string | null;
		seriesDescription: string | null;
		imageRows: number | null;
		imageColumns: number | null;
		bitsAllocated: number | null;
		samplesPerPixel: number | null;
		estimatedPixelBytes: number | null;
		capturedAt: string | null;
		sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
		sourceName: string;
		status: "ready" | "warning" | "blocked";
		warnings: string[];
		id: string;
		fileCount: number;
		firstFilePath: string | null;
		recommendedViewer: "none" | "two_d_stack" | "cbct_mpr" | "external_dicom";
		mprReadiness: {
			warnings: string[];
			volumeCandidate: boolean;
			canOpenMpr: boolean;
			canBuildPanoramic: boolean;
			recommendedLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
			minSliceCount: number;
			projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
			tools: ("mpr_3up" | "window_level" | "pan" | "zoom" | "slice_scroll" | "crosshair" | "rotate_axes" | "oblique_planes" | "panoramic_curve"
				| "measurement" | "measure_distance" | "measure_angle" | "area_roi" | "volume_roi" | "implant_axis" | "implant_library" | "nerve_canal"
				| "bone_density_probe" | "surgical_guide" | "reset" | "export_snapshot" | "external_open")[];
			nextAction: string;
			resourcePolicy: {
				requiredTier: "low_end" | "standard" | "workstation" | "diagnostic_workstation";
				loadStrategy: "metadata_only" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full" | "external_handoff";
				estimatedMemoryMb: number;
				maxClientSlices: number;
				thumbnailFirst: boolean;
				downsampleRecommended: boolean;
				cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
				safetyCaps: string[];
				nextAction: string;
			};
			blockers: string[];
		};
	}[];
	parserNotes: string[];
};

export const dicomFolderSeriesPreviewRequestSchema: z.ZodType<DicomFolderSeriesPreviewRequest, z.ZodTypeDef, DicomFolderSeriesPreviewRequestInput> = z.object({
	folderPath: z.string().min(1),
	recursive: z.boolean().default(true),
	sourceName: z.string().min(1).default("dicom_folder_headers"),
	maxFiles: z.number().int().positive().max(5000).default(800),
	maxFolders: z.number().int().positive().max(3000).default(900),
	maxEntriesPerFolder: z.number().int().positive().max(10000).default(2000),
	maxHeaderBytes: z
		.number()
		.int()
		.positive()
		.max(1024 * 1024)
		.default(256 * 1024),
}).strict();

export type DicomFolderSeriesPreviewRequest = {
	sourceName: string;
	folderPath: string;
	recursive: boolean;
	maxFiles: number;
	maxFolders: number;
	maxEntriesPerFolder: number;
	maxHeaderBytes: number;
};
export type DicomFolderSeriesPreviewRequestInput = {
	folderPath: string;
	sourceName?: string | undefined;
	recursive?: boolean | undefined;
	maxFiles?: number | undefined;
	maxFolders?: number | undefined;
	maxEntriesPerFolder?: number | undefined;
	maxHeaderBytes?: number | undefined;
};

export const dicomFolderSeriesPreviewResponseSchema: z.ZodType<DicomFolderSeriesPreviewResponse> = z.object({
	folderPath: z.string(),
	recursive: z.boolean(),
	filesFound: z.number().int().nonnegative(),
	filesParsed: z.number().int().nonnegative(),
	metadataRows: z.number().int().nonnegative(),
	rawText: z.string(),
	preview: dicomSeriesPreviewResponseSchema,
	warnings: z.array(z.string()),
}).strict();

export type DicomFolderSeriesPreviewResponse = {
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
		totalRows: number;
		totalSeries: number;
		readySeries: number;
		warningSeries: number;
		blockedSeries: number;
		rows: {
			rowNumber: number;
			patientId: string | null;
			patientName: string | null;
			phone: string | null;
			kind: "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | "other" | null;
			modality: string | null;
			studyInstanceUid: string | null;
			seriesInstanceUid: string | null;
			sopInstanceUid: string | null;
			studyDescription: string | null;
			seriesDescription: string | null;
			instanceNumber: number | null;
			imageRows: number | null;
			imageColumns: number | null;
			bitsAllocated: number | null;
			samplesPerPixel: number | null;
			estimatedPixelBytes: number | null;
			capturedAt: string | null;
			filePath: string | null;
			sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
			sourceName: string;
			status: "ready" | "warning" | "blocked";
			warnings: string[];
		}[];
		series: {
			patientId: string | null;
			patientName: string | null;
			kind: "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | "other" | null;
			modality: string | null;
			studyInstanceUid: string | null;
			seriesInstanceUid: string | null;
			studyDescription: string | null;
			seriesDescription: string | null;
			imageRows: number | null;
			imageColumns: number | null;
			bitsAllocated: number | null;
			samplesPerPixel: number | null;
			estimatedPixelBytes: number | null;
			capturedAt: string | null;
			sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
			sourceName: string;
			status: "ready" | "warning" | "blocked";
			warnings: string[];
			id: string;
			fileCount: number;
			firstFilePath: string | null;
			recommendedViewer: "none" | "two_d_stack" | "cbct_mpr" | "external_dicom";
			mprReadiness: {
				warnings: string[];
				volumeCandidate: boolean;
				canOpenMpr: boolean;
				canBuildPanoramic: boolean;
				recommendedLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
				minSliceCount: number;
				projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
				tools: ("mpr_3up" | "window_level" | "pan" | "zoom" | "slice_scroll" | "crosshair" | "rotate_axes" | "oblique_planes"
					| "panoramic_curve" | "measurement" | "measure_distance" | "measure_angle" | "area_roi" | "volume_roi" | "implant_axis"
					| "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide" | "reset" | "export_snapshot" | "external_open")[];
				nextAction: string;
				resourcePolicy: {
					requiredTier: "low_end" | "standard" | "workstation" | "diagnostic_workstation";
					loadStrategy: "metadata_only" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full" | "external_handoff";
					estimatedMemoryMb: number;
					maxClientSlices: number;
					thumbnailFirst: boolean;
					downsampleRecommended: boolean;
					cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
					safetyCaps: string[];
					nextAction: string;
				};
				blockers: string[];
			};
		}[];
		parserNotes: string[];
	};
};

export const dicomFirstFramePreviewRequestSchema: z.ZodType<DicomFirstFramePreviewRequest, z.ZodTypeDef, DicomFirstFramePreviewRequestInput> = z.object({
	folderPath: z.string().min(1),
	recursive: z.boolean().default(true),
	maxFiles: z.number().int().positive().max(500).default(80),
	maxFolders: z.number().int().positive().max(3000).default(900),
	maxEntriesPerFolder: z.number().int().positive().max(10000).default(2000),
	maxFileBytes: z
		.number()
		.int()
		.positive()
		.max(256 * 1024 * 1024)
		.default(64 * 1024 * 1024),
	maxPreviewEdge: z.number().int().min(128).max(1024).default(512),
	preferredFileIndex: z.number().int().nonnegative().optional(),
}).strict();

export type DicomFirstFramePreviewRequest = {
	folderPath: string;
	recursive: boolean;
	maxFiles: number;
	maxFolders: number;
	maxEntriesPerFolder: number;
	maxFileBytes: number;
	maxPreviewEdge: number;
	preferredFileIndex?: number | undefined;
};
export type DicomFirstFramePreviewRequestInput = {
	folderPath: string;
	recursive?: boolean | undefined;
	maxFiles?: number | undefined;
	maxFolders?: number | undefined;
	maxEntriesPerFolder?: number | undefined;
	maxFileBytes?: number | undefined;
	maxPreviewEdge?: number | undefined;
	preferredFileIndex?: number | undefined;
};

export const dicomFirstFramePreviewStatusSchema = z.enum([
	"ready",
	"unsupported",
	"not_found",
]);

export type DicomFirstFramePreviewStatus = z.infer<
	typeof dicomFirstFramePreviewStatusSchema
>;

export const dicomFirstFramePreviewResponseSchema: z.ZodType<DicomFirstFramePreviewResponse> = z.object({
	version: z.literal("dental-crm-dicom-first-frame-preview-v1"),
	generatedAt: z.string(),
	folderPath: z.string(),
	status: dicomFirstFramePreviewStatusSchema,
	sourceFileName: z.string().nullable(),
	sourceFileIndex: z.number().int().nonnegative().nullable(),
	requestedFileIndex: z.number().int().nonnegative().nullable(),
	selectableFileCount: z.number().int().nonnegative(),
	transferSyntaxUid: z.string().nullable(),
	photometricInterpretation: z.string().nullable(),
	width: z.number().int().positive().nullable(),
	height: z.number().int().positive().nullable(),
	sourceWidth: z.number().int().positive().nullable(),
	sourceHeight: z.number().int().positive().nullable(),
	bitsAllocated: z.number().int().positive().nullable(),
	bitsStored: z.number().int().positive().nullable(),
	pixelRepresentation: z.number().int().min(0).max(1).nullable(),
	windowCenter: z.number().nullable(),
	windowWidth: z.number().positive().nullable(),
	pixelSpacing: z.tuple([z.number(), z.number()]).nullable().optional(),
	sliceThickness: z.number().nullable().optional(),
	imageDataUrl: z.string().nullable(),
	warnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type DicomFirstFramePreviewResponse = {
	bitsAllocated: number | null;
	status: "ready" | "unsupported" | "not_found";
	warnings: string[];
	nextAction: string;
	folderPath: string;
	version: "dental-crm-dicom-first-frame-preview-v1";
	generatedAt: string;
	sourceFileName: string | null;
	sourceFileIndex: number | null;
	requestedFileIndex: number | null;
	selectableFileCount: number;
	transferSyntaxUid: string | null;
	photometricInterpretation: string | null;
	width: number | null;
	height: number | null;
	sourceWidth: number | null;
	sourceHeight: number | null;
	bitsStored: number | null;
	pixelRepresentation: number | null;
	windowCenter: number | null;
	windowWidth: number | null;
	imageDataUrl: string | null;
	pixelSpacing?: [number, number] | null | undefined;
	sliceThickness?: number | null | undefined;
};

export const dicomLocalFolderDiscoveryRequestSchema: z.ZodType<DicomLocalFolderDiscoveryRequest, z.ZodTypeDef, DicomLocalFolderDiscoveryRequestInput> = z.object({
	rootPaths: z.array(z.string().min(1)).max(12).optional(),
	maxDepth: z.number().int().min(0).max(8).default(5),
	maxFolders: z.number().int().positive().max(3000).default(900),
	maxFilesPerFolder: z.number().int().positive().max(500).default(120),
	minDicomFiles: z.number().int().positive().max(20).default(2),
	maxCandidates: z.number().int().positive().max(50).default(12),
}).strict();

export type DicomLocalFolderDiscoveryRequest = {
	maxFolders: number;
	maxDepth: number;
	maxFilesPerFolder: number;
	minDicomFiles: number;
	maxCandidates: number;
	rootPaths?: string[] | undefined;
};
export type DicomLocalFolderDiscoveryRequestInput = {
	maxFolders?: number | undefined;
	rootPaths?: string[] | undefined;
	maxDepth?: number | undefined;
	maxFilesPerFolder?: number | undefined;
	minDicomFiles?: number | undefined;
	maxCandidates?: number | undefined;
};

export const dicomLocalFolderDiscoveryCandidateSchema: z.ZodType<DicomLocalFolderDiscoveryCandidate> = z.object({
	folderPath: z.string(),
	displayName: z.string(),
	safeDisplayName: z.string(),
	sourceLabel: z.string(),
	sourceKind: z.string(),
	folderFingerprint: z.string(),
	depth: z.number().int().nonnegative(),
	dicomLikeFiles: z.number().int().nonnegative(),
	archivesFound: z.number().int().nonnegative(),
	imageFiles: z.number().int().nonnegative(),
	hasDicomDir: z.boolean(),
	latestModifiedAt: z.string().nullable(),
	firstFilePath: z.string().nullable(),
	confidence: z.number().min(0).max(1),
	reasons: z.array(z.string()),
	warnings: z.array(z.string()),
}).strict();

export type DicomLocalFolderDiscoveryCandidate = {
	sourceKind: string;
	warnings: string[];
	firstFilePath: string | null;
	folderPath: string;
	displayName: string;
	safeDisplayName: string;
	sourceLabel: string;
	folderFingerprint: string;
	depth: number;
	dicomLikeFiles: number;
	archivesFound: number;
	imageFiles: number;
	hasDicomDir: boolean;
	latestModifiedAt: string | null;
	confidence: number;
	reasons: string[];
};

export const dicomLocalFolderDiscoveryResponseSchema: z.ZodType<DicomLocalFolderDiscoveryResponse> = z.object({
	version: z.literal("dental-crm-dicom-local-discovery-v1"),
	generatedAt: z.string(),
	roots: z.array(z.string()),
	scannedFolders: z.number().int().nonnegative(),
	candidates: z.array(dicomLocalFolderDiscoveryCandidateSchema),
	warnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type DicomLocalFolderDiscoveryResponse = {
	warnings: string[];
	nextAction: string;
	version: "dental-crm-dicom-local-discovery-v1";
	generatedAt: string;
	roots: string[];
	scannedFolders: number;
	candidates: {
		sourceKind: string;
		warnings: string[];
		firstFilePath: string | null;
		folderPath: string;
		displayName: string;
		safeDisplayName: string;
		sourceLabel: string;
		folderFingerprint: string;
		depth: number;
		dicomLikeFiles: number;
		archivesFound: number;
		imageFiles: number;
		hasDicomDir: boolean;
		latestModifiedAt: string | null;
		confidence: number;
		reasons: string[];
	}[];
};

export const dentalModelFileFormatSchema = z.enum([
	"stl",
	"obj",
	"ply",
	"glb",
	"gltf",
	"3mf",
	"zip_archive",
	"unknown",
]);

export type DentalModelFileFormat = z.infer<typeof dentalModelFileFormatSchema>;

export const dentalModelFileRoleSchema = z.enum([
	"upper_arch",
	"lower_arch",
	"skull_surface",
	"maxilla_surface",
	"mandible_surface",
	"ct_bone_surface",
	"bite",
	"crown",
	"bridge",
	"implant_guide",
	"surgical_guide",
	"aligner",
	"scan_body",
	"unknown",
]);

export type DentalModelFileRole = z.infer<typeof dentalModelFileRoleSchema>;

export const dentalModelFileCandidateSchema: z.ZodType<DentalModelFileCandidate> = z.object({
	filePath: z.string(),
	fileName: z.string(),
	format: dentalModelFileFormatSchema,
	role: dentalModelFileRoleSchema,
	sizeBytes: z.number().int().nonnegative(),
	confidence: z.number().min(0).max(1),
	warnings: z.array(z.string()),
}).strict();

export type DentalModelFileCandidate = {
	filePath: string;
	warnings: string[];
	confidence: number;
	fileName: string;
	format: "unknown" | "stl" | "obj" | "ply" | "glb" | "gltf" | "3mf" | "zip_archive";
	role: "unknown" | "surgical_guide" | "upper_arch" | "lower_arch" | "skull_surface" | "maxilla_surface" | "mandible_surface" | "ct_bone_surface" | "bite" | "crown" | "bridge" | "implant_guide" | "aligner" | "scan_body";
	sizeBytes: number;
};

export const dentalModelWorkbenchLoadTargetSchema = z.enum([
	"metadata_only",
	"external_model_viewer",
	"local_bridge",
]);

export type DentalModelWorkbenchLoadTarget = z.infer<
	typeof dentalModelWorkbenchLoadTargetSchema
>;

export const dentalModelWorkbenchPairingHintSchema = z.enum([
	"same_folder_ct_series",
	"model_only_folder",
	"unknown",
]);

export type DentalModelWorkbenchPairingHint = z.infer<
	typeof dentalModelWorkbenchPairingHintSchema
>;

export const ctSurfaceModelSourceKindSchema = z.enum([
	"imported_surface_file",
	"external_local_bridge",
	"manual_contour",
	"unknown",
]);

export type CtSurfaceModelSourceKind = z.infer<
	typeof ctSurfaceModelSourceKindSchema
>;

export const ctSurfaceModelReadinessSchema = z.enum([
	"metadata_only",
	"pending_local_bridge",
	"ready_external",
	"blocked",
]);

export type CtSurfaceModelReadiness = z.infer<
	typeof ctSurfaceModelReadinessSchema
>;

export const ctSurfaceModelRegistrationStatusSchema = z.enum([
	"same_folder_inferred",
	"registered",
	"unregistered",
	"unknown",
]);

export type CtSurfaceModelRegistrationStatus = z.infer<
	typeof ctSurfaceModelRegistrationStatusSchema
>;

export const ctSurfaceModelSourceSeriesRefSchema: z.ZodType<CtSurfaceModelSourceSeriesRef> = z.object({
	folderFingerprint: z.string(),
	pairingHint: dentalModelWorkbenchPairingHintSchema,
	studyInstanceUid: z.string().nullable(),
	seriesInstanceUid: z.string().nullable(),
}).strict();

export type CtSurfaceModelSourceSeriesRef = {
	studyInstanceUid: string | null;
	seriesInstanceUid: string | null;
	folderFingerprint: string;
	pairingHint: "unknown" | "same_folder_ct_series" | "model_only_folder";
};

export const ctSurfaceModelManifestSchema: z.ZodType<CtSurfaceModelManifest> = z.object({
	role: dentalModelFileRoleSchema,
	format: dentalModelFileFormatSchema,
	sourceKind: ctSurfaceModelSourceKindSchema,
	sourceSeriesRef: ctSurfaceModelSourceSeriesRefSchema.nullable(),
	frameOfReferenceUid: z.string().nullable(),
	registrationStatus: ctSurfaceModelRegistrationStatusSchema,
	readiness: ctSurfaceModelReadinessSchema,
	loadTarget: dentalModelWorkbenchLoadTargetSchema,
	sizeMb: z.number().int().nonnegative(),
	checksum: z.string().nullable(),
	meshStats: z
		.object({
			vertices: z.number().int().nonnegative().nullable(),
			triangles: z.number().int().nonnegative().nullable(),
			decimation: z.string().nullable(),
		})
		.nullable(),
	containsMeshGeometry: z.literal(false),
	warnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type CtSurfaceModelManifest = {
	sourceKind: "unknown" | "imported_surface_file" | "external_local_bridge" | "manual_contour";
	warnings: string[];
	nextAction: string;
	format: "unknown" | "stl" | "obj" | "ply" | "glb" | "gltf" | "3mf" | "zip_archive";
	role: "unknown" | "surgical_guide" | "upper_arch" | "lower_arch" | "skull_surface" | "maxilla_surface" | "mandible_surface" | "ct_bone_surface" | "bite" | "crown" | "bridge" | "implant_guide" | "aligner" | "scan_body";
	sourceSeriesRef: {
		studyInstanceUid: string | null;
		seriesInstanceUid: string | null;
		folderFingerprint: string;
		pairingHint: "unknown" | "same_folder_ct_series" | "model_only_folder";
	} | null;
	frameOfReferenceUid: string | null;
	registrationStatus: "unknown" | "same_folder_inferred" | "registered" | "unregistered";
	readiness: "blocked" | "metadata_only" | "pending_local_bridge" | "ready_external";
	loadTarget: "metadata_only" | "external_model_viewer" | "local_bridge";
	sizeMb: number;
	checksum: string | null;
	meshStats: {
		vertices: number | null;
		triangles: number | null;
		decimation: string | null;
	} | null;
	containsMeshGeometry: false;
};

export const dentalModelWorkbenchItemSchema: z.ZodType<DentalModelWorkbenchItem> = z.object({
	fileName: z.string(),
	format: dentalModelFileFormatSchema,
	role: dentalModelFileRoleSchema,
	sizeBytes: z.number().int().nonnegative(),
	sizeMb: z.number().int().nonnegative(),
	loadTarget: dentalModelWorkbenchLoadTargetSchema,
	pairingHint: dentalModelWorkbenchPairingHintSchema,
	ctSurfaceManifest: ctSurfaceModelManifestSchema.nullable(),
	warnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type DentalModelWorkbenchItem = {
	warnings: string[];
	nextAction: string;
	fileName: string;
	format: "unknown" | "stl" | "obj" | "ply" | "glb" | "gltf" | "3mf" | "zip_archive";
	role: "unknown" | "surgical_guide" | "upper_arch" | "lower_arch" | "skull_surface" | "maxilla_surface" | "mandible_surface" | "ct_bone_surface" | "bite" | "crown" | "bridge" | "implant_guide" | "aligner" | "scan_body";
	sizeBytes: number;
	pairingHint: "unknown" | "same_folder_ct_series" | "model_only_folder";
	loadTarget: "metadata_only" | "external_model_viewer" | "local_bridge";
	sizeMb: number;
	ctSurfaceManifest: {
		sourceKind: "unknown" | "imported_surface_file" | "external_local_bridge" | "manual_contour";
		warnings: string[];
		nextAction: string;
		format: "unknown" | "stl" | "obj" | "ply" | "glb" | "gltf" | "3mf" | "zip_archive";
		role: "unknown" | "surgical_guide" | "upper_arch" | "lower_arch" | "skull_surface" | "maxilla_surface" | "mandible_surface" | "ct_bone_surface" | "bite" | "crown" | "bridge" | "implant_guide" | "aligner" | "scan_body";
		sourceSeriesRef: {
			studyInstanceUid: string | null;
			seriesInstanceUid: string | null;
			folderFingerprint: string;
			pairingHint: "unknown" | "same_folder_ct_series" | "model_only_folder";
		} | null;
		frameOfReferenceUid: string | null;
		registrationStatus: "unknown" | "same_folder_inferred" | "registered" | "unregistered";
		readiness: "blocked" | "metadata_only" | "pending_local_bridge" | "ready_external";
		loadTarget: "metadata_only" | "external_model_viewer" | "local_bridge";
		sizeMb: number;
		checksum: string | null;
		meshStats: {
			vertices: number | null;
			triangles: number | null;
			decimation: string | null;
		} | null;
		containsMeshGeometry: false;
	} | null;
};

export const dentalModelWorkbenchManifestSchema: z.ZodType<DentalModelWorkbenchManifest> = z.object({
	version: z.literal("dental-crm-model-workbench-v1"),
	folderFingerprint: z.string(),
	totalModels: z.number().int().nonnegative(),
	ctSurfaceModels: z.number().int().nonnegative(),
	largestModelMb: z.number().int().nonnegative(),
	recommendedTarget: dentalModelWorkbenchLoadTargetSchema,
	items: z.array(dentalModelWorkbenchItemSchema),
	warnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type DentalModelWorkbenchManifest = {
	warnings: string[];
	nextAction: string;
	version: "dental-crm-model-workbench-v1";
	folderFingerprint: string;
	totalModels: number;
	ctSurfaceModels: number;
	largestModelMb: number;
	recommendedTarget: "metadata_only" | "external_model_viewer" | "local_bridge";
	items: {
		warnings: string[];
		nextAction: string;
		fileName: string;
		format: "unknown" | "stl" | "obj" | "ply" | "glb" | "gltf" | "3mf" | "zip_archive";
		role: "unknown" | "surgical_guide" | "upper_arch" | "lower_arch" | "skull_surface" | "maxilla_surface" | "mandible_surface" | "ct_bone_surface" | "bite" | "crown" | "bridge" | "implant_guide" | "aligner" | "scan_body";
		sizeBytes: number;
		pairingHint: "unknown" | "same_folder_ct_series" | "model_only_folder";
		loadTarget: "metadata_only" | "external_model_viewer" | "local_bridge";
		sizeMb: number;
		ctSurfaceManifest: {
			sourceKind: "unknown" | "imported_surface_file" | "external_local_bridge" | "manual_contour";
			warnings: string[];
			nextAction: string;
			format: "unknown" | "stl" | "obj" | "ply" | "glb" | "gltf" | "3mf" | "zip_archive";
			role: "unknown" | "surgical_guide" | "upper_arch" | "lower_arch" | "skull_surface" | "maxilla_surface" | "mandible_surface"
				| "ct_bone_surface" | "bite" | "crown" | "bridge" | "implant_guide" | "aligner" | "scan_body";
			sourceSeriesRef: {
				studyInstanceUid: string | null;
				seriesInstanceUid: string | null;
				folderFingerprint: string;
				pairingHint: "unknown" | "same_folder_ct_series" | "model_only_folder";
			} | null;
			frameOfReferenceUid: string | null;
			registrationStatus: "unknown" | "same_folder_inferred" | "registered" | "unregistered";
			readiness: "blocked" | "metadata_only" | "pending_local_bridge" | "ready_external";
			loadTarget: "metadata_only" | "external_model_viewer" | "local_bridge";
			sizeMb: number;
			checksum: string | null;
			meshStats: {
				vertices: number | null;
				triangles: number | null;
				decimation: string | null;
			} | null;
			containsMeshGeometry: false;
		} | null;
	}[];
};

export const localImagingOrganizerRequestSchema: z.ZodType<LocalImagingOrganizerRequest, z.ZodTypeDef, LocalImagingOrganizerRequestInput> = z.object({
	rootPaths: z.array(z.string().min(1)).max(12).optional(),
	maxDepth: z.number().int().min(0).max(8).default(5),
	maxFolders: z.number().int().positive().max(3000).default(900),
	maxFilesPerFolder: z.number().int().positive().max(800).default(180),
	maxCandidates: z.number().int().positive().max(50).default(12),
	includeDentalModels: z.boolean().default(true),
	includeDicom: z.boolean().default(true),
}).strict();

export type LocalImagingOrganizerRequest = {
	maxFolders: number;
	maxDepth: number;
	maxFilesPerFolder: number;
	maxCandidates: number;
	includeDentalModels: boolean;
	includeDicom: boolean;
	rootPaths?: string[] | undefined;
};
export type LocalImagingOrganizerRequestInput = {
	maxFolders?: number | undefined;
	rootPaths?: string[] | undefined;
	maxDepth?: number | undefined;
	maxFilesPerFolder?: number | undefined;
	maxCandidates?: number | undefined;
	includeDentalModels?: boolean | undefined;
	includeDicom?: boolean | undefined;
};

export const localImagingOrganizerRecommendedActionSchema = z.enum([
	"open_ct_workup",
	"review_3d_models",
	"mixed_case_workup",
	"manual_review",
]);

export type LocalImagingOrganizerRecommendedAction = z.infer<
	typeof localImagingOrganizerRecommendedActionSchema
>;

export const localImagingOrganizerCaseSchema: z.ZodType<LocalImagingOrganizerCase> = z.object({
	id: z.string(),
	displayName: z.string(),
	safeDisplayName: z.string(),
	sourceLabel: z.string(),
	sourceKind: z.string(),
	folderFingerprint: z.string(),
	folderPath: z.string(),
	latestModifiedAt: z.string().nullable(),
	dicomLikeFiles: z.number().int().nonnegative(),
	archiveFiles: z.number().int().nonnegative(),
	imageFiles: z.number().int().nonnegative(),
	modelFiles: z.number().int().nonnegative(),
	dicomConfidence: z.number().min(0).max(1),
	modelConfidence: z.number().min(0).max(1),
	combinedConfidence: z.number().min(0).max(1),
	recommendedAction: localImagingOrganizerRecommendedActionSchema,
	modelCandidates: z.array(dentalModelFileCandidateSchema),
	modelWorkbenchManifest: dentalModelWorkbenchManifestSchema,
	reasons: z.array(z.string()),
	warnings: z.array(z.string()),
}).strict();

export type LocalImagingOrganizerCase = {
	sourceKind: string;
	warnings: string[];
	id: string;
	folderPath: string;
	displayName: string;
	safeDisplayName: string;
	sourceLabel: string;
	folderFingerprint: string;
	dicomLikeFiles: number;
	imageFiles: number;
	latestModifiedAt: string | null;
	reasons: string[];
	archiveFiles: number;
	modelFiles: number;
	dicomConfidence: number;
	modelConfidence: number;
	combinedConfidence: number;
	recommendedAction: "open_ct_workup" | "review_3d_models" | "mixed_case_workup" | "manual_review";
	modelCandidates: {
		filePath: string;
		warnings: string[];
		confidence: number;
		fileName: string;
		format: "unknown" | "stl" | "obj" | "ply" | "glb" | "gltf" | "3mf" | "zip_archive";
		role: "unknown" | "surgical_guide" | "upper_arch" | "lower_arch" | "skull_surface" | "maxilla_surface" | "mandible_surface" | "ct_bone_surface" | "bite" | "crown" | "bridge" | "implant_guide" | "aligner" | "scan_body";
		sizeBytes: number;
	}[];
	modelWorkbenchManifest: {
		warnings: string[];
		nextAction: string;
		version: "dental-crm-model-workbench-v1";
		folderFingerprint: string;
		totalModels: number;
		ctSurfaceModels: number;
		largestModelMb: number;
		recommendedTarget: "metadata_only" | "external_model_viewer" | "local_bridge";
		items: {
			warnings: string[];
			nextAction: string;
			fileName: string;
			format: "unknown" | "stl" | "obj" | "ply" | "glb" | "gltf" | "3mf" | "zip_archive";
			role: "unknown" | "surgical_guide" | "upper_arch" | "lower_arch" | "skull_surface" | "maxilla_surface" | "mandible_surface"
				| "ct_bone_surface" | "bite" | "crown" | "bridge" | "implant_guide" | "aligner" | "scan_body";
			sizeBytes: number;
			pairingHint: "unknown" | "same_folder_ct_series" | "model_only_folder";
			loadTarget: "metadata_only" | "external_model_viewer" | "local_bridge";
			sizeMb: number;
			ctSurfaceManifest: {
				sourceKind: "unknown" | "imported_surface_file" | "external_local_bridge" | "manual_contour";
				warnings: string[];
				nextAction: string;
				format: "unknown" | "stl" | "obj" | "ply" | "glb" | "gltf" | "3mf" | "zip_archive";
				role: "unknown" | "surgical_guide" | "upper_arch" | "lower_arch" | "skull_surface" | "maxilla_surface" | "mandible_surface"
					| "ct_bone_surface" | "bite" | "crown" | "bridge" | "implant_guide" | "aligner" | "scan_body";
				sourceSeriesRef: {
					studyInstanceUid: string | null;
					seriesInstanceUid: string | null;
					folderFingerprint: string;
					pairingHint: "unknown" | "same_folder_ct_series" | "model_only_folder";
				} | null;
				frameOfReferenceUid: string | null;
				registrationStatus: "unknown" | "same_folder_inferred" | "registered" | "unregistered";
				readiness: "blocked" | "metadata_only" | "pending_local_bridge" | "ready_external";
				loadTarget: "metadata_only" | "external_model_viewer" | "local_bridge";
				sizeMb: number;
				checksum: string | null;
				meshStats: {
					vertices: number | null;
					triangles: number | null;
					decimation: string | null;
				} | null;
				containsMeshGeometry: false;
			} | null;
		}[];
	};
};

export const localImagingOrganizerResponseSchema: z.ZodType<LocalImagingOrganizerResponse> = z.object({
	version: z.literal("dental-crm-local-imaging-organizer-v1"),
	generatedAt: z.string(),
	roots: z.array(z.string()),
	scannedFolders: z.number().int().nonnegative(),
	cases: z.array(localImagingOrganizerCaseSchema),
	warnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type LocalImagingOrganizerResponse = {
	warnings: string[];
	nextAction: string;
	version: "dental-crm-local-imaging-organizer-v1";
	generatedAt: string;
	roots: string[];
	scannedFolders: number;
	cases: {
		sourceKind: string;
		warnings: string[];
		id: string;
		folderPath: string;
		displayName: string;
		safeDisplayName: string;
		sourceLabel: string;
		folderFingerprint: string;
		dicomLikeFiles: number;
		imageFiles: number;
		latestModifiedAt: string | null;
		reasons: string[];
		archiveFiles: number;
		modelFiles: number;
		dicomConfidence: number;
		modelConfidence: number;
		combinedConfidence: number;
		recommendedAction: "open_ct_workup" | "review_3d_models" | "mixed_case_workup" | "manual_review";
		modelCandidates: {
			filePath: string;
			warnings: string[];
			confidence: number;
			fileName: string;
			format: "unknown" | "stl" | "obj" | "ply" | "glb" | "gltf" | "3mf" | "zip_archive";
			role: "unknown" | "surgical_guide" | "upper_arch" | "lower_arch" | "skull_surface" | "maxilla_surface" | "mandible_surface"
				| "ct_bone_surface" | "bite" | "crown" | "bridge" | "implant_guide" | "aligner" | "scan_body";
			sizeBytes: number;
		}[];
		modelWorkbenchManifest: {
			warnings: string[];
			nextAction: string;
			version: "dental-crm-model-workbench-v1";
			folderFingerprint: string;
			totalModels: number;
			ctSurfaceModels: number;
			largestModelMb: number;
			recommendedTarget: "metadata_only" | "external_model_viewer" | "local_bridge";
			items: {
				warnings: string[];
				nextAction: string;
				fileName: string;
				format: "unknown" | "stl" | "obj" | "ply" | "glb" | "gltf" | "3mf" | "zip_archive";
				role: "unknown" | "surgical_guide" | "upper_arch" | "lower_arch" | "skull_surface" | "maxilla_surface" | "mandible_surface"
					| "ct_bone_surface" | "bite" | "crown" | "bridge" | "implant_guide" | "aligner" | "scan_body";
				sizeBytes: number;
				pairingHint: "unknown" | "same_folder_ct_series" | "model_only_folder";
				loadTarget: "metadata_only" | "external_model_viewer" | "local_bridge";
				sizeMb: number;
				ctSurfaceManifest: {
					sourceKind: "unknown" | "imported_surface_file" | "external_local_bridge" | "manual_contour";
					warnings: string[];
					nextAction: string;
					format: "unknown" | "stl" | "obj" | "ply" | "glb" | "gltf" | "3mf" | "zip_archive";
					role: "unknown" | "surgical_guide" | "upper_arch" | "lower_arch" | "skull_surface" | "maxilla_surface" | "mandible_surface"
						| "ct_bone_surface" | "bite" | "crown" | "bridge" | "implant_guide" | "aligner" | "scan_body";
					sourceSeriesRef: {
						studyInstanceUid: string | null;
						seriesInstanceUid: string | null;
						folderFingerprint: string;
						pairingHint: "unknown" | "same_folder_ct_series" | "model_only_folder";
					} | null;
					frameOfReferenceUid: string | null;
					registrationStatus: "unknown" | "same_folder_inferred" | "registered" | "unregistered";
					readiness: "blocked" | "metadata_only" | "pending_local_bridge" | "ready_external";
					loadTarget: "metadata_only" | "external_model_viewer" | "local_bridge";
					sizeMb: number;
					checksum: string | null;
					meshStats: {
						vertices: number | null;
						triangles: number | null;
						decimation: string | null;
					} | null;
					containsMeshGeometry: false;
				} | null;
			}[];
		};
	}[];
};

export const dicomWebAuthModeSchema = z.enum([
	"none",
	"bearer",
	"basic",
	"reverse_proxy",
]);

export type DicomWebAuthMode = z.infer<typeof dicomWebAuthModeSchema>;

export const dicomWebConnectorStatusSchema = z.enum([
	"ready",
	"auth_required",
	"unreachable",
	"misconfigured",
]);

export type DicomWebConnectorStatus = z.infer<
	typeof dicomWebConnectorStatusSchema
>;

export const dicomWebConnectorCheckRequestSchema: z.ZodType<DicomWebConnectorCheckRequest, z.ZodTypeDef, DicomWebConnectorCheckRequestInput> = z.object({
	endpointUrl: httpUrlSchema,
	qidoRsPath: z.string().min(1).default("/studies"),
	wadoRsPath: z.string().min(1).default("/studies"),
	stowRsPath: z.string().min(1).default("/studies"),
	studyInstanceUid: z.string().max(128).nullable().optional(),
	seriesInstanceUid: z.string().max(128).nullable().optional(),
	authMode: dicomWebAuthModeSchema.default("reverse_proxy"),
	timeoutMs: z.number().int().positive().max(30_000).default(5_000),
}).strict();

export type DicomWebConnectorCheckRequest = {
	endpointUrl: string;
	qidoRsPath: string;
	wadoRsPath: string;
	stowRsPath: string;
	authMode: "none" | "bearer" | "basic" | "reverse_proxy";
	timeoutMs: number;
	studyInstanceUid?: string | null | undefined;
	seriesInstanceUid?: string | null | undefined;
};
export type DicomWebConnectorCheckRequestInput = {
	endpointUrl: string;
	studyInstanceUid?: string | null | undefined;
	seriesInstanceUid?: string | null | undefined;
	qidoRsPath?: string | undefined;
	wadoRsPath?: string | undefined;
	stowRsPath?: string | undefined;
	authMode?: "none" | "bearer" | "basic" | "reverse_proxy" | undefined;
	timeoutMs?: number | undefined;
};

export const dicomWebConnectorCheckResponseSchema: z.ZodType<DicomWebConnectorCheckResponse> = z.object({
	endpointOrigin: z.string(),
	qidoUrl: z.string(),
	wadoBaseUrl: z.string(),
	stowBaseUrl: z.string(),
	configuredAuthMode: dicomWebAuthModeSchema,
	status: dicomWebConnectorStatusSchema,
	canSearch: z.boolean(),
	canRetrieve: z.boolean(),
	storeConfigured: z.boolean(),
	qidoHttpStatus: z.number().int().nullable(),
	latencyMs: z.number().int().nonnegative(),
	warnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type DicomWebConnectorCheckResponse = {
	status: "ready" | "auth_required" | "unreachable" | "misconfigured";
	warnings: string[];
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
};

export const imagingViewerModeSchema = z.enum([
	"two_d",
	"stack",
	"mpr",
	"photo",
]);

export type ImagingViewerMode = z.infer<typeof imagingViewerModeSchema>;

export const imagingViewerWindowPresetSchema = z.enum([
	"bone",
	"soft_tissue",
	"implant",
	"endo",
	"caries",
	"perio",
	"photo",
	"teeth",
	"custom",
]);

export type ImagingViewerWindowPreset = z.infer<
	typeof imagingViewerWindowPresetSchema
>;
