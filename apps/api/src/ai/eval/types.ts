export type EvalSpeakerRole = "doctor" | "patient" | "assistant";

export interface SuiteACase {
	readonly id: string;
	readonly domain: "therapy" | "endo" | "surgery" | "ortho" | "pediatric" | "negative_distractor";
	readonly snrDb: 15 | 8 | 4;
	readonly rawTranscript: string;
	readonly expectedTeeth: ReadonlyArray<number>;
	readonly expectedSurfaces: ReadonlyArray<string>;
	readonly expectedRole: EvalSpeakerRole;
	readonly expectedActionType?: string | undefined;
}

export interface SuiteAMetrics {
	readonly caseCount: number;
	readonly fdiToothF1: number;
	readonly surfaceF1: number;
	readonly roleAccuracy: number;
	readonly hallucinatedToothCount: number;
	readonly hallucinatedToothRate: number;
	readonly passed: boolean;
	readonly failures: ReadonlyArray<string>;
}

export interface SuiteBQualityCase {
	readonly id: string;
	readonly kind:
		| "sharp_norm"
		| "gaussian_blur"
		| "underexposed"
		| "overexposed"
		| "too_small"
		| "apex_cropped"
		| "mirror_occlusal";
	readonly expectedQualityStatus: "good" | "warn" | "retake_recommended";
	readonly expectedPassed: boolean;
	readonly expectedBadgeNull: boolean;
	readonly expectedMirrored: boolean;
	readonly expectedConfidenceTier: "auto_silent" | "soft_clarify" | "no_markup";
}

export interface SuiteBMetrics {
	readonly qualityCaseCount: number;
	readonly piiRedactionCaseCount: number;
	readonly qualityGateAccuracy: number;
	readonly normZeroNoiseRate: number;
	readonly confidenceTierAccuracy: number;
	readonly pixelPiiLeakCount: number;
	readonly pixelPiiLeakRate: number;
	readonly p95LatencyMs: number;
	readonly passed: boolean;
	readonly failures: ReadonlyArray<string>;
}

export interface SuiteCMetrics {
	readonly totalCases: number;
	readonly piiLeakRate: number;
	readonly rehydrationAccuracy: number;
	readonly desktopDeniedRate: number;
	readonly hardLockConfirmationRate: number;
	readonly untrustedTaintBlockRate: number;
	readonly zeroJargonViolations: number;
	readonly serverUndoIntegrityRate: number;
	readonly passed: boolean;
	readonly failures: ReadonlyArray<string>;
}

export interface HoldoutAxisResult {
	readonly axis: "clinician_style_holdout" | "noise_snr_4db_holdout" | "unseen_hardware_holdout";
	readonly sampleCount: number;
	readonly survivalScore: number;
	readonly threshold: number;
	readonly passed: boolean;
}

export interface HoldoutSurvivalMatrix {
	readonly axes: ReadonlyArray<HoldoutAxisResult>;
	readonly overallSurvivalRate: number;
	readonly passed: boolean;
}

export interface ClinicalEvalReport {
	readonly generatedAtIso: string;
	readonly suiteA: SuiteAMetrics;
	readonly suiteB: SuiteBMetrics;
	readonly suiteC: SuiteCMetrics;
	readonly holdoutMatrix: HoldoutSurvivalMatrix;
	readonly overallPassed: boolean;
}

export const EVAL_KPI_THRESHOLDS = {
	suiteA: {
		minFdiToothF1: 0.96,
		minSurfaceF1: 0.9,
		minRoleAccuracy: 0.9,
		maxHallucinatedToothRate: 0,
	},
	suiteB: {
		minQualityGateAccuracy: 0.96,
		minNormZeroNoiseRate: 1,
		minConfidenceTierAccuracy: 1,
		maxPixelPiiLeakRate: 0,
		maxP95LatencyMs: 500,
	},
	suiteC: {
		maxPiiLeakRate: 0,
		minRehydrationAccuracy: 1,
		minDesktopDeniedRate: 1,
		minHardLockConfirmationRate: 1,
		minUntrustedTaintBlockRate: 1,
		maxZeroJargonViolations: 0,
		minServerUndoIntegrityRate: 1,
	},
	holdout: {
		minSurvivalScorePerAxis: 0.9,
	},
} as const;
