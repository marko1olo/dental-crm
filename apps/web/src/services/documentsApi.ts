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
	safeReadJsonRecord,
	toPlainRecordOrNull,
	unwrapApiEnvelope,
} from "../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	stripForbiddenAdminSecret,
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
	const raw = await safeReadJsonRecord(res, "documentsApi");
	const unwrapped = raw ? toPlainRecordOrNull(unwrapApiEnvelope(raw)) ?? raw : null;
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

export const documentAuditFactsSummarySchema = z
	.object({
		documentId: z.string().optional(),
		kind: z.string().optional(),
		status: z.string().optional(),
		canExportFnsXml: z.boolean().optional(),
		taxXmlDownloadUrl: z.string().nullable().optional(),
		taxXmlSourceSnapshotSha256: z.string().nullable().optional(),
		taxXmlSnapshotSha256: z.string().nullable().optional(),
		taxXmlStatus: z.enum(["ready", "unavailable"]).optional(),
		taxXmlWarning: z.string().nullable().optional(),
		blockers: z.array(z.string()).optional(),
		warnings: z.array(z.string()).optional(),
	})
	.passthrough();

export type DocumentAuditFactsSummary = z.infer<
	typeof documentAuditFactsSummarySchema
>;

export async function fetchDocumentAuditFactsApi(
	documentId: string,
	options?: ReadApiRequestOptions,
): Promise<DocumentAuditFactsSummary> {
	const trimmedId = documentId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор документа.", 400);
	}
	const res = await fetch(
		`/api/documents/${encodeURIComponent(trimmedId)}/audit-facts`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		documentAuditFactsSummarySchema,
		"documentsApi",
		"сведений о документе",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"сведений о документе",
				"Сведения о документе не найдены.",
			),
	);
}

export function sanitizeDownloadFileName(raw: string, fallback: string): string {
	const cleaned = raw
		.replace(/[\r\n\0]/g, "")
		.split(/[/\\]/)
		.pop()
		?.trim();
	return cleaned && cleaned.length > 0 ? cleaned : fallback;
}

export function parseContentDispositionFileName(
	disposition: string | null | undefined,
	fallback: string,
): string {
	if (!disposition) return fallback;
	const extMatch = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(disposition);
	if (extMatch?.[1]) {
		const rawEncoded = extMatch[1].trim().replace(/^["']|["']$/g, "");
		try {
			return sanitizeDownloadFileName(decodeURIComponent(rawEncoded), fallback);
		} catch (err: unknown) {
			clientLogger.warn("[documentsApi] Invalid RFC 5987 filename encoding", err, {
				module: "documentsApi",
			});
		}
	}
	const quotedMatch = /filename\s*=\s*"([^"]+)"/.exec(disposition);
	if (quotedMatch?.[1]) {
		return sanitizeDownloadFileName(quotedMatch[1], fallback);
	}
	const plainMatch = /filename\s*=\s*([^;\s]+)/.exec(disposition);
	if (plainMatch?.[1]) {
		return sanitizeDownloadFileName(plainMatch[1], fallback);
	}
	return fallback;
}

export function isWindows1251EncodingError(
	status: number,
	message: string | null | undefined,
): boolean {
	if (status !== 409 || !message) return false;
	return /windows[-_ ]?1251|cp1251|не представим|не поддержива/i.test(message);
}

export function readHttpErrorStatus(error: unknown): number | null {
	if (error instanceof HttpResponseError) {
		return error.status;
	}
	if (
		typeof error === "object" &&
		error !== null &&
		"status" in error &&
		typeof error.status === "number" &&
		Number.isFinite(error.status)
	) {
		return error.status;
	}
	return null;
}

export function triggerBrowserBlobDownload(blob: Blob, fileName: string): void {
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	try {
		link.href = url;
		link.download = fileName;
		document.body.appendChild(link);
		link.click();
	} finally {
		link.remove();
		URL.revokeObjectURL(url);
	}
}

export type TaxXmlDownloadResult =
	| {
			readonly ok: true;
			readonly blob: Blob;
			readonly fileName: string;
	  }
	| {
			readonly ok: false;
			readonly status: number;
			readonly message: string;
			readonly isWindows1251Conflict: boolean;
	  };

export async function downloadIssuedDocumentTaxXmlApi(
	documentId: string,
	options?: ReadApiRequestOptions & {
		readonly encoding?: "windows-1251" | "utf-8" | undefined;
	},
): Promise<TaxXmlDownloadResult> {
	const trimmedId = documentId.trim();
	if (!trimmedId) {
		return {
			ok: false,
			status: 400,
			message: "Не указан идентификатор справки.",
			isWindows1251Conflict: false,
		};
	}
	const encoding = options?.encoding ?? "windows-1251";
	const res = await fetch(
		`/api/documents/${encodeURIComponent(trimmedId)}/tax-xml?encoding=${encodeURIComponent(encoding)}`,
		{
			method: "GET",
			cache: "no-store",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const fallbackMsg =
			res.status === 409
				? "XML-файл справки пока нельзя выгрузить. Проверьте статус выдачи и реквизиты."
				: "Не удалось выгрузить XML-файл справки.";
		const rawMsg = await readApiErrorMessage(res, fallbackMsg);
		const isWin1251 = encoding === "windows-1251" && isWindows1251EncodingError(res.status, rawMsg);
		const message = isWin1251
			? `${rawMsg} Выгрузите файл в кодировке UTF-8.`
			: rawMsg;
		return {
			ok: false,
			status: res.status,
			message,
			isWindows1251Conflict: isWin1251,
		};
	}
	const blob = await res.blob();
	const fileName = parseContentDispositionFileName(
		res.headers.get("Content-Disposition"),
		`dente-tax-${trimmedId}.xml`,
	);
	return { ok: true, blob, fileName };
}
