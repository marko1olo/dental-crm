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

import {
	cepha29DetectResponseSchema,
	type CephDetectionMode,
	type CephFacingRequest,
	type CephPreprocessMode,
	type Cepha29AllLandmarksMap,
	type Cepha29DetectResponse,
} from "@dental/shared/radiology/cepha29Math";
import { HttpResponseError, parseJsonEnvelope } from "../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders";
import { resolveApiUrl } from "../../lib/resolveApiUrl";
import { clientLogger } from "../../services/logging/clientLogger";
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
	DEFAULT_AUTO_FLIP_CONF16_THRESHOLD,
	DEFAULT_GO_VERTICAL_SCALE_MAX,
	DEFAULT_GO_VERTICAL_SCALE_MIN,
	DEFAULT_MEAN_CONF16_THRESHOLD,
	DEFAULT_POINT_CONF_THRESHOLD,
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
	type CephFacingDirection,
	type CephHybridFallbackMode,
	type CephHybridLandmarkSource,
	type CephHybridPointMeta,
	type CephLandmarkConfidences,
	type Cepha29AutoFlipRunOptions,
	type Cepha29AutoFlipRunResult,
	type Cepha29PassResult,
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
	DEFAULT_AUTO_FLIP_CONF16_THRESHOLD,
	DEFAULT_GO_VERTICAL_SCALE_MAX,
	DEFAULT_GO_VERTICAL_SCALE_MIN,
	DEFAULT_MEAN_CONF16_THRESHOLD,
	DEFAULT_POINT_CONF_THRESHOLD,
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
	type CephFacingDirection,
	type CephHybridFallbackMode,
	type CephHybridLandmarkSource,
	type CephHybridPointMeta,
	type CephLandmarkConfidences,
	type Cepha29AutoFlipRunOptions,
	type Cepha29AutoFlipRunResult,
	type Cepha29PassResult,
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
	readonly facing?: CephFacingRequest | undefined;
	readonly autoFlip?: boolean | undefined;
	readonly autoFlipThreshold?: number | undefined;
	readonly mode?: CephDetectionMode | undefined;
	readonly preprocess?: CephPreprocessMode | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly oraxisFallbackLandmarks?: LandmarkMap | undefined;
	readonly pixelInput?: CephAiEngineInput | undefined;
	readonly engineRunner?: ((tensorNchw: Float32Array, shape: readonly [1, 3, number, number]) => Promise<Float32Array>) | undefined;
	readonly reconcileOptions?: ReconcileCephOptions | undefined;
}

export interface CephAiInferenceResult {
	landmarks: LandmarkMap;
	allLandmarks29?: Partial<Cepha29AllLandmarksMap> | undefined;
	latencyMs: number;
	isCalibratedFallback: boolean;
	backend: string;
	fallbackUsed?: CephHybridFallbackMode | undefined;
	doubtfulKeys?: readonly LandmarkKey[] | undefined;
	replacedKeys?: readonly LandmarkKey[] | undefined;
	meanConf16?: number | undefined;
	meanConfSoft?: number | undefined;
	confidentHardCount?: number | undefined;
	confidentSoftCount?: number | undefined;
	warningsRu?: readonly string[] | undefined;
	meta?: Readonly<Partial<Record<LandmarkKey, CephHybridPointMeta>>> | undefined;
	engineUnavailable?: boolean | undefined;
	facingUsed?: CephFacingDirection | undefined;
	autoFlipTriggered?: boolean | undefined;
	passCount?: 1 | 2 | undefined;
	goVerticalScaleKy?: number | undefined;
}

export interface ServerCepha29CallOptions {
	readonly imageBase64: string;
	readonly facing?: CephFacingRequest | undefined;
	readonly mode?: CephDetectionMode | undefined;
	readonly preprocess?: CephPreprocessMode | undefined;
	readonly signal?: AbortSignal | undefined;
}

export class Cepha29ServerUnavailableError extends Error {
	readonly status = 503;

	constructor(message = "Автоматическая разметка недоступна, применён шаблон — проверьте точки вручную.") {
		super(message);
		this.name = "Cepha29ServerUnavailableError";
	}
}

function isLandmarkKeyString(key: string): key is LandmarkKey {
	return key in DEFAULT_CEPH_LANDMARKS_PRESET;
}

function extractDetectedLandmarkMap(raw: Readonly<Record<string, { x: number; y: number }>>): LandmarkMap {
	const out: LandmarkMap = {};
	for (const [k, pt] of Object.entries(raw)) {
		if (isLandmarkKeyString(k) && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
			out[k] = { x: pt.x, y: pt.y };
		}
	}
	return out;
}

function extractDetectedMetaMap(
	raw: Cepha29DetectResponse["meta"],
): Partial<Record<LandmarkKey, CephHybridPointMeta>> | undefined {
	if (!raw) return undefined;
	const out: Partial<Record<LandmarkKey, CephHybridPointMeta>> = {};
	for (const [k, entry] of Object.entries(raw)) {
		if (!isLandmarkKeyString(k)) continue;
		out[k] = {
			key: k,
			point: entry.point,
			source: entry.source,
			confidence: entry.confidence,
			doubt: entry.doubt,
			...(entry.reasonRu !== undefined ? { reasonRu: entry.reasonRu } : {}),
		};
	}
	return out;
}

async function resolveImageUrlToDataUrl(imageUrl: string, signal?: AbortSignal): Promise<string> {
	const trimmed = imageUrl.trim();
	if (trimmed.startsWith("data:")) {
		return trimmed;
	}
	const res = await fetch(trimmed, {
		method: "GET",
		...(signal ? { signal } : {}),
	});
	if (!res.ok) {
		throw new HttpResponseError("Не удалось загрузить снимок ТРГ для разметки", res.status);
	}
	const blob = await res.blob();
	return new Promise<string>((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => {
			if (typeof reader.result === "string") {
				resolve(reader.result);
			} else {
				reject(new Error("Не удалось преобразовать снимок в Base64"));
			}
		};
		reader.onerror = () => {
			reject(reader.error ?? new Error("Ошибка чтения снимка ТРГ"));
		};
		reader.readAsDataURL(blob);
	});
}

/**
 * Вызывает серверный офлайн-анализ ТРГ `POST /api/orthodontics/ceph/detect-landmarks`.
 * Авторизация идёт через `denteClinicalReadHeaders` (`staffToken || clinicToken`).
 * Проверяет `res.ok`, распаковывает конверт и валидирует контракт через `cepha29DetectResponseSchema`.
 */
export async function runServerCepha29Inference(
	options: ServerCepha29CallOptions,
): Promise<Cepha29DetectResponse> {
	const headers = denteClinicalReadHeaders({
		Accept: "application/json",
		"Content-Type": "application/json",
	});
	const res = await fetch(resolveApiUrl("/api/orthodontics/ceph/detect-landmarks"), {
		method: "POST",
		headers,
		body: JSON.stringify({
			imageBase64: options.imageBase64,
			facing: options.facing ?? "auto",
			mode: options.mode ?? "hybrid",
			...(options.preprocess !== undefined ? { preprocess: options.preprocess } : {}),
		}),
		...(options.signal ? { signal: options.signal } : {}),
	});
	if (res.status === 503) {
		throw new Cepha29ServerUnavailableError();
	}
	return parseJsonEnvelope(
		res,
		cepha29DetectResponseSchema,
		"Не удалось выполнить автоматическую разметку снимка ТРГ",
	);
}

/**
 * Честное клиническое название режима разметки ТРГ без технических шифров.
 */
export function resolveCephBackendDisplay(
	backend: string | null | undefined,
	fallbackUsed?: CephHybridFallbackMode | undefined,
): { readonly badge: string; readonly label: string } {
	if (backend === "hybrid_cepha29_oraxis") {
		if (fallbackUsed === "partial_oraxis_point_fallback") {
			return {
				badge: "Анализ снимка (с правкой по шаблону)",
				label: "Анализ снимка с частичной подстановкой по шаблону",
			};
		}
		return {
			badge: "Анализ снимка",
			label: "Автоматический анализ снимка ТРГ",
		};
	}
	if (backend === "oraxis_blind" || backend === "contour_draft") {
		return {
			badge: "Черновик по контуру",
			label: "Черновая расстановка по контуру снимка",
		};
	}
	if (backend === "template_norm" && fallbackUsed === "full_oraxis_low_conf") {
		return {
			badge: "Шаблон (нужна проверка)",
			label: "Анатомический шаблон — низкий контраст снимка",
		};
	}
	return {
		badge: "Анатомический шаблон (Норма)",
		label: "Анатомический усреднённый шаблон (Норма)",
	};
}

export function detectOptimalCephBackend(_pref?: CephAiBackendPreference): CephBackendInfo {
	const display = resolveCephBackendDisplay("template_norm");
	return {
		backend: "template_norm",
		label: display.label,
		labelRu: display.label,
		badge: display.badge,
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
			const facing: CephFacingDirection =
				options.facing === "left" || options.pixelInput.facing === "left" ? "left" : "right";
			const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
			const shouldAutoFlip = options.autoFlip !== false;

			let chosenLandmarks: LandmarkMap;
			let chosenConfidences: CephLandmarkConfidences;
			let facingUsed: CephFacingDirection = facing;
			let autoFlipTriggered = false;
			let passCount: 1 | 2 = 1;

			if (shouldAutoFlip) {
				const passResult = await runCepha29WithAutoFlip(
					rgba,
					width,
					height,
					options.engineRunner,
					{
						initialFacing: facing,
						autoFlipThreshold: options.autoFlipThreshold,
						targetSize: CEPHA29_INPUT_SIZE,
					},
				);
				chosenLandmarks = passResult.landmarks;
				chosenConfidences = passResult.confidences;
				facingUsed = passResult.facing;
				autoFlipTriggered = passResult.autoFlipTriggered;
				passCount = passResult.passCount;
			} else {
				const inputTensor = preprocessRgbaForCepha29(rgba, width, height, facing, CEPHA29_INPUT_SIZE);
				const heatmaps = await options.engineRunner(
					inputTensor,
					[1, 3, CEPHA29_INPUT_SIZE, CEPHA29_INPUT_SIZE],
				);
				const decoded = decodeCepha29Heatmaps(heatmaps, width, height, { facing });
				chosenLandmarks = decoded.landmarks;
				chosenConfidences = decoded.confidences;
			}

			const reconciled = reconcileCephLandmarksWithOraxisFallback(
				chosenLandmarks,
				chosenConfidences,
				fallbackLandmarks,
				{
					frameWidth: width,
					frameHeight: height,
					...options.reconcileOptions,
				},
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
				facingUsed,
				autoFlipTriggered,
				passCount,
				...(reconciled.goVerticalScaleKy !== undefined
					? { goVerticalScaleKy: reconciled.goVerticalScaleKy }
					: {}),
			};
		}

		if (!wantsManualTemplate && _imageUrl.trim().length > 0 && typeof fetch === "function") {
			try {
				const imageBase64 = await resolveImageUrlToDataUrl(_imageUrl, options?.signal);
				const serverRes = await runServerCepha29Inference({
					imageBase64,
					facing: options?.facing ?? (options?.autoFlip === false ? "right" : "auto"),
					mode: options?.mode ?? "hybrid",
					preprocess: options?.preprocess,
					signal: options?.signal,
				});
				const isFullFallback = serverRes.fallbackUsed === "full_oraxis_low_conf";
				return {
					landmarks: extractDetectedLandmarkMap(serverRes.landmarks),
					allLandmarks29: serverRes.allLandmarks29 as Partial<Cepha29AllLandmarksMap>,
					latencyMs: serverRes.latencyMs,
					isCalibratedFallback: isFullFallback,
					backend: isFullFallback ? "template_norm" : "hybrid_cepha29_oraxis",
					fallbackUsed: serverRes.fallbackUsed,
					doubtfulKeys: serverRes.doubtfulKeys.filter(isLandmarkKeyString),
					replacedKeys: serverRes.replacedKeys.filter(isLandmarkKeyString),
					meanConf16: serverRes.meanConf16,
					meanConfSoft: serverRes.meanConfSoft,
					confidentHardCount: serverRes.confidentHardCount,
					confidentSoftCount: serverRes.confidentSoftCount,
					warningsRu: serverRes.warningsRu,
					meta: extractDetectedMetaMap(serverRes.meta),
					engineUnavailable: false,
					facingUsed: serverRes.facingUsed,
					autoFlipTriggered: serverRes.autoFlipTriggered,
					passCount: serverRes.passCount,
					...(serverRes.goVerticalScaleKy !== undefined
						? { goVerticalScaleKy: serverRes.goVerticalScaleKy }
						: {}),
				};
			} catch (err: unknown) {
				if (err instanceof Cepha29ServerUnavailableError) {
					clientLogger.warn("[cephAiInferenceService] Server model unavailable, using template fallback", err, {
						module: "cephAiInferenceService",
					});
					return {
						landmarks: { ...fallbackLandmarks },
						latencyMs: 0,
						isCalibratedFallback: true,
						backend: "template_norm",
						fallbackUsed: "none",
						doubtfulKeys: [],
						replacedKeys: [],
						warningsRu: [
							"Автоматическая разметка недоступна, применён шаблон — проверьте точки вручную.",
						],
						engineUnavailable: true,
					};
				}
				throw err;
			}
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
				: ["Автоматическая разметка недоступна, применён шаблон — проверьте точки вручную."],
			engineUnavailable: !wantsManualTemplate,
		};
	},
};

/** Обратная совместимость для существующих вызовов */
export const cephAiInferenceService = cephTemplateService;
export default cephAiInferenceService;
