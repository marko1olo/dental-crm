import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ImagingStudy } from "@dental/shared";
import { getTissueNameFromHU } from "./cbctMprMath";
import {
	type StudioMode,
	type ViewLayoutMode,
	type CbctMprImplantStudioModalProps,
	DEFAULT_IAN_NERVE_POINTS,
	formatNerveNodesPlural,
	ROTATE_CURSOR,
} from "./mpr/cbctStudioTypes";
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
import { showToast } from "../GlobalToast";
import { DARKROOM_TOKEN_SCOPE } from "../imaging/darkroomTokens";
import { DentalLabStudioModal } from "../lab/DentalLabStudioModal";
import { clientLogger } from "../../services/logging/clientLogger";
import type { CbctVoxelVolume } from "./cbctMprMath";
import { setDefaultDecompressDebugLogger } from "./mpr/niftiIo/streamDecompress";
import type { RadiologyStudy } from "./types.js";
import { useCbctStudioModalState } from "./studioModal/useCbctStudioModalState";
import { useCbctStudioController } from "./studioModal/useCbctStudioController";
import { useCbctDicomLoader } from "./mpr/useCbctDicomLoader";
import { CbctEmptyVolumeDropzone } from "./mpr/CbctEmptyVolumeDropzone";
import type { RegisteredStlMeshOverlay } from "./stlRegistrationWorkerBridge";
import {
	applyMeasurementDeletion,
	applyMeasurementToothFdiChange,
	applyMeasurementVisibilityToggle,
	buildConsultationStudyRef,
	buildImplantAxisProControls,
	extractCbctStudyMetadata,
	formatCbctMobileBottomBarSummary,
	resolveActiveOrthogonalPlane,
	resolveActiveViewportLabel,
	resolveCurrentMeasurementPlane,
	shouldRenderCbctMobileBottomBar,
	type CbctCephLaunchPayload,
	type CbctMobileBottomBarSummary,
} from "./studioModal/sections/cbctStudioModalHelpers";
import { CbctStudioHeaderSection } from "./studioModal/sections/CbctStudioHeaderSection";
import { CbctStudioWorkspaceMain } from "./studioModal/sections/CbctStudioWorkspaceMain";
import { CbctStudioFooterAndOverlays } from "./studioModal/sections/CbctStudioFooterAndOverlays";
import "./mobileRadiology.css";
import "./tuner/cbctTunerStyles.css";

export type { StudioMode, ViewLayoutMode, CbctMprImplantStudioModalProps, CbctMobileBottomBarSummary };
export { DEFAULT_IAN_NERVE_POINTS, formatNerveNodesPlural, ROTATE_CURSOR, getTissueNameFromHU };
export { useCbctDicomLoader, CbctEmptyVolumeDropzone };
export { shouldRenderCbctMobileBottomBar, formatCbctMobileBottomBarSummary };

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

	const {
		doctorId: studyDoctorId,
		doctorName: studyDoctorName,
		studyIdForPersistence,
		studySeriesUidForPersistence,
		studyDateIso,
	} = extractCbctStudyMetadata(study);
	const consultationStudy = buildConsultationStudyRef(study);

	const state = useCbctStudioModalState({
		initialStudioMode, initialSidebarOpen, initialCaliper, initialViewLayout, initialVolume,
		initialTool, initialNervePoints, patientName: patientName ?? undefined, patientId: patientId ?? undefined,
	});

	const ctrl = useCbctStudioController({
		isOpen, onClose, study: (study && "studyType" in study ? (study as RadiologyStudy) : null), studyIdForPersistence, studySeriesUidForPersistence, patientName: patientName ?? undefined, patientId: patientId ?? undefined, initialStudioMode, onApplyToDiary: effectiveApplyToDiary, onApplyToDiary043: effectiveApplyToDiary, onApplyToPlan,
		initialVolume, initialImageIds, autoLoadDemo, state, modalContainerRef,
	});

	const [isHelpOpen, setIsHelpOpen] = useState(false);
	const [stlOverlay, setStlOverlay] = useState<RegisteredStlMeshOverlay | null>(null);
	const [showStlContours, setShowStlContours] = useState(true);
	const [embedded2DStudy, setEmbedded2DStudy] = useState<ImagingStudy | null>(null);
	const [cephLaunchPayload, setCephLaunchPayload] = useState<CbctCephLaunchPayload | null>(null);

	useEffect(() => {
		if (!isOpen) return;
		setDefaultDecompressDebugLogger((err, ctx) => {
			clientLogger.debug(
				`[streamDecompress] Не удалось отменить поток распаковки (${ctx.format})`,
				err,
				{ module: ctx.module },
			);
		});
	}, [isOpen]);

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
			setStlOverlay(null);
			setShowStlContours(true);
			setCephLaunchPayload(null);
			setIsHelpOpen(false);
		}
		if (!isOpen) {
			setEmbedded2DStudy(null);
			setStlOverlay(null);
			setShowStlContours(true);
			setCephLaunchPayload(null);
			setIsHelpOpen(false);
			return;
		}
		if (!studyId || !isPersistableUuid(studyId)) return;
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

	const implantAxisProControls = buildImplantAxisProControls(state);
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
		applyMeasurementVisibilityToggle(state, kind, sourceId);
	};

	const handleChangeMeasurementToothFdi = (kind: CbctMeasurementKind, sourceId: string, fdiTooth: string | null) => {
		applyMeasurementToothFdiChange(state, kind, sourceId, fdiTooth);
	};

	const handleDeleteMeasurement = (kind: CbctMeasurementKind, sourceId: string) => {
		applyMeasurementDeletion(state, kind, sourceId);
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

	const currentMeasurementPlane = resolveCurrentMeasurementPlane(state.activeViewport);
	const activeOrthogonalPlane = resolveActiveOrthogonalPlane(state.activeViewport);
	const activeViewportLabel = resolveActiveViewportLabel(activeOrthogonalPlane);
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
			style={{ ...DARKROOM_TOKEN_SCOPE, colorScheme: "dark" }}
			className="fixed inset-0 z-50 flex flex-col bg-[var(--palette-graphite-950)] text-[var(--palette-graphite-100)] font-sans select-none overflow-hidden p-0"
		>
			<div
				ref={modalContainerRef}
				className="flex-1 flex flex-col w-full h-full min-h-0 bg-[var(--palette-graphite-950)] overflow-hidden relative"
				onDragOver={(e) => {
					e.preventDefault();
					ctrl.dicomLoader.setIsDragOverWindow(true);
				}}
				onDragLeave={() => ctrl.dicomLoader.setIsDragOverWindow(false)}
				onDrop={ctrl.dicomLoader.handleDropFiles}
			>
				<CbctStudioHeaderSection
					modalId={modalId}
					studyId={study?.id}
					patientId={patientId}
					state={state}
					ctrl={ctrl}
					activeViewportLabel={activeViewportLabel}
					onResetViewportWindow={handleResetViewportWindow}
				/>

				<main className="flex-1 flex min-h-0 w-full overflow-hidden relative">
					<CbctStudioWorkspaceMain
						studyId={study?.id}
						studyDateIso={studyDateIso}
						patientId={patientId}
						state={state}
						ctrl={ctrl}
						activeViewportLabel={activeViewportLabel}
						hasActiveViewportWindowOverride={hasActiveViewportWindowOverride}
						onResetViewportWindow={handleResetViewportWindow}
						implantAxisProControls={implantAxisProControls}
						measurementEntries={measurementEntries}
						currentMeasurementPlane={currentMeasurementPlane}
						onJumpToMeasurement={handleJumpToMeasurement}
						onToggleMeasurementVisibility={handleToggleMeasurementVisibility}
						onChangeMeasurementToothFdi={handleChangeMeasurementToothFdi}
						onDeleteMeasurement={handleDeleteMeasurement}
						onSaveMeasurementsToEmr={handleSaveMeasurementsToEmr}
						stlOverlay={stlOverlay}
						showStlContours={showStlContours}
						setStlOverlay={setStlOverlay}
						setShowStlContours={setShowStlContours}
						embedded2DStudy={embedded2DStudy}
						setEmbedded2DStudy={setEmbedded2DStudy}
						onOpenCephalometry={setCephLaunchPayload}
					/>
				</main>

				<CbctStudioFooterAndOverlays
					patientName={patientName}
					patientId={patientId}
					consultationStudy={consultationStudy}
					effectiveApplyToDiary={effectiveApplyToDiary}
					state={state}
					ctrl={ctrl}
					isHelpOpen={isHelpOpen}
					onToggleHelp={() => setIsHelpOpen((prev) => !prev)}
					cephLaunchPayload={cephLaunchPayload}
					onCloseCephalometry={() => setCephLaunchPayload(null)}
				/>
			</div>
		</div>
	);

	return typeof document !== "undefined" && document.body ? createPortal(modalContent, document.body) : modalContent;
};
