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
	const res = await fetch(apiPath("/api/communications/outbox"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
			...options?.extraHeaders,
		}),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, `HTTP ${res.status}`);
		throw new HttpResponseError(msg, res.status);
	}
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
	const res = await fetch(apiPath("/api/communications/templates"), {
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
	if (!res.ok) {
		const msg = await readApiErrorMessage(
			res,
			"Не удалось подготовить шаблон сообщения для выбранного канала",
		);
		throw new HttpResponseError(msg, res.status);
	}
	const createdData = await parseJsonEnvelope(
		res,
		isCreatedTemplatePayload,
		"Не удалось подготовить шаблон сообщения",
	);
	if (!createdData.template?.id) {
		throw new Error("Не удалось подготовить шаблон сообщения для выбранного канала");
	}
	return createdData.template.id;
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
	const res = await fetch(apiPath("/api/communications/campaigns"), {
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
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось создать кампанию рассылки");
		throw new HttpResponseError(msg, res.status);
	}
	const campaignData = await parseJsonEnvelope(
		res,
		isCreatedCampaignPayload,
		"Не удалось создать кампанию рассылки",
	);
	if (!campaignData.campaign?.id) {
		throw new Error("Сервер не вернул идентификатор созданной кампании");
	}
	return campaignData.campaign.id;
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
