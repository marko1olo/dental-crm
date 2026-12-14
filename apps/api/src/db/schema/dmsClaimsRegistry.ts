import type {
	DmsBillingRegistryStatus,
	DmsMeeDefectCode,
	DmsRegistryItemStatus,
} from "@dental/shared";
import { sql } from "drizzle-orm";
import {
	bigint,
	date,
	index,
	integer,
	pgTable,
	text,
	timestamp,
	unique,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { clinics, organizations, users } from "./auth.js";
import {
	bankStatements,
	bankStatementTransactions,
} from "./bankStatementsTables.js";
import { patientInvoices } from "./billingModules/billingInvoicesSchema.js";
import {
	dmsGuaranteeLetters,
	insuranceContracts,
} from "./clinical/clinicalRulesModules/clinicalStopFactorsTables.js";
import { treatmentItems } from "./clinical/treatmentPlans/treatmentPlanItemsTable.js";
import { patients } from "./patients.js";

/**
 * Реестры счетов страховых компаний по ДМС (акты сверки, дефектура МЭЭ, выписки).
 */
export const dmsBillingRegistries = pgTable(
	"dms_billing_registries",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id").references(() => clinics.id, {
			onDelete: "set null",
		}),
		contractId: uuid("contract_id").references(() => insuranceContracts.id, {
			onDelete: "set null",
		}),
		insurerKey: text("insurer_key").notNull().default("custom"),
		insurerName: text("insurer_name").notNull(),
		insurerInn: text("insurer_inn").notNull().default(""),
		registryNumber: text("registry_number").notNull(),
		periodStart: date("period_start", { mode: "string" }).notNull(),
		periodEnd: date("period_end", { mode: "string" }).notNull(),
		status: text("status")
			.$type<DmsBillingRegistryStatus>()
			.notNull()
			.default("draft"),
		itemsCount: integer("items_count").notNull().default(0),
		totalGrossKopecks: bigint("total_gross_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		totalPatientPaidKopecks: bigint("total_patient_paid_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		totalInsurerClaimedKopecks: bigint("total_insurer_claimed_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		totalMeeDeductedKopecks: bigint("total_mee_deducted_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		totalInsurerAcceptedKopecks: bigint("total_insurer_accepted_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		totalPaidKopecks: bigint("total_paid_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		bankStatementId: uuid("bank_statement_id").references(
			() => bankStatements.id,
			{ onDelete: "set null" },
		),
		bankStatementTxId: uuid("bank_statement_tx_id").references(
			() => bankStatementTransactions.id,
			{ onDelete: "set null" },
		),
		paymentOrderNumber: text("payment_order_number"),
		paymentReceivedAt: timestamp("payment_received_at", { withTimezone: true }),
		reconciliationActNumber: text("reconciliation_act_number"),
		reconciliationActDate: date("reconciliation_act_date", { mode: "string" }),
		reconciliationNotes: text("reconciliation_notes").notNull().default(""),
		submittedAt: timestamp("submitted_at", { withTimezone: true }),
		reconciledAt: timestamp("reconciled_at", { withTimezone: true }),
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
		uqOrgNumber: unique("uq_dms_billing_registries_org_number").on(
			t.organizationId,
			t.registryNumber,
		),
		orgStatusPeriodIdx: index(
			"idx_dms_billing_registries_org_status_period",
		).on(t.organizationId, t.status, t.periodStart),
		orgContractIdx: index("idx_dms_billing_registries_org_contract").on(
			t.organizationId,
			t.contractId,
		),
	}),
);

export type DmsBillingRegistryRow = typeof dmsBillingRegistries.$inferSelect;
export type NewDmsBillingRegistryRow = typeof dmsBillingRegistries.$inferInsert;

/**
 * Позиции реестра счетов ДМС (услуги/счета с кодами МЭЭ и снятыми суммами).
 */
export const dmsRegistryItems = pgTable(
	"dms_registry_items",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		registryId: uuid("registry_id")
			.notNull()
			.references(() => dmsBillingRegistries.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id").references(() => patients.id, {
			onDelete: "set null",
		}),
		treatmentItemId: uuid("treatment_item_id").references(
			() => treatmentItems.id,
			{ onDelete: "set null" },
		),
		invoiceId: uuid("invoice_id").references(() => patientInvoices.id, {
			onDelete: "set null",
		}),
		guaranteeLetterId: uuid("guarantee_letter_id").references(
			() => dmsGuaranteeLetters.id,
			{ onDelete: "set null" },
		),
		doctorUserId: uuid("doctor_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		sourceKey: text("source_key").notNull(),
		serviceDate: date("service_date", { mode: "string" }).notNull(),
		patientFullName: text("patient_full_name").notNull(),
		policyNumber: text("policy_number").notNull().default(""),
		letterNumber: text("letter_number").notNull().default(""),
		serviceCode804n: text("service_code_804n").notNull().default(""),
		serviceName: text("service_name").notNull(),
		diagnosisMkb10: text("diagnosis_mkb10").notNull().default(""),
		toothCode: text("tooth_code"),
		quantity: integer("quantity").notNull().default(1),
		unitPriceKopecks: bigint("unit_price_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		totalGrossKopecks: bigint("total_gross_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		patientPaidKopecks: bigint("patient_paid_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		insurerClaimedKopecks: bigint("insurer_claimed_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		meeDeductedKopecks: bigint("mee_deducted_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		insurerAcceptedKopecks: bigint("insurer_accepted_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		status: text("status")
			.$type<DmsRegistryItemStatus>()
			.notNull()
			.default("included"),
		meeDefectCode: text("mee_defect_code")
			.$type<DmsMeeDefectCode>()
			.notNull()
			.default("NONE"),
		meeDefectReason: text("mee_defect_reason").notNull().default(""),
		meeRecordedAt: timestamp("mee_recorded_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		uqOrgRegistrySource: unique("uq_dms_registry_items_org_registry_source").on(
			t.organizationId,
			t.registryId,
			t.sourceKey,
		),
		uqOrgRegistryTreatment: uniqueIndex(
			"uq_dms_registry_items_org_registry_treatment",
		)
			.on(t.organizationId, t.registryId, t.treatmentItemId)
			.where(sql`${t.treatmentItemId} IS NOT NULL`),
		orgRegStatusIdx: index("idx_dms_registry_items_org_reg_status").on(
			t.organizationId,
			t.registryId,
			t.status,
		),
		orgPatientIdx: index("idx_dms_registry_items_org_patient").on(
			t.organizationId,
			t.patientId,
		),
	}),
);

export type DmsRegistryItemRow = typeof dmsRegistryItems.$inferSelect;
export type NewDmsRegistryItemRow = typeof dmsRegistryItems.$inferInsert;
