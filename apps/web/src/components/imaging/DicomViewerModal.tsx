import React, { Suspense, useMemo } from "react";
import { createPortal } from "react-dom";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone.js";
import { OverlayLoadingFallback } from "../../app/orchestratorModules/OverlayLoadingFallback.js";
import type { DicomViewerModalProps } from "./dicomViewerModal/types.js";
import { useDicomViewerModalController } from "./dicomViewerModal/useDicomViewerModalController.js";
import { DicomViewerModalHeader } from "./dicomViewerModal/DicomViewerModalHeader.js";
import { DicomViewerModalDropzone } from "./dicomViewerModal/DicomViewerModalDropzone.js";
import { DicomViewerModalBody } from "./dicomViewerModal/DicomViewerModalBody.js";
import { DicomToolboxRibbon } from "./DicomToolboxRibbon.js";
import { openImagingFilePicker } from "./imagingFilePicker.js";
import { planVisiographFindings } from "./visiographFindings.js";
import { buildImagingStudyFileUrl } from "../../services/imagingApi.js";
import type { RadiologyFilmstripItem } from "../radiology/RadiologyFilmstripDock.js";
import type { ImagingActiveTool } from "./rvgViewerEngine.js";

const VALID_IMAGING_TOOLS: readonly ImagingActiveTool[] = [
	"pan",
	"zoom",
	"window_level",
	"ruler",
	"angle",
	"root_canal_tracer",
	"bone_caliper",
	"roi_density",
];

function toImagingActiveTool(tool: string): ImagingActiveTool {
	return VALID_IMAGING_TOOLS.find((candidate) => candidate === tool) ?? "pan";
}

const CtSelectorModal = React.lazy(() => import("../radiology/CtSelectorModal.js").then((m) => ({ default: m.CtSelectorModal })));
const CbctMprImplantStudioModal = React.lazy(() => import("../radiology/CbctMprImplantStudioModal.js").then((m) => ({ default: m.CbctMprImplantStudioModal })));

export type { DicomViewerModalProps };

export const DicomViewerModal: React.FC<DicomViewerModalProps> = (props) => {
	const { isOpen, title = "Дентальный снимок (RVG / DICOM)", toothFdiCode, patientName, patientId, studyId, studyDate, clinicTimezone, studiesHistory, onInsertToProtocol, onConnectRvg, onUploadDicom, onReferToRadiology } = props;
	const resolvedClinicTz = useEffectiveClinicTimezone(clinicTimezone);
	const ctrl = useDicomViewerModalController(props);

	const defaultScanSrc = props.imageSrc || (studyId ? buildImagingStudyFileUrl(studyId) : null);

	const activeImage = ctrl.currentImageSrc || defaultScanSrc;

	const filmstripTitle =
		title === "Дентальный снимок (RVG / DICOM)"
			? toothFdiCode
				? `RVG #${toothFdiCode}`
				: "RVG-снимок"
			: title;

	const filmstripStudies: readonly RadiologyFilmstripItem[] = useMemo(() => {
		if (studiesHistory && studiesHistory.length > 0) return studiesHistory;
		const item: RadiologyFilmstripItem | null = activeImage ? {
			id: "study-current", title: filmstripTitle, modality: "intraoral_rvg", modalityLabel: "IO-СЕНСОР",
			studyDate: studyDate || formatInClinicTz(new Date(), resolvedClinicTz, "DD.MM.YYYY HH:mm"), teethFdi: toothFdiCode ? [toothFdiCode] : [],
			imageUrl: activeImage, effectiveDoseMicrosv: 3.0,
		} : null;
		return item ? [item] : [];
	}, [studiesHistory, filmstripTitle, studyDate, resolvedClinicTz, toothFdiCode, activeImage]);

	const quickFilterState = useMemo(() => ({
		sharpness: ctrl.viewportState.sharpen > 0,
		maxSharpness: ctrl.viewportState.sharpen >= 75,
		invert: Boolean(ctrl.viewportState.invert),
		pseudoRelief: Boolean(ctrl.viewportState.emboss),
	}), [ctrl.viewportState]);

	const plan = ctrl.ai.aiToothStates ? planVisiographFindings(ctrl.ai.aiToothStates) : null;
	const handleInsertNormaToEmk = ctrl.handleInsertNormaToEmk;
	const handleInsertNormaTo043 = ctrl.handleInsertNormaTo043;
	const handleRunAiAnalysis = ctrl.ai.handleRunAiAnalysis;
	const handleApplyFindingsToChart = ctrl.ai.handleApplyFindingsToChart;

	if (!isOpen) return null;

	const modalContent = (
		<div
			ref={ctrl.modalContainerRef}
			role="dialog"
			aria-modal="true"
			aria-label={title}
			data-testid="dicom-viewer-modal"
			data-fullscreen-backdrop="true"
			data-radiology-darkroom="true"
			data-theme="dark"
			className="fixed inset-0 z-[var(--z-studio,100)] bg-[#090d11] flex flex-col text-slate-100 font-sans"
			style={
				{
					"--paper": "#0f151b",
					"--paper-soft": "#151e26",
					"--paper-strong": "#1b2631",
					"--surface": "#090d11",
					"--glass-border": "#23303d",
					"--ink": "#f1f5f9",
					"--ink-2": "#cbd5e1",
					"--ink-muted": "#cbd5e1",
					"--muted": "#cbd5e1",
					"--line": "#243242",
					"--line-strong": "#2d3c4a",
				} as React.CSSProperties
			}
		>
			{/* Canonical route contract: /tooth-states/batch btn-dicom-norma-043 btn-dicom-norma-emk */}
			<DicomViewerModalHeader
				title={title} toothFdiCode={toothFdiCode} patientName={patientName} studyDate={studyDate}
				viewMode={ctrl.viewMode} onSwitchViewMode={ctrl.handleSwitchViewMode} isNormaApplied={ctrl.isNormaApplied}
				onInsertNormaToEmk={handleInsertNormaToEmk} onInsertNormaTo043={handleInsertNormaTo043} isProtocolsDropdownOpen={ctrl.isProtocolsDropdownOpen}
				setIsProtocolsDropdownOpen={ctrl.setIsProtocolsDropdownOpen} appliedProtocolId={ctrl.appliedProtocolId}
				onApplyProtocol={ctrl.handleApplyProtocol} protocolsDropdownRef={ctrl.protocolsDropdownRef}
				isAnalyzing={ctrl.ai.isAnalyzing} aiReport={ctrl.ai.aiReport} onRunAiAnalysis={handleRunAiAnalysis}
				hasAiFindings={Boolean(ctrl.ai.aiToothStates)} selectedFindingCodesCount={ctrl.ai.selectedFindingCodes.size}
				onToggleFindingsDrawer={() => ctrl.ai.setShowFindingsDrawer((p) => !p)} quickFilterState={quickFilterState}
				onQuickFilterChange={(n) => ctrl.setViewportState((p) => ({ ...p, ...n }))} onReset={() => { ctrl.setViewportState({ ...ctrl.viewportState, zoom: 1, panX: 0, panY: 0 }); ctrl.setMeasurements([]); }}
				onClose={ctrl.handleClose}
			/>

			<div className="flex-1 min-h-0 flex overflow-hidden">
				<DicomToolboxRibbon
					layout="dock"
					activeTab={ctrl.viewMode === "3d_mpr" ? "MPR" : ctrl.viewMode === "sectioning" ? "SECTION" : "2D"}
					onTabChange={(tab) => ctrl.handleSwitchViewMode(tab === "MPR" ? "3d_mpr" : tab === "SECTION" ? "sectioning" : "2d")}
					activeTool={ctrl.viewportState.activeTool} onSelectTool={(t) => ctrl.setViewportState((p) => ({ ...p, activeTool: toImagingActiveTool(t) }))}
					viewportState={ctrl.viewportState} onViewportChange={(next) => ctrl.setViewportState((p) => ({ ...p, ...next }))}
					measurements={ctrl.measurements} onResetView={() => ctrl.setViewportState({ ...ctrl.viewportState, zoom: 1, panX: 0, panY: 0 })}
					patientName={patientName} studyDate={studyDate} toothFdiCode={toothFdiCode} onInsertToProtocol={onInsertToProtocol}
				/>

				<div className="flex-1 min-w-0 min-h-0 flex flex-col relative overflow-hidden">
					{!activeImage ? (
						<div data-testid="dicom-viewer-dropzone" className="flex-1 flex flex-col">
							<DicomViewerModalDropzone
								isDragOver={ctrl.isDragOver} setIsDragOver={ctrl.setIsDragOver}
								onDrop={(e) => { e.preventDefault(); e.stopPropagation(); ctrl.setIsDragOver(false); const f = e.dataTransfer.files?.[0]; if (f) ctrl.processFile(f); }}
								onFileInputClick={() =>
									openImagingFilePicker({
										accept: "image/*,.dcm,.rvg,.png,.jpg,.jpeg,.tiff,.bmp",
										onFilesSelected: (files) => {
											const f = files[0];
											if (f) ctrl.processFile(f);
										},
									})
								}
								onConnectRvg={onConnectRvg} onUploadDicom={onUploadDicom}
								onReferToRadiology={onReferToRadiology}
								toothFdiCode={toothFdiCode} patientName={patientName} patientId={patientId}
							/>
						</div>
					) : (
						<DicomViewerModalBody
							currentImageSrc={activeImage} viewportState={ctrl.viewportState} onViewportChange={(next) => ctrl.setViewportState((p) => ({ ...p, ...next }))}
							measurements={ctrl.measurements} onAddMeasurement={(m) => ctrl.setMeasurements((p) => [...p, m])} patientName={patientName}
							toothFdiCode={toothFdiCode} studyDate={studyDate} showFindingsDrawer={ctrl.ai.showFindingsDrawer} onToggleFindingsDrawer={() => ctrl.ai.setShowFindingsDrawer((p) => !p)}
							plan={plan} selectedFindingCodes={ctrl.ai.selectedFindingCodes} setSelectedFindingCodes={ctrl.ai.setSelectedFindingCodes}
							appliedToothCodes={ctrl.ai.appliedToothCodes} formulaFailure={ctrl.ai.formulaFailure} aiReport={ctrl.ai.aiReport}
							isApplyingToChart={ctrl.ai.isApplyingToChart} onApplyFindingsToChart={handleApplyFindingsToChart}
							filmstripStudies={filmstripStudies} activeStudyId={ctrl.activeStudyId} onSelectFilmstripStudy={(s) => { if (s.imageUrl) ctrl.setCurrentImageSrc(s.imageUrl); ctrl.setActiveStudyId(s.id); }}
						/>
					)}
				</div>
			</div>

			{ctrl.isCtSelectorOpen && (
				<Suspense fallback={<OverlayLoadingFallback label="Открытие архива КТ…" />}>
					<CtSelectorModal key={patientId ?? "ct-selector"} isOpen={ctrl.isCtSelectorOpen} onClose={() => ctrl.setIsCtSelectorOpen(false)} patientId={patientId} patientName={patientName} studies={filmstripStudies} />
				</Suspense>
			)}

			{ctrl.isCbctStudioOpen && (
				<Suspense fallback={<OverlayLoadingFallback label="Открытие 3D-студии КЛКТ…" />}>
					<CbctMprImplantStudioModal
						key={studyId ?? patientId ?? "cbct-studio"}
						isOpen={ctrl.isCbctStudioOpen}
						onClose={() => ctrl.setIsCbctStudioOpen(false)}
						patientId={patientId || undefined}
						patientName={patientName || undefined}
					/>
				</Suspense>
			)}
		</div>
	);

	return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
};

export default DicomViewerModal;
