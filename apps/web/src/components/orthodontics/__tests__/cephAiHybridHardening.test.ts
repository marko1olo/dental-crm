import { describe, it } from "node:test";
import assert from "node:assert/strict";
import modelLicenseManifest from "../../../../../../MODEL_LICENSE_MANIFEST.json" with { type: "json" };
import {
	CEPHA29_CLINICAL_LANDMARK_CHANNELS,
	CEPHA29_CORE_16_KEYS,
	CEPHA29_HEATMAP_SIZE,
	CEPHA29_IMAGENET_MEAN,
	CEPHA29_IMAGENET_STD,
	CEPHA29_INPUT_SIZE,
	CEPHA29_NUM_CHANNELS,
	DEFAULT_AUTO_FLIP_CONF16_THRESHOLD,
	DEFAULT_GO_VERTICAL_SCALE_MAX,
	DEFAULT_GO_VERTICAL_SCALE_MIN,
	chooseBestCepha29Pass,
	computeMeanConfidence16,
	decodeCepha29Heatmaps,
	estimateVerticalFaceScaleKy,
	flipRgbaHorizontal,
	mirrorHorizontalCoord,
	preprocessRgbaForCepha29,
	reconcileCephLandmarksWithOraxisFallback,
	runCepha29WithAutoFlip,
	unflipLandmarksHorizontal,
	type CephLandmarkConfidences,
} from "../cephAiHybridMath";
import { cephAiInferenceService, resolveCephBackendDisplay } from "../cephAiInferenceService";
import { calculateCephalometrics, type LandmarkKey, type LandmarkMap } from "../cephalometricMath";
import {
	ORAXIS_CEPH_TEMPLATE_SN_PROPORTIONS,
	resolveCephFacing,
	unprojectFromSellaNasionBasis,
} from "../../radiology/cephModal/cephContourAutoAlign";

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
			{ meanConfThreshold: 0.45 },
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
			{ meanConfThreshold: 0.45 },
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
			{ meanConfThreshold: 0.45 },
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
			{ meanConfThreshold: 0.45 },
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

		// Без установленного локального движка — при 503 честный fallback без подмены.
		const origFetch = globalThis.fetch;
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ ok: false, error: "ModelUnavailable" }), {
				status: 503,
				headers: { "Content-Type": "application/json" },
			});
		try {
			const unavailableRes = await cephAiInferenceService.runInference("data:image/png;base64,stub", {
				backend: "auto",
				oraxisFallbackLandmarks: fallback,
			});
			assert.equal(unavailableRes.isCalibratedFallback, true);
			assert.equal(unavailableRes.engineUnavailable, true);
			assert.equal(unavailableRes.backend, "template_norm");
			assert.ok((unavailableRes.warningsRu?.length ?? 0) > 0);
		} finally {
			globalThis.fetch = origFetch;
		}
	});

	it("вертикальная подгонка Go (kY) на реальном образце удерживает FMA в пределах 3° (вместо скачка +6..+10°), а кламп [0.75, 1.35] защищает от выбросов", () => {
		// Проверяем размер модели по отслеживаемому в git MODEL_LICENSE_MANIFEST.json (CI-safe)
		const int8Entry = modelLicenseManifest.models.find((m) =>
			m.path.endsWith("landmarks-cepha29.int8.onnx"),
		);
		assert.ok(int8Entry, "Ожидалась запись landmarks-cepha29.int8.onnx в MODEL_LICENSE_MANIFEST.json");
		assert.equal(int8Entry.sizeBytes, 29745715);

		// Координаты и уверенности из эталонного снимка 1200x896 (sample_trg_cephalogram.jpg)
		const sampleValidation: Record<string, { x: number; y: number; confidence: number }> = {
			S: { x: 625.2, y: 303.3, confidence: 0.994 },
			N: { x: 956.1, y: 238.1, confidence: 0.936 },
			A: { x: 974.9, y: 508.6, confidence: 0.914 },
			B: { x: 956.5, y: 718.7, confidence: 0.95 },
			Pog: { x: 962.7, y: 779.2, confidence: 0.943 },
			Me: { x: 937.5, y: 812.0, confidence: 1.017 },
			Gn: { x: 956.4, y: 798.1, confidence: 0.945 },
			Go: { x: 606.1, y: 676.6, confidence: 0.929 },
			ANS: { x: 987.4, y: 485.4, confidence: 0.959 },
			PNS: { x: 725.0, y: 508.7, confidence: 0.95 },
			Or: { x: 887.7, y: 377.9, confidence: 0.938 },
			Po: { x: 506.2, y: 415.2, confidence: 0.954 },
			U1t: { x: 993.8, y: 625.4, confidence: 0.93 },
			U1a: { x: 943.7, y: 508.7, confidence: 0.993 },
			L1t: { x: 975.2, y: 620.7, confidence: 0.965 },
			L1a: { x: 931.1, y: 718.7, confidence: 0.961 },
		};

		const nnLandmarks: LandmarkMap = {};
		const nnConfidences: CephLandmarkConfidences = {};
		for (const key of CEPHA29_CORE_16_KEYS) {
			const entry = sampleValidation[key];
			assert.ok(entry, `Missing sample landmark ${key}`);
			nnLandmarks[key] = { x: entry.x, y: entry.y };
			nnConfidences[key] = key === "Go" ? 0.12 : entry.confidence;
		}
		assert.ok(nnLandmarks.S && nnLandmarks.N);

		// Строим Oraxis-шаблон, заякоренный на реальные S -> N
		const oraxisFallback: LandmarkMap = {};
		for (const key of CEPHA29_CORE_16_KEYS) {
			const normPt = ORAXIS_CEPH_TEMPLATE_SN_PROPORTIONS[key];
			if (!normPt) continue;
			const pt = unprojectFromSellaNasionBasis(
				normPt,
				[nnLandmarks.S.x, nnLandmarks.S.y],
				[nnLandmarks.N.x, nnLandmarks.N.y],
			);
			if (pt) oraxisFallback[key] = { x: pt[0], y: pt[1] };
		}

		const rawFma = calculateCephalometrics(nnLandmarks, 0).measurements.find((m) => m.id === "FMA")?.value;
		assert.ok(rawFma !== null && rawFma !== undefined);

		const unscaledFma = calculateCephalometrics(
			{ ...nnLandmarks, Go: oraxisFallback.Go },
			0,
		).measurements.find((m) => m.id === "FMA")?.value;
		assert.ok(unscaledFma !== null && unscaledFma !== undefined);
		assert.ok(unscaledFma - rawFma > 5, `Expected unscaled Oraxis Go to jump FMA >5°, got ${unscaledFma - rawFma}`);

		const reconciled = reconcileCephLandmarksWithOraxisFallback(
			nnLandmarks,
			nnConfidences,
			oraxisFallback,
			{
				frameWidth: 1200,
				frameHeight: 896,
			},
		);
		assert.equal(reconciled.fallbackUsed, "partial_oraxis_point_fallback");
		assert.deepEqual(reconciled.replacedKeys, ["Go"]);
		assert.ok(reconciled.goVerticalScaleKy !== undefined && reconciled.goVerticalScaleKy > 1.08);

		const scaledFma = calculateCephalometrics(reconciled.landmarks, 0).measurements.find(
			(m) => m.id === "FMA",
		)?.value;
		assert.ok(scaledFma !== null && scaledFma !== undefined);
		assert.ok(
			Math.abs(scaledFma - rawFma) < 3.0,
			`Expected calibrated FMA (${scaledFma}) within 3° of raw (${rawFma})`,
		);

		// Клампы [0.75, 1.35] при экстремальных искажённых Me/Gn/Pog
		const giantFace: LandmarkMap = {
			...nnLandmarks,
			Me: { x: 940, y: 1800 },
			Gn: { x: 950, y: 1780 },
			Pog: { x: 960, y: 1750 },
		};
		assert.equal(
			estimateVerticalFaceScaleKy(giantFace, nnConfidences, oraxisFallback),
			DEFAULT_GO_VERTICAL_SCALE_MAX,
		);
		const tinyFace: LandmarkMap = {
			...nnLandmarks,
			Me: { x: 940, y: 380 },
			Gn: { x: 950, y: 375 },
			Pog: { x: 960, y: 370 },
		};
		assert.equal(
			estimateVerticalFaceScaleKy(tinyFace, nnConfidences, oraxisFallback),
			DEFAULT_GO_VERTICAL_SCALE_MIN,
		);

		// Out-of-frame точки (как в кейсе 5 cbct_crop) помечаются doubt: true и предупреждением
		const cropFallback: LandmarkMap = {
			...oraxisFallback,
			S: { x: 200, y: -45 },
			N: { x: 420, y: -30 },
		};
		const cropRes = reconcileCephLandmarksWithOraxisFallback(
			nnLandmarks,
			buildUniformConfidences(0.15),
			cropFallback,
			{ frameWidth: 800, frameHeight: 600 },
		);
		assert.equal(cropRes.meta.S?.doubt, true);
		assert.match(cropRes.meta.S?.reasonRu ?? "", /границы снимка/);
		assert.ok(cropRes.warningsRu.some((w) => w.includes("вне видимой области")));
	});

	it("auto-flip (meanConf16 < 0.55): выбирает отражённый проход (0.212 -> 0.814) и не делает 2-й вызов при 0.814", async () => {
		assert.equal(DEFAULT_AUTO_FLIP_CONF16_THRESHOLD, 0.55);

		// Чистая функция chooseBestCepha29Pass
		const lowPass = {
			facing: "right" as const,
			landmarks: buildMockLandmarks(10),
			confidences: buildUniformConfidences(0.212),
			meanConf16: 0.212,
			wasFlipped: false,
		};
		const highPass = {
			facing: "left" as const,
			landmarks: buildMockLandmarks(50),
			confidences: buildUniformConfidences(0.814),
			meanConf16: 0.814,
			wasFlipped: true,
		};
		const chosen = chooseBestCepha29Pass(lowPass, highPass);
		assert.equal(chosen.autoFlipTriggered, true);
		assert.equal(chosen.facing, "left");
		assert.equal(chosen.meanConf16, 0.814);
		assert.equal(chooseBestCepha29Pass(highPass, lowPass).autoFlipTriggered, false);
		assert.equal(chooseBestCepha29Pass(lowPass, null).autoFlipTriggered, false);

		const width = 40;
		const height = 40;
		const rgba = new Uint8ClampedArray(width * height * 4);
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const val = x < 20 ? 0 : 255;
				const idx = (y * width + x) * 4;
				rgba[idx] = val;
				rgba[idx + 1] = val;
				rgba[idx + 2] = val;
				rgba[idx + 3] = 255;
			}
		}

		const makeHeatmaps = (conf: number) => {
			const hmArea = CEPHA29_HEATMAP_SIZE * CEPHA29_HEATMAP_SIZE;
			const hm = new Float32Array(CEPHA29_NUM_CHANNELS * hmArea);
			for (const key of CEPHA29_CORE_16_KEYS) {
				const ch = CEPHA29_CLINICAL_LANDMARK_CHANNELS[key];
				if (ch !== undefined) {
					hm[ch * hmArea + 48 * CEPHA29_HEATMAP_SIZE + 48] = conf;
				}
			}
			return hm;
		};

		// Кейс 4: 1-й проход даёт 0.212 < 0.55 -> запускается отражённый (0.814) и выбирается он
		let lowCalls = 0;
		const flippedRes = await runCepha29WithAutoFlip(
			rgba,
			width,
			height,
			async (tensor) => {
				lowCalls += 1;
				// На 1-м проходе (right) левый край чёрный (<0), на отражённом (left) белый (>0)
				const isFlippedInput = (tensor[0] ?? 0) > 0;
				return makeHeatmaps(isFlippedInput ? 0.814 : 0.212);
			},
			{ initialFacing: "right", targetSize: 16 },
		);
		assert.equal(lowCalls, 2);
		assert.equal(flippedRes.passCount, 2);
		assert.equal(flippedRes.autoFlipTriggered, true);
		assert.equal(flippedRes.facing, "left");
		assert.ok(Math.abs(flippedRes.primaryMeanConf16 - 0.212) < 1e-4);
		assert.ok(Math.abs((flippedRes.flippedMeanConf16 ?? 0) - 0.814) < 1e-4);

		// Кейс 1: 1-й проход даёт 0.814 >= 0.55 -> 2-й проход НЕ вызывается (0 мс оверхеда)
		let highCalls = 0;
		const singleRes = await runCepha29WithAutoFlip(
			rgba,
			width,
			height,
			async () => {
				highCalls += 1;
				return makeHeatmaps(0.814);
			},
			{ initialFacing: "right", targetSize: 16 },
		);
		assert.equal(highCalls, 1);
		assert.equal(singleRes.passCount, 1);
		assert.equal(singleRes.autoFlipTriggered, false);
		assert.equal(singleRes.flippedMeanConf16, null);

		// Честный бейдж UI без дев-жаргона и проброс initialImageSide="left"
		assert.equal(resolveCephFacing("left"), "left");
		assert.equal(resolveCephFacing("right"), "right");
		assert.equal(resolveCephFacing("ap"), "right");
		for (const [backend, fb] of [
			["hybrid_cepha29_oraxis", "none"],
			["hybrid_cepha29_oraxis", "partial_oraxis_point_fallback"],
			["oraxis_blind", undefined],
			["template_norm", "full_oraxis_low_conf"],
			["template_norm", "none"],
		] as const) {
			const display = resolveCephBackendDisplay(backend, fb);
			assert.ok(display.badge.length > 0 && display.label.length > 0);
			assert.doesNotMatch(`${display.badge} ${display.label}`, /\b(ONNX|LLM|UUID|API)\b/i);
			assert.doesNotMatch(`${display.badge} ${display.label}`, /1\s*клик/i);
		}
		assert.notEqual(
			resolveCephBackendDisplay("hybrid_cepha29_oraxis", "none").badge,
			resolveCephBackendDisplay("template_norm", "none").badge,
		);
	});
});
