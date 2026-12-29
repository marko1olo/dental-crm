/**
 * botStudioModal.test.tsx
 *
 * Unit tests for TelegramStudioModal, BotMessagePreviewCard (TelegramPhoneSimulator),
 * and botZipGenerator (DENTE Bot Studio UI Inquisitor Suite).
 */

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import { TelegramStudioModal } from "../features/settings-onboarding/sections/integrations/TelegramStudioModal";
import { BotMessagePreviewCard as TelegramPhoneSimulator } from "../features/settings-onboarding/sections/integrations/BotMessagePreviewCard";
import { CLINICAL_BOT_PRESETS } from "../features/settings-onboarding/sections/integrations/botPresets";
import { useAppStore } from "../store/appStore";
import {
	generateBotSourceEntries,
	buildZipArchive,
} from "../features/settings-onboarding/sections/integrations/botZipGenerator";

const originalClinicProfileDraft = useAppStore.getState().clinicProfileDraft;

afterEach(() => {
	useAppStore.setState({ clinicProfileDraft: originalClinicProfileDraft });
});

function computeCrc32(bytes: Uint8Array): number {
	let crc = 0xffffffff;
	for (const byte of bytes) {
		crc ^= byte;
		for (let bit = 0; bit < 8; bit++) {
			crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
		}
	}
	return (crc ^ 0xffffffff) >>> 0;
}

describe("BotStudioModal & Onboarding Suite", () => {
	it("TelegramStudioModal: does not render markup when isOpen is false", () => {
		const html = renderToStaticMarkup(
			<TelegramStudioModal isOpen={false} onClose={() => {}} />,
		);
		assert.strictEqual(html, "");
	});


	it("TelegramStudioModal: renders canonical bot studio dialog and export action when open", () => {
		const html = renderToStaticMarkup(
			<TelegramStudioModal isOpen={true} onClose={() => {}} initialChannel="telegram" />,
		);

		// Check modal accessibility attributes
		assert.ok(html.includes('role="dialog"'));
		assert.ok(html.includes('aria-modal="true"'));

		// Check canonical header and actions
		assert.ok(html.includes("Настройка сценариев и внешнего вида бота"));
		assert.ok(html.includes("Выгрузить архив бота"));
		assert.ok(html.includes("bot-modal-wizard-col"));
	});

	it("TelegramStudioModal: warns on empty clinicAddress/clinicPhone without disabling export and autofills from clinicProfileDraft", () => {
		useAppStore.setState({
			clinicProfileDraft: {
				...originalClinicProfileDraft,
				clinicName: "",
				address: "",
				phone: "",
			},
		});

		const missingHtml = renderToStaticMarkup(
			<TelegramStudioModal isOpen={true} onClose={() => {}} initialChannel="telegram" />,
		);
		assert.ok(missingHtml.includes('data-testid="bot-export-missing-contacts-warning"'));
		assert.ok(missingHtml.includes("адрес и телефон"));
		assert.equal(
			/<button[^>]*\sdisabled(?==|[\s>])/i.test(missingHtml),
			false,
			"Кнопка выгрузки архива не должна быть заблокирована при пустых контактах (8e)",
		);

		useAppStore.setState({
			clinicProfileDraft: {
				...originalClinicProfileDraft,
				clinicName: "Стоматология Восток",
				address: "г. Самара, ул. Ленина, д. 5",
				phone: "+7 (846) 200-10-20",
			},
		});
		const filledHtml = renderToStaticMarkup(
			<TelegramStudioModal isOpen={true} onClose={() => {}} initialChannel="telegram" />,
		);
		assert.equal(
			filledHtml.includes('data-testid="bot-export-missing-contacts-warning"'),
			false,
			"При заполненном профиле клиники предупреждение скрывается",
		);
		assert.ok(filledHtml.includes("Стоматология Восток"));
		assert.ok(filledHtml.includes("г. Самара, ул. Ленина, д. 5"));
		assert.ok(filledHtml.includes("+7 (846) 200-10-20"));

		// Explicit props must win over clinicProfileDraft (never overwrite caller values)
		const explicitHtml = renderToStaticMarkup(
			<TelegramStudioModal
				isOpen={true}
				onClose={() => {}}
				initialChannel="telegram"
				defaultClinicName="Свой заголовок"
				defaultClinicAddress="г. Пермь, ул. Мира, д. 12"
				defaultClinicPhone="+7 (342) 111-22-33"
			/>,
		);
		assert.ok(explicitHtml.includes("Свой заголовок"));
		assert.ok(explicitHtml.includes("г. Пермь, ул. Мира, д. 12"));
		assert.ok(explicitHtml.includes("+7 (342) 111-22-33"));
		assert.equal(explicitHtml.includes("Стоматология Восток"), false);
	});

	it("botZipGenerator: produces valid PKZIP byte headers and complete bot source package", () => {
		const entries = generateBotSourceEntries({
			channel: "telegram",
			clinicName: "DENTE VIP Clinic",
			clinicAddress: "ул. Примерная, 10",
			clinicPhone: "+7 (495) 000-00-01",
			botToken: "7123456789:AAH1bK_test_token",
			botUsername: "dente_vip_bot",
			welcomeText: "Добро пожаловать в DENTE VIP!",
			enabledPlugins: {
				onlineBooking: true,
				reminders: true,
				reviews: true,
				priceFaq: true,
				adminEscalation: true,
			},
		});

		// Check presence of essential autonomous package files
		const fileNames = entries.map((e) => e.name);
		assert.ok(fileNames.includes("package.json"));
		assert.ok(fileNames.includes(".env.example"));
		assert.ok(fileNames.includes("README.md"));
		assert.ok(fileNames.includes("Dockerfile"));
		assert.ok(fileNames.includes("index.js"));
		assert.ok(fileNames.includes("manifest.json"));

		// Build binary ZIP archive
		const zipBytes = buildZipArchive(entries);
		assert.strictEqual(zipBytes instanceof Uint8Array, true);
		assert.ok(zipBytes.length > 500);

		// Check standard PKZIP magic bytes PK\x03\x04 (0x50, 0x4B, 0x03, 0x04)
		assert.strictEqual(zipBytes[0], 0x50);
		assert.strictEqual(zipBytes[1], 0x4b);
		assert.strictEqual(zipBytes[2], 0x03);
		assert.strictEqual(zipBytes[3], 0x04);

		// Security & integrity invariants from canonical SSOT
		const envContent = String(entries.find((e) => e.name === ".env.example")?.content ?? "");
		assert.ok(!envContent.includes("7123456789:AAH1bK_test_token"));
		assert.ok(envContent.includes("BOT_TOKEN=***SET_IN_SECRET_VAULT***"));
		assert.match(envContent, /^CRM_SYNC_SECRET=dente_secret_[0-9a-f]{32}$/m);

		const manifest: unknown = JSON.parse(String(entries.find((e) => e.name === "manifest.json")?.content ?? "{}"));
		const exportedAt =
			typeof manifest === "object" && manifest !== null && "exportedAt" in manifest && typeof manifest.exportedAt === "string"
				? manifest.exportedAt
				: "";
		assert.ok(exportedAt.length > 0);
		assert.notStrictEqual(exportedAt, "2026-10-05T12:00:00Z");

		const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
		const firstNameLen = view.getUint16(26, true);
		const firstSize = view.getUint32(18, true);
		const firstCrc = view.getUint32(14, true);
		const firstData = zipBytes.subarray(30 + firstNameLen, 30 + firstNameLen + firstSize);
		assert.strictEqual(view.getUint16(6, true), 0x0800);
		assert.strictEqual(firstCrc, computeCrc32(firstData));
	});

	it("TelegramPhoneSimulator: correctly adapts to different channels (Telegram, VK, WhatsApp, MAX)", () => {
		const preset = CLINICAL_BOT_PRESETS.premium;

		// 1. Telegram
		const tgHtml = renderToStaticMarkup(
			<TelegramPhoneSimulator preset={preset} channel="telegram" clinicName="Клиника ДЕНТЕ" />,
		);
		assert.ok(tgHtml.includes('data-testid="bot-message-preview-card"'));
		assert.ok(tgHtml.includes("Telegram"));
		assert.ok(tgHtml.includes("Клиника ДЕНТЕ"));
		assert.ok(tgHtml.includes("Приветствие"));
		assert.ok(tgHtml.includes("Напоминание"));
		assert.ok(tgHtml.includes("Отзыв"));

		// 2. VK
		const vkHtml = renderToStaticMarkup(
			<TelegramPhoneSimulator preset={preset} channel="vk" />,
		);
		assert.ok(vkHtml.includes("ВКонтакте"));

		// 3. WhatsApp
		const waHtml = renderToStaticMarkup(
			<TelegramPhoneSimulator preset={preset} channel="whatsapp" />,
		);
		assert.ok(waHtml.includes("WhatsApp"));

		// 4. MAX
		const maxHtml = renderToStaticMarkup(
			<TelegramPhoneSimulator preset={preset} channel="max" />,
		);
		assert.ok(maxHtml.includes("MAX Мессенджер"));
		assert.ok(!maxHtml.includes("1С:Медицина"));
	});
});

