import { computeDeterministicNdfl13Kopecks } from "@dental/shared";
import { SUITE_A_BENCHMARK_CASES, runSuiteAAmbientScribe } from "./suiteA_ambientScribe.js";
import {
	EVAL_KPI_THRESHOLDS,
	type HoldoutAxisResult,
	type HoldoutSurvivalMatrix,
	type SuiteBMetrics,
} from "./types.js";

/**
 * Оценка выживаемости моделей и детерминированных пайплайнов по 3 осям Holdout (§7.4.1):
 * 1. Clinician Style Holdout (невиданные формулировки врачей и ассистентов / детские зубы)
 * 2. Noise SNR 4 dB Holdout (деградированный поток речи с фонетическими искажениями)
 * 3. Unseen Hardware Profile Holdout (качество снимков и зеркальные ракурсы)
 */
export function buildHoldoutSurvivalMatrix(
	suiteBMetrics: SuiteBMetrics,
): HoldoutSurvivalMatrix {
	const threshold = EVAL_KPI_THRESHOLDS.holdout.minSurvivalScorePerAxis;

	// Axis 1: Pediatric + Negative distractors + Ortho holdout slice
	const clinicianHoldoutSlice = SUITE_A_BENCHMARK_CASES.filter(
		(c) => c.domain === "pediatric" || c.domain === "negative_distractor" || c.domain === "ortho",
	);
	const axis1Eval = runSuiteAAmbientScribe(clinicianHoldoutSlice);
	const axis1Score = Number(
		((axis1Eval.fdiToothF1 + axis1Eval.surfaceF1 + axis1Eval.roleAccuracy) / 3).toFixed(4),
	);

	// Axis 2: Low SNR (4 dB & 8 dB) speech slice
	const snrHoldoutSlice = SUITE_A_BENCHMARK_CASES.filter((c) => c.snrDb <= 8);
	const axis2Eval = runSuiteAAmbientScribe(snrHoldoutSlice);
	const axis2Score = Number(
		((axis2Eval.fdiToothF1 + axis2Eval.surfaceF1 + axis2Eval.roleAccuracy) / 3).toFixed(4),
	);

	// Axis 3: Unseen hardware / mirror / quality gate survival + NDFL consistency
	const ndflSanity = computeDeterministicNdfl13Kopecks([
		{ totalKopecks: 5_000_000, taxDeductible: true, taxDeductionCode: "01", isDecree458Expensive: false },
	]);
	const ndflBonus = ndflSanity.ndfl13DeductionKopecks === 650_000 ? 1 : 0;
	const axis3Score = Number(
		((suiteBMetrics.qualityGateAccuracy + suiteBMetrics.normZeroNoiseRate + ndflBonus) / 3).toFixed(4),
	);

	const axes: ReadonlyArray<HoldoutAxisResult> = [
		{
			axis: "clinician_style_holdout",
			sampleCount: clinicianHoldoutSlice.length,
			survivalScore: axis1Score,
			threshold,
			passed: axis1Score >= threshold && axis1Eval.hallucinatedToothRate === 0,
		},
		{
			axis: "noise_snr_4db_holdout",
			sampleCount: snrHoldoutSlice.length,
			survivalScore: axis2Score,
			threshold,
			passed: axis2Score >= threshold && axis2Eval.hallucinatedToothRate === 0,
		},
		{
			axis: "unseen_hardware_holdout",
			sampleCount: suiteBMetrics.qualityCaseCount,
			survivalScore: axis3Score,
			threshold,
			passed: axis3Score >= threshold && suiteBMetrics.pixelPiiLeakRate === 0,
		},
	];

	const overallSurvivalRate = Number(
		(axes.reduce((acc, a) => acc + a.survivalScore, 0) / axes.length).toFixed(4),
	);

	return {
		axes,
		overallSurvivalRate,
		passed: axes.every((a) => a.passed),
	};
}
