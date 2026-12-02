import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { isDeductibleQuantity } from "@dental/shared";
import { inventoryItems, organizations } from "../../db/schema.js";
import { resolveDeficitOnReceipt } from "../../services/inventory/fefoModules/softOverdraftHandler.js";
import { lockAndAggregateInventoryItems } from "../../services/treatmentConsumables/stockDeductionModules/inventoryItemLocker.js";
import type { AggregatedRawMaterial } from "../../services/treatmentConsumables/stockDeductionModules/inventoryItemMatcher.js";
import { InsufficientStockError } from "../../services/treatmentConsumables/types.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = "materialDeductionDeadlockFree";
const ORG_ID = fixtureUuid(NS, 1);
const ID_Z = "ffffffff-ffff-4fff-8fff-fffffffffff3";
const ID_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const ID_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";

describe("Medical Inventory Material Deduction Invariants", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("validates deductible quantities strictly (positive finite numbers only)", () => {
		assert.equal(isDeductibleQuantity(1), true);
		assert.equal(isDeductibleQuantity(0.5), true);
		assert.equal(isDeductibleQuantity(100), true);

		assert.equal(isDeductibleQuantity(0), false);
		assert.equal(isDeductibleQuantity(-1), false);
		assert.equal(isDeductibleQuantity(Number.NaN), false);
		assert.equal(isDeductibleQuantity(Number.POSITIVE_INFINITY), false);
	});

	it("formats clear InsufficientStockError messages with required vs available quantities", () => {
		const error = new InsufficientStockError({
			inventoryItemId: "item-composite-a2",
			inventoryItemName: "Filtek Ultimate A2 (шприц 4г)",
			availableStock: 2,
			requiredStock: 5,
		});

		assert.equal(error.statusCode, 400);
		assert.equal(error.error, "InsufficientStock");
		assert.equal(error.availableStock, 2);
		assert.equal(error.requiredStock, 5);
		assert.ok(error.message.includes("Filtek Ultimate A2"));
		assert.ok(error.message.includes("требуется 5"));
		assert.ok(error.message.includes("в наличии 2"));
	});

	it("lockAndAggregateInventoryItems locks rows FOR UPDATE in PG18 and merges duplicate material keys", async () => {
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Склада Тест",
			});
			const insertedRows = await tx
				.insert(inventoryItems)
				.values([
					{ id: ID_Z, organizationId: ORG_ID, name: "Цирконий", unit: "pcs", stockQuantity: "10" },
					{ id: ID_A, organizationId: ORG_ID, name: "Ультракаин", unit: "carpule", stockQuantity: "10" },
					{ id: ID_B, organizationId: ORG_ID, name: "Оптибонд", unit: "pcs", stockQuantity: "10" },
				])
				.returning();

			const rowZ = insertedRows.find((r) => r.id === ID_Z);
			const rowA = insertedRows.find((r) => r.id === ID_A);
			const rowB = insertedRows.find((r) => r.id === ID_B);
			assert.ok(rowZ && rowA && rowB);

			const aggregated = new Map<string, AggregatedRawMaterial>([
				["z-item", { key: "z-item", name: "Цирконий", quantity: 1, unit: "pcs" }],
				["a-item-1", { key: "a-item-1", name: "Ультракаин", quantity: 2, unit: "carpule" }],
				["a-item-2", { key: "a-item-2", name: "Ультракаин дубль", quantity: 3, unit: "carpule" }],
				["b-item", { key: "b-item", name: "Оптибонд", quantity: 0.5, unit: "pcs" }],
			]);

			const keyToItemMap = new Map([
				["z-item", rowZ],
				["a-item-1", rowA],
				["a-item-2", rowA],
				["b-item", rowB],
			]);

			const resolved = await lockAndAggregateInventoryItems(
				tx,
				ORG_ID,
				aggregated,
				keyToItemMap,
			);

			assert.equal(resolved.length, 3);
			const anestheticEntry = resolved.find((entry) => entry.item.id === ID_A);
			assert.ok(anestheticEntry);
			assert.equal(anestheticEntry.requiredQty, 5);

			const empty = await lockAndAggregateInventoryItems(tx, ORG_ID, new Map(), new Map());
			assert.deepEqual(empty, []);
		});
	});

	it("resolveDeficitOnReceipt reconciles negative soft-overdraft warehouse balances on batch receipt", () => {
		const partiallyClosed = resolveDeficitOnReceipt(-5, 3);
		assert.equal(partiallyClosed.deficit, 5);
		assert.equal(partiallyClosed.remainingInBatch, 0);
		assert.equal(partiallyClosed.isDepletedByDeficit, true);
		assert.equal(partiallyClosed.newStock, -2);

		const fullyClosed = resolveDeficitOnReceipt(-3, 5);
		assert.equal(fullyClosed.deficit, 3);
		assert.equal(fullyClosed.remainingInBatch, 2);
		assert.equal(fullyClosed.isDepletedByDeficit, false);
		assert.equal(fullyClosed.newStock, 2);

		const positiveStock = resolveDeficitOnReceipt(4, 5);
		assert.equal(positiveStock.deficit, 0);
		assert.equal(positiveStock.remainingInBatch, 5);
		assert.equal(positiveStock.isDepletedByDeficit, false);
		assert.equal(positiveStock.newStock, 9);
	});
});
