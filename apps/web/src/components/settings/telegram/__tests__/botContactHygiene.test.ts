import assert from "node:assert/strict";
import { describe, it } from "node:test";
import vm from "node:vm";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	buildZipArchive,
	generateBotSourceEntries,
} from "../../../../features/settings-onboarding/sections/integrations/botZipGenerator.js";
import { MessengerBridgesSettingsCard } from "../../../../features/settings-onboarding/sections/integrations/MessengerBridgesSettingsCard.js";
import { TelegramChannelPanel } from "../../../../features/settings-onboarding/sections/integrations/TelegramChannelPanel.js";
import { TelegramStudioModal } from "../../../../features/settings-onboarding/sections/integrations/TelegramStudioModal.js";
import { parseSavedBotConfigsPayload } from "../../../../features/settings-onboarding/sections/integrations/integrationsApi.js";
import {
	CLINICAL_BOT_PRESETS,
	familyPreset,
	orthodonticsPreset,
	premiumPreset,
	soloDoctorPreset,
	standardClinicPreset,
} from "../../../../features/settings-onboarding/sections/integrations/botPresets.js";

const FORBIDDEN_PATTERNS = [
	"Кутузовский",
	"Тверская",
	"ул. Семейная",
	"000-00-00",
	"000-01-01",
	"000-02-02",
	"ДентеСемья",
] as const;

describe("Telegram bot export & presets contact hygiene", () => {
	it("generateBotSourceEntries не подставляет фейковые адрес и телефон при пустых реквизитах", () => {
		const entries = generateBotSourceEntries({
			channel: "telegram",
			clinicName: "Стоматология Казань",
			botToken: "",
			welcomeText: "Здравствуйте!",
			enabledPlugins: {
				onlineBooking: true,
				reminders: true,
				reviews: false,
				priceFaq: true,
				adminEscalation: true,
			},
		});

		const envFile = entries.find((e) => e.name === ".env.example")?.content;
		const indexFile = entries.find((e) => e.name === "index.js")?.content;
		const manifestFile = entries.find((e) => e.name === "manifest.json")?.content;
		assert.equal(typeof envFile, "string", "архив обязан содержать строковый .env.example");
		assert.equal(typeof indexFile, "string", "архив обязан содержать строковый index.js");
		assert.equal(typeof manifestFile, "string", "архив обязан содержать строковый manifest.json");

		for (const content of [String(envFile), String(indexFile), String(manifestFile)]) {
			for (const forbidden of FORBIDDEN_PATTERNS) {
				assert.equal(
					content.includes(forbidden),
					false,
					`в сгенерированном боте не должно быть выдуманных контактов (${forbidden})`,
				);
			}
		}

		assert.ok(
			String(envFile).includes("CLINIC_PHONE=\nCLINIC_ADDRESS=\n"),
			".env.example обязан оставлять пустые CLINIC_PHONE и CLINIC_ADDRESS при отсутствии данных профиля",
		);
		const parsedManifest: unknown = JSON.parse(String(manifestFile));
		assert.deepEqual(
			parsedManifest && typeof parsedManifest === "object" && "clinicAddress" in parsedManifest
				? parsedManifest.clinicAddress
				: null,
			"",
			"manifest.json обязан содержать пустой clinicAddress при отсутствии адреса клиники",
		);
		assert.deepEqual(
			parsedManifest && typeof parsedManifest === "object" && "clinicPhone" in parsedManifest
				? parsedManifest.clinicPhone
				: null,
			"",
			"manifest.json обязан содержать пустой clinicPhone при отсутствии телефона клиники",
		);
	});

	it("generateBotSourceEntries корректно экранирует спецсимволы в index.js через JSON.stringify", () => {
		const entries = generateBotSourceEntries({
			channel: "telegram",
			clinicName: "Клиника 'Улыбка'",
			clinicAddress: "г. Казань, ул. Баумана, д. 1'а",
			clinicPhone: "+7 (843) 200-10-20",
			botToken: "",
			welcomeText: "Добро пожаловать!",
			enabledPlugins: {
				onlineBooking: true,
				reminders: true,
				reviews: true,
				priceFaq: true,
				adminEscalation: true,
			},
		});

		const indexFile = String(entries.find((e) => e.name === "index.js")?.content ?? "");
		assert.ok(
			indexFile.includes('const CLINIC_ADDRESS = process.env.CLINIC_ADDRESS || "г. Казань, ул. Баумана, д. 1\'а";'),
			"адрес с апострофом обязан безопасно сериализоваться в index.js без поломки синтаксиса JS",
		);
		assert.ok(
			indexFile.includes('const CLINIC_NAME = process.env.CLINIC_NAME || "Клиника \'Улыбка\'";'),
			"название с апострофами обязано безопасно сериализоваться в index.js",
		);
	});

	it("все 5 пресетов ботов не содержат чужих адресов, телефонов и бренда 'ДентеСемья'", () => {
		const expectedBackendIds: Record<string, string> = {
			premium: "premium_implants",
			family: "family_pediatric",
			standard_clinic: "universal_clinic",
			orthodontics: "orthodontics",
			solo_doctor: "solo_doctor",
		};
		assert.deepEqual(
			Object.keys(CLINICAL_BOT_PRESETS).sort(),
			Object.keys(expectedBackendIds).sort(),
			"SSOT CLINICAL_BOT_PRESETS обязан содержать все 5 пресетов",
		);
		for (const preset of [premiumPreset, familyPreset, standardClinicPreset, orthodonticsPreset, soloDoctorPreset]) {
			assert.equal(
				preset.backendPresetId,
				expectedBackendIds[preset.id],
				`пресет '${preset.id}' обязан маппиться на канонический backendPresetId`,
			);
			const serialized = JSON.stringify(preset);
			for (const forbidden of FORBIDDEN_PATTERNS) {
				assert.equal(
					serialized.includes(forbidden),
					false,
					`в пресете '${preset.id}' обнаружен запрещённый фейковый контакт/бренд: ${forbidden}`,
				);
			}
		}
	});

	it("TelegramStudioModal показывает нейтральные плейсхолдеры и предупреждает о пустых контактах без disabled", () => {
		const missingHtml = renderToStaticMarkup(
			React.createElement(TelegramStudioModal, {
				isOpen: true,
				onClose: () => {},
				initialChannel: "telegram",
			}),
		);
		assert.ok(missingHtml.includes("+7 (___) ___-__-__"), "плейсхолдер телефона обязан быть нейтральной маской");
		assert.ok(missingHtml.includes("г. ..., ул. ..., д. ..."), "плейсхолдер адреса обязан быть нейтральным");
		assert.equal(missingHtml.includes("Кутузовский"), false, "не должно быть адреса Кутузовского");
		assert.equal(missingHtml.includes("000-00-00"), false, "не должно быть телефона 000-00-00");
		assert.ok(
			missingHtml.includes('data-testid="bot-export-missing-contacts-warning"'),
			"при пустом адресе и телефоне обязано отображаться предупреждение перед выгрузкой архива",
		);
		assert.equal(
			/<button[^>]*disabled(?:=""|\s|>)/.test(missingHtml),
			false,
			"кнопка выгрузки ZIP не должна иметь атрибут disabled (мандат 8e)",
		);

		const filledHtml = renderToStaticMarkup(
			React.createElement(TelegramStudioModal, {
				isOpen: true,
				onClose: () => {},
				initialChannel: "telegram",
				defaultClinicName: "Стоматология Казань",
				defaultClinicAddress: "г. Казань, ул. Баумана, д. 1",
				defaultClinicPhone: "+7 (843) 200-10-20",
			}),
		);
		assert.equal(
			filledHtml.includes('data-testid="bot-export-missing-contacts-warning"'),
			false,
			"при заполненных адресе и телефоне предупреждение не должно мешать на экране",
		);
	});

	it("parseSavedBotConfigsPayload корректно гидратирует активные каналы, Green-API поля и отбрасывает битый payload", () => {
		assert.equal(parseSavedBotConfigsPayload(null), null);
		assert.equal(parseSavedBotConfigsPayload([]), null);
		assert.equal(parseSavedBotConfigsPayload("broken"), null);

		const parsed = parseSavedBotConfigsPayload({
			telegram: {
				id: "tg-1",
				botUsername: "clinic_live_bot",
				tokenMasked: "enc:v1:****...",
				isActive: true,
			},
			vk: {
				id: "vk-1",
				tokenMasked: "",
				isActive: false,
			},
			whatsapp: null,
			max: {
				id: "max-1",
				tokenMasked: "max_****...",
				isActive: true,
			},
		});
		assert.deepEqual(parsed, {
			telegram: { isActive: true, hasToken: true, botUsername: "clinic_live_bot" },
			vk: { isActive: false, hasToken: false },
			max: { isActive: true, hasToken: true },
		});

		const greenParsed = parseSavedBotConfigsPayload({
			whatsapp: {
				id: "wa-1",
				provider: "green_api",
				greenApiInstanceId: "1101234567",
				tokenMasked: "grn_****...",
				isActive: true,
				isEnabled: true,
			},
		});
		assert.deepEqual(greenParsed, {
			whatsapp: {
				isActive: true,
				hasToken: true,
				provider: "green_api",
				greenApiInstanceId: "1101234567",
				isEnabled: true,
			},
		});
	});

	it("TelegramChannelPanel и MessengerBridgesSettingsCard монтируют проверку ключа и Green-API без фейковых статусов", () => {
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const tgHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: queryClient },
				React.createElement(TelegramChannelPanel, {
					publicWebhookBaseUrl: "https://my-clinic.ru",
				}),
			),
		);
		assert.ok(tgHtml.includes('data-testid="telegram-verify-token-input"'));
		assert.ok(tgHtml.includes('data-testid="telegram-verify-token-btn"'));
		assert.ok(tgHtml.includes("Проверить ключ"));
		assert.equal(tgHtml.includes("Клиника DENTE"), false);
		assert.equal(/<button[^>]*\sdisabled(?==|[\s>])/i.test(tgHtml), false);

		const bridgesHtml = renderToStaticMarkup(React.createElement(MessengerBridgesSettingsCard));
		assert.ok(bridgesHtml.includes('data-testid="messenger-bridge-status-badge"'));
		assert.equal(bridgesHtml.includes("Green-API подключён"), false);
		assert.equal(/<button[^>]*\sdisabled(?==|[\s>])/i.test(bridgesHtml), false);
	});

	it("generateBotSourceEntries не утекает botToken, использует CSPRNG, валидный index.js и свежую дату", () => {
		const secretToken = "7123456789:AAH1bK_super_secret_token";
		const first = generateBotSourceEntries({
			channel: "telegram",
			clinicName: "Стоматология\nINJECTED_ENV=1",
			clinicAddress: "ул. Баумана, 1\nEXTRA=2",
			botToken: secretToken,
			welcomeText: "Привет!",
			enabledPlugins: {
				onlineBooking: true,
				reminders: true,
				reviews: false,
				priceFaq: true,
				adminEscalation: true,
			},
		});
		const second = generateBotSourceEntries({
			channel: "vk",
			clinicName: "Стоматология Казань",
			botToken: "",
			welcomeText: "Привет!",
			enabledPlugins: {
				onlineBooking: true,
				reminders: false,
				reviews: true,
				priceFaq: false,
				adminEscalation: true,
			},
		});

		const envFirst = String(first.find((e) => e.name === ".env.example")?.content ?? "");
		assert.equal(envFirst.includes(secretToken), false, "реальный botToken не должен попадать в .env.example");
		assert.ok(envFirst.includes("BOT_TOKEN=***SET_IN_SECRET_VAULT***"));
		assert.equal(envFirst.includes("\nINJECTED_ENV=1"), false, "перенос строки в названии не должен инжектить env");
		assert.equal(envFirst.includes("\nEXTRA=2"), false, "перенос строки в адресе не должен инжектить env");

		const envSecond = String(second.find((e) => e.name === ".env.example")?.content ?? "");
		assert.ok(envSecond.includes("BOT_TOKEN=REPLACE_WITH_TOKEN"));

		const secret1 = /^CRM_SYNC_SECRET=(dente_secret_[0-9a-f]{32})$/m.exec(envFirst)?.[1];
		const secret2 = /^CRM_SYNC_SECRET=(dente_secret_[0-9a-f]{32})$/m.exec(envSecond)?.[1];
		assert.ok(secret1, "CRM_SYNC_SECRET обязан иметь 128-битный hex-формат из CSPRNG");
		assert.ok(secret2, "второй CRM_SYNC_SECRET обязан иметь 128-битный hex-формат из CSPRNG");
		assert.notEqual(secret1, secret2, "CRM_SYNC_SECRET должен быть уникальным при каждом экспорте");

		const pkgFirst: unknown = JSON.parse(String(first.find((e) => e.name === "package.json")?.content ?? "{}"));
		const pkgSecond: unknown = JSON.parse(String(second.find((e) => e.name === "package.json")?.content ?? "{}"));
		const firstDeps =
			typeof pkgFirst === "object" && pkgFirst !== null && "dependencies" in pkgFirst && typeof pkgFirst.dependencies === "object" && pkgFirst.dependencies !== null
				? pkgFirst.dependencies
				: null;
		const secondDeps =
			typeof pkgSecond === "object" && pkgSecond !== null && "dependencies" in pkgSecond && typeof pkgSecond.dependencies === "object" && pkgSecond.dependencies !== null
				? pkgSecond.dependencies
				: null;
		assert.ok(firstDeps && "telegraf" in firstDeps && typeof firstDeps.telegraf === "string", "telegram-пакет обязан включать telegraf");
		assert.ok(secondDeps && "vk-io" in secondDeps && typeof secondDeps["vk-io"] === "string", "vk-пакет обязан включать vk-io");

		const manifest: unknown = JSON.parse(String(first.find((e) => e.name === "manifest.json")?.content ?? "{}"));
		const exportedAt =
			typeof manifest === "object" && manifest !== null && "exportedAt" in manifest && typeof manifest.exportedAt === "string"
				? manifest.exportedAt
				: "";
		assert.ok(exportedAt, "manifest.json обязан содержать exportedAt");
		assert.notEqual(exportedAt, "2026-10-05T12:00:00Z", "дата экспорта не должна быть захардкожена");
		assert.equal(Number.isNaN(Date.parse(exportedAt)), false, "exportedAt обязан быть валидным ISO-временем");

		const indexJs = String(first.find((e) => e.name === "index.js")?.content ?? "");
		assert.doesNotThrow(() => new vm.Script(indexJs), "сгенерированный index.js обязан быть валидным JS");
		assert.equal(indexJs.includes("${JSON.stringify"), false, "не должно быть сломанной шаблонной подстановки");
	});

	it("buildZipArchive ставит UTF-8 флаг 0x0800, реальную DOS-дату и валидный CRC-32 для кириллицы", () => {
		const fixedDate = new Date(2026, 11, 20, 14, 30, 10);
		const expectedDosDate = ((2026 - 1980) << 9) | (12 << 5) | 20;
		const zip = buildZipArchive(
			[{ name: "памятка.txt", content: "Привет, клиника!" }],
			fixedDate,
		);
		const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
		assert.equal(view.getUint32(0, true), 0x04034b50);
		assert.equal(view.getUint16(6, true), 0x0800, "локальный заголовок обязан иметь UTF-8 флаг 0x0800");
		assert.equal(view.getUint16(12, true), expectedDosDate, "локальный заголовок обязан писать реальную DOS-дату");
		assert.notEqual(view.getUint16(12, true), ((2026 - 1980) << 9) | (10 << 5) | 5);
		assert.notEqual(view.getUint16(12, true), 0x5421);

		const nameLen = view.getUint16(26, true);
		const dataLen = view.getUint32(18, true);
		const localCrc = view.getUint32(14, true);
		const decodedName = new TextDecoder().decode(zip.subarray(30, 30 + nameLen));
		assert.equal(decodedName, "памятка.txt");
		const decodedData = new TextDecoder().decode(zip.subarray(30 + nameLen, 30 + nameLen + dataLen));
		assert.equal(decodedData, "Привет, клиника!");

		const cdOffset = 30 + nameLen + dataLen;
		assert.equal(view.getUint32(cdOffset, true), 0x02014b50);
		assert.equal(view.getUint16(cdOffset + 8, true), 0x0800, "центральный каталог обязан иметь UTF-8 флаг 0x0800");
		assert.equal(view.getUint16(cdOffset + 14, true), expectedDosDate);
		assert.equal(view.getUint32(cdOffset + 16, true), localCrc);
		assert.equal(view.getUint32(cdOffset + 42, true), 0);

		const eocdOffset = cdOffset + 46 + nameLen;
		assert.equal(view.getUint32(eocdOffset, true), 0x06054b50);
		assert.equal(view.getUint16(eocdOffset + 10, true), 1);

		// Zip-Slip protection: reject traversal, absolute paths, Windows drive letters, and backslashes
		assert.throws(() => buildZipArchive([{ name: "../evil.js", content: "x" }]));
		assert.throws(() => buildZipArchive([{ name: "sub/../../evil.js", content: "x" }]));
		assert.throws(() => buildZipArchive([{ name: "/etc/passwd", content: "x" }]));
		assert.throws(() => buildZipArchive([{ name: "C:\\Windows\\system32\\cmd.exe", content: "x" }]));
		assert.throws(() => buildZipArchive([{ name: "", content: "x" }]));
	});
});
