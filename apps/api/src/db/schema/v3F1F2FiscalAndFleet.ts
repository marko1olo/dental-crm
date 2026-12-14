import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	date,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { clinics, organizations } from "./auth.js";
import {
	invoiceItems,
	patientInvoices,
} from "./billingModules/billingInvoicesSchema.js";
import {
	fiscalReceiptQueue,
	payments,
} from "./billingModules/billingPaymentsAndFiscalSchema.js";
import { paymentExecutionSagas } from "./hardware.js";
import { fleetNodes } from "./v3b5FleetAndOpenPlatform.js";

/**
 * Tax profiles per clinic (with org-level fallback where clinicId IS NULL)
 * supporting 2025-2026 USN VAT 5%/7% and OSN 20%/22% regimes.
 */
export const clinicTaxProfiles = pgTable(
	"clinic_tax_profiles",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id").references(() => clinics.id, {
			onDelete: "restrict",
		}),
		taxSystem: text("tax_system").notNull(),
		usnVatRegime: text("usn_vat_regime").notNull().default("exempt"),
		medicalVatExempt: boolean("medical_vat_exempt").notNull().default(true),
		retailDefaultVatRate: text("retail_default_vat_rate")
			.notNull()
			.default("vat_none"),
		roundingPolicy: text("rounding_policy")
			.notNull()
			.default("hamilton_hare_kopecks"),
		effectiveFrom: date("effective_from", { mode: "string" })
			.notNull()
			.default(sql`CURRENT_DATE`),
		effectiveTo: date("effective_to", { mode: "string" }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		lookupIdx: index("idx_clinic_tax_profiles_lookup").on(
			t.organizationId,
			t.clinicId,
			t.effectiveFrom,
		),
	}),
);

export type ClinicTaxProfileRow = typeof clinicTaxProfiles.$inferSelect;
export type NewClinicTaxProfileRow = typeof clinicTaxProfiles.$inferInsert;

/**
 * Per-item fiscal & tender matrix allocations stored atomically with each payment/refund.
 * Guarantees 0-kopeck drift, monotonic partial refunds, and strict KND 1151156 retail exclusion.
 */
export const paymentFiscalLineAllocations = pgTable(
	"payment_fiscal_line_allocations",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		paymentId: uuid("payment_id")
			.notNull()
			.references(() => payments.id, { onDelete: "restrict" }),
		invoiceId: uuid("invoice_id").references(() => patientInvoices.id, {
			onDelete: "set null",
		}),
		invoiceItemId: uuid("invoice_item_id").references(() => invoiceItems.id, {
			onDelete: "set null",
		}),
		fiscalReceiptQueueId: uuid("fiscal_receipt_queue_id").references(
			() => fiscalReceiptQueue.id,
			{ onDelete: "set null" },
		),
		receiptRole: text("receipt_role").notNull(),
		itemName: text("item_name").notNull(),
		fiscalCategory: text("fiscal_category")
			.notNull()
			.default("medical_service"),
		isMedicalTaxDeductible: boolean("is_medical_tax_deductible")
			.notNull()
			.default(true),
		taxDeductionCode: text("tax_deduction_code"),
		vatRate: text("vat_rate").notNull(),
		quantityMilli: integer("quantity_milli").notNull().default(1000),
		unitPriceKopecks: bigint("unit_price_kopecks", {
			mode: "bigint",
		}).notNull(),
		lineGrossKopecks: bigint("line_gross_kopecks", {
			mode: "bigint",
		}).notNull(),
		lineDiscountKopecks: bigint("line_discount_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		lineBonusKopecks: bigint("line_bonus_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		lineNetKopecks: bigint("line_net_kopecks", { mode: "bigint" }).notNull(),
		vatAmountKopecks: bigint("vat_amount_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		cashKopecks: bigint("cash_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		cardKopecks: bigint("card_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		sbpKopecks: bigint("sbp_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		advanceKopecks: bigint("advance_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		creditKopecks: bigint("credit_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		refundedCashKopecks: bigint("refunded_cash_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		refundedCardKopecks: bigint("refunded_card_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		refundedSbpKopecks: bigint("refunded_sbp_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		refundedAdvanceKopecks: bigint("refunded_advance_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		refundedCreditKopecks: bigint("refunded_credit_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgPaymentIdx: index("idx_pfla_org_payment").on(
			t.organizationId,
			t.paymentId,
		),
		orgInvoiceIdx: index("idx_pfla_org_invoice").on(
			t.organizationId,
			t.invoiceId,
		),
		orgInvoiceItemIdx: index("idx_pfla_org_invoice_item").on(
			t.organizationId,
			t.invoiceItemId,
		),
	}),
);

export type PaymentFiscalLineAllocationRow =
	typeof paymentFiscalLineAllocations.$inferSelect;
export type NewPaymentFiscalLineAllocationRow =
	typeof paymentFiscalLineAllocations.$inferInsert;

/**
 * Anti-phantom-receipt 3-phase saga attempts linked to H4 payment_execution_sagas.
 */
export const fiscalSagaAttempts = pgTable(
	"fiscal_saga_attempts",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		paymentSagaId: uuid("payment_saga_id").references(
			() => paymentExecutionSagas.id,
			{ onDelete: "set null" },
		),
		invoiceId: uuid("invoice_id").references(() => patientInvoices.id, {
			onDelete: "set null",
		}),
		paymentId: uuid("payment_id").references(() => payments.id, {
			onDelete: "set null",
		}),
		fiscalReceiptQueueId: uuid("fiscal_receipt_queue_id").references(
			() => fiscalReceiptQueue.id,
			{ onDelete: "set null" },
		),
		operationType: text("operation_type").notNull(),
		attemptEpoch: integer("attempt_epoch").notNull().default(1),
		externalRequestId: text("external_request_id").notNull(),
		idempotencyKey: text("idempotency_key").notNull(),
		state: text("state").notNull(),
		expectedFnSerial: text("expected_fn_serial"),
		lastKnownFdBeforeSend: integer("last_known_fd_before_send"),
		confirmedFnNumber: text("confirmed_fn_number"),
		confirmedFdNumber: integer("confirmed_fd_number"),
		confirmedFpd: text("confirmed_fpd"),
		confirmedFiscalSign: text("confirmed_fiscal_sign"),
		matchedBy: text("matched_by"),
		receiptTotalKopecks: bigint("receipt_total_kopecks", {
			mode: "bigint",
		}).notNull(),
		payloadSha256: text("payload_sha256").notNull(),
		receiptPayloadSnapshot: jsonb("receipt_payload_snapshot")
			.notNull()
			.default(sql`'{}'::jsonb`),
		errorCode: text("error_code"),
		errorMessage: text("error_message"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		uqExternalRequestId: uniqueIndex("uq_fiscal_saga_external_request_id").on(
			t.externalRequestId,
		),
		orgStateIdx: index("idx_fsa_org_state").on(
			t.organizationId,
			t.state,
			t.updatedAt,
		),
		orgPaymentIdx: index("idx_fsa_org_payment").on(
			t.organizationId,
			t.paymentId,
		),
	}),
);

export type FiscalSagaAttemptRow = typeof fiscalSagaAttempts.$inferSelect;
export type NewFiscalSagaAttemptRow = typeof fiscalSagaAttempts.$inferInsert;

/**
 * Ed25519-signed offline branch leases for hybrid multi-branch clinics.
 */
export const branchOfflineLeases = pgTable(
	"branch_offline_leases",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id")
			.notNull()
			.references(() => clinics.id, { onDelete: "restrict" }),
		deviceId: text("device_id").notNull(),
		legalInn: text("legal_inn").notNull(),
		leaseEpoch: integer("lease_epoch").notNull().default(1),
		status: text("status").notNull().default("active"),
		maxOfflineReceipts: integer("max_offline_receipts").notNull().default(500),
		issuedAt: timestamp("issued_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
		revokedAt: timestamp("revoked_at", { withTimezone: true }),
		settledAt: timestamp("settled_at", { withTimezone: true }),
		revocationReason: text("revocation_reason"),
		settledMutationIds: jsonb("settled_mutation_ids")
			.notNull()
			.default(sql`'[]'::jsonb`),
		ed25519KeyId: text("ed25519_key_id").notNull(),
		ed25519SignatureB64: text("ed25519_signature_b64").notNull(),
		payloadSha256: text("payload_sha256").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgClinicDeviceIdx: index("idx_bol_org_clinic_device").on(
			t.organizationId,
			t.clinicId,
			t.deviceId,
			t.status,
		),
		orgExpiresIdx: index("idx_bol_org_expires").on(
			t.organizationId,
			t.expiresAt,
		),
	}),
);

export type BranchOfflineLeaseRow = typeof branchOfflineLeases.$inferSelect;
export type NewBranchOfflineLeaseRow = typeof branchOfflineLeases.$inferInsert;

/**
 * Escrow deposit partitions locked per offline branch lease against double spending.
 */
export const branchDepositEscrowReserves = pgTable(
	"branch_deposit_escrow_reserves",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		leaseId: uuid("lease_id")
			.notNull()
			.references(() => branchOfflineLeases.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id")
			.notNull()
			.references(() => clinics.id, { onDelete: "restrict" }),
		walletSourceType: text("wallet_source_type").notNull(),
		walletId: uuid("wallet_id").notNull(),
		sourceLegalInn: text("source_legal_inn").notNull(),
		offlineSpendReserveKopecks: bigint("offline_spend_reserve_kopecks", {
			mode: "bigint",
		}).notNull(),
		spentOfflineKopecks: bigint("spent_offline_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		status: text("status").notNull().default("reserved"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		uqLeaseWallet: uniqueIndex("uq_bder_lease_wallet").on(
			t.leaseId,
			t.walletSourceType,
			t.walletId,
		),
		orgWalletIdx: index("idx_bder_org_wallet").on(
			t.organizationId,
			t.walletSourceType,
			t.walletId,
			t.status,
		),
		orgLeaseIdx: index("idx_bder_org_lease").on(t.organizationId, t.leaseId),
	}),
);

export type BranchDepositEscrowReserveRow =
	typeof branchDepositEscrowReserves.$inferSelect;
export type NewBranchDepositEscrowReserveRow =
	typeof branchDepositEscrowReserves.$inferInsert;

/**
 * Telemetry ledger for Zero-Brick A/B slot fleet updates, dry-runs and rollbacks.
 */
export const fleetUpgradeEvents = pgTable(
	"fleet_upgrade_events",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id").references(() => clinics.id, {
			onDelete: "set null",
		}),
		nodeId: uuid("node_id").references(() => fleetNodes.id, {
			onDelete: "set null",
		}),
		deviceId: text("device_id").notNull(),
		targetVersion: text("target_version").notNull(),
		previousVersion: text("previous_version"),
		targetSlot: text("target_slot").notNull(),
		stage: text("stage").notNull(),
		migrationHead: text("migration_head"),
		freeDiskBytes: bigint("free_disk_bytes", { mode: "bigint" }),
		pgdataSizeBytes: bigint("pgdata_size_bytes", { mode: "bigint" }),
		backupPath: text("backup_path"),
		rollbackReason: text("rollback_reason"),
		details: jsonb("details").notNull().default(sql`'{}'::jsonb`),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgDeviceCreatedIdx: index("idx_fue_org_device_created").on(
			t.organizationId,
			t.deviceId,
			t.createdAt,
		),
	}),
);

export type FleetUpgradeEventRow = typeof fleetUpgradeEvents.$inferSelect;
export type NewFleetUpgradeEventRow = typeof fleetUpgradeEvents.$inferInsert;
