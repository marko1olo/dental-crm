import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
	type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { organizations, portalOtpCodes, users } from "./auth.js";
import { payrollClawbackAdjustments } from "./billingModules/billingPaymentsAndFiscalSchema.js";
import { labOrders } from "./clinical/clinicalRulesModules/clinicalProtocolsTables.js";
import { generatedDocuments } from "./clinical/documents/generatedDocumentsTable.js";
import { visits } from "./clinical/visitsSchema.js";
import { orthoTreatmentCourses } from "./implantsAndOrtho.js";
import { patients } from "./patientsSchema/patientCore.js";
import { patientRecalls } from "./patientsSchema/patientMedicalData.js";
import { warrantyCertificates } from "./warranties.js";

export const pepAgreements = pgTable(
	"pep_agreements",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		representativeId: uuid("representative_id"),
		signerRole: text("signer_role").notNull().default("patient"),
		trustedPhoneE164: text("trusted_phone_e164").notNull(),
		establishedVia: text("established_via")
			.notNull()
			.default("in_clinic_passport"),
		agreementVersion: text("agreement_version")
			.notNull()
			.default("v1.0-63fz"),
		clinicDocumentId: uuid("clinic_document_id").references(
			() => generatedDocuments.id,
			{ onDelete: "set null" },
		),
		acceptedAt: timestamp("accepted_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		revokedAt: timestamp("revoked_at", { withTimezone: true }),
		createdByUserId: uuid("created_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		metadataJson: jsonb("metadata_json")
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgPatientAcceptedIdx: index("idx_pep_agreements_org_patient_accepted").on(
			t.organizationId,
			t.patientId,
			t.acceptedAt,
		),
		orgCreatedIdIdx: index("idx_pep_agreements_org_created_id").on(
			t.organizationId,
			t.createdAt,
			t.id,
		),
	}),
);

export const signingPackets = pgTable(
	"signing_packets",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		visitId: uuid("visit_id").references(() => visits.id, {
			onDelete: "set null",
		}),
		signerRole: text("signer_role").notNull().default("patient"),
		representativeId: uuid("representative_id"),
		signerAgeRegime: text("signer_age_regime")
			.notNull()
			.default("adult_18_plus"),
		channel: text("channel").notNull().default("sms_link"),
		status: text("status").notNull().default("draft"),
		publicTokenHash: text("public_token_hash").notNull().unique(),
		documentIdsJson: jsonb("document_ids_json")
			.$type<string[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		contentVersion: integer("content_version").notNull().default(1),
		packetSha256: text("packet_sha256").notNull(),
		supersededByPacketId: uuid("superseded_by_packet_id").references(
			(): AnyPgColumn => signingPackets.id,
			{ onDelete: "set null" },
		),
		pepAgreementId: uuid("pep_agreement_id").references(
			() => pepAgreements.id,
			{ onDelete: "set null" },
		),
		otpCodeId: uuid("otp_code_id").references(() => portalOtpCodes.id, {
			onDelete: "set null",
		}),
		sentAt: timestamp("sent_at", { withTimezone: true }),
		otpVerifiedAt: timestamp("otp_verified_at", { withTimezone: true }),
		completedAt: timestamp("completed_at", { withTimezone: true }),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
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
		orgPatientCreatedIdx: index("idx_signing_packets_org_patient_created").on(
			t.organizationId,
			t.patientId,
			t.createdAt,
			t.id,
		),
		orgVisitIdx: index("idx_signing_packets_org_visit").on(
			t.organizationId,
			t.visitId,
		),
	}),
);

export const visitLegalEvidenceSnapshots = pgTable(
	"visit_legal_evidence_snapshots",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		visitId: uuid("visit_id")
			.notNull()
			.references(() => visits.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		clinicalProfile: text("clinical_profile").notNull(),
		ageRegime: text("age_regime").notNull().default("adult_18_plus"),
		isDmsVisit: boolean("is_dms_visit").notNull().default(false),
		refusalOverrideApplied: boolean("refusal_override_applied")
			.notNull()
			.default(false),
		scorePercent: integer("score_percent").notNull(),
		missingItemsJson: jsonb("missing_items_json")
			.$type<Record<string, unknown>[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		allItemsJson: jsonb("all_items_json")
			.$type<Record<string, unknown>[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		evaluatedByUserId: uuid("evaluated_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		evaluatedAt: timestamp("evaluated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgVisitEvalIdx: index("idx_visit_evidence_org_visit_eval").on(
			t.organizationId,
			t.visitId,
			t.evaluatedAt,
		),
		orgCreatedIdIdx: index("idx_visit_evidence_org_created_id").on(
			t.organizationId,
			t.createdAt,
			t.id,
		),
	}),
);

export const warrantyCheckupCycles = pgTable(
	"warranty_checkup_cycles",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		warrantyCertificateId: uuid("warranty_certificate_id")
			.notNull()
			.references(() => warrantyCertificates.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		patientRecallId: uuid("patient_recall_id").references(
			() => patientRecalls.id,
			{ onDelete: "set null" },
		),
		cycleNumber: integer("cycle_number").notNull().default(1),
		windowStartDate: timestamp("window_start_date", {
			withTimezone: true,
		}).notNull(),
		windowEndDate: timestamp("window_end_date", {
			withTimezone: true,
		}).notNull(),
		status: text("status").notNull().default("scheduled"),
		notice1OutboxId: uuid("notice_1_outbox_id"),
		notice1SentAt: timestamp("notice_1_sent_at", { withTimezone: true }),
		notice1DeliveredAt: timestamp("notice_1_delivered_at", {
			withTimezone: true,
		}),
		notice2OutboxId: uuid("notice_2_outbox_id"),
		notice2SentAt: timestamp("notice_2_sent_at", { withTimezone: true }),
		notice2DeliveredAt: timestamp("notice_2_delivered_at", {
			withTimezone: true,
		}),
		deliveredNoticesCount: integer("delivered_notices_count")
			.notNull()
			.default(0),
		completedVisitId: uuid("completed_visit_id").references(() => visits.id, {
			onDelete: "set null",
		}),
		completedAt: timestamp("completed_at", { withTimezone: true }),
		missedEvaluatedAt: timestamp("missed_evaluated_at", {
			withTimezone: true,
		}),
		notes: text("notes"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgCertCycleUq: uniqueIndex("uq_warranty_checkup_cycles_org_cert_num").on(
			t.organizationId,
			t.warrantyCertificateId,
			t.cycleNumber,
		),
		orgPatientWindowIdx: index("idx_warranty_checkup_cycles_org_patient").on(
			t.organizationId,
			t.patientId,
			t.windowEndDate,
		),
		orgCreatedIdIdx: index("idx_warranty_checkup_cycles_org_created_id").on(
			t.organizationId,
			t.createdAt,
			t.id,
		),
	}),
);

export const warrantyClaims = pgTable(
	"warranty_claims",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		warrantyCertificateId: uuid("warranty_certificate_id").references(
			() => warrantyCertificates.id,
			{ onDelete: "set null" },
		),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		visitId: uuid("visit_id").references(() => visits.id, {
			onDelete: "set null",
		}),
		toothNumberFdi: integer("tooth_number_fdi"),
		defectDescription: text("defect_description").notNull(),
		responsibility: text("responsibility").notNull().default("undetermined"),
		status: text("status").notNull().default("opened"),
		originalDoctorId: uuid("original_doctor_id").references(() => users.id, {
			onDelete: "set null",
		}),
		reworkDoctorId: uuid("rework_doctor_id").references(() => users.id, {
			onDelete: "set null",
		}),
		labOrderId: uuid("lab_order_id").references(() => labOrders.id, {
			onDelete: "set null",
		}),
		payrollClawbackAdjustmentId: uuid(
			"payroll_clawback_adjustment_id",
		).references(() => payrollClawbackAdjustments.id, {
			onDelete: "set null",
		}),
		materialLossKopecks: bigint("material_loss_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		labRemakeCostKopecks: bigint("lab_remake_cost_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		clawbackAmountKopecks: bigint("clawback_amount_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		resolutionNotes: text("resolution_notes"),
		openedByUserId: uuid("opened_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		resolvedAt: timestamp("resolved_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgCreatedIdIdx: index("idx_warranty_claims_org_created_id").on(
			t.organizationId,
			t.createdAt,
			t.id,
		),
		orgCertIdx: index("idx_warranty_claims_org_cert").on(
			t.organizationId,
			t.warrantyCertificateId,
		),
	}),
);

export const judicialDossierExports = pgTable(
	"judicial_dossier_exports",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		caseReference: text("case_reference"),
		purpose: text("purpose").notNull().default("court_defense"),
		status: text("status").notNull().default("ready"),
		zipStoragePath: text("zip_storage_path").notNull(),
		zipSha256: text("zip_sha256").notNull(),
		zipSizeBytes: bigint("zip_size_bytes", { mode: "bigint" })
			.notNull()
			.default(0n),
		manifestJson: jsonb("manifest_json")
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		auditChainVerified: boolean("audit_chain_verified")
			.notNull()
			.default(false),
		auditChainCheckedRows: integer("audit_chain_checked_rows")
			.notNull()
			.default(0),
		auditChainBrokenReason: text("audit_chain_broken_reason"),
		peakRssDeltaBytes: bigint("peak_rss_delta_bytes", { mode: "bigint" })
			.notNull()
			.default(0n),
		createdByUserId: uuid("created_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgPatientCreatedIdx: index("idx_judicial_dossier_org_patient_created").on(
			t.organizationId,
			t.patientId,
			t.createdAt,
			t.id,
		),
	}),
);

export const orthodonticHandoverActs = pgTable(
	"orthodontic_handover_acts",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		courseId: uuid("course_id")
			.notNull()
			.references(() => orthoTreatmentCourses.id, { onDelete: "restrict" }),
		handoverType: text("handover_type").notNull(),
		reason: text("reason").notNull(),
		previousDoctorId: uuid("previous_doctor_id").references(() => users.id, {
			onDelete: "set null",
		}),
		newDoctorId: uuid("new_doctor_id").references(() => users.id, {
			onDelete: "set null",
		}),
		targetClinicName: text("target_clinic_name"),
		clinicalSnapshotJson: jsonb("clinical_snapshot_json")
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		totalCoursePriceKopecks: bigint("total_course_price_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		totalPaidKopecks: bigint("total_paid_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		incurredActualCostKopecks: bigint("incurred_actual_cost_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		doctorEarnedKopecks: bigint("doctor_earned_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		doctorAlreadyPaidKopecks: bigint("doctor_already_paid_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		refundDueToPatientKopecks: bigint("refund_due_to_patient_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		patientAdditionalDueKopecks: bigint("patient_additional_due_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		doctorClawbackOrHoldKopecks: bigint("doctor_clawback_or_hold_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		unearnedAdvanceBalanceKopecks: bigint(
			"unearned_advance_balance_kopecks",
			{ mode: "bigint" },
		)
			.notNull()
			.default(0n),
		newDoctorPoolKopecks: bigint("new_doctor_pool_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		documentId: uuid("document_id").references(() => generatedDocuments.id, {
			onDelete: "set null",
		}),
		actSha256: text("act_sha256").notNull(),
		createdByUserId: uuid("created_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgCourseIdx: index("idx_ortho_handover_acts_org_course").on(
			t.organizationId,
			t.courseId,
			t.createdAt,
			t.id,
		),
	}),
);

export const medicalRecordCopyRequests = pgTable(
	"medical_record_copy_requests",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		requesterKind: text("requester_kind").notNull().default("patient"),
		requesterFullName: text("requester_full_name").notNull(),
		requesterDocumentRef: text("requester_document_ref"),
		urgency: text("urgency").notNull().default("standard_30d"),
		deliveryFormat: text("delivery_format").notNull().default("pdf_bundle"),
		scopeDescription: text("scope_description").notNull(),
		includeDicom: boolean("include_dicom").notNull().default(false),
		visitIdsJson: jsonb("visit_ids_json")
			.$type<string[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		status: text("status").notNull().default("requested"),
		requestedAt: timestamp("requested_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		statutoryDeadlineAt: timestamp("statutory_deadline_at", {
			withTimezone: true,
		}).notNull(),
		issuedAt: timestamp("issued_at", { withTimezone: true }),
		issuedChannel: text("issued_channel"),
		watermarkLabel: text("watermark_label"),
		copyBundlePath: text("copy_bundle_path"),
		copyBundleSha256: text("copy_bundle_sha256"),
		copyBundleSizeBytes: bigint("copy_bundle_size_bytes", { mode: "bigint" }),
		verificationNotes: text("verification_notes"),
		createdByUserId: uuid("created_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		issuedByUserId: uuid("issued_by_user_id").references(() => users.id, {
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
		orgCreatedIdIdx: index("idx_emk_copy_requests_org_created_id").on(
			t.organizationId,
			t.createdAt,
			t.id,
		),
		orgDeadlineIdx: index("idx_emk_copy_requests_org_deadline").on(
			t.organizationId,
			t.statutoryDeadlineAt,
		),
	}),
);

export type PepAgreementRow = typeof pepAgreements.$inferSelect;
export type SigningPacketRow = typeof signingPackets.$inferSelect;
export type VisitLegalEvidenceSnapshotRow =
	typeof visitLegalEvidenceSnapshots.$inferSelect;
export type WarrantyCheckupCycleRow = typeof warrantyCheckupCycles.$inferSelect;
export type WarrantyClaimRow = typeof warrantyClaims.$inferSelect;
export type JudicialDossierExportRow = typeof judicialDossierExports.$inferSelect;
export type OrthodonticHandoverActRow =
	typeof orthodonticHandoverActs.$inferSelect;
export type MedicalRecordCopyRequestRow =
	typeof medicalRecordCopyRequests.$inferSelect;
