/**
 * cbctMeasurementsPersistence.ts — Чистая сериализация и API-синхронизация 3D-замеров КЛКТ
 * через /api/imaging/studies/:id/viewer-session (без ломки 2D-контрактов).
 */

import type { ImagingViewerSessionStateInput } from "@dental/shared";
import {
	fetchStudyViewerSessionFullApi,
	saveStudyViewerSessionApi,
} from "../../../../services/imagingApi";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	cbctMeasurementsToViewerAnnotations,
	viewerAnnotationsToCbctMeasurements,
	type CbctPolylineMeasurement,
	type CbctRoiCircleMeasurement,
} from "./cbctMeasurementRegistryAdapter";
import type { CbctAreaMeasurement, CbctArrowAnnotation } from "./cbctAreaArrowTools";
import type {
	CbctAngleMeasurement,
	CbctMeasurementRuler,
	CbctProbeMarker,
} from "../../caliperModules/caliperTypes";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isPersistableUuid(value: string | null | undefined): value is string {
	return typeof value === "string" && UUID_PATTERN.test(value.trim());
}

function mapPresetForSession(raw: string): ImagingViewerSessionStateInput["windowPreset"] {
	switch (raw) {
		case "photo":
		case "bone":
		case "soft_tissue":
		case "implant":
		case "endo":
		case "caries":
		case "perio":
		case "teeth":
			return raw;
		default:
			return "custom";
	}
}

function mapToolForSession(raw: string): ImagingViewerSessionStateInput["activeTool"] {
	switch (raw) {
		case "ruler":
			return "measure_distance";
		case "angle":
			return "measure_angle";
		case "area":
			return "measure_area";
		case "arrow_label":
			return "note";
		case "probe":
			return "bone_density_probe";
		case "nerve":
			return "nerve_canal";
		case "pan":
		case "zoom":
		case "rotate":
		case "invert":
		case "window_level":
		case "implant_axis":
		case "implant_library":
		case "panoramic_curve":
		case "surgical_guide":
		case "reset":
			return raw;
		default:
			return "window_level";
	}
}

export interface CbctSessionMeasurementsSnapshot {
	readonly rulers: readonly CbctMeasurementRuler[];
	readonly angles: readonly CbctAngleMeasurement[];
	readonly probeMarkers: readonly CbctProbeMarker[];
	readonly roiCircles: readonly CbctRoiCircleMeasurement[];
	readonly polylines: readonly CbctPolylineMeasurement[];
	readonly areaMeasurements?: readonly CbctAreaMeasurement[] | undefined;
	readonly arrowAnnotations?: readonly CbctArrowAnnotation[] | undefined;
}

export async function loadCbctSessionMeasurements(
	studyId: string,
	signal?: AbortSignal,
): Promise<CbctSessionMeasurementsSnapshot | null> {
	if (!isPersistableUuid(studyId)) return null;
	try {
		const session = await fetchStudyViewerSessionFullApi(studyId, signal ? { signal } : undefined);
		if (!session || session.annotations.length === 0) return null;
		return viewerAnnotationsToCbctMeasurements(session.annotations);
	} catch (err: unknown) {
		if (err instanceof Error && err.name === "AbortError") return null;
		clientLogger.warn("[cbctMeasurementsPersistence] Не удалось загрузить замеры сеанса КЛКТ", err, {
			module: "cbctMeasurementsPersistence",
			studyId,
		});
		return null;
	}
}

export async function saveCbctSessionMeasurements(params: {
	readonly studyId: string;
	readonly patientId: string;
	readonly activePreset: string;
	readonly activeTool: string;
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly inverted: boolean;
	readonly slabThicknessMm: number;
	readonly activeViewport: string;
	readonly measurements: CbctSessionMeasurementsSnapshot;
	readonly signal?: AbortSignal | undefined;
}): Promise<{ readonly ok: true } | { readonly ok: false; readonly reasonRu: string }> {
	if (!isPersistableUuid(params.studyId) || !isPersistableUuid(params.patientId)) {
		return {
			ok: false,
			reasonRu: "Замеры добавлены локально. Для сохранения на сервер откройте исследование из карты пациента.",
		};
	}

	const annotations = cbctMeasurementsToViewerAnnotations({
		rulers: params.measurements.rulers,
		angles: params.measurements.angles,
		probeMarkers: params.measurements.probeMarkers,
		roiCircles: params.measurements.roiCircles,
		polylines: params.measurements.polylines,
		areaMeasurements: params.measurements.areaMeasurements,
		arrowAnnotations: params.measurements.arrowAnnotations,
	});

	const projection: ImagingViewerSessionStateInput["projection"] =
		params.activeViewport === "coronal" ||
		params.activeViewport === "sagittal" ||
		params.activeViewport === "panoramic"
			? params.activeViewport
			: "axial";

	const state: ImagingViewerSessionStateInput = {
		mode: "mpr",
		activeTool: mapToolForSession(params.activeTool),
		windowPreset: mapPresetForSession(params.activePreset),
		windowCenter: Number.isFinite(params.windowLevel) ? params.windowLevel : null,
		windowWidth: Number.isFinite(params.windowWidth) && params.windowWidth > 0 ? params.windowWidth : null,
		brightness: 1,
		contrast: 1,
		inverted: params.inverted,
		rotationDeg: 0,
		flipHorizontal: false,
		zoom: 1,
		panX: 0,
		panY: 0,
		projection,
		axisDeg: 0,
		slabMm: Number.isFinite(params.slabThicknessMm) && params.slabThicknessMm > 0 ? Math.min(100, params.slabThicknessMm) : 1,
		crosshair: true,
		linkedPlanes: true,
		implantPlan: null,
	};

	try {
		await saveStudyViewerSessionApi(
			params.studyId,
			{
				patientId: params.patientId,
				state,
				annotations,
				clientSavedAt: new Date().toISOString(),
			},
			params.signal ? { signal: params.signal } : undefined,
		);
		return { ok: true };
	} catch (err: unknown) {
		clientLogger.warn("[cbctMeasurementsPersistence] Не удалось сохранить замеры сеанса КЛКТ", err, {
			module: "cbctMeasurementsPersistence",
			studyId: params.studyId,
		});
		return {
			ok: false,
			reasonRu: "Не удалось сохранить замеры на сервере — они остались в окне. Нажмите «Сохранить в карту» ещё раз.",
		};
	}
}
