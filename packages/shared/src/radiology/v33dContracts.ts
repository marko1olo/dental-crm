import { z } from "zod";

export const V3_3D_ADVISORY_DISCLAIMER_RU =
	"Носит справочно-навигационный характер. Финальное клиническое решение, проверку прилегания и утверждение конструкции принимает лечащий врач.";

export const VALID_FDI_TOOTH_NUMBERS = [
	11, 12, 13, 14, 15, 16, 17, 18, 21, 22, 23, 24, 25, 26, 27, 28, 31, 32, 33,
	34, 35, 36, 37, 38, 41, 42, 43, 44, 45, 46, 47, 48, 51, 52, 53, 54, 55, 61,
	62, 63, 64, 65, 71, 72, 73, 74, 75, 81, 82, 83, 84, 85,
] as const;

const VALID_FDI_SET = new Set<number>(VALID_FDI_TOOTH_NUMBERS);

export function isValidFdiToothNumber(value: number): boolean {
	return Number.isInteger(value) && VALID_FDI_SET.has(value);
}

export const fdiToothSchema = z
	.number()
	.int()
	.refine((v) => isValidFdiToothNumber(v), {
		message: "Недопустимый номер зуба по системе FDI (11–85).",
	});

export const point3TupleSchema = z.tuple([
	z.number().finite(),
	z.number().finite(),
	z.number().finite(),
]);

export const v33dMatrix4x4Schema = z.array(z.number().finite()).length(16);

export const cbctStlJawSchema = z.enum(["maxilla", "mandible"]);
export type CbctStlJawDto = z.infer<typeof cbctStlJawSchema>;

export const cbctStlRegistrationUpsertSchema = z
	.object({
		imagingStudyId: z.string().uuid(),
		patientId: z.string().uuid().nullable().optional(),
		jaw: cbctStlJawSchema,
		scanFormat: z.enum(["stl", "ply"]),
		scanSha256: z.string().regex(/^[0-9a-f]{64}$/i),
		storageKey: z.string().min(1).max(400).nullable().optional(),
		scrubbedHeader: z.boolean().default(true),
		rigidMatrix4x4: v33dMatrix4x4Schema,
		rmsErrorMm: z.number().finite().min(0).max(50),
		p95ErrorMm: z.number().finite().min(0).max(100),
		correspondenceRatio: z.number().finite().min(0).max(1),
		landmarkCount: z.number().int().min(0).max(500),
		registrationMode: z.enum([
			"three_point_kabsch_icp",
			"dual_scan_fiducials",
			"manual_kabsch",
		]),
	})
	.strict();

export type CbctStlRegistrationUpsertInput = z.infer<
	typeof cbctStlRegistrationUpsertSchema
>;

export const multiImplantFixtureInputSchema = z
	.object({
		id: z.string().min(1).max(120),
		toothFdi: fdiToothSchema,
		brand: z.string().min(1).max(80).default("Osstem"),
		lineName: z.string().max(80).optional(),
		diameterMm: z.number().finite().min(2.0).max(8.0),
		lengthMm: z.number().finite().min(4.0).max(25.0),
		apexMm: point3TupleSchema,
		platformMm: point3TupleSchema,
		sleeveOffsetMm: z.number().finite().min(2.0).max(15.0).default(9.0),
		sleeveOuterDiameterMm: z.number().finite().min(3.5).max(8.0).default(5.0),
		sleeveHeightMm: z.number().finite().min(2.5).max(8.0).default(4.5),
		mucosaThicknessMm: z.number().finite().min(0.3).max(10.0).nullable().optional(),
		prostheticConnection: z
			.enum(["internal_hex", "conical_hex", "external_hex"])
			.default("conical_hex"),
		muaAngleDeg: z
			.union([z.literal(0), z.literal(17), z.literal(30), z.literal(45)])
			.optional(),
		muaCollarMm: z.number().finite().min(0.5).max(6.0).optional(),
		isTilted: z.boolean().optional(),
	})
	.strict();

export type MultiImplantFixtureInput = z.infer<
	typeof multiImplantFixtureInputSchema
>;

export const multiImplantProtocolTypeSchema = z.enum([
	"single_implant",
	"all_on_4",
	"all_on_6",
	"zygomatic",
	"custom_bridge",
]);

export const cbctMultiImplantPlanUpsertSchema = z
	.object({
		patientId: z.string().uuid().nullable().optional(),
		stlRegistrationId: z.string().uuid().nullable().optional(),
		protocolType: multiImplantProtocolTypeSchema,
		jaw: cbctStlJawSchema,
		cantileverPolicy: z.enum(["standard", "conservative"]).default("standard"),
		implants: z.array(multiImplantFixtureInputSchema).min(1).max(16),
		estimatedProstheticCostKopecks: z.number().int().min(0).default(0),
		status: z
			.enum(["draft", "approved", "sent_to_lab", "archived"])
			.default("draft"),
	})
	.strict();

export type CbctMultiImplantPlanUpsertInput = z.infer<
	typeof cbctMultiImplantPlanUpsertSchema
>;

export const sinusGbrSideSchema = z.enum(["right", "left", "anterior"]);
export const sinusGbrProcedureSchema = z.enum([
	"lateral_sinus_lift",
	"crestal_sinus_lift",
	"horizontal_gbr",
	"vertical_gbr",
]);
export const sinusMembraneStatusSchema = z.enum([
	"normal",
	"mild_thickening",
	"moderate_thickening",
	"pathology_consult",
]);

export const cbctSinusGbrAssessRequestSchema = z
	.object({
		imagingStudyId: z.string().uuid(),
		patientId: z.string().uuid().nullable().optional(),
		side: sinusGbrSideSchema,
		targetToothFdi: fdiToothSchema.nullable().optional(),
		procedureType: sinusGbrProcedureSchema,
		residualBoneHeightMm: z.number().finite().min(0).max(35),
		plannedLiftHeightMm: z.number().finite().min(0).max(20),
		schneiderianMembraneMm: z.number().finite().min(0).max(30).nullable().optional(),
		membraneStatus: sinusMembraneStatusSchema,
		septaDetected: z.boolean().default(false),
		septaCount: z.number().int().min(0).max(12).default(0),
		psaArteryDetected: z.boolean().default(false),
		psaDiameterMm: z.number().finite().min(0).max(8).nullable().optional(),
		psaHeightFromCrestMm: z.number().finite().min(0).max(40).nullable().optional(),
		estimatedGraftVolumeCm3: z.number().finite().min(0).max(25),
		recommendedMaterialVolumeCm3: z.number().finite().min(0).max(30),
		voxelCount: z.number().int().min(0).optional(),
		notes: z.string().max(1000).optional(),
	})
	.strict();

export type CbctSinusGbrAssessRequestInput = z.infer<
	typeof cbctSinusGbrAssessRequestSchema
>;

export const endoRootLabelSchema = z.enum([
	"single",
	"MB",
	"DB",
	"P",
	"ML",
	"DL",
	"D",
	"B",
]);

export type EndoRootLabel = z.infer<typeof endoRootLabelSchema>;

export const cbctEndoCriticRequestSchema = z
	.object({
		imagingStudyId: z.string().uuid(),
		patientId: z.string().uuid().nullable().optional(),
		toothFdi: fdiToothSchema,
		rootLabel: endoRootLabelSchema.default("single"),
		collageImageBase64: z.string().min(64).max(18_000_000),
		collageMimeType: z.enum(["image/png", "image/jpeg"]).default("image/png"),
		beamHardeningFlag: z.boolean().default(false),
		roiSizeMm: z.number().finite().min(5).max(30).default(12),
		axialSliceOffsetsMm: z.array(z.number().finite()).max(12).default([]),
		clinicalSymptomSummary: z.string().max(500).optional(),
	})
	.strict();

export type CbctEndoCriticRequestInput = z.infer<
	typeof cbctEndoCriticRequestSchema
>;

export const cbctSinusGbrCriticRequestSchema = z
	.object({
		imagingStudyId: z.string().uuid(),
		patientId: z.string().uuid().nullable().optional(),
		side: sinusGbrSideSchema,
		procedureType: sinusGbrProcedureSchema,
		collageImageBase64: z.string().min(64).max(18_000_000),
		collageMimeType: z.enum(["image/png", "image/jpeg"]).default("image/png"),
		residualBoneHeightMm: z.number().finite().min(0).max(35),
		plannedLiftHeightMm: z.number().finite().min(0).max(20),
		estimatedGraftVolumeCm3: z.number().finite().min(0).max(25),
		schneiderianMembraneMm: z.number().finite().min(0).max(30).nullable().optional(),
		septaDetected: z.boolean().default(false),
		psaArteryDetected: z.boolean().default(false),
	})
	.strict();

export type CbctSinusGbrCriticRequestInput = z.infer<
	typeof cbctSinusGbrCriticRequestSchema
>;

export const cbctMultiImplantCriticRequestSchema = z
	.object({
		imagingStudyId: z.string().uuid(),
		patientId: z.string().uuid().nullable().optional(),
		multiImplantPlanId: z.string().uuid().nullable().optional(),
		protocolType: multiImplantProtocolTypeSchema,
		jaw: cbctStlJawSchema,
		collageImageBase64: z.string().min(64).max(18_000_000),
		collageMimeType: z.enum(["image/png", "image/jpeg"]).default("image/png"),
		apSpreadMm: z.number().finite().min(0).max(80),
		maxCantileverMm: z.number().finite().min(0).max(50),
		maxDivergenceDeg: z.number().finite().min(0).max(90),
		hasCollisionRisk: z.boolean().default(false),
		implantCount: z.number().int().min(1).max(16),
	})
	.strict();

export type CbctMultiImplantCriticRequestInput = z.infer<
	typeof cbctMultiImplantCriticRequestSchema
>;

export const surgicalGuideSendToLabSchema = z
	.object({
		patientId: z.string().uuid().nullable().optional(),
		multiImplantPlanId: z.string().uuid().nullable().optional(),
		stlRegistrationId: z.string().uuid().nullable().optional(),
		labPartnerId: z.string().uuid().nullable().optional(),
		implantPassportId: z.string().uuid().nullable().optional(),
		sleeveSystem: z.string().min(1).max(120).default("DENTE-SLEEVE-5.0"),
		guideFeeKopecks: z.number().int().min(0).default(0),
		clinicalNotes: z.string().max(1000).optional(),
		preferredDueDateIso: z.string().max(40).optional(),
		registrationMatrix4x4: v33dMatrix4x4Schema.optional(),
		implants: z.array(multiImplantFixtureInputSchema).min(1).max(16),
	})
	.strict();

export type SurgicalGuideSendToLabInput = z.infer<
	typeof surgicalGuideSendToLabSchema
>;

export interface MultiImplantSleeveAxisDto {
	readonly implantId: string;
	readonly toothFdi: number;
	readonly platformMm: readonly [number, number, number];
	readonly apexMm: readonly [number, number, number];
	readonly axisUnitVec: readonly [number, number, number];
	readonly sleeveCenterMm: readonly [number, number, number];
	readonly sleeveOuterDiameterMm: number;
	readonly sleeveInnerDiameterMm: number;
	readonly sleeveHeightMm: number;
	readonly sleeveOffsetMm: number;
	readonly recommendedDrillLengthMm: number;
	readonly muaAngleDeg: 0 | 17 | 30 | 45;
	readonly muaCollarMm: number | null;
}

export interface DenteGuideManifestV1 {
	readonly format: "DENTE-GUIDE-v1";
	readonly createdAtIso: string;
	readonly studyId: string;
	readonly sleeveSystem: string;
	readonly toothFdiList: readonly number[];
	readonly registrationMatrixCbctToStl4x4: readonly number[];
	readonly minSleeveClearanceMm: number;
	readonly sleeveCollisionWarning: boolean;
	readonly piiScrubbed: true;
	readonly sleeves: readonly MultiImplantSleeveAxisDto[];
}
