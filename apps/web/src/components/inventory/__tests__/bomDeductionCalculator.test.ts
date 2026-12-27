import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	normalizeRenderedServices804n,
	buildCabinetScopedStockMap,
} from "../deductionModules/bomDeductionCalculator.js";
import type { InventoryItem } from "../inventoryDataMappers.js";

describe("bomDeductionCalculator unit tests", () => {
	it("normalizes rendered services handling various input fields", () => {
		const normalized = normalizeRenderedServices804n([
			{ serviceCode: "A16.07.002", name: "Кариес", quantity: 1, toothNumber: 16 },
			{ code: "B01.003.004.005", title: "Анестезия", quantity: 2 },
		]);
		assert.equal(normalized.length, 2);
		assert.equal(normalized[0]?.serviceCode, "A16.07.002");
		assert.equal(normalized[0]?.toothNumber, 16);
		assert.equal(normalized[1]?.serviceCode, "B01.003.004.005");
		assert.equal(normalized[1]?.quantity, 2);
		assert.equal(normalized[1]?.toothNumber, null);
	});

	it("builds cabinet-scoped stock map correctly", () => {
		const mockItems: (InventoryItem & { cabinetId?: string; chairId?: string; locationId?: string })[] = [
			{
				id: "item-1",
				name: "Салфетки",
				stockQuantity: 50,
				criticalThreshold: 10,
				unitCostRub: "3",
				updatedAt: "2026-01-01",
				cabinetId: "cab-1",
			},
			{
				id: "item-2",
				name: "Перчатки",
				stockQuantity: 20,
				criticalThreshold: 5,
				unitCostRub: "10",
				updatedAt: "2026-01-01",
				cabinetId: "cab-2",
			},
		];

		const scopedStock = buildCabinetScopedStockMap(
			mockItems,
			undefined,
			{ cabinetId: "cab-1" },
		);

		assert.equal(scopedStock["item-1"], 50);
		assert.equal(scopedStock["item-2"], undefined);
	});
});
