import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { matchesLegacyStockSynonym } from "../inventoryItemMatcher.js";

describe("inventoryItemMatcher matchesLegacyStockSynonym", () => {
	it("NEVER matches suture material containing 'пол[игла]ктин' or 'атравматическая игла' to carpule needles", () => {
		assert.equal(
			matchesLegacyStockSynonym(
				"игла карпульная 30g евростандарт 25 мм",
				"игла карпульная 30g евростандарт 25 мм",
				"шовный материал рассасывающийся полиглактин 4-0 с атравматической иглой",
			),
			false,
		);
		assert.equal(
			matchesLegacyStockSynonym(
				"игла карпульная 30g",
				"игла карпульная 30g",
				"нить хирургическая пга 4-0 с иглой",
			),
			false,
		);
	});

	it("matches real carpule needles to carpule needles and separates endo irrigation needles", () => {
		assert.equal(
			matchesLegacyStockSynonym(
				"игла карпульная 30g евростандарт 25 мм",
				"игла карпульная 30g евростандарт 25 мм",
				"карпульная игла 0.3x21 мм",
			),
			true,
		);
		assert.equal(
			matchesLegacyStockSynonym(
				"игла карпульная 30g",
				"игла карпульная 30g",
				"игла эндодонтическая ирригационная 30g",
			),
			false,
		);
		assert.equal(
			matchesLegacyStockSynonym(
				"артикаин 4% 1:100 000",
				"артикаин 4% 1:100 000",
				"анестетик артикаиновый 4% с эпинефрином 1:100000 1.7 мл",
			),
			true,
		);
	});

	it("does NOT match brand substring 'filtek' across unrelated clinic items", () => {
		assert.equal(
			matchesLegacyStockSynonym(
				"композит filtek ultimate a2",
				"композит filtek ultimate a2",
				"композит filtek flowable a3",
			),
			false,
		);
	});
});
