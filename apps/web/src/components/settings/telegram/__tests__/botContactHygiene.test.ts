import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { generateBotSourceEntries } from "../botZipGenerator.js";
import { BotTemplatesStep } from "../onboarding/BotTemplatesStep.js";
import { BotTestingStep } from "../onboarding/BotTestingStep.js";
import { BotTokenStep } from "../onboarding/BotTokenStep.js";
import { parseSavedBotConfigsPayload } from "../onboarding/useBotOnboardingState.js";
import { familyPreset } from "../botPresets/patientFamilyPreset.js";
import { premiumPreset } from "../botPresets/adminPremiumPreset.js";
import { standardClinicPreset } from "../botPresets/adminStandardClinicPreset.js";
import { orthodonticsPreset } from "../botPresets/patientOrthoPreset.js";
import { soloDoctorPreset } from "../botPresets/doctorBotPresets.js";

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
		for (const preset of [premiumPreset, familyPreset, standardClinicPreset, orthodonticsPreset, soloDoctorPreset]) {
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

	it("BotTemplatesStep показывает нейтральные плейсхолдеры вместо Кутузовского и +7 (999) 000-00-00", () => {
		const html = renderToStaticMarkup(
			React.createElement(BotTemplatesStep, {
				presetId: "family",
				onSelectPreset: () => {},
				clinicName: "",
				onClinicNameChange: () => {},
				clinicPhone: "",
				onClinicPhoneChange: () => {},
				clinicAddress: "",
				onClinicAddressChange: () => {},
				selectedTone: "caring",
				onSelectTone: () => {},
				welcomeText: "Здравствуйте!",
				onWelcomeTextChange: () => {},
				onResetWelcomeText: () => {},
				primaryActionLabel: "Записаться",
				onPrimaryActionLabelChange: () => {},
				clinicNameId: "cn",
				clinicPhoneId: "cp",
				clinicAddressId: "ca",
				welcomeTextId: "wt",
				primaryActionId: "pa",
			}),
		);
		assert.ok(html.includes("+7 (___) ___-__-__"), "плейсхолдер телефона обязан быть нейтральной маской");
		assert.ok(html.includes("г. ..., ул. ..., д. ..."), "плейсхолдер адреса обязан быть нейтральным");
		assert.equal(html.includes("Кутузовский"), false, "в форме шага 2 не должно быть адреса Кутузовского");
		assert.equal(html.includes("000-00-00"), false, "в форме шага 2 не должно быть телефона 000-00-00");
	});

	it("BotTestingStep предупреждает о пустых контактах перед скачиванием ZIP, но не блокирует кнопку", () => {
		const missingHtml = renderToStaticMarkup(
			React.createElement(BotTestingStep, {
				isBotRunningLive: false,
				isLaunching: false,
				activeChannel: "telegram",
				botUsername: "clinic_bot",
				liveNotice: null,
				clinicAddress: "",
				clinicPhone: "",
				onLaunchLiveBot: () => {},
				onDownloadZip: () => {},
				pluginBooking: true,
				pluginReminders: true,
				pluginReviews: false,
				pluginPriceFaq: true,
				pluginAdminChat: true,
				liveLeads: [],
			}),
		);
		assert.ok(
			missingHtml.includes('data-testid="bot-export-missing-contacts-warning"'),
			"при пустом адресе и телефоне обязано отображаться предупреждение перед скачиванием архива",
		);
		assert.equal(
			/<button[^>]*disabled(?:=""|\s|>)/.test(missingHtml),
			false,
			"кнопка скачивания ZIP и запуска не должна иметь атрибут disabled (мандат 8e)",
		);

		const filledHtml = renderToStaticMarkup(
			React.createElement(BotTestingStep, {
				isBotRunningLive: false,
				isLaunching: false,
				activeChannel: "telegram",
				botUsername: "clinic_bot",
				liveNotice: null,
				clinicAddress: "г. Казань, ул. Баумана, д. 1",
				clinicPhone: "+7 (843) 200-10-20",
				onLaunchLiveBot: () => {},
				onDownloadZip: () => {},
				pluginBooking: true,
				pluginReminders: true,
				pluginReviews: false,
				pluginPriceFaq: true,
				pluginAdminChat: true,
				liveLeads: [],
			}),
		);
		assert.equal(
			filledHtml.includes('data-testid="bot-export-missing-contacts-warning"'),
			false,
			"при заполненных адресе и телефоне предупреждение не должно мешать на экране",
		);
	});

	it("parseSavedBotConfigsPayload корректно гидратирует активные каналы и отбрасывает битый payload", () => {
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
	});

	it("BotTokenStep отображает баннер ошибки загрузки конфигураций с кнопкой Повторить", () => {
		const html = renderToStaticMarkup(
			React.createElement(BotTokenStep, {
				activeChannel: "telegram",
				onSelectChannel: () => {},
				botTokenInput: "",
				onBotTokenChange: () => {},
				showToken: false,
				onToggleShowToken: () => {},
				connectionStatus: "idle",
				statusMessage: "Токен не подключен.",
				onVerifyConnection: () => {},
				tokenInputId: "tok",
				configsLoadError: "Не удалось загрузить сохранённые настройки ботов.",
				onRetryLoadConfigs: () => {},
			}),
		);
		assert.ok(html.includes('data-testid="bot-configs-load-error"'));
		assert.ok(html.includes("Повторить"));
	});
});
