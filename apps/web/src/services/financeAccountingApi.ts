/**
 * financeAccountingApi.ts — Единый типизированный клиент для отчётных периодов
 * и банковских выписок 1С (1CClientBankExchange).
 *
 * Инварианты:
 * - Авторизация строго через denteClinicalReadHeaders / denteClinicalMutationHeaders.
 * - Мутации POST несут RFC 9562 UUIDv7 Idempotency-Key.
 * - Строгая валидация ответов через Zod без слепых `as T` и пустых `catch {}`.
 * - Суммы банковских выписок передаются и отображаются строго в целых копейках (`*Kopecks`).
 */

import { generateUuidV7 } from "@dental/shared";
import { z } from "zod";
import {
	HttpResponseError,
	extractCleanServerErrorMessage,
	isPlainRecord,
	parseJsonEnvelope,
	readApiErrorPayload,
} from "../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../lib/denteRequestHeaders";
import { resolveApiUrl } from "../lib/resolveApiUrl";

function apiPath(path: string): string {
	return typeof window !== "undefined" ? resolveApiUrl(path) : path;
}

export interface FinanceAccountingRequestOptions {
	readonly signal?: AbortSignal | undefined;
	readonly idempotencyKey?: string | undefined;
}

// ============================================================================
// 1. ACCOUNTING PERIODS (GET / POST close / POST reopen)
// ============================================================================

export const accountingPeriodDtoSchema = z
	.object({
		id: z.string(),
		organizationId: z.string(),
		periodMonth: z.string(),
		startDate: z.string(),
		endDate: z.string(),
		status: z.enum(["open", "closed"]),
		closedBy: z.string().nullable().optional(),
		closedAt: z.string().nullable().optional(),
		reopenedBy: z.string().nullable().optional(),
		reopenedAt: z.string().nullable().optional(),
		notes: z.string().nullable().optional(),
		createdAt: z.string().optional(),
		updatedAt: z.string().optional(),
	})
	.passthrough();

export type AccountingPeriodDto = z.infer<typeof accountingPeriodDtoSchema>;

const accountingPeriodListSchema = z.array(accountingPeriodDtoSchema);

export interface AccountingPeriodMutationInput {
	readonly periodMonth: string;
	readonly notes?: string | null | undefined;
}

async function throwCleanFinanceError(res: Response, fallback: string): Promise<never> {
	const payload = await readApiErrorPayload(res);
	const record = isPlainRecord(payload) ? payload : null;
	const code =
		typeof record?.error === "string"
			? record.error
			: typeof record?.code === "string"
				? record.code
				: undefined;
	const cleanMsg = extractCleanServerErrorMessage(payload, fallback);
	throw new HttpResponseError(cleanMsg, res.status, { ...(code ? { code } : {}) });
}

export async function fetchAccountingPeriodsApi(
	options?: FinanceAccountingRequestOptions,
): Promise<readonly AccountingPeriodDto[]> {
	const res = await fetch(apiPath("/api/finance/accounting-periods"), {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		await throwCleanFinanceError(res, "Не удалось загрузить список отчётных периодов");
	}
	return parseJsonEnvelope(
		res,
		accountingPeriodListSchema,
		"Не удалось прочитать список отчётных периодов",
	);
}

export async function closeAccountingPeriodApi(
	input: AccountingPeriodMutationInput,
	options?: FinanceAccountingRequestOptions,
): Promise<AccountingPeriodDto> {
	const periodMonth = input.periodMonth.trim();
	if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodMonth)) {
		throw new HttpResponseError("Укажите месяц в формате ГГГГ-ММ, например 2026-08.", 400);
	}
	const trimmedNotes = typeof input.notes === "string" ? input.notes.trim() : "";
	const res = await fetch(apiPath("/api/finance/accounting-periods/close"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		}),
		body: JSON.stringify({
			periodMonth,
			...(trimmedNotes ? { notes: trimmedNotes } : {}),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		await throwCleanFinanceError(res, "Не удалось закрыть отчётный период");
	}
	return parseJsonEnvelope(
		res,
		accountingPeriodDtoSchema,
		"Не удалось прочитать ответ при закрытии периода",
	);
}

export async function reopenAccountingPeriodApi(
	input: AccountingPeriodMutationInput,
	options?: FinanceAccountingRequestOptions,
): Promise<AccountingPeriodDto> {
	const periodMonth = input.periodMonth.trim();
	if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodMonth)) {
		throw new HttpResponseError("Укажите месяц в формате ГГГГ-ММ, например 2026-08.", 400);
	}
	const trimmedNotes = typeof input.notes === "string" ? input.notes.trim() : "";
	const res = await fetch(apiPath("/api/finance/accounting-periods/reopen"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		}),
		body: JSON.stringify({
			periodMonth,
			...(trimmedNotes ? { notes: trimmedNotes } : {}),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		await throwCleanFinanceError(res, "Не удалось переоткрыть отчётный период");
	}
	return parseJsonEnvelope(
		res,
		accountingPeriodDtoSchema,
		"Не удалось прочитать ответ при переоткрытии периода",
	);
}

// ============================================================================
// 2. BANK STATEMENTS 1C (POST upload / GET list / GET detail)
// ============================================================================

export const bankStatementHeaderDtoSchema = z
	.object({
		id: z.string(),
		sourceFilename: z.string(),
		sourceHash: z.string().optional(),
		bankAccountNumber: z.string(),
		periodStart: z.string().nullable(),
		periodEnd: z.string().nullable(),
		openingBalanceKopecks: z.number(),
		closingBalanceKopecks: z.number(),
		totalIncomingKopecks: z.number(),
		totalOutgoingKopecks: z.number(),
		transactionCount: z.number(),
		matchedCount: z.number(),
		unmatchedCount: z.number(),
		createdAt: z.string(),
	})
	.passthrough();

export type BankStatementHeaderDto = z.infer<typeof bankStatementHeaderDtoSchema>;

export const bankStatementTransactionDtoSchema = z
	.object({
		id: z.string(),
		statementId: z.string(),
		documentNumber: z.string(),
		documentDate: z.string(),
		direction: z.string(),
		amountKopecks: z.number(),
		payerName: z.string(),
		payerInn: z.string().nullable().optional(),
		receiverName: z.string(),
		receiverInn: z.string().nullable().optional(),
		paymentPurpose: z.string(),
		matchStatus: z.string(),
		matchedCashOperationId: z.string().nullable().optional(),
		createdAt: z.string().optional(),
	})
	.passthrough();

export type BankStatementTransactionDto = z.infer<typeof bankStatementTransactionDtoSchema>;

const bankStatementsListResponseSchema = z
	.object({
		success: z.boolean().optional(),
		statements: z.array(bankStatementHeaderDtoSchema),
	})
	.passthrough();

const bankStatementDetailResponseSchema = z
	.object({
		success: z.boolean().optional(),
		statement: bankStatementHeaderDtoSchema,
		transactions: z.array(bankStatementTransactionDtoSchema),
	})
	.passthrough();

const bankStatementUploadResponseSchema = z
	.object({
		success: z.boolean().optional(),
		statementId: z.string().optional(),
		deduplicated: z.boolean().optional(),
		count: z.number(),
		persistedCount: z.number().optional(),
		totalReceivedKopecks: z.number(),
		totalDeductedKopecks: z.number().optional(),
		matching: z
			.object({
				matchedCount: z.number(),
				unmatchedCount: z.number(),
				totalMatchedKopecks: z.number(),
			})
			.optional(),
	})
	.passthrough();

export type BankStatementUploadResult = z.infer<typeof bankStatementUploadResponseSchema>;

export interface BankStatementDetailResult {
	readonly statement: BankStatementHeaderDto;
	readonly transactions: readonly BankStatementTransactionDto[];
}

export async function uploadBankStatementApi(
	payload: {
		readonly content: string;
		readonly filename?: string | undefined;
		readonly contentEncoding?: "utf-8" | "base64-windows-1251" | undefined;
	},
	options?: FinanceAccountingRequestOptions,
): Promise<BankStatementUploadResult> {
	const res = await fetch(apiPath("/api/finance/bank-statements/upload"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		}),
		body: JSON.stringify({
			content: payload.content,
			...(payload.filename ? { filename: payload.filename } : {}),
			...(payload.contentEncoding ? { contentEncoding: payload.contentEncoding } : {}),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		await throwCleanFinanceError(res, "Не удалось загрузить банковскую выписку 1С");
	}
	return parseJsonEnvelope(
		res,
		bankStatementUploadResponseSchema,
		"Не удалось разобрать ответ после загрузки выписки 1С",
	);
}

export async function fetchBankStatementsApi(
	options?: FinanceAccountingRequestOptions,
): Promise<readonly BankStatementHeaderDto[]> {
	const res = await fetch(apiPath("/api/finance/bank-statements"), {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		await throwCleanFinanceError(res, "Не удалось загрузить историю банковских выписок 1С");
	}
	const parsed = await parseJsonEnvelope(
		res,
		bankStatementsListResponseSchema,
		"Не удалось прочитать список банковских выписок",
	);
	return parsed.statements;
}

export async function fetchBankStatementDetailApi(
	statementId: string,
	options?: FinanceAccountingRequestOptions,
): Promise<BankStatementDetailResult> {
	const trimmedId = statementId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите банковскую выписку для просмотра.", 400);
	}
	const res = await fetch(
		apiPath(`/api/finance/bank-statements/${encodeURIComponent(trimmedId)}`),
		{
			method: "GET",
			headers: denteClinicalReadHeaders({ Accept: "application/json" }),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		await throwCleanFinanceError(res, "Не удалось загрузить детализацию банковской выписки");
	}
	const parsed = await parseJsonEnvelope(
		res,
		bankStatementDetailResponseSchema,
		"Не удалось прочитать транзакции банковской выписки",
	);
	return {
		statement: parsed.statement,
		transactions: parsed.transactions,
	};
}
