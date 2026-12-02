/**
 * warehouseModularFacade.test.ts — Verification of Warehouse & Inventory Components (Mandate 8b <= 120 lines).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	INVENTORY_CATEGORIES,
	WarehouseView,
	InventoryView,
	StockBalanceTable,
	InventoryStockTable,
	WarehouseStockTable,
	WarehouseInboundInvoiceModal,
	InventoryInboundInvoiceModal,
	InboundWaybillModal,
	ShiftBatchWriteoffModal,
} from "../components/InventoryView.js";

describe("Warehouse Modular Facade & Inventory Contracts", () => {
	it("exposes canonical inventory category filters without empty entries", () => {
		assert.ok(Array.isArray(INVENTORY_CATEGORIES));
		assert.ok(INVENTORY_CATEGORIES.length >= 4);
		for (const category of INVENTORY_CATEGORIES) {
			assert.equal(typeof category.id, "string");
			assert.ok(category.label.trim().length > 0);
		}
	});

	it("preserves SSOT alias parity for stock tables and modals", () => {
		assert.equal(InventoryStockTable, StockBalanceTable);
		assert.equal(WarehouseStockTable, StockBalanceTable);
		assert.equal(WarehouseInboundInvoiceModal, InboundWaybillModal);
		assert.equal(InventoryInboundInvoiceModal, InboundWaybillModal);
		assert.equal(typeof ShiftBatchWriteoffModal, "function");
	});

	it("keeps WarehouseView and InventoryView pointing to the same memoized module", () => {
		assert.equal(WarehouseView, InventoryView);
		assert.equal(typeof StockBalanceTable, "function");
		assert.notEqual(WarehouseView, undefined);
	});
});
