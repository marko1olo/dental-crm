/**
 * cbctMeasurementRegistryAdapter.ts — Единый адаптер реестра 3D-замеров КЛКТ.
 * Переиспользует cbctRoiProfileMath, boneDensityMischMath, alveolarRidgeMorphometry,
 * caliperTypes и shared-схему ImagingViewerAnnotation (без дублей формул).
 */

import type { ImagingViewerAnnotation } from "@dental/shared";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import type {
	AlveolarRidgeCaliperMeasurement,
	CbctAngleMeasurement,
	CbctMeasurementRuler,
	CbctProbeMarker,
	Point3D,
} from "../../caliperModules/caliperTypes";
import {
	calculateCircularRoiStatistics,
	classifyMischDensity,
	getRoiTissueDescriptionRu,
} from "../../cbctRoiProfileMath";
import { getMischTissueDescription } from "../../boneDensityMischMath";
import type { AlveolarRidgeMeasurement } from "../../alveolarRidgeMorphometry";
import type { LesionSegmentationResult } from "../cbctLesionVolume3D";
import {
	computePolygonAreaMm2,
	computePolygonCentroidMm,
	computePolygonPerimeterMm,
	sanitizeArrowLabelText,
	type CbctAreaMeasurement,
	type CbctArrowAnnotation,
} from "./cbctAreaArrowTools";

export type CbctMeasurementPlane =
	| "axial"
	| "coronal"
	| "sagittal"
	| "panoramic"
	| "cross_section";

export type CbctMeasurementKind =
	| "ruler"
	| "polyline"
	| "angle"
	| "area_polygon"
	| "arrow_note"
	| "roi_circle"
	| "probe_hu"
	| "lesion_volume"
	| "ridge_morphometry";

export type CbctMeasurementFilterMode = "all" | "current_plane" | "by_tooth";

export interface CbctPolylineMeasurement {
	readonly id: string;
	readonly plane: CbctMeasurementPlane;
	readonly pointsMm: readonly Point3D[];
	readonly lengthMm: number;
	readonly fdiTooth?: string | null | undefined;
	readonly label?: string | undefined;
	readonly isVisible?: boolean | undefined;
}

export interface CbctRoiCircleMeasurement {
	readonly id: string;
	readonly plane: "axial" | "coronal" | "sagittal";
	readonly centerMm: Point3D;
	readonly radiusMm: number;
	readonly fdiTooth?: string | null | undefined;
	readonly label?: string | undefined;
	readonly isVisible?: boolean | undefined;
}

export interface CbctRegistryEntry {
	readonly id: string;
	readonly sourceId: string;
	readonly kind: CbctMeasurementKind;
	readonly kindLabelRu: string;
	readonly label: string;
	readonly toothFdi: string | null;
	readonly plane: CbctMeasurementPlane | null;
	readonly anchorMm: Point3D | null;
	readonly isVisible: boolean;
	readonly primaryValueLabel: string;
	readonly secondaryMetaLabel: string;
	readonly locationLabelRu: string;
	readonly removable: boolean;
	readonly supportsVisibilityToggle: boolean;
	readonly supportsToothBinding: boolean;
}

export interface BuildCbctMeasurementRegistryInput {
	readonly rulers?: readonly CbctMeasurementRuler[] | undefined;
	readonly polylines?: readonly CbctPolylineMeasurement[] | undefined;
	readonly angles?: readonly CbctAngleMeasurement[] | undefined;
	readonly areaMeasurements?: readonly CbctAreaMeasurement[] | undefined;
	readonly arrowAnnotations?: readonly CbctArrowAnnotation[] | undefined;
	readonly roiCircles?: readonly CbctRoiCircleMeasurement[] | undefined;
	readonly probeMarkers?: readonly CbctProbeMarker[] | undefined;
	readonly lesionResult?: LesionSegmentationResult | null | undefined;
	readonly ridgeMeasurement?: AlveolarRidgeMeasurement | null | undefined;
	readonly activeCaliper?: AlveolarRidgeCaliperMeasurement | null | undefined;
	readonly volume?: CbctVoxelVolume | null | undefined;
	readonly lesionVisible?: boolean | undefined;
	readonly ridgeVisible?: boolean | undefined;
}

function formatRuFixed(value: number, digits: number): string {
	const safe = Object.is(value, -0) || !Number.isFinite(value) ? 0 : value;
	return safe.toFixed(digits).replace(".", ",");
}

function formatSignedMm(value: number): string {
	const rounded = Object.is(value, -0) || !Number.isFinite(value) ? 0 : value;
	const sign = rounded > 0 ? "+" : "";
	return `${sign}${formatRuFixed(rounded, 1)} мм`;
}

export function formatCbctPlaneRu(plane: CbctMeasurementPlane | null): string {
	switch (plane) {
		case "axial":
			return "Аксиальный";
		case "coronal":
			return "Корональный";
		case "sagittal":
			return "Сагиттальный";
		case "panoramic":
			return "Панорама";
		case "cross_section":
			return "Поперечный срез";
		default:
			return "3D-объём";
	}
}

export function formatCbctLocationRu(
	plane: CbctMeasurementPlane | null,
	anchorMm: Point3D | null,
): string {
	const planeRu = formatCbctPlaneRu(plane);
	if (!anchorMm) return planeRu;
	if (plane === "axial") return `${planeRu} · ${formatSignedMm(anchorMm.z)}`;
	if (plane === "coronal") return `${planeRu} · ${formatSignedMm(anchorMm.y)}`;
	if (plane === "sagittal") return `${planeRu} · ${formatSignedMm(anchorMm.x)}`;
	return planeRu;
}

function midpoint3D(a: Point3D, b: Point3D): Point3D {
	return {
		x: Number(((a.x + b.x) * 0.5).toFixed(2)),
		y: Number(((a.y + b.y) * 0.5).toFixed(2)),
		z: Number(((a.z + b.z) * 0.5).toFixed(2)),
	};
}

function normalizeToothFdi(raw: string | number | null | undefined): string | null {
	if (raw === null || raw === undefined) return null;
	const trimmed = String(raw).trim();
	return trimmed.length > 0 ? trimmed : null;
}

function mapViewerPlaneToCbctPlane(
	raw: string | null | undefined,
): CbctMeasurementPlane {
	switch (raw) {
		case "coronal":
			return "coronal";
		case "sagittal":
			return "sagittal";
		case "panoramic":
		case "panoramic_reconstruction":
			return "panoramic";
		case "oblique":
			return "cross_section";
		default:
			return "axial";
	}
}

function mapCbctPlaneToViewerPlane(
	plane: CbctMeasurementPlane,
): "axial" | "coronal" | "sagittal" | "panoramic" | "oblique" {
	return plane === "cross_section" ? "oblique" : plane;
}

export function buildCbctMeasurementRegistry(
	input: BuildCbctMeasurementRegistryInput,
): CbctRegistryEntry[] {
	const entries: CbctRegistryEntry[] = [];

	for (const ruler of input.rulers ?? []) {
		const anchor = midpoint3D(ruler.startMm, ruler.endMm);
		const toothFdi = normalizeToothFdi(ruler.fdiTooth);
		entries.push({
			id: `ruler:${ruler.id}`,
			sourceId: ruler.id,
			kind: "ruler",
			kindLabelRu: "Линейка",
			label: ruler.label?.trim() || (toothFdi ? `Отрезок · зуб #${toothFdi}` : "Отрезок"),
			toothFdi,
			plane: ruler.plane,
			anchorMm: anchor,
			isVisible: ruler.isVisible !== false,
			primaryValueLabel: `${formatRuFixed(ruler.distanceMm, 1)} мм`,
			secondaryMetaLabel: toothFdi ? `Зуб #${toothFdi}` : "Линейный замер",
			locationLabelRu: formatCbctLocationRu(ruler.plane, anchor),
			removable: true,
			supportsVisibilityToggle: true,
			supportsToothBinding: true,
		});
	}

	for (const poly of input.polylines ?? []) {
		const anchor = poly.pointsMm[0] ?? null;
		const toothFdi = normalizeToothFdi(poly.fdiTooth);
		const segments = Math.max(0, poly.pointsMm.length - 1);
		entries.push({
			id: `polyline:${poly.id}`,
			sourceId: poly.id,
			kind: "polyline",
			kindLabelRu: "Ломаная",
			label: poly.label?.trim() || (toothFdi ? `Контур · зуб #${toothFdi}` : "Ломаная линия"),
			toothFdi,
			plane: poly.plane,
			anchorMm: anchor,
			isVisible: poly.isVisible !== false,
			primaryValueLabel: `${formatRuFixed(poly.lengthMm, 1)} мм`,
			secondaryMetaLabel: `${segments} ${segments === 1 ? "сегмент" : "сегм."}`,
			locationLabelRu: formatCbctLocationRu(poly.plane, anchor),
			removable: true,
			supportsVisibilityToggle: true,
			supportsToothBinding: true,
		});
	}

	for (const angle of input.angles ?? []) {
		const toothFdi = normalizeToothFdi(angle.fdiTooth);
		entries.push({
			id: `angle:${angle.id}`,
			sourceId: angle.id,
			kind: "angle",
			kindLabelRu: "Угол",
			label: angle.label?.trim() || (toothFdi ? `Угол · зуб #${toothFdi}` : "Угол наклона"),
			toothFdi,
			plane: angle.plane,
			anchorMm: angle.vertexMm,
			isVisible: angle.isVisible !== false,
			primaryValueLabel: `${formatRuFixed(angle.angleDeg, 1)}°`,
			secondaryMetaLabel: toothFdi ? `Зуб #${toothFdi}` : "Угловой замер",
			locationLabelRu: formatCbctLocationRu(angle.plane, angle.vertexMm),
			removable: true,
			supportsVisibilityToggle: true,
			supportsToothBinding: true,
		});
	}

	for (const area of input.areaMeasurements ?? []) {
		const toothFdi = normalizeToothFdi(area.fdiTooth);
		const centroid = computePolygonCentroidMm(area.pointsMm);
		entries.push({
			id: `area_polygon:${area.id}`,
			sourceId: area.id,
			kind: "area_polygon",
			kindLabelRu: "Площадь",
			label: area.label?.trim() || (toothFdi ? `Площадь · зуб #${toothFdi}` : "Площадь контура"),
			toothFdi,
			plane: area.plane,
			anchorMm: centroid,
			isVisible: area.isVisible !== false,
			primaryValueLabel: `${formatRuFixed(area.areaMm2, 1)} мм²`,
			secondaryMetaLabel: `Периметр ${formatRuFixed(area.perimeterMm, 1)} мм`,
			locationLabelRu: formatCbctLocationRu(area.plane, centroid),
			removable: true,
			supportsVisibilityToggle: true,
			supportsToothBinding: true,
		});
	}

	for (const arrow of input.arrowAnnotations ?? []) {
		const toothFdi = normalizeToothFdi(arrow.fdiTooth);
		const safeText = sanitizeArrowLabelText(arrow.text);
		const arrowLenMm = Math.hypot(
			arrow.tailMm.x - arrow.tipMm.x,
			arrow.tailMm.y - arrow.tipMm.y,
			arrow.tailMm.z - arrow.tipMm.z,
		);
		entries.push({
			id: `arrow_note:${arrow.id}`,
			sourceId: arrow.id,
			kind: "arrow_note",
			kindLabelRu: "Стрелка с подписью",
			label: safeText || "Выноска",
			toothFdi,
			plane: arrow.plane,
			anchorMm: arrow.tipMm,
			isVisible: arrow.isVisible !== false,
			primaryValueLabel: `${formatRuFixed(arrowLenMm, 1)} мм`,
			secondaryMetaLabel: toothFdi ? `Зуб #${toothFdi}` : "Стрелка с подписью",
			locationLabelRu: formatCbctLocationRu(arrow.plane, arrow.tipMm),
			removable: true,
			supportsVisibilityToggle: true,
			supportsToothBinding: true,
		});
	}

	for (const roi of input.roiCircles ?? []) {
		const toothFdi = normalizeToothFdi(roi.fdiTooth);
		const canSample = Boolean(input.volume && input.volume.data && !input.volume.isDisposed && roi.radiusMm > 0);
		const stats = canSample && input.volume
			? calculateCircularRoiStatistics(input.volume, roi.centerMm, roi.radiusMm, roi.plane)
			: null;
		const hasSamples = Boolean(stats && stats.sampleCount > 0);
		entries.push({
			id: `roi_circle:${roi.id}`,
			sourceId: roi.id,
			kind: "roi_circle",
			kindLabelRu: "Область плотности",
			label: roi.label?.trim() || (toothFdi ? `Область · зуб #${toothFdi}` : "Плотность области"),
			toothFdi,
			plane: roi.plane,
			anchorMm: roi.centerMm,
			isVisible: roi.isVisible !== false,
			primaryValueLabel: hasSamples && stats ? `${stats.meanHU} HU` : `Ø ${formatRuFixed(roi.radiusMm * 2, 1)} мм`,
			secondaryMetaLabel: hasSamples && stats
				? `${stats.mischClass} · ${stats.tissueTypeRu} · ${formatRuFixed(stats.areaMm2, 1)} мм²`
				: "Область не измерена",
			locationLabelRu: formatCbctLocationRu(roi.plane, roi.centerMm),
			removable: true,
			supportsVisibilityToggle: true,
			supportsToothBinding: true,
		});
	}

	for (const probe of input.probeMarkers ?? []) {
		const toothFdi = normalizeToothFdi(probe.fdiTooth);
		const tissue = getMischTissueDescription(probe.hu);
		const misch = probe.mischClass ?? (tissue.boneClass ?? classifyMischDensity(probe.hu));
		const tissueRu = probe.tissueName || getRoiTissueDescriptionRu(probe.hu);
		entries.push({
			id: `probe_hu:${probe.id}`,
			sourceId: probe.id,
			kind: "probe_hu",
			kindLabelRu: "Плотность в точке",
			label: probe.label?.trim() || (toothFdi ? `Плотность · зуб #${toothFdi}` : "Плотность кости"),
			toothFdi,
			plane: probe.plane,
			anchorMm: probe.worldMm,
			isVisible: probe.isVisible !== false,
			primaryValueLabel: `${Math.round(probe.hu)} HU`,
			secondaryMetaLabel: `${misch} · ${tissueRu}`,
			locationLabelRu: formatCbctLocationRu(probe.plane, probe.worldMm),
			removable: true,
			supportsVisibilityToggle: true,
			supportsToothBinding: true,
		});
	}

	if (input.lesionResult && input.lesionResult.ok) {
		const lesion = input.lesionResult;
		entries.push({
			id: "lesion_volume:active",
			sourceId: "active-lesion",
			kind: "lesion_volume",
			kindLabelRu: "Объём очага",
			label: "Объём периапикального очага",
			toothFdi: null,
			plane: "axial",
			anchorMm: lesion.centroidWorldMm,
			isVisible: input.lesionVisible !== false,
			primaryValueLabel: `${formatRuFixed(lesion.volumeMm3, 1)} мм³`,
			secondaryMetaLabel: `Экв. Ø ${formatRuFixed(lesion.equivalentDiameterMm, 1)} мм · ${lesion.meanHU} HU`,
			locationLabelRu: formatCbctLocationRu("axial", lesion.centroidWorldMm),
			removable: true,
			supportsVisibilityToggle: false,
			supportsToothBinding: false,
		});
	}

	if (input.ridgeMeasurement && input.ridgeMeasurement.isMeasured) {
		const ridge = input.ridgeMeasurement;
		const hText = ridge.crestHeightH_Mm !== null ? `H ${formatRuFixed(ridge.crestHeightH_Mm, 1)}` : "H —";
		const w2Text = ridge.crestWidthW2_Mm !== null ? `W2 ${formatRuFixed(ridge.crestWidthW2_Mm, 1)}` : "W2 —";
		const w6Text = ridge.basalWidthW6_Mm !== null ? `W6 ${formatRuFixed(ridge.basalWidthW6_Mm, 1)}` : "W6 —";
		const densityMeta = ridge.mischBoneClass && ridge.meanHU !== null
			? `${ridge.mischBoneClass} · ${ridge.meanHU} HU`
			: "Морфометрия гребня";
		entries.push({
			id: `ridge_morphometry:tooth-${ridge.toothFdi}`,
			sourceId: `ridge-${ridge.toothFdi}`,
			kind: "ridge_morphometry",
			kindLabelRu: "Гребень",
			label: `Альвеолярный гребень · #${ridge.toothFdi}`,
			toothFdi: String(ridge.toothFdi),
			plane: "cross_section",
			anchorMm: null,
			isVisible: input.ridgeVisible !== false,
			primaryValueLabel: `${hText} · ${w2Text} мм`,
			secondaryMetaLabel: `${w6Text} мм · ${densityMeta}`,
			locationLabelRu: `Поперечный срез · #${ridge.toothFdi}`,
			removable: false,
			supportsVisibilityToggle: false,
			supportsToothBinding: false,
		});
	} else if (input.activeCaliper) {
		const cal = input.activeCaliper;
		const toothFdi = normalizeToothFdi(cal.fdiTooth);
		entries.push({
			id: `ridge_morphometry:${cal.id}`,
			sourceId: cal.id,
			kind: "ridge_morphometry",
			kindLabelRu: "Гребень",
			label: cal.label || (toothFdi ? `Гребень · зуб #${toothFdi}` : "Альвеолярный гребень"),
			toothFdi,
			plane: "cross_section",
			anchorMm: null,
			isVisible: input.ridgeVisible !== false,
			primaryValueLabel: `H ${formatRuFixed(cal.heightMm, 1)} · W ${formatRuFixed(cal.crestWidthMm, 1)} мм`,
			secondaryMetaLabel: toothFdi ? `Зуб #${toothFdi}` : "Штангенциркуль",
			locationLabelRu: toothFdi ? `Поперечный срез · #${toothFdi}` : "Поперечный срез",
			removable: false,
			supportsVisibilityToggle: false,
			supportsToothBinding: false,
		});
	}

	return entries;
}

export function filterCbctMeasurements(
	entries: readonly CbctRegistryEntry[],
	filter: CbctMeasurementFilterMode,
	context: {
		readonly currentPlane?: CbctMeasurementPlane | null | undefined;
		readonly activeToothFdi?: string | number | null | undefined;
	},
): CbctRegistryEntry[] {
	if (filter === "current_plane") {
		if (!context.currentPlane) return [...entries];
		return entries.filter((e) => e.plane === context.currentPlane);
	}
	if (filter === "by_tooth") {
		const targetTooth = normalizeToothFdi(context.activeToothFdi);
		if (!targetTooth) {
			return entries.filter((e) => e.toothFdi !== null);
		}
		return entries.filter((e) => e.toothFdi === targetTooth);
	}
	return [...entries];
}

export function cbctMeasurementsToViewerAnnotations(params: {
	readonly rulers?: readonly CbctMeasurementRuler[] | undefined;
	readonly angles?: readonly CbctAngleMeasurement[] | undefined;
	readonly areaMeasurements?: readonly CbctAreaMeasurement[] | undefined;
	readonly arrowAnnotations?: readonly CbctArrowAnnotation[] | undefined;
	readonly probeMarkers?: readonly CbctProbeMarker[] | undefined;
	readonly roiCircles?: readonly CbctRoiCircleMeasurement[] | undefined;
	readonly polylines?: readonly CbctPolylineMeasurement[] | undefined;
	readonly nowIso?: string | undefined;
}): ImagingViewerAnnotation[] {
	const nowIso = params.nowIso ?? new Date().toISOString();
	const out: ImagingViewerAnnotation[] = [];

	for (const r of params.rulers ?? []) {
		const plane = mapCbctPlaneToViewerPlane(r.plane);
		out.push({
			id: r.id,
			type: "distance",
			label: r.label?.trim() || "Линейка",
			toothCode: normalizeToothFdi(r.fdiTooth),
			points: [
				{ x: r.startMm.x, y: r.startMm.y, z: r.startMm.z, plane },
				{ x: r.endMm.x, y: r.endMm.y, z: r.endMm.z, plane },
			],
			measurementValue: r.distanceMm,
			unit: "mm",
			isVisible: r.isVisible !== false,
			note: null,
			createdByUserId: null,
			createdAt: nowIso,
			updatedAt: nowIso,
		});
	}

	for (const poly of params.polylines ?? []) {
		const plane = mapCbctPlaneToViewerPlane(poly.plane);
		out.push({
			id: poly.id,
			type: "landmark",
			label: poly.label?.trim() || "Ломаная",
			toothCode: normalizeToothFdi(poly.fdiTooth),
			points: poly.pointsMm.slice(0, 64).map((p) => ({ x: p.x, y: p.y, z: p.z, plane })),
			measurementValue: poly.lengthMm,
			unit: "mm",
			isVisible: poly.isVisible !== false,
			note: null,
			createdByUserId: null,
			createdAt: nowIso,
			updatedAt: nowIso,
		});
	}

	for (const a of params.angles ?? []) {
		const plane = mapCbctPlaneToViewerPlane(a.plane);
		out.push({
			id: a.id,
			type: "angle",
			label: a.label?.trim() || "Угол",
			toothCode: normalizeToothFdi(a.fdiTooth),
			points: [
				{ x: a.startMm.x, y: a.startMm.y, z: a.startMm.z, plane },
				{ x: a.vertexMm.x, y: a.vertexMm.y, z: a.vertexMm.z, plane },
				{ x: a.endMm.x, y: a.endMm.y, z: a.endMm.z, plane },
			],
			measurementValue: a.angleDeg,
			unit: "deg",
			isVisible: a.isVisible !== false,
			note: null,
			createdByUserId: null,
			createdAt: nowIso,
			updatedAt: nowIso,
		});
	}

	for (const roi of params.roiCircles ?? []) {
		const plane = mapCbctPlaneToViewerPlane(roi.plane);
		out.push({
			id: roi.id,
			type: "area_roi",
			label: roi.label?.trim() || "Область плотности",
			toothCode: normalizeToothFdi(roi.fdiTooth),
			points: [{ x: roi.centerMm.x, y: roi.centerMm.y, z: roi.centerMm.z, plane }],
			measurementValue: roi.radiusMm,
			unit: "mm",
			isVisible: roi.isVisible !== false,
			note: null,
			createdByUserId: null,
			createdAt: nowIso,
			updatedAt: nowIso,
		});
	}

	for (const area of params.areaMeasurements ?? []) {
		const plane = mapCbctPlaneToViewerPlane(area.plane);
		out.push({
			id: area.id,
			type: "area_roi",
			label: area.label?.trim() || "Площадь контура",
			toothCode: normalizeToothFdi(area.fdiTooth),
			points: area.pointsMm.slice(0, 64).map((p) => ({ x: p.x, y: p.y, z: p.z, plane })),
			measurementValue: area.areaMm2,
			unit: "mm2",
			isVisible: area.isVisible !== false,
			note: null,
			createdByUserId: null,
			createdAt: nowIso,
			updatedAt: nowIso,
		});
	}

	for (const arrow of params.arrowAnnotations ?? []) {
		const plane = mapCbctPlaneToViewerPlane(arrow.plane);
		const safeText = sanitizeArrowLabelText(arrow.text);
		if (!safeText) continue;
		out.push({
			id: arrow.id,
			type: "note",
			label: safeText,
			toothCode: normalizeToothFdi(arrow.fdiTooth),
			points: [
				{ x: arrow.tipMm.x, y: arrow.tipMm.y, z: arrow.tipMm.z, plane },
				{ x: arrow.tailMm.x, y: arrow.tailMm.y, z: arrow.tailMm.z, plane },
			],
			measurementValue: null,
			unit: null,
			isVisible: arrow.isVisible !== false,
			note: safeText,
			createdByUserId: null,
			createdAt: nowIso,
			updatedAt: nowIso,
		});
	}

	for (const pm of params.probeMarkers ?? []) {
		const plane = mapCbctPlaneToViewerPlane(pm.plane);
		out.push({
			id: pm.id,
			type: "bone_density_probe",
			label: pm.label?.trim() || "Плотность кости",
			toothCode: normalizeToothFdi(pm.fdiTooth),
			points: [{ x: pm.worldMm.x, y: pm.worldMm.y, z: pm.worldMm.z, plane }],
			measurementValue: pm.hu,
			unit: "HU",
			isVisible: pm.isVisible !== false,
			note: pm.tissueName || null,
			createdByUserId: null,
			createdAt: nowIso,
			updatedAt: nowIso,
		});
	}

	return out;
}

export function viewerAnnotationsToCbctMeasurements(
	annotations: readonly ImagingViewerAnnotation[],
): {
	rulers: CbctMeasurementRuler[];
	angles: CbctAngleMeasurement[];
	probeMarkers: CbctProbeMarker[];
	roiCircles: CbctRoiCircleMeasurement[];
	polylines: CbctPolylineMeasurement[];
	areaMeasurements: CbctAreaMeasurement[];
	arrowAnnotations: CbctArrowAnnotation[];
} {
	const rulers: CbctMeasurementRuler[] = [];
	const angles: CbctAngleMeasurement[] = [];
	const probeMarkers: CbctProbeMarker[] = [];
	const roiCircles: CbctRoiCircleMeasurement[] = [];
	const polylines: CbctPolylineMeasurement[] = [];
	const areaMeasurements: CbctAreaMeasurement[] = [];
	const arrowAnnotations: CbctArrowAnnotation[] = [];

	for (const ann of annotations) {
		const first = ann.points[0];
		if (!first) continue;
		const plane = mapViewerPlaneToCbctPlane(first.plane);
		const isVisible = ann.isVisible !== false;
		const fdiTooth = normalizeToothFdi(ann.toothCode);
		const label = ann.label?.trim() || undefined;

		if (ann.type === "distance" && ann.points[1]) {
			const second = ann.points[1];
			rulers.push({
				id: ann.id,
				plane,
				startMm: { x: first.x, y: first.y, z: first.z ?? 0 },
				endMm: { x: second.x, y: second.y, z: second.z ?? 0 },
				distanceMm: ann.measurementValue ?? Math.hypot(second.x - first.x, second.y - first.y, (second.z ?? 0) - (first.z ?? 0)),
				...(fdiTooth !== null ? { fdiTooth } : {}),
				...(label !== undefined ? { label } : {}),
				isVisible,
			});
		} else if (ann.type === "angle" && ann.points[1] && ann.points[2]) {
			const vertex = ann.points[1];
			const end = ann.points[2];
			angles.push({
				id: ann.id,
				plane,
				startMm: { x: first.x, y: first.y, z: first.z ?? 0 },
				vertexMm: { x: vertex.x, y: vertex.y, z: vertex.z ?? 0 },
				endMm: { x: end.x, y: end.y, z: end.z ?? 0 },
				angleDeg: ann.measurementValue ?? 0,
				...(fdiTooth !== null ? { fdiTooth } : {}),
				...(label !== undefined ? { label } : {}),
				isVisible,
			});
		} else if (ann.type === "bone_density_probe") {
			const hu = ann.measurementValue ?? 0;
			const tissue = getMischTissueDescription(hu);
			probeMarkers.push({
				id: ann.id,
				plane,
				worldMm: { x: first.x, y: first.y, z: first.z ?? 0 },
				hu,
				tissueName: ann.note?.trim() || getRoiTissueDescriptionRu(hu),
				mischClass: tissue.boneClass ?? classifyMischDensity(hu),
				...(fdiTooth !== null ? { fdiTooth } : {}),
				...(label !== undefined ? { label } : {}),
				isVisible,
			});
		} else if (ann.type === "area_roi" && ann.points.length >= 3 && ann.unit === "mm2") {
			const orthoPlane = plane === "coronal" || plane === "sagittal" ? plane : "axial";
			const pts = ann.points
				.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z ?? 0))
				.map((p) => ({ x: p.x, y: p.y, z: p.z ?? 0 }));
			if (pts.length >= 3) {
				const computedArea = computePolygonAreaMm2(pts, orthoPlane);
				const computedPerim = computePolygonPerimeterMm(pts, orthoPlane);
				areaMeasurements.push({
					id: ann.id,
					plane: orthoPlane,
					pointsMm: pts,
					areaMm2: ann.measurementValue !== null && Number.isFinite(ann.measurementValue) && ann.measurementValue > 0
						? ann.measurementValue
						: computedArea,
					perimeterMm: computedPerim,
					...(fdiTooth !== null ? { fdiTooth } : {}),
					...(label !== undefined ? { label } : {}),
					isVisible,
				});
			}
		} else if (ann.type === "note" && ann.points[0] && ann.points[1]) {
			const second = ann.points[1];
			const orthoPlane = plane === "coronal" || plane === "sagittal" ? plane : "axial";
			const text = sanitizeArrowLabelText(ann.note ?? ann.label);
			if (
				text.length > 0 &&
				Number.isFinite(first.x) &&
				Number.isFinite(first.y) &&
				Number.isFinite(first.z ?? 0) &&
				Number.isFinite(second.x) &&
				Number.isFinite(second.y) &&
				Number.isFinite(second.z ?? 0)
			) {
				arrowAnnotations.push({
					id: ann.id,
					plane: orthoPlane,
					tipMm: { x: first.x, y: first.y, z: first.z ?? 0 },
					tailMm: { x: second.x, y: second.y, z: second.z ?? 0 },
					text,
					...(fdiTooth !== null ? { fdiTooth } : {}),
					isVisible,
				});
			}
		} else if (ann.type === "area_roi" || ann.type === "roi") {
			const orthoPlane = plane === "coronal" || plane === "sagittal" ? plane : "axial";
			roiCircles.push({
				id: ann.id,
				plane: orthoPlane,
				centerMm: { x: first.x, y: first.y, z: first.z ?? 0 },
				radiusMm: ann.measurementValue ?? 2.0,
				...(fdiTooth !== null ? { fdiTooth } : {}),
				...(label !== undefined ? { label } : {}),
				isVisible,
			});
		} else if (ann.type === "landmark" && ann.points.length >= 2) {
			polylines.push({
				id: ann.id,
				plane,
				pointsMm: ann.points.map((p) => ({ x: p.x, y: p.y, z: p.z ?? 0 })),
				lengthMm: ann.measurementValue ?? 0,
				...(fdiTooth !== null ? { fdiTooth } : {}),
				...(label !== undefined ? { label } : {}),
				isVisible,
			});
		}
	}

	return { rulers, angles, probeMarkers, roiCircles, polylines, areaMeasurements, arrowAnnotations };
}
