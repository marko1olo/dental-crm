import { z } from "zod";
import type { DocumentIssueSignatureAttestation, DocumentReleaseJournalEntry, DocumentVoidAttestation, DocumentVoidAttestationInput } from "./paymentRefundAndGeneratedDocSchemas.js";
import type { ClinicSettings } from "./speechProviderSchemas.js";
import type {
	BillingSummary,
	ClinicalRule,
	ClinicalRuleEvaluation,
	ClinicalRuleSummary,
	CommunicationTemplate,
	ProtocolTemplate,
	ServiceCatalogItem,
	ServiceCatalogItemInput,
	ShiftIntelligence,
	TreatmentPlanScenario,
} from "./clinicSettingsSchemas.js";
import type { AppointmentReadiness, AppointmentReadinessInput, CommunicationSummary, RecommendedAction, ScheduleSuggestion, Visit, VisitCloseChecklist, VisitInput } from "./telegramAndReceiptSchemas.js";
import type { CommunicationEvent, CommunicationTask, CommunicationTaskInput } from "./communicationAndTasksSchemas.js";
import type { SpeechProvider } from "./aiAndEgiszSchemas.js";
import { clinicSettingsSchema, documentDateLikeStringSchema } from "./speechProviderSchemas.js";
import { medicalRecordCopyRequestFormatSchema } from "./labOrderAndSterilizationSchemas.js";
import { documentIssueSignatureAttestationSchema, documentReleaseJournalEntrySchema, documentStatusSchema, documentVoidAttestationSchema, generatedDocumentSchema } from "./paymentRefundAndGeneratedDocSchemas.js";
import { documentSourceStatusSchema } from "./documentMetaSchemas.js";
import { imagingSourceKindSchema, imagingStudyKindSchema, speechProviderSchema } from "./aiAndEgiszSchemas.js";
import {
	billingSummarySchema,
	clinicalRuleEvaluationSchema,
	clinicalRuleSchema,
	clinicalRuleSummarySchema,
	communicationTemplateSchema,
	protocolTemplateSchema,
	serviceCatalogItemSchema,
	shiftIntelligenceSchema,
	treatmentPlanItemSchema,
	treatmentPlanScenarioSchema,
} from "./clinicSettingsSchemas.js";
import { appointmentReadinessSchema, communicationSummarySchema, recommendedActionSchema, scheduleSuggestionSchema, visitCloseChecklistSchema, visitSchema } from "./telegramAndReceiptSchemas.js";
import { communicationEventSchema, communicationTaskSchema } from "./communicationAndTasksSchemas.js";
import { documentKindSchema } from "../documents/index.js";
import { patientInsightSchema, patientSchema } from "../patients/index.js";
import { appointmentSchema } from "../schedule/index.js";
import { paymentSchema } from "../fiscal/index.js";
import { invoiceSchema } from "../billing/invoiceContract.js";
import { kopecksToRubles, nonNegativeMoneyRubSchema, parseStrictFiniteNumber, rublesToKopecks } from "../money.js";
import { calculateItemDmsSplit } from "../insurance/dmsFranchiseEngine.js";
import type { MinimalLabOrderForSchedule } from "../lab/labScheduleIntegration.js";

export const documentChainSummarySchema: z.ZodType<DocumentChainSummary> = z
	.object({
		paidMedicalServicesContract: z
			.object({
				contractNumber: z.string().trim().min(1).max(120),
				contractDate: documentDateLikeStringSchema,
			})
			.optional(),
		medicalRecordCopyRequest: z
			.object({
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
			})
			.optional(),
	})
	.strict();

export type DocumentChainSummary = {
	paidMedicalServicesContract?: {
		contractNumber: string;
		contractDate: string;
	} | undefined;
	medicalRecordCopyRequest?: {
		requestedDocumentTypes: string[];
		requestedFormat: "paper" | "pdf" | "dicom_archive" | "secure_link" | "physical_media" | "other";
		recipientFullName: string;
		recipientIdentityDocument: string;
		recipientAuthority: string;
		periodStart?: string | null | undefined;
		periodEnd?: string | null | undefined;
		representativeAuthorityDocument?: string | null | undefined;
	} | undefined;
};

export const publicGeneratedDocumentSchema: z.ZodType<PublicGeneratedDocument, z.ZodTypeDef, PublicGeneratedDocumentInput> = generatedDocumentSchema
	.omit({
		storagePath: true,
		payload: true,
		taxPaymentSnapshot: true,
		taxXmlSourceSnapshot: true,
		taxXmlSnapshot: true,
	})
	.extend({ chainSummary: documentChainSummarySchema.nullable().optional() });

export type PublicGeneratedDocument = {
	status: "draft" | "issued" | "voided";
	id: string;
	organizationId: string;
	patientId: string;
	visitId: string | null;
	kind: "paid_medical_services_contract" | "completed_works_act" | "tax_deduction_certificate" | "informed_consent"
		| "procedure_specific_consent_packet" | "treatment_plan" | "treatment_plan_acceptance" | "anesthesia_consent_log"
		| "prescription_medication_order" | "personal_data_processing_consent" | "minor_legal_representative_consent" | "photo_video_consent"
		| "medical_intervention_refusal" | "treatment_cost_estimate" | "payment_invoice" | "payment_receipt" | "installment_payment_schedule"
		| "post_visit_recommendations" | "parent_memo" | "bravery_diploma" | "outpatient_medical_card_025u" | "dental_medical_card_043u"
		| "orthodontic_medical_card_043_1u" | "daily_dentist_diary_037u" | "summary_dentist_statement_039u" | "medical_record_extract"
		| "medical_record_copy_request" | "medical_document_release_receipt" | "xray_cbct_referral" | "radiation_dose_sheet" | "lab_work_order"
		| "visit_attendance_certificate" | "warranty_service_memo" | "payment_refund_correction_request" | "tax_deduction_application"
		| "legacy_tax_deduction_certificate" | "tax_deduction_registry" | "patient_intake_questionnaire";
	title: string;
	issuedAt: string | null;
	totalAmountRub: number | null;
	totalAmountKopecks?: number | null | undefined;
	taxYear?: number | null | undefined;
	taxPayerInn?: string | null | undefined;
	signatureAttestation?: DocumentIssueSignatureAttestation | null | undefined;
	voidAttestation?: DocumentVoidAttestation | null | undefined;
	releaseJournalEntry?: DocumentReleaseJournalEntry | null | undefined;
	issuedSnapshotSha256?: string | null | undefined;
	issuedSnapshotCreatedAt?: string | null | undefined;
	issuedByUserId?: string | null | undefined;
	voidedAt?: string | null | undefined;
	voidedByUserId?: string | null | undefined;
	signatureSvg?: string | null | undefined;
	cryptoSignaturePkcs7?: string | null | undefined;
	doctorSignaturePkcs7?: string | null | undefined;
	doctorCertSerial?: string | null | undefined;
	doctorCertSubject?: string | null | undefined;
	doctorSignedAt?: string | null | undefined;
	frozenPdfPath?: string | null | undefined;
	frozenPdfSha256?: string | null | undefined;
	frozenPdfSizeBytes?: number | null | undefined;
	stampedPdfPath?: string | null | undefined;
	stampedPdfSha256?: string | null | undefined;
	legalSignatureClass?: string | null | undefined;
	chainSummary?: {
		paidMedicalServicesContract?: {
			contractNumber: string;
			contractDate: string;
		} | undefined;
		medicalRecordCopyRequest?: {
			requestedDocumentTypes: string[];
			requestedFormat: "paper" | "pdf" | "dicom_archive" | "secure_link" | "physical_media" | "other";
			recipientFullName: string;
			recipientIdentityDocument: string;
			recipientAuthority: string;
			periodStart?: string | null | undefined;
			periodEnd?: string | null | undefined;
			representativeAuthorityDocument?: string | null | undefined;
		} | undefined;
	} | null | undefined;
};
export type PublicGeneratedDocumentInput = {
	status: "draft" | "issued" | "voided";
	id: string;
	organizationId: string;
	patientId: string;
	visitId: string | null;
	kind: "paid_medical_services_contract" | "completed_works_act" | "tax_deduction_certificate" | "informed_consent"
		| "procedure_specific_consent_packet" | "treatment_plan" | "treatment_plan_acceptance" | "anesthesia_consent_log"
		| "prescription_medication_order" | "personal_data_processing_consent" | "minor_legal_representative_consent" | "photo_video_consent"
		| "medical_intervention_refusal" | "treatment_cost_estimate" | "payment_invoice" | "payment_receipt" | "installment_payment_schedule"
		| "post_visit_recommendations" | "parent_memo" | "bravery_diploma" | "outpatient_medical_card_025u" | "dental_medical_card_043u"
		| "orthodontic_medical_card_043_1u" | "daily_dentist_diary_037u" | "summary_dentist_statement_039u" | "medical_record_extract"
		| "medical_record_copy_request" | "medical_document_release_receipt" | "xray_cbct_referral" | "radiation_dose_sheet" | "lab_work_order"
		| "visit_attendance_certificate" | "warranty_service_memo" | "payment_refund_correction_request" | "tax_deduction_application"
		| "legacy_tax_deduction_certificate" | "tax_deduction_registry" | "patient_intake_questionnaire";
	title: string;
	issuedAt: string | null;
	totalAmountRub: number | null;
	totalAmountKopecks?: number | null | undefined;
	taxYear?: number | null | undefined;
	taxPayerInn?: string | null | undefined;
	signatureAttestation?: DocumentIssueSignatureAttestation | null | undefined;
	voidAttestation?: DocumentVoidAttestationInput | null | undefined;
	releaseJournalEntry?: DocumentReleaseJournalEntry | null | undefined;
	issuedSnapshotSha256?: string | null | undefined;
	issuedSnapshotCreatedAt?: string | null | undefined;
	issuedByUserId?: string | null | undefined;
	voidedAt?: string | null | undefined;
	voidedByUserId?: string | null | undefined;
	signatureSvg?: string | null | undefined;
	cryptoSignaturePkcs7?: string | null | undefined;
	doctorSignaturePkcs7?: string | null | undefined;
	doctorCertSerial?: string | null | undefined;
	doctorCertSubject?: string | null | undefined;
	doctorSignedAt?: string | null | undefined;
	frozenPdfPath?: string | null | undefined;
	frozenPdfSha256?: string | null | undefined;
	frozenPdfSizeBytes?: number | null | undefined;
	stampedPdfPath?: string | null | undefined;
	stampedPdfSha256?: string | null | undefined;
	legalSignatureClass?: string | null | undefined;
	chainSummary?: {
		paidMedicalServicesContract?: {
			contractNumber: string;
			contractDate: string;
		} | undefined;
		medicalRecordCopyRequest?: {
			requestedDocumentTypes: string[];
			requestedFormat: "paper" | "pdf" | "dicom_archive" | "secure_link" | "physical_media" | "other";
			recipientFullName: string;
			recipientIdentityDocument: string;
			recipientAuthority: string;
			periodStart?: string | null | undefined;
			periodEnd?: string | null | undefined;
			representativeAuthorityDocument?: string | null | undefined;
		} | undefined;
	} | null | undefined;
};

export const documentAuditFactsSchema: z.ZodType<DocumentAuditFacts, z.ZodTypeDef, DocumentAuditFactsInput> = z.object({
	documentId: z.string().uuid(),
	organizationId: z.string().uuid(),
	patientId: z.string().uuid(),
	visitId: z.string().uuid().nullable(),
	kind: documentKindSchema,
	title: z.string(),
	status: documentStatusSchema,
	issuedAt: z.string().nullable(),
	issuedByUserId: z.string().uuid().nullable(),
	signatureAttestation: documentIssueSignatureAttestationSchema.nullable(),
	voidAttestation: documentVoidAttestationSchema.nullable(),
	releaseJournalEntry: documentReleaseJournalEntrySchema.nullable(),
	generatedAt: z.string(),
	snapshotSha256: z
		.string()
		.regex(/^[a-f0-9]{64}$/)
		.nullable(),
	snapshotCreatedAt: z.string().nullable(),
	immutableSnapshotReady: z.boolean(),
	canPreviewHtml: z.boolean(),
	canDownloadHtml: z.boolean(),
	canExportPdf: z.boolean(),
	canExportFnsXml: z.boolean(),
	htmlPreviewUrl: z.string(),
	htmlDownloadUrl: z.string().nullable(),
	pdfDownloadUrl: z.string().nullable(),
	taxXmlDownloadUrl: z.string().nullable(),
	taxXmlSourceSnapshotSha256: z
		.string()
		.regex(/^[a-f0-9]{64}$/)
		.nullable(),
	taxXmlSnapshotSha256: z
		.string()
		.regex(/^[a-f0-9]{64}$/)
		.nullable(),
	taxXmlSnapshotCreatedAt: z.string().nullable(),
	taxXmlOfficialValidationStatus: z.enum([
		"not_applicable",
		"external_validation_required",
	]),
	taxXmlOfficialValidationNote: z.string().nullable(),
	sourceStatus: documentSourceStatusSchema,
	sourceAuthority: z.string(),
	sourceReference: z.string(),
	sourceNote: z.string(),
	sourceCheckedAt: z.string(),
	sourceUrls: z.array(z.string().url()),
	blockers: z.array(z.string()),
	warnings: z.array(z.string()),
	cryptoSignaturePkcs7: z.string().nullable().optional(),
	doctorCertSerial: z.string().nullable().optional(),
	doctorCertSubject: z.string().nullable().optional(),
	doctorSignedAt: z.string().nullable().optional(),
}).strict();

export type DocumentAuditFacts = {
	status: "draft" | "issued" | "voided";
	organizationId: string;
	patientId: string;
	visitId: string | null;
	kind: "paid_medical_services_contract" | "completed_works_act" | "tax_deduction_certificate" | "informed_consent"
		| "procedure_specific_consent_packet" | "treatment_plan" | "treatment_plan_acceptance" | "anesthesia_consent_log"
		| "prescription_medication_order" | "personal_data_processing_consent" | "minor_legal_representative_consent" | "photo_video_consent"
		| "medical_intervention_refusal" | "treatment_cost_estimate" | "payment_invoice" | "payment_receipt" | "installment_payment_schedule"
		| "post_visit_recommendations" | "parent_memo" | "bravery_diploma" | "outpatient_medical_card_025u" | "dental_medical_card_043u"
		| "orthodontic_medical_card_043_1u" | "daily_dentist_diary_037u" | "summary_dentist_statement_039u" | "medical_record_extract"
		| "medical_record_copy_request" | "medical_document_release_receipt" | "xray_cbct_referral" | "radiation_dose_sheet" | "lab_work_order"
		| "visit_attendance_certificate" | "warranty_service_memo" | "payment_refund_correction_request" | "tax_deduction_application"
		| "legacy_tax_deduction_certificate" | "tax_deduction_registry" | "patient_intake_questionnaire";
	title: string;
	issuedAt: string | null;
	documentId: string;
	signatureAttestation: DocumentIssueSignatureAttestation | null;
	voidAttestation: DocumentVoidAttestation | null;
	releaseJournalEntry: DocumentReleaseJournalEntry | null;
	issuedByUserId: string | null;
	generatedAt: string;
	snapshotSha256: string | null;
	snapshotCreatedAt: string | null;
	immutableSnapshotReady: boolean;
	canPreviewHtml: boolean;
	canDownloadHtml: boolean;
	canExportPdf: boolean;
	canExportFnsXml: boolean;
	htmlPreviewUrl: string;
	htmlDownloadUrl: string | null;
	pdfDownloadUrl: string | null;
	taxXmlDownloadUrl: string | null;
	taxXmlSourceSnapshotSha256: string | null;
	taxXmlSnapshotSha256: string | null;
	taxXmlSnapshotCreatedAt: string | null;
	taxXmlOfficialValidationStatus: "not_applicable" | "external_validation_required";
	taxXmlOfficialValidationNote: string | null;
	sourceStatus: "official_form" | "official_workflow" | "clinic_template" | "internal_register";
	sourceAuthority: string;
	sourceReference: string;
	sourceNote: string;
	sourceCheckedAt: string;
	sourceUrls: string[];
	blockers: string[];
	warnings: string[];
	cryptoSignaturePkcs7?: string | null | undefined;
	doctorCertSerial?: string | null | undefined;
	doctorCertSubject?: string | null | undefined;
	doctorSignedAt?: string | null | undefined;
};
export type DocumentAuditFactsInput = {
	status: "draft" | "issued" | "voided";
	organizationId: string;
	patientId: string;
	visitId: string | null;
	kind: "paid_medical_services_contract" | "completed_works_act" | "tax_deduction_certificate" | "informed_consent"
		| "procedure_specific_consent_packet" | "treatment_plan" | "treatment_plan_acceptance" | "anesthesia_consent_log"
		| "prescription_medication_order" | "personal_data_processing_consent" | "minor_legal_representative_consent" | "photo_video_consent"
		| "medical_intervention_refusal" | "treatment_cost_estimate" | "payment_invoice" | "payment_receipt" | "installment_payment_schedule"
		| "post_visit_recommendations" | "parent_memo" | "bravery_diploma" | "outpatient_medical_card_025u" | "dental_medical_card_043u"
		| "orthodontic_medical_card_043_1u" | "daily_dentist_diary_037u" | "summary_dentist_statement_039u" | "medical_record_extract"
		| "medical_record_copy_request" | "medical_document_release_receipt" | "xray_cbct_referral" | "radiation_dose_sheet" | "lab_work_order"
		| "visit_attendance_certificate" | "warranty_service_memo" | "payment_refund_correction_request" | "tax_deduction_application"
		| "legacy_tax_deduction_certificate" | "tax_deduction_registry" | "patient_intake_questionnaire";
	title: string;
	issuedAt: string | null;
	documentId: string;
	signatureAttestation: DocumentIssueSignatureAttestation | null;
	voidAttestation: DocumentVoidAttestationInput | null;
	releaseJournalEntry: DocumentReleaseJournalEntry | null;
	issuedByUserId: string | null;
	generatedAt: string;
	snapshotSha256: string | null;
	snapshotCreatedAt: string | null;
	immutableSnapshotReady: boolean;
	canPreviewHtml: boolean;
	canDownloadHtml: boolean;
	canExportPdf: boolean;
	canExportFnsXml: boolean;
	htmlPreviewUrl: string;
	htmlDownloadUrl: string | null;
	pdfDownloadUrl: string | null;
	taxXmlDownloadUrl: string | null;
	taxXmlSourceSnapshotSha256: string | null;
	taxXmlSnapshotSha256: string | null;
	taxXmlSnapshotCreatedAt: string | null;
	taxXmlOfficialValidationStatus: "not_applicable" | "external_validation_required";
	taxXmlOfficialValidationNote: string | null;
	sourceStatus: "official_form" | "official_workflow" | "clinic_template" | "internal_register";
	sourceAuthority: string;
	sourceReference: string;
	sourceNote: string;
	sourceCheckedAt: string;
	sourceUrls: string[];
	blockers: string[];
	warnings: string[];
	cryptoSignaturePkcs7?: string | null | undefined;
	doctorCertSerial?: string | null | undefined;
	doctorCertSubject?: string | null | undefined;
	doctorSignedAt?: string | null | undefined;
};

export const imagingStudyBindingStatusSchema = z.enum([
	"auto_bound",
	"manual_bound",
	"pending_review",
	"unassigned",
]);

export type ImagingStudyBindingStatus = z.infer<
	typeof imagingStudyBindingStatusSchema
>;

export const imagingStudyStatusSchema = z.enum([
	"available",
	"needs_review",
	"failed",
]);

export type ImagingStudyStatus = z.infer<typeof imagingStudyStatusSchema>;

export const imagingStudySchema = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	patientId: z.string().uuid().nullable(),
	visitId: z.string().uuid().nullable(),
	doctorId: z.string().uuid().nullable().optional(),
	kind: imagingStudyKindSchema,
	title: z.string(),
	toothCode: z.string().nullable(),
	region: z.string().nullable(),
	capturedAt: z.string(),
	sourceKind: imagingSourceKindSchema,
	sourceName: z.string(),
	storagePath: z.string().nullable().optional(),
	dicomStudyUid: z.string().nullable().optional(),
	studyInstanceUid: z.string().nullable().optional(),
	seriesInstanceUid: z.string().nullable().optional(),
	archivePath: z.string().nullable().optional(),
	unpackedFolderPath: z.string().nullable().optional(),
	modality: z.string().nullable().optional(),
	seriesDescription: z.string().nullable().optional(),
	studyDate: z.string().nullable().optional(),
	sliceCount: z.number().int().nullable().optional(),
	dimensions: z.string().nullable().optional(),
	voxelSpacing: z.string().nullable().optional(),
	fileSizeBytes: z.number().int().nullable().optional(),
	bindingStatus: imagingStudyBindingStatusSchema.optional(),
	bindingConfidence: z.number().int().min(0).max(100).optional(),
	dicomPatientName: z.string().nullable().optional(),
	dicomPatientId: z.string().nullable().optional(),
	dicomBirthDate: z.string().nullable().optional(),
	patientFullName: z.string().nullable().optional(),
	status: imagingStudyStatusSchema,
	aiSummary: z.string().nullable(),
	doseMsv: z.number().nullable().optional(),
	effectiveDoseMsv: z.number().nullable().optional(),
	previewUrl: z.string(),
	viewerUrl: z.string().nullable(),
}).strict();

export type ImagingStudy = z.infer<typeof imagingStudySchema>;

export const importBatchSchema: z.ZodType<ImportBatch> = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	sourceName: z.string(),
	status: z.enum(["previewed", "completed", "completed_with_skips", "failed"]),
	totalRows: z.number().int().nonnegative(),
	importedRows: z.number().int().nonnegative(),
	skippedRows: z.number().int().nonnegative(),
	warningRows: z.number().int().nonnegative(),
	blockedRows: z.number().int().nonnegative(),
	createdAt: z.string(),
}).strict();

export type ImportBatch = {
	status: "previewed" | "completed" | "completed_with_skips" | "failed";
	id: string;
	organizationId: string;
	createdAt: string;
	sourceName: string;
	totalRows: number;
	importedRows: number;
	skippedRows: number;
	warningRows: number;
	blockedRows: number;
};

export const auditEventSchema: z.ZodType<AuditEvent> = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	actorUserId: z.string().uuid().nullable(),
	actorName: z.string().nullable().optional(),
	actorRole: z.string().nullable().optional(),
	entityType: z.string(),
	entityId: z.string(),
	action: z.string(),
	reason: z.string().nullable(),
	ipAddress: z.string().nullable().optional(),
	details: z.record(z.unknown()).nullable().optional(),
	meta: z.record(z.unknown()).nullable().optional(),
	oldState: z.record(z.unknown()).nullable().optional(),
	newState: z.record(z.unknown()).nullable().optional(),
	amountKopecks: z.union([z.number().finite(), z.string().regex(/^-?\d+$/)]).nullable().optional(),
	discountPercent: z.number().finite().nullable().optional(),
	createdAt: z.string(),
}).strict();

export type AuditEvent = {
	id: string;
	organizationId: string;
	createdAt: string;
	actorUserId: string | null;
	entityType: string;
	entityId: string;
	action: string;
	reason: string | null;
	actorName?: string | null | undefined;
	actorRole?: string | null | undefined;
	ipAddress?: string | null | undefined;
	details?: Record<string, unknown> | null | undefined;
	meta?: Record<string, unknown> | null | undefined;
	oldState?: Record<string, unknown> | null | undefined;
	newState?: Record<string, unknown> | null | undefined;
	amountKopecks?: number | string | null | undefined;
	discountPercent?: number | null | undefined;
};

export const insuranceContractSchema: z.ZodType<InsuranceContract, z.ZodTypeDef, InsuranceContractInput> = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	companyName: z.string().trim().min(1),
	policyNumberMask: z.string().trim().nullable().optional(),
	coverageTherapyPct: z.number().min(0).max(100),
	coverageSurgeryPct: z.number().min(0).max(100),
	coverageOrthoPct: z.number().min(0).max(100),
	coverageHygienePct: z.number().min(0).max(100),
	annualLimitRub: z.number().min(0).nullable().optional(),
	isActive: z.boolean().default(true),
	createdAt: z.string().or(z.date()).optional(),
}).strict();

export type InsuranceContract = {
	id: string;
	organizationId: string;
	companyName: string;
	coverageTherapyPct: number;
	coverageSurgeryPct: number;
	coverageOrthoPct: number;
	coverageHygienePct: number;
	isActive: boolean;
	createdAt?: string | Date | undefined;
	policyNumberMask?: string | null | undefined;
	annualLimitRub?: number | null | undefined;
};
export type InsuranceContractInput = {
	id: string;
	organizationId: string;
	companyName: string;
	coverageTherapyPct: number;
	coverageSurgeryPct: number;
	coverageOrthoPct: number;
	coverageHygienePct: number;
	createdAt?: string | Date | undefined;
	policyNumberMask?: string | null | undefined;
	annualLimitRub?: number | null | undefined;
	isActive?: boolean | undefined;
};

export type DashboardSchemaData = {
	payments: {
		status: "voided" | "planned" | "paid" | "refunded";
		id: string;
		organizationId: string;
		patientId: string;
		visitId: string | null;
		createdAt: string;
		documentId: string | null;
		amountRub: number;
		method: "other" | "cash" | "card" | "bank_transfer" | "online" | "insurance" | "family_wallet" | "split" | "certificate";
		paidAt: string | null;
		note: string | null;
		fiscalReceiptNumber?: string | null | undefined;
		fiscalReceiptIssuedAt?: string | null | undefined;
		fiscalReceiptUrl?: string | null | undefined;
		taxDeductionCode?: "1" | "2" | null | undefined;
		fiscalReceipt?: {
			fn?: string | null | undefined;
			fd?: string | null | undefined;
			fpd?: string | null | undefined;
			cashierName?: string | null | undefined;
			receiptUrl?: string | null | undefined;
			operationType?: "income" | "income_return" | "expense" | "expense_return" | null | undefined;
			calculationMethod?: "full_prepayment" | "prepayment" | "partial_prepayment" | "advance" | "advance_offset" | "full_payment"
				| "full_settlement" | "partial_payment_and_credit" | "credit_handover" | "credit" | "credit_payment" | "credit_settlement" | null
				| undefined;
			calculationSubject?: "other" | "commodity" | "goods" | "job" | "service" | "payment" | "agency_fee" | "composite"
				| "excisable_goods_with_marking" | "excisable_goods_without_marking" | "goods_with_marking" | "goods_without_marking" | null
				| undefined;
			quantityMeasure?: number | null | undefined;
			advancePaymentRub?: number | null | undefined;
			cashKopecks?: number | null | undefined;
			cardKopecks?: number | null | undefined;
			sbpKopecks?: number | null | undefined;
			electronicKopecks?: number | null | undefined;
			advanceOffsetKopecks?: number | null | undefined;
			depositKopecks?: number | null | undefined;
			dmsKopecks?: number | null | undefined;
			refundedInPlace?: boolean | null | undefined;
			isPersonalAdvanceOffset?: boolean | null | undefined;
			isPersonalAdvanceTopup?: boolean | null | undefined;
			isFamilyWallet?: boolean | null | undefined;
			refundedItemIds?: string[] | null | undefined;
			items?: z.objectOutputType<{
				name: z.ZodOptional<z.ZodString>;
				quantity: z.ZodOptional<z.ZodNumber>;
				priceKopecks: z.ZodOptional<z.ZodNumber>;
				amountKopecks: z.ZodOptional<z.ZodNumber>;
				subject: z.ZodOptional<z.ZodString>;
				paymentSubject: z.ZodOptional<z.ZodString>;
				method: z.ZodOptional<z.ZodString>;
				vatRate: z.ZodOptional<z.ZodString>;
				measure: z.ZodOptional<z.ZodString>;
				fiscalCategory: z.ZodOptional<z.ZodString>;
				code804n: z.ZodOptional<z.ZodString>;
				taxDeductionCode: z.ZodOptional<z.ZodString>;
				isMedicalTaxDeductible: z.ZodOptional<z.ZodBoolean>;
			}, z.ZodTypeAny, "passthrough">[] | null | undefined;
		} | null | undefined;
		clientMutationId?: string | null | undefined;
		payerFullName?: string | null | undefined;
		payerInn?: string | null | undefined;
		payerBirthDate?: string | null | undefined;
		payerIdentityDocument?: string | null | undefined;
		payerRelationship?: string | null | undefined;
	}[];
	clinicName: string;
	todayIso: string;
	clinicSettings: ClinicSettings;
	shiftIntelligence: ShiftIntelligence;
	patients: {
		status: "active" | "archived";
		id: string;
		organizationId: string;
		createdAt: string;
		notes: string | null;
		fullName: string;
		birthDate: string | null;
		gender: "other" | "male" | "female" | null;
		phone: string | null;
		email: string | null;
		updatedAt: string;
		administrativeProfile: {
			legalRepresentativeFullName: string | null;
			gender: "other" | "male" | "female" | null;
			identityDocument: string | null;
			taxpayerInn: string | null;
			registrationAddress: string | null;
			residentialAddress: string | null;
			insurancePolicyNumber: string | null;
			snils: string | null;
			legalRepresentativeRelationship: string | null;
			legalRepresentativeIdentityDocument: string | null;
			legalRepresentativePhone: string | null;
			preferredDocumentRecipient: string | null;
			preferredAppointmentWeekdays: number[];
			preferredAppointmentStart: string | null;
			preferredAppointmentEnd: string | null;
			preferredAppointmentNote: string | null;
			dataProcessingBasisNote: string | null;
			orthodonticProgress: string | Record<string, unknown> | null;
			loyaltyTier: "standard" | "silver" | "gold" | "platinum" | null;
			curatorId: string | null;
			curatorFullName: string | null;
			curatorAssignedAt: string | null;
			curatorFunnelStage: "prepayment" | "completed" | "consultation" | "plan_negotiation" | "treatment_start" | null;
			curatorCommissionPercent: number | null;
			curatorNotes: string | null;
			curatorNextContactDate: string | null;
			curatorStageUpdatedAt: string | null;
			curatorPlanStages: Record<string, {
				stage: "prepayment" | "completed" | "consultation" | "plan_negotiation" | "treatment_start";
				updatedAt: string;
				notes?: string | null | undefined;
				curatorId?: string | null | undefined;
			}> | null;
			insuranceContractId: string | null;
			isAnonymous?: boolean | null | undefined;
			anonymousCode?: string | null | undefined;
			dmsInsuranceCompany?: string | null | undefined;
			dmsPolicyNumber?: string | null | undefined;
			dmsGuaranteeLetterNumber?: string | null | undefined;
			dmsCoverageLimitKopecks?: number | null | undefined;
			familyRelation?: string | null | undefined;
			preferredLocale?: "ru-RU" | "en-US" | "kk-KZ" | "uz-Latn-UZ" | "de-DE" | "es-ES" | "ar-AE" | null | undefined;
			consentSignatures?: Record<string, unknown> | null | undefined;
			clinicalSafetyProfile?: Record<string, unknown> | null | undefined;
			utmSource?: string | null | undefined;
			utmMedium?: string | null | undefined;
			utmCampaign?: string | null | undefined;
			utmContent?: string | null | undefined;
			utmTerm?: string | null | undefined;
			leadSource?: string | null | undefined;
			advertisingSource?: string | null | undefined;
			telegramUserId?: string | null | undefined;
			telegramUsername?: string | null | undefined;
			portalSessionRevokedAt?: string | null | undefined;
			selectedTreatmentTier?: string | null | undefined;
			treatmentTierSelectedAt?: string | null | undefined;
			treatmentPlanApprovals?: Record<string, unknown> | null | undefined;
			somaticQuestionnaire?: Record<string, unknown> | null | undefined;
			somaticRiskProfile?: Record<string, unknown> | null | undefined;
			somaticAlerts?: unknown[] | null | undefined;
			somaticRiskLevel?: string | null | undefined;
			somaticUpdatedAt?: string | null | undefined;
			legacyExternalId?: string | null | undefined;
			legacyCardNumber?: string | null | undefined;
			legacyMetadata?: Record<string, string> | null | undefined;
			discountPercent?: number | null | undefined;
			referralSource?: string | null | undefined;
			allergies?: string | null | undefined;
			chronicConditions?: string | null | undefined;
			needsProfileCompletion?: boolean | null | undefined;
		} | null;
		balanceRub: number;
		balanceKopecks: number;
		phoneMasked?: string | null | undefined;
		phoneRevealed?: boolean | undefined;
		weightKg?: number | null | undefined;
		isAnonymous?: boolean | null | undefined;
		anonymousCode?: string | null | undefined;
		allergies?: string | string[] | null | undefined;
		debtRub?: number | undefined;
		debtKopecks?: number | undefined;
		familyGroupId?: string | null | undefined;
		mergedIntoPatientId?: string | null | undefined;
		diagnosis?: string | null | undefined;
		emr_records?: unknown[] | null | undefined;
		odontogram?: Record<string, unknown> | null | undefined;
		clinicalNotes?: string | null | undefined;
		mkb10?: string | null | undefined;
		somaticNotes?: string | null | undefined;
	}[];
	patientInsights: {
		patientId: string;
		riskLevel: "low" | "high" | "watch";
		riskReasons: string[];
		nextBestAction: string;
		recallDueAt: string | null;
		balanceDueRub: number;
		openTasks: number;
		missingDocumentKinds: ("paid_medical_services_contract" | "completed_works_act" | "tax_deduction_certificate" | "informed_consent"
			| "procedure_specific_consent_packet" | "treatment_plan" | "treatment_plan_acceptance" | "anesthesia_consent_log"
			| "prescription_medication_order" | "personal_data_processing_consent" | "minor_legal_representative_consent" | "photo_video_consent"
			| "medical_intervention_refusal" | "treatment_cost_estimate" | "payment_invoice" | "payment_receipt" | "installment_payment_schedule"
			| "post_visit_recommendations" | "parent_memo" | "bravery_diploma" | "outpatient_medical_card_025u" | "dental_medical_card_043u"
			| "orthodontic_medical_card_043_1u" | "daily_dentist_diary_037u" | "summary_dentist_statement_039u" | "medical_record_extract"
			| "medical_record_copy_request" | "medical_document_release_receipt" | "xray_cbct_referral" | "radiation_dose_sheet" | "lab_work_order"
			| "visit_attendance_certificate" | "warranty_service_memo" | "payment_refund_correction_request" | "tax_deduction_application"
			| "legacy_tax_deduction_certificate" | "tax_deduction_registry" | "patient_intake_questionnaire")[];
		clinicalFlags: string[];
		adminFlags: string[];
		lastActivityAt: string | null;
	}[];
	recommendedActions: RecommendedAction[];
	appointments: {
		status: "planned" | "completed" | "confirmed" | "arrived" | "in_treatment" | "cancelled" | "no_show";
		id: string;
		organizationId: string;
		patientId: string | null;
		reason: string | null;
		doctorUserId: string | null;
		chairId: string | null;
		startsAt: string;
		endsAt: string;
		comment: string | null;
		createdAt?: string | Date | null | undefined;
		toothNumber?: number | null | undefined;
		assistantUserId?: string | null | undefined;
		parentAppointmentId?: string | null | undefined;
		stageIndex?: number | null | undefined;
		clinicalStage?: string | null | undefined;
		diagnosisMkb10?: string | null | undefined;
		treatmentPlanId?: string | null | undefined;
		stageId?: string | null | undefined;
		isCito?: boolean | undefined;
		cito?: boolean | undefined;
		rebookingSourceVisitId?: string | null | undefined;
		rebookingDeltaMinutes?: number | null | undefined;
		attributedRole?: string | null | undefined;
		attributedUserId?: string | null | undefined;
		attributionReason?: string | null | undefined;
		labOrder?: {
			id: string;
			status?: string | null | undefined;
			patientId?: string | null | undefined;
			stage?: string | null | undefined;
			orderNumber?: string | null | undefined;
			toothFdi?: string | number | null | undefined;
			workType?: string | null | undefined;
			material?: string | null | undefined;
			colorVita?: string | null | undefined;
			dueDate?: string | null | undefined;
			priceRub?: number | null | undefined;
		} | null | undefined;
	}[];
	appointmentReadiness: AppointmentReadiness[];
	scheduleSuggestions: ScheduleSuggestion[];
	activeVisit: Visit | null;
	visitCloseChecklist: VisitCloseChecklist;
	documents: {
		status: "draft" | "issued" | "voided";
		id: string;
		organizationId: string;
		patientId: string;
		visitId: string | null;
		kind: "paid_medical_services_contract" | "completed_works_act" | "tax_deduction_certificate" | "informed_consent"
			| "procedure_specific_consent_packet" | "treatment_plan" | "treatment_plan_acceptance" | "anesthesia_consent_log"
			| "prescription_medication_order" | "personal_data_processing_consent" | "minor_legal_representative_consent" | "photo_video_consent"
			| "medical_intervention_refusal" | "treatment_cost_estimate" | "payment_invoice" | "payment_receipt" | "installment_payment_schedule"
			| "post_visit_recommendations" | "parent_memo" | "bravery_diploma" | "outpatient_medical_card_025u" | "dental_medical_card_043u"
			| "orthodontic_medical_card_043_1u" | "daily_dentist_diary_037u" | "summary_dentist_statement_039u" | "medical_record_extract"
			| "medical_record_copy_request" | "medical_document_release_receipt" | "xray_cbct_referral" | "radiation_dose_sheet" | "lab_work_order"
			| "visit_attendance_certificate" | "warranty_service_memo" | "payment_refund_correction_request" | "tax_deduction_application"
			| "legacy_tax_deduction_certificate" | "tax_deduction_registry" | "patient_intake_questionnaire";
		title: string;
		issuedAt: string | null;
		totalAmountRub: number | null;
		totalAmountKopecks?: number | null | undefined;
		taxYear?: number | null | undefined;
		taxPayerInn?: string | null | undefined;
		signatureAttestation?: DocumentIssueSignatureAttestation | null | undefined;
		voidAttestation?: DocumentVoidAttestation | null | undefined;
		releaseJournalEntry?: DocumentReleaseJournalEntry | null | undefined;
		issuedSnapshotSha256?: string | null | undefined;
		issuedSnapshotCreatedAt?: string | null | undefined;
		issuedByUserId?: string | null | undefined;
		voidedAt?: string | null | undefined;
		voidedByUserId?: string | null | undefined;
		signatureSvg?: string | null | undefined;
		cryptoSignaturePkcs7?: string | null | undefined;
		doctorSignaturePkcs7?: string | null | undefined;
		doctorCertSerial?: string | null | undefined;
		doctorCertSubject?: string | null | undefined;
		doctorSignedAt?: string | null | undefined;
		frozenPdfPath?: string | null | undefined;
		frozenPdfSha256?: string | null | undefined;
		frozenPdfSizeBytes?: number | null | undefined;
		stampedPdfPath?: string | null | undefined;
		stampedPdfSha256?: string | null | undefined;
		legalSignatureClass?: string | null | undefined;
		chainSummary?: {
			paidMedicalServicesContract?: {
				contractNumber: string;
				contractDate: string;
			} | undefined;
			medicalRecordCopyRequest?: {
				requestedDocumentTypes: string[];
				requestedFormat: "paper" | "pdf" | "dicom_archive" | "secure_link" | "physical_media" | "other";
				recipientFullName: string;
				recipientIdentityDocument: string;
				recipientAuthority: string;
				periodStart?: string | null | undefined;
				periodEnd?: string | null | undefined;
				representativeAuthorityDocument?: string | null | undefined;
			} | undefined;
		} | null | undefined;
	}[];
	imagingStudies: {
		status: "failed" | "available" | "needs_review";
		id: string;
		organizationId: string;
		patientId: string | null;
		visitId: string | null;
		kind: "other" | "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo";
		title: string;
		sourceName: string;
		toothCode: string | null;
		region: string | null;
		capturedAt: string;
		sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
		aiSummary: string | null;
		previewUrl: string;
		viewerUrl: string | null;
		patientFullName?: string | null | undefined;
		studyDate?: string | null | undefined;
		effectiveDoseMsv?: number | null | undefined;
		storagePath?: string | null | undefined;
		doctorId?: string | null | undefined;
		dicomStudyUid?: string | null | undefined;
		studyInstanceUid?: string | null | undefined;
		seriesInstanceUid?: string | null | undefined;
		archivePath?: string | null | undefined;
		unpackedFolderPath?: string | null | undefined;
		modality?: string | null | undefined;
		seriesDescription?: string | null | undefined;
		sliceCount?: number | null | undefined;
		dimensions?: string | null | undefined;
		voxelSpacing?: string | null | undefined;
		fileSizeBytes?: number | null | undefined;
		bindingStatus?: "auto_bound" | "manual_bound" | "pending_review" | "unassigned" | undefined;
		bindingConfidence?: number | undefined;
		dicomPatientName?: string | null | undefined;
		dicomPatientId?: string | null | undefined;
		dicomBirthDate?: string | null | undefined;
		doseMsv?: number | null | undefined;
	}[];
	protocolTemplates: ProtocolTemplate[];
	serviceCatalog: ServiceCatalogItem[];
	treatmentPlanItems: {
		status: "completed" | "cancelled" | "proposed" | "approved" | "in_progress";
		id: string;
		organizationId: string;
		patientId: string;
		visitId: string | null;
		quantity: number;
		notes: string | null;
		toothCode: string | null;
		serviceId: string;
		snapshotServiceName: string;
		unitPriceRub: number;
		discountRub: number;
		plannedDoctorUserId: string | null;
		plannedChairId: string | null;
		snapshotServiceCategory?: "other" | "consultation" | "documents" | "therapy" | "surgery" | "prosthetics" | "orthodontics" | "periodontology" | "hygiene" | "imaging" | null | undefined;
	}[];
	treatmentPlanScenarios: TreatmentPlanScenario[];
	clinicalRules: ClinicalRule[];
	clinicalRuleEvaluations: ClinicalRuleEvaluation[];
	clinicalRuleSummary: ClinicalRuleSummary;
	billingSummary: BillingSummary;
	communicationTemplates: CommunicationTemplate[];
	communicationTasks: CommunicationTask[];
	communicationEvents: CommunicationEvent[];
	communicationSummary: CommunicationSummary;
	importBatches: {
		status: "previewed" | "completed" | "completed_with_skips" | "failed";
		id: string;
		organizationId: string;
		createdAt: string;
		sourceName: string;
		totalRows: number;
		importedRows: number;
		skippedRows: number;
		warningRows: number;
		blockedRows: number;
	}[];
	speechProviders: SpeechProvider[];
	auditEvents: {
		id: string;
		organizationId: string;
		createdAt: string;
		actorUserId: string | null;
		entityType: string;
		entityId: string;
		action: string;
		reason: string | null;
		actorName?: string | null | undefined;
	}[];
	complianceWarnings: string[];
	insuranceContracts?: {
		id: string;
		organizationId: string;
		companyName: string;
		coverageTherapyPct: number;
		coverageSurgeryPct: number;
		coverageOrthoPct: number;
		coverageHygienePct: number;
		isActive: boolean;
		createdAt?: string | Date | undefined;
		policyNumberMask?: string | null | undefined;
		annualLimitRub?: number | null | undefined;
	}[] | undefined;
	invoices?: {
		status: "draft" | "issued" | "paid" | "cancelled" | "partially_paid";
		id: string;
		organizationId: string;
		patientId: string;
		visitId: string | null;
		totalAmountRub: number;
		createdAt: string;
		items: {
			id: string;
			name: string;
			quantity: number;
			unitPriceRub: number;
			totalRub: number;
			status?: string | undefined;
			totalAmountRub?: number | undefined;
			toothNumber?: string | null | undefined;
			discountPercent?: number | undefined;
			toothCode?: string | null | undefined;
			serviceId?: string | null | undefined;
			discountRub?: number | undefined;
			serviceCode?: string | null | undefined;
			serviceName?: string | undefined;
		}[];
		paidAmountRub: number;
		issuedAt?: string | undefined;
		paidAt?: string | null | undefined;
		notes?: string | null | undefined;
		updatedAt?: string | undefined;
		discountPercent?: number | undefined;
		doctorId?: string | null | undefined;
		discountRub?: number | undefined;
		appointmentId?: string | null | undefined;
		invoiceNumber?: string | undefined;
		subtotalRub?: number | undefined;
		remainingRub?: number | undefined;
		paymentMethod?: string | null | undefined;
	}[] | undefined;
	labOrders?: Record<string, unknown>[] | undefined;
};
export type DashboardSchemaDataInput = {
	payments: {
		status: "voided" | "planned" | "paid" | "refunded";
		id: string;
		organizationId: string;
		patientId: string;
		visitId: string | null;
		createdAt: string;
		documentId: string | null;
		amountRub: number;
		method: "other" | "cash" | "card" | "bank_transfer" | "online" | "insurance" | "family_wallet" | "split" | "certificate";
		paidAt: string | null;
		note: string | null;
		fiscalReceiptNumber?: string | null | undefined;
		fiscalReceiptIssuedAt?: string | null | undefined;
		fiscalReceiptUrl?: string | null | undefined;
		taxDeductionCode?: "1" | "2" | null | undefined;
		fiscalReceipt?: {
			fn?: string | null | undefined;
			fd?: string | null | undefined;
			fpd?: string | null | undefined;
			cashierName?: string | null | undefined;
			receiptUrl?: string | null | undefined;
			operationType?: "income" | "income_return" | "expense" | "expense_return" | null | undefined;
			calculationMethod?: "full_prepayment" | "prepayment" | "partial_prepayment" | "advance" | "advance_offset" | "full_payment"
				| "full_settlement" | "partial_payment_and_credit" | "credit_handover" | "credit" | "credit_payment" | "credit_settlement" | null
				| undefined;
			calculationSubject?: "other" | "commodity" | "goods" | "job" | "service" | "payment" | "agency_fee" | "composite"
				| "excisable_goods_with_marking" | "excisable_goods_without_marking" | "goods_with_marking" | "goods_without_marking" | null
				| undefined;
			quantityMeasure?: number | null | undefined;
			advancePaymentRub?: number | null | undefined;
			cashKopecks?: number | null | undefined;
			cardKopecks?: number | null | undefined;
			sbpKopecks?: number | null | undefined;
			electronicKopecks?: number | null | undefined;
			advanceOffsetKopecks?: number | null | undefined;
			depositKopecks?: number | null | undefined;
			dmsKopecks?: number | null | undefined;
			refundedInPlace?: boolean | null | undefined;
			isPersonalAdvanceOffset?: boolean | null | undefined;
			isPersonalAdvanceTopup?: boolean | null | undefined;
			isFamilyWallet?: boolean | null | undefined;
			refundedItemIds?: string[] | null | undefined;
			items?: z.objectInputType<{
				name: z.ZodOptional<z.ZodString>;
				quantity: z.ZodOptional<z.ZodNumber>;
				priceKopecks: z.ZodOptional<z.ZodNumber>;
				amountKopecks: z.ZodOptional<z.ZodNumber>;
				subject: z.ZodOptional<z.ZodString>;
				paymentSubject: z.ZodOptional<z.ZodString>;
				method: z.ZodOptional<z.ZodString>;
				vatRate: z.ZodOptional<z.ZodString>;
				measure: z.ZodOptional<z.ZodString>;
				fiscalCategory: z.ZodOptional<z.ZodString>;
				code804n: z.ZodOptional<z.ZodString>;
				taxDeductionCode: z.ZodOptional<z.ZodString>;
				isMedicalTaxDeductible: z.ZodOptional<z.ZodBoolean>;
			}, z.ZodTypeAny, "passthrough">[] | null | undefined;
		} | null | undefined;
		clientMutationId?: string | null | undefined;
		payerFullName?: string | null | undefined;
		payerInn?: string | null | undefined;
		payerBirthDate?: string | null | undefined;
		payerIdentityDocument?: string | null | undefined;
		payerRelationship?: string | null | undefined;
	}[];
	clinicName: string;
	todayIso: string;
	clinicSettings: ClinicSettings;
	shiftIntelligence: ShiftIntelligence;
	patients: {
		status: "active" | "archived";
		id: string;
		organizationId: string;
		createdAt: string;
		notes: string | null;
		fullName: string;
		birthDate: string | null;
		phone: string | null;
		email: string | null;
		updatedAt: string;
		gender?: "other" | "male" | "female" | null | undefined;
		phoneMasked?: string | null | undefined;
		phoneRevealed?: boolean | undefined;
		weightKg?: number | null | undefined;
		isAnonymous?: boolean | null | undefined;
		anonymousCode?: string | null | undefined;
		allergies?: string | string[] | null | undefined;
		administrativeProfile?: {
			legalRepresentativeFullName?: string | null | undefined;
			gender?: "other" | "male" | "female" | null | undefined;
			isAnonymous?: boolean | null | undefined;
			anonymousCode?: string | null | undefined;
			identityDocument?: string | null | undefined;
			taxpayerInn?: string | null | undefined;
			registrationAddress?: string | null | undefined;
			residentialAddress?: string | null | undefined;
			insurancePolicyNumber?: string | null | undefined;
			dmsInsuranceCompany?: string | null | undefined;
			dmsPolicyNumber?: string | null | undefined;
			dmsGuaranteeLetterNumber?: string | null | undefined;
			dmsCoverageLimitKopecks?: number | null | undefined;
			snils?: string | null | undefined;
			legalRepresentativeRelationship?: string | null | undefined;
			legalRepresentativeIdentityDocument?: string | null | undefined;
			legalRepresentativePhone?: string | null | undefined;
			familyRelation?: string | null | undefined;
			preferredDocumentRecipient?: string | null | undefined;
			preferredLocale?: "ru-RU" | "en-US" | "kk-KZ" | "uz-Latn-UZ" | "de-DE" | "es-ES" | "ar-AE" | null | undefined;
			preferredAppointmentWeekdays?: number[] | undefined;
			preferredAppointmentStart?: string | null | undefined;
			preferredAppointmentEnd?: string | null | undefined;
			preferredAppointmentNote?: string | null | undefined;
			dataProcessingBasisNote?: string | null | undefined;
			orthodonticProgress?: string | Record<string, unknown> | null | undefined;
			loyaltyTier?: "standard" | "silver" | "gold" | "platinum" | null | undefined;
			curatorId?: string | null | undefined;
			curatorFullName?: string | null | undefined;
			curatorAssignedAt?: string | null | undefined;
			curatorFunnelStage?: "prepayment" | "completed" | "consultation" | "plan_negotiation" | "treatment_start" | null | undefined;
			curatorCommissionPercent?: number | null | undefined;
			curatorNotes?: string | null | undefined;
			curatorNextContactDate?: string | null | undefined;
			curatorStageUpdatedAt?: string | null | undefined;
			curatorPlanStages?: Record<string, {
				stage: "prepayment" | "completed" | "consultation" | "plan_negotiation" | "treatment_start";
				updatedAt: string;
				notes?: string | null | undefined;
				curatorId?: string | null | undefined;
			}> | null | undefined;
			consentSignatures?: Record<string, unknown> | null | undefined;
			clinicalSafetyProfile?: Record<string, unknown> | null | undefined;
			insuranceContractId?: string | null | undefined;
			utmSource?: string | null | undefined;
			utmMedium?: string | null | undefined;
			utmCampaign?: string | null | undefined;
			utmContent?: string | null | undefined;
			utmTerm?: string | null | undefined;
			leadSource?: string | null | undefined;
			advertisingSource?: string | null | undefined;
			telegramUserId?: string | null | undefined;
			telegramUsername?: string | null | undefined;
			portalSessionRevokedAt?: string | null | undefined;
			selectedTreatmentTier?: string | null | undefined;
			treatmentTierSelectedAt?: string | null | undefined;
			treatmentPlanApprovals?: Record<string, unknown> | null | undefined;
			somaticQuestionnaire?: Record<string, unknown> | null | undefined;
			somaticRiskProfile?: Record<string, unknown> | null | undefined;
			somaticAlerts?: unknown[] | null | undefined;
			somaticRiskLevel?: string | null | undefined;
			somaticUpdatedAt?: string | null | undefined;
			legacyExternalId?: string | null | undefined;
			legacyCardNumber?: string | null | undefined;
			legacyMetadata?: Record<string, string> | null | undefined;
			discountPercent?: number | null | undefined;
			referralSource?: string | null | undefined;
			allergies?: string | null | undefined;
			chronicConditions?: string | null | undefined;
			needsProfileCompletion?: boolean | null | undefined;
		} | null | undefined;
		balanceRub?: number | undefined;
		balanceKopecks?: number | undefined;
		debtRub?: number | undefined;
		debtKopecks?: number | undefined;
		familyGroupId?: string | null | undefined;
		mergedIntoPatientId?: string | null | undefined;
		diagnosis?: string | null | undefined;
		emr_records?: unknown[] | null | undefined;
		odontogram?: Record<string, unknown> | null | undefined;
		clinicalNotes?: string | null | undefined;
		mkb10?: string | null | undefined;
		somaticNotes?: string | null | undefined;
	}[];
	patientInsights: {
		patientId: string;
		riskLevel: "low" | "high" | "watch";
		riskReasons: string[];
		nextBestAction: string;
		recallDueAt: string | null;
		balanceDueRub: number;
		openTasks: number;
		missingDocumentKinds: ("paid_medical_services_contract" | "completed_works_act" | "tax_deduction_certificate" | "informed_consent"
			| "procedure_specific_consent_packet" | "treatment_plan" | "treatment_plan_acceptance" | "anesthesia_consent_log"
			| "prescription_medication_order" | "personal_data_processing_consent" | "minor_legal_representative_consent" | "photo_video_consent"
			| "medical_intervention_refusal" | "treatment_cost_estimate" | "payment_invoice" | "payment_receipt" | "installment_payment_schedule"
			| "post_visit_recommendations" | "parent_memo" | "bravery_diploma" | "outpatient_medical_card_025u" | "dental_medical_card_043u"
			| "orthodontic_medical_card_043_1u" | "daily_dentist_diary_037u" | "summary_dentist_statement_039u" | "medical_record_extract"
			| "medical_record_copy_request" | "medical_document_release_receipt" | "xray_cbct_referral" | "radiation_dose_sheet" | "lab_work_order"
			| "visit_attendance_certificate" | "warranty_service_memo" | "payment_refund_correction_request" | "tax_deduction_application"
			| "legacy_tax_deduction_certificate" | "tax_deduction_registry" | "patient_intake_questionnaire")[];
		clinicalFlags: string[];
		adminFlags: string[];
		lastActivityAt: string | null;
	}[];
	recommendedActions: RecommendedAction[];
	appointments: {
		status: "planned" | "completed" | "confirmed" | "arrived" | "in_treatment" | "cancelled" | "no_show";
		id: string;
		organizationId: string;
		patientId: string | null;
		reason: string | null;
		doctorUserId: string | null;
		chairId: string | null;
		startsAt: string;
		endsAt: string;
		comment: string | null;
		createdAt?: string | Date | null | undefined;
		toothNumber?: number | null | undefined;
		assistantUserId?: string | null | undefined;
		parentAppointmentId?: string | null | undefined;
		stageIndex?: number | null | undefined;
		clinicalStage?: string | null | undefined;
		diagnosisMkb10?: string | null | undefined;
		treatmentPlanId?: string | null | undefined;
		stageId?: string | null | undefined;
		isCito?: boolean | undefined;
		cito?: boolean | undefined;
		rebookingSourceVisitId?: string | null | undefined;
		rebookingDeltaMinutes?: number | null | undefined;
		attributedRole?: string | null | undefined;
		attributedUserId?: string | null | undefined;
		attributionReason?: string | null | undefined;
		labOrder?: {
			id: string;
			status?: string | null | undefined;
			patientId?: string | null | undefined;
			stage?: string | null | undefined;
			orderNumber?: string | null | undefined;
			toothFdi?: string | number | null | undefined;
			workType?: string | null | undefined;
			material?: string | null | undefined;
			colorVita?: string | null | undefined;
			dueDate?: string | null | undefined;
			priceRub?: number | null | undefined;
		} | null | undefined;
	}[];
	appointmentReadiness: AppointmentReadinessInput[];
	scheduleSuggestions: ScheduleSuggestion[];
	activeVisit: VisitInput | null;
	visitCloseChecklist: VisitCloseChecklist;
	documents: {
		status: "draft" | "issued" | "voided";
		id: string;
		organizationId: string;
		patientId: string;
		visitId: string | null;
		kind: "paid_medical_services_contract" | "completed_works_act" | "tax_deduction_certificate" | "informed_consent"
			| "procedure_specific_consent_packet" | "treatment_plan" | "treatment_plan_acceptance" | "anesthesia_consent_log"
			| "prescription_medication_order" | "personal_data_processing_consent" | "minor_legal_representative_consent" | "photo_video_consent"
			| "medical_intervention_refusal" | "treatment_cost_estimate" | "payment_invoice" | "payment_receipt" | "installment_payment_schedule"
			| "post_visit_recommendations" | "parent_memo" | "bravery_diploma" | "outpatient_medical_card_025u" | "dental_medical_card_043u"
			| "orthodontic_medical_card_043_1u" | "daily_dentist_diary_037u" | "summary_dentist_statement_039u" | "medical_record_extract"
			| "medical_record_copy_request" | "medical_document_release_receipt" | "xray_cbct_referral" | "radiation_dose_sheet" | "lab_work_order"
			| "visit_attendance_certificate" | "warranty_service_memo" | "payment_refund_correction_request" | "tax_deduction_application"
			| "legacy_tax_deduction_certificate" | "tax_deduction_registry" | "patient_intake_questionnaire";
		title: string;
		issuedAt: string | null;
		totalAmountRub: number | null;
		totalAmountKopecks?: number | null | undefined;
		taxYear?: number | null | undefined;
		taxPayerInn?: string | null | undefined;
		signatureAttestation?: DocumentIssueSignatureAttestation | null | undefined;
		voidAttestation?: DocumentVoidAttestationInput | null | undefined;
		releaseJournalEntry?: DocumentReleaseJournalEntry | null | undefined;
		issuedSnapshotSha256?: string | null | undefined;
		issuedSnapshotCreatedAt?: string | null | undefined;
		issuedByUserId?: string | null | undefined;
		voidedAt?: string | null | undefined;
		voidedByUserId?: string | null | undefined;
		signatureSvg?: string | null | undefined;
		cryptoSignaturePkcs7?: string | null | undefined;
		doctorSignaturePkcs7?: string | null | undefined;
		doctorCertSerial?: string | null | undefined;
		doctorCertSubject?: string | null | undefined;
		doctorSignedAt?: string | null | undefined;
		frozenPdfPath?: string | null | undefined;
		frozenPdfSha256?: string | null | undefined;
		frozenPdfSizeBytes?: number | null | undefined;
		stampedPdfPath?: string | null | undefined;
		stampedPdfSha256?: string | null | undefined;
		legalSignatureClass?: string | null | undefined;
		chainSummary?: {
			paidMedicalServicesContract?: {
				contractNumber: string;
				contractDate: string;
			} | undefined;
			medicalRecordCopyRequest?: {
				requestedDocumentTypes: string[];
				requestedFormat: "paper" | "pdf" | "dicom_archive" | "secure_link" | "physical_media" | "other";
				recipientFullName: string;
				recipientIdentityDocument: string;
				recipientAuthority: string;
				periodStart?: string | null | undefined;
				periodEnd?: string | null | undefined;
				representativeAuthorityDocument?: string | null | undefined;
			} | undefined;
		} | null | undefined;
	}[];
	imagingStudies: {
		status: "failed" | "available" | "needs_review";
		id: string;
		organizationId: string;
		patientId: string | null;
		visitId: string | null;
		kind: "other" | "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo";
		title: string;
		sourceName: string;
		toothCode: string | null;
		region: string | null;
		capturedAt: string;
		sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
		aiSummary: string | null;
		previewUrl: string;
		viewerUrl: string | null;
		patientFullName?: string | null | undefined;
		studyDate?: string | null | undefined;
		effectiveDoseMsv?: number | null | undefined;
		storagePath?: string | null | undefined;
		doctorId?: string | null | undefined;
		dicomStudyUid?: string | null | undefined;
		studyInstanceUid?: string | null | undefined;
		seriesInstanceUid?: string | null | undefined;
		archivePath?: string | null | undefined;
		unpackedFolderPath?: string | null | undefined;
		modality?: string | null | undefined;
		seriesDescription?: string | null | undefined;
		sliceCount?: number | null | undefined;
		dimensions?: string | null | undefined;
		voxelSpacing?: string | null | undefined;
		fileSizeBytes?: number | null | undefined;
		bindingStatus?: "auto_bound" | "manual_bound" | "pending_review" | "unassigned" | undefined;
		bindingConfidence?: number | undefined;
		dicomPatientName?: string | null | undefined;
		dicomPatientId?: string | null | undefined;
		dicomBirthDate?: string | null | undefined;
		doseMsv?: number | null | undefined;
	}[];
	protocolTemplates: ProtocolTemplate[];
	serviceCatalog: ServiceCatalogItemInput[];
	treatmentPlanItems: {
		status: "completed" | "cancelled" | "proposed" | "approved" | "in_progress";
		id: string;
		organizationId: string;
		patientId: string;
		visitId: string | null;
		quantity: number;
		notes: string | null;
		toothCode: string | null;
		serviceId: string;
		snapshotServiceName: string;
		unitPriceRub: number;
		discountRub: number;
		plannedDoctorUserId: string | null;
		plannedChairId: string | null;
		snapshotServiceCategory?: "other" | "consultation" | "documents" | "therapy" | "surgery" | "prosthetics" | "orthodontics" | "periodontology" | "hygiene" | "imaging" | null | undefined;
	}[];
	treatmentPlanScenarios: TreatmentPlanScenario[];
	clinicalRules: ClinicalRule[];
	clinicalRuleEvaluations: ClinicalRuleEvaluation[];
	clinicalRuleSummary: ClinicalRuleSummary;
	billingSummary: BillingSummary;
	communicationTemplates: CommunicationTemplate[];
	communicationTasks: CommunicationTaskInput[];
	communicationEvents: CommunicationEvent[];
	communicationSummary: CommunicationSummary;
	importBatches: {
		status: "previewed" | "completed" | "completed_with_skips" | "failed";
		id: string;
		organizationId: string;
		createdAt: string;
		sourceName: string;
		totalRows: number;
		importedRows: number;
		skippedRows: number;
		warningRows: number;
		blockedRows: number;
	}[];
	speechProviders: SpeechProvider[];
	auditEvents: {
		id: string;
		organizationId: string;
		createdAt: string;
		actorUserId: string | null;
		entityType: string;
		entityId: string;
		action: string;
		reason: string | null;
		actorName?: string | null | undefined;
	}[];
	complianceWarnings: string[];
	insuranceContracts?: {
		id: string;
		organizationId: string;
		companyName: string;
		coverageTherapyPct: number;
		coverageSurgeryPct: number;
		coverageOrthoPct: number;
		coverageHygienePct: number;
		createdAt?: string | Date | undefined;
		policyNumberMask?: string | null | undefined;
		annualLimitRub?: number | null | undefined;
		isActive?: boolean | undefined;
	}[] | undefined;
	invoices?: {
		status: "draft" | "issued" | "paid" | "cancelled" | "partially_paid";
		id: string;
		organizationId: string;
		patientId: string;
		visitId: string | null;
		totalAmountRub: number;
		createdAt: string;
		items: {
			id: string;
			name: string;
			quantity: number;
			unitPriceRub: number;
			totalRub: number;
			status?: string | undefined;
			totalAmountRub?: number | undefined;
			toothNumber?: string | null | undefined;
			discountPercent?: number | undefined;
			toothCode?: string | null | undefined;
			serviceId?: string | null | undefined;
			discountRub?: number | undefined;
			serviceCode?: string | null | undefined;
			serviceName?: string | undefined;
		}[];
		paidAmountRub: number;
		issuedAt?: string | undefined;
		paidAt?: string | null | undefined;
		notes?: string | null | undefined;
		updatedAt?: string | undefined;
		discountPercent?: number | undefined;
		doctorId?: string | null | undefined;
		discountRub?: number | undefined;
		appointmentId?: string | null | undefined;
		invoiceNumber?: string | undefined;
		subtotalRub?: number | undefined;
		remainingRub?: number | undefined;
		paymentMethod?: string | null | undefined;
	}[] | undefined;
	labOrders?: Record<string, unknown>[] | undefined;
};

export const dashboardSchema: z.ZodType<DashboardSchemaData, z.ZodTypeDef, DashboardSchemaDataInput> = z.object({
	clinicName: z.string(),
	todayIso: z.string(),
	clinicSettings: clinicSettingsSchema,
	shiftIntelligence: shiftIntelligenceSchema,
	patients: z.array(patientSchema),
	patientInsights: z.array(patientInsightSchema),
	recommendedActions: z.array(recommendedActionSchema),
	appointments: z.array(appointmentSchema),
	appointmentReadiness: z.array(appointmentReadinessSchema),
	scheduleSuggestions: z.array(scheduleSuggestionSchema),
	/*
	 * `null` — ОТКРЫТОГО ПРИЁМА В КЛИНИКЕ НЕТ, И КОНТРАКТ ОБЯЗАН УМЕТЬ ЭТО СКАЗАТЬ.
	 *
	 * Было `visitSchema` без `.nullable()`, а `visitSchema.id` — `z.string().uuid()`,
	 * который не принимает ни `null`, ни пустую строку. То есть сказать «приёма нет»
	 * контракт физически не мог, и сервер говорил это единственным доступным ему
	 * способом — выдумывал приём: `id` и `patientId` из нулей, `status: "draft"`,
	 * `revision: 1`. Строки с таким идентификатором в базе нет ни одной.
	 *
	 * Нулевой ууид — НЕПУСТАЯ строка, поэтому клиентские сторожа
	 * `if (!dashboard?.activeVisit?.id) return;` его пропускали, и выдумка уезжала
	 * дальше как настоящий приём: касса отвечала «Прием для оплаты не найден» на
	 * нажатие «Принять оплату», а лента снимков была пуста всегда, пока приём не
	 * начат — врач не мог открыть ни прошлогоднюю ОПТГ, ни только что загруженный
	 * снимок. Это тот же запрещённый класс, что и неизвестное, напечатанное нулём
	 * (`apps/api/src/tests/unknownIsNotZero.test.ts`), только напечатали не сумму
	 * денег, а идентификатор записи.
	 *
	 * Поле остаётся ОБЯЗАТЕЛЬНЫМ, а не `.optional()`: `null` — это утверждение
	 * «приёма нет», отсутствие поля — молчание, которое не отличить от «сервер не
	 * посчитал».
	 */
	activeVisit: visitSchema.nullable(),
	visitCloseChecklist: visitCloseChecklistSchema,
	documents: z.array(publicGeneratedDocumentSchema),
	imagingStudies: z.array(imagingStudySchema),
	protocolTemplates: z.array(protocolTemplateSchema),
	serviceCatalog: z.array(serviceCatalogItemSchema),
	treatmentPlanItems: z.array(treatmentPlanItemSchema),
	treatmentPlanScenarios: z.array(treatmentPlanScenarioSchema),
	clinicalRules: z.array(clinicalRuleSchema),
	clinicalRuleEvaluations: z.array(clinicalRuleEvaluationSchema),
	clinicalRuleSummary: clinicalRuleSummarySchema,
	payments: z.array(paymentSchema),
	billingSummary: billingSummarySchema,
	communicationTemplates: z.array(communicationTemplateSchema),
	communicationTasks: z.array(communicationTaskSchema),
	communicationEvents: z.array(communicationEventSchema),
	communicationSummary: communicationSummarySchema,
	importBatches: z.array(importBatchSchema),
	speechProviders: z.array(speechProviderSchema),
	auditEvents: z.array(auditEventSchema),
	complianceWarnings: z.array(z.string()),
	insuranceContracts: z.array(insuranceContractSchema).optional(),
	invoices: z.array(invoiceSchema).optional(),
	labOrders: z.array(z.record(z.string(), z.unknown())).optional(),
}).strict();

export type Dashboard = z.infer<typeof dashboardSchema> & {
	readonly labOrders?: readonly MinimalLabOrderForSchedule[] | undefined;
};

export const insuranceCalculationItemSchema: z.ZodType<InsuranceCalculationItem, z.ZodTypeDef, InsuranceCalculationItemInput> = z.object({
	serviceId: z.string().uuid().or(z.string().min(1)),
	serviceName: z.string().trim().optional(),
	category: z.enum([
		"consultation",
		"therapy",
		"surgery",
		"prosthetics",
		"orthodontics",
		"periodontology",
		"hygiene",
		"imaging",
		"documents",
		"other",
	]),
	priceRub: nonNegativeMoneyRubSchema,
	quantity: z.number().int().min(1).default(1),
}).strict();

export type InsuranceCalculationItem = {
	quantity: number;
	priceRub: number;
	serviceId: string;
	category: "other" | "consultation" | "documents" | "therapy" | "surgery" | "prosthetics" | "orthodontics" | "periodontology" | "hygiene" | "imaging";
	serviceName?: string | undefined;
};
export type InsuranceCalculationItemInput = {
	priceRub: number;
	serviceId: string;
	category: "other" | "consultation" | "documents" | "therapy" | "surgery" | "prosthetics" | "orthodontics" | "periodontology" | "hygiene" | "imaging";
	quantity?: number | undefined;
	serviceName?: string | undefined;
};

export const insuranceCoverageCalculationInputSchema: z.ZodType<InsuranceCoverageCalculationInput, z.ZodTypeDef, InsuranceCoverageCalculationInputInput> = z.object({
	contractId: z.string().uuid(),
	usedAnnualAmountRub: nonNegativeMoneyRubSchema.default(0),
	items: z.array(insuranceCalculationItemSchema).min(1),
}).strict();

export type InsuranceCoverageCalculationInput = {
	items: {
		quantity: number;
		priceRub: number;
		serviceId: string;
		category: "other" | "consultation" | "documents" | "therapy" | "surgery" | "prosthetics" | "orthodontics" | "periodontology" | "hygiene" | "imaging";
		serviceName?: string | undefined;
	}[];
	contractId: string;
	usedAnnualAmountRub: number;
};
export type InsuranceCoverageCalculationInputInput = {
	items: {
		priceRub: number;
		serviceId: string;
		category: "other" | "consultation" | "documents" | "therapy" | "surgery" | "prosthetics" | "orthodontics" | "periodontology" | "hygiene" | "imaging";
		quantity?: number | undefined;
		serviceName?: string | undefined;
	}[];
	contractId: string;
	usedAnnualAmountRub?: number | undefined;
};

export const insuranceItemBreakdownSchema: z.ZodType<InsuranceItemBreakdown> = z.object({
	serviceId: z.string(),
	serviceName: z.string().optional(),
	category: z.string(),
	quantity: z.number(),
	unitPriceRub: z.number(),
	totalPriceRub: z.number(),
	coveragePct: z.number(),
	coveredAmountRub: z.number(),
	patientCoPayRub: z.number(),
}).strict();

export type InsuranceItemBreakdown = {
	quantity: number;
	serviceId: string;
	unitPriceRub: number;
	category: string;
	totalPriceRub: number;
	coveragePct: number;
	coveredAmountRub: number;
	patientCoPayRub: number;
	serviceName?: string | undefined;
};

export const insuranceCoverageCalculationResultSchema: z.ZodType<InsuranceCoverageCalculationResult> = z.object({
	contractId: z.string().uuid(),
	companyName: z.string(),
	totalPriceRub: z.number(),
	totalCoveredRub: z.number(),
	totalPatientCoPayRub: z.number(),
	annualLimitRub: z.number().nullable(),
	usedAnnualAmountRub: z.number(),
	remainingAnnualLimitRub: z.number().nullable(),
	itemBreakdown: z.array(insuranceItemBreakdownSchema),
}).strict();

export type InsuranceCoverageCalculationResult = {
	companyName: string;
	annualLimitRub: number | null;
	contractId: string;
	usedAnnualAmountRub: number;
	totalPriceRub: number;
	totalCoveredRub: number;
	totalPatientCoPayRub: number;
	remainingAnnualLimitRub: number | null;
	itemBreakdown: {
		quantity: number;
		serviceId: string;
		unitPriceRub: number;
		category: string;
		totalPriceRub: number;
		coveragePct: number;
		coveredAmountRub: number;
		patientCoPayRub: number;
		serviceName?: string | undefined;
	}[];
};

export function calculateDmsCoverage(
	contract: Pick<
		InsuranceContract,
		| "id"
		| "companyName"
		| "coverageTherapyPct"
		| "coverageSurgeryPct"
		| "coverageOrthoPct"
		| "coverageHygienePct"
		| "annualLimitRub"
	>,
	items: readonly InsuranceCalculationItem[],
	usedAnnualAmountRub: number = 0,
): InsuranceCoverageCalculationResult {
	const annualLimitKopecks =
		contract.annualLimitRub != null && Number.isFinite(contract.annualLimitRub)
			? rublesToKopecks(contract.annualLimitRub)
			: null;
	const usedKopecks = Math.max(0, rublesToKopecks(usedAnnualAmountRub));

	let availableLimitKopecks =
		annualLimitKopecks != null
			? Math.max(0, annualLimitKopecks - usedKopecks)
			: null;

	let totalBillKopecks = 0;
	let totalCoveredKopecks = 0;
	let totalCoPayKopecks = 0;

	const breakdown: InsuranceItemBreakdown[] = [];

	for (const item of items) {
		const unitPriceKopecks = rublesToKopecks(item.priceRub);
		const lineTotalKopecks = unitPriceKopecks * item.quantity;
		totalBillKopecks += lineTotalKopecks;

		const parseCoveragePct = (rawPct: unknown, fieldName: string): number => {
			if (
				rawPct === undefined ||
				rawPct === null ||
				(typeof rawPct === "string" && rawPct.trim().length === 0)
			) {
				return 0;
			}
			const parsed = parseStrictFiniteNumber(rawPct);
			if (parsed === null) {
				throw new RangeError(`Invalid DMS coverage percent for ${fieldName}: ${String(rawPct)}`);
			}
			return parsed;
		};
		let pct = 0;
		switch (item.category) {
			case "therapy":
				pct = parseCoveragePct(contract.coverageTherapyPct, "coverageTherapyPct");
				break;
			case "surgery":
				pct = parseCoveragePct(contract.coverageSurgeryPct, "coverageSurgeryPct");
				break;
			case "orthodontics":
			case "prosthetics":
				pct = parseCoveragePct(contract.coverageOrthoPct, "coverageOrthoPct");
				break;
			case "hygiene":
			case "periodontology":
				pct = parseCoveragePct(contract.coverageHygienePct, "coverageHygienePct");
				break;
			case "consultation":
			case "imaging":
				pct = 100;
				break;
			case "documents":
			case "other":
			default:
				pct = 0;
				break;
		}
		pct = Math.min(100, Math.max(0, pct));
		const franchisePct = 100 - pct;
		const { insurerKopecks } = calculateItemDmsSplit(lineTotalKopecks, franchisePct, true);
		let candidateCoveredKopecks = insurerKopecks;

		if (availableLimitKopecks != null) {
			const allowedByCap = Math.min(
				candidateCoveredKopecks,
				availableLimitKopecks,
			);
			candidateCoveredKopecks = allowedByCap;
			availableLimitKopecks -= allowedByCap;
		}

		const itemCoPayKopecks = lineTotalKopecks - candidateCoveredKopecks;

		totalCoveredKopecks += candidateCoveredKopecks;
		totalCoPayKopecks += itemCoPayKopecks;

		breakdown.push({
			serviceId: item.serviceId,
			serviceName: item.serviceName,
			category: item.category,
			quantity: item.quantity,
			unitPriceRub: kopecksToRubles(unitPriceKopecks),
			totalPriceRub: kopecksToRubles(lineTotalKopecks),
			coveragePct: pct,
			coveredAmountRub: kopecksToRubles(candidateCoveredKopecks),
			patientCoPayRub: kopecksToRubles(itemCoPayKopecks),
		});
	}

	return {
		contractId: contract.id,
		companyName: contract.companyName,
		totalPriceRub: kopecksToRubles(totalBillKopecks),
		totalCoveredRub: kopecksToRubles(totalCoveredKopecks),
		totalPatientCoPayRub: kopecksToRubles(totalCoPayKopecks),
		annualLimitRub: contract.annualLimitRub ?? null,
		usedAnnualAmountRub: kopecksToRubles(usedKopecks),
		remainingAnnualLimitRub:
			availableLimitKopecks != null ? kopecksToRubles(availableLimitKopecks) : null,
		itemBreakdown: breakdown,
	};
}

export const dmsGuaranteeLetterStatusSchema = z.enum([
	"draft",
	"pending_letter",
	"pending_approval",
	"approved",
	"active",
	"billed",
	"paid",
	"exhausted",
	"expired",
	"cancelled",
]);

export type DmsGuaranteeLetterStatus = z.infer<typeof dmsGuaranteeLetterStatusSchema>;

export const dmsGuaranteeLetterSchema = z.object({
	id: z.string().uuid().or(z.string().min(1)),
	organizationId: z.string().uuid().optional(),
	contractId: z.string().uuid().nullable().optional(),
	patientId: z.string().uuid().or(z.string().min(1)),
	patientFullName: z.string().trim().min(1),
	patientBirthDate: z.string().nullable().optional(),
	policyNumber: z.string().trim().min(1),
	patientPolicyNumber: z.string().trim().optional(),
	insurerKey: z.string().trim().optional(),
	insurerName: z.string().trim().min(1),
	companyName: z.string().trim().optional(),
	companyId: z.string().trim().optional(),
	letterNumber: z.string().trim().min(1),
	issueDate: z.string().min(1),
	validFrom: z.string().min(1),
	validUntil: z.string().min(1).optional(),
	validTo: z.string().min(1).optional(),
	maxCoverageRub: nonNegativeMoneyRubSchema.optional().default(0),
	maxCoverageKopecks: z.number().int().nonnegative().optional(),
	maxApprovedAmountKopecks: z.number().int().nonnegative().optional(),
	approvedAmountKopecks: z.number().int().nonnegative().optional(),
	limitKopecks: z.number().int().nonnegative().optional(),
	usedKopecks: z.number().int().nonnegative().optional(),
	remainingLimitKopecks: z.number().int().nonnegative().optional(),
	defaultFranchisePercent: z.number().min(0).max(100).optional(),
	usedAmountRub: nonNegativeMoneyRubSchema.default(0),
	usedAmountKopecks: z.number().int().nonnegative().optional(),
	franchisePct: z.number().min(0).max(100).default(0),
	franchisePercent: z.number().min(0).max(100).optional(),
	franchiseType: z.enum(["none", "percent", "fixed_rub", "fixed_kopecks", "fixed"]).default("none"),
	franchiseFixedRub: nonNegativeMoneyRubSchema.default(0),
	franchiseFixedKopecks: z.number().int().nonnegative().optional(),
	programExclusions: z.array(z.string()).default([]),
	approvedServiceCodes: z.array(z.string()).default([]),
	approvedServiceCodes804n: z.array(z.string()).default([]),
	approvedTeethFdi: z.array(z.string()).default([]),
	approvedDiagnosisCodes: z.array(z.string()).default([]),
	approvedDiagnosisMkb10: z.array(z.string()).default([]),
	curatorFullName: z.string().trim().nullable().optional(),
	curatorPhone: z.string().trim().nullable().optional(),
	notes: z.string().trim().default(""),
	status: dmsGuaranteeLetterStatusSchema.default("active"),
	createdAt: z.string().or(z.date()).optional(),
	updatedAt: z.string().or(z.date()).optional(),
}).strict();

export type DmsGuaranteeLetter = z.infer<typeof dmsGuaranteeLetterSchema>;

export const dmsGuaranteeLetterCreateSchema: z.ZodType<DmsGuaranteeLetterCreate, z.ZodTypeDef, DmsGuaranteeLetterCreateInput> = dmsGuaranteeLetterSchema.omit({
	id: true,
	createdAt: true,
	updatedAt: true,
}).extend({
	id: z.string().optional(),
}).strict();

export type DmsGuaranteeLetterCreate = {
	status: "draft" | "paid" | "active" | "cancelled" | "approved" | "pending_letter" | "pending_approval" | "billed" | "exhausted" | "expired";
	patientId: string;
	patientFullName: string;
	notes: string;
	policyNumber: string;
	insurerName: string;
	letterNumber: string;
	issueDate: string;
	validFrom: string;
	maxCoverageRub: number;
	usedAmountRub: number;
	franchisePct: number;
	franchiseType: "none" | "percent" | "fixed_rub" | "fixed_kopecks" | "fixed";
	franchiseFixedRub: number;
	programExclusions: string[];
	approvedServiceCodes: string[];
	approvedServiceCodes804n: string[];
	approvedTeethFdi: string[];
	approvedDiagnosisCodes: string[];
	approvedDiagnosisMkb10: string[];
	id?: string | undefined;
	organizationId?: string | undefined;
	patientBirthDate?: string | null | undefined;
	companyName?: string | undefined;
	curatorFullName?: string | null | undefined;
	contractId?: string | null | undefined;
	patientPolicyNumber?: string | undefined;
	insurerKey?: string | undefined;
	companyId?: string | undefined;
	validUntil?: string | undefined;
	validTo?: string | undefined;
	maxCoverageKopecks?: number | undefined;
	maxApprovedAmountKopecks?: number | undefined;
	approvedAmountKopecks?: number | undefined;
	limitKopecks?: number | undefined;
	usedKopecks?: number | undefined;
	remainingLimitKopecks?: number | undefined;
	defaultFranchisePercent?: number | undefined;
	usedAmountKopecks?: number | undefined;
	franchisePercent?: number | undefined;
	franchiseFixedKopecks?: number | undefined;
	curatorPhone?: string | null | undefined;
};
export type DmsGuaranteeLetterCreateInput = {
	patientId: string;
	patientFullName: string;
	policyNumber: string;
	insurerName: string;
	letterNumber: string;
	issueDate: string;
	validFrom: string;
	status?: "draft" | "paid" | "active" | "cancelled" | "approved" | "pending_letter" | "pending_approval" | "billed" | "exhausted" | "expired" | undefined;
	id?: string | undefined;
	organizationId?: string | undefined;
	patientBirthDate?: string | null | undefined;
	notes?: string | undefined;
	companyName?: string | undefined;
	curatorFullName?: string | null | undefined;
	contractId?: string | null | undefined;
	patientPolicyNumber?: string | undefined;
	insurerKey?: string | undefined;
	companyId?: string | undefined;
	validUntil?: string | undefined;
	validTo?: string | undefined;
	maxCoverageRub?: number | undefined;
	maxCoverageKopecks?: number | undefined;
	maxApprovedAmountKopecks?: number | undefined;
	approvedAmountKopecks?: number | undefined;
	limitKopecks?: number | undefined;
	usedKopecks?: number | undefined;
	remainingLimitKopecks?: number | undefined;
	defaultFranchisePercent?: number | undefined;
	usedAmountRub?: number | undefined;
	usedAmountKopecks?: number | undefined;
	franchisePct?: number | undefined;
	franchisePercent?: number | undefined;
	franchiseType?: "none" | "percent" | "fixed_rub" | "fixed_kopecks" | "fixed" | undefined;
	franchiseFixedRub?: number | undefined;
	franchiseFixedKopecks?: number | undefined;
	programExclusions?: string[] | undefined;
	approvedServiceCodes?: string[] | undefined;
	approvedServiceCodes804n?: string[] | undefined;
	approvedTeethFdi?: string[] | undefined;
	approvedDiagnosisCodes?: string[] | undefined;
	approvedDiagnosisMkb10?: string[] | undefined;
	curatorPhone?: string | null | undefined;
};

export const dmsGuaranteeLetterUpdateSchema: z.ZodType<DmsGuaranteeLetterUpdate> = dmsGuaranteeLetterSchema.partial().extend({
	id: z.string().optional(),
}).strict();

export type DmsGuaranteeLetterUpdate = {
	status?: "draft" | "paid" | "active" | "cancelled" | "approved" | "pending_letter" | "pending_approval" | "billed" | "exhausted" | "expired" | undefined;
	id?: string | undefined;
	organizationId?: string | undefined;
	patientId?: string | undefined;
	createdAt?: string | Date | undefined;
	patientFullName?: string | undefined;
	patientBirthDate?: string | null | undefined;
	notes?: string | undefined;
	companyName?: string | undefined;
	curatorFullName?: string | null | undefined;
	updatedAt?: string | Date | undefined;
	contractId?: string | null | undefined;
	policyNumber?: string | undefined;
	patientPolicyNumber?: string | undefined;
	insurerKey?: string | undefined;
	insurerName?: string | undefined;
	companyId?: string | undefined;
	letterNumber?: string | undefined;
	issueDate?: string | undefined;
	validFrom?: string | undefined;
	validUntil?: string | undefined;
	validTo?: string | undefined;
	maxCoverageRub?: number | undefined;
	maxCoverageKopecks?: number | undefined;
	maxApprovedAmountKopecks?: number | undefined;
	approvedAmountKopecks?: number | undefined;
	limitKopecks?: number | undefined;
	usedKopecks?: number | undefined;
	remainingLimitKopecks?: number | undefined;
	defaultFranchisePercent?: number | undefined;
	usedAmountRub?: number | undefined;
	usedAmountKopecks?: number | undefined;
	franchisePct?: number | undefined;
	franchisePercent?: number | undefined;
	franchiseType?: "none" | "percent" | "fixed_rub" | "fixed_kopecks" | "fixed" | undefined;
	franchiseFixedRub?: number | undefined;
	franchiseFixedKopecks?: number | undefined;
	programExclusions?: string[] | undefined;
	approvedServiceCodes?: string[] | undefined;
	approvedServiceCodes804n?: string[] | undefined;
	approvedTeethFdi?: string[] | undefined;
	approvedDiagnosisCodes?: string[] | undefined;
	approvedDiagnosisMkb10?: string[] | undefined;
	curatorPhone?: string | null | undefined;
};

export type DmsSplitCalculationItemSchemaData = {
	quantity: number;
	priceRub: number;
	serviceId: string;
	discountRub: number;
	category: "other" | "consultation" | "documents" | "therapy" | "surgery" | "prosthetics" | "orthodontics" | "periodontology" | "hygiene" | "imaging";
	toothNumber?: string | number | undefined;
	serviceCode?: string | undefined;
	serviceName?: string | undefined;
	diagnosisCodeMkb10?: string | undefined;
	unitPriceKopecks?: number | undefined;
	discountKopecks?: number | undefined;
	isExcluded?: boolean | undefined;
	isExplicitlyApproved?: boolean | undefined;
};
export type DmsSplitCalculationItemSchemaDataInput = {
	priceRub: number;
	serviceId: string;
	quantity?: number | undefined;
	toothNumber?: string | number | undefined;
	discountRub?: number | undefined;
	serviceCode?: string | undefined;
	serviceName?: string | undefined;
	category?: "other" | "consultation" | "documents" | "therapy" | "surgery" | "prosthetics" | "orthodontics" | "periodontology" | "hygiene" | "imaging" | undefined;
	diagnosisCodeMkb10?: string | undefined;
	unitPriceKopecks?: number | undefined;
	discountKopecks?: number | undefined;
	isExcluded?: boolean | undefined;
	isExplicitlyApproved?: boolean | undefined;
};

export const dmsSplitCalculationItemSchema: z.ZodType<DmsSplitCalculationItemSchemaData, z.ZodTypeDef, DmsSplitCalculationItemSchemaDataInput> = z.object({
	serviceId: z.string().min(1),
	serviceCode: z.string().trim().optional(),
	serviceName: z.string().trim().optional(),
	category: z.enum([
		"consultation",
		"therapy",
		"surgery",
		"prosthetics",
		"orthodontics",
		"periodontology",
		"hygiene",
		"imaging",
		"documents",
		"other",
	]).default("other"),
	toothNumber: z.string().or(z.number()).optional(),
	diagnosisCodeMkb10: z.string().optional(),
	priceRub: nonNegativeMoneyRubSchema,
	quantity: z.number().int().min(1).default(1),
	discountRub: nonNegativeMoneyRubSchema.optional().default(0),
	unitPriceKopecks: z.number().int().optional(),
	discountKopecks: z.number().int().optional(),
	isExcluded: z.boolean().optional(),
	isExplicitlyApproved: z.boolean().optional(),
}).strict();
