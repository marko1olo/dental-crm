/**
 * treatmentPlanCopilotModifierEngines.test.ts — тестирование алгоритмов модификации сметы ИИ Copilot.
 * (Мандат 8b: строго <= 120 строк).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	optimizePlanForBudget,
	replaceImplantationWithBridge,
	getAdjacentFdiTeeth,
	applyCopilotCommandToPlan,
	recalculateAnesthesiaAndIsolation,
} from "../../../services/ai/treatmentPlanCopilot";
import { generateTreatmentPlanStages } from "../treatmentPlanStagesEngine";
import type { ToothData } from "../../odontogram/ToothChart";

describe("AI Copilot Modifier Engines (treatmentPlanCopilot.ts)", () => {
	const sampleTeeth: ToothData[] = [
		{ toothNumber: 16, state: "Caries" },
		{ toothNumber: 36, state: "Missing" },
		{ toothNumber: 46, state: "Pulpitis" },
	];

	const initialStages = generateTreatmentPlanStages(sampleTeeth);

	it("1. optimizePlanForBudget parses numbers with spaces and optimizes total sum", () => {
		const initialTotal = initialStages.reduce((acc, s) => acc + s.totalRub, 0);
		const result = optimizePlanForBudget(initialStages, 60000);

		assert.ok(result.success);
		assert.equal(result.commandType, "budget_optimize");
		assert.ok(result.stages.length >= 1);
		assert.ok(result.newTotalRub <= initialTotal);
		assert.ok(result.explanation.includes("пересчитан под бюджет") || result.explanation.includes("укладывается"));
		assert.equal(/Duceram|Osstem|Bio-Oss|Bio-Gide|успешно/i.test(JSON.stringify(result)), false);

		const nlpResult = applyCopilotCommandToPlan(initialStages, "Оптимизировать смету под 100 000 руб");
		assert.equal(nlpResult.commandType, "budget_optimize");
		assert.ok(nlpResult.explanation.includes("100 000 ₽") || nlpResult.explanation.includes("100 000 ₽") || nlpResult.explanation.includes("100000"));
	});

	it("2. replaceImplantationWithBridge handles single tooth and tooth ranges with valid FDI adjacency", () => {
		assert.equal(getAdjacentFdiTeeth(11).mesial, 21);
		assert.equal(getAdjacentFdiTeeth(11).distal, 12);
		assert.equal(getAdjacentFdiTeeth(41).mesial, 31);
		assert.equal(getAdjacentFdiTeeth(41).distal, 42);
		assert.equal(getAdjacentFdiTeeth(36).mesial, 35);
		assert.equal(getAdjacentFdiTeeth(36).distal, 37);

		const resultSingle = replaceImplantationWithBridge(initialStages, { replaceToothNumbers: [36] });
		assert.ok(resultSingle.success);
		assert.equal(resultSingle.commandType, "implant_to_bridge");
		const stage3Single = resultSingle.stages.find((s) => s.stageNumber === 3);
		assert.ok(stage3Single?.items.some((it) => it.name.includes("35-36-37")));

		const resultRange = applyCopilotCommandToPlan(initialStages, "Заменить импланты 34-36 на мост");
		assert.equal(resultRange.commandType, "implant_to_bridge");
		const stage3Range = resultRange.stages.find((s) => s.stageNumber === 3);
		assert.ok(stage3Range?.items.some((it) => it.name.includes("33-34-35-36-37") || it.name.includes("единиц")));
	});

	it("3. addAllOn4UpperJaw and addAllOn4LowerJaw add total rehabilitation protocols", () => {
		const resUpper = applyCopilotCommandToPlan(initialStages, "Добавить All-on-4 на верхнюю челюсть");
		assert.equal(resUpper.commandType, "all_on_4_upper");
		const stage2Upper = resUpper.stages.find((s) => s.stageNumber === 2);
		assert.ok(stage2Upper?.items.some((it) => it.quantity === 4 && it.code804n === "A16.07.054.001"));
		assert.ok(resUpper.explanation.includes("верхней челюсти"));

		const resLower = applyCopilotCommandToPlan(initialStages, "Добавить All-on-4 на нижнюю челюсть");
		assert.equal(resLower.commandType, "all_on_4_lower");
		const stage2Lower = resLower.stages.find((s) => s.stageNumber === 2);
		assert.ok(stage2Lower?.items.some((it) => it.quantity === 4 && it.code804n === "A16.07.054.001"));
		assert.ok(resLower.explanation.includes("нижней челюсти"));
	});

	it("4. addBoneGraftingBioOss and recalculateAnesthesiaAndIsolation audits procedures", () => {
		const resGraft = applyCopilotCommandToPlan(initialStages, "Включить костную пластику");
		assert.equal(resGraft.commandType, "bone_graft_bio_oss");
		const stage2 = resGraft.stages.find((s) => s.stageNumber === 2);
		assert.ok(stage2?.items.some((it) => it.code804n === "A16.07.041" && /костная пластика/i.test(it.name)));
		assert.equal(/Bio-Oss|Bio-Gide|успешно/i.test(JSON.stringify(resGraft)), false);

		const resultAnesth = recalculateAnesthesiaAndIsolation(initialStages);
		assert.ok(resultAnesth.success);
		assert.equal(resultAnesth.commandType, "recalculate_anesthesia_isolation");
		assert.equal(/A11\.07\.012|A16\.07\.002\.001|Sanctuary|ИНИБСА|успешно/i.test(JSON.stringify(resultAnesth.auditTrail)), false);
		assert.equal(/A11\.07\.012|Sanctuary|ИНИБСА|успешно/i.test(resultAnesth.explanation), false);
		resultAnesth.stages.forEach((st) => {
			if (st.items.length > 0) {
				assert.ok(st.items.some((it) => it.code804n === "B01.003.004.005" || /анестези/i.test(it.name)));
			}
			st.items
				.filter((it) => it.id.startsWith("copilot-anesthesia-"))
				.forEach((it) => {
					assert.equal(it.code804n, "B01.003.004.005");
					assert.equal(/A11\.07\.012|Sanctuary|ИНИБСА/i.test(JSON.stringify(it)), false);
				});
		});

		// Отдельный кейс без готового коффердама: проверяем ветку добавления изоляции A16.07.002 и идемпотентность
		const therapyWithoutIsolation = [
			{
				stageNumber: 1,
				stageKind: "stage_1_therapy" as const,
				title: "Этап 1: Терапия",
				subtitle: "Санация",
				clinicalGoal: "Лечение кариеса",
				items: [
					{
						id: "therapy-no-iso-1",
						toothNumber: 16,
						code804n: "A16.07.002.001",
						name: "Лечение кариеса зуба 16",
						category: "Терапия",
						priceRub: 4500,
						unitPriceRub: 4500,
						discountRub: 0,
						quantity: 1,
						phase: 1,
						stageKind: "stage_1_therapy" as const,
					},
				],
				totalRub: 4500,
				totalKopecks: 450000,
				estimatedVisits: 1,
				estimatedWeeks: 1,
				order804nCodes: ["A16.07.002.001"],
			},
		];
		const addedBoth = recalculateAnesthesiaAndIsolation(therapyWithoutIsolation);
		const stage1Added = addedBoth.stages.find((s) => s.stageNumber === 1);
		const rubberDam = stage1Added?.items.find((it) => it.id === "copilot-rubberdam-stage-1");
		const anesthesia = stage1Added?.items.find((it) => it.id === "copilot-anesthesia-stage-1");
		assert.equal(anesthesia?.code804n, "B01.003.004.005");
		assert.equal(rubberDam?.code804n, "A16.07.002");
		assert.ok(rubberDam && /коффердам/i.test(rubberDam.name));
		assert.equal(/Sanctuary|ИНИБСА|A16\.07\.002\.001|A11\.07\.012|успешно/i.test(JSON.stringify(addedBoth.auditTrail)), false);

		const idempotentSecond = recalculateAnesthesiaAndIsolation(addedBoth.stages);
		assert.equal(idempotentSecond.auditTrail.length, 0);
		assert.equal(idempotentSecond.deltaRub, 0);
	});
});
