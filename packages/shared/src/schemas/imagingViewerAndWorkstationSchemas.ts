import { z } from "zod";
import { dicomMprProjectionSchema, dicomMprReadinessSchema, dicomMprResourcePolicySchema } from "./clinicScaleAndPreviewSchemas.js";
import { dicomSeriesPreviewGroupSchema, imagingViewerModeSchema, imagingViewerWindowPresetSchema } from "./dicomPreviewAndWindowSchemas.js";
import { httpUrlSchema } from "./documentMetaSchemas.js";
import { imagingSourceKindSchema } from "./aiAndEgiszSchemas.js";
import { hardwareGpuTypeSchema, hardwareTierSchema } from "../hardware/index.js";

export const imagingViewerToolSchema = z.enum([
	"window_level",
	"pan",
	"zoom",
	"rotate",
	"invert",
	"measure_distance",
	"measure_angle",
	"measure_area",
	"measure_volume",
	"note",
	"implant_axis",
	"implant_library",
	"nerve_canal",
	"panoramic_curve",
	"bone_density_probe",
	"surgical_guide",
	"reset",
]);

export type ImagingViewerTool = z.infer<typeof imagingViewerToolSchema>;

export const imagingViewerAnnotationTypeSchema = z.enum([
	"note",
	"distance",
	"angle",
	"roi",
	"area_roi",
	"volume_roi",
	"implant_axis",
	"nerve_canal",
	"panoramic_curve",
	"bone_density_probe",
	"surgical_guide",
	"landmark",
]);

export type ImagingViewerAnnotationType = z.infer<
	typeof imagingViewerAnnotationTypeSchema
>;

export const imagingViewerAnnotationSemanticRoleSchema = z.enum([
	"ridge_width",
	"bone_height",
	"clearance",
	"generic",
]);

export type ImagingViewerAnnotationSemanticRole = z.infer<
	typeof imagingViewerAnnotationSemanticRoleSchema
>;

export const imagingViewerPointSchema: z.ZodType<ImagingViewerPoint> = z.object({
	x: z.number(),
	y: z.number(),
	z: z.number().nullable().optional(),
	plane: dicomMprProjectionSchema.nullable().optional(),
}).strict();

export type ImagingViewerPoint = {
	x: number;
	y: number;
	z?: number | null | undefined;
	plane?: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null | undefined;
};

export const imagingViewerImplantPlanSchema: z.ZodType<ImagingViewerImplantPlan, z.ZodTypeDef, ImagingViewerImplantPlanInput> = z.object({
	itemId: z.string().min(1).max(120),
	system: z.string().min(1).max(120),
	line: z.string().min(1).max(160),
	diameterMm: z.number().positive().max(20),
	lengthMm: z.number().positive().max(80),
	platform: z.string().min(1).max(120),
	indication: z.string().max(300),
	selectedAt: z.string().nullable().default(null),
}).strict();

export type ImagingViewerImplantPlan = {
	itemId: string;
	system: string;
	line: string;
	diameterMm: number;
	lengthMm: number;
	platform: string;
	indication: string;
	selectedAt: string | null;
};
export type ImagingViewerImplantPlanInput = {
	itemId: string;
	system: string;
	line: string;
	diameterMm: number;
	lengthMm: number;
	platform: string;
	indication: string;
	selectedAt?: string | null | undefined;
};

export const imagingViewerSessionStateSchema: z.ZodType<ImagingViewerSessionState, z.ZodTypeDef, ImagingViewerSessionStateInput> = z.object({
	mode: imagingViewerModeSchema,
	activeTool: imagingViewerToolSchema,
	activeQuickActionId: z.string().min(1).max(120).nullable().default(null),
	windowPreset: imagingViewerWindowPresetSchema,
	windowCenter: z.number().nullable(),
	windowWidth: z.number().positive().nullable(),
	brightness: z.number().min(0.1).max(4),
	contrast: z.number().min(0.1).max(4),
	inverted: z.boolean(),
	rotationDeg: z.number().int(),
	flipHorizontal: z.boolean(),
	zoom: z.number().min(0.1).max(10),
	panX: z.number(),
	panY: z.number(),
	sliceIndex: z.number().int().nonnegative().nullable().default(null),
	projection: dicomMprProjectionSchema.nullable(),
	axisDeg: z.number().min(-180).max(180),
	slabMm: z.number().positive().max(100),
	crosshair: z.boolean(),
	linkedPlanes: z.boolean(),
	implantPlan: imagingViewerImplantPlanSchema.nullable().default(null),
}).strict();

export type ImagingViewerSessionState = {
	mode: "two_d" | "stack" | "mpr" | "photo";
	zoom: number;
	activeTool: "window_level" | "pan" | "zoom" | "rotate" | "invert" | "measure_distance" | "measure_angle" | "measure_area"
		| "measure_volume" | "note" | "implant_axis" | "implant_library" | "nerve_canal" | "panoramic_curve" | "bone_density_probe"
		| "surgical_guide" | "reset";
	activeQuickActionId: string | null;
	windowPreset: "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth" | "custom";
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
	projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
	axisDeg: number;
	slabMm: number;
	crosshair: boolean;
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
};
export type ImagingViewerSessionStateInput = {
	mode: "two_d" | "stack" | "mpr" | "photo";
	zoom: number;
	activeTool: "window_level" | "pan" | "zoom" | "rotate" | "invert" | "measure_distance" | "measure_angle" | "measure_area"
		| "measure_volume" | "note" | "implant_axis" | "implant_library" | "nerve_canal" | "panoramic_curve" | "bone_density_probe"
		| "surgical_guide" | "reset";
	windowPreset: "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth" | "custom";
	windowCenter: number | null;
	windowWidth: number | null;
	brightness: number;
	contrast: number;
	inverted: boolean;
	rotationDeg: number;
	flipHorizontal: boolean;
	panX: number;
	panY: number;
	projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
	axisDeg: number;
	slabMm: number;
	crosshair: boolean;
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
};

export const imagingViewerAnnotationSchema: z.ZodType<ImagingViewerAnnotation> = z.object({
	id: z.string().min(1).max(120),
	type: imagingViewerAnnotationTypeSchema,
	label: z.string().min(1).max(160),
	toothCode: z.string().max(20).nullable(),
	points: z.array(imagingViewerPointSchema).max(64),
	measurementValue: z.number().nullable(),
	unit: z.string().max(20).nullable(),
	semanticRole: imagingViewerAnnotationSemanticRoleSchema.nullable().optional(),
	isVisible: z.boolean().optional(),
	note: z.string().max(1000).nullable(),
	createdByUserId: z.string().uuid().nullable(),
	createdAt: z.string(),
	updatedAt: z.string(),
}).strict();

export type ImagingViewerAnnotation = {
	type: "note" | "implant_axis" | "nerve_canal" | "panoramic_curve" | "bone_density_probe" | "surgical_guide" | "distance" | "angle" | "roi" | "area_roi" | "volume_roi" | "landmark";
	note: string | null;
	id: string;
	label: string;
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
	isVisible?: boolean | undefined;
};

export const saveImagingViewerSessionRequestSchema: z.ZodType<SaveImagingViewerSessionRequest, z.ZodTypeDef, SaveImagingViewerSessionRequestInput> = z.object({
	patientId: z.string().uuid(),
	visitId: z.string().uuid().nullable().optional(),
	state: imagingViewerSessionStateSchema,
	annotations: z.array(imagingViewerAnnotationSchema).max(200).default([]),
	clientSavedAt: z.string().nullable().optional(),
}).strict();

export type SaveImagingViewerSessionRequest = {
	patientId: string;
	state: {
		mode: "two_d" | "stack" | "mpr" | "photo";
		zoom: number;
		activeTool: "window_level" | "pan" | "zoom" | "rotate" | "invert" | "measure_distance" | "measure_angle" | "measure_area"
			| "measure_volume" | "note" | "implant_axis" | "implant_library" | "nerve_canal" | "panoramic_curve" | "bone_density_probe"
			| "surgical_guide" | "reset";
		activeQuickActionId: string | null;
		windowPreset: "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth" | "custom";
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
		projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
		axisDeg: number;
		slabMm: number;
		crosshair: boolean;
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
	};
	annotations: {
		type: "note" | "implant_axis" | "nerve_canal" | "panoramic_curve" | "bone_density_probe" | "surgical_guide" | "distance" | "angle" | "roi" | "area_roi" | "volume_roi" | "landmark";
		note: string | null;
		id: string;
		label: string;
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
	isVisible?: boolean | undefined;
	}[];
	visitId?: string | null | undefined;
	clientSavedAt?: string | null | undefined;
};
export type SaveImagingViewerSessionRequestInput = {
	patientId: string;
	state: {
		mode: "two_d" | "stack" | "mpr" | "photo";
		zoom: number;
		activeTool: "window_level" | "pan" | "zoom" | "rotate" | "invert" | "measure_distance" | "measure_angle" | "measure_area"
			| "measure_volume" | "note" | "implant_axis" | "implant_library" | "nerve_canal" | "panoramic_curve" | "bone_density_probe"
			| "surgical_guide" | "reset";
		windowPreset: "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth" | "custom";
		windowCenter: number | null;
		windowWidth: number | null;
		brightness: number;
		contrast: number;
		inverted: boolean;
		rotationDeg: number;
		flipHorizontal: boolean;
		panX: number;
		panY: number;
		projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
		axisDeg: number;
		slabMm: number;
		crosshair: boolean;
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
	};
	visitId?: string | null | undefined;
	annotations?: {
		type: "note" | "implant_axis" | "nerve_canal" | "panoramic_curve" | "bone_density_probe" | "surgical_guide" | "distance" | "angle" | "roi" | "area_roi" | "volume_roi" | "landmark";
		note: string | null;
		id: string;
		label: string;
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
	isVisible?: boolean | undefined;
	}[] | undefined;
	clientSavedAt?: string | null | undefined;
};

export const imagingViewerSessionSchema: z.ZodType<ImagingViewerSession, z.ZodTypeDef, ImagingViewerSessionInput> = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	studyId: z.string().uuid(),
	patientId: z.string().uuid().nullable(),
	visitId: z.string().uuid().nullable(),
	state: imagingViewerSessionStateSchema,
	annotations: z.array(imagingViewerAnnotationSchema),
	clientSavedAt: z.string().nullable(),
	serverSavedAt: z.string(),
	createdAt: z.string(),
	updatedAt: z.string(),
	warnings: z.array(z.string()),
}).strict();

export type ImagingViewerSession = {
	id: string;
	createdAt: string;
	updatedAt: string;
	patientId: string | null;
	visitId: string | null;
	state: {
		mode: "two_d" | "stack" | "mpr" | "photo";
		zoom: number;
		activeTool: "window_level" | "pan" | "zoom" | "rotate" | "invert" | "measure_distance" | "measure_angle" | "measure_area"
			| "measure_volume" | "note" | "implant_axis" | "implant_library" | "nerve_canal" | "panoramic_curve" | "bone_density_probe"
			| "surgical_guide" | "reset";
		activeQuickActionId: string | null;
		windowPreset: "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth" | "custom";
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
		projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
		axisDeg: number;
		slabMm: number;
		crosshair: boolean;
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
	};
	annotations: {
		type: "note" | "implant_axis" | "nerve_canal" | "panoramic_curve" | "bone_density_probe" | "surgical_guide" | "distance" | "angle" | "roi" | "area_roi" | "volume_roi" | "landmark";
		note: string | null;
		id: string;
		label: string;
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
	isVisible?: boolean | undefined;
	}[];
	clientSavedAt: string | null;
	organizationId: string;
	studyId: string;
	serverSavedAt: string;
	warnings: string[];
};
export type ImagingViewerSessionInput = {
	id: string;
	createdAt: string;
	updatedAt: string;
	patientId: string | null;
	visitId: string | null;
	state: {
		mode: "two_d" | "stack" | "mpr" | "photo";
		zoom: number;
		activeTool: "window_level" | "pan" | "zoom" | "rotate" | "invert" | "measure_distance" | "measure_angle" | "measure_area"
			| "measure_volume" | "note" | "implant_axis" | "implant_library" | "nerve_canal" | "panoramic_curve" | "bone_density_probe"
			| "surgical_guide" | "reset";
		windowPreset: "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth" | "custom";
		windowCenter: number | null;
		windowWidth: number | null;
		brightness: number;
		contrast: number;
		inverted: boolean;
		rotationDeg: number;
		flipHorizontal: boolean;
		panX: number;
		panY: number;
		projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
		axisDeg: number;
		slabMm: number;
		crosshair: boolean;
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
	};
	annotations: {
		type: "note" | "implant_axis" | "nerve_canal" | "panoramic_curve" | "bone_density_probe" | "surgical_guide" | "distance" | "angle" | "roi" | "area_roi" | "volume_roi" | "landmark";
		note: string | null;
		id: string;
		label: string;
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
	isVisible?: boolean | undefined;
	}[];
	clientSavedAt: string | null;
	organizationId: string;
	studyId: string;
	serverSavedAt: string;
	warnings: string[];
};

export const imagingViewerSessionResponseSchema: z.ZodType<ImagingViewerSessionResponse, z.ZodTypeDef, ImagingViewerSessionResponseInput> = z.object({
	session: imagingViewerSessionSchema,
	warnings: z.array(z.string()),
}).strict();

export type ImagingViewerSessionResponse = {
	warnings: string[];
	session: {
		id: string;
		createdAt: string;
		updatedAt: string;
		patientId: string | null;
		visitId: string | null;
		state: {
			mode: "two_d" | "stack" | "mpr" | "photo";
			zoom: number;
			activeTool: "window_level" | "pan" | "zoom" | "rotate" | "invert" | "measure_distance" | "measure_angle" | "measure_area"
				| "measure_volume" | "note" | "implant_axis" | "implant_library" | "nerve_canal" | "panoramic_curve" | "bone_density_probe"
				| "surgical_guide" | "reset";
			activeQuickActionId: string | null;
			windowPreset: "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth" | "custom";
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
			projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
			axisDeg: number;
			slabMm: number;
			crosshair: boolean;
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
		};
		annotations: {
			type: "note" | "implant_axis" | "nerve_canal" | "panoramic_curve" | "bone_density_probe" | "surgical_guide" | "distance" | "angle" | "roi" | "area_roi" | "volume_roi" | "landmark";
			note: string | null;
			id: string;
			label: string;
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
	isVisible?: boolean | undefined;
		}[];
		clientSavedAt: string | null;
		organizationId: string;
		studyId: string;
		serverSavedAt: string;
		warnings: string[];
	};
};
export type ImagingViewerSessionResponseInput = {
	warnings: string[];
	session: {
		id: string;
		createdAt: string;
		updatedAt: string;
		patientId: string | null;
		visitId: string | null;
		state: {
			mode: "two_d" | "stack" | "mpr" | "photo";
			zoom: number;
			activeTool: "window_level" | "pan" | "zoom" | "rotate" | "invert" | "measure_distance" | "measure_angle" | "measure_area"
				| "measure_volume" | "note" | "implant_axis" | "implant_library" | "nerve_canal" | "panoramic_curve" | "bone_density_probe"
				| "surgical_guide" | "reset";
			windowPreset: "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth" | "custom";
			windowCenter: number | null;
			windowWidth: number | null;
			brightness: number;
			contrast: number;
			inverted: boolean;
			rotationDeg: number;
			flipHorizontal: boolean;
			panX: number;
			panY: number;
			projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
			axisDeg: number;
			slabMm: number;
			crosshair: boolean;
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
		};
		annotations: {
			type: "note" | "implant_axis" | "nerve_canal" | "panoramic_curve" | "bone_density_probe" | "surgical_guide" | "distance" | "angle" | "roi" | "area_roi" | "volume_roi" | "landmark";
			note: string | null;
			id: string;
			label: string;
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
	isVisible?: boolean | undefined;
		}[];
		clientSavedAt: string | null;
		organizationId: string;
		studyId: string;
		serverSavedAt: string;
		warnings: string[];
	};
};

export const dicomViewerKindSchema = z.enum([
	"ohif",
	"cornerstone3d",
	"weasis",
	"radiant",
	"external_url",
]);

export type DicomViewerKind = z.infer<typeof dicomViewerKindSchema>;

export const dicomViewerLaunchModeSchema = z.enum([
	"dicomweb_url",
	"local_manifest",
	"external_handoff",
	"blocked",
]);

export type DicomViewerLaunchMode = z.infer<typeof dicomViewerLaunchModeSchema>;

export const dicomViewerDataSourceKindSchema = z.enum([
	"dicomweb",
	"local_files",
	"external_viewer",
	"none",
]);

export type DicomViewerDataSourceKind = z.infer<
	typeof dicomViewerDataSourceKindSchema
>;

export const externalViewerPathSchema = z.string().max(1000);

export const dicomViewerLaunchManifestRequestSchema: z.ZodType<DicomViewerLaunchManifestRequest, z.ZodTypeDef, DicomViewerLaunchManifestRequestInput> = z.object({
	viewerKind: dicomViewerKindSchema.default("ohif"),
	series: dicomSeriesPreviewGroupSchema,
	viewerState: imagingViewerSessionStateSchema.nullable().optional(),
	annotations: z.array(imagingViewerAnnotationSchema).max(200).default([]),
	dicomWebBaseUrl: httpUrlSchema.nullable().optional(),
	ohifBaseUrl: httpUrlSchema.nullable().optional(),
	externalViewerPath: externalViewerPathSchema.nullable().optional(),
	allowExternalHandoff: z.boolean().default(true),
}).strict();

export type DicomViewerLaunchManifestRequest = {
	annotations: {
		type: "note" | "implant_axis" | "nerve_canal" | "panoramic_curve" | "bone_density_probe" | "surgical_guide" | "distance" | "angle" | "roi" | "area_roi" | "volume_roi" | "landmark";
		note: string | null;
		id: string;
		label: string;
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
	isVisible?: boolean | undefined;
	}[];
	viewerKind: "ohif" | "cornerstone3d" | "weasis" | "radiant" | "external_url";
	series: {
		status: "ready" | "warning" | "blocked";
		id: string;
		patientId: string | null;
		warnings: string[];
		patientName: string | null;
		kind: "photo" | "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "other" | null;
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
			volumeCandidate: boolean;
			canOpenMpr: boolean;
			canBuildPanoramic: boolean;
			recommendedLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
			minSliceCount: number;
			projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
			tools: ("window_level" | "pan" | "zoom" | "measure_distance" | "measure_angle" | "implant_axis" | "implant_library" | "nerve_canal"
				| "panoramic_curve" | "bone_density_probe" | "surgical_guide" | "reset" | "crosshair" | "area_roi" | "volume_roi" | "mpr_3up"
				| "slice_scroll" | "rotate_axes" | "oblique_planes" | "measurement" | "export_snapshot" | "external_open")[];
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
	allowExternalHandoff: boolean;
	viewerState?: {
		mode: "two_d" | "stack" | "mpr" | "photo";
		zoom: number;
		activeTool: "window_level" | "pan" | "zoom" | "rotate" | "invert" | "measure_distance" | "measure_angle" | "measure_area"
			| "measure_volume" | "note" | "implant_axis" | "implant_library" | "nerve_canal" | "panoramic_curve" | "bone_density_probe"
			| "surgical_guide" | "reset";
		activeQuickActionId: string | null;
		windowPreset: "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth" | "custom";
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
		projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
		axisDeg: number;
		slabMm: number;
		crosshair: boolean;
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
	dicomWebBaseUrl?: string | null | undefined;
	ohifBaseUrl?: string | null | undefined;
	externalViewerPath?: string | null | undefined;
};
export type DicomViewerLaunchManifestRequestInput = {
	series: {
		status: "ready" | "warning" | "blocked";
		id: string;
		patientId: string | null;
		warnings: string[];
		patientName: string | null;
		kind: "photo" | "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "other" | null;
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
			volumeCandidate: boolean;
			canOpenMpr: boolean;
			canBuildPanoramic: boolean;
			recommendedLayout: "none" | "two_d_stack" | "mpr_3up" | "mpr_4up" | "external_only";
			minSliceCount: number;
			projections: ("axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction")[];
			tools: ("window_level" | "pan" | "zoom" | "measure_distance" | "measure_angle" | "implant_axis" | "implant_library" | "nerve_canal"
				| "panoramic_curve" | "bone_density_probe" | "surgical_guide" | "reset" | "crosshair" | "area_roi" | "volume_roi" | "mpr_3up"
				| "slice_scroll" | "rotate_axes" | "oblique_planes" | "measurement" | "export_snapshot" | "external_open")[];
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
	annotations?: {
		type: "note" | "implant_axis" | "nerve_canal" | "panoramic_curve" | "bone_density_probe" | "surgical_guide" | "distance" | "angle" | "roi" | "area_roi" | "volume_roi" | "landmark";
		note: string | null;
		id: string;
		label: string;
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
	isVisible?: boolean | undefined;
	}[] | undefined;
	viewerKind?: "ohif" | "cornerstone3d" | "weasis" | "radiant" | "external_url" | undefined;
	viewerState?: {
		mode: "two_d" | "stack" | "mpr" | "photo";
		zoom: number;
		activeTool: "window_level" | "pan" | "zoom" | "rotate" | "invert" | "measure_distance" | "measure_angle" | "measure_area"
			| "measure_volume" | "note" | "implant_axis" | "implant_library" | "nerve_canal" | "panoramic_curve" | "bone_density_probe"
			| "surgical_guide" | "reset";
		windowPreset: "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth" | "custom";
		windowCenter: number | null;
		windowWidth: number | null;
		brightness: number;
		contrast: number;
		inverted: boolean;
		rotationDeg: number;
		flipHorizontal: boolean;
		panX: number;
		panY: number;
		projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
		axisDeg: number;
		slabMm: number;
		crosshair: boolean;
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
	dicomWebBaseUrl?: string | null | undefined;
	ohifBaseUrl?: string | null | undefined;
	externalViewerPath?: string | null | undefined;
	allowExternalHandoff?: boolean | undefined;
};

export const dicomViewerLaunchManifestResponseSchema: z.ZodType<DicomViewerLaunchManifestResponse, z.ZodTypeDef, DicomViewerLaunchManifestResponseInput> = z
	.object({
		viewerKind: dicomViewerKindSchema,
		launchMode: dicomViewerLaunchModeSchema,
		viewerUrl: z.string().nullable(),
		studyInstanceUid: z.string().nullable(),
		seriesInstanceUid: z.string().nullable(),
		dataSource: z.object({
			kind: dicomViewerDataSourceKindSchema,
			qidoRoot: z.string().nullable(),
			wadoRoot: z.string().nullable(),
			stowRoot: z.string().nullable(),
			studyInstanceUid: z.string().nullable(),
			seriesInstanceUid: z.string().nullable(),
			sourceKind: imagingSourceKindSchema,
			sourceName: z.string(),
		}),
		displaySetSelector: z.object({
			preferredLayout: dicomMprReadinessSchema.shape.recommendedLayout,
			projections: z.array(dicomMprProjectionSchema),
			studyInstanceUid: z.string().nullable(),
			seriesInstanceUid: z.string().nullable(),
		}),
		cornerstoneVolumeId: z.string().nullable(),
		resourcePolicy: dicomMprResourcePolicySchema,
		viewerState: imagingViewerSessionStateSchema.nullable(),
		annotations: z.array(imagingViewerAnnotationSchema),
		warnings: z.array(z.string()),
		nextAction: z.string(),
	})
	.superRefine((manifest, ctx) => {
		const reject = (message: string) => {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["viewerUrl"],
				message,
			});
		};

		switch (manifest.launchMode) {
			case "dicomweb_url": {
				if (manifest.viewerUrl === null) {
					reject(
						"режим dicomweb_url запускает внешний просмотр по адресу: viewerUrl не может быть null",
					);
					return;
				}
				if (!httpUrlSchema.safeParse(manifest.viewerUrl).success) {
					reject(
						"в режиме dicomweb_url адрес должен начинаться с http:// или https://",
					);
				}
				return;
			}
			case "external_handoff": {
				if (manifest.viewerUrl === null) return;
				const path = externalViewerPathSchema.safeParse(manifest.viewerUrl);
				if (!path.success) {
					reject("путь к внешнему просмотрщику длиннее допустимого");
				}
				return;
			}
			case "local_manifest":
			case "blocked": {
				if (manifest.viewerUrl !== null) {
					reject(
						`режим ${manifest.launchMode} не открывает внешний просмотр: viewerUrl обязан быть null`,
					);
				}
				return;
			}
		}
	});

export type DicomViewerLaunchManifestResponse = {
	annotations: {
		type: "note" | "implant_axis" | "nerve_canal" | "panoramic_curve" | "bone_density_probe" | "surgical_guide" | "distance" | "angle" | "roi" | "area_roi" | "volume_roi" | "landmark";
		note: string | null;
		id: string;
		label: string;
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
	isVisible?: boolean | undefined;
	}[];
	warnings: string[];
	viewerKind: "ohif" | "cornerstone3d" | "weasis" | "radiant" | "external_url";
	studyInstanceUid: string | null;
	seriesInstanceUid: string | null;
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
	viewerState: {
		mode: "two_d" | "stack" | "mpr" | "photo";
		zoom: number;
		activeTool: "window_level" | "pan" | "zoom" | "rotate" | "invert" | "measure_distance" | "measure_angle" | "measure_area"
			| "measure_volume" | "note" | "implant_axis" | "implant_library" | "nerve_canal" | "panoramic_curve" | "bone_density_probe"
			| "surgical_guide" | "reset";
		activeQuickActionId: string | null;
		windowPreset: "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth" | "custom";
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
		projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
		axisDeg: number;
		slabMm: number;
		crosshair: boolean;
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
	launchMode: "external_handoff" | "blocked" | "dicomweb_url" | "local_manifest";
	viewerUrl: string | null;
	dataSource: {
		kind: "dicomweb" | "none" | "local_files" | "external_viewer";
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
	cornerstoneVolumeId: string | null;
};
export type DicomViewerLaunchManifestResponseInput = {
	annotations: {
		type: "note" | "implant_axis" | "nerve_canal" | "panoramic_curve" | "bone_density_probe" | "surgical_guide" | "distance" | "angle" | "roi" | "area_roi" | "volume_roi" | "landmark";
		note: string | null;
		id: string;
		label: string;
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
	isVisible?: boolean | undefined;
	}[];
	warnings: string[];
	viewerKind: "ohif" | "cornerstone3d" | "weasis" | "radiant" | "external_url";
	studyInstanceUid: string | null;
	seriesInstanceUid: string | null;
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
	viewerState: {
		mode: "two_d" | "stack" | "mpr" | "photo";
		zoom: number;
		activeTool: "window_level" | "pan" | "zoom" | "rotate" | "invert" | "measure_distance" | "measure_angle" | "measure_area"
			| "measure_volume" | "note" | "implant_axis" | "implant_library" | "nerve_canal" | "panoramic_curve" | "bone_density_probe"
			| "surgical_guide" | "reset";
		windowPreset: "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth" | "custom";
		windowCenter: number | null;
		windowWidth: number | null;
		brightness: number;
		contrast: number;
		inverted: boolean;
		rotationDeg: number;
		flipHorizontal: boolean;
		panX: number;
		panY: number;
		projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
		axisDeg: number;
		slabMm: number;
		crosshair: boolean;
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
	launchMode: "external_handoff" | "blocked" | "dicomweb_url" | "local_manifest";
	viewerUrl: string | null;
	dataSource: {
		kind: "dicomweb" | "none" | "local_files" | "external_viewer";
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
	cornerstoneVolumeId: string | null;
};

export const dicomViewerToolStateTargetSchema = z.enum([
	"cornerstone3d",
	"ohif",
	"generic_json",
	"external_viewer",
]);

export type DicomViewerToolStateTarget = z.infer<
	typeof dicomViewerToolStateTargetSchema
>;

export const dicomViewerViewportTypeSchema = z.enum([
	"stack",
	"volume",
	"derived",
]);

export type DicomViewerViewportType = z.infer<
	typeof dicomViewerViewportTypeSchema
>;

export const dicomViewerToolModeSchema = z.enum([
	"active",
	"passive",
	"enabled",
	"disabled",
]);

export type DicomViewerToolMode = z.infer<typeof dicomViewerToolModeSchema>;

export const dicomViewerTargetToolSchema = z.enum([
	"WindowLevelTool",
	"PanTool",
	"ZoomTool",
	"StackScrollTool",
	"CrosshairsTool",
	"LengthTool",
	"AngleTool",
	"ArrowAnnotateTool",
	"RectangleROITool",
	"BidirectionalTool",
	"SplineROITool",
	"PlanarFreehandROITool",
	"ProbeTool",
]);

export type DicomViewerTargetTool = z.infer<typeof dicomViewerTargetToolSchema>;

export const dicomViewerToolConfigSchema: z.ZodType<DicomViewerToolConfig> = z.object({
	crmTool: imagingViewerToolSchema,
	targetTool: dicomViewerTargetToolSchema,
	mode: dicomViewerToolModeSchema,
	shortcut: z.string().max(20).nullable(),
	reason: z.string(),
}).strict();

export type DicomViewerToolConfig = {
	mode: "active" | "passive" | "enabled" | "disabled";
	crmTool: "window_level" | "pan" | "zoom" | "rotate" | "invert" | "measure_distance" | "measure_angle" | "measure_area" | "measure_volume"
		| "note" | "implant_axis" | "implant_library" | "nerve_canal" | "panoramic_curve" | "bone_density_probe" | "surgical_guide" | "reset";
	targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
		| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
	shortcut: string | null;
	reason: string;
};

export const dicomViewerViewportStateSchema: z.ZodType<DicomViewerViewportState, z.ZodTypeDef, DicomViewerViewportStateInput> = z.object({
	viewportId: z.string(),
	viewportType: dicomViewerViewportTypeSchema,
	projection: dicomMprProjectionSchema.nullable(),
	volumeId: z.string().nullable(),
	referencedImageId: z.string().nullable(),
	sliceIndex: z.number().int().nonnegative().nullable().default(null),
	windowPreset: imagingViewerWindowPresetSchema,
	windowCenter: z.number().nullable(),
	windowWidth: z.number().positive().nullable(),
	zoom: z.number().min(0.1).max(10),
	rotationDeg: z.number().int(),
	slabMm: z.number().positive().max(100),
	axisDeg: z.number().min(-180).max(180),
	crosshair: z.boolean(),
	linkedPlanes: z.boolean(),
}).strict();

export type DicomViewerViewportState = {
	zoom: number;
	windowPreset: "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth" | "custom";
	windowCenter: number | null;
	windowWidth: number | null;
	rotationDeg: number;
	sliceIndex: number | null;
	projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
	axisDeg: number;
	slabMm: number;
	crosshair: boolean;
	linkedPlanes: boolean;
	viewportId: string;
	viewportType: "stack" | "volume" | "derived";
	volumeId: string | null;
	referencedImageId: string | null;
};
export type DicomViewerViewportStateInput = {
	zoom: number;
	windowPreset: "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth" | "custom";
	windowCenter: number | null;
	windowWidth: number | null;
	rotationDeg: number;
	projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
	axisDeg: number;
	slabMm: number;
	crosshair: boolean;
	linkedPlanes: boolean;
	viewportId: string;
	viewportType: "stack" | "volume" | "derived";
	volumeId: string | null;
	referencedImageId: string | null;
	sliceIndex?: number | null | undefined;
};

export const dicomViewerToolStatePointSchema: z.ZodType<DicomViewerToolStatePoint> = z.object({
	world: z.tuple([z.number(), z.number(), z.number()]),
	canvas: z.tuple([z.number(), z.number()]).nullable(),
	plane: dicomMprProjectionSchema.nullable(),
	sourceIndex: z.number().int().nonnegative(),
}).strict();

export type DicomViewerToolStatePoint = {
	plane: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
	world: [number, number, number];
	canvas: [number, number] | null;
	sourceIndex: number;
};

export const dicomViewerToolStateAnnotationSchema: z.ZodType<DicomViewerToolStateAnnotation> = z.object({
	id: z.string(),
	sourceAnnotationId: z.string(),
	targetTool: dicomViewerTargetToolSchema,
	type: imagingViewerAnnotationTypeSchema,
	label: z.string(),
	semanticRole: imagingViewerAnnotationSemanticRoleSchema.nullable().optional(),
	isVisible: z.boolean().optional(),
	toothCode: z.string().nullable(),
	note: z.string().nullable(),
	viewportId: z.string(),
	frameOfReferenceUid: z.string().nullable(),
	referencedImageId: z.string().nullable(),
	measurement: z.object({
		value: z.number().nullable(),
		unit: z.string().nullable(),
	}),
	points: z.array(dicomViewerToolStatePointSchema).max(64),
	locked: z.boolean(),
	needsReview: z.boolean(),
	warnings: z.array(z.string()),
}).strict();

export type DicomViewerToolStateAnnotation = {
	type: "note" | "implant_axis" | "nerve_canal" | "panoramic_curve" | "bone_density_probe" | "surgical_guide" | "distance" | "angle" | "roi" | "area_roi" | "volume_roi" | "landmark";
	note: string | null;
	id: string;
	label: string;
	toothCode: string | null;
	points: {
		plane: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
		world: [number, number, number];
		canvas: [number, number] | null;
		sourceIndex: number;
	}[];
	warnings: string[];
	measurement: {
		value: number | null;
		unit: string | null;
	};
	targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
		| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
	viewportId: string;
	referencedImageId: string | null;
	sourceAnnotationId: string;
	frameOfReferenceUid: string | null;
	locked: boolean;
	needsReview: boolean;
	semanticRole?: "ridge_width" | "bone_height" | "clearance" | "generic" | null | undefined;
	isVisible?: boolean | undefined;
};

export const dicomViewerPlanningTaskKindSchema = z.enum([
	"panoramic_reconstruction",
	"cross_section_curve",
	"distance_measurement",
	"angle_measurement",
	"area_roi",
	"volume_roi",
	"implant_axis",
	"implant_library",
	"nerve_canal",
	"bone_density_probe",
	"surgical_guide",
]);

export type DicomViewerPlanningTaskKind = z.infer<
	typeof dicomViewerPlanningTaskKindSchema
>;

export const dicomViewerPlanningTaskSchema: z.ZodType<DicomViewerPlanningTask, z.ZodTypeDef, DicomViewerPlanningTaskInput> = z.object({
	id: z.string(),
	kind: dicomViewerPlanningTaskKindSchema,
	title: z.string(),
	targetTool: dicomViewerTargetToolSchema,
	projection: dicomMprProjectionSchema.nullable(),
	windowPreset: imagingViewerWindowPresetSchema,
	slabMm: z.number().positive().max(100),
	axisDeg: z.number().min(-180).max(180),
	requiresVolume: z.boolean(),
	status: z.enum(["active", "ready", "blocked"]),
	outputUnit: z.string().max(40).nullable(),
	implantPlan: imagingViewerImplantPlanSchema.nullable().default(null),
	reason: z.string(),
	warnings: z.array(z.string()),
}).strict();

export type DicomViewerPlanningTask = {
	status: "ready" | "blocked" | "active";
	windowPreset: "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth" | "custom";
	projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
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
	id: string;
	warnings: string[];
	kind: "panoramic_reconstruction" | "implant_axis" | "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide"
		| "area_roi" | "volume_roi" | "cross_section_curve" | "distance_measurement" | "angle_measurement";
	targetTool: "WindowLevelTool" | "PanTool" | "ZoomTool" | "StackScrollTool" | "CrosshairsTool" | "LengthTool" | "AngleTool"
		| "ArrowAnnotateTool" | "RectangleROITool" | "BidirectionalTool" | "SplineROITool" | "PlanarFreehandROITool" | "ProbeTool";
	reason: string;
	title: string;
	requiresVolume: boolean;
	outputUnit: string | null;
};
export type DicomViewerPlanningTaskInput = {
	status: "ready" | "blocked" | "active";
	windowPreset: "photo" | "bone" | "soft_tissue" | "implant" | "endo" | "caries" | "perio" | "teeth" | "custom";
	projection: "axial" | "coronal" | "sagittal" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | "panoramic" | "3d_reconstruction" | null;
	axisDeg: number;
	slabMm: number;
	id: string;
	warnings: string[];
	kind: "panoramic_reconstruction" | "implant_axis" | "implant_library" | "nerve_canal" | "bone_density_probe" | "surgical_guide"
		| "area_roi" | "volume_roi" | "cross_section_curve" | "distance_measurement" | "angle_measurement";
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
};

export const dicomClientRuntimeSurfaceSchema = z.enum([
	"mobile_web",
	"tablet_web",
	"desktop_web",
	"desktop_app",
	"unknown",
]);

export type DicomClientRuntimeSurface = z.infer<
	typeof dicomClientRuntimeSurfaceSchema
>;

export const dicomDirectoryHandlePersistenceSchema = z.enum([
	"unsupported",
	"session_only",
	"persisted_handle",
]);

export type DicomDirectoryHandlePersistence = z.infer<
	typeof dicomDirectoryHandlePersistenceSchema
>;

export const dicomWorkstationClientFactsSchema: z.ZodType<DicomWorkstationClientFacts> = z.object({
	deviceMemoryGb: z.number().positive().nullable(),
	hardwareConcurrency: z.number().int().positive().nullable(),
	webgl2Supported: z.boolean(),
	webglVendor: z.string().max(180).nullable().optional(),
	webglRenderer: z.string().max(240).nullable().optional(),
	maxTextureSize: z.number().int().positive().nullable().optional(),
	max3dTextureSize: z.number().int().positive().nullable().optional(),
	maxRenderbufferSize: z.number().int().positive().nullable().optional(),
	devicePixelRatio: z.number().positive().nullable().optional(),
	offscreenCanvasSupported: z.boolean().optional(),
	webWorkerSupported: z.boolean().optional(),
	indexedDbSupported: z.boolean(),
	storageQuotaMb: z.number().int().nonnegative().nullable(),
	storageUsageMb: z.number().int().nonnegative().nullable(),
	online: z.boolean(),
	runtimeSurfaceHint: dicomClientRuntimeSurfaceSchema.optional(),
	desktopShellBridgeSupported: z.boolean().optional(),
	directoryPickerSupported: z.boolean().optional(),
	directoryHandlePersistence: dicomDirectoryHandlePersistenceSchema.optional(),
	userAgent: z.string().max(300).nullable().optional(),
	platform: z.string().max(120).nullable().optional(),
	hardwareTier: hardwareTierSchema.optional(),
	hardwareScore: z.number().int().min(0).max(100).optional(),
	gpuType: hardwareGpuTypeSchema.optional(),
}).strict();

export type DicomWorkstationClientFacts = {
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

export const dicomClientNetworkModeSchema = z.enum([
	"online",
	"offline_local",
	"offline_remote_blocked",
]);

export type DicomClientNetworkMode = z.infer<
	typeof dicomClientNetworkModeSchema
>;

export const dicomClientExecutionLaneSchema = z.enum([
	"metadata_only",
	"external_or_local_viewer",
	"browser_preview",
	"browser_mpr",
	"desktop_app_mpr",
]);

export type DicomClientExecutionLane = z.infer<
	typeof dicomClientExecutionLaneSchema
>;

export const dicomClientRuntimeProfileSchema: z.ZodType<DicomClientRuntimeProfile> = z.object({
	surface: dicomClientRuntimeSurfaceSchema,
	networkMode: dicomClientNetworkModeSchema,
	executionLane: dicomClientExecutionLaneSchema,
	mobileConstrained: z.boolean(),
	desktopAppPreferred: z.boolean(),
	canUseLocalFiles: z.boolean(),
	canUseRemoteArchive: z.boolean(),
	canUseBrowserMpr: z.boolean(),
	label: z.string(),
	nextAction: z.string(),
	warnings: z.array(z.string()),
}).strict();

export type DicomClientRuntimeProfile = {
	label: string;
	warnings: string[];
	nextAction: string;
	surface: "unknown" | "mobile_web" | "tablet_web" | "desktop_web" | "desktop_app";
	networkMode: "online" | "offline_local" | "offline_remote_blocked";
	executionLane: "metadata_only" | "external_or_local_viewer" | "browser_preview" | "browser_mpr" | "desktop_app_mpr";
	mobileConstrained: boolean;
	desktopAppPreferred: boolean;
	canUseLocalFiles: boolean;
	canUseRemoteArchive: boolean;
	canUseBrowserMpr: boolean;
};

export type DicomWorkstationReadinessCheckSchemaData = { status: "pass" | "warn" | "fail"; id: string; label: string; nextAction: string; detail: string; };

export const dicomWorkstationReadinessCheckSchema: z.ZodType<DicomWorkstationReadinessCheckSchemaData> = z.object({
	id: z.string(),
	label: z.string(),
	status: z.enum(["pass", "warn", "fail"]),
	detail: z.string(),
	nextAction: z.string(),
}).strict();
