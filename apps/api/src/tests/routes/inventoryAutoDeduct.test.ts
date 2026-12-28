import assert from "node:assert";
import { describe, it } from "node:test";
import {
	DEFAULT_SERVICE_BOM_SEEDS,
} from "../../services/inventory/bomSeeds/index.js";

describe("Inventory Clinical Material BOM Auto-Deduction Engine", () => {
	it("содержит валидные нормы расхода материалов для ключевых клинических процедур", () => {
		assert.ok(DEFAULT_SERVICE_BOM_SEEDS.length >= 7, "Должно быть не менее 7 базовых процедур");

		const filling = DEFAULT_SERVICE_BOM_SEEDS.find((s) => s.serviceCode === "A16.07.002.010");
		assert.ok(filling, "Должна присутствовать процедура пломбирования A16.07.002.010");
		assert.equal(filling.specialty, "therapist");

		// Проверяем наличие композита с нормой 0.35 г
		const composite = filling.materials.find((m) => m.name.toLowerCase().includes("композит"));
		assert.ok(composite, "В пломбировании должен быть композит");
		assert.equal(composite.quantityToDeduct, 0.35);
		assert.equal(composite.unit, "г");

		// Проверяем наличие анестетика с нормой 1 карпула
		const anesthetic = filling.materials.find((m) => m.name.toLowerCase().includes("артикаин"));
		assert.ok(anesthetic);
		assert.equal(anesthetic.quantityToDeduct, 1);
		assert.equal(anesthetic.unit, "карп.");

		// Проверяем временное лекарственное пломбирование канала (A16.07.030.003 — Ca(OH)2, не 3-канальный зуб!)
		const endo3 = DEFAULT_SERVICE_BOM_SEEDS.find((s) => s.serviceCode === "A16.07.030.003");
		assert.ok(endo3);
		assert.ok(endo3.serviceTitle.includes("Временное пломбирование"));
		assert.ok(endo3.materials.some((m) => m.name.toLowerCase().includes("гидроксида кальция")));
		assert.equal(endo3.materials.some((m) => m.name.toLowerCase().includes("гипохлорит")), false, "Ca(OH)2 seed must not carry 3-canal NaOCl prep materials");

		// Проверяем закрытие перфорации стенки корневого канала (A16.07.008.003 — биокерамика, не 3-канальная гуттаперча!)
		const perf3 = DEFAULT_SERVICE_BOM_SEEDS.find((s) => s.serviceCode === "A16.07.008.003");
		assert.ok(perf3);
		assert.ok(perf3.serviceTitle.includes("перфорац"));
		assert.ok(perf3.materials.some((m) => m.name.toLowerCase().includes("биокерамический цемент")));
		assert.equal(perf3.materials.some((m) => m.name.toLowerCase().includes("гуттаперч")), false, "Perforation closure seed must not carry gutta-percha cones");

		// Несуществующих кодов .030.004 / .008.004 быть не должно
		assert.equal(DEFAULT_SERVICE_BOM_SEEDS.some((s) => s.serviceCode === "A16.07.030.004"), false);
		assert.equal(DEFAULT_SERVICE_BOM_SEEDS.some((s) => s.serviceCode === "A16.07.008.004"), false);

		const extraction = DEFAULT_SERVICE_BOM_SEEDS.find((s) => s.serviceCode === "A16.07.001.003");
		assert.ok(extraction, "Должна присутствовать процедура сложного удаления A16.07.001.003");
		const collagenSponge = extraction.materials.find((m) => m.name.toLowerCase().includes("коллагеновая губка"));
		assert.ok(collagenSponge);
		assert.equal(collagenSponge.quantityToDeduct, 1);

		const simpleExtraction = DEFAULT_SERVICE_BOM_SEEDS.find((s) => s.serviceCode === "A16.07.001.002");
		assert.ok(simpleExtraction, "Должна присутствовать процедура простого удаления постоянного зуба A16.07.001.002");

		const retainedExtraction = DEFAULT_SERVICE_BOM_SEEDS.find((s) => s.serviceCode === "A16.07.024");
		assert.ok(retainedExtraction, "Должна присутствовать процедура удаления ретинированного зуба A16.07.024");

		const sinusLift = DEFAULT_SERVICE_BOM_SEEDS.find((s) => s.serviceCode === "A16.07.055");
		assert.ok(sinusLift, "Должна присутствовать процедура синус-лифтинга A16.07.055");

		const boneGraft = DEFAULT_SERVICE_BOM_SEEDS.find((s) => s.serviceCode === "A16.07.041.001");
		assert.ok(boneGraft, "Должна присутствовать процедура костной пластики A16.07.041.001");

		const impression = DEFAULT_SERVICE_BOM_SEEDS.find((s) => s.serviceCode === "A02.07.010.001");
		assert.ok(impression, "Должна присутствовать процедура снятия оттиска A02.07.010.001");

		const reFixation = DEFAULT_SERVICE_BOM_SEEDS.find((s) => s.serviceCode === "A16.07.049");
		assert.ok(reFixation, "Должна присутствовать процедура повторной фиксации коронки A16.07.049");

		const bracketArch = DEFAULT_SERVICE_BOM_SEEDS.find((s) => s.serviceCode === "A16.07.048.001");
		assert.ok(bracketArch, "Должна присутствовать процедура фиксации брекет-системы A16.07.048.001");

		const uniqueCodes = new Set(DEFAULT_SERVICE_BOM_SEEDS.map((s) => s.serviceCode));
		assert.equal(uniqueCodes.size, DEFAULT_SERVICE_BOM_SEEDS.length, "Все serviceCode в DEFAULT_SERVICE_BOM_SEEDS обязаны быть уникальными");

		// Проверяем отсутствие чужих торговых марок в сид-названиях
		const brandRegex = /\b(Filtek|Estelite|Osstem|Straumann|Dentium|Prolene|Vicryl|Викрил|Пролен|Swann-Morton|Lindemann|Parasorb|Spongostan|Спонгостан|Альвостаз|Альвожил|Alvogyl|Bio-Oss|Bio-Gide|Geistlich|Air-Flow|EMS|Cleanic|Detartrine|OptraGate|Ivoclar|Clinpro|Express XT|Elite HD|Fuji Plus|RelyX|Ultrapak|Damon|Roth|Transbond|Enhance|Power Chain)\b/i;
		for (const seed of DEFAULT_SERVICE_BOM_SEEDS) {
			assert.ok(!brandRegex.test(seed.serviceTitle), `Бренд в названии услуги ${seed.serviceCode}: ${seed.serviceTitle}`);
			for (const mat of seed.materials) {
				assert.ok(!brandRegex.test(mat.name), `Бренд в материале ${seed.serviceCode}: ${mat.name}`);
			}
		}

		// Проверяем дентальную имплантацию (A16.07.054)
		const implant = DEFAULT_SERVICE_BOM_SEEDS.find((s) => s.serviceCode === "A16.07.054");
		assert.ok(implant);
		const saline = implant.materials.find((m) => m.name.toLowerCase().includes("физиологический"));
		assert.ok(saline);
		assert.equal(saline.quantityToDeduct, 1);
		assert.equal(saline.unit, "шт.");
	});

	it("гарантирует положительные нормы расхода и валидные единицы измерения", () => {
		for (const procedure of DEFAULT_SERVICE_BOM_SEEDS) {
			assert.ok(/^(A16\.07\.|A02\.07\.)/.test(procedure.serviceCode), `Неверный код услуги: ${procedure.serviceCode}`);
			assert.ok(procedure.serviceTitle.length > 5, `Слишком короткое название: ${procedure.serviceTitle}`);
			assert.ok(procedure.materials.length > 0, `Процедура ${procedure.serviceCode} не содержит материалов`);

			for (const mat of procedure.materials) {
				assert.ok(Number.isFinite(mat.quantityToDeduct) && mat.quantityToDeduct > 0, `Некорректное количество ${mat.quantityToDeduct} для ${mat.name}`);
				assert.ok(mat.unit && mat.unit.length > 0, `Отсутствует единица измерения для ${mat.name}`);
				assert.ok(Number.isInteger(mat.defaultUnitCostKopecks) && mat.defaultUnitCostKopecks >= 0, `Некорректная цена в копейках для ${mat.name}`);
				assert.equal(mat.criticalThreshold, null, `Фантомный порог criticalThreshold запрещён для сида ${procedure.serviceCode} / ${mat.name}`);
			}
		}
	});

	it("корректно рассчитывает суммарную плановую себестоимость расходников на процедуру", () => {
		const filling = DEFAULT_SERVICE_BOM_SEEDS.find((s) => s.serviceCode === "A16.07.002.010");
		assert.ok(filling, "Должна присутствовать процедура пломбирования");
		let totalPrimeCostKopecks = 0;
		for (const mat of filling.materials) {
			totalPrimeCostKopecks += Math.round(mat.quantityToDeduct * mat.defaultUnitCostKopecks);
		}

		assert.ok(totalPrimeCostKopecks > 30000 && totalPrimeCostKopecks < 300000, `Себестоимость пломбирования ${totalPrimeCostKopecks} коп. должна быть в разумных пределах`);
	});
});
