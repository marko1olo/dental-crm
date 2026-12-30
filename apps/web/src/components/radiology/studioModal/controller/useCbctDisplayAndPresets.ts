/**
 * useCbctDisplayAndPresets.ts — режимы студии, пресеты окна, резкость, цветовые карты,
 * сбросы замеров и управление узлами нерва (Layer 3).
 * Деструктурирует поля `state` в deps useCallback, исключая лишний пересчёт от нового объекта `state`.
 */

import { useCallback } from "react";
import type { CbctViewportType } from "../../cbctMprMath";
import { DEFAULT_VIEWPORT_TRANSFORM } from "../../cbctMprMath";
import { CLINICAL_RADIOLOGY_PRESETS, type DoctorCbctDefaultSettings } from "../../cbctLutMath";
import { getSharedCbctGlContext } from "../../mpr/webgl/CbctVolumeGlContext";
import { getDefaultViewportTransforms, type StudioMode } from "../../mpr/cbctStudioTypes";
import { showToast } from "../../../GlobalToast";
import { clientLogger } from "../../../../services/logging/clientLogger";
import type { useCbctStudioModalState } from "../useCbctStudioModalState";
import { resolvePanoTroughPresetFromThickness } from "../useCbctStudioViewerPersistence";
import {
	applyCbctStudioResetAll,
	computeEndoRoiFocusTarget,
	parseGlColorMapMode,
	resolvePresetApplicationPlan,
} from "./cbctControllerPureHelpers";

export interface UseCbctDisplayAndPresetsResult {
	readonly handleToggleMaximize: (type: CbctViewportType) => void;
	readonly focusEndoToothRoi: (toothFdi?: number | string) => void;
	readonly handleSelectStudioMode: (mode: StudioMode) => void;
	readonly handleChangeColorMap: (mode: string) => void;
	readonly handleChangeSharpenAmount: (amount: number) => void;
	readonly handleApplyDoctorSettings: (saved: DoctorCbctDefaultSettings) => void;
	readonly handleSelectPreset: (presetId: string) => void;
	readonly handleSelectClinicalPreset: (presetId: string) => void;
	readonly handleResetAll: () => void;
	readonly handleFullResetViewport: (viewport: CbctViewportType) => void;
	readonly handleClearRulers: (plane?: CbctViewportType) => void;
	readonly handleClearAngles: (plane?: CbctViewportType) => void;
	readonly handleSelectQuickWlPreset: (preset: { windowWidth: number; windowLevel: number }) => void;
	readonly handleResetNerve: () => void;
	readonly handleDeleteSelectedNode: () => void;
}

export function useCbctDisplayAndPresets(
	state: ReturnType<typeof useCbctStudioModalState>,
): UseCbctDisplayAndPresetsResult {
	const {
		volume,
		doctorDefaults,
		studioMode,
		windowScope,
		archCurve,
		activeCrossSection,
		crosshairMm,
		activeNerveSide,
		selectedNerveNodeIdx,
		setMaximizedViewport,
		setCrosshairMm,
		setObliqueAngles,
		setTransforms,
		setRulers,
		setAngles,
		setAreaMeasurements,
		setActiveArea,
		setArrowAnnotations,
		setActiveArrow,
		setPendingArrowDraft,
		setProbeMarkers,
		setActiveTool,
		setSelectedMeasurement,
		setWindowWidth,
		setWindowLevel,
		setWindowScope,
		setViewportWindowOverrides,
		setScopedWindowWidth,
		setScopedWindowLevel,
		setSlabMode,
		setSlabThicknessMm,
		setPanoThicknessMm,
		setManualPanoThicknessMm,
		setPanoTroughPreset,
		setPanoProjectionMode,
		setPanoTiltMode,
		setPanoSharpnessAmount,
		setPanoHeightMm,
		setPanoLayerOffsetMm,
		setActivePreset,
		setGamma,
		setDenoiseAmount,
		setMetalArtifactReduction,
		setStudioMode,
		setShowDentalArch,
		setIsSidebarOpen,
		setMobileActiveTab,
		setSharpenAmount,
		setIsUnsharpActive,
		setColorMap,
		setCrossSectionStepMm,
		setNervePoints,
		setSelectedNerveNodeIdx,
	} = state;

	const nearestToothFdi = activeCrossSection?.nearestToothFdi;

	const handleToggleMaximize = useCallback(
		(type: CbctViewportType) => {
			setMaximizedViewport((prev) => (prev === type ? null : type));
		},
		[setMaximizedViewport],
	);

	const focusEndoToothRoi = useCallback(
		(toothFdi?: number | string) => {
			const target = computeEndoRoiFocusTarget({
				volume,
				toothFdi,
				nearestToothFdi,
				archCurve,
				crosshairMm,
			});
			if (target.initialCrosshair) {
				setCrosshairMm(target.initialCrosshair);
			}
			if (target.snappedCrosshair) {
				setCrosshairMm(target.snappedCrosshair);
			}
			const nextTransforms = target.transforms;
			if (nextTransforms) {
				setTransforms((prev) => ({
					...prev,
					axial: nextTransforms.axial,
					coronal: nextTransforms.coronal,
					sagittal: nextTransforms.sagittal,
				}));
			}
		},
		[volume, nearestToothFdi, archCurve, crosshairMm, setCrosshairMm, setTransforms],
	);

	const handleSelectStudioMode = useCallback(
		(mode: StudioMode) => {
			const prevMode = studioMode;
			setStudioMode(mode);
			const isDesktop = typeof window === "undefined" || window.innerWidth >= 768;
			if (mode === "panoramic") {
				setShowDentalArch(true);
				setIsSidebarOpen(false);
				setMobileActiveTab("panoramic");
			} else if (mode === "implant") {
				if (isDesktop) setIsSidebarOpen(true);
				setMobileActiveTab("planner");
			} else if (mode === "endo") {
				if (isDesktop) setIsSidebarOpen(true);
				setMobileActiveTab("endo");
				const endoPreset = CLINICAL_RADIOLOGY_PRESETS.find((pr) => pr.id === "endo");
				if (endoPreset) {
					setActivePreset("endo");
					setWindowWidth(endoPreset.windowWidth);
					setWindowLevel(endoPreset.windowLevel);
				}
				setSharpenAmount(0.75);
				focusEndoToothRoi();
			} else if (mode === "volume3d") {
				setIsSidebarOpen(false);
				setMaximizedViewport(null);
				setMobileActiveTab("volume3d");
			} else if (mode === "trg") {
				setShowDentalArch(false);
				setIsSidebarOpen(false);
				setMaximizedViewport(null);
				setMobileActiveTab("trg");
			} else if (mode === "diagnostic") {
				setShowDentalArch(false);
				setIsSidebarOpen(false);
				setMobileActiveTab("axial");
				if (prevMode === "endo") {
					setTransforms(getDefaultViewportTransforms());
				}
			}
		},
		[
			studioMode,
			setStudioMode,
			setShowDentalArch,
			setIsSidebarOpen,
			setMobileActiveTab,
			setActivePreset,
			setWindowWidth,
			setWindowLevel,
			setSharpenAmount,
			focusEndoToothRoi,
			setMaximizedViewport,
			setTransforms,
		],
	);

	const handleResetAll = useCallback(() => {
		applyCbctStudioResetAll({
			volume,
			doctorDefaults,
			setCrosshairMm,
			setObliqueAngles,
			setTransforms,
			setRulers,
			setAngles,
			setAreaMeasurements,
			setActiveArea,
			setArrowAnnotations,
			setActiveArrow,
			setPendingArrowDraft,
			setProbeMarkers,
			setActiveTool,
			setSelectedMeasurement,
			setWindowWidth,
			setWindowLevel,
			setWindowScope,
			setViewportWindowOverrides,
			setSlabMode,
			setSlabThicknessMm,
			setPanoThicknessMm,
			setPanoTroughPreset,
			setPanoProjectionMode,
			setPanoTiltMode,
			setPanoSharpnessAmount,
			setPanoHeightMm,
			setPanoLayerOffsetMm,
			setActivePreset,
			setGamma,
			setDenoiseAmount,
			setMetalArtifactReduction,
		});
		showToast("Виджеты и проекции КТ сброшены", "info");
	}, [
		volume,
		doctorDefaults,
		setCrosshairMm,
		setObliqueAngles,
		setTransforms,
		setRulers,
		setAngles,
		setAreaMeasurements,
		setActiveArea,
		setArrowAnnotations,
		setActiveArrow,
		setPendingArrowDraft,
		setProbeMarkers,
		setActiveTool,
		setSelectedMeasurement,
		setWindowWidth,
		setWindowLevel,
		setWindowScope,
		setViewportWindowOverrides,
		setSlabMode,
		setSlabThicknessMm,
		setPanoThicknessMm,
		setPanoTroughPreset,
		setPanoProjectionMode,
		setPanoTiltMode,
		setPanoSharpnessAmount,
		setPanoHeightMm,
		setPanoLayerOffsetMm,
		setActivePreset,
		setGamma,
		setDenoiseAmount,
		setMetalArtifactReduction,
	]);

	const handleFullResetViewport = useCallback(
		(viewport: CbctViewportType) => {
			setTransforms((prev) => ({ ...prev, [viewport]: { ...DEFAULT_VIEWPORT_TRANSFORM } }));
			showToast(`Масштаб ${viewport} сброшен`, "info");
		},
		[setTransforms],
	);

	const handleClearRulers = useCallback(
		(plane?: CbctViewportType) => {
			setRulers((prev) => (plane ? prev.filter((r) => r.plane !== plane) : []));
			showToast(plane ? `Замеры ${plane} очищены` : "Все экранные замеры очищены", "info");
		},
		[setRulers],
	);

	const handleClearAngles = useCallback(
		(plane?: CbctViewportType) => {
			setAngles((prev) => (plane ? prev.filter((a) => a.plane !== plane) : []));
			showToast(plane ? `Замеры углов ${plane} очищены` : "Все замеры углов очищены", "info");
		},
		[setAngles],
	);

	const handleSelectQuickWlPreset = useCallback(
		(preset: { windowWidth: number; windowLevel: number }) => {
			setScopedWindowWidth(preset.windowWidth);
			setScopedWindowLevel(preset.windowLevel);
		},
		[setScopedWindowWidth, setScopedWindowLevel],
	);

	const handleChangeColorMap = useCallback(
		(mode: string) => {
			setColorMap(mode);
			try {
				getSharedCbctGlContext().setColorMap(parseGlColorMapMode(mode));
			} catch (err: unknown) {
				clientLogger.debug("[useCbctStudioController] Shared GL setColorMap skipped", err, {
					module: "useCbctStudioController",
				});
			}
		},
		[setColorMap],
	);

	const handleChangeSharpenAmount = useCallback(
		(amount: number) => {
			const clamped = Math.max(0, Math.min(1, Number(amount.toFixed(2))));
			setSharpenAmount(clamped);
			setIsUnsharpActive(clamped > 0.05);
			try {
				getSharedCbctGlContext().setSharpenAmount(clamped);
			} catch (err: unknown) {
				clientLogger.debug("[useCbctStudioController] Shared GL setSharpenAmount skipped", err, {
					module: "useCbctStudioController",
				});
			}
		},
		[setSharpenAmount, setIsUnsharpActive],
	);

	const handleApplyDoctorSettings = useCallback(
		(saved: DoctorCbctDefaultSettings) => {
			setWindowWidth(saved.windowWidth);
			setWindowLevel(saved.windowLevel);
			if (typeof saved.gamma === "number" && Number.isFinite(saved.gamma)) {
				setGamma(Math.max(0.4, Math.min(2.4, saved.gamma)));
			}
			if (saved.colorMap) handleChangeColorMap(saved.colorMap);
			if (typeof saved.sharpenAmount === "number") handleChangeSharpenAmount(saved.sharpenAmount);
			if (saved.defaultPreset) setActivePreset(saved.defaultPreset);
			setPanoThicknessMm(saved.panoThicknessMm);
			setPanoTroughPreset(resolvePanoTroughPresetFromThickness(saved.panoThicknessMm));
			setSlabThicknessMm(saved.mprThicknessMm);
			if (saved.crossSectionStepMm) setCrossSectionStepMm(saved.crossSectionStepMm);
			showToast("Настройки КТ применены и сохранены", "success");
		},
		[
			setWindowWidth,
			setWindowLevel,
			setGamma,
			handleChangeColorMap,
			handleChangeSharpenAmount,
			setActivePreset,
			setPanoThicknessMm,
			setPanoTroughPreset,
			setSlabThicknessMm,
			setCrossSectionStepMm,
		],
	);

	const handleSelectPreset = useCallback(
		(presetId: string) => {
			setActivePreset(presetId);
			const plan = resolvePresetApplicationPlan(presetId, volume);
			if (plan.kind === "none") return;

			if (plan.kind === "hounsfield") {
				if (plan.windowWidth !== undefined) setScopedWindowWidth(plan.windowWidth);
				if (plan.windowLevel !== undefined) setScopedWindowLevel(plan.windowLevel);
				return;
			}

			if (windowScope === "active") {
				if (plan.windowWidth !== undefined) setScopedWindowWidth(plan.windowWidth);
				if (plan.windowLevel !== undefined) setScopedWindowLevel(plan.windowLevel);
			} else {
				setViewportWindowOverrides(null);
				if (plan.windowWidth !== undefined) setWindowWidth(plan.windowWidth);
				if (plan.windowLevel !== undefined) setWindowLevel(plan.windowLevel);
			}
			if (plan.slabThicknessMm !== undefined) setSlabThicknessMm(plan.slabThicknessMm);
			if (plan.slabMode !== undefined) setSlabMode(plan.slabMode);
			if (plan.panoThicknessMm !== undefined) setManualPanoThicknessMm(plan.panoThicknessMm);
			if (plan.panoProjectionMode !== undefined) setPanoProjectionMode(plan.panoProjectionMode);
			if (plan.sharpenAmount !== undefined) handleChangeSharpenAmount(plan.sharpenAmount);
			if (plan.toastLabel) showToast(`Пресет: ${plan.toastLabel}`, "info");
		},
		[
			volume,
			windowScope,
			setActivePreset,
			setScopedWindowWidth,
			setScopedWindowLevel,
			setViewportWindowOverrides,
			setWindowWidth,
			setWindowLevel,
			setSlabThicknessMm,
			setSlabMode,
			setManualPanoThicknessMm,
			setPanoProjectionMode,
			handleChangeSharpenAmount,
		],
	);

	const handleSelectClinicalPreset = useCallback(
		(presetId: string) => {
			handleSelectPreset(presetId);
		},
		[handleSelectPreset],
	);

	const handleResetNerve = useCallback(() => {
		setNervePoints([]);
		setSelectedNerveNodeIdx(null);
		showToast(`Трассировка (${activeNerveSide === "right" ? "Правый" : "Левый"} нерв) сброшена`, "info");
	}, [activeNerveSide, setNervePoints, setSelectedNerveNodeIdx]);

	const handleDeleteSelectedNode = useCallback(() => {
		if (selectedNerveNodeIdx === null) return;
		setNervePoints((prev) => prev.filter((_, idx) => idx !== selectedNerveNodeIdx));
		setSelectedNerveNodeIdx(null);
		showToast(`Узел нерва #${selectedNerveNodeIdx + 1} удален`, "info");
	}, [selectedNerveNodeIdx, setNervePoints, setSelectedNerveNodeIdx]);

	return {
		handleToggleMaximize,
		focusEndoToothRoi,
		handleSelectStudioMode,
		handleChangeColorMap,
		handleChangeSharpenAmount,
		handleApplyDoctorSettings,
		handleSelectPreset,
		handleSelectClinicalPreset,
		handleResetAll,
		handleFullResetViewport,
		handleClearRulers,
		handleClearAngles,
		handleSelectQuickWlPreset,
		handleResetNerve,
		handleDeleteSelectedNode,
	};
}
