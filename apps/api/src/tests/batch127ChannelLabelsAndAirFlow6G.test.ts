/**
 * batch127ChannelLabelsAndAirFlow6G.test.ts
 *
 * Verifies Batch127 API changes:
 * 1. `formatBotChannelLabel` maps internal channel codes to human-readable RU labels
 *    while preserving unknown channel codes verbatim.
 * 2. `extractDentalProcedures` returns `"воздушно-абразивная полировка"` (zero `"Air-Flow"`)
 *    in the visible `name` field for A16.07.020 while preserving voice/text recognition of
 *    both `"air flow"` and `"air-flow"` inputs.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractDentalProcedures } from "../ai/grammar/anesthesiaAndProceduresParser.js";
import { formatBotChannelLabel } from "../services/bots/channelLabels.js";

describe("Batch127 — formatBotChannelLabel & Air-Flow Procedure Label (6G)", () => {
	it("1. formatBotChannelLabel maps all known messenger channels case-insensitively with trimming", () => {
		assert.equal(formatBotChannelLabel("whatsapp"), "WhatsApp");
		assert.equal(formatBotChannelLabel(" WHATSAPP "), "WhatsApp");
		assert.equal(formatBotChannelLabel("telegram"), "Telegram");
		assert.equal(formatBotChannelLabel("TeLeGrAm"), "Telegram");
		assert.equal(formatBotChannelLabel("vk"), "ВКонтакте");
		assert.equal(formatBotChannelLabel("VK"), "ВКонтакте");
		assert.equal(formatBotChannelLabel("max"), "MAX");
		assert.equal(formatBotChannelLabel("maxibot"), "MAX");
		assert.equal(formatBotChannelLabel("sms"), "SMS");
		assert.equal(formatBotChannelLabel("email"), "Email");
	});

	it("2. formatBotChannelLabel preserves unknown or empty channel values without crashing", () => {
		assert.equal(formatBotChannelLabel("custom_bridge"), "custom_bridge");
		assert.equal(formatBotChannelLabel(""), "");
	});

	it("3. extractDentalProcedures recognizes air flow / air-flow inputs and returns clean Russian name without Air-Flow brand", () => {
		for (const input of [
			"Проведена профгигиена air flow",
			"Ультразвук и air-flow всех зубов",
			"Снятие зубных отложений и скейлинг",
		]) {
			const matched = extractDentalProcedures(input);
			const hygiene = matched.find((item) => item.serviceCode === "A16.07.020");
			assert.ok(hygiene, `Expected A16.07.020 match for "${input}"`);
			assert.equal(
				hygiene.name.includes("воздушно-абразивная полировка"),
				true,
				`Expected Russian polishing term in "${hygiene.name}"`,
			);
			assert.equal(
				/air-?flow/i.test(hygiene.name),
				false,
				`Visible procedure name must not contain Air-Flow: "${hygiene.name}"`,
			);
		}
	});
});
