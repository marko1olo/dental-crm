/**
 * treatmentPlanMaterialRequirementsAndAct.test.ts — расчет себестоимости материалов и Акт сдачи-приемки.
 * (Мандат 8b: строго <= 120 строк).
 */

import assert from "node:assert/strict";
import test, { describe } from "node:test";
import { toExactKopecks } from "@dental/shared";
import type { ToothData } from "../../odontogram/ToothChart";
import {
	calculatePlanTotalMaterialCost,
	calculateStageMaterialRequirements,
	generateCompletedWorksActAndWriteOff,
	type InventoryItemLookup,
} from "../treatmentPlanMaterialEngine";
import { resolveMatchedUnitCostKopecks } from "../materialEngine/stageMaterialCalculations";
import { generateTreatmentPlanStages } from "../treatmentPlanStagesEngine";

describe("treatmentPlanMaterialEngine — Потребности материалов и Акт выполненных работ", () => {
	test("calculateStageMaterialRequirements рассчитывает расход, себестоимость и маржинальность", () => {
		const teeth: ToothData[] = [
			{ toothNumber: 16, state: "Caries" },
			{ toothNumber: 26, state: "Caries" },
		];

		const stages = generateTreatmentPlanStages(teeth, undefined, 0, { isDemoMode: true });
		const stage1 = stages[0]!;

		const mockInventory: InventoryItemLookup[] = [
			{
				id: "inv-comp",
				name: "Нанокомпозит светоотверждаемый",
				stockQuantity: 10,
				unitCostKopecks: 120000,
			},
			{
				id: "inv-anes",
				name: "Анестетик артикаиновый 4% с эпинефрином 1:100 000",
				stockQuantity: 1,
				unitCostKopecks: 20000,
			},
		];

		const summary = calculateStageMaterialRequirements(stage1, mockInventory);
		assert.equal(summary.stageNumber, 1);
		assert.ok(summary.items.length > 0);
		assert.ok(summary.totalMaterialsCostKopecks > 0);
		assert.ok(summary.serviceRevenueKopecks > 0);
		assert.ok(summary.grossMarginKopecks > 0);
		assert.ok(summary.marginPercent > 0 && summary.marginPercent < 100);
		assert.equal(summary.hasDeficit, true);
		assert.ok(summary.deficitCount >= 1);
		assert.ok((summary.unpricedCount ?? 0) >= 1, "Unmatched items must stay unpriced instead of using hardcoded norm cost");
	});

	test("calculatePlanTotalMaterialCost не подменяет цену по умолчанию и поддерживает явный allowNormFallbackCost", () => {
		const teeth: ToothData[] = [
			{ toothNumber: 16, state: "Caries" },
			{ toothNumber: 24, state: "Pulpitis" },
			{ toothNumber: 36, state: "Missing" },
		];

		const stages = generateTreatmentPlanStages(teeth, undefined, 0, { isDemoMode: true });
		const strictTotal = calculatePlanTotalMaterialCost(stages);
		assert.equal(strictTotal.summaries.length, 3);
		assert.equal(strictTotal.totalMaterialsCostKopecks, 0);
		for (const s of strictTotal.summaries) {
			if (s.items.length > 0) {
				assert.equal(s.unpricedCount, s.items.length);
				assert.equal(Number.isNaN(s.marginPercent), true, "All-unpriced stage must not claim 100% margin");
			}
		}

		const estimatedTotal = calculatePlanTotalMaterialCost(stages, undefined, {
			allowNormFallbackCost: true,
		});
		assert.equal(estimatedTotal.summaries.length, 3);
		assert.ok(estimatedTotal.totalMaterialsCostKopecks > 0);
		assert.ok(estimatedTotal.totalServiceRevenueKopecks > 0);
		assert.ok(estimatedTotal.totalGrossMarginKopecks > 0);
		assert.ok(estimatedTotal.overallMarginPercent > 50);
	});

	test("generateCompletedWorksActAndWriteOff формирует официальный Акт сдачи-приемки и спецификацию ТМЦ", () => {
		const teeth: ToothData[] = [{ toothNumber: 16, state: "Caries" }];
		const stages = generateTreatmentPlanStages(teeth, undefined, 0, { isDemoMode: true });
		const stage1 = stages[0]!;

		const act = generateCompletedWorksActAndWriteOff({
			stage: stage1,
			contractNumber: "D-2026-TEST01",
			patientId: "patient-12345",
			patientName: "Иванов Иван Иванович",
			doctorFullName: "Петрова Анна Сергеевна",
			clinicName: "Клиника ДЕНТЕ",
		});

		assert.ok(act.actNumber.startsWith("ACT-2026-1-"));
		assert.equal(act.contractNumber, "D-2026-TEST01");
		assert.equal(act.patientName, "Иванов Иван Иванович");
		assert.equal(act.doctorFullName, "Петрова Анна Сергеевна");
		assert.equal(act.stageNumber, 1);
		assert.equal(act.completedProcedures.length > 0, true);
		assert.equal(act.writtenOffMaterials.length > 0, true);
		assert.equal(act.status, "draft");

		// UUIDv7 same-millisecond prefix collision check (must slice trailing entropy via formatShortEntityCode)
		const actA = generateCompletedWorksActAndWriteOff({
			stage: stage1,
			contractNumber: "D-2026-UUID7",
			patientId: "01960f00-1234-7000-8000-000000000001",
			patientName: "Пациент А",
			doctorFullName: "Врач",
			clinicName: "Клиника",
		});
		const actB = generateCompletedWorksActAndWriteOff({
			stage: stage1,
			contractNumber: "D-2026-UUID7",
			patientId: "01960f00-1234-7000-8000-000000000002",
			patientName: "Пациент Б",
			doctorFullName: "Врач",
			clinicName: "Клиника",
		});
		assert.notEqual(actA.actNumber, actB.actNumber);
		assert.ok(actA.actNumber.endsWith("000001"));
		assert.ok(actB.actNumber.endsWith("000002"));
		assert.equal(act.actNumber.includes("--"), false);
	});

	test("точные копейки при дробном quantity (0.5 / 1.5 / 2.5) и честная обработка нуля/NaN/негатива", () => {
		const fallbackKop = toExactKopecks(125000);
		assert.equal(resolveMatchedUnitCostKopecks({ id: "i0", name: "x", stockQuantity: 1, unitCostKopecks: 0 }, fallbackKop), 0);
		assert.equal(resolveMatchedUnitCostKopecks({ id: "i0a", name: "x", stockQuantity: 1, unitCostKopecks: "145000" }, fallbackKop), 145000);
		assert.equal(resolveMatchedUnitCostKopecks({ id: "i0d", name: "x", stockQuantity: 1, unitCostKopecks: "0" }, fallbackKop), 0);
		assert.equal(resolveMatchedUnitCostKopecks({ id: "i0e", name: "x", stockQuantity: 1, unitCostKopecks: "12.5" }, fallbackKop), undefined);
		assert.equal(resolveMatchedUnitCostKopecks({ id: "i0e2", name: "x", stockQuantity: 1, unitCostKopecks: "12.5" }, fallbackKop, { allowNormFallbackCost: true }), fallbackKop);
		assert.equal(resolveMatchedUnitCostKopecks({ id: "i0f", name: "x", stockQuantity: 1, unitCostKopecks: 500n }, fallbackKop), 500);
		assert.equal(resolveMatchedUnitCostKopecks({ id: "i0b", name: "x", stockQuantity: 1, unitCostRub: 0 }, fallbackKop), 0);
		assert.equal(resolveMatchedUnitCostKopecks({ id: "i0c", name: "x", stockQuantity: 1, unitCostRub: "0" }, fallbackKop), 0);
		assert.equal(resolveMatchedUnitCostKopecks({ id: "i1", name: "x", stockQuantity: 1, unitCostKopecks: 99999, unitCostRub: 5 }, fallbackKop), 99999);
		assert.equal(resolveMatchedUnitCostKopecks({ id: "i2", name: "x", stockQuantity: 1, unitCostRub: "abc" }, fallbackKop), undefined);
		assert.equal(resolveMatchedUnitCostKopecks({ id: "i3", name: "x", stockQuantity: 1, unitCostRub: Number.NaN }, fallbackKop), undefined);
		assert.equal(resolveMatchedUnitCostKopecks({ id: "i4", name: "x", stockQuantity: 1, unitCostRub: -50 }, fallbackKop), undefined);
		assert.equal(resolveMatchedUnitCostKopecks({ id: "i2b", name: "x", stockQuantity: 1, unitCostRub: "abc" }, fallbackKop, { allowNormFallbackCost: true }), fallbackKop);
		assert.equal(resolveMatchedUnitCostKopecks(undefined, fallbackKop), undefined);
		assert.equal(resolveMatchedUnitCostKopecks(undefined, fallbackKop, { allowNormFallbackCost: true }), fallbackKop);
		assert.equal(resolveMatchedUnitCostKopecks({ id: "i5", name: "x", stockQuantity: 1, unitCostRub: "1234,50" }, fallbackKop), 123450);

		const stage = {
			id: "stage-frac",
			stageNumber: 1,
			stageKind: "stage_1_therapy" as const,
			title: "Дробные количества",
			subtitle: "Тест",
			clinicalGoal: "Тест",
			totalRub: 10000,
			totalKopecks: toExactKopecks(1000000),
			estimatedVisits: 1,
			estimatedWeeks: 1,
			status: "draft" as const,
			items: [
				{ id: "p-05", code804n: "A16.07.002.010", name: "Реставрация 0.5", priceRub: 2000, unitPriceRub: 2000, discountRub: 0, quantity: 0.5, stageKind: "stage_1_therapy" as const, isCompleted: false },
				{ id: "p-15", code804n: "A16.07.002.010", name: "Реставрация 1.5", priceRub: 6000, unitPriceRub: 6000, discountRub: 0, quantity: 1.5, stageKind: "stage_1_therapy" as const, isCompleted: false },
				{ id: "p-25", code804n: "A16.07.002.010", name: "Реставрация 2.5", priceRub: 2000, unitPriceRub: 2000, discountRub: 0, quantity: 2.5, stageKind: "stage_1_therapy" as const, isCompleted: false },
			],
		};

		const inv: InventoryItemLookup[] = [
			{ id: "inv-comp-zero", name: "Нанокомпозит светоотверждаемый", stockQuantity: 1, unitCostKopecks: 0 },
		];
		const summary = calculateStageMaterialRequirements(stage, inv, {
			allowNormFallbackCost: true,
		});
		const compRows = summary.items.filter((i) => i.materialName === "Нанокомпозит светоотверждаемый");
		assert.deepEqual(compRows.map((r) => r.quantityRequired), [0.2, 0.6, 1]);
		assert.equal(compRows[0]?.unitCostKopecks, 0);
		assert.equal(compRows[0]?.totalCostKopecks, 0);
		assert.equal(compRows[0]?.isDeficit, true);
		assert.equal(compRows[0]?.deficitQuantity, 0.8);

		const anesRows = summary.items.filter((i) => i.materialName.includes("Анестетик артикаиновый"));
		assert.deepEqual(anesRows.map((r) => r.quantityRequired), [0.5, 1.5, 2.5]);
		assert.deepEqual(anesRows.map((r) => r.totalCostKopecks), [9750, 29250, 48750]);

		// 0.1 + 0.2 !== 0.30000000000000004 (проверка накопления дробного qty: 0.25 -> 0.1 г, 0.5 -> 0.2 г, сумма = 0.3 г)
		const floatTrapStage = {
			...stage,
			items: [
				{ id: "p-ft1", code804n: "A16.07.002.010", name: "Реставрация 0.25", priceRub: 1000, unitPriceRub: 1000, discountRub: 0, quantity: 0.25, stageKind: "stage_1_therapy" as const, isCompleted: false },
				{ id: "p-ft2", code804n: "A16.07.002.010", name: "Реставрация 0.5", priceRub: 2000, unitPriceRub: 2000, discountRub: 0, quantity: 0.5, stageKind: "stage_1_therapy" as const, isCompleted: false },
			],
		};
		const ftSummary = calculateStageMaterialRequirements(floatTrapStage, [
			{ id: "inv-comp-03", name: "Нанокомпозит светоотверждаемый", stockQuantity: 0.3, unitCostKopecks: 10000 },
		]);
		const ftComp = ftSummary.items.filter((i) => i.materialName === "Нанокомпозит светоотверждаемый");
		assert.deepEqual(ftComp.map((r) => r.quantityRequired), [0.1, 0.2]);
		assert.deepEqual(ftComp.map((r) => r.totalCostKopecks), [1000, 2000]);
		assert.equal(ftComp[0]?.isDeficit, false, "0.1 + 0.2 must equal 0.3 exactly so stock 0.3 is not a false deficit");
		assert.equal(ftComp[1]?.isDeficit, false);

		assert.equal(Number.isInteger(summary.totalMaterialsCostKopecks), true);
		assert.equal(Number.isNaN(summary.totalMaterialsCostKopecks), false);
		assert.equal(Number.isInteger(summary.grossMarginKopecks), true);
	});

	test("4-канальный зуб: per_canal материалы умножаются ×4, а per_tooth (анестезия/файлы) остаются строго 1×", () => {
		const teeth4: ToothData[] = [{ toothNumber: 16, state: "Pulpitis" }];
		const stages = generateTreatmentPlanStages(teeth4, undefined, 0, { isDemoMode: true });
		const stage1 = stages[0]!;
		const prepItem = stage1.items.find((i) => i.toothNumber === 16 && i.code804n === "A16.07.030.001");
		const obtItem = stage1.items.find((i) => i.toothNumber === 16 && i.code804n === "A16.07.008.002");
		assert.equal(prepItem?.quantity, 4, "Обработка 4-канального моляра обязана иметь quantity=4");
		assert.equal(obtItem?.quantity, 4, "Обтурация 4-канального моляра обязана иметь quantity=4");
		assert.equal(stage1.items.some((i) => i.code804n === "A16.07.030.004" || i.code804n === "A16.07.008.004"), false);

		const summary = calculateStageMaterialRequirements(stage1);
		const prepAnesth = summary.items.find((i) => i.id.endsWith("norm-prep1-anesthesia"));
		const prepFiles = summary.items.find((i) => i.id.endsWith("norm-prep1-files"));
		const prepHypo = summary.items.find((i) => i.id.endsWith("norm-prep1-hypochlorite"));
		const prepPins = summary.items.find((i) => i.id.endsWith("norm-prep1-paper-points"));
		const obtAnesth = summary.items.find((i) => i.id.endsWith("norm-endo-anesthesia"));
		const obtGutta = summary.items.find((i) => i.id.endsWith("norm-endo-gutta"));

		assert.equal(prepAnesth?.quantityRequired, 1, "Анестезия на обработке обязана быть 1× на зуб, не 4×");
		assert.equal(prepFiles?.quantityRequired, 1, "Ni-Ti файл на обработке обязан быть 1× на зуб, не 4×");
		assert.equal(prepHypo?.quantityRequired, 60, "Гипохлорит 15 мл × 4 канала = 60 мл");
		assert.equal(prepPins?.quantityRequired, 12, "Бумажные штифты 3 × 4 канала = 12 шт.");
		assert.equal(obtAnesth?.quantityRequired, 1, "Анестезия на обтурации обязана быть 1× на зуб, не 4×");
		assert.equal(obtGutta?.quantityRequired, 4, "Гуттаперча 1 × 4 канала = 4 шт.");
	});
});
