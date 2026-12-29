/**
 * treatmentPlanBundlesPricingAndItems.test.ts — расчет цен и формирование позиций пакетов.
 * (Мандат 8b: строго <= 120 строк).
 */

import assert from "node:assert/strict";
import { describe, it as test } from "node:test";
import { parseKopecks } from "@dental/shared";
import {
	calculateBundlePrice,
	createBundlePlanItems,
	getClinicalBundleById,
	type ClinicalBundleId,
} from "../bundlesEngine";

describe("treatmentPlanBundlesEngine — Расчет цен и создание позиций", () => {
	test("в demo-режиме при полном составе цена равна базовой стоимости пакета", () => {
		const breakdown = calculateBundlePrice("caries_turnkey", { isDemoMode: true });
		assert.equal(breakdown.totalRub, 7500);
		assert.equal(breakdown.totalKopecks, parseKopecks(7500));
		assert.equal(breakdown.catalogTotalRub, 7500);
		assert.equal(breakdown.savingsRub, 0);
		assert.equal(breakdown.isFullySelected, true);
		assert.equal(breakdown.requiresManualPricing, false);
		assert.equal(breakdown.selectedItems.length, 4);
		assert.equal(breakdown.excludedItems.length, 0);
	});

	test("в demo-режиме при исключении опциональной анестезии цена уменьшается на 900 руб.", () => {
		const breakdown = calculateBundlePrice("caries_turnkey", {
			selectedItemIds: ["rubberdam", "restoration", "polishing"],
			isDemoMode: true,
		});
		assert.equal(breakdown.totalRub, 6600);
		assert.equal(breakdown.totalKopecks, parseKopecks(6600));
		assert.equal(breakdown.savingsRub, 900);
		assert.equal(breakdown.savingsKopecks, parseKopecks(900));
		assert.equal(breakdown.isFullySelected, false);
		assert.equal(breakdown.selectedItems.length, 3);
		assert.equal(breakdown.excludedItems.length, 1);
		assert.equal(breakdown.excludedItems[0]?.id, "anesthesia");
	});

	test("в прод-режиме (День 1) calculateBundlePrice не подставляет цены пресетов и честно считает каталог", () => {
		const emptyDay1 = calculateBundlePrice("caries_turnkey");
		assert.equal(emptyDay1.totalRub, 0);
		assert.equal(emptyDay1.totalKopecks, 0);
		assert.equal(emptyDay1.catalogTotalRub, null);
		assert.equal(emptyDay1.savingsRub, 0);
		assert.equal(emptyDay1.savingsKopecks, 0);
		assert.equal(emptyDay1.requiresManualPricing, true);
		assert.equal(emptyDay1.hasCompleteCatalogPrice, false);
		assert.equal(emptyDay1.missingCount, 4);
		assert.equal(emptyDay1.matchedCount, 0);

		const bundle = getClinicalBundleById("caries_turnkey")!;
		const partialCatalog = [
			{ id: "c1", title: bundle.items[0]!.name, category: bundle.items[0]!.category, serviceCode: bundle.items[0]!.serviceCode, basePriceRub: 1100, active: true },
			{ id: "c2", title: bundle.items[2]!.name, category: bundle.items[2]!.category, serviceCode: bundle.items[2]!.serviceCode, basePriceRub: 5200, active: true },
			{ id: "c3", title: bundle.items[3]!.name, category: bundle.items[3]!.category, serviceCode: bundle.items[3]!.serviceCode, basePriceRub: 0, active: true },
		];
		const partial = calculateBundlePrice("caries_turnkey", {
			catalogPricelist: partialCatalog,
			isDemoMode: false,
		});
		assert.equal(partial.totalRub, 6300);
		assert.equal(partial.totalKopecks, parseKopecks(6300));
		assert.equal(partial.catalogTotalRub, null);
		assert.equal(partial.matchedCount, 2);
		assert.equal(partial.missingCount, 2);
		assert.equal(partial.requiresManualPricing, true);
		assert.equal(partial.hasCompleteCatalogPrice, false);

		const partialExcluded = calculateBundlePrice("caries_turnkey", {
			selectedItemIds: [bundle.items[2]!.id, bundle.items[3]!.id],
			catalogPricelist: partialCatalog,
			isDemoMode: false,
		});
		assert.equal(partialExcluded.totalRub, 5200);
		assert.equal(partialExcluded.savingsRub, 1100);
		assert.equal(partialExcluded.savingsKopecks, parseKopecks(1100));

		const fullCatalog = bundle.items.map((it, idx) => ({
			id: `f-${idx}`,
			title: it.name,
			category: it.category,
			serviceCode: it.serviceCode,
			basePriceRub: 1000 + idx * 500,
			active: true,
		}));
		const full = calculateBundlePrice("caries_turnkey", {
			catalogPricelist: fullCatalog,
			isDemoMode: false,
		});
		assert.equal(full.totalRub, 7000);
		assert.equal(full.catalogTotalRub, 7000);
		assert.equal(full.hasCompleteCatalogPrice, true);
		assert.equal(full.requiresManualPricing, false);
		assert.equal(full.matchedCount, 4);
		assert.equal(full.missingCount, 0);
	});

	test("создает массив TreatmentPlanItem с префиксом зуба для зубозависимых пакетов", () => {
		const items = createBundlePlanItems("caries_turnkey", { toothNumber: 26, isDemoMode: true });
		assert.equal(items.length, 4);
		for (const it of items) {
			assert.equal(it.toothNumber, 26);
			assert.ok(it.name.startsWith("[Зуб 26] "));
			assert.equal(it.isDraft, false);
			assert.equal(it.fromCatalog, false);
			assert.equal(it.quantity, 1);
			assert.equal(it.priceRub, it.unitPriceRub);
		}
	});

	test("в прод-режиме без прайс-листа (День 1) честно ставит fromCatalog=false, isDraft=true, requiresManualPricing=true и priceRub=0", () => {
		const items = createBundlePlanItems("caries_turnkey", 26);
		assert.equal(items.length, 4);
		for (const it of items) {
			assert.equal(it.toothNumber, 26);
			assert.equal(it.priceRub, 0);
			assert.equal(it.unitPriceRub, 0);
			assert.equal(it.fromCatalog, false);
			assert.equal(it.isDraft, true);
			assert.equal(it.requiresManualPricing, true);
		}
	});

	test("поддерживает объект параметров с фильтрацией позиций и кастомными ценами", () => {
		const items = createBundlePlanItems("complex_extraction", {
			toothNumber: 48,
			selectedItemIds: ["root_separation", "deep_curettage", "vicryl_suturing"],
			customPriceMap: { vicryl_suturing: 1500 },
		});
		assert.equal(items.length, 3);
		const sutureItem = items.find((it) => it.code804n === "A16.07.097");
		assert.equal(sutureItem?.priceRub, 1500);
		assert.equal(sutureItem?.toothNumber, 48);
		assert.equal(sutureItem?.fromCatalog, false);
		assert.equal(sutureItem?.requiresManualPricing, false);
		const separationItem = items.find((it) => it.code804n !== "A16.07.097");
		assert.ok(separationItem);
		assert.equal(separationItem.fromCatalog, false);
		assert.equal(separationItem.requiresManualPricing, true);
	});

	test("использует defaultTooth, если номер зуба не передан для зубозависимого пакета", () => {
		const bundle = getClinicalBundleById("implant_turnkey")!;
		const items = createBundlePlanItems("implant_turnkey");
		assert.equal(items.length, bundle.items.length);
		for (const it of items) {
			assert.equal(it.toothNumber, bundle.defaultTooth);
		}
	});

	test("для профгигиены и слепков номер зуба не добавляется", () => {
		const itemsHyg = createBundlePlanItems("hygiene_turnkey");
		assert.equal(itemsHyg.length, 4);
		assert.equal(itemsHyg[0]?.toothNumber, undefined);

		const itemsImp = createBundlePlanItems("impression_asilicone_2jaws");
		assert.equal(itemsImp.length, 4);
		assert.equal(itemsImp[0]?.toothNumber, undefined);
	});

	test("выбрасывает ошибку при запросе несуществующего пакета", () => {
		assert.throws(() => {
			createBundlePlanItems("non_existing_bundle" as ClinicalBundleId);
		}, /Неизвестный пакет/);
	});
});
