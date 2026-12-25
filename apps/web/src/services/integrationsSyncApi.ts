/**
 * integrationsSyncApi.ts — Единый типизированный HTTP-клиент синхронизации календаря врача (CalDAV / Zero-PHI iCal).
 *
 * Инварианты:
 * - Авторизация строго через `denteClinicalReadHeaders` / `denteClinicalMutationHeaders`.
 * - Мутации (`POST`) отправляют RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Все ответы проверяются по `res.ok`, проходят `unwrapApiEnvelope` и валидируются Zod.
 */

import { generateUuidV7 } from "@dental/shared";
import { z } from "zod";
import { HttpResponseError } from "../lib/apiResponseHandler";
import {
	denteAdminSecretHeaderName,
	denteClinicalMutationHeaders,
} from "../lib/denteRequestHeaders";
import {
	buildCleanReadHeaders,
	buildOptionalQuerySuffix,
	buildStandardReadErrorMessage,
	readAndValidateJsonResponse,
	type ReadApiRequestOptions,
} from "./emrApi";

export interface CalendarSyncMutationOptions {
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}

function buildSyncMutHeaders(
	options?: CalendarSyncMutationOptions,
): Record<string, string> {
	const merged: Record<string, string> = {
		Accept: "application/json",
		"Content-Type": "application/json",
		"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
	};
	if (options?.headers) {
		for (const [k, v] of Object.entries(options.headers)) {
			if (k.toLowerCase() !== denteAdminSecretHeaderName) {
				merged[k] = v;
			}
		}
	}
	return denteClinicalMutationHeaders(merged);
}

export const caldavProviderSchema = z.enum([
	"google_caldav",
	"apple_icloud",
	"yandex_caldav",
	"generic_caldav",
]);
export type CaldavProvider = z.infer<typeof caldavProviderSchema>;

export const calendarSyncConfigDtoSchema = z
	.object({
		provider: z.string().nullable().optional(),
		calendarUrl: z.string().nullable().optional(),
		username: z.string().nullable().optional(),
		zeroPhiMode: z.boolean().optional(),
		syncEnabled: z.boolean().optional(),
		tokenVersion: z.number().int().optional(),
		lastSyncAt: z.string().nullable().optional(),
		lastError: z.string().nullable().optional(),
		tokenExpiresAt: z.string().nullable().optional(),
		connectionStatus: z
			.enum(["connected", "reauth_required", "expired", "network_error", "not_configured"])
			.optional(),
		needsReauth: z.boolean().optional(),
		statusMessageRu: z.string().optional(),
	})
	.passthrough();
export type CalendarSyncConfigDto = z.infer<typeof calendarSyncConfigDtoSchema>;

export const calendarSyncConfigResponseSchema = z
	.object({
		doctorUserId: z.string(),
		clinicTimezone: z.string().optional(),
		hasCredential: z.boolean().optional(),
		credentialMasked: z.string().nullable().optional(),
		connectionStatus: z
			.enum(["connected", "reauth_required", "expired", "network_error", "not_configured"])
			.optional(),
		needsReauth: z.boolean().optional(),
		tokenExpiresAt: z.string().nullable().optional(),
		statusMessageRu: z.string().optional(),
		config: calendarSyncConfigDtoSchema,
	})
	.passthrough();
export type CalendarSyncConfigResponse = z.infer<
	typeof calendarSyncConfigResponseSchema
>;

export const saveCalendarSyncConfigResponseSchema = z
	.object({
		success: z.boolean().optional(),
		doctorUserId: z.string().optional(),
		config: calendarSyncConfigDtoSchema.optional(),
	})
	.passthrough();

export const calendarFeedUrlResponseSchema = z
	.object({
		success: z.boolean().optional(),
		doctorUserId: z.string(),
		zeroPhiMode: z.boolean().optional(),
		clinicTimezone: z.string().optional(),
		tokenVersion: z.number().int().optional(),
		feedUrl: z.string(),
		webcalUrl: z.string(),
	})
	.passthrough();
export type CalendarFeedUrlResponse = z.infer<
	typeof calendarFeedUrlResponseSchema
>;

export const calendarProbeResponseSchema = z
	.object({
		ok: z.boolean(),
		status: z.string().optional(),
		needsReauth: z.boolean().optional(),
		retryable: z.boolean().optional(),
		tokenExpiresAt: z.string().nullable().optional(),
		latencyMs: z.number().nonnegative().optional(),
		message: z.string().optional(),
		humanMessageRu: z.string().optional(),
		error: z.string().nullable().optional(),
	})
	.passthrough();
export type CalendarProbeResponse = z.infer<typeof calendarProbeResponseSchema>;

/**
 * GET /api/integrations/calendar-sync/config
 */
export async function fetchCalendarSyncConfigApi(
	doctorUserId?: string,
	options?: ReadApiRequestOptions,
): Promise<CalendarSyncConfigResponse> {
	const search = new URLSearchParams();
	if (doctorUserId?.trim()) search.set("doctorUserId", doctorUserId.trim());
	const query = buildOptionalQuerySuffix(search);
	const res = await fetch(`/api/integrations/calendar-sync/config${query}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		calendarSyncConfigResponseSchema,
		"integrationsSyncApi",
		"настроек синхронизации календаря",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"настроек синхронизации календаря",
				"Настройки синхронизации календаря ещё не заданы.",
			),
	);
}

export interface SaveCalendarSyncConfigPayload {
	readonly doctorUserId?: string | undefined;
	readonly provider: CaldavProvider;
	readonly calendarUrl: string;
	readonly username?: string | undefined;
	readonly passwordOrToken?: string | undefined;
	readonly zeroPhiMode?: boolean | undefined;
	readonly syncEnabled?: boolean | undefined;
}

/**
 * POST /api/integrations/calendar-sync/config
 */
export async function saveCalendarSyncConfigApi(
	payload: SaveCalendarSyncConfigPayload,
	options?: CalendarSyncMutationOptions,
): Promise<z.infer<typeof saveCalendarSyncConfigResponseSchema>> {
	const calendarUrl = payload.calendarUrl.trim();
	if (!calendarUrl) {
		throw new HttpResponseError("Укажите адрес календаря для синхронизации.", 400);
	}
	const res = await fetch("/api/integrations/calendar-sync/config", {
		method: "POST",
		headers: buildSyncMutHeaders(options),
		body: JSON.stringify({
			...(payload.doctorUserId?.trim()
				? { doctorUserId: payload.doctorUserId.trim() }
				: {}),
			provider: payload.provider,
			calendarUrl,
			...(payload.username?.trim() ? { username: payload.username.trim() } : {}),
			...(payload.passwordOrToken?.trim()
				? { passwordOrToken: payload.passwordOrToken.trim() }
				: {}),
			zeroPhiMode: payload.zeroPhiMode ?? true,
			syncEnabled: payload.syncEnabled ?? true,
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		saveCalendarSyncConfigResponseSchema,
		"integrationsSyncApi",
		"сохранения настроек календаря",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"сохранения настроек календаря",
				"Проверьте адрес календаря и права доступа.",
			),
	);
}

/**
 * GET /api/integrations/calendar-sync/feed-url
 */
export async function fetchCalendarSyncFeedUrlApi(
	doctorUserId?: string,
	options?: ReadApiRequestOptions,
): Promise<CalendarFeedUrlResponse> {
	const search = new URLSearchParams();
	if (doctorUserId?.trim()) search.set("doctorUserId", doctorUserId.trim());
	const query = buildOptionalQuerySuffix(search);
	const res = await fetch(`/api/integrations/calendar-sync/feed-url${query}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		calendarFeedUrlResponseSchema,
		"integrationsSyncApi",
		"ссылки подписки на календарь",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"ссылки подписки на календарь",
				"Не удалось сформировать ссылку подписки.",
			),
	);
}

/**
 * POST /api/integrations/calendar-sync/feed-url/rotate
 */
export async function rotateCalendarSyncFeedUrlApi(
	doctorUserId?: string,
	options?: CalendarSyncMutationOptions,
): Promise<CalendarFeedUrlResponse> {
	const res = await fetch("/api/integrations/calendar-sync/feed-url/rotate", {
		method: "POST",
		headers: buildSyncMutHeaders(options),
		body: JSON.stringify(
			doctorUserId?.trim() ? { doctorUserId: doctorUserId.trim() } : {},
		),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		calendarFeedUrlResponseSchema,
		"integrationsSyncApi",
		"обновления ссылки подписки на календарь",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"обновления ссылки подписки на календарь",
				"Не удалось обновить ссылку подписки.",
			),
	);
}

/**
 * POST /api/integrations/calendar-sync/probe
 */
export async function probeCalendarSyncApi(
	doctorUserId?: string,
	options?: CalendarSyncMutationOptions,
): Promise<CalendarProbeResponse> {
	const res = await fetch("/api/integrations/calendar-sync/probe", {
		method: "POST",
		headers: buildSyncMutHeaders(options),
		body: JSON.stringify(
			doctorUserId?.trim() ? { doctorUserId: doctorUserId.trim() } : {},
		),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		calendarProbeResponseSchema,
		"integrationsSyncApi",
		"проверки подключения календаря",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"проверки подключения календаря",
				"Сначала сохраните адрес календаря и логин.",
			),
	);
}
