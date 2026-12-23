/**
 * communicationsApi.ts — Единый типизированный HTTP-транспорт коммуникаций, чатов и интеркома.
 *
 * Инварианты:
 * - Авторизация строго через `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` (`staffToken || clinicToken`).
 * - Каждая мутация (`POST` / `PATCH`) несёт RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Строгая проверка `res.ok`, безопасный JSON-разбор через `unwrapApiEnvelope` / `parseJsonEnvelope`.
 */

import {
	generateUuidV7,
	type IntercomLocationItem,
	type IntercomPresetKey,
	type StaffChatChannel,
	type StaffChatMessage,
	type StaffMemberPresenceItem,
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
import { updateScheduleAppointment } from "./scheduleApi";

function apiPath(path: string): string {
	return typeof window !== "undefined" ? resolveApiUrl(path) : path;
}

export interface CommunicationsRequestOptions {
	readonly signal?: AbortSignal | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly headers?: Readonly<Record<string, string>> | undefined;
}

function stripCommAdminSecret(
	extra?: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
	if (!extra) return {};
	const clean: Record<string, string> = {};
	for (const [k, v] of Object.entries(extra)) {
		if (k.toLowerCase() === denteAdminSecretHeaderName) continue;
		clean[k] = v;
	}
	return clean;
}

export async function updateAppointmentStatusFromTaskApi(
	appointmentId: string,
	status: "confirmed" | "cancelled",
	options?: CommunicationsRequestOptions,
): Promise<void> {
	try {
		await updateScheduleAppointment(
			appointmentId,
			{ status },
			{
				...(options?.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
				...(options?.signal ? { signal: options.signal } : {}),
			},
		);
	} catch (err: unknown) {
		if (err instanceof HttpResponseError && err.status === 403) {
			throw new HttpResponseError("Нет прав на изменение записи в расписании", 403);
		}
		throw err;
	}
}

export interface MobileInboxDialogRawItem {
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly patientPhone?: string | undefined;
	readonly message?: string | undefined;
	readonly createdAt?: string | undefined;
	readonly channel?: string | undefined;
	readonly direction?: string | undefined;
	readonly unreadCount?: number | undefined;
}

export async function fetchMobileInboxDialogsApi(
	options?: CommunicationsRequestOptions,
): Promise<MobileInboxDialogRawItem[]> {
	const res = await fetch(apiPath("/api/communications/inbox"), {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, `Ошибка загрузки списка диалогов (${res.status})`);
		throw new HttpResponseError(msg, res.status);
	}
	const raw: unknown = await res.json();
	const payload = unwrapApiEnvelope(raw);
	if (!Array.isArray(payload)) {
		return [];
	}
	return payload.filter(isPlainRecord).map((item) => ({
		patientId: typeof item.patientId === "string" ? item.patientId : undefined,
		patientName: typeof item.patientName === "string" ? item.patientName : undefined,
		patientPhone: typeof item.patientPhone === "string" ? item.patientPhone : undefined,
		message: typeof item.message === "string" ? item.message : undefined,
		createdAt: typeof item.createdAt === "string" ? item.createdAt : undefined,
		channel: typeof item.channel === "string" ? item.channel : undefined,
		direction: typeof item.direction === "string" ? item.direction : undefined,
		unreadCount: typeof item.unreadCount === "number" ? item.unreadCount : undefined,
	}));
}

export interface MobileInboxMessageRawItem {
	readonly id?: string | undefined;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly message?: string | undefined;
	readonly bodyText?: string | undefined;
	readonly direction?: string | undefined;
	readonly channel?: string | undefined;
	readonly createdAt?: string | undefined;
	readonly status?: string | undefined;
}

function toMobileInboxMessageRawItem(item: Record<string, unknown>): MobileInboxMessageRawItem {
	return {
		id: typeof item.id === "string" ? item.id : undefined,
		patientId: typeof item.patientId === "string" ? item.patientId : undefined,
		patientName: typeof item.patientName === "string" ? item.patientName : undefined,
		message: typeof item.message === "string" ? item.message : undefined,
		bodyText: typeof item.bodyText === "string" ? item.bodyText : undefined,
		direction: typeof item.direction === "string" ? item.direction : undefined,
		channel: typeof item.channel === "string" ? item.channel : undefined,
		createdAt: typeof item.createdAt === "string" ? item.createdAt : undefined,
		status: typeof item.status === "string" ? item.status : undefined,
	};
}

export async function fetchMobileInboxThreadApi(
	patientId: string,
	options?: CommunicationsRequestOptions,
): Promise<MobileInboxMessageRawItem[]> {
	const res = await fetch(
		apiPath(`/api/communications/inbox/${encodeURIComponent(patientId)}`),
		{
			method: "GET",
			headers: denteClinicalReadHeaders({ Accept: "application/json" }),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, `Ошибка загрузки переписки (${res.status})`);
		throw new HttpResponseError(msg, res.status);
	}
	const raw: unknown = await res.json();
	const payload = unwrapApiEnvelope(raw);
	const rawList = Array.isArray(payload)
		? payload
		: isPlainRecord(payload) && Array.isArray(payload.messages)
			? payload.messages
			: [];
	return rawList.filter(isPlainRecord).map(toMobileInboxMessageRawItem);
}

export async function takeoverMobileBotChatApi(
	patientId: string,
	payload: { readonly channel: string; readonly operatorName: string },
	options?: CommunicationsRequestOptions,
): Promise<void> {
	const res = await fetch(
		apiPath(`/api/bots/chats/${encodeURIComponent(patientId)}/takeover`),
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				Accept: "application/json",
				"Content-Type": "application/json",
				"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
			}),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось перехватить диалог на сервере");
		throw new HttpResponseError(msg, res.status);
	}
}

export interface MobileSendMessagePayload {
	readonly warning?: string | undefined;
	readonly event?: { readonly status?: "delivered" | "read" | "failed" | "sent" | undefined } | undefined;
}

function isMobileSendPayload(value: unknown): value is MobileSendMessagePayload {
	return isPlainRecord(value);
}

export async function sendInboxMessageRawResponseApi(
	patientId: string,
	payload: {
		readonly message: string;
		readonly channel: string;
		readonly templateName?: string | undefined;
		readonly intent?: string | undefined;
		readonly languageCode?: string | undefined;
	},
	options?: CommunicationsRequestOptions,
): Promise<Response> {
	return fetch(
		apiPath(`/api/communications/inbox/${encodeURIComponent(patientId)}/send`),
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				Accept: "application/json",
				"Content-Type": "application/json",
				...stripCommAdminSecret(options?.headers),
				"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
			}),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
}

export async function sendMobileInboxMessageApi(
	patientId: string,
	payload: {
		readonly message: string;
		readonly channel: string;
		readonly templateName?: string | undefined;
		readonly intent?: string | undefined;
		readonly languageCode?: string | undefined;
	},
	options?: CommunicationsRequestOptions,
): Promise<MobileSendMessagePayload> {
	const res = await sendInboxMessageRawResponseApi(patientId, payload, options);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Ошибка отправки через шлюз");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(res, isMobileSendPayload, "Ошибка отправки через шлюз");
}

export interface MobileMediaUploadPayload {
	readonly ok?: boolean | undefined;
	readonly mediaUrl?: string | undefined;
	readonly message?: string | undefined;
}

function isMobileMediaUploadPayload(value: unknown): value is MobileMediaUploadPayload {
	return isPlainRecord(value);
}

export async function uploadWhatsappMediaApi(
	payload: {
		readonly patientId: string;
		readonly fileName: string;
		readonly mimeType: string;
		readonly base64Data: string;
	},
	options?: CommunicationsRequestOptions,
): Promise<MobileMediaUploadPayload> {
	const res = await fetch(apiPath("/api/whatsapp/media/upload"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		}),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Ошибка загрузки файла");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(res, isMobileMediaUploadPayload, "Ошибка загрузки файла");
}

function isLocationsPayload(value: unknown): value is { readonly locations?: IntercomLocationItem[] | undefined } {
	return isPlainRecord(value) && (value.locations === undefined || Array.isArray(value.locations));
}

export async function fetchStaffChatLocationsApi(
	options?: CommunicationsRequestOptions,
): Promise<IntercomLocationItem[]> {
	const res = await fetch(apiPath("/api/staff-chat/locations"), {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, `Ошибка загрузки локаций (${res.status})`);
		throw new HttpResponseError(msg, res.status);
	}
	const parsed = await parseJsonEnvelope(res, isLocationsPayload, "Ошибка чтения локаций");
	return Array.isArray(parsed.locations) ? parsed.locations : [];
}

function isChannelsPayload(value: unknown): value is { readonly channels?: StaffChatChannel[] | undefined } {
	return isPlainRecord(value) && (value.channels === undefined || Array.isArray(value.channels));
}

export async function fetchStaffChatChannelsApi(
	options?: CommunicationsRequestOptions,
): Promise<StaffChatChannel[]> {
	const res = await fetch(apiPath("/api/staff-chat/channels"), {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, `Ошибка загрузки каналов (${res.status})`);
		throw new HttpResponseError(msg, res.status);
	}
	const parsed = await parseJsonEnvelope(res, isChannelsPayload, "Ошибка чтения каналов");
	return Array.isArray(parsed.channels) ? parsed.channels : [];
}

function isMembersPayload(value: unknown): value is { readonly members?: StaffMemberPresenceItem[] | undefined } {
	return isPlainRecord(value) && (value.members === undefined || Array.isArray(value.members));
}

export async function fetchStaffChatMembersApi(
	options?: CommunicationsRequestOptions,
): Promise<StaffMemberPresenceItem[]> {
	const res = await fetch(apiPath("/api/staff-chat/members"), {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, `Ошибка загрузки сотрудников (${res.status})`);
		throw new HttpResponseError(msg, res.status);
	}
	const parsed = await parseJsonEnvelope(res, isMembersPayload, "Ошибка чтения сотрудников");
	return Array.isArray(parsed.members) ? parsed.members : [];
}

function isMessagesPayload(value: unknown): value is { readonly messages?: StaffChatMessage[] | undefined } {
	return isPlainRecord(value) && (value.messages === undefined || Array.isArray(value.messages));
}

export async function fetchStaffChatMessagesApi(
	channelId: string,
	options?: CommunicationsRequestOptions,
): Promise<StaffChatMessage[]> {
	const res = await fetch(
		apiPath(`/api/staff-chat/messages?channelId=${encodeURIComponent(channelId)}`),
		{
			method: "GET",
			headers: denteClinicalReadHeaders({ Accept: "application/json" }),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, `Ошибка загрузки сообщений (${res.status})`);
		throw new HttpResponseError(msg, res.status);
	}
	const parsed = await parseJsonEnvelope(res, isMessagesPayload, "Ошибка чтения сообщений");
	return Array.isArray(parsed.messages) ? parsed.messages : [];
}

function isSingleMessagePayload(value: unknown): value is { readonly message: StaffChatMessage } {
	return isPlainRecord(value) && isPlainRecord(value.message);
}

export async function sendStaffChatMessageApi(
	payload: {
		readonly channelId: string;
		readonly content: string;
		readonly messageType: string;
		readonly urgency: string;
	},
	options?: CommunicationsRequestOptions,
): Promise<StaffChatMessage> {
	const res = await fetch(apiPath("/api/staff-chat/messages"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		}),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось отправить сообщение");
		throw new HttpResponseError(msg, res.status);
	}
	const parsed = await parseJsonEnvelope(res, isSingleMessagePayload, "Некорректный ответ отправки сообщения");
	return parsed.message;
}

export interface StaffIntercomPingPayload {
	readonly presetKey: IntercomPresetKey;
	readonly cabinetNumber: string;
	readonly reason?: string | undefined;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly customNote?: string | undefined;
}

export interface StaffIntercomPingResponse {
	readonly channelSlug?: string | undefined;
	readonly message?: StaffChatMessage | undefined;
}

function isIntercomPingResponse(value: unknown): value is StaffIntercomPingResponse {
	return isPlainRecord(value);
}

export async function sendStaffIntercomPingApi(
	payload: StaffIntercomPingPayload,
	options?: CommunicationsRequestOptions,
): Promise<StaffIntercomPingResponse> {
	const res = await fetch(apiPath("/api/staff-chat/intercom-ping"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		}),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Ошибка отправки сигнала интеркома");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(res, isIntercomPingResponse, "Ошибка чтения ответа интеркома");
}

export async function ackStaffIntercomApi(
	payload: { readonly messageId: string; readonly ackType: string },
	options?: CommunicationsRequestOptions,
): Promise<StaffChatMessage> {
	const res = await fetch(apiPath("/api/staff-chat/intercom-ack"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		}),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось подтвердить сигнал интеркома");
		throw new HttpResponseError(msg, res.status);
	}
	const parsed = await parseJsonEnvelope(res, isSingleMessagePayload, "Некорректный ответ подтверждения интеркома");
	return parsed.message;
}

function isDirectChannelPayload(value: unknown): value is { readonly channel: StaffChatChannel } {
	return isPlainRecord(value) && isPlainRecord(value.channel);
}

export async function openStaffDirectChannelApi(
	targetUserId: string,
	options?: CommunicationsRequestOptions,
): Promise<StaffChatChannel> {
	const res = await fetch(apiPath("/api/staff-chat/channels/direct"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		}),
		body: JSON.stringify({ targetUserId }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось открыть личный чат");
		throw new HttpResponseError(msg, res.status);
	}
	const parsed = await parseJsonEnvelope(res, isDirectChannelPayload, "Некорректный ответ создания чата");
	return parsed.channel;
}

const botRuntimeMetricsSchema = z
	.object({
		totalMessages: z.number(),
		successMessages: z.number(),
		failedMessages: z.number(),
		rateLimitedMessages: z.number(),
		avgLatencyMs: z.number(),
		lastLatencyMs: z.number(),
	})
	.passthrough();

export const botRuntimeStatusSchema = z
	.object({
		botId: z.string(),
		channel: z.enum(["telegram", "vk", "whatsapp", "max"]),
		organizationId: z.string(),
		isActive: z.boolean(),
		status: z.enum(["inactive", "running", "stopped"]),
		enabledPlugins: z.array(z.string()).optional(),
		registeredAt: z.union([z.string(), z.number()]).nullable().optional(),
		lastActiveAt: z.union([z.string(), z.number()]).nullable().optional(),
		lastError: z.string().nullable().optional(),
		metrics: botRuntimeMetricsSchema,
		memoryEstimatedKb: z.number(),
	})
	.passthrough();

export type BotRuntimeStatus = z.infer<typeof botRuntimeStatusSchema>;

export async function fetchBotRuntimeStatus(
	botId: string,
	options?: CommunicationsRequestOptions,
): Promise<BotRuntimeStatus> {
	const res = await fetch(apiPath(`/api/bots/${encodeURIComponent(botId)}/status`), {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const fallback =
			res.status === 403
				? "Нет доступа к статусу бота другой организации. Проверьте выбранную клинику."
				: "Не удалось получить статус бота. Повторите попытку.";
		const msg = await readApiErrorMessage(res, fallback);
		throw new HttpResponseError(res.status === 403 ? fallback : msg, res.status);
	}
	return parseJsonEnvelope(res, botRuntimeStatusSchema, "Не удалось прочитать статус бота");
}

const staffChatReadResponseSchema = z
	.object({
		ok: z.literal(true),
		updatedCount: z.number().int().nonnegative(),
	})
	.passthrough();

const chatLockAcquireResponseSchema = z
	.object({
		success: z.literal(true),
		chatId: z.string(),
		lockedByAgent: z.string(),
		lockExpiresAt: z.string().optional(),
		expiresAtIso: z.string().optional(),
	})
	.passthrough();

const chatLockReleaseResponseSchema = z
	.object({
		success: z.literal(true),
		chatId: z.string(),
		released: z.boolean(),
	})
	.passthrough();

const chatLockStatusResponseSchema = z.record(z.string(), z.unknown());

export async function markStaffChatChannelReadApi(
	channelId: string,
	options?: CommunicationsRequestOptions,
): Promise<{ readonly ok: true; readonly updatedCount: number }> {
	const trimmedChannelId = channelId.trim();
	if (!trimmedChannelId) {
		throw new HttpResponseError("Укажите канал чата.", 400);
	}
	const res = await fetch(apiPath("/api/staff-chat/read"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		}),
		body: JSON.stringify({ channelId: trimmedChannelId }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось отметить сообщения прочитанными");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(
		res,
		staffChatReadResponseSchema,
		"Некорректный ответ при отметке прочтения",
	);
}

export async function lockCommunicationChatApi(
	chatId: string,
	payload?: { readonly agentName?: string | undefined; readonly durationMinutes?: number | undefined },
	options?: CommunicationsRequestOptions,
): Promise<z.infer<typeof chatLockAcquireResponseSchema>> {
	const trimmedChatId = chatId.trim();
	if (!trimmedChatId) {
		throw new HttpResponseError("Укажите идентификатор диалога.", 400);
	}
	const res = await fetch(
		apiPath(`/api/communications/chats/${encodeURIComponent(trimmedChatId)}/lock`),
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				Accept: "application/json",
				"Content-Type": "application/json",
				"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
			}),
			body: JSON.stringify(payload ?? {}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось закрепить диалог за оператором");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(res, chatLockAcquireResponseSchema, "Некорректный ответ блокировки диалога");
}

export async function unlockCommunicationChatApi(
	chatId: string,
	payload?: { readonly agentName?: string | undefined; readonly force?: boolean | undefined },
	options?: CommunicationsRequestOptions,
): Promise<z.infer<typeof chatLockReleaseResponseSchema>> {
	const trimmedChatId = chatId.trim();
	if (!trimmedChatId) {
		throw new HttpResponseError("Укажите идентификатор диалога.", 400);
	}
	const res = await fetch(
		apiPath(`/api/communications/chats/${encodeURIComponent(trimmedChatId)}/unlock`),
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				Accept: "application/json",
				"Content-Type": "application/json",
				"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
			}),
			body: JSON.stringify(payload ?? {}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось освободить диалог");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(res, chatLockReleaseResponseSchema, "Некорректный ответ освобождения диалога");
}

export async function heartbeatCommunicationChatLockApi(
	chatId: string,
	payload?: { readonly agentName?: string | undefined; readonly durationMinutes?: number | undefined },
	options?: CommunicationsRequestOptions,
): Promise<z.infer<typeof chatLockAcquireResponseSchema>> {
	const trimmedChatId = chatId.trim();
	if (!trimmedChatId) {
		throw new HttpResponseError("Укажите идентификатор диалога.", 400);
	}
	const res = await fetch(
		apiPath(`/api/communications/chats/${encodeURIComponent(trimmedChatId)}/heartbeat`),
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				Accept: "application/json",
				"Content-Type": "application/json",
				"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
			}),
			body: JSON.stringify(payload ?? {}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось продлить закрепление диалога");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(res, chatLockAcquireResponseSchema, "Некорректный ответ продления блокировки диалога");
}

export async function fetchCommunicationChatLockStatusApi(
	chatId: string,
	options?: CommunicationsRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedChatId = chatId.trim();
	if (!trimmedChatId) {
		throw new HttpResponseError("Укажите идентификатор диалога.", 400);
	}
	const res = await fetch(
		apiPath(`/api/communications/chats/${encodeURIComponent(trimmedChatId)}/lock-status`),
		{
			method: "GET",
			headers: denteClinicalReadHeaders({ Accept: "application/json" }),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось проверить статус блокировки диалога");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(res, chatLockStatusResponseSchema, "Некорректный ответ статуса блокировки диалога");
}

const commPatientSearchListSchema = z.array(
	z
		.object({
			id: z.string(),
			fullName: z.string(),
			phone: z.string().nullable().optional(),
		})
		.passthrough(),
);

const campaignConsentsResponseSchema = z
	.object({
		success: z.literal(true),
		patientId: z.string(),
		consents: z.array(z.record(z.string(), z.unknown())),
	})
	.passthrough();

const templateRenderResponseSchema = z
	.object({
		success: z.literal(true),
		result: z.record(z.string(), z.unknown()),
	})
	.passthrough();

const genericCommObjectSchema = z.record(z.string(), z.unknown());

export async function searchCommunicationPatientsApi(
	query: string,
	options?: CommunicationsRequestOptions,
): Promise<z.infer<typeof commPatientSearchListSchema>> {
	const res = await fetch(
		apiPath(`/api/communications/patients/search?q=${encodeURIComponent(query.trim())}`),
		{
			method: "GET",
			headers: denteClinicalReadHeaders({ Accept: "application/json" }),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось найти пациентов для переписки");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(
		res,
		commPatientSearchListSchema,
		"Некорректный ответ поиска пациентов",
	);
}

export async function fetchCampaignConsentsByPatientApi(
	patientId: string,
	options?: CommunicationsRequestOptions,
): Promise<z.infer<typeof campaignConsentsResponseSchema>> {
	const trimmedId = patientId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор пациента.", 400);
	}
	const res = await fetch(
		apiPath(`/api/communications/campaigns/consents/${encodeURIComponent(trimmedId)}`),
		{
			method: "GET",
			headers: denteClinicalReadHeaders({ Accept: "application/json" }),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось загрузить согласия на рассылки");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(
		res,
		campaignConsentsResponseSchema,
		"Некорректный ответ согласий на рассылки",
	);
}

export async function renderCommunicationTemplateApi(
	payload: Record<string, unknown>,
	options?: CommunicationsRequestOptions,
): Promise<z.infer<typeof templateRenderResponseSchema>> {
	const res = await fetch(apiPath("/api/communications/templates/render"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		}),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось сформировать текст по шаблону");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(
		res,
		templateRenderResponseSchema,
		"Некорректный ответ предпросмотра шаблона",
	);
}

export async function fetchMissedCallsApi(
	params?: { readonly limit?: number | undefined },
	options?: CommunicationsRequestOptions,
): Promise<unknown> {
	const qs = params?.limit !== undefined ? `?limit=${encodeURIComponent(String(params.limit))}` : "";
	const res = await fetch(apiPath(`/api/telephony/missed-calls${qs}`), {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось загрузить пропущенные звонки");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(
		res,
		(v): v is unknown => v !== undefined,
		"Некорректный ответ списка пропущенных звонков",
	);
}

export async function saveTelephonyCallTranscriptApi(
	callId: string,
	payload: Record<string, unknown>,
	options?: CommunicationsRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedId = callId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор звонка.", 400);
	}
	const res = await fetch(
		apiPath(`/api/telephony/calls/${encodeURIComponent(trimmedId)}/transcript`),
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				Accept: "application/json",
				"Content-Type": "application/json",
				"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
			}),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось сохранить расшифровку звонка");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(
		res,
		genericCommObjectSchema,
		"Некорректный ответ сохранения расшифровки звонка",
	);
}

// ─── WhatsApp WABA, Templates Sync, Bot ZIP Export & Messenger Bridges ──────

const whatsappWabaConnectResponseSchema = z
	.object({
		ok: z.literal(true),
		connected: z.literal(true),
		id: z.string(),
		message: z.string(),
	})
	.passthrough();

const whatsappTemplatesSyncResponseSchema = z
	.object({
		ok: z.literal(true),
		data: z.array(z.record(z.string(), z.unknown())),
		count: z.number().int().nonnegative(),
		syncedAt: z.string(),
		wabaConnected: z.boolean(),
	})
	.passthrough();

export async function fetchWhatsappWabaStatusApi(
	options?: CommunicationsRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch(apiPath("/api/whatsapp/waba/status"), {
		method: "GET",
		headers: denteClinicalReadHeaders({
			Accept: "application/json",
			...stripCommAdminSecret(options?.headers),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось получить статус подключения WhatsApp");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(
		res,
		genericCommObjectSchema,
		"Некорректный ответ статуса WhatsApp",
	);
}

export async function connectWhatsappWabaApi(
	payload: {
		readonly phoneNumberId: string;
		readonly accessToken: string;
		readonly wabaAccountId?: string | null | undefined;
		readonly webhookVerifyToken?: string | null | undefined;
	},
	options?: CommunicationsRequestOptions,
): Promise<z.infer<typeof whatsappWabaConnectResponseSchema>> {
	const phoneNumberId = payload.phoneNumberId.trim();
	const accessToken = payload.accessToken.trim();
	if (!phoneNumberId || !accessToken) {
		throw new HttpResponseError("Укажите идентификатор номера и ключ доступа WhatsApp.", 400);
	}
	const res = await fetch(apiPath("/api/whatsapp/waba/connect"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
			...stripCommAdminSecret(options?.headers),
		}),
		body: JSON.stringify({
			phoneNumberId,
			accessToken,
			...(payload.wabaAccountId !== undefined ? { wabaAccountId: payload.wabaAccountId } : {}),
			...(payload.webhookVerifyToken !== undefined
				? { webhookVerifyToken: payload.webhookVerifyToken }
				: {}),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось сохранить подключение WhatsApp");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(
		res,
		whatsappWabaConnectResponseSchema,
		"Некорректный ответ подключения WhatsApp",
	);
}

export async function syncWhatsappTemplatesApi(
	options?: CommunicationsRequestOptions,
): Promise<z.infer<typeof whatsappTemplatesSyncResponseSchema>> {
	const res = await fetch(apiPath("/api/whatsapp/templates/sync"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
			...stripCommAdminSecret(options?.headers),
		}),
		body: JSON.stringify({}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось синхронизировать шаблоны WhatsApp");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(
		res,
		whatsappTemplatesSyncResponseSchema,
		"Некорректный ответ синхронизации шаблонов WhatsApp",
	);
}

export async function exportBotSourceZipStreamApi(
	botId: string,
	options?: CommunicationsRequestOptions,
): Promise<ExportStreamResult> {
	const trimmedBotId = botId.trim();
	if (!trimmedBotId) {
		throw new HttpResponseError("Укажите идентификатор бота.", 400);
	}
	const res = await fetch(
		apiPath(`/api/bots/${encodeURIComponent(trimmedBotId)}/export-zip`),
		{
			method: "GET",
			headers: denteClinicalReadHeaders({
				Accept: "application/zip",
				...stripCommAdminSecret(options?.headers),
			}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		throw await buildExportHttpError(
			res,
			"архива бота",
			"Не удалось выгрузить архив бота",
		);
	}
	const contentType = res.headers.get("content-type") ?? "application/zip";
	const filename = parseContentDispositionFilename(
		res.headers.get("content-disposition"),
		"dente-bot-bundle.zip",
	);
	return {
		stream: res.body,
		filename,
		contentType,
		response: res,
	};
}

export type MessengerBridgeProvider = "wazzup24" | "radist" | "pact" | "green_api" | string;

export async function probeMessengerBridgeApi(
	provider: MessengerBridgeProvider,
	options?: CommunicationsRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedProvider = provider.trim();
	if (!trimmedProvider) {
		throw new HttpResponseError("Укажите провайдера мессенджер-шлюза.", 400);
	}
	const res = await fetch(
		apiPath(`/api/communications/bridges/${encodeURIComponent(trimmedProvider)}/probe`),
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				Accept: "application/json",
				"Content-Type": "application/json",
				"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
				...stripCommAdminSecret(options?.headers),
			}),
			body: JSON.stringify({}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось проверить соединение с мессенджер-шлюзом");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(
		res,
		genericCommObjectSchema,
		"Некорректный ответ проверки мессенджер-шлюза",
	);
}

export interface SendViaMessengerBridgePayload {
	readonly recipient: string;
	readonly text?: string | undefined;
	readonly mediaUrl?: string | undefined;
	readonly fileName?: string | undefined;
	readonly patientId?: string | null | undefined;
	readonly channel?: string | undefined;
	readonly scope?: "service" | "marketing" | undefined;
	readonly isCampaignOrBulk?: boolean | undefined;
	readonly enforceQuietHoursForService?: boolean | undefined;
	readonly requireExplicitMessengerConsent?: boolean | undefined;
	readonly templateId?: string | undefined;
	readonly templateValues?: readonly string[] | undefined;
}

export async function sendViaMessengerBridgeApi(
	provider: MessengerBridgeProvider,
	payload: SendViaMessengerBridgePayload,
	options?: CommunicationsRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedProvider = provider.trim();
	const recipient = payload.recipient.trim();
	if (!trimmedProvider || !recipient) {
		throw new HttpResponseError("Укажите провайдера и получателя сообщения.", 400);
	}
	const res = await fetch(
		apiPath(`/api/communications/bridges/${encodeURIComponent(trimmedProvider)}/send`),
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				Accept: "application/json",
				"Content-Type": "application/json",
				"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
				...stripCommAdminSecret(options?.headers),
			}),
			body: JSON.stringify({
				recipient,
				...(payload.text !== undefined ? { text: payload.text } : {}),
				...(payload.mediaUrl !== undefined ? { mediaUrl: payload.mediaUrl } : {}),
				...(payload.fileName !== undefined ? { fileName: payload.fileName } : {}),
				...(payload.patientId !== undefined ? { patientId: payload.patientId } : {}),
				...(payload.channel !== undefined ? { channel: payload.channel } : {}),
				...(payload.scope !== undefined ? { scope: payload.scope } : {}),
				...(payload.isCampaignOrBulk !== undefined
					? { isCampaignOrBulk: payload.isCampaignOrBulk }
					: {}),
				...(payload.enforceQuietHoursForService !== undefined
					? { enforceQuietHoursForService: payload.enforceQuietHoursForService }
					: {}),
				...(payload.requireExplicitMessengerConsent !== undefined
					? { requireExplicitMessengerConsent: payload.requireExplicitMessengerConsent }
					: {}),
				...(payload.templateId !== undefined ? { templateId: payload.templateId } : {}),
				...(payload.templateValues !== undefined
					? { templateValues: [...payload.templateValues] }
					: {}),
			}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось отправить сообщение через шлюз");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(
		res,
		genericCommObjectSchema,
		"Некорректный ответ отправки сообщения через шлюз",
	);
}
