import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	inferProcedureServiceFromStamp,
	type CatalogLookupItem,
} from "../clinicalProcedureCatalogService";

describe("clinicalProcedureCatalogService (DEF-PRICE-03)", () => {
	it("returns null price and requiresManualPricing in Day-1 prod when catalog is empty", () => {
		const caries = inferProcedureServiceFromStamp("caries", 16, [], { isDemoMode: false });
		assert.notStrictEqual(caries, null);
		assert.strictEqual(caries?.code, "A16.07.002");
		assert.strictEqual(caries?.priceRub, null);
		assert.strictEqual(caries?.requiresManualPricing, true);

		const crown = inferProcedureServiceFromStamp("crown", 21, undefined, { isDemoMode: false });
		assert.notStrictEqual(crown, null);
		assert.strictEqual(crown?.priceRub, null);
		assert.strictEqual(crown?.requiresManualPricing, true);
	});

	it("uses default clinical price only in demo mode when catalog is empty or null", () => {
		const caries = inferProcedureServiceFromStamp("caries", 16, null, { isDemoMode: true });
		assert.notStrictEqual(caries, null);
		assert.strictEqual(caries?.code, "A16.07.002");
		assert.strictEqual(caries?.priceRub, 4500);
		assert.strictEqual(caries?.requiresManualPricing, false);

		const crown = inferProcedureServiceFromStamp("crown", 21, [], { isDemoMode: true });
		assert.notStrictEqual(crown, null);
		assert.strictEqual(crown?.priceRub, 18000);
		assert.strictEqual(crown?.requiresManualPricing, false);
	});

	it("dynamically resolves price from custom catalog when provided by code match", () => {
		const customCatalog: CatalogLookupItem[] = [
			{
				id: "custom-caries",
				code: "A16.07.002",
				title: "Кариес премиум",
				basePriceRub: 5900,
			},
			{
				id: "custom-implant",
				code: "A16.07.054",
				title: "Имплантация Nobel",
				priceRub: 48000,
			},
		];

		const caries = inferProcedureServiceFromStamp("caries", 16, customCatalog);
		assert.notStrictEqual(caries, null);
		assert.strictEqual(caries?.priceRub, 5900);

		const implant = inferProcedureServiceFromStamp("implant", 46, customCatalog);
		assert.notStrictEqual(implant, null);
		assert.strictEqual(implant?.priceRub, 48000);
	});

	it("dynamically resolves price when price is stored in priceKopecks", () => {
		const customCatalog: CatalogLookupItem[] = [
			{
				id: "kopecks-pulpitis",
				code: "A16.07.030",
				title: "Пульпит",
				priceKopecks: 820000, // 8200 руб
			},
		];

		const pulpitis = inferProcedureServiceFromStamp("pulpitis", 36, customCatalog);
		assert.notStrictEqual(pulpitis, null);
		assert.strictEqual(pulpitis?.priceRub, 8200);
	});

	it("does not fabricate fallback price in prod when catalog item has invalid or zero price, and falls back only in demo", () => {
		const customCatalog: CatalogLookupItem[] = [
			{
				id: "zero-caries",
				code: "A16.07.002",
				title: "Кариес 0 руб",
				basePriceRub: 0,
			},
			{
				id: "inf-pulpitis",
				code: "A16.07.030",
				title: "Пульпит Infinity",
				basePriceRub: Number.POSITIVE_INFINITY,
			},
			{
				id: "inactive-crown",
				code: "A16.07.004",
				title: "Коронка архив",
				basePriceRub: 19900,
				active: false,
			},
		];

		const cariesProd = inferProcedureServiceFromStamp("caries", 16, customCatalog, { isDemoMode: false });
		assert.strictEqual(cariesProd?.priceRub, null);
		assert.strictEqual(cariesProd?.requiresManualPricing, true);

		const pulpitisProd = inferProcedureServiceFromStamp("pulpitis", 36, customCatalog, { isDemoMode: false });
		assert.strictEqual(pulpitisProd?.priceRub, null);
		assert.strictEqual(pulpitisProd?.requiresManualPricing, true);

		const crownProd = inferProcedureServiceFromStamp("crown", 21, customCatalog, { isDemoMode: false });
		assert.strictEqual(crownProd?.priceRub, null);
		assert.strictEqual(crownProd?.requiresManualPricing, true);

		const cariesDemo = inferProcedureServiceFromStamp("caries", 16, customCatalog, { isDemoMode: true });
		assert.strictEqual(cariesDemo?.priceRub, 4500);
		assert.strictEqual(cariesDemo?.requiresManualPricing, false);
	});

	it("returns null for unknown stamps", () => {
		assert.strictEqual(inferProcedureServiceFromStamp("unknown_stamp", 11), null);
	});
});
