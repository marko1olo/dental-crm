/**
 * treatmentPlanMaterialNormsAndInventory.test.ts — нормы расхода материалов каталога процедур и сопоставление со складом.
 * (Мандат 8b: строго <= 120 строк).
 */

import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
	type InventoryItemLookup,
	matchMaterialToInventoryItem,
	ORDER_804N_MATERIAL_NORMS_MAP,
} from "../treatmentPlanMaterialEngine";
import { ENDO_CAOH2_MEDICATION_NORMS } from "../therapyNorms/endoSpecialNorms";

describe("treatmentPlanMaterialEngine — Нормы расхода материалов каталога и складской маппинг", () => {
	test("Все нормы расхода материалов содержат корректные единицы измерения и цены", () => {
		const codes = Object.keys(ORDER_804N_MATERIAL_NORMS_MAP);
		assert.ok(codes.length >= 10);

		for (const code of codes) {
			const norms = ORDER_804N_MATERIAL_NORMS_MAP[code]!;
			assert.ok(norms.length > 0);
			for (const norm of norms) {
				assert.ok(norm.id.length > 0);
				assert.ok(norm.materialName.length > 0);
				assert.ok(norm.quantityPerProcedure > 0);
				assert.ok(["г", "мл", "шт.", "карп.", "компл.", "порц.", "упак.", "см"].includes(norm.unitOfMeasure));
				assert.ok(Number.isInteger(norm.defaultUnitCostKopecks) && norm.defaultUnitCostKopecks > 0);
			}
		}
	});

	test("matchMaterialToInventoryItem находит точные и частичные совпадения со складом", () => {
		const mockInventory: InventoryItemLookup[] = [
			{ id: "inv-1", name: "Нанокомпозит светоотверждаемый универсальный", stockQuantity: 15, unitCostKopecks: 135000 },
			{ id: "inv-2", name: "Анестетик артикаиновый 4% с эпинефрином 1:100 000", stockQuantity: 100, unitCostKopecks: 19500 },
		];

		const matchExact = matchMaterialToInventoryItem("Нанокомпозит светоотверждаемый универсальный", mockInventory);
		assert.equal(matchExact?.id, "inv-1");

		const matchKeyword = matchMaterialToInventoryItem("Нанокомпозит светоотверждаемый", mockInventory);
		assert.equal(matchKeyword?.id, "inv-1");

		const noMatch = matchMaterialToInventoryItem("Неизвестный материал XYZ", mockInventory);
		assert.equal(noMatch, undefined);
	});

	test("Нормы расхода ТМЦ для эндодонтии строго разделяют per_canal и per_tooth без коллизий и .004", () => {
		assert.equal(ORDER_804N_MATERIAL_NORMS_MAP["A16.07.030.004"], undefined);
		assert.equal(ORDER_804N_MATERIAL_NORMS_MAP["A16.07.008.004"], undefined);
		assert.equal(ORDER_804N_MATERIAL_NORMS_MAP["A16.07.091"], undefined);

		const prepNorms = ORDER_804N_MATERIAL_NORMS_MAP["A16.07.030.001"]!;
		assert.equal(prepNorms.find((n) => n.id === "norm-prep1-files")?.scalingMode, "per_tooth");
		assert.equal(prepNorms.find((n) => n.id === "norm-prep1-anesthesia")?.scalingMode, "per_tooth");
		assert.equal(prepNorms.find((n) => n.id === "norm-prep1-hypochlorite")?.scalingMode, "per_canal");
		assert.equal(prepNorms.find((n) => n.id === "norm-prep1-edta")?.scalingMode, "per_canal");
		assert.equal(prepNorms.find((n) => n.id === "norm-prep1-paper-points")?.scalingMode, "per_canal");

		const obtNorms = ORDER_804N_MATERIAL_NORMS_MAP["A16.07.008.002"]!;
		assert.equal(obtNorms.find((n) => n.id === "norm-endo-files")?.scalingMode, "per_tooth");
		assert.equal(obtNorms.find((n) => n.id === "norm-endo-anesthesia")?.scalingMode, "per_tooth");
		assert.equal(obtNorms.find((n) => n.id === "norm-endo-gutta")?.scalingMode, "per_canal");
		assert.equal(obtNorms.find((n) => n.id === "norm-endo-sealer")?.scalingMode, "per_canal");

		const caOh2 = ORDER_804N_MATERIAL_NORMS_MAP["A16.07.030.003"]!;
		assert.ok(caOh2.some((n) => n.materialName.includes("гидроксида кальция")));
		assert.equal(caOh2.some((n) => n.materialName.includes("гипохлорита")), false);
		assert.ok(ENDO_CAOH2_MEDICATION_NORMS.some((n) => n.materialName.includes("гидроксида кальция")));

		const perf = ORDER_804N_MATERIAL_NORMS_MAP["A16.07.008.003"]!;
		assert.ok(perf.some((n) => n.materialName.includes("Биокерамический цемент")));
		assert.equal(perf.some((n) => n.materialName.includes("Гуттаперчевые")), false);

		assert.ok(ORDER_804N_MATERIAL_NORMS_MAP["A16.07.082"]?.some((n) => n.materialName.includes("растворитель гуттаперчи")));
		for (const photopolymerCode of ["A16.07.002.010", "A16.07.002.011", "A16.07.002.012", "A16.07.002.001"]) {
			const cariesNorms = ORDER_804N_MATERIAL_NORMS_MAP[photopolymerCode];
			assert.ok(cariesNorms && cariesNorms.length >= 5, `Missing photopolymer material norms for ${photopolymerCode}`);
			assert.ok(cariesNorms.some((n) => n.materialName.includes("Нанокомпозит светоотверждаемый")));
		}
		const forbiddenNormBrands = /UltraCal|Cavit|D-Solv|WaveOne Gold|ProTaper|Reciproc Blue|Biodentine|ProRoot|TotalFill|AH Plus|CeraSeal|Alveostim|Parasorb|Пролен|Swann-Morton|Lindemann|Geistlich|Bio-Oss|Bio-Gide|Frios|Meisinger|Seralene|Formlabs|NextDent|Dafilon|Honigum|Express XT|UltraPak|Temp-Bond|RelyX|Maxcem|Variolink|Panavia|Monobond|Саникон|Air-Flow|EMS Plus|Clinpro|Cleanic|Detartrine|OptraGate|Ivoclar|Filtek|Estelite/i;
		for (const norms of Object.values(ORDER_804N_MATERIAL_NORMS_MAP)) {
			for (const norm of norms) {
				assert.equal(
					forbiddenNormBrands.test(norm.materialName),
					false,
					`Brand leak in material norm: ${norm.materialName}`,
				);
			}
		}
	});
});
