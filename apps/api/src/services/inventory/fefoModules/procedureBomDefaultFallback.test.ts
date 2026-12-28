import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import { inventoryItems, organizations } from "../../../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../../tests/support/fixtureOrganizations.js";
import { THERAPY_RESTORATION_BOM_SEED } from "../bomSeeds/therapyRestorationBomSeed.js";
import { resolveDefaultFallbackItems } from "./procedureBomDefaultFallback.js";

const NS = "procedureBomDefaultFallbackTest";
const ORG_ID = fixtureUuid(NS, 1);

describe("procedureBomDefaultFallback (integer kopecks SSOT, Mandate 8bm)", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "BOM Fallback Fixture Clinic" })
				.onConflictDoNothing();
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("inserts missing BOM materials with exact bigint defaultUnitCostKopecks (no float Rub conversion) and reuses existing items", async () => {
		const serviceCode = THERAPY_RESTORATION_BOM_SEED.serviceCode;
		const meta = {
			serviceCode,
			serviceTitle: "",
			order804nCode: "",
		};

		const firstPass = await withFixtureTenant(ORG_ID, (tx) =>
			resolveDefaultFallbackItems(tx, ORG_ID, serviceCode, meta, 2),
		);
		assert.equal(firstPass.length, THERAPY_RESTORATION_BOM_SEED.materials.length);

		const createdItems = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(inventoryItems)
				.where(eq(inventoryItems.organizationId, ORG_ID)),
		);
		assert.equal(createdItems.length, THERAPY_RESTORATION_BOM_SEED.materials.length);

		for (const mat of THERAPY_RESTORATION_BOM_SEED.materials) {
			const row = createdItems.find((item) => item.name === mat.name);
			assert.ok(row, `Missing seeded inventory item: ${mat.name}`);
			assert.equal(row.unitCostKopecks, BigInt(mat.defaultUnitCostKopecks));
			assert.equal(row.pricePerUnitKopecks, BigInt(mat.defaultUnitCostKopecks));
			assert.equal(row.criticalThreshold, null, `Auto-created item ${mat.name} must not invent criticalThreshold`);
			assert.equal(Number(row.minQty), 0, `Auto-created item ${mat.name} must keep minQty at 0`);
			const deducted = firstPass.find((d) => d.inventoryItemId === row.id);
			assert.ok(deducted);
			assert.equal(deducted.quantity, mat.quantityToDeduct * 2);
		}

		// Repeat call must reuse existing inventoryItems without duplicating rows
		const secondPass = await withFixtureTenant(ORG_ID, (tx) =>
			resolveDefaultFallbackItems(tx, ORG_ID, serviceCode, meta, 1),
		);
		assert.equal(secondPass.length, THERAPY_RESTORATION_BOM_SEED.materials.length);
		const afterRepeat = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({ id: inventoryItems.id })
				.from(inventoryItems)
				.where(and(eq(inventoryItems.organizationId, ORG_ID))),
		);
		assert.equal(afterRepeat.length, THERAPY_RESTORATION_BOM_SEED.materials.length);
	});

	it("returns empty array without creating rows for an unknown service code", async () => {
		const unknownCode = "ZZ.99.999.999";
		const beforeRows = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({ id: inventoryItems.id })
				.from(inventoryItems)
				.where(eq(inventoryItems.organizationId, ORG_ID)),
		);
		const result = await withFixtureTenant(ORG_ID, (tx) =>
			resolveDefaultFallbackItems(
				tx,
				ORG_ID,
				unknownCode,
				{ serviceCode: unknownCode, serviceTitle: "", order804nCode: "" },
				1,
			),
		);
		assert.deepEqual(result, []);
		const afterRows = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({ id: inventoryItems.id })
				.from(inventoryItems)
				.where(eq(inventoryItems.organizationId, ORG_ID)),
		);
		assert.equal(afterRows.length, beforeRows.length);
	});
});
