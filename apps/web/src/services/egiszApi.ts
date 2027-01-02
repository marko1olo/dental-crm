/**
 * egiszApi.ts — Единый типизированный HTTP-транспорт подсистемы ЕГИСЗ / РЭМД.
 *
 * Инварианты:
 * - Авторизация строго через `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` (`staffToken || clinicToken`).
 * - Каждая мутация (`POST`) несёт RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Строгая проверка `res.ok` и разбор конверта через `unwrapApiEnvelope` / `readApiErrorMessage`.
 */

import { z } from "zod";
import { generateUuidV7, type EgiszRemdRegistrationReceipt } from "@dental/shared";
import {
	HttpResponseError,
	isPlainRecord,
	parseJsonEnvelope,
	readApiErrorMessage,
	sanitizeServerErrorMessage,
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

const EGISZ_OUTBOX_ENDPOINT = "/api/egisz/outbox";

export async function fetchEgiszOutboxRowsApi(
	options?: EgiszRequestOptions,
): Promise<unknown[]> {
	try {
		const res = await fetch(apiPath(EGISZ_OUTBOX_ENDPOINT), {
			method: "GET",
			headers: denteClinicalReadHeaders({ Accept: "application/json" }),
			...(options?.signal ? { signal: options.signal } : {}),
		});
		if (!res.ok) {
			const msg = await readApiErrorMessage(res, `Не удалось загрузить журнал ЕГИСЗ (${res.status})`);
			throw new HttpResponseError(msg, res.status);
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
		clientLogger.warn(`[egiszApi] Endpoint ${EGISZ_OUTBOX_ENDPOINT} failed:`, err);
		throw err instanceof Error ? err : new Error(String(err));
	}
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

export const egiszOutboxRetryItemSchema = z.object({
	outboxId: z.string().optional(),
	visitId: z.string().nullable().optional(),
	status: z.string(),
	transactionId: z.string().optional(),
	error: z.string().optional(),
});

export const egiszOutboxRetryResponseSchema = z.object({
	success: z.boolean(),
	item: egiszOutboxRetryItemSchema.optional(),
	message: z.string().optional(),
});

export type EgiszOutboxRetryResponse = z.infer<typeof egiszOutboxRetryResponseSchema>;

export async function retryEgiszOutboxItemApi(
	outboxId: string,
	options?: EgiszRequestOptions,
): Promise<EgiszOutboxRetryResponse> {
	const trimmedId = outboxId.trim();
	if (!EGISZ_UUID_RE.test(trimmedId)) {
		throw new HttpResponseError(
			"Повторная отправка недоступна — выберите документ, сохранённый в очереди отправки.",
			400,
		);
	}
	const fallback =
		"Не удалось повторить отправку документа в ЕГИСЗ — запись сохранена в журнале. Повторите попытку позже.";
	const res = await fetch(
		apiPath(`/api/egisz/outbox/${encodeURIComponent(trimmedId)}/retry`),
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				Accept: "application/json",
				"Content-Type": "application/json",
				"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
			}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		await throwCleanHttpError(res, fallback);
	}
	return parseJsonEnvelope(res, egiszOutboxRetryResponseSchema, fallback);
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

const EGISZ_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const egiszOperatorSignatureSchema = z.object({
	operatorName: z.string(),
	serviceEndpoint: z.string(),
	tspTimestamp: z.string(),
	verificationStatus: z.enum(["VERIFIED_VALID", "pending_gateway"]),
});

export const egiszRemdReceiptSchema = z.object({
	receiptId: z.string().nullable(),
	remdDocumentId: z.string(),
	remdTransactionId: z.string(),
	docTypeNsiCode: z.string(),
	docTypeTitle: z.string(),
	clinicOid: z.string(),
	organizationId: z.string(),
	patientId: z.string(),
	patientSnils: z.string().nullable().optional(),
	visitId: z.string(),
	documentId: z.string().nullable().optional(),
	registeredAt: z.string(),
	payloadHashSha256: z.string(),
	doctorCertSerial: z.string(),
	doctorCertSubject: z.string(),
	moCertSerial: z.string().nullable().optional(),
	operatorSignature: egiszOperatorSignatureSchema,
	receiptVersion: z.literal("1.0"),
	issuedAt: z.string(),
});

const egiszOutboxReceiptEnvelopeSchema = z.object({
	ok: z.boolean().optional(),
	receipt: egiszRemdReceiptSchema,
});

export const egiszSyncStatusResponseSchema = z.object({
	success: z.boolean().optional(),
	updatedCount: z.number().int().nonnegative(),
});

export const egiszQueueStatusSchema = z.object({
	organizationId: z.string(),
	queuedCount: z.number().int().nonnegative(),
	readyCount: z.number().int().nonnegative(),
	sendingCount: z.number().int().nonnegative(),
	registeredCount: z.number().int().nonnegative(),
	failedCount: z.number().int().nonnegative(),
	rejectedCount: z.number().int().nonnegative(),
	nextAttemptAt: z.string().nullable(),
	checkedAt: z.string(),
});

const egiszQueueStatusEnvelopeSchema = z.object({
	success: z.boolean().optional(),
	status: egiszQueueStatusSchema,
});

export type EgiszQueueHealthSummary = z.infer<typeof egiszQueueStatusSchema>;

async function throwCleanHttpError(res: Response, fallback: string): Promise<never> {
	const rawMessage = await readApiErrorMessage(res, fallback);
	const cleanMessage = sanitizeServerErrorMessage(rawMessage, fallback);
	throw new HttpResponseError(cleanMessage, res.status);
}

/**
 * Fetches the formal REMD registration receipt for an outbox entry.
 */
export async function fetchEgiszOutboxReceipt(
	outboxId: string,
	options?: EgiszRequestOptions,
): Promise<EgiszRemdRegistrationReceipt> {
	const trimmedId = outboxId.trim();
	if (!EGISZ_UUID_RE.test(trimmedId)) {
		throw new HttpResponseError(
			"Квитанция пока недоступна — выберите документ, сохранённый в очереди отправки.",
			400,
		);
	}
	const fallback = "Не удалось загрузить квитанцию РЭМД — повторите попытку позже.";
	const res = await fetch(apiPath(`/api/egisz/outbox/${encodeURIComponent(trimmedId)}/receipt`), {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		if (res.status === 404) {
			throw new HttpResponseError(
				"Квитанция ещё не сформирована — документ пока не зарегистрирован в Минздраве.",
				404,
			);
		}
		await throwCleanHttpError(res, fallback);
	}
	const parsed = await parseJsonEnvelope(res, egiszOutboxReceiptEnvelopeSchema, fallback);
	return parsed.receipt;
}

/**
 * Triggers server-side synchronization of in-flight REMD document statuses.
 */
export async function syncEgiszOutboxStatus(
	options?: EgiszRequestOptions,
): Promise<{ readonly updatedCount: number }> {
	const fallback = "Не удалось проверить статусы отправки в РЭМД — повторите попытку позже.";
	const res = await fetch(apiPath("/api/egisz/outbox/sync-status"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		await throwCleanHttpError(res, fallback);
	}
	const parsed = await parseJsonEnvelope(res, egiszSyncStatusResponseSchema, fallback);
	return { updatedCount: parsed.updatedCount };
}

/**
 * Reads aggregated queue status counters for the EGISZ outbox.
 */
export async function fetchEgiszOutboxStatus(
	options?: EgiszRequestOptions,
): Promise<EgiszQueueHealthSummary> {
	const fallback = "Не удалось получить состояние очереди отправки ЕГИСЗ.";
	const res = await fetch(apiPath("/api/egisz/outbox/status"), {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		await throwCleanHttpError(res, fallback);
	}
	const parsed = await parseJsonEnvelope(res, egiszQueueStatusEnvelopeSchema, fallback);
	return parsed.status;
}

export const egiszN3StatusSchema = z
	.object({
		ok: z.boolean().optional(),
		configured: z.boolean(),
		source: z.string().optional(),
		isVipnetChannelActive: z.boolean().optional(),
		clinicOid: z.string().nullable().optional(),
		idLpu: z.string().nullable().optional(),
		authGuidMasked: z.string().nullable().optional(),
		eventLogTokenMasked: z.string().nullable().optional(),
		message: z.string().optional(),
	})
	.passthrough();
export type EgiszN3Status = z.infer<typeof egiszN3StatusSchema>;

export interface SaveEgiszN3ConfigInput {
	readonly authGuid?: string | undefined;
	readonly idLpu?: string | undefined;
	readonly clinicOid?: string | undefined;
	readonly eventLogToken?: string | undefined;
	readonly isVipnetChannelActive?: boolean | undefined;
}

/**
 * GET /api/egisz/n3health/status
 */
export async function fetchEgiszN3StatusApi(
	options?: EgiszRequestOptions,
): Promise<EgiszN3Status> {
	const fallback = "Не удалось проверить состояние шлюза N3.Health.";
	const res = await fetch(apiPath("/api/egisz/n3health/status"), {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		await throwCleanHttpError(res, fallback);
	}
	return parseJsonEnvelope(res, egiszN3StatusSchema, fallback);
}

/**
 * POST /api/egisz/n3health/config
 */
export async function saveEgiszN3ConfigApi(
	input: SaveEgiszN3ConfigInput,
	options?: EgiszRequestOptions,
): Promise<Record<string, unknown>> {
	const fallback = "Не удалось сохранить параметры подключения N3.Health.";
	const res = await fetch(apiPath("/api/egisz/n3health/config"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		}),
		body: JSON.stringify(input),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		await throwCleanHttpError(res, fallback);
	}
	return parseJsonEnvelope(res, z.record(z.string(), z.unknown()), fallback);
}

export interface EgiszHttpRawResult {
	readonly ok: boolean;
	readonly status: number;
	readonly payload: unknown;
}

/**
 * GET /api/clinical/egisz/integration-status
 * Returns raw status + unwrapped envelope so callers distinguish 404/401/500/unreadable honestly.
 */
export async function fetchEgiszIntegrationStatusRawApi(
	options?: EgiszRequestOptions & { readonly headers?: HeadersInit | undefined },
): Promise<EgiszHttpRawResult> {
	const headers = options?.headers ?? denteClinicalReadHeaders({ Accept: "application/json" });
	const res = await fetch(apiPath("/api/clinical/egisz/integration-status"), {
		method: "GET",
		headers,
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		return { ok: false, status: res.status, payload: null };
	}
	const rawPayload: unknown = await res.json();
	return { ok: true, status: res.status, payload: unwrapApiEnvelope(rawPayload) };
}

/**
 * GET /api/egisz/logs/:patientId
 * Returns raw status + unwrapped envelope without leaking non-OK bodies into UI text.
 */
export async function fetchEgiszPatientLogsRawApi(
	patientId: string,
	options?: EgiszRequestOptions & { readonly headers?: HeadersInit | undefined },
): Promise<EgiszHttpRawResult> {
	const trimmedPatientId = patientId.trim();
	const headers = options?.headers ?? denteClinicalReadHeaders({ Accept: "application/json" });
	const res = await fetch(apiPath(`/api/egisz/logs/${encodeURIComponent(trimmedPatientId)}`), {
		method: "GET",
		headers,
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		return { ok: false, status: res.status, payload: null };
	}
	const rawPayload: unknown = await res.json();
	return { ok: true, status: res.status, payload: unwrapApiEnvelope(rawPayload) };
}

/**
 * POST /api/egisz/send
 * Returns raw HTTP outcome without leaking server error text before status classification.
 */
export async function sendEgiszVisitRawApi(
	input: { readonly patientId: string; readonly visitId: string },
	options?: EgiszRequestOptions & { readonly headers?: HeadersInit | undefined },
): Promise<{ readonly ok: boolean; readonly status: number }> {
	const baseHeaders = options?.headers
		? new Headers(options.headers)
		: new Headers(denteClinicalMutationHeaders({ "Content-Type": "application/json" }));
	if (!baseHeaders.has("Content-Type")) {
		baseHeaders.set("Content-Type", "application/json");
	}
	if (!baseHeaders.has("Idempotency-Key")) {
		baseHeaders.set("Idempotency-Key", options?.idempotencyKey?.trim() || generateUuidV7());
	}
	const res = await fetch(apiPath("/api/egisz/send"), {
		method: "POST",
		headers: baseHeaders,
		body: JSON.stringify({ patientId: input.patientId, visitId: input.visitId }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return { ok: res.ok, status: res.status };
}

/**
 * GET /api/egisz/visits/:visitId/cda
 */
export async function fetchEgiszVisitCdaApi(
	visitId: string,
	options?: EgiszRequestOptions,
): Promise<string> {
	const trimmed = visitId.trim();
	if (!EGISZ_UUID_RE.test(trimmed)) {
		throw new HttpResponseError(
			"Выберите сохранённый приём для выгрузки медицинского документа.",
			400,
		);
	}
	const fallback = "Не удалось сформировать электронный документ приёма.";
	const res = await fetch(
		apiPath(`/api/egisz/visits/${encodeURIComponent(trimmed)}/cda`),
		{
			method: "GET",
			headers: denteClinicalReadHeaders({ Accept: "application/xml, text/xml" }),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		await throwCleanHttpError(res, fallback);
	}
	return res.text();
}
