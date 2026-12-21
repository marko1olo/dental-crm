/**
 * trgImageCalibration.ts — Валидация и калибровка 2D ТРГ по линейке.
 *
 * Чистый модуль без DOM и внешних зависимостей:
 * - Проверяет пригодность 2D-снимка ТРГ (минимальное разрешение, ориентация, пиксельные данные).
 * - Вычисляет масштаб `mmPerPixel` по двум точкам эталонной линейки (0,5–400 мм)
 *   поверх существующего SSOT `computeCalibration` из `radiologyMeasurementMath.ts`.
 * - Защищает от слишком близких точек линейки, NaN/Infinity и нереалистичного масштаба.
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
