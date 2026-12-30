/**
 * cbctStudioModalHelpers.ts — чистые вспомогательные функции и контракты
 * для фасада CbctMprImplantStudioModal (Layer 1, 0 зависимостей от React DOM).
 */

import type React from "react";
import type { PlannedImplant3D } from "@dental/shared/radiology";
import type { CbctVoxelVolume, CbctViewportType } from "../../cbctMprMath";
import type { StudioMode } from "../../mpr/cbctStudioTypes";
import type {
	CbctMeasurementKind,
	CbctMeasurementPlane,
} from "../../mpr/measurements/cbctMeasurementRegistryAdapter";
import type { CbctMprImplantStudioModalProps } from "../../mpr/cbctStudioTypes";
import type { useCbctStudioModalState } from "../useCbctStudioModalState";

export type CbctStudioModalState = ReturnType<typeof useCbctStudioModalState>;

export interface CbctMeasurementItemRef {
	readonly id: string;
	readonly isVisible?: boolean | undefined;
	readonly fdiTooth?: string | null | undefined;
}

export function toggleMeasurementItemVisibility<T extends CbctMeasurementItemRef>(
	items: readonly T[],
	sourceId: string,
): T[] {
	return items.map((item) => (item.id === sourceId ? { ...item, isVisible: item.isVisible === false } : item));
}

export function updateMeasurementItemToothFdi<T extends CbctMeasurementItemRef>(
	items: readonly T[],
	sourceId: string,
	fdiTooth: string | null,
): T[] {
	return items.map((item) => (item.id === sourceId ? { ...item, fdiTooth } : item));
}

export function removeMeasurementItemById<T extends CbctMeasurementItemRef>(
	items: readonly T[],
	sourceId: string,
): T[] {
	return items.filter((item) => item.id !== sourceId);
}
export type CbctStudioStudyProp = CbctMprImplantStudioModalProps["study"];
export type CbctDockColorMap = "grayscale" | "bone_density" | "endo" | "inverted";

export interface CbctMobileBottomBarSummary {
	readonly primaryLabel: string;
	readonly secondaryLabel: string;
}

export interface CbctCephLaunchPayload {
	readonly imageUrl: string;
	readonly scaleMmPerPixel: number;
	readonly view: "right" | "left" | "ap";
}

export interface CbctConsultationStudyRef {
	readonly id: string;
	readonly modality: string;
	readonly studyDate: string;
	readonly title?: string | undefined;
}

export interface CbctStudyMetadata {
	readonly doctorId: string | undefined;
	readonly doctorName: string | undefined;
	readonly studyIdForPersistence: string | null;
	readonly studySeriesUidForPersistence: string | null;
	readonly studyDateIso: string | null;
}

export function extractCbctStudyMetadata(study: CbctStudioStudyProp): CbctStudyMetadata {
	const doctorId =
		study && typeof study === "object" && "doctorId" in study && typeof study.doctorId === "string"
			? study.doctorId
			: undefined;
	const doctorName =
		study && typeof study === "object" && "doctorName" in study && typeof study.doctorName === "string"
			? study.doctorName
			: undefined;
	const studyIdForPersistence =
		study && typeof study === "object" && "id" in study && typeof study.id === "string"
			? study.id
			: null;
	const studySeriesUidForPersistence =
		study &&
		typeof study === "object" &&
		"metadata" in study &&
		study.metadata &&
		typeof study.metadata === "object" &&
		"dicomSeriesUid" in study.metadata &&
		typeof study.metadata.dicomSeriesUid === "string"
			? study.metadata.dicomSeriesUid
			: study && typeof study === "object" && "seriesInstanceUid" in study && typeof study.seriesInstanceUid === "string"
				? study.seriesInstanceUid
				: null;
	const studyDateIso =
		study && "studyDate" in study && typeof study.studyDate === "string"
			? study.studyDate
			: study && "createdAt" in study && typeof study.createdAt === "string"
				? study.createdAt
				: null;

	return {
		doctorId,
		doctorName,
		studyIdForPersistence,
		studySeriesUidForPersistence,
		studyDateIso,
	};
}

export function buildConsultationStudyRef(study: CbctStudioStudyProp): CbctConsultationStudyRef | undefined {
	if (!study || typeof study !== "object" || !("id" in study) || typeof study.id !== "string") {
		return undefined;
	}
	return {
		id: study.id,
		modality: "modality" in study && typeof study.modality === "string" ? study.modality : "cbct_3d",
		studyDate: "studyDate" in study && typeof study.studyDate === "string" ? study.studyDate : new Date().toISOString(),
		...("title" in study && typeof study.title === "string" ? { title: study.title } : {}),
	};
}

export function resolveDockColorMap(colorMap: string): CbctDockColorMap {
	if (colorMap === "bone_density" || colorMap === "endo" || colorMap === "inverted") {
		return colorMap;
	}
	return "grayscale";
}

export function resolveCurrentMeasurementPlane(activeViewport: CbctViewportType): CbctMeasurementPlane | null {
	return activeViewport === "axial" ||
		activeViewport === "coronal" ||
		activeViewport === "sagittal" ||
		activeViewport === "panoramic" ||
		activeViewport === "cross_section"
		? activeViewport
		: null;
}

export function resolveActiveOrthogonalPlane(
	activeViewport: CbctViewportType,
): "axial" | "coronal" | "sagittal" | null {
	return activeViewport === "axial" || activeViewport === "coronal" || activeViewport === "sagittal"
		? activeViewport
		: null;
}

export function resolveActiveViewportLabel(
	activeOrthogonalPlane: "axial" | "coronal" | "sagittal" | null,
): string | undefined {
	if (activeOrthogonalPlane === "axial") return "Аксиальный";
	if (activeOrthogonalPlane === "coronal") return "Корональный";
	if (activeOrthogonalPlane === "sagittal") return "Сагиттальный";
	return undefined;
}

export function buildImplantAxisProControls(state: CbctStudioModalState) {
	return {
		mesioDistalDeg: state.implantMesioDistalDeg,
		onChangeMesioDistalDeg: state.setImplantMesioDistalDeg,
		abutmentAngleDeg: state.abutmentAngleDeg,
		onChangeAbutmentAngleDeg: state.setAbutmentAngleDeg,
		showVirtualCrown: state.showVirtualCrown,
		onToggleVirtualCrown: () => state.setShowVirtualCrown((v) => !v),
		implantViewFocusMode: state.implantViewFocusMode,
		onToggleImplantCentricLock: state.toggleImplantCentricLock,
		radialSpinDeg: state.radialSpinDeg,
		onChangeRadialSpinDeg: state.updateRadialSpinDeg,
		plannedImplants: state.plannedImplants,
		activeImplantId: state.activeImplantId,
		onAddPlannedImplant: () => { state.addPlannedImplantAtSite(); },
		onRemovePlannedImplant: (id: string) => { state.removePlannedImplant(id); },
		onReplacePlannedImplants: (next: PlannedImplant3D[]) => { state.replacePlannedImplants(next); },
		onSelectPlannedImplant: state.selectPlannedImplant,
		onAlignImplantsParallel: () => { state.alignPlannedImplantsParallel(); },
		canUndo: state.canUndoImplant,
		canRedo: state.canRedoImplant,
		onUndo: () => { state.undoImplantAction(); },
		onRedo: () => { state.redoImplantAction(); },
		...(state.safetyHaloResult ? { safetyHalo: state.safetyHaloResult } : {}),
		positionCriticReport: state.positionCriticReport,
		onRunPositionCritic: () => { state.runImplantPositionCritic(); },
		onApplyGhostCorrection: () => { state.applyGhostPositionCorrection(); },
	};
}

export function applyMeasurementVisibilityToggle(
	state: CbctStudioModalState,
	kind: CbctMeasurementKind,
	sourceId: string,
): void {
	if (kind === "ruler") {
		state.setRulers((prev) => toggleMeasurementItemVisibility(prev, sourceId));
	} else if (kind === "angle") {
		state.setAngles((prev) => toggleMeasurementItemVisibility(prev, sourceId));
	} else if (kind === "area_polygon") {
		state.setAreaMeasurements((prev) => toggleMeasurementItemVisibility(prev, sourceId));
	} else if (kind === "arrow_note") {
		state.setArrowAnnotations((prev) => toggleMeasurementItemVisibility(prev, sourceId));
	} else if (kind === "probe_hu") {
		state.setProbeMarkers((prev) => toggleMeasurementItemVisibility(prev, sourceId));
	} else if (kind === "roi_circle") {
		state.setRoiCircles((prev) => toggleMeasurementItemVisibility(prev, sourceId));
	} else if (kind === "polyline") {
		state.setPolylines((prev) => toggleMeasurementItemVisibility(prev, sourceId));
	}
}

export function applyMeasurementToothFdiChange(
	state: CbctStudioModalState,
	kind: CbctMeasurementKind,
	sourceId: string,
	fdiTooth: string | null,
): void {
	if (kind === "ruler") {
		state.setRulers((prev) => updateMeasurementItemToothFdi(prev, sourceId, fdiTooth));
	} else if (kind === "angle") {
		state.setAngles((prev) => updateMeasurementItemToothFdi(prev, sourceId, fdiTooth));
	} else if (kind === "area_polygon") {
		state.setAreaMeasurements((prev) => updateMeasurementItemToothFdi(prev, sourceId, fdiTooth));
	} else if (kind === "arrow_note") {
		state.setArrowAnnotations((prev) => updateMeasurementItemToothFdi(prev, sourceId, fdiTooth));
	} else if (kind === "probe_hu") {
		state.setProbeMarkers((prev) => updateMeasurementItemToothFdi(prev, sourceId, fdiTooth));
	} else if (kind === "roi_circle") {
		state.setRoiCircles((prev) => updateMeasurementItemToothFdi(prev, sourceId, fdiTooth));
	} else if (kind === "polyline") {
		state.setPolylines((prev) => updateMeasurementItemToothFdi(prev, sourceId, fdiTooth));
	}
}

export function applyMeasurementDeletion(
	state: CbctStudioModalState,
	kind: CbctMeasurementKind,
	sourceId: string,
): void {
	if (kind === "ruler") {
		state.setRulers((prev) => removeMeasurementItemById(prev, sourceId));
	} else if (kind === "angle") {
		state.setAngles((prev) => removeMeasurementItemById(prev, sourceId));
	} else if (kind === "area_polygon") {
		state.setAreaMeasurements((prev) => removeMeasurementItemById(prev, sourceId));
	} else if (kind === "arrow_note") {
		state.setArrowAnnotations((prev) => removeMeasurementItemById(prev, sourceId));
	} else if (kind === "probe_hu") {
		state.setProbeMarkers((prev) => removeMeasurementItemById(prev, sourceId));
	} else if (kind === "roi_circle") {
		state.setRoiCircles((prev) => removeMeasurementItemById(prev, sourceId));
	} else if (kind === "polyline") {
		state.setPolylines((prev) => removeMeasurementItemById(prev, sourceId));
	} else if (kind === "lesion_volume") {
		state.setLesionResult(null);
	}
	if (state.selectedMeasurement?.id === sourceId) {
		state.setSelectedMeasurement(null);
	}
}

export function shouldRenderCbctMobileBottomBar(
	volume: CbctVoxelVolume | null | undefined,
	loadedSliceCount: number,
): boolean {
	return Boolean(volume && !volume.isDisposed && volume.data && loadedSliceCount > 0);
}

export function formatCbctMobileBottomBarSummary(params: {
	readonly studioMode: StudioMode;
	readonly activeToothFdi?: string | null | undefined;
	readonly plannedImplantCount: number;
	readonly selectedDiameterMm: number;
	readonly selectedLengthMm: number;
	readonly displayBoneClass: string;
	readonly displayTorque: string;
	readonly volumeDimensions?: { readonly width: number; readonly height: number; readonly depth: number } | null | undefined;
	readonly volumeSpacingMm?: { readonly x: number; readonly y: number; readonly z: number } | null | undefined;
	readonly physicalSizeMm?: { readonly x: number; readonly y: number; readonly z: number } | null | undefined;
	readonly crosshairZMm?: number | null | undefined;
	readonly cursorHu?: number | null | undefined;
}): CbctMobileBottomBarSummary {
	const toothFdi = params.activeToothFdi?.trim() ?? "";
	const dims = params.volumeDimensions;
	const spacing = params.volumeSpacingMm;
	const phys = params.physicalSizeMm;
	const dimsLabel =
		dims && spacing
			? `${Math.round(dims.width)}×${Math.round(dims.height)}×${Math.round(dims.depth)} · ${spacing.z.toFixed(2).replace(".", ",")} мм`
			: null;
	const physLabel = phys
		? `${Math.round(phys.x)}×${Math.round(phys.y)}×${Math.round(phys.z)} мм`
		: null;

	if (params.studioMode === "diagnostic") {
		const zMm = params.crosshairZMm;
		const zLabel =
			typeof zMm === "number" && Number.isFinite(zMm)
				? `MPR 3D · z ${(Math.abs(zMm) < 0.05 ? 0 : zMm).toFixed(1).replace(".", ",")} мм`
				: "Обзор КЛКТ";
		const huLabel =
			typeof params.cursorHu === "number" && Number.isFinite(params.cursorHu)
				? `Плотность ${Math.round(params.cursorHu)} HU`
				: (dimsLabel ?? "Аксиальный, корональный, сагиттальный");
		return {
			primaryLabel: zLabel,
			secondaryLabel: huLabel,
		};
	}

	if (params.studioMode === "panoramic") {
		return {
			primaryLabel: "Панорама",
			secondaryLabel: physLabel ?? dimsLabel ?? "Кривая зубной дуги",
		};
	}

	if (params.studioMode === "volume3d") {
		return {
			primaryLabel: "3D-объём",
			secondaryLabel: physLabel ?? dimsLabel ?? "Трёхмерная реконструкция",
		};
	}

	const boneSummary =
		params.displayBoneClass && params.displayBoneClass !== "—" && params.displayBoneClass !== "unmeasured"
			? params.displayBoneClass
			: "Плотность не измерялась";
	const torqueShort = params.displayTorque.split(" (")[0]?.trim() ?? "";
	const hasTorque = Boolean(torqueShort && torqueShort !== "—" && torqueShort !== "Не измерялось");
	const metricsLine = hasTorque ? `${boneSummary} · ${torqueShort}` : boneSummary;

	if (params.studioMode === "endo") {
		return {
			primaryLabel: toothFdi ? `Зуб #${toothFdi} · Эндо` : "Зуб не выбран · Эндо",
			secondaryLabel: "Корневые каналы",
		};
	}

	if (params.plannedImplantCount >= 2) {
		return {
			primaryLabel: toothFdi
				? `Зуб #${toothFdi} · Ø${params.selectedDiameterMm.toFixed(1)}×${params.selectedLengthMm.toFixed(1)}`
				: `${params.plannedImplantCount} опоры · Имплантация`,
			secondaryLabel: `${params.plannedImplantCount} опоры · ${boneSummary}`,
		};
	}

	if (!toothFdi && params.plannedImplantCount === 0) {
		const secondaryWithContext =
			boneSummary === "Плотность не измерялась"
				? metricsLine
				: `Кость в точке: ${metricsLine}`;
		return {
			primaryLabel: "Имплантат не выбран",
			secondaryLabel: secondaryWithContext,
		};
	}

	return {
		primaryLabel: `${toothFdi ? `Зуб #${toothFdi}` : "Опора"} · Ø${params.selectedDiameterMm.toFixed(1)}×${params.selectedLengthMm.toFixed(1)}`,
		secondaryLabel: metricsLine,
	};
}
