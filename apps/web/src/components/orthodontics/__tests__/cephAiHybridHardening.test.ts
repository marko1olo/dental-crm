import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	CEPHA29_CLINICAL_LANDMARK_CHANNELS,
	CEPHA29_CORE_16_KEYS,
	CEPHA29_HEATMAP_SIZE,
	CEPHA29_IMAGENET_MEAN,
	CEPHA29_IMAGENET_STD,
	CEPHA29_INPUT_SIZE,
	CEPHA29_NUM_CHANNELS,
	computeMeanConfidence16,
	decodeCepha29Heatmaps,
	flipRgbaHorizontal,
	mirrorHorizontalCoord,
	preprocessRgbaForCepha29,
	reconcileCephLandmarksWithOraxisFallback,
	unflipLandmarksHorizontal,
	type CephLandmarkConfidences,
} from "../cephAiHybridMath";
import { cephAiInferenceService } from "../cephAiInferenceService";
import type { LandmarkKey, LandmarkMap } from "../cephalometric";

function buildMockLandmarks(baseOffset: number): LandmarkMap {
	const map: LandmarkMap = {};
	CEPHA29_CORE_16_KEYS.forEach((key, idx) => {
		map[key] = {
			x: baseOffset + idx * 10 + 0.5,
			y: baseOffset + idx * 5 + 0.25,
		};
	});
	return map;
}

function buildUniformConfidences(value: number): CephLandmarkConfidences {
	const conf: CephLandmarkConfidences = {};
	for (const key of CEPHA29_CORE_16_KEYS) {
		conf[key] = value;
	}
	return conf;
}

describe("Cepha29 + Oraxis hybrid TRG inference hardening", () => {
	it("flipRgbaHorizontal выполняет точный round-trip для чётной и нечётной ширины (1201)", () => {
		const widths = [4, 5, 1201];
		const height = 2;

		for (const width of widths) {
			const src = new Uint8ClampedArray(width * height * 4);
			for (let y = 0; y < height; y++) {
				for (let x = 0; x < width; x++) {
					const idx = (y * width + x) * 4;
					src[idx] = (x * 7 + y * 13) % 256;
					src[idx + 1] = (x * 11 + y * 3) % 256;
					src[idx + 2] = (x * 17 + y * 5) % 256;
					src[idx + 3] = 255;
				}
			}

			const flipped = flipRgbaHorizontal(src, width, height);
			assert.equal(flipped.width, width);
			assert.equal(flipped.height, height);

			// Левый крайний пиксель должен оказаться справа.
			const lastIdx = (width - 1) * 4;
			assert.equal(flipped.data[lastIdx], src[0]);
			assert.equal(flipped.data[lastIdx + 1], src[1]);
			assert.equal(flipped.data[lastIdx + 2], src[2]);
			assert.equal(flipped.data[lastIdx + 3], src[3]);

			// Центральный столбец нечётной ширины обязан остаться на месте.
			if (width % 2 === 1) {
				const mid = Math.floor(width / 2) * 4;
				assert.equal(flipped.data[mid], src[mid]);
				assert.equal(flipped.data[mid + 1], src[mid + 1]);
				assert.equal(flipped.data[mid + 2], src[mid + 2]);
			}

			const restored = flipRgbaHorizontal(flipped.data, width, height);
			assert.deepEqual(restored.data, src);
		}
	});

	it("unflipLandmarksHorizontal даёт 0 px ошибки round-trip (включая width = 1201)", () => {
		const oddWidth = 1201;
		const original: LandmarkMap = {
			S: { x: 625.2, y: 303.3 },
			N: { x: 956.1, y: 238.1 },
			Go: { x: 600.5, y: 676.6 }, // точный центр 1201/2 = 600.5
			A: { x: 0, y: 508.6 },
			B: { x: 1201, y: 718.7 },
		};

		const flippedCont = unflipLandmarksHorizontal(original, oddWidth, "continuous");
		assert.equal(flippedCont.Go?.x, 600.5);
		assert.equal(flippedCont.A?.x, 1201);
		assert.equal(flippedCont.B?.x, 0);
		assert.equal(flippedCont.S?.y, original.S?.y);

		const roundTripCont = unflipLandmarksHorizontal(flippedCont, oddWidth, "continuous");
		for (const key of Object.keys(original) as LandmarkKey[]) {
			const origPt = original[key];
			const rtPt = roundTripCont[key];
			assert.ok(origPt && rtPt);
			assert.equal(Math.abs(rtPt.x - origPt.x), 0);
			assert.equal(Math.abs(rtPt.y - origPt.y), 0);
		}

		// Pixel-index mode (W - 1 - x): центр x = 600 при W = 1201 инвариантен.
		assert.equal(mirrorHorizontalCoord(600, oddWidth, "pixel_index"), 600);
		const flippedIdx = unflipLandmarksHorizontal({ Go: { x: 600, y: 100 }, S: { x: 0, y: 20 } }, oddWidth, "pixel_index");
		assert.equal(flippedIdx.Go?.x, 600);
		assert.equal(flippedIdx.S?.x, 1200);
		const rtIdx = unflipLandmarksHorizontal(flippedIdx, oddWidth, "pixel_index");
		assert.equal(rtIdx.Go?.x, 600);
		assert.equal(rtIdx.S?.x, 0);
	});

	it("reconcileCephLandmarksWithOraxisFallback: заменяет слабую Go (conf=0.10) при meanConf>=0.45 и оставляет остальные 15 точек Cepha29", () => {
		const nnLandmarks = buildMockLandmarks(100);
		const oraxisFallback = buildMockLandmarks(500);
		const nnConfidences = buildUniformConfidences(0.857);
		nnConfidences.Go = 0.1; // (15 * 0.857 + 0.10) / 16 ~= 0.81

		const mean = computeMeanConfidence16(nnConfidences);
		assert.ok(mean > 0.8 && mean < 0.82);

		const res = reconcileCephLandmarksWithOraxisFallback(
			nnLandmarks,
			nnConfidences,
			oraxisFallback,
		);

		assert.equal(res.fallbackUsed, "partial_oraxis_point_fallback");
		assert.deepEqual(res.replacedKeys, ["Go"]);
		assert.deepEqual(res.doubtfulKeys, ["Go"]);
		assert.equal(res.warningsRu.length, 1);

		// Go подменена из Oraxis и помечена как сомнительная.
		assert.deepEqual(res.landmarks.Go, oraxisFallback.Go);
		assert.equal(res.meta.Go?.source, "oraxis_template_fallback");
		assert.equal(res.meta.Go?.doubt, true);

		// Все остальные 15 точек остались нетронутыми от Cepha29.
		for (const key of CEPHA29_CORE_16_KEYS) {
			if (key === "Go") continue;
			assert.deepEqual(res.landmarks[key], nnLandmarks[key]);
			assert.equal(res.meta[key]?.source, "cepha29");
			assert.equal(res.meta[key]?.doubt, false);
		}

		// Клинический русский без запрещённого дев-сленга.
		const joinedWarnings = res.warningsRu.join(" ");
		assert.doesNotMatch(joinedWarnings, /\b(ONNX|LLM|UUID)\b/i);
		assert.doesNotMatch(joinedWarnings, /1\s*клик/i);
	});

	it("reconcileCephLandmarksWithOraxisFallback: малый FOV (meanConf=0.167) полностью откатывается на Oraxis", () => {
		const nnLandmarks = buildMockLandmarks(10);
		const oraxisFallback = buildMockLandmarks(700);
		const nnConfidences = buildUniformConfidences(0.167);
		// Даже если одна точка случайно имеет conf=0.95, низкое среднее обязано отклонить ВСЮ разметку нейросети.
		nnConfidences.S = 0.95;
		const lowMean = computeMeanConfidence16(nnConfidences);
		assert.ok(lowMean < 0.45);

		const res = reconcileCephLandmarksWithOraxisFallback(
			nnLandmarks,
			nnConfidences,
			oraxisFallback,
		);

		assert.equal(res.fallbackUsed, "full_oraxis_low_conf");
		assert.equal(res.replacedKeys.length, CEPHA29_CORE_16_KEYS.length);
		assert.equal(res.doubtfulKeys.length, CEPHA29_CORE_16_KEYS.length);
		assert.equal(res.warningsRu.length, 1);

		for (const key of CEPHA29_CORE_16_KEYS) {
			assert.deepEqual(res.landmarks[key], oraxisFallback[key]);
			assert.notDeepEqual(res.landmarks[key], nnLandmarks[key]);
			assert.equal(res.meta[key]?.source, "oraxis_template_fallback");
			assert.equal(res.meta[key]?.doubt, true);
		}

		const joinedWarnings = res.warningsRu.join(" ");
		assert.doesNotMatch(joinedWarnings, /\b(ONNX|LLM|UUID)\b/i);
		assert.doesNotMatch(joinedWarnings, /1\s*клик/i);
	});

	it("reconcileCephLandmarksWithOraxisFallback: при всех точках conf=0.90 делает 0 подмен", () => {
		const nnLandmarks = buildMockLandmarks(120);
		const oraxisFallback = buildMockLandmarks(600);
		const nnConfidences = buildUniformConfidences(0.9);

		const res = reconcileCephLandmarksWithOraxisFallback(
			nnLandmarks,
			nnConfidences,
			oraxisFallback,
		);

		assert.equal(res.fallbackUsed, "none");
		assert.deepEqual(res.replacedKeys, []);
		assert.deepEqual(res.doubtfulKeys, []);
		assert.deepEqual(res.warningsRu, []);
		assert.ok(Math.abs(res.meanConf16 - 0.9) < 1e-9);

		for (const key of CEPHA29_CORE_16_KEYS) {
			assert.deepEqual(res.landmarks[key], nnLandmarks[key]);
			assert.equal(res.meta[key]?.source, "cepha29");
			assert.equal(res.meta[key]?.doubt, false);
		}
	});

	it("reconcileCephLandmarksWithOraxisFallback: отсутствующая точка (даже при высоком meanConf) подменяется шаблоном", () => {
		const nnLandmarks = buildMockLandmarks(120);
		delete nnLandmarks.ANS;
		const oraxisFallback = buildMockLandmarks(550);
		const nnConfidences = buildUniformConfidences(0.92);

		const res = reconcileCephLandmarksWithOraxisFallback(
			nnLandmarks,
			nnConfidences,
			oraxisFallback,
		);

		assert.equal(res.fallbackUsed, "partial_oraxis_point_fallback");
		assert.deepEqual(res.replacedKeys, ["ANS"]);
		assert.deepEqual(res.landmarks.ANS, oraxisFallback.ANS);
		assert.equal(res.meta.ANS?.doubt, true);
		assert.equal(res.meta.ANS?.source, "oraxis_template_fallback");
	});

	it("preprocessRgbaForCepha29 и decodeCepha29Heatmaps: ImageNet нормализация, 3x3 субпиксельный центроид и facing=left", () => {
		// Проверяем ImageNet-нормализацию на чистом белом пикселе (255,255,255).
		const whiteRgba = new Uint8ClampedArray(2 * 2 * 4);
		whiteRgba.fill(255);
		const tensor = preprocessRgbaForCepha29(whiteRgba, 2, 2, "right", 4);
		assert.equal(tensor.length, 3 * 4 * 4);
		assert.ok(Math.abs((tensor[0] ?? 0) - (1 - CEPHA29_IMAGENET_MEAN[0]) / CEPHA29_IMAGENET_STD[0]) < 1e-5);
		assert.ok(Math.abs((tensor[16] ?? 0) - (1 - CEPHA29_IMAGENET_MEAN[1]) / CEPHA29_IMAGENET_STD[1]) < 1e-5);
		assert.ok(Math.abs((tensor[32] ?? 0) - (1 - CEPHA29_IMAGENET_MEAN[2]) / CEPHA29_IMAGENET_STD[2]) < 1e-5);

		// Создаём синтетическую тепловую карту 29x192x192 с известным пиком для S и Go.
		const hmArea = CEPHA29_HEATMAP_SIZE * CEPHA29_HEATMAP_SIZE;
		const heatmaps = new Float32Array(CEPHA29_NUM_CHANNELS * hmArea);
		const sCh = CEPHA29_CLINICAL_LANDMARK_CHANNELS.S;
		const goCh = CEPHA29_CLINICAL_LANDMARK_CHANNELS.Go;
		assert.ok(sCh !== undefined && goCh !== undefined);

		for (const key of CEPHA29_CORE_16_KEYS) {
			const ch = CEPHA29_CLINICAL_LANDMARK_CHANNELS[key];
			assert.ok(ch !== undefined);
			heatmaps[ch * hmArea + 50 * CEPHA29_HEATMAP_SIZE + 40] = key === "Go" ? 0.12 : 0.9;
		}
		// Асимметричное окружение вокруг S для проверки сдвига 3x3 центроида.
		heatmaps[sCh * hmArea + 50 * CEPHA29_HEATMAP_SIZE + 40] = 0.8;
		heatmaps[sCh * hmArea + 50 * CEPHA29_HEATMAP_SIZE + 41] = 0.4;

		const srcW = 1201;
		const srcH = 896;
		const rightDecoded = decodeCepha29Heatmaps(heatmaps, srcW, srcH, { facing: "right" });
		const leftDecoded = decodeCepha29Heatmaps(heatmaps, srcW, srcH, { facing: "left" });

		// Центроид S обязан быть смещён вправо от целого пика x=40.
		const expectedPeakOnlyX = ((40 + 0.5) * srcW) / CEPHA29_HEATMAP_SIZE;
		assert.ok((rightDecoded.landmarks.S?.x ?? 0) > expectedPeakOnlyX);
		assert.ok(Math.abs((rightDecoded.confidences.Go ?? 0) - 0.12) < 1e-5);
		// unflip для facing=left должен точно давать W - x.
		assert.equal(
			Math.abs((leftDecoded.landmarks.S?.x ?? 0) - (srcW - (rightDecoded.landmarks.S?.x ?? 0))),
			0,
		);
	});

	it("cephAiInferenceService.runInference: использует engineRunner+pixelInput, делает flip->infer->unflip и честно помечает недоступность движка без runner", async () => {
		const width = 1201;
		const height = 800;
		// Слева чёрный, справа белый: после отражения для facing=left справа станет чёрный.
		const rgba = new Uint8ClampedArray(width * height * 4);
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const val = x < 600 ? 0 : 255;
				const idx = (y * width + x) * 4;
				rgba[idx] = val;
				rgba[idx + 1] = val;
				rgba[idx + 2] = val;
				rgba[idx + 3] = 255;
			}
		}

		let observedShape: readonly [1, 3, number, number] | null = null;
		let leftEdgeMeanAfterFlip = 0;
		const fallback = buildMockLandmarks(400);

		const hybridResult = await cephAiInferenceService.runInference("data:image/png;base64,stub", {
			backend: "auto",
			facing: "left",
			oraxisFallbackLandmarks: fallback,
			pixelInput: { rgba, width, height, facing: "left" },
			engineRunner: async (tensor, shape) => {
				observedShape = shape;
				// Пиксель (tx=0, ty=0) после горизонтального отражения должен соответствовать исходному белому правому краю.
				leftEdgeMeanAfterFlip = tensor[0] ?? 0;
				const hmArea = CEPHA29_HEATMAP_SIZE * CEPHA29_HEATMAP_SIZE;
				const hm = new Float32Array(CEPHA29_NUM_CHANNELS * hmArea);
				for (const key of CEPHA29_CORE_16_KEYS) {
					const ch = CEPHA29_CLINICAL_LANDMARK_CHANNELS[key];
					if (ch !== undefined) {
						hm[ch * hmArea + 64 * CEPHA29_HEATMAP_SIZE + 48] = key === "Go" ? 0.1 : 0.88;
					}
				}
				return hm;
			},
		});

		assert.deepEqual(observedShape, [1, 3, CEPHA29_INPUT_SIZE, CEPHA29_INPUT_SIZE]);
		assert.ok(leftEdgeMeanAfterFlip > 2.0, "ожидался отражённый белый пиксель на левом крае тензора");
		assert.equal(hybridResult.engineUnavailable, false);
		assert.equal(hybridResult.backend, "hybrid_cepha29_oraxis");
		assert.equal(hybridResult.fallbackUsed, "partial_oraxis_point_fallback");
		assert.deepEqual(hybridResult.replacedKeys, ["Go"]);
		assert.deepEqual(hybridResult.landmarks.Go, fallback.Go);

		// Без установленного локального движка — честный fallback без подмены.
		const unavailableRes = await cephAiInferenceService.runInference("data:image/png;base64,stub", {
			backend: "auto",
			oraxisFallbackLandmarks: fallback,
		});
		assert.equal(unavailableRes.isCalibratedFallback, true);
		assert.equal(unavailableRes.engineUnavailable, true);
		assert.equal(unavailableRes.backend, "template_norm");
		assert.ok((unavailableRes.warningsRu?.length ?? 0) > 0);
	});
});
