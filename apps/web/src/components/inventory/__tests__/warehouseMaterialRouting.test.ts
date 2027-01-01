import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calculateClassBWasteFromItems } from "@dental/shared";
import {
	DEFAULT_SUPPLIER_LEAD_TIME_DAYS,
	parseSupplierLeadTimeDays,
	toKopecksBigInt,
} from "../supplyTab/supplyViewModel.js";

describe("CLINICAL WAREHOUSE: Material Routing", () => {
	it("маршрутизирует карпулы и анестетики в утилизацию Класса Б, а терапевтические материалы в клиническое списание", () => {
		const testItems = [
			{ name: "Артикаин с эпинефрином 1:100 000 (100 карпул)", isAnesthetic: true },
			{ name: "Мепивакаин 3% без вазоконстриктора", isAnesthetic: true },
			{ name: "Лидокаин 2% карпулы", isAnesthetic: true },
			{ name: "Анестетик местный 1.7 мл", category: "anesthetic", unit: "карпула", isAnesthetic: true },
			{ name: "Коммерческая позиция без МНН и категории", isAnesthetic: false },
			{ name: "Ультракаин Д-С (без категории и МНН)", isAnesthetic: false },
			{ name: "Септанест 1:100 000", isAnesthetic: false },
			{ name: "Скандонест 3%", isAnesthetic: false },
			{ name: "Композит шприц 4 г", isAnesthetic: false },
			{ name: "Адгезив универсальный 5 мл", isAnesthetic: false },
			{ name: "Стеклоиономерный цемент", isAnesthetic: false },
			{ name: "Перчатки нитриловые смотровые р-р M", isAnesthetic: false },
		];

		for (const item of testItems) {
			const summary = calculateClassBWasteFromItems([
				{
					itemName: item.name,
					...(item.category ? { category: item.category } : {}),
					...(item.unit ? { unit: item.unit } : {}),
					deductedQty: 1,
				},
			]);
			assert.equal(
				summary.carpulesCount > 0,
				item.isAnesthetic,
				`Ожидалось маршрутизация как карпула/анестетик=${item.isAnesthetic} для «${item.name}»`,
			);
			assert.equal(summary.items[0]?.isCarpule, item.isAnesthetic);
		}
	});

	it("строго парсит срок поставки (0 сохраняется, пусто -> 5, мусор -> null) и суммы BigInt в supplyViewModel", () => {
		assert.equal(DEFAULT_SUPPLIER_LEAD_TIME_DAYS, 5);
		assert.equal(parseSupplierLeadTimeDays("0"), 0);
		assert.equal(parseSupplierLeadTimeDays(""), 5);
		assert.equal(parseSupplierLeadTimeDays("12"), 12);
		assert.equal(parseSupplierLeadTimeDays("365"), 365);
		assert.equal(parseSupplierLeadTimeDays("366"), null);
		assert.equal(parseSupplierLeadTimeDays("-1"), null);
		assert.equal(parseSupplierLeadTimeDays("2.5"), null);
		assert.equal(parseSupplierLeadTimeDays("abc"), null);
		assert.equal(toKopecksBigInt("9007199254740993"), 9007199254740993n);
		assert.equal(toKopecksBigInt(1500), 1500n);
		assert.equal(toKopecksBigInt(12.5), null);
		assert.equal(toKopecksBigInt(null), null);
	});
});
