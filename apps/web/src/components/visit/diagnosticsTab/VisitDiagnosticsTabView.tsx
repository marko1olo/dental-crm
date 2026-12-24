import React from "react";
import { DiagnosticsCbctSection } from "./DiagnosticsCbctSection";
import { DiagnosticsCephSection } from "./DiagnosticsCephSection";
import { DiagnosticsModalsHost } from "./DiagnosticsModalsHost";
import { DiagnosticsPhotoSection } from "./DiagnosticsPhotoSection";
import { DiagnosticsRvgSection } from "./DiagnosticsRvgSection";
import { DiagnosticsStudyList } from "./DiagnosticsStudyList";
import { DiagnosticsTabToolbar } from "./DiagnosticsTabToolbar";
import type { VisitDiagnosticsTabProps } from "./types";
import { useVisitDiagnosticsTab } from "./useVisitDiagnosticsTab";

export function VisitDiagnosticsTabView(props?: VisitDiagnosticsTabProps) {
	const state = useVisitDiagnosticsTab(props);

	return (
		<div
			data-testid="visit-diagnostics-tab"
			aria-label="Снимки и диагностика"
			className="visit-diagnostics-tab xray-workspace bg-[var(--paper)] border border-[var(--line-subtle)] text-[var(--ink)] rounded-xl p-2 sm:p-2.5 flex flex-col gap-2 shadow-2xs"
		>
			<div data-testid="visit-diagnostics-header" className="sr-only">
				<span>Снимки и диагностика</span>
			</div>
			<DiagnosticsTabToolbar
				diagnosticMode={state.diagnosticMode}
				setDiagnosticMode={state.setDiagnosticMode}
				photoAttachmentsCount={state.photoAttachments.length}
				target={state.target}
				visitPatientId={state.visitPatientId}
				visitPatientName={state.visitPatientName}
				selectedPatientName={state.selectedPatientName}
				setSelectedPatientId={state.setSelectedPatientId}
				onOpenReportStudio={() => state.setIsReportStudioModalOpen(true)}
				onOpenRadiologyReferral={() => state.setIsRadiologyModalOpen(true)}
				onOpenDirectRvg={() => state.setIsDirectRvgModalOpen(true)}
				onOpenHotFolder={() => state.setIsHotFolderModalOpen(true)}
				onOpenDicomViewer={() => state.setIsDicomViewerModalOpen(true)}
				onOpenComparison={() => state.setIsComparisonModalOpen(true)}
			/>

			<DiagnosticsStudyList
				patientStudies={state.patientStudies}
				photoAttachments={state.photoAttachments}
				effectiveTargetPatientId={state.effectiveTargetPatientId}
				visitPatientName={state.visitPatientName}
				onSelectStudy={(study) => {
					state.setSelectedStudy?.(study);
					state.setDiagnosticMode("rvg");
				}}
				onOpen3DScan={(url, title) => {
					state.setSelected3DScanModelUrl(url);
					state.setSelected3DScanTitle(title);
				}}
				onOpenCbct={() => state.setIsCtSelectorModalOpen(true)}
				onOpenDicom={(src) => {
					state.setSelectedDicomImageSrc(src);
					state.setIsDicomViewerModalOpen(true);
				}}
				onOpenPhotoProtocol={() => state.setIsPhotoProtocolModalOpen(true)}
				onRemovePhoto={state.handleRemovePhoto}
			/>

			<DiagnosticsRvgSection
				isVisible={state.diagnosticMode === "rvg"}
				initialToothNumber={state.initialToothNumber}
				target={state.target}
				visitPatientName={state.visitPatientName}
				selectedPatientName={state.selectedPatientName}
				activePatientId={state.activePatient?.id}
				activeVisitId={state.dashboard?.activeVisit?.id}
				selectedStudy={state.selectedStudy}
				onInsertToProtocol={props?.onInsertToProtocol}
				onOpenDirectRvg={() => state.setIsDirectRvgModalOpen(true)}
				onOpenHotFolder={() => state.setIsHotFolderModalOpen(true)}
				onOpenDicomViewer={() => state.setIsDicomViewerModalOpen(true)}
				onOpenRadiologyReferral={() => state.setIsRadiologyModalOpen(true)}
			/>

			<DiagnosticsPhotoSection
				isVisible={state.diagnosticMode === "photo"}
				photoAttachments={state.photoAttachments}
				selectedToothForPhoto={state.selectedToothForPhoto}
				setSelectedToothForPhoto={state.setSelectedToothForPhoto}
				selectedPhotoType={state.selectedPhotoType}
				setSelectedPhotoType={state.setSelectedPhotoType}
				photoComment={state.photoComment}
				setPhotoComment={state.setPhotoComment}
				onAddPhoto={state.handleAddPhoto}
				onRemovePhoto={state.handleRemovePhoto}
				onOpenPhotoProtocol={() => state.setIsPhotoProtocolModalOpen(true)}
				onSavePhotoProtocol={state.handleSavePhotoProtocol}
				isSavingPhotoProtocol={state.isSavingPhotoProtocol}
				photoProtocolError={state.photoProtocolError}
				onRetryLoadPhotoProtocol={state.onRetryLoadPhotoProtocol}
				canPersistVisitPhotoProtocol={state.canPersistVisitPhotoProtocol}
			/>

			<DiagnosticsCbctSection
				isVisible={state.diagnosticMode === "cbct"}
				visitPatientId={state.visitPatientId}
				visitPatientName={state.visitPatientName}
				activePatientId={state.activePatient?.id}
				activePatientFullName={state.activePatient?.fullName}
				initialToothNumber={state.initialToothNumber}
				doctorName={state.ctx?.activeDoctor?.fullName || (state.ctx?.auth as { currentUser?: { name?: string }; activeWorkspaceProfile?: { title?: string } } | undefined)?.currentUser?.name || (state.ctx?.auth as { activeWorkspaceProfile?: { title?: string } } | undefined)?.activeWorkspaceProfile?.title || "Врач-куратор"}
				cbctMenuRef={state.cbctMenuRef}
				onOpenRadiologyReferral={() => state.setIsRadiologyModalOpen(true)}
				onOpenDicomViewer={() => state.setIsDicomViewerModalOpen(true)}
				onOpenCtSelector={() => state.setIsCtSelectorModalOpen(true)}
			/>

			<DiagnosticsCephSection
				isOpen={state.isAdvancedDiagnosticsOpen}
				setIsOpen={state.setIsAdvancedDiagnosticsOpen}
				onOpenCephModal={() => state.setIsCephModalOpen(true)}
				patientId={state.visitPatientId ?? state.activePatient?.id}
				patientName={state.visitPatientName ?? state.activePatient?.fullName}
			/>

			<DiagnosticsModalsHost
				activePatient={state.activePatient}
				visitPatientId={state.visitPatientId}
				visitPatientName={state.visitPatientName}
				ctx={state.ctx}
				dashboard={state.dashboard}
				initialToothNumber={state.initialToothNumber}
				patientStudies={state.patientStudies}
				photoAttachments={state.photoAttachments}
				setPhotoAttachments={state.setPhotoAttachments}
				onInsertToProtocol={props?.onInsertToProtocol}
				isCephModalOpen={state.isCephModalOpen}
				setIsCephModalOpen={state.setIsCephModalOpen}
				isRadiologyModalOpen={state.isRadiologyModalOpen}
				setIsRadiologyModalOpen={state.setIsRadiologyModalOpen}
				isReportStudioModalOpen={state.isReportStudioModalOpen}
				setIsReportStudioModalOpen={state.setIsReportStudioModalOpen}
				isPhotoProtocolModalOpen={state.isPhotoProtocolModalOpen}
				setIsPhotoProtocolModalOpen={state.setIsPhotoProtocolModalOpen}
				isCtSelectorModalOpen={state.isCtSelectorModalOpen}
				setIsCtSelectorModalOpen={state.setIsCtSelectorModalOpen}
				isDirectRvgModalOpen={state.isDirectRvgModalOpen}
				setIsDirectRvgModalOpen={state.setIsDirectRvgModalOpen}
				isDicomViewerModalOpen={state.isDicomViewerModalOpen}
				setIsDicomViewerModalOpen={state.setIsDicomViewerModalOpen}
				selectedDicomImageSrc={state.selectedDicomImageSrc}
				setSelectedDicomImageSrc={state.setSelectedDicomImageSrc}
				selected3DScanModelUrl={state.selected3DScanModelUrl}
				setSelected3DScanModelUrl={state.setSelected3DScanModelUrl}
				selected3DScanTitle={state.selected3DScanTitle}
				isHotFolderModalOpen={state.isHotFolderModalOpen}
				setIsHotFolderModalOpen={state.setIsHotFolderModalOpen}
				isComparisonModalOpen={state.isComparisonModalOpen}
				setIsComparisonModalOpen={state.setIsComparisonModalOpen}
			/>
		</div>
	);
}
