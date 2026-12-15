/**
 * egiszApi.ts — Единый типизированный HTTP-транспорт подсистемы ЕГИСЗ / РЭМД.
 *
 * Инварианты:
 * - Авторизация строго через `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` (`staffToken || clinicToken`).
 * - Каждая мутация (`POST`) несёт RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Строгая проверка `res.ok` и разбор конверта через `unwrapApiEnvelope` / `readApiErrorMessage`.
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

function apiPath(path: string): string {
	return typeof window !== "undefined" ? resolveApiUrl(path) : path;
}

export interface EgiszRequestOptions {
	readonly signal?: AbortSignal | undefined;
	readonly idempotencyKey?: string | undefined;
}

const EGISZ_JOURNAL_ENDPOINTS = [
	"/api/egisz/journal",
	"/api/egisz/outbox",
	"/api/clinical/egisz/outbox",
] as const;

export async function fetchEgiszOutboxRowsApi(
	options?: EgiszRequestOptions,
): Promise<unknown[]> {
	let lastError: Error | null = null;
	for (const endpoint of EGISZ_JOURNAL_ENDPOINTS) {
		try {
			const res = await fetch(apiPath(endpoint), {
				method: "GET",
				headers: denteClinicalReadHeaders({ Accept: "application/json" }),
				...(options?.signal ? { signal: options.signal } : {}),
			});
			if (!res.ok) {
				if (res.status !== 404) {
					const msg = await readApiErrorMessage(res, `Ошибка загрузки журнала ЕГИСЗ (${res.status})`);
					lastError = new HttpResponseError(msg, res.status);
				}
				continue;
			}
			const rawPayload: unknown = await res.json();
			const payload = unwrapApiEnvelope(rawPayload);
			if (Array.isArray(payload)) {
				return payload;
			}
			if (isPlainRecord(payload) && Array.isArray(payload.items)) {
				return payload.items;
			}
			return [];
		} catch (err: unknown) {
			const normalized = err instanceof Error ? err : new Error(String(err));
			lastError = normalized;
			clientLogger.warn(`[egiszApi] Endpoint ${endpoint} failed:`, err);
		}
	}
	if (lastError) {
		throw lastError;
	}
	return [];
}

export async function dispatchEgiszOutboxApi(
	options?: EgiszRequestOptions,
): Promise<void> {
	const res = await fetch(apiPath("/api/egisz/outbox/dispatch"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, `Ошибка сервера (${res.status})`);
		throw new HttpResponseError(msg, res.status);
	}
}

export interface SubmitEgiszPackageResponse {
	readonly regNumber: string | null;
	readonly transactionId: string | null;
	readonly outboxId: string | null;
}

export async function submitEgiszPackageApi(
	packageBody: Record<string, unknown>,
	options?: EgiszRequestOptions,
): Promise<SubmitEgiszPackageResponse> {
	const res = await fetch(apiPath("/api/egisz/packages"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		}),
		body: JSON.stringify(packageBody),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(
			res,
			`Шлюз РЭМД ЕГИСЗ вернул ошибку (${res.status} ${res.statusText})`,
		);
		throw new HttpResponseError(msg, res.status);
	}

	const rawOk: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(rawOk);
	const dataObj = isPlainRecord(unwrapped)
		? unwrapped
		: isPlainRecord(rawOk)
			? rawOk
			: null;

	const regNumber =
		dataObj && typeof dataObj.regNumber === "string" ? dataObj.regNumber : null;
	const transactionId =
		dataObj && typeof dataObj.transactionId === "string" ? dataObj.transactionId : null;
	const outboxId =
		dataObj && typeof dataObj.outboxId === "string" ? dataObj.outboxId : null;

	return { regNumber, transactionId, outboxId };
}
