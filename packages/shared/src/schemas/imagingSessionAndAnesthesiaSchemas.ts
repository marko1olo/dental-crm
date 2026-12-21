import { z } from "zod";
import type { VisitNoteDraft, VisitNoteDraftInput } from "./localBridgeAndSpeechTokensSchemas.js";
import type { PostVisitRecommendationsPayload, TreatmentPlanPayload, TreatmentPlanPayloadInput } from "./labOrderAndSterilizationSchemas.js";
import { imagingViewerStateSchema } from "./migrationBridgeAndViewerSchemas.js";
import { visitNoteDraftSchema } from "./localBridgeAndSpeechTokensSchemas.js";
import { postVisitRecommendationsPayloadSchema, treatmentPlanPayloadSchema } from "./labOrderAndSterilizationSchemas.js";
import { dentalSpecialtySchema } from "./aiAndEgiszSchemas.js";
import { nonNegativeMoneyRubSchema, rublesToKopecks, kopecksToRubles, percentageOfKopecks, basisPointsFromPercent } from "../money.js";

export const imagingViewerSaveSessionPayloadSchema: z.ZodType<ImagingViewerSaveSessionPayload, z.ZodTypeDef, ImagingViewerSaveSessionPayloadInput> = z.object({
	studyId: z.string(),
	state: imagingViewerStateSchema,
	savedAt: z.string(),
}).strict();

export type ImagingViewerSaveSessionPayload = {
	studyId: string;
	state: {
		zoom: number;
		panX: number;
		panY: number;
		brightness: number;
		contrast: number;
		inverted: boolean;
		rotationDeg: number;
		flipHorizontal: boolean;
		projection: "axial" | "coronal" | "sagittal" | "panoramic" | "3d_reconstruction" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip";
		preset: "bone" | "soft_tissue" | "teeth" | "implant" | "custom";
	};
	savedAt: string;
};
export type ImagingViewerSaveSessionPayloadInput = {
	studyId: string;
	state: {
		zoom?: number | undefined;
		panX?: number | undefined;
		panY?: number | undefined;
		brightness?: number | undefined;
		contrast?: number | undefined;
		inverted?: boolean | undefined;
		rotationDeg?: number | undefined;
		flipHorizontal?: boolean | undefined;
		projection?: "axial" | "coronal" | "sagittal" | "panoramic" | "3d_reconstruction" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | undefined;
		preset?: "bone" | "soft_tissue" | "teeth" | "implant" | "custom" | undefined;
	};
	savedAt: string;
};

export type ImagingViewerSaveState = {
	studyId: string;
	state: {
		zoom: number;
		panX: number;
		panY: number;
		brightness: number;
		contrast: number;
		inverted: boolean;
		rotationDeg: number;
		flipHorizontal: boolean;
		projection: "axial" | "coronal" | "sagittal" | "panoramic" | "3d_reconstruction" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip";
		preset: "bone" | "soft_tissue" | "teeth" | "implant" | "custom";
	};
	savedAt: string;
};
export type ImagingViewerSaveStateInput = {
	studyId: string;
	state: {
		zoom?: number | undefined;
		panX?: number | undefined;
		panY?: number | undefined;
		brightness?: number | undefined;
		contrast?: number | undefined;
		inverted?: boolean | undefined;
		rotationDeg?: number | undefined;
		flipHorizontal?: boolean | undefined;
		projection?: "axial" | "coronal" | "sagittal" | "panoramic" | "3d_reconstruction" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | undefined;
		preset?: "bone" | "soft_tissue" | "teeth" | "implant" | "custom" | undefined;
	};
	savedAt: string;
};

export const imagingViewerSaveStateSchema: z.ZodType<ImagingViewerSaveState, z.ZodTypeDef, ImagingViewerSaveStateInput> =
	imagingViewerSaveSessionPayloadSchema;

export const sharedLocalImagingFolderDraftSchema: z.ZodType<SharedLocalImagingFolderDraft> = z.object({
	folderPath: z.string(),
	patientName: z.string().nullable().optional(),
	patientPhone: z.string().nullable().optional(),
	fileCount: z.number().int().nonnegative(),
	detectedKind: z.string().nullable().optional(),
}).strict();

export type SharedLocalImagingFolderDraft = {
	folderPath: string;
	fileCount: number;
	patientName?: string | null | undefined;
	patientPhone?: string | null | undefined;
	detectedKind?: string | null | undefined;
};

export const sharedBrowserPickedImagingFolderPreviewSchema: z.ZodType<SharedBrowserPickedImagingFolderPreview> = z.object({
	folderName: z.string(),
	totalFiles: z.number().int().nonnegative(),
	readyFiles: z.number().int().nonnegative(),
	warningFiles: z.number().int().nonnegative(),
	blockedFiles: z.number().int().nonnegative(),
}).strict();

export type SharedBrowserPickedImagingFolderPreview = { folderName: string; totalFiles: number; readyFiles: number; warningFiles: number; blockedFiles: number; };

export const sharedBrowserImagingScanProgressSchema: z.ZodType<SharedBrowserImagingScanProgress> = z.object({
	phase: z.enum(["scanning", "parsing", "completed", "error"]),
	scannedFiles: z.number().int().nonnegative(),
	totalFiles: z.number().int().nonnegative(),
	errorMessage: z.string().optional(),
}).strict();

export type SharedBrowserImagingScanProgress = {
	totalFiles: number;
	phase: "scanning" | "parsing" | "completed" | "error";
	scannedFiles: number;
	errorMessage?: string | undefined;
};

export const visitFlowStepStatusSchema = z.enum([
	"pending",
	"running",
	"success",
	"skipped",
	"error",
]);

export type VisitFlowStepStatus = z.infer<typeof visitFlowStepStatusSchema>;

export const visitFlowStepKindSchema = z.enum([
	"draft",
	"plan",
	"recommendations",
	"documents",
]);

export type VisitFlowStepKind = z.infer<typeof visitFlowStepKindSchema>;

export const visitFlowDocumentSuggestionsSchema: z.ZodType<VisitFlowDocumentSuggestions> = z.object({
	suggestions: z.array(z.string().trim().min(1).max(120)).max(24),
}).strict();

export type VisitFlowDocumentSuggestions = { suggestions: string[]; };

export const visitFlowDraftStepResultSchema = z.object({
	step: z.literal("draft"),
	status: visitFlowStepStatusSchema,
	message: z.string().nullable(),
	data: visitNoteDraftSchema.nullable(),
}).strict();

export type VisitFlowDraftStepResult = {
	message: string | null;
	status: "error" | "pending" | "running" | "success" | "skipped";
	step: "draft";
	data: VisitNoteDraft | null;
};
export type VisitFlowDraftStepResultInput = {
	message: string | null;
	status: "error" | "pending" | "running" | "success" | "skipped";
	step: "draft";
	data: VisitNoteDraftInput | null;
};

export const visitFlowPlanStepResultSchema = z.object({
	step: z.literal("plan"),
	status: visitFlowStepStatusSchema,
	message: z.string().nullable(),
	data: treatmentPlanPayloadSchema.nullable(),
}).strict();

export type VisitFlowPlanStepResult = {
	message: string | null;
	status: "error" | "pending" | "running" | "success" | "skipped";
	step: "plan";
	data: TreatmentPlanPayload | null;
};
export type VisitFlowPlanStepResultInput = {
	message: string | null;
	status: "error" | "pending" | "running" | "success" | "skipped";
	step: "plan";
	data: TreatmentPlanPayloadInput | null;
};

export const visitFlowRecommendationsStepResultSchema = z.object({
	step: z.literal("recommendations"),
	status: visitFlowStepStatusSchema,
	message: z.string().nullable(),
	data: postVisitRecommendationsPayloadSchema.nullable(),
}).strict();

export type VisitFlowRecommendationsStepResult = {
	message: string | null;
	status: "error" | "pending" | "running" | "success" | "skipped";
	step: "recommendations";
	data: PostVisitRecommendationsPayload | null;
};

export const visitFlowDocumentsStepResultSchema = z.object({
	step: z.literal("documents"),
	status: visitFlowStepStatusSchema,
	message: z.string().nullable(),
	data: visitFlowDocumentSuggestionsSchema.nullable(),
}).strict();

export type VisitFlowDocumentsStepResult = {
	message: string | null;
	status: "error" | "pending" | "running" | "success" | "skipped";
	step: "documents";
	data: {
		suggestions: string[];
	} | null;
};

export const visitFlowStepResultSchema: z.ZodType<VisitFlowStepResult, z.ZodTypeDef, VisitFlowStepResultInput> = z.discriminatedUnion("step", [
	visitFlowDraftStepResultSchema,
	visitFlowPlanStepResultSchema,
	visitFlowRecommendationsStepResultSchema,
	visitFlowDocumentsStepResultSchema,
]);

export type VisitFlowStepResult = {
	message: string | null;
	status: "error" | "pending" | "running" | "success" | "skipped";
	step: "draft";
	data: VisitNoteDraft | null;
} | {
	message: string | null;
	status: "error" | "pending" | "running" | "success" | "skipped";
	step: "plan";
	data: TreatmentPlanPayload | null;
} | {
	message: string | null;
	status: "error" | "pending" | "running" | "success" | "skipped";
	step: "recommendations";
	data: PostVisitRecommendationsPayload | null;
} | {
	message: string | null;
	status: "error" | "pending" | "running" | "success" | "skipped";
	step: "documents";
	data: {
		suggestions: string[];
	} | null;
};
export type VisitFlowStepResultInput = {
	message: string | null;
	status: "error" | "pending" | "running" | "success" | "skipped";
	step: "draft";
	data: VisitNoteDraftInput | null;
} | {
	message: string | null;
	status: "error" | "pending" | "running" | "success" | "skipped";
	step: "plan";
	data: TreatmentPlanPayloadInput | null;
} | {
	message: string | null;
	status: "error" | "pending" | "running" | "success" | "skipped";
	step: "recommendations";
	data: PostVisitRecommendationsPayload | null;
} | {
	message: string | null;
	status: "error" | "pending" | "running" | "success" | "skipped";
	step: "documents";
	data: {
		suggestions: string[];
	} | null;
};

export const visitFlowRequestSchema: z.ZodType<VisitFlowRequest, z.ZodTypeDef, VisitFlowRequestInput> = z.object({
	patientId: z.string().uuid().optional(),
	visitId: z.string().uuid().optional(),
	transcript: z.string(),
	specialty: dentalSpecialtySchema.optional(),
	source: z.string().optional(),
	doctorFullName: z.string().nullable().optional(),
	completedServices: z
		.array(
			z.object({
				serviceId: z.string(),
				title: z.string(),
				quantity: z.number(),
				/*
				 * Было z.number() без ограничений: проходили и -5000, и 1500,5555. Отсюда
				 * цена уходит в estimatedAmountRub этапа плана
				 * (apps/api/src/ai/visitFlowOrchestrator.ts), где сумма обязана быть
				 * неотрицательной и с точностью до копейки, — проверять надо на входе, а не
				 * ловить обвал плана на выходе.
				 */
				priceRub: nonNegativeMoneyRubSchema,
				toothCode: z.string().nullable().optional(),
				toothNumber: z.union([z.number().int(), z.string()]).nullable().optional(),
				code804n: z.string().optional(),
			}),
		)
		.optional(),
	orchestratorConfig: z
		.object({
			enablePlan: z.boolean().optional(),
			enableRecommendations: z.boolean().optional(),
			enableDocuments: z.boolean().optional(),
		})
		.optional(),
	planPayload: treatmentPlanPayloadSchema.nullable().optional(),
	recommendationsPayload: postVisitRecommendationsPayloadSchema.nullable().optional(),
}).strict();

export type VisitFlowRequest = {
	transcript: string;
	patientId?: string | undefined;
	visitId?: string | undefined;
	specialty?: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal" | undefined;
	source?: string | undefined;
	doctorFullName?: string | null | undefined;
	completedServices?: {
		serviceId: string;
		title: string;
		quantity: number;
		priceRub: number;
		toothCode?: string | null | undefined;
		toothNumber?: string | number | null | undefined;
		code804n?: string | undefined;
	}[] | undefined;
	orchestratorConfig?: {
		enablePlan?: boolean | undefined;
		enableRecommendations?: boolean | undefined;
		enableDocuments?: boolean | undefined;
	} | undefined;
	planPayload?: TreatmentPlanPayload | null | undefined;
	recommendationsPayload?: PostVisitRecommendationsPayload | null | undefined;
};
export type VisitFlowRequestInput = {
	transcript: string;
	patientId?: string | undefined;
	visitId?: string | undefined;
	specialty?: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal" | undefined;
	source?: string | undefined;
	doctorFullName?: string | null | undefined;
	completedServices?: {
		serviceId: string;
		title: string;
		quantity: number;
		priceRub: number;
		toothCode?: string | null | undefined;
		toothNumber?: string | number | null | undefined;
		code804n?: string | undefined;
	}[] | undefined;
	orchestratorConfig?: {
		enablePlan?: boolean | undefined;
		enableRecommendations?: boolean | undefined;
		enableDocuments?: boolean | undefined;
	} | undefined;
	planPayload?: TreatmentPlanPayloadInput | null | undefined;
	recommendationsPayload?: PostVisitRecommendationsPayload | null | undefined;
};

export const visitFlowResultSchema: z.ZodType<VisitFlowResult, z.ZodTypeDef, VisitFlowResultInput> = z.object({
	draft: visitFlowDraftStepResultSchema,
	plan: visitFlowPlanStepResultSchema,
	recommendations: visitFlowRecommendationsStepResultSchema,
	documents: visitFlowDocumentsStepResultSchema,
	overallStatus: z.enum(["success", "partial", "error"]),
}).strict();

export type VisitFlowResult = {
	draft: {
		message: string | null;
		status: "error" | "pending" | "running" | "success" | "skipped";
		step: "draft";
		data: VisitNoteDraft | null;
	};
	plan: {
		message: string | null;
		status: "error" | "pending" | "running" | "success" | "skipped";
		step: "plan";
		data: TreatmentPlanPayload | null;
	};
	recommendations: {
		message: string | null;
		status: "error" | "pending" | "running" | "success" | "skipped";
		step: "recommendations";
		data: PostVisitRecommendationsPayload | null;
	};
	documents: {
		message: string | null;
		status: "error" | "pending" | "running" | "success" | "skipped";
		step: "documents";
		data: {
			suggestions: string[];
		} | null;
	};
	overallStatus: "error" | "success" | "partial";
};
export type VisitFlowResultInput = {
	draft: {
		message: string | null;
		status: "error" | "pending" | "running" | "success" | "skipped";
		step: "draft";
		data: VisitNoteDraftInput | null;
	};
	plan: {
		message: string | null;
		status: "error" | "pending" | "running" | "success" | "skipped";
		step: "plan";
		data: TreatmentPlanPayloadInput | null;
	};
	recommendations: {
		message: string | null;
		status: "error" | "pending" | "running" | "success" | "skipped";
		step: "recommendations";
		data: PostVisitRecommendationsPayload | null;
	};
	documents: {
		message: string | null;
		status: "error" | "pending" | "running" | "success" | "skipped";
		step: "documents";
		data: {
			suggestions: string[];
		} | null;
	};
	overallStatus: "error" | "success" | "partial";
};

export const urgentScheduleRequestSchema: z.ZodType<UrgentScheduleRequest> = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	patientName: z.string(),
	requestType: z.string(),
	urgencyLevel: z.string(),
	doctorName: z.string(),
	preferredSlotTime: z.string(),
	isResolved: z.boolean(),
	createdAt: z.string(),
}).strict();

export type UrgentScheduleRequest = {
	patientName: string;
	id: string;
	organizationId: string;
	requestType: string;
	urgencyLevel: string;
	doctorName: string;
	preferredSlotTime: string;
	isResolved: boolean;
	createdAt: string;
};

export const messageTemplateCatalogSchema = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	title: z.string().min(1, "Название обязательно"),
	channel: z.string(),
	intent: z.string(),
	templateText: z.string().min(1, "Текст шаблона обязателен"),
	variables: z.record(z.string(), z.unknown()).optional().nullable(),
	isActive: z.boolean(),
	createdAt: z.union([z.string(), z.date()]).optional(), // Can be string or Date, handle flexibly
}).strict();

export type MessageTemplateCatalog = z.infer<
	typeof messageTemplateCatalogSchema
>;

export const createMessageTemplateCatalogSchema = messageTemplateCatalogSchema
	.pick({
		title: true,
		channel: true,
		intent: true,
		templateText: true,
		variables: true,
	})
	.extend({
		isActive: z.boolean().optional(),
	});

export type CreateMessageTemplateCatalogInput = z.infer<
	typeof createMessageTemplateCatalogSchema
>;

export const updateMessageTemplateCatalogSchema: z.ZodType<UpdateMessageTemplateCatalogInput> =
	createMessageTemplateCatalogSchema.partial();

export type UpdateMessageTemplateCatalogInput = {
	title?: string | undefined;
	channel?: string | undefined;
	intent?: string | undefined;
	templateText?: string | undefined;
	variables?: Record<string, unknown> | null | undefined;
	isActive?: boolean | undefined;
};

export const loyaltyProgramTierSchema = z.enum([
	"bronze",
	"silver",
	"gold",
	"platinum",
	"vip",
]);

export type LoyaltyProgramTier = z.infer<typeof loyaltyProgramTierSchema>;

export const loyaltyProgramSchema: z.ZodType<LoyaltyProgram, z.ZodTypeDef, LoyaltyProgramInput> = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	name: z.string().min(1).max(200),
	tier: loyaltyProgramTierSchema.default("bronze"),
	minSpendThresholdRub: z.number().nonnegative().default(0),
	cashbackPercent: z.number().min(0).max(100).default(3),
	maxInvoiceCoveragePercent: z.number().min(0).max(100).default(30),
	pointsTtlDays: z.number().int().positive().nullable().optional().default(180),
	pointRateRub: z.number().positive().default(1),
	isActive: z.boolean().default(true),
	createdAt: z.string().optional(),
	updatedAt: z.string().optional(),
}).strict();

export type LoyaltyProgram = {
	id: string;
	organizationId: string;
	isActive: boolean;
	name: string;
	tier: "bronze" | "silver" | "gold" | "platinum" | "vip";
	minSpendThresholdRub: number;
	cashbackPercent: number;
	maxInvoiceCoveragePercent: number;
	pointsTtlDays: number | null;
	pointRateRub: number;
	createdAt?: string | undefined;
	updatedAt?: string | undefined;
};
export type LoyaltyProgramInput = {
	id: string;
	organizationId: string;
	name: string;
	createdAt?: string | undefined;
	isActive?: boolean | undefined;
	tier?: "bronze" | "silver" | "gold" | "platinum" | "vip" | undefined;
	minSpendThresholdRub?: number | undefined;
	cashbackPercent?: number | undefined;
	maxInvoiceCoveragePercent?: number | undefined;
	pointsTtlDays?: number | null | undefined;
	pointRateRub?: number | undefined;
	updatedAt?: string | undefined;
};

export const patientBonusBalanceSchema: z.ZodType<PatientBonusBalance, z.ZodTypeDef, PatientBonusBalanceInput> = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	patientId: z.string().uuid(),
	activePoints: z.number().nonnegative().default(0),
	pendingPoints: z.number().nonnegative().default(0),
	lifetimeEarnedPoints: z.number().nonnegative().default(0),
	lifetimeSpentPoints: z.number().nonnegative().default(0),
	lifetimeExpiredPoints: z.number().nonnegative().default(0),
	currentLoyaltyProgramId: z.string().uuid().nullable().optional(),
	tier: loyaltyProgramTierSchema.default("bronze"),
	cashbackPercent: z.number().min(0).max(100).default(3),
	maxInvoiceCoveragePercent: z.number().min(0).max(100).default(30),
	updatedAt: z.string().optional(),
}).strict();

export type PatientBonusBalance = {
	patientId: string;
	id: string;
	organizationId: string;
	tier: "bronze" | "silver" | "gold" | "platinum" | "vip";
	cashbackPercent: number;
	maxInvoiceCoveragePercent: number;
	activePoints: number;
	pendingPoints: number;
	lifetimeEarnedPoints: number;
	lifetimeSpentPoints: number;
	lifetimeExpiredPoints: number;
	updatedAt?: string | undefined;
	currentLoyaltyProgramId?: string | null | undefined;
};
export type PatientBonusBalanceInput = {
	patientId: string;
	id: string;
	organizationId: string;
	tier?: "bronze" | "silver" | "gold" | "platinum" | "vip" | undefined;
	cashbackPercent?: number | undefined;
	maxInvoiceCoveragePercent?: number | undefined;
	updatedAt?: string | undefined;
	activePoints?: number | undefined;
	pendingPoints?: number | undefined;
	lifetimeEarnedPoints?: number | undefined;
	lifetimeSpentPoints?: number | undefined;
	lifetimeExpiredPoints?: number | undefined;
	currentLoyaltyProgramId?: string | null | undefined;
};

export const bonusTransactionTypeSchema = z.enum([
	"accrual_payment",
	"accrual_referral_l1",
	"accrual_referral_l2",
	"accrual_welcome",
	"accrual_birthday",
	"accrual_manual_admin",
	"redemption_payment",
	"expiration",
	"reversal_refund",
]);

export type BonusTransactionType = z.infer<typeof bonusTransactionTypeSchema>;

export const bonusTransactionSchema: z.ZodType<BonusTransaction, z.ZodTypeDef, BonusTransactionInput> = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	patientId: z.string().uuid(),
	amountPoints: z.number(),
	balanceAfterPoints: z.number().nonnegative(),
	type: bonusTransactionTypeSchema,
	relatedPaymentId: z.string().uuid().nullable().optional(),
	relatedInvoiceId: z.string().uuid().nullable().optional(),
	relatedReferralId: z.string().uuid().nullable().optional(),
	expiresAt: z.string().nullable().optional(),
	unspentPoints: z.number().nonnegative().default(0),
	clientMutationId: z.string().nullable().optional(),
	description: z.string(),
	createdById: z.string().uuid().nullable().optional(),
	createdAt: z.string(),
}).strict();

export type BonusTransaction = {
	type: "accrual_payment" | "accrual_referral_l1" | "accrual_referral_l2" | "accrual_welcome" | "accrual_birthday" | "accrual_manual_admin" | "redemption_payment" | "expiration" | "reversal_refund";
	patientId: string;
	id: string;
	organizationId: string;
	createdAt: string;
	amountPoints: number;
	balanceAfterPoints: number;
	unspentPoints: number;
	description: string;
	relatedPaymentId?: string | null | undefined;
	relatedInvoiceId?: string | null | undefined;
	relatedReferralId?: string | null | undefined;
	expiresAt?: string | null | undefined;
	clientMutationId?: string | null | undefined;
	createdById?: string | null | undefined;
};
export type BonusTransactionInput = {
	type: "accrual_payment" | "accrual_referral_l1" | "accrual_referral_l2" | "accrual_welcome" | "accrual_birthday" | "accrual_manual_admin" | "redemption_payment" | "expiration" | "reversal_refund";
	patientId: string;
	id: string;
	organizationId: string;
	createdAt: string;
	amountPoints: number;
	balanceAfterPoints: number;
	description: string;
	relatedPaymentId?: string | null | undefined;
	relatedInvoiceId?: string | null | undefined;
	relatedReferralId?: string | null | undefined;
	expiresAt?: string | null | undefined;
	unspentPoints?: number | undefined;
	clientMutationId?: string | null | undefined;
	createdById?: string | null | undefined;
};

export const referralCampaignSchema: z.ZodType<ReferralCampaign, z.ZodTypeDef, ReferralCampaignInput> = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	name: z.string().min(1).max(200),
	isActive: z.boolean().default(true),
	refereeWelcomePoints: z.number().nonnegative().default(500),
	referrerTier1Points: z.number().nonnegative().default(1000),
	referrerTier2Points: z.number().nonnegative().default(300),
	minFirstSpendThresholdRub: z.number().nonnegative().default(1500),
	shareMessageTemplate: z.string().default(
		"Привет! Дарю тебе 500 ₽ на первое лечение в стоматологии {clinicName}. Запишись по ссылке: {inviteLink}",
	),
	createdAt: z.string().optional(),
	updatedAt: z.string().optional(),
}).strict();

export type ReferralCampaign = {
	id: string;
	organizationId: string;
	isActive: boolean;
	name: string;
	refereeWelcomePoints: number;
	referrerTier1Points: number;
	referrerTier2Points: number;
	minFirstSpendThresholdRub: number;
	shareMessageTemplate: string;
	createdAt?: string | undefined;
	updatedAt?: string | undefined;
};
export type ReferralCampaignInput = {
	id: string;
	organizationId: string;
	name: string;
	createdAt?: string | undefined;
	isActive?: boolean | undefined;
	updatedAt?: string | undefined;
	refereeWelcomePoints?: number | undefined;
	referrerTier1Points?: number | undefined;
	referrerTier2Points?: number | undefined;
	minFirstSpendThresholdRub?: number | undefined;
	shareMessageTemplate?: string | undefined;
};

export const patientReferralCodeSchema: z.ZodType<PatientReferralCode, z.ZodTypeDef, PatientReferralCodeInput> = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	patientId: z.string().uuid(),
	referralCode: z.string(),
	referralToken: z.string(),
	inviteUrl: z.string().url().optional(),
	clickCount: z.number().int().nonnegative().default(0),
	signupCount: z.number().int().nonnegative().default(0),
	convertedCount: z.number().int().nonnegative().default(0),
	createdAt: z.string().optional(),
}).strict();

export type PatientReferralCode = {
	patientId: string;
	id: string;
	organizationId: string;
	referralCode: string;
	referralToken: string;
	clickCount: number;
	signupCount: number;
	convertedCount: number;
	createdAt?: string | undefined;
	inviteUrl?: string | undefined;
};
export type PatientReferralCodeInput = {
	patientId: string;
	id: string;
	organizationId: string;
	referralCode: string;
	referralToken: string;
	createdAt?: string | undefined;
	inviteUrl?: string | undefined;
	clickCount?: number | undefined;
	signupCount?: number | undefined;
	convertedCount?: number | undefined;
};

export const referralStatusSchema = z.enum([
	"registered",
	"appointment_booked",
	"first_visit_paid",
	"rewarded",
	"expired",
	"rejected_fraud",
]);

export type ReferralStatus = z.infer<typeof referralStatusSchema>;

export const patientReferralSchema: z.ZodType<PatientReferral, z.ZodTypeDef, PatientReferralInput> = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	campaignId: z.string().uuid().nullable().optional(),
	referrerPatientId: z.string().uuid(),
	parentReferrerPatientId: z.string().uuid().nullable().optional(),
	refereePatientId: z.string().uuid(),
	status: referralStatusSchema.default("registered"),
	qualifyingPaymentId: z.string().uuid().nullable().optional(),
	qualifyingAmountRub: z.number().nonnegative().nullable().optional(),
	rewardedAt: z.string().nullable().optional(),
	createdAt: z.string().optional(),
	updatedAt: z.string().optional(),
}).strict();

export type PatientReferral = {
	status: "registered" | "appointment_booked" | "first_visit_paid" | "rewarded" | "expired" | "rejected_fraud";
	id: string;
	organizationId: string;
	referrerPatientId: string;
	refereePatientId: string;
	createdAt?: string | undefined;
	updatedAt?: string | undefined;
	campaignId?: string | null | undefined;
	parentReferrerPatientId?: string | null | undefined;
	qualifyingPaymentId?: string | null | undefined;
	qualifyingAmountRub?: number | null | undefined;
	rewardedAt?: string | null | undefined;
};
export type PatientReferralInput = {
	id: string;
	organizationId: string;
	referrerPatientId: string;
	refereePatientId: string;
	status?: "registered" | "appointment_booked" | "first_visit_paid" | "rewarded" | "expired" | "rejected_fraud" | undefined;
	createdAt?: string | undefined;
	updatedAt?: string | undefined;
	campaignId?: string | null | undefined;
	parentReferrerPatientId?: string | null | undefined;
	qualifyingPaymentId?: string | null | undefined;
	qualifyingAmountRub?: number | null | undefined;
	rewardedAt?: string | null | undefined;
};

export function calculateMaxRedeemablePoints(
	invoiceAmountRub: number,
	activePoints: number,
	maxCoveragePercent = 30,
	pointRateRub = 1,
): {
	maxAllowedPoints: number;
	maxDiscountRub: number;
	remainingPaymentRub: number;
} {
	if (invoiceAmountRub <= 0 || activePoints <= 0 || pointRateRub <= 0) {
		return {
			maxAllowedPoints: 0,
			maxDiscountRub: 0,
			remainingPaymentRub: Math.max(0, invoiceAmountRub),
		};
	}

	const maxInvoiceCoverageKopecks = percentageOfKopecks(
		rublesToKopecks(invoiceAmountRub),
		basisPointsFromPercent(maxCoveragePercent),
	);
	const maxInvoiceCoverageRub = kopecksToRubles(maxInvoiceCoverageKopecks);
	const maxPointsByCoverage = Math.floor(maxInvoiceCoverageRub / pointRateRub);
	const maxAllowedPoints = Math.min(Math.floor(activePoints), maxPointsByCoverage);
	const maxDiscountRub = Number((maxAllowedPoints * pointRateRub).toFixed(2));
	const remainingPaymentRub = Number((invoiceAmountRub - maxDiscountRub).toFixed(2));

	return {
		maxAllowedPoints,
		maxDiscountRub,
		remainingPaymentRub,
	};
}

export function calculateCashbackPoints(
	paidAmountRub: number,
	cashbackPercent: number,
	pointRateRub = 1,
): number {
	if (paidAmountRub <= 0 || cashbackPercent <= 0 || pointRateRub <= 0) {
		return 0;
	}
	const paidKopecks = rublesToKopecks(paidAmountRub);
	const cashbackKopecks = percentageOfKopecks(paidKopecks, basisPointsFromPercent(cashbackPercent));
	const cashbackRub = kopecksToRubles(cashbackKopecks);
	return Number((cashbackRub / pointRateRub).toFixed(2));
}

export const anestheticDrugSchema = z.enum([
	"articaine",
	"mepivacaine",
	"lidocaine",
	"bupivacaine",
]);

export type AnestheticDrug = z.infer<typeof anestheticDrugSchema>;

export const vasoconstrictorRatioSchema = z.enum([
	"none",
	"1:100000",
	"1:200000",
	"1:50000",
]);

export type VasoconstrictorRatio = z.infer<typeof vasoconstrictorRatioSchema>;

export const anesthesiaTechniqueSchema = z.enum([
	"infiltration",
	"mandibular_block",
	"tuberal_block",
	"infraorbital_block",
	"incisive_block",
	"palatine_block",
	"mental_block",
	"intraligamentary",
	"intraseptal",
	"intraosseous",
	"sedation_nitrous",
	"sedation_iv",
]);

export type AnesthesiaTechnique = z.infer<typeof anesthesiaTechniqueSchema>;

export const asaClassificationSchema = z.enum([
	"ASA_I",
	"ASA_II",
	"ASA_III",
	"ASA_IV",
]);

export type AsaClassification = z.infer<typeof asaClassificationSchema>;

export const vitalSignsMeasurementSchema: z.ZodType<VitalSignsMeasurement> = z.object({
	systolicBp: z.number().int().min(40).max(300),
	diastolicBp: z.number().int().min(20).max(200),
	heartRateBpm: z.number().int().min(30).max(250),
	spO2Pct: z.number().int().min(50).max(100).optional().nullable(),
	respiratoryRate: z.number().int().min(5).max(60).optional().nullable(),
	measuredAt: z.string(),
}).strict();

export type VitalSignsMeasurement = {
	systolicBp: number;
	diastolicBp: number;
	heartRateBpm: number;
	measuredAt: string;
	spO2Pct?: number | null | undefined;
	respiratoryRate?: number | null | undefined;
};

export const anesthesiaLogRecordSchema: z.ZodType<AnesthesiaLogRecord, z.ZodTypeDef, AnesthesiaLogRecordInput> = z.object({
	id: z.string().uuid().optional(),
	organizationId: z.string().uuid(),
	visitId: z.string().uuid().optional().nullable(),
	patientId: z.string().uuid(),
	doctorId: z.string().uuid().optional().nullable(),
	technique: anesthesiaTechniqueSchema,
	drug: anestheticDrugSchema,
	drugBrandName: z.string().default("Ультракаин Д-С"),
	concentrationPct: z.number().positive().default(4.0),
	vasoconstrictor: vasoconstrictorRatioSchema.default("1:200000"),
	carpuleVolumeMl: z.number().positive().default(1.7),
	carpulesAdministered: z.number().positive().default(1.0),
	totalDoseMg: z.number().nonnegative(),
	maxAllowedDoseMg: z.number().nonnegative(),
	epinephrineMg: z.number().nonnegative().default(0),
	maxEpinephrineMg: z.number().nonnegative().default(0.2),
	aspirationTestPositive: z.boolean().default(false),
	toothNumbers: z.array(z.number().int()).default([]),
	injectionSite: z.string().optional().nullable(),
	lotNumber: z.string().optional().nullable(),
	expirationDate: z.string().optional().nullable(),
	vitalsPre: vitalSignsMeasurementSchema.optional().nullable(),
	vitalsIntra: vitalSignsMeasurementSchema.optional().nullable(),
	vitalsPost: vitalSignsMeasurementSchema.optional().nullable(),
	notes: z.string().optional().nullable(),
	complications: z.string().optional().nullable(),
	createdAt: z.string().optional(),
}).strict();

export type AnesthesiaLogRecord = {
	patientId: string;
	organizationId: string;
	technique: "infiltration" | "mandibular_block" | "tuberal_block" | "infraorbital_block" | "incisive_block" | "palatine_block"
		| "mental_block" | "intraligamentary" | "intraseptal" | "intraosseous" | "sedation_nitrous" | "sedation_iv";
	drug: "articaine" | "mepivacaine" | "lidocaine" | "bupivacaine";
	drugBrandName: string;
	concentrationPct: number;
	vasoconstrictor: "none" | "1:100000" | "1:200000" | "1:50000";
	carpuleVolumeMl: number;
	carpulesAdministered: number;
	totalDoseMg: number;
	maxAllowedDoseMg: number;
	epinephrineMg: number;
	maxEpinephrineMg: number;
	aspirationTestPositive: boolean;
	toothNumbers: number[];
	visitId?: string | null | undefined;
	id?: string | undefined;
	createdAt?: string | undefined;
	doctorId?: string | null | undefined;
	injectionSite?: string | null | undefined;
	lotNumber?: string | null | undefined;
	expirationDate?: string | null | undefined;
	vitalsPre?: {
		systolicBp: number;
		diastolicBp: number;
		heartRateBpm: number;
		measuredAt: string;
		spO2Pct?: number | null | undefined;
		respiratoryRate?: number | null | undefined;
	} | null | undefined;
	vitalsIntra?: {
		systolicBp: number;
		diastolicBp: number;
		heartRateBpm: number;
		measuredAt: string;
		spO2Pct?: number | null | undefined;
		respiratoryRate?: number | null | undefined;
	} | null | undefined;
	vitalsPost?: {
		systolicBp: number;
		diastolicBp: number;
		heartRateBpm: number;
		measuredAt: string;
		spO2Pct?: number | null | undefined;
		respiratoryRate?: number | null | undefined;
	} | null | undefined;
	notes?: string | null | undefined;
	complications?: string | null | undefined;
};
export type AnesthesiaLogRecordInput = {
	patientId: string;
	organizationId: string;
	technique: "infiltration" | "mandibular_block" | "tuberal_block" | "infraorbital_block" | "incisive_block" | "palatine_block"
		| "mental_block" | "intraligamentary" | "intraseptal" | "intraosseous" | "sedation_nitrous" | "sedation_iv";
	drug: "articaine" | "mepivacaine" | "lidocaine" | "bupivacaine";
	totalDoseMg: number;
	maxAllowedDoseMg: number;
	visitId?: string | null | undefined;
	id?: string | undefined;
	createdAt?: string | undefined;
	doctorId?: string | null | undefined;
	drugBrandName?: string | undefined;
	concentrationPct?: number | undefined;
	vasoconstrictor?: "none" | "1:100000" | "1:200000" | "1:50000" | undefined;
	carpuleVolumeMl?: number | undefined;
	carpulesAdministered?: number | undefined;
	epinephrineMg?: number | undefined;
	maxEpinephrineMg?: number | undefined;
	aspirationTestPositive?: boolean | undefined;
	toothNumbers?: number[] | undefined;
	injectionSite?: string | null | undefined;
	lotNumber?: string | null | undefined;
	expirationDate?: string | null | undefined;
	vitalsPre?: {
		systolicBp: number;
		diastolicBp: number;
		heartRateBpm: number;
		measuredAt: string;
		spO2Pct?: number | null | undefined;
		respiratoryRate?: number | null | undefined;
	} | null | undefined;
	vitalsIntra?: {
		systolicBp: number;
		diastolicBp: number;
		heartRateBpm: number;
		measuredAt: string;
		spO2Pct?: number | null | undefined;
		respiratoryRate?: number | null | undefined;
	} | null | undefined;
	vitalsPost?: {
		systolicBp: number;
		diastolicBp: number;
		heartRateBpm: number;
		measuredAt: string;
		spO2Pct?: number | null | undefined;
		respiratoryRate?: number | null | undefined;
	} | null | undefined;
	notes?: string | null | undefined;
	complications?: string | null | undefined;
};

export interface AnestheticSafetyCalculation {
	totalAnestheticMg: number;
	maxRecommendedAnestheticMg: number;
	anestheticUtilizationPct: number;
	totalEpinephrineMg: number;
	maxRecommendedEpinephrineMg: number;
	epinephrineUtilizationPct: number;
	isAnestheticOverdose: boolean;
	isEpinephrineOverdose: boolean;
	maxSafeCarpules: number;
	remainingSafeCarpules: number;
	clinicalWarnings: string[];
}
