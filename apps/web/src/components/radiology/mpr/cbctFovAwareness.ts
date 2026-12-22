/**
 * cbctFovAwareness.ts — CBCT Field-of-View (FOV) awareness & Oraxis-grade status telemetry.
 *
 * Pure, zero-DOM module:
 * - Evaluates which clinical modules fit cleanly inside the loaded CBCT volume's physical FOV.
 * - Produces calm Russian banners ONLY when the FOV is genuinely too small (null = 0px noise on full-arch CBCT).
 * - Formats volume metadata & live cursor coordinates/HU readouts with Russian decimal comma.
 */

import { CBCT_FOV_MODULE_THRESHOLDS_MM } from "@dental/shared/radiology";

export type CbctFovModuleId =
	| "diagnostic"
	| "endo"
	| "volume3d"
	| "implant"
	| "panoramic"
	| "tmj"
	| "ceph"
	| "trg";

export interface CbctModuleFovStatus {
	readonly moduleId: CbctFovModuleId;
	readonly labelRu: string;
	readonly shortLabelRu: string;
	readonly available: boolean;
	readonly isSmallFov: boolean;
	readonly warningRu: string | null;
}

export const CBCT_FOV_THRESHOLDS_MM = CBCT_FOV_MODULE_THRESHOLDS_MM;

export const CBCT_VOXEL_THRESHOLDS_MM = {
	/** Coarse voxel warning threshold for general CBCT review (mm). */
	generalMaxMm: 0.4,
	/** Fine diagnostic warning threshold for nerve canal, endodontics, and TMJ (mm). */
	fineDiagnosticMaxMm: 0.3,
} as const;

export const CBCT_QUALITY_THRESHOLDS = {
	/** Slice spacing anisotropy ratio (dz > ratio * max(dx, dy)) when dz > anisotropyMinDzMm. */
	anisotropyRatio: 1.5,
	/** Minimum Z step (mm) before anisotropy warning is triggered. */
	anisotropyMinDzMm: 0.5,
	/** 2D width/height ratio above which a single-slice image resembles a panoramic OPG instead of lateral TRG. */
	opgAspectRatio: 1.7,
} as const;

export type CbctVoxelQualityLevel = "normal" | "fine_limited" | "coarse";

export interface CbctVoxelQualityReport {
	readonly maxVoxelMm: number | null;
	readonly level: CbctVoxelQualityLevel;
	readonly isCoarseVoxel: boolean;
	readonly isGeneralVoxelCoarse: boolean;
	readonly isAnisotropic: boolean;
	readonly anisotropyWarningRu: string | null;
	readonly warningRu: string | null;
}

export interface CbctFovReport {
	readonly widthMm: number;
	readonly depthMm: number;
	readonly heightMm: number;
	readonly isSmallFov: boolean;
	readonly limitedModuleLabelsRu: readonly string[];
	readonly voxel: CbctVoxelQualityReport;
	readonly isUnsupportedModality: boolean;
	readonly isWide2dImage: boolean;
	readonly modalityWarningRu: string | null;
	readonly aspectWarningRu: string | null;
	readonly modules: Readonly<Record<CbctFovModuleId, CbctModuleFovStatus>>;
}

export interface CbctPhysicalSizeLike {
	readonly x: number;
	readonly y: number;
	readonly z: number;
}

export interface CbctFovInput {
	readonly physicalSizeMm: CbctPhysicalSizeLike;
	readonly spacingMm?: CbctPhysicalSizeLike | undefined;
	readonly dimensions?: {
		readonly width: number;
		readonly height: number;
		readonly depth: number;
	} | undefined;
	readonly modality?: string | null | undefined;
}

export interface CbctVolumeMetaInput {
	readonly dimensions: {
		readonly width: number;
		readonly height: number;
		readonly depth: number;
	};
	readonly spacingMm: {
		readonly x: number;
		readonly y: number;
		readonly z: number;
	};
	readonly physicalSizeMm: {
		readonly x: number;
		readonly y: number;
		readonly z: number;
	};
}

function sanitizePositive(n: number): number {
	return Number.isFinite(n) && n > 0 ? n : 0;
}

function formatRuDecimal(value: number, digits: number): string {
	const safe = Number.isFinite(value) ? value : 0;
	const scale = 10 ** digits;
	const sign = safe < 0 ? -1 : 1;
	const rounded = (sign * Math.round((Math.abs(safe) + 1e-9) * scale)) / scale;
	const normalized = Math.abs(rounded) < 10 ** -(digits + 1) ? 0 : rounded;
	return normalized.toFixed(digits).replace(".", ",");
}

function formatRuCompactDecimal(value: number, maxDigits = 2): string {
	const safe = Number.isFinite(value) ? value : 0;
	const scale = 10 ** maxDigits;
	const rounded = Math.round((Math.abs(safe) + 1e-9) * scale) / scale;
	const normalized = rounded < 10 ** -(maxDigits + 1) ? 0 : rounded;
	const trimmed = normalized.toFixed(maxDigits).replace(/\.?0+$/, "");
	return (safe < 0 && normalized !== 0 ? `-${trimmed}` : trimmed).replace(".", ",");
}

/**
 * Evaluates CBCT voxel spacing (largest axis in mm).
 * Returns `warningRu: null` for normal scans (<= 0.3 mm) or missing/invalid spacing (0px noise).
 */
export function evaluateCbctVoxelSpacing(
	spacingMm: CbctPhysicalSizeLike | null | undefined,
): CbctVoxelQualityReport {
	if (!spacingMm) {
		return {
			maxVoxelMm: null,
			level: "normal",
			isCoarseVoxel: false,
			isGeneralVoxelCoarse: false,
			isAnisotropic: false,
			anisotropyWarningRu: null,
			warningRu: null,
		};
	}
	const sx = sanitizePositive(spacingMm.x);
	const sy = sanitizePositive(spacingMm.y);
	const sz = sanitizePositive(spacingMm.z);
	const maxVoxelMm = Math.max(sx, sy, sz);
	if (maxVoxelMm <= 0) {
		return {
			maxVoxelMm: null,
			level: "normal",
			isCoarseVoxel: false,
			isGeneralVoxelCoarse: false,
			isAnisotropic: false,
			anisotropyWarningRu: null,
			warningRu: null,
		};
	}

	const eps = 1e-6;
	const inplaneMm = Math.max(sx, sy);
	const isAnisotropic =
		inplaneMm > 0 &&
		sz > CBCT_QUALITY_THRESHOLDS.anisotropyMinDzMm + eps &&
		sz > CBCT_QUALITY_THRESHOLDS.anisotropyRatio * inplaneMm + eps;
	const anisotropyWarningRu = isAnisotropic
		? `Шаг между срезами (${formatRuCompactDecimal(sz, 2)} мм) сильно больше шага в срезе (${formatRuCompactDecimal(inplaneMm, 2)} мм): косые срезы, панорама и 3D могут выглядеть ступенчатыми.`
		: null;

	const isGeneralVoxelCoarse = maxVoxelMm > CBCT_VOXEL_THRESHOLDS_MM.generalMaxMm + eps;
	const isCoarseVoxel = maxVoxelMm > CBCT_VOXEL_THRESHOLDS_MM.fineDiagnosticMaxMm + eps;
	if (!isCoarseVoxel) {
		return {
			maxVoxelMm,
			level: "normal",
			isCoarseVoxel: false,
			isGeneralVoxelCoarse: false,
			isAnisotropic,
			anisotropyWarningRu,
			warningRu: anisotropyWarningRu,
		};
	}

	const sizeStr = formatRuCompactDecimal(maxVoxelMm, 2);
	if (isGeneralVoxelCoarse) {
		const coarseWarning = `Крупный воксель (${sizeStr} мм): для оценки канала нерва и ВНЧС рекомендуется до 0,3 мм, для общего КЛКТ — до 0,4 мм.`;
		return {
			maxVoxelMm,
			level: "coarse",
			isCoarseVoxel: true,
			isGeneralVoxelCoarse: true,
			isAnisotropic,
			anisotropyWarningRu,
			warningRu: anisotropyWarningRu ? `${coarseWarning} ${anisotropyWarningRu}` : coarseWarning,
		};
	}

	return {
		maxVoxelMm,
		level: "fine_limited",
		isCoarseVoxel: true,
		isGeneralVoxelCoarse: false,
		isAnisotropic,
		anisotropyWarningRu,
		warningRu: `Крупный воксель (${sizeStr} мм): для оценки канала нерва, эндодонтии и ВНЧС рекомендуется до 0,3 мм.`,
	};
}

/**
 * Evaluates physical CBCT field of view against clinical module requirements.
 * Accepts either a full volume object (`{ physicalSizeMm, spacingMm? }`) or raw `{ x, y, z }` dimensions in mm.
 */
export function evaluateCbctFov(
	volumeOrSize: CbctFovInput | CbctPhysicalSizeLike,
): CbctFovReport {
	const hasVolumeShape = "physicalSizeMm" in volumeOrSize;
	const size = hasVolumeShape ? volumeOrSize.physicalSizeMm : volumeOrSize;
	const voxel = evaluateCbctVoxelSpacing(hasVolumeShape ? volumeOrSize.spacingMm : undefined);
	const widthMm = sanitizePositive(size.x);
	const depthMm = sanitizePositive(size.y);
	const heightMm = sanitizePositive(size.z);

	const normalizedModality =
		hasVolumeShape && typeof volumeOrSize.modality === "string"
			? volumeOrSize.modality.trim().toUpperCase()
			: "";
	const isUnsupportedModality = normalizedModality === "MR";
	const modalityWarningRu = isUnsupportedModality
		? "Открыт снимок МРТ. Программа рассчитана на КЛКТ и КТ — плотность и костные пороги могут отображаться неточно."
		: null;

	const dims = hasVolumeShape ? volumeOrSize.dimensions : undefined;
	const isWide2dImage = Boolean(
		dims &&
			Number.isFinite(dims.width) &&
			Number.isFinite(dims.height) &&
			Number.isFinite(dims.depth) &&
			dims.depth > 0 &&
			dims.depth <= 1 &&
			dims.width > 0 &&
			dims.height > 0 &&
			dims.width / dims.height > CBCT_QUALITY_THRESHOLDS.opgAspectRatio + 1e-6,
	);
	const aspectWarningRu =
		isWide2dImage && dims
			? `Снимок вытянут по ширине (${formatRuDecimal(dims.width / dims.height, 1)}:1), как ортопантомограмма. Для боковой ТРГ нужен снимок в боковой проекции.`
			: null;

	const implantSmall = heightMm < CBCT_FOV_THRESHOLDS_MM.implantMinHeightMm;
	const panoramicSmall = widthMm < CBCT_FOV_THRESHOLDS_MM.panoramicMinWidthMm;
	const tmjSmall =
		widthMm < CBCT_FOV_THRESHOLDS_MM.tmjMinWidthMm ||
		heightMm < CBCT_FOV_THRESHOLDS_MM.tmjMinHeightMm;
	const cephSmall =
		widthMm < CBCT_FOV_THRESHOLDS_MM.cephMinWidthMm ||
		heightMm < CBCT_FOV_THRESHOLDS_MM.cephMinHeightMm;

	const modules: Record<CbctFovModuleId, CbctModuleFovStatus> = {
		diagnostic: {
			moduleId: "diagnostic",
			labelRu: "Диагностика",
			shortLabelRu: "Диагностика",
			available: true,
			isSmallFov: false,
			warningRu: null,
		},
		endo: {
			moduleId: "endo",
			labelRu: "Эндодонтия",
			shortLabelRu: "Эндо",
			available: true,
			isSmallFov: false,
			warningRu: null,
		},
		volume3d: {
			moduleId: "volume3d",
			labelRu: "3D-объём",
			shortLabelRu: "3D",
			available: true,
			isSmallFov: false,
			warningRu: null,
		},
		implant: {
			moduleId: "implant",
			labelRu: "Имплантация",
			shortLabelRu: "Имплант.",
			available: true,
			isSmallFov: implantSmall,
			warningRu: implantSmall
				? `Малая высота поля (${formatRuDecimal(heightMm, 1)} мм) — проверьте анатомические ориентиры по соседним срезам.`
				: null,
		},
		panoramic: {
			moduleId: "panoramic",
			labelRu: "Панорама",
			shortLabelRu: "Панорама",
			available: !panoramicSmall,
			isSmallFov: panoramicSmall,
			warningRu: panoramicSmall
				? `Для полной панорамы нужно поле шириной от ${CBCT_FOV_THRESHOLDS_MM.panoramicMinWidthMm} мм (сейчас ${formatRuDecimal(widthMm, 1)} мм).`
				: null,
		},
		tmj: {
			moduleId: "tmj",
			labelRu: "ВНЧС",
			shortLabelRu: "ВНЧС",
			available: !tmjSmall,
			isSmallFov: tmjSmall,
			warningRu: tmjSmall
				? `Для оценки обоих суставов ВНЧС нужно поле от ${CBCT_FOV_THRESHOLDS_MM.tmjMinWidthMm}×${CBCT_FOV_THRESHOLDS_MM.tmjMinHeightMm} мм (сейчас ${formatRuDecimal(widthMm, 1)}×${formatRuDecimal(heightMm, 1)} мм).`
				: null,
		},
		ceph: {
			moduleId: "ceph",
			labelRu: "Цефалометрия",
			shortLabelRu: "ТРГ",
			available: !cephSmall,
			isSmallFov: cephSmall,
			warningRu: cephSmall
				? `Для расчёта ТРГ нужно широкое поле от ${CBCT_FOV_THRESHOLDS_MM.cephMinWidthMm}×${CBCT_FOV_THRESHOLDS_MM.cephMinHeightMm} мм (сейчас ${formatRuDecimal(widthMm, 1)}×${formatRuDecimal(heightMm, 1)} мм).`
				: null,
		},
		trg: {
			moduleId: "trg",
			labelRu: "ТРГ",
			shortLabelRu: "ТРГ",
			available: !cephSmall,
			isSmallFov: cephSmall,
			warningRu: cephSmall
				? `Для расчёта ТРГ нужно широкое поле от ${CBCT_FOV_THRESHOLDS_MM.cephMinWidthMm}×${CBCT_FOV_THRESHOLDS_MM.cephMinHeightMm} мм (сейчас ${formatRuDecimal(widthMm, 1)}×${formatRuDecimal(heightMm, 1)} мм).`
				: null,
		},
	};

	const limitedSet = new Set<string>();
	if (panoramicSmall) limitedSet.add(modules.panoramic.shortLabelRu);
	if (tmjSmall) limitedSet.add(modules.tmj.shortLabelRu);
	if (cephSmall) limitedSet.add(modules.trg.shortLabelRu);
	const limitedModuleLabelsRu = Array.from(limitedSet);

	return {
		widthMm,
		depthMm,
		heightMm,
		isSmallFov: limitedModuleLabelsRu.length > 0 || implantSmall,
		limitedModuleLabelsRu,
		voxel,
		isUnsupportedModality,
		isWide2dImage,
		modalityWarningRu,
		aspectWarningRu,
		modules,
	};
}

/**
 * Formats a calm single-line Russian notice for small-FOV or coarse-voxel scans,
 * or `null` when all modules fit and voxel spacing is fine (0px noise).
 */
export function formatSmallFovSummaryBanner(report: CbctFovReport | null | undefined): string | null {
	if (!report) return null;
	const parts: string[] = [];
	if (report.limitedModuleLabelsRu.length > 0) {
		const w = formatRuCompactDecimal(report.widthMm, 1);
		const d = formatRuCompactDecimal(report.depthMm, 1);
		const h = formatRuCompactDecimal(report.heightMm, 1);
		if (report.limitedModuleLabelsRu.length === 1 && report.limitedModuleLabelsRu[0] === "ТРГ") {
			const widthShort = report.widthMm < CBCT_FOV_THRESHOLDS_MM.cephMinWidthMm;
			const heightShort = report.heightMm < CBCT_FOV_THRESHOLDS_MM.cephMinHeightMm;
			if (heightShort && !widthShort) {
				parts.push(
					`Поле КТ ${w}×${d}×${h} мм: высота ниже ${CBCT_FOV_THRESHOLDS_MM.cephMinHeightMm} мм для полного ТРГ. Просмотр доступен.`,
				);
			} else if (widthShort && !heightShort) {
				parts.push(
					`Поле КТ ${w}×${d}×${h} мм: ширина ниже ${CBCT_FOV_THRESHOLDS_MM.cephMinWidthMm} мм для полного ТРГ. Просмотр доступен.`,
				);
			} else {
				parts.push(
					`Поле КТ ${w}×${d}×${h} мм: для полного ТРГ нужно от ${CBCT_FOV_THRESHOLDS_MM.cephMinWidthMm}×${CBCT_FOV_THRESHOLDS_MM.cephMinHeightMm} мм. Просмотр доступен.`,
				);
			}
		} else {
			parts.push(`Область КТ ${w}×${d}×${h} мм недостаточна для разделов: ${report.limitedModuleLabelsRu.join(", ")}.`);
		}
	}
	if (report.modalityWarningRu) {
		parts.push(report.modalityWarningRu);
	}
	if (report.aspectWarningRu) {
		parts.push(report.aspectWarningRu);
	}
	if (report.voxel.warningRu) {
		parts.push(report.voxel.warningRu);
	}
	return parts.length > 0 ? parts.join(" ") : null;
}

/**
 * Returns a calm Russian warning ONLY when it applies to the active studio mode
 * (or global voxel spacing). Prevents unrelated module warnings (e.g. TRG) from
 * wasting vertical space on MPR 3D when the doctor has not opened that module.
 */
export function resolveContextualCbctFovBanner(
	report: CbctFovReport | null | undefined,
	studioMode: string | undefined,
): string | null {
	if (!report) return null;
	const parts: string[] = [];
	if (studioMode === "implant" && report.modules.implant.isSmallFov && report.modules.implant.warningRu) {
		parts.push(report.modules.implant.warningRu);
	} else if (studioMode === "panoramic" && report.modules.panoramic.isSmallFov && report.modules.panoramic.warningRu) {
		parts.push(report.modules.panoramic.warningRu);
	} else if (studioMode === "tmj" && report.modules.tmj.isSmallFov && report.modules.tmj.warningRu) {
		parts.push(report.modules.tmj.warningRu);
	}
	if (report.modalityWarningRu) {
		parts.push(report.modalityWarningRu);
	}
	if (report.aspectWarningRu) {
		parts.push(report.aspectWarningRu);
	}
	// In "trg" mode CbctTrgFromCtWorkspace already renders cbct-trg-fov-warning with exact WxDxH.
	// In "diagnostic", "endo", and "volume3d" modes only global quality warnings apply (0px noise).
	if (report.voxel.warningRu) {
		parts.push(report.voxel.warningRu);
	}
	return parts.length > 0 ? parts.join(" ") : null;
}

/**
 * Formats volume dimensions, voxel spacing, and physical FOV in Russian locale.
 * Example: `"277×333×344 · 0,15×0,15×0,15 мм · 41,6×50,0×51,6 мм"`
 */
export function formatCbctVolumeMetaRu(volume: CbctVolumeMetaInput | null | undefined): string {
	if (!volume) return "";
	const { dimensions, spacingMm, physicalSizeMm } = volume;
	if (
		!Number.isFinite(dimensions.width) ||
		!Number.isFinite(dimensions.height) ||
		!Number.isFinite(dimensions.depth) ||
		dimensions.width <= 0 ||
		dimensions.height <= 0 ||
		dimensions.depth <= 0
	) {
		return "";
	}
	const dims = `${Math.round(dimensions.width)}×${Math.round(dimensions.height)}×${Math.round(dimensions.depth)}`;
	const spacing = `${formatRuDecimal(spacingMm.x, 2)}×${formatRuDecimal(spacingMm.y, 2)}×${formatRuDecimal(spacingMm.z, 2)} мм`;
	const fov = `${formatRuDecimal(physicalSizeMm.x, 1)}×${formatRuDecimal(physicalSizeMm.y, 1)}×${formatRuDecimal(physicalSizeMm.z, 1)} мм`;
	return `${dims} · ${spacing} · ${fov}`;
}

export interface CbctCursorVolumeLike {
	readonly dimensions: {
		readonly width: number;
		readonly height: number;
		readonly depth: number;
	};
	readonly spacingMm: {
		readonly x: number;
		readonly y: number;
		readonly z: number;
	};
	readonly originMm: {
		readonly x: number;
		readonly y: number;
		readonly z: number;
	};
	readonly data: Int16Array | null;
	readonly isDisposed?: boolean | undefined;
	readonly isCalibrated?: boolean | undefined;
	readonly rescaleSlope?: number | undefined;
	readonly rescaleIntercept?: number | undefined;
	readonly bitsStored?: number | undefined;
	readonly bitsAllocated?: number | undefined;
	readonly huCalibration?: {
		readonly shiftOffsetHu: number;
		readonly affineGain?: number | undefined;
		readonly affineOffsetHu?: number | undefined;
	} | undefined;
}

/**
 * Resolves real DICOM bit depth from volume metadata, or `null` when unavailable.
 */
export function resolveCbctVolumeBitDepth(
	volume: Pick<CbctCursorVolumeLike, "bitsStored" | "bitsAllocated"> | null | undefined,
): number | null {
	if (!volume) return null;
	if (typeof volume.bitsStored === "number" && Number.isFinite(volume.bitsStored) && volume.bitsStored > 0 && volume.bitsStored <= 32) {
		return Math.round(volume.bitsStored);
	}
	if (typeof volume.bitsAllocated === "number" && Number.isFinite(volume.bitsAllocated) && volume.bitsAllocated > 0 && volume.bitsAllocated <= 32) {
		return Math.round(volume.bitsAllocated);
	}
	return null;
}

/**
 * Samples calibrated Hounsfield density (HU) strictly under the cursor in physical mm.
 * Returns `null` when the volume is unloaded/disposed or the cursor lies outside volume bounds.
 */
export function sampleCbctCursorHU(
	worldMm: CbctPhysicalSizeLike | null | undefined,
	volume: CbctCursorVolumeLike | null | undefined,
): number | null {
	if (!worldMm || !volume || volume.isDisposed || !volume.data) return null;
	if (!Number.isFinite(worldMm.x) || !Number.isFinite(worldMm.y) || !Number.isFinite(worldMm.z)) return null;
	const { width, height, depth } = volume.dimensions;
	const { x: sx, y: sy, z: sz } = volume.spacingMm;
	const { x: ox, y: oy, z: oz } = volume.originMm;
	if (
		!Number.isFinite(width) || !Number.isFinite(height) || !Number.isFinite(depth) ||
		width <= 0 || height <= 0 || depth <= 0 ||
		!Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(sz) ||
		sx <= 0 || sy <= 0 || sz <= 0 ||
		!Number.isFinite(ox) || !Number.isFinite(oy) || !Number.isFinite(oz)
	) {
		return null;
	}
	const vx = Math.round((worldMm.x - ox) / sx);
	const vy = Math.round((worldMm.y - oy) / sy);
	const vz = Math.round((worldMm.z - oz) / sz);
	if (vx < 0 || vx >= width || vy < 0 || vy >= height || vz < 0 || vz >= depth) {
		return null;
	}
	const idx = vz * (width * height) + vy * width + vx;
	const raw = volume.data[idx];
	if (raw === undefined || !Number.isFinite(raw)) return null;
	if (volume.huCalibration && volume.huCalibration.affineGain !== undefined && volume.huCalibration.affineGain !== 1) {
		const mapped = raw * volume.huCalibration.affineGain + (volume.huCalibration.affineOffsetHu ?? 0);
		if (!Number.isFinite(mapped)) return null;
		return Math.max(-32768, Math.min(32767, Math.round(mapped)));
	}
	if (volume.isCalibrated === false) {
		const slope = typeof volume.rescaleSlope === "number" && Number.isFinite(volume.rescaleSlope) ? volume.rescaleSlope : 1;
		const intercept = typeof volume.rescaleIntercept === "number" && Number.isFinite(volume.rescaleIntercept) ? volume.rescaleIntercept : 0;
		const calibrated = raw * slope + intercept;
		if (!Number.isFinite(calibrated)) return null;
		return Math.max(-32768, Math.min(32767, Math.round(calibrated)));
	}
	if (volume.huCalibration && volume.huCalibration.shiftOffsetHu !== 0) {
		const shifted = raw + volume.huCalibration.shiftOffsetHu;
		if (!Number.isFinite(shifted)) return null;
		return Math.max(-32768, Math.min(32767, Math.round(shifted)));
	}
	return Math.max(-32768, Math.min(32767, Math.round(raw)));
}

/**
 * Formats live cursor physical coordinates (mm), optional Hounsfield density readout, and optional bit depth.
 * Example: `"x 3,5  y -1,8  z 0,0 мм · плотность 1114 HU · 16 бит"`
 */
export function formatCbctCursorReadoutRu(
	xMm: number,
	yMm: number,
	zMm: number,
	hu?: number | null | undefined,
	bitDepth?: number | null | undefined,
): string | null {
	if (!Number.isFinite(xMm) || !Number.isFinite(yMm) || !Number.isFinite(zMm)) {
		return null;
	}
	const parts: string[] = [
		`x ${formatRuDecimal(xMm, 1)}  y ${formatRuDecimal(yMm, 1)}  z ${formatRuDecimal(zMm, 1)} мм`,
	];
	if (typeof hu === "number" && Number.isFinite(hu)) {
		parts.push(`плотность ${Math.round(hu)} HU`);
	}
	if (typeof bitDepth === "number" && Number.isFinite(bitDepth) && bitDepth > 0 && bitDepth <= 32) {
		parts.push(`${Math.round(bitDepth)} бит`);
	}
	return parts.join(" · ");
}

/**
 * Formats compact live cursor coordinates (mm) and optional HU density for the narrow 28px CBCT bottom status bar.
 * Keeps verbose labels and bit depth inside the Help modal so the status bar stays calm and scannable.
 * Example: `"x 1,2 · y -46,1 · z -3,5 мм · 1788 HU"`
 */
export function formatCbctStatusCursorCompactRu(
	xMm: number,
	yMm: number,
	zMm: number,
	hu?: number | null | undefined,
): string | null {
	if (!Number.isFinite(xMm) || !Number.isFinite(yMm) || !Number.isFinite(zMm)) {
		return null;
	}
	const parts: string[] = [
		`x ${formatRuDecimal(xMm, 1)}`,
		`y ${formatRuDecimal(yMm, 1)}`,
		`z ${formatRuDecimal(zMm, 1)} мм`,
	];
	if (typeof hu === "number" && Number.isFinite(hu)) {
		parts.push(`${Math.round(hu)} HU`);
	}
	return parts.join(" · ");
}
