import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import {
	inventoryItems,
	inventorySuppliers,
	inventoryTransactions,
	organizations,
	purchaseOrderItems,
	purchaseOrders,
	stockBatches,
	supplierSkuMappings,
} from "../../db/schema.js";
import { executeSterilizationConsumablesDeduction } from "../../routes/sanpin/sterilizationModules/handlers/sterilizationConsumablesDeduction.js";
import { seedWarehouseAndInventory } from "../../services/demo/deepSeeder/sanpinModules/crmWarehouseLabSeederModule.js";
import { computeNetConsumptionDelta } from "../../services/inventory/inventoryConsumptionSql.js";
import { ReorderSuggestionService } from "../../services/reorderSuggestionService.js";
import { computeProcurementForecast } from "../../services/supplyEdo/procurementForecastService.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const FIXTURE = "warehouseRot050ProcurementAndSeeder";
const ORG_ID = fixtureUuid(FIXTURE, 1);
const LEGACY_ITEM_ID = fixtureUuid(FIXTURE, 2);
const PARITY_NEG_ZERO_USAGE_ITEM_ID = fixtureUuid(FIXTURE, 3);
const PARITY_CUSTOM_LEAD_ITEM_ID = fixtureUuid(FIXTURE, 4);
const PARITY_ON_ORDER_ITEM_ID = fixtureUuid(FIXTURE, 5);
const PARITY_SUPPLIER_ID = fixtureUuid(FIXTURE, 6);
const PARITY_OPEN_PO_ID = fixtureUuid(FIXTURE, 7);
const PARITY_OLD_45D_ITEM_ID = fixtureUuid(FIXTURE, 8);

describe("ROT-050 Warehouse procurement math & idempotent seeder (PG18)", () => {
	let databaseReady = true;

	before(async () => {
		try {
			await purgeFixtureOrganizations([ORG_ID]);
		} catch (error) {
			if (!isDatabaseUnavailable(error)) throw error;
			databaseReady = false;
			return;
		}

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Клиника ROT-050 Склад Тест",
				})
				.onConflictDoNothing();
		});
	});

	after(async () => {
		if (databaseReady) {
			await purgeFixtureOrganizations([ORG_ID]);
		}
	});

	test("1. sterilizationConsumablesDeduction writes negative qty and quantityChanged on emergency_overdraft", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 недоступен для теста");

		const result = await withFixtureTenant(ORG_ID, async (tx) => {
			return executeSterilizationConsumablesDeduction(
				{
					organizationId: ORG_ID,
					count: 40,
					cycleNumber: 77,
				},
				tx,
			);
		});

		assert.equal(result.success, true);
		assert.equal(result.deductedItems.length, 2);

		await withFixtureTenant(ORG_ID, async (tx) => {
			const txs = await tx
				.select({
					transactionType: inventoryTransactions.transactionType,
					qty: inventoryTransactions.qty,
					quantityChanged: inventoryTransactions.quantityChanged,
				})
				.from(inventoryTransactions)
				.where(eq(inventoryTransactions.organizationId, ORG_ID));

			assert.equal(txs.length, 2);
			for (const row of txs) {
				assert.equal(row.transactionType, "emergency_overdraft");
				assert.ok(Number(row.qty) < 0, `qty must be negative, got ${row.qty}`);
				assert.ok(Number(row.quantityChanged) < 0, `quantityChanged must be negative, got ${row.quantityChanged}`);
				assert.equal(Number(row.qty), Number(row.quantityChanged));
			}

			const pouchTx = txs.find((r) => Number(r.quantityChanged) === -40);
			assert.ok(pouchTx, "Expected -40 pouch deduction row");

			const createdItems = await tx
				.select({
					name: inventoryItems.name,
					criticalThreshold: inventoryItems.criticalThreshold,
					minQty: inventoryItems.minQty,
				})
				.from(inventoryItems)
				.where(eq(inventoryItems.organizationId, ORG_ID));
			assert.equal(createdItems.length, 2);
			for (const item of createdItems) {
				assert.equal(
					item.criticalThreshold,
					null,
					`Auto-created sterilization item ${item.name} must have null criticalThreshold`,
				);
				assert.equal(
					Number(item.minQty),
					0,
					`Auto-created sterilization item ${item.name} must have minQty=0`,
				);
			}
		});
	});

	test("2. reorderSuggestionService & procurementForecastService both count legacy qty:+40 / quantityChanged:-40 emergency_overdraft rows", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 недоступен для теста");

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(inventoryItems).values({
				id: LEGACY_ITEM_ID,
				organizationId: ORG_ID,
				name: "Крафт-пакет тестовый legacy",
				category: "consumable",
				unit: "шт",
				currentQty: "-52",
				stockQuantity: "-52",
				minQty: "20",
				criticalThreshold: "20",
				unitCostKopecks: 0n,
				pricePerUnitKopecks: 0n,
			});

			// Legacy bug shape: positive qty, negative quantityChanged
			await tx.insert(inventoryTransactions).values({
				organizationId: ORG_ID,
				itemId: LEGACY_ITEM_ID,
				inventoryItemId: LEGACY_ITEM_ID,
				transactionType: "emergency_overdraft",
				qty: "40",
				quantityChanged: "-40",
				unitCostKopecks: 0n,
				isOverdraft: true,
			});

			// Second legacy shape: positive qty, null quantityChanged
			await tx.insert(inventoryTransactions).values({
				organizationId: ORG_ID,
				itemId: LEGACY_ITEM_ID,
				inventoryItemId: LEGACY_ITEM_ID,
				transactionType: "emergency_overdraft",
				qty: "12",
				quantityChanged: null,
				unitCostKopecks: 0n,
				isOverdraft: true,
			});

			// Positive receipt must NOT be counted as consumption
			await tx.insert(inventoryTransactions).values({
				organizationId: ORG_ID,
				itemId: LEGACY_ITEM_ID,
				inventoryItemId: LEGACY_ITEM_ID,
				transactionType: "receipt",
				qty: "100",
				quantityChanged: "100",
				unitCostKopecks: 0n,
				isOverdraft: false,
			});

			// Storno reversal of 10 units must reduce net consumption from 52 to 42
			await tx.insert(inventoryTransactions).values({
				organizationId: ORG_ID,
				itemId: LEGACY_ITEM_ID,
				inventoryItemId: LEGACY_ITEM_ID,
				transactionType: "storno",
				qty: "10",
				quantityChanged: "10",
				unitCostKopecks: 0n,
				isOverdraft: false,
			});

			const reorder = await ReorderSuggestionService.getSuggestions(ORG_ID, {
				lookbackDays: 90,
				coverDays: 30,
				tx,
			});
			const suggestion = reorder.suggestions.find(
				(s) => s.inventoryItemId === LEGACY_ITEM_ID,
			);
			assert.ok(suggestion, "Legacy item missing from reorder suggestions");
			assert.equal(suggestion.usage90d, 42, `Expected net usage90d=42 (40+12-10 storno, receipt excluded), got ${suggestion.usage90d}`);
			assert.equal(suggestion.unitPriceKopecks, 0);

			const forecast = await computeProcurementForecast(tx, ORG_ID, {
				onlyDeficit: true,
			});
			const forecastRow = forecast.items.find(
				(f) => f.inventoryItemId === LEGACY_ITEM_ID,
			);
			assert.ok(forecastRow, "Legacy item missing from procurement forecast");
			// 42 / 30 = 1.4 exact!
			assert.equal(forecastRow.avgDailyUsage30d, 1.4);
			assert.equal(forecastRow.leadTimeDays, 5);
			assert.equal(forecastRow.estimatedUnitCostKopecks, 0);
			// Strict 1:1 parity between 30d procurement forecast and 90d reorder suggestion
			assert.equal(
				forecastRow.reorderPointUnits,
				suggestion.reorderPoint,
				`ROP mismatch: forecast=${forecastRow.reorderPointUnits} vs reorder=${suggestion.reorderPoint}`,
			);
			assert.equal(
				forecastRow.suggestedOrderBaseUnits,
				suggestion.suggestedQuantity,
				`Suggested qty mismatch (67 vs 74 regression): forecast=${forecastRow.suggestedOrderBaseUnits} vs reorder=${suggestion.suggestedQuantity}`,
			);
			assert.equal(forecastRow.estimatedLineTotalKopecks, 0);
		});
	});

	test("2b. Real PG18 parity: ReorderSuggestionService === computeProcurementForecast across zero usage, negative stock, storno, custom leadTime, >30d vs <=30d, and open POs", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 недоступен для теста");

		// Pure formula helper parity check (storno subtracts, receipt ignored, consumption counted)
		assert.equal(computeNetConsumptionDelta("emergency_overdraft", -40), 40);
		assert.equal(computeNetConsumptionDelta("emergency_overdraft", 40), 40);
		assert.equal(computeNetConsumptionDelta("storno", 10), -10);
		assert.equal(computeNetConsumptionDelta("receipt", 100), 0);

		const daysAgo45 = new Date(Date.now() - 45 * 86_400_000);
		const daysAgo10 = new Date(Date.now() - 10 * 86_400_000);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(inventorySuppliers).values({
				id: PARITY_SUPPLIER_ID,
				organizationId: ORG_ID,
				name: "Поставщик Паритет 12д",
				edoOperator: "manual",
				leadTimeDays: 12,
				isActive: true,
			});

			await tx.insert(inventoryItems).values([
				{
					id: PARITY_NEG_ZERO_USAGE_ITEM_ID,
					organizationId: ORG_ID,
					name: "Паритет: расход 0 и отрицательный остаток",
					category: "consumable",
					unit: "шт",
					currentQty: "-5",
					stockQuantity: "-5",
					minQty: "20",
					criticalThreshold: "20",
					unitCostKopecks: 0n,
					pricePerUnitKopecks: 0n,
				},
				{
					id: PARITY_CUSTOM_LEAD_ITEM_ID,
					organizationId: ORG_ID,
					name: "Паритет: поставщик 12 дней и цена 150,50 ₽",
					category: "material",
					unit: "шт",
					currentQty: "1",
					stockQuantity: "1",
					minQty: "4",
					criticalThreshold: "4",
					unitCostKopecks: 15050n,
					pricePerUnitKopecks: 15050n,
				},
				{
					id: PARITY_ON_ORDER_ITEM_ID,
					organizationId: ORG_ID,
					name: "Паритет: открытый заказ в пути",
					category: "material",
					unit: "шт",
					currentQty: "2",
					stockQuantity: "2",
					minQty: "10",
					criticalThreshold: "10",
					unitCostKopecks: 20000n,
					pricePerUnitKopecks: 20000n,
				},
				{
					id: PARITY_OLD_45D_ITEM_ID,
					organizationId: ORG_ID,
					name: "Паритет: расход 45 дней назад (>30д но <=90д)",
					category: "material",
					unit: "шт",
					currentQty: "-2",
					stockQuantity: "-2",
					minQty: "10",
					criticalThreshold: "10",
					unitCostKopecks: 10000n,
					pricePerUnitKopecks: 10000n,
				},
			]);

			await tx.insert(supplierSkuMappings).values({
				organizationId: ORG_ID,
				supplierId: PARITY_SUPPLIER_ID,
				supplierSku: "SUP-PARITY-12",
				supplierItemName: "Позиция 12д",
				inventoryItemId: PARITY_CUSTOM_LEAD_ITEM_ID,
				packMultiplier: 1,
				lastUnitCostKopecks: 15050n,
			});

			// Open sent PO with 4 units remaining (ordered 6, received 2)
			await tx.insert(purchaseOrders).values({
				id: PARITY_OPEN_PO_ID,
				organizationId: ORG_ID,
				supplierId: PARITY_SUPPLIER_ID,
				orderNumber: "PO-PARITY-OPEN-01",
				status: "partially_received",
				totalKopecks: 120000n,
			});
			await tx.insert(purchaseOrderItems).values({
				organizationId: ORG_ID,
				purchaseOrderId: PARITY_OPEN_PO_ID,
				inventoryItemId: PARITY_ON_ORDER_ITEM_ID,
				itemTitle: "Паритет: открытый заказ в пути",
				orderedPacks: 6,
				packMultiplier: 1,
				orderedBaseUnits: 6,
				receivedBaseUnits: 2,
				unitCostKopecks: 20000n,
				lineTotalKopecks: 120000n,
			});

			await tx.insert(inventoryTransactions).values([
				// Custom lead time item: 90 units consumed in 10d -> daily 1.0, leadTime 12 -> ROP=12, cover=30 -> 12+30-1 = 41
				{
					organizationId: ORG_ID,
					itemId: PARITY_CUSTOM_LEAD_ITEM_ID,
					inventoryItemId: PARITY_CUSTOM_LEAD_ITEM_ID,
					transactionType: "consumption",
					qty: "-100",
					quantityChanged: "-100",
					unitCostKopecks: 15050n,
					createdAt: daysAgo10,
				},
				{
					organizationId: ORG_ID,
					itemId: PARITY_CUSTOM_LEAD_ITEM_ID,
					inventoryItemId: PARITY_CUSTOM_LEAD_ITEM_ID,
					transactionType: "storno",
					qty: "10",
					quantityChanged: "10",
					unitCostKopecks: 15050n,
					createdAt: daysAgo10,
				},
				// On-order item: 90 units in 10d -> daily 1.0, ROP=10, available=2+4=6, cover=30 -> 10+30-6 = 34
				{
					organizationId: ORG_ID,
					itemId: PARITY_ON_ORDER_ITEM_ID,
					inventoryItemId: PARITY_ON_ORDER_ITEM_ID,
					transactionType: "write_off",
					qty: "-90",
					quantityChanged: "-90",
					unitCostKopecks: 20000n,
					createdAt: daysAgo10,
				},
				// >30d (45d ago) consumption: 90 units -> 30d window is 0, 90d window is 90 -> BOTH engines use 90d dailyUsage=1.0
				{
					organizationId: ORG_ID,
					itemId: PARITY_OLD_45D_ITEM_ID,
					inventoryItemId: PARITY_OLD_45D_ITEM_ID,
					transactionType: "usage",
					qty: "-90",
					quantityChanged: "-90",
					unitCostKopecks: 10000n,
					createdAt: daysAgo45,
				},
			]);

			const [reorder, forecast] = await Promise.all([
				ReorderSuggestionService.getSuggestions(ORG_ID, {
					lookbackDays: 90,
					coverDays: 30,
					tx,
				}),
				computeProcurementForecast(tx, ORG_ID, { onlyDeficit: false }),
			]);

			const parityIds = [
				PARITY_NEG_ZERO_USAGE_ITEM_ID,
				PARITY_CUSTOM_LEAD_ITEM_ID,
				PARITY_ON_ORDER_ITEM_ID,
				PARITY_OLD_45D_ITEM_ID,
			];

			for (const itemId of parityIds) {
				const r = reorder.suggestions.find((s) => s.inventoryItemId === itemId);
				const f = forecast.items.find((row) => row.inventoryItemId === itemId);
				assert.ok(r, `Missing reorder suggestion for ${itemId}`);
				assert.ok(f, `Missing forecast row for ${itemId}`);
				assert.equal(f.leadTimeDays, r.leadTimeDays, `leadTimeDays mismatch for ${itemId}`);
				assert.equal(f.reorderPointUnits, r.reorderPoint, `reorderPoint mismatch for ${itemId}`);
				assert.equal(
					f.suggestedOrderBaseUnits,
					r.suggestedQuantity,
					`suggestedQty mismatch for ${itemId}: forecast=${f.suggestedOrderBaseUnits} vs reorder=${r.suggestedQuantity}`,
				);
				assert.equal(f.estimatedUnitCostKopecks, r.unitPriceKopecks, `unitCost mismatch for ${itemId}`);
				assert.equal(f.estimatedLineTotalKopecks, r.estimatedCostKopecks, `lineTotal mismatch for ${itemId}`);
			}

			// Exact value checks (kill constant-tuning mutations!)
			const zeroUsageF = forecast.items.find((row) => row.inventoryItemId === PARITY_NEG_ZERO_USAGE_ITEM_ID)!;
			assert.equal(zeroUsageF.suggestedOrderBaseUnits, 25); // 20 - (-5) = 25
			assert.equal(zeroUsageF.estimatedUnitCostKopecks, 0);

			const customLeadR = reorder.suggestions.find((s) => s.inventoryItemId === PARITY_CUSTOM_LEAD_ITEM_ID)!;
			assert.equal(customLeadR.leadTimeDays, 12);
			assert.equal(customLeadR.suggestedQuantity, 41); // ROP=12 + cover=30 - stock=1
			assert.equal(customLeadR.unitPriceRub, 150.5); // kopecksToRubles exact!
			assert.equal(customLeadR.estimatedCostKopecks, 41 * 15050);

			const onOrderR = reorder.suggestions.find((s) => s.inventoryItemId === PARITY_ON_ORDER_ITEM_ID)!;
			assert.equal(onOrderR.onOrder, 4);
			assert.equal(onOrderR.suggestedQuantity, 34); // 10 + 30 - (2 + 4)

			const old45F = forecast.items.find((row) => row.inventoryItemId === PARITY_OLD_45D_ITEM_ID)!;
			assert.equal(old45F.avgDailyUsage30d, 0); // 45d ago excluded from 30d metric
			assert.equal(old45F.suggestedOrderBaseUnits, 42); // ROP=10 + cover=30 - (-2) = 42
		});
	});

	test("3. seedWarehouseAndInventory is idempotent on repeated calls, migrates legacy brand names, and deduplicates unreferenced legacy clones", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 недоступен для теста");

		// Pre-insert a legacy branded row + an unreferenced duplicate clone + a referenced duplicate + sterilization indicator brand
		await withFixtureTenant(ORG_ID, async (tx) => {
			const [canonicalAdhesive] = await tx
				.insert(inventoryItems)
				.values({
					organizationId: ORG_ID,
					name: "Адгезивная система OptiBond FL (набор 8 мл)",
					category: "material",
					unit: "уп",
					currentQty: "5.000",
					stockQuantity: "5.000",
					minQty: "1.000",
					pricePerUnit: "6800.00",
					unitCostKopecks: 680000n,
					pricePerUnitKopecks: 680000n,
					lotNumber: "OBF-772",
					expirationDate: "2027-06-30",
				})
				.returning({ id: inventoryItems.id });
			const [dupAdhesive] = await tx
				.insert(inventoryItems)
				.values({
					organizationId: ORG_ID,
					name: "Адгезивная система OptiBond FL (набор 8 мл)",
					category: "material",
					unit: "уп",
					currentQty: "5.000",
					stockQuantity: "5.000",
					minQty: "1.000",
					pricePerUnit: "6800.00",
					unitCostKopecks: 680000n,
					pricePerUnitKopecks: 680000n,
					lotNumber: "OBF-772",
					expirationDate: "2027-06-30",
				})
				.returning({ id: inventoryItems.id });
			assert.ok(canonicalAdhesive?.id && dupAdhesive?.id);
			// Attach a real transaction to the duplicate row to prove FK re-parenting + dedup in same TX
			await tx.insert(inventoryTransactions).values({
				organizationId: ORG_ID,
				itemId: dupAdhesive.id,
				inventoryItemId: dupAdhesive.id,
				transactionType: "usage",
				qty: "-1",
				quantityChanged: "-1",
				unitCostKopecks: 680000n,
				isOverdraft: false,
			});
			await tx.insert(inventoryItems).values({
				organizationId: ORG_ID,
				name: "Индикаторы стерилизации 5 класс интегратор (Винар МедИС / ИнТест)",
				category: "consumable",
				unit: "шт",
				currentQty: "-2.000",
				stockQuantity: "-2.000",
				minQty: "5.000",
				pricePerUnit: "0.00",
				unitCostKopecks: 0n,
				pricePerUnitKopecks: 0n,
			});
			await tx.insert(inventoryItems).values({
				organizationId: ORG_ID,
				name: "Иглы стоматологические карпульные 0.3 x 25 мм",
				category: "material",
				unit: "шт",
				currentQty: "100.000",
				stockQuantity: "100.000",
				minQty: "20.000",
				pricePerUnit: "15.00",
				unitCostKopecks: 1500n,
				pricePerUnitKopecks: 1500n,
				lotNumber: "NDL-441",
				expirationDate: "2029-01-01",
			});
		});

		const firstWarehouseId = await withFixtureTenant(ORG_ID, async (tx) => {
			return seedWarehouseAndInventory(tx, ORG_ID);
		});
		const countAfterFirst = await withFixtureTenant(ORG_ID, async (tx) => {
			const rows = await tx
				.select({ id: inventoryItems.id, name: inventoryItems.name })
				.from(inventoryItems)
				.where(eq(inventoryItems.organizationId, ORG_ID));
			return rows.length;
		});

		const secondWarehouseId = await withFixtureTenant(ORG_ID, async (tx) => {
			return seedWarehouseAndInventory(tx, ORG_ID);
		});
		const countAfterSecond = await withFixtureTenant(ORG_ID, async (tx) => {
			const rows = await tx
				.select({ id: inventoryItems.id, name: inventoryItems.name })
				.from(inventoryItems)
				.where(eq(inventoryItems.organizationId, ORG_ID));
			return rows.length;
		});

		assert.ok(firstWarehouseId, "First run must return warehouseId");
		assert.equal(secondWarehouseId, firstWarehouseId, "Second run must return same existing warehouseId");
		assert.equal(countAfterSecond, countAfterFirst, "2x seedWarehouseAndInventory must not insert duplicate rows");

		await withFixtureTenant(ORG_ID, async (tx) => {
			const adhesiveRows = await tx
				.select({ id: inventoryItems.id, name: inventoryItems.name })
				.from(inventoryItems)
				.where(
					and(
						eq(inventoryItems.organizationId, ORG_ID),
						eq(inventoryItems.name, "Адгезивная система IV поколения (набор 8 мл)"),
					),
				);
			assert.equal(adhesiveRows.length, 1, "Migrated adhesive item must exist once (duplicate removed)");

			const legacyOptiBondRows = await tx
				.select({ id: inventoryItems.id })
				.from(inventoryItems)
				.where(
					and(
						eq(inventoryItems.organizationId, ORG_ID),
						eq(inventoryItems.name, "Адгезивная система OptiBond FL (набор 8 мл)"),
					),
				);
			assert.equal(legacyOptiBondRows.length, 0, "Legacy brand name OptiBond FL must be migrated");

			const articaineRows = await tx
				.select({ id: inventoryItems.id })
				.from(inventoryItems)
				.where(
					and(
						eq(inventoryItems.organizationId, ORG_ID),
						eq(inventoryItems.name, "Артикаин 4% с эпинефрином 1:200 000 (карпулы 1,7 мл)"),
					),
				);
			assert.equal(articaineRows.length, 1, "Артикаин 4% must not duplicate");

			const needleCanonicalRows = await tx
				.select({ id: inventoryItems.id })
				.from(inventoryItems)
				.where(
					and(
						eq(inventoryItems.organizationId, ORG_ID),
						eq(inventoryItems.name, "Иглы стоматологические карпульные 0,3 × 25 мм"),
					),
				);
			assert.equal(needleCanonicalRows.length, 1, "NDL-441 canonical typography must exist once");
			const needleLegacyRows = await tx
				.select({ id: inventoryItems.id })
				.from(inventoryItems)
				.where(
					and(
						eq(inventoryItems.organizationId, ORG_ID),
						eq(inventoryItems.name, "Иглы стоматологические карпульные 0.3 x 25 мм"),
					),
				);
			assert.equal(needleLegacyRows.length, 0, "Legacy 0.3 x 25 мм name must be migrated");

			const allSeeded = await tx
				.select({ name: inventoryItems.name })
				.from(inventoryItems)
				.where(eq(inventoryItems.organizationId, ORG_ID));
			const forbiddenBrandRe = /\b(?:OptiBond|Ceram\.x|INPUL|Vicryl|Straumann|Roxolid|Винар|МедИС|ИнТест)\b/i;
			for (const row of allSeeded) {
				assert.equal(
					forbiddenBrandRe.test(row.name),
					false,
					`Seeded inventory item contains commercial brand: ${row.name}`,
				);
			}

			const batches = await tx
				.select({ inventoryItemId: stockBatches.inventoryItemId, batchNumber: stockBatches.batchNumber })
				.from(stockBatches)
				.where(
					and(
						eq(stockBatches.organizationId, ORG_ID),
						eq(stockBatches.warehouseId, firstWarehouseId),
					),
				);
			const uniqueKeys = new Set(batches.map((b) => `${b.inventoryItemId}::${b.batchNumber}`));
			assert.equal(batches.length, 6, `Expected 6 demo batches, got ${batches.length}`);
			assert.equal(uniqueKeys.size, batches.length, "Duplicate stock batches detected");
		});
	});
});
