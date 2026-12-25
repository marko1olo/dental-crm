import type { MessageTemplate, MessageTemplateChannel } from "@dental/shared";
import { z } from "zod";
import { HttpResponseError, isPlainRecord } from "../../../../lib/apiResponseHandler";
import {
	settingsGetUnknown,
	settingsMutateUnknown,
	settingsRequestRawResult,
} from "../../../../services/settingsApi";
import {
	fetchTelegramOutboxApi,
	sendDueTelegramOutboxApi,
} from "../../../../services/telegramApi";
import { denteClinicalReadHeaders } from "../../../../lib/denteRequestHeaders";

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

export async function fetchMessengersOverview(): Promise<readonly ChannelOverviewEntry[]> {
	const payload = await settingsGetUnknown(
		"/api/messengers/overview",
		undefined,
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
	const payload = await settingsGetUnknown(
		"/api/telegram/bot/status",
		undefined,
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
	const payload = await settingsMutateUnknown(
		"POST",
		"/api/telegram/bot/connect",
		params,
		undefined,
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
	await settingsMutateUnknown(
		"POST",
		"/api/telegram/bot/disconnect",
		{},
		undefined,
		"Не удалось отключить Telegram-бота",
	);
}

export async function fetchTelegramOutbox(): Promise<readonly TelegramOutboxEntryDto[]> {
	const payload = await fetchTelegramOutboxApi(
		new URLSearchParams({ limit: "20" }),
		denteClinicalReadHeaders({ Accept: "application/json" }),
	);
	const rows: TelegramOutboxEntryDto[] = [];
	for (const item of payload.items) {
		rows.push({
			id: item.id || String(rows.length + 1),
			recipient: item.chatLinkId || item.subjectId || "Получатель",
			text: item.previewText || item.title || "",
			status: item.deliveryStatus || "queued",
			createdAt: item.scheduledAt || new Date().toISOString(),
			error: item.blockedReason ?? null,
		});
	}
	return rows;
}

export async function flushTelegramOutbox(): Promise<number> {
	const payload = await sendDueTelegramOutboxApi(
		"",
		{ dryRun: false, limit: 25 },
		denteClinicalReadHeaders({ Accept: "application/json" }),
	);
	return typeof payload.sentCount === "number" ? payload.sentCount : 0;
}

export interface WhatsappRawApiResult {
	readonly ok: boolean;
	readonly status: number;
	readonly text: string;
	readonly data: unknown;
}

export async function startWhatsappQrSessionRaw(params: {
	readonly phone?: string | null | undefined;
	readonly forceRefresh?: boolean | undefined;
}): Promise<WhatsappRawApiResult> {
	return settingsRequestRawResult("POST", "/api/whatsapp/qr/session/start", {
		...(params.phone !== undefined ? { phone: params.phone } : {}),
		...(params.forceRefresh !== undefined ? { forceRefresh: params.forceRefresh } : {}),
	});
}

export async function fetchWhatsappQrStatusRaw(): Promise<WhatsappRawApiResult> {
	return settingsRequestRawResult("GET", "/api/whatsapp/qr/session/status");
}

export async function startWhatsappQrSession(): Promise<WhatsappGatewayStatusDto> {
	const res = await startWhatsappQrSessionRaw({});
	if (!res.ok) {
		const errMsg =
			isPlainRecord(res.data) && typeof res.data.message === "string" && res.data.message.trim()
				? res.data.message.trim()
				: "Не удалось запустить QR-сессию WhatsApp";
		throw new HttpResponseError(errMsg, res.status);
	}
	return parseWhatsappGatewayStatus(res.data);
}

export async function fetchWhatsappQrStatus(): Promise<WhatsappGatewayStatusDto> {
	const res = await fetchWhatsappQrStatusRaw();
	if (!res.ok) {
		const errMsg =
			isPlainRecord(res.data) && typeof res.data.message === "string" && res.data.message.trim()
				? res.data.message.trim()
				: "Не удалось проверить статус WhatsApp-шлюза";
		throw new HttpResponseError(errMsg, res.status);
	}
	return parseWhatsappGatewayStatus(res.data);
}

export async function disconnectWhatsappQrSession(): Promise<void> {
	await settingsMutateUnknown(
		"POST",
		"/api/whatsapp/qr/session/disconnect",
		{},
		undefined,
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

export interface VkBotSettingsDto {
	readonly configured: boolean;
	readonly groupId: string | null;
	readonly tokenMasked: string | null;
	readonly secretKey: string;
	readonly confirmationCode: string;
	readonly webhookUrl: string;
	readonly isEnabled: boolean;
	readonly isActive: boolean;
	readonly updatedAt: string | null;
}

const vkBotSettingsSchema = z.object({
	configured: z.boolean().optional().default(false),
	groupId: z.string().nullable().optional().default(null),
	tokenMasked: z.string().nullable().optional().default(null),
	secretKey: z.string().optional().default(""),
	confirmationCode: z.string().nullable().optional().transform((v) => v ?? ""),
	webhookUrl: z.string().nullable().optional().transform((v) => v ?? ""),
	isEnabled: z.boolean().optional().default(false),
	isActive: z.boolean().optional().default(false),
	updatedAt: z.string().nullable().optional().default(null),
});

export async function fetchVkBotSettings(): Promise<VkBotSettingsDto> {
	const payload = await settingsGetUnknown(
		"/api/vk/bot/settings",
		undefined,
		"Не удалось загрузить настройки сообщества ВКонтакте",
	);
	const parsed = vkBotSettingsSchema.safeParse(payload);
	if (!parsed.success) {
		return {
			configured: false,
			groupId: null,
			tokenMasked: null,
			secretKey: "",
			confirmationCode: "",
			webhookUrl: "",
			isEnabled: false,
			isActive: false,
			updatedAt: null,
		};
	}
	return parsed.data;
}

export async function sendVkTestMessage(params: {
	readonly peerId: string;
	readonly message: string;
}): Promise<void> {
	await settingsMutateUnknown(
		"POST",
		"/api/vk/bot/test-message",
		{
			recipientId: params.peerId,
			message: params.message,
		},
		undefined,
		"Не удалось отправить тестовое сообщение ВКонтакте",
	);
}

export async function fetchMessageTemplates(): Promise<readonly MessageTemplate[]> {
	const payload = await settingsGetUnknown(
		"/api/v1/message-templates",
		undefined,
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
	const payload = await settingsMutateUnknown(
		templateId ? "PUT" : "POST",
		url,
		input,
		undefined,
		"Не удалось сохранить шаблон сообщения",
	);
	const parsed = messageTemplateResponseSchema.safeParse(payload);
	if (!parsed.success) {
		throw new Error("Некорректный ответ сервера при сохранении шаблона");
	}
	return parsed.data;
}

export async function deleteMessageTemplate(id: string): Promise<void> {
	await settingsMutateUnknown(
		"DELETE",
		`/api/v1/message-templates/${encodeURIComponent(id)}`,
		undefined,
		undefined,
		"Не удалось удалить шаблон сообщения",
	);
}
