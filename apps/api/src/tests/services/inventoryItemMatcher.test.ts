import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { inventoryItems, organizations } from "../../db/schema.js";
import {
	matchAndCreateInventoryItems,
	matchesLegacyStockSynonym,
	type AggregatedRawMaterial,
} from "../../services/treatmentConsumables/stockDeductionModules/inventoryItemMatcher.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = `inventoryItemMatcher_${Date.now()}`;
const ORG_ID = fixtureUuid(NS, 1);
const SUTURE_ID = fixtureUuid(NS, 2);
const NEEDLE_ID = fixtureUuid(NS, 3);

describe("inventoryItemMatcher: Cyrillic word boundary & suture vs needle isolation", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("не матчит карпульную иглу на полиглактин (пол[игла]ктин) и шовный материал", () => {
		const sutureRow =
			"шовный материал рассасывающийся полиглактин 4-0 с атравматической иглой";
		assert.equal(matchesLegacyStockSynonym("игла карпульная 30g", "", sutureRow), false);
		assert.equal(matchesLegacyStockSynonym("mat_needle_30g", "игла карпульная 30g", sutureRow), false);
		assert.equal(matchesLegacyStockSynonym("игла карпульная 30g", "", "игла атравматическая 4-0"), false);
		assert.equal(matchesLegacyStockSynonym("шовный полиглактин 4-0", "", "игла карпульная 30g"), false);
		assert.equal(matchesLegacyStockSynonym("игла карпульная 30g", "", "игла ирригационная эндодонтическая"), false);
		assert.equal(matchesLegacyStockSynonym("filtek ultimate", "", "filtek z250"), false);
	});

	it("корректно матчит карпульные иглы и артикаин по границам слов", () => {
		assert.equal(matchesLegacyStockSynonym("игла карпульная 30g", "", "иглы карпульные 0.3x21 мм"), true);
		assert.equal(matchesLegacyStockSynonym("mat_needle_30g", "карпульная игла 30g", "игла 30g"), true);
		assert.equal(matchesLegacyStockSynonym("игла эндодонтическая", "", "игла ирригационная эндодонтическая"), true);
		assert.equal(matchesLegacyStockSynonym("артикаин 4%", "", "анестетик артикаиновый 4% 1.7 мл"), true);
		assert.equal(matchesLegacyStockSynonym("артикаин", "", "лидокаин 2%"), false);
		assert.equal(matchesLegacyStockSynonym("", "", "игла карпульная 30g"), false);
	});

	it("в PG18 создаёт отдельную позицию карпульной иглы вместо списания со склада полиглактина", async () => {
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Тест Матчера",
			});

			await tx.insert(inventoryItems).values({
				id: SUTURE_ID,
				organizationId: ORG_ID,
				name: "Шовный материал рассасывающийся полиглактин 4-0 с атравматической иглой",
				category: "surgery",
				unit: "шт.",
				stockQuantity: "10.000",
				currentQty: "10.000",
				criticalThreshold: "2.000",
				unitCostKopecks: 34000n,
				pricePerUnitKopecks: 34000n,
			});

			const aggregated = new Map<string, AggregatedRawMaterial>([
				[
					"Игла карпульная 30G евростандарт 25 мм",
					{
						key: "Игла карпульная 30G евростандарт 25 мм",
						name: "Игла карпульная 30G евростандарт 25 мм",
						quantity: 2,
						unit: "шт.",
						defaultCostRub: 25,
					},
				],
			]);

			const matchedMap = await matchAndCreateInventoryItems(tx, ORG_ID, aggregated);
			const matchedNeedle = matchedMap.get("Игла карпульная 30G евростандарт 25 мм");
			assert.ok(matchedNeedle);
			assert.notEqual(
				matchedNeedle.id,
				SUTURE_ID,
				"Карпульная игла не должна списываться со склада шовного материала полиглактин 4-0",
			);

			// Негативная проверка повторного вызова: если в клинике есть настоящая игла, матчится именно она
			await tx.insert(inventoryItems).values({
				id: NEEDLE_ID,
				organizationId: ORG_ID,
				name: "Иглы карпульные 0.3x21 мм",
				category: "anesthesia",
				unit: "шт.",
				stockQuantity: "50.000",
				currentQty: "50.000",
				criticalThreshold: "10.000",
				unitCostKopecks: 2000n,
				pricePerUnitKopecks: 2000n,
			});
			const matchedSecond = await matchAndCreateInventoryItems(
				tx,
				ORG_ID,
				new Map([
					[
						"Игла карпульная 30G",
						{
							key: "Игла карпульная 30G",
							name: "Игла карпульная 30G",
							quantity: 1,
							unit: "шт.",
							defaultCostRub: 25,
						},
					],
				]),
			);
			const resolvedNeedle = matchedSecond.get("Игла карпульная 30G");
			assert.ok(resolvedNeedle);
			assert.equal(resolvedNeedle.id, matchedNeedle.id);
		});
	});
});
