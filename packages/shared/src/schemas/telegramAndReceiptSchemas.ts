import { z } from "zod";
import type { DenteTelegramPostVisitCheckupDelayHoursByTopic, DenteTelegramPostVisitCheckupDelayHoursByTopicInput, DenteTelegramVisualCardUrls, DenteTelegramVisualCardUrlsInput } from "./communicationAndTasksSchemas.js";
import { denteTelegramBotModeSchema, denteTelegramBotSettingsSchema, type DenteTelegramOutboxSendResponse } from "./communicationAndTasksSchemas.js";
import { staffRoleSchema } from "./aiAndEgiszSchemas.js";
import { documentDateLikeStringSchema, workspaceSectionSchema } from "./speechProviderSchemas.js";
import { visitStatusSchema } from "./documentMetaSchemas.js";
import { nonNegativeMoneyRubSchema, positiveMoneyRubSchema } from "../money.js";

export type DenteTelegramOutboxDeliveryReceipt = Pick<
	DenteTelegramOutboxSendResponse,
	| "status"
	| "outboxItem"
	| "taskId"
	| "eventId"
	| "telegramMessageId"
	| "clientMutationId"
	| "warnings"
	| "blockedReason"
> & {
	outboxItemId: string;
	createdAt: string;
};

export const denteTelegramUpdateKindSchema = z.enum([
	"command",
	"message",
	"callback_query",
	"voice",
	"photo",
	"document",
	"unsupported",
]);

export type DenteTelegramUpdateKind = z.infer<
	typeof denteTelegramUpdateKindSchema
>;

export const denteTelegramWebhookStatusSchema = z.enum([
	"processing",
	"processed",
	"duplicate",
	"ignored",
	"rejected",
]);

export type DenteTelegramWebhookStatus = z.infer<
	typeof denteTelegramWebhookStatusSchema
>;

export const denteTelegramWebhookEventSchema: z.ZodType<DenteTelegramWebhookEvent> = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	updateId: z.number().int().nonnegative(),
	botConfigId: z.string().min(1),
	chatFingerprint: z.string().nullable(),
	updateKind: denteTelegramUpdateKindSchema,
	command: z.string().max(64).nullable(),
	status: denteTelegramWebhookStatusSchema,
	action: z.string(),
	warnings: z.array(z.string()),
	createdAt: z.string(),
}).strict();

export type DenteTelegramWebhookEvent = {
	id: string;
	organizationId: string;
	updateId: number;
	botConfigId: string;
	chatFingerprint: string | null;
	command: string | null;
	updateKind: "command" | "message" | "callback_query" | "voice" | "photo" | "document" | "unsupported";
	status: "processing" | "processed" | "duplicate" | "ignored" | "rejected";
	action: string;
	warnings: string[];
	createdAt: string;
};

export type DenteTelegramWebhookUpdate = { update_id: number; } & { [k: string]: unknown; };

export const denteTelegramWebhookUpdateSchema: z.ZodType<DenteTelegramWebhookUpdate> = z
	.object({
		update_id: z.number().int().nonnegative(),
	})
	.passthrough();

export const denteTelegramBotStatusSchema: z.ZodType<DenteTelegramBotStatus, z.ZodTypeDef, DenteTelegramBotStatusInput> = z.object({
	settings: denteTelegramBotSettingsSchema,
	organizationId: z.string().uuid(),
	clinicId: z.string().uuid().nullable(),
	botConfigId: z.string().min(1).max(160),
	mode: denteTelegramBotModeSchema,
	botUsername: z.string().nullable(),
	tokenConfigured: z.boolean(),
	webhookSecretConfigured: z.boolean(),
	webhookReady: z.boolean(),
	clinicOwnedBotReady: z.boolean(),
	warnings: z.array(z.string()),
	nextActions: z.array(z.string()),
	processedUpdateCount: z.number().int().nonnegative(),
	pendingLinkCodeCount: z.number().int().nonnegative(),
	activeChatLinkCount: z.number().int().nonnegative(),
	recentEvents: z.array(denteTelegramWebhookEventSchema),
}).strict();

export type DenteTelegramBotStatus = {
	organizationId: string;
	botConfigId: string;
	warnings: string[];
	mode: "disabled" | "shared_dente_bot" | "clinic_owned_bot";
	botUsername: string | null;
	settings: {
		organizationId: string;
		version: 1;
		mode: "disabled" | "shared_dente_bot" | "clinic_owned_bot";
		botUsername: string | null;
		ownBotUsername: string | null;
		webhookBaseUrl: string | null;
		patientPortalBaseUrl: string | null;
		welcomeImageUrl: string | null;
		visualCardUrls: DenteTelegramVisualCardUrls;
		clinicReviewUrl: string | null;
		clinicMapsUrl: string | null;
		enabledFeatures: ("appointment_reminders" | "appointment_confirmation" | "patient_linking" | "pre_visit_intake" | "document_ready_notice"
			| "tax_document_request" | "payment_reminders" | "post_visit_instructions" | "recalls" | "review_requests" | "staff_daily_digest"
			| "staff_task_alerts" | "callback_requests" | "voice_note_intake" | "secure_portal_links")[];
		patientLinkTokenTtlMinutes: number;
		appointmentReminderLeadTimesHours: number[];
		reviewRequestDelayHours: number;
		postVisitCheckupDelayHoursByTopic: DenteTelegramPostVisitCheckupDelayHoursByTopic;
		allowVoiceIntake: boolean;
		staffEscalationChannel: string | null;
		privacyMode: "no_phi_by_default" | "limited_admin_only" | "consented_phi_templates";
		updatedAt: string;
	};
	clinicId: string | null;
	tokenConfigured: boolean;
	webhookSecretConfigured: boolean;
	webhookReady: boolean;
	clinicOwnedBotReady: boolean;
	nextActions: string[];
	processedUpdateCount: number;
	pendingLinkCodeCount: number;
	activeChatLinkCount: number;
	recentEvents: {
		id: string;
		organizationId: string;
		updateId: number;
		botConfigId: string;
		chatFingerprint: string | null;
		command: string | null;
		updateKind: "command" | "message" | "callback_query" | "voice" | "photo" | "document" | "unsupported";
		status: "processing" | "processed" | "duplicate" | "ignored" | "rejected";
		action: string;
		warnings: string[];
		createdAt: string;
	}[];
};
export type DenteTelegramBotStatusInput = {
	organizationId: string;
	botConfigId: string;
	warnings: string[];
	mode: "disabled" | "shared_dente_bot" | "clinic_owned_bot";
	botUsername: string | null;
	settings: {
		organizationId: string;
		mode: "disabled" | "shared_dente_bot" | "clinic_owned_bot";
		botUsername: string | null;
		ownBotUsername: string | null;
		webhookBaseUrl: string | null;
		patientPortalBaseUrl: string | null;
		welcomeImageUrl: string | null;
		clinicReviewUrl: string | null;
		clinicMapsUrl: string | null;
		enabledFeatures: ("appointment_reminders" | "appointment_confirmation" | "patient_linking" | "pre_visit_intake" | "document_ready_notice"
			| "tax_document_request" | "payment_reminders" | "post_visit_instructions" | "recalls" | "review_requests" | "staff_daily_digest"
			| "staff_task_alerts" | "callback_requests" | "voice_note_intake" | "secure_portal_links")[];
		patientLinkTokenTtlMinutes: number;
		allowVoiceIntake: boolean;
		staffEscalationChannel: string | null;
		privacyMode: "no_phi_by_default" | "limited_admin_only" | "consented_phi_templates";
		updatedAt: string;
		version?: 1 | undefined;
		visualCardUrls?: DenteTelegramVisualCardUrlsInput;
		appointmentReminderLeadTimesHours?: number[] | undefined;
		reviewRequestDelayHours?: number | undefined;
		postVisitCheckupDelayHoursByTopic?: DenteTelegramPostVisitCheckupDelayHoursByTopicInput;
	};
	clinicId: string | null;
	tokenConfigured: boolean;
	webhookSecretConfigured: boolean;
	webhookReady: boolean;
	clinicOwnedBotReady: boolean;
	nextActions: string[];
	processedUpdateCount: number;
	pendingLinkCodeCount: number;
	activeChatLinkCount: number;
	recentEvents: {
		id: string;
		organizationId: string;
		updateId: number;
		botConfigId: string;
		chatFingerprint: string | null;
		command: string | null;
		updateKind: "command" | "message" | "callback_query" | "voice" | "photo" | "document" | "unsupported";
		status: "processing" | "processed" | "duplicate" | "ignored" | "rejected";
		action: string;
		warnings: string[];
		createdAt: string;
	}[];
};

export const denteTelegramWebhookResponseSchema: z.ZodType<DenteTelegramWebhookResponse, z.ZodTypeDef, DenteTelegramWebhookResponseInput> = z.object({
	ok: z.boolean(),
	duplicate: z.boolean(),
	action: z.string(),
	suggestedReply: z.string().nullable(),
	suggestedReplyMarkup: z.record(z.unknown()).nullable().default(null),
	suggestedPhotoUrl: z.string().url().nullable().default(null),
	warnings: z.array(z.string()),
	event: denteTelegramWebhookEventSchema.nullable(),
}).strict();

export type DenteTelegramWebhookResponse = {
	duplicate: boolean;
	action: string;
	warnings: string[];
	ok: boolean;
	suggestedReply: string | null;
	suggestedReplyMarkup: Record<string, unknown> | null;
	suggestedPhotoUrl: string | null;
	event: {
		id: string;
		organizationId: string;
		updateId: number;
		botConfigId: string;
		chatFingerprint: string | null;
		command: string | null;
		updateKind: "command" | "message" | "callback_query" | "voice" | "photo" | "document" | "unsupported";
		status: "processing" | "processed" | "duplicate" | "ignored" | "rejected";
		action: string;
		warnings: string[];
		createdAt: string;
	} | null;
};
export type DenteTelegramWebhookResponseInput = {
	duplicate: boolean;
	action: string;
	warnings: string[];
	ok: boolean;
	suggestedReply: string | null;
	event: {
		id: string;
		organizationId: string;
		updateId: number;
		botConfigId: string;
		chatFingerprint: string | null;
		command: string | null;
		updateKind: "command" | "message" | "callback_query" | "voice" | "photo" | "document" | "unsupported";
		status: "processing" | "processed" | "duplicate" | "ignored" | "rejected";
		action: string;
		warnings: string[];
		createdAt: string;
	} | null;
	suggestedReplyMarkup?: Record<string, unknown> | null | undefined;
	suggestedPhotoUrl?: string | null | undefined;
};

export const communicationSummarySchema: z.ZodType<CommunicationSummary> = z.object({
	openTasks: z.number().int().nonnegative(),
	urgentTasks: z.number().int().nonnegative(),
	dueToday: z.number().int().nonnegative(),
	overdue: z.number().int().nonnegative(),
	completedToday: z.number().int().nonnegative(),
	appointmentConfirmations: z.number().int().nonnegative(),
	paymentReminders: z.number().int().nonnegative(),
	postVisitInstructions: z.number().int().nonnegative(),
}).strict();

export type CommunicationSummary = {
	openTasks: number;
	urgentTasks: number;
	dueToday: number;
	overdue: number;
	completedToday: number;
	appointmentConfirmations: number;
	paymentReminders: number;
	postVisitInstructions: number;
};

export const recommendedActionPrioritySchema = z.enum([
	"routine",
	"important",
	"urgent",
]);

export type RecommendedActionPriority = z.infer<
	typeof recommendedActionPrioritySchema
>;

export const recommendedActionSchema: z.ZodType<RecommendedAction> = z.object({
	id: z.string(),
	role: staffRoleSchema,
	priority: recommendedActionPrioritySchema,
	section: workspaceSectionSchema,
	patientId: z.string().uuid().nullable(),
	title: z.string(),
	detail: z.string(),
	metricLabel: z.string(),
	actionLabel: z.string(),
	source: z.string(),
}).strict();

export type RecommendedAction = {
	id: string;
	role: "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator" | "registrar" | "doctor"
		| "senior_nurse" | "assistant" | "curator" | "call_center_operator" | "marketer" | "dental_technician";
	priority: "routine" | "important" | "urgent";
	section: "shift" | "settings" | "schedule" | "patients" | "imaging" | "visit" | "documents" | "finance" | "communications";
	patientId: string | null;
	title: string;
	detail: string;
	metricLabel: string;
	actionLabel: string;
	source: string;
};

export const appointmentReadinessStateSchema = z.enum([
	"ready",
	"needs_attention",
	"blocked",
]);

export type AppointmentReadinessState = z.infer<
	typeof appointmentReadinessStateSchema
>;

export const appointmentReadinessCheckSchema: z.ZodType<AppointmentReadinessCheck> = z.object({
	key: z.string(),
	title: z.string(),
	ready: z.boolean(),
	detail: z.string(),
}).strict();

export type AppointmentReadinessCheck = { title: string; detail: string; key: string; ready: boolean; };

export const appointmentReadinessSchema: z.ZodType<AppointmentReadiness, z.ZodTypeDef, AppointmentReadinessInput> = z.object({
	appointmentId: z.string().uuid(),
	patientId: z.string().uuid().nullable(),
	state: appointmentReadinessStateSchema,
	score: z.number().int().min(0).max(100),
	ownerRole: staffRoleSchema,
	nextAction: z.string(),
	blockers: z.array(z.string()),
	warnings: z.array(z.string()).default([]),
	checks: z.array(appointmentReadinessCheckSchema),
}).strict();

export type AppointmentReadiness = {
	warnings: string[];
	patientId: string | null;
	appointmentId: string;
	state: "ready" | "needs_attention" | "blocked";
	score: number;
	ownerRole: "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator" | "registrar" | "doctor"
		| "senior_nurse" | "assistant" | "curator" | "call_center_operator" | "marketer" | "dental_technician";
	nextAction: string;
	blockers: string[];
	checks: {
		title: string;
		detail: string;
		key: string;
		ready: boolean;
	}[];
};
export type AppointmentReadinessInput = {
	patientId: string | null;
	appointmentId: string;
	state: "ready" | "needs_attention" | "blocked";
	score: number;
	ownerRole: "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator" | "registrar" | "doctor"
		| "senior_nurse" | "assistant" | "curator" | "call_center_operator" | "marketer" | "dental_technician";
	nextAction: string;
	blockers: string[];
	checks: {
		title: string;
		detail: string;
		key: string;
		ready: boolean;
	}[];
	warnings?: string[] | undefined;
};

export const scheduleSuggestionSchema: z.ZodType<ScheduleSuggestion> = z.object({
	id: z.string(),
	priority: recommendedActionPrioritySchema,
	ownerRole: staffRoleSchema,
	appointmentId: z.string().uuid().nullable(),
	section: workspaceSectionSchema,
	title: z.string(),
	detail: z.string(),
	actionLabel: z.string(),
	reason: z.string(),
}).strict();

export type ScheduleSuggestion = {
	id: string;
	priority: "routine" | "important" | "urgent";
	section: "shift" | "settings" | "schedule" | "patients" | "imaging" | "visit" | "documents" | "finance" | "communications";
	title: string;
	detail: string;
	actionLabel: string;
	appointmentId: string | null;
	ownerRole: "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator" | "registrar" | "doctor"
		| "senior_nurse" | "assistant" | "curator" | "call_center_operator" | "marketer" | "dental_technician";
	reason: string;
};

export const visitCloseChecklistItemSchema: z.ZodType<VisitCloseChecklistItem> = z.object({
	id: z.string(),
	visitId: z.string().uuid(),
	title: z.string(),
	detail: z.string(),
	ready: z.boolean(),
	blocking: z.boolean(),
	ownerRole: staffRoleSchema,
	section: workspaceSectionSchema,
	actionLabel: z.string(),
}).strict();

export type VisitCloseChecklistItem = {
	id: string;
	section: "shift" | "settings" | "schedule" | "patients" | "imaging" | "visit" | "documents" | "finance" | "communications";
	title: string;
	detail: string;
	actionLabel: string;
	ready: boolean;
	ownerRole: "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator" | "registrar" | "doctor"
		| "senior_nurse" | "assistant" | "curator" | "call_center_operator" | "marketer" | "dental_technician";
	visitId: string;
	blocking: boolean;
};

export const visitCloseChecklistSchema: z.ZodType<VisitCloseChecklist> = z.object({
	visitId: z.string().uuid(),
	readyToSign: z.boolean(),
	score: z.number().int().min(0).max(100),
	nextAction: z.string(),
	blockingItems: z.number().int().nonnegative(),
	items: z.array(visitCloseChecklistItemSchema),
}).strict();

export type VisitCloseChecklist = {
	score: number;
	nextAction: string;
	visitId: string;
	readyToSign: boolean;
	blockingItems: number;
	items: {
		id: string;
		section: "shift" | "settings" | "schedule" | "patients" | "imaging" | "visit" | "documents" | "finance" | "communications";
		title: string;
		detail: string;
		actionLabel: string;
		ready: boolean;
		ownerRole: "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator" | "registrar" | "doctor"
			| "senior_nurse" | "assistant" | "curator" | "call_center_operator" | "marketer" | "dental_technician";
		visitId: string;
		blocking: boolean;
	}[];
};

export const hygieneIndicesSchema: z.ZodType<HygieneIndices> = z
	.object({
		ohi_s: z.number(),
		debris: z.number().optional(),
		calculus: z.number().optional(),
		date: z.string().optional(),
		rating: z.string().max(64).optional(),
		protocolId: z.string().max(64).optional(),
		carePlanId: z.string().max(64).optional(),
		plaqueIndexSilnessLoe: z.number().optional(),
		approximalPlaqueIndexApi: z.number().optional(),
		bleedingOnProbingPercent: z.number().optional(),
		idempotencyKey: z.string().optional(),
	})
	.strict();

export type HygieneIndices = {
	ohi_s: number;
	date?: string | undefined;
	debris?: number | undefined;
	calculus?: number | undefined;
	rating?: string | undefined;
	protocolId?: string | undefined;
	carePlanId?: string | undefined;
	plaqueIndexSilnessLoe?: number | undefined;
	approximalPlaqueIndexApi?: number | undefined;
	bleedingOnProbingPercent?: number | undefined;
	idempotencyKey?: string | undefined;
};

export const visitSchema: z.ZodType<Visit, z.ZodTypeDef, VisitInput> = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	patientId: z.string().uuid(),
	appointmentId: z.string().uuid().nullable(),
	status: visitStatusSchema,
	revision: z.number().int().nonnegative().default(1),
	complaint: z.string().nullable(),
	anamnesis: z.string().nullable(),
	objectiveStatus: z.string().nullable(),
	diagnosis: z.string().nullable(),
	treatmentPlan: z.string().nullable(),
	doctorSummary: z.string().nullable(),
	hygieneIndices: hygieneIndicesSchema.nullable().optional(),
	createdAt: z.string(),
	updatedAt: z.string(),
}).strict();

export type Visit = {
	id: string;
	organizationId: string;
	status: "draft" | "signed" | "voided";
	createdAt: string;
	updatedAt: string;
	patientId: string;
	appointmentId: string | null;
	revision: number;
	complaint: string | null;
	anamnesis: string | null;
	objectiveStatus: string | null;
	diagnosis: string | null;
	treatmentPlan: string | null;
	doctorSummary: string | null;
	hygieneIndices?: {
		ohi_s: number;
		date?: string | undefined;
		debris?: number | undefined;
		calculus?: number | undefined;
		rating?: string | undefined;
		protocolId?: string | undefined;
		carePlanId?: string | undefined;
		plaqueIndexSilnessLoe?: number | undefined;
		approximalPlaqueIndexApi?: number | undefined;
		bleedingOnProbingPercent?: number | undefined;
		idempotencyKey?: string | undefined;
	} | null | undefined;
};
export type VisitInput = {
	id: string;
	organizationId: string;
	status: "draft" | "signed" | "voided";
	createdAt: string;
	updatedAt: string;
	patientId: string;
	appointmentId: string | null;
	complaint: string | null;
	anamnesis: string | null;
	objectiveStatus: string | null;
	diagnosis: string | null;
	treatmentPlan: string | null;
	doctorSummary: string | null;
	revision?: number | undefined;
	hygieneIndices?: {
		ohi_s: number;
		date?: string | undefined;
		debris?: number | undefined;
		calculus?: number | undefined;
		rating?: string | undefined;
		protocolId?: string | undefined;
		carePlanId?: string | undefined;
		plaqueIndexSilnessLoe?: number | undefined;
		approximalPlaqueIndexApi?: number | undefined;
		bleedingOnProbingPercent?: number | undefined;
		idempotencyKey?: string | undefined;
	} | null | undefined;
};

export const patientIntakePregnancyStatusSchema = z.enum([
	"not_applicable",
	"denied",
	"possible",
	"confirmed",
	"lactation",
	"unknown",
]);

export type PatientIntakePregnancyStatus = z.infer<
	typeof patientIntakePregnancyStatusSchema
>;

export const patientIntakeQuestionnairePayloadSchema: z.ZodType<PatientIntakeQuestionnairePayload> = z.object({
	chiefComplaint: z.string().trim().min(1).max(500),
	allergyStatus: z.string().trim().min(1).max(500),
	currentMedications: z.string().trim().min(1).max(500),
	chronicConditions: z.string().trim().min(1).max(700),
	pregnancyStatus: patientIntakePregnancyStatusSchema,
	anticoagulants: z.string().trim().min(1).max(400),
	infectiousRiskNotes: z.string().trim().min(1).max(500),
	cardioEndocrineNotes: z.string().trim().min(1).max(500),
	emergencyContact: z.string().trim().max(240).nullable().optional(),
	additionalNotes: z.string().trim().max(800).nullable().optional(),
	accuracyConfirmed: z.literal(true),
}).strict();

export type PatientIntakeQuestionnairePayload = {
	chiefComplaint: string;
	allergyStatus: string;
	currentMedications: string;
	chronicConditions: string;
	pregnancyStatus: "unknown" | "not_applicable" | "denied" | "possible" | "confirmed" | "lactation";
	anticoagulants: string;
	infectiousRiskNotes: string;
	cardioEndocrineNotes: string;
	accuracyConfirmed: true;
	emergencyContact?: string | null | undefined;
	additionalNotes?: string | null | undefined;
};

export const paidMedicalServicesContractPayloadSchema: z.ZodType<PaidMedicalServicesContractPayload, z.ZodTypeDef, PaidMedicalServicesContractPayloadInput> = z.object({
	contractNumber: z.string().trim().min(1).max(120),
	contractDate: documentDateLikeStringSchema,
	serviceStart: documentDateLikeStringSchema,
	serviceEndOrCondition: z.string().trim().min(1).max(240),
	customerFullName: z.string().trim().min(1).max(240),
	representativeFullName: z.string().trim().max(240).nullable().optional(),
	plannedCareReason: z.string().trim().min(1).max(700),
	serviceScopeSummary: z.string().trim().min(1).max(1400),
	/*
	 * Ориентировочная сумма договора берётся из плана лечения, а план теперь с
	 * копейками. Договор — документ, который пациент подписывает: сумма в нём
	 * обязана совпадать со сметой до копейки, иначе это два разных обязательства.
	 */
	estimatedTotalRub: nonNegativeMoneyRubSchema,
	paymentTerms: z.string().trim().min(1).max(800),
	priceChangeRules: z.string().trim().min(1).max(800),
	freeCareAvailabilityNotice: z.string().trim().min(1).max(800),
	medicalRecommendationWarning: z.string().trim().min(1).max(800),
	refusalAndRefundTerms: z.string().trim().min(1).max(800),
	warrantyAndClaimsTerms: z.string().trim().min(1).max(800),
	doctorFullName: z.string().trim().max(240).default(""),
	signedAt: documentDateLikeStringSchema,
	patientReceivedClinicInfo: z.literal(true),
	patientReceivedPriceAndServiceList: z.literal(true),
	patientUnderstandsPaidBasis: z.literal(true),
	changesRequireWrittenAgreement: z.literal(true),
}).strict();

export type PaidMedicalServicesContractPayload = {
	contractNumber: string;
	contractDate: string;
	serviceStart: string;
	serviceEndOrCondition: string;
	customerFullName: string;
	plannedCareReason: string;
	serviceScopeSummary: string;
	estimatedTotalRub: number;
	paymentTerms: string;
	priceChangeRules: string;
	freeCareAvailabilityNotice: string;
	medicalRecommendationWarning: string;
	refusalAndRefundTerms: string;
	warrantyAndClaimsTerms: string;
	doctorFullName: string;
	signedAt: string;
	patientReceivedClinicInfo: true;
	patientReceivedPriceAndServiceList: true;
	patientUnderstandsPaidBasis: true;
	changesRequireWrittenAgreement: true;
	representativeFullName?: string | null | undefined;
};
export type PaidMedicalServicesContractPayloadInput = {
	contractNumber: string;
	contractDate: string;
	serviceStart: string;
	serviceEndOrCondition: string;
	customerFullName: string;
	plannedCareReason: string;
	serviceScopeSummary: string;
	estimatedTotalRub: number;
	paymentTerms: string;
	priceChangeRules: string;
	freeCareAvailabilityNotice: string;
	medicalRecommendationWarning: string;
	refusalAndRefundTerms: string;
	warrantyAndClaimsTerms: string;
	signedAt: string;
	patientReceivedClinicInfo: true;
	patientReceivedPriceAndServiceList: true;
	patientUnderstandsPaidBasis: true;
	changesRequireWrittenAgreement: true;
	representativeFullName?: string | null | undefined;
	doctorFullName?: string | undefined;
};

export const completedWorksActPayloadSchema: z.ZodType<CompletedWorksActPayload> = z.object({
	actNumber: z.string().trim().min(1).max(120),
	actDate: documentDateLikeStringSchema,
	contractNumber: z.string().trim().min(1).max(120),
	linkedContractDocumentId: z.string().uuid(),
	servicePeriodStart: documentDateLikeStringSchema,
	servicePeriodEnd: documentDateLikeStringSchema,
	doctorFullName: z.string().trim().min(1).max(240),
	acceptedServicesSummary: z.string().trim().min(1).max(1200),
	/*
	 * Акт выполненных работ. paidRub сверяется с фактически оплаченным ТОЧНЫМ
	 * равенством (apps/api/src/documents/guards.ts, paidFactsTotalMismatchReason),
	 * а фактическая оплата с копейками существует уже сейчас: paymentSchema
	 * .amountRub принимает 1500,50. С int акт по такому платежу было невозможно
	 * ни создать, ни подписать — контракт отвергал единственно верную сумму.
	 */
	totalByActRub: nonNegativeMoneyRubSchema,
	paidRub: nonNegativeMoneyRubSchema,
	fiscalReceiptNumbers: z
		.array(z.string().trim().min(1).max(120))
		.min(1)
		.max(20),
	patientClaimsText: z.string().trim().max(1000).nullable().optional(),
	linkedToSignedContract: z.literal(true),
	finalServiceScopeConfirmed: z.literal(true),
	fiscalReceiptsVerified: z.literal(true),
	patientAcceptedWorks: z.literal(true),
}).strict();

export type CompletedWorksActPayload = {
	contractNumber: string;
	doctorFullName: string;
	actNumber: string;
	actDate: string;
	linkedContractDocumentId: string;
	servicePeriodStart: string;
	servicePeriodEnd: string;
	acceptedServicesSummary: string;
	totalByActRub: number;
	paidRub: number;
	fiscalReceiptNumbers: string[];
	linkedToSignedContract: true;
	finalServiceScopeConfirmed: true;
	fiscalReceiptsVerified: true;
	patientAcceptedWorks: true;
	patientClaimsText?: string | null | undefined;
};

export const treatmentCostEstimatePayloadSchema = z.object({
	estimateNumber: z.string().trim().min(1).max(120),
	estimateDate: documentDateLikeStringSchema,
	patientOrPayerFullName: z.string().trim().min(1).max(240),
	treatmentBasis: z.string().trim().min(1).max(700),
	/*
	 * Строки сметы. Сервер уже считает и сверяет их с точностью до копейки:
	 * expectedFinancialLineTotal и financialLinesTotal в
	 * apps/api/src/documents/guards.ts округляют до двух знаков. То есть проверка
	 * ждала копейки, а контракт их не пропускал — смету по цене 1500,50 нельзя
	 * было составить вообще.
	 */
	serviceLines: z
		.array(
			z
				.object({
					serviceName: z.string().trim().min(1).max(300),
					toothOrArea: z.string().trim().max(160).nullable().optional(),
					quantity: z.number().int().positive().max(999),
					unitPriceRub: nonNegativeMoneyRubSchema,
					discountRub: nonNegativeMoneyRubSchema,
					totalRub: nonNegativeMoneyRubSchema,
				})
				.strict(),
		)
		.min(1)
		.max(80),
	totalAmountRub: positiveMoneyRubSchema,
	estimateValidUntil: documentDateLikeStringSchema,
	priceChangeRules: z.string().trim().min(1).max(900),
	excludedItems: z.array(z.string().trim().min(1).max(260)).min(1).max(20),
	paymentMilestoneNotes: z.string().trim().min(1).max(900),
	responsibleDoctorFullName: z.string().trim().min(1).max(240),
	responsibleAdminFullName: z.string().trim().max(240).nullable().optional(),
	signedAt: documentDateLikeStringSchema,
	patientUnderstandsPreliminaryEstimate: z.literal(true),
	serviceScopeMatchesTreatmentPlan: z.literal(true),
	estimateDoesNotReplaceContractOrFiscalReceipt: z.literal(true),
	changesRequireUpdatedEstimate: z.literal(true),
}).strict();

export type TreatmentCostEstimatePayload = {
	priceChangeRules: string;
	signedAt: string;
	estimateNumber: string;
	estimateDate: string;
	patientOrPayerFullName: string;
	treatmentBasis: string;
	serviceLines: {
		serviceName: string;
		quantity: number;
		unitPriceRub: number;
		discountRub: number;
		totalRub: number;
		toothOrArea?: string | null | undefined;
	}[];
	totalAmountRub: number;
	estimateValidUntil: string;
	excludedItems: string[];
	paymentMilestoneNotes: string;
	responsibleDoctorFullName: string;
	patientUnderstandsPreliminaryEstimate: true;
	serviceScopeMatchesTreatmentPlan: true;
	estimateDoesNotReplaceContractOrFiscalReceipt: true;
	changesRequireUpdatedEstimate: true;
	responsibleAdminFullName?: string | null | undefined;
};

export const paymentInvoicePayloadSchema: z.ZodType<PaymentInvoicePayload> = z.object({
	invoiceNumber: z.string().trim().min(1).max(120),
	invoiceDate: documentDateLikeStringSchema,
	payerFullName: z.string().trim().min(1).max(240),
	payerPhone: z.string().trim().max(80).nullable().optional(),
	payerEmail: z.string().trim().max(240).nullable().optional(),
	paymentPurpose: z.string().trim().min(1).max(500),
	/* Строки счёта проверяются тем же кодом, что и строки сметы, — с копейками. */
	serviceLines: z
		.array(
			z
				.object({
					serviceName: z.string().trim().min(1).max(300),
					toothOrArea: z.string().trim().max(160).nullable().optional(),
					quantity: z.number().int().positive().max(999),
					unitPriceRub: nonNegativeMoneyRubSchema,
					discountRub: nonNegativeMoneyRubSchema,
					totalRub: nonNegativeMoneyRubSchema,
				})
				.strict(),
		)
		.min(1)
		.max(60),
	totalAmountRub: positiveMoneyRubSchema,
	dueDate: documentDateLikeStringSchema,
	paymentTerms: z.string().trim().min(1).max(700),
	clinicBankDetails: z.string().trim().min(1).max(1200),
	cashlessPaymentAllowed: z.boolean(),
	cashDeskPaymentAllowed: z.boolean(),
	qrPaymentPayload: z.string().trim().max(1000).nullable().optional(),
	clinicRequisitesVerified: z.literal(true),
	serviceScopeConfirmed: z.literal(true),
	payerInformedInvoiceIsNotFiscalReceipt: z.literal(true),
}).strict();

export type PaymentInvoicePayload = {
	paymentTerms: string;
	serviceLines: {
		serviceName: string;
		quantity: number;
		unitPriceRub: number;
		discountRub: number;
		totalRub: number;
		toothOrArea?: string | null | undefined;
	}[];
	totalAmountRub: number;
	invoiceNumber: string;
	invoiceDate: string;
	payerFullName: string;
	paymentPurpose: string;
	dueDate: string;
	clinicBankDetails: string;
	cashlessPaymentAllowed: boolean;
	cashDeskPaymentAllowed: boolean;
	clinicRequisitesVerified: true;
	serviceScopeConfirmed: true;
	payerInformedInvoiceIsNotFiscalReceipt: true;
	payerPhone?: string | null | undefined;
	payerEmail?: string | null | undefined;
	qrPaymentPayload?: string | null | undefined;
};

export const paymentReceiptPayloadSchema: z.ZodType<PaymentReceiptPayload, z.ZodTypeDef, PaymentReceiptPayloadInput> = z
	.object({
		receiptNumber: z.string().trim().min(1).max(120),
		receiptDate: documentDateLikeStringSchema,
		selectedPaymentIds: z.array(z.string().uuid()).min(1).max(20),
		/*
		 * Квитанция об оплате — сумма ВЫБРАННЫХ платежей, ничего больше.
		 *
		 * Это была самая жёсткая точка обрыва: платёж на 1500,50 создать можно, а
		 * квитанцию на него — нет. Сервер требует точного совпадения с суммой
		 * платежей (guards.ts, paidFactsTotalMismatchReason), а контракт отвергал
		 * единственное значение, которое этому требованию удовлетворяло. Пациент
		 * оставался без документа об оплате.
		 */
		totalPaidRub: positiveMoneyRubSchema,
		payerFullName: z.string().trim().min(1).max(240),
		taxSupportRequested: z.boolean().default(false),
		payerBirthDate: documentDateLikeStringSchema.nullable().optional(),
		payerInn: z
			.string()
			.trim()
			.regex(/^$|^\d{10}$|^\d{12}$/)
			.nullable()
			.optional(),
		payerIdentityDocument: z.string().trim().max(240).nullable().optional(),
		payerRelationship: z.string().trim().max(160).nullable().optional(),
		paymentPurpose: z.string().trim().min(1).max(500),
		fiscalReceiptNumbers: z
			.array(z.string().trim().min(1).max(120))
			.min(1)
			.max(20),
		issuedByFullName: z.string().trim().min(1).max(240),
		paymentAndFiscalDataVerified: z.literal(true),
		payerIdentityVerified: z.literal(true),
		receiptDoesNotReplaceFiscalReceipt: z.literal(true),
	})
	.strict()
	.superRefine((value, context) => {
		if (
			new Set(value.selectedPaymentIds).size !== value.selectedPaymentIds.length
		) {
			context.addIssue({
				code: "custom",
				path: ["selectedPaymentIds"],
				message: "Выбранные платежи не должны повторяться.",
			});
		}
		const normalizedReceipts = value.fiscalReceiptNumbers.map((item) =>
			item.trim().replace(/\s+/g, " ").toLocaleUpperCase("ru-RU"),
		);
		if (new Set(normalizedReceipts).size !== normalizedReceipts.length) {
			context.addIssue({
				code: "custom",
				path: ["fiscalReceiptNumbers"],
				message: "Номера фискальных чеков не должны повторяться.",
			});
		}
		if (value.taxSupportRequested) {
			const payerInnDigits = value.payerInn?.replace(/\D+/g, "") ?? "";
			const hasIdentityDocument = Boolean(value.payerIdentityDocument?.trim());
			if (!value.payerBirthDate?.trim()) {
				context.addIssue({
					code: "custom",
					path: ["payerBirthDate"],
					message: "Для налоговой квитанции укажите дату рождения плательщика.",
				});
			}
			if (!value.payerRelationship?.trim()) {
				context.addIssue({
					code: "custom",
					path: ["payerRelationship"],
					message:
						"Для налоговой квитанции укажите связь плательщика с пациентом.",
				});
			}
			if (payerInnDigits.length !== 12 && !hasIdentityDocument) {
				context.addIssue({
					code: "custom",
					path: ["payerInn"],
					message:
						"Для налоговой квитанции укажите 12-значный ИНН плательщика или документ удостоверения личности.",
				});
			}
		}
	});

export type PaymentReceiptPayload = {
	fiscalReceiptNumbers: string[];
	payerFullName: string;
	paymentPurpose: string;
	receiptNumber: string;
	receiptDate: string;
	selectedPaymentIds: string[];
	totalPaidRub: number;
	taxSupportRequested: boolean;
	issuedByFullName: string;
	paymentAndFiscalDataVerified: true;
	payerIdentityVerified: true;
	receiptDoesNotReplaceFiscalReceipt: true;
	payerBirthDate?: string | null | undefined;
	payerInn?: string | null | undefined;
	payerIdentityDocument?: string | null | undefined;
	payerRelationship?: string | null | undefined;
};
export type PaymentReceiptPayloadInput = {
	fiscalReceiptNumbers: string[];
	payerFullName: string;
	paymentPurpose: string;
	receiptNumber: string;
	receiptDate: string;
	selectedPaymentIds: string[];
	totalPaidRub: number;
	issuedByFullName: string;
	paymentAndFiscalDataVerified: true;
	payerIdentityVerified: true;
	receiptDoesNotReplaceFiscalReceipt: true;
	taxSupportRequested?: boolean | undefined;
	payerBirthDate?: string | null | undefined;
	payerInn?: string | null | undefined;
	payerIdentityDocument?: string | null | undefined;
	payerRelationship?: string | null | undefined;
};

export const installmentPaymentStatusSchema = z.enum([
	"planned",
	"paid",
	"overdue",
	"rescheduled",
	"cancelled",
]);

export type InstallmentPaymentStatus = z.infer<
	typeof installmentPaymentStatusSchema
>;
