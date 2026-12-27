/**
 * integrationSetupMatrix.ts — SSOT-матрица готовности интеграций, провайдеров и
 * защитных классификаторов ключей для ИИ-конфигуратора DENTE CRM.
 *
 * Все `requiredSettingKeys`, `requiredSecretKeys` и `allowedEgressHosts` сверены с живыми
 * фабриками и адаптерами:
 * - `apps/api/src/services/kkt/providers/cloudKktFactory.ts`
 * - `apps/api/src/services/acquiring/acquiringAdapterFactory.ts`
 * - `apps/api/src/services/telephony/providers/rfVpbxFactory.ts`
 * - `apps/api/src/services/communications/bridges/messengerBridgeFactory.ts`
 * - `apps/api/src/services/communications/channelRouter.ts`
 * - `apps/api/src/routes/integrations/aggregators/aggregatorConfigService.ts`
 * - `apps/api/src/routes/integrations/prodoctorov/medflexIntegrationService.ts`
 * - `electron/src/posTerminalBridge.cjs`, `electron/src/arcus2TerminalBridge.cjs`
 *
 * Секреты никогда не хранятся и не возвращаются здесь в открытом виде — только метаданные
 * для `request_secret_input` и проверки факта настройки в сейфе секретов.
 */

import { SETTINGS_REGISTRY, type SettingDefinition } from "@dental/shared";
import type { SecretProviderGroup } from "../../services/settings/clinicSecretVaultService.js";
import { maskKeysInText } from "../router/keyPoolManager.js";

export const SETTINGS_SETUP_TARGET_AREAS = [
	"booking_policy",
	"reminders_cadence",
	"acquiring",
	"cloud_kkt",
	"local_pos",
	"telephony_vpbx",
	"aggregator",
	"messenger_bot",
	"secret_vault",
	"unsupported_closed_spec",
	"general_settings",
] as const;

export type SettingsSetupTargetArea = (typeof SETTINGS_SETUP_TARGET_AREAS)[number];

export const INTEGRATION_SPEC_STATUSES = [
	"verified_ready",
	"verified_limited",
	"rta_polling_required",
	"closed_partner_spec",
	"unsupported_local_protocol",
] as const;

export type IntegrationSpecStatus = (typeof INTEGRATION_SPEC_STATUSES)[number];

export type IntegrationStorageKind =
	| "settings_and_vault"
	| "aggregator_json_and_vault"
	| "medflex_table"
	| "local_desktop_bridge"
	| "unsupported";

export interface IntegrationSecretRequirement {
	readonly secretKey: string;
	readonly labelRu: string;
	readonly required: boolean;
}

export interface IntegrationProviderSpec {
	readonly providerSlug: string;
	readonly displayNameRu: string;
	readonly area: Exclude<
		SettingsSetupTargetArea,
		"booking_policy" | "reminders_cadence" | "secret_vault" | "unsupported_closed_spec" | "general_settings"
	>;
	readonly specStatus: IntegrationSpecStatus;
	readonly storageKind: IntegrationStorageKind;
	readonly aggregatorChannel?: string | undefined;
	readonly requiredSettingKeys: readonly string[];
	readonly optionalSettingKeys: readonly string[];
	readonly requiredSecretKeys: readonly IntegrationSecretRequirement[];
	readonly providerGroup: SecretProviderGroup;
	readonly allowedEgressHosts: readonly string[];
	readonly plainRuNote: string;
}

const SETTINGS_BY_KEY: ReadonlyMap<string, SettingDefinition> = new Map(
	SETTINGS_REGISTRY.map((def) => [def.key, def]),
);

export const INTEGRATION_SETUP_MATRIX: readonly IntegrationProviderSpec[] = Object.freeze([
	// ---- Облачные ККТ (cloudKktFactory.ts) ----
	{
		providerSlug: "cloud_kassir",
		displayNameRu: "CloudKassir",
		area: "cloud_kkt",
		specStatus: "verified_ready",
		storageKind: "settings_and_vault",
		requiredSettingKeys: [
			"hardware.kkt.cloud.provider",
			"hardware.kkt.cloud.cloud_kassir.public_id",
		],
		optionalSettingKeys: ["hardware.kkt.cloud.cloud_kassir.base_url"],
		requiredSecretKeys: [
			{
				secretKey: "kkt.cloud_kassir.api_secret",
				labelRu: "Ключ доступа CloudKassir",
				required: true,
			},
			{
				secretKey: "kkt.cloud_kassir.public_id",
				labelRu: "Идентификатор CloudKassir (если хранится в сейфе)",
				required: false,
			},
		],
		providerGroup: "acquiring",
		allowedEgressHosts: ["api.cloudpayments.ru"],
		plainRuNote: "Облачная печать чеков по сети с автоматической отправкой статуса и поддержкой возвратов.",
	},
	{
		providerSlug: "komtet_kassa",
		displayNameRu: "Комтет Касса",
		area: "cloud_kkt",
		specStatus: "verified_ready",
		storageKind: "settings_and_vault",
		requiredSettingKeys: [
			"hardware.kkt.cloud.provider",
			"hardware.kkt.cloud.komtet.shop_id",
			"hardware.kkt.cloud.komtet.queue_id",
		],
		optionalSettingKeys: ["hardware.kkt.cloud.komtet.base_url"],
		requiredSecretKeys: [
			{
				secretKey: "kkt.komtet.secret_key",
				labelRu: "Секретный ключ Комтет Кассы",
				required: true,
			},
			{
				secretKey: "kkt.komtet.shop_id",
				labelRu: "Идентификатор магазина Комтет (если хранится в сейфе)",
				required: false,
			},
		],
		providerGroup: "acquiring",
		allowedEgressHosts: ["kassa.komtet.ru"],
		plainRuNote: "Отправляет чеки в очередь облачной кассы Комтет и отслеживает фискализацию по номеру задания.",
	},
	{
		providerSlug: "modul_kassa",
		displayNameRu: "МодульКасса",
		area: "cloud_kkt",
		specStatus: "verified_ready",
		storageKind: "settings_and_vault",
		requiredSettingKeys: [
			"hardware.kkt.cloud.provider",
			"hardware.kkt.cloud.modul.username",
		],
		optionalSettingKeys: [
			"hardware.kkt.cloud.modul.retail_point_id",
			"hardware.kkt.cloud.modul.base_url",
		],
		requiredSecretKeys: [
			{
				secretKey: "kkt.modul.password",
				labelRu: "Пароль МодульКассы",
				required: true,
			},
			{
				secretKey: "kkt.modul.webhook_secret",
				labelRu: "Секрет обратных уведомлений МодульКассы",
				required: false,
			},
		],
		providerGroup: "acquiring",
		allowedEgressHosts: ["service.modulpos.ru"],
		plainRuNote: "Передаёт чеки и возвраты в МодульКассу по защищённому соединению.",
	},
	{
		providerSlug: "life_pay",
		displayNameRu: "LifePay",
		area: "cloud_kkt",
		specStatus: "verified_ready",
		storageKind: "settings_and_vault",
		requiredSettingKeys: [
			"hardware.kkt.cloud.provider",
			"hardware.kkt.cloud.lifepay.login",
		],
		optionalSettingKeys: ["hardware.kkt.cloud.lifepay.base_url"],
		requiredSecretKeys: [
			{
				secretKey: "kkt.lifepay.api_key",
				labelRu: "Ключ доступа LifePay",
				required: true,
			},
			{
				secretKey: "kkt.lifepay.webhook_secret",
				labelRu: "Секрет уведомлений LifePay",
				required: false,
			},
		],
		providerGroup: "acquiring",
		allowedEgressHosts: ["sapi.life-pay.ru"],
		plainRuNote: "Формирует облачные чеки через шлюз LifePay для онлайн- и смешанных оплат.",
	},
	{
		providerSlug: "ofd_ru_ferma",
		displayNameRu: "OFD.ru Ferma",
		area: "cloud_kkt",
		specStatus: "verified_ready",
		storageKind: "settings_and_vault",
		requiredSettingKeys: [
			"hardware.kkt.cloud.provider",
			"hardware.kkt.cloud.ofd_ru_ferma.login",
		],
		optionalSettingKeys: ["hardware.kkt.cloud.ofd_ru_ferma.base_url"],
		requiredSecretKeys: [
			{
				secretKey: "kkt.ofd_ru_ferma.password",
				labelRu: "Пароль интеграции OFD.ru Ferma",
				required: true,
			},
			{
				secretKey: "kkt.ofd_ru_ferma.login",
				labelRu: "Логин OFD.ru Ferma (если хранится в сейфе)",
				required: false,
			},
		],
		providerGroup: "acquiring",
		allowedEgressHosts: ["ferma.ofd.ru"],
		plainRuNote: "Выбивает чеки через OFD.ru Ferma с проверкой дубликатов и поддержкой ставок НДС 2026 года.",
	},
	{
		providerSlug: "orange_data",
		displayNameRu: "OrangeData",
		area: "cloud_kkt",
		specStatus: "verified_ready",
		storageKind: "settings_and_vault",
		requiredSettingKeys: ["hardware.kkt.cloud.provider"],
		optionalSettingKeys: [
			"hardware.kkt.cloud.orange_data.group",
			"hardware.kkt.cloud.orange_data.base_url",
		],
		requiredSecretKeys: [
			{
				secretKey: "kkt.orange_data.client_cert_pem",
				labelRu: "Клиентский сертификат OrangeData (PEM)",
				required: true,
			},
			{
				secretKey: "kkt.orange_data.client_key_pem",
				labelRu: "Закрытый ключ сертификата OrangeData (PEM)",
				required: true,
			},
			{
				secretKey: "kkt.orange_data.signature_private_key_pem",
				labelRu: "Приватный ключ подписи документов OrangeData (PEM)",
				required: true,
			},
			{
				secretKey: "kkt.orange_data.client_key_passphrase",
				labelRu: "Пароль закрытого ключа клиента OrangeData",
				required: false,
			},
			{
				secretKey: "kkt.orange_data.signature_key_passphrase",
				labelRu: "Пароль ключа подписи OrangeData",
				required: false,
			},
			{
				secretKey: "kkt.orange_data.ca_cert_pem",
				labelRu: "Корневой сертификат OrangeData (PEM)",
				required: false,
			},
		],
		providerGroup: "acquiring",
		allowedEgressHosts: ["api.orangedata.ru", "apip.orangedata.ru"],
		plainRuNote: "Обмен по взаимному сертификату и подписи RSA; загружайте сертификаты и ключи только через сейф секретов.",
	},
	{
		providerSlug: "evotor_cloud",
		displayNameRu: "Эвотор (облако)",
		area: "cloud_kkt",
		specStatus: "verified_limited",
		storageKind: "settings_and_vault",
		requiredSettingKeys: ["hardware.kkt.cloud.evotor.mode"],
		optionalSettingKeys: [
			"hardware.kkt.cloud.evotor.store_uuid",
			"hardware.kkt.cloud.evotor.android_id",
			"hardware.kkt.cloud.evotor.cloud_base_url",
			"hardware.kkt.cloud.evotor.mobcashier_base_url",
		],
		requiredSecretKeys: [
			{
				secretKey: "kkt.evotor.cloud_token",
				labelRu: "Токен облака Эвотор (чтение документов)",
				required: false,
			},
			{
				secretKey: "kkt.evotor.mobcashier_token",
				labelRu: "Токен «Мобильного кассира» Эвотор (предзаказы)",
				required: false,
			},
		],
		providerGroup: "acquiring",
		allowedEgressHosts: ["api.evotor.ru", "mobcashier.evotor.ru"],
		plainRuNote: "Облако Эвотор не печатает чеки напрямую: доступно только чтение истории документов или отправка предзаказа в «Мобильный кассир».",
	},

	// ---- Интернет-эквайринг (acquiringAdapterFactory.ts) ----
	{
		providerSlug: "tbank",
		displayNameRu: "Т-Банк (эквайринг)",
		area: "acquiring",
		specStatus: "verified_ready",
		storageKind: "settings_and_vault",
		requiredSettingKeys: [
			"finance.acquiring.fiscalization_owner",
			"finance.acquiring.tbank.terminal_key",
		],
		optionalSettingKeys: ["finance.acquiring.tbank.base_url"],
		requiredSecretKeys: [
			{
				secretKey: "acquiring.tbank.password",
				labelRu: "Пароль терминала Т-Банк",
				required: true,
			},
		],
		providerGroup: "acquiring",
		allowedEgressHosts: ["securepay.tinkoff.ru"],
		plainRuNote: "Создаёт ссылки оплаты и QR, проверяет статус и проводит возвраты через Т-Банк.",
	},
	{
		providerSlug: "yookassa",
		displayNameRu: "ЮKassa",
		area: "acquiring",
		specStatus: "verified_ready",
		storageKind: "settings_and_vault",
		requiredSettingKeys: [
			"finance.acquiring.fiscalization_owner",
			"finance.acquiring.yookassa.shop_id",
		],
		optionalSettingKeys: ["finance.acquiring.yookassa.base_url"],
		requiredSecretKeys: [
			{
				secretKey: "acquiring.yookassa.secret_key",
				labelRu: "Секретный ключ ЮKassa",
				required: true,
			},
			{
				secretKey: "acquiring.yookassa.webhook_secret",
				labelRu: "Секрет подписи уведомлений ЮKassa",
				required: false,
			},
		],
		providerGroup: "acquiring",
		allowedEgressHosts: ["api.yookassa.ru"],
		plainRuNote: "Принимает онлайн-платежи картой и по СБП с передачей чеков при необходимости.",
	},
	{
		providerSlug: "sberbank",
		displayNameRu: "Сбербанк (онлайн-эквайринг)",
		area: "acquiring",
		specStatus: "verified_ready",
		storageKind: "settings_and_vault",
		requiredSettingKeys: ["finance.acquiring.fiscalization_owner"],
		optionalSettingKeys: [
			"finance.acquiring.sberbank.username",
			"finance.acquiring.sberbank.gateway_mode",
			"finance.acquiring.sberbank.is_test_mode",
			"finance.acquiring.sberbank.base_url",
		],
		requiredSecretKeys: [
			{
				secretKey: "acquiring.sberbank.webhook_secret",
				labelRu: "Секрет проверки уведомлений Сбербанка",
				required: true,
			},
			{
				secretKey: "acquiring.sberbank.token",
				labelRu: "Токен терминала Сбербанка (альтернатива логину и паролю)",
				required: false,
			},
			{
				secretKey: "acquiring.sberbank.password",
				labelRu: "Пароль шлюза Сбербанка",
				required: false,
			},
			{
				secretKey: "acquiring.sberbank.user",
				labelRu: "Логин терминала Сбербанка (переходное хранение в сейфе)",
				required: false,
			},
			{
				secretKey: "acquiring.sberbank.bearer_token",
				labelRu: "OAuth-токен шлюза Сбербанка",
				required: false,
			},
			{
				secretKey: "acquiring.sberbank.ibm_client_id",
				labelRu: "Идентификатор клиента шлюза Сбербанка",
				required: false,
			},
		],
		providerGroup: "acquiring",
		allowedEgressHosts: [
			"ecommerce.sberbank.ru",
			"ecomtest.sberbank.ru",
			"securepayments.sberbank.ru",
		],
		plainRuNote: "Переход на новый шлюз Сбербанка: часть маршрутов оплаты и портала ещё использует прежний клиент с ключами acquiring.sberbank.{user,password,token,is_test_mode}, а новый адаптер добавляет проверку подписи уведомлений и QR СБП.",
	},
	{
		providerSlug: "alfa",
		displayNameRu: "Альфа-Банк",
		area: "acquiring",
		specStatus: "verified_ready",
		storageKind: "settings_and_vault",
		requiredSettingKeys: ["finance.acquiring.fiscalization_owner"],
		optionalSettingKeys: [
			"finance.acquiring.alfa.username",
			"finance.acquiring.alfa.base_url",
		],
		requiredSecretKeys: [
			{
				secretKey: "acquiring.alfa.webhook_secret",
				labelRu: "Секрет уведомлений Альфа-Банка",
				required: true,
			},
			{
				secretKey: "acquiring.alfa.token",
				labelRu: "Токен шлюза Альфа-Банка",
				required: false,
			},
			{
				secretKey: "acquiring.alfa.password",
				labelRu: "Пароль шлюза Альфа-Банка",
				required: false,
			},
		],
		providerGroup: "acquiring",
		allowedEgressHosts: ["pay.alfabank.ru"],
		plainRuNote: "Принимает онлайн-оплату и возвраты через платёжный шлюз Альфа-Банка.",
	},
	{
		providerSlug: "tochka",
		displayNameRu: "Точка Банк",
		area: "acquiring",
		specStatus: "verified_ready",
		storageKind: "settings_and_vault",
		requiredSettingKeys: [
			"finance.acquiring.fiscalization_owner",
			"finance.acquiring.tochka.customer_code",
		],
		optionalSettingKeys: [
			"finance.acquiring.tochka.merchant_id",
			"finance.acquiring.tochka.account_id",
			"finance.acquiring.tochka.base_url",
		],
		requiredSecretKeys: [
			{
				secretKey: "acquiring.tochka.bearer_token",
				labelRu: "Токен доступа Точка Банка",
				required: true,
			},
			{
				secretKey: "acquiring.tochka.webhook_secret",
				labelRu: "Секрет уведомлений Точка Банка",
				required: false,
			},
			{
				secretKey: "acquiring.tochka.webhook_public_key",
				labelRu: "Публичный ключ проверки подписи Точка Банка",
				required: false,
			},
		],
		providerGroup: "acquiring",
		allowedEgressHosts: ["enter.tochka.com"],
		plainRuNote: "Оплата картами, СБП QR и возвраты через открытый шлюз Точка Банка.",
	},
	{
		providerSlug: "stripe",
		displayNameRu: "Stripe",
		area: "acquiring",
		specStatus: "verified_ready",
		storageKind: "settings_and_vault",
		requiredSettingKeys: ["finance.acquiring.fiscalization_owner"],
		optionalSettingKeys: [
			"finance.acquiring.stripe.mode",
			"finance.acquiring.stripe.base_url",
		],
		requiredSecretKeys: [
			{
				secretKey: "acquiring.stripe.secret_key",
				labelRu: "Секретный ключ Stripe",
				required: true,
			},
			{
				secretKey: "acquiring.stripe.webhook_secret",
				labelRu: "Секрет подписи вебхуков Stripe",
				required: true,
			},
		],
		providerGroup: "acquiring",
		allowedEgressHosts: ["api.stripe.com"],
		plainRuNote: "Международный приём платежей для зарубежных филиалов клиники.",
	},
	{
		providerSlug: "kaspi",
		displayNameRu: "Kaspi Pay",
		area: "acquiring",
		specStatus: "closed_partner_spec",
		storageKind: "settings_and_vault",
		requiredSettingKeys: ["finance.acquiring.kaspi.merchant_id"],
		optionalSettingKeys: ["finance.acquiring.kaspi.base_url"],
		requiredSecretKeys: [
			{
				secretKey: "acquiring.kaspi.api_key",
				labelRu: "Партнёрский ключ Kaspi Pay",
				required: true,
			},
			{
				secretKey: "acquiring.kaspi.webhook_secret",
				labelRu: "Партнёрский секрет уведомлений Kaspi Pay",
				required: true,
			},
		],
		providerGroup: "acquiring",
		allowedEgressHosts: [],
		plainRuNote: "Закрытая партнёрская спецификация Kaspi Pay: до запуска в работе нужно сверить контракт с официальным документом партнёра.",
	},
	{
		providerSlug: "payme",
		displayNameRu: "Payme",
		area: "acquiring",
		specStatus: "verified_ready",
		storageKind: "settings_and_vault",
		requiredSettingKeys: ["finance.acquiring.payme.merchant_id"],
		optionalSettingKeys: [
			"finance.acquiring.payme.default_package_code",
			"finance.acquiring.payme.base_url",
		],
		requiredSecretKeys: [
			{
				secretKey: "acquiring.payme.secret_key",
				labelRu: "Секретный ключ Payme",
				required: true,
			},
		],
		providerGroup: "acquiring",
		allowedEgressHosts: ["checkout.paycom.uz"],
		plainRuNote: "Приём платежей в Узбекистане с проверкой 17-значного кода услуги.",
	},
	{
		providerSlug: "click",
		displayNameRu: "Click",
		area: "acquiring",
		specStatus: "verified_ready",
		storageKind: "settings_and_vault",
		requiredSettingKeys: [
			"finance.acquiring.click.service_id",
			"finance.acquiring.click.merchant_id",
		],
		optionalSettingKeys: [
			"finance.acquiring.click.merchant_user_id",
			"finance.acquiring.click.default_package_code",
			"finance.acquiring.click.base_url",
		],
		requiredSecretKeys: [
			{
				secretKey: "acquiring.click.secret_key",
				labelRu: "Секретный ключ Click",
				required: true,
			},
		],
		providerGroup: "acquiring",
		allowedEgressHosts: ["api.click.uz", "my.click.uz"],
		plainRuNote: "Приём платежей через Click в Узбекистане с проверкой подписи каждого шага.",
	},

	// ---- Локальные банковские POS-терминалы (electron/src/*TerminalBridge.cjs) ----
	{
		providerSlug: "sb_pilot",
		displayNameRu: "Сбербанк POS (sb_pilot)",
		area: "local_pos",
		specStatus: "verified_ready",
		storageKind: "local_desktop_bridge",
		requiredSettingKeys: [],
		optionalSettingKeys: [],
		requiredSecretKeys: [],
		providerGroup: "acquiring",
		allowedEgressHosts: [],
		plainRuNote: "Локальный терминал Сбербанка на стойке через настольное приложение Windows (файл sb_pilot.exe и журнал восстановления).",
	},
	{
		providerSlug: "arcus2",
		displayNameRu: "Ingenico Arcus2",
		area: "local_pos",
		specStatus: "verified_limited",
		storageKind: "local_desktop_bridge",
		requiredSettingKeys: [],
		optionalSettingKeys: [],
		requiredSecretKeys: [],
		providerGroup: "acquiring",
		allowedEgressHosts: [],
		plainRuNote: "Работает через локальный CommandLineTool.exe на Windows; коды операций и кодировка чека зависят от сборки конкретного банка.",
	},
	{
		providerSlug: "inpas",
		displayNameRu: "Inpas DualConnector",
		area: "local_pos",
		specStatus: "closed_partner_spec",
		storageKind: "local_desktop_bridge",
		requiredSettingKeys: [],
		optionalSettingKeys: [],
		requiredSecretKeys: [],
		providerGroup: "acquiring",
		allowedEgressHosts: [],
		plainRuNote: "Закрытая партнёрская спецификация Inpas DualConnector 2.x: до боевого подключения нужна сверка формата обмена с документом банка.",
	},
	{
		providerSlug: "tbank_smartpos",
		displayNameRu: "Т-Банк SmartPOS",
		area: "local_pos",
		specStatus: "unsupported_local_protocol",
		storageKind: "unsupported",
		requiredSettingKeys: [],
		optionalSettingKeys: [],
		requiredSecretKeys: [],
		providerGroup: "acquiring",
		allowedEgressHosts: [],
		plainRuNote: "Публичного локального протокола для Т-Банк SmartPOS нет. Используйте интернет-эквайринг Т-Банк или СБП QR.",
	},

	// ---- Облачные ВАТС (rfVpbxFactory.ts) ----
	{
		providerSlug: "rostelecom",
		displayNameRu: "Ростелеком ВАТС",
		area: "telephony_vpbx",
		specStatus: "verified_ready",
		storageKind: "settings_and_vault",
		requiredSettingKeys: [
			"integrations.telephony.provider",
			"integrations.telephony.rostelecom.client_id",
		],
		optionalSettingKeys: [
			"integrations.telephony.rostelecom.domain",
			"integrations.telephony.rostelecom.base_url",
			"integrations.telephony.rostelecom.default_pin",
		],
		requiredSecretKeys: [
			{
				secretKey: "telephony.rostelecom.client_sign_key",
				labelRu: "Ключ подписи Ростелеком ВАТС",
				required: true,
			},
		],
		providerGroup: "telephony",
		allowedEgressHosts: ["api.cloudpbx.rt.ru"],
		plainRuNote: "Передаёт события звонков и запускает обратный вызов с проверкой подписи запросов.",
	},
	{
		providerSlug: "beeline",
		displayNameRu: "Билайн ОАТС",
		area: "telephony_vpbx",
		specStatus: "verified_ready",
		storageKind: "settings_and_vault",
		requiredSettingKeys: ["integrations.telephony.provider"],
		optionalSettingKeys: [
			"integrations.telephony.beeline.base_url",
			"integrations.telephony.beeline.default_abonent_id",
		],
		requiredSecretKeys: [
			{
				secretKey: "telephony.beeline.api_token",
				labelRu: "Токен доступа Билайн ОАТС",
				required: true,
			},
		],
		providerGroup: "telephony",
		allowedEgressHosts: ["cloudpbx.beeline.ru"],
		plainRuNote: "Принимает карточки звонков, скачивает записи разговоров и совершает вызов из карты пациента.",
	},
	{
		providerSlug: "mts_exolve",
		displayNameRu: "МТС Exolve",
		area: "telephony_vpbx",
		specStatus: "verified_ready",
		storageKind: "settings_and_vault",
		requiredSettingKeys: ["integrations.telephony.provider"],
		optionalSettingKeys: [
			"integrations.telephony.mts_exolve.base_url",
			"integrations.telephony.mts_exolve.default_source",
		],
		requiredSecretKeys: [
			{
				secretKey: "telephony.mts_exolve.api_key",
				labelRu: "Ключ доступа МТС Exolve",
				required: true,
			},
			{
				secretKey: "telephony.mts_exolve.webhook_secret",
				labelRu: "Секрет входящих уведомлений МТС Exolve",
				required: false,
			},
		],
		providerGroup: "telephony",
		allowedEgressHosts: ["api.exolve.ru"],
		plainRuNote: "Поддерживает исходящие звонки и историю вызовов; секрет вебхука задаётся дополнительно в настройках клиники.",
	},
	{
		providerSlug: "megafon",
		displayNameRu: "МегаФон ВАТС",
		area: "telephony_vpbx",
		specStatus: "verified_ready",
		storageKind: "settings_and_vault",
		requiredSettingKeys: [
			"integrations.telephony.provider",
			"integrations.telephony.megafon.api_url",
		],
		optionalSettingKeys: ["integrations.telephony.megafon.default_extension"],
		requiredSecretKeys: [
			{
				secretKey: "telephony.megafon.crm_token",
				labelRu: "Ключ интеграции МегаФон ВАТС",
				required: true,
			},
		],
		providerGroup: "telephony",
		allowedEgressHosts: [],
		plainRuNote: "Каждой клинике выдаётся личный поддомен вида https://vatsXXXX.megapbx.ru/sys/crm_api.wcgp — его нужно указать явно.",
	},
	{
		providerSlug: "sipuni",
		displayNameRu: "Sipuni",
		area: "telephony_vpbx",
		specStatus: "verified_ready",
		storageKind: "settings_and_vault",
		requiredSettingKeys: [
			"integrations.telephony.provider",
			"integrations.telephony.sipuni.user_id",
		],
		optionalSettingKeys: [
			"integrations.telephony.sipuni.base_url",
			"integrations.telephony.sipuni.default_sip_number",
		],
		requiredSecretKeys: [
			{
				secretKey: "telephony.sipuni.secret",
				labelRu: "Секретный ключ Sipuni",
				required: true,
			},
		],
		providerGroup: "telephony",
		allowedEgressHosts: ["sipuni.com"],
		plainRuNote: "Обрабатывает события звонков, подставляет имя пациента при входящем вызове и запускает обратный звонок.",
	},

	// ---- Агрегаторы и карты (aggregatorConfigService.ts / medflexIntegrationService.ts) ----
	{
		providerSlug: "napopravku",
		displayNameRu: "НаПоправку",
		area: "aggregator",
		specStatus: "rta_polling_required",
		storageKind: "aggregator_json_and_vault",
		aggregatorChannel: "napopravku",
		requiredSettingKeys: ["integrations.aggregators.napopravku"],
		optionalSettingKeys: [],
		requiredSecretKeys: [
			{
				secretKey: "aggregators.napopravku.api_token",
				labelRu: "Ключ доступа НаПоправку RTA",
				required: true,
			},
			{
				secretKey: "aggregators.napopravku.webhook_secret",
				labelRu: "Секрет входящих уведомлений НаПоправку",
				required: false,
			},
		],
		providerGroup: "network",
		allowedEgressHosts: ["rta-api.napopravku.ru"],
		plainRuNote: "Требуется регулярный опрос новых записей раз в 2 минуты с подтверждением до автоотмены через 10 минут; публичного метода отмены записи нет.",
	},
	{
		providerSlug: "prodoctorov",
		displayNameRu: "ПроДокторов (МедФлекс)",
		area: "aggregator",
		specStatus: "verified_ready",
		storageKind: "medflex_table",
		requiredSettingKeys: [],
		optionalSettingKeys: [],
		requiredSecretKeys: [],
		providerGroup: "network",
		allowedEgressHosts: [],
		plainRuNote: "Настройки и подпись ПроДокторов (МедФлекс) хранятся в отдельной таблице интеграции МедФлекс с привязкой врачей и журналом входящих записей.",
	},
	{
		providerSlug: "two_gis",
		displayNameRu: "2ГИС Онлайн-Запись",
		area: "aggregator",
		specStatus: "verified_ready",
		storageKind: "aggregator_json_and_vault",
		aggregatorChannel: "two_gis",
		requiredSettingKeys: ["integrations.aggregators.two_gis"],
		optionalSettingKeys: [],
		requiredSecretKeys: [
			{
				secretKey: "aggregators.two_gis.api_token",
				labelRu: "Ключ доступа 2ГИС",
				required: false,
			},
			{
				secretKey: "aggregators.two_gis.webhook_secret",
				labelRu: "Секрет проверки уведомлений 2ГИС",
				required: true,
			},
		],
		providerGroup: "network",
		allowedEgressHosts: [],
		plainRuNote: "Передаёт свободные окна в 2ГИС и принимает записи; обратный адрес для статусов задаётся в настройках канала.",
	},
	{
		providerSlug: "sberhealth",
		displayNameRu: "СберЗдоровье",
		area: "aggregator",
		specStatus: "closed_partner_spec",
		storageKind: "aggregator_json_and_vault",
		aggregatorChannel: "sberhealth",
		requiredSettingKeys: ["integrations.aggregators.sberhealth"],
		optionalSettingKeys: [],
		requiredSecretKeys: [
			{
				secretKey: "aggregators.sberhealth.api_token",
				labelRu: "Партнёрский ключ СберЗдоровья",
				required: false,
			},
			{
				secretKey: "aggregators.sberhealth.webhook_secret",
				labelRu: "Партнёрский секрет уведомлений СберЗдоровья",
				required: true,
			},
		],
		providerGroup: "network",
		allowedEgressHosts: [],
		plainRuNote: "Закрытая партнёрская спецификация СберЗдоровья: до живого включения сверьте заголовки подписи и поля с партнёрским документом.",
	},
	{
		providerSlug: "idoctor_kz",
		displayNameRu: "iDoctor.kz",
		area: "aggregator",
		specStatus: "closed_partner_spec",
		storageKind: "aggregator_json_and_vault",
		aggregatorChannel: "idoctor_kz",
		requiredSettingKeys: ["integrations.aggregators.idoctor_kz"],
		optionalSettingKeys: [],
		requiredSecretKeys: [
			{
				secretKey: "aggregators.idoctor_kz.webhook_secret",
				labelRu: "Партнёрский секрет iDoctor.kz",
				required: true,
			},
		],
		providerGroup: "network",
		allowedEgressHosts: [],
		plainRuNote: "Закрытая партнёрская спецификация iDoctor.kz (Казахстан): до запуска сверьте формат подписи и событий по партнёрскому документу.",
	},
	{
		providerSlug: "one_zero_three_by",
		displayNameRu: "103.by",
		area: "aggregator",
		specStatus: "closed_partner_spec",
		storageKind: "aggregator_json_and_vault",
		aggregatorChannel: "one_zero_three_by",
		requiredSettingKeys: ["integrations.aggregators.one_zero_three_by"],
		optionalSettingKeys: [],
		requiredSecretKeys: [
			{
				secretKey: "aggregators.one_zero_three_by.webhook_secret",
				labelRu: "Партнёрский секрет 103.by",
				required: true,
			},
		],
		providerGroup: "network",
		allowedEgressHosts: [],
		plainRuNote: "Закрытая партнёрская спецификация 103.by (Беларусь): до запуска сверьте формат подписи и событий по партнёрскому документу.",
	},

	// ---- Мессенджеры и боты (integrationsChannels.ts / messengerBridgeFactory.ts / channelRouter.ts) ----
	{
		providerSlug: "telegram",
		displayNameRu: "Telegram-бот",
		area: "messenger_bot",
		specStatus: "verified_ready",
		storageKind: "settings_and_vault",
		requiredSettingKeys: [],
		optionalSettingKeys: [
			"integrations.telegram.public_webhook_base_url",
			"integrations.messengers.rf_messengers_only",
		],
		requiredSecretKeys: [
			{
				secretKey: "integrations.telegram.bot_token",
				labelRu: "Токен Telegram-бота",
				required: true,
			},
		],
		providerGroup: "messengers",
		allowedEgressHosts: ["api.telegram.org"],
		plainRuNote: "Отправляет напоминания и общается с пациентами; токен бота вводится только через защищённую форму сейфа.",
	},
	{
		providerSlug: "whatsapp",
		displayNameRu: "WhatsApp (мост или облако)",
		area: "messenger_bot",
		specStatus: "verified_ready",
		storageKind: "settings_and_vault",
		requiredSettingKeys: [],
		optionalSettingKeys: [
			"integrations.whatsapp.bridge_provider",
			"integrations.wazzup24.channel_id",
			"integrations.wazzup24.base_url",
			"integrations.green_api.instance_id",
			"integrations.green_api.base_url",
			"integrations.pact.company_id",
			"integrations.pact.base_url",
			"integrations.radist.company_id",
			"integrations.radist.connection_id",
			"integrations.radist.base_url",
			"integrations.messengers.rf_messengers_only",
		],
		requiredSecretKeys: [
			{
				secretKey: "integrations.whatsapp.api_token",
				labelRu: "Ключ канала WhatsApp",
				required: false,
			},
			{
				secretKey: "integrations.wazzup24.api_key",
				labelRu: "Ключ моста Wazzup24",
				required: false,
			},
			{
				secretKey: "integrations.green_api.api_token",
				labelRu: "Токен Green-API",
				required: false,
			},
			{
				secretKey: "integrations.pact.api_token",
				labelRu: "Токен Pact",
				required: false,
			},
			{
				secretKey: "integrations.radist.api_key",
				labelRu: "Ключ Radist.Online",
				required: false,
			},
		],
		providerGroup: "messengers",
		allowedEgressHosts: [
			"graph.facebook.com",
			"api.green-api.com",
			"api.wazzup24.com",
			"api.pact.im",
			"api.radist.online",
		],
		plainRuNote: "Работает через прямой облачный канал или выбранный мост (Wazzup24, шлюз Green, Pact, Radist.Online); при включении только российских каналов отправка останавливается.",
	},
]);

export const INTEGRATION_PROVIDER_SLUGS = Object.freeze(
	INTEGRATION_SETUP_MATRIX.map((entry) => entry.providerSlug),
);

export const INTEGRATION_PROVIDER_BY_SLUG: ReadonlyMap<string, IntegrationProviderSpec> =
	new Map(INTEGRATION_SETUP_MATRIX.map((entry) => [entry.providerSlug, entry]));

export const CLOSED_SPEC_OR_UNSUPPORTED_PROVIDERS: ReadonlySet<string> = new Set(
	INTEGRATION_SETUP_MATRIX.filter(
		(entry) =>
			entry.specStatus === "closed_partner_spec" ||
			entry.specStatus === "unsupported_local_protocol",
	).map((entry) => entry.providerSlug),
);

export const PROVIDER_SLUG_ALIASES: Readonly<Record<string, string>> = Object.freeze({
	ofd_ferma: "ofd_ru_ferma",
	ofdru: "ofd_ru_ferma",
	ferma: "ofd_ru_ferma",
	evotor: "evotor_cloud",
	twogis: "two_gis",
	"2gis": "two_gis",
	"2гис": "two_gis",
	sber: "sberbank",
	tinkoff: "tbank",
	smartpos: "tbank_smartpos",
	tbank_pos: "tbank_smartpos",
	exolve: "mts_exolve",
	idoctor: "idoctor_kz",
	"103by": "one_zero_three_by",
	"103.by": "one_zero_three_by",
	tg: "telegram",
	telegram_bot: "telegram",
	wa: "whatsapp",
	whatsapp_bot: "whatsapp",
	yandex: "yandex_maps",
});

export function resolveIntegrationProviderSlug(
	raw: string | null | undefined,
): string | null {
	if (!raw) return null;
	const norm = raw.trim().toLowerCase();
	if (!norm || norm === "none") return null;
	if (INTEGRATION_PROVIDER_BY_SLUG.has(norm)) return norm;
	const aliasTarget = PROVIDER_SLUG_ALIASES[norm];
	if (aliasTarget && INTEGRATION_PROVIDER_BY_SLUG.has(aliasTarget)) {
		return aliasTarget;
	}
	return null;
}

export function getIntegrationProviderSpec(
	rawSlug: string | null | undefined,
): IntegrationProviderSpec | undefined {
	const resolved = resolveIntegrationProviderSlug(rawSlug);
	return resolved ? INTEGRATION_PROVIDER_BY_SLUG.get(resolved) : undefined;
}

export const BOOKING_POLICY_SETTING_KEYS: readonly string[] = Object.freeze([
	"integrations.booking.online_booking_enabled",
	"integrations.booking.only_doctors_with_active_shifts",
	"integrations.booking.show_doctor_experience",
	"integrations.booking.show_doctor_photo",
	"integrations.booking.allowed_services_mode",
	"integrations.booking.slot_duration_minutes",
	"integrations.booking.require_phone_otp",
	"integrations.booking.max_active_bookings_per_phone",
	"integrations.booking.horizon_days",
	"integrations.booking.min_hours_before_appointment",
	"integrations.booking.honeypot_spam_shield",
]);

export const REMINDERS_CADENCE_SETTING_KEYS: readonly string[] = Object.freeze([
	"integrations.reminders.pre_visit_24h_enabled",
	"integrations.reminders.pre_visit_2h_enabled",
	"integrations.reminders.post_surgery_24h_enabled",
	"integrations.reminders.recall_hygiene_months",
	"integrations.reminders.quiet_hours_start",
	"integrations.reminders.quiet_hours_end",
]);

export function isKnownSettingsRegistryKey(key: string): boolean {
	return SETTINGS_BY_KEY.has(key);
}

const SAFE_NON_SECRET_KEY_EXCEPTIONS = new Set<string>([
	"ai.llm.monthly_token_budget",
	"integrations.telegram.public_webhook_base_url",
	"integrations.booking.require_phone_otp",
	"integrations.booking.honeypot_spam_shield",
]);

const SECRET_LIKE_SETTING_KEY_RE =
	/(?:^|[._-])(?:secret|api[_-]?key|api[_-]?token|bot[_-]?token|bearer[_-]?token|crm[_-]?token|auth[_-]?token|access[_-]?key|secret[_-]?key|private[_-]?key|client[_-]?key|sign[_-]?key|signing[_-]?key|password|passwd|passphrase|client[_-]?cert|ca[_-]?cert|webhook[_-]?secret|confirmation[_-]?token|mobcashier[_-]?token|cloud[_-]?token|ibm[_-]?client[_-]?id|webhook[_-]?public[_-]?key)(?:[._-]|$)|(?:_pem|_token|_secret|_password|_api_key)$/i;

/**
 * Checks whether a setting key represents a credential/secret that MUST go through
 * `request_secret_input` (`clinicSecretVaultService`) rather than `clinicSettingsV2`.
 */
export function isLikelySecretSettingKey(key: string): boolean {
	const normalized = key.trim().toLowerCase();
	if (!normalized) return false;
	const registryDef = SETTINGS_BY_KEY.get(key.trim());
	if (registryDef) {
		return registryDef.isSecret;
	}
	if (SAFE_NON_SECRET_KEY_EXCEPTIONS.has(normalized)) {
		return false;
	}
	if (
		normalized.startsWith("kkt.") ||
		normalized.startsWith("acquiring.") ||
		normalized.startsWith("telephony.") ||
		normalized.startsWith("aggregators.")
	) {
		return true;
	}
	return SECRET_LIKE_SETTING_KEY_RE.test(normalized);
}

const SENSITIVE_HARD_LOCK_PREFIXES = [
	"finance.",
	"hardware.kkt.",
	"integrations.telephony.",
	"integrations.aggregators.",
	"integrations.gov.",
	"security.",
] as const;

export function isSensitiveHardLockSettingKey(key: string): boolean {
	const normalized = key.trim().toLowerCase();
	if (isLikelySecretSettingKey(key)) return true;
	return SENSITIVE_HARD_LOCK_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

const SECRET_INTENT_RE =
	/(?:токен|секрет|парол|api[-_\s]?ключ|ключ\s+интеграц|ключ\s+доступ|сертификат|mtls|\.pem|passphrase|webhook[-_\s]?secret|bearer|подпис[ьи]\s+ключ|закрыт\p{L}+\s+ключ)/iu;

const INLINE_SECRET_MATERIAL_PATTERNS: readonly RegExp[] = [
	/-----BEGIN [A-Z0-9 ]*(?:PRIVATE KEY|CERTIFICATE)-----[\s\S]*?(?:-----END [A-Z0-9 ]*(?:PRIVATE KEY|CERTIFICATE)-----|$)/gi,
	/\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g,
	/\b(?:live|test)_[A-Za-z0-9_-]{10,}/g,
	/\bbot\d{6,}:[A-Za-z0-9_-]{16,}/g,
	/\b(?:sk|AIza|gsk_|clop_vk_|dl_sk_|keen_|tvly-)[A-Za-z0-9._-]{10,}/g,
	/\bAQ\.[A-Za-z0-9_-]{20,}/g,
	/\bBearer\s+[A-Za-z0-9._~+/-]{10,}/gi,
	/\b(?:api[_-]?key|secret|token|password|passwd|passphrase)\s*[:=]\s*["']?[^\s"'&,;]{6,}["']?/gi,
	/(?:парол[ьяь]|секрет|токен|ключ)\s*[:=]\s*["']?[^\s"'&,;]{6,}["']?/gi,
];

export interface InlineSecretScanResult {
	readonly hasInlineSecret: boolean;
	readonly redactedText: string;
}

/**
 * Detects and redacts raw secret material (API keys, YooKassa live_/test_, Telegram bot tokens,
 * Bearer tokens, PEM keys/certificates, inline key=value pairs) BEFORE any outbound Decisions API
 * call or log entry. Reuses canonical `maskKeysInText`.
 */
export function detectAndRedactInlineSecrets(rawText: string): InlineSecretScanResult {
	if (!rawText || typeof rawText !== "string") {
		return { hasInlineSecret: false, redactedText: "" };
	}
	let redacted = maskKeysInText(rawText);
	let detected = redacted !== rawText;
	for (const pattern of INLINE_SECRET_MATERIAL_PATTERNS) {
		pattern.lastIndex = 0;
		const next = redacted.replace(pattern, "[REDACTED_SECRET]");
		if (next !== redacted) {
			detected = true;
			redacted = next;
		}
	}
	return {
		hasInlineSecret: detected,
		redactedText: redacted,
	};
}

const MONEY_INTENT_RE =
	/(?:эквайринг|онлайн[- ]?оплат|оплат[аыу]\s+карт|сбп|qr[- ]?код|касс[аыуе]|ккт|фискал|чек[иа]?|ндс|возврат|терминал|pos|acquiring|cloudkassir|cloud[- ]?kassir|komtet|комтет|модулькасс|lifepay|офд|ferma|оранж|orangedata|эвотор|evotor|т-?банк|тинькофф|tbank|юкасс|yookassa|сбербанк|альфа-?банк|точк[аи]\s+банк|stripe|kaspi|каспи|payme|click|аркус|arcus2|sb_pilot|inpas|инпас)/i;

const PROVIDER_KEYWORD_MATCHERS: ReadonlyArray<{
	readonly slug: string;
	readonly pattern: RegExp;
}> = [
	{ slug: "cloud_kassir", pattern: /(?:cloud\s*kassir|клауд\s*кассир|cloudpayments)/i },
	{ slug: "komtet_kassa", pattern: /(?:komtet|комтет)/i },
	{ slug: "modul_kassa", pattern: /(?:modul\s*kassa|модуль\s*касс|modulpos)/i },
	{ slug: "life_pay", pattern: /(?:life\s*pay|лайф\s*пей)/i },
	{ slug: "ofd_ru_ferma", pattern: /(?:ofd\.?ru|ferma|офд\s*ферм|офд\.?ру)/i },
	{ slug: "orange_data", pattern: /(?:orange\s*data|оранж\s*дат)/i },
	{ slug: "evotor_cloud", pattern: /(?:evotor|эвотор|мобильный\s+кассир|mobcashier)/i },
	{ slug: "tbank_smartpos", pattern: /(?:tbank\s*smart\s*pos|т-?банк\s*smart\s*pos|смарт\s*пос)/i },
	{ slug: "tbank", pattern: /(?:t-?bank|т-?банк|тинькофф)/i },
	{ slug: "yookassa", pattern: /(?:yookassa|[юy]-?(?:касс|kass))/i },
	{ slug: "sberhealth", pattern: /(?:sber\s*health|сберздоровь|docdoc|докдок)/i },
	{ slug: "sb_pilot", pattern: /(?:sb_pilot|сб\s*пилот|пилот\s*сбер)/i },
	{
		slug: "sberbank",
		pattern: /(?:sberbank|сбербанк|(?<![А-Яа-яЁёA-Za-z0-9_])сбер(?![А-Яа-яЁёA-Za-z0-9_]))/iu,
	},
	{ slug: "alfa", pattern: /(?:alfabank|альфа-?банк)/i },
	{ slug: "tochka", pattern: /(?:tochka|точка\s*банк)/i },
	{ slug: "stripe", pattern: /\bstripe\b/i },
	{ slug: "kaspi", pattern: /(?:kaspi|каспи)/i },
	{ slug: "payme", pattern: /\bpayme\b/i },
	{ slug: "click", pattern: /\bclick\b/i },
	{ slug: "arcus2", pattern: /(?:arcus2?|аркус)/i },
	{ slug: "inpas", pattern: /(?:inpas|инпас|dualconnector)/i },
	{ slug: "rostelecom", pattern: /(?:rostelecom|ростелеком)/i },
	{ slug: "beeline", pattern: /(?:beeline|билайн)/i },
	{ slug: "mts_exolve", pattern: /(?:mts[_\s-]?exolve|exolve|эксолв)/i },
	{ slug: "megafon", pattern: /(?:megafon|мегафон|megapbx)/i },
	{ slug: "sipuni", pattern: /(?:sipuni|сипуни)/i },
	{ slug: "napopravku", pattern: /(?:napopravku|напоправку|на\s+поправку)/i },
	{ slug: "prodoctorov", pattern: /(?:prodoctorov|продокторов|про\s+докторов|medflex|медфлекс)/i },
	{ slug: "two_gis", pattern: /(?:two_gis|twogis|2gis|2гис)/i },
	{ slug: "idoctor_kz", pattern: /(?:idoctor)/i },
	{ slug: "one_zero_three_by", pattern: /(?:103\.?by)/i },
	{
		slug: "telegram",
		pattern: /(?:telegram|телеграм|(?<![А-Яа-яЁёA-Za-z0-9_])тг(?![А-Яа-яЁёA-Za-z0-9_]))/iu,
	},
	{ slug: "whatsapp", pattern: /(?:whatsapp|ватсап|воцап|wazzup|green[- ]?api|radist|\bpact\b)/i },
];

export interface DeterministicSetupHints {
	readonly matchedProviderSlug: string | null;
	readonly isClosedOrUnsupported: boolean;
	readonly mentionsSecrets: boolean;
	readonly mentionsMoneyOrFiscal: boolean;
	readonly mentionsBookingPolicy: boolean;
	readonly mentionsReminders: boolean;
	readonly mentionsProbe: boolean;
}

export function detectDeterministicSetupHints(rawText: string): DeterministicSetupHints {
	const text = typeof rawText === "string" ? rawText.trim() : "";
	let matchedProviderSlug: string | null = null;
	for (const matcher of PROVIDER_KEYWORD_MATCHERS) {
		if (matcher.pattern.test(text)) {
			matchedProviderSlug = matcher.slug;
			break;
		}
	}
	const isClosedOrUnsupported = Boolean(
		matchedProviderSlug && CLOSED_SPEC_OR_UNSUPPORTED_PROVIDERS.has(matchedProviderSlug),
	);
	return {
		matchedProviderSlug,
		isClosedOrUnsupported,
		mentionsSecrets: SECRET_INTENT_RE.test(text),
		mentionsMoneyOrFiscal: MONEY_INTENT_RE.test(text),
		mentionsBookingPolicy: /(?:онлайн[- ]?запис|самозапис|виджет\s+запис|горизонт\s+запис|за\s+сколько\s+часов|антиспам|honeypot|otp|лимит\s+брон)/i.test(text),
		mentionsReminders: /(?:напоминан|тихи[ех]\s+час|профгигиен|реколл|контрол[ья]\s+после\s+хирург)/i.test(text),
		mentionsProbe: /(?:провер|продиагност|тест\s+подключ|работает\s+ли|статус\s+подключ|готовност)/i.test(text),
	};
}

export interface ProviderReadinessEvaluation {
	readonly providerSlug: string;
	readonly displayNameRu: string;
	readonly area: IntegrationProviderSpec["area"];
	readonly specStatus: IntegrationSpecStatus;
	readonly storageKind: IntegrationStorageKind;
	readonly providerGroup: SecretProviderGroup;
	readonly allowedEgressHosts: readonly string[];
	readonly plainRuNote: string;
	readonly configuredSettingKeys: readonly string[];
	readonly missingSettingKeys: readonly string[];
	readonly readyForBatchSettingKeys: readonly string[];
	readonly unregisteredSettingKeys: readonly string[];
	readonly configuredSecretKeys: readonly string[];
	readonly missingSecretKeys: readonly string[];
	readonly optionalMissingSecretKeys: readonly string[];
	readonly isReady: boolean;
	readonly recommendedActions: readonly {
		readonly tool: "apply_clinic_settings_batch" | "request_secret_input" | "manual_ui_setup" | "unsupported";
		readonly key?: string | undefined;
		readonly providerGroup?: SecretProviderGroup | undefined;
		readonly allowedEgressHosts?: readonly string[] | undefined;
		readonly labelRu: string;
	}[];
}

export function buildProviderSetupChecklist(
	spec: IntegrationProviderSpec,
	state: {
		readonly configuredSettingKeys: ReadonlySet<string>;
		readonly configuredSecretKeys: ReadonlySet<string>;
		readonly medflexConfigured?: {
			readonly hasRecord: boolean;
			readonly isActive: boolean;
			readonly hasClinicExternalId: boolean;
			readonly hasApiKey: boolean;
			readonly hasWebhookSecret: boolean;
		} | undefined;
	},
): ProviderReadinessEvaluation {
	const configuredSettingKeys: string[] = [];
	const missingSettingKeys: string[] = [];
	const readyForBatchSettingKeys: string[] = [];
	const unregisteredSettingKeys: string[] = [];

	for (const key of spec.requiredSettingKeys) {
		if (state.configuredSettingKeys.has(key)) {
			configuredSettingKeys.push(key);
		} else {
			missingSettingKeys.push(key);
		}
		if (isKnownSettingsRegistryKey(key)) {
			readyForBatchSettingKeys.push(key);
		} else {
			unregisteredSettingKeys.push(key);
		}
	}

	const configuredSecretKeys: string[] = [];
	const missingSecretKeys: string[] = [];
	const optionalMissingSecretKeys: string[] = [];

	for (const req of spec.requiredSecretKeys) {
		if (state.configuredSecretKeys.has(req.secretKey)) {
			configuredSecretKeys.push(req.secretKey);
		} else if (req.required) {
			missingSecretKeys.push(req.secretKey);
		} else {
			optionalMissingSecretKeys.push(req.secretKey);
		}
	}

	const recommendedActions: Array<ProviderReadinessEvaluation["recommendedActions"][number]> = [];

	if (spec.specStatus === "unsupported_local_protocol") {
		recommendedActions.push({
			tool: "unsupported",
			labelRu: spec.plainRuNote,
		});
	} else if (spec.specStatus === "closed_partner_spec") {
		recommendedActions.push({
			tool: "manual_ui_setup",
			labelRu: "Требуется партнёрская документация провайдера перед включением.",
		});
	} else if (spec.storageKind === "local_desktop_bridge") {
		recommendedActions.push({
			tool: "manual_ui_setup",
			labelRu: "Настраивается на рабочем ПК кассы в настольном приложении Windows.",
		});
	} else if (spec.storageKind === "medflex_table") {
		const mf = state.medflexConfigured;
		if (!mf?.hasClinicExternalId || !mf.hasWebhookSecret) {
			recommendedActions.push({
				tool: "manual_ui_setup",
				labelRu: "Заполните идентификатор клиники, ключ и секрет вебхука в разделе интеграции ПроДокторов (МедФлекс).",
			});
		}
	}

	if (spec.storageKind !== "unsupported" && spec.storageKind !== "local_desktop_bridge") {
		for (const key of missingSettingKeys) {
			if (isKnownSettingsRegistryKey(key)) {
				recommendedActions.push({
					tool: "apply_clinic_settings_batch",
					key,
					labelRu: `Подготовить параметр «${SETTINGS_BY_KEY.get(key)?.titleRu ?? key}» с подтверждением.`,
				});
			}
		}
		for (const req of spec.requiredSecretKeys) {
			if (!state.configuredSecretKeys.has(req.secretKey) && req.required) {
				recommendedActions.push({
					tool: "request_secret_input",
					key: req.secretKey,
					providerGroup: spec.providerGroup,
					allowedEgressHosts: spec.allowedEgressHosts,
					labelRu: req.labelRu,
				});
			}
		}
	}

	let isReady = false;
	if (spec.specStatus === "unsupported_local_protocol" || spec.specStatus === "closed_partner_spec") {
		isReady = false;
	} else if (spec.storageKind === "medflex_table") {
		const mf = state.medflexConfigured;
		isReady = Boolean(mf?.hasRecord && mf.isActive && mf.hasClinicExternalId && mf.hasWebhookSecret);
	} else if (spec.storageKind === "local_desktop_bridge") {
		isReady = false;
	} else if (spec.providerSlug === "evotor_cloud") {
		isReady =
			missingSettingKeys.length === 0 &&
			(state.configuredSecretKeys.has("kkt.evotor.cloud_token") ||
				state.configuredSecretKeys.has("kkt.evotor.mobcashier_token"));
	} else if (spec.providerSlug === "whatsapp") {
		isReady = configuredSecretKeys.length > 0;
	} else {
		isReady = missingSettingKeys.length === 0 && missingSecretKeys.length === 0;
	}

	return {
		providerSlug: spec.providerSlug,
		displayNameRu: spec.displayNameRu,
		area: spec.area,
		specStatus: spec.specStatus,
		storageKind: spec.storageKind,
		providerGroup: spec.providerGroup,
		allowedEgressHosts: spec.allowedEgressHosts,
		plainRuNote: spec.plainRuNote,
		configuredSettingKeys,
		missingSettingKeys,
		readyForBatchSettingKeys,
		unregisteredSettingKeys,
		configuredSecretKeys,
		missingSecretKeys,
		optionalMissingSecretKeys,
		isReady,
		recommendedActions,
	};
}
