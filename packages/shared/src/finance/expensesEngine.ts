/**
 * Clinic Operating Expenses & P&L Calculation Engine.
 * Adapted from dentalpin expenses module for DENTE Dental CRM.
 *
 * Implements granular clinic cost tracking across 9 operating categories,
 * monthly aggregation, and net profit / margin financial telemetry.
 */

import { z } from "zod";
import { kopecksToRubles, rublesToKopecks } from "../fiscal/kopecksArithmetic.js";

export const expenseCategorySchema = z.enum([
	"rent",             // Аренда помещений
	"salaries",         // ФОТ / Зарплаты врачей и персонала
	"lab_costs",        // Зуботехнические лаборатории
	"supplies",         // Закупка стоматологических материалов и медикаментов
	"utilities",        // Коммунальные услуги и клининг
	"taxes_fees",       // Налоги, эквайринг, банковские комиссии
	"marketing",        // Реклама и лидогенерация
	"equipment_lease",  // Лизинг и сервисное обслуживание установок/томографа
	"insurance",        // Страхование профессиональной ответственности
	"maintenance",      // Техническое обслуживание оборудования
	"license_software", // Лицензии ПО, МИС, ОФД и маркировка
	"other",            // Прочие расходы
]);
export type ExpenseCategory = z.infer<typeof expenseCategorySchema>;

export const expensePeriodicitySchema = z.enum([
	"one_time",
	"monthly",
	"annual",
]);
export const expensePaymentMethodSchema = z.enum([
	"cashless_invoice",
	"cash_register",
	"corporate_card",
	"cash",
	"card",
	"bank_transfer",
]);
export type ExpensePaymentMethod = z.infer<typeof expensePaymentMethodSchema>;

export const expenseRecordSchema = z.object({
	id: z.string().uuid().optional(),
	organizationId: z.string().uuid(),
	clinicId: z.string().uuid().optional().nullable(),
	category: expenseCategorySchema,
	amountKopecks: z.number().int().positive().refine((val) => typeof val === "number" && Number.isFinite(val) && !Number.isNaN(val)),
	expenseDate: z.string(), // YYYY-MM-DD
	description: z.string().max(2000).optional().nullable(),
	vendorName: z.string().max(255).optional().nullable(),
	periodicity: expensePeriodicitySchema.default("one_time"),
	paymentMethod: expensePaymentMethodSchema.default("cashless_invoice"),
	receiptUrl: z.string().url().optional().nullable(),
	createdBy: z.string().uuid().optional().nullable(),
	createdAt: z.string().datetime().optional(),
	updatedAt: z.string().datetime().optional(),
}).strict();
export type ExpenseRecord = z.infer<typeof expenseRecordSchema>;

export const EXPENSE_CATEGORY_LABELS_RU: Record<ExpenseCategory, string> = {
	rent: "Аренда помещений",
	salaries: "ФОТ / Зарплаты врачей и персонала",
	lab_costs: "Зуботехнические лаборатории",
	supplies: "Закупка стоматологических материалов и медикаментов",
	utilities: "Коммунальные услуги и клининг",
	taxes_fees: "Налоги, эквайринг, банковские комиссии",
	marketing: "Реклама и лидогенерация",
	equipment_lease: "Лизинг и сервисное обслуживание установок/томографа",
	insurance: "Страхование профессиональной ответственности",
	maintenance: "ТО оборудования и автоклавов",
	license_software: "Лицензии ПО, МИС, ОФД и маркировка",
	other: "Прочие расходы",
};

export interface MonthlyExpensesSummary {
	readonly totalExpensesKopecks: number;
	readonly totalExpensesRub: number;
	readonly categoryTotalsKopecks: Record<ExpenseCategory, number>;
	readonly categoryTotalsRub: Record<ExpenseCategory, number>;
	readonly expenseCount: number;
}

export interface NetProfitSummary {
	readonly revenueRub: number;
	readonly expensesRub: number;
	readonly netProfitRub: number;
	readonly profitMarginPercent: number;
	readonly isProfitable: boolean;
}

/**
 * Aggregates monthly expenses by category.
 */
export function calculateMonthlyExpensesSummary(
	expenses: readonly ExpenseRecord[],
): MonthlyExpensesSummary {
	let totalKopecks = 0;
	const categoryTotalsKopecks: Record<ExpenseCategory, number> = {
		rent: 0,
		salaries: 0,
		lab_costs: 0,
		supplies: 0,
		utilities: 0,
		taxes_fees: 0,
		marketing: 0,
		equipment_lease: 0,
		insurance: 0,
		maintenance: 0,
		license_software: 0,
		other: 0,
	};

	for (const exp of expenses) {
		const kopecks = exp.amountKopecks;
		totalKopecks += kopecks;
		categoryTotalsKopecks[exp.category] = (categoryTotalsKopecks[exp.category] || 0) + kopecks;
	}

	const categoryTotalsRub: Record<ExpenseCategory, number> = {
		rent: kopecksToRubles(categoryTotalsKopecks.rent),
		salaries: kopecksToRubles(categoryTotalsKopecks.salaries),
		lab_costs: kopecksToRubles(categoryTotalsKopecks.lab_costs),
		supplies: kopecksToRubles(categoryTotalsKopecks.supplies),
		utilities: kopecksToRubles(categoryTotalsKopecks.utilities),
		taxes_fees: kopecksToRubles(categoryTotalsKopecks.taxes_fees),
		marketing: kopecksToRubles(categoryTotalsKopecks.marketing),
		equipment_lease: kopecksToRubles(categoryTotalsKopecks.equipment_lease),
		insurance: kopecksToRubles(categoryTotalsKopecks.insurance),
		maintenance: kopecksToRubles(categoryTotalsKopecks.maintenance),
		license_software: kopecksToRubles(categoryTotalsKopecks.license_software),
		other: kopecksToRubles(categoryTotalsKopecks.other),
	};

	return {
		totalExpensesKopecks: totalKopecks,
		totalExpensesRub: kopecksToRubles(totalKopecks),
		categoryTotalsKopecks,
		categoryTotalsRub,
		expenseCount: expenses.length,
	};
}

/**
 * Calculates Net Profit (Revenue - Expenses) and Net Profit Margin Percentage.
 * Governed by Mandate 8b: exact integer kopeck math without IEEE-754 float drift.
 */
export function calculateNetProfitAndMargin(
	revenueRub: number,
	expensesRub: number,
): NetProfitSummary {
	const revKopecks = rublesToKopecks(revenueRub);
	const expKopecks = rublesToKopecks(expensesRub);
	const netProfitKopecks = revKopecks - expKopecks;
	const netProfitRub = kopecksToRubles(netProfitKopecks);
	const profitMarginPercent = revKopecks > 0
		? Math.round((netProfitKopecks / revKopecks) * 10000) / 100
		: 0;

	return {
		revenueRub,
		expensesRub,
		netProfitRub,
		profitMarginPercent,
		isProfitable: netProfitKopecks >= 0,
	};
}
