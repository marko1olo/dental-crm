/**
 * trgImageCalibration.ts — Валидация и калибровка 2D ТРГ по линейке.
 *
 * Чистый модуль без DOM и внешних зависимостей:
 * - Проверяет пригодность 2D-снимка ТРГ (минимальное разрешение, ориентация, пиксельные данные).
 * - Вычисляет масштаб `mmPerPixel` по двум точкам эталонной линейки (0,5–400 мм)
 *   поверх существующего SSOT `computeCalibration` из `radiologyMeasurementMath.ts`.
 * - Автоматически определяет шаг и число делений калибровочной линейки по профилю яркости.
 * - Защищает от слишком близких точек линейки, NaN/Infinity и нереалистичного масштаба.
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk (Oraxis developers).
 * Source: Oraxis CT 0.4.9 (license SHA-256: af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5).
 * Full license text: research/oraxis_ct_reference/ORAXIS_MIT_LICENSE.txt
 */

import {
	computeCalibration,
	distance2D,
	type CalibrationReference,
	type Point2D,
} from "../radiologyMeasurementMath";

export const TRG_MIN_IMAGE_WIDTH_PX = 320;
export const TRG_MIN_IMAGE_HEIGHT_PX = 320;
export const TRG_MAX_IMAGE_SIDE_PX = 16384;
export const TRG_MIN_RULER_MM = 0.5;
export const TRG_MAX_RULER_MM = 400;
export const TRG_MIN_RULER_SPAN_PX = 20;
export const TRG_MIN_MM_PER_PIXEL = 0.005;
export const TRG_MAX_MM_PER_PIXEL = 2.5;

const MAX_PIXEL_SAMPLE_COUNT = 4096;

export type TrgValidationErrorCode =
	| "INVALID_DIMENSIONS"
	| "IMAGE_TOO_SMALL"
	| "IMAGE_TOO_LARGE"
	| "IMAGE_FLIPPED"
	| "INVALID_PIXEL_FORMAT"
	| "INVALID_PIXEL_SPACING"
	| "EMPTY_OR_CORRUPT_PIXELS"
	| "INVALID_COORDINATES"
	| "POINTS_OUT_OF_BOUNDS"
	| "INVALID_RULER_LENGTH"
	| "RULER_POINTS_TOO_CLOSE"
	| "IMPLAUSIBLE_SCALE";

export interface TrgErrorInfo {
	readonly code: TrgValidationErrorCode;
	readonly titleRu: string;
	readonly hintRu: string;
}

export type TrgPixelBuffer =
	| Uint8Array
	| Uint8ClampedArray
	| Uint16Array
	| Int16Array
	| Float32Array;

export interface TrgImageCandidate {
	readonly width: number;
	readonly height: number;
	readonly channels?: number | undefined;
	readonly bitDepth?: number | undefined;
	readonly pixels?: TrgPixelBuffer | undefined;
	readonly pixelSpacingMm?: number | readonly [number, number] | undefined;
	readonly photometricInterpretation?: string | undefined;
	readonly orientation?: "normal" | "upside_down" | "flipped_x" | "flipped_y" | "rotated_180" | undefined;
	readonly isMirrored?: boolean | undefined;
	readonly isUpsideDown?: boolean | undefined;
}

export type TrgImageValidationResult =
	| {
			readonly ok: true;
			readonly width: number;
			readonly height: number;
			readonly channels: 1 | 3 | 4;
			readonly needsInvert: boolean;
			readonly pixelSpacingMm: number | null;
			readonly warningsRu: readonly string[];
	  }
	| ({
			readonly ok: false;
	  } & TrgErrorInfo);

export interface TrgRulerCalibrationInput {
	readonly imageWidthPx: number;
	readonly imageHeightPx: number;
	readonly p1: Point2D;
	readonly p2: Point2D;
	readonly knownLengthMm: number;
	readonly minRulerSpanPx?: number | undefined;
	readonly allowOutsideBounds?: boolean | undefined;
	readonly minMmPerPixel?: number | undefined;
	readonly maxMmPerPixel?: number | undefined;
}

export type TrgRulerCalibrationResult =
	| {
			readonly ok: true;
			readonly mmPerPixel: number;
			readonly pixelsPerMm: number;
			readonly pixelDistance: number;
			readonly knownLengthMm: number;
			readonly imageWidthMm: number;
			readonly imageHeightMm: number;
			readonly reference: CalibrationReference;
			readonly summaryRu: string;
	  }
	| ({
			readonly ok: false;
	  } & TrgErrorInfo);

function formatRuDecimal(value: number, digits: number): string {
	const safe = Number.isFinite(value) ? value : 0;
	return safe.toFixed(digits).replace(".", ",");
}

function isFinitePoint(p: Point2D): boolean {
	return Number.isFinite(p.x) && Number.isFinite(p.y);
}

function resolveValidatedChannels(channels: number | undefined): 1 | 3 | 4 | null {
	if (channels === undefined) return 1;
	if (channels === 1 || channels === 3 || channels === 4) return channels;
	return null;
}

function validateSampledPixels(
	pixels: TrgPixelBuffer,
	width: number,
	height: number,
	channels: 1 | 3 | 4,
): TrgErrorInfo | null {
	const expectedLength = width * height * channels;
	if (pixels.length < expectedLength) {
		return {
			code: "EMPTY_OR_CORRUPT_PIXELS",
			titleRu: "Данные снимка повреждены или обрезаны.",
			hintRu: "Сохраните снимок заново в формате PNG, JPEG или DICOM и повторите загрузку.",
		};
	}

	const step = Math.max(1, Math.floor(expectedLength / MAX_PIXEL_SAMPLE_COUNT));
	let minVal = Number.POSITIVE_INFINITY;
	let maxVal = Number.NEGATIVE_INFINITY;
	let sampled = 0;

	for (let i = 0; i < expectedLength; i += step) {
		const sample = pixels[i];
		if (sample === undefined || !Number.isFinite(sample)) {
			return {
				code: "EMPTY_OR_CORRUPT_PIXELS",
				titleRu: "В данных снимка обнаружены повреждённые пиксели.",
				hintRu: "Выгрузите снимок заново из программы рентген-аппарата.",
			};
		}
		if (sample < minVal) minVal = sample;
		if (sample > maxVal) maxVal = sample;
		sampled += 1;
	}

	if (sampled === 0 || maxVal <= minVal) {
		return {
			code: "EMPTY_OR_CORRUPT_PIXELS",
			titleRu: "Снимок пустой или полностью однотонный.",
			hintRu: "Проверьте исходный файл: на нём не видно анатомических ориентиров для расчёта.",
		};
	}

	return null;
}

function resolvePixelSpacing(
	spacing: number | readonly [number, number] | undefined,
): { readonly ok: true; readonly value: number | null } | { readonly ok: false; readonly error: TrgErrorInfo } {
	if (spacing === undefined) return { ok: true, value: null };
	if (typeof spacing === "number") {
		if (!Number.isFinite(spacing) || spacing <= 0) {
			return {
				ok: false,
				error: {
					code: "INVALID_PIXEL_SPACING",
					titleRu: "В снимке указан некорректный размер пикселя.",
					hintRu: "Выполните ручную калибровку по линейке на снимке.",
				},
			};
		}
		return { ok: true, value: spacing };
	}

	const rowMm = spacing[0];
	const colMm = spacing[1];
	if (!Number.isFinite(rowMm) || !Number.isFinite(colMm) || rowMm <= 0 || colMm <= 0) {
		return {
			ok: false,
			error: {
				code: "INVALID_PIXEL_SPACING",
				titleRu: "В снимке указан некорректный размер пикселя.",
				hintRu: "Выполните ручную калибровку по линейке на снимке.",
			},
		};
	}
	return { ok: true, value: (rowMm + colMm) / 2 };
}

/**
 * Returns a positive finite mm/pixel scale or `undefined` (never fabricates defaults like 0.15 or 1.0).
 */
export function resolveValidTrgScaleMmPerPixel(
	value: number | null | undefined,
): number | undefined {
	if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
		return undefined;
	}
	return value;
}

/**
 * Checks whether a 2D lateral/frontal image is suitable for cephalometric calibration and analysis.
 */
export function validateTrgImageSuitability(input: TrgImageCandidate): TrgImageValidationResult {
	const { width, height } = input;
	if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0 || !Number.isInteger(width) || !Number.isInteger(height)) {
		return {
			ok: false,
			code: "INVALID_DIMENSIONS",
			titleRu: "Не удалось определить размеры снимка.",
			hintRu: "Выберите другой файл снимка в формате PNG, JPEG или DICOM.",
		};
	}

	if (width < TRG_MIN_IMAGE_WIDTH_PX || height < TRG_MIN_IMAGE_HEIGHT_PX) {
		return {
			ok: false,
			code: "IMAGE_TOO_SMALL",
			titleRu: "Снимок слишком маленький для цефалометрии.",
			hintRu: `Минимальный размер — ${TRG_MIN_IMAGE_WIDTH_PX}×${TRG_MIN_IMAGE_HEIGHT_PX} пикселей. Загрузите снимок в полном разрешении.`,
		};
	}

	if (width > TRG_MAX_IMAGE_SIDE_PX || height > TRG_MAX_IMAGE_SIDE_PX) {
		return {
			ok: false,
			code: "IMAGE_TOO_LARGE",
			titleRu: "Снимок превышает допустимое разрешение.",
			hintRu: `Максимальная сторона — ${TRG_MAX_IMAGE_SIDE_PX} пикселей. Сохраните копию снимка меньшего размера.`,
		};
	}

	if (
		input.isUpsideDown === true ||
		input.orientation === "upside_down" ||
		input.orientation === "rotated_180" ||
		input.orientation === "flipped_y"
	) {
		return {
			ok: false,
			code: "IMAGE_FLIPPED",
			titleRu: "Снимок перевёрнут по вертикали.",
			hintRu: "Поверните снимок головой вверх и повторите загрузку.",
		};
	}

	const channels = resolveValidatedChannels(input.channels);
	if (channels === null) {
		return {
			ok: false,
			code: "INVALID_PIXEL_FORMAT",
			titleRu: "Формат цветности снимка не поддерживается.",
			hintRu: "Сохраните снимок в оттенках серого или в обычном цвете.",
		};
	}

	if (input.bitDepth !== undefined && input.bitDepth !== 8 && input.bitDepth !== 12 && input.bitDepth !== 16) {
		return {
			ok: false,
			code: "INVALID_PIXEL_FORMAT",
			titleRu: "Глубина яркости снимка не поддерживается.",
			hintRu: "Сохраните снимок с обычной яркостью (8 или 16 бит).",
		};
	}

	const spacingRes = resolvePixelSpacing(input.pixelSpacingMm);
	if (!spacingRes.ok) {
		return { ok: false, ...spacingRes.error };
	}

	if (input.pixels !== undefined) {
		const pixelErr = validateSampledPixels(input.pixels, width, height, channels);
		if (pixelErr !== null) {
			return { ok: false, ...pixelErr };
		}
	}

	const warningsRu: string[] = [];
	if (input.isMirrored === true || input.orientation === "flipped_x") {
		warningsRu.push("Снимок отражён по горизонтали: проверьте направление профиля перед разметкой.");
	}

	const needsInvert = input.photometricInterpretation?.trim().toUpperCase() === "MONOCHROME1";

	return {
		ok: true,
		width,
		height,
		channels,
		needsInvert,
		pixelSpacingMm: spacingRes.value,
		warningsRu,
	};
}

/**
 * Calibrates 2D TRG pixel scale from two marked points on a physical ruler (0.5–400 mm).
 * Reuses `computeCalibration` and `distance2D` from `radiologyMeasurementMath.ts`.
 */
export function calibrateTrgByRulerPoints(input: TrgRulerCalibrationInput): TrgRulerCalibrationResult {
	const imageCheck = validateTrgImageSuitability({
		width: input.imageWidthPx,
		height: input.imageHeightPx,
	});
	if (!imageCheck.ok) {
		return imageCheck;
	}

	if (!isFinitePoint(input.p1) || !isFinitePoint(input.p2)) {
		return {
			ok: false,
			code: "INVALID_COORDINATES",
			titleRu: "Координаты точек линейки повреждены.",
			hintRu: "Сбросьте линейку и отметьте оба деления заново.",
		};
	}

	if (!Number.isFinite(input.knownLengthMm) || input.knownLengthMm < TRG_MIN_RULER_MM || input.knownLengthMm > TRG_MAX_RULER_MM) {
		return {
			ok: false,
			code: "INVALID_RULER_LENGTH",
			titleRu: "Расстояние на линейке: от 0,5 до 400 мм.",
			hintRu: "Введите реальную длину отрезка между отмеченными делениями в миллиметрах.",
		};
	}

	const allowOutside = input.allowOutsideBounds === true;
	if (!allowOutside) {
		const outOfBounds =
			input.p1.x < 0 ||
			input.p1.y < 0 ||
			input.p1.x > input.imageWidthPx ||
			input.p1.y > input.imageHeightPx ||
			input.p2.x < 0 ||
			input.p2.y < 0 ||
			input.p2.x > input.imageWidthPx ||
			input.p2.y > input.imageHeightPx;
		if (outOfBounds) {
			return {
				ok: false,
				code: "POINTS_OUT_OF_BOUNDS",
				titleRu: "Точки линейки выходят за границы снимка.",
				hintRu: "Отметьте оба деления внутри области изображения.",
			};
		}
	}

	const minSpanPx = input.minRulerSpanPx !== undefined && Number.isFinite(input.minRulerSpanPx) && input.minRulerSpanPx > 0
		? input.minRulerSpanPx
		: TRG_MIN_RULER_SPAN_PX;

	const pixelDistance = distance2D(input.p1, input.p2);
	if (!Number.isFinite(pixelDistance) || pixelDistance < minSpanPx) {
		return {
			ok: false,
			code: "RULER_POINTS_TOO_CLOSE",
			titleRu: "Точки линейки слишком близко: отметьте деления подальше друг от друга.",
			hintRu: "Чем длиннее отмеченный отрезок на линейке, тем точнее измерения углов и расстояний.",
		};
	}

	const reference = computeCalibration(input.p1, input.p2, input.knownLengthMm, "custom_mm");
	const mmPerPixel = reference.scaleMmPerPixel;

	const minMmPerPx = input.minMmPerPixel !== undefined && Number.isFinite(input.minMmPerPixel) && input.minMmPerPixel > 0
		? input.minMmPerPixel
		: TRG_MIN_MM_PER_PIXEL;
	const maxMmPerPx = input.maxMmPerPixel !== undefined && Number.isFinite(input.maxMmPerPixel) && input.maxMmPerPixel > 0
		? input.maxMmPerPixel
		: TRG_MAX_MM_PER_PIXEL;

	if (!Number.isFinite(mmPerPixel) || mmPerPixel < minMmPerPx || mmPerPixel > maxMmPerPx) {
		return {
			ok: false,
			code: "IMPLAUSIBLE_SCALE",
			titleRu: "Получился нереалистичный масштаб снимка.",
			hintRu: "Проверьте введённое расстояние на линейке и положение двух точек.",
		};
	}

	const imageWidthMm = input.imageWidthPx * mmPerPixel;
	const imageHeightMm = input.imageHeightPx * mmPerPixel;
	const summaryRu = `Масштаб: ${formatRuDecimal(mmPerPixel, 3)} мм/пикс · Поле ${formatRuDecimal(imageWidthMm, 0)}×${formatRuDecimal(imageHeightMm, 0)} мм`;

	return {
		ok: true,
		mmPerPixel,
		pixelsPerMm: 1 / mmPerPixel,
		pixelDistance,
		knownLengthMm: input.knownLengthMm,
		imageWidthMm,
		imageHeightMm,
		reference,
		summaryRu,
	};
}

/**
 * Converts image pixel coordinates to millimeters relative to an optional origin.
 */
export function trgPixelToMm(
	point: Point2D,
	mmPerPixel: number,
	originPx: Point2D = { x: 0, y: 0 },
): Point2D {
	if (!isFinitePoint(point) || !isFinitePoint(originPx) || !Number.isFinite(mmPerPixel) || mmPerPixel <= 0) {
		return { x: Number.NaN, y: Number.NaN };
	}
	return {
		x: (point.x - originPx.x) * mmPerPixel,
		y: (point.y - originPx.y) * mmPerPixel,
	};
}

/**
 * Converts millimeter coordinates relative to an optional origin back to image pixels.
 */
export function trgMmToPixel(
	pointMm: Point2D,
	mmPerPixel: number,
	originPx: Point2D = { x: 0, y: 0 },
): Point2D {
	if (!isFinitePoint(pointMm) || !isFinitePoint(originPx) || !Number.isFinite(mmPerPixel) || mmPerPixel <= 0) {
		return { x: Number.NaN, y: Number.NaN };
	}
	return {
		x: originPx.x + pointMm.x / mmPerPixel,
		y: originPx.y + pointMm.y / mmPerPixel,
	};
}

/**
 * Computes physical distance in millimeters between two pixel points using calibrated scale.
 */
export function trgDistanceMm(p1: Point2D, p2: Point2D, mmPerPixel: number): number {
	if (!isFinitePoint(p1) || !isFinitePoint(p2) || !Number.isFinite(mmPerPixel) || mmPerPixel <= 0) {
		return Number.NaN;
	}
	return distance2D(p1, p2) * mmPerPixel;
}

// ---------------------------------------------------------------------------
// Automatic calibration ruler tick detection ported from Oraxis CT 0.4.9 core/trgimage.pyd
// SPDX-License-Identifier: MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk
// License SHA-256: af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5
// ---------------------------------------------------------------------------

const RULER_MIN_SEGMENT_PX = 20;
const RULER_PROFILE_STEP_PX = 0.5;
const RULER_TRANSVERSE_SAMPLES = 31;
const RULER_TRANSVERSE_WIDTH_PX = 5.0;
const RULER_MIN_SERIES_LEN = 12;
const RULER_MAD_SCALE = 1.4826;
const RULER_MAD_EPS = 1e-6;
const RULER_MIN_PROMINENCE = 6.0;
const RULER_PROMINENCE_MAD_MULT = 4.0;
const RULER_PROMINENCE_P90_RATIO = 0.3;
const RULER_MIN_STEP_PX = 2.0;
const RULER_MIN_TICKS = 3;
const RULER_MAX_RESIDUAL_RATIO = 0.25;
const PERCENT_DIVISOR = 100;

export interface TrgRulerImageInput {
	readonly width: number;
	readonly height: number;
	readonly data: TrgPixelBuffer;
	readonly channels?: number | undefined;
}

export type TrgRulerTicksResult =
	| {
			readonly ok: true;
			readonly tickStepPx: number;
			readonly tickCount: number;
			readonly confidence01: number;
			readonly residualMaxRatio: number;
	  }
	| {
			readonly ok: false;
			readonly reasonRu: string;
	  };

interface PeakCandidate {
	readonly index: number;
	readonly value: number;
	readonly prominence: number;
}

interface RulerSeriesFit {
	readonly tickStepPx: number;
	readonly tickCount: number;
	readonly confidence01: number;
	readonly residualMaxRatio: number;
	readonly score: number;
}

function clampCoord(val: number, maxExclusive: number): number {
	if (val <= 0) return 0;
	const maxIdx = maxExclusive - 1;
	return val >= maxIdx ? maxIdx : val;
}

function readPixelLuma(
	data: TrgPixelBuffer,
	width: number,
	channels: 1 | 3 | 4,
	x: number,
	y: number,
): number {
	const offset = (y * width + x) * channels;
	if (channels === 1) {
		return data[offset] ?? 0;
	}
	const r = data[offset] ?? 0;
	const g = data[offset + 1] ?? 0;
	const b = data[offset + 2] ?? 0;
	return 0.299 * r + 0.587 * g + 0.114 * b;
}

function sampleLumaBilinearNearest(
	data: TrgPixelBuffer,
	width: number,
	height: number,
	channels: 1 | 3 | 4,
	x: number,
	y: number,
): number {
	const cx = clampCoord(x, width);
	const cy = clampCoord(y, height);
	const x0 = Math.floor(cx);
	const y0 = Math.floor(cy);
	const x1 = Math.min(width - 1, x0 + 1);
	const y1 = Math.min(height - 1, y0 + 1);
	const fx = cx - x0;
	const fy = cy - y0;

	const v00 = readPixelLuma(data, width, channels, x0, y0);
	const v10 = readPixelLuma(data, width, channels, x1, y0);
	const v01 = readPixelLuma(data, width, channels, x0, y1);
	const v11 = readPixelLuma(data, width, channels, x1, y1);

	const top = v00 + (v10 - v00) * fx;
	const bottom = v01 + (v11 - v01) * fx;
	return top + (bottom - top) * fy;
}

function computeArrayPercentile(values: ArrayLike<number>, qPercent: number): number {
	const n = values.length;
	if (n === 0) return 0;
	const sorted = new Float64Array(n);
	for (let i = 0; i < n; i++) {
		sorted[i] = values[i] ?? 0;
	}
	sorted.sort();
	const pos = ((n - 1) * Math.max(0, Math.min(PERCENT_DIVISOR, qPercent))) / PERCENT_DIVISOR;
	const lo = Math.floor(pos);
	const hi = Math.ceil(pos);
	const frac = pos - lo;
	const vLo = sorted[lo] ?? 0;
	const vHi = sorted[hi] ?? vLo;
	return vLo + (vHi - vLo) * frac;
}

function normalizeProfileTo8BitIfNeeded(profile: Float64Array, data: TrgPixelBuffer): Float64Array {
	if (data instanceof Uint8Array || data instanceof Uint8ClampedArray) {
		return profile;
	}
	const lo = computeArrayPercentile(profile, 0.2);
	const hi = computeArrayPercentile(profile, 99.8);
	const span = hi - lo;
	const out = new Float64Array(profile.length);
	if (!Number.isFinite(span) || span <= 0) {
		return out;
	}
	for (let i = 0; i < profile.length; i++) {
		const norm = ((profile[i] ?? 0) - lo) / span;
		const clamped = norm <= 0 ? 0 : norm >= 1 ? 1 : norm;
		out[i] = Math.round(clamped * 255);
	}
	return out;
}

function binarySearchSorted(sorted: Float64Array, len: number, target: number): number {
	let lo = 0;
	let hi = len;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if ((sorted[mid] ?? 0) < target) {
			lo = mid + 1;
		} else {
			hi = mid;
		}
	}
	return lo;
}

function medianFilter1DNearest(signal: Float64Array, windowSize: number): Float64Array {
	const n = signal.length;
	const out = new Float64Array(n);
	if (n === 0) return out;
	const win = Math.max(1, windowSize | 1);
	const half = win >> 1;
	const sorted = new Float64Array(win);

	for (let j = 0; j < win; j++) {
		const idx = Math.max(0, Math.min(n - 1, j - half));
		sorted[j] = signal[idx] ?? 0;
	}
	sorted.sort();
	out[0] = sorted[half] ?? 0;

	for (let i = 1; i < n; i++) {
		const outIdx = Math.max(0, Math.min(n - 1, i - 1 - half));
		const inIdx = Math.max(0, Math.min(n - 1, i + half));
		const oldVal = signal[outIdx] ?? 0;
		const newVal = signal[inIdx] ?? 0;

		if (oldVal !== newVal) {
			const remPos = Math.min(win - 1, binarySearchSorted(sorted, win, oldVal));
			const insPos = binarySearchSorted(sorted, win, newVal);
			if (insPos > remPos) {
				const target = insPos - 1;
				if (target > remPos) {
					sorted.copyWithin(remPos, remPos + 1, target + 1);
				}
				sorted[target] = newVal;
			} else if (insPos < remPos) {
				sorted.copyWithin(insPos + 1, insPos, remPos);
				sorted[insPos] = newVal;
			} else {
				sorted[remPos] = newVal;
			}
		}
		out[i] = sorted[half] ?? 0;
	}
	return out;
}

function findPeaksWithProminence(
	signal: Float64Array,
	minProminence: number,
	minDistance: number,
): PeakCandidate[] {
	const n = signal.length;
	if (n < 3) return [];

	const rawPeaks: PeakCandidate[] = [];
	let i = 1;
	while (i < n - 1) {
		const prev = signal[i - 1] ?? 0;
		const curr = signal[i] ?? 0;
		const next = signal[i + 1] ?? 0;
		if (curr > prev && curr >= next) {
			let end = i;
			while (end + 1 < n - 1 && (signal[end + 1] ?? 0) === curr) {
				end += 1;
			}
			const afterVal = signal[end + 1] ?? curr;
			if (curr > afterVal) {
				const peakIdx = Math.floor((i + end) * 0.5);
				let leftMin = curr;
				for (let l = peakIdx - 1; l >= 0; l--) {
					const v = signal[l] ?? curr;
					if (v > curr) break;
					if (v < leftMin) leftMin = v;
				}
				let rightMin = curr;
				for (let r = peakIdx + 1; r < n; r++) {
					const v = signal[r] ?? curr;
					if (v > curr) break;
					if (v < rightMin) rightMin = v;
				}
				const prominence = curr - Math.max(leftMin, rightMin);
				if (prominence >= minProminence) {
					rawPeaks.push({ index: peakIdx, value: curr, prominence });
				}
			}
			i = end + 1;
		} else {
			i += 1;
		}
	}

	if (rawPeaks.length === 0) return [];
	if (minDistance <= 1) return rawPeaks;

	// Greedy non-maximum suppression by peak height (matches scipy.signal.find_peaks distance)
	const byHeight = [...rawPeaks].sort((a, b) => b.value - a.value || b.prominence - a.prominence);
	const kept: PeakCandidate[] = [];
	const blocked = new Uint8Array(n);
	for (const candidate of byHeight) {
		if ((blocked[candidate.index] ?? 0) === 1) continue;
		kept.push(candidate);
		const lo = Math.max(0, candidate.index - minDistance + 1);
		const hi = Math.min(n - 1, candidate.index + minDistance - 1);
		for (let j = lo; j <= hi; j++) {
			blocked[j] = 1;
		}
	}

	kept.sort((a, b) => a.index - b.index);
	return kept;
}

function fitLinearRegression(xs: readonly number[], ys: readonly number[]): { slope: number; intercept: number } | null {
	const n = xs.length;
	if (n < 2 || ys.length !== n) return null;
	let sumX = 0;
	let sumY = 0;
	for (let i = 0; i < n; i++) {
		sumX += xs[i] ?? 0;
		sumY += ys[i] ?? 0;
	}
	const meanX = sumX / n;
	const meanY = sumY / n;
	let num = 0;
	let den = 0;
	for (let i = 0; i < n; i++) {
		const dx = (xs[i] ?? 0) - meanX;
		const dy = (ys[i] ?? 0) - meanY;
		num += dx * dy;
		den += dx * dx;
	}
	if (!Number.isFinite(den) || den <= 1e-12) return null;
	const slope = num / den;
	const intercept = meanY - slope * meanX;
	if (!Number.isFinite(slope) || !Number.isFinite(intercept)) return null;
	return { slope, intercept };
}

function evaluateRulerSeries(
	residual: Float64Array,
	stepPx: number,
): RulerSeriesFit | null {
	if (residual.length < RULER_MIN_SERIES_LEN) return null;

	const med = computeArrayPercentile(residual, 50);
	const absDev = new Float64Array(residual.length);
	for (let i = 0; i < residual.length; i++) {
		absDev[i] = Math.abs((residual[i] ?? 0) - med);
	}
	const mad = computeArrayPercentile(absDev, 50) * RULER_MAD_SCALE + RULER_MAD_EPS;
	const prominenceThreshold = Math.max(RULER_MIN_PROMINENCE, RULER_PROMINENCE_MAD_MULT * mad);
	const heightThreshold = med + Math.max(4.0, 3.0 * mad);
	const minDistanceSamples = Math.max(2, Math.floor(stepPx * 1.5));

	// Require peaks to clear both topographic prominence and local baseline height
	// so pure oscillating noise (peak-to-trough ~4*MAD) cannot hallucinate fake ruler ticks.
	const peaks = findPeaksWithProminence(residual, prominenceThreshold, minDistanceSamples)
		.filter((p) => p.value >= heightThreshold);
	if (peaks.length < RULER_MIN_TICKS) return null;

	const prominences = peaks.map((p) => p.prominence);
	const p90 = computeArrayPercentile(prominences, 90);
	const strongPeaks = peaks.filter((p) => p.prominence >= RULER_PROMINENCE_P90_RATIO * p90);
	if (strongPeaks.length < RULER_MIN_TICKS) return null;

	const peakPositionsPx = strongPeaks.map((p) => p.index * RULER_PROFILE_STEP_PX);
	const diffsPx: number[] = [];
	for (let i = 1; i < peakPositionsPx.length; i++) {
		const prev = peakPositionsPx[i - 1] ?? 0;
		const curr = peakPositionsPx[i] ?? 0;
		diffsPx.push(curr - prev);
	}
	const medianStepPx = computeArrayPercentile(diffsPx, 50);
	if (!Number.isFinite(medianStepPx) || medianStepPx < RULER_MIN_STEP_PX) return null;

	const tickOffsets: number[] = [];
	let hasPositiveStep = false;
	for (const d of diffsPx) {
		const k = Math.round(d / medianStepPx);
		if (k >= 1) hasPositiveStep = true;
		tickOffsets.push(k);
	}
	if (!hasPositiveStep) return null;

	const indices: number[] = [0];
	let cumIdx = 0;
	for (const k of tickOffsets) {
		cumIdx += k;
		indices.push(cumIdx);
	}

	const initialFit = fitLinearRegression(indices, peakPositionsPx);
	if (!initialFit || initialFit.slope < RULER_MIN_STEP_PX) return null;

	const inlierIndices: number[] = [];
	const inlierPositionsPx: number[] = [];
	const inlierProminences: number[] = [];
	for (let i = 0; i < peakPositionsPx.length; i++) {
		const idxVal = indices[i] ?? 0;
		const posPx = peakPositionsPx[i] ?? 0;
		const predicted = initialFit.intercept + initialFit.slope * idxVal;
		const ratio = Math.abs(posPx - predicted) / initialFit.slope;
		if (ratio <= RULER_MAX_RESIDUAL_RATIO) {
			inlierIndices.push(idxVal);
			inlierPositionsPx.push(posPx);
			inlierProminences.push(strongPeaks[i]?.prominence ?? 0);
		}
	}
	if (inlierPositionsPx.length < RULER_MIN_TICKS) return null;

	const finalFit = fitLinearRegression(inlierIndices, inlierPositionsPx);
	if (!finalFit || finalFit.slope < RULER_MIN_STEP_PX) return null;

	let maxResidualRatio = 0;
	for (let i = 0; i < inlierPositionsPx.length; i++) {
		const idxVal = inlierIndices[i] ?? 0;
		const posPx = inlierPositionsPx[i] ?? 0;
		const predicted = finalFit.intercept + finalFit.slope * idxVal;
		const ratio = Math.abs(posPx - predicted) / finalFit.slope;
		if (ratio > maxResidualRatio) maxResidualRatio = ratio;
	}
	if (!Number.isFinite(maxResidualRatio) || maxResidualRatio > RULER_MAX_RESIDUAL_RATIO) {
		return null;
	}

	const inlierRatio = inlierPositionsPx.length / strongPeaks.length;
	const regularityScore = Math.max(0, Math.min(1, 1 - maxResidualRatio / RULER_MAX_RESIDUAL_RATIO));
	const countFactor = Math.max(0, Math.min(1, (inlierPositionsPx.length - 2) / 6));
	const medianProm = computeArrayPercentile(inlierProminences, 50);
	const snrFactor = Math.max(0, Math.min(1, (medianProm / mad - RULER_PROMINENCE_MAD_MULT) / 8));
	const confidence01 = Number(
		Math.max(0, Math.min(1, 0.35 * inlierRatio + 0.35 * regularityScore + 0.2 * countFactor + 0.1 * snrFactor)).toFixed(4),
	);

	// Prefer more regular ticks with finer step consistency
	const score = inlierPositionsPx.length * (0.5 + 0.5 * confidence01) - maxResidualRatio;

	return {
		tickStepPx: Number(finalFit.slope.toFixed(4)),
		tickCount: inlierPositionsPx.length,
		confidence01,
		residualMaxRatio: Number(maxResidualRatio.toFixed(4)),
		score,
	};
}

/**
 * Automatically detects calibration ruler tick spacing along segment `[pointA, pointB]`
 * on a 2D TRG image using transverse averaging, 1D median background subtraction,
 * dual-polarity peak prominence detection, and linear tick-index regression.
 */
export function detectTrgRulerTicks(
	image: TrgRulerImageInput,
	pointA: Point2D,
	pointB: Point2D,
): TrgRulerTicksResult {
	if (
		!Number.isInteger(image.width) ||
		!Number.isInteger(image.height) ||
		image.width < 2 ||
		image.height < 2
	) {
		return {
			ok: false,
			reasonRu: "Некорректные размеры снимка для поиска делений линейки.",
		};
	}

	const channels = resolveValidatedChannels(image.channels);
	if (channels === null) {
		return {
			ok: false,
			reasonRu: "Формат пикселей снимка не поддерживается для поиска делений.",
		};
	}

	const expectedLength = image.width * image.height * channels;
	if (image.data.length < expectedLength) {
		return {
			ok: false,
			reasonRu: "Данные снимка повреждены или обрезаны — не удалось прочитать линейку.",
		};
	}

	if (!isFinitePoint(pointA) || !isFinitePoint(pointB)) {
		return {
			ok: false,
			reasonRu: "Координаты отрезка линейки заданы некорректно.",
		};
	}

	const dx = pointB.x - pointA.x;
	const dy = pointB.y - pointA.y;
	const lengthPx = Math.hypot(dx, dy);
	if (!Number.isFinite(lengthPx) || lengthPx < RULER_MIN_SEGMENT_PX) {
		return {
			ok: false,
			reasonRu: "Отрезок слишком короткий — отметьте минимум 20 пикселей вдоль линейки.",
		};
	}

	const ux = dx / lengthPx;
	const uy = dy / lengthPx;
	const nx = -uy;
	const ny = ux;

	const sampleCount = Math.floor((lengthPx + RULER_MAD_EPS) / RULER_PROFILE_STEP_PX) + 1;
	const rawProfile = new Float64Array(sampleCount);
	const halfWidth = RULER_TRANSVERSE_WIDTH_PX * 0.5;
	const transverseDenom = RULER_TRANSVERSE_SAMPLES - 1;

	for (let i = 0; i < sampleCount; i++) {
		const s = i * RULER_PROFILE_STEP_PX;
		const baseX = pointA.x + ux * s;
		const baseY = pointA.y + uy * s;
		let sum = 0;
		for (let j = 0; j < RULER_TRANSVERSE_SAMPLES; j++) {
			const t = -halfWidth + (j / transverseDenom) * RULER_TRANSVERSE_WIDTH_PX;
			sum += sampleLumaBilinearNearest(
				image.data,
				image.width,
				image.height,
				channels,
				baseX + nx * t,
				baseY + ny * t,
			);
		}
		rawProfile[i] = sum / RULER_TRANSVERSE_SAMPLES;
	}

	const profile = normalizeProfileTo8BitIfNeeded(rawProfile, image.data);
	const medianWindow = Math.max(9, Math.floor(profile.length / 5.0)) | 1;
	const background = medianFilter1DNearest(profile, medianWindow);

	const lightResidual = new Float64Array(profile.length);
	const darkResidual = new Float64Array(profile.length);
	for (let i = 0; i < profile.length; i++) {
		const diff = (profile[i] ?? 0) - (background[i] ?? 0);
		lightResidual[i] = diff;
		darkResidual[i] = -diff;
	}

	const stepMin = Math.max(4.0, lengthPx * 0.03);
	const stepMax = Math.min(45.0, Math.max(6.0, lengthPx / 12.0));
	const candidateSteps: number[] = [];
	const stepDelta = Math.max(1.0, (stepMax - stepMin) / 6);
	for (let s = stepMin; s <= stepMax + 1e-6; s += stepDelta) {
		candidateSteps.push(s);
	}
	if (candidateSteps.length === 0) {
		candidateSteps.push(stepMin);
	}

	let best: RulerSeriesFit | null = null;
	for (const residual of [darkResidual, lightResidual]) {
		for (const stepCandidate of candidateSteps) {
			const fit = evaluateRulerSeries(residual, stepCandidate);
			if (fit !== null && (best === null || fit.score > best.score)) {
				best = fit;
			}
		}
	}

	if (best === null) {
		return {
			ok: false,
			reasonRu: "Не удалось уверенно найти деления линейки. Проведите отрезок ровно вдоль рисок и увеличьте его длину.",
		};
	}

	return {
		ok: true,
		tickStepPx: best.tickStepPx,
		tickCount: best.tickCount,
		confidence01: best.confidence01,
		residualMaxRatio: best.residualMaxRatio,
	};
}
