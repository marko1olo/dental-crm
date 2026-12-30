/**
 * useCbctStudioArchReconstruction.ts — авто-поиск дуги, переключение челюсти (ВЧ/НЧ) и фоновая реконструкция ОПТГ / кросс-секций.
 */

import { useCallback, useEffect, useRef } from "react";
import type { Point2D } from "../cbctCaliperNerveMath";
import {
	autoDetectDentalArch,
	buildManualDentalArchCurveFromPoints,
	createEmptyDentalArchCurve,
	estimateVolumeOcclusalPlaneTilt,
	findOcclusalZPlane,
	generateCrossSectionSlices,
	reconstructPanoramicView,
	resolvePanoramicVerticalCoverage,
	type PanoramicReconstructionResult,
} from "../dentalCurveEngine";
import { clearSnapMipCache } from "../mpr/interactionHandlers/dentalArchInteractionHandlers";
import { getSharedCbctWorkerBridge } from "../mpr/cbctWorkerBridge";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import type { useCbctStudioModalState } from "./useCbctStudioModalState";
import type { StudioMode } from "../mpr/cbctStudioTypes";

export interface UseCbctStudioArchReconstructionProps {
	readonly isOpen: boolean;
	readonly state: ReturnType<typeof useCbctStudioModalState>;
	readonly onSelectStudioMode: (mode: StudioMode) => void;
}

export function useCbctStudioArchReconstruction({
	isOpen,
	state,
	onSelectStudioMode,
}: UseCbctStudioArchReconstructionProps) {
	const autoFocusedArchKeyRef = useRef<string>("");
	const drawnArchPointsRef = useRef<Point2D[]>([]);

	const handleAutoDetectArch = useCallback(() => {
		if (!state.volume) {
			showToast("Для авто-поиска дуги требуется активный 3D объем КТ", "error");
			return;
		}
		drawnArchPointsRef.current = [];
		state.setDrawnArchPointsMm([]);
		state.setIsDrawingArch(false);
		clearSnapMipCache();
		try {
			const detected = autoDetectDentalArch(state.volume, state.jawType, undefined, 2.0);
			state.setArchCurve(detected);
			if (state.studioMode !== "panoramic") onSelectStudioMode("panoramic");
			state.setShowDentalArch(true);
			const occlusalZMm = findOcclusalZPlane(state.volume, state.jawType);
			const midAnchor = detected.anchors[Math.floor(detected.anchors.length / 2)];
			state.setCrosshairMm({ x: midAnchor?.positionMm.x ?? 0, y: midAnchor?.positionMm.y ?? 0, z: occlusalZMm });
			showToast(`Авто-поиск дуги: выровнено ${detected.anchors.length} ориентиров`, "success");
		} catch (err: unknown) {
			clientLogger.warn("[useCbctStudioArchReconstruction] Auto-detect arch fallback", err, {
				module: "useCbctStudioArchReconstruction",
			});
			if (state.studioMode !== "panoramic") onSelectStudioMode("panoramic");
			state.setShowDentalArch(true);
			showToast("Авто-поиск дуги активирован", "info");
		}
	}, [state, onSelectStudioMode]);

	const commitDrawnArchPoints = useCallback((points: readonly Point2D[]) => {
		const nextCurve = buildManualDentalArchCurveFromPoints(points, state.jawType, {
			focalTroughThicknessMm: state.panoThicknessMm,
			planeZMm: state.crosshairMm.z,
			volume: state.volume,
			preserveManualThickness: state.panoTroughPreset !== "variable",
		});
		drawnArchPointsRef.current = [];
		state.setDrawnArchPointsMm([]);
		state.setIsDrawingArch(false);
		clearSnapMipCache();
		state.setArchCurve(nextCurve);
		state.setShowDentalArch(true);
		showToast(`Дуга построена: ${nextCurve.anchors.length} точек`, "success");
	}, [state]);

	const handleCancelDrawArch = useCallback(() => {
		drawnArchPointsRef.current = [];
		state.setDrawnArchPointsMm([]);
		state.setIsDrawingArch(false);
		showToast("Рисование дуги отменено", "info");
	}, [state]);

	const handleDrawArch = useCallback(() => {
		if (!state.volume) {
			showToast("Для рисования дуги загрузите 3D объём КТ", "error");
			return;
		}
		if (state.isDrawingArch) {
			const pendingPts = drawnArchPointsRef.current;
			if (pendingPts.length >= 2) {
				commitDrawnArchPoints(pendingPts);
			} else {
				drawnArchPointsRef.current = [];
				state.setDrawnArchPointsMm([]);
				state.setIsDrawingArch(false);
				showToast("Рисование дуги отменено", "info");
			}
			return;
		}
		if (state.studioMode !== "panoramic") onSelectStudioMode("panoramic");
		state.setShowDentalArch(true);
		drawnArchPointsRef.current = [];
		state.setDrawnArchPointsMm([]);
		state.setIsDrawingArch(true);
		showToast("Ставьте точки дуги на аксиальном срезе. Двойной клик завершит кривую", "info");
	}, [state, onSelectStudioMode, commitDrawnArchPoints]);

	const handleAddDrawArchPoint = useCallback((pt: Point2D) => {
		if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return;
		const prev = drawnArchPointsRef.current;
		const last = prev[prev.length - 1];
		if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 0.5) return;
		const nextPts = [...prev, { x: Number(pt.x.toFixed(2)), y: Number(pt.y.toFixed(2)) }];
		drawnArchPointsRef.current = nextPts;
		state.setDrawnArchPointsMm(nextPts);
		state.setArchCurve(
			buildManualDentalArchCurveFromPoints(nextPts, state.jawType, {
				focalTroughThicknessMm: state.panoThicknessMm,
				planeZMm: state.crosshairMm.z,
			}),
		);
	}, [state]);

	const handleFinishDrawArch = useCallback(() => {
		const pendingPts = drawnArchPointsRef.current;
		if (pendingPts.length >= 2) {
			commitDrawnArchPoints(pendingPts);
		} else {
			drawnArchPointsRef.current = [];
			state.setDrawnArchPointsMm([]);
			state.setIsDrawingArch(false);
			showToast("Для построения дуги поставьте минимум две точки", "info");
		}
	}, [state, commitDrawnArchPoints]);

	const handleClearArch = useCallback(() => {
		drawnArchPointsRef.current = [];
		state.setDrawnArchPointsMm([]);
		state.setIsDrawingArch(false);
		clearSnapMipCache();
		state.setArchCurve(createEmptyDentalArchCurve(state.jawType, state.panoThicknessMm));
		state.setPanoramicData(null);
		state.setCrossSections([]);
		state.setActiveCrossSectionIdx(0);
		showToast("Дуга очищена — нажмите «Нарисовать» или «Найти автоматически»", "info");
	}, [state]);

	const handleSwitchJaw = useCallback((newJaw: "mandible" | "maxilla") => {
		drawnArchPointsRef.current = [];
		state.setDrawnArchPointsMm([]);
		state.setIsDrawingArch(false);
		clearSnapMipCache();
		state.setJawType(newJaw);
		if (!state.volume) {
			showToast(newJaw === "maxilla" ? "Верхняя челюсть (ВЧ)" : "Нижняя челюсть (НЧ)", "info");
			return;
		}
		try {
			const detected = autoDetectDentalArch(state.volume, newJaw, undefined, 2.0);
			state.setArchCurve(detected);
			if (state.studioMode === "panoramic") state.setShowDentalArch(true);
			const occlusalZMm = detected.planeZMm ?? findOcclusalZPlane(state.volume, newJaw);
			let archCenterX = 0;
			let archCenterY = 0;
			if (detected.splinePointsMm.length > 0) {
				const midIdx = Math.floor(detected.splinePointsMm.length / 2);
				archCenterX = detected.splinePointsMm[midIdx]?.x ?? 0;
				archCenterY = detected.splinePointsMm[midIdx]?.y ?? 0;
			}
			state.setCrosshairMm({ x: archCenterX, y: archCenterY, z: occlusalZMm });
			showToast(newJaw === "maxilla" ? "ВЧ: Z-срез и дуга обновлены" : "НЧ: Z-срез и дуга обновлены", "success");
		} catch (err: unknown) {
			clientLogger.warn("[useCbctStudioArchReconstruction] Jaw switch arch fallback", err, {
				module: "useCbctStudioArchReconstruction",
			});
			showToast(`Переключено на ${newJaw === "maxilla" ? "ВЧ" : "НЧ"}`, "info");
		}
	}, [state]);

	const handleAlignOcclusalHorizon = useCallback(() => {
		if (!state.volume) {
			showToast("Для выравнивания горизонта загрузите 3D объём КТ", "error");
			return;
		}
		const baseZ = state.archCurve.planeZMm ?? findOcclusalZPlane(state.volume, state.jawType);
		const tilt =
			state.archCurve.occlusalPlaneTilt ??
			estimateVolumeOcclusalPlaneTilt(state.volume, baseZ, state.jawType);
		state.setObliqueAngles({
			axialAngleDeg: 0,
			coronalTiltDeg: Number((-tilt.rollDeg).toFixed(2)),
			sagittalTiltDeg: Number((-tilt.pitchDeg).toFixed(2)),
		});
		state.setCrosshairMm((prev) => ({ ...prev, z: tilt.centerZMm }));
		showToast(
			`Горизонт выровнен (тангаж ${tilt.pitchDeg.toFixed(1)}°, крен ${tilt.rollDeg.toFixed(1)}°)`,
			"success",
		);
	}, [state]);

	const handleGenerateShiftedPanoramicLayers = useCallback(
		(offsetsMm: readonly number[] = [-4, -2, 0, 2, 4]): PanoramicReconstructionResult[] => {
			if (!state.volume) return [];
			const vol = state.volume;
			const coverage = resolvePanoramicVerticalCoverage(vol);
			const rawBaseZ = state.archCurve.planeZMm ?? state.crosshairMm.z;
			const baseCoverage =
				coverage.heightMm < coverage.physicalHeightMm
					? resolvePanoramicVerticalCoverage(vol, {
							preferredCenterZMm: rawBaseZ,
							heightMm: coverage.heightMm,
						})
					: coverage;
			return offsetsMm.map((offset) =>
				reconstructPanoramicView(vol, state.archCurve, {
					windowWidth: state.windowWidth,
					windowLevel: state.windowLevel,
					invert: state.invertColors,
					centerZMm: baseCoverage.centerZMm + offset,
					heightMm: coverage.heightMm,
					pixelSpacingMm: 0.35,
					focalTroughThicknessMm: Math.max(4.0, state.panoThicknessMm * 0.5),
					projectionMode: state.panoProjectionMode,
				}),
			);
		},
		[state.volume, state.archCurve, state.crosshairMm.z, state.windowWidth, state.windowLevel, state.invertColors, state.panoThicknessMm, state.panoProjectionMode],
	);

	// Эффект 1: реконструкция панорамы (ОПТГ) — не зависит от шага/толщины кросс-секций и Z-курсора.
	useEffect(() => {
		if (!state.volume || !isOpen || state.volume.isProgressivePreview) return;
		if (!state.archCurve || state.archCurve.splinePointsMm.length < 2) {
			state.setPanoramicData(null);
			return;
		}

		// 2-Phase 60 FPS reslice: coarsePreview=true while dragging arch handles, full-res on pointerup!
		const coverage = resolvePanoramicVerticalCoverage(
			state.volume,
			state.panoHeightMm !== undefined ? { heightMm: state.panoHeightMm } : undefined,
		);
		const modeNorm = state.panoProjectionMode;
		const isR4Mode = modeNorm === "film_opg" || modeNorm === "film" || modeNorm === "r4_synth";
		const isAutoExposureMode =
			modeNorm === "ray_sum" ||
			modeNorm === "raysum" ||
			isR4Mode ||
			modeNorm === "slice" ||
			modeNorm === "single";
		const panoRes = reconstructPanoramicView(state.volume, state.archCurve, {
			windowWidth: state.windowWidth,
			windowLevel: state.windowLevel,
			invert: state.invertColors,
			centerZMm: coverage.centerZMm,
			heightMm: coverage.heightMm,
			pixelSpacingMm: 0.25,
			focalTroughThicknessMm: state.panoThicknessMm,
			enableVariableTrough: state.panoTroughPreset === "variable",
			enableAnteriorTilt: state.panoTiltMode === "teeth",
			layerOffsetMm: state.panoLayerOffsetMm,
			coarsePreview: state.isDraggingArchCurve,
			projectionMode: modeNorm,
			...(isAutoExposureMode
				? {
						autoExposure: true,
						sharpenAmount: state.panoSharpnessAmount,
					}
				: {
						sharpenAmount: state.isUnsharpActive ? 0.18 : 0.0,
						gamma: 1.50,
					}),
			useSoftKnee: false,
			airCutoffHU: -500,
		});
		state.setPanoramicData(panoRes);
	}, [
		state.volume, isOpen, state.archCurve, state.panoThicknessMm,
		state.panoTroughPreset, state.panoProjectionMode, state.panoTiltMode,
		state.panoSharpnessAmount, state.panoHeightMm, state.panoLayerOffsetMm,
		state.windowWidth, state.windowLevel, state.invertColors,
		state.isUnsharpActive, state.isDraggingArchCurve, state.setPanoramicData,
	]);

	// Эффект 2: серия кросс-секций — не зависит от параметров панорамы/sharpen/drag дуги.
	useEffect(() => {
		if (!state.volume || !isOpen || state.volume.isProgressivePreview) return;
		if (!state.archCurve || state.archCurve.splinePointsMm.length < 2) {
			state.setCrossSections([]);
			state.setActiveCrossSectionIdx(0);
			return;
		}
		const vol = state.volume;
		let isCancelled = false;

		const defaultToothFdi = state.jawType === "maxilla" ? "16" : "46";
		const archFocusKey = `${vol.id}:${state.jawType}`;
		const applyCrossSectionsWithFocus = (crossSlices: typeof state.crossSections) => {
			state.setCrossSections(crossSlices);
			if (crossSlices.length === 0) return;
			if (autoFocusedArchKeyRef.current !== archFocusKey) {
				autoFocusedArchKeyRef.current = archFocusKey;
				const molarIdx = crossSlices.findIndex((s) => String(s.nearestToothFdi) === defaultToothFdi);
				state.setActiveCrossSectionIdx(molarIdx >= 0 ? molarIdx : Math.floor(crossSlices.length * 0.25));
			} else {
				state.setActiveCrossSectionIdx((prev) =>
					prev >= crossSlices.length ? Math.floor(crossSlices.length * 0.25) : prev,
				);
			}
		};

		const bridge = getSharedCbctWorkerBridge();
		bridge
			.requestCrossSectionSeries({
				volume: vol,
				archCurve: state.archCurve,
				options: {
					stepMm: state.crossSectionStepMm,
					sliceCenterZMm: state.crosshairMm.z,
					widthMm: 24.0,
					heightMm: 34.0,
					windowWidth: state.windowWidth ?? 4025,
					windowLevel: state.windowLevel ?? 525,
					gamma: 1.50,
					airCutoffHU: -500,
					softKnee: false,
					slabThicknessMm: state.slabThicknessMm ?? 1.0,
					invert: state.invertColors,
				},
			})
			.then((crossSlices) => {
				if (!isCancelled && crossSlices.length > 0) {
					applyCrossSectionsWithFocus(crossSlices);
				}
			})
			.catch((err: unknown) => {
				clientLogger.warn("[useCbctStudioArchReconstruction] Worker cross-section series failed, falling back to main thread", err, {
					module: "useCbctStudioArchReconstruction",
				});
				if (!isCancelled) {
					const crossSlices = generateCrossSectionSlices(vol, state.archCurve, state.crossSectionStepMm, state.crosshairMm.z, {
						widthMm: 24.0,
						heightMm: 34.0,
						windowWidth: state.windowWidth ?? 4025,
						windowLevel: state.windowLevel ?? 525,
						gamma: 1.50,
						airCutoffHU: -500,
						softKnee: false,
						slabThicknessMm: state.slabThicknessMm ?? 1.0,
						invert: state.invertColors,
					});
					applyCrossSectionsWithFocus(crossSlices);
				}
			});

		return () => {
			isCancelled = true;
		};
	}, [
		state.volume, isOpen, state.archCurve, state.crossSectionStepMm,
		state.crosshairMm.z, state.slabThicknessMm, state.windowWidth,
		state.windowLevel, state.invertColors, state.jawType,
		state.setCrossSections, state.setActiveCrossSectionIdx,
	]);

	return {
		handleAutoDetectArch,
		handleDrawArch,
		handleAddDrawArchPoint,
		handleFinishDrawArch,
		handleCancelDrawArch,
		handleClearArch,
		handleSwitchJaw,
		handleAlignOcclusalHorizon,
		handleGenerateShiftedPanoramicLayers,
	};
}
