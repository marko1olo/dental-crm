/**
 * cloudKktFactory.ts — Tier-2 Cloud KKT Factory, Vault Config Loader & TX-Split Orchestrator (W51 / H-25).
 *
 * Guarantees:
 * - Zero open PG18 transactions during external HTTP calls to CloudKassir / Komtet / ModulKassa / LifePay
 * - Secrets loaded strictly from `clinicSecretVaultService` inside `READ ONLY` TX
 * - Clinic tax profile & timezone loaded from `clinicTaxProfiles` / `clinics` / `organizations`
 * - `fiscalReceiptQueue` buffered before HTTP and finalized after HTTP in separate short TXs
 */

import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { and, asc, eq, inArray, isNotNull, or } from "drizzle-orm";
import type { TenantDb } from "../../../db/client.js";
import { clinics, organizations } from "../../../db/schema/auth.js";
import { fiscalReceiptQueue } from "../../../db/schema/billingModules/billingPaymentsAndFiscalSchema.js";
import { clinicSettingsV2 } from "../../../db/schema/settingsV2.js";
import { resolveConfiguredPublicBaseUrl } from "../../../lib/publicOrigin.js";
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
	hasCompleteFiscalTriplet,
	isPlainRecord,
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

export interface CloudKktContextLoadOptions {
	readonly transport?: CloudKktHttpTransportOptions | undefined;
	readonly clinicId?: string | null | undefined;
	readonly workstationId?: string | null | undefined;
	readonly userId?: string | null | undefined;
	readonly webhookUrlForVerify?: string | undefined;
	/** Explicit opt-in for single-tenant dev/test DI only; defaults to fail-closed (false). */
	readonly allowEnvFallback?: boolean | undefined;
}

export interface CloudKktServiceDeps {
	readonly adapterFactory?: (
		config: CloudKktProviderSpecificConfig,
		transportOverride?: CloudKktHttpTransportOptions,
	) => ICloudKktProviderAdapter;
	readonly transport?: CloudKktHttpTransportOptions | undefined;
	readonly clinicId?: string | null | undefined;
	readonly workstationId?: string | null | undefined;
	readonly userId?: string | null | undefined;
	/** Explicit opt-in for single-tenant dev/test DI only; defaults to fail-closed (false). */
	readonly allowEnvFallback?: boolean | undefined;
}

const CLOUD_KKT_SETTING_KEYS = [
	"hardware.kkt.cloud.provider",
	"hardware.kkt.cloud.cloud_kassir.public_id",
	"hardware.kkt.cloud.cloud_kassir.base_url",
	"hardware.kkt.cloud.komtet.shop_id",
	"hardware.kkt.cloud.komtet.queue_id",
	"hardware.kkt.cloud.komtet.base_url",
	"hardware.kkt.cloud.komtet.webhook_url",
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
	scope: {
		readonly clinicId?: string | null | undefined;
		readonly workstationId?: string | null | undefined;
		readonly userId?: string | null | undefined;
	} = {},
): Promise<string | undefined> {
	try {
		const resolved = await resolveOperationalVaultSecret(organizationId, secretKey, {
			tx,
			...(scope.clinicId ? { branchId: scope.clinicId } : {}),
			...(scope.workstationId ? { workstationId: scope.workstationId } : {}),
			...(scope.userId ? { userId: scope.userId } : {}),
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
	options: CloudKktContextLoadOptions = {},
): Promise<ResolvedClinicCloudKktContext> {
	const clinicId = options.clinicId?.trim() || null;
	const workstationId = options.workstationId?.trim() || null;
	const userId = options.userId?.trim() || null;
	const allowEnvFallback = options.allowEnvFallback === true;
	const readEnv = (key: string): string | undefined => {
		if (!allowEnvFallback) return undefined;
		const value = process.env[key]?.trim();
		return value && value.length > 0 ? value : undefined;
	};
	const vaultScope = { clinicId, workstationId, userId };

	const orgRows = await tx
		.select({
			inn: organizations.inn,
			email: organizations.email,
			website: organizations.website,
			legalAddress: organizations.legalAddress,
			countryCode: organizations.countryCode,
		})
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);
	const orgCountry = (orgRows[0]?.countryCode ?? "RU").trim().toUpperCase();
	if (orgCountry !== "RU") {
		throw new CloudKktGatewayError(
			providerCode,
			"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
			`Российские облачные кассы доступны только для юрисдикции RU (текущая: ${orgCountry}).`,
			400,
		);
	}
	const clinicRows = await tx
		.select({
			id: clinics.id,
			timezone: clinics.timezone,
			legalInn: clinics.legalInn,
			address: clinics.address,
		})
		.from(clinics)
		.where(
			clinicId
				? and(eq(clinics.organizationId, organizationId), eq(clinics.id, clinicId))
				: eq(clinics.organizationId, organizationId),
		)
		.orderBy(asc(clinics.id))
		.limit(1);
	const resolvedClinicId = clinicId ?? clinicRows[0]?.id ?? null;
	const scopePredicates = [
		and(
			eq(clinicSettingsV2.scopeType, "org"),
			eq(clinicSettingsV2.scopeId, organizationId),
		),
		...(resolvedClinicId
			? [
					and(
						eq(clinicSettingsV2.scopeType, "branch"),
						eq(clinicSettingsV2.scopeId, resolvedClinicId),
					),
				]
			: []),
		...(workstationId
			? [
					and(
						eq(clinicSettingsV2.scopeType, "workstation"),
						eq(clinicSettingsV2.scopeId, workstationId),
					),
				]
			: []),
		...(userId
			? [
					and(
						eq(clinicSettingsV2.scopeType, "user"),
						eq(clinicSettingsV2.scopeId, userId),
					),
				]
			: []),
	];
	const settingRows = await tx
		.select({
			scopeType: clinicSettingsV2.scopeType,
			scopeId: clinicSettingsV2.scopeId,
			settingKey: clinicSettingsV2.settingKey,
			valueJson: clinicSettingsV2.valueJson,
		})
		.from(clinicSettingsV2)
		.where(
			and(
				eq(clinicSettingsV2.organizationId, organizationId),
				inArray(clinicSettingsV2.settingKey, [...CLOUD_KKT_SETTING_KEYS]),
				or(...scopePredicates),
			),
		);
	const taxProfile = await resolveClinicTaxProfile(tx, organizationId, resolvedClinicId);

	const expectedScopeIds: Readonly<
		Record<"org" | "branch" | "workstation" | "user", string | null>
	> = {
		org: organizationId,
		branch: resolvedClinicId,
		workstation: workstationId,
		user: userId,
	};
	const settingsMap = new Map<string, unknown>();
	for (const scope of ["org", "branch", "workstation", "user"] as const) {
		const targetScopeId = expectedScopeIds[scope];
		if (!targetScopeId) continue;
		for (const row of settingRows) {
			if (row.scopeType === scope && row.scopeId === targetScopeId) {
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
	const clinicTimeZone = clinicRows[0]?.timezone?.trim() || DEFAULT_CLINIC_TIMEZONE;
	const defaultTaxSystem = normalizeTaxSystem(taxProfile.taxSystem);

	if (providerCode === "cloud_kassir") {
		const publicId =
			readSettingStr(settingsMap, "hardware.kkt.cloud.cloud_kassir.public_id") ??
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.cloud_kassir.public_id", vaultScope)) ??
			readEnv("CLOUDKASSIR_PUBLIC_ID") ??
			"";
		const apiSecret =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.cloud_kassir.api_secret", vaultScope)) ??
			readEnv("CLOUDKASSIR_API_SECRET") ??
			"";
		const baseUrl =
			readSettingStr(settingsMap, "hardware.kkt.cloud.cloud_kassir.base_url") ??
			readEnv("CLOUDKASSIR_BASE_URL");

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
				organizationId,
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
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.komtet.shop_id", vaultScope)) ??
			readEnv("KOMTET_SHOP_ID") ??
			"";
		const secretKey =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.komtet.secret_key", vaultScope)) ??
			readEnv("KOMTET_SECRET_KEY") ??
			"";
		const queueId =
			readSettingStr(settingsMap, "hardware.kkt.cloud.komtet.queue_id") ??
			readEnv("KOMTET_QUEUE_ID") ??
			"";
		const baseUrl =
			readSettingStr(settingsMap, "hardware.kkt.cloud.komtet.base_url") ??
			readEnv("KOMTET_BASE_URL");
		const publicBaseUrl = resolveConfiguredPublicBaseUrl({
			allowLocalhostFallback: false,
		});
		const webhookUrlForVerify =
			options.webhookUrlForVerify?.trim() ||
			readSettingStr(settingsMap, "hardware.kkt.cloud.komtet.webhook_url") ||
			readEnv("KOMTET_WEBHOOK_URL") ||
			(publicBaseUrl
				? `${publicBaseUrl}/api/fiscal/cloud/webhooks/komtet_kassa?organizationId=${encodeURIComponent(organizationId)}`
				: undefined);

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
				organizationId,
				shopId,
				secretKey,
				queueId,
				...(baseUrl ? { baseUrl } : {}),
				...(webhookUrlForVerify ? { webhookUrlForVerify } : {}),
				...(options.transport ? { transport: options.transport } : {}),
			},
		};
	}

	if (providerCode === "modul_kassa") {
		const username =
			readSettingStr(settingsMap, "hardware.kkt.cloud.modul.username") ??
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.modul.username", vaultScope)) ??
			readEnv("MODULKASSA_USERNAME") ??
			"";
		const password =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.modul.password", vaultScope)) ??
			readEnv("MODULKASSA_PASSWORD") ??
			"";
		const retailPointId =
			readSettingStr(settingsMap, "hardware.kkt.cloud.modul.retail_point_id") ??
			readEnv("MODULKASSA_RETAIL_POINT_ID");
		const webhookSecret = await readOptionalVaultSecret(
			tx,
			organizationId,
			providerCode,
			"kkt.modul.webhook_secret",
			vaultScope,
		);
		const baseUrl =
			readSettingStr(settingsMap, "hardware.kkt.cloud.modul.base_url") ??
			readEnv("MODULKASSA_BASE_URL");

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
				organizationId,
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
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.ofd_ru_ferma.login", vaultScope)) ??
			readEnv("OFD_RU_FERMA_LOGIN") ??
			"";
		const password =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.ofd_ru_ferma.password", vaultScope)) ??
			readEnv("OFD_RU_FERMA_PASSWORD") ??
			"";
		const baseUrl =
			readSettingStr(settingsMap, "hardware.kkt.cloud.ofd_ru_ferma.base_url") ??
			readEnv("OFD_RU_FERMA_BASE_URL");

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
				organizationId,
				login,
				password,
				...(baseUrl ? { baseUrl } : {}),
				...(options.transport ? { transport: options.transport } : {}),
			},
		};
	}

	if (providerCode === "orange_data") {
		const clientCertPem =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.orange_data.client_cert_pem", vaultScope)) ??
			readEnv("ORANGE_DATA_CLIENT_CERT_PEM") ??
			"";
		const clientKeyPem =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.orange_data.client_key_pem", vaultScope)) ??
			readEnv("ORANGE_DATA_CLIENT_KEY_PEM") ??
			"";
		const clientKeyPassphrase =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.orange_data.client_key_passphrase", vaultScope)) ??
			readEnv("ORANGE_DATA_CLIENT_KEY_PASSPHRASE");
		const signaturePrivateKeyPem =
			(await readOptionalVaultSecret(
				tx,
				organizationId,
				providerCode,
				"kkt.orange_data.signature_private_key_pem",
				vaultScope,
			)) ??
			readEnv("ORANGE_DATA_SIGNATURE_PRIVATE_KEY_PEM") ??
			"";
		const signatureKeyPassphrase =
			(await readOptionalVaultSecret(
				tx,
				organizationId,
				providerCode,
				"kkt.orange_data.signature_key_passphrase",
				vaultScope,
			)) ??
			readEnv("ORANGE_DATA_SIGNATURE_KEY_PASSPHRASE");
		const caCertPem =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.orange_data.ca_cert_pem", vaultScope)) ??
			readEnv("ORANGE_DATA_CA_CERT_PEM");
		const group =
			readSettingStr(settingsMap, "hardware.kkt.cloud.orange_data.group") ??
			readEnv("ORANGE_DATA_GROUP");
		const baseUrl =
			readSettingStr(settingsMap, "hardware.kkt.cloud.orange_data.base_url") ??
			readEnv("ORANGE_DATA_BASE_URL");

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
				organizationId,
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
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.evotor.cloud_token", vaultScope)) ??
			readEnv("EVOTOR_CLOUD_TOKEN");
		const storeUuid =
			readSettingStr(settingsMap, "hardware.kkt.cloud.evotor.store_uuid") ??
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.evotor.store_uuid", vaultScope)) ??
			readEnv("EVOTOR_STORE_UUID");
		const mobCashierToken =
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.evotor.mobcashier_token", vaultScope)) ??
			readEnv("EVOTOR_MOBCASHIER_TOKEN");
		const androidId =
			readSettingStr(settingsMap, "hardware.kkt.cloud.evotor.android_id") ??
			(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.evotor.android_id", vaultScope)) ??
			readEnv("EVOTOR_ANDROID_ID");
		const cloudBaseUrl =
			readSettingStr(settingsMap, "hardware.kkt.cloud.evotor.cloud_base_url") ??
			readEnv("EVOTOR_CLOUD_BASE_URL");
		const mobCashierBaseUrl =
			readSettingStr(settingsMap, "hardware.kkt.cloud.evotor.mobcashier_base_url") ??
			readEnv("EVOTOR_MOBCASHIER_BASE_URL");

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
				organizationId,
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
		(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.lifepay.api_key", vaultScope)) ??
		readEnv("LIFEPAY_API_KEY") ??
		"";
	const login =
		readSettingStr(settingsMap, "hardware.kkt.cloud.lifepay.login") ??
		(await readOptionalVaultSecret(tx, organizationId, providerCode, "kkt.lifepay.login", vaultScope)) ??
		readEnv("LIFEPAY_LOGIN") ??
		"";
	const webhookSecret = await readOptionalVaultSecret(
		tx,
		organizationId,
		providerCode,
		"kkt.lifepay.webhook_secret",
		vaultScope,
	);
	const baseUrl =
		readSettingStr(settingsMap, "hardware.kkt.cloud.lifepay.base_url") ??
		readEnv("LIFEPAY_BASE_URL");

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
			organizationId,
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
			clinicId: deps.clinicId,
			workstationId: deps.workstationId,
			userId: deps.userId,
			allowEnvFallback: deps.allowEnvFallback,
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
		const [inserted] = await tx
			.insert(fiscalReceiptQueue)
			.values({
				organizationId: params.organizationId,
				paymentId: params.paymentId ?? null,
				visitId: params.visitId ?? null,
				workstationId: deps.workstationId ?? null,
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
			.onConflictDoNothing({
				target: [
					fiscalReceiptQueue.organizationId,
					fiscalReceiptQueue.externalRequestId,
				],
				where: isNotNull(fiscalReceiptQueue.externalRequestId),
			})
			.returning();

		if (inserted) {
			return { deduplicated: false as const, queueRow: inserted };
		}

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

		if (!existing) {
			throw new Error("Не удалось создать или прочитать запись в очереди фискализации.");
		}
		return { deduplicated: true as const, queueRow: existing };
	});

	if (preflight.deduplicated) {
		const row = preflight.queueRow;
		const payloadRec = isPlainRecord(row.payloadJson) ? row.payloadJson : {};
		const readPayloadStr = (key: string): string | undefined => {
			const v = payloadRec[key];
			return typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined;
		};
		const totalNetKop =
			fullInput.tenders.cashKopecks +
			fullInput.tenders.cardKopecks +
			fullInput.tenders.sbpKopecks +
			fullInput.tenders.advanceKopecks +
			fullInput.tenders.creditKopecks;
		const isPrinted = row.status === "printed";
		const isFailed = row.status === "failed" || row.status === "dead_letter";
		const providerReceiptId = readPayloadStr("providerReceiptId");
		const fnSerial = readPayloadStr("fnSerial");
		const fiscalDocumentNumber = readPayloadStr("fiscalDocumentNumber");
		const fiscalSign = readPayloadStr("fiscalSign");
		const persistedTotalStr = readPayloadStr("totalNetKopecks");
		const persistedArt149Str = readPayloadStr("withoutVatArt149Kopecks");
		const restoredVatTotals: CloudKktDispatchResult["vatTotals"] = [];
		const rawVatTotals = payloadRec.vatTotals;
		if (Array.isArray(rawVatTotals)) {
			for (const entry of rawVatTotals) {
				if (!isPlainRecord(entry)) continue;
				const vatRate = entry.vatRate;
				const tag1199 = entry.tag1199_vatRateCode;
				const baseStr = entry.tag1119_taxableBaseKopecks;
				const vatStr = entry.tag1120_vatAmountKopecks;
				if (
					typeof vatRate === "string" &&
					typeof tag1199 === "number" &&
					typeof baseStr === "string" &&
					/^\d+$/.test(baseStr) &&
					typeof vatStr === "string" &&
					/^\d+$/.test(vatStr)
				) {
					restoredVatTotals.push({
						vatRate: vatRate as CloudKktDispatchResult["vatTotals"][number]["vatRate"],
						tag1199_vatRateCode: tag1199,
						tag1119_taxableBaseKopecks: BigInt(baseStr),
						tag1120_vatAmountKopecks: BigInt(vatStr),
					});
				}
			}
		}
		return {
			queueId: row.id,
			deduplicated: true,
			dispatch: {
				providerCode: params.providerCode,
				success: isPrinted,
				status: isPrinted ? "printed" : isFailed ? "failed" : "pending",
				externalRequestId: fullInput.externalRequestId,
				...(providerReceiptId ? { providerReceiptId } : {}),
				...(fnSerial ? { fnSerial } : {}),
				...(fiscalDocumentNumber ? { fiscalDocumentNumber } : {}),
				...(fiscalSign ? { fiscalSign } : {}),
				receiptIssuedAt: (row.printedAt ?? row.createdAt).toISOString(),
				totalNetKopecks:
					persistedTotalStr && /^\d+$/.test(persistedTotalStr)
						? BigInt(persistedTotalStr)
						: totalNetKop,
				vatTotals: restoredVatTotals,
				withoutVatArt149Kopecks:
					persistedArt149Str && /^\d+$/.test(persistedArt149Str)
						? BigInt(persistedArt149Str)
						: 0n,
				...(row.lastError ? { errorMessage: row.lastError } : {}),
				...(!isPrinted && !isFailed
					? {
							errorCode: "CLOUD_KKT_DEDUP_PENDING",
							errorMessage:
								row.lastError ??
								"Чек с этим идентификатором уже находится в очереди фискализации.",
						}
					: {}),
			},
		};
	}

	const prevPayload = isPlainRecord(preflight.queueRow.payloadJson)
		? preflight.queueRow.payloadJson
		: {};
	const factory = deps.adapterFactory ?? createCloudKktAdapter;
	let dispatchResult: CloudKktDispatchResult;
	try {
		const adapter = factory(context.providerConfig, deps.transport);
		dispatchResult = await adapter.createReceipt(fullInput);
	} catch (err: unknown) {
		const errMsg = err instanceof Error ? err.message : String(err);
		const errCode =
			err instanceof CloudKktGatewayError ? err.code : "CLOUD_KKT_DISPATCH_EXCEPTION";
		const now = new Date();
		await txRunner.runWriteTx(async (tx) => {
			await tx
				.update(fiscalReceiptQueue)
				.set({
					status: "hardware_offline",
					lastError: errMsg,
					retryCount: 1,
					payloadJson: {
						...prevPayload,
						externalRequestId: fullInput.externalRequestId,
						providerCode: params.providerCode,
						errorCode: errCode,
						errorMessage: errMsg,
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
		throw err;
	}

	await txRunner.runWriteTx(async (tx) => {
		const now = new Date();
		const hasTriplet = hasCompleteFiscalTriplet(dispatchResult);
		const nextQueueStatus =
			dispatchResult.status === "printed" && hasTriplet
				? "printed"
				: dispatchResult.status === "pending"
					? "pending_print"
					: "hardware_offline";
		const serializedVatTotals = dispatchResult.vatTotals.map((vt) => ({
			vatRate: vt.vatRate,
			tag1199_vatRateCode: vt.tag1199_vatRateCode,
			tag1119_taxableBaseKopecks: vt.tag1119_taxableBaseKopecks.toString(10),
			tag1120_vatAmountKopecks: vt.tag1120_vatAmountKopecks.toString(10),
		}));

		await tx
			.update(fiscalReceiptQueue)
			.set({
				status: nextQueueStatus,
				lastError: dispatchResult.success ? null : dispatchResult.errorMessage ?? null,
				retryCount: dispatchResult.success ? 0 : 1,
				printedAt: nextQueueStatus === "printed" ? now : null,
				payloadJson: {
					...prevPayload,
					externalRequestId: fullInput.externalRequestId,
					providerCode: params.providerCode,
					providerReceiptId: dispatchResult.providerReceiptId ?? null,
					fnSerial: dispatchResult.fnSerial ?? null,
					fiscalDocumentNumber: dispatchResult.fiscalDocumentNumber ?? null,
					fiscalSign: dispatchResult.fiscalSign ?? null,
					totalNetKopecks: dispatchResult.totalNetKopecks.toString(10),
					withoutVatArt149Kopecks:
						dispatchResult.withoutVatArt149Kopecks.toString(10),
					vatTotals: serializedVatTotals,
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
