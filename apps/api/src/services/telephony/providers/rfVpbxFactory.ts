/**
 * rfVpbxFactory.ts — Clinic Vault & Settings Loader + Adapter Factory for RF Cloud VPBX (W49B / H-22).
 */

import { and, eq, inArray } from "drizzle-orm";
import type { TenantDb } from "../../../db/client.js";
import { organizations } from "../../../db/schema.js";
import { clinicSettingsV2 } from "../../../db/schema/settingsV2.js";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import { resolveOperationalVaultSecret } from "../../settings/clinicSecretVaultService.js";
import {
	BeelineVpbxAdapter,
	type BeelineVpbxAdapterConfig,
} from "./beelineVpbxAdapter.js";
import {
	MegafonVpbxAdapter,
	type MegafonVpbxAdapterConfig,
} from "./megafonVpbxAdapter.js";
import {
	MtsExolveAdapter,
	type MtsExolveAdapterConfig,
} from "./mtsExolveAdapter.js";
import {
	type IRfVpbxProviderAdapter,
	isPlainRecord,
	RfVpbxConfigError,
	RfVpbxGatewayError,
	type RfVpbxProviderCode,
	type VpbxHttpTransportOptions,
} from "./rfVpbxTypes.js";
import {
	RostelecomVpbxAdapter,
	type RostelecomVpbxAdapterConfig,
} from "./rostelecomVpbxAdapter.js";
import { SipuniAdapter, type SipuniAdapterConfig } from "./sipuniAdapter.js";

const logger = createApiLogger("rfVpbxFactory");

export type RfVpbxSpecificConfig =
	| ({ readonly providerCode: "megafon" } & MegafonVpbxAdapterConfig)
	| ({ readonly providerCode: "beeline" } & BeelineVpbxAdapterConfig)
	| ({ readonly providerCode: "mts_exolve" } & MtsExolveAdapterConfig)
	| ({ readonly providerCode: "sipuni" } & SipuniAdapterConfig)
	| ({ readonly providerCode: "rostelecom" } & RostelecomVpbxAdapterConfig);

export interface ResolvedClinicRfVpbxContext {
	readonly providerCode: RfVpbxProviderCode;
	readonly providerConfig: RfVpbxSpecificConfig;
}

const RF_VPBX_SETTING_KEYS = [
	"integrations.telephony.provider",
	"integrations.telephony.megafon.api_url",
	"integrations.telephony.megafon.default_extension",
	"integrations.telephony.beeline.base_url",
	"integrations.telephony.beeline.default_abonent_id",
	"integrations.telephony.mts_exolve.base_url",
	"integrations.telephony.mts_exolve.default_source",
	"integrations.telephony.sipuni.user_id",
	"integrations.telephony.sipuni.base_url",
	"integrations.telephony.sipuni.default_sip_number",
	"integrations.telephony.rostelecom.client_id",
	"integrations.telephony.rostelecom.domain",
	"integrations.telephony.rostelecom.base_url",
	"integrations.telephony.rostelecom.default_pin",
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

function readFlagStr(
	flags: Record<string, unknown>,
	keys: readonly string[],
): string | undefined {
	for (const key of keys) {
		const val = flags[key];
		if (typeof val === "string" && val.trim().length > 0) {
			return val.trim();
		}
	}
	return undefined;
}

async function readOptionalVaultSecret(
	tx: TenantDb,
	organizationId: string,
	providerCode: RfVpbxProviderCode,
	secretKey: string,
): Promise<string | undefined> {
	try {
		const resolved = await resolveOperationalVaultSecret(organizationId, secretKey, {
			tx,
		});
		const plain = resolved?.plaintext?.trim();
		return plain && plain.length > 0 ? plain : undefined;
	} catch (err: unknown) {
		logger.error(
			{ organizationId, providerCode, secretKey, err: safeLogError(err) },
			"Failed to decrypt VPBX secret from clinic vault; refusing legacy/env fallback",
		);
		throw new RfVpbxGatewayError(
			providerCode,
			"VPBX_SECRET_DECRYPT_FAILED",
			"Не удалось расшифровать ключ подключения ВАТС из хранилища клиники. Сохраните его заново в настройках.",
			500,
			false,
		);
	}
}

export function createRfVpbxAdapter(
	config: RfVpbxSpecificConfig,
	transportOverride?: VpbxHttpTransportOptions,
): IRfVpbxProviderAdapter {
	const mergedTransport = transportOverride ?? config.transport;
	switch (config.providerCode) {
		case "megafon":
			return new MegafonVpbxAdapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
		case "beeline":
			return new BeelineVpbxAdapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
		case "mts_exolve":
			return new MtsExolveAdapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
		case "sipuni":
			return new SipuniAdapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
		case "rostelecom":
			return new RostelecomVpbxAdapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
	}
}

export const RF_VPBX_WEBHOOK_SECRET_KEYS: Readonly<
	Record<RfVpbxProviderCode, readonly string[]>
> = {
	megafon: ["telephony.megafon.crm_token"],
	beeline: ["telephony.beeline.api_token"],
	mts_exolve: [
		"telephony.mts_exolve.api_key",
		"integrations.telephony.api_key",
		"telephony.mts_exolve.webhook_secret",
	],
	sipuni: ["telephony.sipuni.secret"],
	rostelecom: ["telephony.rostelecom.client_sign_key"],
};

export const RF_VPBX_LEGACY_FLAG_SECRET_KEYS: Readonly<
	Record<RfVpbxProviderCode, readonly string[]>
> = {
	megafon: ["megafonCrmToken", "crmToken", "telephonyWebhookSecret"],
	beeline: ["beelineApiToken", "telephonyWebhookSecret"],
	mts_exolve: ["mtsExolveApiKey", "mtsExolveSecret", "telephonyWebhookSecret"],
	sipuni: ["sipuniSecret", "telephonyWebhookSecret"],
	rostelecom: ["rostelecomSignKey", "rostelecomClientSignKey"],
};

/**
 * Loads non-secret VPBX config (`clinicSettingsV2`) and encrypted credentials
 * (`clinicSecretVaultService` / `workspaceFeatureFlags` / env) inside an active READ ONLY TX.
 */
export async function loadRfVpbxClinicContextInTx(
	tx: TenantDb,
	organizationId: string,
	providerCode: RfVpbxProviderCode,
	options: {
		readonly transport?: VpbxHttpTransportOptions | undefined;
		readonly allowEnvSecretFallback?: boolean | undefined;
	} = {},
): Promise<ResolvedClinicRfVpbxContext> {
	const allowEnvSecretFallback = options.allowEnvSecretFallback ?? true;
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
				inArray(clinicSettingsV2.settingKey, [...RF_VPBX_SETTING_KEYS]),
			),
		);
	const orgRows = await tx
		.select({ flags: organizations.workspaceFeatureFlags })
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);

	const settingsMap = new Map<string, unknown>();
	for (const scope of ["org", "branch", "workstation", "user"] as const) {
		for (const row of settingRows) {
			if (row.scopeType === scope) {
				settingsMap.set(row.settingKey, row.valueJson);
			}
		}
	}

	const rawFlags = orgRows[0]?.flags;
	const rootFlags = isPlainRecord(rawFlags) ? rawFlags : {};
	const nestedTelephony = isPlainRecord(rootFlags.telephony)
		? rootFlags.telephony
		: isPlainRecord(rootFlags.telephonySettings)
			? rootFlags.telephonySettings
			: {};
	const legacyFlags: Record<string, unknown> = {
		...nestedTelephony,
		...rootFlags,
	};

	if (providerCode === "megafon") {
		const crmToken =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "telephony.megafon.crm_token")) ??
			readFlagStr(legacyFlags, ["megafonCrmToken", "crmToken", "telephonyWebhookSecret"]) ??
			(allowEnvSecretFallback
				? (process.env.MEGAFON_VPBX_CRM_TOKEN?.trim() ||
					process.env.MEGAFON_CRM_TOKEN?.trim())
				: undefined) ??
			"";
		if (!crmToken) {
			throw new RfVpbxConfigError(
				"megafon",
				"МегаФон ВАТС не подключена в настройках клиники.",
			);
		}
		const apiUrl =
			readSettingStr(settingsMap, "integrations.telephony.megafon.api_url") ??
			process.env.MEGAFON_VPBX_API_URL?.trim();
		const defaultExtension =
			readSettingStr(settingsMap, "integrations.telephony.megafon.default_extension") ??
			process.env.MEGAFON_DEFAULT_EXTENSION?.trim();

		return {
			providerCode,
			providerConfig: {
				providerCode: "megafon",
				crmToken,
				...(apiUrl ? { apiUrl } : {}),
				...(defaultExtension ? { defaultExtension } : {}),
				...(options.transport ? { transport: options.transport } : {}),
			},
		};
	}

	if (providerCode === "beeline") {
		const apiToken =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "telephony.beeline.api_token")) ??
			readFlagStr(legacyFlags, ["beelineApiToken", "telephonyWebhookSecret"]) ??
			(allowEnvSecretFallback
				? (process.env.BEELINE_OATS_API_TOKEN?.trim() ||
					process.env.BEELINE_VPBX_TOKEN?.trim())
				: undefined) ??
			"";
		if (!apiToken) {
			throw new RfVpbxConfigError(
				"beeline",
				"Билайн ОАТС не подключена в настройках клиники.",
			);
		}
		const baseUrl =
			readSettingStr(settingsMap, "integrations.telephony.beeline.base_url") ??
			process.env.BEELINE_OATS_BASE_URL?.trim();
		const defaultAbonentId =
			readSettingStr(settingsMap, "integrations.telephony.beeline.default_abonent_id") ??
			process.env.BEELINE_DEFAULT_ABONENT_ID?.trim();

		return {
			providerCode,
			providerConfig: {
				providerCode: "beeline",
				apiToken,
				...(baseUrl ? { baseUrl } : {}),
				...(defaultAbonentId ? { defaultAbonentId } : {}),
				...(options.transport ? { transport: options.transport } : {}),
			},
		};
	}

	if (providerCode === "mts_exolve") {
		const apiKey =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "telephony.mts_exolve.api_key")) ??
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "integrations.telephony.api_key")) ??
			readFlagStr(legacyFlags, ["mtsExolveApiKey", "mtsExolveSecret"]) ??
			(allowEnvSecretFallback
				? (process.env.MTS_EXOLVE_API_KEY?.trim() ||
					process.env.EXOLVE_API_KEY?.trim())
				: undefined) ??
			"";
		const webhookSecret =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "telephony.mts_exolve.webhook_secret")) ??
			readFlagStr(legacyFlags, ["mtsExolveSecret", "telephonyWebhookSecret"]) ??
			(allowEnvSecretFallback
				? (process.env.MTS_EXOLVE_WEBHOOK_SECRET?.trim() ||
					process.env.EXOLVE_API_SECRET?.trim())
				: undefined);
		const effectiveApiKey = apiKey || webhookSecret || "";
		if (!effectiveApiKey) {
			throw new RfVpbxConfigError(
				"mts_exolve",
				"МТС Exolve не подключён в настройках клиники.",
			);
		}
		const baseUrl =
			readSettingStr(settingsMap, "integrations.telephony.mts_exolve.base_url") ??
			process.env.MTS_EXOLVE_BASE_URL?.trim();
		const defaultSourceNumber =
			readSettingStr(settingsMap, "integrations.telephony.mts_exolve.default_source") ??
			process.env.MTS_EXOLVE_DEFAULT_SOURCE?.trim();

		return {
			providerCode,
			providerConfig: {
				providerCode: "mts_exolve",
				apiKey: effectiveApiKey,
				...(webhookSecret ? { webhookSecret } : {}),
				...(baseUrl ? { baseUrl } : {}),
				...(defaultSourceNumber ? { defaultSourceNumber } : {}),
				...(options.transport ? { transport: options.transport } : {}),
			},
		};
	}

	if (providerCode === "sipuni") {
		const userId =
			readSettingStr(settingsMap, "integrations.telephony.sipuni.user_id") ??
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "telephony.sipuni.user")) ??
			readFlagStr(legacyFlags, ["sipuniUser", "sipuniUserId"]) ??
			(allowEnvSecretFallback ? process.env.SIPUNI_USER_ID?.trim() : undefined) ??
			"";
		const secretKey =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "telephony.sipuni.secret")) ??
			readFlagStr(legacyFlags, ["sipuniSecret", "telephonyWebhookSecret"]) ??
			(allowEnvSecretFallback ? process.env.SIPUNI_API_SECRET?.trim() : undefined) ??
			"";
		if (!userId || !secretKey) {
			throw new RfVpbxConfigError(
				"sipuni",
				"Sipuni не подключена в настройках клиники.",
			);
		}
		const baseUrl =
			readSettingStr(settingsMap, "integrations.telephony.sipuni.base_url") ??
			process.env.SIPUNI_BASE_URL?.trim();
		const defaultSipNumber =
			readSettingStr(settingsMap, "integrations.telephony.sipuni.default_sip_number") ??
			process.env.SIPUNI_DEFAULT_EXTENSION?.trim();

		return {
			providerCode,
			providerConfig: {
				providerCode: "sipuni",
				userId,
				secretKey,
				...(baseUrl ? { baseUrl } : {}),
				...(defaultSipNumber ? { defaultSipNumber } : {}),
				...(options.transport ? { transport: options.transport } : {}),
			},
		};
	}

	// rostelecom
	const clientId =
		readSettingStr(settingsMap, "integrations.telephony.rostelecom.client_id") ??
		(await readOptionalVaultSecret(tx, organizationId, providerCode, "telephony.rostelecom.client_id")) ??
		readFlagStr(legacyFlags, ["rostelecomClientId"]) ??
		(allowEnvSecretFallback
			? process.env.ROSTELECOM_VPBX_CLIENT_ID?.trim()
			: undefined) ??
		"";
	const clientSignKey =
		(await readOptionalVaultSecret(tx, organizationId, providerCode, "telephony.rostelecom.client_sign_key")) ??
		readFlagStr(legacyFlags, ["rostelecomSignKey", "rostelecomClientSignKey"]) ??
		(allowEnvSecretFallback
			? process.env.ROSTELECOM_VPBX_SIGN_KEY?.trim()
			: undefined) ??
		"";
	if (!clientId || !clientSignKey) {
		throw new RfVpbxConfigError(
			"rostelecom",
			"Ростелеком ВАТС не подключена в настройках клиники.",
		);
	}
	const domain =
		readSettingStr(settingsMap, "integrations.telephony.rostelecom.domain") ??
		readFlagStr(legacyFlags, ["rostelecomDomain"]) ??
		process.env.ROSTELECOM_VPBX_DOMAIN?.trim();
	const baseUrl =
		readSettingStr(settingsMap, "integrations.telephony.rostelecom.base_url") ??
		process.env.ROSTELECOM_VPBX_BASE_URL?.trim();
	const defaultPin =
		readSettingStr(settingsMap, "integrations.telephony.rostelecom.default_pin") ??
		process.env.ROSTELECOM_DEFAULT_PIN?.trim();

	return {
		providerCode: "rostelecom",
		providerConfig: {
			providerCode: "rostelecom",
			clientId,
			clientSignKey,
			...(domain ? { domain } : {}),
			...(baseUrl ? { baseUrl } : {}),
			...(defaultPin ? { defaultPin } : {}),
			...(options.transport ? { transport: options.transport } : {}),
		},
	};
}
