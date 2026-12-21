/**
 * @dental/web/components/orthodontics/cephAiInferenceService.ts
 *
 * Сервис гибридной разметки ТРГ (Мандаты 8b, 8e, 8x, 8ap):
 * - Честный контракт анализа снимка (`Cepha29` INT8 768x768 -> 29x192x192) с обязательным
 *   горизонтальным отражением для левосторонних ТРГ (`flipRgbaHorizontal -> infer -> unflipLandmarksHorizontal`).
 * - Детерминированная страховка ориентиров шаблоном по основанию черепа `S -> N`
 *   (`reconcileCephLandmarksWithOraxisFallback`): полный откат при `meanConf16 < 0.45`
 *   и точечная подмена слабых ориентиров (в т.ч. `Go` при `conf < 0.35`).
 * - Без фиктивных `setTimeout`-симуляций и без обмана врача: если локальный движок анализа
 *   не установлен, сервис честно возвращает статус `template_norm` и не выдаёт шаблон за анализ снимка.
 */

import type { LandmarkKey, LandmarkMap } from "./cephalometric";
import { DEFAULT_CEPH_LANDMARKS_PRESET } from "./cephalometric";
import {
	CEPHA29_CORE_16_KEYS,
	CEPHA29_HEATMAP_SIZE,
	CEPHA29_IMAGENET_MEAN,
	CEPHA29_IMAGENET_STD,
	CEPHA29_INPUT_SIZE,
	CEPHA29_NUM_CHANNELS,
	CEPHA29_STRIDE,
	DEFAULT_MEAN_CONF16_THRESHOLD,
	DEFAULT_POINT_CONF_THRESHOLD,
	computeMeanConfidence16,
	decodeCepha29Heatmaps,
	flipRgbaHorizontal,
	mirrorHorizontalCoord,
	preprocessRgbaForCepha29,
	reconcileCephLandmarksWithOraxisFallback,
	unflipLandmarksHorizontal,
	type CephFacingDirection,
	type CephHybridFallbackMode,
	type CephHybridLandmarkSource,
	type CephHybridPointMeta,
	type CephLandmarkConfidences,
	type HorizontalFlipRgbaResult,
	type ReconcileCephOptions,
	type ReconciledCephLandmarksResult,
} from "./cephAiHybridMath";

export {
	CEPHA29_CORE_16_KEYS,
	CEPHA29_HEATMAP_SIZE,
	CEPHA29_IMAGENET_MEAN,
	CEPHA29_IMAGENET_STD,
	CEPHA29_INPUT_SIZE,
	CEPHA29_NUM_CHANNELS,
	CEPHA29_STRIDE,
	DEFAULT_MEAN_CONF16_THRESHOLD,
	DEFAULT_POINT_CONF_THRESHOLD,
	computeMeanConfidence16,
	decodeCepha29Heatmaps,
	flipRgbaHorizontal,
	mirrorHorizontalCoord,
	preprocessRgbaForCepha29,
	reconcileCephLandmarksWithOraxisFallback,
	unflipLandmarksHorizontal,
	type CephFacingDirection,
	type CephHybridFallbackMode,
	type CephHybridLandmarkSource,
	type CephHybridPointMeta,
	type CephLandmarkConfidences,
	type HorizontalFlipRgbaResult,
	type ReconcileCephOptions,
	type ReconciledCephLandmarksResult,
};

export type CephAiBackendPreference = "auto" | "template_norm" | "class_1" | "manual";

export interface CephBackendInfo {
	backend: string;
	label: string;
	labelRu: string;
	badge: string;
}

export interface CephAiEngineInput {
	readonly rgba: Uint8ClampedArray | Uint8Array;
	readonly width: number;
	readonly height: number;
	readonly facing?: CephFacingDirection | undefined;
}

export interface CephAiEngineOutput {
	readonly landmarks: LandmarkMap;
	readonly confidences: CephLandmarkConfidences;
	readonly latencyMs?: number | undefined;
}

export interface CephAiRunOptions {
	readonly backend?: CephAiBackendPreference | undefined;
	readonly allowFallback?: boolean | undefined;
	readonly facing?: CephFacingDirection | undefined;
	readonly oraxisFallbackLandmarks?: LandmarkMap | undefined;
	readonly pixelInput?: CephAiEngineInput | undefined;
	readonly engineRunner?: ((tensorNchw: Float32Array, shape: readonly [1, 3, number, number]) => Promise<Float32Array>) | undefined;
	readonly reconcileOptions?: ReconcileCephOptions | undefined;
}

export interface CephAiInferenceResult {
	landmarks: LandmarkMap;
	latencyMs: number;
	isCalibratedFallback: boolean;
	backend: string;
	fallbackUsed?: CephHybridFallbackMode | undefined;
	doubtfulKeys?: readonly LandmarkKey[] | undefined;
	replacedKeys?: readonly LandmarkKey[] | undefined;
	meanConf16?: number | undefined;
	warningsRu?: readonly string[] | undefined;
	meta?: Readonly<Partial<Record<LandmarkKey, CephHybridPointMeta>>> | undefined;
	engineUnavailable?: boolean | undefined;
}

export function detectOptimalCephBackend(_pref?: CephAiBackendPreference): CephBackendInfo {
	return {
		backend: "template_norm",
		label: "Анатомический усредненный шаблон (Норма)",
		labelRu: "Анатомический усредненный шаблон (Норма)",
		badge: "Анатомический шаблон (Норма)",
	};
}

/**
 * Честный гибридный сервис анализа ТРГ:
 * - При переданном локальном `engineRunner` и `pixelInput` выполняет реальный препроцессинг
 *   (с `flip -> infer -> unflip` для `facing === "left"`), декодирование тепловых карт `29x192x192`
 *   и страховку ориентиров по `reconcileCephLandmarksWithOraxisFallback`.
 * - Без локального движка честно возвращает откалиброванный шаблон с `isCalibratedFallback: true`
 *   и флагом `engineUnavailable: true` (без имитации задержки и без ложного успеха анализа снимка).
 */
export const cephTemplateService = {
	async detectLandmarks(): Promise<LandmarkMap> {
		return { ...DEFAULT_CEPH_LANDMARKS_PRESET };
	},
	async inferLandmarks(): Promise<LandmarkMap> {
		return { ...DEFAULT_CEPH_LANDMARKS_PRESET };
	},
	async runInference(
		_imageUrl: string,
		options?: CephAiRunOptions,
	): Promise<CephAiInferenceResult> {
		const fallbackLandmarks = options?.oraxisFallbackLandmarks ?? DEFAULT_CEPH_LANDMARKS_PRESET;
		const wantsManualTemplate =
			options?.backend === "template_norm" ||
			options?.backend === "class_1" ||
			options?.backend === "manual";

		if (options?.engineRunner && options.pixelInput && !wantsManualTemplate) {
			const { rgba, width, height } = options.pixelInput;
			const facing: CephFacingDirection = options.facing ?? options.pixelInput.facing ?? "right";
			const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
			const inputTensor = preprocessRgbaForCepha29(rgba, width, height, facing, CEPHA29_INPUT_SIZE);
			const heatmaps = await options.engineRunner(
				inputTensor,
				[1, 3, CEPHA29_INPUT_SIZE, CEPHA29_INPUT_SIZE],
			);
			const decoded = decodeCepha29Heatmaps(heatmaps, width, height, { facing });
			const reconciled = reconcileCephLandmarksWithOraxisFallback(
				decoded.landmarks,
				decoded.confidences,
				fallbackLandmarks,
				options.reconcileOptions,
			);
			const finishedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
			const isFullFallback = reconciled.fallbackUsed === "full_oraxis_low_conf";

			return {
				landmarks: reconciled.landmarks,
				latencyMs: Math.max(0, Math.round(finishedAt - startedAt)),
				isCalibratedFallback: isFullFallback,
				backend: isFullFallback ? "template_norm" : "hybrid_cepha29_oraxis",
				fallbackUsed: reconciled.fallbackUsed,
				doubtfulKeys: reconciled.doubtfulKeys,
				replacedKeys: reconciled.replacedKeys,
				meanConf16: reconciled.meanConf16,
				warningsRu: reconciled.warningsRu,
				meta: reconciled.meta,
				engineUnavailable: false,
			};
		}

		return {
			landmarks: { ...fallbackLandmarks },
			latencyMs: 0,
			isCalibratedFallback: true,
			backend: "template_norm",
			fallbackUsed: "none",
			doubtfulKeys: [],
			replacedKeys: [],
			warningsRu: wantsManualTemplate
				? []
				: ["Модуль автоматического анализа снимка недоступен в этом браузере. Применён анатомический шаблон — проверьте точки вручную."],
			engineUnavailable: !wantsManualTemplate,
		};
	},
};

/** Обратная совместимость для существующих вызовов */
export const cephAiInferenceService = cephTemplateService;
export default cephAiInferenceService;
