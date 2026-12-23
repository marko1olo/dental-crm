/**
 * managerialPnlApi.ts — API Client for Dental Managerial P&L Report.
 */

import { generateUuidV7, type ManagerialPnlReport } from "@dental/shared";
import { z } from "zod";
import {
	bigintKopecksJsonSchema,
	buildCleanReadHeaders,
	buildOptionalQuerySuffix,
	readAndValidateJsonResponse,
	type ReadApiRequestOptions,
} from "../services/emrApi.js";
import { HttpResponseError, handleApiResponse, parseJsonEnvelope } from "./apiResponseHandler.js";
import {
	denteAdminSecretHeaderName,
	denteClinicalMutationHeaders,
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

export const supplyEdoOperatorSchema = z.enum([
	"diadoc",
	"sbis",
	"manual",
	"other",
]);

export const supplyPurchaseOrderStatusSchema = z.enum([
	"suggested",
	"draft",
	"sent",
	"partially_received",
	"received",
	"cancelled",
]);

export const supplySupplierSchema = z
	.object({
		id: z.string(),
		organizationId: z.string(),
		name: z.string(),
		inn: z.string().nullable(),
		kpp: z.string().nullable(),
		edoOperator: supplyEdoOperatorSchema,
		edoBoxId: z.string().nullable(),
		leadTimeDays: z.number().int(),
		paymentTermsDays: z.number().int(),
		phone: z.string().nullable(),
		email: z.string().nullable(),
		isActive: z.boolean(),
		createdAt: z.string(),
		updatedAt: z.string(),
	})
	.passthrough();

export const supplySuppliersResponseSchema = z
	.object({
		ok: z.literal(true),
		data: z.array(supplySupplierSchema),
	})
	.passthrough();

export const purchaseOrderItemSchema = z
	.object({
		id: z.string(),
		organizationId: z.string(),
		purchaseOrderId: z.string(),
		inventoryItemId: z.string(),
		supplierSku: z.string().nullable(),
		itemTitle: z.string(),
		orderedPacks: z.number(),
		packMultiplier: z.number(),
		orderedBaseUnits: z.number().int(),
		receivedBaseUnits: z.number().int(),
		unitCostKopecks: bigintKopecksJsonSchema,
		lineTotalKopecks: bigintKopecksJsonSchema,
		createdAt: z.string(),
	})
	.passthrough();

export const supplyPurchaseOrderSchema = z
	.object({
		id: z.string(),
		organizationId: z.string(),
		clinicId: z.string().nullable(),
		supplierId: z.string(),
		orderNumber: z.string(),
		status: supplyPurchaseOrderStatusSchema,
		totalKopecks: bigintKopecksJsonSchema,
		edoUpdNumber: z.string().nullable(),
		edoUpdDate: z.string().nullable(),
		edoXmlSha256: z.string().nullable(),
		notes: z.string().nullable(),
		createdByUserId: z.string().nullable(),
		receivedAt: z.string().nullable(),
		createdAt: z.string(),
		updatedAt: z.string(),
		items: z.array(purchaseOrderItemSchema),
	})
	.passthrough();

export const supplyPurchaseOrdersResponseSchema = z
	.object({
		ok: z.literal(true),
		data: z.array(supplyPurchaseOrderSchema),
	})
	.passthrough();

export const procurementForecastItemSchema = z
	.object({
		inventoryItemId: z.string(),
		inventoryItemName: z.string(),
		sku: z.string().nullable(),
		unit: z.string(),
		currentStock: z.number(),
		criticalThreshold: z.number(),
		avgDailyUsage30d: z.number(),
		upcomingBom14d: z.number(),
		leadTimeDays: z.number().int(),
		reorderPointUnits: z.number(),
		deficitBaseUnits: z.number(),
		suggestedOrderPacks: z.number(),
		suggestedOrderBaseUnits: z.number(),
		preferredSupplierId: z.string().nullable(),
		preferredSupplierName: z.string().nullable(),
		preferredSupplierSku: z.string().nullable(),
		packMultiplier: z.number(),
		estimatedUnitCostKopecks: bigintKopecksJsonSchema,
		estimatedLineTotalKopecks: bigintKopecksJsonSchema,
	})
	.passthrough();

export const procurementForecastDataSchema = z
	.object({
		generatedAtIso: z.string(),
		items: z.array(procurementForecastItemSchema),
	})
	.passthrough();

export const procurementForecastResponseSchema = z
	.object({
		ok: z.literal(true),
		data: procurementForecastDataSchema,
	})
	.passthrough();

export type SupplySupplier = z.infer<typeof supplySupplierSchema>;
export type SupplyPurchaseOrderStatus = z.infer<
	typeof supplyPurchaseOrderStatusSchema
>;
export type SupplyPurchaseOrder = z.infer<typeof supplyPurchaseOrderSchema>;
export type SupplyPurchaseOrderItem = z.infer<typeof purchaseOrderItemSchema>;
export type ProcurementForecastItem = z.infer<
	typeof procurementForecastItemSchema
>;
export type ProcurementForecastData = z.infer<
	typeof procurementForecastDataSchema
>;

export interface SupplyPurchaseOrdersQuery {
	readonly status?: SupplyPurchaseOrderStatus | undefined;
	readonly clinicId?: string | undefined;
	readonly supplierId?: string | undefined;
	readonly limit?: number | undefined;
}

export interface ProcurementForecastQuery {
	readonly clinicId?: string | undefined;
	readonly supplierId?: string | undefined;
	readonly onlyDeficit?: boolean | undefined;
	readonly limit?: number | undefined;
}

function buildSupplyReadErrorMessage(
	status: number,
	entityAccusativeRu: string,
	entityGenitiveRu: string,
	notFoundMessage: string,
): string {
	switch (status) {
		case 400:
			return `Проверьте параметры перед загрузкой ${entityGenitiveRu}.`;
		case 401:
			return `Войдите в систему, чтобы открыть ${entityAccusativeRu}.`;
		case 403:
			return `Недостаточно прав, чтобы просмотреть ${entityAccusativeRu}.`;
		case 404:
			return notFoundMessage;
		case 409:
			return `Данные обновились во время загрузки ${entityGenitiveRu}. Обновите экран и попробуйте снова.`;
		case 422:
			return `Сервер не принял параметры для загрузки ${entityGenitiveRu}. Проверьте фильтр.`;
		case 429:
			return "Слишком много обращений. Подождите немного и попробуйте снова.";
		default:
			if (status >= 500) {
				return `Не удалось загрузить ${entityAccusativeRu} из-за сбоя сервера. Повторите попытку позже.`;
			}
			return `Не удалось загрузить ${entityAccusativeRu}. Повторите попытку.`;
	}
}

function fallbackSuppliersError(status: number): string {
	return buildSupplyReadErrorMessage(
		status,
		"список поставщиков",
		"списка поставщиков",
		"Поставщики не найдены.",
	);
}

function fallbackPurchaseOrdersError(status: number): string {
	return buildSupplyReadErrorMessage(
		status,
		"заказы поставщикам",
		"заказов поставщикам",
		"Заказы поставщикам не найдены.",
	);
}

function fallbackForecastError(status: number): string {
	return buildSupplyReadErrorMessage(
		status,
		"прогноз закупок",
		"прогноза закупок",
		"Позиции для расчёта прогноза закупок не найдены.",
	);
}

export async function fetchSupplySuppliersApi(
	options?: ReadApiRequestOptions,
): Promise<SupplySupplier[]> {
	const res = await fetch("/api/supply/suppliers", {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});

	const parsed = await readAndValidateJsonResponse(
		res,
		supplySuppliersResponseSchema,
		"managerialPnlApi",
		"списка поставщиков",
		fallbackSuppliersError,
	);
	return parsed.data;
}

export async function fetchSupplyPurchaseOrdersApi(
	query?: SupplyPurchaseOrdersQuery,
	options?: ReadApiRequestOptions,
): Promise<SupplyPurchaseOrder[]> {
	const search = new URLSearchParams();
	if (query?.status !== undefined) {
		search.set("status", query.status);
	}
	if (query?.clinicId !== undefined && query.clinicId.trim().length > 0) {
		search.set("clinicId", query.clinicId.trim());
	}
	if (query?.supplierId !== undefined && query.supplierId.trim().length > 0) {
		search.set("supplierId", query.supplierId.trim());
	}
	if (query?.limit !== undefined) {
		if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > 200) {
			throw new HttpResponseError(
				"Ограничение списка заказов должно быть целым числом от 1 до 200.",
				400,
			);
		}
		search.set("limit", String(query.limit));
	}
	const suffix = buildOptionalQuerySuffix(search);

	const res = await fetch(`/api/supply/purchase-orders${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});

	const parsed = await readAndValidateJsonResponse(
		res,
		supplyPurchaseOrdersResponseSchema,
		"managerialPnlApi",
		"заказов поставщикам",
		fallbackPurchaseOrdersError,
	);
	return parsed.data;
}

export async function fetchSupplyProcurementForecastApi(
	query?: ProcurementForecastQuery,
	options?: ReadApiRequestOptions,
): Promise<ProcurementForecastData> {
	const search = new URLSearchParams();
	if (query?.clinicId !== undefined && query.clinicId.trim().length > 0) {
		search.set("clinicId", query.clinicId.trim());
	}
	if (query?.supplierId !== undefined && query.supplierId.trim().length > 0) {
		search.set("supplierId", query.supplierId.trim());
	}
	if (query?.onlyDeficit !== undefined) {
		search.set("onlyDeficit", query.onlyDeficit ? "true" : "false");
	}
	if (query?.limit !== undefined) {
		if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > 500) {
			throw new HttpResponseError(
				"Ограничение прогноза закупок должно быть целым числом от 1 до 500.",
				400,
			);
		}
		search.set("limit", String(query.limit));
	}
	const suffix = buildOptionalQuerySuffix(search);

	const res = await fetch(`/api/supply/procurement/forecast${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});

	const parsed = await readAndValidateJsonResponse(
		res,
		procurementForecastResponseSchema,
		"managerialPnlApi",
		"прогноза закупок",
		fallbackForecastError,
	);
	return parsed.data;
}

export interface SupplyMutationOptions {
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}

function buildSupplyMutationHeaders(
	options?: SupplyMutationOptions,
): Record<string, string> {
	const cleaned = stripAdminSecret(options?.headers);
	const key =
		options?.idempotencyKey?.trim() ||
		cleaned["Idempotency-Key"]?.trim() ||
		generateUuidV7();
	return denteClinicalMutationHeaders({
		Accept: "application/json",
		"Content-Type": "application/json",
		...cleaned,
		"Idempotency-Key": key,
	});
}

export const supplierSkuMappingSchema = z
	.object({
		id: z.string(),
		organizationId: z.string(),
		supplierId: z.string(),
		supplierSku: z.string(),
		supplierItemName: z.string(),
		inventoryItemId: z.string(),
		packMultiplier: z.number(),
		lastUnitCostKopecks: bigintKopecksJsonSchema,
		lastMatchedAt: z.string().nullable().optional(),
		updatedAt: z.string().optional(),
	})
	.passthrough();

export type SupplierSkuMapping = z.infer<typeof supplierSkuMappingSchema>;

const singleSupplierResponseSchema = z
	.object({
		ok: z.literal(true),
		data: supplySupplierSchema,
	})
	.passthrough();

const skuMappingsListResponseSchema = z
	.object({
		ok: z.literal(true),
		data: z.array(supplierSkuMappingSchema),
	})
	.passthrough();

const singleSkuMappingResponseSchema = z
	.object({
		ok: z.literal(true),
		data: supplierSkuMappingSchema,
	})
	.passthrough();

const generatedSuggestedOrdersResponseSchema = z
	.object({
		ok: z.literal(true),
		data: z.unknown(),
	})
	.passthrough();

export interface CreateSupplySupplierPayload {
	readonly name: string;
	readonly inn?: string | null | undefined;
	readonly kpp?: string | null | undefined;
	readonly edoOperator?: SupplySupplier["edoOperator"] | undefined;
	readonly edoBoxId?: string | null | undefined;
	readonly leadTimeDays?: number | undefined;
	readonly paymentTermsDays?: number | undefined;
	readonly phone?: string | null | undefined;
	readonly email?: string | null | undefined;
	readonly isActive?: boolean | undefined;
}

export type UpdateSupplySupplierPayload = Partial<CreateSupplySupplierPayload>;

export interface UpsertSupplierSkuMappingPayload {
	readonly supplierId: string;
	readonly supplierSku: string;
	readonly supplierItemName: string;
	readonly inventoryItemId: string;
	readonly packMultiplier: number;
	readonly lastUnitCostKopecks?: number | undefined;
}

export interface GenerateSuggestedPurchaseOrdersPayload {
	readonly clinicId?: string | undefined;
	readonly supplierId?: string | undefined;
	readonly notes?: string | undefined;
}

export async function generateSuggestedPurchaseOrdersApi(
	payload: GenerateSuggestedPurchaseOrdersPayload = {},
	options?: SupplyMutationOptions,
): Promise<unknown> {
	const res = await fetch("/api/supply/purchase-orders/generate-suggested", {
		method: "POST",
		headers: buildSupplyMutationHeaders(options),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		generatedSuggestedOrdersResponseSchema,
		"managerialPnlApi",
		"автозаказа по дефициту",
		(status) =>
			buildSupplyReadErrorMessage(
				status,
				"автозаказ по дефициту",
				"автозаказа по дефициту",
				"Нет позиций с дефицитом для формирования заказа.",
			),
	);
	return parsed.data;
}

export async function createSupplySupplierApi(
	payload: CreateSupplySupplierPayload,
	options?: SupplyMutationOptions,
): Promise<SupplySupplier> {
	const res = await fetch("/api/supply/suppliers", {
		method: "POST",
		headers: buildSupplyMutationHeaders(options),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		singleSupplierResponseSchema,
		"managerialPnlApi",
		"создания поставщика",
		fallbackSuppliersError,
	);
	return parsed.data;
}

export async function updateSupplySupplierApi(
	supplierId: string,
	payload: UpdateSupplySupplierPayload,
	options?: SupplyMutationOptions,
): Promise<SupplySupplier> {
	const trimmed = supplierId.trim();
	if (!trimmed) {
		throw new HttpResponseError("Укажите поставщика для обновления.", 400);
	}
	const res = await fetch(`/api/supply/suppliers/${encodeURIComponent(trimmed)}`, {
		method: "PATCH",
		headers: buildSupplyMutationHeaders(options),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		singleSupplierResponseSchema,
		"managerialPnlApi",
		"обновления поставщика",
		fallbackSuppliersError,
	);
	return parsed.data;
}

export async function fetchSupplySkuMappingsApi(
	query?: { readonly supplierId?: string | undefined; readonly inventoryItemId?: string | undefined },
	options?: ReadApiRequestOptions,
): Promise<SupplierSkuMapping[]> {
	const search = new URLSearchParams();
	if (query?.supplierId?.trim()) search.set("supplierId", query.supplierId.trim());
	if (query?.inventoryItemId?.trim()) search.set("inventoryItemId", query.inventoryItemId.trim());
	const suffix = buildOptionalQuerySuffix(search);
	const res = await fetch(`/api/supply/sku-mappings${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		skuMappingsListResponseSchema,
		"managerialPnlApi",
		"сопоставлений артикулов поставщиков",
		(status) =>
			buildSupplyReadErrorMessage(
				status,
				"сопоставления артикулов",
				"сопоставлений артикулов",
				"Сопоставления артикулов не найдены.",
			),
	);
	return parsed.data;
}

export async function upsertSupplySkuMappingApi(
	payload: UpsertSupplierSkuMappingPayload,
	options?: SupplyMutationOptions,
): Promise<SupplierSkuMapping> {
	const res = await fetch("/api/supply/sku-mappings", {
		method: "PUT",
		headers: buildSupplyMutationHeaders(options),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		singleSkuMappingResponseSchema,
		"managerialPnlApi",
		"сохранения сопоставления артикула",
		(status) =>
			buildSupplyReadErrorMessage(
				status,
				"сопоставление артикула",
				"сопоставления артикула",
				"Поставщик или материал не найдены.",
			),
	);
	return parsed.data;
}
