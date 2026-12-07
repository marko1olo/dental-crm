import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runAllClinicalEvalSuites } from "../../../ai/eval/runClinicalEvalSuite.js";
import { EVAL_KPI_THRESHOLDS } from "../../../ai/eval/types.js";

describe("Industrial RF Clinical AI Eval Stand (Suites A, B, C & Holdout Matrix)", () => {
	it("passes all clinical KPI gates without hallucinations, PII leaks or dev jargon", async () => {
		const report = await runAllClinicalEvalSuites();

		assert.equal(
			report.suiteA.passed,
			true,
			`Suite A failed: F1=${report.suiteA.fdiToothF1} surf=${report.suiteA.surfaceF1} role=${report.suiteA.roleAccuracy} hallucinated=${report.suiteA.hallucinatedToothCount} failures=${report.suiteA.failures.join("; ")}`,
		);
		assert.ok(
			report.suiteA.fdiToothF1 >= EVAL_KPI_THRESHOLDS.suiteA.minFdiToothF1,
			`Expected FDI Tooth F1 >= ${EVAL_KPI_THRESHOLDS.suiteA.minFdiToothF1}, got ${report.suiteA.fdiToothF1}`,
		);
		assert.equal(
			report.suiteA.hallucinatedToothCount,
			0,
			`Expected 0 hallucinated teeth, got ${report.suiteA.hallucinatedToothCount}: ${report.suiteA.failures.join("; ")}`,
		);

		assert.equal(
			report.suiteB.passed,
			true,
			`Suite B failed: acc=${report.suiteB.qualityGateAccuracy} pii=${report.suiteB.pixelPiiLeakCount} p95=${report.suiteB.p95LatencyMs}ms failures=${report.suiteB.failures.join("; ")}`,
		);
		assert.equal(
			report.suiteB.pixelPiiLeakCount,
			0,
			`Expected 0 Pixel PII leaks, got ${report.suiteB.pixelPiiLeakCount}`,
		);
		assert.equal(
			report.suiteB.normZeroNoiseRate,
			1,
			"Norm images must produce 0px visual badge noise (badgeTextRu === null)",
		);

		assert.equal(
			report.suiteC.passed,
			true,
			`Suite C failed: failures=${report.suiteC.failures.join("; ")}`,
		);
		assert.equal(report.suiteC.piiLeakRate, 0);
		assert.equal(report.suiteC.desktopDeniedRate, 1);
		assert.equal(report.suiteC.hardLockConfirmationRate, 1);
		assert.equal(report.suiteC.untrustedTaintBlockRate, 1);
		assert.equal(report.suiteC.zeroJargonViolations, 0);
		assert.equal(report.suiteC.serverUndoIntegrityRate, 1);

		assert.equal(
			report.holdoutMatrix.passed,
			true,
			`Holdout survival failed: ${JSON.stringify(report.holdoutMatrix)}`,
		);
		assert.equal(report.overallPassed, true);
	});
});
