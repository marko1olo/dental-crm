import type React from "react";
import { showToast } from "../../../GlobalToast";
import type { CbctToolMode } from "../../CbctLeftToolDock";
import type {
	CbctAngleMeasurement,
	CbctMeasurementRuler,
	CbctProbeMarker,
	CbctVoxelVolume,
	MprPlane,
	ObliqueRotationAngles,
	Point2D,
	Point3D,
	ViewportTransform,
} from "../../cbctMprMath";
import {
	DEFAULT_VIEWPORT_TRANSFORM,
	calculateAngleBetween3Points3D,
	getTissueNameFromHU,
	hitTestMeasurementHandle,
	hitTestMeasurementObject,
	mapCanvasPointerToWorldMmWithTransform,
	sampleVoxelHU,
	slicePxToScreenPx,
	worldMmToSlicePx,
	worldMmToVoxel,
} from "../../cbctMprMath";
import {
	CBCT_AREA_CLOSE_RADIUS_PX,
	CBCT_MAX_AREA_POINTS,
	CBCT_MIN_ARROW_LENGTH_MM,
	finalizeAreaPolygon,
	hitTestAreaOrArrow,
	type CbctActiveAreaDraft,
	type CbctAreaMeasurement,
	type CbctArrowAnnotation,
	type CbctPendingArrowDraft,
} from "../measurements/cbctAreaArrowTools";
import {
	projectMeasurementsToSlice,
	updateDraggedMeasurementAngle,
	updateDraggedMeasurementRuler,
} from "../cbctInteractionHelpers";
import type { MeasurementHandleDragDescriptor } from "../curvedViewport/types";
import {
	MEASUREMENT_HANDLE_HIT_RADIUS,
	MEASUREMENT_OBJECT_HIT_RADIUS,
	RULER_MIN_VALID_DISTANCE_MM,
} from "./constants";

/**
 * Layer 2: Measurement (Rulers, Angles, Hounsfield Probes) Interaction Handlers.
 */

export interface MeasurementInteractionContext {
	volume: CbctVoxelVolume;
	plane: MprPlane;
	canvas: HTMLCanvasElement;
	pointerPx: Point2D;
	currentTransform: ViewportTransform;
	crosshairMm: Point3D;
	obliqueAngles: ObliqueRotationAngles;
	rulers: CbctMeasurementRuler[];
	setRulers: React.Dispatch<React.SetStateAction<CbctMeasurementRuler[]>>;
	angles: CbctAngleMeasurement[];
	setAngles: React.Dispatch<React.SetStateAction<CbctAngleMeasurement[]>>;
	probeMarkers: CbctProbeMarker[];
	setProbeMarkers: React.Dispatch<React.SetStateAction<CbctProbeMarker[]>>;
	activeRuler: (CbctMeasurementRuler & { currentMm: Point3D }) | null;
	setActiveRuler: React.Dispatch<
		React.SetStateAction<(CbctMeasurementRuler & { currentMm: Point3D }) | null>
	>;
	activeAngle: (CbctAngleMeasurement & { currentMm: Point3D; step?: "vertex" | "end" }) | null;
	setActiveAngle: React.Dispatch<
		React.SetStateAction<(CbctAngleMeasurement & { currentMm: Point3D; step?: "vertex" | "end" }) | null>
	>;
	areaMeasurements?: readonly CbctAreaMeasurement[] | undefined;
	setAreaMeasurements?: React.Dispatch<React.SetStateAction<CbctAreaMeasurement[]>> | undefined;
	activeArea?: CbctActiveAreaDraft | null | undefined;
	setActiveArea?: React.Dispatch<React.SetStateAction<CbctActiveAreaDraft | null>> | undefined;
	arrowAnnotations?: readonly CbctArrowAnnotation[] | undefined;
	setArrowAnnotations?: React.Dispatch<React.SetStateAction<CbctArrowAnnotation[]>> | undefined;
	activeArrow?: CbctPendingArrowDraft | null | undefined;
	setActiveArrow?: React.Dispatch<React.SetStateAction<CbctPendingArrowDraft | null>> | undefined;
	setPendingArrowDraft?: React.Dispatch<React.SetStateAction<CbctPendingArrowDraft | null>> | undefined;
	activeProbe: (CbctProbeMarker & { hu: number; tissueName: string }) | null;
	setActiveProbe: React.Dispatch<
		React.SetStateAction<
			(CbctProbeMarker & { hu: number; tissueName: string }) | null
		>
	>;
	selectedMeasurementId?: string | null | undefined;
	setSelectedMeasurement: React.Dispatch<
		React.SetStateAction<
			CbctMeasurementRuler | CbctAngleMeasurement | CbctProbeMarker | CbctAreaMeasurement | CbctArrowAnnotation | null
		>
	>;
	setDraggingMeasurementHandle: React.Dispatch<
		React.SetStateAction<MeasurementHandleDragDescriptor | null>
	>;
}

/**
 * Handles mouse down for existing measurement handles and objects (selection & deletion).
 * Returns true if the event was consumed by a measurement object.
 */
export function handleMeasurementMouseDownHits(
	ctx: MeasurementInteractionContext,
): boolean {
	const {
		plane,
		volume,
		pointerPx,
		rulers,
		angles,
		probeMarkers,
		setDraggingMeasurementHandle,
		setSelectedMeasurement,
		setRulers,
		setAngles,
		setProbeMarkers,
	} = ctx;

	const { projectedRulers, projectedAngles, projectedProbes } =
		projectMeasurementsToSlice(plane, volume, rulers, angles, probeMarkers);

	const handleHit = hitTestMeasurementHandle(
		pointerPx,
		projectedRulers,
		projectedAngles,
		MEASUREMENT_HANDLE_HIT_RADIUS,
	);
	if (handleHit) {
		setDraggingMeasurementHandle({
			type: handleHit.type,
			id: handleHit.id,
			handleIndex: handleHit.handleIndex,
			plane,
		});
		const matched = handleHit.type === "ruler"
			? rulers.find((r) => r.id === handleHit.id) ?? null
			: angles.find((a) => a.id === handleHit.id) ?? null;
		setSelectedMeasurement(matched);
		return true;
	}

	const objectHit = hitTestMeasurementObject(
		pointerPx,
		projectedRulers,
		projectedAngles,
		projectedProbes,
		MEASUREMENT_OBJECT_HIT_RADIUS,
	);
	if (objectHit) {
		if (objectHit.isDeleteButtonHit) {
			if (objectHit.type === "ruler") {
				setRulers((prev) => prev.filter((r) => r.id !== objectHit.id));
				showToast("Измерение линейки удалено", "info");
			} else if (objectHit.type === "angle") {
				setAngles((prev) => prev.filter((a) => a.id !== objectHit.id));
				showToast("Измерение угла удалено", "info");
			} else if (objectHit.type === "probe") {
				setProbeMarkers((prev) => prev.filter((p) => p.id !== objectHit.id));
				showToast("Метка плотности удалена", "info");
			}
			setSelectedMeasurement(null);
			return true;
		}
		const matched = objectHit.type === "ruler"
			? rulers.find((r) => r.id === objectHit.id) ?? null
			: objectHit.type === "angle"
				? angles.find((a) => a.id === objectHit.id) ?? null
				: probeMarkers.find((p) => p.id === objectHit.id) ?? null;
		setSelectedMeasurement(matched);
		return true;
	}

	const areaArrowHit = hitTestAreaOrArrow(
		pointerPx,
		plane,
		volume,
		ctx.currentTransform,
		ctx.areaMeasurements ?? [],
		ctx.arrowAnnotations ?? [],
		ctx.selectedMeasurementId ?? null,
		ctx.canvas.width > 0 && ctx.canvas.height > 0
			? { width: ctx.canvas.width, height: ctx.canvas.height }
			: undefined,
	);
	if (areaArrowHit) {
		if (areaArrowHit.isDeleteButtonHit) {
			if (areaArrowHit.type === "area_polygon") {
				ctx.setAreaMeasurements?.((prev) => prev.filter((item) => item.id !== areaArrowHit.id));
				showToast("Измерение площади удалено", "info");
			} else {
				ctx.setArrowAnnotations?.((prev) => prev.filter((item) => item.id !== areaArrowHit.id));
				showToast("Стрелка с подписью удалена", "info");
			}
			setSelectedMeasurement(null);
			return true;
		}
		const matched =
			areaArrowHit.type === "area_polygon"
				? (ctx.areaMeasurements ?? []).find((item) => item.id === areaArrowHit.id) ?? null
				: (ctx.arrowAnnotations ?? []).find((item) => item.id === areaArrowHit.id) ?? null;
		setSelectedMeasurement(matched);
		return true;
	}

	return false;
}

/**
 * Handles creation step on mouse down when active tool is ruler, angle, or probe.
 * Returns true if handled.
 */
export function handleMeasurementCreationMouseDown(
	activeTool: CbctToolMode,
	ctx: MeasurementInteractionContext,
): boolean {
	const {
		canvas,
		pointerPx,
		plane,
		crosshairMm,
		obliqueAngles,
		currentTransform,
		volume,
		setActiveRuler,
		activeAngle,
		setActiveAngle,
		setAngles,
		setSelectedMeasurement,
		setProbeMarkers,
	} = ctx;

	if (activeTool === "ruler") {
		const pointMm = mapCanvasPointerToWorldMmWithTransform(
			pointerPx,
			{ width: canvas.width, height: canvas.height },
			plane,
			crosshairMm,
			obliqueAngles,
			currentTransform,
			volume,
		);
		setActiveRuler({
			id: `ruler-${Date.now()}`,
			plane,
			startMm: pointMm,
			endMm: pointMm,
			currentMm: pointMm,
			distanceMm: 0,
		});
		return true;
	}

	if (activeTool === "angle") {
		const pointMm = mapCanvasPointerToWorldMmWithTransform(
			pointerPx,
			{ width: canvas.width, height: canvas.height },
			plane,
			crosshairMm,
			obliqueAngles,
			currentTransform,
			volume,
		);
		if (!activeAngle) {
			setActiveAngle({
				id: `angle-${Date.now()}`,
				plane,
				startMm: pointMm,
				vertexMm: pointMm,
				endMm: pointMm,
				currentMm: pointMm,
				angleDeg: 0,
				step: "vertex",
			});
			showToast(
				"Точка 1 (плечо) установлена. Нажмите, чтобы задать вершину угла",
				"info",
			);
			return true;
		}
		if (activeAngle.step === "vertex") {
			setActiveAngle({
				...activeAngle,
				vertexMm: pointMm,
				endMm: pointMm,
				currentMm: pointMm,
				step: "end",
			});
			showToast(
				"Вершина угла зафиксирована. Нажмите, чтобы задать второе плечо",
				"info",
			);
			return true;
		}
		const finalAngleDeg = calculateAngleBetween3Points3D(
			activeAngle.startMm,
			activeAngle.vertexMm,
			pointMm,
		);
		const fullAngle: CbctAngleMeasurement = {
			id: activeAngle.id,
			plane: activeAngle.plane,
			startMm: activeAngle.startMm,
			vertexMm: activeAngle.vertexMm,
			endMm: pointMm,
			angleDeg: finalAngleDeg,
		};
		setAngles((prev) => [...prev, fullAngle]);
		setActiveAngle(null);
		setSelectedMeasurement(fullAngle);
		showToast(`Измерение угла зафиксировано: ${finalAngleDeg}°`, "success");
		return true;
	}

	if (activeTool === "probe") {
		const pointMm = mapCanvasPointerToWorldMmWithTransform(
			pointerPx,
			{ width: canvas.width, height: canvas.height },
			plane,
			crosshairMm,
			obliqueAngles,
			currentTransform,
			volume,
		);
		const vox = worldMmToVoxel(pointMm, volume);
		const hu = sampleVoxelHU(vox.x, vox.y, vox.z, volume);
		const tissueName = getTissueNameFromHU(hu);
		const newProbe: CbctProbeMarker = {
			id: `probe-${Date.now()}`,
			plane,
			worldMm: pointMm,
			hu,
			tissueName,
		};
		setProbeMarkers((prev) => [...prev, newProbe]);
		setSelectedMeasurement(newProbe);
		showToast(`Метка плотности: ${hu} HU (${tissueName})`, "info");
		return true;
	}

	if (activeTool === "area") {
		const pointMm = mapCanvasPointerToWorldMmWithTransform(
			pointerPx,
			{ width: canvas.width, height: canvas.height },
			plane,
			crosshairMm,
			obliqueAngles,
			currentTransform,
			volume,
		);
		const curDraft = ctx.activeArea;
		if (!curDraft || curDraft.plane !== plane) {
			ctx.setActiveArea?.({ plane, pointsMm: [pointMm], cursorMm: pointMm });
			showToast("Ставьте точки контура. Двойной клик или клик по первой точке замкнёт площадь", "info");
			return true;
		}
		const first = curDraft.pointsMm[0];
		if (first && curDraft.pointsMm.length >= 3) {
			const firstPx = slicePxToScreenPx(worldMmToSlicePx(first, plane, volume), currentTransform);
			if (Math.hypot(pointerPx.x - firstPx.x, pointerPx.y - firstPx.y) <= CBCT_AREA_CLOSE_RADIUS_PX) {
				const finalized = finalizeAreaPolygon(`area-${Date.now()}`, plane, curDraft.pointsMm);
				ctx.setActiveArea?.(null);
				if (finalized) {
					ctx.setAreaMeasurements?.((prev) => [...prev, finalized]);
					setSelectedMeasurement(finalized);
					showToast(`Площадь: ${finalized.areaMm2.toFixed(1).replace(".", ",")} мм²`, "success");
				} else {
					showToast("Контур слишком мал — отметьте область пошире", "info");
				}
				return true;
			}
		}
		const last = curDraft.pointsMm[curDraft.pointsMm.length - 1];
		if (last && Math.hypot(pointMm.x - last.x, pointMm.y - last.y, pointMm.z - last.z) < 0.2) {
			return true;
		}
		const nextPts = [...curDraft.pointsMm, pointMm];
		if (nextPts.length >= CBCT_MAX_AREA_POINTS) {
			const finalized = finalizeAreaPolygon(`area-${Date.now()}`, plane, nextPts);
			ctx.setActiveArea?.(null);
			if (finalized) {
				ctx.setAreaMeasurements?.((prev) => [...prev, finalized]);
				setSelectedMeasurement(finalized);
				showToast(`Площадь: ${finalized.areaMm2.toFixed(1).replace(".", ",")} мм²`, "success");
			}
			return true;
		}
		ctx.setActiveArea?.({ plane, pointsMm: nextPts, cursorMm: pointMm });
		return true;
	}

	if (activeTool === "arrow_label") {
		const pointMm = mapCanvasPointerToWorldMmWithTransform(
			pointerPx,
			{ width: canvas.width, height: canvas.height },
			plane,
			crosshairMm,
			obliqueAngles,
			currentTransform,
			volume,
		);
		const curArrow = ctx.activeArrow;
		if (!curArrow || curArrow.plane !== plane) {
			ctx.setActiveArrow?.({ plane, tipMm: pointMm, tailMm: pointMm });
			showToast("Точка стрелки отмечена. Нажмите, где разместить подпись", "info");
			return true;
		}
		const lenMm = Math.hypot(
			pointMm.x - curArrow.tipMm.x,
			pointMm.y - curArrow.tipMm.y,
			pointMm.z - curArrow.tipMm.z,
		);
		if (lenMm < CBCT_MIN_ARROW_LENGTH_MM) {
			showToast("Отведите курсор дальше от точки стрелки", "info");
			return true;
		}
		ctx.setActiveArrow?.(null);
		ctx.setPendingArrowDraft?.({ plane, tipMm: curArrow.tipMm, tailMm: pointMm });
		return true;
	}

	return false;
}

/**
 * Handles mouse move when dragging an existing handle or previewing active measurement.
 * Returns true if handled.
 */
export function handleMeasurementMouseMove(
	draggingMeasurementHandle: MeasurementHandleDragDescriptor | null,
	activeTool: CbctToolMode,
	ctx: MeasurementInteractionContext,
): boolean {
	const {
		plane,
		pointerPx,
		canvas,
		crosshairMm,
		obliqueAngles,
		currentTransform,
		volume,
		setRulers,
		setAngles,
		activeRuler,
		setActiveRuler,
		activeAngle,
		setActiveAngle,
		setActiveProbe,
	} = ctx;

	if (
		draggingMeasurementHandle &&
		draggingMeasurementHandle.plane === plane
	) {
		const currentMm = mapCanvasPointerToWorldMmWithTransform(
			pointerPx,
			{ width: canvas.width, height: canvas.height },
			plane,
			crosshairMm,
			obliqueAngles,
			currentTransform,
			volume,
		);
		if (draggingMeasurementHandle.type === "ruler") {
			setRulers((prev) =>
				updateDraggedMeasurementRuler(
					prev,
					draggingMeasurementHandle.id,
					draggingMeasurementHandle.handleIndex,
					currentMm,
				),
			);
			return true;
		}
		if (draggingMeasurementHandle.type === "angle") {
			setAngles((prev) =>
				updateDraggedMeasurementAngle(
					prev,
					draggingMeasurementHandle.id,
					draggingMeasurementHandle.handleIndex,
					currentMm,
				),
			);
			return true;
		}
	}

	if (activeRuler && activeRuler.plane === plane) {
		setActiveRuler((prev) =>
			prev
				? {
						...prev,
						currentMm: mapCanvasPointerToWorldMmWithTransform(
							pointerPx,
							{ width: canvas.width, height: canvas.height },
							plane,
							crosshairMm,
							obliqueAngles,
							currentTransform,
							volume,
						),
					}
				: null,
		);
		return true;
	}

	if (activeAngle && activeAngle.plane === plane) {
		const currentMm = mapCanvasPointerToWorldMmWithTransform(
			pointerPx,
			{ width: canvas.width, height: canvas.height },
			plane,
			crosshairMm,
			obliqueAngles,
			currentTransform,
			volume,
		);
		setActiveAngle((prev) => {
			if (!prev) return null;
			if (prev.step === "vertex")
				return { ...prev, vertexMm: currentMm, currentMm };
			return {
				...prev,
				endMm: currentMm,
				currentMm,
				angleDeg: calculateAngleBetween3Points3D(
					prev.startMm,
					prev.vertexMm,
					currentMm,
				),
			};
		});
		return true;
	}

	if (ctx.activeArea && ctx.activeArea.plane === plane) {
		const cursorMm = mapCanvasPointerToWorldMmWithTransform(
			pointerPx,
			{ width: canvas.width, height: canvas.height },
			plane,
			crosshairMm,
			obliqueAngles,
			currentTransform,
			volume,
		);
		ctx.setActiveArea?.((prev) => (prev ? { ...prev, cursorMm } : null));
		return true;
	}

	if (ctx.activeArrow && ctx.activeArrow.plane === plane) {
		const tailMm = mapCanvasPointerToWorldMmWithTransform(
			pointerPx,
			{ width: canvas.width, height: canvas.height },
			plane,
			crosshairMm,
			obliqueAngles,
			currentTransform,
			volume,
		);
		ctx.setActiveArrow?.((prev) => (prev ? { ...prev, tailMm } : null));
		return true;
	}

	if (activeTool === "probe" && volume) {
		const pointMm = mapCanvasPointerToWorldMmWithTransform(
			pointerPx,
			{ width: canvas.width, height: canvas.height },
			plane,
			crosshairMm,
			obliqueAngles,
			currentTransform,
			volume,
		);
		const vox = worldMmToVoxel(pointMm, volume);
		const hu = sampleVoxelHU(vox.x, vox.y, vox.z, volume);
		setActiveProbe({
			id: "active-probe",
			plane,
			worldMm: pointMm,
			hu,
			tissueName: getTissueNameFromHU(hu),
		});
	}

	return false;
}

/**
 * Commits active ruler on mouse up if distance exceeds threshold.
 */
export function handleActiveRulerMouseUp(
	activeRuler: (CbctMeasurementRuler & { currentMm: Point3D }) | null,
	setRulers: React.Dispatch<React.SetStateAction<CbctMeasurementRuler[]>>,
	setSelectedMeasurement: React.Dispatch<
		React.SetStateAction<
			CbctMeasurementRuler | CbctAngleMeasurement | CbctProbeMarker | CbctAreaMeasurement | CbctArrowAnnotation | null
		>
	>,
	setActiveRuler: React.Dispatch<
		React.SetStateAction<(CbctMeasurementRuler & { currentMm: Point3D }) | null>
	>,
): void {
	if (!activeRuler) return;
	const dist = Math.hypot(
		activeRuler.currentMm.x - activeRuler.startMm.x,
		activeRuler.currentMm.y - activeRuler.startMm.y,
		activeRuler.currentMm.z - activeRuler.startMm.z,
	);
	if (dist > RULER_MIN_VALID_DISTANCE_MM) {
		const newRuler: CbctMeasurementRuler = {
			id: `ruler-${Date.now()}`,
			plane: activeRuler.plane,
			startMm: activeRuler.startMm,
			endMm: activeRuler.currentMm,
			distanceMm: Number(dist.toFixed(1)),
		};
		setRulers((prev) => [...prev, newRuler]);
		setSelectedMeasurement(newRuler);
	}
	setActiveRuler(null);
}
