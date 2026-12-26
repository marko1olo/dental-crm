import { z } from "zod";
import type { ClinicScheduleDefaults, NullableDocumentDateLikeString } from "../index.js";
import type { ImagingImportCommitResponse, ImagingImportPreviewResponse } from "./clinicScaleAndPreviewSchemas.js";
import { importCommitResponseSchema, importPreviewResponseSchema, importSourceKindSchema } from "./clinicalRuleParserEngine.js";
import { aiJobKindSchema, aiRecognitionTargetSchema, dentalSpecialtySchema, imagingSourceKindSchema, imagingStudyKindSchema, staffRoleSchema } from "./aiAndEgiszSchemas.js";
import { taxDeductionApplicationDeliveryChannelSchema, taxDeductionApplicationFormSchema } from "./installmentAndLabOrderSchemas.js";
import { documentIssueSignatureModeSchema } from "./paymentRefundAndGeneratedDocSchemas.js";
import { postVisitCareTopicSchema } from "./labOrderAndSterilizationSchemas.js";
import { pricelistSourceKindSchema } from "./clinicSettingsSchemas.js";
import { denteTelegramOutboxDeliveryStatusSchema, denteTelegramSubjectTypeSchema, denteTelegramTemplateKindSchema } from "./communicationAndTasksSchemas.js";
import { imagingImportCommitResponseSchema, imagingImportPreviewResponseSchema, updateClinicProfileSchema } from "./clinicScaleAndPreviewSchemas.js";
import { appointmentStatusSchema } from "../schedule/index.js";
import { paymentMethodSchema } from "../fiscal/index.js";
import { documentKindSchema, legacyTaxDeductionCertificateMinYear } from "../documents/index.js";
import { procedureSpecificConsentProcedureSchema } from "../legal/legalContractsAndConsents.js";
import { DEFAULT_CLINIC_TIMEZONE, getClinicYear } from "../time/clinicTime.js";

export const importIntakeResponseSchema: z.ZodType<ImportIntakeResponse> = z.object({
	sourceName: z.string(),
	sourceKind: importSourceKindSchema,
	normalizedText: z.string(),
	preview: importPreviewResponseSchema,
	recognitionNotes: z.array(z.string()),
}).strict();

export type ImportIntakeResponse = {
	sourceName: string;
	sourceKind: "csv_text" | "xlsx_copy" | "mis_export" | "image_ocr" | "voice_dictation" | "free_text";
	normalizedText: string;
	preview: {
		sourceName: string;
		totalRows: number;
		readyRows: number;
		warningRows: number;
		blockedRows: number;
		rows: {
			status: "ready" | "warning" | "blocked";
			rowNumber: number;
			fullName: string | null;
			phone: string | null;
			birthDate: string | null;
			notes: string | null;
			warnings: string[];
		}[];
	};
	recognitionNotes: string[];
};

export const documentIngestionKindSchema = z.enum([
	"txt",
	"csv",
	"tsv",
	"json",
	"xml",
	"html",
	"rtf",
	"zip",
	"pdf",
	"docx",
	"xlsx",
	"pptx",
	"odt",
	"ods",
	"odp",
	"image",
	"legacy_database",
	"legacy_dump",
	"unknown",
]);

export type DocumentIngestionKind = z.infer<typeof documentIngestionKindSchema>;

export const documentIngestionTargetSchema = z.enum([
	"smart_import",
	"patients",
	"imaging",
	"pricelist",
	"plain_text",
]);

export type DocumentIngestionTarget = z.infer<
	typeof documentIngestionTargetSchema
>;

export const documentIngestionRequestSchema: z.ZodType<DocumentIngestionRequest, z.ZodTypeDef, DocumentIngestionRequestInput> = z
	.object({
		fileName: z.string().min(1).max(260),
		mimeType: z.string().max(160).nullable().optional(),
		fileBase64: z.string().max(8_000_000).optional(),
		rawText: z.string().max(300_000).optional(),
		target: documentIngestionTargetSchema.default("smart_import"),
	})
	.strict()
	.refine(
		(input) => Boolean(input.fileBase64?.trim() || input.rawText?.trim()),
		{
			message: "Нужно передать файл или текст документа",
		},
	);

export type DocumentIngestionRequest = {
	fileName: string;
	target: "smart_import" | "patients" | "imaging" | "pricelist" | "plain_text";
	mimeType?: string | null | undefined;
	fileBase64?: string | undefined;
	rawText?: string | undefined;
};
export type DocumentIngestionRequestInput = {
	fileName: string;
	mimeType?: string | null | undefined;
	fileBase64?: string | undefined;
	rawText?: string | undefined;
	target?: "smart_import" | "patients" | "imaging" | "pricelist" | "plain_text" | undefined;
};

export const documentIngestionRouteSchema: z.ZodType<DocumentIngestionRoute> = z.object({
	target: documentIngestionTargetSchema,
	title: z.string(),
	endpoint: z.string(),
	enabled: z.boolean(),
	reason: z.string(),
}).strict();

export type DocumentIngestionRoute = {
	target: "smart_import" | "patients" | "imaging" | "pricelist" | "plain_text";
	title: string;
	endpoint: string;
	enabled: boolean;
	reason: string;
};

export const documentIngestionQualitySchema: z.ZodType<DocumentIngestionQuality> = z.object({
	extractionQuality: z.enum(["ready", "review", "ocr_required", "unsupported"]),
	confidence: z.number().min(0).max(1),
	suggestedTarget: documentIngestionTargetSchema,
	signals: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type DocumentIngestionQuality = {
	extractionQuality: "ready" | "review" | "ocr_required" | "unsupported";
	confidence: number;
	suggestedTarget: "smart_import" | "patients" | "imaging" | "pricelist" | "plain_text";
	signals: string[];
	nextAction: string;
};

export const documentIngestionExtractedFileSchema: z.ZodType<DocumentIngestionExtractedFile> = z.object({
	fileName: z.string(),
	detectedKind: documentIngestionKindSchema,
	rowCount: z.number().int().nonnegative(),
	tableCount: z.number().int().nonnegative(),
	textPreview: z.string(),
	warnings: z.array(z.string()),
}).strict();

export type DocumentIngestionExtractedFile = {
	warnings: string[];
	fileName: string;
	detectedKind: "unknown" | "txt" | "csv" | "tsv" | "json" | "xml" | "html" | "rtf" | "zip" | "pdf" | "docx" | "xlsx" | "pptx" | "odt" | "ods" | "odp" | "image" | "legacy_database" | "legacy_dump";
	rowCount: number;
	tableCount: number;
	textPreview: string;
};

export const documentIngestionResponseSchema: z.ZodType<DocumentIngestionResponse> = z.object({
	fileName: z.string(),
	mimeType: z.string().nullable(),
	detectedKind: documentIngestionKindSchema,
	byteSize: z.number().int().nonnegative(),
	extractedText: z.string(),
	textPreview: z.string(),
	rowCount: z.number().int().nonnegative(),
	tableCount: z.number().int().nonnegative(),
	extractedFiles: z.array(documentIngestionExtractedFileSchema),
	routes: z.array(documentIngestionRouteSchema),
	quality: documentIngestionQualitySchema,
	warnings: z.array(z.string()),
	parserNotes: z.array(z.string()),
}).strict();

export type DocumentIngestionResponse = {
	warnings: string[];
	fileName: string;
	mimeType: string | null;
	detectedKind: "unknown" | "txt" | "csv" | "tsv" | "json" | "xml" | "html" | "rtf" | "zip" | "pdf" | "docx" | "xlsx" | "pptx" | "odt" | "ods" | "odp" | "image" | "legacy_database" | "legacy_dump";
	rowCount: number;
	tableCount: number;
	textPreview: string;
	byteSize: number;
	extractedText: string;
	extractedFiles: {
		warnings: string[];
		fileName: string;
		detectedKind: "unknown" | "txt" | "csv" | "tsv" | "json" | "xml" | "html" | "rtf" | "zip" | "pdf" | "docx" | "xlsx" | "pptx" | "odt" | "ods" | "odp" | "image" | "legacy_database" | "legacy_dump";
		rowCount: number;
		tableCount: number;
		textPreview: string;
	}[];
	routes: {
		target: "smart_import" | "patients" | "imaging" | "pricelist" | "plain_text";
		title: string;
		endpoint: string;
		enabled: boolean;
		reason: string;
	}[];
	quality: {
		extractionQuality: "ready" | "review" | "ocr_required" | "unsupported";
		confidence: number;
		suggestedTarget: "smart_import" | "patients" | "imaging" | "pricelist" | "plain_text";
		signals: string[];
		nextAction: string;
	};
	parserNotes: string[];
};

export const smartImportModeSchema = z.enum([
	"auto",
	"patients",
	"imaging",
	"mixed",
]);

export type SmartImportMode = z.infer<typeof smartImportModeSchema>;

export const uiLanguageSchema = z.enum(["ru", "en"]);

export type UiLanguage = z.infer<typeof uiLanguageSchema>;

export const onboardingStepSchema = z.enum([
	"intro",
	"role",
	"clinic",
	"legal",
	"team",
	"sources",
	"telegram",
	"done",
]);

export type OnboardingStep = z.infer<typeof onboardingStepSchema>;

export const uiPreferencesSchema = z.object({
	version: z.literal(1).default(1),
	uiLanguage: uiLanguageSchema.default("ru"),
	selectedWorkspaceRole: staffRoleSchema.default("doctor"),
	selectedSpecialty: dentalSpecialtySchema.default("therapist"),
	selectedProtocolId: z.string().max(200).nullable().default(null),
	selectedPatientId: z.string().uuid().nullable().default(null),
	scheduleDoctorFilterId: z.string().uuid().nullable().default(null),
	scheduleAssistantFilterId: z.string().uuid().nullable().default(null),
	scheduleChairFilterId: z.string().uuid().nullable().default(null),
	scheduleDefaultDoctorUserId: z.string().uuid().nullable().default(null),
	scheduleDefaultAssistantUserId: z.string().uuid().nullable().default(null),
	scheduleDefaultChairId: z.string().uuid().nullable().default(null),
	scheduleStatusFilter: z
		.union([appointmentStatusSchema, z.literal("all")])
		.default("all"),
	scheduleDateFilter: z.string().max(10).default(""),
	paymentMethod: paymentMethodSchema.default("card"),
	taxDocumentYear: z
		.number()
		.int()
		.min(legacyTaxDeductionCertificateMinYear)
		.max(2100)
		.default(() => getClinicYear(DEFAULT_CLINIC_TIMEZONE)),
	selectedDocumentKind: documentKindSchema.default(
		"patient_intake_questionnaire",
	),
	taxApplicationForm: taxDeductionApplicationFormSchema.default("knd_1151156"),
	taxApplicationDeliveryChannel:
		taxDeductionApplicationDeliveryChannelSchema.default("paper"),
	paymentReceiptTaxSupportRequested: z.boolean().default(false),
	documentIssueSignatureMode:
		documentIssueSignatureModeSchema.default("paper_signed"),
	documentIssueStaffFullName: z.string().trim().max(160).default(""),
	documentIssueStaffRole: z
		.string()
		.trim()
		.max(120)
		.default("Врач/администратор"),
	procedureConsentProcedureType:
		procedureSpecificConsentProcedureSchema.default("implantation_bone_graft"),
	postVisitCareTopic: postVisitCareTopicSchema.default("filling_restoration"),
	pricelistSourceKind: pricelistSourceKindSchema.default("spreadsheet_copy"),
	usePricelistAi: z.boolean().default(false),
	recognitionKind: aiJobKindSchema.default("voice_transcription"),
	recognitionTarget: aiRecognitionTargetSchema.default("visit_note"),
	importSourceKind: importSourceKindSchema.default("csv_text"),
	documentIngestionTarget:
		documentIngestionTargetSchema.default("smart_import"),
	imagingImportSourceKind: imagingSourceKindSchema.default("folder_watch"),
	smartImportMode: smartImportModeSchema.default("auto"),
	imagingKindFilter: z
		.union([imagingStudyKindSchema, z.literal("all")])
		.default("all"),
	dicomWebEndpointUrl: z
		.string()
		.max(500)
		.default("http://127.0.0.1:8042/dicom-web"),
	ohifBaseUrl: z.string().max(500).default("http://127.0.0.1:3000"),
	telegramBotConfigId: z.string().trim().max(160).default(""),
	telegramLinkSubjectType: denteTelegramSubjectTypeSchema.default("patient"),
	telegramLinkStaffId: z.string().uuid().nullable().default(null),
	telegramOutboxStatusFilter: z
		.union([
			denteTelegramOutboxDeliveryStatusSchema,
			z.literal("all"),
			z.literal("due"),
		])
		.default("all"),
	telegramOutboxTemplateFilter: z
		.union([denteTelegramTemplateKindSchema, z.literal("all")])
		.default("all"),
	onboardingDismissed: z.boolean().default(false),
	onboardingDismissedAt: z.string().nullable().default(null),
	onboardingStep: onboardingStepSchema.default("intro"),
	onboardingDraftMode: z.boolean().default(false),
	odontogramUseSurfaces: z.boolean().default(false),
	odontogramViewMode: z
		.enum(["anatomical_svg", "compact_clinical", "classic_gost"])
		.default("anatomical_svg"),
	savedAt: z.string().default(""),
}).strict();

export type OdontogramViewMode =
	| "anatomical_svg"
	| "compact_clinical"
	| "classic_gost";

export const odontogramViewModeSchema = z.enum([
	"anatomical_svg",
	"compact_clinical",
	"classic_gost",
]);

export type UiPreferences = z.infer<typeof uiPreferencesSchema>;

export const uiPreferencesInputSchema: z.ZodType<UiPreferencesInput, z.ZodTypeDef, UiPreferencesInputInput> = uiPreferencesSchema
	.omit({ version: true, savedAt: true })
	.extend({
		version: z.literal(1).optional(),
		savedAt: z.string().optional(),
	}).strict();

export type UiPreferencesInput = {
	uiLanguage: "ru" | "en";
	selectedWorkspaceRole: "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator" | "registrar"
		| "doctor" | "senior_nurse" | "assistant" | "curator" | "call_center_operator" | "marketer" | "dental_technician";
	selectedSpecialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
	selectedProtocolId: string | null;
	selectedPatientId: string | null;
	scheduleDoctorFilterId: string | null;
	scheduleAssistantFilterId: string | null;
	scheduleChairFilterId: string | null;
	scheduleDefaultDoctorUserId: string | null;
	scheduleDefaultAssistantUserId: string | null;
	scheduleDefaultChairId: string | null;
	scheduleStatusFilter: "planned" | "confirmed" | "arrived" | "in_treatment" | "completed" | "cancelled" | "no_show" | "all";
	scheduleDateFilter: string;
	paymentMethod: "cash" | "card" | "bank_transfer" | "online" | "insurance" | "family_wallet" | "split" | "certificate" | "other";
	taxDocumentYear: number;
	selectedDocumentKind: "paid_medical_services_contract" | "completed_works_act" | "tax_deduction_certificate" | "informed_consent"
		| "procedure_specific_consent_packet" | "treatment_plan" | "treatment_plan_acceptance" | "anesthesia_consent_log"
		| "prescription_medication_order" | "personal_data_processing_consent" | "minor_legal_representative_consent" | "photo_video_consent"
		| "medical_intervention_refusal" | "treatment_cost_estimate" | "payment_invoice" | "payment_receipt" | "installment_payment_schedule"
		| "post_visit_recommendations" | "parent_memo" | "bravery_diploma" | "outpatient_medical_card_025u" | "dental_medical_card_043u"
		| "orthodontic_medical_card_043_1u" | "daily_dentist_diary_037u" | "summary_dentist_statement_039u" | "medical_record_extract"
		| "medical_record_copy_request" | "medical_document_release_receipt" | "xray_cbct_referral" | "radiation_dose_sheet" | "lab_work_order"
		| "visit_attendance_certificate" | "warranty_service_memo" | "payment_refund_correction_request" | "tax_deduction_application"
		| "legacy_tax_deduction_certificate" | "tax_deduction_registry" | "patient_intake_questionnaire";
	taxApplicationForm: "knd_1151156" | "legacy_2021_2023";
	taxApplicationDeliveryChannel: "pdf" | "other" | "paper" | "secure_link" | "email" | "portal";
	paymentReceiptTaxSupportRequested: boolean;
	documentIssueSignatureMode: "paper_signed" | "simple_electronic_signature" | "enhanced_non_qualified_electronic_signature" | "qualified_electronic_signature";
	documentIssueStaffFullName: string;
	documentIssueStaffRole: string;
	procedureConsentProcedureType: "other" | "medical_intervention_refusal" | "veneers" | "implantation" | "sinus_lifting" | "bone_grafting"
		| "aligners" | "fixed_prosthetics" | "removable_prosthetics" | "deep_caries" | "superficial_medium_caries" | "pulpitis_endodontics"
		| "professional_hygiene" | "teeth_whitening" | "minor_general" | "xray_cbct" | "photoprotocol" | "egisz_refusal" | "warranty_policy"
		| "warranty_passport" | "somatic_health_questionnaire" | "xray_dose_load_sheet" | "therapy_endo_restoration" | "local_anesthesia"
		| "sedation" | "surgery_extraction" | "implantation_bone_graft" | "prosthetics" | "orthodontics" | "hygiene_whitening" | "periodontology";
	postVisitCareTopic: "other" | "implantation" | "local_anesthesia" | "prosthetics" | "orthodontics" | "periodontology" | "extraction"
		| "surgery_aftercare" | "fixation_aftercare" | "filling_restoration" | "endo" | "surgery" | "hygiene" | "whitening" | "retention";
	pricelistSourceKind: "text" | "ocr_text" | "photo_ocr" | "spreadsheet_copy" | "manual";
	usePricelistAi: boolean;
	recognitionKind: "voice_transcription" | "visit_note_draft" | "image_summary" | "document_draft" | "paper_ocr";
	recognitionTarget: "document_draft" | "visit_note" | "patient_import" | "imaging_summary";
	importSourceKind: "csv_text" | "xlsx_copy" | "mis_export" | "image_ocr" | "voice_dictation" | "free_text";
	documentIngestionTarget: "smart_import" | "patients" | "imaging" | "pricelist" | "plain_text";
	imagingImportSourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
	smartImportMode: "patients" | "imaging" | "auto" | "mixed";
	imagingKindFilter: "all" | "other" | "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo";
	dicomWebEndpointUrl: string;
	ohifBaseUrl: string;
	telegramBotConfigId: string;
	telegramLinkSubjectType: "patient" | "staff";
	telegramLinkStaffId: string | null;
	telegramOutboxStatusFilter: "ready" | "all" | "needs_chat_link" | "blocked_by_policy" | "transport_not_ready" | "disabled" | "due";
	telegramOutboxTemplateFilter: "all" | "appointment_reminder" | "appointment_confirmation" | "payment_reminder_notice"
		| "document_ready_notice" | "tax_document_request_status" | "callback_request_received" | "post_visit_instruction_link"
		| "post_visit_checkup" | "recall_notice" | "review_request" | "staff_daily_digest";
	onboardingDismissed: boolean;
	onboardingDismissedAt: string | null;
	onboardingStep: "intro" | "role" | "clinic" | "legal" | "team" | "sources" | "telegram" | "done";
	onboardingDraftMode: boolean;
	odontogramUseSurfaces: boolean;
	odontogramViewMode: "anatomical_svg" | "compact_clinical" | "classic_gost";
	version?: 1 | undefined;
	savedAt?: string | undefined;
};
export type UiPreferencesInputInput = {
	version?: 1 | undefined;
	uiLanguage?: "ru" | "en" | undefined;
	selectedWorkspaceRole?: "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator" | "registrar"
		| "doctor" | "senior_nurse" | "assistant" | "curator" | "call_center_operator" | "marketer" | "dental_technician" | undefined;
	selectedSpecialty?: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal" | undefined;
	selectedProtocolId?: string | null | undefined;
	selectedPatientId?: string | null | undefined;
	scheduleDoctorFilterId?: string | null | undefined;
	scheduleAssistantFilterId?: string | null | undefined;
	scheduleChairFilterId?: string | null | undefined;
	scheduleDefaultDoctorUserId?: string | null | undefined;
	scheduleDefaultAssistantUserId?: string | null | undefined;
	scheduleDefaultChairId?: string | null | undefined;
	scheduleStatusFilter?: "planned" | "confirmed" | "arrived" | "in_treatment" | "completed" | "cancelled" | "no_show" | "all" | undefined;
	scheduleDateFilter?: string | undefined;
	paymentMethod?: "cash" | "card" | "bank_transfer" | "online" | "insurance" | "family_wallet" | "split" | "certificate" | "other" | undefined;
	taxDocumentYear?: number | undefined;
	selectedDocumentKind?: "paid_medical_services_contract" | "completed_works_act" | "tax_deduction_certificate" | "informed_consent"
		| "procedure_specific_consent_packet" | "treatment_plan" | "treatment_plan_acceptance" | "anesthesia_consent_log"
		| "prescription_medication_order" | "personal_data_processing_consent" | "minor_legal_representative_consent" | "photo_video_consent"
		| "medical_intervention_refusal" | "treatment_cost_estimate" | "payment_invoice" | "payment_receipt" | "installment_payment_schedule"
		| "post_visit_recommendations" | "parent_memo" | "bravery_diploma" | "outpatient_medical_card_025u" | "dental_medical_card_043u"
		| "orthodontic_medical_card_043_1u" | "daily_dentist_diary_037u" | "summary_dentist_statement_039u" | "medical_record_extract"
		| "medical_record_copy_request" | "medical_document_release_receipt" | "xray_cbct_referral" | "radiation_dose_sheet" | "lab_work_order"
		| "visit_attendance_certificate" | "warranty_service_memo" | "payment_refund_correction_request" | "tax_deduction_application"
		| "legacy_tax_deduction_certificate" | "tax_deduction_registry" | "patient_intake_questionnaire" | undefined;
	taxApplicationForm?: "knd_1151156" | "legacy_2021_2023" | undefined;
	taxApplicationDeliveryChannel?: "pdf" | "other" | "paper" | "secure_link" | "email" | "portal" | undefined;
	paymentReceiptTaxSupportRequested?: boolean | undefined;
	documentIssueSignatureMode?: "paper_signed" | "simple_electronic_signature" | "enhanced_non_qualified_electronic_signature" | "qualified_electronic_signature" | undefined;
	documentIssueStaffFullName?: string | undefined;
	documentIssueStaffRole?: string | undefined;
	procedureConsentProcedureType?: "other" | "medical_intervention_refusal" | "veneers" | "implantation" | "sinus_lifting" | "bone_grafting"
		| "aligners" | "fixed_prosthetics" | "removable_prosthetics" | "deep_caries" | "superficial_medium_caries" | "pulpitis_endodontics"
		| "professional_hygiene" | "teeth_whitening" | "minor_general" | "xray_cbct" | "photoprotocol" | "egisz_refusal" | "warranty_policy"
		| "warranty_passport" | "somatic_health_questionnaire" | "xray_dose_load_sheet" | "therapy_endo_restoration" | "local_anesthesia"
		| "sedation" | "surgery_extraction" | "implantation_bone_graft" | "prosthetics" | "orthodontics" | "hygiene_whitening" | "periodontology"
		| undefined;
	postVisitCareTopic?: "other" | "implantation" | "local_anesthesia" | "prosthetics" | "orthodontics" | "periodontology" | "extraction"
		| "surgery_aftercare" | "fixation_aftercare" | "filling_restoration" | "endo" | "surgery" | "hygiene" | "whitening" | "retention"
		| undefined;
	pricelistSourceKind?: "text" | "ocr_text" | "photo_ocr" | "spreadsheet_copy" | "manual" | undefined;
	usePricelistAi?: boolean | undefined;
	recognitionKind?: "voice_transcription" | "visit_note_draft" | "image_summary" | "document_draft" | "paper_ocr" | undefined;
	recognitionTarget?: "document_draft" | "visit_note" | "patient_import" | "imaging_summary" | undefined;
	importSourceKind?: "csv_text" | "xlsx_copy" | "mis_export" | "image_ocr" | "voice_dictation" | "free_text" | undefined;
	documentIngestionTarget?: "smart_import" | "patients" | "imaging" | "pricelist" | "plain_text" | undefined;
	imagingImportSourceKind?: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist" | undefined;
	smartImportMode?: "patients" | "imaging" | "auto" | "mixed" | undefined;
	imagingKindFilter?: "all" | "other" | "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | undefined;
	dicomWebEndpointUrl?: string | undefined;
	ohifBaseUrl?: string | undefined;
	telegramBotConfigId?: string | undefined;
	telegramLinkSubjectType?: "patient" | "staff" | undefined;
	telegramLinkStaffId?: string | null | undefined;
	telegramOutboxStatusFilter?: "ready" | "all" | "needs_chat_link" | "blocked_by_policy" | "transport_not_ready" | "disabled" | "due" | undefined;
	telegramOutboxTemplateFilter?: "all" | "appointment_reminder" | "appointment_confirmation" | "payment_reminder_notice"
		| "document_ready_notice" | "tax_document_request_status" | "callback_request_received" | "post_visit_instruction_link"
		| "post_visit_checkup" | "recall_notice" | "review_request" | "staff_daily_digest" | undefined;
	onboardingDismissed?: boolean | undefined;
	onboardingDismissedAt?: string | null | undefined;
	onboardingStep?: "intro" | "role" | "clinic" | "legal" | "team" | "sources" | "telegram" | "done" | undefined;
	onboardingDraftMode?: boolean | undefined;
	odontogramUseSurfaces?: boolean | undefined;
	odontogramViewMode?: "anatomical_svg" | "compact_clinical" | "classic_gost" | undefined;
	savedAt?: string | undefined;
};

export const smartImportRequestSchema: z.ZodType<SmartImportRequest, z.ZodTypeDef, SmartImportRequestInput> = z.object({
	sourceName: z.string().trim().min(1).max(160).default("smart_import"),
	rawText: z.string().trim().min(1).max(120000),
	mode: smartImportModeSchema.default("auto"),
}).strict();

export type SmartImportRequest = { sourceName: string; rawText: string; mode: "patients" | "imaging" | "auto" | "mixed"; };
export type SmartImportRequestInput = {
	rawText: string;
	sourceName?: string | undefined;
	mode?: "patients" | "imaging" | "auto" | "mixed" | undefined;
};

export const smartImportLineKindSchema = z.enum([
	"patient",
	"imaging",
	"clinic",
	"legacy_source",
	"ignored",
]);

export type SmartImportLineKind = z.infer<typeof smartImportLineKindSchema>;

export const smartImportLineClassificationSchema: z.ZodType<SmartImportLineClassification> = z.object({
	lineNumber: z.number().int().positive(),
	kind: smartImportLineKindSchema,
	confidence: z.number().min(0).max(1),
	reason: z.string(),
	text: z.string(),
}).strict();

export type SmartImportLineClassification = {
	reason: string;
	confidence: number;
	text: string;
	lineNumber: number;
	kind: "imaging" | "patient" | "clinic" | "legacy_source" | "ignored";
};

export const smartImportClinicProfileSuggestionSchema: z.ZodType<SmartImportClinicProfileSuggestion> = z.object({
	fields: updateClinicProfileSchema.partial(),
	confidence: z.number().min(0).max(1),
	sourceLineNumbers: z.array(z.number().int().positive()),
	warnings: z.array(z.string()),
}).strict();

export type SmartImportClinicProfileSuggestion = {
	warnings: string[];
	confidence: number;
	fields: {
		phone?: string | null | undefined;
		email?: string | null | undefined;
		branchId?: string | null | undefined;
		clinicId?: string | null | undefined;
		clinicName?: string | undefined;
		legalName?: string | null | undefined;
		inn?: string | null | undefined;
		kpp?: string | null | undefined;
		ogrn?: string | null | undefined;
		address?: string | null | undefined;
		website?: string | null | undefined;
		medicalLicenseNumber?: string | null | undefined;
		medicalLicenseIssuedAt?: NullableDocumentDateLikeString;
		medicalLicenseIssuer?: string | null | undefined;
		bankDetails?: string | null | undefined;
		signatoryName?: string | null | undefined;
		signatoryTitle?: string | null | undefined;
		timezone?: string | undefined;
		defaultVisitMinutes?: number | undefined;
		scheduleDefaults?: ClinicScheduleDefaults | undefined;
		egiszEnabled?: boolean | undefined;
		egiszAutonomousMode?: boolean | undefined;
		logoUrl?: string | null | undefined;
		stampUrl?: string | null | undefined;
		currencyCode?: "RUB" | "KZT" | "BYN" | "UZS" | "AMD" | "KGS" | undefined;
		minorUnitDigits?: 0 | 2 | 3 | undefined;
		displayFractionDigits?: 0 | 2 | 3 | undefined;
		regulatoryProfile?: "custom" | "rf_323fz" | "kz_mz" | "by_mz" | "uz_mz" | "am_mz" | undefined;
	};
	sourceLineNumbers: number[];
};

export const smartImportPublicLookupTargetSchema: z.ZodType<SmartImportPublicLookupTarget> = z.object({
	kind: z.enum([
		"maps",
		"company_registry",
		"website_search",
		"medical_license_registry",
	]),
	title: z.string(),
	query: z.string(),
	url: z.string().url(),
	privacy: z.string(),
	nextAction: z.string(),
}).strict();

export type SmartImportPublicLookupTarget = {
	title: string;
	nextAction: string;
	kind: "maps" | "company_registry" | "website_search" | "medical_license_registry";
	query: string;
	url: string;
	privacy: string;
};

export const smartImportLegacySourceKindSchema = z.enum([
	"mis_database",
	"firebird_database",
	"access_database",
	"sqlite_database",
	"sql_dump",
	"spreadsheet_export",
	"csv_export",
	"archive_export",
	"pacs_dicom",
	"dicom_folder",
	"xray_image_archive",
	"vendor_imaging_system",
	"network_share",
	"unknown_legacy_source",
]);

export type SmartImportLegacySourceKind = z.infer<
	typeof smartImportLegacySourceKindSchema
>;

export const smartImportLegacySourceAutomationLevelSchema = z.enum([
	"ready_for_preview",
	"needs_file_upload",
	"needs_local_bridge",
	"manual_review",
]);

export type SmartImportLegacySourceAutomationLevel = z.infer<
	typeof smartImportLegacySourceAutomationLevelSchema
>;

export const smartImportLegacySourceSchema: z.ZodType<SmartImportLegacySource> = z.object({
	kind: smartImportLegacySourceKindSchema,
	title: z.string(),
	confidence: z.number().min(0).max(1),
	sourceRef: z.string().nullable(),
	safeSourceAlias: z.string().nullable(),
	evidence: z.array(z.string()),
	requiredArtifacts: z.array(z.string()),
	recommendedRoute: z.string(),
	automationLevel: smartImportLegacySourceAutomationLevelSchema,
	privacy: z.string(),
	nextAction: z.string(),
}).strict();

export type SmartImportLegacySource = {
	title: string;
	confidence: number;
	nextAction: string;
	kind: "mis_database" | "firebird_database" | "access_database" | "sqlite_database" | "sql_dump" | "spreadsheet_export" | "csv_export"
		| "archive_export" | "pacs_dicom" | "dicom_folder" | "xray_image_archive" | "vendor_imaging_system" | "network_share"
		| "unknown_legacy_source";
	privacy: string;
	sourceRef: string | null;
	safeSourceAlias: string | null;
	evidence: string[];
	requiredArtifacts: string[];
	recommendedRoute: string;
	automationLevel: "ready_for_preview" | "needs_file_upload" | "needs_local_bridge" | "manual_review";
};

export const smartImportMigrationPlanStepSchema: z.ZodType<SmartImportMigrationPlanStep> = z.object({
	id: z.string(),
	title: z.string(),
	status: z.enum(["ready", "review", "manual", "blocked"]),
	detail: z.string(),
	nextAction: z.string(),
}).strict();

export type SmartImportMigrationPlanStep = {
	status: "ready" | "blocked" | "review" | "manual";
	title: string;
	nextAction: string;
	id: string;
	detail: string;
};

export const smartImportMigrationPlanSchema: z.ZodType<SmartImportMigrationPlan> = z.object({
	coverage: z.object({
		patients: z.boolean(),
		imaging: z.boolean(),
		clinicProfile: z.boolean(),
		publicLookup: z.boolean(),
		legacySources: z.boolean(),
	}),
	steps: z.array(smartImportMigrationPlanStepSchema),
	privacyWarnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type SmartImportMigrationPlan = {
	nextAction: string;
	coverage: {
		patients: boolean;
		imaging: boolean;
		clinicProfile: boolean;
		publicLookup: boolean;
		legacySources: boolean;
	};
	steps: {
		status: "ready" | "blocked" | "review" | "manual";
		title: string;
		nextAction: string;
		id: string;
		detail: string;
	}[];
	privacyWarnings: string[];
};

export const smartImportPreviewResponseSchema: z.ZodType<SmartImportPreviewResponse> = z.object({
	sourceName: z.string(),
	totalLines: z.number().int().nonnegative(),
	patientRawText: z.string(),
	imagingRawText: z.string(),
	clinicRawText: z.string(),
	legacySourceRawText: z.string(),
	patientPreview: importPreviewResponseSchema,
	imagingPreview: imagingImportPreviewResponseSchema,
	clinicSuggestion: smartImportClinicProfileSuggestionSchema.nullable(),
	publicLookupTargets: z.array(smartImportPublicLookupTargetSchema),
	legacySources: z.array(smartImportLegacySourceSchema),
	migrationPlan: smartImportMigrationPlanSchema,
	lineClassifications: z.array(smartImportLineClassificationSchema),
	parserNotes: z.array(z.string()),
}).strict();

export type SmartImportPreviewResponse = {
	sourceName: string;
	parserNotes: string[];
	legacySources: {
		title: string;
		confidence: number;
		nextAction: string;
		kind: "mis_database" | "firebird_database" | "access_database" | "sqlite_database" | "sql_dump" | "spreadsheet_export" | "csv_export"
			| "archive_export" | "pacs_dicom" | "dicom_folder" | "xray_image_archive" | "vendor_imaging_system" | "network_share"
			| "unknown_legacy_source";
		privacy: string;
		sourceRef: string | null;
		safeSourceAlias: string | null;
		evidence: string[];
		requiredArtifacts: string[];
		recommendedRoute: string;
		automationLevel: "ready_for_preview" | "needs_file_upload" | "needs_local_bridge" | "manual_review";
	}[];
	totalLines: number;
	patientRawText: string;
	imagingRawText: string;
	clinicRawText: string;
	legacySourceRawText: string;
	patientPreview: {
		sourceName: string;
		totalRows: number;
		readyRows: number;
		warningRows: number;
		blockedRows: number;
		rows: {
			status: "ready" | "warning" | "blocked";
			rowNumber: number;
			fullName: string | null;
			phone: string | null;
			birthDate: string | null;
			notes: string | null;
			warnings: string[];
		}[];
	};
	imagingPreview: ImagingImportPreviewResponse;
	clinicSuggestion: {
		warnings: string[];
		confidence: number;
		fields: {
			phone?: string | null | undefined;
			email?: string | null | undefined;
			branchId?: string | null | undefined;
			clinicId?: string | null | undefined;
			clinicName?: string | undefined;
			legalName?: string | null | undefined;
			inn?: string | null | undefined;
			kpp?: string | null | undefined;
			ogrn?: string | null | undefined;
			address?: string | null | undefined;
			website?: string | null | undefined;
			medicalLicenseNumber?: string | null | undefined;
			medicalLicenseIssuedAt?: NullableDocumentDateLikeString;
			medicalLicenseIssuer?: string | null | undefined;
			bankDetails?: string | null | undefined;
			signatoryName?: string | null | undefined;
			signatoryTitle?: string | null | undefined;
			timezone?: string | undefined;
			defaultVisitMinutes?: number | undefined;
			scheduleDefaults?: ClinicScheduleDefaults | undefined;
			egiszEnabled?: boolean | undefined;
			egiszAutonomousMode?: boolean | undefined;
			logoUrl?: string | null | undefined;
			stampUrl?: string | null | undefined;
			currencyCode?: "RUB" | "KZT" | "BYN" | "UZS" | "AMD" | "KGS" | undefined;
			minorUnitDigits?: 0 | 2 | 3 | undefined;
			displayFractionDigits?: 0 | 2 | 3 | undefined;
			regulatoryProfile?: "custom" | "rf_323fz" | "kz_mz" | "by_mz" | "uz_mz" | "am_mz" | undefined;
		};
		sourceLineNumbers: number[];
	} | null;
	publicLookupTargets: {
		title: string;
		nextAction: string;
		kind: "maps" | "company_registry" | "website_search" | "medical_license_registry";
		query: string;
		url: string;
		privacy: string;
	}[];
	migrationPlan: {
		nextAction: string;
		coverage: {
			patients: boolean;
			imaging: boolean;
			clinicProfile: boolean;
			publicLookup: boolean;
			legacySources: boolean;
		};
		steps: {
			status: "ready" | "blocked" | "review" | "manual";
			title: string;
			nextAction: string;
			id: string;
			detail: string;
		}[];
		privacyWarnings: string[];
	};
	lineClassifications: {
		reason: string;
		confidence: number;
		text: string;
		lineNumber: number;
		kind: "imaging" | "patient" | "clinic" | "legacy_source" | "ignored";
	}[];
};

export const smartImportCommitResponseSchema: z.ZodType<SmartImportCommitResponse> = z.object({
	preview: smartImportPreviewResponseSchema,
	patientCommit: importCommitResponseSchema.nullable(),
	imagingCommit: imagingImportCommitResponseSchema.nullable(),
}).strict();

export type SmartImportCommitResponse = {
	preview: {
		sourceName: string;
		parserNotes: string[];
		legacySources: {
			title: string;
			confidence: number;
			nextAction: string;
			kind: "mis_database" | "firebird_database" | "access_database" | "sqlite_database" | "sql_dump" | "spreadsheet_export" | "csv_export"
				| "archive_export" | "pacs_dicom" | "dicom_folder" | "xray_image_archive" | "vendor_imaging_system" | "network_share"
				| "unknown_legacy_source";
			privacy: string;
			sourceRef: string | null;
			safeSourceAlias: string | null;
			evidence: string[];
			requiredArtifacts: string[];
			recommendedRoute: string;
			automationLevel: "ready_for_preview" | "needs_file_upload" | "needs_local_bridge" | "manual_review";
		}[];
		totalLines: number;
		patientRawText: string;
		imagingRawText: string;
		clinicRawText: string;
		legacySourceRawText: string;
		patientPreview: {
			sourceName: string;
			totalRows: number;
			readyRows: number;
			warningRows: number;
			blockedRows: number;
			rows: {
				status: "ready" | "warning" | "blocked";
				rowNumber: number;
				fullName: string | null;
				phone: string | null;
				birthDate: string | null;
				notes: string | null;
				warnings: string[];
			}[];
		};
		imagingPreview: ImagingImportPreviewResponse;
		clinicSuggestion: {
			warnings: string[];
			confidence: number;
			fields: {
				phone?: string | null | undefined;
				email?: string | null | undefined;
				branchId?: string | null | undefined;
				clinicId?: string | null | undefined;
				clinicName?: string | undefined;
				legalName?: string | null | undefined;
				inn?: string | null | undefined;
				kpp?: string | null | undefined;
				ogrn?: string | null | undefined;
				address?: string | null | undefined;
				website?: string | null | undefined;
				medicalLicenseNumber?: string | null | undefined;
				medicalLicenseIssuedAt?: NullableDocumentDateLikeString;
				medicalLicenseIssuer?: string | null | undefined;
				bankDetails?: string | null | undefined;
				signatoryName?: string | null | undefined;
				signatoryTitle?: string | null | undefined;
				timezone?: string | undefined;
				defaultVisitMinutes?: number | undefined;
				scheduleDefaults?: ClinicScheduleDefaults | undefined;
				egiszEnabled?: boolean | undefined;
				egiszAutonomousMode?: boolean | undefined;
				logoUrl?: string | null | undefined;
				stampUrl?: string | null | undefined;
				currencyCode?: "RUB" | "KZT" | "BYN" | "UZS" | "AMD" | "KGS" | undefined;
				minorUnitDigits?: 0 | 2 | 3 | undefined;
				displayFractionDigits?: 0 | 2 | 3 | undefined;
				regulatoryProfile?: "custom" | "rf_323fz" | "kz_mz" | "by_mz" | "uz_mz" | "am_mz" | undefined;
			};
			sourceLineNumbers: number[];
		} | null;
		publicLookupTargets: {
			title: string;
			nextAction: string;
			kind: "maps" | "company_registry" | "website_search" | "medical_license_registry";
			query: string;
			url: string;
			privacy: string;
		}[];
		migrationPlan: {
			nextAction: string;
			coverage: {
				patients: boolean;
				imaging: boolean;
				clinicProfile: boolean;
				publicLookup: boolean;
				legacySources: boolean;
			};
			steps: {
				status: "ready" | "blocked" | "review" | "manual";
				title: string;
				nextAction: string;
				id: string;
				detail: string;
			}[];
			privacyWarnings: string[];
		};
		lineClassifications: {
			reason: string;
			confidence: number;
			text: string;
			lineNumber: number;
			kind: "imaging" | "patient" | "clinic" | "legacy_source" | "ignored";
		}[];
	};
	patientCommit: {
		preview: {
			sourceName: string;
			totalRows: number;
			readyRows: number;
			warningRows: number;
			blockedRows: number;
			rows: {
				status: "ready" | "warning" | "blocked";
				rowNumber: number;
				fullName: string | null;
				phone: string | null;
				birthDate: string | null;
				notes: string | null;
				warnings: string[];
			}[];
		};
		importedCount: number;
		skippedCount: number;
		importedPatientIds: string[];
	} | null;
	imagingCommit: ImagingImportCommitResponse | null;
};

export const migrationLocalSourceDiscoveryRequestSchema: z.ZodType<MigrationLocalSourceDiscoveryRequest, z.ZodTypeDef, MigrationLocalSourceDiscoveryRequestInput> = z.object({
	rootPaths: z.array(z.string().min(1)).max(16).optional(),
	maxDepth: z.number().int().min(0).max(8).default(5),
	maxFolders: z.number().int().positive().max(5000).default(1600),
	maxFilesPerFolder: z.number().int().positive().max(500).default(160),
	maxCandidates: z.number().int().positive().max(80).default(18),
	includeWorkstationSignals: z.boolean().default(true),
	maxWorkstationSignals: z.number().int().nonnegative().max(80).default(24),
}).strict();

export type MigrationLocalSourceDiscoveryRequest = {
	maxDepth: number;
	maxFolders: number;
	maxFilesPerFolder: number;
	maxCandidates: number;
	includeWorkstationSignals: boolean;
	maxWorkstationSignals: number;
	rootPaths?: string[] | undefined;
};
export type MigrationLocalSourceDiscoveryRequestInput = {
	rootPaths?: string[] | undefined;
	maxDepth?: number | undefined;
	maxFolders?: number | undefined;
	maxFilesPerFolder?: number | undefined;
	maxCandidates?: number | undefined;
	includeWorkstationSignals?: boolean | undefined;
	maxWorkstationSignals?: number | undefined;
};

export const migrationLocalSourceDiscoveryCandidateSchema: z.ZodType<MigrationLocalSourceDiscoveryCandidate> = z.object({
	sourceRef: z.string(),
	safeDisplayName: z.string(),
	sourceKind: smartImportLegacySourceKindSchema,
	sourceLabel: z.string(),
	sourceFingerprint: z.string(),
	depth: z.number().int().nonnegative(),
	confidence: z.number().min(0).max(1),
	matchedFiles: z.number().int().nonnegative(),
	databaseFiles: z.number().int().nonnegative(),
	dumpFiles: z.number().int().nonnegative(),
	tableFiles: z.number().int().nonnegative(),
	archiveFiles: z.number().int().nonnegative(),
	dicomLikeFiles: z.number().int().nonnegative(),
	imageFiles: z.number().int().nonnegative(),
	hasDicomDir: z.boolean(),
	latestModifiedAt: z.string().nullable(),
	reasons: z.array(z.string()),
	warnings: z.array(z.string()),
	smartImportLine: z.string(),
}).strict();

export type MigrationLocalSourceDiscoveryCandidate = {
	sourceKind: "mis_database" | "firebird_database" | "access_database" | "sqlite_database" | "sql_dump" | "spreadsheet_export" | "csv_export"
		| "archive_export" | "pacs_dicom" | "dicom_folder" | "xray_image_archive" | "vendor_imaging_system" | "network_share"
		| "unknown_legacy_source";
	warnings: string[];
	confidence: number;
	sourceRef: string;
	safeDisplayName: string;
	sourceLabel: string;
	sourceFingerprint: string;
	depth: number;
	matchedFiles: number;
	databaseFiles: number;
	dumpFiles: number;
	tableFiles: number;
	archiveFiles: number;
	dicomLikeFiles: number;
	imageFiles: number;
	hasDicomDir: boolean;
	latestModifiedAt: string | null;
	reasons: string[];
	smartImportLine: string;
};

export const migrationLocalSourceDiscoveryResponseSchema: z.ZodType<MigrationLocalSourceDiscoveryResponse> = z.object({
	version: z.literal("dental-crm-migration-local-discovery-v1"),
	generatedAt: z.string(),
	roots: z.array(z.string()),
	scannedFolders: z.number().int().nonnegative(),
	candidates: z.array(migrationLocalSourceDiscoveryCandidateSchema),
	warnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type MigrationLocalSourceDiscoveryResponse = {
	warnings: string[];
	nextAction: string;
	version: "dental-crm-migration-local-discovery-v1";
	generatedAt: string;
	roots: string[];
	scannedFolders: number;
	candidates: {
		sourceKind: "mis_database" | "firebird_database" | "access_database" | "sqlite_database" | "sql_dump" | "spreadsheet_export"
			| "csv_export" | "archive_export" | "pacs_dicom" | "dicom_folder" | "xray_image_archive" | "vendor_imaging_system" | "network_share"
			| "unknown_legacy_source";
		warnings: string[];
		confidence: number;
		sourceRef: string;
		safeDisplayName: string;
		sourceLabel: string;
		sourceFingerprint: string;
		depth: number;
		matchedFiles: number;
		databaseFiles: number;
		dumpFiles: number;
		tableFiles: number;
		archiveFiles: number;
		dicomLikeFiles: number;
		imageFiles: number;
		hasDicomDir: boolean;
		latestModifiedAt: string | null;
		reasons: string[];
		smartImportLine: string;
	}[];
};

export const migrationLocalSourceWorkupRequestSchema: z.ZodType<MigrationLocalSourceWorkupRequest> = z.object({
	sourceRef: z.string().min(1),
	sourceKind: smartImportLegacySourceKindSchema.optional(),
	safeDisplayName: z.string().trim().max(160).optional(),
}).strict();

export type MigrationLocalSourceWorkupRequest = {
	sourceRef: string;
	sourceKind?: "mis_database" | "firebird_database" | "access_database" | "sqlite_database" | "sql_dump" | "spreadsheet_export"
		| "csv_export" | "archive_export" | "pacs_dicom" | "dicom_folder" | "xray_image_archive" | "vendor_imaging_system" | "network_share"
		| "unknown_legacy_source" | undefined;
	safeDisplayName?: string | undefined;
};

export const migrationExtractableEntitySchema = z.enum([
	"clinic_profile",
	"patients",
	"appointments",
	"visits",
	"payments",
	"documents",
	"service_catalog",
	"imaging",
	"dicom_series",
	"unknown",
]);

export type MigrationExtractableEntity = z.infer<
	typeof migrationExtractableEntitySchema
>;

export const migrationLocalSourceWorkupStepSchema: z.ZodType<MigrationLocalSourceWorkupStep> = z.object({
	id: z.string(),
	title: z.string(),
	status: z.enum(["ready", "needs_bridge", "manual", "blocked"]),
	detail: z.string(),
	actionLabel: z.string(),
}).strict();

export type MigrationLocalSourceWorkupStep = {
	status: "ready" | "blocked" | "manual" | "needs_bridge";
	title: string;
	id: string;
	detail: string;
	actionLabel: string;
};

export const migrationLocalSourceHandoffSchema: z.ZodType<MigrationLocalSourceHandoff> = z.object({
	title: z.string(),
	method: z.enum(["GET", "POST"]),
	endpoint: z.string(),
	payloadHint: z.string(),
	privacy: z.string(),
}).strict();

export type MigrationLocalSourceHandoff = { title: string; endpoint: string; privacy: string; method: "GET" | "POST"; payloadHint: string; };

export const migrationReadinessItemSchema: z.ZodType<MigrationReadinessItem> = z.object({
	id: z.string(),
	title: z.string(),
	status: z.enum(["ready", "warning", "blocked"]),
	owner: z.enum(["administrator", "doctor", "assistant", "system"]),
	detail: z.string(),
	nextAction: z.string(),
}).strict();

export type MigrationReadinessItem = {
	status: "ready" | "warning" | "blocked";
	title: string;
	nextAction: string;
	owner: "administrator" | "doctor" | "assistant" | "system";
	id: string;
	detail: string;
};
