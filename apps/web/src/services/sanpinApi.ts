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
	readJsonPayloadStrict,
	unwrapApiEnvelope,
} from "../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
	stripForbiddenAdminSecret,
} from "../lib/denteRequestHeaders";

export interface SanpinRequestOptions {
	readonly headers?: HeadersInit | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}

function buildSanpinReadHeaders(extra?: HeadersInit | undefined): Record<string, string> {
	return denteClinicalReadHeaders({
		Accept: "application/json",
		...stripForbiddenAdminSecret(extra),
	});
}

function buildSanpinMutationHeaders(
	extra?: HeadersInit | undefined,
	idempotencyKey?: string | undefined,
): Record<string, string> {
	const cleaned = stripForbiddenAdminSecret(extra);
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
	const raw = await readJsonPayloadStrict(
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
	const raw = await readJsonPayloadStrict(
		res,
		"Не удалось сохранить цикл автоклавирования",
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
	const raw = await readJsonPayloadStrict(
		res,
		"Не удалось зафиксировать цикл стерилизации",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}
