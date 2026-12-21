/**
 * documentsApi.ts — Единый SSOT HTTP-клиент создания клинических документов (/api/documents).
 *
 * Инварианты (Мандаты 8be, 8bi, 8bo, H-57C):
 * - Авторизация строго через `denteClinicalMutationHeaders` (`staffToken || clinicToken`).
 * - RFC 9562 UUIDv7 `Idempotency-Key` на каждой мутации.
 * - Принудительное вырезание `x-dente-admin-secret`.
 * - Строгая проверка `res.ok`, `unwrapApiEnvelope` + Zod/type-guard валидация без слепых `as T`.
 */

import { z } from "zod";
import {
	generatedDocumentSchema,
	generateUuidV7,
	type CreateDocumentInput,
	type GeneratedDocument,
} from "@dental/shared";
import {
	buildCleanReadHeaders,
	buildStandardReadErrorMessage,
	readAndValidateJsonResponse,
	type ReadApiRequestOptions,
} from "./emrApi";
import type { JsonMutationResult } from "../components/documents/services/documentsApiClient";
import {
	HttpResponseError,
	isPlainRecord,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../lib/apiResponseHandler";
import {
	denteAdminSecretHeaderName,
	denteClinicalMutationHeaders,
} from "../lib/denteRequestHeaders";
import { clientLogger } from "./logging/clientLogger";

export const DOCUMENTS_ENDPOINT = "/api/documents";

export interface DocumentsRequestOptions {
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}

export interface CreateClinicDocumentPayload extends Record<string, unknown> {
	readonly patientId: string;
	readonly kind: string;
	readonly title?: string | undefined;
}

function stripForbiddenAdminSecret(
	headers: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
	if (!headers) return {};
	const clean: Record<string, string> = {};
	for (const [key, val] of Object.entries(headers)) {
		if (key.toLowerCase() === denteAdminSecretHeaderName) continue;
		clean[key] = val;
	}
	return clean;
}

function buildDocumentsMutationHeaders(
	extra?: Readonly<Record<string, string>> | undefined,
	idempotencyKey?: string | undefined,
): Record<string, string> {
	const cleaned = stripForbiddenAdminSecret(extra);
	return denteClinicalMutationHeaders({
		Accept: "application/json",
		"Content-Type": "application/json",
		...cleaned,
		"Idempotency-Key":
			idempotencyKey?.trim() ||
			cleaned["Idempotency-Key"]?.trim() ||
			generateUuidV7(),
	});
}

function toPlainRecord(value: unknown): Record<string, unknown> | null {
	if (!isPlainRecord(value)) return null;
	return Object.fromEntries(Object.entries(value));
}

async function safeReadJsonRecord(res: Response): Promise<Record<string, unknown> | null> {
	try {
		const text = await res.text();
		if (!text.trim()) return null;
		const parsed: unknown = JSON.parse(text);
		return toPlainRecord(parsed);
	} catch (err: unknown) {
		clientLogger.warn("[documentsApi] Failed to parse JSON response", err, {
			status: res.status,
		});
		return null;
	}
}

async function sendCreateDocumentRequest(
	payload: CreateDocumentInput | Record<string, unknown>,
	options?: DocumentsRequestOptions,
): Promise<Response> {
	return fetch(DOCUMENTS_ENDPOINT, {
		method: "POST",
		headers: buildDocumentsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

function extractGeneratedDocument(raw: unknown): GeneratedDocument | null {
	const direct = generatedDocumentSchema.safeParse(raw);
	if (direct.success) {
		return direct.data;
	}
	const unwrapped = unwrapApiEnvelope(raw);
	const unwrappedDirect = generatedDocumentSchema.safeParse(unwrapped);
	if (unwrappedDirect.success) {
		return unwrappedDirect.data;
	}
	if (isPlainRecord(unwrapped) && "document" in unwrapped) {
		const nested = generatedDocumentSchema.safeParse(unwrapped.document);
		if (nested.success) {
			return nested.data;
		}
	}
	if (isPlainRecord(raw) && "document" in raw) {
		const nested = generatedDocumentSchema.safeParse(raw.document);
		if (nested.success) {
			return nested.data;
		}
	}
	return null;
}

export async function createClinicDocument(
	payload: CreateDocumentInput | CreateClinicDocumentPayload | Record<string, unknown>,
	options?: DocumentsRequestOptions,
): Promise<GeneratedDocument> {
	const res = await sendCreateDocumentRequest(payload, options);
	if (!res.ok) {
		const message = await readApiErrorMessage(res, "Не удалось создать документ");
		throw new HttpResponseError(message, res.status);
	}

	let parsedJson: unknown;
	try {
		parsedJson = await res.json();
	} catch (err: unknown) {
		clientLogger.warn("[documentsApi] Invalid JSON in document create response", err, {
			status: res.status,
		});
		throw new HttpResponseError(
			"Не удалось создать документ: некорректный JSON-ответ сервера",
			res.status,
		);
	}

	const document = extractGeneratedDocument(parsedJson);
	if (!document) {
		throw new HttpResponseError(
			"Не удалось создать документ: ответ сервера не соответствует контракту",
			res.status,
		);
	}
	return document;
}

export async function createClinicDocumentResult(
	payload: CreateDocumentInput | Record<string, unknown>,
	options?: DocumentsRequestOptions,
): Promise<JsonMutationResult> {
	const res = await sendCreateDocumentRequest(payload, options);
	const raw = await safeReadJsonRecord(res);
	const unwrapped = raw ? toPlainRecord(unwrapApiEnvelope(raw)) ?? raw : null;
	if (!res.ok) {
		const msg =
			(typeof raw?.message === "string" && raw.message.trim()) ||
			(typeof unwrapped?.message === "string" && unwrapped.message.trim()) ||
			null;
		return {
			ok: false,
			status: res.status,
			data: unwrapped,
			raw,
			errorMessage: msg,
		};
	}
	return {
		ok: true,
		status: res.status,
		data: unwrapped,
		raw,
		errorMessage: null,
	};
}

export const documentTemplateVariableSchema = z
	.object({
		token: z.string(),
		domain: z.string(),
		name: z.string(),
		description: z.string(),
		exampleValue: z.string(),
		resolverPath: z.string(),
		createdAt: z.string().optional(),
		updatedAt: z.string().optional(),
	})
	.passthrough();

export const documentTemplateVariableDomainSchema = z
	.object({
		domain: z.string(),
		count: z.number().int().nonnegative(),
		variables: z.array(documentTemplateVariableSchema),
	})
	.passthrough();

export const documentTemplateVariablesResponseSchema = z
	.object({
		ok: z.literal(true),
		totalCount: z.number().int().nonnegative(),
		domains: z.array(documentTemplateVariableDomainSchema),
		variables: z.array(documentTemplateVariableSchema),
	})
	.passthrough();

export type DocumentTemplateVariable = z.infer<
	typeof documentTemplateVariableSchema
>;
export type DocumentTemplateVariableDomain = z.infer<
	typeof documentTemplateVariableDomainSchema
>;
export type DocumentTemplateVariablesResponse = z.infer<
	typeof documentTemplateVariablesResponseSchema
>;

function fallbackTemplateVariablesError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"справочника полей шаблонов документов",
		"Справочник полей для шаблонов документов не найден.",
	);
}

export async function fetchDocumentTemplateVariablesApi(
	options?: ReadApiRequestOptions,
): Promise<DocumentTemplateVariablesResponse> {
	const res = await fetch("/api/document-templates/variables", {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});

	return readAndValidateJsonResponse(
		res,
		documentTemplateVariablesResponseSchema,
		"documentsApi",
		"справочника полей шаблонов документов",
		fallbackTemplateVariablesError,
	);
}

export const documentTemplateDetailSchema = z
	.object({
		id: z.string(),
		name: z.string().optional(),
		systemAlias: z.string().nullable().optional(),
		categoryId: z.number().int().nullable().optional(),
		categoryName: z.string().optional(),
		externalTemplateId: z.number().int().nullable().optional(),
		stomxId: z.number().int().nullable().optional(),
	})
	.passthrough();

export const documentTemplateDetailResponseSchema = z
	.object({
		ok: z.literal(true),
		template: documentTemplateDetailSchema,
	})
	.passthrough();

export type DocumentTemplateDetail = z.infer<typeof documentTemplateDetailSchema>;

function fallbackDocumentTemplateByIdError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"шаблона документа",
		"Выбранный шаблон документа не найден в библиотеке клиники.",
	);
}

export async function fetchDocumentTemplateByIdApi(
	templateId: string,
	options?: ReadApiRequestOptions,
): Promise<DocumentTemplateDetail> {
	const trimmedTemplateId = templateId.trim();
	if (!trimmedTemplateId) {
		throw new HttpResponseError("Укажите идентификатор шаблона документа.", 400);
	}
	const res = await fetch(
		`/api/document-templates/${encodeURIComponent(trimmedTemplateId)}`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);

	const parsed = await readAndValidateJsonResponse(
		res,
		documentTemplateDetailResponseSchema,
		"documentsApi",
		"шаблона документа",
		fallbackDocumentTemplateByIdError,
	);
	return parsed.template;
}

const renderDocumentTemplateResponseSchema = z.record(z.string(), z.unknown());

export async function renderDocumentTemplateApi(
	templateId: string,
	payload: Record<string, unknown>,
	options?: DocumentsRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedTemplateId = templateId.trim();
	if (!trimmedTemplateId) {
		throw new HttpResponseError("Укажите идентификатор шаблона документа.", 400);
	}
	const res = await fetch(
		`/api/document-templates/${encodeURIComponent(trimmedTemplateId)}/render`,
		{
			method: "POST",
			headers: buildDocumentsMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		renderDocumentTemplateResponseSchema,
		"documentsApi",
		"формирования документа по шаблону",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"формирования документа по шаблону",
				"Выбранный шаблон документа не найден.",
			),
	);
}

const sendDocumentPepSmsResponseSchema = z
	.object({
		success: z.literal(true),
		smsSent: z.boolean(),
		cooldownSeconds: z.number().int().nonnegative(),
		expiresInSeconds: z.number().int().positive(),
		targetPhone: z.string(),
	})
	.passthrough();

const verifyDocumentPepSmsResponseSchema = z
	.object({
		verified: z.literal(true),
		verifiedAt: z.string(),
		otpId: z.string(),
	})
	.passthrough();

export async function sendDocumentPepSmsApi(
	payload: { readonly patientId: string; readonly phone: string; readonly documentId?: string | undefined },
	options?: DocumentsRequestOptions,
): Promise<z.infer<typeof sendDocumentPepSmsResponseSchema>> {
	const res = await fetch("/api/documents/pep-sms/send", {
		method: "POST",
		headers: buildDocumentsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		sendDocumentPepSmsResponseSchema,
		"documentsApi",
		"отправки СМС-кода подтверждения",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"отправки СМС-кода подтверждения",
				"Пациент или документ не найдены.",
			),
	);
}

export async function verifyDocumentPepSmsApi(
	payload: {
		readonly patientId: string;
		readonly code: string;
		readonly phone?: string | undefined;
		readonly documentId?: string | undefined;
	},
	options?: DocumentsRequestOptions,
): Promise<z.infer<typeof verifyDocumentPepSmsResponseSchema>> {
	const res = await fetch("/api/documents/pep-sms/verify", {
		method: "POST",
		headers: buildDocumentsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		verifyDocumentPepSmsResponseSchema,
		"documentsApi",
		"проверки СМС-кода подтверждения",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"проверки СМС-кода подтверждения",
				"Код подтверждения не найден или срок его действия истёк.",
			),
	);
}

const documentDetailResponseSchema = z
	.object({
		success: z.boolean().optional(),
		document: z.record(z.string(), z.unknown()),
	})
	.passthrough();

export async function fetchDocumentByIdApi(
	documentId: string,
	options?: ReadApiRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedId = documentId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор документа.", 400);
	}
	const res = await fetch(`/api/documents/${encodeURIComponent(trimmedId)}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		documentDetailResponseSchema,
		"documentsApi",
		"документа",
		(status) =>
			buildStandardReadErrorMessage(status, "документа", "Документ не найден."),
	);
	return parsed.document;
}

export async function downloadAttachmentBlobApi(
	attachmentId: string,
	options?: ReadApiRequestOptions,
): Promise<{ readonly blob: Blob; readonly contentType: string; readonly contentDisposition: string | null }> {
	const trimmedId = attachmentId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор вложения.", 400);
	}
	const res = await fetch(
		`/api/attachments/${encodeURIComponent(trimmedId)}/download`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось скачать файл вложения");
		throw new HttpResponseError(msg, res.status);
	}
	const blob = await res.blob();
	return {
		blob,
		contentType: res.headers.get("content-type") ?? "application/octet-stream",
		contentDisposition: res.headers.get("content-disposition"),
	};
}

const cisFiscalCodesListResponseSchema = z
	.object({
		items: z.array(z.record(z.string(), z.unknown())),
	})
	.passthrough();

const cisFiscalCodeUpsertResponseSchema = z
	.object({
		item: z.record(z.string(), z.unknown()),
	})
	.passthrough();

export async function fetchCisFiscalCodesApi(
	params?: { readonly countryCode?: string | undefined; readonly limit?: number | undefined },
	options?: ReadApiRequestOptions,
): Promise<Record<string, unknown>[]> {
	const search = new URLSearchParams();
	if (params?.countryCode?.trim()) search.set("countryCode", params.countryCode.trim());
	if (params?.limit !== undefined) search.set("limit", String(params.limit));
	const suffix = search.toString() ? `?${search.toString()}` : "";
	const res = await fetch(`/api/documents/cis-fiscal-codes${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		cisFiscalCodesListResponseSchema,
		"documentsApi",
		"фискальных кодов услуг",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"фискальных кодов услуг",
				"Фискальные коды услуг не найдены.",
			),
	);
	return parsed.items;
}

export async function upsertCisFiscalCodeApi(
	payload: {
		readonly serviceCatalogItemId: string;
		readonly countryCode: string;
		readonly fiscalCode: string;
		readonly packageCode?: string | null | undefined;
		readonly taxDeductionCode?: "1" | "2" | null | undefined;
		readonly metadataJson?: Record<string, unknown> | undefined;
	},
	options?: DocumentsRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/documents/cis-fiscal-codes", {
		method: "PUT",
		headers: buildDocumentsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		cisFiscalCodeUpsertResponseSchema,
		"documentsApi",
		"сохранения фискального кода услуги",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"сохранения фискального кода услуги",
				"Услуга для сохранения кода не найдена.",
			),
	);
	return parsed.item;
}
