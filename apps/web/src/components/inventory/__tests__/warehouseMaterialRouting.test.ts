import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calculateClassBWasteFromItems } from "@dental/shared";

describe("CLINICAL WAREHOUSE: Material Routing", () => {
	it("маршрутизирует карпулы и анестетики в утилизацию Класса Б, а терапевтические материалы в клиническое списание", () => {
		const testItems = [
			{ name: "Артикаин с эпинефрином 1:100 000 (100 карпул)", isAnesthetic: true },
			{ name: "Ультракаин Д-С (Германия)", isAnesthetic: true },
			{ name: "Септанест 1:100 000 карпулы", isAnesthetic: true },
			{ name: "Скандонест 3% без вазоконстриктора", isAnesthetic: true },
			{ name: "Убистезин форте 1.7 мл", category: "anesthetic", unit: "карпула", isAnesthetic: true },
			{ name: "Композит Filtek Ultimate шприц 4г", isAnesthetic: false },
			{ name: "Адгезив Single Bond Universal 5 мл", isAnesthetic: false },
			{ name: "Стеклоиономерный цемент Fuji Plus", isAnesthetic: false },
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
});
