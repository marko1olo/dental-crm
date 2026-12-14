import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	index,
	integer,
	jsonb,
	numeric,
	pgTable,
	text,
	timestamp,
	unique,
	uniqueIndex,
	uuid,
	type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { organizations, users } from "./auth.js";
import { payments } from "./billingModules/billingPaymentsAndFiscalSchema.js";
import { generatedDocuments } from "./clinical/documents/generatedDocumentsTable.js";
import { patients } from "./patientsSchema/patientCore.js";

export const taxDeductionSubmissions = pgTable(
	"tax_deduction_submissions",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		documentId: uuid("document_id").references(() => generatedDocuments.id, {
			onDelete: "set null",
		}),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		taxYear: integer("tax_year").notNull(),
		certificateNumber: text("certificate_number").notNull(),
		correctionNumber: integer("correction_number").notNull().default(0),
		payerFullName: text("payer_full_name").notNull(),
		payerInn: text("payer_inn"),
		patientKinshipCode: text("patient_kinship_code").notNull().default("1"),
		code1Kopecks: bigint("code1_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		code2Kopecks: bigint("code2_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		xmlEncoding: text("xml_encoding").notNull().default("windows-1251"),
		xmlFileName: text("xml_file_name"),
		xmlSha256: text("xml_sha256"),
		moSignaturePkcs7: text("mo_signature_pkcs7"),
		submissionChannel: text("submission_channel")
			.notNull()
			.default("paper_and_xml_zip"),
		submissionStatus: text("submission_status").notNull().default("draft"),
		fnsReceiptId: text("fns_receipt_id"),
		fnsErrorDetails: text("fns_error_details"),
		supersedesSubmissionId: uuid("supersedes_submission_id").references(
			(): AnyPgColumn => taxDeductionSubmissions.id,
			{ onDelete: "set null" },
		),
		refundTriggerPaymentId: uuid("refund_trigger_payment_id").references(
			() => payments.id,
			{ onDelete: "set null" },
		),
		calculationBasisJson: jsonb("calculation_basis_json")
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		submittedAt: timestamp("submitted_at", { withTimezone: true }),
		createdByUserId: uuid("created_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgYearCertCorrUq: unique("uq_tax_submissions_org_year_cert_corr").on(
			t.organizationId,
			t.taxYear,
			t.certificateNumber,
			t.correctionNumber,
		),
		orgStatusIdx: index("idx_tax_submissions_org_status").on(
			t.organizationId,
			t.taxYear,
			t.submissionStatus,
			t.createdAt,
			t.id,
		),
	}),
);

export const taxSubmissionPaymentLinks = pgTable(
	"tax_submission_payment_links",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		submissionId: uuid("submission_id")
			.notNull()
			.references(() => taxDeductionSubmissions.id, { onDelete: "restrict" }),
		paymentId: uuid("payment_id")
			.notNull()
			.references(() => payments.id, { onDelete: "restrict" }),
		taxYear: integer("tax_year").notNull(),
		financingKind: text("financing_kind")
			.notNull()
			.default("direct_cash_card_sbp"),
		allocatedCode1Kopecks: bigint("allocated_code1_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		allocatedCode2Kopecks: bigint("allocated_code2_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		isActive: boolean("is_active").notNull().default(true),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		activePerYearUq: uniqueIndex("uq_tax_payment_active_per_year")
			.on(t.organizationId, t.paymentId, t.taxYear)
			.where(sql`${t.isActive} = true`),
		orgSubIdx: index("idx_tax_payment_links_org_sub").on(
			t.organizationId,
			t.submissionId,
		),
	}),
);

export const pdnComplianceProfiles = pgTable("pdn_compliance_profiles", {
	id: uuid("id").primaryKey().default(sql`uuidv7()`),
	organizationId: uuid("organization_id")
		.notNull()
		.unique()
		.references(() => organizations.id, { onDelete: "restrict" }),
	entityLegalForm: text("entity_legal_form").notNull().default("ooo"),
	rknRegistered: boolean("rkn_registered").notNull().default(false),
	rknRegistryNumber: text("rkn_registry_number"),
	rknNotifiedAt: timestamp("rkn_notified_at", { withTimezone: true }),
	dpoUserId: uuid("dpo_user_id").references(() => users.id, {
		onDelete: "set null",
	}),
	dpoFullName: text("dpo_full_name"),
	lnaBundleVersion: integer("lna_bundle_version").notNull().default(1),
	lastLnaGeneratedAt: timestamp("last_lna_generated_at", {
		withTimezone: true,
	}),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});

export const pdnSecurityIncidents = pgTable(
	"pdn_security_incidents",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		severity: text("severity").notNull(),
		title: text("title").notNull(),
		description: text("description").notNull(),
		affectedPatientsCount: integer("affected_patients_count")
			.notNull()
			.default(0),
		detectedAt: timestamp("detected_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		primaryRknDeadlineAt: timestamp("primary_rkn_deadline_at", {
			withTimezone: true,
		}).notNull(),
		investigationRknDeadlineAt: timestamp("investigation_rkn_deadline_at", {
			withTimezone: true,
		}).notNull(),
		rknPrimaryNotifiedAt: timestamp("rkn_primary_notified_at", {
			withTimezone: true,
		}),
		rknPrimaryRefNumber: text("rkn_primary_ref_number"),
		rknFinalNotifiedAt: timestamp("rkn_final_notified_at", {
			withTimezone: true,
		}),
		rknFinalRefNumber: text("rkn_final_ref_number"),
		status: text("status").notNull().default("open"),
		auditExcerptSha256: text("audit_excerpt_sha256"),
		createdByUserId: uuid("created_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgCreatedIdIdx: index("idx_pdn_incidents_org_created_id").on(
			t.organizationId,
			t.createdAt,
			t.id,
		),
	}),
);

export const pdnDestructionActs = pgTable(
	"pdn_destruction_acts",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		actNumber: text("act_number").notNull(),
		subjectPatientId: uuid("subject_patient_id").references(
			() => patients.id,
			{ onDelete: "set null" },
		),
		subjectDisplayMasked: text("subject_display_masked").notNull(),
		legalBasis: text("legal_basis").notNull(),
		destroyedCategoriesJson: jsonb("destroyed_categories_json")
			.$type<string[]>()
			.notNull(),
		destructionMethod: text("destruction_method").notNull(),
		auditLogExcerptJson: jsonb("audit_log_excerpt_json")
			.$type<Record<string, unknown>>()
			.notNull(),
		auditChainVerified: boolean("audit_chain_verified")
			.notNull()
			.default(false),
		commissionMembersJson: jsonb("commission_members_json")
			.$type<Array<{ fullName: string; roleTitle: string }>>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		destroyedAt: timestamp("destroyed_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		retainUntil: timestamp("retain_until", { withTimezone: true }).notNull(),
		documentId: uuid("document_id").references(() => generatedDocuments.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgActNumUq: unique("uq_pdn_destruction_acts_org_num").on(
			t.organizationId,
			t.actNumber,
		),
		orgCreatedIdIdx: index("idx_pdn_destruction_acts_org_created_id").on(
			t.organizationId,
			t.createdAt,
			t.id,
		),
	}),
);

export const vkkQualityAudits = pgTable(
	"vkk_quality_audits",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		quarterKey: text("quarter_key").notNull(),
		auditMode: text("audit_mode").notNull().default("committee"),
		status: text("status").notNull().default("draft"),
		sampledVisitsCount: integer("sampled_visits_count").notNull().default(0),
		meanEvidenceScore: numeric("mean_evidence_score", {
			precision: 5,
			scale: 2,
		})
			.notNull()
			.default("0"),
		findingsJson: jsonb("findings_json")
			.$type<Array<Record<string, unknown>>>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		dmsMeeSummaryJson: jsonb("dms_mee_summary_json")
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		correctivePlanJson: jsonb("corrective_plan_json")
			.$type<Array<Record<string, unknown>>>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		protocolDocumentId: uuid("protocol_document_id").references(
			() => generatedDocuments.id,
			{ onDelete: "set null" },
		),
		signedByUserId: uuid("signed_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		signedAt: timestamp("signed_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgQuarterUq: unique("uq_vkk_quality_audits_org_quarter").on(
			t.organizationId,
			t.quarterKey,
		),
		orgCreatedIdIdx: index("idx_vkk_quality_audits_org_created_id").on(
			t.organizationId,
			t.createdAt,
			t.id,
		),
	}),
);

export type TaxDeductionSubmissionRow =
	typeof taxDeductionSubmissions.$inferSelect;
export type NewTaxDeductionSubmissionRow =
	typeof taxDeductionSubmissions.$inferInsert;
export type TaxSubmissionPaymentLinkRow =
	typeof taxSubmissionPaymentLinks.$inferSelect;
export type PdnComplianceProfileRow = typeof pdnComplianceProfiles.$inferSelect;
export type PdnSecurityIncidentRow = typeof pdnSecurityIncidents.$inferSelect;
export type PdnDestructionActRow = typeof pdnDestructionActs.$inferSelect;
export type VkkQualityAuditRow = typeof vkkQualityAudits.$inferSelect;
