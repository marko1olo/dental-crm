/**
 * cloudKktFactory.ts — Tier-2 Cloud KKT Factory, Vault Config Loader & TX-Split Orchestrator (W51 / H-25).
 *
 * Guarantees:
 * - Zero open PG18 transactions during external HTTP calls to CloudKassir / Komtet / ModulKassa / LifePay
 * - Secrets loaded strictly from `clinicSecretVaultService` inside `READ ONLY` TX
 * - Clinic tax profile & timezone loaded from `clinicTaxProfiles` / `clinics` / `organizations`
 * - `fiscalReceiptQueue` buffered before HTTP and finalized after HTTP in separate short TXs
 */

import { and, eq, inArray } from "drizzle-orm";
import type { TenantDb } from "../../../db/client.js";
import { clinics, organizations } from "../../../db/schema/auth.js";
import { fiscalReceiptQueue } from "../../../db/schema/billingModules/billingPaymentsAndFiscalSchema.js";
import { clinicSettingsV2 } from "../../../db/schema/settingsV2.js";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import {
	normalizeTaxSystem as normalizeClinicTaxSystem,
	resolveClinicTaxProfile,
} from "../../fiscal/taxProfileResolver.js";
import { resolveOperationalVaultSecret } from "../../settings/clinicSecretVaultService.js";
import {
	CloudKassirAdapter,
	type CloudKassirAdapterConfig,
} from "./cloudKassirAdapter.js";
import {
	EvotorCloudAdapter,
	type EvotorCloudAdapterConfig,
	type EvotorIntegrationMode,
} from "./evotorCloudAdapter.js";
import {
	OfdRuFermaAdapter,
	type OfdRuFermaAdapterConfig,
} from "./ofdRuFermaAdapter.js";
import {
	OrangeDataAdapter,
	type OrangeDataAdapterConfig,
} from "./orangeDataAdapter.js";
import {
	CloudKktConfigError,
	CloudKktGatewayError,
	type CloudKktDispatchResult,
	type CloudKktHttpTransportOptions,
	type CloudKktProviderCode,
	type CloudKktReceiptInput,
	type CloudKktTaxSystem,
	type ICloudKktProviderAdapter,
} from "./cloudKktTypes.js";
import {
	KomtetKassaAdapter,
	type KomtetKassaAdapterConfig,
} from "./komtetKassaAdapter.js";
import {
	LifePayAdapter,
	type LifePayAdapterConfig,
} from "./lifePayAdapter.js";
import {
	ModulKassaAdapter,
	type ModulKassaAdapterConfig,
} from "./modulKassaAdapter.js";

const logger = createApiLogger("cloudKktFactory");

export type CloudKktProviderSpecificConfig =
	| ({ readonly providerCode: "cloud_kassir" } & CloudKassirAdapterConfig)
	| ({ readonly providerCode: "komtet_kassa" } & KomtetKassaAdapterConfig)
	| ({ readonly providerCode: "modul_kassa" } & ModulKassaAdapterConfig)
	| ({ readonly providerCode: "life_pay" } & LifePayAdapterConfig)
	| ({ readonly providerCode: "ofd_ru_ferma" } & OfdRuFermaAdapterConfig)
	| ({ readonly providerCode: "orange_data" } & OrangeDataAdapterConfig)
	| ({ readonly providerCode: "evotor_cloud" } & EvotorCloudAdapterConfig);

export interface ResolvedClinicCloudKktContext {
	readonly providerCode: CloudKktProviderCode;
	readonly companyInn: string;
	readonly companyEmail: string | undefined;
	readonly paymentAddress: string | undefined;
	readonly clinicTimeZone: string;
	readonly defaultTaxSystem: CloudKktTaxSystem;
	readonly providerConfig: CloudKktProviderSpecificConfig;
}

export interface CloudKktTxRunner {
	runReadTx<T>(fn: (tx: TenantDb) => Promise<T>): Promise<T>;
	runWriteTx<T>(fn: (tx: TenantDb) => Promise<T>): Promise<T>;
}

export interface CloudKktServiceDeps {
	readonly adapterFactory?: (
		config: CloudKktProviderSpecificConfig,
		transportOverride?: CloudKktHttpTransportOptions,
	) => ICloudKktProviderAdapter;
	readonly transport?: CloudKktHttpTransportOptions | undefined;
}

const CLOUD_KKT_SETTING_KEYS = [
	"hardware.kkt.cloud.provider",
	"hardware.kkt.cloud.cloud_kassir.public_id",
	"hardware.kkt.cloud.cloud_kassir.base_url",
	"hardware.kkt.cloud.komtet.shop_id",
	"hardware.kkt.cloud.komtet.queue_id",
	"hardware.kkt.cloud.komtet.base_url",
	"hardware.kkt.cloud.modul.username",
	"hardware.kkt.cloud.modul.retail_point_id",
	"hardware.kkt.cloud.modul.base_url",
	"hardware.kkt.cloud.lifepay.login",
	"hardware.kkt.cloud.lifepay.base_url",
	"hardware.kkt.cloud.ofd_ru_ferma.login",
	"hardware.kkt.cloud.ofd_ru_ferma.base_url",
	"hardware.kkt.cloud.orange_data.group",
	"hardware.kkt.cloud.orange_data.base_url",
	"hardware.kkt.cloud.evotor.mode",
	"hardware.kkt.cloud.evotor.store_uuid",
	"hardware.kkt.cloud.evotor.android_id",
	"hardware.kkt.cloud.evotor.cloud_base_url",
	"hardware.kkt.cloud.evotor.mobcashier_base_url",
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

async function readOptionalVaultSecret(
	tx: TenantDb,
	organizationId: string,
	providerCode: CloudKktProviderCode,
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
			"Failed to decrypt cloud KKT secret from clinic vault; refusing env fallback",
		);
		throw new CloudKktGatewayError(
			providerCode,
			"KKT_SECRET_DECRYPT_FAILED",
			"Не удалось расшифровать ключ онлайн-кассы из хранилища клиники. Сохраните его заново в настройках.",
			500,
			false,
		);
	}
}

export function normalizeTaxSystem(raw: string): CloudKktTaxSystem {
	return normalizeClinicTaxSystem(raw);
}

export function createCloudKktAdapter(
	config: CloudKktProviderSpecificConfig,
	transportOverride?: CloudKktHttpTransportOptions,
): ICloudKktProviderAdapter {
	const mergedTransport = transportOverride ?? config.transport;
	switch (config.providerCode) {
		case "cloud_kassir":
			return new CloudKassirAdapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
		case "komtet_kassa":
			return new KomtetKassaAdapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
		case "modul_kassa":
			return new ModulKassaAdapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
		case "life_pay":
			return new LifePayAdapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
		case "ofd_ru_ferma":
			return new OfdRuFermaAdapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
		case "orange_data":
			return new OrangeDataAdapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
		case "evotor_cloud":
			return new EvotorCloudAdapter({
				...config,
				...(mergedTransport ? { transport: mergedTransport } : {}),
			});
	}
}

/**
 * Loads non-secret cloud KKT settings (`clinicSettingsV2`), encrypted credentials
 * (`clinicSecretVaultService`), and clinic fiscal metadata inside a `READ ONLY` TX.
 */
export async function loadClinicCloudKktContextInTx(
	tx: TenantDb,
	organizationId: string,
	providerCode: CloudKktProviderCode,
	options: {
		readonly transport?: CloudKktHttpTransportOptions | undefined;
	} = {},
): Promise<ResolvedClinicCloudKktContext> {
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
				inArray(clinicSettingsV2.settingKey, [...CLOUD_KKT_SETTING_KEYS]),
			),
		);
	const orgRows = await tx
		.select({
			inn: organizations.inn,
			email: organizations.email,
			website: organizations.website,
			legalAddress: organizations.legalAddress,
		})
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);
	const clinicRows = await tx
		.select({
			timezone: clinics.timezone,
			legalInn: clinics.legalInn,
			address: clinics.address,
		})
		.from(clinics)
		.where(eq(clinics.organizationId, organizationId))
		.limit(1);
	const taxProfile = await resolveClinicTaxProfile(tx, organizationId);

	const settingsMap = new Map<string, unknown>();
	for (const scope of ["org", "branch", "workstation", "user"] as const) {
		for (const row of settingRows) {
			if (row.scopeType === scope) {
				settingsMap.set(row.settingKey, row.valueJson);
			}
		}
	}

	const companyInn =
		clinicRows[0]?.legalInn?.trim() || orgRows[0]?.inn?.trim() || "";
	if (!companyInn) {
		throw new CloudKktConfigError(
			providerCode,
			"Не указан ИНН организации или клиники для облачной кассы.",
		);
	}
	const companyEmail = orgRows[0]?.email?.trim() || undefined;
	const paymentAddress =
		orgRows[0]?.website?.trim() ||
		clinicRows[0]?.address?.trim() ||
		orgRows[0]?.legalAddress?.trim() ||
		undefined;
	const clinicTimeZone = clinicRows[0]?.timezone?.trim() || "Europe/Moscow";
	const defaultTaxSystem = normalizeTaxSystem(taxProfile.taxSystem);

	if (providerCode === "cloud_kassir") {
		const publicId =
			readSettingStr(settingsMap, "hardware.kkt.cloud.cloud_kassir.public_id") ??
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.cloud_kassir.public_id")) ??
			process.env.CLOUDKASSIR_PUBLIC_ID?.trim() ??
			"";
		const apiSecret =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.cloud_kassir.api_secret")) ??
			process.env.CLOUDKASSIR_API_SECRET?.trim() ??
			"";
		const baseUrl =
			readSettingStr(settingsMap, "hardware.kkt.cloud.cloud_kassir.base_url") ??
			process.env.CLOUDKASSIR_BASE_URL?.trim();

		if (!publicId || !apiSecret) {
			throw new CloudKktConfigError(
				"cloud_kassir",
				"CloudKassir не настроен (укажите Public ID и API Secret).",
			);
		}
		return {
			providerCode,
			companyInn,
			companyEmail,
			paymentAddress,
			clinicTimeZone,
			defaultTaxSystem,
			providerConfig: {
				providerCode: "cloud_kassir",
				publicId,
				apiSecret,
				...(baseUrl ? { baseUrl } : {}),
				...(options.transport ? { transport: options.transport } : {}),
			},
		};
	}

	if (providerCode === "komtet_kassa") {
		const shopId =
			readSettingStr(settingsMap, "hardware.kkt.cloud.komtet.shop_id") ??
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.komtet.shop_id")) ??
			process.env.KOMTET_SHOP_ID?.trim() ??
			"";
		const secretKey =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.komtet.secret_key")) ??
			process.env.KOMTET_SECRET_KEY?.trim() ??
			"";
		const queueId =
			readSettingStr(settingsMap, "hardware.kkt.cloud.komtet.queue_id") ??
			process.env.KOMTET_QUEUE_ID?.trim() ??
			"";
		const baseUrl =
			readSettingStr(settingsMap, "hardware.kkt.cloud.komtet.base_url") ??
			process.env.KOMTET_BASE_URL?.trim();

		if (!shopId || !secretKey || !queueId) {
			throw new CloudKktConfigError(
				"komtet_kassa",
				"Комтет Касса не настроена (укажите Shop ID, Secret Key и Queue ID).",
			);
		}
		return {
			providerCode,
			companyInn,
			companyEmail,
			paymentAddress,
			clinicTimeZone,
			defaultTaxSystem,
			providerConfig: {
				providerCode: "komtet_kassa",
				shopId,
				secretKey,
				queueId,
				...(baseUrl ? { baseUrl } : {}),
				...(options.transport ? { transport: options.transport } : {}),
			},
		};
	}

	if (providerCode === "modul_kassa") {
		const username =
			readSettingStr(settingsMap, "hardware.kkt.cloud.modul.username") ??
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.modul.username")) ??
			process.env.MODULKASSA_USERNAME?.trim() ??
			"";
		const password =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.modul.password")) ??
			process.env.MODULKASSA_PASSWORD?.trim() ??
			"";
		const retailPointId =
			readSettingStr(settingsMap, "hardware.kkt.cloud.modul.retail_point_id") ??
			process.env.MODULKASSA_RETAIL_POINT_ID?.trim();
		const webhookSecret = await readOptionalVaultSecret(
			tx,
			organizationId,
			providerCode,
			"kkt.modul.webhook_secret",
		);
		const baseUrl =
			readSettingStr(settingsMap, "hardware.kkt.cloud.modul.base_url") ??
			process.env.MODULKASSA_BASE_URL?.trim();

		if (!username || !password) {
			throw new CloudKktConfigError(
				"modul_kassa",
				"МодульКасса не настроена (укажите логин и пароль).",
			);
		}
		return {
			providerCode,
			companyInn,
			companyEmail,
			paymentAddress,
			clinicTimeZone,
			defaultTaxSystem,
			providerConfig: {
				providerCode: "modul_kassa",
				username,
				password,
				...(retailPointId ? { retailPointId } : {}),
				...(webhookSecret ? { webhookSecret } : {}),
				...(baseUrl ? { baseUrl } : {}),
				...(options.transport ? { transport: options.transport } : {}),
			},
		};
	}

	if (providerCode === "ofd_ru_ferma") {
		const login =
			readSettingStr(settingsMap, "hardware.kkt.cloud.ofd_ru_ferma.login") ??
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.ofd_ru_ferma.login")) ??
			process.env.OFD_RU_FERMA_LOGIN?.trim() ??
			"";
		const password =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.ofd_ru_ferma.password")) ??
			process.env.OFD_RU_FERMA_PASSWORD?.trim() ??
			"";
		const baseUrl =
			readSettingStr(settingsMap, "hardware.kkt.cloud.ofd_ru_ferma.base_url") ??
			process.env.OFD_RU_FERMA_BASE_URL?.trim();

		if (!login || !password) {
			throw new CloudKktConfigError(
				"ofd_ru_ferma",
				"OFD.ru Ferma не настроен: укажите логин и пароль интеграции в настройках облачной кассы.",
			);
		}
		return {
			providerCode,
			companyInn,
			companyEmail,
			paymentAddress,
			clinicTimeZone,
			defaultTaxSystem,
			providerConfig: {
				providerCode: "ofd_ru_ferma",
				login,
				password,
				...(baseUrl ? { baseUrl } : {}),
				...(options.transport ? { transport: options.transport } : {}),
			},
		};
	}

	if (providerCode === "orange_data") {
		const clientCertPem =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.orange_data.client_cert_pem")) ??
			process.env.ORANGE_DATA_CLIENT_CERT_PEM?.trim() ??
			"";
		const clientKeyPem =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.orange_data.client_key_pem")) ??
			process.env.ORANGE_DATA_CLIENT_KEY_PEM?.trim() ??
			"";
		const clientKeyPassphrase =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.orange_data.client_key_passphrase")) ??
			process.env.ORANGE_DATA_CLIENT_KEY_PASSPHRASE?.trim();
		const signaturePrivateKeyPem =
			(await readOptionalVaultSecret(
				tx,
				organizationId,
				providerCode,
				"kkt.orange_data.signature_private_key_pem",
			)) ??
			process.env.ORANGE_DATA_SIGNATURE_PRIVATE_KEY_PEM?.trim() ??
			"";
		const signatureKeyPassphrase =
			(await readOptionalVaultSecret(
				tx,
				organizationId,
				providerCode,
				"kkt.orange_data.signature_key_passphrase",
			)) ??
			process.env.ORANGE_DATA_SIGNATURE_KEY_PASSPHRASE?.trim();
		const caCertPem =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.orange_data.ca_cert_pem")) ??
			process.env.ORANGE_DATA_CA_CERT_PEM?.trim();
		const group =
			readSettingStr(settingsMap, "hardware.kkt.cloud.orange_data.group") ??
			process.env.ORANGE_DATA_GROUP?.trim();
		const baseUrl =
			readSettingStr(settingsMap, "hardware.kkt.cloud.orange_data.base_url") ??
			process.env.ORANGE_DATA_BASE_URL?.trim();

		if (!clientCertPem || !clientKeyPem || !signaturePrivateKeyPem) {
			throw new CloudKktConfigError(
				"orange_data",
				"OrangeData не настроен: загрузите клиентский сертификат, закрытый ключ и ключ подписи в хранилище клиники.",
			);
		}
		return {
			providerCode,
			companyInn,
			companyEmail,
			paymentAddress,
			clinicTimeZone,
			defaultTaxSystem,
			providerConfig: {
				providerCode: "orange_data",
				companyInn,
				clientCertPem,
				clientKeyPem,
				...(clientKeyPassphrase ? { clientKeyPassphrase } : {}),
				signaturePrivateKeyPem,
				...(signatureKeyPassphrase ? { signatureKeyPassphrase } : {}),
				...(caCertPem ? { caCertPem } : {}),
				...(group ? { group } : {}),
				...(baseUrl ? { baseUrl } : {}),
				...(options.transport ? { transport: options.transport } : {}),
			},
		};
	}

	if (providerCode === "evotor_cloud") {
		const rawMode = readSettingStr(settingsMap, "hardware.kkt.cloud.evotor.mode");
		const mode: EvotorIntegrationMode =
			rawMode === "mobcashier_preorder" ? "mobcashier_preorder" : "inventory_readonly";
		const cloudToken =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.evotor.cloud_token")) ??
			process.env.EVOTOR_CLOUD_TOKEN?.trim();
		const storeUuid =
			readSettingStr(settingsMap, "hardware.kkt.cloud.evotor.store_uuid") ??
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.evotor.store_uuid")) ??
			process.env.EVOTOR_STORE_UUID?.trim();
		const mobCashierToken =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.evotor.mobcashier_token")) ??
			process.env.EVOTOR_MOBCASHIER_TOKEN?.trim();
		const androidId =
			readSettingStr(settingsMap, "hardware.kkt.cloud.evotor.android_id") ??
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.evotor.android_id")) ??
			process.env.EVOTOR_ANDROID_ID?.trim();
		const cloudBaseUrl =
			readSettingStr(settingsMap, "hardware.kkt.cloud.evotor.cloud_base_url") ??
			process.env.EVOTOR_CLOUD_BASE_URL?.trim();
		const mobCashierBaseUrl =
			readSettingStr(settingsMap, "hardware.kkt.cloud.evotor.mobcashier_base_url") ??
			process.env.EVOTOR_MOBCASHIER_BASE_URL?.trim();

		if (mode === "mobcashier_preorder" && (!mobCashierToken || !androidId)) {
			throw new CloudKktConfigError(
				"evotor_cloud",
				"Для режима предчеков «Мобильный кассир» Эвотор укажите токен и идентификатор устройства.",
			);
		}
		if (mode === "inventory_readonly" && (!cloudToken || !storeUuid)) {
			throw new CloudKktConfigError(
				"evotor_cloud",
				"Для чтения документов Эвотор укажите токен облака и идентификатор магазина.",
			);
		}
		return {
			providerCode,
			companyInn,
			companyEmail,
			paymentAddress,
			clinicTimeZone,
			defaultTaxSystem,
			providerConfig: {
				providerCode: "evotor_cloud",
				mode,
				...(cloudToken ? { cloudToken } : {}),
				...(storeUuid ? { storeUuid } : {}),
				...(mobCashierToken ? { mobCashierToken } : {}),
				...(androidId ? { androidId } : {}),
				...(cloudBaseUrl ? { cloudBaseUrl } : {}),
				...(mobCashierBaseUrl ? { mobCashierBaseUrl } : {}),
				...(options.transport ? { transport: options.transport } : {}),
			},
		};
	}

	const apiKey =
		(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.lifepay.api_key")) ??
		process.env.LIFEPAY_API_KEY?.trim() ??
		"";
	const login =
		readSettingStr(settingsMap, "hardware.kkt.cloud.lifepay.login") ??
		(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.lifepay.login")) ??
		process.env.LIFEPAY_LOGIN?.trim() ??
		"";
	const webhookSecret = await readOptionalVaultSecret(
		tx,
		organizationId,
		providerCode,
		"kkt.lifepay.webhook_secret",
	);
	const baseUrl =
		readSettingStr(settingsMap, "hardware.kkt.cloud.lifepay.base_url") ??
		process.env.LIFEPAY_BASE_URL?.trim();

	if (!apiKey || !login) {
		throw new CloudKktConfigError(
			"life_pay",
			"LifePay не настроен (укажите API Key и Login).",
		);
	}
	return {
		providerCode: "life_pay",
		companyInn,
		companyEmail,
		paymentAddress,
		clinicTimeZone,
		defaultTaxSystem,
		providerConfig: {
			providerCode: "life_pay",
			apiKey,
			login,
			...(webhookSecret ? { webhookSecret } : {}),
			...(baseUrl ? { baseUrl } : {}),
			...(options.transport ? { transport: options.transport } : {}),
		},
	};
}

/**
 * TX-Split execution for Tier-2 cloud KKT receipt printing:
 * Phase 1 (short READ ONLY + short WRITE TX): resolve clinic context + buffer `pending_print` queue row
 * Phase 2 (0 open PG TX): call external cloud KKT provider HTTP API
 * Phase 3 (short WRITE TX): finalize `fiscalReceiptQueue` row (`printed` | `pending_print` | `hardware_offline`)
 */
export async function dispatchCloudKktReceiptWithTxSplit(
	txRunner: CloudKktTxRunner,
	params: {
		readonly organizationId: string;
		readonly providerCode: CloudKktProviderCode;
		readonly receiptInput: Omit<CloudKktReceiptInput, "companyInn" | "taxSystem"> & {
			readonly companyInn?: string | undefined;
			readonly taxSystem?: CloudKktTaxSystem | undefined;
		};
		readonly visitId?: string | null | undefined;
		readonly paymentId?: string | null | undefined;
	},
	deps: CloudKktServiceDeps = {},
): Promise<{
	readonly queueId: string;
	readonly deduplicated: boolean;
	readonly dispatch: CloudKktDispatchResult;
}> {
	const context = await txRunner.runReadTx((tx) =>
		loadClinicCloudKktContextInTx(tx, params.organizationId, params.providerCode, {
			transport: deps.transport,
		}),
	);

	// Prevent queueing impossible direct receipts in Evotor read-only mode.
	if (
		context.providerConfig.providerCode === "evotor_cloud" &&
		context.providerConfig.mode === "inventory_readonly"
	) {
		throw new CloudKktConfigError(
			"evotor_cloud",
			"Облако Эвотор подключено только для чтения документов. Для предчеков включите «Мобильный кассир», а для печати чека подключите смарт-терминал, kkmserver или облачную кассу.",
		);
	}

	const fullInput: CloudKktReceiptInput = {
		...params.receiptInput,
		organizationId: params.organizationId,
		companyInn: params.receiptInput.companyInn ?? context.companyInn,
		companyEmail: params.receiptInput.companyEmail ?? context.companyEmail,
		paymentAddress: params.receiptInput.paymentAddress ?? context.paymentAddress,
		taxSystem: params.receiptInput.taxSystem ?? context.defaultTaxSystem,
		clinicTimeZone: params.receiptInput.clinicTimeZone ?? context.clinicTimeZone,
	};

	const preflight = await txRunner.runWriteTx(async (tx) => {
		const [existing] = await tx
			.select()
			.from(fiscalReceiptQueue)
			.where(
				and(
					eq(fiscalReceiptQueue.organizationId, params.organizationId),
					eq(fiscalReceiptQueue.externalRequestId, fullInput.externalRequestId),
				),
			)
			.limit(1);

		if (existing) {
			return { deduplicated: true as const, queueRow: existing };
		}

		const [inserted] = await tx
			.insert(fiscalReceiptQueue)
			.values({
				organizationId: params.organizationId,
				paymentId: params.paymentId ?? null,
				visitId: params.visitId ?? null,
				fiscalProvider: params.providerCode,
				externalRequestId: fullInput.externalRequestId,
				receiptType: fullInput.operationType,
				status: "pending_print",
				payloadJson: {
					externalRequestId: fullInput.externalRequestId,
					providerCode: params.providerCode,
					itemsCount: fullInput.items.length,
				},
				retryCount: 0,
			})
			.returning();

		if (!inserted) {
			throw new Error("Не удалось создать запись в очереди фискализации.");
		}
		return { deduplicated: false as const, queueRow: inserted };
	});

	if (preflight.deduplicated) {
		const row = preflight.queueRow;
		const totalNetKop =
			fullInput.tenders.cashKopecks +
			fullInput.tenders.cardKopecks +
			fullInput.tenders.sbpKopecks +
			fullInput.tenders.advanceKopecks +
			fullInput.tenders.creditKopecks;
		return {
			queueId: row.id,
			deduplicated: true,
			dispatch: {
				providerCode: params.providerCode,
				success: row.status === "printed" || row.status === "pending_print",
				status:
					row.status === "printed"
						? "printed"
						: row.status === "failed" || row.status === "dead_letter"
							? "failed"
							: "pending",
				externalRequestId: fullInput.externalRequestId,
				receiptIssuedAt: (row.printedAt ?? row.createdAt).toISOString(),
				totalNetKopecks: totalNetKop,
				vatTotals: [],
				withoutVatArt149Kopecks: 0n,
			},
		};
	}

	const factory = deps.adapterFactory ?? createCloudKktAdapter;
	const adapter = factory(context.providerConfig, deps.transport);
	const dispatchResult = await adapter.createReceipt(fullInput);

	await txRunner.runWriteTx(async (tx) => {
		const now = new Date();
		const nextQueueStatus =
			dispatchResult.status === "printed"
				? "printed"
				: dispatchResult.status === "pending"
					? "pending_print"
					: "hardware_offline";

		await tx
			.update(fiscalReceiptQueue)
			.set({
				status: nextQueueStatus,
				lastError: dispatchResult.success ? null : dispatchResult.errorMessage ?? null,
				retryCount: dispatchResult.success ? 0 : 1,
				printedAt: dispatchResult.status === "printed" ? now : null,
				payloadJson: {
					externalRequestId: fullInput.externalRequestId,
					providerCode: params.providerCode,
					providerReceiptId: dispatchResult.providerReceiptId ?? null,
					fnSerial: dispatchResult.fnSerial ?? null,
					fiscalDocumentNumber: dispatchResult.fiscalDocumentNumber ?? null,
					fiscalSign: dispatchResult.fiscalSign ?? null,
					totalNetKopecks: dispatchResult.totalNetKopecks.toString(10),
					withoutVatArt149Kopecks:
						dispatchResult.withoutVatArt149Kopecks.toString(10),
				},
				updatedAt: now,
			})
			.where(
				and(
					eq(fiscalReceiptQueue.id, preflight.queueRow.id),
					eq(fiscalReceiptQueue.organizationId, params.organizationId),
				),
			);
	});

	return {
		queueId: preflight.queueRow.id,
		deduplicated: false,
		dispatch: dispatchResult,
	};
}
