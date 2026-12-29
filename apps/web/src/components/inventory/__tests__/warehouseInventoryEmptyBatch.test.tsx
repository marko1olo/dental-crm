import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mapInventoryItemToAuditLine } from "../auditTab/useWarehouseInventoryState.js";
import { WarehouseAuditTableRow } from "../auditTab/WarehouseAuditTableRow.js";
import { WarehouseInventoryTable } from "../auditTab/WarehouseInventoryTable.js";
import { InventoryItemFormModal } from "../InventoryItemFormModal.js";
import { WarehouseInventoryAuditTable } from "../WarehouseInventoryAuditTable.js";
import {
	generateAuditWriteoffActFromInventory,
	generateInventoryAuditStatementHtml,
	generateInventoryDiscrepancyStatementHtml,
	generateWarehouseWriteoffActHtml,
	validateInventoryAuditDraft,
	type WarehouseInventoryAuditDocument,
} from "../warehouseInventoryEngine.js";
import type { InventoryItem } from "../useInventoryLogic.js";

describe("Warehouse audit empty batch honesty (Layer-0)", () => {
	const itemWithoutLot: InventoryItem = {
		id: "abc12345-0000-4000-8000-000000000001",
		sku: "MAT-001",
		name: "Композит шприц",
		category: "Расходные материалы",
		unit: "шт.",
		stockQuantity: 4,
		criticalThreshold: 1,
		unitCostRub: "1200.50",
		lotNumber: "",
		expirationDate: "2026-01-01",
		updatedAt: "2026-12-01T10:00:00.000Z",
	};

	const itemWithLot: InventoryItem = {
		...itemWithoutLot,
		id: "abc12345-0000-4000-8000-000000000002",
		sku: "MAT-002",
		lotNumber: "LOT-2026-X",
	};

	it("maps empty lotNumber to empty string without synthetic ПАРТИЯ- prefix", () => {
		const lineEmpty = mapInventoryItemToAuditLine(itemWithoutLot, 0, "2026-12-20");
		assert.equal(lineEmpty.batchNumber, "");
		assert.equal(lineEmpty.batchNumber.includes("ПАРТИЯ-"), false);

		const lineWithLot = mapInventoryItemToAuditLine(itemWithLot, 1, "2026-12-20");
		assert.equal(lineWithLot.batchNumber, "LOT-2026-X");
	});

	it("renders honest placeholders in desktop table, mobile card, audit row, and audit table", () => {
		const lineEmpty = mapInventoryItemToAuditLine(itemWithoutLot, 0, "2026-12-20");

		const inventoryTableHtml = renderToStaticMarkup(
			React.createElement(WarehouseInventoryTable, {
				items: [itemWithoutLot],
				filteredLines: [lineEmpty],
				onActualQtyChange: () => {},
			}),
		);
		assert.equal(inventoryTableHtml.includes("ПАРТИЯ-"), false);
		assert.equal(inventoryTableHtml.includes("Не указана"), true);

		const rowHtml = renderToStaticMarkup(
			React.createElement(
				"table",
				null,
				React.createElement(
					"tbody",
					null,
					React.createElement(WarehouseAuditTableRow, {
						it: lineEmpty,
						idx: 0,
						onQuantityChange: () => {},
					}),
				),
			),
		);
		assert.equal(rowHtml.includes(">—<"), true);
		assert.equal(rowHtml.includes("ПАРТИЯ-"), false);

		const auditTableHtml = renderToStaticMarkup(
			React.createElement(WarehouseInventoryAuditTable, {
				filteredItems: [lineEmpty],
				onQuantityChange: () => {},
			}),
		);
		assert.equal(auditTableHtml.includes(">—<"), true);
		assert.equal(auditTableHtml.includes("ПАРТИЯ-"), false);
	});

	it("prints honest em-dash in print sheets and readable text in validation warnings", () => {
		const lineEmpty = mapInventoryItemToAuditLine(itemWithoutLot, 0, "2026-12-20");
		const doc: WarehouseInventoryAuditDocument = {
			id: "audit-empty-lot",
			documentNumber: "СВЕРКА-2026/12-001",
			orderNumber: "",
			orderDate: "2026-12-20",
			auditStartDate: "2026-12-20",
			auditEndDate: "2026-12-20",
			auditDate: "2026-12-20",
			branchId: "org-1",
			branchNameRu: "Клиника",
			warehouseNameRu: "Главный склад",
			molFullName: "Врач",
			molPosition: "Врач",
			status: "reconciliation",
			commission: [],
			items: [{ ...lineEmpty, actualQuantity: 2, discrepancyType: "shortage", discrepancyQuantity: -2 }],
			organizationNameRu: "Клиника Тест",
			organizationOkpo: "",
			organizationInn: "",
		};

		for (const html of [
			generateInventoryAuditStatementHtml(doc),
			generateInventoryDiscrepancyStatementHtml(doc),
			generateWarehouseWriteoffActHtml(generateAuditWriteoffActFromInventory(doc)),
		]) {
			assert.equal(html.includes(">—</td>"), true);
			assert.equal(html.includes("ПАРТИЯ-"), false);
		}

		const validation = validateInventoryAuditDraft(doc);
		assert.equal(
			validation.warnings.some((w) => w.includes("(партия не указана)")),
			true,
		);
		assert.equal(
			validation.warnings.some((w) => w.includes("(партия )")),
			false,
		);
	});

	it("InventoryItemFormModal uses neutral batch label and placeholder without LOT-2026-X", () => {
		const html = renderToStaticMarkup(
			React.createElement(InventoryItemFormModal, {
				isOpen: true,
				onClose: () => {},
				editingItem: null,
				formData: {
					name: "",
					threshold: "",
					unitCostRub: "",
					lotNumber: "",
					expirationDate: "",
					sku: "",
					barcode: "",
				},
				setFormData: () => {},
				onSubmit: () => {},
				isSaving: false,
			}),
		);
		assert.equal(html.includes("LOT-2026-X"), false);
		assert.equal(html.includes("LOT-"), false);
		assert.equal(html.includes("Номер партии из накладной"), true);
		assert.equal(html.includes("Номер партии"), true);
		assert.equal(html.includes("Партия (Lot)"), false);
	});
});
