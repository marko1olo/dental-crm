import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PriceItemEditModal } from "../components/settings/pricesTab/PriceItemEditModal.js";
import { StrictNumericDraftInput } from "../components/settings/StrictNumericDraftInput.js";
import { parseNonNegativeMajorDraft } from "../i18n/formatDisplayMoney.js";
import { normalizeRubAmountInput, validateRubAmountInput } from "../rubAmountInput.js";
import { money } from "../AppHelpers.js";

describe("ручной ввод цены услуги держит копейки", () => {
	it("рендерит текстовое поле цены с inputMode='decimal', пустым значением для новой услуги и без step", () => {
		const html = renderToStaticMarkup(
			React.createElement(PriceItemEditModal, {
				isOpen: true,
				isNew: true,
				priceRubInput: "",
				editServiceForm: {
					code: "",
					title: "",
					category: "therapy",
					specialty: "therapist",
					basePriceRub: 0,
					materialsCostRub: 0,
					durationMinutes: 30,
					warrantyMonths: 12,
				},
				onClose: () => {},
				onSave: () => {},
			}),
		);

		assert.ok(html.includes('id="service-price-input"'));
		assert.ok(html.includes('type="text"'));
		assert.ok(html.includes('inputMode="decimal"'));
		assert.equal(html.includes('type="number"'), false);
		assert.equal(/\bstep=/.test(html), false);
		assert.ok(html.includes('value=""'));
	});

	it("normalizeRubAmountInput сохраняет копейки при запятой, точке и пробелах разрядов", () => {
		assert.equal(normalizeRubAmountInput("1500,50"), 1500.5);
		assert.equal(normalizeRubAmountInput("1 500,50"), 1500.5);
		assert.equal(normalizeRubAmountInput("6850.25"), 6850.25);
		assert.equal(normalizeRubAmountInput("0,50"), 0.5);
		assert.equal(normalizeRubAmountInput("12.345"), null);
		assert.equal(normalizeRubAmountInput(""), null);
		assert.ok(validateRubAmountInput("0") !== null);
		assert.equal(validateRubAmountInput("1500,50"), null);
	});

	it("money форматирует копейки единообразно без потери нулей", () => {
		const formatted = money(1500.5);
		assert.ok(/1[\s\u00A0\u202F]?500,50\s*₽/.test(formatted), `Expected 1 500,50 ₽, got ${formatted}`);
	});

	it("PriceItemEditModal и StrictNumericDraftInput берут символ и minorUnitDigits из getCurrencySpec (KWD/UZS/JPY)", () => {
		const baseForm = {
			code: "SRV-1",
			title: "Консультация",
			category: "therapy" as const,
			specialty: "therapist" as const,
			basePriceRub: 0,
			materialsCostRub: 0,
			durationMinutes: 30,
			taxDeductible: true,
			active: true,
		};

		const kwdHtml = renderToStaticMarkup(
			React.createElement(PriceItemEditModal, {
				isOpen: true,
				isNew: true,
				currencyCode: "KWD",
				priceRubInput: "",
				editServiceForm: baseForm,
				setEditServiceForm: () => {},
				setPriceRubInput: () => {},
				onClose: () => {},
				onSave: () => {},
			}),
		);
		assert.ok(kwdHtml.includes("Цена (KWD)"));
		assert.ok(kwdHtml.includes("Себестоимость расходных материалов (KWD)"));
		assert.ok(kwdHtml.includes("12.345"));
		assert.ok(kwdHtml.includes('inputMode="decimal"'));
		assert.equal(kwdHtml.includes("₽"), false);

		const kwdDrawerHtml = renderToStaticMarkup(
			React.createElement(PriceItemEditModal, {
				isOpen: true,
				currencyCode: "KWD",
				editingItem: null,
				formTitle: "Консультация",
				formPriceRub: "12.345",
				formCostRub: "1.250",
				onClose: () => {},
				onSubmit: () => {},
			}),
		);
		assert.ok(kwdDrawerHtml.includes("Цена (KWD)"));
		assert.ok(kwdDrawerHtml.includes("Себестоимость расходных материалов (KWD)"));
		assert.equal(kwdDrawerHtml.includes("₽"), false);

		const uzsHtml = renderToStaticMarkup(
			React.createElement(PriceItemEditModal, {
				isOpen: true,
				isNew: true,
				currencyCode: "UZS",
				priceRubInput: "",
				editServiceForm: baseForm,
				setEditServiceForm: () => {},
				setPriceRubInput: () => {},
				onClose: () => {},
				onSave: () => {},
			}),
		);
		assert.ok(uzsHtml.includes("Цена (сўм)"));
		assert.ok(uzsHtml.includes("Себестоимость расходных материалов (сўм)"));
		assert.ok(uzsHtml.includes("Например: 1500"));
		assert.equal(uzsHtml.includes("1500,50"), false);
		assert.equal(uzsHtml.includes("₽"), false);

		const jpyHtml = renderToStaticMarkup(
			React.createElement(PriceItemEditModal, {
				isOpen: true,
				isNew: true,
				currencyCode: "JPY",
				priceRubInput: "",
				editServiceForm: baseForm,
				setEditServiceForm: () => {},
				setPriceRubInput: () => {},
				onClose: () => {},
				onSave: () => {},
			}),
		);
		assert.ok(jpyHtml.includes("Цена (¥)"));
		assert.ok(jpyHtml.includes('inputMode="numeric"'));
		assert.equal(jpyHtml.includes("₽"), false);

		const jpyCostInputHtml = renderToStaticMarkup(
			React.createElement(StrictNumericDraftInput, {
				mode: "rubles",
				currencyCode: "JPY",
				value: 500,
				onValidChange: () => {},
			}),
		);
		assert.ok(jpyCostInputHtml.includes('inputMode="numeric"'));

		assert.deepEqual(parseNonNegativeMajorDraft("12.345", "KWD"), {
			kind: "valid",
			minorUnits: 12345n,
			majorAmount: 12.345,
		});
		assert.deepEqual(parseNonNegativeMajorDraft("12.3456", "KWD"), { kind: "invalid" });
		assert.deepEqual(parseNonNegativeMajorDraft("1500.5", "JPY"), { kind: "invalid" });
		assert.deepEqual(parseNonNegativeMajorDraft("1500", "JPY"), {
			kind: "valid",
			minorUnits: 1500n,
			majorAmount: 1500,
		});
	});
});
