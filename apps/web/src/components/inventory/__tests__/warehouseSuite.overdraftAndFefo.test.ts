import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	calculateAutoVisitConsumables,
	executeAutoVisitBomDeduction,
} from "@dental/shared";
import { inventoryItemFromServer } from "../inventoryDataMappers.js";
import { getFefoTrafficLight } from "../fefoTrafficLight.js";
import { escapeHtmlText } from "../clinicDateHelpers.js";
import {
	reconcileOverdraftOnReceipt,
	generateAcceptanceWaybillHtml,
	createSampleDentalWaybill,
	calculateWaybillTotals,
	createWaybillItem,
} from "../acceptanceWaybillsEngine.js";

describe("Warehouse Suite: Overdraft & FEFO & Waybills", () => {
	it("разрешает отрицательный остаток (дефицит) в маппере сервера и BOM-списании без блокировок", () => {
		const renderedServices = [
			{ serviceCode: "B01.003.004.005", serviceTitle: "Инфильтрационная анестезия", quantity: 2 },
		];
		const planned = calculateAutoVisitConsumables(renderedServices, { includeStandardPpe: false });
		const plannedAnesthetic = planned.find((p) =>
			p.itemName.toLowerCase().includes("артикаин"),
		);
		assert.ok(plannedAnesthetic, "Техкарта анестезии должна содержать артикаин");

		const overdraftItem = inventoryItemFromServer({
			id: plannedAnesthetic.inventoryItemId,
			name: plannedAnesthetic.itemName,
			category: "Анестезия",
			stock_quantity: "-5",
			critical_threshold: "20",
			unit_cost_kopecks: 11000,
			unit: "карп.",
			sku: "ART-100",
			lot_number: "LOT-201",
			expiration_date: "2026-11-05T00:00:00.000Z",
		});

		assert.equal(overdraftItem.stockQuantity, -5);
		assert.equal(overdraftItem.unitCostKopecks, 11000);
		assert.equal(overdraftItem.unitCostRub, "110");

		const deduction = executeAutoVisitBomDeduction({
			visitId: "VIS-OVERDRAFT-1",
			patientId: "PAT-1",
			doctorId: "DOC-1",
			renderedServices,
			currentStockMap: { [overdraftItem.id]: overdraftItem.stockQuantity },
			allowOverdraft: true,
			includeStandardPpe: false,
		});

		assert.equal(deduction.hasOverdraft, true);
		const carpule = deduction.items.find((item) => item.inventoryItemId === overdraftItem.id);
		assert.ok(carpule);
		assert.equal(carpule.isOverdraft, true);
		assert.equal(carpule.remainingQty, -5 - plannedAnesthetic.requiredQuantity);
	});

	it("автоматически гасит накопленный дефицит при оприходовании накладной", () => {
		const reconciliation = reconcileOverdraftOnReceipt(-5, 20);
		assert.equal(reconciliation.clearedDeficit, 5);
		assert.equal(reconciliation.newStockQuantity, 15);
		assert.equal(reconciliation.overdraftResolved, true);
	});

	it("корректно обрабатывает частичное погашение овердрафта", () => {
		const reconciliation = reconcileOverdraftOnReceipt(-10, 4);
		assert.equal(reconciliation.clearedDeficit, 4);
		assert.equal(reconciliation.newStockQuantity, -6);
		assert.equal(reconciliation.overdraftResolved, true);
	});

	it("определяет просроченные, срочные и свежие серии по FEFO", () => {
		assert.equal(getFefoTrafficLight("2025-01-01", "2026-10-07").status, "red");
		const yellow = getFefoTrafficLight("2026-10-20", "2026-10-07");
		assert.equal(yellow.status, "yellow");
		assert.ok(yellow.daysLeft <= 30 && yellow.daysLeft > 0);
		assert.equal(getFefoTrafficLight("2028-12-31", "2026-10-07").status, "green");
	});

	it("рассчитывает суммы накладной с точностью до копейки", () => {
		const items = [
			createWaybillItem({
				name: "Артикаин карпула",
				batchNumber: "LOT-ART-01",
				expirationDate: "2028-12-31",
				quantity: 100,
				unitPriceKopecks: 9500,
				vatRate: 0,
			}),
			createWaybillItem({
				name: "Пакеты для стерилизации",
				batchNumber: "LOT-STER-02",
				expirationDate: "2028-12-31",
				quantity: 50,
				unitPriceKopecks: 1400,
				vatRate: 20,
			}),
		];

		const totals = calculateWaybillTotals(items);
		assert.equal(totals.totalPositions, 2);
		assert.equal(totals.subtotalKopecks, 1020000);
		assert.equal(totals.totalVatKopecks, 14000);
		assert.equal(totals.totalCostKopecks, 1034000);
	});

	it("генерирует валидный HTML печатной формы приходной накладной", () => {
		const sampleWaybill = createSampleDentalWaybill();
		const html = generateAcceptanceWaybillHtml(sampleWaybill);
		assert.ok(html.includes("Приходная накладная") || html.includes("ПРИХОДНАЯ НАКЛАДНАЯ"));
		assert.ok(html.includes(sampleWaybill.waybillNumber));
		assert.ok(html.includes(escapeHtmlText(sampleWaybill.supplier.name)));
		assert.equal(html.includes(sampleWaybill.supplier.name), false, "HTML must escape quotes in supplier name");
	});
});
