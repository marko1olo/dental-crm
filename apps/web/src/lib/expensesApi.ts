/**
 * expensesApi.ts — API Client for Clinic Operating Expenses & P&L.
 *
 * Implements CRUD operations against Fastify /api/expenses endpoints.
 * All monetary amounts in communication are handled in integer kopecks.
 */

import {
	type ExpenseCategory,
	type ExpensePaymentMethod,
	type ExpenseRecord,
	expenseRecordSchema,
	type MonthlyExpensesSummary,
	type NetProfitSummary,
	generateUuidV7,
} from "@dental/shared";
import { z } from "zod";
import { handleApiResponse } from "./apiResponseHandler.js";

// Contract validators: financial API responses are never trusted unchecked (8be/8bi).
const monthlyExpensesSummarySchema = z
	.object({
		totalExpensesKopecks: z.number(),
		totalExpensesRub: z.number(),
		categoryTotalsKopecks: z.record(z.string(), z.number()),
		categoryTotalsRub: z.record(z.string(), z.number()),
		expenseCount: z.number(),
	})
	.passthrough();

const netProfitSummarySchema = z
	.object({
		revenueRub: z.number(),
		expensesRub: z.number(),
		netProfitRub: z.number(),
		profitMarginPercent: z.number(),
		isProfitable: z.boolean(),
	})
	.passthrough();

const createExpenseResponseSchema = z
	.object({ success: z.boolean(), data: expenseRecordSchema })
	.passthrough();

const fetchExpensesResponseSchema = z
	.object({ data: z.array(expenseRecordSchema), total: z.number() })
	.passthrough();

const expensesSummaryResponseSchema = z
	.object({
		data: z
			.object({ summary: monthlyExpensesSummarySchema, profit: netProfitSummarySchema })
			.passthrough(),
	})
	.passthrough();

const deleteExpenseResponseSchema = z
	.object({ success: z.boolean(), id: z.string() })
	.passthrough();

export interface CreateExpensePayload {
	category: ExpenseCategory;
	amountKopecks: number;
	expenseDate: string; // YYYY-MM-DD
	description?: string | null;
	vendorName?: string | null;
	periodicity?: "one_time" | "monthly" | "annual";
	paymentMethod?: ExpensePaymentMethod;
	receiptUrl?: string | null;
	clinicId?: string | null;
}

export interface ListExpensesParams {
	startDate?: string;
	endDate?: string;
	category?: ExpenseCategory;
}

export interface ExpensesSummaryParams {
	month?: string; // YYYY-MM
	revenueRub?: number;
}

export interface ExpensesSummaryResponse {
	summary: MonthlyExpensesSummary;
	profit: NetProfitSummary;
}

export async function createExpense(
	headers: Record<string, string>,
	payload: CreateExpensePayload,
): Promise<{ success: boolean; data: ExpenseRecord }> {
	const idempotencyKey = headers["Idempotency-Key"] || headers["idempotency-key"] || generateUuidV7();
	const res = await fetch("/api/expenses", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"Idempotency-Key": idempotencyKey,
			...headers,
		},
		body: JSON.stringify(payload),
	});
	return handleApiResponse(res, "Ошибка сохранения расхода", createExpenseResponseSchema);
}

export async function fetchExpenses(
	headers: Record<string, string>,
	params: ListExpensesParams = {},
): Promise<{ data: ExpenseRecord[]; total: number }> {
	const query = new URLSearchParams();
	if (params.startDate) query.set("startDate", params.startDate);
	if (params.endDate) query.set("endDate", params.endDate);
	if (params.category) query.set("category", params.category);

	const url = `/api/expenses${query.toString() ? `?${query.toString()}` : ""}`;
	const res = await fetch(url, { method: "GET", headers });
	return handleApiResponse(res, "Ошибка загрузки расходов", fetchExpensesResponseSchema);
}

export async function fetchExpensesSummary(
	headers: Record<string, string>,
	params: ExpensesSummaryParams = {},
): Promise<{ data: ExpensesSummaryResponse }> {
	const query = new URLSearchParams();
	if (params.month) query.set("month", params.month);
	if (params.revenueRub !== undefined) query.set("revenueRub", String(params.revenueRub));

	const url = `/api/expenses/summary${query.toString() ? `?${query.toString()}` : ""}`;
	const res = await fetch(url, { method: "GET", headers });
	return handleApiResponse(res, "Ошибка загрузки сводки расходов", expensesSummaryResponseSchema);
}

export async function deleteExpense(
	headers: Record<string, string>,
	expenseId: string,
): Promise<{ success: boolean; id: string }> {
	const idempotencyKey = headers["Idempotency-Key"] || headers["idempotency-key"] || generateUuidV7();
	const res = await fetch(`/api/expenses/${encodeURIComponent(expenseId)}`, {
		method: "DELETE",
		headers: {
			"Idempotency-Key": idempotencyKey,
			...headers,
		},
	});
	return handleApiResponse(res, "Ошибка удаления расхода", deleteExpenseResponseSchema);
}
