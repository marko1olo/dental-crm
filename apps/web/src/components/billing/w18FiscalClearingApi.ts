/**
 * w18FiscalClearingApi.ts — Typed API Client for Wave W18 (DDL 0344)
 *
 * Strictly uses `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` (`staffToken || clinicToken`),
 * UUIDv7 `Idempotency-Key`, explicit `res.ok` checks, `unwrapApiEnvelope`, and Zod `safeParse`.
 */

import { generateUuidV7, rublesToKopecks } from "@dental/shared";
import { z } from "zod";
import {
	parseJsonEnvelope,
} from "../../lib/apiResponseHandler.js";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../lib/denteRequestHeaders.js";

const kopecksTextSchema = z.union([z.string(), z.number()]);

export const w18UiFiscalJobSchema = z.object({
	id: z.string(),
	clinicId: z.string(),
	paymentId: z.string().nullable(),
	invoiceId: z.string().nullable(),
	idempotencyKey: z.string(),
	operationType: z.enum([
		"income",
		"income_return",
		"income_correction",
		"income_return_correction",
	]),
	state: z.enum([
		"LOCAL_RESERVED",
		"KKT_DISPATCHING",
		"KKT_UNKNOWN_TIMEOUT",
		"FISCAL_CONFIRMED",
		"SHIFT_ROTATION_REQUIRED",
		"FAILED_REVERSIBLE",
		"DEAD_LETTER",
	]),
	attempts: z.number(),
	lastKktError: z.string().nullable(),
	fdNumber: z.string().nullable(),
	fpd: z.string().nullable(),
	fnSerial: z.string().nullable(),
	kktRegNumber: z.string().nullable(),
	fiscalReceiptNumber: z.string().nullable(),
	receiptTotalKopecks: kopecksTextSchema,
	tlvTagsOrder: z.array(z.number()),
	shiftAutoRotated: z.boolean(),
	fiscalizedAt: z.string().nullable(),
	createdAt: z.string(),
	updatedAt: z.string(),
});
export type W18UiFiscalJob = z.infer<typeof w18UiFiscalJobSchema>;

const fiscalJobsResponseSchema = z.object({
	jobs: z.array(w18UiFiscalJobSchema),
});

export const w18UiAcquiringBatchSchema = z.object({
	id: z.string(),
	clinicId: z.string(),
	bankProvider: z.string(),
	sourceFormat: z.enum(["csv", "xlsx", "json"]),
	sourceFilename: z.string(),
	sourceSha256: z.string(),
	reconciliationDate: z.string(),
	totalRows: z.number(),
	matchedCount: z.number(),
	missingInCrmCount: z.number(),
	missingInBankCount: z.number(),
	grossTotalKopecks: kopecksTextSchema,
	feeTotalKopecks: kopecksTextSchema,
	netTotalKopecks: kopecksTextSchema,
	discrepancyTotalKopecks: kopecksTextSchema,
	status: z.string(),
	createdAt: z.string(),
});
export type W18UiAcquiringBatch = z.infer<typeof w18UiAcquiringBatchSchema>;

export const w18UiAcquiringRowSchema = z.object({
	id: z.string(),
	rowIndex: z.number(),
	externalRrn: z.string().nullable(),
	grossKopecks: kopecksTextSchema,
	feeKopecks: kopecksTextSchema,
	netKopecks: kopecksTextSchema,
	transactedDate: z.string().nullable(),
	matchedPaymentId: z.string().nullable(),
	crmAmountKopecks: kopecksTextSchema.nullable(),
	amountDeltaKopecks: kopecksTextSchema,
	discrepancyStatus: z.enum([
		"matched",
		"missing_in_crm_bank_has_money",
		"missing_in_bank_crm_fake_paid",
		"amount_mismatch",
	]),
	details: z.string().nullable(),
});
export type W18UiAcquiringRow = z.infer<typeof w18UiAcquiringRowSchema>;

const acquiringListResponseSchema = z.object({
	batches: z.array(w18UiAcquiringBatchSchema),
	latestRows: z.array(w18UiAcquiringRowSchema),
});

const acquiringUploadResponseSchema = z.object({
	batchId: z.string(),
	replayed: z.boolean(),
	bankProvider: z.string(),
	sourceFormat: z.enum(["csv", "xlsx", "json"]),
	sourceFilename: z.string(),
	reconciliationDate: z.string(),
	totalRows: z.number(),
	matchedCount: z.number(),
	missingInCrmCount: z.number(),
	missingInBankCount: z.number(),
	amountMismatchCount: z.number(),
	grossTotalKopecks: kopecksTextSchema,
	feeTotalKopecks: kopecksTextSchema,
	netTotalKopecks: kopecksTextSchema,
	discrepancyTotalKopecks: kopecksTextSchema,
	rows: z.array(w18UiAcquiringRowSchema),
});
export type W18UiAcquiringUploadResult = z.infer<typeof acquiringUploadResponseSchema>;

export const w18UiClearingClinicPositionSchema = z.object({
	clinicId: z.string(),
	clinicName: z.string(),
	receivableKopecks: kopecksTextSchema,
	payableKopecks: kopecksTextSchema,
	netBalanceKopecks: kopecksTextSchema,
});

export const w18UiClearingEntrySchema = z.object({
	id: z.string(),
	clinicId: z.string(),
	settlementGroupId: z.string(),
	legDirection: z.enum(["debit", "credit"]),
	fromClinicId: z.string(),
	toClinicId: z.string(),
	amountKopecks: kopecksTextSchema,
	kind: z.string(),
	businessDate: z.string(),
	affectsCashboxZReport: z.boolean(),
	settlementStatus: z.enum(["unsettled", "settled", "reversed"]),
	memo: z.string().nullable(),
});

export const w18UiClearingBatchSchema = z.object({
	id: z.string(),
	periodYm: z.string(),
	fromClinicId: z.string(),
	toClinicId: z.string(),
	actNumber: z.string(),
	totalClearedKopecks: kopecksTextSchema,
	entriesCount: z.number(),
	status: z.string(),
	settledAt: z.string().nullable(),
});

const clearingSummaryResponseSchema = z.object({
	periodYm: z.string().nullable(),
	clinics: z.array(w18UiClearingClinicPositionSchema),
	recentEntries: z.array(w18UiClearingEntrySchema),
	batches: z.array(w18UiClearingBatchSchema),
	zReportClearingLeakCount: z.number(),
	cashboxZReportTotalKopecks: kopecksTextSchema,
});
export type W18UiClearingSummary = z.infer<typeof clearingSummaryResponseSchema>;

async function fetchParsedJson<T>(
	url: string,
	init: RequestInit,
	schema: z.ZodType<T>,
): Promise<T> {
	const res = await fetch(url, init);
	return parseJsonEnvelope(res, schema, "Ошибка загрузки данных фискального контроля");
}

export async function fetchW18FiscalJobs(
	clinicId?: string | null,
): Promise<readonly W18UiFiscalJob[]> {
	const qs = clinicId ? `?clinicId=${encodeURIComponent(clinicId)}&limit=50` : "?limit=50";
	const data = await fetchParsedJson(
		`/api/v1/finance/fiscal-saga/jobs${qs}`,
		{ headers: denteClinicalReadHeaders() },
		fiscalJobsResponseSchema,
	);
	return data.jobs;
}

/** Исходная позиция счёта (GET /api/invoices/:id) для восстановления номенклатуры чека. */
export const w18InvoiceOriginalItemSchema = z.object({
	id: z.string(),
	name: z.string().min(1),
	serviceCode: z.string().nullable().optional(),
	code: z.string().nullable().optional(),
	quantity: z.number().optional(),
	unitPriceRub: z.number().optional(),
	totalAmountRub: z.number().optional(),
});
export type W18InvoiceOriginalItem = z.infer<typeof w18InvoiceOriginalItemSchema>;

/**
 * Загружает исходные позиции счёта из PG18 (GET /api/invoices/:id).
 * Возвращает [] если счёт не указан; ошибка сети/схемы пробрасывается вызывающему —
 * молча чеканить обобщённый чек запрещено (54-ФЗ).
 */
async function fetchInvoiceOriginalItems(invoiceId: string): Promise<readonly W18InvoiceOriginalItem[]> {
	const itemsResponseSchema = z.object({
		items: z.array(w18InvoiceOriginalItemSchema).optional(),
	});
	const res = await fetch(`/api/invoices/${encodeURIComponent(invoiceId)}`, {
		headers: denteClinicalReadHeaders(),
		cache: "no-store",
	});
	const invoice = await parseJsonEnvelope(
		res,
		itemsResponseSchema,
		"Не удалось загрузить исходные позиции счёта для фискального чека",
	);
	return invoice.items ?? [];
}

export async function retryW18FiscalJob(params: {
	readonly job: W18UiFiscalJob;
}): Promise<W18UiFiscalJob> {
	// 54-ФЗ: повторный фискальный чек обязан идти от ИСХОДНОЙ номенклатуры позиций
	// счёта из PG18 — агрегирование в обобщённую «Медицинскую услугу» запрещено
	// (чек с фиктивным наименованием вводит в заблуждение и пациента, и ФНС).
	// Если исходные позиции недоступны — fail loudly, чек не бьётся.
	if (!params.job.invoiceId) {
		throw new Error(
			"Фискальная задача не привязана к счёту: исходная номенклатура недоступна. Повторная печать чека обобщённой услугой запрещена (54-ФЗ).",
		);
	}
	const originalItems = await fetchInvoiceOriginalItems(params.job.invoiceId);
	if (originalItems.length === 0) {
		throw new Error(
			"Исходные позиции счёта недоступны или пусты — повторный фискальный чек не сформирован. Чеканка обобщённой услугой запрещена (54-ФЗ).",
		);
	}

	const resultSchema = z.object({ job: w18UiFiscalJobSchema });
	const data = await fetchParsedJson(
		"/api/v1/finance/fiscal-saga/execute",
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify({
				clinicId: params.job.clinicId,
				...(params.job.paymentId ? { paymentId: params.job.paymentId } : {}),
				invoiceId: params.job.invoiceId,
				idempotencyKey: params.job.idempotencyKey,
				operationType: params.job.operationType,
				autoRotateShift: true,
				tenders: {
					cashKopecks: Number(params.job.receiptTotalKopecks) || 0,
					cardKopecks: 0,
					sbpKopecks: 0,
					advanceKopecks: 0,
					creditKopecks: 0,
				},
				items: originalItems.map((item, idx) => ({
					lineId: item.id || `line-${idx + 1}`,
					name: item.name,
					fiscalCategory: "medical_service",
					unitPriceKopecks: rublesToKopecks(item.totalAmountRub ?? item.unitPriceRub ?? 0),
					quantity: item.quantity && item.quantity > 0 ? Math.round(item.quantity) : 1,
					lineDiscountKopecks: 0,
					allowCheckDiscount: true,
					isMedicalTaxDeductible: true,
				})),
			}),
		},
		resultSchema,
	);
	return data.job;
}

export async function fetchW18AcquiringReconcile(
	clinicId?: string | null,
): Promise<z.infer<typeof acquiringListResponseSchema>> {
	const qs = clinicId ? `?clinicId=${encodeURIComponent(clinicId)}&limit=20` : "?limit=20";
	return fetchParsedJson(
		`/api/v1/finance/acquiring/reconcile${qs}`,
		{ headers: denteClinicalReadHeaders() },
		acquiringListResponseSchema,
	);
}

export async function uploadW18AcquiringStatement(params: {
	readonly clinicId: string;
	readonly bankProvider: string;
	readonly sourceFormat: "csv" | "xlsx" | "json";
	readonly sourceFilename: string;
	readonly contentBase64: string;
}): Promise<W18UiAcquiringUploadResult> {
	return fetchParsedJson(
		"/api/v1/finance/acquiring/reconcile",
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(params),
		},
		acquiringUploadResponseSchema,
	);
}

export async function fetchW18ClearingSummary(
	periodYm?: string,
): Promise<W18UiClearingSummary> {
	const qs = periodYm ? `?periodYm=${encodeURIComponent(periodYm)}` : "";
	return fetchParsedJson(
		`/api/v1/finance/clearing/summary${qs}`,
		{ headers: denteClinicalReadHeaders() },
		clearingSummaryResponseSchema,
	);
}

export async function createW18ClearingChain(params: {
	readonly fromClinicId: string;
	readonly viaClinicId?: string | null;
	readonly toClinicId: string;
	readonly amountKopecks: string;
	readonly memo?: string;
}): Promise<void> {
	await fetchParsedJson(
		"/api/v1/finance/clearing/entries",
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify({
				fromClinicId: params.fromClinicId,
				...(params.viaClinicId ? { viaClinicId: params.viaClinicId } : {}),
				toClinicId: params.toClinicId,
				amountKopecks: params.amountKopecks,
				kind: "cross_branch_treatment",
				...(params.memo?.trim() ? { memo: params.memo.trim() } : {}),
			}),
		},
		z.object({ settlementGroupId: z.string() }),
	);
}

export async function settleW18ClearingBatch(params: {
	readonly clinicId: string;
	readonly fromClinicId: string;
	readonly toClinicId: string;
	readonly periodYm: string;
}): Promise<void> {
	await fetchParsedJson(
		"/api/v1/finance/clearing/batches/settle",
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(params),
		},
		z.object({ batchId: z.string() }),
	);
}

export function encodeUint8ArrayToBase64(bytes: Uint8Array): string {
	const CHUNK = 0x8000;
	const parts: string[] = [];
	for (let i = 0; i < bytes.length; i += CHUNK) {
		const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
		parts.push(String.fromCharCode(...slice));
	}
	return btoa(parts.join(""));
}

export function safeBigIntFromKopecksText(raw: string | number | bigint | null | undefined): bigint {
	if (raw === null || raw === undefined) return 0n;
	if (typeof raw === "bigint") return raw;
	if (typeof raw === "number") return Number.isFinite(raw) ? BigInt(Math.trunc(raw)) : 0n;
	const trimmed = raw.trim();
	if (!/^[+-]?\d+$/.test(trimmed)) return 0n;
	return BigInt(trimmed);
}
