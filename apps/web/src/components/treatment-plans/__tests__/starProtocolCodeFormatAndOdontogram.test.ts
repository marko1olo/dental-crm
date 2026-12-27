/**
 * starProtocolCodeFormatAndOdontogram.test.ts — валидация кодов каталога процедур и планов из одонтограммы.
 * (Мандат 8b: строго <= 120 строк).
 */

import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
	isValidServiceCatalogCodeFormat,
	isValidOrder804nCodeFormat,
	validateTreatmentPlanStarProtocols,
} from "../starProtocolValidationEngine";
import { generateTreatmentPlanStages } from "../treatmentPlanStagesEngine";
import type { ToothData } from "../../odontogram/ToothChart";
import type { TreatmentPlanStage } from "../types";

describe("starProtocolValidationEngine — Формат кодов каталога процедур и одонтограмма", () => {
	test("isValidServiceCatalogCodeFormat строго проверяет соответствие стандарту каталога процедур", () => {
		assert.equal(isValidServiceCatalogCodeFormat("A06.07.004"), true);
		assert.equal(isValidServiceCatalogCodeFormat("A16.07.002.001"), true);
		assert.equal(isValidServiceCatalogCodeFormat("A16.07.054.001"), true);
		assert.equal(isValidServiceCatalogCodeFormat("B01.003.004.005"), true);
		assert.equal(isValidServiceCatalogCodeFormat("a16.07.050"), true);

		assert.equal(isValidServiceCatalogCodeFormat("123"), false);
		assert.equal(isValidServiceCatalogCodeFormat("INVALID_CODE"), false);
		assert.equal(isValidServiceCatalogCodeFormat("A16-07-001"), false);
		assert.equal(isValidServiceCatalogCodeFormat(""), false);

		// Обратная совместимость с алиасом
		assert.equal(isValidOrder804nCodeFormat("A16.07.002.001"), true);
	});

	test("Авто-сгенерированный план из одонтограммы проходит валидацию СтАР", () => {
		const teeth: ToothData[] = [
			{ toothNumber: 16, state: "Caries" },
			{ toothNumber: 24, state: "Pulpitis" },
			{ toothNumber: 36, state: "Missing" },
		];

		const stages = generateTreatmentPlanStages(teeth);
		const summary = validateTreatmentPlanStarProtocols(stages);

		assert.ok(summary.complianceScorePercent >= 85);
		assert.notEqual(summary.overallStatus, "NON_COMPLIANT_DEFECTS");
		assert.equal(summary.criticalDefects.length, 0);
		assert.ok(summary.passedChecksCount > 0);
	});

	test("Обнаруживает отсутствие КЛКТ при планировании дентальной имплантации", () => {
		const stageWithoutCT: TreatmentPlanStage = {
			stageNumber: 2,
			stageKind: "stage_2_surgery",
			title: "Хирургический этап",
			subtitle: "Имплантация",
			clinicalGoal: "Имплантация",
			items: [
				{
					id: "imp-36",
					toothNumber: 36,
					code804n: "A16.07.054.001",
					name: "Внутрикостная дентальная имплантация",
					category: "Хирургия",
					unitPriceRub: 42000,
					priceRub: 42000,
					discountRub: 0,
					quantity: 1,
					phase: 2,
					stageKind: "stage_2_surgery",
				},
			],
			totalRub: 42000,
			totalKopecks: 4200000,
			estimatedVisits: 1,
			estimatedWeeks: 8,
			order804nCodes: ["A16.07.054.001"],
		};

		const summary = validateTreatmentPlanStarProtocols([stageWithoutCT]);
		assert.equal(summary.overallStatus, "COMPLIANT_WITH_RECOMMENDATIONS");
		const warning = summary.clinicalRecommendations.find((d) => d.ruleId === "star-implant-no-ct-36");
		assert.ok(warning);
		assert.ok(warning.recommendationRu?.includes("A06.07.013"));
		assert.ok(!warning.recommendationRu?.includes("A06.07.012"));
		assert.deepEqual(warning.order804nCodesRelated, ["A06.07.013", "A16.07.054.001"]);
	});

	test("Прицельный снимок RVG (A06.07.012) не подменяет КЛКТ (A06.07.013) перед имплантацией", () => {
		const rvgItem: TreatmentPlanStage["items"][number] = {
			id: "rvg-36",
			toothNumber: 36,
			code804n: "A06.07.012",
			name: "Радиовизиография (прицельный снимок)",
			category: "Диагностика",
			unitPriceRub: 600,
			priceRub: 600,
			discountRub: 0,
			quantity: 1,
			phase: 2,
			stageKind: "stage_2_surgery",
		};
		const implantItem: TreatmentPlanStage["items"][number] = {
			id: "imp-36-rvg",
			toothNumber: 36,
			code804n: "A16.07.054.001",
			name: "Внутрикостная дентальная имплантация",
			category: "Хирургия",
			unitPriceRub: 42000,
			priceRub: 42000,
			discountRub: 0,
			quantity: 1,
			phase: 2,
			stageKind: "stage_2_surgery",
		};
		const implantWithOnlyRvg: TreatmentPlanStage = {
			stageNumber: 2,
			stageKind: "stage_2_surgery",
			title: "Хирургический этап",
			subtitle: "Имплантация",
			clinicalGoal: "Имплантация",
			items: [rvgItem, implantItem],
			totalRub: 42600,
			totalKopecks: 4260000,
			estimatedVisits: 1,
			estimatedWeeks: 8,
			order804nCodes: ["A06.07.012", "A16.07.054.001"],
		};

		const rvgSummary = validateTreatmentPlanStarProtocols([implantWithOnlyRvg]);
		assert.ok(rvgSummary.clinicalRecommendations.some((d) => d.ruleId === "star-implant-no-ct-36"));
		assert.equal(rvgSummary.checks.some((d) => d.ruleId === "star-diag-ct-pass"), false);

		const implantWithCbct: TreatmentPlanStage = {
			...implantWithOnlyRvg,
			items: [
				{ ...rvgItem, code804n: "A06.07.013", name: "Компьютерная томография челюстно-лицевой области (КЛКТ)" },
				implantItem,
			],
			order804nCodes: ["A06.07.013", "A16.07.054.001"],
		};
		const cbctSummary = validateTreatmentPlanStarProtocols([implantWithCbct]);
		assert.equal(cbctSummary.clinicalRecommendations.some((d) => d.ruleId === "star-implant-no-ct-36"), false);
		const passCheck = cbctSummary.checks.find((d) => d.ruleId === "star-diag-ct-pass");
		assert.ok(passCheck);
		assert.ok(passCheck.messageRu.includes("A06.07.013"));
		assert.ok(!passCheck.messageRu.includes("A06.07.012"));
	});

	test("Обнаруживает невалидный формат кода каталога процедур", () => {
		const stageWithBadCode: TreatmentPlanStage = {
			stageNumber: 1,
			stageKind: "stage_1_therapy",
			title: "Терапевтический этап",
			subtitle: "Лечение",
			clinicalGoal: "Лечение",
			items: [
				{
					id: "bad-item",
					toothNumber: 11,
					serviceCode: "НЕВАЛИДНЫЙ_КОД_999",
					code804n: "НЕВАЛИДНЫЙ_КОД_999",
					name: "Нестандартная услуга",
					category: "Терапия",
					unitPriceRub: 5000,
					priceRub: 5000,
					discountRub: 0,
					quantity: 1,
					phase: 1,
					stageKind: "stage_1_therapy",
				},
			],
			totalRub: 5000,
			totalKopecks: 500000,
			estimatedVisits: 1,
			estimatedWeeks: 1,
			serviceCatalogCodes: ["НЕВАЛИДНЫЙ_КОД_999"],
			order804nCodes: ["НЕВАЛИДНЫЙ_КОД_999"],
		};

		const summary = validateTreatmentPlanStarProtocols([stageWithBadCode]);
		assert.equal(summary.overallStatus, "COMPLIANT_WITH_RECOMMENDATIONS");
		const codeCheck = summary.clinicalRecommendations.find((d) => d.ruleId === "service-code-format-bad-item");
		assert.ok(codeCheck);
		assert.ok(codeCheck.messageRu.includes("кода услуги прейскуранта"));
		assert.ok(!codeCheck.messageRu.includes("804н"));
		assert.ok(!codeCheck.normativeRefRu.includes("804н"));
	});
});
