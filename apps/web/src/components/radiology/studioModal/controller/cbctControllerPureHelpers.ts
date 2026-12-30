/**
 * cbctControllerPureHelpers.ts — чистые функции и контракты для оркестратора студии КЛКТ (Layer 1).
 * 0 React-хуков и 0 побочных эффектов: удобно для unit-тестирования и строгого DAG.
 */

import { isValidFdiToothNumber } from "@dental/shared";
import { OPG_R4_SHARPEN_AMOUNT } from "@dental/shared/radiology";
import { parseStrictFiniteNumber } from "../../../../utils/strictNumberParsing";
import type {
	CbctViewportType,
	CbctVoxelVolume,
	Point3D,
	ViewportTransform,
} from "../../cbctMprMath";
import {
	CBCT_HOUNSFIELD_PRESETS,
	DEFAULT_OBLIQUE_ROTATION,
} from "../../cbctMprMath";
import { CLINICAL_RADIOLOGY_PRESETS } from "../../cbctLutMath";
import { computeAdaptiveTissueLevels } from "../../mpr/cbctHistogramLevels";
import { computeOraxisDensityPresets } from "../../mpr/windowPanel";
import type { ReportShotViewport } from "../../mpr/exports/cbctReportSnapshots";
import {
	getDefaultViewportTransforms,
	resolveViewportWindow,
	type CbctViewportWindowOverrides,
	type StudioMode,
} from "../../mpr/cbctStudioTypes";
import type { DentalArchCurve } from "../../dentalCurveEngine";
import type { PanoTiltMode } from "../../mpr/panoramic/CbctPanoramicCurvePanel";
import type { PanoTroughPreset } from "../useCbctStudioModalState";
import { resolvePanoTroughPresetFromThickness } from "../useCbctStudioViewerPersistence";

export type CbctGlColorMapMode = "grayscale" | "bone_density" | "endo" | "inverted";
export type CbctSlabMode = "single" | "average" | "mip" | "minip" | "sum";

export interface CbctResetAllStateSlice {
	readonly volume: CbctVoxelVolume | null;
	readonly doctorDefaults: { readonly gamma?: number | undefined };
	readonly setCrosshairMm: (pt: { x: number; y: number; z: number }) => void;
	readonly setObliqueAngles: (angles: typeof DEFAULT_OBLIQUE_ROTATION) => void;
	readonly setTransforms: (t: ReturnType<typeof getDefaultViewportTransforms>) => void;
	readonly setRulers: (v: never[]) => void;
	readonly setAngles: (v: never[]) => void;
	readonly setAreaMeasurements?: ((v: never[]) => void) | undefined;
	readonly setActiveArea?: ((v: null) => void) | undefined;
	readonly setArrowAnnotations?: ((v: never[]) => void) | undefined;
	readonly setActiveArrow?: ((v: null) => void) | undefined;
	readonly setPendingArrowDraft?: ((v: null) => void) | undefined;
	readonly setProbeMarkers: (v: never[]) => void;
	readonly setActiveTool: (tool: "crosshair") => void;
	readonly setSelectedMeasurement: (m: null) => void;
	readonly setWindowWidth: (w: number) => void;
	readonly setWindowLevel: (l: number) => void;
	readonly setWindowScope: (scope: "all") => void;
	readonly setViewportWindowOverrides: (o: null) => void;
	readonly setSlabMode: (m: "single") => void;
	readonly setSlabThicknessMm: (mm: number) => void;
	readonly setPanoThicknessMm: (mm: number) => void;
	readonly setPanoTroughPreset: (preset: PanoTroughPreset) => void;
	readonly setPanoProjectionMode: (mode: string) => void;
	readonly setPanoTiltMode?: ((mode: PanoTiltMode) => void) | undefined;
	readonly setPanoSharpnessAmount?: ((amount: number) => void) | undefined;
	readonly setPanoHeightMm?: ((heightMm: number | undefined) => void) | undefined;
	readonly setPanoLayerOffsetMm?: ((offsetMm: number) => void) | undefined;
	readonly setActivePreset: (preset: string) => void;
	readonly setGamma: (g: number) => void;
	readonly setDenoiseAmount: (d: number) => void;
	readonly setMetalArtifactReduction: (enabled: boolean) => void;
}

export function applyCbctStudioResetAll(state: CbctResetAllStateSlice): void {
	if (state.volume) state.setCrosshairMm({ x: 0, y: 0, z: 0 });
	state.setObliqueAngles(DEFAULT_OBLIQUE_ROTATION);
	state.setTransforms(getDefaultViewportTransforms());
	state.setRulers([]);
	state.setAngles([]);
	state.setAreaMeasurements?.([]);
	state.setActiveArea?.(null);
	state.setArrowAnnotations?.([]);
	state.setActiveArrow?.(null);
	state.setPendingArrowDraft?.(null);
	state.setProbeMarkers([]);
	state.setActiveTool("crosshair");
	state.setSelectedMeasurement(null);
	state.setWindowWidth(4400);
	state.setWindowLevel(1300);
	state.setWindowScope("all");
	state.setViewportWindowOverrides(null);
	state.setSlabMode("single");
	state.setSlabThicknessMm(1.0);
	const resetPanoThicknessMm = 6.5;
	state.setPanoThicknessMm(resetPanoThicknessMm);
	state.setPanoTroughPreset(resolvePanoTroughPresetFromThickness(resetPanoThicknessMm));
	state.setPanoProjectionMode("film_opg");
	state.setPanoTiltMode?.("teeth");
	state.setPanoSharpnessAmount?.(OPG_R4_SHARPEN_AMOUNT);
	state.setPanoHeightMm?.(undefined);
	state.setPanoLayerOffsetMm?.(0);
	state.setActivePreset("standard");
	state.setGamma(Math.max(0.4, Math.min(2.4, state.doctorDefaults.gamma ?? 1.05)));
	state.setDenoiseAmount(0);
	state.setMetalArtifactReduction(false);
}

export function parseGlColorMapMode(mode: string): CbctGlColorMapMode {
	switch (mode) {
		case "bone_density":
		case "endo":
		case "inverted":
			return mode;
		default:
			return "grayscale";
	}
}

export function resolveCbctEndoToothFdi(params: {
	readonly nearestToothFdi?: string | number | null | undefined;
	readonly targetToothFdi?: string | number | null | undefined;
	readonly firstAnchorToothFdi?: string | number | null | undefined;
}): number | null {
	for (const candidate of [
		params.nearestToothFdi,
		params.targetToothFdi,
		params.firstAnchorToothFdi,
	]) {
		if (candidate === null || candidate === undefined || String(candidate).trim() === "") {
			continue;
		}
		const parsed = parseStrictFiniteNumber(candidate);
		if (parsed !== null && isValidFdiToothNumber(parsed)) {
			return parsed;
		}
	}
	return null;
}

export interface AdaptivePresetWindowResult {
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly label: string;
	readonly slabThicknessMm: number;
	readonly slabMode: CbctSlabMode;
	readonly panoThicknessMm: number;
}

export function resolveAdaptivePresetWindow(
	presetId: string,
	volume: CbctVoxelVolume | null | undefined,
): AdaptivePresetWindowResult | null {
	if (!volume?.data || volume.isDisposed || volume.data.length === 0) return null;
	const levels = computeAdaptiveTissueLevels(volume.data, {
		dimensions: volume.dimensions,
		maxSamples: 65_536,
	});
	const adaptive = computeOraxisDensityPresets(levels).find((p) => p.id === presetId);
	if (!adaptive || !adaptive.isAdaptive) return null;
	return {
		windowWidth: adaptive.windowWidth,
		windowLevel: adaptive.windowLevel,
		label: adaptive.label,
		slabThicknessMm: adaptive.slabThicknessMm,
		slabMode: adaptive.slabMode,
		panoThicknessMm: adaptive.panoThicknessMm,
	};
}

export interface PresetApplicationPlan {
	readonly kind: "adaptive" | "clinical" | "hounsfield" | "none";
	readonly windowWidth?: number | undefined;
	readonly windowLevel?: number | undefined;
	readonly slabThicknessMm?: number | undefined;
	readonly slabMode?: CbctSlabMode | undefined;
	readonly panoThicknessMm?: number | undefined;
	readonly panoProjectionMode?: string | undefined;
	readonly sharpenAmount?: number | undefined;
	readonly toastLabel?: string | undefined;
}

export function resolvePresetApplicationPlan(
	presetId: string,
	volume: CbctVoxelVolume | null | undefined,
): PresetApplicationPlan {
	const adaptive = resolveAdaptivePresetWindow(presetId, volume);
	const clinical = CLINICAL_RADIOLOGY_PRESETS.find((pr) => pr.id === presetId);
	if (adaptive) {
		return {
			kind: "adaptive",
			windowWidth: adaptive.windowWidth,
			windowLevel: adaptive.windowLevel,
			slabThicknessMm: adaptive.slabThicknessMm,
			slabMode: adaptive.slabMode,
			panoThicknessMm: adaptive.panoThicknessMm,
			...(clinical ? { panoProjectionMode: clinical.panoProjectionMode } : {}),
			...(presetId === "endo" ? { sharpenAmount: 0.75 } : {}),
			toastLabel: adaptive.label,
		};
	}
	if (clinical) {
		return {
			kind: "clinical",
			windowWidth: clinical.windowWidth,
			windowLevel: clinical.windowLevel,
			slabThicknessMm: clinical.slabThicknessMm,
			slabMode: clinical.slabMode,
			panoThicknessMm: clinical.panoThicknessMm,
			panoProjectionMode: clinical.panoProjectionMode,
			...(presetId === "endo" ? { sharpenAmount: 0.75 } : {}),
			toastLabel: clinical.label,
		};
	}
	const preset = CBCT_HOUNSFIELD_PRESETS.find((pr) => pr.id === presetId);
	if (preset) {
		return {
			kind: "hounsfield",
			windowWidth: preset.windowWidth,
			windowLevel: preset.windowLevel,
		};
	}
	return { kind: "none" };
}

export function buildCbctShotScopeKey(params: {
	readonly patientId?: string | undefined;
	readonly studySeriesUidForPersistence?: string | null | undefined;
	readonly studyIdForPersistence?: string | null | undefined;
	readonly studyId?: string | null | undefined;
}): string {
	return `${params.patientId ?? ""}|${params.studySeriesUidForPersistence ?? params.studyIdForPersistence ?? params.studyId ?? "default"}`;
}

export function resolveReportShotViewport(
	studioMode: StudioMode,
	activeViewport: CbctViewportType,
): ReportShotViewport {
	if (studioMode === "volume3d") return "volume3d";
	if (
		activeViewport === "axial" ||
		activeViewport === "coronal" ||
		activeViewport === "sagittal" ||
		activeViewport === "panoramic" ||
		activeViewport === "cross_section"
	) {
		return activeViewport;
	}
	return "cross_section";
}

export function buildInitialImageIdsKey(
	imageIds: readonly string[] | undefined,
): string | null {
	if (!imageIds || imageIds.length === 0) return null;
	return imageIds.join("\u0000");
}

function snapVoxelToPeakDentinCentroid(
	vol: CbctVoxelVolume,
	vx: number,
	vy: number,
	vz: number,
	spX: number,
): { readonly vx: number; readonly vy: number; readonly snapped: boolean } {
	const data = vol.data;
	const { width: axW, height: axH, depth: axD } = vol.dimensions;
	if (!data || vol.isDisposed || axW <= 0 || axH <= 0 || axD <= 0) {
		return { vx, vy, snapped: false };
	}
	const izCenter = Math.max(0, Math.min(axD - 1, Math.round(vz)));
	const ix0 = Math.max(0, Math.min(axW - 1, Math.round(vx)));
	const iy0 = Math.max(0, Math.min(axH - 1, Math.round(vy)));
	const radPx = Math.max(4, Math.round(5.0 / Math.max(0.1, spX)));
	let sumW = 0;
	let sumWx = 0;
	let sumWy = 0;
	for (let dz = -2; dz <= 2; dz++) {
		const iz = Math.max(0, Math.min(axD - 1, izCenter + dz));
		const zBase = iz * axW * axH;
		for (let dy = -radPx; dy <= radPx; dy++) {
			const iy = iy0 + dy;
			if (iy < 0 || iy >= axH) continue;
			for (let dx = -radPx; dx <= radPx; dx++) {
				const ix = ix0 + dx;
				if (ix < 0 || ix >= axW) continue;
				const hu = data[zBase + iy * axW + ix] ?? -1000;
				if (hu >= 900) {
					const w = Math.min(3200, hu) - 800;
					sumW += w;
					sumWx += w * ix;
					sumWy += w * iy;
				}
			}
		}
	}
	if (sumW <= 0) return { vx, vy, snapped: false };
	return { vx: sumWx / sumW, vy: sumWy / sumW, snapped: true };
}

export interface EndoRoiFocusTarget {
	readonly initialCrosshair: Point3D | null;
	readonly snappedCrosshair: Point3D | null;
	readonly transforms: {
		readonly axial: ViewportTransform;
		readonly coronal: ViewportTransform;
		readonly sagittal: ViewportTransform;
	} | null;
}

export function computeEndoRoiFocusTarget(params: {
	readonly volume: CbctVoxelVolume | null;
	readonly toothFdi?: number | string | undefined;
	readonly nearestToothFdi?: string | undefined;
	readonly archCurve: DentalArchCurve;
	readonly crosshairMm: Point3D;
}): EndoRoiFocusTarget {
	const { volume, toothFdi, nearestToothFdi, archCurve, crosshairMm } = params;
	const midAnchorFdi = archCurve.anchors[Math.floor(archCurve.anchors.length / 2)]?.toothFdi;
	const fdiStr = toothFdi !== undefined ? String(toothFdi) : (nearestToothFdi ?? midAnchorFdi);
	const anchor = fdiStr ? archCurve.anchors.find((a) => a.toothFdi === fdiStr) : archCurve.anchors[0];
	const targetZ = anchor?.zMm ?? archCurve.centerZMm ?? crosshairMm.z;
	const nextCrosshair = anchor
		? { x: anchor.positionMm.x, y: anchor.positionMm.y, z: targetZ }
		: crosshairMm;
	const initialCrosshair = anchor ? nextCrosshair : null;

	if (!volume || volume.isDisposed) {
		return { initialCrosshair, snappedCrosshair: null, transforms: null };
	}

	const spX = volume.spacingMm.x || 0.25;
	const spY = volume.spacingMm.y || 0.25;
	const spZ = volume.spacingMm.z || 0.25;
	const rawVx = (nextCrosshair.x - volume.originMm.x) / spX;
	const rawVy = (nextCrosshair.y - volume.originMm.y) / spY;
	const vz = (nextCrosshair.z - volume.originMm.z) / spZ;

	const centroid = snapVoxelToPeakDentinCentroid(volume, rawVx, rawVy, vz, spX);
	const snappedCrosshair = centroid.snapped
		? {
				x: Number((volume.originMm.x + centroid.vx * spX).toFixed(2)),
				y: Number((volume.originMm.y + centroid.vy * spY).toFixed(2)),
				z: nextCrosshair.z,
			}
		: null;

	const axW = volume.dimensions.width;
	const axH = volume.dimensions.height;
	const corW = volume.dimensions.width;
	const corH = Math.max(1, Math.round((volume.dimensions.depth * spZ) / spX));
	const sagW = volume.dimensions.height;
	const sagH = Math.max(1, Math.round((volume.dimensions.depth * spZ) / spY));

	const corSy = Math.max(0, Math.min(corH - 1, corH - 1 - (vz * spZ) / spX));
	const sagSy = Math.max(0, Math.min(sagH - 1, sagH - 1 - (vz * spZ) / spY));
	const roiZoom = 3.2;
	const clampPan = (rawPan: number, dim: number) =>
		Math.max(dim * (1 - roiZoom), Math.min(0, rawPan));

	return {
		initialCrosshair,
		snappedCrosshair,
		transforms: {
			axial: {
				zoom: roiZoom,
				panX: clampPan(axW * 0.5 - centroid.vx * roiZoom, axW),
				panY: clampPan(axH * 0.5 - centroid.vy * roiZoom, axH),
			},
			coronal: {
				zoom: roiZoom,
				panX: clampPan(corW * 0.5 - centroid.vx * roiZoom, corW),
				panY: clampPan(corH * 0.5 - corSy * roiZoom, corH),
			},
			sagittal: {
				zoom: roiZoom,
				panX: clampPan(sagW * 0.5 - centroid.vy * roiZoom, sagW),
				panY: clampPan(sagH * 0.5 - sagSy * roiZoom, sagH),
			},
		},
	};
}

export interface ActiveViewportHudInfo {
	readonly presetLabel: string;
	readonly hudWin: { readonly ww: number; readonly wl: number };
	readonly hasViewportOverride: boolean;
}

export function resolveActiveViewportHudInfo(params: {
	readonly viewport: CbctViewportType;
	readonly activeViewport: CbctViewportType;
	readonly activePreset: string;
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly viewportWindowOverrides: CbctViewportWindowOverrides | null;
}): ActiveViewportHudInfo | null {
	if (params.viewport !== params.activeViewport) return null;
	const presetLabel =
		CLINICAL_RADIOLOGY_PRESETS.find((p) => p.id === params.activePreset)?.shortLabel ??
		params.activePreset;
	const isOrthogonal =
		params.viewport === "axial" ||
		params.viewport === "coronal" ||
		params.viewport === "sagittal";
	const hudWin = isOrthogonal
		? resolveViewportWindow(
				params.viewport,
				params.windowWidth,
				params.windowLevel,
				params.viewportWindowOverrides,
			)
		: { ww: params.windowWidth, wl: params.windowLevel };
	const hasViewportOverride = Boolean(
		isOrthogonal && params.viewportWindowOverrides?.[params.viewport],
	);
	return { presetLabel, hudWin, hasViewportOverride };
}
