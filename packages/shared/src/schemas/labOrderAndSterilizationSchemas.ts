import { z } from "zod";
import type { ClinicalToothRows, ClinicalToothRowsInput } from "./installmentAndLabOrderSchemas.js";
import { clinicalToothRowsSchema } from "./installmentAndLabOrderSchemas.js";
import { documentDateLikeStringSchema } from "./speechProviderSchemas.js";
import { nonNegativeMoneyRubSchema } from "../money.js";

export {
	labOrderStatusSchema,
	type LabOrderStatus,
} from "../lab/labOrders.js";

/**
 * DB-compatible sterilization packaging catalog.
 *
 * Keys `kraft_heat_sealed` and `kraft_self_adhesive` are intentionally preserved
 * for PostgreSQL compatibility (`sterilization_packaging_type_check` in
 * `apps/api/drizzle/0000_canonical_baseline.sql:4091`) and serialized logs.
 * `shelfLifeDays` values are configurable normative defaults (СанПиН 3.3686-21),
 * not hardcoded universal manufacturer limits; UI labels remain packaging-neutral.
 */
export const STERILIZATION_PACKAGING_TYPES = {
	kraft_heat_sealed: {
		label: "Стерильная упаковка (термосварка)",
		shelfLifeDays: 50,
	},
	kraft_self_adhesive: {
		label: "Стерильная упаковка (самоклеящаяся)",
		shelfLifeDays: 30,
	},
	laminated_heat_sealed: {
		label: "Ламинированный пакет комбинированный (термосварка)",
		shelfLifeDays: 180,
	},
	crepe_paper_double: {
		label: "Крепированная бумага (двойная упаковка)",
		shelfLifeDays: 30,
	},
	bix_filter_kspf: {
		label: "Стерилизационная коробка с фильтром (КСПФ)",
		shelfLifeDays: 20,
	},
	unpacked: {
		label: "Без упаковки (на открытом лотке)",
		shelfLifeDays: 0,
	},
	metal_cassette: {
		label: "Металлическая кассета / контейнер с фильтром",
		shelfLifeDays: 30,
	},
	other: {
		label: "Иной вид упаковки",
		shelfLifeDays: 3,
	},
} as const;

export type SterilizationPackagingType = keyof typeof STERILIZATION_PACKAGING_TYPES;

export const STERILIZATION_INDICATOR_TYPES = {
	class4_multivariable: "Класс 4 — многопараметрический химический индикатор",
	class5_integrating: "Класс 5 — интегрирующий химический индикатор",
	class6_emulating: "Класс 6 — имитирующий индикатор (эмулятор)",
	biological: "Биологический индикатор (споровый тест Geobacillus stearothermophilus)",
	bowie_dick: "Тест Бови-Дика (Bowie-Dick / вакуум-тест)",
} as const;

export type SterilizationIndicatorType = keyof typeof STERILIZATION_INDICATOR_TYPES;

export const STERILIZATION_CYCLE_MODES = {
	B: "Автоклав класс B (фракционированный вакуум: 134°C / 2.1 бар или 121°C / 1.1 бар)",
	S: "Автоклав класс S (однократный вакуум)",
	N: "Автоклав класс N (неупакованные сплошные изделия)",
	dry_heat_180: "Сухожаровой шкаф 180°C 60 мин",
	dry_heat_160: "Сухожаровой шкаф 160°C 150 мин",
	plasma_vh2o2: "Низкотемпературная плазма (пары пероксида водорода)",
	ethylene_oxide: "Этиленоксидная газовая стерилизация",
} as const;

export type SterilizationCycleMode = keyof typeof STERILIZATION_CYCLE_MODES;

function isSterilizationPackagingType(
	value: unknown,
): value is SterilizationPackagingType {
	return typeof value === "string" && Object.hasOwn(STERILIZATION_PACKAGING_TYPES, value);
}

/**
 * Computes sterilization packaging expiry date from normative default `shelfLifeDays`
 * for the DB-compatible packaging key (falls back to `other` when unknown).
 */
export function computePackagingExpirationDate(
	packagingType: SterilizationPackagingType | string | null | undefined,
	sterilizationDate: Date = new Date(),
): Date {
	const validKey: SterilizationPackagingType = isSterilizationPackagingType(packagingType)
		? packagingType
		: "other";
	const days = STERILIZATION_PACKAGING_TYPES[validKey].shelfLifeDays;
	const expires = new Date(sterilizationDate.getTime());
	expires.setUTCDate(expires.getUTCDate() + days);
	return expires;
}

export const photoVideoConsentMaterialSchema = z.enum([
	"intraoral_photo",
	"face_photo",
	"video",
	"xray",
	"cbct",
	"scan",
	"other",
]);

export type PhotoVideoConsentMaterial = z.infer<
	typeof photoVideoConsentMaterialSchema
>;

export const photoVideoConsentPayloadSchema: z.ZodType<PhotoVideoConsentPayload> = z.object({
	clinicalRecordUse: z.literal(true),
	labTransferAllowed: z.boolean(),
	colleagueConsultationAllowed: z.boolean(),
	educationUseAllowed: z.boolean(),
	marketingUseAllowed: z.boolean(),
	recognizablePublicationAllowed: z.boolean(),
	materials: z.array(photoVideoConsentMaterialSchema).min(1).max(7),
	anonymizationRequired: z.literal(true),
	revocationChannel: z.string().trim().min(1).max(240),
	scopeNotes: z.string().trim().max(800).nullable().optional(),
}).strict();

export type PhotoVideoConsentPayload = {
	clinicalRecordUse: true;
	labTransferAllowed: boolean;
	colleagueConsultationAllowed: boolean;
	educationUseAllowed: boolean;
	marketingUseAllowed: boolean;
	recognizablePublicationAllowed: boolean;
	materials: ("intraoral_photo" | "face_photo" | "video" | "xray" | "cbct" | "scan" | "other")[];
	anonymizationRequired: true;
	revocationChannel: string;
	scopeNotes?: string | null | undefined;
};

export const xrayCbctReferralStudyTypeSchema = z.enum([
	"rvg",
	"opg",
	"cbct",
	"trg",
	"tmj",
	"sinus",
	"photo_protocol",
	"other",
]);

export type XrayCbctReferralStudyType = z.infer<
	typeof xrayCbctReferralStudyTypeSchema
>;

export const xrayCbctReferralPrioritySchema = z.enum(["routine", "urgent"]);

export type XrayCbctReferralPriority = z.infer<
	typeof xrayCbctReferralPrioritySchema
>;

export const xrayCbctReferralPregnancyStatusSchema = z.enum([
	"not_applicable",
	"denied",
	"possible",
	"confirmed",
	"unknown",
]);

export type XrayCbctReferralPregnancyStatus = z.infer<
	typeof xrayCbctReferralPregnancyStatusSchema
>;

export const xrayCbctReferralPayloadSchema: z.ZodType<XrayCbctReferralPayload, z.ZodTypeDef, XrayCbctReferralPayloadInput> = z.object({
	studyType: xrayCbctReferralStudyTypeSchema,
	clinicalToothRows: clinicalToothRowsSchema,
	area: z.string().trim().min(1).max(200),
	clinicalQuestion: z.string().trim().min(1).max(500),
	indication: z.string().trim().min(1).max(500),
	pregnancyStatus: xrayCbctReferralPregnancyStatusSchema,
	safetyNotes: z.string().trim().min(1).max(500),
	priority: xrayCbctReferralPrioritySchema,
	includeDicomExport: z.boolean(),
	includeRadiologistReport: z.boolean(),
	requestedBy: z.string().trim().min(1).max(200),
	recipientClinic: z.string().trim().max(240).nullable().optional(),
	dueDate: z.string().trim().max(80).nullable().optional(),
}).strict();

export type XrayCbctReferralPayload = {
	studyType: "cbct" | "other" | "rvg" | "opg" | "trg" | "tmj" | "sinus" | "photo_protocol";
	clinicalToothRows: ClinicalToothRows;
	area: string;
	clinicalQuestion: string;
	indication: string;
	pregnancyStatus: "unknown" | "not_applicable" | "denied" | "possible" | "confirmed";
	safetyNotes: string;
	priority: "routine" | "urgent";
	includeDicomExport: boolean;
	includeRadiologistReport: boolean;
	requestedBy: string;
	recipientClinic?: string | null | undefined;
	dueDate?: string | null | undefined;
};
export type XrayCbctReferralPayloadInput = {
	studyType: "cbct" | "other" | "rvg" | "opg" | "trg" | "tmj" | "sinus" | "photo_protocol";
	clinicalToothRows: ClinicalToothRowsInput;
	area: string;
	clinicalQuestion: string;
	indication: string;
	pregnancyStatus: "unknown" | "not_applicable" | "denied" | "possible" | "confirmed";
	safetyNotes: string;
	priority: "routine" | "urgent";
	includeDicomExport: boolean;
	includeRadiologistReport: boolean;
	requestedBy: string;
	recipientClinic?: string | null | undefined;
	dueDate?: string | null | undefined;
};

export const medicalDocumentReleaseReceiptPayloadSchema: z.ZodType<MedicalDocumentReleaseReceiptPayload> = z.object({
	sourceRequestDocumentId: z.string().uuid(),
	recipientFullName: z.string().trim().min(1).max(240),
	recipientIdentityDocument: z.string().trim().min(1).max(240),
	recipientAuthority: z.string().trim().min(1).max(300),
	releaseChannel: z.enum([
		"paper",
		"pdf",
		"dicom_archive",
		"secure_link",
		"physical_media",
		"other",
	]),
	documentTypes: z.array(z.string().trim().min(1).max(160)).min(1).max(12),
	periodStart: z.string().trim().max(40).nullable().optional(),
	periodEnd: z.string().trim().max(40).nullable().optional(),
	deliveredAt: documentDateLikeStringSchema,
	accessExpiresAt: z.string().trim().max(80).nullable().optional(),
	deliveryProtectionNote: z.string().trim().min(1).max(500),
	thirdPartyDataChecked: z.literal(true),
}).strict();

export type MedicalDocumentReleaseReceiptPayload = {
	sourceRequestDocumentId: string;
	recipientFullName: string;
	recipientIdentityDocument: string;
	recipientAuthority: string;
	releaseChannel: "other" | "paper" | "pdf" | "dicom_archive" | "secure_link" | "physical_media";
	documentTypes: string[];
	deliveredAt: string;
	deliveryProtectionNote: string;
	thirdPartyDataChecked: true;
	periodStart?: string | null | undefined;
	periodEnd?: string | null | undefined;
	accessExpiresAt?: string | null | undefined;
};

export const medicalRecordExtractPayloadSchema: z.ZodType<MedicalRecordExtractPayload, z.ZodTypeDef, MedicalRecordExtractPayloadInput> = z.object({
	periodStart: z.string().trim().min(1).max(40),
	periodEnd: z.string().trim().min(1).max(40),
	sourceVisitIds: z.array(z.string().trim().min(1).max(120)).min(1).max(20),
	complaintAndAnamnesis: z.string().trim().min(1).max(1200),
	objectiveStatus: z.string().trim().min(1).max(1200),
	diagnosis: z.string().trim().min(1).max(1000),
	clinicalToothRows: clinicalToothRowsSchema,
	treatmentProvided: z.string().trim().min(1).max(1600),
	recommendations: z.string().trim().min(1).max(1600),
	doctorFullName: z.string().trim().min(1).max(240),
	recipientFullName: z.string().trim().min(1).max(240),
	recipientAuthority: z.string().trim().min(1).max(300),
	issuedAt: documentDateLikeStringSchema,
	preparedFromSignedMedicalRecords: z.literal(true),
	thirdPartyDataChecked: z.literal(true),
}).strict();

export type MedicalRecordExtractPayload = {
	clinicalToothRows: ClinicalToothRows;
	recipientFullName: string;
	recipientAuthority: string;
	periodStart: string;
	periodEnd: string;
	thirdPartyDataChecked: true;
	sourceVisitIds: string[];
	complaintAndAnamnesis: string;
	objectiveStatus: string;
	diagnosis: string;
	treatmentProvided: string;
	recommendations: string;
	doctorFullName: string;
	issuedAt: string;
	preparedFromSignedMedicalRecords: true;
};
export type MedicalRecordExtractPayloadInput = {
	clinicalToothRows: ClinicalToothRowsInput;
	recipientFullName: string;
	recipientAuthority: string;
	periodStart: string;
	periodEnd: string;
	thirdPartyDataChecked: true;
	sourceVisitIds: string[];
	complaintAndAnamnesis: string;
	objectiveStatus: string;
	diagnosis: string;
	treatmentProvided: string;
	recommendations: string;
	doctorFullName: string;
	issuedAt: string;
	preparedFromSignedMedicalRecords: true;
};

export type OutpatientMedicalCard025uPayload = DentalMedicalCard043uPayload;

export const structuredAnamnesisSchema: z.ZodType<StructuredAnamnesis> = z.object({
	narrative: z.string().trim().max(4000).nullable().optional(),
	allergyStatus: z.string().trim().max(500).nullable().optional(),
	currentMedications: z.string().trim().max(1000).nullable().optional(),
	chronicDiseases: z.string().trim().max(1000).nullable().optional(),
	anticoagulants: z.string().trim().max(500).nullable().optional(),
	infectiousDiseases: z.string().trim().max(500).nullable().optional(),
	pregnancyStatus: z.string().trim().max(240).nullable().optional(),
	pastDentalHistory: z.string().trim().max(2000).nullable().optional(),
	generalHealthNotes: z.string().trim().max(2000).nullable().optional(),
}).strict();

export type StructuredAnamnesis = {
	pregnancyStatus?: string | null | undefined;
	narrative?: string | null | undefined;
	allergyStatus?: string | null | undefined;
	currentMedications?: string | null | undefined;
	chronicDiseases?: string | null | undefined;
	anticoagulants?: string | null | undefined;
	infectiousDiseases?: string | null | undefined;
	pastDentalHistory?: string | null | undefined;
	generalHealthNotes?: string | null | undefined;
};

export const dentalMedicalCard043uOrganizationSchema: z.ZodType<DentalMedicalCard043uOrganization> = z.object({
	fullName: z.string().trim().min(1).max(240),
	shortName: z.string().trim().max(160).nullable(),
	address: z.string().trim().max(240).nullable(),
	phone: z.string().trim().max(64).nullable(),
	ogrn: z.string().trim().max(32).nullable(),
	inn: z.string().trim().max(16).nullable(),
	licenseNumber: z.string().trim().max(64).nullable(),
	licenseIssueDate: z.string().trim().max(32).nullable(),
	licenseAuthority: z.string().trim().max(240).nullable(),
}).strict();

export type DentalMedicalCard043uOrganization = {
	fullName: string;
	shortName: string | null;
	address: string | null;
	phone: string | null;
	ogrn: string | null;
	inn: string | null;
	licenseNumber: string | null;
	licenseIssueDate: string | null;
	licenseAuthority: string | null;
};

export const dentalMedicalCard043uPatientSchema: z.ZodType<DentalMedicalCard043uPatient> = z.object({
	fullName: z.string().trim().min(1).max(160),
	birthDate: z.string().trim().max(32).nullable(),
	sex: z.string().trim().max(32).nullable(),
	phone: z.string().trim().max(64).nullable(),
	address: z.string().trim().max(240).nullable(),
	documentSeriesNumber: z.string().trim().max(64).nullable(),
	snils: z.string().trim().max(32).nullable(),
	medicalCardNumber: z.string().trim().max(64).nullable(),
}).strict();

export type DentalMedicalCard043uPatient = {
	fullName: string;
	address: string | null;
	phone: string | null;
	birthDate: string | null;
	sex: string | null;
	documentSeriesNumber: string | null;
	snils: string | null;
	medicalCardNumber: string | null;
};

export const dentalMedicalCard043uDoctorSchema: z.ZodType<DentalMedicalCard043uDoctor> = z.object({
	fullName: z.string().trim().min(1).max(160),
	specialty: z.string().trim().max(120).nullable(),
	position: z.string().trim().max(120).nullable(),
}).strict();

export type DentalMedicalCard043uDoctor = { fullName: string; specialty: string | null; position: string | null; };

export const dentalMedicalCard043uPayloadSchema = z.object({
	formNumber: z.literal("043/у"),
	organization: dentalMedicalCard043uOrganizationSchema,
	patient: dentalMedicalCard043uPatientSchema,
	doctor: dentalMedicalCard043uDoctorSchema,
	visitDate: z.string().trim().min(1).max(32),
	visitId: z.string().uuid().nullable().optional(),
	diaryId: z.string().uuid().nullable().optional(),
	complaint: z.string().trim().max(4000).nullable().optional(),
	/** Free-text anamnesis (backward-compatible diary field). */
	anamnesis: z.string().trim().max(4000).nullable().optional(),
	/** Structured anamnesis facts when collected. */
	structuredAnamnesis: structuredAnamnesisSchema.nullable().optional(),
	statusLocalis: z.string().trim().max(4000).nullable().optional(),
	objectiveStatus: z.string().trim().max(4000).nullable().optional(),
	diagnosisIcd10: z.string().trim().max(64).nullable().optional(),
	diagnosisTooth: z.string().trim().max(64).nullable().optional(),
	diagnosisText: z.string().trim().max(2000).nullable().optional(),
	treatmentDescription: z.string().trim().max(8000).nullable().optional(),
	treatmentPlan: z.string().trim().max(4000).nullable().optional(),
	complications: z.string().trim().max(2000).nullable().optional(),
	comorbidities: z.string().trim().max(2000).nullable().optional(),
	instrumentTrayBarcode: z.string().trim().max(128).nullable().optional(),
	clinicalToothRows: clinicalToothRowsSchema.optional(),
	recommendations: z.string().trim().max(4000).nullable().optional(),
	nextVisitPlan: z.string().trim().max(2000).nullable().optional(),
	content: z.string().trim().max(16000).nullable().optional(),
	lockedAt: z.string().trim().max(64).nullable().optional(),
	contentHash: z.string().trim().max(128).nullable().optional(),
}).strict();

export type DentalMedicalCard043uPayload = z.infer<
	typeof dentalMedicalCard043uPayloadSchema
>;
export type DentalMedicalCard043uPayloadInput = z.input<
	typeof dentalMedicalCard043uPayloadSchema
>;

export const medicalRecordCopyRequestFormatSchema = z.enum([
	"paper",
	"pdf",
	"dicom_archive",
	"secure_link",
	"physical_media",
	"other",
]);

export type MedicalRecordCopyRequestFormat = z.infer<
	typeof medicalRecordCopyRequestFormatSchema
>;

export const medicalRecordCopyRequestPayloadSchema: z.ZodType<MedicalRecordCopyRequestPayload> = z.object({
	requestedDocumentTypes: z
		.array(z.string().trim().min(1).max(180))
		.min(1)
		.max(20),
	periodStart: z.string().trim().max(40).nullable().optional(),
	periodEnd: z.string().trim().max(40).nullable().optional(),
	requestedFormat: medicalRecordCopyRequestFormatSchema,
	recipientFullName: z.string().trim().min(1).max(240),
	recipientIdentityDocument: z.string().trim().min(1).max(240),
	recipientAuthority: z.string().trim().min(1).max(300),
	representativeAuthorityDocument: z
		.string()
		.trim()
		.max(300)
		.nullable()
		.optional(),
	requestedAt: documentDateLikeStringSchema,
	contactForDelivery: z.string().trim().min(1).max(240),
	specialInstructions: z.string().trim().max(700).nullable().optional(),
	includeDicomSourceData: z.boolean(),
	identityVerified: z.literal(true),
	thirdPartyDataExclusionAcknowledged: z.literal(true),
}).strict();

export type MedicalRecordCopyRequestPayload = {
	recipientFullName: string;
	recipientIdentityDocument: string;
	recipientAuthority: string;
	requestedDocumentTypes: string[];
	requestedFormat: "other" | "paper" | "pdf" | "dicom_archive" | "secure_link" | "physical_media";
	requestedAt: string;
	contactForDelivery: string;
	includeDicomSourceData: boolean;
	identityVerified: true;
	thirdPartyDataExclusionAcknowledged: true;
	periodStart?: string | null | undefined;
	periodEnd?: string | null | undefined;
	representativeAuthorityDocument?: string | null | undefined;
	specialInstructions?: string | null | undefined;
};

export const postVisitCareTopicSchema = z.enum([
	"extraction",
	"implantation",
	"surgery_aftercare",
	"fixation_aftercare",
	"filling_restoration",
	"endo",
	"surgery",
	"local_anesthesia",
	"hygiene",
	"prosthetics",
	"orthodontics",
	"periodontology",
	"whitening",
	"retention",
	"other",
]);

export type PostVisitCareTopic = z.infer<typeof postVisitCareTopicSchema>;

export const postVisitRecommendationsPayloadSchema: z.ZodType<PostVisitRecommendationsPayload> = z.object({
	careTopic: postVisitCareTopicSchema,
	procedureName: z.string().trim().min(1).max(500),
	toothOrArea: z.string().trim().min(1).max(240),
	performedAt: documentDateLikeStringSchema,
	doctorFullName: z.string().trim().min(1).max(240),
	allowedAfter: z.array(z.string().trim().min(1).max(240)).min(1).max(12),
	temporaryRestrictions: z
		.array(z.string().trim().min(1).max(300))
		.min(1)
		.max(16),
	medicationAndRinsePlan: z
		.array(z.string().trim().min(1).max(300))
		.min(1)
		.max(16),
	hygieneInstructions: z
		.array(z.string().trim().min(1).max(300))
		.min(1)
		.max(16),
	nutritionInstructions: z
		.array(z.string().trim().min(1).max(300))
		.min(1)
		.max(12),
	urgentWarningSigns: z.array(z.string().trim().min(1).max(300)).min(1).max(16),
	plannedFollowUpAt: z.string().trim().max(120).nullable().optional(),
	clinicContactInstruction: z.string().trim().min(1).max(500),
	telegramSummary: z.string().trim().min(1).max(700),
	patientReceivedPrintedCopy: z.literal(true),
	patientUnderstandsUrgentSigns: z.literal(true),
	safeForTelegramSending: z.literal(true),
}).strict();

export type PostVisitRecommendationsPayload = {
	doctorFullName: string;
	careTopic: "other" | "extraction" | "implantation" | "surgery_aftercare" | "fixation_aftercare" | "filling_restoration" | "endo"
		| "surgery" | "local_anesthesia" | "hygiene" | "prosthetics" | "orthodontics" | "periodontology" | "whitening" | "retention";
	procedureName: string;
	toothOrArea: string;
	performedAt: string;
	allowedAfter: string[];
	temporaryRestrictions: string[];
	medicationAndRinsePlan: string[];
	hygieneInstructions: string[];
	nutritionInstructions: string[];
	urgentWarningSigns: string[];
	clinicContactInstruction: string;
	telegramSummary: string;
	patientReceivedPrintedCopy: true;
	patientUnderstandsUrgentSigns: true;
	safeForTelegramSending: true;
	plannedFollowUpAt?: string | null | undefined;
};

export const treatmentPlanPayloadSchema: z.ZodType<TreatmentPlanPayload, z.ZodTypeDef, TreatmentPlanPayloadInput> = z.object({
	clinicalReason: z.string().trim().min(1).max(700),
	diagnosisSummary: z.string().trim().min(1).max(700),
	teethOrArea: z.string().trim().min(1).max(240),
	clinicalToothRows: clinicalToothRowsSchema,
	treatmentGoals: z.array(z.string().trim().min(1).max(300)).min(1).max(12),
	plannedStages: z
		.array(
			z.object({
				stageName: z.string().trim().min(1).max(180),
				plannedServices: z.string().trim().min(1).max(500),
				plannedTiming: z.string().trim().min(1).max(180),
				clinicalNotes: z.string().trim().max(500).nullable().optional(),
				/*
				 * Сумма этапа плана. Заполняется из цены выполненных услуг
				 * (apps/api/src/ai/visitFlowOrchestrator.ts копирует priceRub как есть),
				 * а цена услуги копейки принимает. С int этап по услуге 1500,50 ронял
				 * весь план целиком.
				 */
				estimatedAmountRub: nonNegativeMoneyRubSchema.nullable().optional(),
			}).strict(),
		)
		.min(1)
		.max(24),
	estimatedTotalRub: nonNegativeMoneyRubSchema,
	alternatives: z.array(z.string().trim().min(1).max(300)).min(1).max(12),
	risksAndLimitations: z
		.array(z.string().trim().min(1).max(300))
		.min(1)
		.max(16),
	prognosisAndLimits: z.string().trim().max(900).nullable().optional(),
	controlPlan: z.string().trim().max(700).nullable().optional(),
	doctorFullName: z.string().trim().max(240).nullable().optional(),
	plannedAt: documentDateLikeStringSchema,
	patientQuestionsAnswered: z.literal(true),
	planRequiresSeparateConsent: z.literal(true),
	planRequiresNewApprovalOnChange: z.literal(true),
	patientFriendlyExplanation: z.string().trim().max(4000).nullable().optional(),
	patientHygieneAdvice: z.string().trim().max(4000).nullable().optional(),
	customHygieneTextOverride: z.string().trim().max(4000).nullable().optional(),
}).strict();

export type TreatmentPlanPayload = {
	clinicalToothRows: ClinicalToothRows;
	clinicalReason: string;
	diagnosisSummary: string;
	teethOrArea: string;
	treatmentGoals: string[];
	plannedStages: {
		stageName: string;
		plannedServices: string;
		plannedTiming: string;
		clinicalNotes?: string | null | undefined;
		estimatedAmountRub?: number | null | undefined;
	}[];
	estimatedTotalRub: number;
	alternatives: string[];
	risksAndLimitations: string[];
	plannedAt: string;
	patientQuestionsAnswered: true;
	planRequiresSeparateConsent: true;
	planRequiresNewApprovalOnChange: true;
	doctorFullName?: string | null | undefined;
	prognosisAndLimits?: string | null | undefined;
	controlPlan?: string | null | undefined;
	patientFriendlyExplanation?: string | null | undefined;
	patientHygieneAdvice?: string | null | undefined;
	customHygieneTextOverride?: string | null | undefined;
};
export type TreatmentPlanPayloadInput = {
	clinicalToothRows: ClinicalToothRowsInput;
	clinicalReason: string;
	diagnosisSummary: string;
	teethOrArea: string;
	treatmentGoals: string[];
	plannedStages: {
		stageName: string;
		plannedServices: string;
		plannedTiming: string;
		clinicalNotes?: string | null | undefined;
		estimatedAmountRub?: number | null | undefined;
	}[];
	estimatedTotalRub: number;
	alternatives: string[];
	risksAndLimitations: string[];
	plannedAt: string;
	patientQuestionsAnswered: true;
	planRequiresSeparateConsent: true;
	planRequiresNewApprovalOnChange: true;
	doctorFullName?: string | null | undefined;
	prognosisAndLimits?: string | null | undefined;
	controlPlan?: string | null | undefined;
	patientFriendlyExplanation?: string | null | undefined;
	patientHygieneAdvice?: string | null | undefined;
	customHygieneTextOverride?: string | null | undefined;
};

export const treatmentPlanAcceptanceVariantSchema = z.enum([
	"urgent",
	"standard",
	"optimal",
	"staged",
	"maintenance",
	"other",
]);

export type TreatmentPlanAcceptanceVariant = z.infer<
	typeof treatmentPlanAcceptanceVariantSchema
>;

export const treatmentPlanAcceptancePayloadSchema = z.object({
	selectedVariant: treatmentPlanAcceptanceVariantSchema,
	clinicalGoal: z.string().trim().min(1).max(700),
	diagnosisSummary: z.string().trim().min(1).max(700),
	teethOrArea: z.string().trim().min(1).max(240),
	clinicalToothRows: clinicalToothRowsSchema,
	acceptedStages: z
		.array(
			z.object({
				stageName: z.string().trim().min(1).max(180),
				plannedServices: z.string().trim().min(1).max(500),
				plannedTiming: z.string().trim().min(1).max(180),
				/* Принятый план обязан повторять суммы предложенного — до копейки. */
				estimatedAmountRub: nonNegativeMoneyRubSchema.nullable().optional(),
			}).strict(),
		)
		.min(1)
		.max(20),
	estimatedTotalRub: nonNegativeMoneyRubSchema,
	estimateValidUntil: documentDateLikeStringSchema,
	paymentTerms: z.string().trim().min(1).max(700),
	rejectedAlternatives: z
		.array(z.string().trim().min(1).max(300))
		.min(1)
		.max(12),
	risksAndLimitations: z
		.array(z.string().trim().min(1).max(300))
		.min(1)
		.max(12),
	warrantyAndControlTerms: z.string().trim().min(1).max(700),
	doctorFullName: z.string().trim().min(1).max(240),
	acceptedAt: documentDateLikeStringSchema,
	patientQuestionsAnswered: z.literal(true),
	patientUnderstandsAlternatives: z.literal(true),
	patientUnderstandsCostMayChange: z.literal(true),
	revisionRequiresNewApproval: z.literal(true),
}).strict();

export type TreatmentPlanAcceptancePayload = {
	clinicalToothRows: ClinicalToothRows;
	doctorFullName: string;
	diagnosisSummary: string;
	teethOrArea: string;
	estimatedTotalRub: number;
	risksAndLimitations: string[];
	patientQuestionsAnswered: true;
	selectedVariant: "other" | "urgent" | "standard" | "optimal" | "staged" | "maintenance";
	clinicalGoal: string;
	acceptedStages: {
		stageName: string;
		plannedServices: string;
		plannedTiming: string;
		estimatedAmountRub?: number | null | undefined;
	}[];
	estimateValidUntil: string;
	paymentTerms: string;
	rejectedAlternatives: string[];
	warrantyAndControlTerms: string;
	acceptedAt: string;
	patientUnderstandsAlternatives: true;
	patientUnderstandsCostMayChange: true;
	revisionRequiresNewApproval: true;
};
export type TreatmentPlanAcceptancePayloadInput = {
	clinicalToothRows: ClinicalToothRowsInput;
	doctorFullName: string;
	diagnosisSummary: string;
	teethOrArea: string;
	estimatedTotalRub: number;
	risksAndLimitations: string[];
	patientQuestionsAnswered: true;
	selectedVariant: "other" | "urgent" | "standard" | "optimal" | "staged" | "maintenance";
	clinicalGoal: string;
	acceptedStages: {
		stageName: string;
		plannedServices: string;
		plannedTiming: string;
		estimatedAmountRub?: number | null | undefined;
	}[];
	estimateValidUntil: string;
	paymentTerms: string;
	rejectedAlternatives: string[];
	warrantyAndControlTerms: string;
	acceptedAt: string;
	patientUnderstandsAlternatives: true;
	patientUnderstandsCostMayChange: true;
	revisionRequiresNewApproval: true;
};

export const visitAttendanceCertificatePayloadSchema: z.ZodType<VisitAttendanceCertificatePayload> = z.object({
	attendedAtStart: documentDateLikeStringSchema,
	attendedAtEnd: documentDateLikeStringSchema,
	purpose: z.string().trim().min(1).max(240),
	recipientOrganization: z.string().trim().max(240).nullable().optional(),
	issuedAt: documentDateLikeStringSchema,
	signedByFullName: z.string().trim().min(1).max(240),
	signedByRole: z.string().trim().min(1).max(160),
	diagnosisDisclosureExcluded: z.literal(true),
	notSickLeaveAcknowledged: z.literal(true),
}).strict();

export type VisitAttendanceCertificatePayload = {
	issuedAt: string;
	attendedAtStart: string;
	attendedAtEnd: string;
	purpose: string;
	signedByFullName: string;
	signedByRole: string;
	diagnosisDisclosureExcluded: true;
	notSickLeaveAcknowledged: true;
	recipientOrganization?: string | null | undefined;
};

export const paymentRefundCorrectionActionSchema = z.enum([
	"full_refund",
	"partial_refund",
	"payment_transfer",
	"receipt_correction",
	"payer_details_correction",
]);

export type PaymentRefundCorrectionAction = z.infer<
	typeof paymentRefundCorrectionActionSchema
>;

export const PAYMENT_REFUND_CORRECTION_ACTIONS =
	paymentRefundCorrectionActionSchema.options;

export const paymentRefundCorrectionMethodSchema = z.enum([
	"cash",
	"card",
	"bank_transfer",
	"internal_offset",
	"no_money_movement",
]);
