import type { FiscalReceiptDetails } from "@dental/shared";
import { sql, relations } from "drizzle-orm";
import {
	type AnyPgColumn,
	bigint,
	boolean,
	date,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	unique,
	uniqueIndex,
	uuid,
	varchar,
} from "drizzle-orm/pg-core";
import {
	ledgerPaymentMethod,
	paymentMethod,
	paymentStatus,
} from "../_common.js";
import { clinics, organizations, users } from "../auth.js";
import { visits } from "../clinical.js";
import {
	accountingPeriods,
	doctorPayrollStatements,
	installmentContracts,
} from "../finance.js";
import { patients } from "../patients.js";
import { workstationProfiles } from "../settingsV2.js";
import { patientInvoices } from "./billingInvoicesSchema.js";

export const payments = pgTable(
	"payments",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		clinicId: uuid("clinic_id").references(() => clinics.id, {
			onDelete: "set null",
		}),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id),
		visitId: uuid("visit_id").references(() => visits.id, {
			onDelete: "set null",
		}),
		documentId: uuid("document_id"),
		parentPaymentId: uuid("parent_payment_id").references(
			(): AnyPgColumn => payments.id,
			{ onDelete: "set null" },
		),
		invoiceId: uuid("invoice_id").references(() => patientInvoices.id, {
			onDelete: "set null",
		}),
		installmentContractId: uuid("installment_contract_id").references(
			() => installmentContracts.id,
			{ onDelete: "set null" },
		),
		clientMutationId: text("client_mutation_id"),
		amountKopecks: bigint("amount_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		method: paymentMethod("method").notNull().default("card"),
		status: paymentStatus("status").notNull().default("paid"),
		paidAt: timestamp("paid_at", { withTimezone: true }).notNull().defaultNow(),
		fiscalReceiptNumber: text("fiscal_receipt_number"),
		fiscalReceiptIssuedAt: timestamp("fiscal_receipt_issued_at", { withTimezone: true, mode: "string" }),
		fiscalReceiptUrl: text("fiscal_receipt_url"),
		fiscalReceipt: jsonb("fiscal_receipt").$type<FiscalReceiptDetails | null>(),
		payerFullName: text("payer_full_name"),
		payerInn: text("payer_inn"),
		payerBirthDate: date("payer_birth_date", { mode: "string" }),
		payerIdentityDocument: text("payer_identity_document"),
		payerRelationship: text("payer_relationship"),
		taxDeductionCode: text("tax_deduction_code"),
		legacyAdvanceAlreadyFiscalized: boolean("legacy_advance_already_fiscalized")
			.notNull()
			.default(false),
		legacyFiscalDocNumber: text("legacy_fiscal_doc_number"),
		legacyFiscalReceiptDate: timestamp("legacy_fiscal_receipt_date", { withTimezone: true }),
		legacyAdvanceRemainingKopecks: bigint("legacy_advance_remaining_kopecks", { mode: "bigint" }),
		note: text("note"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => {
		return {
			idxPaymentsOrgPaidAt: index("idx_payments_org_paid_at").on(
				table.organizationId,
				table.paidAt,
			),
			idxPaymentsOrgCreatedDesc: index("idx_payments_org_created_desc").on(
				table.organizationId,
				table.createdAt.desc(),
			),
			idxPaymentsOrgPatientCreated: index("idx_payments_org_patient_created").on(
				table.organizationId,
				table.patientId,
				table.createdAt,
			),
			idxPaymentsOrgStatus: index("idx_payments_org_status").on(
				table.organizationId,
				table.status,
			),
			paymentsOrgClientMutationUnique: unique(
				"payments_org_client_mutation_unique",
			).on(table.organizationId, table.clientMutationId),
			idxPaymentsPatientId: index("idx_payments_patient_id").on(table.patientId),
			idxPaymentsVisitId: index("idx_payments_visit_id").on(table.visitId),
			documentIdIdx: index("payments_document_id_idx").on(table.documentId),
			parentPaymentIdIdx: index("payments_parent_payment_id_idx").on(
				table.parentPaymentId,
			),
			invoiceIdIdx: index("payments_invoice_id_idx").on(table.invoiceId),
			installmentContractIdIdx: index(
				"payments_installment_contract_id_idx",
			).on(table.installmentContractId),
			clinicIdIdx: index("payments_clinic_id_idx").on(table.clinicId),
		};
	},
);

export const fiscalReceiptQueue = pgTable(
	"fiscal_receipt_queue",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		paymentId: uuid("payment_id").references(() => payments.id, {
			onDelete: "set null",
		}),
		visitId: uuid("visit_id").references(() => visits.id, {
			onDelete: "set null",
		}),
		workstationId: uuid("workstation_id").references(
			() => workstationProfiles.id,
			{ onDelete: "set null" },
		),
		fiscalProvider: text("fiscal_provider").notNull().default("atol_dto10"),
		externalRequestId: text("external_request_id"),
		nextRetryAt: timestamp("next_retry_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		markingValidationJson: jsonb("marking_validation_json").$type<
			Record<string, unknown> | null
		>(),
		clientMutationId: text("client_mutation_id"),
		receiptType: varchar("receipt_type", { length: 32 }).notNull(),
		status: varchar("status", { length: 32 })
			.$type<
				| "pending_print"
				| "printing"
				| "printed"
				| "hardware_offline"
				| "offline_pending"
				| "dead_letter"
				| "failed"
			>()
			.notNull()
			.default("pending_print"),
		payloadJson: jsonb("payload_json").notNull(),
		retryCount: integer("retry_count").notNull().default(0),
		lastError: text("last_error"),
		printedAt: timestamp("printed_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => ({
		idxFiscalReceiptQueueOrgStatus: index(
			"idx_fiscal_receipt_queue_org_status",
		).on(table.organizationId, table.status),
		idxFiscalReceiptQueueOrgCreatedAt: index(
			"idx_fiscal_receipt_queue_org_created_at",
		).on(table.organizationId, table.createdAt),
		idxFiscalReceiptQueuePaymentId: index(
			"idx_fiscal_receipt_queue_payment_id",
		).on(table.paymentId),
		idxFiscalReceiptQueueVisitId: index(
			"idx_fiscal_receipt_queue_visit_id",
		).on(table.visitId),
		fiscalReceiptQueueOrgClientMutationUnique: unique(
			"fiscal_receipt_queue_org_client_mutation_unique",
		).on(table.organizationId, table.clientMutationId),
		orgExtReqUnique: uniqueIndex("uq_fiscal_receipt_queue_org_ext_req")
			.on(table.organizationId, table.externalRequestId)
			.where(sql`${table.externalRequestId} IS NOT NULL`),
		retryIdx: index("idx_fiscal_receipt_queue_retry").on(
			table.status,
			table.nextRetryAt,
		),
	}),
);

export type FiscalReceiptQueueItem = typeof fiscalReceiptQueue.$inferSelect;

export type NewFiscalReceiptQueueItem = typeof fiscalReceiptQueue.$inferInsert;

// #58 — финансы::закрепение_денег_за_врачами_или_услугами
export const advanceDepositTaggings = pgTable(
	"advance_deposit_taggings",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		patientId: uuid("patient_id").references(() => patients.id, {
			onDelete: "restrict",
		}),
		patientName: text("patient_name").notNull(),
		depositAmountKopecks: bigint("deposit_amount_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		taggedTargetType: text("tagged_target_type").notNull(),
		taggedTargetName: text("tagged_target_name").notNull(),
		allocationStatus: text("allocation_status").default("pinned").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		organizationIdIdx: index("advance_deposit_taggings_organizationId_idx").on(
			t.organizationId,
		),
		patientIdIdx: index("advance_deposit_taggings_patient_id_idx").on(
			t.patientId,
		),
		orgPatientOpenIdx: index("idx_advance_deposit_taggings_org_patient_open")
			.on(t.organizationId, t.patientId, t.id)
			.where(sql`${t.allocationStatus} IN ('unallocated', 'pinned')`),
	}),
);

export const sberbankTransactions = pgTable(
	"sberbank_transactions",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		orderId: text("order_id").notNull(),
		amountKopecks: bigint("amount_kopecks", { mode: "bigint" }).notNull(),
		status: text("status").notNull(),
		patientId: uuid("patient_id").notNull(),
		visitId: text("visit_id"),
		documentId: text("document_id"),
		invoiceId: text("invoice_id"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true }),
	},
	(t) => ({
		organizationIdIdx: index("sberbank_transactions_organizationId_idx").on(
			t.organizationId,
		),
		patientIdIdx: index("sberbank_transactions_patient_id_idx").on(
			t.patientId,
		),
		orgCreatedIdx: index("sberbank_transactions_org_created_idx").on(
			t.organizationId,
			t.createdAt,
		),
		orgOrderUniqueIdx: uniqueIndex("sberbank_transactions_org_order_id_uidx").on(
			t.organizationId,
			t.orderId,
		),
	}),
);

export const paymentsRelations = relations(payments, ({ one }) => ({
	organization: one(organizations, {
		fields: [payments.organizationId],
		references: [organizations.id],
	}),
	patient: one(patients, {
		fields: [payments.patientId],
		references: [patients.id],
	}),
	visit: one(visits, {
		fields: [payments.visitId],
		references: [visits.id],
	}),
}));


/**
 * Корректировки удержания комиссии врача (clawback) при возвратах за закрытые прошлые периоды.
 * Сам возврат проводится текущей датой в открытом периоде, а удержание относится к текущему открытому периоду.
 */
export const payrollClawbackAdjustments = pgTable(
	"payroll_clawback_adjustments",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		doctorId: uuid("doctor_id").references(() => users.id, { onDelete: "set null" }),
		originalPaymentId: uuid("original_payment_id")
			.notNull()
			.references(() => payments.id, { onDelete: "restrict" }),
		refundPaymentId: uuid("refund_payment_id").references(() => payments.id, {
			onDelete: "set null",
		}),
		invoiceId: uuid("invoice_id").references(() => patientInvoices.id, {
			onDelete: "set null",
		}),
		sourcePeriodId: uuid("source_period_id").references(() => accountingPeriods.id, {
			onDelete: "set null",
		}),
		targetPeriodId: uuid("target_period_id").references(() => accountingPeriods.id, {
			onDelete: "set null",
		}),
		sourcePeriodMonth: text("source_period_month").notNull(),
		targetPeriodMonth: text("target_period_month").notNull(),
		refundAmountKopecks: bigint("refund_amount_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		clawbackAmountKopecks: bigint("clawback_amount_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		status: text("status").notNull().default("pending"), // "pending" | "applied" | "cancelled"
		appliedStatementId: uuid("applied_statement_id").references(
			() => doctorPayrollStatements.id,
			{ onDelete: "set null" },
		),
		reason: text("reason"),
		occurredAt: timestamp("occurred_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgIdx: index("payroll_clawback_adjustments_org_idx").on(t.organizationId),
		orgTargetPeriodIdx: index("payroll_clawback_adjustments_org_target_period_idx").on(
			t.organizationId,
			t.targetPeriodMonth,
		),
		orgDoctorPeriodIdx: index("payroll_clawback_adjustments_org_doctor_period_idx").on(
			t.organizationId,
			t.doctorId,
			t.targetPeriodMonth,
		),
		refundPaymentIdx: index("payroll_clawback_adjustments_refund_payment_idx").on(
			t.refundPaymentId,
		),
	}),
);
