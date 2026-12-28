import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	parseInventoryItemUnitCostKopecks,
	useInventoryStore,
} from "../inventoryStore";

describe("inventoryStore — unitCostKopecks fidelity (PG18 contract)", () => {
	it("parses unitCostKopecks, pricePerUnitKopecks, and purchasePriceKopecks while distinguishing 0 from null/undefined", () => {
		assert.equal(parseInventoryItemUnitCostKopecks({ unitCostKopecks: 12345 }), 12345);
		assert.equal(parseInventoryItemUnitCostKopecks({ unitCostKopecks: "45050" }), 45050);
		assert.equal(parseInventoryItemUnitCostKopecks({ unitCostKopecks: 900n }), 900);
		assert.equal(parseInventoryItemUnitCostKopecks({ unitCostKopecks: 0 }), 0);
		assert.equal(parseInventoryItemUnitCostKopecks({ pricePerUnitKopecks: 67890 }), 67890);
		assert.equal(parseInventoryItemUnitCostKopecks({ unit_cost_kopecks: 32100 }), 32100);
		assert.equal(parseInventoryItemUnitCostKopecks({ purchasePriceKopecks: 11100 }), 11100);
		assert.equal(parseInventoryItemUnitCostKopecks({ unitCostKopecks: 0, unitCostRub: "85.50" }), 8550);
		assert.equal(parseInventoryItemUnitCostKopecks({ unitCostKopecks: null }), undefined);
		assert.equal(parseInventoryItemUnitCostKopecks({ unitCostKopecks: undefined }), undefined);
		assert.equal(parseInventoryItemUnitCostKopecks({}), undefined);
		assert.equal(parseInventoryItemUnitCostKopecks({ unitCostKopecks: -500 }), undefined);
		assert.equal(parseInventoryItemUnitCostKopecks({ unitCostKopecks: "12.5" }), undefined);
		assert.equal(parseInventoryItemUnitCostKopecks({ unitCostKopecks: "invalid" }), undefined);
		assert.equal(parseInventoryItemUnitCostKopecks({ unitCostKopecks: Number.NaN }), undefined);
	});

	it("fetchItems preserves unitCostKopecks-only rows and leaves null cost undefined instead of forging 0", async () => {
		useInventoryStore.getState().clearStore();
		const mockFetch: typeof fetch = async () =>
			new Response(
				JSON.stringify({
					data: [
						{
							id: "inv-kopecks-only",
							name: "Нанокомпозит светоотверждаемый",
							stockQuantity: "3.5",
							criticalThreshold: "1",
							unitCostKopecks: 145050,
							pricePerUnitKopecks: null,
						},
						{
							id: "inv-null-cost",
							name: "Гель без закупочной цены",
							stockQuantity: "0",
							criticalThreshold: "2",
							unitCostKopecks: null,
							pricePerUnitKopecks: null,
						},
						{
							id: "inv-explicit-zero",
							name: "Образец бесплатный",
							stockQuantity: "5",
							criticalThreshold: "0",
							unitCostKopecks: 0,
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);

		await useInventoryStore.getState().fetchItems("org-test-kopecks", mockFetch);
		const items = useInventoryStore.getState().items;
		assert.equal(items.length, 3);

		assert.equal(items[0]?.unitCostKopecks, 145050);
		assert.equal(items[0]?.unitCostRub, 1450.5);

		assert.equal(items[1]?.unitCostKopecks, undefined);
		assert.equal(items[1]?.unitCostRub, undefined);

		assert.equal(items[2]?.unitCostKopecks, 0);
		assert.equal(items[2]?.unitCostRub, 0);
	});

	it("fetchItems preserves missing/null/invalid criticalThreshold as null (never phantom 5 or 0)", async () => {
		useInventoryStore.getState().clearStore();
		const mockFetch: typeof fetch = async () =>
			new Response(
				JSON.stringify({
					data: [
						{ id: "t-null", name: "Null", stockQuantity: "2", criticalThreshold: null },
						{ id: "t-undef", name: "Undef", stockQuantity: "2" },
						{ id: "t-empty", name: "Empty", stockQuantity: "2", criticalThreshold: "" },
						{ id: "t-bad", name: "Bad", stockQuantity: "2", criticalThreshold: "abc" },
						{ id: "t-zero", name: "Zero", stockQuantity: "2", criticalThreshold: "0" },
						{ id: "t-pos", name: "Pos", stockQuantity: "2", criticalThreshold: "3" },
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);

		await useInventoryStore.getState().fetchItems("org-test-thresholds", mockFetch);
		const items = useInventoryStore.getState().items;
		assert.equal(items.length, 6);
		assert.equal(items[0]?.criticalThreshold, null);
		assert.equal(items[1]?.criticalThreshold, null);
		assert.equal(items[2]?.criticalThreshold, null);
		assert.equal(items[3]?.criticalThreshold, null);
		assert.equal(items[4]?.criticalThreshold, 0);
		assert.equal(items[5]?.criticalThreshold, 3);
	});
});
