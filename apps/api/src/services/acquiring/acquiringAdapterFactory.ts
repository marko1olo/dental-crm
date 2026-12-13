/**
 * acquiringAdapterFactory.ts — Acquiring Adapter Factory & Clinic Vault/Settings Config Loader (W49A / H-21).
 */

import { and, eq, inArray } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import { clinicSettingsV2 } from "../../db/schema/settingsV2.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import { resolveOperationalVaultSecret } from "../settings/clinicSecretVaultService.js";
import {
	AcquiringConfigError,
	type AcquiringHttpTransportOptions,
	type AcquiringProviderAdapter,
	type AcquiringProviderCode,
	type FiscalizationOwner,
	normalizeFiscalizationOwner,
} from "./acquiringProviderAdapter.js";
import { AlfaBankAdapter, type AlfaBankAdapterConfig } from "./alfaBankAdapter.js";
import { TbankEacqAdapter, type TbankEacqAdapterConfig } from "./tbankEacqAdapter.js";
import { TochkaBankAdapter, type TochkaBankAdapterConfig } from "./tochkaBankAdapter.js";
import { YookassaV3Adapter, type YookassaV3AdapterConfig } from "./yookassaV3Adapter.js";

const logger = createApiLogger("acquiringAdapterFactory");

export type AcquiringProviderSpecificConfig =
	| ({ readonly providerCode: "tbank" } & TbankEacqAdapterConfig)
	| ({ readonly providerCode: "yookassa" } & YookassaV3AdapterConfig)
	| ({ readonly providerCode: "alfa" } & AlfaBankAdapterConfig)
	| ({ readonly providerCode: "tochka" } & TochkaBankAdapterConfig);

export interface ResolvedClinicAcquiringContext {
	readonly providerCode: AcquiringProviderCode;
	readonly fiscalizationOwner: FiscalizationOwner;
	readonly providerConfig: AcquiringProviderSpecificConfig;
}

const ACQUIRING_SETTING_KEYS = [
	"finance.acquiring.fiscalization_owner",
	"finance.acquiring.tbank.terminal_key",
	"finance.acquiring.tbank.base_url",
	"finance.acquiring.yookassa.shop_id",
	"finance.acquiring.yookassa.base_url",
	"finance.acquiring.alfa.username",
	"finance.acquiring.alfa.base_url",
	"finance.acquiring.tochka.customer_code",
	"finance.acquiring.tochka.merchant_id",
	"finance.acquiring.tochka.account_id",
	"finance.acquiring.tochka.base_url",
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

async function readOptionalSecret(
	tx: TenantDb,
	organizationId: string,
	secretKey: string,
): Promise<string | undefined> {
	try {
		const resolved = await resolveOperationalVaultSecret(organizationId, secretKey, {
			tx,
		});
		const plain = resolved?.plaintext?.trim();
		return plain && plain.length > 0 ? plain : undefined;
	} catch (err: unknown) {
		logger.warn(
			{ organizationId, secretKey, err: safeLogError(err) },
			"Failed to resolve acquiring secret from clinic vault",
		);
		return undefined;
	}
}

export function createAcquiringProviderAdapter(
	config: AcquiringProviderSpecificConfig,
	transportOverride?: AcquiringHttpTransportOptions,
): AcquiringProviderAdapter {
	const mergedTransport = transportOverride ?? config.transport;
	switch (config.providerCode) {
		case "tbank":
			return new TbankEacqAdapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
		case "yookassa":
			return new YookassaV3Adapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
		case "alfa":
			return new AlfaBankAdapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
		case "tochka":
			return new TochkaBankAdapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
	}
}

/**
 * Loads non-secret public acquiring settings (`clinicSettingsV2`) and encrypted
 * credentials (`clinicSecretVaultService`) inside an active READ ONLY tenant TX.
 */
export async function loadClinicAcquiringContextInTx(
	tx: TenantDb,
	organizationId: string,
	providerCode: AcquiringProviderCode,
	options: {
		readonly fiscalizationOwnerOverride?: FiscalizationOwner | undefined;
		readonly transport?: AcquiringHttpTransportOptions | undefined;
	} = {},
): Promise<ResolvedClinicAcquiringContext> {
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
				inArray(clinicSettingsV2.settingKey, [...ACQUIRING_SETTING_KEYS]),
			),
		);

	const settingsMap = new Map<string, unknown>();
	for (const scope of ["org", "branch", "workstation", "user"] as const) {
		for (const row of settingRows) {
			if (row.scopeType === scope) {
				settingsMap.set(row.settingKey, row.valueJson);
			}
		}
	}

	const configuredOwner = readSettingStr(
		settingsMap,
		"finance.acquiring.fiscalization_owner",
	);
	const fiscalizationOwner =
		options.fiscalizationOwnerOverride ??
		normalizeFiscalizationOwner(configuredOwner);

	if (providerCode === "tbank") {
		const terminalKey =
			readSettingStr(settingsMap, "finance.acquiring.tbank.terminal_key") ??
			(await readOptionalSecret(tx, organizationId, "acquiring.tbank.terminal_key")) ??
			process.env.TBANK_TERMINAL_KEY?.trim() ??
			"";
		const password =
			(await readOptionalSecret(tx, organizationId, "acquiring.tbank.password")) ??
			process.env.TBANK_TERMINAL_PASSWORD?.trim() ??
			"";
		const baseUrl =
			readSettingStr(settingsMap, "finance.acquiring.tbank.base_url") ??
			process.env.TBANK_EACQ_BASE_URL?.trim();
		if (!terminalKey || !password) {
			throw new AcquiringConfigError(
				"tbank",
				"Т-Банк эквайринг не подключён в настройках клиники.",
			);
		}
		return {
			providerCode,
			fiscalizationOwner,
			providerConfig: {
				providerCode: "tbank",
				terminalKey,
				password,
				...(baseUrl ? { baseUrl } : {}),
				...(options.transport ? { transport: options.transport } : {}),
			},
		};
	}

	if (providerCode === "yookassa") {
		const shopId =
			readSettingStr(settingsMap, "finance.acquiring.yookassa.shop_id") ??
			(await readOptionalSecret(tx, organizationId, "acquiring.yookassa.shop_id")) ??
			process.env.YOOKASSA_SHOP_ID?.trim() ??
			"";
		const secretKey =
			(await readOptionalSecret(tx, organizationId, "acquiring.yookassa.secret_key")) ??
			process.env.YOOKASSA_SECRET_KEY?.trim() ??
			"";
		const webhookHmacSecret = await readOptionalSecret(
			tx,
			organizationId,
			"acquiring.yookassa.webhook_secret",
		);
		const baseUrl =
			readSettingStr(settingsMap, "finance.acquiring.yookassa.base_url") ??
			process.env.YOOKASSA_API_BASE_URL?.trim();
		if (!shopId || !secretKey) {
			throw new AcquiringConfigError(
				"yookassa",
				"ЮKassa не подключена в настройках клиники.",
			);
		}
		return {
			providerCode,
			fiscalizationOwner,
			providerConfig: {
				providerCode: "yookassa",
				shopId,
				secretKey,
				...(webhookHmacSecret ? { webhookHmacSecret } : {}),
				...(baseUrl ? { baseUrl } : {}),
				...(options.transport ? { transport: options.transport } : {}),
			},
		};
	}

	if (providerCode === "alfa") {
		const token =
			(await readOptionalSecret(tx, organizationId, "acquiring.alfa.token")) ??
			process.env.ALFABANK_API_TOKEN?.trim();
		const userName =
			readSettingStr(settingsMap, "finance.acquiring.alfa.username") ??
			(await readOptionalSecret(tx, organizationId, "acquiring.alfa.username")) ??
			process.env.ALFABANK_USERNAME?.trim();
		const password =
			(await readOptionalSecret(tx, organizationId, "acquiring.alfa.password")) ??
			process.env.ALFABANK_PASSWORD?.trim();
		const webhookSecret =
			(await readOptionalSecret(tx, organizationId, "acquiring.alfa.webhook_secret")) ??
			process.env.ALFABANK_WEBHOOK_SECRET?.trim() ??
			"";
		const baseUrl =
			readSettingStr(settingsMap, "finance.acquiring.alfa.base_url") ??
			process.env.ALFABANK_API_BASE_URL?.trim();
		if ((!token && (!userName || !password)) || !webhookSecret) {
			throw new AcquiringConfigError(
				"alfa",
				"Альфа-Банк эквайринг не подключён в настройках клиники.",
			);
		}
		return {
			providerCode,
			fiscalizationOwner,
			providerConfig: {
				providerCode: "alfa",
				...(token ? { token } : {}),
				...(userName ? { userName } : {}),
				...(password ? { password } : {}),
				webhookSecret,
				...(baseUrl ? { baseUrl } : {}),
				...(options.transport ? { transport: options.transport } : {}),
			},
		};
	}

	const bearerToken =
		(await readOptionalSecret(tx, organizationId, "acquiring.tochka.bearer_token")) ??
		process.env.TOCHKA_API_TOKEN?.trim() ??
		"";
	const customerCode =
		readSettingStr(settingsMap, "finance.acquiring.tochka.customer_code") ??
		(await readOptionalSecret(tx, organizationId, "acquiring.tochka.customer_code")) ??
		process.env.TOCHKA_CUSTOMER_CODE?.trim() ??
		"";
	const merchantId =
		readSettingStr(settingsMap, "finance.acquiring.tochka.merchant_id") ??
		process.env.TOCHKA_MERCHANT_ID?.trim();
	const accountId =
		readSettingStr(settingsMap, "finance.acquiring.tochka.account_id") ??
		process.env.TOCHKA_ACCOUNT_ID?.trim();
	const webhookSecret =
		(await readOptionalSecret(tx, organizationId, "acquiring.tochka.webhook_secret")) ??
		process.env.TOCHKA_WEBHOOK_SECRET?.trim();
	const webhookPublicKeyPem = await readOptionalSecret(
		tx,
		organizationId,
		"acquiring.tochka.webhook_public_key",
	);
	const baseUrl =
		readSettingStr(settingsMap, "finance.acquiring.tochka.base_url") ??
		process.env.TOCHKA_API_BASE_URL?.trim();

	if (!bearerToken || !customerCode) {
		throw new AcquiringConfigError(
			"tochka",
			"Точка Банк эквайринг не подключён в настройках клиники.",
		);
	}

	return {
		providerCode: "tochka",
		fiscalizationOwner,
		providerConfig: {
			providerCode: "tochka",
			bearerToken,
			customerCode,
			...(merchantId ? { merchantId } : {}),
			...(accountId ? { accountId } : {}),
			...(webhookSecret ? { webhookSecret } : {}),
			...(webhookPublicKeyPem ? { webhookPublicKeyPem } : {}),
			...(baseUrl ? { baseUrl } : {}),
			...(options.transport ? { transport: options.transport } : {}),
		},
	};
}
