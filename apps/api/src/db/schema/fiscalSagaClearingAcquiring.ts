/**
 * apps/api/src/db/schema/fiscalSagaClearingAcquiring.ts
 *
 * Wave W18 (DDL 0344): Финансовая броня 2.0
 * - `fiscal_saga_jobs` (two-phase PaymentFiscalSaga + MINE-27 + ordered FFD 1.2 TLV tags)
 * - `interbranch_clearing_batches` & `interbranch_clearing_entries` (A->B->C clearing, zero Z-report distortion)
 * - `acquiring_reconcile_batches` & `acquiring_reconcile_rows` (streaming bank reconciliation)
 *
 * Strictly uses `bigint(..., { mode: "bigint" })`, native PG18 `uuidv7()`, `ON DELETE RESTRICT`,
 * and native `date` / `timestamp({ withTimezone: true })`.
 */

import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	check,
	date,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	unique,
	uuid,
	varchar,
} from "drizzle-orm/pg-core";
import { clinics, organizations, users } from "./auth.js";
import { patientInvoices, payments } from "./billing.js";
import { patients } from "./patients.js";

export type FiscalSagaJobOperationType =
	| "income"
	| "income_return"
	| "income_correction"
	| "income_return_correction";

export type FiscalSagaJobState =
	| "LOCAL_RESERVED"
	| "KKT_DISPATCHING"
	| "KKT_UNKNOWN_TIMEOUT"
	| "FISCAL_CONFIRMED"
	| "SHIFT_ROTATION_REQUIRED"
	| "FAILED_REVERSIBLE"
	| "DEAD_LETTER";

export const fiscalSagaJobs = pgTable(
	"fiscal_saga_jobs",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id")
			.notNull()
			.references(() => clinics.id, { onDelete: "restrict" }),
		paymentId: uuid("payment_id").references(() => payments.id, {
			onDelete: "restrict",
		}),
		invoiceId: uuid("invoice_id").references(() => patientInvoices.id, {
			onDelete: "restrict",
		}),
		idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
		operationType: varchar("operation_type", { length: 32 })
			.$type<FiscalSagaJobOperationType>()
			.notNull()
			.default("income"),
		state: varchar("state", { length: 40 })
			.$type<FiscalSagaJobState>()
			.notNull()
			.default("LOCAL_RESERVED"),
		attempts: integer("attempts").notNull().default(0),
		lastKktError: text("last_kkt_error"),
		fdNumber: varchar("fd_number", { length: 64 }),
		fpd: varchar("fpd", { length: 64 }),
		fnSerial: varchar("fn_serial", { length: 64 }),
		kktRegNumber: varchar("kkt_reg_number", { length: 64 }),
		fiscalReceiptNumber: varchar("fiscal_receipt_number", { length: 64 }),
		receiptTotalKopecks: bigint("receipt_total_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		receiptPayloadJsonb: jsonb("receipt_payload_jsonb")
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		tlvTagsOrderJsonb: jsonb("tlv_tags_order_jsonb")
			.$type<readonly number[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		shiftOpenedAt: timestamp("shift_opened_at", { withTimezone: true }),
		shiftAutoRotated: boolean("shift_auto_rotated").notNull().default(false),
		fiscalizedAt: timestamp("fiscalized_at", { withTimezone: true }),
		nextRetryAt: timestamp("next_retry_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgIdemUnique: unique("uq_fiscal_saga_jobs_org_idem").on(
			t.organizationId,
			t.idempotencyKey,
		),
		orgClinicStateIdx: index("idx_fiscal_saga_jobs_org_clinic_state").on(
			t.organizationId,
			t.clinicId,
			t.state,
			t.nextRetryAt,
		),
		paymentIdx: index("idx_fiscal_saga_jobs_payment").on(
			t.organizationId,
			t.paymentId,
		),
		opCheck: check(
			"chk_fiscal_saga_jobs_op",
			sql`${t.operationType} IN ('income', 'income_return', 'income_correction', 'income_return_correction')`,
		),
		stateCheck: check(
			"chk_fiscal_saga_jobs_state",
			sql`${t.state} IN ('LOCAL_RESERVED', 'KKT_DISPATCHING', 'KKT_UNKNOWN_TIMEOUT', 'FISCAL_CONFIRMED', 'SHIFT_ROTATION_REQUIRED', 'FAILED_REVERSIBLE', 'DEAD_LETTER')`,
		),
		totalNonNegCheck: check(
			"chk_fiscal_saga_jobs_total_nonneg",
			sql`${t.receiptTotalKopecks} >= 0`,
		),
	}),
);

export type InterbranchClearingBatchStatus = "draft" | "settled" | "cancelled";

export const interbranchClearingBatches = pgTable(
	"interbranch_clearing_batches",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id")
			.notNull()
			.references(() => clinics.id, { onDelete: "restrict" }),
		periodYm: varchar("period_ym", { length: 7 }).notNull(),
		fromClinicId: uuid("from_clinic_id")
			.notNull()
			.references(() => clinics.id, { onDelete: "restrict" }),
		toClinicId: uuid("to_clinic_id")
			.notNull()
			.references(() => clinics.id, { onDelete: "restrict" }),
		actNumber: varchar("act_number", { length: 64 }).notNull(),
		totalClearedKopecks: bigint("total_cleared_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		entriesCount: integer("entries_count").notNull().default(0),
		status: varchar("status", { length: 32 })
			.$type<InterbranchClearingBatchStatus>()
			.notNull()
			.default("draft"),
		settledAt: timestamp("settled_at", { withTimezone: true }),
		settledByUserId: uuid("settled_by_user_id").references(() => users.id, {
			onDelete: "restrict",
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
		orgPeriodIdx: index("idx_interbranch_clearing_batches_org_period").on(
			t.organizationId,
			t.periodYm,
			t.status,
		),
		periodCheck: check(
			"chk_interbranch_clearing_batches_period",
			sql`${t.periodYm} ~ '^[0-9]{4}-[0-9]{2}$'`,
		),
		clinicsDiffCheck: check(
			"chk_interbranch_clearing_batches_clinics_diff",
			sql`${t.fromClinicId} <> ${t.toClinicId}`,
		),
		statusCheck: check(
			"chk_interbranch_clearing_batches_status",
			sql`${t.status} IN ('draft', 'settled', 'cancelled')`,
		),
		totalNonNegCheck: check(
			"chk_interbranch_clearing_batches_total_nonneg",
			sql`${t.totalClearedKopecks} >= 0`,
		),
	}),
);

export type InterbranchClearingKind =
	| "cross_branch_advance"
	| "cross_branch_treatment"
	| "chain_clearing_hop"
	| "mutual_offset";

export type InterbranchClearingStatus = "unsettled" | "settled" | "reversed";

export const interbranchClearingEntries = pgTable(
	"interbranch_clearing_entries",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id")
			.notNull()
			.references(() => clinics.id, { onDelete: "restrict" }),
		settlementGroupId: uuid("settlement_group_id").notNull(),
		legDirection: varchar("leg_direction", { length: 16 })
			.$type<"debit" | "credit">()
			.notNull(),
		fromClinicId: uuid("from_clinic_id")
			.notNull()
			.references(() => clinics.id, { onDelete: "restrict" }),
		toClinicId: uuid("to_clinic_id")
			.notNull()
			.references(() => clinics.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id").references(() => patients.id, {
			onDelete: "restrict",
		}),
		paymentId: uuid("payment_id").references(() => payments.id, {
			onDelete: "restrict",
		}),
		amountKopecks: bigint("amount_kopecks", { mode: "bigint" }).notNull(),
		kind: varchar("kind", { length: 48 })
			.$type<InterbranchClearingKind>()
			.notNull(),
		businessDate: date("business_date", { mode: "string" }).notNull(),
		affectsCashboxZReport: boolean("affects_cashbox_z_report")
			.notNull()
			.default(false),
		settlementStatus: varchar("settlement_status", { length: 32 })
			.$type<InterbranchClearingStatus>()
			.notNull()
			.default("unsettled"),
		settlementBatchId: uuid("settlement_batch_id").references(
			() => interbranchClearingBatches.id,
			{ onDelete: "restrict" },
		),
		settledAt: timestamp("settled_at", { withTimezone: true }),
		idempotencyKey: varchar("idempotency_key", { length: 128 }),
		memo: text("memo"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgClinicDateIdx: index("idx_interbranch_clearing_entries_org_clinic_date").on(
			t.organizationId,
			t.clinicId,
			t.businessDate,
			t.settlementStatus,
		),
		groupIdx: index("idx_interbranch_clearing_entries_group").on(
			t.organizationId,
			t.settlementGroupId,
		),
		dirCheck: check(
			"chk_interbranch_clearing_entries_dir",
			sql`${t.legDirection} IN ('debit', 'credit')`,
		),
		clinicsDiffCheck: check(
			"chk_interbranch_clearing_entries_clinics_diff",
			sql`${t.fromClinicId} <> ${t.toClinicId}`,
		),
		amountPosCheck: check(
			"chk_interbranch_clearing_entries_amount_pos",
			sql`${t.amountKopecks} > 0`,
		),
		kindCheck: check(
			"chk_interbranch_clearing_entries_kind",
			sql`${t.kind} IN ('cross_branch_advance', 'cross_branch_treatment', 'chain_clearing_hop', 'mutual_offset')`,
		),
		noZReportCheck: check(
			"chk_interbranch_clearing_entries_no_z_report",
			sql`${t.affectsCashboxZReport} = false`,
		),
		statusCheck: check(
			"chk_interbranch_clearing_entries_status",
			sql`${t.settlementStatus} IN ('unsettled', 'settled', 'reversed')`,
		),
	}),
);

export type AcquiringReconcileFormat = "csv" | "xlsx" | "json";
export type AcquiringReconcileDiscrepancyStatus =
	| "matched"
	| "missing_in_crm_bank_has_money"
	| "missing_in_bank_crm_fake_paid"
	| "amount_mismatch";

export const acquiringReconcileBatches = pgTable(
	"acquiring_reconcile_batches",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id")
			.notNull()
			.references(() => clinics.id, { onDelete: "restrict" }),
		bankProvider: varchar("bank_provider", { length: 64 }).notNull(),
		sourceFormat: varchar("source_format", { length: 16 })
			.$type<AcquiringReconcileFormat>()
			.notNull(),
		sourceFilename: varchar("source_filename", { length: 255 }).notNull(),
		sourceSha256: varchar("source_sha256", { length: 64 }).notNull(),
		reconciliationDate: date("reconciliation_date", { mode: "string" }).notNull(),
		totalRows: integer("total_rows").notNull().default(0),
		matchedCount: integer("matched_count").notNull().default(0),
		missingInCrmCount: integer("missing_in_crm_count").notNull().default(0),
		missingInBankCount: integer("missing_in_bank_count").notNull().default(0),
		grossTotalKopecks: bigint("gross_total_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		feeTotalKopecks: bigint("fee_total_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		netTotalKopecks: bigint("net_total_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		discrepancyTotalKopecks: bigint("discrepancy_total_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		status: varchar("status", { length: 32 })
			.$type<"processing" | "completed" | "failed">()
			.notNull()
			.default("completed"),
		uploadedByUserId: uuid("uploaded_by_user_id").references(() => users.id, {
			onDelete: "restrict",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgClinicShaUnique: unique("uq_acquiring_reconcile_batches_org_clinic_sha").on(
			t.organizationId,
			t.clinicId,
			t.sourceSha256,
		),
		orgClinicDateIdx: index("idx_acquiring_reconcile_batches_org_clinic_date").on(
			t.organizationId,
			t.clinicId,
			t.reconciliationDate,
		),
		formatCheck: check(
			"chk_acquiring_reconcile_batches_format",
			sql`${t.sourceFormat} IN ('csv', 'xlsx', 'json')`,
		),
		statusCheck: check(
			"chk_acquiring_reconcile_batches_status",
			sql`${t.status} IN ('processing', 'completed', 'failed')`,
		),
	}),
);

export const acquiringReconcileRows = pgTable(
	"acquiring_reconcile_rows",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id")
			.notNull()
			.references(() => clinics.id, { onDelete: "restrict" }),
		batchId: uuid("batch_id")
			.notNull()
			.references(() => acquiringReconcileBatches.id, { onDelete: "restrict" }),
		rowIndex: integer("row_index").notNull(),
		externalRrn: varchar("external_rrn", { length: 128 }),
		authCode: varchar("auth_code", { length: 64 }),
		terminalId: varchar("terminal_id", { length: 64 }),
		grossKopecks: bigint("gross_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		feeKopecks: bigint("fee_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		netKopecks: bigint("net_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		transactedAt: timestamp("transacted_at", { withTimezone: true }),
		transactedDate: date("transacted_date", { mode: "string" }),
		matchedPaymentId: uuid("matched_payment_id").references(() => payments.id, {
			onDelete: "restrict",
		}),
		crmAmountKopecks: bigint("crm_amount_kopecks", { mode: "bigint" }),
		amountDeltaKopecks: bigint("amount_delta_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		discrepancyStatus: varchar("discrepancy_status", { length: 40 })
			.$type<AcquiringReconcileDiscrepancyStatus>()
			.notNull(),
		details: text("details"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		batchStatusIdx: index("idx_acquiring_reconcile_rows_batch_status").on(
			t.organizationId,
			t.batchId,
			t.discrepancyStatus,
		),
		rrnIdx: index("idx_acquiring_reconcile_rows_rrn").on(
			t.organizationId,
			t.clinicId,
			t.externalRrn,
		),
		statusCheck: check(
			"chk_acquiring_reconcile_rows_status",
			sql`${t.discrepancyStatus} IN ('matched', 'missing_in_crm_bank_has_money', 'missing_in_bank_crm_fake_paid', 'amount_mismatch')`,
		),
	}),
);
