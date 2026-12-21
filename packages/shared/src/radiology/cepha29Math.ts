/**
 * @dental/shared/radiology/cepha29Math.ts
 *
 * Канонический SSOT чистой математики и контрактов CephaloHRNet-W32-Cepha29 (29 каналов:
 * 23 костных/зубных + 6 мягкотканных: `N_soft, Pn, Sn, Ls, Li, Pog_soft`).
 * Без внешних рантайм-зависимостей кроме `zod`, без `any`, без `!`, без тихих `catch`.
 *
 * Дополнительно включает 17 пропорций скелетно-зубного шаблона Oraxis в базисе `S -> N`:
 * SPDX-License-Identifier: MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk (Oraxis).
 * Source: Oraxis CT 0.4.9 core/data/ceph_template.npz
 * Full license: research/oraxis_ct_reference/ORAXIS_MIT_LICENSE.txt
 * (SHA-256: af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5).
 */

import { z } from "zod";

export const CEPHA29_INPUT_SIZE = 768;
export const CEPHA29_HEATMAP_SIZE = 192;
export const CEPHA29_NUM_CHANNELS = 29;
export const CEPHA29_STRIDE = 4;

export const CEPHA29_IMAGENET_MEAN: readonly [number, number, number] = [0.485, 0.456, 0.406];
export const CEPHA29_IMAGENET_STD: readonly [number, number, number] = [0.229, 0.224, 0.225];

export const CEPHA29_MAX_BASE64_CHARS = 16 * 1024 * 1024;
export const CEPHA29_MAX_IMAGE_BYTES = 12 * 1024 * 1024;

export const CEPHA29_CHANNEL_NAMES = [
	"A",
	"ANS",
	"Ar",
	"B",
	"Co",
	"Gn",
	"Go",
	"L1a",
	"L1t",
	"LMT",
	"LPM",
	"Li",
	"Ls",
	"Me",
	"N",
	"N_soft",
	"Or",
	"PNS",
	"Pn",
	"Po",
	"Pog",
	"Pog_soft",
	"R",
	"S",
	"Sn",
	"U1a",
	"U1t",
	"UMT",
	"UPM",
] as const;

export type Cepha29ChannelName = (typeof CEPHA29_CHANNEL_NAMES)[number];

export const CEPHA29_SOFT_TISSUE_KEYS: readonly Cepha29ChannelName[] = [
	"N_soft",
	"Pn",
	"Sn",
	"Ls",
	"Li",
	"Pog_soft",
];

const SOFT_TISSUE_KEY_SET: ReadonlySet<string> = new Set<string>(CEPHA29_SOFT_TISSUE_KEYS);

export const CEPHA29_HARD_DENTAL_KEYS: readonly Cepha29ChannelName[] = CEPHA29_CHANNEL_NAMES.filter(
	(name) => !SOFT_TISSUE_KEY_SET.has(name),
);

export function isCepha29SoftTissueChannel(name: Cepha29ChannelName): boolean {
	return SOFT_TISSUE_KEY_SET.has(name);
}

export const CEPHA29_CHANNEL_MAPPING: Readonly<Record<Cepha29ChannelName, number>> = {
	A: 0,
	ANS: 1,
	Ar: 2,
	B: 3,
	Co: 4,
	Gn: 5,
	Go: 6,
	L1a: 7,
	L1t: 8,
	LMT: 9,
	LPM: 10,
	Li: 11,
	Ls: 12,
	Me: 13,
	N: 14,
	N_soft: 15,
	Or: 16,
	PNS: 17,
	Pn: 18,
	Po: 19,
	Pog: 20,
	Pog_soft: 21,
	R: 22,
	S: 23,
	Sn: 24,
	U1a: 25,
	U1t: 26,
	UMT: 27,
	UPM: 28,
};

/**
 * Ключи клинической схемы DENTE CRM (`LandmarkKey`), которые заполняются моделью Cepha29.
 * `Pn` -> `Prn`, `Pog_soft` -> `Pog_prime`.
 */
export const CEPHA29_CLINICAL_LANDMARK_CHANNELS = {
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
	Prn: 18,
	Po: 19,
	Pog: 20,
	Pog_prime: 21,
	S: 23,
	U1a: 25,
	U1t: 26,
} as const;

export type Cepha29ClinicalKey = keyof typeof CEPHA29_CLINICAL_LANDMARK_CHANNELS;

/** 16 основных скелетных и резцовых ориентиров, по которым оценивается уверенность разметки. */
export const CEPHA29_CORE_16_KEYS = [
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
] as const;

export type Cepha29Core16Key = (typeof CEPHA29_CORE_16_KEYS)[number];

/**
 * Надёжный порог `meanConf16` для переключения на шаблон: на CBCT DRR (`320x166`)
 * при `meanConf16 = 0.46..0.48` часть костных ориентиров расходится (ANB -7°..+51°).
 * Поднятие порога до `0.55` защищает врача от сломанного гибридного черепа на малом/низкоконтрастном DRR.
 */
export const DEFAULT_MEAN_CONF16_THRESHOLD = 0.55;
export const DEFAULT_POINT_CONF_THRESHOLD = 0.35;
export const DEFAULT_AUTO_FLIP_CONF16_THRESHOLD = 0.55;
export const DEFAULT_GO_VERTICAL_SCALE_MIN = 0.75;
export const DEFAULT_GO_VERTICAL_SCALE_MAX = 1.35;

export interface Cepha29Point2D {
	x: number;
	y: number;
}

export type Cepha29LandmarkMap = Partial<Record<string, Cepha29Point2D>>;
export type Cepha29ConfidenceMap = Partial<Record<string, number>>;

export type CephFacingDirection = "right" | "left";
export type CephFacingRequest = "auto" | "right" | "left";
export type CephDetectionMode = "cepha29" | "hybrid";
export type CephPreprocessMode = "letterbox" | "stretch";

export interface LetterboxTransform {
	readonly targetSize: number;
	readonly srcWidth: number;
	readonly srcHeight: number;
	readonly scale: number;
	readonly resizedWidth: number;
	readonly resizedHeight: number;
	readonly padX: number;
	readonly padY: number;
}

export interface Cepha29ChannelLandmark extends Cepha29Point2D {
	readonly confidence: number;
	readonly group: "hard_dental" | "soft_tissue";
}

export type Cepha29AllLandmarksMap = Record<Cepha29ChannelName, Cepha29ChannelLandmark>;

export interface Cepha29PassResult<TMap extends Cepha29LandmarkMap = Cepha29LandmarkMap> {
	readonly facing: CephFacingDirection;
	readonly landmarks: TMap;
	readonly confidences: Cepha29ConfidenceMap;
	readonly meanConf16: number;
	readonly wasFlipped: boolean;
}

export interface Cepha29AutoFlipRunOptions {
	readonly initialFacing?: CephFacingDirection | undefined;
	readonly autoFlipThreshold?: number | undefined;
	readonly targetSize?: number | undefined;
	readonly heatmapSize?: number | undefined;
	readonly numChannels?: number | undefined;
	readonly mirrorMode?: "continuous" | "pixel_index" | undefined;
}

export interface Cepha29AutoFlipRunResult<TMap extends Cepha29LandmarkMap = Cepha29LandmarkMap>
	extends Cepha29PassResult<TMap> {
	readonly passCount: 1 | 2;
	readonly autoFlipTriggered: boolean;
	readonly primaryMeanConf16: number;
	readonly flippedMeanConf16: number | null;
}

export type CephHybridLandmarkSource = "cepha29" | "oraxis_template_fallback";

export type CephHybridFallbackMode =
	| "none"
	| "partial_oraxis_point_fallback"
	| "full_oraxis_low_conf";

export interface CephHybridPointMeta<TKey extends string = string> {
	readonly key: TKey;
	readonly point: Cepha29Point2D;
	readonly source: CephHybridLandmarkSource;
	readonly confidence: number | null;
	readonly doubt: boolean;
	readonly reasonRu?: string | undefined;
}

export interface ReconcileCephOptions<TKey extends string = string> {
	readonly meanConfThreshold?: number | undefined;
	readonly pointConfThreshold?: number | undefined;
	readonly coreKeys?: readonly TKey[] | undefined;
	readonly frameWidth?: number | undefined;
	readonly frameHeight?: number | undefined;
}

export interface ReconciledCephLandmarksResult<TKey extends string = string> {
	readonly landmarks: Partial<Record<TKey, Cepha29Point2D>>;
	readonly meta: Readonly<Partial<Record<TKey, CephHybridPointMeta<TKey>>>>;
	readonly fallbackUsed: CephHybridFallbackMode;
	readonly replacedKeys: readonly TKey[];
	readonly doubtfulKeys: readonly TKey[];
	readonly meanConf16: number;
	readonly warningsRu: readonly string[];
	readonly goVerticalScaleKy?: number | undefined;
}

export interface HorizontalFlipRgbaResult {
	readonly width: number;
	readonly height: number;
	readonly data: Uint8ClampedArray;
}

function isFinitePoint(pt: Cepha29Point2D | undefined): pt is Cepha29Point2D {
	return Boolean(pt && Number.isFinite(pt.x) && Number.isFinite(pt.y));
}

function isValidConfidence(val: number | undefined): val is number {
	return typeof val === "number" && Number.isFinite(val);
}

/**
 * Вычисляет параметры aspect-preserving letterbox (`fit: "contain"`) для входа 768x768.
 */
export function computeLetterboxTransform(
	srcWidth: number,
	srcHeight: number,
	targetSize: number = CEPHA29_INPUT_SIZE,
): LetterboxTransform {
	if (!Number.isFinite(srcWidth) || !Number.isFinite(srcHeight) || srcWidth <= 0 || srcHeight <= 0) {
		throw new RangeError(`Некорректный размер снимка для letterbox: ${srcWidth}x${srcHeight}`);
	}
	const scale = Math.min(targetSize / srcWidth, targetSize / srcHeight);
	const resizedWidth = Math.max(1, Math.round(srcWidth * scale));
	const resizedHeight = Math.max(1, Math.round(srcHeight * scale));
	const padX = Math.floor((targetSize - resizedWidth) / 2);
	const padY = Math.floor((targetSize - resizedHeight) / 2);
	return { targetSize, srcWidth, srcHeight, scale, resizedWidth, resizedHeight, padX, padY };
}

/**
 * Конвертирует плоский RGB-буфер `[H * W * 3]` (uint8) в NCHW тензор `[1, 3, size, size]`
 * float32 с ImageNet-нормализацией.
 */
export function rgbBufferToCepha29NchwTensor(
	rgb: Uint8Array | Uint8ClampedArray,
	size: number = CEPHA29_INPUT_SIZE,
): Float32Array {
	const planeSize = size * size;
	const expectedLength = planeSize * 3;
	if (rgb.length < expectedLength) {
		throw new RangeError(`Буфер RGB короче ожидаемого: ${rgb.length} < ${expectedLength}`);
	}
	const tensor = new Float32Array(expectedLength);
	const [meanR, meanG, meanB] = CEPHA29_IMAGENET_MEAN;
	const [stdR, stdG, stdB] = CEPHA29_IMAGENET_STD;
	const inv255 = 1 / 255;

	for (let i = 0; i < planeSize; i++) {
		const base = i * 3;
		const r = (rgb[base] ?? 0) * inv255;
		const g = (rgb[base + 1] ?? 0) * inv255;
		const b = (rgb[base + 2] ?? 0) * inv255;
		tensor[i] = (r - meanR) / stdR;
		tensor[planeSize + i] = (g - meanG) / stdG;
		tensor[2 * planeSize + i] = (b - meanB) / stdB;
	}
	return tensor;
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
export function unflipLandmarksHorizontal<TMap extends Cepha29LandmarkMap>(
	landmarks: TMap,
	width: number,
	mode: "continuous" | "pixel_index" = "continuous",
): TMap {
	if (!Number.isFinite(width) || width <= 0) {
		throw new RangeError(`Некорректная ширина кадра для обратного отражения: ${width}`);
	}
	const out: Record<string, Cepha29Point2D> = {};
	for (const [key, pt] of Object.entries(landmarks)) {
		if (!isFinitePoint(pt)) continue;
		out[key] = {
			x: mirrorHorizontalCoord(pt.x, width, mode),
			y: pt.y,
		};
	}
	return out as TMap;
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

export interface DecodeCepha29Options {
	readonly facing?: CephFacingDirection | undefined;
	readonly heatmapSize?: number | undefined;
	readonly numChannels?: number | undefined;
	readonly mirrorMode?: "continuous" | "pixel_index" | undefined;
	readonly letterbox?: LetterboxTransform | undefined;
	readonly pixelCenterOffset?: number | undefined;
}

function decodeSingleChannelPeak(
	heatmaps: Float32Array,
	channelIndex: number,
	hmSize: number,
	channelArea: number,
): { readonly rx: number; readonly ry: number; readonly confidence: number } {
	const offset = channelIndex * channelArea;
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

	return {
		rx: weightSum > 0 ? weightedX / weightSum : peakX,
		ry: weightSum > 0 ? weightedY / weightSum : peakY,
		confidence: Number.isFinite(peakVal) ? peakVal : 0,
	};
}

function mapNormalizedHeatmapCoordToSource(
	u: number,
	v: number,
	srcWidth: number,
	srcHeight: number,
	letterbox: LetterboxTransform | undefined,
): Cepha29Point2D {
	if (!letterbox) {
		return { x: u * srcWidth, y: v * srcHeight };
	}
	return {
		x: (u * letterbox.targetSize - letterbox.padX) / letterbox.scale,
		y: (v * letterbox.targetSize - letterbox.padY) / letterbox.scale,
	};
}

/**
 * Декодирует ВСЕ 29 каналов тепловых карт `29 x 192 x 192` в координаты исходного снимка
 * (с поддержкой точного unletterbox и обратного отражения для `facing === "left"`).
 */
export function decodeCepha29AllChannels(
	heatmaps: Float32Array,
	srcWidth: number,
	srcHeight: number,
	options?: DecodeCepha29Options,
): {
	readonly channels: Cepha29AllLandmarksMap;
	readonly meanConf16: number;
	readonly meanConfSoft: number;
	readonly confidentHardCount: number;
	readonly confidentSoftCount: number;
} {
	const hmSize = options?.heatmapSize ?? CEPHA29_HEATMAP_SIZE;
	const numChannels = options?.numChannels ?? CEPHA29_NUM_CHANNELS;
	const channelArea = hmSize * hmSize;
	if (heatmaps.length < numChannels * channelArea) {
		throw new RangeError(
			`Длина тепловых карт (${heatmaps.length}) меньше ожидаемой (${numChannels * channelArea})`,
		);
	}
	const centerOffset = options?.pixelCenterOffset ?? 0.5;
	const mirrorMode = options?.mirrorMode ?? "continuous";
	const flip = options?.facing === "left";

	const rawChannels: Partial<Cepha29AllLandmarksMap> = {};
	const clinicalConfs: Cepha29ConfidenceMap = {};
	let confidentHardCount = 0;
	let confidentSoftCount = 0;

	for (const name of CEPHA29_CHANNEL_NAMES) {
		const ch = CEPHA29_CHANNEL_MAPPING[name];
		if (ch >= numChannels) continue;
		const peak = decodeSingleChannelPeak(heatmaps, ch, hmSize, channelArea);
		const mapped = mapNormalizedHeatmapCoordToSource(
			(peak.rx + centerOffset) / hmSize,
			(peak.ry + centerOffset) / hmSize,
			srcWidth,
			srcHeight,
			options?.letterbox,
		);
		const x = flip ? mirrorHorizontalCoord(mapped.x, srcWidth, mirrorMode) : mapped.x;
		const group: "hard_dental" | "soft_tissue" = isCepha29SoftTissueChannel(name)
			? "soft_tissue"
			: "hard_dental";
		const roundedConf = Number(peak.confidence.toFixed(4));
		rawChannels[name] = {
			x: Number(x.toFixed(2)),
			y: Number(mapped.y.toFixed(2)),
			confidence: roundedConf,
			group,
		};
		clinicalConfs[name] = peak.confidence;
		if (peak.confidence >= 0.5) {
			if (group === "soft_tissue") confidentSoftCount += 1;
			else confidentHardCount += 1;
		}
	}

	const channels = rawChannels as Cepha29AllLandmarksMap;
	const meanConf16 = computeMeanConfidence16(clinicalConfs);
	const meanConfSoft = computeMeanConfidenceSoft(clinicalConfs);

	return {
		channels,
		meanConf16,
		meanConfSoft,
		confidentHardCount,
		confidentSoftCount,
	};
}

/**
 * Преобразует полный набор 29 каналов в клинический словарь `LandmarkKey` DENTE CRM
 * (`Pn` -> `Prn`, `Pog_soft` -> `Pog_prime`).
 */
export function mapCepha29ChannelsToClinical(
	channels: Cepha29AllLandmarksMap,
): {
	readonly landmarks: Partial<Record<Cepha29ClinicalKey, Cepha29Point2D>>;
	readonly confidences: Partial<Record<Cepha29ClinicalKey, number>>;
} {
	const landmarks: Partial<Record<Cepha29ClinicalKey, Cepha29Point2D>> = {};
	const confidences: Partial<Record<Cepha29ClinicalKey, number>> = {};
	const channelEntries: ReadonlyArray<readonly [Cepha29ClinicalKey, Cepha29ChannelName]> = [
		["A", "A"],
		["ANS", "ANS"],
		["Ar", "Ar"],
		["B", "B"],
		["Gn", "Gn"],
		["Go", "Go"],
		["L1a", "L1a"],
		["L1t", "L1t"],
		["Li", "Li"],
		["Ls", "Ls"],
		["Me", "Me"],
		["N", "N"],
		["Or", "Or"],
		["PNS", "PNS"],
		["Prn", "Pn"],
		["Po", "Po"],
		["Pog", "Pog"],
		["Pog_prime", "Pog_soft"],
		["S", "S"],
		["U1a", "U1a"],
		["U1t", "U1t"],
	];
	for (const [clinicalKey, chName] of channelEntries) {
		const entry = channels[chName];
		if (!entry) continue;
		landmarks[clinicalKey] = { x: entry.x, y: entry.y };
		confidences[clinicalKey] = entry.confidence;
	}
	return { landmarks, confidences };
}

/**
 * Декодирует выходной тензор тепловых карт `29 x 192 x 192` в координаты исходного снимка
 * методом argmax + взвешенный центроид 3x3 (subpixel refinement).
 */
export function decodeCepha29Heatmaps<TKey extends string = Cepha29ClinicalKey>(
	heatmaps: Float32Array,
	srcWidth: number,
	srcHeight: number,
	options?: DecodeCepha29Options,
): {
	readonly landmarks: Partial<Record<TKey, Cepha29Point2D>>;
	readonly confidences: Partial<Record<TKey, number>>;
} {
	const hmSize = options?.heatmapSize ?? CEPHA29_HEATMAP_SIZE;
	const numChannels = options?.numChannels ?? CEPHA29_NUM_CHANNELS;
	const channelArea = hmSize * hmSize;
	if (heatmaps.length < numChannels * channelArea) {
		throw new RangeError(
			`Длина тепловых карт (${heatmaps.length}) меньше ожидаемой (${numChannels * channelArea})`,
		);
	}

	const centerOffset = options?.pixelCenterOffset ?? 0.5;
	const rawLandmarks: Cepha29LandmarkMap = {};
	const confidences: Cepha29ConfidenceMap = {};

	for (const [key, ch] of Object.entries(CEPHA29_CLINICAL_LANDMARK_CHANNELS)) {
		if (ch < 0 || ch >= numChannels) continue;
		const peak = decodeSingleChannelPeak(heatmaps, ch, hmSize, channelArea);
		rawLandmarks[key] = mapNormalizedHeatmapCoordToSource(
			(peak.rx + centerOffset) / hmSize,
			(peak.ry + centerOffset) / hmSize,
			srcWidth,
			srcHeight,
			options?.letterbox,
		);
		confidences[key] = peak.confidence;
	}

	const finalLandmarks =
		options?.facing === "left"
			? unflipLandmarksHorizontal(rawLandmarks, srcWidth, options.mirrorMode ?? "continuous")
			: rawLandmarks;

	return {
		landmarks: finalLandmarks as Partial<Record<TKey, Cepha29Point2D>>,
		confidences: confidences as Partial<Record<TKey, number>>,
	};
}

/**
 * Вычисляет среднюю уверенность по 16 ключевым скелетным/резцовым точкам.
 */
export function computeMeanConfidence16(
	nnConfidences: Cepha29ConfidenceMap,
	coreKeys: readonly string[] = CEPHA29_CORE_16_KEYS,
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
 * Вычисляет среднюю уверенность по 6 мягкотканным каналам (`N_soft, Pn, Sn, Ls, Li, Pog_soft`).
 */
export function computeMeanConfidenceSoft(
	nnConfidences: Cepha29ConfidenceMap,
): number {
	let sum = 0;
	for (const key of CEPHA29_SOFT_TISSUE_KEYS) {
		const c = nnConfidences[key];
		if (isValidConfidence(c)) {
			sum += c;
		}
	}
	return sum / CEPHA29_SOFT_TISSUE_KEYS.length;
}

/**
 * Выбирает лучший из двух проходов (обычного и отражённого) по средней уверенности `meanConf16`.
 */
export function chooseBestCepha29Pass<TMap extends Cepha29LandmarkMap>(
	primaryPass: Cepha29PassResult<TMap>,
	flippedPass: Cepha29PassResult<TMap> | null | undefined,
): Cepha29PassResult<TMap> & { readonly autoFlipTriggered: boolean } {
	if (!flippedPass) {
		return { ...primaryPass, autoFlipTriggered: false };
	}
	const primaryScore = Number.isFinite(primaryPass.meanConf16) ? primaryPass.meanConf16 : 0;
	const flippedScore = Number.isFinite(flippedPass.meanConf16) ? flippedPass.meanConf16 : 0;
	if (flippedScore > primaryScore) {
		return { ...flippedPass, autoFlipTriggered: true };
	}
	return { ...primaryPass, autoFlipTriggered: false };
}

/**
 * Выполняет проход `Cepha29` и только при `meanConf16 < 0.55` запускает второй
 * (отражённый) проход, выбирая результат с более высокой уверенностью.
 */
export async function runCepha29WithAutoFlip<TMap extends Cepha29LandmarkMap = Cepha29LandmarkMap>(
	rgba: Uint8ClampedArray | Uint8Array,
	srcWidth: number,
	srcHeight: number,
	engineRunner: (
		tensorNchw: Float32Array,
		shape: readonly [1, 3, number, number],
	) => Promise<Float32Array>,
	options?: Cepha29AutoFlipRunOptions,
): Promise<Cepha29AutoFlipRunResult<TMap>> {
	const initialFacing: CephFacingDirection = options?.initialFacing ?? "right";
	const threshold =
		options?.autoFlipThreshold !== undefined && Number.isFinite(options.autoFlipThreshold)
			? options.autoFlipThreshold
			: DEFAULT_AUTO_FLIP_CONF16_THRESHOLD;
	const targetSize = options?.targetSize ?? CEPHA29_INPUT_SIZE;

	const runPass = async (facing: CephFacingDirection): Promise<Cepha29PassResult<TMap>> => {
		const tensor = preprocessRgbaForCepha29(rgba, srcWidth, srcHeight, facing, targetSize);
		const heatmaps = await engineRunner(tensor, [1, 3, targetSize, targetSize]);
		const decoded = decodeCepha29Heatmaps(heatmaps, srcWidth, srcHeight, {
			facing,
			heatmapSize: options?.heatmapSize,
			numChannels: options?.numChannels,
			mirrorMode: options?.mirrorMode,
		});
		const meanConf16 = computeMeanConfidence16(decoded.confidences);
		return {
			facing,
			landmarks: decoded.landmarks as TMap,
			confidences: decoded.confidences,
			meanConf16,
			wasFlipped: facing !== initialFacing,
		};
	};

	const primaryPass = await runPass(initialFacing);
	if (primaryPass.meanConf16 >= threshold) {
		return {
			...primaryPass,
			passCount: 1,
			autoFlipTriggered: false,
			primaryMeanConf16: primaryPass.meanConf16,
			flippedMeanConf16: null,
		};
	}

	const oppositeFacing: CephFacingDirection = initialFacing === "left" ? "right" : "left";
	const flippedPass = await runPass(oppositeFacing);
	const best = chooseBestCepha29Pass(primaryPass, flippedPass);
	return {
		...best,
		passCount: 2,
		primaryMeanConf16: primaryPass.meanConf16,
		flippedMeanConf16: flippedPass.meanConf16,
	};
}

function projectToSnBasisYDown(
	pt: Cepha29Point2D,
	sella: Cepha29Point2D,
	nasion: Cepha29Point2D,
): { s: number; t: number } | null {
	const snX = nasion.x - sella.x;
	const snY = nasion.y - sella.y;
	const snLen = Math.hypot(snX, snY);
	if (!Number.isFinite(snLen) || snLen < 1e-3) return null;
	const ux = snX / snLen;
	const uy = snY / snLen;
	const sign = ux < 0 ? -1 : 1;
	const vx = -uy * sign;
	const vy = ux * sign;
	const dx = pt.x - sella.x;
	const dy = pt.y - sella.y;
	const s = (dx * ux + dy * uy) / snLen;
	const t = (dx * vx + dy * vy) / snLen;
	if (!Number.isFinite(s) || !Number.isFinite(t)) return null;
	return { s, t };
}

function unprojectFromSnBasisYDown(
	basis: { s: number; t: number },
	sella: Cepha29Point2D,
	nasion: Cepha29Point2D,
): Cepha29Point2D | null {
	const snX = nasion.x - sella.x;
	const snY = nasion.y - sella.y;
	const snLen = Math.hypot(snX, snY);
	if (!Number.isFinite(snLen) || snLen < 1e-3) return null;
	const ux = snX / snLen;
	const uy = snY / snLen;
	const sign = ux < 0 ? -1 : 1;
	const vx = -uy * sign;
	const vy = ux * sign;
	const x = sella.x + (basis.s * ux + basis.t * vx) * snLen;
	const y = sella.y + (basis.s * uy + basis.t * vy) * snLen;
	if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
	return { x, y };
}

function median(values: readonly number[]): number | null {
	if (values.length === 0) return null;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	if (sorted.length % 2 === 1) {
		return sorted[mid] ?? null;
	}
	const lo = sorted[mid - 1];
	const hi = sorted[mid];
	if (lo === undefined || hi === undefined) return null;
	return (lo + hi) / 2;
}

const LOWER_FACE_VERTICAL_KEYS = ["Me", "Gn", "Pog"] as const;
const SECONDARY_VERTICAL_KEYS = ["B", "A", "Po", "Ar"] as const;

/**
 * 17 опорных точек шаблона Oraxis (мм, S=[0,0], +X вперёд, +Y вверх) для серверного hybrid-фолбэка.
 * Двусторонние пары (`Po/Or/Go/Co`) усреднены. SPDX-License-Identifier: MIT (Oraxis CT 0.4.9).
 */
const ORAXIS_TEMPLATE_MM_17: Readonly<Record<string, readonly [number, number]>> = {
	S: [0.0, 0.0],
	N: [69.83, 7.23],
	ANS: [68.83, -38.27],
	PNS: [22.33, -34.77],
	A: [67.83, -42.77],
	B: [63.83, -75.27],
	Pog: [67.33, -90.27],
	Gn: [65.33, -94.27],
	Me: [60.33, -94.27],
	U1t: [69.33, -58.77],
	U1a: [66.15, -43.88],
	L1t: [66.16, -59.89],
	L1a: [59.83, -76.58],
	Po: [-20.395, -15.29],
	Or: [57.08, -14.52],
	Go: [-2.42, -73.02],
	Co: [-12.42, -17.27],
};

/**
 * Строит шаблон Oraxis, заякоренный на `S -> N` (либо на пропорции кадра при ненадёжных `S/N`).
 */
export function buildSnAnchoredOraxisFallback(
	nnLandmarks: Cepha29LandmarkMap,
	nnConfidences: Cepha29ConfidenceMap,
	frameWidth: number,
	frameHeight: number,
	facing: CephFacingDirection = "right",
	pointConfThreshold: number = DEFAULT_POINT_CONF_THRESHOLD,
): Partial<Record<Cepha29Core16Key, Cepha29Point2D>> {
	const nnS = nnLandmarks.S;
	const nnN = nnLandmarks.N;
	const sConf = nnConfidences.S;
	const nConf = nnConfidences.N;
	const canUseNnAnchor =
		isFinitePoint(nnS) &&
		isFinitePoint(nnN) &&
		isValidConfidence(sConf) &&
		sConf >= pointConfThreshold &&
		isValidConfidence(nConf) &&
		nConf >= pointConfThreshold &&
		Math.hypot(nnN.x - nnS.x, nnN.y - nnS.y) >= 16;

	const sella: Cepha29Point2D = canUseNnAnchor
		? nnS
		: {
				x: facing === "left" ? frameWidth * 0.52 : frameWidth * 0.48,
				y: frameHeight * 0.34,
			};
	const nasion: Cepha29Point2D = canUseNnAnchor
		? nnN
		: {
				x: facing === "left" ? frameWidth * 0.22 : frameWidth * 0.78,
				y: frameHeight * 0.28,
			};

	const mmS = ORAXIS_TEMPLATE_MM_17.S ?? [0, 0];
	const mmN = ORAXIS_TEMPLATE_MM_17.N ?? [69.83, 7.23];
	const refS: Cepha29Point2D = { x: mmS[0], y: -mmS[1] };
	const refN: Cepha29Point2D = { x: mmN[0], y: -mmN[1] };

	const out: Partial<Record<Cepha29Core16Key, Cepha29Point2D>> = {};
	for (const key of CEPHA29_CORE_16_KEYS) {
		const mm = ORAXIS_TEMPLATE_MM_17[key];
		if (!mm) continue;
		const basis = projectToSnBasisYDown({ x: mm[0], y: -mm[1] }, refS, refN);
		if (!basis) continue;
		const pt = unprojectFromSnBasisYDown(basis, sella, nasion);
		if (pt) {
			out[key] = {
				x: Number(pt.x.toFixed(2)),
				y: Number(pt.y.toFixed(2)),
			};
		}
	}
	return out;
}

/**
 * Оценивает вертикальный коэффициент лица `kY = t_actual / t_template` в Y-down базисе `S -> N`.
 */
export function estimateVerticalFaceScaleKy(
	nnLandmarks: Cepha29LandmarkMap,
	nnConfidences: Cepha29ConfidenceMap,
	oraxisFallbackLandmarks: Cepha29LandmarkMap,
	pointConfThreshold: number = DEFAULT_POINT_CONF_THRESHOLD,
): number {
	const nnS = nnLandmarks.S;
	const nnN = nnLandmarks.N;
	const fbS = oraxisFallbackLandmarks.S;
	const fbN = oraxisFallbackLandmarks.N;
	const sConf = nnConfidences.S;
	const nConf = nnConfidences.N;
	if (
		!isFinitePoint(nnS) ||
		!isFinitePoint(nnN) ||
		!isFinitePoint(fbS) ||
		!isFinitePoint(fbN) ||
		!isValidConfidence(sConf) ||
		sConf < pointConfThreshold ||
		!isValidConfidence(nConf) ||
		nConf < pointConfThreshold
	) {
		return 1;
	}

	const collectRatios = (keys: readonly string[]): number[] => {
		const ratios: number[] = [];
		for (const key of keys) {
			const nnPt = nnLandmarks[key];
			const fbPt = oraxisFallbackLandmarks[key];
			const conf = nnConfidences[key];
			if (
				!isFinitePoint(nnPt) ||
				!isFinitePoint(fbPt) ||
				!isValidConfidence(conf) ||
				conf < pointConfThreshold
			) {
				continue;
			}
			const nnProj = projectToSnBasisYDown(nnPt, nnS, nnN);
			const fbProj = projectToSnBasisYDown(fbPt, fbS, fbN);
			if (!nnProj || !fbProj || fbProj.t <= 0.05 || nnProj.t <= 0) continue;
			const ratio = nnProj.t / fbProj.t;
			if (Number.isFinite(ratio) && ratio > 0) {
				ratios.push(ratio);
			}
		}
		return ratios;
	};

	const primaryRatios = collectRatios(LOWER_FACE_VERTICAL_KEYS);
	const chosen = primaryRatios.length > 0 ? primaryRatios : collectRatios(SECONDARY_VERTICAL_KEYS);
	const med = median(chosen);
	if (med === null || !Number.isFinite(med)) return 1;
	return Math.min(DEFAULT_GO_VERTICAL_SCALE_MAX, Math.max(DEFAULT_GO_VERTICAL_SCALE_MIN, med));
}

function calibrateFallbackGoPoint(
	fallbackGo: Cepha29Point2D,
	nnLandmarks: Cepha29LandmarkMap,
	oraxisFallbackLandmarks: Cepha29LandmarkMap,
	kY: number,
): Cepha29Point2D {
	if (!Number.isFinite(kY) || Math.abs(kY - 1) < 1e-6) {
		return { x: fallbackGo.x, y: fallbackGo.y };
	}
	const nnS = nnLandmarks.S;
	const nnN = nnLandmarks.N;
	const fbS = oraxisFallbackLandmarks.S;
	const fbN = oraxisFallbackLandmarks.N;
	if (!isFinitePoint(nnS) || !isFinitePoint(nnN) || !isFinitePoint(fbS) || !isFinitePoint(fbN)) {
		return { x: fallbackGo.x, y: fallbackGo.y };
	}
	const goBasis = projectToSnBasisYDown(fallbackGo, fbS, fbN);
	if (!goBasis) {
		return { x: fallbackGo.x, y: fallbackGo.y };
	}
	const scaled = unprojectFromSnBasisYDown({ s: goBasis.s, t: goBasis.t * kY }, nnS, nnN);
	return scaled ?? { x: fallbackGo.x, y: fallbackGo.y };
}

function isOutOfFrame(
	pt: Cepha29Point2D,
	frameWidth: number | undefined,
	frameHeight: number | undefined,
): boolean {
	if (
		frameWidth === undefined ||
		frameHeight === undefined ||
		!Number.isFinite(frameWidth) ||
		!Number.isFinite(frameHeight) ||
		frameWidth <= 0 ||
		frameHeight <= 0
	) {
		return false;
	}
	return pt.x < 0 || pt.y < 0 || pt.x >= frameWidth || pt.y >= frameHeight;
}

/**
 * Страховка автоматической разметки ТРГ шаблоном по основанию черепа `S -> N`.
 */
export function reconcileCephLandmarksWithOraxisFallback<TKey extends string = string>(
	nnLandmarks: Partial<Record<TKey, Cepha29Point2D>>,
	nnConfidences: Partial<Record<TKey, number>>,
	oraxisFallbackLandmarks: Partial<Record<TKey, Cepha29Point2D>>,
	options?: ReconcileCephOptions<TKey>,
): ReconciledCephLandmarksResult<TKey> {
	const coreKeys = (options?.coreKeys ?? CEPHA29_CORE_16_KEYS) as readonly TKey[];
	const meanConfThreshold =
		options?.meanConfThreshold !== undefined && Number.isFinite(options.meanConfThreshold)
			? options.meanConfThreshold
			: DEFAULT_MEAN_CONF16_THRESHOLD;
	const pointConfThreshold =
		options?.pointConfThreshold !== undefined && Number.isFinite(options.pointConfThreshold)
			? options.pointConfThreshold
			: DEFAULT_POINT_CONF_THRESHOLD;

	const meanConf16 = computeMeanConfidence16(nnConfidences, coreKeys);
	const merged: Partial<Record<TKey, Cepha29Point2D>> = {};
	const meta: Partial<Record<TKey, CephHybridPointMeta<TKey>>> = {};
	const replacedKeys: TKey[] = [];
	const doubtfulKeys: TKey[] = [];
	const warningsRu: string[] = [];

	const orderedKeys: TKey[] = [];
	const seen = new Set<string>();
	const pushUnique = (key: TKey) => {
		if (!seen.has(key)) {
			seen.add(key);
			orderedKeys.push(key);
		}
	};
	for (const key of coreKeys) pushUnique(key);
	for (const rawKey of Object.keys(nnLandmarks)) pushUnique(rawKey as TKey);
	for (const rawKey of Object.keys(oraxisFallbackLandmarks)) pushUnique(rawKey as TKey);

	const frameWidth = options?.frameWidth;
	const frameHeight = options?.frameHeight;
	const outOfFrameKeys: TKey[] = [];

	if (meanConf16 < meanConfThreshold) {
		for (const key of orderedKeys) {
			const fallbackPt = oraxisFallbackLandmarks[key];
			if (!isFinitePoint(fallbackPt)) continue;
			const rawConf = nnConfidences[key];
			const point: Cepha29Point2D = { x: fallbackPt.x, y: fallbackPt.y };
			const outOfFrame = isOutOfFrame(point, frameWidth, frameHeight);
			if (outOfFrame) outOfFrameKeys.push(key);
			merged[key] = point;
			replacedKeys.push(key);
			doubtfulKeys.push(key);
			meta[key] = {
				key,
				point,
				source: "oraxis_template_fallback",
				confidence: isValidConfidence(rawConf) ? rawConf : null,
				doubt: true,
				reasonRu: outOfFrame
					? `Ориентир ${key} выходит за границы снимка — проверьте область обзора и положение точки.`
					: "Недостаточное качество снимка для автоматического поиска — использован шаблон, проверьте точку вручную.",
			};
		}

		warningsRu.push(
			"Снимок не подходит для надёжного автоматического анализа (малая область обзора или низкий контраст). Подставлен анатомический шаблон — проверьте все ориентиры вручную.",
		);
		if (outOfFrameKeys.length > 0) {
			warningsRu.push(
				`Ориентиры за пределами кадра (${outOfFrameKeys.join(", ")}) находятся вне видимой области снимка — проверьте их вручную.`,
			);
		}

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

	const goVerticalScaleKy = estimateVerticalFaceScaleKy(
		nnLandmarks,
		nnConfidences,
		oraxisFallbackLandmarks,
		pointConfThreshold,
	);
	let appliedGoVerticalScale = false;

	for (const key of orderedKeys) {
		const nnPt = nnLandmarks[key];
		const fallbackPt = oraxisFallbackLandmarks[key];
		const rawConf = nnConfidences[key];
		const hasValidNn = isFinitePoint(nnPt);
		const isConfident = hasValidNn && isValidConfidence(rawConf) && rawConf >= pointConfThreshold;

		if (isConfident) {
			const point: Cepha29Point2D = { x: nnPt.x, y: nnPt.y };
			const outOfFrame = isOutOfFrame(point, frameWidth, frameHeight);
			merged[key] = point;
			if (outOfFrame) {
				outOfFrameKeys.push(key);
				doubtfulKeys.push(key);
				meta[key] = {
					key,
					point,
					source: "cepha29",
					confidence: rawConf,
					doubt: true,
					reasonRu: `Ориентир ${key} выходит за границы снимка — проверьте область обзора и положение точки.`,
				};
			} else {
				meta[key] = {
					key,
					point,
					source: "cepha29",
					confidence: rawConf,
					doubt: false,
				};
			}
			continue;
		}

		if (isFinitePoint(fallbackPt)) {
			const isGoScaled = key === "Go" && Math.abs(goVerticalScaleKy - 1) >= 1e-6;
			const point: Cepha29Point2D = isGoScaled
				? calibrateFallbackGoPoint(fallbackPt, nnLandmarks, oraxisFallbackLandmarks, goVerticalScaleKy)
				: { x: fallbackPt.x, y: fallbackPt.y };
			if (isGoScaled) appliedGoVerticalScale = true;
			const outOfFrame = isOutOfFrame(point, frameWidth, frameHeight);
			if (outOfFrame) outOfFrameKeys.push(key);
			const reasonRu = outOfFrame
				? `Ориентир ${key} выходит за границы снимка — проверьте область обзора и положение точки.`
				: !hasValidNn
					? isGoScaled
						? `Ориентир ${key} не найден при анализе снимка — подставлен по шаблону с учётом высоты лица, проверьте вручную.`
						: `Ориентир ${key} не найден при анализе снимка — подставлен по шаблону, проверьте вручную.`
					: isGoScaled
						? `Низкая уверенность для ориентира ${key} — подставлен по шаблону с учётом высоты лица, проверьте вручную.`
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
			const point: Cepha29Point2D = { x: nnPt.x, y: nnPt.y };
			const outOfFrame = isOutOfFrame(point, frameWidth, frameHeight);
			if (outOfFrame) outOfFrameKeys.push(key);
			merged[key] = point;
			doubtfulKeys.push(key);
			meta[key] = {
				key,
				point,
				source: "cepha29",
				confidence: isValidConfidence(rawConf) ? rawConf : null,
				doubt: true,
				reasonRu: outOfFrame
					? `Ориентир ${key} выходит за границы снимка — проверьте область обзора и положение точки.`
					: `Низкая уверенность для ориентира ${key} — проверьте положение вручную.`,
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
	if (outOfFrameKeys.length > 0) {
		warningsRu.push(
			`Ориентиры за пределами кадра (${outOfFrameKeys.join(", ")}) находятся вне видимой области снимка — проверьте их вручную.`,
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
		...(appliedGoVerticalScale ? { goVerticalScaleKy } : {}),
	};
}

// ── Zod API Contracts (SSOT between @dental/api and @dental/web) ──────────────

export const cepha29PointSchema = z
	.object({
		x: z.number().finite(),
		y: z.number().finite(),
	})
	.strict();

export const cepha29ChannelLandmarkSchema = z
	.object({
		x: z.number().finite(),
		y: z.number().finite(),
		confidence: z.number().finite(),
		group: z.enum(["hard_dental", "soft_tissue"]),
	})
	.strict();

export const cepha29HybridPointMetaSchema = z
	.object({
		key: z.string().min(1).max(32),
		point: cepha29PointSchema,
		source: z.enum(["cepha29", "oraxis_template_fallback"]),
		confidence: z.number().finite().nullable(),
		doubt: z.boolean(),
		reasonRu: z.string().max(400).optional(),
	})
	.strict();

export const cepha29DetectRequestSchema = z
	.object({
		imageBase64: z
			.string()
			.trim()
			.min(1, "Не передано изображение ТРГ.")
			.max(CEPHA29_MAX_BASE64_CHARS, "Размер снимка превышает допустимый лимит (16 МБ)."),
		facing: z.enum(["auto", "right", "left"]).default("auto"),
		mode: z.enum(["cepha29", "hybrid"]).default("hybrid"),
		preprocess: z.enum(["letterbox", "stretch"]).optional(),
	})
	.strict();

export type Cepha29DetectRequest = z.infer<typeof cepha29DetectRequestSchema>;

export const cepha29DetectResponseSchema = z
	.object({
		ok: z.literal(true),
		modelName: z.string().min(1),
		preprocessUsed: z.enum(["letterbox", "stretch"]),
		modeUsed: z.enum(["cepha29", "hybrid"]),
		imageWidth: z.number().int().positive(),
		imageHeight: z.number().int().positive(),
		landmarks: z.record(z.string(), cepha29PointSchema),
		allLandmarks29: z.record(z.string(), cepha29ChannelLandmarkSchema),
		confidences: z.record(z.string(), z.number().finite()),
		meanConf16: z.number().finite(),
		meanConfSoft: z.number().finite(),
		confidentHardCount: z.number().int().nonnegative(),
		confidentSoftCount: z.number().int().nonnegative(),
		latencyMs: z.number().nonnegative(),
		inferenceMs: z.number().nonnegative(),
		facingUsed: z.enum(["right", "left"]),
		autoFlipTriggered: z.boolean(),
		passCount: z.union([z.literal(1), z.literal(2)]),
		fallbackUsed: z.enum(["none", "partial_oraxis_point_fallback", "full_oraxis_low_conf"]),
		replacedKeys: z.array(z.string()),
		doubtfulKeys: z.array(z.string()),
		warningsRu: z.array(z.string()),
		meta: z.record(z.string(), cepha29HybridPointMetaSchema).optional(),
		goVerticalScaleKy: z.number().finite().optional(),
	})
	.strict();

export type Cepha29DetectResponse = z.infer<typeof cepha29DetectResponseSchema>;
