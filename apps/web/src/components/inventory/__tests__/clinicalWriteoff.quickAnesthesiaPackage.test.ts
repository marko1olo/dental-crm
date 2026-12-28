import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	createQuickAnesthesiaPackageWriteoffDocument,
	createQuickVisitWriteoffDocument,
} from "../writeoff/clinicalWriteoffQuickDocuments.js";
import {
	evaluateStockAvailability,
	validateWriteoffDocument,
} from "../writeoff/clinicalWriteoffEngine.js";
import { generateMaterialWriteoffActHtml } from "../writeoff/clinicalWriteoffPrintForms.js";

describe("Single-Signatory Quick Anesthesia Package Writeoff", () => {
	it("createQuickAnesthesiaPackageWriteoffDocument формирует стандартный пакет анестезии", () => {
		const doc = createQuickAnesthesiaPackageWriteoffDocument({
			cabinetId: "cab_01_therapy",
			doctorFullName: "Соло-Врач А.С.",
			patientName: "Тестовый Пациент",
		});

		assert.ok(doc.actNumber.startsWith("АНЕСТ-"));
		assert.equal(doc.lines.length, 3);
		assert.ok(doc.isSingleSigner);
		assert.ok(doc.isQuickCarpuleWriteoff);

		const materialIds = doc.lines.map((l) => l.materialId);
		assert.ok(materialIds.includes("mat_articaine_1_100000"));
		assert.ok(materialIds.includes("mat_dental_needle_30g"));
		assert.ok(materialIds.includes("mat_antiseptic_chlorhexidine"));

		const validation = validateWriteoffDocument(doc);
		assert.ok(validation.isValid, `Валидация: ${validation.errors.join(", ")}`);
		assert.equal(validation.errors.length, 0);
		assert.ok(validation.warnings.length > 0, "Отсутствие партии в кабинете должно давать предупреждение, но не блокировать");
		for (const line of doc.lines) {
			assert.equal(line.stockAvailable, null, "Нельзя подставлять фантомный остаток 100");
			assert.equal(line.criticalThreshold, null, "Нельзя подставлять фантомный порог 10");
			assert.equal(line.stockStatus, "deficit");
		}

		const html = generateMaterialWriteoffActHtml(doc);
		assert.ok(html.includes("СПИСАНИЕ ПРОИЗВЕЛ (ЕДИНОЛИЧНО)"));
		assert.ok(!html.includes("ПРЕДСЕДАТЕЛЬ КОМИССИИ"));
	});

	it("createQuickVisitWriteoffDocument не подставляет фантомы 50/5, фейковых актёров и не блокирует Soft Negative Stock", () => {
		const docMissingBatches = createQuickVisitWriteoffDocument({
			visitType: "therapy",
			stockBatches: [],
		});
		assert.equal(docMissingBatches.doctorFullName, "");
		assert.equal(docMissingBatches.patientName, "");
		for (const line of docMissingBatches.lines) {
			assert.equal(line.stockAvailable, null, "Нельзя подставлять фантомный остаток 50");
			assert.equal(line.criticalThreshold, null, "Нельзя подставлять фантомный порог 5");
			assert.equal(line.stockStatus, "deficit");
		}
		const missingValidation = validateWriteoffDocument(docMissingBatches);
		assert.equal(missingValidation.isValid, false, "Без пациента и врача пустой документ честно просит заполнить ФИО");
		assert.ok(missingValidation.warnings.length > 0);
		assert.equal(
			validateWriteoffDocument({
				...docMissingBatches,
				doctorFullName: "Соло-Врач А.С.",
				patientName: "Тестовый Пациент",
			}).isValid,
			true,
			"Soft Negative Stock не должен блокировать документ при заполненных ФИО",
		);

		const docNegativeBatch = createQuickVisitWriteoffDocument({
			visitType: "therapy",
			cabinetId: "cab_01_therapy",
			doctorFullName: "Соло-Врач А.С.",
			patientName: "Тестовый Пациент",
			stockBatches: [
				{
					batchId: "bat-neg-1",
					materialId: "mat_articaine_1_100000",
					cabinetId: "cab_01_therapy",
					cabinetNameRu: "Кабинет терапии №1",
					lotNumber: "LOT-1",
					expirationDate: "2029-12-31",
					manufactureDate: "2026-01-01",
					quantityAvailable: -1,
					criticalThreshold: 3,
					unitCostKopecks: 23000,
					supplierNameRu: "Поставщик",
				},
			],
		});
		const negLine = docNegativeBatch.lines.find((l) => l.materialId === "mat_articaine_1_100000");
		assert.ok(negLine);
		assert.equal(negLine.stockAvailable, -1);
		assert.equal(negLine.criticalThreshold, 3);
		assert.equal(negLine.stockStatus, "deficit");
		assert.equal(validateWriteoffDocument(docNegativeBatch).isValid, true);

		assert.equal(evaluateStockAvailability(null, 1, null), "deficit");
		assert.equal(evaluateStockAvailability(-1, 1, 3), "deficit");
		assert.equal(evaluateStockAvailability(1, 1, 0), "ok");
		assert.equal(evaluateStockAvailability(3, 1, 2), "warning");
		assert.equal(evaluateStockAvailability(5, 1, 2), "ok");
	});
});
