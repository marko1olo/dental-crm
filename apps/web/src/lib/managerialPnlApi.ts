/**
 * managerialPnlApi.ts — API Client for Dental Managerial P&L Report.
 */

import type { ManagerialPnlReport } from "@dental/shared";
import { z } from "zod";
import { handleApiResponse, parseJsonEnvelope } from "./apiResponseHandler.js";
import {
	denteAdminSecretHeaderName,
	denteClinicalReadHeaders,
} from "./denteRequestHeaders.js";

// Contract validators: report API responses are never trusted unchecked (8be/8bi).
const departmentRevenueItemSchema = z
	.object({
		department: z.string(),
		titleRu: z.string(),
		revenueRub: z.number(),
		sharePct: z.number(),
		servicesCount: z.number(),
		averageBillRub: z.number(),
		directCostsRub: z.number(),
		marginRub: z.number(),
		marginPct: z.number(),
	})
	.passthrough();

const statutoryExpenseRowSchema = z
	.object({
		reasonId: z.number(),
		titleRu: z.string(),
		isLocked: z.boolean(),
		amountRub: z.number(),
		shareOfExpensesPct: z.number(),
		costNature: z.enum(["direct_cogs", "opex", "taxes"]),
	})
	.passthrough();

const cashBoxRevenueItemSchema = z
	.object({
		boxId: z.string(),
		boxName: z.string(),
		revenueRub: z.number(),
		sharePct: z.number(),
		paymentsCount: z.number(),
	})
	.passthrough();

const managerialPnlReportSchema = z
	.object({
		period: z.object({ from: z.string(), to: z.string() }).passthrough(),
		clinicName: z.string(),
		grossRevenueRub: z.number(),
		departmentRevenue: z.array(departmentRevenueItemSchema),
		cashBoxRevenue: z.array(cashBoxRevenueItemSchema),
		directLabCostRub: z.number(),
		directMaterialsCostRub: z.number(),
		directDoctorPieceRateRub: z.number(),
		totalCogsRub: z.number(),
		grossProfitRub: z.number(),
		grossMarginPct: z.number(),
		adminStaffPayrollRub: z.number(),
		statutoryExpenses: z.array(statutoryExpenseRowSchema),
		totalOpexRub: z.number(),
		ebitdaRub: z.number(),
		ebitdaMarginPct: z.number(),
		taxesRub: z.number(),
		netProfitRub: z.number(),
		netMarginPct: z.number(),
		isProfitable: z.boolean(),
		totalExpensesRub: z.number(),
		breakEven: z
			.object({
				fixedCostsRub: z.number(),
				variableCostsRub: z.number(),
				contributionMarginRub: z.number(),
				contributionMarginRatio: z.number(),
				breakEvenRevenueRub: z.number(),
				breakEvenVisitsCount: z.number(),
				marginOfSafetyRub: z.number(),
				marginOfSafetyPct: z.number(),
				isBreakEvenReached: z.boolean(),
			})
			.passthrough(),
		chairEconomics: z
			.object({
				activeChairsCount: z.number(),
				totalOperatingHours: z.number(),
				totalOccupiedHours: z.number(),
				chairOccupancyRatePct: z.number(),
				costPerAvailableChairHourRub: z.number(),
				costPerOccupiedChairHourRub: z.number(),
				revenuePerChairRub: z.number(),
				profitPerChairRub: z.number(),
				chairs: z.array(
					z
						.object({
							chairId: z.string(),
							chairName: z.string(),
							operatingHours: z.number(),
							occupiedHours: z.number(),
							occupancyRatePct: z.number(),
							revenueRub: z.number(),
							costRub: z.number(),
							profitRub: z.number(),
						})
						.passthrough(),
				),
			})
			.passthrough(),
	})
	.passthrough();

const managerialPnlResponseSchema = z
	.object({ data: managerialPnlReportSchema })
	.passthrough();

// Type predicate over the Zod contract: runtime-checked, no blind cast (8be).
const isPnlResponse = (input: unknown): input is { data: ManagerialPnlReport } =>
	managerialPnlResponseSchema.safeParse(input).success;

export interface FetchPnlParams {
	from?: string | undefined; // YYYY-MM-DD
	to?: string | undefined;   // YYYY-MM-DD
}

export async function fetchManagerialPnl(
	headers: Record<string, string>,
	params: FetchPnlParams = {},
): Promise<{ data: ManagerialPnlReport }> {
	const query = new URLSearchParams();
	if (params.from) query.set("from", params.from);
	if (params.to) query.set("to", params.to);

	const url = `/api/reports/pnl${query.toString() ? `?${query.toString()}` : ""}`;
	const res = await fetch(url, { method: "GET", headers });
	return handleApiResponse(res, "Ошибка загрузки P&L отчета", isPnlResponse);
}

const ledgerDiscrepancyCodeSchema = z.enum([
	"CASHBOX_BALANCE_MISMATCH",
	"INVOICE_ITEMS_TOTAL_MISMATCH",
	"INVOICE_PAYMENT_SETTLEMENT_MISMATCH",
	"PAYMENT_TO_CASH_OPERATION_MISMATCH",
	"DEPOSIT_LEDGER_MISMATCH",
	"NEGATIVE_DUPLICATE_OPERATION",
	"FISCAL_QUEUE_AMOUNT_MISMATCH",
	"CLOSED_SHIFT_MUTATED_AFTER_CLOSE",
	"FK_INTEGRITY_MISMATCH",
	"APPEND_ONLY_INVARIANT_MISMATCH",
]);

const ledgerDiscrepancySchema = z
	.object({
		code: ledgerDiscrepancyCodeSchema,
		severity: z.enum(["critical", "warning"]),
		entityType: z.string(),
		entityId: z.string(),
		expectedKopecks: z.number(),
		actualKopecks: z.number(),
		deltaKopecks: z.number(),
		message: z.string(),
		details: z.record(z.string(), z.unknown()).optional(),
	})
	.passthrough();

export const ledgerIntegrityReportSchema = z
	.object({
		ok: z.boolean(),
		organizationId: z.string(),
		checkedAt: z.string(),
		checksExecuted: z.array(z.string()),
		discrepancies: z.array(ledgerDiscrepancySchema),
	})
	.passthrough();

export type LedgerIntegrityReport = z.infer<typeof ledgerIntegrityReportSchema>;

export interface FinanceIntegrityRequestOptions {
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly signal?: AbortSignal | undefined;
}

function stripAdminSecret(
	headers: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
	if (!headers) return {};
	const clean: Record<string, string> = {};
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() === denteAdminSecretHeaderName) continue;
		clean[key] = value;
	}
	return clean;
}

export async function fetchFinanceReconciliationIntegrity(
	options?: FinanceIntegrityRequestOptions,
): Promise<LedgerIntegrityReport> {
	const res = await fetch("/api/finance/reconciliation/integrity", {
		method: "GET",
		headers: denteClinicalReadHeaders({
			Accept: "application/json",
			...stripAdminSecret(options?.headers),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseJsonEnvelope(
		res,
		ledgerIntegrityReportSchema,
		"Не удалось проверить целостность финансового учёта",
	);
}
