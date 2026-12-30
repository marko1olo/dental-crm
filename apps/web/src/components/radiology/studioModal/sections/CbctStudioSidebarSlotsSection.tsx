/**
 * CbctStudioSidebarSlotsSection.tsx — правая боковая панель и встроенное сравнение 2D
 * 3D-студии КЛКТ (Layer 4). Возвращает React.Fragment без лишних обёрток.
 */

import React from "react";
import type { ImagingStudy } from "@dental/shared";
import { CbctRightSidebar } from "../../mpr/CbctRightSidebar";
import { CbctDataPanel } from "../../mpr/data/CbctDataPanel";
import { CbctLinksPanel, CbctEmbedded2DComparePane } from "../../mpr/links";
import { runBoneStlExport, runNiftiVolumeExport } from "../../mpr/cbctTools3DActions";
import { triggerBinaryDownload } from "../../radiologyDicomExporter";
import type {
	CbctMeasurementKind,
	CbctMeasurementPlane,
	CbctRegistryEntry,
} from "../../mpr/measurements/cbctMeasurementRegistryAdapter";
import { createArrowAnnotation } from "../../mpr/measurements/cbctAreaArrowTools";
import { CbctArrowLabelPrompt } from "../../mpr/measurements/CbctArrowLabelPrompt";
import type { RegisteredStlMeshOverlay } from "../../stlRegistrationWorkerBridge";
import { showToast } from "../../../GlobalToast";
import type { useCbctStudioController } from "../useCbctStudioController";
import type { CbctStudioModalState } from "./cbctStudioModalHelpers";

type CbctStudioController = ReturnType<typeof useCbctStudioController>;
type CbctOverlayViewport = Parameters<CbctStudioController["renderViewportOverlays"]>[0];

export interface CbctStudioSidebarSlotsSectionProps {
	readonly studyId?: string | undefined;
	readonly studyDateIso: string | null;
	readonly patientId?: string | null | undefined;
	readonly state: CbctStudioModalState;
	readonly ctrl: CbctStudioController;
	readonly renderViewportOverlays: (viewport: CbctOverlayViewport) => React.ReactNode;
	readonly implantAxisProControls: React.ComponentProps<typeof CbctRightSidebar>["implantAxisProControls"];
	readonly measurementEntries: readonly CbctRegistryEntry[];
	readonly currentMeasurementPlane: CbctMeasurementPlane | null;
	readonly onJumpToMeasurement: (anchorMm: { x: number; y: number; z: number }, plane: CbctMeasurementPlane | null) => void;
	readonly onToggleMeasurementVisibility: (kind: CbctMeasurementKind, sourceId: string) => void;
	readonly onChangeMeasurementToothFdi: (kind: CbctMeasurementKind, sourceId: string, fdiTooth: string | null) => void;
	readonly onDeleteMeasurement: (kind: CbctMeasurementKind, sourceId: string) => void;
	readonly onSaveMeasurementsToEmr: () => void;
	readonly showStlContours: boolean;
	readonly setStlOverlay: React.Dispatch<React.SetStateAction<RegisteredStlMeshOverlay | null>>;
	readonly setShowStlContours: React.Dispatch<React.SetStateAction<boolean>>;
	readonly embedded2DStudy: ImagingStudy | null;
	readonly setEmbedded2DStudy: React.Dispatch<React.SetStateAction<ImagingStudy | null>>;
}

export const CbctStudioSidebarSlotsSection: React.FC<CbctStudioSidebarSlotsSectionProps> = ({
	studyId,
	studyDateIso,
	patientId,
	state,
	ctrl,
	renderViewportOverlays,
	implantAxisProControls,
	measurementEntries,
	currentMeasurementPlane,
	onJumpToMeasurement,
	onToggleMeasurementVisibility,
	onChangeMeasurementToothFdi,
	onDeleteMeasurement,
	onSaveMeasurementsToEmr,
	showStlContours,
	setStlOverlay,
	setShowStlContours,
	embedded2DStudy,
	setEmbedded2DStudy,
}) => {
	const { studioMode } = state;

	return (
		<>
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
					renderViewportOverlays={renderViewportOverlays}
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
					handleExportToEmr={state.inspectorSection === "measurements" ? onSaveMeasurementsToEmr : ctrl.handleExportToEmr}
					handleExportPdfReport={() => { void ctrl.handleExportPdfReport(); }}
					handleExportToPlan={ctrl.handleExportToPlan}
					handleExportToSchedule={ctrl.handleExportToSchedule}
					handleExportToFinance={ctrl.handleExportCbctToFinance}
					studyId={studyId}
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
					onJumpToMeasurement={onJumpToMeasurement}
					onToggleMeasurementVisibility={onToggleMeasurementVisibility}
					onChangeMeasurementToothFdi={onChangeMeasurementToothFdi}
					onDeleteMeasurement={onDeleteMeasurement}
					linksPanelSlot={
						<CbctLinksPanel
							patientId={patientId ?? null}
							currentStudyId={studyId ?? null}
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
							studyDateIso={studyDateIso}
							patientId={patientId ?? null}
							patientFullName={state.patientDisplayName}
							onImportFolder={() => ctrl.dicomLoader.folderInputRef.current?.click()}
							onImportZip={() => ctrl.dicomLoader.zipInputRef.current?.click()}
							onExportBoneMesh={() => {
								const res = runBoneStlExport(state.volume, studyId);
								if (!res.ok) {
									showToast(res.messageRu, "warning");
									return;
								}
								triggerBinaryDownload(new Uint8Array(res.buffer), res.filename, "model/stl");
								showToast(res.summaryRu, "success");
							}}
							onExportNifti={() => {
								const res = runNiftiVolumeExport(state.volume, studyId);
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
		</>
	);
};
