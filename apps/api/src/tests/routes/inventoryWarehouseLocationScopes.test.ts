import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
	inventoryQuery,
	mergeWarehouseLocationScopes,
	summarizeWarehouseLocationRows,
} from "../../db/inventoryQuery.js";

describe("Inventory Query Warehouse Location Scopes (DF-BUG-05)", () => {
	test("summarizeWarehouseLocationRows & mergeWarehouseLocationScopes split main vs chairside batches and fallback cleanly", async () => {
		const summaries = summarizeWarehouseLocationRows([
			{
				inventoryItemId: "item-split",
				warehouseId: "wh-main",
				warehouseName: "Главный склад",
				warehouseCode: "MAIN",
				warehouseIsDefault: true,
				totalRemaining: "15",
			},
			{
				inventoryItemId: "item-split",
				warehouseId: "wh-chair-1",
				warehouseName: "Кресло №1",
				warehouseCode: "CHAIR-1",
				warehouseIsDefault: false,
				totalRemaining: "5",
			},
			{
				inventoryItemId: "item-chair-only",
				warehouseId: "wh-chair-2",
				warehouseName: "Кресло №2",
				warehouseCode: "CHAIR-2",
				warehouseIsDefault: false,
				totalRemaining: "8",
			},
		]);

		const enriched = mergeWarehouseLocationScopes(
			[
				{ id: "item-split", stockQuantity: "20", currentQty: "20" },
				{ id: "item-chair-only", stockQuantity: "8", currentQty: "8" },
				{ id: "item-no-batches", stockQuantity: "12", currentQty: "12" },
			],
			summaries,
		);

		assert.equal(enriched.length, 3);
		assert.equal(enriched[0]?.locationScope, "both");
		assert.equal(enriched[0]?.mainStockQuantity, 15);
		assert.equal(enriched[0]?.chairsideStockQuantity, 5);
		assert.deepEqual(enriched[0]?.chairsideWarehouses, [
			{ warehouseId: "wh-chair-1", name: "Кресло №1", code: "CHAIR-1", qty: 5 },
		]);

		assert.equal(enriched[1]?.locationScope, "chairside");
		assert.equal(enriched[1]?.mainStockQuantity, 0);
		assert.equal(enriched[1]?.chairsideStockQuantity, 8);

		assert.equal(enriched[2]?.locationScope, "main");
		assert.equal(enriched[2]?.mainStockQuantity, 12);
		assert.equal(enriched[2]?.chairsideStockQuantity, 0);
		assert.deepEqual(enriched[2]?.chairsideWarehouses, []);

		const emptyAttached = await inventoryQuery.attachWarehouseLocationScopes(
			"00000000-0000-4000-8000-000000000099",
			[],
		);
		assert.deepEqual(emptyAttached, []);
	});
});
