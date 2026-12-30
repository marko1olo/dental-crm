/**
 * DENTE CRM — CBCT 3D MPR (Multi-Planar Reconstruction) Mathematical Engine
 * Standards: DICOM Part 3 / PS 3.3, Misch (2008), ITI Consensus
 *
 * Capabilities:
 * 1. True 3-Plane Orthogonal MPR: Axial (Z-axis / Horizontal), Coronal (Y-axis / Frontal), Sagittal (X-axis / Profile).
 * 2. Synchronized 3-Plane Crosshair Navigation in Real-World Physical Millimeters (60 FPS).
 * 3. Hounsfield Unit (HU) Window/Level mapping with clinical presets (Bone, Soft Tissue, Enamel, Implant Metal, Airways).
 * 4. Slab Thickness Projection Modes: Single Slice, MIP (Maximum Intensity Projection), MinIP, Average IP (1-30 mm).
 * 5. High-performance zero-GC pixel pipeline with cached typed buffers.
 * 6. True 16-bit DICOM voxel pipeline with memory-safe volume lifecycle and GPU WebGL2 acceleration.
 */

import {
	type Point2D,
	type Point3D,
	type CbctAngleMeasurement,
	type MeasurementHandleHit,
	type MeasurementObjectHit,
	type CbctMeasurementRuler,
	type CbctProbeMarker,
	CRISP_OVERLAY_PAD_BG,
	CRISP_OVERLAY_BORDER_GOLD,
	CRISP_OVERLAY_BORDER_CYAN,
	CRISP_OVERLAY_BORDER_BLUE,
	calculateAngleBetween3Points2D,
	calculateAngleBetween3Points3D,
	drawMeasurementDeleteButton,
	drawCaliperDeleteButton,
	drawMandibularNerveBadge,
	drawNerveCanalBadge,
	hitTestMeasurementHandle,
	hitTestMeasurementObject,
} from "./cbctCaliperNerveMath";
import {
	type ObliqueRotationAngles,
	type ViewportTransform,
	DEFAULT_OBLIQUE_ROTATION,
	DEFAULT_VIEWPORT_TRANSFORM,
	mapCanvasPointerToWorldMmWithTransform,
} from "./cbctObliqueMatrixMath";

export type MprPlane = "axial" | "coronal" | "sagittal";
export type CbctViewportType = "axial" | "coronal" | "sagittal" | "panoramic" | "cross_section";
export type SlabProjectionMode = "single" | "mip" | "minip" | "average" | "sum";
export type { Point2D, Point3D, CbctAngleMeasurement, MeasurementHandleHit, MeasurementObjectHit, CbctMeasurementRuler, CbctProbeMarker };
export {
	CRISP_OVERLAY_PAD_BG,
	CRISP_OVERLAY_BORDER_GOLD,
	CRISP_OVERLAY_BORDER_CYAN,
	CRISP_OVERLAY_BORDER_BLUE,
	calculateAngleBetween3Points2D,
	calculateAngleBetween3Points3D,
	drawMeasurementDeleteButton,
	drawCaliperDeleteButton,
	drawMandibularNerveBadge,
	drawNerveCanalBadge,
	hitTestMeasurementHandle,
	hitTestMeasurementObject,
};

export interface VolumeDimensions {
	readonly width: number; // X size (voxels along Sagittal axis)
	readonly height: number; // Y size (voxels along Coronal axis)
	readonly depth: number; // Z size (voxels along Axial axis)
}

export interface VolumeSpacingMm {
	readonly x: number; // mm per voxel (typically 0.15 - 0.3 mm)
	readonly y: number;
	readonly z: number;
}

export interface CbctVoxelVolume {
	readonly id: string;
	readonly dimensions: VolumeDimensions;
	readonly spacingMm: VolumeSpacingMm;
	readonly originMm: Point3D;
	readonly physicalSizeMm: {
		readonly x: number;
		readonly y: number;
		readonly z: number;
	};
	data: Int16Array | null; // Calibrated HU data in 1D contiguous buffer: index = z * (W * H) + y * W + x
	readonly minHU: number;
	readonly maxHU: number;
	readonly clippedVoxelCount?: number | undefined;
	readonly clippedLowCount?: number | undefined;
	readonly clippedHighCount?: number | undefined;
	readonly preClipMinHU?: number | undefined;
	readonly preClipMaxHU?: number | undefined;
	readonly rescaleSlope?: number;
	readonly rescaleIntercept?: number;
	readonly bitsStored?: number | undefined;
	readonly bitsAllocated?: number | undefined;
	readonly isCalibrated?: boolean | undefined;
	readonly defaultWindowWidth?: number;
	readonly defaultWindowLevel?: number;
	readonly isDisposed: boolean;
	readonly isProgressivePreview?: boolean | undefined;
	readonly progressiveRevision?: number | undefined;
	readonly loadedSliceCount?: number | undefined;
	readonly lodLevel?: number | undefined;
	readonly imageOrientationPatient?: readonly number[] | undefined;
	readonly gantryTiltDeg?: number | undefined;
	readonly affineWorldToUvwMatrix4x4?: readonly number[] | undefined;
	readonly hasMissingSlices?: boolean | undefined;
	readonly patientName?: string | undefined;
	readonly isFlippedX?: boolean | undefined;
	readonly isFlippedY?: boolean | undefined;
}

export interface CbctClippedVoxelSummary {
	readonly clippedVoxelCount: number;
	readonly clippedLowCount: number;
	readonly clippedHighCount: number;
	readonly totalVoxels: number;
	readonly labelRu: string;
	readonly shortHintRu: string;
	readonly detailRu: string;
}

/**
 * Builds a calm clinical Russian warning for clipped density values (no dev jargon).
 * Returns `null` when `clippedVoxelCount <= 0` so 99% of clean scans render 0px noise.
 */
export function formatCbctClippedVoxelWarningRu(
	volume: Pick<
		CbctVoxelVolume,
		| "dimensions"
		| "clippedVoxelCount"
		| "clippedLowCount"
		| "clippedHighCount"
		| "preClipMinHU"
		| "preClipMaxHU"
	> | null | undefined,
): CbctClippedVoxelSummary | null {
	if (!volume) return null;
	const rawTotalClipped = volume.clippedVoxelCount;
	if (typeof rawTotalClipped !== "number" || !Number.isFinite(rawTotalClipped) || rawTotalClipped <= 0) {
		return null;
	}
	const clippedVoxelCount = Math.floor(rawTotalClipped);
	if (clippedVoxelCount <= 0) return null;

	const rawLow =
		typeof volume.clippedLowCount === "number" && Number.isFinite(volume.clippedLowCount) && volume.clippedLowCount > 0
			? Math.floor(volume.clippedLowCount)
			: 0;
	const rawHigh =
		typeof volume.clippedHighCount === "number" && Number.isFinite(volume.clippedHighCount) && volume.clippedHighCount > 0
			? Math.floor(volume.clippedHighCount)
			: 0;
	const clippedLowCount = rawLow;
	const clippedHighCount = rawHigh > 0 || rawLow > 0 ? rawHigh : clippedVoxelCount;
	const totalVoxels = Math.max(
		0,
		Math.round(volume.dimensions.width) * Math.round(volume.dimensions.height) * Math.round(volume.dimensions.depth),
	);

	const labelRu =
		clippedHighCount > 0 && clippedLowCount === 0
			? "Часть плотных участков у верхней границы шкалы"
			: clippedLowCount > 0 && clippedHighCount === 0
				? "Часть участков у нижней границы шкалы"
				: "Часть участков у границ шкалы плотности";
	const shortHintRu =
		clippedHighCount > 0 && clippedLowCount === 0
			? "детали металла и эмали могут быть обрезаны"
			: clippedLowCount > 0 && clippedHighCount === 0
				? "детали самых тёмных участков воздуха могут теряться"
				: "детали металла, эмали или воздуха могут быть обрезаны";

	const countStr = String(clippedVoxelCount).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
	const detailParts: string[] = [];
	if (clippedHighCount > 0 && clippedLowCount === 0) {
		detailParts.push(
			`У ${countStr} точек плотность упёрлась в верхнюю границу шкалы — тонкие детали металла, пломб и эмали могут выглядеть сглаженными.`,
		);
	} else if (clippedLowCount > 0 && clippedHighCount === 0) {
		detailParts.push(
			`У ${countStr} точек плотность упёрлась в нижнюю границу шкалы — самые тёмные участки воздуха могут терять градации.`,
		);
	} else {
		detailParts.push(
			`У ${countStr} точек плотность вышла за границы шкалы (${String(clippedHighCount).replace(/\B(?=(\d{3})+(?!\d))/g, " ")} сверху, ${String(clippedLowCount).replace(/\B(?=(\d{3})+(?!\d))/g, " ")} снизу) — детали металла, эмали или воздуха могут теряться.`,
		);
	}
	if (totalVoxels > 0) {
		const pct = (clippedVoxelCount / totalVoxels) * 100;
		const pctText = pct < 0.01 ? "менее 0,01%" : `${pct.toFixed(2).replace(".", ",")}%`;
		detailParts.push(`Доля объёма: ${pctText}.`);
	}
	if (typeof volume.preClipMaxHU === "number" && Number.isFinite(volume.preClipMaxHU) && clippedHighCount > 0) {
		detailParts.push(`Исходный максимум до ограничения: ${Math.round(volume.preClipMaxHU)} HU.`);
	}
	if (typeof volume.preClipMinHU === "number" && Number.isFinite(volume.preClipMinHU) && clippedLowCount > 0) {
		detailParts.push(`Исходный минимум до ограничения: ${Math.round(volume.preClipMinHU)} HU.`);
	}
	return {
		clippedVoxelCount,
		clippedLowCount,
		clippedHighCount,
		totalVoxels,
		labelRu,
		shortHintRu,
		detailRu: detailParts.join(" "),
	};
}

export interface HounsfieldPreset {
	readonly id: string;
	readonly label: string;
	readonly windowWidth: number; // HU range
	readonly windowLevel: number; // HU center
	readonly descriptionRu: string;
}

export const CBCT_HOUNSFIELD_PRESETS: readonly HounsfieldPreset[] = [
	{
		id: "ez3d_bone",
		label: "Кость (5031/1039)",
		windowWidth: 5031,
		windowLevel: 1039,
		descriptionRu: "Стоматологический стандарт костной ткани: кортикальная кость, трабекулы и зубы без засветки",
	},
	{
		id: "bone_dense",
		label: "Зубы и Кость (Dental)",
		windowWidth: 4400,
		windowLevel: 1300,
		descriptionRu: "Стандарт Romexis/HDXWILL: идеальная видимость пульпы, дентина, эмали и трабекул без засветки",
	},
	{
		id: "enamel_dentin",
		label: "Эндодонтия / Кариес",
		windowWidth: 5500,
		windowLevel: 1600,
		descriptionRu: "Максимальная детализация корневых каналов, апексов, кариозных полостей и периодонтальной щели",
	},
	{
		id: "bone_cortical",
		label: "Кортикал / Гребень",
		windowWidth: 3500,
		windowLevel: 900,
		descriptionRu: "Оценка кортикальных пластинок альвеолярного гребня и плотности по Misch",
	},
	{
		id: "soft_tissue",
		label: "Мягкие ткани",
		windowWidth: 600,
		windowLevel: 50,
		descriptionRu: "Визуализация слизистой оболочки, десны, гайморовой пазухи и мягкотканных тяжей",
	},
	{
		id: "implant_metal",
		label: "Имплантаты / Металл",
		windowWidth: 8000,
		windowLevel: 2500,
		descriptionRu: "Подавление металл-артефактов титановых имплантатов, вкладок и циркониевых коронок",
	},
	{
		id: "airways_sinus",
		label: "Пазухи",
		windowWidth: 1600,
		windowLevel: -400,
		descriptionRu: "Оценка верхнечелюстных синусов (пазух) и соустий",
	},
];

export interface SliceRenderOptions {
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly invert?: boolean | undefined;
	readonly slabMode?: SlabProjectionMode | undefined;
	readonly slabThicknessMm?: number | undefined;
	readonly outputBuffer?: Uint8ClampedArray | undefined;
}

export interface MprSliceMetadata {
	readonly plane: MprPlane;
	readonly sliceIndex: number;
	readonly maxSliceIndex: number;
	readonly physicalPositionMm: number;
	readonly widthPx: number;
	readonly heightPx: number;
	readonly pixelSpacingX: number;
	readonly pixelSpacingY: number;
	readonly slabThicknessMm: number;
}

export interface MprSliceExtractionResult {
	readonly data: Uint8ClampedArray; // RGBA 8-bit image buffer
	readonly metadata: MprSliceMetadata;
}

// ─── ROMEXIS 6.X & VATECH EZ3D-I STANDARDS & PALETTES ────────────────────────

// ─── TRANSPARENT RE-EXPORTS (ZERO-DOWNTIME CONTRACT - MANDATE 8B) ────────────
export * from "./cbctOverlayDecorationMath";
export * from "./cbctOverlayMeasurementRenderers";
export * from "./cbctLutMath";
export * from "./cbctOrthogonalSliceMath";
export * from "./cbctVolumeLifecycleMath";
export * from "./cbctAnisotropicCaliperMath";
export * from "./cbctCoordinateMath";
export * from "./cbctRoiProfileMath";
export * from "./cbctObliqueSliceMath";

// ─── FORWARDING RE-EXPORTS FOR OBLIQUE MPR ENGINE ────────────────────────────
import { drawObliqueCrosshairWithRotationHandles } from "./cbctObliqueMath";
export * from "./cbctObliqueMath";
export const drawMprCrosshair = drawObliqueCrosshairWithRotationHandles;
export const drawCbctCrosshair = drawObliqueCrosshairWithRotationHandles;
