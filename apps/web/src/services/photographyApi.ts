/**
 * photographyApi.ts — Единый типизированный HTTP-транспорт фотопротокола, DSD и QR-моста (H-10 / W11 SSOT).
 *
 * Инварианты:
 * - Авторизация строго через `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` (`staffToken || clinicToken`),
 *   0 вызовов `denteAdminSecretRequestHeaders` и 0 заголовков `x-dente-admin-secret`.
 * - Каждая мутация (`POST` / `PUT` / `PATCH` / `DELETE`) несёт RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Честный разбор ответа: строгая проверка `res.ok`, `unwrapApiEnvelope`, валидаторы/type-guards
 *   и `readApiErrorMessage` — никаких тихих `.catch(() => null/[])` и ложных успехов при 4xx/5xx.
 * - Поддержка `AbortSignal` для мгновенной отмены при смене пациента/слота или размонтировании.
 */

import { generateUuidV7 } from "@dental/shared";
import { z } from "zod";
import {
	HttpResponseError,
	isPlainRecord,
	readApiErrorMessage,
	readApiErrorPayload,
	unwrapApiEnvelope,
} from "../lib/apiResponseHandler";
import {
	denteAdminSecretHeaderName,
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../lib/denteRequestHeaders";
import { clientLogger } from "./logging/clientLogger";
import { readOptionalStringProp } from "../utils/typeGuards";

export interface PhotographyRequestOptions {
	readonly headers?: HeadersInit | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}

function headersInitToRecord(headers: HeadersInit | undefined): Record<string, string> {
	const result: Record<string, string> = {};
	if (!headers) return result;
	if (headers instanceof Headers) {
		headers.forEach((value, key) => {
			if (key.toLowerCase() !== denteAdminSecretHeaderName) {
				result[key] = value;
			}
		});
		return result;
	}
	if (Array.isArray(headers)) {
		for (const [key, value] of headers) {
			if (key.toLowerCase() !== denteAdminSecretHeaderName) {
				result[key] = value;
			}
		}
		return result;
	}
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() === denteAdminSecretHeaderName) continue;
		if (typeof value === "string") {
			result[key] = value;
		}
	}
	return result;
}

export function buildPhotographyReadHeaders(
	extra?: HeadersInit | undefined,
): Record<string, string> {
	return denteClinicalReadHeaders({
		Accept: "application/json",
		...headersInitToRecord(extra),
	});
}

export function buildPhotographyMutationHeaders(
	extra?: HeadersInit | undefined,
	idempotencyKey?: string | undefined,
	options?: { readonly contentType?: string | null | undefined },
): Record<string, string> {
	const cleaned = headersInitToRecord(extra);
	const merged: Record<string, string> = {
		Accept: "application/json",
		...(options?.contentType === null
			? {}
			: { "Content-Type": options?.contentType ?? "application/json" }),
		...cleaned,
	};
	const resolvedIdempotency =
		idempotencyKey?.trim() ||
		cleaned["Idempotency-Key"]?.trim() ||
		generateUuidV7();
	merged["Idempotency-Key"] = resolvedIdempotency;
	return denteClinicalMutationHeaders(merged);
}

async function readJsonPayloadStrict(
	res: Response,
	fallbackErrorMessage: string,
): Promise<unknown> {
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, fallbackErrorMessage);
		throw new HttpResponseError(msg, res.status);
	}
	const text = typeof res.text === "function" ? await res.text() : "";
	if (text.trim().length > 0) {
		try {
			return JSON.parse(text);
		} catch (err: unknown) {
			clientLogger.warn("[photographyApi] Некорректный JSON-ответ сервера", err, {
				module: "PhotographyApi",
			});
			throw new HttpResponseError(
				`${fallbackErrorMessage}: некорректный JSON-ответ сервера`,
				res.status,
			);
		}
	}
	if (typeof res.json === "function" && typeof res.text !== "function") {
		return res.json();
	}
	return null;
}

// ============================================================================
// 1. CHAIRSIDE PHOTO QR BRIDGE (DESKTOP HOST + MOBILE UPLOADER)
// ============================================================================

export async function createPhotoBridgeSessionApi(
	payload: Record<string, unknown>,
	options?: PhotographyRequestOptions,
): Promise<unknown> {
	const res = await fetch("/api/photo-bridge/session", {
		method: "POST",
		headers: buildPhotographyMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readJsonPayloadStrict(res, "Не удалось создать QR-сессию");
}

export async function pollPhotoBridgeSessionApi(
	token: string,
	options?: PhotographyRequestOptions,
): Promise<unknown> {
	const res = await fetch(`/api/photo-bridge/poll/${encodeURIComponent(token)}`, {
		method: "GET",
		headers: buildPhotographyReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readJsonPayloadStrict(res, "Не удалось опросить QR-сессию");
}

export async function deletePhotoBridgeSessionApi(
	token: string,
	options?: PhotographyRequestOptions,
): Promise<void> {
	const res = await fetch(`/api/photo-bridge/session/${encodeURIComponent(token)}`, {
		method: "DELETE",
		headers: buildPhotographyMutationHeaders(options?.headers, options?.idempotencyKey, {
			contentType: null,
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось завершить QR-сессию");
		throw new HttpResponseError(msg, res.status);
	}
}

export async function fetchMobilePhotoBridgeSessionApi(
	activeToken: string,
	baseOrigin?: string | undefined,
	options?: PhotographyRequestOptions,
): Promise<Record<string, unknown>> {
	const normalizedOrigin = baseOrigin ? baseOrigin.replace(/\/+$/, "") : "";
	const relativeUrl = `/api/photo-bridge/session/${encodeURIComponent(activeToken)}`;
	const primaryUrl = normalizedOrigin ? `${normalizedOrigin}${relativeUrl}` : relativeUrl;

	let res: Response;
	try {
		res = await fetch(primaryUrl, {
			method: "GET",
			headers: { Accept: "application/json" },
			...(options?.signal ? { signal: options.signal } : {}),
		});
	} catch (lanErr: unknown) {
		if (options?.signal?.aborted) throw lanErr;
		if (normalizedOrigin) {
			clientLogger.warn(
				"[photographyApi] Active origin session fetch failed, falling back to relative URL",
				lanErr,
				{ module: "PhotographyApi" },
			);
			res = await fetch(relativeUrl, {
				method: "GET",
				headers: { Accept: "application/json" },
				...(options?.signal ? { signal: options.signal } : {}),
			});
		} else {
			throw lanErr;
		}
	}

	const raw = await readJsonPayloadStrict(res, "Сессия не найдена или срок действия истек.");
	const unwrapped = unwrapApiEnvelope(raw);
	const data = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (!data) {
		throw new HttpResponseError("Сервер вернул некорректные данные сессии.", res.status);
	}
	return data;
}

export async function uploadMobilePhotoBridgeSlotApi(
	activeToken: string,
	slotId: string,
	formData: FormData,
	baseOrigin?: string | undefined,
	options?: PhotographyRequestOptions,
): Promise<{ readonly photoUrl?: string | undefined }> {
	const normalizedOrigin = baseOrigin ? baseOrigin.replace(/\/+$/, "") : "";
	const relativePath = `/api/photo-bridge/upload/${encodeURIComponent(activeToken)}?slotId=${encodeURIComponent(slotId)}`;
	const primaryUrl = normalizedOrigin ? `${normalizedOrigin}${relativePath}` : relativePath;
	const headers = {
		Accept: "application/json",
		"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
	};

	let res: Response;
	try {
		res = await fetch(primaryUrl, {
			method: "POST",
			headers,
			body: formData,
			...(options?.signal ? { signal: options.signal } : {}),
		});
	} catch (networkErr: unknown) {
		if (options?.signal?.aborted) throw networkErr;
		if (normalizedOrigin) {
			clientLogger.warn(
				"[photographyApi] Primary mobile upload channel failed, retrying relative path",
				networkErr,
				{ module: "PhotographyApi" },
			);
			res = await fetch(relativePath, {
				method: "POST",
				headers,
				body: formData,
				...(options?.signal ? { signal: options.signal } : {}),
			});
		} else {
			throw networkErr;
		}
	}

	const raw = await readJsonPayloadStrict(res, "Ошибка отправки снимка на сервер.");
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	const photoObj = obj && isPlainRecord(obj.photo) ? obj.photo : null;
	const photoUrl = photoObj ? readOptionalStringProp(photoObj, "url") : undefined;
	return { photoUrl };
}

// ============================================================================
// 2. PATIENT PHOTO PROTOCOL & DSD STUDIO SYNC
// ============================================================================

export async function fetchPatientPhotoProtocolApi(
	patientId: string,
	options?: PhotographyRequestOptions,
): Promise<Record<string, unknown> | null> {
	const res = await fetch(`/api/patients/${encodeURIComponent(patientId)}/photo-protocol`, {
		method: "GET",
		headers: buildPhotographyReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось загрузить фотопротокол пациента");
	const payload = unwrapApiEnvelope(raw);
	if (!isPlainRecord(payload) || !isPlainRecord(payload.protocol)) {
		return null;
	}
	return payload.protocol;
}

export async function savePatientPhotoProtocolApi(
	patientId: string,
	payload: Record<string, unknown>,
	options?: PhotographyRequestOptions,
): Promise<void> {
	const res = await fetch(`/api/patients/${encodeURIComponent(patientId)}/photo-protocol`, {
		method: "POST",
		headers: buildPhotographyMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось сохранить фотопротокол пациента");
		throw new HttpResponseError(msg, res.status);
	}
}

export async function uploadPhotographyAttachmentApi(
	params: {
		readonly visitId?: string | null | undefined;
		readonly patientId?: string | null | undefined;
		readonly formData: FormData;
	},
	options?: PhotographyRequestOptions,
): Promise<string> {
	if (params.visitId) {
		const { uploadVisitAttachmentApi } = await import("./visitApi");
		const uploadedFile = await uploadVisitAttachmentApi(
			params.visitId,
			params.formData,
			options,
		);
		const url = isPlainRecord(uploadedFile)
			? readOptionalStringProp(uploadedFile, "url")
			: undefined;
		if (!url || url.startsWith("blob:")) {
			throw new HttpResponseError("Сервер не вернул постоянный URL загруженного фото", 502);
		}
		return url;
	}
	if (!params.patientId) {
		throw new HttpResponseError("Не указан пациент или визит для загрузки фото", 400);
	}
	const res = await fetch(`/api/files/patients/${encodeURIComponent(params.patientId)}/attachments`, {
		method: "POST",
		headers: buildPhotographyMutationHeaders(options?.headers, options?.idempotencyKey, {
			contentType: null,
		}),
		body: params.formData,
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось загрузить портрет на сервер");
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	const fileObj = obj && isPlainRecord(obj.file) ? obj.file : undefined;
	const url = fileObj ? readOptionalStringProp(fileObj, "url") : undefined;
	if (!url || url.startsWith("blob:")) {
		throw new HttpResponseError("Сервер не вернул постоянный URL загруженного фото", res.status);
	}
	return url;
}

export const visitPhotoProtocolRecordSchema = z
	.object({
		id: z.string(),
		organizationId: z.string().optional(),
		patientId: z.string(),
		visitId: z.string().nullable(),
		presetId: z.string(),
		slots: z.record(z.string(), z.unknown()),
		stage: z.string(),
		notes: z.string().nullable(),
		createdAt: z.string().nullable().optional(),
		updatedAt: z.string().nullable().optional(),
	})
	.passthrough();

export type VisitPhotoProtocolRecord = z.infer<typeof visitPhotoProtocolRecordSchema>;

const visitPhotoProtocolResponseSchema = z
	.object({
		success: z.boolean(),
		protocol: visitPhotoProtocolRecordSchema.nullable(),
	})
	.passthrough();

/**
 * Загружает фотопротокол конкретного приёма (`GET /api/visits/:visitId/photo-protocol`).
 */
export async function fetchVisitPhotoProtocolApi(
	visitId: string,
	options?: PhotographyRequestOptions,
): Promise<VisitPhotoProtocolRecord | null> {
	const res = await fetch(`/api/visits/${encodeURIComponent(visitId)}/photo-protocol`, {
		method: "GET",
		headers: buildPhotographyReadHeaders(options?.headers),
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
				: res.status === 403
					? "Недостаточно прав для просмотра фотопротокола приёма."
					: res.status === 404
						? "Приём не найден."
						: res.status >= 500
							? "Не удалось загрузить фотопротокол приёма. Повторите попытку позже."
							: "Не удалось загрузить фотопротокол приёма.";
		throw new HttpResponseError(cleanMsg, res.status);
	}
	let raw: unknown;
	try {
		raw = await res.json();
	} catch (err: unknown) {
		clientLogger.warn("[photographyApi] Повреждённый ответ фотопротокола визита", err, {
			module: "PhotographyApi",
		});
		throw new HttpResponseError(
			"Не удалось загрузить фотопротокол приёма. Сервер вернул повреждённый ответ.",
			res.status,
		);
	}
	const unwrapped = unwrapApiEnvelope(raw);
	const parsed = visitPhotoProtocolResponseSchema.safeParse(unwrapped);
	if (parsed.success) return parsed.data.protocol;
	if (unwrapped !== raw) {
		const rawParsed = visitPhotoProtocolResponseSchema.safeParse(raw);
		if (rawParsed.success) return rawParsed.data.protocol;
	}
	throw new HttpResponseError(
		"Не удалось загрузить фотопротокол приёма. Неожиданный формат ответа сервера.",
		res.status,
	);
}
