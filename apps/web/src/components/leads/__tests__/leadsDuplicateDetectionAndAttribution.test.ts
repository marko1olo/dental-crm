/**
 * leadsDuplicateDetectionAndAttribution.test.ts
 *
 * MANDATE 8e (Doctor Autonomy), MANDATE 8n (Solo Doctor / Small Clinic), MANDATE 8s (Anti-Bloat & Zero Mocks)
 *
 * Verifies:
 * 1. Marketing channels normalization: Avito, Yandex.Maps, MAX messenger.
 * 2. Drop reasons dictionary and mapping.
 * 3. Channel display names & badge colors for marketing attribution.
 * 4. Duplicate patient detection contract on Lead objects (existingPatient badge).
 * 5. Telephony marketing attribution for new channels (avito, yandex_maps, max).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	CHANNEL_BADGE_COLORS,
	CHANNEL_DISPLAY_NAMES,
	detectMarketingAttribution,
} from "../../telephony/telephonyAttribution.js";
import {
	LEAD_DROP_REASONS,
	normalizeMarketingChannel,
} from "../leadsFunnelTypes.js";

describe("1. Marketing Channels Normalization & Drop Reasons", () => {
	it("normalizes Avito variants to avito", () => {
		assert.equal(normalizeMarketingChannel("avito"), "avito");
		assert.equal(normalizeMarketingChannel("Авито"), "avito");
		assert.equal(normalizeMarketingChannel("avito_promo"), "avito");
	});

	it("normalizes Yandex Maps variants to yandex_maps", () => {
		assert.equal(normalizeMarketingChannel("yandex_maps"), "yandex_maps");
		assert.equal(normalizeMarketingChannel("яндекс.карты"), "yandex_maps");
		assert.equal(normalizeMarketingChannel("Яндекс Карты"), "yandex_maps");
		assert.equal(normalizeMarketingChannel("maps.yandex.ru"), "yandex_maps");
	});

	it("normalizes MAX messenger variants to max", () => {
		assert.equal(normalizeMarketingChannel("max"), "max");
		assert.equal(normalizeMarketingChannel("vk_max"), "max");
		assert.equal(normalizeMarketingChannel("мессенджер max"), "max");
	});

	it("contains canonical drop reasons for trash stage", () => {
		assert.ok(LEAD_DROP_REASONS.includes("Дорого"));
		assert.ok(LEAD_DROP_REASONS.includes("Далеко / Неудобная локация"));
		assert.ok(LEAD_DROP_REASONS.includes("Передумал / Неактуально"));
		assert.ok(LEAD_DROP_REASONS.includes("Дубль обращения"));
		assert.ok(LEAD_DROP_REASONS.includes("Другое"));
	});
});

describe("2. Telephony & Marketing Channel Attribution", () => {
	it("provides display names and badge colors for new channels", () => {
		assert.equal(CHANNEL_DISPLAY_NAMES.avito, "Авито");
		assert.equal(CHANNEL_DISPLAY_NAMES.yandex_maps, "Яндекс.Карты");
		assert.equal(CHANNEL_DISPLAY_NAMES.max, "Мессенджер MAX");

		assert.ok(CHANNEL_BADGE_COLORS.avito);
		assert.ok(CHANNEL_BADGE_COLORS.yandex_maps);
		assert.ok(CHANNEL_BADGE_COLORS.max);
	});

	it("detectMarketingAttribution detects avito, yandex_maps, max from UTM params", () => {
		const avitoRes = detectMarketingAttribution({ utm_source: "avito" });
		assert.equal(avitoRes.channel, "avito");
		assert.equal(avitoRes.channelLabel, "Авито");

		const yandexMapsRes = detectMarketingAttribution({
			utm_source: "yandex_maps",
		});
		assert.equal(yandexMapsRes.channel, "yandex_maps");
		assert.equal(yandexMapsRes.channelLabel, "Яндекс.Карты");

		const maxRes = detectMarketingAttribution({ utm_source: "vk_max" });
		assert.equal(maxRes.channel, "max");
		assert.equal(maxRes.channelLabel, "Мессенджер MAX");
	});

	it("detectMarketingAttribution detects advertising_channel overrides", () => {
		const res = detectMarketingAttribution({
			advertising_channel: "Авито контекст",
		});
		assert.equal(res.channel, "avito");
		assert.equal(res.channelLabel, "Авито");
	});
});

describe("3. Lead Existing Patient Duplicate Contract", () => {
	it("supports existingPatient property on Lead and preserves channel attribution for repeat caller", () => {
		const attribution = detectMarketingAttribution({ utm_source: "yandex_maps" });
		const leadWithPatient: import("../leadsFunnelTypes.js").Lead = {
			id: "lead-1",
			organizationId: "org-1",
			name: "Иван Иванов",
			phone: "+79991234567",
			status: "new",
			source: attribution.channel,
			createdAt: "2026-10-01T10:00:00.000Z",
			existingPatient: {
				id: "patient-123",
				fullName: "Иванов Иван Иванович",
			},
		};

		assert.equal(leadWithPatient.existingPatient?.id, "patient-123");
		assert.equal(leadWithPatient.existingPatient?.fullName, "Иванов Иван Иванович");
		assert.equal(normalizeMarketingChannel(leadWithPatient.source), "yandex_maps");

		const leadWithoutPatient: import("../leadsFunnelTypes.js").Lead = {
			id: "lead-2",
			organizationId: "org-1",
			name: "Новый Клиент",
			phone: "+79997654321",
			status: "new",
			source: normalizeMarketingChannel("avito"),
			createdAt: "2026-10-01T10:05:00.000Z",
			existingPatient: null,
		};

		assert.equal(leadWithoutPatient.existingPatient, null);
		assert.equal(leadWithoutPatient.source, "avito");
	});
});
