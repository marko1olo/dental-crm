import {
	generateUuidV7,
	type MessageTemplate,
	type MessageTemplateChannel,
} from "@dental/shared";
import { z } from "zod";
import {
	HttpResponseError,
	isPlainRecord,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../../../../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../../../lib/denteRequestHeaders";

export type ChannelId = "telegram" | "whatsapp" | "vk" | "max" | "sms";

export interface ChannelOverviewEntry {
	readonly id: ChannelId;
	readonly label: string;
	readonly configured: boolean;
	readonly connected: boolean;
	readonly summary: string;
}

const overviewResponseSchema = z.object({
	channels: z
		.array(
			z.object({
				id: z.string(),
				label: z.string().optional(),
				configured: z.boolean().optional(),
				connected: z.boolean().optional(),
				summary: z.string().optional(),
			}),
		)
		.optional(),
});

export interface TelegramBotStatusDto {
	readonly connected: boolean;
	readonly username?: string | null | undefined;
	readonly mode?: string | undefined;
	readonly lastError?: string | null | undefined;
	readonly webhookUrl?: string | null | undefined;
}

export interface TelegramOutboxEntryDto {
	readonly id: string;
	readonly recipient: string;
	readonly text: string;
	readonly status: string;
	readonly createdAt: string;
	readonly error?: string | null | undefined;
}

export interface WhatsappGatewayStatusDto {
	readonly qrConnected: boolean;
	readonly qrState?: string | undefined;
	readonly qrCodeDataUrl?: string | null | undefined;
	readonly wabaConnected: boolean;
	readonly detail?: string | undefined;
}

export interface MessageTemplateInput {
	readonly title: string;
	readonly channel: MessageTemplateChannel;
	readonly intent: string;
	readonly templateText: string;
	readonly isActive: boolean;
}

async function fetchJsonStrict(
	url: string,
	init: RequestInit,
	fallbackError: string,
): Promise<unknown> {
	const res = await fetch(url, init);
	if (!res.ok) {
		const message = await readApiErrorMessage(res, fallbackError);
		throw new HttpResponseError(message, res.status);
	}
	const raw: unknown = await res.json();
	return unwrapApiEnvelope(raw);
}

export async function fetchMessengersOverview(): Promise<readonly ChannelOverviewEntry[]> {
	const payload = await fetchJsonStrict(
		"/api/messengers/overview",
		{
			method: "GET",
			headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		},
		"Не удалось загрузить обзор каналов связи",
	);
	const parsed = overviewResponseSchema.safeParse(payload);
	if (!parsed.success || !parsed.data.channels) {
		return [];
	}
	const result: ChannelOverviewEntry[] = [];
	for (const ch of parsed.data.channels) {
		if (
			ch.id === "telegram" ||
			ch.id === "whatsapp" ||
			ch.id === "vk" ||
			ch.id === "max" ||
			ch.id === "sms"
		) {
			result.push({
				id: ch.id,
				label: ch.label ?? ch.id.toUpperCase(),
				configured: Boolean(ch.configured),
				connected: Boolean(ch.connected),
				summary: ch.summary ?? "",
			});
		}
	}
	return result;
}

export async function fetchTelegramHubStatus(): Promise<TelegramBotStatusDto> {
	const payload = await fetchJsonStrict(
		"/api/telegram/bot/status",
		{
			method: "GET",
			headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		},
		"Не удалось получить статус Telegram-бота",
	);
	if (!isPlainRecord(payload)) {
		return { connected: false };
	}
	return {
		connected: Boolean(payload.connected),
		username: typeof payload.username === "string" ? payload.username : null,
		mode: typeof payload.mode === "string" ? payload.mode : undefined,
		lastError: typeof payload.lastError === "string" ? payload.lastError : null,
		webhookUrl: typeof payload.webhookUrl === "string" ? payload.webhookUrl : null,
	};
}

export async function connectTelegramBot(params: {
	readonly mode?: string | undefined;
	readonly webhookUrl?: string | undefined;
	readonly adminBotUsername?: string | undefined;
}): Promise<TelegramBotStatusDto> {
	const payload = await fetchJsonStrict(
		"/api/telegram/bot/connect",
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(params),
		},
		"Не удалось подключить Telegram-бота",
	);
	if (!isPlainRecord(payload)) {
		return { connected: false };
	}
	return {
		connected: Boolean(payload.connected ?? true),
		username: typeof payload.username === "string" ? payload.username : null,
		webhookUrl: typeof payload.webhookUrl === "string" ? payload.webhookUrl : null,
	};
}

export async function disconnectTelegramBot(): Promise<void> {
	await fetchJsonStrict(
		"/api/telegram/bot/disconnect",
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify({}),
		},
		"Не удалось отключить Telegram-бота",
	);
}

export async function fetchTelegramOutbox(): Promise<readonly TelegramOutboxEntryDto[]> {
	const payload = await fetchJsonStrict(
		"/api/telegram/outbox?limit=20",
		{
			method: "GET",
			headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		},
		"Не удалось загрузить очередь сообщений Telegram",
	);
	const list = isPlainRecord(payload) && Array.isArray(payload.items)
		? payload.items
		: Array.isArray(payload)
			? payload
			: [];
	const rows: TelegramOutboxEntryDto[] = [];
	for (const item of list) {
		if (!isPlainRecord(item)) continue;
		rows.push({
			id: typeof item.id === "string" ? item.id : String(rows.length + 1),
			recipient: typeof item.recipient === "string" ? item.recipient : "Получатель",
			text: typeof item.text === "string" ? item.text : "",
			status: typeof item.status === "string" ? item.status : "queued",
			createdAt: typeof item.createdAt === "string" ? item.createdAt : new Date().toISOString(),
			error: typeof item.error === "string" ? item.error : null,
		});
	}
	return rows;
}

export async function flushTelegramOutbox(): Promise<number> {
	const payload = await fetchJsonStrict(
		"/api/telegram/outbox/send-due",
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify({}),
		},
		"Не удалось отправить очередь Telegram",
	);
	if (isPlainRecord(payload) && typeof payload.sent === "number") {
		return payload.sent;
	}
	return 0;
}

export async function startWhatsappQrSession(): Promise<WhatsappGatewayStatusDto> {
	const payload = await fetchJsonStrict(
		"/api/whatsapp/qr/session/start",
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify({}),
		},
		"Не удалось запустить QR-сессию WhatsApp",
	);
	return parseWhatsappGatewayStatus(payload);
}

export async function fetchWhatsappQrStatus(): Promise<WhatsappGatewayStatusDto> {
	const payload = await fetchJsonStrict(
		"/api/whatsapp/qr/session/status",
		{
			method: "GET",
			headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		},
		"Не удалось проверить статус WhatsApp-шлюза",
	);
	return parseWhatsappGatewayStatus(payload);
}

export async function disconnectWhatsappQrSession(): Promise<void> {
	await fetchJsonStrict(
		"/api/whatsapp/qr/session/disconnect",
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify({}),
		},
		"Не удалось завершить QR-сессию WhatsApp",
	);
}

function parseWhatsappGatewayStatus(payload: unknown): WhatsappGatewayStatusDto {
	if (!isPlainRecord(payload)) {
		return { qrConnected: false, wabaConnected: false };
	}
	return {
		qrConnected: Boolean(payload.connected ?? payload.qrConnected),
		qrState: typeof payload.state === "string" ? payload.state : undefined,
		qrCodeDataUrl: typeof payload.qrDataUrl === "string" ? payload.qrDataUrl : null,
		wabaConnected: Boolean(payload.wabaConnected),
		detail: typeof payload.detail === "string" ? payload.detail : undefined,
	};
}

export async function sendVkTestMessage(params: {
	readonly peerId: string;
	readonly message: string;
}): Promise<void> {
	await fetchJsonStrict(
		"/api/vk/bot/test-message",
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(params),
		},
		"Не удалось отправить тестовое сообщение ВКонтакте",
	);
}

export async function fetchMessageTemplates(): Promise<readonly MessageTemplate[]> {
	const payload = await fetchJsonStrict(
		"/api/v1/message-templates",
		{
			method: "GET",
			headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		},
		"Не удалось загрузить шаблоны сообщений",
	);
	const list = Array.isArray(payload)
		? payload
		: isPlainRecord(payload) && Array.isArray(payload.templates)
			? payload.templates
			: [];
	return list.filter((item): item is MessageTemplate => isPlainRecord(item) && typeof item.id === "string");
}

const messageTemplateResponseSchema = z.object({
	id: z.string(),
	organizationId: z.string(),
	channel: z.enum(["telegram", "whatsapp", "sms", "max", "email"]),
	intent: z.string(),
	title: z.string(),
	templateText: z.string(),
	isActive: z.boolean(),
	createdAt: z.string().optional(),
	updatedAt: z.string().optional(),
});

export async function saveMessageTemplate(
	input: MessageTemplateInput,
	templateId?: string,
): Promise<MessageTemplate> {
	const url = templateId
		? `/api/v1/message-templates/${encodeURIComponent(templateId)}`
		: "/api/v1/message-templates";
	const payload = await fetchJsonStrict(
		url,
		{
			method: templateId ? "PUT" : "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(input),
		},
		"Не удалось сохранить шаблон сообщения",
	);
	const parsed = messageTemplateResponseSchema.safeParse(payload);
	if (!parsed.success) {
		throw new Error("Некорректный ответ сервера при сохранении шаблона");
	}
	return parsed.data;
}

export async function deleteMessageTemplate(id: string): Promise<void> {
	await fetchJsonStrict(
		`/api/v1/message-templates/${encodeURIComponent(id)}`,
		{
			method: "DELETE",
			headers: denteClinicalMutationHeaders({
				"Idempotency-Key": generateUuidV7(),
			}),
		},
		"Не удалось удалить шаблон сообщения",
	);
}
