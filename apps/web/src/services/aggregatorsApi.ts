/**
 * aggregatorsApi.ts — Canonical SSOT HTTP client for RF & CIS Aggregators / Maps Hub (W50 / H-24).
 *
 * Invariants:
 * - Auth strictly uses `denteClinicalReadHeaders` / `denteClinicalMutationHeaders`.
 * - Mutations send RFC 9562 UUIDv7 `Idempotency-Key`.
 * - ROI endpoint (`GET /api/integrations/aggregators/roi`) requires `analytics.pnl` role permission (Mandate 8n).
 * - Inline template literals inside `fetch(...)` preserve exact route-caller topology.
 */

import {
	bookingChannelCodeSchema,
	bookingCommissionModelSchema,
	generateUuidV7,
	type BookingChannelCode,
	type BookingCommissionModel,
} from "@dental/shared";
import { z } from "zod";
import { HttpResponseError } from "../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../lib/denteRequestHeaders";
import {
	buildCleanReadHeaders,
	buildOptionalQuerySuffix,
	buildStandardReadErrorMessage,
	readAndValidateJsonResponse,
	type ReadApiRequestOptions,
} from "./emrApi";

export const aggregatorChannelClientSchema = z.enum([
	"yandex_maps",
	"two_gis",
	"sberhealth",
	"napopravku",
	"idoctor_kz",
	"one_zero_three_by",
]);
export type AggregatorChannelClient = z.infer<
	typeof aggregatorChannelClientSchema
>;

export interface AggregatorMutationOptions {
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}

function buildAggregatorMutHeaders(
	options?: AggregatorMutationOptions,
): Record<string, string> {
	const merged: Record<string, string> = {
		"Content-Type": "application/json",
		"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
	};
	if (options?.headers) {
		for (const [k, v] of Object.entries(options.headers)) {
			if (k.toLowerCase() !== "x-dente-admin-secret") {
				merged[k] = v;
			}
		}
	}
	return denteClinicalMutationHeaders(merged);
}

export const aggregatorStoredChannelSchema = z
	.object({
		channel: aggregatorChannelClientSchema,
		isEnabled: z.boolean(),
		clinicExternalId: z.string(),
		orgSlug: z.string().optional(),
		webhookUrl: z.string().nullable().optional(),
		healthProbeUrl: z.string().nullable().optional(),
		autoConfirmBookings: z.boolean().optional(),
		yandexBusinessPaidContract: z.boolean().optional(),
		commissionModel: z
			.enum(["none", "fixed_per_visit", "percent_first_visit"])
			.optional(),
		commissionKopecks: z.number().int().nonnegative().optional(),
		commissionBps: z.number().int().min(0).max(10000).optional(),
		slotHorizonDays: z.number().int().min(1).max(90).optional(),
		hasApiToken: z.boolean().optional(),
		hasWebhookSecret: z.boolean().optional(),
		apiTokenMasked: z.string().nullable().optional(),
		webhookSecretMasked: z.string().nullable().optional(),
		tokenExpiresAt: z.string().nullable().optional(),
		connectionStatus: z
			.enum(["connected", "reauth_required", "expired", "network_error", "not_configured"])
			.optional(),
		needsReauth: z.boolean().optional(),
		retryable: z.boolean().optional(),
		statusMessageRu: z.string().optional(),
		updatedAtIso: z.string().optional(),
	})
	.passthrough();

export type AggregatorStoredChannelDto = z.infer<
	typeof aggregatorStoredChannelSchema
>;

const aggregatorSettingsListResponseSchema = z
	.object({
		success: z.boolean().optional(),
		channels: z.array(aggregatorStoredChannelSchema),
	})
	.passthrough();

const genericAggregatorObjectSchema = z.record(z.string(), z.unknown());

export const aggregatorProbeResponseSchema = z
	.object({
		ok: z.boolean(),
		latencyMs: z.number().nonnegative().optional(),
		humanMessageRu: z.string().optional(),
		errorCode: z.string().nullable().optional(),
		connectionStatus: z
			.enum(["connected", "reauth_required", "expired", "network_error", "not_configured"])
			.optional(),
		needsReauth: z.boolean().optional(),
		retryable: z.boolean().optional(),
		tokenExpiresAt: z.string().nullable().optional(),
	})
	.passthrough();
export type AggregatorProbeResponse = z.infer<
	typeof aggregatorProbeResponseSchema
>;

export const aggregatorRoiChannelStatsSchema = z
	.object({
		channel: aggregatorChannelClientSchema,
		displayName: z.string(),
		clicksCount: z.number().int().nonnegative().optional(),
		bookedCount: z.number().int().nonnegative().optional(),
		visitedCount: z.number().int().nonnegative().optional(),
		revenueKopecks: z.union([z.string(), z.number()]).optional(),
		expectedCommissionKopecks: z.union([z.string(), z.number()]).optional(),
	})
	.passthrough();

export const aggregatorRoiResponseSchema = z
	.object({
		success: z.boolean().optional(),
		channels: z.array(aggregatorRoiChannelStatsSchema).optional(),
	})
	.passthrough();
export type AggregatorRoiResponse = z.infer<typeof aggregatorRoiResponseSchema>;

export interface SaveAggregatorSettingsInput {
	readonly channel: AggregatorChannelClient;
	readonly isEnabled: boolean;
	readonly clinicExternalId: string;
	readonly orgSlug?: string | undefined;
	readonly webhookUrl?: string | null | undefined;
	readonly healthProbeUrl?: string | null | undefined;
	readonly apiToken?: string | undefined;
	readonly webhookSecret?: string | undefined;
	readonly autoConfirmBookings?: boolean | undefined;
	readonly yandexBusinessPaidContract?: boolean | undefined;
	readonly commissionModel?: "none" | "fixed_per_visit" | "percent_first_visit" | undefined;
	readonly commissionKopecks?: number | undefined;
	readonly commissionBps?: number | undefined;
	readonly slotHorizonDays?: number | undefined;
}

export async function fetchAggregatorSettingsApi(
	options?: ReadApiRequestOptions,
): Promise<AggregatorStoredChannelDto[]> {
	const res = await fetch("/api/integrations/aggregators/settings", {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		aggregatorSettingsListResponseSchema,
		"aggregatorsApi",
		"настроек агрегаторов записи",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"настроек агрегаторов записи",
				"Настройки агрегаторов пока не заданы.",
			),
	);
	return parsed.channels;
}

export async function saveAggregatorSettingsApi(
	input: SaveAggregatorSettingsInput,
	options?: AggregatorMutationOptions,
): Promise<Record<string, unknown>> {
	if (!input.clinicExternalId.trim()) {
		throw new HttpResponseError("Укажите идентификатор клиники на площадке.", 400);
	}
	const res = await fetch("/api/integrations/aggregators/settings", {
		method: "PUT",
		headers: buildAggregatorMutHeaders(options),
		body: JSON.stringify({
			...input,
			clinicExternalId: input.clinicExternalId.trim(),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericAggregatorObjectSchema,
		"aggregatorsApi",
		"сохранения настроек агрегатора",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"сохранения настроек агрегатора",
				"Проверьте параметры интеграции площадки.",
			),
	);
}

export async function fetchAggregatorRoiApi(
	params?: {
		readonly channel?: AggregatorChannelClient | undefined;
		readonly startDate?: string | undefined;
		readonly endDate?: string | undefined;
	},
	options?: ReadApiRequestOptions,
): Promise<AggregatorRoiResponse> {
	const search = new URLSearchParams();
	if (params?.channel) search.set("channel", params.channel);
	if (params?.startDate) search.set("startDate", params.startDate);
	if (params?.endDate) search.set("endDate", params.endDate);
	const query = buildOptionalQuerySuffix(search);
	const res = await fetch(`/api/integrations/aggregators/roi${query}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		aggregatorRoiResponseSchema,
		"aggregatorsApi",
		"эффективности каналов записи",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"эффективности каналов записи",
				"Данных по заявкам с площадок пока нет.",
			),
	);
}

export async function fetchAggregatorPublicSlotsApi(
	channel: AggregatorChannelClient,
	params?: {
		readonly clinicExternalId?: string | undefined;
		readonly startDate?: string | undefined;
		readonly endDate?: string | undefined;
		readonly durationMinutes?: number | undefined;
	},
	options?: ReadApiRequestOptions,
): Promise<Record<string, unknown>> {
	const search = new URLSearchParams();
	if (params?.clinicExternalId) search.set("clinicExternalId", params.clinicExternalId);
	if (params?.startDate) search.set("startDate", params.startDate);
	if (params?.endDate) search.set("endDate", params.endDate);
	if (params?.durationMinutes !== undefined) {
		search.set("durationMinutes", String(params.durationMinutes));
	}
	const query = buildOptionalQuerySuffix(search);
	const res = await fetch(
		`/api/integrations/aggregators/${encodeURIComponent(channel)}/slots${query}`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		genericAggregatorObjectSchema,
		"aggregatorsApi",
		"свободных окон для площадки записи",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"свободных окон для площадки записи",
				"Интеграция для выбранной площадки не найдена.",
			),
	);
}

export async function probeAggregatorHealthApi(
	channel: AggregatorChannelClient,
	payload: { readonly healthProbeUrl?: string | undefined } = {},
	options?: AggregatorMutationOptions,
): Promise<AggregatorProbeResponse> {
	const res = await fetch(
		`/api/integrations/aggregators/${encodeURIComponent(channel)}/health-probe`,
		{
			method: "POST",
			headers: buildAggregatorMutHeaders(options),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		aggregatorProbeResponseSchema,
		"aggregatorsApi",
		"проверки связи с площадкой записи",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"проверки связи с площадкой записи",
				"Параметры подключения площадки ещё не сохранены.",
			),
	);
}

export async function syncAggregatorAppointmentStatusApi(
	channel: AggregatorChannelClient,
	input: {
		readonly externalBookingId: string;
		readonly appointmentId?: string | undefined;
		readonly status: "confirmed" | "visited" | "canceled" | "no_show";
		readonly reason?: string | undefined;
	},
	options?: AggregatorMutationOptions,
): Promise<Record<string, unknown>> {
	if (!input.externalBookingId.trim()) {
		throw new HttpResponseError("Укажите номер внешней брони для синхронизации.", 400);
	}
	const res = await fetch(
		`/api/integrations/aggregators/${encodeURIComponent(channel)}/status-sync`,
		{
			method: "POST",
			headers: buildAggregatorMutHeaders(options),
			body: JSON.stringify({
				...input,
				externalBookingId: input.externalBookingId.trim(),
			}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		genericAggregatorObjectSchema,
		"aggregatorsApi",
		"синхронизации статуса записи с площадкой",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"синхронизации статуса записи с площадкой",
				"Запись не найдена.",
			),
	);
}

export async function trackAggregatorSlotClickedApi(
	input: {
		readonly channel: AggregatorChannelClient;
		readonly clinicExternalId?: string | undefined;
		readonly slotStartsAt: string;
		readonly clickId: string;
		readonly yandexBusinessPaidContract?: boolean | undefined;
	},
	options?: AggregatorMutationOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/integrations/aggregators/events/slot-clicked", {
		method: "POST",
		headers: buildAggregatorMutHeaders(options),
		body: JSON.stringify(input),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericAggregatorObjectSchema,
		"aggregatorsApi",
		"фиксации перехода по слоту площадки",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"фиксации перехода по слоту площадки",
				"Не удалось зафиксировать событие перехода.",
			),
	);
}

// ─── Booking Hub Channels (GET / PUT / resync-slots) ────────────────────────

export const bookingChannelConnectionClientSchema = z
	.object({
		id: z.string(),
		organizationId: z.string().optional(),
		clinicId: z.string(),
		channelCode: bookingChannelCodeSchema,
		externalClinicId: z.string(),
		secretVaultKey: z.string().nullable().optional(),
		commissionModel: bookingCommissionModelSchema,
		commissionValue: z.number().int().nonnegative(),
		slotHorizonDays: z.number().int().positive(),
		isEnabled: z.boolean(),
		lastSyncAt: z.string().nullable().optional(),
		lastError: z.string().nullable().optional(),
	})
	.passthrough();
export type BookingChannelConnectionClient = z.infer<
	typeof bookingChannelConnectionClientSchema
>;

export const bookingChannelEntrySchema = z
	.object({
		channelCode: bookingChannelCodeSchema,
		displayName: z.string(),
		connections: z.array(bookingChannelConnectionClientSchema),
	})
	.passthrough();
export type BookingChannelEntry = z.infer<typeof bookingChannelEntrySchema>;

const bookingChannelsListResponseSchema = z
	.object({
		channels: z.array(bookingChannelEntrySchema),
	})
	.passthrough();

const upsertBookingChannelResponseSchema = z
	.object({
		connection: bookingChannelConnectionClientSchema,
	})
	.passthrough();

export const resyncBookingSlotsResponseSchema = z
	.object({
		channelCode: z.string(),
		horizonDays: z.number().int().positive(),
		slotsExportedCount: z.number().int().nonnegative(),
		outcomes: z.array(
			z
				.object({
					connectionId: z.string(),
					ok: z.boolean(),
					errorMessage: z.string().nullable().optional(),
				})
				.passthrough(),
		),
	})
	.passthrough();
export type ResyncBookingSlotsResponse = z.infer<
	typeof resyncBookingSlotsResponseSchema
>;

export async function fetchBookingChannelsApi(
	options?: ReadApiRequestOptions,
): Promise<BookingChannelEntry[]> {
	const res = await fetch("/api/integrations/booking-channels", {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		bookingChannelsListResponseSchema,
		"aggregatorsApi",
		"каналов онлайн-записи",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"каналов онлайн-записи",
				"Каналы онлайн-записи пока не настроены.",
			),
	);
	return parsed.channels;
}

export interface UpsertBookingChannelPayload {
	readonly clinicId: string;
	readonly externalClinicId: string;
	readonly webhookSecret?: string | undefined;
	readonly commissionModel?: BookingCommissionModel | undefined;
	readonly commissionValue?: number | undefined;
	readonly slotHorizonDays?: number | undefined;
	readonly isEnabled?: boolean | undefined;
}

export async function upsertBookingChannelApi(
	channelCode: BookingChannelCode,
	payload: UpsertBookingChannelPayload,
	options?: AggregatorMutationOptions,
): Promise<BookingChannelConnectionClient> {
	const externalClinicId = payload.externalClinicId.trim();
	if (!externalClinicId) {
		throw new HttpResponseError("Укажите идентификатор клиники на площадке записи.", 400);
	}
	if (!payload.clinicId.trim()) {
		throw new HttpResponseError("Выберите филиал клиники для подключения канала.", 400);
	}
	const res = await fetch(
		`/api/integrations/booking-channels/${encodeURIComponent(channelCode)}`,
		{
			method: "PUT",
			headers: buildAggregatorMutHeaders(options),
			body: JSON.stringify({
				clinicId: payload.clinicId.trim(),
				externalClinicId,
				...(payload.webhookSecret?.trim()
					? { webhookSecret: payload.webhookSecret.trim() }
					: {}),
				commissionModel: payload.commissionModel ?? "none",
				commissionValue: payload.commissionValue ?? 0,
				slotHorizonDays: payload.slotHorizonDays ?? 30,
				isEnabled: payload.isEnabled ?? true,
			}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const parsed = await readAndValidateJsonResponse(
		res,
		upsertBookingChannelResponseSchema,
		"aggregatorsApi",
		"сохранения канала онлайн-записи",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"сохранения канала онлайн-записи",
				"Проверьте параметры канала записи.",
			),
	);
	return parsed.connection;
}

export async function resyncBookingChannelSlotsApi(
	channelCode: BookingChannelCode,
	payload: {
		readonly clinicId?: string | undefined;
		readonly horizonDays?: number | undefined;
		readonly outboundWebhookUrl?: string | undefined;
	} = {},
	options?: AggregatorMutationOptions,
): Promise<ResyncBookingSlotsResponse> {
	const res = await fetch(
		`/api/integrations/booking-channels/${encodeURIComponent(channelCode)}/resync-slots`,
		{
			method: "POST",
			headers: buildAggregatorMutHeaders(options),
			body: JSON.stringify({
				...(payload.clinicId?.trim() ? { clinicId: payload.clinicId.trim() } : {}),
				...(payload.horizonDays !== undefined
					? { horizonDays: payload.horizonDays }
					: {}),
				...(payload.outboundWebhookUrl?.trim()
					? { outboundWebhookUrl: payload.outboundWebhookUrl.trim() }
					: {}),
			}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		resyncBookingSlotsResponseSchema,
		"aggregatorsApi",
		"обновления слотов канала записи",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"обновления слотов канала записи",
				"Канал ещё не настроен для клиники. Сначала сохраните подключение.",
			),
	);
}
