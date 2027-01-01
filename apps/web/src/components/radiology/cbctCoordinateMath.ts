/**
 * DENTE CRM — CBCT Coordinate Systems, Projection & Voxel Sampling Math
 * Extracted from cbctMprMath.ts according to Mandate 8b.
 *
 * Implements fundamental DICOM Part 3 / PS 3.3 coordinate conversions:
 * 1. Physical millimeters (worldMm) <-> Discrete voxel index (vox).
 * 2. World millimeters (worldMm) <-> 2D Slice pixels (slicePx) across Axial, Coronal, Sagittal.
 * 3. 2D Slice pixels (slicePx) <-> Screen canvas pixels (screenPx) with zoom/pan transforms.
 * 4. Boundary clamping (clampCoordinateToVolume) and sub-voxel continuous mapping.
 * 5. Calibrated HU sampling (sampleVoxelHU).
 */

import {
	buildPanoArchSampleField,
	orientArchOutwardNormal,
	panoNormToWorld3D,
	triangulateNormalOffsetFromPairedViews,
	world3DToPanoNorm,
	type HuSamplerAtWorldMm,
	type PanoArchGeometry,
	type PanoNormToWorld3DParams,
	type PanoNormToWorld3DResult,
	type PanoSnapConfidence,
	type World3DToPanoNormResult,
} from "@dental/shared/radiology";
import type {
	CbctVoxelVolume,
	MprPlane,
	Point3D,
	CbctViewportType,
	ViewportTransform,
} from "./cbctMprMath";

export {
	orientArchOutwardNormal,
	panoNormToWorld3D,
	triangulateNormalOffsetFromPairedViews,
	world3DToPanoNorm,
	type HuSamplerAtWorldMm,
	type PanoArchGeometry,
	type PanoNormToWorld3DParams,
	type PanoNormToWorld3DResult,
	type PanoSnapConfidence,
	type World3DToPanoNormResult,
};

// ─── 1. COORDINATE PROJECTION & CONVERSION MATH ──────────────────────────────

/**
 * Converts a 3D physical world point (mm) to slice pixel coordinates on a given viewport.
 */
export function worldMmToSlicePx(
	pointMm: Point3D,
	plane: CbctViewportType,
	volume: CbctVoxelVolume,
): { x: number; y: number } {
	const continuous = worldMmToSlicePxContinuous(pointMm, plane, volume);
	return {
		x: Math.round(continuous.x),
		y: Math.round(continuous.y),
	};
}

export interface OrthogonalSliceGeometry {
	readonly widthPx: number;
	readonly heightPx: number;
	readonly pixelSpacingX: number;
	readonly pixelSpacingY: number;
	readonly isIsotropicZ: boolean;
}

/**
 * Single SSOT for orthogonal MPR slice dimensions and effective in-plane pixel spacing.
 * Preserves exact raw voxel depth on isotropic volumes (`|spZ - inPlane| < 1e-4`), and
 * stretches coronal/sagittal height on anisotropic volumes so physical proportions match
 * WebGL textures, oblique reslicing, rulers, slab corridors, and vector overlays 1:1.
 */
export function getOrthogonalSliceGeometry(
	volume: CbctVoxelVolume,
	plane: MprPlane,
): OrthogonalSliceGeometry {
	const sp = volume.spacingMm;
	const spX = (sp?.x && sp.x > 0) ? sp.x : 0.2;
	const spY = (sp?.y && sp.y > 0) ? sp.y : 0.2;
	const spZ = (sp?.z && sp.z > 0) ? sp.z : 0.2;
	const dim = volume.dimensions;

	switch (plane) {
		case "axial":
			return {
				widthPx: dim.width,
				heightPx: dim.height,
				pixelSpacingX: spX,
				pixelSpacingY: spY,
				isIsotropicZ: true,
			};
		case "coronal": {
			const isIsotropicZ = Math.abs(spZ - spX) < 1e-4;
			const heightPx = isIsotropicZ
				? dim.depth
				: Math.max(1, Math.round((dim.depth * spZ) / spX));
			return {
				widthPx: dim.width,
				heightPx,
				pixelSpacingX: spX,
				pixelSpacingY: isIsotropicZ ? spZ : (dim.depth * spZ) / heightPx,
				isIsotropicZ,
			};
		}
		case "sagittal": {
			const isIsotropicZ = Math.abs(spZ - spY) < 1e-4;
			const heightPx = isIsotropicZ
				? dim.depth
				: Math.max(1, Math.round((dim.depth * spZ) / spY));
			return {
				widthPx: dim.height,
				heightPx,
				pixelSpacingX: spY,
				pixelSpacingY: isIsotropicZ ? spZ : (dim.depth * spZ) / heightPx,
				isIsotropicZ,
			};
		}
	}
}

/**
 * Continuous sub-pixel accurate conversion from 3D physical world point (mm) to slice pixel coordinates.
 * Eliminates discontinuous 1-pixel shudder / jitter during continuous mouse dragging.
 */
export function worldMmToSlicePxContinuous(
	pointMm: Point3D,
	plane: CbctViewportType,
	volume: CbctVoxelVolume,
): { x: number; y: number } {
	const sp = volume.spacingMm;
	const spZ = (sp?.z && sp.z > 0) ? sp.z : 0.2;
	const vox = worldMmToVoxelContinuous(pointMm, volume);
	const depthMax = volume.dimensions.depth - 1;

	switch (plane) {
		case "axial":
			return { x: vox.x, y: vox.y };
		case "coronal": {
			const geom = getOrthogonalSliceGeometry(volume, "coronal");
			if (geom.isIsotropicZ) {
				return { x: vox.x, y: depthMax - vox.z };
			}
			const maxSliceY = geom.heightPx - 1;
			const y = maxSliceY - (vox.z * spZ) / geom.pixelSpacingY;
			return { x: vox.x, y: Math.max(0, Math.min(maxSliceY, y)) };
		}
		case "sagittal": {
			const geom = getOrthogonalSliceGeometry(volume, "sagittal");
			if (geom.isIsotropicZ) {
				return { x: vox.y, y: depthMax - vox.z };
			}
			const maxSliceY = geom.heightPx - 1;
			const y = maxSliceY - (vox.z * spZ) / geom.pixelSpacingY;
			return { x: vox.y, y: Math.max(0, Math.min(maxSliceY, y)) };
		}
		default:
			return { x: vox.x, y: vox.y };
	}
}

/**
 * Maps 2D slice pixel coordinates to 2D screen canvas pixels using the viewport pan/zoom transform.
 */
export function slicePxToScreenPx(
	slicePx: { readonly x: number; readonly y: number },
	transform?: { readonly panX?: number | undefined; readonly panY?: number | undefined; readonly zoom?: number | undefined } | undefined,
): { x: number; y: number } {
	const zoom = transform?.zoom ?? 1.0;
	const panX = transform?.panX ?? 0.0;
	const panY = transform?.panY ?? 0.0;
	return {
		x: slicePx.x * zoom + panX,
		y: slicePx.y * zoom + panY,
	};
}

/**
 * Maps 3D world millimeter coordinates to 2D screen canvas pixels using slice projection and viewport transform.
 */
export function worldMmToScreenPx(
	worldMm: Point3D,
	plane: CbctViewportType,
	volume: CbctVoxelVolume,
	transform?: { readonly panX?: number | undefined; readonly panY?: number | undefined; readonly zoom?: number | undefined } | undefined,
): { x: number; y: number } {
	const slicePx = worldMmToSlicePx(worldMm, plane, volume);
	return slicePxToScreenPx(slicePx, transform);
}

/**
 * Builds closed-form `PanoArchGeometry` matching rendered panoramic pixels
 * (prefers extended `opgSplinePointsMm` / `opgArcLengthMm` when present so
 * retromolar extensions never introduce horizontal click drift).
 */
export function buildPanoArchGeometry(
	archCurve: {
		readonly splinePointsMm: readonly { readonly x: number; readonly y: number }[];
		readonly totalArcLengthMm: number;
		readonly planeZMm?: number | undefined;
		readonly centerZMm?: number | undefined;
		readonly occlusalPlaneTilt?: PanoArchGeometry["occlusalPlaneTilt"];
	} | null | undefined,
	panoramicData?: {
		readonly widthPx?: number | undefined;
		readonly heightPx?: number | undefined;
		readonly heightMm?: number | undefined;
		readonly centerZMm?: number | undefined;
		readonly opgArcLengthMm?: number | undefined;
		readonly opgSplinePointsMm?: readonly { readonly x: number; readonly y: number }[] | undefined;
	} | null | undefined,
	fallbackArcLengthMm?: number | undefined,
): PanoArchGeometry | undefined {
	const splinePointsMm =
		panoramicData?.opgSplinePointsMm && panoramicData.opgSplinePointsMm.length >= 2
			? panoramicData.opgSplinePointsMm
			: archCurve?.splinePointsMm;
	if (!splinePointsMm || splinePointsMm.length < 2) {
		return undefined;
	}
	const totalArcLengthMm =
		typeof panoramicData?.opgArcLengthMm === "number" && Number.isFinite(panoramicData.opgArcLengthMm) && panoramicData.opgArcLengthMm > 0
			? panoramicData.opgArcLengthMm
			: typeof archCurve?.totalArcLengthMm === "number" && Number.isFinite(archCurve.totalArcLengthMm) && archCurve.totalArcLengthMm > 0
				? archCurve.totalArcLengthMm
				: typeof fallbackArcLengthMm === "number" && Number.isFinite(fallbackArcLengthMm) && fallbackArcLengthMm > 0
					? fallbackArcLengthMm
					: 100.0;
	const centerZMm =
		typeof panoramicData?.centerZMm === "number" && Number.isFinite(panoramicData.centerZMm)
			? panoramicData.centerZMm
			: typeof archCurve?.planeZMm === "number" && Number.isFinite(archCurve.planeZMm)
				? archCurve.planeZMm
				: typeof archCurve?.centerZMm === "number" && Number.isFinite(archCurve.centerZMm)
					? archCurve.centerZMm
					: 0.0;
	const heightMm =
		typeof panoramicData?.heightMm === "number" && Number.isFinite(panoramicData.heightMm) && panoramicData.heightMm > 0
			? panoramicData.heightMm
			: 74.0;
	return {
		splinePointsMm,
		totalArcLengthMm,
		centerZMm,
		heightMm,
		...(panoramicData?.widthPx !== undefined ? { widthPx: panoramicData.widthPx } : {}),
		...(panoramicData?.heightPx !== undefined ? { heightPx: panoramicData.heightPx } : {}),
		...(archCurve?.occlusalPlaneTilt !== undefined ? { occlusalPlaneTilt: archCurve.occlusalPlaneTilt } : {}),
	};
}

export interface PanoProjectionContext {
	readonly archGeometry: PanoArchGeometry | undefined;
	readonly hasExtendedSpline: boolean;
	readonly startExtendMm: number;
	readonly opgArcLengthMm: number;
	readonly totalArcLengthMm: number;
	readonly heightMm: number;
	readonly centerZMm: number;
	readonly zTopMm: number;
	readonly hasOffsetFallback: boolean;
}

/**
 * Single SSOT resolver for panoramic overlay projection parameters (extended
 * `opgSplinePointsMm`, offset-only `opgStartExtendMm` / `opgArcLengthMm` fallback,
 * `heightMm`, `centerZMm`, and `occlusalPlaneTilt` via `buildPanoArchGeometry`).
 */
export function resolvePanoProjectionContext(
	archCurve: Parameters<typeof buildPanoArchGeometry>[0],
	panoramicData?: (Parameters<typeof buildPanoArchGeometry>[1] & {
		readonly opgStartExtendMm?: number | undefined;
	}) | null | undefined,
	fallbackArcLengthMm?: number | undefined,
): PanoProjectionContext {
	const archGeometry = buildPanoArchGeometry(archCurve, panoramicData, fallbackArcLengthMm);
	const hasExtendedSpline = Boolean(
		panoramicData?.opgSplinePointsMm && panoramicData.opgSplinePointsMm.length >= 2,
	);
	const startExtendMm =
		!hasExtendedSpline &&
		typeof panoramicData?.opgStartExtendMm === "number" &&
		Number.isFinite(panoramicData.opgStartExtendMm) &&
		panoramicData.opgStartExtendMm > 0
			? panoramicData.opgStartExtendMm
			: 0;
	const opgArcLengthMm =
		!hasExtendedSpline &&
		typeof panoramicData?.opgArcLengthMm === "number" &&
		Number.isFinite(panoramicData.opgArcLengthMm) &&
		panoramicData.opgArcLengthMm > 0
			? panoramicData.opgArcLengthMm
			: 0;
	const hasOffsetFallback = startExtendMm > 0 || opgArcLengthMm > 0;
	const totalArcLengthMm =
		opgArcLengthMm > 0
			? opgArcLengthMm
			: (archGeometry?.totalArcLengthMm ?? archCurve?.totalArcLengthMm ?? fallbackArcLengthMm ?? 100.0) || 100.0;
	const heightMm =
		archGeometry?.heightMm && archGeometry.heightMm > 0
			? archGeometry.heightMm
			: typeof panoramicData?.heightMm === "number" && Number.isFinite(panoramicData.heightMm) && panoramicData.heightMm > 0
				? panoramicData.heightMm
				: 74.0;
	const centerZMm =
		archGeometry?.centerZMm ??
		(typeof panoramicData?.centerZMm === "number" && Number.isFinite(panoramicData.centerZMm)
			? panoramicData.centerZMm
			: typeof archCurve?.planeZMm === "number" && Number.isFinite(archCurve.planeZMm)
				? archCurve.planeZMm
				: 0.0);
	return {
		archGeometry,
		hasExtendedSpline,
		startExtendMm,
		opgArcLengthMm,
		totalArcLengthMm,
		heightMm,
		centerZMm,
		zTopMm: centerZMm + heightMm / 2.0,
		hasOffsetFallback,
	};
}

function getBasePanoArchLengthMm(archGeometry: PanoArchGeometry): number {
	const field = buildPanoArchSampleField(archGeometry.splinePointsMm);
	return field.totalArcLengthMm > 1e-6
		? field.totalArcLengthMm
		: Math.max(1e-6, archGeometry.totalArcLengthMm);
}

/**
 * SSOT forward mapping `worldMm -> panoramic slicePx` backed by `resolvePanoProjectionContext`
 * (supports extended `opgSplinePointsMm`, offset-only `opgStartExtendMm`/`opgArcLengthMm`, and flat fallback).
 */
export function projectWorldMmToPanoSlicePx(
	pointMm: Point3D,
	panoDimensions: {
		readonly widthPx: number;
		readonly heightPx: number;
		readonly heightMm?: number | undefined;
		readonly centerZMm?: number | undefined;
	},
	projCtx: PanoProjectionContext,
): { x: number; y: number } {
	if (projCtx.archGeometry && projCtx.hasOffsetFallback) {
		const mapped = world3DToPanoNorm(
			{ xMm: pointMm.x, yMm: pointMm.y, zMm: pointMm.z },
			projCtx.archGeometry,
		);
		const ratio = projCtx.totalArcLengthMm > 0
			? Math.max(0, Math.min(1, (mapped.arcLengthMm + projCtx.startExtendMm) / projCtx.totalArcLengthMm))
			: 0;
		return {
			x: ratio * panoDimensions.widthPx,
			y: ((projCtx.zTopMm - (pointMm.z - mapped.zOffsetMm)) / projCtx.heightMm) * panoDimensions.heightPx,
		};
	}
	return panoramicWorldMmToSlicePx(
		pointMm,
		panoDimensions,
		projCtx.totalArcLengthMm,
		projCtx.archGeometry ? { archGeometry: projCtx.archGeometry } : undefined,
	);
}

/**
 * SSOT inverse mapping `panoramic slicePx -> worldMm` backed by `resolvePanoProjectionContext`
 * (reverses offset-only `opgStartExtendMm`/`opgArcLengthMm` against the base spline arc length).
 */
export function projectPanoSlicePxToWorldMm(
	slicePx: { readonly x: number; readonly y: number },
	panoDimensions: {
		readonly widthPx: number;
		readonly heightPx: number;
		readonly heightMm?: number | undefined;
		readonly centerZMm?: number | undefined;
	},
	projCtx: PanoProjectionContext,
): Point3D {
	if (projCtx.archGeometry && projCtx.hasOffsetFallback) {
		const widthPx = Math.max(1, panoDimensions.widthPx);
		const heightPx = Math.max(1, panoDimensions.heightPx);
		const baseLen = getBasePanoArchLengthMm(projCtx.archGeometry);
		const arcMm = (slicePx.x / widthPx) * projCtx.totalArcLengthMm - projCtx.startExtendMm;
		const uNorm = Math.max(0, Math.min(1000, (arcMm / baseLen) * 1000));
		const vNorm = Math.max(0, Math.min(1000, (slicePx.y / heightPx) * 1000));
		const mapped = panoNormToWorld3D({
			uNorm,
			vNorm,
			arch: projCtx.archGeometry,
		});
		return {
			x: Number(mapped.worldPointMm.xMm.toFixed(2)),
			y: Number(mapped.worldPointMm.yMm.toFixed(2)),
			z: Number(mapped.worldPointMm.zMm.toFixed(2)),
		};
	}
	return panoramicSlicePxToWorldMm(
		slicePx,
		panoDimensions,
		projCtx.totalArcLengthMm,
		projCtx.archGeometry ? { archGeometry: projCtx.archGeometry } : undefined,
	);
}

/**
 * Converts a 3D physical coordinate on a panoramic reconstruction to 2D slice pixel coordinates.
 * When `archOptions.archGeometry` is supplied, uses exact curved-spline + tilt projection.
 */
export function panoramicWorldMmToSlicePx(
	pointMm: Point3D,
	panoDimensions: { readonly widthPx: number; readonly heightPx: number; readonly heightMm?: number | undefined; readonly centerZMm?: number | undefined },
	totalArcLengthMm = 100.0,
	archOptions?: { readonly archGeometry?: PanoArchGeometry | undefined },
): { x: number; y: number } {
	if (archOptions?.archGeometry) {
		const mapped = world3DToPanoNorm(
			{ xMm: pointMm.x, yMm: pointMm.y, zMm: pointMm.z },
			archOptions.archGeometry,
		);
		return {
			x: (mapped.uNorm / 1000) * panoDimensions.widthPx,
			y: (mapped.vNorm / 1000) * panoDimensions.heightPx,
		};
	}
	const totalArc = totalArcLengthMm > 0 ? totalArcLengthMm : 100.0;
	const panoHMm = panoDimensions.heightMm ?? 74.0;
	const centerZMm = panoDimensions.centerZMm ?? 0.0;
	const zTopMm = centerZMm + panoHMm / 2.0;

	const sliceX = (pointMm.x / totalArc) * panoDimensions.widthPx;
	const sliceY = ((zTopMm - pointMm.z) / panoHMm) * panoDimensions.heightPx;
	return { x: sliceX, y: sliceY };
}

/**
 * Converts 2D slice pixel coordinates on a panoramic reconstruction back to 3D physical millimeter coordinates.
 * When `archOptions.archGeometry` is supplied, returns true 3D `(x, y, z)` accounting for outward normal offset
 * and occlusal plane tilt (`pitch`/`roll`), plus optional HU ridge-peak snap.
 */
export function panoramicSlicePxToWorldMm(
	slicePx: { readonly x: number; readonly y: number },
	panoDimensions: { readonly widthPx: number; readonly heightPx: number; readonly heightMm?: number | undefined; readonly centerZMm?: number | undefined },
	totalArcLengthMm = 100.0,
	archOptions?: {
		readonly archGeometry?: PanoArchGeometry | undefined;
		readonly normalOffsetMm?: number | undefined;
		readonly sampleHuAtWorldMm?: HuSamplerAtWorldMm | undefined;
	},
): Point3D {
	if (archOptions?.archGeometry) {
		const uNorm = (slicePx.x / Math.max(1, panoDimensions.widthPx)) * 1000;
		const vNorm = (slicePx.y / Math.max(1, panoDimensions.heightPx)) * 1000;
		const mapped = panoNormToWorld3D({
			uNorm,
			vNorm,
			arch: archOptions.archGeometry,
			...(archOptions.normalOffsetMm !== undefined ? { normalOffsetMm: archOptions.normalOffsetMm } : {}),
			...(archOptions.sampleHuAtWorldMm !== undefined ? { sampleHuAtWorldMm: archOptions.sampleHuAtWorldMm } : {}),
		});
		return {
			x: Number(mapped.worldPointMm.xMm.toFixed(2)),
			y: Number(mapped.worldPointMm.yMm.toFixed(2)),
			z: Number(mapped.worldPointMm.zMm.toFixed(2)),
		};
	}
	const totalArc = totalArcLengthMm > 0 ? totalArcLengthMm : 100.0;
	const panoHMm = panoDimensions.heightMm ?? 74.0;
	const centerZMm = panoDimensions.centerZMm ?? 0.0;
	const zTopMm = centerZMm + panoHMm / 2.0;

	const xMm = (slicePx.x / panoDimensions.widthPx) * totalArc;
	const zMm = zTopMm - (slicePx.y / panoDimensions.heightPx) * panoHMm;
	return { x: Number(xMm.toFixed(2)), y: 0, z: Number(zMm.toFixed(2)) };
}

/**
 * Converts a 3D physical millimeter coordinate on a cross-section slice to 2D slice pixel coordinates.
 */
export function crossSectionWorldMmToSlicePx(
	pointMm: Point3D,
	crossDimensions: { readonly widthPx: number; readonly heightPx: number; readonly pixelSpacingMm?: number | undefined },
	canvasWidth?: number | undefined,
): { x: number; y: number } {
	const pxSpacing = (crossDimensions.pixelSpacingMm !== undefined && Number.isFinite(crossDimensions.pixelSpacingMm) && crossDimensions.pixelSpacingMm > 0)
		? crossDimensions.pixelSpacingMm
		: 0.25;
	const cW = canvasWidth ?? crossDimensions.widthPx;
	const centerX = cW / 2;
	const topY = 20;

	const sliceX = centerX + pointMm.x / pxSpacing;
	const sliceY = topY + pointMm.z / pxSpacing;
	return { x: sliceX, y: sliceY };
}

/**
 * Converts 2D slice pixel coordinates on a cross-section slice back to 3D physical millimeter coordinates.
 */
export function crossSectionSlicePxToWorldMm(
	slicePx: { readonly x: number; readonly y: number },
	crossDimensions: { readonly widthPx: number; readonly heightPx: number; readonly pixelSpacingMm?: number | undefined },
	canvasWidth?: number | undefined,
): Point3D {
	const pxSpacing = (crossDimensions.pixelSpacingMm !== undefined && Number.isFinite(crossDimensions.pixelSpacingMm) && crossDimensions.pixelSpacingMm > 0)
		? crossDimensions.pixelSpacingMm
		: 0.25;
	const cW = canvasWidth ?? crossDimensions.widthPx;
	const centerX = cW / 2;
	const topY = 20;

	const xMm = (slicePx.x - centerX) * pxSpacing;
	const zMm = (slicePx.y - topY) * pxSpacing;
	return { x: Number(xMm.toFixed(2)), y: 0, z: Number(zMm.toFixed(2)) };
}


/**
 * Converts slice pixel coordinates on a given viewport back to a 3D physical world point (mm).
 */
export function slicePxToWorldMm(
	pixel: { readonly x: number; readonly y: number },
	plane: CbctViewportType,
	currentCrosshairMm: Point3D,
	volume: CbctVoxelVolume,
): Point3D {
	const curVox = worldMmToVoxel(currentCrosshairMm, volume);
	const depthMax = volume.dimensions.depth - 1;
	const sp = volume.spacingMm;
	const spZ = (sp?.z && sp.z > 0) ? sp.z : 0.2;

	switch (plane) {
		case "axial":
			return voxelToWorldMm({ x: Math.round(pixel.x), y: Math.round(pixel.y), z: curVox.z }, volume);
		case "coronal": {
			const geom = getOrthogonalSliceGeometry(volume, "coronal");
			let voxZ: number;
			if (geom.isIsotropicZ) {
				voxZ = depthMax - Math.round(pixel.y);
			} else {
				const maxSliceY = geom.heightPx - 1;
				voxZ = Math.round(((maxSliceY - pixel.y) * geom.pixelSpacingY) / spZ);
			}
			return voxelToWorldMm({ x: Math.round(pixel.x), y: curVox.y, z: Math.max(0, Math.min(depthMax, voxZ)) }, volume);
		}
		case "sagittal": {
			const geom = getOrthogonalSliceGeometry(volume, "sagittal");
			let voxZ: number;
			if (geom.isIsotropicZ) {
				voxZ = depthMax - Math.round(pixel.y);
			} else {
				const maxSliceY = geom.heightPx - 1;
				voxZ = Math.round(((maxSliceY - pixel.y) * geom.pixelSpacingY) / spZ);
			}
			return voxelToWorldMm({ x: curVox.x, y: Math.round(pixel.x), z: Math.max(0, Math.min(depthMax, voxZ)) }, volume);
		}
		default:
			return voxelToWorldMm({ x: Math.round(pixel.x), y: Math.round(pixel.y), z: curVox.z }, volume);
	}
}

/**
 * Computes min and max voxel indices for slab projection boundaries.
 */
export function calculateSlabVoxelBounds(
	centerVoxel: number,
	slabThicknessMm: number,
	voxelSpacingMm: number,
	maxVoxelIndex: number,
): { startVoxel: number; endVoxel: number; halfSlabVoxels: number } {
	const validSpacing = (Number.isFinite(voxelSpacingMm) && voxelSpacingMm > 0) ? voxelSpacingMm : 0.2;
	if (slabThicknessMm <= validSpacing) {
		return { startVoxel: centerVoxel, endVoxel: centerVoxel, halfSlabVoxels: 0 };
	}
	const slabVoxelCount = Math.max(1, Math.round(slabThicknessMm / validSpacing));
	const halfSlabVoxels = Math.floor(slabVoxelCount / 2);
	const startVoxel = Math.max(0, centerVoxel - halfSlabVoxels);
	const endVoxel = Math.min(maxVoxelIndex, centerVoxel + halfSlabVoxels);
	return { startVoxel, endVoxel, halfSlabVoxels };
}

/**
 * Converts real-world physical millimeters into voxel buffer indices.
 * Overloaded: supports worldMmToVoxel(pointMm, volume) and worldMmToVoxel(volume, pointMm).
 */
function isCbctVolumeArg(val: unknown): val is CbctVoxelVolume {
	return typeof val === "object" && val !== null && ("data" in val || "dimensions" in val);
}

function isPoint3DArg(val: unknown): val is Point3D {
	return typeof val === "object" && val !== null && "x" in val && "y" in val && "z" in val && !("dimensions" in val);
}

export function worldMmToVoxel(
	arg1: Point3D | CbctVoxelVolume,
	arg2: CbctVoxelVolume | Point3D,
): { x: number; y: number; z: number } {
	let pointMm: Point3D | undefined;
	let volume: CbctVoxelVolume | undefined;

	if (isCbctVolumeArg(arg1)) {
		volume = arg1;
		pointMm = isPoint3DArg(arg2) ? arg2 : undefined;
	} else {
		pointMm = isPoint3DArg(arg1) ? arg1 : undefined;
		volume = isCbctVolumeArg(arg2) ? arg2 : undefined;
	}

	const sp = volume?.spacingMm;
	const sx = (sp?.x && sp.x > 0) ? sp.x : 0.2;
	const sy = (sp?.y && sp.y > 0) ? sp.y : 0.2;
	const sz = (sp?.z && sp.z > 0) ? sp.z : 0.2;

	const ox = volume?.originMm?.x ?? 0;
	const oy = volume?.originMm?.y ?? 0;
	const oz = volume?.originMm?.z ?? 0;

	const px = pointMm?.x ?? 0;
	const py = pointMm?.y ?? 0;
	const pz = pointMm?.z ?? 0;

	const relX = px - ox;
	const relY = py - oy;
	const relZ = pz - oz;

	const vx = Math.round(relX / sx);
	const vy = Math.round(relY / sy);
	const vz = Math.round(relZ / sz);

	const w = volume?.dimensions?.width ?? 256;
	const h = volume?.dimensions?.height ?? 256;
	const d = volume?.dimensions?.depth ?? 256;

	return {
		x: Math.max(0, Math.min(w - 1, vx)),
		y: Math.max(0, Math.min(h - 1, vy)),
		z: Math.max(0, Math.min(d - 1, vz)),
	};
}

/**
 * Converts voxel buffer indices (x, y, z) into real-world physical millimeters.
 * Overloaded: supports voxelToWorldMm(voxel, volume) and voxelToWorldMm(volume, vx, vy, vz).
 */
export function voxelToWorldMm(
	arg1: { x: number; y: number; z: number } | CbctVoxelVolume,
	arg2: CbctVoxelVolume | number,
	arg3?: number,
	arg4?: number,
): Point3D {
	let volume: CbctVoxelVolume;
	let vx = 0;
	let vy = 0;
	let vz = 0;

	if (typeof arg2 === "number") {
		if (!isCbctVolumeArg(arg1)) {
			return { x: 0, y: 0, z: 0 };
		}
		volume = arg1;
		vx = arg2;
		vy = arg3 ?? 0;
		vz = arg4 ?? 0;
	} else {
		if (!isPoint3DArg(arg1) || !isCbctVolumeArg(arg2)) {
			return { x: 0, y: 0, z: 0 };
		}
		volume = arg2;
		vx = arg1.x;
		vy = arg1.y;
		vz = arg1.z;
	}

	const sp = volume.spacingMm;
	const sx = (sp?.x && sp.x > 0) ? sp.x : 0.2;
	const sy = (sp?.y && sp.y > 0) ? sp.y : 0.2;
	const sz = (sp?.z && sp.z > 0) ? sp.z : 0.2;

	return {
		x: Number((volume.originMm.x + vx * sx).toFixed(2)),
		y: Number((volume.originMm.y + vy * sy).toFixed(2)),
		z: Number((volume.originMm.z + vz * sz).toFixed(2)),
	};
}

/**
 * Clamps real-world millimeter coordinates strictly inside the 3D volume bounding box.
 */
export function clampCoordinateToVolume(worldMm: Point3D, volume: CbctVoxelVolume): Point3D {
	if (!volume) return { ...worldMm };
	const ox = volume.originMm?.x ?? 0;
	const oy = volume.originMm?.y ?? 0;
	const oz = volume.originMm?.z ?? 0;
	const psx = volume.physicalSizeMm?.x ?? 50;
	const psy = volume.physicalSizeMm?.y ?? 50;
	const psz = volume.physicalSizeMm?.z ?? 50;

	const halfX = psx / 2;
	const halfY = psy / 2;
	const halfZ = psz / 2;

	const minX = Math.min(ox, -halfX);
	const maxX = Math.max(ox + psx, halfX);
	const minY = Math.min(oy, -halfY);
	const maxY = Math.max(oy + psy, halfY);
	const minZ = Math.min(oz, -halfZ);
	const maxZ = Math.max(oz + psz, halfZ);

	const safeX = Number.isFinite(worldMm.x) ? Math.max(minX, Math.min(maxX, worldMm.x)) : 0;
	const safeY = Number.isFinite(worldMm.y) ? Math.max(minY, Math.min(maxY, worldMm.y)) : 0;
	const safeZ = Number.isFinite(worldMm.z) ? Math.max(minZ, Math.min(maxZ, worldMm.z)) : 0;

	return {
		x: Number(safeX.toFixed(2)),
		y: Number(safeY.toFixed(2)),
		z: Number(safeZ.toFixed(2)),
	};
}

/**
 * Calculates current slice index for a specific plane from world millimeters.
 */
export function calculateMprSliceIndex(worldMm: Point3D, plane: MprPlane, volume: CbctVoxelVolume): number {
	const clamped = clampCoordinateToVolume(worldMm, volume);
	const vox = worldMmToVoxel(clamped, volume);
	switch (plane) {
		case "axial":
			return vox.z;
		case "coronal":
			return vox.y;
		case "sagittal":
			return vox.x;
	}
}

// ─── 2. VOXEL SAMPLING & HOUNSFIELD WINDOWING ────────────────────────────────

/**
 * Safely samples Hounsfield Unit (HU) from volume buffer with boundary checking and RescaleSlope/Intercept calibration.
 * Overloaded: supports (x, y, z, volume) and (volume, x, y, z).
 */
export function sampleVoxelHU(
	arg1: number | CbctVoxelVolume,
	arg2: number,
	arg3: number,
	arg4?: number | CbctVoxelVolume,
): number {
	let volume: CbctVoxelVolume;
	let x: number;
	let y: number;
	let z: number;

	if (typeof arg1 === "object") {
		volume = arg1;
		x = arg2;
		y = arg3;
		z = typeof arg4 === "number" ? arg4 : 0;
	} else {
		x = arg1;
		y = arg2;
		z = arg3;
		if (!isCbctVolumeArg(arg4)) {
			return -1000;
		}
		volume = arg4;
	}

	const w = volume.dimensions?.width ?? 256;
	const h = volume.dimensions?.height ?? 256;
	const d = volume.dimensions?.depth ?? 256;

	if (
		!volume ||
		!volume.data ||
		volume.isDisposed ||
		x < 0 ||
		x >= w ||
		y < 0 ||
		y >= h ||
		z < 0 ||
		z >= d
	) {
		return -1000; // Air HU fallback
	}

	const index = z * (w * h) + y * w + x;
	const raw = volume.data[index] ?? -1000;
	if (volume.isCalibrated === false) {
		const slope = volume.rescaleSlope ?? 1;
		const intercept = volume.rescaleIntercept ?? 0;
		const val = raw * slope + intercept;
		return Math.max(-32768, Math.min(32767, Math.round(val)));
	}
	return Math.max(-32768, Math.min(32767, raw));
}

/**
 * Continuous millimeter to fractional sub-voxel coordinate mapping.
 */
export function worldMmToVoxelContinuous(
	pointMm: Point3D,
	volume: CbctVoxelVolume,
): { x: number; y: number; z: number } {
	const sp = volume.spacingMm;
	const sx = (sp?.x && sp.x > 0) ? sp.x : 0.2;
	const sy = (sp?.y && sp.y > 0) ? sp.y : 0.2;
	const sz = (sp?.z && sp.z > 0) ? sp.z : 0.2;
	return {
		x: (pointMm.x - volume.originMm.x) / sx,
		y: (pointMm.y - volume.originMm.y) / sy,
		z: (pointMm.z - volume.originMm.z) / sz,
	};
}
