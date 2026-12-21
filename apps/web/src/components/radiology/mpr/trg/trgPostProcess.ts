/**
 * trgPostProcess.ts — Полихроматическая передаточная LUT, 2D edge-preserving денойз,
 * мягкий unsharp mask и перцентильная автоэкспозиция для ТРГ из КЛКТ.
 *
 * Цель: плёночно-чёткое рентгенологическое изображение без молочной дымки мягких тканей,
 * без шумового фона вокруг головы и без белых клякс от коронок/металла.
 * Все scratch-буферы переиспользуются и освобождаются через `releaseTrgPostProcessScratchBuffers()`.
 */

import { computeAdaptiveTissueLevels } from "../cbctHistogramLevels";

export const TRG_LUT_MIN_HU = -1024;
export const TRG_LUT_MAX_HU = 4095;
export const TRG_LUT_LENGTH = TRG_LUT_MAX_HU - TRG_LUT_MIN_HU + 1;

const TRG_MAX_POST_SCRATCH_PIXELS = 640 * 640;
const TRG_HIST_BINS = 512;
const TRG_MAX_LUT_SHIFTS_PER_VOL = 4;
const TRG_ADAPTIVE_MAX_SAMPLES = 120_000;

export interface TrgTransferLutInfo {
	/** Предвычисленная монотонная LUT весов ослабления `w(HU)` для `hu ∈ [-1024..4095]`. */
	readonly lut: Float32Array;
	/** Фактический порог отсечения воздуха (в HU), ниже которого `w(HU) === 0`. */
	readonly airCutoffHu: number;
	/** Порог начала мягких тканей (HU). */
	readonly softStartHu: number;
	/** Пик мягких тканей (HU). */
	readonly softPeakHu: number;
	/** Начало костной ткани (HU). */
	readonly boneStartHu: number;
	/** Порог кортикали/эмали (HU). */
	readonly corticalHu: number;
	/** Начало мягкого насыщения металла (HU). */
	readonly metalSoftHu: number;
	/** Используется для оценки `max` возможного веса одного вокселя. */
	readonly maxWeight: number;
}

export type TrgRenderPreset = "balanced" | "bone" | "soft_profile";

export interface TrgPresetToneConfig {
	readonly id: TrgRenderPreset;
	readonly labelRu: string;
	readonly denoiseLat: number;
	readonly denoiseAp: number;
	readonly sharpenLat: number;
	readonly sharpenAp: number;
	readonly coringLat: number;
	readonly coringAp: number;
	readonly localContrastMix: number;
	readonly localContrastMixAp: number;
	readonly wedgeToeBoost: number;
	readonly wedgeToeKnee: number;
	readonly shoulderStart: number;
	readonly shoulderMaxOut: number;
	readonly shoulderStartAp: number;
	readonly shoulderMaxOutAp: number;
	readonly filmKLat: number;
	readonly filmKAp: number;
	readonly apDarkDeepen: number;
	readonly apDestripeStrength: number;
	readonly apDestripeCapFrac: number;
	readonly apHlKneeStartP98: number;
	readonly apHlKneeSoftP98: number;
	readonly apEqKneeP98: number;
	readonly apEqHeadP98: number;
	readonly apEqStrength: number;
	readonly apEqDetailBoost: number;
	readonly apFovFeatherRad: number;
}

export const TRG_PRESET_CONFIGS: Readonly<Record<TrgRenderPreset, TrgPresetToneConfig>> = {
	balanced: {
		id: "balanced",
		labelRu: "Сбалансированный",
		denoiseLat: 0.70,
		denoiseAp: 0.74,
		sharpenLat: 0.86,
		sharpenAp: 1.02,
		coringLat: 0.017,
		coringAp: 0.022,
		localContrastMix: 0.10,
		localContrastMixAp: 0.28,
		wedgeToeBoost: 0.115,
		wedgeToeKnee: 0.15,
		shoulderStart: 0.76,
		shoulderMaxOut: 0.985,
		shoulderStartAp: 0.74,
		shoulderMaxOutAp: 0.92,
		filmKLat: 1.04,
		filmKAp: 0.86,
		apDarkDeepen: 0.28,
		apDestripeStrength: 0.95,
		apDestripeCapFrac: 0.22,
		apHlKneeStartP98: 0.84,
		apHlKneeSoftP98: 0.18,
		apEqKneeP98: 0.62,
		apEqHeadP98: 0.16,
		apEqStrength: 0.95,
		apEqDetailBoost: 1.15,
		apFovFeatherRad: 12,
	},
	bone: {
		id: "bone",
		labelRu: "Кость и корни",
		denoiseLat: 0.64,
		denoiseAp: 0.68,
		sharpenLat: 1.10,
		sharpenAp: 1.16,
		coringLat: 0.019,
		coringAp: 0.021,
		localContrastMix: 0.20,
		localContrastMixAp: 0.36,
		wedgeToeBoost: 0.06,
		wedgeToeKnee: 0.13,
		shoulderStart: 0.78,
		shoulderMaxOut: 0.99,
		shoulderStartAp: 0.76,
		shoulderMaxOutAp: 0.94,
		filmKLat: 0.96,
		filmKAp: 0.82,
		apDarkDeepen: 0.29,
		apDestripeStrength: 0.94,
		apDestripeCapFrac: 0.22,
		apHlKneeStartP98: 0.86,
		apHlKneeSoftP98: 0.22,
		apEqKneeP98: 0.64,
		apEqHeadP98: 0.18,
		apEqStrength: 0.92,
		apEqDetailBoost: 1.25,
		apFovFeatherRad: 12,
	},
	soft_profile: {
		id: "soft_profile",
		labelRu: "Мягкий профиль",
		denoiseLat: 0.74,
		denoiseAp: 0.76,
		sharpenLat: 0.62,
		sharpenAp: 0.78,
		coringLat: 0.018,
		coringAp: 0.023,
		localContrastMix: 0.04,
		localContrastMixAp: 0.20,
		wedgeToeBoost: 0.155,
		wedgeToeKnee: 0.18,
		shoulderStart: 0.74,
		shoulderMaxOut: 0.975,
		shoulderStartAp: 0.72,
		shoulderMaxOutAp: 0.90,
		filmKLat: 1.08,
		filmKAp: 0.90,
		apDarkDeepen: 0.20,
		apDestripeStrength: 0.95,
		apDestripeCapFrac: 0.22,
		apHlKneeStartP98: 0.82,
		apHlKneeSoftP98: 0.16,
		apEqKneeP98: 0.60,
		apEqHeadP98: 0.16,
		apEqStrength: 0.95,
		apEqDetailBoost: 0.85,
		apFovFeatherRad: 12,
	},
};

export function resolveTrgPresetConfig(preset: TrgRenderPreset | undefined): TrgPresetToneConfig {
	if (preset === "bone" || preset === "soft_profile") {
		return TRG_PRESET_CONFIGS[preset];
	}
	return TRG_PRESET_CONFIGS.balanced;
}

export interface TrgPostProcessOptions {
	readonly view: "right" | "left" | "ap";
	readonly preset?: TrgRenderPreset | undefined;
	readonly denoiseStrength?: number | undefined;
	readonly sharpenStrength?: number | undefined;
}

export interface TrgPostProcessResult {
	readonly data: Float32Array;
	readonly maxVal: number;
	/** Нижняя опорная точка (перцентиль p2 непустых пикселей) для мягкого отсечения дымки. */
	readonly p2: number;
	/** 5-й перцентиль непустых пикселей. */
	readonly p5: number;
	/** Медиана непустых пикселей. */
	readonly p50: number;
	/** 95-й перцентиль непустых пикселей. */
	readonly p95: number;
	/** 98-й перцентиль непустых пикселей. */
	readonly p98: number;
	/** 99.5-й перцентиль непустых пикселей. */
	readonly p995: number;
	/** Число непустых пикселей внутри тела (> порога шума). */
	readonly tissuePixelCount: number;
}

let trgLutCache = new WeakMap<Int16Array, Map<number, TrgTransferLutInfo>>();
let trgDefaultLut: TrgTransferLutInfo | null = null;
let trgDenoiseScratch: Float32Array | null = null;
let trgOutScratch: Float32Array | null = null;
let trgBoxTmpScratch: Float32Array | null = null;
let trgDestripeLowScratch: Float32Array | null = null;
let trgDestripeCntScratch: Uint16Array | null = null;
let trgMaskScratch: Float32Array | null = null;
const trgHistScratch = new Uint32Array(TRG_HIST_BINS);

function clamp(v: number, lo: number, hi: number): number {
	return v < lo ? lo : v > hi ? hi : v;
}

/** Smooth cubic Hermite interpolation (`smoothstep`) in `[0..1]`. */
function smoothstep01(t: number): number {
	const c = clamp(t, 0, 1);
	return c * c * (3 - 2 * c);
}

/**
 * Fast O(W*H) separable 2D box blur with selectable edge clamping or zero-padding.
 * Writes horizontally into `tmp` and vertically into `dst` without allocating.
 */
function boxBlur2DInto(
	src: Float32Array,
	tmp: Float32Array,
	dst: Float32Array,
	width: number,
	height: number,
	radius: number,
	padZero: boolean,
): void {
	const winLen = radius * 2 + 1;
	const invWinLen = 1 / winLen;
	for (let y = 0; y < height; y++) {
		const rowOff = y * width;
		let sum = 0;
		for (let x = -radius; x <= radius; x++) {
			if (x < 0 || x >= width) {
				if (!padZero) {
					const cx = x < 0 ? 0 : width - 1;
					sum += src[rowOff + cx] ?? 0;
				}
			} else {
				sum += src[rowOff + x] ?? 0;
			}
		}
		for (let x = 0; x < width; x++) {
			tmp[rowOff + x] = sum * invWinLen;
			const ax = x + radius + 1;
			const sx = x - radius;
			const addV = ax >= width
				? (padZero ? 0 : (src[rowOff + width - 1] ?? 0))
				: (src[rowOff + ax] ?? 0);
			const subV = sx < 0
				? (padZero ? 0 : (src[rowOff] ?? 0))
				: (src[rowOff + sx] ?? 0);
			sum += addV - subV;
		}
	}
	for (let x = 0; x < width; x++) {
		let sum = 0;
		for (let y = -radius; y <= radius; y++) {
			if (y < 0 || y >= height) {
				if (!padZero) {
					const cy = y < 0 ? 0 : height - 1;
					sum += tmp[cy * width + x] ?? 0;
				}
			} else {
				sum += tmp[y * width + x] ?? 0;
			}
		}
		for (let y = 0; y < height; y++) {
			dst[y * width + x] = sum * invWinLen;
			const ay = y + radius + 1;
			const sy = y - radius;
			const addV = ay >= height
				? (padZero ? 0 : (tmp[(height - 1) * width + x] ?? 0))
				: (tmp[ay * width + x] ?? 0);
			const subV = sy < 0
				? (padZero ? 0 : (tmp[x] ?? 0))
				: (tmp[sy * width + x] ?? 0);
			sum += addV - subV;
		}
	}
}

/**
 * Вычисляет узлы монотонной полихроматической передаточной функции `w(HU)`.
 *
 * Физика:
 * - Воздух ниже `airCutoffHu` (`~ -660..-580 HU`) строго `0` (чистый чёрный фон и тёмные пазухи).
 * - Мягкие ткани (`-250..+150 HU`) получают слабый вес (`~0.04..0.15`), сохраняя читаемый
 *   профиль кожи (`Pog'`, `Ls`, `Li`, `E-line`) без молочной заливки костей.
 * - Трабекулярная кость (`+250..+750 HU`) и кортикал/эмаль (`+750..+2350 HU`) получают
 *   основной контраст.
 * - Металл/коронки (`> +2450 HU`) мягко насыщаются, не взрывая кадр в белые кляксы.
 */
function buildTransferLutFromAnchors(
	airCutoffHu: number,
	softStartHu: number,
	softPeakHu: number,
	boneStartHu: number,
	trabecularTopHu: number,
	corticalTopHu: number,
	enamelTopHu: number,
	metalClipHu: number,
): TrgTransferLutInfo {
	const lut = new Float32Array(TRG_LUT_LENGTH);

	const wSoftStart = 0.125;
	const wSoftPeak = 0.23;
	const wBoneStart = 0.36;
	const wTrabecular = 1.0;
	const wCortical = 2.18;
	const wEnamel = 2.6;
	const wMetalMax = 2.74;

	const sSoftStart = Math.max(airCutoffHu + 80, softStartHu);
	const sSoftPeak = Math.max(sSoftStart + 80, softPeakHu);
	const sBoneStart = Math.max(sSoftPeak + 80, boneStartHu);
	const sTrab = Math.max(sBoneStart + 120, trabecularTopHu);
	const sCort = Math.max(sTrab + 200, corticalTopHu);
	const sEnamel = Math.max(sCort + 200, enamelTopHu);
	const sMetal = Math.max(sEnamel + 200, metalClipHu);

	for (let i = 0; i < TRG_LUT_LENGTH; i++) {
		const hu = TRG_LUT_MIN_HU + i;
		let w = 0;
		if (hu <= airCutoffHu) {
			w = 0;
		} else if (hu < sSoftStart) {
			const t = (hu - airCutoffHu) / (sSoftStart - airCutoffHu);
			// Soft power onset anchored to Oraxis skin threshold keeps nose/lips crisp without air haze
			w = wSoftStart * (t ** 1.35);
		} else if (hu < sSoftPeak) {
			const t = (hu - sSoftStart) / (sSoftPeak - sSoftStart);
			w = wSoftStart + (wSoftPeak - wSoftStart) * t;
		} else if (hu < sBoneStart) {
			const t = (hu - sSoftPeak) / (sBoneStart - sSoftPeak);
			w = wSoftPeak + (wBoneStart - wSoftPeak) * smoothstep01(t);
		} else if (hu < sTrab) {
			const t = (hu - sBoneStart) / (sTrab - sBoneStart);
			w = wBoneStart + (wTrabecular - wBoneStart) * t;
		} else if (hu < sCort) {
			const t = (hu - sTrab) / (sCort - sTrab);
			w = wTrabecular + (wCortical - wTrabecular) * t;
		} else if (hu < sEnamel) {
			const t = (hu - sCort) / (sEnamel - sCort);
			w = wCortical + (wEnamel - wCortical) * (t * (1.2 - 0.2 * t));
		} else if (hu < sMetal) {
			const t = (hu - sEnamel) / (sMetal - sEnamel);
			// Soft shoulder into metal ceiling (strictly non-decreasing)
			w = wEnamel + (wMetalMax - wEnamel) * (1 - (1 - t) * (1 - t));
		} else {
			w = wMetalMax;
		}
		lut[i] = w;
	}

	return {
		lut,
		airCutoffHu,
		softStartHu: sSoftStart,
		softPeakHu: sSoftPeak,
		boneStartHu: sBoneStart,
		corticalHu: sCort,
		metalSoftHu: sEnamel,
		maxWeight: wMetalMax,
	};
}

/**
 * Возвращает стандартную физическую LUT (используется как фолбэк для очень малых/однородных фантомов).
 */
export function getDefaultTrgTransferLut(): TrgTransferLutInfo {
	if (!trgDefaultLut) {
		trgDefaultLut = buildTransferLutFromAnchors(
			-660,
			-240,
			40,
			240,
			700,
			1450,
			2300,
			3000,
		);
	}
	return trgDefaultLut;
}

/**
 * Строит или возвращает из WeakMap-кэша адаптивную LUT `w(HU)` для конкретного объёма КЛКТ.
 * Переиспользует `computeAdaptiveTissueLevels` из `cbctHistogramLevels.ts`.
 */
export function getOrBuildTrgTransferLut(
	data: Int16Array,
	dimensions: { readonly width: number; readonly height: number; readonly depth: number },
	shiftHu: number,
): TrgTransferLutInfo {
	const shiftKey = Math.round(shiftHu * 100);
	let byShift = trgLutCache.get(data);
	if (byShift) {
		const cached = byShift.get(shiftKey);
		if (cached) return cached;
	}

	const levels = computeAdaptiveTissueLevels(data, {
		dimensions,
		maxSamples: TRG_ADAPTIVE_MAX_SAMPLES,
	});

	// Shift adaptive thresholds into calibrated HU space without copying volume data
	const airHu = levels.air + shiftHu;
	const airSoftHu = levels.airSoft + shiftHu;
	const softHu = levels.soft + shiftHu;
	const boneHu = levels.bone + shiftHu;
	const teethHu = levels.teeth + shiftHu;
	const metalHu = levels.metal + shiftHu;

	const hasRealDistribution =
		levels.max - levels.min >= 1200 &&
		Number.isFinite(airSoftHu) &&
		Number.isFinite(boneHu) &&
		airSoftHu > -800 &&
		airSoftHu < 0;

	// Oraxis CT exact air/skin boundary: air_soft + 0.15 * (soft - air_soft)
	const oraxisSkinThrHu = airSoftHu + 0.15 * (softHu - airSoftHu);

	const info = hasRealDistribution
		? buildTransferLutFromAnchors(
				// Kill Carestream quantum air noise (-1000..-660 HU) while preserving the skin edge ramp
				Math.round(clamp(Math.min(airHu + 330, oraxisSkinThrHu - 280), -700, -610)),
				Math.round(clamp(oraxisSkinThrHu + 60, -380, -240)),
				Math.round(clamp(softHu + 40, -20, 120)),
				Math.round(clamp(boneHu - 160, 180, 340)),
				Math.round(clamp(boneHu + 280, 560, 840)),
				Math.round(clamp(teethHu, 1250, 1700)),
				Math.round(clamp(Math.max(teethHu + 650, metalHu - 250), 2100, 2600)),
				Math.round(clamp(Math.max(metalHu + 200, 2900), 2800, 3300)),
			)
		: getDefaultTrgTransferLut();

	if (!byShift) {
		byShift = new Map<number, TrgTransferLutInfo>();
		trgLutCache.set(data, byShift);
	}
	if (byShift.size >= TRG_MAX_LUT_SHIFTS_PER_VOL) {
		const oldest = byShift.keys().next().value;
		if (oldest !== undefined) byShift.delete(oldest);
	}
	byShift.set(shiftKey, info);
	return info;
}

/**
 * Быстрая линейная выборка веса ослабления `w(HU)` из предвычисленной `Float32Array` LUT.
 * 0 `Math.pow` / 0 ветвлений по диапазонам тканей в горячем цикле трассировки.
 */
export function lookupTrgAttenuationHu(lut: Float32Array, hu: number): number {
	const pos = hu - TRG_LUT_MIN_HU;
	if (pos <= 0) return 0;
	const maxIdx = TRG_LUT_LENGTH - 1;
	if (pos >= maxIdx) return lut[maxIdx] ?? 0;
	const idx = pos | 0;
	const frac = pos - idx;
	const v0 = lut[idx] ?? 0;
	const v1 = lut[idx + 1] ?? v0;
	return v0 + frac * (v1 - v0);
}

function acquirePostScratch(
	current: Float32Array | null,
	totalPixels: number,
): Float32Array {
	if (totalPixels <= TRG_MAX_POST_SCRATCH_PIXELS) {
		if (!current || current.length < totalPixels) {
			return new Float32Array(totalPixels);
		}
		return current;
	}
	return new Float32Array(totalPixels);
}

function acquireUint16Scratch(
	current: Uint16Array | null,
	totalPixels: number,
): Uint16Array {
	if (totalPixels <= TRG_MAX_POST_SCRATCH_PIXELS) {
		if (!current || current.length < totalPixels) {
			return new Uint16Array(totalPixels);
		}
		return current;
	}
	return new Uint16Array(totalPixels);
}

/**
 * Вычисляет перцентили положительных (тканевых) пикселей `Float32Array` через 512-биновую
 * гистограмму за `O(N + 512)` без сортировки и без аллокаций.
 */
function measureNonZeroPercentiles(
	buf: Float32Array,
	totalPixels: number,
	maxVal: number,
): {
	readonly p2: number;
	readonly p5: number;
	readonly p50: number;
	readonly p95: number;
	readonly p98: number;
	readonly p995: number;
	readonly tissuePixelCount: number;
} {
	if (maxVal <= 1e-6 || totalPixels <= 0) {
		return { p2: 0, p5: 0, p50: 0, p95: 0, p98: 0, p995: 0, tissuePixelCount: 0 };
	}
	trgHistScratch.fill(0);
	const noiseFloor = maxVal * 0.004;
	const invMax = (TRG_HIST_BINS - 1) / maxVal;
	let tissuePixelCount = 0;

	for (let i = 0; i < totalPixels; i++) {
		const v = buf[i] ?? 0;
		if (v > noiseFloor) {
			const bin = v >= maxVal ? TRG_HIST_BINS - 1 : (v * invMax) | 0;
			trgHistScratch[bin] = (trgHistScratch[bin] ?? 0) + 1;
			tissuePixelCount++;
		}
	}

	if (tissuePixelCount === 0) {
		return { p2: 0, p5: 0, p50: 0, p95: 0, p98: 0, p995: 0, tissuePixelCount: 0 };
	}

	const qVal = (q: number): number => {
		const target = tissuePixelCount * q;
		let acc = 0;
		for (let b = 0; b < TRG_HIST_BINS; b++) {
			acc += trgHistScratch[b] ?? 0;
			if (acc >= target) {
				return ((b + 0.5) / TRG_HIST_BINS) * maxVal;
			}
		}
		return maxVal;
	};

	return {
		p2: qVal(0.02),
		p5: qVal(0.05),
		p50: qVal(0.5),
		p95: qVal(0.95),
		p98: qVal(0.98),
		p995: qVal(0.995),
		tissuePixelCount,
	};
}

/**
 * Применяет к сырой проекции `rawIntensity` (НЕ мутируя входной буфер!):
 * 1) Мягкий 3×3 edge-preserving денойз по квантовому шуму мягких тканей (чистый чёрный фон остаётся 0);
 * 2) Сбалансированный unsharp mask (high-boost) с ограничением ореолов на кортикальных границах;
 * 3) Быструю 512-биновую оценку перцентилей `p2/p5/p50/p95/p98/p995`.
 */
export function postProcessTrgRawIntensity(
	rawIntensity: Float32Array,
	width: number,
	height: number,
	maxRaw: number,
	options: TrgPostProcessOptions,
): TrgPostProcessResult {
	const totalPixels = width * height;
	if (totalPixels <= 0 || maxRaw <= 1e-6) {
		const out = acquirePostScratch(trgOutScratch, Math.max(1, totalPixels));
		if (totalPixels <= TRG_MAX_POST_SCRATCH_PIXELS) trgOutScratch = out;
		out.fill(0, 0, totalPixels);
		return {
			data: out,
			maxVal: 0,
			p2: 0,
			p5: 0,
			p50: 0,
			p95: 0,
			p98: 0,
			p995: 0,
			tissuePixelCount: 0,
		};
	}

	const rawStats = measureNonZeroPercentiles(rawIntensity, totalPixels, maxRaw);
	const canFilter = width >= 5 && height >= 5 && rawStats.tissuePixelCount >= 32;

	if (!canFilter) {
		const out = acquirePostScratch(trgOutScratch, totalPixels);
		if (totalPixels <= TRG_MAX_POST_SCRATCH_PIXELS) trgOutScratch = out;
		out.set(rawIntensity.length === totalPixels ? rawIntensity : rawIntensity.subarray(0, totalPixels));
		return {
			data: out,
			maxVal: maxRaw,
			...rawStats,
		};
	}

	const isAp = options.view === "ap";
	const presetCfg = resolveTrgPresetConfig(options.preset);
	const denoiseStrength = clamp(
		options.denoiseStrength ?? (isAp ? presetCfg.denoiseAp : presetCfg.denoiseLat),
		0,
		1,
	);
	const sharpenStrength = clamp(
		options.sharpenStrength ?? (isAp ? presetCfg.sharpenAp : presetCfg.sharpenLat),
		0,
		2.0,
	);

	// 1) Fast 3x3 edge-preserving bilateral-like denoise (zero Math.exp, quadratic range falloff).
	// On AP view, gently stronger horizontal spatial weight suppresses vertical CBCT streak artifacts
	// without softening genuine high-contrast cortical walls or roots.
	const span = Math.max(maxRaw * 0.08, rawStats.p95 - rawStats.p5);
	const rangeCutoff = Math.max(1e-4, span * (isAp ? 0.125 : 0.086));
	const invRangeCutoff = 1 / rangeCutoff;
	const zeroGuard = Math.max(1e-5, maxRaw * 0.002);
	const horizSpatialW = isAp ? 1.85 : 1.0;

	// 0) AP-only directional vertical-streak suppression: tall vertical column average minus a
	//    streak-blind bilateral horizontal envelope (skips dx in {-1,0,+1} so 1-3 px streaks cannot
	//    anchor their own baseline; quadratic range falloff prevents dark seams beside ramus edges).
	let denoiseSrc: Float32Array = rawIntensity;
	if (isAp && presetCfg.apDestripeStrength > 0.005 && width >= 17 && height >= 40) {
		const pre = acquirePostScratch(trgBoxTmpScratch, totalPixels);
		if (totalPixels <= TRG_MAX_POST_SCRATCH_PIXELS) trgBoxTmpScratch = pre;

		const vLow = acquirePostScratch(trgDestripeLowScratch, totalPixels);
		if (totalPixels <= TRG_MAX_POST_SCRATCH_PIXELS) trgDestripeLowScratch = vLow;
		const vCnt = acquireUint16Scratch(trgDestripeCntScratch, totalPixels);
		if (totalPixels <= TRG_MAX_POST_SCRATCH_PIXELS) trgDestripeCntScratch = vCnt;

		const radY = 22;
		const initEnd = height - 1 < radY ? height - 1 : radY;
		for (let x = 0; x < width; x++) {
			let sum = 0;
			let cnt = 0;
			for (let y = 0; y <= initEnd; y++) {
				const v = rawIntensity[y * width + x] ?? 0;
				if (v > zeroGuard) {
					sum += v;
					cnt++;
				}
			}
			for (let y = 0; y < height; y++) {
				const idx = y * width + x;
				vLow[idx] = cnt >= 8 ? sum / cnt : 0;
				vCnt[idx] = cnt;
				const ay = y + radY + 1;
				if (ay < height) {
					const va = rawIntensity[ay * width + x] ?? 0;
					if (va > zeroGuard) {
						sum += va;
						cnt++;
					}
				}
				const sy = y - radY;
				if (sy >= 0) {
					const vs = rawIntensity[sy * width + x] ?? 0;
					if (vs > zeroGuard) {
						sum -= vs;
						cnt--;
					}
				}
			}
		}

		// Dense streak-blind bilateral horizontal envelope over dx in {-5..-2, +2..+5}.
		const cap = span * presetCfg.apDestripeCapFrac;
		const sigmaR = Math.max(1e-4, span * 0.45);
		const invSigmaR = 1 / sigmaR;
		const invConsist = 1 / Math.max(1e-4, span * 0.22);
		const dsStrength = presetCfg.apDestripeStrength;
		for (let y = 0; y < height; y++) {
			const rowOff = y * width;
			for (let x = 0; x < width; x++) {
				const idx = rowOff + x;
				const c = rawIntensity[idx] ?? 0;
				if (c <= zeroGuard || (vCnt[idx] ?? 0) < 10) {
					pre[idx] = c;
					continue;
				}
				const lv = vLow[idx] ?? 0;
				let wSum = 1.0;
				let vSum = lv;
				for (let dx = -5; dx <= 5; dx++) {
					if (dx >= -1 && dx <= 1) continue;
					const nx = x + dx;
					if (nx < 0 || nx >= width || (vCnt[rowOff + nx] ?? 0) < 10) continue;
					const nv = vLow[rowOff + nx] ?? 0;
					const d = nv > lv ? nv - lv : lv - nv;
					if (d < sigmaR) {
						const r = 1 - d * invSigmaR;
						const wt = r * r;
						wSum += wt;
						vSum += nv * wt;
					}
				}
				if (wSum > 1.8) {
					let bias = lv - vSum / wSum;
					const absDev = c > lv ? c - lv : lv - c;
					const consistency = clamp(1 - absDev * invConsist, 0.15, 1.0);
					if (bias > cap) bias = cap;
					else if (bias < -cap) bias = -cap;
					const next = c - bias * dsStrength * consistency;
					pre[idx] = next <= zeroGuard ? 0 : next;
				} else {
					pre[idx] = c;
				}
			}
		}
		denoiseSrc = pre;
	}

	const denoised = acquirePostScratch(trgDenoiseScratch, totalPixels);
	if (totalPixels <= TRG_MAX_POST_SCRATCH_PIXELS) trgDenoiseScratch = denoised;
	if (!denoiseSrc || denoiseStrength <= 0.01) {
		denoised.set(denoiseSrc.length === totalPixels ? denoiseSrc : denoiseSrc.subarray(0, totalPixels));
	} else {
		// Copy 1px border only; interior is overwritten by bilateral loop below
		for (let x = 0; x < width; x++) {
			denoised[x] = denoiseSrc[x] ?? 0;
			const bot = (height - 1) * width + x;
			denoised[bot] = denoiseSrc[bot] ?? 0;
		}
		for (let y = 1; y < height - 1; y++) {
			const row = y * width;
			denoised[row] = denoiseSrc[row] ?? 0;
			denoised[row + width - 1] = denoiseSrc[row + width - 1] ?? 0;
		}
	}

	if (denoiseStrength > 0.01) {
		for (let y = 1; y < height - 1; y++) {
			const row = y * width;
			for (let x = 1; x < width - 1; x++) {
				const idx = row + x;
				const c = denoiseSrc[idx] ?? 0;
				if (c <= zeroGuard) {
					denoised[idx] = 0;
					continue;
				}
				let wSum = 2.0;
				let vSum = c * 2.0;

				// 2 vertical neighbors (spatial weight 1.0)
				const o0 = denoiseSrc[idx - width] ?? 0;
				const d0 = o0 > c ? o0 - c : c - o0;
				if (d0 < rangeCutoff) {
					const r = 1 - d0 * invRangeCutoff;
					const w = r * r;
					wSum += w;
					vSum += o0 * w;
				}
				const o1 = denoiseSrc[idx + width] ?? 0;
				const d1 = o1 > c ? o1 - c : c - o1;
				if (d1 < rangeCutoff) {
					const r = 1 - d1 * invRangeCutoff;
					const w = r * r;
					wSum += w;
					vSum += o1 * w;
				}
				// 2 horizontal neighbors (boosted weight on AP suppresses vertical streak grain)
				const o2 = denoiseSrc[idx - 1] ?? 0;
				const d2 = o2 > c ? o2 - c : c - o2;
				if (d2 < rangeCutoff) {
					const r = 1 - d2 * invRangeCutoff;
					const w = horizSpatialW * r * r;
					wSum += w;
					vSum += o2 * w;
				}
				const o3 = denoiseSrc[idx + 1] ?? 0;
				const d3 = o3 > c ? o3 - c : c - o3;
				if (d3 < rangeCutoff) {
					const r = 1 - d3 * invRangeCutoff;
					const w = horizSpatialW * r * r;
					wSum += w;
					vSum += o3 * w;
				}

				// 4 diagonal neighbors (spatial weight 0.65)
				const g0 = denoiseSrc[idx - width - 1] ?? 0;
				const dg0 = g0 > c ? g0 - c : c - g0;
				if (dg0 < rangeCutoff) {
					const r = 1 - dg0 * invRangeCutoff;
					const w = 0.65 * r * r;
					wSum += w;
					vSum += g0 * w;
				}
				const g1 = denoiseSrc[idx - width + 1] ?? 0;
				const dg1 = g1 > c ? g1 - c : c - g1;
				if (dg1 < rangeCutoff) {
					const r = 1 - dg1 * invRangeCutoff;
					const w = 0.65 * r * r;
					wSum += w;
					vSum += g1 * w;
				}
				const g2 = denoiseSrc[idx + width - 1] ?? 0;
				const dg2 = g2 > c ? g2 - c : c - g2;
				if (dg2 < rangeCutoff) {
					const r = 1 - dg2 * invRangeCutoff;
					const w = 0.65 * r * r;
					wSum += w;
					vSum += g2 * w;
				}
				const g3 = denoiseSrc[idx + width + 1] ?? 0;
				const dg3 = g3 > c ? g3 - c : c - g3;
				if (dg3 < rangeCutoff) {
					const r = 1 - dg3 * invRangeCutoff;
					const w = 0.65 * r * r;
					wSum += w;
					vSum += g3 * w;
				}

				const filtered = vSum / wSum;
				denoised[idx] = c + (filtered - c) * denoiseStrength;
			}
		}
	}

	// 2) Mild halo-limited 3x3 Unsharp Mask (high-boost) for cortical edges & tooth roots
	const out = acquirePostScratch(trgOutScratch, totalPixels);
	if (totalPixels <= TRG_MAX_POST_SCRATCH_PIXELS) trgOutScratch = out;
	out.set(denoised.length === totalPixels ? denoised : denoised.subarray(0, totalPixels));

	const maxHalo = Math.max(1e-4, span * (isAp ? 0.16 : 0.13));
	// Coring threshold suppresses high-frequency quantum grain & vertical streak noise
	// while keeping full unsharp boost on real cortical plates, roots, and landmarks.
	const coring = Math.max(1e-5, span * (isAp ? presetCfg.coringAp : presetCfg.coringLat));
	const sharpenRampLo = rawStats.p5 * 0.52;
	const sharpenRampHi = Math.max(sharpenRampLo + 1e-4, rawStats.p50 * (isAp ? 0.60 : 0.62));
	const invSharpenRamp = 1 / (sharpenRampHi - sharpenRampLo);
	const apHlStart = rawStats.p98 * 0.96;
	const apInvHl = 1 / Math.max(1e-4, rawStats.p995 * 1.04 - apHlStart);
	let postMax = 0;

	if (sharpenStrength > 0.01) {
		for (let y = 1; y < height - 1; y++) {
			const row = y * width;
			for (let x = 1; x < width - 1; x++) {
				const idx = row + x;
				const c = denoised[idx] ?? 0;
				if (c <= zeroGuard) {
					out[idx] = 0;
					continue;
				}
				const n = denoised[idx - width] ?? 0;
				const s = denoised[idx + width] ?? 0;
				const w = denoised[idx - 1] ?? 0;
				const e = denoised[idx + 1] ?? 0;
				const nw = denoised[idx - width - 1] ?? 0;
				const ne = denoised[idx - width + 1] ?? 0;
				const sw = denoised[idx + width - 1] ?? 0;
				const se = denoised[idx + width + 1] ?? 0;

				const localAvg = (c * 4 + (n + s + w + e) * 2 + (nw + ne + sw + se)) * 0.0625;
				let detail = c - localAvg;
				const absDetail = detail < 0 ? -detail : detail;
				if (absDetail <= coring) {
					detail = 0;
				} else {
					const shrunk = absDetail - coring;
					const clampedDetail = shrunk > maxHalo ? maxHalo : shrunk;
					detail = detail < 0 ? -clampedDetail : clampedDetail;
				}

				const hlFade = isAp && detail > 0 && c > apHlStart
					? clamp(1 - (c - apHlStart) * apInvHl, 0.15, 1.0)
					: 1.0;
				const gate = clamp((c - sharpenRampLo) * invSharpenRamp, 0.2, 1.0) * hlFade;
				const boosted = c + detail * sharpenStrength * gate;
				const val = boosted <= 0 ? 0 : boosted;
				out[idx] = val;
				if (val > postMax) postMax = val;
			}
		}
		// Ensure border pixels contribute to postMax
		for (let x = 0; x < width; x++) {
			const top = out[x] ?? 0;
			const bot = out[(height - 1) * width + x] ?? 0;
			if (top > postMax) postMax = top;
			if (bot > postMax) postMax = bot;
		}
		for (let y = 1; y < height - 1; y++) {
			const left = out[y * width] ?? 0;
			const right = out[y * width + width - 1] ?? 0;
			if (left > postMax) postMax = left;
			if (right > postMax) postMax = right;
		}
	} else {
		postMax = maxRaw;
	}

	// 3) Subtle fast O(N) local contrast (CLAHE-lite high-pass inside bone/tooth band only;
	// zero lift in pure outer air or thin skin edge so background stays 0 and noise stays clean).
	// On AP, a single rad=11 envelope drives both mid-tone microcontrast and multiplicative-safe
	// molar-overlap highlight equalization (Step 5a), keeping Phase 2 fast and zero-halo.
	const localMix = isAp ? presetCfg.localContrastMixAp : presetCfg.localContrastMix;
	let apEnvelope: Float32Array | null = null;
	if ((localMix > 0.005 || (isAp && presetCfg.apEqStrength > 0.005)) && width >= 17 && height >= 17) {
		const rad = isAp ? 11 : 7;
		const tmp = acquirePostScratch(trgBoxTmpScratch, totalPixels);
		if (totalPixels <= TRG_MAX_POST_SCRATCH_PIXELS) trgBoxTmpScratch = tmp;

		if (isAp) {
			const env = acquirePostScratch(trgDestripeLowScratch, totalPixels);
			if (totalPixels <= TRG_MAX_POST_SCRATCH_PIXELS) trgDestripeLowScratch = env;
			boxBlur2DInto(out, tmp, env, width, height, rad, false);
			apEnvelope = env;
		} else {
			const winLen = rad * 2 + 1;
			const invWinLen = 1 / winLen;
			for (let y = 0; y < height; y++) {
				const rowOff = y * width;
				let sum = 0;
				for (let x = -rad; x <= rad; x++) {
					const cx = x < 0 ? 0 : x >= width ? width - 1 : x;
					sum += out[rowOff + cx] ?? 0;
				}
				for (let x = 0; x < width; x++) {
					tmp[rowOff + x] = sum * invWinLen;
					const addX = x + rad + 1 < width ? x + rad + 1 : width - 1;
					const subX = x - rad > 0 ? x - rad : 0;
					sum += (out[rowOff + addX] ?? 0) - (out[rowOff + subX] ?? 0);
				}
			}
		}

		if (localMix > 0.005) {
			const localFloor = isAp
				? Math.max(zeroGuard * 4, rawStats.p5 * 0.85)
				: Math.max(zeroGuard * 4, rawStats.p5 * 0.65);
			const localCeil = Math.max(localFloor + 1e-4, rawStats.p50 * (isAp ? 0.82 : 0.9));
			const invLocalBand = 1 / (localCeil - localFloor);
			const hiStart = rawStats.p98 * 0.96;
			const invHiBand = 1 / Math.max(1e-4, rawStats.p995 * 1.05 - hiStart);
			const maxLocalDelta = span * (isAp ? 0.20 : 0.16);
			if (apEnvelope) {
				postMax = 0;
				for (let i = 0; i < totalPixels; i++) {
					const c = out[i] ?? 0;
					if (c > localFloor) {
						let delta = c - (apEnvelope[i] ?? 0);
						if (delta > maxLocalDelta) delta = maxLocalDelta;
						else if (delta < -maxLocalDelta) delta = -maxLocalDelta;
						const loW = clamp((c - localFloor) * invLocalBand, 0, 1);
						const hiW = delta > 0 && c > hiStart
							? clamp(1 - (c - hiStart) * invHiBand, 0, 1)
							: 1.0;
						const next = c + delta * localMix * loW * hiW;
						const safe = next <= zeroGuard ? 0 : next;
						out[i] = safe;
						if (safe > postMax) postMax = safe;
					} else if (c > postMax) {
						postMax = c;
					}
				}
			} else {
				const winLen = rad * 2 + 1;
				const invWinLen = 1 / winLen;
				for (let x = 0; x < width; x++) {
					let sum = 0;
					for (let y = -rad; y <= rad; y++) {
						const cy = y < 0 ? 0 : y >= height ? height - 1 : y;
						sum += tmp[cy * width + x] ?? 0;
					}
					for (let y = 0; y < height; y++) {
						const idx = y * width + x;
						const c = out[idx] ?? 0;
						if (c > localFloor) {
							const localMean = sum * invWinLen;
							let delta = c - localMean;
							if (delta > maxLocalDelta) delta = maxLocalDelta;
							else if (delta < -maxLocalDelta) delta = -maxLocalDelta;
							const loW = clamp((c - localFloor) * invLocalBand, 0, 1);
							const next = c + delta * localMix * loW;
							const safe = next <= zeroGuard ? 0 : next;
							out[idx] = safe;
							if (safe > postMax) postMax = safe;
						}
						const addY = y + rad + 1 < height ? y + rad + 1 : height - 1;
						const subY = y - rad > 0 ? y - rad : 0;
						sum += (tmp[addY * width + x] ?? 0) - (tmp[subY * width + x] ?? 0);
					}
				}
			}
		}
	}

	// 4) AP-only isotropic 2D smoothed-mask FOV feathering (eliminates tilted top/bottom staircase
	// notches and hard bottom box corners while keeping outer air strictly 0.000% leak).
	// Guarded by size >= 80 to keep tiny synthetic test phantoms exact.
	if (isAp && width >= 80 && height >= 80) {
		const fRad1 = Math.max(4, presetCfg.apFovFeatherRad);
		const fRad2 = Math.max(2, Math.round(fRad1 * 0.45));
		const tmp = acquirePostScratch(trgBoxTmpScratch, totalPixels);
		if (totalPixels <= TRG_MAX_POST_SCRATCH_PIXELS) trgBoxTmpScratch = tmp;
		const mA = denoised;
		const mB = acquirePostScratch(trgMaskScratch, totalPixels);
		if (totalPixels <= TRG_MAX_POST_SCRATCH_PIXELS) trgMaskScratch = mB;
		for (let i = 0; i < totalPixels; i++) {
			mA[i] = (rawIntensity[i] ?? 0) > zeroGuard ? 1 : 0;
		}
		boxBlur2DInto(mA, tmp, mB, width, height, fRad1, true);
		boxBlur2DInto(mB, tmp, mA, width, height, fRad2, true);
		const invFSpan = 1 / 0.44;
		for (let i = 0; i < totalPixels; i++) {
			if ((rawIntensity[i] ?? 0) <= zeroGuard) {
				out[i] = 0;
			} else {
				const alpha = smoothstep01(((mA[i] ?? 0) - 0.50) * invFSpan);
				out[i] = (out[i] ?? 0) * alpha;
			}
		}
	}

	const postStats = measureNonZeroPercentiles(out, totalPixels, postMax);

	// 5a) AP-only multiplicative-safe local molar-overlap tissue equalization: compresses broad
	// high-density overlap plateaus (upper+lower molars + buccal/lingual cortex) while keeping
	// cusps/occlusal gaps crisp and leaving dark nasal cavities and incisors untouched.
	if (isAp && apEnvelope && presetCfg.apEqStrength > 0.005 && postStats.p98 > zeroGuard) {
		const kneeE = postStats.p98 * presetCfg.apEqKneeP98;
		const headE = Math.max(1e-4, postStats.p98 * presetCfg.apEqHeadP98);
		const eqStrength = presetCfg.apEqStrength;
		const detailBoost = presetCfg.apEqDetailBoost;
		const maxExtra = span * 0.12;
		const minExtra = -maxExtra * 0.45;
		for (let i = 0; i < totalPixels; i++) {
			const c = out[i] ?? 0;
			if (c <= zeroGuard) continue;
			const e = apEnvelope[i] ?? 0;
			if (e > kneeE) {
				const ex = e - kneeE;
				const tEnv = kneeE + (ex * headE) / (ex + headE);
				const newEnv = e + (tEnv - e) * eqStrength;
				const ratio = newEnv / Math.max(1e-4, e);
				let next = c * ratio;
				if (detailBoost > 0) {
					const hi = c - e;
					const darkGuard = clamp(c / Math.max(1e-4, e * 0.92), 0.15, 1.0);
					const extra = clamp(hi * detailBoost * (1 - ratio) * 2.5 * darkGuard, minExtra, maxExtra);
					next += extra;
				}
				out[i] = next <= zeroGuard ? zeroGuard : next;
			}
		}
	}

	// 5b) AP-only rational highlight soft-knee applied AFTER postStats measurement so whiteAnchor
	// stays locked to true bone anatomy while the ANS/enamel peak rolls off smoothly without glare.
	if (isAp && presetCfg.apHlKneeSoftP98 > 0 && postStats.p98 > zeroGuard) {
		const knee = postStats.p98 * presetCfg.apHlKneeStartP98;
		const head = Math.max(1e-4, postStats.p98 * presetCfg.apHlKneeSoftP98);
		for (let i = 0; i < totalPixels; i++) {
			const v = out[i] ?? 0;
			if (v > knee) {
				const ex = v - knee;
				out[i] = knee + (ex * head) / (ex + head);
			}
		}
	}

	return {
		data: out,
		maxVal: postMax,
		...postStats,
	};
}

/**
 * Освобождает все переиспользуемые scratch-буферы и кэши постобработки ТРГ.
 * Вызывается автоматически из `releaseTrgScratchBuffers()`.
 */
export function releaseTrgPostProcessScratchBuffers(): void {
	trgLutCache = new WeakMap<Int16Array, Map<number, TrgTransferLutInfo>>();
	trgDefaultLut = null;
	trgDenoiseScratch = null;
	trgOutScratch = null;
	trgBoxTmpScratch = null;
	trgDestripeLowScratch = null;
	trgDestripeCntScratch = null;
	trgMaskScratch = null;
	trgHistScratch.fill(0);
}
