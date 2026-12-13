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
import { ClickUzAdapter, type ClickUzAdapterConfig } from "./clickUzAdapter.js";
import { KaspiPayAdapter, type KaspiPayAdapterConfig } from "./kaspiPayAdapter.js";
import { PaymeUzAdapter, type PaymeUzAdapterConfig } from "./paymeUzAdapter.js";
import { StripeAdapter, type StripeAdapterConfig } from "./stripeAdapter.js";
import { TbankEacqAdapter, type TbankEacqAdapterConfig } from "./tbankEacqAdapter.js";
import { TochkaBankAdapter, type TochkaBankAdapterConfig } from "./tochkaBankAdapter.js";
import { YookassaV3Adapter, type YookassaV3AdapterConfig } from "./yookassaV3Adapter.js";

const logger = createApiLogger("acquiringAdapterFactory");

export type AcquiringProviderSpecificConfig =
	| ({ readonly providerCode: "tbank" } & TbankEacqAdapterConfig)
	| ({ readonly providerCode: "yookassa" } & YookassaV3AdapterConfig)
	| ({ readonly providerCode: "alfa" } & AlfaBankAdapterConfig)
	| ({ readonly providerCode: "tochka" } & TochkaBankAdapterConfig)
	| ({ readonly providerCode: "stripe" } & StripeAdapterConfig)
	| ({ readonly providerCode: "kaspi" } & KaspiPayAdapterConfig)
	| ({ readonly providerCode: "payme" } & PaymeUzAdapterConfig)
	| ({ readonly providerCode: "click" } & ClickUzAdapterConfig);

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
	"finance.acquiring.stripe.base_url",
	"finance.acquiring.stripe.mode",
	"finance.acquiring.kaspi.merchant_id",
	"finance.acquiring.kaspi.base_url",
	"finance.acquiring.payme.merchant_id",
	"finance.acquiring.payme.base_url",
	"finance.acquiring.payme.default_package_code",
	"finance.acquiring.click.service_id",
	"finance.acquiring.click.merchant_id",
	"finance.acquiring.click.merchant_user_id",
	"finance.acquiring.click.base_url",
	"finance.acquiring.click.default_package_code",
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
		case "stripe":
			return new StripeAdapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
		case "kaspi":
			return new KaspiPayAdapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
		case "payme":
			return new PaymeUzAdapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
		case "click":
			return new ClickUzAdapter({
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

	if (providerCode === "stripe") {
		const secretKey =
			(await readOptionalSecret(tx, organizationId, "acquiring.stripe.secret_key")) ??
			process.env.STRIPE_SECRET_KEY?.trim() ??
			"";
		const webhookSigningSecret =
			(await readOptionalSecret(
				tx,
				organizationId,
				"acquiring.stripe.webhook_secret",
			)) ??
			process.env.STRIPE_WEBHOOK_SECRET?.trim() ??
			"";
		const baseUrl =
			readSettingStr(settingsMap, "finance.acquiring.stripe.base_url") ??
			process.env.STRIPE_API_BASE_URL?.trim();
		const rawMode = readSettingStr(settingsMap, "finance.acquiring.stripe.mode");
		const integrationMode =
			rawMode === "payment_intent" ? "payment_intent" : "checkout_session";
		if (!secretKey || !webhookSigningSecret) {
			throw new AcquiringConfigError(
				"stripe",
				"Stripe не подключён в настройках клиники.",
			);
		}
		return {
			providerCode,
			fiscalizationOwner,
			providerConfig: {
				providerCode: "stripe",
				secretKey,
				webhookSigningSecret,
				integrationMode,
				...(baseUrl ? { baseUrl } : {}),
				...(options.transport ? { transport: options.transport } : {}),
			},
		};
	}

	if (providerCode === "kaspi") {
		const apiKey =
			(await readOptionalSecret(tx, organizationId, "acquiring.kaspi.api_key")) ??
			process.env.KASPI_PAY_API_KEY?.trim() ??
			"";
		const merchantId =
			readSettingStr(settingsMap, "finance.acquiring.kaspi.merchant_id") ??
			(await readOptionalSecret(tx, organizationId, "acquiring.kaspi.merchant_id")) ??
			process.env.KASPI_PAY_MERCHANT_ID?.trim() ??
			"";
		const webhookSecret =
			(await readOptionalSecret(
				tx,
				organizationId,
				"acquiring.kaspi.webhook_secret",
			)) ??
			process.env.KASPI_PAY_WEBHOOK_SECRET?.trim() ??
			"";
		const baseUrl =
			readSettingStr(settingsMap, "finance.acquiring.kaspi.base_url") ??
			process.env.KASPI_PAY_BASE_URL?.trim();
		if (!apiKey || !merchantId || !webhookSecret) {
			throw new AcquiringConfigError(
				"kaspi",
				"Kaspi Pay не подключён в настройках клиники.",
			);
		}
		return {
			providerCode,
			fiscalizationOwner,
			providerConfig: {
				providerCode: "kaspi",
				apiKey,
				merchantId,
				webhookSecret,
				...(baseUrl ? { baseUrl } : {}),
				...(options.transport ? { transport: options.transport } : {}),
			},
		};
	}

	if (providerCode === "payme") {
		const merchantId =
			readSettingStr(settingsMap, "finance.acquiring.payme.merchant_id") ??
			(await readOptionalSecret(tx, organizationId, "acquiring.payme.merchant_id")) ??
			process.env.PAYME_MERCHANT_ID?.trim() ??
			"";
		const secretKey =
			(await readOptionalSecret(tx, organizationId, "acquiring.payme.secret_key")) ??
			process.env.PAYME_SECRET_KEY?.trim() ??
			"";
		const defaultPackageCode = readSettingStr(
			settingsMap,
			"finance.acquiring.payme.default_package_code",
		);
		const baseUrl =
			readSettingStr(settingsMap, "finance.acquiring.payme.base_url") ??
			process.env.PAYME_API_BASE_URL?.trim();
		if (!merchantId || !secretKey) {
			throw new AcquiringConfigError(
				"payme",
				"Payme не подключён в настройках клиники.",
			);
		}
		return {
			providerCode,
			fiscalizationOwner,
			providerConfig: {
				providerCode: "payme",
				merchantId,
				secretKey,
				...(defaultPackageCode ? { defaultPackageCode } : {}),
				...(baseUrl ? { baseUrl } : {}),
				...(options.transport ? { transport: options.transport } : {}),
			},
		};
	}

	if (providerCode === "click") {
		const serviceId =
			readSettingStr(settingsMap, "finance.acquiring.click.service_id") ??
			(await readOptionalSecret(tx, organizationId, "acquiring.click.service_id")) ??
			process.env.CLICK_SERVICE_ID?.trim() ??
			"";
		const merchantId =
			readSettingStr(settingsMap, "finance.acquiring.click.merchant_id") ??
			(await readOptionalSecret(tx, organizationId, "acquiring.click.merchant_id")) ??
			process.env.CLICK_MERCHANT_ID?.trim() ??
			"";
		const merchantUserId =
			readSettingStr(settingsMap, "finance.acquiring.click.merchant_user_id") ??
			(await readOptionalSecret(
				tx,
				organizationId,
				"acquiring.click.merchant_user_id",
			)) ??
			process.env.CLICK_MERCHANT_USER_ID?.trim() ??
			"";
		const secretKey =
			(await readOptionalSecret(tx, organizationId, "acquiring.click.secret_key")) ??
			process.env.CLICK_SECRET_KEY?.trim() ??
			"";
		const defaultPackageCode = readSettingStr(
			settingsMap,
			"finance.acquiring.click.default_package_code",
		);
		const baseUrl =
			readSettingStr(settingsMap, "finance.acquiring.click.base_url") ??
			process.env.CLICK_API_BASE_URL?.trim();
		if (!serviceId || !merchantId || !secretKey) {
			throw new AcquiringConfigError(
				"click",
				"Click не подключён в настройках клиники.",
			);
		}
		return {
			providerCode,
			fiscalizationOwner,
			providerConfig: {
				providerCode: "click",
				serviceId,
				merchantId,
				merchantUserId,
				secretKey,
				...(defaultPackageCode ? { defaultPackageCode } : {}),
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
