/**
 * labOrdersApi.ts — Единый SSOT-транспорт нарядов зуботехнической лаборатории (H-57C).
 *
 * Консолидирует прямые fetch к:
 * - GET /api/lab/orders (список и фильтр по patientId)
 * - PATCH /api/lab/orders/:id/status (смена статуса, этапа и дат примерки)
 */

import { generateUuidV7 } from "@dental/shared";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../lib/denteRequestHeaders";

export interface LabOrdersRequestOptions {
	readonly headers?: HeadersInit | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly apiUrlPrefix?: string | undefined;
	readonly fetchImpl?: typeof fetch | undefined;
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

function buildLabUrl(path: string, apiUrlPrefix?: string | undefined): string {
	const prefix = apiUrlPrefix?.trim() ?? "";
	if (!prefix) return path;
	return `${prefix.replace(/\/+$/, "")}${path}`;
}

export async function fetchLabOrdersRequest(
	params?: { readonly patientId?: string | undefined },
	options?: LabOrdersRequestOptions,
): Promise<Response> {
	const fetchFn = options?.fetchImpl ?? globalThis.fetch;
	const patientId = params?.patientId?.trim();
	const query = patientId ? `?patientId=${encodeURIComponent(patientId)}` : "";
	const headers = options?.headers
		? denteClinicalReadHeaders(headersInitToRecord(options.headers))
		: denteClinicalReadHeaders();

	return fetchFn(buildLabUrl(`/api/lab/orders${query}`, options?.apiUrlPrefix), {
		method: "GET",
		headers,
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

export async function patchLabOrderStatusRequest(
	orderId: string,
	payload: Record<string, unknown>,
	options?: LabOrdersRequestOptions,
): Promise<Response> {
	const fetchFn = options?.fetchImpl ?? globalThis.fetch;
	const cleaned = headersInitToRecord(options?.headers);
	const resolvedKey =
		options?.idempotencyKey?.trim() ||
		cleaned["Idempotency-Key"]?.trim() ||
		generateUuidV7();
	const headers = denteClinicalMutationHeaders({
		"Content-Type": "application/json",
		...cleaned,
		"Idempotency-Key": resolvedKey,
	});

	return fetchFn(
		buildLabUrl(`/api/lab/orders/${encodeURIComponent(orderId)}/status`, options?.apiUrlPrefix),
		{
			method: "PATCH",
			headers,
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
}
