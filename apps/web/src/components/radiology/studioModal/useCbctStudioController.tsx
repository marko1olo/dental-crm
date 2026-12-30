/**
 * useCbctStudioController.ts — контроллер взаимодействия, рендеринга срезов, горячих клавиш и экспорта 3D КЛКТ.
 * Mandate 8b: Модульность, строго < 400 строк.
 */

import React, { useCallback, useEffect, useState } from "react";
import { isValidFdiToothNumber } from "@dental/shared";
import { OPG_R4_SHARPEN_AMOUNT } from "@dental/shared/radiology";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing";
import type { CbctVoxelVolume, CbctViewportType } from "../cbctMprMath";
import {
	CBCT_HOUNSFIELD_PRESETS,
	DEFAULT_OBLIQUE_ROTATION,
	DEFAULT_VIEWPORT_TRANSFORM,
} from "../cbctMprMath";
import { showToast } from "../../GlobalToast";
import { useAppStore } from "../../../store/appStore";
import { clientLogger } from "../../../services/logging/clientLogger";
import { exportEndoToDiary, exportEndoToTreatmentPlan } from "../endoClinicalIntegrationBridge";
import { getEndoClinicalDataForTooth } from "../mpr/workspaces/endoCanalPipeline";
import { useCbctStudioExports } from "../mpr/useCbctStudioExports";
import {
	addReportSnapshot,
	captureViewportShotDataUrl,
	loadStudyReportSnapshots,
	moveReportSnapshot,
	removeReportSnapshot,
	renameReportSnapshot,
	saveStudyReportSnapshots,
	toggleReportSnapshotIncluded,
	type CbctReportShotItem,
	type ReportShotViewport,
} from "../mpr/exports/cbctReportSnapshots";
import type { StudioMode } from "../mpr/cbctStudioTypes";
import { getDefaultViewportTransforms, resolveViewportWindow } from "../mpr/cbctStudioTypes";
import { CbctNerveTracingHud } from "../CbctNerveTracingHud";
import { useCbctSliceRenderer } from "../mpr/useCbctSliceRenderer";
import { useCbctInteractionHandlers } from "../mpr/useCbctInteractionHandlers";
import { useCbctDicomLoader } from "../mpr/useCbctDicomLoader";
import { useCbctClipboardSnapshot } from "../mpr/useCbctClipboardSnapshot";
import { CLINICAL_RADIOLOGY_PRESETS, type DoctorCbctDefaultSettings } from "../cbctLutMath";
import { computeAdaptiveTissueLevels } from "../mpr/cbctHistogramLevels";
import { computeOraxisDensityPresets } from "../mpr/windowPanel";
import { getSharedCbctGlContext } from "../mpr/webgl/CbctVolumeGlContext";
import type { DentalLabOrderData } from "../../lab/DentalLabStudioModal";
import type { useCbctStudioModalState } from "./useCbctStudioModalState";
import type { RadiologyStudy } from "../types";
import type { TreatmentPlanItem } from "../../treatment-plans/types";
import { useCbctStudioLifecycle } from "./useCbctStudioLifecycle";
import { useCbctStudioArchReconstruction } from "./useCbctStudioArchReconstruction";
import { useCbctStudioHotkeys } from "./useCbctStudioHotkeys";
import { useCbctPlanningMarkupSync } from "./useCbctPlanningMarkupSync";
import {
	resolvePanoTroughPresetFromThickness,
	useCbctStudioViewerPersistence,
} from "./useCbctStudioViewerPersistence";
import type { PanoTroughPreset } from "./useCbctStudioModalState";
import type { PanoTiltMode } from "../mpr/panoramic/CbctPanoramicCurvePanel";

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

export interface UseCbctStudioControllerProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly study?: RadiologyStudy | null | undefined;
	readonly studyIdForPersistence?: string | null | undefined;
	readonly studySeriesUidForPersistence?: string | null | undefined;
	readonly patientName?: string | undefined;
	readonly patientId?: string | undefined;
	readonly initialStudioMode?: StudioMode | undefined;
	readonly onApplyToDiary?: ((diaryText: string) => void) | undefined;
	readonly onApplyToDiary043?: ((diaryText: string) => void) | undefined;
	readonly onApplyToPlan?: ((item: TreatmentPlanItem) => void) | undefined;
	readonly initialVolume?: CbctVoxelVolume | null | undefined;
	readonly initialImageIds?: readonly string[] | undefined;
	readonly autoLoadDemo?: boolean | undefined;
	readonly state: ReturnType<typeof useCbctStudioModalState>;
	readonly modalContainerRef: React.RefObject<HTMLDivElement | null>;
	readonly clinicTimezone?: string | null | undefined;
}

function parseGlColorMapMode(mode: string): "grayscale" | "bone_density" | "endo" | "inverted" {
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

export function resolveAdaptivePresetWindow(
	presetId: string,
	volume: CbctVoxelVolume | null | undefined,
): { readonly windowWidth: number; readonly windowLevel: number; readonly label: string; readonly slabThicknessMm: number; readonly slabMode: "single" | "average" | "mip" | "minip" | "sum"; readonly panoThicknessMm: number } | null {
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

export function useCbctStudioController({
	isOpen,
	onClose,
	study,
	studyIdForPersistence,
	studySeriesUidForPersistence,
	patientName,
	patientId,
	initialStudioMode,
	onApplyToDiary,
	onApplyToDiary043,
	onApplyToPlan,
	initialVolume,
	initialImageIds,
	autoLoadDemo,
	state,
	modalContainerRef,
	clinicTimezone: clinicTimezoneProp,
}: UseCbctStudioControllerProps) {
	const storeClinicTimezone = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.timezone);
	const resolvedClinicTimezone = clinicTimezoneProp ?? storeClinicTimezone ?? undefined;
	const effectiveApplyToDiary = onApplyToDiary ?? onApplyToDiary043;
	const [isLabOrderModalOpen, setIsLabOrderModalOpen] = useState<boolean>(false);
	const [labOrderDraft, setLabOrderDraft] = useState<DentalLabOrderData | null>(null);
	const shotScopeKey = `${patientId ?? ""}|${studySeriesUidForPersistence ?? studyIdForPersistence ?? study?.id ?? "default"}`;
	const [reportShots, setReportShots] = useState<readonly CbctReportShotItem[]>(() =>
		loadStudyReportSnapshots(shotScopeKey),
	);

	useEffect(() => {
		setReportShots(loadStudyReportSnapshots(shotScopeKey));
	}, [shotScopeKey]);

	const updateReportShots = useCallback(
		(updater: (prev: readonly CbctReportShotItem[]) => readonly CbctReportShotItem[]) => {
			setReportShots((prev) => {
				const next = updater(prev);
				saveStudyReportSnapshots(shotScopeKey, next);
				return next;
			});
		},
		[shotScopeKey],
	);

	const handleCaptureReportShot = useCallback(() => {
		const viewport: ReportShotViewport =
			state.studioMode === "volume3d"
				? "volume3d"
				: state.activeViewport === "axial" ||
						state.activeViewport === "coronal" ||
						state.activeViewport === "sagittal" ||
						state.activeViewport === "panoramic" ||
						state.activeViewport === "cross_section"
					? state.activeViewport
					: "cross_section";
		const dataUrl = captureViewportShotDataUrl({
			viewport,
			axialBaseCanvasRef: state.axialBaseCanvasRef,
			axialOverlayCanvasRef: state.axialOverlayCanvasRef,
			coronalBaseCanvasRef: state.coronalBaseCanvasRef,
			coronalOverlayCanvasRef: state.coronalOverlayCanvasRef,
			sagittalBaseCanvasRef: state.sagittalBaseCanvasRef,
			sagittalOverlayCanvasRef: state.sagittalOverlayCanvasRef,
			panoBaseCanvasRef: state.panoBaseCanvasRef,
			panoOverlayCanvasRef: state.panoOverlayCanvasRef,
			crossSectionBaseCanvasRef: state.crossSectionBaseCanvasRef,
			crossSectionOverlayCanvasRef: state.crossSectionOverlayCanvasRef,
		});
		if (!dataUrl) {
			showToast("Не удалось сохранить кадр: откройте снимок КЛКТ и попробуйте снова", "warning");
			return;
		}
		const result = addReportSnapshot(reportShots, {
			viewport,
			dataUrl,
			toothFdi: state.activeCrossSection?.nearestToothFdi ?? null,
		});
		if (!result.ok) {
			showToast(result.messageRu || "Не удалось добавить кадр в отчёт", "warning");
			return;
		}
		setReportShots(result.shots);
		saveStudyReportSnapshots(shotScopeKey, result.shots);
		showToast(`Кадр добавлен в отчёт А4 (${result.shots.length})`, "success", 2800);
	}, [
		reportShots,
		shotScopeKey,
		state.studioMode,
		state.activeViewport,
		state.activeCrossSection?.nearestToothFdi,
		state.axialBaseCanvasRef,
		state.axialOverlayCanvasRef,
		state.coronalBaseCanvasRef,
		state.coronalOverlayCanvasRef,
		state.sagittalBaseCanvasRef,
		state.sagittalOverlayCanvasRef,
		state.panoBaseCanvasRef,
		state.panoOverlayCanvasRef,
		state.crossSectionBaseCanvasRef,
		state.crossSectionOverlayCanvasRef,
	]);

	const handleRenameReportShot = useCallback(
		(id: string, nextLabel: string) => {
			updateReportShots((prev) => renameReportSnapshot(prev, id, nextLabel));
		},
		[updateReportShots],
	);

	const handleRemoveReportShot = useCallback(
		(id: string) => {
			updateReportShots((prev) => removeReportSnapshot(prev, id));
		},
		[updateReportShots],
	);

	const handleToggleReportShotIncluded = useCallback(
		(id: string) => {
			updateReportShots((prev) => toggleReportSnapshotIncluded(prev, id));
		},
		[updateReportShots],
	);

	const handleMoveReportShot = useCallback(
		(id: string, direction: "up" | "down") => {
			updateReportShots((prev) => moveReportSnapshot(prev, id, direction));
		},
		[updateReportShots],
	);

	const handleOpenLabOrder = useCallback((draft: DentalLabOrderData) => {
		setLabOrderDraft(draft);
		setIsLabOrderModalOpen(true);
	}, []);

	const handleToggleMaximize = useCallback((type: CbctViewportType) => {
		state.setMaximizedViewport((prev) => (prev === type ? null : type));
	}, [state]);

	const focusEndoToothRoi = useCallback((toothFdi?: number | string) => {
		const vol = state.volume;
		const fdiStr = toothFdi !== undefined ? String(toothFdi) : (state.activeCrossSection?.nearestToothFdi ?? state.archCurve.anchors[Math.floor(state.archCurve.anchors.length / 2)]?.toothFdi);
		const anchor = fdiStr ? state.archCurve.anchors.find((a) => a.toothFdi === fdiStr) : state.archCurve.anchors[0];
		const targetZ = anchor?.zMm ?? state.archCurve.centerZMm ?? state.crosshairMm.z;
		const nextCrosshair = anchor
			? { x: anchor.positionMm.x, y: anchor.positionMm.y, z: targetZ }
			: state.crosshairMm;
		if (anchor) {
			state.setCrosshairMm(nextCrosshair);
		}
		if (!vol || vol.isDisposed) return;

		const spX = vol.spacingMm.x || 0.25;
		const spY = vol.spacingMm.y || 0.25;
		const spZ = vol.spacingMm.z || 0.25;
		let vx = (nextCrosshair.x - vol.originMm.x) / spX;
		let vy = (nextCrosshair.y - vol.originMm.y) / spY;
		let vz = (nextCrosshair.z - vol.originMm.z) / spZ;

		const axW = vol.dimensions.width;
		const axH = vol.dimensions.height;
		const axD = vol.dimensions.depth;

		// Snap (vx, vy) locally within +/-5 mm onto peak dentin/bone density so root stays dead-center
		if (vol.data && !vol.isDisposed && axW > 0 && axH > 0 && axD > 0) {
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
						const hu = vol.data[zBase + iy * axW + ix] ?? -1000;
						if (hu >= 900) {
							const w = Math.min(3200, hu) - 800;
							sumW += w;
							sumWx += w * ix;
							sumWy += w * iy;
						}
					}
				}
			}
			if (sumW > 0) {
				vx = sumWx / sumW;
				vy = sumWy / sumW;
				const snappedX = Number((vol.originMm.x + vx * spX).toFixed(2));
				const snappedY = Number((vol.originMm.y + vy * spY).toFixed(2));
				state.setCrosshairMm({ x: snappedX, y: snappedY, z: nextCrosshair.z });
			}
		}

		const corW = vol.dimensions.width;
		const corH = Math.max(1, Math.round((vol.dimensions.depth * spZ) / spX));
		const sagW = vol.dimensions.height;
		const sagH = Math.max(1, Math.round((vol.dimensions.depth * spZ) / spY));

		const corSy = Math.max(0, Math.min(corH - 1, corH - 1 - (vz * spZ) / spX));
		const sagSy = Math.max(0, Math.min(sagH - 1, sagH - 1 - (vz * spZ) / spY));
		const roiZoom = 3.2;
		const clampPan = (rawPan: number, dim: number) =>
			Math.max(dim * (1 - roiZoom), Math.min(0, rawPan));

		state.setTransforms((prev) => ({
			...prev,
			axial: {
				zoom: roiZoom,
				panX: clampPan(axW * 0.5 - vx * roiZoom, axW),
				panY: clampPan(axH * 0.5 - vy * roiZoom, axH),
			},
			coronal: {
				zoom: roiZoom,
				panX: clampPan(corW * 0.5 - vx * roiZoom, corW),
				panY: clampPan(corH * 0.5 - corSy * roiZoom, corH),
			},
			sagittal: {
				zoom: roiZoom,
				panX: clampPan(sagW * 0.5 - vy * roiZoom, sagW),
				panY: clampPan(sagH * 0.5 - sagSy * roiZoom, sagH),
			},
		}));
	}, [state]);

	const handleSelectStudioMode = useCallback((mode: StudioMode) => {
		const prevMode = state.studioMode;
		state.setStudioMode(mode);
		const isDesktop = typeof window === "undefined" || window.innerWidth >= 768;
		if (mode === "panoramic") {
			state.setShowDentalArch(true);
			state.setIsSidebarOpen(false);
			state.setMobileActiveTab("panoramic");
		} else if (mode === "implant") {
			if (isDesktop) state.setIsSidebarOpen(true);
			state.setMobileActiveTab("planner");
		} else if (mode === "endo") {
			if (isDesktop) state.setIsSidebarOpen(true);
			state.setMobileActiveTab("endo");
			const endoPreset = CLINICAL_RADIOLOGY_PRESETS.find((pr) => pr.id === "endo");
			if (endoPreset) {
				state.setActivePreset("endo");
				state.setWindowWidth(endoPreset.windowWidth);
				state.setWindowLevel(endoPreset.windowLevel);
			}
			state.setSharpenAmount(0.75);
			focusEndoToothRoi();
		} else if (mode === "volume3d") {
			state.setIsSidebarOpen(false);
			state.setMaximizedViewport(null);
			state.setMobileActiveTab("volume3d");
		} else if (mode === "trg") {
			state.setShowDentalArch(false);
			state.setIsSidebarOpen(false);
			state.setMaximizedViewport(null);
			state.setMobileActiveTab("trg");
		} else if (mode === "diagnostic") {
			state.setShowDentalArch(false);
			state.setIsSidebarOpen(false);
			state.setMobileActiveTab("axial");
			if (prevMode === "endo") {
				state.setTransforms(getDefaultViewportTransforms());
			}
		}
	}, [state, focusEndoToothRoi]);

	const {
		handleAutoDetectArch,
		handleDrawArch,
		handleAddDrawArchPoint,
		handleFinishDrawArch,
		handleCancelDrawArch,
		handleClearArch,
		handleSwitchJaw,
		handleAlignOcclusalHorizon,
		handleGenerateShiftedPanoramicLayers,
	} = useCbctStudioArchReconstruction({
		isOpen,
		state,
		onSelectStudioMode: handleSelectStudioMode,
	});

	const clipboardSnapshot = useCbctClipboardSnapshot({
		activeViewport: state.activeViewport,
		patientDisplayName: state.patientDisplayName,
		clinicTimezone: resolvedClinicTimezone,
		crossSectionBaseCanvasRef: state.crossSectionBaseCanvasRef,
		crossSectionOverlayCanvasRef: state.crossSectionOverlayCanvasRef,
		panoBaseCanvasRef: state.panoBaseCanvasRef,
		panoOverlayCanvasRef: state.panoOverlayCanvasRef,
		axialBaseCanvasRef: state.axialBaseCanvasRef,
		axialOverlayCanvasRef: state.axialOverlayCanvasRef,
		coronalBaseCanvasRef: state.coronalBaseCanvasRef,
		coronalOverlayCanvasRef: state.coronalOverlayCanvasRef,
		sagittalBaseCanvasRef: state.sagittalBaseCanvasRef,
		sagittalOverlayCanvasRef: state.sagittalOverlayCanvasRef,
		isEnabled: isOpen,
	});

	const handleResetAll = useCallback(() => {
		applyCbctStudioResetAll(state);
		showToast("Виджеты и проекции КТ сброшены", "info");
	}, [state]);

	const handleFullResetViewport = useCallback((viewport: CbctViewportType) => {
		state.setTransforms((prev) => ({ ...prev, [viewport]: { ...DEFAULT_VIEWPORT_TRANSFORM } }));
		showToast(`Масштаб ${viewport} сброшен`, "info");
	}, [state]);

	const handleClearRulers = useCallback((plane?: CbctViewportType) => {
		state.setRulers((prev) => (plane ? prev.filter((r) => r.plane !== plane) : []));
		showToast(plane ? `Замеры ${plane} очищены` : "Все экранные замеры очищены", "info");
	}, [state]);

	const handleClearAngles = useCallback((plane?: CbctViewportType) => {
		state.setAngles((prev) => (plane ? prev.filter((a) => a.plane !== plane) : []));
		showToast(plane ? `Замеры углов ${plane} очищены` : "Все замеры углов очищены", "info");
	}, [state]);

	const handleSelectQuickWlPreset = useCallback((preset: { windowWidth: number; windowLevel: number }) => {
		state.setScopedWindowWidth(preset.windowWidth);
		state.setScopedWindowLevel(preset.windowLevel);
	}, [state]);

	const dicomLoader = useCbctDicomLoader({
		jawType: state.jawType,
		resolvedPatientName: state.patientDisplayName,
		setVolume: state.setVolume,
		setLoadedSliceCount: state.setLoadedSliceCount,
		setPatientDisplayName: state.setPatientDisplayName,
		setWindowWidth: state.setWindowWidth,
		setWindowLevel: state.setWindowLevel,
		setArchCurve: state.setArchCurve,
		setShowDentalArch: state.setShowDentalArch,
		setCrosshairMm: state.setCrosshairMm,
	});

	useEffect(() => {
		if (isOpen && !state.volume && initialImageIds && initialImageIds.length > 0) {
			dicomLoader.handleLoadImageIds(initialImageIds);
		}
	}, [isOpen, state.volume, initialImageIds, dicomLoader.handleLoadImageIds]);

	const { flushViewerState, lastSavedAtIso } = useCbctStudioViewerPersistence({
		isOpen,
		study,
		studyIdOverride: studyIdForPersistence,
		studySeriesUidOverride: studySeriesUidForPersistence,
		patientId,
		initialStudioMode,
		state,
	});

	useCbctPlanningMarkupSync({
		isOpen,
		patientId,
		study,
		studyIdOverride: studyIdForPersistence,
		studySeriesUidOverride: studySeriesUidForPersistence,
		state,
	});

	const { handleCloseStudio: handleCloseStudioBase, handleOpenPopoutWindow } = useCbctStudioLifecycle({
		isOpen,
		onClose,
		study,
		patientName,
		patientId,
		initialVolume,
		autoLoadDemo,
		state,
		modalContainerRef,
		handleLoadDemoVolume: dicomLoader.handleLoadDemoVolume,
		onAbortDicomLoad: dicomLoader.abortLoad,
	});

	const handleCloseStudio = useCallback(() => {
		flushViewerState();
		handleCloseStudioBase();
	}, [flushViewerState, handleCloseStudioBase]);

	const { handleToggleUnsharp } = useCbctStudioHotkeys({
		isOpen,
		state,
		onToggleMaximize: handleToggleMaximize,
		onFullResetViewport: handleFullResetViewport,
		onCancelDrawArch: handleCancelDrawArch,
		onCloseStudio: handleCloseStudio,
	});

	const interactions = useCbctInteractionHandlers({
		volume: state.volume,
		crosshairMm: state.crosshairMm,
		setCrosshairMm: state.setCrosshairMm,
		obliqueAngles: state.obliqueAngles,
		setObliqueAngles: state.setObliqueAngles,
		activeTool: state.activeTool,
		studioMode: state.studioMode,
		windowWidth: state.activeWindowWidth,
		setWindowWidth: state.setScopedWindowWidth,
		windowLevel: state.activeWindowLevel,
		setWindowLevel: state.setScopedWindowLevel,
		transforms: state.transforms,
		setTransforms: state.setTransforms,
		rulers: state.rulers,
		setRulers: state.setRulers,
		activeRuler: state.activeRuler,
		setActiveRuler: state.setActiveRuler,
		angles: state.angles,
		setAngles: state.setAngles,
		activeAngle: state.activeAngle,
		setActiveAngle: state.setActiveAngle,
		areaMeasurements: state.areaMeasurements,
		setAreaMeasurements: state.setAreaMeasurements,
		activeArea: state.activeArea,
		setActiveArea: state.setActiveArea,
		arrowAnnotations: state.arrowAnnotations,
		setArrowAnnotations: state.setArrowAnnotations,
		activeArrow: state.activeArrow,
		setActiveArrow: state.setActiveArrow,
		setPendingArrowDraft: state.setPendingArrowDraft,
		probeMarkers: state.probeMarkers,
		setProbeMarkers: state.setProbeMarkers,
		activeProbe: state.activeProbe,
		setActiveProbe: state.setActiveProbe,
		selectedMeasurement: state.selectedMeasurement,
		setSelectedMeasurement: state.setSelectedMeasurement,
		hoveredMeasurementHandle: state.hoveredMeasurementHandle,
		setHoveredMeasurementHandle: state.setHoveredMeasurementHandle,
		draggingMeasurementHandle: state.draggingMeasurementHandle,
		setDraggingMeasurementHandle: state.setDraggingMeasurementHandle,
		nervePoints: state.nervePoints,
		setNervePoints: state.setNervePoints,
		selectedNerveNodeIdx: state.selectedNerveNodeIdx,
		setSelectedNerveNodeIdx: state.setSelectedNerveNodeIdx,
		showDentalArch: state.showDentalArch,
		archCurve: state.archCurve,
		setArchCurve: state.setArchCurve,
		panoramicData: state.panoramicData,
		crossSections: state.crossSections,
		activeCrossSection: state.activeCrossSection,
		activeCrossSectionIdx: state.activeCrossSectionIdx,
		setActiveCrossSectionIdx: state.setActiveCrossSectionIdx,
		currentImplantSpec: state.currentImplantSpec,
		implantEntryXOffsetMm: state.implantEntryXOffsetMm,
		setImplantEntryXOffsetMm: state.setImplantEntryXOffsetMm,
		implantEntryDepthMm: state.implantEntryDepthMm,
		setImplantEntryDepthMm: state.setImplantEntryDepthMm,
		implantAngulationDeg: state.implantAngulationDeg,
		setImplantAngulationDeg: state.setImplantAngulationDeg,
		hoveredImplantPart: state.hoveredImplantPart,
		setHoveredImplantPart: state.setHoveredImplantPart,
		dragImplantPart: state.dragImplantPart,
		setDragImplantPart: state.setDragImplantPart,
		crossSectionDragStart: state.crossSectionDragStart,
		setCrossSectionDragStart: state.setCrossSectionDragStart,
		handleToggleMaximize,
		panoCanvasRef: state.panoBaseCanvasRef,
		crossSectionCanvasRef: state.crossSectionBaseCanvasRef,
		axialCanvasRef: state.axialBaseCanvasRef,
		coronalCanvasRef: state.coronalBaseCanvasRef,
		sagittalCanvasRef: state.sagittalBaseCanvasRef,
		jawType: state.jawType,
		onSwitchJaw: handleSwitchJaw,
		archControlMode: state.archControlMode,
		setIsDraggingArchCurve: state.setIsDraggingArchCurve,
		panoTroughPreset: state.panoTroughPreset,
		isDrawingArch: state.isDrawingArch,
		onAddDrawArchPoint: handleAddDrawArchPoint,
		onFinishDrawArch: handleFinishDrawArch,
		onCommitImplantPoseSnapshot: () => state.commitHistorySnapshot(),
	});

	useCbctSliceRenderer({
		isOpen,
		volume: state.volume,
		crosshairMm: state.crosshairMm,
		obliqueAngles: state.obliqueAngles,
		windowWidth: state.windowWidth,
		windowLevel: state.windowLevel,
		viewportWindowOverrides: state.viewportWindowOverrides,
		invertColors: state.invertColors,
		colorMap: state.colorMap,
		sharpenAmount: state.sharpenAmount,
		quality: {
			gamma: state.gamma,
			denoiseAmount: state.denoiseAmount,
			metalArtifactReduction: state.metalArtifactReduction,
		},
		slabMode: state.slabMode,
		slabThicknessMm: state.slabThicknessMm,
		transforms: state.transforms,
		maximizedViewport: state.maximizedViewport,
		viewLayout: state.viewLayout,
		layoutBurstCount: 0,
		activeTool: state.activeTool,
		studioMode: state.studioMode,
		mobileActiveTab: state.mobileActiveTab,
		rulers: state.rulers,
		activeRuler: state.activeRuler,
		angles: state.angles,
		activeAngle: state.activeAngle,
		areaMeasurements: state.areaMeasurements,
		activeArea: state.activeArea,
		arrowAnnotations: state.arrowAnnotations,
		activeArrow: state.activeArrow,
		probeMarkers: state.probeMarkers,
		activeProbe: state.activeProbe,
		selectedMeasurement: state.selectedMeasurement,
		hoveredMeasurementHandle: state.hoveredMeasurementHandle,
		draggingMeasurementHandle: state.draggingMeasurementHandle,
		implant3DWorld: state.implant3DWorld,
		implants3DWorld: state.implants3DWorld,
		currentImplantPose: state.currentImplantPose,
		nerveAuditResult: state.nerveAuditResult,
		interpolatedNerve3D: state.interpolatedNerve3D,
		nervePoints: state.nervePoints,
		nerveTotalLengthMm: state.nerveTotalLengthMm,
		selectedNerveNodeIdx: state.selectedNerveNodeIdx,
		activeRotationHandle: interactions.activeRotationHandle,
		hoveredHandle: interactions.hoveredHandle,
		showDentalArch: state.showDentalArch,
		showEdgeRulers: state.showEdgeRulers,
		hoveredViewport: state.hoveredViewport,
		archCurve: state.archCurve,
		activeCrossSection: state.activeCrossSection,
		currentImplantSpec: state.currentImplantSpec,
		selectedArchAnchorIdx: null,
		hoveredArchAnchorIdx: interactions.hoveredArchAnchorIdx,
		isDraggingArchAnchor: interactions.isDraggingArchAnchor,
		panoramicData: state.panoramicData,
		crossSections: state.crossSections,
		activeCrossSectionIdx: state.activeCrossSectionIdx,
		currentCanal: state.currentCanal,
		hoveredImplantPart: state.hoveredImplantPart,
		dragImplantPart: state.dragImplantPart,
		archControlMode: state.archControlMode,
		prosthetic: {
			showVirtualCrown: state.showVirtualCrown,
			crownHeightMm: 8.5,
			abutmentAngleDeg: state.abutmentAngleDeg,
			mesioDistalDeg: state.implantMesioDistalDeg,
		},
		ghostCorrection: state.positionCriticReport?.ghostCorrection && state.activePlannedImplant
			? {
					buccoLingualDeg: state.positionCriticReport.ghostCorrection.suggestedBuccoLingualDeg,
					mesioDistalDeg: state.positionCriticReport.ghostCorrection.suggestedMesioDistalDeg,
					abutmentAngleDeg: state.positionCriticReport.ghostCorrection.suggestedAbutmentAngleDeg,
					dzMm: state.positionCriticReport.ghostCorrection.suggestedPlatformWorldMm[2] - state.activePlannedImplant.platformWorldMm[2],
			  }
			: null,
		axialBaseCanvasRef: state.axialBaseCanvasRef,
		axialOverlayCanvasRef: state.axialOverlayCanvasRef,
		coronalBaseCanvasRef: state.coronalBaseCanvasRef,
		coronalOverlayCanvasRef: state.coronalOverlayCanvasRef,
		sagittalBaseCanvasRef: state.sagittalBaseCanvasRef,
		sagittalOverlayCanvasRef: state.sagittalOverlayCanvasRef,
		panoBaseCanvasRef: state.panoBaseCanvasRef,
		panoOverlayCanvasRef: state.panoOverlayCanvasRef,
		crossSectionBaseCanvasRef: state.crossSectionBaseCanvasRef,
		crossSectionOverlayCanvasRef: state.crossSectionOverlayCanvasRef,
	});

	const handleChangeColorMap = useCallback((mode: string) => {
		state.setColorMap(mode);
		try {
			getSharedCbctGlContext().setColorMap(parseGlColorMapMode(mode));
		} catch (err: unknown) {
			clientLogger.debug("[useCbctStudioController] Shared GL setColorMap skipped", err, {
				module: "useCbctStudioController",
			});
		}
	}, [state]);

	const handleChangeSharpenAmount = useCallback((amount: number) => {
		const clamped = Math.max(0, Math.min(1, Number(amount.toFixed(2))));
		state.setSharpenAmount(clamped);
		state.setIsUnsharpActive(clamped > 0.05);
		try {
			getSharedCbctGlContext().setSharpenAmount(clamped);
		} catch (err: unknown) {
			clientLogger.debug("[useCbctStudioController] Shared GL setSharpenAmount skipped", err, {
				module: "useCbctStudioController",
			});
		}
	}, [state]);

	const handleApplyDoctorSettings = useCallback((saved: DoctorCbctDefaultSettings) => {
		state.setWindowWidth(saved.windowWidth);
		state.setWindowLevel(saved.windowLevel);
		if (typeof saved.gamma === "number" && Number.isFinite(saved.gamma)) {
			state.setGamma(Math.max(0.4, Math.min(2.4, saved.gamma)));
		}
		if (saved.colorMap) handleChangeColorMap(saved.colorMap);
		if (typeof saved.sharpenAmount === "number") handleChangeSharpenAmount(saved.sharpenAmount);
		if (saved.defaultPreset) state.setActivePreset(saved.defaultPreset);
		state.setPanoThicknessMm(saved.panoThicknessMm);
		state.setPanoTroughPreset(resolvePanoTroughPresetFromThickness(saved.panoThicknessMm));
		state.setSlabThicknessMm(saved.mprThicknessMm);
		if (saved.crossSectionStepMm) state.setCrossSectionStepMm(saved.crossSectionStepMm);
		showToast("Настройки КТ применены и сохранены", "success");
	}, [state, handleChangeColorMap, handleChangeSharpenAmount]);

	const handleSelectPreset = useCallback((p: string) => {
		state.setActivePreset(p);
		const adaptive = resolveAdaptivePresetWindow(p, state.volume);
		const clinical = CLINICAL_RADIOLOGY_PRESETS.find((pr) => pr.id === p);
		if (adaptive) {
			if (state.windowScope === "active") {
				state.setScopedWindowWidth(adaptive.windowWidth);
				state.setScopedWindowLevel(adaptive.windowLevel);
			} else {
				state.setViewportWindowOverrides(null);
				state.setWindowWidth(adaptive.windowWidth);
				state.setWindowLevel(adaptive.windowLevel);
			}
			state.setSlabThicknessMm(adaptive.slabThicknessMm);
			state.setSlabMode(adaptive.slabMode);
			state.setManualPanoThicknessMm(adaptive.panoThicknessMm);
			if (clinical) {
				state.setPanoProjectionMode(clinical.panoProjectionMode);
			}
			if (p === "endo") handleChangeSharpenAmount(0.75);
			showToast(`Пресет: ${adaptive.label}`, "info");
			return;
		}
		if (clinical) {
			if (state.windowScope === "active") {
				state.setScopedWindowWidth(clinical.windowWidth);
				state.setScopedWindowLevel(clinical.windowLevel);
			} else {
				state.setViewportWindowOverrides(null);
				state.setWindowWidth(clinical.windowWidth);
				state.setWindowLevel(clinical.windowLevel);
			}
			state.setSlabThicknessMm(clinical.slabThicknessMm);
			state.setSlabMode(clinical.slabMode);
			state.setManualPanoThicknessMm(clinical.panoThicknessMm);
			state.setPanoProjectionMode(clinical.panoProjectionMode);
			if (p === "endo") handleChangeSharpenAmount(0.75);
			showToast(`Пресет: ${clinical.label}`, "info");
			return;
		}
		const preset = CBCT_HOUNSFIELD_PRESETS.find((pr) => pr.id === p);
		if (preset) {
			state.setScopedWindowWidth(preset.windowWidth);
			state.setScopedWindowLevel(preset.windowLevel);
		}
	}, [state, handleChangeSharpenAmount]);

	const handleSelectClinicalPreset = useCallback((presetId: string) => {
		handleSelectPreset(presetId);
	}, [handleSelectPreset]);

	const {
		isAnonymized,
		handleExportToPlan: handleImplantExportToPlan,
		handleExportToSchedule,
		handleExportToEmr: handleImplantExportToEmr,
		handleExportCbctToFinance,
		handleExportToLab,
		handleExportPdfReport,
	} = useCbctStudioExports({
		patientId,
		patientDisplayName: state.patientDisplayName,
		study,
		activeCrossSection: state.activeCrossSection,
		activeCaliper: state.activeCaliper,
		currentImplantSpec: state.currentImplantSpec,
		currentImplantPose: state.currentImplantPose,
		currentCanal: state.currentCanal,
		implantAngulationDeg: state.implantAngulationDeg,
		displayBoneClass: state.displayBoneClass,
		displayMeanHU: state.displayMeanHU,
		displayNerveClearanceMm: state.displayNerveClearanceMm,
		displayTorque: state.displayTorque,
		displayDrillingProtocol: state.displayDrillingProtocol,
		nerveAuditResult: state.nerveAuditResult,
		huSamplingResult: state.huSamplingResult,
		mischClassification: state.mischClassification,
		onApplyToPlan,
		onApplyToDiary043,
		onOpenLabOrder: handleOpenLabOrder,
		reportShots,
		clinicTimezone: resolvedClinicTimezone,
	});

	const handleExportToEmr = useCallback(() => {
		if (state.studioMode === "endo") {
			const toothFdi = resolveCbctEndoToothFdi({
				nearestToothFdi: state.activeCrossSection?.nearestToothFdi,
				targetToothFdi: state.currentImplantPose?.targetToothFdi,
				firstAnchorToothFdi: state.archCurve.anchors[0]?.toothFdi,
			});
			if (toothFdi === null) {
				showToast("Выберите зуб на КЛКТ перед переносом эндопротокола в медкарту", "warning");
				return;
			}

			const { clinicalData, report, canals } = getEndoClinicalDataForTooth(
				state.volume,
				toothFdi,
				state.archCurve,
			);

			let sliceDataUrl: string | null = null;
			try {
				if (state.crossSectionBaseCanvasRef?.current) {
					sliceDataUrl = state.crossSectionBaseCanvasRef.current.toDataURL("image/png");
				}
			} catch (err: unknown) {
				clientLogger.debug("[useCbctStudioController] Endo snapshot export skipped (canvas unavailable)", err, {
					module: "useCbctStudioController",
				});
			}

			const exported = exportEndoToDiary({
				patientId,
				patientDisplayName: patientName,
				toothFdi,
				clinicalData,
				report,
				canals,
				sliceDataUrl,
			});
			if (effectiveApplyToDiary) effectiveApplyToDiary(`${exported.statusLocalis}\n\n${exported.treatmentDescription}`);
			showToast(`Эндодонтический протокол 3D КЛКТ (зуб #${toothFdi}) перенесен в медицинскую карту`, "success");
			return;
		}
		handleImplantExportToEmr();
	}, [state.studioMode, state.activeCrossSection, state.currentImplantPose, state.volume, state.archCurve, state.crossSectionBaseCanvasRef, patientId, patientName, effectiveApplyToDiary, handleImplantExportToEmr]);

	const handleExportToPlan = useCallback(() => {
		if (state.studioMode === "endo") {
			const toothFdi = resolveCbctEndoToothFdi({
				nearestToothFdi: state.activeCrossSection?.nearestToothFdi,
				targetToothFdi: state.currentImplantPose?.targetToothFdi,
				firstAnchorToothFdi: state.archCurve.anchors[0]?.toothFdi,
			});
			if (toothFdi === null) {
				showToast("Выберите зуб на КЛКТ перед добавлением эндодонтии в план лечения", "warning");
				return;
			}

			const { clinicalData, report, canals } = getEndoClinicalDataForTooth(
				state.volume,
				toothFdi,
				state.archCurve,
			);

			let sliceDataUrl: string | null = null;
			try {
				if (state.crossSectionBaseCanvasRef?.current) {
					sliceDataUrl = state.crossSectionBaseCanvasRef.current.toDataURL("image/png");
				}
			} catch (err: unknown) {
				clientLogger.debug("[useCbctStudioController] Endo snapshot export skipped (canvas unavailable)", err, {
					module: "useCbctStudioController",
				});
			}

			const exportedItems = exportEndoToTreatmentPlan({
				patientId,
				patientDisplayName: patientName,
				toothFdi,
				clinicalData,
				report,
				canals,
				sliceDataUrl,
			});
			if (onApplyToPlan) exportedItems.forEach((it) => onApplyToPlan(it));
			showToast(`Эндодонтические услуги (зуб #${toothFdi}) добавлены в план лечения`, "success");
			return;
		}
		handleImplantExportToPlan();
	}, [state.studioMode, state.activeCrossSection, state.currentImplantPose, state.volume, state.archCurve, state.crossSectionBaseCanvasRef, patientId, patientName, onApplyToPlan, handleImplantExportToPlan]);

	const handleResetNerve = useCallback(() => {
		if (state.activeNerveSide === "right") state.setNervePoints([]);
		else state.setNervePoints([]);
		state.setSelectedNerveNodeIdx(null);
		showToast(`Трассировка (${state.activeNerveSide === "right" ? "Правый" : "Левый"} нерв) сброшена`, "info");
	}, [state]);

	const handleDeleteSelectedNode = useCallback(() => {
		if (state.selectedNerveNodeIdx === null) return;
		state.setNervePoints((prev) => prev.filter((_, idx) => idx !== state.selectedNerveNodeIdx));
		state.setSelectedNerveNodeIdx(null);
		showToast(`Узел нерва #${state.selectedNerveNodeIdx + 1} удален`, "info");
	}, [state]);

	const renderViewportOverlays = useCallback((viewport: CbctViewportType) => {
		if (viewport !== state.activeViewport) return null;
		const presetLabel = CLINICAL_RADIOLOGY_PRESETS.find((p) => p.id === state.activePreset)?.shortLabel ?? state.activePreset;
		const isOrthogonal = viewport === "axial" || viewport === "coronal" || viewport === "sagittal";
		const hudWin = isOrthogonal
			? resolveViewportWindow(viewport, state.windowWidth, state.windowLevel, state.viewportWindowOverrides)
			: { ww: state.windowWidth, wl: state.windowLevel };
		const hasViewportOverride = Boolean(isOrthogonal && state.viewportWindowOverrides?.[viewport]);
		return (
			<>
				<div
					className="absolute bottom-1.5 right-1.5 z-20 pointer-events-none px-1.5 py-0.5 rounded bg-black/70 border border-white/15 text-[11px] font-sans text-zinc-200 flex items-center gap-1.5 tabular-nums"
					data-testid="cbct-active-wl-hud"
					title={`Ширина ${hudWin.ww} · Уровень ${hudWin.wl}`}
				>
					<span className="text-sky-300 font-semibold">{presetLabel}</span>
					<span className="text-zinc-500">·</span>
					<span>Окно {hudWin.ww} / {hudWin.wl}</span>
					{hasViewportOverride && (
						<>
							<span className="text-zinc-500">·</span>
							<span className="text-amber-300 font-sans">Это окно</span>
						</>
					)}
				</div>
				<CbctNerveTracingHud
					activeTool={state.activeTool}
					activeSide={state.activeNerveSide}
					onSwitchSide={state.setActiveNerveSide}
					nervePoints={state.nervePoints}
					nerveTotalLengthMm={state.nerveTotalLengthMm}
					selectedNerveNodeIdx={state.selectedNerveNodeIdx}
					onResetNerve={handleResetNerve}
					onDeleteSelectedNode={handleDeleteSelectedNode}
				/>
			</>
		);
	}, [state, handleResetNerve, handleDeleteSelectedNode]);

	return {
		isLabOrderModalOpen, setIsLabOrderModalOpen,
		labOrderDraft,
		handleOpenLabOrder,
		handleToggleUnsharp,
		handleToggleMaximize,
		handleSelectStudioMode,
		focusEndoToothRoi,
		handleChangeColorMap,
		handleChangeSharpenAmount,
		handleApplyDoctorSettings,
		clipboardSnapshot,
		handleAutoDetectArch,
		handleDrawArch,
		handleClearArch,
		handleSwitchJaw,
		handleAlignOcclusalHorizon,
		handleGenerateShiftedPanoramicLayers,
		handleResetAll,
		handleFullResetViewport,
		handleClearRulers,
		handleClearAngles,
		handleSelectQuickWlPreset,
		dicomLoader,
		interactions,
		handleSelectPreset,
		handleSelectClinicalPreset,
		handleExportToEmr,
		handleExportToPlan,
		handleExportToSchedule,
		handleExportCbctToFinance,
		handleExportToLab,
		handleExportPdfReport,
		reportShots,
		isAnonymized,
		handleCaptureReportShot,
		handleRenameReportShot,
		handleRemoveReportShot,
		handleToggleReportShotIncluded,
		handleMoveReportShot,
		handleResetNerve,
		handleDeleteSelectedNode,
		renderViewportOverlays,
		handleOpenPopoutWindow,
		handleCloseStudio,
		lastSavedAtIso,
		resolvedClinicTimezone,
	};
}
