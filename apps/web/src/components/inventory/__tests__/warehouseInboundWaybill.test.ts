import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	calculateAutoVisitConsumables,
	executeAutoVisitBomDeduction,
} from "@dental/shared";
import {
	calculateWaybillTotals,
	createWaybillItem,
	validateWaybillDraft,
} from "../acceptanceWaybillsEngine";

describe("CLINICAL WAREHOUSE: Inbound Waybills & Soft Overdraft", () => {
	it("формирует и валидирует приходную накладную с сериями, сроками FEFO и копеечными итогами", () => {
		const items = [
			createWaybillItem({
				inventoryItemId: "item-ultra-01",
				name: "Артикаин Д-С 1.7 мл",
				category: "Анестетики",
				unit: "карп.",
				batchNumber: "LOT-2026-X1",
				expirationDate: "2028-09-30",
				quantity: 100,
				unitPriceKopecks: 6500,
				vatRate: 10,
				referenceDateIso: "2026-10-02",
			}),
			createWaybillItem({
				name: "Filtek Z250 шприц 4г (A2)",
				category: "Композиты",
				unit: "шт.",
				batchNumber: "LOT-FLT-99",
				expirationDate: "2027-12-31",
				quantity: 5,
				unitPriceKopecks: 280000,
				vatRate: 20,
				referenceDateIso: "2026-10-02",
			}),
		];

		const validation = validateWaybillDraft({
			waybillNumber: "УПД-2026-881",
			receiptDate: "2026-10-02",
			supplier: { name: "ЗАО «ВладМиВа»", inn: "7701234567" },
			items,
		});
		assert.equal(validation.isValid, true);
		assert.equal(validation.errors.length, 0);
		assert.equal(validation.warnings.length, 0);

		const totals = calculateWaybillTotals(items);
		assert.equal(totals.totalPositions, 2);
		assert.equal(totals.totalQuantity, 105);
		assert.equal(totals.subtotalKopecks, 2050000);
		assert.equal(totals.totalVatKopecks, 345000);
		assert.equal(totals.totalCostKopecks, 2395000);

		const expiredItem = createWaybillItem({
			name: "Просроченный гель",
			batchNumber: "LOT-EXP-01",
			expirationDate: "2026-09-01",
			quantity: 2,
			unitPriceKopecks: 15000,
			referenceDateIso: "2026-10-02",
		});
		const invalidDraft = validateWaybillDraft({
			waybillNumber: "",
			receiptDate: "2026-10-02",
			supplier: { name: "ООО Тест", inn: "123" },
			items: [expiredItem],
		});
		assert.equal(invalidDraft.isValid, false);
		assert.ok(invalidDraft.errors.some((e) => e.includes("номер накладной")));
		assert.ok(invalidDraft.errors.some((e) => e.includes("срок годности")));
		assert.ok(invalidDraft.warnings.some((w) => w.includes("ИНН поставщика")));
	});

	it("при остатке 0 на складе списание расходников не блокирует приём и фиксирует овердрафт", () => {
		const renderedServices = [
			{ serviceCode: "B01.003.004.005", serviceTitle: "Инфильтрационная анестезия", quantity: 2 },
			{ serviceCode: "A16.07.002", serviceTitle: "Лечение кариеса", quantity: 1 },
		];

		const emptyStockMap: Record<string, number> = {
			"mat-anes-art-100k": 0,
			"mat-comp-nano-a2": 0,
		};

		const planned = calculateAutoVisitConsumables(renderedServices, { includeStandardPpe: false });
		assert.ok(planned.length >= 2);

		const deduction = executeAutoVisitBomDeduction({
			visitId: "VIS-INQ-100",
			patientId: "PAT-100",
			doctorId: "DOC-100",
			renderedServices,
			currentStockMap: emptyStockMap,
			allowOverdraft: true,
			includeStandardPpe: false,
		});

		assert.equal(deduction.hasOverdraft, true);
		assert.ok(deduction.softOverdrafts.length >= 2);

		const carpule = deduction.items.find((i) =>
			i.itemName.toLowerCase().includes("артикаин"),
		);
		assert.ok(carpule);
		assert.ok(carpule.isOverdraft);
		assert.equal(carpule.remainingQty, -2, "Списано 2 карпулы из 0 -> остаток -2");
		assert.equal(Math.abs(carpule.remainingQty), 2);
	});
});
