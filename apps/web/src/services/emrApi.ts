/**
 * emrApi.ts — Единый типизированный HTTP-транспорт электронной медицинской карты и дневников (W12A SSOT).
 *
 * Инварианты:
 * - Авторизация строго через `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` (`staffToken || clinicToken`).
 * - Каждая мутация (`POST` / `PUT` / `PATCH` / `DELETE`) несёт RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Строгая проверка `res.ok`, безопасный JSON-разбор и `HttpResponseError` без немых `.catch(() => null/[])`.
 */

import { z } from "zod";
import { generateUuidV7 } from "@dental/shared";
import { operatorReadableErrorDetail } from "../helpers/workflowErrors";
import {
	HttpResponseError,
	isPlainRecord,
	readApiErrorMessage,
	readApiErrorPayload,
	readJsonPayloadStrict,
	unwrapApiEnvelope,
} from "../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
	headersInitToRecord,
	stripForbiddenAdminSecret,
} from "../lib/denteRequestHeaders";
import { resolveApiUrl } from "../lib/resolveApiUrl";
import { clientLogger } from "./logging/clientLogger";

export interface ClinicalRequestOptions {
	readonly signal?: AbortSignal | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly headers?: HeadersInit | undefined;
	readonly credentials?: RequestCredentials | undefined;
}

export { headersInitToRecord };

export function buildClinicalReadHeaders(extra?: HeadersInit | undefined): Record<string, string> {
	return denteClinicalReadHeaders({
		Accept: "application/json",
		...stripForbiddenAdminSecret(extra),
	});
}

export function buildClinicalMutationHeaders(
	extra?: HeadersInit | undefined,
	idempotencyKey?: string | undefined,
	options?: { readonly omitJsonContentType?: boolean | undefined },
): Record<string, string> {
	const cleaned = stripForbiddenAdminSecret(extra);
	const merged: Record<string, string> = {
		Accept: "application/json",
		...(options?.omitJsonContentType ? {} : { "Content-Type": "application/json" }),
		...cleaned,
	};
	const resolvedKey =
		idempotencyKey?.trim() ||
		cleaned["Idempotency-Key"]?.trim() ||
		generateUuidV7();
	merged["Idempotency-Key"] = resolvedKey;
	return denteClinicalMutationHeaders(merged);
}

export async function readClinicalJsonStrict(
	res: Response,
	fallbackErrorMessage: string,
	logModule = "emrApi",
): Promise<unknown> {
	return readJsonPayloadStrict(res, fallbackErrorMessage, { logModule });
}

export async function ensureClinicalResponseOk(
	res: Response,
	fallbackErrorMessage: string,
): Promise<void> {
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, fallbackErrorMessage);
		throw new HttpResponseError(msg, res.status);
	}
}

export interface VisitDiaryLookupResult {
	id: string;
	isLocked?: boolean | undefined;
	requiresResign?: boolean | undefined;
	diaryHash?: string | null | undefined;
	lockedAt?: string | null | undefined;
}

export interface DiarySaveOutcome {
	id?: string | undefined;
	hash?: string | null | undefined;
	requiresResign?: boolean | undefined;
	cryptoSignatureAttached?: boolean | undefined;
}

const diarySaveOutcomeRecordSchema = z
	.object({
		id: z.string().optional(),
		hash: z.string().nullable().optional(),
		diaryHash: z.string().nullable().optional(),
		digitalSignatureHash: z.string().optional(),
		requiresResign: z.boolean().optional(),
		cryptoSignatureAttached: z.boolean().optional(),
		diary: z
			.object({
				id: z.string().optional(),
				isLocked: z.boolean().optional(),
				diaryHash: z.string().nullable().optional(),
				requiresResign: z.boolean().optional(),
			})
			.passthrough()
			.optional(),
	})
	.passthrough();

export function parseDiarySaveOutcome(raw: unknown): DiarySaveOutcome {
	const unwrapped = unwrapApiEnvelope(raw);
	const candidate = isPlainRecord(unwrapped) ? unwrapped : raw;
	const parsed = diarySaveOutcomeRecordSchema.safeParse(candidate);
	if (!parsed.success) {
		clientLogger.warn(
			"[emrApi] Неожиданный формат ответа сохранения дневника",
			{ issues: parsed.error.issues },
			{ module: "emrApi" },
		);
		return {};
	}
	const data = parsed.data;
	const nestedDiary = data.diary;
	const resolvedId =
		typeof data.id === "string" && data.id.trim().length > 0
			? data.id.trim()
			: nestedDiary && typeof nestedDiary.id === "string" && nestedDiary.id.trim().length > 0
				? nestedDiary.id.trim()
				: undefined;
	const resolvedHash =
		data.hash !== undefined
			? data.hash
			: data.diaryHash !== undefined
				? data.diaryHash
				: data.digitalSignatureHash !== undefined
					? data.digitalSignatureHash
					: nestedDiary?.diaryHash;
	const resolvedRequiresResign =
		typeof data.requiresResign === "boolean"
			? data.requiresResign
			: typeof nestedDiary?.requiresResign === "boolean"
				? nestedDiary.requiresResign
				: undefined;
	return {
		...(resolvedId !== undefined ? { id: resolvedId } : {}),
		...(resolvedHash !== undefined ? { hash: resolvedHash } : {}),
		...(resolvedRequiresResign !== undefined ? { requiresResign: resolvedRequiresResign } : {}),
		...(typeof data.cryptoSignatureAttached === "boolean"
			? { cryptoSignatureAttached: data.cryptoSignatureAttached }
			: {}),
	};
}

export async function fetchVisitDiaryByVisitIdApi(
	visitId: string,
	options?: ClinicalRequestOptions,
): Promise<VisitDiaryLookupResult | null> {
	const res = await fetch(resolveApiUrl(`/api/diaries/visit/${encodeURIComponent(visitId)}`), {
		method: "GET",
		headers: buildClinicalReadHeaders(options?.headers),
		credentials: options?.credentials ?? "same-origin",
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (res.status === 404) {
		return null;
	}
	const raw = await readClinicalJsonStrict(res, "Не удалось получить дневник приёма", "emrApi");
	const unwrapped = unwrapApiEnvelope(raw);
	const root = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	const diaryObj = root && isPlainRecord(root.diary) ? root.diary : root;
	if (diaryObj && typeof diaryObj.id === "string" && diaryObj.id.trim().length > 0) {
		const rawDiaryHash = diaryObj.diaryHash;
		const rawLockedAt = diaryObj.lockedAt;
		return {
			id: diaryObj.id,
			...(typeof diaryObj.isLocked === "boolean" ? { isLocked: diaryObj.isLocked } : {}),
			...(typeof diaryObj.requiresResign === "boolean"
				? { requiresResign: diaryObj.requiresResign }
				: {}),
			...(typeof rawDiaryHash === "string" || rawDiaryHash === null
				? { diaryHash: rawDiaryHash }
				: {}),
			...(typeof rawLockedAt === "string" || rawLockedAt === null
				? { lockedAt: rawLockedAt }
				: {}),
		};
	}
	return null;
}

export async function lockDiaryEntryApi(
	diaryId: string,
	payload: Record<string, unknown> = {},
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	const res = await fetch(resolveApiUrl(`/api/diaries/${encodeURIComponent(diaryId)}/lock`), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		credentials: options?.credentials ?? "same-origin",
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readClinicalJsonStrict(res, "Не удалось зафиксировать подпись дневника приёма", "emrApi");
}

export async function reviseDiaryEntryApi(
	diaryId: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	const res = await fetch(resolveApiUrl(`/api/diaries/${encodeURIComponent(diaryId)}/revise`), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		credentials: options?.credentials ?? "same-origin",
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readClinicalJsonStrict(res, "Ошибка сохранения ревизии дневника приёма («Исправленному верить»)", "emrApi");
}

export async function createDiaryEntryApi(
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	const res = await fetch(resolveApiUrl("/api/diaries"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		credentials: options?.credentials ?? "same-origin",
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readClinicalJsonStrict(res, "Ошибка сохранения дневника приёма в базу данных", "emrApi");
}

export async function patchPatientEmrRecordApi(
	patientId: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	const res = await fetch(resolveApiUrl(`/api/patients/${encodeURIComponent(patientId)}`), {
		method: "PATCH",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readClinicalJsonStrict(res, "Не удалось сохранить медицинскую карту", "emrApi");
}

const EXTRA_RAW_ERROR_TOKEN_RE =
	/(?<![\p{L}\p{N}_])(?:HTTP\s*\d{3}|SQLSTATE|SQL|UUID|ECONNREFUSED|InternalServerError|SELECT\s+\S|INSERT\s+INTO|UPDATE\s+\S+\s+SET|DELETE\s+FROM|DROP\s+TABLE|ALTER\s+TABLE)(?![\p{L}\p{N}_])|<\/?[a-z][^>]*>|<!doctype|\bat\s+\S+\s*\([^)]*:\d+:\d+\)|(?<![\p{L}\p{N}_])\d{2,3}-ФЗ(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_])\d{3}н(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_])\d{3}\/у(?![\p{L}\p{N}_])|ФФД\s*\d/iu;

export const bigintKopecksJsonSchema = z.union([
	z.number().int(),
	z.string().regex(/^-?\d+$/),
]);

export type BigintKopecksJson = z.infer<typeof bigintKopecksJsonSchema>;

export interface ReadApiRequestOptions {
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly signal?: AbortSignal | undefined;
}

export function buildCleanReadHeaders(
	extraHeaders: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
	const cleaned = stripForbiddenAdminSecret(extraHeaders);
	const headers = stripForbiddenAdminSecret(
		denteClinicalReadHeaders({
			Accept: "application/json",
			...cleaned,
		}),
	);
	const finalHeaders: Record<string, string> = {};
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() === "content-type") continue;
		finalHeaders[key] = value;
	}
	return finalHeaders;
}

export function buildStandardReadErrorMessage(
	status: number,
	entityGenitiveRu: string,
	notFoundMessage: string,
): string {
	switch (status) {
		case 400:
			return `Проверьте параметры перед загрузкой ${entityGenitiveRu}.`;
		case 401:
			return `Войдите в систему, чтобы открыть ${entityGenitiveRu}.`;
		case 403:
			return `Недостаточно прав, чтобы просмотреть ${entityGenitiveRu}.`;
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
				return `Не удалось загрузить ${entityGenitiveRu} из-за сбоя сервера. Повторите попытку позже.`;
			}
			return `Не удалось загрузить ${entityGenitiveRu}. Повторите попытку.`;
	}
}

const PRESERVABLE_ERROR_CODE_RE = /^[A-Za-z][A-Za-z0-9_]{2,63}$/;

export async function buildCleanReadHttpError(
	res: Response,
	fallbackErrorFactory: (status: number) => string,
): Promise<HttpResponseError> {
	const payload = await readApiErrorPayload(res);
	const fallback = fallbackErrorFactory(res.status);
	if (isPlainRecord(payload)) {
		const rawCode =
			typeof payload.error === "string" && PRESERVABLE_ERROR_CODE_RE.test(payload.error.trim())
				? payload.error.trim()
				: typeof payload.code === "string" && PRESERVABLE_ERROR_CODE_RE.test(payload.code.trim())
					? payload.code.trim()
					: undefined;
		const errorOpts = rawCode ? { code: rawCode } : undefined;
		const candidates: readonly unknown[] = [payload.message, payload.error];
		for (const candidate of candidates) {
			if (typeof candidate !== "string") continue;
			const trimmed = candidate.trim();
			if (!trimmed || EXTRA_RAW_ERROR_TOKEN_RE.test(trimmed)) continue;
			const safeDetail = operatorReadableErrorDetail(trimmed);
			if (safeDetail && !EXTRA_RAW_ERROR_TOKEN_RE.test(safeDetail)) {
				return new HttpResponseError(safeDetail, res.status, errorOpts);
			}
		}
		if (errorOpts) {
			return new HttpResponseError(fallback, res.status, errorOpts);
		}
	}
	return new HttpResponseError(fallback, res.status);
}

export async function readAndValidateJsonResponse<TOutput, TInput = TOutput>(
	res: Response,
	schema: z.ZodType<TOutput, z.ZodTypeDef, TInput>,
	logPrefix: string,
	entityGenitiveRu: string,
	fallbackErrorFactory: (status: number) => string,
): Promise<TOutput> {
	if (!res.ok) {
		throw await buildCleanReadHttpError(res, fallbackErrorFactory);
	}

	let raw: unknown;
	try {
		raw = await res.json();
	} catch (err: unknown) {
		clientLogger.warn(
			`[${logPrefix}] Сервер вернул некорректный JSON при загрузке ${entityGenitiveRu}`,
			err,
			{ module: "Network" },
		);
		throw new HttpResponseError(
			`Не удалось прочитать ${entityGenitiveRu}: сервер вернул повреждённый ответ.`,
			res.status,
		);
	}

	const parsed = schema.safeParse(raw);
	if (!parsed.success) {
		clientLogger.warn(
			`[${logPrefix}] Ответ при загрузке ${entityGenitiveRu} не прошёл проверку структуры`,
			{ status: res.status },
			{ module: "Network" },
		);
		throw new HttpResponseError(
			`Не удалось прочитать ${entityGenitiveRu}: неожиданный формат ответа сервера.`,
			res.status,
		);
	}

	return parsed.data;
}

export function buildOptionalQuerySuffix(params: URLSearchParams): string {
	const qs = params.toString();
	return qs.length > 0 ? `?${qs}` : "";
}

export const patientArchiveReasonSchema = z
	.object({
		id: z.string(),
		organizationId: z.string(),
		code: z.string(),
		name: z.string(),
		description: z.string().nullable(),
		legalBasis: z.string(),
		isBookingBlocked: z.boolean(),
		requiresDocumentation: z.boolean(),
		isDefault: z.boolean(),
		isActive: z.boolean(),
		createdAt: z.string(),
		updatedAt: z.string(),
	})
	.passthrough();

export const patientArchiveReasonsResponseSchema = z
	.object({
		success: z.literal(true),
		reasons: z.array(patientArchiveReasonSchema),
	})
	.passthrough();

export type PatientArchiveReason = z.infer<typeof patientArchiveReasonSchema>;

function fallbackArchiveReasonsError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"справочника причин архивации",
		"Справочник причин архивации не найден.",
	);
}

export async function fetchPatientArchiveReasonsApi(
	options?: ReadApiRequestOptions,
): Promise<PatientArchiveReason[]> {
	const res = await fetch("/api/patients/archive-reasons", {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});

	const parsed = await readAndValidateJsonResponse(
		res,
		patientArchiveReasonsResponseSchema,
		"emrApi",
		"справочника причин архивации",
		fallbackArchiveReasonsError,
	);
	return parsed.reasons;
}

export interface OutpatientVerifyQueueQuery {
	readonly status?: "draft" | "review" | "approved" | "rejected" | undefined;
	readonly doctorId?: string | undefined;
	readonly patientId?: string | undefined;
	readonly limit?: number | undefined;
	readonly cursor?: string | undefined;
}

export const outpatientVerifyQueueItemSchema = z
	.object({
		id: z.string(),
		visitId: z.string(),
		patientId: z.string(),
		patientFullName: z.string(),
		doctorId: z.string(),
		doctorFullName: z.string(),
		cmoUserId: z.string().nullable(),
		status: z.string(),
		rejectionReason: z.string().nullable(),
		submittedAt: z.string().nullable(),
		verifiedAt: z.string().nullable(),
		editableDeadline: z.string(),
		visitComplaint: z.string().nullable(),
		visitDiagnosis: z.string().nullable(),
		visitStatus: z.string(),
		isEditableDeadlineExpired: z.boolean(),
		doctorAccess: z.string(),
		canDoctorEdit: z.boolean(),
	})
	.passthrough();

export const outpatientVerifyQueueResponseSchema = z
	.object({
		count: z.number().int().nonnegative(),
		queue: z.array(outpatientVerifyQueueItemSchema),
		advisoryNotice: z.string(),
	})
	.passthrough();

export type OutpatientVerifyQueueItem = z.infer<typeof outpatientVerifyQueueItemSchema>;
export type OutpatientVerifyQueueResponse = z.infer<typeof outpatientVerifyQueueResponseSchema>;

function fallbackVerifyQueueError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"очереди проверки медкарт",
		"Записи очереди проверки медкарт не найдены.",
	);
}

export async function fetchOutpatientVerifyQueueApi(
	query?: OutpatientVerifyQueueQuery,
	options?: ReadApiRequestOptions,
): Promise<OutpatientVerifyQueueResponse> {
	const params = new URLSearchParams();
	if (query?.status) params.set("status", query.status);
	if (query?.doctorId?.trim()) params.set("doctorId", query.doctorId.trim());
	if (query?.patientId?.trim()) params.set("patientId", query.patientId.trim());
	if (query?.limit !== undefined) {
		if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > 200) {
			throw new HttpResponseError(
				"Размер выборки очереди проверки должен быть от 1 до 200 записей.",
				400,
			);
		}
		params.set("limit", String(query.limit));
	}
	if (query?.cursor?.trim()) params.set("cursor", query.cursor.trim());
	const suffix = buildOptionalQuerySuffix(params);

	const res = await fetch(`/api/outpatient/verify${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});

	return readAndValidateJsonResponse(
		res,
		outpatientVerifyQueueResponseSchema,
		"emrApi",
		"очереди проверки медкарт",
		fallbackVerifyQueueError,
	);
}

export const outpatientVisitLockStatusSchema = z
	.object({
		visitId: z.string(),
		hasVerificationRecord: z.boolean(),
		isLocked: z.boolean(),
		isDeadlineExpired: z.boolean().optional(),
		status: z.string(),
		editableDeadline: z.string().nullable(),
		canEdit: z.boolean(),
		rejectionReason: z.string().nullable().optional(),
	})
	.passthrough();

export type OutpatientVisitLockStatus = z.infer<typeof outpatientVisitLockStatusSchema>;

function fallbackVisitLockStatusError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"статуса редактирования приёма",
		"Статус редактирования для выбранного приёма не найден.",
	);
}

export async function fetchOutpatientVisitLockStatusApi(
	visitId: string,
	options?: ReadApiRequestOptions,
): Promise<OutpatientVisitLockStatus> {
	const trimmedVisitId = visitId.trim();
	if (!trimmedVisitId) {
		throw new HttpResponseError("Укажите идентификатор приёма.", 400);
	}
	const res = await fetch(
		`/api/outpatient/verify/visit/${encodeURIComponent(trimmedVisitId)}/lock-status`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);

	return readAndValidateJsonResponse(
		res,
		outpatientVisitLockStatusSchema,
		"emrApi",
		"статуса редактирования приёма",
		fallbackVisitLockStatusError,
	);
}

export const catalogToothEntrySchema = z
	.object({
		id: z.union([z.number().int(), z.string()]),
		code: z.string(),
		type: z.string(),
		isChild: z.boolean().optional(),
		order: z.number().int().optional(),
	})
	.passthrough();

export const catalogTeethResponseSchema = z
	.object({
		count: z.number().int().nonnegative(),
		teeth: z.array(catalogToothEntrySchema),
	})
	.passthrough();

export type CatalogToothEntry = z.infer<typeof catalogToothEntrySchema>;
export type CatalogTeethResponse = z.infer<typeof catalogTeethResponseSchema>;

function fallbackCatalogTeethError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"справочника зубов",
		"Справочник зубов не найден.",
	);
}

export async function fetchCatalogTeethApi(
	options?: ReadApiRequestOptions,
): Promise<CatalogTeethResponse> {
	const res = await fetch("/api/catalogs/teeth", {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});

	return readAndValidateJsonResponse(
		res,
		catalogTeethResponseSchema,
		"emrApi",
		"справочника зубов",
		fallbackCatalogTeethError,
	);
}

const toothDefectsTreeResponseSchema = z
	.object({
		totalCount: z.number().int().nonnegative(),
		tree: z.record(z.string(), z.unknown()),
	})
	.passthrough();

const mkbCategoriesTreeResponseSchema = z.record(z.string(), z.unknown());

const outpatientVerifyUpdateResponseSchema = z
	.object({
		success: z.literal(true),
		verification: z.record(z.string(), z.unknown()),
	})
	.passthrough();

export async function fetchToothDefectsTreeApi(
	options?: ReadApiRequestOptions,
): Promise<z.infer<typeof toothDefectsTreeResponseSchema>> {
	const res = await fetch("/api/catalogs/tooth-defects/tree", {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		toothDefectsTreeResponseSchema,
		"emrApi",
		"дерева дефектов зубов",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"дерева дефектов зубов",
				"Справочник дефектов зубов не найден.",
			),
	);
}

export async function fetchMkbCategoriesTreeApi(
	params?: { readonly dentalOnly?: boolean | undefined; readonly search?: string | undefined; readonly limit?: number | undefined },
	options?: ReadApiRequestOptions,
): Promise<Record<string, unknown>> {
	const searchParams = new URLSearchParams();
	if (params?.dentalOnly !== undefined) searchParams.set("dentalOnly", String(params.dentalOnly));
	if (params?.search?.trim()) searchParams.set("search", params.search.trim());
	if (params?.limit !== undefined) searchParams.set("limit", String(params.limit));
	const suffix = buildOptionalQuerySuffix(searchParams);
	const res = await fetch(`/api/catalogs/mkb/categories/tree${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		mkbCategoriesTreeResponseSchema,
		"emrApi",
		"дерева категорий диагнозов",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"дерева категорий диагнозов",
				"Справочник диагнозов не найден.",
			),
	);
}

export async function updateOutpatientVerificationStatusApi(
	verificationId: string,
	payload: { readonly status: "pending" | "approved" | "rejected"; readonly rejectionReason?: string | undefined },
	options?: ClinicalRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedId = verificationId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите запись проверки медицинской карты.", 400);
	}
	const res = await fetch(
		resolveApiUrl(`/api/outpatient/verify/${encodeURIComponent(trimmedId)}/status`),
		{
			method: "PUT",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const parsed = await readAndValidateJsonResponse(
		res,
		outpatientVerifyUpdateResponseSchema,
		"emrApi",
		"обновления статуса проверки медкарты",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"обновления статуса проверки медкарты",
				"Запись проверки медицинской карты не найдена.",
			),
	);
	return parsed.verification;
}

const clinicalRuleRecordSchema = z.record(z.string(), z.unknown());

const deleteClinicalRuleResponseSchema = z
	.object({
		id: z.string(),
		deleted: z.literal(true),
	})
	.passthrough();

export async function updateClinicalRuleApi(
	ruleId: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedId = ruleId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор клинического правила.", 400);
	}
	const res = await fetch(
		resolveApiUrl(`/api/clinical/rules/${encodeURIComponent(trimmedId)}`),
		{
			method: "PATCH",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		clinicalRuleRecordSchema,
		"emrApi",
		"обновления клинического правила",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"обновления клинического правила",
				"Клиническое правило не найдено.",
			),
	);
}

export async function deleteClinicalRuleApi(
	ruleId: string,
	options?: ClinicalRequestOptions,
): Promise<z.infer<typeof deleteClinicalRuleResponseSchema>> {
	const trimmedId = ruleId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор клинического правила.", 400);
	}
	const res = await fetch(
		resolveApiUrl(`/api/clinical/rules/${encodeURIComponent(trimmedId)}`),
		{
			method: "DELETE",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		deleteClinicalRuleResponseSchema,
		"emrApi",
		"удаления клинического правила",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"удаления клинического правила",
				"Клиническое правило не найдено.",
			),
	);
}
