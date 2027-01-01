/**
 * Единая точка отправки: канал → транспорт.
 *
 * ЗАЧЕМ: шесть транспортов (max, vk, telegram, whatsapp, sms, email) возвращают
 * свои формы результата и свои наборы классов ошибок. Диспетчеру нужен один вид
 * ответа, иначе логика повторов расползётся по каналам и в каждом будет своя.
 *
 * Здесь же честно закрыты каналы `phone` и `in_person`: они в принципе не
 * отправляются машиной — это задача сотруднику, а не сообщение. Такие строки
 * помечаются как `not_configured`, а не «отправлено».
 */

import { and, eq, inArray } from "drizzle-orm";
import { withTenantReadCtx, type TenantDb } from "../../db/rls.js";
import {
	denteMaxBotConfigs,
	denteTelegramBotConfigs,
	denteTelegramChatLinks,
	denteVkBotConfigs,
} from "../../db/schema.js";
import { clinicSettingsV2 } from "../../db/schema/settingsV2.js";
import {
	WHATSAPP_CLOUD_API_PROVIDER,
	resolveWabaAccessToken,
	selectWhatsappBotConfigInTx,
} from "../messaging/whatsappBotConfigSelector.js";
import { resolveSingleOrganizationId } from "../../security/publicTokenResolver.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	createMessengerBridgeAdapter,
	resolveActiveWhatsappBridgeInTx,
	type ResolvedClinicMessengerBridgeContext,
} from "./bridges/index.js";
import {
	isCircuitBreakerOpenError,
	outboundCircuitBreakerRegistry,
} from "../../lib/outboundCircuitBreaker.js";
import { VkApiClient } from "../bots/VkApiClient.js";
import { resolveOperationalVaultSecret } from "../settings/clinicSecretVaultService.js";
import { TelegramTokenVault } from "../telegram/TelegramTokenVault.js";
import {
	readSmtpCredentialsFromEnv,
	type SmtpCredentials,
	sendEmail,
} from "../../emailTransport.js";
import { parseMaxRecipient, sendMaxTextMessage } from "../../maxTransport.js";
import {
	readSmsCredentialsFromEnv,
	type SmsCredentials,
	sendSms,
} from "../../smsTransport.js";
import { sendTelegramTextMessage } from "../../telegramTransport.js";
import { decryptTelegramChatId } from "../../utils/telegramChatRef.js";
import {
	readWhatsappCredentials,
	sendWhatsappTextMessage,
	type WhatsappCredentials,
} from "../../whatsappTransport.js";
import { OmnichannelTokenVault } from "../bots/OmnichannelTokenVault.js";
import type {
	CommunicationChannelCode,
	CommunicationConsentScope,
	DeliveryErrorClass,
} from "./types.js";

const logger = createApiLogger("channelRouter");

export type TelegramReplyMarkup = {
	inline_keyboard: Array<Array<{ text: string; callback_data?: string; url?: string }>>;
};

export type { CommunicationChannelCode, CommunicationConsentScope };

/** Каналы, по которым сообщение действительно уходит машиной. */
export const MACHINE_DELIVERABLE_CHANNELS: readonly CommunicationChannelCode[] =
	["sms", "email", "whatsapp", "telegram", "max", "vk"];

export function isMachineDeliverableChannel(
	channel: string,
): channel is CommunicationChannelCode {
	return MACHINE_DELIVERABLE_CHANNELS.some((candidate) => candidate === channel);
}

export type ChannelSendResult =
	| {
			readonly ok: true;
			readonly providerMessageId: string | null;
			readonly segments: number | null;
	  }
	| {
			readonly ok: false;
			readonly errorClass: DeliveryErrorClass;
			readonly errorMessage: string;
			readonly retryAfterSeconds?: number | null | undefined;
	  };

export type SmsConfigErrorCode =
	| "SMS_PROVIDER_DISABLED"
	| "SMS_PROVIDER_UNSUPPORTED";

export type ChannelCredentialSet = {
	readonly sms: SmsCredentials | null;
	readonly smsErrorCode?: SmsConfigErrorCode | undefined;
	readonly smsErrorMessage?: string | undefined;
	readonly smtp: SmtpCredentials | null;
	readonly whatsapp: WhatsappCredentials | null;
	readonly telegramBotToken: string | null;
	/**
	 * Токен бота MAX. Берётся из колонки max_bot_token и только при включённой
	 * интеграции: token_secret_ref для этого не годится — туда соседние
	 * интеграции кладут маскированное значение.
	 */
	readonly maxBotToken: string | null;
	readonly vkGroupToken: string | null;
	readonly whatsappBridge?: ResolvedClinicMessengerBridgeContext | null | undefined;
	readonly rfMessengersOnly?: boolean | undefined;
};

/**
 * Токен Telegram берётся оттуда же, откуда его берёт routes/telegram.ts:
 * общий бот — из DENTE_TELEGRAM_BOT_TOKEN / TELEGRAM_BOT_TOKEN, собственный
 * бот клиники — из DENTE_TELEGRAM_OWN_BOT_TOKEN / DENTE_TELEGRAM_CLINIC_BOT_TOKEN.
 *
 * Поле `token_secret_ref` в базе для этого НЕ годится: в соседних интеграциях
 * туда кладут маскированное значение (routes/whatsapp.ts, routes/max.ts), и
 * старый services/notificationWorker.ts подставлял именно его как токен бота.
 */
function readTelegramBotToken(
	mode: string | null,
	env: NodeJS.ProcessEnv,
	allowGlobalEnvFallback: boolean,
): string | null {
	const value = (name: string) => env[name]?.trim() || null;
	if (mode === "disabled") return null;
	// Кросс-тенантная защита: глобальные env-переменные Telegram допустимы
	// только для подтверждённой single-org установки.
	if (!allowGlobalEnvFallback) return null;
	if (mode === "clinic_owned_bot") {
		return (
			value("DENTE_TELEGRAM_OWN_BOT_TOKEN") ??
			value("DENTE_TELEGRAM_CLINIC_BOT_TOKEN")
		);
	}
	return value("DENTE_TELEGRAM_BOT_TOKEN") ?? value("TELEGRAM_BOT_TOKEN");
}

export class ChannelSecretDecryptError extends Error {
	readonly code = "CHANNEL_SECRET_DECRYPT_FAILED";
	readonly statusCode = 500;
	readonly retryable = false;

	constructor(message: string) {
		super(message);
		this.name = "ChannelSecretDecryptError";
	}
}

/**
 * Учётные данные всех каналов организации — один раз на пачку сообщений, а не
 * на каждое: иначе на сотне напоминаний будет сотня лишних запросов к базе.
 */
async function safeVaultSecret(
	organizationId: string,
	secretKey: string,
	tx: TenantDb,
): Promise<string | null> {
	try {
		const resolved = await resolveOperationalVaultSecret(organizationId, secretKey, { tx });
		const val = resolved?.plaintext?.trim();
		return val ? val : null;
	} catch (err: unknown) {
		logger.error(
			{ err: safeLogError(err), organizationId, secretKey },
			"[channelRouter] Failed to decrypt clinic vault secret; refusing legacy/env fallback",
		);
		throw new ChannelSecretDecryptError(
			"Не удалось расшифровать ключ канала связи из хранилища клиники. Сохраните его заново в настройках.",
		);
	}
}

async function safeVaultSecretWithFallback(
	organizationId: string,
	primaryKey: string,
	legacyKey: string,
	tx: TenantDb,
): Promise<string | null> {
	const canonical = await safeVaultSecret(organizationId, primaryKey, tx);
	if (canonical) return canonical;
	return safeVaultSecret(organizationId, legacyKey, tx);
}

export function resolveSmsCredentialsSelection(params: {
	readonly organizationId: string;
	readonly rawProvider: string | null | undefined;
	readonly apiId: string | null | undefined;
	readonly login: string | null | undefined;
	readonly password: string | null | undefined;
	readonly sender: string | null | undefined;
	readonly baseUrl: string | null | undefined;
	readonly env: NodeJS.ProcessEnv;
}): {
	readonly sms: SmsCredentials | null;
	readonly smsErrorCode?: SmsConfigErrorCode | undefined;
	readonly smsErrorMessage?: string | undefined;
} {
	const apiId = params.apiId?.trim() || null;
	const login = params.login?.trim() || null;
	const password = params.password?.trim() || null;
	const sender = params.sender?.trim() || null;
	const baseUrlOverride = params.baseUrl?.trim().replace(/[/]+$/, "") || null;
	const explicitProvider = params.rawProvider?.trim().toLowerCase() || "";

	if (explicitProvider === "none") {
		return {
			sms: null,
			smsErrorCode: "SMS_PROVIDER_DISABLED",
			smsErrorMessage: "SMS-шлюз выключен в настройках клиники.",
		};
	}

	if (
		explicitProvider !== "" &&
		explicitProvider !== "smsc" &&
		explicitProvider !== "sms_ru" &&
		explicitProvider !== "smsru"
	) {
		logger.warn(
			{ organizationId: params.organizationId, smsProvider: explicitProvider },
			"[channelRouter] Unsupported SMS provider value in clinic settings",
		);
		return {
			sms: null,
			smsErrorCode: "SMS_PROVIDER_UNSUPPORTED",
			smsErrorMessage: "Указан неподдерживаемый SMS-провайдер в настройках клиники.",
		};
	}

	let providerId: "smsc" | "smsru" | null = null;
	if (explicitProvider === "smsc") {
		providerId = "smsc";
	} else if (explicitProvider === "sms_ru" || explicitProvider === "smsru") {
		providerId = "smsru";
	} else if (apiId) {
		providerId = "smsru";
	} else if (login && password) {
		providerId = "smsc";
	}

	if (providerId === "smsru" && apiId) {
		return {
			sms: {
				provider: "smsru",
				apiId,
				login: null,
				password: null,
				sender,
				baseUrl: baseUrlOverride ?? "https://sms.ru",
			},
		};
	}

	if (providerId === "smsc" && login && password) {
		return {
			sms: {
				provider: "smsc",
				apiId: null,
				login,
				password,
				sender,
				baseUrl: baseUrlOverride ?? "https://smsc.ru",
			},
		};
	}

	if (explicitProvider !== "") {
		const envCreds = readSmsCredentialsFromEnv(params.env);
		if (envCreds && envCreds.provider === providerId) {
			return { sms: envCreds };
		}
		return { sms: null };
	}

	return { sms: readSmsCredentialsFromEnv(params.env) };
}

export async function resolveChannelCredentials(
	organizationId: string,
	env: NodeJS.ProcessEnv = process.env,
	externalTx?: TenantDb | undefined,
): Promise<ChannelCredentialSet> {
	const loadFromTx = async (tx: TenantDb) => {
			const wa = await selectWhatsappBotConfigInTx(
				tx,
				organizationId,
				WHATSAPP_CLOUD_API_PROVIDER,
			);

			const [tg] = await tx
				.select({
					mode: denteTelegramBotConfigs.mode,
					tokenSecretRef: denteTelegramBotConfigs.tokenSecretRef,
					isActive: denteTelegramBotConfigs.isActive,
				})
				.from(denteTelegramBotConfigs)
				.where(eq(denteTelegramBotConfigs.organizationId, organizationId))
				.limit(1);

			const [max] = await tx
				.select({
					token: denteMaxBotConfigs.maxBotToken,
					tokenSecretRef: denteMaxBotConfigs.tokenSecretRef,
					isActive: denteMaxBotConfigs.isActive,
				})
				.from(denteMaxBotConfigs)
				.where(eq(denteMaxBotConfigs.organizationId, organizationId))
				.limit(1);

			const [vk] = await tx
				.select({
					groupToken: denteVkBotConfigs.groupToken,
					tokenSecretRef: denteVkBotConfigs.tokenSecretRef,
					isActive: denteVkBotConfigs.isActive,
					isEnabled: denteVkBotConfigs.isEnabled,
				})
				.from(denteVkBotConfigs)
				.where(eq(denteVkBotConfigs.organizationId, organizationId))
				.limit(1);

			const settingRows = await tx
				.select({
					settingKey: clinicSettingsV2.settingKey,
					valueJson: clinicSettingsV2.valueJson,
				})
				.from(clinicSettingsV2)
				.where(
					and(
						eq(clinicSettingsV2.organizationId, organizationId),
						inArray(clinicSettingsV2.settingKey, [
							"integrations.messengers.rf_messengers_only",
							"integrations.sms.provider",
						]),
					),
				);
			const rfMessengersOnly = settingRows.some(
				(r) =>
					r.settingKey === "integrations.messengers.rf_messengers_only" &&
					r.valueJson === true,
			);
			const smsProviderSettingRaw = settingRows.find(
				(r) => r.settingKey === "integrations.sms.provider",
			)?.valueJson;
			const smsProviderSetting =
				typeof smsProviderSettingRaw === "string" && smsProviderSettingRaw.trim().length > 0
					? smsProviderSettingRaw.trim()
					: null;
			const whatsappBridge = await resolveActiveWhatsappBridgeInTx(
				tx,
				organizationId,
			);

			// Sequential reads on the shared PG transaction client (avoids concurrent client.query() deprecation/race).
			const tgVaultToken = await safeVaultSecretWithFallback(organizationId, "integrations.telegram.bot_token", "telegram.bot_token", tx);
			const smsProvider =
				(await safeVaultSecretWithFallback(organizationId, "integrations.sms.provider", "sms.provider", tx)) ??
				smsProviderSetting;
			const smsApiId = await safeVaultSecretWithFallback(organizationId, "integrations.sms.api_id", "sms.api_id", tx);
			const smsLogin = await safeVaultSecretWithFallback(organizationId, "integrations.sms.login", "sms.login", tx);
			const smsPassword = await safeVaultSecretWithFallback(organizationId, "integrations.sms.password", "sms.password", tx);
			const smsSender = await safeVaultSecretWithFallback(organizationId, "integrations.sms.sender", "sms.sender", tx);
			const smsBaseUrl = await safeVaultSecretWithFallback(organizationId, "integrations.sms.base_url", "sms.base_url", tx);
			const smtpHost = await safeVaultSecretWithFallback(organizationId, "integrations.smtp.host", "smtp.host", tx);
			const smtpPort = await safeVaultSecretWithFallback(organizationId, "integrations.smtp.port", "smtp.port", tx);
			const smtpUsername = await safeVaultSecretWithFallback(organizationId, "integrations.smtp.username", "smtp.username", tx);
			const smtpPassword = await safeVaultSecretWithFallback(organizationId, "integrations.smtp.password", "smtp.password", tx);
			const smtpFrom = await safeVaultSecretWithFallback(organizationId, "integrations.smtp.from", "smtp.from", tx);
			const waPhoneId = await safeVaultSecretWithFallback(organizationId, "integrations.whatsapp.phone_number_id", "whatsapp.phone_number_id", tx);
			const waAccessToken = await safeVaultSecretWithFallback(organizationId, "integrations.whatsapp.api_token", "whatsapp.access_token", tx);
			const maxVaultToken = await safeVaultSecret(organizationId, "integrations.max.bot_token", tx);
			const vkVaultToken = await safeVaultSecretWithFallback(organizationId, "integrations.vk.group_token", "integrations.vk.community_token", tx);

			return {
				whatsappConfig: wa,
				telegramConfig: tg,
				maxConfig: max,
				vkConfig: vk,
				rfMessengersOnly,
				whatsappBridge,
				vault: {
					tgVaultToken,
					smsProvider,
					smsApiId,
					smsLogin,
					smsPassword,
					smsSender,
					smsBaseUrl,
					smtpHost,
					smtpPort,
					smtpUsername,
					smtpPassword,
					smtpFrom,
					waPhoneId,
					waAccessToken,
					maxVaultToken,
					vkVaultToken,
				},
			};
		};
	const {
		whatsappConfig,
		telegramConfig,
		maxConfig,
		vkConfig,
		rfMessengersOnly,
		whatsappBridge,
		vault,
	} = externalTx
		? await loadFromTx(externalTx)
		: await withTenantReadCtx(organizationId, loadFromTx);

	let telegramBotToken: string | null = null;
	if (telegramConfig?.mode !== "disabled" && telegramConfig?.isActive !== false) {
		if (telegramConfig?.tokenSecretRef) {
			try {
				telegramBotToken = TelegramTokenVault.resolveOperationalToken(
					telegramConfig.tokenSecretRef,
					organizationId,
				);
			} catch (err: unknown) {
				logger.error(
					{ err: safeLogError(err), organizationId },
					"[channelRouter] Failed to resolve TelegramTokenVault secret; refusing env fallback",
				);
				throw new ChannelSecretDecryptError(
					"Не удалось расшифровать токен Telegram-бота клиники. Сохраните его заново в настройках.",
				);
			}
		}
		if (!telegramBotToken) {
			if (vault.tgVaultToken) {
				telegramBotToken = vault.tgVaultToken;
			} else {
				const hasEnvTgToken = Boolean(
					env.DENTE_TELEGRAM_BOT_TOKEN?.trim() ||
						env.TELEGRAM_BOT_TOKEN?.trim() ||
						env.DENTE_TELEGRAM_OWN_BOT_TOKEN?.trim() ||
						env.DENTE_TELEGRAM_CLINIC_BOT_TOKEN?.trim(),
				);
				if (hasEnvTgToken) {
					const singleOrg = await resolveSingleOrganizationId();
					const isSingleMatchingOrg =
						singleOrg.status === "found" &&
						singleOrg.organizationId === organizationId;
					if (!isSingleMatchingOrg) {
						logger.warn(
							{ organizationId, singleOrgStatus: singleOrg.status },
							"[channelRouter] Refusing global env Telegram token fallback in multi-tenant setup",
						);
					}
					telegramBotToken = readTelegramBotToken(
						telegramConfig?.mode ?? null,
						env,
						isSingleMatchingOrg,
					);
				}
			}
		}
	}

	const smsSelection = resolveSmsCredentialsSelection({
		organizationId,
		rawProvider: vault.smsProvider,
		apiId: vault.smsApiId,
		login: vault.smsLogin,
		password: vault.smsPassword,
		sender: vault.smsSender,
		baseUrl: vault.smsBaseUrl,
		env,
	});
	const smsCredentials = smsSelection.sms;

	let smtpCredentials: SmtpCredentials | null = null;
	if (vault.smtpHost && vault.smtpUsername && vault.smtpPassword) {
		const parsedPort = Number.parseInt(vault.smtpPort ?? "", 10);
		const port =
			Number.isFinite(parsedPort) && parsedPort > 0 && parsedPort < 65_536
				? parsedPort
				: 465;
		smtpCredentials = {
			host: vault.smtpHost,
			port,
			secure: port === 465,
			username: vault.smtpUsername,
			password: vault.smtpPassword,
			fromAddress: vault.smtpFrom ?? vault.smtpUsername,
			fromName: null,
			requireTls: true,
		};
	} else {
		smtpCredentials = readSmtpCredentialsFromEnv(env);
	}

	const whatsappFromDb = whatsappConfig?.isActive
		? readWhatsappCredentials({
				...whatsappConfig,
				accessToken: resolveWabaAccessToken(whatsappConfig),
				organizationId,
			})
		: null;
	const whatsappFromVault: WhatsappCredentials | null =
		!whatsappFromDb && whatsappConfig?.isActive !== false && vault.waPhoneId && vault.waAccessToken
			? { phoneNumberId: vault.waPhoneId, accessToken: vault.waAccessToken }
			: null;

	return {
		sms: smsCredentials,
		...(smsSelection.smsErrorCode !== undefined
			? { smsErrorCode: smsSelection.smsErrorCode }
			: {}),
		...(smsSelection.smsErrorMessage !== undefined
			? { smsErrorMessage: smsSelection.smsErrorMessage }
			: {}),
		smtp: smtpCredentials,
		whatsapp: whatsappFromDb ?? whatsappFromVault,
		telegramBotToken,
		// Выключенная интеграция — это «не настроено», а не «настроено и молчит».
		maxBotToken:
			(maxConfig?.isActive && (maxConfig.token || maxConfig.tokenSecretRef)
				? OmnichannelTokenVault.resolveToken(
						maxConfig.token || maxConfig.tokenSecretRef,
						organizationId,
					)
				: null) ?? vault.maxVaultToken,
		vkGroupToken:
			(vkConfig?.isActive &&
			vkConfig.isEnabled !== false &&
			(vkConfig.groupToken || vkConfig.tokenSecretRef)
				? OmnichannelTokenVault.resolveToken(
						vkConfig.groupToken || vkConfig.tokenSecretRef,
						organizationId,
					)
				: null) ?? vault.vkVaultToken,
		whatsappBridge,
		rfMessengersOnly,
	};
}

/**
 * Идентификатор чата Telegram по пациенту. Хранится зашифрованным, поэтому без
 * ключа шифрования отправка невозможна — и это должно быть видно как
 * `not_configured`, а не как молчаливый пропуск.
 */
export async function resolveTelegramChatIds(
	organizationId: string,
	patientIds: readonly string[],
	externalTx?: TenantDb | undefined,
): Promise<Map<string, string>> {
	const uniqueIds = [...new Set(patientIds.filter((id) => id.trim().length > 0))];
	const result = new Map<string, string>();
	if (uniqueIds.length === 0) return result;

	const run = async (tx: TenantDb) => {
		const links = await tx
			.select({
				subjectId: denteTelegramChatLinks.subjectId,
				chatTransportRef: denteTelegramChatLinks.chatTransportRef,
			})
			.from(denteTelegramChatLinks)
			.where(
				and(
					eq(denteTelegramChatLinks.organizationId, organizationId),
					inArray(denteTelegramChatLinks.subjectId, uniqueIds),
					eq(denteTelegramChatLinks.status, "active"),
				),
			);

		for (const link of links) {
			if (!link.subjectId || result.has(link.subjectId)) continue;
			const chatId = decryptTelegramChatId(link.chatTransportRef ?? null);
			if (chatId) {
				result.set(link.subjectId, chatId);
			}
		}
		return result;
	};
	return externalTx ? run(externalTx) : withTenantReadCtx(organizationId, run);
}

export async function resolveTelegramChatId(
	organizationId: string,
	patientId: string,
	externalTx?: TenantDb | undefined,
): Promise<string | null> {
	const map = await resolveTelegramChatIds(organizationId, [patientId], externalTx);
	return map.get(patientId) ?? null;
}

export type ChannelSendRequest = {
	readonly channel: CommunicationChannelCode;
	/** Номер, адрес почты или идентификатор чата — уже приведённый к формату канала. */
	readonly recipientAddress: string;
	readonly subject: string | null;
	readonly body: string;
	readonly idempotencyKey: string | null;
	readonly intent?: string | null;
	readonly templateName?: string | null;
	readonly languageCode?: string | null;
	readonly templateParameters?: readonly string[] | null;
	readonly replyMarkup?: TelegramReplyMarkup | undefined;
};

function notConfigured(message: string): ChannelSendResult {
	return { ok: false, errorClass: "not_configured", errorMessage: message };
}

async function runWithChannelBreaker(
	channel: CommunicationChannelCode,
	operation: () => Promise<ChannelSendResult>,
): Promise<ChannelSendResult> {
	try {
		return await outboundCircuitBreakerRegistry.execute(
			`channel:${channel}`,
			() => operation(),
			{
				tripOn429: true,
				classifyResultFailure: (res) => {
					if (res.ok) return null;
					if (res.errorClass === "network" || res.errorClass === "rate_limited") {
						return { failed: true, reason: res.errorMessage };
					}
					return null;
				},
			},
		);
	} catch (err: unknown) {
		if (isCircuitBreakerOpenError(err)) {
			return {
				ok: false,
				errorClass: "rate_limited",
				errorMessage: err.message,
			};
		}
		return {
			ok: false,
			errorClass: "network",
			errorMessage: err instanceof Error ? err.message : String(err),
		};
	}
}

export async function sendThroughChannel(
	request: ChannelSendRequest,
	credentials: ChannelCredentialSet,
): Promise<ChannelSendResult> {
	if (
		credentials.rfMessengersOnly &&
		(request.channel === "whatsapp" || request.channel === "telegram")
	) {
		return notConfigured(
			"Режим «Только отечественные каналы» (rfMessengersOnly): отправка через WhatsApp и Telegram отключена. Используйте MAX, VK или SMS.",
		);
	}

	switch (request.channel) {
		case "sms": {
			if (!credentials.sms)
				return notConfigured(
					credentials.smsErrorMessage ??
						"SMS-шлюз не настроен: нет ключей доступа в окружении сервера.",
				);
			const smsCreds = credentials.sms;
			return runWithChannelBreaker("sms", async () => {
				const result = await sendSms({
					credentials: smsCreds,
					toMsisdn: request.recipientAddress,
					text: request.body,
					idempotencyKey: request.idempotencyKey,
				});
				return result.ok
					? {
							ok: true,
							providerMessageId: result.providerMessageId,
							segments: result.segments,
						}
					: {
							ok: false,
							errorClass: result.errorClass,
							errorMessage: result.errorMessage,
							...(result.retryAfterSeconds !== undefined
								? { retryAfterSeconds: result.retryAfterSeconds }
								: {}),
						};
			});
		}

		case "email": {
			if (!credentials.smtp)
				return notConfigured(
					"Почтовый сервер не настроен: нет параметров SMTP в окружении.",
				);
			const smtpCreds = credentials.smtp;
			return runWithChannelBreaker("email", async () => {
				const result = await sendEmail({
					credentials: smtpCreds,
					to: request.recipientAddress,
					subject: request.subject?.trim() || "Сообщение из клиники",
					text: request.body,
				});
				return result.ok
					? {
							ok: true,
							providerMessageId: result.providerMessageId,
							segments: null,
						}
					: {
							ok: false,
							errorClass: result.errorClass,
							errorMessage: result.errorMessage,
						};
			});
		}

		case "whatsapp": {
			if (credentials.whatsappBridge) {
				const bridgeAdapter = createMessengerBridgeAdapter(
					credentials.whatsappBridge.providerConfig,
				);
				return runWithChannelBreaker("whatsapp", async () => {
					const bridgeResult = await bridgeAdapter.sendText({
						to: request.recipientAddress,
						text: request.body,
						channel: "whatsapp",
						...(request.idempotencyKey
							? { crmMessageId: request.idempotencyKey }
							: {}),
						...(request.templateName
							? { templateId: request.templateName }
							: {}),
						...(request.templateParameters
							? { templateValues: request.templateParameters }
							: {}),
					});
					return bridgeResult.ok
						? {
								ok: true,
								providerMessageId: bridgeResult.providerMessageId,
								segments: bridgeResult.segments ?? null,
							}
						: {
								ok: false,
								errorClass:
									bridgeResult.errorClass === "consent_required" ||
									bridgeResult.errorClass === "rf_messengers_only_blocked" ||
									bridgeResult.errorClass === "quiet_hours_blocked" ||
									bridgeResult.errorClass === "ssrf_blocked"
										? "bad_request"
										: bridgeResult.errorClass,
								errorMessage: bridgeResult.errorMessage,
							};
				});
			}

			if (!credentials.whatsapp)
				return notConfigured(
					"WhatsApp не настроен: нет Phone Number ID и токена доступа.",
				);

			let templateConfig = request.templateName
				? {
						name: request.templateName,
						language: request.languageCode?.trim() || "ru",
						...(request.templateParameters
							? { parameters: [...request.templateParameters] }
							: {}),
					}
				: undefined;

			// Автоматический маппинг интентов на официальные шаблоны Meta WABA
			if (!templateConfig && request.intent) {
				const intentToTemplate: Record<string, string> = {
					appointment_confirmation: "appointment_confirmation",
					appointment_reminder: "appointment_reminder",
					post_visit_instruction: "post_op_instructions",
					payment_reminder: "invoice_payment_link",
					recall: "recall_reminder",
				};
				const mappedName = intentToTemplate[request.intent];
				if (mappedName) {
					templateConfig = {
						name: mappedName,
						language: request.languageCode?.trim() || "ru",
						...(request.templateParameters
							? { parameters: [...request.templateParameters] }
							: {}),
					};
				}
			}

			const waCreds = credentials.whatsapp;
			return runWithChannelBreaker("whatsapp", async () => {
				const result = await sendWhatsappTextMessage({
					...waCreds,
					toPhoneE164: request.recipientAddress,
					text: request.body,
					...(templateConfig ? { template: templateConfig } : {}),
				});
				return result.ok
					? {
							ok: true,
							providerMessageId: result.providerMessageId,
							segments: null,
						}
					: {
							ok: false,
							errorClass: result.errorClass,
							errorMessage: result.errorMessage,
							...(result.retryAfterSeconds !== undefined
								? { retryAfterSeconds: result.retryAfterSeconds }
								: {}),
						};
			});
		}

		case "telegram": {
			if (!credentials.telegramBotToken)
				return notConfigured(
					"Telegram-бот не настроен: нет токена в окружении сервера.",
				);
			const tgToken = credentials.telegramBotToken;
			return runWithChannelBreaker("telegram", async () => {
				const result = await sendTelegramTextMessage({
					botToken: tgToken,
					chatId: request.recipientAddress,
					text: request.body,
					...(request.replyMarkup ? { replyMarkup: request.replyMarkup } : {}),
				});
				return result.ok
					? {
							ok: true,
							providerMessageId:
								result.telegramMessageId === null
									? null
									: String(result.telegramMessageId),
							segments: null,
						}
					: {
							ok: false,
							errorClass: result.errorClass,
							errorMessage:
								result.details ??
								`Telegram ответил ${result.errorCode ?? "без кода"} (${result.errorClass}).`,
							...(result.retryAfterSeconds !== null
								? { retryAfterSeconds: result.retryAfterSeconds }
								: {}),
						};
			});
		}

		case "max": {
			if (!credentials.maxBotToken) {
				return notConfigured(
					"Бот MAX не подключён: в настройках клиники нет токена или интеграция выключена.",
				);
			}

			// Адрес приходит из метки MAX:<chat_id>, оставленной разбором входящих.
			// Телефон или почта в этом поле означают, что связи с чатом нет.
			const recipient = parseMaxRecipient(request.recipientAddress);
			if (!recipient) {
				return notConfigured(
					"У пациента нет переписки в MAX: отправить первым может только бот, которому пациент уже написал.",
				);
			}

			const maxToken = credentials.maxBotToken;
			return runWithChannelBreaker("max", async () => {
				const result = await sendMaxTextMessage({
					botToken: maxToken,
					recipient,
					text: request.body,
				});

				return result.ok
					? {
							ok: true,
							providerMessageId: result.providerMessageId,
							segments: null,
						}
					: {
							ok: false,
							errorClass: result.errorClass,
							errorMessage: result.errorMessage,
							...(result.retryAfterSeconds !== undefined
								? { retryAfterSeconds: result.retryAfterSeconds }
								: {}),
						};
			});
		}

		case "vk": {
			if (!credentials.vkGroupToken) {
				return notConfigured(
					"Отправка во ВКонтакте не настроена: укажите токен доступа сообщества в настройках интеграции ВКонтакте.",
				);
			}
			const cleanVkId = request.recipientAddress
				.trim()
				.replace(/^vk:/i, "")
				.replace(/^id/i, "")
				.trim();
			if (!/^\d{1,19}$/.test(cleanVkId)) {
				return notConfigured(
					"У пациента не указан числовой идентификатор диалога ВКонтакте.",
				);
			}
			const vkToken = credentials.vkGroupToken;
			return runWithChannelBreaker("vk", async () => {
				try {
					const vkRes = await VkApiClient.sendMessage(
						vkToken,
						cleanVkId,
						request.body,
					);
					return {
						ok: true,
						providerMessageId: String(vkRes.messageId),
						segments: null,
					};
				} catch (vkErr) {
					const errMsg = vkErr instanceof Error ? vkErr.message : String(vkErr);
					return {
						ok: false,
						errorClass: "network",
						errorMessage: errMsg,
					};
				}
			});
		}

		case "phone":
		case "in_person":
			return notConfigured(
				"Этот канал не отправляется автоматически — это задача сотруднику, а не сообщение в очереди.",
			);

		default:
			return notConfigured("Неизвестный канал.");
	}
}
