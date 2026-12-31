import React, { useCallback, useMemo, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import type {
	ImagingStudyKind,
	ImagingViewerState as SharedImagingViewerState,
} from "@dental/shared";
import type {
	ImagingStudy,
	ImagingViewerState as ComponentImagingViewerState,
} from "./components/imaging/types.js";
import { useAppLogicContext } from "./contexts/AppLogicContext";
import { useImagingStore } from "./store/imagingStore";
import { MobileChairsideRadiologyViewer } from "./components/radiology/MobileChairsideRadiologyViewer.js";
import { imagingKindLabels as defKindLabels, imagingKindOptions as defKindOptions, imagingSourceLabels as defSourceLabels } from "./imagingUiLabels";
import { DARKROOM_TOKEN_SCOPE } from "./components/imaging/darkroomTokens";
import { ImagingHiddenInputs } from "./components/imaging/ImagingHiddenInputs";
import { imagingStudyHasFile } from "./components/imaging/types";
import { VisionOverlayLayer } from "./components/imaging/VisionOverlayLayer";
import { DenteButton } from "./components/ui/DenteButton";
import { ImagingDesktopWorkspace, ImagingViewModals, useImagingViewController, useImagingViewState, useResolvedImagingStudies, type ImagingViewProps } from "./views/imagingViewModules";

export * from "./views/imagingViewModules";

export function ImagingStudyThumbnail({ study, previewSrc }: { study?: ImagingStudy | null; previewSrc?: string }) {
	const [hasError, setHasError] = useState(false);
	const src = previewSrc || study?.previewUrl;
	const isDirectBlob = src?.startsWith("blob:") || src?.startsWith("data:");
	if (hasError || !src || (!isDirectBlob && !imagingStudyHasFile(study))) {
		return (
			<div className="w-12 h-12 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col items-center justify-center text-[var(--primary)] shrink-0 select-none" style={{ width: "48px", height: "48px", minWidth: "48px", minHeight: "48px", aspectRatio: "1 / 1" }} title={study?.title || "Рентген-снимок"}>
				<svg viewBox="0 0 28 28" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="4" y="2" width="20" height="24" rx="4" fill="currentColor" fillOpacity="0.1" stroke="currentColor" /><rect x="7" y="5" width="14" height="18" rx="2" stroke="currentColor" strokeOpacity="0.4" strokeDasharray="1.5 1.5" /><circle cx="14" cy="14" r="3" stroke="currentColor" strokeOpacity="0.7" /></svg>
			</div>
		);
	}
	return <img src={src} alt="" loading="lazy" decoding="async" className="w-12 h-12 object-cover rounded-lg shrink-0 aspect-square border border-[var(--line)] bg-[var(--paper-soft)]" style={{ width: "48px", height: "48px", minWidth: "48px", minHeight: "48px", aspectRatio: "1 / 1" }} onError={() => setHasError(true)} />;
}

const IMAGING_STUDY_KINDS: ReadonlySet<ImagingStudyKind> = new Set<ImagingStudyKind>([
	"cbct",
	"opg",
	"periapical",
	"bitewing",
	"ceph",
	"photo",
	"other",
]);

function normalizeImagingKindFilter(kind: string): ImagingStudyKind | "all" {
	if (kind === "all") return "all";
	for (const candidate of IMAGING_STUDY_KINDS) {
		if (candidate === kind) return candidate;
	}
	return "all";
}

function mergeViewerStateIntoStore(
	prev: SharedImagingViewerState,
	next: ComponentImagingViewerState,
): SharedImagingViewerState {
	const nextPanX =
		typeof next.panX === "number"
			? next.panX
			: typeof next.pan?.x === "number"
				? next.pan.x
				: prev.panX;
	const nextPanY =
		typeof next.panY === "number"
			? next.panY
			: typeof next.pan?.y === "number"
				? next.pan.y
				: prev.panY;
	return {
		...prev,
		zoom: typeof next.zoom === "number" ? next.zoom : prev.zoom,
		panX: nextPanX,
		panY: nextPanY,
		brightness: typeof next.brightness === "number" ? next.brightness : prev.brightness,
		contrast: typeof next.contrast === "number" ? next.contrast : prev.contrast,
		inverted: typeof next.inverted === "boolean" ? next.inverted : prev.inverted,
		rotationDeg: typeof next.rotationDeg === "number" ? next.rotationDeg : prev.rotationDeg,
		flipHorizontal:
			typeof next.flipHorizontal === "boolean" ? next.flipHorizontal : prev.flipHorizontal,
	};
}

export function ImagingMobileAiAnalyzeButton({
	isAnalyzingAI,
	onAnalyzeAI,
}: {
	readonly isAnalyzingAI: boolean;
	readonly onAnalyzeAI: () => void;
}) {
	return (
		<div className="fixed top-[104px] left-3 z-[32] pointer-events-auto">
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				loading={isAnalyzingAI}
				onClick={onAnalyzeAI}
				data-testid="btn-imaging-ai-analyze"
				className="min-h-[44px] bg-[var(--palette-graphite-900)]/95 border-[var(--palette-graphite-750)] text-[var(--palette-graphite-100)] hover:bg-[var(--palette-graphite-750)]"
				leftIcon={<Sparkles className="w-4 h-4 text-[var(--palette-teal-300)] shrink-0" />}
			>
				{isAnalyzingAI ? "Анализируем" : "Анализ снимка"}
			</DenteButton>
		</div>
	);
}

export function ImagingView(props: ImagingViewProps) {
	const appLogic = useAppLogicContext();
	const liveImagingState = useImagingStore(
		useShallow((s) => ({
			imagingKindFilter: s.imagingKindFilter,
			setImagingKindFilter: s.setImagingKindFilter,
			imagingToothFilter: s.imagingToothFilter,
			setImagingToothFilter: s.setImagingToothFilter,
			selectedImagingStudyId: s.selectedImagingStudyId,
			setSelectedImagingStudyId: s.setSelectedImagingStudyId,
			imagingViewerState: s.imagingViewerState,
			setImagingViewerState: s.setImagingViewerState,
			imagingViewerActiveTool: s.imagingViewerActiveTool,
			setImagingViewerActiveTool: s.setImagingViewerActiveTool,
			mprProjection: s.mprProjection,
			setMprProjection: s.setMprProjection,
			mprAxisDeg: s.mprAxisDeg,
			setMprAxisDeg: s.setMprAxisDeg,
			mprSlabMm: s.mprSlabMm,
			setMprSlabMm: s.setMprSlabMm,
			mprSliceIndex: s.mprSliceIndex,
			setMprSliceIndex: s.setMprSliceIndex,
			mprWindowPreset: s.mprWindowPreset,
			setMprWindowPreset: s.setMprWindowPreset,
			mprCrosshairEnabled: s.mprCrosshairEnabled,
			setMprCrosshairEnabled: s.setMprCrosshairEnabled,
			mprLinkedPlanesEnabled: s.mprLinkedPlanesEnabled,
			setMprLinkedPlanesEnabled: s.setMprLinkedPlanesEnabled,
			ctPlanningImplantPlan: s.ctPlanningImplantPlan,
			ctPlanningActiveQuickActionId: s.ctPlanningActiveQuickActionId,
		})),
	);
	const effectiveProps = useMemo<ImagingViewProps>(() => {
		const resolveLive = <T,>(
			propVal: T | undefined,
			rootVal: unknown,
			liveVal: T,
		): T => (propVal !== undefined && propVal !== rootVal ? propVal : liveVal);
		return {
			...props,
			imagingKindFilter: resolveLive(
				props.imagingKindFilter,
				appLogic?.imagingKindFilter,
				liveImagingState.imagingKindFilter,
			),
			setImagingKindFilter:
				props.setImagingKindFilter ??
				((kind: string) => {
					liveImagingState.setImagingKindFilter(normalizeImagingKindFilter(kind));
				}),
			imagingToothFilter: resolveLive(
				props.imagingToothFilter,
				appLogic?.imagingToothFilter,
				liveImagingState.imagingToothFilter,
			),
			setImagingToothFilter: props.setImagingToothFilter ?? liveImagingState.setImagingToothFilter,
			setSelectedImagingStudyId:
				props.setSelectedImagingStudyId ?? liveImagingState.setSelectedImagingStudyId,
			imagingViewerState: resolveLive(
				props.imagingViewerState,
				appLogic?.imagingViewerState,
				liveImagingState.imagingViewerState,
			),
			setImagingViewerState:
				props.setImagingViewerState ??
				((action: React.SetStateAction<ComponentImagingViewerState>) => {
					liveImagingState.setImagingViewerState((prev) => {
						const next =
							typeof action === "function" ? action(prev) : action;
						return mergeViewerStateIntoStore(prev, next);
					});
				}),
			mprProjection: resolveLive(
				props["mprProjection"],
				appLogic?.mprProjection,
				liveImagingState.mprProjection,
			),
			setMprProjection: liveImagingState.setMprProjection,
			mprAxisDeg: resolveLive(
				props["mprAxisDeg"],
				appLogic?.mprAxisDeg,
				liveImagingState.mprAxisDeg,
			),
			setMprAxisDeg: liveImagingState.setMprAxisDeg,
			mprSlabMm: resolveLive(
				props["mprSlabMm"],
				appLogic?.mprSlabMm,
				liveImagingState.mprSlabMm,
			),
			setMprSlabMm: liveImagingState.setMprSlabMm,
			mprSliceIndex: resolveLive(
				props["mprSliceIndex"],
				appLogic?.mprSliceIndex,
				liveImagingState.mprSliceIndex,
			),
			setMprSliceIndex: liveImagingState.setMprSliceIndex,
			mprWindowPreset: resolveLive(
				props["mprWindowPreset"],
				appLogic?.mprWindowPreset,
				liveImagingState.mprWindowPreset,
			),
			setMprWindowPreset: liveImagingState.setMprWindowPreset,
			mprCrosshairEnabled: resolveLive(
				props["mprCrosshairEnabled"],
				appLogic?.mprCrosshairEnabled,
				liveImagingState.mprCrosshairEnabled,
			),
			setMprCrosshairEnabled: liveImagingState.setMprCrosshairEnabled,
			mprLinkedPlanesEnabled: resolveLive(
				props["mprLinkedPlanesEnabled"],
				appLogic?.mprLinkedPlanesEnabled,
				liveImagingState.mprLinkedPlanesEnabled,
			),
			setMprLinkedPlanesEnabled: liveImagingState.setMprLinkedPlanesEnabled,
			imagingViewerActiveTool: resolveLive(
				props["imagingViewerActiveTool"],
				appLogic?.imagingViewerActiveTool,
				liveImagingState.imagingViewerActiveTool,
			),
			setImagingViewerActiveTool: liveImagingState.setImagingViewerActiveTool,
			ctPlanningImplantPlan: resolveLive(
				props["ctPlanningImplantPlan"],
				appLogic?.ctPlanningImplantPlan,
				liveImagingState.ctPlanningImplantPlan,
			),
			ctPlanningActiveQuickActionId: resolveLive(
				props["ctPlanningActiveQuickActionId"],
				appLogic?.ctPlanningActiveQuickActionId,
				liveImagingState.ctPlanningActiveQuickActionId,
			),
		};
	}, [props, appLogic, liveImagingState]);
	const auth = appLogic?.auth;
	const {
		activeAppointment,
		activePatient,
		attachBrowserDirectoryInputRef,
		browserImagingFileInputAccept,
		formatShortDate,
		handleBrowserDirectoryInputChange,
		imagingKindFilter = "all",
		imagingToothFilter = "all",
		imagingPreviewSource,
		imagingViewerHref,
		isBrowserImagingFolderPicking = false,
		pickBrowserImagingFolder,
		selectedImagingStudy,
		selectedImagingViewerPlan,
		setImagingKindFilter,
		setImagingToothFilter,
		setSelectedImagingStudyId,
	} = effectiveProps;
	const imagingKindLabels = props.imagingKindLabels ?? defKindLabels;
	const imagingKindOptions = props.imagingKindOptions ?? defKindOptions;
	const imagingSourceLabels = props.imagingSourceLabels ?? defSourceLabels;
	const localFilesInputRef = useRef<HTMLInputElement | null>(null);
	const cameraCaptureInputRef = useRef<HTMLInputElement | null>(null);
	const browserImagingFilesInputRef = props.browserImagingFilesInputRef ?? localFilesInputRef;
	const pickBrowserImagingFiles = props.pickBrowserImagingFiles ?? (() => browserImagingFilesInputRef.current?.click());
	const [internalSelectedStudyId, setInternalSelectedStudyId] = useState<string | null>(null);
	const handleSelectStudy = useCallback((id: string) => {
		setInternalSelectedStudyId(id);
		setSelectedImagingStudyId?.(id);
	}, [setSelectedImagingStudyId]);
	const resolvedStudies = useResolvedImagingStudies(props);
	const effectiveSelectedStudy = (internalSelectedStudyId ? resolvedStudies.find((s) => s.id === internalSelectedStudyId) : null) ?? selectedImagingStudy ?? resolvedStudies[0] ?? null;
	const handleStudyUploaded = (study: ImagingStudy) => { if (study?.id) handleSelectStudy(study.id); };

	const controller = useImagingViewController({ ...effectiveProps, selectedImagingStudy: effectiveSelectedStudy }, appLogic);
	const { activeModal, setActiveModal, localImageIds, setLocalImageIds, isCapturingCameraPhoto, openPopoutStudio, handleOpenPanoramic, handleCameraPhotoCapture } = controller;
	const viewState = useImagingViewState({ ...effectiveProps, selectedImagingStudy: effectiveSelectedStudy }, appLogic, {
		localImageIds, setLocalImageIds, handleAttachTooth: controller.handleAttachTooth, handleAttachVisit: controller.handleAttachVisit, pickBrowserImagingFiles, setActiveModal,
	});

	return (
		<section className="imaging-panel" id="imaging" aria-label="Снимки пациента">
			<ImagingHiddenInputs
				attachBrowserDirectoryInputRef={attachBrowserDirectoryInputRef}
				browserImagingFilesInputRef={browserImagingFilesInputRef}
				cameraCaptureInputRef={cameraCaptureInputRef}
				browserImagingFileInputAccept={browserImagingFileInputAccept}
				handleBrowserDirectoryInputChange={handleBrowserDirectoryInputChange ?? (() => {})}
				handleCameraPhotoCapture={handleCameraPhotoCapture}
			/>
			<div className="block md:hidden w-full h-full relative">
				<MobileChairsideRadiologyViewer
					selectedImagingStudy={effectiveSelectedStudy}
					activeImagingStudies={resolvedStudies}
					activePatient={activePatient ?? null}
					onSelectStudy={handleSelectStudy}
					effectivePreviewUrl={viewState.effectivePreviewUrl}
					isPreviewLoading={viewState.isPreviewLoading}
					previewLoadError={viewState.previewLoadError}
					selectedStudyHasFile={viewState.selectedStudyHasFile}
					imagingKindLabels={imagingKindLabels}
					onCaptureCamera={() => cameraCaptureInputRef.current?.click()}
					onPickFiles={pickBrowserImagingFiles}
					onAnalyzeAI={viewState.handleAnalyzeAI}
					isAnalyzingAI={viewState.isAnalyzingAI}
					onOpenCbctStudio={() => setActiveModal("cbct_studio")}
					onOpenPanoramic={handleOpenPanoramic}
					onOpenRadiologyModule={() => setActiveModal("radiology_module")}
				/>
				{!viewState.isCbctActive &&
					effectiveSelectedStudy &&
					viewState.effectivePreviewUrl &&
					!viewState.previewLoadError && (
						<div
							data-radiology-darkroom="true"
							style={{ ...DARKROOM_TOKEN_SCOPE, colorScheme: "dark" }}
						>
							<ImagingMobileAiAnalyzeButton
								isAnalyzingAI={viewState.isAnalyzingAI}
								onAnalyzeAI={viewState.handleAnalyzeAI}
							/>
							{(viewState.viewer2dProps.selectedStudyAttentionZones?.length ?? 0) > 0 && (
								<div className="pointer-events-none fixed top-28 bottom-36 left-3 right-3 z-[105]">
									<VisionOverlayLayer
										studyId={effectiveSelectedStudy.id}
										deviceModel={effectiveSelectedStudy.sourceName ?? null}
										zones={viewState.viewer2dProps.selectedStudyAttentionZones ?? []}
										visible={true}
									/>
								</div>
							)}
						</div>
					)}
			</div>
			<ImagingDesktopWorkspace
				props={{ ...props, selectedImagingStudy: effectiveSelectedStudy, visibleImagingStudies: resolvedStudies }}
				activePatient={activePatient ?? null}
				activeAppointment={activeAppointment}
				activeImagingStudies={resolvedStudies}
				selectedImagingStudy={effectiveSelectedStudy}
				selectedImagingViewerPlan={selectedImagingViewerPlan}
				isBrowserImagingFolderPicking={isBrowserImagingFolderPicking}
				isCapturingCameraPhoto={isCapturingCameraPhoto}
				pickBrowserImagingFolder={() => void pickBrowserImagingFolder?.()}
				pickBrowserImagingFiles={pickBrowserImagingFiles}
				cameraCaptureInputRef={cameraCaptureInputRef}
				setActiveModal={setActiveModal}
				imagingKindFilter={imagingKindFilter}
				setImagingKindFilter={setImagingKindFilter ?? (() => {})}
				imagingToothFilter={imagingToothFilter}
				setImagingToothFilter={setImagingToothFilter ?? (() => {})}
				imagingKindOptions={imagingKindOptions}
				imagingKindLabels={imagingKindLabels}
				imagingSourceLabels={imagingSourceLabels}
				isCbctActive={viewState.isCbctActive}
				localImageIds={localImageIds}
				setLocalImageIds={setLocalImageIds}
				isDicomwebLoading={viewState.isDicomwebLoading}
				dicomwebLoadProgress={viewState.dicomwebLoadProgress}
				handleLoadFromDicomweb={viewState.handleLoadFromDicomweb}
				visibleImagingStudies={resolvedStudies}
				imagingPreviewSource={imagingPreviewSource}
				imagingViewerHref={imagingViewerHref}
				setSelectedImagingStudyId={handleSelectStudy}
				formatShortDate={formatShortDate}
				effectiveMprProps={viewState.effectiveMprProps}
				viewer2dProps={{
					...viewState.viewer2dProps,
					imagingKindLabels,
					activePatient,
					activeAppointment: activeAppointment?.id
						? {
								id: String(activeAppointment.id),
								...(typeof activeAppointment.date === "string" ? { date: activeAppointment.date } : {}),
								...(typeof activeAppointment.patientName === "string" ? { patientName: activeAppointment.patientName } : {}),
						  }
						: undefined,
					onPickFolder: () => void pickBrowserImagingFolder?.(),
					onCaptureCamera: () => cameraCaptureInputRef.current?.click(),
					onOpenRvgCapture: () => setActiveModal("rvg_capture"),
					onStudyUploaded: handleStudyUploaded,
				}}
			/>
			<ImagingViewModals
				isCbctStudioOpen={activeModal === "cbct_studio"}
				setIsCbctStudioOpen={(o) => setActiveModal(o ? "cbct_studio" : null)}
				isCtSelectorOpen={activeModal === "ct_selector"}
				setIsCtSelectorOpen={(o) => setActiveModal(o ? "ct_selector" : null)}
				isPanoramicWindowOpen={activeModal === "panoramic"}
				setIsPanoramicWindowOpen={(o) => setActiveModal(o ? "panoramic" : null)}
				isRadiologyModuleOpen={activeModal === "radiology_module"}
				setIsRadiologyModuleOpen={(o) => setActiveModal(o ? "radiology_module" : null)}
				isExportModalOpen={activeModal === "export"}
				setIsExportModalOpen={(o) => setActiveModal(o ? "export" : null)}
				isComparisonOpen={activeModal === "comparison"}
				setIsComparisonOpen={(o) => setActiveModal(o ? "comparison" : null)}
				isRvgCaptureOpen={activeModal === "rvg_capture"}
				setIsRvgCaptureOpen={(o) => setActiveModal(o ? "rvg_capture" : null)}
				rvgInitialTooth={controller.rvgInitialTooth}
				onRvgSaveToEmr={controller.handleRvgSaveToEmr}
				localImageIds={localImageIds}
				selectedImagingStudy={effectiveSelectedStudy}
				activePatient={activePatient ?? null}
				activeAppointment={activeAppointment}
				activeImagingStudies={resolvedStudies}
				authClinicName={(auth as { clinic?: { name?: string | null } })?.clinic?.name ?? null}
				effectivePreviewUrl={viewState.effectivePreviewUrl}
				selectedStudySummary={viewState.selectedStudySummary}
				setSelectedImagingStudyId={handleSelectStudy}
				openPopoutStudio={openPopoutStudio}
			/>
		</section>
	);
}
