import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	type CompletedClinicalService,
	aggregateWriteoffFromServices,
} from "../writeoff/clinicalWriteoffEngine.js";
import {
	DENTAL_CABINET_STOCK_PRESETS,
	getProcedureCatalogServiceNorm,
	getOrder804nServiceNorm,
} from "../writeoff/clinicalWriteoffPresets.js";

describe("Clinical Procedure Service Norms & BOM Specifications", () => {
	it("Спецификация A16.07.002.010 (пломбирование фотополимером I, V, VI класс) включает полный комплект", () => {
		const cariesNorm = getProcedureCatalogServiceNorm("A16.07.002.010");
		assert.ok(cariesNorm);

		const materialIds = cariesNorm.materials.map((m) => m.materialId);
		assert.ok(materialIds.includes("mat_articaine_1_100000"));
		assert.ok(materialIds.includes("mat_dental_needle_30g"));
		assert.ok(materialIds.includes("mat_cofferdam_sheet"));
		assert.ok(materialIds.includes("mat_matrix_sectional_system"));
		assert.ok(materialIds.includes("mat_dental_burs_set"));
		assert.ok(materialIds.includes("mat_composite_nanohybrid"));
		assert.ok(materialIds.includes("mat_adhesive_universal"));
		assert.ok(materialIds.includes("mat_phosphoric_acid_37"));
	});

	it("Спецификация B01.003.004.005 (Инфильтрационная анестезия) включает артикаин, иглу 30G и гель", () => {
		const anesNorm = getOrder804nServiceNorm("B01.003.004.005");
		assert.ok(anesNorm);

		const materialIds = anesNorm.materials.map((m) => m.materialId);
		assert.ok(materialIds.includes("mat_articaine_1_100000"));
		assert.ok(materialIds.includes("mat_dental_needle_30g"));
		assert.ok(materialIds.includes("mat_topical_anesthesia_gel"));
		assert.ok(materialIds.includes("mat_cotton_rolls"));
	});

	it("Спецификация A16.07.055 (Синус-лифтинг и НКР) включает костный графт, мембрану, мононить 5-0 и артикаин", () => {
		const gbrNorm = getOrder804nServiceNorm("A16.07.055");
		assert.ok(gbrNorm);

		const materialIds = gbrNorm.materials.map((m) => m.materialId);
		assert.ok(materialIds.includes("mat_bone_graft_granules"));
		assert.ok(materialIds.includes("mat_collagen_membrane"));
		assert.ok(materialIds.includes("mat_suture_polypropylene_50"));
		assert.ok(materialIds.includes("mat_articaine_1_100000"));
		assert.ok(materialIds.includes("mat_surg_blade_15"));
	});

	it("Спецификация A16.07.001.002 (удаление постоянного зуба) и уникальность serviceCode без брендов", () => {
		const extNorm = getOrder804nServiceNorm("A16.07.001.002");
		assert.ok(extNorm);
		assert.equal(getOrder804nServiceNorm("A16.07.001.001"), undefined);
		assert.equal(getOrder804nServiceNorm("A16.07.002.001"), undefined);

		const completedServices: CompletedClinicalService[] = [
			{ serviceCode: "A16.07.002.010", toothNumber: 26, serviceTitle: "Лечение кариеса", quantityMultiplier: 1 },
			{ serviceCode: "B01.003.004.005", toothNumber: 26, serviceTitle: "Анестезия", quantityMultiplier: 1 },
		];

		const lines = aggregateWriteoffFromServices(
			completedServices,
			DENTAL_CABINET_STOCK_PRESETS,
			"cab_01_therapy",
			"2026-08-22",
		);

		assert.ok(lines.length >= 8);
		assert.ok(lines.some((l) => l.nameRu.includes("Анестетик артикаиновый")));
		assert.ok(lines.some((l) => l.nameRu.includes("коффердам")));
		assert.ok(lines.some((l) => l.nameRu.includes("матричн")));
		assert.ok(lines.some((l) => l.nameRu.includes("Бор алмазный")));
		assert.ok(lines.some((l) => l.nameRu.includes("Нанокомпозит светоотверждаемый")));
		const brandRe = /\b(Filtek|Estelite|Ультракаин|Single Bond|Sanctuary|Enhance|AH Plus|Parcan|Air-Flow|Clinpro|Cleanic|Detartrine|OptraGate|Ivoclar|Vicryl|Викрил|Swann-Morton|Альвостаз|Bio-Oss|Bio-Gide|Geistlich|Prolene|Пролен|Gradia|Tor VM|Komet)\b/i;
		for (const line of lines) {
			assert.ok(!brandRe.test(line.nameRu), `Бренд в позиции списания ${line.materialId}: ${line.nameRu}`);
		}

		for (const line of lines) {
			assert.equal(line.toothNumber, 26);
			assert.ok(line.serviceCode === "A16.07.002.010" || line.serviceCode === "B01.003.004.005");
			assert.ok(line.standardQuantity > 0);
			assert.ok(line.unitCostKopecks > 0);
		}
	});
});
