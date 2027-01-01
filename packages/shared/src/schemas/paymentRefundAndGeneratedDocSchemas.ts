import { z } from "zod";
import type { ClinicalToothRows, ClinicalToothRowsInput } from "./installmentAndLabOrderSchemas.js";
import type { ClinicScheduleDefaults, NullableDocumentDateLikeString, StaffWorkingHours } from "./speechProviderSchemas.js";
import {
	dentalMedicalCard043uPayloadSchema,
	medicalDocumentReleaseReceiptPayloadSchema,
	medicalRecordCopyRequestFormatSchema,
	medicalRecordCopyRequestPayloadSchema,
	medicalRecordExtractPayloadSchema,
	paymentRefundCorrectionActionSchema,
	paymentRefundCorrectionMethodSchema,
	photoVideoConsentPayloadSchema,
	postVisitRecommendationsPayloadSchema,
	treatmentPlanAcceptancePayloadSchema,
	treatmentPlanPayloadSchema,
	visitAttendanceCertificatePayloadSchema,
	xrayCbctReferralPayloadSchema,
} from "./labOrderAndSterilizationSchemas.js";
import { clinicProfileSchema, documentDateLikeStringSchema } from "./speechProviderSchemas.js";
import {
	anesthesiaConsentPayloadSchema,
	clinicalToothRowsSchema,
	installmentPaymentSchedulePayloadSchema,
	labWorkOrderPayloadSchema,
	minorLegalRepresentativeConsentPayloadSchema,
	prescriptionMedicationPayloadSchema,
	taxDeductionApplicationPayloadSchema,
	taxPaymentSelectionPayloadSchema,
	warrantyServiceMemoPayloadSchema,
} from "./installmentAndLabOrderSchemas.js";
import {
	completedWorksActPayloadSchema,
	paidMedicalServicesContractPayloadSchema,
	patientIntakeQuestionnairePayloadSchema,
	paymentInvoicePayloadSchema,
	paymentReceiptPayloadSchema,
	treatmentCostEstimatePayloadSchema,
} from "./telegramAndReceiptSchemas.js";
import { nonNegativeMoneyRubSchema, positiveMoneyRubSchema } from "../money.js";
import { procedureSpecificConsentProcedureSchema } from "../legal/legalContractsAndConsents.js";
import {
	type DocumentKind,
	documentKindSchema,
	fullForm043uPayloadSchema,
	legacyTaxDeductionCertificateMinYear,
	medicalCardExtract003vuPayloadSchema,
	orthodonticCard043_1uPayloadSchema,
	radiationDoseSheetPayloadSchema,
} from "../documents/index.js";
import { paymentSchema } from "../fiscal/index.js";
import { patientSchema, type ClinicLocaleCode } from "../patients/index.js";

export type PaymentRefundCorrectionMethod = z.infer<
	typeof paymentRefundCorrectionMethodSchema
>;

export const PAYMENT_REFUND_CORRECTION_METHODS =
	paymentRefundCorrectionMethodSchema.options;

export const paymentRefundCorrectionPayloadSchema: z.ZodType<PaymentRefundCorrectionPayload> = z
	.object({
		action: paymentRefundCorrectionActionSchema,
		selectedPaymentIds: z.array(z.string().uuid()).min(1).max(20),
		/*
		 * Возврат или коррекция оплаты. Полный возврат обязан быть РАВЕН платежу, а
		 * платёж может быть 1500,50: с int полный возврат такого платежа был
		 * невозможен, и касса не могла закрыть операцию законно. Сервер сравнивает
		 * сумму с фактически оплаченной (guards.ts, строка с requestedAmountRub).
		 */
		amountRub: positiveMoneyRubSchema,
		reason: z.string().trim().min(1).max(500),
		refundMethod: paymentRefundCorrectionMethodSchema,
		recipientFullName: z.string().trim().min(1).max(240),
		recipientIdentityDocument: z.string().trim().min(1).max(240),
		bankDetails: z.string().trim().max(1000).nullable().optional(),
		originalFiscalReceiptNumber: z.string().trim().min(1).max(120),
		correctionFiscalReceiptNumber: z
			.string()
			.trim()
			.max(120)
			.nullable()
			.optional(),
		accountantDecision: z.string().trim().min(1).max(500),
	})
	.strict()
	.superRefine((value, context) => {
		if (
			new Set(value.selectedPaymentIds).size !== value.selectedPaymentIds.length
		) {
			context.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["selectedPaymentIds"],
				message: "Каждый исходный платеж можно выбрать только один раз.",
			});
		}
	});

export type PaymentRefundCorrectionPayload = {
	action: "full_refund" | "partial_refund" | "payment_transfer" | "receipt_correction" | "payer_details_correction";
	selectedPaymentIds: string[];
	amountRub: number;
	reason: string;
	refundMethod: "cash" | "card" | "bank_transfer" | "internal_offset" | "no_money_movement";
	recipientFullName: string;
	recipientIdentityDocument: string;
	originalFiscalReceiptNumber: string;
	accountantDecision: string;
	bankDetails?: string | null | undefined;
	correctionFiscalReceiptNumber?: string | null | undefined;
};

export const informedConsentPayloadSchema: z.ZodType<InformedConsentPayload, z.ZodTypeDef, InformedConsentPayloadInput> = z.object({
	intervention: z.string().trim().min(1).max(500),
	toothOrArea: z.string().trim().min(1).max(240),
	diagnosisOrIndication: z.string().trim().min(1).max(500),
	expectedBenefit: z.string().trim().min(1).max(500),
	plannedAnesthesia: z.string().trim().max(300).nullable().optional(),
	materialOrMedicationNotes: z.string().trim().max(500).nullable().optional(),
	trustedContactForMedicalInfo: z
		.string()
		.trim()
		.max(240)
		.nullable()
		.optional(),
	explainedRisks: z.array(z.string().trim().min(1).max(240)).min(1).max(12),
	alternatives: z.array(z.string().trim().min(1).max(240)).min(1).max(12),
	aftercareRequirements: z
		.array(z.string().trim().min(1).max(240))
		.min(1)
		.max(12),
	doctorFullName: z.string().trim().max(240).default(""),
	consentConfirmedAt: documentDateLikeStringSchema,
	patientQuestionsAnswered: z.literal(true),
	patientUnderstandsRisks: z.literal(true),
	patientMayWithdrawBeforeIntervention: z.literal(true),
}).strict();

export type InformedConsentPayload = {
	intervention: string;
	toothOrArea: string;
	diagnosisOrIndication: string;
	expectedBenefit: string;
	explainedRisks: string[];
	alternatives: string[];
	aftercareRequirements: string[];
	doctorFullName: string;
	consentConfirmedAt: string;
	patientQuestionsAnswered: true;
	patientUnderstandsRisks: true;
	patientMayWithdrawBeforeIntervention: true;
	plannedAnesthesia?: string | null | undefined;
	materialOrMedicationNotes?: string | null | undefined;
	trustedContactForMedicalInfo?: string | null | undefined;
};
export type InformedConsentPayloadInput = {
	intervention: string;
	toothOrArea: string;
	diagnosisOrIndication: string;
	expectedBenefit: string;
	explainedRisks: string[];
	alternatives: string[];
	aftercareRequirements: string[];
	consentConfirmedAt: string;
	patientQuestionsAnswered: true;
	patientUnderstandsRisks: true;
	patientMayWithdrawBeforeIntervention: true;
	plannedAnesthesia?: string | null | undefined;
	materialOrMedicationNotes?: string | null | undefined;
	trustedContactForMedicalInfo?: string | null | undefined;
	doctorFullName?: string | undefined;
};

export const procedureSpecificConsentPayloadSchema: z.ZodType<ProcedureSpecificConsentPayload, z.ZodTypeDef, ProcedureSpecificConsentPayloadInput> = z.object({
	procedureType: procedureSpecificConsentProcedureSchema,
	procedureName: z.string().trim().min(1).max(500),
	toothOrArea: z.string().trim().min(1).max(240),
	diagnosisOrIndication: z.string().trim().min(1).max(500),
	clinicalToothRows: clinicalToothRowsSchema,
	plannedAnesthesia: z.string().trim().max(300).nullable().optional(),
	materialsAndSystems: z.string().trim().max(700).nullable().optional(),
	patientSpecificRiskFactors: z
		.array(z.string().trim().min(1).max(240))
		.min(1)
		.max(12),
	procedureSpecificRisks: z
		.array(z.string().trim().min(1).max(240))
		.min(1)
		.max(16),
	alternatives: z.array(z.string().trim().min(1).max(240)).min(1).max(12),
	aftercareAndLimits: z.array(z.string().trim().min(1).max(240)).min(1).max(12),
	doctorFullName: z.string().trim().min(1).max(240),
	consentConfirmedAt: documentDateLikeStringSchema,
	localClinicFormAttached: z.boolean(),
	patientQuestionsAnswered: z.literal(true),
	exactProcedureConfirmed: z.literal(true),
	patientUnderstandsSpecificRisks: z.literal(true),
}).strict();

export type ProcedureSpecificConsentPayload = {
	toothOrArea: string;
	diagnosisOrIndication: string;
	alternatives: string[];
	doctorFullName: string;
	consentConfirmedAt: string;
	patientQuestionsAnswered: true;
	procedureType: "veneers" | "implantation" | "sinus_lifting" | "bone_grafting" | "aligners" | "fixed_prosthetics" | "removable_prosthetics"
		| "deep_caries" | "superficial_medium_caries" | "pulpitis_endodontics" | "professional_hygiene" | "teeth_whitening" | "minor_general"
		| "xray_cbct" | "photoprotocol" | "egisz_refusal" | "medical_intervention_refusal" | "warranty_policy" | "warranty_passport"
		| "somatic_health_questionnaire" | "xray_dose_load_sheet" | "therapy_endo_restoration" | "local_anesthesia" | "sedation"
		| "surgery_extraction" | "implantation_bone_graft" | "prosthetics" | "orthodontics" | "hygiene_whitening" | "periodontology" | "other";
	procedureName: string;
	clinicalToothRows: ClinicalToothRows;
	patientSpecificRiskFactors: string[];
	procedureSpecificRisks: string[];
	aftercareAndLimits: string[];
	localClinicFormAttached: boolean;
	exactProcedureConfirmed: true;
	patientUnderstandsSpecificRisks: true;
	plannedAnesthesia?: string | null | undefined;
	materialsAndSystems?: string | null | undefined;
};
export type ProcedureSpecificConsentPayloadInput = {
	toothOrArea: string;
	diagnosisOrIndication: string;
	alternatives: string[];
	doctorFullName: string;
	consentConfirmedAt: string;
	patientQuestionsAnswered: true;
	procedureType: "veneers" | "implantation" | "sinus_lifting" | "bone_grafting" | "aligners" | "fixed_prosthetics" | "removable_prosthetics"
		| "deep_caries" | "superficial_medium_caries" | "pulpitis_endodontics" | "professional_hygiene" | "teeth_whitening" | "minor_general"
		| "xray_cbct" | "photoprotocol" | "egisz_refusal" | "medical_intervention_refusal" | "warranty_policy" | "warranty_passport"
		| "somatic_health_questionnaire" | "xray_dose_load_sheet" | "therapy_endo_restoration" | "local_anesthesia" | "sedation"
		| "surgery_extraction" | "implantation_bone_graft" | "prosthetics" | "orthodontics" | "hygiene_whitening" | "periodontology" | "other";
	procedureName: string;
	clinicalToothRows: ClinicalToothRowsInput;
	patientSpecificRiskFactors: string[];
	procedureSpecificRisks: string[];
	aftercareAndLimits: string[];
	localClinicFormAttached: boolean;
	exactProcedureConfirmed: true;
	patientUnderstandsSpecificRisks: true;
	plannedAnesthesia?: string | null | undefined;
	materialsAndSystems?: string | null | undefined;
};

export const personalDataProcessingConsentPayloadSchema: z.ZodType<PersonalDataProcessingConsentPayload> = z.object({
	operatorLegalName: z.string().trim().min(1).max(240),
	operatorInn: z
		.string()
		.trim()
		.regex(/^\d{10}$|^\d{12}$/),
	operatorAddress: z.string().trim().min(1).max(500),
	processingPurposes: z.array(z.string().trim().min(1).max(240)).min(1).max(12),
	personalDataCategories: z
		.array(z.string().trim().min(1).max(240))
		.min(1)
		.max(20),
	processingActions: z.array(z.string().trim().min(1).max(180)).min(1).max(20),
	thirdPartyTransferRules: z.string().trim().min(1).max(700),
	crossBorderTransferAllowed: z.boolean(),
	automatedDecisionMakingAllowed: z.boolean(),
	retentionPeriod: z.string().trim().min(1).max(300),
	revocationChannel: z.string().trim().min(1).max(500),
	consentGivenAt: documentDateLikeStringSchema,
	patientConfirmedVoluntaryConsent: z.literal(true),
	medicalDataProcessingAcknowledged: z.literal(true),
}).strict();

export type PersonalDataProcessingConsentPayload = {
	operatorLegalName: string;
	operatorInn: string;
	operatorAddress: string;
	processingPurposes: string[];
	personalDataCategories: string[];
	processingActions: string[];
	thirdPartyTransferRules: string;
	crossBorderTransferAllowed: boolean;
	automatedDecisionMakingAllowed: boolean;
	retentionPeriod: string;
	revocationChannel: string;
	consentGivenAt: string;
	patientConfirmedVoluntaryConsent: true;
	medicalDataProcessingAcknowledged: true;
};

export const medicalInterventionRefusalPayloadSchema: z.ZodType<MedicalInterventionRefusalPayload> = z.object({
	refusedIntervention: z.string().trim().min(1).max(500),
	clinicalIndication: z.string().trim().min(1).max(500),
	patientReason: z.string().trim().max(500).nullable().optional(),
	explainedRisks: z.array(z.string().trim().min(1).max(240)).min(1).max(12),
	alternativesOffered: z
		.array(z.string().trim().min(1).max(240))
		.min(1)
		.max(12),
	urgentWarningSigns: z.array(z.string().trim().min(1).max(240)).min(1).max(12),
	doctorFullName: z.string().trim().min(1).max(240),
	refusalConfirmedAt: documentDateLikeStringSchema,
	patientUnderstandsConsequences: z.literal(true),
	secondOpinionOffered: z.literal(true),
	emergencyCareExplained: z.literal(true),
}).strict();

export type MedicalInterventionRefusalPayload = {
	explainedRisks: string[];
	doctorFullName: string;
	refusedIntervention: string;
	clinicalIndication: string;
	alternativesOffered: string[];
	urgentWarningSigns: string[];
	refusalConfirmedAt: string;
	patientUnderstandsConsequences: true;
	secondOpinionOffered: true;
	emergencyCareExplained: true;
	patientReason?: string | null | undefined;
};

export const documentPayloadSchema = z
	.object({
		patientIntakeQuestionnaire:
			patientIntakeQuestionnairePayloadSchema.optional(),
		paidMedicalServicesContract:
			paidMedicalServicesContractPayloadSchema.optional(),
		completedWorksAct: completedWorksActPayloadSchema.optional(),
		treatmentCostEstimate: treatmentCostEstimatePayloadSchema.optional(),
		paymentInvoice: paymentInvoicePayloadSchema.optional(),
		paymentReceipt: paymentReceiptPayloadSchema.optional(),
		installmentPaymentSchedule:
			installmentPaymentSchedulePayloadSchema.optional(),
		minorLegalRepresentativeConsent:
			minorLegalRepresentativeConsentPayloadSchema.optional(),
		warrantyServiceMemo: warrantyServiceMemoPayloadSchema.optional(),
		taxDeductionApplication: taxDeductionApplicationPayloadSchema.optional(),
		taxPaymentSelection: taxPaymentSelectionPayloadSchema.optional(),
		anesthesiaConsentLog: anesthesiaConsentPayloadSchema.optional(),
		prescriptionMedicationOrder: prescriptionMedicationPayloadSchema.optional(),
		labWorkOrder: labWorkOrderPayloadSchema.optional(),
		photoVideoConsent: photoVideoConsentPayloadSchema.optional(),
		xrayCbctReferral: xrayCbctReferralPayloadSchema.optional(),
		medicalDocumentReleaseReceipt:
			medicalDocumentReleaseReceiptPayloadSchema.optional(),
		outpatientMedicalCard025u:
			z.record(z.string(), z.unknown()).optional(),
		dentalMedicalCard043u: dentalMedicalCard043uPayloadSchema.optional(),
		fullForm043u: fullForm043uPayloadSchema.optional(),
		orthodonticCard043_1u: orthodonticCard043_1uPayloadSchema.optional(),
		dailyDentistDiary037u: z.record(z.string(), z.unknown()).optional(),
		summaryDentistStatement039u:
			z.record(z.string(), z.unknown()).optional(),
		medicalCardExtract003vu: medicalCardExtract003vuPayloadSchema.optional(),
		radiationDoseSheet: radiationDoseSheetPayloadSchema.optional(),
		medicalRecordExtract: medicalRecordExtractPayloadSchema.optional(),
		medicalRecordCopyRequest: medicalRecordCopyRequestPayloadSchema.optional(),
		postVisitRecommendations: postVisitRecommendationsPayloadSchema.optional(),
		treatmentPlan: treatmentPlanPayloadSchema.optional(),
		treatmentPlanAcceptance: treatmentPlanAcceptancePayloadSchema.optional(),
		visitAttendanceCertificate:
			visitAttendanceCertificatePayloadSchema.optional(),
		paymentRefundCorrection: paymentRefundCorrectionPayloadSchema.optional(),
		informedConsent: informedConsentPayloadSchema.optional(),
		procedureSpecificConsent: procedureSpecificConsentPayloadSchema.optional(),
		personalDataProcessingConsent:
			personalDataProcessingConsentPayloadSchema.optional(),
		medicalInterventionRefusal:
			medicalInterventionRefusalPayloadSchema.optional(),
	})
	.strict();

export type DocumentPayload = z.infer<typeof documentPayloadSchema>;

export type DocumentPayloadKey = keyof DocumentPayload;

export const taxPaymentSnapshotSchema = z.object({
	createdAt: z.string(),
	taxYear: z.number().int().min(legacyTaxDeductionCertificateMinYear).max(2100),
	taxPayerInn: z
		.string()
		.trim()
		.regex(/^\d{10}$|^\d{12}$/)
		.nullable(),
	paymentIds: z.array(z.string().uuid()).min(1).max(200),
	fiscalReceiptKeys: z.array(z.string().trim().min(1).max(160)).min(1).max(200),
	payments: z.array(paymentSchema).min(1).max(200),
}).strict();

export type TaxPaymentSnapshot = z.infer<typeof taxPaymentSnapshotSchema>;

export const documentPayloadKeysByKind: Partial<
	Record<DocumentKind, readonly DocumentPayloadKey[]>
> = {
	patient_intake_questionnaire: ["patientIntakeQuestionnaire"],
	paid_medical_services_contract: ["paidMedicalServicesContract"],
	completed_works_act: ["completedWorksAct"],
	treatment_cost_estimate: ["treatmentCostEstimate"],
	payment_invoice: ["paymentInvoice"],
	payment_receipt: ["paymentReceipt"],
	installment_payment_schedule: ["installmentPaymentSchedule"],
	minor_legal_representative_consent: ["minorLegalRepresentativeConsent"],
	warranty_service_memo: ["warrantyServiceMemo"],
	tax_deduction_application: ["taxDeductionApplication"],
	tax_deduction_certificate: ["taxPaymentSelection"],
	legacy_tax_deduction_certificate: ["taxPaymentSelection"],
	tax_deduction_registry: ["taxPaymentSelection"],
	anesthesia_consent_log: ["anesthesiaConsentLog"],
	prescription_medication_order: ["prescriptionMedicationOrder"],
	lab_work_order: ["labWorkOrder"],
	photo_video_consent: ["photoVideoConsent"],
	xray_cbct_referral: ["xrayCbctReferral"],
	medical_document_release_receipt: ["medicalDocumentReleaseReceipt"],
	outpatient_medical_card_025u: ["outpatientMedicalCard025u"],
	dental_medical_card_043u: ["dentalMedicalCard043u", "fullForm043u"],
	orthodontic_medical_card_043_1u: ["orthodonticCard043_1u"],
	daily_dentist_diary_037u: ["dailyDentistDiary037u"],
	summary_dentist_statement_039u: ["summaryDentistStatement039u"],
	medical_record_extract: ["medicalRecordExtract", "medicalCardExtract003vu"],
	radiation_dose_sheet: ["radiationDoseSheet"],
	medical_record_copy_request: ["medicalRecordCopyRequest"],
	post_visit_recommendations: ["postVisitRecommendations"],
	treatment_plan: ["treatmentPlan"],
	treatment_plan_acceptance: ["treatmentPlanAcceptance"],
	visit_attendance_certificate: ["visitAttendanceCertificate"],
	payment_refund_correction_request: ["paymentRefundCorrection"],
	informed_consent: ["informedConsent"],
	procedure_specific_consent_packet: ["procedureSpecificConsent"],
	personal_data_processing_consent: ["personalDataProcessingConsent"],
	medical_intervention_refusal: ["medicalInterventionRefusal"],
};

export function documentPayloadAllowedKeys(
	kind: DocumentKind,
): readonly DocumentPayloadKey[] {
	return documentPayloadKeysByKind[kind] ?? [];
}

const DOCUMENT_PAYLOAD_KEYS: readonly DocumentPayloadKey[] =
	documentPayloadSchema.keyof().options;

export function documentPayloadActualKeys(
	payload: DocumentPayload | null | undefined,
): DocumentPayloadKey[] {
	if (!payload) return [];
	return DOCUMENT_PAYLOAD_KEYS.filter((key) => payload[key] !== undefined);
}

export function documentPayloadDisallowedKeys(
	kind: DocumentKind,
	payload: DocumentPayload | null | undefined,
): DocumentPayloadKey[] {
	const allowed = documentPayloadAllowedKeys(kind);
	return documentPayloadActualKeys(payload).filter(
		(key) => !allowed.includes(key),
	);
}

export const documentIssueSignatureModeSchema = z.enum([
	"paper_signed",
	"simple_electronic_signature",
	"enhanced_non_qualified_electronic_signature",
	"qualified_electronic_signature",
]);

export type DocumentIssueSignatureMode = z.infer<
	typeof documentIssueSignatureModeSchema
>;

export const documentIssueVerificationClassSchema = z.enum([
	"touch_vector_advisory",
	"otp_verified",
	"qualified_ukep",
]);

export type DocumentIssueVerificationClass = z.infer<
	typeof documentIssueVerificationClassSchema
>;

export const documentIssueSignatureAttestationSchema: z.ZodType<DocumentIssueSignatureAttestation> = z
	.object({
		mode: documentIssueSignatureModeSchema,
		signedAt: documentDateLikeStringSchema,
		recipientFullName: z.string().trim().min(1).max(240),
		recipientRole: z.string().trim().min(1).max(120),
		staffFullName: z.string().trim().min(1).max(240),
		staffRole: z.string().trim().min(1).max(120),
		identityChecked: z.boolean(),
		documentOpenedAndChecked: z.literal(true),
		recipientSigned: z.literal(true),
		clinicRepresentativeSigned: z.literal(true),
		verificationClass: documentIssueVerificationClassSchema.optional(),
		note: z.string().trim().max(500).nullable().optional(),
	})
	.strict()
	.superRefine((data, ctx) => {
		if (data.verificationClass === "touch_vector_advisory") {
			if (data.mode !== "simple_electronic_signature") {
				ctx.addIssue({
					code: z.ZodIssueCode.custom,
					path: ["verificationClass"],
					message:
						"Класс touch_vector_advisory допустим только для простой электронной подписи.",
				});
			}
			return;
		}
		if (data.verificationClass === "qualified_ukep" && data.mode !== "qualified_electronic_signature") {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["verificationClass"],
				message:
					"Класс qualified_ukep требует режим qualified_electronic_signature.",
			});
		}
		if (
			data.verificationClass === "otp_verified" &&
			data.mode !== "simple_electronic_signature" &&
			data.mode !== "enhanced_non_qualified_electronic_signature"
		) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["verificationClass"],
				message:
					"Класс otp_verified допустим только для электронной подписи ПЭП/УНЭП.",
			});
		}
		if (data.identityChecked !== true) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["identityChecked"],
				message:
					"Подтверждение проверки личности обязательно для выбранного класса подписи.",
			});
		}
	});

export type DocumentIssueSignatureAttestation = {
	recipientFullName: string;
	mode: "paper_signed" | "simple_electronic_signature" | "enhanced_non_qualified_electronic_signature" | "qualified_electronic_signature";
	signedAt: string;
	recipientRole: string;
	staffFullName: string;
	staffRole: string;
	identityChecked: boolean;
	documentOpenedAndChecked: true;
	recipientSigned: true;
	clinicRepresentativeSigned: true;
	verificationClass?: DocumentIssueVerificationClass | undefined;
	note?: string | null | undefined;
};

export const issueDocumentSchema: z.ZodType<IssueDocumentInput> = z
	.object({
		signatureAttestation: documentIssueSignatureAttestationSchema,
		signatureSvg: z.string().nullable().optional(),
		pepCode: z.string().nullable().optional(),
	})
	.strict();

export type IssueDocumentInput = {
	signatureAttestation: DocumentIssueSignatureAttestation;
	signatureSvg?: string | null | undefined;
	pepCode?: string | null | undefined;
};

export const documentVoidReasonCodeSchema = z.enum([
	"draft_error",
	"issued_in_error",
	"patient_request",
	"duplicate_document",
	"tax_certificate_correction",
	"medical_release_correction",
	"payment_correction",
	"other",
]);

export type DocumentVoidReasonCode = z.infer<
	typeof documentVoidReasonCodeSchema
>;

export const documentVoidAttestationSchema: z.ZodType<DocumentVoidAttestation, z.ZodTypeDef, DocumentVoidAttestationInput> = z
	.object({
		reasonCode: documentVoidReasonCodeSchema,
		reasonText: z.string().trim().min(12).max(700),
		voidedAt: documentDateLikeStringSchema,
		staffFullName: z.string().trim().min(1).max(240),
		staffRole: z.string().trim().min(1).max(120),
		correctionDocumentId: z.string().uuid().nullable().optional(),
		replacementRequired: z.boolean().default(false),
		patientOrPayerNotified: z.boolean().default(false),
		archivePreserved: z.literal(true),
		statusReviewed: z.literal(true),
	})
	.strict();

export type DocumentVoidAttestation = {
	staffFullName: string;
	staffRole: string;
	reasonCode: "other" | "draft_error" | "issued_in_error" | "patient_request" | "duplicate_document" | "tax_certificate_correction" | "medical_release_correction" | "payment_correction";
	reasonText: string;
	voidedAt: string;
	replacementRequired: boolean;
	patientOrPayerNotified: boolean;
	archivePreserved: true;
	statusReviewed: true;
	correctionDocumentId?: string | null | undefined;
};
export type DocumentVoidAttestationInput = {
	staffFullName: string;
	staffRole: string;
	reasonCode: "other" | "draft_error" | "issued_in_error" | "patient_request" | "duplicate_document" | "tax_certificate_correction" | "medical_release_correction" | "payment_correction";
	reasonText: string;
	voidedAt: string;
	archivePreserved: true;
	statusReviewed: true;
	correctionDocumentId?: string | null | undefined;
	replacementRequired?: boolean | undefined;
	patientOrPayerNotified?: boolean | undefined;
};

export const voidDocumentSchema: z.ZodType<VoidDocumentInput, z.ZodTypeDef, VoidDocumentInputInput> = z
	.object({
		voidAttestation: documentVoidAttestationSchema,
	})
	.strict();

export type VoidDocumentInput = {
	voidAttestation: {
		staffFullName: string;
		staffRole: string;
		reasonCode: "other" | "draft_error" | "issued_in_error" | "patient_request" | "duplicate_document" | "tax_certificate_correction" | "medical_release_correction" | "payment_correction";
		reasonText: string;
		voidedAt: string;
		replacementRequired: boolean;
		patientOrPayerNotified: boolean;
		archivePreserved: true;
		statusReviewed: true;
		correctionDocumentId?: string | null | undefined;
	};
};
export type VoidDocumentInputInput = {
	voidAttestation: {
		staffFullName: string;
		staffRole: string;
		reasonCode: "other" | "draft_error" | "issued_in_error" | "patient_request" | "duplicate_document" | "tax_certificate_correction" | "medical_release_correction" | "payment_correction";
		reasonText: string;
		voidedAt: string;
		archivePreserved: true;
		statusReviewed: true;
		correctionDocumentId?: string | null | undefined;
		replacementRequired?: boolean | undefined;
		patientOrPayerNotified?: boolean | undefined;
	};
};

export const documentReleaseJournalEntryKindSchema = z.enum([
	"request_registered",
	"extract_issued",
	"release_completed",
]);

export type DocumentReleaseJournalEntryKind = z.infer<
	typeof documentReleaseJournalEntryKindSchema
>;

export const documentReleaseMaterialKindSchema = z.enum([
	"original",
	"copy",
	"extract",
	"dicom_archive",
	"mixed",
	"other",
]);

export type DocumentReleaseMaterialKind = z.infer<
	typeof documentReleaseMaterialKindSchema
>;

export const documentReleaseJournalEntrySchema: z.ZodType<DocumentReleaseJournalEntry> = z
	.object({
		id: z.string().uuid(),
		entryKind: documentReleaseJournalEntryKindSchema,
		documentId: z.string().uuid(),
		sourceRequestDocumentId: z.string().uuid().nullable(),
		organizationId: z.string().uuid(),
		patientId: z.string().uuid(),
		visitId: z.string().uuid().nullable(),
		materialKind: documentReleaseMaterialKindSchema,
		deliveryMethod: medicalRecordCopyRequestFormatSchema,
		documentTypes: z.array(z.string().trim().min(1).max(180)).min(1).max(20),
		periodStart: z.string().trim().max(40).nullable(),
		periodEnd: z.string().trim().max(40).nullable(),
		recipientFullName: z.string().trim().min(1).max(240),
		recipientIdentityDocument: z.string().trim().max(240).nullable(),
		recipientAuthority: z.string().trim().min(1).max(300),
		deliveredAt: documentDateLikeStringSchema,
		retentionPolicy: z.string().trim().min(1).max(500),
		sourceSnapshotSha256: z
			.string()
			.regex(/^[a-f0-9]{64}$/)
			.nullable(),
		createdAt: z.string(),
		createdByUserId: z.string().uuid().nullable(),
	})
	.strict();

export type DocumentReleaseJournalEntry = {
	recipientFullName: string;
	recipientIdentityDocument: string | null;
	id: string;
	entryKind: "request_registered" | "extract_issued" | "release_completed";
	documentId: string;
	sourceRequestDocumentId: string | null;
	organizationId: string;
	patientId: string;
	visitId: string | null;
	materialKind: "other" | "original" | "copy" | "extract" | "dicom_archive" | "mixed";
	deliveryMethod: "other" | "dicom_archive" | "paper" | "pdf" | "secure_link" | "physical_media";
	documentTypes: string[];
	periodStart: string | null;
	periodEnd: string | null;
	recipientAuthority: string;
	deliveredAt: string;
	retentionPolicy: string;
	sourceSnapshotSha256: string | null;
	createdAt: string;
	createdByUserId: string | null;
};

export const taxXmlSourceSnapshotSchema: z.ZodType<TaxXmlSourceSnapshot, z.ZodTypeDef, TaxXmlSourceSnapshotInput> = z
	.object({
		createdAt: z.string(),
		patient: patientSchema,
		clinicProfile: clinicProfileSchema,
		payments: z.array(paymentSchema),
	})
	.strict();

export type TaxXmlSourceSnapshot = {
	createdAt: string;
	patient: {
		status: "active" | "archived";
		id: string;
		organizationId: string;
		createdAt: string;
		fullName: string;
		birthDate: string | null;
		gender: "other" | "male" | "female" | null;
		phone: string | null;
		email: string | null;
		notes: string | null;
		updatedAt: string;
		administrativeProfile: {
			gender: "other" | "male" | "female" | null;
			identityDocument: string | null;
			taxpayerInn: string | null;
			registrationAddress: string | null;
			residentialAddress: string | null;
			insurancePolicyNumber: string | null;
			snils: string | null;
			legalRepresentativeFullName: string | null;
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
			curatorFunnelStage: "consultation" | "plan_negotiation" | "prepayment" | "treatment_start" | "completed" | null;
			curatorCommissionPercent: number | null;
			curatorNotes: string | null;
			curatorNextContactDate: string | null;
			curatorStageUpdatedAt: string | null;
			curatorPlanStages: Record<string, {
				stage: "consultation" | "plan_negotiation" | "prepayment" | "treatment_start" | "completed";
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
			preferredLocale?: ClinicLocaleCode | null | undefined;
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
	};
	clinicProfile: {
		mode: "solo_doctor" | "one_chair" | "small_clinic" | "network_clinic";
		organizationId: string;
		phone: string | null;
		updatedAt: string;
		clinicName: string;
		legalName: string | null;
		inn: string | null;
		address: string | null;
		timezone: string;
		defaultVisitMinutes: number;
		scheduleDefaults: ClinicScheduleDefaults;
		networkEnabled: boolean;
		egiszEnabled: boolean;
		bankDetails?: string | null | undefined;
		email?: string | null | undefined;
		kpp?: string | null | undefined;
		ogrn?: string | null | undefined;
		website?: string | null | undefined;
		medicalLicenseNumber?: string | null | undefined;
		medicalLicenseIssuedAt?: NullableDocumentDateLikeString;
		medicalLicenseIssuer?: string | null | undefined;
		signatoryName?: string | null | undefined;
		signatoryTitle?: string | null | undefined;
		egiszAutonomousMode?: boolean | undefined;
		specializations?: string[] | undefined;
		workingHours?: StaffWorkingHours | null | undefined;
		currency?: string | undefined;
		currencyCode?: "RUB" | "KZT" | "BYN" | "UZS" | "AMD" | "KGS" | undefined;
		minorUnitDigits?: 0 | 2 | 3 | undefined;
		displayFractionDigits?: 0 | 2 | 3 | undefined;
		regulatoryProfile?: "custom" | "rf_323fz" | "kz_mz" | "by_mz" | "uz_mz" | "am_mz" | undefined;
		themeColor?: string | null | undefined;
		logoUrl?: string | null | undefined;
		stampUrl?: string | null | undefined;
		hasAssistants?: boolean | undefined;
		hasMultipleChairs?: boolean | undefined;
		hasDentalLab?: boolean | undefined;
		hasInsuranceCoPay?: boolean | undefined;
		hasInstallments?: boolean | undefined;
	};
	payments: {
		status: "planned" | "paid" | "refunded" | "voided";
		amountRub: number;
		note: string | null;
		id: string;
		documentId: string | null;
		organizationId: string;
		patientId: string;
		visitId: string | null;
		createdAt: string;
		method: "cash" | "card" | "bank_transfer" | "other" | "online" | "insurance" | "family_wallet" | "split" | "certificate";
		paidAt: string | null;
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
			calculationMethod?: "prepayment" | "full_prepayment" | "partial_prepayment" | "advance" | "advance_offset" | "full_payment"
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
};
export type TaxXmlSourceSnapshotInput = {
	createdAt: string;
	patient: {
		status: "active" | "archived";
		id: string;
		organizationId: string;
		createdAt: string;
		fullName: string;
		birthDate: string | null;
		phone: string | null;
		email: string | null;
		notes: string | null;
		updatedAt: string;
		gender?: "other" | "male" | "female" | null | undefined;
		phoneMasked?: string | null | undefined;
		phoneRevealed?: boolean | undefined;
		weightKg?: number | null | undefined;
		isAnonymous?: boolean | null | undefined;
		anonymousCode?: string | null | undefined;
		allergies?: string | string[] | null | undefined;
		administrativeProfile?: {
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
			legalRepresentativeFullName?: string | null | undefined;
			legalRepresentativeRelationship?: string | null | undefined;
			legalRepresentativeIdentityDocument?: string | null | undefined;
			legalRepresentativePhone?: string | null | undefined;
			familyRelation?: string | null | undefined;
			preferredDocumentRecipient?: string | null | undefined;
			preferredLocale?: ClinicLocaleCode | null | undefined;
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
			curatorFunnelStage?: "consultation" | "plan_negotiation" | "prepayment" | "treatment_start" | "completed" | null | undefined;
			curatorCommissionPercent?: number | null | undefined;
			curatorNotes?: string | null | undefined;
			curatorNextContactDate?: string | null | undefined;
			curatorStageUpdatedAt?: string | null | undefined;
			curatorPlanStages?: Record<string, {
				stage: "consultation" | "plan_negotiation" | "prepayment" | "treatment_start" | "completed";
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
	};
	clinicProfile: {
		mode: "solo_doctor" | "one_chair" | "small_clinic" | "network_clinic";
		organizationId: string;
		phone: string | null;
		updatedAt: string;
		clinicName: string;
		legalName: string | null;
		inn: string | null;
		address: string | null;
		timezone: string;
		defaultVisitMinutes: number;
		scheduleDefaults: ClinicScheduleDefaults;
		networkEnabled: boolean;
		egiszEnabled: boolean;
		bankDetails?: string | null | undefined;
		email?: string | null | undefined;
		kpp?: string | null | undefined;
		ogrn?: string | null | undefined;
		website?: string | null | undefined;
		medicalLicenseNumber?: string | null | undefined;
		medicalLicenseIssuedAt?: NullableDocumentDateLikeString;
		medicalLicenseIssuer?: string | null | undefined;
		signatoryName?: string | null | undefined;
		signatoryTitle?: string | null | undefined;
		egiszAutonomousMode?: boolean | undefined;
		specializations?: string[] | undefined;
		workingHours?: StaffWorkingHours | null | undefined;
		currency?: string | undefined;
		currencyCode?: "RUB" | "KZT" | "BYN" | "UZS" | "AMD" | "KGS" | undefined;
		minorUnitDigits?: 0 | 2 | 3 | undefined;
		displayFractionDigits?: 0 | 2 | 3 | undefined;
		regulatoryProfile?: "custom" | "rf_323fz" | "kz_mz" | "by_mz" | "uz_mz" | "am_mz" | undefined;
		themeColor?: string | null | undefined;
		logoUrl?: string | null | undefined;
		stampUrl?: string | null | undefined;
		hasAssistants?: boolean | undefined;
		hasMultipleChairs?: boolean | undefined;
		hasDentalLab?: boolean | undefined;
		hasInsuranceCoPay?: boolean | undefined;
		hasInstallments?: boolean | undefined;
	};
	payments: {
		status: "planned" | "paid" | "refunded" | "voided";
		amountRub: number;
		note: string | null;
		id: string;
		documentId: string | null;
		organizationId: string;
		patientId: string;
		visitId: string | null;
		createdAt: string;
		method: "cash" | "card" | "bank_transfer" | "other" | "online" | "insurance" | "family_wallet" | "split" | "certificate";
		paidAt: string | null;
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
			calculationMethod?: "prepayment" | "full_prepayment" | "partial_prepayment" | "advance" | "advance_offset" | "full_payment"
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
};

export const taxXmlSnapshotSchema: z.ZodType<TaxXmlSnapshot> = z
	.object({
		fileName: z.string().trim().min(1).max(180),
		xml: z.string().min(1),
		sha256: z.string().regex(/^[a-f0-9]{64}$/),
		createdAt: z.string(),
		taxOfficeCode: z.string().regex(/^\d{4}$/),
		sourceSnapshotSha256: z.string().regex(/^[a-f0-9]{64}$/),
	})
	.strict();

export type TaxXmlSnapshot = {
	sourceSnapshotSha256: string;
	createdAt: string;
	fileName: string;
	xml: string;
	sha256: string;
	taxOfficeCode: string;
};

export const documentStatusSchema = z.enum(["draft", "issued", "voided"]);

export type DocumentStatus = z.infer<typeof documentStatusSchema>;

export const generatedDocumentSchema = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	patientId: z.string().uuid(),
	visitId: z.string().uuid().nullable(),
	kind: documentKindSchema,
	title: z.string(),
	status: documentStatusSchema,
	issuedAt: z.string().nullable(),
	/*
	 * Сумма выданного документа. Было z.number().nonnegative(): копейки
	 * проходили, но проходило и 1500,5555, и 0,001 — то есть значение, которое
	 * колонка generated_documents.total_amount_rub типа numeric(12, 2) молча
	 * обрежет, а
	 * документ на руках у пациента и запись в базе разойдутся. Точность до
	 * копейки теперь обязательна.
	 */
	totalAmountRub: nonNegativeMoneyRubSchema.nullable(),
	totalAmountKopecks: z.number().int().nonnegative().nullable().optional(),
	taxYear: z
		.number()
		.int()
		.min(legacyTaxDeductionCertificateMinYear)
		.max(2100)
		.nullable()
		.optional(),
	taxPayerInn: z
		.string()
		.trim()
		.regex(/^\d{10}$|^\d{12}$/)
		.nullable()
		.optional(),
	taxPaymentSnapshot: taxPaymentSnapshotSchema.nullable().optional(),
	payload: documentPayloadSchema.nullable().optional(),
	signatureAttestation: documentIssueSignatureAttestationSchema
		.nullable()
		.optional(),
	voidAttestation: documentVoidAttestationSchema.nullable().optional(),
	releaseJournalEntry: documentReleaseJournalEntrySchema.nullable().optional(),
	taxXmlSourceSnapshot: taxXmlSourceSnapshotSchema.nullable().optional(),
	taxXmlSnapshot: taxXmlSnapshotSchema.nullable().optional(),
	storagePath: z.string().nullable().optional(),
	issuedSnapshotSha256: z.string().nullable().optional(),
	issuedSnapshotCreatedAt: z.string().nullable().optional(),
	issuedByUserId: z.string().uuid().nullable().optional(),
	voidedAt: z.string().nullable().optional(),
	voidedByUserId: z.string().uuid().nullable().optional(),
	signatureSvg: z.string().nullable().optional(),
	cryptoSignaturePkcs7: z.string().nullable().optional(),
	doctorSignaturePkcs7: z.string().nullable().optional(),
	doctorCertSerial: z.string().nullable().optional(),
	doctorCertSubject: z.string().nullable().optional(),
	doctorSignedAt: z.string().nullable().optional(),
	frozenPdfPath: z.string().nullable().optional(),
	frozenPdfSha256: z.string().nullable().optional(),
	frozenPdfSizeBytes: z.number().int().nullable().optional(),
	stampedPdfPath: z.string().nullable().optional(),
	stampedPdfSha256: z.string().nullable().optional(),
	legalSignatureClass: z.string().nullable().optional(),
}).strict();

export type GeneratedDocument = z.infer<typeof generatedDocumentSchema>;
