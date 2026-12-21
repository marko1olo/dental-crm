/**
 * cbctTrgProjection.ts — Реальные ортографические проекции ТРГ из объёма КЛКТ.
 *
 * Вычисляет три проекции напрямую из `CbctVoxelVolume.data` (`Int16Array` HU):
 * - Боковая ТРГ правой половины (`right`): `worldX <= midlineXMm`
 * - Боковая ТРГ левой половины (`left`): `worldX >= midlineXMm`
 * - Прямая (AP) ТРГ (`ap`): интеграция по оси Y на всю глубину объёма
 *
 * Без моков, без растяжения анизотропных вокселей (единый `mmPerPixel` по X и Y),
 * с реальным 3D-поворотом (`yawDeg`, `rollDeg`, `tiltDeg`) и честным расчётом
 * расхождения правой и левой половин в мм через `alignCbctHeadMidline`.
 */

import type { CbctVoxelVolume } from "../../cbctMprMath";
import {
	alignCbctHeadMidline,
	type HeadMidlinePitchSource,
} from "../cbctHeadMidlineAlign";
import { evaluateCbctFov, type CbctFovReport } from "../cbctFovAwareness";
import { calibrateVolumeFromCbct } from "../../cbctAutoArchTypes";
import {
	getOrBuildTrgTransferLut,
	lookupTrgAttenuationHu,
	postProcessTrgRawIntensity,
	releaseTrgPostProcessScratchBuffers,
	resolveTrgPresetConfig,
	type TrgPresetToneConfig,
	type TrgRenderPreset,
} from "./trgPostProcess";

export type { TrgRenderPreset } from "./trgPostProcess";

export type TrgViewId = "right" | "left" | "ap";
export type TrgDisplayMode = "dual" | "right" | "left" | "ap";

export interface TrgRawProjectionOptions {
	readonly view: TrgViewId;
	/** Наклон головы в сагиттальной плоскости (pitch), градусы [-20..+20]. */
	readonly tiltDeg?: number | undefined;
	/** Поворот головы в аксиальной плоскости (yaw), градусы [-20..+20]. */
	readonly yawDeg?: number | undefined;
	/** Крен головы в корональной плоскости (roll), градусы [-20..+20]. */
	readonly rollDeg?: number | undefined;
	/** Мировая координата X (мм) срединной плоскости для разделения правой и левой половин. */
	readonly midlineXMm?: number | undefined;
	/** Потолок разрешения по большей стороне (защита для ПК с 4 ГБ ОЗУ). */
	readonly maxOutputDim?: number | undefined;
	/** Предел шагов трассировки луча. */
	readonly raySamplesCap?: number | undefined;
	/** Сдвиг HU для некалиброванных сырых шкал (например [0..4095]). */
	readonly calibrationShiftHu?: number | undefined;
}

export interface TrgToneMappingOptions {
	/** Множитель экспозиции / плотности проекции [0.25..2.5]. */
	readonly density?: number | undefined;
	/** Гамма-кривая яркости [0.4..2.4]. */
	readonly gamma?: number | undefined;
	/** Профиль отображения ТРГ (по умолчанию `"balanced"`). */
	readonly preset?: TrgRenderPreset | undefined;
}

export interface TrgProjectionOptions extends TrgRawProjectionOptions, TrgToneMappingOptions {}

export interface TrgRawProjectionFrame {
	readonly view: TrgViewId;
	readonly titleRu: string;
	readonly shortTitleRu: string;
	readonly widthPx: number;
	readonly heightPx: number;
	readonly physicalWidthMm: number;
	readonly physicalHeightMm: number;
	readonly scaleMmPerPixelX: number;
	readonly scaleMmPerPixelY: number;
	readonly scaleBar: TrgScaleBarInfo;
	readonly orientation: TrgOrientationLabels;
	readonly slabRangeLabelRu: string;
	readonly isAnisotropicCorrected: boolean;
	/** Интеграл оптической толщины (Закон Бера–Ламберта) + контурный вклад кортикали до tone-mapping. */
	readonly rawIntensity: Float32Array;
	readonly maxRaw: number;
	readonly raySteps: number;
	readonly skippedEmptyRays: number;
}

export interface TrgScaleBarInfo {
	readonly lengthMm: number;
	readonly lengthPx: number;
	readonly isExact10mm: boolean;
	readonly labelRu: string;
}

export interface TrgOrientationLabels {
	readonly top: string;
	readonly bottom: string;
	readonly left: string;
	readonly right: string;
	readonly sideBadgeRu: string;
}

export interface TrgProjectionFrame {
	readonly view: TrgViewId;
	readonly titleRu: string;
	readonly shortTitleRu: string;
	readonly widthPx: number;
	readonly heightPx: number;
	readonly physicalWidthMm: number;
	readonly physicalHeightMm: number;
	readonly scaleMmPerPixelX: number;
	readonly scaleMmPerPixelY: number;
	readonly scaleBar: TrgScaleBarInfo;
	readonly rgba: Uint8ClampedArray;
	readonly meanBrightness: number;
	readonly maxBrightness: number;
	readonly nonZeroPixels: number;
	readonly orientation: TrgOrientationLabels;
	readonly slabRangeLabelRu: string;
	readonly isAnisotropicCorrected: boolean;
}

export interface TrgMidlineAlignmentReport {
	readonly ok: boolean;
	readonly midlineXMm: number;
	readonly centerYMm: number;
	readonly centerZMm: number;
	readonly yawDeg: number;
	readonly rollDeg: number;
	readonly pitchDeg: number;
	readonly pitchSource: HeadMidlinePitchSource;
	readonly symmetryScore: number;
	/** Реальное расхождение костных центроидов правой и левой половин (мм). */
	readonly halfDiscrepancyMm: number;
	readonly isNearZeroDiscrepancy: boolean;
	readonly summaryRu: string;
	readonly reasonRu?: string | undefined;
}

export interface TrgAutoDensityResult {
	readonly density: number;
	readonly gamma: number;
	readonly summaryRu: string;
}

export interface TrgFovEvaluation {
	readonly report: CbctFovReport;
	readonly isLimited: boolean;
	readonly bannerRu: string | null;
}

const DEFAULT_MAX_OUTPUT_DIM = 320;
const DEFAULT_RAY_SAMPLES_CAP = 136;
const TRG_MAX_SCRATCH_PIXELS = 640 * 640;
const TRG_TONE_LUT_SIZE = 2048;
const TRG_MAX_TONE_LUT_CACHE = 16;
const TRG_OCC_SHIFT = 3; // 8×8×8 voxel blocks for Empty-Space Skipping
const TRG_MAX_OCC_SHIFTS_PER_VOL = 4;

interface TrgOccupancyGrid {
	readonly width: number;
	readonly height: number;
	readonly depth: number;
	readonly bxCount: number;
	readonly byCount: number;
	readonly bzCount: number;
	readonly bSliceSize: number;
	readonly blocks: Uint8Array;
	readonly isEmpty: boolean;
	/** Conservative voxel floor-index bounds [x0, y0, z0] preserving exact trilinear parity. */
	readonly minX: number;
	readonly maxX: number;
	readonly minY: number;
	readonly maxY: number;
	readonly minZ: number;
	readonly maxZ: number;
}

let trgRawIntensityScratch: Float32Array | null = null;
const trgToneLutCache = new Map<string, Uint8Array>();
let trgOccupancyCache = new WeakMap<Int16Array, Map<number, TrgOccupancyGrid>>();

function getOrBuildTrgOccupancyGrid(
	data: Int16Array,
	width: number,
	height: number,
	depth: number,
	shiftHu: number,
	airCutoffHu: number,
): TrgOccupancyGrid {
	const shiftKey = Math.round(shiftHu * 100) * 10000 + Math.round(airCutoffHu + 1024);
	let byShift = trgOccupancyCache.get(data);
	if (byShift) {
		const cached = byShift.get(shiftKey);
		if (cached && cached.width === width && cached.height === height && cached.depth === depth) {
			return cached;
		}
	}

	const bxCount = (width + 7) >> TRG_OCC_SHIFT;
	const byCount = (height + 7) >> TRG_OCC_SHIFT;
	const bzCount = (depth + 7) >> TRG_OCC_SHIFT;
	const bSliceSize = bxCount * byCount;
	const blocks = new Uint8Array(bSliceSize * bzCount);
	const airRawThreshold = airCutoffHu - shiftHu;
	const sliceSize = width * height;

	let minX = width;
	let maxX = -1;
	let minY = height;
	let maxY = -1;
	let minZ = depth;
	let maxZ = -1;

	for (let z = 0; z < depth; z++) {
		const zOff = z * sliceSize;
		const zLow = z > 0 ? z - 1 : 0;
		const bz0 = zLow >> TRG_OCC_SHIFT;
		const bz1 = z >> TRG_OCC_SHIFT;
		for (let y = 0; y < height; y++) {
			const rowOff = zOff + y * width;
			const yLow = y > 0 ? y - 1 : 0;
			const by0 = yLow >> TRG_OCC_SHIFT;
			const by1 = y >> TRG_OCC_SHIFT;
			let rowFirst = -1;
			let rowLast = -1;
			for (let x = 0; x < width; x++) {
				const val = data[rowOff + x];
				if (val !== undefined && val > airRawThreshold) {
					if (rowFirst < 0) rowFirst = x;
					rowLast = x;
					const bx0 = (x > 0 ? x - 1 : 0) >> TRG_OCC_SHIFT;
					const bx1 = x >> TRG_OCC_SHIFT;
					for (let bz = bz0; bz <= bz1; bz++) {
						const bzo = bz * bSliceSize;
						for (let by = by0; by <= by1; by++) {
							const byo = bzo + by * bxCount;
							blocks[byo + bx0] = 1;
							if (bx1 !== bx0) blocks[byo + bx1] = 1;
						}
					}
				}
			}
			if (rowFirst >= 0) {
				const xLow = rowFirst > 0 ? rowFirst - 1 : 0;
				if (xLow < minX) minX = xLow;
				if (rowLast > maxX) maxX = rowLast;
				if (yLow < minY) minY = yLow;
				if (y > maxY) maxY = y;
				if (zLow < minZ) minZ = zLow;
				if (z > maxZ) maxZ = z;
			}
		}
	}

	const isEmpty = maxX < 0;
	const grid: TrgOccupancyGrid = isEmpty
		? {
				width,
				height,
				depth,
				bxCount,
				byCount,
				bzCount,
				bSliceSize,
				blocks,
				isEmpty: true,
				minX: 0,
				maxX: -1,
				minY: 0,
				maxY: -1,
				minZ: 0,
				maxZ: -1,
			}
		: {
				width,
				height,
				depth,
				bxCount,
				byCount,
				bzCount,
				bSliceSize,
				blocks,
				isEmpty: false,
				minX,
				maxX,
				minY,
				maxY,
				minZ,
				maxZ,
			};

	if (!byShift) {
		byShift = new Map<number, TrgOccupancyGrid>();
		trgOccupancyCache.set(data, byShift);
	}
	if (byShift.size >= TRG_MAX_OCC_SHIFTS_PER_VOL) {
		const oldest = byShift.keys().next().value;
		if (oldest !== undefined) byShift.delete(oldest);
	}
	byShift.set(shiftKey, grid);
	return grid;
}

function acquireTrgRawIntensityScratch(totalPixels: number): Float32Array {
	if (totalPixels <= TRG_MAX_SCRATCH_PIXELS) {
		if (!trgRawIntensityScratch || trgRawIntensityScratch.length < totalPixels) {
			trgRawIntensityScratch = new Float32Array(totalPixels);
		}
		trgRawIntensityScratch.fill(0, 0, totalPixels);
		return trgRawIntensityScratch;
	}
	return new Float32Array(totalPixels);
}

const TRG_MIN_LATERAL_REF = 0.55;
const TRG_MIN_AP_REF = 0.88;
const TRG_AP_REF_SCALE = 1.06;
const TRG_AP_GAMMA_SCALE = 0.94;

function smoothstep01(t: number): number {
	const c = clamp(t, 0, 1);
	return c * c * (3 - 2 * c);
}

/**
 * Film characteristic LUT with:
 * - soft-tissue aluminum wedge toe (lateral only) so nose tip / lips stay readable at ~30-55/255
 *   without lifting pure background air (0 stays strictly 0) or washing out maxillary sinuses;
 * - smooth Reinhard highlight roll-off shoulder above `shoulderStart` so Pog/Me, molar cusps,
 *   and AP nasal septum retain cortical/trabecular gradation with ~0% flat-white clipping.
 */
function getTrgToneLut(
	invGamma: number,
	presetCfg: TrgPresetToneConfig,
	isAp: boolean,
): Uint8Array {
	const filmK = isAp ? presetCfg.filmKAp : presetCfg.filmKLat;
	const key = `${presetCfg.id}:${isAp ? "ap" : "lat"}:${Math.round(invGamma * 1000)}`;
	const cached = trgToneLutCache.get(key);
	if (cached) return cached;
	const lut = new Uint8Array(TRG_TONE_LUT_SIZE + 1);
	const invNormFilm = 1 / (1 - Math.exp(-filmK));
	const sh = isAp ? presetCfg.shoulderStartAp : presetCfg.shoulderStart;
	const shMax = isAp ? presetCfg.shoulderMaxOutAp : presetCfg.shoulderMaxOut;
	const headroom = Math.max(0.05, shMax - sh);
	const wedgeBoost = isAp ? 0 : presetCfg.wedgeToeBoost;
	const wedgeKnee = presetCfg.wedgeToeKnee;
	const apDarkDeepen = isAp ? presetCfg.apDarkDeepen : 0;
	// Domain spans [0..1.65] so high bone/enamel peaks past whiteAnchor roll off smoothly instead of clipping
	const lutDomainMax = 1.65;

	for (let i = 0; i <= TRG_TONE_LUT_SIZE; i++) {
		if (i === 0) {
			lut[0] = 0;
			continue;
		}
		const norm = (i / TRG_TONE_LUT_SIZE) * lutDomainMax;
		let t = (1 - Math.exp(-norm * filmK)) * invNormFilm;
		// Aluminum soft-tissue wedge: boosts ONLY thin outer nose/lip rays, fades cleanly before bone/sinus
		if (wedgeBoost > 0 && norm < wedgeKnee) {
			const onset = smoothstep01((norm - 0.004) / 0.020);
			const fade = 1 - smoothstep01(norm / wedgeKnee);
			t += wedgeBoost * onset * fade;
		} else if (apDarkDeepen > 0 && t < 0.48) {
			// Gentle AP toe deepening keeps nasal fossae and maxillary sinuses dark without lifting outer air
			const u = t / 0.48;
			const invU = 1 - u;
			t *= 1 - apDarkDeepen * invU * invU;
		}
		// Apply gamma before highlight shoulder so shoulder always prevents flat 255 blowout
		let mapped = clamp(t, 0, 2.5) ** invGamma;
		if (mapped > sh) {
			const excess = mapped - sh;
			mapped = sh + (excess * headroom) / (excess + headroom * 0.85);
		}
		lut[i] = Math.round(clamp(mapped, 0, shMax) * 255);
	}
	if (trgToneLutCache.size >= TRG_MAX_TONE_LUT_CACHE) {
		const oldest = trgToneLutCache.keys().next().value;
		if (oldest !== undefined) trgToneLutCache.delete(oldest);
	}
	trgToneLutCache.set(key, lut);
	return lut;
}

/**
 * Releases reusable scratch buffers and cached tone-mapping LUTs held by TRG projection.
 * Safe to invoke multiple times; called automatically during CBCT session memory purge.
 */
export function releaseTrgScratchBuffers(): void {
	trgRawIntensityScratch = null;
	trgToneLutCache.clear();
	trgOccupancyCache = new WeakMap<Int16Array, Map<number, TrgOccupancyGrid>>();
	releaseTrgPostProcessScratchBuffers();
}

function clamp(value: number, min: number, max: number): number {
	return value < min ? min : value > max ? max : value;
}

function clampFinite(value: number | undefined, min: number, max: number, fallback: number): number {
	return value !== undefined && Number.isFinite(value) ? clamp(value, min, max) : fallback;
}

function roundTo(value: number, digits = 1): number {
	const scale = 10 ** digits;
	const r = Math.round(value * scale) / scale;
	return Object.is(r, -0) ? 0 : r;
}

export function formatRuNumber(value: number, digits = 1): string {
	const safe = Number.isFinite(value) ? value : 0;
	const rounded = roundTo(safe, digits);
	return rounded.toFixed(digits).replace(".", ",");
}

export function isValidTrgVolume(
	volume: CbctVoxelVolume | null | undefined,
): volume is CbctVoxelVolume {
	return Boolean(
		volume &&
			!volume.isDisposed &&
			volume.data &&
			volume.data.length > 0 &&
			volume.dimensions.width >= 2 &&
			volume.dimensions.height >= 2 &&
			volume.dimensions.depth >= 2 &&
			Number.isFinite(volume.spacingMm.x) &&
			Number.isFinite(volume.spacingMm.y) &&
			Number.isFinite(volume.spacingMm.z) &&
			volume.spacingMm.x > 0 &&
			volume.spacingMm.y > 0 &&
			volume.spacingMm.z > 0,
	);
}

/**
 * Вычисляет физические размеры и центр объёма КЛКТ в мировых миллиметрах.
 */
export function getTrgVolumeBoundsMm(volume: CbctVoxelVolume): {
	readonly minX: number;
	readonly maxX: number;
	readonly minY: number;
	readonly maxY: number;
	readonly minZ: number;
	readonly maxZ: number;
	readonly centerX: number;
	readonly centerY: number;
	readonly centerZ: number;
	readonly sizeX: number;
	readonly sizeY: number;
	readonly sizeZ: number;
} {
	const sizeX = (volume.dimensions.width - 1) * volume.spacingMm.x;
	const sizeY = (volume.dimensions.height - 1) * volume.spacingMm.y;
	const sizeZ = (volume.dimensions.depth - 1) * volume.spacingMm.z;
	const minX = volume.originMm.x;
	const minY = volume.originMm.y;
	const minZ = volume.originMm.z;
	const maxX = minX + sizeX;
	const maxY = minY + sizeY;
	const maxZ = minZ + sizeZ;
	return {
		minX,
		maxX,
		minY,
		maxY,
		minZ,
		maxZ,
		centerX: (minX + maxX) * 0.5,
		centerY: (minY + maxY) * 0.5,
		centerZ: (minZ + maxZ) * 0.5,
		sizeX: Math.max(volume.spacingMm.x, sizeX),
		sizeY: Math.max(volume.spacingMm.y, sizeY),
		sizeZ: Math.max(volume.spacingMm.z, sizeZ),
	};
}

export function resolveTrgCalibrationShiftHu(volume: CbctVoxelVolume): number {
	if (volume.isCalibrated === true || volume.minHU <= -600) {
		return 0;
	}
	return calibrateVolumeFromCbct(volume).shiftOffsetHu;
}

/**
 * Честная проверка достаточности поля обзора КТ для ТРГ.
 * Просмотр НИКОГДА не блокируется (автономия врача).
 */
export function evaluateTrgFov(volume: CbctVoxelVolume | null | undefined): TrgFovEvaluation | null {
	if (!volume) return null;
	const report = evaluateCbctFov(volume);
	const isLimited = report.modules.trg.isSmallFov;
	if (!isLimited) {
		return { report, isLimited: false, bannerRu: null };
	}
	const w = formatRuNumber(report.widthMm, 1);
	const d = formatRuNumber(report.depthMm, 1);
	const h = formatRuNumber(report.heightMm, 1);
	return {
		report,
		isLimited: true,
		bannerRu: `Поле КТ ${w}×${d}×${h} мм меньше полного черепа. Просмотр доступен для видимой области.`,
	};
}

/**
 * Калиброванная линейка угла кадра. По умолчанию целится в 10 мм;
 * адаптируется только если 10 мм не помещается в видимую ширину.
 */
export function buildTrgScaleBar(
	physicalWidthMm: number,
	widthPx: number,
	preferredMm = 10,
): TrgScaleBarInfo {
	if (!(physicalWidthMm > 0) || !(widthPx > 0)) {
		return { lengthMm: 0, lengthPx: 0, isExact10mm: false, labelRu: "" };
	}
	const pxPerMm = widthPx / physicalWidthMm;
	let lengthMm = preferredMm;
	if (lengthMm * pxPerMm > widthPx * 0.55) {
		lengthMm = 5;
	}
	if (lengthMm * pxPerMm > widthPx * 0.55) {
		lengthMm = 2;
	}
	if (lengthMm * pxPerMm < 12) {
		lengthMm = 20;
	}
	const lengthPx = Math.max(8, Math.round(lengthMm * pxPerMm));
	return {
		lengthMm,
		lengthPx,
		isExact10mm: lengthMm === 10,
		labelRu: `${lengthMm} мм`,
	};
}

/**
 * Трилинейная выборка нелинейного ослабления рентгеновских лучей по предвычисленной LUT `w(HU)`.
 * Возвращает 0 вне границ объёма и для воздуха <= `airCutoffHu`.
 */
function sampleAttenuationTrilinear(
	data: Int16Array,
	width: number,
	height: number,
	depth: number,
	vx: number,
	vy: number,
	vz: number,
	shiftHu: number,
	attLut: Float32Array,
	airCutoffHu: number,
): number {
	if (vx < 0 || vx > width - 1 || vy < 0 || vy > height - 1 || vz < 0 || vz > depth - 1) {
		return 0;
	}
	const x0 = Math.floor(vx);
	const y0 = Math.floor(vy);
	const z0 = Math.floor(vz);
	const x1 = x0 + 1 < width ? x0 + 1 : x0;
	const y1 = y0 + 1 < height ? y0 + 1 : y0;
	const z1 = z0 + 1 < depth ? z0 + 1 : z0;

	const fx = vx - x0;
	const fy = vy - y0;
	const fz = vz - z0;
	const sliceSize = width * height;
	const z0Off = z0 * sliceSize;
	const z1Off = z1 * sliceSize;
	const y0Off = y0 * width;
	const y1Off = y1 * width;

	const c000 = data[z0Off + y0Off + x0] ?? -1000;
	const c100 = data[z0Off + y0Off + x1] ?? -1000;
	const c010 = data[z0Off + y1Off + x0] ?? -1000;
	const c110 = data[z0Off + y1Off + x1] ?? -1000;
	const c001 = data[z1Off + y0Off + x0] ?? -1000;
	const c101 = data[z1Off + y0Off + x1] ?? -1000;
	const c011 = data[z1Off + y1Off + x0] ?? -1000;
	const c111 = data[z1Off + y1Off + x1] ?? -1000;

	const c00 = c000 + fx * (c100 - c000);
	const c10 = c010 + fx * (c110 - c010);
	const c01 = c001 + fx * (c101 - c001);
	const c11 = c011 + fx * (c111 - c011);

	const c0 = c00 + fy * (c10 - c00);
	const c1 = c01 + fy * (c11 - c01);
	const hu = c0 + fz * (c1 - c0) + shiftHu;
	if (hu <= airCutoffHu) return 0;
	return lookupTrgAttenuationHu(attLut, hu);
}

function resolveViewMeta(view: TrgViewId, midlineXMm: number): {
	readonly titleRu: string;
	readonly shortTitleRu: string;
	readonly orientation: TrgOrientationLabels;
	readonly slabRangeLabelRu: string;
} {
	if (view === "right") {
		return {
			titleRu: "Боковая ТРГ справа",
			shortTitleRu: "Правая",
			orientation: {
				top: "S",
				bottom: "I",
				left: "A",
				right: "P",
				sideBadgeRu: "П (R)",
			},
			slabRangeLabelRu: `Правая половина · до x = ${formatRuNumber(midlineXMm, 1)} мм`,
		};
	}
	if (view === "left") {
		return {
			titleRu: "Боковая ТРГ слева",
			shortTitleRu: "Левая",
			orientation: {
				top: "S",
				bottom: "I",
				left: "A",
				right: "P",
				sideBadgeRu: "Л (L)",
			},
			slabRangeLabelRu: `Левая половина · от x = ${formatRuNumber(midlineXMm, 1)} мм`,
		};
	}
	return {
		titleRu: "Прямая ТРГ",
		shortTitleRu: "Прямая",
		orientation: {
			top: "S",
			bottom: "I",
			left: "П",
			right: "Л",
			sideBadgeRu: "AP",
		},
		slabRangeLabelRu: "Полный объём спереди назад",
	};
}

/**
 * Рассчитывает реальное расхождение костных половин (мм) относительно срединной плоскости X.
 * Комбинирует разность средних дистанций и вертикальных высот центроидов правой и левой половин.
 */
export function computeTrgHalfDiscrepancyMm(
	volume: CbctVoxelVolume,
	midlineXMm: number,
	centerYMm: number,
	yawDeg = 0,
	rollDeg = 0,
	shiftHu = 0,
): number {
	const data = volume.data;
	if (!data) return 0;

	const { width, height, depth } = volume.dimensions;
	const { x: sx, y: sy, z: sz } = volume.spacingMm;
	const { x: ox, y: oy, z: oz } = volume.originMm;
	const cal = volume.isCalibrated === true || volume.minHU <= -600
		? null
		: calibrateVolumeFromCbct(volume);
	const effectiveShift = shiftHu !== 0 ? shiftHu : (cal?.shiftOffsetHu ?? 0);
	const boneThresholdHu = Math.max(280, (cal?.corticalBoneThresholdHu ?? 650) * 0.85);
	const metalSkipHu = 3100;

	const stepU = Math.max(sx, (volume.physicalSizeMm.x / 72));
	const stepY = Math.max(1, Math.ceil(height / 72));
	const stepZ = Math.max(1, Math.ceil(depth / 40));
	const sliceSize = width * height;
	const invSx = 1 / sx;
	const halfSpanX = Math.max(
		midlineXMm - ox,
		ox + (width - 1) * sx - midlineXMm,
	);
	const uSteps = Math.max(1, Math.floor(halfSpanX / stepU));

	const yawRad = (clamp(yawDeg, -20, 20) * Math.PI) / 180;
	const rollRad = (clamp(rollDeg, -20, 20) * Math.PI) / 180;
	const cosY = Math.cos(yawRad);
	const sinY = Math.sin(yawRad);
	const cosR = Math.cos(rollRad);
	const sinR = Math.sin(rollRad);

	let rightW = 0;
	let rightDistSum = 0;
	let rightZSum = 0;
	let rightYSum = 0;
	let leftW = 0;
	let leftDistSum = 0;
	let leftZSum = 0;
	let leftYSum = 0;

	const sampleNearestHu = (wx: number, wy: number, wz: number): number => {
		const vx = Math.round((wx - ox) * invSx);
		const vy = Math.round((wy - oy) / sy);
		const vz = Math.round((wz - oz) / sz);
		if (vx < 0 || vx >= width || vy < 0 || vy >= height || vz < 0 || vz >= depth) {
			return -1000;
		}
		return (data[vz * sliceSize + vy * width + vx] ?? -1000) + effectiveShift;
	};

	for (let vz = 0; vz < depth; vz += stepZ) {
		const uZBase = oz + vz * sz;
		for (let vy = 0; vy < height; vy += stepY) {
			const uY = oy + vy * sy - centerYMm;
			for (let iu = 1; iu <= uSteps; iu++) {
				const uMag = iu * stepU;
				// Симметричная выборка ±uMag относительно midlineXMm (исключает сдвиг чётности сетки)
				for (let side = -1; side <= 1; side += 2) {
					const uX = side * uMag;
					const dx = uX * cosY - uY * sinY;
					const dy = uX * sinY + uY * cosY;
					const dz = uZBase;
					const wx = midlineXMm + dx;
					const wy = centerYMm + dy;
					const hu = sampleNearestHu(wx, wy, dz);
					if (hu < boneThresholdHu || hu > metalSkipHu) continue;
					const uZ = -uX * sinR + dz * cosR;
					const w = clamp((hu - boneThresholdHu) / 900, 0.25, 1.0);
					if (side < 0) {
						rightW += w;
						rightDistSum += uMag * w;
						rightYSum += uY * w;
						rightZSum += uZ * w;
					} else {
						leftW += w;
						leftDistSum += uMag * w;
						leftYSum += uY * w;
						leftZSum += uZ * w;
					}
				}
			}
		}
	}

	if (rightW <= 0.5 || leftW <= 0.5) {
		return 0;
	}

	const dLat = Math.abs(rightDistSum / rightW - leftDistSum / leftW);
	const dAntPost = Math.abs(rightYSum / rightW - leftYSum / leftW);
	const dVert = Math.abs(rightZSum / rightW - leftZSum / leftW);
	return roundTo(Math.hypot(dLat, dAntPost * 0.5, dVert), 1);
}

/**
 * Автоматически находит срединную плоскость и наклон головы через `alignCbctHeadMidline`
 * и рассчитывает фактическое расхождение правой и левой половин в мм.
 */
export function alignTrgHeadMidline(
	volume: CbctVoxelVolume | null | undefined,
): TrgMidlineAlignmentReport {
	if (!isValidTrgVolume(volume)) {
		return {
			ok: false,
			midlineXMm: 0,
			centerYMm: 0,
			centerZMm: 0,
			yawDeg: 0,
			rollDeg: 0,
			pitchDeg: 0,
			pitchSource: "none",
			symmetryScore: 0,
			halfDiscrepancyMm: 0,
			isNearZeroDiscrepancy: true,
			summaryRu: "Загрузите снимок КТ, чтобы выровнять положение головы.",
			reasonRu: "Объём КТ недоступен.",
		};
	}

	const bounds = getTrgVolumeBoundsMm(volume);
	const shiftHu = resolveTrgCalibrationShiftHu(volume);
	const aligned = alignCbctHeadMidline({ volume });

	if (!aligned.ok) {
		const fallbackDiscrepancy = computeTrgHalfDiscrepancyMm(
			volume,
			bounds.centerX,
			bounds.centerY,
			0,
			0,
			shiftHu,
		);
		return {
			ok: false,
			midlineXMm: roundTo(bounds.centerX, 2),
			centerYMm: roundTo(bounds.centerY, 2),
			centerZMm: roundTo(bounds.centerZ, 2),
			yawDeg: 0,
			rollDeg: 0,
			pitchDeg: 0,
			pitchSource: "none",
			symmetryScore: 0,
			halfDiscrepancyMm: fallbackDiscrepancy,
			isNearZeroDiscrepancy: fallbackDiscrepancy <= 1.0,
			summaryRu: aligned.reasonRu,
			reasonRu: aligned.reasonRu,
		};
	}

	const halfDiscrepancyMm = computeTrgHalfDiscrepancyMm(
		volume,
		aligned.midlineXMm,
		aligned.centerYMm,
		aligned.yawDeg,
		aligned.rollDeg,
		shiftHu,
	);
	const pitchSource: HeadMidlinePitchSource =
		aligned.pitchSource === "occlusal_plane" ? "occlusal_plane" : "none";
	const pitchDeg =
		pitchSource === "occlusal_plane" &&
		typeof aligned.pitchDeg === "number" &&
		Number.isFinite(aligned.pitchDeg)
			? roundTo(aligned.pitchDeg, 1)
			: 0;
	const isNearZeroDiscrepancy = halfDiscrepancyMm <= 1.0 && aligned.isNearZeroTilt;

	return {
		ok: true,
		midlineXMm: aligned.midlineXMm,
		centerYMm: aligned.centerYMm,
		centerZMm: roundTo(bounds.centerZ, 2),
		yawDeg: aligned.yawDeg,
		rollDeg: aligned.rollDeg,
		pitchDeg,
		pitchSource,
		symmetryScore: aligned.symmetryScore,
		halfDiscrepancyMm,
		isNearZeroDiscrepancy,
		summaryRu: isNearZeroDiscrepancy
			? `Голова выровнена · расхождение ${formatRuNumber(halfDiscrepancyMm, 1)} мм`
			: pitchSource === "occlusal_plane"
				? `Расхождение ${formatRuNumber(halfDiscrepancyMm, 1)} мм · поворот ${formatRuNumber(aligned.yawDeg, 1)}° · крен ${formatRuNumber(aligned.rollDeg, 1)}° · наклон ${formatRuNumber(pitchDeg, 1)}°`
				: `Расхождение половин ${formatRuNumber(halfDiscrepancyMm, 1)} мм · поворот ${formatRuNumber(aligned.yawDeg, 1)}° · крен ${formatRuNumber(aligned.rollDeg, 1)}°`,
	};
}

/**
 * Фаза 1 (дорогая): строит сырую ортографическую проекцию оптической толщины (Закон Бера–Ламберта)
 * без применения `density`/`gamma`, с Empty-Space Skipping по сетке 8×8×8 и conservative bbox.
 * Результат безопасно кэшировать и перекрашивать за `<0.2 ms` через `applyTrgToneMapping`.
 */
export function buildCbctTrgRawProjection(
	volume: CbctVoxelVolume,
	options: TrgRawProjectionOptions,
): TrgRawProjectionFrame | null {
	return computeCbctTrgRawProjection(volume, options, false);
}

function computeCbctTrgRawProjection(
	volume: CbctVoxelVolume,
	options: TrgRawProjectionOptions,
	useReusableScratch: boolean,
): TrgRawProjectionFrame | null {
	if (!isValidTrgVolume(volume)) return null;
	const data = volume.data;
	if (!data) return null;

	const { width, height, depth } = volume.dimensions;
	const { x: sx, y: sy, z: sz } = volume.spacingMm;
	const { x: ox, y: oy, z: oz } = volume.originMm;
	const bounds = getTrgVolumeBoundsMm(volume);

	const midlineXMm =
		typeof options.midlineXMm === "number" && Number.isFinite(options.midlineXMm)
			? clamp(options.midlineXMm, bounds.minX + sx, bounds.maxX - sx)
			: bounds.centerX;
	const shiftHu =
		typeof options.calibrationShiftHu === "number" && Number.isFinite(options.calibrationShiftHu)
			? options.calibrationShiftHu
			: resolveTrgCalibrationShiftHu(volume);

	const tiltDeg = clampFinite(options.tiltDeg, -20, 20, 0);
	const yawDeg = clampFinite(options.yawDeg, -20, 20, 0);
	const rollDeg = clampFinite(options.rollDeg, -20, 20, 0);
	const maxDim = Math.round(clampFinite(options.maxOutputDim, 32, 640, DEFAULT_MAX_OUTPUT_DIM));
	const rayCap = Math.round(clampFinite(options.raySamplesCap, 12, 256, DEFAULT_RAY_SAMPLES_CAP));

	const isLateral = options.view === "right" || options.view === "left";
	const physicalWidthMm = isLateral ? bounds.sizeY : bounds.sizeX;
	const physicalHeightMm = bounds.sizeZ;

	// Единый шаг мм/пиксель для обеих осей — исключает вытягивание при анизотропном spacingMm
	const mmPerPixel = Math.max(physicalWidthMm, physicalHeightMm) / maxDim;
	const widthPx = Math.max(16, Math.round(physicalWidthMm / mmPerPixel));
	const heightPx = Math.max(16, Math.round(physicalHeightMm / mmPerPixel));
	const actualScaleMmX = physicalWidthMm / widthPx;
	const actualScaleMmY = physicalHeightMm / heightPx;

	const isAnisotropicCorrected =
		Math.abs(sx - sy) > 1e-4 || Math.abs(sx - sz) > 1e-4 || Math.abs(sy - sz) > 1e-4;

	const invSx = 1 / sx;
	const invSy = 1 / sy;
	const invSz = 1 / sz;

	const pitchRad = (tiltDeg * Math.PI) / 180;
	const rollRad = (rollDeg * Math.PI) / 180;
	const yawRad = (yawDeg * Math.PI) / 180;
	const cosPitch = Math.cos(pitchRad);
	const sinPitch = Math.sin(pitchRad);
	const cosRoll = Math.cos(rollRad);
	const sinRoll = Math.sin(rollRad);
	const cosYaw = Math.cos(yawRad);
	const sinYaw = Math.sin(yawRad);

	// Диапазон интегрирования вдоль луча (строго разделённые половины по midlineXMm для боковых ТРГ)
	let rayMinMm = bounds.minY;
	let rayMaxMm = bounds.maxY;
	let rayCenterOffset = bounds.centerY;
	if (options.view === "right") {
		rayMinMm = bounds.minX;
		rayMaxMm = midlineXMm;
		rayCenterOffset = midlineXMm;
	} else if (options.view === "left") {
		rayMinMm = midlineXMm;
		rayMaxMm = bounds.maxX;
		rayCenterOffset = midlineXMm;
	}
	const raySpanMm = Math.max(isLateral ? sx : sy, rayMaxMm - rayMinMm);
	const raySpacingMm = isLateral ? sx : sy;
	const rawSteps = Math.max(8, Math.ceil(raySpanMm / raySpacingMm));
	const raySteps = Math.min(rayCap, rawSteps);
	const rayStepMm = raySpanMm / raySteps;

	const totalPixels = widthPx * heightPx;
	const rawIntensity = useReusableScratch
		? acquireTrgRawIntensityScratch(totalPixels)
		: new Float32Array(totalPixels);
	let maxRaw = 0;
	let skippedEmptyRays = 0;

	const sliceSize = width * height;
	const hasFullBuffer = data.length >= depth * sliceSize;
	const transfer = getOrBuildTrgTransferLut(data, { width, height, depth }, shiftHu);
	const attLut = transfer.lut;
	const airCutoffHu = transfer.airCutoffHu;
	const occ = hasFullBuffer
		? getOrBuildTrgOccupancyGrid(data, width, height, depth, shiftHu, airCutoffHu)
		: null;

	if (occ?.isEmpty) {
		const meta = resolveViewMeta(options.view, midlineXMm);
		const scaleBar = buildTrgScaleBar(physicalWidthMm, widthPx, 10);
		return {
			view: options.view,
			titleRu: meta.titleRu,
			shortTitleRu: meta.shortTitleRu,
			widthPx,
			heightPx,
			physicalWidthMm: roundTo(physicalWidthMm, 1),
			physicalHeightMm: roundTo(physicalHeightMm, 1),
			scaleMmPerPixelX: actualScaleMmX,
			scaleMmPerPixelY: actualScaleMmY,
			scaleBar,
			orientation: meta.orientation,
			slabRangeLabelRu: meta.slabRangeLabelRu,
			isAnisotropicCorrected,
			rawIntensity,
			maxRaw: 0,
			raySteps,
			skippedEmptyRays: totalPixels,
		};
	}

	const centerXRef = isLateral ? midlineXMm : bounds.centerX;
	const centerYRef = bounds.centerY;
	const centerZRef = bounds.centerZ;
	const halfW = physicalWidthMm * 0.5;
	const halfH = physicalHeightMm * 0.5;

	// Precompute 3x3 rotation matrix R = Rz(yaw) * Ry(roll) * Rx(pitch) scaled directly to voxel space
	const r00 = cosYaw * cosRoll;
	const r01 = cosYaw * sinRoll * sinPitch - sinYaw * cosPitch;
	const r02 = cosYaw * sinRoll * cosPitch + sinYaw * sinPitch;
	const r10 = sinYaw * cosRoll;
	const r11 = sinYaw * sinRoll * sinPitch + cosYaw * cosPitch;
	const r12 = sinYaw * sinRoll * cosPitch - cosYaw * sinPitch;
	const r20 = -sinRoll;
	const r21 = cosRoll * sinPitch;
	const r22 = cosRoll * cosPitch;

	// Voxel-space basis vectors: localDx = col0, localDy = col1, localDz = col2
	const dxVx = r00 * invSx;
	const dxVy = r10 * invSy;
	const dxVz = r20 * invSz;
	const dyVx = r01 * invSx;
	const dyVy = r11 * invSy;
	const dyVz = r21 * invSz;
	const dzVx = r02 * invSx;
	const dzVy = r12 * invSy;
	const dzVz = r22 * invSz;

	// Constant voxel-space origin & per-pixel / per-ray-step increments
	const originVx = (centerXRef - ox) * invSx;
	const originVy = (centerYRef - oy) * invSy;
	const originVz = (centerZRef - oz) * invSz;

	const uVx = (isLateral ? dyVx : dxVx) * actualScaleMmX;
	const uVy = (isLateral ? dyVy : dxVy) * actualScaleMmX;
	const uVz = (isLateral ? dyVz : dxVz) * actualScaleMmX;

	const vVx = -dzVx * actualScaleMmY;
	const vVy = -dzVy * actualScaleMmY;
	const vVz = -dzVz * actualScaleMmY;

	const rayLocal0 = rayMinMm + 0.5 * rayStepMm - rayCenterOffset;
	const stepVx = (isLateral ? dxVx : dyVx) * rayStepMm;
	const stepVy = (isLateral ? dxVy : dyVy) * rayStepMm;
	const stepVz = (isLateral ? dxVz : dyVz) * rayStepMm;

	const uStartOffset = 0.5 * actualScaleMmX - halfW;
	const vStartOffset = halfH - 0.5 * actualScaleMmY;
	const rStartVx = (isLateral ? dxVx : dyVx) * rayLocal0;
	const rStartVy = (isLateral ? dxVy : dyVy) * rayLocal0;
	const rStartVz = (isLateral ? dxVz : dyVz) * rayLocal0;

	let rowBaseVx =
		originVx +
		rStartVx +
		(isLateral ? dyVx : dxVx) * uStartOffset +
		dzVx * vStartOffset;
	let rowBaseVy =
		originVy +
		rStartVy +
		(isLateral ? dyVy : dxVy) * uStartOffset +
		dzVy * vStartOffset;
	let rowBaseVz =
		originVz +
		rStartVz +
		(isLateral ? dyVz : dxVz) * uStartOffset +
		dzVz * vStartOffset;

	const maxVx = width - 1;
	const maxVy = height - 1;
	const maxVz = depth - 1;
	const occMinX = occ ? occ.minX : 0;
	const occMaxX = occ ? occ.maxX : maxVx;
	const occMinY = occ ? occ.minY : 0;
	const occMaxY = occ ? occ.maxY : maxVy;
	const occMinZ = occ ? occ.minZ : 0;
	const occMaxZ = occ ? occ.maxZ : maxVz;
	const occBlocks = occ ? occ.blocks : null;
	const occBxCount = occ ? occ.bxCount : 0;
	const occBSliceSize = occ ? occ.bSliceSize : 0;
	const occBxMax = occ ? occ.bxCount - 1 : 0;
	const occByMax = occ ? occ.byCount - 1 : 0;
	const occBzMax = occ ? occ.bzCount - 1 : 0;
	const rayNormScale = 1 / Math.max(12, raySpanMm * 0.42);
	const integralFactor = rayStepMm * rayNormScale * 0.78;
	const isUnrotated = tiltDeg === 0 && yawDeg === 0 && rollDeg === 0;

	if (hasFullBuffer && isUnrotated) {
		// Axis-aligned fast path with conservative occupied-bbox clip & 8×8×8 block Empty-Space Skipping
		const rayI0 = new Int32Array(raySteps);
		const rayI1 = new Int32Array(raySteps);
		const rayF = new Float32Array(raySteps);
		const rayValid = new Uint8Array(raySteps);
		const rayMax = isLateral ? maxVx : maxVy;
		const rayMinOcc = isLateral ? occMinX : occMinY;
		const rayMaxOcc = isLateral ? occMaxX : occMaxY;
		const rayOrigin = isLateral ? ox : oy;
		const rayInvS = isLateral ? invSx : invSy;
		for (let s = 0; s < raySteps; s++) {
			const v = (rayMinMm + (s + 0.5) * rayStepMm - rayOrigin) * rayInvS;
			if (v >= 0 && v <= rayMax) {
				const i0 = v | 0;
				if (i0 >= rayMinOcc && i0 <= rayMaxOcc) {
					rayI0[s] = i0;
					rayI1[s] = i0 < rayMax ? i0 + 1 : i0;
					rayF[s] = v - i0;
					rayValid[s] = 1;
				}
			}
		}

		let firstValidS = -1;
		let lastValidS = -1;
		for (let s = 0; s < raySteps; s++) {
			if (rayValid[s] === 1) {
				if (firstValidS < 0) firstValidS = s;
				lastValidS = s;
			}
		}

		if (firstValidS >= 0) {
			for (let row = 0; row < heightPx; row++) {
				const vz = (centerZRef + (halfH - (row + 0.5) * actualScaleMmY) - oz) * invSz;
				if (vz < 0 || vz > maxVz) {
					skippedEmptyRays += widthPx;
					continue;
				}
				const z0 = vz | 0;
				if (z0 < occMinZ || z0 > occMaxZ) {
					skippedEmptyRays += widthPx;
					continue;
				}
				const z1 = z0 < maxVz ? z0 + 1 : z0;
				const fz = vz - z0;
				const z0Off = z0 * sliceSize;
				const z1Off = z1 * sliceSize;
				const exactZ = fz < 1e-6;
				const bzOff = (z0 >> TRG_OCC_SHIFT) * occBSliceSize;
				const rowOffset = row * widthPx;

				if (isLateral) {
					for (let col = 0; col < widthPx; col++) {
						const vy = (centerYRef + ((col + 0.5) * actualScaleMmX - halfW) - oy) * invSy;
						if (vy < 0 || vy > maxVy) {
							skippedEmptyRays++;
							continue;
						}
						const y0 = vy | 0;
						if (y0 < occMinY || y0 > occMaxY) {
							skippedEmptyRays++;
							continue;
						}
						const y1 = y0 < maxVy ? y0 + 1 : y0;
						const fy = vy - y0;
						const r00 = z0Off + y0 * width;
						const r10 = z0Off + y1 * width;
						const r01 = z1Off + y0 * width;
						const r11 = z1Off + y1 * width;
						const bzyOff = bzOff + (y0 >> TRG_OCC_SHIFT) * occBxCount;
						let sumAtt = 0;

						if (exactZ) {
							for (let s = firstValidS; s <= lastValidS; s++) {
								const x0 = rayI0[s] ?? 0;
								if (occBlocks && occBlocks[bzyOff + (x0 >> TRG_OCC_SHIFT)] === 0) continue;
								const x1 = rayI1[s] ?? 0;
								const fx = rayF[s] ?? 0;
								const c000 = data[r00 + x0] ?? -1000;
								const c100 = data[r00 + x1] ?? -1000;
								const c010 = data[r10 + x0] ?? -1000;
								const c110 = data[r10 + x1] ?? -1000;
								const c00 = c000 + fx * (c100 - c000);
								const c10 = c010 + fx * (c110 - c010);
								const hu = c00 + fy * (c10 - c00) + shiftHu;
								if (hu > airCutoffHu) {
									sumAtt += lookupTrgAttenuationHu(attLut, hu);
								}
							}
						} else {
							for (let s = firstValidS; s <= lastValidS; s++) {
								const x0 = rayI0[s] ?? 0;
								if (occBlocks && occBlocks[bzyOff + (x0 >> TRG_OCC_SHIFT)] === 0) continue;
								const x1 = rayI1[s] ?? 0;
								const fx = rayF[s] ?? 0;
								const c000 = data[r00 + x0] ?? -1000;
								const c100 = data[r00 + x1] ?? -1000;
								const c010 = data[r10 + x0] ?? -1000;
								const c110 = data[r10 + x1] ?? -1000;
								const c001 = data[r01 + x0] ?? -1000;
								const c101 = data[r01 + x1] ?? -1000;
								const c011 = data[r11 + x0] ?? -1000;
								const c111 = data[r11 + x1] ?? -1000;
								const c00 = c000 + fx * (c100 - c000);
								const c10 = c010 + fx * (c110 - c010);
								const c01 = c001 + fx * (c101 - c001);
								const c11 = c011 + fx * (c111 - c011);
								const c0 = c00 + fy * (c10 - c00);
								const c1 = c01 + fy * (c11 - c01);
								const hu = c0 + fz * (c1 - c0) + shiftHu;
								if (hu > airCutoffHu) {
									sumAtt += lookupTrgAttenuationHu(attLut, hu);
								}
							}
						}

						if (sumAtt > 0) {
							const combined = sumAtt * integralFactor;
							rawIntensity[rowOffset + col] = combined;
							if (combined > maxRaw) maxRaw = combined;
						} else {
							skippedEmptyRays++;
						}
					}
				} else {
					// AP: ray marches along Y; precompute x0/x1/fx per column outside s loop
					for (let col = 0; col < widthPx; col++) {
						const vx = (centerXRef + ((col + 0.5) * actualScaleMmX - halfW) - ox) * invSx;
						if (vx < 0 || vx > maxVx) {
							skippedEmptyRays++;
							continue;
						}
						const x0 = vx | 0;
						if (x0 < occMinX || x0 > occMaxX) {
							skippedEmptyRays++;
							continue;
						}
						const x1 = x0 < maxVx ? x0 + 1 : x0;
						const fx = vx - x0;
						const z0x0 = z0Off + x0;
						const z0x1 = z0Off + x1;
						const z1x0 = z1Off + x0;
						const z1x1 = z1Off + x1;
						const bzxOff = bzOff + (x0 >> TRG_OCC_SHIFT);
						let sumAtt = 0;

						if (exactZ) {
							for (let s = firstValidS; s <= lastValidS; s++) {
								const y0 = rayI0[s] ?? 0;
								if (occBlocks && occBlocks[bzxOff + (y0 >> TRG_OCC_SHIFT) * occBxCount] === 0) continue;
								const y0Off = y0 * width;
								const y1Off = (rayI1[s] ?? 0) * width;
								const fy = rayF[s] ?? 0;
								const c000 = data[z0x0 + y0Off] ?? -1000;
								const c100 = data[z0x1 + y0Off] ?? -1000;
								const c010 = data[z0x0 + y1Off] ?? -1000;
								const c110 = data[z0x1 + y1Off] ?? -1000;
								const c00 = c000 + fx * (c100 - c000);
								const c10 = c010 + fx * (c110 - c010);
								const hu = c00 + fy * (c10 - c00) + shiftHu;
								if (hu > airCutoffHu) {
									sumAtt += lookupTrgAttenuationHu(attLut, hu);
								}
							}
						} else {
							for (let s = firstValidS; s <= lastValidS; s++) {
								const y0 = rayI0[s] ?? 0;
								if (occBlocks && occBlocks[bzxOff + (y0 >> TRG_OCC_SHIFT) * occBxCount] === 0) continue;
								const y0Off = y0 * width;
								const y1Off = (rayI1[s] ?? 0) * width;
								const fy = rayF[s] ?? 0;
								const c000 = data[z0x0 + y0Off] ?? -1000;
								const c100 = data[z0x1 + y0Off] ?? -1000;
								const c010 = data[z0x0 + y1Off] ?? -1000;
								const c110 = data[z0x1 + y1Off] ?? -1000;
								const c001 = data[z1x0 + y0Off] ?? -1000;
								const c101 = data[z1x1 + y0Off] ?? -1000;
								const c011 = data[z1x0 + y1Off] ?? -1000;
								const c111 = data[z1x1 + y1Off] ?? -1000;
								const c00 = c000 + fx * (c100 - c000);
								const c10 = c010 + fx * (c110 - c010);
								const c01 = c001 + fx * (c101 - c001);
								const c11 = c011 + fx * (c111 - c011);
								const c0 = c00 + fy * (c10 - c00);
								const c1 = c01 + fy * (c11 - c01);
								const hu = c0 + fz * (c1 - c0) + shiftHu;
								if (hu > airCutoffHu) {
									sumAtt += lookupTrgAttenuationHu(attLut, hu);
								}
							}
						}

						if (sumAtt > 0) {
							const combined = sumAtt * integralFactor;
							rawIntensity[rowOffset + col] = combined;
							if (combined > maxRaw) maxRaw = combined;
						} else {
							skippedEmptyRays++;
						}
					}
				}
			}
		} else {
			skippedEmptyRays = totalPixels;
		}
	} else {
		const useExactTrilinear = hasFullBuffer;
		// Conservative occupied-box clip in voxel space (expanded by 1 voxel on upper bound to match floor-index trilinear reads)
		const clipMinX = occ ? occMinX : 0;
		const clipMaxX = occ ? Math.min(maxVx, occMaxX + 1) : maxVx;
		const clipMinY = occ ? occMinY : 0;
		const clipMaxY = occ ? Math.min(maxVy, occMaxY + 1) : maxVy;
		const clipMinZ = occ ? occMinZ : 0;
		const clipMaxZ = occ ? Math.min(maxVz, occMaxZ + 1) : maxVz;

		for (let row = 0; row < heightPx; row++) {
			let colBaseVx = rowBaseVx;
			let colBaseVy = rowBaseVy;
			let colBaseVz = rowBaseVz;
			const rowOffset = row * widthPx;

			for (let col = 0; col < widthPx; col++) {
				let vx = colBaseVx;
				let vy = colBaseVy;
				let vz = colBaseVz;
				let sumAtt = 0;
				let insideCount = 0;

				// Analytic conservative ray-box clip against occupied voxel bounds
				let sStart = 0;
				let sEnd = raySteps - 1;
				let miss = false;
				if (stepVx > 1e-12) {
					const t0 = (clipMinX - vx) / stepVx;
					const t1 = (clipMaxX - vx) / stepVx;
					if (t0 > sStart) sStart = Math.ceil(t0);
					if (t1 < sEnd) sEnd = Math.floor(t1);
				} else if (stepVx < -1e-12) {
					const t0 = (clipMaxX - vx) / stepVx;
					const t1 = (clipMinX - vx) / stepVx;
					if (t0 > sStart) sStart = Math.ceil(t0);
					if (t1 < sEnd) sEnd = Math.floor(t1);
				} else if (vx < clipMinX || vx > clipMaxX) {
					miss = true;
				}
				if (!miss) {
					if (stepVy > 1e-12) {
						const t0 = (clipMinY - vy) / stepVy;
						const t1 = (clipMaxY - vy) / stepVy;
						if (t0 > sStart) sStart = Math.ceil(t0);
						if (t1 < sEnd) sEnd = Math.floor(t1);
					} else if (stepVy < -1e-12) {
						const t0 = (clipMaxY - vy) / stepVy;
						const t1 = (clipMinY - vy) / stepVy;
						if (t0 > sStart) sStart = Math.ceil(t0);
						if (t1 < sEnd) sEnd = Math.floor(t1);
					} else if (vy < clipMinY || vy > clipMaxY) {
						miss = true;
					}
				}
				if (!miss) {
					if (stepVz > 1e-12) {
						const t0 = (clipMinZ - vz) / stepVz;
						const t1 = (clipMaxZ - vz) / stepVz;
						if (t0 > sStart) sStart = Math.ceil(t0);
						if (t1 < sEnd) sEnd = Math.floor(t1);
					} else if (stepVz < -1e-12) {
						const t0 = (clipMaxZ - vz) / stepVz;
						const t1 = (clipMinZ - vz) / stepVz;
						if (t0 > sStart) sStart = Math.ceil(t0);
						if (t1 < sEnd) sEnd = Math.floor(t1);
					} else if (vz < clipMinZ || vz > clipMaxZ) {
						miss = true;
					}
				}

				if (!miss && sStart <= sEnd) {
					vx += sStart * stepVx;
					vy += sStart * stepVy;
					vz += sStart * stepVz;
					if (useExactTrilinear) {
						const endVx = colBaseVx + sEnd * stepVx;
						const endVy = colBaseVy + sEnd * stepVy;
						const endVz = colBaseVz + sEnd * stepVz;
						const allInside =
							vx >= 0 && vx <= maxVx && endVx >= 0 && endVx <= maxVx &&
							vy >= 0 && vy <= maxVy && endVy >= 0 && endVy <= maxVy &&
							vz >= 0 && vz <= maxVz && endVz >= 0 && endVz <= maxVz;
						if (allInside) {
							insideCount = sEnd - sStart + 1;
							for (let s = sStart; s <= sEnd; s++) {
								const x0 = vx | 0;
								const y0 = vy | 0;
								const z0 = vz | 0;
								if (occBlocks) {
									const bx = x0 >> TRG_OCC_SHIFT;
									const by = y0 >> TRG_OCC_SHIFT;
									const bz = z0 >> TRG_OCC_SHIFT;
									if (
										bx <= occBxMax && by <= occByMax && bz <= occBzMax &&
										occBlocks[bz * occBSliceSize + by * occBxCount + bx] === 0
									) {
										vx += stepVx;
										vy += stepVy;
										vz += stepVz;
										continue;
									}
								}
								const x1 = x0 < maxVx ? x0 + 1 : x0;
								const y1 = y0 < maxVy ? y0 + 1 : y0;
								const z1 = z0 < maxVz ? z0 + 1 : z0;

								const fx = vx - x0;
								const fy = vy - y0;
								const fz = vz - z0;
								const z0Off = z0 * sliceSize;
								const z1Off = z1 * sliceSize;
								const y0Off = y0 * width;
								const y1Off = y1 * width;
								const r00Idx = z0Off + y0Off;
								const r10Idx = z0Off + y1Off;
								const r01Idx = z1Off + y0Off;
								const r11Idx = z1Off + y1Off;

								const c000 = data[r00Idx + x0] ?? -1000;
								const c100 = data[r00Idx + x1] ?? -1000;
								const c010 = data[r10Idx + x0] ?? -1000;
								const c110 = data[r10Idx + x1] ?? -1000;
								const c001 = data[r01Idx + x0] ?? -1000;
								const c101 = data[r01Idx + x1] ?? -1000;
								const c011 = data[r11Idx + x0] ?? -1000;
								const c111 = data[r11Idx + x1] ?? -1000;

								const c00 = c000 + fx * (c100 - c000);
								const c10 = c010 + fx * (c110 - c010);
								const c01 = c001 + fx * (c101 - c001);
								const c11 = c011 + fx * (c111 - c011);

								const c0 = c00 + fy * (c10 - c00);
								const c1 = c01 + fy * (c11 - c01);
								const hu = c0 + fz * (c1 - c0) + shiftHu;
								if (hu > airCutoffHu) {
									sumAtt += lookupTrgAttenuationHu(attLut, hu);
								}
								vx += stepVx;
								vy += stepVy;
								vz += stepVz;
							}
						} else {
							for (let s = sStart; s <= sEnd; s++) {
								if (vx >= 0 && vx <= maxVx && vy >= 0 && vy <= maxVy && vz >= 0 && vz <= maxVz) {
									const x0 = vx | 0;
									const y0 = vy | 0;
									const z0 = vz | 0;
									insideCount++;
									if (occBlocks) {
										const bx = x0 >> TRG_OCC_SHIFT;
										const by = y0 >> TRG_OCC_SHIFT;
										const bz = z0 >> TRG_OCC_SHIFT;
										if (
											bx <= occBxMax && by <= occByMax && bz <= occBzMax &&
											occBlocks[bz * occBSliceSize + by * occBxCount + bx] === 0
										) {
											vx += stepVx;
											vy += stepVy;
											vz += stepVz;
											continue;
										}
									}
									const x1 = x0 < maxVx ? x0 + 1 : x0;
									const y1 = y0 < maxVy ? y0 + 1 : y0;
									const z1 = z0 < maxVz ? z0 + 1 : z0;

									const fx = vx - x0;
									const fy = vy - y0;
									const fz = vz - z0;
									const z0Off = z0 * sliceSize;
									const z1Off = z1 * sliceSize;
									const y0Off = y0 * width;
									const y1Off = y1 * width;
									const r00Idx = z0Off + y0Off;
									const r10Idx = z0Off + y1Off;
									const r01Idx = z1Off + y0Off;
									const r11Idx = z1Off + y1Off;

									const c000 = data[r00Idx + x0] ?? -1000;
									const c100 = data[r00Idx + x1] ?? -1000;
									const c010 = data[r10Idx + x0] ?? -1000;
									const c110 = data[r10Idx + x1] ?? -1000;
									const c001 = data[r01Idx + x0] ?? -1000;
									const c101 = data[r01Idx + x1] ?? -1000;
									const c011 = data[r11Idx + x0] ?? -1000;
									const c111 = data[r11Idx + x1] ?? -1000;

									const c00 = c000 + fx * (c100 - c000);
									const c10 = c010 + fx * (c110 - c010);
									const c01 = c001 + fx * (c101 - c001);
									const c11 = c011 + fx * (c111 - c011);

									const c0 = c00 + fy * (c10 - c00);
									const c1 = c01 + fy * (c11 - c01);
									const hu = c0 + fz * (c1 - c0) + shiftHu;
									if (hu > airCutoffHu) {
										sumAtt += lookupTrgAttenuationHu(attLut, hu);
									}
								}
								vx += stepVx;
								vy += stepVy;
								vz += stepVz;
							}
						}
					} else {
						for (let s = sStart; s <= sEnd; s++) {
							if (vx >= 0 && vx <= maxVx && vy >= 0 && vy <= maxVy && vz >= 0 && vz <= maxVz) {
								sumAtt += sampleAttenuationTrilinear(
									data,
									width,
									height,
									depth,
									vx,
									vy,
									vz,
									shiftHu,
									attLut,
									airCutoffHu,
								);
								insideCount++;
							}
							vx += stepVx;
							vy += stepVy;
							vz += stepVz;
						}
					}
				}

				if (insideCount > 0 && sumAtt > 0) {
					// Чистый закон Бера–Ламберта: физический интеграл нелинейного ослабления ∫w(μ(s))·ds
					// без шумной MIP-примеси (исключает белые кляксы от квантового шума и металла).
					const combined = sumAtt * integralFactor;
					rawIntensity[rowOffset + col] = combined;
					if (combined > maxRaw) maxRaw = combined;
				} else {
					skippedEmptyRays++;
				}

				colBaseVx += uVx;
				colBaseVy += uVy;
				colBaseVz += uVz;
			}

			rowBaseVx += vVx;
			rowBaseVy += vVy;
			rowBaseVz += vVz;
		}
	}

	const meta = resolveViewMeta(options.view, midlineXMm);
	const scaleBar = buildTrgScaleBar(physicalWidthMm, widthPx, 10);

	return {
		view: options.view,
		titleRu: meta.titleRu,
		shortTitleRu: meta.shortTitleRu,
		widthPx,
		heightPx,
		physicalWidthMm: roundTo(physicalWidthMm, 1),
		physicalHeightMm: roundTo(physicalHeightMm, 1),
		scaleMmPerPixelX: actualScaleMmX,
		scaleMmPerPixelY: actualScaleMmY,
		scaleBar,
		orientation: meta.orientation,
		slabRangeLabelRu: meta.slabRangeLabelRu,
		isAnisotropicCorrected,
		rawIntensity,
		maxRaw,
		raySteps,
		skippedEmptyRays,
	};
}

/**
 * Фаза 2 (быстрая 2D-обработка + LUT): выполняет мягкий edge-preserving денойз,
 * halo-ограниченный unsharp mask и перцентильную автоэкспозицию `p2..p98`
 * поверх scratch-буферов (НЕ мутируя `rawFrame.rawIntensity`).
 */
export function applyTrgToneMapping(
	rawFrame: TrgRawProjectionFrame,
	options?: TrgToneMappingOptions,
): TrgProjectionFrame {
	const density = clampFinite(options?.density, 0.25, 2.5, 1.0);
	const gamma = clampFinite(options?.gamma, 0.4, 2.4, 1.0);
	const { widthPx, heightPx, rawIntensity, maxRaw } = rawFrame;
	const totalPixels = widthPx * heightPx;

	const rgba = new Uint8ClampedArray(totalPixels * 4);
	const useUint32 = rgba.byteOffset % 4 === 0;
	const rgba32 = useUint32 ? new Uint32Array(rgba.buffer, rgba.byteOffset, totalPixels) : null;
	if (rgba32) {
		rgba32.fill(0xff000000);
	} else {
		for (let i = 0; i < totalPixels; i++) {
			rgba[i * 4 + 3] = 255;
		}
	}

	if (totalPixels <= 0 || maxRaw <= 0) {
		return {
			view: rawFrame.view,
			titleRu: rawFrame.titleRu,
			shortTitleRu: rawFrame.shortTitleRu,
			widthPx,
			heightPx,
			physicalWidthMm: rawFrame.physicalWidthMm,
			physicalHeightMm: rawFrame.physicalHeightMm,
			scaleMmPerPixelX: rawFrame.scaleMmPerPixelX,
			scaleMmPerPixelY: rawFrame.scaleMmPerPixelY,
			scaleBar: rawFrame.scaleBar,
			rgba,
			meanBrightness: 0,
			maxBrightness: 0,
			nonZeroPixels: 0,
			orientation: rawFrame.orientation,
			slabRangeLabelRu: rawFrame.slabRangeLabelRu,
			isAnisotropicCorrected: rawFrame.isAnisotropicCorrected,
		};
	}

	const processed = postProcessTrgRawIntensity(rawIntensity, widthPx, heightPx, maxRaw, {
		view: rawFrame.view,
		preset: options?.preset,
	});
	const procData = processed.data;

	// Перцентильная автоэкспозиция `p98/p995` с физическим минимумом шкалы:
	// - сохраняет строгую монотонность `air < water < bone` на однородных фантомах;
	// - чистый воздух остаётся строго 0 (blackFloor = 0), не съедая тонкий профиль носа/губ;
	// - верхний предел не зависит от `maxVal`, поэтому одиночный металл/коронка не ломают экспозицию.
	const isAp = rawFrame.view === "ap";
	const presetCfg = resolveTrgPresetConfig(options?.preset);
	const minRef = isAp ? TRG_MIN_AP_REF : TRG_MIN_LATERAL_REF;
	const whiteAnchor = processed.tissuePixelCount >= 32
		? Math.max(processed.p98 * 1.24, processed.p995 * 1.12)
		: processed.maxVal;
	const baseRef = Math.max(minRef, whiteAnchor);
	const refSpan = Math.max(minRef * 0.6, baseRef * (isAp ? TRG_AP_REF_SCALE : 1.0));
	const effectiveGamma = isAp ? gamma * TRG_AP_GAMMA_SCALE : gamma;
	const invGamma = 1 / effectiveGamma;
	const toneLut = getTrgToneLut(invGamma, presetCfg, isAp);
	const lutDomainScale = 1 / 1.65;
	const linearToLut = (density / refSpan) * lutDomainScale * TRG_TONE_LUT_SIZE;
	const airZeroGuard = Math.max(1e-5, processed.maxVal * 0.002);

	let brightnessSum = 0;
	let maxBrightness = 0;
	let nonZeroPixels = 0;

	for (let i = 0; i < totalPixels; i++) {
		const raw = procData[i] ?? 0;
		let gray = 0;
		if (raw > airZeroGuard) {
			const lutPos = raw * linearToLut;
			const lutIdx = lutPos >= TRG_TONE_LUT_SIZE ? TRG_TONE_LUT_SIZE : (lutPos + 0.5) | 0;
			gray = toneLut[lutIdx] ?? 0;
			if (gray > 0) nonZeroPixels++;
			if (gray > maxBrightness) maxBrightness = gray;
			brightnessSum += gray;
		}
		if (rgba32) {
			if (gray > 0) {
				rgba32[i] = gray | (gray << 8) | (gray << 16) | 0xff000000;
			}
		} else {
			const p = i * 4;
			rgba[p] = gray;
			rgba[p + 1] = gray;
			rgba[p + 2] = gray;
			rgba[p + 3] = 255;
		}
	}

	return {
		view: rawFrame.view,
		titleRu: rawFrame.titleRu,
		shortTitleRu: rawFrame.shortTitleRu,
		widthPx,
		heightPx,
		physicalWidthMm: rawFrame.physicalWidthMm,
		physicalHeightMm: rawFrame.physicalHeightMm,
		scaleMmPerPixelX: rawFrame.scaleMmPerPixelX,
		scaleMmPerPixelY: rawFrame.scaleMmPerPixelY,
		scaleBar: rawFrame.scaleBar,
		rgba,
		meanBrightness: totalPixels > 0 ? roundTo(brightnessSum / totalPixels, 1) : 0,
		maxBrightness,
		nonZeroPixels,
		orientation: rawFrame.orientation,
		slabRangeLabelRu: rawFrame.slabRangeLabelRu,
		isAnisotropicCorrected: rawFrame.isAnisotropicCorrected,
	};
}

/**
 * Основной генератор ортографической ТРГ-проекции из 3D-объёма КЛКТ.
 * Гарантирует одинаковый шаг в мм/пиксель по горизонтали и вертикали (0 искажений на анизотропных сканах).
 */
export function buildCbctTrgProjection(
	volume: CbctVoxelVolume,
	options: TrgProjectionOptions,
): TrgProjectionFrame | null {
	const raw = computeCbctTrgRawProjection(volume, options, true);
	if (!raw) return null;
	return applyTrgToneMapping(raw, {
		density: options.density,
		gamma: options.gamma,
		preset: options.preset,
	});
}

/**
 * Автоплотность: подбирает экспозицию и гамму по фактической гистограмме
 * быстрой черновой проекции текущего объёма (целевая средняя яркость костных пикселей ~130/255).
 */
export function computeTrgAutoDensity(
	volume: CbctVoxelVolume | null | undefined,
	options?: {
		readonly view?: TrgViewId | undefined;
		readonly midlineXMm?: number | undefined;
		readonly tiltDeg?: number | undefined;
		readonly yawDeg?: number | undefined;
		readonly rollDeg?: number | undefined;
	},
): TrgAutoDensityResult {
	if (!isValidTrgVolume(volume)) {
		return {
			density: 1.0,
			gamma: 1.0,
			summaryRu: "Снимок КТ не загружен — применены стандартные значения.",
		};
	}

	const probe = buildCbctTrgProjection(volume, {
		view: options?.view ?? "right",
		midlineXMm: options?.midlineXMm,
		tiltDeg: options?.tiltDeg,
		yawDeg: options?.yawDeg,
		rollDeg: options?.rollDeg,
		density: 1.0,
		gamma: 1.0,
		maxOutputDim: 96,
		raySamplesCap: 32,
	});

	if (!probe || probe.nonZeroPixels < 16) {
		return {
			density: 1.0,
			gamma: 1.0,
			summaryRu: "Недостаточно костных структур — оставлена базовая плотность.",
		};
	}

	// Берём 75-й и 95-й перцентили ненулевых пикселей для стабильной экспозиции без засветки
	const hist = new Uint32Array(256);
	for (let i = 0; i < probe.rgba.length; i += 4) {
		const v = probe.rgba[i] ?? 0;
		if (v > 8) hist[v] = (hist[v] ?? 0) + 1;
	}
	let totalTissue = 0;
	for (let v = 9; v < 256; v++) totalTissue += hist[v] ?? 0;
	if (totalTissue < 12) {
		return {
			density: 1.0,
			gamma: 1.0,
			summaryRu: "Изображение слишком тёмное — оставлена базовая плотность.",
		};
	}

	const percentile = (q: number): number => {
		const target = totalTissue * q;
		let acc = 0;
		for (let v = 9; v < 256; v++) {
			acc += hist[v] ?? 0;
			if (acc >= target) return v;
		}
		return 255;
	};

	const p50 = percentile(0.5);
	const p92 = percentile(0.92);
	const targetP50 = 112;
	const targetP92 = 216;
	const ratio50 = p50 > 0 ? targetP50 / p50 : 1.0;
	const ratio92 = p92 > 0 ? targetP92 / p92 : 1.0;
	const rawDensity = ratio50 * 0.55 + ratio92 * 0.45;
	const density = roundTo(clamp(rawDensity, 0.45, 2.2), 2);

	const spread = p92 - p50;
	const gamma = roundTo(
		clamp(spread < 48 ? 0.85 : spread > 125 ? 1.15 : 1.0, 0.75, 1.3),
		2,
	);

	return {
		density,
		gamma,
		summaryRu: `Подобрана плотность ${formatRuNumber(density, 2)} и контраст ${formatRuNumber(gamma, 2)}.`,
	};
}

/**
 * Кодирует проекцию `TrgProjectionFrame` в настоящий PNG dataURL через HTMLCanvas.
 * В headless-среде без DOM честно возвращает `null`.
 */
export function encodeTrgFrameToPngDataUrl(frame: TrgProjectionFrame | null): string | null {
	if (!frame || typeof document === "undefined") return null;
	const canvas = document.createElement("canvas");
	canvas.width = frame.widthPx;
	canvas.height = frame.heightPx;
	const ctx = canvas.getContext("2d");
	if (!ctx || typeof ImageData === "undefined") return null;
	const safeCopy = new Uint8ClampedArray(frame.rgba);
	const imgData = new ImageData(safeCopy, frame.widthPx, frame.heightPx);
	ctx.putImageData(imgData, 0, 0);
	return canvas.toDataURL("image/png");
}
