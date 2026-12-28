import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { InventoryStockTable, type WarehouseStockItem } from "../WarehouseStockTable.js";
import { inventoryItemFromServer } from "../inventoryDataMappers.js";

describe("FEFO Smart Anesthesia & Expiry Traffic Light: Table Rendering", () => {
	const testItems: readonly WarehouseStockItem[] = [
		{
			id: "item-green",
			name: "Артикаин 1:100 000 (Ультракаин Д-С Форте)",
			stockQuantity: 120,
			criticalThreshold: 20,
			unitCostRub: "95.00",
			unit: "карп.",
			sku: "ART-100K",
			lotNumber: "LOT-GREEN-2028",
			expirationDate: "2028-12-31",
			updatedAt: "2026-09-24T12:00:00.000Z",
		},
		{
			id: "item-amber",
			name: "Септанест 1:100 000",
			stockQuantity: 15,
			criticalThreshold: 10,
			unitCostRub: "92.00",
			unit: "карп.",
			sku: "SEPT-100K",
			lotNumber: "LOT-SOON-OCT",
			expirationDate: new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10),
			updatedAt: "2026-09-24T12:00:00.000Z",
		},
		{
			id: "item-red",
			name: "Мепивакаин (Скандонест 3% чистый)",
			stockQuantity: 8,
			criticalThreshold: 5,
			unitCostRub: "115.00",
			unit: "карп.",
			sku: "SCAND-EXP",
			lotNumber: "LOT-EXPIRED-AUG",
			expirationDate: "2026-08-01",
			updatedAt: "2026-09-24T12:00:00.000Z",
		},
		{
			id: "item-overdraft",
			name: "Игла карпульная 30G 0.3x21мм",
			stockQuantity: 0,
			criticalThreshold: 50,
			unitCostRub: "12.00",
			unit: "шт.",
			sku: "NDL-30G",
			lotNumber: "LOT-NDL",
			expirationDate: "2028-06-30",
			updatedAt: "2026-09-24T12:00:00.000Z",
		},
	];

	it("renders table with traffic light badges for each shelf life state", () => {
		const html = renderToString(<InventoryStockTable items={testItems} />);

		assert.ok(html.includes("stock-row-item-green"), "Must render green item row");
		assert.ok(html.includes("stock-row-item-amber"), "Must render amber item row");
		assert.ok(html.includes("stock-row-item-red"), "Must render red item row");
		assert.ok(html.includes("stock-row-item-overdraft"), "Must render overdraft item row");

		assert.ok(
			html.includes("Срок в норме (&gt; 6 мес)") || html.includes("Срок в норме (> 6 мес)"),
			"Green badge text must be present",
		);
		assert.ok(
			html.includes("Истекает скоро"),
			"Amber badge text must be present",
		);
		assert.ok(html.includes("Просрочено — отпуск заблокирован"), "Red badge text must be present");
	});

	it("renders 1-click SanPiN disposal act button on expired item", () => {
		const html = renderToString(<InventoryStockTable items={testItems} />);

		assert.ok(
			html.includes('data-testid="btn-sanpin-disposal-act-item-red"'),
			"Must render SanPiN disposal act button for expired item",
		);
		assert.ok(
			html.includes("Акт утилизации СанПиН 3.3686-21") || html.includes("Акт утилизации"),
			"Button must display SanPiN disposal text",
		);
	});

	it("displays soft overdraft badge inside qty column without pushing price column and allows deduction (Mandate 8n)", () => {
		const html = renderToString(<InventoryStockTable items={testItems} />);
		const plain = html.replace(/<!--.*?-->/g, "");

		const badgeMarker = 'data-testid="soft-overdraft-badge-item-overdraft"';
		assert.ok(
			plain.includes(badgeMarker),
			"Must display soft overdraft badge for zero stock item",
		);
		assert.ok(
			plain.includes("Остаток 0 · можно в минус"),
			"Must display unified non-blocking deficit label without parens",
		);
		assert.equal(/овердрафт/i.test(plain), false, "Must not leak 'овердрафт' jargon in visible UI");
		assert.equal(plain.includes("Остаток 0 (списание в минус)"), false, "Old parenthesized text must be replaced");

		const rowStart = plain.indexOf('data-testid="stock-row-item-overdraft"');
		const badgeIdx = plain.indexOf(badgeMarker, rowStart);
		const priceIdx = plain.indexOf('title="Себестоимость за единицу"', rowStart);
		assert.ok(rowStart >= 0 && badgeIdx > rowStart && priceIdx > badgeIdx, "Zero-stock badge must sit inside qty cell BEFORE price/actions cell");

		assert.ok(
			plain.includes("Списать (с дефицитом)") ||
				plain.includes("Списать (Овердрафт)"),
			"Deduction button must allow deficit deduction",
		);
	});

	it("never invents phantom minStock 5 when criticalThreshold is missing or corrupted", () => {
		const html = renderToString(
			<InventoryStockTable
				items={[
					{
						id: "item-no-threshold",
						name: "Цемент тестовый без порога",
						stockQuantity: 3,
						unit: "г",
						sku: "CEM-1",
						unitCostRub: "100.00",
					},
					{
						id: "item-zero-threshold",
						name: "Бонд тестовый с порогом 0",
						stockQuantity: 3,
						criticalThreshold: 0,
						unit: "фл.",
						sku: "BND-0",
						unitCostRub: "200.00",
					},
				]}
			/>,
		);
		const plain = html.replace(/<!--.*?-->/g, "");
		assert.ok(plain.includes("Мало на складе</span><span class=\"text-xl font-bold tabular-nums text-[var(--ink-muted)]\">0 поз."));
		assert.equal(plain.includes("Мало на складе</span><span class=\"text-xl font-bold tabular-nums text-[var(--warn-fg)]\">1 поз."), false);
		assert.ok(plain.includes("не задан"), "Mobile card must show 'не задан' instead of phantom 5");
		assert.equal(plain.includes("Мин. запас: 5 г"), false);
		assert.equal(plain.includes(">Мало<"), false);
	});

	it("keeps desktop, mobile, and KPI low-stock counts consistent for zero stock, negative stock, and active threshold", () => {
		const html = renderToString(
			<InventoryStockTable
				items={[
					{
						id: "item-zero-with-threshold",
						name: "Позиция с нулём и порогом",
						stockQuantity: 0,
						criticalThreshold: 50,
						unit: "шт.",
						sku: "ZERO-50",
						unitCostRub: "100.00",
					},
					{
						id: "item-low-active",
						name: "Позиция ниже порога",
						stockQuantity: 2,
						criticalThreshold: 3,
						unit: "шт.",
						sku: "LOW-3",
						unitCostRub: "100.00",
					},
					{
						id: "item-negative",
						name: "Позиция в минусе",
						stockQuantity: -1,
						criticalThreshold: 3,
						unit: "шт.",
						sku: "NEG-1",
						unitCostRub: "100.00",
					},
				]}
			/>,
		);
		const plain = html.replace(/<!--.*?-->/g, "");
		assert.ok(plain.includes("Мало на складе</span><span class=\"text-xl font-bold tabular-nums text-[var(--warn-fg)]\">1 поз."));
		assert.ok(plain.includes("Отрицательный остаток</span><span class=\"text-xl font-bold tabular-nums text-[var(--warn-fg)]\">1 поз."));
		assert.equal(plain.includes("Мало (0)"), false, "Mobile card must not show Мало (0) for zero stock");
		assert.ok(plain.includes("Остаток 0 · можно в минус"));
		assert.ok(plain.includes("Минус (-1)"));
	});

	it("renders server payload with null criticalThreshold end-to-end as not-set (never 0 or Мало)", () => {
		const mapped = inventoryItemFromServer({
			id: "api-null-zero",
			name: "Материал с API без порога",
			stockQuantity: "0",
			criticalThreshold: null,
			unit: "шт.",
			sku: "API-NULL-0",
			unitCostKopecks: 15000,
		});
		assert.equal(mapped.criticalThreshold, null);
		const html = renderToString(<InventoryStockTable items={[mapped]} />);
		const plain = html.replace(/<!--.*?-->/g, "");
		assert.ok(plain.includes("Мало на складе</span><span class=\"text-xl font-bold tabular-nums text-[var(--ink-muted)]\">0 поз."));
		assert.ok(plain.includes("Мин. запас: не задан"));
		assert.equal(plain.includes("Мин. запас: 0 шт."), false);
		assert.ok(plain.includes("Остаток 0 · можно в минус"));
	});
});
