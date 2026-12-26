import { z } from "zod";

// ═══════════════════════════════════════════════════════════════════════════
// Wave L4: FNS KND 1151156 / 1184043, Credit vs Installment, Corrections
// ═══════════════════════════════════════════════════════════════════════════

export const FINANCING_KINDS = [
	"direct_cash_card_sbp",
	"bank_pos_credit",
	"bank_subsidized_installment",
	"clinic_internal_installment",
] as const;
export type TaxFinancingKind = (typeof FINANCING_KINDS)[number];

export const TAX_SUBMISSION_CHANNELS = [
	"paper_and_xml_zip",
	"tks_kontur",
	"tks_saby",
	"tks_astral",
	"lk_ul_manual",
] as const;
export type TaxSubmissionChannel = (typeof TAX_SUBMISSION_CHANNELS)[number];

export const TAX_SUBMISSION_STATUSES = [
	"draft",
	"validated",
	"signed_ukep",
	"exported_or_sent",
	"fns_accepted",
	"fns_rejected",
	"correction_required_after_refund",
	"superseded_by_correction",
	"cancelled_999",
] as const;
export type TaxSubmissionStatus = (typeof TAX_SUBMISSION_STATUSES)[number];

export const taxSubmissionsListQuerySchema = z
	.object({
		taxYear: z.coerce.number().int().min(2020).max(2100).optional(),
		patientId: z.string().uuid().optional(),
		status: z.enum(TAX_SUBMISSION_STATUSES).optional(),
		limit: z.coerce.number().int().min(1).max(200).default(50),
	})
	.strict();
export type TaxSubmissionsListQuery = z.infer<
	typeof taxSubmissionsListQuerySchema
>;

export const taxBatchPrepareItemSchema = z
	.object({
		patientId: z.string().uuid(),
		paymentIds: z.array(z.string().uuid()).min(1).max(200),
		financingKind: z.enum(FINANCING_KINDS).optional(),
		certificateNumber: z.string().trim().min(1).max(64).optional(),
		payerFullName: z.string().trim().min(2).max(200).optional(),
		payerInn: z.string().trim().max(12).nullable().optional(),
		payerBirthDate: z.string().trim().max(32).nullable().optional(),
		payerIdentityDocument: z.string().trim().max(120).nullable().optional(),
		patientKinshipCode: z.enum(["1", "2", "3", "4", "5"]).default("1"),
		taxpayerAnnualIncomeKopecks: z.number().int().nonnegative().optional(),
	})
	.strict();

export const taxBatchPrepareBodySchema = z
	.object({
		taxYear: z.number().int().min(2024).max(2100),
		submissionChannel: z
			.enum(TAX_SUBMISSION_CHANNELS)
			.default("paper_and_xml_zip"),
		xmlEncoding: z.enum(["windows-1251", "UTF-8"]).default("windows-1251"),
		taxOfficeCode: z.string().trim().length(4).optional(),
		items: z.array(taxBatchPrepareItemSchema).min(1).max(100),
	})
	.strict();
export type TaxBatchPrepareBody = z.infer<typeof taxBatchPrepareBodySchema>;

export const issueTaxCorrectionBodySchema = z
	.object({
		refundTriggerPaymentId: z.string().uuid().nullable().optional(),
		refundedCode1Kopecks: z.number().int().nonnegative().optional(),
		refundedCode2Kopecks: z.number().int().nonnegative().optional(),
		forceCancel999: z.boolean().default(false),
		reason: z.string().trim().max(1000).optional(),
	})
	.strict();
export type IssueTaxCorrectionBody = z.infer<
	typeof issueTaxCorrectionBodySchema
>;

export const exportTksZipBodySchema = z
	.object({
		submissionChannel: z.enum(TAX_SUBMISSION_CHANNELS).optional(),
		moSignaturePkcs7: z.string().trim().min(16).optional(),
		certThumbprint: z.string().trim().min(8).max(64).optional(),
		notifyPatient: z.boolean().default(true),
		responseFormat: z.enum(["zip", "json"]).default("json"),
	})
	.strict();
export type ExportTksZipBody = z.infer<typeof exportTksZipBodySchema>;

// ═══════════════════════════════════════════════════════════════════════════
// Wave L5: EGISZ Order 209n SLA & DSS, MDLP 10531 / 531 / 552 Router
// ═══════════════════════════════════════════════════════════════════════════

export const EGISZ_SIGNING_MODES = [
	"browser_cades",
	"server_cli_batch",
	"cryptopro_dss_cloud",
] as const;
export type EgiszSigningMode = (typeof EGISZ_SIGNING_MODES)[number];

export const egiszSlaMonitorQuerySchema = z
	.object({
		onlyBreachedOrWarning: z
			.enum(["true", "false"])
			.optional()
			.default("false"),
		limit: z.coerce.number().int().min(1).max(200).default(50),
	})
	.strict();
export type EgiszSlaMonitorQuery = z.infer<typeof egiszSlaMonitorQuerySchema>;

export const egiszBatchSignMoBodySchema = z
	.object({
		outboxIds: z.array(z.string().uuid()).min(1).max(100),
		signingMode: z.enum(EGISZ_SIGNING_MODES).default("server_cli_batch"),
		moCertThumbprint: z.string().trim().min(8).max(64).optional(),
		moCertSerial: z.string().trim().min(2).max(128).optional(),
		moCertSubject: z.string().trim().min(2).max(500).optional(),
		moSignaturePkcs7: z.string().trim().min(16).optional(),
		signerUserId: z.string().uuid().optional(),
		dssUserLogin: z.string().trim().min(2).max(120).optional(),
		pinCode: z.string().trim().max(32).optional(),
	})
	.strict();
export type EgiszBatchSignMoBody = z.infer<typeof egiszBatchSignMoBodySchema>;

export const egiszDssSignRequestBodySchema = z
	.object({
		outboxIds: z.array(z.string().uuid()).min(1).max(50),
		signerUserId: z.string().uuid().optional(),
		dssUserLogin: z.string().trim().min(2).max(120).optional(),
		pinCode: z.string().trim().max(32).optional(),
	})
	.strict();
export type EgiszDssSignRequestBody = z.infer<
	typeof egiszDssSignRequestBodySchema
>;

export const MDLP_SCHEMA_CODES = ["10531", "531", "552"] as const;
export type MdlpSchemaCode = (typeof MDLP_SCHEMA_CODES)[number];

export const mdlpBatchRouteItemSchema = z
	.object({
		sgtin: z.string().trim().min(20).max(64),
		gtin: z.string().trim().max(14).optional(),
		serialNumber: z.string().trim().max(32).optional(),
		series: z.string().trim().max(64).nullable().optional(),
		costKopecks: z.number().int().nonnegative().nullable().optional(),
		tradeName: z.string().trim().max(255).nullable().optional(),
		inn: z.string().trim().max(255).nullable().optional(),
	})
	.strict();

export const mdlpBatchRouteBodySchema = z
	.object({
		visitId: z.string().uuid().nullable().optional(),
		patientId: z.string().uuid().nullable().optional(),
		doctorId: z.string().uuid().nullable().optional(),
		registrarDeviceId: z.string().uuid().nullable().optional(),
		disposalReason: z
			.enum([
				"medical_care",
				"registrar_emergency",
				"defect",
				"expired",
				"damage",
			])
			.default("medical_care"),
		emergencyManualMode: z.boolean().default(false),
		emergencyActReason: z.string().trim().max(500).optional(),
		docNum: z.string().trim().min(1).max(64).optional(),
		docDate: z.string().trim().max(32).optional(),
		items: z.array(mdlpBatchRouteItemSchema).min(1).max(100),
		dispatchImmediately: z.boolean().default(false),
	})
	.strict();
export type MdlpBatchRouteBody = z.infer<typeof mdlpBatchRouteBodySchema>;

// ═══════════════════════════════════════════════════════════════════════════
// Wave L6: 152-FZ / 420-FZ / RKN 179, VKK Order 785n & DMS Legal Preflight
// ═══════════════════════════════════════════════════════════════════════════

export const PDN_LEGAL_FORMS = ["ip_solo", "ip_with_staff", "ooo"] as const;
export type PdnLegalForm = (typeof PDN_LEGAL_FORMS)[number];

export const generatePdnLnaBundleBodySchema = z
	.object({
		entityLegalForm: z.enum(PDN_LEGAL_FORMS).optional(),
		rknRegistered: z.boolean().optional(),
		rknRegistryNumber: z.string().trim().max(64).nullable().optional(),
		dpoFullName: z.string().trim().max(200).nullable().optional(),
		dpoUserId: z.string().uuid().nullable().optional(),
	})
	.strict();
export type GeneratePdnLnaBundleBody = z.infer<
	typeof generatePdnLnaBundleBodySchema
>;

export const PDN_INCIDENT_SEVERITIES = [
	"suspected",
	"confirmed_non_special",
	"confirmed_medical_special",
] as const;
export type PdnIncidentSeverity = (typeof PDN_INCIDENT_SEVERITIES)[number];

export const PDN_INCIDENT_STATUSES = [
	"open",
	"primary_sent",
	"closed",
	"false_positive",
] as const;
export type PdnIncidentStatus = (typeof PDN_INCIDENT_STATUSES)[number];

export const createPdnIncidentBodySchema = z
	.object({
		severity: z.enum(PDN_INCIDENT_SEVERITIES),
		title: z.string().trim().min(3).max(255),
		description: z.string().trim().min(5).max(4000),
		affectedPatientsCount: z.number().int().nonnegative().default(0),
		detectedAtIso: z.string().datetime({ offset: true }).optional(),
	})
	.strict();
export type CreatePdnIncidentBody = z.infer<
	typeof createPdnIncidentBodySchema
>;

export const updatePdnIncidentBodySchema = z
	.object({
		status: z.enum(PDN_INCIDENT_STATUSES),
		rknPrimaryRefNumber: z.string().trim().max(128).nullable().optional(),
		rknFinalRefNumber: z.string().trim().max(128).nullable().optional(),
	})
	.strict();
export type UpdatePdnIncidentBody = z.infer<
	typeof updatePdnIncidentBodySchema
>;

export const createPdnDestructionActBodySchema = z
	.object({
		subjectPatientId: z.string().uuid().nullable().optional(),
		subjectDisplayMasked: z.string().trim().min(2).max(200),
		legalBasis: z.string().trim().min(3).max(500),
		destroyedCategories: z.array(z.string().trim().min(2).max(120)).min(1).max(30),
		destructionMethod: z
			.string()
			.trim()
			.min(3)
			.max(255)
			.default("Программное обезличивание и стирание неклинических полей БД"),
		commissionMembers: z
			.array(
				z
					.object({
						fullName: z.string().trim().min(2).max(160),
						roleTitle: z.string().trim().min(2).max(160),
					})
					.strict(),
			)
			.max(10)
			.optional(),
		revokeMarketingConsents: z.boolean().default(true),
	})
	.strict();
export type CreatePdnDestructionActBody = z.infer<
	typeof createPdnDestructionActBodySchema
>;

export const VKK_AUDIT_MODES = ["solo_ip", "committee"] as const;
export type VkkAuditMode = (typeof VKK_AUDIT_MODES)[number];

export const generateVkkAuditBodySchema = z
	.object({
		quarterKey: z
			.string()
			.trim()
			.regex(/^\d{4}-Q[1-4]$/, "Формат квартала: YYYY-Q1..Q4"),
		auditMode: z.enum(VKK_AUDIT_MODES).optional(),
		sampleSize: z.number().int().min(1).max(50).default(10),
		correctiveMeasures: z.array(z.string().trim().min(3).max(500)).max(20).optional(),
		signImmediately: z.boolean().default(false),
	})
	.strict();
export type GenerateVkkAuditBody = z.infer<typeof generateVkkAuditBodySchema>;

export const dmsPreflightLegalBodySchema = z
	.object({
		requireImagingForEndoAndSurgery: z.boolean().default(true),
		requireSignedIds: z.boolean().default(true),
	})
	.strict();
export type DmsPreflightLegalBody = z.infer<typeof dmsPreflightLegalBodySchema>;
