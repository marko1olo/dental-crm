import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { WorldCurrencyCode } from "@dental/shared";
import { formatMinorUnitsForInput } from "../components/cashbox/cashRegisterCatalogData.js";
import { CashRegisterShiftSection } from "../components/cashbox/studioModules/CashRegisterShiftSection.js";

const noop = () => {};

function renderShift(
	currencyCode: WorldCurrencyCode,
	locale: string,
	countedCashInput: string,
	expectedCash: bigint,
	extra?: {
		readonly net?: bigint;
		readonly card?: bigint;
		readonly sbp?: bigint;
		readonly adv?: bigint;
	},
): string {
	return renderToStaticMarkup(
		React.createElement(CashRegisterShiftSection, {
			isShiftActive: true,
			isSubmitting: false,
			calculatedNetRevenueKopecks: extra?.net ?? expectedCash,
			initialCashDrawerKopecks: expectedCash,
			initialCardSumKopecks: extra?.card ?? 0n,
			initialSbpSumKopecks: extra?.sbp ?? 0n,
			initialAdvanceSumKopecks: extra?.adv ?? 0n,
			countedCashInput,
			setCountedCashInput: noop,
			onToggleShift: noop,
			currencyCode,
			locale,
		}),
	).replace(/[\u00A0\u202F]/g, " ");
}

describe("Batch513 (B502 catch): CashRegisterShiftSection multi-currency SSOT formatting & input precision", () => {
	it("1. Renders RUB with exact minor digits and matches spaced draft input", () => {
		const html = renderShift("RUB", "ru-RU", "15 000,50", 1_500_050n, {
			net: 2_500_050n,
			card: 500_000n,
			sbp: 300_000n,
			adv: 200_000n,
		});
		assert.ok(html.includes("25 000,50 ₽"), html);
		assert.ok(html.includes("15 000,50 ₽"), html);
		assert.ok(html.includes("5 000,00 ₽"), html);
		assert.ok(html.includes("3 000,00 ₽"), html);
		assert.ok(html.includes("2 000,00 ₽"), html);
		assert.ok(html.includes("Сходится ✓"), html);
		assert.ok(html.includes('inputMode="decimal"'), html);
	});

	it("2. Renders KWD (3 minor digits) without leaking ₽ and handles exact 0.005 diff", () => {
		const exactHtml = renderShift("KWD", "en-KW", "12.345", 12_345n);
		assert.equal(exactHtml.includes("₽"), false, "KWD must never render ruble sign");
		assert.ok(exactHtml.includes("12.345"), exactHtml);
		assert.ok(exactHtml.includes("Сходится ✓"), exactHtml);
		assert.ok(exactHtml.includes('inputMode="decimal"'), exactHtml);

		const shortageHtml = renderShift("KWD", "en-KW", "12.340", 12_345n);
		assert.ok(shortageHtml.includes("Расхождение: -"), shortageHtml);
		assert.ok(shortageHtml.includes("0.005"), shortageHtml);
		assert.equal(shortageHtml.includes("₽"), false);

		const invalidHtml = renderShift("KWD", "en-KW", "bad", 12_345n);
		assert.ok(invalidHtml.includes("12.345"), invalidHtml);
		assert.ok(invalidHtml.includes("Проверьте сумму"), invalidHtml);
	});

	it("3. Renders JPY (0 minor digits) with numeric inputMode and no decimals or ₽", () => {
		const html = renderShift("JPY", "ja-JP", "1500", 1_500n);
		assert.equal(html.includes("₽"), false, "JPY must never render ruble sign");
		assert.ok(html.includes('inputMode="numeric"'), html);
		assert.ok(html.includes("1,500"), html);
		assert.ok(html.includes("Сходится ✓"), html);

		const surplusHtml = renderShift("JPY", "ja-JP", "1550", 1_500n);
		assert.ok(surplusHtml.includes("Расхождение: +"), surplusHtml);
		assert.ok(surplusHtml.includes("50"), surplusHtml);
	});

	it("4. Renders UZS (display 0, storage 2 minor digits) without leaking ₽ and supports decimal draft", () => {
		const exactHtml = renderShift("UZS", "uz-Latn-UZ", "1500.50", 150_050n);
		assert.equal(exactHtml.includes("₽"), false, "UZS must never render ruble sign");
		assert.ok(exactHtml.includes('inputMode="decimal"'), exactHtml);
		assert.ok(exactHtml.includes("Сходится ✓"), exactHtml);

		const emptyHtml = renderShift("UZS", "uz-Latn-UZ", "", 150_000n);
		assert.ok(emptyHtml.includes("Ещё не пересчитано"), emptyHtml);
	});

	it("5. formatMinorUnitsForInput preserves BigInt precision above Number.MAX_SAFE_INTEGER across currencies", () => {
		const big = 9_007_199_254_740_993n;
		assert.equal(formatMinorUnitsForInput(big, "RUB"), "90071992547409.93");
		assert.equal(formatMinorUnitsForInput(big, "KWD"), "9007199254740.993");
		assert.equal(formatMinorUnitsForInput(big, "JPY"), "9007199254740993");
		assert.equal(formatMinorUnitsForInput(big, "UZS"), "90071992547409.93");
	});
});
