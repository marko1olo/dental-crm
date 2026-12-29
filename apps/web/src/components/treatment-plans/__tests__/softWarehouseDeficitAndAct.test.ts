/**
 * softWarehouseDeficitAndAct.test.ts — расчет дефицита, мягкий овердрафт и Акт выполненных работ (Мандат 8e п. 10).
 */

import assert from "node:assert/strict";
import test, { describe } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ActMaterialsTableRow } from "../completedActPrint/ActMaterialsTableRow";
import { ActPrintActionBarButtons } from "../completedActPrint/actionBar/ActPrintActionBarButtons";
import {
	calculateStageMaterialRequirements,
	generateCompletedWorksActAndWriteOff,
} from "../treatmentPlanMaterialEngine";
import { generateTreatmentPlanStages } from "../treatmentPlanStagesEngine";
import { teethSampleOverdraft, zeroStockInventorySample } from "./helpers/overdraftTestHelpers";

describe("Soft Warehouse Overdraft — Дефицит и Акт выполненных работ", () => {
	test("1. Выявление дефицита ТМЦ при недостаточном складском остатке", () => {
		const stages = generateTreatmentPlanStages(teethSampleOverdraft, undefined, 0, { isDemoMode: true });
		const stage1 = stages[0];
		assert.ok(stage1, "Первый этап плана должен быть сформирован");
		const summary = calculateStageMaterialRequirements(stage1, zeroStockInventorySample);

		assert.equal(summary.hasDeficit, true);
		assert.ok(summary.deficitCount >= 1);

		const deficitItems = summary.items.filter((it) => it.isDeficit);
		assert.ok(deficitItems.length >= 1);
		for (const it of deficitItems) {
			assert.equal(it.isDeficit, true);
			assert.ok(it.deficitQuantity > 0);
		}
	});

	test("2. Формирование Акта выполненных работ со спецификацией ТМЦ при мягком овердрафте", () => {
		const stages = generateTreatmentPlanStages(teethSampleOverdraft, undefined, 0, { isDemoMode: true });
		const stage1 = stages[0];
		assert.ok(stage1, "Первый этап плана должен быть сформирован");

		const actData = generateCompletedWorksActAndWriteOff({
			stage: stage1,
			contractNumber: "D-2026-OVERDRAFT-01",
			patientId: "patient-overdraft-test",
			patientName: "Смирнова Елена Васильевна",
			doctorFullName: "Д-р Смирнов А.П.",
			clinicName: "ООО «ДЕНТЕ СТОМАТОЛОГИЯ»",
			inventoryItems: zeroStockInventorySample,
		});

		assert.equal(actData.contractNumber, "D-2026-OVERDRAFT-01");
		assert.equal(actData.patientName, "Смирнова Елена Васильевна");
		assert.ok(actData.completedProcedures.length > 0);
		assert.ok(actData.writtenOffMaterials.length > 0);

		const hasDeficit = actData.writtenOffMaterials.some((m) => m.isDeficit);
		assert.equal(hasDeficit, true);
		assert.ok(actData.totalMaterialCostKopecks > 0);
	});

	test("3. ActPrintActionBarButtons не блокирует списание при дефиците склада (мягкий овердрафт)", () => {
		const stages = generateTreatmentPlanStages(teethSampleOverdraft, undefined, 0, { isDemoMode: true });
		const stage1 = stages[0];
		assert.ok(stage1);

		const actData = generateCompletedWorksActAndWriteOff({
			stage: stage1,
			contractNumber: "D-2026-OVERDRAFT-02",
			patientId: "patient-overdraft-test",
			patientName: "Смирнова Елена Васильевна",
			doctorFullName: "Д-р Смирнов А.П.",
			clinicName: "ООО «ДЕНТЕ СТОМАТОЛОГИЯ»",
			inventoryItems: zeroStockInventorySample,
		});

		const deficitHtml = renderToStaticMarkup(
			React.createElement(ActPrintActionBarButtons, {
				actData,
				hasDeficit: true,
				isExecuting: false,
				showMicroConsumables: false,
				microConsumablesCount: 0,
				onConfirmExecuteWriteOff: () => {},
				onPrint: () => {},
				onClose: () => {},
			}),
		);

		assert.ok(deficitHtml.includes('data-testid="execute-act-writeoff-btn"'));
		assert.ok(deficitHtml.includes("Списать материалы (в минус)"));
		assert.ok(deficitHtml.includes("Дефицит"));
		assert.doesNotMatch(deficitHtml, /овердрафт/i);
		assert.ok(deficitHtml.includes("до оприходования накладной"));
		const hasHtmlDisabled = (html: string) => /<button[^>]*\sdisabled(?:\s*=|[\s>])/i.test(html);
		assert.equal(hasHtmlDisabled(deficitHtml), false);

		const deficitMaterial = actData.writtenOffMaterials.find((m) => m.isDeficit);
		assert.ok(deficitMaterial);
		const rowHtml = renderToStaticMarkup(
			React.createElement("table", null,
				React.createElement("tbody", null,
					React.createElement(ActMaterialsTableRow, { mat: deficitMaterial, idx: 0 }),
				),
			),
		);
		assert.ok(rowHtml.includes(`(дефицит -${deficitMaterial.deficitQuantity})`));
		assert.doesNotMatch(rowHtml, /овердрафт/i);

		const normalHtml = renderToStaticMarkup(
			React.createElement(ActPrintActionBarButtons, {
				actData,
				hasDeficit: false,
				isExecuting: false,
				showMicroConsumables: false,
				microConsumablesCount: 0,
				onConfirmExecuteWriteOff: () => {},
				onPrint: () => {},
				onClose: () => {},
			}),
		);
		assert.ok(normalHtml.includes("Списать материалы"));
		assert.equal(hasHtmlDisabled(normalHtml), false);

		const busyHtml = renderToStaticMarkup(
			React.createElement(ActPrintActionBarButtons, {
				actData,
				hasDeficit: true,
				isExecuting: true,
				showMicroConsumables: false,
				microConsumablesCount: 0,
				onConfirmExecuteWriteOff: () => {},
				onPrint: () => {},
				onClose: () => {},
			}),
		);
		assert.ok(busyHtml.includes("Проведение списания..."));
		assert.ok(busyHtml.includes('aria-busy="true"'));
		assert.equal(hasHtmlDisabled(busyHtml), false);
	});
});
