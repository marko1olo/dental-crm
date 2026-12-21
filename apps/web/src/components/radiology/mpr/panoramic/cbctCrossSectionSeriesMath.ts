/**
 * cbctCrossSectionSeriesMath.ts — Боевой SSOT математики серии поперечных срезов
 * (кросс-секций) вдоль панорамной дуги КЛКТ (мм).
 *
 * Strict TypeScript: без `any`, без `!`, без тихих `catch`.
 */

export type Vec2 = readonly [number, number];

/** Параметры серии поперечных срезов вдоль панорамной дуги (мм). */
export interface PanoCrossSectionSeriesConfig {
	/** Шаг между соседними кросс-секциями (1, 2 или 3 мм). */
	readonly crossStepMm: number;
	/** Число одновременно показываемых срезов (3, 5, 7 или 9). */
	readonly crossCount: number;
	/** Толщина каждого поперечного среза (0 = одиночный срез). */
	readonly crossThickMm: number;
	/** Физическая ширина окна кросс-секции (обычно 25..45 мм). */
	readonly crossWidthMm: number;
	/** Позиция центрального среза вдоль дуги (мм) или null для автоследования за курсором. */
	readonly arcPositionMm: number | null;
	/** Поперечное смещение дуги (мм). */
	readonly offsetMm: number;
}

export const PANO_CROSS_STEP_PRESETS_MM = [1, 2, 3] as const;
export const PANO_CROSS_COUNT_PRESETS = [3, 5, 7, 9] as const;
export const PANO_CROSS_THICK_PRESETS_MM = [0, 1, 2] as const;
export const PANO_CROSS_WIDTH_PRESETS_MM = [25, 35, 45] as const;

export const PANO_CROSS_OFFSET_MIN_MM = -5;
export const PANO_CROSS_OFFSET_MAX_MM = 5;
export const PANO_CROSS_OFFSET_STEP_MM = 0.5;

export const DEFAULT_PANO_CROSS_SECTION_CONFIG: PanoCrossSectionSeriesConfig = {
	crossStepMm: 1,
	crossCount: 5,
	crossThickMm: 0,
	crossWidthMm: 35,
	arcPositionMm: null,
	offsetMm: 0,
};

/**
 * Вычисляет физические позиции (в мм вдоль дуги) для серии поперечных срезов
 * вокруг центральной точки `centerArcMm` с учётом `crossStepMm` и `crossCount`.
 */
export function computeCrossSectionArcPositionsMm(
	centerArcMm: number,
	totalArcLengthMm: number,
	config: PanoCrossSectionSeriesConfig,
): number[] {
	if (!Number.isFinite(centerArcMm) || !Number.isFinite(totalArcLengthMm) || totalArcLengthMm <= 0) {
		return [];
	}
	const rawCount = Number.isFinite(config.crossCount)
		? config.crossCount
		: DEFAULT_PANO_CROSS_SECTION_CONFIG.crossCount;
	const rawStep = Number.isFinite(config.crossStepMm)
		? config.crossStepMm
		: DEFAULT_PANO_CROSS_SECTION_CONFIG.crossStepMm;
	const count = Math.max(1, Math.min(25, Math.floor(rawCount)));
	const step = Math.max(0.25, rawStep);
	const half = Math.floor((count - 1) / 2);
	const positions: number[] = [];
	for (let idx = 0; idx < count; idx++) {
		const offset = (idx - half) * step;
		const raw = centerArcMm + offset;
		const clamped = Math.max(0, Math.min(totalArcLengthMm, raw));
		positions.push(Number(clamped.toFixed(3)));
	}
	return positions;
}

/** Локальный репер вдоль 2D-дуги челюсти для построения перпендикулярных кросс-секций. */
export interface PanoArchFrame2D {
	readonly arcMm: number;
	readonly centerMm: Vec2;
	readonly tangentUnit: Vec2;
	readonly buccalNormalUnit: Vec2;
}

/**
 * Вычисляет положение, касательную и букко-лингвальную нормаль на ломаной дуги `archPointsMm`
 * на заданной дистанции `arcMm` (мм) от начала дуги.
 */
export function samplePanoArchFrameAtArc(
	archPointsMm: readonly Vec2[],
	arcMm: number,
): PanoArchFrame2D | null {
	if (archPointsMm.length < 2 || !Number.isFinite(arcMm)) return null;
	let remaining = Math.max(0, arcMm);

	for (let i = 0; i < archPointsMm.length - 1; i++) {
		const a = archPointsMm[i];
		const b = archPointsMm[i + 1];
		if (!a || !b) continue;
		const dx = b[0] - a[0];
		const dy = b[1] - a[1];
		const segLen = Math.hypot(dx, dy);
		if (!Number.isFinite(segLen) || segLen < 1e-6) continue;

		if (remaining <= segLen || i === archPointsMm.length - 2) {
			const t = Math.max(0, Math.min(1, remaining / segLen));
			const tx = dx / segLen;
			const ty = dy / segLen;
			return {
				arcMm: Math.max(0, arcMm),
				centerMm: [a[0] + dx * t, a[1] + dy * t],
				tangentUnit: [tx, ty],
				buccalNormalUnit: [-ty, tx],
			};
		}
		remaining -= segLen;
	}
	return null;
}

/** Ограничивает поперечное смещение дуги в безопасный рабочий диапазон клиники. */
export function clampCrossSectionOffsetMm(offsetMm: number): number {
	if (!Number.isFinite(offsetMm)) return 0;
	const clamped = Math.max(PANO_CROSS_OFFSET_MIN_MM, Math.min(PANO_CROSS_OFFSET_MAX_MM, offsetMm));
	return Number(clamped.toFixed(1));
}

/** Короткая подпись позиции вдоль дуги для интерфейса (например `28,5`). */
export function formatArcPositionRu(positionMm: number): string {
	if (!Number.isFinite(positionMm)) return "0";
	const rounded = Number(positionMm.toFixed(1));
	return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace(".", ",");
}
