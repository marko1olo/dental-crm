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
import { alignCbctHeadMidline } from "../cbctHeadMidlineAlign";
import { evaluateCbctFov, type CbctFovReport } from "../cbctFovAwareness";
import { calibrateVolumeFromCbct } from "../../cbctAutoArchTypes";

export type TrgViewId = "right" | "left" | "ap";
export type TrgDisplayMode = "dual" | "right" | "left" | "ap";

export interface TrgProjectionOptions {
	readonly view: TrgViewId;
	/** Наклон головы в сагиттальной плоскости (pitch), градусы [-20..+20]. */
	readonly tiltDeg?: number | undefined;
	/** Поворот головы в аксиальной плоскости (yaw), градусы [-20..+20]. */
	readonly yawDeg?: number | undefined;
	/** Крен головы в корональной плоскости (roll), градусы [-20..+20]. */
	readonly rollDeg?: number | undefined;
	/** Мировая координата X (мм) срединной плоскости для разделения правой и левой половин. */
	readonly midlineXMm?: number | undefined;
	/** Множитель экспозиции / плотности проекции [0.25..2.5]. */
	readonly density?: number | undefined;
	/** Гамма-кривая яркости [0.4..2.4]. */
	readonly gamma?: number | undefined;
	/** Потолок разрешения по большей стороне (защита для ПК с 4 ГБ ОЗУ). */
	readonly maxOutputDim?: number | undefined;
	/** Предел шагов трассировки луча. */
	readonly raySamplesCap?: number | undefined;
	/** Сдвиг HU для некалиброванных сырых шкал (например [0..4095]). */
	readonly calibrationShiftHu?: number | undefined;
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
const DEFAULT_RAY_SAMPLES_CAP = 96;
const MAX_ATTENUATION_PER_VOXEL = 4.2;

function clamp(value: number, min: number, max: number): number {
	return value < min ? min : value > max ? max : value;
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
 * Трилинейная выборка ослабления рентгеновских лучей с учётом сдвига калибровки.
 * Возвращает 0 вне границ объёма и для воздуха <= -1000 HU.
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
	if (hu <= -980) return 0;
	const att = (hu + 1000) * 0.001;
	return att > MAX_ATTENUATION_PER_VOXEL ? MAX_ATTENUATION_PER_VOXEL : att;
}

/**
 * Поворот локального вектора `(dx, dy, dz)` на yaw (Z), roll (Y) и pitch/tilt (X)
 * для согласованной 3D-проекции головы в ортографической камере.
 */
function rotateHeadOffset(
	dx: number,
	dy: number,
	dz: number,
	cosPitch: number,
	sinPitch: number,
	cosRoll: number,
	sinRoll: number,
	cosYaw: number,
	sinYaw: number,
): { readonly rx: number; readonly ry: number; readonly rz: number } {
	// 1. Pitch (наклон вперёд/назад в сагиттальной плоскости Y-Z вокруг оси X)
	const y1 = dy * cosPitch - dz * sinPitch;
	const z1 = dy * sinPitch + dz * cosPitch;
	const x1 = dx;

	// 2. Roll (крен в корональной плоскости X-Z вокруг оси Y)
	const x2 = x1 * cosRoll + z1 * sinRoll;
	const z2 = -x1 * sinRoll + z1 * cosRoll;
	const y2 = y1;

	// 3. Yaw (поворот в аксиальной плоскости X-Y вокруг оси Z)
	const rx = x2 * cosYaw - y2 * sinYaw;
	const ry = x2 * sinYaw + y2 * cosYaw;
	const rz = z2;

	return { rx, ry, rz };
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
	const isNearZeroDiscrepancy = halfDiscrepancyMm <= 1.0 && aligned.isNearZeroTilt;

	return {
		ok: true,
		midlineXMm: aligned.midlineXMm,
		centerYMm: aligned.centerYMm,
		centerZMm: roundTo(bounds.centerZ, 2),
		yawDeg: aligned.yawDeg,
		rollDeg: aligned.rollDeg,
		symmetryScore: aligned.symmetryScore,
		halfDiscrepancyMm,
		isNearZeroDiscrepancy,
		summaryRu: isNearZeroDiscrepancy
			? `Голова выровнена · расхождение ${formatRuNumber(halfDiscrepancyMm, 1)} мм`
			: `Расхождение половин ${formatRuNumber(halfDiscrepancyMm, 1)} мм · поворот ${formatRuNumber(aligned.yawDeg, 1)}° · крен ${formatRuNumber(aligned.rollDeg, 1)}°`,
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

	const tiltDeg = clamp(options.tiltDeg ?? 0, -20, 20);
	const yawDeg = clamp(options.yawDeg ?? 0, -20, 20);
	const rollDeg = clamp(options.rollDeg ?? 0, -20, 20);
	const density = clamp(options.density ?? 1.0, 0.25, 2.5);
	const gamma = clamp(options.gamma ?? 1.0, 0.4, 2.4);
	const maxDim = Math.round(clamp(options.maxOutputDim ?? DEFAULT_MAX_OUTPUT_DIM, 32, 640));
	const rayCap = Math.round(clamp(options.raySamplesCap ?? DEFAULT_RAY_SAMPLES_CAP, 12, 256));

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
	const rawIntensity = new Float32Array(totalPixels);
	let maxRaw = 0;

	const centerXRef = isLateral ? midlineXMm : bounds.centerX;
	const centerYRef = bounds.centerY;
	const centerZRef = bounds.centerZ;
	const halfW = physicalWidthMm * 0.5;
	const halfH = physicalHeightMm * 0.5;

	for (let row = 0; row < heightPx; row++) {
		// Верх кадра (row=0) соответствует +Z (S — Superior)
		const vMm = halfH - (row + 0.5) * actualScaleMmY;
		for (let col = 0; col < widthPx; col++) {
			const uMm = (col + 0.5) * actualScaleMmX - halfW;
			let sumAtt = 0;
			let peakAtt = 0;
			let insideCount = 0;

			for (let s = 0; s < raySteps; s++) {
				const rayMm = rayMinMm + (s + 0.5) * rayStepMm;
				const localDx = isLateral ? rayMm - rayCenterOffset : uMm;
				const localDy = isLateral ? uMm : rayMm - rayCenterOffset;
				const localDz = vMm;

				const { rx, ry, rz } = rotateHeadOffset(
					localDx,
					localDy,
					localDz,
					cosPitch,
					sinPitch,
					cosRoll,
					sinRoll,
					cosYaw,
					sinYaw,
				);

				const wx = centerXRef + rx;
				const wy = centerYRef + ry;
				const wz = centerZRef + rz;
				const vx = (wx - ox) * invSx;
				const vy = (wy - oy) * invSy;
				const vz = (wz - oz) * invSz;
				if (vx < 0 || vx > width - 1 || vy < 0 || vy > height - 1 || vz < 0 || vz > depth - 1) {
					continue;
				}
				const att = sampleAttenuationTrilinear(data, width, height, depth, vx, vy, vz, shiftHu);
				sumAtt += att;
				if (att > peakAtt) peakAtt = att;
				insideCount++;
			}

			if (insideCount > 0 && sumAtt > 0) {
				// Закон Бера–Ламберта: физический интеграл ослабления ∫μ(s)·ds с шагом rayStepMm (мм)
				// + мягкая контурная кортикальная составляющая для читаемости границ кости.
				const integralMm = sumAtt * rayStepMm;
				const physicalDepth = integralMm / Math.max(12, raySpanMm * 0.42);
				const combined = physicalDepth * 0.78 + peakAtt * 0.22;
				rawIntensity[row * widthPx + col] = combined;
				if (combined > maxRaw) maxRaw = combined;
			}
		}
	}

	const rgba = new Uint8ClampedArray(totalPixels * 4);
	// Физическая опорная шкала: при отсутствии сигнала кадр честно остаётся тёмным (0)
	const refNorm = Math.max(1.15, maxRaw > 0 ? Math.min(3.2, maxRaw * 0.96) : 1.15);
	const invGamma = 1 / gamma;

	let brightnessSum = 0;
	let maxBrightness = 0;
	let nonZeroPixels = 0;

	for (let i = 0; i < totalPixels; i++) {
		const raw = rawIntensity[i] ?? 0;
		let gray = 0;
		if (raw > 0) {
			const linear = clamp((raw / refNorm) * density, 0, 1);
			// Мягкое рентгеновское сжатие светов без жёсткого пересвета кости
			const film = 1 - Math.exp(-linear * 2.15);
			const normFilm = film / (1 - Math.exp(-2.15));
			gray = Math.round(clamp(normFilm, 0, 1) ** invGamma * 255);
			if (gray > 0) nonZeroPixels++;
			if (gray > maxBrightness) maxBrightness = gray;
			brightnessSum += gray;
		}
		const p = i * 4;
		rgba[p] = gray;
		rgba[p + 1] = gray;
		rgba[p + 2] = gray;
		rgba[p + 3] = 255;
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
		rgba,
		meanBrightness: totalPixels > 0 ? roundTo(brightnessSum / totalPixels, 1) : 0,
		maxBrightness,
		nonZeroPixels,
		orientation: meta.orientation,
		slabRangeLabelRu: meta.slabRangeLabelRu,
		isAnisotropicCorrected,
	};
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
