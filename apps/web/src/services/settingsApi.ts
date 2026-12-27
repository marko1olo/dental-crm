/**
 * settingsApi.ts — Единый типизированный HTTP-транспорт настроек и онбординга DENTE CRM (W08 SSOT).
 *
 * Инварианты:
 * - Авторизация строго через `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` (`staffToken || clinicToken`),
 *   0 вызовов `denteAdminSecretRequestHeaders` и принудительное вырезание `x-dente-admin-secret`.
 * - Каждая мутация (`POST` / `PUT` / `PATCH` / `DELETE`) несёт RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Все ответы проверяются по `res.ok`, проходят через `unwrapApiEnvelope` и валидируются без слепых `as T`.
 * - Ошибки 4xx/5xx выбрасываются как `SettingsApiError` с `fieldErrors` (для подсветки полей без сброса формы).
 */

import { generateUuidV7 } from "@dental/shared";
import { z } from "zod";
import {
	extractApiFieldErrors,
	extractErrorMessageFromPayload,
	HttpResponseError,
	isPlainRecord,
	readApiErrorPayload,
	unwrapApiEnvelope,
} from "../lib/apiResponseHandler";
import { clientLogger } from "./logging/clientLogger";
import {
	denteAdminSecretHeaderName,
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../lib/denteRequestHeaders";
import { resolveApiUrl } from "../lib/resolveApiUrl";
import {
	bigintKopecksJsonSchema,
	buildCleanReadHeaders,
	buildStandardReadErrorMessage,
	readAndValidateJsonResponse,
	type ReadApiRequestOptions,
} from "./emrApi";

export interface SettingsRequestOptions {
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly apiUrlPrefix?: string | undefined;
	readonly credentials?: RequestCredentials | undefined;
	readonly useResolveApiUrl?: boolean | undefined;
}

export type SettingsZodLike<T> = (
	data: unknown,
) => { readonly success: true; readonly data: T } | { readonly success: false };

export class SettingsApiError extends HttpResponseError {
	public readonly fieldErrors: Readonly<Record<string, string>>;

	constructor(
		message: string,
		status: number,
		options?: {
			readonly code?: string | undefined;
			readonly fieldErrors?: Readonly<Record<string, string>> | undefined;
		},
	) {
		super(message, status, { ...(options?.code ? { code: options.code } : {}) });
		this.name = "SettingsApiError";
		this.fieldErrors = options?.fieldErrors ?? {};
	}
}

export function stripForbiddenAdminSecret(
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

export function buildSettingsReadHeaders(
	extra?: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
	return denteClinicalReadHeaders({
		Accept: "application/json",
		...stripForbiddenAdminSecret(extra),
	});
}

export function buildSettingsMutationHeaders(
	extra?: Readonly<Record<string, string>> | undefined,
	idempotencyKey?: string | undefined,
	includeJsonContentType = true,
): Record<string, string> {
	const cleaned = stripForbiddenAdminSecret(extra);
	const merged: Record<string, string> = {
		Accept: "application/json",
		...(includeJsonContentType ? { "Content-Type": "application/json" } : {}),
		...cleaned,
		"Idempotency-Key":
			idempotencyKey?.trim() ||
			cleaned["Idempotency-Key"]?.trim() ||
			generateUuidV7(),
	};
	return denteClinicalMutationHeaders(merged);
}

function resolveTargetUrl(path: string, options?: SettingsRequestOptions): string {
	if (options?.apiUrlPrefix) {
		return `${options.apiUrlPrefix}${path}`;
	}
	if (options?.useResolveApiUrl) {
		return resolveApiUrl(path);
	}
	return path;
}

export function extractSettingsFieldErrors(err: unknown): Readonly<Record<string, string>> {
	if (err instanceof SettingsApiError) {
		return err.fieldErrors;
	}
	if (isPlainRecord(err)) {
		const direct = extractApiFieldErrors(err);
		if (Object.keys(direct).length > 0) return direct;
		if ("details" in err) {
			const nested = extractApiFieldErrors(err.details);
			if (Object.keys(nested).length > 0) return nested;
		}
		if ("payload" in err) {
			const fromPayload = extractApiFieldErrors(err.payload);
			if (Object.keys(fromPayload).length > 0) return fromPayload;
		}
	}
	return {};
}

export function readSettingsErrorMessage(err: unknown, fallback: string): string {
	if (err instanceof Error && err.message.trim()) {
		return err.message.trim();
	}
	return fallback;
}

async function buildSettingsHttpError(
	res: Response,
	fallbackMessage: string,
): Promise<SettingsApiError> {
	let rawText = "";
	try {
		rawText = await res.text();
	} catch (readErr: unknown) {
		clientLogger.warn("[settingsApi] Failed to read error response body", readErr, {
			module: "SettingsApi",
			status: res.status,
		});
		return new SettingsApiError(`${fallbackMessage} (HTTP ${res.status})`, res.status);
	}

	const trimmed = rawText.trim();
	if (!trimmed) {
		return new SettingsApiError(`${fallbackMessage} (HTTP ${res.status})`, res.status);
	}

	let payload: unknown = null;
	try {
		payload = JSON.parse(trimmed);
	} catch (parseErr: unknown) {
		clientLogger.debug("[settingsApi] Non-JSON error response body", parseErr, {
			module: "SettingsApi",
			status: res.status,
		});
		if (!trimmed.startsWith("<")) {
			return new SettingsApiError(trimmed, res.status);
		}
		return new SettingsApiError(`${fallbackMessage} (HTTP ${res.status})`, res.status);
	}

	const fieldErrors = extractApiFieldErrors(payload);
	const record = isPlainRecord(payload) ? payload : null;
	const innerError = record && isPlainRecord(record.error) ? record.error : null;
	const code =
		(typeof record?.code === "string" ? record.code : undefined) ??
		(typeof innerError?.code === "string" ? innerError.code : undefined);
	const message = extractErrorMessageFromPayload(payload, fallbackMessage, res.status);
	return new SettingsApiError(message, res.status, {
		fieldErrors,
		...(code ? { code } : {}),
	});
}

function parseEnvelopeFromText(rawText: string): unknown {
	if (!rawText.trim()) return {};
	const parsed: unknown = JSON.parse(rawText);
	return unwrapApiEnvelope(parsed);
}

export async function settingsGetJson<T>(
	endpoint: string,
	validator: (data: unknown) => { readonly success: true; readonly data: T } | { readonly success: false },
	options?: SettingsRequestOptions,
	fallbackMessage = "Не удалось загрузить настройки",
): Promise<T> {
	const res = await fetch(resolveTargetUrl(endpoint, options), {
		method: "GET",
		headers: buildSettingsReadHeaders(options?.headers),
		...(options?.credentials ? { credentials: options.credentials } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		throw await buildSettingsHttpError(res, fallbackMessage);
	}
	const text = await res.text();
	const unwrapped = parseEnvelopeFromText(text);
	const parsed = validator(unwrapped);
	if (!parsed.success) {
		throw new Error(`${fallbackMessage}: ответ сервера не соответствует контракту данных.`);
	}
	return parsed.data;
}

export async function settingsGetUnknown(
	endpoint: string,
	options?: SettingsRequestOptions,
	fallbackMessage = "Не удалось загрузить настройки",
): Promise<unknown> {
	const res = await fetch(resolveTargetUrl(endpoint, options), {
		method: "GET",
		headers: buildSettingsReadHeaders(options?.headers),
		...(options?.credentials ? { credentials: options.credentials } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		throw await buildSettingsHttpError(res, fallbackMessage);
	}
	const text = await res.text();
	return parseEnvelopeFromText(text);
}

export async function settingsMutateJson<T>(
	method: "POST" | "PUT" | "PATCH" | "DELETE",
	endpoint: string,
	body: unknown,
	validator: (data: unknown) => { readonly success: true; readonly data: T } | { readonly success: false },
	options?: SettingsRequestOptions,
	fallbackMessage = "Не удалось сохранить настройки",
): Promise<T> {
	const isFormData = typeof FormData !== "undefined" && body instanceof FormData;
	const hasBody = body !== undefined;
	const headers = buildSettingsMutationHeaders(
		options?.headers,
		options?.idempotencyKey,
		hasBody && !isFormData,
	);
	const requestBody: BodyInit | undefined = !hasBody
		? undefined
		: isFormData
			? body
			: JSON.stringify(body);

	const res = await fetch(resolveTargetUrl(endpoint, options), {
		method,
		headers,
		...(requestBody !== undefined ? { body: requestBody } : {}),
		...(options?.credentials ? { credentials: options.credentials } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		throw await buildSettingsHttpError(res, fallbackMessage);
	}
	const text = await res.text();
	const unwrapped = parseEnvelopeFromText(text);
	const parsed = validator(unwrapped);
	if (!parsed.success) {
		throw new Error(`${fallbackMessage}: ответ сервера не соответствует контракту данных.`);
	}
	return parsed.data;
}

export async function settingsMutateUnknown(
	method: "POST" | "PUT" | "PATCH" | "DELETE",
	endpoint: string,
	body?: unknown,
	options?: SettingsRequestOptions,
	fallbackMessage = "Не удалось сохранить настройки",
): Promise<unknown> {
	const isFormData = typeof FormData !== "undefined" && body instanceof FormData;
	const hasBody = body !== undefined;
	const headers = buildSettingsMutationHeaders(
		options?.headers,
		options?.idempotencyKey,
		hasBody && !isFormData,
	);
	const requestBody: BodyInit | undefined = !hasBody
		? undefined
		: isFormData
			? body
			: JSON.stringify(body);

	const res = await fetch(resolveTargetUrl(endpoint, options), {
		method,
		headers,
		...(requestBody !== undefined ? { body: requestBody } : {}),
		...(options?.credentials ? { credentials: options.credentials } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		throw await buildSettingsHttpError(res, fallbackMessage);
	}
	const text = await res.text();
	return parseEnvelopeFromText(text);
}

export async function settingsPostBinaryJson<T>(
	endpoint: string,
	body: BodyInit,
	validator: (data: unknown) => { readonly success: true; readonly data: T } | { readonly success: false },
	options?: SettingsRequestOptions,
	fallbackMessage = "Не удалось загрузить файл",
): Promise<T> {
	const headers = buildSettingsMutationHeaders(
		options?.headers,
		options?.idempotencyKey,
		false,
	);
	const res = await fetch(resolveTargetUrl(endpoint, options), {
		method: "POST",
		headers,
		body,
		...(options?.credentials ? { credentials: options.credentials } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		throw await buildSettingsHttpError(res, fallbackMessage);
	}
	const text = await res.text();
	const unwrapped = parseEnvelopeFromText(text);
	const parsed = validator(unwrapped);
	if (!parsed.success) {
		throw new Error(`${fallbackMessage}: ответ сервера не соответствует контракту данных.`);
	}
	return parsed.data;
}

export async function settingsMutateVoid(
	method: "POST" | "PUT" | "PATCH" | "DELETE",
	endpoint: string,
	body?: unknown,
	options?: SettingsRequestOptions,
	fallbackMessage = "Не удалось выполнить операцию",
): Promise<void> {
	const hasBody = body !== undefined;
	const headers = buildSettingsMutationHeaders(
		options?.headers,
		options?.idempotencyKey,
		hasBody,
	);
	const res = await fetch(resolveTargetUrl(endpoint, options), {
		method,
		headers,
		...(hasBody ? { body: JSON.stringify(body) } : {}),
		...(options?.credentials ? { credentials: options.credentials } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		throw await buildSettingsHttpError(res, fallbackMessage);
	}
}

export async function settingsRequestRawResult(
	method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
	endpoint: string,
	body?: unknown,
	options?: SettingsRequestOptions,
): Promise<{
	readonly ok: boolean;
	readonly status: number;
	readonly text: string;
	readonly data: unknown;
}> {
	const isRead = method === "GET";
	const hasBody = body !== undefined;
	const headers = isRead
		? buildSettingsReadHeaders(options?.headers)
		: buildSettingsMutationHeaders(options?.headers, options?.idempotencyKey, hasBody);

	const res = await fetch(resolveTargetUrl(endpoint, options), {
		method,
		headers,
		...(hasBody ? { body: JSON.stringify(body) } : {}),
		...(options?.credentials ? { credentials: options.credentials } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const text = await res.text();
	let data: unknown = null;
	if (text.trim()) {
		try {
			data = unwrapApiEnvelope(JSON.parse(text));
		} catch (parseErr) {
			if (res.ok) {
				throw parseErr;
			}
			data = null;
		}
	}
	return {
		ok: res.ok,
		status: res.status,
		text,
		data,
	};
}

export async function settingsDownloadBlob(
	method: "GET" | "POST",
	endpoint: string,
	options?: SettingsRequestOptions & {
		readonly body?: unknown;
		readonly accept?: string | undefined;
	},
	fallbackMessage = "Не удалось скачать файл",
): Promise<{ readonly blob: Blob; readonly byteLength: number }> {
	const acceptHeader = options?.accept ? { Accept: options.accept } : {};
	const headers =
		method === "GET"
			? buildSettingsReadHeaders({ ...acceptHeader, ...options?.headers })
			: buildSettingsMutationHeaders(
					{ ...acceptHeader, ...options?.headers },
					options?.idempotencyKey,
					options?.body !== undefined,
				);
	const res = await fetch(resolveTargetUrl(endpoint, options), {
		method,
		headers,
		...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
		...(options?.credentials ? { credentials: options.credentials } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		throw await buildSettingsHttpError(res, fallbackMessage);
	}
	const blob = await res.blob();
	return { blob, byteLength: blob.size };
}

export async function settingsDownloadText(
	endpoint: string,
	options?: SettingsRequestOptions & { readonly accept?: string | undefined },
	fallbackMessage = "Не удалось загрузить документ",
): Promise<string> {
	const res = await fetch(resolveTargetUrl(endpoint, options), {
		method: "GET",
		headers: buildSettingsReadHeaders({
			...(options?.accept ? { Accept: options.accept } : {}),
			...options?.headers,
		}),
		...(options?.credentials ? { credentials: options.credentials } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const text = await res.text();
	if (!res.ok) {
		throw await buildSettingsHttpError(res, fallbackMessage);
	}
	return text;
}

export async function settingsOpenEventStream(
	endpoint: string,
	options?: SettingsRequestOptions,
): Promise<Response | null> {
	const res = await fetch(resolveTargetUrl(endpoint, options), {
		method: "GET",
		headers: buildSettingsReadHeaders({
			Accept: "text/event-stream",
			...options?.headers,
		}),
		...(options?.credentials ? { credentials: options.credentials } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok || !res.body) {
		return null;
	}
	return res;
}

// ============================================================================
// High-Level Settings Domain Endpoints (Zero direct fetch in UI/hooks)
// ============================================================================

export async function fetchResolvedSettingsMapApi(
	keys?: readonly string[],
	branchId?: string | null,
	workstationId?: string | null,
	options?: SettingsRequestOptions,
): Promise<Record<string, unknown>> {
	const params = new URLSearchParams();
	if (branchId) params.set("branchId", branchId);
	if (workstationId) params.set("workstationId", workstationId);
	if (keys && keys.length > 0) params.set("keys", keys.join(","));
	const qs = params.toString();
	const payload = await settingsGetUnknown(
		qs ? `/api/settings/v2/resolved?${qs}` : "/api/settings/v2/resolved",
		options,
		"Не удалось загрузить настройки",
	);
	if (isPlainRecord(payload) && isPlainRecord(payload.resolved)) {
		return payload.resolved;
	}
	return {};
}

export interface SettingsBatchItemPayload {
	readonly scopeType: "org" | "branch" | "workstation" | "user";
	readonly scopeId?: string | null | undefined;
	readonly key: string;
	readonly value: unknown;
}

export interface SettingsBatchRequestPayload {
	readonly items: ReadonlyArray<SettingsBatchItemPayload>;
	readonly changeSource?: string | undefined;
	readonly reason?: string | undefined;
}

/**
 * Канонический PUT /api/settings/v2/batch (SSOT для настроек, пресетов масштаба и автопилота выручки).
 */
export async function saveSettingsBatchRawRequest(
	payload: SettingsBatchRequestPayload,
	options?: SettingsRequestOptions,
): Promise<Response> {
	const headers = buildSettingsMutationHeaders(
		options?.headers,
		options?.idempotencyKey,
		true,
	);
	return fetch(resolveTargetUrl("/api/settings/v2/batch", options), {
		method: "PUT",
		headers,
		body: JSON.stringify({
			items: payload.items.map((item) => ({
				scopeType: item.scopeType,
				...(item.scopeId !== undefined ? { scopeId: item.scopeId } : {}),
				key: item.key,
				value: item.value,
			})),
			changeSource: payload.changeSource ?? "ui",
			...(payload.reason ? { reason: payload.reason } : {}),
		}),
		...(options?.credentials ? { credentials: options.credentials } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

export async function saveSettingsBatchItemsApi(
	items: ReadonlyArray<SettingsBatchItemPayload>,
	reason?: string,
	options?: SettingsRequestOptions,
): Promise<unknown> {
	const res = await saveSettingsBatchRawRequest(
		{
			items: items.map((item) => ({
				scopeType: item.scopeType,
				...(item.scopeId ? { scopeId: item.scopeId } : {}),
				key: item.key,
				value: item.value,
			})),
			changeSource: "ui",
			...(reason ? { reason } : {}),
		},
		options,
	);
	if (!res.ok) {
		throw await buildSettingsHttpError(res, "Не удалось сохранить настройки");
	}
	const text = await res.text();
	return parseEnvelopeFromText(text);
}

export async function saveClinicBranchApi(
	branchId: string | null | undefined,
	body: {
		readonly name: string;
		readonly address: string | null;
		readonly phone: string | null;
		readonly timezone: string;
	},
	options?: SettingsRequestOptions,
): Promise<unknown> {
	const url = branchId
		? `/api/branches/${encodeURIComponent(branchId)}`
		: "/api/branches";
	return settingsMutateUnknown(
		branchId ? "PATCH" : "POST",
		url,
		body,
		options,
		"Не удалось сохранить филиал",
	);
}

export async function fetchClinicBrandingSettingsApi(
	options?: SettingsRequestOptions,
): Promise<Record<string, unknown> | null> {
	const inner = await settingsGetUnknown(
		"/api/settings/branding",
		options,
		"Не удалось загрузить оформление клиники",
	);
	const branding =
		isPlainRecord(inner) && "branding" in inner ? inner.branding : inner;
	return isPlainRecord(branding) ? branding : null;
}

export async function saveClinicBrandingSettingsApi(
	payload: {
		readonly logoUrl: string | null;
		readonly stampUrl: string | null;
		readonly showClinicLogo: boolean;
		readonly showStamp: boolean;
	},
	options?: SettingsRequestOptions,
): Promise<unknown> {
	return settingsMutateUnknown(
		"PATCH",
		"/api/settings/branding",
		payload,
		options,
		"Не удалось сохранить логотип и печать",
	);
}

export async function triggerBrowserBlobDownload(
	blob: Blob,
	filename: string,
): Promise<void> {
	if (typeof window === "undefined" || typeof document === "undefined") {
		return;
	}
	const url = URL.createObjectURL(blob);
	try {
		const link = document.createElement("a");
		link.href = url;
		link.download = filename;
		document.body.appendChild(link);
		link.click();
		document.body.removeChild(link);
	} finally {
		URL.revokeObjectURL(url);
	}
}

export const backupArchiveItemSchema = z
	.object({
		id: z.string(),
		filename: z.string(),
		filePath: z.string(),
		format: z.string(),
		sizeBytes: z.number().int().nonnegative(),
		createdAt: z.string(),
		sha256: z.string(),
	})
	.passthrough();

export type BackupArchiveItem = z.infer<typeof backupArchiveItemSchema>;

export const backupListResponseSchema = z
	.object({
		backups: z.array(backupArchiveItemSchema),
	})
	.passthrough();

/**
 * Загружает список зашифрованных резервных копий клиники (`GET /api/settings/backup/list`).
 */
export async function fetchBackupListApi(
	options?: SettingsRequestOptions,
): Promise<BackupArchiveItem[]> {
	const res = await fetch(resolveTargetUrl("/api/settings/backup/list", options), {
		method: "GET",
		headers: buildSettingsReadHeaders(options?.headers),
		...(options?.credentials ? { credentials: options.credentials } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const errPayload = await readApiErrorPayload(res);
		const record = isPlainRecord(errPayload) ? errPayload : null;
		const serverMsg =
			typeof record?.message === "string" && record.message.trim().length > 0
				? record.message.trim()
				: null;
		const cleanMsg =
			serverMsg && !/\b(?:HTTP\s*\d{3}|SQL|UUID|JSON|ECONNREFUSED)\b/i.test(serverMsg)
				? serverMsg
				: res.status === 401
					? "Требуется вход сотрудника клиники."
					: res.status === 403
						? "Список резервных копий доступен только владельцу или администратору клиники."
						: res.status >= 500
							? "Не удалось загрузить список резервных копий. Повторите попытку позже."
							: "Не удалось загрузить список резервных копий.";
		throw new SettingsApiError(cleanMsg, res.status);
	}
	let raw: unknown;
	try {
		raw = await res.json();
	} catch (err: unknown) {
		clientLogger.warn("[settingsApi] Повреждённый ответ списка резервных копий", err, {
			module: "SettingsApi",
		});
		throw new SettingsApiError(
			"Не удалось загрузить список резервных копий. Сервер вернул повреждённый ответ.",
			res.status,
		);
	}
	const unwrapped = unwrapApiEnvelope(raw);
	const parsed = backupListResponseSchema.safeParse(unwrapped);
	if (parsed.success) return parsed.data.backups;
	if (unwrapped !== raw) {
		const rawParsed = backupListResponseSchema.safeParse(raw);
		if (rawParsed.success) return rawParsed.data.backups;
	}
	throw new SettingsApiError(
		"Не удалось загрузить список резервных копий. Неожиданный формат ответа сервера.",
		res.status,
	);
}

export const staffExtendedProfileSchema = z
	.object({
		id: z.string(),
		organizationId: z.string(),
		fullName: z.string(),
		role: z.string(),
		specialties: z.array(z.string()),
		phone: z.string().nullable(),
		email: z.string().nullable(),
		active: z.boolean(),
		baseSalaryRub: z.number(),
		baseSalaryKopecks: bigintKopecksJsonSchema,
		commissionPct: z.number(),
		canSignMedicalRecords: z.boolean(),
		canManageMoney: z.boolean(),
		hasPinCode: z.boolean(),
		hasPassword: z.boolean(),
		isSessionActive: z.boolean(),
		createdAt: z.string(),
		updatedAt: z.string(),
	})
	.passthrough();

export const staffExtendedListSchema = z.array(staffExtendedProfileSchema);

export type StaffExtendedProfileDto = z.infer<typeof staffExtendedProfileSchema>;

function fallbackStaffExtendedError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"списка сотрудников клиники",
		"Список сотрудников клиники не найден.",
	);
}

export async function fetchStaffExtendedApi(
	options?: ReadApiRequestOptions,
): Promise<StaffExtendedProfileDto[]> {
	const res = await fetch("/api/staff/extended", {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});

	return readAndValidateJsonResponse(
		res,
		staffExtendedListSchema,
		"settingsApi",
		"списка сотрудников клиники",
		fallbackStaffExtendedError,
	);
}

function fallbackStaffProfileError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"карточки сотрудника",
		"Сотрудник не найден в этой клинике.",
	);
}

export async function fetchStaffProfileApi(
	staffId: string,
	options?: ReadApiRequestOptions,
): Promise<StaffExtendedProfileDto> {
	const trimmedStaffId = staffId.trim();
	if (!trimmedStaffId) {
		throw new HttpResponseError("Укажите идентификатор сотрудника.", 400);
	}
	const res = await fetch(
		`/api/staff/${encodeURIComponent(trimmedStaffId)}/profile`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);

	return readAndValidateJsonResponse(
		res,
		staffExtendedProfileSchema,
		"settingsApi",
		"карточки сотрудника",
		fallbackStaffProfileError,
	);
}

const evaluatePasswordResponseSchema = z.record(z.string(), z.unknown());

const validateStaffDuplicatesResponseSchema = z
	.object({
		isDuplicate: z.boolean(),
		conflict: z.unknown().nullable().optional(),
	})
	.passthrough();

export async function evaluateStaffPasswordApi(
	password: string,
	options?: SettingsRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch(resolveTargetUrl("/api/staff/evaluate-password", options), {
		method: "POST",
		headers: buildSettingsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({ password }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		evaluatePasswordResponseSchema,
		"settingsApi",
		"оценки надёжности пароля",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"оценки надёжности пароля",
				"Сервис оценки пароля недоступен.",
			),
	);
}

export async function validateStaffDuplicatesApi(
	candidate: {
		readonly id?: string | undefined;
		readonly fullName?: string | undefined;
		readonly snils?: string | null | undefined;
		readonly inn?: string | null | undefined;
		readonly email?: string | null | undefined;
		readonly phone?: string | null | undefined;
	},
	options?: SettingsRequestOptions,
): Promise<z.infer<typeof validateStaffDuplicatesResponseSchema>> {
	const res = await fetch(resolveTargetUrl("/api/staff/validate-duplicates", options), {
		method: "POST",
		headers: buildSettingsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(candidate),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		validateStaffDuplicatesResponseSchema,
		"settingsApi",
		"проверки дублей сотрудника",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"проверки дублей сотрудника",
				"Сервис проверки дублей сотрудников недоступен.",
			),
	);
}

export async function createStaffMemberApi(
	payload: Record<string, unknown>,
	options?: SettingsRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch(resolveTargetUrl("/api/settings/staff", options), {
		method: "POST",
		headers: buildSettingsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		throw await buildSettingsHttpError(res, "Не удалось добавить сотрудника");
	}
	const text = await res.text();
	if (!text.trim()) return {};
	const unwrapped = parseEnvelopeFromText(text);
	return isPlainRecord(unwrapped) ? unwrapped : {};
}

export const staffOffboardingSummarySchema = z.object({
	futureAppointmentsCount: z.number().int().nonnegative(),
	futureDoctorAppointmentsCount: z.number().int().nonnegative(),
	futureAssistantAppointmentsCount: z.number().int().nonnegative(),
	activeTreatmentPlansCount: z.number().int().nonnegative(),
	activeInstallmentContractsCount: z.number().int().nonnegative(),
	activeInstallmentRemainingKopecks: z.string().regex(/^-?\d+$/),
	activeOrthoCoursesCount: z.number().int().nonnegative(),
	orthoUnearnedAdvanceKopecks: z.string().regex(/^-?\d+$/),
	openLabOrdersCount: z.number().int().nonnegative(),
	openLabOrdersCostKopecks: z.string().regex(/^-?\d+$/),
	unpaidPayrollStatementsCount: z.number().int().nonnegative(),
	unpaidPayrollPayoutKopecks: z.string().regex(/^-?\d+$/),
	payrollDebtCarryOverKopecks: z.string().regex(/^-?\d+$/),
	pendingPayrollClawbacksCount: z.number().int().nonnegative(),
	pendingPayrollClawbacksKopecks: z.string().regex(/^-?\d+$/),
	telegramUnlinkedCount: z.number().int().nonnegative(),
	sessionsRevokedCount: z.number().int().nonnegative(),
});

export type StaffOffboardingSummaryDto = z.infer<
	typeof staffOffboardingSummarySchema
>;

export const staffOffboardingReassignScopeSchema = z
	.object({
		appointments: z.boolean().optional(),
		treatmentPlans: z.boolean().optional(),
		orthoCourses: z.boolean().optional(),
		labOrders: z.boolean().optional(),
	})
	.strict();

export type StaffOffboardingReassignScopePayload = z.infer<
	typeof staffOffboardingReassignScopeSchema
>;

export const staffOffboardingReassignResultSchema = z.object({
	ok: z.literal(true),
	targetDoctorId: z.string(),
	targetDoctorName: z.string(),
	reassignedAppointmentsCount: z.number().int().nonnegative(),
	conflictingAppointmentsCount: z.number().int().nonnegative(),
	conflictingAppointmentIds: z.array(z.string()),
	reassignedTreatmentPlansCount: z.number().int().nonnegative(),
	reassignedOrthoCoursesCount: z.number().int().nonnegative(),
	reassignedLabOrdersCount: z.number().int().nonnegative(),
	offboardingSummary: staffOffboardingSummarySchema,
});

export type StaffOffboardingReassignResultDto = z.infer<
	typeof staffOffboardingReassignResultSchema
>;

export async function fetchStaffOffboardingSummaryApi(
	staffId: string,
	options?: SettingsRequestOptions,
): Promise<StaffOffboardingSummaryDto> {
	const trimmedStaffId = staffId.trim();
	if (!trimmedStaffId) {
		throw new SettingsApiError("Не указан сотрудник для проверки незакрытых дел.", 400);
	}
	return settingsGetJson(
		`/api/settings/staff/${encodeURIComponent(trimmedStaffId)}/offboarding-summary`,
		(data) => staffOffboardingSummarySchema.safeParse(data),
		options,
		"Не удалось загрузить незакрытые дела сотрудника",
	);
}

export async function reassignStaffResponsibilitiesApi(
	staffId: string,
	payload: {
		readonly targetDoctorId: string;
		readonly scope?: StaffOffboardingReassignScopePayload | undefined;
	},
	options?: SettingsRequestOptions,
): Promise<StaffOffboardingReassignResultDto> {
	const trimmedStaffId = staffId.trim();
	const trimmedTargetDoctorId = payload.targetDoctorId.trim();
	if (!trimmedStaffId) {
		throw new SettingsApiError("Не указан сотрудник для передачи дел.", 400);
	}
	if (!trimmedTargetDoctorId) {
		throw new SettingsApiError("Выберите врача-преемника для передачи дел.", 400);
	}
	const body: {
		targetDoctorId: string;
		scope?: StaffOffboardingReassignScopePayload;
	} = {
		targetDoctorId: trimmedTargetDoctorId,
		...(payload.scope !== undefined ? { scope: payload.scope } : {}),
	};
	return settingsMutateJson(
		"POST",
		`/api/settings/staff/${encodeURIComponent(trimmedStaffId)}/offboarding/reassign`,
		body,
		(data) => staffOffboardingReassignResultSchema.safeParse(data),
		options,
		"Не удалось передать дела сотрудника",
	);
}

export async function deleteStaffMemberApi(
	staffId: string,
	options?: SettingsRequestOptions,
): Promise<void> {
	const trimmedStaffId = staffId.trim();
	if (!trimmedStaffId) {
		throw new HttpResponseError("Укажите идентификатор сотрудника.", 400);
	}
	const res = await fetch(
		resolveTargetUrl(`/api/settings/staff/${encodeURIComponent(trimmedStaffId)}`, options),
		{
			method: "DELETE",
			headers: buildSettingsMutationHeaders(options?.headers, options?.idempotencyKey, false),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		throw await buildSettingsHttpError(res, "Не удалось удалить сотрудника");
	}
}

const hardwareDeviceMutationResponseSchema = z
	.object({
		success: z.literal(true),
		device: z.record(z.string(), z.unknown()).optional(),
		deletedId: z.string().optional(),
	})
	.passthrough();

const hardwareProbeTcpResponseSchema = z
	.object({
		success: z.literal(true),
		ip: z.string(),
		port: z.number(),
		statusReport: z.unknown(),
	})
	.passthrough();

const backupRestoreResponseSchema = z
	.object({
		success: z.literal(true),
		filename: z.string(),
		format: z.string(),
		restoredTables: z.number(),
		restoredRows: z.number(),
		mediaVault: z.unknown().optional(),
	})
	.passthrough();

const offsiteBackupPushResponseSchema = z
	.object({
		success: z.boolean(),
		status: z.enum(["ok", "not_configured", "deferred_offline", "upload_failed"]),
		mode: z.enum(["delta", "snapshot", "both"]),
		idempotencyKey: z.string(),
		delta: z.record(z.string(), z.unknown()).optional(),
		snapshot: z.record(z.string(), z.unknown()).optional(),
	})
	.passthrough();

export type OffsiteBackupPushResponse = z.infer<typeof offsiteBackupPushResponseSchema>;

const genericSettingsObjectSchema = z.record(z.string(), z.unknown());

export async function probeHardwareTcpDeviceApi(
	params: { readonly ip: string; readonly port?: number | undefined; readonly timeoutMs?: number | undefined },
	options?: ReadApiRequestOptions,
): Promise<z.infer<typeof hardwareProbeTcpResponseSchema>> {
	const search = new URLSearchParams({ ip: params.ip.trim() });
	if (params.port !== undefined) search.set("port", String(params.port));
	if (params.timeoutMs !== undefined) search.set("timeoutMs", String(params.timeoutMs));
	const res = await fetch(`/api/hardware/devices/probe-tcp?${search.toString()}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		hardwareProbeTcpResponseSchema,
		"settingsApi",
		"проверки сетевого устройства",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"проверки сетевого устройства",
				"Устройство недоступно.",
			),
	);
}

export async function updateHardwareDeviceApi(
	deviceId: string,
	payload: Record<string, unknown>,
	options?: SettingsRequestOptions,
): Promise<z.infer<typeof hardwareDeviceMutationResponseSchema>> {
	const trimmedId = deviceId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор устройства.", 400);
	}
	const res = await fetch(
		resolveTargetUrl(`/api/hardware/devices/${encodeURIComponent(trimmedId)}`, options),
		{
			method: "PUT",
			headers: buildSettingsMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		hardwareDeviceMutationResponseSchema,
		"settingsApi",
		"обновления оборудования",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"обновления оборудования",
				"Оборудование не найдено.",
			),
	);
}

export async function deleteHardwareDeviceApi(
	deviceId: string,
	options?: SettingsRequestOptions,
): Promise<z.infer<typeof hardwareDeviceMutationResponseSchema>> {
	const trimmedId = deviceId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор устройства.", 400);
	}
	const res = await fetch(
		resolveTargetUrl(`/api/hardware/devices/${encodeURIComponent(trimmedId)}`, options),
		{
			method: "DELETE",
			headers: buildSettingsMutationHeaders(options?.headers, options?.idempotencyKey, false),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		hardwareDeviceMutationResponseSchema,
		"settingsApi",
		"удаления оборудования",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"удаления оборудования",
				"Оборудование не найдено.",
			),
	);
}

export async function restoreClinicBackupApi(
	payload: { readonly filename: string; readonly includeMedia?: boolean | undefined },
	options?: SettingsRequestOptions,
): Promise<z.infer<typeof backupRestoreResponseSchema>> {
	const trimmedName = payload.filename.trim();
	if (!trimmedName) {
		throw new HttpResponseError("Укажите имя файла резервной копии.", 400);
	}
	const res = await fetch(resolveTargetUrl("/api/settings/backup/restore", options), {
		method: "POST",
		headers: buildSettingsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({
			filename: trimmedName,
			...(payload.includeMedia !== undefined ? { includeMedia: payload.includeMedia } : {}),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		backupRestoreResponseSchema,
		"settingsApi",
		"восстановления резервной копии",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"восстановления резервной копии",
				"Файл резервной копии не найден.",
			),
	);
}

/**
 * Запускает отправку зашифрованного оффсайт-бэкапа (DENTETB2) и/или инкрементальной дельты
 * в облачное хранилище (`POST /api/settings/backup/offsite-push`).
 */
export async function triggerOffsiteBackupPushApi(
	payload?: {
		readonly mode?: "delta" | "snapshot" | "both" | undefined;
		readonly nodeId?: string | undefined;
		readonly backupType?: "daily" | "weekly" | "monthly" | undefined;
		readonly fencingEpoch?: number | undefined;
		readonly batchSize?: number | undefined;
		readonly maxBatches?: number | undefined;
	},
	options?: SettingsRequestOptions,
): Promise<OffsiteBackupPushResponse> {
	const res = await fetch(resolveTargetUrl("/api/settings/backup/offsite-push", options), {
		method: "POST",
		headers: buildSettingsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload ?? { mode: "both" }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		offsiteBackupPushResponseSchema,
		"settingsApi",
		"отправки резервной копии в облако",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"отправки резервной копии в облако",
				"Сервис облачного резервного копирования недоступен.",
			),
	);
}

export async function fetchClinicCurrencySettingsApi(
	options?: ReadApiRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/settings/clinic/currency", {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericSettingsObjectSchema,
		"settingsApi",
		"настроек валюты клиники",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"настроек валюты клиники",
				"Настройки валюты не найдены.",
			),
	);
}

export async function updateClinicCurrencySettingsApi(
	payload: Record<string, unknown>,
	options?: SettingsRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch(resolveTargetUrl("/api/settings/clinic/currency", options), {
		method: "PUT",
		headers: buildSettingsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericSettingsObjectSchema,
		"settingsApi",
		"сохранения валюты клиники",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"сохранения валюты клиники",
				"Настройки валюты не найдены.",
			),
	);
}

export async function fetchCurrencyExchangeSnapshotsApi(
	options?: ReadApiRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/currency/exchange-snapshots", {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericSettingsObjectSchema,
		"settingsApi",
		"курсов валют",
		(status) =>
			buildStandardReadErrorMessage(status, "курсов валют", "Курсы валют не найдены."),
	);
}

export async function upsertCurrencyExchangeSnapshotApi(
	payload: Record<string, unknown>,
	options?: SettingsRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch(resolveTargetUrl("/api/currency/exchange-snapshots", options), {
		method: "POST",
		headers: buildSettingsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericSettingsObjectSchema,
		"settingsApi",
		"сохранения курса валют",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"сохранения курса валют",
				"Справочник валют не найден.",
			),
	);
}

export async function consolidateMultiCurrencyApi(
	payload: Record<string, unknown>,
	options?: SettingsRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch(resolveTargetUrl("/api/currency/consolidate", options), {
		method: "POST",
		headers: buildSettingsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericSettingsObjectSchema,
		"settingsApi",
		"пересчёта мультивалютной сводки",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"пересчёта мультивалютной сводки",
				"Курс для выбранной даты не найден.",
			),
	);
}

const clinicMobileAppConfigSchema = z
	.object({
		id: z.string().optional(),
		organizationId: z.string().optional(),
		clinicSlug: z.string(),
		appName: z.string(),
		shortName: z.string(),
		themeColor: z.string(),
		backgroundColor: z.string(),
		manifestVersion: z.number().optional(),
		androidPackageId: z.string().nullable().optional(),
		rustoreUrl: z.string().nullable().optional(),
		apkBuildStatus: z.string().optional(),
		hasSigningKeystore: z.boolean().optional(),
		isEnabled: z.boolean(),
	})
	.passthrough();

const clinicMobileAppEnvelopeSchema = z
	.object({
		ok: z.literal(true),
		data: clinicMobileAppConfigSchema,
	})
	.passthrough();

const clinicMobileAppTableTentSchema = z
	.object({
		ok: z.literal(true),
		data: z.record(z.string(), z.unknown()),
	})
	.passthrough();

const clinicMobileAppKeystoreResponseSchema = z
	.object({
		ok: z.literal(true),
		data: z
			.object({
				hasSigningKeystore: z.literal(true),
				keyAlias: z.string(),
			})
			.passthrough(),
	})
	.passthrough();

const clinicMobileAppApkBuildResponseSchema = z
	.object({
		ok: z.literal(true),
		data: z
			.object({
				status: z.enum(["not_built", "queued", "building", "ready", "failed", "signing_key_missing"]),
				androidPackageId: z.string().nullable(),
				specStorageKey: z.string().nullable(),
				specSha256: z.string().nullable(),
				errorMessage: z.string().nullable(),
			})
			.passthrough(),
	})
	.passthrough();

const clinicLicenseStatusSchema = z
	.object({
		success: z.literal(true).optional(),
		license: z
			.object({
				licenseId: z.string().nullable().optional(),
				keyId: z.string().nullable().optional(),
				planTier: z.string().optional(),
				status: z.string().optional(),
				maxChairs: z.number().optional(),
				daysRemaining: z.number().optional(),
				graceDaysRemaining: z.number().optional(),
				expiresAt: z.string().nullable().optional(),
				isOffline: z.boolean().optional(),
				isOfflineVerified: z.boolean().optional(),
				isValid: z.boolean().optional(),
				signatureValid: z.boolean().optional(),
				softBannerRequired: z.boolean().optional(),
				bannerMessageRu: z.string().nullable().optional(),
			})
			.passthrough(),
	})
	.passthrough();

export type ClinicMobileAppSettingsDto = z.infer<typeof clinicMobileAppConfigSchema>;
export type ClinicMobileAppKeystoreResultDto = z.infer<
	typeof clinicMobileAppKeystoreResponseSchema
>["data"];
export type ClinicMobileAppApkBuildResultDto = z.infer<
	typeof clinicMobileAppApkBuildResponseSchema
>["data"];
export type ClinicLicenseStatusDto = z.infer<typeof clinicLicenseStatusSchema>["license"];

export interface UpsertClinicMobileAppSettingsPayload {
	readonly clinicSlug?: string | undefined;
	readonly appName: string;
	readonly shortName: string;
	readonly themeColor: string;
	readonly backgroundColor: string;
	readonly isEnabled: boolean;
	readonly androidPackageId?: string | null | undefined;
	readonly rustoreUrl?: string | null | undefined;
}

export async function fetchClinicMobileAppSettingsApi(
	options?: ReadApiRequestOptions,
): Promise<ClinicMobileAppSettingsDto> {
	const res = await fetch("/api/settings/mobile-app", {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		clinicMobileAppEnvelopeSchema,
		"settingsApi",
		"настроек мобильного приложения клиники",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"настроек мобильного приложения клиники",
				"Настройки мобильного приложения не найдены.",
			),
	);
	return parsed.data;
}

export async function updateClinicMobileAppSettingsApi(
	payload: UpsertClinicMobileAppSettingsPayload,
	options?: SettingsRequestOptions,
): Promise<ClinicMobileAppSettingsDto> {
	const res = await fetch(resolveTargetUrl("/api/settings/mobile-app", options), {
		method: "PUT",
		headers: buildSettingsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		clinicMobileAppEnvelopeSchema,
		"settingsApi",
		"сохранения мобильного приложения клиники",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"сохранения мобильного приложения клиники",
				"Адрес приложения занят или некорректен.",
			),
	);
	return parsed.data;
}

export async function fetchClinicMobileAppTableTentApi(
	options?: ReadApiRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/settings/mobile-app/table-tent", {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		clinicMobileAppTableTentSchema,
		"settingsApi",
		"QR-тейбл-тента мобильного приложения",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"QR-тейбл-тента мобильного приложения",
				"Сначала сохраните настройки мобильного приложения.",
			),
	);
	return parsed.data;
}

export async function uploadClinicMobileAppSigningKeyApi(
	payload: {
		readonly keystoreBase64: string;
		readonly keyAlias: string;
		readonly keyPassword: string;
	},
	options?: SettingsRequestOptions,
): Promise<ClinicMobileAppKeystoreResultDto> {
	const res = await fetch(resolveTargetUrl("/api/settings/mobile-app/keystore", options), {
		method: "POST",
		headers: buildSettingsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({
			keystoreBase64: payload.keystoreBase64.trim(),
			keyAlias: payload.keyAlias.trim(),
			keyPassword: payload.keyPassword,
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		clinicMobileAppKeystoreResponseSchema,
		"settingsApi",
		"сохранения ключа подписи приложения",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"сохранения ключа подписи приложения",
				"Сначала сохраните настройки мобильного приложения.",
			),
	);
	return parsed.data;
}

export async function triggerClinicMobileAppBuildApi(
	payload?: {
		readonly androidPackageId?: string | undefined;
	},
	options?: SettingsRequestOptions,
): Promise<ClinicMobileAppApkBuildResultDto> {
	const bodyPayload =
		payload?.androidPackageId && payload.androidPackageId.trim().length > 0
			? { androidPackageId: payload.androidPackageId.trim() }
			: {};
	const res = await fetch(resolveTargetUrl("/api/settings/mobile-app/build-apk", options), {
		method: "POST",
		headers: buildSettingsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(bodyPayload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		clinicMobileAppApkBuildResponseSchema,
		"settingsApi",
		"сборки мобильного приложения для Android",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"сборки мобильного приложения для Android",
				"Проверьте идентификатор пакета и загруженный ключ подписи.",
			),
	);
	return parsed.data;
}

export async function fetchClinicLicenseStatusApi(
	options?: ReadApiRequestOptions,
): Promise<ClinicLicenseStatusDto> {
	const res = await fetch("/api/licensing/status", {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		clinicLicenseStatusSchema,
		"settingsApi",
		"статуса лицензии клиники",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"статуса лицензии клиники",
				"Данные лицензии клиники не найдены.",
			),
	);
	return parsed.license;
}

export async function activateOfflineLicenseCertificateApi(
	certificate: unknown,
	options?: SettingsRequestOptions,
): Promise<ClinicLicenseStatusDto> {
	const res = await fetch(
		resolveTargetUrl("/api/licensing/offline-certificate", options),
		{
			method: "POST",
			headers: buildSettingsMutationHeaders(
				options?.headers,
				options?.idempotencyKey,
			),
			body: JSON.stringify({ certificate }),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		throw await buildSettingsHttpError(
			res,
			"Не удалось активировать офлайн-сертификат лицензии",
		);
	}
	const text = await res.text();
	let rawJson: unknown = null;
	try {
		rawJson = JSON.parse(text);
	} catch (err: unknown) {
		clientLogger.warn(
			"[settingsApi] Повреждённый ответ активации офлайн-сертификата",
			err,
			{ module: "SettingsApi" },
		);
		throw new SettingsApiError(
			"Не удалось активировать офлайн-сертификат лицензии. Сервер вернул повреждённый ответ.",
			res.status,
		);
	}
	const direct = clinicLicenseStatusSchema.safeParse(rawJson);
	if (direct.success) {
		return direct.data.license;
	}
	const unwrapped = unwrapApiEnvelope(rawJson);
	const nested = clinicLicenseStatusSchema.safeParse(unwrapped);
	if (nested.success) {
		return nested.data.license;
	}
	throw new SettingsApiError(
		"Не удалось активировать офлайн-сертификат лицензии. Неожиданный формат ответа сервера.",
		res.status,
	);
}
