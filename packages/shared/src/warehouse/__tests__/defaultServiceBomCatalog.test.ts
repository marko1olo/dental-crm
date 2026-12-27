/**
 * defaultServiceBomCatalog.test.ts — Unit Tests for Service BOM Catalog & Batch Deduction.
 * Mandate 8b (<=120 lines per submodule), Mandate 8e (Doctor Autonomy), Mandate 8n (Soft Negative Stock).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	calculateBatchBomDeduction,
	DEFAULT_804N_CONSUMABLE_LINKS,
	DEFAULT_SERVICE_CONSUMABLE_LINKS,
	getDefaultBomLinksForService,
	getDefaultBomLinksForService804n,
	HYGIENE_BOM_LINKS,
	PERIODONTOLOGY_BOM_LINKS,
	ORTHODONTIC_BOM_LINKS,
	ORTHOPEDIC_BOM_LINKS,
	SURGICAL_BOM_LINKS,
	THERAPEUTIC_BOM_LINKS,
} from "../defaultServiceBomCatalog.js";

describe("defaultServiceBomCatalog & bomModules Test Suite", () => {
	it("1. Catalog integrity & backward compatibility", () => {
		assert.equal(DEFAULT_SERVICE_CONSUMABLE_LINKS.length, 65);
		assert.equal(DEFAULT_804N_CONSUMABLE_LINKS.length, 65);
		assert.deepEqual(DEFAULT_SERVICE_CONSUMABLE_LINKS, DEFAULT_804N_CONSUMABLE_LINKS);

		assert.equal(THERAPEUTIC_BOM_LINKS.length, 18);
		assert.equal(SURGICAL_BOM_LINKS.length, 15);
		assert.equal(ORTHOPEDIC_BOM_LINKS.length, 4);
		assert.equal(ORTHODONTIC_BOM_LINKS.length, 9);
		assert.equal(HYGIENE_BOM_LINKS.length, 19);
		assert.equal(PERIODONTOLOGY_BOM_LINKS.length, 9);
	});

	it("2. Service BOM link resolution by code & base code fallback", () => {
		const cariesLinks = getDefaultBomLinksForService("A16.07.002.011");
		assert.equal(cariesLinks.length, 4);
		assert.ok(cariesLinks.some((l) => l.inventoryItemId === "mat-composite-nanohybrid"));

		const anesLinks = getDefaultBomLinksForService804n("B01.003.004.005");
		assert.equal(anesLinks.length, 3);
		assert.ok(anesLinks.some((l) => l.inventoryItemId === "mat-anes-art-100k"));
		assert.equal(getDefaultBomLinksForService804n("A11.07.012").length, 0, "A11.07.012 — глубокое фторирование, не анестезия");

		const complexSurgLinks = getDefaultBomLinksForService804n("A16.07.001.003");
		assert.equal(complexSurgLinks.length, 2);
		assert.ok(complexSurgLinks.some((l) => l.inventoryItemId === "mat-suture-pga-40"));
		assert.equal(getDefaultBomLinksForService804n("A16.07.006").length, 0, "A16.07.006 — протезирование на имплантате, не сложное удаление");

		// Fallback to base code A16.07.002 if subcode not explicitly found
		const fallbackLinks = getDefaultBomLinksForService("A16.07.002.999");
		assert.equal(fallbackLinks.length, 3);
		assert.equal(fallbackLinks[0]?.service804nCode, "A16.07.002");

		const brandRe = /\b(Filtek|Estelite|AH Plus|ProTaper|WaveOne|Calasept|Nordiska|ЭндоЖи|SDR Plus|Dentsply)\b/i;
		for (const link of THERAPEUTIC_BOM_LINKS) {
			assert.ok(!brandRe.test(link.serviceTitle), `Бренд в заголовке ${link.id}: ${link.serviceTitle}`);
			assert.ok(!brandRe.test(link.itemName), `Бренд в материале ${link.id}: ${link.itemName}`);
		}
		assert.ok(!THERAPEUTIC_BOM_LINKS.some((l) => l.service804nCode === "A16.07.002.009"), "A16.07.002.009 — временная пломба, не коффердам");

		const hygieneBrandRe = /(Метрогил\s+Дента|Септопак|OptraGate|Air-Flow|Vector\s+Polish)/i;
		for (const link of HYGIENE_BOM_LINKS) {
			assert.doesNotMatch(link.serviceTitle, hygieneBrandRe, `Бренд в заголовке ${link.id}: ${link.serviceTitle}`);
			assert.doesNotMatch(link.itemName, hygieneBrandRe, `Бренд в материале ${link.id}: ${link.itemName}`);
		}
	});

	it("3. Batch BOM deduction calculator respects soft negative stock (Mandate 8n)", () => {
		const result = calculateBatchBomDeduction([
			{ serviceCode: "B01.003.004.005", quantity: 2 }, // 2 carpules anesthesia
			{ serviceCode: "A16.07.002.011", quantity: 1 }, // 1 caries composite
		]);

		assert.equal(result.totalServicesCount, 2);
		assert.equal(result.softNegativeStockAllowed, true);
		assert.ok(result.totalCostPriceKopecks > 0);

		// Anesthetic carpule quantity must be 2 * 1 = 2
		const carpuleItem = result.items.find((i) => i.inventoryItemId === "mat-anes-art-100k");
		assert.ok(carpuleItem);
		assert.equal(carpuleItem.totalQuantity, 2);
		assert.equal(carpuleItem.totalCostPriceKopecks, 29000); // 14500 * 2 = 29000 kopecks
	});

	it("4. Catalog structural validity and edge cases of batch deduction", () => {
		// Validates all catalog links at runtime
		for (const link of DEFAULT_SERVICE_CONSUMABLE_LINKS) {
			assert.ok(link.service804nCode.length > 0, "Service code must not be empty");
			assert.ok(link.inventoryItemId.length > 0, "Inventory item ID must not be empty");
			assert.ok(link.quantityPerService > 0, "Quantity per service must be > 0");
			assert.ok(link.costPriceKopecks > 0, "Cost price must be > 0 in integer kopecks");
			assert.ok(Number.isInteger(link.costPriceKopecks), "Cost price must be an integer (no floats)");
		}

		// Empty batch deduction
		const emptyResult = calculateBatchBomDeduction([]);
		assert.equal(emptyResult.totalServicesCount, 0);
		assert.equal(emptyResult.items.length, 0);
		assert.equal(emptyResult.totalCostPriceKopecks, 0);

		// Non-existent service code returns empty deduction
		const unknownResult = calculateBatchBomDeduction([
			{ serviceCode: "UNKNOWN-999-CODE", quantity: 5 },
		]);
		assert.equal(unknownResult.items.length, 0);
		assert.equal(unknownResult.totalCostPriceKopecks, 0);
	});
});
