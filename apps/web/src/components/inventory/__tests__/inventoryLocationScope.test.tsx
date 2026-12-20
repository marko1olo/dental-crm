import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Chair } from "@dental/shared";
import { InventoryView } from "../../InventoryView.js";
import { inventoryItemFromServer } from "../inventoryDataMappers.js";
import {
	InventoryLocationScopeBar,
	InventoryScopedEmptyState,
} from "../viewModules/InventoryLocationScopeBar.js";
import {
	filterInventoryItemsByLocationScope,
	summarizeLocationScopeCounts,
} from "../viewModules/useInventoryLocationScope.js";

function makeChair(overrides: Partial<Chair> & Pick<Chair, "id" | "name">): Chair {
	return {
		organizationId: "00000000-0000-4000-8000-000000000001",
		room: "Каб. 1",
		color: null,
		specialization: null,
		active: true,
		hasXraySensor: false,
		hasMicroscope: false,
		hasSurgeryKit: false,
		notes: null,
		...overrides,
	};
}

describe("DF-BUG-05: Intra-clinic inventory scope (Main vs Chairside vs All)", () => {
	it("inventoryItemFromServer parses warehouse breakdown fields cleanly", () => {
		const mapped = inventoryItemFromServer({
			id: "item-1",
			name: "Артикаин 1:100 000",
			stockQuantity: 35,
			criticalThreshold: 10,
			unitCostKopecks: 4200,
			locationScope: "both",
			mainStockQuantity: 25,
			chairsideStockQuantity: 10,
			chairsideWarehouses: [
				{ warehouseId: "wh-c1", name: "Кресло №1", code: "CHAIR-1", qty: 6 },
				{ warehouseId: "wh-c2", name: "Кресло №2", code: "CHAIR-2", qty: 4 },
			],
			updatedAt: "2026-12-20T10:00:00.000Z",
		});

		assert.equal(mapped.locationScope, "both");
		assert.equal(mapped.mainStockQuantity, 25);
		assert.equal(mapped.chairsideStockQuantity, 10);
		assert.equal(mapped.chairsideWarehouses?.length, 2);
		assert.equal(mapped.chairsideWarehouses?.[0]?.warehouseId, "wh-c1");
		assert.equal(mapped.chairsideWarehouses?.[1]?.qty, 4);
	});

	it("filters items accurately across all, main, chairside, and specific chair without mutating quantities", () => {
		const chair1 = makeChair({
			id: "chair-1",
			name: "Кресло №1",
			room: "Каб. 1",
		});
		const chair2 = makeChair({
			id: "chair-2",
			name: "Кресло №2",
			room: "Каб. 2",
		});

		const splitItem = inventoryItemFromServer({
			id: "it-split",
			name: "Перчатки нитриловые M",
			stockQuantity: 30,
			criticalThreshold: 5,
			locationScope: "both",
			mainStockQuantity: 20,
			chairsideStockQuantity: 10,
			chairsideWarehouses: [
				{ warehouseId: "wh-1", name: "Склад Кресло №1", code: "CAB-1", qty: 7 },
				{ warehouseId: "wh-2", name: "Склад Кресло №2", code: "CAB-2", qty: 3 },
			],
			updatedAt: "2026-12-20T10:00:00.000Z",
		});

		const mainOnlyItem = inventoryItemFromServer({
			id: "it-main",
			name: "Имплантат 4.0×10",
			stockQuantity: 12,
			criticalThreshold: 2,
			locationScope: "main",
			mainStockQuantity: 12,
			chairsideStockQuantity: 0,
			updatedAt: "2026-12-20T10:00:00.000Z",
		});

		const chairOnlyItem = inventoryItemFromServer({
			id: "it-chair",
			name: "Гель для протравливания",
			stockQuantity: 4,
			criticalThreshold: 1,
			locationScope: "chairside",
			mainStockQuantity: 0,
			chairsideStockQuantity: 4,
			chairId: "chair-2",
			updatedAt: "2026-12-20T10:00:00.000Z",
		});

		const allItems = [splitItem, mainOnlyItem, chairOnlyItem];
		const counts = summarizeLocationScopeCounts(allItems);
		assert.equal(counts.allCount, 3);
		assert.equal(counts.mainCount, 2);
		assert.equal(counts.chairsideCount, 2);

		const mainFiltered = filterInventoryItemsByLocationScope(allItems, "main");
		assert.deepEqual(
			mainFiltered.map((i) => ({ id: i.id, qty: i.stockQuantity })),
			[
				{ id: "it-split", qty: 20 },
				{ id: "it-main", qty: 12 },
			],
		);

		const chairFiltered = filterInventoryItemsByLocationScope(allItems, "chairside");
		assert.deepEqual(
			chairFiltered.map((i) => ({ id: i.id, qty: i.stockQuantity })),
			[
				{ id: "it-split", qty: 10 },
				{ id: "it-chair", qty: 4 },
			],
		);

		const chair2Filtered = filterInventoryItemsByLocationScope(
			allItems,
			"chairside",
			"chair-2",
			[chair1, chair2],
		);
		assert.deepEqual(
			chair2Filtered.map((i) => ({ id: i.id, qty: i.stockQuantity })),
			[
				{ id: "it-split", qty: 3 },
				{ id: "it-chair", qty: 4 },
			],
		);

		// Ghost chair protection: deactivated/removed chair falls back to all chairside stock instead of dead-end []
		const deactivatedChair2 = { ...chair2, active: false };
		const ghostChairFallback = filterInventoryItemsByLocationScope(
			allItems,
			"chairside",
			"chair-2",
			[chair1, deactivatedChair2],
		);
		assert.deepEqual(
			ghostChairFallback.map((i) => ({ id: i.id, qty: i.stockQuantity })),
			[
				{ id: "it-split", qty: 10 },
				{ id: "it-chair", qty: 4 },
			],
		);
	});

	it("renders InventoryLocationScopeBar and InventoryScopedEmptyState with mobile touch >= 44px and reset CTA", () => {
		const chairs = [
			makeChair({ id: "chair-1", name: "Кресло №1", room: "Каб. 1" }),
			makeChair({ id: "chair-2", name: "Кресло №2", room: "Каб. 2" }),
		];
		const barHtml = renderToStaticMarkup(
			<InventoryLocationScopeBar
				locationScope="chairside"
				onChangeLocationScope={() => {}}
				counts={{ allCount: 5, mainCount: 3, chairsideCount: 2, hasAnyChairsideStock: true }}
				chairs={chairs}
				selectedChairId="all"
				onChangeSelectedChairId={() => {}}
				showChairSelector={true}
			/>,
		);

		assert.ok(barHtml.includes('data-testid="inventory-location-scope-bar"'));
		assert.ok(barHtml.includes("max-md:min-h-[44px]"));
		assert.ok(barHtml.includes("Весь запас"));
		assert.ok(barHtml.includes("Главный склад"));
		assert.ok(barHtml.includes("У кресел"));
		assert.ok(barHtml.includes('data-testid="inventory-chair-filter-select"'));
		assert.equal(barHtml.includes("..."), false);

		const emptyHtml = renderToStaticMarkup(
			<InventoryScopedEmptyState
				locationScope="chairside"
				totalClinicItems={8}
				onResetScope={() => {}}
			/>,
		);
		assert.ok(emptyHtml.includes("У кресел пока нет выделенных партий"));
		assert.ok(emptyHtml.includes("Показать весь склад"));
	});

	it("renders Главный склад | У кресел | Весь запас switcher in solo_doctor with 1 chair without network transfers tab (8n)", () => {
		const html = renderToStaticMarkup(
			<InventoryView
				organizationId="00000000-0000-4000-8000-000000000001"
				profileModeOverride="solo_doctor"
				chairsOverride={[makeChair({ id: "chair-solo-1", name: "Основное кресло" })]}
			/>,
		);

		assert.ok(html.includes('data-testid="inventory-location-scope-bar"'));
		assert.ok(html.includes("Весь запас"));
		assert.ok(html.includes("Главный склад"));
		assert.ok(html.includes("У кресел"));
		assert.equal(html.includes("inventory-tab-network-transfers"), false);
		assert.equal(html.includes("Межфилиальные"), false);
	});

	it("hides intra-clinic scope bar when clinic has 0 active chairs and 0 chairside batches", () => {
		const html = renderToStaticMarkup(
			<InventoryView
				organizationId="00000000-0000-4000-8000-000000000001"
				profileModeOverride="small_clinic"
				chairsOverride={[]}
			/>,
		);

		assert.equal(html.includes('data-testid="inventory-location-scope-bar"'), false);
	});
});
