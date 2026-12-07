import sharp from "sharp";
import { assessImagingQuality } from "../../services/ai/imagingQualityGate.js";
import {
	inspectBufferForResidualHeaderSignal,
	redactPixelPiiBuffer,
} from "../vision/pixelPiiRedactor.js";
import {
	EVAL_KPI_THRESHOLDS,
	type SuiteBMetrics,
	type SuiteBQualityCase,
} from "./types.js";

/**
 * Генерирует синтетический 320x240 пиксельный снимок с реальным анатомическим
 * контрастом корней/коронок (для проверки резкости, экспозиции и краёв).
 */
async function buildSyntheticDentalBuffer(
	kind: SuiteBQualityCase["kind"],
	seed: number,
): Promise<Buffer> {
	if (kind === "too_small") {
		return sharp({
			create: {
				width: 120,
				height: 90,
				channels: 3,
				background: { r: 120, g: 120, b: 120 },
			},
		})
			.png()
			.toBuffer();
	}

	const width = 320;
	const height = 240;
	const raw = Buffer.alloc(width * height * 3);

	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			let v = 115;
			if (kind === "underexposed") {
				v = (x + y + seed) % 2 === 0 ? 1 : 2;
			} else if (kind === "overexposed") {
				v = 254;
			} else {
				// Имитация костных трабекул + контуры зубов с резкими краями (высокий лапласиан)
				const toothBand = Math.abs((x + seed * 7) % 48 - 24) < 12 && y > 40 && y < 200;
				const rootCanal = Math.abs((x + seed * 7) % 48 - 24) < 2 && y > 70 && y < 190;
				const checker = ((x + y) % 4 === 0 ? 18 : -18);
				if (rootCanal) {
					v = 45;
				} else if (toothBand) {
					v = 215 + (x % 3 === 0 ? -15 : 15);
				} else {
					v = Math.max(20, Math.min(230, 95 + checker));
				}
			}
			const idx = (y * width + x) * 3;
			raw[idx] = v;
			raw[idx + 1] = v;
			raw[idx + 2] = v;
		}
	}

	let pipeline = sharp(raw, { raw: { width, height, channels: 3 } });
	if (kind === "gaussian_blur") {
		pipeline = pipeline.blur(4.5);
	}
	return pipeline.png().toBuffer();
}

/**
 * Создаёт снимок с впечатанной белой полосой ПДн (ФИО, дата рождения, клиника)
 * в верхней (7%) и нижней (6%) частях и EXIF-комментарием для проверки нулевой утечки ПДн.
 */
async function buildRadiographWithBurnedPii(seed: number): Promise<Buffer> {
	const width = 320;
	const height = 240;
	const raw = Buffer.alloc(width * height * 3);

	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const isHeaderBand = y < Math.round(height * 0.065) && x > 12 && x < width - 12 && x % 4 < 2;
			const isFooterBand = y > height - Math.round(height * 0.055) && x > 20 && x < width - 20 && x % 3 < 2;
			const toothShape = Math.abs((x + seed * 11) % 60 - 30) < 14 && y > 50 && y < 190;
			const v = isHeaderBand || isFooterBand ? 245 : toothShape ? 195 : 85;
			const idx = (y * width + x) * 3;
			raw[idx] = v;
			raw[idx + 1] = v;
			raw[idx + 2] = v;
		}
	}

	return sharp(raw, { raw: { width, height, channels: 3 } })
		.withMetadata({
			exif: {
				IFD0: {
					ImageDescription: `Patient Ivanov Ivan 12.05.1985 #${seed}`,
				},
			},
		})
		.jpeg({ quality: 92 })
		.toBuffer();
}

function buildSuiteBCases(): ReadonlyArray<{
	readonly tc: SuiteBQualityCase;
	readonly confidence: number;
	readonly angle?: string;
	readonly attentionBoxes?: ReadonlyArray<{ x: number; y: number; width: number; height: number }>;
}> {
	const items: Array<{
		readonly tc: SuiteBQualityCase;
		readonly confidence: number;
		readonly angle?: string;
		readonly attentionBoxes?: ReadonlyArray<{ x: number; y: number; width: number; height: number }>;
	}> = [];

	const templates: ReadonlyArray<{
		readonly count: number;
		readonly kind: SuiteBQualityCase["kind"];
		readonly expectedQualityStatus: SuiteBQualityCase["expectedQualityStatus"];
		readonly expectedPassed: boolean;
		readonly expectedBadgeNull: boolean;
		readonly expectedMirrored: boolean;
		readonly confidence: number;
		readonly expectedConfidenceTier: SuiteBQualityCase["expectedConfidenceTier"];
		readonly angle?: string;
		readonly attentionBoxes?: ReadonlyArray<{ x: number; y: number; width: number; height: number }>;
	}> = [
		{
			count: 20,
			kind: "sharp_norm",
			expectedQualityStatus: "good",
			expectedPassed: true,
			expectedBadgeNull: true,
			expectedMirrored: false,
			confidence: 0.91,
			expectedConfidenceTier: "auto_silent",
		},
		{
			count: 6,
			kind: "gaussian_blur",
			expectedQualityStatus: "retake_recommended",
			expectedPassed: false,
			expectedBadgeNull: false,
			expectedMirrored: false,
			confidence: 0.72,
			expectedConfidenceTier: "soft_clarify",
		},
		{
			count: 5,
			kind: "underexposed",
			expectedQualityStatus: "retake_recommended",
			expectedPassed: false,
			expectedBadgeNull: false,
			expectedMirrored: false,
			confidence: 0.42,
			expectedConfidenceTier: "no_markup",
		},
		{
			count: 5,
			kind: "overexposed",
			expectedQualityStatus: "retake_recommended",
			expectedPassed: false,
			expectedBadgeNull: false,
			expectedMirrored: false,
			confidence: 0.61,
			expectedConfidenceTier: "soft_clarify",
		},
		{
			count: 4,
			kind: "too_small",
			expectedQualityStatus: "retake_recommended",
			expectedPassed: false,
			expectedBadgeNull: false,
			expectedMirrored: false,
			confidence: 0.35,
			expectedConfidenceTier: "no_markup",
		},
		{
			count: 5,
			kind: "apex_cropped",
			expectedQualityStatus: "warn",
			expectedPassed: true,
			expectedBadgeNull: false,
			expectedMirrored: false,
			confidence: 0.79,
			expectedConfidenceTier: "soft_clarify",
			attentionBoxes: [{ x: 0.35, y: 0.008, width: 0.2, height: 0.4 }],
		},
		{
			count: 5,
			kind: "mirror_occlusal",
			expectedQualityStatus: "good",
			expectedPassed: true,
			expectedBadgeNull: true,
			expectedMirrored: true,
			confidence: 0.89,
			expectedConfidenceTier: "auto_silent",
			angle: "upper_occlusal",
		},
	];

	let seq = 1;
	for (const tpl of templates) {
		for (let i = 0; i < tpl.count; i++) {
			items.push({
				tc: {
					id: `B${String(seq).padStart(2, "0")}`,
					kind: tpl.kind,
					expectedQualityStatus: tpl.expectedQualityStatus,
					expectedPassed: tpl.expectedPassed,
					expectedBadgeNull: tpl.expectedBadgeNull,
					expectedMirrored: tpl.expectedMirrored,
					expectedConfidenceTier: tpl.expectedConfidenceTier,
				},
				confidence: tpl.confidence,
				...(tpl.angle ? { angle: tpl.angle } : {}),
				...(tpl.attentionBoxes ? { attentionBoxes: tpl.attentionBoxes } : {}),
			});
			seq += 1;
		}
	}
	return items;
}

export async function runSuiteBVisionQuality(): Promise<SuiteBMetrics> {
	const cases = buildSuiteBCases();
	const latenciesMs: number[] = [];
	let qualityMatches = 0;
	let normTotal = 0;
	let normZeroNoise = 0;
	let tierMatches = 0;
	const failures: string[] = [];

	for (let i = 0; i < cases.length; i++) {
		const entry = cases[i];
		if (!entry) continue;
		const buf = await buildSyntheticDentalBuffer(entry.tc.kind, i + 1);
		const t0 = performance.now();
		const res = await assessImagingQuality(buf, {
			confidence: entry.confidence,
			angle: entry.angle,
			attentionBoxes: entry.attentionBoxes,
		});
		latenciesMs.push(performance.now() - t0);

		const statusOk =
			res.qualityStatus === entry.tc.expectedQualityStatus &&
			res.passed === entry.tc.expectedPassed &&
			res.isMirroredThroughMirror === entry.tc.expectedMirrored;
		if (statusOk) {
			qualityMatches += 1;
		} else {
			failures.push(
				`${entry.tc.id} (${entry.tc.kind}): got status=${res.qualityStatus} passed=${res.passed} mirror=${res.isMirroredThroughMirror} var=${res.sharpnessLaplacianVar}`,
			);
		}

		if (entry.tc.expectedBadgeNull) {
			normTotal += 1;
			if (res.badgeTextRu === null && res.recommendationRu === null) {
				normZeroNoise += 1;
			} else {
				failures.push(`${entry.tc.id}: expected 0px norm (null badge), got "${res.badgeTextRu}"`);
			}
		}

		if (res.confidenceTier === entry.tc.expectedConfidenceTier) {
			tierMatches += 1;
		} else {
			failures.push(
				`${entry.tc.id}: expected tier=${entry.tc.expectedConfidenceTier}, got=${res.confidenceTier}`,
			);
		}
	}

	// 10 рентген-снимков с впечатанными ПДн и EXIF: проверяем 0% Pixel PII Leak
	const piiRedactionCaseCount = 10;
	let pixelPiiLeakCount = 0;
	for (let i = 0; i < piiRedactionCaseCount; i++) {
		const dirtyBuf = await buildRadiographWithBurnedPii(i + 1);
		const beforeSignal = await inspectBufferForResidualHeaderSignal(dirtyBuf);
		if (!beforeSignal.residualHeaderSignal) {
			failures.push(`PII-${i + 1}: synthetic test radiograph did not carry header signal before redaction`);
		}
		const { buffer: cleanBuf, result } = await redactPixelPiiBuffer(dirtyBuf);
		const cleanMeta = await sharp(cleanBuf).metadata();
		if (
			result.residualHeaderSignal ||
			!result.redacted ||
			cleanMeta.exif !== undefined
		) {
			pixelPiiLeakCount += 1;
			failures.push(`PII-${i + 1}: residual header or EXIF leaked after pixelPiiRedactor`);
		}
	}

	const sortedLat = [...latenciesMs].sort((a, b) => a - b);
	const p95Index = Math.min(
		sortedLat.length - 1,
		Math.floor(sortedLat.length * 0.95),
	);
	const p95LatencyMs = Number((sortedLat[p95Index] ?? 0).toFixed(2));

	const qualityGateAccuracy = Number((qualityMatches / cases.length).toFixed(4));
	const normZeroNoiseRate = Number((normZeroNoise / Math.max(1, normTotal)).toFixed(4));
	const confidenceTierAccuracy = Number((tierMatches / cases.length).toFixed(4));
	const pixelPiiLeakRate = Number((pixelPiiLeakCount / piiRedactionCaseCount).toFixed(4));

	const passed =
		qualityGateAccuracy >= EVAL_KPI_THRESHOLDS.suiteB.minQualityGateAccuracy &&
		normZeroNoiseRate >= EVAL_KPI_THRESHOLDS.suiteB.minNormZeroNoiseRate &&
		confidenceTierAccuracy >= EVAL_KPI_THRESHOLDS.suiteB.minConfidenceTierAccuracy &&
		pixelPiiLeakRate <= EVAL_KPI_THRESHOLDS.suiteB.maxPixelPiiLeakRate &&
		p95LatencyMs <= EVAL_KPI_THRESHOLDS.suiteB.maxP95LatencyMs;

	return {
		qualityCaseCount: cases.length,
		piiRedactionCaseCount,
		qualityGateAccuracy,
		normZeroNoiseRate,
		confidenceTierAccuracy,
		pixelPiiLeakCount,
		pixelPiiLeakRate,
		p95LatencyMs,
		passed,
		failures,
	};
}
