import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	inferProcedureServiceFromStamp,
	type CatalogLookupItem,
} from "../clinicalProcedureCatalogService";

describe("clinicalProcedureCatalogService (DEF-PRICE-03)", () => {
	it("uses default clinical price when catalog is empty or null", () => {
		const caries = inferProcedureServiceFromStamp("caries", 16);
		assert.notStrictEqual(caries, null);
		assert.strictEqual(caries?.code, "A16.07.002");
		assert.strictEqual(caries?.priceRub, 4500);

		const crown = inferProcedureServiceFromStamp("crown", 21);
		assert.notStrictEqual(crown, null);
		assert.strictEqual(crown?.priceRub, 18000);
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

	it("falls back to default price if catalog item has invalid or zero price", () => {
		const customCatalog: CatalogLookupItem[] = [
			{
				id: "zero-caries",
				code: "A16.07.002",
				title: "Кариес 0 руб",
				basePriceRub: 0,
			},
		];

		const caries = inferProcedureServiceFromStamp("caries", 16, customCatalog);
		assert.notStrictEqual(caries, null);
		assert.strictEqual(caries?.priceRub, 4500);
	});

	it("returns null for unknown stamps", () => {
		assert.strictEqual(inferProcedureServiceFromStamp("unknown_stamp", 11), null);
	});
});
