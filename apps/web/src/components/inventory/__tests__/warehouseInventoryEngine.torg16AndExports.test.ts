import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	DEFAULT_COMMISSION_MEMBERS,
	DEFAULT_INVENTORY_ITEMS_PRESET,
	type WarehouseInventoryAuditDocument,
	exportDiscrepanciesCsv,
	exportInventoryTo1C,
	exportInventoryToCsv,
	generateAuditWriteoffActFromInventory,
} from "../warehouseInventoryEngine.js";

const sampleDoc: WarehouseInventoryAuditDocument = {
	id: "doc_export",
	documentNumber: "ИНВ-2026-99",
	orderNumber: "ПР-99",
	orderDate: "2026-08-28",
	auditStartDate: "2026-08-28",
	auditEndDate: "2026-08-28",
	auditDate: "2026-08-28",
	branchId: "central_hub",
	branchNameRu: "Центральный склад",
	warehouseNameRu: "Склад №1",
	molFullName: "Васильев О.П.",
	molPosition: "Ответственный за снабжение",
	status: "reconciliation",
	commission: DEFAULT_COMMISSION_MEMBERS,
	items: DEFAULT_INVENTORY_ITEMS_PRESET,
	organizationNameRu: "ООО ДЕНТЕ",
	organizationOkpo: "49201948",
	organizationInn: "7701987654",
};

describe("Audit Write-Off Act Generation for Expired Lots", () => {
	it("Автоматически извлекает просроченные партии в унифицированный акт списания", () => {
		const act = generateAuditWriteoffActFromInventory(sampleDoc);
		assert.ok(act.actNumber.includes("АКТ-СПИС"));
		assert.ok(act.items.length >= 2);
		assert.equal(act.reasonRu.includes("FEFO"), false);
		assert.ok(act.reasonRu.toLowerCase().includes("контроль сроков годности"));

		for (const item of act.items) {
			assert.ok(item.totalCostKopecks > 0);
			assert.ok(item.defectDescriptionRu.includes("Истек срок годности"));
			assert.equal(item.defectDescriptionRu.includes("FEFO"), false);
		}

		assert.equal(
			act.totalCostKopecks,
			act.items.reduce((sum, it) => sum + it.totalCostKopecks, 0),
		);
		assert.equal(
			act.totalQuantity,
			act.items.reduce((sum, it) => sum + it.quantity, 0),
		);
	});
});

describe("CSV & 1C CommerceML Exports", () => {
	it("Экспортирует полную инвентаризационную опись в CSV с UTF-8 BOM", () => {
		const csv = exportInventoryToCsv(sampleDoc);
		assert.ok(csv.startsWith("\uFEFF"));
		assert.ok(csv.includes("№ п/п;Артикул;Наименование ТМЦ"));
		assert.ok(csv.includes("Статус срока годности"));
		assert.equal(csv.includes("FEFO"), false);
		assert.ok(csv.includes("Артикаин 4% с эпинефрином 1:100 000 (100 карпул/уп)"));
		assert.ok(csv.includes("Артикаин 4% с адреналином 1:100 000 (50 карпул)"));
		assert.equal(/Ультракаин|Септанест|Filtek/i.test(csv), false);
	});

	it("Экспортирует сличительную ведомость в CSV (только расхождения)", () => {
		const csv = exportDiscrepanciesCsv(sampleDoc);
		assert.ok(csv.startsWith("\uFEFF"));
		assert.ok(csv.includes("Излишек (кол-во);Излишек (руб);Недостача (кол-во);Недостача (руб)"));
		assert.ok(csv.includes("Микрогибридный композит, шприц 4 г, оттенок A2"));
		assert.equal(/Filtek/i.test(csv), false);
	});

	it("Экспортирует данные в XML-схему 1C CommerceML 2.09", () => {
		const xml = exportInventoryTo1C(sampleDoc);
		assert.ok(xml.includes('<?xml version="1.0" encoding="UTF-8"?>'));
		assert.ok(xml.includes('<КоммерческаяИнформация ВерсияСхемы="2.09"'));
		assert.ok(xml.includes("<Документ.ИнвентаризацияТоваровНаСкладе>"));
		assert.ok(xml.includes("<Номер>ИНВ-2026-99</Номер>"));
		assert.ok(xml.includes("<СуммаУчетВсего>"));
		assert.ok(xml.includes("<СуммаФактВсего>"));
		assert.ok(xml.includes("</Документ.ИнвентаризацияТоваровНаСкладе>"));
	});
});
