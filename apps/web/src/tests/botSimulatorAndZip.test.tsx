/**
 * botSimulatorAndZip.test.tsx
 *
 * Unit tests for TelegramPhoneSimulator and botZipGenerator.
 */

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { BotMessagePreviewCard as TelegramPhoneSimulator } from "../components/settings/telegram/BotMessagePreviewCard";
import { CLINICAL_BOT_PRESETS } from "../components/settings/telegram/telegramBotPresets";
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
		expect(fileNames).toContain("package.json");
		expect(fileNames).toContain(".env.example");
		expect(fileNames).toContain("README.md");
		expect(fileNames).toContain("Dockerfile");
		expect(fileNames).toContain("index.js");
		expect(fileNames).toContain("manifest.json");

		const zipBytes = buildZipArchive(entries);
		expect(zipBytes instanceof Uint8Array).toBe(true);
		expect(zipBytes.length).toBeGreaterThan(500);

		// PKZIP magic bytes, UTF-8 flag (0x0800), real DOS date, and valid CRC-32 across all entries
		expect(zipBytes[0]).toBe(0x50);
		expect(zipBytes[1]).toBe(0x4b);
		expect(zipBytes[2]).toBe(0x03);
		expect(zipBytes[3]).toBe(0x04);

		const envEntry = String(entries.find((e) => e.name === ".env.example")?.content ?? "");
		expect(envEntry).not.toContain("7123456789:AAH1bK_test_token");
		expect(envEntry).toContain("BOT_TOKEN=***SET_IN_SECRET_VAULT***");
		expect(envEntry).toMatch(/^CRM_SYNC_SECRET=dente_secret_[0-9a-f]{32}$/m);

		const manifest: unknown = JSON.parse(String(entries.find((e) => e.name === "manifest.json")?.content ?? "{}"));
		const exportedAt =
			typeof manifest === "object" && manifest !== null && "exportedAt" in manifest && typeof manifest.exportedAt === "string"
				? manifest.exportedAt
				: "";
		expect(exportedAt.length).toBeGreaterThan(0);
		expect(exportedAt).not.toBe("2026-10-05T12:00:00Z");

		const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
		const decoder = new TextDecoder();
		let offset = 0;
		const parsedNames: string[] = [];
		const hardcoded20261005 = ((2026 - 1980) << 9) | (10 << 5) | 5;
		while (offset + 4 <= zipBytes.length && view.getUint32(offset, true) === 0x04034b50) {
			expect(view.getUint16(offset + 6, true)).toBe(0x0800);
			expect(view.getUint16(offset + 12, true)).not.toBe(hardcoded20261005);
			const expectedCrc = view.getUint32(offset + 14, true);
			const size = view.getUint32(offset + 18, true);
			const nameLen = view.getUint16(offset + 26, true);
			const extraLen = view.getUint16(offset + 28, true);
			const nameStart = offset + 30;
			const dataStart = nameStart + nameLen + extraLen;
			const data = zipBytes.subarray(dataStart, dataStart + size);
			parsedNames.push(decoder.decode(zipBytes.subarray(nameStart, nameStart + nameLen)));
			expect(expectedCrc).toBe(ieeeCrc32(data));
			offset = dataStart + size;
		}
		expect(parsedNames).toEqual(fileNames);
		// Verify central directory UTF-8 flags and EOCD signature
		let cdOffset = offset;
		let cdCount = 0;
		while (cdOffset + 4 <= zipBytes.length && view.getUint32(cdOffset, true) === 0x02014b50) {
			expect(view.getUint16(cdOffset + 8, true)).toBe(0x0800);
			expect(view.getUint16(cdOffset + 14, true)).not.toBe(hardcoded20261005);
			const cdNameLen = view.getUint16(cdOffset + 28, true);
			const cdExtraLen = view.getUint16(cdOffset + 30, true);
			const cdCommentLen = view.getUint16(cdOffset + 32, true);
			cdOffset += 46 + cdNameLen + cdExtraLen + cdCommentLen;
			cdCount += 1;
		}
		expect(cdCount).toBe(fileNames.length);
		expect(view.getUint32(cdOffset, true)).toBe(0x06054b50);
	});

	it("TelegramPhoneSimulator: correctly adapts to different channels", () => {
		const preset = CLINICAL_BOT_PRESETS.premium;

		const tgHtml = renderToStaticMarkup(
			<TelegramPhoneSimulator preset={preset} channel="telegram" />,
		);
		expect(tgHtml).toContain("channel-telegram");
		expect(tgHtml).toContain("header-telegram");

		const vkHtml = renderToStaticMarkup(
			<TelegramPhoneSimulator preset={preset} channel="vk" />,
		);
		expect(vkHtml).toContain("channel-vk");
		expect(vkHtml).toContain("сообщество онлайн");

		const waHtml = renderToStaticMarkup(
			<TelegramPhoneSimulator preset={preset} channel="whatsapp" />,
		);
		expect(waHtml).toContain("channel-whatsapp");
		expect(waHtml).toContain("официальный бизнес-аккаунт");

		const bookingHtml = renderToStaticMarkup(
			<TelegramPhoneSimulator preset={preset} channel="telegram" previewScreenId="booking" />,
		);
		expect(bookingHtml).toContain("Онлайн-запись на приём");

		const remindersHtml = renderToStaticMarkup(
			<TelegramPhoneSimulator preset={preset} channel="telegram" previewScreenId="reminders" />,
		);
		expect(remindersHtml).toContain("Напоминание о визите");
		expect(remindersHtml).toContain("Да, я буду (Подтвердить)");

		const reviewsHtml = renderToStaticMarkup(
			<TelegramPhoneSimulator preset={preset} channel="telegram" previewScreenId="reviews" />,
		);
		expect(reviewsHtml).toContain("Яндекс.Карты");
		expect(reviewsHtml).toContain("2ГИС");
	});
});
