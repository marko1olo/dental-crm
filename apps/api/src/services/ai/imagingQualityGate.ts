import sharp from "sharp";
import {
	type ImagingConfidenceActionTier,
	type ImagingQualityGateResult,
	type ImagingQualityStatus,
	imagingQualityGateResultSchema,
} from "@dental/shared";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("imagingQualityGate");

const DEFAULT_MIN_WIDTH_PX = 240;
const DEFAULT_MIN_HEIGHT_PX = 180;
const DEFAULT_SHARPNESS_MIN_VAR = 35;

const MIRROR_INTRAORAL_ANGLES = new Set([
	"upper_occlusal",
	"lower_occlusal",
	"lateral_left",
	"lateral_right",
]);

export interface AttentionBoundingBoxNormalized {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

export interface AssessImagingQualityOptions {
	readonly minWidthPx?: number | undefined;
	readonly minHeightPx?: number | undefined;
	readonly sharpnessMinVar?: number | undefined;
	readonly angle?: string | undefined;
	readonly isIntraoralMirror?: boolean | undefined;
	readonly confidence?: number | undefined;
	readonly attentionBoxes?: ReadonlyArray<AttentionBoundingBoxNormalized> | undefined;
}

export function resolveConfidenceActionTier(
	confidence: number | undefined,
): ImagingConfidenceActionTier {
	const value =
		confidence === undefined || Number.isNaN(confidence)
			? 0.9
			: Math.max(0, Math.min(1, confidence));
	if (value >= 0.85) return "auto_silent";
	if (value >= 0.55) return "soft_clarify";
	return "no_markup";
}

function decodeImageInputToBuffer(input: Buffer | string): Buffer {
	if (Buffer.isBuffer(input)) {
		return input;
	}
	const trimmed = input.trim();
	const commaIdx = trimmed.indexOf(",");
	const base64Body =
		trimmed.startsWith("data:") && commaIdx > 0
			? trimmed.slice(commaIdx + 1)
			: trimmed;
	return Buffer.from(base64Body, "base64");
}

/**
 * Вычисляет дискретную дисперсию 3x3 лапласиана по одноканальному массиву яркости.
 * Работает детерминированно без сетевых вызовов и GPU (~2-5 мс на 256px кадре).
 */
function computeLaplacianVariance(
	pixels: Uint8Array,
	width: number,
	height: number,
): number {
	if (width < 3 || height < 3) {
		return 0;
	}
	let count = 0;
	let sum = 0;
	let sumSq = 0;
	for (let y = 1; y < height - 1; y++) {
		const rowOffset = y * width;
		for (let x = 1; x < width - 1; x++) {
			const idx = rowOffset + x;
			const center = pixels[idx] ?? 0;
			const top = pixels[idx - width] ?? 0;
			const bottom = pixels[idx + width] ?? 0;
			const left = pixels[idx - 1] ?? 0;
			const right = pixels[idx + 1] ?? 0;
			const lap = top + bottom + left + right - 4 * center;
			sum += lap;
			sumSq += lap * lap;
			count += 1;
		}
	}
	if (count === 0) {
		return 0;
	}
	const mean = sum / count;
	const variance = sumSq / count - mean * mean;
	return Number(Math.max(0, variance).toFixed(2));
}

function computeExposureMetrics(pixels: Uint8Array): {
	readonly darkClipRatio: number;
	readonly brightClipRatio: number;
	readonly meanLuminance: number;
} {
	if (pixels.length === 0) {
		return { darkClipRatio: 1, brightClipRatio: 0, meanLuminance: 0 };
	}
	let dark = 0;
	let bright = 0;
	let totalLum = 0;
	for (let i = 0; i < pixels.length; i++) {
		const px = pixels[i] ?? 0;
		totalLum += px;
		if (px <= 3) dark += 1;
		if (px >= 252) bright += 1;
	}
	const n = pixels.length;
	return {
		darkClipRatio: Number((dark / n).toFixed(4)),
		brightClipRatio: Number((bright / n).toFixed(4)),
		meanLuminance: totalLum / n,
	};
}

/**
 * Пассивный входной контроль качества рентгеновского и фотопротокольного снимка:
 * - резкость (дисперсия лапласиана)
 * - недосвет / пересвет (клиппинг экспозиции)
 * - обрезание верхушки корня по границам внимания (y < 0.02 или y + h > 0.98)
 * - зеркальный внутриротовой ракурс (isMirroredThroughMirror)
 * - пороги уверенности (auto_silent / soft_clarify / no_markup)
 * При норме (`qualityStatus === "good"`) возвращает `badgeTextRu: null` (0px шума в интерфейсе).
 */
export async function assessImagingQuality(
	input: Buffer | string,
	options: AssessImagingQualityOptions = {},
): Promise<ImagingQualityGateResult> {
	const minWidthPx = options.minWidthPx ?? DEFAULT_MIN_WIDTH_PX;
	const minHeightPx = options.minHeightPx ?? DEFAULT_MIN_HEIGHT_PX;
	const sharpnessMinVar = options.sharpnessMinVar ?? DEFAULT_SHARPNESS_MIN_VAR;
	const confidenceTier = resolveConfidenceActionTier(options.confidence);
	const isMirroredThroughMirror =
		Boolean(options.isIntraoralMirror) ||
		(options.angle !== undefined && MIRROR_INTRAORAL_ANGLES.has(options.angle));
	const apexCropped =
		options.attentionBoxes?.some(
			(box) => box.y < 0.02 || box.y + box.height > 0.98,
		) ?? false;

	const buffer = decodeImageInputToBuffer(input);
	if (buffer.length < 32) {
		return imagingQualityGateResultSchema.parse({
			passed: false,
			qualityStatus: "retake_recommended",
			confidenceTier,
			sharpnessLaplacianVar: 0,
			darkClipRatio: 1,
			brightClipRatio: 0,
			apexCropped,
			isMirroredThroughMirror,
			widthPx: 0,
			heightPx: 0,
			reasons: ["IMAGE_TOO_SMALL"],
			badgeTextRu: "Файл снимка повреждён или пуст. Повторите загрузку.",
			recommendationRu: "Загрузите полноценный снимок перед проведением диагностики.",
		});
	}

	const metadata = await sharp(buffer).metadata();
	const widthPx = metadata.width ?? 0;
	const heightPx = metadata.height ?? 0;

	const { data, info } = await sharp(buffer)
		.greyscale()
		.resize({
			width: 256,
			height: 256,
			fit: "inside",
			withoutEnlargement: true,
		})
		.raw()
		.toBuffer({ resolveWithObject: true });

	const pixels = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
	const sharpnessLaplacianVar = computeLaplacianVariance(
		pixels,
		info.width,
		info.height,
	);
	const { darkClipRatio, brightClipRatio, meanLuminance } =
		computeExposureMetrics(pixels);

	const reasons: Array<ImagingQualityGateResult["reasons"][number]> = [];
	if (widthPx < minWidthPx || heightPx < minHeightPx) {
		reasons.push("IMAGE_TOO_SMALL");
	}
	if (sharpnessLaplacianVar < sharpnessMinVar) {
		reasons.push("LOW_SHARPNESS");
	}
	if (darkClipRatio >= 0.55 || (darkClipRatio >= 0.42 && meanLuminance < 45)) {
		reasons.push("UNDEREXPOSED");
	}
	if (brightClipRatio >= 0.35 || (brightClipRatio >= 0.25 && meanLuminance > 220)) {
		reasons.push("OVEREXPOSED");
	}
	if (apexCropped) {
		reasons.push("APEX_CROPPED");
	}

	const defectReasons = reasons;
	let qualityStatus: ImagingQualityStatus = "good";
	if (
		defectReasons.includes("IMAGE_TOO_SMALL") ||
		defectReasons.length >= 2 ||
		(defectReasons.includes("LOW_SHARPNESS") &&
			sharpnessLaplacianVar < sharpnessMinVar * 0.5) ||
		darkClipRatio > 0.72 ||
		brightClipRatio > 0.55
	) {
		qualityStatus = "retake_recommended";
	} else if (defectReasons.length === 1) {
		qualityStatus = "warn";
	}

	const allReasons: Array<ImagingQualityGateResult["reasons"][number]> =
		isMirroredThroughMirror ? [...defectReasons, "MIRRORED_VIEW"] : defectReasons;

	let badgeTextRu: string | null = null;
	let recommendationRu: string | null = null;

	if (qualityStatus !== "good") {
		if (defectReasons.includes("APEX_CROPPED")) {
			badgeTextRu = "Верхушка корня на границе кадра — рекомендуется повторный снимок";
			recommendationRu =
				"Перепозиционируйте датчик для полного захвата периапикальной области.";
		} else if (defectReasons.includes("LOW_SHARPNESS")) {
			badgeTextRu = "Снимок размыт — возможна неточность разметки";
			recommendationRu =
				"При возможности переснимите с фиксацией пациента или проверьте вручную.";
		} else if (defectReasons.includes("UNDEREXPOSED")) {
			badgeTextRu = "Снимок слишком тёмный (недосвет)";
			recommendationRu =
				"Увеличьте выдержку или скорректируйте экспозицию перед повторным снимком.";
		} else if (defectReasons.includes("OVEREXPOSED")) {
			badgeTextRu = "Снимок пересвечен — детали эмали и кости сглажены";
			recommendationRu =
				"Снизьте экспозицию при повторной съёмке для точной оценки твёрдых тканей.";
		} else {
			badgeTextRu = "Низкое разрешение снимка";
			recommendationRu =
				"Загрузите снимок в полном разрешении для надёжного клинического чтения.";
		}
	}

	return imagingQualityGateResultSchema.parse({
		passed: qualityStatus !== "retake_recommended",
		qualityStatus,
		confidenceTier,
		sharpnessLaplacianVar,
		darkClipRatio,
		brightClipRatio,
		apexCropped,
		isMirroredThroughMirror,
		widthPx,
		heightPx,
		reasons: allReasons,
		badgeTextRu,
		recommendationRu,
	});
}

/**
 * Безопасная обёртка для маршрутов: не блокирует ответ врача при повреждённом заголовке буфера.
 */
export async function assessImagingQualitySafe(
	input: Buffer | string,
	options: AssessImagingQualityOptions = {},
): Promise<ImagingQualityGateResult | null> {
	try {
		return await assessImagingQuality(input, options);
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err) },
			"ImagingQualityGate failed gracefully",
		);
		return null;
	}
}
