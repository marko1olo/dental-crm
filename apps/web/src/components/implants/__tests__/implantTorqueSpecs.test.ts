import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	FAST_IMPLANT_SYSTEM_PRESETS,
	parseStockDimensions,
	DEMO_CANONICAL_IMPLANT_STOCK,
	getDefaultCanonicalImplantStock,
} from "../implantQuickPresets";
import { isDemoShowcaseMode, setRuntimeDemoMode } from "../../../lib/demoMode";
import { IMPLANT_TORQUE_SPECS, getTorqueSpecsByBrand } from "../implantCatalogData";

describe("Implant Torque Specifications & Warehouse Stock Catalog", () => {
	it("13. Ankylos system preset and torque specifications are canonical and accurate in SSOT", () => {
		const ankylos = FAST_IMPLANT_SYSTEM_PRESETS.find((p) => p.brand === "Ankylos");
		assert.ok(ankylos, "Ankylos must be present");
		assert.equal(ankylos.model, "C/X TissueCare");
		assert.equal(ankylos.defaultDiameterMm, 4.5);
		assert.equal(ankylos.defaultLengthMm, 11.0);
		assert.equal(ankylos.defaultTorqueNcm, 35);

		const torqueSpec = IMPLANT_TORQUE_SPECS.ankylos;
		assert.ok(torqueSpec);
		assert.ok(torqueSpec.screwdriverDefault.includes("Hex 1.0 mm"));
		assert.equal(torqueSpec.torqueFinalScrewNcm, 15);
		assert.ok(torqueSpec.connectionSafetyNotes.includes("конус Морзе 5.7°"));
		assert.ok(torqueSpec.connectionSafetyNotes.includes("холодной сварки"));

		const helperSpec = getTorqueSpecsByBrand("ankylos");
		assert.ok(helperSpec);
		assert.equal(helperSpec.brand, "ankylos");
	});

	it("19. parseStockDimensions extracts diameter, length, and brand from warehouse nomenclature", () => {
		const osstem = parseStockDimensions("Имплантат Osstem TS III SA Ø4.0x10мм");
		assert.equal(osstem.brand, "Osstem");
		assert.equal(osstem.diameterMm, 4.0);
		assert.equal(osstem.lengthMm, 10.0);

		const nobel = parseStockDimensions("Имплантат Nobel Biocare Parallel CC Ø4.3x11.5мм");
		assert.equal(nobel.brand, "Nobel Biocare");
		assert.equal(nobel.diameterMm, 4.3);
		assert.equal(nobel.lengthMm, 11.5);

		const straumann = parseStockDimensions("Имплантат Straumann BLX Roxolid SLActive Ø3.5x10мм");
		assert.equal(straumann.brand, "Straumann");
		assert.equal(straumann.diameterMm, 3.5);
		assert.equal(straumann.lengthMm, 10.0);

		const dentium = parseStockDimensions("Имплантат Dentium SuperLine SLA Ø4.5x10мм");
		assert.equal(dentium.brand, "Dentium");
		assert.equal(dentium.diameterMm, 4.5);
		assert.equal(dentium.lengthMm, 10.0);

		const empty = parseStockDimensions("");
		assert.deepEqual(empty, {});
	});

	it("20. Mandate 8bi: fabricated implant stock is quarantined behind isDemoShowcaseMode", () => {
		// Production mode (!isDemoShowcaseMode()): honest empty list — zero fabricated lots/barcodes/prices
		setRuntimeDemoMode(false);
		try {
			assert.equal(isDemoShowcaseMode(), false);
			assert.deepEqual(getDefaultCanonicalImplantStock(), []);
		} finally {
			setRuntimeDemoMode(null);
		}

		// Demo Showcase Mode (isDemoShowcaseMode() === true): showcase stock with standard sizes across major brands
		setRuntimeDemoMode(true);
		try {
			assert.equal(isDemoShowcaseMode(), true);
			const stock = getDefaultCanonicalImplantStock();
			assert.ok(stock === DEMO_CANONICAL_IMPLANT_STOCK);
			assert.ok(stock.length >= 8);
			const brands = stock.map((item) => parseStockDimensions(item.name).brand);
			assert.ok(brands.includes("Osstem"));
			assert.ok(brands.includes("Dentium"));
			assert.ok(brands.includes("Straumann"));
			assert.ok(brands.includes("Nobel Biocare"));

			for (const item of stock) {
				assert.ok(item.lotNumber);
				assert.ok(item.expirationDate);
				assert.ok(item.sku);
				assert.ok(Number(item.unitCostRub) > 0);
			}
		} finally {
			setRuntimeDemoMode(null);
		}
	});

	it("30. Unified SSOT implantTorqueCatalog contains complete specs and correct torque limits", () => {
		assert.ok(IMPLANT_TORQUE_SPECS.straumann);
		assert.ok(IMPLANT_TORQUE_SPECS.osstem);
		assert.ok(IMPLANT_TORQUE_SPECS.dentium);
		assert.ok(IMPLANT_TORQUE_SPECS.nobel_biocare);
		assert.equal(IMPLANT_TORQUE_SPECS.straumann.torqueFinalScrewNcm, 35);
		assert.equal(IMPLANT_TORQUE_SPECS.osstem.torqueFinalScrewNcm, 30);
	});

	it("36. Normalized implantCatalogData and torqueCatalog maintain 100% SSOT parity", async () => {
		const { getTorqueSpecsByBrand, getRecommendedTorqueNcm, TI_BASE_CATALOG } = await import("../implantCatalogData");
		const { findImplantSystem, NORMALIZED_IMPLANT_SYSTEMS, TI_BASE_CATALOG_SSOT } = await import("../implantCatalogData");

		const straumann = getTorqueSpecsByBrand("straumann");
		assert.ok(straumann);
		assert.equal(straumann.torqueFinalScrewNcm, 35);
		assert.equal(straumann.torqueMultiUnitBridgeScrewNcm, 15);
		assert.ok(straumann.screwdriverDefault.includes("SCS"));

		const straumannData = findImplantSystem("straumann");
		assert.ok(straumannData);
		assert.equal(straumannData.finalScrewTorqueNcm, 35);
		assert.equal(straumannData.defaultTorqueNcm, 35);
		assert.ok(straumannData.screwdriverType.includes("SCS"));

		const nobel = getTorqueSpecsByBrand("nobel_biocare");
		assert.ok(nobel);
		assert.equal(nobel.torqueFinalScrewNcm, 35);
		assert.ok(nobel.screwdriverDefault.includes("Unigrip"));

		const anyridge = findImplantSystem("anyridge");
		assert.ok(anyridge);
		assert.equal(anyridge.defaultTorqueNcm, 35);
		assert.equal(anyridge.brandName, "AnyRidge");

		assert.ok(TI_BASE_CATALOG.length >= 8);
		assert.ok(TI_BASE_CATALOG_SSOT.length >= 8);
		const variobase = TI_BASE_CATALOG.find((t) => t.id === "st-tb-nc-01");
		assert.ok(variobase);
		assert.equal(variobase.recommendedTorqueNcm, 35);

		const muTorque = getRecommendedTorqueNcm("straumann", "multi_unit_bridge_screw");
		assert.equal(muTorque, 15);
	});

	it("37. Mandate 8bi: catalog systems and fixtures expose zero fabricated SKU prefixes in prod", async () => {
		const { CANONICAL_IMPLANT_SYSTEMS, NORMALIZED_IMPLANT_SYSTEMS, IMPLANT_CATALOG, generateWarrantyPassportRecord } =
			await import("../implantCatalogData");

		for (const sys of Object.values(CANONICAL_IMPLANT_SYSTEMS)) {
			assert.equal(sys.defaultArticlePrefix, "", `Canonical ${sys.id} must not hardcode defaultArticlePrefix`);
		}
		for (const sys of Object.values(NORMALIZED_IMPLANT_SYSTEMS)) {
			assert.equal(sys.defaultArticlePrefix, "", `Normalized ${sys.id} must not hardcode defaultArticlePrefix`);
		}
		for (const fixture of IMPLANT_CATALOG) {
			assert.equal(fixture.articleNumber, "", `Fixture ${fixture.id} must not fabricate articleNumber`);
			assert.equal(fixture.guidedSleeve.sleeveArticle, "", `Fixture ${fixture.id} must not fabricate sleeveArticle`);
		}

		const passport = generateWarrantyPassportRecord({
			toothFdi: 46,
			systemId: "osstem",
			diameterMm: 4.0,
			lengthMm: 10.0,
		});
		assert.equal(passport.catalogArticle, "", "Warranty passport must not fabricate catalogArticle without SKU");
	});

	it("38. returns null for unknown/empty/prototype brands instead of silent Osstem fallback", async () => {
		const { getRecommendedTorqueNcm, getScrewdriverType } = await import("../implantCatalogData");
		assert.equal(getTorqueSpecsByBrand(""), null);
		assert.equal(getTorqueSpecsByBrand("unknown"), null);
		assert.equal(getTorqueSpecsByBrand("toString"), null);
		assert.equal(getTorqueSpecsByBrand("constructor"), null);
		assert.equal(getRecommendedTorqueNcm("unknown", "final_screw"), null);
		assert.equal(getRecommendedTorqueNcm("", "insertion"), null);
		assert.equal(getScrewdriverType("unknown"), null);

		const nobelAlias = getTorqueSpecsByBrand("Nobel Biocare");
		assert.ok(nobelAlias);
		assert.equal(nobelAlias.brand, "nobel_biocare");
		const ankylosAlias = getTorqueSpecsByBrand("анкилос");
		assert.ok(ankylosAlias);
		assert.equal(ankylosAlias.torqueFinalScrewNcm, 15);
	});

	it("39. Batch33: implantFixtureDrillCatalog isolates _demoCatalogCache vs _prodCatalogCache and returns null/'—' in prod", async () => {
		const { IMPLANT_CATALOG, getImplantCatalog, getFixturesByBrand, calculateKitPriceKopecks } =
			await import("../implantFixtureDrillCatalog");

		// 1. Enter DEMO first and populate _demoCatalogCache
		setRuntimeDemoMode(true);
		try {
			const demoCatalog = getImplantCatalog();
			assert.ok(demoCatalog.length > 0);
			const demoOsstem = demoCatalog.find((f) => f.brand === "osstem");
			assert.ok(demoOsstem);
			assert.equal(demoOsstem.fixturePriceKopecks, 1250000);
			assert.equal(demoOsstem.healingCapPriceKopecks, 220000);
			assert.equal(demoOsstem.transferPriceKopecks, 200000);
			assert.equal(demoOsstem.standardAbutmentPriceKopecks, 450000);
			assert.equal(demoOsstem.guidedSleevePriceKopecks, 180000);
			const demoKit = calculateKitPriceKopecks(demoOsstem);
			assert.equal(demoKit.totalKitKopecks, 2300000);
			assert.ok(demoKit.totalRublesFormatted.includes("₽"));
		} finally {
			setRuntimeDemoMode(null);
		}

		// 2. Switch to PROD -> demo cache MUST NOT poison prod catalog or IMPLANT_CATALOG Proxy
		setRuntimeDemoMode(false);
		try {
			const prodCatalog = getImplantCatalog();
			assert.ok(prodCatalog.length > 0);
			for (const f of prodCatalog) {
				assert.equal(f.fixturePriceKopecks, null, `${f.id} fixturePriceKopecks must be null in prod`);
				assert.equal(f.healingCapPriceKopecks, null, `${f.id} healingCapPriceKopecks must be null in prod`);
				assert.equal(f.transferPriceKopecks, null, `${f.id} transferPriceKopecks must be null in prod`);
				assert.equal(f.standardAbutmentPriceKopecks, null, `${f.id} standardAbutmentPriceKopecks must be null in prod`);
				assert.equal(f.guidedSleevePriceKopecks, null, `${f.id} guidedSleevePriceKopecks must be null in prod`);
				// Class A catalog metadata must remain intact
				assert.ok(f.brandName.length > 0);
				assert.ok(f.line.length > 0);
				assert.ok(f.drillSequence.length >= 2);
				assert.ok(f.guidedSleeve.sleeveDiameterMm > 0);
			}

			const prodStraumann = getFixturesByBrand("straumann")[0];
			assert.ok(prodStraumann);
			assert.equal(prodStraumann.brandName, "Straumann");
			assert.equal(IMPLANT_CATALOG[0]?.fixturePriceKopecks, null);

			const prodKit = calculateKitPriceKopecks(prodStraumann);
			assert.equal(prodKit.totalKitKopecks, null);
			assert.equal(prodKit.totalRublesFormatted, "—");

			const prodKitFixtureOnly = calculateKitPriceKopecks(prodStraumann, {
				includeHealingCap: false,
				includeTransfer: false,
				includeAbutment: false,
				includeGuidedSleeve: false,
			});
			assert.equal(prodKitFixtureOnly.totalKitKopecks, null);
			assert.equal(prodKitFixtureOnly.totalRublesFormatted, "—");
		} finally {
			setRuntimeDemoMode(null);
		}

		// 3. Switch back to DEMO -> _demoCatalogCache still cleanly serves demo prices
		setRuntimeDemoMode(true);
		try {
			const demoAgain = getFixturesByBrand("straumann")[0];
			assert.ok(demoAgain);
			assert.equal(demoAgain.fixturePriceKopecks, 3200000);
		} finally {
			setRuntimeDemoMode(null);
		}
	});
});
