/**
 * messengerBridgeFactory.ts — Clinic Vault & Settings Context Loader for RF Messenger Bridges (W49C / H-23).
 */

import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { TenantDb } from "../../../db/client.js";
import { clinics, denteWhatsappBotConfigs } from "../../../db/schema.js";
import { clinicSettingsV2 } from "../../../db/schema/settingsV2.js";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import { OmnichannelTokenVault } from "../../bots/OmnichannelTokenVault.js";
import { resolveOperationalVaultSecret } from "../../settings/clinicSecretVaultService.js";
import { GreenApiAdapter, type GreenApiAdapterConfig } from "./greenApiAdapter.js";
import {
	type BridgeHttpTransportOptions,
	type BridgeMessageChannel,
	type IMessengerBridgeAdapter,
	MessengerBridgeError,
	type MessengerBridgeProviderCode,
} from "./messengerBridgeTypes.js";
import { PactAdapter, type PactAdapterConfig } from "./pactAdapter.js";
import { RadistAdapter, type RadistAdapterConfig } from "./radistAdapter.js";
import { SmscRuAdapter, type SmscRuAdapterConfig } from "./smscRuAdapter.js";
import { Wazzup24Adapter, type Wazzup24AdapterConfig } from "./wazzup24Adapter.js";

const logger = createApiLogger("messengerBridgeFactory");

export type MessengerBridgeSpecificConfig =
	| ({ readonly providerCode: "wazzup24" } & Wazzup24AdapterConfig)
	| ({ readonly providerCode: "green_api" } & GreenApiAdapterConfig)
	| ({ readonly providerCode: "pact" } & PactAdapterConfig)
	| ({ readonly providerCode: "radist" } & RadistAdapterConfig)
	| ({ readonly providerCode: "smsc_ru" } & SmscRuAdapterConfig);

export interface ResolvedClinicMessengerBridgeContext {
	readonly providerCode: MessengerBridgeProviderCode;
	readonly clinicTimezone: string;
	readonly rfMessengersOnly: boolean;
	readonly quietHoursStartHour: number;
	readonly quietHoursEndHour: number;
	readonly providerConfig: MessengerBridgeSpecificConfig;
}

const BRIDGE_SETTING_KEYS = [
	"integrations.messengers.rf_messengers_only",
	"integrations.whatsapp.bridge_provider",
	"integrations.wazzup24.channel_id",
	"integrations.wazzup24.base_url",
	"integrations.wazzup24.default_chat_type",
	"integrations.green_api.instance_id",
	"integrations.green_api.base_url",
	"integrations.pact.company_id",
	"integrations.pact.base_url",
	"integrations.radist.company_id",
	"integrations.radist.connection_id",
	"integrations.radist.base_url",
	"integrations.sms.provider",
	"integrations.sms.sender",
	"integrations.sms.base_url",
	"integrations.reminders.quiet_hours_start",
	"integrations.reminders.quiet_hours_end",
] as const;

function readSettingStr(
	map: ReadonlyMap<string, unknown>,
	key: string,
): string | undefined {
	const val = map.get(key);
	if (typeof val === "string" && val.trim().length > 0) {
		return val.trim();
	}
	return undefined;
}

function readSettingBool(
	map: ReadonlyMap<string, unknown>,
	key: string,
	fallback: boolean,
): boolean {
	const val = map.get(key);
	return typeof val === "boolean" ? val : fallback;
}

function parseSettingHour(
	map: ReadonlyMap<string, unknown>,
	key: string,
	fallbackHour: number,
): number {
	const raw = readSettingStr(map, key);
	if (!raw) return fallbackHour;
	const match = /^([01]\d|2[0-3]):[0-5]\d$/.exec(raw);
	if (!match) return fallbackHour;
	return Number.parseInt(match[1] ?? String(fallbackHour), 10);
}

async function readOptionalSecret(
	tx: TenantDb,
	organizationId: string,
	providerCode: MessengerBridgeProviderCode,
	secretKey: string,
): Promise<string | undefined> {
	try {
		const resolved = await resolveOperationalVaultSecret(
			organizationId,
			secretKey,
			{ tx },
		);
		const plain = resolved?.plaintext?.trim();
		return plain && plain.length > 0 ? plain : undefined;
	} catch (err: unknown) {
		logger.error(
			{ organizationId, providerCode, secretKey, err: safeLogError(err) },
			"Failed to decrypt messenger bridge secret from clinic vault; refusing legacy/env fallback",
		);
		throw new MessengerBridgeError(
			providerCode,
			"BRIDGE_SECRET_DECRYPT_FAILED",
			"Не удалось расшифровать ключ мессенджер-моста из хранилища клиники. Сохраните его заново в настройках.",
			500,
			"server",
		);
	}
}

function decryptLegacyOmnichannelToken(
	rawToken: string | null | undefined,
	organizationId: string,
): string | undefined {
	if (!rawToken || !rawToken.trim()) return undefined;
	const trimmed = rawToken.trim();
	if (!OmnichannelTokenVault.isEncrypted(trimmed)) {
		return trimmed;
	}
	try {
		return OmnichannelTokenVault.decrypt(trimmed, organizationId);
	} catch (err: unknown) {
		logger.error(
			{ organizationId, err: safeLogError(err) },
			"Failed to decrypt OmnichannelTokenVault token; refusing env fallback",
		);
		throw new MessengerBridgeError(
			"green_api",
			"BRIDGE_SECRET_DECRYPT_FAILED",
			"Не удалось расшифровать ключ мессенджер-моста из хранилища клиники. Сохраните его заново в настройках.",
			500,
			"server",
		);
	}
}

export function createMessengerBridgeAdapter(
	config: MessengerBridgeSpecificConfig,
	transportOverride?: BridgeHttpTransportOptions,
): IMessengerBridgeAdapter {
	const mergedTransport = transportOverride ?? config.transport;
	switch (config.providerCode) {
		case "wazzup24":
			return new Wazzup24Adapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
		case "green_api":
			return new GreenApiAdapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
		case "pact":
			return new PactAdapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
		case "radist":
			return new RadistAdapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
		case "smsc_ru":
			return new SmscRuAdapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
	}
}

async function loadClinicBaseMetaInTx(
	tx: TenantDb,
	organizationId: string,
): Promise<{
	readonly settingsMap: Map<string, unknown>;
	readonly clinicTimezone: string;
	readonly rfMessengersOnly: boolean;
	readonly quietHoursStartHour: number;
	readonly quietHoursEndHour: number;
}> {
	const settingRows = await tx
		.select({
			scopeType: clinicSettingsV2.scopeType,
			settingKey: clinicSettingsV2.settingKey,
			valueJson: clinicSettingsV2.valueJson,
		})
		.from(clinicSettingsV2)
		.where(
			and(
				eq(clinicSettingsV2.organizationId, organizationId),
				inArray(clinicSettingsV2.settingKey, [...BRIDGE_SETTING_KEYS]),
			),
		);
	const clinicRows = await tx
		.select({ timezone: clinics.timezone })
		.from(clinics)
		.where(eq(clinics.organizationId, organizationId))
		.orderBy(asc(clinics.createdAt))
		.limit(1);

	const settingsMap = new Map<string, unknown>();
	for (const scope of ["org", "branch", "workstation", "user"] as const) {
		for (const row of settingRows) {
			if (row.scopeType === scope) {
				settingsMap.set(row.settingKey, row.valueJson);
			}
		}
	}

	const clinicTimezone =
		clinicRows[0]?.timezone?.trim() || DEFAULT_CLINIC_TIMEZONE;
	const rfMessengersOnly = readSettingBool(
		settingsMap,
		"integrations.messengers.rf_messengers_only",
		false,
	);
	const quietHoursStartHour = parseSettingHour(
		settingsMap,
		"integrations.reminders.quiet_hours_start",
		21,
	);
	const quietHoursEndHour = parseSettingHour(
		settingsMap,
		"integrations.reminders.quiet_hours_end",
		9,
	);

	return {
		settingsMap,
		clinicTimezone,
		rfMessengersOnly,
		quietHoursStartHour,
		quietHoursEndHour,
	};
}

export const MESSENGER_BRIDGE_WEBHOOK_SECRET_KEYS: Readonly<
	Record<MessengerBridgeProviderCode, string>
> = {
	wazzup24: "integrations.wazzup24.webhook_secret",
	green_api: "integrations.green_api.webhook_secret",
	pact: "integrations.pact.webhook_secret",
	radist: "integrations.radist.webhook_secret",
	smsc_ru: "integrations.sms.webhook_secret",
};

export async function loadClinicMessengerBridgeContextInTx(
	tx: TenantDb,
	organizationId: string,
	providerCode: MessengerBridgeProviderCode,
	options: {
		readonly transport?: BridgeHttpTransportOptions | undefined;
		readonly allowEnvWebhookSecretFallback?: boolean | undefined;
	} = {},
): Promise<ResolvedClinicMessengerBridgeContext> {
	const meta = await loadClinicBaseMetaInTx(tx, organizationId);
	const { settingsMap } = meta;
	const allowEnvWebhookSecretFallback =
		options.allowEnvWebhookSecretFallback ?? true;

	if (providerCode === "wazzup24") {
		const apiKey =
			(await readOptionalSecret(tx, organizationId, "wazzup24", "integrations.wazzup24.api_key")) ??
			process.env.WAZZUP24_API_KEY?.trim() ??
			"";
		const channelId =
			readSettingStr(settingsMap, "integrations.wazzup24.channel_id") ??
			(await readOptionalSecret(tx, organizationId, "wazzup24", "integrations.wazzup24.channel_id")) ??
			process.env.WAZZUP24_CHANNEL_ID?.trim() ??
			"";
		const webhookSecret =
			(await readOptionalSecret(tx, organizationId, "wazzup24", "integrations.wazzup24.webhook_secret")) ??
			(allowEnvWebhookSecretFallback
				? process.env.WAZZUP24_WEBHOOK_SECRET?.trim()
				: undefined);
		const baseUrl =
			readSettingStr(settingsMap, "integrations.wazzup24.base_url") ??
			process.env.WAZZUP24_BASE_URL?.trim();
		const chatTypeRaw = readSettingStr(
			settingsMap,
			"integrations.wazzup24.default_chat_type",
		);
		const defaultChatType: BridgeMessageChannel =
			chatTypeRaw === "telegram" || chatTypeRaw === "viber" || chatTypeRaw === "vk"
				? chatTypeRaw
				: "whatsapp";

		if (!apiKey || !channelId) {
			throw new MessengerBridgeError(
				"wazzup24",
				"WAZZUP24_NOT_CONFIGURED",
				"Мост Wazzup24 API v3 не подключён в настройках клиники.",
				501,
				"not_configured",
			);
		}
		return {
			...meta,
			providerCode,
			providerConfig: {
				providerCode: "wazzup24",
				apiKey,
				channelId,
				defaultChatType,
				...(webhookSecret ? { webhookSecret } : {}),
				...(baseUrl ? { baseUrl } : {}),
				...(options.transport ? { transport: options.transport } : {}),
			},
		};
	}

	if (providerCode === "green_api") {
		const [waRow] = await tx
			.select({
				provider: denteWhatsappBotConfigs.provider,
				greenApiInstanceId: denteWhatsappBotConfigs.greenApiInstanceId,
				greenApiToken: denteWhatsappBotConfigs.greenApiToken,
				tokenSecretRef: denteWhatsappBotConfigs.tokenSecretRef,
				isActive: denteWhatsappBotConfigs.isActive,
			})
			.from(denteWhatsappBotConfigs)
			.where(eq(denteWhatsappBotConfigs.organizationId, organizationId))
			.limit(1);

		const idInstance =
			readSettingStr(settingsMap, "integrations.green_api.instance_id") ??
			waRow?.greenApiInstanceId?.trim() ??
			process.env.GREEN_API_INSTANCE_ID?.trim() ??
			"";
		const apiTokenInstance =
			(await readOptionalSecret(tx, organizationId, "green_api", "integrations.green_api.api_token")) ??
			decryptLegacyOmnichannelToken(waRow?.greenApiToken, organizationId) ??
			process.env.GREEN_API_TOKEN?.trim() ??
			"";
		const webhookToken =
			(await readOptionalSecret(tx, organizationId, "green_api", "integrations.green_api.webhook_secret")) ??
			(allowEnvWebhookSecretFallback
				? process.env.GREEN_API_WEBHOOK_TOKEN?.trim()
				: undefined);
		const baseUrl =
			readSettingStr(settingsMap, "integrations.green_api.base_url") ??
			process.env.GREEN_API_BASE_URL?.trim();

		if (!idInstance || !apiTokenInstance) {
			throw new MessengerBridgeError(
				"green_api",
				"GREEN_API_NOT_CONFIGURED",
				"Мост Green-API не подключён в настройках клиники.",
				501,
				"not_configured",
			);
		}
		return {
			...meta,
			providerCode,
			providerConfig: {
				providerCode: "green_api",
				idInstance,
				apiTokenInstance,
				...(webhookToken ? { webhookToken } : {}),
				...(baseUrl ? { baseUrl } : {}),
				...(options.transport ? { transport: options.transport } : {}),
			},
		};
	}

	if (providerCode === "pact") {
		const apiToken =
			(await readOptionalSecret(tx, organizationId, "pact", "integrations.pact.api_token")) ??
			process.env.PACT_API_TOKEN?.trim() ??
			"";
		const companyId =
			readSettingStr(settingsMap, "integrations.pact.company_id") ??
			(await readOptionalSecret(tx, organizationId, "pact", "integrations.pact.company_id")) ??
			process.env.PACT_COMPANY_ID?.trim() ??
			"";
		const webhookSecret =
			(await readOptionalSecret(tx, organizationId, "pact", "integrations.pact.webhook_secret")) ??
			(allowEnvWebhookSecretFallback
				? process.env.PACT_WEBHOOK_SECRET?.trim()
				: undefined);
		const baseUrl =
			readSettingStr(settingsMap, "integrations.pact.base_url") ??
			process.env.PACT_BASE_URL?.trim();

		if (!apiToken || !companyId) {
			throw new MessengerBridgeError(
				"pact",
				"PACT_NOT_CONFIGURED",
				"Мост Pact не подключён в настройках клиники.",
				501,
				"not_configured",
			);
		}
		return {
			...meta,
			providerCode,
			providerConfig: {
				providerCode: "pact",
				apiToken,
				companyId,
				...(webhookSecret ? { webhookSecret } : {}),
				...(baseUrl ? { baseUrl } : {}),
				...(options.transport ? { transport: options.transport } : {}),
			},
		};
	}

	if (providerCode === "radist") {
		const apiKey =
			(await readOptionalSecret(tx, organizationId, "radist", "integrations.radist.api_key")) ??
			process.env.RADIST_API_KEY?.trim() ??
			"";
		const companyId =
			readSettingStr(settingsMap, "integrations.radist.company_id") ??
			process.env.RADIST_COMPANY_ID?.trim() ??
			"";
		const connectionId =
			readSettingStr(settingsMap, "integrations.radist.connection_id") ??
			process.env.RADIST_CONNECTION_ID?.trim() ??
			"";
		const webhookSecret =
			(await readOptionalSecret(tx, organizationId, "radist", "integrations.radist.webhook_secret")) ??
			(allowEnvWebhookSecretFallback
				? process.env.RADIST_WEBHOOK_SECRET?.trim()
				: undefined);
		const baseUrl =
			readSettingStr(settingsMap, "integrations.radist.base_url") ??
			process.env.RADIST_BASE_URL?.trim();

		if (!apiKey || !companyId || !connectionId) {
			throw new MessengerBridgeError(
				"radist",
				"RADIST_NOT_CONFIGURED",
				"Мост Radist.Online не подключён в настройках клиники.",
				501,
				"not_configured",
			);
		}
		return {
			...meta,
			providerCode,
			providerConfig: {
				providerCode: "radist",
				apiKey,
				companyId,
				connectionId,
				...(webhookSecret ? { webhookSecret } : {}),
				...(baseUrl ? { baseUrl } : {}),
				...(options.transport ? { transport: options.transport } : {}),
			},
		};
	}

	const rawSub =
		readSettingStr(settingsMap, "integrations.sms.provider") ??
		(await readOptionalSecret(tx, organizationId, "smsc_ru", "integrations.sms.provider")) ??
		process.env.DENTE_SMS_PROVIDER?.trim() ??
		"smsru";
	const normalizedSub = rawSub.trim().toLowerCase();
	if (normalizedSub === "none") {
		throw new MessengerBridgeError(
			"smsc_ru",
			"SMS_PROVIDER_DISABLED",
			"SMS-шлюз выключен в настройках клиники.",
			501,
			"not_configured",
		);
	}
	if (
		normalizedSub !== "smsc" &&
		normalizedSub !== "sms_ru" &&
		normalizedSub !== "smsru"
	) {
		logger.warn(
			{ organizationId, rawSub: normalizedSub },
			"Unsupported SMS provider value in clinic settings",
		);
		throw new MessengerBridgeError(
			"smsc_ru",
			"SMS_PROVIDER_UNSUPPORTED",
			"Указан неподдерживаемый SMS-провайдер в настройках клиники.",
			501,
			"not_configured",
		);
	}
	const subProvider = normalizedSub === "smsc" ? "smsc" : "smsru";
	const apiId =
		(await readOptionalSecret(tx, organizationId, "smsc_ru", "integrations.sms.api_id")) ??
		(await readOptionalSecret(tx, organizationId, "smsc_ru", "integrations.sms.api_key")) ??
		process.env.DENTE_SMS_API_ID?.trim();
	const login =
		(await readOptionalSecret(tx, organizationId, "smsc_ru", "integrations.sms.login")) ??
		process.env.DENTE_SMS_LOGIN?.trim();
	const password =
		(await readOptionalSecret(tx, organizationId, "smsc_ru", "integrations.sms.password")) ??
		process.env.DENTE_SMS_PASSWORD?.trim();
	const sender =
		readSettingStr(settingsMap, "integrations.sms.sender") ??
		process.env.DENTE_SMS_SENDER?.trim();
	const baseUrl =
		readSettingStr(settingsMap, "integrations.sms.base_url") ??
		process.env.DENTE_SMS_BASE_URL?.trim();
	const webhookSecret =
		(await readOptionalSecret(tx, organizationId, "smsc_ru", "integrations.sms.webhook_secret")) ??
		(allowEnvWebhookSecretFallback
			? process.env.DENTE_COMMUNICATION_RECEIPT_SECRET?.trim()
			: undefined);

	if (subProvider === "smsru" && !apiId) {
		throw new MessengerBridgeError(
			"smsc_ru",
			"SMSRU_NOT_CONFIGURED",
			"SMS-шлюз SMS.ru не настроен в клинике.",
			501,
			"not_configured",
		);
	}
	if (subProvider === "smsc" && (!login || !password)) {
		throw new MessengerBridgeError(
			"smsc_ru",
			"SMSC_NOT_CONFIGURED",
			"SMS-шлюз SMSC.ru не настроен в клинике.",
			501,
			"not_configured",
		);
	}

	return {
		...meta,
		providerCode: "smsc_ru",
		providerConfig: {
			providerCode: "smsc_ru",
			subProvider,
			...(apiId ? { apiId } : {}),
			...(login ? { login } : {}),
			...(password ? { password } : {}),
			...(sender ? { sender } : {}),
			...(baseUrl ? { baseUrl } : {}),
			...(webhookSecret ? { webhookSecret } : {}),
			...(options.transport ? { transport: options.transport } : {}),
		},
	};
}

/**
 * Resolves active RF WhatsApp bridge (`wazzup24 | green_api | pact | radist`) for `channelRouter.ts`,
 * returning `null` if clinic uses official Cloud API or has no bridge configured.
 */
export async function resolveActiveWhatsappBridgeInTx(
	tx: TenantDb,
	organizationId: string,
	options: {
		readonly transport?: BridgeHttpTransportOptions | undefined;
	} = {},
): Promise<ResolvedClinicMessengerBridgeContext | null> {
	const meta = await loadClinicBaseMetaInTx(tx, organizationId);
	const explicitProvider = readSettingStr(
		meta.settingsMap,
		"integrations.whatsapp.bridge_provider",
	);

	const candidates: readonly MessengerBridgeProviderCode[] =
		explicitProvider === "wazzup24" ||
		explicitProvider === "green_api" ||
		explicitProvider === "pact" ||
		explicitProvider === "radist"
			? [explicitProvider]
			: ["wazzup24", "green_api", "pact", "radist"];

	if (explicitProvider === "cloud_api") {
		return null;
	}

	for (const candidate of candidates) {
		try {
			return await loadClinicMessengerBridgeContextInTx(
				tx,
				organizationId,
				candidate,
				options,
			);
		} catch (err: unknown) {
			if (
				err instanceof MessengerBridgeError &&
				err.errorClass === "not_configured"
			) {
				continue;
			}
			if (
				err instanceof MessengerBridgeError &&
				err.code === "BRIDGE_SECRET_DECRYPT_FAILED"
			) {
				throw err;
			}
			logger.warn(
				{ organizationId, candidate, err: safeLogError(err) },
				"Failed to resolve optional WhatsApp bridge candidate",
			);
		}
	}
	return null;
}
