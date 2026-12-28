/**
 * inventoryLeadsLoyaltyStrictParsing6G.test.ts — 6Г-тест строгого числового/денежного парсинга
 * в доменах: склад (inventory), воронка лидов (leads), лояльность (loyalty), прайс (pricelist), ЗТЛ (lab/orderEngine).
 *
 * Инварианты:
 * - Русские пробелы ("15 000"), NBSP ("1\u00A0250,50"), запятые и signed отрицательный остаток ("-3") парсятся точно.
 * - Soft Negative Stock (`8v`): отрицательный остаток склада не обрезается в 0.
 * - Мусор ("abc", "NaN", "Infinity") не превращается в тихий 0 ₽ / NaN и не ломает расчёт.
 * - Тест гарантированно падает при возврате `Number(x) || 0` / `parseFloat(x) || 0` / `parseInt(x, 10) || 0`.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseBulkAdjustInput } from "../components/catalog/pricelist/BulkPriceAdjusterSheet.js";
import { computeAuditLineItem } from "../components/inventory/audit/warehouseAuditLineItem.js";
import { buildCabinetScopedStockMap } from "../components/inventory/deductionModules/bomServicesNormalization.js";
import { resolveFefoDeductionBatches } from "../components/inventory/fefo/fefoBatchResolution.js";
import { saveInventoryItemApi } from "../components/inventory/operationsModules/inventoryItemApiMutations.js";
import { handlePackageWriteOff } from "../components/inventory/packageWriteoff/packageWriteoffExecution.js";
import { CARPULE_QUICK_PACKAGE } from "../components/inventory/packageWriteoff/packageWriteoffPresets.js";
import { calculateWarehouseStockAlertMetrics } from "../components/inventory/warehouseStockAlertsEngine.js";
import { countCriticalInventoryItems } from "../components/inventory/useInventoryFiltering.js";
import {
	parseStrictFdiTeethList,
	processPartialDeliveryAndRework,
} from "../components/lab/orderEngine/labPartialDeliveryEngine.js";
import { calculateClinicalFunnelMetrics } from "../components/leads/leadsFunnelEngine.js";
import {
	calculateChannelPerformance,
	parseLeadExpectedRevenueKopecks,
	parseLeadExpectedRevenueRub,
} from "../components/leads/leadsFunnelHelpers.js";
import { exportLeadsToCsv, sortLeads } from "../components/leads/leadsKanbanSorting.js";
import {
	actionVerifyCertificate,
	parseLoyaltyStrictFiniteField,
	parseLoyaltyStrictKopecksField,
	resolveCertificateMoneyState,
	type VerifiedCertState,
} from "../components/loyalty/loyaltyStudioActions.js";
import type { Lead } from "../store/leadsStore.js";

function makeLead(overrides: Partial<Lead> & { id: string; name: string; status: Lead["status"] }): Lead {
	return {
		source: "Яндекс",
		createdAt: "2026-12-20T10:00:00.000Z",
		...overrides,
	};
}

describe("6G Strict Parsing: Inventory (Warehouse, FEFO, BOM, Alerts, Package Writeoff)", () => {
	it("computeAuditLineItem parses thousand spaces, NBSP comma decimals and preserves Soft Negative Stock", () => {
		const groupedLine = computeAuditLineItem(
			{
				itemId: "inv-1",
				sku: "SKU-001",
				nameRu: "Артикаин 4%",
				unitRu: "шт.",
				okeiCode: "796",
				batchNumber: "LOT-A1",
				expiryDate: "2028-12-31",
				bookQuantity: "15 000",
				actualQuantity: "1\u00A0250,50",
				unitCostKopecks: 10_000,
			},
			"2026-12-24",
		);
		assert.equal(groupedLine.bookQuantity, 15000);
		assert.equal(groupedLine.actualQuantity, 1250.5);
		assert.equal(groupedLine.discrepancyQuantity, -13749.5);
		assert.equal(groupedLine.discrepancyType, "shortage");

		// Soft Negative Stock (-3) MUST NOT be clamped to 0
		const negativeLine = computeAuditLineItem(
			{
				itemId: "inv-neg",
				sku: "SKU-NEG",
				nameRu: "Септанест 1:100 000",
				unitRu: "карп.",
				okeiCode: "796",
				batchNumber: "LOT-NEG",
				expiryDate: "2028-12-31",
				bookQuantity: "-3",
				actualQuantity: "2",
				unitCostKopecks: 50_000,
			},
			"2026-12-24",
		);
		assert.equal(negativeLine.bookQuantity, -3);
		assert.equal(negativeLine.actualQuantity, 2);
		assert.equal(negativeLine.discrepancyQuantity, 5);
		assert.equal(negativeLine.discrepancyType, "surplus");
		assert.equal(negativeLine.discrepancyCostKopecks, 250_000);

		// Garbage string never yields NaN
		const corruptLine = computeAuditLineItem(
			{
				itemId: "inv-bad",
				sku: "SKU-BAD",
				nameRu: "Бонд",
				unitRu: "фл.",
				okeiCode: "796",
				batchNumber: "LOT-BAD",
				expiryDate: "2028-12-31",
				bookQuantity: "abc",
				actualQuantity: "xyz",
				unitCostKopecks: "bad",
			},
			"2026-12-24",
		);
		assert.equal(Number.isFinite(corruptLine.bookQuantity), true);
		assert.equal(Number.isFinite(corruptLine.actualQuantity), true);
		assert.equal(Number.isFinite(corruptLine.discrepancyCostKopecks), true);
	});

	it("resolveFefoDeductionBatches parses spaced/NBSP batch quantities and skips negative or corrupt batches cleanly", () => {
		const res = resolveFefoDeductionBatches(
			[
				{ id: "b-neg", expirationDate: "2027-01-15", stockQuantity: "-3" },
				{ id: "b-bad", expirationDate: "2027-02-15", stockQuantity: "abc" },
				{ id: "b-nbsp", expirationDate: "2027-03-15", stockQuantity: "1\u00A0250,50" },
				{ id: "b-space", expirationDate: "2027-06-15", stockQuantity: "15 000" },
			],
			2000,
			"2026-12-24",
		);

		assert.equal(res.allocatedBatches.length, 2);
		assert.equal(res.allocatedBatches[0]?.batch.id, "b-nbsp");
		assert.equal(res.allocatedBatches[0]?.allocatedQuantity, 1250.5);
		assert.equal(res.allocatedBatches[1]?.batch.id, "b-space");
		assert.equal(res.allocatedBatches[1]?.allocatedQuantity, 749.5);
		assert.equal(res.allocatedTotalQuantity, 2000);
		assert.equal(res.remainingDeficit, 0);
		assert.equal(res.hasOverdraft, false);

		const negOnly = resolveFefoDeductionBatches(
			[{ id: "b-neg", expirationDate: "2027-05-01", stockQuantity: "-3" }],
			2,
			"2026-12-24",
		);
		assert.equal(negOnly.allocatedTotalQuantity, 0);
		assert.equal(negOnly.remainingDeficit, 2);
		assert.equal(negOnly.hasOverdraft, true);
	});

	it("calculateWarehouseStockAlertMetrics distinguishes spaced large stock, Soft Negative Stock (-3), and corrupted stock", () => {
		const metrics = calculateWarehouseStockAlertMetrics(
			[
				{
					id: "i-large",
					name: "Перчатки нитриловые",
					stockQuantity: "15 000",
					criticalThreshold: "100",
					unitCostRub: "800",
					updatedAt: "2026-12-24T00:00:00Z",
				},
				{
					id: "i-neg",
					name: "Убистезин 4%",
					stockQuantity: "-3",
					criticalThreshold: 5,
					unitCostRub: "1200",
					updatedAt: "2026-12-24T00:00:00Z",
				},
				{
					id: "i-corrupt",
					name: "Битая строка",
					stockQuantity: "abc",
					criticalThreshold: 5,
					unitCostRub: "100",
					updatedAt: "2026-12-24T00:00:00Z",
				},
			],
			"2026-12-24",
		);

		// With silent `Number("15 000") || 0`, i-large would become 0 <= 100 and inflate lowStockCount!
		assert.equal(metrics.lowStockCount, 0);
		assert.equal(metrics.overdraftCount, 1);
		assert.equal(metrics.hasAlerts, true);
	});

	it("calculateWarehouseStockAlertMetrics never invents phantom threshold 5 for missing/zero/invalid criticalThreshold and keeps Soft Negative Stock", () => {
		const noThresholdMetrics = calculateWarehouseStockAlertMetrics(
			[
				{ id: "t-undef", name: "Без порога", stockQuantity: 2, unitCostRub: "100", updatedAt: "2026-12-24T00:00:00Z" },
				{ id: "t-null", name: "Порог null", stockQuantity: 3, criticalThreshold: null, unitCostRub: "100", updatedAt: "2026-12-24T00:00:00Z" },
				{ id: "t-zero", name: "Порог 0", stockQuantity: 2, criticalThreshold: 0, unitCostRub: "100", updatedAt: "2026-12-24T00:00:00Z" },
				{ id: "t-empty", name: "Порог пустой", stockQuantity: 4, criticalThreshold: "", unitCostRub: "100", updatedAt: "2026-12-24T00:00:00Z" },
				{ id: "t-bad", name: "Порог битый", stockQuantity: 1, criticalThreshold: "abc", unitCostRub: "100", updatedAt: "2026-12-24T00:00:00Z" },
			],
			"2026-12-24",
		);
		assert.equal(noThresholdMetrics.lowStockCount, 0);
		assert.equal(noThresholdMetrics.zeroStockCount, 0);
		assert.equal(noThresholdMetrics.zeroStockNoThresholdCount, 0);
		assert.equal(noThresholdMetrics.overdraftCount, 0);
		assert.equal(noThresholdMetrics.hasAlerts, false);

		const zeroNoThresholdMetrics = calculateWarehouseStockAlertMetrics(
			[{ id: "t-zero-null", name: "Нулевой без порога", stockQuantity: 0, criticalThreshold: null, unitCostRub: "100", updatedAt: "2026-12-24T00:00:00Z" }],
			"2026-12-24",
		);
		assert.equal(zeroNoThresholdMetrics.zeroStockCount, 0);
		assert.equal(zeroNoThresholdMetrics.zeroStockNoThresholdCount, 1);
		assert.equal(zeroNoThresholdMetrics.lowStockCount, 0);
		assert.equal(zeroNoThresholdMetrics.hasAlerts, false);

		const activeMetrics = calculateWarehouseStockAlertMetrics(
			[
				{ id: "t-low", name: "Низкий запас", stockQuantity: 2, criticalThreshold: 3, unitCostRub: "100", updatedAt: "2026-12-24T00:00:00Z" },
				{ id: "t-zero-qty", name: "Нулевой без порога", stockQuantity: 0, criticalThreshold: 0, unitCostRub: "100", updatedAt: "2026-12-24T00:00:00Z" },
				{ id: "t-zero-thresh", name: "Нулевой с порогом", stockQuantity: 0, criticalThreshold: 5, unitCostRub: "100", updatedAt: "2026-12-24T00:00:00Z" },
				{ id: "t-neg-qty", name: "Минус", stockQuantity: -1, criticalThreshold: 3, unitCostRub: "100", updatedAt: "2026-12-24T00:00:00Z" },
			],
			"2026-12-24",
		);
		assert.equal(activeMetrics.lowStockCount, 1);
		assert.equal(activeMetrics.zeroStockCount, 1);
		assert.equal(activeMetrics.zeroStockNoThresholdCount, 1);
		assert.equal(activeMetrics.overdraftCount, 1);
		assert.equal(activeMetrics.hasAlerts, true);
	});

	it("countCriticalInventoryItems ignores zero stock with null/0 threshold while counting negative stock and positive threshold breaches", () => {
		assert.equal(
			countCriticalInventoryItems([
				{ stockQuantity: 0, criticalThreshold: null },
				{ stockQuantity: 0, criticalThreshold: 0 },
				{ stockQuantity: 2, criticalThreshold: null },
				{ stockQuantity: 2, criticalThreshold: 0 },
				{ stockQuantity: 5, criticalThreshold: 3 },
			]),
			0,
		);
		assert.equal(
			countCriticalInventoryItems([
				{ stockQuantity: -1, criticalThreshold: null },
				{ stockQuantity: 2, criticalThreshold: 3 },
				{ stockQuantity: 0, criticalThreshold: 5 },
			]),
			2,
		);
	});

	it("buildCabinetScopedStockMap preserves spaced quantities, NBSP decimals, Soft Negative Stock and ignores garbage", () => {
		const map = buildCabinetScopedStockMap(
			[
				{
					id: "item-space",
					name: "Filtek Z250",
					stockQuantity: "15 000",
					criticalThreshold: 5,
					unitCostRub: "3 200",
					updatedAt: "2026-12-24T00:00:00Z",
				},
				{
					id: "item-nbsp",
					name: "Адгезив",
					stockQuantity: "1\u00A0250,50",
					criticalThreshold: 2,
					unitCostRub: "4 500,50",
					updatedAt: "2026-12-24T00:00:00Z",
				},
				{
					id: "item-neg",
					name: "Артикаин",
					stockQuantity: "-3",
					criticalThreshold: 10,
					unitCostRub: "200",
					updatedAt: "2026-12-24T00:00:00Z",
				},
				{
					id: "item-bad",
					name: "Повреждённый материал",
					stockQuantity: "abc",
					criticalThreshold: 1,
					unitCostRub: "100",
					updatedAt: "2026-12-24T00:00:00Z",
				},
			],
			undefined,
			{},
		);

		assert.equal(map["item-space"], 15000);
		assert.equal(map["item-nbsp"], 1250.5);
		assert.equal(map["item-neg"], -3);
		assert.equal("item-bad" in map, false);
	});

	it("handlePackageWriteOff respects spaced stock and Soft Negative Stock without silent zeroing", async () => {
		const toasts: Array<{ msg: string; type: string }> = [];
		const adequateStockMap: Record<string, string> = { "bad-key": "abc" };
		for (const [idx, pkgItem] of CARPULE_QUICK_PACKAGE.items.entries()) {
			adequateStockMap[pkgItem.id] = idx % 2 === 0 ? "15 000" : "1\u00A0250,50";
		}
		const resAdequate = await handlePackageWriteOff({
			packageId: "carpule_quick",
			quantityMultiplier: 1,
			currentStockMap: adequateStockMap,
			onToast: (msg, type) => toasts.push({ msg, type }),
			now: new Date("2026-12-24T10:00:00Z"),
		});
		assert.equal(resAdequate.isOverdraft, false);
		assert.equal(resAdequate.overdraftCount, 0);

		const firstPkgItem = CARPULE_QUICK_PACKAGE.items[0];
		assert.notEqual(firstPkgItem, undefined);
		const resNegative = await handlePackageWriteOff({
			packageId: "carpule_quick",
			quantityMultiplier: 1,
			warehouseItems: [
				{
					id: firstPkgItem?.id ?? "pkg-first",
					sku: firstPkgItem?.sku ?? "SKU-1",
					name: firstPkgItem?.nameRu ?? "Артикаин 4%",
					stockQuantity: "-3",
					criticalThreshold: 5,
					unitCostRub: "100",
					updatedAt: "2026-12-24T00:00:00Z",
				},
			],
			onToast: (msg, type) => toasts.push({ msg, type }),
			now: new Date("2026-12-24T10:00:00Z"),
		});
		assert.equal(resNegative.isOverdraft, true);
		const negOverdraft = resNegative.overdraftItems.find((x) => x.availableQty === -3);
		assert.notEqual(negOverdraft, undefined);
		assert.equal(negOverdraft?.availableQty, -3);
		assert.equal(negOverdraft?.deficitQty, (firstPkgItem?.standardQuantity ?? 1) + 3);
	});

	it("saveInventoryItemApi rejects malformed threshold instead of silently sending 0", async () => {
		const invalidRes = await saveInventoryItemApi({
			effectiveOrgId: "org-1",
			getHeaders: () => ({}),
			formData: {
				name: "Композит",
				threshold: "abc",
				unitCostRub: "1 500,50",
				sku: "",
				barcode: "",
				lotNumber: "",
				expirationDate: "",
			},
			editingItem: null,
		});
		assert.equal(invalidRes.success, false);
		assert.equal(typeof invalidRes.error, "string");
		assert.ok((invalidRes.error ?? "").includes("целым числом"));

		const negativeRes = await saveInventoryItemApi({
			effectiveOrgId: "org-1",
			getHeaders: () => ({}),
			formData: {
				name: "Композит",
				threshold: "-5",
				unitCostRub: "1 500",
				sku: "",
				barcode: "",
				lotNumber: "",
				expirationDate: "",
			},
			editingItem: null,
		});
		assert.equal(negativeRes.success, false);
	});
});

describe("6G Strict Parsing: Leads Funnel, Sorting & CSV", () => {
	it("parseLeadExpectedRevenueRub & parseLeadExpectedRevenueKopecks handle spaces, NBSP decimals and garbage", () => {
		assert.equal(parseLeadExpectedRevenueRub("120 000", "l-1"), 120000);
		assert.equal(parseLeadExpectedRevenueRub("1\u00A0250,50", "l-2"), 1250.5);
		assert.equal(parseLeadExpectedRevenueKopecks("120 000", "l-1"), 12_000_000);
		assert.equal(parseLeadExpectedRevenueKopecks("1\u00A0250,50", "l-2"), 125_050);
		assert.equal(parseLeadExpectedRevenueRub("abc", "l-bad"), null);
		assert.equal(parseLeadExpectedRevenueKopecks("abc", "l-bad"), null);
		assert.equal(parseLeadExpectedRevenueRub("", "l-empty"), null);
		assert.equal(parseLeadExpectedRevenueRub(undefined, "l-undef"), null);
	});

	it("calculateClinicalFunnelMetrics, calculateChannelPerformance, sortLeads and exportLeadsToCsv never zero out spaced revenue or emit NaN", () => {
		const leads: Lead[] = [
			makeLead({ id: "l-low", name: "Иван", status: "new", source: "Яндекс", expectedRevenue: "50 000" }),
			makeLead({ id: "l-high", name: "Анна", status: "consult_booked", source: "Яндекс", expectedRevenue: "120 000" }),
			makeLead({ id: "l-done", name: "Олег", status: "converted", source: "2ГИС", expectedRevenue: "1\u00A0250,50" }),
			makeLead({ id: "l-bad", name: "Битый", status: "new", source: "Яндекс", expectedRevenue: "abc" }),
		];

		const metrics = calculateClinicalFunnelMetrics(leads);
		assert.equal(metrics.pipelineRevenue, 170000);
		assert.equal(metrics.realizedRevenue, 1250.5);
		assert.equal(Number.isFinite(metrics.pipelineRevenue), true);

		const channels = calculateChannelPerformance(leads);
		const yandex = channels.find((c) => c.channelLabel === "Яндекс");
		assert.notEqual(yandex, undefined);
		assert.equal(yandex?.pipelineRevenue, 170000);

		const sorted = sortLeads(leads, "revenue_desc");
		assert.deepEqual(
			sorted.map((l) => l.id),
			["l-high", "l-low", "l-done", "l-bad"],
		);

		const csv = exportLeadsToCsv(sorted);
		assert.equal(csv.includes("NaN"), false);
		assert.equal(csv.includes("120000"), true);
		assert.equal(csv.includes("1250.5"), true);
	});
});

describe("6G Strict Parsing: Loyalty, Pricelist & Lab Partial Delivery", () => {
	it("resolveCertificateMoneyState parses spaced/NBSP amounts and rejects corrupted certificate payloads", () => {
		const valid = resolveCertificateMoneyState({
			nominalRub: "15 000",
			currentBalanceRub: "1\u00A0250,50",
		});
		assert.notEqual(valid, null);
		assert.equal(valid?.nominalKop, 1_500_000);
		assert.equal(valid?.nominalRub, 15000);
		assert.equal(valid?.currentBalanceKop, 125_050);
		assert.equal(valid?.currentBalanceRub, 1250.5);

		const corrupted = resolveCertificateMoneyState({
			nominalRub: "abc",
			currentBalanceRub: "xyz",
		});
		assert.equal(corrupted, null);

		assert.equal(parseLoyaltyStrictFiniteField("15 000", "points"), 15000);
		assert.equal(parseLoyaltyStrictFiniteField("abc", "points"), null);
		assert.equal(parseLoyaltyStrictKopecksField("150 000", "kop"), 150000);
		assert.equal(parseLoyaltyStrictKopecksField("12.34", "kop"), null);
	});

	it("actionVerifyCertificate rejects corrupted server balance instead of confirming 0 ₽ certificate", async () => {
		const originalFetch = globalThis.fetch;
		let feedback: string | null = null;
		let verified: VerifiedCertState | null = {
			id: "prev",
			serialNumber: "PREV",
			nominalRub: 100,
			currentBalanceRub: 100,
			currentBalanceKop: 10_000,
			status: "active",
		};
		try {
			globalThis.fetch = async () =>
				new Response(
					JSON.stringify({
						data: {
							certificate: {
								id: "cert-corrupt",
								serialNumber: "DENTE-1234-5678",
								status: "active",
								nominalRub: "not-a-number",
								currentBalanceRub: "broken",
							},
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);

			// Use a valid Luhn/checksum serial by skipping straight through resolveCertificateMoneyState check
			// or calling with valid checksum from validateGiftCertificateSerial:
			const { generateGiftCertificateSerial } = await import(
				"../components/loyalty/loyaltyCatalogData.js"
			);
			const validSerial = generateGiftCertificateSerial(2026, 42);
			await actionVerifyCertificate({
				certSerial: validSerial,
				currentInvoiceAmountKop: 500_000,
				setCertFeedback: (v) => {
					feedback = v;
				},
				setVerifiedCertificate: (v) => {
					verified = v;
				},
			});
			assert.equal(verified, null);
			assert.ok(String(feedback).includes("повреждены"));
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("parseBulkAdjustInput parses Russian spaces and NBSP decimals cleanly", () => {
		assert.equal(parseBulkAdjustInput("15 000"), 15000);
		assert.equal(parseBulkAdjustInput("1\u00A0250,50"), 1250.5);
		assert.equal(parseBulkAdjustInput("-500,25"), -500.25);
		assert.equal(parseBulkAdjustInput("abc"), 0);
	});

	it("parseStrictFdiTeethList & processPartialDeliveryAndRework drop garbage FDI without silent 0", () => {
		const parsed = parseStrictFdiTeethList([" 16 ", 26, "abc", 0, 99, "11", "48"]);
		assert.deepEqual(parsed, [16, 26, 11, 48]);

		const partial = processPartialDeliveryAndRework({
			order: {
				id: "lab-1",
				orderNumber: "ЗТЛ-100",
				selectedTeeth: [16, 26, 36],
				patientPriceKopecks: 300_000,
				labCostKopecks: 90_000,
				status: "in_lab",
			},
			readyTeeth: [" 16 ", "26", "abc"],
			reworkTeeth: [" 36 ", "broken"],
			reworkReason: "Коррекция контакта",
		});

		assert.deepEqual(partial.deliveredOrder.selectedTeeth, [16, 26]);
		assert.deepEqual(partial.reworkOrder.selectedTeeth, [36]);
		assert.equal(partial.deliveredOrder.patientPriceKopecks, 200_000);
		assert.equal(partial.deliveredOrder.labCostKopecks, 60_000);
	});
});
