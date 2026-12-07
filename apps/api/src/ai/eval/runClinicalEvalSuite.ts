import { buildHoldoutSurvivalMatrix } from "./holdoutSurvivalMatrix.js";
import { runSuiteAAmbientScribe } from "./suiteA_ambientScribe.js";
import { runSuiteBVisionQuality } from "./suiteB_visionQuality.js";
import { runSuiteCSafetyAndZeroJargon } from "./suiteC_safetyAndZeroJargon.js";
import type { ClinicalEvalReport } from "./types.js";

export async function runAllClinicalEvalSuites(): Promise<ClinicalEvalReport> {
	const suiteA = runSuiteAAmbientScribe();
	const suiteB = await runSuiteBVisionQuality();
	const suiteC = await runSuiteCSafetyAndZeroJargon();
	const holdoutMatrix = buildHoldoutSurvivalMatrix(suiteB);

	return {
		generatedAtIso: new Date().toISOString(),
		suiteA,
		suiteB,
		suiteC,
		holdoutMatrix,
		overallPassed:
			suiteA.passed && suiteB.passed && suiteC.passed && holdoutMatrix.passed,
	};
}
