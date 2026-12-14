import {
	bigint,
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
import { payments } from "./billingModules/billingPaymentsAndFiscalSchema.js";
import { cashBoxes, cashBoxShifts, cashOperations } from "./finance.js";

export const analyticsDailyFacts = pgTable(
	"analytics_daily_facts",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		organizationId: uuid("organization_id")
			.notNull()
			// SAFE CASCADE: rebuildable BI daily facts materialized cache
			.references(() => organizations.id, { onDelete: "cascade" }),
		clinicId: uuid("clinic_id")
			.notNull()
			// SAFE CASCADE: rebuildable BI daily facts materialized cache
			.references(() => clinics.id, { onDelete: "cascade" }),
		factDate: date("fact_date", { mode: "string" }).notNull(),
		doctorUserId: uuid("doctor_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		grossRevenueKopecks: bigint("gross_revenue_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		netRevenueKopecks: bigint("net_revenue_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		cashCollectedKopecks: bigint("cash_collected_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		cardCollectedKopecks: bigint("card_collected_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		sbpCollectedKopecks: bigint("sbp_collected_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		refundsKopecks: bigint("refunds_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		discountsKopecks: bigint("discounts_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		cogsMaterialsKopecks: bigint("cogs_materials_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		doctorPayrollKopecks: bigint("doctor_payroll_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		labCostKopecks: bigint("lab_cost_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		visitsCompleted: integer("visits_completed").notNull().default(0),
		visitsNoShow: integer("visits_no_show").notNull().default(0),
		newPatientsCount: integer("new_patients_count").notNull().default(0),
		returningPatientsCount: integer("returning_patients_count")
			.notNull()
			.default(0),
		chairMinutesOccupied: integer("chair_minutes_occupied")
			.notNull()
			.default(0),
		chairMinutesAvailable: integer("chair_minutes_available")
			.notNull()
			.default(0),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		unique("uq_analytics_daily_facts_grain")
			.on(
				table.organizationId,
				table.clinicId,
				table.factDate,
				table.doctorUserId,
			)
			.nullsNotDistinct(),
		index("idx_analytics_daily_facts_org_date").on(
			table.organizationId,
			table.factDate,
		),
		index("idx_analytics_daily_facts_org_clinic_date").on(
			table.organizationId,
			table.clinicId,
			table.factDate,
		),
	],
);

export const accountingAdjustmentNotes = pgTable(
	"accounting_adjustment_notes",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		noteNumber: varchar("note_number", { length: 40 }).notNull(),
		noteKind: text("note_kind").notNull(),
		targetClosedPeriodYm: varchar("target_closed_period_ym", {
			length: 7,
		}).notNull(),
		postingOpenPeriodYm: varchar("posting_open_period_ym", {
			length: 7,
		}).notNull(),
		referenceEntityType: text("reference_entity_type").notNull(),
		referenceEntityId: uuid("reference_entity_id").notNull(),
		signedDeltaKopecks: bigint("signed_delta_kopecks", {
			mode: "bigint",
		}).notNull(),
		reason: text("reason").notNull(),
		resultingCashOperationId: uuid("resulting_cash_operation_id").references(
			() => cashOperations.id,
			{ onDelete: "restrict" },
		),
		approvedByUserId: uuid("approved_by_user_id")
			.notNull()
			.references(() => users.id, { onDelete: "restrict" }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		unique("uq_accounting_adjustment_notes_org_number").on(
			table.organizationId,
			table.noteNumber,
		),
		index("idx_accounting_adjustment_notes_org_periods").on(
			table.organizationId,
			table.postingOpenPeriodYm,
			table.targetClosedPeriodYm,
		),
	],
);

export const cashShiftHandoverDiscrepancies = pgTable(
	"cash_shift_handover_discrepancies",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		cashShiftId: uuid("cash_shift_id")
			.notNull()
			.references(() => cashBoxShifts.id, { onDelete: "restrict" }),
		cashBoxId: uuid("cash_box_id")
			.notNull()
			.references(() => cashBoxes.id, { onDelete: "restrict" }),
		expectedCashKopecks: bigint("expected_cash_kopecks", {
			mode: "bigint",
		}).notNull(),
		countedCashKopecks: bigint("counted_cash_kopecks", {
			mode: "bigint",
		}).notNull(),
		deltaKopecks: bigint("delta_kopecks", { mode: "bigint" }).notNull(),
		adjustingCashOperationId: uuid("adjusting_cash_operation_id")
			.notNull()
			.references(() => cashOperations.id, { onDelete: "restrict" }),
		resolutionMode: text("resolution_mode").notNull().default("pending_review"),
		outgoingCashierUserId: uuid("outgoing_cashier_user_id").references(
			() => users.id,
			{ onDelete: "set null" },
		),
		incomingCashierUserId: uuid("incoming_cashier_user_id").references(
			() => users.id,
			{ onDelete: "set null" },
		),
		comment: text("comment"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		unique("uq_cash_shift_handover_discrepancies_shift").on(
			table.organizationId,
			table.cashShiftId,
		),
		index("idx_cash_shift_handover_discrepancies_org_created").on(
			table.organizationId,
			table.createdAt,
		),
	],
);

export const acquiringShiftReconciliations = pgTable(
	"acquiring_shift_reconciliations",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		cashShiftId: uuid("cash_shift_id").references(() => cashBoxShifts.id, {
			onDelete: "set null",
		}),
		provider: text("provider").notNull(),
		reconciliationDate: date("reconciliation_date", {
			mode: "string",
		}).notNull(),
		crmCardTotalKopecks: bigint("crm_card_total_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		terminalTotalKopecks: bigint("terminal_total_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		deltaKopecks: bigint("delta_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		matchedCount: integer("matched_count").notNull().default(0),
		unmatchedTerminalCount: integer("unmatched_terminal_count")
			.notNull()
			.default(0),
		unmatchedCrmCount: integer("unmatched_crm_count").notNull().default(0),
		status: text("status").notNull().default("pending"),
		rawZreportPayload: jsonb("raw_zreport_payload")
			.$type<Record<string, unknown>>()
			.notNull()
			.default({}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		index("idx_acquiring_shift_reconciliations_org_date").on(
			table.organizationId,
			table.reconciliationDate,
			table.status,
		),
	],
);

export const acquiringReconciliationItems = pgTable(
	"acquiring_reconciliation_items",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		reconciliationId: uuid("reconciliation_id")
			.notNull()
			.references(() => acquiringShiftReconciliations.id, {
				onDelete: "restrict",
			}),
		matchStatus: text("match_status").notNull(),
		paymentId: uuid("payment_id").references(() => payments.id, {
			onDelete: "set null",
		}),
		externalRrn: varchar("external_rrn", { length: 64 }),
		externalTransactionId: varchar("external_transaction_id", { length: 128 }),
		sbpOperationId: varchar("sbp_operation_id", { length: 128 }),
		crmAmountKopecks: bigint("crm_amount_kopecks", { mode: "bigint" }),
		terminalAmountKopecks: bigint("terminal_amount_kopecks", {
			mode: "bigint",
		}),
		transactedAt: timestamp("transacted_at", { withTimezone: true }),
		resolutionNote: text("resolution_note"),
		resolvedAt: timestamp("resolved_at", { withTimezone: true }),
		resolvedByUserId: uuid("resolved_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		index("idx_acquiring_reconciliation_items_recon_status").on(
			table.organizationId,
			table.reconciliationId,
			table.matchStatus,
		),
	],
);

export const clinicAnomalyAlerts = pgTable(
	"clinic_anomaly_alerts",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id").references(() => clinics.id, {
			onDelete: "set null",
		}),
		ruleCode: text("rule_code").notNull(),
		severity: text("severity").notNull(),
		entityType: text("entity_type").notNull(),
		entityId: uuid("entity_id"),
		actorUserId: uuid("actor_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		estimatedExposureKopecks: bigint("estimated_exposure_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		evidence: jsonb("evidence")
			.$type<Record<string, unknown>>()
			.notNull()
			.default({}),
		status: text("status").notNull().default("open"),
		resolutionNote: text("resolution_note"),
		resolvedByUserId: uuid("resolved_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		resolvedAt: timestamp("resolved_at", { withTimezone: true }),
		dedupeKey: varchar("dedupe_key", { length: 160 }).notNull(),
		detectedAt: timestamp("detected_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		unique("uq_clinic_anomaly_alerts_org_dedupe").on(
			table.organizationId,
			table.dedupeKey,
		),
		index("idx_clinic_anomaly_alerts_org_status_detected").on(
			table.organizationId,
			table.status,
			table.severity,
			table.detectedAt,
		),
	],
);
