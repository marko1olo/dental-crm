/**
 * marketingApi.ts — Единый типизированный HTTP-транспорт модуля маркетинга, акций и ROMI.
 *
 * Инварианты:
 * - Авторизация строго через `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` (`staffToken || clinicToken`).
 * - Каждая мутация (`POST` / `PATCH`) несёт RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Строгая проверка `res.ok`, безопасный JSON-разбор через `unwrapApiEnvelope` / `parseJsonEnvelope` + Zod.
 */

import {
	type AdvertisingChannelInput,
	advertisingChannelInputSchema,
	generateUuidV7,
} from "@dental/shared";
import { z } from "zod";
import {
	buildExportHttpError,
	HttpResponseError,
	isPlainRecord,
	parseContentDispositionFilename,
	parseJsonEnvelope,
	readApiErrorMessage,
	unwrapApiEnvelope,
	type ExportStreamResult,
} from "../lib/apiResponseHandler";
import {
	denteAdminSecretHeaderName,
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../lib/denteRequestHeaders";
import { resolveApiUrl } from "../lib/resolveApiUrl";

function apiPath(path: string): string {
	return typeof window !== "undefined" ? resolveApiUrl(path) : path;
}
import type { MarketingPromo } from "../components/marketing/marketingTypes";

export interface MarketingRequestOptions {
	readonly signal?: AbortSignal | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly extraHeaders?: Record<string, string> | undefined;
}

const romiChannelsResponseSchema = z.object({
	channels: z.array(advertisingChannelInputSchema).optional(),
});

const selfBookingChannelDtoSchema = z.object({
	key: z.string(),
	nameRu: z.string().nullable().optional(),
	categoryRu: z.string().nullable().optional(),
	viewsCount: z.union([z.number(), z.string()]).nullable().optional(),
	slotSelectedCount: z.union([z.number(), z.string()]).nullable().optional(),
	bookingsCount: z.union([z.number(), z.string()]).nullable().optional(),
	attendedCount: z.union([z.number(), z.string()]).nullable().optional(),
	noShowCount: z.union([z.number(), z.string()]).nullable().optional(),
	paidPatientsCount: z.union([z.number(), z.string()]).nullable().optional(),
	revenueKopecks: z.union([z.number(), z.string()]).nullable().optional(),
	spentKopecks: z.union([z.number(), z.string()]).nullable().optional(),
});

const marketingAttributionPayloadSchema = z.object({
	selfBookingChannels: z.array(selfBookingChannelDtoSchema).optional(),
	telephonyAdminFunnel: z.record(z.string(), z.unknown()).optional(),
	summary: z
		.object({
			onlineSharePercent: z.number().optional(),
			adminSharePercent: z.number().optional(),
		})
		.optional(),
});

export type MarketingAttributionPayload = z.infer<typeof marketingAttributionPayloadSchema>;

const cohortSegmentItemSchema = z.object({
	id: z.string(),
	name: z.string(),
	count: z.number(),
	description: z.string(),
	revenueKopecks: z.number().optional(),
});

const marketingCohortSegmentsPayloadSchema = z.object({
	segments: z.array(cohortSegmentItemSchema).optional(),
	rfm: z
		.object({
			vipCount: z.number().optional(),
			loyalCount: z.number().optional(),
			sleepingCount: z.number().optional(),
		})
		.optional(),
});

export type MarketingCohortSegmentsPayload = z.infer<typeof marketingCohortSegmentsPayloadSchema>;

function isMarketingPromo(value: unknown): value is MarketingPromo {
	return (
		isPlainRecord(value) &&
		typeof value.id === "string" &&
		typeof value.title === "string" &&
		typeof value.promoCode === "string" &&
		(value.status === "active" || value.status === "archived")
	);
}

interface TemplateListPayload {
	readonly templates?: Array<{ id: string; title: string; channel: string }> | undefined;
}

function isTemplateListPayload(value: unknown): value is TemplateListPayload {
	if (!isPlainRecord(value)) return false;
	if (value.templates === undefined) return true;
	return (
		Array.isArray(value.templates) &&
		value.templates.every(
			(t) =>
				isPlainRecord(t) &&
				typeof t.id === "string" &&
				typeof t.title === "string" &&
				typeof t.channel === "string",
		)
	);
}

interface CreatedTemplatePayload {
	readonly template?: { id: string } | undefined;
}

function isCreatedTemplatePayload(value: unknown): value is CreatedTemplatePayload {
	if (!isPlainRecord(value)) return false;
	if (value.template === undefined) return true;
	return isPlainRecord(value.template) && typeof value.template.id === "string";
}

interface CreatedCampaignPayload {
	readonly campaign?: { id: string } | undefined;
}

function isCreatedCampaignPayload(value: unknown): value is CreatedCampaignPayload {
	if (!isPlainRecord(value)) return false;
	if (value.campaign === undefined) return true;
	return isPlainRecord(value.campaign) && typeof value.campaign.id === "string";
}

export interface LaunchCampaignApiResponse {
	readonly queued?: number | undefined;
	readonly alreadyQueued?: number | undefined;
	readonly matched?: number | undefined;
	readonly message?: string | undefined;
}

function isLaunchResponsePayload(value: unknown): value is LaunchCampaignApiResponse {
	if (!isPlainRecord(value)) return false;
	const numOrUndef = (v: unknown) => v === undefined || typeof v === "number";
	return (
		numOrUndef(value.queued) &&
		numOrUndef(value.alreadyQueued) &&
		numOrUndef(value.matched) &&
		(value.message === undefined || typeof value.message === "string")
	);
}

export async function postMarketingOutboxResponseApi(
	payload: unknown,
	options?: MarketingRequestOptions,
): Promise<Response> {
	return fetch(apiPath("/api/communications/outbox"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			...options?.extraHeaders,
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		}),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

export async function createMarketingOutboxRawApi(
	payload: unknown,
	options?: MarketingRequestOptions,
): Promise<unknown> {
	const res = await postMarketingOutboxResponseApi(payload, options);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, `HTTP ${res.status}`);
		throw new HttpResponseError(msg, res.status);
	}
	const text = await res.text();
	if (!text.trim()) return { ok: true };
	const contentType = res.headers.get("content-type") ?? "";
	if (
		contentType.includes("application/json") ||
		text.trim().startsWith("{") ||
		text.trim().startsWith("[")
	) {
		const raw: unknown = JSON.parse(text);
		return unwrapApiEnvelope(raw);
	}
	return { ok: true };
}

export async function sendMarketingOutboxTestApi(
	payload: {
		readonly channel: string;
		readonly intent: string;
		readonly scope: string;
		readonly recipientAddress: string;
		readonly body: string;
		readonly dedupeKey: string;
	},
	options?: MarketingRequestOptions,
): Promise<void> {
	await createMarketingOutboxRawApi(payload, options);
}

export async function fetchMarketingTemplatesApi(
	options?: MarketingRequestOptions,
): Promise<Array<{ id: string; title: string; channel: string }> | null> {
	const res = await fetch(apiPath("/api/communications/templates"), {
		method: "GET",
		headers: denteClinicalReadHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			...options?.extraHeaders,
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		return null;
	}
	const parsed = await parseJsonEnvelope(
		res,
		isTemplateListPayload,
		"Не удалось разобрать шаблоны рассылки",
	);
	return parsed.templates ?? [];
}

export async function postMarketingTemplateResponseApi(
	payload: unknown,
	options?: MarketingRequestOptions,
): Promise<Response> {
	return fetch(apiPath("/api/communications/templates"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			...options?.extraHeaders,
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		}),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

export async function createMarketingTemplateRawApi(
	payload: unknown,
	options?: MarketingRequestOptions,
): Promise<unknown> {
	const res = await postMarketingTemplateResponseApi(payload, options);
	if (!res.ok) {
		const msg = await readApiErrorMessage(
			res,
			"Не удалось подготовить шаблон сообщения для выбранного канала",
		);
		throw new HttpResponseError(msg, res.status);
	}
	const raw: unknown = await res.json();
	return unwrapApiEnvelope(raw);
}

export async function createMarketingTemplateApi(
	payload: {
		readonly title: string;
		readonly channel: string;
		readonly intent: string;
		readonly body: string;
		readonly isActive: boolean;
	},
	options?: MarketingRequestOptions,
): Promise<string> {
	const unwrapped = await createMarketingTemplateRawApi(payload, options);
	if (!isCreatedTemplatePayload(unwrapped) || !unwrapped.template?.id) {
		throw new Error("Не удалось подготовить шаблон сообщения для выбранного канала");
	}
	return unwrapped.template.id;
}

export async function postMarketingCampaignResponseApi(
	payload: unknown,
	options?: MarketingRequestOptions,
): Promise<Response> {
	return fetch(apiPath("/api/communications/campaigns"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			...options?.extraHeaders,
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		}),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

export async function createMarketingCampaignRawApi(
	payload: unknown,
	options?: MarketingRequestOptions,
): Promise<unknown> {
	const res = await postMarketingCampaignResponseApi(payload, options);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось создать кампанию рассылки");
		throw new HttpResponseError(msg, res.status);
	}
	const raw: unknown = await res.json();
	return unwrapApiEnvelope(raw);
}

export async function createMarketingCampaignApi(
	payload: {
		readonly title: string;
		readonly templateId: string;
		readonly scope: string;
		readonly criteria: Record<string, unknown>;
	},
	options?: MarketingRequestOptions,
): Promise<string> {
	const unwrapped = await createMarketingCampaignRawApi(payload, options);
	if (!isCreatedCampaignPayload(unwrapped) || !unwrapped.campaign?.id) {
		throw new Error("Сервер не вернул идентификатор созданной кампании");
	}
	return unwrapped.campaign.id;
}

export async function launchMarketingCampaignApi(
	campaignId: string,
	options?: MarketingRequestOptions,
): Promise<LaunchCampaignApiResponse> {
	const res = await fetch(
		apiPath(`/api/communications/campaigns/${encodeURIComponent(campaignId)}/launch`),
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				Accept: "application/json",
				"Content-Type": "application/json",
				...options?.extraHeaders,
				"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
			}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось запустить кампанию рассылки");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(
		res,
		isLaunchResponsePayload,
		"Не удалось разобрать результат запуска кампании",
	);
}

export async function fetchMarketingPromosApi(
	options?: MarketingRequestOptions,
): Promise<MarketingPromo[]> {
	const res = await fetch(apiPath("/api/marketing/promos"), {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, `HTTP ${res.status}`);
		throw new HttpResponseError(msg, res.status);
	}
	const raw: unknown = await res.json();
	const payload = unwrapApiEnvelope(raw);
	return isPlainRecord(payload) && Array.isArray(payload.promos)
		? payload.promos.filter(isMarketingPromo)
		: [];
}

export async function toggleMarketingPromoStatusApi(
	promoId: string,
	status: MarketingPromo["status"],
	options?: MarketingRequestOptions,
): Promise<void> {
	const res = await fetch(
		apiPath(`/api/marketing/promos/${encodeURIComponent(promoId)}/status`),
		{
			method: "PATCH",
			headers: denteClinicalMutationHeaders({
				Accept: "application/json",
				"Content-Type": "application/json",
				"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
			}),
			body: JSON.stringify({ status }),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, `HTTP ${res.status}`);
		throw new HttpResponseError(msg, res.status);
	}
}

export async function createMarketingPromoApi(
	newPromo: MarketingPromo,
	options?: MarketingRequestOptions,
): Promise<void> {
	const res = await fetch(apiPath("/api/marketing/promos"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		}),
		body: JSON.stringify(newPromo),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, `HTTP ${res.status}`);
		throw new HttpResponseError(msg, res.status);
	}
}

export async function fetchMarketingRomiChannelsApi(
	options?: MarketingRequestOptions,
): Promise<AdvertisingChannelInput[] | null> {
	const res = await fetch(apiPath("/api/marketing/romi"), {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, `HTTP ${res.status}`);
		throw new HttpResponseError(msg, res.status);
	}
	const parsed = await parseJsonEnvelope(
		res,
		romiChannelsResponseSchema,
		"Ошибка чтения каналов ROMI",
	);
	return Array.isArray(parsed.channels) ? parsed.channels : null;
}

export async function saveMarketingRomiCampaignsApi(
	channels: readonly AdvertisingChannelInput[],
	options?: MarketingRequestOptions,
): Promise<void> {
	const res = await fetch(apiPath("/api/marketing/campaigns"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		}),
		body: JSON.stringify({ channels, campaigns: channels }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, `HTTP ${res.status}`);
		throw new HttpResponseError(msg, res.status);
	}
}

export async function fetchMarketingAttributionApi(
	period?: string,
	options?: MarketingRequestOptions,
): Promise<MarketingAttributionPayload> {
	const qs = period ? `?period=${encodeURIComponent(period)}` : "";
	const res = await fetch(apiPath(`/api/marketing/attribution${qs}`), {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, `HTTP ${res.status}`);
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(
		res,
		marketingAttributionPayloadSchema,
		"Ошибка чтения статистики атрибуции",
	);
}

export async function fetchMarketingCohortSegmentsApi(
	options?: MarketingRequestOptions,
): Promise<MarketingCohortSegmentsPayload> {
	const res = await fetch(apiPath("/api/marketing/cohort-segments"), {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, `HTTP ${res.status}`);
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(
		res,
		marketingCohortSegmentsPayloadSchema,
		"Ошибка чтения сегментов базы",
	);
}

function stripForbiddenAdminHeader(
	headers: Record<string, string> | undefined,
): Record<string, string> {
	if (!headers) return {};
	const clean: Record<string, string> = {};
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() === denteAdminSecretHeaderName) continue;
		clean[key] = value;
	}
	return clean;
}

export async function exportLeadsStream(
	format: "csv" | "json" = "csv",
	options?: MarketingRequestOptions,
): Promise<ExportStreamResult> {
	const accept = format === "csv" ? "text/csv" : "application/json";
	const query = `?format=${encodeURIComponent(format)}`;
	const res = await fetch(apiPath(`/api/export/leads${query}`), {
		method: "GET",
		headers: denteClinicalReadHeaders({
			Accept: accept,
			...stripForbiddenAdminHeader(options?.extraHeaders),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		throw await buildExportHttpError(
			res,
			"списка лидов",
			"Не удалось выгрузить список лидов",
		);
	}
	const contentType = res.headers.get("content-type") ?? accept;
	const filename = parseContentDispositionFilename(
		res.headers.get("content-disposition"),
		`leads-export.${format}`,
	);
	const dlpSha256 = res.headers.get("x-dlp-export-sha256") ?? undefined;
	return {
		stream: res.body,
		filename,
		contentType,
		...(dlpSha256 ? { dlpSha256 } : {}),
		response: res,
	};
}

// ─── Online booking funnel, reports, persisted ROMI & leads analytics ───────

const genericMarketingRecordSchema = z.record(z.string(), z.unknown());

const persistedRomiChannelsResponseSchema = z
	.object({
		success: z.boolean().optional(),
		organizationId: z.string().optional(),
		channels: z.array(advertisingChannelInputSchema),
	})
	.passthrough();

const leadStageHistoryListSchema = z.array(z.record(z.string(), z.unknown()));

function buildMarketingPeriodQuery(params?: {
	readonly period?: string | undefined;
	readonly from?: string | undefined;
	readonly to?: string | undefined;
	readonly limit?: number | undefined;
}): string {
	const sp = new URLSearchParams();
	if (params?.period?.trim()) sp.set("period", params.period.trim());
	if (params?.from?.trim()) sp.set("from", params.from.trim());
	if (params?.to?.trim()) sp.set("to", params.to.trim());
	if (params?.limit !== undefined) sp.set("limit", String(params.limit));
	const qs = sp.toString();
	return qs ? `?${qs}` : "";
}

export async function fetchMarketingOnlineBookingFunnelApi(
	params?: {
		readonly period?: string | undefined;
		readonly from?: string | undefined;
		readonly to?: string | undefined;
		readonly limit?: number | undefined;
	},
	options?: MarketingRequestOptions,
): Promise<Record<string, unknown>> {
	const qs = buildMarketingPeriodQuery(params);
	const res = await fetch(apiPath(`/api/marketing/online-booking/funnel${qs}`), {
		method: "GET",
		headers: denteClinicalReadHeaders({
			Accept: "application/json",
			...stripForbiddenAdminHeader(options?.extraHeaders),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось загрузить воронку онлайн-записи");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(
		res,
		genericMarketingRecordSchema,
		"Некорректный ответ воронки онлайн-записи",
	);
}

export async function fetchMarketingReportsApi(
	params?: {
		readonly period?: string | undefined;
		readonly from?: string | undefined;
		readonly to?: string | undefined;
	},
	options?: MarketingRequestOptions,
): Promise<Record<string, unknown>> {
	const qs = buildMarketingPeriodQuery(params);
	const res = await fetch(apiPath(`/api/marketing/reports${qs}`), {
		method: "GET",
		headers: denteClinicalReadHeaders({
			Accept: "application/json",
			...stripForbiddenAdminHeader(options?.extraHeaders),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось загрузить отчёты по маркетингу");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(
		res,
		genericMarketingRecordSchema,
		"Некорректный ответ отчётов по маркетингу",
	);
}

export async function fetchMarketingRomiChannelsPersistedApi(
	options?: MarketingRequestOptions,
): Promise<AdvertisingChannelInput[]> {
	const res = await fetch(apiPath("/api/marketing/romi-channels"), {
		method: "GET",
		headers: denteClinicalReadHeaders({
			Accept: "application/json",
			...stripForbiddenAdminHeader(options?.extraHeaders),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось загрузить рекламные каналы");
		throw new HttpResponseError(msg, res.status);
	}
	const parsed = await parseJsonEnvelope(
		res,
		persistedRomiChannelsResponseSchema,
		"Некорректный ответ рекламных каналов",
	);
	return parsed.channels;
}

export async function saveMarketingRomiChannelsPersistedApi(
	channels: readonly AdvertisingChannelInput[],
	options?: MarketingRequestOptions,
): Promise<AdvertisingChannelInput[]> {
	const res = await fetch(apiPath("/api/marketing/romi-channels"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			...stripForbiddenAdminHeader(options?.extraHeaders),
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		}),
		body: JSON.stringify({ channels }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось сохранить рекламные каналы");
		throw new HttpResponseError(msg, res.status);
	}
	const parsed = await parseJsonEnvelope(
		res,
		persistedRomiChannelsResponseSchema,
		"Некорректный ответ сохранения рекламных каналов",
	);
	return parsed.channels;
}

export async function resetMarketingRomiChannelsPersistedApi(
	options?: MarketingRequestOptions,
): Promise<AdvertisingChannelInput[]> {
	const res = await fetch(apiPath("/api/marketing/romi-channels/reset"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			...stripForbiddenAdminHeader(options?.extraHeaders),
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		}),
		body: JSON.stringify({}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось сбросить настройки рекламных каналов");
		throw new HttpResponseError(msg, res.status);
	}
	const parsed = await parseJsonEnvelope(
		res,
		persistedRomiChannelsResponseSchema,
		"Некорректный ответ сброса рекламных каналов",
	);
	return parsed.channels;
}

export async function fetchLeadPipelineMetricsApi(
	options?: MarketingRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch(apiPath("/api/leads/pipeline-metrics"), {
		method: "GET",
		headers: denteClinicalReadHeaders({
			Accept: "application/json",
			...stripForbiddenAdminHeader(options?.extraHeaders),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось загрузить показатели воронки обращений");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(
		res,
		genericMarketingRecordSchema,
		"Некорректный ответ показателей воронки обращений",
	);
}

export async function fetchLeadStageHistoryApi(
	leadId: string,
	options?: MarketingRequestOptions,
): Promise<Array<Record<string, unknown>>> {
	const trimmedId = leadId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор обращения.", 400);
	}
	const res = await fetch(
		apiPath(`/api/leads/${encodeURIComponent(trimmedId)}/stage-history`),
		{
			method: "GET",
			headers: denteClinicalReadHeaders({
				Accept: "application/json",
				...stripForbiddenAdminHeader(options?.extraHeaders),
			}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось загрузить историю этапов обращения");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(
		res,
		leadStageHistoryListSchema,
		"Некорректный ответ истории этапов обращения",
	);
}

export interface TransitionLeadStagePayload {
	readonly toStage: string;
	readonly notes?: string | null | undefined;
	readonly priority?: string | undefined;
	readonly clinicalTags?: readonly string[] | undefined;
	readonly assignedDoctorId?: string | null | undefined;
	readonly reason?: string | null | undefined;
	readonly dropReason?: string | null | undefined;
}

export async function transitionLeadStageApi(
	leadId: string,
	payload: TransitionLeadStagePayload,
	options?: MarketingRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedId = leadId.trim();
	const toStage = payload.toStage.trim();
	if (!trimmedId || !toStage) {
		throw new HttpResponseError("Укажите обращение и целевой этап.", 400);
	}
	const res = await fetch(
		apiPath(`/api/leads/${encodeURIComponent(trimmedId)}/stage`),
		{
			method: "PATCH",
			headers: denteClinicalMutationHeaders({
				Accept: "application/json",
				"Content-Type": "application/json",
				...stripForbiddenAdminHeader(options?.extraHeaders),
				"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
			}),
			body: JSON.stringify({
				toStage,
				...(payload.notes !== undefined ? { notes: payload.notes } : {}),
				...(payload.priority !== undefined ? { priority: payload.priority } : {}),
				...(payload.clinicalTags !== undefined
					? { clinicalTags: [...payload.clinicalTags] }
					: {}),
				...(payload.assignedDoctorId !== undefined
					? { assignedDoctorId: payload.assignedDoctorId }
					: {}),
				...(payload.reason !== undefined ? { reason: payload.reason } : {}),
				...(payload.dropReason !== undefined ? { dropReason: payload.dropReason } : {}),
			}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось перевести обращение на выбранный этап");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(
		res,
		genericMarketingRecordSchema,
		"Некорректный ответ смены этапа обращения",
	);
}
