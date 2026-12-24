/**
 * labOrdersApi.ts — Единый SSOT-транспорт нарядов зуботехнической лаборатории (H-57C).
 *
 * Консолидирует прямые fetch к:
 * - GET /api/lab/orders (список и фильтр по patientId)
 * - PATCH /api/lab/orders/:id/status (смена статуса, этапа и дат примерки)
 */

import { z } from "zod";
import { generateUuidV7 } from "@dental/shared";
import { HttpResponseError } from "../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../lib/denteRequestHeaders";
import {
	bigintKopecksJsonSchema,
	buildCleanReadHeaders,
	buildClinicalMutationHeaders,
	buildStandardReadErrorMessage,
	readAndValidateJsonResponse,
	type ReadApiRequestOptions,
} from "./emrApi";

export interface LabOrdersRequestOptions {
	readonly headers?: HeadersInit | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly apiUrlPrefix?: string | undefined;
	readonly fetchImpl?: typeof fetch | undefined;
}

function headersInitToRecord(headers: HeadersInit | undefined): Record<string, string> {
	const result: Record<string, string> = {};
	if (!headers) return result;
	if (typeof Headers !== "undefined" && headers instanceof Headers) {
		headers.forEach((value, key) => {
			if (key.toLowerCase() !== "x-dente-admin-secret") {
				result[key] = value;
			}
		});
		return result;
	}
	if (Array.isArray(headers)) {
		for (const [key, value] of headers) {
			if (key.toLowerCase() !== "x-dente-admin-secret") {
				result[key] = value;
			}
		}
		return result;
	}
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() === "x-dente-admin-secret") continue;
		if (typeof value === "string") {
			result[key] = value;
		}
	}
	return result;
}

function buildLabUrl(path: string, apiUrlPrefix?: string | undefined): string {
	const prefix = apiUrlPrefix?.trim() ?? "";
	if (!prefix) return path;
	return `${prefix.replace(/\/+$/, "")}${path}`;
}

export async function fetchLabOrdersRequest(
	params?: { readonly patientId?: string | undefined },
	options?: LabOrdersRequestOptions,
): Promise<Response> {
	const fetchFn = options?.fetchImpl ?? globalThis.fetch;
	const patientId = params?.patientId?.trim();
	const query = patientId ? `?patientId=${encodeURIComponent(patientId)}` : "";
	const headers = options?.headers
		? denteClinicalReadHeaders(headersInitToRecord(options.headers))
		: denteClinicalReadHeaders();

	return fetchFn(buildLabUrl(`/api/lab/orders${query}`, options?.apiUrlPrefix), {
		method: "GET",
		headers,
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

export async function patchLabOrderStatusRequest(
	orderId: string,
	payload: Record<string, unknown>,
	options?: LabOrdersRequestOptions,
): Promise<Response> {
	const fetchFn = options?.fetchImpl ?? globalThis.fetch;
	const cleaned = headersInitToRecord(options?.headers);
	const resolvedKey =
		options?.idempotencyKey?.trim() ||
		cleaned["Idempotency-Key"]?.trim() ||
		generateUuidV7();
	const headers = denteClinicalMutationHeaders({
		"Content-Type": "application/json",
		...cleaned,
		"Idempotency-Key": resolvedKey,
	});

	return fetchFn(
		buildLabUrl(`/api/lab/orders/${encodeURIComponent(orderId)}/status`, options?.apiUrlPrefix),
		{
			method: "PATCH",
			headers,
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
}

// ─── Lab order items, events, scans, pipeline stage & warranty passport SSOT ─

export const labOrderItemSchema = z
	.object({
		id: z.string(),
		organizationId: z.string(),
		labOrderId: z.string(),
		toothFdi: z.number().int(),
		restorationType: z.string(),
		material: z.string(),
		shadeSystem: z.string(),
		shadeFinal: z.string(),
		shadeStump: z.string().nullable(),
		shadeGingiva: z.string().nullable(),
		translucencyLevel: z.string().nullable(),
		cementGapMicrons: z.number().int().nullable(),
		extraMarginGapMicrons: z.number().int().nullable(),
		minimalThicknessMm: z.string().nullable(),
		implantSystem: z.string().nullable(),
		implantPlatformDiameterMm: z.string().nullable(),
		tiBaseHeightMm: z.string().nullable(),
		priceKopecks: bigintKopecksJsonSchema,
		createdAt: z.string(),
		updatedAt: z.string(),
	})
	.passthrough();

export const labOrderItemsResponseSchema = z
	.object({
		items: z.array(labOrderItemSchema),
	})
	.passthrough();

export const labOrderEventSchema = z
	.object({
		id: z.string(),
		organizationId: z.string(),
		labOrderId: z.string(),
		milestone: z.string(),
		actorType: z.string(),
		actorId: z.string().nullable(),
		actorName: z.string(),
		notes: z.string().nullable(),
		barcodeScanned: z.string().nullable(),
		photoUrls: z.unknown(),
		cadPreviewGlbUrl: z.string().nullable(),
		createdAt: z.string(),
	})
	.passthrough();

export const labOrderEventsResponseSchema = z
	.object({
		events: z.array(labOrderEventSchema),
	})
	.passthrough();

export const labScanDownloadUrlResponseSchema = z
	.object({
		success: z.literal(true),
		isDirectS3: z.boolean(),
		downloadUrl: z.string().min(1),
		storageKey: z.string().min(1),
		expiresAt: z.string(),
		expiresInSeconds: z.number().int().positive(),
		provider: z.enum(["s3_direct", "direct_storage_fallback", "mock_fallback"]),
	})
	.passthrough();

export type LabOrderItem = z.infer<typeof labOrderItemSchema>;
export type LabOrderEvent = z.infer<typeof labOrderEventSchema>;
export type LabScanDownloadUrlResponse = z.infer<
	typeof labScanDownloadUrlResponseSchema
>;

export interface LabScanDownloadUrlParams {
	readonly storageKey: string;
	readonly expiresInSeconds?: number | undefined;
}

function fallbackLabItemsError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"позиций наряда лаборатории",
		"Наряд зуботехнической лаборатории не найден.",
	);
}

function fallbackLabEventsError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"истории этапов наряда лаборатории",
		"Наряд зуботехнической лаборатории не найден.",
	);
}

function fallbackLabScanDownloadError(status: number): string {
	if (status === 403) {
		return "Доступ к файлу скана другого наряда или клиники запрещён.";
	}
	return buildStandardReadErrorMessage(
		status,
		"ссылки на скачивание скана",
		"Заказ-наряд лаборатории или файл скана не найден.",
	);
}

export async function fetchLabOrderItemsApi(
	orderId: string,
	options?: ReadApiRequestOptions,
): Promise<LabOrderItem[]> {
	const res = await fetch(
		`/api/lab/orders/${encodeURIComponent(orderId)}/items`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);

	const parsed = await readAndValidateJsonResponse(
		res,
		labOrderItemsResponseSchema,
		"labOrdersApi",
		"позиций наряда лаборатории",
		fallbackLabItemsError,
	);
	return parsed.items;
}

export async function fetchLabOrderEventsApi(
	orderId: string,
	options?: ReadApiRequestOptions,
): Promise<LabOrderEvent[]> {
	const res = await fetch(
		`/api/lab/orders/${encodeURIComponent(orderId)}/events`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);

	const parsed = await readAndValidateJsonResponse(
		res,
		labOrderEventsResponseSchema,
		"labOrdersApi",
		"истории этапов наряда лаборатории",
		fallbackLabEventsError,
	);
	return parsed.events;
}

export async function fetchLabScanDownloadUrlApi(
	orderId: string,
	params: LabScanDownloadUrlParams,
	options?: ReadApiRequestOptions,
): Promise<LabScanDownloadUrlResponse> {
	const storageKey = params.storageKey.trim();
	if (storageKey.length === 0) {
		throw new HttpResponseError(
			"Укажите ключ файла скана перед получением ссылки на скачивание.",
			400,
		);
	}
	const search = new URLSearchParams();
	search.set("storageKey", storageKey);
	if (params.expiresInSeconds !== undefined) {
		if (
			!Number.isInteger(params.expiresInSeconds) ||
			params.expiresInSeconds <= 0
		) {
			throw new HttpResponseError(
				"Срок действия ссылки на скан должен быть положительным целым числом секунд.",
				400,
			);
		}
		search.set("expiresInSeconds", String(params.expiresInSeconds));
	}

	const res = await fetch(
		`/api/lab/orders/${encodeURIComponent(orderId)}/scans/download-url?${search.toString()}`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);

	return readAndValidateJsonResponse(
		res,
		labScanDownloadUrlResponseSchema,
		"labOrdersApi",
		"ссылки на скачивание скана",
		fallbackLabScanDownloadError,
	);
}

export interface LabMutationOptions {
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}

export interface CreateLabOrderItemPayload {
	readonly toothFdi: number;
	readonly restorationType?: string | undefined;
	readonly material?: string | undefined;
	readonly shadeSystem?: "VITA_CLASSICAL" | "VITA_3D_MASTER" | "BLEACH" | undefined;
	readonly shadeFinal?: string | undefined;
	readonly shadeStump?: string | null | undefined;
	readonly shadeGingiva?: string | null | undefined;
	readonly translucencyLevel?: "HT" | "ST" | "UT" | "MO" | "LT" | undefined;
	readonly cementGapMicrons?: number | undefined;
	readonly extraMarginGapMicrons?: number | undefined;
	readonly minimalThicknessMm?: number | string | undefined;
	readonly implantSystem?: string | null | undefined;
	readonly implantPlatformDiameterMm?: number | string | null | undefined;
	readonly tiBaseHeightMm?: number | string | null | undefined;
	readonly priceKopecks?: number | string | undefined;
	readonly labCostKopecks?: number | string | undefined;
}

export type UpdateLabOrderItemPayload = Partial<CreateLabOrderItemPayload>;

export interface CreateLabOrderEventPayload {
	readonly milestone?: string | undefined;
	readonly actorType?: "clinic_doctor" | "dental_technician" | "courier" | "administrator" | undefined;
	readonly actorId?: string | null | undefined;
	readonly actorName?: string | undefined;
	readonly notes?: string | null | undefined;
	readonly barcodeScanned?: string | null | undefined;
	readonly photoUrls?: readonly string[] | undefined;
	readonly cadPreviewGlbUrl?: string | null | undefined;
}

export interface UpdateLabPipelineStagePayload {
	readonly stage: string;
	readonly notes?: string | null | undefined;
	readonly scheduledDate?: string | null | undefined;
}

const labItemMutationResponseSchema = z
	.object({
		success: z.literal(true),
		item: labOrderItemSchema,
	})
	.passthrough();

const labItemDeleteResponseSchema = z
	.object({
		success: z.literal(true),
		deletedId: z.string(),
	})
	.passthrough();

const labEventMutationResponseSchema = z
	.object({
		success: z.literal(true),
		event: labOrderEventSchema,
	})
	.passthrough();

const labWarrantyPassportIssueResponseSchema = z
	.object({
		success: z.literal(true),
		hasCertificate: z.boolean(),
		certificateNumber: z.string(),
		certificateId: z.string().nullable(),
		passport: z.record(z.string(), z.unknown()),
		integritySha256: z.string(),
	})
	.passthrough();

const labPipelineStageUpdateResponseSchema = z
	.object({
		success: z.literal(true),
		stage: z.string(),
		stageDefinition: z.record(z.string(), z.unknown()),
		order: z.record(z.string(), z.unknown()),
	})
	.passthrough();

export type LabWarrantyPassportIssueResponse = z.infer<
	typeof labWarrantyPassportIssueResponseSchema
>;
export type LabPipelineStageUpdateResponse = z.infer<
	typeof labPipelineStageUpdateResponseSchema
>;

function fallbackLabMutationError(actionLabel: string): (status: number) => string {
	return (status: number) =>
		buildStandardReadErrorMessage(
			status,
			actionLabel,
			"Наряд зуботехнической лаборатории или позиция не найдены.",
		);
}

export async function createLabOrderItemApi(
	orderId: string,
	payload: CreateLabOrderItemPayload,
	options?: LabMutationOptions,
): Promise<LabOrderItem> {
	const trimmedOrderId = orderId.trim();
	if (!trimmedOrderId) {
		throw new HttpResponseError("Укажите идентификатор наряда лаборатории.", 400);
	}
	const res = await fetch(
		`/api/lab/orders/${encodeURIComponent(trimmedOrderId)}/items`,
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const parsed = await readAndValidateJsonResponse(
		res,
		labItemMutationResponseSchema,
		"labOrdersApi",
		"добавления позиции наряда лаборатории",
		fallbackLabMutationError("добавления позиции наряда лаборатории"),
	);
	return parsed.item;
}

export async function updateLabOrderItemApi(
	orderId: string,
	itemId: string,
	payload: UpdateLabOrderItemPayload,
	options?: LabMutationOptions,
): Promise<LabOrderItem> {
	const trimmedOrderId = orderId.trim();
	const trimmedItemId = itemId.trim();
	if (!trimmedOrderId || !trimmedItemId) {
		throw new HttpResponseError("Укажите идентификаторы наряда и позиции лаборатории.", 400);
	}
	const res = await fetch(
		`/api/lab/orders/${encodeURIComponent(trimmedOrderId)}/items/${encodeURIComponent(trimmedItemId)}`,
		{
			method: "PUT",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const parsed = await readAndValidateJsonResponse(
		res,
		labItemMutationResponseSchema,
		"labOrdersApi",
		"обновления позиции наряда лаборатории",
		fallbackLabMutationError("обновления позиции наряда лаборатории"),
	);
	return parsed.item;
}

export async function deleteLabOrderItemApi(
	orderId: string,
	itemId: string,
	options?: LabMutationOptions,
): Promise<string> {
	const trimmedOrderId = orderId.trim();
	const trimmedItemId = itemId.trim();
	if (!trimmedOrderId || !trimmedItemId) {
		throw new HttpResponseError("Укажите идентификаторы наряда и позиции лаборатории.", 400);
	}
	const res = await fetch(
		`/api/lab/orders/${encodeURIComponent(trimmedOrderId)}/items/${encodeURIComponent(trimmedItemId)}`,
		{
			method: "DELETE",
			headers: buildClinicalMutationHeaders(
				options?.headers,
				options?.idempotencyKey,
				{ omitJsonContentType: true },
			),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const parsed = await readAndValidateJsonResponse(
		res,
		labItemDeleteResponseSchema,
		"labOrdersApi",
		"удаления позиции наряда лаборатории",
		fallbackLabMutationError("удаления позиции наряда лаборатории"),
	);
	return parsed.deletedId;
}

export async function createLabOrderEventApi(
	orderId: string,
	payload: CreateLabOrderEventPayload,
	options?: LabMutationOptions,
): Promise<LabOrderEvent> {
	const trimmedOrderId = orderId.trim();
	if (!trimmedOrderId) {
		throw new HttpResponseError("Укажите идентификатор наряда лаборатории.", 400);
	}
	const res = await fetch(
		`/api/lab/orders/${encodeURIComponent(trimmedOrderId)}/events`,
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const parsed = await readAndValidateJsonResponse(
		res,
		labEventMutationResponseSchema,
		"labOrdersApi",
		"фиксации этапа наряда лаборатории",
		fallbackLabMutationError("фиксации этапа наряда лаборатории"),
	);
	return parsed.event;
}

export async function issueLabWarrantyPassportApi(
	orderId: string,
	options?: LabMutationOptions,
): Promise<LabWarrantyPassportIssueResponse> {
	const trimmedOrderId = orderId.trim();
	if (!trimmedOrderId) {
		throw new HttpResponseError("Укажите идентификатор наряда лаборатории.", 400);
	}
	const res = await fetch(
		`/api/lab/orders/${encodeURIComponent(trimmedOrderId)}/warranty-passport`,
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify({}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		labWarrantyPassportIssueResponseSchema,
		"labOrdersApi",
		"оформления гарантийного паспорта изделия",
		fallbackLabMutationError("оформления гарантийного паспорта изделия"),
	);
}

export async function updateLabPipelineStageApi(
	orderId: string,
	payload: UpdateLabPipelineStagePayload,
	options?: LabMutationOptions,
): Promise<LabPipelineStageUpdateResponse> {
	const trimmedOrderId = orderId.trim();
	if (!trimmedOrderId) {
		throw new HttpResponseError("Укажите идентификатор наряда лаборатории.", 400);
	}
	const res = await fetch(
		`/api/lab/orders/${encodeURIComponent(trimmedOrderId)}/pipeline-stage`,
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		labPipelineStageUpdateResponseSchema,
		"labOrdersApi",
		"обновления этапа наряда лаборатории",
		fallbackLabMutationError("обновления этапа наряда лаборатории"),
	);
}
