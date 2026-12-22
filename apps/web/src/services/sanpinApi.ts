/**
 * sanpinApi.ts — Единый типизированный HTTP-транспорт журнала стерилизации и автоклавирования.
 *
 * Инварианты:
 * - Авторизация строго через `denteClinicalReadHeaders` / `denteClinicalMutationHeaders`.
 * - Каждая мутация несёт RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Честный разбор ответа: строгая проверка `res.ok`, `unwrapApiEnvelope` и `readApiErrorMessage`.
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
import { clientLogger } from "./logging/clientLogger";

export interface SanpinRequestOptions {
	readonly headers?: HeadersInit | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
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

function buildSanpinReadHeaders(extra?: HeadersInit | undefined): Record<string, string> {
	return denteClinicalReadHeaders({
		Accept: "application/json",
		...headersInitToRecord(extra),
	});
}

function buildSanpinMutationHeaders(
	extra?: HeadersInit | undefined,
	idempotencyKey?: string | undefined,
): Record<string, string> {
	const cleaned = headersInitToRecord(extra);
	const resolvedKey =
		idempotencyKey?.trim() ||
		cleaned["Idempotency-Key"]?.trim() ||
		generateUuidV7();
	return denteClinicalMutationHeaders({
		Accept: "application/json",
		"Content-Type": "application/json",
		...cleaned,
		"Idempotency-Key": resolvedKey,
	});
}

async function readSanpinJsonStrict(
	res: Response,
	fallbackMessage: string,
): Promise<unknown> {
	if (!res.ok) {
		const message = await readApiErrorMessage(res, fallbackMessage);
		throw new HttpResponseError(message, res.status);
	}
	try {
		return await res.json();
	} catch (err: unknown) {
		clientLogger.warn("[sanpinApi] Некорректный JSON-ответ сервера", err, {
			module: "sanpinApi",
		});
		throw new HttpResponseError(
			`${fallbackMessage}: некорректный ответ сервера`,
			res.status,
		);
	}
}

export async function fetchSterilizationCyclesApi(
	params?: {
		readonly period?: string | undefined;
		readonly autoclaveId?: string | undefined;
		readonly search?: string | undefined;
	},
	options?: SanpinRequestOptions,
): Promise<Record<string, unknown>[]> {
	const qs = new URLSearchParams();
	if (params?.period) qs.set("period", params.period);
	if (params?.autoclaveId && params.autoclaveId !== "all") {
		qs.set("autoclaveId", params.autoclaveId);
	}
	if (params?.search?.trim()) qs.set("search", params.search.trim());
	const query = qs.toString();
	const res = await fetch(
		query ? `/api/sanpin/sterilization?${query}` : "/api/sanpin/sterilization",
		{
			method: "GET",
			headers: buildSanpinReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await readSanpinJsonStrict(
		res,
		"Не удалось загрузить журнал автоклавирования",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	if (!Array.isArray(unwrapped)) {
		throw new HttpResponseError(
			"Не удалось разобрать данные журнала автоклавирования",
			res.status,
		);
	}
	return unwrapped.filter((item): item is Record<string, unknown> =>
		isPlainRecord(item),
	);
}

export async function createSterilizationCycleApi(
	payload: Record<string, unknown>,
	options?: SanpinRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/sanpin/sterilization", {
		method: "POST",
		headers: buildSanpinMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readSanpinJsonStrict(
		res,
		"Не удалось сохранить цикл автоклавирования",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}

export async function createPsoQuickNormApi(
	payload: Record<string, unknown>,
	options?: SanpinRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/registers/pso/quick-norm", {
		method: "POST",
		headers: buildSanpinMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readSanpinJsonStrict(
		res,
		"Не удалось зафиксировать контроль очистки",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}

export async function createMedicalWasteQuickShiftBundleApi(
	payload: Record<string, unknown>,
	options?: SanpinRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/registers/medical-waste/quick-shift-bundle", {
		method: "POST",
		headers: buildSanpinMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readSanpinJsonStrict(
		res,
		"Не удалось зафиксировать отходы смены",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}

export async function createMedicalWasteEntryApi(
	payload: Record<string, unknown>,
	options?: SanpinRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/registers/medical-waste", {
		method: "POST",
		headers: buildSanpinMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readSanpinJsonStrict(
		res,
		"Не удалось сохранить запись движения отходов",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}

export async function createSterilizationQuickNormApi(
	payload: Record<string, unknown>,
	options?: SanpinRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/sanpin/sterilization/quick-norm", {
		method: "POST",
		headers: buildSanpinMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readSanpinJsonStrict(
		res,
		"Не удалось зафиксировать цикл стерилизации",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}
