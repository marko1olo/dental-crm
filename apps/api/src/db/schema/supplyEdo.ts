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
	varchar,
} from "drizzle-orm/pg-core";
import { clinics, organizations, users } from "./auth.js";
import { visits } from "./clinical/visitsSchema.js";
import { inventoryItems } from "./inventory/inventoryItemsTable.js";
import { chairs } from "./schedule/chairsTable.js";

/**
 * supplyEdo.ts — Волна V3-B3 (DDL 0319):
 * Поставщики и ЭДО/УПД маппинг SKU, заказы поставщикам (ROP) и по-визитная юнит-экономика.
 */

export const inventorySuppliers = pgTable(
	"inventory_suppliers",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		name: text("name").notNull(),
		inn: varchar("inn", { length: 12 }),
		kpp: varchar("kpp", { length: 9 }),
		edoOperator: text("edo_operator").notNull().default("manual"),
		edoBoxId: text("edo_box_id"),
		leadTimeDays: integer("lead_time_days").notNull().default(3),
		paymentTermsDays: integer("payment_terms_days").notNull().default(0),
		phone: text("phone"),
		email: text("email"),
		isActive: boolean("is_active").notNull().default(true),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgNameIdx: index("idx_inventory_suppliers_org_name").on(
			t.organizationId,
			t.name,
		),
		orgInnIdx: index("idx_inventory_suppliers_org_inn").on(
			t.organizationId,
			t.inn,
		),
		edoOperatorCheck: check(
			"chk_inventory_suppliers_edo_operator",
			sql`${t.edoOperator} IN ('diadoc', 'sbis', 'manual', 'other')`,
		),
		leadTimeCheck: check(
			"chk_inventory_suppliers_lead_time",
			sql`${t.leadTimeDays} >= 0 AND ${t.paymentTermsDays} >= 0`,
		),
	}),
);

export const supplierSkuMappings = pgTable(
	"supplier_sku_mappings",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		supplierId: uuid("supplier_id")
			.notNull()
			.references(() => inventorySuppliers.id, { onDelete: "restrict" }),
		supplierSku: text("supplier_sku").notNull(),
		supplierItemName: text("supplier_item_name").notNull(),
		inventoryItemId: uuid("inventory_item_id")
			.notNull()
			.references(() => inventoryItems.id, { onDelete: "restrict" }),
		packMultiplier: numeric("pack_multiplier", {
			precision: 12,
			scale: 4,
			mode: "number",
		})
			.notNull()
			.default(1),
		lastUnitCostKopecks: bigint("last_unit_cost_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		lastMatchedAt: timestamp("last_matched_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		uqOrgSupplierSku: unique("uq_supplier_sku_mapping").on(
			t.organizationId,
			t.supplierId,
			t.supplierSku,
		),
		orgItemIdx: index("idx_supplier_sku_mappings_org_item").on(
			t.organizationId,
			t.inventoryItemId,
		),
		packPositiveCheck: check(
			"chk_supplier_sku_pack_positive",
			sql`${t.packMultiplier} > 0`,
		),
		costNonnegCheck: check(
			"chk_supplier_sku_cost_nonneg",
			sql`${t.lastUnitCostKopecks} >= 0`,
		),
	}),
);

export const purchaseOrders = pgTable(
	"purchase_orders",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id").references(() => clinics.id, {
			onDelete: "set null",
		}),
		supplierId: uuid("supplier_id")
			.notNull()
			.references(() => inventorySuppliers.id, { onDelete: "restrict" }),
		orderNumber: text("order_number").notNull(),
		status: text("status").notNull().default("suggested"),
		totalKopecks: bigint("total_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		edoUpdNumber: text("edo_upd_number"),
		edoUpdDate: date("edo_upd_date"),
		edoXmlSha256: text("edo_xml_sha256"),
		notes: text("notes"),
		createdByUserId: uuid("created_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		receivedAt: timestamp("received_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgStatusCreatedIdx: index("idx_purchase_orders_org_status_created").on(
			t.organizationId,
			t.status,
			t.createdAt,
		),
		orgUpdShaIdx: index("idx_purchase_orders_org_upd_sha256").on(
			t.organizationId,
			t.edoXmlSha256,
		),
		statusCheck: check(
			"chk_purchase_orders_status",
			sql`${t.status} IN ('suggested', 'draft', 'sent', 'partially_received', 'received', 'cancelled')`,
		),
		totalNonnegCheck: check(
			"chk_purchase_orders_total_nonneg",
			sql`${t.totalKopecks} >= 0`,
		),
	}),
);

export const purchaseOrderItems = pgTable(
	"purchase_order_items",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		purchaseOrderId: uuid("purchase_order_id")
			.notNull()
			.references(() => purchaseOrders.id, { onDelete: "restrict" }),
		inventoryItemId: uuid("inventory_item_id")
			.notNull()
			.references(() => inventoryItems.id, { onDelete: "restrict" }),
		supplierSku: text("supplier_sku"),
		itemTitle: text("item_title").notNull(),
		orderedPacks: numeric("ordered_packs", {
			precision: 12,
			scale: 4,
			mode: "number",
		})
			.notNull()
			.default(1),
		packMultiplier: numeric("pack_multiplier", {
			precision: 12,
			scale: 4,
			mode: "number",
		})
			.notNull()
			.default(1),
		orderedBaseUnits: integer("ordered_base_units").notNull().default(1),
		receivedBaseUnits: integer("received_base_units").notNull().default(0),
		unitCostKopecks: bigint("unit_cost_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		lineTotalKopecks: bigint("line_total_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgPoIdx: index("idx_purchase_order_items_org_po").on(
			t.organizationId,
			t.purchaseOrderId,
		),
		orgItemIdx: index("idx_purchase_order_items_org_item").on(
			t.organizationId,
			t.inventoryItemId,
		),
		qtyPosCheck: check(
			"chk_purchase_order_items_qty_pos",
			sql`${t.orderedPacks} > 0 AND ${t.packMultiplier} > 0 AND ${t.orderedBaseUnits} > 0 AND ${t.receivedBaseUnits} >= 0`,
		),
		costNonnegCheck: check(
			"chk_purchase_order_items_cost_nonneg",
			sql`${t.unitCostKopecks} >= 0 AND ${t.lineTotalKopecks} >= 0`,
		),
	}),
);

export const visitUnitEconomics = pgTable(
	"visit_unit_economics",
	{
		visitId: uuid("visit_id")
			.primaryKey()
			.references(() => visits.id, { onDelete: "restrict" }),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id").references(() => clinics.id, {
			onDelete: "set null",
		}),
		doctorUserId: uuid("doctor_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		chairId: uuid("chair_id").references(() => chairs.id, {
			onDelete: "set null",
		}),
		serviceDate: date("service_date").notNull(),
		chairMinutes: integer("chair_minutes").notNull().default(30),
		grossBilledKopecks: bigint("gross_billed_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		discountKopecks: bigint("discount_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		netPaidKopecks: bigint("net_paid_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		materialsBomKopecks: bigint("materials_bom_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		implantsLotKopecks: bigint("implants_lot_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		labCostKopecks: bigint("lab_cost_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		acquiringFeeKopecks: bigint("acquiring_fee_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		estimatedTaxKopecks: bigint("estimated_tax_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		payrollCostKopecks: bigint("payroll_cost_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		netContributionKopecks: bigint("net_contribution_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		marginBps: integer("margin_bps").notNull().default(0),
		hasSoftNegativeMaterials: boolean("has_soft_negative_materials")
			.notNull()
			.default(false),
		recomputedAt: timestamp("recomputed_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgClinicDateIdx: index("idx_visit_unit_econ_org_clinic_date").on(
			t.organizationId,
			t.clinicId,
			t.serviceDate,
		),
		orgDoctorDateIdx: index("idx_visit_unit_econ_org_doctor_date").on(
			t.organizationId,
			t.doctorUserId,
			t.serviceDate,
		),
		chairMinutesCheck: check(
			"chk_visit_unit_economics_chair_minutes",
			sql`${t.chairMinutes} >= 0`,
		),
	}),
);
