/**
 * apps/web/src/components/inventory/__tests__/deferred12RoutesWiring.test.tsx
 *
 * Поведенческие тесты сквозного подключения 12 маршрутов склада и клинических пакетов:
 * - inventoryApi.ts (batches, expiring, receive-batch, alerts, reorder-suggestions, PATCH item, storno, treatment-consumables CRUD + apply-deduction)
 * - treatmentPlansApi.ts (applyClinicalBundleApi)
 * - Реальный рендер UI-компонентов без фейковых обёрток.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	applyTreatmentConsumablesDeductionApi,
	createTreatmentConsumableLinkApi,
	deleteTreatmentConsumableLinkApi,
	fetchExpiringBatchesApi,
	fetchInventoryAlertsApi,
	fetchInventoryBatchesApi,
	fetchInventoryReorderSuggestionsApi,
	fetchTreatmentConsumableLinksApi,
	patchInventoryItemApi,
	receiveInventoryBatchApi,
	stornoInventoryApi,
} from "../../../services/inventoryApi.js";
import { applyClinicalBundleApi } from "../../../services/treatmentPlansApi.js";
import { InventoryServiceUsagePanel } from "../../InventoryServiceUsagePanel.js";
import { InventoryStockAdjustModal } from "../InventoryStockAdjustModal.js";
import { WarehouseBatchTrackingModal } from "../WarehouseBatchTrackingModal.js";
import { WarehouseStockAlertsBar } from "../WarehouseStockAlertsBar.js";
import type { InventoryItem } from "../useInventoryLogic.js";

const SAMPLE_ITEM: InventoryItem = {
	id: "11111111-1111-4111-8111-111111111111",
	name: "Композит Filtek Ultimate A2",
	stockQuantity: 3,
	criticalThreshold: 5,
	unitCostRub: "2400",
	unitCostKopecks: 240000,
	unit: "шт.",
	sku: "FIL-A2",
	lotNumber: "LOT-2026-01",
	expirationDate: "2027-06-30",
	updatedAt: "2026-12-26T08:00:00Z",
};

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

function mockJsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});
}

describe("Deferred 12 routes SSOT API clients and live UI wiring", () => {
	it("calls GET /api/inventory/batches and /expiring with query params and validates payload", async () => {
		const seenUrls: string[] = [];
		globalThis.fetch = async (input) => {
			seenUrls.push(String(input));
			return mockJsonResponse([
				{
					id: "batch-1",
					inventoryItemId: SAMPLE_ITEM.id,
					itemName: SAMPLE_ITEM.name,
					batchNumber: "LOT-2026-01",
					expirationDate: "2027-06-30",
					remainingQty: "5.000",
					purchasePricePerUnit: "1200.00",
				},
			]);
		};

		const batches = await fetchInventoryBatchesApi({ itemId: SAMPLE_ITEM.id, status: "active", limit: 20 });
		assert.equal(batches.length, 1);
		assert.equal(batches[0]?.remainingQty, 5);
		assert.ok(seenUrls[0]?.includes("/api/inventory/batches?"));
		assert.ok(seenUrls[0]?.includes(`itemId=${SAMPLE_ITEM.id}`));

		const expiring = await fetchExpiringBatchesApi(45);
		assert.equal(expiring.length, 1);
		assert.ok(seenUrls[1]?.includes("/api/inventory/batches/expiring?daysAhead=45"));
	});

	it("sends Idempotency-Key on receive-batch, PATCH item, storno, and treatment-consumables mutations", async () => {
		const calls: Array<{ url: string; method: string; idemKey: string | null; body: unknown }> = [];
		globalThis.fetch = async (input, init) => {
			const headers = new Headers(init?.headers);
			const parsedBody = typeof init?.body === "string" ? JSON.parse(init.body) : null;
			calls.push({
				url: String(input),
				method: init?.method ?? "GET",
				idemKey: headers.get("idempotency-key"),
				body: parsedBody,
			});
			const urlStr = String(input);
			if (urlStr.includes("/receive-batch")) {
				return mockJsonResponse({ success: true, batch: { id: "b1", inventoryItemId: SAMPLE_ITEM.id, batchNumber: "L-1" } }, 201);
			}
			if (urlStr.includes("/inventory/items/")) {
				return mockJsonResponse({ id: SAMPLE_ITEM.id, purchasePriceKopecks: 250000 });
			}
			if (urlStr.includes("/inventory/storno")) {
				return mockJsonResponse({ success: true, stornoCount: 1, message: "Возвращено" });
			}
			if (urlStr.endsWith("/api/treatment-consumables") && init?.method === "POST") {
				return mockJsonResponse({ id: "link-1", catalogItemCode: "A16.07.002", inventoryItemId: SAMPLE_ITEM.id, quantity: 1 }, 201);
			}
			if (urlStr.includes("/api/treatment-consumables/link-1")) {
				return mockJsonResponse({ success: true, deletedId: "link-1" });
			}
			if (urlStr.includes("/apply-deduction")) {
				return mockJsonResponse({ success: true, isOverdraft: false, deductions: [], warnings: [] });
			}
			if (urlStr.includes("/clinical-bundles/apply")) {
				return mockJsonResponse({
					success: true,
					bundleId: "caries_turnkey",
					bundleTitle: "Кариес под ключ",
					toothNumber: 26,
					totalKopecks: 750000,
					totalRub: 7500,
					itemsCount: 1,
					items: [
						{
							id: "item-1",
							bundleId: "caries_turnkey",
							serviceCode: "A16.07.002.001",
							name: "Пломба",
							priceKopecks: 750000,
							priceRub: 7500,
							quantity: 1,
						},
					],
				});
			}
			return mockJsonResponse({});
		};

		await receiveInventoryBatchApi({ inventoryItemId: SAMPLE_ITEM.id, quantity: 10, purchasePricePerUnitKopecks: 120050 });
		await patchInventoryItemApi(SAMPLE_ITEM.id, { purchasePriceKopecks: 250000 });
		await stornoInventoryApi({ items: [{ inventoryItemId: SAMPLE_ITEM.id, quantity: 1 }], reason: "Ошибка" });
		await createTreatmentConsumableLinkApi({ catalogItemCode: "A16.07.002", inventoryItemId: SAMPLE_ITEM.id, quantity: 1 });
		await deleteTreatmentConsumableLinkApi("link-1");
		await applyTreatmentConsumablesDeductionApi({ treatment_reference_id: "ref-1", items: [{ catalogItemCode: "A16.07.002", count: 1 }] });
		const bundleRes = await applyClinicalBundleApi({ bundleId: "caries_turnkey", toothNumber: 26 });

		assert.equal(bundleRes.totalKopecks, 750000);
		assert.equal(calls.length, 7);
		for (const call of calls) {
			assert.ok(call.idemKey && call.idemKey.length >= 32, `Missing Idempotency-Key for ${call.method} ${call.url}`);
		}
	});

	it("validates GET alerts, reorder-suggestions, and treatment-consumables responses strictly", async () => {
		globalThis.fetch = async (input) => {
			const u = String(input);
			if (u.includes("/inventory/alerts")) {
				return mockJsonResponse({
					summary: {
						totalItems: 1,
						totalValuationRub: 7200,
						totalValuationKopecks: 720000,
						lowStockCount: 1,
						outOfStockCount: 0,
						expiredCount: 0,
						expiringSoonCount: 0,
					},
					lowStockItems: [],
					outOfStockItems: [],
					expiredItems: [],
					expiringSoonItems: [],
				});
			}
			if (u.includes("/reorder-suggestions")) {
				return mockJsonResponse({
					summary: {
						totalItemsEvaluated: 1,
						itemsNeedingReorder: 1,
						totalSuggestedQuantity: 5,
						totalEstimatedCostKopecks: 120000,
						totalEstimatedCostRub: 1200,
					},
					suggestions: [],
				});
			}
			if (u.endsWith("/api/treatment-consumables")) {
				return mockJsonResponse([
					{ id: "l1", catalogItemCode: "A16.07.002", inventoryItemId: SAMPLE_ITEM.id, quantity: "0.500" },
				]);
			}
			return mockJsonResponse({ error: "not_found" }, 404);
		};

		const alerts = await fetchInventoryAlertsApi();
		assert.equal(alerts.summary.totalValuationKopecks, 720000);
		const reorder = await fetchInventoryReorderSuggestionsApi({ onlyNeedingReorder: true });
		assert.equal(reorder.summary.totalEstimatedCostKopecks, 120000);
		const links = await fetchTreatmentConsumableLinksApi();
		assert.equal(links[0]?.quantity, 0.5);
	});

	it("parses numeric strings, applies Zod defaults when fields are omitted, and rejects corrupted numbers", async () => {
		globalThis.fetch = async (input) => {
			const u = String(input);
			if (u.includes("/inventory/batches?")) {
				return mockJsonResponse([
					{
						id: "batch-str",
						inventoryItemId: SAMPLE_ITEM.id,
						batchNumber: "LOT-STR-1",
						initialQty: "10.250",
						remainingQty: "2.5",
						purchasePricePerUnit: null,
					},
				]);
			}
			if (u.includes("/inventory/batches/expiring")) {
				return mockJsonResponse([
					{
						id: "batch-bad",
						inventoryItemId: SAMPLE_ITEM.id,
						batchNumber: "LOT-BAD",
						remainingQty: "not-a-number",
					},
				]);
			}
			if (u.includes("/inventory/alerts")) {
				return mockJsonResponse({
					summary: {
						totalItems: 0,
						totalValuationRub: 0,
						totalValuationKopecks: 0,
						lowStockCount: 0,
						outOfStockCount: 0,
						expiredCount: 0,
						expiringSoonCount: 0,
					},
				});
			}
			if (u.includes("/inventory/storno")) {
				return mockJsonResponse({ success: true });
			}
			if (u.endsWith("/api/treatment-consumables")) {
				return mockJsonResponse([
					{
						id: "link-dec",
						catalogItemCode: "A16.07.002",
						inventoryItemId: SAMPLE_ITEM.id,
						quantity: "2.5",
					},
				]);
			}
			if (u.includes("/apply-deduction")) {
				return mockJsonResponse({ success: true });
			}
			return mockJsonResponse({ error: "not_found" }, 404);
		};

		const batches = await fetchInventoryBatchesApi({ itemId: SAMPLE_ITEM.id });
		assert.equal(batches[0]?.initialQty, 10.25);
		assert.equal(batches[0]?.remainingQty, 2.5);
		assert.equal(batches[0]?.purchasePricePerUnit, null);

		await assert.rejects(() => fetchExpiringBatchesApi(30), /неожиданный формат ответа сервера/);

		const alerts = await fetchInventoryAlertsApi();
		assert.deepEqual(alerts.lowStockItems, []);
		assert.deepEqual(alerts.outOfStockItems, []);
		assert.deepEqual(alerts.expiredItems, []);
		assert.deepEqual(alerts.expiringSoonItems, []);

		const storno = await stornoInventoryApi({ reason: "Отмена" });
		assert.equal(storno.stornoCount, 0);

		const links = await fetchTreatmentConsumableLinksApi();
		assert.equal(links[0]?.quantity, 2.5);

		const deduction = await applyTreatmentConsumablesDeductionApi({
			treatment_reference_id: "ref-defaults",
			items: [{ catalogItemCode: "A16.07.002", count: 1 }],
		});
		assert.equal(deduction.isOverdraft, false);
		assert.deepEqual(deduction.deductions, []);
		assert.deepEqual(deduction.warnings, []);
	});

	it("renders warning status banner with role=alert when InventoryStockAdjustModal has adjustError", () => {
		const errorHtml = renderToStaticMarkup(
			React.createElement(InventoryStockAdjustModal, {
				adjustingItem: SAMPLE_ITEM,
				onClose: () => {},
				adjustType: "out",
				setAdjustType: () => {},
				adjustAmount: "2",
				setAdjustAmount: () => {},
				onAdjustSubmit: () => {},
				isAdjusting: false,
				adjustError: "Сбой связи со складом",
			}),
		);
		assert.ok(errorHtml.includes('data-testid="adjust-stock-error-banner"'));
		assert.ok(errorHtml.includes('role="alert"'));
		assert.ok(errorHtml.includes("Сбой связи со складом"));
		assert.ok(errorHtml.includes("Остаток на складе не изменён."));
	});

	it("renders storno mode in InventoryStockAdjustModal, batch receive button, alerts bar, and tech-card mode switcher", () => {
		const adjustHtml = renderToStaticMarkup(
			React.createElement(InventoryStockAdjustModal, {
				adjustingItem: SAMPLE_ITEM,
				onClose: () => {},
				adjustType: "storno",
				setAdjustType: () => {},
				adjustAmount: "2",
				setAdjustAmount: () => {},
				onAdjustSubmit: () => {},
				isAdjusting: false,
			}),
		);
		assert.ok(adjustHtml.includes("Отмена списания (сторно)"));
		assert.ok(adjustHtml.includes("Вернуть на склад по сторно"));

		const batchHtml = renderToStaticMarkup(
			React.createElement(WarehouseBatchTrackingModal, {
				isOpen: true,
				onClose: () => {},
				items: [SAMPLE_ITEM],
			}),
		);
		assert.ok(batchHtml.includes("Оприходовать партию"));

		const alertsHtml = renderToStaticMarkup(
			React.createElement(WarehouseStockAlertsBar, {
				items: [SAMPLE_ITEM],
				referenceDate: "2026-12-26",
			}),
		);
		assert.ok(alertsHtml.includes("warehouse-stock-alerts-bar"));

		const usageHtml = renderToStaticMarkup(
			React.createElement(InventoryServiceUsagePanel, {
				organizationId: "org-1",
				inventoryItems: [SAMPLE_ITEM],
			}),
		);
		assert.ok(usageHtml.includes("Техкарты"));
		assert.ok(usageHtml.includes("Нормы по кодам"));
	});

	it("throws HttpResponseError on 500 error responses without silent fallback", async () => {
		globalThis.fetch = async () => mockJsonResponse({ message: "Сервер временно недоступен" }, 500);
		await assert.rejects(() => fetchInventoryAlertsApi(), /Сервер временно недоступен/);
		await assert.rejects(() => stornoInventoryApi({ reason: "Тест" }), /Сервер временно недоступен/);
		await assert.rejects(() => applyClinicalBundleApi({ bundleId: "caries_turnkey" }), /Сервер временно недоступен/);
	});
});
