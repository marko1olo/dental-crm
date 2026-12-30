import type { MessageTemplate, MessageTemplateChannel } from "@dental/shared";
import { z } from "zod";
import { HttpResponseError, isPlainRecord } from "../../../../lib/apiResponseHandler";
import { clientLogger } from "../../../../services/logging/clientLogger";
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

const overviewChannelItemSchema = z.object({
	id: z.string(),
	title: z.string().optional(),
	channel: z.string().optional(),
	status: z.string().optional(),
	statusText: z.string().optional(),
	details: z.string().optional(),
	label: z.string().optional(),
	configured: z.boolean().optional(),
	connected: z.boolean().optional(),
	summary: z.string().optional(),
});

const overviewResponseSchema = z.object({
	channels: z.array(overviewChannelItemSchema).optional(),
});

const CHANNEL_GROUP_META: Readonly<
	Record<ChannelId, { readonly label: string; readonly fallbackSummary: string }>
> = {
	telegram: { label: "Telegram", fallbackSummary: "Бот клиники и рассылка записей" },
	whatsapp: { label: "WhatsApp", fallbackSummary: "Деловая переписка и напоминания" },
	vk: { label: "ВКонтакте", fallbackSummary: "Сообщения из сообщества клиники" },
	max: { label: "MAX", fallbackSummary: "Российский деловой мессенджер" },
	sms: { label: "SMS-шлюз", fallbackSummary: "Резервная доставка кодов и визитов" },
};

function resolveGroupChannelId(raw: z.infer<typeof overviewChannelItemSchema>): ChannelId | null {
	const candidate = (raw.channel ?? raw.id).trim().toLowerCase();
	if (candidate === "telegram" || candidate.startsWith("tg_")) return "telegram";
	if (candidate === "whatsapp" || candidate.startsWith("wa_")) return "whatsapp";
	if (candidate === "vk" || candidate.startsWith("vk_")) return "vk";
	if (candidate === "max" || candidate.startsWith("max_")) return "max";
	if (candidate === "sms" || candidate.startsWith("sms_")) return "sms";
	return null;
}

export function mapMessengersOverviewEntries(
	rawChannels: ReadonlyArray<z.infer<typeof overviewChannelItemSchema>>,
): readonly ChannelOverviewEntry[] {
	const grouped = new Map<ChannelId, ChannelOverviewEntry>();
	for (const ch of rawChannels) {
		const groupId = resolveGroupChannelId(ch);
		if (!groupId) continue;
		const isConnected = ch.status === "connected" || ch.connected === true;
		const isConfigured =
			isConnected ||
			ch.status === "pending_qr" ||
			ch.status === "configured" ||
			ch.configured === true;
		const meta = CHANNEL_GROUP_META[groupId];
		const note = ch.details?.trim() || ch.summary?.trim() || ch.statusText?.trim() || "";
		const prev = grouped.get(groupId);
		if (!prev) {
			grouped.set(groupId, {
				id: groupId,
				label: ch.label?.trim() || meta.label,
				configured: isConfigured,
				connected: isConnected,
				summary: note || meta.fallbackSummary,
			});
		} else {
			grouped.set(groupId, {
				id: groupId,
				label: prev.label,
				configured: prev.configured || isConfigured,
				connected: prev.connected || isConnected,
				summary: isConnected && note ? note : prev.summary,
			});
		}
	}
	const ordered: ChannelId[] = ["telegram", "whatsapp", "vk", "max", "sms"];
	return ordered
		.map((id) => grouped.get(id))
		.filter((entry): entry is ChannelOverviewEntry => entry !== undefined);
}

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
		clientLogger.warn("[integrationsApi] Invalid /api/messengers/overview payload", {
			module: "IntegrationsApi",
			issues: parsed.success ? ["missing channels array"] : parsed.error.issues,
		});
		throw new Error(
			"Не удалось загрузить обзор каналов связи — сервер вернул некорректный ответ. Нажмите «Повторить».",
		);
	}
	return mapMessengersOverviewEntries(parsed.data.channels);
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
	readonly secretKey: string | null;
	readonly secretKeyMasked: string | null;
	readonly hasSecretKey: boolean;
	readonly confirmationCode: string | null;
	readonly confirmationCodeMasked: string | null;
	readonly hasConfirmationCode: boolean;
	readonly webhookUrl: string;
	readonly isEnabled: boolean;
	readonly isActive: boolean;
	readonly updatedAt: string | null;
}

const vkBotSettingsSchema = z.object({
	configured: z.boolean().optional().default(false),
	groupId: z.string().nullable().optional().default(null),
	tokenMasked: z.string().nullable().optional().default(null),
	secretKey: z.string().nullable().optional().transform((v) => v ?? null),
	secretKeyMasked: z.string().nullable().optional().default(null),
	hasSecretKey: z.boolean().optional().default(false),
	confirmationCode: z.string().nullable().optional().transform((v) => v ?? null),
	confirmationCodeMasked: z.string().nullable().optional().default(null),
	hasConfirmationCode: z.boolean().optional().default(false),
	webhookUrl: z.string().nullable().optional().transform((v) => v ?? ""),
	isEnabled: z.boolean().optional().default(false),
	isActive: z.boolean().optional().default(false),
	updatedAt: z.string().nullable().optional().default(null),
});

export interface ConnectVkBotInput {
	readonly groupId: string;
	readonly groupToken: string;
	readonly secretKey?: string | undefined;
	readonly confirmationCode?: string | undefined;
	readonly isEnabled?: boolean | undefined;
}

const vkGroupProfileSchema = z.object({
	id: z.number(),
	name: z.string(),
	screen_name: z.string().optional().default(""),
	photo_200: z.string().optional(),
});

const connectVkBotResponseSchema = z.object({
	ok: z.boolean().optional().default(true),
	group: vkGroupProfileSchema.optional(),
	webhookUrl: z.string().nullable().optional().transform((v) => v ?? ""),
	secretKey: z.string().nullable().optional().transform((v) => v ?? null),
	secretKeyMasked: z.string().nullable().optional().default(null),
	confirmationCode: z.string().nullable().optional().transform((v) => v ?? null),
	tokenMasked: z.string().nullable().optional().default(null),
	isEnabled: z.boolean().optional(),
	isActive: z.boolean().optional(),
});

export type ConnectVkBotResult = z.infer<typeof connectVkBotResponseSchema>;

export async function fetchVkBotSettings(): Promise<VkBotSettingsDto> {
	const payload = await settingsGetUnknown(
		"/api/vk/bot/settings",
		undefined,
		"Не удалось загрузить настройки сообщества ВКонтакте",
	);
	const parsed = vkBotSettingsSchema.safeParse(payload);
	if (!parsed.success) {
		clientLogger.warn("[integrationsApi] Invalid /api/vk/bot/settings payload", {
			module: "IntegrationsApi",
			issues: parsed.error.issues,
		});
		throw new Error(
			"Не удалось загрузить настройки сообщества ВКонтакте — сервер вернул некорректный ответ. Нажмите «Повторить».",
		);
	}
	return parsed.data;
}

export async function connectVkBotCommunity(
	params: ConnectVkBotInput,
): Promise<ConnectVkBotResult> {
	const body: Record<string, unknown> = {
		groupId: params.groupId,
		groupToken: params.groupToken,
		isEnabled: params.isEnabled ?? true,
		...(params.secretKey !== undefined && params.secretKey.trim().length > 0
			? { secretKey: params.secretKey.trim() }
			: {}),
		...(params.confirmationCode !== undefined && params.confirmationCode.trim().length > 0
			? { confirmationCode: params.confirmationCode.trim() }
			: {}),
	};
	const payload = await settingsMutateUnknown(
		"POST",
		"/api/vk/bot/connect",
		body,
		undefined,
		"Не удалось сохранить настройки сообщества ВКонтакте",
	);
	const parsed = connectVkBotResponseSchema.safeParse(payload);
	if (!parsed.success) {
		clientLogger.warn("[integrationsApi] Invalid /api/vk/bot/connect payload", {
			module: "IntegrationsApi",
			issues: parsed.error.issues,
		});
		throw new Error(
			"Настройки отправлены, но сервер вернул некорректный ответ. Проверьте подключение и повторите.",
		);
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

export interface SavedBotChannelSummary {
	readonly isActive: boolean;
	readonly hasToken: boolean;
	readonly botUsername?: string | undefined;
	readonly provider?: "cloud_api" | "green_api" | string | undefined;
	readonly greenApiInstanceId?: string | undefined;
	readonly phoneNumberId?: string | undefined;
	readonly isEnabled?: boolean | undefined;
}

export interface SavedBotConfigsMap {
	telegram?: SavedBotChannelSummary | undefined;
	vk?: SavedBotChannelSummary | undefined;
	whatsapp?: SavedBotChannelSummary | undefined;
	max?: SavedBotChannelSummary | undefined;
	whatsappConfigs?: readonly SavedBotChannelSummary[] | undefined;
}

export interface SaveBotConfigInput {
	readonly channel: "telegram" | "vk" | "whatsapp" | "max";
	readonly botConfigId?: string | undefined;
	readonly clinicId?: string | null | undefined;
	readonly token?: string | undefined;
	readonly secretKey?: string | undefined;
	readonly confirmationCode?: string | undefined;
	readonly groupId?: string | undefined;
	readonly phoneNumberId?: string | undefined;
	readonly provider?: "cloud_api" | "green_api" | undefined;
	readonly greenApiInstanceId?: string | undefined;
	readonly greenApiToken?: string | undefined;
	readonly maxBotId?: string | undefined;
	readonly isActive: boolean;
	readonly enabledPlugins?: readonly string[] | undefined;
}

const saveBotConfigResultSchema = z
	.object({
		ok: z.literal(true),
		botId: z.string(),
		channel: z.enum(["telegram", "vk", "whatsapp", "max"]),
		isActive: z.boolean(),
		tokenMasked: z.string().nullable().optional(),
	})
	.passthrough();

export type SaveBotConfigResult = z.infer<typeof saveBotConfigResultSchema>;

function parseSavedBotChannelNode(node: unknown): SavedBotChannelSummary | null {
	if (!isPlainRecord(node)) return null;
	const isActive = node.isActive === true;
	const hasToken = typeof node.tokenMasked === "string" && node.tokenMasked.trim().length > 0;
	const botUsername =
		typeof node.botUsername === "string" && node.botUsername.trim().length > 0
			? node.botUsername.trim()
			: undefined;
	const provider =
		typeof node.provider === "string" && node.provider.trim().length > 0
			? node.provider.trim()
			: undefined;
	const greenApiInstanceId =
		typeof node.greenApiInstanceId === "string" && node.greenApiInstanceId.trim().length > 0
			? node.greenApiInstanceId.trim()
			: undefined;
	const phoneNumberId =
		typeof node.phoneNumberId === "string" && node.phoneNumberId.trim().length > 0
			? node.phoneNumberId.trim()
			: undefined;
	const isEnabled = typeof node.isEnabled === "boolean" ? node.isEnabled : undefined;
	return {
		isActive,
		hasToken,
		...(botUsername !== undefined ? { botUsername } : {}),
		...(provider !== undefined ? { provider } : {}),
		...(greenApiInstanceId !== undefined ? { greenApiInstanceId } : {}),
		...(phoneNumberId !== undefined ? { phoneNumberId } : {}),
		...(isEnabled !== undefined ? { isEnabled } : {}),
	};
}

export function parseSavedBotConfigsPayload(raw: unknown): SavedBotConfigsMap | null {
	if (!isPlainRecord(raw)) return null;
	const parsed: SavedBotConfigsMap = {};
	const channels: readonly ("telegram" | "vk" | "whatsapp" | "max")[] = [
		"telegram",
		"vk",
		"whatsapp",
		"max",
	];
	for (const ch of channels) {
		const summary = parseSavedBotChannelNode(raw[ch]);
		if (summary) {
			parsed[ch] = summary;
		}
	}
	if (Array.isArray(raw.whatsappConfigs)) {
		const waList: SavedBotChannelSummary[] = [];
		for (const item of raw.whatsappConfigs) {
			const summary = parseSavedBotChannelNode(item);
			if (summary) {
				waList.push(summary);
			}
		}
		parsed.whatsappConfigs = waList;
	}
	return parsed;
}

export function resolveSavedWhatsappConfig(
	configs: SavedBotConfigsMap | null | undefined,
	provider: "cloud_api" | "green_api",
): SavedBotChannelSummary | null {
	if (!configs) return null;
	if (configs.whatsappConfigs !== undefined) {
		const matching = configs.whatsappConfigs.filter((entry) => entry.provider === provider);
		if (matching.length === 0) return null;
		return (
			matching.find((entry) => entry.isActive && entry.hasToken) ??
			matching.find((entry) => entry.isActive) ??
			matching.find((entry) => entry.hasToken) ??
			matching[0] ??
			null
		);
	}
	if (configs.whatsapp?.provider === provider) {
		return configs.whatsapp;
	}
	return null;
}

export function upsertSavedWhatsappProviderConfig(
	prev: SavedBotConfigsMap | null,
	next: SavedBotChannelSummary,
): SavedBotConfigsMap {
	const base: SavedBotConfigsMap = prev ? { ...prev } : {};
	const currentList: SavedBotChannelSummary[] =
		base.whatsappConfigs !== undefined
			? [...base.whatsappConfigs]
			: base.whatsapp
				? [base.whatsapp]
				: [];
	const targetProvider = next.provider;
	const nextList = targetProvider
		? [...currentList.filter((item) => item.provider !== targetProvider), next]
		: [...currentList, next];
	const nextPrimary =
		nextList.find((item) => item.provider === "cloud_api") ??
		nextList[0] ??
		next;
	return {
		...base,
		whatsapp: nextPrimary,
		whatsappConfigs: nextList,
	};
}

export async function fetchSavedBotConfigsApi(
	options?: Parameters<typeof settingsGetUnknown>[1],
): Promise<SavedBotConfigsMap> {
	const payload = await settingsGetUnknown(
		"/api/bots/configs",
		options,
		"Не удалось загрузить сохранённые настройки каналов",
	);
	const parsed = parseSavedBotConfigsPayload(payload);
	if (!parsed) {
		clientLogger.warn("[integrationsApi] Invalid /api/bots/configs payload", {
			module: "IntegrationsApi",
		});
		throw new HttpResponseError(
			"Не удалось загрузить настройки каналов — сервер вернул некорректный ответ. Нажмите «Повторить».",
			502,
		);
	}
	return parsed;
}

export async function saveBotConfigApi(
	input: SaveBotConfigInput,
	options?: Parameters<typeof settingsMutateUnknown>[3],
): Promise<SaveBotConfigResult> {
	if (input.channel === "whatsapp" && input.provider === "green_api") {
		const trimmedInstanceId = input.greenApiInstanceId?.trim() ?? "";
		if (!trimmedInstanceId) {
			throw new HttpResponseError("Укажите номер инстанса Green-API.", 400);
		}
	}

	const cleanOptional = (val: string | undefined): string | undefined => {
		const trimmed = val?.trim();
		return trimmed && trimmed.length > 0 ? trimmed : undefined;
	};
	const cleanSecret = (val: string | undefined): string | undefined => {
		const trimmed = val?.trim();
		if (!trimmed || trimmed.includes("****")) return undefined;
		return trimmed;
	};

	const token = cleanSecret(input.token);
	const secretKey = cleanSecret(input.secretKey);
	const greenApiToken = cleanSecret(input.greenApiToken);
	const confirmationCode = cleanOptional(input.confirmationCode);
	const groupId = cleanOptional(input.groupId);
	const phoneNumberId = cleanOptional(input.phoneNumberId);
	const greenApiInstanceId = cleanOptional(input.greenApiInstanceId);
	const maxBotId = cleanOptional(input.maxBotId);

	const body: Record<string, unknown> = {
		channel: input.channel,
		botConfigId: input.botConfigId?.trim() || "default",
		isActive: input.isActive,
		...(input.clinicId !== undefined ? { clinicId: input.clinicId } : {}),
		...(token !== undefined ? { token } : {}),
		...(secretKey !== undefined ? { secretKey } : {}),
		...(confirmationCode !== undefined ? { confirmationCode } : {}),
		...(groupId !== undefined ? { groupId } : {}),
		...(phoneNumberId !== undefined ? { phoneNumberId } : {}),
		...(input.provider !== undefined ? { provider: input.provider } : {}),
		...(greenApiInstanceId !== undefined ? { greenApiInstanceId } : {}),
		...(greenApiToken !== undefined ? { greenApiToken } : {}),
		...(maxBotId !== undefined ? { maxBotId } : {}),
		...(input.enabledPlugins !== undefined ? { enabledPlugins: [...input.enabledPlugins] } : {}),
	};

	const payload = await settingsMutateUnknown(
		"POST",
		"/api/bots/configs",
		body,
		options,
		"Не удалось сохранить настройки канала",
	);
	const parsed = saveBotConfigResultSchema.safeParse(payload);
	if (!parsed.success) {
		clientLogger.warn("[integrationsApi] Invalid POST /api/bots/configs payload", {
			module: "IntegrationsApi",
			issues: parsed.error.issues,
		});
		throw new HttpResponseError(
			"Настройки отправлены, но сервер вернул некорректный ответ. Нажмите «Повторить».",
			502,
		);
	}
	return parsed.data;
}
