import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	createDraftAcceptanceWaybill,
	createSampleDentalWaybill,
	exportWaybillToCsv,
	generateAcceptanceWaybillHtml,
} from "../acceptanceWaybillsEngine.js";
import {
	resolveExpressWaybillSupplier,
	resolveExpressWaybillWarehouseName,
} from "../waybillsTab/useExpressWaybillState.js";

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

	it("не подставляет фантомный склад и должность в пустой черновик и печатную накладную", () => {
		const draft = createDraftAcceptanceWaybill();
		assert.equal(draft.warehouseName, "");
		assert.equal(draft.receiverFullName, "");
		assert.equal(draft.receiverPosition, "");

		const html = generateAcceptanceWaybillHtml(draft, { nameRu: "Клиника Тест", inn: "1234567890" });
		assert.equal(html.includes("Ответственный за снабжение"), false);
		assert.equal(html.includes("Центральный склад клиники"), false);
		assert.equal(html.includes(", Склад:"), false);
		assert.ok(html.includes("______________ / ___________ /"));
		assert.equal(html.includes("> ______________ /"), false);

		const filledHtml = generateAcceptanceWaybillHtml(
			{
				...draft,
				warehouseName: "Склад №2",
				receiverFullName: "Иванова Мария",
				receiverPosition: "Медсестра",
			},
			{ nameRu: "Клиника Тест", inn: "1234567890" },
		);
		assert.ok(filledHtml.includes(", Склад: Склад №2"));
		assert.ok(filledHtml.includes("Медсестра ______________ / Иванова Мария /"));
	});

	it("resolveExpressWaybillWarehouseName возвращает склад только при единственном непустом значении", () => {
		const baseItem = {
			id: "i1",
			name: "Материал",
			stockQuantity: 1,
			criticalThreshold: null,
			unitCostRub: "100",
			updatedAt: "2026-12-29T00:00:00.000Z",
		};
		assert.equal(resolveExpressWaybillWarehouseName([]), "");
		assert.equal(resolveExpressWaybillWarehouseName([baseItem]), "");
		assert.equal(
			resolveExpressWaybillWarehouseName([
				{ ...baseItem, warehouseName: "  Склад А  " },
				{ ...baseItem, id: "i2", warehouseName: "Склад А" },
				{ ...baseItem, id: "i3", warehouseName: "   " },
			]),
			"Склад А",
		);
		assert.equal(
			resolveExpressWaybillWarehouseName([
				{ ...baseItem, warehouseName: "Склад А" },
				{ ...baseItem, id: "i2", warehouseName: "Склад Б" },
			]),
			"",
		);
	});

	it("resolveExpressWaybillSupplier возвращает пустого поставщика без фантома вне списка", () => {
		const emptySupplier = resolveExpressWaybillSupplier("", []);
		assert.equal(emptySupplier.name, "");
		const chosen = resolveExpressWaybillSupplier("s2", [
			{ id: "s1", name: "Поставщик 1", inn: "" },
			{ id: "s2", name: "Поставщик 2", inn: "7701234567" },
		]);
		assert.equal(chosen.name, "Поставщик 2");
	});
});
