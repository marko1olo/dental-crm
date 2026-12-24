import { z } from "zod";
import {
	clinicalRuleActionSchema,
	clinicalRuleSeveritySchema,
	clinicModeSchema,
	communicationChannelSchema,
	communicationIntentSchema,
	dentalSpecialtySchema,
	imagingStudyKindSchema,
	serviceCategorySchema,
	staffRoleSchema,
	treatmentPlanItemStatusSchema,
	treatmentPlanScenarioPrioritySchema,
	treatmentPlanScenarioStrategySchema,
} from "./aiAndEgiszSchemas.js";
import { documentKindSchema } from "../documents/index.js";
import { nonNegativeMoneyRubSchema } from "../money.js";

export const workloadStateSchema = z.enum([
	"idle",
	"healthy",
	"tight",
	"overbooked",
]);

export type WorkloadState = z.infer<typeof workloadStateSchema>;

export const resourceLoadKindSchema = z.enum(["doctor", "assistant", "chair"]);

export type ResourceLoadKind = z.infer<typeof resourceLoadKindSchema>;

export const resourceLoadSchema: z.ZodType<ResourceLoad> = z.object({
	id: z.string(),
	kind: resourceLoadKindSchema,
	title: z.string(),
	subtitle: z.string(),
	bookedMinutes: z.number().int().nonnegative(),
	appointmentCount: z.number().int().nonnegative(),
	utilizationPercent: z.number().int().min(0).max(200),
	nextFreeAt: z.string().nullable(),
	state: workloadStateSchema,
	flags: z.array(z.string()),
}).strict();

export type ResourceLoad = {
	id: string;
	kind: "doctor" | "assistant" | "chair";
	title: string;
	subtitle: string;
	bookedMinutes: number;
	appointmentCount: number;
	utilizationPercent: number;
	nextFreeAt: string | null;
	state: "idle" | "healthy" | "tight" | "overbooked";
	flags: string[];
};

export const roleQueueSchema: z.ZodType<RoleQueue> = z.object({
	role: staffRoleSchema,
	title: z.string(),
	ownerLabel: z.string(),
	openItems: z.number().int().nonnegative(),
	nextAction: z.string(),
	automationHint: z.string(),
	blockedBy: z.array(z.string()),
}).strict();

export type RoleQueue = {
	title: string;
	role: "doctor" | "assistant" | "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator"
		| "registrar" | "senior_nurse" | "curator" | "call_center_operator" | "marketer" | "dental_technician";
	ownerLabel: string;
	openItems: number;
	nextAction: string;
	automationHint: string;
	blockedBy: string[];
};

export const scheduleWarningSchema: z.ZodType<ScheduleWarning> = z.object({
	id: z.string(),
	severity: z.enum(["info", "warning", "critical"]),
	title: z.string(),
	detail: z.string(),
	ownerRole: staffRoleSchema,
	relatedAppointmentId: z.string().uuid().nullable(),
	actionLabel: z.string(),
}).strict();

export type ScheduleWarning = {
	id: string;
	title: string;
	severity: "info" | "warning" | "critical";
	detail: string;
	ownerRole: "doctor" | "assistant" | "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator"
		| "registrar" | "senior_nurse" | "curator" | "call_center_operator" | "marketer" | "dental_technician";
	relatedAppointmentId: string | null;
	actionLabel: string;
};

export const clinicModeFitSchema = z.object({
	mode: clinicModeSchema,
	title: z.string(),
	fitScore: z.number().int().min(0).max(100),
	blockers: z.array(z.string()),
	upgrades: z.array(z.string()),
	lowFrictionNextStep: z.string(),
}).strict();

export type ClinicModeFit = z.infer<typeof clinicModeFitSchema>;

export const shiftIntelligenceSchema = z.object({
	modeFit: clinicModeFitSchema,
	doctorLoads: z.array(resourceLoadSchema),
	assistantLoads: z.array(resourceLoadSchema),
	chairLoads: z.array(resourceLoadSchema),
	roleQueues: z.array(roleQueueSchema),
	scheduleWarnings: z.array(scheduleWarningSchema),
}).strict();

export type ShiftIntelligence = z.infer<typeof shiftIntelligenceSchema>;

export const protocolTemplateSchema: z.ZodType<ProtocolTemplate> = z.object({
	id: z.string(),
	organizationId: z.string().uuid(),
	specialty: dentalSpecialtySchema,
	title: z.string(),
	visitReason: z.string(),
	defaultDurationMinutes: z.number().int().positive(),
	complaintPrompt: z.string(),
	objectiveTemplate: z.string(),
	diagnosisHints: z.array(z.string()),
	treatmentPlanTemplate: z.string(),
	requiredDocuments: z.array(documentKindSchema),
	suggestedImaging: z.array(imagingStudyKindSchema),
	safetyWarnings: z.array(z.string()),
	updatedAt: z.string(),
}).strict();

export type ProtocolTemplate = {
	id: string;
	title: string;
	organizationId: string;
	specialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
	visitReason: string;
	defaultDurationMinutes: number;
	complaintPrompt: string;
	objectiveTemplate: string;
	diagnosisHints: string[];
	treatmentPlanTemplate: string;
	requiredDocuments: ("paid_medical_services_contract" | "completed_works_act" | "tax_deduction_certificate" | "informed_consent"
		| "procedure_specific_consent_packet" | "treatment_plan" | "treatment_plan_acceptance" | "anesthesia_consent_log"
		| "prescription_medication_order" | "personal_data_processing_consent" | "minor_legal_representative_consent" | "photo_video_consent"
		| "medical_intervention_refusal" | "treatment_cost_estimate" | "payment_invoice" | "payment_receipt" | "installment_payment_schedule"
		| "post_visit_recommendations" | "parent_memo" | "bravery_diploma" | "outpatient_medical_card_025u" | "dental_medical_card_043u"
		| "orthodontic_medical_card_043_1u" | "daily_dentist_diary_037u" | "summary_dentist_statement_039u" | "medical_record_extract"
		| "medical_record_copy_request" | "medical_document_release_receipt" | "xray_cbct_referral" | "radiation_dose_sheet" | "lab_work_order"
		| "visit_attendance_certificate" | "warranty_service_memo" | "payment_refund_correction_request" | "tax_deduction_application"
		| "legacy_tax_deduction_certificate" | "tax_deduction_registry" | "patient_intake_questionnaire")[];
	suggestedImaging: ("periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | "other")[];
	safetyWarnings: string[];
	updatedAt: string;
};

export const serviceCatalogItemSchema: z.ZodType<ServiceCatalogItem, z.ZodTypeDef, ServiceCatalogItemInput> = z.object({
	id: z.string(),
	organizationId: z.string().uuid(),
	code: z.string(),
	title: z.string(),
	aliases: z.array(z.string()).default([]),
	category: serviceCategorySchema,
	specialty: dentalSpecialtySchema,
	/*
	 * Цена услуги — с копейками.
	 *
	 * Было z.number().int(): прайс клиники не мог содержать ни 1500,50, ни
	 * 990,99. Дробную цену отвергала схема, а колонка service_catalog_items.
	 * base_price_rub в базе была integer. Прайс — то, из чего вырастает счёт
	 * пациенту, и округление начиналось прямо здесь.
	 */
	basePriceRub: nonNegativeMoneyRubSchema,
	durationMinutes: z.number().int().positive(),
	taxDeductible: z.boolean(),
	active: z.boolean(),
	order804nCode: z.string().optional().nullable(),
	materialsCostRub: z.number().optional().nullable(),
	labCostRub: z.number().optional().nullable(),
	basePriceKopecks: z.number().int().nonnegative().optional(),
	materialsCostKopecks: z.number().int().nonnegative().optional().nullable(),
	labCostKopecks: z.number().int().nonnegative().optional().nullable(),
	salaryPriceKopecks: z.number().int().nonnegative().nullable().optional(),
	tierPrices: z.record(z.string(), z.number()).optional().nullable(),
	priceKopecks: z.number().int().optional().default(0),
	standardCode: z.string().optional().nullable(),
	catalogCode: z.string().optional().nullable(),
	vatRate: z.string().optional().nullable(),
	isActive: z.boolean().optional().nullable(),
	priceRub: z.number().optional().nullable(),
	name: z.string().optional().nullable(),
}).strict();

export type ServiceCatalogItem = {
	id: string;
	title: string;
	code: string;
	organizationId: string;
	specialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
	aliases: string[];
	category: "other" | "consultation" | "therapy" | "surgery" | "prosthetics" | "orthodontics" | "periodontology" | "hygiene" | "imaging" | "documents";
	basePriceRub: number;
	durationMinutes: number;
	taxDeductible: boolean;
	active: boolean;
	priceKopecks: number;
	order804nCode?: string | null | undefined;
	materialsCostRub?: number | null | undefined;
	labCostRub?: number | null | undefined;
	basePriceKopecks?: number | undefined;
	materialsCostKopecks?: number | null | undefined;
	labCostKopecks?: number | null | undefined;
	salaryPriceKopecks?: number | null | undefined;
	tierPrices?: Record<string, number> | null | undefined;
	standardCode?: string | null | undefined;
	catalogCode?: string | null | undefined;
	vatRate?: string | null | undefined;
	isActive?: boolean | null | undefined;
	priceRub?: number | null | undefined;
	name?: string | null | undefined;
};
export type ServiceCatalogItemInput = {
	id: string;
	title: string;
	code: string;
	organizationId: string;
	specialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
	category: "other" | "consultation" | "therapy" | "surgery" | "prosthetics" | "orthodontics" | "periodontology" | "hygiene" | "imaging" | "documents";
	basePriceRub: number;
	durationMinutes: number;
	taxDeductible: boolean;
	active: boolean;
	aliases?: string[] | undefined;
	order804nCode?: string | null | undefined;
	materialsCostRub?: number | null | undefined;
	labCostRub?: number | null | undefined;
	basePriceKopecks?: number | undefined;
	materialsCostKopecks?: number | null | undefined;
	labCostKopecks?: number | null | undefined;
	salaryPriceKopecks?: number | null | undefined;
	tierPrices?: Record<string, number> | null | undefined;
	priceKopecks?: number | undefined;
	standardCode?: string | null | undefined;
	catalogCode?: string | null | undefined;
	vatRate?: string | null | undefined;
	isActive?: boolean | null | undefined;
	priceRub?: number | null | undefined;
	name?: string | null | undefined;
};

export const pricelistSourceKindSchema = z.enum([
	"text",
	"ocr_text",
	"photo_ocr",
	"spreadsheet_copy",
	"manual",
]);

export type PricelistSourceKind = z.infer<typeof pricelistSourceKindSchema>;

export const dentalMaterialKindSchema = z.enum([
	"composite",
	"glass_ionomer",
	"sealant",
	"ceramic",
	"zirconia",
	"lithium_disilicate",
	"metal_ceramic",
	"pmma",
	"metal",
	"titanium",
	"implant_system",
	"abutment",
	"bone_graft",
	"membrane",
	"aligner",
	"bracket",
	"fluoride",
	"whitening",
	"anesthetic",
	"imaging",
	"lab",
	"other",
	"unknown",
]);

export type DentalMaterialKind = z.infer<typeof dentalMaterialKindSchema>;

export const dentalRestorationTypeSchema = z.enum([
	"filling",
	"direct_restoration",
	"inlay",
	"onlay",
	"overlay",
	"veneer",
	"crown",
	"bridge",
	"implant_crown",
	"temporary_crown",
	"post_core",
	"denture",
	"ortho_appliance",
	"sealant",
	"whitening",
	"implant",
	"surgical_guide",
	"none",
	"unknown",
]);

export type DentalRestorationType = z.infer<typeof dentalRestorationTypeSchema>;

export const pricelistParserModeSchema = z.enum([
	"deterministic",
	"groq_json",
	"deterministic_groq_fallback",
]);

export type PricelistParserMode = z.infer<typeof pricelistParserModeSchema>;

export const pricelistAiVisionSchema: z.ZodType<PricelistAiVision> = z.object({
	providerId: z.literal("groq_whisper"),
	configured: z.boolean(),
	used: z.boolean(),
	modelName: z.string().nullable(),
	maxImagesPerRequest: z.number().int().positive(),
	reason: z.string(),
}).strict();

export type PricelistAiVision = {
	providerId: "groq_whisper";
	configured: boolean;
	used: boolean;
	modelName: string | null;
	maxImagesPerRequest: number;
	reason: string;
};

export const dentalPricelistItemSchema: z.ZodType<DentalPricelistItem> = z.object({
	id: z.string(),
	sourceLine: z.number().int().positive(),
	sourceText: z.string(),
	title: z.string(),
	normalizedTitle: z.string(),
	category: serviceCategorySchema,
	specialty: dentalSpecialtySchema,
	treatmentKind: z.string(),
	materialKind: dentalMaterialKindSchema,
	restorationType: dentalRestorationTypeSchema,
	crownType: z.string().nullable(),
	brand: z.string().nullable(),
	toothScope: z.string().nullable(),
	unit: z.string(),
	/* Разбор строки прайса: цена и её верхняя граница тоже с копейками. */
	priceRub: nonNegativeMoneyRubSchema.nullable(),
	priceMaxRub: nonNegativeMoneyRubSchema.nullable(),
	durationMinutes: z.number().int().positive().nullable(),
	confidence: z.number().min(0).max(1),
	warnings: z.array(z.string()),
	matchedServiceId: z.string().nullable(),
}).strict();

export type DentalPricelistItem = {
	id: string;
	title: string;
	specialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
	category: "other" | "consultation" | "therapy" | "surgery" | "prosthetics" | "orthodontics" | "periodontology" | "hygiene" | "imaging" | "documents";
	durationMinutes: number | null;
	priceRub: number | null;
	sourceLine: number;
	sourceText: string;
	normalizedTitle: string;
	treatmentKind: string;
	materialKind: "unknown" | "other" | "imaging" | "composite" | "glass_ionomer" | "sealant" | "ceramic" | "zirconia" | "lithium_disilicate"
		| "metal_ceramic" | "pmma" | "metal" | "titanium" | "implant_system" | "abutment" | "bone_graft" | "membrane" | "aligner" | "bracket"
		| "fluoride" | "whitening" | "anesthetic" | "lab";
	restorationType: "unknown" | "sealant" | "whitening" | "filling" | "direct_restoration" | "inlay" | "onlay" | "overlay" | "veneer"
		| "crown" | "bridge" | "implant_crown" | "temporary_crown" | "post_core" | "denture" | "ortho_appliance" | "implant" | "surgical_guide"
		| "none";
	crownType: string | null;
	brand: string | null;
	toothScope: string | null;
	unit: string;
	priceMaxRub: number | null;
	confidence: number;
	warnings: string[];
	matchedServiceId: string | null;
};

export const dentalPricelistCategorySummarySchema: z.ZodType<DentalPricelistCategorySummary> = z.object({
	category: serviceCategorySchema,
	specialty: dentalSpecialtySchema,
	count: z.number().int().nonnegative(),
	pricedCount: z.number().int().nonnegative(),
	/*
	 * Итоги по категории — те же деньги, что и в строках прайса.
	 *
	 * Было z.number().int(): минимум и максимум — это ДОСЛОВНАЯ копия priceRub
	 * разобранной строки, а priceRub уже принимает копейки. Одна цена 1500,50 в
	 * категории — и вся сводка не проходила проверку: разбор прайса возвращал
	 * ошибку вместо результата. Среднее по копеечным ценам дробно по своей
	 * природе, целым его записать нельзя без потери.
	 */
	minPriceRub: nonNegativeMoneyRubSchema.nullable(),
	maxPriceRub: nonNegativeMoneyRubSchema.nullable(),
	averagePriceRub: nonNegativeMoneyRubSchema.nullable(),
	materialKinds: z.array(dentalMaterialKindSchema),
	brands: z.array(z.string()),
}).strict();

export type DentalPricelistCategorySummary = {
	specialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
	category: "other" | "consultation" | "therapy" | "surgery" | "prosthetics" | "orthodontics" | "periodontology" | "hygiene" | "imaging" | "documents";
	count: number;
	pricedCount: number;
	minPriceRub: number | null;
	maxPriceRub: number | null;
	averagePriceRub: number | null;
	materialKinds: ("unknown" | "other" | "imaging" | "composite" | "glass_ionomer" | "sealant" | "ceramic" | "zirconia" | "lithium_disilicate"
		| "metal_ceramic" | "pmma" | "metal" | "titanium" | "implant_system" | "abutment" | "bone_graft" | "membrane" | "aligner" | "bracket"
		| "fluoride" | "whitening" | "anesthetic" | "lab")[];
	brands: string[];
};

export const dentalPricelistAnalysisRequestSchema: z.ZodType<DentalPricelistAnalysisRequest, z.ZodTypeDef, DentalPricelistAnalysisRequestInput> = z
	.object({
		sourceName: z.string().min(1).max(160).default("manual-pricelist"),
		sourceKind: pricelistSourceKindSchema.default("text"),
		rawText: z.string().max(200_000).optional().default(""),
		imageBase64: z.string().max(4_000_000).optional(),
		imageMimeType: z
			.enum(["image/jpeg", "image/png", "image/webp"])
			.default("image/jpeg"),
		preferredSpecialty: dentalSpecialtySchema.default("universal"),
		useServerAi: z.boolean().default(false),
	})
	.strict()
	.refine(
		(input) => Boolean(input.rawText.trim() || input.imageBase64?.trim()),
		{
			message: "Нужно передать текст прайса или изображение",
		},
	);

export type DentalPricelistAnalysisRequest = {
	sourceName: string;
	sourceKind: "text" | "ocr_text" | "photo_ocr" | "spreadsheet_copy" | "manual";
	rawText: string;
	imageMimeType: "image/jpeg" | "image/png" | "image/webp";
	preferredSpecialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
	useServerAi: boolean;
	imageBase64?: string | undefined;
};
export type DentalPricelistAnalysisRequestInput = {
	sourceName?: string | undefined;
	sourceKind?: "text" | "ocr_text" | "photo_ocr" | "spreadsheet_copy" | "manual" | undefined;
	rawText?: string | undefined;
	imageBase64?: string | undefined;
	imageMimeType?: "image/jpeg" | "image/png" | "image/webp" | undefined;
	preferredSpecialty?: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal" | undefined;
	useServerAi?: boolean | undefined;
};

export const dentalPricelistAnalysisResponseSchema: z.ZodType<DentalPricelistAnalysisResponse> = z.object({
	sourceName: z.string(),
	sourceKind: pricelistSourceKindSchema,
	parserMode: pricelistParserModeSchema,
	generatedAt: z.string(),
	items: z.array(dentalPricelistItemSchema),
	summary: z.array(dentalPricelistCategorySummarySchema),
	warnings: z.array(z.string()),
	aiVision: pricelistAiVisionSchema,
	groqJsonPromptVersion: z.string(),
}).strict();

export type DentalPricelistAnalysisResponse = {
	warnings: string[];
	sourceName: string;
	sourceKind: "text" | "ocr_text" | "photo_ocr" | "spreadsheet_copy" | "manual";
	parserMode: "deterministic" | "groq_json" | "deterministic_groq_fallback";
	generatedAt: string;
	items: {
		id: string;
		title: string;
		specialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
		category: "other" | "consultation" | "therapy" | "surgery" | "prosthetics" | "orthodontics" | "periodontology" | "hygiene" | "imaging" | "documents";
		durationMinutes: number | null;
		priceRub: number | null;
		sourceLine: number;
		sourceText: string;
		normalizedTitle: string;
		treatmentKind: string;
		materialKind: "unknown" | "other" | "imaging" | "composite" | "glass_ionomer" | "sealant" | "ceramic" | "zirconia" | "lithium_disilicate"
			| "metal_ceramic" | "pmma" | "metal" | "titanium" | "implant_system" | "abutment" | "bone_graft" | "membrane" | "aligner" | "bracket"
			| "fluoride" | "whitening" | "anesthetic" | "lab";
		restorationType: "unknown" | "sealant" | "whitening" | "filling" | "direct_restoration" | "inlay" | "onlay" | "overlay" | "veneer"
			| "crown" | "bridge" | "implant_crown" | "temporary_crown" | "post_core" | "denture" | "ortho_appliance" | "implant" | "surgical_guide"
			| "none";
		crownType: string | null;
		brand: string | null;
		toothScope: string | null;
		unit: string;
		priceMaxRub: number | null;
		confidence: number;
		warnings: string[];
		matchedServiceId: string | null;
	}[];
	summary: {
		specialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
		category: "other" | "consultation" | "therapy" | "surgery" | "prosthetics" | "orthodontics" | "periodontology" | "hygiene" | "imaging" | "documents";
		count: number;
		pricedCount: number;
		minPriceRub: number | null;
		maxPriceRub: number | null;
		averagePriceRub: number | null;
		materialKinds: ("unknown" | "other" | "imaging" | "composite" | "glass_ionomer" | "sealant" | "ceramic" | "zirconia"
			| "lithium_disilicate" | "metal_ceramic" | "pmma" | "metal" | "titanium" | "implant_system" | "abutment" | "bone_graft" | "membrane"
			| "aligner" | "bracket" | "fluoride" | "whitening" | "anesthetic" | "lab")[];
		brands: string[];
	}[];
	aiVision: {
		providerId: "groq_whisper";
		configured: boolean;
		used: boolean;
		modelName: string | null;
		maxImagesPerRequest: number;
		reason: string;
	};
	groqJsonPromptVersion: string;
};

export const treatmentPlanItemSchema = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	patientId: z.string().uuid(),
	visitId: z.string().uuid().nullable(),
	serviceId: z.string(),
	snapshotServiceName: z.string(),
	snapshotServiceCategory: serviceCategorySchema.nullable().optional(),
	toothCode: z.string().nullable(),
	quantity: z.number().int().positive(),
	/*
	 * Позиция плана лечения — с копейками.
	 *
	 * Было z.number().int(): цена копируется из basePriceRub прайса, который
	 * копейки принимает, а колонки treatment_items.unit_price_rub и
	 * treatment_items.discount_rub — numeric(12, 2). То есть услуга за 1500,50
	 * попадала в прайс,
	 * но в план лечения этого пациента уже не проходила. Из этих же позиций
	 * складываются план, смета, счёт и долг, поэтому копейка терялась здесь и
	 * дальше расхождение шло по всей цепочке.
	 */
	unitPriceRub: nonNegativeMoneyRubSchema,
	discountRub: nonNegativeMoneyRubSchema,
	status: treatmentPlanItemStatusSchema,
	plannedDoctorUserId: z.string().uuid().nullable(),
	plannedChairId: z.string().uuid().nullable(),
	notes: z.string().nullable(),
}).strict();

export type TreatmentPlanItem = z.infer<typeof treatmentPlanItemSchema>;

export const treatmentPlanScenarioSchema: z.ZodType<TreatmentPlanScenario> = z.object({
	id: z.string(),
	organizationId: z.string().uuid(),
	patientId: z.string().uuid(),
	title: z.string(),
	strategy: treatmentPlanScenarioStrategySchema,
	priority: treatmentPlanScenarioPrioritySchema,
	/*
	 * Сценарий лечения: итог и суммы этапов складываются из позиций плана, а те
	 * теперь с копейками. Оставить здесь int значило бы, что сумма этапов не
	 * равна итогу сценария — ровно то расхождение, которое пациент видит в смете.
	 */
	totalRub: nonNegativeMoneyRubSchema,
	durationMonths: z.number().int().nonnegative(),
	visitCount: z.number().int().positive(),
	includedServiceIds: z.array(z.string()),
	phases: z.array(
		z.object({
			title: z.string(),
			window: z.string(),
			amountRub: nonNegativeMoneyRubSchema,
			focus: z.string(),
		}).strict(),
	),
	pros: z.array(z.string()),
	tradeoffs: z.array(z.string()),
	clinicalWarnings: z.array(z.string()),
	active: z.boolean(),
}).strict();

export type TreatmentPlanScenario = {
	id: string;
	title: string;
	organizationId: string;
	active: boolean;
	patientId: string;
	strategy: "urgent" | "standard" | "optimal" | "phased" | "maintenance";
	priority: "budget" | "balanced" | "clinical";
	totalRub: number;
	durationMonths: number;
	visitCount: number;
	includedServiceIds: string[];
	phases: {
		title: string;
		window: string;
		amountRub: number;
		focus: string;
	}[];
	pros: string[];
	tradeoffs: string[];
	clinicalWarnings: string[];
};

export const clinicalRuleSchema: z.ZodType<ClinicalRule> = z.object({
	id: z.string(),
	organizationId: z.string().uuid(),
	title: z.string(),
	category: serviceCategorySchema,
	specialty: dentalSpecialtySchema,
	action: clinicalRuleActionSchema,
	severity: clinicalRuleSeveritySchema,
	ownerRole: staffRoleSchema,
	triggerServiceIds: z.array(z.string()),
	requiredServiceIds: z.array(z.string()),
	requiresCompletedServiceIds: z.array(z.string()),
	blockedServiceIds: z.array(z.string()),
	condition: z.string().nullable(),
	warningText: z.string(),
	patientText: z.string(),
	active: z.boolean(),
}).strict();

export type ClinicalRule = {
	id: string;
	title: string;
	severity: "info" | "warning" | "blocker";
	ownerRole: "doctor" | "assistant" | "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator"
		| "registrar" | "senior_nurse" | "curator" | "call_center_operator" | "marketer" | "dental_technician";
	organizationId: string;
	specialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
	category: "other" | "consultation" | "therapy" | "surgery" | "prosthetics" | "orthodontics" | "periodontology" | "hygiene" | "imaging" | "documents";
	active: boolean;
	action: "add_required_service" | "block_service" | "show_warning" | "schedule_followup";
	triggerServiceIds: string[];
	requiredServiceIds: string[];
	requiresCompletedServiceIds: string[];
	blockedServiceIds: string[];
	condition: string | null;
	warningText: string;
	patientText: string;
};

export const clinicalRuleEvaluationSchema: z.ZodType<ClinicalRuleEvaluation> = z.object({
	id: z.string(),
	ruleId: z.string(),
	organizationId: z.string().uuid(),
	patientId: z.string().uuid(),
	scenarioId: z.string().nullable(),
	title: z.string(),
	action: clinicalRuleActionSchema,
	severity: clinicalRuleSeveritySchema,
	ownerRole: staffRoleSchema,
	triggeredByServiceIds: z.array(z.string()),
	missingRequiredServiceIds: z.array(z.string()),
	missingCompletedServiceIds: z.array(z.string()),
	blockedServiceIds: z.array(z.string()),
	message: z.string(),
	patientMessage: z.string(),
	resolved: z.boolean(),
}).strict();

export type ClinicalRuleEvaluation = {
	id: string;
	title: string;
	message: string;
	severity: "info" | "warning" | "blocker";
	ownerRole: "doctor" | "assistant" | "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator"
		| "registrar" | "senior_nurse" | "curator" | "call_center_operator" | "marketer" | "dental_technician";
	organizationId: string;
	patientId: string;
	action: "add_required_service" | "block_service" | "show_warning" | "schedule_followup";
	blockedServiceIds: string[];
	ruleId: string;
	scenarioId: string | null;
	triggeredByServiceIds: string[];
	missingRequiredServiceIds: string[];
	missingCompletedServiceIds: string[];
	patientMessage: string;
	resolved: boolean;
};

export const clinicalRuleSummarySchema: z.ZodType<ClinicalRuleSummary> = z.object({
	activeRules: z.number().int().nonnegative(),
	evaluatedRules: z.number().int().nonnegative(),
	unresolved: z.number().int().nonnegative(),
	blockers: z.number().int().nonnegative(),
	warnings: z.number().int().nonnegative(),
	requiredServices: z.number().int().nonnegative(),
	coveredRules: z.number().int().nonnegative(),
}).strict();

export type ClinicalRuleSummary = {
	blockers: number;
	warnings: number;
	activeRules: number;
	evaluatedRules: number;
	unresolved: number;
	requiredServices: number;
	coveredRules: number;
};

export const clinicalRuleEvaluationInputSchema: z.ZodType<ClinicalRuleEvaluationInput, z.ZodTypeDef, ClinicalRuleEvaluationInputInput> = z.object({
	patientId: z.string().uuid(),
	scenarioId: z.string().nullable().optional(),
	serviceIds: z.array(z.string()).min(1),
	completedServiceIds: z.array(z.string()).default([]),
	enforceBlockers: z.boolean().default(false).optional(),
}).strict();

export type ClinicalRuleEvaluationInput = {
	patientId: string;
	serviceIds: string[];
	completedServiceIds: string[];
	scenarioId?: string | null | undefined;
	enforceBlockers?: boolean | undefined;
};
export type ClinicalRuleEvaluationInputInput = {
	patientId: string;
	serviceIds: string[];
	scenarioId?: string | null | undefined;
	completedServiceIds?: string[] | undefined;
	enforceBlockers?: boolean | undefined;
};

export const clinicalRuleEvaluationResponseSchema: z.ZodType<ClinicalRuleEvaluationResponse> = z.object({
	evaluations: z.array(clinicalRuleEvaluationSchema),
	summary: clinicalRuleSummarySchema,
	hasWarnings: z.boolean().optional(),
	warningMessage: z.string().nullable().optional(),
}).strict();

export type ClinicalRuleEvaluationResponse = {
	summary: {
		blockers: number;
		warnings: number;
		activeRules: number;
		evaluatedRules: number;
		unresolved: number;
		requiredServices: number;
		coveredRules: number;
	};
	evaluations: {
		id: string;
		title: string;
		message: string;
		severity: "info" | "warning" | "blocker";
		ownerRole: "doctor" | "assistant" | "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator"
			| "registrar" | "senior_nurse" | "curator" | "call_center_operator" | "marketer" | "dental_technician";
		organizationId: string;
		patientId: string;
		action: "add_required_service" | "block_service" | "show_warning" | "schedule_followup";
		blockedServiceIds: string[];
		ruleId: string;
		scenarioId: string | null;
		triggeredByServiceIds: string[];
		missingRequiredServiceIds: string[];
		missingCompletedServiceIds: string[];
		patientMessage: string;
		resolved: boolean;
	}[];
	hasWarnings?: boolean | undefined;
	warningMessage?: string | null | undefined;
};

export const clinicalRuleServiceIdSchema = z.string().trim().min(1).max(120);

export const createClinicalRuleBaseSchema = z.object({
	title: z.string().trim().min(1).max(160),
	category: serviceCategorySchema,
	specialty: dentalSpecialtySchema,
	action: clinicalRuleActionSchema,
	severity: clinicalRuleSeveritySchema,
	ownerRole: staffRoleSchema,
	triggerServiceIds: z.array(clinicalRuleServiceIdSchema).min(1).max(80),
	requiredServiceIds: z.array(clinicalRuleServiceIdSchema).max(80).default([]),
	requiresCompletedServiceIds: z
		.array(clinicalRuleServiceIdSchema)
		.max(80)
		.default([]),
	blockedServiceIds: z.array(clinicalRuleServiceIdSchema).max(80).default([]),
	condition: z.string().trim().max(500).nullable().optional(),
	warningText: z.string().trim().min(1).max(700),
	patientText: z.string().trim().min(1).max(700),
	active: z.boolean().default(true),
}).strict();

export const createClinicalRuleSchema: z.ZodType<CreateClinicalRuleInput, z.ZodTypeDef, CreateClinicalRuleInputInput> =
	createClinicalRuleBaseSchema.superRefine((input, context) => {
		if (
			input.action === "add_required_service" &&
			input.requiredServiceIds.length === 0
		) {
			context.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["requiredServiceIds"],
				message:
					"Для правила добавления услуги укажите хотя бы одну обязательную услугу.",
			});
		}
		if (
			input.action === "block_service" &&
			input.requiresCompletedServiceIds.length === 0 &&
			input.blockedServiceIds.length === 0
		) {
			context.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["blockedServiceIds"],
				message:
					"Для блокирующего правила укажите блокируемую услугу или требуемую завершенную услугу.",
			});
		}
	});

export type CreateClinicalRuleInput = {
	title: string;
	severity: "info" | "warning" | "blocker";
	ownerRole: "doctor" | "assistant" | "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator"
		| "registrar" | "senior_nurse" | "curator" | "call_center_operator" | "marketer" | "dental_technician";
	specialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
	category: "other" | "consultation" | "therapy" | "surgery" | "prosthetics" | "orthodontics" | "periodontology" | "hygiene" | "imaging" | "documents";
	active: boolean;
	action: "add_required_service" | "block_service" | "show_warning" | "schedule_followup";
	triggerServiceIds: string[];
	requiredServiceIds: string[];
	requiresCompletedServiceIds: string[];
	blockedServiceIds: string[];
	warningText: string;
	patientText: string;
	condition?: string | null | undefined;
};
export type CreateClinicalRuleInputInput = {
	title: string;
	severity: "info" | "warning" | "blocker";
	ownerRole: "doctor" | "assistant" | "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator"
		| "registrar" | "senior_nurse" | "curator" | "call_center_operator" | "marketer" | "dental_technician";
	specialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
	category: "other" | "consultation" | "therapy" | "surgery" | "prosthetics" | "orthodontics" | "periodontology" | "hygiene" | "imaging" | "documents";
	action: "add_required_service" | "block_service" | "show_warning" | "schedule_followup";
	triggerServiceIds: string[];
	warningText: string;
	patientText: string;
	active?: boolean | undefined;
	requiredServiceIds?: string[] | undefined;
	requiresCompletedServiceIds?: string[] | undefined;
	blockedServiceIds?: string[] | undefined;
	condition?: string | null | undefined;
};

export const updateClinicalRuleSchema: z.ZodType<UpdateClinicalRuleInput> = createClinicalRuleBaseSchema
	.partial()
	.extend({
		id: z.string(),
	})
	.strict();

export type UpdateClinicalRuleInput = {
	id: string;
	title?: string | undefined;
	severity?: "info" | "warning" | "blocker" | undefined;
	ownerRole?: "doctor" | "assistant" | "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator"
		| "registrar" | "senior_nurse" | "curator" | "call_center_operator" | "marketer" | "dental_technician" | undefined;
	specialty?: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal" | undefined;
	category?: "other" | "consultation" | "therapy" | "surgery" | "prosthetics" | "orthodontics" | "periodontology" | "hygiene" | "imaging" | "documents" | undefined;
	active?: boolean | undefined;
	action?: "add_required_service" | "block_service" | "show_warning" | "schedule_followup" | undefined;
	triggerServiceIds?: string[] | undefined;
	requiredServiceIds?: string[] | undefined;
	requiresCompletedServiceIds?: string[] | undefined;
	blockedServiceIds?: string[] | undefined;
	condition?: string | null | undefined;
	warningText?: string | undefined;
	patientText?: string | undefined;
};

export const billingSummarySchema = z.object({
	totalPlannedRub: nonNegativeMoneyRubSchema,
	totalDiscountRub: nonNegativeMoneyRubSchema,
	totalPaidRub: nonNegativeMoneyRubSchema,
	totalDueRub: nonNegativeMoneyRubSchema,
	taxDeductionEligibleRub: nonNegativeMoneyRubSchema,
	draftDocumentAmountRub: nonNegativeMoneyRubSchema,
	openTreatmentItems: z.number().int().nonnegative(),
	unpaidDocuments: z.number().int().nonnegative(),
	insuranceCoverageRub: nonNegativeMoneyRubSchema.optional(),
}).strict();

export type BillingSummary = {
	totalPlannedRub: number;
	totalDiscountRub: number;
	totalPaidRub: number;
	totalDueRub: number;
	taxDeductionEligibleRub: number;
	draftDocumentAmountRub: number;
	openTreatmentItems: number;
	unpaidDocuments: number;
	insuranceCoverageRub?: number | undefined;
};

export const communicationTemplateSchema: z.ZodType<CommunicationTemplate> = z.object({
	id: z.string(),
	organizationId: z.string().uuid(),
	title: z.string(),
	channel: communicationChannelSchema,
	intent: communicationIntentSchema,
	audienceRole: staffRoleSchema,
	body: z.string(),
	variables: z.array(z.string()),
	active: z.boolean(),
}).strict();

export type CommunicationTemplate = {
	id: string;
	title: string;
	organizationId: string;
	active: boolean;
	channel: "max" | "phone" | "sms" | "whatsapp" | "telegram" | "email" | "in_person" | "vk";
	intent: "appointment_confirmation" | "payment_reminder" | "post_visit_instruction" | "recall" | "document_ready" | "imaging_review" | "general" | "lead_capture" | "callback_requested" | "transactional_reply";
	audienceRole: "doctor" | "assistant" | "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator"
		| "registrar" | "senior_nurse" | "curator" | "call_center_operator" | "marketer" | "dental_technician";
	body: string;
	variables: string[];
};
