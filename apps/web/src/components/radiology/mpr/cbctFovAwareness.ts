/**
 * cbctFovAwareness.ts — CBCT Field-of-View (FOV) awareness & Oraxis-grade status telemetry.
 *
 * Pure, zero-DOM module:
 * - Evaluates which clinical modules fit cleanly inside the loaded CBCT volume's physical FOV.
 * - Produces calm Russian banners ONLY when the FOV is genuinely too small (null = 0px noise on full-arch CBCT).
 * - Formats volume metadata & live cursor coordinates/HU readouts with Russian decimal comma.
 */

export type CbctFovModuleId =
	| "diagnostic"
	| "endo"
	| "volume3d"
	| "implant"
	| "panoramic"
	| "tmj"
	| "airway"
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

export const CBCT_FOV_THRESHOLDS_MM = {
	implantMinHeightMm: 15,
	panoramicMinWidthMm: 80,
	tmjMinWidthMm: 90,
	tmjMinHeightMm: 55,
	airwayMinHeightMm: 65,
	airwayMinDepthMm: 55,
	cephMinWidthMm: 110,
	cephMinHeightMm: 110,
} as const;

export const CBCT_VOXEL_THRESHOLDS_MM = {
	/** Coarse voxel warning threshold for general CBCT review (mm). */
	generalMaxMm: 0.4,
	/** Fine diagnostic warning threshold for nerve canal, endodontics, and TMJ (mm). */
	fineDiagnosticMaxMm: 0.3,
} as const;

export type CbctVoxelQualityLevel = "normal" | "fine_limited" | "coarse";

export interface CbctVoxelQualityReport {
	readonly maxVoxelMm: number | null;
	readonly level: CbctVoxelQualityLevel;
	readonly isCoarseVoxel: boolean;
	readonly isGeneralVoxelCoarse: boolean;
	readonly warningRu: string | null;
}

export interface CbctFovReport {
	readonly widthMm: number;
	readonly depthMm: number;
	readonly heightMm: number;
	readonly isSmallFov: boolean;
	readonly limitedModuleLabelsRu: readonly string[];
	readonly voxel: CbctVoxelQualityReport;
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
			warningRu: null,
		};
	}
	const maxVoxelMm = Math.max(
		sanitizePositive(spacingMm.x),
		sanitizePositive(spacingMm.y),
		sanitizePositive(spacingMm.z),
	);
	if (maxVoxelMm <= 0) {
		return {
			maxVoxelMm: null,
			level: "normal",
			isCoarseVoxel: false,
			isGeneralVoxelCoarse: false,
			warningRu: null,
		};
	}

	const eps = 1e-6;
	const isGeneralVoxelCoarse = maxVoxelMm > CBCT_VOXEL_THRESHOLDS_MM.generalMaxMm + eps;
	const isCoarseVoxel = maxVoxelMm > CBCT_VOXEL_THRESHOLDS_MM.fineDiagnosticMaxMm + eps;
	if (!isCoarseVoxel) {
		return {
			maxVoxelMm,
			level: "normal",
			isCoarseVoxel: false,
			isGeneralVoxelCoarse: false,
			warningRu: null,
		};
	}

	const sizeStr = formatRuCompactDecimal(maxVoxelMm, 2);
	if (isGeneralVoxelCoarse) {
		return {
			maxVoxelMm,
			level: "coarse",
			isCoarseVoxel: true,
			isGeneralVoxelCoarse: true,
			warningRu: `Крупный воксель (${sizeStr} мм): для оценки канала нерва и ВНЧС рекомендуется до 0,3 мм, для общего КЛКТ — до 0,4 мм.`,
		};
	}

	return {
		maxVoxelMm,
		level: "fine_limited",
		isCoarseVoxel: true,
		isGeneralVoxelCoarse: false,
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

	const implantSmall = heightMm < CBCT_FOV_THRESHOLDS_MM.implantMinHeightMm;
	const panoramicSmall = widthMm < CBCT_FOV_THRESHOLDS_MM.panoramicMinWidthMm;
	const tmjSmall =
		widthMm < CBCT_FOV_THRESHOLDS_MM.tmjMinWidthMm ||
		heightMm < CBCT_FOV_THRESHOLDS_MM.tmjMinHeightMm;
	const airwaySmall =
		heightMm < CBCT_FOV_THRESHOLDS_MM.airwayMinHeightMm ||
		depthMm < CBCT_FOV_THRESHOLDS_MM.airwayMinDepthMm;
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
		airway: {
			moduleId: "airway",
			labelRu: "Дыхательные пути",
			shortLabelRu: "Дых. пути",
			available: !airwaySmall,
			isSmallFov: airwaySmall,
			warningRu: airwaySmall
				? `Для оценки дыхательных путей нужно поле высотой от ${CBCT_FOV_THRESHOLDS_MM.airwayMinHeightMm} мм и глубиной от ${CBCT_FOV_THRESHOLDS_MM.airwayMinDepthMm} мм.`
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
	if (airwaySmall) limitedSet.add(modules.airway.shortLabelRu);
	if (cephSmall) limitedSet.add(modules.trg.shortLabelRu);
	const limitedModuleLabelsRu = Array.from(limitedSet);

	return {
		widthMm,
		depthMm,
		heightMm,
		isSmallFov: limitedModuleLabelsRu.length > 0 || implantSmall,
		limitedModuleLabelsRu,
		voxel,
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
		const w = formatRuDecimal(report.widthMm, 1);
		const d = formatRuDecimal(report.depthMm, 1);
		parts.push(`Поле КТ ${w}×${d} мм мало для модулей: ${report.limitedModuleLabelsRu.join(", ")}.`);
	}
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

/**
 * Formats live cursor physical coordinates (mm) and optional Hounsfield density readout.
 * Example: `"x 3,5  y -1,8  z 0,0 мм · плотность 1114 HU"`
 */
export function formatCbctCursorReadoutRu(
	xMm: number,
	yMm: number,
	zMm: number,
	hu?: number | null | undefined,
): string | null {
	if (!Number.isFinite(xMm) || !Number.isFinite(yMm) || !Number.isFinite(zMm)) {
		return null;
	}
	const base = `x ${formatRuDecimal(xMm, 1)}  y ${formatRuDecimal(yMm, 1)}  z ${formatRuDecimal(zMm, 1)} мм`;
	if (typeof hu === "number" && Number.isFinite(hu)) {
		return `${base} · плотность ${Math.round(hu)} HU`;
	}
	return base;
}
