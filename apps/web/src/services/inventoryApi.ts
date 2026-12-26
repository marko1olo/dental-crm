/**
 * inventoryApi.ts — Канонический HTTP-клиент складских партий FEFO, алертов,
 * рекомендаций к закупке, обновления номенклатуры и сторно (SSOT).
 */

import {
	generateUuidV7,
	reorderSuggestionsResponseSchema,
	type ReorderSuggestionsResponse,
} from "@dental/shared";
import { z } from "zod";
import { HttpResponseError, isPlainRecord, unwrapApiEnvelope } from "../lib/apiResponseHandler";
import { resolveApiUrl } from "../lib/resolveApiUrl";
import {
	buildClinicalMutationHeaders,
	buildClinicalReadHeaders,
	buildStandardReadErrorMessage,
	ensureClinicalResponseOk,
	readAndValidateJsonResponse,
	readClinicalJsonStrict,
	type ClinicalRequestOptions,
} from "./emrApi";

const numericOrStringSchema = z.union([z.number(), z.string()]).transform((v, ctx) => {
	if (typeof v === "string" && v.trim() === "") {
		ctx.addIssue({
			code: z.ZodIssueCode.custom,
			message: "Ожидалось числовое значение, получена пустая строка",
		});
		return z.NEVER;
	}
	const parsed = typeof v === "number" ? v : Number(v.trim());
	if (!Number.isFinite(parsed)) {
		ctx.addIssue({
			code: z.ZodIssueCode.custom,
			message: "Ожидалось конечное числовое значение",
		});
		return z.NEVER;
	}
	return parsed;
});

const stockBatchRowSchema = z
	.object({
		id: z.string(),
		inventoryItemId: z.string(),
		itemName: z.string().nullable().optional(),
		itemCategory: z.string().nullable().optional(),
		itemUnit: z.string().nullable().optional(),
		warehouseId: z.string().nullable().optional(),
		batchNumber: z.string(),
		expirationDate: z.string().nullable().optional(),
		manufactureDate: z.string().nullable().optional(),
		initialQty: numericOrStringSchema.optional(),
		remainingQty: numericOrStringSchema.optional(),
		purchasePricePerUnit: numericOrStringSchema.nullable().optional(),
		status: z.string().optional(),
		barcode: z.string().nullable().optional(),
	})
	.passthrough();

const stockBatchesArraySchema = z.array(stockBatchRowSchema);

export type InventoryStockBatchRow = z.output<typeof stockBatchRowSchema>;

const receiveBatchResponseSchema = z
	.object({
		success: z.boolean(),
		message: z.string().optional(),
		batch: stockBatchRowSchema.optional(),
	})
	.passthrough();

export type ReceiveInventoryBatchResponse = z.output<typeof receiveBatchResponseSchema>;

const inventoryAlertSummarySchema = z
	.object({
		totalItems: z.number().int().nonnegative(),
		totalValuationRub: z.number(),
		totalValuationKopecks: z.number().int(),
		lowStockCount: z.number().int().nonnegative(),
		outOfStockCount: z.number().int().nonnegative(),
		expiredCount: z.number().int().nonnegative(),
		expiringSoonCount: z.number().int().nonnegative(),
	})
	.passthrough();

const inventoryAlertsResponseSchema = z
	.object({
		summary: inventoryAlertSummarySchema,
		lowStockItems: z.array(z.record(z.unknown())).default([]),
		outOfStockItems: z.array(z.record(z.unknown())).default([]),
		expiredItems: z.array(z.record(z.unknown())).default([]),
		expiringSoonItems: z.array(z.record(z.unknown())).default([]),
	})
	.passthrough();

export type InventoryAlertsResponse = z.output<typeof inventoryAlertsResponseSchema>;

const inventoryStornoResponseSchema = z
	.object({
		success: z.boolean(),
		alreadyProcessed: z.boolean().optional(),
		stornoCount: z.number().int().nonnegative().default(0),
		message: z.string().optional(),
	})
	.passthrough();

export type InventoryStornoResponse = z.output<typeof inventoryStornoResponseSchema>;

export interface FetchInventoryBatchesParams {
	readonly itemId?: string | undefined;
	readonly status?: "active" | "depleted" | "expired" | "quarantine" | "all" | undefined;
	readonly warehouseId?: string | undefined;
	readonly limit?: number | undefined;
	readonly cursor?: string | undefined;
}

export async function fetchInventoryBatchesApi(
	params?: FetchInventoryBatchesParams,
	options?: ClinicalRequestOptions,
): Promise<InventoryStockBatchRow[]> {
	const search = new URLSearchParams();
	if (params?.itemId) search.set("itemId", params.itemId);
	if (params?.status) search.set("status", params.status);
	if (params?.warehouseId) search.set("warehouseId", params.warehouseId);
	if (params?.limit !== undefined) search.set("limit", String(params.limit));
	if (params?.cursor) search.set("cursor", params.cursor);
	const qs = search.toString();
	const res = await fetch(
		resolveApiUrl(qs ? `/api/inventory/batches?${qs}` : "/api/inventory/batches"),
		{
			method: "GET",
			headers: buildClinicalReadHeaders(options?.headers),
			...(options?.credentials ? { credentials: options.credentials } : {}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		stockBatchesArraySchema,
		"inventoryApi",
		"загрузки партий склада",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"загрузки партий склада",
				"Партии материалов не найдены.",
			),
	);
}

export async function fetchExpiringBatchesApi(
	daysAhead = 30,
	options?: ClinicalRequestOptions,
): Promise<InventoryStockBatchRow[]> {
	const safeDays = Math.max(0, Math.min(3650, Math.trunc(daysAhead)));
	const res = await fetch(
		resolveApiUrl(`/api/inventory/batches/expiring?daysAhead=${safeDays}`),
		{
			method: "GET",
			headers: buildClinicalReadHeaders(options?.headers),
			...(options?.credentials ? { credentials: options.credentials } : {}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		stockBatchesArraySchema,
		"inventoryApi",
		"загрузки партий с истекающим сроком годности",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"загрузки партий с истекающим сроком годности",
				"Истекающих партий не найдено.",
			),
	);
}

export interface ReceiveInventoryBatchInput {
	readonly inventoryItemId: string;
	readonly warehouseId?: string | null | undefined;
	readonly batchNumber?: string | undefined;
	readonly expirationDate?: string | undefined;
	readonly manufactureDate?: string | null | undefined;
	readonly quantity: number;
	readonly unit?: string | undefined;
	readonly unitsPerPack?: number | undefined;
	readonly purchasePricePerUnitKopecks?: number | undefined;
	readonly barcode?: string | null | undefined;
	readonly notes?: string | undefined;
}

export async function receiveInventoryBatchApi(
	input: ReceiveInventoryBatchInput,
	options?: ClinicalRequestOptions,
): Promise<ReceiveInventoryBatchResponse> {
	const idempotencyKey = options?.idempotencyKey?.trim() || generateUuidV7();
	const body: Record<string, unknown> = {
		inventoryItemId: input.inventoryItemId,
		quantity: input.quantity,
	};
	if (input.warehouseId !== undefined) body.warehouseId = input.warehouseId;
	if (input.batchNumber !== undefined && input.batchNumber.trim()) {
		body.batchNumber = input.batchNumber.trim();
	}
	if (input.expirationDate !== undefined && input.expirationDate.trim()) {
		body.expirationDate = input.expirationDate.trim();
	}
	if (input.manufactureDate !== undefined) body.manufactureDate = input.manufactureDate;
	if (input.unit !== undefined && input.unit.trim()) body.unit = input.unit.trim();
	if (input.unitsPerPack !== undefined) body.unitsPerPack = input.unitsPerPack;
	if (input.purchasePricePerUnitKopecks !== undefined) {
		body.purchasePricePerUnitKopecks = Math.max(0, Math.round(input.purchasePricePerUnitKopecks));
	}
	if (input.barcode !== undefined) body.barcode = input.barcode;
	if (input.notes !== undefined && input.notes.trim()) body.notes = input.notes.trim();

	const res = await fetch(resolveApiUrl("/api/inventory/receive-batch"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, idempotencyKey),
		...(options?.credentials ? { credentials: options.credentials } : {}),
		body: JSON.stringify(body),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		receiveBatchResponseSchema,
		"inventoryApi",
		"оприходования партии материала",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"оприходования партии материала",
				"Материал для прихода партии не найден.",
			),
	);
}

export async function fetchInventoryAlertsApi(
	options?: ClinicalRequestOptions,
): Promise<InventoryAlertsResponse> {
	const res = await fetch(resolveApiUrl("/api/inventory/alerts"), {
		method: "GET",
		headers: buildClinicalReadHeaders(options?.headers),
		...(options?.credentials ? { credentials: options.credentials } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		inventoryAlertsResponseSchema,
		"inventoryApi",
		"загрузки сводки по дефициту и срокам склада",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"загрузки сводки по дефициту и срокам склада",
				"Данные по остаткам склада не найдены.",
			),
	);
}

export async function fetchInventoryReorderSuggestionsApi(
	params?: { readonly onlyNeedingReorder?: boolean | undefined },
	options?: ClinicalRequestOptions,
): Promise<ReorderSuggestionsResponse> {
	const qs =
		params?.onlyNeedingReorder !== undefined
			? `?onlyNeedingReorder=${params.onlyNeedingReorder ? "true" : "false"}`
			: "";
	const res = await fetch(resolveApiUrl(`/api/inventory/reorder-suggestions${qs}`), {
		method: "GET",
		headers: buildClinicalReadHeaders(options?.headers),
		...(options?.credentials ? { credentials: options.credentials } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readClinicalJsonStrict(
		res,
		"Не удалось загрузить рекомендации к закупке.",
		"inventoryApi",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	const parsed = reorderSuggestionsResponseSchema.safeParse(unwrapped);
	if (!parsed.success) {
		throw new HttpResponseError(
			"Ответ сервера по рекомендациям к закупке не прошёл проверку структуры.",
			502,
		);
	}
	return parsed.data;
}

export interface PatchInventoryItemPayload {
	readonly name?: string | undefined;
	readonly criticalThreshold?: number | undefined;
	readonly purchasePriceKopecks?: number | undefined;
	readonly stockQuantity?: number | undefined;
	readonly packageMultiplier?: number | undefined;
	readonly unit?: string | null | undefined;
	readonly category?: string | null | undefined;
	readonly notes?: string | null | undefined;
	readonly sku?: string | null | undefined;
	readonly barcode?: string | null | undefined;
	readonly lotNumber?: string | null | undefined;
	readonly expirationDate?: string | null | undefined;
}

export async function patchInventoryItemApi(
	itemId: string,
	payload: PatchInventoryItemPayload,
	options?: ClinicalRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedId = itemId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Не указан идентификатор материала.", 400);
	}
	const idempotencyKey = options?.idempotencyKey?.trim() || generateUuidV7();
	const res = await fetch(
		resolveApiUrl(`/api/inventory/items/${encodeURIComponent(trimmedId)}`),
		{
			method: "PATCH",
			headers: buildClinicalMutationHeaders(options?.headers, idempotencyKey),
			...(options?.credentials ? { credentials: options.credentials } : {}),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await readClinicalJsonStrict(
		res,
		"Не удалось сохранить изменения карточки материала.",
		"inventoryApi",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	if (!isPlainRecord(unwrapped)) {
		throw new HttpResponseError("Сервер вернул неожиданный ответ при обновлении материала.", 502);
	}
	return unwrapped;
}

export interface StornoInventoryPayload {
	readonly visitId?: string | undefined;
	readonly service?: {
		readonly serviceId?: string | undefined;
		readonly serviceCode?: string | undefined;
		readonly code804n?: string | undefined;
		readonly title?: string | undefined;
		readonly toothCode?: string | undefined;
		readonly toothNumber?: number | string | undefined;
		readonly quantity?: number | undefined;
		readonly reason?: string | undefined;
	} | undefined;
	readonly items?: readonly {
		readonly inventoryItemId?: string | undefined;
		readonly name?: string | undefined;
		readonly quantity: number;
		readonly reason?: string | undefined;
	}[] | undefined;
	readonly reason?: string | undefined;
	readonly notes?: string | undefined;
}

export async function stornoInventoryApi(
	payload: StornoInventoryPayload,
	options?: ClinicalRequestOptions,
): Promise<InventoryStornoResponse> {
	const idempotencyKey = options?.idempotencyKey?.trim() || generateUuidV7();
	const res = await fetch(resolveApiUrl("/api/inventory/storno"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, idempotencyKey),
		...(options?.credentials ? { credentials: options.credentials } : {}),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		inventoryStornoResponseSchema,
		"inventoryApi",
		"отмены списания материалов",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"отмены списания материалов",
				"Записи списания для возврата не найдены.",
			),
	);
}

const treatmentConsumableLinkRowSchema = z
	.object({
		id: z.string(),
		catalogItemCode: z.string(),
		inventoryItemId: z.string(),
		quantity: numericOrStringSchema,
		note: z.string().nullable().optional(),
		itemName: z.string().nullable().optional(),
		itemCategory: z.string().nullable().optional(),
		unit: z.string().nullable().optional(),
		currentStock: numericOrStringSchema.nullable().optional(),
		unitCostKopecks: z.number().int().optional(),
	})
	.passthrough();

const treatmentConsumableLinksArraySchema = z.array(treatmentConsumableLinkRowSchema);

export type TreatmentConsumableLinkRow = z.output<typeof treatmentConsumableLinkRowSchema>;

const applyDeductionResponseSchema = z
	.object({
		success: z.boolean(),
		treatmentReferenceId: z.string().optional(),
		isOverdraft: z.boolean().default(false),
		alreadyProcessed: z.boolean().optional(),
		deductions: z.array(z.record(z.unknown())).default([]),
		warnings: z.array(z.record(z.unknown())).default([]),
	})
	.passthrough();

export type ApplyTreatmentConsumablesDeductionResponse = z.output<
	typeof applyDeductionResponseSchema
>;

export async function fetchTreatmentConsumableLinksApi(
	options?: ClinicalRequestOptions,
): Promise<TreatmentConsumableLinkRow[]> {
	const res = await fetch(resolveApiUrl("/api/treatment-consumables"), {
		method: "GET",
		headers: buildClinicalReadHeaders(options?.headers),
		...(options?.credentials ? { credentials: options.credentials } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		treatmentConsumableLinksArraySchema,
		"inventoryApi",
		"загрузки норм расхода по кодам услуг",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"загрузки норм расхода по кодам услуг",
				"Нормы расхода пока не настроены.",
			),
	);
}

export async function createTreatmentConsumableLinkApi(
	payload: {
		readonly catalogItemCode: string;
		readonly inventoryItemId: string;
		readonly quantity: number;
		readonly note?: string | undefined;
	},
	options?: ClinicalRequestOptions,
): Promise<TreatmentConsumableLinkRow> {
	const idempotencyKey = options?.idempotencyKey?.trim() || generateUuidV7();
	const res = await fetch(resolveApiUrl("/api/treatment-consumables"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, idempotencyKey),
		...(options?.credentials ? { credentials: options.credentials } : {}),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		treatmentConsumableLinkRowSchema,
		"inventoryApi",
		"сохранения нормы расхода по коду услуги",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"сохранения нормы расхода по коду услуги",
				"Материал на складе не найден.",
			),
	);
}

export async function deleteTreatmentConsumableLinkApi(
	id: string,
	options?: ClinicalRequestOptions,
): Promise<{ success: boolean; deletedId: string }> {
	const trimmedId = id.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Не указан идентификатор нормы расхода.", 400);
	}
	const idempotencyKey = options?.idempotencyKey?.trim() || generateUuidV7();
	const res = await fetch(
		resolveApiUrl(`/api/treatment-consumables/${encodeURIComponent(trimmedId)}`),
		{
			method: "DELETE",
			headers: buildClinicalMutationHeaders(options?.headers, idempotencyKey),
			...(options?.credentials ? { credentials: options.credentials } : {}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await readClinicalJsonStrict(
		res,
		"Не удалось удалить норму расхода.",
		"inventoryApi",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	const parsed = z
		.object({ success: z.boolean(), deletedId: z.string() })
		.safeParse(unwrapped);
	if (!parsed.success) {
		throw new HttpResponseError("Неожиданный ответ сервера при удалении нормы расхода.", 502);
	}
	return parsed.data;
}

export async function applyTreatmentConsumablesDeductionApi(
	payload: {
		readonly treatment_reference_id: string;
		readonly items?: readonly { readonly catalogItemCode: string; readonly count: number }[] | undefined;
		readonly catalog_item_codes?: readonly string[] | undefined;
		readonly visit_id?: string | undefined;
		readonly notes?: string | undefined;
	},
	options?: ClinicalRequestOptions,
): Promise<ApplyTreatmentConsumablesDeductionResponse> {
	const idempotencyKey = options?.idempotencyKey?.trim() || generateUuidV7();
	const res = await fetch(resolveApiUrl("/api/treatment-consumables/apply-deduction"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, idempotencyKey),
		...(options?.credentials ? { credentials: options.credentials } : {}),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		applyDeductionResponseSchema,
		"inventoryApi",
		"списания материалов по техкарте",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"списания материалов по техкарте",
				"Нормы расхода для указанных услуг не найдены.",
			),
	);
}

export interface QuickWriteoffCarpulesInput {
	readonly visitId?: string | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly count: number;
	readonly drugId?: string | undefined;
	readonly needleName?: string | undefined;
	readonly needlesCount?: number | undefined;
}

export async function quickWriteoffCarpulesApi(
	params: QuickWriteoffCarpulesInput,
	options?: ClinicalRequestOptions,
): Promise<void> {
	if (params.count <= 0) return;
	const idempotencyKey = options?.idempotencyKey?.trim() || generateUuidV7();
	const res = await fetch(resolveApiUrl("/api/inventory/quick-writeoff-carpules"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, idempotencyKey),
		body: JSON.stringify({
			visitId: params.visitId || null,
			patientId: params.patientId || null,
			carpulesCount: params.count,
			drugName: params.drugId || "Артикаин 1:200 000",
			...(params.needleName !== undefined ? { needleName: params.needleName } : {}),
			needlesCount: params.needlesCount ?? (params.count > 0 ? 1 : 0),
			notes: `Списание ${params.count} карп. (${params.drugId || "Артикаин"})`,
			idempotencyKey,
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	await ensureClinicalResponseOk(res, "Не удалось списать карпулы анестетика");
}
