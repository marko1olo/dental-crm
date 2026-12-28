import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq, sql } from "drizzle-orm";
import { inventoryItems, organizations } from "../../db/schema.js";
import { calculateAlertsFromItems } from "../../routes/inventory/itemCatalog/itemCatalogQueries.js";
import { deductOrthoMaterialSafely } from "../../routes/orthodontics/materialDeduction.js";
import { resolveDefaultFallbackItems } from "../../services/inventory/fefoModules/procedureBomDefaultFallback.js";
import { seedDefaultProcedureMaterialRules } from "../../services/inventory/bomSeeds/seedRunner.js";
import { resolveInventorySafetyStock } from "../../services/inventory/inventoryConsumptionSql.js";
import { getInventoryAlerts } from "../../services/treatmentConsumables/inventoryReports.js";
import { resolveOrAutoCreateItems } from "../../services/treatmentConsumables/unifiedItemResolver.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = "autoCreatedThresholdNull6G";
const ORG_ID = fixtureUuid(NS, 1);
const PATIENT_ID = fixtureUuid(NS, 2);
const SEED_ORG_ID = fixtureUuid(NS, 3);

describe("Auto-created inventory items keep criticalThreshold=null and minQty=0 (no phantom low-stock alerts)", () => {
	let dbAvailable = true;

	before(async () => {
		try {
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx.execute(sql`SELECT 1`);
			});
		} catch (err) {
			if (isDatabaseUnavailable(err)) {
				dbAvailable = false;
				return;
			}
			throw err;
		}
		await purgeFixtureOrganizations([ORG_ID, SEED_ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Тестовая клиника нулевых порогов",
				})
				.onConflictDoNothing();
		});
		await withFixtureTenant(SEED_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: SEED_ORG_ID,
					name: "Тестовая клиника сидера BOM без порогов",
				})
				.onConflictDoNothing();
		});
	});

	after(async () => {
		if (dbAvailable) {
			await purgeFixtureOrganizations([ORG_ID, SEED_ORG_ID]);
		}
	});

	it("deductOrthoMaterialSafely, resolveOrAutoCreateItems, and DEFAULT_804N_CONSUMABLE_LINKS fallback write criticalThreshold=null and minQty=0", async () => {
		assert.ok(dbAvailable, "PostgreSQL 18 required");

		await withFixtureTenant(ORG_ID, async (tx) => {
			// 1. Orthodontics material auto-create
			const orthoRes = await deductOrthoMaterialSafely({
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				itemNamePattern: "орто-проверка-порог",
				defaultItemName: "Орто-дуга для проверки null порога",
				category: "orthodontics",
				quantity: 1,
				unit: "шт",
				notes: "Тест автосоздания без фантомного порога",
				tx,
			});
			assert.equal(orthoRes.success, true);

			// 2. Unified resolver auto-create
			const unifiedRes = await resolveOrAutoCreateItems(tx, ORG_ID, [
				{
					defaultName: "Единый расходник для проверки null порога",
					category: "consumable",
					unit: "шт",
					qty: 1,
					label: "Проверка null порога",
					patterns: ["единый-проверка-порог"],
				},
			]);
			assert.equal(unifiedRes.length, 1);

			// 3. DEFAULT_804N_CONSUMABLE_LINKS fallback branch (A06.07.003 is absent from DEFAULT_SERVICE_BOM_SEEDS)
			const fallbackRes = await resolveDefaultFallbackItems(
				tx,
				ORG_ID,
				"A06.07.003",
				{ serviceCode: "A06.07.003", serviceTitle: "", order804nCode: "A06.07.003" },
				1,
			);
			assert.ok(fallbackRes.length >= 1, "Expected A06.07.003 to create link item via DEFAULT_804N_CONSUMABLE_LINKS");

			const createdItems = await tx
				.select()
				.from(inventoryItems)
				.where(eq(inventoryItems.organizationId, ORG_ID));
			assert.ok(createdItems.length >= 3);

			for (const row of createdItems) {
				assert.equal(
					row.criticalThreshold,
					null,
					`Auto-created item «${row.name}» must have criticalThreshold=null, got ${String(row.criticalThreshold)}`,
				);
				assert.equal(
					Number(row.minQty),
					0,
					`Auto-created item «${row.name}» must have minQty=0, got ${String(row.minQty)}`,
				);
				assert.equal(
					resolveInventorySafetyStock(row.criticalThreshold, row.minQty),
					0,
					`resolveInventorySafetyStock must return 0 for «${row.name}»`,
				);
			}

			// 4. Positive stock on null-threshold cards must never trigger false low-stock alerts
			const stockedItems = createdItems.map((row) => ({
				...row,
				currentQty: "5.000",
				stockQuantity: "5.000",
			}));
			const catalogAlerts = calculateAlertsFromItems(stockedItems, "Europe/Moscow");
			assert.equal(catalogAlerts.summary.lowStockCount, 0);
			assert.equal(catalogAlerts.summary.outOfStockCount, 0);

			// Also verify DB-backed getInventoryAlerts produces zero false low-stock alerts when stock is positive
			await tx
				.update(inventoryItems)
				.set({ currentQty: "5.000", stockQuantity: "5.000" })
				.where(eq(inventoryItems.organizationId, ORG_ID));
			const reportAlerts = await getInventoryAlerts(tx, ORG_ID);
			assert.equal(reportAlerts.summary.lowStockCount, 0);
			assert.equal(reportAlerts.summary.outOfStockCount, 0);

			// 5. Control case: explicit clinic threshold > stock MUST still raise low-stock alert
			const explicitRow = stockedItems[0];
			assert.ok(explicitRow);
			const explicitAlerts = calculateAlertsFromItems(
				[{ ...explicitRow, criticalThreshold: "10.000", minQty: "10.000" }],
				"Europe/Moscow",
			);
			assert.equal(explicitAlerts.summary.lowStockCount, 1);
			assert.equal(resolveInventorySafetyStock("10.000", "10.000"), 10);
		});
	});

	it("seedDefaultProcedureMaterialRules writes criticalThreshold=null and minQty=0 for all seeded BOM items (zero false low-stock alerts)", async () => {
		assert.ok(dbAvailable, "PostgreSQL 18 required");

		await withFixtureTenant(SEED_ORG_ID, async (tx) => {
			const seeded = await seedDefaultProcedureMaterialRules(SEED_ORG_ID, tx);
			assert.ok(seeded.createdItemsCount > 0, "Expected BOM seeder to create inventory items");

			const seededItems = await tx
				.select()
				.from(inventoryItems)
				.where(eq(inventoryItems.organizationId, SEED_ORG_ID));
			assert.equal(seededItems.length, seeded.createdItemsCount);

			for (const row of seededItems) {
				assert.equal(
					row.criticalThreshold,
					null,
					`Seeded BOM item «${row.name}» must have criticalThreshold=null, got ${String(row.criticalThreshold)}`,
				);
				assert.equal(
					Number(row.minQty),
					0,
					`Seeded BOM item «${row.name}» must have minQty=0, got ${String(row.minQty)}`,
				);
				assert.equal(
					resolveInventorySafetyStock(row.criticalThreshold, row.minQty),
					0,
					`resolveInventorySafetyStock must return 0 for seeded item «${row.name}»`,
				);
			}

			// Stock=1 is below all former phantom thresholds (2..100), so zero false low-stock alerts may appear
			await tx
				.update(inventoryItems)
				.set({ currentQty: "1.000", stockQuantity: "1.000" })
				.where(eq(inventoryItems.organizationId, SEED_ORG_ID));
			const lowStockItems = seededItems.map((row) => ({
				...row,
				currentQty: "1.000",
				stockQuantity: "1.000",
			}));
			const catalogAlerts = calculateAlertsFromItems(lowStockItems, "Europe/Moscow");
			assert.equal(catalogAlerts.summary.lowStockCount, 0);
			assert.equal(catalogAlerts.summary.outOfStockCount, 0);

			const reportAlerts = await getInventoryAlerts(tx, SEED_ORG_ID);
			assert.equal(reportAlerts.summary.lowStockCount, 0);
			assert.equal(reportAlerts.summary.outOfStockCount, 0);
		});
	});
});
