import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	calculateCombinedHygieneReport,
	calculateFedorovVolodkinaScore,
	calculateKpiScore,
	calculateOhiSScore,
	calculatePerioDynamics,
	calculatePhpScore,
	calculatePmaScore,
	calculateSilnessLoeScore,
	createDefaultPerioTeeth,
	createHealthyHygieneAssessment,
	deriveHygieneFromPerioTeeth,
	HYGIENE_INDEX_TEETH_CONFIG,
	HYGIENE_INDEX_TEETH_NUMBERS,
} from "../index.js";

describe("Dental Hygiene Indices Engine (OHI-S, PMA, KPI Leus)", () => {
	it("verifies 6 canonical index teeth configuration (16, 11, 26, 36, 31, 46)", () => {
		assert.deepEqual(HYGIENE_INDEX_TEETH_NUMBERS, [16, 11, 26, 36, 31, 46]);
		assert.equal(HYGIENE_INDEX_TEETH_CONFIG.length, 6);

		const tooth16 = HYGIENE_INDEX_TEETH_CONFIG.find((t) => t.toothNumber === 16);
		assert.equal(tooth16?.surfaceAspect, "vestibular");

		const tooth36 = HYGIENE_INDEX_TEETH_CONFIG.find((t) => t.toothNumber === 36);
		assert.equal(tooth36?.surfaceAspect, "oral");

		const tooth46 = HYGIENE_INDEX_TEETH_CONFIG.find((t) => t.toothNumber === 46);
		assert.equal(tooth46?.surfaceAspect, "oral");
	});

	it("calculates healthy OHI-S = 0 (perfect oral hygiene)", () => {
		const healthy = createHealthyHygieneAssessment();
		const result = calculateOhiSScore(healthy);

		assert.equal(result.totalScore, 0);
		assert.equal(result.debrisScore, 0);
		assert.equal(result.calculusScore, 0);
		assert.equal(result.clinicalEvaluation, "excellent");
		assert.equal(result.isOptimal, true);
	});

	it("calculates OHI-S with partial index teeth (1 to 6 teeth)", () => {
		// Only 2 teeth entered: tooth 16 (debris 1, calculus 0), tooth 11 (debris 2, calculus 1)
		const partial = [
			{ toothNumber: 16, debrisScore: 1, calculusScore: 0 },
			{ toothNumber: 11, debrisScore: 2, calculusScore: 1 },
		];
		const result = calculateOhiSScore(partial);

		// avgDebris = (1 + 2) / 2 = 1.5
		// avgCalculus = (0 + 1) / 2 = 0.5
		// total = 2.0 -> "moderate" (1.7 - 2.5)
		assert.equal(result.debrisScore, 1.5);
		assert.equal(result.calculusScore, 0.5);
		assert.equal(result.totalScore, 2);
		assert.equal(result.clinicalEvaluation, "moderate");
		assert.equal(result.assessedTeethCount, 2);
	});

	it("calculates severe OHI-S with high calculus and debris", () => {
		const severe = [
			{ toothNumber: 16, debrisScore: 3, calculusScore: 2 },
			{ toothNumber: 11, debrisScore: 2, calculusScore: 2 },
			{ toothNumber: 26, debrisScore: 3, calculusScore: 3 },
			{ toothNumber: 36, debrisScore: 3, calculusScore: 2 },
			{ toothNumber: 31, debrisScore: 2, calculusScore: 2 },
			{ toothNumber: 46, debrisScore: 3, calculusScore: 3 },
		];
		const result = calculateOhiSScore(severe);
		assert.ok(result.totalScore > 3.0);
		assert.equal(result.clinicalEvaluation, "severe");
	});

	it("calculates Parma PMA index correctly", () => {
		// Healthy: all 0
		const healthy = calculatePmaScore(createHealthyHygieneAssessment());
		assert.equal(healthy.pmaPercent, 0);
		assert.equal(healthy.severity, "intact");
		assert.equal(healthy.isHealthy, true);

		// Mild: 6 teeth, 3 points total out of 18 -> (3 / 18) * 100 = 16.7%
		const mild = calculatePmaScore([
			{ toothNumber: 16, pmaScore: 1 },
			{ toothNumber: 11, pmaScore: 1 },
			{ toothNumber: 26, pmaScore: 1 },
			{ toothNumber: 36, pmaScore: 0 },
			{ toothNumber: 31, pmaScore: 0 },
			{ toothNumber: 46, pmaScore: 0 },
		]);
		assert.equal(mild.pmaPercent, 16.7);
		assert.equal(mild.severity, "mild");
		assert.equal(mild.isHealthy, false);

		// Severe: 6 teeth, all score 3 -> 100%
		const severe = calculatePmaScore([
			{ toothNumber: 16, pmaScore: 3 },
			{ toothNumber: 11, pmaScore: 3 },
			{ toothNumber: 26, pmaScore: 3 },
			{ toothNumber: 36, pmaScore: 3 },
			{ toothNumber: 31, pmaScore: 3 },
			{ toothNumber: 46, pmaScore: 3 },
		]);
		assert.equal(severe.pmaPercent, 100);
		assert.equal(severe.severity, "severe");
	});

	it("calculates Leus KPI index correctly", () => {
		// Healthy: 0.0
		const healthy = calculateKpiScore(createHealthyHygieneAssessment());
		assert.equal(healthy.kpiScore, 0);
		assert.equal(healthy.severity, "healthy");
		assert.equal(healthy.isHealthy, true);

		// Risk: sum = 3 over 6 teeth -> 0.5
		const risk = calculateKpiScore([
			{ toothNumber: 16, kpiScore: 1 },
			{ toothNumber: 11, kpiScore: 1 },
			{ toothNumber: 26, kpiScore: 1 },
			{ toothNumber: 36, kpiScore: 0 },
			{ toothNumber: 31, kpiScore: 0 },
			{ toothNumber: 46, kpiScore: 0 },
		]);
		assert.equal(risk.kpiScore, 0.5);
		assert.equal(risk.severity, "risk");

		// Moderate: sum = 15 over 6 teeth -> 2.5
		const moderate = calculateKpiScore([
			{ toothNumber: 16, kpiScore: 3 },
			{ toothNumber: 11, kpiScore: 2 },
			{ toothNumber: 26, kpiScore: 3 },
			{ toothNumber: 36, kpiScore: 2 },
			{ toothNumber: 31, kpiScore: 2 },
			{ toothNumber: 46, kpiScore: 3 },
		]);
		assert.equal(moderate.kpiScore, 2.5);
		assert.equal(moderate.severity, "moderate");
	});

	it("derives hygiene assessment from full 32-tooth periodontogram", () => {
		const defaultTeeth = createDefaultPerioTeeth(2);
		// Mark tooth 16 with plaque and BOP
		const tooth16 = defaultTeeth.find((t) => t.toothNumber === 16);
		if (tooth16) {
			tooth16.midBuccal = {
				...tooth16.midBuccal,
				plaque: true,
				bleedingOnProbing: true,
			};
		}

		const derived = deriveHygieneFromPerioTeeth(defaultTeeth);
		assert.equal(derived[16]?.debrisScore, 1);
		assert.equal(derived[16]?.pmaScore, 1);
		assert.equal(derived[16]?.kpiScore, 1);

		// Unaffected teeth should remain 0
		assert.equal(derived[26]?.debrisScore, 0);
	});

	it("generates comprehensive Russian clinical protocol summary", () => {
		const healthy = createHealthyHygieneAssessment();
		const report = calculateCombinedHygieneReport(healthy);

		assert.ok(report.clinicalProtocolSummaryRu.includes("КЛИНИЧЕСКИЕ ИНДЕКСЫ ГИГИЕНЫ И СОСТОЯНИЯ ПАРОДОНТА"));
		assert.ok(report.clinicalProtocolSummaryRu.includes("OHI-S"));
		assert.ok(report.clinicalProtocolSummaryRu.includes("PMA"));
		assert.ok(report.clinicalProtocolSummaryRu.includes("КПИ"));
		assert.ok(report.clinicalProtocolSummaryRu.includes("интактны"));
		assert.ok(report.summaryText043?.includes("интактны"));
	});

	it("returns honest null for empty inputs in OHI-S, PMA, Silness-Löe, Fedorov-Volodkina, and PHP", () => {
		const emptyOhi = calculateOhiSScore({});
		assert.equal(emptyOhi.totalScore, null);
		assert.equal(emptyOhi.debrisScore, null);
		assert.equal(emptyOhi.calculusScore, null);
		assert.equal(emptyOhi.clinicalEvaluation, "unmeasured");
		assert.equal(emptyOhi.isOptimal, false);
		assert.ok(emptyOhi.ratingText.includes("не измерено"));

		const emptyPma = calculatePmaScore({});
		assert.equal(emptyPma.pmaPercent, null);
		assert.equal(emptyPma.severity, "unmeasured");
		assert.equal(emptyPma.isHealthy, false);
		assert.ok(emptyPma.ratingText.includes("не измерено"));

		const emptyReport = calculateCombinedHygieneReport([]);
		assert.equal(emptyReport.ohiS.totalScore, null);
		assert.equal(emptyReport.pma.pmaPercent, null);
		assert.ok(emptyReport.clinicalProtocolSummaryRu.includes("не измерены"));
		assert.equal(emptyReport.clinicalProtocolSummaryRu.includes("интактны"), false);
	});

	it("calculates Silness-Löe cervical plaque index (0.0..3.0)", () => {
		const unmeasured = calculateSilnessLoeScore({});
		assert.equal(unmeasured.score, null);
		assert.equal(unmeasured.evaluation, "unmeasured");
		assert.equal(unmeasured.isOptimal, false);
		assert.ok(unmeasured.ratingText.includes("не измерено"));

		const moderate = calculateSilnessLoeScore([
			{ toothNumber: 16, silnessScore: 1 },
			{ toothNumber: 11, silnessScore: 2 },
			{ toothNumber: 26, silnessScore: 1 },
			{ toothNumber: 36, silnessScore: 2 },
			{ toothNumber: 31, silnessScore: 1 },
			{ toothNumber: 46, silnessScore: 2 },
		]);
		assert.equal(moderate.score, 1.5);
		assert.equal(moderate.evaluation, "moderate");
		assert.equal(moderate.isOptimal, false);
	});

	it("calculates Fedorov-Volodkina staining index (1.0..5.0)", () => {
		const unmeasured = calculateFedorovVolodkinaScore({});
		assert.equal(unmeasured.score, null);
		assert.equal(unmeasured.evaluation, "unmeasured");
		assert.equal(unmeasured.isOptimal, false);
		assert.ok(unmeasured.ratingText.includes("не измерено"));

		const poor = calculateFedorovVolodkinaScore([
			{ toothNumber: 43, fedorovScore: 2 },
			{ toothNumber: 42, fedorovScore: 3 },
			{ toothNumber: 41, fedorovScore: 2 },
			{ toothNumber: 31, fedorovScore: 3 },
			{ toothNumber: 32, fedorovScore: 2 },
			{ toothNumber: 33, fedorovScore: 2 },
		]);
		// avg = (2+3+2+3+2+2)/6 = 14/6 = 2.3
		assert.equal(poor.score, 2.3);
		assert.equal(poor.evaluation, "poor");
	});

	it("calculates Podshadley-Haley PHP index (0.0..5.0)", () => {
		const unmeasured = calculatePhpScore({});
		assert.equal(unmeasured.score, null);
		assert.equal(unmeasured.evaluation, "unmeasured");
		assert.equal(unmeasured.isOptimal, false);
		assert.ok(unmeasured.ratingText.includes("не измерено"));

		const moderate = calculatePhpScore([
			{ toothNumber: 16, phpScore: 1 },
			{ toothNumber: 11, phpScore: 2 },
			{ toothNumber: 26, phpScore: 1 },
			{ toothNumber: 36, phpScore: 1 },
			{ toothNumber: 31, phpScore: 1 },
			{ toothNumber: 46, phpScore: 1 },
		]);
		// avg = (1+2+1+1+1+1)/6 = 7/6 = 1.2
		assert.equal(moderate.score, 1.2);
		assert.equal(moderate.evaluation, "moderate");
	});

	it("calculates periodontal visit dynamics ('Было / Стало') correctly", () => {
		const baseline = {
			fmbsPercent: 32,
			fmpsPercent: 45,
			meanPocketDepthMm: 3.8,
			maxPocketDepthMm: 6,
			meanCalMm: 4.0,
			maxCalMm: 6,
			deepPocketsCount: 8,
			moderatePocketsCount: 14,
			normalPocketsCount: 170,
			sitesWithBopCount: 61,
			sitesWithPlaqueCount: 86,
			sitesWithSuppurationCount: 2,
			sitesWithCalculusCount: 20,
			teethWithMobilityCount: 2,
			teethWithFurcationCount: 1,
			totalMeasuredSitesCount: 192,
			assessedTeethCount: 32,
			totalTeethExamined: 32,
			totalSitesProbed: 192,
			riskCategory: "moderate" as const,
		};

		const followUp = {
			...baseline,
			fmbsPercent: 8,
			fmpsPercent: 12,
			meanPocketDepthMm: 2.3,
			deepPocketsCount: 1,
			moderatePocketsCount: 4,
		};

		const dynamics = calculatePerioDynamics(followUp, baseline, {
			baselineDate: "12.01.2026",
			currentDate: "20.02.2026",
		});

		assert.equal(dynamics.hasComparison, true);
		assert.equal(dynamics.overallTrend, "improved");
		assert.equal(dynamics.bopDiffPercent, -24);
		assert.equal(dynamics.deepPocketsDiffCount, -7);
		assert.ok(dynamics.summaryRu.includes("Положительная динамика"));
		assert.ok(dynamics.clinicalProtocolDynamicsTextRu.includes("12.01.2026"));
		assert.ok(dynamics.form043DynamicsTextRu?.includes("12.01.2026"));
	});

	it("excludes missing teeth from denominator and scoring in PMA, KPI, and OHI-S", () => {
		// 6 index teeth, but 2 are missing
		const assessmentsWithMissing = [
			{ toothNumber: 16, debrisScore: 1, calculusScore: 1, pmaScore: 1, kpiScore: 1 },
			{ toothNumber: 11, isMissing: true, debrisScore: 3, calculusScore: 3, pmaScore: 3, kpiScore: 4 },
			{ toothNumber: 26, debrisScore: 1, calculusScore: 1, pmaScore: 1, kpiScore: 1 },
			{ toothNumber: 36, isMissing: true, debrisScore: 3, calculusScore: 3, pmaScore: 3, kpiScore: 4 },
			{ toothNumber: 31, debrisScore: 0, calculusScore: 0, pmaScore: 0, kpiScore: 0 },
			{ toothNumber: 46, debrisScore: 0, calculusScore: 0, pmaScore: 0, kpiScore: 0 },
		];

		const ohi = calculateOhiSScore(assessmentsWithMissing);
		// Assessed teeth should be 4 (not 6)
		assert.equal(ohi.assessedTeethCount, 4);
		// total score should be avg(1,1,0,0) + avg(1,1,0,0) = 0.5 + 0.5 = 1.0
		assert.equal(ohi.totalScore, 1.0);

		const pma = calculatePmaScore(assessmentsWithMissing);
		// Assessed teeth = 4. Max possible points = 4 * 3 = 12. Total points = 1 + 1 + 0 + 0 = 2.
		// pmaPercent = (2 / 12) * 100 = 16.7%
		assert.equal(pma.assessedTeethCount, 4);
		assert.equal(pma.totalPoints, 2);
		assert.equal(pma.maxPossiblePoints, 12);
		assert.equal(pma.pmaPercent, 16.7);

		const kpi = calculateKpiScore(assessmentsWithMissing);
		// Assessed teeth = 4. Total points = 1 + 1 + 0 + 0 = 2. kpiScore = 2 / 4 = 0.5
		assert.equal(kpi.assessedTeethCount, 4);
		assert.equal(kpi.totalPoints, 2);
		assert.equal(kpi.kpiScore, 0.5);
	});
});
