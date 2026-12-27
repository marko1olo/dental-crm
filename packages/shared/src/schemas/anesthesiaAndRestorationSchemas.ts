import { z } from "zod";

export const restorationTypeSchema = z.enum([
	"crown_monolithic",
	"crown_layered_cutback",
	"inlay",
	"onlay",
	"overlay",
	"veneer_laminate",
	"endocrown",
	"bridge_retainer",
	"bridge_pontic",
	"custom_abutment_tibase",
	"screw_retained_crown",
	"surgical_guide",
	"occlusal_splint_nightguard",
	"clear_aligner_stage",
	"digital_waxup_mockup",
]);

export type RestorationType = z.infer<typeof restorationTypeSchema>;

export const restorationMaterialSchema = z.enum([
	"zirconia_3y_high_strength",
	"zirconia_4y_high_translucent",
	"zirconia_5y_ultra_translucent",
	"zirconia_multilayer_gradient",
	"emax_lithium_disilicate_cad",
	"emax_lithium_disilicate_press",
	"pmma_cad_provisional",
	"composite_lab_nanohybrid",
	"titanium_grade_5",
	"cocr_milled_cast",
	"peek_biohpp",
	"resin_3d_surgical_guide",
	"resin_3d_splint_biocompatible",
]);

export type RestorationMaterial = z.infer<typeof restorationMaterialSchema>;

export const stumpPreparationShadeSchema = z.enum([
	"ND1",
	"ND2",
	"ND3",
	"ND4",
	"ND5",
	"ND6",
	"ND7",
	"ND8",
	"ND9",
]);

export type StumpPreparationShade = z.infer<typeof stumpPreparationShadeSchema>;

export const zonalShadeSpecificationSchema = z.object({
	cervical: z.string().trim().min(1).optional().nullable(),
	body: z.string().trim().min(1).optional().nullable(),
	incisal: z.string().trim().min(1).optional().nullable(),
	stumpPreparation: stumpPreparationShadeSchema.optional().nullable(),
	translucency: z.enum(["UTML", "STML", "HT", "MT", "LT", "MO", "HO"]).optional().nullable(),
	mamelons: z.boolean().default(false),
	calcifications: z.boolean().default(false),
}).strict();

export type ZonalShadeSpecification = z.infer<typeof zonalShadeSpecificationSchema>;

export const labOrderMilestoneSchema = z.enum([
	"draft",
	"submitted",
	"cad_intake_verified",
	"digital_design_cad",
	"doctor_preview_pending",
	"design_revision",
	"cam_production",
	"sintering_crystallization",
	"ceramic_glaze_finish",
	"quality_control_passed",
	"shipped_courier",
	"clinic_received",
	"clinical_try_in",
	"refitting_remake",
	"final_cementation",
	"closed_warranty",
	"cancelled",
]);

export type LabOrderMilestone = z.infer<typeof labOrderMilestoneSchema>;

export const implantSystemBrandSchema = z.enum([
	"internal_hex",
	"conical_connection",
	"external_hex",
	"tissue_level_synocta",
	"multi_unit",
	"custom_tibase",
	"other",
]);

export type ImplantSystemBrand = z.infer<typeof implantSystemBrandSchema>;

export const boneDensityClassSchema = z.enum(["D1", "D2", "D3", "D4"]);

export type BoneDensityClass = z.infer<typeof boneDensityClassSchema>;

export const surgicalImplantProtocolSchema = z.enum([
	"submerged_two_stage",
	"transgingival_one_stage",
	"immediate_provisionalization",
	"immediate_functional_loading",
	"delayed_loading",
]);

export type SurgicalImplantProtocol = z.infer<typeof surgicalImplantProtocolSchema>;

export const stabilityEvaluationStatusSchema = z.enum([
	"primary_mechanical_high",
	"primary_mechanical_adequate",
	"biological_dip_phase",
	"secondary_osseointegrated",
	"fibrous_encapsulation_failing",
	"integrated_stable",
]);

export type StabilityEvaluationStatus = z.infer<typeof stabilityEvaluationStatusSchema>;

export const torqueCurveSampleSchema = z.object({
	depthMm: z.number().min(0).max(25),
	torqueNcm: z.number().min(0).max(120),
}).strict();

export type TorqueCurveSample = z.infer<typeof torqueCurveSampleSchema>;
