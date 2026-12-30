import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getTissueNameFromHU } from "./cbctMprMath";
import { CbctHotkeysStatusBar } from "./CbctHotkeysStatusBar";
import { resolveCbctVolumeBitDepth, sampleCbctCursorHU } from "./mpr/cbctFovAwareness";
import { CbctLeftToolDock } from "./CbctLeftToolDock";
import {
	type StudioMode,
	type ViewLayoutMode,
	type CbctMprImplantStudioModalProps,
	DEFAULT_IAN_NERVE_POINTS,
	formatNerveNodesPlural,
	ROTATE_CURSOR,
} from "./mpr/cbctStudioTypes";
import type { ImagingStudy } from "@dental/shared";
import { CbctHeaderBar } from "./mpr/CbctHeaderBar";
import { CbctSettingsDrawer } from "./mpr/CbctSettingsDrawer";
import { CbctRightSidebar } from "./mpr/CbctRightSidebar";
import { CbctDataPanel } from "./mpr/data/CbctDataPanel";
import { CbctLinksPanel, CbctEmbedded2DComparePane } from "./mpr/links";
import { runBoneStlExport, runNiftiVolumeExport } from "./mpr/cbctTools3DActions";
import { triggerBinaryDownload } from "./radiologyDicomExporter";
import {
	buildCbctMeasurementRegistry,
	type CbctMeasurementKind,
	type CbctMeasurementPlane,
} from "./mpr/measurements/cbctMeasurementRegistryAdapter";
import {
	isPersistableUuid,
	loadCbctSessionMeasurements,
	saveCbctSessionMeasurements,
} from "./mpr/measurements/cbctMeasurementsPersistence";
import { createArrowAnnotation } from "./mpr/measurements/cbctAreaArrowTools";
import { CbctArrowLabelPrompt } from "./mpr/measurements/CbctArrowLabelPrompt";
import { showToast } from "../GlobalToast";
import { CbctMprViewportsGrid } from "./mpr/CbctMprViewportsGrid";
import { RadiologyConsultationSplit } from "./RadiologyConsultationSplit";
import { DentalLabStudioModal } from "../lab/DentalLabStudioModal";
import { lazyWithRetry } from "../../lib/lazyWithRetry";
const LazyCephalometricAnalysisModal = lazyWithRetry(() => import("./CephalometricAnalysisModal"));
import { DenteButton } from "../ui";
import type { CbctVoxelVolume } from "./cbctMprMath";
import type { RadiologyStudy } from "./types.js";
import { useCbctStudioModalState } from "./studioModal/useCbctStudioModalState";
import { useCbctStudioController } from "./studioModal/useCbctStudioController";
import { useCbctDicomLoader } from "./mpr/useCbctDicomLoader";
import { CbctEmptyVolumeDropzone } from "./mpr/CbctEmptyVolumeDropzone";
import { resolvePanoramicVerticalCoverage } from "./dentalCurveEngine";
import { resolveValidTrgScaleMmPerPixel } from "./cephModal/trgImageCalibration";
import {
	sliceStlMeshOnMprPlane,
	type RegisteredStlMeshOverlay,
} from "./stlRegistrationWorkerBridge";
import "./mobileRadiology.css";
import "./tuner/cbctTunerStyles.css";

export type { StudioMode, ViewLayoutMode, CbctMprImplantStudioModalProps };
export { DEFAULT_IAN_NERVE_POINTS, formatNerveNodesPlural, ROTATE_CURSOR, getTissueNameFromHU };
export { useCbctDicomLoader, CbctEmptyVolumeDropzone };

export interface CbctMobileBottomBarSummary {
	readonly primaryLabel: string;
	readonly secondaryLabel: string;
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

export const CbctMprImplantStudioModal: React.FC<
	CbctMprImplantStudioModalProps & {
		readonly initialViewLayout?: ViewLayoutMode | undefined;
		readonly initialVolume?: CbctVoxelVolume | null | undefined;
	}
> = (props) => {
	const {
		isOpen, onClose, study, patientName, patientId, onApplyToDiary, onApplyToDiary043, onApplyToPlan,
		initialStudioMode, initialSidebarOpen, initialCaliper, initialViewLayout, initialVolume, initialImageIds, autoLoadDemo,
		initialTool, initialNervePoints,
	} = props;
	const effectiveApplyToDiary = onApplyToDiary ?? onApplyToDiary043;
	const modalId = "cbct-studio-modal";
	const modalContainerRef = useRef<HTMLDivElement | null>(null);

	const studyDoctorId = study && typeof study === "object" && "doctorId" in study && typeof study.doctorId === "string" ? study.doctorId : undefined;
	const studyDoctorName = study && typeof study === "object" && "doctorName" in study && typeof study.doctorName === "string" ? study.doctorName : undefined;
	const consultationStudy = study && typeof study === "object" && "id" in study && typeof study.id === "string"
		? {
				id: study.id,
				modality: "modality" in study && typeof study.modality === "string" ? study.modality : "cbct_3d",
				studyDate: "studyDate" in study && typeof study.studyDate === "string" ? study.studyDate : new Date().toISOString(),
				...("title" in study && typeof study.title === "string" ? { title: study.title } : {}),
		  }
		: undefined;

	const state = useCbctStudioModalState({
		initialStudioMode, initialSidebarOpen, initialCaliper, initialViewLayout, initialVolume,
		initialTool, initialNervePoints, patientName: patientName ?? undefined, patientId: patientId ?? undefined,
	});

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

	const ctrl = useCbctStudioController({
		isOpen, onClose, study: (study && "studyType" in study ? (study as RadiologyStudy) : null), studyIdForPersistence, studySeriesUidForPersistence, patientName: patientName ?? undefined, patientId: patientId ?? undefined, initialStudioMode, onApplyToDiary: effectiveApplyToDiary, onApplyToDiary043: effectiveApplyToDiary, onApplyToPlan,
		initialVolume, initialImageIds, autoLoadDemo, state, modalContainerRef,
	});

	const { studioMode } = state;
	const { handleSelectStudioMode } = ctrl;
	const [isHelpOpen, setIsHelpOpen] = useState(false);
	const [stlOverlay, setStlOverlay] = useState<RegisteredStlMeshOverlay | null>(null);
	const [showStlContours, setShowStlContours] = useState(true);
	const [embedded2DStudy, setEmbedded2DStudy] = useState<ImagingStudy | null>(null);
	const [cephLaunchPayload, setCephLaunchPayload] = useState<{
		readonly imageUrl: string;
		readonly scaleMmPerPixel: number;
		readonly view: "right" | "left" | "ap";
	} | null>(null);

	const renderViewportOverlaysWithStl = (viewport: Parameters<typeof ctrl.renderViewportOverlays>[0]) => {
		const baseOverlay = ctrl.renderViewportOverlays(viewport);
		if (!stlOverlay || !showStlContours || !state.volume) return baseOverlay;
		if (viewport !== "axial" && viewport !== "coronal" && viewport !== "sagittal") {
			return baseOverlay;
		}
		const normal: [number, number, number] =
			viewport === "axial" ? [0, 0, 1] : viewport === "coronal" ? [0, 1, 0] : [1, 0, 0];
		const segs = sliceStlMeshOnMprPlane({
			overlay: stlOverlay,
			planeNormal: normal,
			planePoint: [state.crosshairMm.x, state.crosshairMm.y, state.crosshairMm.z],
		});
		if (segs.length === 0) return baseOverlay;
		const halfW = Math.max(20, state.volume.physicalSizeMm.x * 0.5);
		const halfH = Math.max(20, (viewport === "axial" ? state.volume.physicalSizeMm.y : state.volume.physicalSizeMm.z) * 0.5);
		return (
			<>
				{baseOverlay}
				<svg
					viewBox={`${-halfW} ${-halfH} ${halfW * 2} ${halfH * 2}`}
					className="absolute inset-0 w-full h-full pointer-events-none z-20"
					preserveAspectRatio="xMidYMid meet"
					data-testid={`cbct-stl-contour-overlay-${viewport}`}
				>
					{segs.slice(0, 600).map((s, idx) => {
						const x1 = viewport === "sagittal" ? s.a[1] : s.a[0];
						const y1 = viewport === "axial" ? s.a[1] : -s.a[2];
						const x2 = viewport === "sagittal" ? s.b[1] : s.b[0];
						const y2 = viewport === "axial" ? s.b[1] : -s.b[2];
						return (
							<line
								key={idx}
								x1={x1}
								y1={y1}
								x2={x2}
								y2={y2}
								stroke="#14b8a6"
								strokeWidth={0.45}
								strokeLinecap="round"
							/>
						);
					})}
				</svg>
			</>
		);
	};

	const hydratedScopeRef = useRef<string | null>(null);
	const prevMeasurementScopeRef = useRef<string>(`${patientId ?? ""}|${study?.id ?? ""}`);
	useEffect(() => {
		const studyId = study?.id ?? "";
		const scopeKey = `${patientId ?? ""}|${studyId}`;
		if (prevMeasurementScopeRef.current !== scopeKey) {
			prevMeasurementScopeRef.current = scopeKey;
			hydratedScopeRef.current = null;
			state.setRulers([]);
			state.setAngles([]);
			state.setAreaMeasurements([]);
			state.setActiveArea(null);
			state.setArrowAnnotations([]);
			state.setActiveArrow(null);
			state.setPendingArrowDraft(null);
			state.setProbeMarkers([]);
			state.setRoiCircles([]);
			state.setPolylines([]);
			state.setLesionResult(null);
			state.setSelectedMeasurement(null);
			setEmbedded2DStudy(null);
		}
		if (!isOpen || !studyId || !isPersistableUuid(studyId)) return;
		if (hydratedScopeRef.current === scopeKey) return;
		hydratedScopeRef.current = scopeKey;
		const controller = new AbortController();
		void loadCbctSessionMeasurements(studyId, controller.signal).then((snapshot) => {
			if (!snapshot || controller.signal.aborted) return;
			if (snapshot.rulers.length > 0) state.setRulers([...snapshot.rulers]);
			if (snapshot.angles.length > 0) state.setAngles([...snapshot.angles]);
			if (snapshot.areaMeasurements && snapshot.areaMeasurements.length > 0) state.setAreaMeasurements([...snapshot.areaMeasurements]);
			if (snapshot.arrowAnnotations && snapshot.arrowAnnotations.length > 0) state.setArrowAnnotations([...snapshot.arrowAnnotations]);
			if (snapshot.probeMarkers.length > 0) state.setProbeMarkers([...snapshot.probeMarkers]);
			if (snapshot.roiCircles.length > 0) state.setRoiCircles([...snapshot.roiCircles]);
			if (snapshot.polylines.length > 0) state.setPolylines([...snapshot.polylines]);
		});
		return () => {
			controller.abort();
		};
	}, [
		isOpen,
		patientId,
		study?.id,
		state.setRulers,
		state.setAngles,
		state.setAreaMeasurements,
		state.setActiveArea,
		state.setArrowAnnotations,
		state.setActiveArrow,
		state.setPendingArrowDraft,
		state.setProbeMarkers,
		state.setRoiCircles,
		state.setPolylines,
		state.setLesionResult,
		state.setSelectedMeasurement,
	]);

	if (!isOpen) return null;

	if (ctrl.isLabOrderModalOpen && ctrl.labOrderDraft) {
		const standaloneLab = (
			<DentalLabStudioModal
				isOpen={true}
				onClose={() => ctrl.setIsLabOrderModalOpen(false)}
				initialOrder={ctrl.labOrderDraft}
				patientId={patientId ?? undefined}
				patientName={state.patientDisplayName}
				doctorId={studyDoctorId}
				doctorName={studyDoctorName}
				initialToothFdi={ctrl.labOrderDraft.toothFdi ?? undefined}
				onOrderSaved={() => ctrl.setIsLabOrderModalOpen(false)}
			/>
		);
		return typeof document !== "undefined" && document.body ? createPortal(standaloneLab, document.body) : standaloneLab;
	}

	const implantAxisProControls = {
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
		onReplacePlannedImplants: (next: import("@dental/shared/radiology").PlannedImplant3D[]) => { state.replacePlannedImplants(next); },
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

	const measurementEntries = buildCbctMeasurementRegistry({
		rulers: state.rulers,
		polylines: state.polylines,
		angles: state.angles,
		areaMeasurements: state.areaMeasurements,
		arrowAnnotations: state.arrowAnnotations,
		roiCircles: state.roiCircles,
		probeMarkers: state.probeMarkers,
		lesionResult: state.lesionResult,
		activeCaliper: state.activeCaliper,
		volume: state.volume,
	});

	const handleJumpToMeasurement = (anchorMm: { x: number; y: number; z: number }, plane: CbctMeasurementPlane | null) => {
		state.setCrosshairMm(anchorMm);
		if (plane === "axial" || plane === "coronal" || plane === "sagittal" || plane === "panoramic") {
			state.setActiveViewport(plane);
		}
	};

	const handleToggleMeasurementVisibility = (kind: CbctMeasurementKind, sourceId: string) => {
		if (kind === "ruler") {
			state.setRulers((prev) => prev.map((r) => (r.id === sourceId ? { ...r, isVisible: r.isVisible === false } : r)));
		} else if (kind === "angle") {
			state.setAngles((prev) => prev.map((a) => (a.id === sourceId ? { ...a, isVisible: a.isVisible === false } : a)));
		} else if (kind === "area_polygon") {
			state.setAreaMeasurements((prev) => prev.map((item) => (item.id === sourceId ? { ...item, isVisible: item.isVisible === false } : item)));
		} else if (kind === "arrow_note") {
			state.setArrowAnnotations((prev) => prev.map((item) => (item.id === sourceId ? { ...item, isVisible: item.isVisible === false } : item)));
		} else if (kind === "probe_hu") {
			state.setProbeMarkers((prev) => prev.map((pm) => (pm.id === sourceId ? { ...pm, isVisible: pm.isVisible === false } : pm)));
		} else if (kind === "roi_circle") {
			state.setRoiCircles((prev) => prev.map((roi) => (roi.id === sourceId ? { ...roi, isVisible: roi.isVisible === false } : roi)));
		} else if (kind === "polyline") {
			state.setPolylines((prev) => prev.map((pl) => (pl.id === sourceId ? { ...pl, isVisible: pl.isVisible === false } : pl)));
		}
	};

	const handleChangeMeasurementToothFdi = (kind: CbctMeasurementKind, sourceId: string, fdiTooth: string | null) => {
		if (kind === "ruler") {
			state.setRulers((prev) => prev.map((r) => (r.id === sourceId ? { ...r, fdiTooth } : r)));
		} else if (kind === "angle") {
			state.setAngles((prev) => prev.map((a) => (a.id === sourceId ? { ...a, fdiTooth } : a)));
		} else if (kind === "area_polygon") {
			state.setAreaMeasurements((prev) => prev.map((item) => (item.id === sourceId ? { ...item, fdiTooth } : item)));
		} else if (kind === "arrow_note") {
			state.setArrowAnnotations((prev) => prev.map((item) => (item.id === sourceId ? { ...item, fdiTooth } : item)));
		} else if (kind === "probe_hu") {
			state.setProbeMarkers((prev) => prev.map((pm) => (pm.id === sourceId ? { ...pm, fdiTooth } : pm)));
		} else if (kind === "roi_circle") {
			state.setRoiCircles((prev) => prev.map((roi) => (roi.id === sourceId ? { ...roi, fdiTooth } : roi)));
		} else if (kind === "polyline") {
			state.setPolylines((prev) => prev.map((pl) => (pl.id === sourceId ? { ...pl, fdiTooth } : pl)));
		}
	};

	const handleDeleteMeasurement = (kind: CbctMeasurementKind, sourceId: string) => {
		if (kind === "ruler") {
			state.setRulers((prev) => prev.filter((r) => r.id !== sourceId));
		} else if (kind === "angle") {
			state.setAngles((prev) => prev.filter((a) => a.id !== sourceId));
		} else if (kind === "area_polygon") {
			state.setAreaMeasurements((prev) => prev.filter((item) => item.id !== sourceId));
		} else if (kind === "arrow_note") {
			state.setArrowAnnotations((prev) => prev.filter((item) => item.id !== sourceId));
		} else if (kind === "probe_hu") {
			state.setProbeMarkers((prev) => prev.filter((pm) => pm.id !== sourceId));
		} else if (kind === "roi_circle") {
			state.setRoiCircles((prev) => prev.filter((roi) => roi.id !== sourceId));
		} else if (kind === "polyline") {
			state.setPolylines((prev) => prev.filter((pl) => pl.id !== sourceId));
		} else if (kind === "lesion_volume") {
			state.setLesionResult(null);
		}
		if (state.selectedMeasurement?.id === sourceId) {
			state.setSelectedMeasurement(null);
		}
	};

	const handleSaveMeasurementsToEmr = () => {
		ctrl.handleExportToEmr();
		const studyId = study?.id;
		if (studyId && patientId && isPersistableUuid(studyId) && isPersistableUuid(patientId)) {
			void saveCbctSessionMeasurements({
				studyId,
				patientId,
				activePreset: state.activePreset,
				activeTool: state.activeTool,
				windowWidth: state.activeWindowWidth,
				windowLevel: state.activeWindowLevel,
				inverted: state.invertColors,
				slabThicknessMm: state.slabThicknessMm,
				activeViewport: state.activeViewport,
				measurements: {
					rulers: state.rulers,
					angles: state.angles,
					areaMeasurements: state.areaMeasurements,
					arrowAnnotations: state.arrowAnnotations,
					probeMarkers: state.probeMarkers,
					roiCircles: state.roiCircles,
					polylines: state.polylines,
				},
			}).then((res) => {
				if (!res.ok) {
					showToast(res.reasonRu, "warning");
				}
			});
		}
	};

	const currentMeasurementPlane: CbctMeasurementPlane | null =
		state.activeViewport === "axial" ||
		state.activeViewport === "coronal" ||
		state.activeViewport === "sagittal" ||
		state.activeViewport === "panoramic" ||
		state.activeViewport === "cross_section"
			? state.activeViewport
			: null;

	const activeOrthogonalPlane =
		state.activeViewport === "axial" ||
		state.activeViewport === "coronal" ||
		state.activeViewport === "sagittal"
			? state.activeViewport
			: null;
	const activeViewportLabel =
		activeOrthogonalPlane === "axial"
			? "Аксиальный"
			: activeOrthogonalPlane === "coronal"
				? "Корональный"
				: activeOrthogonalPlane === "sagittal"
					? "Сагиттальный"
					: undefined;
	const hasActiveViewportWindowOverride = Boolean(
		activeOrthogonalPlane && state.viewportWindowOverrides?.[activeOrthogonalPlane],
	);
	const handleResetViewportWindow = () => {
		if (!activeOrthogonalPlane) {
			state.setViewportWindowOverrides(null);
			return;
		}
		state.setViewportWindowOverrides((prev) => {
			if (!prev) return null;
			const next = { ...prev };
			delete next[activeOrthogonalPlane];
			return Object.keys(next).length > 0 ? next : null;
		});
	};

	const modalContent = (
		<div
			id={`cbct-modal-${modalId}`}
			role="dialog"
			aria-modal="true"
			aria-label="3D-студия КЛКТ"
			data-dente-modal-surface="true"
			data-fullscreen-backdrop="true"
			data-testid="cbct-studio-modal"
			data-volume-ready={state.volume && !state.volume.isProgressivePreview ? "true" : "false"}
			data-loaded-slices={state.loadedSliceCount}
			data-radiology-darkroom="true"
			data-theme="dark"
			style={{ colorScheme: "dark" }}
			className="fixed inset-0 z-50 flex flex-col bg-[#090d11] text-[#f1f5f9] font-sans select-none overflow-hidden p-0"
		>
			<div
				ref={modalContainerRef}
				className="flex-1 flex flex-col w-full h-full min-h-0 bg-[#0b100e] overflow-hidden relative"
				onDragOver={(e) => {
					e.preventDefault();
					ctrl.dicomLoader.setIsDragOverWindow(true);
				}}
				onDragLeave={() => ctrl.dicomLoader.setIsDragOverWindow(false)}
				onDrop={ctrl.dicomLoader.handleDropFiles}
			>
				<CbctHeaderBar
					modalId={modalId}
					patientDisplayName={state.patientDisplayName}
					resolvedPatientName={state.patientDisplayName}
					loadedSliceCount={state.loadedSliceCount}
					volume={state.volume}
					crosshairMm={state.volume && !state.volume.isDisposed ? state.crosshairMm : null}
					studioMode={state.studioMode}
					handleSelectStudioMode={ctrl.handleSelectStudioMode}
					handleExportToEmr={ctrl.handleExportToEmr}
					handleExportCbctToFinance={ctrl.handleExportCbctToFinance}
					handleExportToPlan={ctrl.handleExportToPlan}
					handleExportToLab={ctrl.handleExportToLab}
					isSidebarOpen={state.isSidebarOpen}
					setIsSidebarOpen={state.setIsSidebarOpen}
					isStudioMenuOpen={state.isStudioMenuOpen}
					setIsStudioMenuOpen={state.setIsStudioMenuOpen}
					studioMenuRef={state.studioMenuRef}
					handleResetAll={ctrl.handleResetAll}
					handleAutoDetectArch={ctrl.handleAutoDetectArch}
					showDentalArch={state.showDentalArch}
					setShowDentalArch={state.setShowDentalArch}
					showEdgeRulers={state.showEdgeRulers}
					setShowEdgeRulers={state.setShowEdgeRulers}
					archControlMode={state.archControlMode}
					onToggleArchControlMode={() => state.setArchControlMode((m) => (m === "magnetic_5" ? "full_16" : "magnetic_5"))}
					handleAlignOcclusalHorizon={ctrl.handleAlignOcclusalHorizon}
					handleExportPdfReport={ctrl.handleExportPdfReport}
					maximizedViewport={state.maximizedViewport}
					setMaximizedViewport={state.setMaximizedViewport}
					viewLayout={state.viewLayout}
					setViewLayout={state.setViewLayout}
					isFullscreen={state.isFullscreen}
					handleToggleFullscreenModal={() => state.setIsFullscreen((prev) => !prev)}
					onClose={ctrl.handleCloseStudio}
					onOpenPopoutWindow={ctrl.handleOpenPopoutWindow}
					studyId={study?.id}
					patientId={patientId ?? undefined}
					activePresetId={state.activePreset}
					onSelectPreset={ctrl.handleSelectPreset}
					crossSectionStepMm={state.crossSectionStepMm}
					onChangeCrossSectionStepMm={state.setCrossSectionStepMm}
					isUnsharpActive={state.isUnsharpActive}
					onToggleUnsharp={ctrl.handleToggleUnsharp}
					sharpenAmount={state.sharpenAmount}
					onChangeSharpenAmount={ctrl.handleChangeSharpenAmount}
					gamma={state.gamma}
					onChangeGamma={state.setGamma}
					denoiseAmount={state.denoiseAmount}
					onChangeDenoiseAmount={state.setDenoiseAmount}
					metalArtifactReduction={state.metalArtifactReduction}
					onToggleMetalArtifactReduction={state.setMetalArtifactReduction}
					windowWidth={state.activeWindowWidth}
					onChangeWindowWidth={state.setScopedWindowWidth}
					windowLevel={state.activeWindowLevel}
					onChangeWindowLevel={state.setScopedWindowLevel}
					windowScope={state.windowScope}
					onChangeWindowScope={state.changeWindowScope}
					activeViewportLabel={activeViewportLabel}
					onResetViewportWindow={handleResetViewportWindow}
					invertColors={state.invertColors}
					onToggleInvertColors={() => state.setInvertColors((prev) => !prev)}
					colorMap={state.colorMap}
					onSelectColorMap={(m) => ctrl.handleChangeColorMap(m)}
					slabThicknessMm={state.slabThicknessMm}
					onChangeSlabThicknessMm={state.setSlabThicknessMm}
					slabMode={state.slabMode}
					onChangeSlabMode={state.setSlabMode}
					panoThicknessMm={state.panoThicknessMm}
					onChangePanoThicknessMm={state.setManualPanoThicknessMm}
					panoTroughPreset={state.panoTroughPreset}
					onSelectPanoTroughPreset={state.selectPanoTroughPreset}
					onSelectClinicalPreset={ctrl.handleSelectClinicalPreset}
					onCopySnapshotToClipboard={ctrl.clipboardSnapshot.copySnapshotToClipboard}
					reportShots={ctrl.reportShots}
					isAnonymized={ctrl.isAnonymized}
					clinicTimezone={ctrl.resolvedClinicTimezone}
					onOpenDicomFolder={() => ctrl.dicomLoader.folderInputRef.current?.click()}
					onOpenDicomZip={() => ctrl.dicomLoader.zipInputRef.current?.click()}
					onCaptureReportShot={ctrl.handleCaptureReportShot}
					onRenameReportShot={ctrl.handleRenameReportShot}
					onRemoveReportShot={ctrl.handleRemoveReportShot}
					onToggleReportShotIncluded={ctrl.handleToggleReportShotIncluded}
					onMoveReportShot={ctrl.handleMoveReportShot}
					onOpenComparisonSplit={() => state.setIsComparisonSplitOpen(true)}
				/>

				<main className="flex-1 flex min-h-0 w-full overflow-hidden relative">
					{studioMode !== "trg" && studioMode !== "compare" && (
					<CbctLeftToolDock
						activeTool={state.activeTool}
						onSelectTool={state.setActiveTool}
						volume={state.volume}
						activePresetId={state.activePreset}
						onSelectPreset={ctrl.handleSelectPreset}
						colorMap={state.colorMap as "grayscale" | "bone_density" | "endo" | "inverted"}
						onSelectColorMap={(m) => ctrl.handleChangeColorMap(m)}
						sharpenAmount={state.sharpenAmount}
						onChangeSharpenAmount={ctrl.handleChangeSharpenAmount}
						gamma={state.gamma}
						onChangeGamma={state.setGamma}
						denoiseAmount={state.denoiseAmount}
						onChangeDenoiseAmount={state.setDenoiseAmount}
						metalArtifactReduction={state.metalArtifactReduction}
						onToggleMetalArtifactReduction={state.setMetalArtifactReduction}
						slabMode={state.slabMode}
						onSelectSlabMode={state.setSlabMode}
						slabThicknessMm={state.slabThicknessMm}
						onChangeSlabThicknessMm={state.setSlabThicknessMm}
						invertColors={state.invertColors}
						onToggleInvertColors={() => state.setInvertColors((prev) => !prev)}
						windowWidth={state.activeWindowWidth}
						windowLevel={state.activeWindowLevel}
						onChangeWindowWidth={state.setScopedWindowWidth}
						onChangeWindowLevel={state.setScopedWindowLevel}
						windowScope={state.windowScope}
						onChangeWindowScope={state.changeWindowScope}
						activeViewportLabel={activeViewportLabel}
						hasActiveViewportWindowOverride={hasActiveViewportWindowOverride}
						onResetViewportWindow={handleResetViewportWindow}
						onOpenSettings={() => state.setIsSettingsOpen(true)}
						onOpenDicomFolder={() => ctrl.dicomLoader.folderInputRef.current?.click()}
						onOpenLesionVolume={() => {
							state.setIsSidebarOpen(true);
							state.setInspectorSection("measurements");
						}}
						onOpenRidgeWidth={() => {
							state.setIsSidebarOpen(true);
							state.setInspectorSection("plan");
						}}
						onResetAll={ctrl.handleResetAll}
						onResetView={ctrl.handleResetAll}
						showDentalArch={state.showDentalArch}
						onToggleDentalArch={() => {
							state.setShowDentalArch((prev) => {
								const next = !prev;
								if (next && state.studioMode !== "panoramic") ctrl.handleSelectStudioMode("panoramic");
								return next;
							});
						}}
						onAutoDetectArch={ctrl.handleAutoDetectArch}
					/>
					)}

					<CbctMprViewportsGrid
						isSidebarOpen={state.isSidebarOpen}
						onToggleSidebar={() => state.setIsSidebarOpen((prev) => !prev)}
						mobileActiveTab={state.mobileActiveTab}
						patientDisplayName={state.patientDisplayName}
						patientId={patientId ?? undefined}
						studyId={study?.id}
						onSelectMobileTab={(tab) => {
							state.setMobileActiveTab(tab);
							if (tab === "planner" && studioMode !== "implant") {
								handleSelectStudioMode("implant");
							} else if (tab === "panoramic" && studioMode !== "panoramic") {
								handleSelectStudioMode("panoramic");
							} else if (tab === "endo" && studioMode !== "endo") {
								handleSelectStudioMode("endo");
							} else if (tab === "volume3d" && studioMode !== "volume3d") {
								handleSelectStudioMode("volume3d");
							} else if (tab === "trg" && studioMode !== "trg") {
								handleSelectStudioMode("trg");
							} else if ((tab === "axial" || tab === "coronal" || tab === "sagittal") && studioMode !== "diagnostic" && studioMode !== "endo") {
								handleSelectStudioMode("diagnostic");
								state.setMobileActiveTab(tab);
							}
						}}
						volume={state.volume}
						dicomLoadingStatus={ctrl.dicomLoader.dicomLoadingStatus}
						dicomProgress={ctrl.dicomLoader.dicomProgress}
						dicomLoadError={ctrl.dicomLoader.dicomLoadError}
						onAbortDicomLoad={ctrl.dicomLoader.abortLoad}
						onRetryDicomLoad={ctrl.dicomLoader.retryLastLoad}
						maximizedViewport={state.maximizedViewport}
						viewLayout={state.viewLayout}
						studioMode={studioMode}
						onSelectStudioMode={handleSelectStudioMode}
						folderInputRef={ctrl.dicomLoader.folderInputRef}
						zipInputRef={ctrl.dicomLoader.zipInputRef}
						handleDicomFilesChange={ctrl.dicomLoader.handleDicomFilesChange}
						activeViewport={state.activeViewport}
						setActiveViewport={state.setActiveViewport}
						hoveredViewport={state.hoveredViewport}
						onHoverViewport={state.setHoveredViewport}
						showEdgeRulers={state.showEdgeRulers}
						handleToggleMaximize={ctrl.handleToggleMaximize}
						axialBaseCanvasRef={state.axialBaseCanvasRef}
						axialOverlayCanvasRef={state.axialOverlayCanvasRef}
						coronalBaseCanvasRef={state.coronalBaseCanvasRef}
						coronalOverlayCanvasRef={state.coronalOverlayCanvasRef}
						sagittalBaseCanvasRef={state.sagittalBaseCanvasRef}
						sagittalOverlayCanvasRef={state.sagittalOverlayCanvasRef}
						panoBaseCanvasRef={state.panoBaseCanvasRef}
						panoOverlayCanvasRef={state.panoOverlayCanvasRef}
						crossSectionBaseCanvasRef={state.crossSectionBaseCanvasRef}
						crossSectionOverlayCanvasRef={state.crossSectionOverlayCanvasRef}
						handleCanvasDoubleClick={ctrl.interactions.handleCanvasDoubleClick}
						handleCanvasMouseDown={ctrl.interactions.handleCanvasMouseDown}
						handleCanvasMouseMove={ctrl.interactions.handleCanvasMouseMove}
						handleCanvasMouseUp={ctrl.interactions.handleCanvasMouseUp}
						handleCanvasWheel={ctrl.interactions.handleCanvasWheel}
						getCanvasCursor={ctrl.interactions.getCanvasCursor}
						crosshairMm={state.crosshairMm}
						onChangeCrosshairMm={state.setCrosshairMm}
						colorMap={state.colorMap}
						onFocusEndoTooth={ctrl.focusEndoToothRoi}
						currentVoxel={state.currentVoxel}
						slabMode={state.slabMode}
						slabThicknessMm={state.slabThicknessMm}
						obliqueAngles={state.obliqueAngles}
						setObliqueAngles={state.setObliqueAngles}
						handleFullResetViewport={ctrl.handleFullResetViewport}
						activeRotationHandle={ctrl.interactions.activeRotationHandle}
						isShiftRotating={ctrl.interactions.isShiftRotating}
						hoveredHandle={ctrl.interactions.hoveredHandle}
						transforms={state.transforms}
						windowWidth={state.windowWidth}
						windowLevel={state.windowLevel}
						renderViewportOverlays={renderViewportOverlaysWithStl}
						handlePanoMouseDown={ctrl.interactions.handlePanoMouseDown}
						handlePanoMouseMove={ctrl.interactions.handlePanoMouseMove}
						handlePanoMouseUp={ctrl.interactions.handlePanoMouseUp}
						handleCrossSectionMouseDown={ctrl.interactions.handleCrossSectionMouseDown}
						handleCrossSectionMouseMove={ctrl.interactions.handleCrossSectionMouseMove}
						handleCrossSectionMouseUp={ctrl.interactions.handleCrossSectionMouseUp}
						dragImplantPart={state.dragImplantPart}
						hoveredImplantPart={state.hoveredImplantPart}
						activeCrossSection={state.activeCrossSection}
						activeCrossSectionIdx={state.activeCrossSectionIdx}
						crossSections={state.crossSections}
						onLoadDemoVolume={ctrl.dicomLoader.handleLoadDemoVolume}
						activeTool={state.activeTool}
						onSelectTool={state.setActiveTool}
						rulers={state.rulers}
						onClearRulers={ctrl.handleClearRulers}
						angles={state.angles}
						onClearAngles={ctrl.handleClearAngles}
						onSelectQuickWlPreset={ctrl.handleSelectQuickWlPreset}
						handleSelectTooth={ctrl.interactions.handleSelectTooth}
						archCurve={state.archCurve}
						jawType={state.jawType}
						onSwitchJaw={ctrl.handleSwitchJaw}
						activeToothFdi={state.activeCrossSection?.nearestToothFdi}
						isUnsharpActive={state.isUnsharpActive}
						onToggleUnsharp={ctrl.handleToggleUnsharp}
						onChangeCrossSectionIdx={state.setActiveCrossSectionIdx}
						selectedBrand={state.selectedBrand}
						onSelectBrand={state.setSelectedBrand}
						selectedDiameterMm={state.selectedDiameterMm}
						onSelectDiameterMm={state.setSelectedDiameterMm}
						selectedLengthMm={state.selectedLengthMm}
						onSelectLengthMm={state.setSelectedLengthMm}
						displayBoneClass={state.displayBoneClass}
						displayMeanHU={state.displayMeanHU ?? null}
						displayTorque={state.displayTorque}
						displayNerveClearanceMm={state.displayNerveClearanceMm ?? null}
						displayDrillingProtocol={state.displayDrillingProtocol}
						nerveSafetyStatus={state.nerveAuditResult.safetyStatus === "danger" ? "danger" : state.nerveAuditResult.safetyStatus === "warning" ? "warning" : "safe"}
						nervePoints={state.nervePoints}
						interpolatedNerve3D={state.interpolatedNerve3D}
						implant3DWorld={state.implant3DWorld}
						implants3DWorld={state.implants3DWorld}
						nerveAuditResult={state.nerveAuditResult}
						handleExportToEmr={ctrl.handleExportToEmr}
						handleExportToPlan={ctrl.handleExportToPlan}
						onChangeWindowWidth={state.setWindowWidth}
						onChangeWindowLevel={state.setWindowLevel}
						onChangeSlabThicknessMm={state.setSlabThicknessMm}
						onChangeSlabMode={state.setSlabMode}
						onSelectClinicalPreset={ctrl.handleSelectClinicalPreset}
						activePresetId={state.activePreset}
						panoThicknessMm={state.panoThicknessMm}
						onChangePanoThicknessMm={state.setManualPanoThicknessMm}
						panoProjectionMode={state.panoProjectionMode}
						onChangePanoProjectionMode={state.setPanoProjectionMode}
						crossSectionStepMm={state.crossSectionStepMm}
						onChangeCrossSectionStepMm={state.setCrossSectionStepMm}
						implantEntryXOffsetMm={state.implantEntryXOffsetMm}
						onChangeImplantEntryXOffsetMm={state.setImplantEntryXOffsetMm}
						implantEntryDepthMm={state.implantEntryDepthMm}
						onChangeImplantEntryDepthMm={state.setImplantEntryDepthMm}
						implantAngulationDeg={state.implantAngulationDeg}
						onChangeImplantAngulationDeg={state.setImplantAngulationDeg}
						archControlMode={state.archControlMode}
						onToggleArchControlMode={() => state.setArchControlMode((m) => (m === "magnetic_5" ? "full_16" : "magnetic_5"))}
						onAlignOcclusalHorizon={ctrl.handleAlignOcclusalHorizon}
						panoTroughPreset={state.panoTroughPreset}
						onSelectPanoTroughPreset={state.selectPanoTroughPreset}
						onAutoDetectArch={ctrl.handleAutoDetectArch}
						onDrawArch={ctrl.handleDrawArch}
						isDrawingArch={state.isDrawingArch}
						onClearArch={ctrl.handleClearArch}
						panoTiltMode={state.panoTiltMode}
						onChangePanoTiltMode={state.setPanoTiltMode}
						sharpnessAmount={state.panoSharpnessAmount}
						onChangeSharpnessAmount={state.setPanoSharpnessAmount}
						panoHeightMm={
							state.panoHeightMm ??
							(state.volume ? Math.round(resolvePanoramicVerticalCoverage(state.volume).heightMm) : undefined)
						}
						onChangePanoHeightMm={state.setPanoHeightMm}
						panoLayerOffsetMm={state.panoLayerOffsetMm}
						onChangePanoLayerOffsetMm={state.setPanoLayerOffsetMm}
						onOpenEndoTab={() => handleSelectStudioMode("endo")}
						onOpenImplantTab={() => handleSelectStudioMode("implant")}
						implantAxisProControls={implantAxisProControls}
						onOpenCephalometry={(payload) => setCephLaunchPayload(payload)}
					/>

					{embedded2DStudy && studioMode !== "trg" && studioMode !== "compare" && (
						<CbctEmbedded2DComparePane
							key={embedded2DStudy.id}
							study={embedded2DStudy}
							onClose={() => setEmbedded2DStudy(null)}
							className="w-[340px] xl:w-[400px] shrink-0 border-l border-[var(--line)] hidden md:flex"
						/>
					)}

					{studioMode !== "trg" && studioMode !== "compare" && (
					<CbctRightSidebar
						isSidebarOpen={state.isSidebarOpen}
						setIsSidebarOpen={state.setIsSidebarOpen}
						mobileActiveTab={state.mobileActiveTab}
						activeCrossSection={state.activeCrossSection}
						activeCrossSectionIdx={state.activeCrossSectionIdx}
						setActiveCrossSectionIdx={state.setActiveCrossSectionIdx}
						crossSections={state.crossSections}
						studioMode={state.studioMode}
						setStudioMode={state.setStudioMode}
						implantAngulationDeg={state.implantAngulationDeg}
						setImplantAngulationDeg={state.setImplantAngulationDeg}
						volume={state.volume}
						handleToggleMaximize={ctrl.handleToggleMaximize}
						crossSectionBaseCanvasRef={state.crossSectionBaseCanvasRef}
						crossSectionOverlayCanvasRef={state.crossSectionOverlayCanvasRef}
						handleCrossSectionMouseDown={ctrl.interactions.handleCrossSectionMouseDown}
						handleCrossSectionMouseMove={ctrl.interactions.handleCrossSectionMouseMove}
						handleCrossSectionMouseUp={ctrl.interactions.handleCrossSectionMouseUp}
						dragImplantPart={state.dragImplantPart}
						hoveredImplantPart={state.hoveredImplantPart}
						handleFullResetViewport={ctrl.handleFullResetViewport}
						maximizedViewport={state.maximizedViewport}
						windowWidth={state.windowWidth}
						windowLevel={state.windowLevel}
						renderViewportOverlays={renderViewportOverlaysWithStl}
						sampledVoxelHU={state.sampledVoxelHU}
						handleSelectTooth={ctrl.interactions.handleSelectTooth}
						implant3DWorld={state.implant3DWorld}
						nerveAuditResult={state.nerveAuditResult}
						huSamplingResult={state.huSamplingResult}
						currentImplantSpec={state.currentImplantSpec}
						nervePoints={state.nervePoints}
						setNervePoints={state.setNervePoints}
						nerveTotalLengthMm={state.nerveTotalLengthMm}
						selectedNerveNodeIdx={state.selectedNerveNodeIdx}
						setSelectedNerveNodeIdx={state.setSelectedNerveNodeIdx}
						activeNerveSide={state.activeNerveSide}
						onSwitchNerveSide={state.setActiveNerveSide}
						displayBoneClass={state.displayBoneClass}
						displayMeanHU={state.displayMeanHU ?? null}
						displayTorque={state.displayTorque}
						displayNerveClearanceMm={state.displayNerveClearanceMm ?? null}
						displayDrillingProtocol={state.displayDrillingProtocol}
						selectedBrand={state.selectedBrand}
						setSelectedBrand={state.setSelectedBrand}
						selectedDiameterMm={state.selectedDiameterMm}
						setSelectedDiameterMm={state.setSelectedDiameterMm}
						selectedLengthMm={state.selectedLengthMm}
						setSelectedLengthMm={state.setSelectedLengthMm}
						implantEntryXOffsetMm={state.implantEntryXOffsetMm}
						setImplantEntryXOffsetMm={state.setImplantEntryXOffsetMm}
						implantEntryDepthMm={state.implantEntryDepthMm}
						setImplantEntryDepthMm={state.setImplantEntryDepthMm}
						onChangeImplantAngulationDeg={state.setImplantAngulationDeg}
						onResetPose={() => {
							state.setImplantEntryXOffsetMm(0);
							state.setImplantEntryDepthMm(2.0);
							state.setImplantAngulationDeg(0);
						}}
						interpolatedNerve3DCount={state.interpolatedNerve3D.length}
						implantAxisProControls={implantAxisProControls}
						activeCaliper={state.activeCaliper}
						handleExportToEmr={state.inspectorSection === "measurements" ? handleSaveMeasurementsToEmr : ctrl.handleExportToEmr}
						handleExportPdfReport={() => { void ctrl.handleExportPdfReport(); }}
						handleExportToPlan={ctrl.handleExportToPlan}
						handleExportToSchedule={ctrl.handleExportToSchedule}
						handleExportToFinance={ctrl.handleExportCbctToFinance}
						studyId={study?.id}
						patientId={patientId ?? undefined}
						archCurve={state.archCurve}
						jawType={state.jawType}
						onSwitchJaw={ctrl.handleSwitchJaw}
						onApplyArchCurve={state.setArchCurve}
						crosshairMm={state.crosshairMm}
						onChangeCrosshairMm={state.setCrosshairMm}
						onStlOverlayReady={setStlOverlay}
						inspectorSection={state.inspectorSection}
						onChangeInspectorSection={state.setInspectorSection}
						measurementEntries={measurementEntries}
						currentMeasurementPlane={currentMeasurementPlane}
						selectedMeasurementId={state.selectedMeasurement?.id ?? null}
						lesionResult={state.lesionResult}
						onChangeLesionResult={state.setLesionResult}
						onJumpToMeasurement={handleJumpToMeasurement}
						onToggleMeasurementVisibility={handleToggleMeasurementVisibility}
						onChangeMeasurementToothFdi={handleChangeMeasurementToothFdi}
						onDeleteMeasurement={handleDeleteMeasurement}
						linksPanelSlot={
							<CbctLinksPanel
								patientId={patientId ?? null}
								currentStudyId={study?.id ?? null}
								activeToothFdi={state.activeCrossSection?.nearestToothFdi ?? null}
								volume={state.volume}
								defaultJaw={state.jawType}
								showContoursOnMpr={showStlContours}
								onToggleContoursOnMpr={() => setShowStlContours((prev) => !prev)}
								onStlRegistered={(_summary, overlay) => {
									setStlOverlay(overlay);
									setShowStlContours(true);
								}}
								onOpen2DSideBySide={(targetStudy) => setEmbedded2DStudy(targetStudy)}
								onOpenComparisonSplit={() => state.setIsComparisonSplitOpen(true)}
								virtualImplantCount={state.plannedImplants.length}
								hasNerveTrace={state.interpolatedNerve3D.length > 0}
								measurementsCount={measurementEntries.length}
								onOpenTreatmentPlan={ctrl.handleExportToPlan}
								onOpenEmrDiary={ctrl.handleExportToEmr}
							/>
						}
						dataPanelSlot={
							<CbctDataPanel
								volume={state.volume}
								studyDateIso={
									study && "studyDate" in study && typeof study.studyDate === "string"
										? study.studyDate
										: study && "createdAt" in study && typeof study.createdAt === "string"
											? study.createdAt
											: null
								}
								patientId={patientId ?? null}
								patientFullName={state.patientDisplayName}
								onImportFolder={() => ctrl.dicomLoader.folderInputRef.current?.click()}
								onImportZip={() => ctrl.dicomLoader.zipInputRef.current?.click()}
								onExportBoneMesh={() => {
									const res = runBoneStlExport(state.volume, study?.id);
									if (!res.ok) {
										showToast(res.messageRu, "warning");
										return;
									}
									triggerBinaryDownload(new Uint8Array(res.buffer), res.filename, "model/stl");
									showToast(res.summaryRu, "success");
								}}
								onExportNifti={() => {
									const res = runNiftiVolumeExport(state.volume, study?.id);
									if (!res.ok) {
										showToast(res.messageRu, "warning");
										return;
									}
									triggerBinaryDownload(new Uint8Array(res.buffer), res.filename, "application/octet-stream");
									showToast(res.summaryRu, "success");
								}}
							/>
						}
					/>
					)}
					<CbctArrowLabelPrompt
						isOpen={state.pendingArrowDraft !== null}
						onCancel={() => state.setPendingArrowDraft(null)}
						onSave={(text) => {
							const draft = state.pendingArrowDraft;
							state.setPendingArrowDraft(null);
							if (!draft) return;
							const created = createArrowAnnotation(`arrow-${Date.now()}`, draft.plane, draft.tipMm, draft.tailMm, text);
							if (!created) {
								showToast("Не удалось добавить подпись — отметьте стрелку повторно", "info");
								return;
							}
							state.setArrowAnnotations((prev) => [...prev, created]);
							state.setSelectedMeasurement(created);
							showToast("Подпись добавлена на срез", "success");
						}}
					/>
				</main>

				{studioMode !== "trg" && studioMode !== "compare" && shouldRenderCbctMobileBottomBar(state.volume, state.loadedSliceCount) && (
					<div
						className="md:hidden shrink-0 px-3 pt-2.5 pb-[max(14px,env(safe-area-inset-bottom))] border-t border-[var(--line)] bg-[var(--paper-strong)] flex flex-col gap-2"
						data-testid="cbct-mobile-bottom-bar"
					>
						{(() => {
							const cursorHu =
								state.volume && !state.volume.isDisposed
									? sampleCbctCursorHU(state.crosshairMm, state.volume)
									: null;
							const summary = formatCbctMobileBottomBarSummary({
								studioMode,
								activeToothFdi: state.activeCrossSection?.nearestToothFdi,
								plannedImplantCount: state.plannedImplants.length,
								selectedDiameterMm: state.selectedDiameterMm,
								selectedLengthMm: state.selectedLengthMm,
								displayBoneClass: state.displayBoneClass,
								displayTorque: state.displayTorque,
								volumeDimensions: state.volume?.dimensions ?? null,
								volumeSpacingMm: state.volume?.spacingMm ?? null,
								physicalSizeMm: state.volume?.physicalSizeMm ?? null,
								crosshairZMm: state.volume && !state.volume.isDisposed ? state.crosshairMm.z : null,
								cursorHu,
							});
							return (
								<div className="min-w-0 flex items-center justify-between gap-2 leading-tight">
									<span className="text-xs font-semibold text-[var(--ink)] truncate">
										{summary.primaryLabel}
									</span>
									<span className="text-[11px] font-medium text-[var(--ink-2)] truncate">
										{summary.secondaryLabel}
									</span>
								</div>
							);
						})()}
						<div className="flex items-center gap-2 w-full">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => state.setIsSidebarOpen(true)}
								className="[&.dente-ui-btn]:h-11 [&.dente-ui-btn]:min-h-[44px] [&.dente-ui-btn]:px-3.5 shrink-0"
								data-testid="cbct-mobile-open-panel-btn"
							>
								<span>Настроить</span>
							</DenteButton>
							<DenteButton
								type="button"
								variant={!state.isSidebarOpen ? "primary" : "secondary"}
								size="sm"
								onClick={studioMode === "implant" ? (ctrl.handleExportCbctToFinance ?? ctrl.handleExportToPlan) : ctrl.handleExportToEmr}
								className="flex-1 [&.dente-ui-btn]:h-[52px] [&.dente-ui-btn]:min-h-[52px] [&.dente-ui-btn]:px-4 [&.dente-ui-btn]:text-sm [&.dente-ui-btn]:font-semibold"
								data-testid="cbct-mobile-save-btn"
							>
								<span>{studioMode === "implant" ? "В смету" : "В карту"}</span>
							</DenteButton>
						</div>
					</div>
				)}

				<CbctHotkeysStatusBar
					activeViewport={state.activeViewport}
					studioMode={state.studioMode}
					volume={state.volume}
					windowScope={state.windowScope}
					hasViewportWindowOverride={Boolean(
						state.viewportWindowOverrides &&
							Object.keys(state.viewportWindowOverrides).length > 0,
					)}
					lastSavedAtIso={ctrl.lastSavedAtIso}
					clinicTimezone={ctrl.resolvedClinicTimezone}
					cursorReadout={
						state.volume && !state.volume.isDisposed
							? {
									xMm: state.crosshairMm.x,
									yMm: state.crosshairMm.y,
									zMm: state.crosshairMm.z,
									hu: sampleCbctCursorHU(state.crosshairMm, state.volume),
									bitDepth: resolveCbctVolumeBitDepth(state.volume),
								}
							: null
					}
					isHelpOpen={isHelpOpen}
					onToggleHelp={() => setIsHelpOpen((prev) => !prev)}
					isPanelOpen={state.isSidebarOpen}
					onTogglePanel={() => state.setIsSidebarOpen((prev) => !prev)}
					isMaximized={state.maximizedViewport !== null}
					onToggleMaximize={() => ctrl.handleToggleMaximize(state.activeViewport)}
					isVolume3DActive={
						state.studioMode === "volume3d" ||
						(state.studioMode !== "panoramic" &&
							state.studioMode !== "implant" &&
							state.studioMode !== "endo" &&
							state.studioMode !== "trg" &&
							(state.activeViewport === "panoramic" || state.maximizedViewport === "panoramic"))
					}
				/>

				{state.isSettingsOpen && (
					<CbctSettingsDrawer
						isOpen={state.isSettingsOpen}
						onClose={() => state.setIsSettingsOpen(false)}
						onApplySaved={ctrl.handleApplyDoctorSettings}
						volume={state.volume}
					/>
				)}

				{state.isComparisonSplitOpen && (
					<div
						className="fixed inset-0 z-[100]"
						data-fullscreen-backdrop="true"
						data-radiology-darkroom="true"
						data-theme="dark"
						data-testid="cbct-comparison-split-overlay"
					>
						<RadiologyConsultationSplit
							patientName={patientName || state.patientDisplayName}
							initialLeftStudy={consultationStudy}
							initialSplitMode="dynamics"
							onClose={() => state.setIsComparisonSplitOpen(false)}
							onInsertProtocol={(note) => { effectiveApplyToDiary?.(note); }}
						/>
					</div>
				)}

				{cephLaunchPayload && (
					<React.Suspense fallback={null}>
						<LazyCephalometricAnalysisModal
							isOpen={true}
							onClose={() => setCephLaunchPayload(null)}
							patientId={patientId ?? undefined}
							patientName={patientName || state.patientDisplayName}
							initialImageUrl={cephLaunchPayload.imageUrl}
							initialScaleMmPerPixel={resolveValidTrgScaleMmPerPixel(cephLaunchPayload.scaleMmPerPixel)}
							initialImageSide={cephLaunchPayload.view}
						/>
					</React.Suspense>
				)}
			</div>
		</div>
	);

	return typeof document !== "undefined" && document.body ? createPortal(modalContent, document.body) : modalContent;
};
