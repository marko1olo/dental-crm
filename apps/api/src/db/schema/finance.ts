/**
 * finance.ts — Core Financial Rails Schema:
 * 6 Cash Boxes, 12 Expense Reasons, Cash Shifts & Operations, Installment Contracts & Tranches, Doctor Payroll Form T-51.
 * 
 * Re-engineered from StomX competitive audit (cash-box.json, expense-reason.json, installments).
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
	numeric,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { clinics, organizations, users } from "./auth.js";
import { patientInvoices } from "./billingModules/billingInvoicesSchema.js";
import { labOrders, treatmentPlans } from "./clinical.js";
import { patients } from "./patients.js";

/**
 * 6 кассовых счетов клиники:
 * 1. main — Основная касса (наличные расчеты, фискальный регистратор ККМ).
 * 2. extra — Дополнительная наличная касса филиала/кабинета.
 * 3. cashless — Безналичный эквайринг (POS-терминалы, СБП).
 * 4. dms — Страховые компании (ДМС).
 * 5. account — Расчетный счет юрлиц (безналичные переводы по реквизитам).
 * 6. expenses — Служебный счет подотчетных сумм старшей медсестры и завхоза.
 */
export const cashBoxes = pgTable(
	"cash_boxes",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		name: text("name").notNull(),
		type: text("type").notNull(), // "main" | "extra" | "cashless" | "dms" | "account" | "expenses"
		balanceKopecks: bigint("balance_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		isMain: boolean("is_main").notNull().default(false),
		isCashless: boolean("is_cashless").notNull().default(false),
		kkmModel: text("kkm_model"),
		kkmSerialNumber: text("kkm_serial_number"),
		kkmActive: boolean("kkm_active").notNull().default(false),
		isLocked: boolean("is_locked").notNull().default(false),
		displayOrder: integer("display_order").notNull().default(1),
		branchId: text("branch_id"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		organizationIdIdx: index("cash_boxes_organization_id_idx").on(t.organizationId),
		typeIdx: index("cash_boxes_type_idx").on(t.type),
		balanceNonnegCheck: check(
			"chk_cash_boxes_balance_nonneg",
			sql`${t.balanceKopecks} >= 0`,
		),
	}),
);

/**
 * Смены касс клиники (открытие/закрытие смен, Z-отчет 54-ФЗ).
 */
export const cashBoxShifts = pgTable(
	"cash_box_shifts",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		cashBoxId: uuid("cash_box_id")
			.notNull()
			.references(() => cashBoxes.id),
		shiftNumber: integer("shift_number").notNull().default(1),
		status: text("status").notNull().default("open"), // "open" | "closed"
		openedAt: timestamp("opened_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		closedAt: timestamp("closed_at", { withTimezone: true }),
		openedByUserId: uuid("opened_by_user_id")
			.notNull()
			.references(() => users.id),
		closedByUserId: uuid("closed_by_user_id").references(() => users.id),
		startBalanceKopecks: bigint("start_balance_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		closingBalanceKopecks: bigint("closing_balance_kopecks", { mode: "bigint" }),
		incomeTotalKopecks: bigint("income_total_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		expenseTotalKopecks: bigint("expense_total_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		zReportNumber: text("z_report_number"),
		zReportData: jsonb("z_report_data"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		organizationIdIdx: index("cash_box_shifts_organization_id_idx").on(t.organizationId),
		cashBoxIdIdx: index("cash_box_shifts_cash_box_id_idx").on(t.cashBoxId),
		statusIdx: index("cash_box_shifts_status_idx").on(t.status),
		openedAtIdx: index("cash_box_shifts_opened_at_idx").on(t.organizationId, t.openedAt),
		openedByUserIdIdx: index("cash_box_shifts_opened_by_user_id_idx").on(
			t.openedByUserId,
		),
		closedByUserIdIdx: index("cash_box_shifts_closed_by_user_id_idx")
			.on(t.closedByUserId)
			.where(sql`${t.closedByUserId} IS NOT NULL`),
		startBalanceNonnegCheck: check(
			"chk_cash_box_shifts_start_balance_nonneg",
			sql`${t.startBalanceKopecks} >= 0`,
		),
		closingBalanceNonnegCheck: check(
			"chk_cash_box_shifts_closing_balance_nonneg",
			sql`${t.closingBalanceKopecks} >= 0`,
		),
		incomeTotalNonnegCheck: check(
			"chk_cash_box_shifts_income_total_nonneg",
			sql`${t.incomeTotalKopecks} >= 0`,
		),
		expenseTotalNonnegCheck: check(
			"chk_cash_box_shifts_expense_total_nonneg",
			sql`${t.expenseTotalKopecks} >= 0`,
		),
	}),
);

/**
 * 12 регламентированных статей расхода клиники (expense-reason.json):
 * - 1: Зарплата (is_locked: 1)
 * - 2: Налоги
 * - 3: Оплата канцелярии
 * - 4: Оплата комплектации и расходных материалов
 * - 5: Оплата материалов/работ
 * - 6: Оплата расходов по рекламе и маркетингу
 * - 7: Оплата расходов по услугам связи
 * - 8: Средства под отчет (is_locked: 1)
 * - 9: Транспортные расходы
 * - 10: Хоз. Нужды
 * - 11: Оплата услуг лаборатории (is_locked: 1)
 * - 100: Аренда помещения
 */
export const cashExpenseReasons = pgTable(
	"cash_expense_reasons",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id").references(() => organizations.id),
		code: integer("code").notNull(),
		name: text("name").notNull(),
		isLocked: boolean("is_locked").notNull().default(false),
		type: text("type").notNull().default("expense"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		codeIdx: index("cash_expense_reasons_code_idx").on(t.code),
		organizationIdIdx: index("cash_expense_reasons_org_idx").on(t.organizationId),
	}),
);

/**
 * Кассовые ордера и проводки (движение средств по 6 счетам).
 */
export const cashOperations = pgTable(
	"cash_operations",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		clinicId: uuid("clinic_id").references(() => clinics.id, {
			onDelete: "set null",
		}),
		cashBoxId: uuid("cash_box_id")
			.notNull()
			.references(() => cashBoxes.id),
		shiftId: uuid("shift_id").references(() => cashBoxShifts.id),
		operationType: text("operation_type").notNull(), // "income" | "expense" | "introduction" | "withdrawal" | "transfer"
		amountKopecks: bigint("amount_kopecks", { mode: "bigint" }).notNull().default(0n),
		balanceBeforeKopecks: bigint("balance_before_kopecks", { mode: "bigint" }).notNull().default(0n),
		balanceAfterKopecks: bigint("balance_after_kopecks", { mode: "bigint" }).notNull().default(0n),
		reasonId: uuid("reason_id").references(() => cashExpenseReasons.id),
		reasonCode: integer("reason_code"),
		reasonText: text("reason_text"),
		operatorId: uuid("operator_id").references(() => users.id),
		operatorName: text("operator_name"),
		patientId: uuid("patient_id").references(() => patients.id),
		invoiceId: uuid("invoice_id"),
		labOrderId: uuid("lab_order_id").references(() => labOrders.id),
		installmentTrancheId: uuid("installment_tranche_id"),
		kkmDocNumber: text("kkm_doc_number"),
		kkmReceiptUrl: text("kkm_receipt_url"),
		metadata: jsonb("metadata"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		boxIdx: index("cash_operations_box_idx").on(t.cashBoxId),
		shiftIdx: index("cash_operations_shift_idx").on(t.shiftId),
		patientIdx: index("cash_operations_patient_idx").on(t.patientId),
		orgCreatedAtIdx: index("cash_operations_org_created_at_idx").on(
			t.organizationId,
			t.createdAt,
		),
		orgBoxCreatedAtIdx: index("cash_operations_org_box_created_at_idx").on(
			t.organizationId,
			t.cashBoxId,
			t.createdAt,
		),
		invoiceIdIdx: index("cash_operations_invoice_id_idx").on(t.invoiceId),
		operatorIdIdx: index("cash_operations_operator_id_idx").on(t.operatorId),
		clinicIdIdx: index("cash_operations_clinic_id_idx").on(t.clinicId),
		reasonIdIdx: index("cash_operations_reason_id_idx").on(t.reasonId),
		labOrderIdIdx: index("cash_operations_lab_order_id_idx").on(t.labOrderId),
		orgPatientCreatedAtIdx: index("cash_operations_org_patient_created_idx").on(
			t.organizationId,
			t.patientId,
			t.createdAt,
		),
		orgOpTypeIdx: index("cash_operations_org_op_type_idx").on(
			t.organizationId,
			t.operationType,
		),
		amountNonnegCheck: check(
			"chk_cash_operations_amount_nonneg",
			sql`${t.amountKopecks} >= 0`,
		),
		balanceBeforeNonnegCheck: check(
			"chk_cash_operations_balance_before_nonneg",
			sql`${t.balanceBeforeKopecks} >= 0`,
		),
		balanceAfterNonnegCheck: check(
			"chk_cash_operations_balance_after_nonneg",
			sql`${t.balanceAfterKopecks} >= 0`,
		),
	}),
);

/**
 * Договоры рассрочки клиники (0% переплат).
 */
export const installmentContracts = pgTable(
	"installment_contracts",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id),
		treatmentPlanId: uuid("treatment_plan_id").references(() => treatmentPlans.id),
		invoiceId: uuid("invoice_id").references(() => patientInvoices.id, {
			onDelete: "set null",
		}),
		contractNumber: text("contract_number").notNull(),
		totalAmountKopecks: bigint("total_amount_kopecks", { mode: "bigint" }).notNull().default(0n),
		downPaymentKopecks: bigint("down_payment_kopecks", { mode: "bigint" }).notNull().default(0n),
		monthsCount: integer("months_count").notNull(),
		paidAmountKopecks: bigint("paid_amount_kopecks", { mode: "bigint" }).notNull().default(0n),
		remainingAmountKopecks: bigint("remaining_amount_kopecks", { mode: "bigint" }).notNull().default(0n),
		status: text("status").notNull().default("active"), // "active" | "completed" | "closed_early" | "cancelled" | "overdue"
		signedAt: timestamp("signed_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		completedAt: timestamp("completed_at", { withTimezone: true }),
		notes: text("notes"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgIdx: index("installment_contracts_org_idx").on(t.organizationId),
		patientIdx: index("installment_contracts_patient_idx").on(t.patientId),
		statusIdx: index("installment_contracts_status_idx").on(t.status),
		treatmentPlanIdx: index("installment_contracts_treatment_plan_idx").on(t.treatmentPlanId),
		invoiceIdx: index("installment_contracts_invoice_id_idx").on(t.invoiceId),
		orgPatientIdx: index("installment_contracts_org_patient_idx").on(
			t.organizationId,
			t.patientId,
		),
		orgStatusIdx: index("installment_contracts_org_status_idx").on(
			t.organizationId,
			t.status,
		),
		orgCreatedAtIdx: index("installment_contracts_org_created_idx").on(
			t.organizationId,
			t.createdAt,
		),
		totalAmountNonnegCheck: check(
			"chk_installment_contracts_total_amount_nonneg",
			sql`${t.totalAmountKopecks} >= 0`,
		),
		downPaymentNonnegCheck: check(
			"chk_installment_contracts_down_payment_nonneg",
			sql`${t.downPaymentKopecks} >= 0`,
		),
		paidAmountNonnegCheck: check(
			"chk_installment_contracts_paid_amount_nonneg",
			sql`${t.paidAmountKopecks} >= 0`,
		),
		remainingAmountNonnegCheck: check(
			"chk_installment_contracts_remaining_amount_nonneg",
			sql`${t.remainingAmountKopecks} >= 0`,
		),
	}),
);

/**
 * График траншей по договору рассрочки.
 */
export const installmentTranches = pgTable(
	"installment_tranches",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		contractId: uuid("contract_id")
			.notNull()
			.references(() => installmentContracts.id),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		trancheNumber: integer("tranche_number").notNull(),
		amountKopecks: bigint("amount_kopecks", { mode: "bigint" }).notNull().default(0n),
		paidAmountKopecks: bigint("paid_amount_kopecks", { mode: "bigint" }).notNull().default(0n),
		dueDate: timestamp("due_date", { withTimezone: true }).notNull(),
		paidAt: timestamp("paid_at", { withTimezone: true }),
		isPaid: boolean("is_paid").notNull().default(false),
		cashOperationId: uuid("cash_operation_id").references(() => cashOperations.id),
		status: text("status").notNull().default("pending"), // "pending" | "paid" | "overdue"
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		contractIdx: index("installment_tranches_contract_idx").on(t.contractId),
		orgIdx: index("installment_tranches_org_idx").on(t.organizationId),
		statusIdx: index("installment_tranches_status_idx").on(t.status),
		dueDateIdx: index("installment_tranches_due_date_idx").on(t.dueDate),
		cashOpIdx: index("installment_tranches_cash_op_idx").on(t.cashOperationId),
		orgStatusDueIdx: index("installment_tranches_org_status_due_idx").on(
			t.organizationId,
			t.status,
			t.dueDate,
		),
	}),
);


/**
 * Расчетная ведомость заработной платы врачей (Расчётный листок врача по формуле Net Revenue).
 */
export const doctorPayrollStatements = pgTable(
	"doctor_payroll_statements",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		doctorId: uuid("doctor_id")
			.notNull()
			.references(() => users.id),
		period: text("period").notNull(), // "YYYY-MM"
		grossRevenueKopecks: bigint("gross_revenue_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		labCostKopecks: bigint("lab_cost_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		materialsCostKopecks: bigint("materials_cost_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		netBaseRevenueKopecks: bigint("net_base_revenue_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		categoryPercent: numeric("category_percent", { precision: 5, scale: 2, mode: "number" })
			.notNull()
			.default(0),
		calculatedPieceworkKopecks: bigint("calculated_piecework_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		fixedSalaryKopecks: bigint("fixed_salary_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		serviceSalaryPriceKopecks: bigint("service_salary_price_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		bonusesTotalKopecks: bigint("bonuses_total_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		penaltiesTotalKopecks: bigint("penalties_total_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		totalAccruedKopecks: bigint("total_accrued_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		ndfl13Kopecks: bigint("ndfl_13_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		netPayoutKopecks: bigint("net_payout_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		// C3/S13-1: отложенное удержание по ст. 137 ТК РФ и остаток отрицательного
		// сальдо, переносимый на следующий период. Персистируются при закрытии
		// ведомости: следующий период читает перенос долга отсюда, а не из модуля
		// net_payout_kopecks (иначе уже удержанное вычитается дважды).
		laborCode137DeferredKopecks: bigint("labor_code_137_deferred_kop", { mode: "bigint" })
			.notNull()
			.default(0n),
		negativeCarryOverKopecks: bigint("negative_carry_over_kop", { mode: "bigint" })
			.notNull()
			.default(0n),
		isFinalized: boolean("is_finalized").notNull().default(false),
		rkoNumber: text("rko_number"),
		paidAt: timestamp("paid_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgIdx: index("doctor_payroll_statements_org_idx").on(t.organizationId),
		doctorIdx: index("doctor_payroll_statements_doctor_idx").on(t.doctorId),
		periodIdx: index("doctor_payroll_statements_period_idx").on(t.period),
		orgPeriodIdx: index("doctor_payroll_statements_org_period_idx").on(
			t.organizationId,
			t.period,
		),
		orgDoctorIdx: index("doctor_payroll_statements_org_doctor_idx").on(
			t.organizationId,
			t.doctorId,
		),
	}),
);


/**
 * Отчётные финансовые периоды клиники (закрытие периода и защита от изменений задним числом).
 */
export const accountingPeriods = pgTable(
	"accounting_periods",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		periodMonth: text("period_month").notNull(), // "YYYY-MM"
		startDate: date("start_date", { mode: "string" }).notNull(),
		endDate: date("end_date", { mode: "string" }).notNull(),
		status: text("status").notNull().default("open"), // "open" | "closed"
		closedBy: uuid("closed_by").references(() => users.id, { onDelete: "set null" }),
		closedAt: timestamp("closed_at", { withTimezone: true }),
		reopenedBy: uuid("reopened_by").references(() => users.id, { onDelete: "set null" }),
		reopenedAt: timestamp("reopened_at", { withTimezone: true }),
		notes: text("notes"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgPeriodMonthUnique: uniqueIndex("accounting_periods_org_period_month_uidx").on(
			t.organizationId,
			t.periodMonth,
		),
		orgStatusDatesIdx: index("accounting_periods_org_status_dates_idx").on(
			t.organizationId,
			t.status,
			t.startDate,
			t.endDate,
		),
	}),
);

/**
 * Эскалация нарушений денежных CHECK-констрейнтов (миграция 0348, R22/LG-1):
 * миграция складывает сюда уже существующие отрицательные строки вместо
 * падения на живых данных. Констрейнты добавлены NOT VALID — новые/обновлённые
 * строки проверяются БД немедленно; после операторской чистки строк из этой
 * таблицы констрейнты VALIDATE-ются отдельным runbook-шагом.
 */
export const moneyCheckViolations0348 = pgTable(
	"money_check_violations_0348",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		tableName: text("table_name").notNull(),
		constraintName: text("constraint_name").notNull(),
		rowId: uuid("row_id").notNull(),
		columnName: text("column_name").notNull(),
		violatingValue: text("violating_value").notNull(),
		detectedAt: timestamp("detected_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		constraintNameIdx: index("money_check_violations_0348_constraint_idx").on(
			t.constraintName,
		),
		orgIdx: index("money_check_violations_0348_org_idx").on(t.organizationId),
	}),
);

