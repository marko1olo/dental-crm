import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	check,
	date,
	index,
	integer,
	numeric,
	pgTable,
	text,
	timestamp,
	unique,
	uuid,
} from "drizzle-orm/pg-core";
import { clinics, organizations, users } from "./auth.js";
import { serviceCatalogItems } from "./clinical/treatmentPlans/treatmentPlanItemsTable.js";
import { inventoryItems, stockBatches, warehouses } from "./inventory/index.js";
import { labOrderRevisions } from "./labExchange.js";
import { patients } from "./patients.js";

/**
 * Филиальные оверрайды единого мастер-прайса клиники (V3-B1).
 * Цена и сдельная ставка хранятся строго в BIGINT копейках.
 */
export const clinicServicePriceOverrides = pgTable(
	"clinic_service_price_overrides",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id")
			.notNull()
			.references(() => clinics.id, { onDelete: "restrict" }),
		serviceId: uuid("service_id")
			.notNull()
			.references(() => serviceCatalogItems.id, { onDelete: "restrict" }),
		priceKopecks: bigint("price_kopecks", { mode: "bigint" }),
		salaryPriceKopecks: bigint("salary_price_kopecks", { mode: "bigint" }),
		isActive: boolean("is_active").notNull().default(true),
		effectiveFrom: timestamp("effective_from", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedByUserId: uuid("updated_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgClinicServiceUnique: unique(
			"uq_clinic_service_price_overrides_org_clinic_service",
		).on(t.organizationId, t.clinicId, t.serviceId),
		orgClinicIdx: index("idx_clinic_service_price_overrides_org_clinic").on(
			t.organizationId,
			t.clinicId,
		),
	}),
);

/**
 * Межфилиальный клиринг авансов и взаиморасчётов (V3-B1, фискальный контроль по ИНН).
 */
export const interBranchClearingEntries = pgTable(
	"inter_branch_clearing_entries",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		fromClinicId: uuid("from_clinic_id")
			.notNull()
			.references(() => clinics.id),
		toClinicId: uuid("to_clinic_id")
			.notNull()
			.references(() => clinics.id),
		patientId: uuid("patient_id").references(() => patients.id, {
			onDelete: "set null",
		}),
		kind: text("kind").notNull(),
		amountKopecks: bigint("amount_kopecks", { mode: "bigint" }).notNull(),
		sourceLegalInn: text("source_legal_inn").notNull(),
		targetLegalInn: text("target_legal_inn").notNull(),
		status: text("status").notNull().default("posted"),
		idempotencyKey: text("idempotency_key"),
		notes: text("notes"),
		labRevisionId: uuid("lab_revision_id").references(() => labOrderRevisions.id, {
			onDelete: "set null",
		}),
		responsibleDoctorUserId: uuid("responsible_doctor_user_id").references(
			() => users.id,
			{ onDelete: "set null" },
		),
		createdByUserId: uuid("created_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgFromIdx: index("idx_inter_branch_clearing_org_from").on(
			t.organizationId,
			t.fromClinicId,
			t.createdAt,
			t.id,
		),
		orgToIdx: index("idx_inter_branch_clearing_org_to").on(
			t.organizationId,
			t.toClinicId,
			t.createdAt,
			t.id,
		),
		orgPatientIdx: index("idx_inter_branch_clearing_org_patient").on(
			t.organizationId,
			t.patientId,
		),
		labRevIdx: index("idx_inter_branch_clearing_lab_rev").on(
			t.organizationId,
			t.labRevisionId,
		),
		innShieldCheck: check(
			"chk_inter_branch_clearing_inn_54fz",
			sql`${t.sourceLegalInn} = ${t.targetLegalInn} OR ${t.kind} <> 'advance_transfer'`,
		),
	}),
);

/**
 * Заголовок двухфазного межфилиального перемещения склада (draft -> in_transit -> received/discrepancy).
 */
export const branchStockTransfers = pgTable(
	"branch_stock_transfers",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		fromClinicId: uuid("from_clinic_id")
			.notNull()
			.references(() => clinics.id),
		toClinicId: uuid("to_clinic_id")
			.notNull()
			.references(() => clinics.id),
		fromWarehouseId: uuid("from_warehouse_id").references(() => warehouses.id, {
			onDelete: "set null",
		}),
		toWarehouseId: uuid("to_warehouse_id").references(() => warehouses.id, {
			onDelete: "set null",
		}),
		status: text("status").notNull().default("draft"),
		dispatchedBy: uuid("dispatched_by").references(() => users.id, {
			onDelete: "set null",
		}),
		dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
		receivedBy: uuid("received_by").references(() => users.id, {
			onDelete: "set null",
		}),
		receivedAt: timestamp("received_at", { withTimezone: true }),
		notes: text("notes"),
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
		orgStatusIdx: index("idx_branch_stock_transfers_org_status").on(
			t.organizationId,
			t.status,
			t.createdAt,
			t.id,
		),
		orgClinicsIdx: index("idx_branch_stock_transfers_org_clinics").on(
			t.organizationId,
			t.fromClinicId,
			t.toClinicId,
		),
	}),
);

/**
 * Позиции межфилиального перемещения склада с сохранением FEFO-партий, лотов и стоимости.
 */
export const branchStockTransferItems = pgTable(
	"branch_stock_transfer_items",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		transferId: uuid("transfer_id")
			.notNull()
			.references(() => branchStockTransfers.id, { onDelete: "restrict" }),
		inventoryItemId: uuid("inventory_item_id")
			.notNull()
			.references(() => inventoryItems.id),
		sourceBatchId: uuid("source_batch_id").references(() => stockBatches.id, {
			onDelete: "set null",
		}),
		targetBatchId: uuid("target_batch_id").references(() => stockBatches.id, {
			onDelete: "set null",
		}),
		lotNumber: text("lot_number"),
		expiresAt: date("expires_at", { mode: "string" }),
		unitCostKopecks: bigint("unit_cost_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		qtyDispatched: numeric("qty_dispatched", {
			precision: 12,
			scale: 3,
		}).notNull(),
		qtyReceived: numeric("qty_received", { precision: 12, scale: 3 }),
		discrepancyReason: text("discrepancy_reason"),
	},
	(t) => ({
		orgTransferIdx: index("idx_branch_stock_transfer_items_org_transfer").on(
			t.organizationId,
			t.transferId,
			t.id,
		),
	}),
);

/**
 * Связь головной сети и юрлица-франчайзи (роялти в bps: 0..10000).
 */
export const franchiseNetworkLinks = pgTable(
	"franchise_network_links",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		hqOrganizationId: uuid("hq_organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		franchiseeOrganizationId: uuid("franchisee_organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		royaltyRateBps: integer("royalty_rate_bps").notNull().default(0),
		allowCrossOrgEmrWithConsent: boolean("allow_cross_org_emr_with_consent")
			.notNull()
			.default(false),
		status: text("status").notNull().default("active"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		hqFranchiseeUnique: unique(
			"uq_franchise_network_links_hq_franchisee",
		).on(t.hqOrganizationId, t.franchiseeOrganizationId),
		franchiseeStatusIdx: index("idx_franchise_network_links_franchisee").on(
			t.franchiseeOrganizationId,
			t.status,
		),
	}),
);

/**
 * 152-ФЗ согласия на кросс-юрлицевой доступ к медкарте в рамках франшизы.
 */
export const crossOrgEmrConsents = pgTable(
	"cross_org_emr_consents",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		targetOrganizationId: uuid("target_organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		scope: text("scope").notNull().default("full_emr"),
		status: text("status").notNull().default("active"),
		grantedAt: timestamp("granted_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		expiresAt: timestamp("expires_at", { withTimezone: true }),
		revokedAt: timestamp("revoked_at", { withTimezone: true }),
		createdByUserId: uuid("created_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgTargetPatientUnique: unique(
			"uq_cross_org_emr_consents_org_target_patient",
		).on(t.organizationId, t.targetOrganizationId, t.patientId),
		targetPatientIdx: index("idx_cross_org_emr_consents_target_patient").on(
			t.targetOrganizationId,
			t.patientId,
			t.status,
		),
	}),
);
