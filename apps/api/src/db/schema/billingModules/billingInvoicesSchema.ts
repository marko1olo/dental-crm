import { sql, relations } from "drizzle-orm";
import {
	bigint,
	boolean,
	index,
	integer,
	numeric,
	pgTable,
	text,
	timestamp,
	uuid,
} from "drizzle-orm/pg-core";
import { clinics, organizations, users } from "../auth.js";
import { patients } from "../patients.js";
import { visits } from "../clinical.js";
import { treatmentPlans } from "../clinical/treatmentPlans/treatmentPlansTable.js";

// patient invoices (billing invoices sent to patients)
export const patientInvoices = pgTable(
	"patient_invoices",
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
		treatmentPlanId: uuid("treatment_plan_id").references(
			() => treatmentPlans.id,
			{ onDelete: "set null" },
		),
		visitId: uuid("visit_id"),
		totalPriceKopecks: bigint("total_price_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		status: text("status").notNull().default("draft"),
		issuedAt: timestamp("issued_at", { withTimezone: true }),
		paidAt: timestamp("paid_at", { withTimezone: true }),
		// Учёт офлайн-синхронизации, см. комментарий у visit_diaries.
		isSynced: boolean("is_synced").notNull().default(false),
		isTrainingSandbox: boolean("is_training_sandbox").notNull().default(false),
		version: integer("version").notNull().default(1),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		organizationIdIdx: index("patient_invoices_organizationId_idx").on(
			t.organizationId,
		),
		patientIdIdx: index("patient_invoices_patientId_idx").on(t.patientId),
		treatmentPlanIdIdx: index("patient_invoices_treatment_plan_id_idx").on(
			t.treatmentPlanId,
		),
		visitIdIdx: index("patient_invoices_visit_id_idx").on(t.visitId),
		clinicIdIdx: index("patient_invoices_clinic_id_idx").on(t.clinicId),
		orgCreatedAtDescIdx: index("idx_patient_invoices_org_created_desc").on(
			t.organizationId,
			t.createdAt,
		),
		orgPatientCreatedIdx: index("patient_invoices_org_patient_created_idx").on(
			t.organizationId,
			t.patientId,
			t.createdAt,
		),
		orgStatusIdx: index("patient_invoices_org_status_idx").on(
			t.organizationId,
			t.status,
		),
		orgUpdatedIdIdx: index("patient_invoices_org_updated_id_idx").on(
			t.organizationId,
			t.updatedAt,
			t.id,
		),
		orgVisitPartialIdx: index("idx_patient_invoices_org_visit_partial")
			.on(t.organizationId, t.visitId)
			.where(sql`${t.visitId} IS NOT NULL`),
	}),
);

/**
 * Канонический алиас для patientInvoices
 */
export const invoices = patientInvoices;

// doctor commissions (payroll commission rates)
export const doctorCommissions = pgTable(
	"doctor_commissions",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		/** Канонический внешний ключ врача (пользователя users.id) */
		userId: uuid("user_id"),
		/** @deprecated Исторический алиас для user_id (сохранён для обратной совместимости) */
		doctorId: uuid("doctor_id"),
		specialty: text("specialty").default("universal"),
		serviceCategory: text("service_category"),
		/** Каноническая процентная ставка врача (%) */
		commissionPercent: numeric("commission_percent", { precision: 5, scale: 2 })
			.notNull()
			.default("25"),
		/** @deprecated Исторический алиас для commission_percent */
		commissionPct: numeric("commission_pct", { precision: 5, scale: 2 })
			.notNull()
			.default("25"),
		materialCostDeductionPct: numeric("material_cost_deduction_pct", {
			precision: 5,
			scale: 2,
		})
			.notNull()
			.default("0"),
		labCostDeductionPct: numeric("lab_cost_deduction_pct", {
			precision: 5,
			scale: 2,
		}),
		isActive: boolean("is_active").notNull().default(true),
		effectiveFrom: timestamp("effective_from", { withTimezone: true })
			.notNull()
			.defaultNow(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		organizationIdIdx: index("doctor_commissions_organizationId_idx").on(
			t.organizationId,
		),
		userIdIdx: index("doctor_commissions_user_id_idx").on(t.userId),
		doctorIdIdx: index("doctor_commissions_doctor_id_idx").on(t.doctorId),
	}),
);

// #62 — финансы::отображение_суммы_начислений_врачам_в_прайс_листе
export const pricelistDoctorPayrolls = pgTable(
	"pricelist_doctor_payrolls",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		serviceCode: text("service_code").notNull(),
		serviceName: text("service_name").notNull(),
		priceKopecks: bigint("price_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		doctorPayrollPercent: numeric("doctor_payroll_percent", {
			precision: 5,
			scale: 2,
		})
			.default("25.00")
			.notNull(),
		doctorPayrollKopecks: bigint("doctor_payroll_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		clinicMarginKopecks: bigint("clinic_margin_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		organizationIdIdx: index("pricelist_doctor_payrolls_organizationId_idx").on(
			t.organizationId,
		),
	}),
);

export const patientInvoicesRelations = relations(patientInvoices, ({ one, many }) => ({
	organization: one(organizations, {
		fields: [patientInvoices.organizationId],
		references: [organizations.id],
	}),
	patient: one(patients, {
		fields: [patientInvoices.patientId],
		references: [patients.id],
	}),
	items: many(invoiceItems),
}));

export const invoiceItems = pgTable(
	"invoice_items",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		invoiceId: uuid("invoice_id")
			.notNull()
			.references(() => patientInvoices.id, { onDelete: "restrict" }),
		priceListItemId: uuid("price_list_item_id"),
		name: text("name").notNull(),
		quantity: numeric("quantity", { precision: 10, scale: 2 })
			.notNull()
			.default("1"),
		unitPriceKopecks: bigint("unit_price_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		discountPercent: numeric("discount_percent", { precision: 5, scale: 2 })
			.notNull()
			.default("0"),
		totalPriceKopecks: bigint("total_price_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		serviceCode: text("service_code"),
		toothCode: text("tooth_code"),
		fiscalCategory: text("fiscal_category").notNull().default("medical_service"),
		allowCheckDiscount: boolean("allow_check_discount").notNull().default(true),
		isMedicalTaxDeductible: boolean("is_medical_tax_deductible")
			.notNull()
			.default(true),
		taxDeductionCode: text("tax_deduction_code"),
		markingCode: text("marking_code"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		organizationIdIdx: index("invoice_items_organization_id_idx").on(
			t.organizationId,
		),
		invoiceIdIdx: index("invoice_items_invoice_id_idx").on(t.invoiceId),
	}),
);

export const invoiceItemsRelations = relations(invoiceItems, ({ one }) => ({
	organization: one(organizations, {
		fields: [invoiceItems.organizationId],
		references: [organizations.id],
	}),
	invoice: one(patientInvoices, {
		fields: [invoiceItems.invoiceId],
		references: [patientInvoices.id],
	}),
}));
