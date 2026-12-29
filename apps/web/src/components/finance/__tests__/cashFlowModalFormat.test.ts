import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MAX_SAFE_RUB_ABS } from "@dental/shared";
import { formatMoneyRu } from "../cashFlowModalModules/types";

describe("cashFlowModalModules formatMoneyRu SSOT", () => {
	it("formats exact rubles and kopecks using shared integer conversion", () => {
		assert.equal(formatMoneyRu(0), "0,00 ₽");
		assert.equal(formatMoneyRu(-0), "0,00 ₽");
		assert.equal(formatMoneyRu(1250.5), "1\u00a0250,50 ₽");
		assert.equal(formatMoneyRu(100000), "100\u00a0000,00 ₽");
		assert.equal(formatMoneyRu(-50.25), "−50,25 ₽");
		assert.equal(formatMoneyRu(0.1 + 0.2), "0,30 ₽");
		assert.equal(formatMoneyRu(19.995), "20,00 ₽");
	});

	it("returns 0,00 ₽ for non-finite values and amounts outside MAX_SAFE_RUB_ABS", () => {
		assert.equal(formatMoneyRu(Number.NaN), "0,00 ₽");
		assert.equal(formatMoneyRu(Number.POSITIVE_INFINITY), "0,00 ₽");
		assert.equal(formatMoneyRu(Number.NEGATIVE_INFINITY), "0,00 ₽");
		assert.equal(formatMoneyRu(MAX_SAFE_RUB_ABS), "90\u00a0071\u00a0992\u00a0547\u00a0409,00 ₽");
		assert.equal(formatMoneyRu(MAX_SAFE_RUB_ABS + 1), "0,00 ₽");
		assert.equal(formatMoneyRu(-(MAX_SAFE_RUB_ABS + 1)), "0,00 ₽");
	});
});
