/**
 * batch134ChannelPlaceholder6G.test.ts
 *
 * Verifies API `formatBotChannelPlaceholderName` uses human-readable labels
 * matching `apps/web/src/lib/channelLabels.ts`.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatBotChannelPlaceholderName } from "../services/bots/channelLabels.js";

describe("Batch134 — API formatBotChannelPlaceholderName (6G)", () => {
	it("builds human-readable fallback sender names for all known messenger channels", () => {
		assert.equal(formatBotChannelPlaceholderName("vk"), "ВКонтакте Пациент");
		assert.equal(formatBotChannelPlaceholderName("telegram"), "Telegram Пациент");
		assert.equal(formatBotChannelPlaceholderName("whatsapp"), "WhatsApp Пациент");
		assert.equal(formatBotChannelPlaceholderName("max"), "MAX Пациент");
		assert.equal(formatBotChannelPlaceholderName("maxibot"), "MAX Пациент");
		assert.equal(formatBotChannelPlaceholderName("sms"), "SMS Пациент");
		assert.equal(formatBotChannelPlaceholderName("email"), "Email Пациент");
	});

	it("preserves unknown channel codes verbatim before Пациент suffix", () => {
		assert.equal(formatBotChannelPlaceholderName("custom_bridge"), "custom_bridge Пациент");
	});
});
