import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { WarehouseStockAlertsBar } from "../WarehouseStockAlertsBar.js";
import { WarehouseStockTable } from "../WarehouseStockTable.js";
import { WarehouseWaybillsTab } from "../WarehouseWaybillsTab.js";
import { ExpressWaybillModal } from "../waybillsTab/ExpressWaybillModal.js";
import { WaybillsListTable } from "../waybillsTab/WaybillsListTable.js";
import { SupplySuppliersSection } from "../supplyTab/SupplySectionViews.js";
import { WarehouseInventoryTab } from "../WarehouseInventoryTab.js";
import type { InventoryItem } from "../useInventoryLogic.js";

const SAMPLE_ITEMS: readonly InventoryItem[] = [
	{ id: "wh-item-1", name: "Артикаин 1:100 000 карпула 1.7 мл", category: "Анестезия", stockQuantity: 120, criticalThreshold: 30, unitCostRub: "95.00", unit: "карп.", sku: "ART-100", lotNumber: "LOT-441", expirationDate: "2027-12-31", updatedAt: "2026-10-07T12:00:00Z" },
	{ id: "wh-item-2", name: "Скандонест 3% карпула 1.7 мл", category: "Анестезия", stockQuantity: -5, criticalThreshold: 20, unitCostRub: "110.00", unit: "карп.", sku: "SCAND-3", lotNumber: "LOT-201", expirationDate: "2026-11-05", updatedAt: "2026-10-07T12:00:00Z" },
	{ id: "wh-item-3", name: "Перчатки нитриловые M", category: "СИЗ", stockQuantity: 4, criticalThreshold: 10, unitCostRub: "35.00", unit: "пар", sku: "GLV-M", lotNumber: "LOT-GLV-01", expirationDate: "2029-01-01", updatedAt: "2026-10-07T12:00:00Z" },
	{ id: "wh-item-4", name: "Просроченный препарат тестовый", category: "Терапия", stockQuantity: 2, criticalThreshold: 5, unitCostRub: "500.00", unit: "шт.", sku: "EXP-01", lotNumber: "LOT-OLD-99", expirationDate: "2025-01-01", updatedAt: "2026-10-07T12:00:00Z" },
];

describe("Warehouse Suite: Components Rendering (Part 1)", () => {
	it("WarehouseStockAlertsBar рендерит бейджи предупреждений без падений", () => {
		const html = renderToStaticMarkup(
			<WarehouseStockAlertsBar
				items={SAMPLE_ITEMS}
				referenceDate="2026-10-07"
				onOpenWaybills={() => {}}
				onOpenBatchTracking={() => {}}
				onOpenInventoryAudit={() => {}}
			/>,
		);
		assert.ok(html.includes("warehouse-stock-alerts-bar"));
		assert.ok(html.includes("Заканчивается: 2 поз."));
		assert.ok(html.includes("Просрочено: 1 поз."));

		const zeroHtml = renderToStaticMarkup(
			<WarehouseStockAlertsBar
				items={[
					{
						id: "wh-zero-1",
						name: "Позиция с нулевым остатком",
						category: "Терапия",
						stockQuantity: 0,
						criticalThreshold: 5,
						unitCostRub: "6800.00",
						unit: "набор",
						expirationDate: "2028-12-31",
						updatedAt: "2026-10-07T12:00:00Z",
					},
				]}
				referenceDate="2026-10-07"
			/>,
		);
		assert.ok(zeroHtml.includes('data-testid="alert-zero-stock-badge"'));
		assert.ok(zeroHtml.includes("Дефицит: 1 поз."));
		assert.equal(zeroHtml.includes("Заканчивается:"), false);
		assert.equal(zeroHtml.includes("alert-action-open-waybills"), false);

		const zeroNullHtml = renderToStaticMarkup(
			<WarehouseStockAlertsBar
				items={[
					{
						id: "wh-zero-null",
						name: "Позиция без порога",
						category: "Терапия",
						stockQuantity: 0,
						criticalThreshold: null,
						unitCostRub: "150.00",
						unit: "шт",
						expirationDate: "2028-12-31",
						updatedAt: "2026-10-07T12:00:00Z",
					},
				]}
				referenceDate="2026-10-07"
			/>,
		);
		assert.ok(zeroNullHtml.includes('data-testid="warehouse-alerts-bar-zero-neutral"'));
		assert.ok(zeroNullHtml.includes("Нулевой остаток без порога: 1 поз. — списание в минус разрешено"));
		assert.equal(zeroNullHtml.includes("порог не задан"), false);
		assert.equal(zeroNullHtml.includes("Дефицит:"), false);

		const cleanHtml = renderToStaticMarkup(
			<WarehouseStockAlertsBar
				items={[SAMPLE_ITEMS[0]]}
				referenceDate="2026-10-07"
			/>,
		);
		assert.equal(cleanHtml, "", "Healthy stock must render 0px noise (Mandate 8ba)");
	});

	it("WarehouseStockTable рендерит таблицу ТМЦ и остатки", () => {
		const html = renderToStaticMarkup(
			<WarehouseStockTable
				organizationId="test-org-1"
				items={[
					{
						...SAMPLE_ITEMS[0],
						stockQuantity: 10,
						unitCostRub: "100.00",
					},
				]}
				onSelectItem={() => {}}
				onDeductItem={() => {}}
				onReceiveItem={() => {}}
				onOpenWaybills={() => {}}
			/>,
		);
		assert.ok(html.includes("Артикаин"));
		assert.ok(html.includes("1\u00a0000\u00a0₽") || html.includes("1 000 ₽") || html.includes("1 000 ₽"));
		assert.equal(html.includes(",00"), false);
	});

	it("WarehouseWaybillsTab рендерит приходные накладные", () => {
		const html = renderToStaticMarkup(
			<WarehouseWaybillsTab
				organizationId="test-org-1"
				inventoryItems={SAMPLE_ITEMS}
				onWaybillPosted={() => {}}
				onRefreshStock={() => {}}
			/>,
		);
		assert.ok(html.includes("warehouse-waybills-tab"));
		assert.ok(html.includes("Поступление партий"));
		assert.ok(html.includes("Принять накладную"));
		assert.ok(html.includes("Накладных пока нет"));
		assert.ok(html.includes("Приход ещё не оформлен"));
		assert.ok(html.includes("Примите первую накладную — остатки обновятся, а списания в минус закроются автоматически."));
		assert.ok(html.includes('placeholder="Накладная или поставщик"'));
		assert.equal(html.includes("btn-details-empty-create-wb"), false);
		assert.equal(html.includes("Выберите накладную слева"), false);
		assert.equal(html.includes("Склад пуст — проведите первую приходную накладную"), false);
		assert.equal(html.includes("Оприходовать накладную"), false);
		assert.equal(html.includes("В боевом режиме"), false);
		const primaryButtons = html.match(/<button\b[^>]*bg-\[var\(--primary\)\][^>]*>/g) ?? [];
		assert.equal(primaryButtons.length, 1, `Expected exactly 1 primary button in WarehouseWaybillsTab, got ${primaryButtons.length}`);
		assert.ok(primaryButtons[0]?.includes("text-[var(--primary-fg)]"));

		const expressHtml = renderToStaticMarkup(
			<ExpressWaybillModal
				isOpen={true}
				supplierId=""
				waybillNum=""
				receiptDate="2026-12-28"
				amountRub=""
				amountError={null}
				onSupplierIdChange={() => {}}
				onWaybillNumChange={() => {}}
				onReceiptDateChange={() => {}}
				onAmountRubChange={() => {}}
				onClose={() => {}}
				onSubmit={() => {}}
			/>,
		);
		assert.ok(expressHtml.includes("Принять накладную"));
		assert.ok(expressHtml.includes("Быстрый приход, чтобы закрыть отрицательные остатки"));
		assert.ok(expressHtml.includes("Без поставщика"));
		assert.ok(expressHtml.includes("Итоговая сумма, ₽"));
		assert.equal(expressHtml.includes("Не выбран (указать позже)"), false);
		assert.equal(expressHtml.includes("1. Поставщик:"), false);
		assert.equal(expressHtml.includes("Укажите поставщика в полной форме прихода"), false);
		assert.equal(expressHtml.includes("Оприходовать накладную"), false);
		assert.equal(expressHtml.includes("text-[var(--primary)]"), false);

		const listEmptyHtml = renderToStaticMarkup(
			<WaybillsListTable
				waybills={[]}
				totalWaybillsCount={0}
				selectedWaybillId={null}
				isCreatingNew={false}
				onSelectWaybill={() => {}}
				onStartCreateNew={() => {}}
			/>,
		);
		assert.ok(listEmptyHtml.includes("Принять накладную"));
		assert.ok(listEmptyHtml.includes("Накладных пока нет"));
		assert.equal(listEmptyHtml.includes("Склад пуст"), false);
		assert.equal(listEmptyHtml.includes("Оприходовать накладную"), false);
		assert.equal(listEmptyHtml.includes("В боевом режиме"), false);

		const listNoNumHtml = renderToStaticMarkup(
			<WaybillsListTable
				waybills={[
					{
						id: "wb-no-num",
						waybillNumber: "   ",
						receiptDate: "2026-12-29",
						supplier: { id: "s1", name: "ООО Тест", inn: "" },
						warehouseName: "",
						status: "draft",
						items: [],
						totals: {
							totalPositions: 0,
							totalQuantity: 0,
							subtotalKopecks: 0,
							totalVatKopecks: 0,
							totalCostKopecks: 0,
							subtotalRubles: 0,
							totalVatRubles: 0,
							totalCostRubles: 0,
						},
						receiverFullName: "",
						receiverPosition: "",
					},
				]}
				totalWaybillsCount={1}
				selectedWaybillId={null}
				isCreatingNew={false}
				onSelectWaybill={() => {}}
				onStartCreateNew={() => {}}
			/>,
		);
		assert.ok(listNoNumHtml.includes("Без номера"));
		assert.equal(listNoNumHtml.includes("№ "), false);

		const suppliersEmptyHtml = renderToStaticMarkup(
			<SupplySuppliersSection
				state={{ status: "ready", data: [] }}
				onRetry={() => {}}
				onOpenWaybills={() => {}}
			/>,
		);
		assert.ok(suppliersEmptyHtml.includes("Принять накладную"));
		assert.equal(suppliersEmptyHtml.includes("Оприходовать накладную"), false);
	});

	it("WarehouseInventoryTab рендерит сличительную ведомость", () => {
		const html = renderToStaticMarkup(
			<WarehouseInventoryTab
				organizationId="test-org-1"
				items={SAMPLE_ITEMS}
				onApplyAudit={() => {}}
				onRefresh={() => {}}
			/>,
		);
		assert.ok(html.includes("warehouse-inventory-tab"));
		assert.ok(html.includes("Сличительная ведомость"));
	});
});
