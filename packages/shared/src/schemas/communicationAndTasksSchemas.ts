import { z } from "zod";
import {
	communicationChannelSchema,
	communicationDirectionSchema,
	communicationIntentSchema,
	communicationPrioritySchema,
	communicationStatusSchema,
	communicationTaskOutcomeSchema,
	communicationTaskWorkflowCodeSchema,
	staffRoleSchema,
} from "./aiAndEgiszSchemas.js";

export const communicationTaskSchema: z.ZodType<CommunicationTask, z.ZodTypeDef, CommunicationTaskInput> = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	patientId: z.string().uuid(),
	appointmentId: z.string().uuid().nullable(),
	visitId: z.string().uuid().nullable(),
	documentId: z.string().uuid().nullable(),
	assignedRole: staffRoleSchema,
	channel: communicationChannelSchema,
	intent: communicationIntentSchema,
	status: communicationStatusSchema,
	priority: communicationPrioritySchema,
	dueAt: z
		.union([z.string(), z.date()])
		.transform((v) => (v instanceof Date ? v.toISOString() : v)),
	title: z.string(),
	body: z.string(),
	workflowCode: communicationTaskWorkflowCodeSchema.nullable().optional(),
	lastOutcome: communicationTaskOutcomeSchema.nullable().optional(),
	lastEventAt: z
		.union([z.string(), z.date()])
		.nullable()
		.optional()
		.transform((v) => (v instanceof Date ? v.toISOString() : v ?? null)),
	createdAt: z
		.union([z.string(), z.date()])
		.transform((v) => (v instanceof Date ? v.toISOString() : v)),
}).strict();

export type CommunicationTask = {
	id: string;
	organizationId: string;
	patientId: string;
	appointmentId: string | null;
	visitId: string | null;
	documentId: string | null;
	assignedRole: "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator" | "registrar" | "doctor"
		| "senior_nurse" | "assistant" | "curator" | "call_center_operator" | "marketer" | "dental_technician";
	channel: "phone" | "sms" | "whatsapp" | "telegram" | "email" | "in_person" | "vk" | "max";
	intent: "appointment_confirmation" | "payment_reminder" | "post_visit_instruction" | "recall" | "document_ready" | "imaging_review" | "general" | "lead_capture" | "callback_requested" | "transactional_reply";
	status: "queued" | "scheduled" | "needs_call" | "sent" | "delivered" | "completed" | "failed" | "skipped";
	priority: "low" | "normal" | "high" | "urgent";
	dueAt: string;
	title: string;
	body: string;
	lastEventAt: string | null;
	createdAt: string;
	workflowCode?: "telegram_tax_document_request" | "telegram_billing_document_request" | "telegram_medical_document_request"
		| "telegram_patient_forms_request" | "telegram_care_extraction_request" | "telegram_care_implant_request"
		| "telegram_care_filling_request" | "telegram_care_endo_request" | "telegram_care_surgery_request" | "telegram_care_anesthesia_request"
		| "telegram_care_hygiene_request" | "telegram_care_prosthetics_request" | "telegram_care_orthodontics_request"
		| "telegram_care_periodontology_request" | "telegram_appointment_reschedule_request" | "telegram_appointment_call_request"
		| "telegram_contact_request" | null | undefined;
	lastOutcome?: "callback_requested" | "no_answer" | "reschedule_requested" | "promised_payment" | "document_pickup" | null | undefined;
};
export type CommunicationTaskInput = {
	id: string;
	organizationId: string;
	patientId: string;
	appointmentId: string | null;
	visitId: string | null;
	documentId: string | null;
	assignedRole: "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator" | "registrar" | "doctor"
		| "senior_nurse" | "assistant" | "curator" | "call_center_operator" | "marketer" | "dental_technician";
	channel: "phone" | "sms" | "whatsapp" | "telegram" | "email" | "in_person" | "vk" | "max";
	intent: "appointment_confirmation" | "payment_reminder" | "post_visit_instruction" | "recall" | "document_ready" | "imaging_review" | "general" | "lead_capture" | "callback_requested" | "transactional_reply";
	status: "queued" | "scheduled" | "needs_call" | "sent" | "delivered" | "completed" | "failed" | "skipped";
	priority: "low" | "normal" | "high" | "urgent";
	dueAt: string | Date;
	title: string;
	body: string;
	createdAt: string | Date;
	workflowCode?: "telegram_tax_document_request" | "telegram_billing_document_request" | "telegram_medical_document_request"
		| "telegram_patient_forms_request" | "telegram_care_extraction_request" | "telegram_care_implant_request"
		| "telegram_care_filling_request" | "telegram_care_endo_request" | "telegram_care_surgery_request" | "telegram_care_anesthesia_request"
		| "telegram_care_hygiene_request" | "telegram_care_prosthetics_request" | "telegram_care_orthodontics_request"
		| "telegram_care_periodontology_request" | "telegram_appointment_reschedule_request" | "telegram_appointment_call_request"
		| "telegram_contact_request" | null | undefined;
	lastOutcome?: "callback_requested" | "no_answer" | "reschedule_requested" | "promised_payment" | "document_pickup" | null | undefined;
	lastEventAt?: string | Date | null | undefined;
};

export const communicationEventSchema: z.ZodType<CommunicationEvent> = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	taskId: z.string().uuid().nullable(),
	patientId: z.string().uuid(),
	actorUserId: z.string().uuid().nullable(),
	channel: communicationChannelSchema,
	direction: communicationDirectionSchema,
	status: communicationStatusSchema,
	message: z.string(),
	createdAt: z.string(),
}).strict();

export type CommunicationEvent = {
	id: string;
	organizationId: string;
	patientId: string;
	channel: "phone" | "sms" | "whatsapp" | "telegram" | "email" | "in_person" | "vk" | "max";
	status: "queued" | "scheduled" | "needs_call" | "sent" | "delivered" | "completed" | "failed" | "skipped";
	message: string;
	createdAt: string;
	taskId: string | null;
	actorUserId: string | null;
	direction: "inbound" | "outbound";
};

export const denteTelegramBotModeSchema = z.enum([
	"disabled",
	"shared_dente_bot",
	"clinic_owned_bot",
]);

export type DenteTelegramBotMode = z.infer<typeof denteTelegramBotModeSchema>;

export const denteTelegramPrivacyModeSchema = z.enum([
	"no_phi_by_default",
	"limited_admin_only",
	"consented_phi_templates",
]);

export type DenteTelegramPrivacyMode = z.infer<
	typeof denteTelegramPrivacyModeSchema
>;

export const denteTelegramFeatureSchema = z.enum([
	"appointment_reminders",
	"appointment_confirmation",
	"patient_linking",
	"pre_visit_intake",
	"document_ready_notice",
	"tax_document_request",
	"payment_reminders",
	"post_visit_instructions",
	"recalls",
	"review_requests",
	"staff_daily_digest",
	"staff_task_alerts",
	"callback_requests",
	"voice_note_intake",
	"secure_portal_links",
]);

export type DenteTelegramFeature = z.infer<typeof denteTelegramFeatureSchema>;

export const denteTelegramVisualCardKeySchema = z.enum([
	"mainMenu",
	"appointment",
	"documents",
	"tax",
	"billing",
	"care",
	"review",
	"staff",
]);

export type DenteTelegramVisualCardKey = z.infer<
	typeof denteTelegramVisualCardKeySchema
>;

export const denteTelegramVisualCardUrlsSchema: z.ZodType<DenteTelegramVisualCardUrls, z.ZodTypeDef, DenteTelegramVisualCardUrlsInput> = z
	.object({
		mainMenu: z.string().trim().max(500).nullable().default(null),
		appointment: z.string().trim().max(500).nullable().default(null),
		documents: z.string().trim().max(500).nullable().default(null),
		tax: z.string().trim().max(500).nullable().default(null),
		billing: z.string().trim().max(500).nullable().default(null),
		care: z.string().trim().max(500).nullable().default(null),
		review: z.string().trim().max(500).nullable().default(null),
		staff: z.string().trim().max(500).nullable().default(null),
	})
	.default({});

export type DenteTelegramVisualCardUrls = {
	mainMenu: string | null;
	appointment: string | null;
	documents: string | null;
	tax: string | null;
	billing: string | null;
	care: string | null;
	review: string | null;
	staff: string | null;
};
export type DenteTelegramVisualCardUrlsInput = {
	mainMenu?: string | null | undefined;
	appointment?: string | null | undefined;
	documents?: string | null | undefined;
	tax?: string | null | undefined;
	billing?: string | null | undefined;
	care?: string | null | undefined;
	review?: string | null | undefined;
	staff?: string | null | undefined;
} | undefined;

export const denteTelegramPostVisitCheckupDelayHoursByTopicSchema: z.ZodType<DenteTelegramPostVisitCheckupDelayHoursByTopic, z.ZodTypeDef, DenteTelegramPostVisitCheckupDelayHoursByTopicInput> = z
	.object({
		extraction: z.number().int().min(1).max(720).default(24),
		implantation: z.number().int().min(1).max(720).default(24),
		surgery_aftercare: z.number().int().min(1).max(720).default(24),
		fixation_aftercare: z.number().int().min(1).max(720).default(48),
		filling_restoration: z.number().int().min(1).max(720).default(48),
		endo: z.number().int().min(1).max(720).default(48),
		surgery: z.number().int().min(1).max(720).default(24),
		local_anesthesia: z.number().int().min(1).max(720).default(24),
		hygiene: z.number().int().min(1).max(720).default(72),
		prosthetics: z.number().int().min(1).max(720).default(48),
		orthodontics: z.number().int().min(1).max(720).default(72),
		periodontology: z.number().int().min(1).max(720).default(72),
		other: z.number().int().min(1).max(720).default(48),
	})
	.default({});

export type DenteTelegramPostVisitCheckupDelayHoursByTopic = {
	extraction: number;
	implantation: number;
	surgery_aftercare: number;
	fixation_aftercare: number;
	filling_restoration: number;
	endo: number;
	surgery: number;
	local_anesthesia: number;
	hygiene: number;
	prosthetics: number;
	orthodontics: number;
	periodontology: number;
	other: number;
};
export type DenteTelegramPostVisitCheckupDelayHoursByTopicInput = {
	extraction?: number | undefined;
	implantation?: number | undefined;
	surgery_aftercare?: number | undefined;
	fixation_aftercare?: number | undefined;
	filling_restoration?: number | undefined;
	endo?: number | undefined;
	surgery?: number | undefined;
	local_anesthesia?: number | undefined;
	hygiene?: number | undefined;
	prosthetics?: number | undefined;
	orthodontics?: number | undefined;
	periodontology?: number | undefined;
	other?: number | undefined;
} | undefined;

export type TelegramBotUsername = string;

export const telegramBotUsernameSchema: z.ZodType<TelegramBotUsername> = z
	.string()
	.trim()
	.max(33)
	.regex(
		/^@?[A-Za-z][A-Za-z0-9_]{1,28}[Bb][Oo][Tt]$/,
		"Имя Telegram-бота должно содержать 5-32 символа: буквы, цифры, подчёркивания и окончание bot",
	);

export const denteTelegramBotSettingsSchema = z.object({
	version: z.literal(1).default(1),
	organizationId: z.string().uuid(),
	mode: denteTelegramBotModeSchema,
	botUsername: telegramBotUsernameSchema.nullable(),
	ownBotUsername: telegramBotUsernameSchema.nullable(),
	webhookBaseUrl: z.string().trim().max(500).nullable(),
	patientPortalBaseUrl: z.string().trim().max(500).nullable(),
	welcomeImageUrl: z.string().trim().max(500).nullable(),
	visualCardUrls: denteTelegramVisualCardUrlsSchema,
	clinicReviewUrl: z.string().trim().max(500).nullable(),
	clinicMapsUrl: z.string().trim().max(500).nullable(),
	enabledFeatures: z.array(denteTelegramFeatureSchema),
	patientLinkTokenTtlMinutes: z.number().int().min(5).max(1440),
	appointmentReminderLeadTimesHours: z
		.array(z.number().int().min(1).max(168))
		.min(1)
		.max(6)
		.default([24]),
	reviewRequestDelayHours: z.number().int().min(1).max(720).default(2),
	postVisitCheckupDelayHoursByTopic:
		denteTelegramPostVisitCheckupDelayHoursByTopicSchema,
	allowVoiceIntake: z.boolean(),
	staffEscalationChannel: z.string().trim().max(128).nullable(),
	privacyMode: denteTelegramPrivacyModeSchema,
	updatedAt: z.string(),
}).strict();

export type DenteTelegramBotSettings = z.infer<
	typeof denteTelegramBotSettingsSchema
>;

export const updateDenteTelegramBotSettingsSchema: z.ZodType<UpdateDenteTelegramBotSettingsInput, z.ZodTypeDef, UpdateDenteTelegramBotSettingsInputInput> =
	denteTelegramBotSettingsSchema
		.omit({ version: true, organizationId: true, updatedAt: true })
		.partial()
		.extend({
			version: z.literal(1).optional(),
			organizationId: z.string().uuid().optional(),
			updatedAt: z.string().optional(),
		});

export type UpdateDenteTelegramBotSettingsInput = {
	organizationId?: string | undefined;
	version?: 1 | undefined;
	mode?: "disabled" | "shared_dente_bot" | "clinic_owned_bot" | undefined;
	botUsername?: string | null | undefined;
	ownBotUsername?: string | null | undefined;
	webhookBaseUrl?: string | null | undefined;
	patientPortalBaseUrl?: string | null | undefined;
	welcomeImageUrl?: string | null | undefined;
	visualCardUrls?: {
		mainMenu: string | null;
		appointment: string | null;
		documents: string | null;
		tax: string | null;
		billing: string | null;
		care: string | null;
		review: string | null;
		staff: string | null;
	} | undefined;
	clinicReviewUrl?: string | null | undefined;
	clinicMapsUrl?: string | null | undefined;
	enabledFeatures?: ("appointment_confirmation" | "appointment_reminders" | "patient_linking" | "pre_visit_intake" | "document_ready_notice"
		| "tax_document_request" | "payment_reminders" | "post_visit_instructions" | "recalls" | "review_requests" | "staff_daily_digest"
		| "staff_task_alerts" | "callback_requests" | "voice_note_intake" | "secure_portal_links")[] | undefined;
	patientLinkTokenTtlMinutes?: number | undefined;
	appointmentReminderLeadTimesHours?: number[] | undefined;
	reviewRequestDelayHours?: number | undefined;
	postVisitCheckupDelayHoursByTopic?: {
		extraction: number;
		implantation: number;
		surgery_aftercare: number;
		fixation_aftercare: number;
		filling_restoration: number;
		endo: number;
		surgery: number;
		local_anesthesia: number;
		hygiene: number;
		prosthetics: number;
		orthodontics: number;
		periodontology: number;
		other: number;
	} | undefined;
	allowVoiceIntake?: boolean | undefined;
	staffEscalationChannel?: string | null | undefined;
	privacyMode?: "no_phi_by_default" | "limited_admin_only" | "consented_phi_templates" | undefined;
	updatedAt?: string | undefined;
};
export type UpdateDenteTelegramBotSettingsInputInput = {
	organizationId?: string | undefined;
	version?: 1 | undefined;
	mode?: "disabled" | "shared_dente_bot" | "clinic_owned_bot" | undefined;
	botUsername?: string | null | undefined;
	ownBotUsername?: string | null | undefined;
	webhookBaseUrl?: string | null | undefined;
	patientPortalBaseUrl?: string | null | undefined;
	welcomeImageUrl?: string | null | undefined;
	visualCardUrls?: {
		mainMenu?: string | null | undefined;
		appointment?: string | null | undefined;
		documents?: string | null | undefined;
		tax?: string | null | undefined;
		billing?: string | null | undefined;
		care?: string | null | undefined;
		review?: string | null | undefined;
		staff?: string | null | undefined;
	} | undefined;
	clinicReviewUrl?: string | null | undefined;
	clinicMapsUrl?: string | null | undefined;
	enabledFeatures?: ("appointment_confirmation" | "appointment_reminders" | "patient_linking" | "pre_visit_intake" | "document_ready_notice"
		| "tax_document_request" | "payment_reminders" | "post_visit_instructions" | "recalls" | "review_requests" | "staff_daily_digest"
		| "staff_task_alerts" | "callback_requests" | "voice_note_intake" | "secure_portal_links")[] | undefined;
	patientLinkTokenTtlMinutes?: number | undefined;
	appointmentReminderLeadTimesHours?: number[] | undefined;
	reviewRequestDelayHours?: number | undefined;
	postVisitCheckupDelayHoursByTopic?: {
		extraction?: number | undefined;
		implantation?: number | undefined;
		surgery_aftercare?: number | undefined;
		fixation_aftercare?: number | undefined;
		filling_restoration?: number | undefined;
		endo?: number | undefined;
		surgery?: number | undefined;
		local_anesthesia?: number | undefined;
		hygiene?: number | undefined;
		prosthetics?: number | undefined;
		orthodontics?: number | undefined;
		periodontology?: number | undefined;
		other?: number | undefined;
	} | undefined;
	allowVoiceIntake?: boolean | undefined;
	staffEscalationChannel?: string | null | undefined;
	privacyMode?: "no_phi_by_default" | "limited_admin_only" | "consented_phi_templates" | undefined;
	updatedAt?: string | undefined;
};

export const denteTelegramSubjectTypeSchema = z.enum(["patient", "staff"]);

export type DenteTelegramSubjectType = z.infer<
	typeof denteTelegramSubjectTypeSchema
>;

export const denteTelegramLinkCodeStatusSchema = z.enum([
	"pending",
	"used",
	"expired",
	"revoked",
]);

export type DenteTelegramLinkCodeStatus = z.infer<
	typeof denteTelegramLinkCodeStatusSchema
>;

export const denteTelegramChatLinkStatusSchema = z.enum(["active", "revoked"]);

export type DenteTelegramChatLinkStatus = z.infer<
	typeof denteTelegramChatLinkStatusSchema
>;

export const denteTelegramLinkCodeSchema = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	clinicId: z.string().uuid().nullable(),
	botConfigId: z.string().trim().min(1).max(160).default("default"),
	subjectType: denteTelegramSubjectTypeSchema,
	subjectId: z.string().uuid(),
	codeFingerprint: z.string().min(24).max(128),
	codeLast4: z.string().min(4).max(16),
	status: denteTelegramLinkCodeStatusSchema,
	expiresAt: z.string(),
	usedAt: z.string().nullable(),
	createdAt: z.string(),
	createdByUserId: z.string().uuid().nullable(),
}).strict();

export type DenteTelegramLinkCode = z.infer<typeof denteTelegramLinkCodeSchema>;

export const denteTelegramLinkCodePublicSchema =
	denteTelegramLinkCodeSchema.omit({ codeFingerprint: true });

export type DenteTelegramLinkCodePublic = z.infer<
	typeof denteTelegramLinkCodePublicSchema
>;

export const denteTelegramLinkCodeListResponseSchema: z.ZodType<DenteTelegramLinkCodeListResponse, z.ZodTypeDef, DenteTelegramLinkCodeListResponseInput> = z.object({
	totalCount: z.number().int().nonnegative(),
	filteredCount: z.number().int().nonnegative(),
	limit: z.number().int().positive(),
	cursor: z.string().nullable(),
	nextCursor: z.string().nullable(),
	pendingCount: z.number().int().nonnegative(),
	usedCount: z.number().int().nonnegative(),
	expiredCount: z.number().int().nonnegative(),
	revokedCount: z.number().int().nonnegative(),
	linkCodes: z.array(denteTelegramLinkCodePublicSchema),
}).strict();

export type DenteTelegramLinkCodeListResponse = {
	totalCount: number;
	filteredCount: number;
	limit: number;
	cursor: string | null;
	nextCursor: string | null;
	pendingCount: number;
	usedCount: number;
	expiredCount: number;
	revokedCount: number;
	linkCodes: {
		id: string;
		organizationId: string;
		status: "pending" | "used" | "expired" | "revoked";
		createdAt: string;
		clinicId: string | null;
		botConfigId: string;
		subjectType: "staff" | "patient";
		subjectId: string;
		codeLast4: string;
		expiresAt: string;
		usedAt: string | null;
		createdByUserId: string | null;
	}[];
};
export type DenteTelegramLinkCodeListResponseInput = {
	totalCount: number;
	filteredCount: number;
	limit: number;
	cursor: string | null;
	nextCursor: string | null;
	pendingCount: number;
	usedCount: number;
	expiredCount: number;
	revokedCount: number;
	linkCodes: {
		id: string;
		organizationId: string;
		status: "pending" | "used" | "expired" | "revoked";
		createdAt: string;
		clinicId: string | null;
		subjectType: "staff" | "patient";
		subjectId: string;
		codeLast4: string;
		expiresAt: string;
		usedAt: string | null;
		createdByUserId: string | null;
		botConfigId?: string | undefined;
	}[];
};

export const createDenteTelegramLinkCodeSchema: z.ZodType<CreateDenteTelegramLinkCodeInput> = z.object({
	organizationId: z.string().uuid().optional(),
	subjectType: denteTelegramSubjectTypeSchema,
	subjectId: z.string().uuid(),
	clinicId: z.string().uuid().nullable().optional(),
	botConfigId: z.string().trim().min(1).max(160).optional(),
	ttlMinutes: z.number().int().min(5).max(1440).optional(),
	createdByUserId: z.string().uuid().nullable().optional(),
}).strict();

export type CreateDenteTelegramLinkCodeInput = {
	subjectType: "staff" | "patient";
	subjectId: string;
	organizationId?: string | undefined;
	clinicId?: string | null | undefined;
	botConfigId?: string | undefined;
	createdByUserId?: string | null | undefined;
	ttlMinutes?: number | undefined;
};

export const denteTelegramLinkCodeCreatedSchema: z.ZodType<DenteTelegramLinkCodeCreated, z.ZodTypeDef, DenteTelegramLinkCodeCreatedInput> =
	denteTelegramLinkCodePublicSchema.extend({
		code: z.string().min(8).max(64),
		deepLink: z.string().url().nullable(),
		qrSvg: z.string().min(1).max(80_000).nullable(),
		shareText: z.string().min(1).max(500),
	});

export type DenteTelegramLinkCodeCreated = {
	id: string;
	organizationId: string;
	status: "pending" | "used" | "expired" | "revoked";
	code: string;
	createdAt: string;
	clinicId: string | null;
	botConfigId: string;
	subjectType: "staff" | "patient";
	subjectId: string;
	codeLast4: string;
	expiresAt: string;
	usedAt: string | null;
	createdByUserId: string | null;
	deepLink: string | null;
	qrSvg: string | null;
	shareText: string;
};
export type DenteTelegramLinkCodeCreatedInput = {
	id: string;
	organizationId: string;
	status: "pending" | "used" | "expired" | "revoked";
	code: string;
	createdAt: string;
	clinicId: string | null;
	subjectType: "staff" | "patient";
	subjectId: string;
	codeLast4: string;
	expiresAt: string;
	usedAt: string | null;
	createdByUserId: string | null;
	deepLink: string | null;
	qrSvg: string | null;
	shareText: string;
	botConfigId?: string | undefined;
};

export const denteTelegramChatLinkSchema = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	clinicId: z.string().uuid().nullable(),
	botConfigId: z.string().trim().min(1).max(160).default("default"),
	subjectType: denteTelegramSubjectTypeSchema,
	subjectId: z.string().uuid(),
	chatFingerprint: z.string().min(12).max(128),
	chatTransportRef: z.string().min(10).max(500).nullable().optional(),
	chatIdLast4: z.string().min(1).max(16).nullable().optional(),
	status: denteTelegramChatLinkStatusSchema,
	linkedAt: z.string(),
	revokedAt: z.string().nullable(),
	lastUpdateAt: z.string(),
}).strict();

export type DenteTelegramChatLink = z.infer<typeof denteTelegramChatLinkSchema>;

export const denteTelegramChatLinkPublicSchema: z.ZodType<DenteTelegramChatLinkPublic, z.ZodTypeDef, DenteTelegramChatLinkPublicInput> =
	denteTelegramChatLinkSchema.omit({ chatTransportRef: true });

export type DenteTelegramChatLinkPublic = {
	id: string;
	organizationId: string;
	status: "revoked" | "active";
	clinicId: string | null;
	botConfigId: string;
	subjectType: "staff" | "patient";
	subjectId: string;
	chatFingerprint: string;
	linkedAt: string;
	revokedAt: string | null;
	lastUpdateAt: string;
	chatIdLast4?: string | null | undefined;
};
export type DenteTelegramChatLinkPublicInput = {
	id: string;
	organizationId: string;
	status: "revoked" | "active";
	clinicId: string | null;
	subjectType: "staff" | "patient";
	subjectId: string;
	chatFingerprint: string;
	linkedAt: string;
	revokedAt: string | null;
	lastUpdateAt: string;
	botConfigId?: string | undefined;
	chatIdLast4?: string | null | undefined;
};

export const denteTelegramChatLinkListResponseSchema: z.ZodType<DenteTelegramChatLinkListResponse, z.ZodTypeDef, DenteTelegramChatLinkListResponseInput> = z.object({
	totalCount: z.number().int().nonnegative(),
	filteredCount: z.number().int().nonnegative(),
	limit: z.number().int().positive(),
	cursor: z.string().nullable(),
	nextCursor: z.string().nullable(),
	activeCount: z.number().int().nonnegative(),
	revokedCount: z.number().int().nonnegative(),
	chatLinks: z.array(denteTelegramChatLinkPublicSchema),
}).strict();

export type DenteTelegramChatLinkListResponse = {
	totalCount: number;
	filteredCount: number;
	limit: number;
	cursor: string | null;
	nextCursor: string | null;
	revokedCount: number;
	activeCount: number;
	chatLinks: {
		id: string;
		organizationId: string;
		status: "revoked" | "active";
		clinicId: string | null;
		botConfigId: string;
		subjectType: "staff" | "patient";
		subjectId: string;
		chatFingerprint: string;
		linkedAt: string;
		revokedAt: string | null;
		lastUpdateAt: string;
		chatIdLast4?: string | null | undefined;
	}[];
};
export type DenteTelegramChatLinkListResponseInput = {
	totalCount: number;
	filteredCount: number;
	limit: number;
	cursor: string | null;
	nextCursor: string | null;
	revokedCount: number;
	activeCount: number;
	chatLinks: {
		id: string;
		organizationId: string;
		status: "revoked" | "active";
		clinicId: string | null;
		subjectType: "staff" | "patient";
		subjectId: string;
		chatFingerprint: string;
		linkedAt: string;
		revokedAt: string | null;
		lastUpdateAt: string;
		botConfigId?: string | undefined;
		chatIdLast4?: string | null | undefined;
	}[];
};

export const denteTelegramTemplateKindSchema = z.enum([
	"appointment_reminder",
	"appointment_confirmation",
	"payment_reminder_notice",
	"document_ready_notice",
	"tax_document_request_status",
	"callback_request_received",
	"post_visit_instruction_link",
	"post_visit_checkup",
	"recall_notice",
	"review_request",
	"staff_daily_digest",
]);

export type DenteTelegramTemplateKind = z.infer<
	typeof denteTelegramTemplateKindSchema
>;

export const denteTelegramAppointmentCallbackActionSchema = z.enum([
	"confirm",
	"reschedule",
	"call_request",
]);

export type DenteTelegramAppointmentCallbackAction = z.infer<
	typeof denteTelegramAppointmentCallbackActionSchema
>;

export const denteTelegramAppointmentCallbackResultSchema: z.ZodType<DenteTelegramAppointmentCallbackResult> = z.object({
	ok: z.boolean(),
	action: z.enum([
		"telegram_appointment_confirmed",
		"telegram_appointment_reschedule_requested",
		"telegram_callback_requested",
		"telegram_callback_rejected",
	]),
	appointmentId: z.string().uuid().nullable(),
	taskId: z.string().uuid().nullable(),
	eventId: z.string().uuid().nullable(),
	replyText: z.string(),
	warnings: z.array(z.string()),
}).strict();

export type DenteTelegramAppointmentCallbackResult = {
	appointmentId: string | null;
	taskId: string | null;
	ok: boolean;
	action: "telegram_appointment_confirmed" | "telegram_appointment_reschedule_requested" | "telegram_callback_requested" | "telegram_callback_rejected";
	eventId: string | null;
	replyText: string;
	warnings: string[];
};

export const denteTelegramMessageClassificationSchema = z.enum([
	"no_phi",
	"limited_admin",
	"phi_requires_consent",
]);

export type DenteTelegramMessageClassification = z.infer<
	typeof denteTelegramMessageClassificationSchema
>;

export const denteTelegramMessagePreviewRequestSchema: z.ZodType<DenteTelegramMessagePreviewRequest, z.ZodTypeDef, DenteTelegramMessagePreviewRequestInput> = z.object({
	templateKind: denteTelegramTemplateKindSchema,
	patientId: z.string().uuid().optional(),
	staffId: z.string().uuid().optional(),
	appointmentId: z.string().uuid().optional(),
	documentId: z.string().uuid().optional(),
	taskId: z.string().uuid().optional(),
	includePhi: z.boolean().default(false),
}).strict();

export type DenteTelegramMessagePreviewRequest = {
	templateKind: "appointment_confirmation" | "document_ready_notice" | "staff_daily_digest" | "appointment_reminder"
		| "payment_reminder_notice" | "tax_document_request_status" | "callback_request_received" | "post_visit_instruction_link"
		| "post_visit_checkup" | "recall_notice" | "review_request";
	includePhi: boolean;
	patientId?: string | undefined;
	appointmentId?: string | undefined;
	documentId?: string | undefined;
	taskId?: string | undefined;
	staffId?: string | undefined;
};
export type DenteTelegramMessagePreviewRequestInput = {
	templateKind: "appointment_confirmation" | "document_ready_notice" | "staff_daily_digest" | "appointment_reminder"
		| "payment_reminder_notice" | "tax_document_request_status" | "callback_request_received" | "post_visit_instruction_link"
		| "post_visit_checkup" | "recall_notice" | "review_request";
	patientId?: string | undefined;
	appointmentId?: string | undefined;
	documentId?: string | undefined;
	taskId?: string | undefined;
	staffId?: string | undefined;
	includePhi?: boolean | undefined;
};

export const denteTelegramMessagePreviewSchema: z.ZodType<DenteTelegramMessagePreview, z.ZodTypeDef, DenteTelegramMessagePreviewInput> = z.object({
	templateKind: denteTelegramTemplateKindSchema,
	classification: denteTelegramMessageClassificationSchema,
	allowedByDefault: z.boolean(),
	text: z.string(),
	replyMarkup: z.record(z.unknown()).nullable(),
	photoUrl: z.string().url().nullable().default(null),
	variablesUsed: z.array(z.string()),
	warnings: z.array(z.string()),
	blockedReason: z.string().nullable(),
}).strict();

export type DenteTelegramMessagePreview = {
	warnings: string[];
	templateKind: "appointment_confirmation" | "document_ready_notice" | "staff_daily_digest" | "appointment_reminder"
		| "payment_reminder_notice" | "tax_document_request_status" | "callback_request_received" | "post_visit_instruction_link"
		| "post_visit_checkup" | "recall_notice" | "review_request";
	classification: "no_phi" | "limited_admin" | "phi_requires_consent";
	allowedByDefault: boolean;
	text: string;
	replyMarkup: Record<string, unknown> | null;
	photoUrl: string | null;
	variablesUsed: string[];
	blockedReason: string | null;
};
export type DenteTelegramMessagePreviewInput = {
	warnings: string[];
	templateKind: "appointment_confirmation" | "document_ready_notice" | "staff_daily_digest" | "appointment_reminder"
		| "payment_reminder_notice" | "tax_document_request_status" | "callback_request_received" | "post_visit_instruction_link"
		| "post_visit_checkup" | "recall_notice" | "review_request";
	classification: "no_phi" | "limited_admin" | "phi_requires_consent";
	allowedByDefault: boolean;
	text: string;
	replyMarkup: Record<string, unknown> | null;
	variablesUsed: string[];
	blockedReason: string | null;
	photoUrl?: string | null | undefined;
};

export const denteTelegramOutboxDeliveryStatusSchema = z.enum([
	"ready",
	"needs_chat_link",
	"blocked_by_policy",
	"transport_not_ready",
	"disabled",
]);

export type DenteTelegramOutboxDeliveryStatus = z.infer<
	typeof denteTelegramOutboxDeliveryStatusSchema
>;

export const denteTelegramOutboxItemSchema: z.ZodType<DenteTelegramOutboxItem, z.ZodTypeDef, DenteTelegramOutboxItemInput> = z.object({
	id: z.string(),
	organizationId: z.string().uuid(),
	taskId: z.string().uuid().nullable(),
	patientId: z.string().uuid().nullable(),
	appointmentId: z.string().uuid().nullable(),
	subjectType: denteTelegramSubjectTypeSchema,
	subjectId: z.string().uuid(),
	chatLinkId: z.string().uuid().nullable(),
	templateKind: denteTelegramTemplateKindSchema,
	deliveryStatus: denteTelegramOutboxDeliveryStatusSchema,
	scheduledAt: z.string(),
	title: z.string(),
	previewText: z.string(),
	replyMarkup: z.record(z.unknown()).nullable(),
	photoUrl: z.string().url().nullable().default(null),
	warnings: z.array(z.string()),
	blockedReason: z.string().nullable(),
	source: z.enum([
		"communication_task",
		"staff_digest",
		"document_ready",
		"payment_reminder",
		"review_request",
		"post_visit_instruction",
		"post_visit_checkup",
		"recall",
		"appointment_reminder",
		"tax_document_request",
	]),
}).strict();

export type DenteTelegramOutboxItem = {
	id: string;
	organizationId: string;
	patientId: string | null;
	appointmentId: string | null;
	title: string;
	taskId: string | null;
	subjectType: "staff" | "patient";
	subjectId: string;
	warnings: string[];
	templateKind: "appointment_confirmation" | "document_ready_notice" | "staff_daily_digest" | "appointment_reminder"
		| "payment_reminder_notice" | "tax_document_request_status" | "callback_request_received" | "post_visit_instruction_link"
		| "post_visit_checkup" | "recall_notice" | "review_request";
	replyMarkup: Record<string, unknown> | null;
	photoUrl: string | null;
	blockedReason: string | null;
	chatLinkId: string | null;
	deliveryStatus: "disabled" | "ready" | "needs_chat_link" | "blocked_by_policy" | "transport_not_ready";
	scheduledAt: string;
	previewText: string;
	source: "payment_reminder" | "post_visit_instruction" | "recall" | "document_ready" | "tax_document_request" | "appointment_reminder" | "post_visit_checkup" | "review_request" | "communication_task" | "staff_digest";
};
export type DenteTelegramOutboxItemInput = {
	id: string;
	organizationId: string;
	patientId: string | null;
	appointmentId: string | null;
	title: string;
	taskId: string | null;
	subjectType: "staff" | "patient";
	subjectId: string;
	warnings: string[];
	templateKind: "appointment_confirmation" | "document_ready_notice" | "staff_daily_digest" | "appointment_reminder"
		| "payment_reminder_notice" | "tax_document_request_status" | "callback_request_received" | "post_visit_instruction_link"
		| "post_visit_checkup" | "recall_notice" | "review_request";
	replyMarkup: Record<string, unknown> | null;
	blockedReason: string | null;
	chatLinkId: string | null;
	deliveryStatus: "disabled" | "ready" | "needs_chat_link" | "blocked_by_policy" | "transport_not_ready";
	scheduledAt: string;
	previewText: string;
	source: "payment_reminder" | "post_visit_instruction" | "recall" | "document_ready" | "tax_document_request" | "appointment_reminder" | "post_visit_checkup" | "review_request" | "communication_task" | "staff_digest";
	photoUrl?: string | null | undefined;
};

export const denteTelegramOutboxResponseSchema: z.ZodType<DenteTelegramOutboxResponse, z.ZodTypeDef, DenteTelegramOutboxResponseInput> = z.object({
	generatedAt: z.string(),
	mode: denteTelegramBotModeSchema,
	transportReady: z.boolean(),
	totalCount: z.number().int().nonnegative(),
	filteredCount: z.number().int().nonnegative(),
	limit: z.number().int().positive(),
	cursor: z.string().nullable(),
	nextCursor: z.string().nullable(),
	readyCount: z.number().int().nonnegative(),
	dueCount: z.number().int().nonnegative(),
	notDueCount: z.number().int().nonnegative(),
	blockedCount: z.number().int().nonnegative(),
	items: z.array(denteTelegramOutboxItemSchema),
	warnings: z.array(z.string()),
}).strict();

export type DenteTelegramOutboxResponse = {
	mode: "disabled" | "shared_dente_bot" | "clinic_owned_bot";
	totalCount: number;
	filteredCount: number;
	limit: number;
	cursor: string | null;
	nextCursor: string | null;
	warnings: string[];
	generatedAt: string;
	transportReady: boolean;
	readyCount: number;
	dueCount: number;
	notDueCount: number;
	blockedCount: number;
	items: {
		id: string;
		organizationId: string;
		patientId: string | null;
		appointmentId: string | null;
		title: string;
		taskId: string | null;
		subjectType: "staff" | "patient";
		subjectId: string;
		warnings: string[];
		templateKind: "appointment_confirmation" | "document_ready_notice" | "staff_daily_digest" | "appointment_reminder"
			| "payment_reminder_notice" | "tax_document_request_status" | "callback_request_received" | "post_visit_instruction_link"
			| "post_visit_checkup" | "recall_notice" | "review_request";
		replyMarkup: Record<string, unknown> | null;
		photoUrl: string | null;
		blockedReason: string | null;
		chatLinkId: string | null;
		deliveryStatus: "disabled" | "ready" | "needs_chat_link" | "blocked_by_policy" | "transport_not_ready";
		scheduledAt: string;
		previewText: string;
		source: "payment_reminder" | "post_visit_instruction" | "recall" | "document_ready" | "tax_document_request" | "appointment_reminder" | "post_visit_checkup" | "review_request" | "communication_task" | "staff_digest";
	}[];
};
export type DenteTelegramOutboxResponseInput = {
	mode: "disabled" | "shared_dente_bot" | "clinic_owned_bot";
	totalCount: number;
	filteredCount: number;
	limit: number;
	cursor: string | null;
	nextCursor: string | null;
	warnings: string[];
	generatedAt: string;
	transportReady: boolean;
	readyCount: number;
	dueCount: number;
	notDueCount: number;
	blockedCount: number;
	items: {
		id: string;
		organizationId: string;
		patientId: string | null;
		appointmentId: string | null;
		title: string;
		taskId: string | null;
		subjectType: "staff" | "patient";
		subjectId: string;
		warnings: string[];
		templateKind: "appointment_confirmation" | "document_ready_notice" | "staff_daily_digest" | "appointment_reminder"
			| "payment_reminder_notice" | "tax_document_request_status" | "callback_request_received" | "post_visit_instruction_link"
			| "post_visit_checkup" | "recall_notice" | "review_request";
		replyMarkup: Record<string, unknown> | null;
		blockedReason: string | null;
		chatLinkId: string | null;
		deliveryStatus: "disabled" | "ready" | "needs_chat_link" | "blocked_by_policy" | "transport_not_ready";
		scheduledAt: string;
		previewText: string;
		source: "payment_reminder" | "post_visit_instruction" | "recall" | "document_ready" | "tax_document_request" | "appointment_reminder" | "post_visit_checkup" | "review_request" | "communication_task" | "staff_digest";
		photoUrl?: string | null | undefined;
	}[];
};

export const denteTelegramOutboxSendRequestSchema: z.ZodType<DenteTelegramOutboxSendRequest, z.ZodTypeDef, DenteTelegramOutboxSendRequestInput> = z.object({
	dryRun: z.boolean().default(false),
	clientMutationId: z.string().min(1).max(120).nullable().optional(),
}).strict();

export type DenteTelegramOutboxSendRequest = { dryRun: boolean; clientMutationId?: string | null | undefined; };
export type DenteTelegramOutboxSendRequestInput = { dryRun?: boolean | undefined; clientMutationId?: string | null | undefined; };

export const denteTelegramOutboxSendStatusSchema = z.enum([
	"sent",
	"dry_run",
	"blocked",
	"failed",
]);

export type DenteTelegramOutboxSendStatus = z.infer<
	typeof denteTelegramOutboxSendStatusSchema
>;

export const denteTelegramOutboxSendResponseSchema: z.ZodType<DenteTelegramOutboxSendResponse, z.ZodTypeDef, DenteTelegramOutboxSendResponseInput> = z.object({
	status: denteTelegramOutboxSendStatusSchema,
	outboxItem: denteTelegramOutboxItemSchema.nullable(),
	taskId: z.string().uuid().nullable(),
	eventId: z.string().uuid().nullable(),
	telegramMessageId: z.number().int().nonnegative().nullable(),
	clientMutationId: z.string().nullable(),
	warnings: z.array(z.string()),
	retryAfterSeconds: z.number().int().nonnegative().nullable().default(null),
	blockedReason: z.string().nullable(),
}).strict();

export type DenteTelegramOutboxSendResponse = {
	status: "sent" | "failed" | "dry_run" | "blocked";
	taskId: string | null;
	eventId: string | null;
	warnings: string[];
	blockedReason: string | null;
	clientMutationId: string | null;
	outboxItem: {
		id: string;
		organizationId: string;
		patientId: string | null;
		appointmentId: string | null;
		title: string;
		taskId: string | null;
		subjectType: "staff" | "patient";
		subjectId: string;
		warnings: string[];
		templateKind: "appointment_confirmation" | "document_ready_notice" | "staff_daily_digest" | "appointment_reminder"
			| "payment_reminder_notice" | "tax_document_request_status" | "callback_request_received" | "post_visit_instruction_link"
			| "post_visit_checkup" | "recall_notice" | "review_request";
		replyMarkup: Record<string, unknown> | null;
		photoUrl: string | null;
		blockedReason: string | null;
		chatLinkId: string | null;
		deliveryStatus: "disabled" | "ready" | "needs_chat_link" | "blocked_by_policy" | "transport_not_ready";
		scheduledAt: string;
		previewText: string;
		source: "payment_reminder" | "post_visit_instruction" | "recall" | "document_ready" | "tax_document_request" | "appointment_reminder" | "post_visit_checkup" | "review_request" | "communication_task" | "staff_digest";
	} | null;
	telegramMessageId: number | null;
	retryAfterSeconds: number | null;
};
export type DenteTelegramOutboxSendResponseInput = {
	status: "sent" | "failed" | "dry_run" | "blocked";
	taskId: string | null;
	eventId: string | null;
	warnings: string[];
	blockedReason: string | null;
	clientMutationId: string | null;
	outboxItem: {
		id: string;
		organizationId: string;
		patientId: string | null;
		appointmentId: string | null;
		title: string;
		taskId: string | null;
		subjectType: "staff" | "patient";
		subjectId: string;
		warnings: string[];
		templateKind: "appointment_confirmation" | "document_ready_notice" | "staff_daily_digest" | "appointment_reminder"
			| "payment_reminder_notice" | "tax_document_request_status" | "callback_request_received" | "post_visit_instruction_link"
			| "post_visit_checkup" | "recall_notice" | "review_request";
		replyMarkup: Record<string, unknown> | null;
		blockedReason: string | null;
		chatLinkId: string | null;
		deliveryStatus: "disabled" | "ready" | "needs_chat_link" | "blocked_by_policy" | "transport_not_ready";
		scheduledAt: string;
		previewText: string;
		source: "payment_reminder" | "post_visit_instruction" | "recall" | "document_ready" | "tax_document_request" | "appointment_reminder" | "post_visit_checkup" | "review_request" | "communication_task" | "staff_digest";
		photoUrl?: string | null | undefined;
	} | null;
	telegramMessageId: number | null;
	retryAfterSeconds?: number | null | undefined;
};

export const denteTelegramOutboxSendDueResponseSchema: z.ZodType<DenteTelegramOutboxSendDueResponse, z.ZodTypeDef, DenteTelegramOutboxSendDueResponseInput> = z.object({
	ok: z.boolean(),
	dryRun: z.boolean(),
	requestedLimit: z.number().int().positive(),
	dueCount: z.number().int().nonnegative(),
	notDueCount: z.number().int().nonnegative(),
	attemptedCount: z.number().int().nonnegative(),
	sentCount: z.number().int().nonnegative(),
	dryRunCount: z.number().int().nonnegative(),
	blockedCount: z.number().int().nonnegative(),
	failedCount: z.number().int().nonnegative(),
	results: z.array(
		z.object({
			itemId: z.string(),
			statusCode: z.number().int(),
			result: z.union([
				denteTelegramOutboxSendResponseSchema,
				z.object({
					error: z.string(),
					message: z.string(),
				}),
			]),
		}),
	),
}).strict();

export type DenteTelegramOutboxSendDueResponse = {
	ok: boolean;
	dueCount: number;
	notDueCount: number;
	blockedCount: number;
	dryRun: boolean;
	requestedLimit: number;
	attemptedCount: number;
	sentCount: number;
	dryRunCount: number;
	failedCount: number;
	results: {
		itemId: string;
		statusCode: number;
		result: {
			status: "sent" | "failed" | "dry_run" | "blocked";
			taskId: string | null;
			eventId: string | null;
			warnings: string[];
			blockedReason: string | null;
			clientMutationId: string | null;
			outboxItem: {
				id: string;
				organizationId: string;
				patientId: string | null;
				appointmentId: string | null;
				title: string;
				taskId: string | null;
				subjectType: "staff" | "patient";
				subjectId: string;
				warnings: string[];
				templateKind: "appointment_confirmation" | "document_ready_notice" | "staff_daily_digest" | "appointment_reminder"
					| "payment_reminder_notice" | "tax_document_request_status" | "callback_request_received" | "post_visit_instruction_link"
					| "post_visit_checkup" | "recall_notice" | "review_request";
				replyMarkup: Record<string, unknown> | null;
				photoUrl: string | null;
				blockedReason: string | null;
				chatLinkId: string | null;
				deliveryStatus: "disabled" | "ready" | "needs_chat_link" | "blocked_by_policy" | "transport_not_ready";
				scheduledAt: string;
				previewText: string;
				source: "payment_reminder" | "post_visit_instruction" | "recall" | "document_ready" | "tax_document_request" | "appointment_reminder" | "post_visit_checkup" | "review_request" | "communication_task" | "staff_digest";
			} | null;
			telegramMessageId: number | null;
			retryAfterSeconds: number | null;
		} | {
			message: string;
			error: string;
		};
	}[];
};
export type DenteTelegramOutboxSendDueResponseInput = {
	ok: boolean;
	dueCount: number;
	notDueCount: number;
	blockedCount: number;
	dryRun: boolean;
	requestedLimit: number;
	attemptedCount: number;
	sentCount: number;
	dryRunCount: number;
	failedCount: number;
	results: {
		itemId: string;
		statusCode: number;
		result: {
			status: "sent" | "failed" | "dry_run" | "blocked";
			taskId: string | null;
			eventId: string | null;
			warnings: string[];
			blockedReason: string | null;
			clientMutationId: string | null;
			outboxItem: {
				id: string;
				organizationId: string;
				patientId: string | null;
				appointmentId: string | null;
				title: string;
				taskId: string | null;
				subjectType: "staff" | "patient";
				subjectId: string;
				warnings: string[];
				templateKind: "appointment_confirmation" | "document_ready_notice" | "staff_daily_digest" | "appointment_reminder"
					| "payment_reminder_notice" | "tax_document_request_status" | "callback_request_received" | "post_visit_instruction_link"
					| "post_visit_checkup" | "recall_notice" | "review_request";
				replyMarkup: Record<string, unknown> | null;
				blockedReason: string | null;
				chatLinkId: string | null;
				deliveryStatus: "disabled" | "ready" | "needs_chat_link" | "blocked_by_policy" | "transport_not_ready";
				scheduledAt: string;
				previewText: string;
				source: "payment_reminder" | "post_visit_instruction" | "recall" | "document_ready" | "tax_document_request" | "appointment_reminder" | "post_visit_checkup" | "review_request" | "communication_task" | "staff_digest";
				photoUrl?: string | null | undefined;
			} | null;
			telegramMessageId: number | null;
			retryAfterSeconds?: number | null | undefined;
		} | {
			message: string;
			error: string;
		};
	}[];
};

/**
 * Статусы массовой коммуникационной рассылки (PG enum `communication_campaign_status`).
 */
export const communicationCampaignStatusSchema = z.enum([
	"draft",
	"scheduled",
	"running",
	"completed",
	"cancelled",
]);

export type CommunicationCampaignStatus = z.infer<
	typeof communicationCampaignStatusSchema
>;
