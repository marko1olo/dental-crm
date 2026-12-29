/**
 * botSimulatorAndZip.test.tsx
 *
 * Unit tests for TelegramPhoneSimulator and botZipGenerator.
 */

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { BotMessagePreviewCard as TelegramPhoneSimulator } from "../features/settings-onboarding/sections/integrations/BotMessagePreviewCard";
import { CLINICAL_BOT_PRESETS } from "../features/settings-onboarding/sections/integrations/botPresets";
import {
	generateBotSourceEntries,
	buildZipArchive,
} from "../features/settings-onboarding/sections/integrations/botZipGenerator";

function ieeeCrc32(bytes: Uint8Array): number {
	let crc = 0xffffffff;
	for (const byte of bytes) {
		crc ^= byte;
		for (let bit = 0; bit < 8; bit++) {
			crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
		}
	}
	return (crc ^ 0xffffffff) >>> 0;
}

describe("BotSimulator & botZipGenerator Suite", () => {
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

		const fileNames = entries.map((e) => e.name);
		assert.ok(fileNames.includes("package.json"));
		assert.ok(fileNames.includes(".env.example"));
		assert.ok(fileNames.includes("README.md"));
		assert.ok(fileNames.includes("Dockerfile"));
		assert.ok(fileNames.includes("index.js"));
		assert.ok(fileNames.includes("manifest.json"));

		const zipBytes = buildZipArchive(entries);
		assert.strictEqual(zipBytes instanceof Uint8Array, true);
		assert.ok(zipBytes.length > 500);

		// PKZIP magic bytes, UTF-8 flag (0x0800), real DOS date, and valid CRC-32 across all entries
		assert.strictEqual(zipBytes[0], 0x50);
		assert.strictEqual(zipBytes[1], 0x4b);
		assert.strictEqual(zipBytes[2], 0x03);
		assert.strictEqual(zipBytes[3], 0x04);

		const envEntry = String(entries.find((e) => e.name === ".env.example")?.content ?? "");
		assert.ok(!envEntry.includes("7123456789:AAH1bK_test_token"));
		assert.ok(envEntry.includes("BOT_TOKEN=***SET_IN_SECRET_VAULT***"));
		assert.match(envEntry, /^CRM_SYNC_SECRET=dente_secret_[0-9a-f]{32}$/m);

		const manifest: unknown = JSON.parse(String(entries.find((e) => e.name === "manifest.json")?.content ?? "{}"));
		const exportedAt =
			typeof manifest === "object" && manifest !== null && "exportedAt" in manifest && typeof manifest.exportedAt === "string"
				? manifest.exportedAt
				: "";
		assert.ok(exportedAt.length > 0);
		assert.notStrictEqual(exportedAt, "2026-10-05T12:00:00Z");

		const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
		const decoder = new TextDecoder();
		let offset = 0;
		const parsedNames: string[] = [];
		const hardcoded20261005 = ((2026 - 1980) << 9) | (10 << 5) | 5;
		while (offset + 4 <= zipBytes.length && view.getUint32(offset, true) === 0x04034b50) {
			assert.strictEqual(view.getUint16(offset + 6, true), 0x0800);
			assert.notStrictEqual(view.getUint16(offset + 12, true), hardcoded20261005);
			const expectedCrc = view.getUint32(offset + 14, true);
			const size = view.getUint32(offset + 18, true);
			const nameLen = view.getUint16(offset + 26, true);
			const extraLen = view.getUint16(offset + 28, true);
			const nameStart = offset + 30;
			const dataStart = nameStart + nameLen + extraLen;
			const data = zipBytes.subarray(dataStart, dataStart + size);
			parsedNames.push(decoder.decode(zipBytes.subarray(nameStart, nameStart + nameLen)));
			assert.strictEqual(expectedCrc, ieeeCrc32(data));
			offset = dataStart + size;
		}
		assert.deepStrictEqual(parsedNames, fileNames);
		// Verify central directory UTF-8 flags and EOCD signature
		let cdOffset = offset;
		let cdCount = 0;
		while (cdOffset + 4 <= zipBytes.length && view.getUint32(cdOffset, true) === 0x02014b50) {
			assert.strictEqual(view.getUint16(cdOffset + 8, true), 0x0800);
			assert.notStrictEqual(view.getUint16(cdOffset + 14, true), hardcoded20261005);
			const cdNameLen = view.getUint16(cdOffset + 28, true);
			const cdExtraLen = view.getUint16(cdOffset + 30, true);
			const cdCommentLen = view.getUint16(cdOffset + 32, true);
			cdOffset += 46 + cdNameLen + cdExtraLen + cdCommentLen;
			cdCount += 1;
		}
		assert.strictEqual(cdCount, fileNames.length);
		assert.strictEqual(view.getUint32(cdOffset, true), 0x06054b50);
	});

	it("TelegramPhoneSimulator: correctly adapts to different channels", () => {
		const preset = CLINICAL_BOT_PRESETS.premium;

		const tgHtml = renderToStaticMarkup(
			<TelegramPhoneSimulator preset={preset} channel="telegram" clinicName="Клиника ДЕНТЕ" />,
		);
		assert.ok(tgHtml.includes('data-testid="bot-message-preview-card"'));
		assert.ok(tgHtml.includes("Telegram"));
		assert.ok(tgHtml.includes("Клиника ДЕНТЕ"));
		assert.ok(tgHtml.includes("Приветствие"));
		assert.ok(tgHtml.includes("Напоминание"));
		assert.ok(tgHtml.includes("Отзыв"));
		assert.ok(tgHtml.includes("Запись к куратору"));

		const vkHtml = renderToStaticMarkup(
			<TelegramPhoneSimulator preset={preset} channel="vk" />,
		);
		assert.ok(vkHtml.includes("ВКонтакте"));

		const waHtml = renderToStaticMarkup(
			<TelegramPhoneSimulator preset={preset} channel="whatsapp" />,
		);
		assert.ok(waHtml.includes("WhatsApp"));

		const maxHtml = renderToStaticMarkup(
			<TelegramPhoneSimulator preset={preset} channel="max" />,
		);
		assert.ok(maxHtml.includes("MAX Мессенджер"));
		assert.ok(!maxHtml.includes("1С:Медицина"));
	});
});
