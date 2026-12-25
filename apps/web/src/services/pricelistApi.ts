/**
 * pricelistApi.ts — Typed HTTP client for pricelist categories and service material tech cards (BOM).
 *
 * Canonical routes:
 * - GET /api/pricelist/:serviceId/bom
 * - GET /api/pricelist/categories
 *
 * Invariants:
 * - Auth strictly uses `denteClinicalReadHeaders` (`staffToken || clinicToken`).
 * - Forbidden `x-dente-admin-secret` header is always stripped.
 * - Inline template literals inside `fetch(...)` keep route-caller topology accurate.
 * - Clean clinical Russian errors with zero raw HTTP/SQL/UUID leaks.
 */

import { z } from "zod";
import { generateUuidV7 } from "@dental/shared";
import {
	HttpResponseError,
	extractCleanServerErrorMessage,
	isPlainRecord,
	parseContentDispositionFilename,
	readApiErrorPayload,
	unwrapApiEnvelope,
} from "../lib/apiResponseHandler";
import {
	denteAdminSecretHeaderName,
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../lib/denteRequestHeaders";
import {
	bigintKopecksJsonSchema,
	buildCleanReadHeaders,
	buildCleanReadHttpError,
	buildOptionalQuerySuffix,
	buildStandardReadErrorMessage,
	type ReadApiRequestOptions,
} from "./emrApi";
import { clientLogger } from "./logging/clientLogger";

export const serviceBomItemSchema = z
	.object({
		id: z.string().optional(),
		inventoryItemId: z.string(),
		materialName: z.string().optional(),
		quantity: z.number(),
		unit: z.string().optional(),
		isMdlpRequired: z.boolean().optional(),
		notes: z.string().nullable().optional(),
		costRub: z.number().optional(),
	})
	.passthrough();

export const serviceBomDetailsSchema = z
	.object({
		serviceId: z.string(),
		techCardId: z.string().optional(),
		title: z.string(),
		status: z.string(),
		description: z.string().nullable().optional(),
		items: z.array(serviceBomItemSchema),
		totalMaterialsCostRub: z.number(),
	})
	.passthrough();

export const serviceBomResponseSchema = z
	.object({
		success: z.literal(true),
		bom: serviceBomDetailsSchema,
	})
	.passthrough();

export const pricelistCategorySchema = z
	.object({
		id: z.string(),
		label: z.string(),
		shortLabel: z.string(),
		statutoryCodePrefix: z.string(),
		specialty: z.string(),
		description: z.string(),
	})
	.passthrough();

export const pricelistCategoriesResponseSchema = z
	.object({
		success: z.literal(true),
		categories: z.array(pricelistCategorySchema),
	})
	.passthrough();

export type ServiceBomItem = z.infer<typeof serviceBomItemSchema>;
export type ServiceBomDetails = z.infer<typeof serviceBomDetailsSchema>;
export type PricelistCategory = z.infer<typeof pricelistCategorySchema>;

export interface PricelistRequestOptions {
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly signal?: AbortSignal | undefined;
}

function stripForbiddenAdminSecret(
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

function defaultServiceBomError(status: number): string {
	switch (status) {
		case 400:
			return "Проверьте выбранную услугу перед загрузкой техкарты материалов.";
		case 401:
			return "Требуется вход в систему для просмотра техкарты материалов.";
		case 403:
			return "Недостаточно прав для просмотра техкарты материалов.";
		case 404:
			return "Услуга не найдена в прейскуранте клиники.";
		case 409:
			return "Конфликт данных при чтении техкарты материалов. Обновите прейскурант.";
		case 422:
			return "Сервер отклонил запрос техкарты материалов. Проверьте услугу.";
		case 429:
			return "Слишком много запросов. Подождите немного и повторите попытку.";
		default:
			if (status >= 500) {
				return "Не удалось загрузить техкарту материалов из-за сбоя сервера. Повторите попытку позже.";
			}
			return "Не удалось загрузить техкарту материалов. Повторите попытку.";
	}
}

function defaultCategoriesError(status: number): string {
	switch (status) {
		case 400:
			return "Не удалось загрузить категории услуг: проверьте параметры запроса.";
		case 401:
			return "Требуется вход в систему для просмотра категорий услуг.";
		case 403:
			return "Недостаточно прав для просмотра категорий услуг.";
		case 404:
			return "Справочник категорий услуг не найден.";
		case 409:
			return "Конфликт данных при чтении категорий услуг. Обновите страницу.";
		case 422:
			return "Сервер отклонил запрос категорий услуг. Повторите попытку.";
		case 429:
			return "Слишком много запросов. Подождите немного и повторите попытку.";
		default:
			if (status >= 500) {
				return "Не удалось загрузить категории услуг из-за сбоя сервера. Повторите попытку позже.";
			}
			return "Не удалось загрузить категории услуг. Повторите попытку.";
	}
}

async function buildCleanPricelistError(
	res: Response,
	fallbackFactory: (status: number) => string,
): Promise<HttpResponseError> {
	const payload = await readApiErrorPayload(res);
	const fallback = fallbackFactory(res.status);
	return new HttpResponseError(
		extractCleanServerErrorMessage(payload, fallback),
		res.status,
	);
}

export async function fetchServiceBomApi(
	serviceId: string,
	options?: PricelistRequestOptions,
): Promise<ServiceBomDetails> {
	const res = await fetch(
		`/api/pricelist/${encodeURIComponent(serviceId)}/bom`,
		{
			method: "GET",
			headers: denteClinicalReadHeaders({
				Accept: "application/json",
				...stripForbiddenAdminSecret(options?.headers),
			}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);

	if (!res.ok) {
		throw await buildCleanPricelistError(res, defaultServiceBomError);
	}

	let raw: unknown;
	try {
		raw = await res.json();
	} catch (err: unknown) {
		clientLogger.warn(
			"[pricelistApi] Сервер вернул некорректный JSON для техкарты материалов",
			err,
			{ module: "Network" },
		);
		throw new HttpResponseError(
			"Не удалось прочитать техкарту материалов: некорректный ответ сервера.",
			res.status,
		);
	}

	const parsed = serviceBomResponseSchema.safeParse(raw);
	if (!parsed.success) {
		clientLogger.warn(
			"[pricelistApi] Ответ техкарты материалов не прошёл проверку структуры",
			{ status: res.status },
			{ module: "Network" },
		);
		throw new HttpResponseError(
			"Не удалось прочитать техкарту материалов: неожиданный формат ответа сервера.",
			res.status,
		);
	}

	return parsed.data.bom;
}

export async function fetchPricelistCategoriesApi(
	options?: PricelistRequestOptions,
): Promise<PricelistCategory[]> {
	const res = await fetch("/api/pricelist/categories", {
		method: "GET",
		headers: denteClinicalReadHeaders({
			Accept: "application/json",
			...stripForbiddenAdminSecret(options?.headers),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});

	if (!res.ok) {
		throw await buildCleanPricelistError(res, defaultCategoriesError);
	}

	let raw: unknown;
	try {
		raw = await res.json();
	} catch (err: unknown) {
		clientLogger.warn(
			"[pricelistApi] Сервер вернул некорректный JSON для категорий услуг",
			err,
			{ module: "Network" },
		);
		throw new HttpResponseError(
			"Не удалось прочитать категории услуг: некорректный ответ сервера.",
			res.status,
		);
	}

	const parsed = pricelistCategoriesResponseSchema.safeParse(raw);
	if (!parsed.success) {
		clientLogger.warn(
			"[pricelistApi] Ответ категорий услуг не прошёл проверку структуры",
			{ status: res.status },
			{ module: "Network" },
		);
		throw new HttpResponseError(
			"Не удалось прочитать категории услуг: неожиданный формат ответа сервера.",
			res.status,
		);
	}

	return parsed.data.categories;
}

export interface PricelistExportQuery {
	readonly format?: "csv" | "json" | undefined;
	readonly category?: string | undefined;
	readonly activeOnly?: boolean | undefined;
}

export const pricelistExportItemSchema = z
	.object({
		priceKopecks: bigintKopecksJsonSchema.optional(),
	})
	.passthrough();

export const pricelistExportJsonResponseSchema = z
	.object({
		success: z.literal(true),
		organizationId: z.string(),
		totalCount: z.number().int().nonnegative(),
		exportedAt: z.string(),
		items: z.array(pricelistExportItemSchema),
	})
	.passthrough();

export type PricelistExportJsonResponse = z.infer<
	typeof pricelistExportJsonResponseSchema
>;

export type PricelistExportResult =
	| {
			readonly format: "csv";
			readonly contentType: string;
			readonly filename: string;
			readonly csvText: string;
	  }
	| {
			readonly format: "json";
			readonly contentType: string;
			readonly filename: string;
			readonly data: PricelistExportJsonResponse;
	  };

function fallbackPricelistExportError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"выгрузки прейскуранта",
		"Прейскурант для выгрузки не найден.",
	);
}

export async function exportPricelistApi(
	query?: PricelistExportQuery,
	options?: ReadApiRequestOptions,
): Promise<PricelistExportResult> {
	const format: "csv" | "json" = query?.format ?? "csv";
	const params = new URLSearchParams();
	if (query?.format) params.set("format", query.format);
	if (query?.category?.trim() && query.category.trim() !== "all") {
		params.set("category", query.category.trim());
	}
	if (query?.activeOnly !== undefined) {
		params.set("activeOnly", String(query.activeOnly));
	}
	const suffix = buildOptionalQuerySuffix(params);

	const res = await fetch(`/api/pricelist/export${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders({
			Accept: format === "json" ? "application/json" : "text/csv, application/json",
			...(options?.headers ?? {}),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});

	if (!res.ok) {
		throw await buildCleanReadHttpError(res, fallbackPricelistExportError);
	}

	const rawContentType = res.headers.get("content-type") ?? "";
	const contentType = rawContentType.toLowerCase();
	const defaultName = format === "json" ? "dente_pricelist.json" : "dente_pricelist.csv";
	const filename = parseContentDispositionFilename(
		res.headers.get("content-disposition"),
		defaultName,
	);

	if (format === "json") {
		if (!contentType.includes("application/json")) {
			throw new HttpResponseError(
				"Не удалось выгрузить прейскурант: сервер вернул неожиданный формат ответа.",
				res.status,
			);
		}
		let raw: unknown;
		try {
			raw = await res.json();
		} catch (err: unknown) {
			clientLogger.warn(
				"[pricelistApi] Сервер вернул некорректный JSON при выгрузке прейскуранта",
				err,
				{ module: "Network" },
			);
			throw new HttpResponseError(
				"Не удалось прочитать выгрузку прейскуранта: сервер вернул повреждённый ответ.",
				res.status,
			);
		}
		const parsed = pricelistExportJsonResponseSchema.safeParse(raw);
		if (!parsed.success) {
			clientLogger.warn(
				"[pricelistApi] Выгрузка прейскуранта не прошла проверку структуры",
				{ status: res.status },
				{ module: "Network" },
			);
			throw new HttpResponseError(
				"Не удалось прочитать выгрузку прейскуранта: неожиданный формат ответа сервера.",
				res.status,
			);
		}
		return {
			format: "json",
			contentType: rawContentType,
			filename,
			data: parsed.data,
		};
	}

	if (!contentType.includes("text/csv") && !contentType.includes("text/plain")) {
		throw new HttpResponseError(
			"Не удалось выгрузить прейскурант: сервер вернул неожиданный формат таблицы.",
			res.status,
		);
	}

	const csvText = await res.text();
	return {
		format: "csv",
		contentType: rawContentType,
		filename,
		csvText,
	};
}

export interface UpdateServiceBomItemInput {
	readonly inventoryItemId: string;
	readonly quantity: number;
	readonly unit?: string | undefined;
	readonly isMdlpRequired?: boolean | undefined;
	readonly notes?: string | null | undefined;
}

export interface UpdateServiceBomInput {
	readonly title?: string | undefined;
	readonly description?: string | null | undefined;
	readonly status?: "active" | "draft" | "archived" | undefined;
	readonly items: readonly UpdateServiceBomItemInput[];
}

export async function updateServiceBomApi(
	serviceId: string,
	payload: UpdateServiceBomInput,
	options?: PricelistRequestOptions & { readonly idempotencyKey?: string | undefined },
): Promise<ServiceBomDetails> {
	const trimmedId = serviceId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите услугу для сохранения техкарты материалов.", 400);
	}
	const extra = stripForbiddenAdminSecret(options?.headers);
	const headers = buildCleanReadHeaders(extra);
	headers["Content-Type"] = "application/json";
	if (options?.idempotencyKey?.trim()) {
		headers["Idempotency-Key"] = options.idempotencyKey.trim();
	}
	const res = await fetch(
		`/api/pricelist/${encodeURIComponent(trimmedId)}/bom`,
		{
			method: "PUT",
			headers,
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		throw await buildCleanPricelistError(res, defaultServiceBomError);
	}
	let raw: unknown;
	try {
		raw = await res.json();
	} catch (err: unknown) {
		clientLogger.warn(
			"[pricelistApi] Некорректный JSON при сохранении техкарты материалов",
			err,
			{ module: "Network" },
		);
		throw new HttpResponseError(
			"Не удалось сохранить техкарту материалов: повреждённый ответ сервера.",
			res.status,
		);
	}
	const parsed = serviceBomResponseSchema.safeParse(raw);
	if (!parsed.success) {
		throw new HttpResponseError(
			"Не удалось сохранить техкарту материалов: неожиданный формат ответа сервера.",
			res.status,
		);
	}
	return parsed.data.bom;
}

export const bulkPriceAdjustItemSchema = z
	.object({
		id: z.string(),
		priceKopecks: bigintKopecksJsonSchema.optional(),
		basePriceRub: z.number().finite().optional(),
	})
	.passthrough();

export const bulkPriceAdjustResponseSchema = z
	.object({
		success: z.literal(true),
		dryRun: z.boolean().optional(),
		updatedCount: z.number().int().nonnegative(),
		previewCount: z.number().int().nonnegative().optional(),
		items: z.array(bulkPriceAdjustItemSchema),
	})
	.passthrough();

export type BulkPriceAdjustResponse = z.infer<typeof bulkPriceAdjustResponseSchema>;

export interface BulkPriceAdjustRequest {
	readonly percentChange?: number | undefined;
	readonly fixedKopecksChange?: number | undefined;
	readonly roundMode: "none" | "round_10" | "round_50" | "round_100" | "round_500";
	readonly category?: string | undefined;
	readonly specialty?: string | undefined;
	readonly serviceIds?: readonly string[] | undefined;
	readonly dryRun?: boolean | undefined;
}

function defaultBulkAdjustError(status: number): string {
	switch (status) {
		case 400:
			return "Проверьте параметры индексации цен и повторите попытку.";
		case 401:
			return "Требуется вход в систему для изменения цен прейскуранта.";
		case 403:
			return "Недостаточно прав для массового изменения цен.";
		case 409:
			return "Цены изменились параллельно. Обновите прейскурант и повторите попытку.";
		case 422:
			return "Сервер отклонил параметры индексации. Проверьте процент и сдвиг.";
		case 429:
			return "Слишком много запросов. Подождите немного и повторите попытку.";
		default:
			if (status >= 500) {
				return "Не удалось выполнить индексацию цен из-за сбоя сервера. Повторите попытку позже.";
			}
			return "Не удалось выполнить индексацию цен. Повторите попытку.";
	}
}

export async function bulkAdjustPricelistApi(
	payload: BulkPriceAdjustRequest,
	options?: PricelistRequestOptions & { readonly idempotencyKey?: string | undefined },
): Promise<BulkPriceAdjustResponse> {
	const res = await fetch("/api/pricelist/bulk-adjust", {
		method: "POST",
		headers: {
			...denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				...stripForbiddenAdminSecret(options?.headers),
			}),
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		},
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});

	if (!res.ok) {
		throw await buildCleanPricelistError(res, defaultBulkAdjustError);
	}

	let raw: unknown;
	try {
		raw = await res.json();
	} catch (err: unknown) {
		clientLogger.warn(
			"[pricelistApi] Некорректный JSON при массовой индексации цен",
			err,
			{ module: "Network" },
		);
		throw new HttpResponseError(
			"Не удалось прочитать ответ индексации цен: повреждённый ответ сервера.",
			res.status,
		);
	}

	const parsed = bulkPriceAdjustResponseSchema.safeParse(raw);
	if (!parsed.success) {
		clientLogger.warn(
			"[pricelistApi] Ответ массовой индексации цен не прошёл проверку структуры",
			{ status: res.status },
			{ module: "Network" },
		);
		throw new HttpResponseError(
			"Не удалось применить индексацию цен: неожиданный формат ответа сервера.",
			res.status,
		);
	}

	return parsed.data;
}

/**
 * Канонический POST /api/pricelist/scan-and-import (SSOT для превью, коммита диффа и плоского импорта прайса).
 * При передаче FormData заголовок Content-Type не выставляется — boundary формирует браузер.
 */
export async function scanAndImportPricelistApi(
	payload: Record<string, unknown> | FormData,
	options?: PricelistRequestOptions & {
		readonly idempotencyKey?: string | undefined;
		readonly fallbackErrorMessage?: string | undefined;
	},
): Promise<Record<string, unknown>> {
	const isFormData = typeof FormData !== "undefined" && payload instanceof FormData;
	const rawExtra = stripForbiddenAdminSecret(options?.headers);
	const extra: Record<string, string> = {};
	for (const [key, val] of Object.entries(rawExtra)) {
		if (isFormData && key.toLowerCase() === "content-type") continue;
		extra[key] = val;
	}
	const baseHeaders: Record<string, string> = {
		Accept: "application/json",
		...(isFormData ? {} : { "Content-Type": "application/json" }),
		...extra,
	};
	const existingKey = Object.entries(extra).find(
		([key, val]) => key.toLowerCase() === "idempotency-key" && val.trim().length > 0,
	)?.[1];
	const resolvedKey = options?.idempotencyKey?.trim() || existingKey?.trim() || generateUuidV7();
	const res = await fetch("/api/pricelist/scan-and-import", {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			...baseHeaders,
			"Idempotency-Key": resolvedKey,
		}),
		body: isFormData ? payload : JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});

	if (!res.ok) {
		throw await buildCleanPricelistError(
			res,
			(status) =>
				buildStandardReadErrorMessage(
					status,
					options?.fallbackErrorMessage ?? "импорта прейскуранта",
					"Маршрут импорта прейскуранта не найден.",
				),
		);
	}

	let raw: unknown;
	try {
		raw = await res.json();
	} catch (err: unknown) {
		clientLogger.warn(
			"[pricelistApi] Некорректный JSON при сканировании/импорте прейскуранта",
			err,
			{ module: "Network" },
		);
		throw new HttpResponseError(
			`${options?.fallbackErrorMessage ?? "Ошибка сканирования прейскуранта"}: повреждённый ответ сервера.`,
			res.status,
		);
	}
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}
