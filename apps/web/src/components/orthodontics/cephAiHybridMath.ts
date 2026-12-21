/**
 * @dental/web/components/orthodontics/cephAiHybridMath.ts
 *
 * Чистая математика гибридной разметки ТРГ (`Cepha29` 768x768 -> 29x192x192 + страховка шаблоном).
 * Без внешних зависимостей, без `any`, без `!`, без тихих `catch`.
 *
 * Подтверждённые инварианты из слепого бенчмарка `landmarks-cepha29.int8.onnx`:
 * 1. Левосторонний ТРГ (`facing === "left"`): без горизонтального отражения нейросеть
 *    ошибается на ~399 px; при схеме `flipRgbaHorizontal -> infer -> unflipLandmarksHorizontal`
 *    round-trip точность составляет 0 px (в т.ч. для нечётной ширины кадра).
 * 2. Малый обзор (без свода черепа): при `meanConf16 < 0.45` предсказания нейросети ненадёжны —
 *    выполняется полный откат на шаблон (`fallbackUsed: "full_oraxis_low_conf"`).
 * 3. Полный снимок (`meanConf16 >= 0.45`): каждая отдельная точка (в т.ч. `Go`) с
 *    `confidence < 0.35` или отсутствующая заменяется ориентиром из шаблона и помечается
 *    `doubt: true`, `source: "oraxis_template_fallback"`.
 */

import type { LandmarkKey, LandmarkMap, Point2D } from "./cephalometric";

export const CEPHA29_INPUT_SIZE = 768;
export const CEPHA29_HEATMAP_SIZE = 192;
export const CEPHA29_NUM_CHANNELS = 29;
export const CEPHA29_STRIDE = 4;

export const CEPHA29_IMAGENET_MEAN: readonly [number, number, number] = [0.485, 0.456, 0.406];
export const CEPHA29_IMAGENET_STD: readonly [number, number, number] = [0.229, 0.224, 0.225];

export const CEPHA29_CLINICAL_LANDMARK_CHANNELS: Readonly<Partial<Record<LandmarkKey, number>>> = {
	A: 0,
	ANS: 1,
	Ar: 2,
	B: 3,
	Gn: 5,
	Go: 6,
	L1a: 7,
	L1t: 8,
	Li: 11,
	Ls: 12,
	Me: 13,
	N: 14,
	Or: 16,
	PNS: 17,
	Po: 19,
	Pog: 20,
	S: 23,
	U1a: 25,
	U1t: 26,
};

/** 16 основных скелетных и резцовых ориентиров, по которым оценивается уверенность разметки. */
export const CEPHA29_CORE_16_KEYS: readonly LandmarkKey[] = [
	"S",
	"N",
	"Or",
	"Po",
	"ANS",
	"PNS",
	"A",
	"B",
	"Pog",
	"Gn",
	"Me",
	"Go",
	"U1t",
	"U1a",
	"L1t",
	"L1a",
];

export const DEFAULT_MEAN_CONF16_THRESHOLD = 0.45;
export const DEFAULT_POINT_CONF_THRESHOLD = 0.35;

export type CephFacingDirection = "right" | "left";

export type CephHybridLandmarkSource = "cepha29" | "oraxis_template_fallback";

export type CephHybridFallbackMode =
	| "none"
	| "partial_oraxis_point_fallback"
	| "full_oraxis_low_conf";

export type CephLandmarkConfidences = Partial<Record<LandmarkKey, number>>;

export interface CephHybridPointMeta {
	readonly key: LandmarkKey;
	readonly point: Point2D;
	readonly source: CephHybridLandmarkSource;
	readonly confidence: number | null;
	readonly doubt: boolean;
	readonly reasonRu?: string | undefined;
}

export interface ReconcileCephOptions {
	readonly meanConfThreshold?: number | undefined;
	readonly pointConfThreshold?: number | undefined;
	readonly coreKeys?: readonly LandmarkKey[] | undefined;
}

export interface ReconciledCephLandmarksResult {
	readonly landmarks: LandmarkMap;
	readonly meta: Readonly<Partial<Record<LandmarkKey, CephHybridPointMeta>>>;
	readonly fallbackUsed: CephHybridFallbackMode;
	readonly replacedKeys: readonly LandmarkKey[];
	readonly doubtfulKeys: readonly LandmarkKey[];
	readonly meanConf16: number;
	readonly warningsRu: readonly string[];
}

export interface HorizontalFlipRgbaResult {
	readonly width: number;
	readonly height: number;
	readonly data: Uint8ClampedArray;
}

function isFinitePoint(pt: Point2D | undefined): pt is Point2D {
	return Boolean(pt && Number.isFinite(pt.x) && Number.isFinite(pt.y));
}

function isValidConfidence(val: number | undefined): val is number {
	return typeof val === "number" && Number.isFinite(val);
}

/**
 * Отражает буфер RGBA по горизонтали (`x -> width - 1 - x`) для корректной
 * подачи левосторонних ТРГ в модель, обученную на правостороннем профиле.
 */
export function flipRgbaHorizontal(
	rgba: Uint8ClampedArray | Uint8Array,
	width: number,
	height: number,
): HorizontalFlipRgbaResult {
	if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
		throw new RangeError(`Некорректный размер изображения для отражения: ${width}x${height}`);
	}
	const expectedLength = width * height * 4;
	if (rgba.length < expectedLength) {
		throw new RangeError(
			`Длина буфера RGBA (${rgba.length}) меньше ожидаемой (${expectedLength}) для ${width}x${height}`,
		);
	}

	const out = new Uint8ClampedArray(expectedLength);
	for (let y = 0; y < height; y++) {
		const rowOffset = y * width * 4;
		for (let x = 0; x < width; x++) {
			const src = rowOffset + x * 4;
			const dst = rowOffset + (width - 1 - x) * 4;
			out[dst] = rgba[src] ?? 0;
			out[dst + 1] = rgba[src + 1] ?? 0;
			out[dst + 2] = rgba[src + 2] ?? 0;
			out[dst + 3] = rgba[src + 3] ?? 255;
		}
	}
	return { width, height, data: out };
}

/**
 * Зеркалирует горизонтальную координату ориентира обратно в исходный кадр.
 * По умолчанию используется инволюция `width - x` (round-trip ошибка 0 px).
 */
export function mirrorHorizontalCoord(
	x: number,
	width: number,
	mode: "continuous" | "pixel_index" = "continuous",
): number {
	if (!Number.isFinite(x) || !Number.isFinite(width) || width <= 0) {
		return x;
	}
	if (mode === "pixel_index") {
		return width - 1 - x;
	}
	return width - x;
}

/**
 * Возвращает новый словарь координат с горизонтальным отражением (`x' = W - x`
 * в непрерывной системе или `x' = W - 1 - x` в индексной пиксельной системе).
 */
export function unflipLandmarksHorizontal(
	landmarks: LandmarkMap,
	width: number,
	mode: "continuous" | "pixel_index" = "continuous",
): LandmarkMap {
	if (!Number.isFinite(width) || width <= 0) {
		throw new RangeError(`Некорректная ширина кадра для обратного отражения: ${width}`);
	}
	const out: LandmarkMap = {};
	for (const [rawKey, pt] of Object.entries(landmarks)) {
		const key = rawKey as LandmarkKey;
		if (!isFinitePoint(pt)) continue;
		out[key] = {
			x: mirrorHorizontalCoord(pt.x, width, mode),
			y: pt.y,
		};
	}
	return out;
}

/**
 * Подготавливает входной тензор NCHW `[1, 3, 768, 768]` float32 с ImageNet-нормализацией
 * (bilinear resize из исходного RGBA-буфера, при `facing === "left"` — с отражением кадра).
 */
export function preprocessRgbaForCepha29(
	rgba: Uint8ClampedArray | Uint8Array,
	srcWidth: number,
	srcHeight: number,
	facing: CephFacingDirection = "right",
	targetSize: number = CEPHA29_INPUT_SIZE,
): Float32Array {
	if (!Number.isInteger(srcWidth) || !Number.isInteger(srcHeight) || srcWidth <= 0 || srcHeight <= 0) {
		throw new RangeError(`Некорректный размер исходного снимка: ${srcWidth}x${srcHeight}`);
	}
	const expectedLength = srcWidth * srcHeight * 4;
	if (rgba.length < expectedLength) {
		throw new RangeError(`Буфер RGBA короче ожидаемого: ${rgba.length} < ${expectedLength}`);
	}

	const working = facing === "left" ? flipRgbaHorizontal(rgba, srcWidth, srcHeight).data : rgba;
	const planeSize = targetSize * targetSize;
	const tensor = new Float32Array(3 * planeSize);
	const scaleX = srcWidth / targetSize;
	const scaleY = srcHeight / targetSize;
	const [meanR, meanG, meanB] = CEPHA29_IMAGENET_MEAN;
	const [stdR, stdG, stdB] = CEPHA29_IMAGENET_STD;
	const inv255 = 1 / 255;

	for (let ty = 0; ty < targetSize; ty++) {
		const sy = Math.min(srcHeight - 1, Math.max(0, (ty + 0.5) * scaleY - 0.5));
		const y0 = Math.floor(sy);
		const y1 = Math.min(srcHeight - 1, y0 + 1);
		const wy = sy - y0;
		const wy0 = 1 - wy;

		for (let tx = 0; tx < targetSize; tx++) {
			const sx = Math.min(srcWidth - 1, Math.max(0, (tx + 0.5) * scaleX - 0.5));
			const x0 = Math.floor(sx);
			const x1 = Math.min(srcWidth - 1, x0 + 1);
			const wx = sx - x0;
			const wx0 = 1 - wx;

			const i00 = (y0 * srcWidth + x0) * 4;
			const i01 = (y0 * srcWidth + x1) * 4;
			const i10 = (y1 * srcWidth + x0) * 4;
			const i11 = (y1 * srcWidth + x1) * 4;

			const w00 = wy0 * wx0;
			const w01 = wy0 * wx;
			const w10 = wy * wx0;
			const w11 = wy * wx;

			const r =
				((working[i00] ?? 0) * w00 +
					(working[i01] ?? 0) * w01 +
					(working[i10] ?? 0) * w10 +
					(working[i11] ?? 0) * w11) *
				inv255;
			const g =
				((working[i00 + 1] ?? 0) * w00 +
					(working[i01 + 1] ?? 0) * w01 +
					(working[i10 + 1] ?? 0) * w10 +
					(working[i11 + 1] ?? 0) * w11) *
				inv255;
			const b =
				((working[i00 + 2] ?? 0) * w00 +
					(working[i01 + 2] ?? 0) * w01 +
					(working[i10 + 2] ?? 0) * w10 +
					(working[i11 + 2] ?? 0) * w11) *
				inv255;

			const pixelIdx = ty * targetSize + tx;
			tensor[pixelIdx] = (r - meanR) / stdR;
			tensor[planeSize + pixelIdx] = (g - meanG) / stdG;
			tensor[2 * planeSize + pixelIdx] = (b - meanB) / stdB;
		}
	}

	return tensor;
}

/**
 * Декодирует выходной тензор тепловых карт `29 x 192 x 192` в координаты исходного снимка
 * методом argmax + взвешенный центроид 3x3 (subpixel refinement).
 */
export function decodeCepha29Heatmaps(
	heatmaps: Float32Array,
	srcWidth: number,
	srcHeight: number,
	options?: {
		readonly facing?: CephFacingDirection | undefined;
		readonly heatmapSize?: number | undefined;
		readonly numChannels?: number | undefined;
		readonly mirrorMode?: "continuous" | "pixel_index" | undefined;
	},
): {
	readonly landmarks: LandmarkMap;
	readonly confidences: CephLandmarkConfidences;
} {
	const hmSize = options?.heatmapSize ?? CEPHA29_HEATMAP_SIZE;
	const numChannels = options?.numChannels ?? CEPHA29_NUM_CHANNELS;
	const channelArea = hmSize * hmSize;
	if (heatmaps.length < numChannels * channelArea) {
		throw new RangeError(
			`Длина тепловых карт (${heatmaps.length}) меньше ожидаемой (${numChannels * channelArea})`,
		);
	}

	const sx = srcWidth / hmSize;
	const sy = srcHeight / hmSize;
	const rawLandmarks: LandmarkMap = {};
	const confidences: CephLandmarkConfidences = {};

	for (const [rawKey, ch] of Object.entries(CEPHA29_CLINICAL_LANDMARK_CHANNELS)) {
		const key = rawKey as LandmarkKey;
		if (ch === undefined || ch < 0 || ch >= numChannels) continue;
		const offset = ch * channelArea;

		let peakVal = Number.NEGATIVE_INFINITY;
		let peakX = 0;
		let peakY = 0;
		for (let y = 0; y < hmSize; y++) {
			const rowStart = offset + y * hmSize;
			for (let x = 0; x < hmSize; x++) {
				const val = heatmaps[rowStart + x] ?? Number.NEGATIVE_INFINITY;
				if (val > peakVal) {
					peakVal = val;
					peakX = x;
					peakY = y;
				}
			}
		}

		// 3x3 weighted centroid refinement around the peak (only positive weights).
		let weightSum = 0;
		let weightedX = 0;
		let weightedY = 0;
		const yMin = Math.max(0, peakY - 1);
		const yMax = Math.min(hmSize - 1, peakY + 1);
		const xMin = Math.max(0, peakX - 1);
		const xMax = Math.min(hmSize - 1, peakX + 1);
		for (let y = yMin; y <= yMax; y++) {
			const rowStart = offset + y * hmSize;
			for (let x = xMin; x <= xMax; x++) {
				const val = heatmaps[rowStart + x] ?? 0;
				const w = val > 0 ? val : 0;
				weightSum += w;
				weightedX += x * w;
				weightedY += y * w;
			}
		}

		const refinedHmX = weightSum > 0 ? weightedX / weightSum : peakX;
		const refinedHmY = weightSum > 0 ? weightedY / weightSum : peakY;
		rawLandmarks[key] = {
			x: (refinedHmX + 0.5) * sx,
			y: (refinedHmY + 0.5) * sy,
		};
		confidences[key] = Number.isFinite(peakVal) ? peakVal : 0;
	}

	const finalLandmarks =
		options?.facing === "left"
			? unflipLandmarksHorizontal(rawLandmarks, srcWidth, options.mirrorMode ?? "continuous")
			: rawLandmarks;

	return { landmarks: finalLandmarks, confidences };
}

/**
 * Вычисляет среднюю уверенность по 16 ключевым скелетным/резцовым точкам.
 * Отсутствующие или некорректные значения учитываются как 0, чтобы битый кадр
 * не мог искусственно завысить среднее.
 */
export function computeMeanConfidence16(
	nnConfidences: CephLandmarkConfidences,
	coreKeys: readonly LandmarkKey[] = CEPHA29_CORE_16_KEYS,
): number {
	if (coreKeys.length === 0) return 0;
	let sum = 0;
	for (const key of coreKeys) {
		const c = nnConfidences[key];
		if (isValidConfidence(c)) {
			sum += c;
		}
	}
	return sum / coreKeys.length;
}

/**
 * Страховка автоматической разметки ТРГ шаблоном по основанию черепа `S -> N`:
 * - Если `meanConf16 < 0.45` (например, малый обзор КЛКТ без свода черепа или неконтрастный снимок):
 *   полностью отклоняет точки автоматического анализа и возвращает шаблон (`full_oraxis_low_conf`).
 * - Если `meanConf16 >= 0.45`: для каждой отсутствующей или ненадёжной точки (`conf < 0.35`,
 *   в т.ч. `Go`) подставляет координату из шаблона с пометкой `doubt: true` и
 *   `source: "oraxis_template_fallback"`.
 */
export function reconcileCephLandmarksWithOraxisFallback(
	nnLandmarks: LandmarkMap,
	nnConfidences: CephLandmarkConfidences,
	oraxisFallbackLandmarks: LandmarkMap,
	options?: ReconcileCephOptions,
): ReconciledCephLandmarksResult {
	const coreKeys = options?.coreKeys ?? CEPHA29_CORE_16_KEYS;
	const meanConfThreshold =
		options?.meanConfThreshold !== undefined && Number.isFinite(options.meanConfThreshold)
			? options.meanConfThreshold
			: DEFAULT_MEAN_CONF16_THRESHOLD;
	const pointConfThreshold =
		options?.pointConfThreshold !== undefined && Number.isFinite(options.pointConfThreshold)
			? options.pointConfThreshold
			: DEFAULT_POINT_CONF_THRESHOLD;

	const meanConf16 = computeMeanConfidence16(nnConfidences, coreKeys);
	const merged: LandmarkMap = {};
	const meta: Partial<Record<LandmarkKey, CephHybridPointMeta>> = {};
	const replacedKeys: LandmarkKey[] = [];
	const doubtfulKeys: LandmarkKey[] = [];
	const warningsRu: string[] = [];

	const orderedKeys: LandmarkKey[] = [];
	const seen = new Set<LandmarkKey>();
	const pushUnique = (key: LandmarkKey) => {
		if (!seen.has(key)) {
			seen.add(key);
			orderedKeys.push(key);
		}
	};
	for (const key of coreKeys) pushUnique(key);
	for (const rawKey of Object.keys(nnLandmarks)) pushUnique(rawKey as LandmarkKey);
	for (const rawKey of Object.keys(oraxisFallbackLandmarks)) pushUnique(rawKey as LandmarkKey);

	// Полный откат: низкая средняя уверенность (малый FOV без черепа / шумный снимок).
	if (meanConf16 < meanConfThreshold) {
		for (const key of orderedKeys) {
			const fallbackPt = oraxisFallbackLandmarks[key];
			if (!isFinitePoint(fallbackPt)) continue;
			const rawConf = nnConfidences[key];
			const point: Point2D = { x: fallbackPt.x, y: fallbackPt.y };
			merged[key] = point;
			replacedKeys.push(key);
			doubtfulKeys.push(key);
			meta[key] = {
				key,
				point,
				source: "oraxis_template_fallback",
				confidence: isValidConfidence(rawConf) ? rawConf : null,
				doubt: true,
				reasonRu: "Недостаточное качество снимка для автоматического поиска — использован шаблон, проверьте точку вручную.",
			};
		}

		warningsRu.push(
			"Снимок не подходит для надёжного автоматического анализа (малая область обзора или низкий контраст). Подставлен анатомический шаблон — проверьте все ориентиры вручную.",
		);

		return {
			landmarks: merged,
			meta,
			fallbackUsed: "full_oraxis_low_conf",
			replacedKeys,
			doubtfulKeys,
			meanConf16,
			warningsRu,
		};
	}

	// Частичная страховка: сохраняем уверенные точки, слабые (в т.ч. Go) или пропущенные заменяем шаблоном.
	for (const key of orderedKeys) {
		const nnPt = nnLandmarks[key];
		const fallbackPt = oraxisFallbackLandmarks[key];
		const rawConf = nnConfidences[key];
		const hasValidNn = isFinitePoint(nnPt);
		const isConfident = hasValidNn && isValidConfidence(rawConf) && rawConf >= pointConfThreshold;

		if (isConfident) {
			const point: Point2D = { x: nnPt.x, y: nnPt.y };
			merged[key] = point;
			meta[key] = {
				key,
				point,
				source: "cepha29",
				confidence: rawConf,
				doubt: false,
			};
			continue;
		}

		if (isFinitePoint(fallbackPt)) {
			const point: Point2D = { x: fallbackPt.x, y: fallbackPt.y };
			const reasonRu = !hasValidNn
				? `Ориентир ${key} не найден при анализе снимка — подставлен по шаблону, проверьте вручную.`
				: `Низкая уверенность для ориентира ${key} — подставлен по шаблону, проверьте вручную.`;
			merged[key] = point;
			replacedKeys.push(key);
			doubtfulKeys.push(key);
			meta[key] = {
				key,
				point,
				source: "oraxis_template_fallback",
				confidence: isValidConfidence(rawConf) ? rawConf : null,
				doubt: true,
				reasonRu,
			};
			continue;
		}

		if (hasValidNn) {
			const point: Point2D = { x: nnPt.x, y: nnPt.y };
			merged[key] = point;
			doubtfulKeys.push(key);
			meta[key] = {
				key,
				point,
				source: "cepha29",
				confidence: isValidConfidence(rawConf) ? rawConf : null,
				doubt: true,
				reasonRu: `Низкая уверенность для ориентира ${key} — проверьте положение вручную.`,
			};
		}
	}

	const fallbackUsed: CephHybridFallbackMode =
		replacedKeys.length > 0 ? "partial_oraxis_point_fallback" : "none";

	if (replacedKeys.length > 0) {
		warningsRu.push(
			`Для ориентиров с низкой уверенностью (${replacedKeys.join(", ")}) подставлены значения из анатомического шаблона — проверьте их положение на снимке.`,
		);
	}

	return {
		landmarks: merged,
		meta,
		fallbackUsed,
		replacedKeys,
		doubtfulKeys,
		meanConf16,
		warningsRu,
	};
}
