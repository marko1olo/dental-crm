/**
 * emrApi.ts — Единый типизированный HTTP-транспорт электронной медицинской карты и дневников (W12A SSOT).
 *
 * Инварианты:
 * - Авторизация строго через `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` (`staffToken || clinicToken`).
 * - Каждая мутация (`POST` / `PUT` / `PATCH` / `DELETE`) несёт RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Строгая проверка `res.ok`, безопасный JSON-разбор и `HttpResponseError` без немых `.catch(() => null/[])`.
 */

import { generateUuidV7 } from "@dental/shared";
import {
	HttpResponseError,
	isPlainRecord,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../lib/denteRequestHeaders";
import { resolveApiUrl } from "../lib/resolveApiUrl";
import { clientLogger } from "./logging/clientLogger";

export interface ClinicalRequestOptions {
	readonly signal?: AbortSignal | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly headers?: HeadersInit | undefined;
	readonly credentials?: RequestCredentials | undefined;
}

export function headersInitToRecord(init: HeadersInit | undefined): Record<string, string> {
	if (!init) return {};
	if (typeof Headers !== "undefined" && init instanceof Headers) {
		const out: Record<string, string> = {};
		init.forEach((value, key) => {
			out[key] = value;
		});
		return out;
	}
	if (Array.isArray(init)) {
		const out: Record<string, string> = {};
		for (const entry of init) {
			if (Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "string") {
				out[entry[0]] = entry[1];
			}
		}
		return out;
	}
	const out: Record<string, string> = {};
	for (const [key, value] of Object.entries(init)) {
		if (typeof value === "string") {
			out[key] = value;
		}
	}
	return out;
}

export function buildClinicalReadHeaders(extra?: HeadersInit | undefined): Record<string, string> {
	return denteClinicalReadHeaders({
		Accept: "application/json",
		...headersInitToRecord(extra),
	});
}

export function buildClinicalMutationHeaders(
	extra?: HeadersInit | undefined,
	idempotencyKey?: string | undefined,
	options?: { readonly omitJsonContentType?: boolean | undefined },
): Record<string, string> {
	const cleaned = headersInitToRecord(extra);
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
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, fallbackErrorMessage);
		throw new HttpResponseError(msg, res.status);
	}
	const text = typeof res.text === "function" ? await res.text() : "";
	if (text.trim().length > 0) {
		try {
			return JSON.parse(text);
		} catch (err: unknown) {
			clientLogger.warn(`[${logModule}] Некорректный JSON-ответ сервера`, err, { module: logModule });
			throw new HttpResponseError(`${fallbackErrorMessage}: некорректный JSON-ответ сервера`, res.status);
		}
	}
	if (typeof res.json === "function" && typeof res.text !== "function") {
		return res.json();
	}
	return null;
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

export async function fetchVisitDiaryByVisitIdApi(
	visitId: string,
	options?: ClinicalRequestOptions,
): Promise<{ id: string } | null> {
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
		return { id: diaryObj.id };
	}
	return null;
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
