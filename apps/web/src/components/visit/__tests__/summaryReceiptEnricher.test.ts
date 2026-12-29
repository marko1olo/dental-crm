import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildEnrichedReceiptItems } from "../summaryModal/summaryReceiptEnricher.js";

describe("buildEnrichedReceiptItems", () => {
	it("не подставляет фантомный код A16.07.002.001, если у услуги нет кода", () => {
		const items = buildEnrichedReceiptItems([
			{
				id: "svc-1",
				title: "Консультация врача",
				unitPriceRub: 1500,
				quantity: 1,
			},
			{
				id: "svc-2",
				name: "Снимок",
				code804n: "   ",
				code: "   ",
				priceRub: 800,
			},
		]);

		assert.equal(items.length, 2);
		assert.equal(items[0]?.code804n, "");
		assert.equal(items[1]?.code804n, "");
		assert.equal(items[0]?.amountRub, 1500);
		assert.equal(items[1]?.amountRub, 800);
		assert.equal(items[0]?.toothNumber, undefined);
	});

	it("сохраняет явный code804n и падает только на code услуги, а не на чужой код", () => {
		const items = buildEnrichedReceiptItems(
			[
				{
					id: "svc-explicit",
					name: "Снятие оттиска",
					code804n: " A02.07.010 ",
					code: "LEGACY",
					priceRub: 1200,
					quantity: 2,
					discountRub: 200,
					totalRub: 2200,
					toothNumber: "16",
				},
				{
					id: "svc-fallback-code",
					serviceName: "Удаление зуба",
					code: " A16.07.001 ",
					price: 5000,
				},
			],
			26,
		);

		assert.equal(items[0]?.code804n, "A02.07.010");
		assert.equal(items[0]?.toothNumber, 16);
		assert.equal(items[0]?.discountRub, 200);
		assert.equal(items[0]?.amountRub, 2200);
		assert.equal(items[1]?.code804n, "A16.07.001");
		assert.equal(items[1]?.toothNumber, 26);
		assert.equal(items[1]?.name, "Удаление зуба");
		assert.equal(items[1]?.amountRub, 5000);
	});

	it("не возвращает NaN для некорректного зуба, цены, количества и скидки", () => {
		const items = buildEnrichedReceiptItems(
			[
				{
					title: "Осмотр",
					toothNumber: "верхняя челюсть",
					unitPriceRub: "bad",
					quantity: 0,
					discountRub: "bad",
					totalRub: "bad",
				},
			],
			Number.NaN,
		);

		assert.equal(items[0]?.toothNumber, undefined);
		assert.equal(items[0]?.priceRub, 0);
		assert.equal(items[0]?.quantity, 1);
		assert.equal(items[0]?.discountRub, 0);
		assert.equal(items[0]?.amountRub, 0);
	});
});
