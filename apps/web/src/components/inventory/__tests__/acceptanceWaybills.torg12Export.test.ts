import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	createSampleDentalWaybill,
	exportWaybillToCsv,
	generateAcceptanceWaybillHtml,
} from "../acceptanceWaybillsEngine.js";

describe("AcceptanceWaybills: Waybill Print Form & CSV Export", () => {
	it("генерирует регламентную форму приходной накладной без больничной бюрократии", () => {
		const waybill = createSampleDentalWaybill();
		const html = generateAcceptanceWaybillHtml(waybill, { nameRu: "ООО «ДЕНТЕ СТОМАТОЛОГИЯ»", inn: "7701987654" });

		assert.ok(html.includes("Приходная накладная материалов клиники"));
		assert.ok(html.includes("ПРИХОДНАЯ НАКЛАДНАЯ МАТЕРИАЛОВ"));
		assert.ok(!html.includes("Госкомстата России"));
		assert.ok(html.includes(waybill.supplier.name.replace(/&/g, "&amp;").replace(/"/g, "&quot;")));
		assert.ok(html.includes(waybill.supplier.inn));
		assert.ok(html.includes(waybill.waybillNumber));
		assert.ok(html.includes("Артикаин") || html.includes("Композит универсальный"));
		assert.ok(html.includes("COMP-") || html.includes("ART-") || html.includes("ENDO-"));

		assert.ok(!html.includes("начмед"));
		assert.ok(!html.includes("зам. главного врача"));
		assert.ok(!html.includes("наркотическ"));
	});

	it("экспортирует накладную в валидный CSV с UTF-8 BOM для Excel", () => {
		const waybill = createSampleDentalWaybill();
		const csv = exportWaybillToCsv(waybill);

		assert.ok(csv.startsWith("\uFEFF"));
		assert.ok(csv.includes(";"));
		assert.ok(csv.includes("Наименование"));
		assert.ok(csv.includes("Серия_Партия"));
		assert.ok(csv.includes("Срок_годности"));
		assert.ok(csv.includes("Статус_срока_годности"));
		assert.equal(csv.includes("FEFO"), false);
	});
});
