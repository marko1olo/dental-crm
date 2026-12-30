/**
 * Imaging2dViewerSection.tsx — Секция 2D-просмотрщика снимков с тулбаром и протоколом
 * Mandate 8b: строго <= 120 строк.
 */

import React, { useState } from "react";
import { Link2, SlidersHorizontal, Sparkles, Unlink2 } from "lucide-react";
import "./imagingDarkroomLayout.css";
import { ImagingViewport } from "./ImagingViewport.js";
import { ImagingSessionNotesSection } from "./imagingToolbar/ImagingSessionNotesSection.js";
import { ClinicalXrayProtocolPanel } from "./ClinicalXrayProtocolPanel.js";
import { ImagingEmptyStateStage } from "./ImagingEmptyStateStage.js";
import type { Imaging2dViewerSectionProps } from "./imaging2dViewer/types.js";
import { Imaging2dToolbarWrapper } from "./imaging2dViewer/Imaging2dToolbarWrapper.js";
import {
	ImagingDarkroomComparisonGrid,
	type DarkroomLayoutMode,
} from "./imaging2dViewer/ImagingDarkroomComparisonGrid.js";
import { DenteButton } from "../ui/DenteButton.js";
import { DenteSegmented } from "../ui/DenteSegmented.js";
import { defaultImagingViewerState } from "../../constants/imagingConstants.js";
import { ImagingMeasurements } from "./ImagingMeasurements.js";
import { DARKROOM_TOKEN_SCOPE } from "./darkroomTokens.js";

const DARKROOM_LAYOUT_OPTIONS: ReadonlyArray<{ readonly value: DarkroomLayoutMode; readonly label: string; readonly testId: string }> = [
	{ value: "1x1", label: "1×1", testId: "darkroom-layout-1x1" },
	{ value: "2x1", label: "2×1 Сравнить", testId: "darkroom-layout-2x1" },
	{ value: "2x2", label: "2×2", testId: "darkroom-layout-2x2" },
];

export type { Imaging2dViewerSectionProps };

export function Imaging2dViewerSection(props: Imaging2dViewerSectionProps) {
	const [layoutMode, setLayoutMode] = useState<DarkroomLayoutMode>("1x1");
	const [syncZoomPan, setSyncZoomPan] = useState<boolean>(true);
	const [isCorrectionOpen, setIsCorrectionOpen] = useState<boolean>(false);
	const {
		selectedImagingStudy, localImageIds, browserPickedImagingFolder,
		computedViewerImageStyle, effectivePreviewUrl, isPreviewLoading,
		previewLoadError, selectedStudyHasFile, imagingKindLabels,
		isDicomwebLoading, dicomwebLoadProgress, onOpenCbctStudio,
		onLoadFromDicomweb, enhancementOn, isRulerActive, setIsRulerActive, currentPixelSpacingMm,
		rulerMeasurements, setRulerMeasurements, isPanActive, pickBrowserImagingFiles,
		isAnalyzingAI, onAnalyzeAI, selectedStudySummary, selectedStudyToothUpdates,
		selectedStudyAttentionZones, pendingAiProposal, setPendingAiProposal, activeAppointment, activePatient,
		onPickFolder, onCaptureCamera, onOpenRvgCapture, onStudyUploaded,
		visibleImagingStudies, activeImagingStudies, imagingPreviewSource, auth,
	} = props;

	const comparisonStudies = activeImagingStudies && activeImagingStudies.length > 0
		? activeImagingStudies
		: visibleImagingStudies && visibleImagingStudies.length > 0
			? visibleImagingStudies
			: selectedImagingStudy
				? [selectedImagingStudy]
				: [];

	if (!selectedImagingStudy && localImageIds.length === 0 && !browserPickedImagingFolder) {
		return (
			<div className="w-full h-full flex-1 flex flex-col items-center justify-center p-4 sm:p-6 min-h-[460px]">
				<ImagingEmptyStateStage
					activePatient={activePatient}
					activeAppointment={activeAppointment}
					onPickFiles={pickBrowserImagingFiles}
					{...(onPickFolder ? { onPickFolder } : {})}
					{...(onCaptureCamera ? { onCaptureCamera } : {})}
					{...(onOpenRvgCapture ? { onOpenRvgCapture } : {})}
					{...(onStudyUploaded ? { onStudyUploaded } : {})}
				/>
			</div>
		);
	}

	return (
		<div
			className="flex flex-col w-full rounded-xl overflow-hidden bg-[var(--palette-graphite-950)] border border-[var(--palette-graphite-750)] text-[var(--palette-graphite-100)]"
			data-radiology-darkroom="true"
			data-theme="dark"
			style={DARKROOM_TOKEN_SCOPE}
		>
			<div
				className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-[var(--palette-graphite-900)] border-b border-[var(--palette-graphite-750)] text-[var(--palette-graphite-100)]"
			>
				<div className="flex items-center gap-2 flex-wrap">
					<DenteSegmented
						size="sm"
						ariaLabel="Режим сетки снимков"
						options={DARKROOM_LAYOUT_OPTIONS}
						value={layoutMode}
						onChange={setLayoutMode}
					/>
					{layoutMode !== "1x1" && (
						<DenteButton
							variant={syncZoomPan ? "secondary" : "ghost"}
							size="sm"
							type="button"
							aria-pressed={syncZoomPan}
							data-testid="darkroom-sync-zoom-pan"
							className="bg-[var(--palette-graphite-850)] border-[var(--palette-graphite-750)] text-[var(--palette-graphite-100)] hover:bg-[var(--palette-graphite-800)]"
							leftIcon={syncZoomPan ? <Link2 className="w-3.5 h-3.5 text-[var(--palette-teal-300)]" /> : <Unlink2 className="w-3.5 h-3.5 text-[var(--palette-graphite-300)]" />}
							onClick={() => setSyncZoomPan((prev) => !prev)}
						>
							{syncZoomPan ? "Синхр. масштаб и сдвиг" : "Раздельный масштаб"}
						</DenteButton>
					)}
				</div>
				<div className="flex items-center gap-2">
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						aria-expanded={isCorrectionOpen}
						data-testid="btn-darkroom-correction-toggle"
						className={isCorrectionOpen ? "border-[var(--palette-teal-500)] bg-[var(--palette-teal-900)] text-[var(--palette-teal-100)]" : "bg-[var(--palette-graphite-850)] border-[var(--palette-graphite-750)] text-[var(--palette-graphite-100)] hover:bg-[var(--palette-graphite-800)]"}
						leftIcon={<SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />}
						onClick={() => setIsCorrectionOpen((prev) => !prev)}
					>
						Коррекция
					</DenteButton>
					{selectedImagingStudy && selectedStudyHasFile && onAnalyzeAI && (
						<DenteButton
							variant="secondary"
							size="sm"
							type="button"
							loading={isAnalyzingAI}
							onClick={onAnalyzeAI}
							data-testid="btn-imaging-ai-analyze"
							className="bg-[var(--palette-graphite-850)] border-[var(--palette-graphite-750)] text-[var(--palette-graphite-100)] hover:bg-[var(--palette-graphite-800)]"
							leftIcon={<Sparkles className="w-3.5 h-3.5 text-[var(--palette-teal-300)] shrink-0" />}
						>
							{isAnalyzingAI ? "Анализируем" : "Анализ снимка"}
						</DenteButton>
					)}
				</div>
			</div>

			<div className="flex flex-1 min-h-0 overflow-hidden">
				<Imaging2dToolbarWrapper {...props} isCorrectionOpen={isCorrectionOpen} />
				<div className="flex-1 min-w-0 min-h-0 flex flex-col p-2 bg-[var(--palette-graphite-950)]">
					{layoutMode === "1x1" ? (
						<ImagingViewport
							selectedImagingStudy={selectedImagingStudy}
							localImageIds={localImageIds}
							setLocalImageIds={props.setLocalImageIds}
							browserPickedImagingFolder={browserPickedImagingFolder}
							imagingViewerState={props.imagingViewerState ?? props.defaultImagingViewerState ?? defaultImagingViewerState}
							setImagingViewerState={props.setImagingViewerState}
							computedViewerImageStyle={computedViewerImageStyle}
							effectivePreviewUrl={effectivePreviewUrl ?? null}
							isPreviewLoading={isPreviewLoading}
							previewLoadError={Boolean(previewLoadError)}
							selectedStudyHasFile={selectedStudyHasFile}
							imagingKindLabels={imagingKindLabels}
							isDicomwebLoading={isDicomwebLoading}
							dicomwebLoadProgress={dicomwebLoadProgress}
							onOpenCbctStudio={onOpenCbctStudio}
							onLoadFromDicomweb={onLoadFromDicomweb}
							enhancementOn={enhancementOn}
							isRulerActive={isRulerActive}
							currentPixelSpacingMm={currentPixelSpacingMm}
							rulerMeasurements={rulerMeasurements}
							setRulerMeasurements={setRulerMeasurements}
							isPanActive={isPanActive}
							onAttachFile={pickBrowserImagingFiles}
							isAnalyzingAI={isAnalyzingAI}
							onAnalyzeAI={onAnalyzeAI}
							selectedStudySummary={selectedStudySummary}
							selectedStudyAttentionZones={selectedStudyAttentionZones}
							pendingAiProposal={pendingAiProposal}
							setPendingAiProposal={setPendingAiProposal}
							{...(onStudyUploaded ? { onStudyUploaded } : {})}
						/>
					) : (
						<ImagingDarkroomComparisonGrid
							layoutMode={layoutMode}
							studies={comparisonStudies}
							primaryStudy={selectedImagingStudy}
							syncZoomPan={syncZoomPan}
							imagingViewerState={props.imagingViewerState ?? props.defaultImagingViewerState ?? defaultImagingViewerState}
							setImagingViewerState={props.setImagingViewerState}
							computedViewerImageStyle={computedViewerImageStyle}
							enhancementOn={enhancementOn}
							isPanActive={isPanActive}
							imagingKindLabels={imagingKindLabels}
							imagingPreviewSource={imagingPreviewSource}
							auth={auth}
							onAttachFile={pickBrowserImagingFiles}
						/>
					)}
				</div>
			</div>

			{(isRulerActive || rulerMeasurements.length > 0) && (
				<div className="imaging-measurements-dock border-t border-[var(--palette-graphite-750)] bg-[var(--palette-graphite-900)] p-2 text-[var(--palette-graphite-100)]">
					<ImagingMeasurements
						measurements={rulerMeasurements}
						onMeasurementsChange={setRulerMeasurements}
						pixelSpacingMm={currentPixelSpacingMm}
						isRulerActive={isRulerActive}
						onToggleRuler={() => setIsRulerActive?.(!isRulerActive)}
					/>
				</div>
			)}

			<div className="imaging-notes-dock border-t border-[var(--palette-graphite-750)] bg-[var(--palette-graphite-900)] p-2 text-[var(--palette-graphite-100)]">
				<ImagingSessionNotesSection
					selectedImagingStudy={selectedImagingStudy}
					imagingViewerNote={props.imagingViewerNote ?? ""}
					setImagingViewerNote={props.setImagingViewerNote ?? (() => {})}
					imagingViewerSaveState={props.imagingViewerSaveState ?? "saved"}
					imagingViewerSaveTitle={props.imagingViewerSaveTitle ?? {}}
					imagingViewerSaveDetail={props.imagingViewerSaveDetail ?? ""}
					imagingViewerNoteReady={Boolean(props.imagingViewerNoteReady)}
					imagingViewerSessionReady={Boolean(props.imagingViewerSessionReady)}
					canRetryImagingViewerSave={props.canRetryImagingViewerSave}
					retryImagingViewerSessionSave={props.retryImagingViewerSessionSave}
					addImagingViewerNoteAnnotation={props.addImagingViewerNoteAnnotation}
				/>
			</div>

			{selectedStudySummary && (
				<div className="sa-report-column clinical-xray-report-column bg-[var(--palette-graphite-900)] border-t border-[var(--palette-graphite-750)] text-[var(--palette-graphite-100)]">
					<ClinicalXrayProtocolPanel
						summary={selectedStudySummary}
						toothUpdates={selectedStudyToothUpdates}
						studyTitle={selectedImagingStudy?.title}
						patientId={selectedImagingStudy?.patientId}
					/>
				</div>
			)}
		</div>
	);
}
